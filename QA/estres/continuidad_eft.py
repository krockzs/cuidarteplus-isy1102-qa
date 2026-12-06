#!/usr/bin/env python3
"""Recuperacion PostgreSQL nativa y reinicio controlado del backend."""

import hashlib
import json
import os
import signal
import subprocess
import tempfile
import time

from datetime import datetime
from pathlib import Path
from urllib.request import urlopen, build_opener, ProxyHandler
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "QA/reportes/eft-continuidad" / (
    datetime.now().strftime("%Y%m%d_%H%M%S_%f")
)

OUT.mkdir(parents=True, exist_ok=False)

DB = "cuidarteplus_qa"
USER = "cuidarte_qa_app"
MARKER = "CUIDARTE_QA_PUBLIC_20261028"

RESTORE = "cuidarteplus_qa_eft_restore_" + uuid4().hex[:12]

PIDFILE = ROOT / ".run/backend.pid"
BACKEND = ROOT / "BACKEND"
BASE = "http://127.0.0.1:4444"

ENV = os.environ.copy()

if ENV.get("POSTGRES_DB") != DB:
    raise SystemExit("Base incorrecta")

if ENV.get("POSTGRES_USER") != USER:
    raise SystemExit("Usuario incorrecto")

ENV["PGPASSWORD"] = ENV["POSTGRES_PASSWORD"]

ENV["DATABASE_URL"] = (
    f"postgres://{USER}:{ENV['POSTGRES_PASSWORD']}"
    f"@127.0.0.1:5432/{DB}"
)

ENV["PORT"] = "4444"

REPORT = {
    "entorno": "PostgreSQL nativo, loopback, datos sinteticos",
    "estado": "INCOMPLETO",
    "respaldo": {},
    "restauracion": {},
    "reinicio": {},
    "disponibilidad": {},
    "errores": []
}

TABLES = [
    "usuarios",
    "roles",
    "usuario_roles",
    "pacientes",
    "examen_medico",
    "documentos_examen",
    "tipo_examen_medico",
    "auditoria",
    "qa_lab_marker"
]

HTTP = build_opener(ProxyHandler({}))


def run(args, **kwargs):
    return subprocess.run(
        args,
        env=ENV,
        check=True,
        timeout=90,
        **kwargs
    )


def pgargs(db):
    return [
        "-h", "127.0.0.1",
        "-p", "5432",
        "-U", USER,
        "-d", db
    ]


def sql(db, statement):
    result = run(
        [
            "psql", "-X", "-w", "-At",
            "-v", "ON_ERROR_STOP=1",
            *pgargs(db),
            "-c", statement
        ],
        capture_output=True,
        text=True
    )

    return result.stdout.strip()


def snapshot(db):
    marker = sql(
        db,
        "SELECT etiqueta FROM qa_lab_marker WHERE id=1"
    )

    if marker != MARKER:
        raise RuntimeError("Marcador QA incorrecto")

    result = {}

    for table in TABLES:
        data = sql(db, f"""
            SELECT json_build_object(
                'filas', COUNT(*),
                'huella', md5(
                    COALESCE(
                        string_agg(
                            to_jsonb(t)::text,
                            E'\\n'
                            ORDER BY to_jsonb(t)::text
                        ),
                        ''
                    )
                )
            )
            FROM {table} t
        """)

        result[table] = json.loads(data)

    return result


def ready():
    try:
        with HTTP.open(BASE + "/", timeout=1) as response:
            data = json.loads(response.read())

            return (
                response.status == 200
                and data.get("name") == "cuidarteplus"
                and data.get("status") == "ok"
            )

    except Exception:
        return False


def alive(pid):
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
        state = stat.rsplit(") ", 1)[1].split()[0]
        return state != "Z"

    except FileNotFoundError:
        return False


def verify_backend(pid):
    proc = Path(f"/proc/{pid}")

    if proc.stat().st_uid != os.getuid():
        raise RuntimeError("Propietario de proceso incorrecto")

    args = (
        (proc / "cmdline")
        .read_bytes()
        .decode()
        .split("\0")
    )

    if (proc / "cwd").resolve() != BACKEND:
        raise RuntimeError("Directorio backend incorrecto")

    if not any(
        arg.endswith("src/app.js")
        for arg in args
    ):
        raise RuntimeError("PID no corresponde al aplicativo")

    if not any(
        arg.endswith("QA/helpers/escucha-local.cjs")
        for arg in args
    ):
        raise RuntimeError("Backend sin aislamiento esperado")


def restart_backend():
    if not ready():
        raise RuntimeError("API no disponible antes del reinicio")

    pid = int(PIDFILE.read_text().strip())

    verify_backend(pid)

    started = time.monotonic()

    os.kill(pid, signal.SIGTERM)

    deadline = time.monotonic() + 15

    while alive(pid):
        if time.monotonic() > deadline:
            raise RuntimeError("Backend no termino correctamente")

        time.sleep(0.05)

    stopped = not ready()

    if not stopped:
        raise RuntimeError("Otro proceso responde en el puerto 4444")

    with (OUT / "backend-reinicio.log").open("w") as log:
        process = subprocess.Popen(
            [
                "node",
                "--require",
                str(ROOT / "QA/helpers/escucha-local.cjs"),
                "src/app.js"
            ],
            cwd=BACKEND,
            env=ENV,
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True
        )

    PIDFILE.write_text(str(process.pid) + "\n")

    deadline = time.monotonic() + 30

    while not ready():
        if process.poll() is not None:
            raise RuntimeError("Backend reiniciado termino prematuramente")

        if time.monotonic() > deadline:
            raise RuntimeError("API no recuperada antes de 30 segundos")

        time.sleep(0.05)

    return {
        "detencion_confirmada": stopped,
        "pid_anterior": pid,
        "pid_nuevo": process.pid,
        "api_recuperada": True,
        "recuperacion_ms": round(
            (time.monotonic() - started) * 1000, 2
        )
    }


def main():
    before = snapshot(DB)

    if not ready():
        raise RuntimeError("Backend no disponible")

    (OUT / "snapshot_antes.json").write_text(
        json.dumps(before, indent=2)
    )

    created = False

    with tempfile.TemporaryDirectory(
        prefix="cuidarte-eft-"
    ) as temp:

        backup = Path(temp) / "respaldo.dump"

        try:
            started = time.monotonic()

            run([
                "pg_dump", "-w",
                *pgargs(DB),
                "--format=custom",
                "--no-owner",
                "--no-privileges",
                "--file", str(backup)
            ])

            REPORT["respaldo"] = {
                "generado": backup.stat().st_size > 0,
                "bytes": backup.stat().st_size,
                "sha256": hashlib.sha256(
                    backup.read_bytes()
                ).hexdigest(),
                "duracion_ms": round(
                    (time.monotonic() - started) * 1000, 2
                )
            }

            print(
                "RESPALDO:",
                REPORT["respaldo"],
                flush=True
            )

            run([
                "sudo", "-n", "-u", "postgres",
                "createdb",
                "-p", "5432",
                "-O", USER,
                RESTORE
            ])

            created = True

            started = time.monotonic()

            run([
                "pg_restore", "-w",
                *pgargs(RESTORE),
                "--no-owner",
                "--no-privileges",
                "--exit-on-error",
                str(backup)
            ])

            restored = snapshot(RESTORE)

            REPORT["restauracion"] = {
                "base_independiente": True,
                "tablas_verificadas": len(TABLES),
                "integridad": restored == before,
                "duracion_ms": round(
                    (time.monotonic() - started) * 1000, 2
                )
            }

            (OUT / "snapshot_restaurado.json").write_text(
                json.dumps(restored, indent=2)
            )

            print(
                "RESTAURACION:",
                REPORT["restauracion"],
                flush=True
            )

        finally:
            if created:
                run([
                    "sudo", "-n", "-u", "postgres",
                    "dropdb",
                    "-p", "5432",
                    RESTORE
                ])

                REPORT["restauracion"][
                    "base_temporal_eliminada"
                ] = True

    REPORT["respaldo"]["volcado_temporal_eliminado"] = True

    REPORT["reinicio"] = restart_backend()

    after = snapshot(DB)

    REPORT["reinicio"]["datos_intactos"] = after == before

    (OUT / "snapshot_despues.json").write_text(
        json.dumps(after, indent=2)
    )

    print("REINICIO:", REPORT["reinicio"], flush=True)

    samples = []

    for _ in range(10):
        samples.append(ready())
        time.sleep(1)

    REPORT["disponibilidad"] = {
        "muestras": len(samples),
        "exitosas": sum(samples),
        "porcentaje_observado": sum(samples) * 100 / len(samples),
        "objetivo_mensual_pct": 99.5,
        "cumplimiento_mensual": "NO EVALUADO"
    }

    passed = all([
        REPORT["respaldo"]["generado"],
        REPORT["restauracion"]["integridad"],
        REPORT["reinicio"]["api_recuperada"],
        REPORT["reinicio"]["datos_intactos"],
        all(samples)
    ])

    REPORT["estado"] = "PASS" if passed else "FAIL"

    return 0 if passed else 1


rc = 2

try:
    rc = main()

except Exception as exc:
    REPORT["errores"].append(str(exc))
    REPORT["estado"] = "ERROR_TECNICO"

finally:
    (OUT / "resumen.json").write_text(
        json.dumps(REPORT, indent=2, ensure_ascii=False)
    )

    print(json.dumps(REPORT, indent=2, ensure_ascii=False))
    print("REPORTE:", OUT / "resumen.json")

raise SystemExit(rc)

#!/usr/bin/env python3
"""Carga progresiva EFT en laboratorio PostgreSQL nativo."""

import argparse
import csv
import json
import math
import os
import signal
import statistics
import subprocess
import time
from datetime import datetime
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = ROOT / "QA/jmeter/cuidarte-ep5-33.jmx"

JMETER = Path(os.environ.get(
    "EFT_JMETER_HOME",
    str(Path.home() / ".local/share/cuidarteplus-qa/apache-jmeter-5.6.3")
)) / "bin/jmeter"

MARKER = "CUIDARTE_QA_PUBLIC_20261028"
STAGES = [1, 4, 8, 16, 24, 50, 100, 150, 200]
CRUD_MS = 300
LOOPS = 2
MAX_ERROR_PCT = 20
MAX_P95_MS = 14000

parser = argparse.ArgumentParser()
parser.add_argument("--full", action="store_true")
args = parser.parse_args()

levels = STAGES if args.full else [3]

OUT = ROOT / "QA/reportes/eft-carga" / (
    datetime.now().strftime("%Y%m%d_%H%M%S_%f")
)
OUT.mkdir(parents=True, exist_ok=False)

report = {
    "modo": "integral" if args.full else "smoke",
    "objetivo_usuarios": 200,
    "umbral_crud_ms_exclusivo": CRUD_MS,
    "etapas": [],
    "estado": "INCOMPLETO"
}


def verify_lab():
    assert os.environ["POSTGRES_DB"] == "cuidarteplus_qa"
    assert os.environ["POSTGRES_USER"] == "cuidarte_qa_app"

    env = os.environ.copy()
    env["PGPASSWORD"] = env["POSTGRES_PASSWORD"]

    marker = subprocess.check_output(
        [
            "psql", "-X", "-w", "-At",
            "-v", "ON_ERROR_STOP=1",
            "-h", "127.0.0.1",
            "-p", "5432",
            "-U", env["POSTGRES_USER"],
            "-d", env["POSTGRES_DB"],
            "-c", "SELECT etiqueta FROM qa_lab_marker WHERE id=1"
        ],
        env=env,
        text=True,
        timeout=10
    ).strip()

    if marker != MARKER:
        raise RuntimeError("Marcador QA incorrecto")

    subprocess.run(
        [
            "curl", "--noproxy", "*",
            "-fsS", "--max-time", "5",
            "-o", "/dev/null",
            "http://127.0.0.1:4444/"
        ],
        check=True
    )


def create_plan(users, target):
    tree = ET.parse(TEMPLATE)

    group = tree.find(".//ThreadGroup")
    group.set("testname", f"EFT | {users} usuarios")

    group.find(
        "./stringProp[@name='ThreadGroup.num_threads']"
    ).text = str(users)

    group.find(
        "./stringProp[@name='ThreadGroup.ramp_time']"
    ).text = "1"

    group.find(
        ".//stringProp[@name='LoopController.loops']"
    ).text = str(LOOPS)

    for sampler in tree.findall(".//HTTPSamplerProxy"):
        if sampler.get("testname", "").startswith("GET pacientes"):
            sampler.set(
                "testname",
                "GET pacientes (EFT NFR-PERF-1)"
            )

    tree.write(target, encoding="utf-8", xml_declaration=True)


def execute_stage(users):
    verify_lab()

    stem = OUT / f"usuarios_{users:03d}"
    plan = stem.with_suffix(".jmx")
    jtl = stem.with_suffix(".jtl")
    log = stem.with_suffix(".log")

    create_plan(users, plan)

    print(f"ETAPA: {users} usuarios virtuales", flush=True)

    start = time.monotonic()

    with log.open("w") as fd:
        process = subprocess.Popen(
            [
                str(JMETER), "-n",
                "-t", str(plan),
                "-l", str(jtl),
                "-Jjmeter.save.saveservice.thread_counts=true",
                "-Jjmeter.save.saveservice.response_data=false",
                "-Jjmeter.save.saveservice.samplerData=false",
                "-Jjmeter.save.saveservice.requestHeaders=false",
                "-Jjmeter.save.saveservice.responseHeaders=false"
            ],
            stdout=fd,
            stderr=subprocess.STDOUT,
            start_new_session=True
        )

        try:
            code = process.wait(timeout=120)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
            raise

    if code != 0:
        raise RuntimeError(f"JMeter terminó con código {code}")

    with jtl.open(newline="", encoding="utf-8") as fd:
        rows = list(csv.DictReader(fd))

    reads = [
        row for row in rows
        if row["label"].startswith("GET pacientes")
    ]

    logins = [
        row for row in rows
        if row["label"].startswith("POST login")
    ]

    expected = users * LOOPS

    if len(reads) != expected or len(logins) != expected:
        raise RuntimeError("Cantidad de muestras incompleta")

    times = sorted(int(row["elapsed"]) for row in reads)

    errors = sum(
        row["success"].lower() != "true"
        or row["responseCode"] != "200"
        for row in rows
    )

    p95 = times[math.ceil(len(times) * 0.95) - 1]

    peak = max(int(row["allThreads"]) for row in rows)

    stage = {
        "usuarios_configurados": users,
        "usuarios_activos_pico": peak,
        "muestras": len(rows),
        "errores_http": errors,
        "tasa_error_pct": round(errors * 100 / len(rows), 2),
        "duracion_s": round(time.monotonic() - start, 2),
        "crud_promedio_ms": round(statistics.mean(times), 2),
        "crud_p95_ms": p95,
        "crud_maximo_ms": max(times),
        "crud_muestras_bajo_300ms": sum(t < CRUD_MS for t in times),
        "cumple_umbral_p95": p95 < CRUD_MS,
        "cumple_todas_muestras_crud": max(times) < CRUD_MS,
        "concurrencia_observada": peak >= users
    }

    print(json.dumps(stage, indent=2), flush=True)

    return stage


try:
    verify_lab()

    for users in levels:
        stage = execute_stage(users)
        report["etapas"].append(stage)

        if (
            stage["tasa_error_pct"] >= MAX_ERROR_PCT
            or stage["crud_p95_ms"] > MAX_P95_MS
        ):
            report["estado"] = "CORTE_SEGURIDAD"
            break
    else:
        report["estado"] = "MEDICION_COMPLETA"

    report["alcanzados_200_usuarios"] = any(
        stage["usuarios_activos_pico"] >= 200
        for stage in report["etapas"]
    )

finally:
    (OUT / "resumen.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False),
        encoding="utf-8"
    )
    print("ESTADO:", report["estado"])
    print("REPORTE:", OUT / "resumen.json")

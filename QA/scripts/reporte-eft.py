#!/usr/bin/env python3

import argparse
import csv
import html
import json
import xml.etree.ElementTree as ET

from pathlib import Path
from datetime import datetime, timezone

parser = argparse.ArgumentParser()
parser.add_argument("--jest", required=True)
parser.add_argument("--selenium", required=True)
parser.add_argument("--carga", required=True)
parser.add_argument("--continuidad")
parser.add_argument("--out", required=True)
args = parser.parse_args()

out = Path(args.out)
out.mkdir(parents=True, exist_ok=True)

root = Path(__file__).resolve().parents[1]

def read(p):
    return json.loads(Path(p).read_text())

jest = read(args.jest)
cases = ET.parse(args.selenium).findall(".//testcase")
load = read(args.carga)

continuity = (
    read(args.continuidad)
    if args.continuidad
    else {"estado": "NO EVALUADO"}
)

tests = []

for suite in jest.get("testResults", []):
    for test in suite.get("assertionResults", []):
        tests.append({
            "herramienta": "Jest",
            "archivo": Path(suite["name"]).name,
            "caso": test.get("fullName", test["title"]),
            "estado": test["status"].upper(),
            "duracion_ms": test.get("duration")
        })

for case in cases:
    status = "PASSED"

    for tag, value in [
        ("failure", "FAILED"),
        ("error", "ERROR"),
        ("skipped", "SKIPPED")
    ]:
        if case.find(tag) is not None:
            status = value
            break

    tests.append({
        "herramienta": "Selenium",
        "archivo": case.get("classname"),
        "caso": case.get("name"),
        "estado": status,
        "duracion_ms": round(
            float(case.get("time", 0)) * 1000, 2
        )
    })

with (root / "trazabilidad/ERS-EFT.tsv").open() as f:
    trace = list(csv.DictReader(f, delimiter="|"))

stages = load.get("etapas", [])

summary = {
    "fecha_utc": datetime.now(timezone.utc).isoformat(),
    "jest": {
        "total": jest["numTotalTests"],
        "pass": jest["numPassedTests"],
        "fail": jest["numFailedTests"],
        "pending": jest["numPendingTests"]
    },
    "selenium": {
        "total": len(cases),
        **{
            status.lower(): sum(
                t["herramienta"] == "Selenium"
                and t["estado"] == status
                for t in tests
            )
            for status in [
                "PASSED", "FAILED", "ERROR", "SKIPPED"
            ]
        }
    },
    "carga": load,
    "continuidad": continuity,
    "trazabilidad": {
        "requisitos_identificados": len(trace),
        "cobertura_completa_certificada": False
    },
    "maximo_usuarios_activos_observados": max(
        (s["usuarios_activos_pico"] for s in stages),
        default=0
    ),
    "pruebas": tests
}

(out / "resumen.json").write_text(
    json.dumps(summary, indent=2, ensure_ascii=False)
)

with (out / "resultados.csv").open("w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=[
        "herramienta", "archivo", "caso",
        "estado", "duracion_ms"
    ])
    w.writeheader()
    w.writerows(tests)

def esc(value):
    return html.escape(str(value))

def table(rows, keys):
    header = "".join(
        f"<th>{esc(k)}</th>" for k in keys
    )

    body = ""

    for row in rows:
        body += "<tr>" + "".join(
            f"<td>{esc(row.get(k, ''))}</td>"
            for k in keys
        ) + "</tr>"

    return f"<table><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table>"

cards = [
    ("Jest", summary["jest"]),
    ("Selenium", summary["selenium"]),
    ("Carga", {
        "estado": load.get("estado"),
        "usuarios_activos_pico":
            summary["maximo_usuarios_activos_observados"]
    }),
    ("Continuidad", {
        "estado": continuity.get("estado")
    })
]

blocks = "".join(
    f"<article><h2>{esc(name)}</h2>"
    f"<pre>{esc(json.dumps(value, indent=2))}</pre></article>"
    for name, value in cards
)

page = """<!doctype html>
<html lang="es">
<meta charset="utf-8">
<title>Cuidarte+ EFT</title>
<style>
body{font:15px system-ui;margin:30px;background:#f3f5f9;color:#24364b}
main{max-width:1400px;margin:auto}
article,table{background:white;border-radius:8px;margin:16px 0}
article{padding:16px}
table{width:100%;border-collapse:collapse}
td,th{padding:9px;border-bottom:1px solid #ddd;text-align:left}
th{background:#24364b;color:white}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
pre{white-space:pre-wrap}
</style>
<main>
<h1>Cuidarte+ | Auditoria EFT</h1>
<p>Resultados reales de laboratorio sintetico.
FAIL no equivale automaticamente a un defecto confirmado.
La trazabilidad no certifica cumplimiento completo.</p>
"""

page += f'<div class="cards">{blocks}</div>'
page += "<h2>Mediciones de carga</h2>"

page += table(stages, [
    "usuarios_configurados",
    "usuarios_activos_pico",
    "muestras",
    "errores_http",
    "crud_promedio_ms",
    "crud_p95_ms",
    "crud_maximo_ms"
])

page += "<h2>Resultados automatizados</h2>"
page += table(tests, [
    "herramienta", "archivo", "caso",
    "estado", "duracion_ms"
])

page += "<h2>Trazabilidad ERS</h2>"
page += table(trace, list(trace[0]))
page += "</main></html>"

(out / "panel-eft.html").write_text(
    page, encoding="utf-8"
)

print("REPORTE CONSOLIDADO:", out)
print("JEST:", summary["jest"])
print("SELENIUM:", summary["selenium"])
print("CARGA:", load.get("estado"))
print("CONTINUIDAD:", continuity.get("estado"))

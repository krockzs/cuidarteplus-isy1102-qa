# Suite QA — Cuidarte+ / ISY1102 EP3 y EP4

Ocho casos ejecutables con Jest contra la API HTTP y PostgreSQL nativo; T-08 es manual, descrito en `T-08-MANUAL.md`.

| Caso | Prueba | Comportamiento esperado |
|---|---|---|
| T-01 | Autorización de roles | Un paciente no crea administradores |
| T-02 | Confidencialidad | Búsqueda clínica sin token es denegada |
| T-03 | Conservación | Eliminación no destruye examen clínico |
| T-04 | Auditoría de cambio real | Evento persistente con autor y fecha |
| T-05 | Criptografía | Las nuevas contraseñas no quedan en texto claro |
| T-06 | Calidad funcional/RUT | RUT con DV incorrecto es rechazado |
| T-07 | Rendimiento | Listado en menos de 300 ms (NFR-PERF-1) |
| T-08 | Usabilidad manual | Funciona búsqueda prometida por médico |
| T-09 | Carga de archivos | Contenido discordante con MIME es rechazado |

**Interpretación:** Jest `PASS` significa que *el sistema cumple ese criterio*. Jest `FAIL` significa que *se observó un incumplimiento*, siempre que el entorno esté listo y no exista error de preparación. No alterar los tests para forzar un PASS.

**Ámbito:** exclusivamente laboratorio aislado y con datos ficticios. Test T-03 ejecuta borrado sobre una ficha temporal; T-01 y T-05 crean usuarios temporales y después los limpian. `QA/helpers/db.js` exige la base `cuidarteplus_qa`, marcador QA y `QA_ALLOW_MUTATIONS=YES`.

Comandos principales desde la carpeta raíz:

```bash
bash scripts/00-preparar-rizen.sh
bash scripts/01-laboratorio.sh
bash scripts/02-ejecutar-jest.sh
bash scripts/06-empaquetar-evidencias.sh
```

Los resultados se guardan fuera de Git en `QA/reportes/` y `QA/evidencias/`. Se recomienda capturar pantalla de `reporte-ep3.html` para la defensa. Las referencias ISO y legales se contrastarán con el ERS y los resultados reales en la fase documental, sin confundir una falla técnica con una infracción legal formalmente determinada.

## EFT - Auditoria final

- 168 pruebas Jest proyectadas.
- 32 casos Selenium, incluidos los seis historicos.
- Carga progresiva: 1, 4, 8, 16, 24, 50, 100, 150 y 200 usuarios.
- Respaldo y recuperacion PostgreSQL nativa.
- Matriz ERS: `QA/trazabilidad/ERS-EFT.tsv`.
- Informe consolidado: `QA/scripts/reporte-eft.py`.

Los resultados no se modifican para conseguir PASS.
Los requisitos parcialmente evaluados o pendientes deben declararse.
La disponibilidad mensual, cumplimiento legal y cobertura completa
no se certifican mediante un ensayo corto.

Los workflows conservan evidencias aun cuando existen FAIL.
No existe despliegue publico autorizado.

### Certificacion local EFT - 2026-12-06

| Control | Resultado |
|---|---|
| Jest | 168 pruebas: 123 PASS, 45 FAIL |
| Suites Jest | 28 ejecutadas, 0 errores de ejecucion de suites |
| Selenium | 32 casos: 28 PASS, 3 FAIL, 1 SKIP |
| JMeter | 9 etapas, 200 usuarios virtuales activos |
| Peticiones JMeter | 2212, sin errores HTTP |
| Latencia p95 con 200 usuarios | 5027 ms |
| Integridad clinica durante carga | PASS |
| Rendimiento CRUD inferior a 300 ms | FAIL |
| Rendimiento movil promedio | 11047.11 ms, FAIL |
| Respaldo PostgreSQL | 164.08 ms |
| Restauracion independiente | 678.97 ms |
| Recuperacion API | 414.31 ms |
| Integridad restaurada | 9 tablas verificadas |
| Disponibilidad mensual | No evaluada |
| Requisitos identificados | 41 |

La ejecucion integral fue completada.
El aplicativo no supera los controles de calidad y seguridad.
Los resultados no representan 45 vulnerabilidades independientes:
varios casos pueden corresponder a una misma causa raiz.

La carga utiliza usuarios virtuales, credenciales sinteticas
compartidas y un escenario acotado de login y lectura.

BACKEND y FRONTEND permanecen sin modificaciones.

"""EFT: compatibilidad, accesibilidad y rendimiento UI local."""

import json
import os
import re
import shutil
import time
from pathlib import Path

import pytest

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

URL = "http://127.0.0.1:3333"
OUT = Path(os.environ["EFT_UI_REPORT"])
OUT.mkdir(parents=True, exist_ok=True)


def evidence(name, data):
    (OUT / f"{name}.json").write_text(
        json.dumps(data, indent=2, ensure_ascii=False),
        encoding="utf-8"
    )


@pytest.fixture(params=["chrome", "firefox"])
def browser(request):
    engine = request.param

    if engine == "chrome":
        options = webdriver.ChromeOptions()
        options.add_argument("--headless=new")
        options.add_argument("--window-size=1440,900")
        options.add_argument("--disable-dev-shm-usage")
        options.binary_location = shutil.which("google-chrome")
        driver = webdriver.Chrome(options=options)

    else:
        options = webdriver.FirefoxOptions()
        options.add_argument("-headless")
        options.binary_location = shutil.which("firefox-esr") or shutil.which("firefox")
        driver = webdriver.Firefox(options=options)

    driver.set_window_size(1440, 900)
    driver.set_page_load_timeout(35)

    try:
        yield driver

    finally:
        name = re.sub(
            r"[^a-zA-Z0-9_-]", "_", request.node.name
        )

        evidence(name + "_browser", {
            "navegador": driver.capabilities.get("browserName"),
            "version": driver.capabilities.get("browserVersion")
        })

        driver.save_screenshot(str(OUT / f"{name}.png"))
        driver.quit()


def open_login(driver):
    driver.get(URL + "/login")

    WebDriverWait(driver, 20).until(
        EC.visibility_of_element_located(
            (By.ID, "nombre_usuario")
        )
    )


def login(driver, role="admin"):
    open_login(driver)

    credentials = {
        "admin": ("qa_admin", "demo_admin_qa"),
        "medico": ("qa_medico", "demo_medico_qa"),
        "paciente": ("qa_paciente", "demo_paciente_qa")
    }

    username, password = credentials[role]

    driver.find_element(
        By.ID, "nombre_usuario"
    ).send_keys(username)

    driver.find_element(
        By.ID, "password"
    ).send_keys(password)

    driver.find_element(
        By.CSS_SELECTOR, '[data-testid="button-login"]'
    ).click()

    WebDriverWait(driver, 35).until(
        EC.url_contains("/home")
    )

    WebDriverWait(driver, 35).until(
        EC.text_to_be_present_in_element(
            (By.TAG_NAME, "body"), "Bienvenido"
        )
    )


def engine(driver):
    return driver.capabilities["browserName"]


def test_01_login_compatible(browser):
    login(browser)

    assert "/home" in browser.current_url
    assert "qa_admin" in browser.page_source


def test_02_registro_accesible(browser):
    open_login(browser)

    browser.find_element(
        By.CSS_SELECTOR, '[data-testid="link-registro"]'
    ).click()

    WebDriverWait(browser, 15).until(
        EC.url_contains("/registro")
    )

    assert browser.find_elements(
        By.CSS_SELECTOR, "input"
    )


@pytest.mark.parametrize(
    "width,height",
    [(375, 812), (768, 1024), (1440, 900)]
)
def test_03_diseno_responsivo(browser, width, height):
    browser.set_window_size(width, height)
    open_login(browser)

    result = browser.execute_script("""
        return {
            ancho: window.innerWidth,
            documento: document.documentElement.scrollWidth,
            controles: [...document.querySelectorAll(
                'input,button,a'
            )].filter(e => e.getBoundingClientRect().width > 0)
            .map(e => ({
                dentro: e.getBoundingClientRect().left >= -1 &&
                        e.getBoundingClientRect().right <=
                        window.innerWidth + 1
            }))
        };
    """)

    evidence(f"responsive_{engine(browser)}_{width}", result)

    assert result["documento"] <= result["ancho"] + 1
    assert all(x["dentro"] for x in result["controles"])


def test_04_tipografia_legible(browser):
    open_login(browser)

    result = browser.execute_script("""
        return [...document.querySelectorAll(
            'label,input,button,p,a,h1,h2'
        )].filter(e => {
            const r=e.getBoundingClientRect();
            return r.width>0 && r.height>0;
        }).map(e => ({
            elemento:e.tagName,
            fuente_px:parseFloat(
                getComputedStyle(e).fontSize
            )
        }));
    """)

    evidence(f"tipografia_{engine(browser)}", result)

    assert result
    assert all(x["fuente_px"] >= 12 for x in result)


def test_05_etiquetas_accesibles(browser):
    open_login(browser)

    fields = []

    for name in ["nombre_usuario", "password"]:
        field = browser.find_element(By.ID, name)

        fields.append({
            "campo": name,
            "nombre_accesible": field.accessible_name,
            "aria_label": field.get_attribute("aria-label"),
            "aria_labelledby": field.get_attribute(
                "aria-labelledby"
            )
        })

    evidence(f"etiquetas_{engine(browser)}", fields)

    assert all(x["nombre_accesible"] for x in fields)


def test_06_navegacion_teclado(browser):
    from selenium.webdriver.common.keys import Keys

    open_login(browser)

    first = browser.find_element(
        By.ID, "nombre_usuario"
    )

    first.click()
    first.send_keys(Keys.TAB)

    active = browser.switch_to.active_element

    result = {
        "campo_siguiente": active.get_attribute("id"),
        "tipo": active.get_attribute("type")
    }

    evidence(f"teclado_{engine(browser)}", result)

    assert result["campo_siguiente"] == "password"


def test_07_controles_tactiles(browser):
    browser.set_window_size(390, 844)
    open_login(browser)

    result = browser.execute_script("""
        return [...document.querySelectorAll(
            'input,button'
        )].filter(e => {
            const r=e.getBoundingClientRect();
            return r.width>0 && r.height>0;
        }).map(e => {
            const r=e.getBoundingClientRect();
            return {
                elemento:e.tagName,
                ancho:r.width,
                alto:r.height
            };
        });
    """)

    evidence(f"controles_{engine(browser)}", {
        "criterio_operativo_px": 44,
        "elementos": result
    })

    assert result
    assert all(
        x["ancho"] >= 44 and x["alto"] >= 44
        for x in result
    )


def test_08_paciente_accede_resultados(browser):
    login(browser, "paciente")
    browser.get(URL + "/mis-resultados")

    WebDriverWait(browser, 25).until(
        EC.url_contains("/mis-resultados")
    )

    body = browser.find_element(By.TAG_NAME, "body")

    WebDriverWait(browser, 25).until(
        lambda d: "resultado" in body.text.lower()
    )

    assert "/login" not in browser.current_url


def test_09_ayuda_contextual(browser):
    login(browser)

    browser.get(URL + "/ayuda")

    WebDriverWait(browser, 20).until(
        EC.text_to_be_present_in_element(
            (By.TAG_NAME, "body"), "Ayuda"
        )
    )


def test_10_paciente_no_accede_administracion(browser):
    login(browser, "paciente")

    browser.get(URL + "/usuarios")

    WebDriverWait(browser, 20).until(
        lambda d: "/usuarios" not in d.current_url
        or "no autorizado" in d.find_element(
            By.TAG_NAME, "body"
        ).text.lower()
        or "acceso denegado" in d.find_element(
            By.TAG_NAME, "body"
        ).text.lower()
    )

    evidence(f"restriccion_{engine(browser)}", {
        "ruta": browser.current_url,
        "acceso_administrativo": False
    })


def test_11_rendimiento_movil_chrome(browser):
    if engine(browser) != "chrome":
        pytest.skip("Emulacion CDP disponible en Chrome")

    login(browser)

    browser.set_window_size(390, 844)

    browser.execute_cdp_cmd("Network.enable", {})
    browser.execute_cdp_cmd(
        "Network.setCacheDisabled",
        {"cacheDisabled": True}
    )

    browser.execute_cdp_cmd(
        "Network.emulateNetworkConditions",
        {
            "offline": False,
            "latency": 100,
            "downloadThroughput": 10_000_000 / 8,
            "uploadThroughput": 2_000_000 / 8
        }
    )

    measurements = []

    for _ in range(3):
        started = time.perf_counter()

        browser.get(URL + "/home")

        WebDriverWait(browser, 30, poll_frequency=0.05).until(
            EC.text_to_be_present_in_element(
                (By.TAG_NAME, "body"), "Bienvenido"
            )
        )

        measurements.append(
            round((time.perf_counter() - started) * 1000, 2)
        )

    evidence("rendimiento_movil_chrome", {
        "requisito": "NFR-PERF-2",
        "latencia_emulada_ms": 100,
        "descarga_mbps": 10,
        "subida_mbps": 2,
        "umbral_exclusivo_ms": 2000,
        "muestras_ms": measurements,
        "promedio_ms": sum(measurements) / len(measurements)
    })

    assert all(ms < 2000 for ms in measurements)

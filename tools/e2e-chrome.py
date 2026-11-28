"""E2E test M0 harnessu ve skutečném Chrome s virtuálním mikrofonem.

Chrome dostane jako mikrofon WAV (tools/make-e2e-wav.mjs): klid → VVV → klid →
"CQ CQ DE OK1JDV K". Test stiskne POWER a ověří celý řetězec: AudioWorklet
(detektor v1.2), getSettings, měření přenosu, kalibraci VVV, CAL OK, dozvuk
kalibrace mimo dekodér a dekódování textu. Neověřuje akustiku (to dělá test
na skutečném zařízení).

Použití:  node tools/make-e2e-wav.mjs /tmp/vqrp-e2e.wav 2500
          python3 tools/e2e-chrome.py /tmp/vqrp-e2e.wav 2500 A
          (700 Hz bez zpětné vazby reproduktoru → očekávaný režim C)
"""
import functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WAV = sys.argv[1] if len(sys.argv) > 1 else '/tmp/vqrp-e2e.wav'
FB = float(sys.argv[2]) if len(sys.argv) > 2 else 2500.0
MODE = sys.argv[3] if len(sys.argv) > 3 else 'A'
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def main():
    srv = serve()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    errors, console = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=[
            '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
            f'--use-file-for-fake-audio-capture={WAV}', '--autoplay-policy=no-user-gesture-required'])
        page = browser.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: console.append(f'{m.type}: {m.text}'))
        page.goto(url)
        page.click('#power')
        page.wait_for_function("window.vqrpM0 && vqrpM0.state()==='CAL_OK'", timeout=60000)
        page.wait_for_function("document.getElementById('decoded').textContent.includes('OK1JDV K')", timeout=60000)
        decoded = page.inner_text('#decoded')
        page.wait_for_timeout(1200)
        # Průchod kódem testů na zařízení (bez akustické smyčky hodnoty nehodnotíme).
        page.click('#traffic'); page.wait_for_timeout(1500); page.click('#traffic')
        page.evaluate('vqrpM0.runLoop()')
        page.wait_for_function("vqrpM0.protocol().tests.loop.length === 1", timeout=20000)
        # Diagnostika přeslechu se zkráceným krokem (průchod kódem a struktura výsledku).
        page.evaluate('vqrpM0.runXt({ stepSeconds: 3 })')
        page.wait_for_function("vqrpM0.protocol().tests.xtSeries.length === 1", timeout=120000)
        xt_text = page.inner_text('#xtSummary')
        proto = page.evaluate('vqrpM0.protocol()')
        page.click('#power')
        page.wait_for_function("vqrpM0.state()==='OFF'", timeout=10000)
        browser.close()
    srv.shutdown()

    cal = proto['calibration']['result'] or {}
    checks = {
        'bez chyb stránky': not errors,
        'getSettings ověřeno': proto['audio']['settingsCheck'] is not None,
        'kalibrace prošla': bool(cal.get('ok')),
        'f_b do 1 %': abs(cal.get('fbHz', 0) - FB) <= FB * 0.01,
        'WPM do 15 %': abs(cal.get('wpm', 0) - 18) <= 2.7,
        f'režim ochrany {MODE}': (proto['protection'] or {}).get('mode') == MODE,
        'dekódováno CQ CQ DE OK1JDV K': 'CQ CQ DE OK1JDV K' in decoded,
        'VVV z kalibrace nevstoupilo do dekodéru': 'VVV' not in decoded,
        'worklet posílá ~60 zpráv/s': (proto['live'].get('workletLevelMsgsPerSec') or 0) >= 40,
        'test smyčky proběhl': len(proto['tests']['loop']) == 1,
        'verdikty v protokolu': 'P-01 nastavení mikrofonu respektováno' in proto.get('verdicts', {}),
        'diagnostika: 5 kroků série, 8 tónů, souhrn': (lambda x: len(x['series']) == 5 and len(x['harmonics']) == 8 and x['summary'] is not None)(proto['tests']['xtSeries'][0]),
        'diagnostika: tabulka v UI': 'mechanismus' in xt_text,
    }
    print(json.dumps({'decoded': decoded, 'xtSummary': xt_text, 'calibration': cal, 'protection': proto['protection'],
                      'audio': {k: proto['audio'][k] for k in ('sampleRate', 'baseLatency', 'outputLatency')},
                      'settingsCheck': proto['audio']['settingsCheck'], 'live': proto['live'],
                      'errors': errors, 'checks': checks}, ensure_ascii=False, indent=2))
    sys.exit(0 if all(checks.values()) else 1)


if __name__ == '__main__':
    main()

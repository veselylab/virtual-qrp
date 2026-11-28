# VIRTUAL QRP — By OK1JDV · milník M0

Ověření audio architektury virtuálního CW transceiveru na skutečném zařízení (spec v1.1, Z-MS-01).
**Není to finální UI.** Je to technický prototyp pro akustické testy a měření.

## Spuštění

Statický web, bez buildu a bez závislostí. Mikrofon vyžaduje HTTPS nebo `localhost`.

```bash
python3 -m http.server 8000      # pak http://localhost:8000
```

GitHub Pages: nahrát obsah repozitáře do větve `main`, Settings → Pages → Deploy from a branch → `main` / root.

## Testy

```bash
npm test                 # 46 testů v Node (20+), bez npm balíčků (~2 min)
npm run test:v12         # samostatně 54 testů CW QSO Trainer v1.2
npm run test:bulk        # hromadný round-trip 2 × 5000 relací
node tools/crosstalk-map.mjs 100      # mapa rizika přeslechu (model)
node tools/plan-model.mjs slabý střední   # experiment kmitočtového plánu na modelu (M0.3)
node tools/make-e2e-wav.mjs /tmp/e2e.wav 2500 && python3 tools/e2e-chrome.py /tmp/e2e.wav 2500 A
```

## Struktura

| Cesta | Obsah |
| --- | --- |
| `lib/v12/` | Jádro CW QSO Trainer v1.2 (detektor, Classifier, MorseCode…) se dvěma záplatami, viz `PATCHES.md` |
| `m0/events.js` | ONE EVENT MODEL — `KeyEvent {type, t, src}` |
| `m0/dsp.js` | Virtuální CW filtr, notch, render přijímače, FFT, WAV |
| `m0/detector-runner.js` | Detektor v1.2 mimo audio vlákno (kalibrace, testy) |
| `m0/calibration.js` | Analýza VVV, volba ochrany A–D, přeslech |
| `m0/traffic.js` | Deterministický provoz na pásmu (seed) |
| `m0/decode.js` | Dekódování událostí Classifierem v1.2 |
| `m0/xt-analysis.js` | Analýza diagnostiky přeslechu: úrovně, sklon dB/dB, mechanismus (M0.1) |
| `m0/plan.js` | Experiment kmitočtového plánu: složky bzučáku, rezerva, klíčování, pořadí a doporučení dvojice (M0.3) |
| `m0/audio-io.js` | Jediná vrstva nad Web Audio a mikrofonem |
| `m0/capture-worklet.js` | Zachytávání surového zvuku (kalibrace, WAV) |
| `m0/harness.js`, `index.html` | Prototyp pro testy na zařízení a protokol JSON |
| `tests/` | Automatizované testy (`node --test`) |
| `tools/` | v1.2 testy, mapa přeslechu, model kmitočtového plánu, E2E v Chrome |
| `docs/` | ADR, postup testu na zařízení, výsledky |

## Dokumenty

- `docs/M0-ADR.md` — architektonická rozhodnutí, odchylky od specifikace, zjištění k rozhodnutí
- `docs/M0-TEST-PROTOCOL.md` — postup akustického testu na Chromebooku a iPhonu
- `docs/M0-RESULTS.md` — výsledky automatizovaných testů a modelu

# lib/v12 — převzaté jádro CW QSO Trainer v1.2

Zdroj: `veselylab/cw-qso-trainer`, commit `cb5a118a17f4ef325a06ff78459436718fad9d98` („Fáze 1 (v1.2)“).
Soubory `app.js` a `cw-worklet.js` jsou zkopírovány beze změny, s výjimkou dvou záplat níže.
Obě záplaty zachovávají původní výchozí chování. Všech 54 původních akceptačních testů
prochází nad záplatovanými soubory (`npm run test:v12`, a také v `npm test`).

## Záplata 1 — `cw-worklet.js`: nastavitelný rozsah tónu detektoru

Důvod: v1.2 omezuje tón příposlechu natvrdo na 300–1200 Hz. Bzučák klíče bývá i piezo 2–4 kHz
a fyzické oddělení od příjmu (spec v1.1, kap. 8, V1) takový tón přímo vyžaduje.

- V konstruktoru přidáno `this.minHz=300; this.maxHz=1200;` (výchozí = původní meze).
- Zpráva `config` nově přijímá `minHz` a `maxHz`. Svorka `freq` používá `this.minHz` / `this.maxHz`
  místo konstant 300 / 1200. Horní mez je omezena na `sampleRate/2 − 200`.

## Záplata 2 — `app.js`: vypnutelný autostart UI traineru

Důvod: `app.js` při načtení v prohlížeči sám spouští `TrainerUI`. Virtual QRP z něj potřebuje
jen čisté jádro (MorseCode, RNG, Classifier, pickTonePeak, estimateHandTiming, QSOEngine…).

- Podmínka autostartu rozšířena na `typeof document!=='undefined' && !globalThis.VQRP_EMBED`.
- Stránka Virtual QRP nastaví `globalThis.VQRP_EMBED = true` dřív, než modul načte.

Žádná jiná změna. Rozdělení `app.js` na jádro a UI traineru je práce pro M1.

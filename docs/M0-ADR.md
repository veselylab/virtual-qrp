# VIRTUAL QRP — M0: architektonická rozhodnutí (ADR)

Stav: předloženo k nezávislému auditu · 28. 11. 2026 · doplněno M0.1 (diagnostika přeslechu)
Závazný podklad: Vývojová specifikace v1.1. DESIGN FREEZE platí, M0 se UI netýká (Z-MS-04).

## Cíl M0

Ověřit audio architekturu na skutečném iPhonu a desktopu (Chromebook) dřív, než vznikne finální UI (Z-MS-01).
M0 dodává: čisté jádro audio cesty, prohlížečový harness pro akustické testy, automatizované testy a protokol měření.
Výstupem M0 není produkt, ale **naměřená data** pro předpoklady P-01 až P-07, P-10 až P-13 a cíle C-01 a C-06.

## Pět principů a jak je M0 naplňuje

| Princip | Naplnění v M0 |
| --- | --- |
| ONE EVENT MODEL | Jediný datový typ mezi moduly: `KeyEvent {type: 'down'\|'up', t, src}` (`m0/events.js`). Produkuje ho detektor mikrofonu, syntéza stanic i testy. LINK (M5) bude přenášet tytéž události. |
| PHYSICS FIRST | Oddělení frekvencí (V1 filtr, V2 posun tónu, V3 notch), úzkopásmový detektor (V4), práh z naměřené úrovně bzučáku, strop výstupu daný konstrukcí (V6). Softwarová kompenzace V5 zatím **není** — čeká na měření (ADR-06). |
| SELF-CALIBRATING | VVV změří tón, odstup, tempo, poměr čárka/tečka a asymetrii hran a zároveň ověří, že detekce funguje za běžícího šumu pásma. Neprojde-li, SEND VVV svítí dál a důvod je v diagnostice. |
| CW IS THE INTERFACE | M0 nemá žádné nastavení audia. Jediný vstup operátora je klíč (VVV). Ovládání Morseovkou přibude s QSO Engine (M3). |
| SELF-TESTING | Celé jádro běží v Node bez prohlížeče a bez závislostí: 30 testů včetně 54 testů v1.2 a hromadného běhu tisíců relací. Navíc E2E test v Chrome s virtuálním mikrofonem. |

## Rozhodnutí

### ADR-01 Jádro v1.2 převzato, dvě minimální záplaty
Soubory `app.js` a `cw-worklet.js` z `veselylab/cw-qso-trainer@cb5a118` jsou v `lib/v12/` beze změny kromě dvou záplat (`lib/v12/PATCHES.md`):
1. nastavitelný rozsah tónu detektoru (výchozí 300–1200 Hz zachován, Virtual QRP posílá 200–4500 Hz — piezo bzučáky),
2. vypnutelný autostart UI traineru (`globalThis.VQRP_EMBED`).

Důkaz: všech 54 původních testů prochází nad záplatovanými soubory (`npm run test:v12` i v `npm test`).
Rozdělení `app.js` na jádro a UI traineru je práce pro M1.

### ADR-02 ONE EVENT MODEL
`KeyEvent` je jediný formát přechodu klíče. Adaptéry: `fromMorse` (text → události, časování MorseCode v1.2), `fromDetectorEdge` (hrana workletu → událost, čas z audio hodin), `feedClassifier` (událost → Classifier v1.2). `validate` hlídá invarianty (střídání, monotónní čas).
Důvod: jedna testovatelná hranice mezi audio vrstvou a logikou. LINK, QSO Engine i testy pracují se stejným typem.

### ADR-03 Jeden detektor pro worklet, kalibraci i testy
V AudioWorkletu běží `ToneDetectorProcessor` v1.2. Kalibrace i všechny testy pouštějí **tentýž** procesor offline v blocích po 128 vzorcích (`m0/detector-runner.js`, postup převzatý z v1.2 `offlineDecode`). Druhá implementace DSP neexistuje.

### ADR-04 Kalibrace jedinou analýzou zachyceného zvuku
v1.2 kalibrovala ve dvou fázích (vyhledání tónu, pak tempo). Spec v1.1 chce jen VVV, proto M0 analyzuje zachycený zvuk najednou (`analyzeVVV`):
`pickTonePeak` (tón) → detektor (hrany) → `estimateHandTiming` (tempo, asymetrie) → `Classifier` (text) → kritéria Z-CAL-02.
Analýza běží každou 1 s nad oknem od rozsvícení SEND VVV (max. 20 s). Všechny meze jsou v `CAL_DEFAULTS` (P-09).

### ADR-05 Výstup předpočítaný v čistém JS
Šum pásma (smyčka 8 s) a provoz stanic (smyčka 60 s) se počítají funkcí `renderReceiver` do AudioBufferů: Butterworth 4. řádu horní a dolní propust (virtuální CW filtr 500 Hz, 24 dB/okt.) a notch na f_b. Ve Web Audio zbývá jen `GainNode` (AF GAIN).
Důvod: tentýž kód testují testy v Node. Nepoužívá se BiquadFilterNode ani DynamicsCompressorNode, takže chování nezávisí na implementaci prohlížeče.
**V6 (limitér) je splněn konstrukcí:** výstup je normován na špičku nejvýše −6 dBFS a AF GAIN ≤ 1. Odchylka od doslovného „limitéru“ v Z-XT-01 — ke schválení.

### ADR-06 Ochrana proti přeslechu: V5 zatím ne
Implementováno: V1, V2, V3, V4, V6 a práh detektoru z naměřené úrovně bzučáku (`signalLevel`, mechanismus v1.2).
**V5 (referenční hradlo) není implementováno.** Podle principu „každá vrstva musí být ospravedlněna měřením“ se o V5 rozhodne podle C-06 na zařízení.
Model (`tools/crosstalk-map.mjs`, `docs/M0-RESULTS.md`) ukazuje 0 falešných hran pro bzučák ≥ 1,5 kHz u mírného i středního reproduktoru.
Odchylka od Z-XT-01 („implementují se všechny vrstvy V1–V6“) — **vyžaduje rozhodnutí zadavatele** po měření.

### ADR-07 Měření přenosu z náběhu šumu pásma (P-05)
Po zapnutí: 1 s spektrum mikrofonu bez výstupu, náběh šumu pásma, 1 s spektrum se šumem. Rozdíl na f_b (±25 Hz) = přeslech v dB. Používá se jen pro rozlišení režimů C a D. Žádný testovací tón.

### ADR-08 Dozvuk kalibrace se počítá od posledního prvku VVV
Z-CAL-04: kalibrační znaky nesmí do dekodéru. Dekodér se aktivuje po 1,5 s klidu **od posledního prvku VVV** (ne od rozsvícení CAL OK).
Chybu původní varianty odhalil E2E test v Chrome: operátor začal vysílat 1,2 s po CAL OK a celé CQ se ztratilo. Opraveno, E2E ji nyní hlídá.

### ADR-09 getSettings: rozhodují EC, NS a AGC
P-01 hodnotí `echoCancellation`, `noiseSuppression`, `autoGainControl`. Počet kanálů je jen informace: Chrome (i virtuální zařízení) vrací 2 kanály i při požadavku 1. Detektor i záznam čtou vždy kanál 0. Při nesouladu jeden pokus `applyConstraints()` a nové ověření. Aplikace pokračuje vždy, o použitelnosti rozhoduje kalibrace na skutečném signálu.

### ADR-10 iOS a životní cyklus
- `navigator.audioSession.type = 'play-and-record'`, kde existuje (P-02).
- AudioContext vzniká a `resume()` se volá synchronně v obsluze kliknutí POWER, teprve potom `getUserMedia` (iOS gesto).
- Screen Wake Lock při zapnutí, obnova po návratu na popředí (P-10).
- Návrat z pozadí: pokus o `resume()`; když selže, výzva „klepni“. Ukončená stopa mikrofonu → nové `getUserMedia` a návrat do SEND VVV (P-12, Z-AUD-12).

### ADR-11 Testování bez závislostí
`node --test` (Node 22), žádné npm balíčky. E2E v Chrome přes Playwright s `--use-file-for-fake-audio-capture` (vývojový nástroj, není součást aplikace). Hromadné testy běží na 16 kHz kvůli rychlosti, detektor je na vzorkovací frekvenci nezávislý.

### ADR-12 Harness není finální UI
`index.html` je technický prototyp: POWER, lampy, AF GAIN, testy, protokol, diagnostika. Finální UI podle design freeze vznikne v M2. Kód harnessu (`m0/harness.js`) se do produktu nepřenáší, jádro (`m0/*.js` kromě harnessu) ano.

### ADR-13 Diagnostika přeslechu jen měří (M0.1)
Po C-06 FAIL na Chromebooku zadavatel nařídil: nejdřív měřit, potom opravovat. Diagnostika (`m0/xt-analysis.js`, tlačítko v harnessu) nemění detektor, kalibraci ani ochranu. Měří:
1. klidový základ (výstup ztlumen),
2. **test harmonických:** čistý sinus na f_b/2 a f_b/3 (−6 dBFS) při AF 25/50/75/100 %, úroveň na f_b ±25 Hz,
3. **sérii provozu:** AF 0/25/50/75/100 %, stejný provoz jako C-06 (seed 2026), hrany, falešné znaky, rezerva, úrovně na f_b ±80 Hz a v propusti.

Mechanismus se určí ze **sklonu úrovně na f_b vůči zisku výstupu** (dB/dB): ≈1 lineární přenos, ≈2 druhý řád (H2/IM2), ≈3 třetí řád. Fyzikální vlastnost, nevyžaduje model reproduktoru. Ověřeno testy v Node na syntetickém reproduktoru s H2, H3 a lineárním únikem.

## Zjištění pro zadavatele (rozhodnout po měření na zařízení)

| ID | Zjištění | Návrh |
| --- | --- | --- |
| F-1 | Ochranné pásmo G = 150 Hz (P-09) v modelu nestačí pro bzučák 1,0–1,45 kHz a pro režim B: rezerva pod prahem 0–8 dB, u středního reproduktoru falešné hrany. Příčina: strmost filtru 24 dB/okt. a šířka detektoru ±76 Hz. | Nahradit G v Hz požadavkem na útlum ≥ 30 dB na f_b ± šířka detektoru. Důsledek: reproduktor spolehlivě jen pro bzučák nad ~1,5–2 kHz, cvičné oscilátory 500–1000 Hz → sluchátka (režim C). |
| F-2 | Silně zkreslující reproduktor vytváří harmonické provozu (pásmo 3. harmonické 1,05–2,55 kHz). V modelu „tvrdý“ reproduktor: rezerva 0–3 dB pro bzučák 1,5–3,1 kHz. Notch to neřeší, zkreslení vzniká až v reproduktoru. | Rozhodne C-06 na zařízení. Možnosti podle výsledku: nižší strop výstupu, V5, nebo doporučit piezo nad 3,2 kHz. |
| F-3 | V5 není implementováno (ADR-06). | Implementovat jen tehdy, když C-06 na zařízení selže při bzučáku mimo propust. |
| F-4 | V6 splněno konstrukcí, ne limitérem (ADR-05). | Schválit. |
| F-5 | Syntetická přesnost dekódování je 100 % (C-02 model). To o skutečném klíčování nic neříká. | Korpus reálných nahrávek z M0 (tlačítko Nahrát WAV) se stane regresním testem M1. |
| F-6 | **Chromebook:** kalibrace se 20 s zamykala na 431,6 Hz místo bzučáku 1504 Hz. `pickTonePeak` hledá maximum spektra; šum pásma z reproduktoru (silná vazba) vytvořil v dlouhém okně vyšší vrchol než bzučák. | Po měření: hledat tón podle kontrastu klíč dole / nahoře (modulace), ne podle maxima. Zatím beze změny. |
| F-7 | **Chromebook:** akustická smyčka 164 ms při `outputLatency` 25 ms → vstupní cesta (USB webkamera C920 + ChromeOS) ~130 ms. Dekódování to neovlivní (relativní časy), ale prodlouží reakci lampy KEY a spotřebuje rozpočet LINK C-07 (< 150 ms). | Změřit na iPhonu a s vestavěným mikrofonem. Do C-07 započítat vstupní latenci zařízení. |
| F-8 | Generátor provozu dává stanicím odstup ±900 Hz od p, takže část tónů vychází pod 200 Hz i záporně. Takový provoz je nerealistický. | Opravit po sérii měření; zatím ponecháno kvůli porovnatelnosti s C-06 (seed 2026). |
| F-9 | **Chromebook:** P-03 hlásí 4 zastavení audio hodin (minimum 0 %), pravděpodobně souběžně s přepínáním oken. | M0.1 zapisuje každé zastavení do událostí s časem. |

## Mapování předpokladů na měření M0

| Předpoklad / cíl | Kde se měří | Pole v protokolu JSON |
| --- | --- | --- |
| P-01 getSettings | automaticky po zapnutí | `audio.settingsCheck`, `verdicts["P-01…"]` |
| P-02 výstup iPhonu | sluchem + poznámka | `audio.audioSession`, `notes` |
| P-03 AudioWorklet | zprávy workletu/s, poměr audio a reálného času | `live`, `verdicts["P-03…"]` |
| P-04 tón bzučáku | kalibrace | `calibration.result.fbHz`, `protection.mode` |
| P-05 přenos z náběhu šumu | po zapnutí | `protection.leakageDbAtFb` |
| P-06, C-06 přeslech | test 60 s / 10 min | `tests.c06[]` (hrany, falešné znaky, rezerva dB) |
| P-07, C-01 latence | synteticky v testech; na zařízení doručení hrany a test smyčky | `live.deliveryLagMs`, `tests.loop[]` |
| P-10 Wake Lock | automaticky | `verdicts["P-10…"]`, `lifecycle` |
| P-11 PWA a oprávnění | spuštění z plochy | `device.displayMode`, `permission` |
| P-12 pozadí | zamknutí, přepnutí aplikace | `lifecycle`, `verdicts["P-12…"]` |
| P-13 jádro v1.2 ve workletu | kalibrace a živé dekódování | `verdicts["P-13…"]` |

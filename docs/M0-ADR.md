# VIRTUAL QRP — M0: architektonická rozhodnutí (ADR)

Stav: předloženo k nezávislému auditu · 28. 11. 2026 · doplněno M0.1 (diagnostika přeslechu) a M0.2 (zařízení, složky bzučáku, saturace)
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

### ADR-14 M0.2: měření doplněno o zařízení, složky bzučáku a saturaci
- Protokol zapisuje skutečně použitý vstup a výstup (`enumerateDevices`, výchozí zařízení) a každou změnu zařízení za běhu.
- Při CAL OK se změří složky tónu bzučáku (`toneComponents`): vrcholy spektra, základní tón a pořadí harmonické, na které detektor pracuje. Rozhodování kalibrace se nemění.
- Diagnostika přeslechu pozná saturaci vstupu (základní tón neroste se ziskem) a nemonotónní odezvu. Sklon počítá jen z lineární oblasti a nespolehlivý verdikt označí slovem NESPOLEHLIVÉ.
- Poloha AF GAIN platí od zapnutí (dřív vždy 50 %).

### ADR-15 M0.3: kalibrace VVV při ztlumeném výstupu (pokyn zadavatele)
Během SEND VVV je šum pásma ztlumený a provoz zastavený. Po CAL OK se výstup vrátí.
- **Odchylka od Z-CAL-01.** Podle specifikace šum pásma naběhne v kroku 3 a hraje i v krocích 4–6 (SEND VVV, klíčování, detekce f_b). M0.3 ho v krocích 4–6 ztlumí. Udělané na pokyn zadavatele, protože F-6 ukázal, že šum z reproduktoru při silné vazbě přehluší bzučák v `pickTonePeak`.
- Přenos šumu na f_b (volba ochrany A–D) se dál měří ve fázi MEASURE před kalibrací. `analyzeVVV` a `selectProtection` se nemění.
- Záznam VVV se ponechá v paměti. Z něj se v experimentu ADR-16 měří úroveň každé složky bzučáku bez rušení výstupem.
- Riziko: kalibrace neověří, že bzučák je slyšet i přes běžící příjem. To ověřuje fáze klíčování v ADR-16 a C-06.

### ADR-16 M0.3: experiment kmitočtového plánu (PHYSICS FIRST)
Otázka zadavatele: je výhodnější detekovat základní tón bzučáku (501,2 Hz) s příjmem posunutým nahoru, nebo některou harmonickou? Rozhodnutí podle měření na zařízení, ne podle modelu. Detektor v1.2 ani kalibrace se nemění. Experiment jen měří a umožní dočasně vyzkoušet nejlepší dvojici.
- **Kandidáti f_d:** složky bzučáku z kalibrace (do 30 dB pod nejsilnější, 200–4500 Hz, nejvýš 4) a kalibrovaný f_b. Pro každou složku se ze záznamu VVV změří `signalLevel` a odstup. Složka s odstupem pod 20 dB nebo s chybně dekódovaným VVV je „slabá“ a není doporučitelná.
- **Konfigurace RX:** p ∈ {600, 1000, 1300} Hz × šířka W ∈ {500, 200} Hz (6 konfigurací). Notch výstupu se dá na každou složku mimo propust. Složka v propusti (|f − p| < W/2 + 50 Hz) se notchovat nedá, protože by vyřízla příjem. Takové dvojice se měří, ale řadí se na konec.
- **Provoz:** stejný generátor, odstup stanic ±(W/2 + 300) Hz kolem p. Je to realističtější než ±900 Hz z C-06 (F-8). C-06 zůstává beze změny kvůli porovnatelnosti.
- **Měření:** pro každou konfiguraci a hlasitost (provozní AF z posuvníku a 100 %) se nahraje 15 s mikrofonu. Pak se tímtéž detektorem v1.2 offline vyhodnotí každý kandidát. Výstupem je rezerva v dB (nejmenší odstup prahu od obálky v klidu, kladná = bez falešných hran) a falešné hrany za minutu. Jedna nahrávka tak slouží všem kandidátům.
- **Klíčování během příjmu:** pro tři nejlepší dvojice a pro dnešní nastavení (f_b, p 600, W 500) operátor na výzvu zaklíčuje `VVV VVV` (24 značek). Pro každou složku se změří chybějící a nadbytečné značky a dekódovaný text.
- **Pořadí:**
  1. použitelná složka mimo propust,
  2. kladná rezerva i při AF 100 %,
  3. rezerva při provozní hlasitosti,
  4. rezerva při AF 100 %.
- **Doporučení:** první dvojice v pořadí s kladnou rezervou při provozní hlasitosti, která prošla klíčováním. Netestovaná dvojice se nedoporučí. Žádná dvojice nemá kladnou rezervu → bez doporučení: samotné kmitočtové oddělení nestačí.
- **„Použít doporučené“** přenastaví detektor (f_d, `signalLevel` ze záznamu VVV) a výstup (p, W, notche) do vypnutí nebo nové kalibrace. Protokol to zapíše jako `override`. Není to trvalá změna produktu. Zda se automatický výběr dvojice stane součástí kalibrace, rozhodne zadavatel podle dat.
- Potlačování ozvěny se neimplementuje (pokyn zadavatele): nejdřív vyčerpat spektrální oddělení a úrovně.
- Výstup přijímače nově podporuje šířku W a více notchů současně (`receiverFilter`). Výchozí chování (W 500, jeden notch) se nemění.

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
| F-10 | **Bzučák OK1JDV má základní tón 501,2 Hz s lichými harmonickými** (obdélník). C920 → detektor na 3. harmonické 1503,5 Hz, Jabra → na 5. harmonické 2505,8 Hz (501,17 a 501,16 Hz, shoda na 0,01 Hz). Základní tón leží v propusti příjmu, oddělení tedy stojí na harmonické, jejíž úroveň závisí na mikrofonu (Jabra: bzučák jen −43 dBFS, „VVU VV“). | Rozhodnout: (a) doporučit bzučák s vysokým čistým tónem (piezo ≥ 2,5 kHz), nebo (b) kalibrace vybere složku záměrně (nejvyšší kontrast klíčování mimo propust) — souvisí s F-6. |
| F-11 | **Diagnostika 1 proběhla s mikrofonem headsetu Jabra Evolve2 65**, ne s interním. Reproduktor v mikrofonu až −8 dBFS, bzučák −43 dBFS: reproduktor o ~35 dB silnější. Vstup saturuje (tón testu od AF 50 % neroste), pravděpodobně vestavěné DSP headsetu, které prohlížeč nevypne. Verdikt „2. řád“ z této série je nespolehlivý. | Opakovat s ověřeným zařízením (M0.2 ho zapisuje) a s hlasitostí zařízení 50 % i maximum. |
| F-12 | C-06 předepisuje „maximální AF GAIN“, ale ne hlasitost zařízení. Při maximu obojího je reproduktor v mikrofonu desítky dB nad bzučákem a měří se hlavně saturace. | Definovat referenční akustickou úroveň provozu (např. příjemný poslech v místě operátora) místo „maxima“. Rozhodnutí zadavatele. |
| F-13 | **Model (M0.3, `tools/plan-model.mjs`):** u bzučáku OK1JDV vyhrává ve všech třech modelech reproduktoru harmonická (1504 nebo 2506 Hz) s **úzkým filtrem 200 Hz** při p 600. Základní tón 501 Hz s RX nahoře (1000–1300 Hz) dává rezervu jen 3–22 dB. Důvod: základní tón je v mikrofonu ~16 dB slabší než 3. harmonická. Užší filtr zlepšil rezervu o 3–11 dB. | Rozhodne experiment ADR-16 na zařízení (měření A a B). Model neví, jak silný je základní tón v mikrofonu, ani jak zkresluje skutečný reproduktor. |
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

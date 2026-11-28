# M0 — výsledky automatizovaných testů a modelu

Datum: 28. 11. 2026 · Node v22.23.5 · Chrome 153 (headless, virtuální mikrofon)
**Jde o syntetické výsledky.** Nenahrazují akustické testy na zařízení (spec kap. 11) — ty jsou úkolem M0 podle `docs/M0-TEST-PROTOCOL.md`.

## Souhrn

| Oblast | Výsledek |
| --- | --- |
| `npm test` | 46 / 46 prošlo, včetně 9 testů analýzy přeslechu (M0.1, M0.2) a 7 testů kmitočtového plánu (M0.3) |
| Testy CW QSO Trainer v1.2 nad záplatovaným jádrem | 54 / 54 (Z-TEST-01) |
| E2E v Chrome, bzučák 2500 Hz | 19 / 19 kontrol (M0.2: diagnostika, zařízení, složky bzučáku) (kalibrace 2499,7 Hz, 18,1 WPM, režim A, dekódováno `CQ CQ DE OK1JDV K`, VVV nevstoupilo do dekodéru) |
| E2E v Chrome, bzučák „jdv“ (501 Hz + 3. a 5. harmonická) | 21 / 21 kontrol: f_b 1503,6 Hz, základ 501,3 Hz, f_b = 3. harmonická; M0.3: experiment plánu (18 dvojic, klíčování, doporučení), použití dvojice přepne detektor i výstup |
| E2E v Chrome, bzučák 700 Hz | 19 / 19 kontrol (režim C — bez zpětné vazby reproduktoru) |
| Hromadný round-trip, 2 × 5000 relací (`BULK=5000`) | 333 781 znaků, přesnost 100,000 % pro každou rychlost 10–24 WPM, čisté CW i rukopis ±15 % |
| C-01 synteticky (48 kHz, blok 128) | latence potvrzení hrany medián 10,7 ms, p95 12,0 ms, max 12,2 ms (4288 hran, 300–4200 Hz, 10–24 WPM) |
| Přesnost délky značky | medián −0,9 ms, p95 −0,2 ms, max +4,2 ms (2144 značek) |
| Kalibrace VVV, 80 kombinací (8 tónů × 5 rychlostí × 2 rukopisy) | 80 / 80 prošlo, chyba tónu max 0,68 Hz, chyba WPM max 5,9 %, analýza medián 34 ms |
| Výkon detektoru v JS | 60–130 ns na vzorek (Node), tj. pod 1 % jednoho jádra při 48 kHz |

## Testy (`npm test`)

| Soubor | Co ověřuje |
| --- | --- |
| `v12.test.mjs` | 54 akceptačních testů v1.2 (Z-TEST-01) |
| `events.test.mjs` | ONE EVENT MODEL: střídání, monotónní čas, časování tečky a čárky, reprodukovatelnost ze seedu, adaptér detektoru, invarianty |
| `detector.test.mjs` | Round-trip 300–4200 Hz × 10–24 WPM, C-01 < 20 ms, délky značek, slabý bzučák v hluku, nulové hrany bez klíčování |
| `calibration.test.mjs` | VVV v celé matici, za šumu pásma z reproduktoru, za plného provozu (bzučák mimo propust), piezo s harmonickými, odmítnutí ticha, jiného textu a slabého bzučáku, determinismus |
| `protection.test.mjs` | Režimy A–D, odstup v režimu B, filtr 500 Hz (24 dB/okt.), notch ≥ 30 dB, strop −6 dBFS, FFT, WAV |
| `crosstalk.test.mjs` | C-06 v modelu: 60 s provozu, 0 hran pro piezo 2,5–4 kHz u všech tří modelů reproduktoru; vysílání operátora při současném provozu bez chyb; negativní kontrola (bez notche v propusti hrany vznikají) |
| `bulk.test.mjs` | Tisíce relací celou audio cestou, C-02 synteticky > 99 % |
| `xt-analysis.test.mjs` | Diagnostika přeslechu: sklon dB/dB pro lineární únik, H2 a H3, saturace vstupu, nemonotónnost, složky bzučáku (M0.1, M0.2) |
| `plan.test.mjs` | Kmitočtový plán: kandidáti = složky bzučáku, notche jen mimo propust, rezerva a pořadí dvojic, klíčování během příjmu, doporučení jen po úspěšném klíčování (M0.3) |

## Model přeslechu

Model reproduktoru: `y = vazba · tanh(k·x) / tanh(k)`. Mírný: vazba 0,3, k 1,5. Střední: 0,5 a 3. Tvrdý (silné ořezávání): 0,8 a 6.
Bzučák 0,1 FS, kalibrace VVV určí práh. Provoz 8 stanic ±900 Hz kolem p, šum pásma, AF GAIN maximum, 60 s, operátor neklíčuje.
Rezerva = o kolik dB zůstala obálka na f_b pod prahem detektoru (záporná = překročení).

| f_b (Hz) | režim | p (Hz) | mírný: hrany / rezerva | střední: hrany / rezerva | tvrdý: hrany / rezerva |
| --- | --- | --- | --- | --- | --- |
| 300 | B | 700 | 0 / 3.3 dB | 18 / -1.2 dB | 34 / -1.4 dB |
| 400 | B | 800 | 0 / 2.6 dB | 16 / -0.3 dB | 22 / -0.7 dB |
| 500 | B | 900 | 0 / 1.9 dB | 10 / -0.3 dB | 0 / 0.2 dB |
| 600 | B | 1000 | 0 / 1.2 dB | 16 / 0.1 dB | 16 / -0.1 dB |
| 700 | D | 600 | 0 / 1.4 dB | 0 / 1.6 dB | 0 / 1.9 dB |
| 800 | B | 400 | 0 / 2.3 dB | 0 / 0.8 dB | 0 / 0.5 dB |
| 900 | B | 500 | 0 / 1.6 dB | 0 / 1.9 dB | 0 / 2.4 dB |
| 1000 | A | 600 | 0 / 0.7 dB | 0 / -0.3 dB | 0 / -0.3 dB |
| 1100 | A | 600 | 0 / 2.6 dB | 0 / 0.8 dB | 0 / 0.8 dB |
| 1200 | A | 600 | 0 / 6.0 dB | 0 / 0.8 dB | 4 / 0.3 dB |
| 1300 | A | 600 | 0 / 6.9 dB | 12 / -1.2 dB | 78 / -1.5 dB |
| 1400 | A | 600 | 0 / 8.2 dB | 50 / -0.4 dB | 214 / -1.9 dB |
| 1500 | A | 600 | 0 / 17.9 dB | 0 / 9.1 dB | 0 / 1.1 dB |
| 1600 | A | 600 | 0 / 20.9 dB | 0 / 13.0 dB | 2 / -0.7 dB |
| 1700 | A | 600 | 0 / 21.6 dB | 0 / 14.4 dB | 8 / -1.4 dB |
| 1800 | A | 600 | 0 / 22.4 dB | 0 / 15.5 dB | 2 / 0.0 dB |
| 1900 | A | 600 | 0 / 23.4 dB | 0 / 17.5 dB | 0 / 2.7 dB |
| 2000 | A | 600 | 0 / 23.6 dB | 0 / 19.7 dB | 0 / 3.1 dB |
| 2100 | A | 600 | 0 / 24.2 dB | 0 / 18.6 dB | 0 / 2.4 dB |
| 2200 | A | 600 | 0 / 23.2 dB | 0 / 19.0 dB | 0 / 1.5 dB |
| 2300 | A | 600 | 0 / 24.3 dB | 0 / 18.9 dB | 0 / 1.3 dB |
| 2400 | A | 600 | 0 / 25.5 dB | 0 / 18.7 dB | 0 / 2.5 dB |
| 2500 | A | 600 | 0 / 24.9 dB | 0 / 18.8 dB | 0 / 1.0 dB |
| 2600 | A | 600 | 0 / 24.3 dB | 0 / 17.1 dB | 2 / 1.9 dB |
| 2700 | A | 600 | 0 / 24.6 dB | 0 / 19.3 dB | 0 / 2.6 dB |
| 2800 | A | 600 | 0 / 25.1 dB | 0 / 20.2 dB | 0 / 2.8 dB |
| 2900 | A | 600 | 0 / 24.5 dB | 0 / 20.2 dB | 0 / 2.9 dB |
| 3000 | A | 600 | 0 / 26.2 dB | 0 / 19.5 dB | 0 / 2.0 dB |
| 3100 | A | 600 | 0 / 24.6 dB | 0 / 18.9 dB | 0 / 3.4 dB |
| 3200 | A | 600 | 0 / 25.3 dB | 0 / 22.8 dB | 0 / 6.3 dB |
| 3300 | A | 600 | 0 / 25.4 dB | 0 / 22.8 dB | 0 / 7.5 dB |
| 3400 | A | 600 | 0 / 24.4 dB | 0 / 23.6 dB | 0 / 8.2 dB |
| 3500 | A | 600 | 0 / 23.1 dB | 0 / 23.1 dB | 0 / 11.3 dB |
| 3600 | A | 600 | 0 / 24.6 dB | 0 / 24.4 dB | 0 / 15.8 dB |
| 3700 | A | 600 | 0 / 25.1 dB | 0 / 25.0 dB | 0 / 17.4 dB |
| 3800 | A | 600 | 0 / 24.6 dB | 0 / 24.4 dB | 0 / 18.1 dB |
| 3900 | A | 600 | 0 / 25.2 dB | 0 / 25.4 dB | 0 / 19.1 dB |
| 4000 | A | 600 | 0 / 25.3 dB | 0 / 24.6 dB | 0 / 18.0 dB |
| 4100 | A | 600 | 0 / 24.9 dB | 0 / 24.7 dB | 0 / 20.1 dB |
| 4200 | A | 600 | 0 / 24.2 dB | 0 / 24.0 dB | 0 / 19.6 dB |
| 4300 | A | 600 | 0 / 23.4 dB | 0 / 23.3 dB | 0 / 19.5 dB |
| 4400 | A | 600 | 0 / 24.4 dB | 0 / 24.4 dB | 0 / 21.0 dB |
| 4500 | A | 600 | 0 / 24.9 dB | 0 / 24.7 dB | 0 / 21.5 dB |

Čtení:
- **f_b ≥ 1,5 kHz:** mírný a střední reproduktor 0 hran, rezerva 9–26 dB. Tvrdý reproduktor má v pásmu 1,5–3,1 kHz rezervu jen 0–3 dB (3. harmonická provozu), nad 3,2 kHz 6–21 dB.
- **f_b 1,0–1,45 kHz (režim A) a režim B:** malá rezerva i u mírného reproduktoru. Ochranné pásmo G = 150 Hz je zde fyzikálně nedostatečné (zjištění F-1 v ADR).
- **Režim D (700 Hz):** 0 hran, ale rezerva jen 1–2 dB. Křehké.
- Výsledky jsou relativní k modelu. Skutečné hodnoty dá test přeslechu na zařízení (pole `tests.c06[].marginDb` v protokolu).

## Zařízení: Chromebook, 28. 11. 2026 (první reálné měření)

Chrome 158 na ChromeOS, mikrofon USB webkamera Logitech C920, reproduktory Chromebooku, 48 kHz, `baseLatency` 11 ms, `outputLatency` 22–34 ms.

| Bod | Výsledek |
| --- | --- |
| P-01 getSettings | EC, NS, AGC vypnuto a potvrzeno; 2 kanály (informativní) |
| Kalibrace | CAL OK: bzučák **1503,5 Hz**, 18,2 WPM, odstup 50 dB, poměr 2,8, asymetrie hran +5,5 ms. Předtím 20 s zámek na 431,6 Hz (F-6). |
| Ochrana | režim A, p 600 Hz, notch 1503,5 Hz; přenos šumu pásma na f_b +17 dB (silná akustická vazba) |
| Smyčka reproduktor → mikrofon | 8/8 impulzů, medián 163,9 ms (první pokus 0/8, nejspíš nízká hlasitost zařízení). Vstupní cesta ~130 ms (F-7). |
| Doručení hrany na hlavní vlákno | medián 4,9 ms, p95 9,6 ms, max 30,8 ms |
| P-03 | 60 zpráv workletu/s; 4 zastavení audio hodin, pravděpodobně při přepínání oken (F-9) |
| P-10 Wake Lock | funguje, uvolní se při skrytí a znovu získá |
| P-12 | 13× skrytí a návrat, bez selhání obnovy, mikrofon ani jednou neukončen |
| **C-06 (6 × 60 s, AF 100 %)** | **FAIL ve všech šesti během:** 80–152 hran za minutu, 1–4 falešné znaky (E, I, S), rezerva −1,5 až −6,1 dB |

Srovnání s modelem pro bzučák 1500 Hz: mírný reproduktor +17,9 dB, střední +9,1 dB, tvrdý +1,1 dB. Skutečný Chromebook je s rezervou −1,5 až −6,1 dB horší než nejtvrdší model.
1504 Hz leží v zóně rizika z modelu: 2. harmonická složek kolem 752 Hz a 3. harmonická kolem 501 Hz, obojí uvnitř propusti 350–850 Hz.
Mechanismus určí diagnostika přeslechu (M0.1). Detekce se do té doby nemění.

## Chromebook — diagnostika přeslechu 1 (M0.1, 28. 11. 2026 15:22)

Uživatel uvedl interní mikrofon, protokol ukazuje **„Výchozí – Jabra Evolve2 65“**. Výstup nebyl zapisován (doplněno v M0.2). Hlasitost zařízení maximum.
Kalibrace: f_b **2505,8 Hz** (= 5. harmonická 501,16 Hz), bzučák v mikrofonu −43 dBFS, text „VVU VV“ (ztracená tečka).

| AF % | zisk dB | hrany | znaky | rezerva dB | f_b ±80 Hz dBFS | propust dBFS |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | — | 6 | 0 | +0,9 | −82,9 | −54,7 |
| 25 | −24 | 82 | 1 | −7,0 | −72,0 | −34,2 |
| 50 | −12 | 24 | 1 | −0,1 | −79,9 | −21,9 |
| 75 | −5 | 426 | 1 | −9,0 | −44,7 | −15,5 |
| 100 | 0 | 134 | 2 | −5,5 | −33,8 | −12,6 |

Test harmonických (tón −6 dBFS): základní tón v mikrofonu −17 dBFS při AF 25 %, pak **−8,2 až −8,7 dBFS bez ohledu na zisk** → saturace od AF 50 % (H3) a 75 % (H2).
Digitální výstup má na f_b ±80 Hz −115 dB vůči propusti; vše, co mikrofon na f_b slyší, vzniká až v akustickém a vstupním řetězci.

Čtení: reproduktor je v mikrofonu až o ~35 dB silnější než bzučák, vstup saturuje a odezva na f_b je nemonotónní (AF 50 % níž než 25 %). Automatický verdikt „2. řád“ je proto nespolehlivý (M0.2 ho takto označí, F-11). Data potvrzují úroveňovou nerovnováhu bzučák × reproduktor jako hlavní problém, mechanismus zkreslení určí opakování s ověřeným mikrofonem.

## M0.3 — model kmitočtového plánu (`tools/plan-model.mjs`)

Tentýž experiment jako v harnessu (ADR-16) na modelu: bzučák OK1JDV se slabým základním tónem, tj. v mikrofonu 501 Hz −30 dBFS, 1504 Hz −14 dBFS a 2506 Hz −22 dBFS, a reproduktor tanh + x². Rezerva v dB při AF 50 % / 100 %:

| reproduktor | doporučeno modelem (f_d / RX / filtr) | rezerva | dnes (1504 / 600 / 500) | nejlepší se základním tónem 501 Hz |
| --- | --- | --- | --- | --- |
| mírný | 2506 / 600 / 200 | 44,3 / 25,0 | 33,0 / 21,3 | RX 1300 / 200: 22,4 / 10,7 |
| střední | 2506 / 600 / 200 | 33,7 / 5,9 | 23,5 / 12,3 | RX 1300 / 200: 13,2 / 1,7 |
| tvrdý | 1504 / 600 / 200 | 16,6 / 3,8 | 13,8 / 1,3 | RX 1000 / 200: 3,3 / 2,8 |

Klíčování `VVV VVV` během příjmu prošlo u všech testovaných dvojic 24/24 značek.

Čtení: v modelu se vyplatí zúžit filtr na 200 Hz (+3 až +11 dB), přesun detekce na základní tón ne. Model ale nezná skutečnou úroveň základního tónu v mikrofonu ani skutečné zkreslení reproduktoru. Rozhodne měření A a B (F-13).


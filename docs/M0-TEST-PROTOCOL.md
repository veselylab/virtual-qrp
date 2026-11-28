# M0 — postup akustického testu na zařízení

Dvě zařízení: **Chromebook (Chrome)** a **iPhone (Safari, pak i jako PWA z plochy)**.
Pomůcky: klíč s bzučákem, drátová sluchátka, asi 30 minut na zařízení.
Výstup: protokol JSON z každého zařízení a několik nahrávek WAV.

## Příprava

1. Otevři harness přes HTTPS (GitHub Pages) nebo na Chromebooku přes `localhost`.
2. iPhone: vypni tichý režim, hlasitost na maximum, zavři ostatní aplikace přehrávající zvuk.
3. Klíč s bzučákem měj tam, kde s ním běžně pracuješ (vzdálenost od zařízení zapiš do poznámek).

## A. Kalibrace a dekódování (reproduktor)

1. Stiskni **POWER**, povol mikrofon. Asi 3 s probíhá měření šumu, pak se rozsvítí **SEND VVV**.
2. Zaklíčuj VVV normálním tempem. Má se rozsvítit **CAL OK** a stav ukáže tón, WPM a režim A–D.
   Když neprojde, stav říká proč. Zkus znovu, počet pokusů se zapisuje.
3. Zaklíčuj `CQ CQ DE OK1JDV K` na třech rychlostech (pomalu, normálně, rychle). Zkontroluj dekódovaný text.
4. Zapni **Provoz pásma** a za běžícího provozu zaklíčuj znovu `CQ DE OK1JDV K`. Text musí sedět.

## B. Měření

5. **Test smyčky** (nesahej na klíč): reproduktor 8× pípne tónem bzučáku. Výsledek je latence smyčky.
6. **Přeslech 60 s** (nesahej na klíč, hlasitost zařízení na maximum). Výsledek: hrany, falešné znaky, rezerva v dB.
7. Pokud 60 s projde: **Přeslech 10 min (C-06)**. Zařízení nech ležet, nesahej na klíč.

## C. Pozadí a obnova

8. Zamkni obrazovku na 10 s a odemkni. Je stav stejný, dekóduje se dál?
9. Přepni do jiné aplikace na 30 s a vrať se. Totéž.
10. Ponech harness zapnutý 5 minut bez dotyku: zhasne displej? (Wake Lock)

## D. Sluchátka

11. POWER vypnout, připoj drátová sluchátka, POWER zapnout a kalibrovat. Zapiš režim. Krok 4 zopakuj.

## E. Korpus nahrávek

12. **Nahrát WAV 20 s** a během nahrávání zaklíčuj zadaný text. Nahraj alespoň:
    - `VVV VVV` normálním tempem,
    - `CQ CQ DE OK1JDV OK1JDV K` pomalu (~12 WPM), normálně, rychle (~22 WPM),
    - jednu nahrávku s puštěným Provozem pásma.

    Ke každému souboru zapiš text a přibližnou rychlost.

## F. iPhone jako PWA

13. V Safari Sdílet → Přidat na plochu. Spusť z ikony a zopakuj kroky 1–2 a 8. Ptá se znovu na mikrofon? Drží displej?

## G. Diagnostika přeslechu (M0.1)

16. Po CAL OK nastav hlasitost zařízení na maximum a během testu ji neměň. Nesahej na klíč.
17. **Diagnostika přeslechu AF 0–100 % (~3 min).** Proběhne automaticky: klidový základ, čisté tóny f_b/2 a f_b/3 na čtyřech hlasitostech, pak provoz pásma při AF 0, 25, 50, 75 a 100 % (po 30 s).
18. Pod tlačítkem se objeví tabulka a řádek **mechanismus**. **Uložit diagnostiku JSON.**
19. Kontrola: zopakuj 16–18 s drátovými sluchátky. Falešné hrany mají zmizet (žádná akustická vazba).
20. Pokud lze, zopakuj s jinou hlasitostí zařízení (např. 50 %) a zapiš ji do poznámek.

## Odevzdání

14. Do poznámek zapiš: zařízení a verzi systému, prohlížeč, kde je klíč, hlasitost iPhonu při zapnutém mikrofonu (stejná / tišší / ze sluchátka), cokoli divného.
15. **Uložit protokol JSON** (nebo Kopírovat do schránky). Pošli protokoly z obou zařízení a WAV soubory.

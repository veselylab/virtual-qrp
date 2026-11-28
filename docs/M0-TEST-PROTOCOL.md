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

16. Nejdřív v Diagnostice zkontroluj řádek **zařízení** (vstup a výstup) a **bzučák** (základní tón a harmonická). Pokud vstup není ten, který chceš měřit, změň ho v nastavení zvuku systému a zapni POWER znovu.
    Po CAL OK nastav hlasitost zařízení podle plánu měření (50 %, pak maximum) a během testu ji neměň. Nesahej na klíč.
17. **Diagnostika přeslechu AF 0–100 % (~3 min).** Proběhne automaticky: klidový základ, čisté tóny f_b/2 a f_b/3 na čtyřech hlasitostech, pak provoz pásma při AF 0, 25, 50, 75 a 100 % (po 30 s).
18. Pod tlačítkem se objeví tabulka a řádek **mechanismus**. **Uložit diagnostiku JSON.**
19. Kontrola: zopakuj 16–18 s drátovými sluchátky. Falešné hrany mají zmizet (žádná akustická vazba).
20. Pokud lze, zopakuj s jinou hlasitostí zařízení (např. 50 %) a zapiš ji do poznámek.

## H. Měření A a B a experiment kmitočtového plánu (M0.3)

Cíl: zjistit na skutečném zařízení, jakou rezervu má detekce **základního tónu 501 Hz** proti **3. a 5. harmonické** při různých kmitočtech a šířkách příjmu, a jak se chová klíčování během příjmu. Kalibrace VVV teď probíhá **při ztlumeném výstupu** (ADR-15).

Obě měření mají stejný postup (kroky 22–29), liší se jen zvukovou cestou:

| Měření | Výstup (Rychlé nastavení → šipka u hlasitosti) | Vstup | Hlasitost systému |
| --- | --- | --- | --- |
| **A** | headset Jabra, **jen na jednom uchu** | **Interní mikrofon** | 50 % |
| **B1** | **reproduktory** Chromebooku | Interní mikrofon | 50 % |
| **B2** | reproduktory Chromebooku | Interní mikrofon | **maximum** |

21. Nastav výstup, vstup a hlasitost systému podle tabulky. Klíč s bzučákem polož tam, kde ho budeš běžně mít. Do poznámek napiš A, B1 nebo B2.
22. **POWER.** Počkej, až se rozsvítí SEND VVV. Výstup je teď ztlumený. Zaklíčuj VVV VVV.
23. Po CAL OK zkontroluj v Diagnostice řádek **zařízení** (musí odpovídat tabulce) a **bzučák** (základní tón kolem 501 Hz, f_b = některá harmonická). Pokud nesedí zařízení, oprav nastavení a zapni POWER znovu.
24. Posuvníkem AF nastav **příjemnou poslechovou hlasitost**. To je provozní hlasitost experimentu. U B1 a B2 nech AF stejné, mění se jen hlasitost systému.
25. **Diagnostika přeslechu AF 0–100 % (~3 min)**, nesahej na klíč. Pak **Uložit diagnostiku JSON**.
26. **Experiment: kmitočtový plán (~4 min).**
    - Asi 3 minuty **nesahej na klíč**. Měří se 6 nastavení příjmu (RX 600, 1000, 1300 Hz × filtr 500 a 200 Hz) při provozní hlasitosti a při AF 100 %.
    - Pak se 3–4× rozsvítí **SEND VVV** a v textu se objeví **▶ KLÍČUJ: VVV VVV**. Pokaždé hned zaklíčuj jednou VVV VVV (okno 10 s). Příjem přitom hraje.
27. Pod tlačítkem se objeví tabulka (f_d, RX, šířka, rezerva při provozní hlasitosti a při maximu), výsledky klíčování a řádek **DOPORUČENO** nebo **BEZ DOPORUČENÍ**. **Uložit experiment JSON.**
28. Když je doporučení: **Použít doporučené** (detektor i příjem se přepnou až do vypnutí). Pak:
    - **Provoz pásma ▶** a dvakrát zaklíčuj `CQ DE OK1JDV K`. Do poznámek zapiš, co se dekódovalo a jestli přibývají falešné znaky, když neklíčuješ.
    - **Přeslech 60 s** (běží při AF 100 %).
29. **Uložit protokol JSON.** Vypni POWER a pokračuj dalším měřením z tabulky.
30. Pošli z každého měření tři soubory: diagnostiku, experiment a protokol.

## Odevzdání

14. Do poznámek zapiš: zařízení a verzi systému, prohlížeč, kde je klíč, hlasitost iPhonu při zapnutém mikrofonu (stejná / tišší / ze sluchátka), cokoli divného.
15. **Uložit protokol JSON** (nebo Kopírovat do schránky). Pošli protokoly z obou zařízení a WAV soubory.

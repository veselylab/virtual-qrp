// Kalibrace VVV: appka si z nich vezme můj tón a tempo a cizí zvuky pak ignoruje.

// Úvodní véčka v přepisu. n = kolik jich je, bad = kolik se v nich přečetlo špatně, rest = co následuje za nimi.
export function vvv(raw) {
  const w = String(raw).toUpperCase().split(/\s+/).filter(Boolean); let n = 0, bad = 0, i = w.findIndex(x => /^V{2,}$/.test(x));
  if (i < 0 || !w.slice(0, i).every(x => /^[ETISHUANV4▯*]{1,4}$/.test(x))) i = 0;      // ťuknutí nebo useknutý začátek před véčky
  for (; i < w.length; i++) { const v = w[i].split('V').length - 1, o = w[i].replace(/<(\w+)>/g, '*').length - v; if (v <= o) break; n += v; bad += o; }
  if (w.slice(i).every(x => /^[ETISH▯*]{1,2}$/.test(x))) i = w.length;                  // ruch za nimi
  return n ? { n, bad, rest: w.slice(i).join(' ') } : null;
}

// Vysílá ještě véčka? Po nich stačí kratší ticho než po normální relaci.
export const settle = (T, F) => Math.max(1300, 16 * T * F);

// Výsledek kalibrace: co operátorovi říct a jestli se má tón zamknout.
export function verdict({ n, bad }, snr) {
  if (n < 3) return { ok: false, text: 'Zaklíčuj aspoň tři V.' };
  if (bad > n / 3) return { ok: false, text: 'VVV čtu nečistě, dej telefon blíž.' };
  return snr < 10 ? { ok: true, text: 'CAL OK, slabý signál. Dej telefon blíž.' } : { ok: true, text: 'CAL OK' };
}

// Dekodér z CW pásky pro střídavý provoz: konec tónu protistanice dobíhá z reproduktoru do mikrofonu i po přepnutí na příjem.
export const NEAR = 60;                             // Hz, o kolik se smí tón hnout, aby to byl pořád ten můj

export class Ear extends Decoder {
  constructor(sr) { super(sr); this.sr = sr; this.cal = 0; this.tone = 0; }
  addMark(...a) { super.addMark(...a); this.tone = this.f; }     // tón poslední značky

  // Konec relace protistanice na kmitočtu f: čistý filtr, zářez na jejím tónu a žádný návrat do doby, kdy appka neposlouchala.
  reopen(f, ms = 4000) {
    this.endSegment(); this.resetChain(this.n); this.committedTo = Math.max(this.committedTo, this.ms - 20);
    this.avoid = { f, until: this.ms + ms };
    const w = 2 * Math.PI * f / this.sr, r = 1 - Math.PI * 55 / this.sr, c = Math.cos(w), g = (1 - 2 * r * c + r * r) / (2 - 2 * c);
    this.notch = { b: -2 * c, a1: -2 * r * c, a2: r * r, g, z: [0, 0, 0, 0, 0, 0, 0, 0], until: this.ms + 800 };   // déle ne, zkreslil by odhad šumu
  }
  push(x) {
    if (this.cal) this.f = this.ms - this.lastMark > 1500 ? this.cal : Math.min(this.cal + NEAR, Math.max(this.cal - NEAR, this.f || this.cal));   // v klidu zpátky na svůj tón
    const q = this.notch; if (q && this.ms > q.until) { this.notch = null; super.push(x); return; }
    if (q) { const z = q.z; for (let i = 0; i < x.length; i++) { let v = x[i]; for (let s = 0; s < 8; s += 4) { const y = q.g * (v + q.b * z[s] + z[s + 1]) - q.a1 * z[s + 2] - q.a2 * z[s + 3]; z[s + 1] = z[s]; z[s] = v; z[s + 3] = z[s + 2]; z[s + 2] = y; v = y; } x[i] = v; } }
    super.push(x);
  }
  lock(f, manual) {
    if (this.cal && Math.abs(f - this.cal) > NEAR) { this.wantN = 0; return; }      // kalibrovaný tón: cizí zvuky ho nepřeladí
    if (this.avoid && this.ms < this.avoid.until && Math.abs(f - this.avoid.f) < 70) { this.wantN = 0; return; }
    super.lock(f, manual);
  }
}

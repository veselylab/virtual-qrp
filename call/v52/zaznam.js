// Diagnostický záznam: události a vzorek stavu každou vteřinu. Zůstává jen v tomto prohlížeči, zvuk se neukládá a nic se neodesílá.
const KEY = 'vqrp-zaznam', EVENTS = 300, SAMPLES = 120;
const p2 = (x, n = 2) => String(x).padStart(n, '0'), clockOf = d => `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.${p2(d.getMilliseconds(), 3)}`;

export class Zaznam {
  constructor(head) {
    let o = null; try { o = JSON.parse(localStorage.getItem(KEY)); } catch {}
    this.prev = o?.cur?.used ? o.cur : o?.prev || null; this.older = o?.cur?.used ? o.prev || null : o?.older || null;   // poslední dva běhy se zapnutým zvukem
    this.cur = { head: { ...head, start: new Date().toISOString(), ua: navigator.userAgent || '' }, events: [], samples: [], used: false }; this.dirty = 0; this.last = ''; this.check = 'ověřuji';
  }
  add(type, text = '') {
    const c = this.cur; c.events.push([clockOf(new Date()), type, String(text).slice(0, 300)]); if (c.events.length > EVENTS) c.events.splice(0, c.events.length - EVENTS);
    if (type === 'stav') c.used = true; if (type === 'chyba') this.last = `${c.events[c.events.length - 1][0]} ${text}`;
    this.dirty ||= performance.now(); if (/chyba|obnova|stránka/.test(type) || /FAULT|OFF/.test(text)) this.save();
  }
  sample(line) { const s = this.cur.samples; s.push(clockOf(new Date()) + ' ' + line); if (s.length > SAMPLES) s.shift(); this.dirty ||= performance.now(); if (performance.now() - this.dirty > 2000) this.save(); }
  save() { this.dirty = 0; try { localStorage.setItem(KEY, JSON.stringify({ cur: this.cur, prev: this.prev, older: this.older })); } catch {} }
  static print(c, title) { return c ? [`=== ${title} ===`, `Virtual QRP ${c.head.version}, sestavení ${c.head.build}, začátek ${c.head.start}`, c.head.ua, '--- události', ...c.events.map(e => e.join('  ')), '--- stav po vteřinách', ...c.samples].join('\n') : ''; }
  text(now) { return [Zaznam.print(this.cur, 'TENTO BĚH'), '--- teď', now, '', Zaznam.print(this.prev, 'PŘEDCHOZÍ BĚH'), '', Zaznam.print(this.older, 'JEŠTĚ STARŠÍ BĚH')].join('\n').trim() + '\n'; }

  // Běží opravdu nasazené soubory? Otisky se berou z mezipaměti prohlížeče, seznam čerstvě ze serveru.
  async verify(base, build) {
    try {
      const m = await (await fetch(new URL('verze.json?t=' + Date.now(), base), { cache: 'no-store' })).json(), bad = [];
      if (m.build !== build) { this.check = `STARÁ VERZE: běží ${build}, na serveru je ${m.build}`; this.add('chyba', this.check); return; }
      for (const [f, want] of Object.entries(m.files)) {
        const u = new URL(f, base); if (!u.search) u.search = '?b=' + build; if (f.endsWith('/app.js') && f.startsWith('../../lib')) u.search = '';
        const b = await (await fetch(u, { cache: 'force-cache' })).arrayBuffer(), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => p2(x.toString(16))).join('').slice(0, 12); if (h !== want) bad.push(f);
      }
      this.check = bad.length ? 'NESEDÍ SOUBORY: ' + bad.join(', ') : 'všechny soubory sedí'; this.add(bad.length ? 'chyba' : 'verze', this.check);
    } catch (e) { this.check = 'nešlo ověřit: ' + e.message; this.add('verze', this.check); }
  }
}

// Slyší mikrofon pípání, a na jakém kmitočtu? Nejsilnější tón mezi 300 a 1300 Hz po 40 ms, z nezpracovaného zvuku. Ukládá se jen souhrn za vteřinu.
export class Sila {
  constructor(sr) {
    this.L = Math.round(sr * 0.04); this.w = Float32Array.from({ length: this.L }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / this.L));
    this.F = Array.from({ length: 41 }, (_, k) => 300 + 25 * k); this.c = Float64Array.from(this.F, f => 2 * Math.cos(2 * Math.PI * f / sr)); this.a = new Float64Array(41); this.b = new Float64Array(41); this.reset();
  }
  reset() { this.n = 0; this.a.fill(0); this.b.fill(0); this.win = []; }
  push(x) {
    const { a, b, c, w, L } = this, K = c.length;
    for (let i = 0; i < x.length; i++) {
      const v = x[i] * w[this.n]; for (let k = 0; k < K; k++) { const s = v + c[k] * a[k] - b[k]; b[k] = a[k]; a[k] = s; }
      if (++this.n < L) continue;
      const p = Array.from(a, (s, k) => 4 / L * Math.sqrt(Math.max(0, s * s + b[k] * b[k] - c[k] * s * b[k]))), top = Math.max(...p), f = this.F[p.indexOf(top)];
      this.win.push({ top, f, mid: p.sort((m, n) => m - n)[K >> 1] }); if (this.win.length > 75) this.win.shift(); this.n = 0; a.fill(0); b.fill(0);
    }
  }
  // null: žádná data. keyed: podíl oken s tónem na nejčastějším kmitočtu f. 100 % znamená stálý tón, ne klíčování.
  take() {
    const W = this.win; this.win = []; if (!W.length) return null;
    const noise = W.map(v => v.mid).sort((m, n) => m - n)[W.length >> 1], on = W.filter(v => v.top > 4.5 * noise && v.top > 3 * v.mid), near = f => on.filter(v => Math.abs(v.f - f) <= 50), f = on.reduce((m, v) => near(v.f).length > near(m).length ? v.f : m, on[0]?.f || 0), N = near(f), sum = N.reduce((s, v) => s + v.top, 0);
    return { f: Math.round(N.reduce((s, v) => s + v.f * v.top, 0) / (sum || 1)), noise, top: Math.max(...(N.length ? N : W).map(v => v.top)), keyed: Math.round(N.length / W.length * 100) };
  }
}

// Panel jen pro ?debug=1.
export function panel(after, log, lines) {
  const box = document.createElement('div'), b = document.createElement('button'), pre = document.createElement('pre');
  box.style.cssText = 'flex:none;max-height:44vh;overflow:auto;padding:6px 20px 10px;border-bottom:1px solid var(--line)'; b.style.cssText = 'min-height:44px;font-weight:600;text-decoration:underline'; pre.style.cssText = 'margin:0;font:11px/1.45 ui-monospace,Menlo,monospace;white-space:pre-wrap;user-select:text;-webkit-user-select:text';
  b.textContent = 'Zkopírovat záznam'; box.append(b, pre); after.after(box);
  b.onclick = async () => {
    const t = log.text(lines()); let ok = true;
    try { await navigator.clipboard.writeText(t); } catch { const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); ok = document.execCommand('copy'); a.remove(); }
    b.textContent = ok ? 'Zkopírováno, vlož ho do chatu' : 'Kopírování nejde'; setTimeout(() => { b.textContent = 'Zkopírovat záznam'; }, 2500);
  };
  return () => { pre.textContent = lines() + '\n' + log.cur.events.slice(-6).map(e => e.join('  ')).join('\n'); };
}

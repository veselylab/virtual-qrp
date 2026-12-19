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

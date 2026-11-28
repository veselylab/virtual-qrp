// Zachytávání surového zvuku z mikrofonu pro kalibraci (VVV), měření přenosu
// a nahrávání WAV do korpusu. Posílá bloky po 2048 vzorcích s číslem
// prvního snímku (audio hodiny). Neprovádí žádné zpracování.
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.size = 2048;
    this.buf = new Float32Array(this.size);
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'capture') { this.enabled = !!e.data.on; this.n = 0; }
    };
  }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x || !this.enabled) return true;
    for (let i = 0; i < x.length; i++) {
      this.buf[this.n++] = x[i];
      if (this.n === this.size) {
        this.port.postMessage({ type: 'audio', frame: currentFrame + i + 1 - this.size, data: this.buf }, [this.buf.buffer]);
        this.buf = new Float32Array(this.size);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('vqrp-capture', CaptureProcessor);

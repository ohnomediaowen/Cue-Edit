// Captures the microphone/line input as blocks of 32-bit float samples (interleaved) and hands them to the page.
class RecProcessor extends AudioWorkletProcessor {
  constructor() { super(); this.ch = 2; this.buf = new Float32Array(4096 * 2); this.n = 0; this.on = true; this.port.onmessage = (e) => { if (e.data === 'stop') { this.flush(); this.on = false; } }; }
  flush() { if (this.n) { const out = this.buf.slice(0, this.n * 2); this.n = 0; this.port.postMessage(out, [out.buffer]); } }
  process(inputs) {
    if (!this.on) return false;
    const inp = inputs[0]; const l = inp[0]; const r = inp[1] || inp[0];
    if (!l) return true;
    for (let i = 0; i < l.length; i++) { this.buf[this.n * 2] = l[i]; this.buf[this.n * 2 + 1] = r[i]; if (++this.n === 4096) this.flush(); }
    return true;
  }
}
registerProcessor('ce-rec', RecProcessor);

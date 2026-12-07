/**
 * audio.js — 全部音效由 WebAudio 实时合成，无需外部资源
 */
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.masterGain = null;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.75;
    this.master.connect(this.ctx.destination);
    this.noiseBuf = this.makeNoise(1.2);
    this.ready = true;
    this.ambient();
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.75;
  }

  makeNoise(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  ambient() {
    if (!this.ctx) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = this.ctx.createGain();
    g.gain.value = 0.035;
    src.connect(lp).connect(g).connect(this.master);
    src.start();
  }

  noiseBurst(dur, gain, filterType, f0, f1, q = 1) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    const f = this.ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(60, f1), t + dur);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  tone(freq, dur, gain, type = 'sine', slideTo = null) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  shoot() {
    this.noiseBurst(0.19, 0.9, 'lowpass', 5200, 260, 0.9);
    this.tone(96, 0.16, 0.5, 'sine', 42);
    this.noiseBurst(0.05, 0.35, 'highpass', 1800, 900, 0.6);
  }

  enemyShoot(dist = 30) {
    const v = Math.max(0.05, 0.5 - dist / 220);
    this.noiseBurst(0.13, v, 'lowpass', 2600, 300, 1);
    this.tone(120, 0.1, v * 0.35, 'sine', 60);
  }

  hit(headshot) {
    this.tone(headshot ? 1500 : 900, 0.05, 0.26, 'square', headshot ? 900 : 600);
  }

  reload(stage) {
    if (stage === 'start') {
      this.tone(520, 0.04, 0.15, 'square');
      setTimeout(() => this.tone(320, 0.05, 0.13, 'square'), 380);
    } else {
      this.tone(680, 0.04, 0.16, 'square');
      setTimeout(() => this.tone(900, 0.03, 0.12, 'square'), 90);
    }
  }

  empty() { this.tone(220, 0.045, 0.2, 'square'); }

  footstep(intensity = 0.5) {
    this.noiseBurst(0.07, 0.06 + intensity * 0.07, 'lowpass', 700, 180, 1.2);
  }

  hurt() {
    this.noiseBurst(0.12, 0.2, 'bandpass', 900, 300, 1.5);
    this.tone(70, 0.18, 0.22, 'sine', 45);
  }

  death() {
    this.noiseBurst(0.4, 0.3, 'lowpass', 900, 100, 0.8);
    this.tone(180, 0.4, 0.2, 'triangle', 60);
  }

  pickup() {
    this.tone(660, 0.07, 0.14, 'triangle');
    setTimeout(() => this.tone(990, 0.09, 0.12, 'triangle'), 70);
  }

  heal() {
    this.tone(420, 0.12, 0.12, 'sine', 620);
    setTimeout(() => this.tone(620, 0.16, 0.1, 'sine', 820), 120);
  }

  victory() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((f, i) => setTimeout(() => this.tone(f, 0.35, 0.18, 'triangle'), i * 150));
  }

  defeat() {
    const notes = [392, 330, 262, 196];
    notes.forEach((f, i) => setTimeout(() => this.tone(f, 0.4, 0.16, 'sine'), i * 190));
  }

  zoneWarn() { this.tone(300, 0.12, 0.12, 'sawtooth', 220); }
}

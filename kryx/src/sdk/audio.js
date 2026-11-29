// KRYX SDK — Zero-Asset Procedural Web Audio Synthesizer
// Generates footsteps (stone / water splash), jump impulses, staff harmonic wave pulse,
// and collectible relic chimes with 0 KB of .mp3/.wav downloads.

export class ProceduralAudio {
  constructor() {
    this.ctx = null;
    this.noiseBuffer = null;
    this.enabled = false;
    this.masterGain = null;
  }

  enable() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.28;
      this.masterGain.connect(this.ctx.destination);
      this._createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.enabled = true;
    return true;
  }

  disable() {
    this.enabled = false;
  }

  toggle() {
    if (this.enabled) {
      this.disable();
      return false;
    }
    return this.enable();
  }

  _createNoiseBuffer() {
    const sampleRate = this.ctx.sampleRate;
    const len = Math.floor(sampleRate * 0.45);
    const buf = this.ctx.createBuffer(1, len, sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  playFootstep(inWater = false, strength = 1.0) {
    if (!this.enabled || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = inWater ? 'bandpass' : 'lowpass';
    filter.frequency.setValueAtTime(inWater ? 920 + Math.random() * 480 : 340 + Math.random() * 160, now);
    filter.Q.value = inWater ? 2.4 : 0.9;

    const gain = this.ctx.createGain();
    const vol = (inWater ? 0.22 : 0.16) * Math.min(1.4, Math.max(0.3, strength));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + (inWater ? 0.19 : 0.09));

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + (inWater ? 0.21 : 0.11));
  }

  playJump(inWater = false) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.13);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.16);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);
    if (inWater) this.playFootstep(true, 1.3);
  }

  playStaffPulse() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const freqs = [293.66, 440.0, 587.33]; // D4 - A4 - D5 Nordic fifths!
    for (let i = 0; i < freqs.length; i++) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.96, now + 0.72);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.14 / (i + 1), now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.78);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.8);
    }
  }

  playRelicPickup(count = 1) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const base = 440 * Math.pow(1.06, Math.min(12, count));
    const notes = [base, base * 1.25, base * 1.5, base * 2.0];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[i], t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(0.16, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.36);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.38);
    }
  }

  dispose() {
    this.enabled = false;
    if (this.ctx && typeof this.ctx.close === 'function') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.noiseBuffer = null;
  }
}

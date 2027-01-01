// All sound is synthesised: filtered noise and oscillators, no audio files.
export class Sound {
  private ctx?: AudioContext;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private engine!: { f: BiquadFilterNode; g: GainNode };
  private burner!: { f: BiquadFilterNode; g: GainNode };
  private wind!: { f: BiquadFilterNode; g: GainNode };
  private whine!: { o: OscillatorNode; g: GainNode };
  muted = false;

  /** Must be called from a tap or key press. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    this.out = c.createGain();
    this.out.gain.value = this.muted ? 0 : 0.8;
    const comp = c.createDynamicsCompressor();
    this.out.connect(comp).connect(c.destination);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const loop = (type: BiquadFilterType, freq: number, q: number) => {
      const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = 0;
      s.connect(f).connect(g).connect(this.out); s.start();
      return { f, g };
    };
    this.engine = loop('lowpass', 300, 1);
    this.burner = loop('lowpass', 110, 4);
    this.wind = loop('bandpass', 900, 0.6);
    const o = c.createOscillator(); o.type = 'sawtooth';
    const g = c.createGain(); g.gain.value = 0;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
    o.connect(f).connect(g).connect(this.out); o.start();
    this.whine = { o, g };
  }

  setMuted(m: boolean) { this.muted = m; if (this.ctx) this.out.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.03); }

  /** Called every frame. speed in m/s, heat 0..1, near 0..1 (closeness to the ground). */
  flight(on: boolean, speed: number, heat: number, near: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = on ? 1 : 0, v = speed / 340;
    const set = (p: AudioParam, x: number) => p.setTargetAtTime(x, t, 0.08);
    set(this.engine.g.gain, k * (0.16 + v * 0.1)); set(this.engine.f.frequency, 220 + v * 620);
    set(this.burner.g.gain, k * heat * 0.95); set(this.burner.f.frequency, 90 + heat * 90);
    set(this.wind.g.gain, k * (v * v * 0.1 + near * 0.16)); set(this.wind.f.frequency, 500 + v * 1500);
    set(this.whine.g.gain, k * 0.012); set(this.whine.o.frequency, 420 + v * 760);
  }

  private tone(freq: number, at: number, len: number, vol: number, type: OscillatorType = 'triangle', to = freq) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g).connect(this.out); o.start(t); o.stop(t + len + 0.05);
  }
  private burst(from: number, to: number, len: number, vol: number) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = 'lowpass'; f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    s.connect(f).connect(g).connect(this.out); s.start(t); s.stop(t + len);
  }
  gate(streak: number) { const n = 523 * Math.pow(2, Math.min(streak, 12) / 12); this.tone(n, 0, 0.25, 0.22); this.tone(n * 1.5, 0.07, 0.35, 0.2); }
  alarm() { this.tone(1250, 0, 0.09, 0.16, 'square'); this.tone(940, 0.1, 0.09, 0.16, 'square'); }
  gun() { this.burst(1900, 300, 0.07, 0.34); }
  ping() { this.tone(1700, 0, 0.06, 0.13, 'triangle', 900); }
  thud() { this.burst(700, 120, 0.16, 0.6); }
  launch() { this.burst(5000, 500, 0.7, 0.7); }
  miss() { this.tone(220, 0, 0.3, 0.15, 'square', 110); }
  level(m: number) { this.tone(330 * Math.sqrt(m), 0, 0.12, 0.12, 'square'); this.tone(440 * Math.sqrt(m), 0.08, 0.2, 0.12, 'square'); }
  tick() { this.tone(880, 0, 0.08, 0.14, 'square'); }
  boom() { this.burst(900, 40, 1.4, 1.3); this.tone(95, 0, 0.9, 0.9, 'sine', 28); }
  crash() { this.burst(4000, 60, 1.8, 1.5); this.tone(120, 0, 1, 0.9, 'sine', 24); }
  whoosh() { this.burst(2600, 200, 0.45, 0.5); }
}

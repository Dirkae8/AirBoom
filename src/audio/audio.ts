// Все звуки синтезируются через Web Audio.
import type { SimEvent } from '../physics/types';

interface EngineVoice { gain: GainNode; noise: BiquadFilterNode; noiseGain: GainNode; osc: OscillatorNode; osc2: OscillatorNode; oscGain: GainNode; lfo: OscillatorNode; lfoGain: GainNode }

export interface AudioFrame {
  engine: 'fan' | 'prop' | 'mil'; size: number; rpm: number; throttle: number; speed: number; fire: boolean; running: boolean;
  dist: number; radial: number; cockpit: boolean; gearMoving: boolean; stall: boolean; paused: boolean; timeScale: number;
}

class AudioSystem {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private muffle!: BiquadFilterNode;
  private noiseBuf!: AudioBuffer;
  private engine!: EngineVoice;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private fireGain!: GainNode;
  private gearGain!: GainNode;
  private stallGain!: GainNode;
  volume = 0.7;
  private last: Record<string, number> = {};

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 18000;
    const comp = ctx.createDynamicsCompressor();
    this.muffle.connect(this.master).connect(comp).connect(ctx.destination);
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      b = (b + 0.02 * w) / 1.02;
      d[i] = w * 0.5 + b * 2.2;
    }
    const gain = () => { const g = ctx.createGain(); g.gain.value = 0; g.connect(this.muffle); return g; };
    const noise = () => { const s = ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; s.start(0, Math.random() * 2); return s; };
    const filt = (type: BiquadFilterType, f: number, q = 1) => { const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; };

    const eg = gain();
    const nf = filt('lowpass', 600), ng = ctx.createGain();
    noise().connect(nf).connect(ng).connect(eg);
    const osc = ctx.createOscillator(), osc2 = ctx.createOscillator(), og = ctx.createGain();
    og.gain.value = 0;
    osc.connect(og); osc2.connect(og); og.connect(eg);
    const lfo = ctx.createOscillator(), lg = ctx.createGain();
    lg.gain.value = 0;
    lfo.connect(lg).connect(og.gain);
    osc.start(); osc2.start(); lfo.start();
    this.engine = { gain: eg, noise: nf, noiseGain: ng, osc, osc2, oscGain: og, lfo, lfoGain: lg };

    this.windGain = gain();
    this.windFilter = filt('bandpass', 500, 0.5);
    noise().connect(this.windFilter).connect(this.windGain);
    this.fireGain = gain();
    noise().connect(filt('bandpass', 900, 0.7)).connect(this.fireGain);
    this.gearGain = gain();
    const gm = ctx.createOscillator();
    gm.type = 'sawtooth'; gm.frequency.value = 130; gm.connect(filt('bandpass', 520, 4)).connect(this.gearGain); gm.start();
    this.stallGain = gain();
    const so = ctx.createOscillator();
    so.type = 'square'; so.frequency.value = 760; so.connect(this.stallGain); so.start();
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.value = v;
  }

  update(f: AudioFrame) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(Number.isFinite(v) ? v : 0, t, k);
    const att = f.cockpit ? 0.8 : 1 / (1 + f.dist / (60 + f.size * 2));
    // эффект Доплера
    const dop = Math.max(0.4, Math.min(2.2, 343 / Math.max(120, 343 - (f.cockpit ? 0 : f.radial)))) * Math.max(0.35, f.timeScale);
    const e = this.engine;
    const on = f.paused || !f.running ? 0 : 1;
    let freq = 0, oscVol = 0, noiseF = 500, noiseVol = 0, lfo = 0, lfoDepth = 0;
    if (f.engine === 'prop') {
      e.osc.type = 'sawtooth'; e.osc2.type = 'square';
      freq = 28 + f.rpm * 62; oscVol = 0.2; noiseF = 300 + f.rpm * 500; noiseVol = 0.12; lfo = freq * 0.5; lfoDepth = 0.08;
    } else if (f.engine === 'mil') {
      e.osc.type = 'sawtooth'; e.osc2.type = 'sine';
      freq = 80 + f.rpm * 190; oscVol = 0.035; noiseF = 300 + f.rpm * 1400 + (f.throttle > 0.92 ? 900 : 0); noiseVol = 0.25 + f.rpm * 0.5 + (f.throttle > 0.92 ? 0.45 : 0); lfo = 23; lfoDepth = 0.01;
    } else {
      e.osc.type = 'sine'; e.osc2.type = 'triangle';
      const big = Math.min(1, f.size / 70);
      freq = (200 + f.rpm * 900) * (1.3 - big * 0.6); oscVol = 0.03 + f.rpm * 0.035; noiseF = 180 + f.rpm * 1100; noiseVol = 0.12 + f.rpm * 0.45; lfo = 7; lfoDepth = 0.005;
    }
    set(e.gain.gain, on * att * Math.min(1, f.rpm * 2.5));
    set(e.osc.frequency, freq * dop);
    set(e.osc2.frequency, freq * dop * (f.engine === 'prop' ? 0.5 : 1.502));
    set(e.oscGain.gain, oscVol);
    set(e.noise.frequency, noiseF * dop);
    set(e.noiseGain.gain, noiseVol);
    set(e.lfo.frequency, lfo * dop);
    set(e.lfoGain.gain, lfoDepth);
    const w = Math.min(1, (f.speed / 200) ** 2);
    set(this.windGain.gain, f.paused ? 0 : w * 0.7 * (f.cockpit ? 0.8 : att));
    set(this.windFilter.frequency, 250 + f.speed * 5);
    set(this.fireGain.gain, f.fire && !f.paused ? att * (0.25 + Math.random() * 0.5) : 0, 0.02);
    set(this.gearGain.gain, f.gearMoving && !f.paused ? 0.07 * att : 0);
    set(this.stallGain.gain, f.stall && !f.paused && Math.sin(t * 22) > 0 ? 0.05 : 0, 0.005);
    set(this.muffle.frequency, f.cockpit ? 1300 : 18000, 0.2);
  }

  silence() {
    if (!this.ctx) return;
    for (const g of [this.engine.gain, this.windGain, this.fireGain, this.gearGain, this.stallGain]) g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  private burst(o: { delay: number; dur: number; f0: number; f1: number; vol: number; type?: BiquadFilterType; q?: number; rate?: number }) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + o.delay;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.playbackRate.value = o.rate ?? 1;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'lowpass';
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, o.f1), t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.vol), t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    s.connect(f).connect(g).connect(this.muffle);
    s.start(t, Math.random() * 1.5);
    s.stop(t + o.dur + 0.05);
    s.onended = () => g.disconnect();
  }

  private tone(f0: number, f1: number, dur: number, vol: number, delay = 0, type: OscillatorType = 'sine') {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.muffle);
    o.start(t);
    o.stop(t + dur);
    o.onended = () => g.disconnect();
  }

  event(e: SimEvent, dist: number) {
    if (!this.ctx) return;
    const now = performance.now();
    if (now - (this.last[e.type] ?? 0) < (e.type === 'explosion' ? 120 : 70)) return;
    this.last[e.type] = now;
    const delay = dist / 343; // звук приходит с задержкой
    const k = 1 / (1 + dist / 90);
    const far = Math.max(0.12, 1 / (1 + dist / 600));
    if (e.type === 'explosion') {
      const s = Math.min(1, 0.35 + Math.cbrt(e.size) / 30);
      this.burst({ delay, dur: 2 + s * 4, f0: 2500 * far, f1: 60, vol: 2.2 * s * Math.sqrt(k), rate: 0.6 });
      this.burst({ delay, dur: 0.35, f0: 7000 * far, f1: 500, vol: 1.2 * k });
      this.tone(75, 24, 1.6 + s, 1.3 * s * Math.sqrt(k), delay);
    } else if (e.type === 'crunch') {
      const v = Math.min(1.2, e.size / 40) * k;
      this.burst({ delay, dur: 0.35, f0: 2600 * far, f1: 250, vol: v });
      this.tone(110, 40, 0.3, v * 0.8, delay);
      this.burst({ delay: delay + 0.04, dur: 0.5, f0: 1700, f1: 900, vol: v * 0.5, type: 'bandpass', q: 9 });
    } else if (e.type === 'snap') {
      this.burst({ delay, dur: 0.09, f0: 3500, f1: 1200, vol: 0.7 * k, type: 'bandpass', q: 3 });
    } else if (e.type === 'spark') {
      this.burst({ delay, dur: 0.45, f0: 2800 + Math.random() * 1500, f1: 1800, vol: 0.3 * k, type: 'bandpass', q: 14 }); // скрежет
    } else if (e.type === 'splash') {
      this.burst({ delay, dur: 1.1, f0: 1800, f1: 250, vol: 0.9 * k });
    } else if (e.type === 'touchdown') {
      this.burst({ delay, dur: 0.25, f0: 5000, f1: 2500, vol: 0.25 * k, type: 'bandpass', q: 6 });
      this.tone(90, 45, 0.22, 0.5 * k, delay);
    } else if (e.type === 'gearbreak') {
      this.burst({ delay, dur: 0.6, f0: 2000, f1: 200, vol: k });
      this.tone(220, 60, 0.4, 0.5 * k, delay, 'square');
    } else if (e.type === 'tree') {
      this.burst({ delay, dur: 0.7, f0: 1400, f1: 300, vol: 0.8 * k, type: 'bandpass', q: 1.5 });
    }
  }

  thunder(delay: number) {
    if (this.ctx) this.burst({ delay, dur: 4.5, f0: 600, f1: 45, vol: 0.9, rate: 0.5 });
  }

  ui(kind: 'hover' | 'click') {
    if (!this.ctx) return;
    if (kind === 'hover') this.tone(900, 1200, 0.07, 0.035);
    else this.tone(520, 880, 0.14, 0.1, 0, 'triangle');
  }
}

export const audio = new AudioSystem();

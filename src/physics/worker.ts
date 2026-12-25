/// <reference lib="webworker" />
import { Sim } from './sim';
import type { Controls, SpawnReq, Weather, BodySnapshot, SimEvent } from './types';

export type ToWorker =
  | { t: 'spawn'; req: SpawnReq }
  | { t: 'remove'; id: number }
  | { t: 'clear' }
  | { t: 'input'; ctl: Controls }
  | { t: 'env'; weather: Weather }
  | { t: 'rate'; rate: number }
  | { t: 'wing'; id: number; side: number }
  | { t: 'fail'; id: number; engine: number; fire: boolean }
  | { t: 'step'; dt: number; stress: boolean; epoch: number };

export interface FromWorker {
  snaps: BodySnapshot[];
  events: SimEvent[];
  physMs: number;
  time: number;
  simulated: number;
  epoch: number;
}

const sim = new Sim();
let acc = 0;

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  switch (m.t) {
    case 'spawn':
      sim.spawn(m.req);
      break;
    case 'remove':
      sim.remove(m.id);
      break;
    case 'clear':
      sim.clear();
      break;
    case 'input': {
      const b = sim.bodies.get(sim.playerId);
      if (b) { b.ctl = m.ctl; b.sleeping = false; }
      break;
    }
    case 'env':
      sim.weather = m.weather;
      break;
    case 'rate':
      sim.setRate(m.rate);
      break;
    case 'wing': {
      const b = sim.bodies.get(m.id);
      if (b) sim.breakWing(b, m.side, 'Крыло оторвано');
      break;
    }
    case 'fail':
      sim.failEngine(m.id, m.engine, m.fire);
      break;
    case 'step': {
      const t0 = performance.now();
      acc = Math.min(acc + m.dt, 0.08);
      let n = Math.floor(acc * sim.rate);
      acc -= n / sim.rate;
      const budget = 45; // мс: при перегрузке замедляем время, а не картинку
      let done = 0;
      while (n-- > 0) {
        sim.step();
        done++;
        if ((done & 15) === 0 && performance.now() - t0 > budget) break;
      }
      const snaps: BodySnapshot[] = [];
      const transfer: Transferable[] = [];
      for (const b of sim.bodies.values()) {
        const s = sim.snapshot(b, m.stress);
        snaps.push(s);
        transfer.push(s.pos.buffer);
      }
      const out: FromWorker = { snaps, events: sim.events, physMs: performance.now() - t0, time: sim.time, simulated: done / sim.rate, epoch: m.epoch };
      sim.events = [];
      (self as unknown as DedicatedWorkerGlobalScope).postMessage(out, transfer);
      break;
    }
  }
};

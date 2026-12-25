// Headless-проверки физики: npx vite-node scripts/test.ts
import { Sim, type Body } from '../src/physics/sim';
import { SPECS, stallSpeed } from '../src/aircraft/specs';
import { RUNWAYS } from '../src/world/layout';

const only = process.argv.slice(2);
const want = (k: string) => only.length === 0 || only.includes(k);
const R = RUNWAYS[2];
const fmt = (v: number) => v.toFixed(1);

function make(id: string, over: Partial<Parameters<Sim['spawn']>[0]> = {}) {
  const sim = new Sim();
  const b = sim.spawn({ id: 1, spec: id, x: R.x - 1800, z: R.z, alt: null, heading: 0, speed: 0, fuel: 0.5, throttle: 0, gear: true, flaps: 0, ...over });
  return { sim, b };
}
const run = (sim: Sim, sec: number, cb?: () => void) => {
  for (let i = 0; i < sec * 10; i++) { cb?.(); for (let k = 0; k < sim.rate / 10; k++) sim.step(); }
};
const info = (sim: Sim, b: Body) => {
  const t = sim.snapshot(b).tel;
  return `V=${fmt(t.tas)} agl=${fmt(t.agl)} vs=${fmt(t.vs)} pitch=${fmt(t.pitch * 57.3)} roll=${fmt(t.roll * 57.3)} hdg=${fmt(t.heading * 57.3)} g=${fmt(t.g)} broken=${b.brokenCount} def=${b.maxDeform.toFixed(3)} gear=${b.gearOk.filter(Boolean).length} fire=${t.fire}`;
};

if (want('park'))
  for (const sp of SPECS) {
    const { sim, b } = make(sp.id);
    const t0 = performance.now();
    run(sim, 3);
    const y0 = b.cy, x0 = b.cx;
    run(sim, sp.id === 'vector' || sp.id === 'sparrow' ? 57 : 7);
    let v = 0;
    for (let i = 0; i < b.n * 3; i++) v = Math.max(v, Math.abs(b.vel[i]));
    const sec = sp.id === 'vector' || sp.id === 'sparrow' ? 60 : 10;
    console.log(`PARK ${sp.id} nodes=${b.n} beams=${b.st.ba.length} drift=${(b.cx - x0).toFixed(3)} dy=${(b.cy - y0).toFixed(3)} vmax=${v.toFixed(4)} ${info(sim, b)} rt=${fmt((performance.now() - t0) / 1000 / sec)}`);
  }

if (want('fly'))
  for (const sp of SPECS) {
    const { sim, b } = make(sp.id, { x: R.x - 1950, flaps: 0.5 });
    run(sim, 1);
    b.ctl.parkBrake = false;
    b.ctl.throttle = 1;
    const vs = stallSpeed(sp, b.totalMass, 0.5);
    let liftoff = -1, dist = 0;
    for (let i = 0; i < 700 && liftoff < 0; i++) {
      const s = sim.snapshot(b).tel;
      b.ctl.pitch = s.tas > vs * 1.12 ? (s.pitch < 0.17 ? 0.7 : 0) : 0;
      b.ctl.yaw = Math.max(-1, Math.min(1, -(b.cz - R.z) * 0.02 - s.heading * 2));
      run(sim, 0.1);
      if (s.agl > 8) { liftoff = i / 10; dist = b.cx - (R.x - 1950); }
    }
    console.log(`TAKEOFF ${sp.id} vstall=${fmt(vs)} t=${liftoff} dist=${fmt(dist)} ${info(sim, b)}`);
    // набор и горизонтальный полёт
    b.ctl.gear = false;
    run(sim, 30, () => {
      const s = sim.snapshot(b).tel;
      b.ctl.flaps = s.tas > vs * 1.35 ? 0 : 0.5;
      b.ctl.pitch = Math.max(-1, Math.min(1, ((s.agl < 250 ? 0.14 : 0.04) - s.pitch) * 4));
      b.ctl.roll = Math.max(-1, Math.min(1, -s.roll * 2));
      b.ctl.yaw = 0;
      if (s.tas > vs * 2.2) b.ctl.throttle = 0.6;
    });
    console.log(`  cruise ${info(sim, b)}`);
    b.ctl.pitch = 0; b.ctl.roll = 0;
    run(sim, 10);
    console.log(`  hands-off ${info(sim, b)}`);
    b.ctl.roll = 1; run(sim, 1); b.ctl.roll = 0; run(sim, 1);
    console.log(`  roll-right ${info(sim, b)}`);
  }

if (want('land'))
  for (const sp of SPECS)
    for (const hard of [0, 1]) {
      const m = sp.empty + sp.fuelCap * 0.3;
      const vs = stallSpeed(sp, m, 1);
      const V = vs * 1.3;
      const alt0 = 40;
      const { sim, b } = make(sp.id, { x: R.x - 1500, alt: R.elev + alt0, speed: V, flaps: 1, fuel: 0.3, throttle: 0.45 });
      let touched = -1, vsT = 0;
      for (let i = 0; i < 700; i++) {
        const s = sim.snapshot(b).tel;
        const tvs = hard ? (s.agl > 3 ? -10 : -10) : s.agl > 12 ? -3 : -0.8;
        const fpa = Math.asin(Math.max(-0.5, Math.min(0.5, s.vs / s.tas)));
        const tg = Math.asin(tvs / V);
        b.ctl.pitch = Math.max(-1, Math.min(1, (tg - fpa) * 6 - 0));
        b.ctl.roll = -s.roll * 2;
        b.ctl.throttle = touched >= 0 || (!hard && s.agl < 6) ? 0 : Math.max(0, Math.min(1, 0.4 + (V - s.tas) * 0.08));
        b.ctl.brake = touched >= 0 ? 0.6 : 0;
        b.ctl.spoiler = touched >= 0;
        const vsBefore = s.vs;
        run(sim, 0.1);
        if (b.onGround && touched < 0) { touched = i; vsT = vsBefore; }
        if (touched >= 0 && i > touched + 250) break;
      }
      console.log(`LAND ${sp.id} ${hard ? 'HARD' : 'soft'} touchVS=${fmt(vsT)} ${info(sim, b)}`);
    }

if (want('crash'))
  for (const id of ['vector', 'sparrow', 'falcon', 'titan'])
    for (const kmh of [100, 250, 500]) {
      const v = kmh / 3.6;
      const { sim, b } = make(id, { x: R.x, z: R.z + 600, alt: R.elev + 12, speed: v, fuel: 0.6 });
      for (let i = 0; i < b.n; i++) { b.vel[i * 3] = v * 0.9; b.vel[i * 3 + 1] = -v * 0.43; }
      const counts: Record<string, number> = {};
      const t0 = performance.now();
      run(sim, 6, () => { for (const e of sim.events) counts[e.type] = (counts[e.type] ?? 0) + 1; sim.events.length = 0; });
      let nan = 0;
      for (let i = 0; i < b.n * 3; i++) if (!Number.isFinite(b.pos[i])) nan++;
      const comps = new Set(b.comp).size;
      console.log(`CRASH ${id} ${kmh}: broken=${b.brokenCount}/${b.st.ba.length} pieces=${comps} def=${b.maxDeform.toFixed(2)} expl=${counts.explosion ?? 0} nan=${nan} rt=${fmt((performance.now() - t0) / 6000)}`);
    }

if (want('wing')) {
  const { sim, b } = make('vector', { alt: 1500, speed: 130, gear: false, throttle: 0.5 });
  run(sim, 1);
  sim.breakWing(b, -1, 'test');
  run(sim, 4);
  console.log('WINGLOSS', info(sim, b), 'omegaRoll=', b.omega[0].toFixed(2));
  const f = make('falcon', { alt: 1500, speed: 300, gear: false, throttle: 1 });
  run(f.sim, 2);
  run(f.sim, 6, () => { f.b.ctl.pitch = 1; });
  console.log('PULL falcon', info(f.sim, f.b), f.b.wingLost);
  const v = make('vector', { alt: 2000, speed: 230, gear: false, throttle: 1 });
  run(v.sim, 8, () => { v.b.ctl.pitch = 1; });
  console.log('PULL vector', info(v.sim, v.b), v.b.wingLost);
  // без топлива взрыва быть не должно
  const nf = make('vector', { x: R.x, z: R.z + 600, alt: R.elev + 30, speed: 130, fuel: 0 });
  for (let i = 0; i < nf.b.n; i++) nf.b.vel[i * 3 + 1] = -45;
  let ex = 0;
  run(nf.sim, 4, () => { for (const e of nf.sim.events) if (e.type === 'explosion') ex++; nf.sim.events.length = 0; });
  console.log('NOFUEL explosions=', ex);
}

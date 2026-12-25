// Проходимость уроков: отказ двигателя и посадка без шасси.
import { Sim } from '../src/physics/sim';
import { LESSONS } from '../src/core/tutorial';
for (const idx of [4, 5]) {
  const l = LESSONS[idx];
  const sim = new Sim();
  const s = l.spawn;
  const b = sim.spawn({ id: 1, spec: l.plane, x: s.x, z: s.z, alt: s.alt, heading: s.heading, speed: s.speed, fuel: l.fuel, throttle: idx === 5 ? 0.4 : 0.6, gear: idx === 5, flaps: 0 });
  const run = (sec: number) => { for (let k = 0; k < sim.rate * sec; k++) sim.step(); sim.events.length = 0; };
  if (idx === 4) {
    run(6); sim.failEngine(1, 0, false);
    for (let i = 0; i <= 200; i++) {
      const t = sim.snapshot(b).tel;
      b.ctl.throttle = 1;
      b.ctl.roll = Math.max(-1, Math.min(1, -t.roll * 2 - Math.sin(t.heading) * 1.5));
      b.ctl.yaw = Math.max(-1, Math.min(1, -t.heading * 3));
      b.ctl.pitch = Math.max(-1, Math.min(1, -t.vs * 0.05 - t.pitch));
      run(0.1);
      if (i % 50 === 0) console.log(`ENGINE OUT t=${i / 10} V=${t.tas.toFixed(0)} vs=${t.vs.toFixed(1)} roll=${(t.roll * 57).toFixed(0)} hdg=${(t.heading * 57).toFixed(0)}`);
    }
  } else {
    b.ctl.gear = false; b.ctl.flaps = 1;
    let touch = -1, tvs = 0;
    for (let i = 0; i < 900; i++) {
      const t = sim.snapshot(b).tel;
      const V = 75, tg = Math.asin((t.agl > 14 ? -3 : -1) / V), fpa = Math.asin(Math.max(-0.5, Math.min(0.5, t.vs / t.tas)));
      b.ctl.pitch = touch >= 0 ? 0 : Math.max(-1, Math.min(1, (tg - fpa) * 6));
      b.ctl.roll = -t.roll * 2;
      b.ctl.throttle = touch >= 0 || t.agl < 8 ? 0 : Math.max(0, Math.min(1, 0.4 + (V - t.tas) * 0.08));
      run(0.1);
      if (touch < 0 && b.onGround) { touch = i; tvs = t.vs; }
      if (touch >= 0 && sim.snapshot(b).tel.tas < 3) break;
    }
    const t = sim.snapshot(b).tel;
    console.log(`BELLY touchVS=${tvs.toFixed(1)} V=${t.tas.toFixed(0)} broken=${t.broken} fire=${t.fire} lostWing=${t.lostWing} def=${b.maxDeform.toFixed(2)} slid=${(b.cx - s.x).toFixed(0)}`);
  }
}

// Поверхности, вода, лес, столкновения самолётов, серия из 10 крушений.
import { Sim, type Body } from '../src/physics/sim';
import { RUNWAYS, SWAMPS } from '../src/world/layout';
const R = RUNWAYS[2];
const run = (sim: Sim, sec: number, cb?: () => void) => { for (let i = 0; i < sec * 10; i++) { cb?.(); for (let k = 0; k < sim.rate / 10; k++) sim.step(); sim.events.length = 0; } };
const spawn = (sim: Sim, o: object, id = 1) => sim.spawn({ id, spec: 'vector', x: R.x, z: R.z, alt: null, heading: 0, speed: 0, fuel: 0.5, throttle: 0, gear: true, flaps: 0, ...o });
const nan = (b: Body) => b.pos.some((v) => !Number.isFinite(v));
// выбег на разных поверхностях: катимся 8 с со скорости 25 м/с
for (const [name, x, z] of [['бетон', R.x - 1500, R.z], ['трава', 17000, -4000], ['болото', SWAMPS[1].x - 100, SWAMPS[1].z]] as const) {
  const sim = new Sim();
  const b = spawn(sim, { spec: 'sparrow', x, z, speed: 25 });
  b.ctl.parkBrake = false;
  const x0 = b.cx;
  run(sim, 8);
  const t = sim.snapshot(b).tel;
  console.log(`ROLL ${name}: путь=${(b.cx - x0).toFixed(0)} м, скорость=${t.tas.toFixed(1)}, крен=${(t.roll * 57).toFixed(0)}, тангаж=${(t.pitch * 57).toFixed(0)}, поломок=${b.brokenCount}, шасси=${b.gearOk.filter(Boolean).length}`);
}
{
  const sim = new Sim();
  const b = spawn(sim, { x: 30000, z: 24500, alt: 6, speed: 70, gear: false, flaps: 1 });
  run(sim, 2); const v2 = sim.snapshot(b).tel.tas; run(sim, 10); const y1 = b.cy; run(sim, 60);
  console.log(`WATER: скорость через 2 с=${v2.toFixed(0)}, высота центра ${y1.toFixed(1)} → ${b.cy.toFixed(1)}, затопление=${b.flood.toFixed(2)}, поломок=${b.brokenCount}, nan=${nan(b)}`);
}
{
  const sim = new Sim();
  const b = spawn(sim, { x: -16000, z: 6000, alt: 75, speed: 100, gear: false });
  run(sim, 7);
  console.log(`FOREST: сломано деревьев=${sim.brokenTrees.size}, балок=${b.brokenCount}, деформация=${b.maxDeform.toFixed(2)}, скорость=${sim.snapshot(b).tel.tas.toFixed(0)}, nan=${nan(b)}`);
}
{
  const sim = new Sim();
  const a = spawn(sim, { x: R.x - 200, speed: 50 });
  const p = spawn(sim, { x: R.x, parked: true }, 2);
  a.ctl.parkBrake = false;
  run(sim, 6);
  console.log(`COLLIDE: у игрока балок=${a.brokenCount}, у стоящего=${p.brokenCount}, деформация=${p.maxDeform.toFixed(2)}, разбужен=${!p.sleeping || p.brokenCount > 0}`);
}
{
  const sim = new Sim();
  const times: number[] = [];
  let bad = false;
  for (let i = 0; i < 10; i++) {
    sim.clear();
    const b = spawn(sim, { alt: R.elev + 15, z: R.z + 500, speed: 90 + i * 8, gear: false });
    for (let k = 0; k < b.n; k++) b.vel[k * 3 + 1] = -30;
    const t0 = performance.now();
    run(sim, 2);
    times.push((performance.now() - t0) / 2000);
    bad ||= nan(b);
  }
  console.log(`10 CRASHES: nan=${bad}, доля реального времени: первое ${times[0].toFixed(2)}, последнее ${times[9].toFixed(2)}, макс ${Math.max(...times).toFixed(2)}`);
}

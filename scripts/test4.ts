// Карта: река от берега до берега, мосты, ровные полосы; боковой ветер на морской полосе.
import { Sim } from '../src/physics/sim';
import { BRIDGES, RUNWAYS, SWAMPS, riverX } from '../src/world/layout';
import { groundHeight, waterLevel } from '../src/world/terrain';
let dry = 0;
for (let z = -26000; z <= 26000; z += 100) if (groundHeight(riverX(z), z) > -0.5) dry++;
console.log(`РЕКА: сухих точек по руслу=${dry}, мостов=${BRIDGES.length}, болот=${SWAMPS.length}, полос=${RUNWAYS.length}`);
for (const r of RUNWAYS) {
  let worst = 0, wet = 0;
  for (let u = -r.length / 2; u <= r.length / 2; u += 25) for (const v of [-r.width / 2, 0, r.width / 2]) {
    const x = r.x + Math.cos(r.heading) * u - Math.sin(r.heading) * v, z = r.z + Math.sin(r.heading) * u + Math.cos(r.heading) * v;
    worst = Math.max(worst, Math.abs(groundHeight(x, z) - r.elev));
    if (waterLevel(x, z) > groundHeight(x, z)) wet++;
  }
  console.log(`ПОЛОСА ${r.name}: макс. отклонение земли ${worst.toFixed(3)} м, под водой ${wet}`);
}
const R = RUNWAYS[1];
for (const id of ['sparrow', 'vector']) {
  const sim = new Sim();
  const b = sim.spawn({ id: 1, spec: id, x: R.x - R.length / 2 + 90, z: R.z, alt: null, heading: 0, speed: 0, fuel: 0.5, throttle: 0, gear: true, flaps: 0 });
  for (let k = 0; k < sim.rate * 30; k++) sim.step();
  const s = sim.snapshot(b).tel;
  console.log(`ВЕТЕР ${id}: снос за 30 с ${Math.hypot(b.cz - R.z).toFixed(2)} м, крен ${(s.roll * 57).toFixed(1)}, поломок ${b.brokenCount}`);
}

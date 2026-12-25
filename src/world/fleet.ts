// Стоящие самолёты: instancing + LOD; вблизи игрока переводятся на полную физику.
import * as THREE from 'three';
import { getModel } from '../aircraft/view';
import { materialsFor } from '../aircraft/materials';
import { specById } from '../aircraft/specs';
import { bodyFrame } from '../aircraft/structure';
import { groundHeight, waterLevel } from './terrain';

export type FleetKind = 'none' | 'airport' | 'line';
export interface Slot { id: number; spec: string; x: number; z: number; heading: number; active: boolean }

export function makeSlots(kind: FleetKind): Slot[] {
  const out: Slot[] = [];
  let id = 100;
  if (kind === 'airport') {
    const types = ['titan', 'vector', 'regional', 'vector', 'executive', 'sparrow'];
    for (let i = 0; i < 24; i++) {
      const row = Math.floor(i / 12);
      const spec = row ? ['sparrow', 'executive', 'falcon'][i % 3] : types[i % 4];
      out.push({ id: id++, spec, x: 8150 + (i % 12) * 95, z: row ? -610 : -760, heading: -Math.PI / 2, active: false });
    }
  }
  if (kind === 'line') {
    // 900 самолётов с шагом 80 м — через весь остров
    const types = ['vector', 'regional', 'executive'];
    for (let i = 0; i < 900; i++) {
      const x = -36000 + i * 80, z = -1350;
      const h = groundHeight(x, z);
      if (waterLevel(x, z) > h - 0.5) continue;
      out.push({ id: id++, spec: types[i % 3], x, z, heading: -Math.PI / 2, active: false });
    }
  }
  return out;
}

export class Fleet {
  group = new THREE.Group();
  private sets = new Map<string, { meshes: THREE.InstancedMesh[] }>();
  private timer = 0;
  slots: Slot[] = [];
  private mats = new Map<number, THREE.Matrix4>();

  set(kind: FleetKind) {
    for (const s of this.sets.values()) for (const m of s.meshes) { this.group.remove(m); m.dispose(); }
    this.sets.clear();
    this.mats.clear();
    this.slots = makeSlots(kind);
    this.group.position.set(0, 0, 0);
    this.timer = 0;
    const specs = [...new Set(this.slots.map((s) => s.spec))];
    for (const spec of specs) {
      const count = this.slots.filter((s) => s.spec === spec).length;
      for (const lod of [2, 3]) {
        const { model, st } = getModel(spec, lod);
        const mats = materialsFor(specById(spec));
        const meshes: THREE.InstancedMesh[] = [];
        const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
          const g = geo.clone();
          g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(1), 3));
          const im = new THREE.InstancedMesh(g, mat, Math.min(count, lod === 2 ? 40 : 900));
          im.count = 0;
          im.frustumCulled = false;
          im.castShadow = lod === 2;
          meshes.push(im);
          this.group.add(im);
        };
        for (const p of model.parts) add(p.geo, mats[p.mat]);
        model.gear.forEach((gm, i) => {
          const g = st.gear[i];
          for (const [geo, m] of [[gm.upper, mats.metal], [gm.lower, mats.metal], [gm.tires, mats.dark]] as const) {
            const c = geo.clone().translate(g.top[0], g.top[1], g.top[2]);
            if (geo === gm.lower || geo === gm.tires) c.translate(0, g.comp0, 0);
            add(c, m);
          }
        });
        this.sets.set(spec + lod, { meshes });
      }
    }
  }

  private matrix(s: Slot) {
    let m = this.mats.get(s.id);
    if (!m) {
      const { st } = getModel(s.spec, 3);
      const f = new Float64Array(12);
      bodyFrame(st.ref, st.pos, null, 0, f);
      m = new THREE.Matrix4().makeRotationY(-s.heading).setPosition(s.x, groundHeight(s.x, s.z) - st.groundY, s.z);
      this.mats.set(s.id, m);
    }
    return m;
  }

  update(cam: THREE.Vector3, origin: THREE.Vector3, dt: number) {
    this.group.position.set(-origin.x, -origin.y, -origin.z);
    this.timer -= dt;
    if (this.timer > 0 || !this.slots.length) return;
    this.timer = 0.4;
    const counts = new Map<string, number>();
    const near: Slot[] = [], far: Slot[] = [];
    for (const s of this.slots) {
      if (s.active) continue;
      const d = Math.hypot(s.x - cam.x, s.z - cam.z);
      if (d > 14000) continue;
      (d < 500 ? near : far).push(s);
    }
    for (const [list, lod] of [[near, 2], [far, 3]] as const)
      for (const s of list) {
        const key = s.spec + lod;
        const set = this.sets.get(key)!;
        const i = counts.get(key) ?? 0;
        if (i >= set.meshes[0].instanceMatrix.count) continue;
        for (const m of set.meshes) m.setMatrixAt(i, this.matrix(s));
        counts.set(key, i + 1);
      }
    for (const [key, set] of this.sets)
      for (const m of set.meshes) { m.count = counts.get(key) ?? 0; m.instanceMatrix.needsUpdate = true; }
  }

  /** Возвращает слоты рядом с игроком, которые пора активировать. */
  claim(x: number, y: number, z: number) {
    const out: Slot[] = [];
    let active = this.slots.filter((s) => s.active).length;
    for (const s of this.slots) {
      if (s.active || active >= 6) continue;
      const r = specById(s.spec).span * 0.8 + 90;
      if (Math.abs(s.x - x) < r && Math.abs(s.z - z) < r && y - groundHeight(s.x, s.z) < 60) {
        s.active = true;
        active++;
        this.timer = 0;
        out.push(s);
      }
    }
    return out;
  }
}

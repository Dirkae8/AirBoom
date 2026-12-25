// Лес, кусты, трава, камыш и камни через instancing. Деревья падают при поломке.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2, mulberry, noise2 } from '../core/math';
import { TREE_CELL, forestDensity, groundHeight, isSwamp, onPavement, roadDistance, terrainColor, treeAt, waterLevel } from './terrain';
import { SWAMPS, SWAMP_ZONE } from './layout';

const TILE = 256;

function paint(g: THREE.BufferGeometry, color: string, jitter = 0.12, seed = 1) {
  g = g.index ? g.toNonIndexed() : g;
  const n = g.getAttribute('position').count;
  const c = new THREE.Color(color);
  const arr = new Float32Array(n * 3);
  const rnd = mulberry(seed);
  for (let i = 0; i < n; i += 3) {
    const k = 1 + (rnd() - 0.5) * jitter * 4;
    for (let v = 0; v < 3 && i + v < n; v++) arr.set([c.r * k, c.g * k, c.b * k], (i + v) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv');
  return g;
}

function rough(g: THREE.BufferGeometry, amt: number, seed: number) {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + (hash2(Math.round(x * 97 + seed), Math.round((y + z) * 89)) - 0.5) * amt;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return g;
}

/** Деревья единичной высоты. */
function conifer(detail: boolean) {
  const parts = [paint(new THREE.CylinderGeometry(0.012, 0.028, 0.45, detail ? 7 : 4).translate(0, 0.22, 0), '#3d2a1b')];
  const tiers = detail ? 7 : 2;
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const r = 0.24 * (1 - t * 0.78), h = detail ? 0.24 : 0.55;
    const cone = new THREE.ConeGeometry(r, h, detail ? 11 : 5, 1, true);
    cone.rotateY(i * 1.7);
    cone.translate(0, 0.2 + t * 0.72 + h / 2 - 0.03, 0);
    parts.push(paint(rough(cone, detail ? 0.5 : 0.2, i), i % 2 ? '#1c3b20' : '#22461f', 0.14, i));
  }
  return mergeGeometries(parts)!;
}

function broadleaf(detail: boolean) {
  const parts = [paint(new THREE.CylinderGeometry(0.018, 0.035, 0.55, detail ? 7 : 4).translate(0, 0.27, 0), '#4a3826')];
  const blobs = detail ? [[0, 0.68, 0, 0.27], [0.17, 0.6, 0.08, 0.18], [-0.15, 0.62, -0.1, 0.19], [0.03, 0.86, -0.04, 0.17], [-0.06, 0.55, 0.16, 0.15]] : [[0, 0.68, 0, 0.32]];
  blobs.forEach(([x, y, z, r], i) => {
    const b = new THREE.IcosahedronGeometry(r, detail ? 1 : 0);
    b.translate(x, y, z);
    parts.push(paint(rough(b, 0.28, i + 9), i % 2 ? '#3d661f' : '#4b7326', 0.16, i + 3));
    if (detail)
      for (let k = 0; k < 24; k++) {
        const a = hash2(i, k) * 6.28, b2 = Math.acos(hash2(k, i) * 2 - 1);
        const leaf = new THREE.TetrahedronGeometry(0.035);
        leaf.translate(x + Math.sin(b2) * Math.cos(a) * r, y + Math.cos(b2) * r, z + Math.sin(b2) * Math.sin(a) * r);
        parts.push(paint(leaf, '#557f2a', 0.2, k));
      }
  });
  return mergeGeometries(parts)!;
}

export class Vegetation {
  group = new THREE.Group();
  private tiles = new Map<string, THREE.Group>();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  private near = [conifer(true), broadleaf(true), paint(rough(new THREE.IcosahedronGeometry(0.6, 1).translate(0, 0.35, 0), 0.5, 4), '#35561c', 0.2)];
  private far = [conifer(false), broadleaf(false), paint(new THREE.IcosahedronGeometry(0.6, 0).translate(0, 0.35, 0), '#35561c', 0.2)];
  private rock = paint(rough(new THREE.IcosahedronGeometry(1, 1), 0.55, 2), '#77736b', 0.1);
  private where = new Map<number, { mesh: THREE.InstancedMesh; i: number }[]>();
  private falling: { id: number; t: number; dir: THREE.Vector3; x: number; z: number; y: number; h: number }[] = [];
  private broken = new Map<number, { dx: number; dz: number }>();
  radius = 2200;
  density = 1;
  grass: THREE.InstancedMesh;
  private grassCenter = new THREE.Vector3(1e9, 0, 0);
  grassUniforms = { time: { value: 0 }, shock: { value: new THREE.Vector4(0, 0, 0, 0) }, wind: { value: 0.3 } };
  reeds: THREE.InstancedMesh;

  constructor() {
    // трава
    const blades: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 7; k++) {
      const g = new THREE.PlaneGeometry(0.035, 0.42, 1, 2);
      g.translate(0, 0.21, 0);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (1 - p.getY(i) * 1.8), p.getY(i), p.getY(i) * p.getY(i) * 0.6);
      g.rotateY(k * 0.9);
      g.translate(Math.cos(k * 2.4) * 0.22, 0, Math.sin(k * 2.4) * 0.22);
      blades.push(g);
    }
    const bg = mergeGeometries(blades)!;
    bg.computeVertexNormals();
    const nrm = bg.getAttribute('normal');
    for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0);
    // обе стороны с нормалью вверх, иначе обратные грани темнеют
    const gi = Array.from(bg.index!.array);
    const both = gi.slice();
    for (let i = 0; i < gi.length; i += 3) both.push(gi[i], gi[i + 2], gi[i + 1]);
    bg.setIndex(both);
    const gm = new THREE.MeshStandardMaterial({ roughness: 1 });
    gm.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.grassUniforms);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float time,wind; uniform vec4 shock;')
        .replace('#include <project_vertex>', `
          vec4 wpos = modelMatrix*instanceMatrix*vec4(transformed,1.0);
          float k = position.y*position.y*3.0;
          wpos.x += sin(time*2.3+wpos.x*0.35+wpos.z*0.2)*wind*k*0.3;
          vec2 dv = wpos.xz - shock.xy; float d=length(dv);
          float wave = exp(-pow((d-shock.z)/9.0,2.0))*shock.w;
          wpos.xz += normalize(dv+0.001)*wave*k*1.6; wpos.y -= wave*k*0.4;
          vec4 mvPosition = viewMatrix*wpos;
          gl_Position = projectionMatrix*mvPosition;`);
    };
    this.grass = new THREE.InstancedMesh(bg, gm, 14000);
    this.grass.frustumCulled = false;
    this.grass.count = 0;
    this.grass.receiveShadow = true;
    this.group.add(this.grass);

    // камыш на трёх болотах
    const stem = new THREE.CylinderGeometry(0.012, 0.022, 1.8, 4).translate(0, 0.9, 0);
    const head = new THREE.CylinderGeometry(0.05, 0.05, 0.24, 5).translate(0, 1.68, 0);
    const reed = mergeGeometries([paint(stem, '#7c8438'), paint(head, '#4a2f17')])!;
    const rnd = mulberry(88);
    this.reeds = new THREE.InstancedMesh(reed, this.mat, 3 * 2600);
    const m = new THREE.Matrix4();
    let n = 0;
    for (const s of SWAMPS)
      for (let i = 0; i < 2600; i++) {
        const a = rnd() * 6.28, r = 0.55 + rnd() * 0.65;
        const cl = i % 7 === 0 ? rnd() : r;
        const x = s.x + Math.cos(a) * s.rx * cl + rnd() * 4, z = s.z + Math.sin(a) * s.rz * cl + rnd() * 4;
        const k = 0.6 + rnd() * 0.8;
        m.makeRotationY(rnd() * 6).scale(new THREE.Vector3(k, k, k));
        m.setPosition(x - SWAMP_ZONE.x, groundHeight(x, z) - 0.15, z - SWAMP_ZONE.z);
        this.reeds.setMatrixAt(n++, m);
      }
    this.reeds.userData.world = [SWAMP_ZONE.x, 0, SWAMP_ZONE.z];
    this.reeds.computeBoundingSphere();
    this.group.add(this.reeds);
  }

  private treeMatrix(x: number, y: number, z: number, h: number, id: number, fall = 0, dx = 1, dz = 0) {
    const m = new THREE.Matrix4();
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (id % 628) / 100);
    if (fall > 0) {
      const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(dz, 0, -dx).normalize(), fall * 1.45);
      yaw.premultiply(tilt);
    }
    return m.compose(new THREE.Vector3(x, y, z), yaw, new THREE.Vector3(h, h, h));
  }

  private buildTile(tx: number, tz: number, detail: boolean) {
    const g = new THREE.Group();
    const ox = tx * TILE, oz = tz * TILE;
    g.userData = { world: [ox, 0, oz], detail, ids: [] as number[] };
    const lists: { id: number; x: number; y: number; z: number; h: number }[][] = [[], [], []];
    if (forestDensity(ox + 128, oz + 128) + forestDensity(ox, oz) + forestDensity(ox + 256, oz + 256) + forestDensity(ox + 256, oz) + forestDensity(ox, oz + 256) > 0.001) {
      const i0 = Math.ceil(ox / TREE_CELL), i1 = Math.ceil((ox + TILE) / TREE_CELL);
      const j0 = Math.ceil(oz / TREE_CELL), j1 = Math.ceil((oz + TILE) / TREE_CELL);
      for (let i = i0; i < i1; i++)
        for (let j = j0; j < j1; j++) {
          // плотность влияет только на дальние деревья: ближние участвуют в столкновениях
          if (!detail && hash2(i * 13, j * 7) > this.density) continue;
          const t = treeAt(i, j);
          if (t && (detail || t.type !== 2)) lists[t.type].push(t);
        }
    }
    lists.forEach((l, type) => {
      if (!l.length) return;
      const im = new THREE.InstancedMesh((detail ? this.near : this.far)[type], this.mat, l.length);
      im.castShadow = detail;
      im.receiveShadow = true;
      l.forEach((t, i) => {
        const h = type === 2 ? t.h * 0.8 : t.h;
        const br = this.broken.get(t.id);
        im.setMatrixAt(i, this.treeMatrix(t.x - ox, t.y - 0.2, t.z - oz, h, t.id, br ? 1 : 0, br?.dx, br?.dz));
        const c = new THREE.Color().setHSL(0, 0, 0.55 + hash2(t.id, 3) * 0.5);
        c.r *= 0.92 + hash2(t.id, 4) * 0.25;
        im.setColorAt(i, c);
        if (detail) {
          let w = this.where.get(t.id);
          if (!w) this.where.set(t.id, (w = []));
          w.push({ mesh: im, i });
          g.userData.ids.push(t.id);
        }
      });
      im.computeBoundingSphere();
      g.add(im);
    });
    // камни на склонах и побережье
    const rocks: THREE.Matrix4[] = [];
    const c = [0, 0, 0];
    for (let k = 0; k < (detail ? 40 : 0); k++) {
      const x = ox + hash2(tx * 71 + k, tz) * TILE, z = oz + hash2(tz * 37 + k, tx + 5) * TILE;
      const h = groundHeight(x, z);
      const steep = Math.abs(groundHeight(x + 4, z) - h) + Math.abs(groundHeight(x, z + 4) - h);
      if (h < 0.2 || onPavement(x, z) || roadDistance(x, z, 12) < 9) continue;
      if (!(steep > 2 || (h < 4 && k < 12) || k < 2)) continue;
      terrainColor(x, z, h, steep / 4, c);
      const s = 0.25 + hash2(k, tx + tz) * (steep > 2 ? 2.2 : 0.7);
      rocks.push(new THREE.Matrix4().compose(new THREE.Vector3(x - ox, h, z - oz), new THREE.Quaternion().setFromEuler(new THREE.Euler(k, k * 2, k * 3)), new THREE.Vector3(s, s * 0.6, s)));
    }
    if (rocks.length) {
      const im = new THREE.InstancedMesh(this.rock, this.mat, rocks.length);
      rocks.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = im.receiveShadow = true;
      im.computeBoundingSphere();
      g.add(im);
    }
    return g;
  }

  private dropTile(key: string) {
    const g = this.tiles.get(key)!;
    for (const id of g.userData.ids as number[]) this.where.delete(id);
    g.children.forEach((c) => (c as THREE.InstancedMesh).dispose());
    this.group.remove(g);
    this.tiles.delete(key);
  }

  breakTree(id: number, x: number, y: number, z: number, h: number, dx: number, dz: number) {
    this.broken.set(id, { dx, dz });
    this.falling.push({ id, t: 0, dir: new THREE.Vector3(dx, 0, dz), x, y, z, h });
  }

  reset() {
    this.broken.clear();
    this.falling.length = 0;
    for (const k of [...this.tiles.keys()]) this.dropTile(k);
  }

  update(cam: THREE.Vector3, origin: THREE.Vector3, dt: number, time: number, grassOn: boolean) {
    const R = this.radius;
    const cx = Math.floor(cam.x / TILE), cz = Math.floor(cam.z / TILE), r = Math.ceil(R / TILE);
    const want: { key: string; tx: number; tz: number; detail: boolean; d: number }[] = [];
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++) {
        const tx = cx + i, tz = cz + j;
        const d = Math.hypot((tx + 0.5) * TILE - cam.x, (tz + 0.5) * TILE - cam.z);
        if (d > R || cam.y > 2500) continue;
        want.push({ key: tx + ',' + tz, tx, tz, detail: d < 420 && cam.y < 700, d });
      }
    want.sort((a, b) => a.d - b.d);
    const keep = new Set(want.map((w) => w.key));
    for (const k of [...this.tiles.keys()]) if (!keep.has(k)) this.dropTile(k);
    const t0 = performance.now();
    for (const w of want) {
      const g = this.tiles.get(w.key);
      if (g && g.userData.detail === w.detail) continue;
      if (performance.now() - t0 > 6) break;
      if (g) this.dropTile(w.key);
      const n = this.buildTile(w.tx, w.tz, w.detail);
      this.tiles.set(w.key, n);
      this.group.add(n);
    }
    for (const g of this.tiles.values()) {
      const p = g.userData.world;
      g.position.set(p[0] - origin.x, -origin.y, p[2] - origin.z);
    }
    this.reeds.position.set(SWAMP_ZONE.x - origin.x, -origin.y, SWAMP_ZONE.z - origin.z);
    this.reeds.visible = Math.hypot(cam.x - SWAMP_ZONE.x, cam.z - SWAMP_ZONE.z) < 4000;

    for (const f of this.falling) {
      f.t = Math.min(1, f.t + dt * (0.35 + f.t * 2.5));
      for (const w of this.where.get(f.id) ?? []) {
        const tp = w.mesh.parent!.userData.world;
        w.mesh.setMatrixAt(w.i, this.treeMatrix(f.x - tp[0], f.y - 0.2, f.z - tp[2], f.h, f.id, f.t, f.dir.x, f.dir.z));
        w.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    this.falling = this.falling.filter((f) => f.t < 1);

    // трава вокруг камеры
    this.grassUniforms.time.value = time;
    const agl = cam.y - groundHeight(cam.x, cam.z);
    this.grass.visible = grassOn && agl < 60;
    if (this.grass.visible && Math.hypot(cam.x - this.grassCenter.x, cam.z - this.grassCenter.z) > 22) {
      this.grassCenter.copy(cam);
      const step = 1.25, half = 74;
      const i0 = Math.floor(cam.x / step), j0 = Math.floor(cam.z / step);
      const m = new THREE.Matrix4();
      const col = new THREE.Color();
      const rgb = [0, 0, 0];
      let n = 0;
      for (let i = -half; i < half && n < 14000; i++)
        for (let j = -half; j < half && n < 14000; j++) {
          const a = i0 + i, b = j0 + j;
          const h1 = hash2(a, b);
          if (h1 < 0.42 || i * i + j * j > half * half) continue;
          const x = (a + hash2(b, a)) * step, z = (b + hash2(a + 9, b - 4)) * step;
          const h = groundHeight(x, z);
          if (h < 3.3 || h > 500 || onPavement(x, z) || waterLevel(x, z) > h - 0.1 || isSwamp(x, z) || roadDistance(x, z, 9) < 6) continue;
          const k = 0.55 + h1 * 0.6 + Math.max(0, noise2(x / 30, z / 30)) * 0.7;
          m.makeRotationY(h1 * 40).scale(new THREE.Vector3(k, k, k));
          m.setPosition(x - this.grassCenter.x, h, z - this.grassCenter.z);
          this.grass.setMatrixAt(n, m);
          terrainColor(x, z, h, 0, rgb);
          col.setRGB(rgb[0] * 1.25, rgb[1] * 1.32, rgb[2], THREE.SRGBColorSpace);
          this.grass.setColorAt(n, col);
          n++;
        }
      this.grass.count = n;
      this.grass.instanceMatrix.needsUpdate = true;
      if (this.grass.instanceColor) this.grass.instanceColor.needsUpdate = true;
    }
    this.grass.position.set(this.grassCenter.x - origin.x, -origin.y, this.grassCenter.z - origin.z);
  }
}

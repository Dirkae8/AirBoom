// Квадродерево чанков с LOD и юбками (без щелей). Ближний уровень — сетка 8 м, как в физике.
import * as THREE from 'three';
import { CELL, gridHeight, rawHeight, terrainColor } from './terrain';
import { ISLAND_HX, ISLAND_HZ } from './layout';

const ROOT = 131072;
const LEAF = 512;

interface Node { x: number; z: number; size: number; mesh: THREE.Mesh | null; kids: Node[] | null; used: number }

export function detailTexture() {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const coarse = Array.from({ length: 32 * 32 }, rnd);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const cx = x / 8, cy = y / 8, i = Math.floor(cx), j = Math.floor(cy), u = cx - i, v = cy - j;
      const at = (a: number, b: number) => coarse[(a % 32) + (b % 32) * 32];
      const n = at(i, j) * (1 - u) * (1 - v) + at(i + 1, j) * u * (1 - v) + at(i, j + 1) * (1 - u) * v + at(i + 1, j + 1) * u * v;
      const val = 255 * Math.min(1, 0.35 + n * 0.45 + rnd() * 0.3);
      img.data.set([val, val, val, 255], (y * S + x) * 4);
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export class Terrain {
  group = new THREE.Group();
  material: THREE.MeshStandardMaterial;
  private root: Node = { x: -ROOT / 2, z: -ROOT / 2, size: ROOT, mesh: null, kids: null, used: 0 };
  private queue: { n: Node; d: number }[] = [];
  private frame = 0;
  private live = new Set<Node>();
  lodFactor = 1.6;
  triangles = 0;

  constructor(detail: THREE.Texture) {
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    this.material.onBeforeCompile = (s) => {
      s.uniforms.detailMap = { value: detail };
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 wp; varying vec2 vWp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWp=wp;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap; varying vec2 vWp;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float d1=texture2D(detailMap,vWp/7.0).r, d2=texture2D(detailMap,vWp/61.0).r, d3=texture2D(detailMap,vWp/1.3).r;
          float fade=1.0-smoothstep(30.0,400.0,length(vViewPosition));
          diffuseColor.rgb*=mix(1.0,0.55+d3*0.75,fade*0.8)*(0.6+d1*0.65)*(0.72+d2*0.45);`);
    };
    this.material.customProgramCacheKey = () => 'terrain';
  }

  private build(n: Node) {
    const seg = n.size <= 1024 ? 64 : 40;
    const step = n.size / seg;
    const V = seg + 1;
    const total = V * V + seg * 4 * 2 + 8;
    const pos = new Float32Array(total * 3), col = new Float32Array(total * 3), nrm = new Float32Array(total * 3), wp = new Float32Array(total * 2);
    const H = new Float32Array((V + 2) * (V + 2));
    const leaf = n.size === LEAF;
    for (let j = -1; j <= V; j++)
      for (let i = -1; i <= V; i++) {
        const x = n.x + i * step, z = n.z + j * step;
        let h: number;
        if (Math.abs(x) > ISLAND_HX * 1.2 || Math.abs(z) > ISLAND_HZ * 1.3) h = -90;
        else h = leaf ? gridHeight(Math.round(x / CELL), Math.round(z / CELL)) : rawHeight(x, z);
        H[(j + 1) * (V + 2) + i + 1] = h;
      }
    const c = [0, 0, 0];
    const wx = n.x % 4096, wz = n.z % 4096;
    for (let j = 0; j < V; j++)
      for (let i = 0; i < V; i++) {
        const k = j * V + i;
        const at = (a: number, b: number) => H[(b + 1) * (V + 2) + a + 1];
        const h = at(i, j);
        const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * step);
        const l = Math.hypot(dx, 1, dz);
        pos.set([i * step, h, j * step], k * 3);
        nrm.set([-dx / l, 1 / l, -dz / l], k * 3);
        terrainColor(n.x + i * step, n.z + j * step, h, Math.hypot(dx, dz), c);
        // sRGB → линейный
        col[k * 3] = c[0] ** 2.2; col[k * 3 + 1] = c[1] ** 2.2; col[k * 3 + 2] = c[2] ** 2.2;
        wp.set([wx + i * step, wz + j * step], k * 2);
      }
    const idx: number[] = [];
    for (let j = 0; j < seg; j++)
      for (let i = 0; i < seg; i++) {
        const a = j * V + i;
        // диагональ совпадает с groundHeight()
        idx.push(a, a + V, a + 1, a + 1, a + V, a + V + 1);
      }
    // юбки
    let next = V * V;
    const drop = Math.max(6, step * 1.5);
    const edge = (ids: number[], flip: boolean) => {
      const base = next;
      for (const i of ids) {
        pos.set([pos[i * 3], pos[i * 3 + 1] - drop, pos[i * 3 + 2]], next * 3);
        nrm.copyWithin(next * 3, i * 3, i * 3 + 3);
        col.copyWithin(next * 3, i * 3, i * 3 + 3);
        wp.copyWithin(next * 2, i * 2, i * 2 + 2);
        next++;
      }
      for (let k = 0; k < ids.length - 1; k++) {
        const a = ids[k], b = ids[k + 1], d = base + k, e = base + k + 1;
        if (flip) idx.push(a, d, b, b, d, e); else idx.push(a, b, d, b, e, d);
      }
    };
    const r = [...Array(V).keys()];
    edge(r, false);
    edge(r.map((i) => seg * V + i), true);
    edge(r.map((j) => j * V), true);
    edge(r.map((j) => j * V + seg), false);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('wp', new THREE.BufferAttribute(wp, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.material);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.userData.world = [n.x, 0, n.z];
    m.visible = false;
    this.group.add(m);
    n.mesh = m;
    this.live.add(n);
  }

  /** cam — мировые координаты. budget — мс на постройку. */
  update(cam: THREE.Vector3, origin: THREE.Vector3, budget = 8) {
    this.frame++;
    this.queue.length = 0;
    for (const n of this.live) n.mesh!.visible = false;
    this.triangles = 0;
    this.visit(this.root, cam, origin);
    this.queue.sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    for (const q of this.queue) {
      if (!q.n.mesh) this.build(q.n);
      if (performance.now() - t0 > budget) break;
    }
    if (this.live.size > 420) {
      for (const n of this.live) {
        if (this.frame - n.used > 240 && n.size < ROOT) {
          n.mesh!.geometry.dispose();
          this.group.remove(n.mesh!);
          n.mesh = null;
          this.live.delete(n);
        }
      }
    }
    return this.queue.length;
  }

  private visit(n: Node, cam: THREE.Vector3, origin: THREE.Vector3): void {
    n.used = this.frame;
    const dx = Math.max(n.x - cam.x, 0, cam.x - n.x - n.size);
    const dz = Math.max(n.z - cam.z, 0, cam.z - n.z - n.size);
    const d = Math.hypot(dx, dz, Math.max(0, cam.y - 100));
    const outside = n.x > ISLAND_HX * 1.15 || n.x + n.size < -ISLAND_HX * 1.15 || n.z > ISLAND_HZ * 1.25 || n.z + n.size < -ISLAND_HZ * 1.25;
    if (!n.mesh) this.queue.push({ n, d: d / n.size });
    if (n.size > LEAF && d < n.size * this.lodFactor && !outside) {
      if (!n.kids) {
        const s = n.size / 2;
        n.kids = [0, 1, 2, 3].map((k) => ({ x: n.x + (k & 1) * s, z: n.z + (k >> 1) * s, size: s, mesh: null, kids: null, used: 0 }));
      }
      if (n.kids.every((k) => k.mesh)) {
        for (const k of n.kids) this.visit(k, cam, origin);
        return;
      }
      for (const k of n.kids) {
        k.used = this.frame;
        if (!k.mesh) this.queue.push({ n: k, d: d / n.size });
      }
    }
    if (n.mesh) {
      n.mesh.visible = !outside;
      n.mesh.position.set(n.x - origin.x, -origin.y, n.z - origin.z);
      n.mesh.updateMatrix();
      if (!outside) this.triangles += n.mesh.geometry.index!.count / 3;
    }
  }
}

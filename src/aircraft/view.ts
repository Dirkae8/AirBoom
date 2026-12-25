// Отображение самолёта: жёсткий режим, пока цел, и поузловой скиннинг после деформации.
import * as THREE from 'three';
import { buildModel, type AircraftModel, type PartDef } from './geometry';
import { materialsFor, drawPanel, type Materials } from './materials';
import { bodyFrame, buildStructure, type Structure } from './structure';
import { specById, type Spec } from './specs';
import type { BodySnapshot } from '../physics/types';

export type ViewMode = 'normal' | 'wire' | 'normals' | 'nodes' | 'stress';

const cache = new Map<string, { st: Structure; model: AircraftModel; binds: Bind[] }>();

interface Bind { idx: Uint16Array; w: Float32Array }

function bindPart(part: PartDef, st: Structure): Bind {
  const cand: number[] = [];
  for (let i = 0; i < st.n; i++) if (part.groups.includes(st.group[i])) cand.push(i);
  const p = part.geo.getAttribute('position').array as Float32Array;
  const n = p.length / 3;
  const idx = new Uint16Array(n * 4);
  const w = new Float32Array(n * 4);
  const bd = [0, 0, 0, 0], bi = [0, 0, 0, 0];
  for (let v = 0; v < n; v++) {
    bd.fill(1e18); bi.fill(cand[0]);
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    for (const i of cand) {
      const d = (st.pos[i * 3] - x) ** 2 + (st.pos[i * 3 + 1] - y) ** 2 + (st.pos[i * 3 + 2] - z) ** 2;
      if (d >= bd[3]) continue;
      let k = 3;
      while (k > 0 && bd[k - 1] > d) { bd[k] = bd[k - 1]; bi[k] = bi[k - 1]; k--; }
      bd[k] = d; bi[k] = i;
    }
    let s = 0;
    for (let k = 0; k < 4; k++) { const q = 1 / (bd[k] + 0.04) ** 1.5; w[v * 4 + k] = q; idx[v * 4 + k] = bi[k]; s += q; }
    for (let k = 0; k < 4; k++) w[v * 4 + k] /= s;
  }
  return { idx, w };
}

export function getModel(id: string, lod: number) {
  const key = id + ':' + lod;
  let e = cache.get(key);
  if (!e) {
    const st = buildStructure(specById(id));
    const model = buildModel(specById(id), st, lod);
    e = { st, model, binds: [] };
    cache.set(key, e);
  }
  return e;
}

interface MeshRec {
  def: PartDef;
  mesh: THREE.Mesh;
  rest: Float32Array;
  restN: Float32Array;
  index: ArrayLike<number>;
  bindIndex: number;
  m: THREE.Matrix4;
}

const tmpQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();

export class AircraftView {
  group = new THREE.Group();
  sp: Spec;
  st: Structure;
  mats: Materials;
  private lod: number;
  private meshes: MeshRec[] = [];
  private gearObjs: { root: THREE.Group; lower: THREE.Group; door: THREE.Mesh }[] = [];
  private comp: Int32Array;
  private broken: Uint8Array;
  private soot: Uint8Array;
  private damaged = false;
  private topoDirty = true;
  private sootDirty = false;
  private restFrame = new Float64Array(12);
  private rots = new Map<number, THREE.Quaternion>();
  private frameLines: THREE.LineSegments;
  private debugLines: THREE.LineSegments | null = null;
  private debugPoints: THREE.Points | null = null;
  private flames: THREE.Mesh[] = [];
  private discs: THREE.Mesh[] = [];
  private normalMat = new THREE.MeshNormalMaterial({ side: THREE.DoubleSide });
  mode: ViewMode = 'normal';
  last: BodySnapshot | null = null;
  triangles = 0;
  private panelTimer = 0;

  constructor(id: string, lod = 0, materialSet = 'game') {
    this.lod = lod;
    this.sp = specById(id);
    const e = getModel(id, lod);
    this.st = e.st;
    this.mats = materialsFor(this.sp, materialSet);
    this.comp = new Int32Array(this.st.n);
    this.broken = new Uint8Array(this.st.ba.length);
    this.soot = new Uint8Array(this.st.n);
    bodyFrame(this.st.ref, this.st.pos, null, 0, this.restFrame);
    e.model.parts.forEach((def, i) => {
      const geo = def.geo.clone();
      const n = geo.getAttribute('position').count;
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
      const mesh = new THREE.Mesh(geo, this.mats[def.mat]);
      mesh.castShadow = def.mat !== 'glass' && def.mat !== 'interior' && def.mat !== 'seat';
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.triangles += geo.index!.count / 3;
      this.meshes.push({ def, mesh, rest: (def.geo.getAttribute('position').array as Float32Array), restN: def.geo.getAttribute('normal').array as Float32Array, index: def.geo.index!.array, bindIndex: i, m: new THREE.Matrix4() });
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.92 });
    e.model.gear.forEach((g) => {
      const root = new THREE.Group(), lower = new THREE.Group();
      const up = new THREE.Mesh(g.upper, this.mats.metal);
      const lo = new THREE.Mesh(g.lower, this.mats.metal);
      const ti = new THREE.Mesh(g.tires, tireMat);
      const door = new THREE.Mesh(g.door, this.mats.accent);
      if (!up.geometry.getAttribute('color'))
        for (const geo of [g.upper, g.lower, g.door]) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count * 3).fill(1), 3));
      for (const m of [up, lo, ti, door]) m.castShadow = true;
      lower.add(lo, ti);
      root.add(up, lower, door);
      root.matrixAutoUpdate = false;
      this.group.add(root);
      this.gearObjs.push({ root, lower, door });
    });
    // внутренний каркас, видимый в разломах
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.st.ba.length * 6), 3));
    lg.setDrawRange(0, 0);
    this.frameLines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#6d705a' }));
    this.frameLines.frustumCulled = false;
    this.group.add(this.frameLines);

    if (lod === 0) {
      this.sp.engines.forEach((en) => {
        if (en.type === 'mil') {
          const geo = new THREE.ConeGeometry(en.r * 0.62, 4.5, 20, 8, true);
          geo.rotateZ(Math.PI / 2);
          geo.translate(-2.25, 0, 0);
          const mat = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
            uniforms: { t: { value: 0 }, k: { value: 0 } },
            vertexShader: `varying vec3 vP; uniform float t;
              #include <common>
              #include <logdepthbuf_pars_vertex>
              void main(){ vP=position; vec3 p=position; p.yz*=1.0+0.07*sin(p.x*9.0-t*60.0); gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
              #include <logdepthbuf_vertex>
              }`,
            fragmentShader: `varying vec3 vP; uniform float k; uniform float t;
              #include <logdepthbuf_pars_fragment>
              void main(){
              #include <logdepthbuf_fragment>
              float u=clamp(-vP.x/4.5,0.0,1.0); float d=0.7+0.3*sin(vP.x*7.0+t*40.0);
              vec3 c=mix(vec3(0.7,0.8,1.0),vec3(1.0,0.35,0.05),smoothstep(0.0,0.6,u));
              gl_FragColor=vec4(c*3.0, (1.0-u)*d*k*0.6); }`,
          });
          const f = new THREE.Mesh(geo, mat);
          f.userData.rest = new THREE.Vector3(en.x - en.len * 0.45 - 0.4, en.y, en.z);
          f.matrixAutoUpdate = false;
          f.visible = false;
          this.flames.push(f);
          this.group.add(f);
        } else if (en.type === 'prop') {
          const geo = new THREE.CircleGeometry(0.96, 40);
          geo.rotateY(Math.PI / 2);
          const d = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#222', transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
          d.userData.rest = new THREE.Vector3(this.sp.length / 2 + 0.08, -0.04, 0);
          d.matrixAutoUpdate = false;
          d.visible = false;
          this.discs.push(d);
          this.group.add(d);
        }
      });
    }
    // начальная поза — покой
    for (let i = 0; i < this.st.n; i++) this.comp[i] = 0;
  }

  /** Заменяет внешний вид моделью из GLB: она деформируется вместе с узлами. */
  useCustomModel(scene: THREE.Object3D) {
    const box = new THREE.Box3().setFromObject(scene);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    // по стандарту glTF «перед» модели смотрит по +Z
    const k = this.sp.length / Math.max(size.z, 1e-3);
    const norm = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
    norm.premultiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
    for (const r of this.meshes) r.mesh.visible = false;
    scene.updateMatrixWorld(true);
    const groups = Array.from({ length: this.st.groups }, (_, i) => i);
    scene.traverse((o) => {
      const src = o as THREE.Mesh;
      if (!src.isMesh) return;
      const geo = src.geometry.clone().applyMatrix4(src.matrixWorld).applyMatrix4(norm);
      if (!geo.index) geo.setIndex([...Array(geo.getAttribute('position').count).keys()]);
      if (!geo.getAttribute('normal')) geo.computeVertexNormals();
      const mat = (Array.isArray(src.material) ? src.material[0] : src.material).clone() as THREE.Material & { vertexColors: boolean };
      mat.vertexColors = false;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      const def: PartDef = { mat: 'fuselage', geo, groups };
      this.meshes.push({ def, mesh, rest: Float32Array.from(geo.getAttribute('position').array), restN: geo.getAttribute('normal').array as Float32Array, index: Array.from(geo.index!.array), bindIndex: -1, m: new THREE.Matrix4() });
      this.customBinds.set(this.meshes.length - 1, bindPart(def, this.st));
    });
  }
  private customBinds = new Map<number, Bind>();

  private bind(i: number): Bind {
    const custom = this.customBinds.get(i);
    if (custom) return custom;
    const e = getModel(this.sp.id, this.lod);
    return (e.binds[i] ??= bindPart(e.model.parts[i], e.st));
  }

  setMode(mode: ViewMode) {
    this.mode = mode;
    for (const r of this.meshes) {
      if (r.bindIndex < 0) continue;
      const base = this.mats[r.def.mat];
      if (mode === 'normals') r.mesh.material = this.normalMat;
      else if (mode === 'wire') {
        r.mesh.material = new THREE.MeshBasicMaterial({ color: '#7fd4ff', wireframe: true });
      } else if (mode === 'nodes' || mode === 'stress') {
        r.mesh.material = new THREE.MeshBasicMaterial({ color: '#8899aa', transparent: true, opacity: 0.08, depthWrite: false });
      } else r.mesh.material = base;
    }
    const show = mode === 'nodes' || mode === 'stress';
    if (show && !this.debugLines) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.st.ba.length * 6), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.st.ba.length * 6), 3));
      this.debugLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.8 }));
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.st.n * 3), 3));
      this.debugPoints = new THREE.Points(pg, new THREE.PointsMaterial({ color: '#ffd24a', size: 2.5, sizeAttenuation: false, depthTest: false, transparent: true }));
      this.debugLines.frustumCulled = this.debugPoints.frustumCulled = false;
      this.debugLines.renderOrder = this.debugPoints.renderOrder = 10;
      this.group.add(this.debugLines, this.debugPoints);
    }
    if (this.debugLines) { this.debugLines.visible = show; this.debugPoints!.visible = show; }
  }

  /** Снимок покоя (для стоящих/демонстрационных моделей). */
  restSnapshot(): BodySnapshot {
    const f = this.restFrame;
    const pos = new Float32Array(this.st.n * 3);
    for (let i = 0; i < this.st.n; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = this.st.pos[i * 3 + k] - f[k];
    return {
      id: 0, ref: [f[0], f[1], f[2]], pos, frame: [0, 0, 0, ...f.slice(3)], damaged: false, gearComp: this.st.gear.map((g) => g.comp0), gearOk: this.st.gear.map(() => true),
      surf: { elevator: 0, aileron: 0, rudder: 0, flap: 0, spoiler: 0, gear: 1, steer: 0 }, spin: this.sp.engines.map(() => 0), tel: null as never,
    };
  }

  update(s: BodySnapshot, dt: number, origin: THREE.Vector3, time: number, cockpit = false) {
    this.last = s;
    if (s.broken) { this.broken.set(s.broken); this.topoDirty = true; }
    if (s.comp) this.comp.set(s.comp);
    if (s.soot) { this.soot.set(s.soot); this.sootDirty = true; }
    const was = this.damaged;
    this.damaged = s.damaged;
    this.group.position.set(s.ref[0] - origin.x, s.ref[1] - origin.y, s.ref[2] - origin.z);
    const F = s.frame, R = this.restFrame;
    // поворот тела и жёсткое преобразование покой → сейчас
    const now = tmpM.makeBasis(new THREE.Vector3(F[3], F[4], F[5]), new THREE.Vector3(F[6], F[7], F[8]), new THREE.Vector3(F[9], F[10], F[11]));
    const rest = new THREE.Matrix4().makeBasis(new THREE.Vector3(R[3], R[4], R[5]), new THREE.Vector3(R[6], R[7], R[8]), new THREE.Vector3(R[9], R[10], R[11]));
    const rot = now.clone().multiply(rest.transpose());
    const rigid = rot.clone().multiply(new THREE.Matrix4().makeTranslation(-R[0], -R[1], -R[2]));

    // анимации органов управления
    for (const r of this.meshes) {
      const a = r.def.anim;
      if (!a) { r.m.identity(); continue; }
      let ang = 0;
      if (a.kind === 'aileron') ang = -s.surf.aileron * 0.35 * a.side * a.side * a.side;
      else if (a.kind === 'flap') ang = s.surf.flap * 0.6 * a.side * a.side * a.side;
      else if (a.kind === 'elevator') ang = -s.surf.elevator * 0.35;
      else if (a.kind === 'rudder') ang = s.surf.rudder * 0.4;
      else if (a.kind === 'spoiler') ang = -s.surf.spoiler * 0.9;
      else ang = s.spin[a.engine!] ?? 0;
      // ось шарнира направлена «вправо», знак для элеронов — по стороне
      if (a.kind === 'aileron') ang = s.surf.aileron * 0.35 * (a.side < 0 ? 1 : -1);
      if (a.kind === 'flap') ang = -s.surf.flap * 0.6;
      tmpQ.setFromAxisAngle(a.axis, ang);
      r.m.makeTranslation(a.pivot.x, a.pivot.y, a.pivot.z)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(tmpQ))
        .multiply(new THREE.Matrix4().makeTranslation(-a.pivot.x, -a.pivot.y, -a.pivot.z));
    }

    const showNodes = this.mode === 'nodes' || this.mode === 'stress';
    if (!this.damaged) {
      if (was) this.restore();
      for (const r of this.meshes) {
        r.mesh.matrix.multiplyMatrices(rigid, r.m);
        r.mesh.matrixWorldNeedsUpdate = true;
      }
      this.frameLines.visible = false;
    } else {
      this.skin(s, rot);
    }
    if (this.sootDirty) this.applySoot();

    // шасси
    this.st.gear.forEach((g, i) => {
      const o = this.gearObjs[i];
      o.root.visible = s.gearOk[i] && s.surf.gear > 0.03;
      if (!o.root.visible) return;
      let ax = 0, ay = 0, az = 0, rx = 0, ry = 0, rz = 0;
      for (const n of g.attach) {
        ax += s.pos[n * 3]; ay += s.pos[n * 3 + 1]; az += s.pos[n * 3 + 2];
        rx += this.st.pos[n * 3]; ry += this.st.pos[n * 3 + 1]; rz += this.st.pos[n * 3 + 2];
      }
      const c = g.attach.length;
      const off = new THREE.Vector3(g.top[0] - rx / c, g.top[1] - ry / c, g.top[2] - rz / c).applyMatrix4(rot);
      o.root.matrix.copy(rot);
      o.root.matrix.setPosition(ax / c + off.x, ay / c + off.y, az / c + off.z);
      // уборка: носовая вперёд, основные к оси
      const fold = (1 - s.surf.gear) * 1.57;
      if (fold > 0.001) {
        const m = i === 0 ? tmpM.makeRotationZ(fold) : tmpM.makeRotationX((g.top[2] < 0 ? -1 : 1) * fold);
        o.root.matrix.multiply(m);
      }
      o.root.matrixWorldNeedsUpdate = true;
      o.lower.position.y = Math.min(g.len * 0.35, s.gearComp[i]);
      o.lower.rotation.y = g.steer ? -s.surf.steer : 0;
      o.door.position.z = g.top[2] > 0 ? 0 : -2 * Math.max(0.035, g.wr * 0.22) * 2.6;
    });

    // пламя и диски винтов
    const attach = (o: THREE.Object3D) => {
      const p = (o.userData.rest as THREE.Vector3).clone().applyMatrix4(rigid);
      o.matrix.copy(rot).setPosition(p);
      o.matrixWorldNeedsUpdate = true;
    };
    this.flames.forEach((f, i) => {
      const k = s.tel ? Math.max(0, (s.tel.throttle - 0.92) / 0.08) * (s.tel.engines[i] < 2 ? 1 : 0) : 0;
      f.visible = k > 0.05 && !this.damaged;
      if (f.visible) {
        attach(f);
        const u = (f.material as THREE.ShaderMaterial).uniforms;
        u.t.value = time;
        u.k.value = k;
      }
    });
    this.discs.forEach((d) => {
      d.visible = !!s.tel && s.tel.rpm > 0.45 && !this.damaged;
      if (d.visible) attach(d);
    });

    this.panelTimer -= dt;
    if (cockpit && s.tel && this.panelTimer <= 0) {
      this.panelTimer = 0.1;
      const t = s.tel;
      drawPanel(this.mats.panelCanvas, t.ias, t.alt, t.vs, t.pitch, t.roll, t.heading, t.rpm, t.fuel / t.fuelCap);
    }

    if (showNodes && this.debugLines) this.updateDebug(s);
  }

  private restore() {
    for (const r of this.meshes) {
      const g = r.mesh.geometry;
      (g.getAttribute('position').array as Float32Array).set(r.rest);
      (g.getAttribute('normal').array as Float32Array).set(r.restN);
      (g.index!.array as Uint32Array).set(r.index);
      g.getAttribute('position').needsUpdate = g.getAttribute('normal').needsUpdate = g.index!.needsUpdate = true;
    }
    this.broken.fill(0);
    this.comp.fill(0);
    this.soot.fill(0);
    this.sootDirty = true;
    this.rots.clear();
  }

  private componentRotations(s: BodySnapshot, rot: THREE.Matrix4) {
    // наилучший поворот каждого крупного куска (полярное разложение)
    const comps = new Map<number, number[]>();
    for (let i = 0; i < this.st.n; i++) {
      let l = comps.get(this.comp[i]);
      if (!l) comps.set(this.comp[i], (l = []));
      l.push(i);
    }
    const base = new THREE.Quaternion().setFromRotationMatrix(rot);
    const out = new Map<number, THREE.Quaternion>();
    const P = this.st.pos;
    for (const [c, l] of comps) {
      let q = this.rots.get(c)?.clone() ?? base.clone();
      if (l.length >= 4) {
        let cx = 0, cy = 0, cz = 0, rx = 0, ry = 0, rz = 0;
        for (const i of l) { cx += s.pos[i * 3]; cy += s.pos[i * 3 + 1]; cz += s.pos[i * 3 + 2]; rx += P[i * 3]; ry += P[i * 3 + 1]; rz += P[i * 3 + 2]; }
        const n = l.length;
        cx /= n; cy /= n; cz /= n; rx /= n; ry /= n; rz /= n;
        const A = [0, 0, 0, 0, 0, 0, 0, 0, 0];
        for (const i of l) {
          const a = s.pos[i * 3] - cx, b = s.pos[i * 3 + 1] - cy, d = s.pos[i * 3 + 2] - cz;
          const x = P[i * 3] - rx, y = P[i * 3 + 1] - ry, z = P[i * 3 + 2] - rz;
          A[0] += a * x; A[1] += b * x; A[2] += d * x;
          A[3] += a * y; A[4] += b * y; A[5] += d * y;
          A[6] += a * z; A[7] += b * z; A[8] += d * z;
        }
        const m = new THREE.Matrix4();
        const om = new THREE.Vector3(), tmp = new THREE.Quaternion();
        for (let it = 0; it < 6; it++) {
          const e = m.makeRotationFromQuaternion(q).elements;
          let ox = 0, oy = 0, oz = 0, den = 0;
          for (let k = 0; k < 3; k++) {
            const rx0 = e[k * 4], ry0 = e[k * 4 + 1], rz0 = e[k * 4 + 2];
            const ax = A[k * 3], ay = A[k * 3 + 1], az = A[k * 3 + 2];
            ox += ry0 * az - rz0 * ay; oy += rz0 * ax - rx0 * az; oz += rx0 * ay - ry0 * ax;
            den += rx0 * ax + ry0 * ay + rz0 * az;
          }
          om.set(ox, oy, oz).multiplyScalar(1 / (Math.abs(den) + 1e-9));
          const w = om.length();
          if (w < 1e-4) break;
          q = tmp.setFromAxisAngle(om.divideScalar(w), w).multiply(q).normalize().clone();
        }
      }
      out.set(c, q);
    }
    this.rots = out;
    return out;
  }

  private skin(s: BodySnapshot, rot: THREE.Matrix4) {
    const rots = this.componentRotations(s, rot);
    const mats = new Map<number, number[]>();
    for (const [c, q] of rots) mats.set(c, new THREE.Matrix4().makeRotationFromQuaternion(q).elements as unknown as number[]);
    const P = this.st.pos, Q = s.pos, comp = this.comp;
    const topo = this.topoDirty;
    this.meshes.forEach((r, mi) => {
      if (!r.mesh.visible) return;
      const b = this.bind(mi);
      const g = r.mesh.geometry;
      const out = g.getAttribute('position').array as Float32Array;
      const nOut = g.getAttribute('normal').array as Float32Array;
      const n = out.length / 3;
      const vc = new Int32Array(n);
      const am = r.m.elements;
      const anim = !!r.def.anim;
      for (let v = 0; v < n; v++) {
        let x = r.rest[v * 3], y = r.rest[v * 3 + 1], z = r.rest[v * 3 + 2];
        let nx = r.restN[v * 3], ny = r.restN[v * 3 + 1], nz = r.restN[v * 3 + 2];
        if (anim) {
          const px = x, py = y, pz = z, qx = nx, qy = ny, qz = nz;
          x = am[0] * px + am[4] * py + am[8] * pz + am[12]; y = am[1] * px + am[5] * py + am[9] * pz + am[13]; z = am[2] * px + am[6] * py + am[10] * pz + am[14];
          nx = am[0] * qx + am[4] * qy + am[8] * qz; ny = am[1] * qx + am[5] * qy + am[9] * qz; nz = am[2] * qx + am[6] * qy + am[10] * qz;
        }
        const main = comp[b.idx[v * 4]];
        vc[v] = main;
        const R = mats.get(main)!;
        let ox = 0, oy = 0, oz = 0, ws = 0;
        for (let k = 0; k < 4; k++) {
          const i = b.idx[v * 4 + k];
          if (comp[i] !== main) continue;
          const w = b.w[v * 4 + k];
          const dx = x - P[i * 3], dy = y - P[i * 3 + 1], dz = z - P[i * 3 + 2];
          ox += w * (Q[i * 3] + R[0] * dx + R[4] * dy + R[8] * dz);
          oy += w * (Q[i * 3 + 1] + R[1] * dx + R[5] * dy + R[9] * dz);
          oz += w * (Q[i * 3 + 2] + R[2] * dx + R[6] * dy + R[10] * dz);
          ws += w;
        }
        out[v * 3] = ox / ws; out[v * 3 + 1] = oy / ws; out[v * 3 + 2] = oz / ws;
        nOut[v * 3] = R[0] * nx + R[4] * ny + R[8] * nz;
        nOut[v * 3 + 1] = R[1] * nx + R[5] * ny + R[9] * nz;
        nOut[v * 3 + 2] = R[2] * nx + R[6] * ny + R[10] * nz;
      }
      // рваные края: треугольники через разрыв или чрезмерно растянутые убираются
      const idx = g.index!.array as Uint32Array;
      const src = r.index;
      const rp = r.rest;
      const stretched = (a: number, c: number) => {
        const dr = (rp[a * 3] - rp[c * 3]) ** 2 + (rp[a * 3 + 1] - rp[c * 3 + 1]) ** 2 + (rp[a * 3 + 2] - rp[c * 3 + 2]) ** 2;
        const dn = (out[a * 3] - out[c * 3]) ** 2 + (out[a * 3 + 1] - out[c * 3 + 1]) ** 2 + (out[a * 3 + 2] - out[c * 3 + 2]) ** 2;
        return dn > dr * 3 + 0.12;
      };
      for (let t = 0; t < src.length; t += 3) {
        const a = src[t], c = src[t + 1], d = src[t + 2];
        const torn = vc[a] !== vc[c] || vc[a] !== vc[d] || stretched(a, c) || stretched(c, d) || stretched(d, a);
        idx[t] = a;
        idx[t + 1] = torn ? a : c;
        idx[t + 2] = torn ? a : d;
      }
      g.index!.needsUpdate = true;
      g.getAttribute('position').needsUpdate = true;
      g.getAttribute('normal').needsUpdate = true;
      r.mesh.matrix.identity();
      r.mesh.matrixWorldNeedsUpdate = true;
    });
    // каркас у разрывов
    const lines = this.frameLines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = lines.array as Float32Array;
    const hurt = new Uint8Array(this.st.n);
    const { ba, bb } = this.st;
    for (let i = 0; i < ba.length; i++) if (this.broken[i]) { hurt[ba[i]] = 1; hurt[bb[i]] = 1; }
    let k = 0;
    for (let i = 0; i < ba.length; i++) {
      const a = ba[i], c = bb[i];
      if (!hurt[a] && !hurt[c]) continue;
      if (this.st.role[i] === 2) continue;
      const broke = this.broken[i];
      if (broke && i % 3) continue;
      for (let e = 0; e < 2; e++) {
        const from = e ? c : a, to = e ? a : c;
        const t = broke ? 0.18 : e ? 0 : 1;
        if (!broke && e === 1) { arr.set([Q[c * 3], Q[c * 3 + 1], Q[c * 3 + 2]], k); k += 3; continue; }
        if (!broke) { arr.set([Q[a * 3], Q[a * 3 + 1], Q[a * 3 + 2]], k); k += 3; continue; }
        // обломанный стержень
        const R = mats.get(comp[from])!;
        const dx = (P[to * 3] - P[from * 3]) * t, dy = (P[to * 3 + 1] - P[from * 3 + 1]) * t, dz = (P[to * 3 + 2] - P[from * 3 + 2]) * t;
        arr[k++] = Q[from * 3]; arr[k++] = Q[from * 3 + 1]; arr[k++] = Q[from * 3 + 2];
        arr[k++] = Q[from * 3] + R[0] * dx + R[4] * dy + R[8] * dz;
        arr[k++] = Q[from * 3 + 1] + R[1] * dx + R[5] * dy + R[9] * dz;
        arr[k++] = Q[from * 3 + 2] + R[2] * dx + R[6] * dy + R[10] * dz;
        if (k >= arr.length - 12) break;
      }
      if (k >= arr.length - 12) break;
    }
    this.frameLines.geometry.setDrawRange(0, k / 3);
    lines.needsUpdate = true;
    this.frameLines.visible = k > 0;
    this.topoDirty = topo && false;
  }

  private applySoot() {
    this.sootDirty = false;
    this.meshes.forEach((r, mi) => {
      if (r.bindIndex < 0) return;
      const col = r.mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
      let any = false;
      for (let i = 0; i < this.st.n; i++) if (this.soot[i]) { any = true; break; }
      const arr = col.array as Float32Array;
      if (!any) arr.fill(1);
      else {
        const b = this.bind(mi);
        for (let v = 0; v < col.count; v++) {
          let s = 0;
          for (let k = 0; k < 4; k++) s += this.soot[b.idx[v * 4 + k]] * b.w[v * 4 + k];
          const n = ((v * 7919) % 101) / 101;
          const c = 1 - Math.min(0.94, (s / 255) * (0.8 + n * 0.45));
          arr[v * 3] = c; arr[v * 3 + 1] = c * 0.97; arr[v * 3 + 2] = c * 0.94;
        }
      }
      col.needsUpdate = true;
    });
  }

  private updateDebug(s: BodySnapshot) {
    const pos = this.debugLines!.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.debugLines!.geometry.getAttribute('color') as THREE.BufferAttribute;
    const { ba, bb, role } = this.st;
    const pa = pos.array as Float32Array, ca = col.array as Float32Array;
    for (let i = 0; i < ba.length; i++) {
      const a = ba[i] * 3, b = bb[i] * 3;
      const vis = this.broken[i] ? 0 : 1;
      pa.set([s.pos[a], s.pos[a + 1], s.pos[a + 2]], i * 6);
      pa.set([s.pos[vis ? b : a], s.pos[(vis ? b : a) + 1], s.pos[(vis ? b : a) + 2]], i * 6 + 3);
      let r: number, g: number, bl: number;
      if (this.mode === 'stress') {
        const k = (s.stress?.[i] ?? 0) / 255;
        r = Math.min(1, k * 2.5); g = Math.min(1, 1.6 - k * 1.6) * 0.8; bl = Math.max(0, 0.6 - k * 2);
      } else {
        const palette = [[0.3, 0.8, 1], [1, 0.6, 0.15], [0.35, 0.4, 0.55], [1, 0.3, 0.3], [0.5, 1, 0.5], [0.6, 0.6, 0.6], [1, 0.2, 0.8], [0.8, 0.8, 0.2], [1, 0.9, 0.2], [0.9, 0.9, 0.9], [0.4, 0.6, 0.4]];
        [r, g, bl] = palette[role[i]];
      }
      ca.set([r, g, bl, r, g, bl], i * 6);
    }
    pos.needsUpdate = col.needsUpdate = true;
    const pp = this.debugPoints!.geometry.getAttribute('position') as THREE.BufferAttribute;
    (pp.array as Float32Array).set(s.pos);
    pp.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && this.meshes.some((r) => r.mesh === m)) m.geometry.dispose(); });
    for (const o of [this.frameLines, this.debugLines, this.debugPoints, ...this.flames, ...this.discs]) {
      if (!o) continue;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  }
}

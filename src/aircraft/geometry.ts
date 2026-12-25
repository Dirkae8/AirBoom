// Процедурные модели самолётов: сечения фюзеляжа, профили крыла, гондолы, шасси, интерьер.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cockpitEye, fuselageSection, planform, type Spec, type SurfaceSpec } from './specs';
import { G, type Structure } from './structure';

export type MatKey = 'fuselage' | 'wing' | 'accent' | 'metal' | 'dark' | 'glass' | 'interior' | 'seat' | 'panel' | 'lightR' | 'lightG' | 'lightW' | 'nozzle';

export interface Anim {
  kind: 'aileron' | 'flap' | 'elevator' | 'rudder' | 'spoiler' | 'spin';
  side: number;
  pivot: THREE.Vector3;
  axis: THREE.Vector3;
  engine?: number;
}

export interface PartDef {
  mat: MatKey;
  geo: THREE.BufferGeometry;
  groups: number[];
  anim?: Anim;
}

export interface GearModel { upper: THREE.BufferGeometry; lower: THREE.BufferGeometry; tires: THREE.BufferGeometry; door: THREE.BufferGeometry }

export interface AircraftModel { parts: PartDef[]; gear: GearModel[] }

const V3 = THREE.Vector3;
type Ring = THREE.Vector3[];

const LOD = [
  { fl: 180, fr: 112, span: 20, air: 36, rev: 64, blades: 24, seats: true },
  { fl: 70, fr: 40, span: 6, air: 14, rev: 24, blades: 12, seats: false },
  { fl: 34, fr: 20, span: 2, air: 8, rev: 12, blades: 0, seats: false },
  { fl: 14, fr: 10, span: 1, air: 4, rev: 8, blades: 0, seats: false },
];

function makeGeo(pos: number[], uv: number[], idx: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Гарантирует нормали наружу для замкнутой поверхности. */
function orient(pos: number[], idx: number[]) {
  let cx = 0, cy = 0, cz = 0;
  const n = pos.length / 3;
  for (let i = 0; i < n; i++) { cx += pos[i * 3]; cy += pos[i * 3 + 1]; cz += pos[i * 3 + 2]; }
  cx /= n; cy /= n; cz /= n;
  let vol = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ax = pos[a] - cx, ay = pos[a + 1] - cy, az = pos[a + 2] - cz;
    const bx = pos[b] - cx, by = pos[b + 1] - cy, bz = pos[b + 2] - cz;
    const dx = pos[c] - cx, dy = pos[c + 1] - cy, dz = pos[c + 2] - cz;
    vol += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
  }
  if (vol < 0) for (let t = 0; t < idx.length; t += 3) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
}

/** Оболочка по замкнутым сечениям с крышками на торцах. */
function loft(rings: Ring[], uvU?: number[], caps = true) {
  const m = rings[0].length;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  rings.forEach((r, i) => {
    for (let k = 0; k <= m; k++) {
      const p = r[k % m];
      pos.push(p.x, p.y, p.z);
      uv.push(uvU ? uvU[i] : i / (rings.length - 1), k / m);
    }
  });
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < m; k++) {
      const a = i * (m + 1) + k, b = a + m + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  if (caps)
    for (const [ri, rev] of [[0, false], [rings.length - 1, true]] as const) {
      const r = rings[ri];
      const c = r.reduce((s, p) => s.add(p), new V3()).divideScalar(m);
      const base = pos.length / 3;
      pos.push(c.x, c.y, c.z);
      uv.push(uvU ? uvU[ri] : ri ? 1 : 0, 0.5);
      for (const p of r) { pos.push(p.x, p.y, p.z); uv.push(uvU ? uvU[ri] : ri ? 1 : 0, 0.5); }
      for (let k = 0; k < m; k++) {
        const a = base + 1 + k, b = base + 1 + ((k + 1) % m);
        if (rev) idx.push(base, b, a); else idx.push(base, a, b);
      }
    }
  orient(pos, idx);
  return makeGeo(pos, uv, idx);
}

/** Тело вращения вокруг оси X по профилю [x, r]. */
function revolve(profile: [number, number][], seg: number, cy = 0, cz = 0) {
  const rings: Ring[] = profile.map(([x, r]) => {
    const ring: Ring = [];
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      ring.push(new V3(x, cy + Math.cos(a) * Math.max(r, 0.002), cz + Math.sin(a) * Math.max(r, 0.002)));
    }
    return ring;
  });
  return loft(rings, undefined, false);
}

function naca(x: number, t: number) {
  return 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4) + 0.0015;
}

/** Контур профиля на участке хорды [a, b]: [доля хорды, высота/хорда]. */
function airfoil(a: number, b: number, t: number, n: number, camber: number) {
  const pts: [number, number][] = [];
  const xs: number[] = [];
  for (let i = 0; i <= n; i++) {
    const s = 0.5 - 0.5 * Math.cos((i / n) * Math.PI);
    xs.push(a + (b - a) * s);
  }
  for (let i = n; i >= 0; i--) pts.push([xs[i], camber * 4 * xs[i] * (1 - xs[i]) + naca(xs[i], t)]);
  for (let i = a === 0 ? 1 : 0; i <= n; i++) pts.push([xs[i], camber * 4 * xs[i] * (1 - xs[i]) - naca(xs[i], t)]);
  return pts;
}

interface Station { xLE: number; y: number; z: number; chord: number; twist: number }

/** Кусок несущей поверхности между долями размаха e0..e1 и хорды a..b. */
function surfacePiece(stationAt: (e: number) => Station, e0: number, e1: number, a: number, b: number, thick: number, nSpan: number, nAir: number, camber: number, vertical: boolean) {
  const prof = airfoil(a, b, thick, nAir, camber);
  const rings: Ring[] = [];
  const us: number[] = [];
  for (let i = 0; i <= nSpan; i++) {
    const e = e0 + ((e1 - e0) * i) / nSpan;
    const s = stationAt(e);
    const c = Math.cos(s.twist), sn = Math.sin(s.twist);
    rings.push(prof.map(([x, h]) => {
      const dx = (x - 0.25) * s.chord, dh = h * s.chord;
      const rx = dx * c - dh * sn, rh = dh * c + dx * sn;
      const px = s.xLE - 0.25 * s.chord - rx;
      return vertical ? new V3(px, s.y, s.z + rh) : new V3(px, s.y + rh, s.z);
    }));
    us.push(e);
  }
  const g = loft(rings, us);
  // uv: (размах, хорда)
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const s = stationAt(uv.getX(i));
    uv.setY(i, Math.min(1, Math.max(0, (s.xLE - p.getX(i)) / s.chord)));
  }
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
}

function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8) {
  const d = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), d.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/** Плавный эллипсоид-обтекатель. */
function blob(cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, seg: number) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg >> 1));
  g.scale(rx, ry, rz);
  g.translate(cx, cy, cz);
  return g;
}

export function buildModel(sp: Spec, st: Structure, lod: number): AircraftModel {
  // у малых самолётов бюджет треугольников меньше, чем у лайнеров
  const L = lod === 0 && sp.length < 25 ? { ...LOD[0], fl: 130, fr: 88, span: 14, air: 28, rev: 48 } : LOD[lod];
  const parts: PartDef[] = [];
  const add = (mat: MatKey, geo: THREE.BufferGeometry, groups: number[], anim?: Anim) => parts.push({ mat, geo, groups, anim });
  const fighter = sp.id === 'falcon';
  const prop = sp.id === 'sparrow';

  // ---------- фюзеляж ----------
  {
    const nl = L.fl, nr = L.fr;
    const pos: number[] = [], uv: number[] = [];
    const ts: number[] = [];
    for (let i = 0; i <= nl; i++) {
      // гуще у носа и хвоста
      const s = i / nl;
      ts.push(s * 0.6 + 0.4 * (0.5 - 0.5 * Math.cos(s * Math.PI)));
    }
    for (let i = 0; i <= nl; i++) {
      const s = fuselageSection(sp, ts[i]);
      for (let k = 0; k <= nr; k++) {
        const a = (k / nr) * Math.PI * 2;
        let c = Math.cos(a), sn = Math.sin(a);
        if (fighter) { c = Math.sign(c) * Math.abs(c) ** 0.85; sn = Math.sign(sn) * Math.abs(sn) ** 0.85; }
        pos.push(s.x, s.y + c * s.ry, sn * s.rz);
        uv.push(ts[i], k / nr);
      }
    }
    const paint: number[] = [], glass: number[] = [];
    for (let i = 0; i < nl; i++)
      for (let k = 0; k < nr; k++) {
        const a = i * (nr + 1) + k, b = a + nr + 1;
        const t = (ts[i] + ts[i + 1]) / 2;
        let th = ((k + 0.5) / nr) * 360;
        if (th > 180) th = 360 - th;
        let isGlass = false;
        if (prop) isGlass = (t > 0.23 && t < 0.31 && th < 75) || (t >= 0.31 && t < 0.5 && th > 35 && th < 82 && Math.abs(t - 0.4) > 0.008);
        else if (!fighter) isGlass = t > sp.nose * 0.34 && t < sp.nose * 0.82 && th > 3 && th < 80 && Math.abs(th - 30) > 2.5 && Math.abs(th - 56) > 2.5;
        (isGlass ? glass : paint).push(a, b, a + 1, a + 1, b, b + 1);
      }
    const full = makeGeo(pos, uv, [...paint, ...glass]);
    // сшиваем нормали по шву
    const nrm = full.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i <= nl; i++) {
      const a = i * (nr + 1), b = a + nr;
      const n = new V3(nrm.getX(a) + nrm.getX(b), nrm.getY(a) + nrm.getY(b), nrm.getZ(a) + nrm.getZ(b)).normalize();
      nrm.setXYZ(a, n.x, n.y, n.z);
      nrm.setXYZ(b, n.x, n.y, n.z);
    }
    const subset = (idx: number[]) => {
      const map = new Map<number, number>();
      const p: number[] = [], u: number[] = [], nn: number[] = [];
      const out = idx.map((i) => {
        let j = map.get(i);
        if (j === undefined) {
          j = map.size;
          map.set(i, j);
          p.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
          u.push(uv[i * 2], uv[i * 2 + 1]);
          nn.push(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
        }
        return j;
      });
      const g = makeGeo(p, u, out);
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3));
      return g;
    };
    add('fuselage', subset(paint), [G.FUS]);
    if (glass.length) add('glass', subset(glass), [G.FUS]);
  }

  // ---------- крыло ----------
  const W = sp.wing;
  for (const side of [-1, 1]) {
    const grp = [side < 0 ? G.WING_L : G.WING_R];
    const station = (e: number): Station => {
      const p = planform(W, e);
      // корень заходит внутрь фюзеляжа
      const inner = e < 0.001 ? 0.35 : 1;
      return { xLE: p.xLE, y: p.y, z: side * p.z * inner, chord: p.chord, twist: -e * 0.05 + (W.incidence * Math.PI) / 360 };
    };
    const cuts: [number, number, 'flap' | 'aileron' | null][] = [[0, 0.1, null], [0.1, 0.56, 'flap'], [0.56, 0.63, null], [0.63, 0.94, 'aileron'], [0.94, 1, null]];
    for (const [e0, e1, ctl] of cuts) {
      const ns = Math.max(1, Math.round(L.span * (e1 - e0) * 3));
      const cut = ctl ? 0.73 : 1;
      add('wing', surfacePiece(station, e0, e1, 0, cut, W.thick, ns, L.air, 0.015, false), grp);
      if (ctl && lod < 3) {
        const g = surfacePiece(station, e0 + 0.004, e1 - 0.004, cut + 0.006, 1, W.thick, ns, Math.max(3, L.air >> 1), 0.015, false);
        const h0 = station(e0), h1 = station(e1);
        const p0 = new V3(h0.xLE - cut * h0.chord, h0.y, h0.z), p1 = new V3(h1.xLE - cut * h1.chord, h1.y, h1.z);
        const axis = p1.clone().sub(p0).normalize();
        if (side < 0) axis.negate();
        add('wing', g, grp, { kind: ctl, side, pivot: p0, axis });
      }
    }
    if (lod < 2) {
      // спойлеры
      const pts = [0.2, 0.36, 0.52];
      for (let i = 0; i < 2; i++) {
        const spoiler = surfacePiece((e) => { const s = station(e); return { ...s, y: s.y + s.chord * W.thick * 0.44 }; }, pts[i] + 0.008, pts[i + 1] - 0.008, 0.58, 0.71, 0.012, 3, 4, 0, false);
        const h0 = station(pts[i]), h1 = station(pts[i + 1]);
        const p0 = new V3(h0.xLE - 0.58 * h0.chord, h0.y + h0.chord * W.thick * 0.44, h0.z);
        const axis = new V3(h1.xLE - 0.58 * h1.chord, h1.y + h1.chord * W.thick * 0.44, h1.z).sub(p0).normalize();
        if (side < 0) axis.negate();
        add('metal', spoiler, grp, { kind: 'spoiler', side, pivot: p0, axis });
      }
      // обтекатели приводов закрылков
      if (!prop && !fighter)
        for (const e of [0.2, 0.42, 0.66, 0.82]) {
          const s = station(e);
          add('wing', blob(s.xLE - s.chord * 0.82, s.y - s.chord * 0.045, s.z, s.chord * 0.24, s.chord * 0.028, s.chord * 0.03, L.rev >> 2), grp);
        }
    }
    // законцовки
    const tip = station(1);
    if (!prop && !fighter && sp.id !== 'titan') {
      const h = tip.chord * 1.15;
      add('accent', surfacePiece((e) => ({ xLE: tip.xLE - e * h * 0.75, y: tip.y + e * h, z: tip.z + side * e * h * 0.3, chord: tip.chord * (0.95 - e * 0.55), twist: 0 }), 0, 1, 0, 1, 0.09, L.span >> 1 || 1, L.air >> 1 || 3, 0, true), grp);
    } else if (fighter && lod < 2) {
      // ракеты на концах крыла
      const z = tip.z + side * 0.12;
      add('metal', revolve([[tip.xLE + 1.3, 0.01], [tip.xLE + 1.0, 0.09], [tip.xLE - 1.7, 0.09], [tip.xLE - 1.75, 0.01]], L.rev >> 2, tip.y, z), grp);
      for (const dy of [-1, 1]) add('accent', box(0.4, 0.3, 0.02, tip.xLE - 1.5, tip.y + dy * 0.14, z), grp);
    }
    if (lod < 3) add(side < 0 ? 'lightR' : 'lightG', blob(tip.xLE - tip.chord * 0.18, tip.y, tip.z + side * 0.06, 0.16 + sp.span * 0.002, 0.05 + sp.span * 0.001, 0.07, 8), grp);
    if (prop) {
      // подкосы высокоплана
      const s = station(0.45);
      add('wing', tube(new V3(0.55, -0.45, side * 0.55), new V3(s.xLE - s.chord * 0.3, s.y - 0.05, s.z), 0.045), grp);
    }
    // статические разрядники
    if (lod === 0) for (const e of [0.7, 0.8, 0.9]) { const s = station(e); add('dark', tube(new V3(s.xLE - s.chord, s.y, s.z), new V3(s.xLE - s.chord - 0.25, s.y, s.z), 0.008, 4), grp); }
  }
  // обтекатель корня крыла
  if (!fighter && !prop) {
    const c = W.root;
    add('fuselage', blob(W.xLE - c * 0.5, W.y - sp.fr * 0.02, 0, c * 0.78, sp.fr * 0.42, sp.fr * 1.04, L.rev), [G.FUS]);
  } else if (prop) add('wing', blob(W.xLE - W.root * 0.42, W.y + 0.02, 0, W.root * 0.55, 0.13, 0.62, L.rev), [G.FUS]);
  else for (const s of [-1, 1]) add('accent', blob(0, -0.02, s * sp.fr * 1.02, 5.2, sp.fr * 0.36, 0.55, L.rev), [G.FUS]);

  // ---------- оперение ----------
  const H = sp.htail;
  const tailSurface = (spec: SurfaceSpec) => (side: number) => (e: number): Station => {
    const p = planform(spec, e);
    return { xLE: p.xLE, y: p.y, z: side * (e < 0.001 ? p.z * 0.4 : p.z), chord: p.chord, twist: 0 };
  };
  for (const side of [-1, 1]) {
    const grp = [side < 0 ? G.HT_L : G.HT_R];
    const station = tailSurface(H)(side);
    const ns = Math.max(1, L.span);
    add('wing', surfacePiece(station, 0, 1, 0, 0.68, 0.09, ns, L.air, 0, false), grp);
    const g = surfacePiece(station, 0.06, 0.96, 0.687, 1, 0.09, ns, Math.max(3, L.air >> 1), 0, false);
    const h0 = station(0.06), h1 = station(0.96);
    const p0 = new V3(h0.xLE - 0.68 * h0.chord, h0.y, h0.z);
    const axis = new V3(h1.xLE - 0.68 * h1.chord, h1.y, h1.z).sub(p0).normalize();
    if (side < 0) axis.negate();
    add('wing', g, grp, { kind: 'elevator', side, pivot: p0, axis });
  }
  const Vt = sp.vtail;
  for (const side of sp.twinTail ? [-1, 1] : [0]) {
    const station = (e: number): Station => ({
      xLE: Vt.xLE - e * Vt.height * Math.tan((Vt.sweep * Math.PI) / 180) + (e < 0.001 && !fighter ? sp.length * 0.03 : 0),
      y: Vt.y - (e < 0.001 ? sp.fr * 0.35 : 0) + e * Vt.height,
      z: side * (sp.fr * 0.9 + e * Vt.height * 0.3),
      chord: Vt.root + (Vt.tip - Vt.root) * e + (e < 0.001 && !fighter ? sp.length * 0.03 : 0),
      twist: 0,
    });
    add('accent', surfacePiece(station, 0, 1, 0, 0.7, 0.09, Math.max(1, L.span), L.air, 0, true), [G.VT]);
    const g = surfacePiece(station, 0.05, 0.95, 0.707, 1, 0.09, Math.max(1, L.span), Math.max(3, L.air >> 1), 0, true);
    const h0 = station(0.05), h1 = station(0.95);
    const p0 = new V3(h0.xLE - 0.7 * h0.chord, h0.y, h0.z);
    const axis = new V3(h1.xLE - 0.7 * h1.chord, h1.y, h1.z).sub(p0).normalize();
    add('accent', g, [G.VT], { kind: 'rudder', side, pivot: p0, axis });
    if (lod < 3) {
      const t = station(1);
      add('lightW', blob(t.xLE - t.chord * 0.9, t.y + 0.02, t.z, 0.12, 0.05, 0.05, 6), [G.VT]);
    }
  }

  // ---------- двигатели ----------
  sp.engines.forEach((e, idx) => {
    const grp = [G.ENG + idx];
    const r = e.r, l = e.len;
    if (e.type === 'fan') {
      const prof: [number, number][] = [
        [e.x + l * 0.5, r * 0.93], [e.x + l * 0.47, r * 1.0], [e.x + l * 0.36, r * 1.07], [e.x + l * 0.1, r * 1.1],
        [e.x - l * 0.2, r * 1.0], [e.x - l * 0.38, r * 0.82], [e.x - l * 0.38, r * 0.76], [e.x - l * 0.1, r * 0.84],
        [e.x + l * 0.22, r * 0.86], [e.x + l * 0.44, r * 0.84], [e.x + l * 0.5, r * 0.93],
      ];
      add('accent', revolve(prof.slice(0, 7), L.rev, e.y, e.z), grp);
      add('dark', revolve(prof.slice(6, 10), L.rev, e.y, e.z), grp);
      add('metal', revolve(prof.slice(9), L.rev, e.y, e.z), grp);
      add('nozzle', revolve([[e.x - l * 0.2, r * 0.58], [e.x - l * 0.46, r * 0.52], [e.x - l * 0.55, r * 0.42], [e.x - l * 0.54, r * 0.38], [e.x - l * 0.3, r * 0.3]], L.rev, e.y, e.z), grp);
      add('metal', revolve([[e.x - l * 0.35, r * 0.32], [e.x - l * 0.62, r * 0.16], [e.x - l * 0.72, 0]], L.rev >> 1, e.y, e.z), grp);
      add('dark', revolve([[e.x + l * 0.19, r * 0.86], [e.x + l * 0.19, 0]], L.rev, e.y, e.z), grp);
      const spin: Anim = { kind: 'spin', side: 0, pivot: new V3(e.x, e.y, e.z), axis: new V3(1, 0, 0), engine: idx };
      add('metal', revolve([[e.x + l * 0.46, 0], [e.x + l * 0.4, r * 0.18], [e.x + l * 0.3, r * 0.3], [e.x + l * 0.24, r * 0.3]], L.rev >> 1, e.y, e.z), grp, spin);
      if (L.blades) {
        const blades: THREE.BufferGeometry[] = [];
        for (let k = 0; k < L.blades; k++) {
          const g = new THREE.PlaneGeometry(r * 0.56, r * 0.2, 5, 1);
          const p = g.getAttribute('position');
          for (let i = 0; i < p.count; i++) {
            const rad = p.getX(i) + r * 0.55, w = p.getY(i), tw = 0.5 + (rad / r) * 0.6;
            p.setXYZ(i, w * Math.cos(tw), rad, w * Math.sin(tw));
          }
          g.rotateX((k / L.blades) * Math.PI * 2);
          g.translate(e.x + l * 0.28, e.y, e.z);
          g.computeVertexNormals();
          blades.push(g);
        }
        add('metal', mergeGeometries(blades)!, grp, spin);
      }
      // пилон
      if (e.mount === 'wing') {
        const et = (Math.abs(e.z) - W.z0) / (W.span - W.z0);
        const w = planform(W, et);
        const station = (q: number): Station => ({
          xLE: (e.x + l * 0.2) * (1 - q) + (w.xLE - w.chord * 0.08) * q,
          y: (e.y + r * 0.95) * (1 - q) + (w.y - w.chord * 0.02) * q,
          z: e.z, chord: l * 0.65 * (1 - q) + w.chord * 0.5 * q, twist: 0,
        });
        add('wing', surfacePiece(station, 0, 1, 0, 1, 0.07, 2, L.air >> 1 || 3, 0, true), grp);
      } else {
        const s = Math.sign(e.z);
        const inner = s * sp.fr * 0.72;
        const station = (q: number): Station => ({ xLE: e.x + l * 0.2, y: e.y, z: inner + (e.z - s * r * 0.85 - inner) * q, chord: l * 0.6, twist: 0 });
        add('wing', surfacePiece(station, 0, 1, 0, 1, 0.08, 1, L.air >> 1 || 3, 0, false), grp);
      }
    } else if (e.type === 'prop') {
      const spin: Anim = { kind: 'spin', side: 0, pivot: new V3(e.x, e.y - 0.02, e.z), axis: new V3(1, 0, 0), engine: idx };
      const nx = sp.length / 2;
      add('accent', revolve([[nx + 0.28, 0], [nx + 0.22, 0.09], [nx + 0.08, 0.15], [nx - 0.03, 0.17]], L.rev >> 1, -0.04), grp, spin);
      const blades = [0, Math.PI].map((a) => {
        const g = surfacePiece((q) => ({ xLE: 0.085 * Math.sin((q * 0.85 + 0.1) * Math.PI) + 0.02, y: 0.1 + q * 0.85, z: 0, chord: 0.05 + 0.13 * Math.sin((q * 0.85 + 0.1) * Math.PI), twist: 0 }), 0, 1, 0, 1, 0.1, 6, 6, 0, true);
        g.rotateY(-0.5);
        g.rotateX(a);
        g.translate(nx + 0.08, -0.04, 0);
        return g;
      });
      add('dark', mergeGeometries(blades)!, grp, spin);
      for (let k = -1; k <= 1; k += 2) add('dark', box(0.04, 0.1, 0.2, nx - 0.03, -0.2, k * 0.17), grp);
      add('metal', tube(new V3(nx - 0.5, -0.4, 0.2), new V3(nx - 0.85, -0.72, 0.22), 0.045), grp);
    } else {
      // сопло истребителя
      const x0 = e.x - l * 0.45;
      const n = lod < 2 ? 14 : 8;
      add('nozzle', revolve([[x0 - 0.05, r * 0.95], [x0 - 0.55, r * 0.8]], n, e.y, e.z), grp);
      add('metal', revolve([[x0 + 0.6, r * 1.02], [x0 - 0.05, r * 0.95]], L.rev, e.y, e.z), grp);
      add('dark', revolve([[x0 - 0.52, r * 0.74], [x0 + 0.5, r * 0.6], [x0 + 0.52, 0]], n, e.y, e.z), grp);
    }
  });

  // ---------- детали истребителя ----------
  if (fighter) {
    for (const s of [-1, 1]) {
      const ring = (x: number, k: number, zc: number): Ring =>
        Array.from({ length: L.rev >> 1 || 8 }, (_, i) => {
          const a = (i / (L.rev >> 1 || 8)) * Math.PI * 2;
          const c = Math.cos(a), sn = Math.sin(a);
          return new V3(x, -0.12 + Math.sign(c) * Math.abs(c) ** 0.6 * 0.6 * k, s * zc + Math.sign(sn) * Math.abs(sn) ** 0.6 * 0.42 * k);
        });
      add('fuselage', loft([ring(3.0, 1, 1.25), ring(1.5, 1.08, 1.35), ring(-0.5, 1.05, 1.3), ring(-2.5, 0.5, 1.0)], [0.34, 0.42, 0.52, 0.63], false), [G.FUS]);
      add('dark', loft([ring(2.95, 0.9, 1.25), ring(1.9, 0.6, 1.22)], undefined, true), [G.FUS]);
    }
    const canopy = new THREE.SphereGeometry(1, L.rev, L.rev >> 1, 0, Math.PI * 2, 0, Math.PI / 2);
    canopy.scale(2.5, 0.78, 0.6);
    canopy.translate(4.6, 0.68, 0);
    add('glass', canopy, [G.FUS]);
  }

  // ---------- кабина и салон ----------
  if (lod === 0) {
    const eye = cockpitEye(sp);
    const s = eye.sec;
    const seatS = Math.min(1, sp.fr * (fighter ? 0.7 : 0.9));
    const floorY = eye.y - 1.15 * seatS;
    const seats = fighter ? [0] : [-1, 1].map((v) => v * Math.abs(eye.z));
    const seat = (x: number, y: number, z: number, k: number) => [
      box(0.45 * k, 0.1 * k, 0.45 * k, x, y + 0.42 * k, z), box(0.12 * k, 0.75 * k, 0.45 * k, x - 0.25 * k, y + 0.82 * k, z, 0.15),
      box(0.1 * k, 0.4 * k, 0.1 * k, x, y + 0.2 * k, z),
    ];
    for (const z of seats) for (const g of seat(s.x - 0.4 * seatS, floorY, z, seatS)) add('seat', g, [G.FUS]);
    add('interior', box(2.2 * seatS, 0.05, s.rz * 1.5, s.x, floorY, 0), [G.FUS]);
    const px = s.x + (fighter ? 1.0 : 0.85) * seatS;
    const pw = fighter ? 0.7 : Math.min(1.5, s.rz * 1.1);
    const ph = pw / 4;
    const panelY = eye.y - (fighter ? 0.38 : 0.4) * seatS;
    const panel = new THREE.PlaneGeometry(pw, ph, 4, 2);
    panel.rotateY(-Math.PI / 2);
    panel.translate(px - 0.05, panelY, 0);
    add('panel', panel, [G.FUS]);
    add('dark', box(0.2, 0.04, pw * 1.08, px - 0.02, panelY + ph / 2 + 0.025, 0), [G.FUS]);
    for (const z of seats) {
      if (fighter || prop) add('dark', tube(new V3(px - 0.55 * seatS, floorY, z), new V3(px - 0.62 * seatS, floorY + 0.55 * seatS, z), 0.025), [G.FUS]);
      if (!fighter) {
        const yoke = new THREE.TorusGeometry(0.14 * seatS, 0.022, 6, 16, Math.PI * 1.35);
        yoke.rotateZ(-0.55);
        yoke.rotateY(Math.PI / 2);
        yoke.translate(px - 0.38 * seatS, floorY + 0.62 * seatS, z);
        add('dark', yoke, [G.FUS]);
      }
    }
    if (!fighter && !prop) {
      // пассажирский салон
      const big = sp.length > 30;
      const t0 = sp.nose + 0.06, t1 = 1 - sp.tail * 0.95;
      const floor: Ring[] = [];
      for (let i = 0; i <= 30; i++) {
        const q = fuselageSection(sp, t0 + ((t1 - t0) * i) / 30);
        const y = q.y - q.ry * 0.3, w = q.rz * 0.9;
        floor.push([new V3(q.x, y, -w), new V3(q.x, y - 0.08, -w), new V3(q.x, y - 0.08, w), new V3(q.x, y, w)]);
      }
      add('interior', loft(floor), [G.FUS]);
      const pitch = big ? 1.1 : 1.3;
      const seatGeos: THREE.BufferGeometry[] = [];
      for (let x = fuselageSection(sp, t0).x; x > fuselageSection(sp, t1).x; x -= pitch) {
        const q = fuselageSection(sp, (sp.length / 2 - x) / sp.length);
        const cols = sp.fr > 3 ? [-2.4, -1.85, -0.55, 0, 0.55, 1.85, 2.4] : sp.fr > 1.8 ? [-1.45, -0.9, -0.38, 0.38, 0.9, 1.45] : sp.fr > 1.4 ? [-1.05, -0.5, 0.5, 1.05] : [-0.6, 0.6];
        for (const z of cols) seatGeos.push(...seat(x, q.y - q.ry * 0.3, z * Math.min(1, q.rz / sp.fr), Math.min(0.95, sp.fr * 0.75)));
      }
      if (seatGeos.length) add('seat', mergeGeometries(seatGeos)!, [G.FUS]);
    }
  }

  // ---------- антенны, маяки, люки ----------
  if (lod < 2) {
    for (const [t, up] of [[0.3, 1], [0.55, 1], [0.45, -1]] as const) {
      const s = fuselageSection(sp, t);
      const h = Math.min(0.55, sp.fr * 0.3);
      add('accent', surfacePiece((e) => ({ xLE: s.x - e * h * 0.8, y: s.y + up * (s.ry * 0.97 + e * h), z: 0, chord: h * (1.1 - e * 0.6), twist: 0 }), 0, 1, 0, 1, 0.08, 1, 4, 0, true), [G.FUS]);
    }
    for (const up of [1, -1]) {
      const s = fuselageSection(sp, 0.48);
      add('lightR', blob(s.x, s.y + up * (s.ry + 0.03), 0, 0.14, 0.1, 0.1, 8), [G.FUS]);
    }
    const s = fuselageSection(sp, sp.nose * 1.15);
    for (const z of [-1, 1]) add('lightW', blob(s.x, s.y - s.ry * 0.72, z * s.rz * 0.68, 0.09, 0.07, 0.07, 8), [G.FUS]);
  }

  // ---------- шасси ----------
  const gear: GearModel[] = st.gear.map((g) => {
    const seg = lod < 1 ? 28 : lod < 2 ? 14 : 8;
    const R = g.wr, len = g.len;
    const strutR = Math.max(0.035, R * 0.22);
    const upper = tube(new V3(0, 0.15, 0), new V3(0, -len * 0.55, 0), strutR * 1.35, seg >> 1 || 6);
    const brace = tube(new V3(-len * 0.28, 0.05, 0), new V3(0, -len * 0.5, 0), strutR * 0.6, 6);
    const lowerParts: THREE.BufferGeometry[] = [tube(new V3(0, -len * 0.45, 0), new V3(0, -len + R, 0), strutR, seg >> 1 || 6)];
    const tires: THREE.BufferGeometry[] = [];
    const pairs = g.wheels >= 4 ? [-R * 1.05, R * 1.05] : [0];
    const tw = R * 0.55;
    for (const x of pairs) {
      const zs = g.wheels >= 2 ? [-tw * 0.95, tw * 0.95] : [sp.id === 'sparrow' ? 0 : tw * 0.8];
      lowerParts.push(tube(new V3(x, -len + R, zs[0] - 0.01), new V3(x, -len + R, (zs[1] ?? 0) + 0.01), strutR * 0.55, 6));
      for (const z of zs) {
        const prof = [[R * 0.52, -tw / 2], [R * 0.8, -tw / 2 * 1.02], [R * 0.95, -tw * 0.38], [R, -tw * 0.18], [R, tw * 0.18], [R * 0.95, tw * 0.38], [R * 0.8, tw / 2 * 1.02], [R * 0.52, tw / 2]].map(([r, y]) => new THREE.Vector2(r, y));
        const tire = new THREE.LatheGeometry(prof, seg);
        tire.rotateX(Math.PI / 2);
        tire.translate(x, -len + R, z);
        tires.push(tire);
        const hub = new THREE.CylinderGeometry(R * 0.54, R * 0.54, tw * 0.7, seg);
        hub.rotateX(Math.PI / 2);
        hub.translate(x, -len + R, z);
        lowerParts.push(hub);
      }
    }
    if (pairs.length > 1) lowerParts.push(tube(new V3(pairs[0], -len + R, 0), new V3(pairs[1], -len + R, 0), strutR * 0.8, 6));
    const door = box(len * 0.42, len * 0.4, 0.04, 0.02, -len * 0.22, strutR * 2.6);
    return { upper: mergeGeometries([upper, brace])!, lower: mergeGeometries(lowerParts)!, tires: mergeGeometries(tires)!, door };
  });

  // объединяем неподвижные части по материалу и группе
  const merged = new Map<string, { mat: MatKey; groups: number[]; list: THREE.BufferGeometry[] }>();
  const out: PartDef[] = [];
  for (const p of parts) {
    for (const key of Object.keys(p.geo.attributes)) if (!['position', 'normal', 'uv'].includes(key)) p.geo.deleteAttribute(key);
    if (!p.geo.index) p.geo.setIndex([...Array(p.geo.getAttribute('position').count).keys()]);
    if (p.anim) { out.push(p); continue; }
    const k = p.mat + ':' + p.groups.join();
    let m = merged.get(k);
    if (!m) merged.set(k, (m = { mat: p.mat, groups: p.groups, list: [] }));
    m.list.push(p.geo);
  }
  for (const m of merged.values()) out.push({ mat: m.mat, groups: m.groups, geo: mergeGeometries(m.list)! });
  return { parts: out, gear };
}

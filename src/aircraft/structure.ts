// Узлы и балки самолёта. Функция детерминирована: физика и графика строят одно и то же.
import { fuselageSection, planform, type Spec } from './specs';

export const G = { FUS: 0, WING_L: 1, WING_R: 2, HT_L: 3, HT_R: 4, VT: 5, ENG: 6 };

export const enum Role { Frame, Longeron, Diag, Spar, Rib, Skin, Root, Tail, Pylon, Engine, Floor }

export interface AeroSec {
  kind: 'wing' | 'htail' | 'vtail';
  side: number;
  le: [number, number];
  te: [number, number];
  apply: number[];
  area: number;
  e0: number;
  e1: number;
  flap: boolean;
  aileron: boolean;
  spoiler: boolean;
}

export interface Gear {
  attach: number[];
  top: [number, number, number];
  len: number;
  k: number;
  c: number;
  fmax: number;
  comp0: number;
  wr: number;
  wheels: number;
  steer: boolean;
  fore: number;
  aft: number;
}

export interface Tank { name: string; nodes: number[]; cap: number; side: number }

export interface Structure {
  n: number;
  pos: Float64Array;
  mass: Float64Array;
  group: Uint8Array;
  radius: Float32Array;
  ba: Int32Array;
  bb: Int32Array;
  role: Uint8Array;
  aero: AeroSec[];
  gear: Gear[];
  tanks: Tank[];
  engines: { nodes: number[]; front: number[]; rear: number[] }[];
  ref: { front: number[]; back: number[]; top: number[]; bot: number[] };
  cockpit: number;
  cgx: number;
  groundY: number; // уровень земли в координатах самолёта на стоянке
  groups: number;
}

export function buildStructure(sp: Spec): Structure {
  const P: number[] = [];
  const Gp: number[] = [];
  const part: number[] = []; // доля массы: 0 фюзеляж, 1 крыло, 2 оперение, 3 двигатель
  const rad: number[] = [];
  const beams: [number, number, Role][] = [];
  const seen = new Set<number>();
  const node = (x: number, y: number, z: number, g: number, pt: number, r = 0.1) => {
    P.push(x, y, z);
    Gp.push(g);
    part.push(pt);
    rad.push(r);
    return Gp.length - 1;
  };
  const beam = (a: number, b: number, role: Role) => {
    if (a === b || a < 0 || b < 0) return;
    const key = a < b ? a * 5000 + b : b * 5000 + a;
    if (seen.has(key)) return;
    seen.add(key);
    beams.push([a, b, role]);
  };
  const dist = (a: number, x: number, y: number, z: number) => Math.hypot(P[a * 3] - x, P[a * 3 + 1] - y, P[a * 3 + 2] - z);
  const nearest = (from: number[], x: number, y: number, z: number, count: number) =>
    from.map((i) => [dist(i, x, y, z), i]).sort((a, b) => a[0] - b[0]).slice(0, count).map((v) => v[1]);
  const attach = (nodes: number[], to: number[], count: number, role: Role) => {
    for (const i of nodes) for (const j of nearest(to, P[i * 3], P[i * 3 + 1], P[i * 3 + 2], count)) beam(i, j, role);
  };

  // ---------- фюзеляж ----------
  const M = sp.ring;
  const rings: number[][] = [];
  const floor: number[] = [];
  const fus: number[] = [];
  for (let f = 0; f < sp.frames; f++) {
    const t = 0.035 + (f / (sp.frames - 1)) * 0.945;
    const s = fuselageSection(sp, t);
    const ring: number[] = [];
    for (let k = 0; k < M; k++) {
      const a = (k / M) * Math.PI * 2;
      ring.push(node(s.x, s.y + Math.cos(a) * s.ry * 0.96, Math.sin(a) * s.rz * 0.96, G.FUS, 0));
    }
    rings.push(ring);
    floor.push(node(s.x, s.y - s.ry * 0.3, 0, G.FUS, 0));
    fus.push(...ring, floor[f]);
  }
  const noseS = fuselageSection(sp, 0);
  const tailS = fuselageSection(sp, 1);
  const noseN = node(noseS.x, noseS.y, 0, G.FUS, 0);
  const tailN = node(tailS.x, tailS.y, 0, G.FUS, 0);
  fus.push(noseN, tailN);
  for (let f = 0; f < rings.length; f++) {
    const r = rings[f];
    for (let k = 0; k < M; k++) {
      beam(r[k], r[(k + 1) % M], Role.Frame);
      beam(r[k], r[(k + 2) % M], Role.Frame);
      beam(r[k], floor[f], Role.Floor);
    }
    for (let k = 0; k < M >> 1; k++) beam(r[k], r[(k + (M >> 1)) % M], Role.Frame);
    if (f + 1 < rings.length) {
      const q = rings[f + 1];
      for (let k = 0; k < M; k++) {
        beam(r[k], q[k], Role.Longeron);
        beam(r[k], q[(k + 1) % M], Role.Diag);
        beam(r[k], q[(k + M - 1) % M], Role.Diag);
      }
      beam(floor[f], floor[f + 1], Role.Floor);
      beam(floor[f], q[0], Role.Diag);
      beam(floor[f + 1], r[0], Role.Diag);
    }
    if (f + 2 < rings.length) for (let k = 0; k < M; k += 2) beam(r[k], rings[f + 2][k], Role.Longeron);
  }
  for (const k of rings[0]) beam(noseN, k, Role.Longeron);
  for (const k of rings[rings.length - 1]) beam(tailN, k, Role.Longeron);
  beam(noseN, floor[0], Role.Floor);
  beam(tailN, floor[floor.length - 1], Role.Floor);

  const aero: AeroSec[] = [];
  const tanks: Tank[] = [];

  // ---------- крыло ----------
  const W = sp.wing;
  const NS = sp.wingSta;
  const wings: number[][][] = [];
  const CH = [0.02, 0.22, 0.22, 0.66, 0.66, 0.98];
  const TH = [0, 1, -1, 0.75, -0.75, 0];
  for (const side of [-1, 1]) {
    const g = side < 0 ? G.WING_L : G.WING_R;
    const st: number[][] = [];
    for (let i = 0; i < NS; i++) {
      const p = planform(W, i / (NS - 1));
      const ids = CH.map((c, k) => node(p.xLE - c * p.chord, p.y + TH[k] * W.thick * p.chord * 0.5, side * p.z, g, 1));
      st.push(ids);
      for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) beam(ids[a], ids[b], Role.Rib);
    }
    for (let i = 0; i < NS - 1; i++) {
      const A = st[i];
      const B = st[i + 1];
      for (let a = 1; a <= 4; a++) for (let b = 1; b <= 4; b++) beam(A[a], B[b], a === b ? Role.Spar : Role.Diag);
      beam(A[0], B[0], Role.Skin);
      beam(A[5], B[5], Role.Skin);
      for (const a of [1, 2]) { beam(A[0], B[a], Role.Diag); beam(B[0], A[a], Role.Diag); }
      for (const a of [3, 4]) { beam(A[5], B[a], Role.Diag); beam(B[5], A[a], Role.Diag); }
      if (i + 2 < NS) for (let a = 1; a <= 4; a++) beam(A[a], st[i + 2][a], Role.Spar);
      const e0 = i / (NS - 1);
      const e1 = (i + 1) / (NS - 1);
      const em = (e0 + e1) / 2;
      const chord = planform(W, em).chord;
      aero.push({
        kind: 'wing', side, le: [A[0], B[0]], te: [A[5], B[5]], apply: [A[1], A[2], B[1], B[2], A[3], B[3]],
        area: chord * ((W.span - W.z0) / (NS - 1) + (i === 0 ? W.z0 : 0)),
        e0, e1, flap: em < 0.56, aileron: em > 0.62 && em < 0.97, spoiler: em > 0.12 && em < 0.56,
      });
    }
    wings.push(st);
    const tankNodes: number[] = [];
    for (let i = 0; i < Math.ceil(NS * 0.6); i++) tankNodes.push(st[i][1], st[i][2], st[i][3], st[i][4]);
    tanks.push({ name: side < 0 ? 'Левый бак' : 'Правый бак', nodes: tankNodes, cap: sp.fuelCap * 0.37, side });
  }
  // центроплан
  for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) beam(wings[0][0][a], wings[1][0][b], Role.Spar);
  for (let a = 1; a <= 4; a++) { beam(wings[0][1][a], wings[1][0][a], Role.Spar); beam(wings[1][1][a], wings[0][0][a], Role.Spar); }
  for (const st of wings) {
    attach(st[0], fus, 7, Role.Root);
    attach([st[1][1], st[1][2], st[1][3], st[1][4]], fus, 3, Role.Root);
  }
  tanks.push({ name: 'Центроплан', nodes: [...wings[0][0].slice(1, 5), ...wings[1][0].slice(1, 5)], cap: sp.fuelCap * 0.26, side: 0 });

  // ---------- оперение ----------
  const vtails: number[][][] = [];
  const vsides = sp.twinTail ? [-1, 1] : [0];
  const V = sp.vtail;
  const NV = Math.max(3, Math.round(sp.wingSta * 0.45));
  for (const side of vsides) {
    const st: number[][] = [];
    for (let i = 0; i < NV; i++) {
      const e = i / (NV - 1);
      const chord = V.root + (V.tip - V.root) * e;
      const x = V.xLE - e * V.height * Math.tan((V.sweep * Math.PI) / 180);
      const y = V.y + e * V.height;
      const z = side * (sp.fr * 0.9 + e * V.height * 0.3);
      const w = chord * 0.05;
      const ids = [
        node(x - chord * 0.03, y, z, G.VT, 2), node(x - chord * 0.4, y, z - w, G.VT, 2),
        node(x - chord * 0.4, y, z + w, G.VT, 2), node(x - chord * 0.97, y, z, G.VT, 2),
      ];
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) beam(ids[a], ids[b], Role.Rib);
      st.push(ids);
      if (i > 0) {
        const A = st[i - 1];
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (a === b || (a < 3 && b < 3) || (a > 0 && b > 0)) beam(A[a], ids[b], Role.Tail);
        aero.push({
          kind: 'vtail', side, le: [A[0], ids[0]], te: [A[3], ids[3]], apply: [A[1], A[2], ids[1], ids[2]],
          area: ((chord + V.root + (V.tip - V.root) * ((i - 1) / (NV - 1))) / 2) * (V.height / (NV - 1)),
          e0: (i - 1) / (NV - 1), e1: e, flap: false, aileron: false, spoiler: false,
        });
      }
    }
    attach(st[0], fus, 8, Role.Tail);
    attach(st[1], fus, 3, Role.Tail);
    vtails.push(st);
  }
  const vtNodes = vtails.flat(2);

  const H = sp.htail;
  const tTail = H.y > sp.fr * 2;
  const NH = Math.max(3, Math.round(sp.wingSta * 0.45));
  const hroots: number[][] = [];
  for (const side of [-1, 1]) {
    const g = side < 0 ? G.HT_L : G.HT_R;
    const st: number[][] = [];
    for (let i = 0; i < NH; i++) {
      const p = planform(H, i / (NH - 1));
      const w = p.chord * 0.05;
      const ids = [
        node(p.xLE - p.chord * 0.03, p.y, side * p.z, g, 2), node(p.xLE - p.chord * 0.4, p.y + w, side * p.z, g, 2),
        node(p.xLE - p.chord * 0.4, p.y - w, side * p.z, g, 2), node(p.xLE - p.chord * 0.97, p.y, side * p.z, g, 2),
      ];
      for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) beam(ids[a], ids[b], Role.Rib);
      st.push(ids);
      if (i > 0) {
        const A = st[i - 1];
        for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) beam(A[a], ids[b], Role.Tail);
        aero.push({
          kind: 'htail', side, le: [A[0], ids[0]], te: [A[3], ids[3]], apply: [A[1], A[2], ids[1], ids[2]],
          area: planform(H, (i - 0.5) / (NH - 1)).chord * ((H.span - H.z0) / (NH - 1) + (i === 1 ? H.z0 : 0)),
          e0: (i - 1) / (NH - 1), e1: i / (NH - 1), flap: false, aileron: false, spoiler: false,
        });
      }
    }
    const base = tTail ? vtNodes : fus;
    attach(st[0], base, 8, Role.Tail);
    attach(st[1], base, 3, Role.Tail);
    hroots.push(st[0]);
  }
  for (const a of hroots[0]) for (const b of hroots[1]) beam(a, b, Role.Tail);

  // ---------- двигатели ----------
  const engines: Structure['engines'] = [];
  const wingNodes = [...wings[0].flat(), ...wings[1].flat()];
  sp.engines.forEach((e, idx) => {
    const g = G.ENG + idx;
    const front: number[] = [];
    const rear: number[] = [];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      front.push(node(e.x + e.len * 0.45, e.y + Math.cos(a) * e.r * 0.9, e.z + Math.sin(a) * e.r * 0.9, g, 3, 0.15));
      rear.push(node(e.x - e.len * 0.45, e.y + Math.cos(a) * e.r * 0.75, e.z + Math.sin(a) * e.r * 0.75, g, 3, 0.15));
    }
    const all = [...front, ...rear, node(e.x, e.y, e.z, g, 3)];
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) beam(all[a], all[b], Role.Engine);
    if (e.mount === 'wing') attach(all, wingNodes, 3, Role.Pylon);
    else if (e.mount === 'fuselage') attach(all, fus, 3, Role.Pylon);
    else if (e.mount === 'nose') attach([...all], fus, 6, Role.Root);
    else attach(all, fus, 5, Role.Pylon);
    engines.push({ nodes: all, front, rear });
  });

  const n = Gp.length;
  const pos = Float64Array.from(P);

  // ---------- массы и центровка ----------
  const mac = planform(W, 0.4);
  const acx = mac.xLE - mac.chord * 0.25;
  const cgx = acx + mac.chord * (sp.id === 'falcon' ? 0.04 : 0.1);
  const share = [0.45, 0.27, 0.08, 0.2];
  const count = [0, 0, 0, 0];
  for (const p of part) count[p]++;
  const mass = new Float64Array(n);
  for (let i = 0; i < n; i++) mass[i] = (sp.empty * share[part[i]]) / count[part[i]];
  let total = 0, mom = 0;
  for (let i = 0; i < n; i++) { total += mass[i]; mom += mass[i] * pos[i * 3]; }
  let fm = 0, fx = 0;
  for (const i of fus) { fm += mass[i]; fx += mass[i] * pos[i * 3]; }
  fx /= fm;
  let inert = 0;
  for (const i of fus) inert += (mass[i] * (pos[i * 3] - fx) ** 2) / sp.length;
  const k = Math.max(-1.7, Math.min(1.7, (cgx * total - mom) / inert));
  for (const i of fus) mass[i] *= Math.max(0.25, 1 + (k * (pos[i * 3] - fx)) / sp.length);
  total = 0; mom = 0;
  for (let i = 0; i < n; i++) { total += mass[i]; mom += mass[i] * pos[i * 3]; }
  // балласт в носу или хвосте
  const need = cgx * total - mom;
  const bRing = need > 0 ? [...rings[1], ...rings[2]] : [...rings[rings.length - 3], ...rings[rings.length - 2]];
  let bx = 0;
  for (const i of bRing) bx += pos[i * 3];
  bx /= bRing.length;
  const ballast = Math.max(0, Math.min(total * 0.25, need / (bx - cgx)));
  for (const i of bRing) mass[i] += ballast / bRing.length;
  const scale = sp.empty / (total + ballast);
  for (let i = 0; i < n; i++) mass[i] *= scale;

  // ---------- шасси ----------
  const groundY = -(sp.fr * sp.frY) - sp.gear[0].len * 0.55;
  const xn = sp.gear[0].x;
  const xm = cgx - sp.length * 0.045;
  const gear: Gear[] = sp.gear.map((gs, gi) => {
    const x = gi === 0 ? xn : xm;
    const wingMounted = gi > 0 && (sp.id !== 'sparrow' && sp.id !== 'falcon');
    const t = (sp.length / 2 - x) / sp.length;
    const s = fuselageSection(sp, t);
    let topY = s.y - s.ry * 0.8;
    if (wingMounted) {
      const e = Math.max(0, (Math.abs(gs.z) - W.z0) / (W.span - W.z0));
      topY = planform(W, e).y - 0.2;
    }
    const pool = wingMounted ? [...wingNodes, ...fus] : fus;
    const att = nearest(pool, x, topY, gs.z, 14);
    const frac = gi === 0 ? (cgx - xm) / (xn - xm) : (1 - (cgx - xm) / (xn - xm)) / 2;
    const comp0 = gs.len * 0.12;
    const load = sp.empty * 1.2 * 9.81 * Math.max(0.06, frac);
    const kk = load / comp0;
    const fore = nearest(fus, x + sp.length * 0.14, s.y - s.ry, 0, 4);
    const aft = nearest(fus, x - sp.length * 0.14, s.y - s.ry, 0, 4);
    return {
      attach: att,
      top: [x, topY, gs.z],
      len: topY - groundY + comp0,
      k: kk,
      c: 2 * 0.55 * Math.sqrt((kk * load) / 9.81),
      fmax: load * 5.2,
      comp0,
      wr: gs.wr,
      wheels: gs.wheels,
      steer: gs.steer,
      fore: fore[0],
      aft: aft[0],
    };
  });

  // радиусы столкновений между самолётами
  for (let i = 0; i < n; i++) rad[i] = Math.max(rad[i], Math.min(1.4, sp.length * 0.022));

  const midF = Math.round(sp.frames * 0.45);
  const ringsMid = [rings[midF - 2], rings[midF], rings[midF + 2]];
  const ref = {
    front: [...rings[midF - Math.round(sp.frames * 0.2)]],
    back: [...rings[midF + Math.round(sp.frames * 0.2)]],
    top: ringsMid.flatMap((r) => [r[0], r[1], r[M - 1]]),
    bot: ringsMid.flatMap((r) => (M % 2 ? [r[M >> 1], r[(M + 1) >> 1]] : [r[M >> 1], r[(M >> 1) + 1], r[(M >> 1) - 1]])),
  };

  return {
    n, pos, mass,
    group: Uint8Array.from(Gp),
    radius: Float32Array.from(rad),
    ba: Int32Array.from(beams.map((b) => b[0])),
    bb: Int32Array.from(beams.map((b) => b[1])),
    role: Uint8Array.from(beams.map((b) => b[2])),
    aero, gear, tanks, engines, ref,
    cockpit: floor[Math.max(1, Math.round(sp.frames * (sp.nose + 0.03)))],
    cgx, groundY, groups: G.ENG + sp.engines.length,
  };
}

/** Жёсткая система координат по опорным узлам. out: центр(3), вперёд(3), вверх(3), вправо(3). */
export function bodyFrame(ref: Structure['ref'], pos: ArrayLike<number>, comp: ArrayLike<number> | null, main: number, out: Float64Array): boolean {
  const avg = (ids: number[]) => {
    let x = 0, y = 0, z = 0, c = 0;
    for (const i of ids) {
      if (comp && comp[i] !== main) continue;
      x += pos[i * 3]; y += pos[i * 3 + 1]; z += pos[i * 3 + 2]; c++;
    }
    return c ? [x / c, y / c, z / c] : null;
  };
  const a = avg(ref.front), b = avg(ref.back), t = avg(ref.top), u = avg(ref.bot);
  if (!t || !u || (!a && !b)) return false;
  const cx = (t[0] + u[0]) / 2, cy = (t[1] + u[1]) / 2, cz = (t[2] + u[2]) / 2;
  const f0 = a ?? [cx, cy, cz];
  const f1 = b ?? [cx, cy, cz];
  let fx = f0[0] - f1[0], fy = f0[1] - f1[1], fz = f0[2] - f1[2];
  let l = Math.hypot(fx, fy, fz);
  if (l < 1e-4) return false;
  fx /= l; fy /= l; fz /= l;
  let ux = t[0] - u[0], uy = t[1] - u[1], uz = t[2] - u[2];
  const d = ux * fx + uy * fy + uz * fz;
  ux -= d * fx; uy -= d * fy; uz -= d * fz;
  l = Math.hypot(ux, uy, uz);
  if (l < 1e-4) return false;
  ux /= l; uy /= l; uz /= l;
  out[0] = cx; out[1] = cy; out[2] = cz;
  out[3] = fx; out[4] = fy; out[5] = fz;
  out[6] = ux; out[7] = uy; out[8] = uz;
  out[9] = fy * uz - fz * uy; out[10] = fz * ux - fx * uz; out[11] = fx * uy - fy * ux;
  return true;
}

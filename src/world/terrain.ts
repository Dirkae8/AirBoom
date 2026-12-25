// Единый источник правды о рельефе: используется физикой, графикой и картой.
import { clamp, fbm, lerp, noise2, smoothstep, hash2 } from '../core/math';
import { APRONS, BRIDGES, LAKES, RIVER_HALF, ROADS, RUNWAYS, SWAMPS, SWAMP_ZONE, TAXIWAYS, riverX, ISLAND_HX, ISLAND_HZ } from './layout';

export const enum Surf { Concrete, Grass, Sand, Mud, Dirt, Rock, Water, Road }

const RW = RUNWAYS.map((r) => ({ ...r, c: Math.cos(r.heading), s: Math.sin(r.heading) }));

export function rawHeight(x: number, z: number): number {
  const ex = x / (ISLAND_HX - 500);
  const ez = z / (ISLAND_HZ - 500);
  const e = Math.sqrt(ex * ex + ez * ez);
  const dSea = Math.hypot(x - 37800, z - 7000);
  const coastNoise = fbm(x / 6500, z / 6500, 4) * 0.17 * smoothstep(1500, 6000, dSea);
  const s = 1 - e + coastNoise; // >0 — суша

  let h: number;
  if (s <= 0) {
    h = Math.max(-90, s * 700) - 0.5;
  } else {
    h = -0.5 + Math.min(s * 420, 9);
    const inland = smoothstep(0.015, 0.16, s);
    const hills = Math.max(0, fbm(x / 3800 + 11, z / 3800, 4) + 0.12) * 110;
    const north = smoothstep(-8000, -15000, z) * smoothstep(0.03, 0.2, s);
    const ridge = 1 - Math.abs(fbm(x / 5200 - 3, z / 5200 + 8, 4) * 2);
    h += inland * (8 + hills) + north * Math.max(0, ridge) ** 3 * 750;
    // скалистые участки побережья
    const cliff = smoothstep(0.18, 0.35, noise2(x / 5000 + 40, z / 5000)) * smoothstep(1500, 6000, dSea);
    h += cliff * 34 * smoothstep(0.0, 0.006, s) * (1 - inland * 0.6);
    h += fbm(x / 260, z / 260, 3) * 3 * inland;
  }

  // зона болот — плоская низина
  const dz = Math.hypot(x - SWAMP_ZONE.x, z - SWAMP_ZONE.z);
  if (dz < SWAMP_ZONE.r + 900) {
    const flat = SWAMP_ZONE.level + 0.35 + noise2(x / 90, z / 90) * 0.25;
    h = lerp(flat, h, smoothstep(SWAMP_ZONE.r - 400, SWAMP_ZONE.r + 900, dz));
    for (const sw of SWAMPS) {
      const q = Math.hypot((x - sw.x) / sw.rx, (z - sw.z) / sw.rz) + noise2(x / 60, z / 60) * 0.12;
      if (q < 1.15) {
        const bed = SWAMP_ZONE.level - 0.55 + noise2(x / 17, z / 17) * 0.45;
        h = lerp(bed, h, smoothstep(0.8, 1.15, q));
      }
    }
  }

  for (const l of LAKES) {
    const dx = x - l.x;
    const dzz = z - l.z;
    if (Math.abs(dx) > l.r + 900 || Math.abs(dzz) > l.r + 900) continue;
    const d = Math.hypot(dx, dzz);
    if (d < l.r) {
      const q = d / l.r;
      h = l.level - 9 * (1 - q * q) - 0.3;
    } else if (d < l.r + 900) {
      const t = smoothstep(l.r, l.r + 900, d);
      h = lerp(l.level + 1.2, Math.max(h, l.level + 1.2), t);
    }
  }

  // река — русло ниже уровня моря через весь остров
  const rd = Math.abs(x - riverX(z)) * 0.9;
  if (rd < 1600) {
    const valley = RIVER_HALF + 60 + clamp(h, 0, 400) * 5;
    if (rd < valley && h > -5) {
      const t = smoothstep(RIVER_HALF - 15, valley, rd);
      h = lerp(-5, h, t * t);
    }
  }

  for (const r of RW) {
    const dx = x - r.x;
    const dzz = z - r.z;
    if (Math.abs(dx) > r.length + 3000 || Math.abs(dzz) > r.length + 3000) continue;
    const u = dx * r.c + dzz * r.s;
    const v = -dx * r.s + dzz * r.c;
    const du = Math.max(0, Math.abs(u) - r.length / 2 - 180);
    const dv = Math.max(0, Math.abs(v) - r.width / 2 - 90);
    const d = Math.hypot(du, dv);
    if (r.id === 'sea') {
      // насыпь в море
      h = d <= 0 ? r.elev : Math.max(h, r.elev - d * 0.3);
    } else {
      // свободные подходы
      const over = Math.max(0, Math.abs(u) - r.length / 2);
      if (over > 0 && Math.abs(v) < 700) {
        const cap = r.elev + over * 0.012 + Math.max(0, Math.abs(v) - 250) * 0.15;
        h = Math.min(h, cap);
      }
      h = lerp(r.elev, h, smoothstep(0, 700, d));
    }
  }
  for (const a of APRONS) {
    const d = Math.hypot(Math.max(0, a.x0 - x, x - a.x1), Math.max(0, a.z0 - z, z - a.z1));
    if (d < 400) {
      const elev = a.x0 > 0 ? RUNWAYS[2].elev : RUNWAYS[0].elev;
      h = lerp(elev, h, smoothstep(40, 400, d));
    }
  }
  return h;
}

// ---- сетка 8 м (та же, что у ближнего LOD видимой земли) ----
export const CELL = 8;
const TN = 64;
const tiles = new Map<number, Float32Array>();
let lastKey = -1;
let lastTile: Float32Array | null = null;

export function gridHeight(i: number, j: number): number {
  const ti = Math.floor(i / TN);
  const tj = Math.floor(j / TN);
  const key = (ti + 2048) * 4096 + (tj + 2048);
  let t = key === lastKey ? lastTile : tiles.get(key);
  if (!t) {
    if (tiles.size > 500) tiles.clear();
    t = new Float32Array(TN * TN).fill(NaN);
    tiles.set(key, t);
  }
  lastKey = key;
  lastTile = t;
  const k = (i - ti * TN) * TN + (j - tj * TN);
  let h = t[k];
  if (h !== h) {
    h = rawHeight(i * CELL, j * CELL);
    t[k] = h;
  }
  return h;
}

/** Высота ровно той поверхности, что нарисована вблизи (треугольники сетки 8 м). */
export function groundHeight(x: number, z: number): number {
  const fx = x / CELL;
  const fz = z / CELL;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const h10 = gridHeight(i + 1, j);
  const h01 = gridHeight(i, j + 1);
  if (u + v <= 1) {
    const h00 = gridHeight(i, j);
    return h00 + (h10 - h00) * u + (h01 - h00) * v;
  }
  const h11 = gridHeight(i + 1, j + 1);
  return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
}

/** Уровень воды в точке или -Infinity. */
export function waterLevel(x: number, z: number): number {
  for (const l of LAKES) {
    const dx = x - l.x;
    const dz = z - l.z;
    if (dx * dx + dz * dz < l.r * l.r * 1.02) return l.level;
  }
  if (Math.abs(x - SWAMP_ZONE.x) < 1500 && Math.abs(z - SWAMP_ZONE.z) < 1200) {
    for (const s of SWAMPS) if (((x - s.x) / s.rx) ** 2 + ((z - s.z) / s.rz) ** 2 < 1.4) return SWAMP_ZONE.level;
  }
  return 0;
}

export function isSwamp(x: number, z: number): boolean {
  for (const s of SWAMPS) if (((x - s.x) / s.rx) ** 2 + ((z - s.z) / s.rz) ** 2 < 1.15) return true;
  return false;
}

export function onPavement(x: number, z: number): 'runway' | 'taxi' | 'apron' | null {
  for (const r of RW) {
    const dx = x - r.x;
    const dz = z - r.z;
    if (Math.abs(dx) > r.length || Math.abs(dz) > r.length) continue;
    const u = dx * r.c + dz * r.s;
    const v = -dx * r.s + dz * r.c;
    if (Math.abs(u) <= r.length / 2 + 30 && Math.abs(v) <= r.width / 2 + 2) return 'runway';
  }
  for (const t of TAXIWAYS) if (x >= t.x0 && x <= t.x1 && z >= t.z0 && z <= t.z1) return 'taxi';
  for (const a of APRONS) if (x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1) return 'apron';
  return null;
}

const roadSegs: number[][] = [];
for (const r of ROADS) for (let i = 0; i < r.length - 1; i++) roadSegs.push([...r[i], ...r[i + 1]]);

export function roadDistance(x: number, z: number, max = 60): number {
  let best = max;
  for (const [ax, az, bx, bz] of roadSegs) {
    if (x < Math.min(ax, bx) - max || x > Math.max(ax, bx) + max || z < Math.min(az, bz) - max || z > Math.max(az, bz) + max) continue;
    const vx = bx - ax;
    const vz = bz - az;
    const t = clamp(((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - vx * t, z - az - vz * t));
  }
  return best;
}

export function surfaceAt(x: number, z: number, h = groundHeight(x, z)): Surf {
  if (onPavement(x, z)) return Surf.Concrete;
  if (waterLevel(x, z) > h + 0.6) return Surf.Water;
  if (isSwamp(x, z)) return Surf.Mud;
  if (roadDistance(x, z, 10) < 6) return Surf.Road;
  if (h < 3.2) return Surf.Sand;
  if (h > 520) return Surf.Rock;
  if (noise2(x / 700, z / 700) > 0.55) return Surf.Dirt;
  return Surf.Grass;
}

export function bridgeDeck(x: number, y: number, z: number): number {
  for (const b of BRIDGES) {
    const dx = x - b.x;
    const dz = z - b.z;
    if (Math.abs(dx) > 250 || Math.abs(dz) > 250) continue;
    const u = dx * Math.cos(b.ang) + dz * Math.sin(b.ang);
    const v = -dx * Math.sin(b.ang) + dz * Math.cos(b.ang);
    if (Math.abs(u) < b.len / 2 && Math.abs(v) < b.width / 2 && y > b.deck - 2.5) return b.deck;
  }
  return -1e9;
}

// ---- лес ----
export function forestDensity(x: number, z: number): number {
  const west = smoothstep(-400, -1800, x - riverX(z));
  const clear = smoothstep(0.22, 0.34, noise2(x / 420 + 7, z / 420));
  let d = west * (1 - clear) * 0.92;
  // редкие рощицы на полях
  d = Math.max(d, smoothstep(0.62, 0.75, noise2(x / 300 - 20, z / 300)) * 0.12);
  if (Math.hypot(x - SWAMP_ZONE.x, z - SWAMP_ZONE.z) < SWAMP_ZONE.r + 300) d = Math.min(d, 0.035);
  return d;
}

export interface Tree { x: number; y: number; z: number; h: number; r: number; type: 0 | 1 | 2; id: number }
export const TREE_CELL = 13;
const treeCache = new Map<number, Tree | null>();

export function treeAt(i: number, j: number): Tree | null {
  const id = (i + 8192) * 16384 + (j + 8192);
  let t = treeCache.get(id);
  if (t !== undefined) return t;
  if (treeCache.size > 120000) treeCache.clear();
  t = null;
  const x = (i + 0.15 + hash2(i, j) * 0.7) * TREE_CELL;
  const z = (j + 0.15 + hash2(j + 911, i - 37) * 0.7) * TREE_CELL;
  const roll = hash2(i + 5003, j + 17);
  if (roll < forestDensity(x, z)) {
    const h = groundHeight(x, z);
    let ok = h > 3.4 && h < 480 && !onPavement(x, z) && waterLevel(x, z) < h - 0.3 && roadDistance(x, z, 22) >= 20;
    if (ok) {
      for (const r of RW) {
        const u = (x - r.x) * r.c + (z - r.z) * r.s;
        const v = -(x - r.x) * r.s + (z - r.z) * r.c;
        const over = Math.abs(u) - r.length / 2;
        // просека вдоль полосы и на глиссаде
        if (over < 160 && Math.abs(v) < r.width / 2 + 75) ok = false;
        if (over >= 160 && over < 1400 && Math.abs(v) < 90 + over * 0.08) ok = false;
      }
    }
    if (ok) {
      const k = hash2(i - 71, j + 333);
      const type = k < 0.12 ? 2 : noise2(x / 900, z / 900) + (k - 0.5) > 0 ? 0 : 1;
      const th = type === 2 ? 1.6 + k * 8 : 9 + hash2(i * 3, j * 7) * 13;
      t = { x, y: h, z, h: th, r: type === 2 ? 0.15 : 0.14 + th * 0.018, type, id };
    }
  }
  treeCache.set(id, t);
  return t;
}

// ---- цвет поверхности (для чанков и спутниковой карты) ----
export function terrainColor(x: number, z: number, h: number, slope: number, out: number[], mapMode = false): number[] {
  let r: number, g: number, b: number;
  const n = noise2(x / 140, z / 140);
  const big = noise2(x / 1500 + 3, z / 1500);
  if (h < -0.3) {
    r = 0.42; g = 0.4; b = 0.28;
    const k = clamp(-h / 30, 0, 1);
    r = lerp(r, 0.05, k); g = lerp(g, 0.14, k); b = lerp(b, 0.18, k);
  } else if (h < 3.2) {
    r = 0.72; g = 0.63; b = 0.43;
  } else {
    // поля: лоскуты разных оттенков
    const east = x - riverX(z) > 0;
    const px = Math.floor((x + noise2(z / 800, 0) * 200) / 420);
    const pz = Math.floor((z + noise2(x / 900, 5) * 200) / 300);
    const patch = hash2(px, pz);
    r = 0.2; g = 0.33; b = 0.09;
    if (east) {
      if (patch < 0.22) { r = 0.46; g = 0.4; b = 0.15; }
      else if (patch < 0.34) { r = 0.3; g = 0.22; b = 0.13; }
      else if (patch < 0.62) { r = 0.27; g = 0.42; b = 0.11; }
    }
    r += big * 0.045 + n * 0.025;
    g += big * 0.035 + n * 0.035;
    b += n * 0.012;
    const f = forestDensity(x, z);
    if (f > 0.05) {
      const k = clamp(f * 1.2, 0, 1) * (mapMode ? 0.95 : 0.6);
      const speck = mapMode ? hash2(Math.floor(x / 26), Math.floor(z / 26)) * 0.07 : n * 0.02;
      r = lerp(r, 0.05 + speck * 0.6, k);
      g = lerp(g, 0.15 + speck, k);
      b = lerp(b, 0.045 + speck * 0.3, k);
    }
    const rock = Math.max(smoothstep(0.5, 0.85, slope), smoothstep(420, 620, h + n * 60));
    r = lerp(r, 0.36 + n * 0.05, rock); g = lerp(g, 0.34 + n * 0.05, rock); b = lerp(b, 0.31 + n * 0.04, rock);
    const snow = smoothstep(640, 720, h + n * 80);
    r = lerp(r, 0.9, snow); g = lerp(g, 0.92, snow); b = lerp(b, 0.95, snow);
  }
  if (Math.abs(x - SWAMP_ZONE.x) < 2400 && Math.abs(z - SWAMP_ZONE.z) < 2400) {
    const d = Math.hypot(x - SWAMP_ZONE.x, z - SWAMP_ZONE.z);
    const k = 1 - smoothstep(SWAMP_ZONE.r - 500, SWAMP_ZONE.r + 500, d);
    r = lerp(r, 0.17 + n * 0.04, k * 0.8); g = lerp(g, 0.21 + n * 0.04, k * 0.8); b = lerp(b, 0.08, k * 0.8);
    if (isSwamp(x, z)) { r = 0.16; g = 0.13; b = 0.07; }
  }
  out[0] = r; out[1] = g; out[2] = b;
  return out;
}

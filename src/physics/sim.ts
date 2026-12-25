// Мягкотельная симуляция: узлы + балки, аэродинамика по секциям, шасси, топливо, огонь.
import { buildStructure, bodyFrame, G, Role, type Structure } from '../aircraft/structure';
import { specById, type Spec } from '../aircraft/specs';
import { clamp, mulberry, noise2 } from '../core/math';
import { BUILDINGS, RUNWAYS, type Building } from '../world/layout';
import { TREE_CELL, Surf, bridgeDeck, forestDensity, groundHeight, surfaceAt, treeAt, waterLevel } from '../world/terrain';
import { defaultControls, type BodySnapshot, type Controls, type SimEvent, type SpawnReq, type Weather } from './types';

const GR = 9.81;
const MU = [0.75, 0.55, 0.62, 0.8, 0.6, 0.7, 0.1, 0.7]; // трение скольжения по поверхностям
const ROLL = [0.015, 0.05, 0.16, 0.35, 0.07, 0.04, 0.5, 0.017]; // сопротивление качению
const YIELD_MUL = [1, 1.5, 1, 2.6, 1.8, 0.8, 2.4, 1.8, 1.1, 4, 1]; // по Role
const LOCAL = 0.1; // доля аэродинамической нагрузки, прикладываемая местно (изгиб)

interface Engine { rpm: number; temp: number; damaged: number; failed: boolean; fire: number; spin: number }
interface Tank { fuel: number; leak: number; damage: number; fire: number }

export class Body {
  id: number;
  sp: Spec;
  st: Structure;
  n: number;
  pos: Float64Array;
  vel: Float64Array;
  frc: Float64Array;
  mass: Float64Array;
  inv: Float64Array;
  dryMass: Float64Array;
  soot: Float32Array;
  comp: Int32Array;
  mainComp = 0;
  L0: Float64Array;
  Li: Float64Array;
  k: Float64Array;
  c: Float64Array;
  fy: Float64Array;
  fat: Float32Array;
  broken: Uint8Array;
  buckled: Uint8Array;
  brokenCount = 0;
  topoDirty = true;
  sendTopo = true;
  maxDeform = 0;
  ctl: Controls = defaultControls();
  eng: Engine[];
  tanks: Tank[];
  gearOk: boolean[];
  gearComp: number[];
  gearPos = 1;
  flapPos = 0;
  spoilPos = 0;
  elev = 0;
  ail = 0;
  rud = 0;
  steer = 0;
  trim = 0;
  frame = new Float64Array(12);
  prevFrame = new Float64Array(12);
  omega = [0, 0, 0]; // крен, рыскание, тангаж (тело)
  totalMass = 0;
  g = 1;
  restC = new Float64Array(12);
  nWing = 0;
  overload = [0, 0];
  wingLost = [false, false];
  onGround = false;
  contactSurf = -1;
  stall = false;
  crashed = false;
  hardHit = 0;
  hitTime = -10;
  exploded = 0;
  fire = 0;
  flood = 0;
  inWater = false;
  calm = 0;
  sleeping = false;
  age = 0;
  cx = 0; cy = 0; cz = 0; rad = 10;
  vx = 0; vy = 0; vz = 0;
  links: number[][];
  hit: Uint8Array;
  cuts = 0;
  lastCut = -10;
  stationOf: Int16Array;
  isFus: Uint8Array;

  constructor(req: SpawnReq, dt: number) {
    this.id = req.id;
    this.sp = specById(req.spec);
    const st = (this.st = buildStructure(this.sp));
    const n = (this.n = st.n);
    this.pos = new Float64Array(n * 3);
    this.vel = new Float64Array(n * 3);
    this.frc = new Float64Array(n * 3);
    this.mass = Float64Array.from(st.mass);
    this.dryMass = Float64Array.from(st.mass);
    this.inv = new Float64Array(n);
    this.soot = new Float32Array(n);
    this.comp = new Int32Array(n);
    this.isFus = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.isFus[i] = st.group[i] === G.FUS ? 1 : 0;
    const fuel = clamp(req.fuel, 0, 1) * this.sp.fuelCap;
    this.tanks = st.tanks.map((t) => ({ fuel: (fuel * t.cap) / this.sp.fuelCap, leak: 0, damage: 0, fire: 0 }));
    this.updateMass();
    this.eng = this.sp.engines.map(() => ({ rpm: 0.22, temp: 0.3, damaged: 0, failed: false, fire: 0, spin: 0 }));
    this.gearOk = st.gear.map(() => true);
    this.gearComp = st.gear.map(() => 0);
    this.stationOf = new Int16Array(n).fill(-1);
    for (const g of [G.WING_L, G.WING_R]) {
      let c = 0;
      for (let i = 0; i < n; i++) if (st.group[i] === g) this.stationOf[i] = Math.floor(c++ / 6);
    }
    this.hit = new Uint8Array(n);
    this.links = Array.from({ length: n }, () => []);
    st.ba.forEach((a, k) => { this.links[a].push(k); this.links[st.bb[k]].push(k); });

    const nb = st.ba.length;
    this.L0 = new Float64Array(nb);
    this.Li = new Float64Array(nb);
    this.k = new Float64Array(nb);
    this.c = new Float64Array(nb);
    this.fy = new Float64Array(nb);
    this.fat = new Float32Array(nb);
    this.broken = new Uint8Array(nb);
    this.buckled = new Uint8Array(nb);
    const deg = new Float64Array(n);
    for (let b = 0; b < nb; b++) { deg[st.ba[b]]++; deg[st.bb[b]]++; }
    for (let b = 0; b < nb; b++) {
      const a = st.ba[b], d = st.bb[b];
      const L = Math.hypot(st.pos[a * 3] - st.pos[d * 3], st.pos[a * 3 + 1] - st.pos[d * 3 + 1], st.pos[a * 3 + 2] - st.pos[d * 3 + 2]);
      this.L0[b] = this.Li[b] = Math.max(0.02, L);
      // жёсткость из условия устойчивости полунеявного Эйлера: Σk·dt²/m < 2
      this.k[b] = (0.45 * Math.min(st.mass[a] / deg[a], st.mass[d] / deg[d])) / (dt * dt);
      const mred = 1 / (1 / st.mass[a] + 1 / st.mass[d]);
      this.c[b] = 0.55 * Math.sqrt(this.k[b] * mred);
      const aY = this.sp.id === 'falcon' ? 340 : this.sp.id === 'sparrow' ? 190 : 230;
      this.fy[b] = Math.min(st.mass[a], st.mass[d]) * aY * YIELD_MUL[st.role[b]];
    }

    // размещение в мире
    const h = req.heading;
    const fx = Math.cos(h), fz = Math.sin(h);
    const ground = req.alt === null ? Math.max(groundHeight(req.x, req.z), waterLevel(req.x, req.z), bridgeDeck(req.x, 30, req.z)) : 0;
    const y0 = req.alt === null ? ground - st.groundY + 0.02 : req.alt;
    let slope = 0;
    if (req.alt === null) slope = Math.atan2(groundHeight(req.x + fx * 6, req.z + fz * 6) - groundHeight(req.x - fx * 6, req.z - fz * 6), 12) * 0.9;
    const cs = Math.cos(slope), sn = Math.sin(slope);
    for (let i = 0; i < n; i++) {
      const bx = st.pos[i * 3], by = st.pos[i * 3 + 1], bz = st.pos[i * 3 + 2];
      const x = (bx - st.cgx) * cs - by * sn + st.cgx;
      const y = (bx - st.cgx) * sn + by * cs;
      this.pos[i * 3] = req.x + fx * x - fz * bz;
      this.pos[i * 3 + 1] = y0 + y;
      this.pos[i * 3 + 2] = req.z + fz * x + fx * bz;
      this.vel[i * 3] = fx * req.speed;
      this.vel[i * 3 + 2] = fz * req.speed;
    }
    this.ctl.throttle = req.throttle;
    this.ctl.gear = req.gear || !this.sp.retract;
    this.ctl.flaps = req.flaps;
    this.ctl.parkBrake = req.alt === null && req.speed === 0;
    this.gearPos = this.ctl.gear ? 1 : 0;
    this.flapPos = req.flaps;
    for (const e of this.eng) e.rpm = 0.22 + 0.78 * req.throttle;
    if (req.parked) { this.sleeping = true; for (const e of this.eng) e.rpm = 0; }
    this.vx = fx * req.speed; this.vz = fz * req.speed;
    bodyFrame(st.ref, this.pos, null, 0, this.frame);
    bodyFrame(st.ref, st.pos, null, 0, this.restC);
    this.prevFrame.set(this.frame);
    this.bounds();
  }

  updateMass() {
    this.mass.set(this.dryMass);
    this.st.tanks.forEach((t, i) => {
      const per = this.tanks[i].fuel / t.nodes.length;
      for (const n of t.nodes) this.mass[n] += per;
    });
    let m = 0;
    for (let i = 0; i < this.n; i++) { this.inv[i] = 1 / this.mass[i]; m += this.mass[i]; }
    this.totalMass = m;
  }

  bounds() {
    let x = 0, y = 0, z = 0, c = 0, vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.comp[i] !== this.mainComp) continue;
      x += this.pos[i * 3]; y += this.pos[i * 3 + 1]; z += this.pos[i * 3 + 2];
      vx += this.vel[i * 3]; vy += this.vel[i * 3 + 1]; vz += this.vel[i * 3 + 2];
      c++;
    }
    this.cx = x / c; this.cy = y / c; this.cz = z / c;
    this.vx = vx / c; this.vy = vy / c; this.vz = vz / c;
    let r = 0;
    for (let i = 0; i < this.n; i += 3) {
      if (this.comp[i] !== this.mainComp) continue;
      r = Math.max(r, (this.pos[i * 3] - this.cx) ** 2 + (this.pos[i * 3 + 1] - this.cy) ** 2 + (this.pos[i * 3 + 2] - this.cz) ** 2);
    }
    this.rad = Math.sqrt(r) + 3;
  }

  components() {
    const p = this.comp;
    for (let i = 0; i < this.n; i++) p[i] = i;
    const find = (i: number) => {
      while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; }
      return i;
    };
    const { ba, bb } = this.st;
    for (let b = 0; b < ba.length; b++) if (!this.broken[b]) { const a = find(ba[b]), c = find(bb[b]); if (a !== c) p[a] = c; }
    for (let i = 0; i < this.n; i++) p[i] = find(i);
    this.mainComp = p[this.st.cockpit];
    this.topoDirty = false;
    this.sendTopo = true;
    for (let side = 0; side < 2; side++) {
      const sec = this.st.aero.filter((a) => a.kind === 'wing' && a.side === (side ? 1 : -1));
      const lost = sec.filter((a) => p[a.le[1]] !== this.mainComp).length;
      if (lost > sec.length * 0.4) this.wingLost[side] = true;
    }
  }
}

export class Sim {
  bodies = new Map<number, Body>();
  events: SimEvent[] = [];
  rate = 1200;
  dt = 1 / 1200;
  time = 0;
  weather: Weather = { windX: 0, windZ: 0, gust: 0 };
  brokenTrees = new Set<number>();
  private treeHp = new Map<number, number>();
  private rnd = mulberry(12345);
  private evCool = new Map<string, number>();
  private tick = 0;
  playerId = 1;
  private stressOn = false;

  setRate(r: number) { this.rate = r; this.dt = 1 / r; }

  spawn(req: SpawnReq) {
    const b = new Body(req, this.dt);
    b.components();
    this.bodies.set(req.id, b);
    return b;
  }

  remove(id: number) { this.bodies.delete(id); }
  clear() { this.bodies.clear(); this.events = []; this.brokenTrees.clear(); this.treeHp.clear(); }

  private emit(e: SimEvent, key?: string, cool = 0.1) {
    if (key) {
      if ((this.evCool.get(key) ?? -1) > this.time) return;
      this.evCool.set(key, this.time + cool);
    }
    if (this.events.length < 200) this.events.push(e);
  }

  advance(seconds: number) {
    const steps = Math.min(Math.ceil(this.rate * 0.08), Math.round(seconds * this.rate));
    for (let s = 0; s < steps; s++) this.step();
    return steps;
  }

  step() {
    const dt = this.dt;
    this.time += dt;
    this.tick++;
    const player = this.bodies.get(this.playerId);
    for (const b of this.bodies.values()) {
      if (b.sleeping) continue;
      // дальние самолёты не считаются
      if (player && b !== player && (b.cx - player.cx) ** 2 + (b.cz - player.cz) ** 2 > 9e6) continue;
      this.stepBody(b, dt);
    }
    if (this.bodies.size > 1 && (this.tick & 1) === 0) this.collideBodies();
  }

  private stepBody(b: Body, dt: number) {
    const { pos, frc, mass } = b;
    const n = b.n;
    b.age += dt;
    frc.fill(0);
    const slow = this.tick % 24 === 0;
    if (slow) {
      // перегрузка: удельная сила по фактическому ускорению центра масс
      const ox = b.vx, oy = b.vy, oz = b.vz;
      b.bounds();
      const k = 1 / (24 * dt), U = b.frame;
      const g = ((b.vx - ox) * k * U[6] + ((b.vy - oy) * k + GR) * U[7] + (b.vz - oz) * k * U[8]) / GR;
      if (b.age > 0.1) b.g += (clamp(g, -30, 30) - b.g) * 0.2;
    }

    // ---- система координат и угловые скорости ----
    const F = b.frame;
    b.prevFrame.set(F);
    bodyFrame(b.st.ref, pos, b.comp, b.mainComp, F);
    const P = b.prevFrame;
    let wx = 0, wy = 0, wz = 0;
    for (let a = 3; a < 12; a += 3) {
      wx += P[a + 1] * F[a + 2] - P[a + 2] * F[a + 1];
      wy += P[a + 2] * F[a] - P[a] * F[a + 2];
      wz += P[a] * F[a + 1] - P[a + 1] * F[a];
    }
    wx /= 2 * dt; wy /= 2 * dt; wz /= 2 * dt;
    const sm = Math.min(1, dt * 30);
    b.omega[0] += (clamp(wx * F[3] + wy * F[4] + wz * F[5], -12, 12) - b.omega[0]) * sm;
    b.omega[1] += (clamp(wx * F[6] + wy * F[7] + wz * F[8], -12, 12) - b.omega[1]) * sm;
    b.omega[2] += (clamp(wx * F[9] + wy * F[10] + wz * F[11], -12, 12) - b.omega[2]) * sm;

    this.controls(b, dt);
    this.beams(b, dt);

    // равнодействующая внешних сил, которую получает вся конструкция
    const ext = [0, 0, 0, 0, 0, 0]; // сила, момент относительно центра масс
    let mx = 0, my = 0, mz = 0, mm = 0;
    for (let i = 0; i < n; i++) {
      if (b.comp[i] !== b.mainComp) continue;
      mx += pos[i * 3] * mass[i]; my += pos[i * 3 + 1] * mass[i]; mz += pos[i * 3 + 2] * mass[i]; mm += mass[i];
    }
    mx /= mm; my /= mm; mz /= mm;
    const push = (x: number, y: number, z: number, fx: number, fy: number, fz: number, share: number) => {
      fx *= share; fy *= share; fz *= share;
      ext[0] += fx; ext[1] += fy; ext[2] += fz;
      const rx = x - mx, ry = y - my, rz = z - mz;
      ext[3] += ry * fz - rz * fy; ext[4] += rz * fx - rx * fz; ext[5] += rx * fy - ry * fx;
    };

    this.aero(b, dt, push);
    this.thrust(b, dt, push);
    this.gear(b, push);

    // распределение по массе: a = F/m + α×r
    let ixx = 0, iyy = 0, izz = 0, ixy = 0, ixz = 0, iyz = 0;
    for (let i = 0; i < n; i++) {
      if (b.comp[i] !== b.mainComp) continue;
      const rx = pos[i * 3] - mx, ry = pos[i * 3 + 1] - my, rz = pos[i * 3 + 2] - mz, m = mass[i];
      ixx += m * (ry * ry + rz * rz); iyy += m * (rx * rx + rz * rz); izz += m * (rx * rx + ry * ry);
      ixy -= m * rx * ry; ixz -= m * rx * rz; iyz -= m * ry * rz;
    }
    const c00 = iyy * izz - iyz * iyz, c01 = ixz * iyz - ixy * izz, c02 = ixy * iyz - ixz * iyy;
    const det = ixx * c00 + ixy * c01 + ixz * c02;
    let ax = 0, ay = 0, az = 0;
    if (det > 1e-6) {
      const c11 = ixx * izz - ixz * ixz, c12 = ixy * ixz - ixx * iyz, c22 = ixx * iyy - ixy * ixy;
      ax = clamp((c00 * ext[3] + c01 * ext[4] + c02 * ext[5]) / det, -25, 25);
      ay = clamp((c01 * ext[3] + c11 * ext[4] + c12 * ext[5]) / det, -25, 25);
      az = clamp((c02 * ext[3] + c12 * ext[4] + c22 * ext[5]) / det, -25, 25);
    }
    const lx = ext[0] / mm, ly = ext[1] / mm, lz = ext[2] / mm;
    for (let i = 0; i < n; i++) {
      if (b.comp[i] !== b.mainComp) continue;
      const rx = pos[i * 3] - mx, ry = pos[i * 3 + 1] - my, rz = pos[i * 3 + 2] - mz, m = mass[i];
      frc[i * 3] += m * (lx + ay * rz - az * ry);
      frc[i * 3 + 1] += m * (ly + az * rx - ax * rz);
      frc[i * 3 + 2] += m * (lz + ax * ry - ay * rx);
    }

    // гашение внутренних колебаний относительно движения как твёрдого тела
    if (det > 1e-6) {
      let px = 0, py = 0, pz = 0, hx = 0, hy = 0, hz = 0;
      for (let i = 0; i < n; i++) {
        if (b.comp[i] !== b.mainComp) continue;
        const m = mass[i], vx = b.vel[i * 3], vy = b.vel[i * 3 + 1], vz = b.vel[i * 3 + 2];
        const rx = pos[i * 3] - mx, ry = pos[i * 3 + 1] - my, rz = pos[i * 3 + 2] - mz;
        px += m * vx; py += m * vy; pz += m * vz;
        hx += m * (ry * vz - rz * vy); hy += m * (rz * vx - rx * vz); hz += m * (rx * vy - ry * vx);
      }
      px /= mm; py /= mm; pz /= mm;
      const c11 = ixx * izz - ixz * ixz, c12 = ixy * ixz - ixx * iyz, c22 = ixx * iyy - ixy * ixy;
      const ox = (c00 * hx + c01 * hy + c02 * hz) / det, oy = (c01 * hx + c11 * hy + c12 * hz) / det, oz = (c02 * hx + c12 * hy + c22 * hz) / det;
      const d = Math.min(1, dt * (this.time - b.hitTime < 3 ? 0.6 : 7));
      for (let i = 0; i < n; i++) {
        if (b.comp[i] !== b.mainComp) continue;
        const rx = pos[i * 3] - mx, ry = pos[i * 3 + 1] - my, rz = pos[i * 3 + 2] - mz;
        b.vel[i * 3] += (px + oy * rz - oz * ry - b.vel[i * 3]) * d;
        b.vel[i * 3 + 1] += (py + oz * rx - ox * rz - b.vel[i * 3 + 1]) * d;
        b.vel[i * 3 + 2] += (pz + ox * ry - oy * rx - b.vel[i * 3 + 2]) * d;
      }
    }

    this.integrate(b, dt);

    if (slow) this.damageAndFire(b, dt * 24);
    if (b.topoDirty && this.tick % 6 === 0) b.components();
  }

  private controls(b: Body, dt: number) {
    const c = b.ctl, sp = b.sp;
    const approach = (v: number, t: number, r: number) => v + clamp(t - v, -r * dt, r * dt);
    b.gearPos = approach(b.gearPos, c.gear ? 1 : 0, sp.retract ? 0.28 : 0);
    b.flapPos = approach(b.flapPos, c.flaps, 0.25);
    b.spoilPos = approach(b.spoilPos, c.spoiler ? 1 : 0, 1.5);
    const V = Math.hypot(b.vx, b.vy, b.vz);
    const ref = sp.id === 'falcon' ? 170 : sp.id === 'sparrow' ? 50 : 110;
    const eff = clamp((V * V) / (ref * ref), 0.04, 6);
    const q = b.omega[2], p = b.omega[0], r = -b.omega[1];
    // СДУ: ручка задаёт угловую скорость, рули отклоняются до её достижения
    const F = b.frame;
    const bank = Math.atan2(-F[10], F[7]);
    let qCmd = c.pitch * sp.pitchRate * clamp(V / ref, 0.4, 1.2);
    // координированный разворот: удерживаем высоту в вираже
    if (!b.onGround && Math.abs(bank) < 1.2 && V > 25) qCmd += ((GR / Math.max(V, 40)) * Math.sin(bank) ** 2) / Math.cos(bank);
    const gain = 1 / Math.max(0.35, Math.min(eff, 2.5));
    if (b.onGround || V < ref * 0.45) b.trim *= 1 - dt * 2;
    else b.trim = clamp(b.trim + ((qCmd - q) * 1.6 * gain * dt) / Math.sqrt(sp.pitchRate / 0.2), -0.75, 0.75);
    const kq = (1.7 * gain) / Math.sqrt(sp.pitchRate / 0.2);
    const elev = clamp(b.trim + c.pitch * 0.45 + (qCmd - q) * kq, -1, 1);
    const rollCmd = c.roll * sp.rollRate * clamp(V / ref, 0.3, 1);
    const ail = clamp(c.roll * 0.35 + (rollCmd - p) * (1.1 / Math.max(0.6, sp.rollRate)) * Math.min(1.5, gain), -1, 1);
    const rud = clamp(c.yaw * clamp(1.3 - eff * 0.4, 0.3, 1) - r * 1.6, -1, 1);
    b.elev = approach(b.elev, elev, 4);
    b.ail = approach(b.ail, ail, 5);
    b.rud = approach(b.rud, rud, 3);
    b.steer = approach(b.steer, c.yaw * 0.6 * clamp(1 - V / 45, 0.08, 1), 2);
  }

  private beams(b: Body, dt: number) {
    const { pos, vel, frc, broken, L0, Li, k, c, fy, fat } = b;
    const { ba, bb, role } = b.st;
    const nb = ba.length;
    for (let i = 0; i < nb; i++) {
      if (broken[i]) continue;
      const a = ba[i] * 3, d = bb[i] * 3;
      const dx = pos[d] - pos[a], dy = pos[d + 1] - pos[a + 1], dz = pos[d + 2] - pos[a + 2];
      const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (L < 1e-5) continue;
      const nx = dx / L, ny = dy / L, nz = dz / L;
      const vr = (vel[d] - vel[a]) * nx + (vel[d + 1] - vel[a + 1]) * ny + (vel[d + 2] - vel[a + 2]) * nz;
      let fs = k[i] * (L - L0[i]);
      if (b.buckled[i] && fs < 0) fs *= 0.45; // потеря устойчивости
      const lim = fy[i] * (1 - 0.45 * fat[i]) * (fs < 0 ? 0.8 : 1);
      if (fs > lim || fs < -lim) {
        // пластика: остаточное удлинение
        const sign = fs > 0 ? 1 : -1;
        const excess = (Math.abs(fs) - lim) / (k[i] * (b.buckled[i] && fs < 0 ? 0.45 : 1));
        L0[i] += sign * excess;
        fs = sign * lim;
        const strain = (L0[i] - Li[i]) / Li[i];
        const ad = Math.abs(strain);
        if (ad > b.maxDeform) b.maxDeform = ad;
        if (strain < -0.14) b.buckled[i] = 1;
        const tough = role[i] === Role.Engine ? 2 : role[i] === Role.Pylon ? 0.8 : 1;
        if (strain > 0.13 * tough || strain < -0.45 * tough) this.breakBeam(b, i);
      }
      if (fs > 0.75 * lim || fs < -0.75 * lim) fat[i] = Math.min(1, fat[i] + dt * 0.02);
      const f = fs + c[i] * vr;
      const fx = f * nx, fyy = f * ny, fz = f * nz;
      frc[a] += fx; frc[a + 1] += fyy; frc[a + 2] += fz;
      frc[d] -= fx; frc[d + 1] -= fyy; frc[d + 2] -= fz;
    }
  }

  breakBeam(b: Body, i: number) {
    if (b.broken[i]) return;
    b.broken[i] = 1;
    b.brokenCount++;
    b.topoDirty = true;
    b.sendTopo = true;
    const a = b.st.ba[i] * 3;
    this.emit({ type: 'snap', x: b.pos[a], y: b.pos[a + 1], z: b.pos[a + 2], size: 1, id: b.id }, 'snap' + b.id, 0.12);
  }

  private aero(b: Body, dt: number, push: (x: number, y: number, z: number, fx: number, fy: number, fz: number, s: number) => void) {
    const { pos, vel, frc, mass, comp, soot } = b;
    const sp = b.sp, F = b.frame;
    const alt = Math.max(0, b.cy);
    const rho = 1.225 * Math.exp(-alt / 8500);
    const sound = Math.sqrt(1.4 * 287 * Math.max(216, 288 - 0.0065 * alt));
    const W = this.weather;
    const t = this.time;
    const gustY = W.gust * noise2(t * 0.9, b.cx / 300) * 1.2;
    const windX = W.windX + W.gust * noise2(t * 0.6 + 9, b.cz / 300);
    // морская полоса открыта океану: постоянный боковой ветер
    const sea = RUNWAYS[1];
    const cross = b.cy < 300 && Math.abs(b.cx - sea.x) < 3500 && Math.abs(b.cz - sea.z) < 1500 ? 6 : 0;
    const windZ = W.windZ + cross + W.gust * noise2(t * 0.7 + 31, b.cx / 300);
    const ge = clamp(groundHeight(b.cx, b.cz), 0, 1e4);
    const hb = Math.max(0.02, (b.cy - ge) / sp.span);
    const phi = (16 * hb) ** 2 / (1 + (16 * hb) ** 2);
    const AR = sp.span / ((sp.wing.root + sp.wing.tip) / 2);
    const V0 = Math.hypot(b.vx, b.vy, b.vz);
    const ias = V0 * Math.sqrt(rho / 1.225);
    const flutter = ias > sp.vne * 1.08 ? Math.min(1, (ias / sp.vne - 1.08) * 5) : 0;
    let wingStall = false;
    let liftL = 0, liftR = 0;
    for (const s of b.st.aero) {
      const i0 = s.le[0] * 3, i1 = s.le[1] * 3, j0 = s.te[0] * 3, j1 = s.te[1] * 3;
      const cp = comp[s.le[0]];
      if (comp[s.le[1]] !== cp || comp[s.te[0]] !== cp || comp[s.te[1]] !== cp) continue;
      const main = cp === b.mainComp;
      let cx = (pos[i0] + pos[i1] - pos[j0] - pos[j1]) / 2;
      let cy = (pos[i0 + 1] + pos[i1 + 1] - pos[j0 + 1] - pos[j1 + 1]) / 2;
      let cz = (pos[i0 + 2] + pos[i1 + 2] - pos[j0 + 2] - pos[j1 + 2]) / 2;
      let l = Math.hypot(cx, cy, cz);
      if (l < 0.05) continue;
      cx /= l; cy /= l; cz /= l;
      let sx = (pos[i1] + pos[j1] - pos[i0] - pos[j0]) / 2;
      let sy = (pos[i1 + 1] + pos[j1 + 1] - pos[i0 + 1] - pos[j0 + 1]) / 2;
      let sz = (pos[i1 + 2] + pos[j1 + 2] - pos[i0 + 2] - pos[j0 + 2]) / 2;
      // нормаль: вверх для крыла и стабилизатора, вправо для киля
      if (s.kind !== 'vtail' && s.side < 0) { sx = -sx; sy = -sy; sz = -sz; }
      let nx: number, ny: number, nz: number;
      if (s.kind === 'vtail') { nx = cy * sz - cz * sy; ny = cz * sx - cx * sz; nz = cx * sy - cy * sx; nx = -nx; ny = -ny; nz = -nz; }
      else { nx = sy * cz - sz * cy; ny = sz * cx - sx * cz; nz = sx * cy - sy * cx; }
      l = Math.hypot(nx, ny, nz);
      if (l < 0.01) continue;
      nx /= l; ny /= l; nz /= l;
      if (s.kind === 'vtail' && main && nx * F[9] + ny * F[10] + nz * F[11] < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const vx = (vel[i0] + vel[i1] + vel[j0] + vel[j1]) / 4 - windX;
      const vy = (vel[i0 + 1] + vel[i1 + 1] + vel[j0 + 1] + vel[j1 + 1]) / 4 - gustY;
      const vz = (vel[i0 + 2] + vel[i1 + 2] + vel[j0 + 2] + vel[j1 + 2]) / 4 - windZ;
      const vc = vx * cx + vy * cy + vz * cz;
      const vn = vx * nx + vy * ny + vz * nz;
      const V2 = vc * vc + vn * vn;
      if (V2 < 1) continue;
      const V = Math.sqrt(V2);
      let alpha = Math.atan2(-vn, vc);
      const isW = s.kind === 'wing';
      const AR2 = isW ? AR : s.kind === 'htail' ? 4.5 : 2.2;
      const slope = ((2 * Math.PI * AR2) / (2 + Math.sqrt(4 + AR2 * AR2))) * (sp.id === 'falcon' ? 0.9 : 1);
      let aStall = sp.id === 'falcon' ? 0.45 : 0.27;
      let dCl = 0, dCd = 0;
      if (isW) {
        alpha += (sp.wing.incidence * Math.PI) / 180;
        if (s.flap) { dCl += sp.flapCl * 1.5 * b.flapPos; dCd += 0.09 * b.flapPos; }
        if (main) {
          if (s.aileron) alpha += -s.side * b.ail * 0.14;
          if (s.spoiler) { dCl -= 0.7 * b.spoilPos; dCd += 0.14 * b.spoilPos; }
        }
      } else if (main) {
        if (s.kind === 'htail') alpha += -b.elev * 0.3;
        else alpha += -b.rud * 0.2;
        aStall += 0.08;
      }
      const stallA = aStall + (isW ? 0 : 0.05);
      // нижняя часть крыла у кончиков срывается позже (крутка)
      const sA = stallA + (isW ? s.e0 * 0.05 : 0);
      const M = V / sound;
      const pg = 1 / Math.sqrt(1 - Math.min(M, 0.75) ** 2 * 0.6);
      let cl = slope * alpha * pg;
      let cd = sp.cd0 * (isW ? 0.8 : 0.6);
      const over = Math.abs(alpha) - sA;
      if (over > 0) {
        const flat = Math.sin(2 * alpha) * 0.95;
        const peak = Math.sign(alpha) * slope * sA * pg;
        const k = clamp(over / 0.12, 0, 1);
        cl = peak * (1 - k) + flat * k;
        cd += 1.7 * Math.sin(alpha) ** 2 * k;
        if (isW && main && V > 12) wingStall = true;
      }
      cl += dCl;
      const clm = isW ? sp.clMax + dCl : 1.4;
      cl = clamp(cl, -clm * 1.05, clm * 1.05);
      cd += (cl * cl) / (Math.PI * 0.8 * AR2) * (isW ? phi : 1) + dCd;
      const mcr = sp.id === 'falcon' ? 0.95 : sp.id === 'sparrow' ? 0.6 : 0.82;
      if (M > mcr) cd += Math.min(sp.id === 'falcon' ? 0.035 : 0.09, (M - mcr) ** 2 * 2);
      const q = 0.5 * rho * V2 * s.area * (1 - soot[s.le[0]] * 0.25);
      const lc = -vn / V, ln = vc / V;
      const dc = -vc / V, dn = -vn / V;
      let fx = q * (cl * (cx * lc + nx * ln) + cd * (cx * dc + nx * dn));
      let fy = q * (cl * (cy * lc + ny * ln) + cd * (cy * dc + ny * dn));
      let fz = q * (cl * (cz * lc + nz * ln) + cd * (cz * dc + nz * dn));
      if (flutter > 0 && s.e1 > 0.7) {
        const osc = Math.sin(this.time * 55 + s.side) * flutter * q * 2.2;
        fx += nx * osc; fy += ny * osc; fz += nz * osc;
        if (this.rnd() < dt * flutter * 1.5) this.breakRandomNear(b, s.le[1], 3);
      }
      if (isW && main) {
        const lift = fx * F[6] + fy * F[7] + fz * F[8];
        if (s.side < 0) liftL += lift; else liftR += lift;
      }
      // местная часть силы
      const local = main ? LOCAL : 1;
      const na = s.apply.length;
      for (const id of s.apply) {
        if (comp[id] !== cp) continue;
        const lim = mass[id] * 500;
        const gx = clamp((fx * local) / na, -lim, lim), gy = clamp((fy * local) / na, -lim, lim), gz = clamp((fz * local) / na, -lim, lim);
        frc[id * 3] += gx; frc[id * 3 + 1] += gy; frc[id * 3 + 2] += gz;
      }
      if (main) {
        // точка приложения — четверть хорды
        const px = (pos[i0] + pos[i1]) * 0.375 + (pos[j0] + pos[j1]) * 0.125;
        const py = (pos[i0 + 1] + pos[i1 + 1]) * 0.375 + (pos[j0 + 1] + pos[j1 + 1]) * 0.125;
        const pz = (pos[i0 + 2] + pos[i1 + 2]) * 0.375 + (pos[j0 + 2] + pos[j1 + 2]) * 0.125;
        push(px, py, pz, fx, fy, fz, 1 - local);
      }
    }
    b.stall = wingStall && !b.onGround;

    // перегрузка крыла: изгиб и разрушение у корня по фактической нагрузке
    const W0 = b.totalMass * GR;
    const lifts = [liftL, liftR];
    for (let side = 0; side < 2; side++) {
      if (b.wingLost[side]) continue;
      const nz = Math.abs(lifts[side] * 2) / W0;
      if (nz > sp.gUlt) {
        b.overload[side] += (nz / sp.gUlt - 1) * dt * 5;
        if (b.overload[side] > 0.25) this.bendWing(b, side ? 1 : -1, dt);
        if (b.overload[side] > 1) this.breakWing(b, side ? 1 : -1, 'Крыло разрушено перегрузкой');
      } else b.overload[side] = Math.max(0, b.overload[side] - dt * 0.05);
    }

    // сопротивление фюзеляжа
    const vx = b.vx - windX, vy = b.vy, vz = b.vz - windZ;
    const vf = vx * F[3] + vy * F[4] + vz * F[5];
    const vu = vx * F[6] + vy * F[7] + vz * F[8];
    const vr = vx * F[9] + vy * F[10] + vz * F[11];
    const front = Math.PI * sp.fr * sp.fr;
    const gearD = sp.retract ? b.gearPos * front * 0.25 : front * 0.15;
    const df = -0.5 * rho * Math.abs(vf) * vf * (front * (sp.id === 'falcon' ? 0.13 : 0.12) + gearD * 0.5);
    const du = -0.5 * rho * Math.abs(vu) * vu * sp.fr * sp.length * 0.7;
    const dr = -0.5 * rho * Math.abs(vr) * vr * sp.fr * sp.length * 0.45;
    push(b.cx, b.cy, b.cz, F[3] * df + F[6] * du + F[9] * dr, F[4] * df + F[7] * du + F[10] * dr, F[5] * df + F[8] * du + F[11] * dr, 1);
    // аэродинамическое демпфирование рыскания и крена фюзеляжем
    const damp = 0.5 * rho * Math.max(V0, 1) * sp.fr * sp.length ** 3 * 0.012;
    const rr = -b.omega[1] * damp / sp.length;
    push(b.cx + F[3] * sp.length, b.cy + F[4] * sp.length, b.cz + F[5] * sp.length, -F[9] * rr, -F[10] * rr, -F[11] * rr, 1);
    push(b.cx, b.cy, b.cz, F[9] * rr, F[10] * rr, F[11] * rr, 1);
  }

  private breakRandomNear(b: Body, node: number, count: number) {
    const { ba, bb } = b.st;
    const start = Math.floor(this.rnd() * ba.length);
    for (let k = 0; k < ba.length && count > 0; k++) {
      const i = (start + k) % ba.length;
      if (!b.broken[i] && (ba[i] === node || bb[i] === node)) { this.breakBeam(b, i); count--; }
    }
  }

  private wingRootBeams(b: Body, side: number, fn: (i: number) => void, station = 1) {
    const g = side < 0 ? G.WING_L : G.WING_R;
    const { ba, bb, group } = b.st;
    for (let i = 0; i < ba.length; i++) {
      if (b.broken[i]) continue;
      const a = ba[i], c = bb[i];
      const oa = group[a] === g && b.stationOf[a] >= station;
      const oc = group[c] === g && b.stationOf[c] >= station;
      if (oa !== oc && group[a] < G.HT_L && group[c] < G.HT_L) fn(i);
    }
  }

  private bendWing(b: Body, side: number, dt: number) {
    this.wingRootBeams(b, side, (i) => {
      const a = b.st.ba[i], c = b.st.bb[i];
      const up = (b.st.pos[a * 3 + 1] + b.st.pos[c * 3 + 1]) / 2 - b.sp.wing.y;
      b.L0[i] *= 1 + (up > 0 ? -1 : 1) * dt * 0.035;
      b.maxDeform = Math.max(b.maxDeform, 0.02);
    });
  }

  breakWing(b: Body, side: number, why: string, station = 1) {
    this.wingRootBeams(b, side, (i) => this.breakBeam(b, i), station);
    b.wingLost[side < 0 ? 0 : 1] = true;
    b.crashed = true;
    b.hitTime = this.time;
    this.emit({ type: 'crunch', x: b.cx, y: b.cy, z: b.cz, size: 8, id: b.id });
    this.emit({ type: 'message', x: b.cx, y: b.cy, z: b.cz, size: 1, id: b.id, text: why });
    const t = b.tanks[side < 0 ? 0 : 1];
    t.damage = Math.max(t.damage, 0.6);
  }

  private thrust(b: Body, dt: number, push: (x: number, y: number, z: number, fx: number, fy: number, fz: number, s: number) => void) {
    const sp = b.sp, { pos, frc, mass, comp } = b;
    const alt = Math.max(0, b.cy);
    const rho = 1.225 * Math.exp(-alt / 8500);
    const V = Math.hypot(b.vx, b.vy, b.vz);
    let fuel = 0;
    for (const t of b.tanks) fuel += t.fuel;
    b.st.engines.forEach((es, idx) => {
      const e = b.eng[idx], spec = sp.engines[idx];
      const c0 = comp[es.nodes[8]];
      const attached = c0 === b.mainComp;
      const run = !e.failed && fuel > 0.01 && attached && !b.inWater;
      const target = run ? 0.22 + 0.78 * b.ctl.throttle * (1 - e.damaged * 0.6) : attached ? clamp(V / 400, 0, 0.18) : 0;
      const tau = spec.type === 'prop' ? 0.6 : spec.type === 'mil' ? 1.1 : sp.id === 'titan' ? 3 : 2.1;
      e.rpm += (target - e.rpm) * Math.min(1, dt / tau);
      e.spin = (e.spin + e.rpm * dt * (spec.type === 'prop' ? 260 : 190)) % (Math.PI * 200);
      const heat = run ? 0.3 + e.rpm * 0.5 + e.damaged * 0.6 + e.fire : 0.1;
      e.temp += (heat - e.temp) * dt * 0.08;
      if (!run && !(e.rpm > 0.3)) return;
      let T: number;
      if (spec.type === 'prop') T = Math.min(sp.thrust, (sp.power! * 0.82 * e.rpm ** 3) / Math.max(V, 8)) * (rho / 1.225);
      else {
        T = sp.thrust * Math.max(0, (e.rpm * e.rpm - 0.048) / 0.952 * 0.96 + 0.035) * Math.pow(rho / 1.225, 0.75);
        if (spec.type === 'fan') T *= 1 - 0.3 * Math.min(V / 300, 1);
        else if (b.ctl.throttle > 0.92) T *= 1 + (sp.ab! - 1) * clamp((b.ctl.throttle - 0.92) / 0.08, 0, 1) * clamp((e.rpm - 0.85) / 0.12, 0, 1);
      }
      if (!run) return;
      // расход топлива
      const burn = sp.sfc * (0.06 + 0.94 * (T / sp.thrust)) * dt;
      const tank = b.tanks[spec.z < 0 ? 0 : spec.z > 0 ? 1 : 2];
      const src = tank.fuel > burn ? tank : b.tanks.find((t) => t.fuel > burn) ?? tank;
      src.fuel = Math.max(0, src.fuel - burn);
      // направление по самому двигателю: оторванный тянет туда, куда смотрит
      let fx = 0, fy = 0, fz = 0, px = 0, py = 0, pz = 0;
      for (let k = 0; k < 4; k++) {
        const f = es.front[k] * 3, r = es.rear[k] * 3;
        fx += pos[f] - pos[r]; fy += pos[f + 1] - pos[r + 1]; fz += pos[f + 2] - pos[r + 2];
        px += pos[f] + pos[r]; py += pos[f + 1] + pos[r + 1]; pz += pos[f + 2] + pos[r + 2];
      }
      const l = Math.hypot(fx, fy, fz) || 1;
      fx = (fx / l) * T; fy = (fy / l) * T; fz = (fz / l) * T;
      const local = LOCAL * 0.5;
      for (const id of es.nodes) {
        const lim = mass[id] * 80;
        frc[id * 3] += clamp((fx * local) / es.nodes.length, -lim, lim);
        frc[id * 3 + 1] += clamp((fy * local) / es.nodes.length, -lim, lim);
        frc[id * 3 + 2] += clamp((fz * local) / es.nodes.length, -lim, lim);
      }
      push(px / 8, py / 8, pz / 8, fx, fy, fz, 1 - local);
    });
  }

  private gear(b: Body, push: (x: number, y: number, z: number, fx: number, fy: number, fz: number, s: number) => void) {
    const { pos, vel, frc, st, frame: F, comp } = b;
    let grounded = false;
    st.gear.forEach((g, gi) => {
      b.gearComp[gi] = 0;
      if (!b.gearOk[gi] || b.gearPos < 0.93) return;
      // крепление: среднее узлов + смещение в осях самолёта
      let ax = 0, ay = 0, az = 0, rx = 0, ry = 0, rz = 0, vx = 0, vy = 0, vz = 0, cnt = 0;
      const c0 = comp[g.attach[0]];
      for (const i of g.attach) {
        if (comp[i] !== c0) continue;
        ax += pos[i * 3]; ay += pos[i * 3 + 1]; az += pos[i * 3 + 2];
        rx += st.pos[i * 3]; ry += st.pos[i * 3 + 1]; rz += st.pos[i * 3 + 2];
        vx += vel[i * 3]; vy += vel[i * 3 + 1]; vz += vel[i * 3 + 2];
        cnt++;
      }
      if (c0 !== b.mainComp || cnt < g.attach.length * 0.5) { this.breakGear(b, gi); return; }
      const ox = g.top[0] - rx / cnt, oy = g.top[1] - ry / cnt, oz = g.top[2] - rz / cnt;
      const tx = ax / cnt + F[3] * ox + F[6] * oy + F[9] * oz;
      const ty = ay / cnt + F[4] * ox + F[7] * oy + F[10] * oz;
      const tz = az / cnt + F[5] * ox + F[8] * oy + F[11] * oz;
      const uy = F[7];
      if (uy < 0.35) return;
      let bx = tx - F[6] * g.len, bz = tz - F[8] * g.len;
      const by = ty - uy * g.len;
      let h = Math.max(groundHeight(bx, bz), bridgeDeck(bx, ty, bz));
      if (by > h + 0.05) return;
      const surf = bridgeDeck(bx, ty, bz) > -1e8 ? Surf.Concrete : surfaceAt(bx, bz, h);
      if (surf === Surf.Water) return;
      if (surf === Surf.Mud) h -= 0.38;
      else if (surf === Surf.Grass || surf === Surf.Dirt) h += noise2(bx / 2.3, bz / 2.3) * 0.035;
      const compLen = (h - by) / uy;
      if (compLen <= 0) return;
      b.gearComp[gi] = compLen;
      grounded = true;
      b.contactSurf = surf;
      // скорость точки крепления
      const vAx = vx / cnt, vAy = vy / cnt, vAz = vz / cnt;
      let N = g.k * compLen - g.c * vAy;
      if (N < 0) N = 0;
      if (compLen > g.len * 0.55) N += g.k * 4 * (compLen - g.len * 0.55);
      const vlim = b.sp.id === 'falcon' ? 6.5 : b.sp.id === 'sparrow' ? 5 : 4.6;
      if (N > g.fmax || compLen > g.len * 0.75 || (-vAy > vlim && compLen > 0.02)) {
        this.breakGear(b, gi);
        return;
      }
      if (-vAy > 0.7) this.emit({ type: 'touchdown', x: bx, y: h, z: bz, size: -vAy, id: b.id }, 'td' + b.id + gi, 0.8);
      // направление колеса
      const steer = g.steer ? b.steer : 0;
      let fx = F[3] * Math.cos(steer) + F[9] * Math.sin(steer), fz = F[5] * Math.cos(steer) + F[11] * Math.sin(steer);
      const l = Math.hypot(fx, fz) || 1;
      fx /= l; fz /= l;
      const sx = -fz, sz = fx;
      const vlong = vAx * fx + vAz * fz;
      // боковая скорость с учётом вращения вокруг вертикали
      const vlat = vAx * sx + vAz * sz;
      const mshare = g.k * g.comp0 / GR;
      const parked = b.ctl.parkBrake && b.ctl.throttle < 0.3;
      const brake = parked ? 1 : g.steer ? 0 : b.ctl.brake;
      const mu = MU[surf];
      const latMax = mu * N;
      const Fl = clamp(-vlat * mshare * (parked ? 40 : 6), -latMax, latMax);
      let resist = ROLL[surf] * N + brake * mu * 0.75 * N;
      if (surf === Surf.Mud) resist += N * 0.06 * Math.min(Math.abs(vlong), 8);
      const Fr = -clamp(vlong * mshare * (parked ? 60 : 8), -resist, resist);
      if (Math.abs(vlong) > 25 && (brake > 0.3 || Math.abs(vlat) > 2))
        this.emit({ type: 'dust', x: bx, y: h, z: bz, size: surf === Surf.Concrete ? 1 : 2, id: b.id }, 'sk' + b.id + gi, 0.05);
      else if (surf !== Surf.Concrete && Math.abs(vlong) > 12)
        this.emit({ type: 'dust', x: bx, y: h, z: bz, size: 2, id: b.id }, 'du' + b.id + gi, 0.12);
      const Fx = sx * Fl + fx * Fr, Fz = sz * Fl + fz * Fr;
      const local = 0.08;
      for (const i of g.attach) {
        frc[i * 3] += (Fx * local) / cnt; frc[i * 3 + 1] += (N * local) / cnt; frc[i * 3 + 2] += (Fz * local) / cnt;
      }
      push(bx, by + compLen, bz, Fx, N, Fz, 1 - local);
    });
    b.onGround = grounded;
  }

  breakGear(b: Body, gi: number) {
    if (!b.gearOk[gi]) return;
    b.gearOk[gi] = false;
    b.sendTopo = true;
    const g = b.st.gear[gi];
    const i = g.attach[0] * 3;
    this.emit({ type: 'gearbreak', x: b.pos[i], y: b.pos[i + 1] - g.len * 0.6, z: b.pos[i + 2], size: g.wr, id: b.id, vx: b.vx, vy: 3, vz: b.vz });
    this.emit({ type: 'message', x: b.pos[i], y: b.pos[i + 1], z: b.pos[i + 2], size: 1, id: b.id, text: 'Стойка шасси сломана!' });
    // удар передаётся в конструкцию
    for (const n of g.attach) b.vel[n * 3 + 1] -= 0.6;
  }

  private integrate(b: Body, dt: number) {
    const { pos, vel, frc, inv, mass, st } = b;
    const n = b.n;
    let maxV = 0, contact = false, wet = false;
    const nearGround = b.cy - b.rad < groundHeight(b.cx, b.cz) + b.sp.span * 0.5 + 60 || b.brokenCount > 0;
    const forest = nearGround && forestDensity(b.cx, b.cz) + forestDensity(b.cx + 60, b.cz) + forestDensity(b.cx - 60, b.cz) > 0.01;
    const builds: Building[] = [];
    for (const bd of BUILDINGS)
      if (Math.abs(bd.x - b.cx) < bd.w / 2 + b.rad && Math.abs(bd.z - b.cz) < bd.d / 2 + b.rad) builds.push(bd);
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const im = inv[i] * dt;
      let vx = vel[i3] + frc[i3] * im;
      let vy = vel[i3 + 1] + frc[i3 + 1] * im - GR * dt;
      let vz = vel[i3 + 2] + frc[i3 + 2] * im;
      // защита от «взрыва» физики
      let v2 = vx * vx + vy * vy + vz * vz;
      if (!(v2 < 490000)) {
        if (v2 !== v2) { vx = b.vx; vy = b.vy; vz = b.vz; }
        else { const k = 700 / Math.sqrt(v2); vx *= k; vy *= k; vz *= k; }
        v2 = vx * vx + vy * vy + vz * vz;
      }
      let x = pos[i3] + vx * dt, y = pos[i3 + 1] + vy * dt, z = pos[i3 + 2] + vz * dt;
      if (nearGround) {
        const gh = groundHeight(x, z);
        const deck = bridgeDeck(x, y + 0.5, z);
        const h = Math.max(gh, deck);
        const wl = deck > gh ? -1e9 : waterLevel(x, z);
        if (wl > h && y < wl) {
          // вода: сопротивление и выталкивающая сила
          wet = true;
          const sub = Math.min(1, (wl - y) / 0.9);
          const buoy = (b.isFus[i] ? 1.55 : 0.85) * (1 - b.flood * 0.75);
          vy += GR * buoy * sub * dt;
          const sp = Math.sqrt(v2);
          const drag = 1 / (1 + (0.09 * sp + 0.9) * sub * dt);
          vx *= drag; vz *= drag; vy *= drag;
          if (sp > 9) {
            this.emit({ type: 'splash', x, y: wl, z, size: Math.min(sp, 90), id: b.id }, 'sp' + b.id, 0.06);
            if (sp > 40) this.impact(b, i, sp * 0.45, false, x, y, z);
          }
        }
        if (y < h) {
          const e = 1.0;
          let nx = -(groundHeight(x + e, z) - gh) / e, nz = -(groundHeight(x, z + e) - gh) / e, ny = 1;
          if (deck > gh) { nx = 0; nz = 0; }
          const nl = Math.hypot(nx, ny, nz);
          nx /= nl; ny /= nl; nz /= nl;
          const vn = vx * nx + vy * ny + vz * nz;
          const surf = deck > gh ? Surf.Concrete : surfaceAt(x, z, gh);
          if (vn < 0) {
            const jn = -vn * 1.02;
            vx += nx * jn; vy += ny * jn; vz += nz * jn;
            const vt = Math.hypot(vx, vy, vz);
            const soft = surf === Surf.Mud ? 3 : 1;
            const dv = Math.min(vt, MU[surf] * jn * soft + (surf === Surf.Mud ? 6 * dt * Math.min(vt, 20) : 0));
            if (vt > 1e-6) { const k = 1 - dv / vt; vx *= k; vy *= k; vz *= k; }
            contact = true;
            b.contactSurf = surf;
            if (-vn > 3.5 || vt > 12) this.impact(b, i, -vn, vt > 18 && (surf === Surf.Concrete || surf === Surf.Rock || surf === Surf.Road), x, h, z, vt, surf);
          }
          y = surf === Surf.Mud ? Math.max(y, h - 0.45) : h;
        }
        // здания
        for (const bd of builds) {
          const base = bd.y ?? (bd.y = groundHeight(bd.x, bd.z));
          const px = x - bd.x, pz = z - bd.z;
          const ox = bd.w / 2 - Math.abs(px), oz = bd.d / 2 - Math.abs(pz), oy = base + bd.h - y;
          if (ox > 0 && oz > 0 && oy > 0 && y > base - 1) {
            const sp = Math.sqrt(v2);
            if (oy < ox && oy < oz) { y += oy; if (vy < 0) vy = 0; vx *= 0.99; vz *= 0.99; }
            else if (ox < oz) { x += Math.sign(px) * ox; if (vx * px < 0) { if (Math.abs(vx) > 6) this.impact(b, i, Math.abs(vx), true, x, y, z, sp); vx *= -0.05; } }
            else { z += Math.sign(pz) * oz; if (vz * pz < 0) { if (Math.abs(vz) > 6) this.impact(b, i, Math.abs(vz), true, x, y, z, sp); vz *= -0.05; } }
            contact = true;
          }
        }
        // деревья
        if (forest && ((i + this.tick) & 1) === 0 && y < gh + 26) {
          const ci = Math.floor(x / TREE_CELL), cj = Math.floor(z / TREE_CELL);
          const fx = x / TREE_CELL - ci, fz = z / TREE_CELL - cj;
          for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) {
            const t = treeAt(ci + a * (fx < 0.5 ? -1 : 1), cj + c * (fz < 0.5 ? -1 : 1));
            if (!t || y > t.y + t.h || this.brokenTrees.has(t.id)) continue;
            const dx = x - t.x, dz = z - t.z, d2 = dx * dx + dz * dz;
            if (t.type === 2) {
              if (d2 < 2.5 && y < t.y + 2) { vx *= 1 - dt * 3; vz *= 1 - dt * 3; }
              continue;
            }
            const r = t.r + Math.min(0.9, st.radius[i] * 0.8);
            if (d2 > r * r) {
              // крона тормозит
              if (d2 < 9 && y > t.y + t.h * 0.35) { vx *= 1 - dt * 1.2; vz *= 1 - dt * 1.2; }
              continue;
            }
            const d = Math.sqrt(d2) || 0.01;
            const nx = dx / d, nz = dz / d;
            const vn = vx * nx + vz * nz;
            if (vn < 0) {
              const cap = t.h * t.h * t.h * 2.2;
              let hp = this.treeHp.get(t.id) ?? cap;
              hp -= mass[i] * -vn * 1.6;
              this.treeHp.set(t.id, hp);
              vx -= vn * nx; vz -= vn * nz;
              if (-vn > 4) this.impact(b, i, -vn, false, x, y, z, -vn);
              if (hp <= 0) {
                this.brokenTrees.add(t.id);
                this.emit({ type: 'tree', x: t.x, y: t.y, z: t.z, size: t.h, id: t.id, vx: -nx, vz: -nz });
              }
              contact = true;
            }
            x = t.x + nx * r; z = t.z + nz * r;
          }
        }
      }
      pos[i3] = x; pos[i3 + 1] = y; pos[i3 + 2] = z;
      vel[i3] = vx; vel[i3 + 1] = vy; vel[i3 + 2] = vz;
      if (v2 > maxV) maxV = v2;
    }
    b.inWater = wet;
    if (wet) {
      b.contactSurf = Surf.Water;
      if (b.brokenCount > 0 || b.maxDeform > 0.03) b.flood = Math.min(1, b.flood + dt * 0.05);
      else b.flood = Math.min(1, b.flood + dt * 0.006);
    }
    if (contact) b.onGround = true;
    // засыпание неподвижных
    if (maxV < 0.0025 && b.ctl.throttle < 0.01 && b.fire <= 0 && b.id !== this.playerId) {
      b.calm += dt;
      if (b.calm > 2) b.sleeping = true;
    } else b.calm = 0;
  }

  private impact(b: Body, i: number, speed: number, spark: boolean, x: number, y: number, z: number, total = speed, surf = -1) {
    if (speed > b.hardHit) b.hardHit = speed;
    if (speed > 7) {
      if (speed > 12) { b.crashed = true; b.hitTime = this.time; }
      this.emit({ type: 'crunch', x, y, z, size: Math.min(speed, 80), id: b.id }, 'cr' + b.id, 0.09);
      if (surf === Surf.Grass || surf === Surf.Dirt || surf === Surf.Sand || surf === Surf.Mud)
        this.emit({ type: 'dust', x, y, z, size: Math.min(8, speed / 4), id: b.id }, 'id' + b.id, 0.04);
    } else if (total > 12 && surf >= 0 && surf !== Surf.Concrete && surf !== Surf.Road)
      this.emit({ type: 'dust', x, y, z, size: 2, id: b.id }, 'id' + b.id, 0.05);
    if (spark && total > 15) this.emit({ type: 'spark', x, y, z, size: Math.min(total, 80), id: b.id, vx: b.vx, vy: 2, vz: b.vz }, 'sk' + b.id, 0.04);
    const grp = b.st.group[i];
    // высокоскоростной удар рвёт связи ударившегося узла
    const hard = speed + (surf === Surf.Water ? 0 : total * 0.12);
    if (hard > 34 && !b.hit[i]) {
      b.hit[i] = 1;
      const p = Math.min(0.85, (hard - 34) / 110);
      const { ba, bb } = b.st;
      for (const k of b.links[i]) if (!b.broken[k] && this.rnd() < p * (ba[k] === i || bb[k] === i ? 1 : 0)) this.breakBeam(b, k);
      // расколоть конструкцию по плоскости рядом с местом удара
      if (hard > 55 && this.time - b.lastCut > 0.12 && b.cuts < (hard > 95 ? 4 : 2) && this.rnd() < 0.3) this.cut(b, i);
    }
    if (grp >= G.ENG && speed > 9) {
      if (speed > 17) {
        const { ba, bb, group } = b.st;
        for (let k = 0; k < ba.length; k++) if (!b.broken[k] && (group[ba[k]] === grp) !== (group[bb[k]] === grp)) this.breakBeam(b, k);
      }
      const e = b.eng[grp - G.ENG];
      e.damaged = Math.min(1, e.damaged + speed / 60);
      if (e.damaged > 0.7) e.failed = true;
    }
    // повреждение баков и поджиг
    for (let t = 0; t < b.st.tanks.length; t++) {
      const tk = b.tanks[t];
      if (speed < 13 && !(spark && total > 30)) break;
      if (!b.st.tanks[t].nodes.includes(i) && !(t === 2 && b.isFus[i] && speed > 25)) continue;
      tk.damage = Math.min(1, tk.damage + (speed > 13 ? (speed - 13) / 45 : 0.01));
      this.tryIgnite(b, t, speed, spark, x, y, z);
    }
  }

  /** Разлом фюзеляжа или крыла поперёк, чуть в стороне от точки удара. */
  private cut(b: Body, i: number) {
    b.lastCut = this.time;
    b.cuts++;
    const { ba, bb, group, pos, n } = b.st;
    const g = group[i];
    if (g === G.WING_L || g === G.WING_R) {
      this.breakWing(b, g === G.WING_L ? -1 : 1, 'Крыло оторвано ударом', Math.max(1, Math.min(b.sp.wingSta - 2, b.stationOf[i] - 1)));
      return;
    }
    let lo = 1e9, hi = -1e9;
    for (let k = 0; k < n; k++) if (group[k] === G.FUS) { lo = Math.min(lo, pos[k * 3]); hi = Math.max(hi, pos[k * 3]); }
    const x = lo + (hi - lo) * (0.2 + this.rnd() * 0.6) + 0.013;
    for (let k = 0; k < ba.length; k++) {
      if (group[ba[k]] !== G.FUS || group[bb[k]] !== G.FUS) continue;
      if ((pos[ba[k] * 3] - x) * (pos[bb[k] * 3] - x) < 0) this.breakBeam(b, k);
    }
  }

  private tryIgnite(b: Body, t: number, speed: number, spark: boolean, x: number, y: number, z: number) {
    const tk = b.tanks[t];
    if (tk.fuel < 1 || tk.damage < 0.12 || b.inWater) return;
    if (speed > 34 && this.rnd() < 0.35 * Math.min(1, speed / 60)) this.explode(b, t, x, y, z, speed);
    else if ((spark || speed > 18) && this.rnd() < 0.05) this.ignite(b, t);
  }

  ignite(b: Body, t: number) {
    const tk = b.tanks[t];
    if (tk.fire > 0 || tk.fuel < 1) return;
    tk.fire = 0.2;
    b.crashed = true;
    const n = b.st.tanks[t].nodes[0] * 3;
    this.emit({ type: 'fire', x: b.pos[n], y: b.pos[n + 1], z: b.pos[n + 2], size: 3, id: b.id });
    this.emit({ type: 'message', x: 0, y: 0, z: 0, size: 1, id: b.id, text: 'Пожар топлива!' });
  }

  explode(b: Body, t: number, x: number, y: number, z: number, speed: number) {
    const tk = b.tanks[t];
    if (this.time - b.exploded < 0.25 && b.exploded > 0) return;
    const burned = tk.fuel * clamp(0.35 + speed / 200, 0, 0.85);
    if (burned < 3) return;
    b.exploded = this.time;
    b.crashed = true;
    b.hitTime = this.time;
    tk.fuel -= burned;
    tk.damage = 1;
    tk.fire = 0.6;
    const power = Math.cbrt(burned);
    this.emit({ type: 'explosion', x, y, z, size: burned, id: b.id, vx: b.vx * 0.3, vy: 0, vz: b.vz * 0.3 });
    const R = 4 + power * 0.9;
    const dv = Math.min(32, 3 + power * 1.3);
    for (const o of this.bodies.values()) {
      for (let i = 0; i < o.n; i++) {
        const dx = o.pos[i * 3] - x, dy = o.pos[i * 3 + 1] - y + 1, dz = o.pos[i * 3 + 2] - z;
        const d = Math.hypot(dx, dy, dz);
        if (d > R || d < 0.01) continue;
        const k = (dv * (1 - d / R)) / d;
        o.vel[i * 3] += dx * k; o.vel[i * 3 + 1] += Math.abs(dy) * k * 0.8; o.vel[i * 3 + 2] += dz * k;
        o.soot[i] = Math.min(1, o.soot[i] + (1 - d / R) * 1.2);
      }
      o.sleeping = false;
    }
    const { ba } = b.st;
    for (let i = 0; i < ba.length; i++) {
      if (b.broken[i]) continue;
      const a = ba[i] * 3;
      const d = Math.hypot(b.pos[a] - x, b.pos[a + 1] - y, b.pos[a + 2] - z);
      if (d < R * 0.55 && this.rnd() < (1 - d / (R * 0.55)) * 0.55) this.breakBeam(b, i);
    }
    b.sendTopo = true;
  }

  private damageAndFire(b: Body, dt: number) {
    let dirty = false;
    let fire = 0;
    for (let t = 0; t < b.tanks.length; t++) {
      const tk = b.tanks[t], ts = b.st.tanks[t];
      if (tk.damage > 0.1 && tk.fuel > 0) {
        tk.leak = tk.damage * b.sp.fuelCap * 0.004;
        const lost = Math.min(tk.fuel, tk.leak * dt);
        tk.fuel -= lost;
        const n = ts.nodes[(this.tick / 24) % ts.nodes.length | 0] * 3;
        this.emit({ type: 'dust', x: b.pos[n], y: b.pos[n + 1], z: b.pos[n + 2], size: -1, id: b.id, vx: b.vx * 0.5, vy: -2, vz: b.vz * 0.5 }, 'leak' + b.id + t, 0.1);
        // источники огня: горячий двигатель, повреждённая проводка
        const hot = b.eng.some((e) => e.damaged > 0.3 && e.temp > 0.55);
        const wiring = this.time - b.hitTime < 6 && b.brokenCount > 20;
        if (!b.inWater && this.rnd() < dt * ((hot ? 0.15 : 0) + (wiring ? 0.12 : 0)) * tk.damage) this.ignite(b, t);
      } else tk.leak = 0;
      if (tk.fire > 0) {
        if (tk.fuel <= 0 || b.inWater) tk.fire = Math.max(0, tk.fire - dt * (b.inWater ? 1 : 0.06));
        else {
          tk.fire = Math.min(1, tk.fire + dt * 0.08);
          tk.fuel = Math.max(0, tk.fuel - tk.fire * b.sp.fuelCap * 0.003 * dt);
          tk.damage = Math.min(1, tk.damage + dt * 0.03);
          if (this.rnd() < dt * 0.015 * tk.fire && tk.fuel > b.sp.fuelCap * 0.05) {
            const n = ts.nodes[0] * 3;
            this.explode(b, t, b.pos[n], b.pos[n + 1], b.pos[n + 2], 10);
          }
          if (this.rnd() < dt * 0.04) {
            const o = Math.floor(this.rnd() * b.tanks.length);
            b.tanks[o].damage = Math.max(b.tanks[o].damage, 0.3);
            this.ignite(b, o);
          }
        }
        if (tk.fire > 0) {
          fire = Math.max(fire, tk.fire);
          const c = ts.nodes[0];
          const R = 2 + tk.fire * b.sp.fr * 2.5;
          for (let i = 0; i < b.n; i++) {
            const d = Math.hypot(b.pos[i * 3] - b.pos[c * 3], b.pos[i * 3 + 1] - b.pos[c * 3 + 1], b.pos[i * 3 + 2] - b.pos[c * 3 + 2]);
            if (d < R) { b.soot[i] = Math.min(1, b.soot[i] + dt * 0.15 * tk.fire * (1 - d / R)); dirty = true; }
          }
          const id = ts.nodes[Math.floor(this.rnd() * ts.nodes.length)] * 3;
          this.emit({ type: 'fire', x: b.pos[id], y: b.pos[id + 1], z: b.pos[id + 2], size: 1 + tk.fire * b.sp.fr, id: b.id, vx: b.vx, vy: b.vy, vz: b.vz }, 'f' + b.id + t, 0.05);
        }
      }
    }
    b.eng.forEach((e, i) => {
      if (e.damaged > 0.45 && e.temp > 0.6 && this.rnd() < dt * 0.1) e.fire = 1;
      if (e.fire > 0) {
        const n = b.st.engines[i].rear[0] * 3;
        this.emit({ type: 'fire', x: b.pos[n], y: b.pos[n + 1], z: b.pos[n + 2], size: 0.8 + b.sp.engines[i].r, id: b.id, vx: b.vx, vy: b.vy, vz: b.vz }, 'ef' + b.id + i, 0.05);
        e.fire -= dt * 0.015;
        fire = Math.max(fire, 0.3);
      }
    });
    b.fire = fire;
    if (dirty) {
      // огонь ослабляет металл
      const { ba } = b.st;
      for (let i = 0; i < ba.length; i++) if (b.soot[ba[i]] > 0.7) b.fy[i] *= 1 - dt * 0.03;
    }
    b.updateMass();
  }

  failEngine(id: number, idx: number, fire: boolean) {
    const b = this.bodies.get(id);
    if (!b || !b.eng[idx]) return;
    b.eng[idx].failed = true;
    if (fire) { b.eng[idx].fire = 0.6; b.eng[idx].damaged = 0.4; }
    this.emit({ type: 'message', x: b.cx, y: b.cy, z: b.cz, size: 1, id, text: `Отказ двигателя №${idx + 1}` });
  }

  private collideBodies() {
    const list = [...this.bodies.values()];
    for (let a = 0; a < list.length; a++)
      for (let c = a + 1; c < list.length; c++) {
        const A = list[a], B = list[c];
        if (A.sleeping && B.sleeping) continue;
        if (Math.hypot(A.cx - B.cx, A.cy - B.cy, A.cz - B.cz) > A.rad + B.rad) continue;
        const cell = 3;
        const hash = new Map<number, number[]>();
        const key = (x: number, y: number, z: number) => (((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0);
        for (let i = 0; i < B.n; i++) {
          const k = key(Math.floor(B.pos[i * 3] / cell), Math.floor(B.pos[i * 3 + 1] / cell), Math.floor(B.pos[i * 3 + 2] / cell));
          const l = hash.get(k);
          if (l) l.push(i); else hash.set(k, [i]);
        }
        for (let i = 0; i < A.n; i++) {
          const x = A.pos[i * 3], y = A.pos[i * 3 + 1], z = A.pos[i * 3 + 2];
          const ci = Math.floor(x / cell - 0.5), cj = Math.floor(y / cell - 0.5), ck = Math.floor(z / cell - 0.5);
          for (let q = 0; q < 8; q++) {
            const l = hash.get(key(ci + (q & 1), cj + ((q >> 1) & 1), ck + (q >> 2)));
            if (!l) continue;
            for (const j of l) {
              const dx = x - B.pos[j * 3], dy = y - B.pos[j * 3 + 1], dz = z - B.pos[j * 3 + 2];
              const r = Math.min(1.5, (A.st.radius[i] + B.st.radius[j]) * 0.75);
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 >= r * r || d2 < 1e-6) continue;
              const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, nz = dz / d;
              const rv = (A.vel[i * 3] - B.vel[j * 3]) * nx + (A.vel[i * 3 + 1] - B.vel[j * 3 + 1]) * ny + (A.vel[i * 3 + 2] - B.vel[j * 3 + 2]) * nz;
              const mr = 1 / (A.inv[i] + B.inv[j]);
              const J = mr * (Math.max(0, -rv) * 0.6 + (r - d) * 1.5);
              A.vel[i * 3] += nx * J * A.inv[i]; A.vel[i * 3 + 1] += ny * J * A.inv[i]; A.vel[i * 3 + 2] += nz * J * A.inv[i];
              B.vel[j * 3] -= nx * J * B.inv[j]; B.vel[j * 3 + 1] -= ny * J * B.inv[j]; B.vel[j * 3 + 2] -= nz * J * B.inv[j];
              A.sleeping = B.sleeping = false;
              if (rv < -5) {
                this.impact(A, i, -rv * 0.7, true, x, y, z, -rv);
                this.impact(B, j, -rv * 0.7, true, x, y, z, -rv);
              }
            }
          }
        }
      }
  }

  snapshot(b: Body, wantStress = false): BodySnapshot {
    const F = b.frame;
    const ref: [number, number, number] = [F[0], F[1], F[2]];
    const p = new Float32Array(b.n * 3);
    for (let i = 0; i < b.n; i++) {
      p[i * 3] = b.pos[i * 3] - ref[0];
      p[i * 3 + 1] = b.pos[i * 3 + 1] - ref[1];
      p[i * 3 + 2] = b.pos[i * 3 + 2] - ref[2];
    }
    let fuel = 0;
    for (const t of b.tanks) fuel += t.fuel;
    const alt = b.cy;
    const V = Math.hypot(b.vx, b.vy, b.vz);
    const ias = V * Math.sqrt(Math.exp(-Math.max(0, alt) / 8500));
    const gh = Math.max(groundHeight(b.cx, b.cz), waterLevel(b.cx, b.cz));
    const snap: BodySnapshot = {
      id: b.id, ref, pos: p,
      frame: [0, 0, 0, F[3], F[4], F[5], F[6], F[7], F[8], F[9], F[10], F[11]],
      damaged: b.maxDeform > 0.004 || b.brokenCount > 0,
      gearComp: [...b.gearComp], gearOk: [...b.gearOk],
      surf: { elevator: b.elev, aileron: b.ail, rudder: b.rud, flap: b.flapPos, spoiler: b.spoilPos, gear: b.gearPos, steer: b.steer },
      spin: b.eng.map((e) => e.spin),
      tel: {
        ias, tas: V, mach: V / 330, alt, agl: Math.max(0, F[1] - b.restC[1] + b.st.groundY - gh), vs: b.vy, g: b.g,
        throttle: b.ctl.throttle, rpm: b.eng.reduce((a, e) => a + e.rpm, 0) / b.eng.length, fuel, fuelCap: b.sp.fuelCap, mass: b.totalMass,
        gear: b.gearPos, gearBroken: b.gearOk.filter((v) => !v).length, flaps: b.flapPos, onGround: b.onGround, stall: b.stall,
        overspeed: ias > b.sp.vne, fire: b.fire > 0, leak: b.tanks.some((t) => t.leak > 0),
        engines: b.eng.map((e) => (e.fire > 0 ? 3 : e.failed || b.comp[0] < 0 ? 2 : e.damaged > 0.2 ? 1 : 0)),
        broken: b.brokenCount, heading: Math.atan2(F[5], F[3]), pitch: Math.asin(clamp(F[4], -1, 1)), roll: Math.atan2(-F[10], F[7]),
        surface: b.onGround || b.inWater ? b.contactSurf : -1, crashed: b.crashed, lostWing: b.wingLost[0] || b.wingLost[1], sleeping: b.sleeping,
      },
    };
    if (b.sendTopo) {
      snap.broken = b.broken.slice();
      snap.comp = b.comp.slice();
    }
    if (b.fire > 0 || b.exploded > 0 || b.sendTopo) {
      const s = new Uint8Array(b.n);
      for (let i = 0; i < b.n; i++) s[i] = b.soot[i] * 255;
      snap.soot = s;
    }
    b.sendTopo = false;
    this.stressOn = wantStress;
    if (this.stressOn) {
      const s = new Uint8Array(b.st.ba.length);
      const { ba, bb } = b.st;
      for (let i = 0; i < s.length; i++) {
        const a = ba[i] * 3, d = bb[i] * 3;
        const L = Math.hypot(b.pos[a] - b.pos[d], b.pos[a + 1] - b.pos[d + 1], b.pos[a + 2] - b.pos[d + 2]);
        const load = Math.abs(b.k[i] * (L - b.L0[i])) / b.fy[i];
        const def = Math.abs(b.L0[i] - b.Li[i]) / b.Li[i];
        s[i] = clamp(Math.max(load, def * 8), 0, 1) * 255;
      }
      snap.stress = s;
    }
    return snap;
  }
}

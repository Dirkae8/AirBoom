// Главный контроллер: мир, воркер физики, камеры, повтор, сцены меню, обучение.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import PhysicsWorker from '../physics/worker?worker&inline';
import type { FromWorker, ToWorker } from '../physics/worker';
import { defaultControls, type BodySnapshot, type Controls, type SimEvent, type Telemetry } from '../physics/types';
import { Engine } from './engine';
import type { Action, Settings } from './settings';
import { Terrain, detailTexture } from '../world/terrainMesh';
import { Vegetation } from '../world/vegetation';
import { createStructures } from '../world/structures';
import { createWater } from '../world/water';
import { atmosphere, type Atmosphere, type TimeOfDay, type WeatherKind } from '../world/sky';
import { groundHeight, waterLevel } from '../world/terrain';
import { RUNWAYS, riverX } from '../world/layout';
import { Fleet, type FleetKind } from '../world/fleet';
import { Effects } from '../vfx/effects';
import { audio } from '../audio/audio';
import { Input } from '../input/input';
import { AircraftView } from '../aircraft/view';
import { cockpitEye, specById } from '../aircraft/specs';
import { clearMaterials, cockpitUniform } from '../aircraft/materials';

import { LESSONS, type LessonCtx } from './tutorial';

export interface SpawnPoint { x: number; z: number; alt: number | null; heading: number; speed: number }
export interface FlightConfig { plane: string; spawn: SpawnPoint; time: TimeOfDay; weather: WeatherKind; fuel: number; fleet: FleetKind; lesson?: number }

export const CAMERAS = ['Сзади', 'Кабина', 'Крыло', 'Свободная', 'Облёт', 'Крушение'] as const;

export interface HudState {
  tel: Telemetry | null; camera: string; timeScale: number; paused: boolean; showHud: boolean; message: string;
  replay: { pos: number; len: number; playing: boolean; speed: number } | null;
  lesson: { title: string; step: number; total: number; hint: string; goal: string; done: boolean; failed: string | null } | null;
  debug: { fps: number; phys: number; nodes: number; beams: number; tris: number; calls: number; simRatio: number } | null;
  warnings: string[];
}

interface Actor { view: AircraftView; snap: BodySnapshot | null; fresh: boolean; broken?: Uint8Array; comp?: Int32Array; soot?: Uint8Array }
interface Frame { snaps: BodySnapshot[]; events: SimEvent[] }

export class Game {
  engine: Engine;
  private terrain: Terrain;
  private veg = new Vegetation();
  private structures = createStructures();
  private water = createWater();
  private effects = new Effects();
  private fleet = new Fleet();
  private worker = new PhysicsWorker();
  input: Input;
  private actors = new Map<number, Actor>();
  private origin = new THREE.Vector3();
  private cam = new THREE.Vector3(0, 200, 0);
  private look = new THREE.Vector3();
  private busy = false;
  private epoch = 0;
  private stepAcc = 0;
  private raf = 0;
  private lastT = 0;
  time = 0;
  private atm: Atmosphere;
  mode: 'menu' | 'flight' = 'menu';
  private cfg: FlightConfig | null = null;
  ctl: Controls = defaultControls();
  private camMode = 0;
  private orbit = { yaw: 0, pitch: 0.18, zoom: 1 };
  private free = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };
  private crashCam = new THREE.Vector3();
  private timeScale = 1;
  paused = false;
  private showHud = true;
  private showDebug = false;
  private showNodes = false;
  private message = '';
  private messageT = 0;
  private replayBuf: Frame[] = [];
  private pendingEvents: SimEvent[] = [];
  private recAcc = 0;
  private replay: { pos: number; playing: boolean; speed: number } | null = null;
  private lesson: { idx: number; step: number; mem: Record<string, number>; t: number; done: boolean; failed: string | null; engineFailed: boolean } | null = null;
  private hudT = 0;
  private fps = 60;
  private physMs = 0;
  private simRatio = 1;
  private requested = 0;
  private demo = { idx: -1, t: 0, onChange: null as null | ((i: number) => void) };
  private lightning = 0;
  private lightningT = 5;
  private contrailT = 0;
  private wingDone = false;
  private viewKey = '';
  private prevGear = 1;
  private gearMoving = false;
  private customModel: THREE.Object3D | null = null;
  onHud: (h: HudState) => void = () => {};
  onAction: (a: Action | 'escape') => void = () => {};
  mapOpen = false;
  menuOpen = false;
  trail: [number, number][] = [];
  private trailT = 0;

  constructor(container: HTMLElement, public settings: Settings) {
    this.engine = new Engine(container, settings);
    this.terrain = new Terrain(detailTexture());
    this.terrain.lodFactor = settings.quality === 'low' ? 1.1 : settings.quality === 'medium' ? 1.35 : settings.quality === 'high' ? 1.6 : 2.2;
    this.engine.scene.add(this.terrain.group, this.veg.group, this.structures.group, this.water.group, this.effects.group, this.fleet.group);
    this.atm = atmosphere('day', 'clear');
    this.input = new Input(() => this.settings, this.engine.renderer.domElement);
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    this.applySettings(settings);
    window.addEventListener('keydown', this.onEsc);
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  private onEsc = (e: KeyboardEvent) => { if (e.code === 'Escape') this.onAction('escape'); };

  private send(m: ToWorker) { this.worker.postMessage(m); }

  applySettings(s: Settings) {
    this.settings = s;
    this.veg.radius = Math.min(3200, 600 + s.viewDistance * 40) * (s.quality === 'low' ? 0.55 : 1);
    this.veg.density = s.forest;
    this.effects.setQuality(s.smoke * (s.quality === 'low' ? 0.5 : 1));
    audio.setVolume(s.volume);
    this.send({ t: 'rate', rate: s.physicsRate });
  }

  private setWeather(time: TimeOfDay, weather: WeatherKind) {
    const a = (this.atm = atmosphere(time, weather));
    a.fogDensity = Math.max(a.fogDensity, 1.4 / (this.settings.viewDistance * 1000));
    this.engine.setAtmosphere(a);
    this.water.setAtmosphere(a);
    this.send({ t: 'env', weather: { windX: a.wind[0] * 0.4, windZ: a.wind[1], gust: a.gust } });
  }

  private reset() {
    this.epoch++;
    this.busy = false;
    this.stepAcc = 0;
    this.send({ t: 'clear' });
    for (const a of this.actors.values()) a.view.dispose();
    this.actors.clear();
    this.effects.clear();
    this.veg.reset();
    this.replayBuf = [];
    this.pendingEvents = [];
    this.replay = null;
    this.lesson = null;
    this.paused = false;
    this.timeScale = 1;
    this.message = '';
    this.trail = [];
    this.ctl = defaultControls();
    this.wingDone = false;
  }

  private addAircraft(id: number, plane: string, sp: SpawnPoint, fuel: number, opts: { throttle?: number; gear?: boolean; flaps?: number; parked?: boolean } = {}) {
    this.actors.get(id)?.view.dispose();
    const view = new AircraftView(plane, 0);
    if (this.customModel && id === 1 && this.mode === 'flight') view.useCustomModel(this.customModel.clone());
    this.engine.scene.add(view.group);
    view.group.visible = false;
    this.actors.set(id, { view, snap: null, fresh: false });
    const airborne = sp.alt !== null;
    this.send({
      t: 'spawn',
      req: { id, spec: plane, x: sp.x, z: sp.z, alt: sp.alt, heading: sp.heading, speed: sp.speed, fuel, throttle: opts.throttle ?? (airborne ? 0.6 : 0), gear: opts.gear ?? !airborne, flaps: opts.flaps ?? 0, parked: opts.parked },
    });
  }

  startFlight(cfg: FlightConfig) {
    this.reset();
    this.mode = 'flight';
    this.cfg = cfg;
    this.setWeather(cfg.time, cfg.weather);
    this.fleet.set(cfg.fleet);
    const airborne = cfg.spawn.alt !== null;
    const approach = cfg.lesson === 4 || cfg.lesson === 6;
    this.ctl.throttle = airborne ? (approach ? 0.4 : 0.6) : 0;
    this.ctl.gear = !airborne || approach;
    this.ctl.flaps = 0;
    this.ctl.parkBrake = !airborne && cfg.spawn.speed === 0;
    this.addAircraft(1, cfg.plane, cfg.spawn, cfg.fuel, { throttle: this.ctl.throttle, gear: this.ctl.gear });
    this.camMode = 0;
    this.orbit = { yaw: 0, pitch: 0.16, zoom: 1 };
    this.cam.set(cfg.spawn.x, groundHeight(cfg.spawn.x, cfg.spawn.z) + 30, cfg.spawn.z);
    if (cfg.lesson) this.lesson = { idx: cfg.lesson - 1, step: 0, mem: {}, t: 0, done: false, failed: null, engineFailed: false };
    this.input.takePressed();
    audio.init();
  }

  restartFlight() { if (this.cfg) this.startFlight(this.cfg); }

  teleport(x: number, z: number, alt: number | null) {
    if (!this.cfg) return;
    const sp = specById(this.cfg.plane);
    const speed = alt === null ? 0 : sp.id === 'sparrow' ? 48 : sp.id === 'falcon' ? 220 : 130;
    const snap = this.actors.get(1)?.snap;
    const heading = snap ? Math.atan2(snap.frame[5], snap.frame[3]) : 0;
    const spawnAlt = alt === null ? null : Math.max(alt, groundHeight(x, z) + 60);
    this.ctl.throttle = alt === null ? 0 : 0.65;
    this.ctl.gear = alt === null;
    this.ctl.parkBrake = alt === null;
    this.ctl.flaps = 0;
    this.addAircraft(1, this.cfg.plane, { x, z, alt: spawnAlt, heading, speed }, this.cfg.fuel, { throttle: this.ctl.throttle, gear: this.ctl.gear });
    this.trail = [];
    this.replayBuf = [];
    this.cam.set(x, spawnAlt ?? groundHeight(x, z) + 30, z);
  }

  private repair() {
    const a = this.actors.get(1);
    if (!a?.snap || !this.cfg) return;
    const s = a.snap;
    const [x, , z] = s.ref;
    const agl = s.tel.agl;
    const flying = agl > 40 && s.tel.tas > 30 && !s.tel.crashed;
    const wet = waterLevel(x, z) > groundHeight(x, z) - 0.3;
    this.teleport(x, z, flying || wet ? Math.max(s.ref[1], wet ? 300 : 0) : null);
    this.showMessage('Самолёт восстановлен');
  }

  async loadGLB(file: File) {
    const buf = await file.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(buf, '');
    this.customModel = gltf.scene;
  }

  private showMessage(t: string) { this.message = t; this.messageT = 3.5; }

  // ---------- сцены главного меню ----------
  startMenu(onChange: (i: number) => void) {
    this.mode = 'menu';
    this.demo = { idx: -1, t: 99, onChange };
    this.fleet.set('none');
  }

  private nextDemo() {
    const i = (this.demo.idx + 1) % 5;
    this.reset();
    this.demo.idx = i;
    this.demo.t = 0;
    this.demo.onChange?.(i);
    const R = RUNWAYS[2];
    this.fleet.set('none');
    if (i === 0) {
      this.setWeather('day', 'clear');
      this.addAircraft(1, 'vector', { x: 16960, z: -4000, alt: groundHeight(17000, -4000) + 22, heading: 0.1, speed: 100 }, 0.8, { throttle: 0.5 });
      this.ctl.pitch = -0.55;
      this.cam.set(17075, groundHeight(17075, -3945) + 9, -3945);
      this.timeScale = 0.3;
    } else if (i === 1) {
      this.setWeather('sunset', 'clear');
      this.addAircraft(1, 'falcon', { x: 46000, z: -2000, alt: 70, heading: -1.75, speed: 210 }, 0.5, { throttle: 1 });
      this.cam.set(46000, 80, -1900);
    } else if (i === 2) {
      this.setWeather('morning', 'clear');
      const list: [string, number, number][] = [['titan', -1700, 0], ['vector', -1620, 16], ['regional', -1560, -18], ['executive', -1525, 10], ['falcon', -1502, -10], ['sparrow', -1490, 8]];
      list.forEach(([p, dx, dz], k) => this.addAircraft(k + 1, p, { x: R.x + dx * 1.0 + (k ? k * 12 : 0), z: R.z + dz + (k % 2 ? 14 : -14) * (k ? 1 : 0), alt: null, heading: 0, speed: 0 }, 0.3));
    } else if (i === 3) {
      this.setWeather('day', 'cloudy');
      this.addAircraft(1, 'regional', { x: -22000, z: 3000, alt: 230, heading: 0.2, speed: 100 }, 0.6, { throttle: 0.7 });
      this.cam.set(-21900, 260, 3080);
      this.timeScale = 0.5;
    } else {
      this.setWeather('sunset', 'cloudy');
      this.addAircraft(1, 'titan', { x: 12000, z: -6000, alt: groundHeight(12000, -6000) + 25, heading: 0.4, speed: 105 }, 0.55, { throttle: 0.3 });
      this.ctl.pitch = -0.8;
      this.ctl.roll = 0.5;
      this.cam.set(12500, groundHeight(12500, -5800) + 70, -5650);
    }
  }

  // ---------- обмен с физикой ----------
  private receive(m: FromWorker) {
    if (m.epoch !== this.epoch) return;
    this.busy = false;
    this.physMs = m.physMs;
    if (this.requested > 0.004) this.simRatio += (Math.min(1, m.simulated / this.requested) - this.simRatio) * 0.1;
    for (const s of m.snaps) {
      const a = this.actors.get(s.id);
      if (!a) continue;
      if (s.broken) a.broken = s.broken;
      if (s.comp) a.comp = s.comp;
      if (s.soot) a.soot = s.soot;
      a.snap = s;
      a.fresh = true;
      a.view.group.visible = true;
    }
    for (const e of m.events) {
      this.dispatch(e);
      this.pendingEvents.push(e);
    }
  }

  private dispatch(e: SimEvent) {
    if (e.type === 'message') {
      if (e.id === 1 && this.mode === 'flight' && e.text) this.showMessage(e.text);
      return;
    }
    if (e.type === 'tree') this.veg.breakTree(e.id!, e.x, e.y, e.z, e.size, e.vx ?? 1, e.vz ?? 0);
    this.effects.event(e);
    audio.event(e, Math.hypot(e.x - this.cam.x, e.y - this.cam.y, e.z - this.cam.z));
  }

  // ---------- повтор ----------
  toggleReplay() {
    if (this.mode !== 'flight') return;
    if (this.replay) {
      this.replay = null;
      this.effects.clear();
      for (const [id, a] of this.actors) {
        const last = this.replayBuf[this.replayBuf.length - 1]?.snaps.find((s) => s.id === id);
        if (last) this.applyFrameSnap(a, last);
      }
      this.camMode = 0;
    } else if (this.replayBuf.length > 10) {
      this.replay = { pos: 0, playing: true, speed: 1 };
      this.effects.clear();
      this.camMode = 4;
    } else this.showMessage('Повтор пока пуст');
  }

  setReplay(p: Partial<{ pos: number; playing: boolean; speed: number }>) {
    if (!this.replay) return;
    if (p.pos !== undefined) this.effects.clear();
    Object.assign(this.replay, p);
  }

  private applyFrameSnap(a: Actor, s: BodySnapshot) {
    a.view.update(s, 0.03, this.origin, this.time, this.camMode === 1);
    a.snap = s;
  }

  private record(dt: number) {
    this.recAcc += dt;
    if (this.recAcc < 1 / 30) return;
    this.recAcc %= 1 / 30;
    const snaps: BodySnapshot[] = [];
    for (const a of this.actors.values())
      if (a.snap) snaps.push({ ...a.snap, broken: a.broken, comp: a.comp, soot: a.soot, stress: undefined });
    this.replayBuf.push({ snaps, events: this.pendingEvents.splice(0) });
    if (this.replayBuf.length > 900) this.replayBuf.shift();
  }

  // ---------- управление ----------
  private handleAction(a: Action) {
    if (a === 'map' || a === 'pause') { this.onAction(a); return; }
    if (this.mode !== 'flight' || this.menuOpen || this.mapOpen) return;
    const c = this.ctl;
    if (a === 'gear') {
      const sp = specById(this.cfg!.plane);
      if (!sp.retract) this.showMessage('У этого самолёта шасси не убирается');
      else if (c.gear && this.actors.get(1)?.snap?.tel.onGround) this.showMessage('Нельзя убрать шасси на земле');
      else c.gear = !c.gear;
    } else if (a === 'flapsDown') c.flaps = Math.min(1, c.flaps + 0.5);
    else if (a === 'flapsUp') c.flaps = Math.max(0, c.flaps - 0.5);
    else if (a === 'spoiler') c.spoiler = !c.spoiler;
    else if (a === 'camera') {
      this.camMode = (this.camMode + 1) % CAMERAS.length;
      this.orbit.yaw = 0;
      const snap = this.actors.get(1)?.snap;
      if (this.camMode === 3) {
        this.free.pos.copy(this.cam);
        const d = this.look.clone().sub(this.cam).normalize();
        this.free.yaw = Math.atan2(d.z, d.x);
        this.free.pitch = Math.asin(d.y);
      }
      if (this.camMode === 5 && snap) this.placeCrashCam(snap);
    } else if (a === 'slow') {
      const list = [1, 0.5, 0.25, 0.1];
      this.timeScale = list[(list.indexOf(this.timeScale) + 1) % list.length];
    } else if (a === 'repair') this.repair();
    else if (a === 'hud') this.showHud = !this.showHud;
    else if (a === 'debug') this.showDebug = !this.showDebug;
    else if (a === 'replay') this.toggleReplay();
    else if (a === 'nodes') {
      this.showNodes = !this.showNodes;
      for (const x of this.actors.values()) x.view.setMode(this.showNodes ? 'nodes' : 'normal');
    }
  }

  private controls(dt: number) {
    const i = this.input, c = this.ctl;
    for (const a of i.takePressed()) this.handleAction(a);
    const pad = i.gamepad();
    pad?.actions.forEach((a) => this.handleAction(a));
    if (this.mode !== 'flight' || this.menuOpen || this.mapOpen) return;
    const freeCam = this.camMode === 3;
    const sens = this.settings.sensitivity;
    const axis = (cur: number, neg: boolean, pos: boolean) => {
      const target = freeCam ? 0 : (pos ? 1 : 0) - (neg ? 1 : 0);
      const rate = (target === 0 ? 5 : 2.6) * sens;
      return cur + Math.max(-rate * dt, Math.min(rate * dt, target - cur));
    };
    const kp = axis(this.kb.pitch, i.held('pitchDown'), i.held('pitchUp'));
    const kr = axis(this.kb.roll, i.held('rollLeft'), i.held('rollRight'));
    const ky = axis(this.kb.yaw, i.held('yawLeft'), i.held('yawRight'));
    this.kb = { pitch: kp, roll: kr, yaw: ky };
    c.pitch = pad && Math.abs(pad.pitch) > 0.01 ? Math.max(-1, Math.min(1, pad.pitch * sens)) : kp;
    c.roll = pad && Math.abs(pad.roll) > 0.01 ? Math.max(-1, Math.min(1, pad.roll * sens)) : kr;
    c.yaw = pad && Math.abs(pad.yaw) > 0.01 ? pad.yaw : ky;
    if (!freeCam) {
      if (i.held('throttleUp')) c.throttle = Math.min(1, c.throttle + dt * 0.55);
      if (i.held('throttleDown')) c.throttle = Math.max(0, c.throttle - dt * 0.55);
      if (pad) c.throttle = Math.max(0, Math.min(1, c.throttle + pad.throttle * dt * 0.6));
    }
    c.brake = i.held('brake') || pad?.brake ? 1 : 0;
    if (c.throttle > 0.3 || c.brake) c.parkBrake = false;
  }
  private kb = { pitch: 0, roll: 0, yaw: 0 };

  private placeCrashCam(s: BodySnapshot) {
    const sp = specById(this.cfg?.plane ?? 'vector');
    const vx = s.frame[3], vz = s.frame[5];
    const d = sp.length * 1.6 + 20 + s.tel.tas * 0.8;
    const x = s.ref[0] + vx * d - vz * (sp.length + 15), z = s.ref[2] + vz * d + vx * (sp.length + 15);
    this.crashCam.set(x, Math.max(groundHeight(x, z), waterLevel(x, z)) + 9, z);
  }

  // ---------- камера ----------
  private camera(dt: number) {
    const e = this.engine;
    const a = this.actors.get(1);
    const s = a?.snap;
    let fov = 60;
    const up = new THREE.Vector3(0, 1, 0);
    const mx = this.input.mouse.dx, my = this.input.mouse.dy, wheel = this.input.mouse.wheel;
    this.input.mouse.dx = this.input.mouse.dy = this.input.mouse.wheel = 0;
    if (s) {
      const sp = a.view.sp;
      const target = new THREE.Vector3(s.ref[0], s.ref[1], s.ref[2]);
      const fwd = new THREE.Vector3(s.frame[3], s.frame[4], s.frame[5]);
      const bup = new THREE.Vector3(s.frame[6], s.frame[7], s.frame[8]);
      const right = new THREE.Vector3(s.frame[9], s.frame[10], s.frame[11]);
      const size = Math.max(sp.length, sp.span * 0.8);
      const body = (x: number, y: number, z: number) => target.clone().addScaledVector(fwd, x).addScaledVector(bup, y).addScaledVector(right, z);
      this.orbit.yaw += mx * 0.006;
      this.orbit.pitch = Math.max(-1.2, Math.min(1.4, this.orbit.pitch + my * 0.005));
      this.orbit.zoom = Math.max(0.35, Math.min(8, this.orbit.zoom * (1 + wheel * 0.12)));
      if (this.mode === 'menu') this.demoCamera(target, fwd, size, dt);
      else if (this.camMode === 0 || this.camMode === 4) {
        const flat = Math.atan2(fwd.z, fwd.x);
        const yaw = this.camMode === 4 ? (this.orbit.yaw += dt * 0.18) : flat + this.orbit.yaw;
        const pitch = this.orbit.pitch - (this.camMode === 0 ? Math.asin(fwd.y) * 0.6 : 0);
        const d = size * 1.25 * this.orbit.zoom + 6;
        const off = new THREE.Vector3(-Math.cos(yaw) * Math.cos(pitch) * d, Math.sin(pitch) * d, -Math.sin(yaw) * Math.cos(pitch) * d);
        // сглаживаем только смещение, чтобы не отставать на большой скорости
        const cur = this.cam.clone().sub(this.look);
        if (cur.length() > d * 3 || this.camMode === 4) cur.copy(off);
        else cur.lerp(off, 1 - Math.exp(-dt * 7));
        this.look.copy(target).addScaledVector(up, size * 0.06);
        this.cam.copy(this.look).add(cur);
      } else if (this.camMode === 1) {
        const eye = cockpitEye(sp);
        this.cam.copy(body(eye.x, eye.y, eye.z));
        const yaw = this.orbit.yaw, pitch = -(this.orbit.pitch - 0.16);
        const dir = fwd.clone().multiplyScalar(Math.cos(yaw) * Math.cos(pitch)).addScaledVector(right, Math.sin(yaw) * Math.cos(pitch)).addScaledVector(bup, Math.sin(pitch) - 0.13);
        this.look.copy(this.cam).add(dir);
        up.copy(bup);
        fov = 72;
      } else if (this.camMode === 2) {
        this.cam.copy(body(-sp.length * 0.08, sp.fr * 0.9 + 0.6, sp.span * 0.42 * (this.orbit.zoom > 1.3 ? -1 : 1)));
        this.look.copy(body(sp.length * 0.2, 0, 0));
        up.copy(bup);
      } else if (this.camMode === 5) {
        if (this.cam.distanceTo(target) > size * 14 + 250 && !s.tel.crashed) this.placeCrashCam(s);
        this.cam.copy(this.crashCam);
        this.look.lerp(target, 1 - Math.exp(-dt * 8));
        fov = Math.max(14, Math.min(60, (Math.atan((size * 1.6 * this.orbit.zoom) / this.cam.distanceTo(target)) * 360) / Math.PI));
      }
    } else if (this.mode === 'menu' && this.demo.idx === 2) this.look.set(RUNWAYS[2].x - 1600, RUNWAYS[2].elev + 4, RUNWAYS[2].z);
    if (this.camMode === 3 && this.mode === 'flight') {
      const f = this.free;
      f.yaw += mx * 0.004;
      f.pitch = Math.max(-1.5, Math.min(1.5, f.pitch - my * 0.004));
      const dir = new THREE.Vector3(Math.cos(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), Math.sin(f.yaw) * Math.cos(f.pitch));
      const side = new THREE.Vector3(-Math.sin(f.yaw), 0, Math.cos(f.yaw));
      const sp = (this.input.held('throttleUp') ? 220 : 35) * dt;
      const k = (c: string) => (this.input.key(c) ? 1 : 0);
      f.pos.addScaledVector(dir, (k('KeyW') - k('KeyS') + k('ArrowUp') - k('ArrowDown')) * sp);
      f.pos.addScaledVector(side, (k('KeyD') - k('KeyA') + k('ArrowRight') - k('ArrowLeft')) * sp);
      f.pos.y += (k('KeyE') - k('KeyQ')) * sp;
      this.cam.copy(f.pos);
      this.look.copy(f.pos).add(dir);
    }
    if (this.camMode !== 1) this.cam.y = Math.max(this.cam.y, Math.max(groundHeight(this.cam.x, this.cam.z), waterLevel(this.cam.x, this.cam.z)) + 1.2);

    // плавающее начало координат
    if (this.cam.distanceTo(this.origin) > 1500) {
      this.origin.set(Math.round(this.cam.x / 100) * 100, Math.round(this.cam.y / 100) * 100, Math.round(this.cam.z / 100) * 100);
      for (const x of this.actors.values()) if (x.snap) x.fresh = true;
    }
    const sh = this.effects.shake;
    e.camera.position.copy(this.cam).sub(this.origin);
    e.camera.position.x += (Math.random() - 0.5) * sh;
    e.camera.position.y += (Math.random() - 0.5) * sh;
    e.camera.up.copy(up);
    e.camera.lookAt(this.look.x - this.origin.x, this.look.y - this.origin.y, this.look.z - this.origin.z);
    if (Math.abs(e.camera.fov - fov) > 0.3) { e.camera.fov = fov; e.camera.updateProjectionMatrix(); }
    // в меню действие поднимается над плитками
    const cw = e.renderer.domElement.width, ch = e.renderer.domElement.height;
    const key = this.mode === 'menu' ? `${cw}x${ch}` : '';
    if (key !== this.viewKey) {
      this.viewKey = key;
      if (key) e.camera.setViewOffset(cw, ch, 0, ch * 0.24, cw, ch);
      else e.camera.clearViewOffset();
    }
    cockpitUniform.value = this.camMode === 1 && this.mode === 'flight' ? 1 : 0;
    const near = this.camMode === 1 ? 0.06 : 0.3;
    if (e.camera.near !== near) { e.camera.near = near; e.camera.updateProjectionMatrix(); }
  }

  private demoCamera(target: THREE.Vector3, fwd: THREE.Vector3, size: number, dt: number) {
    const i = this.demo.idx, t = this.demo.t;
    if (i === 0) this.look.lerp(target, 1 - Math.exp(-dt * 4));
    else if (i === 1) {
      const side = new THREE.Vector3(-fwd.z, 0, fwd.x);
      this.look.copy(target);
      this.cam.copy(target).addScaledVector(fwd, 14 - t * 4.5).addScaledVector(side, 24).add(new THREE.Vector3(0, 3.5, 0));
    } else if (i === 2) {
      const R = RUNWAYS[2];
      this.look.set(R.x - 1620, R.elev + 6, R.z);
      this.cam.set(R.x - 1475 - t * 3, R.elev + 9 + t * 0.7, R.z + 52 - t * 2);
    } else if (i === 3) {
      this.look.copy(target);
      const off = new THREE.Vector3(-fwd.z, 0.35, fwd.x).normalize().multiplyScalar(size * 1.5);
      this.cam.copy(target).add(off).addScaledVector(fwd, -10);
    } else {
      this.look.lerp(target, 1 - Math.exp(-dt * 2));
      if (t > 4) {
        const a = t * 0.12;
        const c = new THREE.Vector3(target.x + Math.cos(a) * 95, 0, target.z + Math.sin(a) * 95);
        c.y = groundHeight(c.x, c.z) + 28;
        this.cam.lerp(c, 1 - Math.exp(-dt * 1.2));
      }
    }
  }

  // ---------- главный цикл ----------
  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    if (dt <= 0) return;
    this.fps += (1 / dt - this.fps) * 0.05;
    this.controls(dt);
    const frozen = this.paused || this.menuOpen || this.mapOpen;
    const sdt = frozen ? 0 : dt * this.timeScale;
    this.time += sdt;

    if (this.mode === 'menu') {
      this.demo.t += dt;
      if (this.demo.t > 9) this.nextDemo();
      // сцена с отрывом крыла: сильный крен и перегрузка
      if (this.demo.idx === 3 && this.demo.t > 2.2) { this.ctl.pitch = 0.2; this.ctl.roll = 0.1; }
    }

    if (this.replay) this.playReplay(dt);
    else {
      this.stepAcc = Math.min(0.08, this.stepAcc + sdt);
      if (!this.busy && this.stepAcc > 0 && this.actors.size) {
        this.busy = true;
        this.send({ t: 'input', ctl: this.ctl });
        if (this.mode === 'menu' && this.demo.idx === 3 && this.demo.t > 2.5 && this.demo.t < 9 && !this.wingDone) {
          this.wingDone = true;
          this.send({ t: 'wing', id: 1, side: -1 });
          this.send({ t: 'fail', id: 1, engine: 0, fire: true });
        }
        const before = this.stepAcc;
        this.stepAcc = 0;
        this.requested = before;
        this.send({ t: 'step', dt: before, stress: false, epoch: this.epoch });
      }
      for (const a of this.actors.values()) {
        if (!a.snap || !a.fresh) continue;
        a.fresh = false;
        a.view.update(a.snap, sdt || dt, this.origin, this.time, this.camMode === 1);
        a.snap.broken = a.snap.comp = undefined;
        a.snap.soot = undefined;
      }
      if (this.mode === 'flight' && !frozen) {
        this.record(sdt);
        this.flightLogic(sdt);
      } else this.pendingEvents.length = 0;
    }

    const player = this.actors.get(1);
    this.camera(dt);
    this.fleet.update(this.cam, this.origin, dt);
    this.terrain.update(this.cam, this.origin, this.time < 1 ? 30 : 7);
    this.veg.update(this.cam, this.origin, sdt, this.time, this.settings.quality !== 'low' && (player?.snap?.tel.tas ?? 0) < 60);
    this.structures.update(this.cam, this.origin, this.atm.night);
    this.water.update(this.cam, this.origin, this.time);
    const light = new THREE.Color().copy(this.atm.sunColor).multiplyScalar(this.atm.sunPower * 0.28).add(this.atm.horizon.clone().multiplyScalar(0.55));
    this.effects.update(frozen && !this.replay ? 0 : this.replay ? dt * this.replay.speed * (this.replay.playing ? 1 : 0) : sdt, this.origin, this.cam, this.atm.wind, this.atm.rain, light, this.atm.fog, this.atm.fogDensity);
    this.veg.grassUniforms.shock.value.copy(this.effects.shock);
    this.veg.grassUniforms.shock.value.x -= 0; // мировые координаты минус начало отсчёта
    this.veg.grassUniforms.shock.value.x -= this.origin.x;
    this.veg.grassUniforms.shock.value.y -= this.origin.z;
    this.veg.grassUniforms.wind.value = 0.2 + this.atm.gust * 0.15;

    // гроза
    if (this.atm.storm) {
      this.lightningT -= dt;
      if (this.lightningT < 0) {
        this.lightningT = 3 + Math.random() * 9;
        this.lightning = 1;
        audio.thunder(0.5 + Math.random() * 4);
      }
    }
    this.lightning *= Math.exp(-dt * 7);
    this.engine.sky.uniforms.flash.value = this.lightning * (0.5 + Math.random() * 0.5);

    this.sound(player, frozen);
    const focus = player?.snap ? new THREE.Vector3(...player.snap.ref).sub(this.origin) : this.engine.camera.position;
    this.engine.render(this.cam, focus, this.time);

    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      this.emitHud();
    }
    if (this.messageT > 0 && (this.messageT -= dt) <= 0) this.message = '';
  };

  private playReplay(dt: number) {
    const r = this.replay!;
    const before = Math.floor(r.pos);
    if (r.playing && !this.menuOpen) r.pos = Math.min(this.replayBuf.length - 1, r.pos + dt * 30 * r.speed);
    const i = Math.floor(r.pos);
    const frame = this.replayBuf[i];
    if (!frame) return;
    if (i > before && i - before < 20) for (let k = before + 1; k <= i; k++) this.replayBuf[k].events.forEach((e) => this.dispatch(e));
    for (const s of frame.snaps) {
      const a = this.actors.get(s.id);
      if (a) this.applyFrameSnap(a, s);
    }
    if (r.pos >= this.replayBuf.length - 1) r.playing = false;
  }

  private flightLogic(dt: number) {
    const a = this.actors.get(1);
    const s = a?.snap;
    if (!s) return;
    for (const slot of this.fleet.claim(s.ref[0], s.ref[1], s.ref[2]))
      this.addAircraft(slot.id, slot.spec, { x: slot.x, z: slot.z, alt: null, heading: slot.heading, speed: 0 }, 0.4, { parked: true });
    this.trailT -= dt;
    if (this.trailT <= 0) {
      this.trailT = 1;
      this.trail.push([s.ref[0], s.ref[2]]);
      if (this.trail.length > 1200) this.trail.shift();
    }
    // конденсационные следы
    const sp = a.view.sp;
    const t = s.tel;
    this.contrailT -= dt;
    if (this.contrailT <= 0 && (t.alt > 2200 || Math.abs(t.g) > 4) && !t.onGround && t.agl > 30 && !t.crashed) {
      this.contrailT = 0.04;
      const at = (x: number, y: number, z: number, size: number) =>
        this.effects.contrail(s.ref[0] + s.frame[3] * x + s.frame[6] * y + s.frame[9] * z, s.ref[1] + s.frame[4] * x + s.frame[7] * y + s.frame[10] * z, s.ref[2] + s.frame[5] * x + s.frame[8] * y + s.frame[11] * z, size);
      if (t.alt > 2200 && t.rpm > 0.5 && sp.id !== 'sparrow') for (const e of sp.engines) at(e.x - e.len * 1.5, e.y, e.z, e.r * 0.8);
      if (Math.abs(t.g) > 4) for (const z of [-1, 1]) at(sp.wing.xLE - sp.span * 0.45, sp.wing.y, (z * sp.span) / 2, 0.15);
    }
    if (this.lesson) this.runLesson(dt, s);
  }

  private runLesson(dt: number, s: BodySnapshot) {
    const l = this.lesson!;
    const def = LESSONS[l.idx];
    l.t += dt;
    if (def.engineFailAt && !l.engineFailed && l.t > def.engineFailAt) {
      l.engineFailed = true;
      this.send({ t: 'fail', id: 1, engine: 0, fire: false });
    }
    if (l.done || l.failed) return;
    const ctx: LessonCtx = { tel: s.tel, ctl: this.ctl, x: s.ref[0], z: s.ref[2], t: l.t, mem: l.mem, dt };
    const fail = l.t > 1 ? def.fail?.(ctx) : null;
    if (fail) { l.failed = fail; return; }
    if (l.t > 0.5 && def.steps[l.step].check(ctx)) {
      l.step++;
      l.mem = {};
      audio.ui('click');
      if (l.step >= def.steps.length) {
        l.step = def.steps.length - 1;
        l.done = true;
        try {
          const done: number[] = JSON.parse(localStorage.getItem('airboom.lessons') || '[]');
          localStorage.setItem('airboom.lessons', JSON.stringify([...new Set([...done, def.id])]));
        } catch { /* хранилище недоступно */ }
      }
    }
  }

  private sound(a: Actor | undefined, frozen: boolean) {
    const s = a?.snap;
    if (!s || (this.mode === 'menu' && !a)) { audio.silence(); return; }
    const sp = a.view.sp;
    const dx = s.ref[0] - this.cam.x, dy = s.ref[1] - this.cam.y, dz = s.ref[2] - this.cam.z;
    const d = Math.hypot(dx, dy, dz) || 1;
    // скорость сближения источника с камерой (камера сзади движется вместе с самолётом)
    const moving = this.camMode === 5 || this.camMode === 3;
    const radial = moving ? -(s.frame[3] * dx + s.frame[5] * dz) / d * s.tel.tas : 0;
    this.gearMoving = Math.abs(s.surf.gear - this.prevGear) > 0.001;
    this.prevGear = s.surf.gear;
    audio.update({
      engine: sp.engines[0].type, size: sp.length, rpm: s.tel.rpm, throttle: s.tel.throttle, speed: s.tel.tas, fire: s.tel.fire,
      running: s.tel.engines.some((e) => e < 2) && s.tel.fuel > 0, dist: Math.max(0, d - sp.length), radial, cockpit: this.camMode === 1,
      gearMoving: this.gearMoving, stall: s.tel.stall && this.mode === 'flight', paused: frozen || !!this.replay, timeScale: this.timeScale,
    });
  }

  private emitHud() {
    const a = this.actors.get(1);
    const t = a?.snap?.tel ?? null;
    const warnings: string[] = [];
    if (t) {
      if (t.stall) warnings.push('СВАЛИВАНИЕ');
      if (t.overspeed) warnings.push('ПРЕВЫШЕНИЕ СКОРОСТИ');
      if (t.fire) warnings.push('ПОЖАР');
      if (t.leak) warnings.push('УТЕЧКА ТОПЛИВА');
      if (t.engines.some((e) => e >= 2)) warnings.push('ОТКАЗ ДВИГАТЕЛЯ');
      if (t.gearBroken) warnings.push('ШАССИ ПОВРЕЖДЕНО');
      if (t.lostWing) warnings.push('ПОТЕРЯ КРЫЛА');
      if (t.fuel < t.fuelCap * 0.08) warnings.push(t.fuel < 1 ? 'НЕТ ТОПЛИВА' : 'МАЛО ТОПЛИВА');
      if (!t.onGround && t.agl < 250 && t.vs < -4 && t.gear < 0.9) warnings.push('ШАССИ УБРАНО');
      if (!t.onGround && t.agl < 120 && t.vs < -12) warnings.push('ЗЕМЛЯ! ТЯНИ ВВЕРХ');
    }
    let debug: HudState['debug'] = null;
    if (this.showDebug) {
      let nodes = 0, beams = 0;
      for (const x of this.actors.values()) { nodes += x.view.st.n; beams += x.view.st.ba.length; }
      debug = { fps: this.fps, phys: this.physMs, nodes, beams, tris: this.engine.triangles, calls: this.engine.drawCalls, simRatio: this.simRatio };
    }
    const l = this.lesson;
    const def = l ? LESSONS[l.idx] : null;
    this.onHud({
      tel: t, camera: CAMERAS[this.camMode], timeScale: this.timeScale, paused: this.paused, showHud: this.showHud, message: this.message,
      replay: this.replay ? { pos: this.replay.pos, len: this.replayBuf.length - 1, playing: this.replay.playing, speed: this.replay.speed } : null,
      lesson: l && def ? { title: `Урок ${def.id}: ${def.title}`, step: l.step, total: def.steps.length, hint: def.steps[l.step].hint, goal: def.steps[l.step].goal, done: l.done, failed: l.failed } : null,
      debug, warnings,
    });
  }

  /** Позиция и курс игрока для карты. */
  playerPose() {
    const s = this.actors.get(1)?.snap;
    return s ? { x: s.ref[0], y: s.ref[1], z: s.ref[2], heading: Math.atan2(s.frame[5], s.frame[3]) } : null;
  }

  /** Обломки в районе — используется камерой крушения и картой. */
  riverAt = riverX;

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onEsc);
    this.worker.terminate();
    this.input.dispose();
    this.engine.dispose();
    clearMaterials();
  }
}

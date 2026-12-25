// Просмотрщик моделей: обычный вид, сетка, нормали, узлы и балки, нагрузка; виды с пяти сторон.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { AircraftView, type ViewMode } from '../aircraft/view';
import { Sim } from '../physics/sim';
import { RUNWAYS } from '../world/layout';
import { Btn } from './common';

const MODES: [ViewMode, string][] = [['normal', 'Обычный'], ['wire', 'Сетка'], ['normals', 'Нормали'], ['nodes', 'Узлы и балки'], ['stress', 'Нагрузка']];
const VIEWS: [string, [number, number, number] | null][] = [['Вращение', null], ['Спереди', [1, 0.02, 0]], ['Сзади', [-1, 0.02, 0]], ['Сбоку', [0, 0.02, 1]], ['Сверху', [0.001, 1, 0]], ['Снизу', [0.001, -1, 0]]];

export function Preview({ plane }: { plane: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<ViewMode>('normal');
  const [dir, setDir] = useState<[number, number, number] | null>(null);
  const [info, setInfo] = useState('');
  const opts = useRef({ mode, dir });
  opts.current = { mode, dir };

  useEffect(() => {
    const el = host.current!;
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    el.appendChild(r.domElement);
    r.domElement.style.cssText = 'width:100%;height:100%;display:block';
    const scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.6;
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    scene.add(sun);
    const view = new AircraftView(plane, 0, 'preview');
    let snap = view.restSnapshot();
    const origin = new THREE.Vector3(...snap.ref);
    scene.add(view.group);
    const L = Math.max(view.sp.length, view.sp.span);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(L * 0.75, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#2b3038', roughness: 0.85, transparent: true, opacity: 0.85 }));
    floor.position.y = view.st.groundY - snap.ref[1];
    floor.receiveShadow = true;
    sun.position.set(L, L * 1.5, L * 0.6);
    sun.castShadow = true;
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -L; sc.right = sc.top = L; sc.far = L * 5;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.normalBias = 0.05;
    scene.add(floor);
    const cam = new THREE.PerspectiveCamera(30, 1, 0.5, 3000);
    let yaw = 0.7, pitch = 0.22, zoom = 1, drag = false, raf = 0, current: ViewMode = 'normal', stressSnap: typeof snap | null = null;
    const down = () => (drag = true), up = () => (drag = false);
    const move = (e: PointerEvent) => { if (drag) { yaw += e.movementX * 0.008; pitch = Math.max(-1.3, Math.min(1.4, pitch + e.movementY * 0.006)); if (opts.current.dir) setDir(null); } };
    const wheel = (e: WheelEvent) => { zoom = Math.max(0.25, Math.min(3, zoom * (1 + Math.sign(e.deltaY) * 0.1))); e.preventDefault(); };
    r.domElement.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointermove', move);
    r.domElement.addEventListener('wheel', wheel, { passive: false });
    const base = () => `Узлы: ${view.st.n} · Балки: ${view.st.ba.length} · Треугольники: ${Math.round(view.triangles).toLocaleString('ru')}`;
    setInfo(base());
    let last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const o = opts.current;
      const w = el.clientWidth, h = el.clientHeight;
      if (r.domElement.width !== Math.floor(w * r.getPixelRatio()) || r.domElement.height !== Math.floor(h * r.getPixelRatio())) {
        r.setSize(w, h, false);
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
      }
      if (o.mode !== current) {
        current = o.mode;
        if (current === 'stress' && !stressSnap) {
          // настоящий расчёт: самолёт под собственным весом на стойках шасси
          const sim = new Sim();
          const R = RUNWAYS[2];
          const b = sim.spawn({ id: 1, spec: plane, x: R.x, z: R.z, alt: null, heading: 0, speed: 0, fuel: 1, throttle: 0, gear: true, flaps: 0 });
          for (let i = 0; i < 900; i++) sim.step();
          stressSnap = sim.snapshot(b, true);
        }
        view.setMode(current);
        view.update(current === 'stress' ? stressSnap! : snap, dt, current === 'stress' ? new THREE.Vector3(...stressSnap!.ref) : origin, 0);
        floor.visible = current === 'normal';
        setInfo(base() + (current === 'stress' ? ' · цвет: синий — без нагрузки, красный — у предела текучести' : ''));
      }
      if (!o.dir && !drag) yaw += dt * 0.25;
      const d = (L * 2.1 * zoom) / Math.min(1.25, Math.max(0.6, cam.aspect * 0.75));
      const v = o.dir ? new THREE.Vector3(...o.dir).normalize() : new THREE.Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
      cam.position.copy(v).multiplyScalar(d);
      if (o.dir && o.dir[1] < -0.5) floor.visible = false;
      else if (current === 'normal') floor.visible = true;
      cam.lookAt(0, 0, 0);
      r.render(scene, cam);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointermove', move);
      view.dispose();
      pm.dispose();
      r.dispose();
      r.forceContextLoss();
      r.domElement.remove();
    };
  }, [plane]);

  useEffect(() => { setMode('normal'); }, [plane]);

  return (
    <div className="relative h-full w-full">
      <div ref={host} className="absolute inset-0 cursor-grab" />
      <div className="absolute left-2 top-2 flex flex-wrap gap-1">{MODES.map(([m, n]) => <Btn key={m} active={mode === m} onClick={() => setMode(m)} className="!px-2 !py-1 !text-xs">{n}</Btn>)}</div>
      <div className="absolute bottom-7 left-2 flex flex-wrap gap-1">{VIEWS.map(([n, v]) => <Btn key={n} active={String(dir) === String(v)} onClick={() => setDir(v)} className="!px-2 !py-1 !text-xs">{n}</Btn>)}</div>
      <div className="absolute bottom-1 left-2 text-[11px] text-white/60">{info}</div>
    </div>
  );
}

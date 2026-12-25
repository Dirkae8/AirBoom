// Картинки плиток меню рендерятся из настоящих 3D-моделей игры.
import * as THREE from 'three';
import { AircraftView } from '../aircraft/view';

let cache: Record<string, string> | null = null;

export function tileImages(): Record<string, string> {
  if (cache) return cache;
  cache = {};
  try {
    const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    r.setSize(640, 400);
    r.toneMapping = THREE.ACESFilmicToneMapping;
    const shot = (plane: string, dir: [number, number, number], dist: number, top: string, bottom: string, wire = false) => {
      const scene = new THREE.Scene();
      const c = document.createElement('canvas');
      c.width = 4; c.height = 256;
      const g = c.getContext('2d')!;
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, top);
      gr.addColorStop(1, bottom);
      g.fillStyle = gr;
      g.fillRect(0, 0, 4, 256);
      const bg = new THREE.CanvasTexture(c);
      bg.colorSpace = THREE.SRGBColorSpace;
      scene.background = bg;
      scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x403020, 1.6));
      const sun = new THREE.DirectionalLight(0xffe0b8, 3);
      sun.position.set(1, 1.2, 0.6);
      scene.add(sun);
      const view = new AircraftView(plane, 1, 'thumb');
      view.update(view.restSnapshot(), 0, new THREE.Vector3(...view.restSnapshot().ref), 0);
      if (wire) view.setMode('wire');
      scene.add(view.group);
      const cam = new THREE.PerspectiveCamera(32, 1.6, 0.5, 2000);
      cam.position.set(...dir).normalize().multiplyScalar(view.sp.length * dist);
      cam.lookAt(0, 0, 0);
      r.render(scene, cam);
      const url = r.domElement.toDataURL('image/jpeg', 0.82);
      view.dispose();
      return url;
    };
    cache.free = shot('falcon', [1, 0.45, 0.8], 1.9, '#1d2f63', '#f0884a');
    cache.tutorial = shot('sparrow', [1, 0.25, -0.9], 2.1, '#2f6fbe', '#cfe4f5');
    cache.mods = shot('titan', [0.6, 0.8, 1], 1.6, '#0b1220', '#1c2c44', true);
    cache.settings = shot('executive', [0.25, 0.9, 0.55], 1.8, '#20262f', '#4a5564');
    cache.exit = shot('vector', [-1, 0.15, 0.5], 2.2, '#151b33', '#7a4a5a');
    r.dispose();
    r.forceContextLoss();
  } catch { /* без картинок плитки остаются тёмными */ }
  return cache;
}

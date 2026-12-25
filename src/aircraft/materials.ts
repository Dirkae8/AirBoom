// PBR-материалы и текстуры, нарисованные кодом.
import * as THREE from 'three';
import { mulberry } from '../core/math';
import type { Spec } from './specs';
import type { MatKey } from './geometry';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function tex(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = false;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

function fuselageTexture(sp: Spec) {
  const W = 2048, H = 1024;
  const [c, g] = canvas(W, H);
  const rnd = mulberry(sp.length * 10);
  g.fillStyle = sp.color;
  g.fillRect(0, 0, W, H);
  const fighter = sp.id === 'falcon';
  const sym = (fn: (v: number, dir: number) => void) => { fn(0.25, 1); fn(0.75, -1); };
  if (fighter) {
    for (let i = 0; i < 70; i++) {
      g.fillStyle = i % 2 ? 'rgba(60,70,82,0.25)' : 'rgba(170,180,190,0.18)';
      g.beginPath();
      g.ellipse(rnd() * W, rnd() * H, 40 + rnd() * 150, 20 + rnd() * 70, rnd(), 0, 7);
      g.fill();
    }
    g.fillStyle = '#2a2f35';
    g.fillRect(0, 0, W * 0.08, H);
    g.fillRect(W * 0.17, 0, W * 0.2, H * 0.07);
    g.fillRect(W * 0.17, H * 0.93, W * 0.2, H * 0.07);
  } else {
    // брюхо и полосы
    g.fillStyle = 'rgba(130,140,150,0.35)';
    g.fillRect(0, H * 0.4, W, H * 0.2);
    sym((v, d) => {
      const y = (v + d * 0.045) * H;
      g.fillStyle = sp.accent;
      g.beginPath();
      g.moveTo(W * 0.1, y - 8);
      g.lineTo(W * 0.66, y - 8);
      g.quadraticCurveTo(W * 0.82, y - 8 - d * 40, W, (v - d * 0.23) * H);
      g.lineTo(W, (v + d * 0.08) * H);
      g.quadraticCurveTo(W * 0.78, y + 16, W * 0.66, y + 12);
      g.lineTo(W * 0.1, y + 12);
      g.fill();
    });
  }
  // панели и заклёпки
  g.strokeStyle = 'rgba(30,40,50,0.22)';
  g.lineWidth = 1.2;
  const panels = 30;
  for (let i = 1; i < panels; i++) {
    const x = (i / panels) * W;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    g.fillStyle = 'rgba(30,35,45,0.3)';
    for (let y = 4; y < H; y += 12) g.fillRect(x + 4, y, 1.6, 1.6);
  }
  for (let j = 0; j < 14; j++) {
    const y = (j / 14) * H;
    g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
  }
  // окна, двери, люки, надписи
  const px = 2048 / sp.length; // пикселей на метр по длине
  const py = 1024 / (2 * Math.PI * sp.fr); // по окружности
  sym((v, d) => {
    const y = (v - d * 0.028) * H;
    if (!fighter && sp.id !== 'sparrow') {
      const step = sp.id === 'executive' ? 1.25 : 0.56;
      for (let x = (sp.nose + 0.08) * W; x < (1 - sp.tail * 0.9) * W; x += step * px) {
        g.fillStyle = '#c9ced3';
        g.beginPath(); g.ellipse(x, y, 0.16 * px, 0.23 * py, 0, 0, 7); g.fill();
        g.fillStyle = '#10202e';
        g.beginPath(); g.ellipse(x, y, 0.12 * px, 0.18 * py, 0, 0, 7); g.fill();
      }
      g.strokeStyle = 'rgba(30,35,45,0.8)';
      g.lineWidth = 2;
      for (const t of [sp.nose + 0.03, 0.5, 1 - sp.tail * 0.8]) {
        g.strokeRect(t * W, y - Math.min(0.55, sp.fr * 0.45) * py, Math.min(0.9, sp.fr * 0.6) * px, Math.min(1.9, sp.fr * 1.2) * py);
        g.fillStyle = 'rgba(210,60,30,0.7)';
        g.fillRect(t * W + 5, y - Math.min(0.55, sp.fr * 0.45) * py - 6, 16, 3);
      }
      for (const t of [0.24, 0.66]) g.strokeRect(t * W, (v + d * 0.12) * H - 0.5 * py, 1.4 * px, py);
    }
    // название
    g.save();
    g.translate((fighter ? 0.66 : sp.nose + 0.2) * W, (v - d * 0.1) * H);
    if (d > 0) g.scale(-1, 1); else g.scale(1, -1);
    g.fillStyle = fighter ? '#2a3038' : sp.accent;
    g.font = `bold ${Math.round(Math.min(1.1, sp.fr * 0.55) * py)}px sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.scale(px / py, 1);
    g.fillText(fighter ? 'AB-F1' : sp.id === 'sparrow' ? 'AB-17' : 'AIRBOOM', 0, 0);
    g.restore();
  });
  // грязь и царапины
  for (let i = 0; i < 500; i++) {
    const y = H * (0.5 + (rnd() - 0.5) * 0.45);
    g.fillStyle = `rgba(80,70,55,${rnd() * 0.07})`;
    g.fillRect(rnd() * W, y, 10 + rnd() * 80, 1 + rnd() * 5);
  }
  g.strokeStyle = 'rgba(90,90,90,0.25)';
  g.lineWidth = 0.8;
  for (let i = 0; i < 140; i++) {
    const x = rnd() * W, y = rnd() * H;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 30 - 10, y + rnd() * 6 - 3); g.stroke();
  }
  return tex(c);
}

function wingTexture(sp: Spec) {
  const W = 1024, H = 512;
  const [c, g] = canvas(W, H);
  const rnd = mulberry(sp.span * 100);
  g.fillStyle = sp.id === 'falcon' ? sp.color : '#d5d9de';
  g.fillRect(0, 0, W, H);
  if (sp.id === 'sparrow') { g.fillStyle = sp.color; g.fillRect(0, 0, W, H); g.fillStyle = sp.accent; g.fillRect(W * 0.86, 0, W * 0.14, H); }
  // металлическая передняя кромка
  g.fillStyle = 'rgba(120,130,140,0.55)';
  g.fillRect(0, 0, W, H * 0.07);
  g.fillStyle = 'rgba(100,105,112,0.25)';
  g.fillRect(W * 0.05, H * 0.2, W * 0.5, H * 0.4);
  g.strokeStyle = 'rgba(30,40,50,0.28)';
  g.lineWidth = 1.2;
  for (let i = 1; i < 18; i++) { g.beginPath(); g.moveTo((i / 18) * W, 0); g.lineTo((i / 18) * W, H); g.stroke(); }
  for (const v of [0.18, 0.45, 0.72]) {
    g.beginPath(); g.moveTo(0, v * H); g.lineTo(W, v * H); g.stroke();
    g.fillStyle = 'rgba(30,35,45,0.3)';
    for (let x = 3; x < W; x += 9) g.fillRect(x, v * H + 4, 1.5, 1.5);
  }
  g.strokeStyle = 'rgba(40,40,40,0.5)';
  for (let i = 0; i < 6; i++) g.strokeRect(rnd() * W * 0.9, H * (0.25 + rnd() * 0.35), 26, 18);
  for (let i = 0; i < 300; i++) {
    g.fillStyle = `rgba(70,65,55,${rnd() * 0.08})`;
    g.fillRect(rnd() * W, H * (0.3 + rnd() * 0.7), 2 + rnd() * 5, 10 + rnd() * 50);
  }
  const t = tex(c);
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export interface PanelCanvas { canvas: HTMLCanvasElement; texture: THREE.CanvasTexture }

export function drawPanel(p: PanelCanvas, ias: number, alt: number, vs: number, pitch: number, roll: number, hdg: number, rpm: number, fuel: number) {
  const g = p.canvas.getContext('2d')!;
  g.fillStyle = '#1b1e22';
  g.fillRect(0, 0, 768, 192);
  const dial = (x: number, label: string, value: number, frac: number) => {
    g.fillStyle = '#050607';
    g.beginPath(); g.arc(x, 90, 66, 0, 7); g.fill();
    g.strokeStyle = '#8a9099'; g.lineWidth = 3; g.stroke();
    g.lineWidth = 2;
    for (let i = 0; i <= 10; i++) {
      const a = 0.75 * Math.PI + (i / 10) * 1.5 * Math.PI;
      g.beginPath(); g.moveTo(x + Math.cos(a) * 52, 90 + Math.sin(a) * 52); g.lineTo(x + Math.cos(a) * 62, 90 + Math.sin(a) * 62); g.stroke();
    }
    const a = 0.75 * Math.PI + Math.max(0, Math.min(1, frac)) * 1.5 * Math.PI;
    g.strokeStyle = '#ff9a2e'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(x, 90); g.lineTo(x + Math.cos(a) * 54, 90 + Math.sin(a) * 54); g.stroke();
    g.fillStyle = '#e8edf2'; g.font = 'bold 20px sans-serif'; g.textAlign = 'center';
    g.fillText(String(Math.round(value)), x, 130);
    g.font = '13px sans-serif'; g.fillText(label, x, 172);
  };
  dial(75, 'СКОРОСТЬ км/ч', ias * 3.6, ias / 300);
  dial(225, 'ВЫСОТА м', alt, (alt % 1000) / 1000);
  // авиагоризонт
  g.save();
  g.beginPath(); g.arc(384, 90, 70, 0, 7); g.clip();
  g.translate(384, 90);
  g.rotate(-roll);
  const off = pitch * 130;
  g.fillStyle = '#2f7ed8'; g.fillRect(-120, -200 + off, 240, 200);
  g.fillStyle = '#7a5230'; g.fillRect(-120, off, 240, 200);
  g.strokeStyle = '#fff'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(-80, off); g.lineTo(80, off); g.stroke();
  g.restore();
  g.strokeStyle = '#ffcf3a'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(350, 90); g.lineTo(372, 90); g.moveTo(396, 90); g.lineTo(418, 90); g.stroke();
  dial(543, 'ВАРИОМЕТР м/с', vs, 0.5 + vs / 40);
  dial(693, `КУРС ${Math.round((hdg + 90 + 360) % 360)}°`, rpm * 100, rpm);
  g.fillStyle = fuel < 0.15 ? '#ff5040' : '#6ee787';
  g.fillRect(640, 6, fuel * 110, 8);
  p.texture.needsUpdate = true;
}

/** 1 — камера в кабине: внутренняя сторона носа не закрывает обзор. */
export const cockpitUniform = { value: 0 };

/** Обратная сторона обшивки выглядит как грунтованный металл. */
function insideColor(m: THREE.MeshStandardMaterial) {
  m.side = THREE.DoubleSide;
  m.onBeforeCompile = (s) => {
    s.uniforms.cockpit = cockpitUniform;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float cockpit;').replace('#include <color_fragment>', '#include <color_fragment>\n if(cockpit>0.5 && !gl_FrontFacing){ vec3 cd=normalize(-vViewPosition); if(-cd.z>0.72 && cd.y<0.2) discard; }\n if(!gl_FrontFacing){ diffuseColor.rgb = vec3(0.13,0.17,0.12)*(0.6+0.4*step(0.5,fract(vViewPosition.x*2.0))); }');
  };
  m.customProgramCacheKey = () => 'inside';
}

export type Materials = Record<MatKey, THREE.MeshStandardMaterial> & { panelCanvas: PanelCanvas };

const cache = new Map<string, Materials>();

/** Игровые материалы изменяются рендерером (каскадные тени), поэтому сбрасываются вместе с ним. */
export function clearMaterials() {
  cache.clear();
}

export function materialsFor(sp: Spec, set = 'game'): Materials {
  let m = cache.get(set + sp.id);
  if (m) return m;
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...o });
  const [pc] = canvas(768, 192);
  const panelTex = tex(pc);
  panelTex.flipY = true;
  m = {
    fuselage: std({ map: fuselageTexture(sp), roughness: 0.38, metalness: 0.25 }),
    wing: std({ map: wingTexture(sp), roughness: 0.42, metalness: 0.35 }),
    accent: std({ color: sp.accent, roughness: 0.35, metalness: 0.3 }),
    metal: std({ color: '#aab2ba', roughness: 0.3, metalness: 0.85, side: THREE.DoubleSide }),
    dark: std({ color: '#1c1f23', roughness: 0.75, metalness: 0.3, side: THREE.DoubleSide }),
    glass: std({ color: '#38607a', roughness: 0.04, metalness: 0.9, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }),
    interior: std({ color: '#5b6068', roughness: 0.9 }),
    seat: std({ color: '#25406b', roughness: 0.85 }),
    panel: new THREE.MeshStandardMaterial({ map: panelTex, emissive: '#ffffff', emissiveMap: panelTex, emissiveIntensity: 0.55, color: '#444', vertexColors: true, side: THREE.DoubleSide }),
    lightR: std({ color: '#ff2a1a', emissive: '#ff2a1a', emissiveIntensity: 2.5 }),
    lightG: std({ color: '#1aff5a', emissive: '#1aff5a', emissiveIntensity: 2.5 }),
    lightW: std({ color: '#ffffff', emissive: '#fff4d8', emissiveIntensity: 2 }),
    nozzle: std({ color: '#5a4b42', roughness: 0.45, metalness: 0.9, side: THREE.DoubleSide }),
    panelCanvas: { canvas: pc, texture: panelTex },
  };
  for (const k of ['fuselage', 'wing', 'accent'] as const) insideColor(m[k]);
  cache.set(set + sp.id, m);
  return m;
}

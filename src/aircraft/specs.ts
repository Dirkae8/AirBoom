// Характеристики шести вымышленных самолётов. Оси: X — вперёд, Y — вверх, Z — вправо.
export interface EngineSpec {
  x: number; y: number; z: number; r: number; len: number;
  type: 'fan' | 'prop' | 'mil';
  mount: 'wing' | 'fuselage' | 'nose' | 'internal';
}
export interface GearSpec { x: number; z: number; len: number; wr: number; wheels: number; steer: boolean }
export interface SurfaceSpec { xLE: number; y: number; z0: number; root: number; tip: number; span: number; sweep: number; dihedral: number }

export interface Spec {
  id: string; name: string; type: string; desc: string;
  length: number; span: number; mtow: number; empty: number; fuelCap: number;
  fr: number; // радиус фюзеляжа
  frY: number; // высота/ширина
  nose: number; tail: number; upsweep: number; // доли длины
  wing: SurfaceSpec & { thick: number; incidence: number };
  htail: SurfaceSpec;
  vtail: { xLE: number; y: number; root: number; tip: number; height: number; sweep: number };
  twinTail?: boolean;
  engines: EngineSpec[];
  thrust: number; // Н на двигатель (статическая)
  power?: number; // Вт для поршневого
  ab?: number; // множитель форсажа
  sfc: number; // кг/с топлива на двигатель при полной тяге
  gear: GearSpec[];
  clMax: number; flapCl: number; cd0: number; gUlt: number; vne: number; // м/с приборная
  frames: number; ring: number; wingSta: number;
  rollRate: number; pitchRate: number;
  color: string; accent: string;
  retract: boolean;
}

export const SPECS: Spec[] = [
  {
    id: 'titan', name: 'AB-900 Titan', type: 'Крупный лайнер', desc: 'Четыре турбовентиляторных двигателя. Тяжёлый, инертный, огромный запас топлива.',
    length: 71, span: 65, mtow: 350000, empty: 180000, fuelCap: 140000, fr: 3.3, frY: 1.1, nose: 0.13, tail: 0.3, upsweep: 0.75,
    wing: { xLE: 10, y: -1.6, z0: 2.2, root: 15, tip: 3.6, span: 30.3, sweep: 34, dihedral: 6, thick: 0.12, incidence: 2.5 },
    htail: { xLE: -23, y: 1.0, z0: 1.2, root: 8, tip: 2.8, span: 10.8, sweep: 36, dihedral: 7 },
    vtail: { xLE: -21, y: 2.6, root: 12, tip: 4, height: 11, sweep: 42 },
    engines: [-1, 1].flatMap((s) => [
      { x: 8, y: -3.5, z: s * 11, r: 1.55, len: 5.6, type: 'fan' as const, mount: 'wing' as const },
      { x: 2, y: -3.0, z: s * 20, r: 1.55, len: 5.6, type: 'fan' as const, mount: 'wing' as const },
    ]),
    thrust: 290000, sfc: 2.6,
    gear: [
      { x: 24, z: 0, len: 5.6, wr: 0.65, wheels: 2, steer: true },
      { x: -1, z: -5.5, len: 5.6, wr: 0.75, wheels: 4, steer: false },
      { x: -1, z: 5.5, len: 5.6, wr: 0.75, wheels: 4, steer: false },
    ],
    clMax: 1.45, flapCl: 0.95, cd0: 0.018, gUlt: 3.8, vne: 200, frames: 40, ring: 12, wingSta: 16,
    rollRate: 0.3, pitchRate: 0.12, color: '#eef1f5', accent: '#0f3d7a', retract: true,
  },
  {
    id: 'vector', name: 'AB-320 Vector', type: 'Стандартный лайнер', desc: 'Два двигателя под крылом. Основная рабочая лошадь.',
    length: 38, span: 36, mtow: 78000, empty: 43000, fuelCap: 19000, fr: 2.0, frY: 1.05, nose: 0.14, tail: 0.3, upsweep: 0.75,
    wing: { xLE: 5, y: -1.1, z0: 1.4, root: 7, tip: 1.7, span: 16.8, sweep: 27, dihedral: 5.5, thick: 0.12, incidence: 2.5 },
    htail: { xLE: -12.6, y: 0.6, z0: 0.7, root: 4, tip: 1.4, span: 5.7, sweep: 32, dihedral: 6 },
    vtail: { xLE: -10.8, y: 1.6, root: 6.2, tip: 2, height: 6.2, sweep: 40 },
    engines: [-1, 1].map((s) => ({ x: 4.2, y: -2.2, z: s * 5.8, r: 1.05, len: 3.4, type: 'fan' as const, mount: 'wing' as const })),
    thrust: 118000, sfc: 1.1,
    gear: [
      { x: 13, z: 0, len: 3.6, wr: 0.42, wheels: 2, steer: true },
      { x: -0.8, z: -3.8, len: 3.6, wr: 0.58, wheels: 2, steer: false },
      { x: -0.8, z: 3.8, len: 3.6, wr: 0.58, wheels: 2, steer: false },
    ],
    clMax: 1.5, flapCl: 1.0, cd0: 0.019, gUlt: 3.8, vne: 200, frames: 26, ring: 10, wingSta: 13,
    rollRate: 0.42, pitchRate: 0.17, color: '#f3f4f6', accent: '#e8641b', retract: true,
  },
  {
    id: 'regional', name: 'AB-190 Regional', type: 'Стандартный лайнер', desc: 'Двигатели у хвоста, Т-образное оперение.',
    length: 36, span: 29, mtow: 50000, empty: 28000, fuelCap: 11000, fr: 1.65, frY: 1.08, nose: 0.14, tail: 0.28, upsweep: 0.65,
    wing: { xLE: 1.5, y: -1.0, z0: 1.1, root: 5.6, tip: 1.4, span: 13.6, sweep: 25, dihedral: 4.5, thick: 0.115, incidence: 2.5 },
    htail: { xLE: -17.2, y: 7.0, z0: 0.1, root: 3.2, tip: 1.3, span: 5.2, sweep: 28, dihedral: -1 },
    vtail: { xLE: -10.8, y: 1.3, root: 6, tip: 3.2, height: 5.7, sweep: 45 },
    engines: [-1, 1].map((s) => ({ x: -9.5, y: 0.6, z: s * 2.75, r: 0.8, len: 3.6, type: 'fan' as const, mount: 'fuselage' as const })),
    thrust: 70000, sfc: 0.65,
    gear: [
      { x: 12.5, z: 0, len: 2.7, wr: 0.36, wheels: 2, steer: true },
      { x: -3.4, z: -2.6, len: 2.7, wr: 0.48, wheels: 2, steer: false },
      { x: -3.4, z: 2.6, len: 2.7, wr: 0.48, wheels: 2, steer: false },
    ],
    clMax: 1.5, flapCl: 0.95, cd0: 0.02, gUlt: 4, vne: 195, frames: 24, ring: 10, wingSta: 12,
    rollRate: 0.5, pitchRate: 0.19, color: '#f1f3f5', accent: '#14806a', retract: true,
  },
  {
    id: 'executive', name: 'AB-70 Executive', type: 'Бизнес-джет', desc: 'Быстрый и отзывчивый частный самолёт.',
    length: 21, span: 20, mtow: 18000, empty: 10500, fuelCap: 5500, fr: 1.15, frY: 1.05, nose: 0.2, tail: 0.3, upsweep: 0.6,
    wing: { xLE: 1.4, y: -0.7, z0: 0.8, root: 3.6, tip: 1.1, span: 9.4, sweep: 24, dihedral: 3.5, thick: 0.11, incidence: 2 },
    htail: { xLE: -10.1, y: 4.0, z0: 0.05, root: 2.1, tip: 0.9, span: 3.6, sweep: 30, dihedral: -1 },
    vtail: { xLE: -6.4, y: 0.9, root: 3.8, tip: 2, height: 3.2, sweep: 45 },
    engines: [-1, 1].map((s) => ({ x: -5.2, y: 0.45, z: s * 1.85, r: 0.55, len: 2.4, type: 'fan' as const, mount: 'fuselage' as const })),
    thrust: 32000, sfc: 0.26,
    gear: [
      { x: 7, z: 0, len: 1.75, wr: 0.27, wheels: 1, steer: true },
      { x: -1.4, z: -1.9, len: 1.75, wr: 0.34, wheels: 1, steer: false },
      { x: -1.4, z: 1.9, len: 1.75, wr: 0.34, wheels: 1, steer: false },
    ],
    clMax: 1.5, flapCl: 0.85, cd0: 0.021, gUlt: 4.5, vne: 200, frames: 17, ring: 9, wingSta: 10,
    rollRate: 0.8, pitchRate: 0.26, color: '#e9e4da', accent: '#7a1f2b', retract: true,
  },
  {
    id: 'sparrow', name: 'AB-17 Sparrow', type: 'Частный винтовой', desc: 'Один поршневой двигатель, высокоплан. Идеален для обучения.',
    length: 8.3, span: 11, mtow: 1100, empty: 760, fuelCap: 150, fr: 0.62, frY: 1.12, nose: 0.22, tail: 0.55, upsweep: 0.5,
    wing: { xLE: 1.35, y: 0.82, z0: 0.45, root: 1.65, tip: 1.25, span: 5.5, sweep: 0, dihedral: 2, thick: 0.13, incidence: 2 },
    htail: { xLE: -3.15, y: 0.2, z0: 0.12, root: 1.1, tip: 0.7, span: 1.75, sweep: 8, dihedral: 0 },
    vtail: { xLE: -2.8, y: 0.35, root: 1.4, tip: 0.65, height: 1.45, sweep: 36 },
    engines: [{ x: 3.45, y: 0, z: 0, r: 0.42, len: 1.0, type: 'prop', mount: 'nose' }],
    thrust: 2900, power: 134000, sfc: 0.0105,
    gear: [
      { x: 2.7, z: 0, len: 1.25, wr: 0.2, wheels: 1, steer: true },
      { x: 0.35, z: -1.25, len: 1.25, wr: 0.23, wheels: 1, steer: false },
      { x: 0.35, z: 1.25, len: 1.25, wr: 0.23, wheels: 1, steer: false },
    ],
    clMax: 1.6, flapCl: 0.8, cd0: 0.03, gUlt: 5.5, vne: 82, frames: 11, ring: 8, wingSta: 8,
    rollRate: 1.1, pitchRate: 0.45, color: '#f5f5f0', accent: '#c0392b', retract: false,
  },
  {
    id: 'falcon', name: 'AB-F1 Falcon', type: 'Истребитель', desc: 'Два двигателя с форсажем. Тяговооружённость около единицы.',
    length: 19, span: 14, mtow: 27000, empty: 14500, fuelCap: 7500, fr: 1.15, frY: 0.82, nose: 0.34, tail: 0.14, upsweep: 0.1,
    wing: { xLE: 1.8, y: 0.05, z0: 1.05, root: 6.2, tip: 1.6, span: 6.6, sweep: 40, dihedral: -1, thick: 0.055, incidence: 0.5 },
    htail: { xLE: -5.8, y: -0.1, z0: 1.15, root: 3.0, tip: 1.0, span: 3.5, sweep: 45, dihedral: -2 },
    vtail: { xLE: -3.8, y: 0.8, root: 3.6, tip: 1.3, height: 3.1, sweep: 45 },
    twinTail: true,
    engines: [-1, 1].map((s) => ({ x: -7.1, y: -0.05, z: s * 0.62, r: 0.55, len: 4.2, type: 'mil' as const, mount: 'internal' as const })),
    thrust: 76000, ab: 1.65, sfc: 1.0,
    gear: [
      { x: 5.2, z: 0, len: 2.0, wr: 0.3, wheels: 1, steer: true },
      { x: -1.6, z: -1.8, len: 2.0, wr: 0.45, wheels: 1, steer: false },
      { x: -1.6, z: 1.8, len: 2.0, wr: 0.45, wheels: 1, steer: false },
    ],
    clMax: 1.55, flapCl: 0.6, cd0: 0.022, gUlt: 11, vne: 420, frames: 19, ring: 10, wingSta: 9,
    rollRate: 3.2, pitchRate: 0.75, color: '#7d8894', accent: '#2f3740', retract: true,
  },
];

export const specById = (id: string) => SPECS.find((s) => s.id === id) ?? SPECS[1];

/** Сечение фюзеляжа, t: 0 — нос, 1 — хвост. */
export function fuselageSection(sp: Spec, t: number) {
  const x = sp.length / 2 - t * sp.length;
  let k = 1;
  let y = 0;
  if (t < sp.nose) {
    const q = t / sp.nose;
    k = sp.id === 'falcon' ? Math.pow(q, 0.75) : Math.sqrt(Math.max(0, 1 - (1 - q) * (1 - q)));
    y = -(1 - q) * (1 - q) * sp.fr * (sp.id === 'sparrow' ? 0.1 : 0.28);
  } else if (t > 1 - sp.tail) {
    const q = (t - (1 - sp.tail)) / sp.tail;
    const end = sp.id === 'falcon' ? 0.82 : 0.13;
    k = 1 - (1 - end) * Math.pow(q, 1.4);
    y = sp.upsweep * sp.fr * Math.pow(q, 1.4);
  }
  let rz = sp.fr * Math.max(k, 0.015);
  let ry = sp.fr * sp.frY * Math.max(k, 0.015);
  if (sp.id === 'falcon') rz *= 1 + 0.45 * Math.max(0, Math.min(1, (t - 0.33) / 0.15));
  if (sp.id === 'sparrow' && t < sp.nose) { rz *= 0.82; ry *= 0.8; }
  return { x, y, ry, rz };
}

/** Точка крыла/оперения по относительному размаху e (0..1). */
export function planform(s: SurfaceSpec, e: number) {
  const chord = s.root + (s.tip - s.root) * e;
  const dz = e * (s.span - s.z0);
  const z = s.z0 + dz;
  const sweepTan = Math.tan((s.sweep * Math.PI) / 180);
  const xLE = s.xLE - dz * sweepTan;
  const y = s.y + dz * Math.tan((s.dihedral * Math.PI) / 180);
  return { xLE, y, z, chord };
}

export const stallSpeed = (sp: Spec, mass: number, flaps: number) => {
  const area = (sp.wing.root + sp.wing.tip) * sp.wing.span;
  return Math.sqrt((2 * mass * 9.81) / (1.225 * area * (sp.clMax + sp.flapCl * flaps)));
};

/** Положение глаз пилота в осях самолёта (общее для камеры и интерьера). */
export function cockpitEye(sp: Spec) {
  const t = sp.id === 'falcon' ? 0.26 : sp.id === 'sparrow' ? 0.37 : sp.nose * 0.8;
  const s = fuselageSection(sp, t);
  const y = sp.id === 'falcon' ? s.y + s.ry + 0.12 : s.y + s.ry * 0.4;
  const z = sp.id === 'falcon' ? 0 : -Math.min(0.55, s.rz * 0.4);
  return { x: s.x, y, z, sec: s };
}

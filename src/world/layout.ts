// Статическая планировка острова: полосы, водоёмы, река, дороги, здания.
export const ISLAND_HX = 40000;
export const ISLAND_HZ = 25000;

export interface Runway {
  id: 'forest' | 'sea' | 'field';
  name: string;
  x: number;
  z: number;
  heading: number; // угол направления (cos, sin) в плоскости XZ
  length: number;
  width: number;
  elev: number;
}

export const RUNWAYS: Runway[] = [
  { id: 'forest', name: 'Лесная', x: -20000, z: -3000, heading: 0.35, length: 2200, width: 40, elev: 42 },
  { id: 'sea', name: 'Морская', x: 39300, z: 7000, heading: 0, length: 3200, width: 50, elev: 5 },
  { id: 'field', name: 'Полевая', x: 9000, z: -1000, heading: 0, length: 4000, width: 60, elev: 14 },
];

export interface Lake { x: number; z: number; r: number; level: number; name: string }
export const LAKES: Lake[] = [
  { x: -12000, z: 6000, r: 700, level: 34, name: 'Озеро Зеркальное' },
  { x: -28000, z: 5500, r: 500, level: 48, name: 'Озеро Тихое' },
  { x: 18000, z: -10000, r: 620, level: 26, name: 'Озеро Северное' },
  { x: 3500, z: 11000, r: 450, level: 16, name: 'Озеро Луговое' },
];

export const SWAMP_ZONE = { x: 14000, z: 12000, r: 1700, level: 9 };
export interface Swamp { x: number; z: number; rx: number; rz: number; name: string }
export const SWAMPS: Swamp[] = [
  { x: 13150, z: 11650, rx: 270, rz: 180, name: 'Болото Камышовое' },
  { x: 14100, z: 12550, rx: 320, rz: 200, name: 'Болото Мутное' },
  { x: 14950, z: 11550, rx: 230, rz: 170, name: 'Болото Клюквенное' },
];

/** Река течёт по уровню моря от северного берега до южного. */
export const riverX = (z: number) => -3000 + 1800 * Math.sin(z / 5200) + 700 * Math.sin(z / 1900 + 1.3);
export const RIVER_HALF = 65;

/** Плоские площадки аэродромов: перрон и стоянки. */
export const APRONS = [
  { x0: 7300, x1: 10700, z0: -880, z1: -420 },
  { x0: -20350, x1: -20200, z0: -3050, z1: -2990 },
];

export const TAXIWAYS = [
  { x0: 7000, x1: 11000, z0: -872, z1: -848 },
  { x0: 7005, x1: 7035, z0: -972, z1: -860 },
  { x0: 8190, x1: 8220, z0: -972, z1: -860 },
  { x0: 9790, x1: 9820, z0: -972, z1: -860 },
  { x0: 10965, x1: 10995, z0: -972, z1: -860 },
];

export const ROADS: [number, number][][] = [
  // западное шоссе: аэропорт → мост → лесной аэродром
  [[8600, -420], [8200, 100], [5000, 600], [1000, 900], [-1500, 1000], [-6000, 900], [-11000, -600], [-16000, -1400], [-19800, -2300], [-24000, -2000], [-30000, 0]],
  // восточное шоссе к морской полосе
  [[9600, -420], [10500, 600], [16000, 2500], [24000, 4500], [31000, 6500], [36000, 7150], [37650, 7080]],
  // южная дорога к болотам
  [[10500, 600], [11500, 5000], [12300, 9500], [13400, 12100], [15500, 14000], [16000, 18000]],
  // северная дорога
  [[8200, 100], [7000, -3000], [4000, -8000], [-500, -11000], [-5500, -11500], [-9000, -10000]],
];

export interface Building {
  x: number; z: number; w: number; d: number; h: number;
  kind: 'terminal' | 'tower' | 'hangar' | 'house' | 'hut';
  y?: number;
}

export const BUILDINGS: Building[] = (() => {
  const list: Building[] = [
    { x: 9100, z: -470, w: 320, d: 60, h: 18, kind: 'terminal' },
    { x: 9420, z: -500, w: 14, d: 14, h: 56, kind: 'tower' },
    { x: 37900, z: 6900, w: 20, d: 14, h: 8, kind: 'hut' },
    { x: -20330, z: -2940, w: 46, d: 40, h: 14, kind: 'hangar' },
  ];
  for (let i = 0; i < 5; i++) list.push({ x: 7450 + i * 130, z: -470, w: 90, d: 62, h: 22, kind: 'hangar' });
  // деревни вдоль дорог
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const villages: [number, number][] = [[4200, 800], [-9000, 300], [22000, 4300], [11900, 7800], [4600, -7000], [30000, 6500]];
  for (const [vx, vz] of villages)
    for (let i = 0; i < 18; i++)
      list.push({
        x: vx + ((i % 6) - 2.5) * 55 + rnd() * 18,
        z: vz + (Math.floor(i / 6) - 1) * 70 + 40 + rnd() * 18,
        w: 10 + rnd() * 8, d: 8 + rnd() * 6, h: 5 + rnd() * 5, kind: 'house',
      });
  return list;
})();

export interface Bridge { x: number; z: number; len: number; width: number; ang: number; deck: number }
export const BRIDGES: Bridge[] = (() => {
  const out: Bridge[] = [];
  for (const road of ROADS) {
    for (let i = 0; i < road.length - 1; i++) {
      const [ax, az] = road[i];
      const [bx, bz] = road[i + 1];
      let prev = ax - riverX(az);
      for (let s = 1; s <= 200; s++) {
        const t = s / 200;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        const cur = x - riverX(z);
        if (Math.sign(cur) !== Math.sign(prev))
          out.push({ x, z, len: 420, width: 14, ang: Math.atan2(bz - az, bx - ax), deck: 9 });
        prev = cur;
      }
    }
  }
  return out;
})();

export interface Place { name: string; x: number; z: number; type: string }
export const PLACES: Place[] = [
  { name: 'Аэропорт «Полевая»', x: 9000, z: -1000, type: 'Полоса' },
  { name: 'Полоса «Лесная»', x: -20000, z: -3000, type: 'Полоса' },
  { name: 'Полоса «Морская»', x: 39300, z: 7000, type: 'Полоса' },
  { name: 'Локация «Лес»', x: -23000, z: 2000, type: 'Локация' },
  { name: 'Локация «Поля и поляны»', x: 17000, z: -4000, type: 'Локация' },
  { name: 'Локация «Болота»', x: 14000, z: 12000, type: 'Локация' },
  ...SWAMPS.map((s) => ({ name: s.name, x: s.x, z: s.z, type: 'Болото' })),
  ...LAKES.map((l) => ({ name: l.name, x: l.x, z: l.z, type: 'Озеро' })),
  { name: 'Река (мост на западном шоссе)', x: BRIDGES[0]?.x ?? riverX(0), z: BRIDGES[0]?.z ?? 0, type: 'Река' },
  { name: 'Северные горы', x: -14000, z: -15000, type: 'Горы' },
];

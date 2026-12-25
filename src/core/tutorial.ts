import type { Controls, Telemetry } from '../physics/types';
import { RUNWAYS } from '../world/layout';
import type { SpawnPoint } from './game';

export interface LessonCtx { tel: Telemetry; ctl: Controls; x: number; z: number; t: number; mem: Record<string, number>; dt: number }
export interface Step { hint: string; goal: string; check: (c: LessonCtx) => boolean }
export interface Lesson {
  id: number; title: string; plane: string; spawn: SpawnPoint; fuel: number; steps: Step[];
  fail?: (c: LessonCtx) => string | null;
  engineFailAt?: number; // секунды
}

const R = RUNWAYS[2];
const onRunway = (c: LessonCtx) => Math.abs(c.x - R.x) < R.length / 2 && Math.abs(c.z - R.z) < R.width / 2 + 8;
const start: SpawnPoint = { x: R.x - 1850, z: R.z, alt: null, heading: 0, speed: 0 };
const approach = (speed: number): SpawnPoint => ({ x: R.x - R.length / 2 - 1600, z: R.z, alt: R.elev + 110, heading: 0, speed });
const hold = (c: LessonCtx, key: string, ok: boolean, sec: number) => {
  c.mem[key] = ok ? (c.mem[key] ?? 0) + c.dt : 0;
  return c.mem[key] >= sec;
};
const crashed = (c: LessonCtx) => (c.tel.crashed || c.tel.fire || c.tel.lostWing ? 'Самолёт разрушен. Начните урок заново.' : null);

export const LESSONS: Lesson[] = [
  {
    id: 1, title: 'Управление', plane: 'sparrow', spawn: start, fuel: 0.6,
    steps: [
      { hint: 'Отклоните ручку по тангажу: W — от себя, S — на себя.', goal: 'Пошевелить рулём высоты в обе стороны', check: (c) => { if (c.ctl.pitch > 0.6) c.mem.u = 1; if (c.ctl.pitch < -0.6) c.mem.d = 1; return !!(c.mem.u && c.mem.d); } },
      { hint: 'A и D управляют элеронами (крен).', goal: 'Отклонить элероны влево и вправо', check: (c) => { if (c.ctl.roll > 0.6) c.mem.r = 1; if (c.ctl.roll < -0.6) c.mem.l = 1; return !!(c.mem.r && c.mem.l); } },
      { hint: 'Q и E — педали. На земле они поворачивают носовое колесо.', goal: 'Отклонить руль направления', check: (c) => Math.abs(c.ctl.yaw) > 0.6 },
      { hint: 'F выпускает закрылки, V убирает.', goal: 'Выпустить закрылки полностью', check: (c) => c.tel.flaps > 0.95 },
      { hint: 'Shift увеличивает тягу, Ctrl уменьшает. B — тормоза. Дайте тягу больше 30% (стояночный тормоз отпустится) и прокатитесь.', goal: 'Разогнаться до 30 км/ч и остановиться', check: (c) => { if (c.tel.tas > 8.5) c.mem.fast = 1; return !!c.mem.fast && c.tel.tas < 1; } },
    ],
    fail: crashed,
  },
  {
    id: 2, title: 'Взлёт', plane: 'sparrow', spawn: start, fuel: 0.6,
    steps: [
      { hint: 'Выпустите закрылки на одну ступень (F).', goal: 'Закрылки во взлётном положении', check: (c) => c.tel.flaps > 0.2 },
      { hint: 'Дайте полную тягу (держите Shift). Направление держите Q/E.', goal: 'Разогнаться до 100 км/ч', check: (c) => c.tel.ias > 27.8 },
      { hint: 'Плавно возьмите ручку на себя (S) и отпустите, когда нос поднимется.', goal: 'Оторваться и набрать 30 м', check: (c) => c.tel.agl > 30 },
      { hint: 'Держите небольшой тангаж и крылья ровно.', goal: 'Набрать 150 м без крена больше 30°', check: (c) => c.tel.agl > 150 && Math.abs(c.tel.roll) < 0.52 },
    ],
    fail: crashed,
  },
  {
    id: 3, title: 'Полёт', plane: 'sparrow', spawn: { x: R.x - 3000, z: R.z, alt: 350, heading: 0, speed: 45 }, fuel: 0.6,
    steps: [
      { hint: 'Отпустите управление: самолёт сам держит положение. Летите прямо.', goal: '8 секунд в горизонтальном полёте', check: (c) => hold(c, 'lvl', Math.abs(c.tel.vs) < 2.5 && Math.abs(c.tel.roll) < 0.15, 8) },
      { hint: 'Накрените самолёт вправо (D) на 20–35° и удерживайте разворот.', goal: 'Развернуться на 90° вправо', check: (c) => { if (c.mem.h === undefined) c.mem.h = c.tel.heading; const d = Math.atan2(Math.sin(c.tel.heading - c.mem.h), Math.cos(c.tel.heading - c.mem.h)); return d > 1.5; } },
      { hint: 'Выровняйте крылья и наберите высоту.', goal: 'Подняться до 450 м и выровнять крылья', check: (c) => c.tel.alt > 450 && Math.abs(c.tel.roll) < 0.15 },
    ],
    fail: crashed,
  },
  {
    id: 4, title: 'Посадка', plane: 'sparrow', spawn: approach(40), fuel: 0.4,
    steps: [
      { hint: 'Вы на глиссаде. Выпустите закрылки (F дважды), убавьте тягу, скорость 110–130 км/ч.', goal: 'Закрылки выпущены, скорость меньше 140 км/ч', check: (c) => c.tel.flaps > 0.7 && c.tel.ias < 39 },
      { hint: 'Снижайтесь на торец полосы. У самой земли уберите тягу и чуть приподнимите нос.', goal: 'Коснуться полосы', check: (c) => c.tel.onGround && onRunway(c) },
      { hint: 'Тормозите (B), держите направление.', goal: 'Остановиться на полосе без повреждений', check: (c) => c.tel.tas < 2 && onRunway(c) && !c.tel.gearBroken && c.tel.broken === 0 },
    ],
    fail: (c) => crashed(c) ?? (c.tel.gearBroken ? 'Посадка слишком жёсткая: шасси сломано.' : null),
  },
  {
    id: 5, title: 'Отказ двигателя', plane: 'vector', spawn: { x: R.x - 9000, z: R.z, alt: 420, heading: 0, speed: 110 }, fuel: 0.3, engineFailAt: 6,
    steps: [
      { hint: 'Летите прямо. Следите за приборами — сейчас что-то случится.', goal: 'Дождаться отказа', check: (c) => c.tel.engines.some((e) => e >= 2) },
      { hint: 'Самолёт тянет в сторону отказавшего двигателя. Парируйте педалью (Q/E) и добавьте тягу.', goal: '10 секунд держать курс и высоту', check: (c) => hold(c, 's', Math.abs(c.tel.roll) < 0.25 && c.tel.vs > -4 && c.tel.ias > 70, 10) },
      { hint: 'Летите к аэропорту и садитесь на одном двигателе: закрылки F, шасси выпущены (G).', goal: 'Сесть на полосу и остановиться', check: (c) => c.tel.onGround && onRunway(c) && c.tel.tas < 8 && !c.tel.gearBroken },
    ],
    fail: crashed,
  },
  {
    id: 6, title: 'Посадка без шасси', plane: 'vector', spawn: approach(82), fuel: 0.08,
    steps: [
      { hint: 'Представьте, что стойки не фиксируются: садиться придётся на брюхо. Уберите шасси (G), выпустите закрылки (F дважды).', goal: 'Шасси убрано, закрылки выпущены', check: (c) => c.tel.gear < 0.1 && c.tel.flaps > 0.7 },
      { hint: 'Снижайтесь очень плавно, не быстрее 2–3 м/с. Крылья строго ровно. Топлива мало — это снижает риск пожара.', goal: 'Коснуться земли', check: (c) => c.tel.onGround },
      { hint: 'Держите крылья ровно, пока самолёт не остановится.', goal: 'Остановиться без взрыва и не потеряв крыло', check: (c) => c.tel.tas < 3 },
    ],
    fail: (c) => (c.tel.lostWing || c.tel.fire ? 'Посадка не удалась: пожар или потеря крыла.' : null),
  },
];

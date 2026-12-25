import { useState } from 'react';
import { SPECS, specById, stallSpeed } from '../aircraft/specs';
import type { FlightConfig, SpawnPoint } from '../core/game';
import type { TimeOfDay, WeatherKind } from '../world/sky';
import type { FleetKind } from '../world/fleet';
import { RUNWAYS, riverX } from '../world/layout';
import { Preview } from './Preview';
import { Btn, Choice, Panel, Screen } from './common';

const runwayStart = (i: number): SpawnPoint => {
  const r = RUNWAYS[i];
  const d = r.length / 2 - 90;
  return { x: r.x - Math.cos(r.heading) * d, z: r.z - Math.sin(r.heading) * d, alt: null, heading: r.heading, speed: 0 };
};

const SPAWNS: [string, string, (plane: string) => SpawnPoint][] = [
  ['field', 'Полоса «Полевая»', () => runwayStart(2)],
  ['sea', 'Полоса «Морская»', () => runwayStart(1)],
  ['forest', 'Полоса «Лесная»', () => runwayStart(0)],
  ['air-field', 'В воздухе над полями', (p) => ({ x: 2000, z: -2500, alt: 600, heading: 0, speed: air(p) })],
  ['air-forest', 'В воздухе над лесом', (p) => ({ x: -26000, z: -1000, alt: 500, heading: 0, speed: air(p) })],
  ['air-sea', 'Над океаном', (p) => ({ x: 30000, z: 24000, alt: 400, heading: -1.6, speed: air(p) })],
  ['meadow', 'На поляне (поля)', () => ({ x: 16000, z: -3000, alt: null, heading: 0, speed: 0 })],
  ['swamp', 'У болота', () => ({ x: 13000, z: 11000, alt: null, heading: 0.7, speed: 0 })],
  ['river', 'Низко над рекой', (p) => ({ x: riverX(-6000), z: -6000, alt: 140, heading: Math.PI / 2, speed: air(p) })],
];
const air = (p: string) => (p === 'sparrow' ? 48 : p === 'falcon' ? 220 : p === 'titan' ? 140 : 125);

export function FreeFlight({ onBack, onStart }: { onBack: () => void; onStart: (c: FlightConfig) => void }) {
  const [plane, setPlane] = useState('vector');
  const [spawn, setSpawn] = useState('field');
  const [time, setTime] = useState<TimeOfDay>('day');
  const [weather, setWeather] = useState<WeatherKind>('clear');
  const [fuel, setFuel] = useState(0.6);
  const [fleet, setFleet] = useState<FleetKind>('airport');
  const sp = specById(plane);
  const mass = sp.empty + sp.fuelCap * fuel;
  return (
    <Screen title="Свободная игра" onBack={onBack} footer={<Btn orange className="!px-10 !py-2 !text-lg" onClick={() => onStart({ plane, spawn: SPAWNS.find((s) => s[0] === spawn)![2](plane), time, weather, fuel, fleet })}>Начать ▶</Btn>}>
      <div className="grid h-full grid-cols-1 gap-3 overflow-auto lg:grid-cols-[230px_1fr_320px] lg:overflow-hidden">
        <Panel className="overflow-auto p-2">
          {SPECS.map((s) => (
            <button key={s.id} onClick={() => setPlane(s.id)} className={`mb-1.5 w-full rounded-lg border p-2 text-left transition ${plane === s.id ? 'border-orange-400 bg-orange-500/25' : 'border-white/10 hover:bg-white/10'}`}>
              <div className="font-black">{s.name}</div>
              <div className="text-xs text-white/60">{s.type}</div>
            </button>
          ))}
        </Panel>
        <Panel className="flex min-h-[420px] flex-col overflow-hidden">
          <div className="min-h-0 flex-1"><Preview plane={plane} /></div>
          <div className="border-t border-white/10 p-3 text-sm">
            <div className="text-white/80">{sp.desc}</div>
            <div className="mt-1 text-xs text-white/55">
              Длина {sp.length} м · Размах {sp.span} м · Макс. масса {(sp.mtow / 1000).toLocaleString('ru')} т · Масса сейчас {(mass / 1000).toFixed(mass < 5000 ? 2 : 1)} т · Сваливание {Math.round(stallSpeed(sp, mass, 0) * 3.6)} км/ч ({Math.round(stallSpeed(sp, mass, 1) * 3.6)} с закрылками)
            </div>
          </div>
        </Panel>
        <Panel className="overflow-auto p-3">
          <Choice label="Место появления" value={spawn} onChange={setSpawn} options={SPAWNS.map((s) => [s[0], s[1]])} />
          <Choice label="Время суток" value={time} onChange={setTime} options={[['morning', 'Утро'], ['day', 'День'], ['sunset', 'Закат'], ['night', 'Ночь']]} />
          <Choice label="Погода" value={weather} onChange={setWeather} options={[['clear', 'Ясно'], ['cloudy', 'Облачно'], ['rain', 'Дождь'], ['fog', 'Туман'], ['storm', 'Гроза']]} />
          <div className="mb-3">
            <div className="mb-1 text-xs font-bold uppercase tracking-wider text-orange-300">Топливо: {Math.round(fuel * 100)}% ({Math.round(sp.fuelCap * fuel).toLocaleString('ru')} кг)</div>
            <input type="range" min={0} max={1} step={0.05} value={fuel} onChange={(e) => setFuel(+e.target.value)} className="w-full accent-orange-500" />
          </div>
          <Choice label="Стоящие самолёты" value={fleet} onChange={setFleet} options={[['none', 'Нет'], ['airport', 'Аэропорт (24)'], ['line', 'Шеренга (900)']]} />
        </Panel>
      </div>
    </Screen>
  );
}

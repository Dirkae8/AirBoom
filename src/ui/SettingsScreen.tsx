import { useEffect, useState } from 'react';
import { ACTIONS, DEFAULT_KEYS, keyLabel, type Action, type Settings } from '../core/settings';
import { Btn, Choice, Panel, Screen } from './common';

export function SettingsScreen({ settings, onChange, onBack, onGlb }: { settings: Settings; onChange: (s: Settings) => void; onBack: () => void; onGlb: (f: File) => Promise<string> }) {
  const [wait, setWait] = useState<Action | null>(null);
  const [glb, setGlb] = useState('');
  const set = (p: Partial<Settings>) => onChange({ ...settings, ...p });
  useEffect(() => {
    if (!wait) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code !== 'Escape') {
        const code = e.code.replace('ShiftRight', 'ShiftLeft').replace('ControlRight', 'ControlLeft');
        const keys = { ...settings.keys };
        const clash = (Object.keys(keys) as Action[]).find((k) => keys[k] === code);
        if (clash) keys[clash] = keys[wait];
        keys[wait] = code;
        set({ keys });
      }
      setWait(null);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  });
  const slider = (label: string, value: number, min: number, max: number, step: number, fmt: string, fn: (v: number) => void) => (
    <div className="mb-3">
      <div className="mb-1 text-xs font-bold uppercase tracking-wider text-orange-300">{label}: <span className="text-white">{fmt}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => fn(+e.target.value)} className="w-full accent-orange-500" />
    </div>
  );
  return (
    <Screen title="Настройки" onBack={onBack}>
      <div className="grid h-full grid-cols-1 gap-3 overflow-auto md:grid-cols-2">
        <Panel className="overflow-auto p-4">
          <Choice label="Качество графики" value={settings.quality} onChange={(quality) => set({ quality })} options={[['low', 'Низкое'], ['medium', 'Среднее'], ['high', 'Высокое'], ['ultra', 'Ультра']]} />
          <Choice label="Тени" value={settings.shadows} onChange={(shadows) => set({ shadows })} options={[['off', 'Выкл.'], ['low', 'Простые'], ['high', 'Каскадные']]} />
          {slider('Дальность', settings.viewDistance, 10, 80, 5, `${settings.viewDistance} км`, (viewDistance) => set({ viewDistance }))}
          {slider('Плотность леса', settings.forest, 0.2, 1, 0.1, `${Math.round(settings.forest * 100)}%`, (forest) => set({ forest }))}
          {slider('Качество дыма и частиц', settings.smoke, 0.3, 1.5, 0.1, `${Math.round(settings.smoke * 100)}%`, (smoke) => set({ smoke }))}
          <Choice label="Частота физики" value={settings.physicsRate} onChange={(physicsRate) => set({ physicsRate })} options={[[1000, '1000 Гц'], [1200, '1200 Гц'], [1600, '1600 Гц'], [2000, '2000 Гц']]} />
          {slider('Громкость', settings.volume, 0, 1, 0.05, `${Math.round(settings.volume * 100)}%`, (volume) => set({ volume }))}
          {slider('Чувствительность управления', settings.sensitivity, 0.4, 2, 0.1, settings.sensitivity.toFixed(1), (sensitivity) => set({ sensitivity }))}
          <div className="mt-2 text-xs font-bold uppercase tracking-wider text-orange-300">Своя модель самолёта (GLB)</div>
          <input type="file" accept=".glb" className="mt-1 w-full text-sm text-white/70" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setGlb(await onGlb(f)); }} />
          <div className="text-xs text-white/60">{glb || 'Модель натягивается на узлы выбранного самолёта и мнётся вместе с ними.'}</div>
          <div className="mt-3 text-xs text-white/50">Смена качества или теней перезапускает графику при выходе из настроек.</div>
        </Panel>
        <Panel className="overflow-auto p-4">
          <div className="mb-2 flex items-center">
            <div className="text-xs font-bold uppercase tracking-wider text-orange-300">Клавиши</div>
            <Btn className="ml-auto" onClick={() => set({ keys: { ...DEFAULT_KEYS } })}>По умолчанию</Btn>
          </div>
          {ACTIONS.map(([a, n]) => (
            <div key={a} className="flex items-center justify-between border-b border-white/5 py-1 text-sm">
              <span>{n}</span>
              <Btn active={wait === a} onClick={() => setWait(a)} className="min-w-24 !py-0.5">{wait === a ? 'Нажмите…' : keyLabel(settings.keys[a])}</Btn>
            </div>
          ))}
          <div className="mt-2 text-xs text-white/50">Esc — меню паузы. Геймпад: левый стик — тангаж и крен, правый — рыскание, курки — тяга, A — шасси, LB/RB — закрылки, X — спойлеры, B — тормоз, Y — камера, Start — пауза, Back — карта.</div>
        </Panel>
      </div>
    </Screen>
  );
}

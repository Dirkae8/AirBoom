import type { Game, HudState } from '../core/game';
import { keyLabel, type Settings } from '../core/settings';
import { Btn, Panel } from './common';

const SURF = ['бетон', 'трава', 'песок', 'грязь', 'земля', 'камень', 'вода', 'дорога'];

function Big({ label, value, unit }: { label: string; value: string | number; unit: string }) {
  return (
    <div className="min-w-20 text-center">
      <div className="text-[10px] font-bold uppercase tracking-wider text-white/55">{label}</div>
      <div className="text-2xl font-black tabular-nums leading-tight">{value}</div>
      <div className="text-[10px] text-white/55">{unit}</div>
    </div>
  );
}

export function Hud({ h, game, settings, onPause, onMap, onExit, onRestart }: { h: HudState; game: Game; settings: Settings; onPause: () => void; onMap: () => void; onExit: () => void; onRestart: () => void }) {
  const t = h.tel;
  const k = (a: keyof Settings['keys']) => keyLabel(settings.keys[a]);
  return (
    <div className="pointer-events-none absolute inset-0 z-10 text-white select-none">
      {h.message && <div className="absolute left-1/2 top-44 -translate-x-1/2 rounded-lg bg-black/70 px-5 py-2 font-bold">{h.message}</div>}
      {h.debug && (
        <Panel className="absolute right-2 top-14 p-2 font-mono text-[11px]">
          <div>FPS: {h.debug.fps.toFixed(0)}</div>
          <div>Физика: {h.debug.phys.toFixed(1)} мс/кадр</div>
          <div>Узлы: {h.debug.nodes}</div>
          <div>Балки: {h.debug.beams}</div>
          <div>Треугольники: {h.debug.tris.toLocaleString('ru')}</div>
          <div>Вызовы отрисовки: {h.debug.calls}</div>
          <div>Темп симуляции: {Math.round(h.debug.simRatio * 100)}%</div>
        </Panel>
      )}
      {h.showHud && t && (
        <>
          <div className="pointer-events-auto absolute right-2 top-2 flex gap-1.5">
            <Btn onClick={() => game.input && onMap()}>Карта ({k('map')})</Btn>
            <Btn onClick={onPause}>Пауза (Esc)</Btn>
          </div>
          <Panel className="absolute left-2 top-2 px-3 py-1.5 text-xs font-bold">
            Камера: {h.camera} ({k('camera')}) · Время ×{h.timeScale} ({k('slow')}){h.camera === 'Свободная' && ' · WASD, Q/E, Shift, мышь'}
          </Panel>
          <div className="absolute left-1/2 top-12 flex -translate-x-1/2 flex-col items-center gap-1">
            {h.warnings.map((w) => <div key={w} className="animate-pulse rounded bg-red-600/85 px-3 py-0.5 text-sm font-black">{w}</div>)}
          </div>
          {!h.replay && (
            <Panel className="absolute bottom-2 left-1/2 flex w-max max-w-[98vw] -translate-x-1/2 flex-wrap items-end justify-center gap-3 px-4 py-2">
              <Big label="Скорость" value={Math.round(t.ias * 3.6)} unit={t.mach > 0.5 ? `км/ч · M ${t.mach.toFixed(2)}` : 'км/ч'} />
              <Big label="Высота" value={Math.round(t.alt)} unit={`м · над землёй ${Math.round(t.agl)}`} />
              <Big label="Вертик." value={`${t.vs > 0 ? '+' : ''}${t.vs.toFixed(1)}`} unit="м/с" />
              <Big label="Тяга" value={Math.round(t.throttle * 100)} unit={`% · обороты ${Math.round(t.rpm * 100)}%`} />
              <Big label="Перегрузка" value={t.g.toFixed(1)} unit="g" />
              <Big label="Топливо" value={Math.round((t.fuel / t.fuelCap) * 100)} unit={`% · ${Math.round(t.fuel).toLocaleString('ru')} кг`} />
              <div className="text-xs leading-5">
                <div>Шасси: <b className={t.gearBroken ? 'text-red-400' : t.gear > 0.9 ? 'text-green-400' : 'text-amber-300'}>{t.gearBroken ? 'сломано' : t.gear > 0.9 ? 'выпущено' : t.gear < 0.1 ? 'убрано' : 'движется'}</b></div>
                <div>Закрылки: <b>{Math.round(t.flaps * 100)}%</b></div>
                <div>Двигатели: {t.engines.map((e, i) => <span key={i} className={`mr-0.5 inline-block h-2.5 w-2.5 rounded-full ${['bg-green-400', 'bg-amber-400', 'bg-gray-500', 'bg-red-500'][e]}`} />)}</div>
                <div>Курс {Math.round((t.heading * 180) / Math.PI + 450) % 360}° {t.surface >= 0 && `· ${SURF[t.surface]}`}</div>
              </div>
            </Panel>
          )}
          {!h.lesson && !h.replay && (
            <div className="absolute bottom-28 left-2 hidden text-[11px] leading-4 text-white/70 drop-shadow lg:block">
              {k('pitchDown')}/{k('pitchUp')} тангаж · {k('rollLeft')}/{k('rollRight')} крен · {k('yawLeft')}/{k('yawRight')} рыскание<br />
              {k('throttleUp')}/{k('throttleDown')} тяга · {k('gear')} шасси · {k('flapsDown')}/{k('flapsUp')} закрылки · {k('brake')} тормоз · {k('spoiler')} спойлеры<br />
              {k('repair')} восстановить · {k('replay')} повтор · {k('nodes')} узлы · {k('hud')} HUD · {k('debug')} отладка
            </div>
          )}
        </>
      )}
      {h.lesson && (
        <Panel className="pointer-events-auto absolute left-2 top-12 w-80 max-w-[90vw] p-3">
          <div className="font-black text-orange-300">{h.lesson.title}</div>
          <div className="mb-1 text-xs text-white/55">Шаг {h.lesson.step + 1} из {h.lesson.total}</div>
          {h.lesson.done ? (
            <div className="font-bold text-green-400">✔ Урок выполнен!</div>
          ) : h.lesson.failed ? (
            <div className="font-bold text-red-400">{h.lesson.failed}</div>
          ) : (
            <>
              <div className="text-sm">{h.lesson.hint}</div>
              <div className="mt-2 rounded bg-white/10 px-2 py-1 text-xs font-bold">Цель: {h.lesson.goal}</div>
            </>
          )}
          {(h.lesson.done || h.lesson.failed) && (
            <div className="mt-2 flex gap-2"><Btn orange onClick={onRestart}>Заново</Btn><Btn onClick={onExit}>В меню</Btn></div>
          )}
        </Panel>
      )}
      {h.replay && (
        <Panel className="pointer-events-auto absolute bottom-3 left-1/2 w-[620px] max-w-[96vw] -translate-x-1/2 p-3">
          <div className="mb-1 flex justify-between text-xs font-bold"><span className="text-orange-300">ПОВТОР (последние 30 с)</span><span>{(h.replay.pos / 30).toFixed(1)} / {(h.replay.len / 30).toFixed(1)} с</span></div>
          <input type="range" min={0} max={h.replay.len} step={1} value={h.replay.pos} onChange={(e) => game.setReplay({ pos: +e.target.value, playing: false })} className="w-full accent-orange-500" />
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Btn orange onClick={() => game.setReplay({ playing: !h.replay!.playing, pos: h.replay!.pos >= h.replay!.len ? 0 : h.replay!.pos })}>{h.replay.playing ? '❚❚' : '▶'}</Btn>
            {[1, 0.5, 0.25, 0.1].map((s) => <Btn key={s} active={h.replay!.speed === s} onClick={() => game.setReplay({ speed: s })}>×{s}</Btn>)}
            <span className="text-xs text-white/60">Камера ({k('camera')}): {h.camera}</span>
            <Btn className="ml-auto" onClick={() => game.toggleReplay()}>Закрыть</Btn>
          </div>
        </Panel>
      )}
    </div>
  );
}

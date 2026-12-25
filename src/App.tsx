import { useCallback, useEffect, useRef, useState } from 'react';
import { Game, type FlightConfig, type HudState } from './core/game';
import { loadSettings, saveSettings, type Settings } from './core/settings';
import { LESSONS } from './core/tutorial';
import { specById } from './aircraft/specs';
import { audio } from './audio/audio';
import { MainMenu } from './ui/MainMenu';
import { FreeFlight } from './ui/FreeFlight';
import { SettingsScreen } from './ui/SettingsScreen';
import { Hud } from './ui/Hud';
import { MapScreen } from './ui/MapScreen';
import { Btn, Logo, Panel, Screen } from './ui/common';

type Page = 'loading' | 'menu' | 'free' | 'lessons' | 'settings' | 'flight' | 'exit' | 'error';

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const game = useRef<Game | null>(null);
  const [page, setPage] = useState<Page>('loading');
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [hud, setHud] = useState<HudState | null>(null);
  const [scene, setScene] = useState(0);
  const [pause, setPause] = useState(false);
  const [map, setMap] = useState(false);
  const [pauseSettings, setPauseSettings] = useState(false);
  const [error, setError] = useState('');
  const applied = useRef('');
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const flags = useRef({ page, pause, map });
  flags.current = { page, pause, map };

  const create = useCallback(() => {
    try {
      const s = settingsRef.current;
      const g = new Game(host.current!, s);
      applied.current = s.quality + s.shadows;
      g.onHud = setHud;
      g.onAction = (a) => {
        const f = flags.current;
        if (f.page !== 'flight') return;
        if (a === 'map') { setMap((m) => !m); setPause(false); }
        else if (a === 'escape') { if (f.map) setMap(false); else setPause((p) => !p); setPauseSettings(false); }
        else if (a === 'pause') setPause((p) => !p);
      };
      game.current = g;
      return true;
    } catch (e) {
      setError(String(e));
      setPage('error');
      return false;
    }
  }, []);

  const toMenu = useCallback(() => {
    setPause(false);
    setMap(false);
    const g = game.current!;
    g.menuOpen = g.mapOpen = false;
    g.startMenu(setScene);
    setPage('menu');
  }, []);

  useEffect(() => {
    // даём браузеру показать заставку до тяжёлой подготовки мира
    const t = setTimeout(() => { if (create()) toMenu(); }, 80);
    const unlock = () => audio.init();
    window.addEventListener('pointerdown', unlock);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', unlock);
      game.current?.dispose();
      game.current = null;
    };
  }, [create, toMenu]);

  // Ctrl — тяга вниз по умолчанию, а Ctrl+W браузер не даёт перехватить: просим подтверждение
  useEffect(() => {
    if (page !== 'flight') return;
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [page]);

  useEffect(() => {
    if (game.current) { game.current.menuOpen = pause; game.current.mapOpen = map; }
  }, [pause, map]);

  const change = (s: Settings) => {
    setSettings(s);
    saveSettings(s);
    game.current?.applySettings(s);
  };

  /** Пересоздаёт графику, если поменялось качество или тени. */
  const refresh = () => {
    const s = settingsRef.current;
    if (applied.current === s.quality + s.shadows) return false;
    game.current?.dispose();
    create();
    return true;
  };

  const start = (cfg: FlightConfig) => {
    setPause(false);
    setMap(false);
    const g = game.current!;
    g.menuOpen = g.mapOpen = false;
    g.startFlight(cfg);
    setPage('flight');
  };

  const startLesson = (i: number) => {
    const l = LESSONS[i];
    start({ plane: l.plane, spawn: l.spawn, fuel: l.fuel, time: 'day', weather: 'clear', fleet: 'none', lesson: l.id });
  };

  let done: number[] = [];
  try { done = JSON.parse(localStorage.getItem('airboom.lessons') || '[]'); } catch { /* пусто */ }

  const loadGlb = async (f: File) => {
    try {
      await game.current!.loadGLB(f);
      return `Модель «${f.name}» загружена и будет использована в следующем полёте.`;
    } catch (e) {
      return 'Не удалось загрузить GLB: ' + e;
    }
  };

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-950 font-sans text-white">
      <div ref={host} className="absolute inset-0" />
      {page === 'loading' && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-6 bg-slate-950">
          <Logo />
          <div className="animate-pulse text-sm font-bold text-white/70">Строим остров 80 × 50 км…</div>
        </div>
      )}
      {page === 'menu' && <MainMenu scene={scene} onFree={() => setPage('free')} onTutorial={() => setPage('lessons')} onSettings={() => setPage('settings')} onExit={() => { game.current?.dispose(); game.current = null; audio.silence(); setPage('exit'); window.close(); }} />}
      {page === 'free' && <FreeFlight onBack={() => setPage('menu')} onStart={start} />}
      {page === 'lessons' && (
        <Screen title="Обучение" onBack={() => setPage('menu')}>
          <div className="mx-auto grid h-full max-w-5xl content-start gap-3 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
            {LESSONS.map((l, i) => (
              <Panel key={l.id} className="flex flex-col p-4">
                <div className="text-xs font-black text-orange-300">УРОК {l.id} {done.includes(l.id) && <span className="text-green-400">✔ пройден</span>}</div>
                <div className="text-xl font-black">{l.title}</div>
                <div className="text-xs text-white/60">{specById(l.plane).name}</div>
                <ul className="my-2 flex-1 list-disc pl-4 text-xs text-white/70">{l.steps.map((s) => <li key={s.goal}>{s.goal}</li>)}</ul>
                <Btn orange onClick={() => startLesson(i)}>Начать</Btn>
              </Panel>
            ))}
          </div>
        </Screen>
      )}
      {page === 'settings' && <SettingsScreen settings={settings} onChange={change} onGlb={loadGlb} onBack={() => { if (refresh()) toMenu(); else setPage('menu'); }} />}
      {page === 'flight' && hud && game.current && !map && !(pause && pauseSettings) && (
        <Hud h={hud} game={game.current} settings={settings} onPause={() => setPause(true)} onMap={() => setMap(true)} onExit={toMenu} onRestart={() => game.current!.restartFlight()} />
      )}
      {page === 'flight' && map && game.current && <MapScreen game={game.current} onClose={() => setMap(false)} />}
      {page === 'flight' && pause && !pauseSettings && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/50">
          <Panel className="flex w-72 flex-col gap-2 p-5">
            <div className="mb-2 text-center text-2xl font-black">ПАУЗА</div>
            <Btn orange onClick={() => setPause(false)}>Продолжить</Btn>
            <Btn onClick={() => { setPause(false); game.current!.restartFlight(); }}>Начать заново</Btn>
            <Btn onClick={() => { setPause(false); game.current!.menuOpen = false; game.current!.toggleReplay(); }}>Повтор последних 30 с</Btn>
            <Btn onClick={() => { setPause(false); setMap(true); }}>Карта</Btn>
            <Btn onClick={() => setPauseSettings(true)}>Настройки</Btn>
            <Btn onClick={toMenu}>В главное меню</Btn>
          </Panel>
        </div>
      )}
      {page === 'flight' && pause && pauseSettings && <SettingsScreen settings={settings} onChange={change} onGlb={loadGlb} onBack={() => setPauseSettings(false)} />}
      {page === 'exit' && (
        <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-5 bg-slate-950">
          <Logo />
          <div className="text-white/70">Игра завершена. Вкладку можно закрыть.</div>
          <Btn onClick={() => { setPage('loading'); setTimeout(() => { if (create()) toMenu(); }, 80); }}>Вернуться в игру</Btn>
        </div>
      )}
      {page === 'error' && <div className="absolute inset-0 z-40 flex items-center justify-center p-8 text-center">Не удалось запустить графику WebGL2: {error}</div>}
    </div>
  );
}

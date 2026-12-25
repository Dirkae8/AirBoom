import { useEffect, useState } from 'react';
import { audio } from '../audio/audio';
import { Logo, Btn, Panel } from './common';
import { tileImages } from './thumbs';

const SCENES = ['Лайнер: удар о землю, замедленная съёмка', 'Истребитель над океаном на закате', 'Самолёты на полосе «Полевая»', 'Отрыв крыла над лесом', 'Горящие обломки в поле'];

function Tile({ title, sub, img, onClick, disabled, className = '', badge }: { title: string; sub?: string; img?: string; onClick?: () => void; disabled?: boolean; className?: string; badge?: string }) {
  return (
    <button
      disabled={disabled}
      onMouseEnter={() => !disabled && audio.ui('hover')}
      onClick={() => { audio.init(); audio.ui('click'); onClick?.(); }}
      className={`group relative overflow-hidden rounded-xl border border-white/15 bg-slate-900/60 text-left shadow-2xl backdrop-blur-md transition duration-200 ${disabled ? 'cursor-not-allowed grayscale' : 'hover:z-10 hover:scale-[1.03] hover:border-orange-400 hover:shadow-orange-500/30'} ${className}`}
    >
      {img && <img src={img} alt="" className={`absolute inset-0 h-full w-full object-cover ${disabled ? 'opacity-35' : 'opacity-80 transition group-hover:opacity-100'}`} />}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent" />
      <div className="absolute bottom-0 left-0 right-0 p-3 sm:p-4">
        <div className="mb-1 h-1 w-10 bg-orange-500 transition-all group-hover:w-24" />
        <div className="text-lg font-black uppercase text-white sm:text-2xl">{title}</div>
        {sub && <div className="text-xs font-semibold text-white/70 sm:text-sm">{sub}</div>}
      </div>
      {badge && <div className="absolute right-3 top-3 rounded bg-orange-500 px-2 py-0.5 text-xs font-black text-white">{badge}</div>}
    </button>
  );
}

export function MainMenu({ scene, onFree, onTutorial, onSettings, onExit }: { scene: number; onFree: () => void; onTutorial: () => void; onSettings: () => void; onExit: () => void }) {
  const [imgs, setImgs] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setImgs(tileImages()), 600);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="absolute inset-0 z-20 flex flex-col overflow-auto bg-gradient-to-t from-black/60 via-transparent to-black/40 p-4 sm:p-8">
      <div key={scene} className="scene-fade pointer-events-none fixed inset-0 -z-10 bg-slate-950" />
      <Logo />
      <div className="mt-auto grid w-full max-w-6xl grid-cols-2 gap-3 self-center pt-6 md:h-[46vh] md:min-h-[300px] md:grid-cols-4 md:grid-rows-2">
        <Tile title="Свободная игра" sub="6 самолётов · остров 80 × 50 км" img={imgs.free} onClick={onFree} className="col-span-2 row-span-2 min-h-56" />
        <Tile title="Обучение" sub="6 уроков" img={imgs.tutorial} onClick={onTutorial} className="col-span-2 min-h-32" />
        <Tile title="Моды" img={imgs.mods} disabled badge="СКОРО" className="min-h-28" />
        <div className="grid grid-rows-[1.4fr_1fr] gap-3">
          <Tile title="Настройки" img={imgs.settings} onClick={onSettings} className="min-h-20" />
          <Tile title="Выйти" img={imgs.exit} onClick={() => setConfirm(true)} className="min-h-14" />
        </div>
      </div>
      <div className="mt-3 text-center text-xs font-semibold text-white/60">{SCENES[scene] ?? ''}</div>
      {confirm && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/60">
          <Panel className="w-80 p-6 text-center">
            <div className="mb-4 text-xl font-black">Выйти из игры?</div>
            <div className="flex justify-center gap-3">
              <Btn orange onClick={onExit}>Да, выйти</Btn>
              <Btn onClick={() => setConfirm(false)}>Отмена</Btn>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

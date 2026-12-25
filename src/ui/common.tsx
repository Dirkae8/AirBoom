import type { ReactNode } from 'react';
import { audio } from '../audio/audio';

export function Btn({ children, onClick, active, orange, className = '', disabled }: { children: ReactNode; onClick?: () => void; active?: boolean; orange?: boolean; className?: string; disabled?: boolean }) {
  return (
    <button
      disabled={disabled}
      onMouseEnter={() => !disabled && audio.ui('hover')}
      onClick={(e) => { audio.init(); audio.ui('click'); (e.currentTarget as HTMLButtonElement).blur(); onClick?.(); }}
      className={`rounded-md border px-3 py-1.5 text-sm font-bold transition disabled:opacity-40 ${orange || active ? 'border-orange-400 bg-orange-500 text-white hover:bg-orange-400' : 'border-white/15 bg-white/10 text-white hover:border-orange-400/70 hover:bg-white/20'} ${className}`}
    >
      {children}
    </button>
  );
}

export function Panel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-white/10 bg-slate-950/75 text-white shadow-2xl backdrop-blur-md ${className}`}>{children}</div>;
}

export function Screen({ title, onBack, children, footer }: { title: string; onBack: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col gap-3 bg-slate-950/40 p-3 sm:p-5">
      <div className="flex items-center gap-4">
        <Btn onClick={onBack}>← Назад</Btn>
        <h1 className="text-2xl font-black uppercase tracking-wide text-white drop-shadow">{title}</h1>
        <div className="ml-auto">{footer}</div>
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="mb-3">
      <div className="mb-1 text-xs font-bold uppercase tracking-wider text-orange-300">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([v, n]) => (
          <Btn key={String(v)} active={v === value} onClick={() => onChange(v)}>{n}</Btn>
        ))}
      </div>
    </div>
  );
}

export function Logo({ className = '' }: { className?: string }) {
  return (
    <div className={`flex items-center gap-3 ${className}`}>
      <svg viewBox="0 0 64 64" className="h-14 w-14 drop-shadow-lg">
        <path d="M32 2l6 16 15-9-6 17 16 4-15 8 11 14-18-4 1 16-10-13-10 13 1-16-18 4 11-14L1 30l16-4-6-17 15 9z" fill="#f97316" />
        <path d="M32 12c2.6 0 3.4 4 3.4 8v7l17 11v4.5l-17-5.5v9l5 4v3.5L32 51l-8.4 2.500V50l5-4v-9l-17 5.5V38l17-11v-7c0-4 .8-8 3.400-8z" fill="#fff" />
      </svg>
      <div className="leading-none">
        <div className="text-4xl font-black italic tracking-tight text-white drop-shadow-lg sm:text-5xl">AIR<span className="text-orange-500">BOOM</span></div>
        <div className="text-[10px] font-bold uppercase tracking-[0.45em] text-white/70">симулятор полётов и крушений</div>
      </div>
    </div>
  );
}

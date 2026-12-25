// Спутниковая карта, построенная из тех же данных, что и 3D-остров.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Game } from '../core/game';
import { BUILDINGS, BRIDGES, PLACES, ROADS, RUNWAYS, APRONS, TAXIWAYS, ISLAND_HX, ISLAND_HZ } from '../world/layout';
import { TREE_CELL, rawHeight, terrainColor, treeAt, waterLevel } from '../world/terrain';
import { Btn, Panel } from './common';

interface Marker { id: number; name: string; x: number; z: number }
const TS = 256;
const tileCache = new Map<string, HTMLCanvasElement>();

function makeTile(level: number, tx: number, ty: number) {
  const mpp = 128 / 2 ** level;
  const size = TS * mpp;
  const x0 = tx * size, z0 = ty * size;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = TS;
  const g = c.getContext('2d')!;
  const small = document.createElement('canvas');
  small.width = small.height = S;
  const sg = small.getContext('2d')!;
  const img = sg.createImageData(S, S);
  const step = size / S;
  const H = new Float32Array((S + 1) * (S + 1));
  for (let j = 0; j <= S; j++)
    for (let i = 0; i <= S; i++) {
      const x = x0 + i * step, z = z0 + j * step;
      H[j * (S + 1) + i] = Math.abs(x) > ISLAND_HX * 1.2 || Math.abs(z) > ISLAND_HZ * 1.3 ? -90 : rawHeight(x, z);
    }
  const rgb = [0, 0, 0];
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const x = x0 + i * step, z = z0 + j * step;
      const h = H[j * (S + 1) + i];
      const dx = (H[j * (S + 1) + i + 1] - h) / step, dz = (H[(j + 1) * (S + 1) + i] - h) / step;
      terrainColor(x, z, h, Math.hypot(dx, dz), rgb, true);
      let shade = Math.max(0.6, Math.min(1.35, 1 + (dx + dz) * 1.6));
      const wl = waterLevel(x, z);
      if (wl > h) {
        const k = Math.min(1, (wl - h) / 25);
        rgb[0] = 0.13 - k * 0.09; rgb[1] = 0.4 - k * 0.24; rgb[2] = 0.46 - k * 0.2;
        if (wl > 1 && wl - h < 1.5) { rgb[0] = 0.2; rgb[1] = 0.24; rgb[2] = 0.12; }
        shade = 1;
      }
      img.data.set([rgb[0] * 255 * shade, rgb[1] * 255 * shade, rgb[2] * 255 * shade, 255], (j * S + i) * 4);
    }
  sg.putImageData(img, 0, 0);
  g.drawImage(small, 0, 0, TS, TS);
  // крупный масштаб: настоящие деревья из того же расставления, что в 3D
  if (mpp <= 2) {
    for (let i = Math.floor(x0 / TREE_CELL); i <= (x0 + size) / TREE_CELL; i++)
      for (let j = Math.floor(z0 / TREE_CELL); j <= (z0 + size) / TREE_CELL; j++) {
        const t = treeAt(i, j);
        if (!t) continue;
        const px = (t.x - x0) / mpp, py = (t.z - z0) / mpp, r = (t.type === 2 ? 1.6 : t.h * 0.22) / mpp;
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.beginPath(); g.arc(px + r * 0.6, py + r * 0.6, r, 0, 7); g.fill();
        g.fillStyle = t.type === 0 ? '#1d3d20' : '#3c6423';
        g.beginPath(); g.arc(px, py, r, 0, 7); g.fill();
      }
  }
  return c;
}

export function MapScreen({ game, onClose }: { game: Game; onClose: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: 4000, z: 0, mpp: 90 });
  const [markers, setMarkers] = useState<Marker[]>(() => { try { return JSON.parse(localStorage.getItem('airboom.markers') || '[]'); } catch { return []; } });
  const [layers, setLayers] = useState({ roads: true, labels: true, trail: true, markers: true, grid: false });
  const [showLayers, setShowLayers] = useState(false);
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState<{ x: number; z: number } | null>(null);
  const [measure, setMeasure] = useState<{ x: number; z: number }[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [alt, setAlt] = useState(600);
  const [cursor, setCursor] = useState({ x: 0, z: 0 });
  const [editing, setEditing] = useState<number | null>(null);
  const state = useRef({ markers, layers, sel, measure });
  state.current = { markers, layers, sel, measure };

  const save = (m: Marker[]) => { setMarkers(m); try { localStorage.setItem('airboom.markers', JSON.stringify(m)); } catch { /* нет хранилища */ } };
  const centerMe = useCallback(() => {
    const p = game.playerPose();
    if (p) { view.current.x = p.x; view.current.z = p.z; view.current.mpp = Math.min(view.current.mpp, 8); }
  }, [game]);

  useEffect(() => {
    const c = cv.current!;
    let raf = 0;
    const p = game.playerPose();
    if (p) view.current = { x: p.x, z: p.z, mpp: 24 };
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const w = c.clientWidth, h = c.clientHeight;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext('2d')!;
      const v = view.current;
      const { layers: L, markers: M, sel: S, measure: ms } = state.current;
      const X = (x: number) => (x - v.x) / v.mpp + w / 2;
      const Y = (z: number) => (z - v.z) / v.mpp + h / 2;
      g.fillStyle = '#0b2b3b';
      g.fillRect(0, 0, w, h);
      const level = Math.max(0, Math.min(7, Math.round(Math.log2(128 / v.mpp))));
      const size = TS * (128 / 2 ** level);
      const t0 = performance.now();
      const tx0 = Math.floor((v.x - (w / 2) * v.mpp) / size), tx1 = Math.floor((v.x + (w / 2) * v.mpp) / size);
      const ty0 = Math.floor((v.z - (h / 2) * v.mpp) / size), ty1 = Math.floor((v.z + (h / 2) * v.mpp) / size);
      for (let tx = tx0; tx <= tx1; tx++)
        for (let ty = ty0; ty <= ty1; ty++) {
          const key = `${level}:${tx}:${ty}`;
          let tile = tileCache.get(key);
          if (!tile && performance.now() - t0 < 30) {
            if (tileCache.size > 400) tileCache.clear();
            tileCache.set(key, (tile = makeTile(level, tx, ty)));
          }
          const px = X(tx * size), py = Y(ty * size), ps = size / v.mpp;
          if (tile) g.drawImage(tile, px, py, ps + 0.6, ps + 0.6);
          else {
            // пока плитка строится — показываем более грубую
            for (let up = 1; up <= level; up++) {
              const f = 2 ** up;
              const par = tileCache.get(`${level - up}:${Math.floor(tx / f)}:${Math.floor(ty / f)}`);
              if (par) { g.drawImage(par, (((tx % f) + f) % f) * (TS / f), (((ty % f) + f) % f) * (TS / f), TS / f, TS / f, px, py, ps + 0.6, ps + 0.6); break; }
            }
          }
        }
      const line = (pts: [number, number][], color: string, width: number) => {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Y(z)) : g.moveTo(X(x), Y(z))));
        g.stroke();
      };
      if (L.roads) {
        for (const r of ROADS) line(r, '#cfc8b4', Math.max(1.2, 9 / v.mpp));
        for (const b of BRIDGES) line([[b.x - (Math.cos(b.ang) * b.len) / 2, b.z - (Math.sin(b.ang) * b.len) / 2], [b.x + (Math.cos(b.ang) * b.len) / 2, b.z + (Math.sin(b.ang) * b.len) / 2]], '#e8dcc0', Math.max(2.5, b.width / v.mpp));
      }
      g.fillStyle = '#6b6e73';
      for (const a of [...APRONS, ...TAXIWAYS]) g.fillRect(X(a.x0), Y(a.z0), (a.x1 - a.x0) / v.mpp, Math.max(1, (a.z1 - a.z0) / v.mpp));
      for (const r of RUNWAYS) {
        const dx = (Math.cos(r.heading) * r.length) / 2, dz = (Math.sin(r.heading) * r.length) / 2;
        line([[r.x - dx, r.z - dz], [r.x + dx, r.z + dz]], '#43474d', Math.max(3, r.width / v.mpp));
        g.setLineDash([Math.max(3, 30 / v.mpp), Math.max(3, 20 / v.mpp)]);
        line([[r.x - dx, r.z - dz], [r.x + dx, r.z + dz]], '#fff', Math.max(0.7, 1 / v.mpp));
        g.setLineDash([]);
      }
      g.fillStyle = '#d9d2c5';
      for (const b of BUILDINGS) g.fillRect(X(b.x - b.w / 2), Y(b.z - b.d / 2), Math.max(1.5, b.w / v.mpp), Math.max(1.5, b.d / v.mpp));
      if (L.grid) {
        g.strokeStyle = 'rgba(255,255,255,0.2)';
        g.lineWidth = 1;
        for (let x = -40000; x <= 40000; x += 5000) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), h); g.stroke(); }
        for (let z = -25000; z <= 25000; z += 5000) { g.beginPath(); g.moveTo(0, Y(z)); g.lineTo(w, Y(z)); g.stroke(); }
      }
      if (L.trail) line(game.trail, '#ffb020', 2.5);
      const label = (text: string, x: number, y: number, color = '#fff') => {
        g.font = 'bold 12px sans-serif';
        g.lineWidth = 3;
        g.strokeStyle = 'rgba(0,0,0,0.8)';
        g.strokeText(text, x, y);
        g.fillStyle = color;
        g.fillText(text, x, y);
      };
      if (L.labels) for (const p of PLACES) if (p.type !== 'Болото' || v.mpp < 20) label(p.name, X(p.x) + 6, Y(p.z) - 6);
      if (L.markers)
        for (const m of M) {
          g.fillStyle = '#f97316';
          g.beginPath(); g.arc(X(m.x), Y(m.z) - 9, 6, 0, 7); g.fill();
          g.beginPath(); g.moveTo(X(m.x) - 4, Y(m.z) - 6); g.lineTo(X(m.x), Y(m.z)); g.lineTo(X(m.x) + 4, Y(m.z) - 6); g.fill();
          label(m.name, X(m.x) + 9, Y(m.z) - 6, '#ffd7a8');
        }
      if (ms?.length) {
        line(ms.map((q) => [q.x, q.z]), '#4ade80', 2);
        let d = 0;
        ms.forEach((q, i) => {
          if (i) d += Math.hypot(q.x - ms[i - 1].x, q.z - ms[i - 1].z);
          g.fillStyle = '#4ade80';
          g.fillRect(X(q.x) - 3, Y(q.z) - 3, 6, 6);
          if (i) label(`${(d / 1000).toFixed(2)} км`, X(q.x) + 6, Y(q.z) + 14, '#bbf7d0');
        });
      }
      if (S) {
        g.strokeStyle = '#fff'; g.lineWidth = 2;
        g.beginPath(); g.arc(X(S.x), Y(S.z), 9, 0, 7); g.moveTo(X(S.x) - 14, Y(S.z)); g.lineTo(X(S.x) + 14, Y(S.z)); g.moveTo(X(S.x), Y(S.z) - 14); g.lineTo(X(S.x), Y(S.z) + 14); g.stroke();
      }
      const me = game.playerPose();
      if (me) {
        g.save();
        g.translate(X(me.x), Y(me.z));
        g.rotate(me.heading);
        g.fillStyle = '#ff5a1f'; g.strokeStyle = '#fff'; g.lineWidth = 2;
        g.beginPath();
        g.moveTo(14, 0); g.lineTo(2, 3); g.lineTo(-4, 13); g.lineTo(-7, 13); g.lineTo(-4, 3); g.lineTo(-10, 2); g.lineTo(-13, 6); g.lineTo(-14, 0);
        g.lineTo(-13, -6); g.lineTo(-10, -2); g.lineTo(-4, -3); g.lineTo(-7, -13); g.lineTo(-4, -13); g.lineTo(2, -3); g.closePath();
        g.stroke(); g.fill();
        g.restore();
      }
      // масштабная линейка
      const nice = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].find((n) => n / v.mpp > 90) ?? 20000;
      g.fillStyle = 'rgba(0,0,0,0.65)';
      g.fillRect(10, h - 36, nice / v.mpp + 20, 28);
      g.fillStyle = '#fff';
      g.fillRect(20, h - 16, nice / v.mpp, 3);
      label(nice >= 1000 ? `${nice / 1000} км` : `${nice} м`, 20, h - 21);
    };
    raf = requestAnimationFrame(draw);

    let drag: { x: number; y: number; moved: number } | null = null;
    const world = (e: { offsetX: number; offsetY: number }) => ({ x: view.current.x + (e.offsetX - c.clientWidth / 2) * view.current.mpp, z: view.current.z + (e.offsetY - c.clientHeight / 2) * view.current.mpp });
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; c.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      const q = world(e);
      setCursor(q);
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      view.current.x -= dx * view.current.mpp;
      view.current.z -= dy * view.current.mpp;
      drag.x = e.clientX; drag.y = e.clientY;
    };
    const up = (e: PointerEvent) => {
      if (drag && drag.moved < 5) c.dispatchEvent(new CustomEvent('pick', { detail: world(e) }));
      drag = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const q = world(e);
      const v = view.current;
      const next = Math.max(0.6, Math.min(140, v.mpp * (e.deltaY > 0 ? 1.25 : 0.8)));
      v.x = q.x + (v.x - q.x) * (next / v.mpp);
      v.z = q.z + (v.z - q.z) * (next / v.mpp);
      v.mpp = next;
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('wheel', wheel);
    };
  }, [game]);

  useEffect(() => {
    const c = cv.current!;
    const pick = (e: Event) => {
      const q = (e as CustomEvent<{ x: number; z: number }>).detail;
      if (measure) setMeasure([...measure, q]);
      else if (adding) {
        save([...markers, { id: Date.now(), name: `Метка ${markers.length + 1}`, ...q }]);
        setAdding(false);
      } else setSel(q);
    };
    c.addEventListener('pick', pick);
    return () => c.removeEventListener('pick', pick);
  });

  const go = (x: number, z: number) => { view.current.x = x; view.current.z = z; view.current.mpp = Math.min(view.current.mpp, 10); setSel({ x, z }); };
  const zoom = (k: number) => (view.current.mpp = Math.max(0.6, Math.min(140, view.current.mpp * k)));
  const teleport = (air: boolean) => { if (sel) { game.teleport(sel.x, sel.z, air ? alt : null); onClose(); } };
  const found = PLACES.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()) || p.type.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="absolute inset-0 z-30 bg-slate-950">
      <canvas ref={cv} className="absolute inset-0 h-full w-full cursor-crosshair touch-none" />
      <div className="absolute left-3 right-[19rem] top-3 flex flex-wrap items-center gap-1.5">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск мест…" className="w-48 rounded-md border border-white/20 bg-slate-950/85 px-3 py-1.5 text-sm text-white outline-none focus:border-orange-400" onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) go(found[0].x, found[0].z); e.stopPropagation(); }} />
        <Panel className="flex gap-1 p-1">
          <Btn onClick={() => zoom(0.6)}>+</Btn>
          <Btn onClick={() => zoom(1.6)}>−</Btn>
          <Btn onClick={centerMe}>Я</Btn>
          <Btn active={showLayers} onClick={() => setShowLayers(!showLayers)}>Слои</Btn>
          <Btn active={!!measure} onClick={() => setMeasure(measure ? null : [])}>Расстояние</Btn>
          <Btn active={adding} onClick={() => setAdding(!adding)}>+ Метка</Btn>
          <Btn orange onClick={onClose}>Закрыть (M)</Btn>
        </Panel>
      </div>
      {showLayers && (
        <Panel className="absolute left-3 top-16 p-3 text-sm">
          {([['roads', 'Дороги и мосты'], ['labels', 'Названия'], ['trail', 'След самолёта'], ['markers', 'Метки'], ['grid', 'Сетка 5 км']] as const).map(([k, n]) => (
            <label key={k} className="flex gap-2"><input type="checkbox" checked={layers[k]} onChange={() => setLayers({ ...layers, [k]: !layers[k] })} className="accent-orange-500" />{n}</label>
          ))}
        </Panel>
      )}
      <Panel className="absolute bottom-3 right-3 top-3 w-72 overflow-auto p-3">
        <div className="mb-2 text-xs font-black uppercase tracking-wider text-orange-300">Места</div>
        {found.map((p) => (
          <div key={p.name} className="mb-1 flex items-center gap-2 border-b border-white/5 pb-1">
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-bold">{p.name}</div><div className="text-[11px] text-white/50">{p.type}</div></div>
            <Btn orange className="!px-2 !py-0.5 !text-xs" onClick={() => go(p.x, p.z)}>Перейти</Btn>
          </div>
        ))}
        <div className="mb-2 mt-4 text-xs font-black uppercase tracking-wider text-orange-300">Мои метки</div>
        {markers.length === 0 && <div className="text-xs text-white/50">Нажмите «+ Метка», затем щёлкните по карте.</div>}
        {markers.map((m) => (
          <div key={m.id} className="mb-1 flex items-center gap-1">
            {editing === m.id ? (
              <input autoFocus defaultValue={m.name} className="min-w-0 flex-1 rounded bg-white/10 px-1 text-sm" onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={(e) => { save(markers.map((q) => (q.id === m.id ? { ...q, name: e.target.value || q.name } : q))); setEditing(null); }} />
            ) : <div className="min-w-0 flex-1 truncate text-sm">{m.name}</div>}
            <Btn className="!px-1.5 !py-0.5 !text-xs" onClick={() => setEditing(m.id)}>✎</Btn>
            <Btn className="!px-1.5 !py-0.5 !text-xs" onClick={() => save(markers.filter((q) => q.id !== m.id))}>✕</Btn>
            <Btn orange className="!px-2 !py-0.5 !text-xs" onClick={() => go(m.x, m.z)}>Перейти</Btn>
          </div>
        ))}
      </Panel>
      <Panel className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 text-xs tabular-nums">
        X {Math.round(cursor.x).toLocaleString('ru')} м · Z {Math.round(cursor.z).toLocaleString('ru')} м
      </Panel>
      {sel && (
        <Panel className="absolute bottom-12 left-1/2 w-80 -translate-x-1/2 p-3">
          <div className="mb-2 text-sm font-bold">Точка: {Math.round(sel.x)}, {Math.round(sel.z)}</div>
          <div className="mb-1 text-xs">Высота появления в воздухе: {alt} м</div>
          <input type="range" min={100} max={8000} step={100} value={alt} onChange={(e) => setAlt(+e.target.value)} className="w-full accent-orange-500" />
          <div className="mt-2 flex gap-1.5">
            <Btn orange onClick={() => teleport(false)}>На земле</Btn>
            <Btn orange onClick={() => teleport(true)}>В воздухе</Btn>
            <Btn onClick={() => setSel(null)}>Отмена</Btn>
          </div>
        </Panel>
      )}
    </div>
  );
}

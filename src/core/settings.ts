export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  quality: Quality;
  shadows: 'off' | 'low' | 'high';
  viewDistance: number; // км
  forest: number; // 0..1
  smoke: number; // 0.3..1.5
  physicsRate: number;
  volume: number;
  sensitivity: number;
  keys: Record<Action, string>;
}

export const ACTIONS = [
  ['pitchDown', 'Тангаж: от себя'], ['pitchUp', 'Тангаж: на себя'], ['rollLeft', 'Крен влево'], ['rollRight', 'Крен вправо'],
  ['yawLeft', 'Рыскание влево'], ['yawRight', 'Рыскание вправо'], ['throttleUp', 'Тяга +'], ['throttleDown', 'Тяга −'],
  ['gear', 'Шасси'], ['flapsDown', 'Закрылки: выпустить'], ['flapsUp', 'Закрылки: убрать'], ['brake', 'Тормоза'], ['spoiler', 'Спойлеры'],
  ['camera', 'Сменить камеру'], ['map', 'Карта'], ['slow', 'Замедление времени'], ['repair', 'Восстановить самолёт'], ['pause', 'Пауза'],
  ['nodes', 'Узлы и балки'], ['hud', 'Скрыть HUD'], ['replay', 'Повтор'], ['debug', 'Панель отладки'],
] as const;

export type Action = (typeof ACTIONS)[number][0];

export const DEFAULT_KEYS: Record<Action, string> = {
  pitchDown: 'KeyW', pitchUp: 'KeyS', rollLeft: 'KeyA', rollRight: 'KeyD', yawLeft: 'KeyQ', yawRight: 'KeyE',
  throttleUp: 'ShiftLeft', throttleDown: 'ControlLeft', gear: 'KeyG', flapsDown: 'KeyF', flapsUp: 'KeyV', brake: 'KeyB',
  spoiler: 'Space', camera: 'KeyC', map: 'KeyM', slow: 'KeyT', repair: 'KeyR', pause: 'KeyP', nodes: 'KeyK', hud: 'KeyH', replay: 'KeyL', debug: 'F3',
};

const defaults: Settings = { quality: 'high', shadows: 'high', viewDistance: 40, forest: 0.8, smoke: 1, physicsRate: 1200, volume: 0.7, sensitivity: 1, keys: DEFAULT_KEYS };

export function loadSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem('airboom.settings') || '{}');
    return { ...defaults, ...s, keys: { ...DEFAULT_KEYS, ...s.keys } };
  } catch {
    return { ...defaults, keys: { ...DEFAULT_KEYS } };
  }
}

export function saveSettings(s: Settings) {
  try { localStorage.setItem('airboom.settings', JSON.stringify(s)); } catch { /* хранилище недоступно */ }
}

export function keyLabel(code: string) {
  return code.replace('Key', '').replace('Digit', '').replace('ControlLeft', 'Ctrl').replace('ShiftLeft', 'Shift').replace('Space', 'Пробел').replace('Arrow', '→ ');
}

export interface Controls {
  pitch: number; roll: number; yaw: number; throttle: number;
  flaps: number; gear: boolean; brake: number; spoiler: boolean; parkBrake: boolean;
}
export const defaultControls = (): Controls => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, flaps: 0, gear: true, brake: 0, spoiler: false, parkBrake: false });

export interface SpawnReq {
  id: number; spec: string; x: number; z: number; alt: number | null; heading: number;
  speed: number; fuel: number; throttle: number; gear: boolean; flaps: number; parked?: boolean;
}

export interface Weather { windX: number; windZ: number; gust: number }

export type EventType = 'explosion' | 'fire' | 'spark' | 'splash' | 'snap' | 'tree' | 'gearbreak' | 'crunch' | 'touchdown' | 'dust' | 'message';
export interface SimEvent { type: EventType; x: number; y: number; z: number; size: number; id?: number; text?: string; vx?: number; vy?: number; vz?: number }

export interface Telemetry {
  ias: number; tas: number; mach: number; alt: number; agl: number; vs: number; g: number;
  throttle: number; rpm: number; fuel: number; fuelCap: number; mass: number; gear: number; gearBroken: number; flaps: number;
  onGround: boolean; stall: boolean; overspeed: boolean; fire: boolean; leak: boolean; engines: number[]; broken: number; heading: number; pitch: number; roll: number;
  surface: number; crashed: boolean; lostWing: boolean; sleeping: boolean;
}

export interface BodySnapshot {
  id: number;
  ref: [number, number, number];
  pos: Float32Array; // относительно ref
  frame: number[]; // центр(3, относительно ref), вперёд, вверх, вправо
  broken?: Uint8Array;
  comp?: Int32Array;
  soot?: Uint8Array;
  damaged: boolean;
  gearComp: number[];
  gearOk: boolean[];
  surf: { elevator: number; aileron: number; rudder: number; flap: number; spoiler: number; gear: number; steer: number };
  spin: number[];
  stress?: Uint8Array;
  tel: Telemetry;
}

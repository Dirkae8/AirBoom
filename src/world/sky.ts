// Небо с рассеянием, солнцем, слоем облаков и звёздами; пресеты времени суток и погоды.
import * as THREE from 'three';

export type TimeOfDay = 'morning' | 'day' | 'sunset' | 'night';
export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'fog' | 'storm';

export interface Atmosphere {
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunPower: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  hemi: number;
  fog: THREE.Color;
  fogDensity: number;
  cover: number;
  exposure: number;
  night: number;
  rain: number;
  storm: number;
  wind: [number, number];
  gust: number;
}

export function atmosphere(time: TimeOfDay, weather: WeatherKind): Atmosphere {
  const c = (h: string) => new THREE.Color(h);
  const base = {
    morning: { el: 14, az: 100, sun: '#ffd9a8', p: 2.6, z: '#3f74c4', h: '#c9d6e6', g: '#57604a', hemi: 0.75, exp: 1.0, night: 0 },
    day: { el: 52, az: 160, sun: '#fff3dd', p: 3.2, z: '#2466c8', h: '#a9c9ee', g: '#5d6348', hemi: 0.9, exp: 0.95, night: 0 },
    sunset: { el: 5, az: 272, sun: '#ff8c3a', p: 2.8, z: '#2c3f7a', h: '#f29a62', g: '#4a3c32', hemi: 0.65, exp: 1.05, night: 0 },
    night: { el: 32, az: 210, sun: '#a9c0ee', p: 0.85, z: '#071024', h: '#22314f', g: '#141922', hemi: 0.95, exp: 1.35, night: 1 },
  }[time];
  const el = (base.el * Math.PI) / 180, az = (base.az * Math.PI) / 180;
  const a: Atmosphere = {
    sunDir: new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)),
    sunColor: c(base.sun), sunPower: base.p, zenith: c(base.z), horizon: c(base.h), ground: c(base.g),
    hemi: base.hemi, fog: c(base.h), fogDensity: 0.000045, cover: 0.3, exposure: base.exp, night: base.night,
    rain: 0, storm: 0, wind: [1.5, 3], gust: 0.4,
  };
  const grey = time === 'night' ? c('#0b0e15') : time === 'sunset' ? c('#8a7370') : c('#8d98a5');
  const overcast = (k: number) => {
    a.zenith.lerp(grey, k);
    a.horizon.lerp(grey, k * 0.8);
    a.fog.copy(a.horizon);
    a.sunPower *= 1 - k * 0.7;
    a.hemi *= 1 + k * 0.2;
  };
  if (weather === 'cloudy') { overcast(0.45); a.cover = 0.62; a.wind = [3, 6]; a.gust = 1.2; }
  if (weather === 'rain') { overcast(0.8); a.cover = 0.92; a.fogDensity = 0.00022; a.rain = 1; a.wind = [5, 8]; a.gust = 2.5; }
  if (weather === 'fog') { overcast(0.7); a.cover = 0.5; a.fogDensity = 0.0011; a.wind = [0.5, 1]; a.gust = 0.2; }
  if (weather === 'storm') {
    overcast(0.92);
    a.zenith.multiplyScalar(0.45); a.horizon.multiplyScalar(0.6); a.fog.copy(a.horizon);
    a.cover = 1; a.fogDensity = 0.00028; a.rain = 1.6; a.storm = 1; a.wind = [9, 14]; a.gust = 8;
  }
  return a;
}

export const noiseGLSL = /* glsl */ `
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0.0,a=0.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(7.1,3.7); a*=0.5; } return s; }
`;

export function createSky() {
  const uniforms = {
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() },
    zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() },
    cover: { value: 0.3 }, night: { value: 0 }, time: { value: 0 }, flash: { value: 0 }, camPos: { value: new THREE.Vector3() },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, depthTest: true,
    vertexShader: `varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }`,
    fragmentShader: /* glsl */ `
      uniform vec3 sunDir,sunColor,zenith,horizon,ground,camPos; uniform float cover,night,time,flash; varying vec3 vDir;
      ${noiseGLSL}
      void main(){
        vec3 d=normalize(vDir);
        float h=max(d.y,0.0);
        vec3 col=mix(horizon,zenith,pow(h,0.55));
        float mu=max(dot(d,sunDir),0.0);
        // рассеяние Ми вокруг солнца и рэлеевское подсвечивание горизонта
        col+=sunColor*(pow(mu,8.0)*0.16+pow(mu,64.0)*0.35)*(1.0-cover*0.8)*(1.0-night*0.7);
        col+=sunColor*pow(1.0-h,6.0)*pow(mu,2.0)*0.25*(1.0-night);
        col+=sunColor*smoothstep(0.99965,0.99985,mu)*(night>0.5?3.0:14.0)*(1.0-cover*0.9);
        if(night>0.5){ vec2 sp=d.xz/(d.y+1.2)*420.0; float s=step(0.996,hash(floor(sp))); col+=vec3(s*hash(floor(sp)+3.0))*h*(1.0-cover)*1.4; }
        // слой облаков на высоте 2600 м
        float ch=2600.0-camPos.y;
        float t=ch/(abs(d.y)<0.01?0.01:d.y);
        if(t>0.0 && t<90000.0){
          vec2 p=(camPos.xz+d.xz*t)*0.00028+vec2(time*0.0025,0.0);
          float n=fbm(p)+fbm(p*3.7)*0.25-0.12;
          float a=smoothstep(1.0-cover*0.85-0.25,1.0-cover*0.45,n)*smoothstep(90000.0,20000.0,t);
          float shade=fbm(p+sunDir.xz*0.15);
          vec3 cc=mix(horizon*1.15+sunColor*0.28*(1.0-cover*0.7), zenith*0.45+horizon*0.35, clamp(shade*1.5-0.3+cover*0.35,0.0,1.0));
          cc+=sunColor*pow(mu,10.0)*0.4*(1.0-night);
          col=mix(col,cc,a*0.93);
        }
        col=mix(col,horizon,smoothstep(0.06,0.0,abs(d.y)));
        if(d.y<0.0 && camPos.y<2600.0) col=mix(horizon,ground,smoothstep(0.0,0.25,-d.y));
        col+=vec3(0.7,0.75,1.0)*flash;
        gl_FragColor=vec4(col,1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 20), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  const set = (a: Atmosphere) => {
    uniforms.sunDir.value.copy(a.sunDir);
    uniforms.sunColor.value.copy(a.sunColor);
    uniforms.zenith.value.copy(a.zenith);
    uniforms.horizon.value.copy(a.horizon);
    uniforms.ground.value.copy(a.ground);
    uniforms.cover.value = a.cover;
    uniforms.night.value = a.night;
  };
  return { mesh, uniforms, set };
}

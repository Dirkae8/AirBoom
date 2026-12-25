// Океан (и река на уровне моря), озёра и болота: волны, отражение неба, глубина, пена.
import * as THREE from 'three';
import { LAKES, SWAMPS, SWAMP_ZONE } from './layout';
import { rawHeight } from './terrain';
import { noiseGLSL, type Atmosphere } from './sky';

const HW = 1024, HH = 640, EX = 96000, EZ = 60000;

export function createWater() {
  const data = new Float32Array(HW * HH);
  for (let j = 0; j < HH; j++)
    for (let i = 0; i < HW; i++) data[j * HW + i] = rawHeight(((i + 0.5) / HW - 0.5) * EX, ((j + 0.5) / HH - 0.5) * EZ);
  const half = new Uint16Array(HW * HH);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
  const hmap = new THREE.DataTexture(half, HW, HH, THREE.RedFormat, THREE.HalfFloatType);
  hmap.magFilter = hmap.minFilter = THREE.LinearFilter;
  hmap.needsUpdate = true;

  const shared = {
    time: { value: 0 }, origin: { value: new THREE.Vector3() }, sunDir: { value: new THREE.Vector3() },
    sunColor: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, zenith: { value: new THREE.Color() },
    fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 }, hmap: { value: hmap }, rough: { value: 1 },
  };
  const make = (kind: number, level: number) =>
    new THREE.ShaderMaterial({
      uniforms: { ...shared, kind: { value: kind }, level: { value: level } },
      transparent: true,
      vertexShader: /* glsl */ `
        varying vec3 vW; varying vec3 vView; uniform vec3 origin; uniform float time,rough,kind;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main(){
          vec4 w=modelMatrix*vec4(position,1.0);
          vec3 world=w.xyz+origin;
          float dist=length(w.xyz-cameraPosition);
          if(kind<0.5){ float amp=rough*0.22*smoothstep(1500.0,100.0,dist);
            w.y+=amp*(sin(world.x*0.11+time*1.3)+sin(world.z*0.073+world.x*0.031+time*0.9))-amp*0.6; }
          vW=w.xyz+origin; vView=w.xyz-cameraPosition;
          gl_Position=projectionMatrix*viewMatrix*w;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float time,fogDensity,rough,kind,level; uniform vec3 sunDir,sunColor,horizon,zenith,fogColor; uniform sampler2D hmap;
        varying vec3 vW; varying vec3 vView;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${noiseGLSL}
        float wh(vec2 p){ return vnoise(p*0.09+vec2(time*0.35,time*0.21))*1.1+vnoise(p*0.27-vec2(time*0.5,time*0.33))*0.45+vnoise(p*0.83+time*0.7)*0.14; }
        void main(){
          #include <logdepthbuf_fragment>
          float dist=length(vView);
          vec2 p=vW.xz;
          float e=0.6, amp=(kind>1.5?0.12:kind>0.5?0.35:0.8*rough)/(1.0+dist*0.0018);
          vec3 n=normalize(vec3(-(wh(p+vec2(e,0))-wh(p-vec2(e,0)))*amp, 1.0, -(wh(p+vec2(0,e))-wh(p-vec2(0,e)))*amp));
          vec3 v=-vView/dist;
          float fres=0.03+0.97*pow(1.0-max(dot(n,v),0.0),5.0);
          vec3 r=reflect(-v,n); r.y=abs(r.y);
          vec3 sky=mix(horizon,zenith,pow(r.y,0.55));
          float depth=level-texture2D(hmap, vec2(vW.x/${EX}.0+0.5, vW.z/${EZ}.0+0.5)).r;
          if(kind>0.5) depth=2.5;
          vec3 deep=vec3(0.006,0.038,0.07), shallow=vec3(0.03,0.2,0.19);
          if(kind>0.5){ deep=vec3(0.012,0.05,0.055); shallow=vec3(0.04,0.11,0.09); }
          if(kind>1.5){ deep=shallow=vec3(0.075,0.055,0.022)*(0.7+vnoise(p*0.2)*0.7); }
          vec3 body=mix(shallow,deep,clamp(depth/14.0,0.0,1.0))*(0.35+0.65*max(sunDir.y,0.08))*(0.6+sunColor*0.5);
          vec3 col=mix(body,sky,fres*(kind>1.5?0.55:1.0));
          col+=sunColor*pow(max(dot(r,sunDir),0.0),kind>1.5?60.0:220.0)*(kind>1.5?0.4:3.0);
          if(kind<0.5){
            float foam=smoothstep(2.2,0.0,depth+sin(time*1.1+depth*3.0)*0.5)*smoothstep(0.35,0.75,fbm(p*0.21+time*0.12));
            foam+=smoothstep(0.87,0.96,vnoise(p*0.05+time*0.2))*vnoise(p*0.9)*(rough-0.8)*0.6;
            col=mix(col,vec3(0.75,0.8,0.82)*(0.25+sunColor*0.55),clamp(foam,0.0,0.9)*smoothstep(6000.0,500.0,dist));
          }
          float a = kind<0.5 ? clamp(0.55+depth*0.25+fres,0.0,1.0) : 0.95;
          float f=1.0-exp(-pow(fogDensity*dist,2.0));
          gl_FragColor=vec4(mix(col,fogColor,f),mix(a,1.0,f));
        }`,
    });

  const group = new THREE.Group();
  // сетка с уплотнением к центру
  const geo = new THREE.PlaneGeometry(2, 2, 200, 200);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setXY(i, Math.sign(x) * Math.pow(Math.abs(x), 3) * 150000, Math.sign(y) * Math.pow(Math.abs(y), 3) * 150000);
  }
  geo.rotateX(-Math.PI / 2);
  const ocean = new THREE.Mesh(geo, make(0, 0));
  ocean.frustumCulled = false;
  group.add(ocean);
  const fixed: { m: THREE.Mesh; x: number; y: number; z: number }[] = [];
  for (const l of LAKES) {
    const g = new THREE.CircleGeometry(l.r * 1.01, 64).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, make(1, l.level));
    group.add(m);
    fixed.push({ m, x: l.x, y: l.level, z: l.z });
  }
  SWAMPS.forEach((s) => {
    const g = new THREE.CircleGeometry(1, 48).scale(s.rx * 1.18, s.rz * 1.18, 1).rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, make(2, SWAMP_ZONE.level));
    group.add(m);
    fixed.push({ m, x: s.x, y: SWAMP_ZONE.level, z: s.z });
  });

  return {
    group,
    update(cam: THREE.Vector3, origin: THREE.Vector3, time: number) {
      shared.time.value = time;
      shared.origin.value.copy(origin);
      ocean.position.set(Math.round(cam.x / 50) * 50 - origin.x, -origin.y, Math.round(cam.z / 50) * 50 - origin.z);
      for (const f of fixed) f.m.position.set(f.x - origin.x, f.y - origin.y, f.z - origin.z);
    },
    setAtmosphere(a: Atmosphere) {
      shared.sunDir.value.copy(a.sunDir);
      shared.sunColor.value.copy(a.sunColor).multiplyScalar(Math.min(1.2, a.sunPower / 2.6));
      shared.horizon.value.copy(a.horizon);
      shared.zenith.value.copy(a.zenith);
      shared.fogColor.value.copy(a.fog);
      shared.fogDensity.value = a.fogDensity;
      shared.rough.value = 0.8 + a.gust * 0.2;
    },
  };
}

// Взрывы (объёмный шейдер), частицы огня/дыма/пыли/брызг, ударная волна, воронки, свет пожаров, дождь.
import * as THREE from 'three';
import { groundHeight, waterLevel } from '../world/terrain';
import { noiseGLSL } from '../world/sky';
import type { SimEvent } from '../physics/types';

const enum K { Smoke, Fire, Spark, Dust, Splash, Fuel, Trail }

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; s0: number; s1: number; r: number; g: number; b: number; a: number; kind: K; seed: number; gy: number }

class Particles {
  list: P[] = [];
  mesh: THREE.Mesh;
  private a: THREE.InstancedBufferAttribute;
  private b: THREE.InstancedBufferAttribute;
  private c: THREE.InstancedBufferAttribute;
  uniforms = { light: { value: new THREE.Color(1, 1, 1) }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } };
  constructor(private max: number, additive: boolean) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = () => { const x = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); x.setUsage(THREE.DynamicDrawUsage); return x; };
    this.a = attr(); this.b = attr(); this.c = attr();
    g.setAttribute('iPos', this.a); g.setAttribute('iCol', this.b); g.setAttribute('iMisc', this.c);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec4 iPos,iCol,iMisc; varying vec2 vUv; varying vec4 vCol; varying vec4 vMisc; varying float vY; varying float vDist;
        #include <common>
        #include <logdepthbuf_pars_vertex>
        void main(){
          vUv=position.xy; vCol=iCol; vMisc=iMisc;
          vec4 w=vec4(iPos.xyz,1.0);
          vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
          vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
          float a=iMisc.y*6.28; vec2 q=mat2(cos(a),sin(a),-sin(a),cos(a))*position.xy;
          w.xyz+=(right*q.x+up*q.y)*iPos.w;
          vY=w.y; vDist=length(w.xyz-cameraPosition);
          gl_Position=projectionMatrix*viewMatrix*w;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 light,fogColor; uniform float fogDensity;
        varying vec2 vUv; varying vec4 vCol; varying vec4 vMisc; varying float vY; varying float vDist;
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${noiseGLSL}
        void main(){
          #include <logdepthbuf_fragment>
          float r=length(vUv); if(r>1.0) discard;
          float kind=vMisc.x, age=vMisc.z;
          vec3 col=vCol.rgb; float a;
          float n=fbm(vUv*2.3+vec2(vMisc.y*37.0, vMisc.y*11.0-age*1.3));
          if(kind==1.0){ // пламя: языки из шума, цвет от жёлто-белого к тёмно-красному
            float d=1.0-r; float f=smoothstep(0.28,0.75,n*1.35*d+d*0.35);
            vec3 c=mix(vec3(3.2,2.4,1.2),vec3(2.4,0.8,0.08),smoothstep(0.0,0.45,age));
            c=mix(c,vec3(0.55,0.07,0.02),smoothstep(0.45,1.0,age));
            col=c*(0.6+n*0.8); a=f*vCol.a;
          } else if(kind==2.0){ a=(1.0-r)*vCol.a; col*=4.0; }
          else { a=smoothstep(1.0,0.2,r+ (0.55-n)*0.9)*vCol.a; col*=light*(0.65+0.5*n+vUv.y*0.2); }
          a*=smoothstep(0.0,max(vMisc.w*0.0+1.2,0.1),vY-vMisc.w+0.35); // мягкое пересечение с землёй
          if(a<0.01) discard;
          float fg=1.0-exp(-pow(fogDensity*vDist,2.0));
          col=mix(col,fogColor,fg);
          a*=smoothstep(0.3,2.5,vDist);
          gl_FragColor=vec4(col,a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 6 : 5;
    g.instanceCount = 0;
  }
  add(p: P) {
    if (this.list.length >= this.max) this.list[(Math.random() * this.max) | 0] = p;
    else this.list.push(p);
  }
  update(dt: number, origin: THREE.Vector3, windX: number, windZ: number, cam: THREE.Vector3) {
    const l = this.list;
    let w = 0;
    for (let i = 0; i < l.length; i++) {
      const p = l[i];
      p.age += dt;
      if (p.age >= p.life) continue;
      if (p.kind === K.Spark || p.kind === K.Splash || p.kind === K.Fuel) {
        p.vy -= 9.81 * dt;
        if (p.y + p.vy * dt < p.gy) { if (p.kind === K.Spark) { p.vy = -p.vy * 0.35; p.vx *= 0.7; p.vz *= 0.7; } else p.age = p.life; }
      } else {
        const d = Math.min(1, dt * (p.kind === K.Fire ? 1.8 : 0.9));
        const wind = p.kind === K.Dust ? 0.5 : 1;
        p.vx += (windX * wind - p.vx) * d;
        p.vz += (windZ * wind - p.vz) * d;
        const rise = p.kind === K.Smoke ? 3.2 : p.kind === K.Fire ? 4.5 : p.kind === K.Dust ? 0.3 : 0.1;
        p.vy += (rise - p.vy) * d;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      l[w++] = p;
    }
    l.length = w;
    // сортировка дальние → ближние
    l.sort((a, b) => (b.x - cam.x) ** 2 + (b.y - cam.y) ** 2 + (b.z - cam.z) ** 2 - ((a.x - cam.x) ** 2 + (a.y - cam.y) ** 2 + (a.z - cam.z) ** 2));
    const A = this.a.array as Float32Array, B = this.b.array as Float32Array, C = this.c.array as Float32Array;
    l.forEach((p, i) => {
      const t = p.age / p.life;
      const fade = Math.min(1, p.age * (p.kind === K.Smoke ? 2.5 : 12)) * (1 - t * t);
      A.set([p.x - origin.x, p.y - origin.y, p.z - origin.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(t)], i * 4);
      B.set([p.r, p.g, p.b, p.a * fade], i * 4);
      C.set([p.kind, p.seed, t, p.gy - origin.y], i * 4);
    });
    for (const at of [this.a, this.b, this.c]) { at.clearUpdateRanges(); at.addUpdateRange(0, Math.max(4, l.length * 4)); at.needsUpdate = true; }
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = l.length;
  }
}

function explosionMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide,
    uniforms: { age: { value: 0 }, life: { value: 6 }, radius: { value: 10 }, center: { value: new THREE.Vector3() }, seed: { value: 0 }, groundY: { value: -1e9 }, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 } },
    vertexShader: `varying vec3 vW;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w;
      #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float age,life,radius,seed,groundY,fogDensity; uniform vec3 center,fogColor; varying vec3 vW;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      float h3(vec3 p){ p=fract(p*0.3183099+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float n3(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
        return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        #include <logdepthbuf_fragment>
        vec3 ro=cameraPosition-center, rd=normalize(vW-cameraPosition);
        float R=radius*1.4;
        float b=dot(ro,rd), c=dot(ro,ro)-R*R, d=b*b-c; if(d<0.0) discard;
        float t0=max(-b-sqrt(d),0.0), t1=-b+sqrt(d);
        float t=age/life;
        float steps=34.0, ds=(t1-t0)/steps;
        float jitter=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
        vec3 acc=vec3(0); float alpha=0.0;
        for(float i=0.0;i<34.0;i+=1.0){
          float s=t0+(i+jitter)*ds; vec3 p=ro+rd*s;
          if(p.y+center.y<groundY) continue;
          vec3 q=p/radius;
          vec3 np=q*2.3+vec3(seed, seed*2.0-age*0.75, seed*3.0);
          float n=n3(np)*0.55+n3(np*2.1+7.0)*0.3+n3(np*4.7)*0.17;
          float shell=length(q*vec3(1.0,1.15-0.25*t,1.0))+(0.5-n)*1.35;
          float dens=smoothstep(1.05,0.62,shell);
          if(dens<=0.001) continue;
          float heat=clamp((1.0-t*2.3)+(n-0.55)*1.8-length(q)*0.35+0.15,0.0,1.0);
          vec3 fire=mix(vec3(0.35,0.02,0.0), vec3(2.6,0.65,0.04), smoothstep(0.05,0.45,heat));
          fire=mix(fire, vec3(3.4,2.1,0.7), smoothstep(0.6,1.0,heat));
          vec3 smoke=vec3(0.018,0.016,0.015)+vec3(0.05)*max(q.y,0.0);
          vec3 col=mix(smoke,fire,smoothstep(0.02,0.2,heat));
          float a=(1.0-exp(-dens*ds/radius*5.5))*(1.0-smoothstep(0.65,1.0,t));
          acc+=(1.0-alpha)*a*col; alpha+=(1.0-alpha)*a;
          if(alpha>0.97) break;
        }
        float flash=exp(-age*22.0)*exp(-max(c+R*R-b*b,0.0)/(radius*radius*0.5));
        acc+=vec3(6.0,5.0,3.2)*flash; alpha=max(alpha,clamp(flash,0.0,1.0));
        if(alpha<0.01) discard;
        float fg=1.0-exp(-pow(fogDensity*length(center-cameraPosition),2.0));
        gl_FragColor=vec4(mix(acc/alpha,fogColor,fg),alpha);
      }`,
  });
}

interface Blast { mesh: THREE.Mesh; age: number; life: number; radius: number; x: number; y: number; z: number; vy: number; vx: number; vz: number; active: boolean }
interface FireSpot { x: number; y: number; z: number; size: number; life: number; t: number }
interface Ring { mesh: THREE.Mesh; age: number; max: number; x: number; y: number; z: number }

export class Effects {
  group = new THREE.Group();
  soft = new Particles(5000, false);
  glow = new Particles(1800, true);
  private blasts: Blast[] = [];
  private spots: FireSpot[] = [];
  private rings: Ring[] = [];
  private decals: { m: THREE.Mesh; x: number; z: number }[] = [];
  private lights: THREE.PointLight[] = [];
  private lightReq: { x: number; y: number; z: number; i: number }[] = [];
  private rain: THREE.LineSegments;
  private skid: THREE.InstancedMesh;
  private skidPos: [number, number, number][] = [];
  private skidN = 0;
  private quality = 1;
  shake = 0;
  shock = new THREE.Vector4();
  private shockAge = 10;

  constructor() {
    this.group.add(this.soft.mesh, this.glow.mesh);
    const geo = new THREE.SphereGeometry(1.4, 20, 14);
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(geo, explosionMaterial());
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 7;
      this.group.add(mesh);
      this.blasts.push({ mesh, age: 0, life: 1, radius: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, active: false });
    }
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xff7a22, 0, 100, 1.6);
      this.lights.push(l);
      this.group.add(l);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(2600 * 6), 3));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xaac0d8, transparent: true, opacity: 0.28, depthWrite: false }));
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.group.add(this.rain);
    const sg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.skid = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({ color: 0x050505, transparent: true, opacity: 0.45, depthWrite: false }), 1500);
    this.skid.count = 0;
    this.skid.frustumCulled = false;
    this.group.add(this.skid);
  }

  setQuality(q: number) { this.quality = q; }

  private spawn(sys: Particles, kind: K, x: number, y: number, z: number, o: Partial<P>) {
    sys.add({ x, y, z, vx: 0, vy: 0, vz: 0, age: 0, life: 2, s0: 1, s1: 2, r: 1, g: 1, b: 1, a: 1, kind, seed: Math.random(), gy: Math.max(groundHeight(x, z), waterLevel(x, z)), ...o });
  }

  contrail(x: number, y: number, z: number, size: number) {
    this.spawn(this.soft, K.Trail, x, y, z, { life: 26, s0: size, s1: size * 7, r: 0.95, g: 0.97, b: 1, a: 0.3, gy: -1e6 });
  }

  event(e: SimEvent) {
    const rnd = () => Math.random() - 0.5;
    const q = this.quality;
    switch (e.type) {
      case 'spark':
        for (let i = 0; i < 26 * q; i++)
          this.spawn(this.glow, K.Spark, e.x, e.y + 0.15, e.z, { vx: (e.vx ?? 0) * 0.5 + rnd() * 16, vy: Math.random() * 9, vz: (e.vz ?? 0) * 0.5 + rnd() * 16, life: 0.4 + Math.random() * 0.8, s0: 0.09, s1: 0.03, r: 1, g: 0.65, b: 0.2 });
        break;
      case 'dust':
        if (e.size < 0) {
          for (let i = 0; i < 3; i++)
            this.spawn(this.soft, K.Fuel, e.x + rnd(), e.y, e.z + rnd(), { vx: (e.vx ?? 0) + rnd() * 2, vy: -1, vz: (e.vz ?? 0) + rnd() * 2, life: 1.6, s0: 0.18, s1: 0.7, r: 0.55, g: 0.45, b: 0.25, a: 0.7 });
        } else {
          const n = Math.ceil(Math.min(4, e.size) * q);
          for (let i = 0; i < n; i++)
            this.spawn(this.soft, K.Dust, e.x + rnd() * 2, e.y + 0.3, e.z + rnd() * 2, { vx: rnd() * 5, vy: Math.random() * 3, vz: rnd() * 5, life: 2 + Math.random() * 2.5, s0: 0.6, s1: 2 + e.size * 0.9, r: e.size === 1 ? 0.75 : 0.45, g: e.size === 1 ? 0.75 : 0.37, b: e.size === 1 ? 0.77 : 0.26, a: e.size === 1 ? 0.35 : 0.55 });
          if (e.size <= 2 && this.skidPos.length < 400) this.skidPos.push([e.x, e.y, e.z]);
        }
        break;
      case 'touchdown':
        for (let i = 0; i < 8; i++) this.spawn(this.soft, K.Dust, e.x + rnd(), e.y + 0.2, e.z + rnd(), { vx: rnd() * 4, vz: rnd() * 4, life: 1.6, s0: 0.5, s1: 3, r: 0.8, g: 0.8, b: 0.82, a: 0.4 });
        break;
      case 'splash': {
        const n = Math.min(40, e.size) * q;
        for (let i = 0; i < n; i++)
          this.spawn(this.soft, K.Splash, e.x + rnd() * 3, e.y, e.z + rnd() * 3, { vx: rnd() * e.size * 0.35, vy: Math.random() * e.size * 0.35, vz: rnd() * e.size * 0.35, life: 0.8 + Math.random() * 1.6, s0: 0.4, s1: 1.8 + e.size * 0.04, r: 0.85, g: 0.9, b: 0.95, a: 0.7, gy: e.y - 0.5 });
        break;
      }
      case 'crunch':
        for (let i = 0; i < Math.min(10, e.size / 4) * q; i++)
          this.spawn(this.glow, K.Spark, e.x, e.y, e.z, { vx: rnd() * e.size * 0.6, vy: Math.random() * e.size * 0.3, vz: rnd() * e.size * 0.6, life: 0.3 + Math.random() * 0.5, s0: 0.12, s1: 0.05, r: 1, g: 0.8, b: 0.5 });
        if (e.size > 20) this.shake = Math.max(this.shake, e.size / 120);
        break;
      case 'fire': {
        const s = Math.min(5, e.size);
        for (let i = 0; i < 2 * q; i++)
          this.spawn(this.glow, K.Fire, e.x + rnd() * s, e.y + rnd() * s * 0.4, e.z + rnd() * s, { vx: (e.vx ?? 0) * 0.55, vy: (e.vy ?? 0) * 0.5 + 1, vz: (e.vz ?? 0) * 0.55, life: 0.45 + Math.random() * 0.55, s0: s * 0.55, s1: s * 0.8, a: 0.85 });
        if (Math.random() < 0.7 * q)
          this.spawn(this.soft, K.Smoke, e.x + rnd() * s, e.y + s * 0.6, e.z + rnd() * s, { vx: (e.vx ?? 0) * 0.35, vy: 2, vz: (e.vz ?? 0) * 0.35, life: 6 + Math.random() * 6, s0: s * 0.7, s1: s * 4, r: 0.045, g: 0.042, b: 0.04, a: 0.8 });
        this.lightReq.push({ x: e.x, y: e.y + 2, z: e.z, i: s * 40 });
        break;
      }
      case 'explosion':
        this.explode(e);
        break;
      case 'gearbreak':
        for (let i = 0; i < 12; i++) this.spawn(this.glow, K.Spark, e.x, e.y, e.z, { vx: (e.vx ?? 0) * 0.4 + rnd() * 8, vy: Math.random() * 5, vz: (e.vz ?? 0) * 0.4 + rnd() * 8, life: 0.7, s0: 0.15, s1: 0.05, r: 1, g: 0.7, b: 0.3 });
        break;
      case 'tree':
        for (let i = 0; i < 16 * q; i++)
          this.spawn(this.soft, K.Splash, e.x + rnd() * 3, e.y + e.size * (0.4 + Math.random() * 0.5), e.z + rnd() * 3, { vx: rnd() * 10, vy: Math.random() * 5, vz: rnd() * 10, life: 1.5 + Math.random(), s0: 0.2, s1: 0.35, r: 0.2, g: 0.32, b: 0.1, a: 1 });
        break;
    }
  }

  private explode(e: SimEvent) {
    const size = Math.max(3, e.size);
    const radius = Math.min(48, 1.6 + Math.cbrt(size) * 1.25);
    const b = this.blasts.find((x) => !x.active) ?? this.blasts.reduce((a, c) => (c.age > a.age ? c : a));
    Object.assign(b, { active: true, age: 0, life: 3.5 + radius * 0.16, radius, x: e.x, y: e.y + radius * 0.35, z: e.z, vx: e.vx ?? 0, vy: 4 + radius * 0.22, vz: e.vz ?? 0 });
    (b.mesh.material as THREE.ShaderMaterial).uniforms.seed.value = Math.random() * 40;
    const gy = groundHeight(e.x, e.z), wl = waterLevel(e.x, e.z);
    const onGround = e.y - gy < radius * 0.8 && wl <= gy;
    const rnd = () => Math.random() - 0.5;
    this.shake = Math.max(this.shake, Math.min(1.5, radius / 18));
    this.lightReq.push({ x: e.x, y: e.y + radius * 0.5, z: e.z, i: radius * 500 });
    // горящие обломки с дымными следами
    for (let i = 0; i < 40 * this.quality; i++)
      this.spawn(this.glow, K.Spark, e.x, e.y + 1, e.z, { vx: rnd() * radius * 3, vy: Math.random() * radius * 1.7, vz: rnd() * radius * 3, life: 1 + Math.random() * 3, s0: 0.35, s1: 0.1, r: 1, g: 0.5, b: 0.12 });
    for (let i = 0; i < 30 * this.quality; i++)
      this.spawn(this.soft, K.Smoke, e.x + rnd() * radius, e.y + Math.random() * radius, e.z + rnd() * radius, { vx: rnd() * radius * 0.4, vy: Math.random() * 6, vz: rnd() * radius * 0.4, age: -Math.random() * 2, life: 12 + Math.random() * 14, s0: radius * 0.3, s1: radius * 1.2, r: 0.035, g: 0.032, b: 0.03, a: 0.7 });
    if (onGround) {
      for (let i = 0; i < 70 * this.quality; i++) {
        const a = Math.random() * 6.28;
        this.spawn(this.soft, K.Dust, e.x + Math.cos(a) * radius * 0.4, gy + 0.6, e.z + Math.sin(a) * radius * 0.4, { vx: Math.cos(a) * radius * 2.2, vy: Math.random() * 3, vz: Math.sin(a) * radius * 2.2, life: 2.5 + Math.random() * 3, s0: 1, s1: radius * 0.35, r: 0.42, g: 0.35, b: 0.25, a: 0.55 });
      }
      this.shock.set(e.x, e.z, 0, Math.min(1.5, radius / 14));
      this.shockAge = 0;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff0d8, transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide }));
      this.group.add(ring);
      this.rings.push({ mesh: ring, age: 0, max: radius * 7, x: e.x, y: gy + 1, z: e.z });
      this.crater(e.x, e.z, radius * 0.75);
      for (let i = 0; i < 7; i++) {
        const a = Math.random() * 6.28, d = Math.random() * radius * 1.4;
        const x = e.x + Math.cos(a) * d, z = e.z + Math.sin(a) * d;
        this.spots.push({ x, y: groundHeight(x, z) + 0.3, z, size: 0.7 + Math.random() * Math.min(3, radius * 0.14), life: 18 + Math.random() * 45, t: 0 });
      }
      while (this.spots.length > 40) this.spots.shift();
    }
  }

  /** Гарь и воронка: накладывается на рельеф, цвет по кольцам. */
  private crater(cx: number, cz: number, r: number) {
    const R = 20, A = 48;
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    for (let i = 0; i <= R; i++)
      for (let j = 0; j <= A; j++) {
        const q = i / R, a = (j / A) * Math.PI * 2;
        const wob = 1 + Math.sin(a * 5 + cx) * 0.14 * q + Math.sin(a * 11 + cz) * 0.09 * q;
        const x = Math.cos(a) * q * r * 1.5 * wob, z = Math.sin(a) * q * r * 1.5 * wob;
        const rim = Math.exp(-(((q - 0.36) / 0.09) ** 2)) * r * 0.055;
        pos.push(x, groundHeight(cx + x, cz + z) + 0.07 + rim, z);
        const n = Math.random() * 0.06;
        const soil = q < 0.42;
        col.push(soil ? 0.035 + n * 0.5 : 0.008, soil ? 0.022 + n * 0.3 : 0.007, soil ? 0.012 : 0.006, q < 0.5 ? 0.95 : Math.max(0, (1 - q) * 1.7 - (j % 3 === 0 ? 0.3 : 0)));
      }
    for (let i = 0; i < R; i++)
      for (let j = 0; j < A; j++) {
        const a = i * (A + 1) + j, b = a + A + 1;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 1, side: THREE.DoubleSide }));
    m.receiveShadow = true;
    this.group.add(m);
    this.decals.push({ m, x: cx, z: cz });
    if (this.decals.length > 24) {
      const d = this.decals.shift()!;
      d.m.geometry.dispose();
      (d.m.material as THREE.Material).dispose();
      this.group.remove(d.m);
    }
  }

  clear() {
    this.soft.list.length = this.glow.list.length = 0;
    for (const b of this.blasts) { b.active = false; b.mesh.visible = false; }
    this.spots.length = 0;
    for (const r of this.rings) { this.group.remove(r.mesh); r.mesh.geometry.dispose(); (r.mesh.material as THREE.Material).dispose(); }
    this.rings.length = 0;
    for (const d of this.decals) { d.m.geometry.dispose(); (d.m.material as THREE.Material).dispose(); this.group.remove(d.m); }
    this.decals.length = 0;
    this.skid.count = 0;
    this.skidN = 0;
    this.skidPos.length = 0;
  }

  update(dt: number, origin: THREE.Vector3, cam: THREE.Vector3, wind: [number, number], rain: number, light: THREE.Color, fog: THREE.Color, fogDensity: number) {
    for (const sys of [this.soft, this.glow]) {
      sys.uniforms.light.value.copy(light);
      sys.uniforms.fogColor.value.copy(fog);
      sys.uniforms.fogDensity.value = fogDensity;
    }
    for (const s of this.spots) {
      s.t += dt;
      s.life -= dt;
      const k = Math.min(1, s.life / 10);
      if (s.t > 0.09 && (cam.x - s.x) ** 2 + (cam.z - s.z) ** 2 < 4e6) {
        s.t = 0;
        this.event({ type: 'fire', x: s.x, y: s.y, z: s.z, size: s.size * k });
      }
    }
    this.spots = this.spots.filter((s) => s.life > 0);
    this.soft.update(dt, origin, wind[0], wind[1], cam);
    this.glow.update(dt, origin, wind[0], wind[1], cam);

    for (const b of this.blasts) {
      if (!b.active) continue;
      b.age += dt;
      if (b.age > b.life) { b.active = false; b.mesh.visible = false; continue; }
      const d = Math.exp(-dt * 1.3);
      b.vx *= d; b.vz *= d;
      b.x += b.vx * dt; b.z += b.vz * dt;
      b.y += b.vy * dt * (0.3 + b.age / b.life);
      const r = b.radius * (0.25 + 0.75 * (1 - Math.exp(-b.age * 4.5)) + b.age * 0.09);
      b.mesh.visible = true;
      b.mesh.position.set(b.x - origin.x, b.y - origin.y, b.z - origin.z);
      b.mesh.scale.setScalar(r);
      const u = (b.mesh.material as THREE.ShaderMaterial).uniforms;
      u.age.value = b.age; u.life.value = b.life; u.radius.value = r;
      u.center.value.copy(b.mesh.position);
      u.groundY.value = groundHeight(b.x, b.z) - origin.y;
      u.fogColor.value.copy(fog); u.fogDensity.value = fogDensity;
      if (b.age < 1.5) this.lightReq.push({ x: b.x, y: b.y, z: b.z, i: b.radius * 400 * (1.5 - b.age) });
    }

    for (const r of this.rings) {
      r.age += dt;
      const s = 3 + r.age * 340 * 0.5;
      r.mesh.scale.setScalar(Math.min(s, r.max));
      r.mesh.position.set(r.x - origin.x, r.y - origin.y, r.z - origin.z);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.22 * Math.max(0, 1 - s / r.max);
      if (s >= r.max) {
        this.group.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
      }
    }
    this.rings = this.rings.filter((r) => r.mesh.parent);
    this.shockAge += dt;
    this.shock.z = this.shockAge * 90;
    if (this.shockAge > 1.5) this.shock.w = 0;
    this.shake *= Math.exp(-dt * 3);

    for (const d of this.decals) d.m.position.set(d.x - origin.x, -origin.y, d.z - origin.z);
    if (this.skidPos.length) {
      const m = new THREE.Matrix4();
      for (const [x, y, z] of this.skidPos.splice(0)) {
        m.makeScale(0.6, 1, 0.6).setPosition(x, y + 0.09, z);
        this.skid.setMatrixAt(this.skidN % 1500, m);
        this.skidN++;
      }
      this.skid.count = Math.min(1500, this.skidN);
      this.skid.instanceMatrix.needsUpdate = true;
      this.skid.userData.dirty = true;
    }
    this.skid.position.set(-origin.x, -origin.y, -origin.z);

    this.lightReq.sort((a, b) => b.i - a.i);
    this.lights.forEach((l, i) => {
      const q = this.lightReq[i];
      if (q) {
        l.position.set(q.x - origin.x, q.y - origin.y, q.z - origin.z);
        l.intensity = q.i * (0.8 + Math.random() * 0.4);
        l.distance = 40 + Math.sqrt(q.i) * 4;
      } else l.intensity *= 0.8;
    });
    this.lightReq.length = 0;

    this.rain.visible = rain > 0;
    if (rain > 0) {
      const p = this.rain.geometry.getAttribute('position') as THREE.BufferAttribute;
      const a = p.array as Float32Array;
      const t = performance.now() / 1000;
      const n = Math.floor(1300 * rain);
      (this.rain.material as THREE.LineBasicMaterial).opacity = 0.08 + Math.min(0.2, (light.r + light.g) * 0.14);
      for (let i = 0; i < n; i++) {
        const h = (i * 0.618034) % 1, k = (i * 0.754877) % 1, j = (i * 0.569840) % 1;
        const wrap = (v: number, c: number) => ((((v - c) % 60) + 60) % 60) - 30 + c;
        const x = wrap(h * 60 + wind[0] * t, cam.x) - origin.x;
        const y = wrap(k * 60 - t * 22, cam.y) - origin.y;
        const z = wrap(j * 60 + wind[1] * t, cam.z) - origin.z;
        a[i * 6] = x; a[i * 6 + 1] = y; a[i * 6 + 2] = z;
        a[i * 6 + 3] = x - wind[0] * 0.035; a[i * 6 + 4] = y + 0.75; a[i * 6 + 5] = z - wind[1] * 0.035;
      }
      this.rain.geometry.setDrawRange(0, n * 2);
      p.needsUpdate = true;
    }
  }
}

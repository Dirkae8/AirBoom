// Рендерер: логарифмическая глубина, HDR, SSAO, bloom, ACES, каскадные тени, небо и освещение.
import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createSky, type Atmosphere } from '../world/sky';
import type { Settings } from './settings';

const FAR = 200000;

const AOShader = {
  uniforms: { tScene: { value: null as THREE.Texture | null }, tDepth: { value: null as THREE.Texture | null }, res: { value: new THREE.Vector2() }, tanHalf: { value: new THREE.Vector2(1, 1) }, strength: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
  fragmentShader: /* glsl */ `
    uniform sampler2D tScene,tDepth; uniform vec2 res,tanHalf; uniform float strength; varying vec2 vUv;
    float W(vec2 uv){ return exp2(texture2D(tDepth,uv).x*${Math.log2(FAR + 1).toFixed(8)})-1.0; }
    vec3 P(vec2 uv){ float w=W(uv); return vec3((uv*2.0-1.0)*tanHalf*w,-w); }
    void main(){
      vec4 col=texture2D(tScene,vUv);
      vec3 p=P(vUv); float w=-p.z;
      if(w<250.0){
        vec2 px=1.0/res;
        vec3 dx=P(vUv+vec2(px.x,0))-p, dx2=p-P(vUv-vec2(px.x,0));
        vec3 dy=P(vUv+vec2(0,px.y))-p, dy2=p-P(vUv-vec2(0,px.y));
        vec3 n=normalize(cross(abs(dx.z)<abs(dx2.z)?dx:dx2, abs(dy.z)<abs(dy2.z)?dy:dy2));
        float rad=clamp(0.9/(w*tanHalf.y),0.003,0.09);
        float ang=fract(sin(dot(vUv*res,vec2(12.9898,78.233)))*43758.5453)*6.283;
        float occ=0.0;
        for(int i=0;i<10;i++){
          float k=(float(i)+0.5)/10.0; float a=ang+float(i)*2.399;
          vec2 o=vec2(cos(a)*res.y/res.x,sin(a))*rad*k;
          vec3 d=P(vUv+o)-p; float l=length(d);
          occ+=max(dot(n,d/(l+1e-4))-0.12,0.0)*smoothstep(1.8,0.3,l);
        }
        col.rgb*=1.0-clamp(occ/10.0*1.8*strength,0.0,0.75)*smoothstep(250.0,120.0,w);
      }
      gl_FragColor=col;
    }`,
};

export class Engine {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.15, FAR);
  sky = createSky();
  private csm: CSM | null = null;
  private sun: THREE.DirectionalLight | null = null;
  private hemi = new THREE.HemisphereLight(0xbfd8ff, 0x55503f, 0.8);
  private composer: EffectComposer | null = null;
  private sceneRT: THREE.WebGLRenderTarget | null = null;
  private ao: ShaderPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private patched = new WeakSet<THREE.Material>();
  drawCalls = 0;
  triangles = 0;

  constructor(private container: HTMLElement, public settings: Settings) {
    const q = settings.quality;
    this.renderer = new THREE.WebGLRenderer({ antialias: q === 'low', logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(q === 'low' ? 0.75 : q === 'medium' ? 1 : q === 'high' ? Math.min(devicePixelRatio, 1.25) : Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = settings.shadows !== 'off';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.add(this.sky.mesh, this.hemi);
    this.scene.fog = new THREE.FogExp2(0x99aabb, 0.00005);

    if (settings.shadows === 'high' && q !== 'low') {
      this.csm = new CSM({ maxFar: 900, cascades: 3, mode: 'practical', parent: this.scene, shadowMapSize: q === 'ultra' ? 4096 : 2048, lightDirection: new THREE.Vector3(-0.5, -1, -0.3).normalize(), camera: this.camera, lightIntensity: 3, lightMargin: 300 });
      this.csm.fade = true;
      for (const l of this.csm.lights) { l.shadow.bias = -0.00012; l.shadow.normalBias = 0.06; }
    } else {
      const sun = (this.sun = new THREE.DirectionalLight(0xffffff, 3));
      if (settings.shadows !== 'off') {
        sun.castShadow = true;
        sun.shadow.mapSize.set(1536, 1536);
        const c = sun.shadow.camera;
        c.left = c.bottom = -90; c.right = c.top = 90; c.near = 1; c.far = 1200;
        sun.shadow.bias = -0.0002;
        sun.shadow.normalBias = 0.1;
      }
      this.scene.add(sun, sun.target);
    }

    if (q !== 'low') {
      this.sceneRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q === 'medium' ? 2 : 4 });
      this.sceneRT.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
      this.composer = new EffectComposer(this.renderer);
      this.ao = new ShaderPass(AOShader, '_none');
      this.ao.uniforms.tScene.value = this.sceneRT.texture;
      this.ao.uniforms.tDepth.value = this.sceneRT.depthTexture;
      this.ao.uniforms.strength.value = q === 'medium' ? 0 : 1;
      this.composer.addPass(this.ao);
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.28, 0.5, 1.25);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  resize = () => {
    const w = this.container.clientWidth || window.innerWidth, h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
      this.sceneRT!.setSize(Math.floor(w * pr), Math.floor(h * pr));
    }
    this.csm?.updateFrustums();
  };

  setAtmosphere(a: Atmosphere) {
    this.sky.set(a);
    this.renderer.toneMappingExposure = a.exposure;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(a.fog);
    fog.density = a.fogDensity;
    this.hemi.color.copy(a.zenith).lerp(a.horizon, 0.6);
    this.hemi.groundColor.copy(a.ground);
    this.hemi.intensity = a.hemi * 0.9;
    const dir = a.sunDir.clone().negate();
    if (this.csm) {
      this.csm.lightDirection.copy(dir);
      for (const l of this.csm.lights) { l.color.copy(a.sunColor); l.intensity = a.sunPower; }
    } else if (this.sun) {
      this.sun.color.copy(a.sunColor);
      this.sun.intensity = a.sunPower;
      this.sun.userData.dir = a.sunDir.clone();
    }
    // окружение для отражений
    const envScene = new THREE.Scene();
    const sky = new THREE.Mesh(this.sky.mesh.geometry, this.sky.mesh.material);
    envScene.add(sky);
    this.sky.uniforms.camPos.value.set(0, 100, 0);
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0, 1, 5000);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = a.night ? 0.25 : 0.55;
  }

  /** Подключает новые материалы к каскадным теням. */
  private patch() {
    if (!this.csm) return;
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if (!mat.isMeshStandardMaterial || this.patched.has(mat)) continue;
        this.patched.add(mat);
        const own = mat.onBeforeCompile;
        this.csm!.setupMaterial(mat);
        const cascade = mat.onBeforeCompile;
        mat.onBeforeCompile = (s, r) => { cascade.call(mat, s, r); own.call(mat, s, r); };
        mat.needsUpdate = true;
      }
    });
  }

  render(camWorld: THREE.Vector3, focus: THREE.Vector3, time: number) {
    this.sky.mesh.position.copy(this.camera.position);
    this.sky.uniforms.camPos.value.copy(camWorld);
    this.sky.uniforms.time.value = time;
    this.camera.updateMatrixWorld();
    this.patch();
    if (this.csm) this.csm.update();
    else if (this.sun) {
      const d = (this.sun.userData.dir as THREE.Vector3) ?? new THREE.Vector3(0, 1, 0);
      this.sun.target.position.copy(focus);
      this.sun.position.copy(focus).addScaledVector(d, 500);
    }
    this.renderer.info.reset();
    if (this.composer && this.sceneRT) {
      this.renderer.setRenderTarget(this.sceneRT);
      this.renderer.render(this.scene, this.camera);
      this.drawCalls = this.renderer.info.render.calls;
      this.triangles = this.renderer.info.render.triangles;
      const t = Math.tan((this.camera.fov * Math.PI) / 360);
      this.ao!.uniforms.tanHalf.value.set(t * this.camera.aspect, t);
      this.ao!.uniforms.res.value.set(this.sceneRT.width, this.sceneRT.height);
      this.composer.render();
    } else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
      this.drawCalls = this.renderer.info.render.calls;
      this.triangles = this.renderer.info.render.triangles;
    }
  }

  dispose() {
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

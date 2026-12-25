// Полосы с разметкой и огнями, здания, дороги, мосты, заборы.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry } from '../core/math';
import { APRONS, BRIDGES, BUILDINGS, ROADS, RUNWAYS, TAXIWAYS, riverX, type Runway } from './layout';
import { groundHeight } from './terrain';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}
const texture = (c: HTMLCanvasElement) => {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
};

function concrete(g: CanvasRenderingContext2D, w: number, h: number, base: string, seed: number, cracks: number) {
  const rnd = mulberry(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < (w * h) / 60; i++) {
    g.fillStyle = `rgba(${rnd() > 0.5 ? '255,255,255' : '0,0,0'},${rnd() * 0.1})`;
    g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3);
  }
  g.strokeStyle = 'rgba(20,20,20,0.35)';
  g.lineWidth = 1;
  for (let x = 0; x < w; x += w / 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  for (let i = 0; i < cracks; i++) {
    let x = rnd() * w, y = rnd() * h;
    g.strokeStyle = `rgba(25,22,18,${0.25 + rnd() * 0.4})`;
    g.lineWidth = 0.5 + rnd();
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 22; y += (rnd() - 0.5) * 16; g.lineTo(x, y); }
    g.stroke();
  }
}

export function runwayNumber(heading: number) {
  const deg = (((90 + (heading * 180) / Math.PI) % 360) + 360) % 360;
  return Math.round(deg / 10) || 36;
}

function runwayTexture(r: Runway) {
  const W = 4096, H = 128;
  const [c, g] = canvas(W, H);
  const old = r.id === 'forest';
  concrete(g, W, H, old ? '#77756d' : '#55585b', r.length, old ? 500 : 70);
  const sx = W / r.length, sy = H / r.width;
  const rect = (u: number, v: number, lu: number, lv: number) => g.fillRect(u * sx, (v + r.width / 2) * sy, lu * sx, lv * sy);
  // следы шин в зонах касания
  const rnd = mulberry(r.width);
  for (let i = 0; i < 260; i++) {
    const end = i % 2 ? 1 : -1;
    const u = r.length / 2 + end * (r.length / 2 - 120 - rnd() * rnd() * 600);
    g.fillStyle = `rgba(8,8,8,${0.1 + rnd() * 0.3})`;
    rect(u, (rnd() < 0.5 ? -1 : 1) * (2 + rnd() * r.width * 0.12), 20 + rnd() * 90, 0.3 + rnd() * 0.5);
  }
  g.fillStyle = old ? 'rgba(225,222,205,0.7)' : '#eceee8';
  rect(0, -r.width / 2 + 1.2, r.length, 0.9);
  rect(0, r.width / 2 - 2.1, r.length, 0.9);
  for (let u = 130; u < r.length - 150; u += 50) rect(u, -0.45, 30, 0.9);
  for (const end of [0, 1]) {
    const at = (d: number, len: number) => (end ? r.length - d - len : d);
    for (let k = 0; k < 8; k++) {
      const v = (k < 4 ? -r.width / 2 + 4 + k * ((r.width / 2 - 8) / 4) : 3 + (k - 4) * ((r.width / 2 - 8) / 4));
      rect(at(8, 36), v, 36, (r.width / 2 - 8) / 8);
    }
    rect(at(330, 55), -r.width * 0.3, 55, r.width * 0.13);
    rect(at(330, 55), r.width * 0.17, 55, r.width * 0.13);
    for (const d of [170, 480, 640]) if (d < r.length / 3) { rect(at(d, 25), -r.width * 0.26, 25, r.width * 0.07); rect(at(d, 25), r.width * 0.19, 25, r.width * 0.07); }
    const num = runwayNumber(r.heading + (end ? Math.PI : 0));
    g.save();
    g.translate((end ? r.length - 90 : 90) * sx, H / 2);
    g.rotate(end ? -Math.PI / 2 : Math.PI / 2);
    g.font = 'bold 100px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.scale((r.width * 0.42 * sy) / 111, (30 * sx) / 72);
    g.fillText(String(num).padStart(2, '0'), 0, 0);
    g.restore();
  }
  return texture(c);
}

function ribbon(points: [number, number, number][], width: number) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let d = 0;
  points.forEach(([x, y, z], i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1;
    if (i) d += Math.hypot(x - points[i - 1][0], z - points[i - 1][2]);
    for (const s of [-1, 1]) {
      pos.push(x - (dz / l) * s * width * 0.5, y, z + (dx / l) * s * width * 0.5);
      uv.push(d / 12, s < 0 ? 0 : 1);
    }
    if (i) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function windows(base: string, cols: number, rows: number) {
  const [c, g] = canvas(256, 128);
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 128);
  const rnd = mulberry(cols * rows);
  const lit: [number, number, number, number][] = [];
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++) {
      const r: [number, number, number, number] = [(i + 0.2) * (256 / cols), (j + 0.25) * (128 / rows), (0.6 * 256) / cols, (0.5 * 128) / rows];
      g.fillStyle = '#1d2c3c';
      g.fillRect(...r);
      if (rnd() > 0.55) lit.push(r);
    }
  const [e, eg] = canvas(256, 128);
  eg.fillStyle = '#000';
  eg.fillRect(0, 0, 256, 128);
  eg.fillStyle = '#ffd58a';
  for (const r of lit) eg.fillRect(...r);
  return { map: texture(c), emissiveMap: texture(e) };
}

export function createStructures() {
  const group = new THREE.Group();
  const chunks: THREE.Object3D[] = [];
  /** объект с вершинами относительно опорной точки (для плавающего начала координат) */
  const anchored = (obj: THREE.Object3D, x: number, z: number, range = 30000) => {
    obj.userData = { world: [x, 0, z], range };
    group.add(obj);
    chunks.push(obj);
    return obj;
  };
  const nightMats: THREE.MeshStandardMaterial[] = [];

  const lightGeo = (list: number[], colors: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return g;
  };
  const lightMat = new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true, transparent: true });

  // ---- полосы ----
  for (const r of RUNWAYS) {
    const geo = new THREE.PlaneGeometry(r.length, r.width, Math.ceil(r.length / 40), 4);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: runwayTexture(r), roughness: 0.85 }));
    mesh.rotation.y = -r.heading;
    mesh.receiveShadow = true;
    const g = new THREE.Group();
    mesh.position.y = r.elev + 0.04;
    g.add(mesh);
    const pos: number[] = [], col: number[] = [];
    const c = Math.cos(r.heading), s = Math.sin(r.heading);
    const lamp = (u: number, v: number, rgb: number[]) => { pos.push(c * u - s * v, r.elev + 0.5, s * u + c * v); col.push(...rgb); };
    for (let u = -r.length / 2; u <= r.length / 2; u += 60) for (const v of [-1, 1]) lamp(u, v * (r.width / 2 + 1.5), [2.5, 2.3, 1.7]);
    for (let v = -r.width / 2; v <= r.width / 2; v += 4) { lamp(-r.length / 2 - 2, v, [0.3, 3, 0.5]); lamp(r.length / 2 + 2, v, [3, 0.3, 0.2]); }
    for (let d = 30; d <= 420; d += 30) { lamp(-r.length / 2 - d, 0, [3, 3, 3]); if (d === 300) for (let v = -15; v <= 15; v += 5) lamp(-r.length / 2 - d, v, [3, 3, 3]); }
    g.add(new THREE.Points(lightGeo(pos, col), lightMat));
    anchored(g, r.x, r.z, 60000);
  }

  // ---- рулёжки и перроны ----
  {
    const [c, g] = canvas(512, 512);
    concrete(g, 512, 512, '#62646a', 9, 40);
    const map = texture(c);
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.9 });
    const yellow = new THREE.MeshStandardMaterial({ color: '#e0b422', roughness: 0.7 });
    const plate = (x0: number, x1: number, z0: number, z1: number, y: number, m: THREE.Material) => {
      const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0, Math.ceil((x1 - x0) / 50), Math.ceil((z1 - z0) / 50));
      const uv = geo.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * (x1 - x0)) / 60, (uv.getY(i) * (z1 - z0)) / 60);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.y = y;
      mesh.receiveShadow = true;
      anchored(mesh, (x0 + x1) / 2, (z0 + z1) / 2, 20000);
    };
    for (const t of TAXIWAYS) {
      const y = groundHeight((t.x0 + t.x1) / 2, (t.z0 + t.z1) / 2) + 0.05;
      plate(t.x0, t.x1, t.z0, t.z1, y, mat);
      if (t.x1 - t.x0 > t.z1 - t.z0) plate(t.x0, t.x1, (t.z0 + t.z1) / 2 - 0.2, (t.z0 + t.z1) / 2 + 0.2, y + 0.02, yellow);
      else plate((t.x0 + t.x1) / 2 - 0.2, (t.x0 + t.x1) / 2 + 0.2, t.z0, t.z1, y + 0.02, yellow);
    }
    for (const a of APRONS) {
      const y = groundHeight((a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2) + 0.035;
      plate(a.x0, a.x1, a.z0, a.z1, y, mat);
      if (a.x1 - a.x0 > 1000) for (let x = a.x0 + 80; x < a.x1; x += 80) plate(x - 0.15, x + 0.15, a.z0 + 30, a.z0 + 130, y + 0.02, yellow);
    }
  }

  // ---- здания ----
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
  const glass = windows('#aeb6bd', 20, 3);
  const house = windows('#c9bba4', 6, 2);
  const tw = std({ ...glass, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.35, metalness: 0.3 });
  const hw = std({ ...house, emissive: '#ffffff', emissiveIntensity: 0, roughness: 0.85 });
  nightMats.push(tw, hw);
  const roofRed = std({ color: '#7b3a2c', roughness: 0.8 });
  const metalRoof = std({ color: '#8b959e', roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide });
  const wall = std({ color: '#b9bec4', roughness: 0.8 });
  const doorMat = std({ color: '#3c4650', roughness: 0.6, metalness: 0.4 });
  for (const b of BUILDINGS) {
    const g = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    const base = groundHeight(b.x, b.z);
    if (b.kind === 'hangar') {
      add(new THREE.BoxGeometry(b.w, b.h * 0.55, b.d), wall, 0, base + b.h * 0.275, 0);
      const arch = new THREE.CylinderGeometry(b.w / 2, b.w / 2, b.d, 24, 1, false, -Math.PI / 2, Math.PI);
      arch.rotateX(-Math.PI / 2);
      arch.scale(1, (b.h * 0.45) / (b.w / 2), 1);
      add(arch, metalRoof, 0, base + b.h * 0.55, 0);
      add(new THREE.BoxGeometry(b.w * 0.78, b.h * 0.5, 0.6), doorMat, 0, base + b.h * 0.25, -b.d / 2 - 0.35);
    } else if (b.kind === 'tower') {
      add(new THREE.CylinderGeometry(3.6, 5.5, b.h - 9, 12), wall, 0, base + (b.h - 9) / 2, 0);
      add(new THREE.CylinderGeometry(7.5, 5, 5, 8), std({ color: '#2c5b75', metalness: 0.9, roughness: 0.08 }), 0, base + b.h - 6.5, 0);
      add(new THREE.CylinderGeometry(8, 8, 1.2, 8), metalRoof, 0, base + b.h - 3.4, 0);
      add(new THREE.CylinderGeometry(0.15, 0.15, 7, 5), doorMat, 0, base + b.h, 0);
      add(new THREE.SphereGeometry(0.7, 8, 6), std({ color: '#f22', emissive: '#f22', emissiveIntensity: 3 }), 0, base + b.h + 3.5, 0);
    } else {
      const m = b.kind === 'house' ? hw : tw;
      add(new THREE.BoxGeometry(b.w, b.h, b.d), [wall, wall, wall, wall, m, m].map((x, i) => (i < 2 ? (b.kind === 'house' ? hw : wall) : i < 4 ? metalRoof : x)) as never, 0, base + b.h / 2, 0);
      if (b.kind === 'house') {
        const roof = new THREE.ConeGeometry(0.72, 1, 4);
        roof.rotateY(Math.PI / 4);
        roof.scale(b.w * 1.05, b.h * 0.55, b.d * 1.05);
        add(roof, roofRed, 0, base + b.h + b.h * 0.27, 0);
      } else if (b.kind === 'terminal') {
        add(new THREE.BoxGeometry(b.w + 8, 1.5, b.d + 8), metalRoof, 0, base + b.h + 0.75, 0);
        for (let i = -2; i <= 2; i++) add(new THREE.BoxGeometry(4, 4, 32), wall, i * 55, base + 4, -b.d / 2 - 16);
      }
    }
    anchored(g, b.x, b.z, 14000);
  }

  // ---- дороги ----
  {
    const [c, g] = canvas(128, 128);
    concrete(g, 128, 128, '#46474a', 4, 4);
    g.fillStyle = '#d8d8cc';
    g.fillRect(0, 62, 70, 4);
    g.fillRect(0, 6, 128, 3);
    g.fillRect(0, 119, 128, 3);
    const map = texture(c);
    map.wrapS = THREE.RepeatWrapping;
    const mat = std({ map, roughness: 0.95, side: THREE.DoubleSide });
    const height = (x: number, z: number) => {
      let y = groundHeight(x, z) + 0.12;
      for (const b of BRIDGES) {
        const d = Math.hypot(x - b.x, z - b.z);
        if (d < b.len / 2 + 120) y = d < b.len / 2 ? Math.max(y, b.deck + 0.05) : Math.max(y, b.deck * (1 - (d - b.len / 2) / 120) + y * ((d - b.len / 2) / 120));
      }
      return y;
    };
    for (const road of ROADS)
      for (let i = 0; i < road.length - 1; i++) {
        const [ax, az] = road[i], [bx, bz] = road[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        const pieces = Math.ceil(len / 800);
        for (let p = 0; p < pieces; p++) {
          const pts: [number, number, number][] = [];
          const cx = ax + ((bx - ax) * (p + 0.5)) / pieces, cz = az + ((bz - az) * (p + 0.5)) / pieces;
          const steps = Math.ceil(len / pieces / 10);
          for (let s = 0; s <= steps; s++) {
            const t = (p + s / steps) / pieces;
            const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
            pts.push([x - cx, height(x, z), z - cz]);
          }
          const mesh = new THREE.Mesh(ribbon(pts, 9), mat);
          mesh.receiveShadow = true;
          anchored(mesh, cx, cz, 7000);
        }
      }
  }

  // ---- мосты ----
  for (const b of BRIDGES) {
    const g = new THREE.Group();
    const conc = std({ color: '#9a9890', roughness: 0.9 });
    const add = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material = conc) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
    };
    add(b.len, 0.9, b.width, 0, b.deck - 0.5, 0);
    for (const s of [-1, 1]) {
      add(b.len, 1.1, 0.3, 0, b.deck + 0.5, (s * b.width) / 2);
      for (let x = -b.len / 2; x <= b.len / 2; x += 20) add(0.5, 9, 0.5, x, b.deck + 4.5, s * (b.width / 2 + 0.3), std({ color: '#a3372a', metalness: 0.5, roughness: 0.5 }));
      add(b.len, 0.6, 0.6, 0, b.deck + 9, s * (b.width / 2 + 0.3), std({ color: '#a3372a', metalness: 0.5, roughness: 0.5 }));
    }
    for (let x = -b.len / 2 + 30; x < b.len / 2; x += 60) add(5, 18, b.width * 0.75, x, b.deck - 9.8, 0);
    g.rotation.y = -b.ang;
    anchored(g, b.x, b.z, 12000);
  }

  // ---- забор аэропорта ----
  {
    const pts: [number, number][] = [[6700, -1250], [11300, -1250], [11300, -350], [8800, -350], [8800, -300], [6700, -350], [6700, -1250]];
    const posts: THREE.Matrix4[] = [];
    const rails: THREE.BufferGeometry[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az), n = Math.ceil(len / 5);
      let prev: THREE.Vector3 | null = null;
      for (let s = 0; s <= n; s++) {
        const x = ax + ((bx - ax) * s) / n, z = az + ((bz - az) * s) / n;
        const p = new THREE.Vector3(x - 9000, groundHeight(x, z), z + 800);
        // проезды для дорог
        if (Math.abs(x - 8600) < 12 || Math.abs(x - 9600) < 12) { prev = null; continue; }
        posts.push(new THREE.Matrix4().makeTranslation(p.x, p.y + 1, p.z));
        if (prev)
          for (const h of [0.9, 1.7]) {
            const d = p.clone().sub(prev);
            const r = new THREE.BoxGeometry(d.length(), 0.05, 0.05);
            r.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), d.normalize()));
            r.translate((p.x + prev.x) / 2, (p.y + prev.y) / 2 + h, (p.z + prev.z) / 2);
            rails.push(r);
          }
        prev = p;
      }
    }
    const fm = std({ color: '#8d9296', metalness: 0.6, roughness: 0.5 });
    const g = new THREE.Group();
    const im = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 2.1, 0.12), fm, posts.length);
    posts.forEach((m, i) => im.setMatrixAt(i, m));
    im.computeBoundingSphere();
    g.add(im, new THREE.Mesh(mergeGeometries(rails)!, fm));
    anchored(g, 9000, -800, 6000);
  }

  return {
    group,
    update(cam: THREE.Vector3, origin: THREE.Vector3, night: number) {
      for (const o of chunks) {
        const p = o.userData.world;
        o.position.x = p[0] - origin.x;
        o.position.z = p[2] - origin.z;
        o.visible = Math.hypot(cam.x - p[0], cam.z - p[2]) < o.userData.range;
        if (o.userData.baseY === undefined) o.userData.baseY = o.position.y;
        o.position.y = o.userData.baseY - origin.y;
      }
      for (const m of nightMats) m.emissiveIntensity = night * 1.4;
      lightMat.opacity = 0.55 + night * 0.45;
      lightMat.size = 2 + night * 2;
    },
    /** число полос — для проверки */
    runways: RUNWAYS.length,
    riverAt: riverX,
  };
}

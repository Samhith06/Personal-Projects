/**
 * Christmas raffle background, built the same way as the home page's chip scene
 * (chip-scene.ts): objects fall and tumble through three depth layers, the far
 * and near layers are blurred for depth of field, and one composite pass lays
 * them over the site's green-black ground. Everything loops every LOOP seconds.
 *
 * Objects: glossy baubles (red, gold, STZY green, frosted white), wrapped gifts
 * with gold ribbon, and candy canes. Snow falls in every layer: small and soft
 * far away, crisp in the middle, big out-of-focus flakes up front. All textures
 * are drawn to canvas at runtime, so there are no image files to load.
 */
import * as THREE from 'three';

const LOOP = 40; // seconds; every motion completes whole cycles in this span

/** Site ground (matches --color-bg #0d1310), with a little warmth at the top for the festive page. */
const GROUND = { top: '#1a2219', bot: '#0d1310', haze: 0.36 };

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export type ChristmasOptions = {
  speed?: number;
  density?: number;
  depthOfField?: boolean;
  scrim?: number;
  maxPixelRatio?: number;
};

export type ChristmasScene = {
  start: () => void;
  stop: () => void;
  /** Draw one frame at time `t` seconds (used for reduced motion). */
  renderStill: (t?: number) => void;
  dispose: () => void;
};

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ textures */

/** A bauble's decoration band: a glitter stripe and dots, wrapped round the equator. */
function baubleCanvas(base: string, trim: string) {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const rand = rng(base.length * 97 + trim.length);
  // Glitter band.
  const band = (y: number, hh: number) => {
    g.fillStyle = trim;
    g.globalAlpha = 0.9;
    g.fillRect(0, y, w, hh);
    g.globalAlpha = 1;
    for (let i = 0; i < 900; i++) {
      g.fillStyle = rand() < 0.5 ? '#fff6d8' : trim;
      g.globalAlpha = 0.35 + rand() * 0.65;
      g.fillRect(rand() * w, y + rand() * hh, 2, 2);
    }
    g.globalAlpha = 1;
  };
  band(h * 0.44, h * 0.12);
  band(h * 0.3, h * 0.025);
  band(h * 0.655, h * 0.025);
  // Dots above and below the band.
  g.fillStyle = trim;
  for (let i = 0; i < 12; i++) {
    for (const y of [h * 0.22, h * 0.78]) {
      g.beginPath();
      g.arc(((i + (y > h / 2 ? 0.5 : 0)) / 12) * w, y, h * 0.03, 0, Math.PI * 2);
      g.fill();
    }
  }
  return c;
}

/** Wrapping paper: a base colour with a soft repeating pattern. */
function paperCanvas(base: string, pattern: string, kind: 'dots' | 'stripes' | 'stars') {
  const s = 512;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, s, s);
  g.fillStyle = pattern;
  g.strokeStyle = pattern;
  if (kind === 'stripes') {
    g.lineWidth = s * 0.05;
    for (let i = -s; i < s * 2; i += s * 0.16) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + s, s);
      g.stroke();
    }
  } else if (kind === 'dots') {
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        g.beginPath();
        g.arc(((x + (y % 2) * 0.5) / 6) * s, ((y + 0.5) / 6) * s, s * 0.028, 0, Math.PI * 2);
        g.fill();
      }
    }
  } else {
    const star = (cx: number, cy: number, r: number) => {
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const rr = i % 2 ? r * 0.45 : r;
        g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      }
      g.closePath();
      g.fill();
    };
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) star(((x + (y % 2) * 0.5) / 4) * s, ((y + 0.5) / 4) * s, s * 0.05);
  }
  return c;
}

/** Candy cane: diagonal red and white stripes that wrap along the tube. */
function caneCanvas() {
  const w = 512;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f7f3ee';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#c8202f';
  const step = w / 8;
  for (let x = -h; x < w + h; x += step) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + step * 0.45, 0);
    g.lineTo(x + step * 0.45 + h, h);
    g.lineTo(x + h, h);
    g.closePath();
    g.fill();
  }
  return c;
}

/** A soft round snowflake sprite (bright core, feathered edge). */
function flakeCanvas() {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, s, s);
  return c;
}

/* --------------------------------------------------------------------- scene */

type Faller = {
  g: THREE.Object3D;
  z: number;
  nx: number;
  scale: number;
  phase: number;
  cyc: number;
  bx: number;
  by: number;
  bz: number;
  kx: number;
  ky: number;
  wx: number;
  wz: number;
  px: number;
  pz: number;
  drift: number;
  dw: number;
  dp: number;
};

type Snow = {
  points: THREE.Points;
  z: [number, number];
  base: Float32Array;
  phase: Float32Array;
  sway: Float32Array;
  cyc: Float32Array;
};

export async function createChristmasScene(host: HTMLElement, options: ChristmasOptions = {}): Promise<ChristmasScene> {
  const o = { speed: 1, density: 1, depthOfField: true, scrim: 0.28, maxPixelRatio: 1.75, ...options };

  const r = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, o.maxPixelRatio));
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  r.shadowMap.autoUpdate = false;
  r.setClearColor(0x000000, 0);
  r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  r.domElement.setAttribute('aria-hidden', 'true');
  host.appendChild(r.domElement);

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(35, 1, 0.5, 120);
  cam.position.set(0, 0, 20);

  // Studio environment for the glossy reflections, with warm (fairy-light) and green fills.
  const env = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0x0c0b0b, side: THREE.BackSide }));
  room.scale.setScalar(30);
  env.add(room);
  const panel = (w: number, h: number, k: number, pos: [number, number, number], col?: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(col ?? 0xffffff).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  panel(10, 3, 7, [-5, 9, 6]);
  panel(2.5, 10, 3.5, [10, 1, 3]);
  panel(12, 1.5, 1.6, [0, -8, 7]);
  panel(5, 5, 2.2, [-2, 4, -10], 0xffd9a0);
  panel(3, 3, 1.4, [-10, -2, 2], 0x7fdea4);
  const pm = new THREE.PMREMGenerator(r);
  scene.environment = pm.fromScene(env, 0.035).texture;
  pm.dispose();

  const all = <T extends THREE.Object3D>(l: T) => {
    l.layers.enableAll();
    return l;
  };
  scene.add(all(new THREE.HemisphereLight(0xfff4ec, 0x0d1310, 0.4)));
  const key = all(new THREE.DirectionalLight(0xfff3e6, 2.3));
  key.position.set(-7, 11, 12);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -14, right: 14, top: 12, bottom: -12, near: 1, far: 60 });
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const rim = all(new THREE.DirectionalLight(0xffe2b8, 1.5));
  rim.position.set(9, 6, -10);
  scene.add(rim);
  const fill = all(new THREE.DirectionalLight(0x7fdea4, 0.45));
  fill.position.set(-10, -6, 6);
  scene.add(fill);

  /* Materials and geometry, shared by every object. */
  const maxAniso = r.capabilities.getMaxAnisotropy();
  const textures: THREE.Texture[] = [];
  const tex = (cv: HTMLCanvasElement, repeat?: [number, number]) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, maxAniso);
    if (repeat) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(...repeat);
    }
    textures.push(t);
    return t;
  };

  const baubleMats = [
    new THREE.MeshPhysicalMaterial({ map: tex(baubleCanvas('#b3121f', '#f2c14e')), metalness: 0.55, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 }),
    new THREE.MeshPhysicalMaterial({ map: tex(baubleCanvas('#d4a23c', '#fff3cf')), metalness: 0.9, roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.1, envMapIntensity: 1.3 }),
    new THREE.MeshPhysicalMaterial({ map: tex(baubleCanvas('#0f5e40', '#f3f2f2')), metalness: 0.45, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 1.1 }),
    new THREE.MeshPhysicalMaterial({ map: tex(baubleCanvas('#eceae6', '#c8202f')), metalness: 0.1, roughness: 0.45, sheen: 1, sheenColor: new THREE.Color('#ffffff'), clearcoat: 0.6, envMapIntensity: 0.9 }),
  ];
  const capMat = new THREE.MeshPhysicalMaterial({ color: '#cfa448', metalness: 1, roughness: 0.3, envMapIntensity: 1.2 });
  const ribbonMat = new THREE.MeshPhysicalMaterial({ color: '#e2b347', metalness: 0.75, roughness: 0.28, clearcoat: 0.6, envMapIntensity: 1.1 });
  const giftMats = [
    new THREE.MeshPhysicalMaterial({ map: tex(paperCanvas('#a8141f', '#e9c46a', 'dots')), roughness: 0.55, clearcoat: 0.3, envMapIntensity: 0.7 }),
    new THREE.MeshPhysicalMaterial({ map: tex(paperCanvas('#0f5e40', '#f3f2f2', 'stripes')), roughness: 0.55, clearcoat: 0.3, envMapIntensity: 0.7 }),
    new THREE.MeshPhysicalMaterial({ map: tex(paperCanvas('#f1ede6', '#c8202f', 'stars')), roughness: 0.6, clearcoat: 0.25, envMapIntensity: 0.7 }),
  ];
  const caneMat = new THREE.MeshPhysicalMaterial({ map: tex(caneCanvas(), [6, 1]), roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.9 });

  // Straight shaft, then a hook bending over the top.
  const canePoints = [
    ...Array.from({ length: 6 }, (_, i) => new THREE.Vector3(0, -1.1 + (i / 5) * 1.7, 0)),
    ...Array.from({ length: 9 }, (_, i) => {
      const a = ((i + 1) / 9) * Math.PI;
      return new THREE.Vector3(-0.38 + Math.cos(a) * 0.38, 0.6 + Math.sin(a) * 0.38, 0);
    }),
  ];
  const caneCurve = new THREE.CatmullRomCurve3(canePoints);

  const geo = {
    sphere: new THREE.SphereGeometry(0.82, 48, 32),
    cap: new THREE.CylinderGeometry(0.16, 0.18, 0.2, 24).translate(0, 0.86, 0),
    loop: new THREE.TorusGeometry(0.1, 0.025, 10, 24).translate(0, 1.04, 0),
    box: new THREE.BoxGeometry(1.25, 1.05, 1.25),
    ribbonA: new THREE.BoxGeometry(1.27, 1.07, 0.2),
    ribbonB: new THREE.BoxGeometry(0.2, 1.07, 1.27),
    bow: new THREE.TorusGeometry(0.2, 0.06, 10, 28),
    cane: new THREE.TubeGeometry(caneCurve, 80, 0.12, 16, false),
    caneEnd: new THREE.SphereGeometry(0.12, 16, 12),
  };

  function makeBauble(i: number) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo.sphere, baubleMats[i % baubleMats.length]));
    g.add(new THREE.Mesh(geo.cap, capMat));
    g.add(new THREE.Mesh(geo.loop, capMat));
    return g;
  }
  function makeGift(i: number) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo.box, giftMats[i % giftMats.length]));
    g.add(new THREE.Mesh(geo.ribbonA, ribbonMat));
    g.add(new THREE.Mesh(geo.ribbonB, ribbonMat));
    for (const s of [-1, 1]) {
      const bow = new THREE.Mesh(geo.bow, ribbonMat);
      bow.position.set(s * 0.17, 0.62, 0);
      bow.rotation.set(0, 0, s * 0.5);
      bow.scale.set(1, 0.7, 1);
      g.add(bow);
    }
    g.scale.setScalar(0.9);
    return g;
  }
  function makeCane() {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo.cane, caneMat));
    const a = new THREE.Mesh(geo.caneEnd, caneMat);
    a.position.copy(caneCurve.getPoint(0));
    const b = new THREE.Mesh(geo.caneEnd, caneMat);
    b.position.copy(caneCurve.getPoint(1));
    g.add(a, b);
    return g;
  }

  /* Snow: one points cloud per layer. */
  const flakeTex = tex(flakeCanvas());
  const snowMats: THREE.PointsMaterial[] = [];

  /* Post: layer targets, blur, composite (same pipeline as the chip scene). */
  const fullFloat = r.extensions.has('EXT_color_buffer_float');
  const halfFloat = fullFloat || r.extensions.has('EXT_color_buffer_half_float');
  const HF = halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const rt = {
    far: new THREE.WebGLRenderTarget(1, 1, { type: HF }),
    farB: new THREE.WebGLRenderTarget(1, 1, { type: HF }),
    mid: new THREE.WebGLRenderTarget(1, 1, { type: HF, samples: halfFloat && !fullFloat ? 0 : 4 }),
    near: new THREE.WebGLRenderTarget(1, 1, { type: HF }),
    nearB: new THREE.WebGLRenderTarget(1, 1, { type: HF }),
  };
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tex: { value: null }, dir: { value: new THREE.Vector2() } },
    vertexShader: VS,
    depthTest: false,
    depthWrite: false,
    fragmentShader: `uniform sampler2D tex; uniform vec2 dir; varying vec2 vUv;
      void main(){
        vec4 s = texture2D(tex, vUv) * 0.19648;
        s += (texture2D(tex, vUv + dir * 1.41176) + texture2D(tex, vUv - dir * 1.41176)) * 0.29691;
        s += (texture2D(tex, vUv + dir * 3.29412) + texture2D(tex, vUv - dir * 3.29412)) * 0.09447;
        s += (texture2D(tex, vUv + dir * 5.17647) + texture2D(tex, vUv - dir * 5.17647)) * 0.01038;
        gl_FragColor = s;
      }`,
  });
  const compMat = new THREE.ShaderMaterial({
    uniforms: {
      tFar: { value: rt.far.texture },
      tMid: { value: rt.mid.texture },
      tNear: { value: rt.near.texture },
      bgTop: { value: new THREE.Color(GROUND.top) },
      bgBot: { value: new THREE.Color(GROUND.bot) },
      glow: { value: new THREE.Color('#5a1a1c') },
      haze: { value: GROUND.haze },
      scrim: { value: o.scrim },
      aspect: { value: 1 },
      seed: { value: 0 },
    },
    vertexShader: VS,
    depthTest: false,
    depthWrite: false,
    fragmentShader: `uniform sampler2D tFar, tMid, tNear; uniform vec3 bgTop, bgBot, glow; uniform float haze, scrim, aspect, seed; varying vec2 vUv;
      vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0., 1.); }
      vec4 tm(vec4 s){ if (s.a < 1e-4) return vec4(0.); return vec4(aces(s.rgb / s.a * 1.05) * s.a, s.a); }
      vec3 srgb(vec3 c){ c = max(c, 0.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - 0.055, step(0.0031308, c)); }
      vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
      void main(){
        vec2 q = (vUv - 0.5) * vec2(aspect, 1.);
        vec3 bg = mix(bgBot, bgTop, smoothstep(0., 1., vUv.y));
        // A faint warm glow, top right, like light from a window on a winter night.
        bg += lin(glow) * 0.55 * (1. - smoothstep(0., 0.85, length(q - vec2(0.42 * aspect, 0.38))));
        bg *= 1.0 - 0.28 * smoothstep(0.35, 1.25, length(q));
        vec4 f = tm(texture2D(tFar, vUv)), m = tm(texture2D(tMid, vUv)), n = tm(texture2D(tNear, vUv));
        f.rgb = mix(f.rgb, bg * f.a, haze);
        n.rgb = mix(n.rgb, bg * n.a, haze * 0.2);
        vec3 c = bg;
        c = f.rgb + c * (1. - f.a);
        c = m.rgb + c * (1. - m.a);
        c = n.rgb + c * (1. - n.a);
        c = mix(c, bg, scrim * (0.75 + 0.25 * (1. - smoothstep(0., 0.9, length(q)))));
        vec3 o = srgb(c) + (hash(gl_FragCoord.xy) - 0.5) / 255.;
        gl_FragColor = vec4(o, 1.);
      }`,
  });
  const qScene = new THREE.Scene();
  const qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurMat);
  quad.frustumCulled = false;
  qScene.add(quad);

  let fallers: Faller[] = [];
  let snow: Snow[] = [];
  let countKey = 0;
  let t = 0;

  function clear() {
    fallers.forEach((f) => scene.remove(f.g));
    snow.forEach((s) => {
      scene.remove(s.points);
      s.points.geometry.dispose();
    });
    snowMats.forEach((m) => m.dispose());
    snowMats.length = 0;
  }

  function build() {
    clear();
    const af = (countKey || 20) / 20;
    const d = Math.max(0.3, o.density);
    const rand = rng(12);
    const layers = [
      { id: 1, n: Math.round(16 * af * d), z: [-36, -12] as [number, number], s: [1.0, 1.4], cyc: [1, 2], flakes: Math.round(420 * af * d), size: 0.2 },
      { id: 2, n: Math.round(9 * af * d), z: [-6, 3] as [number, number], s: [1.1, 1.5], cyc: [1, 2], flakes: Math.round(170 * af * d), size: 0.14 },
      { id: 3, n: 1, z: [6.5, 9] as [number, number], s: [0.95, 1.1], cyc: [2, 3], flakes: Math.round(9 * af * d), size: 0.22 },
    ];
    fallers = [];
    snow = [];
    let idx = 0;
    for (const L of layers) {
      const xs = Array.from({ length: L.n }, (_, i) => ((i + 0.15 + rand() * 0.7) / L.n) * 2.3 - 1.15).sort(() => rand() - 0.5);
      for (let i = 0; i < L.n; i++) {
        // Mostly baubles, a gift every third, a candy cane every fifth.
        const kind = idx % 5 === 4 ? 'cane' : idx % 3 === 2 ? 'gift' : 'bauble';
        const g = kind === 'cane' ? makeCane() : kind === 'gift' ? makeGift(idx) : makeBauble(idx);
        idx++;
        g.traverse((m) => {
          m.layers.set(L.id);
          if (L.id === 2 && m instanceof THREE.Mesh) {
            m.castShadow = true;
            m.receiveShadow = true;
          }
        });
        const ri = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
        const rf = (a: number, b: number) => a + rand() * (b - a);
        const sgn = () => (rand() < 0.5 ? -1 : 1);
        const f: Faller = {
          g,
          z: rf(L.z[0], L.z[1]),
          nx: xs[i],
          scale: rf(L.s[0], L.s[1]) * g.scale.x,
          phase: (i + rand() * 0.8) / L.n,
          cyc: ri(L.cyc[0], L.cyc[1]),
          // Baubles hang mostly upright and sway; gifts and canes tumble more.
          bx: kind === 'bauble' ? rf(-0.3, 0.3) : rf(-1.2, 1.2),
          by: rand() * Math.PI * 2,
          bz: kind === 'bauble' ? rf(-0.3, 0.3) : rf(-0.6, 0.6),
          kx: kind === 'bauble' ? 0 : rand() < 0.45 ? sgn() : 0,
          ky: sgn() * ri(1, 2),
          wx: ri(1, 3),
          wz: ri(1, 2),
          px: rand() * 6.28,
          pz: rand() * 6.28,
          drift: rf(0.2, 0.6),
          dw: ri(1, 2),
          dp: rand() * 6.28,
        };
        g.scale.setScalar(f.scale);
        scene.add(g);
        fallers.push(f);
      }

      // Snow for this layer.
      const n = Math.max(0, L.flakes);
      const geom = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3);
      const base = new Float32Array(n * 3);
      const phase = new Float32Array(n);
      const sway = new Float32Array(n);
      const cyc = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        base[i * 3] = rand() * 2.4 - 1.2; // normalised x
        base[i * 3 + 1] = rand(); // unused
        base[i * 3 + 2] = L.z[0] + rand() * (L.z[1] - L.z[0]);
        phase[i] = rand();
        sway[i] = rand() * 6.28;
        cyc[i] = 2 + Math.floor(rand() * 3); // falls 2–4 times per loop
      }
      geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        map: flakeTex,
        size: L.size * (L.id === 3 ? 1 : 1.6),
        sizeAttenuation: true,
        transparent: true,
        depthWrite: false,
        opacity: L.id === 1 ? 0.8 : L.id === 2 ? 0.95 : 0.7,
        color: 0xffffff,
      });
      snowMats.push(mat);
      const points = new THREE.Points(geom, mat);
      points.frustumCulled = false;
      points.layers.set(L.id);
      scene.add(points);
      snow.push({ points, z: L.z, base, phase, sway, cyc });
    }
  }

  function update(time: number) {
    const tanH = Math.tan((cam.fov * Math.PI) / 180 / 2);
    const tau = (time / LOOP) * Math.PI * 2;
    for (const f of fallers) {
      const hh = (cam.position.z - f.z) * tanH;
      const hw = hh * cam.aspect;
      const margin = 1.6 * f.scale;
      const p = (f.phase + (f.cyc * time) / LOOP) % 1;
      f.g.position.set(f.nx * hw + f.drift * Math.sin(tau * f.dw + f.dp), hh + margin - p * 2 * (hh + margin), f.z);
      f.g.rotation.set(f.bx + f.kx * tau + 0.35 * Math.sin(tau * f.wx + f.px), f.by + f.ky * tau, f.bz + 0.3 * Math.sin(tau * f.wz + f.pz));
    }
    for (const s of snow) {
      const attr = s.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const n = s.phase.length;
      for (let i = 0; i < n; i++) {
        const z = s.base[i * 3 + 2];
        const hh = (cam.position.z - z) * tanH;
        const hw = hh * cam.aspect;
        const p = (s.phase[i] + (s.cyc[i] * time) / LOOP) % 1;
        arr[i * 3] = s.base[i * 3] * hw + 0.35 * Math.sin(tau * 3 + s.sway[i]) + 0.15 * Math.sin(tau * 7 + s.sway[i] * 2);
        arr[i * 3 + 1] = hh + 0.5 - p * 2 * (hh + 0.5);
        arr[i * 3 + 2] = z;
      }
      attr.needsUpdate = true;
    }
    compMat.uniforms.seed.value = (time * 7.31) % 100;
  }

  function blur(a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget, radius: number, iters: number) {
    const u = blurMat.uniforms;
    quad.material = blurMat;
    for (let i = 0; i < iters; i++) {
      const k = radius * (1 + i * 0.75);
      u.tex.value = a.texture;
      (u.dir.value as THREE.Vector2).set(k / a.width, 0);
      r.setRenderTarget(b);
      r.render(qScene, qCam);
      u.tex.value = b.texture;
      (u.dir.value as THREE.Vector2).set(0, k / a.height);
      r.setRenderTarget(a);
      r.render(qScene, qCam);
    }
  }

  function draw() {
    r.setClearColor(0x000000, 0);
    if (o.depthOfField) {
      cam.layers.set(1);
      r.setRenderTarget(rt.far);
      r.clear();
      r.render(scene, cam);
      blur(rt.far, rt.farB, 1.1, 2);
      cam.layers.set(2);
      r.shadowMap.needsUpdate = true;
      r.setRenderTarget(rt.mid);
      r.clear();
      r.render(scene, cam);
      cam.layers.set(3);
      r.setRenderTarget(rt.near);
      r.clear();
      r.render(scene, cam);
      blur(rt.near, rt.nearB, 1.25, 2);
    } else {
      r.setRenderTarget(rt.far);
      r.clear();
      r.setRenderTarget(rt.near);
      r.clear();
      cam.layers.set(1);
      cam.layers.enable(2);
      cam.layers.enable(3);
      r.shadowMap.needsUpdate = true;
      r.setRenderTarget(rt.mid);
      r.clear();
      r.render(scene, cam);
    }
    quad.material = compMat;
    r.setRenderTarget(null);
    r.render(qScene, qCam);
  }

  function resize() {
    const w = Math.max(1, host.clientWidth);
    const h = Math.max(1, host.clientHeight);
    r.setSize(w, h, false);
    const pr = r.getPixelRatio();
    const W = Math.round(w * pr);
    const H = Math.round(h * pr);
    rt.mid.setSize(W, H);
    rt.far.setSize(W >> 1, H >> 1);
    rt.farB.setSize(W >> 1, H >> 1);
    rt.near.setSize(W >> 2, H >> 2);
    rt.nearB.setSize(W >> 2, H >> 2);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    compMat.uniforms.aspect.value = w / h;
    const k = Math.round(Math.min(1.6, Math.max(0.8, w / h / 1.78, (h / w) * 0.9)) * 20);
    if (k !== countKey) {
      countKey = k;
      build();
    }
    update(t);
    draw();
  }

  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  let raf = 0;
  let last: number | null = null;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - (last ?? now)) / 1000);
    last = now;
    t = (t + dt * o.speed) % LOOP;
    update(t);
    draw();
  };

  return {
    start() {
      if (raf) return;
      last = null;
      raf = requestAnimationFrame(loop);
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
    renderStill(time = 6) {
      t = time;
      update(t);
      draw();
    },
    dispose() {
      cancelAnimationFrame(raf);
      raf = 0;
      ro.disconnect();
      clear();
      Object.values(geo).forEach((g) => g.dispose());
      [...baubleMats, ...giftMats, capMat, ribbonMat, caneMat].forEach((m) => m.dispose());
      textures.forEach((x) => x.dispose());
      Object.values(rt).forEach((x) => x.dispose());
      blurMat.dispose();
      compMat.dispose();
      scene.environment?.dispose();
      r.dispose();
      r.domElement.remove();
    },
  };
}

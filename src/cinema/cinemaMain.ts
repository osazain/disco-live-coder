import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

interface WordCue {
  w: string;
  s: number;
  e: number;
}

interface LyricCue {
  s: number;
  e: number;
  text: string;
  words: WordCue[];
  hype?: boolean;
}

interface PhaseCue {
  t: number;
  theme: string;
  label: string;
}

interface FrameAudio {
  b: number[]; // 24-band FFT [0..1]
  sub: number;
  kick: number;
  snare: number;
  e: number;   // energy [0..1]
}

interface CinemaJob {
  title: string;
  subtitle: string;
  bpm: number;
  fps: number;
  width: number;
  height: number;
  duration: number;
  defaultTheme: string;
  frames: FrameAudio[];
  lyrics: LyricCue[];
  phases: PhaseCue[];
}

interface ThemePalette {
  primary: THREE.Color;
  secondary: THREE.Color;
  accent: THREE.Color;
  fog: THREE.Color;
  hexPrimary: string;
  hexSecondary: string;
}

const PALETTES: Record<string, ThemePalette> = {
  STRUCTURAL: {
    primary: new THREE.Color("#39ff14"),
    secondary: new THREE.Color("#ff007f"),
    accent: new THREE.Color("#00f0ff"),
    fog: new THREE.Color("#04060d"),
    hexPrimary: "#39ff14",
    hexSecondary: "#ff007f",
  },
  POP: {
    primary: new THREE.Color("#ff3b9a"),
    secondary: new THREE.Color("#fbbf24"),
    accent: new THREE.Color("#f472b6"),
    fog: new THREE.Color("#0c0412"),
    hexPrimary: "#ff3b9a",
    hexSecondary: "#fbbf24",
  },
  TECH_HOUSE: {
    primary: new THREE.Color("#00e5ff"),
    secondary: new THREE.Color("#34d399"),
    accent: new THREE.Color("#38bdf8"),
    fog: new THREE.Color("#030a12"),
    hexPrimary: "#00e5ff",
    hexSecondary: "#34d399",
  },
  DUBSTEP: {
    primary: new THREE.Color("#a855f7"),
    secondary: new THREE.Color("#39ff14"),
    accent: new THREE.Color("#e879f9"),
    fog: new THREE.Color("#080314"),
    hexPrimary: "#a855f7",
    hexSecondary: "#39ff14",
  },
  HARD_TECHNO: {
    primary: new THREE.Color("#ff1e56"),
    secondary: new THREE.Color("#e2e8f0"),
    accent: new THREE.Color("#ff4d4d"),
    fog: new THREE.Color("#0d0205"),
    hexPrimary: "#ff1e56",
    hexSecondary: "#f8fafc",
  },
  HARDSTYLE: {
    primary: new THREE.Color("#ff6b00"),
    secondary: new THREE.Color("#ffee00"),
    accent: new THREE.Color("#ff2a85"),
    fog: new THREE.Color("#100602"),
    hexPrimary: "#ff6b00",
    hexSecondary: "#ffee00",
  },
  DNB: {
    primary: new THREE.Color("#00ffa3"),
    secondary: new THREE.Color("#3b82f6"),
    accent: new THREE.Color("#00e5ff"),
    fog: new THREE.Color("#020b10"),
    hexPrimary: "#00ffa3",
    hexSecondary: "#3b82f6",
  },
  SINGULARITY: {
    primary: new THREE.Color("#00f0ff"),
    secondary: new THREE.Color("#ff3b9a"),
    accent: new THREE.Color("#fbbf24"),
    fog: new THREE.Color("#050312"),
    hexPrimary: "#00f0ff",
    hexSecondary: "#ff3b9a",
  },
  HYPNOTIC: {
    primary: new THREE.Color("#ff003c"),
    secondary: new THREE.Color("#8b5cf6"),
    accent: new THREE.Color("#00f0ff"),
    fog: new THREE.Color("#060109"),
    hexPrimary: "#ff003c",
    hexSecondary: "#8b5cf6",
  },
};

const CinemaPostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uAbberation: { value: 0.002 },
    uTime: { value: 0.0 },
    uVignette: { value: 0.42 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uAbberation;
    uniform float uTime;
    uniform float uVignette;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 center = vUv - 0.5;
      float dist = length(center);
      vec2 offset = center * uAbberation * (0.6 + dist * 2.2);

      float r = texture2D(tDiffuse, vUv + offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - offset).b;
      vec3 col = vec3(r, g, b);

      // Subtle 35mm cinema grain
      float grain = (rand(vUv * 800.0 + fract(uTime * 17.3)) - 0.5) * 0.035;
      col += grain;

      // Anamorphic vignette
      float vig = smoothstep(0.95, 0.28, dist * (1.0 + uVignette));
      col *= mix(0.55, 1.0, vig);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

async function runCinemaRenderer() {
  const params = new URLSearchParams(window.location.search);
  const pipeBase = params.get("pipe") || "http://127.0.0.1:18799";

  const res = await fetch(`${pipeBase}/job.json`);
  const job = (await res.json()) as CinemaJob;

  const W = job.width || 1920;
  const H = job.height || 1080;
  const FPS = job.fps || 30;

  const compCanvas = document.getElementById("compositor") as HTMLCanvasElement;
  compCanvas.width = W;
  compCanvas.height = H;
  const ctx = compCanvas.getContext("2d")!;

  // 1. WebGL2 Renderer
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: "high-performance",
    preserveDrawingBuffer: true,
  });
  renderer.setSize(W, H, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  document.getElementById("webgl-container")!.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const defaultPal = PALETTES[job.defaultTheme] ?? PALETTES.STRUCTURAL!;
  const activePrimary = defaultPal.primary.clone();
  const activeSecondary = defaultPal.secondary.clone();
  const activeAccent = defaultPal.accent.clone();
  const activeFog = defaultPal.fog.clone();

  scene.background = activeFog.clone();
  scene.fog = new THREE.FogExp2(activeFog.getHex(), 0.0115);

  const camera = new THREE.PerspectiveCamera(62, W / H, 0.1, 420);
  camera.position.set(0, 7.5, 28);

  // 2. Post-Processing: RenderPass -> UnrealBloomPass -> CinemaPostShader
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(W, H), 1.15, 0.55, 0.18);
  composer.addPass(bloomPass);
  const cinemaPass = new ShaderPass(CinemaPostShader);
  composer.addPass(cinemaPass);

  // 3. Dramatic Cinema Lighting
  const ambient = new THREE.AmbientLight(0xffffff, 0.35);
  scene.add(ambient);
  const keyLight = new THREE.PointLight(activePrimary, 90, 120, 1.4);
  keyLight.position.set(0, 18, 12);
  scene.add(keyLight);
  const rimLightLeft = new THREE.PointLight(activeSecondary, 80, 110, 1.4);
  rimLightLeft.position.set(-28, 12, -16);
  scene.add(rimLightLeft);
  const rimLightRight = new THREE.PointLight(activeAccent, 80, 110, 1.4);
  rimLightRight.position.set(28, 12, -16);
  scene.add(rimLightRight);

  // 4. Infinite Audio-Reactive Wireframe Terrain
  const terrainGeo = new THREE.PlaneGeometry(240, 260, 72, 72);
  terrainGeo.rotateX(-Math.PI / 2);
  const terrainBasePos = new Float32Array((terrainGeo.attributes.position as THREE.BufferAttribute).array);
  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0x090b16,
    emissive: activePrimary,
    emissiveIntensity: 0.42,
    wireframe: true,
    roughness: 0.25,
    metalness: 0.85,
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.position.y = -6.5;
  scene.add(terrain);

  // Reflective dark obsidian floor below wireframe
  const floorGeo = new THREE.PlaneGeometry(260, 280);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x04050c,
    roughness: 0.12,
    metalness: 0.92,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.position.y = -6.8;
  scene.add(floor);

  // 5. Central Morphing 3D Reactor Core + Gyroscopic Rings
  const coreGroup = new THREE.Group();
  coreGroup.position.set(0, 5.5, -18);
  scene.add(coreGroup);

  const coreGeo = new THREE.IcosahedronGeometry(3.8, 2);
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x101426,
    emissive: activePrimary,
    emissiveIntensity: 1.5,
    roughness: 0.15,
    metalness: 0.95,
    flatShading: true,
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreGroup.add(coreMesh);

  const cageGeo = new THREE.IcosahedronGeometry(5.2, 1);
  const cageMat = new THREE.MeshBasicMaterial({
    color: activeSecondary,
    wireframe: true,
    transparent: true,
    opacity: 0.8,
  });
  const cageMesh = new THREE.Mesh(cageGeo, cageMat);
  coreGroup.add(cageMesh);

  const gyroRings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const rGeo = new THREE.TorusGeometry(6.8 + i * 2.1, 0.11 + i * 0.02, 16, 96);
    const rMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: i % 2 === 0 ? activePrimary : activeSecondary,
      emissiveIntensity: 2.2,
      roughness: 0.1,
      metalness: 0.9,
    });
    const ring = new THREE.Mesh(rGeo, rMat);
    ring.rotation.set(i * 0.9, i * 0.6, 0);
    coreGroup.add(ring);
    gyroRings.push(ring);
  }

  // 6. Twin Canyon Walls of 48 Towering 3D Frequency Monoliths
  const monoliths: { mesh: THREE.Mesh; band: number; side: number; baseZ: number }[] = [];
  const monoGeo = new THREE.BoxGeometry(1.5, 1.0, 1.5);
  monoGeo.translate(0, 0.5, 0);
  for (let side of [-1, 1]) {
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0x0b0f1e,
        emissive: i % 2 === 0 ? activePrimary : activeSecondary,
        emissiveIntensity: 1.1,
        roughness: 0.2,
        metalness: 0.85,
      });
      const mesh = new THREE.Mesh(monoGeo, mat);
      const baseZ = 18 - i * 4.8;
      mesh.position.set(side * (14.5 + (i % 3) * 2.8), -6.6, baseZ);
      scene.add(mesh);
      monoliths.push({ mesh, band: i, side, baseZ });
    }
  }

  // 7. Infinite Hyper-Tunnel Neon Gates (fly-through depth!)
  const tunnelGates: THREE.Mesh[] = [];
  const gateGeo = new THREE.TorusGeometry(19, 0.14, 8, 6);
  for (let i = 0; i < 14; i++) {
    const gMat = new THREE.MeshBasicMaterial({
      color: i % 2 === 0 ? activePrimary : activeAccent,
      transparent: true,
      opacity: 0.65,
    });
    const gate = new THREE.Mesh(gateGeo, gMat);
    gate.position.set(0, 5.5, 25 - i * 16);
    gate.rotation.z = (i * Math.PI) / 12;
    scene.add(gate);
    tunnelGates.push(gate);
  }

  // 8. Orbiting Fractured Obsidian Shards
  const shards: { mesh: THREE.Mesh; angle: number; radius: number; yOff: number; speed: number }[] = [];
  const shardGeo = new THREE.OctahedronGeometry(0.85, 0);
  for (let i = 0; i < 56; i++) {
    const sMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      emissive: i % 3 === 0 ? activeSecondary : activeAccent,
      emissiveIntensity: 1.35,
      roughness: 0.15,
      metalness: 0.9,
    });
    const m = new THREE.Mesh(shardGeo, sMat);
    const angle = (i / 56) * Math.PI * 2;
    const radius = 10 + (i % 7) * 3.2;
    const yOff = -2 + ((i * 7) % 16);
    scene.add(m);
    shards.push({ mesh: m, angle, radius, yOff, speed: 0.25 + (i % 5) * 0.12 });
  }

  // 9. 3,000-Particle 3D Warp Starfield
  const particleCount = 3000;
  const pPos = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount; i++) {
    pPos[i * 3] = (Math.random() - 0.5) * 140;
    pPos[i * 3 + 1] = Math.random() * 65 - 6;
    pPos[i * 3 + 2] = (Math.random() - 0.5) * 240;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.42,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
  });
  const particles = new THREE.Points(pGeo, pMat);
  scene.add(particles);

  // 10. Seismic Shockwave Ring Pool (explodes outward on kicks!)
  const shockwaves: { mesh: THREE.Mesh; life: number }[] = [];
  const swGeo = new THREE.RingGeometry(1.4, 2.0, 64);
  swGeo.rotateX(-Math.PI / 2);
  for (let i = 0; i < 8; i++) {
    const swMat = new THREE.MeshBasicMaterial({
      color: activePrimary,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
    });
    const sw = new THREE.Mesh(swGeo, swMat);
    sw.position.set(0, -6.2, -18);
    scene.add(sw);
    shockwaves.push({ mesh: sw, life: 99 });
  }
  let nextSw = 0;

  // Deterministic state variables
  let shakeMag = 0;
  let lastKickTrigger = -10;
  let travelZ = 0;

  function getActivePhase(t: number): PhaseCue {
    let cur: PhaseCue = { t: 0, theme: job.defaultTheme, label: job.subtitle };
    for (const p of job.phases) {
      if (t >= p.t) cur = p;
      else break;
    }
    return cur;
  }

  function getActiveLyric(t: number): LyricCue | null {
    for (const l of job.lyrics) {
      if (t >= l.s - 0.08 && t <= l.e + 0.12) return l;
    }
    return null;
  }

  function drawHUDAndLyrics(t: number, audio: FrameAudio, phase: PhaseCue, pal: ThemePalette) {
    // Copy WebGL2 canvas onto 2D compositor
    ctx.drawImage(renderer.domElement, 0, 0, W, H);

    // Subtle cinema anamorphic letterbox bars (68px top & bottom)
    ctx.fillStyle = "rgba(3, 4, 10, 0.86)";
    ctx.fillRect(0, 0, W, 68);
    ctx.fillRect(0, H - 68, W, 68);

    // Glowing hairline accents on letterbox edges
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, pal.hexPrimary);
    grad.addColorStop(0.5, pal.hexSecondary);
    grad.addColorStop(1, pal.hexPrimary);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 0.55 + audio.sub * 0.45;
    ctx.fillRect(0, 68, W, 2.5);
    ctx.fillRect(0, H - 70.5, W, 2.5);
    ctx.globalAlpha = 1;

    // Top-left: Track Title
    ctx.font = '800 28px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(job.title.toUpperCase(), 46, 35);

    // Top-right: Live Genre Phase Pill
    const phaseText = phase.label.toUpperCase();
    ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "right";
    ctx.fillStyle = pal.hexPrimary;
    ctx.fillText(phaseText, W - 46, 35);

    // Bottom-left: Minimal tech badge
    ctx.font = '600 17px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(226, 232, 240, 0.78)";
    ctx.fillText(`DISCO LIVE CODER v2.0  //  YuE2-RS-FTW-4.6B  //  ${job.bpm} BPM`, 46, H - 34);

    // Bottom-right: Live <140Hz Sub-Bass Pulse Meter
    const barW = 260;
    const barX = W - 46 - barW;
    const barY = H - 40;
    ctx.fillStyle = "rgba(255,255,255,0.14)";
    ctx.fillRect(barX, barY, barW, 12);
    ctx.fillStyle = grad;
    ctx.fillRect(barX, barY, Math.max(6, barW * Math.min(1, audio.sub * 1.15)), 12);
    ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(226, 232, 240, 0.72)";
    ctx.fillText("SUB <140Hz", barX - 14, H - 33);

    // Kinetic Word-Synced Lyrics (centered lower-third or dead-center on hype drops!)
    const cue = getActiveLyric(t);
    if (cue) {
      const age = Math.max(0, t - cue.s);
      // Spring pop-in scale
      const pop = age < 0.14 ? 0.86 + (age / 0.14) * 0.2 : age < 0.24 ? 1.06 - ((age - 0.14) / 0.1) * 0.06 : 1.0;
      const fadeOut = Math.min(1, Math.max(0, (cue.e + 0.12 - t) / 0.14));
      const isHype = Boolean(cue.hype);
      const yPos = isHype ? H * 0.52 : H - 155;
      const fontSize = isHype ? 72 : 54;

      ctx.save();
      ctx.translate(W / 2, yPos);
      ctx.scale(pop, pop);
      ctx.globalAlpha = fadeOut;
      ctx.font = `900 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      // Word-by-word karaoke highlight if word timings exist
      if (cue.words && cue.words.length > 0 && cue.words.length <= 12) {
        const displayWords = cue.words.map((w) => w.w.toUpperCase());
        const fullStr = displayWords.join(" ");
        const totalW = ctx.measureText(fullStr).width;
        const maxW = W - 180;
        const scaleFit = totalW > maxW ? maxW / totalW : 1;
        ctx.scale(scaleFit, scaleFit);

        let curX = -totalW / 2;
        ctx.textAlign = "left";
        for (let i = 0; i < cue.words.length; i++) {
          const wObj = cue.words[i]!;
          const txt = displayWords[i]! + (i < cue.words.length - 1 ? " " : "");
          const active = t >= wObj.s - 0.04;
          const current = t >= wObj.s - 0.04 && t <= wObj.e + 0.08;

          ctx.lineWidth = 10;
          ctx.strokeStyle = "rgba(4, 6, 14, 0.92)";
          ctx.strokeText(txt, curX, 0);

          ctx.shadowColor = current ? pal.hexPrimary : isHype ? pal.hexSecondary : "rgba(0,0,0,0.8)";
          ctx.shadowBlur = current ? 28 : isHype ? 18 : 8;
          ctx.fillStyle = current ? pal.hexPrimary : active ? "#ffffff" : "rgba(255,255,255,0.42)";
          ctx.fillText(txt, curX, 0);

          curX += ctx.measureText(txt).width;
        }
      } else {
        const txt = cue.text.toUpperCase();
        const totalW = ctx.measureText(txt).width;
        const maxW = W - 180;
        if (totalW > maxW) ctx.scale(maxW / totalW, maxW / totalW);

        ctx.lineWidth = 11;
        ctx.strokeStyle = "rgba(4, 6, 14, 0.92)";
        ctx.strokeText(txt, 0, 0);
        ctx.shadowColor = isHype ? pal.hexPrimary : pal.hexSecondary;
        ctx.shadowBlur = isHype ? 30 : 16;
        ctx.fillStyle = isHype ? pal.hexPrimary : "#ffffff";
        ctx.fillText(txt, 0, 0);
      }
      ctx.restore();
    }
  }

  // Deterministic Frame-by-Frame Render & Batched Pipe Loop (15 frames per POST, zero CORS preflight)
  const totalFrames = job.frames.length;
  const BATCH_SIZE = 15;
  let batchChunks: Uint8Array[] = [];
  let batchBytes = 0;

  async function flushBatch() {
    if (batchChunks.length === 0) return;
    const merged = new Uint8Array(batchBytes);
    let offset = 0;
    for (const c of batchChunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    batchChunks = [];
    batchBytes = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const resp = await fetch(`${pipeBase}/frames`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: merged,
        });
        if (resp.ok) return;
      } catch (e) {
        if (attempt === 4) throw e;
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  }

  for (let f = 0; f < totalFrames; f++) {
    const t = f / FPS;
    const audio = job.frames[f]!;
    const phase = getActivePhase(t);
    const targetPal = PALETTES[phase.theme] ?? PALETTES.STRUCTURAL!;

    // Smooth palette morphing (or prismatic rainbow cycle in SINGULARITY!)
    if (phase.theme === "SINGULARITY") {
      const hue = (t * 0.14) % 1;
      activePrimary.setHSL(hue, 1.0, 0.56);
      activeSecondary.setHSL((hue + 0.35) % 1, 1.0, 0.58);
      activeAccent.setHSL((hue + 0.68) % 1, 1.0, 0.62);
    } else {
      activePrimary.lerp(targetPal.primary, 0.08);
      activeSecondary.lerp(targetPal.secondary, 0.08);
      activeAccent.lerp(targetPal.accent, 0.08);
    }
    activeFog.lerp(targetPal.fog, 0.06);
    (scene.background as THREE.Color).copy(activeFog);
    (scene.fog as THREE.FogExp2).color.copy(activeFog);

    // Lights & Bloom react to audio
    keyLight.color.copy(activePrimary);
    keyLight.intensity = 75 + audio.sub * 95 + audio.kick * 75;
    rimLightLeft.color.copy(activeSecondary);
    rimLightLeft.intensity = 65 + audio.e * 80;
    rimLightRight.color.copy(activeAccent);
    rimLightRight.intensity = 65 + audio.snare * 90;

    bloomPass.strength = 0.85 + audio.e * 0.65 + audio.kick * 0.55;
    cinemaPass.uniforms["uTime"]!.value = t;
    cinemaPass.uniforms["uAbberation"]!.value = 0.0014 + audio.kick * 0.009 + audio.sub * 0.003;

    // Spawn shockwave & camera shake on sharp kicks
    if (audio.kick > 0.62 && t - lastKickTrigger > 0.22) {
      lastKickTrigger = t;
      shakeMag = Math.min(1.1, 0.45 + audio.sub * 0.65);
      const sw = shockwaves[nextSw % shockwaves.length]!;
      sw.life = 0;
      (sw.mesh.material as THREE.MeshBasicMaterial).color.copy(
        nextSw % 2 === 0 ? activePrimary : activeSecondary
      );
      nextSw++;
    }
    shakeMag *= 0.82;

    // Update shockwaves
    for (const sw of shockwaves) {
      if (sw.life < 1.0) {
        sw.life += 0.032 + audio.e * 0.015;
        const sc = 1 + sw.life * 26;
        sw.mesh.scale.set(sc, sc, sc);
        (sw.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - sw.life) * 0.85);
      } else {
        (sw.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
      }
    }

    // Forward motion speed scales with energy
    travelZ += 0.45 + audio.e * 1.15 + audio.sub * 0.55;

    // Deform wireframe terrain with bass waves
    const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    terrainMat.emissive.copy(activePrimary);
    terrainMat.emissiveIntensity = 0.35 + audio.sub * 0.75;
    for (let i = 0; i < posAttr.count; i++) {
      const bx = terrainBasePos[i * 3]!;
      const bz = terrainBasePos[i * 3 + 2]!;
      const canyonMask = Math.min(1, Math.abs(bx) / 14);
      const wave =
        Math.sin(bx * 0.14 + t * 2.1) * Math.cos((bz + travelZ) * 0.11) * (1.2 + audio.sub * 4.5);
      const ridge = canyonMask * canyonMask * (3.5 + audio.e * 9.5) * (0.5 + 0.5 * Math.sin(bz * 0.08 + t));
      posAttr.setY(i, wave * (0.35 + canyonMask * 0.8) + ridge);
    }
    posAttr.needsUpdate = true;

    // Reactor Core pulse & rotation
    const coreScale = 1.0 + audio.sub * 0.48 + audio.kick * 0.25;
    coreMesh.scale.setScalar(coreScale);
    coreMesh.rotation.set(t * 0.65, t * 1.1, t * 0.4);
    coreMat.emissive.copy(activePrimary);
    coreMat.emissiveIntensity = 1.2 + audio.sub * 1.8;

    cageMesh.scale.setScalar(1.0 + audio.e * 0.35 + audio.snare * 0.25);
    cageMesh.rotation.set(-t * 0.5, t * 0.85, -t * 0.3);
    cageMat.color.copy(activeSecondary);

    for (let i = 0; i < gyroRings.length; i++) {
      const r = gyroRings[i]!;
      r.rotation.x += (0.02 + audio.e * 0.05) * (i % 2 === 0 ? 1 : -1);
      r.rotation.y += 0.025 + audio.sub * 0.04;
      r.scale.setScalar(1.0 + (audio.b[i * 4] ?? 0) * 0.28);
      (r.material as THREE.MeshStandardMaterial).emissive.copy(i % 2 === 0 ? activePrimary : activeSecondary);
    }

    // Update 48 Frequency Monoliths
    for (const m of monoliths) {
      const val = audio.b[m.band] || 0;
      const h = 1.4 + val * 26.0 + audio.sub * 3.0;
      m.mesh.scale.y += (h - m.mesh.scale.y) * 0.45;
      let z = ((m.baseZ + travelZ * 0.9) % 115);
      if (z > 22) z -= 115;
      m.mesh.position.z = z;
      const mat = m.mesh.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(m.band % 2 === 0 ? activePrimary : activeSecondary);
      mat.emissiveIntensity = 0.6 + val * 2.2;
    }

    // Update Hyper-Tunnel Gates
    for (let i = 0; i < tunnelGates.length; i++) {
      const g = tunnelGates[i]!;
      g.position.z += 0.75 + audio.e * 1.8;
      if (g.position.z > 32) g.position.z -= 14 * 16;
      g.rotation.z += 0.008 * (i % 2 === 0 ? 1 : -1);
      (g.material as THREE.MeshBasicMaterial).color.copy(i % 2 === 0 ? activePrimary : activeAccent);
    }

    // Update Orbiting Shards
    for (const sh of shards) {
      sh.angle += sh.speed * (0.012 + audio.e * 0.025);
      const r = sh.radius + audio.kick * 3.8 + audio.snare * 2.5;
      sh.mesh.position.set(
        Math.cos(sh.angle) * r,
        sh.yOff + Math.sin(t * 2.2 + sh.angle) * 1.4,
        -18 + Math.sin(sh.angle) * r
      );
      sh.mesh.rotation.x += 0.03;
      sh.mesh.rotation.y += 0.04;
      (sh.mesh.material as THREE.MeshStandardMaterial).emissive.copy(activeSecondary);
    }

    // Warp Starfield particles
    const pp = pGeo.attributes.position as THREE.BufferAttribute;
    const pSpeed = 0.9 + audio.e * 2.8 + audio.sub * 1.5;
    for (let i = 0; i < particleCount; i++) {
      let z = pp.getZ(i) + pSpeed;
      if (z > 40) z -= 240;
      pp.setZ(i, z);
    }
    pp.needsUpdate = true;
    pMat.color.copy(activeAccent);

    // 6-Shot Cinematic Camera Director (switches shot cleanly every 12 seconds!)
    const shotIdx = Math.floor(t / 12) % 6;
    const st = (t % 12) / 12;
    let cx = 0, cy = 6, cz = 26, lx = 0, ly = 5.5, lz = -18, roll = 0;

    if (shotIdx === 0) {
      // Low-Angle Canyon Fly-Through
      cx = Math.sin(t * 0.45) * 6.5;
      cy = 2.5 + Math.sin(t * 0.7) * 1.8;
      cz = 24 - st * 14;
      roll = Math.sin(t * 0.45) * 0.08;
    } else if (shotIdx === 1) {
      // Orbital Hero Dolly around Reactor Core
      const ang = st * Math.PI * 1.6 - 0.8;
      cx = Math.sin(ang) * 26;
      cy = 7.5 + Math.cos(t * 0.6) * 3.5;
      cz = -18 + Math.cos(ang) * 26;
      roll = Math.sin(ang) * 0.06;
    } else if (shotIdx === 2) {
      // High-Altitude Drone Dive
      cx = Math.cos(t * 0.35) * 12;
      cy = 26 - st * 15;
      cz = 30 - st * 18;
      ly = 2.0;
    } else if (shotIdx === 3) {
      // Dutch-Angle Drop Impact Rush
      cx = Math.sin(t * 0.9) * 4.5;
      cy = 4.0 + audio.sub * 2.5;
      cz = 14 - st * 11;
      roll = (Math.sin(t * 0.7) > 0 ? 1 : -1) * 0.14;
    } else if (shotIdx === 4) {
      // Sweeping Side Monolith Corridor
      cx = 10.5 * Math.sin(t * 0.5);
      cy = 3.2 + st * 7;
      cz = 28 - st * 22;
      lx = -cx * 0.35;
      roll = -cx * 0.01;
    } else {
      // Wide Anamorphic Horizon Reveal
      cx = Math.sin(t * 0.3) * 16;
      cy = 10 + Math.sin(t * 0.5) * 3;
      cz = 34 + Math.cos(t * 0.4) * 5;
      ly = 6.5;
    }

    // Apply damped spring bass-hit camera shake
    const sx = (Math.sin(f * 13.7) * 0.7 + Math.cos(f * 29.1) * 0.3) * shakeMag * 0.65;
    const sy = (Math.cos(f * 17.3) * 0.7 + Math.sin(f * 31.7) * 0.3) * shakeMag * 0.65;
    camera.position.set(cx + sx, cy + sy, cz);
    camera.lookAt(lx, ly, lz);
    camera.rotation.z += roll;

    // Render Three.js Post-Processing Stack
    composer.render();

    // Composite 2D Anamorphic HUD + Kinetic Lyrics
    drawHUDAndLyrics(t, audio, phase, targetPal);

    // Encode JPEG frame into 15-frame binary batch (zero CORS preflight!)
    const blob = await new Promise<Blob>((resolve) =>
      compCanvas.toBlob((b) => resolve(b!), "image/jpeg", 0.93)
    );
    const ab = new Uint8Array(await blob.arrayBuffer());
    const hdr = new Uint8Array(4);
    new DataView(hdr.buffer).setUint32(0, ab.byteLength, true);
    batchChunks.push(hdr, ab);
    batchBytes += 4 + ab.byteLength;
    if ((f + 1) % BATCH_SIZE === 0 || f === totalFrames - 1) {
      await flushBatch();
    }
  }

  await fetch(`${pipeBase}/done`, { method: "POST" });
  document.title = "CINEMA_RENDER_COMPLETE";
}

runCinemaRenderer().catch(async (err) => {
  console.error(err);
  const params = new URLSearchParams(window.location.search);
  const pipeBase = params.get("pipe") || "http://127.0.0.1:18799";
  await fetch(`${pipeBase}/error`, { method: "POST", body: String(err) }).catch(() => {});
});

import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import type { AudioMeterSnapshot } from "../audio/engine";
import type { SceneArchetype, VisualConfig } from "../types/session";
import { WorldTypographyRig, type LiveTypographyInput } from "./worldTypography";

export interface VisualEvalResult {
  ok: boolean;
  rolledBack: boolean;
  error?: string;
}

export interface LiveWorldContext {
  THREE: typeof THREE;
  group: THREE.Group;
  camera: THREE.PerspectiveCamera;
  scene: THREE.Scene;
  colors: [THREE.Color, THREE.Color, THREE.Color];
  geo: <T extends THREE.BufferGeometry>(g: T) => T;
  mat: <T extends THREE.Material>(m: T) => T;
}

type WorldUpdateFn = (
  t: number,
  meter: AudioMeterSnapshot,
  pulse: number
) => void;

export interface StageController {
  mount(canvas: HTMLCanvasElement, initialConfig: VisualConfig): void;
  updateVisuals(nextConfig: VisualConfig): void;
  setLiveTypography(data: LiveTypographyInput): void;
  evaluateVisualCode(code: string): VisualEvalResult;
  setAudioMeter(snapshot: AudioMeterSnapshot): void;
  triggerTransitionPulse(intensity?: number): void;
  dispose(): void;
}

interface CustomWorldHandle {
  group: THREE.Group;
  update: WorldUpdateFn;
  geos: THREE.BufferGeometry[];
  mats: THREE.Material[];
  code: string;
}

export function createStageController(): StageController {
  let renderer: THREE.WebGLRenderer | null = null;
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let typographyRig: WorldTypographyRig | null = null;
  let pendingTypography: LiveTypographyInput | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let rafId = 0;
  let disposed = false;

  // Smoothly morphed continuous visual scalars (zero snapping on edits!)
  let currentIntensity = 0.75;
  let currentBloom = 0.85;
  let currentCameraSpeed = 0.45;

  let targetConfig: VisualConfig = {
    archetype: "disco_ball",
    palette: ["#ff3b9a", "#ffb84d", "#6a3dff"],
    intensity: 0.75,
    bloom: 0.85,
    cameraSpeed: 0.45,
    fogDensity: 0.022,
  };

  let meter: AudioMeterSnapshot = {
    low: 0,
    mid: 0,
    high: 0,
    energy: 0,
    kickPulse: 0,
    beatPhase: 0,
    beatIndex: 0,
    currentBar: 0,
    bands: new Array<number>(24).fill(0),
    isPlaying: false,
    isDucked: false,
    isRecording: false,
    recordingSeconds: 0,
    bpm: 122,
  };

  let transitionPulse = 0;

  // Smoothly lerped colors
  const c0 = new THREE.Color("#ff3b9a");
  const c1 = new THREE.Color("#ffb84d");
  const c2 = new THREE.Color("#6a3dff");
  const t0 = new THREE.Color("#ff3b9a");
  const t1 = new THREE.Color("#ffb84d");
  const t2 = new THREE.Color("#6a3dff");

  // Built-in world objects
  let builtinRoot: THREE.Group | null = null;
  let keyLight: THREE.PointLight | null = null;
  let rimLight: THREE.PointLight | null = null;
  let fillLight: THREE.PointLight | null = null;
  let ambientLight: THREE.AmbientLight | null = null;

  let discoGroup: THREE.Group | null = null;
  let discoBall: THREE.Mesh | null = null;
  let discoRings: THREE.Mesh[] = [];
  let beamCones: THREE.Mesh[] = [];

  let tunnelGroup: THREE.Group | null = null;
  let tunnelRings: THREE.Mesh[] = [];

  let horizonGroup: THREE.Group | null = null;
  let waveMesh: THREE.Mesh | null = null;
  let waveBaseY: Float32Array | null = null;
  let horizonSun: THREE.Mesh | null = null;

  let gridGroup: THREE.Group | null = null;
  let monoliths: THREE.Mesh[] = [];

  let loungeGroup: THREE.Group | null = null;
  let loungeOrbs: THREE.Mesh[] = [];

  let floorGrid: THREE.GridHelper | null = null;
  let particles: THREE.Points | null = null;

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  // On-the-fly custom world state
  let activeCustom: CustomWorldHandle | null = null;

  function trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    disposableGeos.push(g);
    return g;
  }

  function trackMat<T extends THREE.Material>(m: T): T {
    disposableMats.push(m);
    return m;
  }

  function disposeCustomWorld(handle: CustomWorldHandle | null): void {
    if (!handle) return;
    if (scene && handle.group.parent === scene) {
      scene.remove(handle.group);
    }
    for (const g of handle.geos) g.dispose();
    for (const m of handle.mats) m.dispose();
    handle.geos.length = 0;
    handle.mats.length = 0;
  }

  function setArchetypeVisibility(archetype: SceneArchetype): void {
    const usingCustom = activeCustom !== null && archetype === "custom_live";
    if (builtinRoot) builtinRoot.visible = !usingCustom;
    if (activeCustom) activeCustom.group.visible = usingCustom;

    if (!usingCustom) {
      if (discoGroup) {
        discoGroup.visible = archetype === "disco_ball" || archetype === "cosmic_nebula";
      }
      if (tunnelGroup) tunnelGroup.visible = archetype === "neon_tunnel";
      if (horizonGroup) horizonGroup.visible = archetype === "liquid_horizon";
      if (gridGroup) gridGroup.visible = archetype === "wireframe_grid";
      if (loungeGroup) loungeGroup.visible = archetype === "velvet_lounge";
      if (floorGrid) {
        floorGrid.visible = archetype !== "cosmic_nebula" && archetype !== "neon_tunnel";
      }
    }
  }

  function buildScene(): void {
    scene = new THREE.Scene();
    scene.background = new THREE.Color("#06040b");
    scene.fog = new THREE.FogExp2("#06040b", targetConfig.fogDensity);

    camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.1, 220);
    camera.position.set(0, 2.6, 11.5);

    ambientLight = new THREE.AmbientLight("#2c1d45", 0.95);
    scene.add(ambientLight);

    keyLight = new THREE.PointLight(c0, 38, 50, 1.5);
    keyLight.position.set(6, 7, 6);
    scene.add(keyLight);

    rimLight = new THREE.PointLight(c1, 34, 50, 1.5);
    rimLight.position.set(-7, 5, -5);
    scene.add(rimLight);

    fillLight = new THREE.PointLight(c2, 26, 45, 1.6);
    fillLight.position.set(0, -3, 7);
    scene.add(fillLight);

    builtinRoot = new THREE.Group();
    scene.add(builtinRoot);

    floorGrid = new THREE.GridHelper(64, 48, 0xff3b9a, 0x261742);
    floorGrid.position.y = -3.6;
    builtinRoot.add(floorGrid);

    // 1. DISCO BALL
    discoGroup = new THREE.Group();
    const ballGeo = trackGeo(new THREE.IcosahedronGeometry(2.15, 3));
    const ballMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        metalness: 0.96,
        roughness: 0.08,
        flatShading: true,
        emissive: c2,
        emissiveIntensity: 0.25,
      })
    );
    discoBall = new THREE.Mesh(ballGeo, ballMat);
    discoBall.position.y = 0.7;
    discoGroup.add(discoBall);

    discoRings = [];
    for (let i = 0; i < 3; i++) {
      const rGeo = trackGeo(new THREE.TorusGeometry(3.2 + i * 0.95, 0.045, 12, 96));
      const rMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: i === 0 ? c0 : i === 1 ? c1 : c2,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
        })
      );
      const ring = new THREE.Mesh(rGeo, rMat);
      ring.position.y = 0.7;
      ring.rotation.x = Math.PI * 0.35 + i * 0.4;
      ring.rotation.y = i * 0.7;
      discoGroup.add(ring);
      discoRings.push(ring);
    }

    beamCones = [];
    for (let i = 0; i < 6; i++) {
      const coneGeo = trackGeo(new THREE.ConeGeometry(2.6, 15, 24, 1, true));
      const coneMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? c0 : c1,
          transparent: true,
          opacity: 0.09,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.y = 0.7;
      const angle = (i / 6) * Math.PI * 2;
      cone.rotation.z = Math.cos(angle) * 0.85;
      cone.rotation.x = Math.sin(angle) * 0.85;
      discoGroup.add(cone);
      beamCones.push(cone);
    }
    builtinRoot.add(discoGroup);

    // 2. NEON TUNNEL
    tunnelGroup = new THREE.Group();
    tunnelRings = [];
    const tRingGeo = trackGeo(new THREE.TorusGeometry(5.2, 0.08, 10, 48));
    for (let i = 0; i < 20; i++) {
      const mat = trackMat(
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? c0 : c1,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
        })
      );
      const ring = new THREE.Mesh(tRingGeo, mat);
      ring.position.z = -i * 3.4 + 6;
      ring.rotation.z = i * 0.25;
      tunnelGroup.add(ring);
      tunnelRings.push(ring);
    }
    builtinRoot.add(tunnelGroup);

    // 3. LIQUID HORIZON
    horizonGroup = new THREE.Group();
    const waveGeo = trackGeo(new THREE.PlaneGeometry(54, 40, 48, 36));
    waveGeo.rotateX(-Math.PI / 2);
    const posAttr = waveGeo.attributes.position as THREE.BufferAttribute;
    waveBaseY = new Float32Array(posAttr.count);
    for (let i = 0; i < posAttr.count; i++) {
      waveBaseY[i] = posAttr.getY(i);
    }
    const waveMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: c2,
        emissive: c0,
        emissiveIntensity: 0.35,
        wireframe: true,
        roughness: 0.2,
        metalness: 0.7,
      })
    );
    waveMesh = new THREE.Mesh(waveGeo, waveMat);
    waveMesh.position.set(0, -2.5, -8);
    horizonGroup.add(waveMesh);

    const sunGeo = trackGeo(new THREE.SphereGeometry(4.2, 32, 32));
    const sunMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: c1,
        transparent: true,
        opacity: 0.88,
      })
    );
    horizonSun = new THREE.Mesh(sunGeo, sunMat);
    horizonSun.position.set(0, 2.2, -26);
    horizonGroup.add(horizonSun);
    builtinRoot.add(horizonGroup);

    // 4. WIREFRAME MONOLITHS
    gridGroup = new THREE.Group();
    monoliths = [];
    const boxGeo = trackGeo(new THREE.BoxGeometry(1.1, 1, 1.1));
    for (let i = 0; i < 24; i++) {
      const mat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x120922,
          emissive: i % 2 === 0 ? c0 : c2,
          emissiveIntensity: 0.9,
          wireframe: i % 3 === 0,
          metalness: 0.8,
          roughness: 0.2,
        })
      );
      const mesh = new THREE.Mesh(boxGeo, mat);
      const angle = (i / 24) * Math.PI * 2;
      const radius = 5.5 + (i % 3) * 2.1;
      mesh.position.set(Math.cos(angle) * radius, -2.6, Math.sin(angle) * radius);
      gridGroup.add(mesh);
      monoliths.push(mesh);
    }
    builtinRoot.add(gridGroup);

    // 5. VELVET LOUNGE
    loungeGroup = new THREE.Group();
    loungeOrbs = [];
    const orbGeo = trackGeo(new THREE.SphereGeometry(0.95, 28, 28));
    for (let i = 0; i < 12; i++) {
      const mat = trackMat(
        new THREE.MeshPhysicalMaterial({
          color: i % 3 === 0 ? c0 : i % 3 === 1 ? c1 : c2,
          emissive: i % 2 === 0 ? c0 : c2,
          emissiveIntensity: 0.45,
          roughness: 0.15,
          metalness: 0.2,
          transparent: true,
          opacity: 0.85,
        })
      );
      const orb = new THREE.Mesh(orbGeo, mat);
      const angle = (i / 12) * Math.PI * 2;
      orb.position.set(Math.cos(angle) * 5.2, Math.sin(i * 1.3) * 2.2, Math.sin(angle) * 4.5);
      loungeGroup.add(orb);
      loungeOrbs.push(orb);
    }
    builtinRoot.add(loungeGroup);

    // GLOBAL PARTICLES
    const count = 900;
    const pGeo = trackGeo(new THREE.BufferGeometry());
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 6 + Math.random() * 28;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi) * 0.7;
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const pMat = trackMat(
      new THREE.PointsMaterial({
        color: c1,
        size: 0.13,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    particles = new THREE.Points(pGeo, pMat);
    builtinRoot.add(particles);

    setArchetypeVisibility(targetConfig.archetype);
  }

  function evaluateVisualCode(code: string): VisualEvalResult {
    const trimmed = code.trim();
    if (!scene || !camera) {
      return { ok: false, rolledBack: false, error: "3D Stage not mounted yet." };
    }

    if (!trimmed) {
      disposeCustomWorld(activeCustom);
      activeCustom = null;
      if (targetConfig.archetype === "custom_live") {
        targetConfig.archetype = "disco_ball";
      }
      setArchetypeVisibility(targetConfig.archetype);
      return { ok: true, rolledBack: false };
    }

    const candidateGroup = new THREE.Group();
    const candidateGeos: THREE.BufferGeometry[] = [];
    const candidateMats: THREE.Material[] = [];

    const ctx: LiveWorldContext = {
      THREE,
      group: candidateGroup,
      camera,
      scene,
      colors: [c0.clone(), c1.clone(), c2.clone()],
      geo: <T extends THREE.BufferGeometry>(g: T): T => {
        candidateGeos.push(g);
        return g;
      },
      mat: <T extends THREE.Material>(m: T): T => {
        candidateMats.push(m);
        return m;
      },
    };

    try {
      const factory = new Function("ctx", `"use strict";\n${trimmed}`) as (
        c: LiveWorldContext
      ) => unknown;
      const maybeUpdate = factory(ctx);
      const updateFn: WorldUpdateFn =
        typeof maybeUpdate === "function" ? (maybeUpdate as WorldUpdateFn) : () => {};

      // Dry-run 1 frame before swapping so runtime errors never kill the TV
      updateFn(0, meter, 0);

      // Swap cleanly
      const prev = activeCustom;
      scene.add(candidateGroup);
      activeCustom = {
        group: candidateGroup,
        update: updateFn,
        geos: candidateGeos,
        mats: candidateMats,
        code: trimmed,
      };
      disposeCustomWorld(prev);
      targetConfig.archetype = "custom_live";
      setArchetypeVisibility("custom_live");
      return { ok: true, rolledBack: false };
    } catch (err) {
      // Clean up failed candidate and keep existing world running
      for (const g of candidateGeos) g.dispose();
      for (const m of candidateMats) m.dispose();
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, rolledBack: true, error: message };
    }
  }

  function handleResize(): void {
    if (!renderer || !camera) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
  }

  function animate(nowMs: number): void {
    if (disposed || !renderer || !scene || !camera) return;
    rafId = requestAnimationFrame(animate);

    const t = nowMs * 0.001;
    const energy = meter.energy;
    const kick = meter.kickPulse;

    // Continuously morph intensity, bloom, cameraSpeed, fog, and palette (never snaps on edit!)
    currentIntensity += (targetConfig.intensity - currentIntensity) * 0.05;
    currentBloom += (targetConfig.bloom - currentBloom) * 0.05;
    currentCameraSpeed += (targetConfig.cameraSpeed - currentCameraSpeed) * 0.05;
    const intensity = currentIntensity;

    c0.lerp(t0, 0.045);
    c1.lerp(t1, 0.045);
    c2.lerp(t2, 0.045);
    transitionPulse *= 0.92;

    // Update 3D spatial typography INSIDE the morphing world & feed its impulse back into the world!
    const typoFb = typographyRig
      ? typographyRig.update(t, meter, camera, c0, c1, transitionPulse)
      : { impulse: 0, anchor: new THREE.Vector3(), isHype: false };
    const combinedPulse = Math.min(1.6, transitionPulse + typoFb.impulse * 0.55);

    renderer.toneMappingExposure = 1.16 + kick * 0.22 * intensity + combinedPulse * 0.28;
    if (bloomPass) {
      bloomPass.strength = 0.45 + currentBloom * 0.55 + energy * 0.35 + kick * 0.28 + combinedPulse * 0.35;
    }

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.density += (targetConfig.fogDensity - scene.fog.density) * 0.04;
    }

    const lightBoost = 1 + kick * 1.4 * intensity + combinedPulse * 2.1;
    if (keyLight) {
      keyLight.color.copy(c0);
      keyLight.intensity = 34 * lightBoost;
      keyLight.position.x = Math.cos(t * 0.6) * 8;
      keyLight.position.z = Math.sin(t * 0.6) * 8;
    }
    if (rimLight) {
      rimLight.color.copy(c1);
      rimLight.intensity = 30 * (1 + meter.mid * 1.2 + combinedPulse);
    }
    if (fillLight) {
      fillLight.color.copy(c2);
      fillLight.intensity = 24 * (1 + meter.low * 1.5 + typoFb.impulse * 0.8);
    }

    // If a live-generated custom Three.js world is active, run it safely WITH 3D typography + bloom!
    if (activeCustom && targetConfig.archetype === "custom_live") {
      try {
        activeCustom.update(t, meter, combinedPulse);
      } catch (err) {
        console.warn("[Stage] Custom world threw during frame — rolling back to built-in:", err);
        disposeCustomWorld(activeCustom);
        activeCustom = null;
        targetConfig.archetype = "disco_ball";
        setArchetypeVisibility("disco_ball");
      }
      if (composer) composer.render();
      else renderer.render(scene, camera);
      return;
    }

    // Built-in world animation
    const orbitSpeed = 0.14 + currentCameraSpeed * 0.35;
    if (targetConfig.archetype === "neon_tunnel") {
      camera.position.x = Math.sin(t * orbitSpeed) * 1.4;
      camera.position.y = Math.cos(t * orbitSpeed * 0.8) * 1.1;
      camera.position.z = 9.5 - kick * 0.9;
      camera.lookAt(0, 0, -25);
    } else {
      const radius = 11.2 - kick * 0.7 - energy * 0.8;
      camera.position.x = Math.sin(t * orbitSpeed) * radius;
      camera.position.z = Math.cos(t * orbitSpeed) * radius;
      camera.position.y = 2.2 + Math.sin(t * 0.35) * 1.2 + meter.high * 0.6;
      camera.lookAt(0, 0.3, 0);
    }

    if (discoBall && discoGroup?.visible) {
      const isNebula = targetConfig.archetype === "cosmic_nebula";
      discoBall.rotation.y = t * (0.45 + energy * 0.9);
      discoBall.rotation.x = Math.sin(t * 0.3) * 0.18;
      const scale = (isNebula ? 0.65 : 1) + kick * 0.16 * intensity + transitionPulse * 0.25;
      discoBall.scale.setScalar(scale);
      const bMat = discoBall.material as THREE.MeshStandardMaterial;
      bMat.emissive.copy(c2);
      bMat.emissiveIntensity = 0.25 + energy * 0.8 + transitionPulse * 1.2;

      discoRings.forEach((ring, i) => {
        ring.rotation.z = t * (0.25 + i * 0.12) * (i % 2 === 0 ? 1 : -1);
        ring.rotation.x = Math.PI * 0.35 + Math.sin(t * 0.5 + i) * 0.4;
        ring.scale.setScalar(1 + meter.mid * 0.22 + kick * 0.1);
        const rMat = ring.material as THREE.MeshBasicMaterial;
        rMat.color.copy(i === 0 ? c0 : i === 1 ? c1 : c2);
        rMat.opacity = 0.35 + energy * 0.55;
      });

      beamCones.forEach((cone, i) => {
        cone.visible = !isNebula;
        cone.rotation.y = t * 0.55 + i * 1.04;
        const cMat = cone.material as THREE.MeshBasicMaterial;
        cMat.color.copy(i % 2 === 0 ? c0 : c1);
        cMat.opacity = (0.05 + kick * 0.11 + transitionPulse * 0.15) * targetConfig.bloom;
      });
    }

    if (tunnelGroup?.visible) {
      const speed = 0.28 + (meter.bpm / 120) * 0.25 + kick * 0.45;
      tunnelRings.forEach((ring, i) => {
        ring.position.z += speed;
        if (ring.position.z > 10) ring.position.z -= 20 * 3.4;
        ring.rotation.z += 0.008 * (i % 2 === 0 ? 1 : -1);
        ring.scale.setScalar(1 + kick * 0.14);
        (ring.material as THREE.MeshBasicMaterial).color.copy(i % 2 === 0 ? c0 : c1);
      });
    }

    if (horizonGroup?.visible && waveMesh && waveBaseY) {
      const geo = waveMesh.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        const wave =
          Math.sin(x * 0.28 + t * 1.9) * Math.cos(z * 0.25 + t * 1.3) * (0.9 + meter.low * 2.6);
        pos.setY(i, (waveBaseY[i] ?? 0) + wave);
      }
      pos.needsUpdate = true;
      const wMat = waveMesh.material as THREE.MeshStandardMaterial;
      wMat.color.copy(c2);
      wMat.emissive.copy(c0);
      wMat.emissiveIntensity = 0.3 + energy * 0.9;
      if (horizonSun) {
        horizonSun.scale.setScalar(1 + kick * 0.2);
        (horizonSun.material as THREE.MeshBasicMaterial).color.copy(c1);
      }
    }

    if (gridGroup?.visible) {
      monoliths.forEach((mesh, i) => {
        const band = i % 3 === 0 ? meter.low : i % 3 === 1 ? meter.mid : meter.high;
        const h = 1.2 + band * 7.5 * intensity + Math.sin(t * 2 + i) * 0.4;
        mesh.scale.y = Math.max(0.5, h);
        mesh.position.y = -3.6 + mesh.scale.y * 0.5;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        mat.emissive.copy(i % 2 === 0 ? c0 : c2);
        mat.emissiveIntensity = 0.45 + band * 1.4;
      });
    }

    if (loungeGroup?.visible) {
      loungeOrbs.forEach((orb, i) => {
        const angle = (i / loungeOrbs.length) * Math.PI * 2 + t * 0.22;
        const r = 4.6 + Math.sin(t * 0.7 + i) * 1.2 + kick * 0.8;
        orb.position.set(
          Math.cos(angle) * r,
          Math.sin(t * 0.9 + i * 1.3) * 2.1,
          Math.sin(angle) * r
        );
        orb.scale.setScalar(0.85 + meter.mid * 0.55 + kick * 0.25);
        const mat = orb.material as THREE.MeshPhysicalMaterial;
        mat.color.copy(i % 3 === 0 ? c0 : i % 3 === 1 ? c1 : c2);
        mat.emissive.copy(i % 2 === 0 ? c0 : c2);
      });
    }

    if (particles) {
      particles.rotation.y = t * (0.06 + energy * 0.18);
      particles.rotation.x = Math.sin(t * 0.12) * 0.15;
      const pMat = particles.material as THREE.PointsMaterial;
      pMat.color.copy(c1);
      pMat.size =
        (targetConfig.archetype === "cosmic_nebula" ? 0.22 : 0.12) +
        meter.high * 0.14 +
        transitionPulse * 0.12;
    }

    if (composer) composer.render();
    else renderer.render(scene, camera);
  }

  return {
    mount(canvas: HTMLCanvasElement, initialConfig: VisualConfig) {
      disposed = false;
      targetConfig = { ...initialConfig };
      currentIntensity = initialConfig.intensity;
      currentBloom = initialConfig.bloom;
      currentCameraSpeed = initialConfig.cameraSpeed;
      t0.set(initialConfig.palette[0]);
      t1.set(initialConfig.palette[1]);
      t2.set(initialConfig.palette[2]);
      c0.copy(t0);
      c1.copy(t1);
      c2.copy(t2);

      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(window.innerWidth, window.innerHeight, false);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;

      buildScene();
      if (scene && camera) {
        // Always mount 3D Spatial Typography inside the morphing world
        typographyRig = new WorldTypographyRig();
        scene.add(typographyRig.group);
        if (pendingTypography) {
          typographyRig.setData(pendingTypography);
        }

        // Real-time HDR UnrealBloomPass so both 3D worlds and 3D typography glow cinematically
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(window.innerWidth, window.innerHeight),
          0.75,
          0.55,
          0.2
        );
        composer.addPass(bloomPass);
      }
      window.addEventListener("resize", handleResize);
      rafId = requestAnimationFrame(animate);
    },

    updateVisuals(nextConfig: VisualConfig) {
      const paletteChanged =
        nextConfig.palette[0] !== targetConfig.palette[0] ||
        nextConfig.palette[1] !== targetConfig.palette[1] ||
        nextConfig.archetype !== targetConfig.archetype;
      targetConfig = {
        ...nextConfig,
        palette: [nextConfig.palette[0], nextConfig.palette[1], nextConfig.palette[2]],
      };
      t0.set(nextConfig.palette[0]);
      t1.set(nextConfig.palette[1]);
      t2.set(nextConfig.palette[2]);
      setArchetypeVisibility(nextConfig.archetype);
      if (paletteChanged) {
        transitionPulse = Math.min(1.5, Math.max(transitionPulse, 0.95));
        typographyRig?.triggerMorphImpulse(0.9);
      }
    },

    setLiveTypography(data: LiveTypographyInput) {
      pendingTypography = data;
      typographyRig?.setData(data);
    },

    evaluateVisualCode,

    setAudioMeter(snapshot: AudioMeterSnapshot) {
      meter = snapshot;
    },

    triggerTransitionPulse(intensity = 1) {
      transitionPulse = Math.min(1.5, Math.max(transitionPulse, intensity));
      typographyRig?.triggerMorphImpulse(intensity * 0.8);
    },

    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleResize);
      disposeCustomWorld(activeCustom);
      activeCustom = null;
      typographyRig?.dispose();
      typographyRig = null;
      composer?.dispose();
      composer = null;
      bloomPass = null;
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
      disposableGeos.length = 0;
      disposableMats.length = 0;
      renderer?.dispose();
      renderer = null;
      scene = null;
      camera = null;
    },
  };
}

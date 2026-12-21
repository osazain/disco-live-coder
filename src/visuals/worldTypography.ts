import * as THREE from "three";
import type { AudioMeterSnapshot } from "../audio/engine";
import type { SongSection } from "../types/session";

export interface LiveTypographyInput {
  songTitle: string;
  genre: string;
  bpm: number;
  sections: SongSection[];
  lyrics?: string[];
  lastSummary?: string;
}

export interface TypographyFeedback {
  /** 0..1.5 impulse fired back into the 3D world whenever a lyric/section morphs */
  impulse: number;
  /** World-space position of the active 3D typography focal point */
  anchor: THREE.Vector3;
  /** True when the current lyric is a high-energy drop/hype line */
  isHype: boolean;
}

const HYPE_PATTERN = /\b(DROP|SOLD OUT|SINGULARITY|DAMAGE|HYPNOTIC|DANGEROUS|BREAK|FLOOR|STOMP|FIRE|CLIMAX|FINALE|GO|LOUD|BASS)\b/i;

/**
 * Bidirectional 3D Spatial Typography Rig that lives INSIDE the morphing Three.js world.
 * - World -> Typography: inherits live lerped world colors, camera parallax, kick/sub-bass scale, and orbit motion.
 * - Typography -> World: fires shockwave rings and returns `impulse` + `anchor` so lighting, bloom, particles,
 *   and world geometry physically react every time a lyric or song section changes!
 */
export class WorldTypographyRig {
  public readonly group = new THREE.Group();

  private mainCanvas: HTMLCanvasElement;
  private mainCtx: CanvasRenderingContext2D;
  private mainTex: THREE.CanvasTexture;
  private mainMat: THREE.MeshBasicMaterial;
  private mainMesh: THREE.Mesh;

  private subCanvas: HTMLCanvasElement;
  private subCtx: CanvasRenderingContext2D;
  private subTex: THREE.CanvasTexture;
  private subMat: THREE.MeshBasicMaterial;
  private subMesh: THREE.Mesh;

  private shockRings: { mesh: THREE.Mesh; life: number }[] = [];
  private nextRing = 0;

  private state: LiveTypographyInput = {
    songTitle: "Disco Live Coder",
    genre: "electronic",
    bpm: 128,
    sections: [],
    lyrics: [],
  };

  private activeMainText = "";
  private activeSubText = "";
  private impulse = 0;
  private morphAlpha = 1;
  private lastColorKey = "";
  private readonly anchor = new THREE.Vector3(0, 2.2, 2.8);

  constructor() {
    this.mainCanvas = document.createElement("canvas");
    this.mainCanvas.width = 1280;
    this.mainCanvas.height = 256;
    this.mainCtx = this.mainCanvas.getContext("2d")!;
    this.mainTex = new THREE.CanvasTexture(this.mainCanvas);
    this.mainTex.colorSpace = THREE.SRGBColorSpace;

    this.mainMat = new THREE.MeshBasicMaterial({
      map: this.mainTex,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mainGeo = new THREE.PlaneGeometry(11.5, 2.3);
    this.mainMesh = new THREE.Mesh(mainGeo, this.mainMat);
    this.mainMesh.position.copy(this.anchor);
    this.group.add(this.mainMesh);

    this.subCanvas = document.createElement("canvas");
    this.subCanvas.width = 1024;
    this.subCanvas.height = 128;
    this.subCtx = this.subCanvas.getContext("2d")!;
    this.subTex = new THREE.CanvasTexture(this.subCanvas);
    this.subTex.colorSpace = THREE.SRGBColorSpace;

    this.subMat = new THREE.MeshBasicMaterial({
      map: this.subTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const subGeo = new THREE.PlaneGeometry(8.2, 1.02);
    this.subMesh = new THREE.Mesh(subGeo, this.subMat);
    this.subMesh.position.set(0, 4.15, 1.6);
    this.group.add(this.subMesh);

    // 3D shockwave rings emitted from the typography whenever words/sections morph
    const rGeo = new THREE.RingGeometry(0.9, 1.15, 48);
    for (let i = 0; i < 4; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const ring = new THREE.Mesh(rGeo, rMat);
      ring.position.copy(this.anchor);
      this.group.add(ring);
      this.shockRings.push({ mesh: ring, life: 99 });
    }
  }

  public setData(next: LiveTypographyInput): void {
    const changed =
      next.songTitle !== this.state.songTitle ||
      next.genre !== this.state.genre ||
      next.bpm !== this.state.bpm ||
      (next.lyrics?.join("|") ?? "") !== (this.state.lyrics?.join("|") ?? "");
    this.state = {
      ...next,
      lyrics: next.lyrics ? [...next.lyrics] : [],
      sections: next.sections ? [...next.sections] : [],
    };
    if (changed) {
      this.triggerMorphImpulse(1.1);
    }
  }

  public triggerMorphImpulse(strength = 1.0): void {
    this.impulse = Math.min(1.5, Math.max(this.impulse, strength));
    this.morphAlpha = 0.25;
    const slot = this.shockRings[this.nextRing % this.shockRings.length];
    if (slot) {
      slot.life = 0;
      slot.mesh.position.copy(this.mainMesh.position);
      slot.mesh.quaternion.copy(this.mainMesh.quaternion);
    }
    this.nextRing++;
  }

  private resolveActiveTexts(bar: number): { main: string; sub: string } {
    // 1. Determine current song section from bar index
    let sectionName = this.state.genre.toUpperCase();
    const secs = this.state.sections;
    if (secs.length > 0) {
      const totalBars = secs.reduce((acc, s) => acc + Math.max(1, s.bars), 0);
      const pos = totalBars > 0 ? ((bar % totalBars) + totalBars) % totalBars : 0;
      let cursor = 0;
      for (const s of secs) {
        const len = Math.max(1, s.bars);
        if (pos < cursor + len) {
          sectionName = s.name.toUpperCase();
          break;
        }
        cursor += len;
      }
    }

    const sub = `${sectionName}  //  ${this.state.genre.toUpperCase()}  ·  ${Math.round(this.state.bpm)} BPM`;

    // 2. If explicit lyrics exist, step cleanly every 2 bars; otherwise weave dynamic title + section + summary phrases
    const lyrics = this.state.lyrics?.filter((l) => l.trim().length > 0) ?? [];
    if (lyrics.length > 0) {
      const idx = Math.floor(Math.max(0, bar) / 2) % lyrics.length;
      return { main: lyrics[idx]!.toUpperCase(), sub };
    }

    const dynamicPool = [
      this.state.songTitle.toUpperCase(),
      sectionName,
      `${this.state.genre.toUpperCase()} LIVE`,
    ];
    const idx = Math.floor(Math.max(0, bar) / 4) % dynamicPool.length;
    return { main: dynamicPool[idx] ?? this.state.songTitle.toUpperCase(), sub };
  }

  private redrawTextures(mainText: string, subText: string, c0: THREE.Color, c1: THREE.Color, isHype: boolean): void {
    const hex0 = `#${c0.getHexString()}`;
    const hex1 = `#${c1.getHexString()}`;

    // Redraw main 3D lyric texture
    const ctx = this.mainCtx;
    ctx.clearRect(0, 0, this.mainCanvas.width, this.mainCanvas.height);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let fontSize = isHype ? 112 : 86;
    ctx.font = `900 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    while (ctx.measureText(mainText).width > this.mainCanvas.width - 96 && fontSize > 38) {
      fontSize -= 6;
      ctx.font = `900 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    }

    const grad = ctx.createLinearGradient(160, 0, this.mainCanvas.width - 160, 0);
    grad.addColorStop(0, hex0);
    grad.addColorStop(0.5, "#ffffff");
    grad.addColorStop(1, hex1);

    ctx.shadowColor = isHype ? hex0 : hex1;
    ctx.shadowBlur = isHype ? 34 : 22;
    ctx.lineWidth = 8;
    ctx.strokeStyle = "rgba(4, 6, 16, 0.85)";
    ctx.strokeText(mainText, this.mainCanvas.width / 2, this.mainCanvas.height / 2);
    ctx.fillStyle = grad;
    ctx.fillText(mainText, this.mainCanvas.width / 2, this.mainCanvas.height / 2);
    ctx.restore();
    this.mainTex.needsUpdate = true;

    // Redraw section / genre sub-ribbon
    const sctx = this.subCtx;
    sctx.clearRect(0, 0, this.subCanvas.width, this.subCanvas.height);
    sctx.save();
    sctx.textAlign = "center";
    sctx.textBaseline = "middle";
    sctx.font = '800 38px "Segoe UI", system-ui, sans-serif';
    sctx.shadowColor = hex0;
    sctx.shadowBlur = 16;
    sctx.fillStyle = hex1;
    sctx.fillText(subText, this.subCanvas.width / 2, this.subCanvas.height / 2);
    sctx.restore();
    this.subTex.needsUpdate = true;
  }

  public update(
    t: number,
    meter: AudioMeterSnapshot,
    camera: THREE.PerspectiveCamera,
    c0: THREE.Color,
    c1: THREE.Color,
    worldPulse: number
  ): TypographyFeedback {
    const { main, sub } = this.resolveActiveTexts(meter.currentBar);
    const isHype = HYPE_PATTERN.test(main);
    const colorKey = `${Math.round(c0.r * 16)}-${Math.round(c0.g * 16)}-${Math.round(c1.b * 16)}`;

    if (main !== this.activeMainText || sub !== this.activeSubText) {
      this.activeMainText = main;
      this.activeSubText = sub;
      this.lastColorKey = colorKey;
      this.redrawTextures(main, sub, c0, c1, isHype);
      this.triggerMorphImpulse(isHype ? 1.35 : 0.85);
    } else if (colorKey !== this.lastColorKey) {
      this.lastColorKey = colorKey;
      this.redrawTextures(main, sub, c0, c1, isHype);
    }

    this.impulse *= 0.91;
    this.morphAlpha = Math.min(1, this.morphAlpha + 0.065);

    // Position the 3D typography dynamically INSIDE the morphing world so it moves with the world
    // while remaining readable from the live orbiting camera!
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);

    const swayX = Math.sin(t * 0.7) * 0.55;
    const floatY = -1.65 + Math.sin(t * 1.4) * 0.25 + meter.energy * 0.45;
    const dist = 10.2 - meter.kickPulse * 0.65 - this.impulse * 0.5;

    this.anchor
      .copy(camera.position)
      .addScaledVector(forward, dist)
      .addScaledVector(right, swayX)
      .addScaledVector(up, floatY);

    this.mainMesh.position.lerp(this.anchor, 0.22);
    this.mainMesh.quaternion.copy(camera.quaternion);
    this.mainMesh.rotateZ(Math.sin(t * 0.9) * 0.035 + (meter.kickPulse > 0.5 ? 0.02 : 0));

    const popScale =
      (0.88 + this.morphAlpha * 0.12) *
      (1.0 + meter.kickPulse * 0.14 + meter.low * 0.08 + this.impulse * 0.12 + worldPulse * 0.08);
    this.mainMesh.scale.setScalar(popScale);
    this.mainMat.opacity = Math.min(1, 0.72 + this.morphAlpha * 0.28);

    // Sub-ribbon floats higher in 3D space with subtle counter-parallax
    const subPos = camera.position
      .clone()
      .addScaledVector(forward, dist + 1.5)
      .addScaledVector(right, -swayX * 0.6)
      .addScaledVector(up, 3.35 + Math.cos(t * 0.8) * 0.18);
    this.subMesh.position.lerp(subPos, 0.18);
    this.subMesh.quaternion.copy(camera.quaternion);
    this.subMat.opacity = 0.62 + meter.energy * 0.32;

    // Animate typography-emitted 3D shockwave rings
    for (const ring of this.shockRings) {
      if (ring.life < 1) {
        ring.life += 0.032 + meter.energy * 0.015;
        const sc = 1 + ring.life * 14;
        ring.mesh.scale.set(sc, sc, sc);
        const mat = ring.mesh.material as THREE.MeshBasicMaterial;
        mat.color.copy(isHype ? c0 : c1);
        mat.opacity = Math.max(0, (1 - ring.life) * 0.65);
      } else {
        (ring.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
      }
    }

    return { impulse: this.impulse, anchor: this.mainMesh.position, isHype };
  }

  public dispose(): void {
    this.mainMesh.geometry.dispose();
    this.mainMat.dispose();
    this.mainTex.dispose();
    this.subMesh.geometry.dispose();
    this.subMat.dispose();
    this.subTex.dispose();
    for (const r of this.shockRings) {
      r.mesh.geometry.dispose();
      (r.mesh.material as THREE.Material).dispose();
    }
  }
}

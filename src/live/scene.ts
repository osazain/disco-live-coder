import type { GeminiLiveCodeResponse } from "../types/session";

/**
 * UNIVERSAL AGENT LIVE-JAM FILE (Zero API Key — Instant Vite HMR!)
 *
 * Works with ANY coding agent (Antigravity / Gemini Helium, Claude Code, Codex,
 * Cursor, Windsurf, Cline, etc.). Edit this single file and Vite HMR pushes
 * the new full-song arrangement + 3D Three.js world straight to the TV in ~50ms.
 */
export const LIVE_SCENE: GeminiLiveCodeResponse = {
  songTitle: "Sold Out Last Night",
  transcript: "A sold-out room still ringing in our ears: euphoric, sweaty, driving tech house with a crowd-sized payoff.",
  intent: {
    action: "compose.full_song",
    genre: "peak-time tech house",
    key: "G minor",
    bpm: 128,
    detail: "44 bars: doors open, floor fills, first lift and drop, lights-out breakdown, second build and bigger final drop, DJ-ready exit.",
  },
  genre: "peak-time tech house",
  key: "G minor",
  bpm: 128,
  sections: [
    { name: "DOORS OPEN", bars: 4, color: "#445b70" },
    { name: "ROOM FILLS", bars: 8, color: "#00d5c5" },
    { name: "FIRST LIFT", bars: 4, color: "#f1bd73" },
    { name: "SOLD OUT", bars: 8, color: "#ff6b53" },
    { name: "LIGHTS OUT", bars: 4, color: "#52618b" },
    { name: "ONE MORE", bars: 4, color: "#f1bd73" },
    { name: "LAST NIGHT", bars: 8, color: "#ff6b53" },
    { name: "AFTERGLOW", bars: 4, color: "#00d5c5" },
  ],
  lyrics: [
    "DOORS OPEN — FEEL THE ROOM FILL UP",
    "SWEAT ON THE WALLS — 128 ON THE FLOOR",
    "FIRST LIFT — HANDS TO THE CEILING",
    "SOLD OUT LAST NIGHT — DROP IT!",
    "LIGHTS OUT — HEAR THE BASS BREATHE",
    "ONE MORE TIME — RUN IT BACK",
    "LAST NIGHT — WE OWN THE DARK",
    "AFTERGLOW — NEVER LEAVE THE CLUB",
  ],
  sampleUrls: ["/samples/vocals/strudel.json"],
  strudelCode: `setcpm(128/4)
// Full-song export cue

// Full-band recorded drums, with the kick carrying the impact.
const kick = s("bd*4").gain(0.94);
const clap = s("~ cp ~ cp").hpf(700).room(0.1).gain(0.61);
const hat = s("hh*8").hpf(3600)
  .gain("0.3 0.16 0.34 0.19 0.29 0.15 0.38 0.21").pan(0.64);
const openHat = s("~ hh:2 ~ hh:2").hpf(2600).gain("0.28 0.37").pan(0.33);
const perc = s("~ rim ~ perc ~ rim perc ~").hpf(950)
  .gain("0.18 0.26 0.17 0.29").pan(0.38).every(4, x => x.fast(2));

// Sampled bass carries the texture; sine stays low and ducks between kick hits.
const bass = note("~ g1 ~ g1 ~ g1 ~ f1")
  .s("bass").lpf(720).lpq(4).decay(0.16).sustain(0.05)
  .gain("0.76 0.82 0.78 0.84").every(4, x => x.rev());
const sub = note("~ g0 ~ g0 ~ g0 ~ g0").s("sine").lpf(105)
  .decay(0.16).sustain(0.02).gain(0.37);

// Tight, understated musical answers, leaving space for a real vocal take.
const chord = note("<[g3,bb3,d4,f4,a4] [eb3,g3,bb3,d4,f4] [f3,bb3,c4,eb4,g4] [d3,f3,a3,c4,e4]>")
  .s("piano").hpf(320).lpf(1850).decay(0.21).sustain(0.03)
  .room(0.35).gain(0.3);
const stab = note("~ g3 ~ ~ ~ f3 ~ ~").s("piano")
  .hpf(420).lpf(2300).decay(0.12).sustain(0.02)
  .delay(0.25).room(0.25).gain(0.27);
const impact = s("hh:2 ~ ~ ~").hpf(2300).room(0.3).gain(0.52);
const lift = note("g3").s("triangle")
  .hpf(sine.range(250, 1100).slow(4))
  .lpf(sine.range(500, 2600).slow(4))
  .room(0.52).gain(0.22);

const vocalHook = s("~ vocal:0 ~ ~").slow(4)
  .hpf(180).lpf(7600).room(0.25).delay(0.22).gain(0.58);
const vocalResponse = s("~ ~ vocal:1 ~").slow(4)
  .hpf(190).lpf(7300).room(0.3).delay(0.25).gain(0.49);
arrange(
  [4, stack(
    s("bd*4").lpf(300).gain(0.48),
    chord.lpf(1100).room(0.57).gain(0.26),
    s("~ rim ~ ~").hpf(1000).gain(0.14),
    vocalHook.gain(0.63)
  )],
  [8, stack(
    kick, clap, hat.gain(0.25), openHat.gain(0.24),
    perc.gain(0.21), bass.gain(0.63), sub.gain(0.26), stab,
    vocalHook.gain(0.51)
  )],
  [3, stack(
    s("bd*4").lpf(sine.range(350, 850).slow(4)).gain(0.6),
    s("~ sd ~ sd").hpf(800).gain("0.23 0.34 0.42 0.52"),
    chord.lpf(sine.range(650, 2200).slow(4)).gain(0.28),
    lift, vocalResponse.gain(0.54)
  )],
  [1, stack(
    s("sd sd sd ~").hpf(750).gain("0.38 0.48 0.61")
  )],
  [8, stack(
    kick, impact, clap, hat, openHat, perc,
    bass.lpf(820).gain(0.79), sub.gain(0.4), stab.gain(0.28),
    vocalHook, vocalResponse.gain(0.42)
  )],
  [4, stack(
    chord.lpf(sine.range(700, 1900).slow(4)).room(0.65).gain(0.38),
    stab.room(0.5).gain(0.24),
    s("bd*4").lpf(240).gain(0.29),
    vocalHook.gain(0.68), vocalResponse.gain(0.52)
  )],
  [3, stack(
    s("bd*4").lpf(sine.range(400, 1100).slow(4)).gain(0.62),
    s("~ sd ~ sd").hpf(850).gain("0.29 0.4 0.51 0.61"),
    chord.lpf(sine.range(700, 2600).slow(4)).gain(0.32),
    lift.gain(0.27), vocalResponse.gain(0.55)
  )],
  [1, stack(
    s("sd sd sd ~").hpf(850).gain("0.44 0.56 0.7")
  )],
  [8, stack(
    kick.gain(0.96), impact.gain(0.57), clap.gain(0.66),
    hat.gain(0.37), openHat.gain(0.42), perc.gain(0.3),
    bass.lpf(820).gain(0.79), sub.gain(0.42),
    stab.gain(0.35), chord.gain(0.24),
    vocalHook.gain(0.65), vocalResponse.gain(0.47)
  )],
  [4, stack(
    kick.gain(0.78), clap.gain(0.47), hat.gain(0.2),
    bass.lpf(520).gain(0.53), stab.lpf(900).gain(0.2),
    vocalHook.gain(0.37)
  )]
)`,
  visualCode: `const { THREE, group, camera, scene, colors, geo, mat } = ctx;
scene.background = new THREE.Color("#050b12");
if (scene.fog) scene.fog.color.set("#050b12");

const halo = new THREE.Group();
group.add(halo);
const heroMat = mat(new THREE.MeshStandardMaterial({
  color: colors[0], emissive: colors[0], emissiveIntensity: 1.25,
  metalness: 0.68, roughness: 0.22
}));
const rimMat = mat(new THREE.MeshStandardMaterial({
  color: colors[1], emissive: colors[1], emissiveIntensity: 0.9,
  metalness: 0.62, roughness: 0.26
}));
const inner = new THREE.Mesh(geo(new THREE.TorusGeometry(3.25, 0.18, 12, 96)), heroMat);
const outer = new THREE.Mesh(geo(new THREE.TorusGeometry(4.15, 0.055, 8, 96)), rimMat);
outer.rotation.y = 0.22;
halo.add(inner, outer);
halo.position.set(0, 0.7, -11);

const bladeGeo = geo(new THREE.BoxGeometry(0.12, 0.9, 0.15));
const blades = [];
for (let i = 0; i < 24; i++) {
  const a = i * Math.PI * 2 / 24;
  const blade = new THREE.Mesh(bladeGeo, i % 3 === 0 ? rimMat : heroMat);
  blade.position.set(Math.sin(a) * 4.7, Math.cos(a) * 4.7, -0.15);
  blade.rotation.z = -a;
  halo.add(blade);
  blades.push(blade);
}

const floorMat = mat(new THREE.MeshBasicMaterial({ color: colors[1], transparent: true, opacity: 0.46 }));
const railGeo = geo(new THREE.BoxGeometry(0.06, 0.04, 28));
for (const x of [-3.1, 3.1]) {
  const rail = new THREE.Mesh(railGeo, floorMat);
  rail.position.set(x, -3.35, -7);
  group.add(rail);
}
const columnGeo = geo(new THREE.BoxGeometry(0.12, 6.8, 0.18));
const columns = [];
for (let i = 0; i < 8; i++) {
  const column = new THREE.Mesh(columnGeo, i % 2 ? heroMat : rimMat);
  column.position.set(i % 2 ? 7.3 : -7.3, 0.2, 4 - Math.floor(i / 2) * 7);
  group.add(column);
  columns.push(column);
}

const dustCount = 320;
const dustGeo = geo(new THREE.BufferGeometry());
const positions = new Float32Array(dustCount * 3);
for (let i = 0; i < dustCount; i++) {
  positions[i * 3] = (Math.random() - 0.5) * 19;
  positions[i * 3 + 1] = (Math.random() - 0.5) * 11;
  positions[i * 3 + 2] = -24 + Math.random() * 30;
}
dustGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
const dust = new THREE.Points(dustGeo, mat(new THREE.PointsMaterial({
  color: colors[2], size: 0.065, transparent: true, opacity: 0.48,
  blending: THREE.AdditiveBlending, depthWrite: false
})));
group.add(dust);

// The words live inside the WebGL stage so they also appear on the TV stream.
const lyricCanvas = document.createElement("canvas");
lyricCanvas.width = 1024;
lyricCanvas.height = 256;
const lyricCtx = lyricCanvas.getContext("2d");
const lyricTexture = new THREE.CanvasTexture(lyricCanvas);
lyricTexture.colorSpace = THREE.SRGBColorSpace;
const lyricMat = mat(new THREE.MeshBasicMaterial({
  map: lyricTexture, transparent: true, opacity: 0,
  depthWrite: false, side: THREE.DoubleSide
}));
const lyricPlane = new THREE.Mesh(geo(new THREE.PlaneGeometry(10.5, 2.6)), lyricMat);
lyricPlane.position.set(0, -1.75, -5);
group.add(lyricPlane);
let lastLyric = "";
function paintLyric(words) {
  if (words === lastLyric) return;
  lastLyric = words;
  lyricCtx.clearRect(0, 0, 1024, 256);
  if (words) {
    lyricCtx.textAlign = "center";
    lyricCtx.textBaseline = "middle";
    lyricCtx.font = "900 68px Arial";
    lyricCtx.shadowColor = "#ff6b53";
    lyricCtx.shadowBlur = 38;
    lyricCtx.fillStyle = "#ffffff";
    lyricCtx.fillText(words, 512, 128, 940);
    lyricCtx.shadowBlur = 0;
    lyricCtx.fillStyle = "#00d5c5";
    lyricCtx.fillRect(240, 211, 544, 5);
  }
  lyricTexture.needsUpdate = true;
}
return (t, meter, pulse) => {
  const kick = meter.kickPulse || 0;
  const energy = meter.energy || 0;
  const bands = meter.bands || [];
  halo.rotation.z = Math.sin(t * 0.14) * 0.1;
  outer.rotation.y = 0.22 + Math.sin(t * 0.32) * 0.22;
  halo.scale.setScalar(1 + kick * 0.065);
  heroMat.emissiveIntensity = 0.8 + kick * 1.9 + energy * 0.55;
  rimMat.emissiveIntensity = 0.55 + pulse * 0.45 + meter.high * 0.7;
  for (let i = 0; i < blades.length; i++) {
    const band = bands[i] || 0;
    blades[i].scale.y = 0.55 + band * 3.2 + kick * 0.35;
  }
  for (let i = 0; i < columns.length; i++) {
    columns[i].scale.y = 1 + kick * 0.04 + (bands[i * 3] || 0) * 0.13;
  }
  camera.position.set(Math.sin(t * 0.2) * 0.65, 0.25 + kick * 0.11, 8.8 - kick * 0.42);
  camera.lookAt(0, 0.4, -11);
  dust.rotation.y = Math.sin(t * 0.08) * 0.025;
  const bar = meter.currentBar % 44;
  const beat = meter.beatIndex + meter.beatPhase;
  const hookBars = [1, 5, 9, 17, 21, 25, 33, 37, 41];
  const responseBars = [14, 18, 22, 26, 30, 34, 38];
  const words = hookBars.includes(bar) && beat < 2.7
    ? "SOLD OUT LAST NIGHT"
    : responseBars.includes(bar) && beat < 2.7
      ? "THEY WANTED ONE MORE" : "";
  paintLyric(words);
  lyricMat.opacity = words ? Math.min(1, beat * 3, (2.7 - beat) * 2) : 0;
};`,
  visuals: {
    archetype: "custom_live",
    palette: ["#ff6b53", "#00d5c5", "#f1bd73"],
    intensity: 1.12,
    bloom: 1.22,
    cameraSpeed: 0.42,
    fogDensity: 0.021,
  },
};

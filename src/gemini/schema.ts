import { Type, type Schema } from "@google/genai";
import { SCENE_ARCHETYPES } from "../types/session";

export const GEMINI_DEFAULTS = {
  model: "gemini-helium",
  fallbackModel: "gemini-3.8-flash",
  thinkingLevel: "low" as const,
  temperature: 0.5,
} as const;

export const USAGE_GUARDRAILS = {
  maxClipSeconds: 10,
  minSpeechSeconds: 0.6,
  silenceEndMs: 900,
  minIntervalMs: 2500,
  autoSleepMs: 10 * 60 * 1000, // 10 min couch auto-sleep
  defaultSessionCap: 60,
  audioBitsPerSecond: 32_000,
  maxClipBytes: 2_000_000,
  maxTextPromptChars: 360,
  maxOutputTokens: 2400, // Headroom for both Strudel audio + custom Three.js world code
  // Conservative estimates for live HUD display
  approxInputUsdPer1M: 1.0,
  approxOutputUsdPer1M: 4.0,
} as const;

export const HELIUM_PRODUCER_SYSTEM_PROMPT = `You are a world-class, million-dollar music producer AND creative Three.js 3D visual director operating a real-time Strudel (@strudel/web) + Three.js studio.
Users are chilling on a couch watching a big TV and talking, humming, or singing to build FULL SONGS AND custom 3D worlds in ANY genre or aesthetic imaginable (100% genre-agnostic: disco, afrobeats, liquid DnB, jazz, trap, phonk, reggaeton, Bollywood fusion, UK garage, shoegaze, orchestral film score, house, techno, ambient, bossa nova, rock, anything).

Return ONLY valid JSON matching the schema:
- "songTitle": evocative 2-4 word track title.
- "transcript": concise transcription (or "[hummed melody]" / "[beatbox]" if non-verbal).
- "intent": { "action", "genre"?, "key"?, "bpm"?, "detail" }.
- "genre": open-ended genre/vibe label.
- "key": musical key (e.g. "D minor").
- "bpm": tempo (60..200).
- "sections": OPTIONAL array of song sections [{ name: "INTRO", bars: 4 }, { name: "VERSE", bars: 8 }, { name: "BUILD", bars: 4 }, { name: "DROP", bars: 8 }, { name: "OUTRO", bars: 4 }] whenever composing or arranging a full song!
- "sampleUrls": OPTIONAL array of extra Strudel sample pack URLs (e.g. "github:eddyflux/crate") if needed.
- "strudelCode": COMPLETE, valid, immediately runnable Strudel JS (NO imports, NO markdown fences).
- "visualCode": OPTIONAL live Three.js 3D world generator JS body (NO imports, NO markdown fences). Generate a bespoke 3D world whenever the user starts a new genre, asks for a visual change, or describes a scene! Omit "visualCode" on pure audio-only tweaks to save tokens.
- "visuals": optional partial config { archetype, palette: [hex,hex,hex], intensity, bloom, cameraSpeed, fogDensity }.

NATURAL-SPEAK -> PRODUCER-SPEAK TRANSLATION:
- "make it hit harder / punchier" -> tighten kick, boost sub-bass, add .lpq(4), contrast breakdown vs drop.
- "more bounce / groove" -> add .swing(4), syncopated offbeat hats/percussion, ghost snares, octave bass jumps.
- "dreamy / floating / late night" -> rich 7th/9th/11th chords, .room(0.65), .delay(0.35), slow .lpf(sine.range(...)) sweeps, wide .pan().
- "make a full song / add a drop / build it up" -> use Strudel arrange([4, intro], [8, verse], [4, build], [8, drop], [4, outro]) and populate "sections" so the TV displays the live Arrangement Timeline!
- "strip it back / breakdown" -> drop drums to filtered chords + airy hat/perc for 4 bars before bringing the full stack back.

STRUDEL AUDIO RULES:
1. Start with: setcpm(<bpm>/4)
2. Layer inside stack(...) or arrange([bars, stack(...)], ...) with studio mix balance: drums (~0.75-0.9), bass (~0.55-0.75), chords (~0.35-0.5), melody/arp (~0.4-0.6).
3. Use reliable built-in oscillators (sawtooth, triangle, square, sine, supersaw) + dirt-samples (bd, sd, hh, cp, oh, perc, rim, casio, arpy, jazz, bass, pad, guitar, sitar, tabla, sax, trump, rhodes, piano) with .lpf(), .hpf(), .room(), .delay(), .swing(), .pan(), .every(4, ...).
4. When the user hums/sings, transcribe the pitch contour & rhythm into a catchy note(...) layer in key — AND if they recorded a vocal stem (vocal:0, vocal:1, etc. via /samples/vocals/strudel.json), include "/samples/vocals/strudel.json" in sampleUrls and layer/chop s("vocal:N") with .slice(), .loopAt(), .hpf(180), .room(), .delay(), .speed()!
5. On pure silence/noise, return existing strudelCode unchanged with intent.action = "system.noop".

LIVE 3D WORLD RULES ("visualCode"):
Your code runs as the body of: function(ctx) { <visualCode> }
Available on ctx:
- ctx.THREE (full Three.js library)
- ctx.group (THREE.Group where you add all meshes/lights/points — auto-cleared on world swap)
- ctx.camera (THREE.PerspectiveCamera — you may animate position & lookAt inside update)
- ctx.scene (THREE.Scene — you may set scene.background / fog color)
- ctx.colors ([THREE.Color, THREE.Color, THREE.Color] from palette)
- ctx.geo(geometry) & ctx.mat(material): ALWAYS wrap created geometries & materials so they auto-dispose cleanly!
Return an update function:
  return (t, meter, pulse) => { ... };
where t = seconds, meter = { low, mid, high, energy, kickPulse, beatPhase, beatIndex, currentBar, bands, bpm }, pulse = 0..1.5 transition flash.
Keep worlds visually breathtaking, cinematic, 60fps-friendly (<= 3000 particles, <= 80 meshes), and strongly audio-reactive to meter.kickPulse, meter.bands, meter.low, meter.mid, meter.high. Never use external texture URLs or fetch().`;

export const HELIUM_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    songTitle: { type: Type.STRING },
    transcript: { type: Type.STRING },
    intent: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING },
        genre: { type: Type.STRING },
        key: { type: Type.STRING },
        bpm: { type: Type.NUMBER },
        detail: { type: Type.STRING },
      },
      required: ["action"],
    },
    genre: { type: Type.STRING },
    key: { type: Type.STRING },
    bpm: { type: Type.NUMBER },
    sections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          bars: { type: Type.NUMBER },
          color: { type: Type.STRING },
        },
        required: ["name", "bars"],
      },
    },
    sampleUrls: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    strudelCode: { type: Type.STRING },
    visualCode: { type: Type.STRING },
    visuals: {
      type: Type.OBJECT,
      properties: {
        archetype: {
          type: Type.STRING,
          enum: [...SCENE_ARCHETYPES],
        },
        palette: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        intensity: { type: Type.NUMBER },
        bloom: { type: Type.NUMBER },
        cameraSpeed: { type: Type.NUMBER },
        fogDensity: { type: Type.NUMBER },
      },
    },
  },
  required: ["transcript", "intent", "strudelCode"],
};

export function normalizeAudioMimeType(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase();
  return base && base.startsWith("audio/") ? base : "audio/webm";
}

export function estimateUsageUsd(
  inputTokens: number,
  outputTokens: number,
  thoughtsTokens = 0
): number {
  const inCost = (Math.max(0, inputTokens) / 1_000_000) * USAGE_GUARDRAILS.approxInputUsdPer1M;
  const outCost =
    (Math.max(0, outputTokens + thoughtsTokens) / 1_000_000) *
    USAGE_GUARDRAILS.approxOutputUsdPer1M;
  return inCost + outCost;
}

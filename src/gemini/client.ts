import { GoogleGenAI } from "@google/genai";
import {
  GEMINI_DEFAULTS,
  HELIUM_PRODUCER_SYSTEM_PROMPT,
  HELIUM_RESPONSE_SCHEMA,
  USAGE_GUARDRAILS,
  estimateUsageUsd,
  normalizeAudioMimeType,
} from "./schema";
import { compactSessionPayload } from "../state/reducer";
import type {
  GeminiLiveCodeResponse,
  SessionState,
  UsageStats,
} from "../types/session";
import type { RecordedClip } from "../voice/capture";

export interface LiveCoderClient {
  sendAudioClip(clip: RecordedClip, state: SessionState): Promise<GeminiLiveCodeResponse>;
  sendTextPrompt(prompt: string, state: SessionState): Promise<GeminiLiveCodeResponse>;
  getUsageStats(): UsageStats;
  getCooldownRemainingMs(): number;
  setConfig(config: { apiKey?: string; model?: string; sessionCap?: number }): void;
  hasApiKey(): boolean;
}

const LOCAL_GENRE_PATCHES: Record<
  string,
  Omit<GeminiLiveCodeResponse, "transcript">
> = {
  disco: {
    genre: "nu-disco",
    key: "D minor",
    bpm: 122,
    intent: {
      action: "compose.set_genre",
      genre: "nu-disco",
      key: "D minor",
      bpm: 122,
      detail: "4-on-the-floor disco groove + octave bass + Dm7-G9-Cmaj7 stabs",
    },
    strudelCode: `setcpm(122/4)
stack(
  s("bd*4").gain(0.9),
  s("~ [sd,cp] ~ [sd,cp]").gain(0.75).room(0.2),
  s("[~ hh]*4").gain(0.55).swing(4),
  note("d2 ~ d3 d2 f2 ~ g2 a2").s("sawtooth").lpf(720).lpq(4).decay(0.18).sustain(0.35).gain(0.62),
  note("<[d3,f3,a3,c4] [d3,f3,a3,c4] [g3,b3,d4,f4] [c3,e3,g3,b3]>").s("triangle").struct("~ x ~ x").lpf(2200).room(0.45).delay(0.2).gain(0.45)
)`,
    visuals: {
      archetype: "disco_ball",
      palette: ["#ff3b9a", "#ffb84d", "#6a3dff"],
      intensity: 1.0,
      bloom: 1.0,
      cameraSpeed: 0.55,
    },
  },
  dnb: {
    genre: "liquid dnb",
    key: "F minor",
    bpm: 172,
    intent: {
      action: "compose.set_genre",
      genre: "liquid dnb",
      key: "F minor",
      bpm: 172,
      detail: "172 BPM rolling breakbeat + deep Reese sub + dreamy minor9 pads",
    },
    strudelCode: `setcpm(172/4)
stack(
  s("bd ~ ~ ~ ~ ~ bd ~, ~ ~ sd ~ ~ ~ ~ [sd ~]").gain(0.88),
  s("hh*8").gain(0.42).pan(sine.range(0.3,0.7)),
  note("<f1 eb1 db1 c1>").s("sawtooth").lpf(280).lpq(3).gain(0.72),
  note("<[f3,ab3,c4,eb4,g4] [eb3,g3,bb3,d4] [db3,f3,ab3,c4] [c3,eb3,g3,bb3]>").s("triangle").lpf(1600).room(0.65).delay(0.3).gain(0.42)
)`,
    visuals: {
      archetype: "neon_tunnel",
      palette: ["#00f5d4", "#3a86ff", "#8338ec"],
      intensity: 1.2,
      bloom: 1.15,
      cameraSpeed: 1.15,
    },
  },
  phonk: {
    genre: "memphis phonk",
    key: "C# minor",
    bpm: 132,
    intent: {
      action: "compose.set_genre",
      genre: "memphis phonk",
      key: "C# minor",
      bpm: 132,
      detail: "Distorted 808 knock + cowbell-style metallic lead + dark sub",
    },
    strudelCode: `setcpm(132/4)
stack(
  s("bd ~ ~ bd ~ ~ bd ~").gain(0.95),
  s("~ ~ cp ~ ~ ~ cp ~").gain(0.8).room(0.25),
  s("hh*8").gain(0.45),
  note("cs2 ~ cs2 ~ e2 ~ ds2 ~").s("sawtooth").lpf(340).gain(0.75),
  note("cs5 e5 ds5 b4 cs5 ~ gs4 b4").s("square").lpf(2400).decay(0.14).sustain(0.1).room(0.35).gain(0.4)
)`,
    visuals: {
      archetype: "wireframe_grid",
      palette: ["#ff0055", "#7b2cbf", "#ff9e00"],
      intensity: 1.25,
      bloom: 1.1,
      cameraSpeed: 0.85,
    },
  },
  house: {
    genre: "deep house",
    key: "A minor",
    bpm: 124,
    intent: {
      action: "compose.set_genre",
      genre: "deep house",
      key: "A minor",
      bpm: 124,
      detail: "Warm 124 BPM club kick + offbeat hat + lush Am9 chord stabs",
    },
    strudelCode: `setcpm(124/4)
stack(
  s("bd*4").gain(0.9),
  s("~ cp ~ cp").gain(0.7).room(0.35),
  s("[~ oh]*4").gain(0.45),
  note("a1 ~ a2 ~ g1 ~ e2 g2").s("sawtooth").lpf(420).decay(0.22).sustain(0.3).gain(0.68),
  note("<[a3,c4,e4,g4,b4] [f3,a3,c4,e4] [d3,f3,a3,c4] [e3,g3,b3,d4]>").s("triangle").struct("x ~ ~ x ~ ~ x ~").lpf(1500).room(0.55).delay(0.35).gain(0.44)
)`,
    visuals: {
      archetype: "velvet_lounge",
      palette: ["#ff6b6b", "#4ecdc4", "#5e60ce"],
      intensity: 0.9,
      bloom: 0.9,
      cameraSpeed: 0.5,
    },
  },
  synthwave: {
    genre: "synthwave",
    key: "E minor",
    bpm: 108,
    intent: {
      action: "compose.set_genre",
      genre: "synthwave",
      key: "E minor",
      bpm: 108,
      detail: "Driving 8th-note analog bass + gated snare + retro horizon arp",
    },
    strudelCode: `setcpm(108/4)
stack(
  s("bd ~ ~ ~ bd ~ ~ ~").gain(0.88),
  s("~ ~ sd ~ ~ ~ sd ~").room(0.55).gain(0.78),
  note("<e2 c2 g1 d2>*8").s("sawtooth").lpf(900).lpq(3).decay(0.15).sustain(0.3).gain(0.62),
  note("e4 g4 b4 d5 b4 g4 e4 b3").s("triangle").lpf(2800).delay(0.4).room(0.5).gain(0.42)
)`,
    visuals: {
      archetype: "liquid_horizon",
      palette: ["#ff007f", "#00e5ff", "#4c1d95"],
      intensity: 1.0,
      bloom: 1.1,
      cameraSpeed: 0.4,
    },
  },
  ambient: {
    genre: "cosmic ambient",
    key: "C major",
    bpm: 82,
    intent: {
      action: "compose.set_genre",
      genre: "cosmic ambient",
      key: "C major",
      bpm: 82,
      detail: "Floating maj9 shimmer pads + gentle crystalline bell arps",
    },
    strudelCode: `setcpm(82/4)
stack(
  note("<[c3,e3,g3,b3,d4] [a2,c3,e3,g3,b3] [f2,a2,c3,e3,g3] [g2,b2,d3,f3,a3]>").s("triangle").lpf(1200).room(0.85).delay(0.45).gain(0.48),
  note("g4 ~ b4 d5 ~ e5 ~ b4").s("sine").room(0.8).delay(0.5).gain(0.34)
)`,
    visuals: {
      archetype: "cosmic_nebula",
      palette: ["#38bdf8", "#a855f7", "#f472b6"],
      intensity: 0.7,
      bloom: 1.2,
      cameraSpeed: 0.25,
    },
  },
  afrobeats: {
    genre: "afrobeats",
    key: "G minor",
    bpm: 106,
    intent: {
      action: "compose.set_genre",
      genre: "afrobeats",
      key: "G minor",
      bpm: 106,
      detail: "Syncopated log-drum bounce + rimshot groove + warm pluck chords",
    },
    strudelCode: `setcpm(106/4)
stack(
  s("bd ~ ~ bd ~ ~ bd ~").gain(0.88),
  s("~ ~ rim ~ ~ rim ~ ~").gain(0.75).swing(4),
  s("hh*8").gain(0.35).swing(4),
  note("g2 ~ ~ g2 ~ d2 ~ f2").s("sine").decay(0.25).sustain(0.3).gain(0.75),
  note("<[g3,bb3,d4,f4] [eb3,g3,bb3,d4] [c3,eb3,g3,bb3] [d3,f3,a3,c4]>").s("triangle").struct("x ~ ~ x ~ x ~ ~").lpf(1900).room(0.4).gain(0.44)
)`,
    visuals: {
      archetype: "velvet_lounge",
      palette: ["#ff9f1c", "#e71d36", "#2ec4b6"],
      intensity: 0.95,
      bloom: 0.9,
      cameraSpeed: 0.5,
    },
  },
};

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function parseLocalDemoCommand(
  prompt: string,
  state: SessionState
): GeminiLiveCodeResponse {
  const lower = prompt.toLowerCase().trim();

  if (lower.includes("clear") || lower.includes("stop") || lower.includes("blank")) {
    return {
      transcript: prompt,
      intent: { action: "compose.clear", detail: "Cleared back to blank canvas" },
      genre: "blank canvas",
      strudelCode: "",
    };
  }

  // Genre matches
  if (lower.includes("dnb") || lower.includes("drum and bass") || lower.includes("liquid")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.dnb! };
  }
  if (lower.includes("phonk") || lower.includes("memphis") || lower.includes("trap")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.phonk! };
  }
  if (lower.includes("house") || lower.includes("club")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.house! };
  }
  if (lower.includes("synthwave") || lower.includes("80s") || lower.includes("retro")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.synthwave! };
  }
  if (lower.includes("ambient") || lower.includes("chill") || lower.includes("space") || lower.includes("cosmic")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.ambient! };
  }
  if (lower.includes("afro") || lower.includes("amapiano")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.afrobeats! };
  }
  if (lower.includes("disco") || lower.includes("funk") || lower.includes("chord") || lower.includes("groove")) {
    return { transcript: prompt, ...LOCAL_GENRE_PATCHES.disco! };
  }

  // Tempo tweaks
  const bpmMatch = lower.match(/\b(\d{2,3})\s*bpm\b/);
  if (bpmMatch?.[1]) {
    const bpm = Math.min(200, Math.max(60, Number.parseInt(bpmMatch[1], 10)));
    const updatedCode = state.strudelCode
      ? state.strudelCode.replace(/setcpm\([^)]+\)/u, `setcpm(${bpm}/4)`)
      : LOCAL_GENRE_PATCHES.disco!.strudelCode.replace("122/4", `${bpm}/4`);
    return {
      transcript: prompt,
      bpm,
      intent: { action: "compose.set_tempo", bpm, detail: `Tempo set to ${bpm} BPM` },
      strudelCode: updatedCode,
    };
  }

  if (lower.includes("faster")) {
    const bpm = Math.min(200, state.bpm + 10);
    const updatedCode = state.strudelCode
      ? state.strudelCode.replace(/setcpm\([^)]+\)/u, `setcpm(${bpm}/4)`)
      : LOCAL_GENRE_PATCHES.disco!.strudelCode.replace("122/4", `${bpm}/4`);
    return {
      transcript: prompt,
      bpm,
      intent: { action: "compose.set_tempo", bpm, detail: `Bumped tempo to ${bpm} BPM` },
      strudelCode: updatedCode,
    };
  }

  if (lower.includes("slower")) {
    const bpm = Math.max(60, state.bpm - 10);
    const updatedCode = state.strudelCode
      ? state.strudelCode.replace(/setcpm\([^)]+\)/u, `setcpm(${bpm}/4)`)
      : LOCAL_GENRE_PATCHES.disco!.strudelCode.replace("122/4", `${bpm}/4`);
    return {
      transcript: prompt,
      bpm,
      intent: { action: "compose.set_tempo", bpm, detail: `Slowed tempo to ${bpm} BPM` },
      strudelCode: updatedCode,
    };
  }

  // Visual morph shortcuts
  if (lower.includes("tunnel")) {
    return {
      transcript: prompt,
      intent: { action: "visuals.morph", detail: "Switched 3D world to Neon Tunnel" },
      strudelCode: state.strudelCode,
      visuals: { archetype: "neon_tunnel" },
    };
  }
  if (lower.includes("nebula")) {
    return {
      transcript: prompt,
      intent: { action: "visuals.morph", detail: "Switched 3D world to Cosmic Nebula" },
      strudelCode: state.strudelCode,
      visuals: { archetype: "cosmic_nebula" },
    };
  }
  if (lower.includes("horizon") || lower.includes("ocean") || lower.includes("wave")) {
    return {
      transcript: prompt,
      intent: { action: "visuals.morph", detail: "Switched 3D world to Liquid Horizon" },
      strudelCode: state.strudelCode,
      visuals: { archetype: "liquid_horizon" },
    };
  }
  if (lower.includes("grid") || lower.includes("monolith")) {
    return {
      transcript: prompt,
      intent: { action: "visuals.morph", detail: "Switched 3D world to Wireframe Grid" },
      strudelCode: state.strudelCode,
      visuals: { archetype: "wireframe_grid" },
    };
  }
  if (lower.includes("lounge")) {
    return {
      transcript: prompt,
      intent: { action: "visuals.morph", detail: "Switched 3D world to Velvet Lounge" },
      strudelCode: state.strudelCode,
      visuals: { archetype: "velvet_lounge" },
    };
  }

  // Fallback in local mode: kick off disco if blank, otherwise note local mode tip
  if (!state.strudelCode) {
    return {
      transcript: prompt,
      ...LOCAL_GENRE_PATCHES.disco!,
      intent: {
        action: "compose.local_starter",
        genre: "nu-disco",
        bpm: 122,
        detail: "Local Demo Mode — add Gemini API key for infinite genres & humming!",
      },
    };
  }

  return {
    transcript: prompt,
    intent: {
      action: "system.noop",
      detail: "Local Demo Mode: try 'disco', 'liquid dnb', 'phonk', 'afrobeats', 'house', 'synthwave', 'ambient', or add your Gemini API key.",
    },
    strudelCode: state.strudelCode,
  };
}

export function createLiveCoderClient(initial: {
  apiKey?: string;
  model?: string;
  sessionCap?: number;
} = {}): LiveCoderClient {
  let apiKey = (initial.apiKey ?? "").trim();
  let model = (initial.model ?? GEMINI_DEFAULTS.model).trim() || GEMINI_DEFAULTS.model;
  let lastRequestMs = 0;

  const stats: UsageStats = {
    geminiRequests: 0,
    localRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    thoughtsTokens: 0,
    estimatedUsd: 0,
    lastLatencyMs: 0,
    sessionCap: initial.sessionCap ?? USAGE_GUARDRAILS.defaultSessionCap,
  };

  function getCooldownRemainingMs(): number {
    const elapsed = performance.now() - lastRequestMs;
    return Math.max(0, Math.ceil(USAGE_GUARDRAILS.minIntervalMs - elapsed));
  }

  function assertGuardrails(): void {
    const cooldown = getCooldownRemainingMs();
    if (cooldown > 0) {
      throw new Error(`Cooldown active (${(cooldown / 1000).toFixed(1)}s) — protecting your quota.`);
    }
    if (stats.geminiRequests >= stats.sessionCap) {
      throw new Error(
        `Session cap reached (${stats.sessionCap} Gemini requests). Raise cap in Settings if you want to keep jamming.`
      );
    }
  }

  async function callGemini(
    state: SessionState,
    userParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>
  ): Promise<GeminiLiveCodeResponse> {
    assertGuardrails();
    lastRequestMs = performance.now();
    const startMs = performance.now();

    const ai = new GoogleGenAI({ apiKey });
    const stateJson = JSON.stringify(compactSessionPayload(state));

    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            { text: `CURRENT_SESSION_JSON:\n${stateJson}` },
            ...userParts,
          ],
        },
      ],
      config: {
        systemInstruction: HELIUM_PRODUCER_SYSTEM_PROMPT,
        responseMimeType: "application/json",
        responseSchema: HELIUM_RESPONSE_SCHEMA,
        maxOutputTokens: USAGE_GUARDRAILS.maxOutputTokens,
        temperature: GEMINI_DEFAULTS.temperature,
        thinkingConfig: {
          thinkingLevel: GEMINI_DEFAULTS.thinkingLevel as never,
        },
      },
    });

    const latencyMs = Math.round(performance.now() - startMs);
    const usage = response.usageMetadata;
    const inTok = usage?.promptTokenCount ?? 0;
    const outTok = usage?.candidatesTokenCount ?? 0;
    const thoughtsTok = (usage as { thoughtsTokenCount?: number } | undefined)?.thoughtsTokenCount ?? 0;

    stats.geminiRequests += 1;
    stats.inputTokens += inTok;
    stats.outputTokens += outTok;
    stats.thoughtsTokens += thoughtsTok;
    stats.estimatedUsd = estimateUsageUsd(stats.inputTokens, stats.outputTokens, stats.thoughtsTokens);
    stats.lastLatencyMs = latencyMs;

    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason === "MAX_TOKENS") {
      throw new Error("Helium hit MAX_TOKENS mid-JSON. Try a shorter request.");
    }

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new Error("Empty response from Gemini.");
    }

    const parsed = JSON.parse(rawText) as GeminiLiveCodeResponse;
    if (typeof parsed.strudelCode !== "string" || !parsed.intent?.action) {
      throw new Error("Malformed JSON returned by Gemini.");
    }
    return parsed;
  }

  async function sendAudioClip(
    clip: RecordedClip,
    state: SessionState
  ): Promise<GeminiLiveCodeResponse> {
    if (clip.durationSec > USAGE_GUARDRAILS.maxClipSeconds + 1) {
      throw new Error(`Audio clip exceeded ${USAGE_GUARDRAILS.maxClipSeconds}s cap.`);
    }
    if (clip.sizeBytes > USAGE_GUARDRAILS.maxClipBytes) {
      throw new Error("Audio clip exceeded 2MB guardrail.");
    }

    if (!apiKey) {
      stats.localRequests += 1;
      return {
        transcript: `[voice clip ${clip.durationSec.toFixed(1)}s — add Gemini API key for live audio]`,
        intent: {
          action: "system.noop",
          detail: "Add your Gemini API key in Settings to hear your voice/humming with Helium!",
        },
        strudelCode: state.strudelCode,
      };
    }

    const base64 = await blobToBase64(clip.blob);
    const mimeType = normalizeAudioMimeType(clip.mimeType);
    return callGemini(state, [
      {
        text: "Listen to this audio clip (speech, humming, or singing) and return the updated live Strudel code + 3D visual directives.",
      },
      {
        inlineData: {
          mimeType,
          data: base64,
        },
      },
    ]);
  }

  async function sendTextPrompt(
    prompt: string,
    state: SessionState
  ): Promise<GeminiLiveCodeResponse> {
    const trimmed = prompt.trim().slice(0, USAGE_GUARDRAILS.maxTextPromptChars);
    if (!trimmed) {
      return {
        transcript: "",
        intent: { action: "system.noop", detail: "Empty prompt" },
        strudelCode: state.strudelCode,
      };
    }

    if (!apiKey) {
      stats.localRequests += 1;
      return parseLocalDemoCommand(trimmed, state);
    }

    return callGemini(state, [
      {
        text: `USER_REQUEST: ${trimmed}`,
      },
    ]);
  }

  return {
    sendAudioClip,
    sendTextPrompt,
    getUsageStats: () => ({ ...stats }),
    getCooldownRemainingMs,
    setConfig(config) {
      if (config.apiKey !== undefined) apiKey = config.apiKey.trim();
      if (config.model !== undefined && config.model.trim()) model = config.model.trim();
      if (config.sessionCap !== undefined && config.sessionCap > 0) {
        stats.sessionCap = Math.round(config.sessionCap);
      }
    },
    hasApiKey: () => apiKey.length > 0,
  };
}

/**
 * Superstudio Upgrade Modules (Upgrades 1–4) for Disco Live Coder x YuE2-RS-FTW-4.6B
 * 1. Self-Listening Producer (MixLens AI Critique)
 * 2. True Hybrid Stem Engine (Neural Stems + Live-Coded Strudel on one Master Clock)
 * 3. Zero-Button Couch Conductor (Beat-Quantized Natural Speech -> Studio Intent)
 * 4. Hum / Beatbox -> Full Studio Band (SheetSage2 Audio-to-ABC-Score -> YuE2 Cover)
 */

export interface MixLensSummary {
  rawOutput: string;
  integratedLufs?: number;
  truePeakDb?: number;
  genre?: string;
  key?: string;
  recommendations: string[];
}

export interface HybridStemOptions {
  bpm: number;
  bars: number;
  slug: string;
  muteAiDrums?: boolean;
  liveKickPattern?: string;
  vocalGain?: number;
  otherGain?: number;
  bassGain?: number;
}

export type CouchAction =
  | { type: "scene" | "save_scene"; name: string }
  | { type: "undo" | "redo" }
  | { type: "mute_layer"; layer: "drums" | "bass" | "vocals" | "chords"; bars?: number }
  | { type: "set_bpm"; bpm: number }
  | { type: "nudge_bpm"; delta: number }
  | { type: "record_vocals"; bars: number }
  | { type: "switch_visual"; theme: string }
  | { type: "generate_yue2"; prompt: string }
  | { type: "hush" }
  | { type: "play" }
  | { type: "unknown"; transcript: string };

/**
 * Parses MixLens `--ai` text output into actionable producer recommendations.
 */
export function parseMixLensCritique(rawOutput: string, genre?: string, key?: string): MixLensSummary {
  const lufsMatch = rawOutput.match(/(-?\d+(?:\.\d+)?)\s*LUFS/i);
  const peakMatch = rawOutput.match(/(?:true\s*peak|peak)[^\-\d]*(-?\d+(?:\.\d+)?)\s*dB/i);
  const integratedLufs = lufsMatch ? Number(lufsMatch[1]) : undefined;
  const truePeakDb = peakMatch ? Number(peakMatch[1]) : undefined;

  const recommendations: string[] = [];
  if (integratedLufs !== undefined) {
    if (integratedLufs < -14) {
      recommendations.push(`Mix is quiet (${integratedLufs} LUFS) — push bus limiter or increase stem gain.`);
    } else if (integratedLufs > -6) {
      recommendations.push(`Mix is over-compressed (${integratedLufs} LUFS) — back off master gain for punch.`);
    }
  }
  if (truePeakDb !== undefined && truePeakDb > -0.3) {
    recommendations.push(`True peak hot (${truePeakDb} dBTP) — engage -1 dB brickwall ceiling before TV/DAW export.`);
  }
  if (/mud|boomy|low[- ]end/i.test(rawOutput)) {
    recommendations.push("Detected low-end buildup — apply .hpf(160) on vocal/other stems to clear sub headroom.");
  }
  if (/narrow|mono/i.test(rawOutput)) {
    recommendations.push("Stereo image narrow — add subtle .pan(sine.range(-0.25, 0.25).slow(4)) and .room(0.35).");
  }
  if (recommendations.length === 0) {
    recommendations.push("Mix balance within target bounds — ready for live performance and TV broadcast.");
  }

  return { rawOutput, integratedLufs, truePeakDb, genre, key, recommendations };
}

/**
 * Generates clock-locked Strudel code uniting neural YuE2 stems with live-coded drums.
 */
export function buildHybridStrudelCode(opts: HybridStemOptions): string {
  const bpm = Math.max(60, Math.min(220, Math.round(opts.bpm)));
  const bars = Math.max(1, Math.round(opts.bars));
  const voxGain = opts.vocalGain ?? 0.88;
  const otherGain = opts.otherGain ?? 0.62;
  const bassGain = opts.bassGain ?? 0.68;
  const kick = opts.liveKickPattern ?? 's("bd*4").gain(0.92)';

  const layers: string[] = [
    `  // Neural YuE2 vocal/center stem locked to ${bars}-bar grid`,
    `  s("yue2_vox:0").loopAt(${bars}).hpf(180).room(0.28).gain(${voxGain}),`,
    `  // Neural YuE2 stereo harmonic bed`,
    `  s("yue2_other:0").loopAt(${bars}).hpf(140).gain(${otherGain}),`,
  ];

  if (!opts.muteAiDrums) {
    layers.push(`  // Neural YuE2 sub/bass foundation`);
    layers.push(`  s("yue2_bass:0").loopAt(${bars}).lpf(220).gain(${bassGain}),`);
  } else {
    layers.push(`  // Live-coded Strudel drums replacing AI drums on master clock`);
    layers.push(`  ${kick},`);
    layers.push(`  s("~ cp ~ cp").gain(0.76),`);
    layers.push(`  s("hh*8").swing(4).gain(0.38),`);
  }

  return [
    `// Hybrid Neural + Live-Coded Arrangement (${opts.slug})`,
    `setcpm(${bpm}/4)`,
    `stack(`,
    ...layers,
    `)`,
  ].join("\n");
}

/**
 * Parses zero-button couch speech into beat-quantized studio commands.
 */
export function parseCouchConductorCommand(transcript: string, currentBpm = 124): CouchAction {
  const t = transcript.trim().toLowerCase().replace(/[.!?]+$/, "");
  if (t === "undo" || t === "redo") return { type: t };
  const slot = t.match(/^(scene|save as)\s+(.+)$/);
  if (slot) {
    const name = slot[2]!.trim();
    const index = ["one", "two", "three", "four"].indexOf(name);
    return { type: slot[1] === "scene" ? "scene" : "save_scene", name: index < 0 ? name : String(index + 1) };
  }
  if (!t) return { type: "unknown", transcript };

  if (/^(stop|hush|silence|pause)( the music)?$/.test(t)) return { type: "hush" };
  if (/^(play|resume|drop it|go)( the music)?$/.test(t)) return { type: "play" };

  const recMatch = t.match(/record.*?(?:vocal|sing|hum|voice).*?(\d+)\s*bar/);
  if (recMatch || /\b(count me in|record my vocal|record vocals)\b/.test(t)) {
    return { type: "record_vocals", bars: recMatch ? Number(recMatch[1]) : 4 };
  }

  // Keep creative prompts containing tempo or instrument hints on the composing path.
  if (/\b(generate|make|create|compose|give me)\b/.test(t) && !/^make (it|that) \d+\s*bpm$/.test(t)) {
    return { type: "generate_yue2", prompt: transcript.trim() };
  }
  const bpmExact = t.match(/^(?:(?:set |change )?(?:the )?(?:bpm|tempo|speed)(?: it)?(?: up| down)?(?: to)? |make (?:it|that) |set (?:it )?to )?(\d{2,3})\s*(?:bpm|beats per minute)?$/);
  if (bpmExact) {
    return { type: "set_bpm", bpm: Math.max(60, Math.min(220, Number(bpmExact[1]))) };
  }
  if (/\b(faster|speed up|energy up)\b/.test(t)) return { type: "nudge_bpm", delta: 6 };
  if (/\b(slower|slow down|chill)\b/.test(t)) return { type: "nudge_bpm", delta: -6 };

  const muteMatch = t.match(/\b(?:cut|mute|drop out|kill)\s+(?:the\s+)?(drums|bass|vocals|chords)(?:.*?(\d+)\s*bar)?/);
  if (muteMatch) {
    return {
      type: "mute_layer",
      layer: muteMatch[1] as "drums" | "bass" | "vocals" | "chords",
      bars: muteMatch[2] ? Number(muteMatch[2]) : undefined,
    };
  }

  const visMatch = t.match(/\b(?:visuals?|world|room|tv)\s+(?:to\s+|like\s+)?(.+)$/);
  if (visMatch && visMatch[1]) {
    return { type: "switch_visual", theme: visMatch[1].trim() };
  }

  return { type: "unknown", transcript: `${transcript.trim()} (bpm=${currentBpm})` };
}

/**
 * Builds a YuE2 /synth payload seeded with a transcribed ABC score from a couch hum.
 */
export function buildCoverFromScorePayload(
  abcScore: string,
  style: string,
  lyrics: string,
  maxDuration = 120
): Record<string, unknown> {
  return {
    style,
    lyrics,
    score: abcScore,
    cot: "full",
    max_duration: maxDuration,
  };
}

export type DjTransitionType = "none" | "hpf_snare_roll" | "tape_stop" | "fakeout_drop" | "riser_cut";

export interface DjFusionMovement {
  id: string;
  label?: string;
  style?: string;
  lyrics?: string;
  wavPath?: string;
  bars: number;
  targetDuration?: number;
  seed?: number;
  entryMinSec?: number;
  transitionIn?: DjTransitionType;
}

export interface DjFusionRecipe {
  slug: string;
  bpm: number;
  key: string;
  movements: DjFusionMovement[];
  mashupClimax: boolean;
  stripDownOutro: boolean;
  autoImportToStrudel?: boolean;
}

/**
 * Builds a validated Multi-Pass Beat-Locked DJ Fusion recipe for POST /api/yue2/fusion.
 * Each movement is synthesized with a 100% pure genre style prompt so genres never dilute
 * each other, then beat-locked and joined with real studio DJ transitions.
 */
export function buildDjFusionRecipe(opts: {
  slug: string;
  bpm: number;
  key?: string;
  movements: DjFusionMovement[];
  mashupClimax?: boolean;
  stripDownOutro?: boolean;
  autoImportToStrudel?: boolean;
}): DjFusionRecipe {
  const bpm = Math.max(70, Math.min(200, Math.round(opts.bpm)));
  const key = (opts.key ?? "F minor").trim() || "F minor";
  const slug =
    opts.slug
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "dj-fusion";

  const movements = opts.movements.map((m, idx) => ({
    ...m,
    id: m.id || `m${idx + 1}`,
    bars: Math.max(4, Math.round(m.bars)),
    transitionIn: idx === 0 ? "none" : (m.transitionIn ?? "hpf_snare_roll"),
  }));

  return {
    slug,
    bpm,
    key,
    movements,
    mashupClimax: opts.mashupClimax ?? true,
    stripDownOutro: opts.stripDownOutro ?? true,
    autoImportToStrudel: opts.autoImportToStrudel ?? true,
  };
}

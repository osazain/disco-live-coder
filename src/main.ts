import "./style.css";
import { createLiveAudioEngine } from "./audio/engine";
import { createVocalRecorder } from "./audio/vocalRecorder";
import {
  encodeStereoWav,
  exportSessionToMidi,
  exportSessionToStrudelFile,
  slugifyFilename,
  triggerFileDownload,
} from "./export/dawExport";
import { createLiveCoderClient } from "./gemini/client";
import { GEMINI_DEFAULTS, USAGE_GUARDRAILS } from "./gemini/schema";
import { LIVE_SCENE } from "./live/scene";
import { parseCouchConductorCommand } from "./audio/yue2Superstudio";
import { beginCapture } from "./audio/performCapture";
import { createMidiInput } from "./audio/midiInput";
import { applyLiveCodeResponse, createBlankSessionState, snapshot, saveScene, queueScene, commitScene, travelHistory } from "./state/reducer";
import type { GeminiLiveCodeResponse, SessionState } from "./types/session";
import { createHudController, type SavedFavorite } from "./ui/hud";
import { createStageController } from "./visuals/stage";
import {
  createTvBroadcaster,
  type RemoteCommand,
  type TvOverlayMode,
} from "./stream/tvBroadcaster";
import { createVoiceCapture, type RecordedClip } from "./voice/capture";

const STORAGE_KEY = "disco_live_coder_settings_v2";
const FAVORITES_KEY = "disco_live_coder_favorites_v1";

interface StoredFavorite extends SavedFavorite {
  response: GeminiLiveCodeResponse;
}

function loadFavorites(): StoredFavorite[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredFavorite[];
      if (Array.isArray(parsed)) return parsed.slice(0, 12);
    }
  } catch {
    // ignore
  }
  return [];
}

function saveFavorites(list: StoredFavorite[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    // ignore
  }
}

interface StoredSettings {
  apiKey: string;
  model: string;
  sessionCap: number;
  sensitivity: number;
  autoDuck: boolean;
}

function loadSettings(): StoredSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredSettings>;
      return {
        apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
        model:
          typeof parsed.model === "string" && parsed.model.trim()
            ? parsed.model
            : GEMINI_DEFAULTS.model,
        sessionCap:
          typeof parsed.sessionCap === "number" && parsed.sessionCap >= 5
            ? parsed.sessionCap
            : USAGE_GUARDRAILS.defaultSessionCap,
        sensitivity:
          typeof parsed.sensitivity === "number" && parsed.sensitivity >= 0.01
            ? parsed.sensitivity
            : 0.045,
        autoDuck: parsed.autoDuck !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    apiKey: "",
    model: GEMINI_DEFAULTS.model,
    sessionCap: USAGE_GUARDRAILS.defaultSessionCap,
    sensitivity: 0.045,
    autoDuck: true,
  };
}

function saveSettings(settings: StoredSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

const sessionStartMs = performance.now();
function elapsedTimestamp(): string {
  return `${((performance.now() - sessionStartMs) / 1000).toFixed(2)}s`;
}

const canvas = document.querySelector<HTMLCanvasElement>("#stage-canvas");
const hudRoot = document.querySelector<HTMLElement>("#hud-root");

if (!canvas || !hudRoot) {
  throw new Error("Missing #stage-canvas or #hud-root in index.html");
}

let settings = loadSettings();
let state = createBlankSessionState();
let busy = false;
let latestLiveScene: GeminiLiveCodeResponse = LIVE_SCENE;
let favorites = loadFavorites();

function snapshotCurrentAsResponse(summary = "Restored groove"): GeminiLiveCodeResponse {
  return {
    ...snapshot(state),
    transcript: summary,
    intent: {
      action: "session.restore",
      genre: state.genre,
      key: state.key,
      bpm: state.bpm,
      detail: `${state.genre} @ ${state.bpm} BPM (${state.key})`,
    },
    genre: state.genre,
    key: state.key,
    bpm: state.bpm,
    strudelCode: state.strudelCode,
    visualCode: state.visualCode,
    visuals: { ...state.visuals },
  };
}

function syncHistoryHud(): void {
  hud.setHistoryState(state.undoStack.length > 0, state.redoStack.length > 0);
}

const audio = createLiveAudioEngine();
const vocalRecorder = createVocalRecorder();
const stage = createStageController();
const client = createLiveCoderClient({
  apiKey: settings.apiKey,
  model: settings.model,
  sessionCap: settings.sessionCap,
});
const hud = createHudController();

function handleRemoteCommand(command: RemoteCommand): void {
  switch (command.cmd) {
    case "cycle-overlay": {
      const order: TvOverlayMode[] = ["stream", "code", "cinema"];
      const idx = order.indexOf(tvBroadcaster.getOverlayMode());
      const next = order[(idx + 1) % order.length] ?? "stream";
      tvBroadcaster.setOverlayMode(next);
      hud.setTvOverlayMode(next);
      break;
    }
    case "set-overlay": {
      const val = command.value;
      if (val === "stream" || val === "code" || val === "cinema") {
        tvBroadcaster.setOverlayMode(val);
        hud.setTvOverlayMode(val);
      }
      break;
    }
    case "toggle-play": {
      if (audio.isPlaying()) {
        hush();
        tvBroadcaster.showToast("🔇 HUSHED", "Press PLAY / SPACE to resume", "#fbbf24");
        tvBroadcaster.broadcastRemoteState();
        hud.setStatus("Hushed from remote.");
      } else if (state.strudelCode) {
        void audio.evaluateCode(state.strudelCode, state.bpm).then(() => {
          tvBroadcaster.showToast("▶ BACK LIVE", `${state.genre} · ${state.bpm} BPM`, "#34d399");
          tvBroadcaster.broadcastRemoteState();
          hud.setStatus(`Resumed: ${state.genre} @ ${state.bpm} BPM`);
        });
      }
      break;
    }
    case "vibe": {
      if (typeof command.value === "string" && command.value.trim()) {
        void handleText(command.value.trim());
      }
      break;
    }
    case "reload-live-scene": {
      void applyResponse(latestLiveScene, "audio.swap", "gemini");
      break;
    }
    case "undo": {
      void handleUndo();
      break;
    }
    case "redo": {
      void handleRedo();
      break;
    }
    case "bpm-delta": {
      const delta = typeof command.value === "number" ? command.value : 0;
      if (!delta || !state.strudelCode) break;
      const nextBpm = Math.min(200, Math.max(60, state.bpm + delta));
      const updatedCode = /setcpm\([^)]+\)/u.test(state.strudelCode)
        ? state.strudelCode.replace(/setcpm\([^)]+\)/u, `setcpm(${nextBpm}/4)`)
        : `setcpm(${nextBpm}/4)\n${state.strudelCode}`;
      void applyResponse(
        {
          ...snapshotCurrentAsResponse(`Tempo nudged to ${nextBpm} BPM`),
          bpm: nextBpm,
          strudelCode: updatedCode,
          intent: {
            action: "compose.set_bpm",
            genre: state.genre,
            bpm: nextBpm,
            detail: `${nextBpm} BPM`,
          },
        },
        "audio.swap",
        "local"
      );
      break;
    }
    case "volume": {
      const vol = typeof command.value === "number" ? command.value : 1;
      audio.setMasterVolume(vol);
      tvBroadcaster.showToast(
        `🔊 MASTER VOLUME: ${Math.round(vol * 100)}%`,
        "Adjusted via remote",
        "#60a5fa"
      );
      break;
    }
    case "save-favorite": {
      handleSaveFavorite();
      break;
    }
    case "toggle-record-wav": {
      handleToggleRecordWav();
      break;
    }
    case "toggle-record-vocal": {
      void handleToggleRecordVocal();
      break;
    }
    case "record-vocal-bars": {
      const bars = Math.min(32, Math.max(1, Number(command.bars ?? command.value ?? 4)));
      const countInBars = Math.min(4, Math.max(0, Number(command.countInBars ?? 1)));
      void handleTimedVocalRecord(bars, countInBars);
      break;
    }
    case "export-midi": {
      handleExportMidi();
      break;
    }
    case "merge-clip": {
      const payload = typeof command.value === "object" && command.value ? command.value : null;
      const clip = typeof payload?.clip === "string" ? payload.clip : (typeof command.value === "string" ? command.value : "");
      const mode = typeof payload?.mode === "string" ? payload.mode : "perform";
      const summary = typeof payload?.summary === "string" ? payload.summary : clip.slice(0, 42);
      if (clip) {
        mergeClip(clip);
        const icon = mode === "beatbox" ? "🥁" : "🎤";
        const label = mode === "beatbox" ? "PHONE BEATBOX QUEUED" : "PHONE HUM QUEUED";
        tvBroadcaster.showToast(`${icon} ${label}`, `${summary} (lands next bar)`, "#34d399");
        stage.setLiveTypography({
          songTitle: label,
          genre: state.genre,
          bpm: state.bpm,
          sections: state.sections,
          lyrics: [summary],
          lastSummary: summary,
        });
        hud.setStatus(`${icon} Queued phone ${mode}: ${summary}`);
      }
      break;
    }
    case "scene": {
      const name = typeof command.value === "string" ? command.value.trim().toLowerCase() : "";
      if (name) {
        const next = queueScene(state, name);
        if (next === state) {
          tvBroadcaster.showToast(`⚠ SCENE EMPTY: ${name.toUpperCase()}`, "Tap Save first", "#fbbf24");
          hud.setStatus(`Empty scene ${name}. Tap Save first.`, "warn");
        } else {
          void launch(next, true);
          tvBroadcaster.showToast(`🎛 SCENE QUEUED: ${name.toUpperCase()}`, "Landing on next bar", "#00e5ff");
        }
      }
      break;
    }
    case "save-scene": {
      const name = typeof command.value === "string" ? command.value.trim().toLowerCase() : "drop";
      if (name) {
        state = saveScene(state, name);
        syncHistoryHud();
        tvBroadcaster.showToast(`💾 SAVED SCENE: ${name.toUpperCase()}`, "Instant recall from Phone or TV", "#fbbf24");
        hud.setStatus(`Saved scene ${name}`);
      }
      break;
    }
    default:
      break;
  }
}

const tvBroadcaster = createTvBroadcaster({
  stageCanvas: canvas,
  ensureAudioReady: () => audio.init(),
  getAudioStream: () => audio.getBroadcastAudioStream(),
  getAudioMeter: () => audio.getMeterSnapshot(),
  onConnected: () => {
    if (!audio.isPlaying()) {
      audio.playStudioChime();
    }
    tvBroadcaster.showToast(
      "⚡ DISCO LIVE CODER READY",
      "LEFT/RIGHT: Overlay · 1-8: Vibes · 9: Undo · 0: Stats",
      "#34d399"
    );
  },
  onRemoteCommand: handleRemoteCommand,
  onStatus: (msg) => hud.setStatus(msg),
});
audio.onBroadcastAudioStreamChange((nextStream) => {
  tvBroadcaster.replaceAudioStream(nextStream);
});

stage.mount(canvas, state.visuals);
tvBroadcaster.setSession(state);

async function applyResponse(
  response: GeminiLiveCodeResponse,
  eventType: "voice.prompt" | "text.prompt" | "audio.swap",
  sourceOverride?: "gemini" | "local" | "system",
  target = applyLiveCodeResponse(state, response),
  scheduled = false
): Promise<void> {
  if (!scheduled && state.queuedScene && !target.queuedScene) audio.cancelScene();
  const playback = transportVersion;
  const prevRevision = state.revision;
  const prevVisualRevision = state.visualRevision;
  state = target;
  syncHistoryHud();
  tvBroadcaster.setSession(state);
  hud.renderSession(state);
  hud.renderUsage(client.getUsageStats(), client.hasApiKey());

  tvBroadcaster.showToast(
    `⚡ ${state.genre.toUpperCase()} · ${state.bpm} BPM`,
    `${state.key} · ${response.intent.detail ?? response.transcript}`,
    state.visuals.palette[0]
  );

  const streamEv = {
    t: elapsedTimestamp(),
    event: eventType,
    source: sourceOverride ?? (client.hasApiKey() ? "gemini" : "local"),
    transcript: response.transcript,
    intent: response.intent,
  } as const;
  hud.pushEvent(streamEv);
  tvBroadcaster.pushEvent(streamEv);

  stage.updateVisuals(state.visuals);
  stage.setLiveTypography({
    songTitle: state.songTitle,
    genre: state.genre,
    bpm: state.bpm,
    sections: state.sections,
    lyrics: state.lyrics,
    lastSummary: state.lastSummary,
  });

  // Hot-swap on-the-fly 3D world code if updated
  if (state.visualRevision !== prevVisualRevision) {
    const vRes = stage.evaluateVisualCode(state.visualCode);
    if (vRes.ok) {
      stage.triggerTransitionPulse(1.25);
    } else {
      hud.pushEvent({
        t: elapsedTimestamp(),
        event: "system.info",
        source: "system",
        transcript: "3D world code hiccup — kept previous world running smoothly.",
        note: vRes.error,
      });
      hud.setStatus(`3D eval error (auto-protected): ${vRes.error ?? "unknown"}`, "warn");
    }
  }

  // Hot-swap live Strudel audio code if updated
  if (!scheduled && (state.revision !== prevRevision || response.intent.action === "compose.clear")) {
    if (state.sampleUrls.length > 0) {
      await audio.loadSampleUrls(state.sampleUrls);
      if (playback !== transportVersion || state.revision !== target.revision) return;
    }
    const resetClock = state.sections.length > 0 && response.sections !== undefined;
    const evalResult = await audio.evaluateCode(state.strudelCode, state.bpm, resetClock);
    if (evalResult.ok) {
      stage.triggerTransitionPulse(1.0);
      hud.setStatus(
        state.strudelCode
          ? `Live: ${state.genre} @ ${state.bpm} BPM (${state.key})`
          : "Blank canvas — ready for your next idea."
      );
    } else {
      hud.pushEvent({
        t: elapsedTimestamp(),
        event: "system.info",
        source: "system",
        transcript: evalResult.rolledBack
          ? "Audio syntax hiccup — smoothly kept previous groove playing."
          : "Could not evaluate generated Strudel pattern.",
        note: evalResult.error,
      });
      hud.setStatus(`Audio eval error (auto-protected): ${evalResult.error ?? "unknown"}`, "warn");
    }
  }
}

let transportVersion = 0;
function hush() {
  transportVersion++;
  audio.stop();
  state = { ...state, queuedScene: null };
  midi.cancel();
  tvBroadcaster.broadcastRemoteState();
}

function routeLocal(text: string, event: "voice.prompt" | "text.prompt"): boolean {
  const action = parseCouchConductorCommand(text, state.bpm);
  const edit = (strudelCode: string, bpm = state.bpm) => {
    void applyResponse({ transcript: text, intent: { action: action.type }, strudelCode, bpm }, event, "local");
  };
  switch (action.type) {
    case "undo": void handleUndo(); break;
    case "redo": void handleRedo(); break;
    case "hush": hush(); hud.setStatus("Hushed"); break;
    case "play":
      if (!audio.isPlaying() && state.strudelCode) void audio.evaluateCode(state.strudelCode, state.bpm);
      else if (!state.strudelCode) hud.setStatus("No pattern yet");
      break;
    case "save_scene":
      state = saveScene(state, action.name);
      syncHistoryHud();
      hud.setStatus("Saved scene " + action.name);
      break;
    case "scene": {
      const next = queueScene(state, action.name);
      if (next === state) hud.setStatus("Empty scene. Use save as <name> first.", "warn");
      else void launch(next, true);
      break;
    }
    case "set_bpm":
    case "nudge_bpm": {
      const bpm = Math.min(200, Math.max(60, action.type === "set_bpm" ? action.bpm : state.bpm + action.delta));
      const code = state.strudelCode.replace(/\bset(?:cpm|cps)\s*\([^)]*\)/gi, "");
      edit(code.trim() ? `setcpm(${bpm}/4)\n${code.trim()}` : "", bpm);
      break;
    }
    case "mute_layer": {
      if (!state.strudelCode) { hud.setStatus("No layers yet"); break; }
      // Filter resolved Strudel events so nested arrangements and named patterns survive.
      const test = {
        bass: "/bass|sub/i.test(v.s) || Number(v.note) < 48 || /^[a-g][#b]?[012]$/i.test(v.note)",
        drums: "/^(bd|sd|hh|oh|cp|kick|snare|hat|drum|perc|rim|tom|crash)/i.test(v.s)",
        vocals: "/vox|vocal|voice/i.test(v.s)",
        chords: "/chord|piano|pad|keys/i.test(v.s) || v.chord != null",
      }[action.layer];
      const until = action.bars ? `Number(h.part.begin) >= ${Math.ceil(audio.position()) + action.bars} || ` : "";
      edit(`all(p => p.filterHaps(h => { const v = h.value; return ${until}!(${test}); }))\n${state.strudelCode}`);
      break;
    }
    case "record_vocals": void handleTimedVocalRecord(Math.min(32, Math.max(1, action.bars)), 1); break;
    default: return false;
  }
  return true;
}

async function launch(next: SessionState, restart: boolean) {
  const queued = next.queuedScene;
  const scene = queued?.snapshot;
  if (!scene) return;
  audio.cancelScene();
  state = next;
  hud.setStatus("Queued " + queued.name);
  const publish = (scheduled: boolean) => {
    if (state.queuedScene !== queued) return;
    const target = commitScene(state);
    void applyResponse({ transcript: queued.name, intent: { action: "scene" }, strudelCode: scene.strudelCode },
      "audio.swap", "local", target, scheduled);
  };
  if (!audio.isPlaying()) return publish(false);
  try {
    if (scene.sampleUrls.length) await audio.loadSampleUrls(scene.sampleUrls);
    if (state.queuedScene !== queued) return;
    await audio.scheduleScene(scene.strudelCode, scene.bpm, restart, () => publish(true));
  } catch {
    if (state.queuedScene !== queued) return;
    state = { ...state, queuedScene: null };
    hud.setStatus("Could not queue scene. Previous groove retained.", "warn");
  }
}

function mergeClip(clip: string) {
  if (!clip) { hud.setStatus("No notes or hits detected"); return; }
  const base = state.queuedScene?.snapshot ?? snapshot(state);
  const strudelCode = base.strudelCode
    ? `all(p => stack(p, ${clip}))\n${base.strudelCode}`
    : `setcpm(${base.bpm}/4)\n${clip}`;
  const queuedScene = { name: "Live take", snapshot: { ...base, strudelCode } };
  void launch({ ...state, queuedScene }, !!state.queuedScene && state.queuedScene.name !== "Live take");
}

async function transcribeLocally(clip: RecordedClip): Promise<string> {
  try {
    const decoder = new OfflineAudioContext(1, 1, 16000);
    const buffer = await decoder.decodeAudioData(await clip.blob.arrayBuffer());
    const mono = [buffer.getChannelData(0)];
    const body = encodeStereoWav(mono, mono, buffer.sampleRate);
    const result = await fetch("/api/couch/transcribe", {
      method: "POST", body: body.buffer as ArrayBuffer, headers: { "Content-Type": "audio/wav" },
      signal: AbortSignal.timeout(8000),
    });
    if (!result.ok) return "";
    const data = await result.json();
    const text = data.text ?? data.transcript ?? data;
    return typeof text === "string" ? text.trim() : "";
  } catch { return ""; }
}

async function handleClip(clip: RecordedClip): Promise<void> {
  hud.setStatus("Listening for local commands…");
  const started = transportVersion;
  const transcript = await transcribeLocally(clip);
  if (started !== transportVersion) return;
  if (transcript && routeLocal(transcript, "voice.prompt")) return;
  if (busy) {
    hud.setStatus("Still cooking previous request — skipping overlapping clip.", "warn");
    return;
  }
  busy = true;
  try {
    const playback = transportVersion;
    const response = await client.sendAudioClip(clip, state);
    if (playback !== transportVersion) return;
    await applyResponse(response, "voice.prompt");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    hud.setStatus(msg, "warn");
    hud.pushEvent({
      t: elapsedTimestamp(),
      event: "system.info",
      source: "system",
      transcript: msg,
    });
  } finally {
    busy = false;
  }
}

async function handleText(text: string): Promise<void> {
  if (routeLocal(text, "text.prompt")) return;
  if (busy) {
    hud.setStatus("Still cooking previous request...", "warn");
    return;
  }
  busy = true;
  hud.setStatus(client.hasApiKey() ? "Helium is cooking..." : "Running Local Demo command...");
  try {
    const playback = transportVersion;
    const response = await client.sendTextPrompt(text, state);
    if (playback !== transportVersion) return;
    await applyResponse(response, "text.prompt");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    hud.setStatus(msg, "error");
    hud.pushEvent({
      t: elapsedTimestamp(),
      event: "system.info",
      source: "system",
      transcript: msg,
    });
  } finally {
    busy = false;
  }
}

const voice = createVoiceCapture({
  onClipReady: (clip) => {
    void handleClip(clip);
  },
  onSpeechStateChange: (speaking) => {
    if (settings.autoDuck) {
      audio.setDucked(speaking);
    }
    hud.setMicState({
      couchActive: voice.isCouchModeActive(),
      speaking,
      pttRecording: !voice.isCouchModeActive() && speaking,
    });
  },
  onLevel: (rms, threshold) => {
    hud.setMicLevel(rms, threshold);
  },
  onAutoSleep: () => {
    hud.setMicState({ couchActive: false, speaking: false, pttRecording: false });
    hud.setStatus("Couch Mic auto-slept after 10 min of silence (quota protected).", "warn");
    hud.pushEvent({
      t: elapsedTimestamp(),
      event: "system.info",
      source: "system",
      transcript: "Couch Mic auto-slept after 10 minutes of silence.",
    });
  },
  onError: (message) => {
    hud.setStatus(`Mic error: ${message}`, "error");
  },
});
voice.setSensitivity(settings.sensitivity);

async function historyEdit(direction: "undo" | "redo") {
  const target = travelHistory(state, direction);
  if (target === state) return hud.setStatus("Nothing to " + direction, "warn");
  await applyResponse({ transcript: direction, intent: { action: direction }, strudelCode: target.strudelCode },
    "audio.swap", "local", target);
  tvBroadcaster.showToast(direction.toUpperCase(), target.genre, "#fbbf24");
}
const handleUndo = () => historyEdit("undo");
const handleRedo = () => historyEdit("redo");

// Free-running grid for the blank canvas, Strudel's audio clock during playback.
let idleStart = 0;
function position() {
  return audio.isPlaying() ? audio.position() : (performance.now() - idleStart) * state.bpm / 240000;
}
const midi = createMidiInput(position, msg => hud.setStatus(msg), mergeClip);
const piano = "awsedftgyujkolp";
let held: { key: string; finish: () => void } | undefined;
window.addEventListener("keydown", e => {
  if (e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const target = e.target as HTMLElement | null;
  if (target?.isContentEditable || target?.closest("input,textarea,select,[role=textbox]")) return;
  const key = e.key.toLowerCase();
  if (held) return;
  if (key === "m") {
    idleStart = performance.now();
    midi.arm();
  } else if (key === "h" || key === "b") {
    if (voice.isRecording() && !voice.isCouchModeActive()) return;
    const resume = voice.isCouchModeActive();
    if (resume) voice.stopCouchMode();
    midi.cancel();
    idleStart = performance.now();
    const playback = transportVersion;
    const finish = beginCapture(key === "h", state.key, position, msg => hud.setStatus(msg), clip => {
      if (playback === transportVersion) mergeClip(clip);
    });
    held = { key, finish: () => {
      finish();
      if (resume) void voice.startCouchMode();
    } };
  } else if (key.length === 1 && piano.includes(key)) midi.hit(60 + piano.indexOf(key));
});
function release() {
  held?.finish();
  held = undefined;
}
window.addEventListener("keyup", e => { if (e.key.toLowerCase() === held?.key) release(); });
window.addEventListener("blur", release);

function handleSaveFavorite(): void {
  if (!state.strudelCode) {
    hud.setStatus("Nothing playing to bookmark yet.", "warn");
    return;
  }
  const fav: StoredFavorite = {
    id: `fav_${Date.now()}`,
    label: `${state.genre} ${state.bpm}`,
    genre: state.genre,
    bpm: state.bpm,
    response: snapshotCurrentAsResponse(`Favorite: ${state.genre} @ ${state.bpm} BPM`),
  };
  favorites = [fav, ...favorites.filter((f) => f.label !== fav.label)].slice(0, 8);
  saveFavorites(favorites);
  hud.renderFavorites(favorites);
  tvBroadcaster.showToast("★ SAVED FAVORITE", `${fav.label} (${state.key})`, "#fbbf24");
  hud.setStatus(`Saved "${fav.label}" to Favorites!`);
}

function handleLoadFavorite(id: string): void {
  const fav = favorites.find((f) => f.id === id);
  if (!fav) return;
  void applyResponse(fav.response, "audio.swap", "local");
}

let timedVocalTimers: number[] = [];

function clearTimedVocalTimers(): void {
  for (const id of timedVocalTimers) window.clearTimeout(id);
  timedVocalTimers = [];
}

/**
 * Agent-triggered BPM-synced count-in + exact N-bar vocal take!
 * Flashes a 4-beat countdown on the TV, records for exact `bars`, auto-saves
 * to public/samples/vocals/take-N.wav, and reloads Strudel's vocal manifest.
 */
async function handleTimedVocalRecord(bars: number, countInBars = 1): Promise<void> {
  clearTimedVocalTimers();
  if (vocalRecorder.isRecording()) {
    await handleToggleRecordVocal();
  }
  await audio.init();

  const beatMs = 60_000 / Math.max(60, state.bpm);
  const countInBeats = countInBars * 4;
  const recordMs = bars * 4 * beatMs;

  if (countInBeats > 0) {
    for (let b = 0; b < countInBeats; b++) {
      const remaining = countInBeats - b;
      const tid = window.setTimeout(() => {
        tvBroadcaster.showToast(
          `🎤 COUNT-IN: ${remaining}...`,
          `Get ready to sing (${bars} bars @ ${state.bpm} BPM)`,
          "#fbbf24"
        );
        hud.setStatus(`Vocal count-in: ${remaining}...`);
      }, Math.round(b * beatMs));
      timedVocalTimers.push(tid);
    }
  }

  const startDelayMs = Math.round(countInBeats * beatMs);
  const startTid = window.setTimeout(() => {
    void handleToggleRecordVocal().then(() => {
      if (!vocalRecorder.isRecording()) return;
      tvBroadcaster.showToast(
        `🎤 SING NOW! (${bars} BARS)`,
        `Auto-saving at end of bar ${bars}`,
        "#f472b6"
      );
      const stopTid = window.setTimeout(() => {
        if (vocalRecorder.isRecording()) {
          void handleToggleRecordVocal();
        }
      }, Math.round(recordMs));
      timedVocalTimers.push(stopTid);
    });
  }, startDelayMs);
  timedVocalTimers.push(startTid);
}

async function handleToggleRecordVocal(): Promise<void> {
  if (vocalRecorder.isRecording()) {
    audio.setDucked(false);
    hud.setVocalRecordingState(false);
    try {
      const saved = await vocalRecorder.stopAndSave();
      if (!saved) {
        hud.setStatus("Vocal take was empty.", "warn");
        return;
      }
      await audio.loadSampleUrls([saved.manifestUrl], true);
      const token = `vocal:${saved.index}`;
      const ev = {
        t: elapsedTimestamp(),
        event: "voice.prompt" as const,
        source: "local" as const,
        transcript: `Recorded ${saved.durationSec.toFixed(1)}s vocal stem -> ${token} (${saved.filename})`,
        intent: {
          action: "vocal.recorded",
          detail: `Playable as s("${token}") — tell your agent how to flip it!`,
        },
      };
      hud.pushEvent(ev);
      tvBroadcaster.pushEvent(ev);
      tvBroadcaster.showToast(
        `🎤 VOCAL SAVED: ${token}`,
        `Tell your agent: "chop ${token} into the drop!"`,
        "#f472b6"
      );
      tvBroadcaster.broadcastRemoteState({ vocalRecording: false, lastVocal: token });
      hud.setStatus(`Saved ${saved.filename} as s("${token}") — ready for Helium!`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      hud.setStatus(`Vocal save error: ${msg}`, "error");
    }
    return;
  }

  try {
    await audio.init();
    await vocalRecorder.start();
    if (settings.autoDuck) audio.setDucked(true);
    hud.setVocalRecordingState(true, 0);
    tvBroadcaster.showToast(
      "🎤 RECORDING VOCAL STEM...",
      "Sing, rap, or hum — tap Save Vocal when done",
      "#f472b6"
    );
    tvBroadcaster.broadcastRemoteState({ vocalRecording: true });
    hud.setStatus("Recording vocal stem (sing/hum/rap now)...");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    hud.setStatus(`Mic access error: ${msg}`, "error");
  }
}

function handleToggleRecordWav(): void {
  if (audio.isRecording()) {
    const wav = audio.stopRecordingAndEncodeWav();
    hud.setRecordingState(false);
    tvBroadcaster.broadcastRemoteState();
    if (!wav) {
      hud.setStatus("Recording was empty.", "warn");
      return;
    }
    const name = `${slugifyFilename(state.songTitle || state.genre)}-${state.bpm}bpm.wav`;
    triggerFileDownload(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }), name);
    tvBroadcaster.showToast("💾 EXPORTED MASTER WAV", name, "#34d399");
    hud.setStatus(`Downloaded mastered stereo audio: ${name}`);
  } else {
    void audio.init().then(() => {
      const started = audio.startRecording();
      if (started) {
        hud.setRecordingState(true, 0);
        tvBroadcaster.showToast("● RECORDING MASTER WAV", "Press again to save 16-bit Stereo WAV", "#fb7185");
        tvBroadcaster.broadcastRemoteState();
        hud.setStatus("Recording MasterBus to Stereo WAV...");
      }
    });
  }
}

function handleExportMidi(): void {
  if (!state.strudelCode) {
    hud.setStatus("Nothing to export yet — start a groove first!", "warn");
    return;
  }
  const midi = exportSessionToMidi(state);
  const name = `${slugifyFilename(state.songTitle || state.genre)}-${state.bpm}bpm.mid`;
  triggerFileDownload(new Blob([midi.buffer as ArrayBuffer], { type: "audio/midi" }), name);
  tvBroadcaster.showToast("🎹 EXPORTED DAW MIDI (.MID)", "Drag into Ableton, FL Studio, or Logic Pro", "#60a5fa");
  hud.setStatus(`Exported multi-track MIDI: ${name}`);
}

function handleExportProject(): void {
  if (!state.strudelCode) {
    hud.setStatus("Nothing to export yet — start a groove first!", "warn");
    return;
  }
  const base = `${slugifyFilename(state.songTitle || state.genre)}-${state.bpm}bpm`;
  const strudelText = exportSessionToStrudelFile(state);
  triggerFileDownload(new Blob([strudelText], { type: "text/javascript" }), `${base}.strudel.js`);
  tvBroadcaster.showToast("📄 EXPORTED .STRUDEL.JS", `${base}.strudel.js`, "#a78bfa");
  hud.setStatus(`Exported editable Strudel arrangement: ${base}.strudel.js`);
}

hud.mount(hudRoot, settings, {
  onArmAudio: () => {
    void audio.init().then(async () => {
      hud.setStatus("TV Audio ARMED — ready for instant Antigravity Helium live edits!");
      if (state.strudelCode && !audio.isPlaying()) {
        await audio.evaluateCode(state.strudelCode, state.bpm);
      }
      tvBroadcaster.broadcastRemoteState();
    });
  },
  onToggleTvBroadcast: () => {
    if (tvBroadcaster.isStreaming()) {
      tvBroadcaster.stop();
      hud.setTvBroadcastState(false);
    } else {
      void audio.init().then(() => {
        tvBroadcaster.start();
        hud.setTvBroadcastState(true);
      });
    }
  },
  onSetTvOverlayMode: (mode) => {
    tvBroadcaster.setOverlayMode(mode);
    hud.setTvOverlayMode(mode);
  },
  onUndo: () => {
    void handleUndo();
  },
  onRedo: () => {
    void handleRedo();
  },
  onSaveFavorite: handleSaveFavorite,
  onLoadFavorite: handleLoadFavorite,
  onToggleRecordWav: handleToggleRecordWav,
  onToggleRecordVocal: () => {
    void handleToggleRecordVocal();
  },
  onExportMidi: handleExportMidi,
  onExportProject: handleExportProject,
  onToggleCouchMode: () => {
    if (voice.isCouchModeActive()) {
      voice.stopCouchMode();
      audio.setDucked(false);
      hud.setMicState({ couchActive: false, speaking: false, pttRecording: false });
      hud.setStatus("Couch Mic turned OFF.");
    } else {
      void audio.init();
      void voice
        .startCouchMode()
        .then(() => {
          hud.setMicState({ couchActive: true, speaking: false, pttRecording: false });
          hud.setStatus(
            "Couch Mic LIVE — just talk, hum, or sing from the couch (silence = $0)."
          );
        })
        .catch(() => {
          hud.setMicState({ couchActive: false, speaking: false, pttRecording: false });
        });
    }
  },
  onPushToTalkStart: () => {
    if (held) return;
    void audio.init();
    void voice.startPushToTalk();
  },
  onPushToTalkEnd: () => {
    void voice.stopPushToTalk();
  },
  onStopAudio: () => {
    hush();
    tvBroadcaster.showToast("🔇 HUSHED", "Audio paused", "#fbbf24");
    tvBroadcaster.broadcastRemoteState();
    hud.setStatus("Hushed audio.");
  },
  onSubmitText: (text) => {
    void handleText(text);
  },
  onSaveSettings: (next) => {
    settings = next;
    saveSettings(next);
    client.setConfig({
      apiKey: next.apiKey,
      model: next.model,
      sessionCap: next.sessionCap,
    });
    voice.setSensitivity(next.sensitivity);
    hud.renderUsage(client.getUsageStats(), client.hasApiKey());
    hud.setStatus(
      next.apiKey
        ? `Saved! Connected to ${next.model} (cap: ${next.sessionCap} req).`
        : "Saved! Running in zero-key Antigravity HMR + Local Mode."
    );
  },
});

hud.renderFavorites(favorites);
syncHistoryHud();

// Apply initial scene visuals + HUD immediately; defer audio eval until armed/gesture
if (LIVE_SCENE.strudelCode || LIVE_SCENE.visualCode) {
  state = applyLiveCodeResponse(state, LIVE_SCENE, false);
  tvBroadcaster.setSession(state);
  hud.renderSession(state);
  hud.renderUsage(client.getUsageStats(), client.hasApiKey());
  stage.updateVisuals(state.visuals);
  stage.setLiveTypography({
    songTitle: state.songTitle,
    genre: state.genre,
    bpm: state.bpm,
    sections: state.sections,
    lyrics: state.lyrics,
    lastSummary: state.lastSummary,
  });
  if (state.visualCode) {
    stage.evaluateVisualCode(state.visualCode);
  }
  const initEv = {
    t: elapsedTimestamp(),
    event: "audio.swap" as const,
    source: "gemini" as const,
    transcript: LIVE_SCENE.transcript,
    intent: LIVE_SCENE.intent,
  };
  hud.pushEvent(initEv);
  tvBroadcaster.pushEvent(initEv);
} else {
  hud.renderSession(state);
  hud.renderUsage(client.getUsageStats(), client.hasApiKey());
  hud.pushEvent({
    t: elapsedTimestamp(),
    event: "system.info",
    source: "system",
    transcript:
      "Click 'Arm TV Audio' once, then just talk to Gemini Helium in Antigravity — edits to src/live/scene.ts hot-swap live on your TV with ZERO API key!",
  });
}

// ANTIGRAVITY LIVE-JAM HMR BRIDGE (Instant ~50ms hot-swap, ZERO page reload, ZERO API key!)
if (import.meta.hot) {
  import.meta.hot.accept("./live/scene.ts", (nextModule) => {
    const nextScene = (nextModule as { LIVE_SCENE?: GeminiLiveCodeResponse } | undefined)
      ?.LIVE_SCENE;
    if (nextScene) {
      latestLiveScene = nextScene;
      void applyResponse(nextScene, "voice.prompt", "gemini");
    }
  });
}

// Auto-arm & auto-beam when launched by TV Auto-Wake (?autobeam=1)
const autoBeam = new URLSearchParams(window.location.search).get("autobeam") === "1";
if (autoBeam) {
  void audio.init().then(() => {
    tvBroadcaster.start();
    hud.setTvBroadcastState(true);
  });
}

// 60fps Audio -> 3D stage & desktop beat-clock bridge
let lastBeatIdx = -1;
let lastPlayingFlag = false;
let lastRecSec = -1;
let lastVocalRecSec = -1;
function meterLoop(): void {
  const snap = audio.getMeterSnapshot();
  stage.setAudioMeter(snap);
  if (snap.beatIndex !== lastBeatIdx || snap.isPlaying !== lastPlayingFlag) {
    lastBeatIdx = snap.beatIndex;
    lastPlayingFlag = snap.isPlaying;
    hud.setBeatIndex(snap.beatIndex, snap.isPlaying);
  }
  if (snap.isRecording) {
    const sec = Math.floor(snap.recordingSeconds);
    if (sec !== lastRecSec) {
      lastRecSec = sec;
      hud.setRecordingState(true, sec);
    }
  } else if (lastRecSec !== -1) {
    lastRecSec = -1;
    hud.setRecordingState(false);
  }
  if (vocalRecorder.isRecording()) {
    const vSec = Math.floor(vocalRecorder.getDurationSec());
    if (vSec !== lastVocalRecSec) {
      lastVocalRecSec = vSec;
      hud.setVocalRecordingState(true, vSec);
    }
  } else if (lastVocalRecSec !== -1) {
    lastVocalRecSec = -1;
    hud.setVocalRecordingState(false);
  }
  requestAnimationFrame(meterLoop);
}
requestAnimationFrame(meterLoop);

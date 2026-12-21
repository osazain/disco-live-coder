import "./style.css";
import { createLiveAudioEngine } from "./audio/engine";
import { createVocalRecorder } from "./audio/vocalRecorder";
import {
  exportSessionToMidi,
  exportSessionToStrudelFile,
  slugifyFilename,
  triggerFileDownload,
} from "./export/dawExport";
import { createLiveCoderClient } from "./gemini/client";
import { GEMINI_DEFAULTS, USAGE_GUARDRAILS } from "./gemini/schema";
import { LIVE_SCENE } from "./live/scene";
import { applyLiveCodeResponse, createBlankSessionState } from "./state/reducer";
import type { GeminiLiveCodeResponse } from "./types/session";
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
const historyStack: GeminiLiveCodeResponse[] = [];
const redoStack: GeminiLiveCodeResponse[] = [];
let favorites = loadFavorites();

function snapshotCurrentAsResponse(summary = "Restored groove"): GeminiLiveCodeResponse {
  return {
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
  hud.setHistoryState(historyStack.length > 0, redoStack.length > 0);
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
        audio.stop();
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
  recordHistory = true
): Promise<void> {
  if (recordHistory && (state.strudelCode || state.visualCode)) {
    historyStack.push(snapshotCurrentAsResponse(state.lastSummary || state.genre));
    if (historyStack.length > 20) historyStack.shift();
    redoStack.length = 0;
    syncHistoryHud();
  }

  const prevRevision = state.revision;
  const prevVisualRevision = state.visualRevision;
  state = applyLiveCodeResponse(state, response);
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
  if (state.revision !== prevRevision || response.intent.action === "compose.clear") {
    if (state.sampleUrls.length > 0) {
      await audio.loadSampleUrls(state.sampleUrls);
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

async function handleClip(clip: RecordedClip): Promise<void> {
  if (busy) {
    hud.setStatus("Still cooking previous request — skipping overlapping clip.", "warn");
    return;
  }
  busy = true;
  hud.setStatus(`Sending ${clip.durationSec.toFixed(1)}s clip to Helium...`);
  try {
    const response = await client.sendAudioClip(clip, state);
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
  if (busy) {
    hud.setStatus("Still cooking previous request...", "warn");
    return;
  }
  busy = true;
  hud.setStatus(client.hasApiKey() ? "Helium is cooking..." : "Running Local Demo command...");
  try {
    const response = await client.sendTextPrompt(text, state);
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

async function handleUndo(): Promise<void> {
  const prev = historyStack.pop();
  if (!prev) {
    hud.setStatus("Nothing to undo yet.", "warn");
    return;
  }
  redoStack.push(snapshotCurrentAsResponse(state.lastSummary || state.genre));
  syncHistoryHud();
  await applyResponse(prev, "audio.swap", "local", false);
  tvBroadcaster.showToast("↩ UNDO GROOVE", `${state.genre} · ${state.bpm} BPM`, "#fbbf24");
}

async function handleRedo(): Promise<void> {
  const next = redoStack.pop();
  if (!next) {
    hud.setStatus("Nothing to redo.", "warn");
    return;
  }
  historyStack.push(snapshotCurrentAsResponse(state.lastSummary || state.genre));
  syncHistoryHud();
  await applyResponse(next, "audio.swap", "local", false);
  tvBroadcaster.showToast("↪ REDO GROOVE", `${state.genre} · ${state.bpm} BPM`, "#34d399");
}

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
    void audio.init();
    void voice.startPushToTalk();
  },
  onPushToTalkEnd: () => {
    void voice.stopPushToTalk();
  },
  onStopAudio: () => {
    audio.stop();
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
  state = applyLiveCodeResponse(state, LIVE_SCENE);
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

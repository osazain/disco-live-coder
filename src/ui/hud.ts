import type { TvOverlayMode } from "../stream/tvBroadcaster";
import type { SessionState, StreamEvent, UsageStats } from "../types/session";

export type HudViewMode = "stream" | "code" | "split";

export interface SavedFavorite {
  id: string;
  label: string;
  genre: string;
  bpm: number;
}

export interface HudCallbacks {
  onToggleCouchMode: () => void;
  onArmAudio: () => void;
  onToggleTvBroadcast: () => void;
  onSetTvOverlayMode: (mode: TvOverlayMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSaveFavorite: () => void;
  onLoadFavorite: (id: string) => void;
  onToggleRecordWav: () => void;
  onToggleRecordVocal: () => void;
  onExportMidi: () => void;
  onExportProject: () => void;
  onPushToTalkStart: () => void;
  onPushToTalkEnd: () => void;
  onStopAudio: () => void;
  onSubmitText: (text: string) => void;
  onSaveSettings: (settings: {
    apiKey: string;
    model: string;
    sessionCap: number;
    sensitivity: number;
    autoDuck: boolean;
  }) => void;
}

export interface HudController {
  mount(
    root: HTMLElement,
    initialSettings: {
      apiKey: string;
      model: string;
      sessionCap: number;
      sensitivity: number;
      autoDuck: boolean;
    },
    callbacks: HudCallbacks
  ): void;
  renderSession(state: SessionState): void;
  renderFavorites(favorites: SavedFavorite[]): void;
  setHistoryState(canUndo: boolean, canRedo: boolean): void;
  setTvOverlayMode(mode: TvOverlayMode): void;
  setTvBroadcastState(live: boolean): void;
  setRecordingState(recording: boolean, seconds?: number): void;
  setVocalRecordingState(recording: boolean, seconds?: number): void;
  setBeatIndex(beatIndex: number, isPlaying: boolean): void;
  pushEvent(event: StreamEvent): void;
  renderUsage(stats: UsageStats, hasKey: boolean): void;
  setMicState(opts: { couchActive: boolean; speaking: boolean; pttRecording: boolean }): void;
  setMicLevel(rms: number, threshold: number): void;
  setStatus(message: string, level?: "info" | "warn" | "error"): void;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatStreamEntry(ev: StreamEvent): string {
  const intentHtml = ev.intent
    ? `<div><span class="t-key">"intent"</span>: { <span class="t-key">"action"</span>: <span class="t-act">"${escapeHtml(
        ev.intent.action
      )}"</span>${
        ev.intent.genre
          ? `, <span class="t-key">"genre"</span>: <span class="t-str">"${escapeHtml(
              ev.intent.genre
            )}"</span>`
          : ""
      }${
        ev.intent.bpm
          ? `, <span class="t-key">"bpm"</span>: <span class="t-num">${ev.intent.bpm}</span>`
          : ""
      }${
        ev.intent.detail
          ? `, <span class="t-key">"detail"</span>: <span class="t-str">"${escapeHtml(
              ev.intent.detail
            )}"</span>`
          : ""
      } }</div>`
    : "";

  const noteHtml = ev.note
    ? `<div class="t-dim">// ${escapeHtml(ev.note)}</div>`
    : "";

  return `
    <div class="stream-entry">
      <div><span class="t-key">"t"</span>: <span class="t-num">${escapeHtml(
        ev.t
      )}</span>, <span class="t-key">"event"</span>: <span class="t-str">"${escapeHtml(
        ev.event
      )}"</span>, <span class="t-key">"source"</span>: <span class="t-ok">"${escapeHtml(
        ev.source
      )}"</span></div>
      <div><span class="t-key">"transcript"</span>: <span class="t-str">"${escapeHtml(
        ev.transcript
      )}"</span></div>
      ${intentHtml}
      ${noteHtml}
    </div>
  `;
}

export function createHudController(): HudController {
  let viewMode: HudViewMode = "stream";
  const events: StreamEvent[] = [];

  let ribbonEl: HTMLElement | null = null;
  let mainEl: HTMLElement | null = null;
  let streamPanelEl: HTMLElement | null = null;
  let codePanelEl: HTMLElement | null = null;
  let streamListEl: HTMLElement | null = null;
  let codePreEl: HTMLElement | null = null;
  let usageEl: HTMLElement | null = null;
  let couchBtnEl: HTMLButtonElement | null = null;
  let pttBtnEl: HTMLButtonElement | null = null;
  let micFillEl: HTMLElement | null = null;
  let statusEl: HTMLElement | null = null;
  let drawerEl: HTMLElement | null = null;
  let undoBtnEl: HTMLButtonElement | null = null;
  let redoBtnEl: HTMLButtonElement | null = null;
  let tvBtnEl: HTMLButtonElement | null = null;
  let recBtnEl: HTMLButtonElement | null = null;
  let vocalBtnEl: HTMLButtonElement | null = null;
  let favContainerEl: HTMLElement | null = null;
  let beatDotEls: HTMLElement[] = [];
  let rootRef: HTMLElement | null = null;
  let onLoadFavoriteCb: ((id: string) => void) | null = null;

  function applyViewMode(): void {
    if (!mainEl || !streamPanelEl || !codePanelEl) return;
    mainEl.classList.toggle("split", viewMode === "split");
    streamPanelEl.style.display = viewMode === "code" ? "none" : "block";
    codePanelEl.style.display = viewMode === "stream" ? "none" : "block";
  }

  return {
    mount(root, initialSettings, callbacks) {
      root.innerHTML = `
        <div class="hud-topbar hud-interactive">
          <div class="session-ribbon" id="hud-ribbon">
            <span class="ribbon-tag">JSON_STREAM</span>
            <span class="beat-dots" id="hud-beat-dots">
              <span class="beat-dot"></span>
              <span class="beat-dot"></span>
              <span class="beat-dot"></span>
              <span class="beat-dot"></span>
            </span>
            <span id="hud-ribbon-meta"></span>
          </div>
          <div class="topbar-right">
            <div class="pill-group" title="Samsung TV Overlay Mode">
              <button class="btn btn-tab btn-tv-mode active" data-tvmode="stream">TV: JSON</button>
              <button class="btn btn-tab btn-tv-mode" data-tvmode="code">TV: CODE</button>
              <button class="btn btn-tab btn-tv-mode" data-tvmode="cinema">TV: CINE</button>
            </div>
            <div class="pill-group" role="tablist">
              <button class="btn btn-tab active" data-view="stream">JSON_STREAM</button>
              <button class="btn btn-tab" data-view="code">LIVE_CODE</button>
              <button class="btn btn-tab" data-view="split">SPLIT</button>
            </div>
            <button class="btn" id="btn-undo" title="Undo Groove (Previous Scene)" disabled>Undo</button>
            <button class="btn" id="btn-redo" title="Redo Groove" disabled>Redo</button>
            <button class="btn" id="btn-fav" title="Bookmark Current Groove & 3D World">★ Save</button>
            <button class="btn" id="btn-rec-vocal" title="Sing, rap, or hum a vocal stem straight into the track (s('vocal:N'))" style="border-color:#f472b6;">🎤 Rec Vocal</button>
            <button class="btn" id="btn-rec-wav" title="Record & Export Master 16-bit Stereo WAV" style="border-color:#fb7185;">● Rec WAV</button>
            <button class="btn" id="btn-exp-midi" title="Export Multi-Track MIDI (.mid) for Ableton, FL Studio, Logic Pro">MIDI</button>
            <button class="btn" id="btn-exp-proj" title="Export Editable Strudel + Arrangement Bundle">.strudel</button>
            <div class="usage-pill" id="hud-usage">Local Mode · <strong>$0.0000</strong></div>
            <button class="btn" id="hud-settings-btn">Settings</button>
          </div>
        </div>

        <div class="settings-drawer hud-interactive" id="hud-drawer">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>Studio & Quota Guardrails</strong>
            <button class="btn" id="hud-drawer-close" style="padding:4px 10px;">Done</button>
          </div>
          <div class="remote-info">
            <strong>Couch Phone Remote:</strong><br/>
            Open <code>${escapeHtml(window.location.origin)}/remote.html</code><br/>
            (Replace localhost with your PC's LAN IP on your phone)
          </div>
          <label class="field">
            Gemini API Key (saved locally in browser only)
            <input type="password" id="set-apikey" placeholder="AIza..." value="${escapeHtml(
              initialSettings.apiKey
            )}" />
          </label>
          <label class="field">
            Model ID (default: gemini-helium)
            <input type="text" id="set-model" value="${escapeHtml(initialSettings.model)}" />
          </label>
          <label class="field">
            Hard Session Request Cap (anti-nuke safety)
            <input type="number" id="set-cap" min="5" max="500" value="${initialSettings.sessionCap}" />
          </label>
          <label class="field">
            Couch Mic Sensitivity (higher = ignores loud TV)
            <input type="range" id="set-sens" min="0.015" max="0.16" step="0.005" value="${
              initialSettings.sensitivity
            }" />
          </label>
          <label class="field-row">
            <span>Soft-duck TV music while speaking</span>
            <input type="checkbox" id="set-duck" ${initialSettings.autoDuck ? "checked" : ""} />
          </label>
          <button class="btn" id="set-save" style="border-color:#34d399;background:rgba(16,48,38,0.8);">
            Save Settings
          </button>
        </div>

        <div class="hud-main" id="hud-main">
          <div class="overlay-panel hud-interactive" id="panel-stream">
            <div class="panel-label">
              <span>VOICE & INTENT STREAM</span>
              <span class="t-dim">Hands-free VAD = $0 on silence</span>
            </div>
            <div class="stream-list" id="hud-stream-list"></div>
          </div>
          <div class="overlay-panel hud-interactive" id="panel-code" style="display:none;">
            <div class="panel-label">
              <span>LIVE STRUDEL ENGINE CODE</span>
              <span class="t-dim">Auto-rollback protected</span>
            </div>
            <pre class="code-block" id="hud-code-pre">// Blank canvas — speak, hum, or pick a vibe below</pre>
          </div>
        </div>

        <div class="hud-dock hud-interactive">
          <div class="quick-vibes" id="hud-vibes">
            <button class="vibe-chip" data-vibe="disco">Disco 122</button>
            <button class="vibe-chip" data-vibe="liquid dnb">Liquid DnB 172</button>
            <button class="vibe-chip" data-vibe="phonk">Memphis Phonk</button>
            <button class="vibe-chip" data-vibe="afrobeats">Afrobeats</button>
            <button class="vibe-chip" data-vibe="deep house">Deep House</button>
            <button class="vibe-chip" data-vibe="synthwave">Synthwave</button>
            <button class="vibe-chip" data-vibe="ambient">Cosmic Ambient</button>
            <button class="vibe-chip" data-vibe="clear">Blank Canvas</button>
            <span id="hud-favorites" style="display:contents;"></span>
          </div>
          <div class="dock-row">
            <button class="btn" id="btn-arm" style="border-color:#fbbf24;background:rgba(70,48,12,0.75);">Arm TV Audio</button>
            <button class="btn" id="btn-tv-cast" style="border-color:#60a5fa;background:rgba(16,36,68,0.75);">Beam to TV (RTX 5070)</button>
            <button class="btn btn-couch" id="btn-couch">Couch Mic: OFF</button>
            <div class="mic-meter" title="Live Mic RMS"><div class="mic-meter-fill" id="mic-fill"></div></div>
            <button class="btn btn-ptt" id="btn-ptt">Hold Space / Talk</button>
            <button class="btn" id="btn-stop">Hush</button>
            <form class="prompt-form" id="prompt-form">
              <input
                type="text"
                class="prompt-input"
                id="prompt-input"
                placeholder='Say or type anything: "D minor 7, 2 bars, disco chords" or "switch to afrobeats"...'
                autocomplete="off"
              />
              <button type="submit" class="btn">Send</button>
            </form>
          </div>
          <div class="status-line" id="hud-status"></div>
        </div>
      `;

      ribbonEl = root.querySelector("#hud-ribbon-meta");
      mainEl = root.querySelector("#hud-main");
      streamPanelEl = root.querySelector("#panel-stream");
      codePanelEl = root.querySelector("#panel-code");
      streamListEl = root.querySelector("#hud-stream-list");
      codePreEl = root.querySelector("#hud-code-pre");
      usageEl = root.querySelector("#hud-usage");
      couchBtnEl = root.querySelector("#btn-couch");
      pttBtnEl = root.querySelector("#btn-ptt");
      micFillEl = root.querySelector("#mic-fill");
      statusEl = root.querySelector("#hud-status");
      drawerEl = root.querySelector("#hud-drawer");
      undoBtnEl = root.querySelector("#btn-undo");
      redoBtnEl = root.querySelector("#btn-redo");
      tvBtnEl = root.querySelector("#btn-tv-cast");
      recBtnEl = root.querySelector("#btn-rec-wav");
      vocalBtnEl = root.querySelector("#btn-rec-vocal");
      favContainerEl = root.querySelector("#hud-favorites");
      beatDotEls = Array.from(root.querySelectorAll<HTMLElement>(".beat-dot"));
      rootRef = root;
      onLoadFavoriteCb = callbacks.onLoadFavorite;

      // View switcher
      root.querySelectorAll<HTMLButtonElement>(".btn-tab[data-view]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = btn.dataset.view as HudViewMode | undefined;
          if (!next) return;
          viewMode = next;
          root.querySelectorAll(".btn-tab[data-view]").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          applyViewMode();
        });
      });

      // TV overlay mode switcher
      root.querySelectorAll<HTMLButtonElement>(".btn-tv-mode").forEach((btn) => {
        btn.addEventListener("click", () => {
          const mode = btn.dataset.tvmode as TvOverlayMode | undefined;
          if (!mode) return;
          callbacks.onSetTvOverlayMode(mode);
        });
      });

      undoBtnEl?.addEventListener("click", () => callbacks.onUndo());
      redoBtnEl?.addEventListener("click", () => callbacks.onRedo());
      root.querySelector("#btn-fav")?.addEventListener("click", () => callbacks.onSaveFavorite());
      recBtnEl?.addEventListener("click", () => callbacks.onToggleRecordWav());
      vocalBtnEl?.addEventListener("click", () => callbacks.onToggleRecordVocal());
      root.querySelector("#btn-exp-midi")?.addEventListener("click", () => callbacks.onExportMidi());
      root.querySelector("#btn-exp-proj")?.addEventListener("click", () => callbacks.onExportProject());

      // Settings drawer
      const settingsBtn = root.querySelector("#hud-settings-btn");
      const closeBtn = root.querySelector("#hud-drawer-close");
      const saveBtn = root.querySelector("#set-save");
      settingsBtn?.addEventListener("click", () => drawerEl?.classList.toggle("open"));
      closeBtn?.addEventListener("click", () => drawerEl?.classList.remove("open"));
      saveBtn?.addEventListener("click", () => {
        const apiKey = (root.querySelector<HTMLInputElement>("#set-apikey")?.value ?? "").trim();
        const model = (root.querySelector<HTMLInputElement>("#set-model")?.value ?? "").trim();
        const sessionCap = Number(root.querySelector<HTMLInputElement>("#set-cap")?.value ?? 60);
        const sensitivity = Number(root.querySelector<HTMLInputElement>("#set-sens")?.value ?? 0.045);
        const autoDuck = Boolean(root.querySelector<HTMLInputElement>("#set-duck")?.checked);
        callbacks.onSaveSettings({ apiKey, model, sessionCap, sensitivity, autoDuck });
        drawerEl?.classList.remove("open");
      });

      // Quick vibes
      root.querySelectorAll<HTMLButtonElement>(".vibe-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          const vibe = chip.dataset.vibe;
          if (vibe) callbacks.onSubmitText(vibe);
        });
      });

      // Couch mode toggle, arm audio & stop
      const armBtn = root.querySelector<HTMLButtonElement>("#btn-arm");
      armBtn?.addEventListener("click", () => {
        callbacks.onArmAudio();
        armBtn.textContent = "TV Audio: ARMED";
        armBtn.style.borderColor = "#34d399";
        armBtn.style.background = "rgba(16,48,38,0.75)";
      });
      tvBtnEl?.addEventListener("click", () => {
        callbacks.onToggleTvBroadcast();
      });
      couchBtnEl?.addEventListener("click", () => callbacks.onToggleCouchMode());
      root.querySelector("#btn-stop")?.addEventListener("click", () => callbacks.onStopAudio());

      // Push-to-talk pointer & Spacebar
      pttBtnEl?.addEventListener("pointerdown", () => callbacks.onPushToTalkStart());
      pttBtnEl?.addEventListener("pointerup", () => callbacks.onPushToTalkEnd());
      pttBtnEl?.addEventListener("pointerleave", () => {
        if (pttBtnEl?.classList.contains("recording")) callbacks.onPushToTalkEnd();
      });

      let spaceHeld = false;
      window.addEventListener("keydown", (e) => {
        if (e.code !== "Space" || spaceHeld) return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        e.preventDefault();
        spaceHeld = true;
        callbacks.onPushToTalkStart();
      });
      window.addEventListener("keyup", (e) => {
        if (e.code !== "Space" || !spaceHeld) return;
        e.preventDefault();
        spaceHeld = false;
        callbacks.onPushToTalkEnd();
      });

      // Text form
      const form = root.querySelector<HTMLFormElement>("#prompt-form");
      const input = root.querySelector<HTMLInputElement>("#prompt-input");
      form?.addEventListener("submit", (e) => {
        e.preventDefault();
        const text = input?.value.trim() ?? "";
        if (!text) return;
        if (input) input.value = "";
        callbacks.onSubmitText(text);
      });

      applyViewMode();
    },

    renderSession(state) {
      if (ribbonEl) {
        ribbonEl.innerHTML = `<span class="t-key">"genre"</span>: <span class="t-str">"${escapeHtml(
          state.genre
        )}"</span>, <span class="t-key">"key"</span>: <span class="t-str">"${escapeHtml(
          state.key
        )}"</span>, <span class="t-key">"bpm"</span>: <span class="t-num">${
          state.bpm
        }</span>, <span class="t-key">"world"</span>: <span class="t-act">"${escapeHtml(
          state.visuals.archetype
        )}"</span>`;
      }
      if (codePreEl) {
        const audioBlock =
          state.strudelCode || "// Blank canvas — talk to Helium in AGY or pick a vibe below";
        const worldBlock =
          state.visualCode || `// Built-in 3D archetype: ${state.visuals.archetype}`;
        codePreEl.textContent = `/* ── AUDIO (Strudel) ───────────────────────── */\n${audioBlock}\n\n/* ── 3D WORLD (Three.js Live) ─────────────── */\n${worldBlock}`;
      }
    },

    renderFavorites(favorites) {
      if (!favContainerEl) return;
      favContainerEl.innerHTML = favorites
        .map(
          (f) =>
            `<button class="vibe-chip fav" data-fav-id="${escapeHtml(f.id)}" title="${escapeHtml(
              `${f.genre} @ ${f.bpm} BPM`
            )}">★ ${escapeHtml(f.label)}</button>`
        )
        .join("");
      favContainerEl.querySelectorAll<HTMLButtonElement>("[data-fav-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.favId;
          if (id) onLoadFavoriteCb?.(id);
        });
      });
    },

    setHistoryState(canUndo, canRedo) {
      if (undoBtnEl) undoBtnEl.disabled = !canUndo;
      if (redoBtnEl) redoBtnEl.disabled = !canRedo;
    },

    setTvOverlayMode(mode) {
      rootRef?.querySelectorAll<HTMLButtonElement>(".btn-tv-mode").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tvmode === mode);
      });
    },

    setTvBroadcastState(live) {
      if (!tvBtnEl) return;
      tvBtnEl.dataset.live = live ? "1" : "0";
      tvBtnEl.textContent = live ? "TV Beam: LIVE (720p30)" : "Beam to TV (RTX 5070)";
      tvBtnEl.style.borderColor = live ? "#34d399" : "#60a5fa";
      tvBtnEl.style.background = live ? "rgba(16,58,42,0.85)" : "rgba(16,36,68,0.75)";
    },

    setRecordingState(recording, seconds = 0) {
      if (!recBtnEl) return;
      recBtnEl.textContent = recording ? `■ Save WAV (${Math.floor(seconds)}s)` : "● Rec WAV";
      recBtnEl.style.background = recording ? "rgba(159, 18, 57, 0.85)" : "";
      recBtnEl.style.borderColor = recording ? "#fb7185" : "rgba(251, 113, 133, 0.55)";
    },

    setVocalRecordingState(recording, seconds = 0) {
      if (!vocalBtnEl) return;
      vocalBtnEl.textContent = recording ? `■ Save Vocal (${Math.floor(seconds)}s)` : "🎤 Rec Vocal";
      vocalBtnEl.style.background = recording ? "rgba(157, 23, 77, 0.88)" : "";
      vocalBtnEl.style.borderColor = recording ? "#f472b6" : "rgba(244, 114, 182, 0.55)";
    },

    setBeatIndex(beatIndex, isPlaying) {
      beatDotEls.forEach((dot, i) => {
        dot.classList.toggle("active", isPlaying && i === beatIndex);
      });
    },

    pushEvent(event) {
      events.push(event);
      if (events.length > 24) events.shift();
      if (streamListEl) {
        streamListEl.innerHTML = events.map(formatStreamEntry).join("");
        if (streamPanelEl) {
          streamPanelEl.scrollTop = streamPanelEl.scrollHeight;
        }
      }
    },

    renderUsage(stats, hasKey) {
      if (!usageEl) return;
      if (!hasKey) {
        usageEl.innerHTML = `Local Mode (${stats.localRequests}) · <strong>$0.0000</strong>`;
        return;
      }
      const totalTok = stats.inputTokens + stats.outputTokens + stats.thoughtsTokens;
      usageEl.innerHTML = `Helium ${stats.geminiRequests}/${stats.sessionCap} · ${totalTok.toLocaleString()} tok · <strong>$${stats.estimatedUsd.toFixed(
        4
      )}</strong>${stats.lastLatencyMs ? ` · ${stats.lastLatencyMs}ms` : ""}`;
    },

    setMicState({ couchActive, speaking, pttRecording }) {
      if (couchBtnEl) {
        couchBtnEl.classList.toggle("listening", couchActive && !speaking);
        couchBtnEl.classList.toggle("speaking", couchActive && speaking);
        couchBtnEl.textContent = !couchActive
          ? "Couch Mic: OFF"
          : speaking
          ? "Listening (Capturing...)"
          : "Couch Mic: LIVE";
      }
      if (pttBtnEl) {
        pttBtnEl.classList.toggle("recording", pttRecording);
        pttBtnEl.textContent = pttRecording ? "Recording... (Release)" : "Hold Space / Talk";
      }
    },

    setMicLevel(rms, threshold) {
      if (!micFillEl) return;
      const pct = Math.min(100, Math.round((rms / Math.max(0.02, threshold * 2.5)) * 100));
      micFillEl.style.width = `${pct}%`;
    },

    setStatus(message, level = "info") {
      if (!statusEl) return;
      statusEl.textContent = message;
      statusEl.className = `status-line ${level === "info" ? "" : level}`;
    },
  };
}

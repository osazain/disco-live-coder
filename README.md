<div align="center">

# 🪩 Disco Live Coder

### Talk to *any* AI coding agent from your couch — watch live-coded full songs, real vocal chops, and procedural 3D Three.js worlds beam natively to your Smart TV in ~50ms.

**Zero API key required · 100% Genre-Agnostic · Works with Any AI Agent · Export Multi-Track MIDI & WAV to Any DAW**

[![License: MIT](https://img.shields.io/badge/License-MIT-ff3b9a.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](https://www.typescriptlang.org/)
[![Strudel](https://img.shields.io/badge/Audio-Strudel%20WebAudio-fbbf24.svg)](https://strudel.cc/)
[![Three.js](https://img.shields.io/badge/3D%20Worlds-Three.js-00e5ff.svg)](https://threejs.org/)
[![WebRTC](https://img.shields.io/badge/TV%20Stream-WebRTC%20H.264%20%2B%20Opus-34d399.svg)](TV-SETUP-GUIDE.md)

<br />

![Disco Live Coder Live Studio Preview](docs/demo-preview.gif)

</div>

---

Inspired by Google's *Gemini Helium Disco Live Coding* demo — rebuilt from scratch as an **open-source, agent-agnostic, living-room music & 3D visuals studio** that turns casual couch talk into mastered multi-section tracks, custom audio-reactive 3D worlds, and DAW-ready stems.

## ✨ Why This Hits Different

| Feature | What It Does |
|---|---|
| **🤖 Works With ANY AI Agent (Zero API Key)** | Ships with [`AGENTS.md`](AGENTS.md) & [`CLAUDE.md`](CLAUDE.md). Point **Antigravity (Gemini Helium)**, **Claude Code**, **ChatGPT (Terra/SOL/Codex)**, **Cursor**, **Windsurf**, or **Cline** at `src/live/scene.ts` — Vite HMR hot-swaps audio & 3D visuals in **~50ms** with zero page reload. *(Optional direct Gemini API key + VAD Couch Mic mode is also built in!)* |
| **🎵 Full Songs, Not Just Loops** | Supports full multi-section arrangements (`INTRO → VERSE → BUILD → DROP → OUTRO`) via Strudel `arrange(...)` with a live **Song Arrangement Timeline Bar** and glowing playhead sweeping across your TV. **100% genre-agnostic** — Nu-Disco, Afrobeats, Liquid DnB, Phonk, UK Garage, Jazz, Shoegaze, Bollywood fusion, Hans Zimmer cinema, anything. |
| **🎤 Hands-Free Singing & Vocal Chops** | Tell your agent *"count me in for 4 bars to record vocals"* → your TV flashes a BPM-synced countdown (`4... 3... 2... 1... SING!`), records your real voice to `public/samples/vocals/take-1.wav`, and lets your agent chop (`s("vocal:0").slice(...)`), reverb, pitch-shift, or transcribe your humming into instruments! |
| **🌌 On-the-Fly Procedural 3D Worlds** | Every genre or prompt can spin up a brand-new audio-reactive **Three.js** world driven by a **24-band FFT spectrum** (`meter.bands`) and kick transients (`meter.kickPulse`). Swap visuals independently without interrupting a single beat of music. |
| **📺 Native Smart TV Streaming (No Screen Sharing)** | Composites your GPU's 3D stage + broadcast HUD (`JSON_STREAM`, `LIVE CODE`, or `CINEMA` mode) + **24-band spectrum** + **4-beat clock** into a rock-solid **720p30 H.264 + 192 kbps Stereo Opus** WebRTC stream. Works in **any Smart TV browser** (`/tv.html`) OR as a **native Samsung Tizen `.wgt` app** with full TV remote control! |
| **📱 Zero-Install Couch Phone Remote** | Open `http://<YOUR-LAN-IP>:5173/remote.html` on iOS/Android for live Play/Hush, Undo/Redo, BPM nudge, Master Volume, TV Overlay switching, Instant Vibes, Vocal Recording, and DAW Export. |
| **🎹 Export to Ableton, FL Studio, Logic Pro, Reaper** | One-click **Multi-Track Standard MIDI (`.mid`, SMF Format 1, 480 PPQ)** with Tempo, Time Signature, **Section Markers**, GM Drums (Ch. 10), and separate Bass/Chords/Synth tracks — plus **Master 16-bit Stereo `.wav`** recording and editable **`.strudel.js`** export. |

---

## ⚡ 60-Second Quick Start

```bash
git clone https://github.com/osazain/disco-live-coder.git
cd disco-live-coder
npm install
npm run dev
```

1. Open **`http://localhost:5173`** in Chrome or Edge and click **`Arm TV Audio`** once.
2. Open your favorite AI coding agent (**Antigravity / Gemini Helium**, **Claude Code**, **Codex / ChatGPT**, **Cursor**, **Windsurf**) in this folder and say:
   > *"Read `AGENTS.md` and `src/live/scene.ts`. Give me a 2am Tokyo rainstorm UK Garage track with a huge drop and a floating neon pagoda 3D world."*
3. Watch your screen (and TV!) transform in **~50ms**.

---

## 📺 Put It on Your Living-Room TV (Agent-Guided!)

Just tell your AI coding agent: **"Read `TV-SETUP-GUIDE.md` and help me put this on my TV."**

- **Fastest (Any Smart TV Browser — 30 seconds):** Open `http://<YOUR-PC-LAN-IP>:5173/tv.html` on your TV and press **ENTER / OK** to unmute Stereo Opus.
- **Native Samsung Tizen App (Zero Browser Chrome + Full Remote Control):**
  ```bash
  npm run tv:pack -- <YOUR-PC-LAN-IP>
  ```
  Sideload the generated `DiscoLiveCoderTV.wgt` via [Apps2Samsung](https://github.com/PatrickSt1991/Apps2Samsung) or Samsung `sdb`. Full step-by-step instructions live in **[`TV-SETUP-GUIDE.md`](TV-SETUP-GUIDE.md)**.

### Samsung TV Remote Controls
| Button | Action |
|---|---|
| **`ENTER / OK`** | Unmute Stereo Opus audio / flash remote cheatsheet |
| **`LEFT / RIGHT`** *(or Green)* | Cycle TV Overlay (`JSON_STREAM` → `LIVE CODE` → `CINEMA`) |
| **`UP / DOWN`** | Step Master Volume (`+10%` / `-10%`) |
| **`PLAY / PAUSE`** *(or Red)* | Toggle Play / Hush |
| **`1` – `7`** | Instant Genre Vibes (Disco, Liquid DnB, Phonk, Afrobeats, Deep House, Synthwave, Ambient) |
| **`8`** | Reload active AI `LIVE_SCENE` |
| **`9`** *(or Blue)* | Undo to previous groove |
| **`Yellow`** | ★ Save current groove & 3D world to Favorites |
| **`0`** *(or Info)* | Toggle Live Diagnostics Pill (resolution, FPS, decoded frames, Opus KB) |

---

## 🏗️ Architecture

```mermaid
flowchart LR
  AGENT["Any AI Coding Agent\n(Helium / Claude / Codex / Cursor)"] -->|"~50ms Vite HMR\n(edits src/live/scene.ts)"| STUDIO["GPU Web Studio\nThree.js + Strudel MasterBus"]
  MIC["Couch Mic / Vocal Takes\n(BPM Count-In)"] -->|"/api/vocals/save\n-> s('vocal:0')"| STUDIO
  STUDIO -->|"720p30 H.264 +\n192kbps Stereo Opus\n(Direct LAN WebRTC)"| TV["Living-Room Smart TV\n(Tizen .wgt or /tv.html)"]
  PHONE["Couch Phone Remote\n(/remote.html)"] <-->|"Live SSE + Commands"| STUDIO
  STUDIO -->|"1-Click Export"| DAW["Ableton / FL Studio / Logic\n(.mid + .wav + .strudel.js)"]
```

---

## 🧠 Hard-Won Engineering Lessons Baked In

Building real-time WebAudio + WebRTC to an entry-level Samsung Tizen 5.5 Smart TV surfaced five brutal edge cases — all solved cleanly in this repo so you don't have to:

1. **The Strudel `AudioContext.close()` Trap (`Opus: 0 pkts`)**: `@strudel/web`'s internal `initAudioOnFirstClick()` closes the active `AudioContext` on the first user click, silently stranding `MediaStreamAudioDestinationNode` on a dead context. Fixed in [`src/audio/engine.ts`](src/audio/engine.ts) by guarding `AudioContext.prototype.close`, tapping `AudioNode.prototype.connect` into a persistent `MasterBus` (compressor + brickwall limiter + 24-band FFT + WAV recorder), and feeding a sub-audible 28 Hz keepalive so Chrome's Opus encoder never stalls.
2. **Preventing 360p Downscaling & Stutters on Smart TVs**: Entry-level Tizen 5.5 decoders choke on 1080p60 WebRTC and drop to 360p under `maintain-framerate`. Locking `1280×720 @ 30fps @ 2.5 Mbps` H.264 Constrained Baseline (`42e01f`) / Main (`4d001f`) with `degradationPreference: "maintain-resolution"` delivers razor-sharp HD with zero stalls.
3. **Eliminating 30-Second GC Pauses**: Pre-allocating all Canvas2D gradients and reusing typed FFT buffers outside the compositor loop eliminated periodic V8 garbage-collection freezes.
4. **Chromium 76 (Tizen 5.5) CSS Compatibility**: Avoided `inset: 0` and flex `gap` in [`tizen-tv-app/index.html`](tizen-tv-app/index.html) and gated hiding the animated Dm9 ambient loader on `loadeddata` with `videoWidth > 0`.
5. **Single-Peer Signaling Isolation**: [`vite.config.ts`](vite.config.ts) evicts duplicate `studio`/`tv` SSE clients so multiple browser tabs never race WebRTC offers, while still allowing multiple simultaneous `/remote.html` phone remotes.

---

## 🧪 Development & Tests

```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest unit tests (state reducer + multi-track MIDI & WAV exporters)
npm run build       # Production bundle
```

---

## ⭐ Support & Contributing

If you build something wild with this on your TV, drop a ⭐ star on the repo and share a clip! PRs for new TV clients (LG WebOS, Apple TV, Android TV), sample packs, and 3D world shaders are super welcome.

MIT License © 2026 [Osamah Zain (`osazain`)](https://github.com/osazain)

<div align="center">

# 🪩 Disco Live Coder `v2.1` — Local AI Music Superstudio & Invisible DAW

### Talk, hum, beatbox, or jam on Web MIDI from your couch or phone — generate full 48 kHz vocal songs & multi-genre DJ fusions locally on your GPU, switch bar-quantized scenes with 20-level Undo, and beam morphing 3D Three.js worlds + 3D spatial typography natively to your Smart TV in ~50ms.

**100% Local-First · Zero Cloud Fees · Works with Any AI Agent · YuE2-4.6B Neural Engine · Multi-Pass DJ Fusion · Phone Hum/Beatbox · Google GemJam Music Skills**

[![Release v2.1.0](https://img.shields.io/badge/Release-v2.1.0%20Superstudio-ff3b9a.svg)](https://github.com/osazain/disco-live-coder/releases)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0--or--later-34d399.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6.svg)](https://www.typescriptlang.org/)
[![Strudel](https://img.shields.io/badge/Audio-Strudel%20WebAudio-fbbf24.svg)](https://strudel.cc/)
[![YuE2 4.6B](https://img.shields.io/badge/Neural%20Songs-YuE2--RS--FTW--4.6B-a855f7.svg)](docs/YUE2-SUPERSTUDIO-GUIDE.md)
[![Three.js](https://img.shields.io/badge/3D%20Worlds-Three.js-00e5ff.svg)](https://threejs.org/)
[![WebRTC](https://img.shields.io/badge/TV%20Stream-WebRTC%20H.264%20%2B%20Opus-34d399.svg)](TV-SETUP-GUIDE.md)

<br />

![Disco Live Coder Live Studio Preview](docs/demo-preview.gif)

</div>

---

Originally inspired by Google's *Gemini Helium Disco Live Coding* demo, **Disco Live Coder v2.0** evolves from a live-coding toy into a **complete, open-source, 100% local AI Music & Visuals Superstudio**.

Talk naturally from your couch to **any AI coding agent** (Antigravity / Gemini, Claude Code, Codex / ChatGPT, Cursor, Windsurf, Cline) — live-code Strudel tracks in **~50ms**, render full 3–6 minute studio-grade vocal songs locally at **1.8x faster than real time** on a 12 GB GPU via **`YuE2-RS-FTW-4.6B v2`**, split hybrid vocal/bass stems on CPU, auto-critique your mix with **MixLens AI**, and beam 3D audio-reactive worlds straight to your living-room Smart TV over WebRTC.

---

## 🎬 v2.0 1080p Three.js 3D Cinema & Live World Previews (100% Generated Locally on RTX 5070 12 GB)

Every visual below is rendered in **real-time WebGL2 Three.js** (`ACESFilmicToneMapping` + `UnrealBloomPass` + custom GLSL Chromatic Aberration + dynamic 6-shot camera choreography + **Bidirectional 3D World ↔ 3D Spatial Typography** synced to local CPU `faster-whisper` lyrics):

<table>
  <tr>
    <td align="center" width="50%">
      <strong>🌌 The Six-Genre Singularity (5m 22s)</strong><br />
      <em>Pop → Tech House → Dubstep → Hard Techno → Hardstyle → 174 BPM DnB</em><br />
      <sub>6 morphing 3D universes + word-synced kinetic typography</sub><br /><br />
      <img src="docs/demos/singularity-lyric-preview.gif" alt="Six-Genre Singularity 3D Cinema Preview" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>🔊 STRUCTURAL DAMAGE (6m 00s)</strong><br />
      <em>Bass House × Tech House × Half-Time Dubstep Tearout</em><br />
      <sub>1080p Three.js WebGL2 + UnrealBloomPass rendered at ~45 FPS</sub><br /><br />
      <img src="docs/demos/structural-damage-preview.gif" alt="Structural Damage 3D Cinema Preview" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <strong>🌀 HYPNOTIC STATIC (6m 00s)</strong><br />
      <em>Dark Hypnotic Midtempo Bass (98 BPM)</em><br />
      <sub>Swirling crimson-obsidian spiral rings + sub-bass shockwaves</sub><br /><br />
      <img src="docs/demos/hypnotic-static-preview.gif" alt="Hypnotic Static 3D Cinema Preview" width="100%" />
    </td>
    <td align="center" width="50%">
      <strong>⚡ DANGEROUS FREQUENCY (4m 35s)</strong><br />
      <em>3-Drop Heavy Dubstep × Stadium Pop-R&amp;B Anthem (140 BPM)</em><br />
      <sub>Live 3D spatial lyric ribbons reacting bidirectionally with world lighting</sub><br /><br />
      <img src="docs/demos/dangerous-frequency-preview.gif" alt="Dangerous Frequency 3D Cinema Preview" width="100%" />
    </td>
  </tr>
</table>

<div align="center">
  🎧 <strong>Watch &amp; listen to all 11 full-length local neural tracks (3–6 min each) and the 1080p Three.js 3D Cinema Sizzle Reel in <a href="https://github.com/osazain/disco-live-coder/releases">GitHub Releases (<code>v2.0.0</code>)</a>!</strong>
</div>

---

## 🔥 How v2.0 Compares to Google's Original Helium Demo

| Capability | Google Helium Demo | Disco Live Coder `v2.0` Superstudio |
|---|---|---|
| **AI Model Lock-In** | Single proprietary cloud model | **Agent-Agnostic** (Gemini, Claude Code, Codex, Cursor, Windsurf — zero API key required) |
| **Audio Engine** | WebAudio Strudel loops only | **Hybrid Engine:** Live Strudel WebAudio **+** Local **48 kHz `YuE2-RS-FTW-4.6B v2`** full vocal songs |
| **Mix Quality Control** | Manual ear check | **Upgrade 1 — Self-Listening MixLens AI Critic** (`0 VRAM` LUFS / mud / stereo auto-audit) |
| **Live Vocal & Stem Remixing** | None | **Upgrade 2 — Zero-VRAM Hybrid Stem Engine** (`yue2_vox`, `yue2_bass`, `yue2_other` in Strudel) |
| **Hands-Free Couch Control** | Push-to-talk web mic | **Upgrade 3 — Local CPU `faster-whisper` Couch Conductor** (`0 VRAM`, beat-quantized intents) + Phone Remote |
| **Hum / Beatbox to Band** | None | **Upgrade 4 — SheetSage2 Audio-to-ABC Transcriber** bridge (`/api/yue2/transcribe`) |
| **Multi-Genre Neural Fusion** | None | **Upgrade 5 — Agent-Callable Multi-Pass DJ Fusion (`POST /api/yue2/fusion`)**: Beat-locked + Krumhansl-Schmuckler harmonic key-locked pure-genre passes with real DJ transitions (HPF snare roll, tape-stop, silence fake-out), EQ-carved mashup climax & solo-vocal strip-down |
| **Invisible DAW & Phone Perform** | None | **Upgrade 6 — Bar-Quantized Scenes + 20-Level Undo + `<2ms` Offline Command Router** + **YIN Quiet-Hum (`H`) & Spectral-Flux Beatbox (`B`) + Web MIDI (`M`)** — works on **Desktop & any iOS/Android phone (`/remote.html`) over plain LAN HTTP or HTTPS** |
| **Musical Theory Intelligence** | Prompt-only | **Vendored Google Creative Lab `gemjam` Music Skills (`.agents/skills/`, Apache 2.0)**: `symbolic-midi-and-theory` + `audio-harmonic-analysis` built in for every AI agent |
| **3D Visuals & TV Output** | Browser tab | **Morphing Three.js 3D Worlds + Bidirectional 3D Spatial Typography** (`UnrealBloomPass`, 24-band FFT) + **Offline 1080p30 3D Cinema Renderer (`/cinema.html`)** + **Smart TVs (`/tv.html` + Samsung Tizen `.wgt`)** |
| **DAW Export** | None | **1-Click Multi-Track `.mid` (SMF Format 1, 480 PPQ)** + **Master `.wav`** + **`.strudel.js`** |
| **Cloud Cost / Privacy** | Cloud API | **100% Local · Zero Cloud Fees · Zero Data Leaves Your LAN** |

---

## ⚡ 60-Second Quick Start

```bash
git clone https://github.com/osazain/disco-live-coder.git
cd disco-live-coder
npm install
npm run dev
```

1. Open **`http://localhost:5173`** in Chrome or Edge and click **`Arm TV Audio`** once.
2. Open your favorite AI coding agent (**Antigravity / Gemini**, **Claude Code**, **Codex / ChatGPT**, **Cursor**, **Windsurf**) in this repo and say:
   > *"Read `AGENTS.md` and `src/live/scene.ts`. Give me a 2am Tokyo rainstorm UK Garage track with a huge drop and a floating neon pagoda 3D world."*
3. Watch your studio — and your living-room TV — transform in **~50ms** via Vite HMR.

Want to unlock full 48 kHz local vocal song synthesis, MixLens AI mix audits, hybrid stem splitting, and local CPU Whisper couch control? Follow **[`docs/YUE2-SUPERSTUDIO-GUIDE.md`](docs/YUE2-SUPERSTUDIO-GUIDE.md)**.

---

## 🏗️ v2.0 Superstudio Architecture

```mermaid
flowchart LR
  AGENT["Any AI Coding Agent\n(Helium / Claude / Codex / Cursor)"] -->|"~50ms Vite HMR\n(edits src/live/scene.ts)"| STUDIO["GPU Web Studio\nThree.js + Strudel MasterBus"]
  MIC["Couch Mic / Vocal Takes\n(CPU faster-whisper, 0 VRAM)"] -->|"/api/couch/transcribe &\n/api/vocals/save"| STUDIO
  STUDIO <-->|"/api/yue2/*\n(Local Neural Bridge)"| YUE["YuE2-RS-FTW-4.6B v2\n+ MixLens AI + Hybrid Stems"]
  STUDIO -->|"720p30 H.264 +\n192kbps Stereo Opus\n(Direct LAN WebRTC)"| TV["Living-Room Smart TV\n(Tizen .wgt or /tv.html)"]
  PHONE["Couch Phone Remote\n(/remote.html)"] <-->|"Live SSE + Commands"| STUDIO
  STUDIO -->|"1-Click Export"| DAW["Ableton / FL Studio / Logic\n(.mid + .wav + .strudel.js)"]
```

---

## 📊 Local GPU Benchmarks (`YuE2-RS-FTW-4.6B_v2 Q8_0`, RTX 5070 12 GB, CUDA 13)

Every track in the `v2.0.0` demo showcase was generated 100% locally with `--kv-q8 --vae-core 256` at 48 kHz stereo:

| # | Track | Genre | BPM | Length | Render Time | Speed |
|---|---|---|---|---|---|---|
| 01 | **Pop Showcase** | Stadium Pop | 122 | 4m 17s | **139.7s** | **1.84x realtime** |
| 02 | **Sunglasses Indoors** | Tech House | 128 | 4m 59s | **246.9s** | **1.21x realtime** |
| 03 | **Transformer With a Toothache** | Dubstep | 140 | 3m 00s | **123.4s** | **1.46x realtime** |
| 04 | **Berghain Said Maybe** | Hard Techno | 152 | 4m 20s | **207.7s** | **1.25x realtime** |
| 05 | **Hardstyle Showcase** | Hardstyle | 155 | 4m 58s | **~180s** | **1.65x realtime** |
| 06 | **Amen Break Speedrun** | Drum & Bass | 174 | 4m 16s | **~165s** | **1.55x realtime** |
| 07 | **The Six-Genre Singularity** | 6-Genre Fusion Mega-Track | 150 | 5m 22s | **230.3s** | **1.40x realtime** |
| 08 | **STRUCTURAL DAMAGE** | Bass House × Tech House × Dubstep | 128 | 6m 00s | **~295s** | **1.22x realtime** |
| 09 | **HYPNOTIC STATIC** | Dark Hypnotic Midtempo Bass | 98 | 6m 00s | **324.9s** | **1.11x realtime** |
| 10 | **DANGEROUS FREQUENCY** | 3-Drop Heavy Dubstep × Pop-R&B | 140 | 4m 35s | **245.7s** | **1.12x realtime** |
| 11 | **GHOST IN THE PENTHOUSE** | Melodic Trap × Tech House × West Coast × Dubstep | 128 | 4m 25s | **297.5s** | **0.89x realtime** |

---

## 📺 Put It on Your Living-Room TV (Agent-Guided!)

Tell your AI coding agent: **"Read `TV-SETUP-GUIDE.md` and help me put this on my TV."**

- **Fastest (Any Smart TV Browser — 30 seconds):** Open `http://<YOUR-PC-LAN-IP>:5173/tv.html` on your TV and press **ENTER / OK** to unmute Stereo Opus.
- **Native Samsung Tizen App (Zero Browser Chrome + Full Remote Control):**
  ```bash
  npm run tv:pack -- <YOUR-PC-LAN-IP>
  ```
  Sideload the generated `DiscoLiveCoderTV.wgt` via [Apps2Samsung](https://github.com/PatrickSt1991/Apps2Samsung) or Samsung `sdb`. Full guide in **[`TV-SETUP-GUIDE.md`](TV-SETUP-GUIDE.md)**.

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

## 🧠 Hard-Won Engineering Lessons Baked In

1. **The Strudel `AudioContext.close()` Trap (`Opus: 0 pkts`)**: Guarded `AudioContext.prototype.close` in [`src/audio/engine.ts`](src/audio/engine.ts), tapped `AudioNode.prototype.connect` into a persistent `MasterBus` (compressor + limiter + 24-band FFT + WAV recorder), and added a sub-audible 28 Hz keepalive so Chrome's Opus encoder never stalls.
2. **Preventing 360p Downscaling on Smart TVs**: Locked `1280×720 @ 30fps @ 2.5 Mbps` H.264 Constrained Baseline (`42e01f`) / Main (`4d001f`) with `degradationPreference: "maintain-resolution"`.
3. **Zero-Stutter GC Discipline**: Pre-allocated Canvas2D gradients and reused typed FFT buffers outside the compositor loop.
4. **12 GB VRAM Coexistence**: `YuE2-RS-FTW-4.6B v2` runs with `--kv-q8 --vae-core 256`, while MixLens AI, hybrid stem splitting, and `faster-whisper-small.en` run strictly on CPU (`0 VRAM`) so Three.js + WebRTC + neural generation never OOM.
5. **Single-Peer Signaling Isolation**: [`vite.config.ts`](vite.config.ts) evicts duplicate `studio`/`tv` SSE clients so tabs never race WebRTC offers while still supporting multiple simultaneous `/remote.html` phone remotes.

---

## 🧪 Development & Tests

```bash
npm run typecheck   # TypeScript strict check
npm test            # Vitest unit tests (state reducer, DAW MIDI/WAV exporters, Superstudio upgrades)
npm run build       # Production bundle
```

---

## ⭐ Support & Contributing

If you build something wild with this on your TV or GPU, drop a ⭐ star on the repo and share a clip! PRs for new TV clients (LG WebOS, Apple TV, Android TV), 3D world shaders, and local audio model bridges are always welcome.

GNU AGPL-3.0-or-later License © 2026 [Osamah Zain (`osazain`)](https://github.com/osazain) — built with [Strudel](https://strudel.cc/) (`AGPL-3.0-or-later`). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party component attributions.

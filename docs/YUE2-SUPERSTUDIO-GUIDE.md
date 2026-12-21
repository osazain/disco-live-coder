# 🧠 YuE2-RS-FTW-4.6B Local Neural Superstudio Guide

**Disco Live Coder v2.0** works 100% standalone with Strudel WebAudio + Three.js, **and** includes an optional zero-cloud local bridge (`/api/yue2/*` and `/api/couch/*`) that connects directly to **`goldhub/YuE2-RS-FTW-4.6B_v2`** (via `YuE2-Studio` / `yue-server`) plus four **Superstudio Upgrades** that run cleanly on a **12 GB consumer GPU** (verified on an **NVIDIA RTX 5070 12 GB** at **1.8x faster than real time**!).

---

## 1. Architecture Overview

```mermaid
flowchart LR
  VOICE["Couch Mic\n(Hands-Free)"] -->|"/api/couch/transcribe\n(CPU faster-whisper, 0 VRAM)"| INTENT["Beat-Quantized\nConductor Intent"]
  AGENT["Any AI Coding Agent\n(Helium / Claude / Codex / Cursor)"] -->|"~50ms Vite HMR"| STUDIO["Disco Live Coder\nStrudel + Three.js 3D Stage"]
  INTENT --> STUDIO
  STUDIO <-->|"/api/yue2/*\n(Zero-CORS Bridge)"| YUE["YuE2-RS-FTW-4.6B v2\n(Local Q8_0 GGUF, CUDA 13)"]
  YUE -->|"48kHz Stereo WAV"| MIX["MixLens AI Critic\n(0 VRAM Auto-Audit)"]
  YUE -->|"FFmpeg Zero-VRAM"| STEMS["Hybrid Stems\n(yue2_vox / bass / other)"]
  STEMS --> STUDIO
  MIX --> AGENT
  STUDIO -->|"720p30 H.264 +\n192kbps Stereo Opus"| TV["Living-Room Smart TV\n(/tv.html or Tizen .wgt)"]
```

---

## 2. Installing the Optional Local Neural Engine

1. **Download `YuE2-Studio` (portable)** and the **`goldhub/YuE2-RS-FTW-4.6B_v2`** `Q8_0` GGUF (`4.54 GiB`) plus the matching **`Serveurperso/YuE2-GGUF/YuE2-Vae-F32.gguf`** (`506 MiB`).
2. **Place them in a local folder** (or fast NVMe drive for `< 1s` model load) and set your paths in `.env.local` (never commit `.env.local`):
   ```env
   YUE2_API_URL=http://127.0.0.1:8791
   YUE2_ROOT=/path/to/your/YuE2
   COUCH_WHISPER_URL=http://127.0.0.1:8795
   ```
3. **12 GB VRAM Recommended Flags** (`yue-server`):
   ```bash
   yue-server --model YuE2-RS-FTW-4.6B-Q8_0.gguf \
     --vae YuE2-Vae-F32.gguf \
     --device CUDA0 --kv-q8 --vae-core 256 \
     --host 127.0.0.1 --port 8791
   ```
   - `--kv-q8` quantizes KV cache for 12 GB GPUs with virtually zero audio quality loss.
   - `--vae-core 256` keeps peak 48 kHz stereo VAE decode VRAM safe alongside OBS/Three.js.

---

## 3. The 4 Superstudio Upgrades

### Upgrade 1 — Self-Listening Mix Critic (`POST /api/yue2/analyze`)
Runs `mixlens analyze <audio> --ai --genre <genre>` completely on CPU (`0 VRAM`) and returns loudness (`LUFS`), stereo width, frequency mud warnings, and concrete EQ/limiter fixes to your AI coding agent before you even hear the track.

### Upgrade 2 — Zero-VRAM Hybrid Stem Engine (`POST /api/yue2/stems`)
Splits any YuE2-rendered track into three Strudel-ready sample banks (`yue2_vox`, `yue2_bass`, `yue2_other`) in `public/samples/yue2/strudel.json` using phase/spectral FFmpeg DSP (`0 VRAM`).
- Solo the isolated neural vocals (`s("yue2_vox")`), drop live Strudel 808s and hi-hats underneath, and swap genres live without waiting for a re-render.

### Upgrade 3 — Zero-Button Couch Conductor (`POST /api/couch/transcribe`)
Runs local CPU **`faster-whisper-small.en`** (`int8`, `0 VRAM`) on `COUCH_WHISPER_URL` and routes natural couch speech through `parseCouchConductorCommand()` (`src/audio/yue2Superstudio.ts`) into beat-quantized live studio actions (`"drop the bass on bar 1"`, `"switch to hard techno"`, `"solo the vocals"`, `"150 bpm"`).

### Upgrade 4 — Hum-to-Band Transcriber (`POST /api/yue2/transcribe`)
Forwards vocal hums or beatboxing to `yue-server`'s **SheetSage2 + MERT** `/transcribe` endpoint (download `SheetSage2-Q8_0.gguf` + `MERT-v2-FullSong-Q8_0.gguf` from `Serveurperso/YuE2-GGUF`) to turn a 10-second hum into an editable ABC score and full studio arrangement.

---

## 4. Verified Local GPU Benchmarks (RTX 5070 12 GB, CUDA 13)

| Track | Genre | BPM | Final Length | Local GPU Render Time | Speed |
|---|---|---|---|---|---|
| `01_pop` | Stadium Pop | 122 | 4m 17s | **139.7s** | **1.84x realtime** |
| `02_tech_house` | Tech House | 128 | 4m 59s | **246.9s** | **1.21x realtime** |
| `03_dubstep` | Dubstep | 140 | 3m 00s | **123.4s** | **1.46x realtime** |
| `04_hard_techno` | Hard Techno | 152 | 4m 20s | **207.7s** | **1.25x realtime** |
| `06_dnb` | Drum & Bass | 174 | 4m 16s | **~165s** | **1.55x realtime** |
| `07_fusion_megamix` | 6-Genre Singularity | 150 | 5m 22s | **230.3s** | **1.40x realtime** |
| `08_structural_damage` | Bass House x Tech House x Dubstep | 128 | 6m 00s | **~295s** | **1.22x realtime** |

*Zero cloud API fees. Zero rate limits. 48 kHz stereo output.*

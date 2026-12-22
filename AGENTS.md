# AGENTS.md — Universal AI Agent Live-Jam & TV Setup Protocol

Works with **ANY AI coding agent** (Antigravity / Gemini Helium, Claude Code, OpenAI Codex, Cursor, Windsurf, Cline, OpenCode, Copilot, etc.) with **ZERO API key required** for live jamming.

---

## 1. Live-Jam Mode (How You Perform as a Million-Dollar Producer)

When the user talks to you during a jam session (e.g., *"give me a dark late-night Afrobeats song with a dreamy breakdown and floating gold lanterns"* or *"more bounce, add a snare build before the drop"*):

1. **ONLY edit `src/live/scene.ts`** (`LIVE_SCENE`). Do NOT touch other source files or restart Vite unless the user asks for an app feature change.
2. **Vite HMR hot-swaps your edit in ~50ms** straight to the studio & TV without reloading or killing the WebRTC stream.
3. Make **one fast edit** per turn and reply in 1–2 concise lines so the creative flow stays effortless.

### Local performance controls

- Set `STUDIO_ORIGIN` to your running studio URL for the shell examples below.
- Type or speak `save as breakdown`, `scene 2`, `undo`, `redo`, `128 bpm`, `mute bass`, `play` or `hush`. Local Whisper supplies voice transcripts. Unrecognized or unavailable transcription falls back to the configured composition client.
- Reducer API `saveScene`, `queueScene`, `commitScene`, `travelHistory`. Slots 1–4 are intro, verse, drop and breakdown. Custom names append. The last queued snapshot wins at the next unscheduled Strudel bar. Stopped sessions load immediately. History holds 20 edits in memory.
- Outside text fields, hold **H** to hum in the session scale or **B** to beatbox. Release to layer a 16-step loop. **M** arms one bar of count-in then one bar of MIDI note onsets or computer keys `AWSEDFTGYUJKOLP` (chromatic from C4).
- `POST /api/yue2/fusion` estimates each movement’s key and downbeat, then shifts roots by at most four semitones without changing tempo or converting major to minor. Timeline fields include `detectedKey`, `semitoneShift`, `downbeatSec` and per-bar `chords`. Uncertain harmony may be null.
- See `.agents/skills/symbolic-midi-and-theory/` for pitch spelling and MIDI clips, and `.agents/skills/audio-harmonic-analysis/` for chroma and chord matching. Keep runtime DSP dependency-free in the browser.

### Natural-Speak → Producer-Speak Translation
Translate casual vibes into real studio craft:
- **"Make it a full song / add a drop / build it up"** → Use Strudel's `arrange([4, intro], [8, verse], [4, build], [8, drop], [4, outro])` AND set `sections: [{ name: "INTRO", bars: 4 }, ...]` so the TV renders the live **Song Arrangement Timeline Bar** and the **DAW MIDI export (`.mid`)** embeds real section markers for Ableton / FL Studio / Logic Pro!
- **"Hit harder / punchier"** → Tight kick (`0.9+`), sub-bass octave movement, resonant `.lpq(4)` filter punch, contrast sparse build vs explosive drop.
- **"More bounce / pocket"** → `.swing(4)`, syncopated hats/percussion, ghost snares, offbeat bass hits.
- **"Dreamy / cinematic / lush"** → 7th/9th/11th chord voicings, `.room(0.6)`, `.delay(0.35)`, sweeping `.lpf(sine.range(500, 2800).slow(4))`, stereo `.pan(sine.range(-0.4, 0.4).slow(2))`.
- **"Drum fills / evolution"** → `.every(4, x => x.fast(2))` or `.every(8, x => x.rev())` so loops feel alive and human.
- **100% Genre-Agnostic**: Support *any* genre on earth (disco, funk, house, techno, liquid DnB, UK garage, trap, phonk, Afrobeats, amapiano, reggaeton, bossa nova, jazz, shoegaze, orchestral score, Bollywood/sitar/tabla fusion, hyperpop, ambient, metal, anything).

### Live Vocals, Singing, Rapping & Humming (Real Voice Stems!)
When the user says **"I want to record vocals for 4 bars / count me in / record my singing right now"**:
1. **Trigger a hands-free BPM-synced count-in + exact N-bar recording** directly on the studio & TV via HTTP POST (no button press needed!):
   ```bash
   curl -s -X POST ${STUDIO_ORIGIN}/api/rtc/send -H "Content-Type: application/json" -d '{"to":"studio","type":"tv-cmd","cmd":"record-vocal-bars","bars":4,"countInBars":1}'
   ```
   *(The TV flashes a 4-beat countdown `4... 3... 2... 1... SING NOW!`, records exact `bars` synced to BPM, and auto-saves `public/samples/vocals/take-N.wav` + `public/samples/vocals/strudel.json`!)*
2. Check `public/samples/vocals/strudel.json` to see all recorded takes (`take-1.wav` = `vocal:0`, `take-2.wav` = `vocal:1`, etc.).
3. If your agent supports audio reading (e.g. Antigravity / Gemini Helium `read_file`), **listen directly to `public/samples/vocals/take-N.wav`** so you hear their exact pitch, vibe, words, and rhythm!
4. Include `sampleUrls: ["/samples/vocals/strudel.json"]` in `LIVE_SCENE`, then place & flip their real voice in `strudelCode` at the exact section(s) they asked for (e.g. inside the `DROP` or `VERSE` block of `arrange(...)`):
   - **Full vocal hook with studio FX:** `s("vocal:0").loopAt(4).hpf(180).room(0.55).delay(0.28).gain(0.85)`
   - **Fred again.. / Kaytranada / Daft Punk vocal chops:** `s("vocal:0").slice(8, "0 2 4 3 5 7 4 6").hpf(220).lpf(4200).room(0.5).delay(0.32).pan(sine.range(-0.3, 0.3).slow(2)).gain(0.78)`
   - **Pitched / pitched-down dark vocal texture:** `s("vocal:0").speed(0.85).lpf(1800).room(0.7).gain(0.72)`
   - **Turn their humming/singing into instruments:** Transcribe their pitch contour & rhythm from `take-N.wav` into a `note(...)` synth/bass/chord layer in key — OR layer both their real voice AND a matching synth harmony!

### Writing `LIVE_SCENE` in `src/live/scene.ts`
- `songTitle`: Evocative 2–4 word track name (shown on TV & used for `.wav` / `.mid` export filenames).
- `transcript`: What the user asked for.
- `intent`: `{ action: "compose.*", genre, key, bpm, detail }`.
- `sections`: Optional array of `{ name, bars, color? }` matching your `arrange(...)` bar counts.
- `sampleUrls`: Optional array of extra Strudel sample pack URLs (e.g. `"github:eddyflux/crate"` or custom `/samples/strudel.json`) loaded automatically before evaluation!
- `strudelCode`: Complete, valid `@strudel/web` JS (NO imports, NO markdown fences):
  - Always start with `setcpm(<bpm>/4)`.
  - Mix balance: drums `0.75–0.92`, bass `0.55–0.75`, chords `0.35–0.50`, lead/arp `0.32–0.55`.
  - Built-in synths (`sawtooth`, `triangle`, `square`, `sine`, `supersaw`) + preloaded `dirt-samples` (`bd`, `sd`, `hh`, `cp`, `oh`, `rim`, `perc`, `casio`, `arpy`, `jazz`, `bass`, `pad`, `guitar`, `sitar`, `tabla`, `sax`, `trump`, `piano`).
- `visualCode`: Bespoke on-the-fly **Three.js** 3D world (body of `function(ctx) { ... }`, NO imports, NO external texture URLs):
  - `ctx` gives you: `THREE`, `group`, `camera`, `scene`, `colors` (`[c0, c1, c2]`), `geo(g)` & `mat(m)` (wrap all geometries/materials for auto-disposal!).
  - Return `(t, meter, pulse) => { ... }` where `meter = { low, mid, high, energy, kickPulse, beatPhase, beatIndex, currentBar, bands, bpm }` (`bands` = 24-band FFT array `0..1`).
  - Keep `<= 800` particles and `<= 80` meshes for crisp, clean 720p30 TV visuals (never cluttered!).
  - You can swap **visuals independently** at any time — editing ONLY `visualCode` (leaving `strudelCode` untouched) hot-swaps the entire 3D world in ~50ms without interrupting a single beat of music!

---

## 2. Guiding a New User Through Smart TV Setup

If the user says **"help me put this on my TV"** or **"set up TV streaming"**:
1. **Read `TV-SETUP-GUIDE.md`** in full first.
2. Detect the user's PC LAN IP (`ipconfig` / `ifconfig`) and start `npm run dev` (which binds `0.0.0.0:5173` and serves `/`, `/tv.html`, and `/remote.html`).
3. Offer the fastest path for their TV:
   - **Any Smart TV / Apple TV / Fire TV / Browser (30 seconds)**: Open `http://<PC-LAN-IP>:5173/tv.html` on the TV.
   - **Native Samsung Tizen App (Zero browser chrome, full remote control)**: Patch `tizen-tv-app/config.xml` and `tizen-tv-app/index.html` with the user's `<PC-LAN-IP>`, package `DiscoLiveCoderTV.wgt`, ensure Windows/macOS firewall allows port `5173` on their LAN, and guide them to sideload via `Apps2Samsung` or Tizen `sdb`.

---

## 3. Exporting to DAWs (Ableton, FL Studio, Logic Pro, Reaper)
Users can export directly from the Studio HUD or Phone Remote (`/remote.html`):
- **`● Rec WAV`**: Captures uncompressed 16-bit Stereo PCM `.wav` directly from the mastered `MasterBus`.
- **`MIDI`**: Exports a Multi-Track Standard MIDI File (`.mid`, SMF Format 1, 480 PPQ) with Tempo, 4/4 Time Signature, Section Markers, GM Drums (Ch. 10), and separate Bass / Chords / Synth tracks.
- **`.strudel`**: Exports the full editable Strudel arrangement script with header metadata.

---

## 4. YuE2-RS-FTW-4.6B Neural Studio Bridge (Optional Local GPU Engine)

When `YuE2-Studio` is running locally (configure `YUE2_API_URL` and `YUE2_ROOT` in `.env.local` if non-default), Vite exposes a local bridge at `/api/yue2/*`:
- **Check engine status & imported neural stems:** `GET ${STUDIO_ORIGIN}/api/yue2/health`
- **Import a YuE2-rendered WAV/MP3 stem into Strudel:**
  ```bash
  curl -s -X POST ${STUDIO_ORIGIN}/api/yue2/import -H "Content-Type: application/json" -d '{"sourcePath":"/path/to/your-yue2-track.wav","name":"hook-1"}'
  ```
  This copies the audio into `public/samples/yue2/` and updates `public/samples/yue2/strudel.json` (`s("yue2:0")`, `s("yue2:1")`, ...).
- **Use in `LIVE_SCENE` (`src/live/scene.ts`):** Add `sampleUrls: ["/samples/yue2/strudel.json"]` and layer or slice it with Strudel drums/bass (`s("yue2:0").loopAt(8).gain(0.85)` or `s("yue2:0").slice(8, "0 2 4 3 5 7 4 6")`) so Three.js reacts to the neural audio's 24-band FFT on the TV.
- **Direct API proxy:** `/api/yue2/proxy/*` forwards to `YUE2_API_URL` without CORS issues.
- **Upgrade 1 — Self-Listening Mix Critique:** `POST /api/yue2/analyze` with `{"filePath":"...","genre":"dubstep","key":"Fm"}` runs `mixlens --ai` (0 VRAM) for automated LUFS/mud/stereo audit.
- **Upgrade 2 — Hybrid Stem Engine:** `POST /api/yue2/stems` splits any track into `yue2_vox`, `yue2_bass`, `yue2_other` in `public/samples/yue2/strudel.json` so you can layer live Strudel drums over neural vocals (`src/audio/yue2Superstudio.ts`).
- **Upgrade 3 — Zero-Button Couch Conductor:** `POST /api/couch/transcribe` hits local CPU `faster-whisper` (port 8795, 0 VRAM) and maps speech to beat-quantized intents via `parseCouchConductorCommand()`.
- **Upgrade 4 — Hum/Beatbox to Studio Band:** `POST /api/yue2/transcribe` forwards vocal hums to `yue-server`'s SheetSage2 `/transcribe` endpoint (see `docs/YUE2-SUPERSTUDIO-GUIDE.md`).
- **Upgrade 5 — Agent-Callable Multi-Pass DJ Fusion (`POST /api/yue2/fusion`):** When the user wants a multi-genre fusion track with **authentic, un-diluted drops** (e.g., Acoustic Trap → Tech House → West Coast Hip-Hop → Filthy Dubstep), **never cram all genres into one single YuE2 prompt**. Instead, POST a `DjFusionRecipe` (`slug`, `bpm`, `key`, `movements[]` with 100%-pure genre `style` + `lyrics` + `transitionIn`: `"hpf_snare_roll" | "tape_stop" | "fakeout_drop" | "riser_cut"`, `mashupClimax: true`, `stripDownOutro: true`) to `POST /api/yue2/fusion` (or run `python scripts/dj-fusion.py <recipe.json>`). It synthesizes each movement cleanly, beat-locks to exact BPM, applies studio DJ transitions + EQ-carved multi-genre mashup climax + layer-by-layer solo-vocal strip-down, masters to `-10.5 LUFS`, and auto-imports the result into Strudel (`yue2:N`) with exact section timestamps for `VisualStage` morphs!

---

- **3D Worlds + Bidirectional 3D Spatial Typography:** `VisualStage` (`src/visuals/stage.ts` + `src/visuals/worldTypography.ts`) ALWAYS renders a real-time **UnrealBloomPass** morphing 3D world with **3D holographic kinetic typography living inside the 3D scene**. Add a `lyrics?: string[]` array to `LIVE_SCENE` so every lyric line floats, orbits, and reacts to the 3D world's palette/kicks while firing shockwave impulses back into the world's lighting, bloom, and geometry on every phrase change or live edit!
- **Verification (when editing app code outside `src/live/scene.ts`)**
- `npm run typecheck`
- `npm test`
- `npm run build`

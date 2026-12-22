import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, normalize, resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";

interface SseClient {
  role: "studio" | "tv" | "remote";
  res: ServerResponse;
}

function findBrowserExecutable(): string | null {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

/**
 * Zero-dependency WebRTC signaling relay (SSE + POST) + PC Auto-Wake embedded in Vite.
 * When the Samsung TV app opens and no studio tab is connected yet, Vite automatically
 * launches Chrome/Edge on your host machine with --autoplay-policy=no-user-gesture-required
 * to http://localhost:5173/?autobeam=1 so the RTX 5070 studio boots hands-free!
 */
function tvSignalingPlugin(): Plugin {
  const clients = new Set<SseClient>();
  let lastAutoLaunchMs = 0;

  function hasRole(role: "studio" | "tv" | "remote"): boolean {
    for (const c of clients) {
      if (c.role === role) return true;
    }
    return false;
  }

  function broadcastTo(targetRole: "studio" | "tv" | "remote", payload: unknown): void {
    const line = `data: ${JSON.stringify(payload)}\n\n`;
    for (const c of clients) {
      if (c.role === targetRole) {
        c.res.write(line);
      }
    }
  }

  function maybeAutoWakeStudio(): boolean {
    if (hasRole("studio")) return false;
    const now = Date.now();
    if (now - lastAutoLaunchMs < 15_000) return true;
    const browser = findBrowserExecutable();
    if (!browser) return false;

    lastAutoLaunchMs = now;
    try {
      const child = spawn(
        browser,
        [
          "--autoplay-policy=no-user-gesture-required",
          "--new-window",
          "http://localhost:5173/?autobeam=1",
        ],
        { detached: true, stdio: "ignore" }
      );
      child.unref();
      return true;
    } catch {
      return false;
    }
  }

  return {
    name: "tv-webrtc-signaling",
    configureServer(server) {
      server.middlewares.use("/api/rtc/events", (req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? "", "http://localhost");
        const rawRole = url.searchParams.get("role");
        const role: "studio" | "tv" | "remote" =
          rawRole === "tv" ? "tv" : rawRole === "remote" ? "remote" : "studio";

        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "Access-Control-Allow-Origin": "*",
        });
        res.write(`data: ${JSON.stringify({ type: "connected", role })}\n\n`);

        const client: SseClient = { role, res };
        // Evict any stale duplicate client of studio/tv so two studio tabs
        // can NEVER race WebRTC offers against the Samsung TV.
        // Multiple phone remotes are allowed simultaneously.
        if (role !== "remote") {
          for (const existing of clients) {
            if (existing.role === role) {
              try {
                existing.res.end();
              } catch {
                // ignore
              }
              clients.delete(existing);
            }
          }
        }
        clients.add(client);

        if (role === "tv") {
          if (hasRole("studio")) {
            res.write(
              `data: ${JSON.stringify({
                type: "progress",
                percent: 45,
                message: "Studio Host online — locking 720p30 HD stream...",
              })}\n\n`
            );
          } else {
            const woke = maybeAutoWakeStudio();
            res.write(
              `data: ${JSON.stringify({
                type: "progress",
                percent: 32,
                message: woke
                  ? "Waking GPU Studio automatically..."
                  : "Waiting for Studio Host (http://localhost:5173)...",
              })}\n\n`
            );
          }
        } else if (role === "remote") {
          broadcastTo("studio", { type: "remote-joined" });
        }

        if (role === "tv" || role === "studio") {
          broadcastTo(role === "tv" ? "studio" : "tv", { type: "peer-joined", role });
        }

        const keepAlive = setInterval(() => {
          res.write(": ping\n\n");
        }, 15_000);

        req.on("close", () => {
          clearInterval(keepAlive);
          clients.delete(client);
          if (role === "tv" || role === "studio") {
            broadcastTo(role === "tv" ? "studio" : "tv", { type: "peer-left", role });
          }
        });
      });

      server.middlewares.use("/api/rtc/send", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405);
          res.end();
          return;
        }
        let raw = "";
        req.on("data", (chunk) => {
          raw += String(chunk);
        });
        req.on("end", () => {
          try {
            const msg = JSON.parse(raw) as {
              to?: "studio" | "tv" | "remote";
              [k: string]: unknown;
            };
            if (msg.to === "studio" || msg.to === "tv" || msg.to === "remote") {
              broadcastTo(msg.to, msg);
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end('{"ok":true}');
          } catch {
            res.writeHead(400);
            res.end('{"ok":false}');
          }
        });
      });

      // Live Vocal Stem Recorder endpoint -> saves 16-bit WAV takes into public/samples/vocals/
      // and updates public/samples/vocals/strudel.json so Strudel & any AI agent can play s("vocal:N")!
      server.middlewares.use("/api/vocals/save", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405);
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        req.on("end", () => {
          try {
            const vocalsDir = resolve(process.cwd(), "public", "samples", "vocals");
            mkdirSync(vocalsDir, { recursive: true });
            const existing = readdirSync(vocalsDir)
              .filter((f) => /^take-\d+\.wav$/u.test(f))
              .sort((a, b) => {
                const na = Number(/\d+/u.exec(a)?.[0] ?? 0);
                const nb = Number(/\d+/u.exec(b)?.[0] ?? 0);
                return na - nb;
              });
            const nextNum = existing.length + 1;
            const filename = `take-${nextNum}.wav`;
            const wavBuf = Buffer.concat(chunks);
            writeFileSync(resolve(vocalsDir, filename), wavBuf);

            const allTakes = [...existing, filename];
            const manifest = {
              _base: "/samples/vocals/",
              vocal: allTakes,
            };
            writeFileSync(
              resolve(vocalsDir, "strudel.json"),
              JSON.stringify(manifest, null, 2)
            );

            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: true,
                index: allTakes.length - 1,
                filename,
                manifestUrl: "/samples/vocals/strudel.json",
                takes: allTakes,
              })
            );
          } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              })
            );
          }
        });
      });
    },
  };
}

/**
 * Optional local bridge to YuE2-Studio (default http://127.0.0.1:8791) + local YuE2 directory (YUE2_ROOT).
 * Gracefully reports offline when YuE2-Studio isn't running so Disco Live Coder
 * remains zero-dependency for standalone users.
 */
function yue2BridgePlugin(): Plugin {
  const YUE2_API_BASE = process.env.YUE2_API_URL ?? "http://127.0.0.1:8791";
  const YUE2_ROOT = process.env.YUE2_ROOT ?? resolve(process.cwd(), "yue2-studio");

  function getYue2SamplesDir(): string {
    return resolve(process.cwd(), "public", "samples", "yue2");
  }

  function readYue2Manifest(): { _base: string; yue2: string[] } {
    const dir = getYue2SamplesDir();
    const manifestPath = resolve(dir, "strudel.json");
    if (existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as {
          _base?: string;
          yue2?: unknown;
        };
        if (Array.isArray(parsed.yue2)) {
          return {
            _base: parsed._base ?? "/samples/yue2/",
            yue2: parsed.yue2.filter((x): x is string => typeof x === "string"),
          };
        }
      } catch {
        // fall through to rebuild
      }
    }
    if (!existsSync(dir)) return { _base: "/samples/yue2/", yue2: [] };
    const wavs = readdirSync(dir)
      .filter((f) => /\.(wav|mp3|ogg|flac)$/iu.test(f))
      .sort();
    return { _base: "/samples/yue2/", yue2: wavs };
  }

  function sanitizeSlug(raw: string): string {
    const cleaned = raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/gu, "-")
      .replace(/^-+|-+$/gu, "")
      .slice(0, 48);
    return cleaned || `track-${Date.now()}`;
  }

  return {
    name: "yue2-studio-bridge",
    configureServer(server) {
      // GET /api/yue2/health -> checks local YuE2-Studio API + staged SMB assets
      server.middlewares.use("/api/yue2/health", async (_req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        let apiOnline = false;
        let apiStatus: number | null = null;
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 1500);
          const r = await fetch(YUE2_API_BASE, { signal: ctrl.signal });
          clearTimeout(timer);
          apiOnline = true;
          apiStatus = r.status;
        } catch {
          apiOnline = false;
        }

        const appExe = resolve(YUE2_ROOT, "app", "YuE2-Studio.exe");
        const v2Model = resolve(
          YUE2_ROOT,
          "models",
          "YuE2-RS-FTW-4.6B_v2",
          "YuE2-RS-FTW-4.6B-Q8_0.gguf"
        );
        const manifest = readYue2Manifest();

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            apiOnline,
            apiStatus,
            apiBase: YUE2_API_BASE,
            stagedApp: existsSync(appExe),
            stagedModelV2Q8: existsSync(v2Model),
            samples: manifest.yue2,
            manifestUrl: "/samples/yue2/strudel.json",
          })
        );
      });

      // GET /api/yue2/samples -> lists imported YuE2 stems/tracks available to Strudel as s("yue2:N")
      server.middlewares.use("/api/yue2/samples", (_req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        const manifest = readYue2Manifest();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, manifestUrl: "/samples/yue2/strudel.json", ...manifest }));
      });

      // POST /api/yue2/import -> imports either raw audio bytes OR JSON { sourcePath, name } from YUE2_ROOT
      // into public/samples/yue2/ and updates public/samples/yue2/strudel.json
      server.middlewares.use("/api/yue2/import", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405);
          res.end('{"ok":false,"error":"Method not allowed"}');
          return;
        }

        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        req.on("end", () => {
          try {
            const bodyBuf = Buffer.concat(chunks);
            const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
            const samplesDir = getYue2SamplesDir();
            mkdirSync(samplesDir, { recursive: true });

            let filename: string;
            if (contentType.includes("application/json")) {
              const payload = JSON.parse(bodyBuf.toString("utf8")) as {
                sourcePath?: string;
                name?: string;
              };
              if (!payload.sourcePath) {
                res.writeHead(400, { "Content-Type": "application/json" });
                res.end('{"ok":false,"error":"Missing sourcePath"}');
                return;
              }
              const normRoot = normalize(YUE2_ROOT).toLowerCase();
              const normSrc = normalize(payload.sourcePath);
              if (!normSrc.toLowerCase().startsWith(normRoot)) {
                res.writeHead(403, { "Content-Type": "application/json" });
                res.end('{"ok":false,"error":"sourcePath must be inside YUE2_ROOT"}');
                return;
              }
              if (!existsSync(normSrc)) {
                res.writeHead(404, { "Content-Type": "application/json" });
                res.end('{"ok":false,"error":"sourcePath not found"}');
                return;
              }
              const ext = extname(normSrc) || ".wav";
              const slug = sanitizeSlug(payload.name ?? basename(normSrc, ext));
              filename = `${slug}${ext.toLowerCase()}`;
              copyFileSync(normSrc, resolve(samplesDir, filename));
            } else {
              const url = new URL(req.url ?? "", "http://localhost");
              const slug = sanitizeSlug(url.searchParams.get("name") ?? `yue2-${Date.now()}`);
              filename = `${slug}.wav`;
              writeFileSync(resolve(samplesDir, filename), bodyBuf);
            }

            const manifest = readYue2Manifest();
            const existingIdx = manifest.yue2.indexOf(filename);
            const index = existingIdx >= 0 ? existingIdx : manifest.yue2.length;
            if (existingIdx < 0) {
              manifest.yue2.push(filename);
            }
            writeFileSync(
              resolve(samplesDir, "strudel.json"),
              JSON.stringify(manifest, null, 2)
            );

            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: true,
                index,
                sampleName: `yue2:${index}`,
                filename,
                manifestUrl: "/samples/yue2/strudel.json",
                samples: manifest.yue2,
              })
            );
          } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              })
            );
          }
        });
      });

      // Upgrade 1: POST /api/yue2/analyze -> Self-Listening MixLens AI Audio Critique (0 VRAM)
      server.middlewares.use("/api/yue2/analyze", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405);
          res.end('{"ok":false,"error":"Method not allowed"}');
          return;
        }
        let raw = "";
        req.on("data", (c) => {
          raw += String(c);
        });
        req.on("end", () => {
          try {
            const body = JSON.parse(raw) as { filePath?: string; genre?: string; key?: string };
            if (!body.filePath || !existsSync(body.filePath)) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end('{"ok":false,"error":"filePath missing or not found"}');
              return;
            }
            const mixlens = resolve(YUE2_ROOT, "app", "resources", "analysis-tools", "mixlens.exe");
            if (!existsSync(mixlens)) {
              res.writeHead(503, { "Content-Type": "application/json" });
              res.end('{"ok":false,"error":"mixlens.exe not found"}');
              return;
            }
            const args = ["analyze", body.filePath, "--ai"];
            if (body.genre) args.push("--genre", body.genre);
            if (body.key) args.push("--key", body.key);
            const stdout = execFileSync(mixlens, args, { encoding: "utf8", timeout: 45_000 });
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, report: stdout }));
          } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
          }
        });
      });

      // Upgrade 2: POST /api/yue2/stems -> Zero-VRAM FFmpeg Hybrid Stem Splitter (vox/bass/other)
      // Registers yue2_vox, yue2_bass, yue2_other into public/samples/yue2/strudel.json
      server.middlewares.use("/api/yue2/stems", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405);
          res.end('{"ok":false,"error":"Method not allowed"}');
          return;
        }
        let raw = "";
        req.on("data", (c) => {
          raw += String(c);
        });
        req.on("end", () => {
          try {
            const body = JSON.parse(raw) as { sourcePath?: string; name?: string; bpm?: number };
            if (!body.sourcePath || !existsSync(body.sourcePath)) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end('{"ok":false,"error":"sourcePath missing or not found"}');
              return;
            }
            const slug = sanitizeSlug(body.name ?? basename(body.sourcePath, extname(body.sourcePath)));
            const stemsDir = resolve(getYue2SamplesDir(), "stems", slug);
            mkdirSync(stemsDir, { recursive: true });

            const voxOut = resolve(stemsDir, "vox.wav");
            const bassOut = resolve(stemsDir, "bass.wav");
            const otherOut = resolve(stemsDir, "other.wav");

            // Fast zero-VRAM frequency + mid/side stem isolation via FFmpeg
            execFileSync("ffmpeg", [
              "-y", "-hide_banner", "-loglevel", "error", "-i", body.sourcePath,
              "-af", "pan=mono|c0=0.5*c0+0.5*c1,highpass=f=220,lowpass=f=4800",
              "-ar", "48000", "-ac", "2", voxOut,
            ], { timeout: 60_000 });
            execFileSync("ffmpeg", [
              "-y", "-hide_banner", "-loglevel", "error", "-i", body.sourcePath,
              "-af", "lowpass=f=180",
              "-ar", "48000", "-ac", "2", bassOut,
            ], { timeout: 60_000 });
            execFileSync("ffmpeg", [
              "-y", "-hide_banner", "-loglevel", "error", "-i", body.sourcePath,
              "-af", "stereotools=mlev=0.35:slev=1.25,highpass=f=180",
              "-ar", "48000", "-ac", "2", otherOut,
            ], { timeout: 60_000 });

            const samplesDir = getYue2SamplesDir();
            const manifestPath = resolve(samplesDir, "strudel.json");
            const manifest: Record<string, unknown> = existsSync(manifestPath)
              ? (JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>)
              : { _base: "/samples/yue2/", yue2: [] };

            const appendStem = (bank: string, rel: string) => {
              const arr = Array.isArray(manifest[bank]) ? [...(manifest[bank] as string[])] : [];
              if (!arr.includes(rel)) arr.push(rel);
              manifest[bank] = arr;
              return arr.indexOf(rel);
            };
            const voxIdx = appendStem("yue2_vox", `stems/${slug}/vox.wav`);
            const bassIdx = appendStem("yue2_bass", `stems/${slug}/bass.wav`);
            const otherIdx = appendStem("yue2_other", `stems/${slug}/other.wav`);
            writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              ok: true,
              slug,
              bpm: body.bpm ?? 128,
              manifestUrl: "/samples/yue2/strudel.json",
              stems: {
                vox: `yue2_vox:${voxIdx}`,
                bass: `yue2_bass:${bassIdx}`,
                other: `yue2_other:${otherIdx}`,
              },
            }));
          } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
          }
        });
      });

      // Upgrade 3: POST /api/couch/transcribe -> Local CPU faster-whisper (127.0.0.1:8795, 0 VRAM)
      server.middlewares.use("/api/couch/transcribe", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on("end", async () => {
          try {
            const upstream = await fetch("http://127.0.0.1:8795/transcribe", {
              method: "POST",
              headers: { "Content-Type": "audio/wav" },
              body: Buffer.concat(chunks),
            });
            const text = await upstream.text();
            res.writeHead(upstream.status, { "Content-Type": "application/json" });
            res.end(text);
          } catch (err) {
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              ok: false,
              error: "Local couch_whisper.py server not running on 127.0.0.1:8795",
              detail: err instanceof Error ? err.message : String(err),
            }));
          }
        });
      });

      // Upgrade 4: POST /api/yue2/transcribe -> SheetSage2 Audio-to-ABC-Score on yue-server (:18087)
      server.middlewares.use("/api/yue2/transcribe", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on("end", async () => {
          try {
            const yueServerUrl = process.env.YUE_SERVER_URL ?? "http://127.0.0.1:18087";
            const upstream = await fetch(`${yueServerUrl}/transcribe`, {
              method: "POST",
              headers: { "Content-Type": String(req.headers["content-type"] ?? "audio/wav") },
              body: Buffer.concat(chunks),
            });
            const text = await upstream.text();
            res.writeHead(upstream.status, { "Content-Type": "application/json" });
            res.end(text);
          } catch (err) {
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end(JSON.stringify({
              ok: false,
              error: "yue-server /transcribe unreachable (start yue-server with --transcriber <sheetsage.gguf>)",
              detail: err instanceof Error ? err.message : String(err),
            }));
          }
        });
      });

      // POST /api/perform/analyze?mode=hum|beatbox&bpm=128&key=F%20minor -> Universal Phone/Browser Hum & Beatbox analyzer
      server.middlewares.use("/api/perform/analyze", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
          return;
        }
        const url = new URL(req.url ?? "/", "http://localhost");
        const mode = (url.searchParams.get("mode") ?? "hum").toLowerCase() === "beatbox" ? "beatbox" : "hum";
        const bpm = Number(url.searchParams.get("bpm") ?? "128") || 128;
        const key = (url.searchParams.get("key") ?? "C minor").slice(0, 32);
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on("end", () => {
          const tmpFile = resolve(tmpdir(), `dlc-perform-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.audio`);
          try {
            const buf = Buffer.concat(chunks);
            if (buf.length < 256) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: "Empty audio clip" }));
              return;
            }
            writeFileSync(tmpFile, buf);
            const scriptPath = resolve(process.cwd(), "scripts", "analyze-perform.py");
            const proc = spawnSync("python", [scriptPath, tmpFile, mode, String(bpm), key], {
              encoding: "utf8",
              timeout: 45_000,
              maxBuffer: 4 * 1024 * 1024,
            });
            try { unlinkSync(tmpFile); } catch { /* ignore */ }
            if (proc.status !== 0) {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: proc.stderr || proc.stdout || "analyze-perform failed" }));
              return;
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(proc.stdout.trim() || JSON.stringify({ ok: false, error: "Empty analyzer response" }));
          } catch (err) {
            try { unlinkSync(tmpFile); } catch { /* ignore */ }
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
          }
        });
      });

      // POST /api/yue2/fusion -> Upgrade 5: Agent-Callable Multi-Pass Beat-Locked DJ Fusion Engine
      server.middlewares.use("/api/yue2/fusion", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method !== "POST") {
          res.writeHead(405, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Method not allowed" }));
          return;
        }
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on("end", () => {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as {
              slug?: string;
              bpm?: number;
              key?: string;
              movements?: unknown[];
              mashupClimax?: boolean;
              stripDownOutro?: boolean;
              autoImportToStrudel?: boolean;
              outputDir?: string;
            };
            if (!Array.isArray(body.movements) || body.movements.length < 2) {
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: "movements array with at least 2 pure-genre sections is required" }));
              return;
            }
            const slug = sanitizeSlug(body.slug ?? `fusion-${Date.now()}`);
            const outDir = body.outputDir ? resolve(body.outputDir) : resolve(getYue2SamplesDir(), "fusion", slug);
            mkdirSync(outDir, { recursive: true });
            const recipePath = resolve(outDir, `${slug}.recipe.json`);
            writeFileSync(
              recipePath,
              JSON.stringify(
                {
                  slug,
                  bpm: body.bpm ?? 128,
                  key: body.key ?? "F minor",
                  movements: body.movements,
                  mashupClimax: body.mashupClimax ?? true,
                  stripDownOutro: body.stripDownOutro ?? true,
                  outputDir: outDir,
                  yueServerUrl: process.env.YUE_SERVER_URL ?? "http://127.0.0.1:18087",
                },
                null,
                2
              )
            );
            const scriptPath = resolve(process.cwd(), "scripts", "dj-fusion.py");
            const proc = spawnSync("python", [scriptPath, recipePath], {
              encoding: "utf8",
              timeout: 900_000,
              maxBuffer: 20 * 1024 * 1024,
            });
            if (proc.status !== 0) {
              res.writeHead(500, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ ok: false, error: proc.stderr || proc.stdout || "dj-fusion failed" }));
              return;
            }
            const parsed = JSON.parse(proc.stdout.trim().split(/\r?\n/).pop() || "{}") as {
              ok?: boolean;
              wavPath?: string;
              mp3Path?: string;
              timeline?: unknown[];
              durationSec?: number;
            };
            let strudelSample: string | undefined;
            if (body.autoImportToStrudel !== false && parsed.wavPath && existsSync(parsed.wavPath)) {
              const samplesDir = getYue2SamplesDir();
              mkdirSync(samplesDir, { recursive: true });
              const targetName = `${slug}_fusion.wav`;
              copyFileSync(parsed.wavPath, resolve(samplesDir, targetName));
              const manifest = readYue2Manifest();
              if (!manifest.yue2.includes(targetName)) manifest.yue2.push(targetName);
              writeFileSync(resolve(samplesDir, "strudel.json"), JSON.stringify(manifest, null, 2));
              const idx = manifest.yue2.indexOf(targetName);
              strudelSample = `yue2:${idx}`;
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ...parsed, strudelSample, recipePath }));
          } catch (err) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
          }
        });
      });

      // ALL /api/yue2/proxy/* -> transparent local proxy to YuE2-Studio Axum API (127.0.0.1:8791)
      server.middlewares.use("/api/yue2/proxy", (req: IncomingMessage, res: ServerResponse) => {
        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
        const subPath = req.url ?? "/";
        const targetUrl = `${YUE2_API_BASE}${subPath.startsWith("/") ? subPath : `/${subPath}`}`;
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        req.on("end", async () => {
          try {
            const hasBody = req.method !== "GET" && req.method !== "HEAD" && chunks.length > 0;
            const upstream = await fetch(targetUrl, {
              method: req.method ?? "GET",
              headers: req.headers["content-type"]
                ? { "Content-Type": String(req.headers["content-type"]) }
                : undefined,
              body: hasBody ? Buffer.concat(chunks) : undefined,
            });
            const ct = upstream.headers.get("content-type") ?? "application/octet-stream";
            const buf = Buffer.from(await upstream.arrayBuffer());
            res.writeHead(upstream.status, { "Content-Type": ct });
            res.end(buf);
          } catch (err) {
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: false,
                error: "YuE2-Studio local API is unreachable",
                detail: err instanceof Error ? err.message : String(err),
              })
            );
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [tvSignalingPlugin(), yue2BridgePlugin()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    hmr: {
      clientPort: 5173,
    },
  },
  build: {
    target: "es2022",
  },
});

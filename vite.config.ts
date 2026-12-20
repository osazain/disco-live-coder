import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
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
 * launches Chrome/Edge on ZainOsa with --autoplay-policy=no-user-gesture-required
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

export default defineConfig({
  plugins: [tvSignalingPlugin()],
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

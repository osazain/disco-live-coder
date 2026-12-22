import type { AudioMeterSnapshot } from "../audio/engine";
import type { SessionState, StreamEvent } from "../types/session";

export type TvOverlayMode = "stream" | "code" | "cinema";

export interface RemoteCommand {
  cmd: string;
  value?: string | number | Record<string, unknown>;
  bars?: number;
  countInBars?: number;
}

export interface TvBroadcaster {
  start(): void;
  stop(): void;
  isStreaming(): boolean;
  replaceAudioStream(stream: MediaStream): void;
  setSession(state: SessionState): void;
  setOverlayMode(mode: TvOverlayMode): void;
  getOverlayMode(): TvOverlayMode;
  showToast(title: string, subtitle?: string, accent?: string): void;
  pushEvent(ev: StreamEvent): void;
  broadcastRemoteState(extra?: Record<string, unknown>): void;
  dispose(): void;
}

// Sweet spot for Samsung TU6900 (21_KANTSU2E_UHD_BASIC1, Tizen 5.5):
// Crisp 1280x720 HD @ locked 30fps @ 2.5 Mbps H.264 Constrained Baseline/Main.
// maintain-resolution prevents Chrome from ever dropping to 360p, while 2.5 Mbps
// 720p30 decodes effortlessly on the TV's chip with zero 5-second stutters.
const STREAM_W = 1280;
const STREAM_H = 720;
const STREAM_FPS = 30;
const FRAME_INTERVAL_MS = 1000 / STREAM_FPS;
const MAX_VIDEO_BITRATE = 2_500_000;

function boostOpusStereoSdp(sdp: string): string {
  return sdp.replace(
    /a=fmtp:(\d+)\s+([^\r\n]*minptime=10[^\r\n]*)/gu,
    "a=fmtp:$1 $2;stereo=1;sprop-stereo=1;maxaveragebitrate=192000"
  );
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * Composites the GPU 3D WebGL canvas + broadcast-grade TV HUD
 * (JSON_STREAM / LIVE_CODE / CINEMA modes, 24-band FFT spectrum, 4-beat clock,
 * hot-swap flash banners) onto a clean 720p30 stream and beams video +
 * mastered 192 kbps Stereo Opus audio over low-latency WebRTC to the Samsung TV.
 */
export function createTvBroadcaster(opts: {
  stageCanvas: HTMLCanvasElement;
  ensureAudioReady: () => Promise<void>;
  getAudioStream: () => MediaStream | null;
  getAudioMeter?: () => AudioMeterSnapshot;
  onConnected?: () => void;
  onRemoteCommand?: (command: RemoteCommand) => void;
  onStatus?: (status: string) => void;
}): TvBroadcaster {
  const compCanvas = document.createElement("canvas");
  compCanvas.width = STREAM_W;
  compCanvas.height = STREAM_H;
  const ctx2d = compCanvas.getContext("2d", { alpha: false });

  // Pre-allocate gradients ONCE outside the render loop to eliminate GC pauses
  const bottomGrad = ctx2d ? ctx2d.createLinearGradient(0, 410, 0, STREAM_H) : null;
  if (bottomGrad) {
    bottomGrad.addColorStop(0, "rgba(6, 4, 12, 0)");
    bottomGrad.addColorStop(1, "rgba(6, 4, 12, 0.78)");
  }
  const topGrad = ctx2d ? ctx2d.createLinearGradient(0, 0, 0, 125) : null;
  if (topGrad) {
    topGrad.addColorStop(0, "rgba(6, 4, 12, 0.68)");
    topGrad.addColorStop(1, "rgba(6, 4, 12, 0)");
  }

  let active = false;
  let rafId = 0;
  let lastDrawMs = 0;
  let statsTimer: number | null = null;
  let sse: EventSource | null = null;
  let pc: RTCPeerConnection | null = null;
  let pendingTvIce: RTCIceCandidateInit[] = [];
  let currentSession: SessionState | null = null;
  let overlayMode: TvOverlayMode = "stream";
  let lastStatsSummary = "Ready";
  const recentEvents: StreamEvent[] = [];

  // Hot-swap / action toast state
  let toastTitle = "";
  let toastSubtitle = "";
  let toastAccent = "#ff3b9a";
  let toastExpiresMs = 0;

  async function postSignal(
    to: "tv" | "remote",
    payload: Record<string, unknown>
  ): Promise<void> {
    await fetch("/api/rtc/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to, ...payload }),
    }).catch(() => {});
  }

  function showToast(title: string, subtitle = "", accent = "#ff3b9a"): void {
    toastTitle = title;
    toastSubtitle = subtitle;
    toastAccent = accent;
    toastExpiresMs = performance.now() + 2800;
  }

  function broadcastRemoteState(extra?: Record<string, unknown>): void {
    if (!currentSession) return;
    const meter = opts.getAudioMeter?.();
    const totalBars = currentSession.sections.reduce((s, x) => s + x.bars, 0);
    let activeSection = "";
    if (totalBars > 0 && meter) {
      const barInSong = meter.currentBar % totalBars;
      let acc = 0;
      for (const sec of currentSession.sections) {
        if (barInSong >= acc && barInSong < acc + sec.bars) {
          activeSection = `${sec.name} (Bar ${barInSong + 1}/${totalBars})`;
          break;
        }
        acc += sec.bars;
      }
    }
    void postSignal("remote", {
      type: "studio-state",
      songTitle: currentSession.songTitle,
      genre: currentSession.genre,
      key: currentSession.key,
      bpm: currentSession.bpm,
      world: currentSession.visuals.archetype,
      palette: currentSession.visuals.palette,
      activeSection,
      overlayMode,
      isPlaying: meter?.isPlaying ?? false,
      isRecording: meter?.isRecording ?? false,
      tvConnected: pc?.connectionState === "connected",
      stats: lastStatsSummary,
      transcript: currentSession.lastSummary,
      ...extra,
    });
  }

  function waitForIceGathering(peer: RTCPeerConnection): Promise<void> {
    if (peer.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const timeout = window.setTimeout(done, 4000);
      function done(): void {
        window.clearTimeout(timeout);
        peer.removeEventListener("icegatheringstatechange", check);
        resolve();
      }
      function check(): void {
        if (peer.iceGatheringState === "complete") done();
      }
      peer.addEventListener("icegatheringstatechange", check);
    });
  }

  function drawSpectrumBars(
    ctx: CanvasRenderingContext2D,
    bands: number[],
    x: number,
    y: number,
    w: number,
    h: number,
    palette: [string, string, string]
  ): void {
    const count = Math.min(24, bands.length);
    if (count === 0) return;
    const gap = 4;
    const barW = (w - gap * (count - 1)) / count;
    for (let i = 0; i < count; i++) {
      const val = Math.min(1, Math.max(0.05, bands[i] ?? 0));
      const barH = Math.max(4, val * h);
      const bx = x + i * (barW + gap);
      const by = y + (h - barH);
      ctx.fillStyle = i < 8 ? palette[0] : i < 16 ? palette[1] : palette[2];
      ctx.globalAlpha = 0.45 + val * 0.55;
      ctx.fillRect(bx, by, barW, barH);
    }
    ctx.globalAlpha = 1;
  }

  function drawBeatClockPill(
    ctx: CanvasRenderingContext2D,
    meter: AudioMeterSnapshot,
    palette: [string, string, string]
  ): void {
    const pillW = 248;
    const pillH = 44;
    const x = STREAM_W - pillW - 30;
    const y = 24;

    drawRoundedRect(ctx, x, y, pillW, pillH, 22);
    ctx.fillStyle = "rgba(10, 7, 20, 0.72)";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = meter.isPlaying ? "rgba(255, 255, 255, 0.22)" : "rgba(251, 191, 36, 0.45)";
    ctx.stroke();

    // 4-beat step dots
    for (let i = 0; i < 4; i++) {
      const activeBeat = meter.isPlaying && meter.beatIndex === i;
      const cx = x + 22 + i * 20;
      const cy = y + pillH / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, activeBeat ? 6 : 4, 0, Math.PI * 2);
      ctx.fillStyle = activeBeat
        ? i === 0
          ? palette[0]
          : palette[1]
        : "rgba(255, 255, 255, 0.22)";
      ctx.fill();
    }

    // BPM + state label
    ctx.font = '700 15px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = meter.isRecording
      ? "#fb7185"
      : meter.isDucked
      ? "#fbbf24"
      : meter.isPlaying
      ? "#f8f5ff"
      : "#fbbf24";
    const recSec = Math.floor(meter.recordingSeconds);
    const label = meter.isRecording
      ? `● REC ${recSec}s`
      : meter.isDucked
      ? "DUCKED"
      : meter.isPlaying
      ? `${meter.bpm} BPM`
      : "HUSHED";
    ctx.fillText(label, x + 106, y + 27);

    // Overlay mode tag
    ctx.font = '600 11px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = "rgba(248, 245, 255, 0.52)";
    const modeTag =
      overlayMode === "stream" ? "JSON" : overlayMode === "code" ? "CODE" : "CINE";
    ctx.fillText(modeTag, x + 196, y + 26);
  }

  function drawArrangementTimeline(
    ctx: CanvasRenderingContext2D,
    meter: AudioMeterSnapshot,
    palette: [string, string, string]
  ): void {
    const sections = currentSession?.sections;
    if (!sections || sections.length === 0) return;

    const totalBars = sections.reduce((sum, s) => sum + s.bars, 0);
    if (totalBars <= 0) return;

    const barW = 540;
    const barH = 26;
    const x = (STREAM_W - barW) / 2;
    const y = STREAM_H - 38;

    const activeBar = meter.isPlaying ? meter.currentBar % totalBars : 0;
    const exactBarProgress = meter.isPlaying
      ? (activeBar + (meter.beatIndex + meter.beatPhase) / 4) / totalBars
      : 0;

    drawRoundedRect(ctx, x - 6, y - 5, barW + 12, barH + 10, 10);
    ctx.fillStyle = "rgba(8, 6, 18, 0.72)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.stroke();

    let cursorX = x;
    let barOffset = 0;
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i]!;
      const segW = (sec.bars / totalBars) * barW;
      const isCurrent = activeBar >= barOffset && activeBar < barOffset + sec.bars;
      const segColor = sec.color ?? palette[i % 3] ?? "#ff3b9a";

      drawRoundedRect(ctx, cursorX + 1.5, y, Math.max(8, segW - 3), barH, 5);
      ctx.fillStyle = isCurrent ? segColor : "rgba(255, 255, 255, 0.1)";
      ctx.globalAlpha = isCurrent ? 0.85 : 0.7;
      ctx.fill();
      ctx.globalAlpha = 1;

      ctx.font = isCurrent
        ? '700 12px "JetBrains Mono", Consolas, monospace'
        : '500 11px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = isCurrent ? "#06040b" : "rgba(248, 245, 255, 0.72)";
      if (segW > 42) {
        ctx.fillText(sec.name.slice(0, 8), cursorX + 7, y + 17);
      }

      cursorX += segW;
      barOffset += sec.bars;
    }

    // Playhead needle
    const needleX = x + exactBarProgress * barW;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(needleX - 1.5, y - 4, 3, barH + 8);
  }

  function drawToastBanner(ctx: CanvasRenderingContext2D, nowMs: number): void {
    const remaining = toastExpiresMs - nowMs;
    if (remaining <= 0 || !toastTitle) return;

    const alpha =
      remaining < 450 ? Math.max(0, remaining / 450) : Math.min(1, (2800 - remaining) / 220);
    const slideY = (1 - Math.min(1, (2800 - remaining) / 220)) * -18;

    ctx.save();
    ctx.globalAlpha = alpha;
    const w = 540;
    const h = toastSubtitle ? 64 : 46;
    const x = (STREAM_W - w) / 2;
    const y = 22 + slideY;

    drawRoundedRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = "rgba(10, 7, 22, 0.86)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = toastAccent;
    ctx.stroke();

    // Accent bar
    ctx.fillStyle = toastAccent;
    ctx.fillRect(x + 14, y + 12, 4, h - 24);

    ctx.font = '700 17px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = "#ffffff";
    ctx.fillText(toastTitle.slice(0, 48), x + 28, y + (toastSubtitle ? 29 : 29));

    if (toastSubtitle) {
      ctx.font = '500 13px "JetBrains Mono", Consolas, monospace';
      ctx.fillStyle = "rgba(248, 245, 255, 0.78)";
      ctx.fillText(toastSubtitle.slice(0, 62), x + 28, y + 50);
    }
    ctx.restore();
  }

  function renderCompositeFrame(nowMs = performance.now()): void {
    if (!active || !ctx2d) return;
    rafId = requestAnimationFrame(renderCompositeFrame);

    if (nowMs - lastDrawMs < FRAME_INTERVAL_MS - 1.5) return;
    lastDrawMs = nowMs;

    // 1. Draw 3D WebGL stage full-bleed with aspect-preserving cover crop
    const sw = opts.stageCanvas.width;
    const sh = opts.stageCanvas.height;
    if (sw > 0 && sh > 0) {
      const srcAspect = sw / sh;
      const dstAspect = STREAM_W / STREAM_H;
      if (srcAspect > dstAspect) {
        const cropW = sh * dstAspect;
        ctx2d.drawImage(
          opts.stageCanvas,
          (sw - cropW) / 2,
          0,
          cropW,
          sh,
          0,
          0,
          STREAM_W,
          STREAM_H
        );
      } else {
        const cropH = sw / dstAspect;
        ctx2d.drawImage(
          opts.stageCanvas,
          0,
          (sh - cropH) / 2,
          sw,
          cropH,
          0,
          0,
          STREAM_W,
          STREAM_H
        );
      }
    }

    const meter: AudioMeterSnapshot = opts.getAudioMeter?.() ?? {
      low: 0,
      mid: 0,
      high: 0,
      energy: 0,
      kickPulse: 0,
      beatPhase: 0,
      beatIndex: 0,
      currentBar: 0,
      bands: [],
      isPlaying: false,
      isDucked: false,
      isRecording: false,
      recordingSeconds: 0,
      bpm: currentSession?.bpm ?? 122,
    };
    const palette: [string, string, string] = currentSession?.visuals.palette ?? [
      "#ff3b9a",
      "#00e5ff",
      "#8b5cf6",
    ];

    if (overlayMode === "cinema") {
      // Pure unobstructed 3D stage + sleek bottom-center 24-band spectrum bar
      if (bottomGrad) {
        ctx2d.fillStyle = bottomGrad;
        ctx2d.fillRect(0, 560, STREAM_W, STREAM_H - 560);
      }
      drawSpectrumBars(ctx2d, meter.bands, (STREAM_W - 420) / 2, STREAM_H - 96, 420, 44, palette);
      drawArrangementTimeline(ctx2d, meter, palette);
      drawBeatClockPill(ctx2d, meter, palette);
      drawToastBanner(ctx2d, nowMs);
      return;
    }

    // 2. Subtle top & bottom vignettes (pre-allocated) for crisp 720p couch readability
    if (topGrad) {
      ctx2d.fillStyle = topGrad;
      ctx2d.fillRect(0, 0, STREAM_W, 125);
    }
    if (bottomGrad) {
      ctx2d.fillStyle = bottomGrad;
      ctx2d.fillRect(0, 410, STREAM_W, STREAM_H - 410);
    }

    // 3. Top-left Google-demo style header
    ctx2d.font = '700 15px "JetBrains Mono", Consolas, monospace';
    ctx2d.fillStyle = palette[0];
    const titlePrefix = currentSession?.songTitle ? ` · ${currentSession.songTitle.toUpperCase()}` : "";
    ctx2d.fillText((overlayMode === "code" ? "LIVE_STRUDEL_CODE" : "JSON_STREAM") + titlePrefix, 34, 40);

    if (currentSession) {
      ctx2d.font = '500 18px "JetBrains Mono", Consolas, monospace';
      ctx2d.fillStyle = "rgba(248, 245, 255, 0.94)";
      const header = `"genre": "${currentSession.genre}", "key": "${currentSession.key}", "bpm": ${currentSession.bpm}, "world": "${currentSession.visuals.archetype}"`;
      ctx2d.fillText(header, 34, 67);
    }

    // 4. Top-right live 4-beat clock + BPM pill
    drawBeatClockPill(ctx2d, meter, palette);

    // 5. Mode-specific main overlay
    if (overlayMode === "code") {
      const codeLines = (
        currentSession?.strudelCode || "// Blank canvas — talk to Helium or press 1-7 on TV remote"
      )
        .split("\n")
        .slice(0, 16);
      const cardX = 34;
      const cardY = 96;
      const cardW = 860;
      const cardH = Math.min(540, 44 + codeLines.length * 28);

      drawRoundedRect(ctx2d, cardX, cardY, cardW, cardH, 14);
      ctx2d.fillStyle = "rgba(8, 6, 18, 0.72)";
      ctx2d.fill();
      ctx2d.lineWidth = 1;
      ctx2d.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx2d.stroke();

      ctx2d.font = '500 16px "JetBrains Mono", Consolas, monospace';
      let ly = cardY + 34;
      for (const line of codeLines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("//")) {
          ctx2d.fillStyle = "rgba(180, 170, 210, 0.6)";
        } else if (trimmed.startsWith("setcpm") || trimmed.startsWith("stack")) {
          ctx2d.fillStyle = palette[0];
        } else if (trimmed.includes("note(")) {
          ctx2d.fillStyle = "#60a5fa";
        } else if (trimmed.includes("s(")) {
          ctx2d.fillStyle = "#fbbf24";
        } else {
          ctx2d.fillStyle = "#f8f5ff";
        }
        ctx2d.fillText(line.slice(0, 84), cardX + 20, ly);
        ly += 28;
      }
    } else {
      // Classic Google Demo JSON_STREAM entries (bottom-left)
      const visible = recentEvents.slice(-3);
      let y = STREAM_H - 28 - visible.length * 74;
      for (const ev of visible) {
        ctx2d.font = '600 17px "JetBrains Mono", Consolas, monospace';
        ctx2d.fillStyle = "#60a5fa";
        ctx2d.fillText(`"t": ${ev.t}`, 34, y);
        ctx2d.fillStyle = "#ff8c5a";
        ctx2d.fillText(`"event": "${ev.event}"`, 185, y);

        ctx2d.fillStyle = "#f8f5ff";
        ctx2d.fillText(`"transcript": "${ev.transcript.slice(0, 68)}"`, 34, y + 24);

        if (ev.intent) {
          ctx2d.fillStyle = "#fbbf24";
          const detail = ev.intent.detail ? ` — ${ev.intent.detail.slice(0, 44)}` : "";
          ctx2d.fillText(`"intent": { "action": "${ev.intent.action}" }${detail}`, 34, y + 48);
        }
        y += 74;
      }
    }

    // 6. Bottom-right live 24-band stereo FFT spectrum analyzer
    drawSpectrumBars(ctx2d, meter.bands, STREAM_W - 310, STREAM_H - 122, 276, 76, palette);

    // 7. Full-song Arrangement Timeline bar (when sections are defined)
    drawArrangementTimeline(ctx2d, meter, palette);

    // 8. Animated Hot-Swap / Action Toast Banner
    drawToastBanner(ctx2d, nowMs);
  }

  function startStatsMonitor(peer: RTCPeerConnection): void {
    if (statsTimer !== null) window.clearInterval(statsTimer);
    statsTimer = window.setInterval(async () => {
      if (peer !== pc || peer.connectionState !== "connected") return;
      try {
        const stats = await peer.getStats();
        let fps = 0;
        let audioPkts = 0;
        stats.forEach((report) => {
          if (report.type === "outbound-rtp" && report.kind === "video") {
            fps = Math.round((report as { framesPerSecond?: number }).framesPerSecond ?? 0);
          }
          if (report.type === "outbound-rtp" && report.kind === "audio") {
            audioPkts = (report as { packetsSent?: number }).packetsSent ?? 0;
          }
        });
        const audioPct = Math.round((opts.getAudioMeter?.().energy ?? 0) * 100);
        lastStatsSummary = `720p@${fps || STREAM_FPS}fps H.264 · Opus: ${audioPkts} pkts · Audio: ${audioPct}%`;
        opts.onStatus?.(`LIVE ON TV (${lastStatsSummary})`);
        broadcastRemoteState();
      } catch {
        // ignore stats read errors
      }
    }, 3000);
  }

  async function createOfferForTv(): Promise<void> {
    // Guarantee live MasterBus + continuous Opus PCM stream BEFORE creating the WebRTC offer
    await opts.ensureAudioReady();

    if (pc) {
      pc.close();
      pc = null;
    }
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }

    await postSignal("tv", {
      type: "progress",
      percent: 68,
      message: "Negotiating 720p30 H.264 Baseline + Stereo Opus Link...",
    });

    pc = new RTCPeerConnection({ iceServers: [] });
    const peer = pc;
    pendingTvIce = [];

    // 1. Video track (720p30, prefer H.264 Constrained Baseline/Main for Samsung Tizen 5.5)
    const videoStream = compCanvas.captureStream(STREAM_FPS);
    for (const track of videoStream.getVideoTracks()) {
      const transceiver = peer.addTransceiver(track, {
        direction: "sendonly",
        streams: [videoStream],
      });
      const codecs = RTCRtpSender.getCapabilities("video")?.codecs ?? [];
      const h264Baseline = codecs.filter(
        (c) =>
          c.mimeType.toLowerCase() === "video/h264" &&
          (c.sdpFmtpLine?.includes("42e01f") || c.sdpFmtpLine?.includes("42001f"))
      );
      const h264Main = codecs.filter(
        (c) =>
          c.mimeType.toLowerCase() === "video/h264" &&
          c.sdpFmtpLine?.includes("4d001f")
      );
      const h264Other = codecs.filter(
        (c) =>
          c.mimeType.toLowerCase() === "video/h264" &&
          !h264Baseline.includes(c) &&
          !h264Main.includes(c)
      );
      const rest = codecs.filter((c) => c.mimeType.toLowerCase() !== "video/h264");
      const ordered = [...h264Baseline, ...h264Main, ...h264Other, ...rest];
      if (ordered.length > 0) {
        transceiver.setCodecPreferences(ordered);
      }

      const params = transceiver.sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (params.encodings[0]) {
        params.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
        params.encodings[0].maxFramerate = STREAM_FPS;
        params.encodings[0].scaleResolutionDownBy = 1;
        params.degradationPreference = "maintain-resolution";
        await transceiver.sender.setParameters(params).catch(() => {});
      }
    }

    // 2. Stereo Opus audio track (always live from MasterBus)
    const audioStream = opts.getAudioStream();
    if (audioStream) {
      for (const track of audioStream.getAudioTracks()) {
        peer.addTrack(track, audioStream);
      }
    }

    peer.onicecandidate = (ev) => {
      if (ev.candidate) {
        void postSignal("tv", { type: "ice", candidate: ev.candidate });
      }
    };

    peer.onconnectionstatechange = () => {
      if (peer !== pc) return;
      if (peer.connectionState === "connected") {
        opts.onStatus?.("LIVE ON SAMSUNG TV (720p30 H.264 + Stereo Opus)");
        opts.onConnected?.();
        startStatsMonitor(peer);
        broadcastRemoteState();
      } else if (peer.connectionState === "disconnected" || peer.connectionState === "failed") {
        opts.onStatus?.("TV disconnected — waiting for Samsung TV app...");
        broadcastRemoteState();
      }
    };

    const offer = await peer.createOffer();
    const boostedOffer: RTCSessionDescriptionInit = {
      type: offer.type,
      sdp: offer.sdp ? boostOpusStereoSdp(offer.sdp) : offer.sdp,
    };
    await peer.setLocalDescription(boostedOffer);
    await waitForIceGathering(peer);
    if (peer !== pc) return;

    await postSignal("tv", {
      type: "progress",
      percent: 88,
      message: "Locking 720p30 Hardware Decoder & Stereo Opus...",
    });
    await postSignal("tv", { type: "offer", sdp: peer.localDescription });
    opts.onStatus?.("Sending 720p30 H.264 + Stereo Opus stream to Samsung TV...");
  }

  function start(): void {
    if (active) return;
    active = true;
    rafId = requestAnimationFrame(renderCompositeFrame);

    sse = new EventSource("/api/rtc/events?role=studio");
    sse.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as {
          type?: string;
          role?: string;
          cmd?: string;
          value?: string | number;
          bars?: number;
          countInBars?: number;
          sdp?: RTCSessionDescriptionInit;
          candidate?: RTCIceCandidateInit;
        };
        if (msg.type === "tv-ready") {
          void createOfferForTv();
        } else if (msg.type === "remote-joined") {
          broadcastRemoteState();
        } else if (msg.type === "tv-cmd" && msg.cmd) {
          opts.onRemoteCommand?.({
            cmd: msg.cmd,
            value: msg.value,
            bars: msg.bars,
            countInBars: msg.countInBars,
          });
        } else if (msg.type === "answer" && msg.sdp && pc) {
          const peer = pc;
          void peer
            .setRemoteDescription(new RTCSessionDescription(msg.sdp))
            .then(async () => {
              if (peer !== pc) return;
              const candidates = pendingTvIce.splice(0);
              for (const candidate of candidates) {
                await peer.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
              }
            })
            .catch(() => {});
        } else if (msg.type === "ice" && msg.candidate && pc) {
          if (pc.remoteDescription) {
            void pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
          } else {
            pendingTvIce.push(msg.candidate);
          }
        }
      } catch {
        // ignore malformed signaling packets
      }
    };
    opts.onStatus?.("TV Broadcast ARMED — open Disco Live Coder on your Samsung TV.");
  }

  function stop(): void {
    active = false;
    cancelAnimationFrame(rafId);
    if (statsTimer !== null) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
    sse?.close();
    sse = null;
    pc?.close();
    pc = null;
    opts.onStatus?.("TV Broadcast stopped.");
  }

  function replaceAudioStream(stream: MediaStream): void {
    if (!pc) return;
    const nextTrack = stream.getAudioTracks()[0];
    if (!nextTrack) return;
    const sender = pc.getSenders().find((s) => s.track?.kind === "audio");
    if (sender) {
      void sender.replaceTrack(nextTrack).catch(() => {});
    }
  }

  return {
    start,
    stop,
    isStreaming: () => active,
    replaceAudioStream,
    setSession(state) {
      currentSession = state;
      broadcastRemoteState();
    },
    setOverlayMode(mode) {
      overlayMode = mode;
      const names: Record<TvOverlayMode, string> = {
        stream: "JSON_STREAM Overlay",
        code: "LIVE STRUDEL CODE Overlay",
        cinema: "CINEMA MODE (Pure 3D)",
      };
      showToast(names[mode], "Press LEFT / RIGHT on TV remote to switch", "#00e5ff");
      broadcastRemoteState();
    },
    getOverlayMode: () => overlayMode,
    showToast,
    pushEvent(ev) {
      recentEvents.push(ev);
      if (recentEvents.length > 10) recentEvents.shift();
    },
    broadcastRemoteState,
    dispose() {
      stop();
    },
  };
}

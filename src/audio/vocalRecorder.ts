import { encodeStereoWav } from "../export/dawExport";

export interface SavedVocalTake {
  index: number;
  filename: string;
  manifestUrl: string;
  durationSec: number;
}

export interface VocalRecorder {
  start(): Promise<void>;
  stopAndSave(): Promise<SavedVocalTake | null>;
  isRecording(): boolean;
  getDurationSec(): number;
}

/**
 * Records clean uncompressed mic audio (singing, hooks, ad-libs, beatboxing)
 * and saves it directly to /api/vocals/save -> public/samples/vocals/take-N.wav
 * + strudel.json so it is instantly playable as s("vocal:N") in Strudel and
 * readable by any AI agent (Helium, Claude Code, Codex, Cursor, etc.).
 */
export function createVocalRecorder(): VocalRecorder {
  let recording = false;
  let startMs = 0;
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let proc: ScriptProcessorNode | null = null;
  let muteGain: GainNode | null = null;
  let leftChunks: Float32Array[] = [];
  let rightChunks: Float32Array[] = [];
  let sampleRate = 48000;

  function cleanup(): void {
    try {
      source?.disconnect();
      proc?.disconnect();
      muteGain?.disconnect();
    } catch {
      // ignore
    }
    if (stream) {
      for (const t of stream.getTracks()) t.stop();
    }
    source = null;
    proc = null;
    muteGain = null;
    stream = null;
    ctx = null;
  }

  return {
    async start(): Promise<void> {
      if (recording) return;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      ctx = new AudioContext();
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      sampleRate = ctx.sampleRate || 48000;
      leftChunks = [];
      rightChunks = [];

      source = ctx.createMediaStreamSource(stream);
      proc = ctx.createScriptProcessor(4096, 2, 2);
      muteGain = ctx.createGain();
      muteGain.gain.value = 0;

      // Mark internal nodes so MasterBus tap does NOT route raw mic back into speakers/TV
      (source as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode = true;
      (proc as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode = true;
      (muteGain as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode = true;

      proc.onaudioprocess = (ev) => {
        if (!recording) return;
        const inL = ev.inputBuffer.getChannelData(0);
        const inR =
          ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;
        leftChunks.push(new Float32Array(inL));
        rightChunks.push(new Float32Array(inR));
      };

      source.connect(proc);
      proc.connect(muteGain);
      muteGain.connect(ctx.destination);
      recording = true;
      startMs = performance.now();
    },

    async stopAndSave(): Promise<SavedVocalTake | null> {
      if (!recording) return null;
      recording = false;
      const durationSec = Math.max(0.1, (performance.now() - startMs) / 1000);
      const l = leftChunks;
      const r = rightChunks;
      const sr = sampleRate;
      leftChunks = [];
      rightChunks = [];
      cleanup();

      if (l.length === 0) return null;
      const wav = encodeStereoWav(l, r, sr);
      const res = await fetch("/api/vocals/save", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }),
      });
      if (!res.ok) {
        throw new Error(`Failed to save vocal take (${res.status})`);
      }
      const data = (await res.json()) as {
        ok?: boolean;
        index?: number;
        filename?: string;
        manifestUrl?: string;
      };
      if (!data.ok || typeof data.index !== "number" || !data.filename || !data.manifestUrl) {
        return null;
      }
      return {
        index: data.index,
        filename: data.filename,
        manifestUrl: data.manifestUrl,
        durationSec,
      };
    },

    isRecording: () => recording,
    getDurationSec: () => (recording ? (performance.now() - startMs) / 1000 : 0),
  };
}

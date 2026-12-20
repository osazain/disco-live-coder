import { USAGE_GUARDRAILS } from "../gemini/schema";

export interface RecordedClip {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  sizeBytes: number;
}

export type CaptureMode = "couch_vad" | "push_to_talk";

export interface VoiceCaptureCallbacks {
  onClipReady: (clip: RecordedClip) => void;
  onSpeechStateChange?: (isSpeaking: boolean) => void;
  onLevel?: (rms: number, threshold: number) => void;
  onAutoSleep?: () => void;
  onError?: (message: string) => void;
}

export interface VoiceCaptureController {
  startCouchMode(): Promise<void>;
  stopCouchMode(): void;
  isCouchModeActive(): boolean;
  startPushToTalk(): Promise<void>;
  stopPushToTalk(): Promise<void>;
  isRecording(): boolean;
  setSensitivity(threshold: number): void;
  dispose(): void;
}

function pickBestAudioMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "audio/webm";
}

export function createVoiceCapture(callbacks: VoiceCaptureCallbacks): VoiceCaptureController {
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let timeData: Float32Array<ArrayBuffer> | null = null;

  let recorder: MediaRecorder | null = null;
  let chunks: BlobPart[] = [];
  let recordingStartMs = 0;
  let maxCapTimer: number | null = null;

  let couchActive = false;
  let vadRafId = 0;
  let speechThreshold = 0.045;
  let lastVoiceMs = 0;
  let lastActivityMs = 0;
  let isCurrentlyRecording = false;
  let discardNextClip = false;

  async function ensureMicStream(): Promise<MediaStream> {
    if (stream && stream.active) return stream;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone API unavailable in this browser.");
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    return stream;
  }

  function clearMaxCapTimer(): void {
    if (maxCapTimer !== null) {
      window.clearTimeout(maxCapTimer);
      maxCapTimer = null;
    }
  }

  function beginRecorder(mediaStream: MediaStream): void {
    if (isCurrentlyRecording) return;
    const mimeType = pickBestAudioMimeType();
    chunks = [];
    discardNextClip = false;

    const options: MediaRecorderOptions = {
      mimeType,
      audioBitsPerSecond: USAGE_GUARDRAILS.audioBitsPerSecond,
    };

    try {
      recorder = new MediaRecorder(mediaStream, options);
    } catch {
      recorder = new MediaRecorder(mediaStream);
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onstop = () => {
      clearMaxCapTimer();
      isCurrentlyRecording = false;
      callbacks.onSpeechStateChange?.(false);

      const durationSec = (performance.now() - recordingStartMs) / 1000;
      const actualMime = recorder?.mimeType || mimeType;
      const blob = new Blob(chunks, { type: actualMime });
      chunks = [];

      if (discardNextClip) return;
      if (durationSec < USAGE_GUARDRAILS.minSpeechSeconds || blob.size < 400) {
        return; // Ignore brief coughs/clicks — $0 spent
      }

      callbacks.onClipReady({
        blob,
        mimeType: actualMime,
        durationSec,
        sizeBytes: blob.size,
      });
    };

    recordingStartMs = performance.now();
    isCurrentlyRecording = true;
    callbacks.onSpeechStateChange?.(true);
    recorder.start(200);

    maxCapTimer = window.setTimeout(() => {
      if (recorder && recorder.state === "recording") {
        recorder.stop();
      }
    }, USAGE_GUARDRAILS.maxClipSeconds * 1000);
  }

  function stopRecorder(discard = false): void {
    clearMaxCapTimer();
    discardNextClip = discard;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
    } else {
      isCurrentlyRecording = false;
      callbacks.onSpeechStateChange?.(false);
    }
  }

  function releaseStream(): void {
    stopRecorder(true);
    cancelAnimationFrame(vadRafId);
    if (audioCtx) {
      void audioCtx.close();
      audioCtx = null;
    }
    analyser = null;
    timeData = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
  }

  function runVadLoop(): void {
    if (!couchActive || !analyser || !timeData || !stream) return;
    vadRafId = requestAnimationFrame(runVadLoop);

    analyser.getFloatTimeDomainData(timeData);
    let sumSq = 0;
    for (let i = 0; i < timeData.length; i++) {
      const sample = timeData[i] ?? 0;
      sumSq += sample * sample;
    }
    const rms = Math.sqrt(sumSq / timeData.length);
    callbacks.onLevel?.(rms, speechThreshold);

    const now = performance.now();

    if (rms >= speechThreshold) {
      lastVoiceMs = now;
      lastActivityMs = now;
      if (!isCurrentlyRecording) {
        beginRecorder(stream);
      }
    } else if (isCurrentlyRecording) {
      if (now - lastVoiceMs >= USAGE_GUARDRAILS.silenceEndMs) {
        stopRecorder(false);
      }
    }

    // Couch auto-sleep after 10 minutes of silence so you never burn quota overnight
    if (now - lastActivityMs >= USAGE_GUARDRAILS.autoSleepMs) {
      stopCouchMode();
      callbacks.onAutoSleep?.();
    }
  }

  async function startCouchMode(): Promise<void> {
    if (couchActive) return;
    try {
      const mediaStream = await ensureMicStream();
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      timeData = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

      couchActive = true;
      lastActivityMs = performance.now();
      lastVoiceMs = 0;
      runVadLoop();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not access microphone.";
      callbacks.onError?.(msg);
      throw err;
    }
  }

  function stopCouchMode(): void {
    couchActive = false;
    releaseStream();
  }

  async function startPushToTalk(): Promise<void> {
    if (couchActive) stopCouchMode();
    try {
      const mediaStream = await ensureMicStream();
      beginRecorder(mediaStream);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not access microphone.";
      callbacks.onError?.(msg);
    }
  }

  async function stopPushToTalk(): Promise<void> {
    stopRecorder(false);
  }

  return {
    startCouchMode,
    stopCouchMode,
    isCouchModeActive: () => couchActive,
    startPushToTalk,
    stopPushToTalk,
    isRecording: () => isCurrentlyRecording,
    setSensitivity(threshold: number) {
      speechThreshold = Math.min(0.25, Math.max(0.012, threshold));
    },
    dispose() {
      couchActive = false;
      releaseStream();
    },
  };
}

import * as strudel from "@strudel/web";
import { encodeStereoWav } from "../export/dawExport";

export interface AudioMeterSnapshot {
  low: number; // 0..1 sub/kick energy
  mid: number; // 0..1 chords/snare energy
  high: number; // 0..1 hats/air energy
  energy: number; // 0..1 overall RMS
  kickPulse: number; // 0..1 fast-decay transient detector
  beatPhase: number; // 0..1 synthetic phase synced to BPM
  beatIndex: number; // 0..3 current beat in 4/4 bar
  currentBar: number; // 0-indexed bar counter for full-song arrangement timeline
  bands: number[]; // 24-band log-spaced FFT spectrum (0..1)
  isPlaying: boolean;
  isDucked: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  bpm: number;
}

export interface EvalResult {
  ok: boolean;
  rolledBack: boolean;
  error?: string;
}

// Narrow view of @strudel/web's REPL, returned by initStrudel.
type Hap = { part: { begin: number } };
interface LivePattern {
  filterHaps(test: (hap: Hap) => boolean): LivePattern;
  late(cycles: number): LivePattern;
  stack(...others: LivePattern[]): LivePattern;
}
interface Scheduler {
  pattern: LivePattern;
  lastEnd: number;
  lastBegin: number;
  lastTick: number;
  cps: number;
  latency: number;
  getTime(): number;
  setCps(value: number): void;
}

export interface LiveAudioEngine {
  position(): number;
  cancelScene(): void;
  scheduleScene(code: string, bpm: number, restart: boolean, commit: () => void): Promise<void>;
  init(): Promise<void>;
  loadSampleUrls(urls: string[], forceReload?: boolean): Promise<void>;
  evaluateCode(code: string, bpm: number, resetBarClock?: boolean): Promise<EvalResult>;
  playStudioChime(): void;
  stop(): void;
  setDucked(ducked: boolean): void;
  setMasterVolume(vol: number): void;
  getMasterVolume(): number;
  startRecording(): boolean;
  stopRecordingAndEncodeWav(): Uint8Array | null;
  isRecording(): boolean;
  getBroadcastAudioStream(): MediaStream | null;
  onBroadcastAudioStreamChange(cb: (stream: MediaStream) => void): () => void;
  getMeterSnapshot(): AudioMeterSnapshot;
  isPlaying(): boolean;
  dispose(): void;
}

interface MasterBus {
  ctx: AudioContext;
  input: GainNode;
  duckGain: GainNode;
  masterGain: GainNode;
  analyser: AnalyserNode;
  streamDest: MediaStreamAudioDestinationNode;
  keepAliveOsc: OscillatorNode;
  fftData: Uint8Array<ArrayBuffer>;
}

type RawConnectFn = (
  this: AudioNode,
  destination: AudioNode | AudioParam,
  outputIndex?: number,
  inputIndex?: number
) => AudioNode | void;

let masterBusInstalled = false;
let activeBus: MasterBus | null = null;
let originalConnect: RawConnectFn | null = null;
const busListeners = new Set<(stream: MediaStream) => void>();

function createBusOnContext(ctx: AudioContext, orig: RawConnectFn): MasterBus | null {
  if (ctx.state === "closed") return null;
  if (activeBus && activeBus.ctx === ctx && activeBus.ctx.state !== "closed") return activeBus;

  const input = ctx.createGain();
  input.gain.value = 1.0;

  const busComp = ctx.createDynamicsCompressor();
  busComp.threshold.value = -15;
  busComp.knee.value = 14;
  busComp.ratio.value = 3.2;
  busComp.attack.value = 0.008;
  busComp.release.value = 0.14;

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.2;
  limiter.knee.value = 2;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.06;

  const duckGain = ctx.createGain();
  duckGain.gain.value = 1.0;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 1.0;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.78;

  const streamDest = ctx.createMediaStreamDestination();

  // Sub-audible continuous keepalive so Chrome's WebRTC Opus encoder ALWAYS
  // receives non-zero PCM frames and never stalls at 0 packets sent.
  const keepAliveOsc = ctx.createOscillator();
  keepAliveOsc.type = "sine";
  keepAliveOsc.frequency.value = 28;
  const keepAliveGain = ctx.createGain();
  keepAliveGain.gain.value = 0.00008;

  for (const node of [
    input,
    busComp,
    limiter,
    duckGain,
    masterGain,
    analyser,
    streamDest,
    keepAliveOsc,
    keepAliveGain,
  ]) {
    (node as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode = true;
  }

  orig.call(input, busComp);
  orig.call(busComp, limiter);
  orig.call(limiter, duckGain);
  orig.call(duckGain, masterGain);
  orig.call(masterGain, analyser);
  orig.call(analyser, ctx.destination);
  orig.call(analyser, streamDest);

  orig.call(keepAliveOsc, keepAliveGain);
  orig.call(keepAliveGain, streamDest);
  keepAliveOsc.start();

  activeBus = {
    ctx,
    input,
    duckGain,
    masterGain,
    analyser,
    streamDest,
    keepAliveOsc,
    fftData: new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount)),
  };
  for (const listener of busListeners) {
    listener(streamDest.stream);
  }
  return activeBus;
}

/**
 * Installs a transparent Web Audio mastering + FFT + WebRTC tap on AudioContext.destination
 * so every Strudel/superdough voice passes through bus glue, brickwall limiting,
 * optional couch-talk ducking, real-time 3D visual metering, and the TV Opus stream.
 */
function ensureMasterTap(): void {
  if (masterBusInstalled) return;
  masterBusInstalled = true;
  originalConnect = AudioNode.prototype.connect as unknown as RawConnectFn;

  // Never let @strudel/web's internal initAudioOnFirstClick() close an AudioContext
  // while cyclist/superdough or our WebRTC MasterBus is attached to it.
  AudioContext.prototype.close = function (this: AudioContext): Promise<void> {
    return this.resume().catch(() => {});
  };

  const orig = originalConnect;
  const patchedConnect: RawConnectFn = function (
    this: AudioNode,
    destinationNode: AudioNode | AudioParam,
    outputIndex?: number,
    inputIndex?: number
  ): AudioNode | void {
    const ctx = this.context;
    if (
      ctx instanceof AudioContext &&
      ctx.state !== "closed" &&
      destinationNode === ctx.destination &&
      !(this as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode
    ) {
      const bus = createBusOnContext(ctx, orig);
      if (bus) {
        if (outputIndex !== undefined && inputIndex !== undefined) {
          return orig.call(this, bus.input, outputIndex, inputIndex);
        }
        if (outputIndex !== undefined) {
          return orig.call(this, bus.input, outputIndex);
        }
        return orig.call(this, bus.input);
      }
    }

    if (destinationNode instanceof AudioParam) {
      if (outputIndex !== undefined) {
        return orig.call(this, destinationNode, outputIndex);
      }
      return orig.call(this, destinationNode);
    }
    if (outputIndex !== undefined && inputIndex !== undefined) {
      return orig.call(this, destinationNode, outputIndex, inputIndex);
    }
    if (outputIndex !== undefined) {
      return orig.call(this, destinationNode, outputIndex);
    }
    return orig.call(this, destinationNode);
  };

  AudioNode.prototype.connect = patchedConnect as unknown as typeof AudioNode.prototype.connect;
}

export function createLiveAudioEngine(): LiveAudioEngine {
  let initialized = false;
  let initPromise: Promise<void> | null = null;
  let playing = false;
  let duckedState = false;
  let masterVol = 1.0;
  let currentBpm = 122;
  let lastGoodCode = "";
  let prevLow = 0;
  let kickPulse = 0;
  let scheduler: Scheduler | undefined;
  let origin = 0;
  let generation = 0;
  let cancelPending: (() => void) | undefined;
  let intercept: ((pattern: LivePattern) => LivePattern) | undefined;
  let evaluations = Promise.resolve();

  function position(): number {
    const s = scheduler;
    if (!playing || !s) return 0;
    return s.lastBegin + (s.getTime() - s.lastTick - s.latency) * s.cps;
  }

  function cancelScene(): void {
    generation++;
    cancelPending?.();
    cancelPending = undefined;
  }

  // Serialize the REPL's global transform scope, including asynchronous sample code.
  function serialize<T>(run: () => Promise<T>): Promise<T> {
    const task = evaluations.then(run);
    evaluations = task.then(() => {}, () => {});
    return task;
  }

  function scheduleScene(code: string, bpm: number, restart: boolean, commit: () => void): Promise<void> {
    cancelScene();
    const ticket = generation;
    return serialize(async () => {
      const s = scheduler;
      if (!s || !playing || ticket !== generation) return;
      const previous = s.pattern;
      const previousCps = s.cps;
      let prepared: LivePattern | undefined;
      intercept = pattern => {
        prepared = pattern;
        return previous;
      };
      try {
        // Do not let a scene's tempo command change the outgoing bar.
        await strudel.evaluate(code.replace(/\bset(?:cpm|cps)\s*\([^)]*\)/gi, "") || "silence", false);
      } finally {
        intercept = undefined;
        s.setCps(previousCps);
      }
      if (ticket !== generation || !playing) return;
      if (!prepared) throw new Error("Scene did not compile");
      // lastEnd includes the scheduler lookahead. Already dispatched notes cannot be recalled.
      const bar = Math.ceil(s.lastEnd);
      const start = restart ? bar : origin;
      const next = prepared.late(start);
      const { pure } = strudel as unknown as { pure(value: object): LivePattern };
      const tempo = pure({ s: "sine", gain: 0, cps: bpm / 240 })
        .filterHaps(h => Number(h.part.begin) === bar);
      s.pattern = previous.filterHaps(h => h.part.begin < bar)
        .stack(next.filterHaps(h => h.part.begin >= bar), tempo);

      // Only UI/state publication waits for playback. Audio is already scheduled.
      const timer = window.setInterval(() => {
        if (position() < bar) return;
        window.clearInterval(timer);
        cancelPending = undefined;
        s.pattern = next;
        origin = start;
        currentBpm = bpm;
        lastGoodCode = code;
        if (!code) stop();
        commit();
      }, 8);
      cancelPending = () => {
        window.clearInterval(timer);
        s.pattern = previous;
        s.setCps(previousCps);
      };
    });
  }
  const spectrumBands: number[] = new Array<number>(24).fill(0);
  const loadedSampleUrls = new Set<string>(["github:tidalcycles/dirt-samples"]);

  // MasterBus stereo WAV recorder state
  let recording = false;
  let recordStartMs = 0;
  let recorderNode: ScriptProcessorNode | null = null;
  let recMuteGain: GainNode | null = null;
  let recLeftChunks: Float32Array[] = [];
  let recRightChunks: Float32Array[] = [];
  let recSampleRate = 48000;

  async function init(): Promise<void> {
    if (initPromise) {
      await initPromise;
      if (activeBus && activeBus.ctx.state === "suspended") {
        await activeBus.ctx.resume().catch(() => {});
      }
      return;
    }

    initPromise = (async () => {
      ensureMasterTap();
      if (!initialized) {
        const options = {
          editPattern: (pattern: LivePattern) => intercept?.(pattern) ?? (origin ? pattern.late(origin) : pattern),
          prebake: async () => {
            try {
              await strudel.samples("github:tidalcycles/dirt-samples");
            } catch (err) {
              console.warn("[AudioEngine] dirt-samples preload skipped:", err);
            }
          },
        };
        scheduler = (await strudel.initStrudel(options) as { scheduler: Scheduler }).scheduler;
        if (typeof strudel.initAudio === "function") {
          await strudel.initAudio().catch(() => {});
        }
        initialized = true;
      }

      // Bind MasterBus onto Strudel's LIVE (non-closed) AudioContext
      let ctx: AudioContext | null = null;
      try {
        if (typeof strudel.getAudioContext === "function") {
          const candidate = strudel.getAudioContext();
          if (candidate && candidate.state !== "closed") {
            ctx = candidate;
          }
        }
      } catch {
        ctx = null;
      }
      if (!ctx && activeBus && activeBus.ctx.state !== "closed") {
        ctx = activeBus.ctx;
      }
      if (!ctx) {
        ctx = new AudioContext();
      }
      if (originalConnect) {
        createBusOnContext(ctx, originalConnect);
      }
      if (activeBus && activeBus.ctx.state === "suspended") {
        await activeBus.ctx.resume().catch(() => {});
      }
    })();

    try {
      await initPromise;
    } catch (err) {
      initPromise = null;
      throw err;
    }
  }

  /** Plays a warm Dm9 studio swell directly through MasterBus to confirm live TV audio. */
  function playStudioChime(): void {
    if (!activeBus) return;
    const { ctx, input } = activeBus;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const freqs = [293.66, 349.23, 440.0, 523.25, 659.25]; // Dm9
    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.045, now + 0.18);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);
      osc.connect(gain);
      gain.connect(input);
      osc.start(now);
      osc.stop(now + 1.5);
    }
  }

  async function loadSampleUrls(urls: string[], forceReload = false): Promise<void> {
    if (!urls.length) return;
    await init();
    for (const rawUrl of urls) {
      const url = rawUrl.trim();
      if (!url || (!forceReload && loadedSampleUrls.has(url))) continue;
      try {
        const fetchUrl = forceReload
          ? `${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`
          : url;
        await strudel.samples(fetchUrl);
        loadedSampleUrls.add(url);
      } catch (err) {
        console.warn(`[AudioEngine] Optional sample pack failed (${url}):`, err);
      }
    }
  }

  function startRecording(): boolean {
    if (!activeBus || activeBus.ctx.state === "closed" || recording) return false;
    const { ctx, analyser } = activeBus;
    recLeftChunks = [];
    recRightChunks = [];
    recSampleRate = ctx.sampleRate || 48000;

    // Tap straight off mastered analyser node (pre-keepalive!) for clean stereo WAV
    const proc = ctx.createScriptProcessor(4096, 2, 2);
    const silentSink = ctx.createGain();
    silentSink.gain.value = 0;
    (proc as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode = true;
    (silentSink as unknown as { __isMasterBusNode?: boolean }).__isMasterBusNode = true;

    proc.onaudioprocess = (ev) => {
      if (!recording) return;
      const inL = ev.inputBuffer.getChannelData(0);
      const inR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;
      recLeftChunks.push(new Float32Array(inL));
      recRightChunks.push(new Float32Array(inR));
    };

    if (originalConnect) {
      originalConnect.call(analyser, proc);
      originalConnect.call(proc, silentSink);
      originalConnect.call(silentSink, ctx.destination);
    }
    recorderNode = proc;
    recMuteGain = silentSink;
    recording = true;
    recordStartMs = performance.now();
    return true;
  }

  function stopRecordingAndEncodeWav(): Uint8Array | null {
    if (!recording) return null;
    recording = false;
    try {
      recorderNode?.disconnect();
      recMuteGain?.disconnect();
    } catch {
      // ignore disconnect errors
    }
    recorderNode = null;
    recMuteGain = null;

    if (recLeftChunks.length === 0) return null;
    const wav = encodeStereoWav(recLeftChunks, recRightChunks, recSampleRate);
    recLeftChunks = [];
    recRightChunks = [];
    return wav;
  }

  function evaluateCode(code: string, bpm: number, resetBarClock = false): Promise<EvalResult> {
    cancelScene();
    const ticket = generation;
    return serialize(() => evaluateNow(code, bpm, resetBarClock, ticket));
  }

  async function evaluateNow(
    code: string,
    bpm: number,
    resetBarClock: boolean,
    ticket: number
  ): Promise<EvalResult> {
    if (ticket !== generation) return { ok: false, rolledBack: false, error: "Superseded" };
    currentBpm = Math.min(200, Math.max(60, Math.round(bpm)));
    const trimmed = code.trim();

    if (!trimmed) {
      stop();
      lastGoodCode = "";
      return { ok: true, rolledBack: false };
    }

    await init();
    if (activeBus && activeBus.ctx.state === "suspended") {
      await activeBus.ctx.resume();
    }

    try {
      if (ticket !== generation) return { ok: false, rolledBack: false, error: "Superseded" };
      if (!playing) origin = 0;
      else if (resetBarClock) origin = Math.floor(position());
      scheduler?.setCps(currentBpm / 240);
      if (!await strudel.evaluate(trimmed)) throw new Error("Invalid Strudel code");
      if (ticket !== generation && !playing) {
        strudel.hush();
        return { ok: false, rolledBack: false, error: "Superseded" };
      }
      lastGoodCode = trimmed;
      playing = true;
      return { ok: true, rolledBack: false };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (lastGoodCode) {
        try {
          await strudel.evaluate(lastGoodCode);
          playing = true;
          return { ok: false, rolledBack: true, error: message };
        } catch {
          // ignore rollback error
        }
      }
      return { ok: false, rolledBack: false, error: message };
    }
  }

  function stop(): void {
    cancelScene();
    if (initialized) {
      try {
        strudel.hush();
      } catch {
        // ignore hush errors
      }
    }
    playing = false;
  }

  function setDucked(ducked: boolean): void {
    duckedState = ducked;
    if (!activeBus) return;
    const now = activeBus.ctx.currentTime;
    activeBus.duckGain.gain.cancelScheduledValues(now);
    activeBus.duckGain.gain.setTargetAtTime(ducked ? 0.32 : 1.0, now, 0.08);
  }

  function setMasterVolume(vol: number): void {
    masterVol = Math.min(1, Math.max(0, vol));
    if (!activeBus) return;
    const now = activeBus.ctx.currentTime;
    activeBus.masterGain.gain.cancelScheduledValues(now);
    activeBus.masterGain.gain.setTargetAtTime(masterVol, now, 0.05);
  }

  function getMeterSnapshot(): AudioMeterSnapshot {
    const nowMs = performance.now();
    const totalBeats = Math.max(0, (position() - origin) * 4);
    const beatPhase = totalBeats % 1;
    const beatIndex = Math.floor(totalBeats) % 4;
    const currentBar = Math.floor(totalBeats / 4);
    const recordingSeconds = recording ? (nowMs - recordStartMs) / 1000 : 0;

    if (!activeBus) {
      kickPulse *= 0.85;
      for (let i = 0; i < 24; i++) spectrumBands[i] = (spectrumBands[i] ?? 0) * 0.85;
      return {
        low: 0,
        mid: 0,
        high: 0,
        energy: 0,
        kickPulse,
        beatPhase,
        beatIndex,
        currentBar,
        bands: spectrumBands,
        isPlaying: playing,
        isDucked: duckedState,
        isRecording: recording,
        recordingSeconds,
        bpm: currentBpm,
      };
    }

    const { analyser, fftData } = activeBus;
    analyser.getByteFrequencyData(fftData);

    const avgRange = (start: number, end: number): number => {
      let sum = 0;
      const clampedEnd = Math.min(fftData.length, end);
      const count = Math.max(1, clampedEnd - start);
      for (let i = start; i < clampedEnd; i++) {
        sum += fftData[i] ?? 0;
      }
      return sum / (count * 255);
    };

    const low = avgRange(0, 10);
    const mid = avgRange(10, 48);
    const high = avgRange(48, 128);
    const energy = low * 0.45 + mid * 0.35 + high * 0.2;

    // Populate 24 log-spaced spectrum bands (zero heap allocation per frame)
    for (let b = 0; b < 24; b++) {
      const lo = Math.floor(Math.pow(1.23, b)) - 1;
      const hi = Math.max(lo + 1, Math.floor(Math.pow(1.23, b + 1)));
      const raw = avgRange(Math.max(0, lo), Math.min(fftData.length, hi));
      const prev = spectrumBands[b] ?? 0;
      spectrumBands[b] = raw > prev ? raw : prev * 0.82 + raw * 0.18;
    }

    const delta = low - prevLow;
    prevLow = low;
    if (delta > 0.08 && low > 0.32) {
      kickPulse = Math.min(1, 0.65 + delta * 2.5);
    } else {
      kickPulse *= 0.86;
    }

    return {
      low,
      mid,
      high,
      energy,
      kickPulse,
      beatPhase,
      beatIndex,
      currentBar,
      bands: spectrumBands,
      isPlaying: playing,
      isDucked: duckedState,
      isRecording: recording,
      recordingSeconds,
      bpm: currentBpm,
    };
  }

  function dispose(): void {
    stopRecordingAndEncodeWav();
    stop();
  }

  return {
    init, position, scheduleScene, cancelScene,
    loadSampleUrls,
    evaluateCode,
    playStudioChime,
    stop,
    setDucked,
    setMasterVolume,
    getMasterVolume: () => masterVol,
    startRecording,
    stopRecordingAndEncodeWav,
    isRecording: () => recording,
    getBroadcastAudioStream: () =>
      activeBus && activeBus.ctx.state !== "closed" ? activeBus.streamDest.stream : null,
    onBroadcastAudioStreamChange: (cb) => {
      busListeners.add(cb);
      return () => {
        busListeners.delete(cb);
      };
    },
    getMeterSnapshot,
    isPlaying: () => playing,
    dispose,
  };
}

import { midiClip } from "./midiInput";

// The master bus guards its own contexts against close() after initialization.
const closeMicContext = globalThis.AudioContext?.prototype.close;
const roots: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const scales: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
  locrian: [0, 1, 3, 5, 6, 8, 10], "harmonic minor": [0, 2, 3, 5, 7, 8, 11],
  "minor pentatonic": [0, 3, 5, 7, 10], "major pentatonic": [0, 2, 4, 7, 9],
};

export function quantizePitch(hz: number, key: string): number | null {
  if (!(hz > 0 && Number.isFinite(hz))) return null;
  const midi = 69 + 12 * Math.log2(hz / 440);
  const match = key.trim().replace("♭", "b").replace("♯", "#").match(/^([a-g])([#b]?)\s*(.*)$/i);
  if (!match) return Math.round(midi);
  const root = roots[match[1]!.toLowerCase()]! + (match[2] === "#" ? 1 : match[2] ? -1 : 0);
  const mode = match[3]!.toLowerCase();
  const scale = (Object.hasOwn(scales, mode) ? scales[mode] : undefined) ?? (/^(m|min|minor|aeolian)$/.test(mode) ? scales.minor! : scales.major!);
  let best = Infinity;
  for (let note = Math.floor(midi) - 3; note <= midi + 3; note++) {
    if (scale.includes((note - root + 120) % 12) && Math.abs(note - midi) < Math.abs(best - midi)) best = note;
  }
  return best;
}

/**
 * Lightweight 1-pole DC blocker + low-pass vocal formant pre-filter (75 Hz - 1100 Hz)
 * so quiet/breathy humming rejects breath hiss (>1.2 kHz) and room/speaker rumble (<75 Hz).
 */
function prefilterVocal(samples: Float32Array, rate: number): Float32Array {
  const out = new Float32Array(samples.length);
  const hpAlpha = 1 / (1 + (2 * Math.PI * 75) / rate);
  const lpAlpha = (2 * Math.PI * 1100) / (rate + 2 * Math.PI * 1100);
  let prevIn = 0;
  let hpOut = 0;
  let lpOut = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    hpOut = hpAlpha * (hpOut + x - prevIn);
    prevIn = x;
    lpOut = lpOut + lpAlpha * (hpOut - lpOut);
    out[i] = lpOut;
  }
  return out;
}

/**
 * YIN pitch detector (CMNDF + parabolic interpolation) tuned for quiet/breathy human humming.
 * Handles much lower SNR and breathy harmonics than raw autocorrelation without octave jumps.
 */
export function pitchHz(samples: Float32Array, rate: number, minRms = 0.0035): number {
  const n = samples.length;
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += samples[i]! * samples[i]!;
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  if (rms < minRms) return 0;

  const x = prefilterVocal(samples, rate);
  const half = Math.floor(n / 2);
  const minLag = Math.max(2, Math.floor(rate / 1100));
  const maxLag = Math.min(half - 2, Math.floor(rate / 65));
  if (maxLag <= minLag + 2) return 0;

  const diff = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let d = 0;
    for (let i = 0; i < half; i += 2) {
      const delta = x[i]! - x[i + tau]!;
      d += delta * delta;
    }
    diff[tau] = d;
  }

  // Cumulative Mean Normalized Difference Function (CMNDF)
  const cmndf = new Float32Array(maxLag + 1);
  cmndf[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    running += diff[tau]!;
    cmndf[tau] = running > 1e-12 ? (diff[tau]! * tau) / running : 1;
  }

  // Find first valley below YIN threshold (0.20 catches quiet/breathy voice reliably)
  const threshold = 0.20;
  let bestTau = -1;
  for (let tau = minLag; tau < maxLag; tau++) {
    if (cmndf[tau]! < threshold) {
      while (tau + 1 < maxLag && cmndf[tau + 1]! < cmndf[tau]!) tau++;
      bestTau = tau;
      break;
    }
  }
  // Fallback: global minimum if still reasonably periodic (< 0.28)
  if (bestTau < 0) {
    let minVal = 0.28;
    for (let tau = minLag; tau < maxLag; tau++) {
      if (cmndf[tau]! < minVal) {
        minVal = cmndf[tau]!;
        bestTau = tau;
      }
    }
  }
  if (bestTau < minLag) return 0;

  // Parabolic interpolation around bestTau for sub-sample frequency accuracy
  const s0 = cmndf[bestTau - 1] ?? cmndf[bestTau]!;
  const s1 = cmndf[bestTau]!;
  const s2 = cmndf[bestTau + 1] ?? cmndf[bestTau]!;
  const denom = 2 * (s0 - 2 * s1 + s2);
  const shift = Math.abs(denom) > 1e-9 ? (s0 - s2) / denom : 0;
  const refinedTau = bestTau + Math.max(-0.5, Math.min(0.5, shift));
  return refinedTau > 0 ? rate / refinedTau : 0;
}

/**
 * Median-votes all detected MIDI notes per 16th-note step and suppresses isolated
 * single-step octave spikes (>10 semitone jumps that immediately revert).
 */
export function stabilizeHumGrid(stepVotes: Map<number, number[]>): Array<{ step: number; note: number }> {
  const entries: Array<{ step: number; note: number }> = [];
  for (let step = 0; step < 16; step++) {
    const votes = stepVotes.get(step);
    if (!votes || votes.length === 0) continue;
    const sorted = [...votes].sort((a, b) => a - b);
    entries.push({ step, note: sorted[Math.floor(sorted.length / 2)]! });
  }
  // Reject isolated 1-step octave glitches
  for (let i = 1; i < entries.length - 1; i++) {
    const prev = entries[i - 1]!.note;
    const cur = entries[i]!.note;
    const next = entries[i + 1]!.note;
    if (Math.abs(cur - prev) >= 10 && Math.abs(cur - next) >= 10 && Math.abs(prev - next) <= 5) {
      entries[i]!.note = Math.round((prev + next) / 2);
    }
  }
  return entries;
}

export function classifyBeat(centroidHz: number, lowFraction: number, zcr = 0): "bd" | "sd" | "hh" {
  if (lowFraction >= 0.44 || centroidHz < 360) return "bd";
  if (centroidHz > 3600 || (zcr > 0.22 && lowFraction < 0.14)) return "hh";
  return "sd";
}

function zeroCrossingRate(samples: Float32Array): number {
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if ((samples[i]! >= 0) !== (samples[i - 1]! >= 0)) crossings++;
  }
  return crossings / Math.max(1, samples.length - 1);
}

function drumHit(spectrum: Float32Array, binHz: number, zcr: number): "bd" | "sd" | "hh" {
  let power = 1e-12;
  let weighted = 0;
  let low = 0;
  for (let i = 0; i < spectrum.length; i++) {
    const energy = 10 ** (spectrum[i]! / 10);
    const freq = i * binHz;
    power += energy;
    weighted += energy * freq;
    if (freq < 240) low += energy;
  }
  return classifyBeat(weighted / power, low / power, zcr);
}

export function beginCapture(
  hum: boolean,
  key: string,
  position: () => number,
  status: (msg: string) => void,
  emit: (clip: string) => void
) {
  let closed = false;
  let stream: MediaStream | undefined;
  let ctx: AudioContext | undefined;
  let frame = 0;
  const humVotes = new Map<number, number[]>();
  const drumGrid = new Map<number, Set<string>>();

  function finish() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    stream?.getTracks().forEach((track) => track.stop());
    if (ctx) void closeMicContext?.call(ctx);
    if (hum) {
      const stabilized = stabilizeHumGrid(humVotes);
      if (!stabilized.length) return emit("");
      return emit(midiClip(stabilized));
    }
    if (!drumGrid.size) return emit("");
    const drums = ["bd", "sd", "hh"].map((sound) => {
      const steps = Array.from({ length: 16 }, (_, i) => (drumGrid.get(i)?.has(sound) ? sound : "~"));
      return `s("${steps.join(" ")}")`;
    });
    emit(`stack(${drums.join(", ")}).gain(0.72)`);
  }

  async function listen() {
    ctx = new AudioContext();
    await ctx.resume();
    if (closed) return;
    // echoCancellation: true strips TV/speaker bleed so couch humming works without headphones!
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, autoGainControl: true, noiseSuppression: !hum },
    });
    if (closed) return stream.getTracks().forEach((track) => track.stop());
    const analyser = ctx.createAnalyser();
    analyser.fftSize = hum ? 2048 : 1024;
    analyser.smoothingTimeConstant = 0;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const spectrum = new Float32Array(analyser.frequencyBinCount);
    const prevMag = new Float32Array(analyser.frequencyBinCount);
    const rate = ctx.sampleRate;
    let floor = 0.004;
    let fluxFloor = 0.05;
    let lastHit = -1;
    status(hum ? "Hum now (YIN quiet-voice lock) · release H to loop" : "Beatbox now (flux onset lock) · release B to loop");

    function tick() {
      analyser.getFloatTimeDomainData(samples);
      const step = ((Math.round(position() * 16) % 16) + 16) % 16;
      const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
      if (hum) {
        const minRms = Math.max(0.0035, floor * 1.65);
        const hz = pitchHz(samples, rate, minRms);
        const note = quantizePitch(hz, key);
        if (note !== null) {
          const arr = humVotes.get(step) ?? [];
          arr.push(note);
          humVotes.set(step, arr);
        } else {
          floor += (rms - floor) * 0.08;
        }
      } else {
        analyser.getFloatFrequencyData(spectrum);
        // Half-wave rectified spectral flux catches soft "t"/"k" consonant attacks too
        let flux = 0;
        for (let i = 1; i < spectrum.length; i++) {
          const mag = Math.max(0, spectrum[i]! + 100) / 100;
          const d = mag - prevMag[i]!;
          if (d > 0) flux += d;
          prevMag[i] = mag;
        }
        flux /= spectrum.length;
        const now = ctx!.currentTime;
        const onsetHit = (rms > Math.max(0.012, floor * 1.85) || flux > Math.max(0.015, fluxFloor * 2.1));
        if (onsetHit && now - lastHit > 0.062) {
          const hit = drumHit(spectrum, rate / analyser.fftSize, zeroCrossingRate(samples));
          const set = drumGrid.get(step) ?? new Set<string>();
          set.add(hit);
          drumGrid.set(step, set);
          lastHit = now;
        }
        floor += (rms - floor) * 0.18;
        fluxFloor += (flux - fluxFloor) * 0.18;
      }
      frame = requestAnimationFrame(tick);
    }
    tick();
  }

  void listen().catch(() => {
    if (closed) return;
    finish();
    status("Mic unavailable on HTTP/browser. Use Phone Remote Capture or MIDI (M).");
  });
  return finish;
}

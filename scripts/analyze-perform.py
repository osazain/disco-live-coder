"""
Disco Live Coder — Universal Server-Side Hum & Beatbox Analyzer (scripts/analyze-perform.py)
Accepts ANY phone/browser audio recording (m4a, webm, ogg, wav, mp3, aac), decodes via ffmpeg,
and converts it into a key-quantized Strudel melody (YIN + median step vote) or a 16-step
Strudel beatbox drum stack (spectral-flux onset + 3-band + ZCR classifier).

Usage:
  python scripts/analyze-perform.py <audio_file> <hum|beatbox> <bpm> <key>
"""
from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import signal

SR = 24000
ROOTS = {"c": 0, "d": 2, "e": 4, "f": 5, "g": 7, "a": 9, "b": 11}
SCALES = {
    "major": [0, 2, 4, 5, 7, 9, 11],
    "minor": [0, 2, 3, 5, 7, 8, 10],
    "dorian": [0, 2, 3, 5, 7, 9, 10],
    "mixolydian": [0, 2, 4, 5, 7, 9, 10],
    "phrygian": [0, 1, 3, 5, 7, 8, 10],
    "lydian": [0, 2, 4, 6, 7, 9, 11],
    "harmonic minor": [0, 2, 3, 5, 7, 8, 11],
    "minor pentatonic": [0, 3, 5, 7, 10],
    "major pentatonic": [0, 2, 4, 7, 9],
}
NOTE_NAMES = ["c", "c#", "d", "eb", "e", "f", "f#", "g", "ab", "a", "bb", "b"]


def load_mono(path: Path) -> np.ndarray:
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path),
        "-f", "f32le", "-ar", str(SR), "-ac", "1", "pipe:1",
    ])
    x = np.frombuffer(raw, dtype=np.float32).copy()
    # Normalize peak so quiet phone mics analyze cleanly
    peak = float(np.max(np.abs(x)) + 1e-9)
    if peak > 1e-4:
        x /= peak
    return x


def parse_key(key_str: str) -> tuple[int, list[int]]:
    s = key_str.strip().replace("♭", "b").replace("♯", "#").lower()
    if not s:
        return 0, SCALES["minor"]
    letter = s[0]
    if letter not in ROOTS:
        return 0, SCALES["minor"]
    root = ROOTS[letter]
    rest = s[1:]
    if rest.startswith("#"):
        root = (root + 1) % 12
        rest = rest[1:]
    elif rest.startswith("b"):
        root = (root - 1) % 12
        rest = rest[1:]
    mode = rest.strip()
    if mode in SCALES:
        return root, SCALES[mode]
    if mode in ("m", "min", "minor", "aeolian"):
        return root, SCALES["minor"]
    return root, SCALES["major"]


def quantize_midi(hz: float, root: int, scale: list[int]) -> int | None:
    if hz <= 0 or not math.isfinite(hz):
        return None
    midi = 69.0 + 12.0 * math.log2(hz / 440.0)
    best = int(round(midi))
    best_dist = 999.0
    for cand in range(int(math.floor(midi)) - 3, int(math.ceil(midi)) + 4):
        if (cand - root + 120) % 12 in scale:
            d = abs(cand - midi)
            if d < best_dist:
                best_dist = d
                best = cand
    return best


def midi_to_strudel(m: int) -> str:
    return f"{NOTE_NAMES[m % 12]}{(m // 12) - 1}"


def yin_pitch(frame: np.ndarray, sr: int = SR) -> float:
    rms = float(np.sqrt(np.mean(frame ** 2)))
    if rms < 0.025:
        return 0.0
    half = len(frame) // 2
    min_lag = max(2, int(sr / 1000))
    max_lag = min(half - 2, int(sr / 65))
    if max_lag <= min_lag + 2:
        return 0.0
    # Fast vectorized difference function via FFT autocorrelation
    x = frame[:half]
    # Use direct difference on decimated/full half (half=1024 is <0.3ms in numpy!)
    diff = np.zeros(max_lag + 1, dtype=np.float64)
    for tau in range(1, max_lag + 1):
        d = frame[:half] - frame[tau:tau + half]
        diff[tau] = float(np.dot(d, d))
    cmndf = np.ones(max_lag + 1, dtype=np.float64)
    running = np.cumsum(diff[1:])
    taus = np.arange(1, max_lag + 1, dtype=np.float64)
    cmndf[1:] = np.where(running > 1e-12, diff[1:] * taus / running, 1.0)

    best_tau = -1
    for tau in range(min_lag, max_lag):
        if cmndf[tau] < 0.22:
            while tau + 1 < max_lag and cmndf[tau + 1] < cmndf[tau]:
                tau += 1
            best_tau = tau
            break
    if best_tau < 0:
        idx = min_lag + int(np.argmin(cmndf[min_lag:max_lag]))
        if cmndf[idx] < 0.30:
            best_tau = idx
    if best_tau < min_lag:
        return 0.0
    s0, s1, s2 = cmndf[best_tau - 1], cmndf[best_tau], cmndf[best_tau + 1]
    denom = 2.0 * (s0 - 2.0 * s1 + s2)
    shift = (s0 - s2) / denom if abs(denom) > 1e-9 else 0.0
    refined = best_tau + max(-0.5, min(0.5, shift))
    return float(sr / refined) if refined > 0 else 0.0


def analyze_hum(x: np.ndarray, bpm: float, key_str: str) -> dict:
    # Trim leading silence
    abs_x = np.abs(x)
    nz = np.where(abs_x > 0.06)[0]
    if len(nz) > 0:
        x = x[max(0, int(nz[0]) - int(0.02 * SR)):]

    sos = signal.butter(3, [75.0 / (0.5 * SR), 1100.0 / (0.5 * SR)], btype="bandpass", output="sos")
    xf = signal.sosfilt(sos, x).astype(np.float32)

    root, scale = parse_key(key_str)
    bar_sec = (60.0 / max(60.0, min(220.0, bpm))) * 4.0
    step_sec = bar_sec / 16.0
    win = 2048
    hop = 512
    votes: dict[int, list[int]] = {}
    for start in range(0, max(1, len(xf) - win), hop):
        hz = yin_pitch(xf[start:start + win], SR)
        m = quantize_midi(hz, root, scale)
        if m is not None:
            t = (start + win * 0.5) / SR
            step = int(round(t / step_sec)) % 16
            votes.setdefault(step, []).append(m)

    steps = ["~"] * 16
    notes_found: list[str] = []
    for s in range(16):
        if s in votes and votes[s]:
            med = sorted(votes[s])[len(votes[s]) // 2]
            name = midi_to_strudel(med)
            steps[s] = name
            notes_found.append(name)

    if not notes_found:
        return {"ok": False, "error": "No pitched humming detected — try humming a bit closer to the mic."}
    clip = f'note("{" ".join(steps)}").s("sawtooth").lpf(1800).room(0.28).gain(0.68)'
    return {"ok": True, "mode": "hum", "clip": clip, "summary": " ".join(notes_found[:8]), "steps": steps}


def analyze_beatbox(x: np.ndarray, bpm: float) -> dict:
    nz = np.where(np.abs(x) > 0.08)[0]
    if len(nz) > 0:
        x = x[max(0, int(nz[0]) - int(0.015 * SR)):]

    bar_sec = (60.0 / max(60.0, min(220.0, bpm))) * 4.0
    step_sec = bar_sec / 16.0
    win = 512
    hop = 160
    freqs = np.fft.rfftfreq(win, 1.0 / SR)
    prev_mag = np.zeros_like(freqs)
    flux_vals = []
    rms_vals = []
    mags = []
    zcrs = []

    for start in range(0, max(1, len(x) - win), hop):
        fr = x[start:start + win]
        rms_vals.append(float(np.sqrt(np.mean(fr ** 2))))
        mag = np.abs(np.fft.rfft(fr * np.hanning(win)))
        flux = float(np.sum(np.maximum(0.0, mag - prev_mag)))
        prev_mag = mag
        flux_vals.append(flux)
        mags.append(mag)
        zcrs.append(float(np.mean(np.abs(np.diff(np.signbit(fr))))))

    if not flux_vals:
        return {"ok": False, "error": "Audio clip too short to analyze beatbox."}

    flux_arr = np.array(flux_vals)
    rms_arr = np.array(rms_vals)
    thresh_f = float(np.percentile(flux_arr, 72) * 1.15)
    thresh_r = float(np.percentile(rms_arr, 65) * 1.10)
    min_gap = max(1, int(0.065 * SR / hop))

    grid: dict[int, set[str]] = {}
    last_idx = -min_gap
    hits_count = {"bd": 0, "sd": 0, "hh": 0}
    for i in range(1, len(flux_arr) - 1):
        if i - last_idx < min_gap:
            continue
        if (flux_arr[i] > thresh_f and flux_arr[i] >= flux_arr[i - 1] and flux_arr[i] >= flux_arr[i + 1]) or rms_arr[i] > max(0.18, thresh_r * 1.5):
            mag = mags[i]
            power = float(np.sum(mag ** 2) + 1e-12)
            centroid = float(np.sum(freqs * (mag ** 2)) / power)
            low_frac = float(np.sum((mag[freqs < 240.0]) ** 2) / power)
            zcr = zcrs[i]
            if low_frac >= 0.42 or centroid < 360.0:
                drum = "bd"
            elif centroid > 3400.0 or (zcr > 0.22 and low_frac < 0.14):
                drum = "hh"
            else:
                drum = "sd"
            t = (i * hop) / SR
            step = int(round(t / step_sec)) % 16
            grid.setdefault(step, set()).add(drum)
            hits_count[drum] += 1
            last_idx = i

    if sum(hits_count.values()) == 0:
        return {"ok": False, "error": "No beatbox transients detected — try a punchier boom/tss/kah."}

    layers = []
    for sound in ("bd", "sd", "hh"):
        row = " ".join(sound if sound in grid.get(s, set()) else "~" for s in range(16))
        layers.append(f's("{row}")')
    clip = f"stack({', '.join(layers)}).gain(0.75)"
    summary = f"bd:{hits_count['bd']} sd:{hits_count['sd']} hh:{hits_count['hh']}"
    return {"ok": True, "mode": "beatbox", "clip": clip, "summary": summary}


if __name__ == "__main__":
    if len(sys.argv) < 5:
        print(json.dumps({"ok": False, "error": "Usage: analyze-perform.py <audio> <hum|beatbox> <bpm> <key>"}))
        sys.exit(1)
    audio_path = Path(sys.argv[1])
    mode = sys.argv[2].strip().lower()
    bpm = float(sys.argv[3])
    key_str = sys.argv[4]
    x = load_mono(audio_path)
    res = analyze_hum(x, bpm, key_str) if mode == "hum" else analyze_beatbox(x, bpm)
    print(json.dumps(res))

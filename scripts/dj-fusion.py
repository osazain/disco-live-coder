"""
Disco Live Coder — Multi-Pass Beat-Locked DJ Fusion Engine (scripts/dj-fusion.py)

Synthesizes (optional, via local yue-server /synth) and arranges multiple pure-genre
movements on an exact BPM beat-grid with real studio DJ transitions:
  - hpf_snare_roll : 2-bar sweeping HPF + noise riser + accelerating 909 snare roll + drop impact
  - tape_stop      : 2-beat vinyl brake pitch-down into hard dry Beat-1 entry
  - fakeout_drop   : 2-bar riser + 1-beat dead-silence reverb-tail fake-out + sub-drop impact
  - riser_cut      : 1-bar tension riser into Beat-1 cut

Optionally appends an EQ-carved multi-genre mashup climax and a layer-by-layer
strip-down ending down to a center-isolated solo vocal with plate reverb, then
applies a unified glue compressor + -10.5 LUFS loudness master.

Usage:
  python scripts/dj-fusion.py <recipe.json>
"""
from __future__ import annotations

import json
import math
import re
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from email.parser import BytesParser
from email.policy import default
from pathlib import Path

import numpy as np
from scipy import signal

SR = 48000


def load_wav(path: Path) -> np.ndarray:
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path),
        "-f", "f32le", "-ar", str(SR), "-ac", "2", "pipe:1",
    ])
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()


def rms_normalize(x: np.ndarray, target_db: float = -13.0) -> np.ndarray:
    rms = float(np.sqrt(np.mean(x ** 2)) + 1e-9)
    return x * ((10.0 ** (target_db / 20.0)) / rms)


def detect_bpm_and_stretch(wav_path: Path, target_bpm: float) -> np.ndarray:
    x = load_wav(wav_path)
    mono = x.mean(axis=1)
    hop = SR // 100
    n_frames = len(mono) // hop
    if n_frames < 200:
        return rms_normalize(x)
    env = np.sqrt(np.mean(mono[:n_frames * hop].reshape(n_frames, hop) ** 2, axis=1))
    onset = np.maximum(0.0, np.diff(env, prepend=env[0]))
    onset -= onset.mean()
    ac = np.correlate(onset, onset, mode="full")[len(onset) - 1:]
    lo = max(1, int(round(60.0 * 100.0 / (target_bpm * 1.15))))
    hi = min(len(ac) - 1, int(round(60.0 * 100.0 / (target_bpm * 0.85))))
    best_lag = lo + int(np.argmax(ac[lo:hi + 1]))
    est_bpm = 60.0 * 100.0 / best_lag
    ratio = target_bpm / est_bpm
    if not (0.90 <= ratio <= 1.12):
        ratio = 1.0
    if abs(ratio - 1.0) > 0.004:
        tmp = Path(tempfile.gettempdir()) / f"dlc_stretch_{wav_path.stem}_{os.getpid()}.wav"
        subprocess.run([
            "ffmpeg", "-y", "-v", "error", "-i", str(wav_path),
            "-af", f"atempo={ratio:.5f}", "-ar", str(SR), "-ac", "2", str(tmp),
        ], check=True)
        x = load_wav(tmp)
        tmp.unlink(missing_ok=True)
    return rms_normalize(x, -13.0)


def find_strong_start(x: np.ndarray, min_sec: float = 0.5, search_sec: float = 8.0) -> int:
    mono = x.mean(axis=1)
    s0 = int(min_sec * SR)
    s1 = min(len(mono), int((min_sec + search_sec) * SR))
    if s1 <= s0 + 2048:
        return min(s0, max(0, len(mono) - 1))
    seg = np.abs(mono[s0:s1])
    win = int(0.02 * SR)
    smooth = np.convolve(seg, np.ones(win) / win, mode="same")
    thresh = np.percentile(smooth, 82)
    idx = int(np.argmax(smooth > thresh))
    return s0 + max(0, idx - int(0.01 * SR))


def butter_filter(x: np.ndarray, cutoff, btype: str, order: int = 4) -> np.ndarray:
    nyq = 0.5 * SR
    if isinstance(cutoff, (list, tuple)):
        wn = [min(0.98, max(20.0, c) / nyq) for c in cutoff]
    else:
        wn = min(0.98, max(20.0, cutoff) / nyq)
    sos = signal.butter(order, wn, btype=btype, output="sos")
    out = np.empty_like(x)
    out[:, 0] = signal.sosfilt(sos, x[:, 0])
    out[:, 1] = signal.sosfilt(sos, x[:, 1])
    return out


PITCHES = "C C# D D# E F F# G G# A A# B".split()
# Krumhansl-Schmuckler profiles, indexed from the tonic.
PROFILES = np.array([
    [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
])
PROFILES -= PROFILES.mean(axis=1, keepdims=True)
PROFILES /= np.linalg.norm(PROFILES, axis=1, keepdims=True)


def tonic(key):
    match = re.fullmatch(r"([A-G])([#b]?)\s*(?:maj(?:or)?|min(?:or)?|m)?",
                         str(key).strip().replace("♭", "b").replace("♯", "#"), re.I)
    if not match:
        return None
    return (PITCHES.index(match[1].upper()) + {"#": 1, "b": -1}.get(match[2], 0)) % 12


def chromagram(x):
    # Short batches keep memory independent of track duration. Only spectral peaks vote.
    size, hop = 8192, 4096
    mono = x.mean(axis=1)
    window = np.hanning(size).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(np.pad(mono, size // 2), size)[::hop]
    chroma = np.zeros((len(frames), 12))
    for i in range(0, len(frames), 128):
        mag = np.abs(np.fft.rfft(frames[i:i+128] * window, n=size * 2))
        peaks = (mag[:, 1:-1] > mag[:, :-2]) & (mag[:, 1:-1] >= mag[:, 2:])
        rows, bins = np.where(peaks & (mag[:, 1:-1] > 0.06 * mag.max(axis=1, keepdims=True)))
        bins += 1
        hz = bins * SR / (2 * size)
        keep = (hz >= 55) & (hz <= 2600)
        notes = np.rint(69 + 12 * np.log2(hz[keep] / 440)).astype(int)
        np.add.at(chroma, (rows[keep] + i, notes % 12), mag[rows[keep], bins[keep]])
    return chroma, hop


def detect_key(chroma):
    energy = chroma.sum(axis=0)
    centered = energy - energy.mean()
    norm = np.linalg.norm(centered)
    if norm < 1e-6 or norm < 0.08 * energy.sum():
        return None
    scores = np.array([np.roll(PROFILES, n, axis=1) @ centered / norm for n in range(12)])
    root, mode = np.unravel_index(scores.argmax(), scores.shape)
    if scores[root, mode] < 0.5:
        return None
    return PITCHES[root] + (" minor" if mode else " major")


def chord(energy, shift):
    if energy.max() < 1e-6:
        return None
    candidates = []
    for root in range(12):
        for third, suffix in [(4, ""), (3, "m")]:
            triad = energy[[root, (root + third) % 12, (root + 7) % 12]]
            if triad.min() > 0.12 * energy.max() and triad.sum() > 0.55 * energy.sum():
                candidates.append((triad.sum(), PITCHES[(root + shift) % 12] + suffix))
    return max(candidates)[1] if candidates else None


def pitch_shift(x, shift):
    if not shift:
        return x
    ratio = 2 ** (shift / 12)
    rate = round(SR * ratio)
    effect = f"asetrate={rate},aresample={SR},atempo={SR/rate:.9f}"
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "pipe:0",
        "-af", f"{effect},apad=whole_len={len(x)},atrim=end_sample={len(x)}", "-f", "f32le", "pipe:1",
    ], input=x.astype("<f4", copy=False).tobytes())
    return np.frombuffer(raw, dtype="<f4").reshape(len(x), 2).copy()


def downbeat(x, bar, minimum):
    # Estimate 4/4 phase by folding repeated low-frequency attacks onto one bar.
    low = butter_filter(x[:minimum + 12 * bar], 175, "lowpass").mean(axis=1)
    hop = SR // 200
    rms = np.sqrt(np.mean(low[:len(low)//hop*hop].reshape(-1, hop) ** 2, axis=1))
    onset = np.maximum(0, np.diff(rms, prepend=0))
    indices = np.arange(len(onset)) * hop
    valid = indices >= minimum
    if not valid.any() or onset[valid].max() < 1e-4:
        return None
    phases = ((indices[valid] - minimum) % bar * 192 // bar)
    weights = np.bincount(phases, weights=onset[valid], minlength=192)
    return int(minimum + np.argmax(weights) * bar // 192)


def harmonic_lock(x, key, bar, bars, min_sec):
    chroma, hop = chromagram(x)
    detected = detect_key(chroma)
    source, target = tonic(detected), tonic(key)
    delta = (target - source + 6) % 12 - 6 if None not in (source, target) else 0
    shift = delta if 1 <= abs(delta) <= 4 else 0
    start = downbeat(x, bar, int(min_sec * SR))
    if start is None:
        start = find_strong_start(x, min_sec)
    start = min(start, len(x) - 1)
    chords = []
    for i in range(bars):
        locations = (start + i * bar + np.arange(0, bar, hop)) % len(x)
        chords.append(chord(chroma[locations // hop].sum(axis=0), shift))
    return pitch_shift(x, shift), start, {
        "detectedKey": detected, "semitoneShift": shift,
        "downbeatSec": round(start / SR, 4), "chords": chords,
    }


def hpf_sweep(x: np.ndarray, f_start: float = 60.0, f_end: float = 1500.0) -> np.ndarray:
    n = len(x)
    out = np.zeros_like(x)
    steps = 16
    chunk = max(1, n // steps)
    for i in range(steps):
        a = i * chunk
        b = n if i == steps - 1 else min(n, (i + 1) * chunk)
        if b <= a:
            break
        frac = i / max(1, steps - 1)
        fc = f_start * ((f_end / f_start) ** frac)
        out[a:b] = butter_filter(x[a:b], fc, "highpass", order=3)
    return out


def synth_riser(dur_sec: float, gain: float = 0.28) -> np.ndarray:
    n = round(dur_sec * SR)
    t = np.linspace(0.0, dur_sec, n, dtype=np.float32)
    rng = np.random.default_rng(42)
    noise = rng.standard_normal((n, 2)).astype(np.float32)
    riser = hpf_sweep(noise, 180.0, 6500.0)
    env = (t / max(1e-6, dur_sec)) ** 2.2
    f0, f1 = 174.61, 698.46
    phase = 2.0 * math.pi * f0 * dur_sec / math.log(f1 / f0) * ((f1 / f0) ** (t / max(1e-6, dur_sec)) - 1.0)
    tone = (np.sin(phase) * 0.25 * env)[:, None]
    out = riser * env[:, None] * gain + tone * gain
    tail = min(n, int(0.03 * SR))
    out[-tail:] *= np.linspace(1.0, 0.0, tail, dtype=np.float32)[:, None]
    return out


def synth_snare_roll(beat_sec: float, gain: float = 0.42) -> np.ndarray:
    dur_sec = beat_sec * 8.0
    n = round(dur_sec * SR)
    out = np.zeros((n, 2), dtype=np.float32)
    rng = np.random.default_rng(909)
    hits = []
    for i in range(2):
        hits.append((i * beat_sec, 0.55 + 0.1 * i))
    for i in range(4):
        hits.append((2 * beat_sec + i * (beat_sec / 2), 0.70 + 0.05 * i))
    for i in range(8):
        hits.append((4 * beat_sec + i * (beat_sec / 4), 0.80 + 0.02 * i))
    for i in range(8):
        hits.append((6 * beat_sec + i * (beat_sec / 8), 0.92 + 0.01 * i))
    hit_len = int(0.09 * SR)
    t = np.linspace(0.0, 0.09, hit_len, dtype=np.float32)
    body = np.sin(2.0 * math.pi * (220.0 * np.exp(-t * 28.0)) * t) * np.exp(-t * 32.0)
    snap = rng.standard_normal(hit_len).astype(np.float32) * np.exp(-t * 42.0)
    snare = (body * 0.55 + snap * 0.45) * gain
    for ts, vel in hits:
        idx = int(ts * SR)
        end = min(n, idx + hit_len)
        if idx < n:
            out[idx:end, 0] += snare[:end - idx] * vel
            out[idx:end, 1] += snare[:end - idx] * vel
    return out


def synth_sub_impact(dur_sec: float = 1.5, gain: float = 0.60) -> np.ndarray:
    n = round(dur_sec * SR)
    t = np.linspace(0.0, dur_sec, n, dtype=np.float32)
    freq = 43.65 + 65.0 * np.exp(-t * 9.0)
    phase = 2.0 * math.pi * np.cumsum(freq) / SR
    sub = np.sin(phase) * np.exp(-t * 2.4) * gain
    return np.stack([sub, sub], axis=1)


def vinyl_tape_stop(x: np.ndarray) -> np.ndarray:
    n = len(x)
    t = np.linspace(0.0, 1.0, n, dtype=np.float64)
    speed = 1.0 - 0.92 * (t ** 1.6)
    pos = np.cumsum(speed)
    pos = pos / max(1.0, pos[-1]) * (n - 1)
    idx = np.arange(n, dtype=np.float64)
    out = np.empty_like(x)
    out[:, 0] = np.interp(pos, idx, x[:, 0])
    out[:, 1] = np.interp(pos, idx, x[:, 1])
    return out * (np.linspace(1.0, 0.0, n, dtype=np.float32)[:, None] ** 0.7)


def simple_plate_reverb(x: np.ndarray, decay: float = 0.60, wet: float = 0.38) -> np.ndarray:
    rev = np.zeros_like(x)
    for d, g in zip([int(0.037 * SR), int(0.059 * SR), int(0.089 * SR), int(0.131 * SR)], [0.55, 0.42, 0.32, 0.22]):
        if d < len(x):
            rev[d:, 0] += x[:-d, 0] * g * decay
    for d, g in zip([int(0.041 * SR), int(0.067 * SR), int(0.097 * SR), int(0.143 * SR)], [0.55, 0.42, 0.32, 0.22]):
        if d < len(x):
            rev[d:, 1] += x[:-d, 1] * g * decay
    rev = butter_filter(rev, [220.0, 7500.0], "bandpass", order=2)
    return x * (1.0 - wet * 0.4) + rev * wet


def extract_center_vocal(x: np.ndarray) -> np.ndarray:
    mid = 0.5 * (x[:, 0] + x[:, 1])
    side = 0.5 * (x[:, 0] - x[:, 1])
    vox = np.stack([mid + side * 0.12, mid - side * 0.12], axis=1)
    return rms_normalize(butter_filter(vox, [260.0, 6800.0], "bandpass", order=3), -13.5)


def take_looped(x: np.ndarray, start: int, length: int) -> np.ndarray:
    if start + length <= len(x):
        return x[start:start + length].copy()
    chunks = []
    cur = min(start, max(0, len(x) - 1))
    rem = length
    while rem > 0:
        avail = max(1, len(x) - cur)
        take = min(rem, avail)
        chunks.append(x[cur:cur + take])
        rem -= take
        cur = 0
    return np.concatenate(chunks, axis=0)


def synth_via_yue_server(yue_url: str, mov: dict, out_wav: Path) -> Path:
    payload = json.dumps({
        "style": mov["style"],
        "lyrics": mov["lyrics"],
        "cot": "full",
        "seed": int(mov.get("seed", 128000)),
        "max_duration": int(mov.get("targetDuration", 68)),
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{yue_url.rstrip('/')}/synth",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        jid = json.loads(r.read().decode("utf-8"))["id"]
    while True:
        time.sleep(4)
        with urllib.request.urlopen(f"{yue_url.rstrip('/')}/job?id={jid}", timeout=60) as r:
            st = json.loads(r.read().decode("utf-8"))
        status = str(st.get("status", "")).lower()
        if status in ("done", "completed", "finished", "ready"):
            break
        if status in ("failed", "error", "cancelled"):
            raise RuntimeError(f"YuE2 synth failed for {mov['id']}: {st}")
    with urllib.request.urlopen(f"{yue_url.rstrip('/')}/job?id={jid}&result=1", timeout=120) as r:
        ct = r.headers.get("Content-Type", "")
        raw = r.read()
    raw_mp3 = out_wav.with_suffix(".raw.mp3")
    if "multipart" in ct.lower():
        msg = BytesParser(policy=default).parsebytes(
            f"Content-Type: {ct}\r\nMIME-Version: 1.0\r\n\r\n".encode() + raw
        )
        for part in msg.iter_parts():
            if "audio" in (part.get_content_type() or "").lower():
                raw_mp3.write_bytes(part.get_payload(decode=True))
    else:
        raw_mp3.write_bytes(raw)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(raw_mp3), "-ar", str(SR), "-ac", "2", str(out_wav)], check=True)
    raw_mp3.unlink(missing_ok=True)
    return out_wav


def run_fusion(recipe: dict) -> dict:
    bpm = float(recipe.get("bpm", 128.0))
    beat_sec = 60.0 / bpm
    bar_sec = beat_sec * 4.0
    beat = int(round(beat_sec * SR))
    bar = int(round(bar_sec * SR))
    slug = str(recipe.get("slug", "fusion_track"))
    out_dir = Path(recipe.get("outputDir", tempfile.gettempdir()))
    out_dir.mkdir(parents=True, exist_ok=True)
    yue_url = str(recipe.get("yueServerUrl") or os.environ.get("YUE_SERVER_URL", "http://127.0.0.1:18087"))

    movements = recipe["movements"]
    stems: list[np.ndarray] = []
    starts: list[int] = []
    analysis = []

    for idx, mov in enumerate(movements):
        if mov.get("wavPath") and Path(mov["wavPath"]).exists():
            wav_path = Path(mov["wavPath"])
        else:
            wav_path = out_dir / f"{slug}_{mov['id']}.wav"
            if not wav_path.exists():
                synth_via_yue_server(yue_url, mov, wav_path)
        arr = detect_bpm_and_stretch(wav_path, bpm)
        arr, start, info = harmonic_lock(
            arr, recipe.get("key"), bar, int(mov.get("bars", 16)),
            max(0, float(mov.get("entryMinSec", 0.5 if idx == 0 else 1.5))),
        )
        stems.append(arr)
        starts.append(start)
        analysis.append(info)

    acts: list[np.ndarray] = []
    timeline: list[dict] = []
    cursor_sec = 0.0

    for idx, mov in enumerate(movements):
        bars = int(mov.get("bars", 16))
        act = take_looped(stems[idx], starts[idx], bars * bar)
        trans_in = mov.get("transitionIn", "none")

        # Apply outgoing transition to the previous act + entry impact on this act
        if idx > 0 and acts:
            prev = acts[-1]
            if trans_in == "hpf_snare_roll" and len(prev) >= 2 * bar:
                tlen = 2 * bar
                prev[-tlen:] = hpf_sweep(prev[-tlen:], 60.0, 1600.0) * 0.92
                prev[-tlen:] += synth_riser(2 * bar / SR, 0.30)[:tlen]
                prev[-tlen:] += synth_snare_roll(bar / (4 * SR), 0.44)[:tlen]
                gap = beat // 2
                prev[-gap:] *= np.linspace(1.0, 0.05, gap, dtype=np.float32)[:, None]
                imp = synth_sub_impact(1.4, 0.52)
                act[:len(imp)] += imp
            elif trans_in == "tape_stop" and len(prev) >= 2 * beat:
                prev[-2 * beat:] = vinyl_tape_stop(prev[-2 * beat:])
            elif trans_in == "fakeout_drop" and len(prev) >= 2 * bar:
                prev[-2 * bar:] += synth_riser(2 * bar / SR, 0.32)[:2 * bar]
                echo_src = prev[-2 * beat:-beat].copy()
                echo_tail = simple_plate_reverb(
                    np.concatenate([echo_src, np.zeros((beat, 2), dtype=np.float32)]), decay=0.75, wet=0.85
                )[-beat:]
                prev[-beat:] = echo_tail * np.linspace(0.65, 0.02, beat, dtype=np.float32)[:, None]
                imp = synth_sub_impact(1.6, 0.68)
                act[:len(imp)] += imp
            elif trans_in == "riser_cut" and len(prev) >= bar:
                prev[-bar:] += synth_riser(bar / SR, 0.26)[:bar]

        acts.append(act)
        timeline.append({
            "id": mov["id"],
            "label": mov.get("label", mov["id"]),
            "startSec": round(cursor_sec, 3),
            "durationSec": round(len(act) / SR, 3),
            "transitionIn": trans_in,
            **analysis[idx],
        })
        cursor_sec += len(act) / SR

    # Optional EQ-carved multi-genre mashup climax + layer-by-layer strip-down outro
    if recipe.get("mashupClimax", True) and len(stems) >= 2:
        strip_outro = bool(recipe.get("stripDownOutro", True))
        climax_bars = 24 if strip_outro else 12
        climax_len = climax_bars * bar
        lead_full = take_looped(stems[0], starts[0], climax_len)
        lead_vox = simple_plate_reverb(extract_center_vocal(lead_full), decay=0.72, wet=0.45)
        bass_stem = butter_filter(take_looped(stems[-1], starts[-1], climax_len), 1600.0, "lowpass", order=3) * 0.95

        climax = np.zeros((climax_len, 2), dtype=np.float32)
        if strip_outro:
            env_bass = np.ones((climax_len, 1), dtype=np.float32)
            env_bass[7 * bar:8 * bar] = np.linspace(1.0, 0.0, bar, dtype=np.float32)[:, None]
            env_bass[8 * bar:] = 0.0
            climax += bass_stem * env_bass

            if len(stems) >= 3:
                mid_stem = butter_filter(take_looped(stems[2], starts[2], climax_len), [450.0, 2600.0], "bandpass", order=3) * 0.72
                env_mid = np.ones((climax_len, 1), dtype=np.float32)
                env_mid[11 * bar:12 * bar] = np.linspace(1.0, 0.0, bar, dtype=np.float32)[:, None]
                env_mid[12 * bar:] = 0.0
                climax += mid_stem * env_mid

            if len(stems) >= 2:
                hi_stem = butter_filter(take_looped(stems[1], starts[1], climax_len), 5200.0, "highpass", order=3) * 0.82
                env_hi = np.ones((climax_len, 1), dtype=np.float32)
                env_hi[13 * bar:15 * bar] = np.linspace(1.0, 0.0, 2 * bar, dtype=np.float32)[:, None]
                env_hi[15 * bar:] = 0.0
                climax += hi_stem * env_hi

            env_bed = np.zeros((climax_len, 1), dtype=np.float32)
            env_bed[10 * bar:12 * bar] = np.linspace(0.0, 0.90, 2 * bar, dtype=np.float32)[:, None]
            env_bed[12 * bar:17 * bar] = 0.90
            env_bed[17 * bar:19 * bar] = np.linspace(0.90, 0.0, 2 * bar, dtype=np.float32)[:, None]
            climax += lead_full * env_bed

            env_vox = np.ones((climax_len, 1), dtype=np.float32)
            env_vox[22 * bar:] = (np.linspace(1.0, 0.0, climax_len - 22 * bar, dtype=np.float32) ** 1.4)[:, None]
            climax += lead_vox * 1.10 * env_vox
        else:
            climax += bass_stem + lead_vox * 1.05

        imp = synth_sub_impact(1.4, 0.50)
        climax[:len(imp)] += imp
        acts.append(climax)
        timeline.append({
            "id": "climax_and_stripdown",
            "label": "EQ-Carved Multi-Genre Climax & Solo Vocal Strip-Down",
            "startSec": round(cursor_sec, 3),
            "durationSec": round(len(climax) / SR, 3),
            "transitionIn": "riser_cut",
        })

    master = np.concatenate(acts, axis=0)
    peak = float(np.max(np.abs(master)) + 1e-9)
    if peak > 0.95:
        master *= (0.95 / peak)

    wav_out = out_dir / f"{slug}_fusion.wav"
    mp3_out = out_dir / f"{slug}_fusion.mp3"
    tmp_raw = Path(tempfile.gettempdir()) / f"dlc_fusion_raw_{os.getpid()}.wav"
    proc = subprocess.Popen(
        ["ffmpeg", "-y", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "pipe:0", str(tmp_raw)],
        stdin=subprocess.PIPE,
    )
    proc.communicate(np.clip(master, -0.99, 0.99).astype(np.float32).tobytes())
    af = "acompressor=threshold=-14dB:ratio=2.4:attack=12:release=140:makeup=2,loudnorm=I=-10.5:TP=-0.8:LRA=8"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(tmp_raw), "-af", af, "-ar", str(SR), "-ac", "2", str(wav_out)], check=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(wav_out), "-b:a", "320k", str(mp3_out)], check=True)
    tmp_raw.unlink(missing_ok=True)

    return {
        "ok": True,
        "slug": slug,
        "bpm": bpm,
        "durationSec": round(len(master) / SR, 2),
        "wavPath": str(wav_out),
        "mp3Path": str(mp3_out),
        "timeline": timeline,
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python scripts/dj-fusion.py <recipe.json>", file=sys.stderr)
        sys.exit(1)
    recipe = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    result = run_fusion(recipe)
    print(json.dumps(result))

import type { SessionState, SongSection } from "../types/session";

const PPQ = 480; // Ticks per quarter note (standard DAW resolution)
const TICKS_PER_BAR = PPQ * 4;

const NOTE_OFFSETS: Record<string, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

const DRUM_GM_MAP: Record<string, number> = {
  bd: 36,
  kick: 36,
  sd: 38,
  snare: 38,
  cp: 39,
  clap: 39,
  rim: 37,
  hh: 42,
  ch: 42,
  oh: 46,
  cr: 49,
  crash: 49,
  rd: 51,
  ride: 51,
  cb: 56,
  cowbell: 56,
  perc: 60,
  tom: 45,
  lt: 45,
  mt: 47,
  ht: 50,
};

export interface MidiNoteEvent {
  tick: number;
  duration: number;
  note: number;
  velocity: number;
  channel: number; // 0..15 (9 = GM Drums)
}

interface ParsedTrack {
  name: string;
  channel: number;
  events: MidiNoteEvent[];
}

export function noteNameToMidi(token: string): number | null {
  const m = /^([a-gA-G])([#b]?)(-?\d)$/.exec(token.trim());
  if (!m) return null;
  const letter = m[1]?.toLowerCase() ?? "c";
  const accidental = m[2] ?? "";
  const octave = Number(m[3]);
  const base = NOTE_OFFSETS[letter];
  if (base === undefined || !Number.isFinite(octave)) return null;
  let midi = (octave + 1) * 12 + base;
  if (accidental === "#") midi += 1;
  if (accidental === "b") midi -= 1;
  return midi >= 0 && midi <= 127 ? midi : null;
}

function drumTokenToMidi(token: string): number | null {
  const clean = token.trim().toLowerCase().split(":")[0] ?? "";
  return DRUM_GM_MAP[clean] ?? null;
}

/** Splits a mini-notation sequence into top-level space-separated tokens, preserving [...] and <...>. */
function splitMiniTokens(expr: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let bracketDepth = 0;
  let angleDepth = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i] ?? "";
    if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === "<") angleDepth++;
    else if (ch === ">") angleDepth = Math.max(0, angleDepth - 1);

    if (/\s/.test(ch) && bracketDepth === 0 && angleDepth === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());
  return tokens;
}

function parseRepeatSuffix(token: string): { core: string; repeat: number } {
  const m = /^(.*)\*(\d+)$/.exec(token.trim());
  if (!m) return { core: token.trim(), repeat: 1 };
  return { core: (m[1] ?? "").trim(), repeat: Math.max(1, Math.min(32, Number(m[2]))) };
}

function expandMiniIntoBar(
  expr: string,
  barIndex: number,
  barStartTick: number,
  spanTicks: number,
  channel: number,
  velocity: number,
  resolver: (tok: string) => number | null,
  out: MidiNoteEvent[]
): void {
  const trimmed = expr.trim();
  if (!trimmed || trimmed === "~" || trimmed === "-") return;

  // Handle top-level <a b c d> bar-alternation
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    const inner = trimmed.slice(1, -1).trim();
    const choices = splitMiniTokens(inner);
    if (choices.length === 0) return;
    const chosen = choices[barIndex % choices.length] ?? "~";
    expandMiniIntoBar(chosen, barIndex, barStartTick, spanTicks, channel, velocity, resolver, out);
    return;
  }

  const tokens = splitMiniTokens(trimmed);
  if (tokens.length === 0) return;
  const stepTicks = Math.max(15, Math.floor(spanTicks / tokens.length));

  tokens.forEach((rawTok, idx) => {
    const slotStart = barStartTick + idx * stepTicks;
    const { core, repeat } = parseRepeatSuffix(rawTok);
    const subSpan = Math.max(15, Math.floor(stepTicks / repeat));

    for (let r = 0; r < repeat; r++) {
      const start = slotStart + r * subSpan;
      if (core === "~" || core === "-") continue;

      if (core.startsWith("[") && core.endsWith("]")) {
        const inner = core.slice(1, -1).trim();
        // Comma inside [...] = simultaneous chord/stack (e.g. [d3,f3,a3,c4] or [sd,cp])
        if (inner.includes(",") && !inner.includes(" ")) {
          const parts = inner.split(",");
          for (const p of parts) {
            const midi = resolver(p);
            if (midi !== null) {
              out.push({
                tick: start,
                duration: Math.max(30, Math.floor(subSpan * 0.88)),
                note: midi,
                velocity,
                channel,
              });
            }
          }
        } else {
          // Space-separated subdivision inside [...] (e.g. [~ hh])
          expandMiniIntoBar(inner, barIndex, start, subSpan, channel, velocity, resolver, out);
        }
      } else if (core.startsWith("<") && core.endsWith(">")) {
        expandMiniIntoBar(core, barIndex, start, subSpan, channel, velocity, resolver, out);
      } else {
        const midi = resolver(core);
        if (midi !== null) {
          out.push({
            tick: start,
            duration: Math.max(30, Math.floor(subSpan * 0.85)),
            note: midi,
            velocity,
            channel,
          });
        }
      }
    }
  });
}

function getTotalSongBars(sections: SongSection[]): number {
  if (sections.length === 0) return 8; // Default 8-bar DAW loop export
  return Math.max(4, sections.reduce((acc, s) => acc + s.bars, 0));
}

function extractTracksFromStrudel(code: string, totalBars: number): ParsedTrack[] {
  const tracks: ParsedTrack[] = [];

  // 1. Drums track (all s("...") calls with drum tokens)
  const drumEvents: MidiNoteEvent[] = [];
  const sampleRe = /\bs\(\s*["'`]([^"'`]+)["'`]\s*\)/gu;
  let m: RegExpExecArray | null;
  while ((m = sampleRe.exec(code)) !== null) {
    const pattern = m[1] ?? "";
    const testHits: MidiNoteEvent[] = [];
    expandMiniIntoBar(pattern, 0, 0, TICKS_PER_BAR, 9, 102, drumTokenToMidi, testHits);
    if (testHits.length === 0) continue;
    for (let bar = 0; bar < totalBars; bar++) {
      expandMiniIntoBar(
        pattern,
        bar,
        bar * TICKS_PER_BAR,
        TICKS_PER_BAR,
        9,
        102,
        drumTokenToMidi,
        drumEvents
      );
    }
  }
  if (drumEvents.length > 0) {
    tracks.push({ name: "Drums (GM Ch.10)", channel: 9, events: drumEvents });
  }

  // 2. Melodic / Bass / Chord tracks (all note("...") calls)
  const noteRe = /\bnote\(\s*["'`]([^"'`]+)["'`]\s*\)/gu;
  let melodicIdx = 0;
  while ((m = noteRe.exec(code)) !== null) {
    const pattern = m[1] ?? "";
    const channel = melodicIdx >= 9 ? melodicIdx + 1 : melodicIdx; // Skip Ch. 10 (index 9)
    const events: MidiNoteEvent[] = [];
    for (let bar = 0; bar < totalBars; bar++) {
      expandMiniIntoBar(
        pattern,
        bar,
        bar * TICKS_PER_BAR,
        TICKS_PER_BAR,
        Math.min(15, channel),
        92,
        noteNameToMidi,
        events
      );
    }
    if (events.length > 0) {
      const avgPitch = events.reduce((s, e) => s + e.note, 0) / events.length;
      const isChord = pattern.includes(",");
      const label = isChord
        ? `Chords ${melodicIdx + 1}`
        : avgPitch < 52
        ? `Bass ${melodicIdx + 1}`
        : `Synth / Lead ${melodicIdx + 1}`;
      tracks.push({ name: label, channel: Math.min(15, channel), events });
      melodicIdx++;
    }
  }

  return tracks;
}

function writeVarLen(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function encodeAscii(str: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    out.push(str.charCodeAt(i) & 0x7f);
  }
  return out;
}

function wrapMidiChunk(tag: string, data: number[]): number[] {
  const len = data.length;
  return [
    ...encodeAscii(tag),
    (len >>> 24) & 0xff,
    (len >>> 16) & 0xff,
    (len >>> 8) & 0xff,
    len & 0xff,
    ...data,
  ];
}

function buildConductorTrack(state: SessionState): number[] {
  const events: Array<{ tick: number; bytes: number[] }> = [];
  const titleBytes = encodeAscii(`${state.songTitle} (${state.genre} - ${state.key})`);
  events.push({ tick: 0, bytes: [0xff, 0x03, ...writeVarLen(titleBytes.length), ...titleBytes] });

  // Tempo meta event (microseconds per quarter note)
  const usPerBeat = Math.round(60_000_000 / Math.max(40, state.bpm));
  events.push({
    tick: 0,
    bytes: [0xff, 0x51, 0x03, (usPerBeat >>> 16) & 0xff, (usPerBeat >>> 8) & 0xff, usPerBeat & 0xff],
  });

  // 4/4 Time signature
  events.push({ tick: 0, bytes: [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] });

  // Section markers (imported as arrangement locators in Ableton, FL Studio, Logic Pro)
  let barCursor = 0;
  for (const sec of state.sections) {
    const markerBytes = encodeAscii(sec.name);
    events.push({
      tick: barCursor * TICKS_PER_BAR,
      bytes: [0xff, 0x06, ...writeVarLen(markerBytes.length), ...markerBytes],
    });
    barCursor += sec.bars;
  }

  events.sort((a, b) => a.tick - b.tick);
  const trackData: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    trackData.push(...writeVarLen(ev.tick - prevTick), ...ev.bytes);
    prevTick = ev.tick;
  }
  trackData.push(0x00, 0xff, 0x2f, 0x00); // End of track
  return wrapMidiChunk("MTrk", trackData);
}

function buildNoteTrack(track: ParsedTrack): number[] {
  const raw: Array<{ tick: number; priority: number; bytes: number[] }> = [];
  const nameBytes = encodeAscii(track.name);
  raw.push({
    tick: 0,
    priority: 0,
    bytes: [0xff, 0x03, ...writeVarLen(nameBytes.length), ...nameBytes],
  });

  for (const ev of track.events) {
    const ch = ev.channel & 0x0f;
    raw.push({
      tick: ev.tick,
      priority: 2,
      bytes: [0x90 | ch, ev.note & 0x7f, ev.velocity & 0x7f],
    });
    raw.push({
      tick: ev.tick + ev.duration,
      priority: 1, // Note-off before next note-on on same tick
      bytes: [0x80 | ch, ev.note & 0x7f, 0x00],
    });
  }

  raw.sort((a, b) => a.tick - b.tick || a.priority - b.priority);
  const trackData: number[] = [];
  let prevTick = 0;
  for (const ev of raw) {
    trackData.push(...writeVarLen(ev.tick - prevTick), ...ev.bytes);
    prevTick = ev.tick;
  }
  trackData.push(0x00, 0xff, 0x2f, 0x00);
  return wrapMidiChunk("MTrk", trackData);
}

/**
 * Generates a DAW-ready Multi-Track Standard MIDI File (SMF Format 1, 480 PPQ)
 * with tempo, 4/4 time signature, section markers, GM drums (Ch. 10), and
 * separate Bass / Chords / Synth tracks.
 */
export function exportSessionToMidi(state: SessionState): Uint8Array {
  const totalBars = getTotalSongBars(state.sections);
  const noteTracks = extractTracksFromStrudel(state.strudelCode, totalBars);
  const trackChunks = [buildConductorTrack(state), ...noteTracks.map(buildNoteTrack)];

  const trackCount = trackChunks.length;
  const header = wrapMidiChunk("MThd", [
    0x00,
    0x01, // Format 1 (multi-track)
    (trackCount >>> 8) & 0xff,
    trackCount & 0xff,
    (PPQ >>> 8) & 0xff,
    PPQ & 0xff,
  ]);

  const totalLen = header.length + trackChunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  out.set(header, offset);
  offset += header.length;
  for (const chunk of trackChunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Encodes stereo Float32 PCM buffers into a standard 16-bit PCM WAV file. */
export function encodeStereoWav(
  leftChunks: Float32Array[],
  rightChunks: Float32Array[],
  sampleRate: number
): Uint8Array {
  const totalSamples = leftChunks.reduce((sum, c) => sum + c.length, 0);
  const numChannels = 2;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const dataSize = totalSamples * blockAlign;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let c = 0; c < leftChunks.length; c++) {
    const l = leftChunks[c];
    const r = rightChunks[c] ?? l;
    if (!l || !r) continue;
    for (let i = 0; i < l.length; i++) {
      const ls = Math.max(-1, Math.min(1, l[i] ?? 0));
      const rs = Math.max(-1, Math.min(1, r[i] ?? 0));
      view.setInt16(offset, ls < 0 ? ls * 0x8000 : ls * 0x7fff, true);
      offset += 2;
      view.setInt16(offset, rs < 0 ? rs * 0x8000 : rs * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

/** Builds a clean editable Strudel + Producer Arrangement file (.strudel.js). */
export function exportSessionToStrudelFile(state: SessionState): string {
  const sectionLine =
    state.sections.length > 0
      ? state.sections.map((s) => `${s.name} (${s.bars} bars)`).join(" -> ")
      : "Continuous Loop";
  return [
    `// ============================================================`,
    `// ${state.songTitle}`,
    `// Genre: ${state.genre} | Key: ${state.key} | BPM: ${state.bpm}`,
    `// Arrangement: ${sectionLine}`,
    `// Exported from Disco Live Coder (Paste directly into strudel.cc)`,
    `// ============================================================`,
    ``,
    state.strudelCode || "// (Empty pattern)",
    ``,
  ].join("\n");
}

export function slugifyFilename(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 48) || "disco-live-coder-track"
  );
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

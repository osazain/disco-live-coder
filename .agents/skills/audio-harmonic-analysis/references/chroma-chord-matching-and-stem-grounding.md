# Chroma Chord Matching, Chord-Chart Playback & Grounding Reference

## 1. 24-Triad Cosine Similarity Matcher with Key Prior (`matchChord`)

```ts
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const pcName = (pc: number): string => NOTE_NAMES[((pc % 12) + 12) % 12]

export type ChordQuality = 'maj' | 'min'
export type Chord = { root: number; quality: ChordQuality }
export const chordLabel = (c: Chord | null): string =>
  c === null ? 'N.C.' : `${pcName(c.root)}${c.quality === 'min' ? 'm' : ''}`

const MAJOR_INTERVALS = [0, 4, 7]
const MINOR_INTERVALS = [0, 3, 7]

const TEMPLATES = (() => {
  const out: Array<{ chord: Chord; mask: number[] }> = []
  for (let root = 0; root < 12; root++) {
    for (const [quality, intervals] of [
      ['maj', MAJOR_INTERVALS],
      ['min', MINOR_INTERVALS],
    ] as const) {
      const mask = new Array(12).fill(0)
      intervals.forEach((iv) => (mask[(root + iv) % 12] = 1))
      out.push({ chord: { root, quality }, mask })
    }
  }
  return out
})()

export const matchChord = (
  chroma: number[],
  minEnergy = 0.08,
  preferred: Chord[] = [],
): Chord | null => {
  const total = chroma.reduce((a, b) => a + b, 0)
  if (total < minEnergy) return null
  const norm = Math.sqrt(chroma.reduce((a, b) => a + b * b, 0)) || 1
  const v = chroma.map((x) => x / norm)
  const isPreferred = (c: Chord) =>
    preferred.some((p) => p.root === c.root && p.quality === c.quality)

  let best: Chord | null = null
  let bestScore = -Infinity
  for (const t of TEMPLATES) {
    const tnorm = Math.sqrt(t.mask.reduce((a, b) => a + b, 0))
    let dot = 0
    for (let i = 0; i < 12; i++) dot += v[i] * t.mask[i]
    const score = dot / tnorm + (isPreferred(t.chord) ? 0.08 : 0)
    if (score > bestScore) {
      bestScore = score
      best = t.chord
    }
  }
  return best
}
```

---

## 2. Converting a Detected Chord Progression into a Playable `MusicalClip` (`chordChartToClip`)

To let the user audition the detected chords alone or synced over the original audio track, voice each `ChordSpan` as a 4-note piano chord (bass root in octave 2/3 + close triad in octave 4):

```ts
export function chordChartToClip(analysis: SongAnalysis): MusicalClip {
  const notes: MusicalNote[] = []
  let idx = 0
  for (const span of analysis.progression) {
    if (!span.chord) continue
    const { root, quality } = span.chord
    const intervals = quality === 'min' ? [0, 3, 7] : [0, 4, 7]
    const bassPitch = 48 + root // C3..B3 bass root
    const triadPitches = intervals.map((iv) => 60 + ((root + iv) % 12)) // Octave 4 triad

    for (const pitch of [bassPitch, ...triadPitches]) {
      notes.push({
        id: `ch-${idx++}`,
        pitch,
        velocity: pitch === bassPitch ? 82 : 74,
        startBeat: span.startBeat,
        durationBeats: Math.max(0.5, span.durBeat - 0.1),
      })
    }
  }
  return {
    id: `song-chords-${Date.now()}`,
    name: `${analysis.key} ${analysis.scale} Progression`,
    bpm: Math.max(40, Math.min(240, Math.round(analysis.bpm) || 120)),
    timeSignature: [4, 4],
    key: `${analysis.key} ${analysis.scale}`,
    notes,
  }
}
```

---

## 3. Grounding Conversational Prompts in a Loaded Song (`buildSongContext`)

When a song is loaded into a conversational music app, prepend this grounding header to every user prompt and set `projectContext` to `{ bpm: Math.round(analysis.bpm), timeSignature: [4, 4], key: `${analysis.key} ${analysis.scale}` }`:

```ts
export const buildSongContext = (song: {
  name: string
  analysis: SongAnalysis
  breakdown: SongBreakdown
}): string => {
  const { analysis: a, breakdown: b } = song
  return [
    `[SONG LOADED — the user wants to talk about this track. Ground every answer in this`,
    `auto-detected analysis; do not contradict it. If they ask you to play or generate something,`,
    `make it fit this key, tempo, and changes.]`,
    `File: ${song.name}`,
    `Key: ${a.key} ${a.scale} (confidence ${Math.round(a.keyStrength * 100)}%). Tempo: ${Math.round(a.bpm)} BPM.`,
    `Chords per bar (4/4): ${a.barChords.slice(0, 32).join(' | ')}`,
    b.patternName ? `Progression pattern: ${b.patternName}` : '',
    b.romanNumerals.length ? `Roman numerals: ${b.romanNumerals.slice(0, 16).join(' – ')}` : '',
    b.scalesToSolo.length ? `Suggested scales: ${b.scalesToSolo.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
}
```

import { describe, expect, it } from "vitest";
import { createBlankSessionState, applyLiveCodeResponse } from "../state/reducer";
import {
  encodeStereoWav,
  exportSessionToMidi,
  exportSessionToStrudelFile,
  noteNameToMidi,
} from "./dawExport";

describe("DAW Export Suite", () => {
  it("converts musical note names to accurate MIDI note numbers", () => {
    expect(noteNameToMidi("c4")).toBe(60);
    expect(noteNameToMidi("a4")).toBe(69);
    expect(noteNameToMidi("d2")).toBe(38);
    expect(noteNameToMidi("f#3")).toBe(54);
    expect(noteNameToMidi("bb3")).toBe(58);
    expect(noteNameToMidi("~")).toBeNull();
  });

  it("exports a valid Multi-Track Standard MIDI File (SMF Format 1) with drums, chords, and markers", () => {
    const state = applyLiveCodeResponse(createBlankSessionState(), {
      songTitle: "Midnight Chrome Disco",
      transcript: "Full disco track",
      intent: { action: "compose.set_progression", genre: "nu-disco", bpm: 122 },
      genre: "nu-disco",
      key: "D minor",
      bpm: 122,
      sections: [
        { name: "INTRO", bars: 4 },
        { name: "DROP", bars: 8 },
      ],
      strudelCode: `setcpm(122/4)
stack(
  s("bd*4"),
  s("~ [sd,cp] ~ [sd,cp]"),
  note("d2 ~ d3 d2").s("sawtooth"),
  note("<[d3,f3,a3,c4] [g3,b3,d4,f4]>").s("triangle")
)`,
    });

    const midi = exportSessionToMidi(state);
    // Verify MThd header
    expect(String.fromCharCode(midi[0]!, midi[1]!, midi[2]!, midi[3]!)).toBe("MThd");
    // Format 1
    expect((midi[8]! << 8) | midi[9]!).toBe(1);
    // Track count: 1 conductor + 1 drums + 2 melodic (bass + chords) = 4 tracks
    expect((midi[10]! << 8) | midi[11]!).toBe(4);
    // Verify MTrk header follows
    expect(String.fromCharCode(midi[14]!, midi[15]!, midi[16]!, midi[17]!)).toBe("MTrk");
  });

  it("encodes valid 16-bit Stereo RIFF/WAVE audio headers", () => {
    const left = new Float32Array([0, 0.5, -0.5, 1.0]);
    const right = new Float32Array([0, -0.5, 0.5, -1.0]);
    const wav = encodeStereoWav([left], [right], 48000);
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe("RIFF");
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe("WAVE");
    expect(wav.byteLength).toBe(44 + 4 * 4); // 44 header + 4 stereo 16-bit frames
  });

  it("exports an editable Strudel file with arrangement metadata", () => {
    const state = applyLiveCodeResponse(createBlankSessionState(), {
      songTitle: "Sunset Groove",
      transcript: "Test",
      intent: { action: "compose.set_genre" },
      genre: "house",
      key: "A minor",
      bpm: 124,
      sections: [
        { name: "INTRO", bars: 4 },
        { name: "DROP", bars: 8 },
      ],
      strudelCode: `setcpm(124/4)\ns("bd*4")`,
    });
    const text = exportSessionToStrudelFile(state);
    expect(text).toContain("Sunset Groove");
    expect(text).toContain("INTRO (4 bars) -> DROP (8 bars)");
    expect(text).toContain('s("bd*4")');
  });
});

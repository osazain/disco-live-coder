import { describe, expect, it, vi } from "vitest";
import { applyLiveCodeResponse, commitScene, createBlankSessionState, queueScene, saveScene, travelHistory } from "../state/reducer";
import { parseCouchConductorCommand } from "./yue2Superstudio";
import { classifyBeat, pitchHz, quantizePitch } from "./performCapture";
import { createMidiInput, midiClip } from "./midiInput";

describe("scene transitions", () => {
  const blank = createBlankSessionState();
  const verse = saveScene(applyLiveCodeResponse(blank, {
    transcript: "verse", intent: { action: "compose" }, bpm: 132, strudelCode: 's("hh")',
    visualCode: "verseWorld()", sections: [{ name: "verse", bars: 8 }], lyrics: ["oh"], sampleUrls: ["/samples/a"],
  }), "verse");
  const drop = saveScene(applyLiveCodeResponse(verse, {
    transcript: "drop", intent: { action: "compose.clear" }, bpm: 140, strudelCode: 's("bd")', sampleUrls: [],
  }), "custom drop");

  it("holds the current snapshot until commit and restores all metadata together", () => {
    const queued = queueScene(drop, "2");
    expect(queued.strudelCode).toBe(drop.strudelCode);
    expect(queued.bpm).toBe(140);
    expect(queued.queuedScene?.name).toBe("verse");
    const live = commitScene(queued);
    expect(live).toMatchObject({ ...verse.scenes[1]!.snapshot, queuedScene: null });
    expect(commitScene(live)).toBe(live);
    expect(live.revision).toBeGreaterThan(drop.revision);
    expect(live.visualRevision).toBeGreaterThan(drop.visualRevision);
  });

  it("replaces pending recalls and ignores empty slots", () => {
    const queued = queueScene(drop, "verse");
    expect(queueScene(queued, "intro")).toBe(queued);
    expect(commitScene(queueScene(queued, "Custom Drop")).strudelCode).toBe(drop.strudelCode);
  });

  it("undoes and redoes code, empty visuals, and slot changes without recursive history", () => {
    const live = commitScene(queueScene(drop, "verse"));
    const back = travelHistory(live, "undo");
    expect(back.visualCode).toBe("");
    expect(back.strudelCode).toBe(drop.strudelCode);
    expect(travelHistory(back, "redo").visualCode).toBe(verse.visualCode);
    expect(travelHistory(back, "undo").scenes).toHaveLength(4);
    expect(saveScene(back, "intro").redoStack).toEqual([]);
    expect(back.undoStack.at(-1)).not.toHaveProperty("undoStack");
    expect(travelHistory(travelHistory(verse, "undo"), "undo").strudelCode).toBe("");
  });
});

describe("local conductor", () => {
  it.each([
    ["128 bpm", "set_bpm"], ["Mute bass.", "mute_layer"], ["scene 2", "scene"],
    ["save as breakdown", "save_scene"], ["undo", "undo"], ["redo", "redo"],
    ["play", "play"], ["hush", "hush"],
  ])("routes %s synchronously", (input, type) => {
    expect(parseCouchConductorCommand(input)).toMatchObject({ type });
  });
  it("recognizes spoken numbers and keeps longer composition prompts intact", () => {
    expect(parseCouchConductorCommand("Scene two!")).toEqual({ type: "scene", name: "2" });
    expect(parseCouchConductorCommand("create 128 bpm disco")).toMatchObject({ type: "generate_yue2" });
  });
});

describe("live capture", () => {
  it("tracks a hum and rejects silence", () => {
    const tone = Float32Array.from({ length: 2048 }, (_, i) => Math.sin(i * Math.PI * 440 / 48000));
    expect(pitchHz(tone, 48000)).toBeCloseTo(220, 0);
    expect(pitchHz(tone.fill(0), 48000)).toBe(0);
  });
  it("snaps to the session scale including accidentals", () => {
    expect(quantizePitch(440, "D minor")).toBe(69);
    expect(quantizePitch(274, "C major")).toBe(60);
    expect(quantizePitch(274, "Db major")).toBe(61);
    expect(quantizePitch(0, "F#m")).toBeNull();
  });
  it("distinguishes low, noisy and bright attacks", () => {
    expect(classifyBeat(900, 0.7)).toBe("bd");
    expect(classifyBeat(2150, 0.15)).toBe("sd");
    expect(classifyBeat(6500, 0.05)).toBe("hh");
  });
  it("keeps simultaneous MIDI notes and rests on a 16-step grid", () => {
    expect(midiClip([{ note: 60, step: 0 }, { note: 64, step: 0 }, { note: 67, step: 4 }]))
      .toBe('note("[60,64] ~ ~ ~ 67 ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~").s("sawtooth").gain(0.24)');
    expect(midiClip([])).toBe("");
  });
  it("counts one full bar, quantizes only the recording bar, then disarms without hardware", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("navigator", {});
    try {
      let time = 0.3;
      const emit = vi.fn();
      const input = createMidiInput(() => time, vi.fn(), emit);
      input.arm();
      time = 1.8;
      input.hit(41);
      time = 2.245;
      input.hit(60);
      time = 3;
      input.hit(70);
      vi.advanceTimersByTime(50);
      expect(emit).toHaveBeenCalledExactlyOnceWith(midiClip([{ note: 60, step: 4 }]));
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

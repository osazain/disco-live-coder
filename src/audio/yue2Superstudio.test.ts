import { describe, expect, it } from "vitest";
import {
  buildCoverFromScorePayload,
  buildDjFusionRecipe,
  buildHybridStrudelCode,
  parseCouchConductorCommand,
  parseMixLensCritique,
} from "./yue2Superstudio";

describe("yue2Superstudio (Upgrades 1-4)", () => {
  it("parses MixLens critique metrics and flags hot peaks + mud", () => {
    const report = parseMixLensCritique(
      "Integrated: -5.2 LUFS | True Peak: -0.1 dBTP | Low-end mud detected around 120Hz",
      "dubstep",
      "Fm"
    );
    expect(report.integratedLufs).toBe(-5.2);
    expect(report.truePeakDb).toBe(-0.1);
    expect(report.recommendations.length).toBeGreaterThanOrEqual(3);
  });

  it("generates clock-locked hybrid Strudel code with live drums replacing AI drums", () => {
    const code = buildHybridStrudelCode({
      bpm: 174,
      bars: 8,
      slug: "dnb-singularity",
      muteAiDrums: true,
    });
    expect(code).toContain("setcpm(174/4)");
    expect(code).toContain('s("yue2_vox:0").loopAt(8)');
    expect(code).toContain('s("bd*4")');
  });

  it("parses natural couch conductor voice commands accurately", () => {
    expect(parseCouchConductorCommand("cut the drums for 4 bars")).toEqual({
      type: "mute_layer",
      layer: "drums",
      bars: 4,
    });
    expect(parseCouchConductorCommand("speed it up to 174 bpm")).toEqual({
      type: "set_bpm",
      bpm: 174,
    });
    expect(parseCouchConductorCommand("count me in to record vocals for 8 bars")).toEqual({
      type: "record_vocals",
      bars: 8,
    });
    expect(parseCouchConductorCommand("switch the visuals to neon Tokyo warehouse")).toEqual({
      type: "switch_visual",
      theme: "neon tokyo warehouse",
    });
  });

  it("builds a YuE2 cover payload from a transcribed ABC score", () => {
    const payload = buildCoverFromScorePayload("X:1\nK:Cm\nC2 E2 G2|", "tech house, 128 BPM", "[Chorus]\nTest");
    expect(payload.score).toContain("X:1");
    expect(payload.cot).toBe("full");
  });

  it("builds a validated multi-pass beat-locked DJ fusion recipe", () => {
    const recipe = buildDjFusionRecipe({
      slug: "Ghost In The Penthouse!",
      bpm: 128,
      key: "F minor",
      movements: [
        { id: "posty", bars: 24, style: "melodic trap-pop" },
        { id: "tech", bars: 16, style: "peak-hour tech house", transitionIn: "hpf_snare_roll" },
        { id: "west", bars: 16, style: "West Coast hip-hop", transitionIn: "tape_stop" },
        { id: "dub", bars: 16, style: "filthy heavy dubstep", transitionIn: "fakeout_drop" },
      ],
    });
    expect(recipe.slug).toBe("ghost-in-the-penthouse");
    expect(recipe.movements[0]?.transitionIn).toBe("none");
    expect(recipe.movements[3]?.transitionIn).toBe("fakeout_drop");
    expect(recipe.mashupClimax).toBe(true);
    expect(recipe.stripDownOutro).toBe(true);
  });
});

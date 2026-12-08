import { describe, expect, it } from "vitest";

import { SOUL_CAP, SOUL_PRESETS, soulAvatar, soulBytes, soulMeter } from "../lotusbot-soul";

describe("LotusBot's Soul (#383)", () => {
  it("draws the chosen emoji, else the name's first letter in capitals", () => {
    expect(soulAvatar({ name: "jarvis", avatar: null })).toBe("J");
    expect(soulAvatar({ name: "🦉 Owl", avatar: null })).toBe("🦉");
    expect(soulAvatar({ name: "Jarvis", avatar: "🤖" })).toBe("🤖");
    expect(soulAvatar({ name: "", avatar: null })).toBe("L");
  });

  it("counts bytes as LotusBot gets them and says when the text is cut", () => {
    expect(soulBytes("é")).toBe(2);
    expect(soulMeter(600)).toEqual({ label: "0.6 / 4 KB", over: false });
    expect(soulMeter(SOUL_CAP + 1).over).toBe(true);
  });

  it("offers three presets that only set tone and never mention approvals", () => {
    expect(SOUL_PRESETS.map((p) => p.label)).toEqual(["Concise", "Casual", "Formal"]);
    for (const preset of SOUL_PRESETS) {
      expect(preset.body.length).toBeGreaterThan(40);
      expect(preset.body).not.toMatch(/approv|permission|card/i);
    }
  });
});

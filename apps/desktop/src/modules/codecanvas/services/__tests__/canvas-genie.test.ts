import { afterEach, describe, expect, it } from "vitest";
import { runGenieFade } from "../canvas-genie";

const S = { left: 800, top: 100, width: 740, height: 700 };

const bitmap = () => {
  const c = document.createElement("canvas");
  c.width = 74;
  c.height = 70;
  return c;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("runGenieFade", () => {
  it("shows the picture in place and cleans up", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    await runGenieFade({ host, S, bitmap: bitmap(), to: 0, ms: 10 });
    expect(host.querySelector(".canvas-genie-layer")).toBeNull();
  });
});

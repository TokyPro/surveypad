import { describe, expect, it } from "vitest";
import { spokenCommand, spokenNumber, spokenOption, spokenYesNo } from "../src/voice";

describe("voice entry", () => {
  it.each([
    ["3.45", 3.45], ["3 point 4 5", 3.45], ["three point four five metres", 3.45], ["twelve and a half", 12.5], ["12 and a half", 12.5],
    ["£12.50", 12.5], ["1,250", 1250], ["two hundred and six", 206], ["one thousand two hundred", 1200], ["sixty-two percent", 62], ["no idea", null], ["constructor", null],
  ])("hears the number in %j", (said, n) => expect(spokenNumber(said)).toBe(n));

  it("finds the nearest choice", () => {
    const list = ["Carpet tile", "Broadloom carpet", "Safety vinyl", "Paint & line marking"];
    expect(spokenOption(list, "broad loop carpet")).toBe(1);
    expect(spokenOption(list, "safety vinyl.")).toBe(2);
    expect(spokenOption(list, "paint and line marking")).toBe(3);
    expect(spokenOption(list, "xylophone")).toBe(-1);
    expect(spokenOption(list, "")).toBe(-1);
  });

  it("tells commands from answers", () => {
    expect(["Stop.", "go back", "Next section", "skip", "next to the door"].map(spokenCommand)).toEqual(["stop", "back", "section", "next", null]);
    expect(["Yes", "not needed", "maybe"].map(spokenYesNo)).toEqual([true, false, null]);
  });
});

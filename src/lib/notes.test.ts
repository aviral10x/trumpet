import { describe, expect, it } from "vitest";
import {
  breathToControllerValue,
  breathToMidiVelocity,
  createRibbonNotes,
  midiNoteToName,
  slotIndexFromPointer,
} from "./notes";

describe("notes utilities", () => {
  it("creates a 24-note ribbon from the transposed base note", () => {
    const ribbon = createRibbonNotes(12);

    expect(ribbon).toHaveLength(24);
    expect(ribbon[0]).toBe(72);
    expect(ribbon.at(-1)).toBe(95);
  });

  it("formats MIDI note names with octave numbers", () => {
    expect(midiNoteToName(60)).toBe("C4");
    expect(midiNoteToName(73)).toBe("C#5");
    expect(midiNoteToName(95)).toBe("B6");
  });

  it("quantizes pointer position into ribbon slots", () => {
    const rect = {
      left: 100,
      width: 240,
    } as DOMRect;

    expect(slotIndexFromPointer(100, rect)).toBe(0);
    expect(slotIndexFromPointer(219, rect)).toBe(11);
    expect(slotIndexFromPointer(339, rect)).toBe(23);
    expect(slotIndexFromPointer(500, rect)).toBe(23);
  });

  it("clamps MIDI expression helpers to the supported range", () => {
    expect(breathToMidiVelocity(-1)).toBe(25);
    expect(breathToMidiVelocity(1.5)).toBe(127);
    expect(breathToControllerValue(-1)).toBe(0);
    expect(breathToControllerValue(1.5)).toBe(127);
  });
});

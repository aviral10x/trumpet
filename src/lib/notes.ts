const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const DEFAULT_BASE_NOTE = 60;
export const RIBBON_NOTE_COUNT = 24;

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function createRibbonNotes(transpose: number) {
  return Array.from(
    { length: RIBBON_NOTE_COUNT },
    (_, index) => DEFAULT_BASE_NOTE + transpose + index,
  );
}

export function midiNoteToName(note: number) {
  const octave = Math.floor(note / 12) - 1;
  return `${NOTE_NAMES[note % 12]}${octave}`;
}

export function slotIndexFromPointer(clientX: number, rect: DOMRect) {
  const normalized = clamp((clientX - rect.left) / rect.width, 0, 0.999999);
  return Math.floor(normalized * RIBBON_NOTE_COUNT);
}

export function breathToMidiVelocity(level: number) {
  return Math.round(25 + clamp(level, 0, 1) * 102);
}

export function breathToControllerValue(level: number) {
  return Math.round(clamp(level, 0, 1) * 127);
}

export function formatMidiOutputLabel(output: MIDIOutput) {
  return [output.manufacturer, output.name].filter(Boolean).join(" ") || output.id;
}

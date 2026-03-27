import { beforeEach, describe, expect, it, vi } from "vitest";
import { MidiPerformer } from "@/lib/midi-performer";

type SentMessage = number[];

function createOutput(sendImpl?: (data: number[]) => void) {
  const sent: SentMessage[] = [];

  const output = {
    id: "virtual-out",
    manufacturer: "Test",
    name: "Port",
    state: "connected",
    connection: "closed",
    type: "output",
    send(data: number[]) {
      sent.push([...data]);

      if (sendImpl) {
        sendImpl(data);
      }
    },
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  } as unknown as MIDIOutput;

  return { output, sent };
}

describe("MidiPerformer", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("opens outputs and sends note-on plus expressive controllers", () => {
    vi.spyOn(performance, "now").mockReturnValue(100);

    const { output, sent } = createOutput();
    const performer = new MidiPerformer();

    performer.setOutput(output);
    performer.play(60, 0.5);

    expect(output.open).toHaveBeenCalled();
    expect(sent).toEqual([
      [0x90, 60, 76],
      [0xb0, 2, 64],
      [0xb0, 11, 64],
      [0xd0, 64],
    ]);
  });

  it("switches notes by sending note-off before the next note-on", () => {
    vi.spyOn(performance, "now").mockReturnValue(100);

    const { output, sent } = createOutput();
    const performer = new MidiPerformer();

    performer.setOutput(output);
    performer.play(60, 1);
    performer.play(62, 1);

    expect(sent.slice(0, 6)).toEqual([
      [0x90, 60, 127],
      [0xb0, 2, 127],
      [0xb0, 11, 127],
      [0xd0, 127],
      [0x80, 60, 0],
      [0x90, 62, 127],
    ]);
  });

  it("releases active notes and emits all-notes-off without throwing", () => {
    vi.spyOn(performance, "now").mockReturnValue(100);

    const { output, sent } = createOutput();
    const performer = new MidiPerformer();

    performer.setOutput(output);
    performer.play(65, 0.3);
    performer.allNotesOff();

    expect(sent.at(-2)).toEqual([0xb0, 123, 0]);
    expect(sent.at(-1)).toEqual([0xb0, 120, 0]);
  });

  it("swallows send errors during release when a port is already dead", () => {
    vi.spyOn(performance, "now").mockReturnValue(100);

    const { output } = createOutput((data) => {
      if (data[0] === 0x80 || data[1] === 123) {
        throw new Error("port disconnected");
      }
    });
    const performer = new MidiPerformer();

    performer.setOutput(output);
    performer.play(67, 0.4);

    expect(() => performer.setOutput(null)).not.toThrow();
  });
});

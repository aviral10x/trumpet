import { breathToControllerValue, breathToMidiVelocity } from "@/lib/notes";

function trySend(output: MIDIOutput, data: number[]) {
  try {
    output.send(data);
  } catch {
    // Hot-unplugged MIDI outputs can throw during cleanup; swallow and continue.
  }
}

function sendNoteOff(output: MIDIOutput, note: number) {
  trySend(output, [0x80, note, 0]);
}

export class MidiPerformer {
  private output: MIDIOutput | null = null;
  private activeNote: number | null = null;
  private lastControllerValue = -1;
  private lastControllerSentAt = 0;

  setOutput(output: MIDIOutput | null) {
    if (this.output?.id === output?.id) {
      return;
    }

    this.releaseFrom(this.output);
    this.output = output;
    this.activeNote = null;
    this.lastControllerValue = -1;

    if (this.output !== null && this.output.connection !== "open") {
      void this.output.open();
    }
  }

  play(note: number, breathLevel: number) {
    if (this.output === null) {
      return;
    }

    const velocity = breathToMidiVelocity(breathLevel);

    if (this.activeNote !== note) {
      if (this.activeNote !== null) {
        sendNoteOff(this.output, this.activeNote);
      }

      trySend(this.output, [0x90, note, velocity]);
      this.activeNote = note;
      this.lastControllerValue = -1;
    }

    const controllerValue = breathToControllerValue(breathLevel);
    const now = performance.now();

    if (now - this.lastControllerSentAt >= 28 && controllerValue !== this.lastControllerValue) {
      trySend(this.output, [0xb0, 2, controllerValue]);
      trySend(this.output, [0xb0, 11, controllerValue]);
      trySend(this.output, [0xd0, controllerValue]);
      this.lastControllerValue = controllerValue;
      this.lastControllerSentAt = now;
    }
  }

  release() {
    this.releaseFrom(this.output);
  }

  allNotesOff() {
    if (this.output === null) {
      this.activeNote = null;
      return;
    }

    this.releaseFrom(this.output);
    trySend(this.output, [0xb0, 120, 0]);
  }

  disconnect() {
    this.allNotesOff();
    this.output = null;
  }

  private releaseFrom(output: MIDIOutput | null) {
    if (output === null || this.activeNote === null) {
      this.activeNote = null;
      this.lastControllerValue = -1;
      return;
    }

    sendNoteOff(output, this.activeNote);
    trySend(output, [0xb0, 123, 0]);

    this.activeNote = null;
    this.lastControllerValue = -1;
  }
}

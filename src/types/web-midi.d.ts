declare global {
  interface MIDIPort extends EventTarget {
    readonly id: string;
    readonly manufacturer: string | null;
    readonly name: string | null;
    readonly state: "connected" | "disconnected";
    readonly connection: "open" | "closed" | "pending";
    readonly type: "input" | "output";
    open(): Promise<MIDIPort>;
    close(): Promise<MIDIPort>;
  }

  interface MIDIInput extends MIDIPort {
    readonly type: "input";
    onmidimessage: ((event: MIDIMessageEvent) => void) | null;
  }

  interface MIDIOutput extends MIDIPort {
    readonly type: "output";
    send(data: number[], timestamp?: number): void;
    clear?(): void;
  }

  interface MIDIAccess extends EventTarget {
    readonly inputs: Map<string, MIDIInput>;
    readonly outputs: Map<string, MIDIOutput>;
    readonly sysexEnabled: boolean;
    onstatechange: ((event: MIDIConnectionEvent) => void) | null;
  }

  interface MIDIConnectionEvent extends Event {
    readonly port: MIDIPort;
  }

  interface MIDIMessageEvent extends Event {
    readonly data?: Uint8Array;
    readonly receivedTime: number;
  }

  interface Navigator {
    requestMIDIAccess?: (options?: {
      sysex?: boolean;
      software?: boolean;
    }) => Promise<MIDIAccess>;
  }
}

export {};

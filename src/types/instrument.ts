export type OutputMode = "audio" | "midi" | "both";

export type CapabilityState = {
  microphone: "idle" | "granted" | "denied";
  midi: "unsupported" | "prompt" | "granted" | "denied";
};

export type CalibrationProfile = {
  noiseFloor: number;
  peakBreath: number;
  attackThreshold: number;
  releaseThreshold: number;
};

export type InstrumentState = {
  selectedNote: string | null;
  midiNote: number | null;
  breathLevel: number;
  isBlowing: boolean;
  transpose: number;
};

export type BreathReading = {
  rawLevel: number;
  smoothedLevel: number;
  breathLevel: number;
  isBlowing: boolean;
};

export type CalibrationStage = "idle" | "ambient" | "blowing" | "complete";

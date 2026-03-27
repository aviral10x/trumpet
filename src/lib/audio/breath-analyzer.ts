import { clamp } from "@/lib/notes";
import type { BreathReading, CalibrationProfile, CalibrationStage } from "@/types/instrument";

const WORKLET_PATH = "/worklets/breath-processor.js";
const SMOOTHING_FACTOR = 0.18;

type CalibrationSession = {
  phase: "ambient" | "blowing";
  ambient: number[];
  blowing: number[];
  timers: number[];
};

function percentile(values: number[], ratio: number) {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * ratio)));
  return sorted[index];
}

export function buildCalibrationProfile(
  ambient: number[],
  blowing: number[],
  fallback: CalibrationProfile,
) {
  const noiseFloor = Math.max(fallback.noiseFloor, percentile(ambient, 0.92));
  const blowingPeak = Math.max(noiseFloor + 0.03, percentile(blowing, 0.9));
  const dynamicRange = Math.max(0.03, blowingPeak - noiseFloor);

  return {
    noiseFloor,
    peakBreath: noiseFloor + dynamicRange,
    attackThreshold: noiseFloor + dynamicRange * 0.28,
    releaseThreshold: noiseFloor + dynamicRange * 0.18,
  };
}

export class BreathAnalyzer {
  private static modulePromise: Promise<void> | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentMonitor: GainNode | null = null;
  private smoothedLevel = 0;
  private isBlowing = false;
  private calibrationSession: CalibrationSession | null = null;

  constructor(
    private readonly context: AudioContext,
    private profile: CalibrationProfile,
    private readonly onUpdate: (reading: BreathReading) => void,
  ) {}

  async attachStream(stream: MediaStream) {
    if (BreathAnalyzer.modulePromise === null) {
      BreathAnalyzer.modulePromise = this.context.audioWorklet.addModule(WORKLET_PATH);
    }

    await BreathAnalyzer.modulePromise;

    this.detachNodes();

    this.sourceNode = this.context.createMediaStreamSource(stream);
    this.workletNode = new AudioWorkletNode(this.context, "breath-processor");
    this.silentMonitor = this.context.createGain();
    this.silentMonitor.gain.value = 0;

    this.workletNode.port.onmessage = (event: MessageEvent<{ rms?: number }>) => {
      const rawLevel = typeof event.data?.rms === "number" ? event.data.rms : 0;
      this.handleLevel(rawLevel);
    };

    this.sourceNode.connect(this.workletNode);
    this.workletNode.connect(this.silentMonitor);
    this.silentMonitor.connect(this.context.destination);
  }

  setProfile(profile: CalibrationProfile) {
    this.profile = profile;
  }

  async runCalibration(onStage: (stage: CalibrationStage) => void) {
    if (this.workletNode === null) {
      throw new Error("Start the instrument before calibrating.");
    }

    if (this.calibrationSession !== null) {
      throw new Error("Calibration is already running.");
    }

    await this.context.resume();

    onStage("ambient");

    return new Promise<CalibrationProfile>((resolve, reject) => {
      const session: CalibrationSession = {
        phase: "ambient",
        ambient: [],
        blowing: [],
        timers: [],
      };

      this.calibrationSession = session;

      const ambientTimer = window.setTimeout(() => {
        if (this.calibrationSession !== session) {
          reject(new Error("Calibration was interrupted."));
          return;
        }

        session.phase = "blowing";
        onStage("blowing");

        const blowingTimer = window.setTimeout(() => {
          if (this.calibrationSession !== session) {
            reject(new Error("Calibration was interrupted."));
            return;
          }

          const profile = buildCalibrationProfile(session.ambient, session.blowing, this.profile);
          this.profile = profile;
          this.calibrationSession = null;
          this.isBlowing = false;
          onStage("complete");
          resolve(profile);
        }, 2000);

        session.timers.push(blowingTimer);
      }, 2000);

      session.timers.push(ambientTimer);
    });
  }

  dispose() {
    this.calibrationSession?.timers.forEach((timer) => window.clearTimeout(timer));
    this.calibrationSession = null;
    this.detachNodes();
  }

  private handleLevel(rawLevel: number) {
    this.smoothedLevel =
      this.smoothedLevel === 0
        ? rawLevel
        : this.smoothedLevel + (rawLevel - this.smoothedLevel) * SMOOTHING_FACTOR;

    if (this.calibrationSession !== null) {
      const bucket =
        this.calibrationSession.phase === "ambient"
          ? this.calibrationSession.ambient
          : this.calibrationSession.blowing;
      bucket.push(rawLevel);
    }

    this.isBlowing = this.isBlowing
      ? this.smoothedLevel >= this.profile.releaseThreshold
      : this.smoothedLevel >= this.profile.attackThreshold;

    const breathLevel = clamp(
      (this.smoothedLevel - this.profile.noiseFloor) /
        Math.max(this.profile.peakBreath - this.profile.noiseFloor, 0.0001),
      0,
      1,
    );

    this.onUpdate({
      rawLevel,
      smoothedLevel: this.smoothedLevel,
      breathLevel,
      isBlowing: this.isBlowing,
    });
  }

  private detachNodes() {
    if (this.workletNode !== null) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }

    if (this.sourceNode !== null) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }

    if (this.silentMonitor !== null) {
      this.silentMonitor.disconnect();
      this.silentMonitor = null;
    }
  }
}

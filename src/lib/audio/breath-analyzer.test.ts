import { describe, expect, it } from "vitest";
import type { CalibrationProfile } from "@/types/instrument";
import { buildCalibrationProfile } from "./breath-analyzer";

const fallback: CalibrationProfile = {
  noiseFloor: 0.01,
  peakBreath: 0.08,
  attackThreshold: 0.022,
  releaseThreshold: 0.015,
};

describe("buildCalibrationProfile", () => {
  it("uses the measured breathing range when it exceeds the fallback minimum", () => {
    const profile = buildCalibrationProfile(
      [0.002, 0.004, 0.006, 0.008, 0.009],
      [0.03, 0.06, 0.08, 0.11, 0.14],
      fallback,
    );

    expect(profile.noiseFloor).toBe(0.01);
    expect(profile.peakBreath).toBeCloseTo(0.14, 6);
    expect(profile.attackThreshold).toBeCloseTo(0.0464, 6);
    expect(profile.releaseThreshold).toBeCloseTo(0.0334, 6);
    expect(profile.attackThreshold).toBeGreaterThan(profile.releaseThreshold);
  });

  it("enforces a minimum dynamic range when the blow sample is too quiet", () => {
    const profile = buildCalibrationProfile([0.003, 0.004], [0.012, 0.013], fallback);

    expect(profile.noiseFloor).toBe(0.01);
    expect(profile.peakBreath).toBeCloseTo(0.04, 6);
    expect(profile.attackThreshold).toBeCloseTo(0.0184, 6);
    expect(profile.releaseThreshold).toBeCloseTo(0.0154, 6);
  });
});

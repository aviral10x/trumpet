class BreathProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sampleCount = 0;
    this.squareSum = 0;
    this.reportInterval = Math.max(256, Math.floor(sampleRate * 0.016));
  }

  process(inputs) {
    const channel = inputs[0]?.[0];

    if (channel) {
      for (let index = 0; index < channel.length; index += 1) {
        const sample = channel[index];
        this.squareSum += sample * sample;
        this.sampleCount += 1;
      }

      if (this.sampleCount >= this.reportInterval) {
        const rms = Math.sqrt(this.squareSum / this.sampleCount);
        this.port.postMessage({ rms });
        this.squareSum = 0;
        this.sampleCount = 0;
      }
    }

    return true;
  }
}

registerProcessor("breath-processor", BreathProcessor);

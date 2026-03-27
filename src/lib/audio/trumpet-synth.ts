function midiToFrequency(note: number) {
  return 440 * 2 ** ((note - 69) / 12);
}

function createNoiseBuffer(context: AudioContext) {
  const buffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const channel = buffer.getChannelData(0);

  for (let index = 0; index < channel.length; index += 1) {
    channel[index] = Math.random() * 2 - 1;
  }

  return buffer;
}

export class TrumpetSynth {
  private readonly masterGain: GainNode;
  private readonly voiceGain: GainNode;
  private readonly filter: BiquadFilterNode;
  private readonly oscA: OscillatorNode;
  private readonly oscB: OscillatorNode;
  private readonly vibratoOsc: OscillatorNode;
  private readonly vibratoGainA: GainNode;
  private readonly vibratoGainB: GainNode;
  private readonly noiseBuffer: AudioBuffer;
  private currentNote: number | null = null;

  constructor(private readonly context: AudioContext) {
    this.masterGain = this.context.createGain();
    this.masterGain.gain.value = 0.42;

    this.voiceGain = this.context.createGain();
    this.voiceGain.gain.value = 0.0001;

    this.filter = this.context.createBiquadFilter();
    this.filter.type = "lowpass";
    this.filter.Q.value = 7;
    this.filter.frequency.value = 1400;

    const oscMix = this.context.createGain();
    oscMix.gain.value = 0.45;

    this.oscA = this.context.createOscillator();
    this.oscA.type = "sawtooth";

    this.oscB = this.context.createOscillator();
    this.oscB.type = "sawtooth";

    this.vibratoOsc = this.context.createOscillator();
    this.vibratoOsc.type = "sine";
    this.vibratoOsc.frequency.value = 5.8;

    this.vibratoGainA = this.context.createGain();
    this.vibratoGainA.gain.value = 0;

    this.vibratoGainB = this.context.createGain();
    this.vibratoGainB.gain.value = 0;

    this.vibratoOsc.connect(this.vibratoGainA);
    this.vibratoOsc.connect(this.vibratoGainB);
    this.vibratoGainA.connect(this.oscA.detune);
    this.vibratoGainB.connect(this.oscB.detune);

    this.oscA.connect(oscMix);
    this.oscB.connect(oscMix);
    oscMix.connect(this.filter);
    this.filter.connect(this.voiceGain);
    this.voiceGain.connect(this.masterGain);
    this.masterGain.connect(this.context.destination);

    this.oscA.start();
    this.oscB.start();
    this.vibratoOsc.start();

    this.noiseBuffer = createNoiseBuffer(this.context);
  }

  update(note: number | null, breathLevel: number) {
    const now = this.context.currentTime;

    if (note === null || breathLevel <= 0.001) {
      this.release();
      return;
    }

    const frequency = midiToFrequency(note);
    const targetGain = 0.06 + breathLevel * 0.34;

    if (this.currentNote !== note) {
      this.retune(frequency, breathLevel, now);
      this.triggerAccent(frequency, breathLevel, now);
      this.currentNote = note;
    }

    this.voiceGain.gain.cancelScheduledValues(now);
    this.voiceGain.gain.setTargetAtTime(targetGain, now, 0.035);

    this.filter.frequency.cancelScheduledValues(now);
    this.filter.frequency.setTargetAtTime(
      Math.max(900, frequency * 2.8 + 800 + breathLevel * 2400),
      now,
      0.055,
    );

    this.vibratoGainA.gain.setTargetAtTime(4 + breathLevel * 7, now, 0.08);
    this.vibratoGainB.gain.setTargetAtTime(6 + breathLevel * 8, now, 0.08);
  }

  release() {
    const now = this.context.currentTime;

    this.voiceGain.gain.cancelScheduledValues(now);
    this.voiceGain.gain.setTargetAtTime(0.0001, now, 0.04);
    this.vibratoGainA.gain.setTargetAtTime(0, now, 0.08);
    this.vibratoGainB.gain.setTargetAtTime(0, now, 0.08);
    this.currentNote = null;
  }

  dispose() {
    this.release();
    this.oscA.stop();
    this.oscB.stop();
    this.vibratoOsc.stop();
    this.masterGain.disconnect();
    this.filter.disconnect();
    this.voiceGain.disconnect();
  }

  private retune(frequency: number, breathLevel: number, now: number) {
    this.oscA.frequency.cancelScheduledValues(now);
    this.oscA.frequency.setTargetAtTime(frequency, now, 0.012);
    this.oscA.detune.setTargetAtTime(-2 - breathLevel * 4, now, 0.03);

    this.oscB.frequency.cancelScheduledValues(now);
    this.oscB.frequency.setTargetAtTime(frequency * 1.0035, now, 0.012);
    this.oscB.detune.setTargetAtTime(7 + breathLevel * 6, now, 0.03);

    this.filter.frequency.cancelScheduledValues(now);
    this.filter.frequency.setValueAtTime(Math.max(650, frequency * 1.6), now);
    this.filter.frequency.exponentialRampToValueAtTime(
      Math.max(1400, frequency * 4 + breathLevel * 2400),
      now + 0.075,
    );
  }

  private triggerAccent(frequency: number, breathLevel: number, now: number) {
    const noiseSource = this.context.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;

    const noiseFilter = this.context.createBiquadFilter();
    noiseFilter.type = "bandpass";
    noiseFilter.frequency.value = Math.min(4200, Math.max(950, frequency * 3.2));
    noiseFilter.Q.value = 0.8;

    const noiseGain = this.context.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.16 + breathLevel * 0.15, now + 0.01);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    noiseSource.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.filter);

    noiseSource.start(now);
    noiseSource.stop(now + 0.12);
    noiseSource.onended = () => {
      noiseSource.disconnect();
      noiseFilter.disconnect();
      noiseGain.disconnect();
    };
  }
}

# Trumpet

Turn a MacBook into a browser trumpet.

This app uses:

- `getUserMedia()` to read the built-in microphone
- an `AudioWorklet` to measure breath intensity with low-latency RMS analysis
- a horizontal ribbon UI to quantize pointer position into 24 chromatic notes
- Web Audio to synthesize a brass-like trumpet voice
- Web MIDI to send note data to an external synth or DAW

## Recommended Setup

- macOS on a MacBook with built-in mic and trackpad
- Chrome or Edge for the best Web MIDI compatibility
- `localhost` during development, since microphone access needs a secure context

Safari may still run the audio path, but MIDI support is less reliable.

## Getting Started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## How To Play

1. Click `Start Instrument` to unlock audio and microphone access.
2. Click `Calibrate`, stay quiet for 2 seconds, then blow steadily for 2 seconds.
3. Hover or press on the ribbon to choose a note.
4. Blow across the mic under the speaker grill to trigger the sound.
5. Click `Connect MIDI` if you want to route notes to an external output.

## Controls

- `Audio`: built-in synth only
- `MIDI`: external MIDI only
- `Both`: built-in synth plus MIDI output
- `-12` / `+12`: octave transpose
- `[` / `]`: keyboard shortcuts for octave transpose

## Verification

```bash
npm run lint
npm test
npm run build
```

## Notes

- Breath gating uses a persisted calibration profile stored in `localStorage`.
- MIDI note-on uses breath-derived velocity, and sustains also send CC2 plus CC11 for expressive control.
- Releasing the pointer, blurring the tab, or losing device access forces note-off to avoid stuck notes.

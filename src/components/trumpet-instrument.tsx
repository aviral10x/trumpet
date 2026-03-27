"use client";

import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { BreathAnalyzer } from "@/lib/audio/breath-analyzer";
import { TrumpetSynth } from "@/lib/audio/trumpet-synth";
import {
  DEFAULT_BASE_NOTE,
  RIBBON_NOTE_COUNT,
  breathToMidiVelocity,
  clamp,
  createRibbonNotes,
  formatMidiOutputLabel,
  midiNoteToName,
  slotIndexFromPointer,
} from "@/lib/notes";
import { MidiPerformer } from "@/lib/midi-performer";
import type {
  BreathReading,
  CalibrationProfile,
  CalibrationStage,
  CapabilityState,
  InstrumentState,
  OutputMode,
} from "@/types/instrument";

const CALIBRATION_STORAGE_KEY = "trumpet-calibration-v1";
const MIN_TRANSPOSE = -24;
const MAX_TRANSPOSE = 24;
const DEFAULT_PROFILE: CalibrationProfile = {
  noiseFloor: 0.01,
  peakBreath: 0.08,
  attackThreshold: 0.022,
  releaseThreshold: 0.015,
};

const INITIAL_INSTRUMENT_STATE: InstrumentState = {
  selectedNote: null,
  midiNote: null,
  breathLevel: 0,
  isBlowing: false,
  transpose: 0,
};

type StatusTone = "neutral" | "success" | "warning" | "error";

function isStoredProfile(value: unknown): value is CalibrationProfile {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.noiseFloor === "number" &&
    typeof candidate.peakBreath === "number" &&
    typeof candidate.attackThreshold === "number" &&
    typeof candidate.releaseThreshold === "number"
  );
}

function describeError(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown error";
}

function statusToneClasses(tone: StatusTone) {
  switch (tone) {
    case "success":
      return "border-emerald-400/25 bg-emerald-400/12 text-emerald-100";
    case "warning":
      return "border-rose-300/25 bg-rose-400/12 text-rose-50";
    case "error":
      return "border-red-400/30 bg-red-500/14 text-red-50";
    default:
      return "border-white/10 bg-white/6 text-amber-50";
  }
}

export function TrumpetInstrument() {
  const [capabilityState, setCapabilityState] = useState<CapabilityState>({
    microphone: "idle",
    midi: "prompt",
  });
  const [outputMode, setOutputMode] = useState<OutputMode>("audio");
  const [instrumentState, setInstrumentState] =
    useState<InstrumentState>(INITIAL_INSTRUMENT_STATE);
  const [calibrationProfile, setCalibrationProfile] =
    useState<CalibrationProfile>(DEFAULT_PROFILE);
  const [calibrationStage, setCalibrationStage] = useState<CalibrationStage>("idle");
  const [statusMessage, setStatusMessage] = useState(
    "Start the instrument, hover or hold the ribbon, then blow across your MacBook mic.",
  );
  const [statusTone, setStatusTone] = useState<StatusTone>("neutral");
  const [isStarting, setIsStarting] = useState(false);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [ribbonEngaged, setRibbonEngaged] = useState(false);
  const [hoverSlot, setHoverSlot] = useState<number | null>(null);
  const [rawLevel, setRawLevel] = useState(0);
  const [smoothedLevel, setSmoothedLevel] = useState(0);
  const [midiOutputs, setMidiOutputs] = useState<MIDIOutput[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState("");
  const [browserState, setBrowserState] = useState({
    isMac: false,
    isChromium: false,
    secureContext: true,
    hasMediaDevices: true,
  });

  const deferredBreathLevel = useDeferredValue(instrumentState.breathLevel);
  const ribbonNotes = useMemo(
    () => createRibbonNotes(instrumentState.transpose),
    [instrumentState.transpose],
  );

  const audioContextRef = useRef<AudioContext | null>(null);
  const synthRef = useRef<TrumpetSynth | null>(null);
  const analyzerRef = useRef<BreathAnalyzer | null>(null);
  const midiAccessRef = useRef<MIDIAccess | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [midiPerformer] = useState(() => new MidiPerformer());
  const instrumentStateRef = useRef<InstrumentState>(INITIAL_INSTRUMENT_STATE);
  const calibrationProfileRef = useRef<CalibrationProfile>(DEFAULT_PROFILE);
  const outputModeRef = useRef<OutputMode>("audio");
  const selectedOutputIdRef = useRef("");
  const selectedSlotRef = useRef<number | null>(null);
  const ribbonHoveringRef = useRef(false);
  const ribbonCapturedRef = useRef(false);

  const updateStatus = (message: string, tone: StatusTone = "neutral") => {
    setStatusMessage(message);
    setStatusTone(tone);
  };

  const syncPerformance = () => {
    const engaged = ribbonHoveringRef.current || ribbonCapturedRef.current;
    const hasBreath = instrumentStateRef.current.isBlowing;
    const note = engaged && hasBreath ? instrumentStateRef.current.midiNote : null;
    const breathLevel = hasBreath ? instrumentStateRef.current.breathLevel : 0;

    const shouldUseAudio = outputModeRef.current === "audio" || outputModeRef.current === "both";
    const shouldUseMidi = outputModeRef.current === "midi" || outputModeRef.current === "both";

    synthRef.current?.update(shouldUseAudio ? note : null, shouldUseAudio ? breathLevel : 0);

    if (shouldUseMidi && note !== null) {
      midiPerformer.play(note, breathLevel);
    } else {
      midiPerformer.release();
    }
  };

  const releasePerformance = (message?: string, tone?: StatusTone) => {
    synthRef.current?.release();
    midiPerformer.release();

    if (message) {
      updateStatus(message, tone ?? "neutral");
    }
  };

  const commitInstrumentState = (nextState: InstrumentState) => {
    instrumentStateRef.current = nextState;
    startTransition(() => {
      setInstrumentState(nextState);
    });
  };

  const applySelectedSlot = (slot: number | null, transpose?: number) => {
    const nextTranspose = transpose ?? instrumentStateRef.current.transpose;
    const midiNote = slot === null ? null : DEFAULT_BASE_NOTE + nextTranspose + slot;

    selectedSlotRef.current = slot;

    commitInstrumentState({
      ...instrumentStateRef.current,
      selectedNote: midiNote === null ? null : midiNoteToName(midiNote),
      midiNote,
      transpose: nextTranspose,
    });
  };

  const refreshMidiOutputs = (access: MIDIAccess) => {
    const outputs = Array.from(access.outputs.values()).filter(
      (output) => output.state === "connected",
    );

    let nextSelectedId = selectedOutputIdRef.current;

    if (!outputs.some((output) => output.id === nextSelectedId)) {
      nextSelectedId = outputs[0]?.id ?? "";
    }

    const nextOutput = outputs.find((output) => output.id === nextSelectedId) ?? null;

    midiPerformer.setOutput(nextOutput);
    selectedOutputIdRef.current = nextSelectedId;

    startTransition(() => {
      setMidiOutputs(outputs);
      setSelectedOutputId(nextSelectedId);
    });

    if (nextOutput === null && outputModeRef.current !== "audio") {
      outputModeRef.current = "audio";
      startTransition(() => {
        setOutputMode("audio");
      });
      releasePerformance("MIDI output disappeared, so the trumpet fell back to built-in audio.", "warning");
    }
  };

  const handleBreathUpdate = (reading: BreathReading) => {
    const nextState = {
      ...instrumentStateRef.current,
      breathLevel: reading.breathLevel,
      isBlowing: reading.isBlowing,
    };

    instrumentStateRef.current = nextState;

    startTransition(() => {
      setRawLevel(reading.rawLevel);
      setSmoothedLevel(reading.smoothedLevel);
      setInstrumentState(nextState);
    });

    syncPerformance();
  };

  const handleMidiStateChange = (event: MIDIConnectionEvent) => {
    if (midiAccessRef.current === null) {
      return;
    }

    refreshMidiOutputs(midiAccessRef.current);
    const port = event.port;

    if (port?.type === "output" && port.state === "disconnected") {
      updateStatus("A MIDI output disconnected. Built-in audio is still ready.", "warning");
    }
  };

  useEffect(() => {
    const secureContext =
      window.isSecureContext || window.location.hostname === "localhost";
    const userAgent = navigator.userAgent;
    const platform = navigator.platform;

    setBrowserState({
      isMac: /Mac/i.test(platform),
      isChromium: /(Chrome|Edg)\/\d+/i.test(userAgent),
      secureContext,
      hasMediaDevices: typeof navigator.mediaDevices?.getUserMedia === "function",
    });

    setCapabilityState({
      microphone: "idle",
      midi: typeof navigator.requestMIDIAccess === "function" ? "prompt" : "unsupported",
    });

    const storedProfile = window.localStorage.getItem(CALIBRATION_STORAGE_KEY);

    if (storedProfile !== null) {
      try {
        const parsed = JSON.parse(storedProfile);
        if (isStoredProfile(parsed)) {
          calibrationProfileRef.current = parsed;
          setCalibrationProfile(parsed);
        }
      } catch {
        window.localStorage.removeItem(CALIBRATION_STORAGE_KEY);
      }
    }
  }, [midiPerformer]);

  useEffect(() => {
    calibrationProfileRef.current = calibrationProfile;
    analyzerRef.current?.setProfile(calibrationProfile);

    window.localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(calibrationProfile));
  }, [calibrationProfile]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        synthRef.current?.release();
        midiPerformer.release();
      }
    };

    const handleWindowBlur = () => {
      synthRef.current?.release();
      midiPerformer.release();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [midiPerformer]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "[" && event.key !== "]" && event.key !== "ArrowDown" && event.key !== "ArrowUp") {
        return;
      }

      if (
        event.target instanceof HTMLElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)
      ) {
        return;
      }

      event.preventDefault();
      const delta = event.key === "[" || event.key === "ArrowDown" ? -12 : 12;
      const nextTranspose = clamp(
        instrumentStateRef.current.transpose + delta,
        MIN_TRANSPOSE,
        MAX_TRANSPOSE,
      );

      if (nextTranspose === instrumentStateRef.current.transpose) {
        return;
      }

      const slot = selectedSlotRef.current;
      const midiNote = slot === null ? null : DEFAULT_BASE_NOTE + nextTranspose + slot;
      const nextState: InstrumentState = {
        ...instrumentStateRef.current,
        selectedNote: midiNote === null ? null : midiNoteToName(midiNote),
        midiNote,
        transpose: nextTranspose,
      };

      instrumentStateRef.current = nextState;

      startTransition(() => {
        setInstrumentState(nextState);
      });

      const engaged = ribbonHoveringRef.current || ribbonCapturedRef.current;
      const hasBreath = nextState.isBlowing;
      const note = engaged && hasBreath ? nextState.midiNote : null;
      const breathLevel = hasBreath ? nextState.breathLevel : 0;
      const shouldUseAudio = outputModeRef.current === "audio" || outputModeRef.current === "both";
      const shouldUseMidi = outputModeRef.current === "midi" || outputModeRef.current === "both";

      synthRef.current?.update(shouldUseAudio ? note : null, shouldUseAudio ? breathLevel : 0);

      if (shouldUseMidi && note !== null) {
        midiPerformer.play(note, breathLevel);
      } else {
        midiPerformer.release();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [midiPerformer]);

  useEffect(() => {
    return () => {
      const audioContext = audioContextRef.current;
      const analyzer = analyzerRef.current;
      const synth = synthRef.current;
      const stream = streamRef.current;

      midiAccessRef.current = null;
      midiPerformer.allNotesOff();
      midiPerformer.disconnect();
      analyzer?.dispose();
      synth?.dispose();
      stream?.getTracks().forEach((track) => track.stop());

      if (audioContext !== null) {
        void audioContext.close();
      }
    };
  }, [midiPerformer]);

  const startInstrument = async () => {
    if (!browserState.secureContext) {
      updateStatus("Microphone access only works on localhost or HTTPS.", "error");
      return;
    }

    if (!browserState.hasMediaDevices) {
      updateStatus("This browser does not expose microphone capture.", "error");
      return;
    }

    setIsStarting(true);

    try {
      const context =
        audioContextRef.current ??
        new AudioContext({
          latencyHint: "interactive",
        });

      audioContextRef.current = context;
      await context.resume();

      if (synthRef.current === null) {
        synthRef.current = new TrumpetSynth(context);
      }

      if (analyzerRef.current === null) {
        analyzerRef.current = new BreathAnalyzer(
          context,
          calibrationProfileRef.current,
          handleBreathUpdate,
        );
      }

      if (streamRef.current === null) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });

        stream.getAudioTracks().forEach((track) => {
          track.onended = () => {
            streamRef.current = null;
            setCapabilityState((current) => ({ ...current, microphone: "denied" }));
            releasePerformance("The microphone stopped, so the trumpet muted itself.", "warning");
          };
        });

        streamRef.current = stream;
        await analyzerRef.current.attachStream(stream);
      }

      setCapabilityState((current) => ({ ...current, microphone: "granted" }));
      updateStatus("Mic is live. Hover or hold the ribbon, then blow to trigger notes.", "success");
    } catch (error) {
      setCapabilityState((current) => ({ ...current, microphone: "denied" }));
      updateStatus(`Could not start the microphone: ${describeError(error)}`, "error");
    } finally {
      setIsStarting(false);
    }
  };

  const calibrateInstrument = async () => {
    if (analyzerRef.current === null || capabilityState.microphone !== "granted") {
      updateStatus("Start the instrument before running calibration.", "warning");
      return;
    }

    setIsCalibrating(true);
    setCalibrationStage("ambient");
    updateStatus("Calibration step 1 of 2: stay quiet for two seconds.", "neutral");

    try {
      const profile = await analyzerRef.current.runCalibration((stage) => {
        setCalibrationStage(stage);

        if (stage === "ambient") {
          updateStatus("Calibration step 1 of 2: stay quiet for two seconds.", "neutral");
        } else if (stage === "blowing") {
          updateStatus("Calibration step 2 of 2: blow steadily for two seconds.", "neutral");
        }
      });

      setCalibrationProfile(profile);
      updateStatus("Calibration saved. The breath gate now matches your room and airflow.", "success");

      window.setTimeout(() => {
        setCalibrationStage("idle");
      }, 900);
    } catch (error) {
      setCalibrationStage("idle");
      updateStatus(`Calibration failed: ${describeError(error)}`, "error");
    } finally {
      setIsCalibrating(false);
    }
  };

  const connectMidi = async () => {
    if (typeof navigator.requestMIDIAccess !== "function") {
      setCapabilityState((current) => ({ ...current, midi: "unsupported" }));
      updateStatus("This browser does not expose Web MIDI. Audio mode is still available.", "warning");
      return;
    }

    try {
      const access = await navigator.requestMIDIAccess();
      midiAccessRef.current = access;
      access.onstatechange = handleMidiStateChange;

      setCapabilityState((current) => ({ ...current, midi: "granted" }));
      refreshMidiOutputs(access);

      const outputCount = Array.from(access.outputs.values()).filter(
        (output) => output.state === "connected",
      ).length;

      if (outputCount === 0) {
        updateStatus("MIDI access is live. Plug in a device or create a virtual port to use it.", "warning");
      } else {
        updateStatus("MIDI is connected. You can now switch the trumpet to MIDI or Both.", "success");
      }
    } catch (error) {
      setCapabilityState((current) => ({ ...current, midi: "denied" }));
      outputModeRef.current = "audio";
      setOutputMode("audio");
      updateStatus(`Could not connect MIDI: ${describeError(error)}`, "warning");
    }
  };

  const changeOutputMode = (nextMode: OutputMode) => {
    if (nextMode !== "audio" && selectedOutputIdRef.current === "") {
      updateStatus("Connect a MIDI output before switching away from built-in audio.", "warning");
      return;
    }

    outputModeRef.current = nextMode;
    setOutputMode(nextMode);
    syncPerformance();
  };

  const changeTranspose = (delta: number) => {
    const nextTranspose = clamp(
      instrumentStateRef.current.transpose + delta,
      MIN_TRANSPOSE,
      MAX_TRANSPOSE,
    );

    if (nextTranspose === instrumentStateRef.current.transpose) {
      return;
    }

    applySelectedSlot(selectedSlotRef.current, nextTranspose);
    syncPerformance();
  };

  const changeMidiOutput = (outputId: string) => {
    const nextOutput =
      midiAccessRef.current?.outputs.get(outputId) ??
      midiOutputs.find((output) => output.id === outputId) ??
      null;

    selectedOutputIdRef.current = outputId;
    setSelectedOutputId(outputId);
    midiPerformer.setOutput(nextOutput);
    syncPerformance();
  };

  const updateRibbonSelection = (
    event: React.PointerEvent<HTMLDivElement>,
    keepHovering = true,
  ) => {
    const slot = slotIndexFromPointer(event.clientX, event.currentTarget.getBoundingClientRect());

    if (keepHovering) {
      ribbonHoveringRef.current = true;
    }

    setRibbonEngaged(true);
    setHoverSlot(slot);
    applySelectedSlot(slot);
    syncPerformance();
  };

  const activeSlot =
    instrumentState.midiNote === null ? null : instrumentState.midiNote - DEFAULT_BASE_NOTE - instrumentState.transpose;
  const meterWidth = `${Math.round(deferredBreathLevel * 100)}%`;
  const velocity = instrumentState.isBlowing ? breathToMidiVelocity(instrumentState.breathLevel) : 0;
  const midiReady = capabilityState.midi === "granted" && midiOutputs.length > 0;

  return (
    <div className="relative min-h-screen overflow-hidden">
      <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col gap-8 px-5 py-6 sm:px-8 lg:px-10">
        <header className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <section className="rounded-[2rem] border border-white/10 bg-[linear-gradient(135deg,rgba(255,198,120,0.14),rgba(255,255,255,0.02)),var(--surface)] p-6 shadow-[0_24px_80px_var(--shadow)] backdrop-blur-xl sm:p-8">
            <p className="mb-4 text-xs font-semibold uppercase tracking-[0.35em] text-[var(--muted)]">
              MacBook Experiment / Mic + Trackpad + MIDI
            </p>
            <h1 className="max-w-3xl font-[family:var(--font-display)] text-4xl leading-none text-amber-50 sm:text-6xl">
              Turn your laptop into a trumpet.
            </h1>
            <p className="mt-5 max-w-2xl text-base leading-7 text-amber-50/78 sm:text-lg">
              Blow over the built-in mic under the speaker grills, then glide across the ribbon to
              pick notes. The instrument gates the breath signal with calibration and can play its
              own brass synth, external MIDI, or both at once.
            </p>
            <div className="mt-6 flex flex-wrap gap-3 text-sm">
              <span className="rounded-full border border-white/10 bg-white/6 px-3 py-1.5 text-amber-50/80">
                Best on Chrome or Edge for Mac
              </span>
              <span className="rounded-full border border-white/10 bg-white/6 px-3 py-1.5 text-amber-50/80">
                Optimized for localhost demos
              </span>
              <span className="rounded-full border border-white/10 bg-white/6 px-3 py-1.5 text-amber-50/80">
                Web Audio + Web MIDI + AudioWorklet
              </span>
            </div>
          </section>

          <section className="grid gap-4">
            <div className={`rounded-[1.75rem] border p-5 backdrop-blur-xl ${statusToneClasses(statusTone)}`}>
              <p className="text-xs font-semibold uppercase tracking-[0.32em] text-white/65">
                Status
              </p>
              <p className="mt-3 text-sm leading-6 sm:text-base">{statusMessage}</p>
            </div>

            <div className="rounded-[1.75rem] border border-white/10 bg-[var(--surface)] p-5 shadow-[0_20px_65px_var(--shadow)] backdrop-blur-xl">
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={startInstrument}
                  disabled={isStarting || !browserState.secureContext}
                  className="rounded-full border border-amber-300/25 bg-amber-300/18 px-4 py-2.5 text-sm font-semibold text-amber-50 transition hover:bg-amber-300/24 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isStarting ? "Starting..." : capabilityState.microphone === "granted" ? "Resume Audio" : "Start Instrument"}
                </button>
                <button
                  type="button"
                  onClick={calibrateInstrument}
                  disabled={isCalibrating || capabilityState.microphone !== "granted"}
                  className="rounded-full border border-white/12 bg-white/8 px-4 py-2.5 text-sm font-semibold text-amber-50 transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isCalibrating ? "Calibrating..." : "Calibrate"}
                </button>
                <button
                  type="button"
                  onClick={connectMidi}
                  disabled={capabilityState.midi === "unsupported"}
                  className="rounded-full border border-white/12 bg-white/8 px-4 py-2.5 text-sm font-semibold text-amber-50 transition hover:bg-white/12 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {capabilityState.midi === "granted" ? "Refresh MIDI" : "Connect MIDI"}
                </button>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <p className="text-[11px] uppercase tracking-[0.28em] text-white/40">Mic</p>
                  <p className="mt-2 text-sm text-amber-50">{capabilityState.microphone}</p>
                </div>
                <div className="rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <p className="text-[11px] uppercase tracking-[0.28em] text-white/40">MIDI</p>
                  <p className="mt-2 text-sm text-amber-50">{capabilityState.midi}</p>
                </div>
                <div className="rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <p className="text-[11px] uppercase tracking-[0.28em] text-white/40">Browser</p>
                  <p className="mt-2 text-sm text-amber-50">
                    {browserState.isMac ? "macOS" : "non-Mac"} / {browserState.isChromium ? "Chromium" : "non-Chromium"}
                  </p>
                </div>
              </div>
            </div>
          </section>
        </header>

        <main className="grid flex-1 gap-6 lg:grid-cols-[1.3fr_0.7fr]">
          <section className="rounded-[2rem] border border-white/10 bg-[linear-gradient(180deg,rgba(255,208,129,0.12),rgba(255,255,255,0.02)),var(--surface-strong)] p-5 shadow-[0_25px_85px_var(--shadow)] backdrop-blur-xl sm:p-7">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.32em] text-[var(--muted)]">
                  Live Performance
                </p>
                <p className="mt-2 font-[family:var(--font-display)] text-4xl text-amber-50 sm:text-5xl">
                  {instrumentState.selectedNote ?? "Ribbon idle"}
                </p>
                <p className="mt-2 text-sm text-amber-50/65">
                  {instrumentState.isBlowing
                    ? `Breath gate open at velocity ${velocity}.`
                    : "Blow to cross the attack threshold and fire the note."}
                </p>
              </div>

              <div className="w-full max-w-sm rounded-[1.5rem] border border-white/10 bg-black/18 px-4 py-4">
                <div className="flex items-center justify-between text-xs uppercase tracking-[0.28em] text-white/45">
                  <span>Breath</span>
                  <span>{Math.round(deferredBreathLevel * 100)}%</span>
                </div>
                <div className="mt-3 h-4 overflow-hidden rounded-full bg-white/8">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,#f59e0b,#f97316,#fb7185)] transition-[width] duration-100"
                    style={{ width: meterWidth }}
                  />
                </div>
                <div className="mt-3 flex justify-between text-xs text-amber-50/55">
                  <span>Noise {calibrationProfile.noiseFloor.toFixed(3)}</span>
                  <span>Attack {calibrationProfile.attackThreshold.toFixed(3)}</span>
                  <span>Release {calibrationProfile.releaseThreshold.toFixed(3)}</span>
                </div>
              </div>
            </div>

            <div className="mt-6 overflow-x-auto pb-3">
              <div
                className="min-w-[1080px] rounded-[1.75rem] border border-white/10 bg-black/22 p-4"
                onPointerEnter={(event) => {
                  updateRibbonSelection(event);
                }}
                onPointerMove={(event) => {
                  updateRibbonSelection(event, ribbonCapturedRef.current);
                }}
                onPointerLeave={() => {
                  if (ribbonCapturedRef.current) {
                    return;
                  }

                  ribbonHoveringRef.current = false;
                  setRibbonEngaged(false);
                  setHoverSlot(null);
                  applySelectedSlot(null);
                  releasePerformance();
                }}
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  ribbonCapturedRef.current = true;
                  ribbonHoveringRef.current = true;
                  updateRibbonSelection(event);
                }}
                onPointerUp={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }

                  ribbonCapturedRef.current = false;
                  ribbonHoveringRef.current = false;
                  setRibbonEngaged(false);
                  setHoverSlot(null);
                  applySelectedSlot(null);
                  releasePerformance();
                }}
                onPointerCancel={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }

                  ribbonCapturedRef.current = false;
                  ribbonHoveringRef.current = false;
                  setRibbonEngaged(false);
                  setHoverSlot(null);
                  applySelectedSlot(null);
                  releasePerformance();
                }}
              >
                <div
                  className="grid gap-2"
                  style={{
                    gridTemplateColumns: `repeat(${RIBBON_NOTE_COUNT}, minmax(0, 1fr))`,
                  }}
                >
                  {ribbonNotes.map((note, index) => {
                    const label = midiNoteToName(note);
                    const isSharp = label.includes("#");
                    const isActive = activeSlot === index && ribbonEngaged;
                    const isHovered = hoverSlot === index;

                    return (
                      <div
                        key={note}
                        className={[
                          "flex min-h-[128px] flex-col justify-between rounded-[1.1rem] border px-2 py-3 text-center transition",
                          isSharp
                            ? "border-white/6 bg-white/6 text-amber-50/85"
                            : "border-white/10 bg-white/10 text-amber-50",
                          isHovered ? "border-amber-200/30" : "",
                          isActive
                            ? "translate-y-[-4px] border-amber-200/40 bg-[linear-gradient(180deg,rgba(251,191,36,0.34),rgba(249,115,22,0.16))] shadow-[0_12px_32px_rgba(249,115,22,0.24)]"
                            : "",
                        ].join(" ")}
                      >
                        <span className="text-[11px] uppercase tracking-[0.25em] text-white/35">
                          {index + 1}
                        </span>
                        <span className="text-sm font-semibold">{label}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm text-amber-50/62">
                  <span>Hover or press the ribbon to aim the note. Releasing the pointer hard-mutes the horn.</span>
                  <span className="rounded-full border border-white/10 px-3 py-1">
                    Transpose shortcuts: [ and ]
                  </span>
                </div>
              </div>
            </div>
          </section>

          <aside className="grid gap-4">
            <section className="rounded-[1.75rem] border border-white/10 bg-[var(--surface)] p-5 shadow-[0_20px_60px_var(--shadow)] backdrop-blur-xl">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-[0.32em] text-[var(--muted)]">
                  Output Mode
                </p>
                <span className="text-xs text-amber-50/55">
                  {outputMode === "audio" ? "Built-in synth" : outputMode === "midi" ? "External MIDI" : "Layered output"}
                </span>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                {(["audio", "midi", "both"] as OutputMode[]).map((mode) => {
                  const disabled = mode !== "audio" && !midiReady;

                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={disabled}
                      onClick={() => changeOutputMode(mode)}
                      className={[
                        "rounded-2xl border px-3 py-3 text-sm font-semibold uppercase tracking-[0.18em] transition",
                        outputMode === mode
                          ? "border-amber-200/35 bg-amber-300/20 text-amber-50"
                          : "border-white/10 bg-white/6 text-amber-50/78 hover:bg-white/10",
                        disabled ? "cursor-not-allowed opacity-35" : "",
                      ].join(" ")}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>

              <div className="mt-5 flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-[0.32em] text-[var(--muted)]">
                  Transpose
                </p>
                <span className="text-sm text-amber-50">
                  {instrumentState.transpose > 0 ? "+" : ""}
                  {instrumentState.transpose} semitones
                </span>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => changeTranspose(-12)}
                  disabled={instrumentState.transpose <= MIN_TRANSPOSE}
                  className="rounded-2xl border border-white/10 bg-white/6 px-4 py-3 text-sm font-semibold text-amber-50 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  -12
                </button>
                <button
                  type="button"
                  onClick={() => changeTranspose(12)}
                  disabled={instrumentState.transpose >= MAX_TRANSPOSE}
                  className="rounded-2xl border border-white/10 bg-white/6 px-4 py-3 text-sm font-semibold text-amber-50 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-35"
                >
                  +12
                </button>
              </div>
            </section>

            <section className="rounded-[1.75rem] border border-white/10 bg-[var(--surface)] p-5 shadow-[0_20px_60px_var(--shadow)] backdrop-blur-xl">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-[0.32em] text-[var(--muted)]">
                  MIDI Device
                </p>
                <span className="text-xs text-amber-50/55">{midiOutputs.length} outputs</span>
              </div>

              <label className="mt-4 block text-sm text-amber-50/70">
                Selected output
                <select
                  className="mt-2 w-full rounded-2xl border border-white/10 bg-black/24 px-4 py-3 text-amber-50 outline-none"
                  value={selectedOutputId}
                  onChange={(event) => changeMidiOutput(event.target.value)}
                  disabled={!midiReady}
                >
                  {midiOutputs.length === 0 ? (
                    <option value="">No MIDI outputs available</option>
                  ) : null}
                  {midiOutputs.map((output) => (
                    <option key={output.id} value={output.id}>
                      {formatMidiOutputLabel(output)}
                    </option>
                  ))}
                </select>
              </label>

              <p className="mt-3 text-sm leading-6 text-amber-50/62">
                Note-on uses breath-derived velocity. Sustains also send CC2 and CC11 so external
                synths can follow your airflow.
              </p>
            </section>

            <section className="rounded-[1.75rem] border border-white/10 bg-[var(--surface)] p-5 shadow-[0_20px_60px_var(--shadow)] backdrop-blur-xl">
              <p className="text-xs font-semibold uppercase tracking-[0.32em] text-[var(--muted)]">
                Diagnostics
              </p>

              <div className="mt-4 grid gap-3 text-sm text-amber-50/80">
                <div className="flex items-center justify-between rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <span>Raw RMS</span>
                  <span>{rawLevel.toFixed(4)}</span>
                </div>
                <div className="flex items-center justify-between rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <span>Smoothed RMS</span>
                  <span>{smoothedLevel.toFixed(4)}</span>
                </div>
                <div className="flex items-center justify-between rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <span>Gate</span>
                  <span>{instrumentState.isBlowing ? "open" : "closed"}</span>
                </div>
                <div className="flex items-center justify-between rounded-2xl border border-white/8 bg-black/18 px-4 py-3">
                  <span>Calibration</span>
                  <span className="capitalize">{calibrationStage}</span>
                </div>
              </div>
            </section>
          </aside>
        </main>

        <footer className="rounded-[1.5rem] border border-white/8 bg-black/16 px-5 py-4 text-sm leading-6 text-amber-50/60 backdrop-blur-xl">
          {browserState.isMac && browserState.isChromium ? (
            <p>
              This browser is in the recommended lane for the first playable version. If the horn
              feels quiet, recalibrate and aim airflow across the mic under the speaker grills.
            </p>
          ) : (
            <p>
              This demo still runs here, but the best compatibility path is Chrome or Edge on a
              MacBook. Safari and non-Mac devices may miss MIDI or the intended mic geometry.
            </p>
          )}
        </footer>
      </div>
    </div>
  );
}

import type * as alphaTab from '@coderline/alphatab';
import {
  defaultAudioKitPackManager,
  selectBestSample,
  type LoadedPack,
  type LoadedSample,
  type LoadPackSubsetOptions
} from '../../assets/PackManager';
import { normalizeAndSoftLimitPcm } from '../../storage/opusCodec';
import type {
  BackendCapabilities,
  IRenderBackend,
  PerformanceNoteEvent,
  RenderedTrackPcm,
  RenderProgress,
  TonePresetDescriptor,
  TrackPerformancePlan,
  TrackRenderRequest
} from '../../types';
import { AlphaTabFallbackBackend } from '../AlphaTabFallbackBackend';
import {
  getDefaultTonePresetIdForTrack,
  getTonePresetById,
  getTonePresetsForTrack
} from '../TonePresets';
import { buildNamAmpCabinetChain } from './NamAmpChain';
import {
  scheduleAnalogSynth,
  scheduleFormantVocals,
  scheduleHammondOrgan,
  scheduleRhodesElectricPiano
} from './ProceduralEngines';
import { getOrCreateLoopedSample } from './sustainLooper';

/** Minimal pre-roll for NAM WASM's 1024-sample fade-in (21.3 ms @ 48 kHz); 0 for non-NAM tracks. */
const NAM_PRE_ROLL_SEC = 0.028;
const TAIL_SEC = 2.6;

/**
 * Maps any GM percussion MIDI pitch (35-81) to our curated 61-sample VCSL CC0 drum & percussion kit
 * plus natural pitch-shift ratio and stereo drum-kit pan position.
 */
const resolveDrumMapping = (
  gmPitch: number
): { sampleKey: number; pitchRate: number; pan: number; gain: number; isHiHatChoke?: boolean; isOpenHiHat?: boolean } => {
  switch (gmPitch) {
    case 35: // Acoustic Bass Drum
      return { sampleKey: 36, pitchRate: 0.94, pan: 0, gain: 1.05 };
    case 36: // Bass Drum 1
      return { sampleKey: 36, pitchRate: 1.0, pan: 0, gain: 1.1 };
    case 37: // Side Stick
      return { sampleKey: 37, pitchRate: 1.0, pan: -0.08, gain: 0.92 };
    case 38: // Acoustic Snare
      return { sampleKey: 38, pitchRate: 1.0, pan: -0.05, gain: 1.05 };
    case 39: // Hand Clap
      return { sampleKey: 39, pitchRate: 1.0, pan: 0.05, gain: 0.85 };
    case 40: // Electric Snare
      return { sampleKey: 38, pitchRate: 1.06, pan: -0.05, gain: 1.05 };
    case 41: // Low Floor Tom
      return { sampleKey: 43, pitchRate: 0.84, pan: 0.42, gain: 0.98 };
    case 42: // Closed Hi-Hat
      return { sampleKey: 42, pitchRate: 1.0, pan: -0.32, gain: 0.78, isHiHatChoke: true };
    case 43: // High Floor Tom
      return { sampleKey: 43, pitchRate: 1.0, pan: 0.34, gain: 0.96 };
    case 44: // Pedal Hi-Hat
      return { sampleKey: 44, pitchRate: 1.0, pan: -0.32, gain: 0.76, isHiHatChoke: true };
    case 45: // Low Tom
      return { sampleKey: 43, pitchRate: 1.14, pan: 0.16, gain: 0.95 };
    case 46: // Open Hi-Hat
      return { sampleKey: 46, pitchRate: 1.0, pan: -0.32, gain: 0.82, isOpenHiHat: true };
    case 47: // Low-Mid Tom
      return { sampleKey: 48, pitchRate: 0.92, pan: -0.02, gain: 0.94 };
    case 48: // Hi-Mid Tom
      return { sampleKey: 48, pitchRate: 1.04, pan: -0.16, gain: 0.94 };
    case 49: // Crash Cymbal 1
      return { sampleKey: 49, pitchRate: 1.0, pan: -0.46, gain: 0.86 };
    case 50: // High Tom
      return { sampleKey: 48, pitchRate: 1.18, pan: -0.26, gain: 0.94 };
    case 51: // Ride Cymbal 1
      return { sampleKey: 51, pitchRate: 1.0, pan: 0.42, gain: 0.82 };
    case 52: // Chinese / Clash Cymbal
      return { sampleKey: 52, pitchRate: 1.0, pan: 0.52, gain: 0.85 };
    case 53: // Ride Bell
      return { sampleKey: 53, pitchRate: 1.0, pan: 0.42, gain: 0.88 };
    case 54: // Tambourine
      return { sampleKey: 54, pitchRate: 1.0, pan: -0.22, gain: 0.78 };
    case 55: // Splash Cymbal
      return { sampleKey: 55, pitchRate: 1.0, pan: -0.28, gain: 0.82 };
    case 56: // Cowbell
      return { sampleKey: 56, pitchRate: 1.0, pan: 0.24, gain: 0.82 };
    case 57: // Crash Cymbal 2
      return { sampleKey: 57, pitchRate: 1.0, pan: 0.46, gain: 0.86 };
    case 59: // Ride Cymbal 2
      return { sampleKey: 51, pitchRate: 1.07, pan: 0.46, gain: 0.82 };
    case 60: // High Bongo
      return { sampleKey: 60, pitchRate: 1.0, pan: -0.18, gain: 0.88 };
    case 61: // Low Bongo
      return { sampleKey: 60, pitchRate: 0.78, pan: -0.06, gain: 0.9 };
    case 62: // Mute High Conga
      return { sampleKey: 62, pitchRate: 1.0, pan: 0.14, gain: 0.88 };
    case 63: // Open High Conga
      return { sampleKey: 63, pitchRate: 1.0, pan: 0.22, gain: 0.9 };
    case 64: // Low Conga
      return { sampleKey: 63, pitchRate: 0.76, pan: 0.3, gain: 0.92 };
    case 65: // High Timbale
      return { sampleKey: 60, pitchRate: 1.15, pan: -0.2, gain: 0.85 };
    case 66: // Low Timbale
      return { sampleKey: 63, pitchRate: 0.9, pan: -0.1, gain: 0.85 };
    case 67: // High Agogo
      return { sampleKey: 56, pitchRate: 1.32, pan: 0.28, gain: 0.76 };
    case 68: // Low Agogo
      return { sampleKey: 56, pitchRate: 1.05, pan: 0.22, gain: 0.76 };
    case 69: // Cabasa
      return { sampleKey: 69, pitchRate: 1.0, pan: -0.26, gain: 0.78 };
    case 70: // Maracas / Shaker
      return { sampleKey: 70, pitchRate: 1.0, pan: 0.26, gain: 0.78 };
    case 75: // Claves
      return { sampleKey: 76, pitchRate: 1.24, pan: -0.15, gain: 0.8 };
    case 76: // High Woodblock
      return { sampleKey: 76, pitchRate: 1.0, pan: -0.12, gain: 0.84 };
    case 77: // Low Woodblock
      return { sampleKey: 76, pitchRate: 0.78, pan: -0.04, gain: 0.84 };
    case 80: // Mute Triangle
      return { sampleKey: 80, pitchRate: 1.0, pan: 0.34, gain: 0.76 };
    case 81: // Open Triangle
      return { sampleKey: 81, pitchRate: 1.0, pan: 0.34, gain: 0.8 };
    default:
      if (gmPitch < 41) return { sampleKey: 36, pitchRate: 1.0, pan: 0, gain: 0.9 };
      if (gmPitch < 51) return { sampleKey: 48, pitchRate: 1.0, pan: 0, gain: 0.85 };
      if (gmPitch >= 60 && gmPitch <= 64) return { sampleKey: 63, pitchRate: 1.0, pan: 0.2, gain: 0.85 };
      return { sampleKey: 51, pitchRate: 1.0, pan: 0.3, gain: 0.75 };
  }
};

const copyBufferForContext = (ctx: BaseAudioContext, src: AudioBuffer): AudioBuffer => {
  if (src.sampleRate === ctx.sampleRate) return src;
  return src;
};

/**
 * Computes the exact minimal subset of sample layers & pitches needed for a fretted track
 * by checking which layers exist in the pack manifest before fetching or decoding anything.
 */
const buildFrettedSubsetOptions = async (
  packId: string,
  events: PerformanceNoteEvent[]
): Promise<LoadPackSubsetOptions> => {
  const manifest = await defaultAudioKitPackManager.loadManifest();
  const packMeta = manifest.packs[packId];
  if (!packMeta) return {};

  const availableLayers = new Set(packMeta.samples.map(s => s.layer));
  const hasPalmMute = availableLayers.has('palmMute');
  const hasLegato = availableLayers.has('legato');
  const hasDead = availableLayers.has('dead');

  const normalMidis = new Set<number>();
  const pmMidis = new Set<number>();
  const legatoMidis = new Set<number>();
  let needsDead = false;

  for (const ev of events) {
    if (ev.articulation === 'dead') {
      if (hasDead) needsDead = true;
      else normalMidis.add(ev.midiPitch);
    } else if (ev.articulation === 'palmMute' && hasPalmMute) {
      pmMidis.add(ev.midiPitch);
    } else if (
      (ev.articulation === 'hammerOn' || ev.articulation === 'pullOff' || ev.articulation === 'tap') &&
      hasLegato
    ) {
      legatoMidis.add(ev.midiPitch);
    } else if (ev.articulation === 'harmonicNatural') {
      normalMidis.add(Math.min(96, ev.midiPitch + 12));
    } else if (ev.articulation === 'harmonicPinch' || ev.articulation === 'harmonicArtificial') {
      normalMidis.add(Math.min(98, ev.midiPitch + 19));
    } else {
      normalMidis.add(ev.midiPitch);
    }
  }

  const layers: string[] = [];
  const targetMidisByLayer: Record<string, Iterable<number>> = {};
  if (normalMidis.size > 0) {
    layers.push('normal');
    targetMidisByLayer.normal = normalMidis;
  }
  if (pmMidis.size > 0) {
    layers.push('palmMute');
    targetMidisByLayer.palmMute = pmMidis;
  }
  if (legatoMidis.size > 0) {
    layers.push('legato');
    targetMidisByLayer.legato = legatoMidis;
  }
  if (needsDead) {
    // Load all dead-note round-robins (no pitch filter needed)
    layers.push('dead');
  }

  return { layers, targetMidisByLayer };
};

const buildSingleLayerSubsetOptions = (
  layer: string,
  events: PerformanceNoteEvent[]
): LoadPackSubsetOptions => {
  const midis = new Set<number>();
  for (const ev of events) midis.add(ev.midiPitch);
  return {
    layers: [layer],
    targetMidisByLayer: { [layer]: midis }
  };
};

const buildDrumSubsetOptions = (events: PerformanceNoteEvent[]): LoadPackSubsetOptions => {
  const keys = new Set<number>();
  for (const ev of events) {
    const gmPitch = ev.percussionPitch ?? ev.midiPitch;
    keys.add(resolveDrumMapping(gmPitch).sampleKey);
  }
  return {
    layers: ['drum'],
    targetMidisByLayer: { drum: keys }
  };
};

const buildBrassSectionSubsetOptions = (events: PerformanceNoteEvent[]): LoadPackSubsetOptions => {
  const byLayer: Record<string, Set<number>> = {
    trumpet: new Set(),
    horn: new Set(),
    trombone: new Set(),
    tuba: new Set()
  };
  for (const ev of events) {
    if (ev.midiPitch >= 64) {
      byLayer.trumpet.add(ev.midiPitch);
      byLayer.horn.add(ev.midiPitch);
    } else if (ev.midiPitch >= 50) {
      byLayer.horn.add(ev.midiPitch);
      byLayer.trombone.add(ev.midiPitch);
    } else {
      byLayer.trombone.add(ev.midiPitch);
      byLayer.tuba.add(ev.midiPitch);
    }
  }
  const layers: string[] = [];
  const targetMidisByLayer: Record<string, Iterable<number>> = {};
  for (const [layer, set] of Object.entries(byLayer)) {
    if (set.size > 0) {
      layers.push(layer);
      targetMidisByLayer[layer] = set;
    }
  }
  return { layers, targetMidisByLayer };
};

/**
 * Schedules tab-aware fretted guitar or bass multi-samples using shared articulation filter buses
 * (avoiding thousands of per-note BiquadFilterNode allocations on dense songs).
 */
const scheduleFrettedMultiSamples = (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  pack: LoadedPack,
  destination: AudioNode,
  options: {
    isBass: boolean;
    isElectric: boolean;
    timeOffsetSec: number;
  }
): void => {
  const normalSamples = pack.byLayer.get('normal') ?? pack.samples;
  const palmMuteSamples = pack.byLayer.get('palmMute') ?? [];
  const legatoSamples = pack.byLayer.get('legato') ?? [];
  const deadSamples = pack.byLayer.get('dead') ?? [];

  // Shared articulation buses (created lazily once per track instead of once per note!)
  let upstrokeBus: AudioNode | null = null;
  let palmMuteFallbackBus: AudioNode | null = null;
  let deadMuteBus: AudioNode | null = null;

  const getUpstrokeBus = (): AudioNode => {
    if (!upstrokeBus) {
      const f = ctx.createBiquadFilter();
      f.type = 'highshelf';
      f.frequency.value = 2600;
      f.gain.value = 1.4;
      f.connect(destination);
      upstrokeBus = f;
    }
    return upstrokeBus;
  };

  const getPalmMuteFallbackBus = (): AudioNode => {
    if (!palmMuteFallbackBus) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = options.isBass ? 420 : 1250;
      f.Q.value = 1.2;
      f.connect(destination);
      palmMuteFallbackBus = f;
    }
    return palmMuteFallbackBus;
  };

  const getDeadMuteBus = (): AudioNode => {
    if (!deadMuteBus) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = options.isBass ? 360 : 880;
      f.Q.value = 0.9;
      f.connect(destination);
      deadMuteBus = f;
    }
    return deadMuteBus;
  };

  const activeByString = new Map<number, { gainNode: GainNode; source: AudioBufferSourceNode; endTime: number }>();
  const rrCounters = new Map<string, number>();

  const nextRr = (key: string): number => {
    const val = rrCounters.get(key) ?? 0;
    rrCounters.set(key, val + 1);
    return val;
  };

  for (const ev of events) {
    const t0 = Math.max(0, options.timeOffsetSec + ev.startSec);
    const dur = Math.max(0.035, ev.durationSec);

    // 1. Voice-steal any currently ringing note on the SAME string
    if (ev.voiceStealGroup !== null) {
      const prev = activeByString.get(ev.voiceStealGroup);
      if (prev && prev.endTime > t0) {
        try {
          prev.gainNode.gain.cancelScheduledValues(t0);
          prev.gainNode.gain.setValueAtTime(0.001, t0 + 0.009);
          prev.source.stop(t0 + 0.015);
        } catch {
          // ignore if already stopped
        }
      }
    }

    // 2. Choose articulation layer & sample
    let pool: LoadedSample[] = normalSamples;
    let targetMidi = ev.midiPitch;
    let gainScale = 1.0;
    let releaseSec = options.isBass ? 0.14 : 0.12;
    let syntheticDeadMute = false;

    if (ev.articulation === 'dead') {
      if (deadSamples.length > 0) {
        pool = deadSamples;
        targetMidi = deadSamples[0].entry.midi;
        gainScale = 0.65;
        releaseSec = 0.04;
      } else {
        syntheticDeadMute = true;
        gainScale = 0.52;
        releaseSec = 0.035;
      }
    } else if (ev.articulation === 'palmMute' && palmMuteSamples.length > 0) {
      pool = palmMuteSamples;
      gainScale = 1.05;
      releaseSec = 0.06;
    } else if (
      (ev.articulation === 'hammerOn' || ev.articulation === 'pullOff' || ev.articulation === 'tap') &&
      legatoSamples.length > 0
    ) {
      pool = legatoSamples;
      gainScale = 0.88;
      releaseSec = 0.12;
    } else if (ev.articulation === 'harmonicNatural') {
      targetMidi = Math.min(96, ev.midiPitch + 12);
      gainScale = 0.82;
      releaseSec = 0.35;
    } else if (ev.articulation === 'harmonicPinch' || ev.articulation === 'harmonicArtificial') {
      targetMidi = Math.min(98, ev.midiPitch + 19);
      gainScale = 0.9;
      releaseSec = 0.25;
    }

    const rrKey = `${ev.articulation}:${targetMidi}`;
    const selection = selectBestSample(pool, targetMidi, ev.velocity, nextRr(rrKey));
    if (!selection) continue;

    const baseRate = selection.playbackRate;
    const attackSec =
      ev.articulation === 'hammerOn' || ev.articulation === 'pullOff' || ev.articulation === 'legatoSlide'
        ? 0.012
        : 0.002;
    const effectiveDur = syntheticDeadMute ? Math.min(dur, 0.05) : dur;
    const tReleaseStart = t0 + effectiveDur;

    // Seamlessly loop steady string harmonics when a tied/sustained note outlasts the raw clip
    const rawUnfadedDur = Math.max(0.08, (selection.sample.buffer.duration - 0.14) / baseRate);
    const needsSustainLoop =
      !syntheticDeadMute &&
      ev.articulation !== 'dead' &&
      ev.articulation !== 'palmMute' &&
      effectiveDur + releaseSec > rawUnfadedDur;
    const looped = needsSustainLoop ? getOrCreateLoopedSample(selection.sample.buffer) : null;
    const isLooping = Boolean(looped?.loopable);

    const src = ctx.createBufferSource();
    src.buffer = copyBufferForContext(ctx, isLooping && looped ? looped.buffer : selection.sample.buffer);
    if (isLooping && looped) {
      src.loop = true;
      src.loopStart = looped.loopStartSec;
      src.loopEnd = looped.loopEndSec;
    }
    src.playbackRate.setValueAtTime(baseRate, t0);

    // 3. Pitch bends, slides & whammy bar curves
    if (ev.bendCurve && ev.bendCurve.length > 0) {
      const firstPt = ev.bendCurve[0];
      if (firstPt.position <= 0.02 && firstPt.semitones !== 0) {
        src.playbackRate.setValueAtTime(baseRate * Math.pow(2, firstPt.semitones / 12), t0);
      }
      for (const pt of ev.bendCurve) {
        const ptTime = t0 + Math.max(0.003, pt.position * dur);
        src.playbackRate.linearRampToValueAtTime(baseRate * Math.pow(2, pt.semitones / 12), ptTime);
      }
    }

    // 4. Vibrato LFO (supports delayed vibrato onset when vibrato starts on a tied beat)
    let vibOsc: OscillatorNode | null = null;
    if (ev.vibrato !== 'none' && dur > 0.14 && !syntheticDeadMute) {
      vibOsc = ctx.createOscillator();
      vibOsc.frequency.value = ev.vibrato === 'wide' ? 5.8 : 5.2;
      const vibGain = ctx.createGain();
      const depthCents = ev.vibrato === 'wide' ? 44 : 18;
      const vibOnset = Math.min(t0 + dur, t0 + Math.max(0, ev.vibratoStartOffsetSec ?? 0));
      const vibHold = Math.min(t0 + dur, vibOnset + 0.08);
      const vibFull = Math.min(t0 + dur, vibOnset + Math.min(0.24, Math.max(0.09, (t0 + dur - vibOnset) * 0.55)));
      vibGain.gain.setValueAtTime(0, t0);
      vibGain.gain.setValueAtTime(0, vibHold);
      vibGain.gain.linearRampToValueAtTime(depthCents, vibFull);
      vibOsc.connect(vibGain);
      vibGain.connect(src.detune);
    }

    // 5. Gain envelope
    const noteGain = ctx.createGain();
    const peakGain = Math.max(0.05, Math.min(1.15, ev.velocity * gainScale * (options.isBass ? 0.85 : 0.72)));
    const tStop = isLooping
      ? tReleaseStart + releaseSec
      : Math.min(tReleaseStart + releaseSec, t0 + selection.sample.buffer.duration / baseRate + 0.05);

    noteGain.gain.setValueAtTime(0.0001, t0);
    noteGain.gain.linearRampToValueAtTime(peakGain, t0 + attackSec);
    if (isLooping && looped) {
      // Natural acoustic string decay across multi-bar tied notes
      const tauSec = options.isBass
        ? (options.isElectric ? 7.5 : 4.0)
        : (options.isElectric ? 6.0 : 3.6);
      const floorRatio = options.isElectric ? (options.isBass ? 0.22 : 0.16) : 0.08;
      const tSustainAnchor = Math.min(
        tReleaseStart,
        Math.max(t0 + attackSec + 0.005, t0 + looped.sustainStartSec / baseRate)
      );
      noteGain.gain.setValueAtTime(peakGain, tSustainAnchor);
      if (tReleaseStart > tSustainAnchor + 0.01) {
        const elapsed = tReleaseStart - tSustainAnchor;
        const endSustainGain = Math.max(
          0.001,
          peakGain * Math.max(floorRatio, Math.exp(-elapsed / tauSec))
        );
        noteGain.gain.exponentialRampToValueAtTime(endSustainGain, tReleaseStart);
      }
    } else if (ev.articulation === 'palmMute' || syntheticDeadMute) {
      noteGain.gain.exponentialRampToValueAtTime(
        Math.max(0.001, peakGain * (syntheticDeadMute ? 0.06 : 0.25)),
        Math.max(t0 + attackSec + 0.015, tReleaseStart)
      );
    } else {
      noteGain.gain.setValueAtTime(peakGain, Math.max(t0 + attackSec + 0.005, tReleaseStart));
    }
    noteGain.gain.exponentialRampToValueAtTime(0.0001, Math.max(tReleaseStart + 0.015, tStop));

    // 6. Route to shared articulation bus (only harmonics need a pitch-specific peaking filter)
    let noteDest: AudioNode = destination;
    if (syntheticDeadMute) {
      noteDest = getDeadMuteBus();
    } else if (ev.articulation === 'palmMute' && palmMuteSamples.length === 0) {
      noteDest = getPalmMuteFallbackBus();
    } else if (
      ev.articulation === 'harmonicNatural' ||
      ev.articulation === 'harmonicPinch' ||
      ev.articulation === 'harmonicArtificial'
    ) {
      const harmFilter = ctx.createBiquadFilter();
      harmFilter.type = 'peaking';
      harmFilter.frequency.value = 440 * Math.pow(2, (targetMidi - 69) / 12);
      harmFilter.Q.value = 4.0;
      harmFilter.gain.value = 6.5;
      harmFilter.connect(destination);
      noteDest = harmFilter;
    } else if (ev.pickDirection === 'up' && !options.isBass) {
      noteDest = getUpstrokeBus();
    }

    src.connect(noteGain);
    noteGain.connect(noteDest);

    src.start(t0);
    src.stop(tStop + 0.02);
    if (vibOsc) {
      vibOsc.start(t0);
      vibOsc.stop(tStop + 0.02);
    }

    if (ev.voiceStealGroup !== null) {
      activeByString.set(ev.voiceStealGroup, {
        gainNode: noteGain,
        source: src,
        endTime: tStop
      });
    }
  }
};

/**
 * Schedules full stereo 61-sample CC0 Drum & Latin/Aux Percussion Kit using cached StereoPannerNodes
 * (~15 panners instead of thousands on dense rock drum tracks).
 */
const scheduleAcousticDrums = async (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  pack: LoadedPack,
  presetId: string,
  destination: AudioNode,
  timeOffsetSec: number
): Promise<void> => {
  const drumBus = ctx.createGain();
  drumBus.gain.value = 0.88;

  const lowPunch = ctx.createBiquadFilter();
  lowPunch.type = 'peaking';
  lowPunch.frequency.value = presetId.includes('metal') ? 68 : 78;
  lowPunch.Q.value = 1.1;
  lowPunch.gain.value = presetId.includes('jazz') ? 1.0 : 3.2;

  const snapHigh = ctx.createBiquadFilter();
  snapHigh.type = 'highshelf';
  snapHigh.frequency.value = 5200;
  snapHigh.gain.value = presetId.includes('metal') ? 3.5 : presetId.includes('jazz') ? 0.5 : 2.0;

  const busComp = ctx.createDynamicsCompressor();
  busComp.threshold.value = presetId.includes('jazz') ? -10 : -15;
  busComp.knee.value = 6;
  busComp.ratio.value = presetId.includes('metal') ? 4.5 : presetId.includes('jazz') ? 2.0 : 3.4;
  busComp.attack.value = 0.008;
  busComp.release.value = 0.09;

  drumBus.connect(lowPunch);
  lowPunch.connect(snapHigh);
  snapHigh.connect(busComp);
  busComp.connect(destination);

  try {
    const plateIr = await defaultAudioKitPackManager.loadIrBuffer('plate.wav');
    const conv = ctx.createConvolver();
    conv.buffer = plateIr;
    const roomGain = ctx.createGain();
    roomGain.gain.value = presetId.includes('metal') ? 0.07 : presetId.includes('jazz') ? 0.16 : 0.11;
    busComp.connect(conv);
    conv.connect(roomGain);
    roomGain.connect(destination);
  } catch {
    // Optional drum room
  }

  const drumSamples = pack.byLayer.get('drum') ?? pack.samples;
  const byKey = new Map<number, LoadedSample[]>();
  for (const s of drumSamples) {
    const list = byKey.get(s.entry.midi);
    if (list) list.push(s);
    else byKey.set(s.entry.midi, [s]);
  }

  // Reuse 1 StereoPannerNode per distinct kit pan position
  const pannerByKey = new Map<number, StereoPannerNode>();
  const getPanner = (pan: number): StereoPannerNode => {
    const k = Math.round(pan * 100);
    let p = pannerByKey.get(k);
    if (!p) {
      p = ctx.createStereoPanner();
      p.pan.value = pan;
      p.connect(drumBus);
      pannerByKey.set(k, p);
    }
    return p;
  };

  const rrCounters = new Map<number, number>();
  const activeOpenHiHats: Array<{ gainNode: GainNode; source: AudioBufferSourceNode; endTime: number }> = [];

  for (const ev of events) {
    const gmPitch = ev.percussionPitch ?? ev.midiPitch;
    const mapping = resolveDrumMapping(gmPitch);
    const t0 = Math.max(0, timeOffsetSec + ev.startSec);

    if (mapping.isHiHatChoke) {
      for (let i = activeOpenHiHats.length - 1; i >= 0; i--) {
        const open = activeOpenHiHats[i];
        if (open.endTime > t0) {
          try {
            open.gainNode.gain.cancelScheduledValues(t0);
            open.gainNode.gain.setValueAtTime(0.001, t0 + 0.025);
            open.source.stop(t0 + 0.032);
          } catch {
            // ignore
          }
        }
        activeOpenHiHats.splice(i, 1);
      }
    }

    const pool = byKey.get(mapping.sampleKey) ?? drumSamples;
    const rr = rrCounters.get(mapping.sampleKey) ?? 0;
    rrCounters.set(mapping.sampleKey, rr + 1);
    const sel = selectBestSample(pool, mapping.sampleKey, ev.velocity, rr);
    if (!sel) continue;

    const src = ctx.createBufferSource();
    src.buffer = copyBufferForContext(ctx, sel.sample.buffer);
    const microDetune = ((rr % 3) - 1) * 8;
    src.playbackRate.setValueAtTime(mapping.pitchRate, t0);
    src.detune.setValueAtTime(microDetune, t0);

    const hitGain = ctx.createGain();
    hitGain.gain.setValueAtTime(Math.max(0.08, ev.velocity * mapping.gain), t0);

    src.connect(hitGain);
    hitGain.connect(getPanner(mapping.pan));

    const endTime = t0 + sel.sample.buffer.duration / mapping.pitchRate;
    src.start(t0);
    src.stop(endTime + 0.02);

    if (mapping.isOpenHiHat) {
      activeOpenHiHats.push({ gainNode: hitGain, source: src, endTime });
    }
  }
};

type MelodicInstrumentMode = 'piano' | 'strings' | 'winds' | 'brass' | 'mallet';

/**
 * Schedules Piano, Strings, Woodwinds, Brass, or Mallets/Harp CC0 multi-samples
 * with idiomatic envelopes, optional presence shaping, and studio room IR.
 */
const scheduleMelodicSampledInstrument = async (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  samples: LoadedSample[],
  options: {
    mode: MelodicInstrumentMode;
    reverbWet?: number;
    attackSec?: number;
    releaseSec?: number;
    minSustainSec?: number;
    presenceBoostDb?: number;
    presenceFreqHz?: number;
    timeOffsetSec: number;
  },
  destination: AudioNode
): Promise<void> => {
  const bus = ctx.createGain();
  bus.gain.value = options.mode === 'piano' ? 0.78 : options.mode === 'brass' ? 0.76 : 0.74;

  let busTail: AudioNode = bus;
  if (options.presenceBoostDb && options.presenceFreqHz) {
    const eq = ctx.createBiquadFilter();
    eq.type = 'peaking';
    eq.frequency.value = options.presenceFreqHz;
    eq.Q.value = 1.1;
    eq.gain.value = options.presenceBoostDb;
    busTail.connect(eq);
    busTail = eq;
  }
  busTail.connect(destination);

  const wetAmount =
    options.reverbWet ??
    (options.mode === 'strings'
      ? 0.25
      : options.mode === 'brass'
        ? 0.19
        : options.mode === 'mallet'
          ? 0.17
          : options.mode === 'winds'
            ? 0.16
            : 0.12);
  if (wetAmount > 0.005) {
    try {
      const plateIr = await defaultAudioKitPackManager.loadIrBuffer('plate.wav');
      const conv = ctx.createConvolver();
      conv.buffer = plateIr;
      const wet = ctx.createGain();
      wet.gain.value = wetAmount;
      busTail.connect(conv);
      conv.connect(wet);
      wet.connect(destination);
    } catch {
      // Optional reverb
    }
  }

  let rr = 0;
  for (const ev of events) {
    const t0 = Math.max(0, options.timeOffsetSec + ev.startSec);
    const minDur = options.minSustainSec ?? (options.mode === 'mallet' ? 0.16 : 0.05);
    const dur = Math.max(minDur, ev.durationSec);
    const sel = selectBestSample(samples, ev.midiPitch, ev.velocity, rr++);
    if (!sel) continue;

    const attack =
      options.attackSec ??
      (options.mode === 'strings'
        ? Math.min(0.11, dur * 0.35)
        : options.mode === 'brass'
          ? 0.022
          : options.mode === 'winds'
            ? 0.024
            : 0.003);
    const release =
      options.releaseSec ??
      (options.mode === 'mallet'
        ? 0.48
        : options.mode === 'piano'
          ? 0.35
          : options.mode === 'strings'
            ? 0.28
            : options.mode === 'brass'
              ? 0.15
              : 0.12);
    const rawUnfadedDur = Math.max(0.08, (sel.sample.buffer.duration - 0.14) / sel.playbackRate);
    const needsSustainLoop = dur + release > rawUnfadedDur;
    const looped = needsSustainLoop ? getOrCreateLoopedSample(sel.sample.buffer) : null;
    const isLooping = Boolean(looped?.loopable);
    const naturalEnd = t0 + sel.sample.buffer.duration / sel.playbackRate;
    const tEnd = isLooping ? t0 + dur + release : Math.min(t0 + dur + release, naturalEnd);

    const src = ctx.createBufferSource();
    src.buffer = copyBufferForContext(ctx, isLooping && looped ? looped.buffer : sel.sample.buffer);
    if (isLooping && looped) {
      src.loop = true;
      src.loopStart = looped.loopStartSec;
      src.loopEnd = looped.loopEndSec;
    }
    src.playbackRate.setValueAtTime(sel.playbackRate, t0);

    if (ev.bendCurve && ev.bendCurve.length > 0) {
      for (const pt of ev.bendCurve) {
        src.playbackRate.linearRampToValueAtTime(
          sel.playbackRate * Math.pow(2, pt.semitones / 12),
          t0 + Math.max(0.005, pt.position * dur)
        );
      }
    }

    let vibOsc: OscillatorNode | null = null;
    if (ev.vibrato !== 'none' && dur > 0.16 && (options.mode === 'winds' || options.mode === 'brass' || options.mode === 'strings')) {
      vibOsc = ctx.createOscillator();
      vibOsc.frequency.value = ev.vibrato === 'wide' ? 5.6 : 5.0;
      const vibGain = ctx.createGain();
      const vibOnset = Math.min(t0 + dur, t0 + Math.max(0, ev.vibratoStartOffsetSec ?? 0));
      const vibFull = Math.min(t0 + dur, vibOnset + Math.min(0.24, Math.max(0.08, (t0 + dur - vibOnset) * 0.5)));
      vibGain.gain.setValueAtTime(0, t0);
      if (vibOnset > t0) {
        vibGain.gain.setValueAtTime(0, vibOnset);
      }
      vibGain.gain.linearRampToValueAtTime(ev.vibrato === 'wide' ? 30 : 14, vibFull);
      vibOsc.connect(vibGain);
      vibGain.connect(src.detune);
    }

    const env = ctx.createGain();
    const gain = Math.max(0.05, ev.velocity * 0.68);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + attack);
    if (isLooping && looped && (options.mode === 'piano' || options.mode === 'mallet')) {
      const tauSec = options.mode === 'piano' ? 4.8 : 3.5;
      const tSustainAnchor = Math.min(
        t0 + dur,
        Math.max(t0 + attack + 0.005, t0 + looped.sustainStartSec / sel.playbackRate)
      );
      env.gain.setValueAtTime(gain, tSustainAnchor);
      if (t0 + dur > tSustainAnchor + 0.01) {
        const elapsed = t0 + dur - tSustainAnchor;
        const decayed = Math.max(0.001, gain * Math.max(0.09, Math.exp(-elapsed / tauSec)));
        env.gain.exponentialRampToValueAtTime(decayed, t0 + dur);
      }
    } else {
      env.gain.setValueAtTime(gain, Math.max(t0 + attack + 0.005, t0 + dur));
    }
    env.gain.exponentialRampToValueAtTime(0.0001, Math.max(t0 + dur + 0.02, tEnd));

    src.connect(env);
    env.connect(bus);

    src.start(t0);
    src.stop(tEnd + 0.02);
    if (vibOsc) {
      vibOsc.start(t0);
      vibOsc.stop(tEnd + 0.02);
    }
  }
};

/**
 * Schedules a realistic Stereo Brass Section using cached stereo panners per voice slot.
 */
const scheduleBrassSection = async (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  pack: LoadedPack,
  timeOffsetSec: number,
  destination: AudioNode
): Promise<void> => {
  const trumpet = pack.byLayer.get('trumpet') ?? [];
  const horn = pack.byLayer.get('horn') ?? [];
  const trombone = pack.byLayer.get('trombone') ?? [];
  const tuba = pack.byLayer.get('tuba') ?? [];

  const bus = ctx.createGain();
  bus.gain.value = 0.76;
  bus.connect(destination);

  try {
    const plateIr = await defaultAudioKitPackManager.loadIrBuffer('plate.wav');
    const conv = ctx.createConvolver();
    conv.buffer = plateIr;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    bus.connect(conv);
    conv.connect(wet);
    wet.connect(destination);
  } catch {
    // Optional reverb
  }

  const pannerByKey = new Map<number, StereoPannerNode>();
  const getPanner = (pan: number): StereoPannerNode => {
    const k = Math.round(pan * 100);
    let p = pannerByKey.get(k);
    if (!p) {
      p = ctx.createStereoPanner();
      p.pan.value = pan;
      p.connect(bus);
      pannerByKey.set(k, p);
    }
    return p;
  };

  let rr = 0;
  for (const ev of events) {
    const t0 = Math.max(0, timeOffsetSec + ev.startSec);
    const dur = Math.max(0.06, ev.durationSec);

    const voices: Array<{ pool: LoadedSample[]; pan: number; gain: number }> = [];
    if (ev.midiPitch >= 64) {
      if (trumpet.length > 0) voices.push({ pool: trumpet, pan: -0.24, gain: 0.62 });
      if (horn.length > 0) voices.push({ pool: horn, pan: 0.22, gain: 0.48 });
    } else if (ev.midiPitch >= 50) {
      if (horn.length > 0) voices.push({ pool: horn, pan: -0.22, gain: 0.56 });
      if (trombone.length > 0) voices.push({ pool: trombone, pan: 0.24, gain: 0.54 });
    } else {
      if (trombone.length > 0) voices.push({ pool: trombone, pan: -0.18, gain: 0.55 });
      if (tuba.length > 0) voices.push({ pool: tuba, pan: 0.14, gain: 0.62 });
    }
    if (voices.length === 0) voices.push({ pool: pack.samples, pan: 0, gain: 0.7 });

    for (const v of voices) {
      const sel = selectBestSample(v.pool, ev.midiPitch, ev.velocity, rr++);
      if (!sel) continue;

      const rawUnfadedDur = Math.max(0.08, (sel.sample.buffer.duration - 0.14) / sel.playbackRate);
      const needsSustainLoop = dur + 0.18 > rawUnfadedDur;
      const looped = needsSustainLoop ? getOrCreateLoopedSample(sel.sample.buffer) : null;
      const isLooping = Boolean(looped?.loopable);

      const src = ctx.createBufferSource();
      src.buffer = copyBufferForContext(ctx, isLooping && looped ? looped.buffer : sel.sample.buffer);
      if (isLooping && looped) {
        src.loop = true;
        src.loopStart = looped.loopStartSec;
        src.loopEnd = looped.loopEndSec;
      }
      src.playbackRate.setValueAtTime(sel.playbackRate, t0);

      if (ev.bendCurve && ev.bendCurve.length > 0) {
        for (const pt of ev.bendCurve) {
          src.playbackRate.linearRampToValueAtTime(
            sel.playbackRate * Math.pow(2, pt.semitones / 12),
            t0 + Math.max(0.005, pt.position * dur)
          );
        }
      }

      const tEnd = isLooping
        ? t0 + dur + 0.18
        : Math.min(t0 + dur + 0.18, t0 + sel.sample.buffer.duration / sel.playbackRate);
      const env = ctx.createGain();
      const peak = Math.max(0.04, ev.velocity * v.gain * 0.78);
      env.gain.setValueAtTime(0.0001, t0);
      env.gain.linearRampToValueAtTime(peak, t0 + 0.025);
      env.gain.setValueAtTime(peak, Math.max(t0 + 0.03, t0 + dur));
      env.gain.exponentialRampToValueAtTime(0.0001, Math.max(t0 + dur + 0.02, tEnd));

      src.connect(env);
      env.connect(getPanner(v.pan));

      src.start(t0);
      src.stop(tEnd + 0.02);
    }
  }
};

/**
 * Option A Plug-and-Play Browser Studio Backend.
 *
 * Optimizations:
 *  - Active-window rendering: skips silent intros/outros and empty tracks completely
 *  - On-demand minimal sample subset loading: fetches/decodes only layers & pitches used by the track
 *  - NAM A2 slimmable tier (`slimSize: 0.25`, ~5.5x faster) + cached IR gain normalization
 *  - Shared Web Audio filter & stereo panner buses
 */
export class WebAudioStudioBackend implements IRenderBackend {
  readonly id = 'web-studio' as const;
  readonly name = 'Tab Engine Web Studio (NAM WASM)';
  readonly kind = 'web' as const;

  private readonly gmFallback = new AlphaTabFallbackBackend();

  async isAvailable(): Promise<boolean> {
    return typeof window !== 'undefined' && typeof OfflineAudioContext !== 'undefined';
  }

  getCapabilities(): BackendCapabilities {
    return {
      supportsCustomVstPlugins: false,
      supportsNamAmpModels: true,
      supportsCancellation: true,
      supportsProgress: true,
      supportedCategories: [
        'Acoustic guitar',
        'Electric guitar',
        'Bass',
        'Piano',
        'Strings',
        'Percussion',
        'Woodwind',
        'Vocals',
        'Others'
      ]
    };
  }

  async listTonePresets(track: alphaTab.model.Track): Promise<TonePresetDescriptor[]> {
    return getTonePresetsForTrack(track).filter(p => p.backendId === this.id);
  }

  async renderTrack(
    request: TrackRenderRequest,
    onProgress: (progress: RenderProgress) => void,
    signal: AbortSignal
  ): Promise<RenderedTrackPcm> {
    const { plan, sampleRate } = request;
    const presetId = request.tonePresetId || 'egtr-clean-deluxe';
    const preset = getTonePresetById(presetId);

    if (!preset || preset.backendId === 'alphatab-fallback') {
      return this.gmFallback.renderTrack(request, onProgress, signal);
    }

    if (signal.aborted) {
      throw new DOMException('Render cancelled.', 'AbortError');
    }

    const channels = this.getTargetChannelsForPreset(plan, preset);
    const fullDurationSec = Math.max(0.5, plan.durationSec + TAIL_SEC);
    const fullFrames = Math.ceil(fullDurationSec * sampleRate);

    // Fast path for completely empty tracks (0 ms!)
    if (plan.events.length === 0) {
      onProgress({ progress: 1.0, stage: 'Done' });
      return {
        sampleRate,
        channels,
        channelData: Array.from({ length: channels }, () => new Float32Array(fullFrames)),
        durationSec: fullFrames / sampleRate,
        peakLinear: 0,
        backendId: this.id,
        tonePresetId: preset.id
      };
    }

    // Active-window bounds: skip silent intros/outros so sparse tracks (e.g. solos, swells)
    // never waste NAM WASM or convolution CPU on dead silence!
    let minStartSec = Infinity;
    let maxEndSec = 0;
    for (let i = 0; i < plan.events.length; i++) {
      const ev = plan.events[i];
      if (ev.startSec < minStartSec) minStartSec = ev.startSec;
      const evEnd = ev.startSec + Math.max(0.05, ev.durationSec);
      if (evEnd > maxEndSec) maxEndSec = evEnd;
    }

    const windowStartSec = Math.max(0, Math.min(minStartSec - 0.015, fullDurationSec - 0.5));
    const windowEndSec = Math.min(fullDurationSec, Math.max(windowStartSec + 0.5, maxEndSec + TAIL_SEC));
    const preRollSec = preset.namModel ? NAM_PRE_ROLL_SEC : 0;
    const renderDurationSec = (windowEndSec - windowStartSec) + preRollSec;
    const renderFrames = Math.max(128, Math.ceil(renderDurationSec * sampleRate));
    const timeOffsetSec = preRollSec - windowStartSec;

    let latestProgress = 0.05;
    let latestStage = 'Preparing studio graph…';
    const emitMonotonic = (progress: number, stage?: string) => {
      if (signal.aborted) return;
      if (stage) latestStage = stage;
      if (progress > latestProgress) {
        latestProgress = Math.min(0.99, progress);
      }
      onProgress({ progress: latestProgress, stage: latestStage });
    };

    emitMonotonic(0.06, 'Preparing studio graph…');
    const ctx = new OfflineAudioContext(channels, renderFrames, sampleRate);
    let ampDispose: (() => Promise<void>) | null = null;

    try {
      await this.populateGraph(
        ctx,
        plan,
        preset,
        timeOffsetSec,
        p => emitMonotonic(p.progress, p.stage),
        signal,
        disposeFn => {
          ampDispose = disposeFn;
        }
      );

      if (signal.aborted) {
        throw new DOMException('Render cancelled.', 'AbortError');
      }

      const renderStage = preset.namModel
        ? `Running NAM WASM (${preset.label})…`
        : 'Rendering studio audio…';
      emitMonotonic(0.45, renderStage);

      const renderStartedAt = performance.now();
      const estRealtimeSpeed = preset.namModel ? 32 : 150;
      const estRenderDurationMs = Math.max(240, (renderDurationSec / estRealtimeSpeed) * 1000);

      // Poll OfflineAudioContext.currentTime lock-free during rendering with an asymptotic
      // time-based floor so progress climbs smoothly across the entire DSP render window.
      const renderProgressTimer = globalThis.setInterval(() => {
        if (signal.aborted) return;
        const hwFrac =
          renderDurationSec > 0 && Number.isFinite(ctx.currentTime)
            ? Math.max(0, Math.min(1, ctx.currentTime / renderDurationSec))
            : 0;
        const elapsedMs = performance.now() - renderStartedAt;
        const asymptoticFrac = (1 - Math.exp(-elapsedMs / estRenderDurationMs)) * 0.9;
        const blendedFrac = Math.max(hwFrac, asymptoticFrac);
        emitMonotonic(0.45 + blendedFrac * 0.47, renderStage);
      }, 32);

      let rendered: AudioBuffer;
      try {
        rendered = await ctx.startRendering();
      } finally {
        globalThis.clearInterval(renderProgressTimer);
      }

      if (signal.aborted) {
        throw new DOMException('Render cancelled.', 'AbortError');
      }

      emitMonotonic(0.95, 'Normalizing stem…');

      const preRollFrames = Math.round(preRollSec * sampleRate);
      const destOffsetFrames = Math.round(windowStartSec * sampleRate);
      const usableFrames = Math.max(0, Math.min(rendered.length - preRollFrames, fullFrames - destOffsetFrames));

      const channelData: Float32Array[] = [];
      for (let ch = 0; ch < channels; ch++) {
        const raw = rendered.getChannelData(Math.min(ch, rendered.numberOfChannels - 1));
        if (destOffsetFrames === 0 && usableFrames === fullFrames) {
          // Zero-overhead exact slice when active window spans the entire song
          channelData.push(raw.slice(preRollFrames, preRollFrames + fullFrames));
        } else {
          const out = new Float32Array(fullFrames);
          if (usableFrames > 0) {
            out.set(raw.subarray(preRollFrames, preRollFrames + usableFrames), destOffsetFrames);
          }
          channelData.push(out);
        }
      }

      const peakLinear = normalizeAndSoftLimitPcm(channelData, 0.89);
      onProgress({ progress: 1.0, stage: 'Done' });

      return {
        sampleRate,
        channels,
        channelData,
        durationSec: fullFrames / sampleRate,
        peakLinear,
        backendId: this.id,
        tonePresetId: preset.id
      };
    } finally {
      if (ampDispose) {
        await (ampDispose as () => Promise<void>)();
      }
    }
  }

  private getTargetChannelsForPreset(
    plan: TrackPerformancePlan,
    preset: TonePresetDescriptor
  ): 1 | 2 {
    if (plan.isPercussion || preset.category === 'Percussion') return 2;
    if (
      preset.id.startsWith('keys-') ||
      preset.id.startsWith('synth-') ||
      preset.id.startsWith('mallets-') ||
      preset.id === 'strings-ensemble' ||
      preset.id === 'brass-section' ||
      preset.id === 'vocals-choir-pad'
    ) {
      return 2;
    }
    return 1;
  }

  private async populateGraph(
    ctx: OfflineAudioContext,
    plan: TrackPerformancePlan,
    preset: TonePresetDescriptor,
    timeOffsetSec: number,
    onProgress: (p: RenderProgress) => void,
    signal: AbortSignal,
    registerDispose: (fn: () => Promise<void>) => void
  ): Promise<void> {
    const loadSubset = (
      packId: string,
      label: string,
      subset?: LoadPackSubsetOptions,
      onFraction?: (frac: number, stage: string) => void
    ) =>
      defaultAudioKitPackManager.loadPack(
        packId,
        (done, total) => {
          const frac = done / Math.max(1, total);
          const stage = `Loading ${label} (${done}/${total})…`;
          if (onFraction) {
            onFraction(frac, stage);
          } else {
            onProgress({
              progress: 0.08 + frac * 0.34,
              stage
            });
          }
        },
        signal,
        subset
      );

    // 1. Electric Guitar -> Minimal DI Subset + Parallel NAM WASM Amp & Cabinet IR Setup
    if (preset.id.startsWith('egtr-')) {
      const subset = await buildFrettedSubsetOptions('egtr-di', plan.events);
      let sampleFrac = 0;
      let ampFrac = 0;
      const emitCombined = (stage: string) => {
        onProgress({
          progress: 0.08 + (sampleFrac * 0.55 + ampFrac * 0.45) * 0.34,
          stage
        });
      };
      const [pack, ampChain] = await Promise.all([
        loadSubset('egtr-di', 'Electric Guitar DI', subset, (frac, stage) => {
          sampleFrac = frac;
          emitCombined(stage);
        }),
        buildNamAmpCabinetChain(ctx, preset, false, (frac, stage) => {
          ampFrac = frac;
          emitCombined(stage);
        })
      ]);
      registerDispose(ampChain.dispose);
      ampChain.output.connect(ctx.destination);
      onProgress({ progress: 0.43, stage: 'Scheduling guitar performance…' });
      scheduleFrettedMultiSamples(ctx, plan.events, pack, ampChain.input, {
        isBass: false,
        isElectric: true,
        timeOffsetSec
      });
      return;
    }

    // 2. Acoustic Guitar (Dedicated Steel + Dedicated Spanish Classical Nylon packs)
    if (preset.id.startsWith('agtr-')) {
      const isNylon = preset.id.startsWith('agtr-nylon');
      const packId = isNylon ? 'agtr-nylon' : 'agtr-steel';
      const subset = await buildFrettedSubsetOptions(packId, plan.events);
      const [pack, plateIr] = await Promise.all([
        loadSubset(packId, isNylon ? 'Classical Nylon Guitar' : 'Steel Acoustic Guitar', subset),
        isNylon && !preset.isDry
          ? defaultAudioKitPackManager.loadIrBuffer('plate.wav').catch(() => null)
          : Promise.resolve(null)
      ]);

      const bodyEq = ctx.createBiquadFilter();
      bodyEq.type = 'peaking';
      bodyEq.frequency.value = isNylon ? 195 : 185;
      bodyEq.Q.value = 0.9;
      bodyEq.gain.value = isNylon ? 1.6 : 1.5;

      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 2.4;

      bodyEq.connect(comp);
      comp.connect(ctx.destination);

      if (plateIr) {
        const conv = ctx.createConvolver();
        conv.buffer = plateIr;
        const wet = ctx.createGain();
        wet.gain.value = 0.14;
        comp.connect(conv);
        conv.connect(wet);
        wet.connect(ctx.destination);
      }

      scheduleFrettedMultiSamples(ctx, plan.events, pack, bodyEq, {
        isBass: false,
        isElectric: false,
        timeOffsetSec
      });
      return;
    }

    // 3. Bass (Dedicated Finger DI, Picked DI, Slap/Bright DI + Ampeg NAM, and Real Upright Contrabass)
    if (preset.id.startsWith('bass-')) {
      if (preset.id === 'bass-upright-acoustic') {
        const subset = await buildFrettedSubsetOptions('bass-upright', plan.events);
        const [pack, plateIr] = await Promise.all([
          loadSubset('bass-upright', 'Acoustic Upright Bass', subset),
          defaultAudioKitPackManager.loadIrBuffer('plate.wav').catch(() => null)
        ]);
        const bodyEq = ctx.createBiquadFilter();
        bodyEq.type = 'peaking';
        bodyEq.frequency.value = 115;
        bodyEq.Q.value = 0.85;
        bodyEq.gain.value = 2.2;

        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -15;
        comp.ratio.value = 2.8;

        bodyEq.connect(comp);
        comp.connect(ctx.destination);

        if (plateIr) {
          const conv = ctx.createConvolver();
          conv.buffer = plateIr;
          const wet = ctx.createGain();
          wet.gain.value = 0.09;
          comp.connect(conv);
          conv.connect(wet);
          wet.connect(ctx.destination);
        }

        scheduleFrettedMultiSamples(ctx, plan.events, pack, bodyEq, {
          isBass: true,
          isElectric: false,
          timeOffsetSec
        });
        return;
      }

      const bassPackId =
        preset.id === 'bass-ampeg-pick'
          ? 'bass-picked'
          : preset.id === 'bass-slap-punch'
            ? 'bass-slap'
            : 'bass-di';
      const bassPackLabel =
        preset.id === 'bass-ampeg-pick'
          ? 'Picked Bass DI'
          : preset.id === 'bass-slap-punch'
            ? 'Slap & Bright Bass DI'
            : 'Fingerstyle Bass DI';

      const subset = await buildFrettedSubsetOptions(bassPackId, plan.events);
      let sampleFrac = 0;
      let ampFrac = 0;
      const emitCombined = (stage: string) => {
        onProgress({
          progress: 0.08 + (sampleFrac * 0.55 + ampFrac * 0.45) * 0.34,
          stage
        });
      };
      const [pack, ampChain] = await Promise.all([
        loadSubset(bassPackId, bassPackLabel, subset, (frac, stage) => {
          sampleFrac = frac;
          emitCombined(stage);
        }),
        buildNamAmpCabinetChain(ctx, preset, true, (frac, stage) => {
          ampFrac = frac;
          emitCombined(stage);
        })
      ]);
      registerDispose(ampChain.dispose);

      if (preset.id === 'bass-slap-punch') {
        const slapPresence = ctx.createBiquadFilter();
        slapPresence.type = 'highshelf';
        slapPresence.frequency.value = 2600;
        slapPresence.gain.value = 2.6;
        ampChain.output.connect(slapPresence);
        slapPresence.connect(ctx.destination);
      } else {
        ampChain.output.connect(ctx.destination);
      }

      scheduleFrettedMultiSamples(ctx, plan.events, pack, ampChain.input, {
        isBass: true,
        isElectric: true,
        timeOffsetSec
      });
      return;
    }

    // 4. Drums & Percussion (only decodes kit pieces actually played in this track!)
    if (plan.isPercussion || preset.id.startsWith('drums-')) {
      const subset = buildDrumSubsetOptions(plan.events);
      const pack = await loadSubset('drums-acoustic', 'Studio Drum Kit', subset);
      onProgress({ progress: 0.46, stage: 'Scheduling acoustic kit…' });
      await scheduleAcousticDrums(ctx, plan.events, pack, preset.id, ctx.destination, timeOffsetSec);
      return;
    }

    // 5. Keyboards (Steinway B Grand Piano, Procedural Rhodes, Procedural Hammond B3)
    if (preset.id === 'keys-rhodes-ep') {
      onProgress({ progress: 0.35, stage: 'Synthesizing Vintage Rhodes…' });
      scheduleRhodesElectricPiano(ctx, plan.events, ctx.destination, timeOffsetSec);
      return;
    }
    if (preset.id === 'keys-hammond-organ') {
      onProgress({ progress: 0.35, stage: 'Synthesizing Hammond B3…' });
      scheduleHammondOrgan(ctx, plan.events, ctx.destination, timeOffsetSec);
      return;
    }
    if (preset.id === 'keys-grand-piano') {
      const subset = buildSingleLayerSubsetOptions('normal', plan.events);
      const pack = await loadSubset('piano-grand', 'Steinway Grand Piano', subset);
      await scheduleMelodicSampledInstrument(
        ctx,
        plan.events,
        pack.samples,
        { mode: 'piano', timeOffsetSec },
        ctx.destination
      );
      return;
    }

    // 6. Strings (Dedicated Solo Violin, Solo Cello, and Stereo Orchestral String Ensemble)
    if (preset.id.startsWith('strings-')) {
      const subset = buildSingleLayerSubsetOptions('normal', plan.events);
      if (preset.id === 'strings-violin') {
        const pack = await loadSubset('strings-violin', 'Solo Violin', subset);
        await scheduleMelodicSampledInstrument(
          ctx,
          plan.events,
          pack.samples,
          { mode: 'strings', reverbWet: 0.22, timeOffsetSec },
          ctx.destination
        );
        return;
      }
      if (preset.id === 'strings-cello') {
        const pack = await loadSubset('strings-bowed', 'Solo Cello', subset);
        await scheduleMelodicSampledInstrument(
          ctx,
          plan.events,
          pack.samples,
          { mode: 'strings', reverbWet: 0.22, timeOffsetSec },
          ctx.destination
        );
        return;
      }
      const pack = await loadSubset('strings-ensemble', 'Orchestral String Ensemble', subset);
      await scheduleMelodicSampledInstrument(
        ctx,
        plan.events,
        pack.samples,
        { mode: 'strings', reverbWet: 0.26, attackSec: 0.085, releaseSec: 0.34, timeOffsetSec },
        ctx.destination
      );
      return;
    }

    // 7. Woodwinds & Harmonica (only loads the single active instrument layer & played pitches!)
    if (preset.id.startsWith('winds-')) {
      const layerMap: Record<string, string> = {
        'winds-sax': 'sax',
        'winds-flute': 'flute',
        'winds-clarinet': 'clarinet',
        'winds-oboe': 'oboe',
        'winds-bassoon': 'bassoon',
        'winds-harmonica': 'harmonica'
      };
      const layer = layerMap[preset.id] ?? 'sax';
      const subset = buildSingleLayerSubsetOptions(layer, plan.events);
      const pack = await loadSubset('winds-studio', preset.label, subset);
      const samples = pack.byLayer.get(layer) ?? pack.samples;
      const isHarmonica = layer === 'harmonica';
      await scheduleMelodicSampledInstrument(
        ctx,
        plan.events,
        samples,
        {
          mode: 'winds',
          attackSec: isHarmonica ? 0.015 : 0.024,
          releaseSec: isHarmonica ? 0.09 : 0.13,
          reverbWet: isHarmonica ? 0.14 : 0.17,
          presenceBoostDb: isHarmonica ? 2.4 : undefined,
          presenceFreqHz: isHarmonica ? 1850 : undefined,
          timeOffsetSec
        },
        ctx.destination
      );
      return;
    }

    // 8. Brass (only loads active brass instrument layer & played pitches!)
    if (preset.id.startsWith('brass-')) {
      if (preset.id === 'brass-section') {
        const subset = buildBrassSectionSubsetOptions(plan.events);
        const pack = await loadSubset('brass-studio', preset.label, subset);
        await scheduleBrassSection(ctx, plan.events, pack, timeOffsetSec, ctx.destination);
        return;
      }
      const layerMap: Record<string, string> = {
        'brass-trumpet': 'trumpet',
        'brass-trombone': 'trombone',
        'brass-horn': 'horn',
        'brass-tuba': 'tuba'
      };
      const layer = layerMap[preset.id] ?? 'trumpet';
      const subset = buildSingleLayerSubsetOptions(layer, plan.events);
      const pack = await loadSubset('brass-studio', preset.label, subset);
      const samples = pack.byLayer.get(layer) ?? pack.samples;
      await scheduleMelodicSampledInstrument(
        ctx,
        plan.events,
        samples,
        {
          mode: 'brass',
          attackSec: layer === 'tuba' ? 0.032 : 0.022,
          releaseSec: layer === 'tuba' ? 0.18 : 0.15,
          reverbWet: 0.19,
          timeOffsetSec
        },
        ctx.destination
      );
      return;
    }

    // 9. Mallets, Timpani & Concert Harp (only loads active layer & played pitches!)
    if (preset.id.startsWith('mallets-')) {
      const layerMap: Record<string, { layer: string; release: number; minSustain: number; wet: number }> = {
        'mallets-harp': { layer: 'harp', release: 0.6, minSustain: 0.22, wet: 0.18 },
        'mallets-vibraphone': { layer: 'vibes', release: 0.52, minSustain: 0.2, wet: 0.18 },
        'mallets-marimba': { layer: 'marimba', release: 0.26, minSustain: 0.14, wet: 0.12 },
        'mallets-glockenspiel': { layer: 'glock', release: 0.58, minSustain: 0.2, wet: 0.16 },
        'mallets-timpani': { layer: 'timpani', release: 0.72, minSustain: 0.28, wet: 0.22 }
      };
      const cfg = layerMap[preset.id] ?? layerMap['mallets-harp'];
      const subset = buildSingleLayerSubsetOptions(cfg.layer, plan.events);
      const pack = await loadSubset('mallets-harp', preset.label, subset);
      const samples = pack.byLayer.get(cfg.layer) ?? pack.samples;
      await scheduleMelodicSampledInstrument(
        ctx,
        plan.events,
        samples,
        {
          mode: 'mallet',
          attackSec: 0.002,
          releaseSec: cfg.release,
          minSustainSec: cfg.minSustain,
          reverbWet: cfg.wet,
          timeOffsetSec
        },
        ctx.destination
      );
      return;
    }

    // 10. Vocals & Choir
    if (preset.id === 'vocals-choir-pad' || preset.category === 'Vocals') {
      onProgress({ progress: 0.35, stage: 'Synthesizing Studio Choir…' });
      scheduleFormantVocals(ctx, plan.events, ctx.destination, timeOffsetSec);
      return;
    }

    // 11. Analog Synths (Lead & Pad)
    onProgress({ progress: 0.35, stage: 'Synthesizing Analog Synth…' });
    scheduleAnalogSynth(
      ctx,
      plan.events,
      ctx.destination,
      timeOffsetSec,
      preset.id === 'synth-warm-pad' ? 'pad' : 'lead'
    );
  }
}

export { getDefaultTonePresetIdForTrack };

import type { NamNode } from 'neural-amp-modeler-wasm';
import { assetPath } from '../../../utils/assetPaths';
import type { TonePresetDescriptor } from '../../types';
import { defaultAudioKitPackManager } from '../../assets/PackManager';

export interface BuiltAmpChain {
  input: AudioNode;
  output: AudioNode;
  usedNamWasm: boolean;
  dispose: () => Promise<void>;
}

const BAND_LO_HZ = 100;
const BAND_HI_HZ = 5000;
const BAND_POINTS = 64;
const MAX_BOOST_DB = 24;
const MAX_CUT_DB = 48;

/** Cache computed guitar-band unity makeup gain per decoded IR AudioBuffer (computed once per IR). */
const irLinearMakeupGainCache = new WeakMap<AudioBuffer, number>();

const computeCachedIrMakeupGain = (buffer: AudioBuffer): number => {
  const cached = irLinearMakeupGainCache.get(buffer);
  if (cached !== undefined) return cached;

  const taps = buffer.getChannelData(0);
  const n = taps.length;
  const sampleRate = buffer.sampleRate;
  let acc = 0;
  for (let k = 0; k < BAND_POINTS; k++) {
    const f = BAND_LO_HZ * Math.pow(BAND_HI_HZ / BAND_LO_HZ, k / (BAND_POINTS - 1));
    const w = (2 * Math.PI * f) / sampleRate;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    let c = 1;
    let s = 0;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const x = taps[i];
      re += x * c;
      im += x * s;
      const c2 = c * cw - s * sw;
      s = s * cw + c * sw;
      c = c2;
    }
    acc += re * re + im * im;
  }
  const meanH2 = acc / BAND_POINTS;
  let gain = 1;
  if (meanH2 > 0 && Number.isFinite(meanH2)) {
    const db = Math.max(-MAX_CUT_DB, Math.min(MAX_BOOST_DB, -10 * Math.log10(meanH2)));
    gain = Math.pow(10, db / 20);
  }
  irLinearMakeupGainCache.set(buffer, gain);
  return gain;
};

/**
 * Creates a smooth asymmetric tube saturation curve for the fallback DSP amp
 * (only used if AudioWorklet is unavailable on an insecure non-localhost HTTP page).
 */
const createTubeCurve = (drive: number): Float32Array<ArrayBuffer> => {
  const n = 2048;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const driven = x * drive;
    curve[i] = driven >= 0
      ? Math.tanh(driven * 1.15)
      : Math.tanh(driven * 0.92) * 0.96;
  }
  return curve;
};

/**
 * Builds a studio-grade Guitar or Bass Amp + Cabinet IR chain on an OfflineAudioContext.
 *
 * Performance optimizations:
 *  - Uses `slimSize: 0.25` (below the A2 `0.50` slimmable breakpoint) for a ~5.5x NAM WASM
 *    speedup (~200x real-time) at 0.01%-1.89% ESR.
 *  - Caches guitar-band IR unity normalization gain once per IR buffer and uses static
 *    ConvolverNode + GainNode (eliminates per-render 64-point DFT & IrNode ramp latency).
 */
export const buildNamAmpCabinetChain = async (
  ctx: OfflineAudioContext,
  preset: TonePresetDescriptor,
  isBass: boolean,
  onStageProgress?: (fraction01: number, stage: string) => void
): Promise<BuiltAmpChain> => {
  const inputGainNode = ctx.createGain();
  inputGainNode.gain.value = preset.inputGain ?? 1.0;

  const inputHpf = ctx.createBiquadFilter();
  inputHpf.type = 'highpass';
  inputHpf.frequency.value = isBass ? 32 : preset.id.includes('high-gain') ? 95 : 70;
  inputHpf.Q.value = 0.707;

  const isDirectDi = !isBass && !preset.namModel && !preset.cabIr;

  const preEq = ctx.createBiquadFilter();
  if (!isBass && (preset.id.includes('high-gain') || preset.id.includes('crunch'))) {
    preEq.type = 'peaking';
    preEq.frequency.value = 820;
    preEq.Q.value = 1.1;
    preEq.gain.value = preset.id.includes('high-gain') ? 3.2 : 1.6;
  } else if (isDirectDi) {
    preEq.type = 'highshelf';
    preEq.frequency.value = 3200;
    preEq.gain.value = 2.2;
  } else if (isBass && preset.id.includes('pick')) {
    preEq.type = 'peaking';
    preEq.frequency.value = 1800;
    preEq.Q.value = 1.0;
    preEq.gain.value = 3.5;
  } else if (isBass && preset.id.includes('slap')) {
    preEq.type = 'peaking';
    preEq.frequency.value = 480;
    preEq.Q.value = 1.1;
    preEq.gain.value = -4.0;
  } else {
    preEq.type = 'allpass';
  }

  const outputTrim = ctx.createGain();
  outputTrim.gain.value = preset.outputGain ?? 1.0;

  const postHpf = ctx.createBiquadFilter();
  postHpf.type = 'highpass';
  postHpf.frequency.value = isBass ? 34 : 78;
  postHpf.Q.value = 0.707;

  const postLpf = ctx.createBiquadFilter();
  postLpf.type = 'lowpass';
  postLpf.frequency.value = isBass
    ? 5200
    : isDirectDi
      ? 13500
      : preset.id.includes('jazz')
        ? 5400
        : 8800;
  postLpf.Q.value = 0.707;

  const postComp = ctx.createDynamicsCompressor();
  if (isBass) {
    postComp.threshold.value = -16;
    postComp.knee.value = 8;
    postComp.ratio.value = 4.2;
    postComp.attack.value = 0.008;
    postComp.release.value = 0.12;
  } else if (isDirectDi) {
    postComp.threshold.value = -13;
    postComp.knee.value = 9;
    postComp.ratio.value = 2.6;
    postComp.attack.value = 0.008;
    postComp.release.value = 0.12;
  } else {
    postComp.threshold.value = -10;
    postComp.knee.value = 10;
    postComp.ratio.value = 2.2;
    postComp.attack.value = 0.01;
    postComp.release.value = 0.14;
  }

  inputGainNode.connect(inputHpf);
  inputHpf.connect(preEq);

  // Load Cabinet IR, optional Spring IR, and NAM engine/model in parallel!
  const needsSpring =
    !isBass &&
    !preset.isDry &&
    (preset.id.includes('clean') || preset.id.includes('jazz') || preset.id.includes('chime'));

  const totalSteps = (preset.cabIr ? 1 : 0) + (needsSpring ? 1 : 0) + (preset.namModel ? 2 : 0);
  if (totalSteps === 0) {
    onStageProgress?.(1, 'Prepared direct studio console…');
  }
  let completedSteps = 0;
  const advanceStage = (stepsToAdd: number, stage: string) => {
    if (totalSteps <= 0 || stepsToAdd <= 0) return;
    completedSteps = Math.min(totalSteps, completedSteps + stepsToAdd);
    onStageProgress?.(completedSteps / totalSteps, stage);
  };

  const cabIrPromise = preset.cabIr
    ? defaultAudioKitPackManager
        .loadIrBuffer(preset.cabIr)
        .then(buf => {
          advanceStage(1, 'Loaded cabinet IR…');
          return buf;
        })
        .catch(err => {
          console.warn(`[TabEngine NAM] Failed to load Cabinet IR "${preset.cabIr}":`, err);
          advanceStage(1, 'Cabinet IR fallback…');
          return null;
        })
    : Promise.resolve(null);

  const springIrPromise = needsSpring
    ? defaultAudioKitPackManager
        .loadIrBuffer('spring.wav')
        .then(buf => {
          advanceStage(1, 'Loaded spring reverb…');
          return buf;
        })
        .catch(() => {
          advanceStage(1, 'Prepared reverb…');
          return null;
        })
    : Promise.resolve(null);

  const namSetupPromise = preset.namModel
    ? (async () => {
        let namStepsDone = 0;
        try {
          const { NamEngine } = await import('neural-amp-modeler-wasm');
          const [engine, modelJson] = await Promise.all([
            NamEngine.attach(ctx, { assetBaseUrl: assetPath('nam/') }),
            defaultAudioKitPackManager.loadNamModelJson(preset.namModel!)
          ]);
          namStepsDone = 1;
          advanceStage(1, `Loading ${preset.label} amp model…`);
          const createdNode = await engine.createNode();
          await createdNode.setNormalize(true);
          // All bundled A2 models have slimmable breakpoint at 0.50:
          // passing 0.25 activates the slimmed tier (~5.5x faster, 0.01%-1.89% ESR).
          await createdNode.loadModel(modelJson, { slimSize: 0.25 });
          createdNode.inputGain.value = 1.0;
          createdNode.outputGain.value = 1.0;
          namStepsDone = 2;
          advanceStage(1, `Initialized ${preset.label} amp…`);
          return createdNode;
        } catch (err) {
          console.warn(
            `[TabEngine NAM] Falling back to pure WebAudio tube amp for "${preset.namModel}":`,
            err
          );
          advanceStage(2 - namStepsDone, 'Using WebAudio tube amp…');
          return null;
        }
      })()
    : Promise.resolve(null);

  const [cabIrBuffer, springIrBuffer, namNode] = await Promise.all([
    cabIrPromise,
    springIrPromise,
    namSetupPromise
  ]);

  const usedNamWasm = namNode !== null;
  let tail: AudioNode = preEq;

  if (namNode) {
    tail.connect(namNode);
    tail = namNode;
  } else if (preset.namModel) {
    const isHighGain = preset.id.includes('high-gain');
    const isCrunch = preset.id.includes('crunch') || preset.id.includes('overdrive');
    const stage1 = ctx.createWaveShaper();
    stage1.oversample = '4x';
    stage1.curve = createTubeCurve(isHighGain ? 14 : isCrunch ? 6 : isBass ? 2.8 : 1.6);

    const midFilter = ctx.createBiquadFilter();
    midFilter.type = 'lowpass';
    midFilter.frequency.value = isHighGain ? 4600 : 6200;

    const stage2 = ctx.createWaveShaper();
    stage2.oversample = '4x';
    stage2.curve = createTubeCurve(isHighGain ? 6.5 : isCrunch ? 3.2 : 1.3);

    tail.connect(stage1);
    stage1.connect(midFilter);
    midFilter.connect(stage2);
    tail = stage2;
  }

  if (cabIrBuffer) {
    const conv = ctx.createConvolver();
    conv.normalize = false;
    conv.buffer = cabIrBuffer;
    const makeup = ctx.createGain();
    makeup.gain.value = computeCachedIrMakeupGain(cabIrBuffer);
    tail.connect(conv);
    conv.connect(makeup);
    tail = makeup;
  }

  if (springIrBuffer) {
    const springSum = ctx.createGain();
    const dryGain = ctx.createGain();
    dryGain.gain.value = 0.86;
    const springConv = ctx.createConvolver();
    springConv.normalize = false;
    springConv.buffer = springIrBuffer;
    const wetGain = ctx.createGain();
    wetGain.gain.value = 0.14;

    tail.connect(dryGain);
    dryGain.connect(springSum);
    tail.connect(springConv);
    springConv.connect(wetGain);
    wetGain.connect(springSum);
    tail = springSum;
  }

  tail.connect(postHpf);
  postHpf.connect(postLpf);
  postLpf.connect(postComp);
  postComp.connect(outputTrim);

  return {
    input: inputGainNode,
    output: outputTrim,
    usedNamWasm,
    dispose: async () => {
      if (namNode) {
        try {
          await (namNode as NamNode).dispose();
        } catch {
          // ignore
        }
      }
    }
  };
};

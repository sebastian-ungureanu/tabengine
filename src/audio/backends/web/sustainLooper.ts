export interface LoopedSampleResult {
  buffer: AudioBuffer;
  /** Whether `AudioBufferSourceNode.loop` should be enabled when extended sustain is needed */
  loopable: boolean;
  /** Loop start time in seconds (in 1.0x buffer time) */
  loopStartSec: number;
  /** Loop end time in seconds (in 1.0x buffer time) */
  loopEndSec: number;
  /** Buffer time (at 1.0x) where steady amplitude-leveled sustain starts */
  sustainStartSec: number;
  /** Usable un-faded one-shot duration in seconds (at 1.0x) */
  usableOneShotSec: number;
}

const loopedSampleCache = new WeakMap<AudioBuffer, LoopedSampleResult>();

const computeWindowRms = (
  channels: readonly Float32Array[],
  startFrame: number,
  frameCount: number
): number => {
  if (frameCount <= 0) return 0;
  let sumSq = 0;
  const chCount = channels.length;
  for (let c = 0; c < chCount; c++) {
    const data = channels[c];
    const end = Math.min(data.length, startFrame + frameCount);
    for (let i = startFrame; i < end; i++) {
      const s = data[i];
      sumSq += s * s;
    }
  }
  return Math.sqrt(sumSq / (frameCount * chCount));
};

/**
 * Finds the loop period `P` in `[minPeriod, maxPeriod]` that maximizes waveform phase correlation
 * between `headStart + midOffset` and `headStart + P + midOffset`, preventing phase cancellation
 * during the loop crossfade.
 */
const findPhaseAlignedPeriod = (
  ch0: Float32Array,
  headStart: number,
  xfadeFrames: number,
  minPeriod: number,
  maxPeriod: number
): number => {
  if (maxPeriod <= minPeriod) return maxPeriod;

  const anchorOffset = Math.floor(xfadeFrames * 0.5);
  const templateStart = headStart + anchorOffset;
  const corrLen = Math.min(1024, Math.max(128, Math.floor(xfadeFrames * 0.35)));
  if (templateStart + maxPeriod + corrLen >= ch0.length) {
    return maxPeriod;
  }

  let bestPeriod = maxPeriod;
  let bestScore = -Infinity;

  // Coarse pass (step = 4 samples)
  const coarseStep = 4;
  for (let p = minPeriod; p <= maxPeriod; p += coarseStep) {
    let dot = 0;
    let energy = 0;
    const candStart = templateStart + p;
    for (let i = 0; i < corrLen; i += 4) {
      const a = ch0[templateStart + i];
      const b = ch0[candStart + i];
      dot += a * b;
      energy += b * b;
    }
    const score = energy > 1e-10 ? dot / Math.sqrt(energy) : dot;
    if (score > bestScore) {
      bestScore = score;
      bestPeriod = p;
    }
  }

  // Fine single-sample refinement around the best coarse peak
  const fineLo = Math.max(minPeriod, bestPeriod - coarseStep);
  const fineHi = Math.min(maxPeriod, bestPeriod + coarseStep);
  bestScore = -Infinity;
  for (let p = fineLo; p <= fineHi; p++) {
    let dot = 0;
    let energy = 0;
    const candStart = templateStart + p;
    for (let i = 0; i < corrLen; i += 2) {
      const a = ch0[templateStart + i];
      const b = ch0[candStart + i];
      dot += a * b;
      energy += b * b;
    }
    const score = energy > 1e-10 ? dot / Math.sqrt(energy) : dot;
    if (score > bestScore) {
      bestScore = score;
      bestPeriod = p;
    }
  }

  return bestPeriod;
};

/**
 * Builds and caches a seamless, phase-locked, amplitude-leveled sustain loop buffer from a
 * one-shot instrument sample so tied notes and long sustains ring smoothly for arbitrary durations
 * without dropping out after ~2 seconds or clicking at loop wrap points.
 *
 * Construction guarantees C1 waveform continuity at every boundary:
 *  - `[0 .. headStart)`: untouched original pick/bow/breath attack transient
 *  - `[headStart .. headStart + P)`: de-decayed steady sustain body (`loopStart = headStart + X`)
 *  - `[headStart + P .. headStart + P + X)`: raised-cosine in-phase crossfade from tail back into
 *    `[headStart .. headStart + X)`, so sample `loopEnd - 1` (`head[X - 1]`) wraps directly into
 *    `loopStart` (`head[X]`) — two consecutive samples of the same waveform.
 */
export const getOrCreateLoopedSample = (srcBuffer: AudioBuffer): LoopedSampleResult => {
  const cached = loopedSampleCache.get(srcBuffer);
  if (cached) return cached;

  const sr = srcBuffer.sampleRate;
  const totalFrames = srcBuffer.length;
  const totalSec = totalFrames / sr;
  const numChannels = srcBuffer.numberOfChannels;

  const nonLoopable = (): LoopedSampleResult => {
    const res: LoopedSampleResult = {
      buffer: srcBuffer,
      loopable: false,
      loopStartSec: 0,
      loopEndSec: totalSec,
      sustainStartSec: totalSec,
      usableOneShotSec: Math.max(0.05, totalSec - 0.12)
    };
    loopedSampleCache.set(srcBuffer, res);
    return res;
  };

  // Very short percussive/staccato clips (< 0.65s) should stay pure one-shots
  if (totalSec < 0.65) {
    return nonLoopable();
  }

  const srcChannels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    srcChannels.push(srcBuffer.getChannelData(c));
  }

  // Reference post-attack body RMS around 22%..40% of the clip
  const refStart = Math.floor(totalFrames * 0.22);
  const refLen = Math.max(256, Math.floor(totalFrames * 0.18));
  const refRms = computeWindowRms(srcChannels, refStart, refLen);
  if (refRms < 1e-4) {
    return nonLoopable();
  }

  // Exclude the baked 120ms end fade-out and pull back if a high-pitched note decayed early
  const tailGuardFrames = Math.min(Math.round(sr * 0.16), Math.floor(totalFrames * 0.22));
  const winFrames = Math.max(256, Math.round(sr * 0.025));
  const minUsableRms = refRms * 0.07;

  let usableEnd = totalFrames - tailGuardFrames;
  while (usableEnd - winFrames > refStart + refLen) {
    const wRms = computeWindowRms(srcChannels, usableEnd - winFrames, winFrames);
    if (wRms >= minUsableRms) break;
    usableEnd -= winFrames;
  }

  const usableOneShotSec = Math.max(0.08, usableEnd / sr);
  const headStart = Math.floor(
    Math.min(usableEnd * 0.36, Math.max(sr * 0.22, usableEnd * 0.27))
  );
  const sustainSpan = usableEnd - headStart;

  // Need at least ~320ms of clean tonal sustain after the attack transient
  if (sustainSpan < Math.round(sr * 0.32)) {
    return nonLoopable();
  }

  const xfadeFrames = Math.floor(Math.min(sr * 0.34, sustainSpan * 0.3));
  const maxPeriod = sustainSpan - xfadeFrames;
  const searchSpan = Math.min(Math.round(sr * 0.045), Math.floor(maxPeriod * 0.35));
  const minPeriod = Math.max(xfadeFrames + 64, maxPeriod - searchSpan);

  if (maxPeriod <= xfadeFrames + 64) {
    return nonLoopable();
  }

  const period = findPhaseAlignedPeriod(
    srcChannels[0],
    headStart,
    xfadeFrames,
    minPeriod,
    maxPeriod
  );

  // Measure RMS at headStart vs headStart + period so natural decay across the loop is leveled flat
  const rmsHead = computeWindowRms(srcChannels, headStart, xfadeFrames);
  const rmsTail = computeWindowRms(srcChannels, headStart + period, xfadeFrames);
  const targetRatio =
    rmsHead > 1e-5 && rmsTail > 1e-5
      ? Math.max(0.65, Math.min(3.4, rmsHead / rmsTail))
      : 1.0;
  const logRatioPerFrame = Math.log(targetRatio) / Math.max(1, period);

  const outLen = headStart + period + xfadeFrames;
  const outBuffer = new AudioBuffer({
    numberOfChannels: numChannels,
    length: outLen,
    sampleRate: sr
  });

  for (let c = 0; c < numChannels; c++) {
    const src = srcChannels[c];
    const dst = outBuffer.getChannelData(c);

    // 1. Untouched attack transient [0 .. headStart)
    dst.set(src.subarray(0, headStart), 0);

    // 2. Steady leveled body [headStart .. headStart + period)
    for (let rel = 0; rel < period; rel++) {
      const g = Math.exp(logRatioPerFrame * rel);
      const v = src[headStart + rel] * g;
      dst[headStart + rel] = v > 0.98 ? 0.98 : v < -0.98 ? -0.98 : v;
    }

    // 3. Raised-cosine phase-aligned crossfade [headStart + period .. headStart + period + xfadeFrames)
    const xfadeDenom = xfadeFrames + 1;
    for (let k = 0; k < xfadeFrames; k++) {
      const tailRel = period + k;
      const tailVal = src[headStart + tailRel] * Math.exp(logRatioPerFrame * tailRel);
      const headVal = src[headStart + k] * Math.exp(logRatioPerFrame * k);
      const alpha = 0.5 - 0.5 * Math.cos((Math.PI * (k + 1)) / xfadeDenom);
      const mixed = (1 - alpha) * tailVal + alpha * headVal;
      dst[headStart + tailRel] = mixed > 0.98 ? 0.98 : mixed < -0.98 ? -0.98 : mixed;
    }
  }

  const result: LoopedSampleResult = {
    buffer: outBuffer,
    loopable: true,
    loopStartSec: (headStart + xfadeFrames) / sr,
    loopEndSec: outLen / sr,
    sustainStartSec: headStart / sr,
    usableOneShotSec
  };
  loopedSampleCache.set(srcBuffer, result);
  return result;
};

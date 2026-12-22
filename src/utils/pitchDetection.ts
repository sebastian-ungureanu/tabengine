export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export interface DetectedPitch {
  frequency: number;
  clarity: number;
  rms: number;
}

export interface PitchInfo {
  noteName: string;
  octave: number;
  noteLabel: string;
  midi: number;
  exactMidi: number;
  cents: number;
  targetFrequency: number;
  frequency: number;
}

export interface StringTargetMatch {
  index: number;
  midi: number;
  noteLabel: string;
  targetFrequency: number;
  centsFromString: number;
}

export const midiToFrequency = (midi: number, referenceA4 = 440): number => {
  return referenceA4 * Math.pow(2, (midi - 69) / 12);
};

export const midiToNoteLabel = (midi: number): string => {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
};

export const frequencyToPitchInfo = (frequency: number, referenceA4 = 440): PitchInfo => {
  const exactMidi = 69 + 12 * Math.log2(frequency / referenceA4);
  const midi = Math.round(exactMidi);
  const cents = (exactMidi - midi) * 100;
  const noteName = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  const targetFrequency = midiToFrequency(midi, referenceA4);

  return {
    noteName,
    octave,
    noteLabel: `${noteName}${octave}`,
    midi,
    exactMidi,
    cents,
    targetFrequency,
    frequency
  };
};

export const findClosestStringTarget = (
  frequency: number,
  stringMidis: number[],
  referenceA4 = 440
): StringTargetMatch | null => {
  if (!Number.isFinite(frequency) || frequency <= 0 || stringMidis.length === 0) {
    return null;
  }

  let bestIndex = -1;
  let bestAbsCents = Number.POSITIVE_INFINITY;
  let bestCents = 0;

  for (let i = 0; i < stringMidis.length; i++) {
    const midi = stringMidis[i];
    const targetFreq = midiToFrequency(midi, referenceA4);
    const cents = 1200 * Math.log2(frequency / targetFreq);
    const absCents = Math.abs(cents);
    if (absCents < bestAbsCents) {
      bestAbsCents = absCents;
      bestCents = cents;
      bestIndex = i;
    }
  }

  if (bestIndex < 0) return null;
  const midi = stringMidis[bestIndex];
  return {
    index: bestIndex,
    midi,
    noteLabel: midiToNoteLabel(midi),
    targetFrequency: midiToFrequency(midi, referenceA4),
    centsFromString: bestCents
  };
};

/**
 * YIN fundamental frequency estimator with cumulative mean normalized difference
 * and parabolic interpolation for sub-sample lag accuracy.
 */
export const detectPitchYin = (
  buffer: Float32Array,
  sampleRate: number,
  minFreq = 30,
  maxFreq = 1400
): DetectedPitch | null => {
  const size = buffer.length;
  if (size < 64 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  let sumSquares = 0;
  for (let i = 0; i < size; i++) {
    const s = buffer[i];
    sumSquares += s * s;
  }
  const rms = Math.sqrt(sumSquares / size);
  if (rms < 0.01) {
    return null;
  }

  const maxLag = Math.min(Math.floor(size / 2), Math.ceil(sampleRate / minFreq));
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  if (maxLag <= minLag + 1) {
    return null;
  }

  const yinBuffer = new Float32Array(maxLag + 1);
  yinBuffer[0] = 1;

  // Step 1 & 2: Squared difference + cumulative mean normalized difference
  const windowLength = Math.floor(size / 2);
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    let diff = 0;
    for (let i = 0; i < windowLength; i++) {
      const delta = buffer[i] - buffer[i + tau];
      diff += delta * delta;
    }
    runningSum += diff;
    yinBuffer[tau] = runningSum > 0 ? (diff * tau) / runningSum : 1;
  }

  // Step 3: Absolute threshold (first local minimum below 0.15)
  const threshold = 0.15;
  let tauEstimate = -1;
  for (let tau = minLag; tau < maxLag; tau++) {
    if (yinBuffer[tau] < threshold) {
      while (tau + 1 < maxLag && yinBuffer[tau + 1] < yinBuffer[tau]) {
        tau += 1;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Fallback: global minimum if still fairly clean (< 0.25)
  if (tauEstimate < 0) {
    let bestTau = -1;
    let bestVal = 0.25;
    for (let tau = minLag; tau < maxLag; tau++) {
      if (yinBuffer[tau] < bestVal) {
        bestVal = yinBuffer[tau];
        bestTau = tau;
      }
    }
    if (bestTau < 0) {
      return null;
    }
    tauEstimate = bestTau;
  }

  const minVal = yinBuffer[tauEstimate];

  // Step 4: Parabolic interpolation around tauEstimate
  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < maxLag) {
    const s0 = yinBuffer[tauEstimate - 1];
    const s1 = yinBuffer[tauEstimate];
    const s2 = yinBuffer[tauEstimate + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-6) {
      betterTau = tauEstimate + (s2 - s0) / denom;
    }
  }

  const frequency = sampleRate / betterTau;
  if (!Number.isFinite(frequency) || frequency < minFreq || frequency > maxFreq) {
    return null;
  }

  return {
    frequency,
    clarity: Math.max(0, Math.min(1, 1 - minVal)),
    rms
  };
};

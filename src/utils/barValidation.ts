import * as alphaTab from '@coderline/alphatab';

export const QUARTER_TICKS = 960;
export const BAR_DURATION_TOLERANCE_TICKS = 4;

export type BarDurationStatus = 'ok' | 'incomplete' | 'overflow';

export interface BarDurationValidation {
  barIndex: number;
  status: BarDurationStatus;
  expectedTicks: number;
  actualTicks: number;
  diffTicks: number;
  numerator: number;
  denominator: number;
  actualBeats: number;
  expectedBeats: number;
  summary: string;
}

const DURATION_TICKS_MAP: Partial<Record<alphaTab.model.Duration, number>> = {
  [alphaTab.model.Duration.QuadrupleWhole]: 15360,
  [alphaTab.model.Duration.DoubleWhole]: 7680,
  [alphaTab.model.Duration.Whole]: 3840,
  [alphaTab.model.Duration.Half]: 1920,
  [alphaTab.model.Duration.Quarter]: 960,
  [alphaTab.model.Duration.Eighth]: 480,
  [alphaTab.model.Duration.Sixteenth]: 240,
  [alphaTab.model.Duration.ThirtySecond]: 120,
  [alphaTab.model.Duration.SixtyFourth]: 60,
  [alphaTab.model.Duration.OneHundredTwentyEighth]: 30,
  [alphaTab.model.Duration.TwoHundredFiftySixth]: 15
};

export const STANDARD_REST_DECOMPOSITION: ReadonlyArray<{
  ticks: number;
  duration: alphaTab.model.Duration;
  dots: number;
}> = [
  { ticks: 3840, duration: alphaTab.model.Duration.Whole, dots: 0 },
  { ticks: 2880, duration: alphaTab.model.Duration.Half, dots: 1 },
  { ticks: 1920, duration: alphaTab.model.Duration.Half, dots: 0 },
  { ticks: 1440, duration: alphaTab.model.Duration.Quarter, dots: 1 },
  { ticks: 960, duration: alphaTab.model.Duration.Quarter, dots: 0 },
  { ticks: 720, duration: alphaTab.model.Duration.Eighth, dots: 1 },
  { ticks: 480, duration: alphaTab.model.Duration.Eighth, dots: 0 },
  { ticks: 360, duration: alphaTab.model.Duration.Sixteenth, dots: 1 },
  { ticks: 240, duration: alphaTab.model.Duration.Sixteenth, dots: 0 },
  { ticks: 120, duration: alphaTab.model.Duration.ThirtySecond, dots: 0 },
  { ticks: 60, duration: alphaTab.model.Duration.SixtyFourth, dots: 0 }
];

export const computeBeatDurationTicks = (beat: alphaTab.model.Beat): number => {
  if (beat.graceType !== alphaTab.model.GraceType.None) {
    return 0;
  }

  if (Number.isFinite(beat.playbackDuration) && beat.playbackDuration > 0) {
    return beat.playbackDuration;
  }

  let ticks = DURATION_TICKS_MAP[beat.duration] ?? QUARTER_TICKS;
  if (beat.dots === 1) {
    ticks = Math.round(ticks * 1.5);
  } else if (beat.dots === 2) {
    ticks = Math.round(ticks * 1.75);
  }

  if (beat.tupletNumerator > 0 && beat.tupletDenominator > 0) {
    ticks = Math.round((ticks * beat.tupletDenominator) / beat.tupletNumerator);
  }

  return ticks;
};

const formatBeatCount = (value: number): string => {
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 0.01) {
    return String(Math.round(rounded));
  }
  return rounded.toFixed(2).replace(/\.?0+$/, '');
};

export const validateBarDuration = (
  bar: alphaTab.model.Bar | null | undefined,
  masterBar: alphaTab.model.MasterBar | null | undefined,
  fallbackBarIndex = 0
): BarDurationValidation => {
  const barIndex = bar?.index ?? masterBar?.index ?? fallbackBarIndex;
  const numerator = masterBar?.timeSignatureNumerator ?? 4;
  const denominator = masterBar?.timeSignatureDenominator ?? 4;
  const expectedTicks = masterBar
    ? masterBar.calculateDuration()
    : Math.round(numerator * (4 / denominator) * QUARTER_TICKS);
  const beatUnitTicks = Math.max(1, (4 / Math.max(1, denominator)) * QUARTER_TICKS);
  const expectedBeats = numerator;

  const voice = bar?.voices[0] ?? null;
  if (
    !voice ||
    voice.beats.length === 0 ||
    (voice.beats.length === 1 && voice.beats[0].isEmpty && voice.beats[0].notes.length === 0)
  ) {
    return {
      barIndex,
      status: 'ok',
      expectedTicks,
      actualTicks: expectedTicks,
      diffTicks: 0,
      numerator,
      denominator,
      actualBeats: expectedBeats,
      expectedBeats,
      summary: `${formatBeatCount(expectedBeats)} / ${formatBeatCount(expectedBeats)} beats · Complete`
    };
  }

  let actualTicks = 0;
  for (let i = 0; i < voice.beats.length; i++) {
    actualTicks += computeBeatDurationTicks(voice.beats[i]);
  }

  const diffTicks = actualTicks - expectedTicks;
  const actualBeats = actualTicks / beatUnitTicks;
  const diffBeats = Math.abs(diffTicks) / beatUnitTicks;

  let status: BarDurationStatus;
  let summary: string;

  if (Math.abs(diffTicks) <= BAR_DURATION_TOLERANCE_TICKS) {
    status = 'ok';
    summary = `${formatBeatCount(expectedBeats)} / ${formatBeatCount(expectedBeats)} beats · Complete`;
  } else if (diffTicks < -BAR_DURATION_TOLERANCE_TICKS) {
    status = 'incomplete';
    const beatWord = Math.abs(diffBeats - 1) < 0.01 ? 'beat' : 'beats';
    summary = `${formatBeatCount(actualBeats)} / ${formatBeatCount(expectedBeats)} beats · Missing ${formatBeatCount(diffBeats)} ${beatWord}`;
  } else {
    status = 'overflow';
    const beatWord = Math.abs(diffBeats - 1) < 0.01 ? 'beat' : 'beats';
    summary = `${formatBeatCount(actualBeats)} / ${formatBeatCount(expectedBeats)} beats · ${formatBeatCount(diffBeats)} ${beatWord} over`;
  }

  return {
    barIndex,
    status,
    expectedTicks,
    actualTicks,
    diffTicks,
    numerator,
    denominator,
    actualBeats,
    expectedBeats,
    summary
  };
};

export const validateStaffBars = (
  staff: alphaTab.model.Staff | null,
  score: alphaTab.model.Score | null
): BarDurationValidation[] => {
  if (!score || score.masterBars.length === 0) return [];

  const results: BarDurationValidation[] = new Array(score.masterBars.length);
  for (let i = 0; i < score.masterBars.length; i++) {
    const bar = staff?.bars[i] ?? null;
    const masterBar = score.masterBars[i];
    results[i] = validateBarDuration(bar, masterBar, i);
  }
  return results;
};

export const createRestBeatsForTicks = (totalTicks: number): alphaTab.model.Beat[] => {
  const beats: alphaTab.model.Beat[] = [];
  let remaining = Math.round(totalTicks);

  for (const spec of STANDARD_REST_DECOMPOSITION) {
    while (remaining >= spec.ticks) {
      const rest = new alphaTab.model.Beat();
      rest.duration = spec.duration;
      rest.dots = spec.dots;
      rest.isEmpty = false;
      beats.push(rest);
      remaining -= spec.ticks;
    }
  }

  if (remaining >= 30) {
    const tiny = new alphaTab.model.Beat();
    tiny.duration = alphaTab.model.Duration.OneHundredTwentyEighth;
    tiny.dots = 0;
    tiny.isEmpty = false;
    beats.push(tiny);
  }

  if (beats.length === 0) {
    const fallback = new alphaTab.model.Beat();
    fallback.duration = alphaTab.model.Duration.Quarter;
    fallback.dots = 0;
    fallback.isEmpty = false;
    beats.push(fallback);
  }

  return beats;
};

export const getLargestDurationFittingTicks = (
  maxTicks: number
): { duration: alphaTab.model.Duration; dots: number; ticks: number } => {
  for (const spec of STANDARD_REST_DECOMPOSITION) {
    if (spec.ticks <= maxTicks + BAR_DURATION_TOLERANCE_TICKS) {
      return spec;
    }
  }
  return { duration: alphaTab.model.Duration.SixtyFourth, dots: 0, ticks: 60 };
};

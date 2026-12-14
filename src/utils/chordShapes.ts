import type * as alphaTab from '@coderline/alphatab';

export interface ChordBarre {
  fret: number;
  fromIndex: number; // 0-based from lowest-pitched string (left)
  toIndex: number;   // 0-based inclusive toward highest-pitched string (right)
}

export interface ChordDiagramShape {
  name: string;
  /** Fret per string from lowest string (left, e.g. 6th E) to highest string (right, e.g. 1st e). -1 = muted, 0 = open. */
  fretsLowToHigh: number[];
  /** 1-based starting fret displayed at the top of the 4-5 fret window. */
  firstFret: number;
  barres: ChordBarre[];
  isFallbackVoicing: boolean;
}

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  'E#': 5,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11
};

type ChordQuality =
  | 'maj'
  | 'min'
  | '5'
  | '7'
  | 'maj7'
  | 'm7'
  | 'sus2'
  | 'sus4'
  | 'dim'
  | 'dim7'
  | 'm7b5'
  | 'aug'
  | '6'
  | 'm6'
  | '9'
  | 'add9';

const OPEN_SHAPES: Record<string, { frets: number[]; barres?: ChordBarre[] }> = {
  // C roots
  '0:maj': { frets: [-1, 3, 2, 0, 1, 0] },
  '0:7': { frets: [-1, 3, 2, 3, 1, 0] },
  '0:maj7': { frets: [-1, 3, 2, 0, 0, 0] },
  '0:add9': { frets: [-1, 3, 2, 0, 3, 0] },
  '0:sus2': { frets: [-1, 3, 0, 0, 1, 3] },
  '0:sus4': { frets: [-1, 3, 3, 0, 1, 1] },
  // D roots
  '2:maj': { frets: [-1, -1, 0, 2, 3, 2] },
  '2:min': { frets: [-1, -1, 0, 2, 3, 1] },
  '2:7': { frets: [-1, -1, 0, 2, 1, 2] },
  '2:maj7': { frets: [-1, -1, 0, 2, 2, 2] },
  '2:m7': { frets: [-1, -1, 0, 2, 1, 1] },
  '2:sus2': { frets: [-1, -1, 0, 2, 3, 0] },
  '2:sus4': { frets: [-1, -1, 0, 2, 3, 3] },
  // E roots
  '4:maj': { frets: [0, 2, 2, 1, 0, 0] },
  '4:min': { frets: [0, 2, 2, 0, 0, 0] },
  '4:7': { frets: [0, 2, 0, 1, 0, 0] },
  '4:maj7': { frets: [0, 2, 1, 1, 0, 0] },
  '4:m7': { frets: [0, 2, 0, 0, 0, 0] },
  '4:5': { frets: [0, 2, 2, -1, -1, -1] },
  '4:sus4': { frets: [0, 2, 2, 2, 0, 0] },
  // F roots
  '5:maj': { frets: [1, 3, 3, 2, 1, 1], barres: [{ fret: 1, fromIndex: 0, toIndex: 5 }] },
  '5:maj7': { frets: [-1, -1, 3, 2, 1, 0] },
  // G roots
  '7:maj': { frets: [3, 2, 0, 0, 0, 3] },
  '7:7': { frets: [3, 2, 0, 0, 0, 1] },
  '7:maj7': { frets: [3, 2, 0, 0, 0, 2] },
  '7:add9': { frets: [3, 0, 0, 2, 0, 3] },
  // A roots
  '9:maj': { frets: [-1, 0, 2, 2, 2, 0] },
  '9:min': { frets: [-1, 0, 2, 2, 1, 0] },
  '9:7': { frets: [-1, 0, 2, 0, 2, 0] },
  '9:maj7': { frets: [-1, 0, 2, 1, 2, 0] },
  '9:m7': { frets: [-1, 0, 2, 0, 1, 0] },
  '9:sus2': { frets: [-1, 0, 2, 2, 0, 0] },
  '9:sus4': { frets: [-1, 0, 2, 2, 3, 0] },
  '9:5': { frets: [-1, 0, 2, 2, -1, -1] },
  '9:add9': { frets: [-1, 0, 2, 4, 2, 0] },
  // B roots
  '11:7': { frets: [-1, 2, 1, 2, 0, 2] },
  '11:min': { frets: [-1, 2, 4, 4, 3, 2], barres: [{ fret: 2, fromIndex: 1, toIndex: 5 }] }
};

const computeWindowFirstFret = (fretsLowToHigh: number[], explicitFirstFret?: number): number => {
  const positive = fretsLowToHigh.filter(f => f > 0);
  if (positive.length === 0) return 1;
  const minFret = Math.min(...positive);
  const maxFret = Math.max(...positive);

  if (explicitFirstFret && explicitFirstFret > 1) {
    if (maxFret <= 4) return 1;
    return explicitFirstFret;
  }

  return maxFret <= 4 ? 1 : minFret;
};

const deriveBarresFromFrets = (fretsLowToHigh: number[], barreFrets: number[]): ChordBarre[] => {
  const barres: ChordBarre[] = [];
  for (const barreFret of barreFrets) {
    if (!Number.isFinite(barreFret) || barreFret <= 0) continue;
    let first = -1;
    let last = -1;
    let hasExact = false;
    for (let i = 0; i < fretsLowToHigh.length; i++) {
      const f = fretsLowToHigh[i];
      if (f === barreFret) {
        hasExact = true;
      }
      if (f >= barreFret) {
        if (first === -1) first = i;
        last = i;
      } else if (first !== -1 && f < barreFret) {
        // Broken barre across muted/open lower-fretted string
        if (hasExact && last > first) {
          barres.push({ fret: barreFret, fromIndex: first, toIndex: last });
        }
        first = -1;
        last = -1;
        hasExact = false;
      }
    }
    if (hasExact && first !== -1 && last > first) {
      barres.push({ fret: barreFret, fromIndex: first, toIndex: last });
    }
  }
  return barres;
};

const parseChordSymbol = (rawName: string): { rootSemitone: number; quality: ChordQuality } | null => {
  const cleaned = rawName
    .trim()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/\([^)]*\)/g, '');

  const match = /^([A-G](?:#|b)?)\s*([^/]*)/.exec(cleaned);
  if (!match) return null;

  const rootStr = match[1];
  const rootSemitone = NOTE_SEMITONES[rootStr];
  if (rootSemitone === undefined) return null;

  const suffix = match[2].trim();
  const lower = suffix.toLowerCase();

  let quality: ChordQuality = 'maj';
  if (suffix === '5') {
    quality = '5';
  } else if (lower.startsWith('m7b5') || lower.startsWith('min7b5') || suffix.startsWith('ø')) {
    quality = 'm7b5';
  } else if (lower.startsWith('dim7') || suffix.startsWith('°7')) {
    quality = 'dim7';
  } else if (lower.startsWith('dim') || suffix.startsWith('°')) {
    quality = 'dim';
  } else if (lower.startsWith('aug') || suffix === '+') {
    quality = 'aug';
  } else if (lower.startsWith('maj7') || lower.startsWith('maj9') || suffix.startsWith('M7') || suffix.startsWith('Δ')) {
    quality = 'maj7';
  } else if (lower.startsWith('m7') || lower.startsWith('min7') || suffix.startsWith('-7')) {
    quality = 'm7';
  } else if (lower.startsWith('m6') || lower.startsWith('min6') || suffix.startsWith('-6')) {
    quality = 'm6';
  } else if (lower.startsWith('add9') || lower.startsWith('add2')) {
    quality = 'add9';
  } else if (lower.startsWith('sus2')) {
    quality = 'sus2';
  } else if (lower.startsWith('sus4') || lower === 'sus') {
    quality = 'sus4';
  } else if (lower.startsWith('m') && !lower.startsWith('maj')) {
    quality = 'min';
  } else if (suffix.startsWith('-')) {
    quality = 'min';
  } else if (lower.startsWith('9')) {
    quality = '9';
  } else if (lower.startsWith('6')) {
    quality = '6';
  } else if (lower.startsWith('7')) {
    quality = '7';
  }

  return { rootSemitone, quality };
};

const buildMovableVoicing = (rootSemitone: number, quality: ChordQuality): { frets: number[]; barres: ChordBarre[] } => {
  // E-string root fret (0..11, where E = 4)
  const eRootFret = (rootSemitone - 4 + 12) % 12;
  // A-string root fret (0..11, where A = 9)
  const aRootFret = (rootSemitone - 9 + 12) % 12;

  // Prefer lower neck position (frets 1..7)
  const useAShape =
    quality === 'sus2' ||
    quality === '9' ||
    quality === 'add9' ||
    quality === 'dim' ||
    quality === 'dim7' ||
    quality === 'm7b5' ||
    (aRootFret >= 1 && aRootFret <= 6 && (eRootFret === 0 || eRootFret > 7));

  if (!useAShape && eRootFret > 0) {
    const f = eRootFret;
    switch (quality) {
      case '5':
        return { frets: [f, f + 2, f + 2, -1, -1, -1], barres: [] };
      case 'min':
        return { frets: [f, f + 2, f + 2, f, f, f], barres: [{ fret: f, fromIndex: 0, toIndex: 5 }] };
      case '7':
        return { frets: [f, f + 2, f, f + 1, f, f], barres: [{ fret: f, fromIndex: 0, toIndex: 5 }] };
      case 'maj7':
        return { frets: [f, -1, f + 1, f + 1, f, -1], barres: [] };
      case 'm7':
        return { frets: [f, f + 2, f, f, f, f], barres: [{ fret: f, fromIndex: 0, toIndex: 5 }] };
      case 'sus4':
        return { frets: [f, f + 2, f + 2, f + 2, f, f], barres: [{ fret: f, fromIndex: 0, toIndex: 5 }] };
      case '6':
        return { frets: [f, -1, f, f + 1, f + 2, -1], barres: [] };
      case 'm6':
        return { frets: [f, -1, f, f, f + 2, -1], barres: [] };
      case 'aug':
        return { frets: [f, -1, f + 2, f + 1, f + 1, -1], barres: [] };
      default:
        return { frets: [f, f + 2, f + 2, f + 1, f, f], barres: [{ fret: f, fromIndex: 0, toIndex: 5 }] };
    }
  }

  const f = aRootFret === 0 ? 12 : aRootFret;
  switch (quality) {
    case '5':
      return { frets: [-1, f, f + 2, f + 2, -1, -1], barres: [] };
    case 'min':
      return { frets: [-1, f, f + 2, f + 2, f + 1, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
    case '7':
      return { frets: [-1, f, f + 2, f, f + 2, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
    case 'maj7':
      return { frets: [-1, f, f + 2, f + 1, f + 2, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
    case 'm7':
      return { frets: [-1, f, f + 2, f, f + 1, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
    case 'sus2':
      return { frets: [-1, f, f + 2, f + 2, f, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
    case 'sus4':
      return { frets: [-1, f, f + 2, f + 2, f + 3, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
    case '9':
    case 'add9': {
      const lowF = f >= 2 ? f : f + 12;
      return { frets: [-1, lowF, lowF - 1, lowF, lowF, lowF], barres: [] };
    }
    case 'm7b5':
      return { frets: [-1, f, f + 1, f, f + 1, -1], barres: [] };
    case 'dim7': {
      const lowF = f >= 2 ? f : f + 12;
      return { frets: [-1, lowF, lowF + 1, lowF - 1, lowF + 1, -1], barres: [] };
    }
    case 'dim':
      return { frets: [-1, f, f + 1, f + 2, f + 1, -1], barres: [] };
    case 'aug': {
      const lowF = f >= 2 ? f : f + 12;
      return { frets: [-1, lowF, lowF - 1, lowF - 2, lowF - 2, -1], barres: [] };
    }
    case '6':
      return { frets: [-1, f, f + 2, f + 2, f + 2, f + 2], barres: [{ fret: f + 2, fromIndex: 2, toIndex: 5 }] };
    case 'm6':
      return { frets: [-1, f, f + 2, f - 1 >= 0 ? f - 1 : f + 2, f + 1, -1], barres: [] };
    default:
      return { frets: [-1, f, f + 2, f + 2, f + 2, f], barres: [{ fret: f, fromIndex: 1, toIndex: 5 }] };
  }
};

export const resolveChordDiagramShape = (
  chordName: string,
  embeddedChord?: alphaTab.model.Chord | null
): ChordDiagramShape | null => {
  const trimmedName = chordName.trim();
  if (!trimmedName) return null;

  if (
    embeddedChord &&
    Array.isArray(embeddedChord.strings) &&
    embeddedChord.strings.length >= 4 &&
    embeddedChord.strings.some(fret => Number.isFinite(fret) && fret >= 0)
  ) {
    // alphaTab Chord.strings goes from highest string (1) to lowest string (N).
    const fretsLowToHigh = [...embeddedChord.strings]
      .reverse()
      .map(fret => (Number.isFinite(fret) && fret >= 0 ? Math.round(fret) : -1));
    const firstFret = computeWindowFirstFret(fretsLowToHigh, embeddedChord.firstFret);
    const barres = deriveBarresFromFrets(fretsLowToHigh, embeddedChord.barreFrets ?? []);
    return {
      name: trimmedName,
      fretsLowToHigh,
      firstFret,
      barres,
      isFallbackVoicing: false
    };
  }

  const parsed = parseChordSymbol(trimmedName);
  if (!parsed) return null;

  const openMatch = OPEN_SHAPES[`${parsed.rootSemitone}:${parsed.quality}`];
  if (openMatch) {
    return {
      name: trimmedName,
      fretsLowToHigh: [...openMatch.frets],
      firstFret: computeWindowFirstFret(openMatch.frets),
      barres: openMatch.barres ? [...openMatch.barres] : [],
      isFallbackVoicing: true
    };
  }

  const movable = buildMovableVoicing(parsed.rootSemitone, parsed.quality);
  return {
    name: trimmedName,
    fretsLowToHigh: movable.frets,
    firstFret: computeWindowFirstFret(movable.frets),
    barres: movable.barres,
    isFallbackVoicing: true
  };
};

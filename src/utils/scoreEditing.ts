import * as alphaTab from '@coderline/alphatab';
import {
  BAR_DURATION_TOLERANCE_TICKS,
  computeBeatDurationTicks,
  createRestBeatsForTicks,
  getLargestDurationFittingTicks
} from './barValidation';
import { applyClipboardBarToTarget, serializeBeatForClipboard } from './scoreHistory';

/* ---------------- Structural Bar / MasterBar Operations ---------------- */

const reindexMasterBars = (score: alphaTab.model.Score) => {
  for (let i = 0; i < score.masterBars.length; i++) {
    const mb = score.masterBars[i];
    mb.index = i;
    mb.score = score;
    mb.previousMasterBar = i > 0 ? score.masterBars[i - 1] : null;
    mb.nextMasterBar = i + 1 < score.masterBars.length ? score.masterBars[i + 1] : null;
  }
};

const reindexStaffBars = (staff: alphaTab.model.Staff) => {
  for (let i = 0; i < staff.bars.length; i++) {
    const bar = staff.bars[i];
    bar.index = i;
    bar.staff = staff;
    bar.previousBar = i > 0 ? staff.bars[i - 1] : null;
    bar.nextBar = i + 1 < staff.bars.length ? staff.bars[i + 1] : null;
  }
};

export const insertBarInScore = (
  score: alphaTab.model.Score,
  referenceBarIndex: number,
  position: 'before' | 'after'
): number => {
  const total = score.masterBars.length;
  const clampedRef = Math.max(0, Math.min(Math.max(0, total - 1), referenceBarIndex));
  const refMasterBar = score.masterBars[clampedRef] ?? null;
  const insertIndex = total === 0 ? 0 : position === 'before' ? clampedRef : clampedRef + 1;

  const newMasterBar = new alphaTab.model.MasterBar();
  newMasterBar.timeSignatureNumerator = refMasterBar?.timeSignatureNumerator ?? 4;
  newMasterBar.timeSignatureDenominator = refMasterBar?.timeSignatureDenominator ?? 4;
  newMasterBar.tripletFeel = refMasterBar?.tripletFeel ?? alphaTab.model.TripletFeel.NoTripletFeel;

  score.masterBars.splice(insertIndex, 0, newMasterBar);
  reindexMasterBars(score);

  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const refBar = staff.bars[clampedRef] ?? staff.bars[0] ?? null;
      const newBar = new alphaTab.model.Bar();
      if (refBar) {
        newBar.clef = refBar.clef;
        newBar.clefOttava = refBar.clefOttava;
        newBar.keySignature = refBar.keySignature;
        newBar.keySignatureType = refBar.keySignatureType;
      }
      const voice = new alphaTab.model.Voice();
      const restBeats = createRestBeatsForTicks(newMasterBar.calculateDuration());
      for (const restBeat of restBeats) {
        voice.addBeat(restBeat);
      }
      newBar.addVoice(voice);

      staff.bars.splice(insertIndex, 0, newBar);
      reindexStaffBars(staff);
    }
  }

  score.rebuildRepeatGroups();
  return insertIndex;
};

export const duplicateBarInScore = (
  score: alphaTab.model.Score,
  barIndex: number,
  clearNoteLinksFn: (note: alphaTab.model.Note) => void
): number => {
  if (score.masterBars.length === 0) return 0;
  const clamped = Math.max(0, Math.min(score.masterBars.length - 1, barIndex));

  // Snapshot source beats per track/staff before splicing
  const trackStaffSnapshots: Array<Array<ReturnType<typeof serializeBeatForClipboard>[]>> = score.tracks.map(track =>
    track.staves.map(staff => {
      const srcBar = staff.bars[clamped];
      const srcVoice = srcBar?.voices[0];
      return srcVoice ? srcVoice.beats.map(serializeBeatForClipboard) : [];
    })
  );

  const insertIndex = insertBarInScore(score, clamped, 'after');
  const srcMb = score.masterBars[clamped];
  const dstMb = score.masterBars[insertIndex];
  if (srcMb && dstMb) {
    dstMb.timeSignatureNumerator = srcMb.timeSignatureNumerator;
    dstMb.timeSignatureDenominator = srcMb.timeSignatureDenominator;
    dstMb.tripletFeel = srcMb.tripletFeel;
  }

  score.tracks.forEach((track, tIdx) => {
    track.staves.forEach((staff, sIdx) => {
      const dstBar = staff.bars[insertIndex];
      const beatsSnapshot = trackStaffSnapshots[tIdx]?.[sIdx] ?? [];
      if (dstBar && beatsSnapshot.length > 0) {
        applyClipboardBarToTarget(beatsSnapshot, dstBar, clearNoteLinksFn);
      }
    });
  });

  score.rebuildRepeatGroups();
  return insertIndex;
};

export const deleteBarFromScore = (
  score: alphaTab.model.Score,
  barIndex: number,
  clearNoteLinksFn: (note: alphaTab.model.Note) => void
): number => {
  if (score.masterBars.length <= 1) return 0;
  const clamped = Math.max(0, Math.min(score.masterBars.length - 1, barIndex));

  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const targetBar = staff.bars[clamped];
      if (targetBar) {
        for (const voice of targetBar.voices) {
          for (const beat of [...voice.beats]) {
            for (const note of [...beat.notes]) {
              clearNoteLinksFn(note);
              beat.removeNote(note);
            }
          }
        }
        staff.bars.splice(clamped, 1);
        reindexStaffBars(staff);
      }
    }
  }

  score.masterBars.splice(clamped, 1);
  reindexMasterBars(score);
  score.rebuildRepeatGroups();

  return Math.min(clamped, score.masterBars.length - 1);
};

export const updateBarTimeSignature = (
  score: alphaTab.model.Score,
  barIndex: number,
  numerator: number,
  denominator: number,
  propagateUntilChange = true
): void => {
  const target = score.masterBars[barIndex];
  if (!target) return;

  const clampedNum = Math.max(1, Math.min(32, Math.round(numerator)));
  const validDenoms = [1, 2, 4, 8, 16, 32];
  const clampedDen = validDenoms.includes(denominator) ? denominator : 4;

  const prevNum = target.timeSignatureNumerator;
  const prevDen = target.timeSignatureDenominator;

  target.timeSignatureNumerator = clampedNum;
  target.timeSignatureDenominator = clampedDen;
  target.timeSignatureCommon = false;

  if (propagateUntilChange) {
    for (let i = barIndex + 1; i < score.masterBars.length; i++) {
      const mb = score.masterBars[i];
      if (mb.timeSignatureNumerator !== prevNum || mb.timeSignatureDenominator !== prevDen) {
        break;
      }
      mb.timeSignatureNumerator = clampedNum;
      mb.timeSignatureDenominator = clampedDen;
      mb.timeSignatureCommon = false;
    }
  }
};

export const KEY_SIGNATURE_OPTIONS: ReadonlyArray<{
  value: alphaTab.model.KeySignature;
  majorLabel: string;
  minorLabel: string;
  signsLabel: string;
}> = [
  { value: alphaTab.model.KeySignature.Cb, majorLabel: 'Cb Major', minorLabel: 'Ab Minor', signsLabel: '7b' },
  { value: alphaTab.model.KeySignature.Gb, majorLabel: 'Gb Major', minorLabel: 'Eb Minor', signsLabel: '6b' },
  { value: alphaTab.model.KeySignature.Db, majorLabel: 'Db Major', minorLabel: 'Bb Minor', signsLabel: '5b' },
  { value: alphaTab.model.KeySignature.Ab, majorLabel: 'Ab Major', minorLabel: 'F Minor', signsLabel: '4b' },
  { value: alphaTab.model.KeySignature.Eb, majorLabel: 'Eb Major', minorLabel: 'C Minor', signsLabel: '3b' },
  { value: alphaTab.model.KeySignature.Bb, majorLabel: 'Bb Major', minorLabel: 'G Minor', signsLabel: '2b' },
  { value: alphaTab.model.KeySignature.F, majorLabel: 'F Major', minorLabel: 'D Minor', signsLabel: '1b' },
  { value: alphaTab.model.KeySignature.C, majorLabel: 'C Major', minorLabel: 'A Minor', signsLabel: '0' },
  { value: alphaTab.model.KeySignature.G, majorLabel: 'G Major', minorLabel: 'E Minor', signsLabel: '1#' },
  { value: alphaTab.model.KeySignature.D, majorLabel: 'D Major', minorLabel: 'B Minor', signsLabel: '2#' },
  { value: alphaTab.model.KeySignature.A, majorLabel: 'A Major', minorLabel: 'F# Minor', signsLabel: '3#' },
  { value: alphaTab.model.KeySignature.E, majorLabel: 'E Major', minorLabel: 'C# Minor', signsLabel: '4#' },
  { value: alphaTab.model.KeySignature.B, majorLabel: 'B Major', minorLabel: 'G# Minor', signsLabel: '5#' },
  { value: alphaTab.model.KeySignature.FSharp, majorLabel: 'F# Major', minorLabel: 'D# Minor', signsLabel: '6#' },
  { value: alphaTab.model.KeySignature.CSharp, majorLabel: 'C# Major', minorLabel: 'A# Minor', signsLabel: '7#' }
];

export const updateBarKeySignature = (
  score: alphaTab.model.Score,
  barIndex: number,
  keySignature: alphaTab.model.KeySignature,
  keySignatureType: alphaTab.model.KeySignatureType,
  propagateUntilChange = true
): void => {
  for (const track of score.tracks) {
    for (const staff of track.staves) {
      const targetBar = staff.bars[barIndex];
      if (!targetBar) continue;
      const prevKey = targetBar.keySignature;
      const prevType = targetBar.keySignatureType;
      targetBar.keySignature = keySignature;
      targetBar.keySignatureType = keySignatureType;

      if (propagateUntilChange) {
        for (let i = barIndex + 1; i < staff.bars.length; i++) {
          const nextBar = staff.bars[i];
          if (nextBar.keySignature !== prevKey || nextBar.keySignatureType !== prevType) {
            break;
          }
          nextBar.keySignature = keySignature;
          nextBar.keySignatureType = keySignatureType;
        }
      }
    }
  }
};

export const getBarTempoAutomationValue = (masterBar: alphaTab.model.MasterBar | null): number | null => {
  if (!masterBar) return null;
  const tempoAuto = masterBar.tempoAutomations.find(
    a => a.type === alphaTab.model.AutomationType.Tempo
  );
  return tempoAuto ? Math.round(tempoAuto.value) : null;
};

export const updateBarTempoAutomation = (
  score: alphaTab.model.Score,
  barIndex: number,
  bpm: number | null
): void => {
  const masterBar = score.masterBars[barIndex];
  if (!masterBar) return;

  masterBar.tempoAutomations = masterBar.tempoAutomations.filter(
    a => a.type !== alphaTab.model.AutomationType.Tempo
  );

  if (bpm !== null && Number.isFinite(bpm)) {
    const clampedBpm = Math.max(30, Math.min(300, Math.round(bpm)));
    const auto = alphaTab.model.Automation.buildTempoAutomation(false, 0, clampedBpm, 2, true);
    masterBar.tempoAutomations.unshift(auto);
  }
};

export const SECTION_PRESETS: ReadonlyArray<{ marker: string; text: string }> = [
  { marker: 'A', text: 'Intro' },
  { marker: 'B', text: 'Verse' },
  { marker: 'C', text: 'Pre-Chorus' },
  { marker: 'D', text: 'Chorus' },
  { marker: 'E', text: 'Solo' },
  { marker: 'F', text: 'Bridge' },
  { marker: 'G', text: 'Outro' }
];

export const updateBarSection = (
  score: alphaTab.model.Score,
  barIndex: number,
  text: string,
  marker = ''
): void => {
  const masterBar = score.masterBars[barIndex];
  if (!masterBar) return;

  const trimmedText = text.trim();
  const trimmedMarker = marker.trim();
  if (!trimmedText && !trimmedMarker) {
    masterBar.section = null;
    return;
  }

  const section = new alphaTab.model.Section();
  section.marker = trimmedMarker;
  section.text = trimmedText;
  masterBar.section = section;
};

export const updateBarRepeats = (
  score: alphaTab.model.Score,
  barIndex: number,
  updates: {
    isRepeatStart?: boolean;
    repeatCount?: number;
    alternateEndings?: number;
  }
): void => {
  const masterBar = score.masterBars[barIndex];
  if (!masterBar) return;

  if (updates.isRepeatStart !== undefined) {
    masterBar.isRepeatStart = updates.isRepeatStart;
  }
  if (updates.repeatCount !== undefined) {
    masterBar.repeatCount = Math.max(0, Math.min(16, Math.round(updates.repeatCount)));
  }
  if (updates.alternateEndings !== undefined) {
    masterBar.alternateEndings = Math.max(0, Math.min(255, Math.round(updates.alternateEndings)));
  }

  score.rebuildRepeatGroups();
};

/* ---------------- Bend Presets & Custom Curve Helpers ---------------- */

export interface BendPresetOption {
  id: string;
  label: string;
  bendType: alphaTab.model.BendType;
  points: ReadonlyArray<{ offset: number; value: number }>;
}

/** In alphaTab BendPoint, offset is 0..60 across the beat, and value is in quarter-tones (4 = 1 full step, 2 = 1/2 step). */
export const BEND_PRESETS: readonly BendPresetOption[] = [
  {
    id: 'half',
    label: '½ Step',
    bendType: alphaTab.model.BendType.Bend,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: 2 }
    ]
  },
  {
    id: 'full',
    label: 'Full (1)',
    bendType: alphaTab.model.BendType.Bend,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: 4 }
    ]
  },
  {
    id: 'one-half',
    label: '1½ Steps',
    bendType: alphaTab.model.BendType.Bend,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: 6 }
    ]
  },
  {
    id: 'two',
    label: '2 Steps',
    bendType: alphaTab.model.BendType.Bend,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: 8 }
    ]
  },
  {
    id: 'bend-release-full',
    label: 'Bend & Rel (1)',
    bendType: alphaTab.model.BendType.BendRelease,
    points: [
      { offset: 0, value: 0 },
      { offset: 30, value: 4 },
      { offset: 30, value: 4 },
      { offset: 60, value: 0 }
    ]
  },
  {
    id: 'bend-release-half',
    label: 'Bend & Rel (½)',
    bendType: alphaTab.model.BendType.BendRelease,
    points: [
      { offset: 0, value: 0 },
      { offset: 30, value: 2 },
      { offset: 30, value: 2 },
      { offset: 60, value: 0 }
    ]
  },
  {
    id: 'prebend-full',
    label: 'Pre-bend (1)',
    bendType: alphaTab.model.BendType.Prebend,
    points: [
      { offset: 0, value: 4 },
      { offset: 60, value: 4 }
    ]
  },
  {
    id: 'prebend-release-full',
    label: 'Pre-bend & Rel',
    bendType: alphaTab.model.BendType.PrebendRelease,
    points: [
      { offset: 0, value: 4 },
      { offset: 60, value: 0 }
    ]
  }
];

export const applyBendPointsToNote = (
  note: alphaTab.model.Note,
  points: ReadonlyArray<{ offset: number; value: number }>,
  bendType: alphaTab.model.BendType = alphaTab.model.BendType.Custom
): void => {
  const hasNonZero = points.some(p => p.value > 0);
  if (!hasNonZero || points.length < 2) {
    note.bendType = alphaTab.model.BendType.None;
    note.bendPoints = null;
    note.maxBendPoint = null;
    return;
  }

  const sorted = [...points]
    .map(p => ({
      offset: Math.max(0, Math.min(60, Math.round(p.offset))),
      value: Math.max(0, Math.min(12, Math.round(p.value)))
    }))
    .sort((a, b) => a.offset - b.offset);

  // alphaTab's TabBendGlyph._createRenderingPoints reads bendPoints[0], [1], and [3] for BendRelease.
  // Ensure BendRelease always carries the canonical 4-point shape [origin, peak, peak, release].
  if (bendType === alphaTab.model.BendType.BendRelease && sorted.length === 3) {
    sorted.splice(1, 0, { offset: sorted[1].offset, value: sorted[1].value });
  }

  note.bendType = bendType;
  note.bendStyle = alphaTab.model.BendStyle.Default;
  note.bendPoints = [];
  let maxPt: alphaTab.model.BendPoint | null = null;
  for (const pt of sorted) {
    const bp = new alphaTab.model.BendPoint(pt.offset, pt.value);
    note.addBendPoint(bp);
    if (!maxPt || bp.value > maxPt.value) {
      maxPt = bp;
    }
  }
  note.maxBendPoint = maxPt;
};

/* ---------------- Percussion / Drum Kit & Keyboard Helpers ---------------- */

export interface DrumPadDefinition {
  id: string;
  label: string;
  shortLabel: string;
  group: 'Drums' | 'Cymbals';
  /** Built-in GP7 articulation ID (also matches General MIDI drum key for standard pieces) */
  gp7ArticulationId: number;
  midiKey: number;
}

export const STANDARD_DRUM_PADS: readonly DrumPadDefinition[] = [
  { id: 'kick', label: 'Kick Drum', shortLabel: 'Kick', group: 'Drums', gp7ArticulationId: 36, midiKey: 36 },
  { id: 'snare', label: 'Snare Hit', shortLabel: 'Snare', group: 'Drums', gp7ArticulationId: 38, midiKey: 38 },
  { id: 'sidestick', label: 'Side Stick', shortLabel: 'Stick', group: 'Drums', gp7ArticulationId: 37, midiKey: 37 },
  { id: 'rimshot', label: 'Snare Rim Shot', shortLabel: 'Rim', group: 'Drums', gp7ArticulationId: 91, midiKey: 40 },
  { id: 'tom-high', label: 'High Tom', shortLabel: 'Hi Tom', group: 'Drums', gp7ArticulationId: 48, midiKey: 48 },
  { id: 'tom-mid', label: 'Mid Tom', shortLabel: 'Mid Tom', group: 'Drums', gp7ArticulationId: 47, midiKey: 47 },
  { id: 'tom-low', label: 'Low Tom', shortLabel: 'Lo Tom', group: 'Drums', gp7ArticulationId: 45, midiKey: 45 },
  { id: 'tom-floor', label: 'Floor Tom', shortLabel: 'Flr Tom', group: 'Drums', gp7ArticulationId: 41, midiKey: 41 },
  { id: 'hh-closed', label: 'Closed Hi-Hat', shortLabel: 'HH Cls', group: 'Cymbals', gp7ArticulationId: 42, midiKey: 42 },
  { id: 'hh-open', label: 'Open Hi-Hat', shortLabel: 'HH Opn', group: 'Cymbals', gp7ArticulationId: 46, midiKey: 46 },
  { id: 'hh-pedal', label: 'Pedal Hi-Hat', shortLabel: 'HH Ped', group: 'Cymbals', gp7ArticulationId: 44, midiKey: 44 },
  { id: 'crash-1', label: 'Crash High', shortLabel: 'Crash 1', group: 'Cymbals', gp7ArticulationId: 49, midiKey: 49 },
  { id: 'crash-2', label: 'Crash Medium', shortLabel: 'Crash 2', group: 'Cymbals', gp7ArticulationId: 57, midiKey: 57 },
  { id: 'ride', label: 'Ride Middle', shortLabel: 'Ride', group: 'Cymbals', gp7ArticulationId: 51, midiKey: 51 },
  { id: 'ride-bell', label: 'Ride Bell', shortLabel: 'Bell', group: 'Cymbals', gp7ArticulationId: 53, midiKey: 53 },
  { id: 'china', label: 'China Cymbal', shortLabel: 'China', group: 'Cymbals', gp7ArticulationId: 52, midiKey: 52 }
];

export const resolveDrumArticulationForTrack = (
  track: alphaTab.model.Track,
  pad: DrumPadDefinition
): number => {
  if (track.percussionArticulations.length > 0) {
    const matchIndex = track.percussionArticulations.findIndex(
      art => art.outputMidiNumber === pad.midiKey || art.id === pad.gp7ArticulationId
    );
    if (matchIndex >= 0) {
      return matchIndex;
    }
  }
  return pad.gp7ArticulationId;
};

export const findDrumNoteOnBeat = (
  beat: alphaTab.model.Beat,
  pad: DrumPadDefinition
): alphaTab.model.Note | null => {
  const track = beat.voice.bar.staff.track;
  const resolvedArt = resolveDrumArticulationForTrack(track, pad);

  for (const note of beat.notes) {
    if (note.percussionArticulation === resolvedArt) return note;
    if (
      note.percussionArticulation >= 0 &&
      note.percussionArticulation < track.percussionArticulations.length
    ) {
      const art = track.percussionArticulations[note.percussionArticulation];
      if (art && art.outputMidiNumber === pad.midiKey) return note;
    }
  }
  return null;
};

export const toggleDrumPadOnBeat = (
  beat: alphaTab.model.Beat,
  pad: DrumPadDefinition
): alphaTab.model.Note | null => {
  const existing = findDrumNoteOnBeat(beat, pad);
  if (existing) {
    beat.removeNote(existing);
    beat.notes.forEach((n, idx) => {
      n.index = idx;
    });
    return beat.notes[0] ?? null;
  }

  const track = beat.voice.bar.staff.track;
  const artIndex = resolveDrumArticulationForTrack(track, pad);
  const note = new alphaTab.model.Note();
  note.percussionArticulation = artIndex;
  note.string = NaN;
  note.fret = NaN;
  note.octave = NaN;
  note.tone = NaN;
  beat.isEmpty = false;
  beat.addNote(note);
  return note;
};

export const togglePitchedNoteOnBeat = (
  beat: alphaTab.model.Beat,
  octave: number,
  tone: number
): alphaTab.model.Note | null => {
  const clampedOctave = Math.max(1, Math.min(8, Math.round(octave)));
  const clampedTone = ((Math.round(tone) % 12) + 12) % 12;

  const existing = beat.notes.find(
    n => n.octave === clampedOctave && n.tone === clampedTone
  );
  if (existing) {
    beat.removeNote(existing);
    beat.notes.forEach((n, idx) => {
      n.index = idx;
    });
    return beat.notes[0] ?? null;
  }

  const note = new alphaTab.model.Note();
  note.octave = clampedOctave;
  note.tone = clampedTone;
  note.string = NaN;
  note.fret = NaN;
  note.percussionArticulation = NaN;
  beat.isEmpty = false;
  beat.addNote(note);
  return note;
};

/* ---------------- Bar Duration Auto-Fix Helpers ---------------- */

export const fillBarWithRests = (
  bar: alphaTab.model.Bar,
  expectedTicks: number
): boolean => {
  let voice = bar.voices[0];
  if (!voice) {
    voice = new alphaTab.model.Voice();
    bar.addVoice(voice);
  }

  let actualTicks = 0;
  for (let i = 0; i < voice.beats.length; i++) {
    actualTicks += computeBeatDurationTicks(voice.beats[i]);
  }

  if (
    voice.beats.length === 1 &&
    voice.beats[0].isEmpty &&
    voice.beats[0].notes.length === 0
  ) {
    return false;
  }

  const missingTicks = expectedTicks - actualTicks;
  if (missingTicks <= BAR_DURATION_TOLERANCE_TICKS) {
    return false;
  }

  const rests = createRestBeatsForTicks(missingTicks);
  for (const rest of rests) {
    voice.addBeat(rest);
  }
  voice.beats.forEach((b, idx) => {
    b.index = idx;
    b.tupletGroup = null;
  });
  return true;
};

export const trimExcessBeatsFromBar = (
  bar: alphaTab.model.Bar,
  expectedTicks: number,
  clearNoteLinksFn: (note: alphaTab.model.Note) => void
): boolean => {
  const voice = bar.voices[0];
  if (!voice || voice.beats.length === 0) return false;

  const getTotalTicks = () => {
    let sum = 0;
    for (let i = 0; i < voice.beats.length; i++) {
      sum += computeBeatDurationTicks(voice.beats[i]);
    }
    return sum;
  };

  let total = getTotalTicks();
  if (total <= expectedTicks + BAR_DURATION_TOLERANCE_TICKS) {
    return false;
  }

  while (voice.beats.length > 1 && total > expectedTicks + BAR_DURATION_TOLERANCE_TICKS) {
    const removed = voice.beats.pop();
    if (!removed) break;
    for (const note of [...removed.notes]) {
      clearNoteLinksFn(note);
      removed.removeNote(note);
    }
    total = getTotalTicks();
  }

  if (voice.beats.length === 1 && total > expectedTicks + BAR_DURATION_TOLERANCE_TICKS) {
    const onlyBeat = voice.beats[0];
    const fitting = getLargestDurationFittingTicks(expectedTicks);
    onlyBeat.duration = fitting.duration;
    onlyBeat.dots = fitting.dots;
    onlyBeat.tupletNumerator = -1;
    onlyBeat.tupletDenominator = -1;
    onlyBeat.tupletGroup = null;
    total = fitting.ticks;
  }

  const remainingTicks = expectedTicks - total;
  if (remainingTicks > BAR_DURATION_TOLERANCE_TICKS) {
    const rests = createRestBeatsForTicks(remainingTicks);
    for (const rest of rests) {
      voice.addBeat(rest);
    }
  }

  voice.beats.forEach((b, idx) => {
    b.index = idx;
    b.tupletGroup = null;
  });
  return true;
};

/* ---------------- Beat-Level Dynamics & Expression Helpers ---------------- */

export const DYNAMIC_OPTIONS: ReadonlyArray<{
  value: alphaTab.model.DynamicValue;
  label: string;
  title: string;
}> = [
  { value: alphaTab.model.DynamicValue.PPP, label: 'ppp', title: 'Pianississimo (very very soft)' },
  { value: alphaTab.model.DynamicValue.PP, label: 'pp', title: 'Pianissimo (very soft)' },
  { value: alphaTab.model.DynamicValue.P, label: 'p', title: 'Piano (soft)' },
  { value: alphaTab.model.DynamicValue.MP, label: 'mp', title: 'Mezzo-piano (moderately soft)' },
  { value: alphaTab.model.DynamicValue.MF, label: 'mf', title: 'Mezzo-forte (moderately loud)' },
  { value: alphaTab.model.DynamicValue.F, label: 'f', title: 'Forte (loud)' },
  { value: alphaTab.model.DynamicValue.FF, label: 'ff', title: 'Fortissimo (very loud)' },
  { value: alphaTab.model.DynamicValue.FFF, label: 'fff', title: 'Fortississimo (very very loud)' }
];

export interface WhammyPresetOption {
  id: string;
  label: string;
  whammyType: alphaTab.model.WhammyType;
  points: ReadonlyArray<{ offset: number; value: number }>;
}

/** Whammy point offset is 0..60 across the beat; value is in quarter-tones (-8 = dive 2 steps, +4 = scoop 1 step). */
export const WHAMMY_PRESETS: readonly WhammyPresetOption[] = [
  {
    id: 'dive-full',
    label: 'Dive -1',
    whammyType: alphaTab.model.WhammyType.Dive,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: -4 }
    ]
  },
  {
    id: 'dive-two',
    label: 'Dive -2',
    whammyType: alphaTab.model.WhammyType.Dive,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: -8 }
    ]
  },
  {
    id: 'dip-half',
    label: 'Dip -½',
    whammyType: alphaTab.model.WhammyType.Dip,
    points: [
      { offset: 0, value: 0 },
      { offset: 30, value: -2 },
      { offset: 60, value: 0 }
    ]
  },
  {
    id: 'dip-full',
    label: 'Dip -1',
    whammyType: alphaTab.model.WhammyType.Dip,
    points: [
      { offset: 0, value: 0 },
      { offset: 30, value: -4 },
      { offset: 60, value: 0 }
    ]
  },
  {
    id: 'predive-full',
    label: 'Pre-dive',
    whammyType: alphaTab.model.WhammyType.Predive,
    points: [
      { offset: 0, value: -4 },
      { offset: 60, value: 0 }
    ]
  },
  {
    id: 'scoop-full',
    label: 'Scoop +1',
    whammyType: alphaTab.model.WhammyType.Dive,
    points: [
      { offset: 0, value: 0 },
      { offset: 60, value: 4 }
    ]
  }
];

export const applyDynamicsToBeat = (
  beat: alphaTab.model.Beat,
  dynamics: alphaTab.model.DynamicValue
): void => {
  beat.dynamics = dynamics;
  beat.showDynamics = true;
  for (const note of beat.notes) {
    note.dynamics = dynamics;
  }
};

export const applyWhammyPointsToBeat = (
  beat: alphaTab.model.Beat,
  points: ReadonlyArray<{ offset: number; value: number }>,
  whammyType: alphaTab.model.WhammyType = alphaTab.model.WhammyType.Custom
): void => {
  const hasNonZero = points.some(p => p.value !== 0);
  if (!hasNonZero || points.length < 2) {
    beat.whammyBarType = alphaTab.model.WhammyType.None;
    beat.whammyBarPoints = null;
    beat.maxWhammyPoint = null;
    beat.minWhammyPoint = null;
    return;
  }

  const sorted = [...points]
    .map(p => ({
      offset: Math.max(0, Math.min(60, Math.round(p.offset))),
      value: Math.max(-12, Math.min(8, Math.round(p.value)))
    }))
    .sort((a, b) => a.offset - b.offset);

  beat.whammyBarType = whammyType;
  beat.whammyBarPoints = [];
  let maxPt: alphaTab.model.BendPoint | null = null;
  let minPt: alphaTab.model.BendPoint | null = null;
  for (const pt of sorted) {
    const bp = new alphaTab.model.BendPoint(pt.offset, pt.value);
    beat.addWhammyBarPoint(bp);
    if (!maxPt || bp.value > maxPt.value) maxPt = bp;
    if (!minPt || bp.value < minPt.value) minPt = bp;
  }
  beat.maxWhammyPoint = maxPt;
  beat.minWhammyPoint = minPt;
};

export const applyTremoloToBeat = (
  beat: alphaTab.model.Beat,
  marks: number,
  style: alphaTab.model.TremoloPickingStyle = alphaTab.model.TremoloPickingStyle.Default
): void => {
  if (marks <= 0) {
    beat.tremoloPicking = undefined;
    return;
  }
  const effect = new alphaTab.model.TremoloPickingEffect();
  effect.marks = Math.max(1, Math.min(3, Math.round(marks)));
  effect.style = style;
  beat.tremoloPicking = effect;
};

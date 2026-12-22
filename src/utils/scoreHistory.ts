import * as alphaTab from '@coderline/alphatab';
import type { TrackSettings } from '../components/TimelineView';

export interface SerializedSelectionCursor {
  trackIndex: number;
  staffIndex: number;
  barIndex: number;
  voiceIndex: number;
  beatIndex: number;
  string: number | null;
  noteIndex: number | null;
}

export type SerializedScoreSnapshot = Map<string, unknown> | unknown;

export interface ScoreHistoryEntry {
  label: string;
  serializedScore: SerializedScoreSnapshot;
  trackOrder: number[];
  activeTracks: number[];
  focusedTrackIndex: number | null;
  trackSettings: Record<number, TrackSettings>;
  cursor: SerializedSelectionCursor | null;
  tickPosition: number;
  timestamp: number;
  mergeKey?: string;
}

export const MAX_HISTORY_ENTRIES = 50;
export const HISTORY_MERGE_WINDOW_MS = 750;

export const serializeSelectionCursor = (
  beat: alphaTab.model.Beat | null,
  note: alphaTab.model.Note | null,
  cellString: number | null
): SerializedSelectionCursor | null => {
  const targetBeat = beat ?? note?.beat ?? null;
  if (!targetBeat) return null;

  const voice = targetBeat.voice;
  const bar = voice.bar;
  const staff = bar.staff;
  const track = staff.track;
  const noteIdx = note ? targetBeat.notes.indexOf(note) : -1;

  return {
    trackIndex: track.index,
    staffIndex: staff.index,
    barIndex: bar.index,
    voiceIndex: voice.index,
    beatIndex: targetBeat.index,
    string: cellString,
    noteIndex: noteIdx >= 0 ? noteIdx : null
  };
};

export const resolveSelectionCursor = (
  score: alphaTab.model.Score,
  cursor: SerializedSelectionCursor | null
): {
  beat: alphaTab.model.Beat | null;
  note: alphaTab.model.Note | null;
  string: number | null;
} => {
  if (!cursor) {
    return { beat: null, note: null, string: null };
  }

  const track = score.tracks[cursor.trackIndex] ?? score.tracks[0];
  if (!track) return { beat: null, note: null, string: null };

  const staff = track.staves[cursor.staffIndex] ?? track.staves[0];
  if (!staff || staff.bars.length === 0) return { beat: null, note: null, string: null };

  const bar = staff.bars[Math.min(cursor.barIndex, staff.bars.length - 1)];
  const voice = bar?.voices[cursor.voiceIndex] ?? bar?.voices[0];
  if (!voice || voice.beats.length === 0) return { beat: null, note: null, string: null };

  const beat = voice.beats[Math.min(cursor.beatIndex, voice.beats.length - 1)] ?? null;
  if (!beat) return { beat: null, note: null, string: null };

  const isEditableStringed = staff.isStringed && !staff.isPercussion && staff.tuning.length > 0;
  if (isEditableStringed && cursor.string !== null) {
    const clampedString = Math.max(1, Math.min(staff.tuning.length, cursor.string));
    const note = beat.notes.find(n => n.string === clampedString) ?? null;
    return { beat, note, string: clampedString };
  }

  const note =
    cursor.noteIndex !== null && cursor.noteIndex >= 0 && cursor.noteIndex < beat.notes.length
      ? beat.notes[cursor.noteIndex]
      : beat.notes[0] ?? null;

  return { beat, note, string: null };
};

export const serializeScoreCleanly = (
  score: alphaTab.model.Score,
  temporarilyStripStyles?: () => () => void
): SerializedScoreSnapshot => {
  const restoreStyles = temporarilyStripStyles ? temporarilyStripStyles() : null;
  try {
    return alphaTab.model.JsonConverter.scoreToJsObject(score);
  } finally {
    restoreStyles?.();
  }
};

export const deserializeScoreSnapshot = (
  serializedScore: SerializedScoreSnapshot,
  settings: alphaTab.Settings,
  previousBackingTrack?: alphaTab.model.BackingTrack
): alphaTab.model.Score => {
  const restored = alphaTab.model.JsonConverter.jsObjectToScore(serializedScore, settings);
  if (previousBackingTrack && !restored.backingTrack) {
    restored.backingTrack = previousBackingTrack;
    restored.finish(settings);
  }
  return restored;
};

/* ---------------- Beat & Bar Clipboard ---------------- */

export interface SerializedClipboardNote {
  fret: number;
  string: number;
  sourceStringCount: number;
  octave: number;
  tone: number;
  realMidiPitch: number;
  isPercussion: boolean;
  percussionArticulation: number;
  articulationSpec: {
    elementType: string;
    staffLine: number;
    outputMidiNumber: number;
  } | null;
  isDead: boolean;
  isGhost: boolean;
  isPalmMute: boolean;
  isLetRing: boolean;
  isStaccato: boolean;
  isLeftHandTapped: boolean;
  accentuated: alphaTab.model.AccentuationType;
  dynamics: alphaTab.model.DynamicValue;
  vibrato: alphaTab.model.VibratoType;
  harmonicType: alphaTab.model.HarmonicType;
  harmonicValue: number;
  slideInType: alphaTab.model.SlideInType;
  slideOutType: alphaTab.model.SlideOutType;
  isHammerPullOrigin: boolean;
  isTieDestination: boolean;
  bendType: alphaTab.model.BendType;
  bendStyle: alphaTab.model.BendStyle;
  bendPoints: Array<{ offset: number; value: number }>;
}

export interface SerializedClipboardBeat {
  duration: alphaTab.model.Duration;
  dots: number;
  tupletNumerator: number;
  tupletDenominator: number;
  isEmpty: boolean;
  deadSlapped: boolean;
  graceType: alphaTab.model.GraceType;
  brushType: alphaTab.model.BrushType;
  brushDuration?: number;
  vibrato: alphaTab.model.VibratoType;
  pickStroke: alphaTab.model.PickStroke;
  dynamics: alphaTab.model.DynamicValue;
  showDynamics?: boolean;
  crescendo?: alphaTab.model.CrescendoType;
  tremoloPicking?: { marks: number; style: alphaTab.model.TremoloPickingStyle } | null;
  whammyBarType?: alphaTab.model.WhammyType;
  whammyBarPoints?: Array<{ offset: number; value: number }>;
  slap: boolean;
  pop: boolean;
  tap: boolean;
  text: string | null;
  notes: SerializedClipboardNote[];
}

export type ScoreClipboardData =
  | {
      kind: 'beat';
      beat: SerializedClipboardBeat;
      summary: string;
    }
  | {
      kind: 'bar';
      beats: SerializedClipboardBeat[];
      barNumber: number;
      summary: string;
    };

export const serializeNoteForClipboard = (note: alphaTab.model.Note): SerializedClipboardNote => {
  const staff = note.beat.voice.bar.staff;
  const track = staff.track;
  const isPerc = Boolean(track.isPercussion || staff.isPercussion || note.isPercussion);
  const artObj =
    isPerc &&
    Number.isFinite(note.percussionArticulation) &&
    note.percussionArticulation >= 0 &&
    note.percussionArticulation < track.percussionArticulations.length
      ? track.percussionArticulations[note.percussionArticulation]
      : null;

  const midi = note.calculateRealValue(false, false);

  return {
    fret: Number.isFinite(note.fret) ? note.fret : 0,
    string: Number.isFinite(note.string) ? note.string : 1,
    sourceStringCount: staff.tuning.length,
    octave: Number.isFinite(note.octave) ? note.octave : 4,
    tone: Number.isFinite(note.tone) ? note.tone : 0,
    realMidiPitch: Number.isFinite(midi) && midi > 0 ? midi : 60,
    isPercussion: isPerc,
    percussionArticulation: Number.isFinite(note.percussionArticulation) ? note.percussionArticulation : 38,
    articulationSpec: artObj
      ? {
          elementType: artObj.elementType,
          staffLine: artObj.staffLine,
          outputMidiNumber: artObj.outputMidiNumber
        }
      : null,
    isDead: note.isDead,
    isGhost: note.isGhost,
    isPalmMute: note.isPalmMute,
    isLetRing: note.isLetRing,
    isStaccato: note.isStaccato,
    isLeftHandTapped: note.isLeftHandTapped,
    accentuated: note.accentuated,
    dynamics: note.dynamics,
    vibrato: note.vibrato,
    harmonicType: note.harmonicType,
    harmonicValue: note.harmonicValue,
    slideInType: note.slideInType,
    slideOutType: note.slideOutType,
    isHammerPullOrigin: note.isHammerPullOrigin,
    isTieDestination: note.isTieDestination,
    bendType: note.bendType,
    bendStyle: note.bendStyle,
    bendPoints: note.bendPoints ? note.bendPoints.map(bp => ({ offset: bp.offset, value: bp.value })) : []
  };
};

export const serializeBeatForClipboard = (beat: alphaTab.model.Beat): SerializedClipboardBeat => {
  return {
    duration: beat.duration,
    dots: beat.dots,
    tupletNumerator: beat.tupletNumerator,
    tupletDenominator: beat.tupletDenominator,
    isEmpty: false,
    deadSlapped: beat.deadSlapped,
    graceType: beat.graceType,
    brushType: beat.brushType,
    brushDuration: beat.brushDuration,
    vibrato: beat.vibrato,
    pickStroke: beat.pickStroke,
    dynamics: beat.dynamics,
    showDynamics: beat.showDynamics,
    crescendo: beat.crescendo,
    tremoloPicking: beat.tremoloPicking
      ? { marks: beat.tremoloPicking.marks, style: beat.tremoloPicking.style }
      : null,
    whammyBarType: beat.whammyBarType,
    whammyBarPoints: beat.whammyBarPoints
      ? beat.whammyBarPoints.map(bp => ({ offset: bp.offset, value: bp.value }))
      : [],
    slap: beat.slap,
    pop: beat.pop,
    tap: beat.tap,
    text: beat.text,
    notes: beat.notes.map(serializeNoteForClipboard)
  };
};

export const createBeatClipboard = (beat: alphaTab.model.Beat): ScoreClipboardData => {
  const serialized = serializeBeatForClipboard(beat);
  const count = serialized.notes.length;
  return {
    kind: 'beat',
    beat: serialized,
    summary: count === 0 ? 'Rest beat' : `${count} ${count === 1 ? 'note' : 'notes'}`
  };
};

export const createBarClipboard = (bar: alphaTab.model.Bar): ScoreClipboardData => {
  const voice = bar.voices[0];
  const beats = voice && voice.beats.length > 0
    ? voice.beats.map(serializeBeatForClipboard)
    : [];
  return {
    kind: 'bar',
    beats,
    barNumber: bar.index + 1,
    summary: `Bar ${bar.index + 1} (${beats.length} ${beats.length === 1 ? 'beat' : 'beats'})`
  };
};

const mapMidiPitchToTuning = (midiPitch: number, tuning: number[]): { string: number; fret: number } => {
  let bestString = 1;
  let bestFret = 0;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let i = 0; i < tuning.length; i++) {
    const rawFret = Math.round(midiPitch - tuning[i]);
    const clampedFret = Math.max(0, Math.min(24, rawFret));
    const error = Math.abs(rawFret - clampedFret);
    const cost = error * 100 + clampedFret;
    if (cost < bestCost) {
      bestCost = cost;
      bestString = tuning.length - i;
      bestFret = clampedFret;
    }
  }

  return { string: bestString, fret: bestFret };
};

export const applyClipboardBeatToTarget = (
  source: SerializedClipboardBeat,
  targetBeat: alphaTab.model.Beat,
  clearNoteLinksFn: (note: alphaTab.model.Note) => void
): void => {
  const staff = targetBeat.voice.bar.staff;
  const track = staff.track;
  const targetIsPerc = Boolean(track.isPercussion || staff.isPercussion);
  const targetIsStringed = Boolean(staff.isStringed && !targetIsPerc && staff.tuning.length > 0);

  for (const existing of [...targetBeat.notes]) {
    clearNoteLinksFn(existing);
    targetBeat.removeNote(existing);
  }

  targetBeat.duration = source.duration;
  targetBeat.dots = source.dots;
  targetBeat.tupletNumerator = source.tupletNumerator;
  targetBeat.tupletDenominator = source.tupletDenominator;
  targetBeat.tupletGroup = null;
  targetBeat.isEmpty = false;
  targetBeat.deadSlapped = source.deadSlapped;
  targetBeat.graceType = source.graceType;
  targetBeat.brushType = source.brushType;
  targetBeat.brushDuration = source.brushDuration ?? 0;
  targetBeat.vibrato = source.vibrato;
  targetBeat.pickStroke = source.pickStroke;
  targetBeat.dynamics = source.dynamics;
  targetBeat.showDynamics = source.showDynamics;
  targetBeat.crescendo = source.crescendo ?? alphaTab.model.CrescendoType.None;
  if (source.tremoloPicking && source.tremoloPicking.marks > 0) {
    const tremolo = new alphaTab.model.TremoloPickingEffect();
    tremolo.marks = source.tremoloPicking.marks;
    tremolo.style = source.tremoloPicking.style;
    targetBeat.tremoloPicking = tremolo;
  } else {
    targetBeat.tremoloPicking = undefined;
  }
  if (
    targetIsStringed &&
    source.whammyBarType !== undefined &&
    source.whammyBarType !== alphaTab.model.WhammyType.None &&
    source.whammyBarPoints &&
    source.whammyBarPoints.length > 0
  ) {
    targetBeat.whammyBarType = source.whammyBarType;
    targetBeat.whammyBarPoints = [];
    let maxPt: alphaTab.model.BendPoint | null = null;
    let minPt: alphaTab.model.BendPoint | null = null;
    for (const pt of source.whammyBarPoints) {
      const bp = new alphaTab.model.BendPoint(pt.offset, pt.value);
      targetBeat.addWhammyBarPoint(bp);
      if (!maxPt || bp.value > maxPt.value) maxPt = bp;
      if (!minPt || bp.value < minPt.value) minPt = bp;
    }
    targetBeat.maxWhammyPoint = maxPt;
    targetBeat.minWhammyPoint = minPt;
  } else {
    targetBeat.whammyBarType = alphaTab.model.WhammyType.None;
    targetBeat.whammyBarPoints = null;
    targetBeat.maxWhammyPoint = null;
    targetBeat.minWhammyPoint = null;
  }
  targetBeat.slap = source.slap;
  targetBeat.pop = source.pop;
  targetBeat.tap = source.tap;
  targetBeat.text = source.text;

  const usedKeys = new Set<string>();

  for (const srcNote of source.notes) {
    if (targetIsPerc !== srcNote.isPercussion) {
      // Skip pasting drum hits onto melodic staves or melodic notes onto drum kits
      continue;
    }

    const note = new alphaTab.model.Note();
    if (targetIsPerc) {
      let artIndex = srcNote.percussionArticulation;
      if (track.percussionArticulations.length > 0) {
        if (srcNote.articulationSpec) {
          const matchIdx = track.percussionArticulations.findIndex(
            a => a.outputMidiNumber === srcNote.articulationSpec!.outputMidiNumber
          );
          if (matchIdx >= 0) {
            artIndex = matchIdx;
          } else if (artIndex < 0 || artIndex >= track.percussionArticulations.length) {
            artIndex = 0;
          }
        } else {
          const matchIdx = track.percussionArticulations.findIndex(
            a => a.outputMidiNumber === srcNote.percussionArticulation
          );
          artIndex = matchIdx >= 0 ? matchIdx : Math.min(artIndex, track.percussionArticulations.length - 1);
        }
      }
      const key = `perc:${artIndex}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      note.percussionArticulation = artIndex;
      note.string = NaN;
      note.fret = NaN;
      note.octave = NaN;
      note.tone = NaN;
    } else if (targetIsStringed) {
      let targetString: number;
      let targetFret: number;
      if (srcNote.sourceStringCount > 0) {
        targetString = Math.max(1, Math.min(staff.tuning.length, srcNote.string));
        targetFret = Math.max(0, Math.min(24, srcNote.fret));
      } else {
        const mapped = mapMidiPitchToTuning(srcNote.realMidiPitch, staff.tuning);
        targetString = mapped.string;
        targetFret = mapped.fret;
      }
      const key = `str:${targetString}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      note.string = targetString;
      note.fret = targetFret;
      note.isDead = srcNote.isDead;
    } else {
      const midi = Math.max(12, Math.min(108, Math.round(srcNote.realMidiPitch)));
      const octave = Math.floor(midi / 12);
      const tone = ((midi % 12) + 12) % 12;
      const key = `pitch:${octave}:${tone}`;
      if (usedKeys.has(key)) continue;
      usedKeys.add(key);
      note.string = NaN;
      note.fret = NaN;
      note.octave = octave;
      note.tone = tone;
    }

    note.isGhost = srcNote.isGhost;
    note.isPalmMute = targetIsStringed ? srcNote.isPalmMute : false;
    note.isLetRing = targetIsStringed ? srcNote.isLetRing : false;
    note.isStaccato = srcNote.isStaccato;
    note.isLeftHandTapped = targetIsStringed ? srcNote.isLeftHandTapped : false;
    note.accentuated = srcNote.accentuated;
    note.dynamics = srcNote.dynamics;
    note.vibrato = srcNote.vibrato;
    note.harmonicType = targetIsStringed ? srcNote.harmonicType : alphaTab.model.HarmonicType.None;
    note.harmonicValue = targetIsStringed ? srcNote.harmonicValue : 0;
    note.slideInType = targetIsStringed ? srcNote.slideInType : alphaTab.model.SlideInType.None;
    note.slideOutType = targetIsStringed ? srcNote.slideOutType : alphaTab.model.SlideOutType.None;
    note.isHammerPullOrigin = targetIsStringed ? srcNote.isHammerPullOrigin : false;
    note.isTieDestination = srcNote.isTieDestination;

    if (targetIsStringed && srcNote.bendType !== alphaTab.model.BendType.None && srcNote.bendPoints.length > 0) {
      note.bendType = srcNote.bendType;
      note.bendStyle = srcNote.bendStyle;
      note.bendPoints = [];
      for (const pt of srcNote.bendPoints) {
        note.addBendPoint(new alphaTab.model.BendPoint(pt.offset, pt.value));
      }
    }

    targetBeat.addNote(note);
  }
};

export const applyClipboardBarToTarget = (
  sourceBeats: SerializedClipboardBeat[],
  targetBar: alphaTab.model.Bar,
  clearNoteLinksFn: (note: alphaTab.model.Note) => void
): alphaTab.model.Beat | null => {
  let voice = targetBar.voices[0];
  if (!voice) {
    voice = new alphaTab.model.Voice();
    targetBar.addVoice(voice);
  }

  for (const oldBeat of [...voice.beats]) {
    for (const oldNote of [...oldBeat.notes]) {
      clearNoteLinksFn(oldNote);
      oldBeat.removeNote(oldNote);
    }
  }

  voice.beats = [];
  if (sourceBeats.length === 0) {
    const restBeat = new alphaTab.model.Beat();
    restBeat.duration = alphaTab.model.Duration.Whole;
    restBeat.isEmpty = false;
    voice.addBeat(restBeat);
    return restBeat;
  }

  for (let i = 0; i < sourceBeats.length; i++) {
    const nextBeat = new alphaTab.model.Beat();
    voice.addBeat(nextBeat);
    applyClipboardBeatToTarget(sourceBeats[i], nextBeat, clearNoteLinksFn);
  }

  voice.beats.forEach((b, idx) => {
    b.index = idx;
    b.tupletGroup = null;
  });

  return voice.beats[0] ?? null;
};

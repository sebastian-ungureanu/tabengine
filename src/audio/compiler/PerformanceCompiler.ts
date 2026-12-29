import * as alphaTab from '@coderline/alphatab';
import { getInstrumentCategory, getTrackInstrumentPreset } from '../../utils/instruments';
import type {
  BendCurvePoint,
  CompiledSongTimeline,
  MetronomeBeatPoint,
  NoteArticulation,
  PerformanceNoteEvent,
  TempoSegment,
  TrackPerformancePlan
} from '../types';

const DEFAULT_DIVISION = 960;
const HI_HAT_CHOKE_GROUP = 100;
const CYMBAL_CHOKE_GROUP_BASE = 200;

const DYNAMIC_VELOCITY: Record<number, number> = {
  [alphaTab.model.DynamicValue.PPP]: 0.22,
  [alphaTab.model.DynamicValue.PP]: 0.34,
  [alphaTab.model.DynamicValue.P]: 0.48,
  [alphaTab.model.DynamicValue.MP]: 0.62,
  [alphaTab.model.DynamicValue.MF]: 0.76,
  [alphaTab.model.DynamicValue.F]: 0.88,
  [alphaTab.model.DynamicValue.FF]: 0.96,
  [alphaTab.model.DynamicValue.FFF]: 1.0
};

/**
 * Deterministic 64-bit FNV-1a hash (returned as 16-char hex) for track staleness detection.
 */
const fnv1aHash = (input: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
};

/**
 * Deterministic seeded PRNG (Mulberry32) so subtle humanization is reproducible across renders.
 */
const createSeededRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

interface TickToSecondsConverter {
  tickToSec(tick: number): number;
  secToTick(sec: number): number;
  segments: TempoSegment[];
  durationSec: number;
  totalTicks: number;
}

const buildTickToSecondsConverter = (
  tickLookup: alphaTab.midi.MidiTickLookup,
  fallbackTempo: number,
  division: number
): TickToSecondsConverter => {
  const masterBars = tickLookup.masterBars;
  if (!masterBars || masterBars.length === 0) {
    return {
      tickToSec: () => 0,
      secToTick: () => 0,
      segments: [],
      durationSec: 0,
      totalTicks: 0
    };
  }

  // Collect all tempo change points across every played masterbar occurrence
  const tempoPoints: Array<{ tick: number; bpm: number }> = [];
  let lastBpm = Math.max(20, fallbackTempo || 120);

  for (const mb of masterBars) {
    if (mb.tempoChanges && mb.tempoChanges.length > 0) {
      for (const tc of mb.tempoChanges) {
        const bpm = Math.max(20, tc.tempo || lastBpm);
        tempoPoints.push({ tick: tc.tick, bpm });
        lastBpm = bpm;
      }
    } else if (tempoPoints.length === 0) {
      tempoPoints.push({ tick: mb.start, bpm: Math.max(20, mb.tempo || lastBpm) });
    }
  }

  tempoPoints.sort((a, b) => a.tick - b.tick);

  // Deduplicate identical ticks (keep last BPM at same tick)
  const deduped: Array<{ tick: number; bpm: number }> = [];
  for (const pt of tempoPoints) {
    if (deduped.length > 0 && deduped[deduped.length - 1].tick === pt.tick) {
      deduped[deduped.length - 1].bpm = pt.bpm;
    } else {
      deduped.push({ ...pt });
    }
  }
  if (deduped.length === 0 || deduped[0].tick > 0) {
    deduped.unshift({ tick: 0, bpm: Math.max(20, fallbackTempo || 120) });
  }

  const totalTicks = masterBars[masterBars.length - 1].end;
  const segments: TempoSegment[] = [];
  let runningSec = 0;

  for (let i = 0; i < deduped.length; i++) {
    const startTick = deduped[i].tick;
    const endTick = i + 1 < deduped.length ? deduped[i + 1].tick : Math.max(totalTicks, startTick);
    const bpm = deduped[i].bpm;
    const secPerTick = 60 / (bpm * division);
    const segDurSec = Math.max(0, endTick - startTick) * secPerTick;
    segments.push({
      startTick,
      endTick,
      startSec: runningSec,
      endSec: runningSec + segDurSec,
      bpm
    });
    runningSec += segDurSec;
  }

  const tickToSec = (tick: number): number => {
    if (segments.length === 0 || tick <= 0) return 0;
    let lo = 0;
    let hi = segments.length - 1;
    let idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (segments[mid].startTick <= tick) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const seg = segments[idx];
    const secPerTick = 60 / (seg.bpm * division);
    return seg.startSec + (tick - seg.startTick) * secPerTick;
  };

  const secToTick = (sec: number): number => {
    if (segments.length === 0 || sec <= 0) return 0;
    let lo = 0;
    let hi = segments.length - 1;
    let idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (segments[mid].startSec <= sec) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const seg = segments[idx];
    const ticksPerSec = (seg.bpm * division) / 60;
    return seg.startTick + (sec - seg.startSec) * ticksPerSec;
  };

  return {
    tickToSec,
    secToTick,
    segments,
    durationSec: runningSec,
    totalTicks
  };
};

const buildMetronomeBeats = (
  tickLookup: alphaTab.midi.MidiTickLookup,
  converter: TickToSecondsConverter,
  division: number
): MetronomeBeatPoint[] => {
  const beats: MetronomeBeatPoint[] = [];

  for (const mbLookup of tickLookup.masterBars) {
    const mb = mbLookup.masterBar;
    const num = Math.max(1, mb.timeSignatureNumerator || 4);
    const den = Math.max(1, mb.timeSignatureDenominator || 4);
    const beatTicks = (division * 4) / den;
    const barDuration = Math.max(1, mbLookup.end - mbLookup.start);
    const beatCount = Math.max(1, Math.round(barDuration / beatTicks));

    for (let b = 0; b < beatCount; b++) {
      const tick = mbLookup.start + b * beatTicks;
      if (tick >= mbLookup.end - 1) break;
      beats.push({
        timeSec: converter.tickToSec(tick),
        tick,
        barIndex: mb.index,
        beatIndexInBar: b,
        isBarDownbeat: b === 0,
        numerator: num,
        denominator: den
      });
    }
  }

  return beats;
};

const resolvePercussionMidiPitch = (
  track: alphaTab.model.Track,
  note: alphaTab.model.Note
): number => {
  const artIdx = note.percussionArticulation;
  if (Number.isFinite(artIdx) && artIdx >= 0 && artIdx < track.percussionArticulations.length) {
    const art = track.percussionArticulations[artIdx];
    if (art && Number.isFinite(art.outputMidiNumber) && art.outputMidiNumber > 0) {
      return art.outputMidiNumber;
    }
  }
  if (Number.isFinite(artIdx) && artIdx >= 27 && artIdx <= 87) {
    return artIdx;
  }
  const realVal = note.realValue;
  if (Number.isFinite(realVal) && realVal >= 27 && realVal <= 87) {
    return realVal;
  }
  return 38; // Default Acoustic Snare
};

const getPercussionVoiceStealGroup = (gmPitch: number): number | null => {
  // Closed HH (42), Pedal HH (44), Open HH (46) share choke group
  if (gmPitch === 42 || gmPitch === 44 || gmPitch === 46) {
    return HI_HAT_CHOKE_GROUP;
  }
  // Cymbal choke articulations
  if (gmPitch === 29) {
    return CYMBAL_CHOKE_GROUP_BASE + 1;
  }
  return null;
};

const classifyNoteArticulation = (
  note: alphaTab.model.Note,
  beat: alphaTab.model.Beat
): NoteArticulation => {
  if (note.isDead) return 'dead';
  if (note.harmonicType === alphaTab.model.HarmonicType.Natural) return 'harmonicNatural';
  if (note.harmonicType === alphaTab.model.HarmonicType.Pinch) return 'harmonicPinch';
  if (
    note.harmonicType === alphaTab.model.HarmonicType.Artificial ||
    note.harmonicType === alphaTab.model.HarmonicType.Tap ||
    note.harmonicType === alphaTab.model.HarmonicType.Semi ||
    note.harmonicType === alphaTab.model.HarmonicType.Feedback
  ) {
    return 'harmonicArtificial';
  }
  if (note.isPalmMute || beat.isPalmMute) return 'palmMute';
  if (note.isLeftHandTapped) return 'tap';
  if (note.isHammerPullDestination && note.hammerPullOrigin) {
    const originVal = note.hammerPullOrigin.realValue;
    const destVal = note.realValue;
    return destVal >= originVal ? 'hammerOn' : 'pullOff';
  }
  if (note.slideOutType === alphaTab.model.SlideOutType.Legato) return 'legatoSlide';
  if (note.slideOutType !== alphaTab.model.SlideOutType.None) return 'slideOut';
  if (note.slideInType !== alphaTab.model.SlideInType.None) return 'slideIn';
  if (note.isGhost) return 'ghost';
  if (note.accentuated !== alphaTab.model.AccentuationType.None) return 'accent';
  if (note.isLetRing || beat.isLetRing) return 'letRing';
  return 'normal';
};

const extractBendCurve = (
  note: alphaTab.model.Note,
  beat: alphaTab.model.Beat
): BendCurvePoint[] | null => {
  const maxPos = alphaTab.model.BendPoint.MaxPosition || 60;
  const points: BendCurvePoint[] = [];

  if (note.bendPoints && note.bendPoints.length > 0) {
    for (const bp of note.bendPoints) {
      points.push({
        position: Math.max(0, Math.min(1, bp.offset / maxPos)),
        // alphaTab bend value is in quarter-tones (2 = half step, 4 = full step)
        semitones: bp.value * 0.5
      });
    }
  } else if (beat.whammyBarPoints && beat.whammyBarPoints.length > 0) {
    for (const wp of beat.whammyBarPoints) {
      points.push({
        position: Math.max(0, Math.min(1, wp.offset / maxPos)),
        semitones: wp.value * 0.5
      });
    }
  } else if (note.slideInType === alphaTab.model.SlideInType.IntoFromBelow) {
    points.push({ position: 0, semitones: -2 }, { position: 0.22, semitones: 0 }, { position: 1, semitones: 0 });
  } else if (note.slideInType === alphaTab.model.SlideInType.IntoFromAbove) {
    points.push({ position: 0, semitones: 2 }, { position: 0.22, semitones: 0 }, { position: 1, semitones: 0 });
  } else if (note.slideOutType === alphaTab.model.SlideOutType.OutDown) {
    points.push({ position: 0, semitones: 0 }, { position: 0.65, semitones: 0 }, { position: 1, semitones: -3.5 });
  } else if (note.slideOutType === alphaTab.model.SlideOutType.OutUp) {
    points.push({ position: 0, semitones: 0 }, { position: 0.65, semitones: 0 }, { position: 1, semitones: 3.5 });
  } else if (
    (note.slideOutType === alphaTab.model.SlideOutType.Legato ||
      note.slideOutType === alphaTab.model.SlideOutType.Shift) &&
    note.slideTarget
  ) {
    const delta = note.slideTarget.realValue - note.realValue;
    if (Number.isFinite(delta) && delta !== 0) {
      points.push({ position: 0, semitones: 0 }, { position: 0.7, semitones: 0 }, { position: 1, semitones: delta });
    }
  }

  return points.length > 0 ? points : null;
};

const computeVelocity = (note: alphaTab.model.Note, beat: alphaTab.model.Beat): number => {
  const dyn = note.dynamics ?? beat.dynamics ?? alphaTab.model.DynamicValue.F;
  let vel = DYNAMIC_VELOCITY[dyn] ?? 0.82;
  if (note.isGhost) vel *= 0.58;
  if (note.accentuated === alphaTab.model.AccentuationType.Normal) vel = Math.min(1, vel * 1.12);
  if (note.accentuated === alphaTab.model.AccentuationType.Heavy) vel = Math.min(1, vel * 1.22);
  if (note.isPalmMute || beat.isPalmMute) vel = Math.min(1, vel * 0.96);
  if (beat.graceType !== alphaTab.model.GraceType.None) vel *= 0.72;
  return Math.max(0.12, Math.min(1, vel));
};

export interface CompiledScoreContext {
  timeline: CompiledSongTimeline;
  tickLookup: alphaTab.midi.MidiTickLookup;
  converter: TickToSecondsConverter;
  division: number;
  midiFile: alphaTab.midi.MidiFile;
}

/**
 * Generates alphaTab's authoritative MidiFile + MidiTickLookup for a score so all
 * rendered stems align millisecond-for-millisecond with repeats, volta endings, and tempo changes.
 */
export const compileScoreContext = (
  score: alphaTab.model.Score,
  settings?: alphaTab.Settings | null
): CompiledScoreContext => {
  const midiFile = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile);
  const generator = new alphaTab.midi.MidiFileGenerator(score, settings ?? null, handler);
  generator.generate();

  const division = midiFile.division || DEFAULT_DIVISION;
  const converter = buildTickToSecondsConverter(generator.tickLookup, score.tempo || 120, division);
  const metronomeBeats = buildMetronomeBeats(generator.tickLookup, converter, division);

  const timelineSig = converter.segments
    .map(s => `${s.startTick}:${s.endTick}:${s.bpm.toFixed(2)}`)
    .join('|');

  const timeline: CompiledSongTimeline = {
    durationSec: converter.durationSec,
    totalTicks: converter.totalTicks,
    tempoSegments: converter.segments,
    metronomeBeats,
    timelineHash: fnv1aHash(`${division}|${converter.totalTicks}|${timelineSig}`)
  };

  return {
    timeline,
    tickLookup: generator.tickLookup,
    converter,
    division,
    midiFile
  };
};

/**
 * Compiles a single Track into a rich, deterministic, backend-agnostic TrackPerformancePlan.
 */
export const compileTrackPerformancePlan = (
  score: alphaTab.model.Score,
  track: alphaTab.model.Track,
  context?: CompiledScoreContext,
  options?: {
    settings?: alphaTab.Settings | null;
    includeMidiBytes?: boolean;
  }
): TrackPerformancePlan => {
  const ctx = context ?? compileScoreContext(score, options?.settings);
  const primaryStaff = track.staves[0];
  const isStringed = Boolean(primaryStaff?.isStringed && !track.isPercussion);
  const tuning = isStringed ? [...(primaryStaff?.tuning ?? [])] : [];
  const capo = isStringed ? primaryStaff?.capo ?? 0 : 0;
  const preset = getTrackInstrumentPreset(track);
  const category = getInstrumentCategory(track);
  const rand = createSeededRandom(track.index * 7919 + 1337);

  const events: PerformanceNoteEvent[] = [];
  let pickToggle = 0;

  for (const mbLookup of ctx.tickLookup.masterBars) {
    const barIdx = mbLookup.masterBar.index;

    for (const staff of track.staves) {
      const bar = staff.bars[barIdx];
      if (!bar) continue;

      for (const voice of bar.voices) {
        for (const beat of voice.beats) {
          if (beat.isEmpty || beat.isRest || beat.notes.length === 0) continue;

          const beatStartTick = mbLookup.start + beat.playbackStart;
          const beatDurTicks = Math.max(30, beat.playbackDuration || 240);
          const beatStartSec = ctx.converter.tickToSec(beatStartTick);
          const beatEndSec = ctx.converter.tickToSec(beatStartTick + beatDurTicks);
          const baseBeatDurSec = Math.max(0.03, beatEndSec - beatStartSec);

          // Determine strum direction & spread for multi-note chords on stringed instruments
          const isUpstroke =
            beat.pickStroke === alphaTab.model.PickStroke.Up ||
            beat.brushType === alphaTab.model.BrushType.BrushUp ||
            beat.brushType === alphaTab.model.BrushType.ArpeggioUp;
          const isExplicitBrush = beat.brushType !== alphaTab.model.BrushType.None;
          const sortedNotes = [...beat.notes].sort((a, b) => {
            if (isStringed) {
              // alphaTab string 1 = highest pitch, string 6 = lowest pitch
              // Downstroke hits low string (6) -> high string (1)
              return isUpstroke ? a.string - b.string : b.string - a.string;
            }
            return a.realValue - b.realValue;
          });

          const noteCount = sortedNotes.length;
          let strumStepSec = 0;
          if (isStringed && noteCount > 1) {
            if (isExplicitBrush && beat.brushDuration > 0) {
              const totalBrushSec = Math.min(baseBeatDurSec * 0.65, (beat.brushDuration / 1000) * 1.0);
              strumStepSec = totalBrushSec / Math.max(1, noteCount - 1);
            } else {
              // Subtle realistic chord strum spread (7-14 ms per string, capped so fast chords stay tight)
              strumStepSec = Math.min(0.014, Math.max(0.004, baseBeatDurSec * 0.08 / noteCount));
            }
          }

          const beatPickDir: 'down' | 'up' =
            beat.pickStroke === alphaTab.model.PickStroke.Up
              ? 'up'
              : beat.pickStroke === alphaTab.model.PickStroke.Down
                ? 'down'
                : noteCount === 1 && baseBeatDurSec < 0.24
                  ? (pickToggle++ % 2 === 0 ? 'down' : 'up')
                  : isUpstroke
                    ? 'up'
                    : 'down';

          for (let nIdx = 0; nIdx < noteCount; nIdx++) {
            const note = sortedNotes[nIdx];

            const percussionPitch = track.isPercussion
              ? resolvePercussionMidiPitch(track, note)
              : null;
            const rawPitch = track.isPercussion
              ? percussionPitch!
              : note.calculateRealValue(false, false);
            const midiPitch = Number.isFinite(rawPitch) ? Math.max(12, Math.min(120, Math.round(rawPitch))) : 60;

            const vibrato: 'none' | 'slight' | 'wide' =
              note.vibrato === alphaTab.model.VibratoType.Wide ||
              beat.vibrato === alphaTab.model.VibratoType.Wide
                ? 'wide'
                : note.vibrato !== alphaTab.model.VibratoType.None ||
                    beat.vibrato !== alphaTab.model.VibratoType.None
                  ? 'slight'
                  : 'none';

            // Merge tied destination notes into the active ringing note on the same string/pitch
            if (note.isTieDestination && !track.isPercussion) {
              let matchedPrev: PerformanceNoteEvent | null = null;
              for (let prevIdx = events.length - 1; prevIdx >= 0; prevIdx--) {
                const prev = events[prevIdx];
                const matchesVoice = isStringed
                  ? prev.string === note.string
                  : prev.midiPitch === midiPitch;
                if (matchesVoice) {
                  // Only merge when contiguous (not separated by an intervening rest)
                  if (prev.startSec + prev.durationSec >= beatStartSec - 0.18) {
                    matchedPrev = prev;
                  }
                  break;
                }
              }

              if (matchedPrev) {
                const oldDur = Math.max(0.03, matchedPrev.durationSec);
                const newDur = Math.max(oldDur, beatEndSec - matchedPrev.startSec);
                const segStartOffset = Math.max(0, beatStartSec - matchedPrev.startSec);
                const segDur = Math.max(0.01, beatEndSec - beatStartSec);
                const destCurve = extractBendCurve(note, beat);

                if (matchedPrev.bendCurve || destCurve) {
                  const mergedCurve: BendCurvePoint[] = [];
                  let lastSemitones = 0;

                  if (matchedPrev.bendCurve && matchedPrev.bendCurve.length > 0) {
                    for (const pt of matchedPrev.bendCurve) {
                      const absSec = pt.position * oldDur;
                      mergedCurve.push({
                        position: Math.max(0, Math.min(1, absSec / newDur)),
                        semitones: pt.semitones
                      });
                      lastSemitones = pt.semitones;
                    }
                  } else {
                    mergedCurve.push(
                      { position: 0, semitones: 0 },
                      { position: Math.max(0, Math.min(1, segStartOffset / newDur)), semitones: 0 }
                    );
                  }

                  if (destCurve && destCurve.length > 0) {
                    for (const dp of destCurve) {
                      const absSec = segStartOffset + dp.position * segDur;
                      mergedCurve.push({
                        position: Math.max(0, Math.min(1, absSec / newDur)),
                        semitones: dp.semitones
                      });
                    }
                  } else if (mergedCurve.length > 0) {
                    mergedCurve.push({
                      position: 1,
                      semitones: lastSemitones
                    });
                  }

                  matchedPrev.bendCurve = mergedCurve;
                }

                if (vibrato !== 'none') {
                  if (matchedPrev.vibrato === 'none') {
                    matchedPrev.vibrato = vibrato;
                    matchedPrev.vibratoStartOffsetSec = segStartOffset;
                  } else if (vibrato === 'wide') {
                    matchedPrev.vibrato = 'wide';
                  }
                }

                if (matchedPrev.articulation === 'palmMute') {
                  matchedPrev.articulation = 'normal';
                }

                matchedPrev.durationSec = newDur;
                continue;
              }
            }

            const isTieStart = Boolean(!track.isPercussion && (note.isTieOrigin || note.tieDestination));
            const rawArticulation = classifyNoteArticulation(note, beat);
            const articulation: NoteArticulation =
              isTieStart && rawArticulation === 'palmMute' ? 'normal' : rawArticulation;
            const strumOffsetSec = nIdx * strumStepSec;
            // Subtle micro-humanization (±2.2 ms on melodic, ±1.5 ms on drums), clamped >= 0
            const jitterSec = (rand() - 0.5) * (track.isPercussion ? 0.003 : 0.0044);
            const startSec = Math.max(0, beatStartSec + strumOffsetSec + jitterSec);

            let durationSec = Math.max(0.03, baseBeatDurSec - strumOffsetSec);
            if (!isTieStart && articulation === 'palmMute') {
              durationSec = Math.min(durationSec, Math.max(0.09, baseBeatDurSec * 0.58));
            } else if (articulation === 'dead') {
              durationSec = Math.min(durationSec, 0.075);
            } else if (!isTieStart && note.isStaccato) {
              durationSec *= 0.45;
            } else if (note.isLetRing || beat.isLetRing) {
              durationSec = Math.max(durationSec, Math.min(3.5, baseBeatDurSec * 2.5));
            }

            const baseVel = computeVelocity(note, beat);
            const velocity = Math.max(0.1, Math.min(1, baseVel + (rand() - 0.5) * 0.05));

            const voiceStealGroup = track.isPercussion
              ? getPercussionVoiceStealGroup(percussionPitch!)
              : isStringed
                ? note.string
                : null;

            events.push({
              startSec,
              durationSec,
              midiPitch,
              velocity,
              string: isStringed ? note.string : null,
              fret: isStringed && Number.isFinite(note.fret) ? note.fret : null,
              percussionPitch,
              articulation,
              pickDirection: beatPickDir,
              strumOffsetSec,
              voiceStealGroup,
              bendCurve: track.isPercussion ? null : extractBendCurve(note, beat),
              vibrato,
              isLetRing: Boolean(note.isLetRing || beat.isLetRing),
              isTiedDestination: false
            });
          }
        }
      }
    }
  }

  events.sort((a, b) => a.startSec - b.startSec);

  // Build deterministic track content hash (excludes random humanization jitter by rounding to 10ms grid)
  const hashParts: string[] = [
    'studio-plan-v2',
    ctx.timeline.timelineHash,
    String(track.playbackInfo.program),
    track.isPercussion ? 'P' : 'M',
    tuning.join(','),
    String(capo)
  ];
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const bendSig = e.bendCurve
      ? e.bendCurve.map(p => `${Math.round(p.position * 20)}:${Math.round(p.semitones * 4)}`).join(',')
      : '';
    const vibDelay = e.vibratoStartOffsetSec ? Math.round(e.vibratoStartOffsetSec * 20) : 0;
    hashParts.push(
      `${Math.round(e.startSec * 100)}:${Math.round(e.durationSec * 100)}:${e.midiPitch}:${e.string ?? ''}:${e.fret ?? ''}:${e.articulation}:${e.vibrato}:${vibDelay}:${bendSig}`
    );
  }
  const trackContentHash = fnv1aHash(hashParts.join(';'));

  return {
    trackIndex: track.index,
    trackName: track.name,
    instrumentPresetId: preset?.id ?? null,
    category,
    program: track.playbackInfo.program,
    isPercussion: track.isPercussion,
    tuning,
    capo,
    durationSec: ctx.timeline.durationSec,
    timeline: ctx.timeline,
    events,
    trackContentHash,
    midiBytes: options?.includeMidiBytes ? ctx.midiFile.toBinary() : undefined
  };
};

/**
 * Lightweight hash computation for quick staleness checks across all tracks after edits.
 */
export const computeAllTrackContentHashes = (
  score: alphaTab.model.Score,
  settings?: alphaTab.Settings | null
): { timelineHash: string; durationSec: number; hashesByTrackIndex: Map<number, string> } => {
  const ctx = compileScoreContext(score, settings);
  const hashesByTrackIndex = new Map<number, string>();
  for (const track of score.tracks) {
    const plan = compileTrackPerformancePlan(score, track, ctx);
    hashesByTrackIndex.set(track.index, plan.trackContentHash);
  }
  return {
    timelineHash: ctx.timeline.timelineHash,
    durationSec: ctx.timeline.durationSec,
    hashesByTrackIndex
  };
};

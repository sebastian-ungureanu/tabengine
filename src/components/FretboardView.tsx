import React, { forwardRef, memo, useCallback, useImperativeHandle, useMemo, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { getInstrumentCategory, INSTRUMENT_COLORS } from '../utils/instruments';

import type { VisualizerMode } from './KeyboardView';

export interface FretboardMarker {
  /** alphaTab 1-based string index: 1 = lowest-pitched string (bottom), stringCount = highest-pitched string (top) */
  string: number;
  fret: number;
  isDead?: boolean;
  source: 'bar' | 'selected' | 'playback';
}

export interface FretboardViewRef {
  updatePlaybackBeats: (beats: alphaTab.model.Beat[]) => void;
  clearPlaybackBeats: () => void;
}

export interface FretboardViewProps {
  track: alphaTab.model.Track | null;
  selectedBeat: alphaTab.model.Beat | null;
  selectedString: number | null;
  currentBarIndex?: number;
  scoreEditRevision: number;
  trackNameRevision: number;
  globalTransposeSemitones?: number;
  onFretClick?: (alphaTabString: number, fret: number) => void;
  onSwitchMode?: (mode: VisualizerMode) => void;
  onClose?: () => void;
}

const TOTAL_FRETS = 24;
const FRET_INDICES: readonly number[] = Array.from({ length: TOTAL_FRETS + 1 }, (_, i) => i);
const DEFAULT_GUITAR_TUNING = [64, 59, 55, 50, 45, 40];
const SINGLE_INLAY_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
const DOUBLE_INLAY_FRETS = new Set([12, 24]);
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const formatMidiNoteName = (midi: number, includeOctave = false): string => {
  if (!Number.isFinite(midi)) return '';
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  if (!includeOctave) return name;
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
};

const projectMidiToGuitar = (midiPitch: number, tuning: number[]): { string: number; fret: number } | null => {
  if (!Number.isFinite(midiPitch) || tuning.length === 0) return null;
  let bestString = 1;
  let bestFret = 0;
  let bestCost = Number.POSITIVE_INFINITY;

  for (let lineIdx = 0; lineIdx < tuning.length; lineIdx++) {
    const fret = Math.round(midiPitch - tuning[lineIdx]);
    if (fret < 0 || fret > TOTAL_FRETS) continue;
    // Prefer comfortable mid-low frets (0..12)
    const cost = fret;
    if (cost < bestCost) {
      bestCost = cost;
      bestString = tuning.length - lineIdx;
      bestFret = fret;
    }
  }

  return Number.isFinite(bestCost) ? { string: bestString, fret: bestFret } : null;
};

const markersEqual = (a: FretboardMarker[], b: FretboardMarker[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].string !== b[i].string ||
      a[i].fret !== b[i].fret ||
      a[i].isDead !== b[i].isDead ||
      a[i].source !== b[i].source
    ) {
      return false;
    }
  }
  return true;
};

const collectBarBeats = (bars: Iterable<alphaTab.model.Bar>): alphaTab.model.Beat[] => {
  const result: alphaTab.model.Beat[] = [];
  for (const bar of bars) {
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        if (beat.notes.length > 0) {
          result.push(beat);
        }
      }
    }
  }
  return result;
};

const FretboardNumbersRow = memo(() => (
  <div className="fretboard-numbers-row" aria-hidden="true">
    <span className="fretboard-tuning-header">Str</span>
    {FRET_INDICES.map(fret => (
      <span
        key={`num-${fret}`}
        className={[
          'fretboard-number',
          fret === 0 ? 'open-col' : '',
          SINGLE_INLAY_FRETS.has(fret) || DOUBLE_INLAY_FRETS.has(fret) ? 'inlay-fret' : ''
        ].filter(Boolean).join(' ')}
      >
        {fret}
      </span>
    ))}
  </div>
));
FretboardNumbersRow.displayName = 'FretboardNumbersRow';

const FretboardInlaysLayer = memo(({ capo }: { capo: number }) => (
  <div className="fretboard-inlays-layer" aria-hidden="true">
    <span className="fretboard-tuning-spacer" />
    {FRET_INDICES.map(fret => (
      <span key={`inlay-${fret}`} className={`fretboard-inlay-col ${fret === 0 ? 'nut-col' : ''}`}>
        {SINGLE_INLAY_FRETS.has(fret) && <i className="fretboard-inlay-dot" />}
        {DOUBLE_INLAY_FRETS.has(fret) && (
          <>
            <i className="fretboard-inlay-dot double-top" />
            <i className="fretboard-inlay-dot double-bottom" />
          </>
        )}
        {capo > 0 && fret === capo && <i className="fretboard-capo-bar" />}
      </span>
    ))}
  </div>
));
FretboardInlaysLayer.displayName = 'FretboardInlaysLayer';

interface PrecomputedFretCell {
  fret: number;
  fretLabel: string;
  pitchName: string;
  ariaLabel: string;
  lookupKey: string;
}

interface PrecomputedStringModel {
  alphaTabString: number;
  lineIndex: number;
  openLabel: string;
  titleLabel: string;
  rowStyle: React.CSSProperties;
  cells: PrecomputedFretCell[];
}

const FretboardView = memo(forwardRef<FretboardViewRef, FretboardViewProps>(({
  track,
  selectedBeat,
  selectedString,
  currentBarIndex = 0,
  scoreEditRevision,
  trackNameRevision,
  globalTransposeSemitones = 0,
  onFretClick,
  onSwitchMode,
  onClose
}, ref) => {
  const [playbackMarkers, setPlaybackMarkers] = useState<FretboardMarker[]>([]);
  const [playbackBarMarkers, setPlaybackBarMarkers] = useState<FretboardMarker[]>([]);
  const [hasPlaybackContext, setHasPlaybackContext] = useState(false);
  const [showNoteNames, setShowNoteNames] = useState(true);

  const staff = track?.staves[0] ?? null;
  const isPercussion = Boolean(track?.isPercussion || staff?.isPercussion);
  const isNativeStringed = Boolean(staff && staff.isStringed && !isPercussion && staff.tuning.length > 0);

  const tuning = useMemo(() => {
    void scoreEditRevision;
    void trackNameRevision;
    if (isNativeStringed && staff) {
      return [...staff.tuning];
    }
    return DEFAULT_GUITAR_TUNING;
  }, [isNativeStringed, staff, scoreEditRevision, trackNameRevision]);

  const capo = isNativeStringed && staff ? staff.capo : 0;
  const stringCount = tuning.length;
  const category = getInstrumentCategory(track);
  const accentColor = INSTRUMENT_COLORS[category] || '#8b5cf6';

  const stringModels = useMemo((): PrecomputedStringModel[] => {
    const count = tuning.length;
    return tuning.map((openMidi, lineIndex) => {
      const alphaTabString = count - lineIndex;
      const thicknessPx = 1.15 + (lineIndex / Math.max(1, count - 1)) * 1.65;
      const openLabel = formatMidiNoteName(openMidi + capo + globalTransposeSemitones, true);
      const cells: PrecomputedFretCell[] = FRET_INDICES.map(fret => {
        const soundingMidi = openMidi + capo + fret + globalTransposeSemitones;
        const pitchName = formatMidiNoteName(soundingMidi, false);
        const fullPitchName = formatMidiNoteName(soundingMidi, true);
        return {
          fret,
          fretLabel: String(fret),
          pitchName,
          ariaLabel: `String ${lineIndex + 1} fret ${fret} (${fullPitchName})`,
          lookupKey: `${alphaTabString}:${fret}`
        };
      });

      return {
        alphaTabString,
        lineIndex,
        openLabel,
        titleLabel: `String ${lineIndex + 1} (${openLabel})`,
        rowStyle: { '--string-thickness': `${thicknessPx.toFixed(2)}px` } as React.CSSProperties,
        cells
      };
    });
  }, [tuning, capo, globalTransposeSemitones]);

  const extractMarkersFromBeats = useCallback((
    beats: alphaTab.model.Beat[],
    source: 'bar' | 'selected' | 'playback'
  ): FretboardMarker[] => {
    if (!track || isPercussion) return [];
    const markers: FretboardMarker[] = [];
    const seen = new Set<string>();

    for (const beat of beats) {
      if (beat.voice.bar.staff.track.index !== track.index) continue;
      for (const note of beat.notes) {
        if (!note.isVisible) continue;
        if (isNativeStringed && note.string >= 1 && note.string <= stringCount) {
          const fret = Math.max(0, Math.min(TOTAL_FRETS, note.isDead ? 0 : note.fret));
          const key = `${note.string}:${fret}:${note.isDead ? 'x' : 'n'}`;
          if (!seen.has(key)) {
            seen.add(key);
            markers.push({
              string: note.string,
              fret,
              isDead: note.isDead,
              source
            });
          }
        } else if (!isNativeStringed) {
          const midi = note.realValue;
          const projected = projectMidiToGuitar(midi, tuning);
          if (projected) {
            const key = `${projected.string}:${projected.fret}:p`;
            if (!seen.has(key)) {
              seen.add(key);
              markers.push({
                string: projected.string,
                fret: projected.fret,
                source
              });
            }
          }
        }
      }
    }

    return markers;
  }, [track, isPercussion, isNativeStringed, stringCount, tuning]);

  useImperativeHandle(ref, () => ({
    updatePlaybackBeats: (beats: alphaTab.model.Beat[]) => {
      if (!track || beats.length === 0) {
        setHasPlaybackContext(false);
        setPlaybackMarkers(prev => (prev.length === 0 ? prev : []));
        setPlaybackBarMarkers(prev => (prev.length === 0 ? prev : []));
        return;
      }

      const trackBeats = beats.filter(b => b.voice.bar.staff.track.index === track.index);
      const activeBars = new Set<alphaTab.model.Bar>();
      if (trackBeats.length > 0) {
        for (const beat of trackBeats) {
          activeBars.add(beat.voice.bar);
        }
      } else {
        const barIdx = beats[0]?.voice.bar.index;
        if (barIdx !== undefined) {
          for (const s of track.staves) {
            const bar = s.bars[barIdx];
            if (bar) activeBars.add(bar);
          }
        }
      }

      const nextBeatMarkers = extractMarkersFromBeats(trackBeats, 'playback');
      const nextBarMarkers = extractMarkersFromBeats(collectBarBeats(activeBars), 'bar');

      setHasPlaybackContext(true);
      setPlaybackMarkers(prev => (markersEqual(prev, nextBeatMarkers) ? prev : nextBeatMarkers));
      setPlaybackBarMarkers(prev => (markersEqual(prev, nextBarMarkers) ? prev : nextBarMarkers));
    },
    clearPlaybackBeats: () => {
      setHasPlaybackContext(false);
      setPlaybackMarkers(prev => (prev.length === 0 ? prev : []));
      setPlaybackBarMarkers(prev => (prev.length === 0 ? prev : []));
    }
  }), [extractMarkersFromBeats, track]);

  const selectedMarkers = useMemo(() => {
    void scoreEditRevision;
    if (!selectedBeat || hasPlaybackContext) return [];
    return extractMarkersFromBeats([selectedBeat], 'selected');
  }, [selectedBeat, hasPlaybackContext, extractMarkersFromBeats, scoreEditRevision]);

  const staticBarMarkers = useMemo(() => {
    void scoreEditRevision;
    void trackNameRevision;
    if (hasPlaybackContext || !track || isPercussion) return [];
    const bars = new Set<alphaTab.model.Bar>();
    if (selectedBeat && selectedBeat.voice.bar.staff.track.index === track.index) {
      bars.add(selectedBeat.voice.bar);
    } else {
      for (const s of track.staves) {
        const bar = s.bars[currentBarIndex];
        if (bar) bars.add(bar);
      }
    }
    if (bars.size === 0) return [];
    return extractMarkersFromBeats(collectBarBeats(bars), 'bar');
  }, [hasPlaybackContext, track, isPercussion, selectedBeat, currentBarIndex, extractMarkersFromBeats, scoreEditRevision, trackNameRevision]);

  const markerLookup = useMemo(() => {
    const map = new Map<string, FretboardMarker>();
    const barMarkers = hasPlaybackContext ? playbackBarMarkers : staticBarMarkers;
    for (const marker of barMarkers) {
      map.set(`${marker.string}:${marker.fret}`, marker);
    }
    if (!hasPlaybackContext) {
      for (const marker of selectedMarkers) {
        map.set(`${marker.string}:${marker.fret}`, marker);
      }
    }
    for (const marker of playbackMarkers) {
      map.set(`${marker.string}:${marker.fret}`, marker);
    }
    return map;
  }, [hasPlaybackContext, playbackBarMarkers, staticBarMarkers, selectedMarkers, playbackMarkers]);

  const canClickToEdit = Boolean(
    onFretClick &&
    isNativeStringed &&
    selectedBeat &&
    track &&
    selectedBeat.voice.bar.staff.track.index === track.index
  );

  const handleBoardClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (!canClickToEdit || !onFretClick) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button.fretboard-cell');
    if (!button || button.disabled) return;
    const strVal = Number(button.dataset.string);
    const fretVal = Number(button.dataset.fret);
    if (Number.isFinite(strVal) && Number.isFinite(fretVal)) {
      onFretClick(strVal, fretVal);
    }
  }, [canClickToEdit, onFretClick]);

  return (
    <section
      className="fretboard-panel"
      aria-label="Live instrument fretboard"
      style={{ '--fretboard-track-color': accentColor } as React.CSSProperties}
    >
      <div className="fretboard-header">
        <div className="fretboard-title-group">
          <strong>Fretboard</strong>
          {track && (
            <span className="fretboard-track-badge">
              {track.name}
              {!isNativeStringed && !isPercussion ? ' · Guitar projection' : ''}
              {capo > 0 ? ` · Capo ${capo}` : ''}
              {globalTransposeSemitones !== 0
                ? ` · Pitch ${globalTransposeSemitones > 0 ? `+${globalTransposeSemitones}` : globalTransposeSemitones} st`
                : ''}
            </span>
          )}
          {canClickToEdit && (
            <span className="fretboard-hint">Click a fret to toggle note on selected beat</span>
          )}
        </div>
        <div className="fretboard-actions">
          {onSwitchMode && (
            <div className="visualizer-switcher" role="group" aria-label="Visualizer instrument view">
              <button
                type="button"
                className="fretboard-mode-btn active"
                aria-pressed={true}
                onClick={() => onSwitchMode('fretboard')}
              >
                Fretboard
              </button>
              <button
                type="button"
                className="fretboard-mode-btn"
                aria-pressed={false}
                onClick={() => onSwitchMode('keyboard')}
              >
                Piano
              </button>
            </div>
          )}
          <button
            type="button"
            className={`fretboard-mode-btn ${showNoteNames ? 'active' : ''}`}
            aria-pressed={showNoteNames}
            onClick={() => setShowNoteNames(v => !v)}
          >
            {showNoteNames ? 'Notes' : 'Frets'}
          </button>
          {onClose && (
            <button
              type="button"
              className="fretboard-close-btn"
              onClick={onClose}
              aria-label="Hide fretboard"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {!track ? (
        <div className="fretboard-empty">Load a song to inspect the live fretboard.</div>
      ) : isPercussion ? (
        <div className="fretboard-empty">
          Percussion track selected — switch to a guitar or bass track to view the fretboard, or select a beat to edit drum hits in the Song inspector.
        </div>
      ) : (
        <div className="fretboard-scroll">
          <div
            className={`fretboard-neck ${canClickToEdit ? 'editable' : ''}`}
            style={{
              '--fretboard-strings': stringCount,
              '--fretboard-frets': TOTAL_FRETS + 1
            } as React.CSSProperties}
          >
            <FretboardNumbersRow />

            {/* Strings grid: top row = highest-pitched string (tuning[0], alphaTabString = stringCount) */}
            <div className="fretboard-board" onClick={handleBoardClick}>
              <FretboardInlaysLayer capo={capo} />

              {stringModels.map(strModel => {
                const isSelectedString = canClickToEdit && selectedString === strModel.alphaTabString;

                return (
                  <div
                    key={`str-${strModel.alphaTabString}`}
                    className={`fretboard-string-row ${isSelectedString ? 'selected-string' : ''}`}
                    style={strModel.rowStyle}
                  >
                    <span className="fretboard-string-label" title={strModel.titleLabel}>
                      {strModel.openLabel}
                    </span>

                    {strModel.cells.map(cell => {
                      const marker = markerLookup.get(cell.lookupKey);
                      return (
                        <button
                          key={cell.lookupKey}
                          type="button"
                          data-string={strModel.alphaTabString}
                          data-fret={cell.fret}
                          className={
                            marker
                              ? cell.fret === 0
                                ? `fretboard-cell open-cell active-${marker.source}`
                                : `fretboard-cell active-${marker.source}`
                              : cell.fret === 0
                                ? 'fretboard-cell open-cell'
                                : 'fretboard-cell'
                          }
                          disabled={!canClickToEdit}
                          aria-label={cell.ariaLabel}
                        >
                          {marker && (
                            <span className="fretboard-note-dot">
                              {marker.isDead ? 'X' : showNoteNames ? cell.pitchName : cell.fretLabel}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}));

FretboardView.displayName = 'FretboardView';

export default FretboardView;

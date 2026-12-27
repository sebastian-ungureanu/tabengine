import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { getInstrumentCategory, INSTRUMENT_COLORS } from '../utils/instruments';
import { midiToFrequency } from '../utils/pitchDetection';

export type VisualizerMode = 'fretboard' | 'keyboard';
type KeyboardRangeId = '49' | '61' | '88';

export interface KeyboardMarker {
  midi: number;
  source: 'bar' | 'selected' | 'playback';
}

export interface KeyboardViewRef {
  updatePlaybackBeats: (beats: alphaTab.model.Beat[]) => void;
  clearPlaybackBeats: () => void;
}

export interface KeyboardViewProps {
  track: alphaTab.model.Track | null;
  selectedBeat: alphaTab.model.Beat | null;
  currentBarIndex?: number;
  scoreEditRevision: number;
  trackNameRevision: number;
  globalTransposeSemitones?: number;
  onKeyClick?: (midi: number) => void;
  onSwitchMode?: (mode: VisualizerMode) => void;
  onClose?: () => void;
}

interface KeyModel {
  midi: number;
  noteName: string;
  octave: number;
  fullLabel: string;
  isBlack: boolean;
  whiteIndex: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const BLACK_TONES = new Set([1, 3, 6, 8, 10]);

const KEYBOARD_RANGES: Record<KeyboardRangeId, { label: string; minMidi: number; maxMidi: number }> = {
  '49': { label: '49', minMidi: 36, maxMidi: 84 }, // C2 - C6
  '61': { label: '61', minMidi: 36, maxMidi: 96 }, // C2 - C7
  '88': { label: '88', minMidi: 21, maxMidi: 108 } // A0 - C8
};

const markersEqual = (a: KeyboardMarker[], b: KeyboardMarker[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].midi !== b[i].midi || a[i].source !== b[i].source) {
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

const resolveNoteMidi = (note: alphaTab.model.Note): number | null => {
  if (!note.isVisible || note.isDead) return null;
  const real = note.realValue;
  if (Number.isFinite(real) && real > 0) {
    return Math.round(real);
  }
  const calc = note.calculateRealValue(false, false);
  if (Number.isFinite(calc) && calc > 0) {
    return Math.round(calc);
  }
  if (Number.isFinite(note.octave) && Number.isFinite(note.tone)) {
    return Math.round(note.octave * 12 + note.tone);
  }
  return null;
};

const KeyboardView = memo(forwardRef<KeyboardViewRef, KeyboardViewProps>(({
  track,
  selectedBeat,
  currentBarIndex = 0,
  scoreEditRevision,
  trackNameRevision,
  globalTransposeSemitones = 0,
  onKeyClick,
  onSwitchMode,
  onClose
}, ref) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);

  const [playbackMarkers, setPlaybackMarkers] = useState<KeyboardMarker[]>([]);
  const [playbackBarMarkers, setPlaybackBarMarkers] = useState<KeyboardMarker[]>([]);
  const [hasPlaybackContext, setHasPlaybackContext] = useState(false);
  const [rangeId, setRangeId] = useState<KeyboardRangeId>('61');
  const [showAllLabels, setShowAllLabels] = useState(false);

  const staff = track?.staves[0] ?? null;
  const isPercussion = Boolean(track?.isPercussion || staff?.isPercussion);
  const isNativeStringed = Boolean(staff && staff.isStringed && !isPercussion && staff.tuning.length > 0);

  const category = getInstrumentCategory(track);
  const accentColor = INSTRUMENT_COLORS[category] || '#8b5cf6';

  const { whiteKeys, blackKeys, whiteCount } = useMemo(() => {
    const { minMidi, maxMidi } = KEYBOARD_RANGES[rangeId];
    const whites: KeyModel[] = [];
    const blacks: KeyModel[] = [];
    let wIdx = 0;

    for (let midi = minMidi; midi <= maxMidi; midi++) {
      const tone = ((midi % 12) + 12) % 12;
      const octave = Math.floor(midi / 12) - 1;
      const noteName = NOTE_NAMES[tone];
      const isBlack = BLACK_TONES.has(tone);
      const model: KeyModel = {
        midi,
        noteName,
        octave,
        fullLabel: `${noteName}${octave}`,
        isBlack,
        whiteIndex: isBlack ? wIdx : wIdx
      };
      if (isBlack) {
        blacks.push(model);
      } else {
        whites.push(model);
        wIdx += 1;
      }
    }

    return { whiteKeys: whites, blackKeys: blacks, whiteCount: wIdx };
  }, [rangeId]);

  const extractMarkersFromBeats = useCallback((
    beats: alphaTab.model.Beat[],
    source: 'bar' | 'selected' | 'playback'
  ): KeyboardMarker[] => {
    if (!track || isPercussion) return [];
    const markers: KeyboardMarker[] = [];
    const seen = new Set<number>();

    for (const beat of beats) {
      if (beat.voice.bar.staff.track.index !== track.index) continue;
      for (const note of beat.notes) {
        const rawMidi = resolveNoteMidi(note);
        if (rawMidi === null) continue;
        const soundingMidi = Math.max(21, Math.min(108, rawMidi + globalTransposeSemitones));
        if (!seen.has(soundingMidi)) {
          seen.add(soundingMidi);
          markers.push({ midi: soundingMidi, source });
        }
      }
    }

    return markers;
  }, [track, isPercussion, globalTransposeSemitones]);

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
    const targetBarIdx =
      selectedBeat && selectedBeat.voice.bar.staff.track.index === track.index
        ? selectedBeat.voice.bar.index
        : currentBarIndex;
    for (const s of track.staves) {
      const bar = s.bars[targetBarIdx];
      if (bar) bars.add(bar);
    }
    if (bars.size === 0) return [];
    return extractMarkersFromBeats(collectBarBeats(bars), 'bar');
  }, [hasPlaybackContext, track, isPercussion, selectedBeat, currentBarIndex, extractMarkersFromBeats, scoreEditRevision, trackNameRevision]);

  const markerLookup = useMemo(() => {
    const map = new Map<number, KeyboardMarker>();
    const barMarkers = hasPlaybackContext ? playbackBarMarkers : staticBarMarkers;
    for (const marker of barMarkers) {
      map.set(marker.midi, marker);
    }
    if (!hasPlaybackContext) {
      for (const marker of selectedMarkers) {
        map.set(marker.midi, marker);
      }
    }
    for (const marker of playbackMarkers) {
      map.set(marker.midi, marker);
    }
    return map;
  }, [hasPlaybackContext, playbackBarMarkers, staticBarMarkers, selectedMarkers, playbackMarkers]);

  // Center around Middle C (C4 = MIDI 60) when opening or changing range
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;
    const middleC = scroller.querySelector<HTMLElement>('[data-midi="60"]');
    if (!middleC) return;
    const targetLeft = middleC.offsetLeft - scroller.clientWidth / 2 + middleC.offsetWidth / 2;
    scroller.scrollLeft = Math.max(0, targetLeft);
  }, [rangeId, track?.index]);

  useEffect(() => {
    return () => {
      if (previewCtxRef.current) {
        previewCtxRef.current.close().catch(() => {});
        previewCtxRef.current = null;
      }
    };
  }, []);

  const playKeyPreviewTone = useCallback((midi: number) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      let ctx = previewCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = new AudioCtx();
        previewCtxRef.current = ctx;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const now = ctx.currentTime;
      const freq = midiToFrequency(midi, 440);

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      const overtone = ctx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(freq * 2, now);

      const overtoneGain = ctx.createGain();
      overtoneGain.gain.setValueAtTime(0.14, now);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, now);
      env.gain.exponentialRampToValueAtTime(0.22, now + 0.012);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

      osc.connect(env);
      overtone.connect(overtoneGain);
      overtoneGain.connect(env);
      env.connect(ctx.destination);

      osc.start(now);
      overtone.start(now);
      osc.stop(now + 0.58);
      overtone.stop(now + 0.58);
    } catch {
      // Ignore Web Audio autoplay restrictions
    }
  }, []);

  const canClickToEdit = Boolean(
    onKeyClick &&
    !isNativeStringed &&
    !isPercussion &&
    selectedBeat &&
    track &&
    selectedBeat.voice.bar.staff.track.index === track.index
  );

  const handleKeyboardClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button.keyboard-key');
    if (!button) return;
    const soundingMidi = Number(button.dataset.midi);
    if (!Number.isFinite(soundingMidi)) return;

    playKeyPreviewTone(soundingMidi);

    if (canClickToEdit && onKeyClick) {
      const writtenMidi = Math.max(12, Math.min(108, soundingMidi - globalTransposeSemitones));
      onKeyClick(writtenMidi);
    }
  }, [canClickToEdit, globalTransposeSemitones, onKeyClick, playKeyPreviewTone]);

  return (
    <section
      className="fretboard-panel keyboard-panel"
      aria-label="Live instrument keyboard"
      style={{ '--fretboard-track-color': accentColor } as React.CSSProperties}
    >
      <div className="fretboard-header">
        <div className="fretboard-title-group">
          <strong>Keyboard</strong>
          {track && (
            <span className="fretboard-track-badge">
              {track.name}
              {isNativeStringed ? ' · Piano projection' : ''}
              {globalTransposeSemitones !== 0
                ? ` · Pitch ${globalTransposeSemitones > 0 ? `+${globalTransposeSemitones}` : globalTransposeSemitones} st`
                : ''}
            </span>
          )}
          {canClickToEdit ? (
            <span className="fretboard-hint">Click a key to toggle note on selected beat</span>
          ) : (
            track && !isPercussion && (
              <span className="fretboard-hint">Click any key to audition pitch</span>
            )
          )}
        </div>
        <div className="fretboard-actions">
          {onSwitchMode && (
            <div className="visualizer-switcher" role="group" aria-label="Visualizer instrument view">
              <button
                type="button"
                className="fretboard-mode-btn"
                aria-pressed={false}
                onClick={() => onSwitchMode('fretboard')}
              >
                Fretboard
              </button>
              <button
                type="button"
                className="fretboard-mode-btn active"
                aria-pressed={true}
                onClick={() => onSwitchMode('keyboard')}
              >
                Piano
              </button>
            </div>
          )}
          <div className="visualizer-switcher" role="group" aria-label="Keyboard key count">
            {(['49', '61', '88'] as const).map(id => (
              <button
                key={id}
                type="button"
                className={`fretboard-mode-btn ${rangeId === id ? 'active' : ''}`}
                aria-pressed={rangeId === id}
                title={`${id}-key keyboard range`}
                onClick={() => setRangeId(id)}
              >
                {id}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`fretboard-mode-btn ${showAllLabels ? 'active' : ''}`}
            aria-pressed={showAllLabels}
            onClick={() => setShowAllLabels(v => !v)}
          >
            {showAllLabels ? 'All notes' : 'C only'}
          </button>
          {onClose && (
            <button
              type="button"
              className="fretboard-close-btn"
              onClick={onClose}
              aria-label="Hide keyboard"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {!track ? (
        <div className="fretboard-empty">Load a song to inspect the live keyboard.</div>
      ) : isPercussion ? (
        <div className="fretboard-empty">
          Percussion track selected — switch to a melodic track to view the live keyboard, or edit drum hits in the Song inspector.
        </div>
      ) : (
        <div className="fretboard-scroll keyboard-scroll" ref={scrollContainerRef}>
          <div
            className={`keyboard-bed range-${rangeId} ${canClickToEdit ? 'editable' : ''}`}
            style={{ '--keyboard-white-count': whiteCount } as React.CSSProperties}
            onClick={handleKeyboardClick}
          >
            <div className="keyboard-white-keys">
              {whiteKeys.map(key => {
                const marker = markerLookup.get(key.midi);
                const isMiddleC = key.midi === 60;
                const showLabel = showAllLabels || key.noteName === 'C';
                return (
                  <button
                    key={key.midi}
                    type="button"
                    data-midi={key.midi}
                    className={[
                      'keyboard-key',
                      'white',
                      isMiddleC ? 'middle-c' : '',
                      marker ? `active-${marker.source}` : ''
                    ].filter(Boolean).join(' ')}
                    aria-label={key.fullLabel}
                  >
                    {marker && <span className="keyboard-key-indicator" aria-hidden="true" />}
                    {showLabel && (
                      <span className="keyboard-key-label">
                        {key.noteName === 'C' ? key.fullLabel : key.noteName}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="keyboard-black-keys">
              {blackKeys.map(key => {
                const marker = markerLookup.get(key.midi);
                const leftPct = (key.whiteIndex / whiteCount) * 100;
                return (
                  <button
                    key={key.midi}
                    type="button"
                    data-midi={key.midi}
                    style={{ left: `${leftPct}%` }}
                    className={[
                      'keyboard-key',
                      'black',
                      marker ? `active-${marker.source}` : ''
                    ].filter(Boolean).join(' ')}
                    aria-label={key.fullLabel}
                  >
                    {marker && <span className="keyboard-key-indicator" aria-hidden="true" />}
                    {showAllLabels && (
                      <span className="keyboard-key-label">{key.noteName}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}));

KeyboardView.displayName = 'KeyboardView';

export default KeyboardView;

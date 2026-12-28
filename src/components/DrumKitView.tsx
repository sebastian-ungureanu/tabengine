import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { getInstrumentCategory, INSTRUMENT_COLORS } from '../utils/instruments';
import { STANDARD_DRUM_PADS, type DrumPadDefinition } from '../utils/scoreEditing';

export interface DrumKitMarker {
  padId: string;
  source: 'bar' | 'selected' | 'playback';
}

export interface DrumKitViewRef {
  updatePlaybackBeats: (beats: alphaTab.model.Beat[]) => void;
  clearPlaybackBeats: () => void;
}

export interface DrumKitViewProps {
  track: alphaTab.model.Track | null;
  selectedBeat: alphaTab.model.Beat | null;
  currentBarIndex?: number;
  scoreEditRevision: number;
  trackNameRevision: number;
  onToggleDrumPad?: (pad: DrumPadDefinition) => void;
  onClose?: () => void;
}

const PAD_BY_ID = new Map<string, DrumPadDefinition>(
  STANDARD_DRUM_PADS.map(pad => [pad.id, pad])
);

const MIDI_TO_PAD_ID: Record<number, string> = {
  // Kick variants
  35: 'kick',
  36: 'kick',
  // Snare variants
  37: 'sidestick',
  38: 'snare',
  40: 'rimshot',
  // Toms (including GM High Tom 50 & High Floor Tom 43 aliases)
  41: 'tom-floor',
  43: 'tom-floor',
  45: 'tom-low',
  47: 'tom-mid',
  48: 'tom-high',
  50: 'tom-high',
  // Hi-Hat
  42: 'hh-closed',
  44: 'hh-pedal',
  46: 'hh-open',
  // Cymbals (including Splash 55 -> crash-1 & Ride 2 59 -> ride aliases)
  49: 'crash-1',
  55: 'crash-1',
  57: 'crash-2',
  51: 'ride',
  59: 'ride',
  53: 'ride-bell',
  52: 'china'
};

const GP7_ARTICULATION_ID_TO_PAD_ID: Record<number, string> = {
  91: 'rimshot',
  92: 'hh-open',
  93: 'ride-bell',
  94: 'ride',
  95: 'crash-1',
  96: 'china',
  97: 'crash-1',
  98: 'crash-2'
};

const markersEqual = (a: DrumKitMarker[], b: DrumKitMarker[]): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].padId !== b[i].padId || a[i].source !== b[i].source) {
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

const resolveDrumPadIdFromNote = (
  note: alphaTab.model.Note,
  track: alphaTab.model.Track
): string | null => {
  if (!note.isVisible) return null;

  const artIdx = note.percussionArticulation;
  if (Number.isFinite(artIdx) && artIdx >= 0) {
    if (artIdx < track.percussionArticulations.length) {
      const art = track.percussionArticulations[artIdx];
      if (art) {
        if (art.id in GP7_ARTICULATION_ID_TO_PAD_ID) {
          return GP7_ARTICULATION_ID_TO_PAD_ID[art.id];
        }
        if (art.outputMidiNumber in MIDI_TO_PAD_ID) {
          return MIDI_TO_PAD_ID[art.outputMidiNumber];
        }
        if (art.id in MIDI_TO_PAD_ID) {
          return MIDI_TO_PAD_ID[art.id];
        }
      }
    }
    if (artIdx in GP7_ARTICULATION_ID_TO_PAD_ID) {
      return GP7_ARTICULATION_ID_TO_PAD_ID[artIdx];
    }
    if (artIdx in MIDI_TO_PAD_ID) {
      return MIDI_TO_PAD_ID[artIdx];
    }
  }

  const realVal = Math.round(note.realValue);
  if (Number.isFinite(realVal) && realVal in MIDI_TO_PAD_ID) {
    return MIDI_TO_PAD_ID[realVal];
  }

  return null;
};

type MarkerPriority = 'bar' | 'selected' | 'playback';

const SOURCE_PRIORITY: Record<MarkerPriority, number> = {
  bar: 1,
  selected: 2,
  playback: 3
};

const pickHigherPriority = (
  ...sources: Array<MarkerPriority | undefined>
): MarkerPriority | undefined => {
  let best: MarkerPriority | undefined;
  let bestRank = 0;
  for (const s of sources) {
    if (!s) continue;
    const rank = SOURCE_PRIORITY[s];
    if (rank > bestRank) {
      bestRank = rank;
      best = s;
    }
  }
  return best;
};

const createNoiseBuffer = (ctx: AudioContext): AudioBuffer => {
  const length = Math.floor(ctx.sampleRate * 0.75);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
};

const synthesizeDrumHit = (ctx: AudioContext, noiseBuffer: AudioBuffer, padId: string) => {
  const now = ctx.currentTime;

  const playTone = (
    startFreq: number,
    endFreq: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine'
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  };

  const playFilteredNoise = (
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    duration: number,
    gainPeak: number
  ) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    filter.Q.setValueAtTime(q, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + duration + 0.02);
  };

  switch (padId) {
    case 'kick':
      playTone(150, 42, 0.18, 0.55, 'sine');
      playTone(95, 36, 0.12, 0.25, 'triangle');
      playFilteredNoise('bandpass', 2400, 1.2, 0.02, 0.12);
      break;
    case 'snare':
      playTone(195, 115, 0.11, 0.28, 'triangle');
      playFilteredNoise('highpass', 1100, 0.7, 0.16, 0.34);
      break;
    case 'rimshot':
      playTone(340, 165, 0.09, 0.32, 'triangle');
      playTone(1650, 920, 0.03, 0.22, 'square');
      playFilteredNoise('bandpass', 2600, 1.4, 0.14, 0.35);
      break;
    case 'sidestick':
      playTone(880, 420, 0.035, 0.3, 'triangle');
      playFilteredNoise('bandpass', 3200, 2.5, 0.028, 0.18);
      break;
    case 'tom-high':
      playTone(230, 132, 0.22, 0.36, 'sine');
      playTone(345, 200, 0.08, 0.12, 'triangle');
      break;
    case 'tom-mid':
      playTone(178, 102, 0.25, 0.38, 'sine');
      playTone(265, 155, 0.08, 0.12, 'triangle');
      break;
    case 'tom-low':
      playTone(138, 76, 0.28, 0.4, 'sine');
      playTone(205, 115, 0.09, 0.12, 'triangle');
      break;
    case 'tom-floor':
      playTone(104, 56, 0.34, 0.44, 'sine');
      playTone(155, 86, 0.1, 0.14, 'triangle');
      break;
    case 'hh-closed':
      playFilteredNoise('highpass', 7200, 1.1, 0.055, 0.24);
      break;
    case 'hh-pedal':
      playFilteredNoise('highpass', 5400, 1.6, 0.075, 0.22);
      playTone(460, 280, 0.03, 0.08, 'triangle');
      break;
    case 'hh-open':
      playFilteredNoise('highpass', 6200, 0.8, 0.34, 0.26);
      break;
    case 'crash-1':
      playFilteredNoise('highpass', 4200, 0.5, 0.58, 0.3);
      playTone(620, 590, 0.24, 0.07, 'square');
      break;
    case 'crash-2':
      playFilteredNoise('highpass', 3600, 0.5, 0.64, 0.3);
      playTone(510, 485, 0.26, 0.07, 'square');
      break;
    case 'ride':
      playFilteredNoise('bandpass', 6400, 1.8, 0.42, 0.22);
      playTone(1240, 1210, 0.3, 0.08, 'triangle');
      break;
    case 'ride-bell':
      playTone(1960, 1930, 0.32, 0.22, 'triangle');
      playTone(2940, 2900, 0.24, 0.12, 'sine');
      playFilteredNoise('highpass', 7400, 2.0, 0.14, 0.14);
      break;
    case 'china':
      playFilteredNoise('bandpass', 3100, 0.9, 0.48, 0.34);
      playTone(415, 390, 0.22, 0.1, 'sawtooth');
      break;
    default:
      playFilteredNoise('bandpass', 2000, 1, 0.1, 0.2);
      break;
  }
};

const DrumKitView = memo(forwardRef<DrumKitViewRef, DrumKitViewProps>(({
  track,
  selectedBeat,
  currentBarIndex = 0,
  scoreEditRevision,
  trackNameRevision,
  onToggleDrumPad,
  onClose
}, ref) => {
  const previewCtxRef = useRef<AudioContext | null>(null);
  const noiseBufferRef = useRef<AudioBuffer | null>(null);
  const hitTimerRef = useRef<Map<string, number>>(new Map());

  const [playbackMarkers, setPlaybackMarkers] = useState<DrumKitMarker[]>([]);
  const [playbackBarMarkers, setPlaybackBarMarkers] = useState<DrumKitMarker[]>([]);
  const [hasPlaybackContext, setHasPlaybackContext] = useState(false);
  const [recentHits, setRecentHits] = useState<Record<string, number>>({});

  const staff = track?.staves[0] ?? null;
  const isPercussion = Boolean(track?.isPercussion || staff?.isPercussion);
  const category = getInstrumentCategory(track);
  const accentColor = INSTRUMENT_COLORS[category] || '#f97316';

  const extractMarkersFromBeats = useCallback((
    beats: alphaTab.model.Beat[],
    source: 'bar' | 'selected' | 'playback'
  ): DrumKitMarker[] => {
    if (!track || !isPercussion) return [];
    const markers: DrumKitMarker[] = [];
    const seen = new Set<string>();

    for (const beat of beats) {
      if (beat.voice.bar.staff.track.index !== track.index) continue;
      for (const note of beat.notes) {
        const padId = resolveDrumPadIdFromNote(note, track);
        if (!padId || seen.has(padId)) continue;
        seen.add(padId);
        markers.push({ padId, source });
      }
    }

    return markers;
  }, [track, isPercussion]);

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
    if (hasPlaybackContext || !track || !isPercussion) return [];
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
    const map = new Map<string, MarkerPriority>();
    const barMarkers = hasPlaybackContext ? playbackBarMarkers : staticBarMarkers;
    for (const marker of barMarkers) {
      map.set(marker.padId, marker.source);
    }
    if (!hasPlaybackContext) {
      for (const marker of selectedMarkers) {
        map.set(marker.padId, marker.source);
      }
    }
    for (const marker of playbackMarkers) {
      map.set(marker.padId, marker.source);
    }
    return map;
  }, [hasPlaybackContext, playbackBarMarkers, staticBarMarkers, selectedMarkers, playbackMarkers]);

  useEffect(() => {
    const timers = hitTimerRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
      if (previewCtxRef.current) {
        previewCtxRef.current.close().catch(() => {});
        previewCtxRef.current = null;
        noiseBufferRef.current = null;
      }
    };
  }, []);

  const playDrumPreview = useCallback((padId: string) => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      let ctx = previewCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = new AudioCtx();
        previewCtxRef.current = ctx;
        noiseBufferRef.current = createNoiseBuffer(ctx);
      }
      if (!noiseBufferRef.current) {
        noiseBufferRef.current = createNoiseBuffer(ctx);
      }
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      synthesizeDrumHit(ctx, noiseBufferRef.current, padId);
    } catch {
      // Ignore Web Audio autoplay restrictions
    }
  }, []);

  const triggerHitFlash = useCallback((padId: string) => {
    setRecentHits(prev => ({ ...prev, [padId]: (prev[padId] ?? 0) + 1 }));
    const existing = hitTimerRef.current.get(padId);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const timer = window.setTimeout(() => {
      hitTimerRef.current.delete(padId);
      setRecentHits(prev => {
        if (!(padId in prev)) return prev;
        const next = { ...prev };
        delete next[padId];
        return next;
      });
    }, 180);
    hitTimerRef.current.set(padId, timer);
  }, []);

  const canClickToEdit = Boolean(
    onToggleDrumPad &&
    isPercussion &&
    selectedBeat &&
    track &&
    selectedBeat.voice.bar.staff.track.index === track.index
  );

  const handlePadActivate = useCallback((padId: string) => {
    playDrumPreview(padId);
    triggerHitFlash(padId);
    if (canClickToEdit && onToggleDrumPad) {
      const pad = PAD_BY_ID.get(padId);
      if (pad) {
        onToggleDrumPad(pad);
      }
    }
  }, [canClickToEdit, onToggleDrumPad, playDrumPreview, triggerHitFlash]);

  const getPieceState = (padId: string, ...subPadIds: string[]) => {
    const direct = markerLookup.get(padId);
    const aggregate = pickHigherPriority(direct, ...subPadIds.map(id => markerLookup.get(id)));
    const isHit = Boolean(recentHits[padId]) || subPadIds.some(id => Boolean(recentHits[id]));
    return {
      direct,
      aggregate,
      className: [
        aggregate ? `active-${aggregate}` : '',
        isHit ? 'just-hit' : ''
      ].filter(Boolean).join(' ')
    };
  };

  const getSubPillClass = (padId: string) => {
    const state = markerLookup.get(padId);
    return [
      'drumkit-subpill',
      state ? `active-${state}` : '',
      recentHits[padId] ? 'just-hit' : ''
    ].filter(Boolean).join(' ');
  };

  const crash1State = getPieceState('crash-1');
  const crash2State = getPieceState('crash-2');
  const chinaState = getPieceState('china');
  const hihatState = getPieceState('hh-closed', 'hh-open', 'hh-pedal');
  const snareState = getPieceState('snare', 'rimshot', 'sidestick');
  const tomHighState = getPieceState('tom-high');
  const tomMidState = getPieceState('tom-mid');
  const tomLowState = getPieceState('tom-low');
  const tomFloorState = getPieceState('tom-floor');
  const kickState = getPieceState('kick');
  const rideState = getPieceState('ride');
  const rideBellState = getPieceState('ride-bell');
  const rideAggregate = pickHigherPriority(rideState.direct, rideBellState.direct);

  const hihatActiveSub =
    markerLookup.get('hh-open') === 'playback' || markerLookup.get('hh-open') === 'selected'
      ? 'Open'
      : markerLookup.get('hh-pedal') === 'playback' || markerLookup.get('hh-pedal') === 'selected'
        ? 'Pedal'
        : 'Closed';

  return (
    <section
      className="fretboard-panel drumkit-panel"
      aria-label="Live drum kit"
      style={{ '--fretboard-track-color': accentColor } as React.CSSProperties}
    >
      <div className="fretboard-header">
        <div className="fretboard-title-group">
          <strong>Drum Kit</strong>
          {track && (
            <span className="fretboard-track-badge">
              {track.name}
            </span>
          )}
          {canClickToEdit ? (
            <span className="fretboard-hint">Click any drum or cymbal to toggle on selected beat</span>
          ) : (
            track && isPercussion && (
              <span className="fretboard-hint">Click any piece to audition · select a beat to edit hits</span>
            )
          )}
        </div>
        <div className="fretboard-actions">
          {onClose && (
            <button
              type="button"
              className="fretboard-close-btn"
              onClick={onClose}
              aria-label="Hide drum kit"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {!track ? (
        <div className="fretboard-empty">Load a song to inspect the live drum kit.</div>
      ) : (
        <div className="fretboard-scroll drumkit-scroll">
          <div className={`drumkit-stage ${canClickToEdit ? 'editable' : ''}`}>
            {/* Subtle overhead rack & stand frame */}
            <svg className="drumkit-hardware" viewBox="0 0 760 188" preserveAspectRatio="none" aria-hidden="true">
              <path d="M90 48 Q220 22 356 20 Q495 22 694 52" />
              <line x1="258" y1="26" x2="258" y2="48" />
              <line x1="357" y1="20" x2="357" y2="42" />
              <line x1="456" y1="26" x2="456" y2="48" />
              <line x1="72" y1="130" x2="72" y2="176" />
              <line x1="630" y1="132" x2="664" y2="176" />
              <ellipse cx="357" cy="134" rx="54" ry="44" className="drumkit-kick-rug" />
            </svg>

            {/* Left Crash */}
            <button
              type="button"
              className={`drumkit-piece drumkit-cymbal piece-crash-1 ${crash1State.className}`}
              aria-pressed={crash1State.direct === 'selected'}
              aria-label="Crash 1 cymbal"
              title="Crash High (Crash 1)"
              onClick={() => handlePadActivate('crash-1')}
            >
              <span className="drumkit-cymbal-bell" aria-hidden="true" />
              <span className="drumkit-piece-label">Crash 1</span>
            </button>

            {/* Hi-Hat Cymbal (Closed) + Open / Pedal pills */}
            <button
              type="button"
              className={`drumkit-piece drumkit-cymbal piece-hihat ${hihatState.className}`}
              aria-pressed={hihatState.direct === 'selected'}
              aria-label="Closed Hi-Hat"
              title="Closed Hi-Hat"
              onClick={() => handlePadActivate('hh-closed')}
            >
              <span className="drumkit-cymbal-bell" aria-hidden="true" />
              <span className="drumkit-piece-label">Hi-Hat</span>
              <span className="drumkit-piece-sub">{hihatActiveSub}</span>
            </button>

            <div className="drumkit-hihat-pills" role="group" aria-label="Hi-hat articulations">
              <button
                type="button"
                className={getSubPillClass('hh-open')}
                aria-pressed={markerLookup.get('hh-open') === 'selected'}
                title="Open Hi-Hat"
                onClick={() => handlePadActivate('hh-open')}
              >
                Open
              </button>
              <button
                type="button"
                className={getSubPillClass('hh-pedal')}
                aria-pressed={markerLookup.get('hh-pedal') === 'selected'}
                title="Pedal Hi-Hat"
                onClick={() => handlePadActivate('hh-pedal')}
              >
                Pedal
              </button>
            </div>

            {/* Snare Drum + Rim / Side Stick pills */}
            <button
              type="button"
              className={`drumkit-piece drumkit-drum piece-snare ${snareState.className}`}
              aria-pressed={snareState.direct === 'selected'}
              aria-label="Snare drum"
              title="Snare Hit"
              onClick={() => handlePadActivate('snare')}
            >
              <span className="drumkit-piece-label">Snare</span>
            </button>

            <div className="drumkit-snare-pills" role="group" aria-label="Snare articulations">
              <button
                type="button"
                className={getSubPillClass('rimshot')}
                aria-pressed={markerLookup.get('rimshot') === 'selected'}
                title="Snare Rim Shot"
                onClick={() => handlePadActivate('rimshot')}
              >
                Rim
              </button>
              <button
                type="button"
                className={getSubPillClass('sidestick')}
                aria-pressed={markerLookup.get('sidestick') === 'selected'}
                title="Side Stick (Cross-stick)"
                onClick={() => handlePadActivate('sidestick')}
              >
                Stick
              </button>
            </div>

            {/* Rack Toms: High, Mid, Low */}
            <button
              type="button"
              className={`drumkit-piece drumkit-drum piece-tom-high ${tomHighState.className}`}
              aria-pressed={tomHighState.direct === 'selected'}
              aria-label="High Tom"
              title="High Tom"
              onClick={() => handlePadActivate('tom-high')}
            >
              <span className="drumkit-piece-label">Hi Tom</span>
            </button>

            <button
              type="button"
              className={`drumkit-piece drumkit-drum piece-tom-mid ${tomMidState.className}`}
              aria-pressed={tomMidState.direct === 'selected'}
              aria-label="Mid Tom"
              title="Mid Tom"
              onClick={() => handlePadActivate('tom-mid')}
            >
              <span className="drumkit-piece-label">Mid Tom</span>
            </button>

            <button
              type="button"
              className={`drumkit-piece drumkit-drum piece-tom-low ${tomLowState.className}`}
              aria-pressed={tomLowState.direct === 'selected'}
              aria-label="Low Tom"
              title="Low Tom"
              onClick={() => handlePadActivate('tom-low')}
            >
              <span className="drumkit-piece-label">Lo Tom</span>
            </button>

            {/* Kick / Bass Drum */}
            <button
              type="button"
              className={`drumkit-piece drumkit-kick piece-kick ${kickState.className}`}
              aria-pressed={kickState.direct === 'selected'}
              aria-label="Kick drum"
              title="Kick / Bass Drum"
              onClick={() => handlePadActivate('kick')}
            >
              <span className="drumkit-kick-beater" aria-hidden="true" />
              <span className="drumkit-piece-label">Kick</span>
            </button>

            {/* Floor Tom */}
            <button
              type="button"
              className={`drumkit-piece drumkit-drum piece-tom-floor ${tomFloorState.className}`}
              aria-pressed={tomFloorState.direct === 'selected'}
              aria-label="Floor Tom"
              title="Floor Tom"
              onClick={() => handlePadActivate('tom-floor')}
            >
              <span className="drumkit-piece-label">Floor</span>
            </button>

            {/* Crash 2 */}
            <button
              type="button"
              className={`drumkit-piece drumkit-cymbal piece-crash-2 ${crash2State.className}`}
              aria-pressed={crash2State.direct === 'selected'}
              aria-label="Crash 2 cymbal"
              title="Crash Medium (Crash 2)"
              onClick={() => handlePadActivate('crash-2')}
            >
              <span className="drumkit-cymbal-bell" aria-hidden="true" />
              <span className="drumkit-piece-label">Crash 2</span>
            </button>

            {/* Ride Cymbal + Interactive Center Bell */}
            <div
              className={[
                'drumkit-ride-wrap',
                rideAggregate ? `active-${rideAggregate}` : '',
                recentHits['ride'] || recentHits['ride-bell'] ? 'just-hit' : ''
              ].filter(Boolean).join(' ')}
            >
              <button
                type="button"
                className={`drumkit-piece drumkit-cymbal piece-ride ${rideState.className}`}
                aria-pressed={rideState.direct === 'selected'}
                aria-label="Ride cymbal"
                title="Ride Cymbal"
                onClick={() => handlePadActivate('ride')}
              >
                <span className="drumkit-piece-label drumkit-ride-label">Ride</span>
              </button>
              <button
                type="button"
                className={`drumkit-ride-bell ${rideBellState.className}`}
                aria-pressed={rideBellState.direct === 'selected'}
                aria-label="Ride bell"
                title="Ride Bell"
                onClick={() => handlePadActivate('ride-bell')}
              >
                Bell
              </button>
            </div>

            {/* China Cymbal */}
            <button
              type="button"
              className={`drumkit-piece drumkit-cymbal drumkit-china piece-china ${chinaState.className}`}
              aria-pressed={chinaState.direct === 'selected'}
              aria-label="China cymbal"
              title="China Cymbal"
              onClick={() => handlePadActivate('china')}
            >
              <span className="drumkit-cymbal-bell" aria-hidden="true" />
              <span className="drumkit-piece-label">China</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}));

DrumKitView.displayName = 'DrumKitView';

export default DrumKitView;

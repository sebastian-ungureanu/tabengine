import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useId, memo, lazy, Suspense } from 'react';
import * as alphaTab from '@coderline/alphatab';
import AlphaTabEditor, { type AlphaTabEditorRef, type TabCellClickEvent, type TabCellSelection } from './components/AlphaTabEditor';
import type { BeatExpressionSnapshot } from './components/BeatExpressionEditor';
import type { DrumKitViewRef } from './components/DrumKitView';
import type { FretboardViewRef } from './components/FretboardView';
import InstrumentIcon from './components/InstrumentIcon';
import type { KeyboardViewRef, VisualizerMode } from './components/KeyboardView';
import PracticePopover, { type SpeedTrainerState } from './components/PracticePopover';
import { StudioSelect, type StudioSelectGroup, type StudioSelectOption } from './components/StudioSelect';
import { StudioTrackControls } from './components/StudioTrackControls';
import type { NoteDetailSnapshot } from './components/TechniqueDetailEditor';
import TimelineView, { type TimelineViewRef, type TrackSettings } from './components/TimelineView';
import { ToolbarButton, ToolbarTooltipPortalProvider } from './components/ToolbarButton';
import { StudioAudioEngine, type StudioEngineSnapshot } from './audio/StudioAudioEngine';
import { TABENGINE_BUNDLE_EXTENSION, TABENGINE_BUNDLE_MIME } from './audio/storage/tabengineBundle';
import type { AudioPlaybackMode, StoredTrackStem } from './audio/types';
import { assetPath } from './utils/assetPaths';
import {
  fetchAlbumArt,
  getAlbumArtCacheKey,
  getCachedAlbumArt,
  type AlbumArtResult
} from './utils/albumArt';
import { validateStaffBars } from './utils/barValidation';
import { resolveChordDiagramShape, type ChordDiagramShape } from './utils/chordShapes';
import { createBlankScore, type BlankScoreOptions } from './utils/createBlankScore';
import { createDemoScore, DEMO_SONG_TITLE } from './utils/demoSong';
import {
  exportScoreToAlphaTex,
  exportScoreToGp7,
  exportScoreToMidi,
  sanitizeFileBaseName,
  saveBytesToDisk,
  type FileSystemFileHandleLike
} from './utils/scoreExport';
import {
  isSupportedScoreFileName,
  prepareImportedFile,
  SUPPORTED_IMPORT_ACCEPT,
  SUPPORTED_IMPORT_SUMMARY
} from './utils/scoreImport';

const BarEditorSection = lazy(() => import('./components/BarEditorSection'));
const BeatExpressionEditor = lazy(() => import('./components/BeatExpressionEditor'));
const ChordDiagram = lazy(() => import('./components/ChordDiagram'));
const DrumKitView = lazy(() => import('./components/DrumKitView'));
const FretboardView = lazy(() => import('./components/FretboardView'));
const KeyboardView = lazy(() => import('./components/KeyboardView'));
const NewSongDialog = lazy(() => import('./components/NewSongDialog'));
const NonStringNoteEditor = lazy(() => import('./components/NonStringNoteEditor'));
const SaveExportPopover = lazy(() => import('./components/SaveExportPopover'));
const TechniqueDetailEditor = lazy(() => import('./components/TechniqueDetailEditor'));
const TunerDialog = lazy(() => import('./components/TunerDialog'));
import {
  applyInstrumentPresetToTrack,
  DEFAULT_TRACK_INSTRUMENT_ID,
  getDefaultInstrumentIdForTrackType,
  getInstrumentCategory,
  getTrackInstrumentPreset,
  getTrackInstrumentPresetById,
  getVisualizerModeForTrack,
  INSTRUMENT_COLORS,
  TRACK_INSTRUMENT_GROUPS
} from './utils/instruments';
import {
  applyBendPointsToNote,
  applyDynamicsToBeat,
  applyTremoloToBeat,
  applyWhammyPointsToBeat,
  BEND_PRESETS,
  deleteBarFromScore,
  duplicateBarInScore,
  fillBarWithRests,
  insertBarInScore,
  toggleDrumPadOnBeat,
  togglePitchedNoteOnBeat,
  trimExcessBeatsFromBar,
  updateBarKeySignature,
  updateBarRepeats,
  updateBarSection,
  updateBarTempoAutomation,
  updateBarTimeSignature,
  WHAMMY_PRESETS,
  type DrumPadDefinition
} from './utils/scoreEditing';
import {
  applyClipboardBarToTarget,
  applyClipboardBeatToTarget,
  createBarClipboard,
  createBeatClipboard,
  deserializeScoreSnapshot,
  HISTORY_MERGE_WINDOW_MS,
  MAX_HISTORY_ENTRIES,
  resolveSelectionCursor,
  serializeScoreCleanly,
  serializeSelectionCursor,
  type ScoreClipboardData,
  type ScoreHistoryEntry,
  type SerializedScoreSnapshot
} from './utils/scoreHistory';
import { computeBarTiming, findBarIndexAtTick, getBeatPlaybackTick, getTracksInOrder, type ScoreBarTiming } from './utils/scoreUtils';
import { getSelectedNoteColor, type ScoreLayoutMode, type ScoreSurfaceMode } from './utils/scoreStyling';
import {
  clearPersistedSession,
  DEFAULT_USER_PREFERENCES,
  deletePersistedSong,
  isLazyPersistedJsonSource,
  loadPersistedSession,
  loadUserPreferences,
  savePersistedSessionMeta,
  savePersistedSongAndMeta,
  saveUserPreferences,
  VALID_SIDEBAR_SECTION_IDS,
  type PersistedLeftPanelTab,
  type PersistedPlaylistSongRecord,
  type PersistedRightPanelTab,
  type PersistedSidebarSectionId,
  type PersistedSongPayload,
  type PersistedSongViewState
} from './utils/sessionStorage';
import './App.css';
import './styles/studio-ux.css';

type IconName = 'skip-back' | 'rewind' | 'play' | 'pause' | 'fast-forward' | 'stop' | 'minus' | 'plus' | 'arrow-up' | 'arrow-down' | 'metronome' | 'count-in' | 'reset' | 'song-prev' | 'song-next' | 'trash' | 'moon' | 'sun' | 'fullscreen' | 'fullscreen-exit' | 'undo' | 'redo' | 'loop' | 'fretboard' | 'keyboard' | 'drums' | 'save' | 'file-plus' | 'tuner' | 'more' | 'tracks' | 'sliders' | 'timeline' | 'playlist' | 'close' | 'arrow-left' | 'chevron-down' | 'layout-horizontal' | 'panel-left' | 'panel-right' | 'grip';
type ThemeMode = 'dark' | 'light';

interface TrackLyrics {
  trackIndex: number;
  trackName: string;
  lines: string[];
}

interface SongChord {
  id: string;
  name: string;
  barNumber: number;
  trackName: string;
  tick: number;
  chordObj: alphaTab.model.Chord | null;
}

interface PlaylistSong {
  id: string;
  title: string;
  artist: string;
  album: string;
  source: unknown;
  trackCount: number;
  loadedAt: number;
  isDirty?: boolean;
  fileName?: string;
}

interface SelectedNoteSnapshot {
  fret: number;
  isDead: boolean;
  string: number;
  stringCount: number;
  isStringed: boolean;
  vibrato: boolean;
  bend: boolean;
  slide: boolean;
  harmonic: boolean;
  tap: boolean;
  grace: boolean;
  mute: boolean;
  tie: boolean;
  letRing: boolean;
  hammerPull: boolean;
}

interface SelectedBeatSnapshot {
  duration: alphaTab.model.Duration;
  dots: number;
  isTriplet: boolean;
  isRest: boolean;
  noteCount: number;
  beatCountInVoice: number;
  barNumber: number;
  isStringed: boolean;
  isPercussion: boolean;
}

type TechniqueId = 'vibrato' | 'bend' | 'slide' | 'harmonic' | 'tap' | 'grace' | 'mute' | 'letRing' | 'tie' | 'hammerPull';
type DefaultTrackType = 'guitar' | 'bass' | 'drums';
type TimelineMode = 'bars' | 'timeline';
type SelectionMode = 'single' | 'multi';
type SidebarSectionId = PersistedSidebarSectionId;

interface ScoreMetadata {
  title: string;
  artist: string;
  album: string;
  tab: string;
  music: string;
  words: string;
}

type MetadataFieldKey = keyof ScoreMetadata;

const EMPTY_SCORE_METADATA: ScoreMetadata = {
  title: '',
  artist: '',
  album: '',
  tab: '',
  music: '',
  words: ''
};

const METADATA_FIELDS: Array<{ key: MetadataFieldKey; label: string; id: string }> = [
  { key: 'title', label: 'Title', id: 'score-meta-title' },
  { key: 'artist', label: 'Artist', id: 'score-meta-artist' },
  { key: 'album', label: 'Album', id: 'score-meta-album' },
  { key: 'tab', label: 'Transcribed by', id: 'score-meta-tab' },
  { key: 'music', label: 'Music', id: 'score-meta-music' },
  { key: 'words', label: 'Words', id: 'score-meta-words' }
];

const extractScoreMetadata = (loadedScore: alphaTab.model.Score | null): ScoreMetadata => {
  if (!loadedScore) return EMPTY_SCORE_METADATA;
  return {
    title: loadedScore.title || '',
    artist: loadedScore.artist || '',
    album: loadedScore.album || '',
    tab: loadedScore.tab || '',
    music: loadedScore.music || '',
    words: loadedScore.words || ''
  };
};

const TECHNIQUES: Array<{ id: TechniqueId; label: string; title: string }> = [
  { id: 'vibrato', label: 'Vib', title: 'Vibrato' },
  { id: 'bend', label: 'Bend', title: 'Bend' },
  { id: 'slide', label: 'Slide', title: 'Slide' },
  { id: 'harmonic', label: 'Harm', title: 'Natural harmonic' },
  { id: 'tap', label: 'Tap', title: 'Left-hand tap' },
  { id: 'grace', label: 'Grace', title: 'Grace note' },
  { id: 'mute', label: 'Mute', title: 'Palm mute' },
  { id: 'letRing', label: 'Let ring', title: 'Let ring' },
  { id: 'tie', label: 'Tie', title: 'Tie' },
  { id: 'hammerPull', label: 'H/P', title: 'Hammer-on / Pull-off' }
];

const GETTING_STARTED_STEPS = [
  {
    title: 'Load a song',
    description: 'Open a Guitar Pro file from your device, or start with the demo song to explore the workspace.',
    imageSrc: assetPath('screenshots/step1.png'),
    imageAlt: 'Playlist with loaded songs'
  },
  {
    title: 'Configure your view',
    description: 'Select your preferred view, instrument, and playback behavior. Reorder, mute, solo, or balance parts as needed.',
    imageSrc: assetPath('screenshots/step2.png'),
    imageAlt: 'Rendered sheet music and tablature with track mixer'
  },
  {
    title: 'Play and enjoy',
    description: 'Use playback, tempo, zoom, timeline navigation, and note tools to practice or edit the arrangement.',
    imageSrc: assetPath('screenshots/step3.png'),
    imageAlt: 'Timeline view with arranged instrument tracks'
  }
];

const HAMMER_PULL_LOOKUP_BAR_OFFSET = 3;
const MIN_FRET = 0;
const MAX_FRET = 24;
const FRET_MULTI_DIGIT_WINDOW_MS = 900;
const SELECTED_NOTE_SUB_ELEMENTS: alphaTab.model.NoteSubElement[] = [
  alphaTab.model.NoteSubElement.GuitarTabFretNumber,
  alphaTab.model.NoteSubElement.GuitarTabEffects,
  alphaTab.model.NoteSubElement.StandardNotationNoteHead,
  alphaTab.model.NoteSubElement.StandardNotationAccidentals,
  alphaTab.model.NoteSubElement.StandardNotationEffects,
  alphaTab.model.NoteSubElement.SlashNoteHead,
  alphaTab.model.NoteSubElement.NumberedNumber
];

const SELECTED_BEAT_REST_SUB_ELEMENTS: alphaTab.model.BeatSubElement[] = [
  alphaTab.model.BeatSubElement.StandardNotationRests,
  alphaTab.model.BeatSubElement.GuitarTabRests,
  alphaTab.model.BeatSubElement.SlashRests,
  alphaTab.model.BeatSubElement.NumberedRests
];

const DURATION_OPTIONS: Array<{
  duration: alphaTab.model.Duration;
  label: string;
  title: string;
}> = [
  { duration: alphaTab.model.Duration.Whole, label: '1', title: 'Whole (1/1)' },
  { duration: alphaTab.model.Duration.Half, label: '1/2', title: 'Half (1/2)' },
  { duration: alphaTab.model.Duration.Quarter, label: '1/4', title: 'Quarter (1/4)' },
  { duration: alphaTab.model.Duration.Eighth, label: '1/8', title: 'Eighth (1/8)' },
  { duration: alphaTab.model.Duration.Sixteenth, label: '1/16', title: 'Sixteenth (1/16)' },
  { duration: alphaTab.model.Duration.ThirtySecond, label: '1/32', title: 'Thirty-second (1/32)' },
  { duration: alphaTab.model.Duration.SixtyFourth, label: '1/64', title: 'Sixty-fourth (1/64)' }
];

const createSelectedNoteStyle = (
  baseStyle: alphaTab.model.NoteStyle | undefined,
  selectedColor: alphaTab.model.Color
): alphaTab.model.NoteStyle => {
  const style = new alphaTab.model.NoteStyle();
  if (baseStyle) {
    style.noteHead = baseStyle.noteHead;
    style.noteHeadCenterOnStem = baseStyle.noteHeadCenterOnStem;
    baseStyle.colors.forEach((color, key) => {
      style.colors.set(key, color);
    });
  }
  for (const element of SELECTED_NOTE_SUB_ELEMENTS) {
    style.colors.set(element, selectedColor);
  }
  return style;
};

const createSelectedBeatRestStyle = (
  baseStyle: alphaTab.model.BeatStyle | undefined,
  selectedColor: alphaTab.model.Color
): alphaTab.model.BeatStyle => {
  const style = new alphaTab.model.BeatStyle();
  if (baseStyle) {
    baseStyle.colors.forEach((color, key) => {
      style.colors.set(key, color);
    });
  }
  for (const element of SELECTED_BEAT_REST_SUB_ELEMENTS) {
    style.colors.set(element, selectedColor);
  }
  return style;
};
const MAX_TRACK_VOLUME = 16;
const PAN_CENTER_BALANCE = 8;
const MIN_PAN = -8;
const MAX_PAN = 8;
const MIN_TUNING_MIDI = 16; // E0
const MAX_TUNING_MIDI = 88; // E6
const MIN_CAPO = 0;
const MAX_CAPO = 12;
const TUNING_STRING_COUNTS = [4, 5, 6, 7] as const;
const DEFAULT_TRACK_SETTINGS: TrackSettings = { volume: 8, pan: 0, mute: false, solo: false };

const TUNING_MIDI_OPTIONS: ReadonlyArray<{ midi: number; label: string }> = Array.from(
  { length: MAX_TUNING_MIDI - MIN_TUNING_MIDI + 1 },
  (_, offset) => {
    const midi = MIN_TUNING_MIDI + offset;
    return {
      midi,
      label: alphaTab.model.Tuning.getTextForTuning(midi, true)
    };
  }
);

const TUNING_MIDI_SELECT_OPTIONS: readonly StudioSelectOption[] = TUNING_MIDI_OPTIONS.map(option => ({
  value: String(option.midi),
  label: option.label
}));

const TRACK_INSTRUMENT_SELECT_GROUPS: readonly StudioSelectGroup[] = TRACK_INSTRUMENT_GROUPS.map(
  ({ group, instruments }) => ({
    label: group,
    options: instruments.map(instrument => ({
      value: instrument.id,
      label: instrument.label
    }))
  })
);

const NEW_TRACK_INSTRUMENT_SELECT_GROUPS: readonly StudioSelectGroup[] = TRACK_INSTRUMENT_GROUPS.map(
  ({ group, instruments }) => ({
    label: group,
    options: instruments.map(instrument => ({
      value: instrument.id,
      label: instrument.label,
      description: instrument.summary
    }))
  })
);

interface TuningPresetOption {
  key: string;
  name: string;
  tunings: number[];
  isStandard: boolean;
  notesLabel: string;
}

const formatTuningNotesLowToHigh = (tunings: number[], includeOctave = false) => {
  return [...tunings]
    .reverse()
    .map(midi => alphaTab.model.Tuning.getTextForTuning(midi, includeOctave))
    .join(' ');
};

const getTuningPresetsForStringCount = (stringCount: number): TuningPresetOption[] => {
  if (alphaTab.model.Tuning.getPresetsFor(6).length === 0) {
    alphaTab.model.Tuning.initialize();
  }

  const rawPresets = alphaTab.model.Tuning.getPresetsFor(stringCount);
  const seenKeys = new Set<string>();
  const presets: TuningPresetOption[] = [];

  for (const preset of rawPresets) {
    const key = preset.tunings.join(',');
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    presets.push({
      key,
      name: preset.name,
      tunings: [...preset.tunings],
      isStandard: preset.isStandard,
      notesLabel: formatTuningNotesLowToHigh(preset.tunings, false)
    });
  }

  return presets;
};

const buildTuningModel = (tunings: number[], preferredName?: string): alphaTab.model.Tuning => {
  if (alphaTab.model.Tuning.getPresetsFor(6).length === 0) {
    alphaTab.model.Tuning.initialize();
  }
  const matched = alphaTab.model.Tuning.findTuning(tunings);
  if (matched) {
    return new alphaTab.model.Tuning(matched.name, [...tunings], matched.isStandard);
  }
  return new alphaTab.model.Tuning(preferredName?.trim() || 'Custom Tuning', [...tunings], false);
};

const clampStaffNotesToStringCount = (staff: alphaTab.model.Staff, stringCount: number) => {
  for (const bar of staff.bars) {
    for (const voice of bar.voices) {
      for (const beat of voice.beats) {
        let changed = false;
        for (const note of beat.notes) {
          if (note.string > stringCount) {
            let targetString = stringCount;
            while (
              targetString > 1 &&
              beat.notes.some(other => other !== note && other.string === targetString)
            ) {
              targetString -= 1;
            }
            note.string = targetString;
            changed = true;
          }
        }
        if (changed) {
          beat.noteStringLookup.clear();
          for (const note of beat.notes) {
            if (note.string >= 0) {
              beat.noteStringLookup.set(note.string, note);
            }
          }
        }
      }
    }
  }
};

const cloneScoreSource = (source: unknown) => {
  if (source instanceof ArrayBuffer) return source.slice(0);
  if (source instanceof Uint8Array) return source.slice(0);
  return source;
};

const balanceToPan = (balance: number) => Math.max(MIN_PAN, Math.min(MAX_PAN, Math.round(balance) - PAN_CENTER_BALANCE));
const panToBalance = (pan: number) => Math.max(0, Math.min(16, Math.round(pan) + PAN_CENTER_BALANCE));

const isDefaultTrackTypeMatch = (track: alphaTab.model.Track, defaultTrackType: DefaultTrackType) => {
  const category = getInstrumentCategory(track);

  switch (defaultTrackType) {
    case 'guitar':
      return category === 'Acoustic guitar' || category === 'Electric guitar';
    case 'bass':
      return category === 'Bass';
    case 'drums':
      return category === 'Percussion';
  }
};

const Icon = memo(({ name }: { name: IconName }) => {
  switch (name) {
    case 'skip-back':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 5v14" />
          <path d="M18 6 9 12l9 6V6Z" />
        </svg>
      );
    case 'rewind':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m11 7-7 5 7 5V7Z" />
          <path d="m20 7-7 5 7 5V7Z" />
        </svg>
      );
    case 'play':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 5v14l11-7L8 5Z" />
        </svg>
      );
    case 'pause':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 5v14" />
          <path d="M16 5v14" />
        </svg>
      );
    case 'fast-forward':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m13 7 7 5-7 5V7Z" />
          <path d="m4 7 7 5-7 5V7Z" />
        </svg>
      );
    case 'stop':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7 7h10v10H7z" />
        </svg>
      );
    case 'minus':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 12h14" />
        </svg>
      );
    case 'plus':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
      );
    case 'arrow-up':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 19V5" />
          <path d="m5 12 7-7 7 7" />
        </svg>
      );
    case 'arrow-down':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 5v14" />
          <path d="m19 12-7 7-7-7" />
        </svg>
      );
    case 'metronome':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 21h8" />
          <path d="M7 21 10 3h4l3 18" />
          <path d="M12 6v8" />
          <path d="m12 14 4-3" />
          <path d="M9 17h6" />
        </svg>
      );
    case 'count-in':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5.5 3h13" />
          <path d="M5.5 21h13" />
          <path d="M7.5 3v3Q7.5 9.2 12 12Q16.5 9.2 16.5 6V3" />
          <path d="M7.5 21v-3Q7.5 14.8 12 12Q16.5 14.8 16.5 18v3" />
          <path className="count-in-sand" d="M9.8 6.8h4.4L12 9.4Z" />
          <path className="count-in-sand" d="M9.6 20 12 17.2 14.4 20Z" />
        </svg>
      );
    case 'reset':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7v5h5" />
          <path d="M5.6 12A7 7 0 1 0 8 6.3L4 10" />
        </svg>
      );
    case 'song-prev':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 18 9 12l6-6" />
        </svg>
      );
    case 'song-next':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 18 6-6-6-6" />
        </svg>
      );
    case 'trash':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 6h18" />
          <path d="M8 6V4h8v2" />
          <path d="m6 6 1 15h10l1-15" />
          <path d="M10 11v6" />
          <path d="M14 11v6" />
        </svg>
      );
    case 'moon':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M20.4 14.6A8 8 0 0 1 9.4 3.6 8.5 8.5 0 1 0 20.4 14.6Z" />
        </svg>
      );
    case 'sun':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </svg>
      );
    case 'fullscreen':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 3H3v5" />
          <path d="M3 3l7 7" />
          <path d="M16 3h5v5" />
          <path d="m21 3-7 7" />
          <path d="M8 21H3v-5" />
          <path d="m3 21 7-7" />
          <path d="M16 21h5v-5" />
          <path d="m21 21-7-7" />
        </svg>
      );
    case 'fullscreen-exit':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 3v6H3" />
          <path d="m3 9 6-6" />
          <path d="M15 3v6h6" />
          <path d="m21 9-6-6" />
          <path d="M9 21v-6H3" />
          <path d="m3 15 6 6" />
          <path d="M15 21v-6h6" />
          <path d="m21 15-6 6" />
        </svg>
      );
    case 'undo':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
      );
    case 'redo':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
        </svg>
      );
    case 'loop':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m17 2 4 4-4 4" />
          <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
          <path d="m7 22-4-4 4-4" />
          <path d="M21 13v1a4 4 0 0 1-4 4H3" />
        </svg>
      );
    case 'fretboard':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="6" width="18" height="12" rx="2" />
          <path d="M8 6v12" />
          <path d="M13 6v12" />
          <path d="M17.5 6v12" />
          <path d="M3 10h18" />
          <path d="M3 14h18" />
        </svg>
      );
    case 'keyboard':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M9 13v6" />
          <path d="M15 13v6" />
          <path d="M7.5 5v8h3V5" fill="currentColor" stroke="none" />
          <path d="M13.5 5v8h3V5" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'drums':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <ellipse cx="12" cy="11" rx="8" ry="3.2" />
          <path d="M4 11v6.2c0 1.8 3.6 3.3 8 3.3s8-1.5 8-3.3V11" />
          <path d="M9 14v6" />
          <path d="M15 14v6" />
          <path d="M6.5 4.5 12 9.5" />
          <path d="M17.5 4.5 12 9.5" />
        </svg>
      );
    case 'save':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
          <path d="M17 21v-8H7v8" />
          <path d="M7 3v5h8" />
        </svg>
      );
    case 'file-plus':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <path d="M14 2v6h6" />
          <path d="M12 18v-6" />
          <path d="M9 15h6" />
        </svg>
      );
    case 'tuner':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 3v7a4 4 0 0 0 8 0V3" />
          <path d="M12 14v7" />
          <circle cx="12" cy="21" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'more':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'tracks':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h16" />
          <path d="M4 12h16" />
          <path d="M4 18h16" />
          <circle cx="9" cy="6" r="2" fill="currentColor" />
          <circle cx="15" cy="12" r="2" fill="currentColor" />
          <circle cx="11" cy="18" r="2" fill="currentColor" />
        </svg>
      );
    case 'sliders':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m14.5 5.5 4 4L9 19H5v-4l9.5-9.5Z" />
          <path d="m12.5 7.5 4 4" />
        </svg>
      );
    case 'timeline':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 9h18" />
          <path d="M8 13h5" />
          <path d="M11 16.5h6" />
          <path d="M9 4v5" />
          <path d="M15 4v5" />
        </svg>
      );
    case 'playlist':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h12" />
          <path d="M4 11h12" />
          <path d="M4 16h8" />
          <path d="M18 16V9l3 1" />
          <circle cx="16.5" cy="16.5" r="2" />
        </svg>
      );
    case 'close':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6 6 18 18" />
          <path d="M18 6 6 18" />
        </svg>
      );
    case 'arrow-left':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 12H5" />
          <path d="m12 19-7-7 7-7" />
        </svg>
      );
    case 'chevron-down':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      );
    case 'layout-horizontal':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2.5" y="6" width="19" height="12" rx="2" />
          <path d="M9 6v12" />
          <path d="M15 6v12" />
          <path d="M5 10h14" />
          <path d="M5 14h14" />
        </svg>
      );
    case 'panel-left':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M9.5 4v16" />
        </svg>
      );
    case 'panel-right':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M14.5 4v16" />
        </svg>
      );
    case 'grip':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="9" cy="6.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="15" cy="6.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="9" cy="17.5" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="15" cy="17.5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
  }
});
Icon.displayName = 'Icon';

const TechniqueIcon = memo(({ id }: { id: TechniqueId }) => {
  switch (id) {
    case 'vibrato':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2.5 12c1.6-3.6 3.1-3.6 4.75 0s3.15 3.6 4.75 0 3.15-3.6 4.75 0 3.15 3.6 4.75 0" />
        </svg>
      );
    case 'bend':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 18.5h3c4.6 0 7.5-3 7.5-8.5V5.5" />
          <path d="M12 9l3.5-3.5L19 9" />
        </svg>
      );
    case 'slide':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="6" cy="17.5" r="2.2" fill="currentColor" stroke="none" />
          <circle cx="18" cy="6.5" r="2.2" fill="currentColor" stroke="none" />
          <path d="M8.4 15.3 15.6 8.7" />
        </svg>
      );
    case 'harmonic':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 4.5 19.5 12 12 19.5 4.5 12Z" />
        </svg>
      );
    case 'tap':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.5 9h7" />
          <path d="M12 9v6.8" />
        </svg>
      );
    case 'grace':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <ellipse cx="6.8" cy="16.2" rx="2.1" ry="1.6" transform="rotate(-20 6.8 16.2)" fill="currentColor" stroke="none" />
          <path d="M8.7 15.6V6.2c2.1.7 3.4 1.9 3.6 3.8" />
          <path d="M6.2 10.6 12.6 6.4" />
          <ellipse cx="17.2" cy="16.2" rx="2.9" ry="2.2" transform="rotate(-20 17.2 16.2)" fill="currentColor" stroke="none" />
          <path d="M8.4 19.2c1.8 1.4 4.8 1.4 6.6 0" />
        </svg>
      );
    case 'mute':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 14V6.5h2.8a2.1 2.1 0 0 1 0 4.2H4" />
          <circle cx="10.4" cy="13.6" r="0.9" fill="currentColor" stroke="none" />
          <path d="M12.8 14V6.5l3.1 4.2 3.1-4.2V14" />
          <path d="M4 18.2h16" strokeDasharray="2.5 2.5" />
        </svg>
      );
    case 'letRing':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="7" cy="12" r="2.4" fill="currentColor" stroke="none" />
          <path d="M11.6 9.1a4.1 4.1 0 0 1 0 5.8" />
          <path d="M14.9 6.8a7.4 7.4 0 0 1 0 10.4" />
          <path d="M18.2 4.6a10.6 10.6 0 0 1 0 14.8" />
        </svg>
      );
    case 'tie':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <ellipse cx="6.5" cy="10.2" rx="2.7" ry="2.1" transform="rotate(-18 6.5 10.2)" fill="currentColor" stroke="none" />
          <ellipse cx="17.5" cy="10.2" rx="2.7" ry="2.1" transform="rotate(-18 17.5 10.2)" fill="currentColor" stroke="none" />
          <path d="M6.8 14.3c2.2 3.7 8.2 3.7 10.4 0" />
        </svg>
      );
    case 'hammerPull':
      return (
        <svg className="technique-icon" viewBox="0 0 24 24" aria-hidden="true">
          <ellipse cx="6.5" cy="17.2" rx="2.6" ry="2" transform="rotate(-18 6.5 17.2)" fill="currentColor" stroke="none" />
          <ellipse cx="17.5" cy="14" rx="2.6" ry="2" transform="rotate(-18 17.5 14)" fill="currentColor" stroke="none" />
          <path d="M6.2 13.2C8 7.5 14.2 6 17.6 10" />
        </svg>
      );
  }
});
TechniqueIcon.displayName = 'TechniqueIcon';

const DurationIcon = memo(({ duration }: { duration: alphaTab.model.Duration }) => {
  if (duration === alphaTab.model.Duration.Whole) {
    return (
      <svg className="duration-icon" viewBox="0 0 24 24" aria-hidden="true">
        <ellipse cx="12" cy="13.5" rx="5.2" ry="3.6" transform="rotate(-14 12 13.5)" />
      </svg>
    );
  }

  if (duration === alphaTab.model.Duration.Half) {
    return (
      <svg className="duration-icon" viewBox="0 0 24 24" aria-hidden="true">
        <ellipse cx="9.6" cy="17.4" rx="4" ry="2.8" transform="rotate(-18 9.6 17.4)" />
        <path d="M13.2 16.5V4.5" />
      </svg>
    );
  }

  const flagCount = duration === alphaTab.model.Duration.Eighth
    ? 1
    : duration === alphaTab.model.Duration.Sixteenth
      ? 2
      : duration === alphaTab.model.Duration.ThirtySecond
        ? 3
        : duration === alphaTab.model.Duration.SixtyFourth
          ? 4
          : 0;

  return (
    <svg className="duration-icon" viewBox="0 0 24 24" aria-hidden="true">
      <ellipse cx="9.2" cy="17.5" rx="4" ry="2.8" transform="rotate(-18 9.2 17.5)" fill="currentColor" stroke="none" />
      <path d="M12.8 16.7V4.2" />
      {flagCount >= 1 && <path d="M12.8 4.4c2.7 1 4.4 2.6 4.4 4.4" />}
      {flagCount >= 2 && <path d="M12.8 7.6c2.7 1 4.4 2.5 4.4 4.2" />}
      {flagCount >= 3 && <path d="M12.8 10.6c2.6.9 4.2 2.3 4.2 3.9" />}
      {flagCount >= 4 && <path d="M12.8 13.4c2.4.8 3.9 2 3.9 3.4" />}
    </svg>
  );
});
DurationIcon.displayName = 'DurationIcon';

const cleanLyricLine = (line: string) => line
  .replace(/\s+/g, ' ')
  .replace(/\s+([,.;:!?])/g, '$1')
  .trim();

const extractLyricsFromScore = (loadedScore: alphaTab.model.Score): TrackLyrics[] => {
  return loadedScore.tracks
    .map(track => {
      const lines: string[][] = [];

      track.staves.forEach(staff => {
        staff.bars.forEach(bar => {
          bar.voices.forEach(voice => {
            voice.beats.forEach(beat => {
              beat.lyrics?.forEach((chunk, index) => {
                const text = chunk.trim();
                if (!text) return;
                if (!lines[index]) lines[index] = [];
                lines[index].push(text);
              });
            });
          });
        });
      });

      return {
        trackIndex: track.index,
        trackName: track.name,
        lines: lines
          .map(line => cleanLyricLine(line.join(' ')))
          .filter(Boolean)
      };
    })
    .filter(track => track.lines.length > 0);
};

const extractChordsFromScore = (
  loadedScore: alphaTab.model.Score | null,
  barStartTicks: number[]
): SongChord[] => {
  if (!loadedScore) return [];

  const chords: SongChord[] = [];
  const seen = new Set<string>();

  loadedScore.tracks.forEach(track => {
    track.staves.forEach(staff => {
      staff.bars.forEach(bar => {
        bar.voices.forEach(voice => {
          voice.beats.forEach((beat: alphaTab.model.Beat) => {
            const chord = beat.chord || (beat.chordId ? staff.getChord(beat.chordId) : null);
            const chordName = chord?.name?.trim() || beat.chordId?.trim();
            if (!chordName) return;

            const tick = Math.max(0, getBeatPlaybackTick(beat, barStartTicks));
            const key = `${track.index}-${bar.index}-${tick}-${chordName}`;
            if (seen.has(key)) return;
            seen.add(key);

            chords.push({
              id: key,
              name: chordName,
              barNumber: bar.index + 1,
              trackName: track.name,
              tick,
              chordObj: chord
            });
          });
        });
      });
    });
  });

  return chords.sort((a, b) => a.tick - b.tick || a.trackName.localeCompare(b.trackName) || a.name.localeCompare(b.name));
};

const findHammerPullOriginForNote = (note: alphaTab.model.Note) => {
  let previousBeat = note.beat.previousBeat;

  while (
    previousBeat &&
    previousBeat.voice.bar.index >= note.beat.voice.bar.index - HAMMER_PULL_LOOKUP_BAR_OFFSET
  ) {
    for (const candidate of previousBeat.notes) {
      if (!candidate.isHammerPullOrigin) continue;

      const destination = candidate.hammerPullDestination || alphaTab.model.Note.findHammerPullDestination(candidate);
      if (destination === note) {
        return candidate;
      }
    }

    previousBeat = previousBeat.previousBeat;
  }

  return null;
};

const hasHammerPull = (note: alphaTab.model.Note) => {
  return (
    note.isHammerPullOrigin ||
    note.isHammerPullDestination ||
    !!note.hammerPullOrigin ||
    !!note.hammerPullDestination ||
    !!findHammerPullOriginForNote(note)
  );
};

const createSelectedNoteSnapshot = (note: alphaTab.model.Note | null): SelectedNoteSnapshot | null => {
  if (!note) return null;

  const staff = note.beat.voice.bar.staff;
  const isPerc = Boolean(staff.isPercussion || staff.track.isPercussion);
  return {
    fret: Number.isFinite(note.fret) ? note.fret : 0,
    isDead: note.isDead,
    string: note.string,
    stringCount: staff.tuning.length,
    isStringed: staff.isStringed && !isPerc,
    vibrato: note.vibrato !== alphaTab.model.VibratoType.None,
    bend: note.bendType !== alphaTab.model.BendType.None || note.hasBend,
    slide:
      note.slideOutType !== alphaTab.model.SlideOutType.None ||
      note.slideInType !== alphaTab.model.SlideInType.None ||
      !!note.slideTarget,
    harmonic: note.harmonicType !== alphaTab.model.HarmonicType.None,
    tap: note.isLeftHandTapped,
    grace: note.beat.graceType !== alphaTab.model.GraceType.None,
    mute: note.isPalmMute,
    tie: note.isTieOrigin || note.isTieDestination || !!note.tieOrigin || !!note.tieDestination,
    letRing: note.isLetRing,
    hammerPull: hasHammerPull(note)
  };
};

const createNoteDetailSnapshot = (note: alphaTab.model.Note | null): NoteDetailSnapshot | null => {
  if (!note) return null;
  const staff = note.beat.voice.bar.staff;
  const isPerc = Boolean(staff.isPercussion || staff.track.isPercussion);
  return {
    isStringed: staff.isStringed && !isPerc,
    isPercussion: isPerc,
    vibrato: note.vibrato,
    bendType: note.bendType,
    bendPoints: note.bendPoints ? note.bendPoints.map(p => ({ offset: p.offset, value: p.value })) : [],
    harmonicType: note.harmonicType,
    harmonicValue: note.harmonicValue,
    slideInType: note.slideInType,
    slideOutType: note.slideOutType,
    isGhost: note.isGhost,
    isStaccato: note.isStaccato,
    accentuated: note.accentuated
  };
};

const createSelectedBeatSnapshot = (beat: alphaTab.model.Beat | null): SelectedBeatSnapshot | null => {
  if (!beat) return null;

  const staff = beat.voice.bar.staff;
  const isPerc = Boolean(staff.isPercussion || staff.track.isPercussion);
  return {
    duration: beat.duration,
    dots: beat.dots,
    isTriplet: beat.tupletNumerator === 3 && beat.tupletDenominator === 2,
    isRest: beat.isRest,
    noteCount: beat.notes.length,
    beatCountInVoice: beat.voice.beats.length,
    barNumber: beat.voice.bar.index + 1,
    isStringed: staff.isStringed && !isPerc,
    isPercussion: isPerc
  };
};

const createBeatExpressionSnapshot = (beat: alphaTab.model.Beat | null): BeatExpressionSnapshot | null => {
  if (!beat) return null;
  const staff = beat.voice.bar.staff;
  const isPerc = Boolean(staff.isPercussion || staff.track.isPercussion);
  return {
    isStringed: staff.isStringed && !isPerc,
    isPercussion: isPerc,
    isRest: beat.isRest,
    dynamics: beat.dynamics,
    crescendo: beat.crescendo,
    brushType: beat.brushType,
    pickStroke: beat.pickStroke,
    tremoloMarks: beat.tremoloPicking?.marks ?? 0,
    tremoloStyle: beat.tremoloPicking?.style ?? alphaTab.model.TremoloPickingStyle.Default,
    whammyBarType: beat.whammyBarType,
    whammyBarPoints: beat.whammyBarPoints
      ? beat.whammyBarPoints.map(p => ({ offset: p.offset, value: p.value }))
      : []
  };
};

const clearNoteSlide = (note: alphaTab.model.Note) => {
  if (note.slideTarget) {
    note.slideTarget.slideOrigin = null;
  }
  note.slideTarget = null;
  note.slideOutType = alphaTab.model.SlideOutType.None;
  note.slideInType = alphaTab.model.SlideInType.None;
};

const clearNoteTie = (note: alphaTab.model.Note) => {
  if (note.tieDestination) {
    note.tieDestination.tieOrigin = null;
    note.tieDestination.isTieDestination = false;
  }
  if (note.tieOrigin) {
    note.tieOrigin.tieDestination = null;
  }
  note.tieOrigin = null;
  note.tieDestination = null;
  note.isTieDestination = false;
};

const clearNoteLetRing = (note: alphaTab.model.Note) => {
  if (note.letRingDestination) {
    note.letRingDestination.isLetRing = false;
  }
  note.isLetRing = false;
  note.letRingDestination = null;
};

const clearNoteHammerPull = (note: alphaTab.model.Note) => {
  const inferredOrigin = findHammerPullOriginForNote(note);
  if (inferredOrigin && inferredOrigin !== note) {
    inferredOrigin.isHammerPullOrigin = false;
    inferredOrigin.hammerPullDestination = null;
  }
  if (note.hammerPullDestination) {
    note.hammerPullDestination.hammerPullOrigin = null;
  }
  if (note.hammerPullOrigin) {
    note.hammerPullOrigin.isHammerPullOrigin = false;
    note.hammerPullOrigin.hammerPullDestination = null;
  }
  note.isHammerPullOrigin = false;
  note.hammerPullOrigin = null;
  note.hammerPullDestination = null;
};

const clearNoteLinks = (note: alphaTab.model.Note) => {
  clearNoteSlide(note);
  clearNoteTie(note);
  clearNoteLetRing(note);
  clearNoteHammerPull(note);
  if (note.slideOrigin) {
    note.slideOrigin.slideTarget = null;
    note.slideOrigin = null;
  }
};

const syncVoiceBeatMetadata = (voice: alphaTab.model.Voice) => {
  voice.beats.forEach((voiceBeat, index) => {
    voiceBeat.index = index;
    voiceBeat.tupletGroup = null;
  });
};

const findAdjacentBeatInStaff = (beat: alphaTab.model.Beat, direction: -1 | 1): alphaTab.model.Beat | null => {
  const direct = direction > 0 ? beat.nextBeat : beat.previousBeat;
  if (direct) return direct;

  const currentBar = beat.voice.bar;
  const staff = currentBar.staff;
  const voiceIndex = beat.voice.index;
  let barIndex = currentBar.index + direction;

  while (barIndex >= 0 && barIndex < staff.bars.length) {
    const candidateBar = staff.bars[barIndex];
    const candidateVoice = candidateBar.voices[voiceIndex] ?? candidateBar.voices[0];
    if (candidateVoice && candidateVoice.beats.length > 0) {
      return direction > 0
        ? candidateVoice.beats[0]
        : candidateVoice.beats[candidateVoice.beats.length - 1];
    }
    barIndex += direction;
  }

  return null;
};

const getRhythmModeForSettings = (
  showStandardNotation: boolean,
  showTablature: boolean,
  showTabNoteDurations: boolean
) => {
  if (showTablature && !showStandardNotation) {
    return showTabNoteDurations ? alphaTab.TabRhythmMode.ShowWithBeams : alphaTab.TabRhythmMode.Hidden;
  }
  return alphaTab.TabRhythmMode.Automatic;
};

const isTypingTarget = (target: EventTarget | null) => {
  const element = target as HTMLElement | null;
  return Boolean(
    element &&
    (
      element.tagName === 'INPUT' ||
      element.tagName === 'TEXTAREA' ||
      element.tagName === 'SELECT' ||
      element.isContentEditable
    )
  );
};

const formatTime = (milliseconds: number) => {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

const formatPan = (pan: number) => {
  if (pan === 0) return 'C';
  return pan < 0 ? `L${Math.abs(pan)}` : `R${pan}`;
};

const formatSongPreview = (song: PlaylistSong | null) => {
  if (!song) return 'No song';
  return song.artist && song.artist !== 'Unknown Artist'
    ? `${song.title} - ${song.artist}`
    : song.title;
};

function App() {
  const [initialPrefs] = useState(loadUserPreferences);
  const appContainerRef = useRef<HTMLDivElement>(null);
  const appMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const songDropdownRef = useRef<HTMLDivElement>(null);
  const tuningDropdownRef = useRef<HTMLDivElement>(null);
  const sideTrackListRef = useRef<HTMLDivElement>(null);
  const sideTrackDragGhostRef = useRef<HTMLDivElement>(null);
  const sideTrackDragPosRef = useRef({ x: 0, y: 0 });
  const setSideTrackDragGhostNode = useCallback((node: HTMLDivElement | null) => {
    sideTrackDragGhostRef.current = node;
    if (node) {
      const { x, y } = sideTrackDragPosRef.current;
      node.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }, []);
  const playlistListRef = useRef<HTMLDivElement>(null);
  const playlistDragGhostRef = useRef<HTMLDivElement>(null);
  const playlistDragPosRef = useRef({ x: 0, y: 0 });
  const suppressPlaylistClickRef = useRef(false);
  const setPlaylistDragGhostNode = useCallback((node: HTMLDivElement | null) => {
    playlistDragGhostRef.current = node;
    if (node) {
      const { x, y } = playlistDragPosRef.current;
      node.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }, []);
  const suppressTrackClickRef = useRef(false);
  const toolbarFileInputRef = useRef<HTMLInputElement>(null);
  const deleteTrackDialogRef = useRef<HTMLDialogElement>(null);
  const addTrackDialogRef = useRef<HTMLDialogElement>(null);
  const studioWarningDialogRef = useRef<HTMLDialogElement>(null);
  const [tooltipPortal, setTooltipPortal] = useState<HTMLDivElement | null>(null);
  const practicePopoverId = useId();
  const savePopoverId = useId();
  const tuningSelectId = useId();
  const editorRef = useRef<AlphaTabEditorRef>(null);
  const timelineRef = useRef<TimelineViewRef>(null);
  const fretboardRef = useRef<FretboardViewRef>(null);
  const keyboardRef = useRef<KeyboardViewRef>(null);
  const drumKitRef = useRef<DrumKitViewRef>(null);
  const playlistIdRef = useRef(0);
  const currentTickRef = useRef(0);
  const panReloadTimerRef = useRef<number | null>(null);
  const metadataNoticeTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const exportNoticeTimerRef = useRef<number | null>(null);
  const fileDropDepthRef = useRef(0);
  const savedUndoDepthRef = useRef<number | null>(0);
  const fileHandleMapRef = useRef<Map<string, FileSystemFileHandleLike>>(new Map());
  const lastRenderedRef = useRef<{ score: alphaTab.model.Score; trackKey: string } | null>(null);
  const pendingPlaylistLoadRef = useRef<{
    id: string;
    source: unknown;
    fallbackTitle?: string;
    fileName?: string;
    markDirty?: boolean;
    bundleStems?: StoredTrackStem[];
  } | null>(null);
  const studioEngineRef = useRef<StudioAudioEngine | null>(null);
  const advanceSpeedTrainerOnLoopWrapRef = useRef<() => void>(() => {});
  const undoStackRef = useRef<ScoreHistoryEntry[]>([]);
  const redoStackRef = useRef<ScoreHistoryEntry[]>([]);
  const pendingHistoryRestoreRef = useRef<ScoreHistoryEntry | null>(null);
  const cachedBaselineRef = useRef<{
    score: alphaTab.model.Score;
    serializedScore: SerializedScoreSnapshot;
  } | null>(null);
  const baselineIdleTimerRef = useRef<{ id: number; kind: 'idle' | 'timeout' } | null>(null);
  const autosaveTimerRef = useRef<{ id: number; kind: 'idle' | 'timeout' } | null>(null);
  const hasPendingAutosaveRef = useRef(false);
  const isSessionReadyRef = useRef(false);
  const isHydratingActiveSongRef = useRef(false);
  const songViewStateMapRef = useRef<Map<string, PersistedSongViewState>>(new Map());
  const clipboardRef = useRef<ScoreClipboardData | null>(null);
  const currentTimeSpanRef = useRef<HTMLSpanElement>(null);
  const endTimeSpanRef = useRef<HTMLSpanElement>(null);
  const mobileCurrentTimeSpanRef = useRef<HTMLSpanElement>(null);
  const mobileEndTimeSpanRef = useRef<HTMLSpanElement>(null);
  const displayedTimesRef = useRef({ currentSec: -1, endSec: -1 });

  const [score, setScore] = useState<alphaTab.model.Score | null>(null);
  const [appView, setAppView] = useState<'main' | 'preferences'>('main');
  const [isAppMenuOpen, setIsAppMenuOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isSongDropdownOpen, setIsSongDropdownOpen] = useState(false);
  const [isTuningDropdownOpen, setIsTuningDropdownOpen] = useState(false);
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'left' | 'right'>('none');
  const [drawerTransitionsEnabled, setDrawerTransitionsEnabled] = useState(false);
  const [isLeftPanelCollapsed, setIsLeftPanelCollapsed] = useState(initialPrefs.isLeftPanelCollapsed);
  const [isRightPanelCollapsed, setIsRightPanelCollapsed] = useState(initialPrefs.isRightPanelCollapsed);
  const [hasPanelLayoutPreference, setHasPanelLayoutPreference] = useState(initialPrefs.hasPanelLayoutPreference);
  const hasPanelLayoutPreferenceRef = useRef(initialPrefs.hasPanelLayoutPreference);
  const [isLeftDrawerViewport, setIsLeftDrawerViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 1024 : false
  );
  const [isRightDrawerViewport, setIsRightDrawerViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth <= 1180 : false
  );
  const [isTimelineCollapsed, setIsTimelineCollapsed] = useState<boolean>(initialPrefs.isTimelineCollapsed);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>(initialPrefs.themeMode);
  const [scoreSurfaceMode, setScoreSurfaceMode] = useState<ScoreSurfaceMode>(initialPrefs.scoreSurfaceMode);
  const scoreSurfaceModeRef = useRef<ScoreSurfaceMode>(initialPrefs.scoreSurfaceMode);
  const [scoreLayoutMode, setScoreLayoutMode] = useState<ScoreLayoutMode>(initialPrefs.scoreLayoutMode);
  const [leftPanelTab, setLeftPanelTab] = useState<PersistedLeftPanelTab>(initialPrefs.leftPanelTab);
  const [rightPanelTab, setRightPanelTab] = useState<PersistedRightPanelTab>(initialPrefs.rightPanelTab);

  const [activeTracks, setActiveTracks] = useState<number[]>([]);
  const [focusedTrackIndex, setFocusedTrackIndex] = useState<number | null>(null);
  const [customTuningContext, setCustomTuningContext] = useState<{
    score: alphaTab.model.Score;
    trackIndex: number;
    stringCount: number;
  } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [zoom, setZoom] = useState(initialPrefs.zoom);
  const selectedNoteRef = useRef<alphaTab.model.Note | null>(null);
  const selectedBeatRef = useRef<alphaTab.model.Beat | null>(null);
  const styledSelectedNoteRef = useRef<{
    note: alphaTab.model.Note;
    previousStyle: alphaTab.model.NoteStyle | undefined;
  } | null>(null);
  const styledSelectedBeatRef = useRef<{
    beat: alphaTab.model.Beat;
    previousStyle: alphaTab.model.BeatStyle | undefined;
  } | null>(null);
  const [selectedNote, setSelectedNoteSnapshot] = useState<SelectedNoteSnapshot | null>(null);
  const [selectedNoteDetail, setSelectedNoteDetail] = useState<NoteDetailSnapshot | null>(null);
  const [selectedBeat, setSelectedBeatSnapshot] = useState<SelectedBeatSnapshot | null>(null);
  const [selectedBeatModel, setSelectedBeatModel] = useState<alphaTab.model.Beat | null>(null);
  const selectedTabCellRef = useRef<TabCellSelection | null>(null);
  const [selectedTabCell, setSelectedTabCellState] = useState<TabCellSelection | null>(null);
  const pendingFretInputRef = useRef<{
    digit: number;
    beat: alphaTab.model.Beat;
    string: number;
    timerId: number;
  } | null>(null);
  const [isMultiDigitPending, setIsMultiDigitPending] = useState(false);
  const [playbackTempo, setPlaybackTempo] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isMetronomeEnabled, setIsMetronomeEnabled] = useState(false);
  const [isCountInEnabled, setIsCountInEnabled] = useState(false);
  const [timelineMode, setTimelineMode] = useState<TimelineMode>(initialPrefs.timelineMode);
  const [snapToBarStart, setSnapToBarStart] = useState(initialPrefs.snapToBarStart);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>(initialPrefs.selectionMode);
  const [trackSettings, setTrackSettings] = useState<Record<number, TrackSettings>>({});
  const [showStandardNotation, setShowStandardNotation] = useState(initialPrefs.showStandardNotation);
  const [showTablature, setShowTablature] = useState(initialPrefs.showTablature);
  const [showTabNoteDurations, setShowTabNoteDurations] = useState(initialPrefs.showTabNoteDurations);
  const [defaultTrackType, setDefaultTrackType] = useState<DefaultTrackType>(initialPrefs.defaultTrackType);
  const [playlist, setPlaylist] = useState<PlaylistSong[]>([]);
  const [albumArtByKey, setAlbumArtByKey] = useState<Record<string, AlbumArtResult | null>>({});
  const [failedArtUrls, setFailedArtUrls] = useState<Record<string, true>>({});
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(null);
  const [playlistDrag, setPlaylistDrag] = useState<{
    songId: string;
    insertIndex: number;
    width: number;
  } | null>(null);
  const [trackOrder, setTrackOrder] = useState<number[]>([]);
  const [draggedTrackIndex, setDraggedTrackIndex] = useState<number | null>(null);
  const [trackDropIndex, setTrackDropIndex] = useState<number | null>(null);
  const [sideTrackDrag, setSideTrackDrag] = useState<{
    trackIndex: number;
    insertIndex: number;
    width: number;
  } | null>(null);
  const [trackNameRevision, setTrackNameRevision] = useState(0);
  const [scoreEditRevision, setScoreEditRevision] = useState(0);
  const [trackPendingDelete, setTrackPendingDelete] = useState<{ index: number; name: string } | null>(null);
  const [isAddTrackDialogOpen, setIsAddTrackDialogOpen] = useState(false);
  const [newTrackInstrumentId, setNewTrackInstrumentId] = useState<string>(DEFAULT_TRACK_INSTRUMENT_ID);
  const [newTrackName, setNewTrackName] = useState('');
  const [isNewTrackNameCustomized, setIsNewTrackNameCustomized] = useState(false);
  const [collapsedSidebarSections, setCollapsedSidebarSections] = useState<Partial<Record<SidebarSectionId, boolean>>>(
    () => ({ ...initialPrefs.collapsedSidebarSections })
  );
  const [selectedBeatExpression, setSelectedBeatExpression] = useState<BeatExpressionSnapshot | null>(null);
  const [isNewSongDialogOpen, setIsNewSongDialogOpen] = useState(false);
  const [isTunerDialogOpen, setIsTunerDialogOpen] = useState(false);
  const [pendingStudioWarningAction, setPendingStudioWarningAction] = useState<
    'activate-studio' | 'render-all' | null
  >(null);
  const [studioWarningDontShowAgain, setStudioWarningDontShowAgain] = useState(false);
  const [isStudioWarningDismissed, setIsStudioWarningDismissed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('tabengine:studio-warning-dismissed') === '1';
    } catch {
      return false;
    }
  });
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [lastAutosavedAt, setLastAutosavedAt] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [isFileDragActive, setIsFileDragActive] = useState(false);
  const [toastBanner, setToastBanner] = useState<{ kind: 'info' | 'error'; message: string } | null>(null);
  const [historyMeta, setHistoryMeta] = useState<{ undoLabel: string | null; redoLabel: string | null }>({
    undoLabel: null,
    redoLabel: null
  });
  const [clipboard, setClipboard] = useState<ScoreClipboardData | null>(null);
  const [isLoopEnabled, setIsLoopEnabled] = useState(false);
  const [loopBarRange, setLoopBarRange] = useState<{ startBar: number; endBar: number } | null>(null);
  const [masterVolumePercent, setMasterVolumePercent] = useState(initialPrefs.masterVolumePercent);
  const [globalTransposeSemitones, setGlobalTransposeSemitones] = useState(0);
  const [showFretboard, setShowFretboard] = useState(initialPrefs.showFretboard);
  const [currentBarIndex, setCurrentBarIndex] = useState(0);
  const [speedTrainer, setSpeedTrainer] = useState<SpeedTrainerState>({
    enabled: false,
    startPercent: 70,
    targetPercent: 100,
    stepPercent: 5,
    loopsPerStep: 2,
    currentPercent: 70,
    completedLoopsInStep: 0
  });
  const [studioSnapshot, setStudioSnapshot] = useState<StudioEngineSnapshot>({
    playbackMode: 'classic',
    activeBackendName: 'Tab Engine Web Studio (NAM WASM)',
    hasNativeVstHost: false,
    totalTrackCount: 0,
    renderedTrackCount: 0,
    staleTrackCount: 0,
    allTracksRendered: false,
    hasAnyRenderedStem: false,
    isRenderingAny: false,
    activeRenderTrackIndex: null,
    queuedCount: 0,
    estimatedBundleBytes: 0,
    trackStates: {}
  });

  // Draft values for numeric inputs so typing multi-digit numbers doesn't clamp on the first digit
  const [tempoDraft, setTempoDraft] = useState<string | null>(null);
  const [zoomDraft, setZoomDraft] = useState<string | null>(null);
  const [fretDraft, setFretDraft] = useState<string | null>(null);
  const [savedMetadata, setSavedMetadata] = useState<ScoreMetadata>(EMPTY_SCORE_METADATA);
  const [metadataDraft, setMetadataDraft] = useState<ScoreMetadata>(EMPTY_SCORE_METADATA);
  const [metadataSaveNotice, setMetadataSaveNotice] = useState('');

  const updateTimeReadoutDom = useCallback((currentTimeMs: number, endTimeMs: number) => {
    const nextCurrentSec = Math.max(0, Math.floor(currentTimeMs / 1000));
    const nextEndSec = Math.max(0, Math.floor(endTimeMs / 1000));
    if (displayedTimesRef.current.currentSec !== nextCurrentSec) {
      displayedTimesRef.current.currentSec = nextCurrentSec;
      const formatted = formatTime(nextCurrentSec * 1000);
      if (currentTimeSpanRef.current) {
        currentTimeSpanRef.current.textContent = formatted;
      }
      if (mobileCurrentTimeSpanRef.current) {
        mobileCurrentTimeSpanRef.current.textContent = formatted;
      }
    }
    if (displayedTimesRef.current.endSec !== nextEndSec) {
      displayedTimesRef.current.endSec = nextEndSec;
      const formatted = formatTime(nextEndSec * 1000);
      if (endTimeSpanRef.current) {
        endTimeSpanRef.current.textContent = formatted;
      }
      if (mobileEndTimeSpanRef.current) {
        mobileEndTimeSpanRef.current.textContent = formatted;
      }
    }
  }, []);

  const barTiming = useMemo(() => {
    void scoreEditRevision;
    return computeBarTiming(score);
  }, [score, scoreEditRevision]);

  const orderedTracks = useMemo(() => {
    void trackNameRevision;
    return getTracksInOrder(score, trackOrder);
  }, [score, trackOrder, trackNameRevision]);

  const activeTrackSet = useMemo(() => new Set(activeTracks), [activeTracks]);

  const selectedTrack = (
    focusedTrackIndex !== null && activeTrackSet.has(focusedTrackIndex)
      ? orderedTracks.find(track => track.index === focusedTrackIndex)
      : null
  ) ?? orderedTracks.find(track => activeTrackSet.has(track.index)) ?? orderedTracks[0] ?? null;

  const effectiveVisualizerMode: VisualizerMode = getVisualizerModeForTrack(selectedTrack);

  const trackLyrics = useMemo(() => {
    if (leftPanelTab !== 'lyrics' || !score) return [];
    void trackNameRevision;
    void scoreEditRevision;
    return extractLyricsFromScore(score);
  }, [leftPanelTab, score, trackNameRevision, scoreEditRevision]);

  const songChords = useMemo(() => {
    if (leftPanelTab !== 'chords' || !score) return [];
    void trackNameRevision;
    void scoreEditRevision;
    return extractChordsFromScore(score, barTiming.barStartTicks);
  }, [leftPanelTab, score, barTiming.barStartTicks, trackNameRevision, scoreEditRevision]);

  const chordCounts = useMemo(() => {
    const grouped = new Map<string, { count: number; shape: ChordDiagramShape | null }>();
    songChords.forEach(chord => {
      const existing = grouped.get(chord.name);
      if (existing) {
        existing.count += 1;
        if ((!existing.shape || existing.shape.isFallbackVoicing) && chord.chordObj) {
          const better = resolveChordDiagramShape(chord.name, chord.chordObj);
          if (better && !better.isFallbackVoicing) {
            existing.shape = better;
          }
        }
      } else {
        grouped.set(chord.name, {
          count: 1,
          shape: resolveChordDiagramShape(chord.name, chord.chordObj)
        });
      }
    });
    return Array.from(grouped.entries())
      .map(([name, info]) => ({ name, count: info.count, shape: info.shape }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [songChords]);

  const effectiveLoopTicks = useMemo(() => {
    if (!score || !loopBarRange || barTiming.barStartTicks.length === 0) return null;
    const totalBars = score.masterBars.length;
    if (totalBars === 0) return null;
    const s = Math.max(0, Math.min(totalBars - 1, loopBarRange.startBar));
    const e = Math.max(s, Math.min(totalBars - 1, loopBarRange.endBar));
    const startTick = barTiming.barStartTicks[s] ?? 0;
    const rawEndTick = e + 1 < barTiming.barStartTicks.length
      ? barTiming.barStartTicks[e + 1]
      : barTiming.totalTicks;
    if (rawEndTick <= startTick) return null;
    // Match alphaTab's built-in selection range (end - 50 ticks) so the loop wraps cleanly
    // before the following bar's downbeat and doesn't highlight the next bar's first beat.
    const endTick = Math.max(startTick + 1, rawEndTick - 50);
    return { startTick, endTick };
  }, [score, loopBarRange, barTiming]);

  const stateRef = useRef({
    score,
    appView,
    barTiming,
    playbackSpeed,
    isPlaying,
    showStandardNotation,
    showTablature,
    showTabNoteDurations,
    defaultTrackType,
    playlistLength: playlist.length,
    selectionMode,
    activeTracks,
    focusedTrackIndex,
    trackSettings,
    orderedTracks,
    trackOrder,
    draggedTrackIndex,
    trackDropIndex,
    isLoopEnabled,
    loopBarRange,
    effectiveLoopTicks,
    speedTrainer,
    currentBarIndex
  });

  useLayoutEffect(() => {
    stateRef.current = {
      score,
      appView,
      barTiming,
      playbackSpeed,
      isPlaying,
      showStandardNotation,
      showTablature,
      showTabNoteDurations,
      defaultTrackType,
      playlistLength: playlist.length,
      selectionMode,
      activeTracks,
      focusedTrackIndex,
      trackSettings,
      orderedTracks,
      trackOrder,
      draggedTrackIndex,
      trackDropIndex,
      isLoopEnabled,
      loopBarRange,
      effectiveLoopTicks,
      speedTrainer,
      currentBarIndex
    };
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const leftMq = window.matchMedia('(max-width: 1024px)');
    const rightMq = window.matchMedia('(max-width: 1180px)');
    const syncViewportFlags = () => {
      setIsLeftDrawerViewport(leftMq.matches);
      setIsRightDrawerViewport(rightMq.matches);
    };
    syncViewportFlags();
    leftMq.addEventListener('change', syncViewportFlags);
    rightMq.addEventListener('change', syncViewportFlags);
    return () => {
      leftMq.removeEventListener('change', syncViewportFlags);
      rightMq.removeEventListener('change', syncViewportFlags);
    };
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === appContainerRef.current);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    return () => {
      if (panReloadTimerRef.current !== null) {
        window.clearTimeout(panReloadTimerRef.current);
      }
      if (metadataNoticeTimerRef.current !== null) {
        window.clearTimeout(metadataNoticeTimerRef.current);
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (exportNoticeTimerRef.current !== null) {
        window.clearTimeout(exportNoticeTimerRef.current);
      }
      if (pendingFretInputRef.current !== null) {
        window.clearTimeout(pendingFretInputRef.current.timerId);
        pendingFretInputRef.current = null;
      }
      if (baselineIdleTimerRef.current !== null) {
        if (baselineIdleTimerRef.current.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(baselineIdleTimerRef.current.id);
        } else {
          window.clearTimeout(baselineIdleTimerRef.current.id);
        }
        baselineIdleTimerRef.current = null;
      }
      if (autosaveTimerRef.current !== null) {
        if (autosaveTimerRef.current.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(autosaveTimerRef.current.id);
        } else {
          window.clearTimeout(autosaveTimerRef.current.id);
        }
        autosaveTimerRef.current = null;
      }
    };
  }, []);

  // Persist user preferences in localStorage
  useEffect(() => {
    saveUserPreferences({
      version: 1,
      themeMode,
      scoreSurfaceMode,
      scoreLayoutMode,
      showStandardNotation,
      showTablature,
      showTabNoteDurations,
      showFretboard,
      defaultTrackType,
      timelineMode,
      snapToBarStart,
      selectionMode,
      masterVolumePercent,
      zoom,
      isLeftPanelCollapsed,
      isRightPanelCollapsed,
      isTimelineCollapsed,
      hasPanelLayoutPreference,
      leftPanelTab,
      rightPanelTab,
      collapsedSidebarSections
    });
  }, [
    themeMode,
    scoreSurfaceMode,
    scoreLayoutMode,
    showStandardNotation,
    showTablature,
    showTabNoteDurations,
    showFretboard,
    defaultTrackType,
    timelineMode,
    snapToBarStart,
    selectionMode,
    masterVolumePercent,
    zoom,
    isLeftPanelCollapsed,
    isRightPanelCollapsed,
    isTimelineCollapsed,
    hasPanelLayoutPreference,
    leftPanelTab,
    rightPanelTab,
    collapsedSidebarSections
  ]);

  useEffect(() => {
    if (!isAppMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (appMenuRef.current && !appMenuRef.current.contains(event.target as Node)) {
        setIsAppMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsAppMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isAppMenuOpen]);

  useEffect(() => {
    if (!isMoreMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setIsMoreMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMoreMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isMoreMenuOpen]);

  useEffect(() => {
    if (!isSongDropdownOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (songDropdownRef.current && !songDropdownRef.current.contains(event.target as Node)) {
        setIsSongDropdownOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsSongDropdownOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isSongDropdownOpen]);

  useEffect(() => {
    if (!isTuningDropdownOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (tuningDropdownRef.current && !tuningDropdownRef.current.contains(event.target as Node)) {
        setIsTuningDropdownOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsTuningDropdownOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [isTuningDropdownOpen]);

  useEffect(() => {
    if (activeDrawer === 'none') return;

    const handleEscape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !deleteTrackDialogRef.current?.open &&
        !addTrackDialogRef.current?.open &&
        !studioWarningDialogRef.current?.open &&
        !isNewSongDialogOpen &&
        !isTunerDialogOpen
      ) {
        setActiveDrawer('none');
      }
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [activeDrawer, isNewSongDialogOpen, isTunerDialogOpen]);

  useEffect(() => {
    const getTier = (width: number) => {
      if (width > 1180) return 'desktop';
      if (width > 1024) return 'compact';
      if (width > 720) return 'tablet';
      return 'phone';
    };

    let lastTier = getTier(window.innerWidth);
    const syncDrawerToViewport = () => {
      const nextTier = getTier(window.innerWidth);
      if (nextTier !== lastTier) {
        lastTier = nextTier;
        setDrawerTransitionsEnabled(false);
        setActiveDrawer('none');
        setIsMoreMenuOpen(false);
      } else if (nextTier === 'desktop') {
        setDrawerTransitionsEnabled(false);
        setActiveDrawer('none');
      } else if (nextTier === 'compact') {
        setActiveDrawer(current => current === 'left' ? 'none' : current);
      }
    };

    window.addEventListener('resize', syncDrawerToViewport);
    return () => window.removeEventListener('resize', syncDrawerToViewport);
  }, []);

  useEffect(() => {
    const dialog = deleteTrackDialogRef.current;
    if (!dialog) return;

    if (trackPendingDelete) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [trackPendingDelete]);

  useEffect(() => {
    const dialog = addTrackDialogRef.current;
    if (!dialog) return;

    if (isAddTrackDialogOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isAddTrackDialogOpen]);

  useEffect(() => {
    const dialog = studioWarningDialogRef.current;
    if (!dialog) return;

    if (pendingStudioWarningAction !== null) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [pendingStudioWarningAction]);

  const clearPendingFretInput = useCallback(() => {
    if (pendingFretInputRef.current !== null) {
      window.clearTimeout(pendingFretInputRef.current.timerId);
      pendingFretInputRef.current = null;
    }
    setIsMultiDigitPending(false);
  }, []);

  const syncSelectedElementStyles = useCallback((
    nextNote: alphaTab.model.Note | null,
    nextBeat: alphaTab.model.Beat | null,
    options?: { render?: boolean }
  ): number | undefined => {
    const prevNote = styledSelectedNoteRef.current;
    const prevBeat = styledSelectedBeatRef.current;
    const targetRestBeat = !nextNote && nextBeat && nextBeat.isRest ? nextBeat : null;

    if (prevNote?.note === nextNote && prevBeat?.beat === targetRestBeat) {
      return undefined;
    }

    const api = editorRef.current?.api;
    const currentScore = api?.score ?? null;
    let firstChangedBar: number | undefined;

    const recordChangedBarForBeat = (beat: alphaTab.model.Beat) => {
      if (currentScore && beat.voice.bar.staff.track.score === currentScore) {
        const barIndex = beat.voice.bar.index;
        firstChangedBar = firstChangedBar === undefined ? barIndex : Math.min(firstChangedBar, barIndex);
      }
    };

    if (prevNote && prevNote.note !== nextNote) {
      prevNote.note.style = prevNote.previousStyle;
      recordChangedBarForBeat(prevNote.note.beat);
      styledSelectedNoteRef.current = null;
    }

    if (prevBeat && prevBeat.beat !== targetRestBeat) {
      prevBeat.beat.style = prevBeat.previousStyle;
      recordChangedBarForBeat(prevBeat.beat);
      styledSelectedBeatRef.current = null;
    }

    const selectedColor = getSelectedNoteColor(scoreSurfaceModeRef.current);

    if (nextNote && styledSelectedNoteRef.current?.note !== nextNote) {
      styledSelectedNoteRef.current = {
        note: nextNote,
        previousStyle: nextNote.style
      };
      nextNote.style = createSelectedNoteStyle(nextNote.style, selectedColor);
      recordChangedBarForBeat(nextNote.beat);
    }

    if (targetRestBeat && styledSelectedBeatRef.current?.beat !== targetRestBeat) {
      styledSelectedBeatRef.current = {
        beat: targetRestBeat,
        previousStyle: targetRestBeat.style
      };
      targetRestBeat.style = createSelectedBeatRestStyle(targetRestBeat.style, selectedColor);
      recordChangedBarForBeat(targetRestBeat);
    }

    if (options?.render !== false && firstChangedBar !== undefined && api) {
      api.render({ reuseViewport: true, firstChangedMasterBar: firstChangedBar });
    }

    return firstChangedBar;
  }, []);

  const applyScoreSurfaceMode = useCallback((nextMode: ScoreSurfaceMode) => {
    if (scoreSurfaceModeRef.current === nextMode) return;
    scoreSurfaceModeRef.current = nextMode;
    setScoreSurfaceMode(nextMode);

    const selectedColor = getSelectedNoteColor(nextMode);
    if (styledSelectedNoteRef.current) {
      styledSelectedNoteRef.current.note.style = createSelectedNoteStyle(
        styledSelectedNoteRef.current.previousStyle,
        selectedColor
      );
    }
    if (styledSelectedBeatRef.current) {
      styledSelectedBeatRef.current.beat.style = createSelectedBeatRestStyle(
        styledSelectedBeatRef.current.previousStyle,
        selectedColor
      );
    }

    editorRef.current?.setScoreTheme(nextMode, true);
  }, []);

  const applyScoreLayoutMode = useCallback((nextMode: ScoreLayoutMode) => {
    setScoreLayoutMode(prev => (prev === nextMode ? prev : nextMode));
  }, []);

  const setSelectedNote = useCallback((
    note: alphaTab.model.Note | null,
    options?: { render?: boolean; beat?: alphaTab.model.Beat | null }
  ) => {
    const nextBeat = options && 'beat' in options ? (options.beat ?? null) : (note?.beat ?? null);
    selectedNoteRef.current = note;
    selectedBeatRef.current = nextBeat;
    setFretDraft(null);
    setSelectedNoteSnapshot(createSelectedNoteSnapshot(note));
    setSelectedNoteDetail(createNoteDetailSnapshot(note));
    setSelectedBeatSnapshot(createSelectedBeatSnapshot(nextBeat));
    setSelectedBeatExpression(createBeatExpressionSnapshot(nextBeat));
    setSelectedBeatModel(nextBeat);
    if (nextBeat) {
      setCurrentBarIndex(nextBeat.voice.bar.index);
    }
    syncSelectedElementStyles(note, nextBeat, options);
  }, [syncSelectedElementStyles]);

  const setSelectedTabCell = useCallback((cell: TabCellSelection | null) => {
    selectedTabCellRef.current = cell;
    setSelectedTabCellState(cell);
  }, []);

  const selectTabCell = useCallback((
    beat: alphaTab.model.Beat | null,
    string: number | null,
    explicitNote?: alphaTab.model.Note | null,
    options?: { render?: boolean }
  ) => {
    clearPendingFretInput();

    if (!beat) {
      setSelectedTabCell(null);
      setSelectedNote(null, { ...options, beat: null });
      return;
    }

    const staff = beat.voice.bar.staff;
    const isEditableStringed = staff.isStringed && !staff.isPercussion && staff.tuning.length > 0;

    if (isEditableStringed && string !== null) {
      const clampedString = Math.max(1, Math.min(staff.tuning.length, string));
      setSelectedTabCell({ beat, string: clampedString });
      const matchingNote = explicitNote && explicitNote.beat === beat && explicitNote.string === clampedString
        ? explicitNote
        : beat.notes.find(n => n.string === clampedString) ?? null;
      setSelectedNote(matchingNote, { ...options, beat });
      return;
    }

    setSelectedTabCell(null);
    setSelectedNote(explicitNote ?? beat.notes[0] ?? null, { ...options, beat });
  }, [clearPendingFretInput, setSelectedNote, setSelectedTabCell]);

  const selectedTrackStaff = selectedTrack?.staves[0] ?? null;
  const hasStringTuning = Boolean(selectedTrackStaff?.isStringed && !selectedTrackStaff?.isPercussion);
  const currentTuningValues = useMemo(() => {
    void scoreEditRevision;
    void trackNameRevision;
    return hasStringTuning && selectedTrackStaff ? [...selectedTrackStaff.tuning] : [];
  }, [hasStringTuning, selectedTrackStaff, scoreEditRevision, trackNameRevision]);
  const currentCapo = hasStringTuning && selectedTrackStaff ? selectedTrackStaff.capo : 0;
  const tuningPresets = useMemo(
    () => (currentTuningValues.length > 0 ? getTuningPresetsForStringCount(currentTuningValues.length) : []),
    [currentTuningValues.length]
  );
  const currentTuningKey = currentTuningValues.join(',');
  const matchedTuningPreset = tuningPresets.find(preset => preset.key === currentTuningKey) ?? null;
  const isCustomTuningMode = Boolean(
    customTuningContext &&
    score &&
    selectedTrack &&
    customTuningContext.score === score &&
    customTuningContext.trackIndex === selectedTrack.index &&
    customTuningContext.stringCount === currentTuningValues.length
  );
  const isCustomTuningSelected = isCustomTuningMode || !matchedTuningPreset;
  const selectedTuningPresetValue = isCustomTuningSelected ? '__custom__' : matchedTuningPreset.key;
  const tuningName = hasStringTuning && selectedTrackStaff
    ? (isCustomTuningMode
        ? 'Custom Tuning'
        : matchedTuningPreset?.name || selectedTrackStaff.tuningName || 'Custom Tuning')
    : selectedTrack ? 'Not applicable' : '-';
  const tuningNotes = hasStringTuning && currentTuningValues.length > 0
    ? `${formatTuningNotesLowToHigh(currentTuningValues, false)}${currentCapo > 0 ? ` · Capo ${currentCapo}` : ''}`
    : selectedTrack ? 'This track does not use string tuning.' : '-';
  const canShiftTuningDown = currentTuningValues.length > 0 && currentTuningValues.every(midi => midi > MIN_TUNING_MIDI);
  const canShiftTuningUp = currentTuningValues.length > 0 && currentTuningValues.every(midi => midi < MAX_TUNING_MIDI);
  const selectedTrackInstrumentPreset = getTrackInstrumentPreset(selectedTrack);
  const selectedTrackInstrumentValue = selectedTrackInstrumentPreset?.id ?? (selectedTrack ? '__current__' : '');
  const newTrackPreset = getTrackInstrumentPresetById(newTrackInstrumentId)
    ?? getTrackInstrumentPresetById(DEFAULT_TRACK_INSTRUMENT_ID)!;
  const songTitle = (score ? savedMetadata.title : '') || 'Untitled Song';
  const songArtist = (score ? savedMetadata.artist : '') || 'Unknown Artist';
  const markArtUrlFailed = useCallback((url: string) => {
    setFailedArtUrls(prev => (prev[url] ? prev : { ...prev, [url]: true }));
  }, []);
  const resolveAlbumArt = useCallback((query: { title?: string; artist?: string; album?: string }): AlbumArtResult | null => {
    const key = getAlbumArtCacheKey(query);
    if (!key) return null;
    const art = Object.prototype.hasOwnProperty.call(albumArtByKey, key)
      ? albumArtByKey[key]
      : getCachedAlbumArt(query) ?? null;
    if (!art || failedArtUrls[art.thumbUrl]) return null;
    return art;
  }, [albumArtByKey, failedArtUrls]);
  const activePlaylistSong = useMemo(
    () => (activePlaylistId ? playlist.find(song => song.id === activePlaylistId) ?? null : null),
    [activePlaylistId, playlist]
  );
  const activeAlbumArt = useMemo(() => {
    if (!score) return null;
    const fromMetadata = resolveAlbumArt(savedMetadata);
    if (fromMetadata) return fromMetadata;
    if (activePlaylistSong) {
      return resolveAlbumArt({
        title: activePlaylistSong.title,
        artist: activePlaylistSong.artist,
        album: activePlaylistSong.album
      });
    }
    return null;
  }, [score, savedMetadata, activePlaylistSong, resolveAlbumArt]);
  const activeBackdropArtUrl = activeAlbumArt && !failedArtUrls[activeAlbumArt.backdropUrl]
    ? activeAlbumArt.backdropUrl
    : null;
  const activeNowPlayingArtUrl = activeAlbumArt
    ? (activeBackdropArtUrl || activeAlbumArt.thumbUrl)
    : null;

  useEffect(() => {
    let isCancelled = false;
    const queriesToFetch = new Map<string, { title?: string; artist?: string; album?: string }>();

    const enqueue = (query: { title?: string; artist?: string; album?: string }) => {
      const key = getAlbumArtCacheKey(query);
      if (!key || queriesToFetch.has(key)) return;
      if (Object.prototype.hasOwnProperty.call(albumArtByKey, key)) return;
      if (getCachedAlbumArt(query) !== undefined) return;
      queriesToFetch.set(key, query);
    };

    if (score) {
      enqueue(savedMetadata);
    }
    playlist.forEach(song => {
      enqueue({ title: song.title, artist: song.artist, album: song.album });
    });

    queriesToFetch.forEach((query, key) => {
      void fetchAlbumArt(query).then(result => {
        if (isCancelled) return;
        setAlbumArtByKey(prev => (prev[key] === result ? prev : { ...prev, [key]: result }));
      });
    });

    return () => {
      isCancelled = true;
    };
  }, [score, savedMetadata, playlist, albumArtByKey]);
  const hasMetadataChanges = Boolean(score) && METADATA_FIELDS.some(
    field => metadataDraft[field.key] !== savedMetadata[field.key]
  );
  const tempo = playbackTempo || score?.tempo || 100;
  const lyricSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(`${songTitle} ${songArtist} lyrics`)}`;
  const showTabDurationToggle = showTablature && !showStandardNotation;
  const activePlaylistIndex = playlist.findIndex(song => song.id === activePlaylistId);
  const previousPlaylistSong = activePlaylistIndex > 0 ? playlist[activePlaylistIndex - 1] : null;
  const nextPlaylistSong = activePlaylistIndex >= 0 && activePlaylistIndex < playlist.length - 1
    ? playlist[activePlaylistIndex + 1]
    : null;

  const isSidebarSectionCollapsed = (sectionId: SidebarSectionId) => Boolean(collapsedSidebarSections[sectionId]);
  const getSidebarSectionContentId = (sectionId: SidebarSectionId) => `${sectionId}-section-content`;
  const markPanelLayoutPreference = useCallback(() => {
    if (!hasPanelLayoutPreferenceRef.current) {
      hasPanelLayoutPreferenceRef.current = true;
      setHasPanelLayoutPreference(true);
    }
  }, []);

  const toggleSidebarSection = (sectionId: SidebarSectionId) => {
    markPanelLayoutPreference();
    setCollapsedSidebarSections(prev => ({
      ...prev,
      [sectionId]: !prev[sectionId]
    }));
  };
  const renderSidebarSectionHeader = (sectionId: SidebarSectionId, title: string, badge?: React.ReactNode) => {
    const isCollapsed = isSidebarSectionCollapsed(sectionId);

    return (
      <button
        className="section-collapse-button"
        type="button"
        aria-expanded={!isCollapsed}
        aria-controls={getSidebarSectionContentId(sectionId)}
        onClick={() => toggleSidebarSection(sectionId)}
      >
        <h2 id={`${sectionId}-section-heading`}>{title}</h2>
        {badge}
      </button>
    );
  };

  const loopStartTick = loopBarRange && effectiveLoopTicks ? effectiveLoopTicks.startTick : null;
  const loopEndTick = loopBarRange && effectiveLoopTicks ? effectiveLoopTicks.endTick : null;
  useEffect(() => {
    editorRef.current?.setLoopRange(
      loopStartTick !== null && loopEndTick !== null
        ? { startTick: loopStartTick, endTick: loopEndTick }
        : null,
      isLoopEnabled
    );
  }, [loopStartTick, loopEndTick, isLoopEnabled]);

  const showToast = useCallback((message: string, kind: 'info' | 'error' = 'info', durationMs = 3600) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastBanner({ kind, message });
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastBanner(null);
    }, durationMs);
  }, []);

  const showExportNotice = useCallback((message: string) => {
    if (exportNoticeTimerRef.current !== null) {
      window.clearTimeout(exportNoticeTimerRef.current);
    }
    setExportNotice(message);
    exportNoticeTimerRef.current = window.setTimeout(() => {
      exportNoticeTimerRef.current = null;
      setExportNotice(null);
    }, 3200);
  }, []);

  const syncDirtyState = useCallback((songIdOverride?: string | null) => {
    const isDirty = Boolean(stateRef.current.score) && (
      savedUndoDepthRef.current === null ||
      undoStackRef.current.length !== savedUndoDepthRef.current
    );
    setHasUnsavedChanges(isDirty);
    const targetId = songIdOverride !== undefined ? songIdOverride : activePlaylistId;
    if (targetId) {
      setPlaylist(prev => prev.map(item => (
        item.id === targetId && Boolean(item.isDirty) !== isDirty
          ? { ...item, isDirty }
          : item
      )));
    }
  }, [activePlaylistId]);

  const activeStaffForValidation = selectedBeatModel?.voice.bar.staff ?? selectedTrack?.staves[0] ?? null;
  const activeStaffBarValidations = useMemo(() => {
    void scoreEditRevision;
    return validateStaffBars(activeStaffForValidation, score);
  }, [activeStaffForValidation, score, scoreEditRevision]);
  const invalidBarCount = useMemo(
    () => activeStaffBarValidations.reduce((count, v) => count + (v.status !== 'ok' ? 1 : 0), 0),
    [activeStaffBarValidations]
  );

  // Sync browser tab title with dirty indicator
  useEffect(() => {
    document.title = score
      ? `${hasUnsavedChanges ? '• ' : ''}${songTitle} — Tab Engine`
      : 'Tab Engine';
  }, [score, songTitle, hasUnsavedChanges]);

  // Warn before closing tab with unsaved changes
  useEffect(() => {
    const anyDirty = hasUnsavedChanges || playlist.some(song => song.isDirty);
    if (!anyDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges, playlist]);

  const syncHistoryMeta = useCallback(() => {
    const undoTop = undoStackRef.current[undoStackRef.current.length - 1];
    const redoTop = redoStackRef.current[redoStackRef.current.length - 1];
    setHistoryMeta({
      undoLabel: undoTop ? undoTop.label : null,
      redoLabel: redoTop ? redoTop.label : null
    });
  }, []);

  const cancelScheduledAutosave = useCallback(() => {
    const scheduled = autosaveTimerRef.current;
    if (!scheduled) return;
    if (scheduled.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(scheduled.id);
    } else {
      window.clearTimeout(scheduled.id);
    }
    autosaveTimerRef.current = null;
  }, []);

  const persistenceStateRef = useRef({
    score,
    activePlaylistId,
    playlist,
    hasUnsavedChanges,
    savedMetadata,
    trackOrder,
    activeTracks,
    focusedTrackIndex,
    trackSettings
  });

  useLayoutEffect(() => {
    persistenceStateRef.current = {
      score,
      activePlaylistId,
      playlist,
      hasUnsavedChanges,
      savedMetadata,
      trackOrder,
      activeTracks,
      focusedTrackIndex,
      trackSettings
    };
  });

  // Keep per-song view state cached in memory so switching playlist tracks remembers mixer/active tracks
  useEffect(() => {
    if (!score || !activePlaylistId || trackOrder.length === 0) return;
    const clonedSettings: Record<number, TrackSettings> = {};
    for (const [k, v] of Object.entries(trackSettings)) {
      clonedSettings[Number(k)] = { ...v };
    }
    songViewStateMapRef.current.set(activePlaylistId, {
      trackOrder: [...trackOrder],
      activeTracks: [...activeTracks],
      focusedTrackIndex,
      trackSettings: clonedSettings
    });
  }, [score, activePlaylistId, trackOrder, activeTracks, focusedTrackIndex, trackSettings]);

  const cancelScheduledBaselineCapture = useCallback(() => {
    const scheduled = baselineIdleTimerRef.current;
    if (!scheduled) return;
    if (scheduled.kind === 'idle' && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(scheduled.id);
    } else {
      window.clearTimeout(scheduled.id);
    }
    baselineIdleTimerRef.current = null;
  }, []);

  const temporarilyStripSelectionStyles = useCallback(() => {
    const styledNote = styledSelectedNoteRef.current;
    const styledBeat = styledSelectedBeatRef.current;
    const activeNoteStyle = styledNote ? styledNote.note.style : undefined;
    const activeBeatStyle = styledBeat ? styledBeat.beat.style : undefined;

    if (styledNote) {
      styledNote.note.style = styledNote.previousStyle;
    }
    if (styledBeat) {
      styledBeat.beat.style = styledBeat.previousStyle;
    }

    return () => {
      if (styledNote) {
        styledNote.note.style = activeNoteStyle;
      }
      if (styledBeat) {
        styledBeat.beat.style = activeBeatStyle;
      }
    };
  }, []);

  const persistActiveSongSnapshot = useCallback(() => {
    cancelScheduledAutosave();
    hasPendingAutosaveRef.current = false;

    const {
      score: curScore,
      activePlaylistId: curActiveId,
      playlist: curPlaylist,
      hasUnsavedChanges: curDirty,
      savedMetadata: curMetadata,
      trackOrder: curTrackOrder,
      activeTracks: curActiveTracks,
      focusedTrackIndex: curFocusedTrackIndex,
      trackSettings: curTrackSettings
    } = persistenceStateRef.current;

    if (!curScore || !curActiveId) return;
    const activeSong = curPlaylist.find(item => item.id === curActiveId);
    if (!activeSong) return;

    const isDirty = Boolean(curDirty || activeSong.isDirty);
    let payload: PersistedSongPayload;

    if (!isDirty && activeSong.source instanceof ArrayBuffer) {
      payload = { kind: 'binary', buffer: activeSong.source.slice(0) };
    } else if (!isDirty && activeSong.source instanceof Uint8Array) {
      payload = {
        kind: 'binary',
        buffer: activeSong.source.buffer.slice(
          activeSong.source.byteOffset,
          activeSong.source.byteOffset + activeSong.source.byteLength
        ) as ArrayBuffer
      };
    } else {
      const restoreStyles = temporarilyStripSelectionStyles();
      let json: string;
      try {
        json = alphaTab.model.JsonConverter.scoreToJson(curScore);
      } catch {
        return;
      } finally {
        restoreStyles();
      }
      payload = { kind: 'json', json };
    }

    const clonedSettings: Record<number, TrackSettings> = {};
    for (const [k, v] of Object.entries(curTrackSettings)) {
      clonedSettings[Number(k)] = { ...v };
    }
    const viewState: PersistedSongViewState = {
      trackOrder: [...curTrackOrder],
      activeTracks: [...curActiveTracks],
      focusedTrackIndex: curFocusedTrackIndex,
      trackSettings: clonedSettings
    };

    const now = Date.now();
    const record: PersistedPlaylistSongRecord = {
      id: activeSong.id,
      title: curMetadata.title || activeSong.title,
      artist: curMetadata.artist || activeSong.artist || 'Unknown Artist',
      album: curMetadata.album ?? activeSong.album ?? '',
      trackCount: curScore.tracks.length,
      loadedAt: activeSong.loadedAt,
      isDirty,
      fileName: activeSong.fileName,
      payload,
      viewState,
      updatedAt: now
    };

    const playlistIds = curPlaylist.some(item => item.id === curActiveId)
      ? curPlaylist.map(item => item.id)
      : [...curPlaylist.map(item => item.id), curActiveId];

    setLastAutosavedAt(now);
    void savePersistedSongAndMeta(record, {
      playlistIds,
      activePlaylistId: curActiveId,
      updatedAt: now
    });
  }, [cancelScheduledAutosave, temporarilyStripSelectionStyles]);

  const flushPendingSessionAutosave = useCallback(() => {
    if (!hasPendingAutosaveRef.current) return;
    persistActiveSongSnapshot();
  }, [persistActiveSongSnapshot]);

  // Debounced idle autosave whenever active score, dirty state, metadata, playlist, or mixer state changes
  useEffect(() => {
    if (!isSessionReadyRef.current || isHydratingActiveSongRef.current) return;
    if (!score || !activePlaylistId) return;

    cancelScheduledAutosave();
    hasPendingAutosaveRef.current = true;

    const timeoutId = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') {
        const idleId = window.requestIdleCallback(
          () => {
            autosaveTimerRef.current = null;
            persistActiveSongSnapshot();
          },
          { timeout: 800 }
        );
        autosaveTimerRef.current = { id: idleId, kind: 'idle' };
      } else {
        autosaveTimerRef.current = null;
        persistActiveSongSnapshot();
      }
    }, 700);
    autosaveTimerRef.current = { id: timeoutId, kind: 'timeout' };
  }, [
    score,
    activePlaylistId,
    playlist,
    hasUnsavedChanges,
    scoreEditRevision,
    trackNameRevision,
    savedMetadata,
    trackOrder,
    activeTracks,
    focusedTrackIndex,
    trackSettings,
    cancelScheduledAutosave,
    persistActiveSongSnapshot
  ]);

  // Flush any pending debounced autosave immediately when the tab hides or unloads
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingSessionAutosave();
      }
    };
    const handlePageHide = () => {
      flushPendingSessionAutosave();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushPendingSessionAutosave]);

  const scheduleIdleBaselineCapture = useCallback(() => {
    cancelScheduledBaselineCapture();
    cachedBaselineRef.current = null;

    const runCapture = () => {
      baselineIdleTimerRef.current = null;
      const curScore = stateRef.current.score;
      if (!curScore) return;
      cachedBaselineRef.current = {
        score: curScore,
        serializedScore: serializeScoreCleanly(curScore, temporarilyStripSelectionStyles)
      };
    };

    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(runCapture, { timeout: 600 });
      baselineIdleTimerRef.current = { id, kind: 'idle' };
    } else {
      const id = window.setTimeout(runCapture, 140);
      baselineIdleTimerRef.current = { id, kind: 'timeout' };
    }
  }, [cancelScheduledBaselineCapture, temporarilyStripSelectionStyles]);

  const captureHistoryEntry = useCallback((label: string, mergeKey?: string): ScoreHistoryEntry | null => {
    const curScore = stateRef.current.score;
    if (!curScore) return null;

    const clonedTrackSettings: Record<number, TrackSettings> = {};
    for (const [k, v] of Object.entries(stateRef.current.trackSettings)) {
      clonedTrackSettings[Number(k)] = { ...v };
    }

    let serializedScore: SerializedScoreSnapshot;
    if (cachedBaselineRef.current && cachedBaselineRef.current.score === curScore) {
      serializedScore = cachedBaselineRef.current.serializedScore;
      cachedBaselineRef.current = null;
    } else {
      serializedScore = serializeScoreCleanly(curScore, temporarilyStripSelectionStyles);
    }

    return {
      label,
      serializedScore,
      trackOrder: [...stateRef.current.trackOrder],
      activeTracks: [...stateRef.current.activeTracks],
      focusedTrackIndex: stateRef.current.focusedTrackIndex,
      trackSettings: clonedTrackSettings,
      cursor: serializeSelectionCursor(
        selectedBeatRef.current,
        selectedNoteRef.current,
        selectedTabCellRef.current?.string ?? null
      ),
      tickPosition: currentTickRef.current,
      timestamp: Date.now(),
      mergeKey
    };
  }, [temporarilyStripSelectionStyles]);

  const recordUndoSnapshot = useCallback((label: string, mergeKey?: string) => {
    const now = Date.now();
    const stack = undoStackRef.current;
    const top = stack[stack.length - 1];

    if (mergeKey && top && top.mergeKey === mergeKey && now - top.timestamp <= HISTORY_MERGE_WINDOW_MS) {
      top.timestamp = now;
      redoStackRef.current = [];
      if (savedUndoDepthRef.current !== null && stack.length <= savedUndoDepthRef.current) {
        savedUndoDepthRef.current = null;
      }
      syncHistoryMeta();
      syncDirtyState();
      scheduleIdleBaselineCapture();
      return;
    }

    const snapshot = captureHistoryEntry(label, mergeKey);
    scheduleIdleBaselineCapture();
    if (!snapshot) return;

    if (savedUndoDepthRef.current !== null && stack.length < savedUndoDepthRef.current) {
      savedUndoDepthRef.current = null;
    }

    stack.push(snapshot);
    if (stack.length > MAX_HISTORY_ENTRIES) {
      const overflow = stack.length - MAX_HISTORY_ENTRIES;
      stack.splice(0, overflow);
      if (savedUndoDepthRef.current !== null) {
        savedUndoDepthRef.current = Math.max(-1, savedUndoDepthRef.current - overflow);
        if (savedUndoDepthRef.current < 0) savedUndoDepthRef.current = null;
      }
    }
    redoStackRef.current = [];
    syncHistoryMeta();
    syncDirtyState();
  }, [captureHistoryEntry, scheduleIdleBaselineCapture, syncDirtyState, syncHistoryMeta]);

  const restoreHistoryEntry = useCallback((targetEntry: ScoreHistoryEntry) => {
    const api = editorRef.current?.api;
    const curScore = stateRef.current.score;
    if (!api || !curScore) return;

    clearPendingFretInput();
    styledSelectedNoteRef.current = null;
    styledSelectedBeatRef.current = null;

    const restoredScore = deserializeScoreSnapshot(
      targetEntry.serializedScore,
      api.settings,
      curScore.backingTrack
    );

    pendingHistoryRestoreRef.current = targetEntry;
    const tracksToRender = targetEntry.activeTracks.length > 0 ? targetEntry.activeTracks : [0];
    editorRef.current?.loadScore(restoredScore, tracksToRender);
  }, [clearPendingFretInput]);

  const handleUndo = useCallback(() => {
    const stack = undoStackRef.current;
    if (stack.length === 0 || !stateRef.current.score) return;

    const target = stack.pop()!;
    const currentSnapshot = captureHistoryEntry(target.label);
    if (currentSnapshot) {
      redoStackRef.current.push(currentSnapshot);
    }
    syncHistoryMeta();
    syncDirtyState();
    restoreHistoryEntry(target);
  }, [captureHistoryEntry, restoreHistoryEntry, syncDirtyState, syncHistoryMeta]);

  const handleRedo = useCallback(() => {
    const stack = redoStackRef.current;
    if (stack.length === 0 || !stateRef.current.score) return;

    const target = stack.pop()!;
    const currentSnapshot = captureHistoryEntry(target.label);
    if (currentSnapshot) {
      undoStackRef.current.push(currentSnapshot);
    }
    syncHistoryMeta();
    syncDirtyState();
    restoreHistoryEntry(target);
  }, [captureHistoryEntry, restoreHistoryEntry, syncDirtyState, syncHistoryMeta]);
  // Single authoritative render effect for active tracks — avoids double/triple alphaTab renders
  useEffect(() => {
    if (!score || !editorRef.current || activeTracks.length === 0) return;
    const tracksToRender = orderedTracks.filter(track => activeTracks.includes(track.index));
    if (!tracksToRender.length) return;

    const trackKey = tracksToRender.map(track => track.index).join(',');
    const prev = lastRenderedRef.current;
    if (prev && prev.score === score && prev.trackKey === trackKey) return;

    lastRenderedRef.current = { score, trackKey };
    editorRef.current.renderTracks(tracksToRender);
  }, [score, orderedTracks, activeTracks]);

  const loadScoreSource = useCallback((
    source: unknown,
    options?: {
      id?: string;
      fallbackTitle?: string;
      fileName?: string;
      markDirty?: boolean;
      bundleStems?: StoredTrackStem[];
    }
  ) => {
    if (!editorRef.current) return;

    if (panReloadTimerRef.current !== null) {
      window.clearTimeout(panReloadTimerRef.current);
      panReloadTimerRef.current = null;
    }

    let resolvedSource: unknown = source;
    if (isLazyPersistedJsonSource(source)) {
      resolvedSource = alphaTab.model.JsonConverter.jsonToScore(
        source.__persistedScoreJson,
        editorRef.current.api?.settings
      );
    }

    const id = options?.id || `song-${playlistIdRef.current += 1}`;
    pendingPlaylistLoadRef.current = {
      id,
      source: cloneScoreSource(resolvedSource),
      fallbackTitle: options?.fallbackTitle,
      fileName: options?.fileName,
      markDirty: options?.markDirty,
      bundleStems: options?.bundleStems
    };
    editorRef.current.loadScore(cloneScoreSource(resolvedSource));
  }, []);

  // Hydrate persisted playlist & dirty drafts from IndexedDB on initial startup
  useEffect(() => {
    let cancelled = false;
    void loadPersistedSession().then(restored => {
      if (cancelled) return;
      if (
        restored.songs.length === 0 ||
        pendingPlaylistLoadRef.current !== null ||
        stateRef.current.score !== null ||
        stateRef.current.playlistLength > 0
      ) {
        isSessionReadyRef.current = true;
        return;
      }

      let maxNumericId = playlistIdRef.current;
      const hydratedPlaylist: PlaylistSong[] = restored.songs.map(record => {
        const match = /^song-(\d+)$/.exec(record.id);
        if (match) {
          const num = parseInt(match[1], 10);
          if (Number.isFinite(num) && num > maxNumericId) {
            maxNumericId = num;
          }
        }
        if (record.viewState) {
          songViewStateMapRef.current.set(record.id, record.viewState);
        }
        const itemSource: unknown =
          record.payload.kind === 'binary'
            ? record.payload.buffer
            : { __persistedScoreJson: record.payload.json };

        return {
          id: record.id,
          title: record.title,
          artist: record.artist,
          album: record.album,
          source: itemSource,
          trackCount: record.trackCount,
          loadedAt: record.loadedAt,
          isDirty: record.isDirty,
          fileName: record.fileName
        };
      });

      playlistIdRef.current = maxNumericId;
      setPlaylist(hydratedPlaylist);
      if (restored.updatedAt) {
        setLastAutosavedAt(restored.updatedAt);
      }

      const activeSong =
        hydratedPlaylist.find(song => song.id === restored.activePlaylistId) ??
        hydratedPlaylist[hydratedPlaylist.length - 1];

      if (!activeSong) {
        isSessionReadyRef.current = true;
        return;
      }

      isHydratingActiveSongRef.current = true;
      try {
        loadScoreSource(activeSong.source, {
          id: activeSong.id,
          fallbackTitle: activeSong.title,
          fileName: activeSong.fileName,
          markDirty: Boolean(activeSong.isDirty)
        });
      } catch {
        isHydratingActiveSongRef.current = false;
        isSessionReadyRef.current = true;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [loadScoreSource]);

  const importScoreFile = useCallback(async (file: File) => {
    try {
      const prepared = await prepareImportedFile(file, editorRef.current?.api?.settings);
      loadScoreSource(prepared.source, {
        fallbackTitle: prepared.fallbackTitle,
        fileName: prepared.fileName,
        bundleStems: prepared.bundleStems
      });
      if (prepared.bundleStems && prepared.bundleStems.length > 0) {
        showToast(
          `Loaded Studio Bundle with ${prepared.bundleStems.length} rendered track${prepared.bundleStems.length === 1 ? '' : 's'}`,
          'info',
          3400
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : `Failed to import "${file.name}".`;
      showToast(message, 'error', 5200);
    }
  }, [loadScoreSource, showToast]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void importScoreFile(file);
      e.target.value = '';
    }
  };

  const handleAppDragEnter = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    fileDropDepthRef.current += 1;
    setIsFileDragActive(true);
  }, []);

  const handleAppDragOver = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleAppDragLeave = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    fileDropDepthRef.current = Math.max(0, fileDropDepthRef.current - 1);
    if (fileDropDepthRef.current === 0) {
      setIsFileDragActive(false);
    }
  }, []);

  const handleAppDrop = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    fileDropDepthRef.current = 0;
    setIsFileDragActive(false);

    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    if (!isSupportedScoreFileName(file.name)) {
      showToast(`Unsupported file "${file.name}". Supported: ${SUPPORTED_IMPORT_SUMMARY}.`, 'error', 5200);
      return;
    }
    void importScoreFile(file);
  }, [importScoreFile, showToast]);

  const handleEditorError = useCallback((error: unknown) => {
    isHydratingActiveSongRef.current = false;
    isSessionReadyRef.current = true;
    const message = error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unable to load or render this score file.';
    showToast(message, 'error', 5200);
  }, [showToast]);

  const onScoreLoaded = useCallback((loadedScore: alphaTab.model.Score) => {
    const {
      showStandardNotation: curShowNotation,
      showTablature: curShowTab,
      showTabNoteDurations: curShowDurations,
      defaultTrackType: curDefaultTrackType,
      playlistLength
    } = stateRef.current;

    const historyRestore = pendingHistoryRestoreRef.current;
    if (historyRestore) {
      pendingHistoryRestoreRef.current = null;
      editorRef.current?.applyDisplaySettings({
        showStandardNotation: curShowNotation,
        showTablature: curShowTab,
        rhythmMode: getRhythmModeForSettings(curShowNotation, curShowTab, curShowDurations),
        render: false
      });

      loadedScore.tracks.forEach(track => {
        const ts = historyRestore.trackSettings[track.index];
        if (ts) {
          track.playbackInfo.volume = Math.max(0, Math.min(MAX_TRACK_VOLUME, ts.volume));
          track.playbackInfo.balance = panToBalance(ts.pan);
          track.playbackInfo.isMute = ts.mute;
          track.playbackInfo.isSolo = ts.solo;
        }
      });

      lastRenderedRef.current = null;
      const restoredMetadata = extractScoreMetadata(loadedScore);
      setSavedMetadata(restoredMetadata);
      setMetadataDraft(restoredMetadata);
      setScore(loadedScore);
      setTrackOrder(historyRestore.trackOrder);
      setActiveTracks(historyRestore.activeTracks);
      setFocusedTrackIndex(historyRestore.focusedTrackIndex);
      setTrackSettings(historyRestore.trackSettings);
      setTrackNameRevision(r => r + 1);
      setScoreEditRevision(r => r + 1);

      cancelScheduledBaselineCapture();
      cachedBaselineRef.current = {
        score: loadedScore,
        serializedScore: historyRestore.serializedScore
      };

      setPlaylist(prev => prev.map(item => (
        item.id === activePlaylistId
          ? {
              ...item,
              title: restoredMetadata.title || item.title,
              artist: restoredMetadata.artist || 'Unknown Artist',
              album: restoredMetadata.album,
              source: loadedScore,
              trackCount: loadedScore.tracks.length
            }
          : item
      )));

      const resolved = resolveSelectionCursor(loadedScore, historyRestore.cursor);
      selectTabCell(resolved.beat, resolved.string, resolved.note, { render: false });

      currentTickRef.current = historyRestore.tickPosition;
      timelineRef.current?.updateTick(historyRestore.tickPosition);
      editorRef.current?.seekToTick(historyRestore.tickPosition, { scrollToCursor: false });
      return;
    }

    undoStackRef.current = [];
    redoStackRef.current = [];
    syncHistoryMeta();
    setLoopBarRange(null);
    setIsLoopEnabled(false);
    setCurrentBarIndex(0);
    fretboardRef.current?.clearPlaybackBeats();
    keyboardRef.current?.clearPlaybackBeats();
    drumKitRef.current?.clearPlaybackBeats();

    const playlistLoad = pendingPlaylistLoadRef.current;
    const playlistId = playlistLoad?.id || `song-${playlistIdRef.current += 1}`;
    const playlistSource = playlistLoad?.source || loadedScore;
    const playlistTitle = loadedScore.title || playlistLoad?.fallbackTitle || `Song ${playlistLength + 1}`;
    const initialDirty = Boolean(playlistLoad?.markDirty);
    savedUndoDepthRef.current = initialDirty ? null : 0;
    setHasUnsavedChanges(initialDirty);
    setLastSavedAt(null);
    setExportNotice(null);

    // Apply display settings without triggering an extra render; the track effect below renders once
    editorRef.current?.applyDisplaySettings({
      showStandardNotation: curShowNotation,
      showTablature: curShowTab,
      rhythmMode: getRhythmModeForSettings(curShowNotation, curShowTab, curShowDurations),
      render: false
    });

    lastRenderedRef.current = null;
    currentTickRef.current = 0;
    timelineRef.current?.updateTick(0);
    selectTabCell(null, null, null, { render: false });

    if (metadataNoticeTimerRef.current !== null) {
      window.clearTimeout(metadataNoticeTimerRef.current);
      metadataNoticeTimerRef.current = null;
    }
    const initialMetadata = extractScoreMetadata(loadedScore);
    setSavedMetadata(initialMetadata);
    setMetadataDraft(initialMetadata);
    setMetadataSaveNotice('');

    setScore(loadedScore);
    if (!hasPanelLayoutPreferenceRef.current) {
      setIsLeftPanelCollapsed(false);
      setIsRightPanelCollapsed(false);
      setIsTimelineCollapsed(false);
    }
    setPlaybackSpeed(1);
    setTempoDraft(null);
    editorRef.current?.setPlaybackSpeed(1);
    updateTimeReadoutDom(0, 0);
    setPlaybackTempo(loadedScore.tempo || 100);
    setActivePlaylistId(playlistId);
    setPlaylist(prev => {
      const nextSong: PlaylistSong = {
        id: playlistId,
        title: playlistTitle,
        artist: loadedScore.artist || 'Unknown Artist',
        album: loadedScore.album || '',
        source: playlistSource,
        trackCount: loadedScore.tracks.length,
        loadedAt: Date.now(),
        isDirty: initialDirty,
        fileName: playlistLoad?.fileName
      };

      if (prev.some(song => song.id === playlistId)) {
        return prev.map(song => (
          song.id === playlistId
            ? { ...nextSong, loadedAt: song.loadedAt, fileName: nextSong.fileName ?? song.fileName }
            : song
        ));
      }

      return [...prev, nextSong];
    });
    pendingPlaylistLoadRef.current = null;

    const defaultTrack = loadedScore.tracks.find(track => isDefaultTrackTypeMatch(track, curDefaultTrackType)) || loadedScore.tracks[0];
    const savedViewState = songViewStateMapRef.current.get(playlistId);
    const allTrackIndices = loadedScore.tracks.map(track => track.index);

    const initialSettings: Record<number, TrackSettings> = {};
    loadedScore.tracks.forEach(track => {
      const persistedTrackSetting = savedViewState?.trackSettings?.[track.index];
      if (persistedTrackSetting) {
        const vol = Math.max(0, Math.min(MAX_TRACK_VOLUME, persistedTrackSetting.volume));
        const pan = Math.max(MIN_PAN, Math.min(MAX_PAN, persistedTrackSetting.pan));
        track.playbackInfo.volume = vol;
        track.playbackInfo.balance = panToBalance(pan);
        track.playbackInfo.isMute = Boolean(persistedTrackSetting.mute);
        track.playbackInfo.isSolo = Boolean(persistedTrackSetting.solo);
        initialSettings[track.index] = {
          volume: vol,
          pan,
          mute: Boolean(persistedTrackSetting.mute),
          solo: Boolean(persistedTrackSetting.solo)
        };
      } else {
        initialSettings[track.index] = {
          volume: Math.max(0, Math.min(MAX_TRACK_VOLUME, track.playbackInfo.volume)),
          pan: balanceToPan(track.playbackInfo.balance),
          mute: track.playbackInfo.isMute,
          solo: track.playbackInfo.isSolo
        };
      }
    });

    if (savedViewState) {
      const validOrder = savedViewState.trackOrder.filter(idx => allTrackIndices.includes(idx));
      for (const idx of allTrackIndices) {
        if (!validOrder.includes(idx)) validOrder.push(idx);
      }
      const validActive = savedViewState.activeTracks.filter(idx => allTrackIndices.includes(idx));
      const resolvedActive = validActive.length > 0 ? validActive : (defaultTrack ? [defaultTrack.index] : []);
      const resolvedFocus =
        savedViewState.focusedTrackIndex !== null && allTrackIndices.includes(savedViewState.focusedTrackIndex)
          ? savedViewState.focusedTrackIndex
          : (resolvedActive[0] ?? null);

      setTrackOrder(validOrder);
      setActiveTracks(resolvedActive);
      setFocusedTrackIndex(resolvedFocus);
    } else {
      setTrackOrder(allTrackIndices);
      setActiveTracks(defaultTrack ? [defaultTrack.index] : []);
      setFocusedTrackIndex(defaultTrack ? defaultTrack.index : null);
    }

    setTrackSettings(initialSettings);
    void studioEngineRef.current?.bindScore(playlistId, loadedScore, editorRef.current?.api ?? null, {
      preloadedBundleStems: playlistLoad?.bundleStems,
      trackSettings: initialSettings
    });
    scheduleIdleBaselineCapture();
    if (isHydratingActiveSongRef.current) {
      isHydratingActiveSongRef.current = false;
      isSessionReadyRef.current = true;
    } else {
      isSessionReadyRef.current = true;
    }
  }, [activePlaylistId, cancelScheduledBaselineCapture, scheduleIdleBaselineCapture, selectTabCell, syncHistoryMeta, updateTimeReadoutDom]);

  const switchPlaylistSong = (song: PlaylistSong) => {
    if (song.id === activePlaylistId) return;
    flushPendingSessionAutosave();
    selectTabCell(null, null, null, { render: false });
    if (score && activePlaylistId) {
      const outgoingId = activePlaylistId;
      const outgoingDirty = hasUnsavedChanges;
      setPlaylist(prev => prev.map(item => (
        item.id === outgoingId
          ? {
              ...item,
              source: outgoingDirty || !(item.source instanceof ArrayBuffer) ? score : item.source,
              isDirty: outgoingDirty
            }
          : item
      )));
    }
    loadScoreSource(song.source, {
      id: song.id,
      fallbackTitle: song.title,
      fileName: song.fileName,
      markDirty: Boolean(song.isDirty)
    });
    if (window.innerWidth <= 1180) {
      setActiveDrawer('none');
    }
  };

  const deletePlaylistSong = (song: PlaylistSong) => {
    fileHandleMapRef.current.delete(song.id);
    songViewStateMapRef.current.delete(song.id);
    void studioEngineRef.current?.deleteSongStems(song.id);
    const songIndex = playlist.findIndex(item => item.id === song.id);
    const nextPlaylist = playlist.filter(item => item.id !== song.id);
    setPlaylist(nextPlaylist);

    const replacementSong =
      song.id === activePlaylistId
        ? nextPlaylist[Math.min(songIndex, nextPlaylist.length - 1)] || null
        : playlist.find(item => item.id === activePlaylistId) || null;

    if (song.id === activePlaylistId && !replacementSong) {
      cancelScheduledAutosave();
      hasPendingAutosaveRef.current = false;
    }

    void deletePersistedSong(song.id, {
      playlistIds: nextPlaylist.map(item => item.id),
      activePlaylistId: replacementSong?.id ?? null,
      updatedAt: Date.now()
    });

    if (song.id !== activePlaylistId) return;

    if (replacementSong) {
      selectTabCell(null, null, null, { render: false });
      loadScoreSource(replacementSong.source, {
        id: replacementSong.id,
        fallbackTitle: replacementSong.title,
        fileName: replacementSong.fileName,
        markDirty: Boolean(replacementSong.isDirty)
      });
    } else {
      if (panReloadTimerRef.current !== null) {
        window.clearTimeout(panReloadTimerRef.current);
        panReloadTimerRef.current = null;
      }
      if (metadataNoticeTimerRef.current !== null) {
        window.clearTimeout(metadataNoticeTimerRef.current);
        metadataNoticeTimerRef.current = null;
      }
      editorRef.current?.clearScore();
      studioEngineRef.current?.clearScore();
      pendingPlaylistLoadRef.current = null;
      lastRenderedRef.current = null;
      currentTickRef.current = 0;
      selectTabCell(null, null, null, { render: false });
      setScore(null);
      setSavedMetadata(EMPTY_SCORE_METADATA);
      setMetadataDraft(EMPTY_SCORE_METADATA);
      setMetadataSaveNotice('');
      setActivePlaylistId(null);
      setActiveTracks([]);
      setFocusedTrackIndex(null);
      setTrackOrder([]);
      setTrackSettings({});
      setIsPlaying(false);
      setPlaybackSpeed(1);
      setTempoDraft(null);
      updateTimeReadoutDom(0, 0);
      setPlaybackTempo(0);
      cancelScheduledBaselineCapture();
      cachedBaselineRef.current = null;
      undoStackRef.current = [];
      redoStackRef.current = [];
      savedUndoDepthRef.current = 0;
      setHasUnsavedChanges(false);
      setLastSavedAt(null);
      setExportNotice(null);
      syncHistoryMeta();
      setLoopBarRange(null);
      setIsLoopEnabled(false);
      setCurrentBarIndex(0);
      fretboardRef.current?.clearPlaybackBeats();
      keyboardRef.current?.clearPlaybackBeats();
      drumKitRef.current?.clearPlaybackBeats();
    }
  };

  const movePlaylistSongToSlot = useCallback((songId: string, targetSlot: number) => {
    setPlaylist(prev => {
      const sourceIndex = prev.findIndex(song => song.id === songId);
      if (sourceIndex < 0) return prev;
      const next = [...prev];
      const [movedSong] = next.splice(sourceIndex, 1);
      const clampedSlot = Math.max(0, Math.min(next.length, targetSlot));
      if (clampedSlot === sourceIndex) return prev;
      next.splice(clampedSlot, 0, movedSong);
      void savePersistedSessionMeta({
        playlistIds: next.map(item => item.id),
        activePlaylistId,
        updatedAt: Date.now()
      });
      return next;
    });
  }, [activePlaylistId]);

  const handlePlaylistPointerDown = useCallback((
    event: React.PointerEvent<HTMLDivElement>,
    songId: string,
    sourcePos: number
  ) => {
    if (event.button !== 0 || playlist.length <= 1) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.playlist-delete-button')) {
      return;
    }

    const cardEl = event.currentTarget;
    const rect = cardEl.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const offsetX = startX - rect.left;
    const offsetY = startY - rect.top;
    const cardWidth = rect.width;
    let isDragging = false;
    let latestInsertIndex = sourcePos;

    const computeInsertIndex = (clientY: number) => {
      const listEl = playlistListRef.current;
      if (!listEl) return latestInsertIndex;
      const otherCards = listEl.querySelectorAll<HTMLElement>('[data-playlist-other-pos]');
      for (let i = 0; i < otherCards.length; i++) {
        const otherRect = otherCards[i].getBoundingClientRect();
        if (clientY < otherRect.top + otherRect.height / 2) {
          return i;
        }
      }
      return otherCards.length;
    };

    const handleMove = (moveEvent: PointerEvent) => {
      const nextX = moveEvent.clientX - offsetX;
      const nextY = moveEvent.clientY - offsetY;

      if (!isDragging) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) {
          return;
        }
        isDragging = true;
        suppressPlaylistClickRef.current = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
        playlistDragPosRef.current = { x: nextX, y: nextY };
        moveEvent.preventDefault();
        setPlaylistDrag({
          songId,
          insertIndex: latestInsertIndex,
          width: cardWidth
        });
        return;
      }

      moveEvent.preventDefault();
      playlistDragPosRef.current = { x: nextX, y: nextY };
      if (playlistDragGhostRef.current) {
        playlistDragGhostRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
      }

      const nextInsertIndex = computeInsertIndex(moveEvent.clientY);
      if (nextInsertIndex !== latestInsertIndex) {
        latestInsertIndex = nextInsertIndex;
        setPlaylistDrag({
          songId,
          insertIndex: latestInsertIndex,
          width: cardWidth
        });
      }
    };

    const handleEnd = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      if (isDragging) {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        movePlaylistSongToSlot(songId, latestInsertIndex);
        setPlaylistDrag(null);
        window.setTimeout(() => {
          suppressPlaylistClickRef.current = false;
        }, 60);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  }, [movePlaylistSongToSlot, playlist.length]);

  const clearSavedSessionAndPlaylist = () => {
    cancelScheduledAutosave();
    hasPendingAutosaveRef.current = false;
    fileHandleMapRef.current.clear();
    songViewStateMapRef.current.clear();
    if (panReloadTimerRef.current !== null) {
      window.clearTimeout(panReloadTimerRef.current);
      panReloadTimerRef.current = null;
    }
    if (metadataNoticeTimerRef.current !== null) {
      window.clearTimeout(metadataNoticeTimerRef.current);
      metadataNoticeTimerRef.current = null;
    }
    editorRef.current?.clearScore();
    studioEngineRef.current?.clearScore();
    pendingPlaylistLoadRef.current = null;
    lastRenderedRef.current = null;
    currentTickRef.current = 0;
    selectTabCell(null, null, null, { render: false });
    setPlaylist([]);
    setScore(null);
    if (!hasPanelLayoutPreferenceRef.current) {
      setIsLeftPanelCollapsed(DEFAULT_USER_PREFERENCES.isLeftPanelCollapsed);
      setIsRightPanelCollapsed(DEFAULT_USER_PREFERENCES.isRightPanelCollapsed);
      setIsTimelineCollapsed(DEFAULT_USER_PREFERENCES.isTimelineCollapsed);
    }
    setSavedMetadata(EMPTY_SCORE_METADATA);
    setMetadataDraft(EMPTY_SCORE_METADATA);
    setMetadataSaveNotice('');
    setActivePlaylistId(null);
    setActiveTracks([]);
    setFocusedTrackIndex(null);
    setTrackOrder([]);
    setTrackSettings({});
    setIsPlaying(false);
    setPlaybackSpeed(1);
    setTempoDraft(null);
    updateTimeReadoutDom(0, 0);
    setPlaybackTempo(0);
    cancelScheduledBaselineCapture();
    cachedBaselineRef.current = null;
    undoStackRef.current = [];
    redoStackRef.current = [];
    savedUndoDepthRef.current = 0;
    setHasUnsavedChanges(false);
    setLastSavedAt(null);
    setLastAutosavedAt(null);
    setExportNotice(null);
    syncHistoryMeta();
    setLoopBarRange(null);
    setIsLoopEnabled(false);
    setCurrentBarIndex(0);
    fretboardRef.current?.clearPlaybackBeats();
    keyboardRef.current?.clearPlaybackBeats();
    drumKitRef.current?.clearPlaybackBeats();
    void clearPersistedSession();
    showToast('Cleared playlist and saved browser session', 'info', 2800);
  };

  const hasCustomInterfaceDisplayPreferences =
    hasPanelLayoutPreference ||
    leftPanelTab !== DEFAULT_USER_PREFERENCES.leftPanelTab ||
    rightPanelTab !== DEFAULT_USER_PREFERENCES.rightPanelTab ||
    showFretboard !== DEFAULT_USER_PREFERENCES.showFretboard ||
    isLeftPanelCollapsed !== !score ||
    isRightPanelCollapsed !== !score ||
    isTimelineCollapsed !== !score ||
    VALID_SIDEBAR_SECTION_IDS.some(
      sectionId =>
        Boolean(collapsedSidebarSections[sectionId]) !==
        Boolean(DEFAULT_USER_PREFERENCES.collapsedSidebarSections[sectionId])
    );

  const clearInterfaceDisplayPreferences = () => {
    hasPanelLayoutPreferenceRef.current = false;
    setHasPanelLayoutPreference(false);
    const shouldCollapsePanels = !score;
    setIsLeftPanelCollapsed(shouldCollapsePanels);
    setIsRightPanelCollapsed(shouldCollapsePanels);
    setIsTimelineCollapsed(shouldCollapsePanels);
    setLeftPanelTab(DEFAULT_USER_PREFERENCES.leftPanelTab);
    setRightPanelTab(DEFAULT_USER_PREFERENCES.rightPanelTab);
    setCollapsedSidebarSections({ ...DEFAULT_USER_PREFERENCES.collapsedSidebarSections });
    setShowFretboard(DEFAULT_USER_PREFERENCES.showFretboard);
    setIsStudioWarningDismissed(false);
    try {
      window.localStorage.removeItem('tabengine:studio-warning-dismissed');
    } catch {
      // Ignore storage failures
    }
    showToast('Cleared interface display preferences', 'info', 2800);
  };

  const getFileTempoAtTick = useCallback((tick: number) => {
    const currentScore = stateRef.current.score;
    const tickCache = editorRef.current?.api?.tickCache;
    if (!tickCache?.masterBars.length) return currentScore?.tempo || 100;

    const masterBar = tickCache.masterBars.find((lookup, index) => {
      const isLast = index === tickCache.masterBars.length - 1;
      return tick >= lookup.start && (tick < lookup.end || isLast);
    });
    if (!masterBar) return currentScore?.tempo || 100;

    let latestTempo = masterBar.tempo;
    let latestTick = -1;
    for (const change of masterBar.tempoChanges) {
      if (change.tick <= tick && change.tick >= latestTick) {
        latestTick = change.tick;
        latestTempo = change.tempo;
      }
    }

    return latestTempo || currentScore?.tempo || 100;
  }, []);

  const onSeek = useCallback((tick: number, options?: { scrollToCursor?: boolean; waitForRender?: boolean }) => {
    editorRef.current?.seekToTick(tick, options);
    currentTickRef.current = tick;
    timelineRef.current?.updateTick(tick);

    const barStartTicks = stateRef.current.barTiming.barStartTicks;
    if (barStartTicks.length > 0) {
      setCurrentBarIndex(findBarIndexAtTick(barStartTicks, tick));
    }

    const nextTempo = Math.round(getFileTempoAtTick(tick) * stateRef.current.playbackSpeed);
    setPlaybackTempo(prev => (prev === nextTempo ? prev : nextTempo));
  }, [getFileTempoAtTick]);

  const handleTimelineSeek = useCallback((tick: number, trackIndex?: number) => {
    let willSwitchTrack = false;

    if (trackIndex !== undefined) {
      const { selectionMode: curMode, activeTracks: curActive } = stateRef.current;
      const nextActiveTracks = curMode === 'single'
        ? (curActive.length === 1 && curActive[0] === trackIndex ? curActive : [trackIndex])
        : (curActive.includes(trackIndex) ? curActive : [...curActive, trackIndex]);

      if (nextActiveTracks !== curActive) {
        willSwitchTrack = true;
        setActiveTracks(nextActiveTracks);
      }
    }

    onSeek(tick, willSwitchTrack ? { scrollToCursor: true, waitForRender: true } : undefined);
  }, [onSeek]);

  const rerenderEditedNote = useCallback((changedBarIndex?: number) => {
    const api = editorRef.current?.api;
    if (!api) return;
    const styleChangedBar = syncSelectedElementStyles(
      selectedNoteRef.current,
      selectedBeatRef.current,
      { render: false }
    );
    api.score?.finish(api.settings);
    const firstChangedMasterBar = changedBarIndex !== undefined && styleChangedBar !== undefined
      ? Math.min(changedBarIndex, styleChangedBar)
      : (changedBarIndex ?? styleChangedBar);
    api.render(
      firstChangedMasterBar !== undefined
        ? { reuseViewport: true, firstChangedMasterBar }
        : { reuseViewport: true }
    );
    editorRef.current?.reloadMidi(true);
    setScoreEditRevision(revision => revision + 1);
    setSelectedNoteSnapshot(createSelectedNoteSnapshot(selectedNoteRef.current));
    setSelectedNoteDetail(createNoteDetailSnapshot(selectedNoteRef.current));
    setSelectedBeatSnapshot(createSelectedBeatSnapshot(selectedBeatRef.current));
    setSelectedBeatExpression(createBeatExpressionSnapshot(selectedBeatRef.current));
    setSelectedBeatModel(selectedBeatRef.current);
  }, [syncSelectedElementStyles]);

  const applyFretToSelectedCell = useCallback((fret: number, isDead: boolean) => {
    const api = editorRef.current?.api;
    if (!api) return;

    const cell = selectedTabCellRef.current;
    if (cell) {
      const { beat, string } = cell;
      const staff = beat.voice.bar.staff;
      if (!staff.isStringed || staff.isPercussion || string < 1 || string > staff.tuning.length) {
        return;
      }

      const clampedFret = Math.max(MIN_FRET, Math.min(MAX_FRET, Math.round(fret)));
      let note = beat.notes.find(n => n.string === string) ?? null;

      if (note) {
        if (isDead && note.isDead && !note.isTieDestination) {
          setSelectedNote(note, { beat });
          return;
        }
        if (!isDead && !note.isDead && note.fret === clampedFret) {
          setSelectedNote(note, { beat });
          return;
        }
      }

      recordUndoSnapshot('Edit fret', `fret:${beat.voice.bar.index}:${beat.index}:${string}`);

      if (note) {
        if (isDead) {
          if (note.isTieDestination) {
            clearNoteTie(note);
          }
          note.isDead = true;
        } else {
          note.isDead = false;
          note.fret = clampedFret;
        }
      } else {
        note = new alphaTab.model.Note();
        note.string = string;
        note.fret = isDead ? 0 : clampedFret;
        note.isDead = isDead;
        beat.isEmpty = false;
        beat.addNote(note);
      }

      selectedNoteRef.current = note;
      selectedBeatRef.current = beat;
      setFretDraft(null);
      rerenderEditedNote(beat.voice.bar.index);
      return;
    }

    const note = selectedNoteRef.current;
    if (!note) return;
    if (isDead) {
      if (note.isDead && !note.isTieDestination) return;
      recordUndoSnapshot('Toggle dead note');
      if (note.isTieDestination) {
        clearNoteTie(note);
      }
      note.isDead = true;
    } else {
      const clampedFret = Math.max(MIN_FRET, Math.min(MAX_FRET, Math.round(fret)));
      if (!note.isDead && note.fret === clampedFret) return;
      recordUndoSnapshot('Edit fret', `fret-note:${note.id}`);
      note.isDead = false;
      note.fret = clampedFret;
    }
    setFretDraft(null);
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote, setSelectedNote]);

  const deleteNoteAtSelectedCell = useCallback(() => {
    const api = editorRef.current?.api;
    if (!api) return;

    const cell = selectedTabCellRef.current;
    const note = cell
      ? cell.beat.notes.find(n => n.string === cell.string) ?? null
      : selectedNoteRef.current;
    if (!note) return;

    recordUndoSnapshot('Delete note');
    const beat = note.beat;
    syncSelectedElementStyles(null, beat, { render: false });
    clearNoteLinks(note);
    beat.removeNote(note);
    beat.notes.forEach((remaining, index) => {
      remaining.index = index;
    });

    selectedNoteRef.current = null;
    selectedBeatRef.current = beat;
    setFretDraft(null);
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote, syncSelectedElementStyles]);

  const updateBeatDuration = useCallback((duration: alphaTab.model.Duration) => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    clearPendingFretInput();
    if (beat.duration === duration && !beat.isEmpty) return;

    recordUndoSnapshot('Change duration');
    beat.duration = duration;
    beat.isEmpty = false;
    rerenderEditedNote(beat.voice.bar.index);
  }, [clearPendingFretInput, recordUndoSnapshot, rerenderEditedNote]);

  const stepBeatDuration = useCallback((stepDirection: -1 | 1) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;

    const currentIndex = DURATION_OPTIONS.findIndex(option => option.duration === beat.duration);
    const baseIndex = currentIndex >= 0 ? currentIndex : 2; // Quarter fallback
    // Index 0 = Whole (longest), last index = 64th (shortest)
    const nextIndex = Math.max(0, Math.min(DURATION_OPTIONS.length - 1, baseIndex - stepDirection));
    if (nextIndex === currentIndex && !beat.isEmpty) return;

    updateBeatDuration(DURATION_OPTIONS[nextIndex].duration);
  }, [updateBeatDuration]);

  const toggleBeatDots = useCallback((dotCount: 1 | 2) => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    clearPendingFretInput();

    recordUndoSnapshot('Toggle dotted duration');
    beat.dots = beat.dots === dotCount ? 0 : dotCount;
    beat.isEmpty = false;
    rerenderEditedNote(beat.voice.bar.index);
  }, [clearPendingFretInput, recordUndoSnapshot, rerenderEditedNote]);

  const toggleBeatTriplet = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    clearPendingFretInput();

    recordUndoSnapshot('Toggle triplet');
    const isCurrentlyTriplet = beat.tupletNumerator === 3 && beat.tupletDenominator === 2;
    if (isCurrentlyTriplet) {
      beat.tupletNumerator = -1;
      beat.tupletDenominator = -1;
    } else {
      beat.tupletNumerator = 3;
      beat.tupletDenominator = 2;
    }
    syncVoiceBeatMetadata(beat.voice);
    beat.isEmpty = false;
    rerenderEditedNote(beat.voice.bar.index);
  }, [clearPendingFretInput, recordUndoSnapshot, rerenderEditedNote]);

  const convertBeatToRest = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    clearPendingFretInput();

    if (beat.notes.length === 0 && !beat.isEmpty && !beat.deadSlapped) {
      return;
    }

    recordUndoSnapshot('Convert to rest');
    syncSelectedElementStyles(null, null, { render: false });
    for (const existingNote of [...beat.notes]) {
      clearNoteLinks(existingNote);
      beat.removeNote(existingNote);
    }
    beat.deadSlapped = false;
    beat.isEmpty = false;
    selectedNoteRef.current = null;
    selectedBeatRef.current = beat;
    setFretDraft(null);
    rerenderEditedNote(beat.voice.bar.index);
  }, [clearPendingFretInput, recordUndoSnapshot, rerenderEditedNote, syncSelectedElementStyles]);

  const insertRestBeat = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    clearPendingFretInput();

    recordUndoSnapshot('Insert rest');
    const voice = beat.voice;
    const newBeat = new alphaTab.model.Beat();
    newBeat.duration = beat.duration === alphaTab.model.Duration.Whole
      ? alphaTab.model.Duration.Quarter
      : beat.duration;
    newBeat.isEmpty = false;
    newBeat.dynamics = beat.dynamics;

    voice.insertBeat(beat, newBeat);
    syncVoiceBeatMetadata(voice);

    const staff = voice.bar.staff;
    const isEditableStringed = staff.isStringed && !staff.isPercussion && staff.tuning.length > 0;
    const targetString = isEditableStringed
      ? Math.max(1, Math.min(staff.tuning.length, selectedTabCellRef.current?.string ?? staff.tuning.length))
      : null;

    if (targetString !== null) {
      setSelectedTabCell({ beat: newBeat, string: targetString });
    } else {
      setSelectedTabCell(null);
    }
    selectedNoteRef.current = null;
    selectedBeatRef.current = newBeat;
    setFretDraft(null);

    rerenderEditedNote(voice.bar.index);
    onSeek(getBeatPlaybackTick(newBeat, stateRef.current.barTiming.barStartTicks), { scrollToCursor: false });
  }, [clearPendingFretInput, onSeek, recordUndoSnapshot, rerenderEditedNote, setSelectedTabCell]);

  const removeSelectedBeat = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    clearPendingFretInput();

    recordUndoSnapshot('Remove beat');
    const voice = beat.voice;
    if (voice.beats.length <= 1) {
      syncSelectedElementStyles(null, null, { render: false });
      for (const existingNote of [...beat.notes]) {
        clearNoteLinks(existingNote);
        beat.removeNote(existingNote);
      }
      beat.deadSlapped = false;
      beat.isEmpty = false;
      beat.duration = alphaTab.model.Duration.Whole;
      beat.dots = 0;
      beat.tupletNumerator = -1;
      beat.tupletDenominator = -1;
      beat.tupletGroup = null;
      selectedNoteRef.current = null;
      selectedBeatRef.current = beat;
      setFretDraft(null);
      rerenderEditedNote(voice.bar.index);
      return;
    }

    const beatIndex = voice.beats.indexOf(beat);
    if (beatIndex < 0) return;

    syncSelectedElementStyles(null, null, { render: false });
    for (const existingNote of [...beat.notes]) {
      clearNoteLinks(existingNote);
      beat.removeNote(existingNote);
    }

    voice.beats.splice(beatIndex, 1);
    syncVoiceBeatMetadata(voice);

    const nextBeat = voice.beats[Math.min(beatIndex, voice.beats.length - 1)];
    const staff = voice.bar.staff;
    const isEditableStringed = staff.isStringed && !staff.isPercussion && staff.tuning.length > 0;
    const targetString = isEditableStringed
      ? Math.max(1, Math.min(staff.tuning.length, selectedTabCellRef.current?.string ?? staff.tuning.length))
      : null;

    if (targetString !== null) {
      setSelectedTabCell({ beat: nextBeat, string: targetString });
      selectedNoteRef.current = nextBeat.notes.find(n => n.string === targetString) ?? null;
    } else {
      setSelectedTabCell(null);
      selectedNoteRef.current = nextBeat.notes[0] ?? null;
    }
    selectedBeatRef.current = nextBeat;
    setFretDraft(null);

    rerenderEditedNote(voice.bar.index);
    onSeek(getBeatPlaybackTick(nextBeat, stateRef.current.barTiming.barStartTicks), { scrollToCursor: false });
  }, [clearPendingFretInput, onSeek, recordUndoSnapshot, rerenderEditedNote, setSelectedTabCell, syncSelectedElementStyles]);

  const onTabCellSelect = useCallback((event: TabCellClickEvent) => {
    const clickedTrackIndex = event.beat.voice.bar.staff.track.index;
    const clickedBarIndex = event.beat.voice.bar.index;
    const activeLoopRange = stateRef.current.loopBarRange;
    if (
      activeLoopRange &&
      (clickedBarIndex < activeLoopRange.startBar || clickedBarIndex > activeLoopRange.endBar)
    ) {
      editorRef.current?.setLoopRange(null, false);
      setLoopBarRange(null);
      setIsLoopEnabled(false);
    }
    setFocusedTrackIndex(clickedTrackIndex);
    selectTabCell(event.beat, event.string, event.note);
    onSeek(getBeatPlaybackTick(event.beat, stateRef.current.barTiming.barStartTicks), { scrollToCursor: false });
  }, [onSeek, selectTabCell]);

  const moveTabCursorHorizontal = useCallback((direction: -1 | 1) => {
    const cell = selectedTabCellRef.current;
    if (!cell) return;

    const nextBeat = findAdjacentBeatInStaff(cell.beat, direction);
    if (!nextBeat) return;

    const stringCount = nextBeat.voice.bar.staff.tuning.length;
    const targetString = Math.max(1, Math.min(stringCount, cell.string));
    selectTabCell(nextBeat, targetString);
    onSeek(getBeatPlaybackTick(nextBeat, stateRef.current.barTiming.barStartTicks));
  }, [onSeek, selectTabCell]);

  const moveTabCursorVertical = useCallback((direction: -1 | 1) => {
    const cell = selectedTabCellRef.current;
    if (!cell) return;

    const stringCount = cell.beat.voice.bar.staff.tuning.length;
    if (stringCount <= 1) return;

    const nextString = Math.max(1, Math.min(stringCount, cell.string + direction));
    if (nextString === cell.string) return;

    selectTabCell(cell.beat, nextString);
  }, [selectTabCell]);

  const moveSelectedNoteBy = useCallback((offset: number) => {
    const note = selectedNoteRef.current;
    if (!note) return;

    const barStartTicks = stateRef.current.barTiming.barStartTicks;
    const track = note.beat.voice.bar.staff.track;
    const notesWithTicks: Array<{ note: alphaTab.model.Note; tick: number }> = [];

    for (const staff of track.staves) {
      for (const bar of staff.bars) {
        for (const voice of bar.voices) {
          for (const beat of voice.beats) {
            if (beat.notes.length === 0) continue;
            const tick = getBeatPlaybackTick(beat, barStartTicks);
            for (const candidate of beat.notes) {
              notesWithTicks.push({ note: candidate, tick });
            }
          }
        }
      }
    }

    notesWithTicks.sort((a, b) => {
      if (a.tick !== b.tick) return a.tick - b.tick;
      return a.note.index - b.note.index;
    });

    const currentIndex = notesWithTicks.findIndex(item => item.note === note);
    const nextItem = notesWithTicks[currentIndex + offset];
    if (!nextItem) return;

    setSelectedNote(nextItem.note);
    onSeek(nextItem.tick);
  }, [onSeek, setSelectedNote]);

  const handleStepNonStringBeat = useCallback((direction: -1 | 1) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    const nextBeat = findAdjacentBeatInStaff(beat, direction);
    if (!nextBeat) return;
    selectTabCell(nextBeat, null);
    onSeek(getBeatPlaybackTick(nextBeat, stateRef.current.barTiming.barStartTicks));
  }, [onSeek, selectTabCell]);

  const handleCopyBeat = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    const data = createBeatClipboard(beat);
    clipboardRef.current = data;
    setClipboard(data);
  }, []);

  const handleCutBeat = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    const data = createBeatClipboard(beat);
    clipboardRef.current = data;
    setClipboard(data);
    convertBeatToRest();
  }, [convertBeatToRest]);

  const handleCopyBar = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const activeBeat = selectedBeatRef.current;
    const targetTrack =
      (activeBeat ? activeBeat.voice.bar.staff.track : null) ??
      curScore.tracks.find(t => t.index === stateRef.current.focusedTrackIndex) ??
      curScore.tracks.find(t => stateRef.current.activeTracks.includes(t.index)) ??
      curScore.tracks[0];
    const barIdx = activeBeat ? activeBeat.voice.bar.index : stateRef.current.currentBarIndex;
    const bar = targetTrack?.staves[0]?.bars[barIdx] ?? null;
    if (!bar) return;

    const data = createBarClipboard(bar);
    clipboardRef.current = data;
    setClipboard(data);
  }, []);

  const handlePaste = useCallback(() => {
    const data = clipboardRef.current;
    const api = editorRef.current?.api;
    const curScore = stateRef.current.score;
    if (!data || !api || !curScore) return;

    if (data.kind === 'beat') {
      const targetBeat = selectedBeatRef.current;
      if (!targetBeat) return;
      recordUndoSnapshot('Paste beat');
      syncSelectedElementStyles(null, null, { render: false });
      applyClipboardBeatToTarget(data.beat, targetBeat, clearNoteLinks);
      const staff = targetBeat.voice.bar.staff;
      const cellStr = selectedTabCellRef.current?.string ?? null;
      if (staff.isStringed && !staff.isPercussion && cellStr !== null) {
        selectedNoteRef.current = targetBeat.notes.find(n => n.string === cellStr) ?? targetBeat.notes[0] ?? null;
      } else {
        selectedNoteRef.current = targetBeat.notes[0] ?? null;
      }
      selectedBeatRef.current = targetBeat;
      setFretDraft(null);
      rerenderEditedNote(targetBeat.voice.bar.index);
      return;
    }

    // Paste bar
    const activeBeat = selectedBeatRef.current;
    const targetTrack =
      (activeBeat ? activeBeat.voice.bar.staff.track : null) ??
      curScore.tracks.find(t => t.index === stateRef.current.focusedTrackIndex) ??
      curScore.tracks.find(t => stateRef.current.activeTracks.includes(t.index)) ??
      curScore.tracks[0];
    const barIdx = activeBeat ? activeBeat.voice.bar.index : stateRef.current.currentBarIndex;
    const targetBar = targetTrack?.staves[0]?.bars[barIdx] ?? null;
    if (!targetBar) return;

    recordUndoSnapshot('Paste bar');
    syncSelectedElementStyles(null, null, { render: false });
    const firstBeat = applyClipboardBarToTarget(data.beats, targetBar, clearNoteLinks);
    const staff = targetBar.staff;
    const isEditableStringed = staff.isStringed && !staff.isPercussion && staff.tuning.length > 0;
    const targetStr = isEditableStringed
      ? Math.max(1, Math.min(staff.tuning.length, selectedTabCellRef.current?.string ?? staff.tuning.length))
      : null;

    if (firstBeat && targetStr !== null) {
      setSelectedTabCell({ beat: firstBeat, string: targetStr });
      selectedNoteRef.current = firstBeat.notes.find(n => n.string === targetStr) ?? null;
      selectedBeatRef.current = firstBeat;
    } else {
      setSelectedTabCell(null);
      selectedNoteRef.current = firstBeat?.notes[0] ?? null;
      selectedBeatRef.current = firstBeat;
    }
    setFretDraft(null);
    rerenderEditedNote(targetBar.index);
  }, [recordUndoSnapshot, rerenderEditedNote, setSelectedTabCell, syncSelectedElementStyles]);

  const handleLoopBarRangeChange = useCallback((
    range: { startBar: number; endBar: number } | null,
    enableLoop?: boolean
  ) => {
    if (!range && enableLoop === false) {
      editorRef.current?.setLoopRange(null, false);
    }
    setLoopBarRange(prev => {
      if (!range) return null;
      if (prev && prev.startBar === range.startBar && prev.endBar === range.endBar) {
        return prev;
      }
      return range;
    });
    if (enableLoop !== undefined) {
      setIsLoopEnabled(enableLoop);
    }
    if (range && enableLoop) {
      const startTick = stateRef.current.barTiming.barStartTicks[range.startBar] ?? 0;
      const endBar = range.endBar;
      const endTick = endBar + 1 < stateRef.current.barTiming.barStartTicks.length
        ? stateRef.current.barTiming.barStartTicks[endBar + 1]
        : stateRef.current.barTiming.totalTicks;
      if (currentTickRef.current < startTick || currentTickRef.current >= endTick) {
        onSeek(startTick, { scrollToCursor: false });
      }
    }
  }, [onSeek]);

  const toggleLoop = useCallback(() => {
    if (!stateRef.current.score) return;
    setIsLoopEnabled(prev => !prev);
  }, []);

  const setLoopStartAtCurrent = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore || curScore.masterBars.length === 0) return;
    const barIdx = selectedBeatRef.current
      ? selectedBeatRef.current.voice.bar.index
      : findBarIndexAtTick(stateRef.current.barTiming.barStartTicks, currentTickRef.current);
    setLoopBarRange(prev => {
      const nextEnd = prev ? Math.max(barIdx, prev.endBar) : Math.min(curScore.masterBars.length - 1, barIdx + 3);
      return { startBar: barIdx, endBar: nextEnd };
    });
    setIsLoopEnabled(true);
  }, []);

  const setLoopEndAtCurrent = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore || curScore.masterBars.length === 0) return;
    const barIdx = selectedBeatRef.current
      ? selectedBeatRef.current.voice.bar.index
      : findBarIndexAtTick(stateRef.current.barTiming.barStartTicks, currentTickRef.current);
    setLoopBarRange(prev => {
      const nextStart = prev ? Math.min(prev.startBar, barIdx) : 0;
      return { startBar: nextStart, endBar: barIdx };
    });
    setIsLoopEnabled(true);
  }, []);

  const loopCurrentBar = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore || curScore.masterBars.length === 0) return;
    const barIdx = selectedBeatRef.current
      ? selectedBeatRef.current.voice.bar.index
      : findBarIndexAtTick(stateRef.current.barTiming.barStartTicks, currentTickRef.current);
    handleLoopBarRangeChange({ startBar: barIdx, endBar: barIdx }, true);
  }, [handleLoopBarRangeChange]);

  const clearLoop = useCallback(() => {
    setLoopBarRange(null);
    setIsLoopEnabled(false);
  }, []);

  const handleSheetPlaybackRangeSelected = useCallback((range: { startTick: number; endTick: number } | null) => {
    if (!range) {
      if (stateRef.current.loopBarRange !== null) {
        editorRef.current?.setLoopRange(null, false);
        setLoopBarRange(null);
        setIsLoopEnabled(false);
      }
      return;
    }
    if (stateRef.current.barTiming.barStartTicks.length === 0) return;
    const { barStartTicks } = stateRef.current.barTiming;
    const startBar = findBarIndexAtTick(barStartTicks, range.startTick);
    const endBar = Math.max(startBar, findBarIndexAtTick(barStartTicks, Math.max(range.startTick, range.endTick - 1)));
    setLoopBarRange(prev => (
      prev && prev.startBar === startBar && prev.endBar === endBar
        ? prev
        : { startBar, endBar }
    ));
    setIsLoopEnabled(true);
  }, []);

  const applyPlaybackSpeedPercent = useCallback((percent: number) => {
    const speed = Math.max(0.25, Math.min(2.5, percent / 100));
    setPlaybackSpeed(speed);
    setTempoDraft(null);
    editorRef.current?.setPlaybackSpeed(speed);
    const fileBpm = getFileTempoAtTick(currentTickRef.current);
    setPlaybackTempo(Math.round(fileBpm * speed));
  }, [getFileTempoAtTick]);

  const handleUpdateSpeedTrainer = useCallback((patch: Partial<SpeedTrainerState>) => {
    setSpeedTrainer(prev => {
      const next: SpeedTrainerState = { ...prev, ...patch };
      if (patch.enabled === true && !prev.enabled) {
        next.currentPercent = next.startPercent;
        next.completedLoopsInStep = 0;
        setIsLoopEnabled(true);
        applyPlaybackSpeedPercent(next.startPercent);
      } else if (patch.startPercent !== undefined && next.enabled && prev.currentPercent < patch.startPercent) {
        next.currentPercent = patch.startPercent;
        applyPlaybackSpeedPercent(patch.startPercent);
      }
      return next;
    });
  }, [applyPlaybackSpeedPercent]);

  const restartSpeedTrainer = useCallback(() => {
    const { speedTrainer: curTrainer, effectiveLoopTicks: curLoopTicks } = stateRef.current;
    setSpeedTrainer(prev => ({
      ...prev,
      enabled: true,
      currentPercent: prev.startPercent,
      completedLoopsInStep: 0
    }));
    setIsLoopEnabled(true);
    applyPlaybackSpeedPercent(curTrainer.startPercent);
    onSeek(curLoopTicks ? curLoopTicks.startTick : 0, { scrollToCursor: false });
  }, [applyPlaybackSpeedPercent, onSeek]);

  const advanceSpeedTrainerOnLoopWrap = useCallback(() => {
    if (!stateRef.current.isLoopEnabled) return;
    setSpeedTrainer(prev => {
      if (!prev.enabled) return prev;
      const nextCount = prev.completedLoopsInStep + 1;
      if (nextCount < prev.loopsPerStep) {
        return { ...prev, completedLoopsInStep: nextCount };
      }
      if (prev.currentPercent >= prev.targetPercent) {
        return { ...prev, completedLoopsInStep: 0 };
      }
      const nextPercent = Math.min(prev.targetPercent, prev.currentPercent + prev.stepPercent);
      applyPlaybackSpeedPercent(nextPercent);
      return {
        ...prev,
        currentPercent: nextPercent,
        completedLoopsInStep: 0
      };
    });
  }, [applyPlaybackSpeedPercent]);

  useLayoutEffect(() => {
    advanceSpeedTrainerOnLoopWrapRef.current = advanceSpeedTrainerOnLoopWrap;
  }, [advanceSpeedTrainerOnLoopWrap]);

  // Initialize StudioAudioEngine once for the lifetime of the app
  useEffect(() => {
    const engine = new StudioAudioEngine({
      onTimeUpdate: (timeMs) => {
        editorRef.current?.updateExternalMediaPosition(timeMs);
      },
      onPlaybackEnded: () => {
        editorRef.current?.stop();
      },
      onLoopWrapped: () => {
        advanceSpeedTrainerOnLoopWrapRef.current();
      }
    });
    studioEngineRef.current = engine;
    const unsubscribe = engine.subscribe(nextSnap => {
      setStudioSnapshot(nextSnap);
    });
    return () => {
      unsubscribe();
      engine.dispose();
      studioEngineRef.current = null;
    };
  }, []);

  // Switch alphaTab between Classic MIDI synthesizer and ExternalMedia Studio playback
  useEffect(() => {
    const engine = studioEngineRef.current;
    if (!engine) return;
    editorRef.current?.setAudioPlaybackMode(studioSnapshot.playbackMode, engine.player);
  }, [studioSnapshot.playbackMode]);

  // Keep HybridStemPlayer mixer & practice settings in sync with React state
  useEffect(() => {
    studioEngineRef.current?.setTrackSettings(trackSettings);
  }, [trackSettings]);

  useEffect(() => {
    studioEngineRef.current?.setPlaybackRate(playbackSpeed);
  }, [playbackSpeed]);

  useEffect(() => {
    studioEngineRef.current?.setMasterVolume(masterVolumePercent / 100);
  }, [masterVolumePercent]);

  useEffect(() => {
    studioEngineRef.current?.player.setGlobalTranspose(globalTransposeSemitones);
  }, [globalTransposeSemitones]);

  useEffect(() => {
    studioEngineRef.current?.player.setMetronomeVolume(isMetronomeEnabled ? 1 : 0);
  }, [isMetronomeEnabled]);

  useEffect(() => {
    studioEngineRef.current?.player.setCountInVolume(isCountInEnabled ? 1 : 0);
  }, [isCountInEnabled]);

  useEffect(() => {
    const engine = studioEngineRef.current;
    if (!engine) return;
    const ctx = engine.getCompiledContext();
    if (isLoopEnabled && effectiveLoopTicks && ctx) {
      const startMs = ctx.converter.tickToSec(effectiveLoopTicks.startTick) * 1000;
      const endMs = ctx.converter.tickToSec(effectiveLoopTicks.endTick) * 1000;
      engine.player.setLoopRangeMs(startMs, endMs, endMs > startMs);
    } else if (isLoopEnabled && ctx) {
      engine.player.setLoopRangeMs(0, ctx.timeline.durationSec * 1000, ctx.timeline.durationSec > 0);
    } else {
      engine.player.setLoopRangeMs(0, 0, false);
    }
  }, [isLoopEnabled, effectiveLoopTicks, studioSnapshot.playbackMode]);

  // Debounced staleness detection whenever notes, tuning, bars, or tempo are edited
  useEffect(() => {
    if (scoreEditRevision === 0) return;
    const timer = window.setTimeout(() => {
      studioEngineRef.current?.refreshAfterScoreEdit();
    }, 320);
    return () => window.clearTimeout(timer);
  }, [scoreEditRevision]);

  const executeStudioEngineAction = useCallback((action: 'activate-studio' | 'render-all') => {
    const engine = studioEngineRef.current;
    if (!engine || !stateRef.current.score) return;

    if (action === 'render-all') {
      engine.queueRenderAllTracks(stateRef.current.trackOrder);
      showToast('Generating Studio Engine tracks…', 'info', 3000);
      return;
    }

    const snap = engine.getSnapshot();
    if (!snap.hasAnyRenderedStem) {
      engine.queueRenderAllTracks(stateRef.current.trackOrder);
      showToast('Generating Studio Engine tracks…', 'info', 3000);
      return;
    }
    void engine.setPlaybackMode('studio');
  }, [showToast]);

  const handleSetAudioPlaybackMode = useCallback((mode: AudioPlaybackMode) => {
    const engine = studioEngineRef.current;
    if (!engine || !stateRef.current.score) return;
    if (mode === 'classic') {
      void engine.setPlaybackMode('classic');
      return;
    }
    const snap = engine.getSnapshot();
    if (snap.playbackMode === 'studio') return;
    if (snap.hasAnyRenderedStem) {
      void engine.setPlaybackMode('studio');
      return;
    }
    if (snap.isRenderingAny) return;

    if (!isStudioWarningDismissed) {
      setStudioWarningDontShowAgain(false);
      setPendingStudioWarningAction('activate-studio');
      return;
    }
    executeStudioEngineAction('activate-studio');
  }, [executeStudioEngineAction, isStudioWarningDismissed]);

  const handleConfirmStudioWarning = useCallback(() => {
    const action = pendingStudioWarningAction;
    if (studioWarningDontShowAgain) {
      setIsStudioWarningDismissed(true);
      try {
        window.localStorage.setItem('tabengine:studio-warning-dismissed', '1');
      } catch {
        // Ignore storage failures
      }
    }
    setPendingStudioWarningAction(null);
    if (action) {
      executeStudioEngineAction(action);
    }
  }, [executeStudioEngineAction, pendingStudioWarningAction, studioWarningDontShowAgain]);

  const handleStudioWarningDialogClose = useCallback(() => {
    setPendingStudioWarningAction(null);
  }, []);

  const handleSelectTrackTonePreset = useCallback((trackIndex: number, presetId: string) => {
    studioEngineRef.current?.setTrackTonePreset(trackIndex, presetId);
  }, []);

  const handleRenderSingleTrack = useCallback((trackIndex: number, presetId: string) => {
    studioEngineRef.current?.queueTrackRender(trackIndex, presetId);
  }, []);

  const handleCancelTrackRender = useCallback((trackIndex: number) => {
    studioEngineRef.current?.cancelTrackRender(trackIndex);
  }, []);

  const handleRenderAllTracks = useCallback(() => {
    const engine = studioEngineRef.current;
    if (!engine || !stateRef.current.score) return;
    const snap = engine.getSnapshot();
    if (snap.isRenderingAny || (snap.allTracksRendered && snap.staleTrackCount === 0)) return;

    if (!isStudioWarningDismissed) {
      setStudioWarningDontShowAgain(false);
      setPendingStudioWarningAction('render-all');
      return;
    }
    executeStudioEngineAction('render-all');
  }, [executeStudioEngineAction, isStudioWarningDismissed]);

  const handleCancelAllRenders = useCallback(() => {
    studioEngineRef.current?.cancelAllRenders();
  }, []);

  const handleSaveStudioBundle = useCallback(async () => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    const engine = studioEngineRef.current;
    if (!curScore || !api || !engine || isSaving) return;

    setIsSaving(true);
    try {
      const baseName = sanitizeFileBaseName(curScore.title || 'untitled-tab');
      const gpBytes = exportScoreToGp7(curScore, api.settings, temporarilyStripSelectionStyles);
      const { bytes, stemCount } = await engine.exportStudioBundle(gpBytes);
      const result = await saveBytesToDisk(
        bytes,
        `${baseName}${TABENGINE_BUNDLE_EXTENSION}`,
        TABENGINE_BUNDLE_MIME,
        {
          useFilePicker: true,
          pickerDescription: 'Tab Engine Studio Bundle (.tabengine)',
          extension: TABENGINE_BUNDLE_EXTENSION
        }
      );
      if (result.status === 'saved') {
        const msg =
          stemCount > 0
            ? `Saved ${result.fileName} (${stemCount} rendered track${stemCount === 1 ? '' : 's'})`
            : `Saved ${result.fileName}`;
        showExportNotice(msg);
        showToast(msg, 'info', 3200);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save Studio Bundle.';
      showExportNotice(msg);
      showToast(msg, 'error', 4800);
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, showExportNotice, showToast, temporarilyStripSelectionStyles]);

  const handleExportMixdown = useCallback(async (format: 'ogg' | 'wav') => {
    const curScore = stateRef.current.score;
    const engine = studioEngineRef.current;
    if (!curScore || !engine || isSaving) return;

    setIsSaving(true);
    try {
      const baseName = sanitizeFileBaseName(curScore.title || 'untitled-tab');
      const { bytes, mimeType, extension } = await engine.exportMixdownAudio(format);
      const result = await saveBytesToDisk(bytes, `${baseName} (Studio Mix)${extension}`, mimeType, {
        useFilePicker: true,
        pickerDescription: format === 'wav' ? 'WAV Audio (.wav)' : 'Ogg Opus Audio (.ogg)',
        extension
      });
      if (result.status === 'saved') {
        const msg = `Exported ${result.fileName}`;
        showExportNotice(msg);
        showToast(msg, 'info', 3000);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to export Studio audio mixdown.';
      showExportNotice(msg);
      showToast(msg, 'error', 4800);
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, showExportNotice, showToast]);

  const handleMasterVolumeChange = useCallback((percent: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    setMasterVolumePercent(clamped);
    editorRef.current?.setMasterVolume(clamped / 100);
  }, []);

  const handleGlobalTransposeChange = useCallback((semitones: number) => {
    const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
    setGlobalTransposeSemitones(clamped);
    editorRef.current?.setGlobalTranspose(clamped);
  }, []);

  const handleActiveBeatsChanged = useCallback((beats: alphaTab.model.Beat[]) => {
    fretboardRef.current?.updatePlaybackBeats(beats);
    keyboardRef.current?.updatePlaybackBeats(beats);
    drumKitRef.current?.updatePlaybackBeats(beats);
  }, []);

  const handleFretboardClick = useCallback((alphaTabString: number, fret: number) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    const staff = beat.voice.bar.staff;
    if (!staff.isStringed || staff.isPercussion) return;

    selectTabCell(beat, alphaTabString, null, { render: false });
    const existing = beat.notes.find(n => n.string === alphaTabString) ?? null;
    if (existing && !existing.isDead && existing.fret === fret) {
      deleteNoteAtSelectedCell();
    } else {
      applyFretToSelectedCell(fret, false);
    }
  }, [applyFretToSelectedCell, deleteNoteAtSelectedCell, selectTabCell]);

  const handleSaveGp = useCallback(async (forceSaveAs = false) => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api || isSaving) return;

    setIsSaving(true);
    try {
      const baseName = sanitizeFileBaseName(curScore.title || 'untitled-tab');
      const activeSong = playlist.find(item => item.id === activePlaylistId);
      const suggestedFileName = activeSong?.fileName && /\.gp$/i.test(activeSong.fileName)
        ? activeSong.fileName
        : `${baseName}.gp`;
      const existingHandle = activePlaylistId ? fileHandleMapRef.current.get(activePlaylistId) ?? null : null;

      const gpBytes = exportScoreToGp7(curScore, api.settings, temporarilyStripSelectionStyles);
      const result = await saveBytesToDisk(gpBytes, suggestedFileName, 'application/octet-stream', {
        useFilePicker: forceSaveAs,
        existingHandle,
        pickerDescription: 'Guitar Pro 7/8 Score (.gp)',
        extension: '.gp'
      });

      if (result.status === 'saved') {
        if (activePlaylistId && result.handle) {
          fileHandleMapRef.current.set(activePlaylistId, result.handle);
        }
        savedUndoDepthRef.current = undoStackRef.current.length;
        setHasUnsavedChanges(false);
        setLastSavedAt(Date.now());
        if (activePlaylistId) {
          const savedBuffer = gpBytes.buffer.slice(
            gpBytes.byteOffset,
            gpBytes.byteOffset + gpBytes.byteLength
          ) as ArrayBuffer;
          setPlaylist(prev => prev.map(item => (
            item.id === activePlaylistId
              ? { ...item, source: savedBuffer, isDirty: false, fileName: result.fileName }
              : item
          )));
        }
        const msg = `Saved ${result.fileName}`;
        showExportNotice(msg);
        showToast(msg, 'info', 2800);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to save Guitar Pro file.';
      showExportNotice(msg);
      showToast(msg, 'error', 4800);
    } finally {
      setIsSaving(false);
    }
  }, [activePlaylistId, isSaving, playlist, showExportNotice, showToast, temporarilyStripSelectionStyles]);

  const handleExportMidi = useCallback(async () => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api || isSaving) return;

    setIsSaving(true);
    try {
      const baseName = sanitizeFileBaseName(curScore.title || 'untitled-tab');
      const midiBytes = exportScoreToMidi(curScore, api.settings, temporarilyStripSelectionStyles);
      const result = await saveBytesToDisk(midiBytes, `${baseName}.mid`, 'audio/midi', {
        pickerDescription: 'MIDI File (.mid)',
        extension: '.mid'
      });
      if (result.status === 'saved') {
        const msg = `Exported ${result.fileName}`;
        showExportNotice(msg);
        showToast(msg, 'info', 2800);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to export MIDI.';
      showExportNotice(msg);
      showToast(msg, 'error', 4800);
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, showExportNotice, showToast, temporarilyStripSelectionStyles]);

  const handleExportAlphaTex = useCallback(async () => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api || isSaving) return;

    setIsSaving(true);
    try {
      const baseName = sanitizeFileBaseName(curScore.title || 'untitled-tab');
      const texString = exportScoreToAlphaTex(curScore, api.settings, temporarilyStripSelectionStyles);
      const result = await saveBytesToDisk(texString, `${baseName}.atex`, 'text/plain;charset=utf-8', {
        pickerDescription: 'AlphaTex File (.atex)',
        extension: '.atex'
      });
      if (result.status === 'saved') {
        const msg = `Exported ${result.fileName}`;
        showExportNotice(msg);
        showToast(msg, 'info', 2800);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to export AlphaTex.';
      showExportNotice(msg);
      showToast(msg, 'error', 4800);
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, showExportNotice, showToast, temporarilyStripSelectionStyles]);

  const handlePrintPdf = useCallback(() => {
    const api = editorRef.current?.api;
    if (!api || !stateRef.current.score) return;
    const restoreStyles = temporarilyStripSelectionStyles();
    try {
      api.print();
    } finally {
      window.setTimeout(() => restoreStyles(), 250);
    }
  }, [temporarilyStripSelectionStyles]);

  const handleCreateBlankSong = useCallback((options: Omit<BlankScoreOptions, 'showStandardNotation' | 'showTablature'>) => {
    const blankScore = createBlankScore(
      {
        ...options,
        showStandardNotation: stateRef.current.showStandardNotation,
        showTablature: stateRef.current.showTablature
      },
      editorRef.current?.api?.settings
    );
    loadScoreSource(blankScore, {
      fallbackTitle: options.title,
      markDirty: true
    });
    showToast(`Created "${options.title}"`, 'info', 2600);
  }, [loadScoreSource, showToast]);

  // Bind global keyboard shortcuts once on mount
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        deleteTrackDialogRef.current?.open ||
        addTrackDialogRef.current?.open ||
        studioWarningDialogRef.current?.open ||
        isNewSongDialogOpen ||
        isTunerDialogOpen
      ) {
        return;
      }
      if (isTypingTarget(e.target)) return;

      const isMod = e.ctrlKey || e.metaKey;
      if (isMod && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 's') {
          if (stateRef.current.score) {
            e.preventDefault();
            void handleSaveGp(e.shiftKey);
          }
          return;
        }
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (lower === 'c') {
          if (e.shiftKey) {
            e.preventDefault();
            handleCopyBar();
            return;
          }
          if (selectedBeatRef.current) {
            e.preventDefault();
            handleCopyBeat();
            return;
          }
        }
        if (lower === 'x' && !e.shiftKey && selectedBeatRef.current) {
          e.preventDefault();
          handleCutBeat();
          return;
        }
        if (lower === 'v' && !e.shiftKey && clipboardRef.current) {
          e.preventDefault();
          handlePaste();
          return;
        }
      }

      if (e.code === 'Space') {
        if (!stateRef.current.score) return;
        e.preventDefault();
        editorRef.current?.playPause();
        return;
      }

      if (stateRef.current.appView !== 'main') return;

      if (!isMod && !e.altKey) {
        if (e.key === 'l' || e.key === 'L') {
          if (stateRef.current.score) {
            e.preventDefault();
            toggleLoop();
            return;
          }
        }
        if (e.key === '[') {
          if (stateRef.current.score) {
            e.preventDefault();
            setLoopStartAtCurrent();
            return;
          }
        }
        if (e.key === ']') {
          if (stateRef.current.score) {
            e.preventDefault();
            setLoopEndAtCurrent();
            return;
          }
        }
        if (e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          setShowFretboard(v => !v);
          return;
        }
      }

      const cell = selectedTabCellRef.current;
      if (cell && stateRef.current.activeTracks.includes(cell.beat.voice.bar.staff.track.index)) {
        if (e.code === 'ArrowUp') {
          e.preventDefault();
          moveTabCursorVertical(1);
          return;
        }

        if (e.code === 'ArrowDown') {
          e.preventDefault();
          moveTabCursorVertical(-1);
          return;
        }

        if (e.code === 'ArrowLeft') {
          e.preventDefault();
          moveTabCursorHorizontal(-1);
          return;
        }

        if (e.code === 'ArrowRight') {
          e.preventDefault();
          moveTabCursorHorizontal(1);
          return;
        }

        if (e.key === 'Escape') {
          if (pendingFretInputRef.current) {
            clearPendingFretInput();
          } else {
            selectTabCell(null, null);
          }
          return;
        }

        if (e.key === 'Backspace' || e.key === 'Delete') {
          e.preventDefault();
          clearPendingFretInput();
          deleteNoteAtSelectedCell();
          return;
        }

        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          if (/^[0-9]$/.test(e.key)) {
            e.preventDefault();
            const digit = parseInt(e.key, 10);
            const pending = pendingFretInputRef.current;

            if (pending && pending.beat === cell.beat && pending.string === cell.string) {
              const combined = pending.digit * 10 + digit;
              clearPendingFretInput();
              if (combined >= MIN_FRET && combined <= MAX_FRET) {
                applyFretToSelectedCell(combined, false);
                return;
              }
            } else {
              clearPendingFretInput();
            }

            applyFretToSelectedCell(digit, false);

            if (digit === 1 || digit === 2) {
              const timerId = window.setTimeout(() => {
                pendingFretInputRef.current = null;
                setIsMultiDigitPending(false);
              }, FRET_MULTI_DIGIT_WINDOW_MS);
              pendingFretInputRef.current = {
                digit,
                beat: cell.beat,
                string: cell.string,
                timerId
              };
              setIsMultiDigitPending(true);
            }
            return;
          }

          if (e.key === 'x' || e.key === 'X') {
            e.preventDefault();
            clearPendingFretInput();
            applyFretToSelectedCell(0, true);
            return;
          }
        }
      }

      const activeBeat = selectedBeatRef.current;
      if (
        activeBeat &&
        stateRef.current.activeTracks.includes(activeBeat.voice.bar.staff.track.index) &&
        !e.ctrlKey && !e.metaKey && !e.altKey
      ) {
        if (e.key === 'r' || e.key === 'R') {
          e.preventDefault();
          convertBeatToRest();
          return;
        }

        if (e.key === '.') {
          e.preventDefault();
          toggleBeatDots(1);
          return;
        }

        if (e.key === '-' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          stepBeatDuration(-1);
          return;
        }

        if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') {
          e.preventDefault();
          stepBeatDuration(1);
          return;
        }

        if (e.key === 'Escape' && !cell) {
          selectTabCell(null, null);
          return;
        }

        if (!cell && e.code === 'ArrowLeft') {
          e.preventDefault();
          handleStepNonStringBeat(-1);
          return;
        }

        if (!cell && e.code === 'ArrowRight') {
          e.preventDefault();
          handleStepNonStringBeat(1);
          return;
        }
      }

      if (e.code === 'ArrowLeft' && selectedNoteRef.current) {
        e.preventDefault();
        moveSelectedNoteBy(-1);
        return;
      }

      if (e.code === 'ArrowRight' && selectedNoteRef.current) {
        e.preventDefault();
        moveSelectedNoteBy(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    applyFretToSelectedCell,
    clearPendingFretInput,
    convertBeatToRest,
    deleteNoteAtSelectedCell,
    handleCopyBar,
    handleCopyBeat,
    handleCutBeat,
    handlePaste,
    handleRedo,
    handleSaveGp,
    handleStepNonStringBeat,
    handleUndo,
    isNewSongDialogOpen,
    isTunerDialogOpen,
    moveSelectedNoteBy,
    moveTabCursorHorizontal,
    moveTabCursorVertical,
    selectTabCell,
    setLoopEndAtCurrent,
    setLoopStartAtCurrent,
    stepBeatDuration,
    toggleBeatDots,
    toggleLoop
  ]);

  const onPositionChanged = useCallback((args: alphaTab.synth.PositionChangedEventArgs) => {
    currentTickRef.current = args.currentTick;
    timelineRef.current?.updateTick(args.currentTick);

    const { barTiming: curBarTiming } = stateRef.current;
    if (curBarTiming.barStartTicks.length > 0) {
      const nextBar = findBarIndexAtTick(curBarTiming.barStartTicks, args.currentTick);
      setCurrentBarIndex(prev => (prev === nextBar ? prev : nextBar));
    }

    updateTimeReadoutDom(args.currentTime, args.endTime);

    const nextTempo = Math.round(args.modifiedTempo || args.originalTempo || stateRef.current.score?.tempo || 100);
    setPlaybackTempo(prev => (prev === nextTempo ? prev : nextTempo));
  }, [updateTimeReadoutDom]);

  const seekToSongStart = useCallback(() => {
    onSeek(0);
  }, [onSeek]);

  const seekByBars = useCallback((barOffset: number) => {
    const { barStartTicks } = stateRef.current.barTiming;
    if (barStartTicks.length === 0) return;

    const curBarIndex = findBarIndexAtTick(barStartTicks, currentTickRef.current);
    const nextBarIndex = Math.max(0, Math.min(barStartTicks.length - 1, curBarIndex + barOffset));
    onSeek(barStartTicks[nextBarIndex]);
  }, [onSeek]);

  const handleRewindBar = useCallback(() => {
    seekByBars(-1);
  }, [seekByBars]);

  const handleForwardBar = useCallback(() => {
    seekByBars(1);
  }, [seekByBars]);

  const handlePlayPause = useCallback(() => {
    editorRef.current?.playPause();
  }, []);

  const handleStop = useCallback(() => {
    editorRef.current?.stop();
  }, []);

  const handleUpdateLoopBars = useCallback((startBar: number, endBar: number) => {
    handleLoopBarRangeChange({ startBar, endBar }, true);
  }, [handleLoopBarRangeChange]);

  const handleToggleFretboard = useCallback(() => {
    setShowFretboard(v => !v);
  }, []);

  const handleCloseFretboard = useCallback(() => {
    setShowFretboard(false);
  }, []);

  const handleTrackSettingsChange = useCallback((trackIndex: number, settings: Partial<TrackSettings>) => {
    setTrackSettings(prev => {
      const current = prev[trackIndex] || DEFAULT_TRACK_SETTINGS;
      return { ...prev, [trackIndex]: { ...current, ...settings } };
    });

    const currentScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!currentScore || !api) return;

    const track = currentScore.tracks.find(t => t.index === trackIndex);
    if (!track) return;

    if (settings.volume !== undefined) {
      const clampedVol = Math.max(0, Math.min(MAX_TRACK_VOLUME, settings.volume));
      track.playbackInfo.volume = clampedVol;
      api.changeTrackVolume([track], clampedVol / MAX_TRACK_VOLUME);
    }
    if (settings.mute !== undefined) {
      track.playbackInfo.isMute = settings.mute;
      api.changeTrackMute([track], settings.mute);
    }
    if (settings.solo !== undefined) {
      track.playbackInfo.isSolo = settings.solo;
      api.changeTrackSolo([track], settings.solo);
    }
    if (settings.pan !== undefined) {
      track.playbackInfo.balance = panToBalance(settings.pan);
      if (!stateRef.current.isPlaying) {
        if (panReloadTimerRef.current !== null) {
          window.clearTimeout(panReloadTimerRef.current);
        }
        panReloadTimerRef.current = window.setTimeout(() => {
          panReloadTimerRef.current = null;
          if (!stateRef.current.isPlaying) {
            editorRef.current?.reloadMidi(true);
          }
        }, 250);
      }
    }
  }, []);

  const toggleTrack = useCallback((trackIndex: number) => {
    const { selectionMode: curMode, activeTracks: curActive, orderedTracks: curOrdered, score: curScore } = stateRef.current;
    let newTracks: number[];
    if (curMode === 'single') {
      newTracks = [trackIndex];
    } else if (curActive.includes(trackIndex)) {
      newTracks = curActive.filter(i => i !== trackIndex);
    } else {
      newTracks = [...curActive, trackIndex];
    }

    if (newTracks.length === 0 && curScore) {
      newTracks = [curOrdered[0]?.index ?? curScore.tracks[0].index];
    }

    if (
      (selectedTabCellRef.current &&
        !newTracks.includes(selectedTabCellRef.current.beat.voice.bar.staff.track.index)) ||
      (selectedBeatRef.current &&
        !newTracks.includes(selectedBeatRef.current.voice.bar.staff.track.index))
    ) {
      selectTabCell(null, null, null, { render: false });
    }

    setActiveTracks(newTracks);
    setFocusedTrackIndex(newTracks.includes(trackIndex) ? trackIndex : newTracks[0] ?? null);
  }, [selectTabCell]);

  const reorderTracks = useCallback((sourceTrackIndex: number, targetTrackIndex: number) => {
    const { score: curScore, trackOrder: curOrder } = stateRef.current;
    if (!curScore || sourceTrackIndex === targetTrackIndex) return;

    const baseOrder = getTracksInOrder(curScore, curOrder).map(track => track.index);
    const sourceIndex = baseOrder.indexOf(sourceTrackIndex);
    const targetIndex = baseOrder.indexOf(targetTrackIndex);
    if (sourceIndex < 0 || targetIndex < 0) return;

    const nextOrder = [...baseOrder];
    const [movedTrack] = nextOrder.splice(sourceIndex, 1);
    nextOrder.splice(targetIndex, 0, movedTrack);
    setTrackOrder(nextOrder);
  }, []);

  const moveTrackToFinalSlot = useCallback((sourceTrackIndex: number, finalSlotIndex: number) => {
    const { score: curScore, trackOrder: curOrder } = stateRef.current;
    if (!curScore) return;

    const baseOrder = getTracksInOrder(curScore, curOrder).map(track => track.index);
    const sourcePos = baseOrder.indexOf(sourceTrackIndex);
    if (sourcePos < 0) return;

    const others = baseOrder.filter(idx => idx !== sourceTrackIndex);
    const clampedSlot = Math.max(0, Math.min(others.length, finalSlotIndex));
    if (clampedSlot === sourcePos) return;

    const nextOrder = [...others];
    nextOrder.splice(clampedSlot, 0, sourceTrackIndex);
    setTrackOrder(nextOrder);
  }, []);

  const clearTrackDragState = useCallback(() => {
    setDraggedTrackIndex(null);
    setTrackDropIndex(null);
  }, []);

  const handleTrackDragStart = useCallback((event: React.DragEvent<HTMLElement>, trackIndex: number) => {
    setDraggedTrackIndex(trackIndex);
    setTrackDropIndex(trackIndex);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(trackIndex));
  }, []);

  const handleSideTrackPointerDown = useCallback((
    event: React.PointerEvent<HTMLDivElement>,
    trackIndex: number,
    sourcePos: number
  ) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, .mini-toggle, .delete-track, .track-mix-control')) {
      return;
    }

    const cardEl = event.currentTarget;
    const rect = cardEl.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const offsetX = startX - rect.left;
    const offsetY = startY - rect.top;
    const cardWidth = rect.width;
    let isDragging = false;
    let latestInsertIndex = sourcePos;

    const computeInsertIndex = (clientY: number) => {
      const listEl = sideTrackListRef.current;
      if (!listEl) return latestInsertIndex;
      const otherCards = listEl.querySelectorAll<HTMLElement>('[data-side-track-other-pos]');
      for (let i = 0; i < otherCards.length; i++) {
        const otherRect = otherCards[i].getBoundingClientRect();
        if (clientY < otherRect.top + otherRect.height / 2) {
          return i;
        }
      }
      return otherCards.length;
    };

    const handleMove = (moveEvent: PointerEvent) => {
      const nextX = moveEvent.clientX - offsetX;
      const nextY = moveEvent.clientY - offsetY;

      if (!isDragging) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 6) {
          return;
        }
        isDragging = true;
        suppressTrackClickRef.current = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
        sideTrackDragPosRef.current = { x: nextX, y: nextY };
        moveEvent.preventDefault();
        setSideTrackDrag({
          trackIndex,
          insertIndex: latestInsertIndex,
          width: cardWidth
        });
        return;
      }

      moveEvent.preventDefault();
      sideTrackDragPosRef.current = { x: nextX, y: nextY };
      if (sideTrackDragGhostRef.current) {
        sideTrackDragGhostRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
      }

      const nextInsertIndex = computeInsertIndex(moveEvent.clientY);
      if (nextInsertIndex !== latestInsertIndex) {
        latestInsertIndex = nextInsertIndex;
        setSideTrackDrag({
          trackIndex,
          insertIndex: latestInsertIndex,
          width: cardWidth
        });
      }
    };

    const handleEnd = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      if (isDragging) {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        moveTrackToFinalSlot(trackIndex, latestInsertIndex);
        setSideTrackDrag(null);
        window.setTimeout(() => {
          suppressTrackClickRef.current = false;
        }, 60);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  }, [moveTrackToFinalSlot]);

  const handleTrackDragOver = useCallback((event: React.DragEvent<HTMLElement>, trackIndex: number) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (stateRef.current.trackDropIndex !== trackIndex) {
      setTrackDropIndex(trackIndex);
    }
  }, []);

  const handleTrackDrop = useCallback((event: React.DragEvent<HTMLElement>, trackIndex: number) => {
    event.preventDefault();
    const sourceTrackIndex = stateRef.current.draggedTrackIndex ?? Number(event.dataTransfer.getData('text/plain'));
    if (!Number.isFinite(sourceTrackIndex)) {
      clearTrackDragState();
      return;
    }

    reorderTracks(sourceTrackIndex, trackIndex);
    clearTrackDragState();
  }, [clearTrackDragState, reorderTracks]);

  const renameTrack = useCallback((trackIndex: number, nextName: string) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const track = curScore.tracks.find(item => item.index === trackIndex);
    const trimmedName = nextName.trim();
    if (!track || !trimmedName || track.name === trimmedName) return;

    recordUndoSnapshot('Rename track');
    track.name = trimmedName;
    setTrackNameRevision(revision => revision + 1);
  }, [recordUndoSnapshot]);

  const handleMetadataFieldChange = (field: MetadataFieldKey, value: string) => {
    if (metadataNoticeTimerRef.current !== null) {
      window.clearTimeout(metadataNoticeTimerRef.current);
      metadataNoticeTimerRef.current = null;
    }
    setMetadataSaveNotice('');
    setMetadataDraft(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const resetMetadataDraft = () => {
    setMetadataDraft(savedMetadata);
    setMetadataSaveNotice('');
  };

  const saveMetadata = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const curScore = stateRef.current.score;
    if (!curScore || !hasMetadataChanges) return;

    recordUndoSnapshot('Edit song info');

    const nextMetadata: ScoreMetadata = {
      title: metadataDraft.title.trim(),
      artist: metadataDraft.artist.trim(),
      album: metadataDraft.album.trim(),
      tab: metadataDraft.tab.trim(),
      music: metadataDraft.music.trim(),
      words: metadataDraft.words.trim()
    };

    curScore.title = nextMetadata.title;
    curScore.artist = nextMetadata.artist;
    curScore.album = nextMetadata.album;
    curScore.tab = nextMetadata.tab;
    curScore.music = nextMetadata.music;
    curScore.words = nextMetadata.words;

    const api = editorRef.current?.api;
    if (api) {
      api.score?.finish(api.settings);
      api.render();
    }

    setSavedMetadata(nextMetadata);
    setMetadataDraft(nextMetadata);
    setPlaylist(prev => prev.map(item => (
      item.id === activePlaylistId
        ? {
            ...item,
            title: nextMetadata.title || 'Untitled Song',
            artist: nextMetadata.artist || 'Unknown Artist',
            album: nextMetadata.album,
            source: curScore
          }
        : item
    )));

    setMetadataSaveNotice('Saved');
    if (metadataNoticeTimerRef.current !== null) {
      window.clearTimeout(metadataNoticeTimerRef.current);
    }
    metadataNoticeTimerRef.current = window.setTimeout(() => {
      metadataNoticeTimerRef.current = null;
      setMetadataSaveNotice('');
    }, 2200);
  };

  const openAddTrackDialog = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore) return;

    const initialInstrumentId = getDefaultInstrumentIdForTrackType(stateRef.current.defaultTrackType);
    const preset = getTrackInstrumentPresetById(initialInstrumentId)
      ?? getTrackInstrumentPresetById(DEFAULT_TRACK_INSTRUMENT_ID)!;
    const nextNumber = curScore.tracks.length + 1;

    setNewTrackInstrumentId(preset.id);
    setNewTrackName(`${preset.defaultName} ${nextNumber}`);
    setIsNewTrackNameCustomized(false);
    setIsAddTrackDialogOpen(true);
  }, []);

  const handleNewTrackInstrumentChange = (instrumentId: string) => {
    setNewTrackInstrumentId(instrumentId);
    if (!isNewTrackNameCustomized) {
      const curScore = stateRef.current.score;
      const preset = getTrackInstrumentPresetById(instrumentId);
      if (curScore && preset) {
        setNewTrackName(`${preset.defaultName} ${curScore.tracks.length + 1}`);
      }
    }
  };

  const addTrackWithInstrument = useCallback((instrumentId: string, customName?: string) => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api) return;

    recordUndoSnapshot('Add track');

    const preset = getTrackInstrumentPresetById(instrumentId)
      ?? getTrackInstrumentPresetById(DEFAULT_TRACK_INSTRUMENT_ID)!;

    const {
      showStandardNotation: curShowNotation,
      showTablature: curShowTab,
      selectionMode: curSelectionMode
    } = stateRef.current;

    const nextNumber = curScore.tracks.length + 1;
    const trimmedName = customName?.trim() || `${preset.defaultName} ${nextNumber}`;

    const track = new alphaTab.model.Track();
    track.name = trimmedName;
    track.shortName = `${preset.shortName} ${nextNumber}`;
    track.playbackInfo.volume = 12;
    track.playbackInfo.balance = PAN_CENTER_BALANCE;
    track.playbackInfo.isMute = false;
    track.playbackInfo.isSolo = false;

    const staff = new alphaTab.model.Staff();
    const referenceStaff = curScore.tracks[0]?.staves[0] ?? null;
    const barCount = curScore.masterBars.length;
    for (let i = 0; i < barCount; i++) {
      const bar = new alphaTab.model.Bar();
      const refBar = referenceStaff?.bars[i];
      if (refBar) {
        bar.keySignature = refBar.keySignature;
        bar.keySignatureType = refBar.keySignatureType;
      }
      const voice = new alphaTab.model.Voice();
      const emptyBeat = new alphaTab.model.Beat();
      emptyBeat.isEmpty = true;
      voice.addBeat(emptyBeat);
      bar.addVoice(voice);
      staff.addBar(bar);
    }

    track.addStaff(staff);
    applyInstrumentPresetToTrack(curScore, track, preset, {
      showStandardNotation: curShowNotation,
      showTablature: curShowTab,
      isNewTrack: true
    });

    curScore.addTrack(track);
    curScore.finish(api.settings);

    const newTrackIndex = track.index;
    setTrackOrder(prev => [...prev, newTrackIndex]);
    setTrackSettings(prev => ({
      ...prev,
      [newTrackIndex]: {
        volume: track.playbackInfo.volume,
        pan: balanceToPan(track.playbackInfo.balance),
        mute: false,
        solo: false
      }
    }));
    setPlaylist(prev => prev.map(item => (
      item.id === activePlaylistId
        ? { ...item, trackCount: curScore.tracks.length }
        : item
    )));
    setTrackNameRevision(revision => revision + 1);
    setScoreEditRevision(revision => revision + 1);
    setActiveTracks(prev => (
      curSelectionMode === 'single' ? [newTrackIndex] : [...prev, newTrackIndex]
    ));
    setFocusedTrackIndex(newTrackIndex);

    if (!stateRef.current.isPlaying) {
      editorRef.current?.reloadMidi(true);
    }
  }, [activePlaylistId, recordUndoSnapshot]);

  const changeTrackInstrument = useCallback((trackIndex: number, instrumentId: string) => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    const preset = getTrackInstrumentPresetById(instrumentId);
    if (!curScore || !api || !preset) return;

    const track = curScore.tracks.find(item => item.index === trackIndex);
    if (!track) return;

    recordUndoSnapshot('Change instrument');

    applyInstrumentPresetToTrack(curScore, track, preset, {
      showStandardNotation: stateRef.current.showStandardNotation,
      showTablature: stateRef.current.showTablature,
      isNewTrack: false
    });

    curScore.finish(api.settings);

    if (
      selectedNoteRef.current?.beat.voice.bar.staff.track === track ||
      selectedTabCellRef.current?.beat.voice.bar.staff.track === track ||
      selectedBeatRef.current?.voice.bar.staff.track === track
    ) {
      const staff = track.staves[0];
      if (track.isPercussion || !staff?.isStringed) {
        selectTabCell(null, null, null, { render: false });
      } else if (selectedTabCellRef.current) {
        selectTabCell(selectedTabCellRef.current.beat, selectedTabCellRef.current.string, null, { render: false });
      } else {
        setSelectedNoteSnapshot(createSelectedNoteSnapshot(selectedNoteRef.current));
      }
    }

    lastRenderedRef.current = null;
    setTrackNameRevision(revision => revision + 1);
    setScoreEditRevision(revision => revision + 1);
    void studioEngineRef.current?.handleTrackDeleted(trackIndex);
    editorRef.current?.reloadMidi(true);
  }, [recordUndoSnapshot, selectTabCell]);

  const applyTrackTuning = useCallback((
    trackIndex: number,
    nextTunings: number[],
    options?: { name?: string }
  ) => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api || nextTunings.length === 0) return;

    const track = curScore.tracks.find(item => item.index === trackIndex);
    if (!track || track.isPercussion) return;

    recordUndoSnapshot('Change tuning', `tuning:${trackIndex}`);

    const clampedTunings = nextTunings.map(midi =>
      Math.max(MIN_TUNING_MIDI, Math.min(MAX_TUNING_MIDI, Math.round(midi)))
    );
    const nextTuning = buildTuningModel(clampedTunings, options?.name);

    let updatedAnyStaff = false;
    track.staves.forEach(staff => {
      if (!staff.isStringed || staff.isPercussion) return;
      if (clampedTunings.length < staff.tuning.length) {
        clampStaffNotesToStringCount(staff, clampedTunings.length);
      }
      staff.stringTuning = new alphaTab.model.Tuning(
        nextTuning.name,
        [...nextTuning.tunings],
        nextTuning.isStandard
      );
      updatedAnyStaff = true;
    });

    if (!updatedAnyStaff) return;

    curScore.finish(api.settings);

    if (selectedTabCellRef.current?.beat.voice.bar.staff.track === track) {
      const clampedString = Math.max(1, Math.min(clampedTunings.length, selectedTabCellRef.current.string));
      selectTabCell(selectedTabCellRef.current.beat, clampedString, null, { render: false });
    } else if (selectedNoteRef.current?.beat.voice.bar.staff.track === track) {
      setSelectedNoteSnapshot(createSelectedNoteSnapshot(selectedNoteRef.current));
      setSelectedBeatSnapshot(createSelectedBeatSnapshot(selectedBeatRef.current));
      setSelectedBeatModel(selectedBeatRef.current);
    }

    if (stateRef.current.activeTracks.includes(track.index)) {
      api.render({ reuseViewport: true });
    }
    editorRef.current?.reloadMidi(true);
    setTrackNameRevision(revision => revision + 1);
    setScoreEditRevision(revision => revision + 1);
  }, [recordUndoSnapshot, selectTabCell]);

  const applyTrackTuningPreset = useCallback((trackIndex: number, presetKey: string) => {
    if (presetKey === '__custom__') return;
    const parsed = presetKey
      .split(',')
      .map(value => parseInt(value, 10))
      .filter(Number.isFinite);
    if (parsed.length === 0) return;

    const presets = getTuningPresetsForStringCount(parsed.length);
    const preset = presets.find(item => item.key === presetKey);
    applyTrackTuning(trackIndex, parsed, { name: preset?.name });
  }, [applyTrackTuning]);

  const updateTrackStringPitch = useCallback((trackIndex: number, tuningArrayIndex: number, nextMidi: number) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const track = curScore.tracks.find(item => item.index === trackIndex);
    const staff = track?.staves[0];
    if (!staff || !staff.isStringed || staff.isPercussion) return;
    if (tuningArrayIndex < 0 || tuningArrayIndex >= staff.tuning.length) return;

    const clampedMidi = Math.max(MIN_TUNING_MIDI, Math.min(MAX_TUNING_MIDI, Math.round(nextMidi)));
    if (staff.tuning[tuningArrayIndex] === clampedMidi) return;

    const nextTunings = [...staff.tuning];
    nextTunings[tuningArrayIndex] = clampedMidi;
    applyTrackTuning(trackIndex, nextTunings);
  }, [applyTrackTuning]);

  const shiftTrackTuningSemitones = useCallback((trackIndex: number, semitoneDelta: number) => {
    const curScore = stateRef.current.score;
    if (!curScore || semitoneDelta === 0) return;
    const track = curScore.tracks.find(item => item.index === trackIndex);
    const staff = track?.staves[0];
    if (!staff || !staff.isStringed || staff.isPercussion || staff.tuning.length === 0) return;

    const canShift = staff.tuning.every(midi => {
      const next = midi + semitoneDelta;
      return next >= MIN_TUNING_MIDI && next <= MAX_TUNING_MIDI;
    });
    if (!canShift) return;

    const nextTunings = staff.tuning.map(midi => midi + semitoneDelta);
    applyTrackTuning(trackIndex, nextTunings);
  }, [applyTrackTuning]);

  const changeTrackStringCount = useCallback((trackIndex: number, nextStringCount: number) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const track = curScore.tracks.find(item => item.index === trackIndex);
    const staff = track?.staves[0];
    if (!staff || !staff.isStringed || staff.isPercussion) return;
    if (staff.tuning.length === nextStringCount) return;

    if (alphaTab.model.Tuning.getPresetsFor(6).length === 0) {
      alphaTab.model.Tuning.initialize();
    }
    const defaultTuning = alphaTab.model.Tuning.getDefaultTuningFor(nextStringCount);
    const nextTunings = defaultTuning?.tunings?.length === nextStringCount
      ? [...defaultTuning.tunings]
      : nextStringCount === 4
        ? [43, 38, 33, 28]
        : nextStringCount === 5
          ? [43, 38, 33, 28, 23]
          : nextStringCount === 7
            ? [64, 59, 55, 50, 45, 40, 35]
            : [64, 59, 55, 50, 45, 40];

    applyTrackTuning(trackIndex, nextTunings, { name: defaultTuning?.name });
  }, [applyTrackTuning]);

  const updateTrackCapo = useCallback((trackIndex: number, nextCapo: number) => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api) return;
    const track = curScore.tracks.find(item => item.index === trackIndex);
    if (!track || track.isPercussion) return;

    const clampedCapo = Math.max(MIN_CAPO, Math.min(MAX_CAPO, Math.round(nextCapo)));
    const needsCapoUpdate = track.staves.some(
      staff => staff.isStringed && !staff.isPercussion && staff.capo !== clampedCapo
    );
    if (!needsCapoUpdate) return;
    recordUndoSnapshot('Change capo', `capo:${trackIndex}`);
    track.staves.forEach(staff => {
      if (!staff.isStringed || staff.isPercussion) return;
      staff.capo = clampedCapo;
    });

    curScore.finish(api.settings);
    if (stateRef.current.activeTracks.includes(track.index)) {
      api.render({ reuseViewport: true });
    }
    editorRef.current?.reloadMidi(true);
    setTrackNameRevision(revision => revision + 1);
    setScoreEditRevision(revision => revision + 1);
  }, [recordUndoSnapshot]);

  const handleAddTrackDialogSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    addTrackWithInstrument(newTrackInstrumentId, newTrackName);
    setIsAddTrackDialogOpen(false);
  };

  const handleAddTrackDialogClose = () => {
    setIsAddTrackDialogOpen(false);
  };

  const requestDeleteTrack = useCallback((trackIndex: number) => {
    const curScore = stateRef.current.score;
    if (!curScore || curScore.tracks.length <= 1) return;
    const track = curScore.tracks.find(item => item.index === trackIndex);
    if (!track) return;
    setTrackPendingDelete({ index: track.index, name: track.name });
  }, []);

  const deleteTrack = useCallback((trackIndex: number) => {
    const curScore = stateRef.current.score;
    const api = editorRef.current?.api;
    if (!curScore || !api || curScore.tracks.length <= 1) return;

    const removePos = curScore.tracks.findIndex(item => item.index === trackIndex);
    if (removePos < 0) return;

    recordUndoSnapshot('Delete track');

    const [removedTrack] = curScore.tracks.splice(removePos, 1);
    if (
      selectedNoteRef.current?.beat.voice.bar.staff.track === removedTrack ||
      selectedTabCellRef.current?.beat.voice.bar.staff.track === removedTrack ||
      selectedBeatRef.current?.voice.bar.staff.track === removedTrack
    ) {
      selectTabCell(null, null, null, { render: false });
    }

    const indexRemap = new Map<number, number>();
    curScore.tracks.forEach((track, newIndex) => {
      indexRemap.set(track.index, newIndex);
      track.index = newIndex;
    });

    curScore.finish(api.settings);
    lastRenderedRef.current = null;

    const nextOrder = stateRef.current.trackOrder
      .filter(idx => idx !== trackIndex)
      .map(idx => indexRemap.get(idx))
      .filter((idx): idx is number => idx !== undefined);
    setTrackOrder(nextOrder);

    const remappedActive = stateRef.current.activeTracks
      .filter(idx => idx !== trackIndex)
      .map(idx => indexRemap.get(idx))
      .filter((idx): idx is number => idx !== undefined);
    const nextActive = remappedActive.length > 0 ? remappedActive : [nextOrder[0] ?? curScore.tracks[0].index];
    setActiveTracks(nextActive);
    setFocusedTrackIndex(prev => (prev !== null ? (indexRemap.get(prev) ?? nextActive[0] ?? null) : nextActive[0] ?? null));

    setTrackSettings(prev => {
      const next: Record<number, TrackSettings> = {};
      for (const [oldIdx, newIdx] of indexRemap) {
        if (prev[oldIdx]) {
          next[newIdx] = prev[oldIdx];
        }
      }
      return next;
    });

    setPlaylist(prev => prev.map(item => (
      item.id === activePlaylistId
        ? { ...item, trackCount: curScore.tracks.length }
        : item
    )));
    setTrackNameRevision(revision => revision + 1);
    setScoreEditRevision(revision => revision + 1);
    void studioEngineRef.current?.handleTrackDeleted(trackIndex);
    editorRef.current?.reloadMidi(true);
  }, [activePlaylistId, recordUndoSnapshot, selectTabCell]);

  const handleDeleteTrackDialogClose = () => {
    const dialog = deleteTrackDialogRef.current;
    const returnValue = dialog?.returnValue ?? '';
    if (dialog) {
      dialog.returnValue = '';
    }
    const target = trackPendingDelete;
    setTrackPendingDelete(null);

    if (returnValue === 'delete' && target) {
      deleteTrack(target.index);
    }
  };

  const updateZoomPercent = (percent: number) => {
    const nextZoom = Math.max(0.5, Math.min(3, Math.round(percent) / 100));
    setZoom(nextZoom);
    setZoomDraft(null);
    editorRef.current?.setZoom(nextZoom);
  };

  const commitZoomDraft = () => {
    if (zoomDraft === null) return;
    const parsed = parseInt(zoomDraft, 10);
    if (Number.isFinite(parsed)) {
      updateZoomPercent(parsed);
    } else {
      setZoomDraft(null);
    }
  };

  const updateTempo = (bpm: number) => {
    const nextTempo = Math.max(30, Math.min(240, Math.round(bpm)));
    const fileTempoAtCurrentTick = getFileTempoAtTick(currentTickRef.current);
    const nextPlaybackSpeed = nextTempo / fileTempoAtCurrentTick;
    setPlaybackSpeed(nextPlaybackSpeed);
    setTempoDraft(null);
    setPlaybackTempo(nextTempo);
    editorRef.current?.setPlaybackSpeed(nextPlaybackSpeed);
  };

  const commitTempoDraft = () => {
    if (tempoDraft === null) return;
    const parsed = parseInt(tempoDraft, 10);
    if (Number.isFinite(parsed)) {
      updateTempo(parsed);
    } else {
      setTempoDraft(null);
    }
  };

  const resetTempo = () => {
    if (!score) return;
    setPlaybackSpeed(1);
    setTempoDraft(null);
    editorRef.current?.setPlaybackSpeed(1);
    setPlaybackTempo(Math.round(getFileTempoAtTick(currentTickRef.current)));
  };

  const toggleMetronome = () => {
    const nextEnabled = !isMetronomeEnabled;
    setIsMetronomeEnabled(nextEnabled);
    editorRef.current?.setMetronomeVolume(nextEnabled ? 1 : 0);
  };

  const toggleCountIn = () => {
    const nextEnabled = !isCountInEnabled;
    setIsCountInEnabled(nextEnabled);
    editorRef.current?.setCountInVolume(nextEnabled ? 1 : 0);
  };

  const applyNotationVisibility = (nextShowStandardNotation: boolean, nextShowTablature: boolean) => {
    if (!nextShowStandardNotation && !nextShowTablature) return;

    setShowStandardNotation(nextShowStandardNotation);
    setShowTablature(nextShowTablature);

    if (score) {
      const tracksToRender = orderedTracks.filter(t => activeTracks.includes(t.index));
      const targetTracks = tracksToRender.length ? tracksToRender : orderedTracks;
      editorRef.current?.applyDisplaySettings({
        showStandardNotation: nextShowStandardNotation,
        showTablature: nextShowTablature,
        rhythmMode: getRhythmModeForSettings(nextShowStandardNotation, nextShowTablature, showTabNoteDurations),
        tracks: targetTracks
      });
    }
  };

  const applyTabNoteDurations = (nextShowTabNoteDurations: boolean) => {
    setShowTabNoteDurations(nextShowTabNoteDurations);

    if (!score || !showTablature || showStandardNotation) return;

    const tracksToRender = orderedTracks.filter(t => activeTracks.includes(t.index));
    editorRef.current?.setTabRhythmMode(
      nextShowTabNoteDurations ? alphaTab.TabRhythmMode.ShowWithBeams : alphaTab.TabRhythmMode.Hidden,
      tracksToRender.length ? tracksToRender : orderedTracks
    );
  };

  const updateFret = (fret: number) => {
    const note = selectedNoteRef.current;
    if (!note || !editorRef.current?.api) return;
    clearPendingFretInput();
    const clampedFret = Math.max(MIN_FRET, Math.min(MAX_FRET, Math.round(fret)));
    setFretDraft(null);
    if (!note.isDead && note.fret === clampedFret) return;
    recordUndoSnapshot('Edit fret', `fret-input:${note.id}`);
    note.isDead = false;
    note.fret = clampedFret;
    rerenderEditedNote(note.beat.voice.bar.index);
  };

  const toggleDeadNote = () => {
    const note = selectedNoteRef.current;
    if (!note || !editorRef.current?.api) return;
    clearPendingFretInput();
    recordUndoSnapshot('Toggle dead note');
    setFretDraft(null);
    if (note.isDead) {
      note.isDead = false;
      note.fret = Math.max(MIN_FRET, Math.min(MAX_FRET, Math.round(note.fret)));
    } else {
      if (note.isTieDestination) {
        clearNoteTie(note);
      }
      note.isDead = true;
    }
    rerenderEditedNote(note.beat.voice.bar.index);
  };

  const commitFretDraft = () => {
    if (fretDraft === null) return;
    const trimmed = fretDraft.trim();
    if (trimmed.toLowerCase() === 'x') {
      const note = selectedNoteRef.current;
      setFretDraft(null);
      if (note && editorRef.current?.api) {
        clearPendingFretInput();
        if (!note.isDead) {
          recordUndoSnapshot('Toggle dead note');
          if (note.isTieDestination) {
            clearNoteTie(note);
          }
          note.isDead = true;
          rerenderEditedNote(note.beat.voice.bar.index);
        }
      }
      return;
    }

    const parsed = parseInt(trimmed, 10);
    if (Number.isFinite(parsed)) {
      updateFret(parsed);
    } else {
      setFretDraft(null);
    }
  };

  const moveSelectedNoteToString = (stringOffset: number) => {
    const note = selectedNoteRef.current;
    if (!note || !editorRef.current?.api) return;

    const staff = note.beat.voice.bar.staff;
    const stringCount = staff.tuning.length;
    if (!staff.isStringed || stringCount <= 1) return;

    let targetString = note.string + stringOffset;
    while (targetString >= 1 && targetString <= stringCount) {
      const occupied = note.beat.notes.some(other => other !== note && other.string === targetString);
      if (!occupied) break;
      targetString += Math.sign(stringOffset);
    }

    if (targetString < 1 || targetString > stringCount || targetString === note.string) return;

    clearPendingFretInput();
    recordUndoSnapshot('Move note string');
    const oldString = note.string;
    note.string = targetString;
    note.beat.noteStringLookup.delete(oldString);
    note.beat.noteStringLookup.set(targetString, note);
    if (selectedTabCellRef.current?.beat === note.beat) {
      setSelectedTabCell({ beat: note.beat, string: targetString });
    }
    rerenderEditedNote(note.beat.voice.bar.index);
  };

  const clearSelectedNoteBend = () => {
    const note = selectedNoteRef.current;
    if (!note) return;
    note.bendType = alphaTab.model.BendType.None;
    note.bendPoints = null;
    note.maxBendPoint = null;
  };

  const clearSelectedNoteSlide = () => {
    const note = selectedNoteRef.current;
    if (note) clearNoteSlide(note);
  };

  const clearSelectedNoteTie = () => {
    const note = selectedNoteRef.current;
    if (note) clearNoteTie(note);
  };

  const clearSelectedNoteLetRing = () => {
    const note = selectedNoteRef.current;
    if (note) clearNoteLetRing(note);
  };

  const clearSelectedNoteHammerPull = () => {
    const note = selectedNoteRef.current;
    if (note) clearNoteHammerPull(note);
  };

  const toggleTechnique = (technique: TechniqueId) => {
    const note = selectedNoteRef.current;
    if (!note) return;

    let changedFromBar = note.beat.voice.bar.index;
    const trackLinkedNoteBar = (linked: alphaTab.model.Note | null | undefined) => {
      if (linked) {
        changedFromBar = Math.min(changedFromBar, linked.beat.voice.bar.index);
      }
    };
    trackLinkedNoteBar(note.slideOrigin);
    trackLinkedNoteBar(note.slideTarget);
    trackLinkedNoteBar(note.tieOrigin);
    trackLinkedNoteBar(note.tieDestination);
    trackLinkedNoteBar(note.letRingDestination);
    trackLinkedNoteBar(note.hammerPullOrigin);
    trackLinkedNoteBar(note.hammerPullDestination);

    recordUndoSnapshot(`Toggle ${technique}`);

    switch (technique) {
      case 'vibrato':
        note.vibrato = note.vibrato === alphaTab.model.VibratoType.None
          ? alphaTab.model.VibratoType.Slight
          : alphaTab.model.VibratoType.None;
        break;
      case 'bend':
        if (note.bendType !== alphaTab.model.BendType.None || note.hasBend) {
          clearSelectedNoteBend();
        } else {
          note.bendType = alphaTab.model.BendType.Bend;
          note.bendStyle = alphaTab.model.BendStyle.Default;
          note.bendPoints = [];
          note.addBendPoint(new alphaTab.model.BendPoint(0, 0));
          note.addBendPoint(new alphaTab.model.BendPoint(60, 4));
        }
        break;
      case 'slide': {
        if (note.slideOutType !== alphaTab.model.SlideOutType.None || note.slideTarget) {
          clearSelectedNoteSlide();
        } else {
          const nextNote = alphaTab.model.Note.nextNoteOnSameLine(note);
          note.slideOutType = nextNote ? alphaTab.model.SlideOutType.Shift : alphaTab.model.SlideOutType.OutUp;
          note.slideTarget = nextNote;
          if (nextNote) {
            nextNote.slideOrigin = note;
            trackLinkedNoteBar(nextNote);
          }
        }
        break;
      }
      case 'harmonic':
        if (note.harmonicType === alphaTab.model.HarmonicType.None) {
          note.harmonicType = alphaTab.model.HarmonicType.Natural;
          note.harmonicValue = 12;
        } else {
          note.harmonicType = alphaTab.model.HarmonicType.None;
          note.harmonicValue = 0;
        }
        break;
      case 'tap':
        note.isLeftHandTapped = !note.isLeftHandTapped;
        break;
      case 'grace':
        note.beat.graceType = note.beat.graceType === alphaTab.model.GraceType.None
          ? alphaTab.model.GraceType.BeforeBeat
          : alphaTab.model.GraceType.None;
        break;
      case 'mute':
        note.isPalmMute = !note.isPalmMute;
        break;
      case 'letRing':
        if (note.isLetRing || note.letRingDestination) {
          clearSelectedNoteLetRing();
        } else {
          note.isLetRing = true;
          note.letRingDestination = alphaTab.model.Note.nextNoteOnSameLine(note);
          trackLinkedNoteBar(note.letRingDestination);
        }
        break;
      case 'tie': {
        if (note.isTieOrigin || note.isTieDestination || note.tieOrigin || note.tieDestination) {
          clearSelectedNoteTie();
        } else {
          const findForwardNote = (origin: alphaTab.model.Note): alphaTab.model.Note | null => {
            if (origin.isStringed) {
              return alphaTab.model.Note.nextNoteOnSameLine(origin);
            }
            let nextBeat = origin.beat.nextBeat;
            while (nextBeat && nextBeat.voice.bar.index <= origin.beat.voice.bar.index + 3) {
              const match = nextBeat.getNoteWithRealValue(origin.realValue);
              if (match) return match;
              nextBeat = nextBeat.nextBeat;
            }
            return null;
          };

          const forwardNote = findForwardNote(note);
          const backwardNote = alphaTab.model.Note.findTieOrigin(note);
          const forwardSamePitch = Boolean(
            forwardNote &&
            (note.isStringed ? forwardNote.fret === note.fret : forwardNote.realValue === note.realValue)
          );
          const backwardSamePitch = Boolean(
            backwardNote &&
            (note.isStringed ? backwardNote.fret === note.fret : backwardNote.realValue === note.realValue)
          );

          if (forwardNote && (forwardSamePitch || !backwardSamePitch)) {
            note.tieDestination = forwardNote;
            forwardNote.tieOrigin = note;
            forwardNote.isTieDestination = true;
            trackLinkedNoteBar(forwardNote);
          } else if (backwardNote) {
            backwardNote.tieDestination = note;
            note.tieOrigin = backwardNote;
            note.isTieDestination = true;
            trackLinkedNoteBar(backwardNote);
          } else {
            undoStackRef.current.pop();
            syncHistoryMeta();
            return;
          }
        }
        break;
      }
      case 'hammerPull': {
        if (hasHammerPull(note)) {
          const inferred = findHammerPullOriginForNote(note);
          trackLinkedNoteBar(inferred);
          clearSelectedNoteHammerPull();
        } else {
          const nextNote = alphaTab.model.Note.findHammerPullDestination(note) || alphaTab.model.Note.nextNoteOnSameLine(note);
          if (!nextNote) return;
          note.isHammerPullOrigin = true;
          note.hammerPullDestination = nextNote;
          nextNote.hammerPullOrigin = note;
          trackLinkedNoteBar(nextNote);
        }
        break;
      }
    }

    rerenderEditedNote(changedFromBar);
  };

  const handleApplyBendPreset = useCallback((presetId: string) => {
    const note = selectedNoteRef.current;
    const preset = BEND_PRESETS.find(p => p.id === presetId);
    if (!note || !preset) return;
    recordUndoSnapshot('Change bend preset');
    applyBendPointsToNote(note, preset.points, preset.bendType);
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleApplyCustomBendPoints = useCallback((points: Array<{ offset: number; value: number }>) => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Edit bend curve', `bend-curve:${note.id}`);
    applyBendPointsToNote(note, points, alphaTab.model.BendType.Custom);
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeHarmonic = useCallback((type: alphaTab.model.HarmonicType, value: number) => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Edit harmonic');
    note.harmonicType = type;
    note.harmonicValue = value;
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeSlide = useCallback((
    slideIn: alphaTab.model.SlideInType,
    slideOut: alphaTab.model.SlideOutType
  ) => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Edit slide');
    clearNoteSlide(note);
    note.slideInType = slideIn;
    note.slideOutType = slideOut;
    if (
      slideOut === alphaTab.model.SlideOutType.Shift ||
      slideOut === alphaTab.model.SlideOutType.Legato
    ) {
      const nextNote = alphaTab.model.Note.nextNoteOnSameLine(note);
      note.slideTarget = nextNote;
      if (nextNote) {
        nextNote.slideOrigin = note;
      }
    }
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeVibratoWidth = useCallback((vibrato: alphaTab.model.VibratoType) => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Change vibrato');
    note.vibrato = vibrato;
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleToggleGhost = useCallback(() => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Toggle ghost note');
    note.isGhost = !note.isGhost;
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleToggleStaccato = useCallback(() => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Toggle staccato');
    note.isStaccato = !note.isStaccato;
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleCycleAccent = useCallback(() => {
    const note = selectedNoteRef.current;
    if (!note) return;
    recordUndoSnapshot('Change accent');
    note.accentuated =
      note.accentuated === alphaTab.model.AccentuationType.None
        ? alphaTab.model.AccentuationType.Normal
        : note.accentuated === alphaTab.model.AccentuationType.Normal
          ? alphaTab.model.AccentuationType.Heavy
          : alphaTab.model.AccentuationType.None;
    rerenderEditedNote(note.beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleToggleDrumPad = useCallback((pad: DrumPadDefinition) => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    recordUndoSnapshot(`Toggle ${pad.label}`);
    syncSelectedElementStyles(null, null, { render: false });
    const nextSelectedNote = toggleDrumPadOnBeat(beat, pad);
    selectedNoteRef.current = nextSelectedNote;
    selectedBeatRef.current = beat;
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote, syncSelectedElementStyles]);

  const handleTogglePitchedNote = useCallback((octave: number, tone: number) => {
    const beat = selectedBeatRef.current;
    if (!beat || !editorRef.current?.api) return;
    recordUndoSnapshot('Toggle pitched note');
    syncSelectedElementStyles(null, null, { render: false });
    const nextSelectedNote = togglePitchedNoteOnBeat(beat, octave, tone);
    selectedNoteRef.current = nextSelectedNote;
    selectedBeatRef.current = beat;
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote, syncSelectedElementStyles]);

  const handleKeyboardKeyClick = useCallback((midi: number) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    const staff = beat.voice.bar.staff;
    if (staff.isStringed || staff.isPercussion) return;
    const octave = Math.floor(midi / 12);
    const tone = ((midi % 12) + 12) % 12;
    handleTogglePitchedNote(octave, tone);
  }, [handleTogglePitchedNote]);

  const selectFirstBeatOfBar = useCallback((
    barIndex: number,
    scrollToCursor = true,
    precomputedTiming?: ScoreBarTiming
  ) => {
    const curScore = stateRef.current.score;
    if (!curScore || curScore.masterBars.length === 0) return;
    const clampedBar = Math.max(0, Math.min(curScore.masterBars.length - 1, barIndex));
    setCurrentBarIndex(clampedBar);

    const targetTrack =
      (selectedBeatRef.current ? selectedBeatRef.current.voice.bar.staff.track : null) ??
      curScore.tracks.find(t => t.index === stateRef.current.focusedTrackIndex) ??
      curScore.tracks.find(t => stateRef.current.activeTracks.includes(t.index)) ??
      curScore.tracks[0];
    const staff = targetTrack?.staves[0] ?? null;
    const firstBeat = staff?.bars[clampedBar]?.voices[0]?.beats[0] ?? null;
    if (firstBeat && staff) {
      const isEditableStringed = staff.isStringed && !staff.isPercussion && staff.tuning.length > 0;
      const targetStr = isEditableStringed
        ? Math.max(1, Math.min(staff.tuning.length, selectedTabCellRef.current?.string ?? staff.tuning.length))
        : null;
      selectTabCell(firstBeat, targetStr);
    }

    const timing = precomputedTiming ?? (
      stateRef.current.barTiming.barStartTicks.length === curScore.masterBars.length
        ? stateRef.current.barTiming
        : computeBarTiming(curScore)
    );
    onSeek(timing.barStartTicks[clampedBar] ?? 0, { scrollToCursor });
  }, [onSeek, selectTabCell]);

  const handleSelectBarFromEditor = useCallback((idx: number) => {
    selectFirstBeatOfBar(idx, true);
  }, [selectFirstBeatOfBar]);

  const commitStructuralBarEdit = useCallback((changedFromBar: number, selectBarIdx?: number) => {
    const api = editorRef.current?.api;
    const curScore = stateRef.current.score;
    if (!api || !curScore) return;

    syncSelectedElementStyles(null, null, { render: false });
    curScore.finish(api.settings);
    const nextTiming = computeBarTiming(curScore);
    editorRef.current?.refreshBarTiming(nextTiming.barStartTicks);
    api.render({ reuseViewport: true, firstChangedMasterBar: Math.max(0, changedFromBar) });
    editorRef.current?.reloadMidi(true);
    setScoreEditRevision(r => r + 1);

    if (selectBarIdx !== undefined) {
      selectFirstBeatOfBar(selectBarIdx, false, nextTiming);
    } else {
      syncSelectedElementStyles(selectedNoteRef.current, selectedBeatRef.current, { render: false });
    }
  }, [selectFirstBeatOfBar, syncSelectedElementStyles]);

  const getActiveEditingBarIndex = useCallback(() => {
    return selectedBeatRef.current
      ? selectedBeatRef.current.voice.bar.index
      : stateRef.current.currentBarIndex;
  }, []);

  const handleInsertBar = useCallback((position: 'before' | 'after') => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const refBar = getActiveEditingBarIndex();
    recordUndoSnapshot('Insert bar');
    const insertedIdx = insertBarInScore(curScore, refBar, position);
    setLoopBarRange(null);
    commitStructuralBarEdit(Math.min(refBar, insertedIdx), insertedIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleDuplicateBar = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const refBar = getActiveEditingBarIndex();
    recordUndoSnapshot('Duplicate bar');
    const dupIdx = duplicateBarInScore(curScore, refBar, clearNoteLinks);
    setLoopBarRange(null);
    commitStructuralBarEdit(refBar, dupIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleDeleteBar = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore || curScore.masterBars.length <= 1) return;
    const refBar = getActiveEditingBarIndex();
    recordUndoSnapshot('Delete bar');
    selectTabCell(null, null, null, { render: false });
    const nextIdx = deleteBarFromScore(curScore, refBar, clearNoteLinks);
    setLoopBarRange(null);
    commitStructuralBarEdit(Math.max(0, refBar - 1), nextIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot, selectTabCell]);

  const handleChangeTimeSignature = useCallback((numerator: number, denominator: number) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    const mb = curScore.masterBars[barIdx];
    if (!mb || (mb.timeSignatureNumerator === numerator && mb.timeSignatureDenominator === denominator)) return;
    recordUndoSnapshot('Change time signature');
    updateBarTimeSignature(curScore, barIdx, numerator, denominator, true);
    commitStructuralBarEdit(barIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleChangeKeySignature = useCallback((
    keySignature: alphaTab.model.KeySignature,
    keySignatureType: alphaTab.model.KeySignatureType
  ) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    recordUndoSnapshot('Change key signature');
    updateBarKeySignature(curScore, barIdx, keySignature, keySignatureType, true);
    commitStructuralBarEdit(barIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleChangeBarTempo = useCallback((bpm: number | null) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    recordUndoSnapshot('Change bar tempo');
    updateBarTempoAutomation(curScore, barIdx, bpm);
    commitStructuralBarEdit(barIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleChangeBarSection = useCallback((text: string, marker: string) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    recordUndoSnapshot('Edit section marker');
    updateBarSection(curScore, barIdx, text, marker);
    commitStructuralBarEdit(barIdx);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleChangeBarRepeats = useCallback((updates: {
    isRepeatStart?: boolean;
    repeatCount?: number;
    alternateEndings?: number;
  }) => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    recordUndoSnapshot('Edit repeats');
    updateBarRepeats(curScore, barIdx, updates);
    commitStructuralBarEdit(0);
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot]);

  const handleFillBarWithRests = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    const staff = selectedBeatRef.current?.voice.bar.staff
      ?? curScore.tracks.find(t => t.index === stateRef.current.focusedTrackIndex)?.staves[0]
      ?? curScore.tracks[0]?.staves[0];
    const bar = staff?.bars[barIdx];
    const masterBar = curScore.masterBars[barIdx];
    if (!bar || !masterBar) return;

    recordUndoSnapshot('Fill bar with rests');
    const changed = fillBarWithRests(bar, masterBar.calculateDuration());
    if (changed) {
      commitStructuralBarEdit(barIdx, barIdx);
      showToast(`Filled bar ${barIdx + 1} with rests`, 'info', 2200);
    }
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot, showToast]);

  const handleTrimExcessBeats = useCallback(() => {
    const curScore = stateRef.current.score;
    if (!curScore) return;
    const barIdx = getActiveEditingBarIndex();
    const staff = selectedBeatRef.current?.voice.bar.staff
      ?? curScore.tracks.find(t => t.index === stateRef.current.focusedTrackIndex)?.staves[0]
      ?? curScore.tracks[0]?.staves[0];
    const bar = staff?.bars[barIdx];
    const masterBar = curScore.masterBars[barIdx];
    if (!bar || !masterBar) return;

    recordUndoSnapshot('Trim excess beats');
    const changed = trimExcessBeatsFromBar(bar, masterBar.calculateDuration(), clearNoteLinks);
    if (changed) {
      selectTabCell(null, null, null, { render: false });
      commitStructuralBarEdit(barIdx, barIdx);
      showToast(`Trimmed excess beats in bar ${barIdx + 1}`, 'info', 2200);
    }
  }, [commitStructuralBarEdit, getActiveEditingBarIndex, recordUndoSnapshot, selectTabCell, showToast]);

  /* ---------------- Beat-Level Dynamics & Expression Handlers ---------------- */

  const handleChangeBeatDynamics = useCallback((dynamics: alphaTab.model.DynamicValue) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Change dynamics', `dyn:${beat.id}`);
    applyDynamicsToBeat(beat, dynamics);
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeBeatCrescendo = useCallback((crescendo: alphaTab.model.CrescendoType) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Change crescendo');
    beat.crescendo = crescendo;
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeBeatBrush = useCallback((brushType: alphaTab.model.BrushType) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Change brush/arpeggio');
    beat.brushType = brushType;
    beat.brushDuration = brushType === alphaTab.model.BrushType.None ? 0 : 60;
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeBeatPickStroke = useCallback((pickStroke: alphaTab.model.PickStroke) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Change pick stroke');
    beat.pickStroke = pickStroke;
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleChangeBeatTremolo = useCallback((marks: number, style: alphaTab.model.TremoloPickingStyle) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Change tremolo picking');
    applyTremoloToBeat(beat, marks, style);
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleApplyWhammyPreset = useCallback((presetId: string) => {
    const beat = selectedBeatRef.current;
    const preset = WHAMMY_PRESETS.find(p => p.id === presetId);
    if (!beat || !preset) return;
    recordUndoSnapshot('Apply whammy bar');
    applyWhammyPointsToBeat(beat, preset.points, preset.whammyType);
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleApplyCustomWhammyPoints = useCallback((points: Array<{ offset: number; value: number }>) => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Edit whammy curve', `whammy:${beat.id}`);
    applyWhammyPointsToBeat(beat, points, alphaTab.model.WhammyType.Custom);
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const handleClearWhammy = useCallback(() => {
    const beat = selectedBeatRef.current;
    if (!beat) return;
    recordUndoSnapshot('Clear whammy bar');
    applyWhammyPointsToBeat(beat, [], alphaTab.model.WhammyType.None);
    rerenderEditedNote(beat.voice.bar.index);
  }, [recordUndoSnapshot, rerenderEditedNote]);

  const isTechniqueActive = (technique: TechniqueId) => {
    if (!selectedNote) return false;
    return selectedNote[technique];
  };

  const loadDemo = () => {
    try {
      const demoScore = createDemoScore(editorRef.current?.api?.settings);
      loadScoreSource(demoScore, { fallbackTitle: DEMO_SONG_TITLE });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load demo song.';
      showToast(message, 'error', 4800);
    }
  };

  const switchAppView = (nextView: 'main' | 'preferences') => {
    setAppView(nextView);
    setIsAppMenuOpen(false);
    setIsMoreMenuOpen(false);
    setIsSongDropdownOpen(false);
    setActiveDrawer('none');
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
      return;
    }

    appContainerRef.current?.requestFullscreen();
  };

  const toggleThemeMode = () => {
    setThemeMode(current => current === 'dark' ? 'light' : 'dark');
  };

  const canFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);
  const hasActivePracticeTools =
    isLoopEnabled ||
    speedTrainer.enabled ||
    globalTransposeSemitones !== 0 ||
    masterVolumePercent < 100;
  const hasActiveMobilePracticeTools =
    hasActivePracticeTools || isMetronomeEnabled || isCountInEnabled;
  const hasSelection = Boolean(selectedNote || selectedBeat);

  const openPopoverById = (id: string) => {
    setIsMoreMenuOpen(false);
    setIsAppMenuOpen(false);
    setIsSongDropdownOpen(false);
    setActiveDrawer('none');
    const el = document.getElementById(id) as (HTMLElement & { showPopover?: () => void }) | null;
    try {
      el?.showPopover?.();
    } catch {
      // Ignore if popover is already open
    }
  };

  const toggleDrawer = (
    side: 'left' | 'right',
    options?: {
      leftTab?: 'tabs' | 'chords' | 'lyrics';
      rightTab?: 'song' | 'playlist';
      expandSection?: SidebarSectionId;
    }
  ) => {
    setIsAppMenuOpen(false);
    setIsMoreMenuOpen(false);
    setIsSongDropdownOpen(false);
    setDrawerTransitionsEnabled(true);
    if (options?.leftTab) {
      setLeftPanelTab(options.leftTab);
    }
    if (options?.rightTab) {
      setRightPanelTab(options.rightTab);
    }
    if (options?.expandSection) {
      setCollapsedSidebarSections(prev => ({
        ...prev,
        [options.expandSection!]: false
      }));
    }
    setActiveDrawer(current => {
      if (current === side) {
        if (side === 'right' && options?.rightTab && options.rightTab !== rightPanelTab) {
          return side;
        }
        if (side === 'left' && options?.leftTab && options.leftTab !== leftPanelTab) {
          return side;
        }
        return 'none';
      }
      return side;
    });
  };

  const isLeftSidebarOpen = isLeftDrawerViewport ? activeDrawer === 'left' : !isLeftPanelCollapsed;
  const isRightSidebarOpen = isRightDrawerViewport ? activeDrawer === 'right' : !isRightPanelCollapsed;

  const handleToggleLeftSidebar = () => {
    if (window.innerWidth <= 1024) {
      toggleDrawer('left');
    } else {
      markPanelLayoutPreference();
      setIsLeftPanelCollapsed(collapsed => !collapsed);
    }
  };

  const handleToggleRightSidebar = () => {
    if (window.innerWidth <= 1180) {
      toggleDrawer('right');
    } else {
      markPanelLayoutPreference();
      setIsRightPanelCollapsed(collapsed => !collapsed);
    }
  };

  const handleToggleTimelineCollapsed = () => {
    markPanelLayoutPreference();
    setIsTimelineCollapsed(collapsed => !collapsed);
  };

  const handleSongTitleClick = () => {
    setIsAppMenuOpen(false);
    setIsMoreMenuOpen(false);
    setIsSongDropdownOpen(open => !open);
  };

  const mobileSelectionLabel = selectedNote && selectedNote.isStringed
    ? `Bar ${selectedBeat?.barNumber ?? currentBarIndex + 1} · ${selectedNote.isDead ? 'Dead (X)' : `Fret ${selectedNote.fret}`}`
    : selectedBeat?.isPercussion
      ? `Bar ${selectedBeat.barNumber} · Drums`
      : selectedBeat?.isRest
        ? `Bar ${selectedBeat.barNumber} · Rest`
        : selectedBeat
          ? `Bar ${selectedBeat.barNumber} · Beat`
          : '';

  const draggedSideTrackModel = sideTrackDrag
    ? orderedTracks.find(t => t.index === sideTrackDrag.trackIndex) ?? null
    : null;
  const visibleSideTracks = sideTrackDrag
    ? orderedTracks.filter(t => t.index !== sideTrackDrag.trackIndex)
    : orderedTracks;

  const draggedPlaylistSong = playlistDrag
    ? playlist.find(s => s.id === playlistDrag.songId) ?? null
    : null;
  const draggedPlaylistArt = draggedPlaylistSong
    ? resolveAlbumArt({
        title: draggedPlaylistSong.title,
        artist: draggedPlaylistSong.artist,
        album: draggedPlaylistSong.album
      })
    : null;
  const visiblePlaylistSongs = playlistDrag
    ? playlist.filter(s => s.id !== playlistDrag.songId)
    : playlist;

  return (
    <div
      className={`app-container ${themeMode}-theme ${isFileDragActive ? 'file-drag-active' : ''}`}
      ref={appContainerRef}
      onDragEnter={handleAppDragEnter}
      onDragOver={handleAppDragOver}
      onDragLeave={handleAppDragLeave}
      onDrop={handleAppDrop}
    >
      <ToolbarTooltipPortalProvider value={tooltipPortal}>
      <main className="main-content">
        <header className="toolbar">
          <div className="app-menu" ref={appMenuRef}>
            <ToolbarButton
              className={`icon-button menu-button ${isAppMenuOpen ? 'active' : ''}`}
              aria-label="Application menu"
              tooltip={isAppMenuOpen ? '' : 'Application menu'}
              aria-expanded={isAppMenuOpen}
              onClick={() => setIsAppMenuOpen(open => !open)}
            >
              <img src={assetPath('tabengine_logo.png')} alt="" width={42} height={42} decoding="async" />
            </ToolbarButton>
            {isAppMenuOpen && (
              <div className="app-menu-popover" role="menu">
                <button
                  className={appView === 'main' ? 'active' : ''}
                  type="button"
                  role="menuitem"
                  onClick={() => switchAppView('main')}
                >
                  <strong>Tab Engine</strong>
                  <span>Main app</span>
                </button>
                <button
                  className={appView === 'preferences' ? 'active' : ''}
                  type="button"
                  role="menuitem"
                  onClick={() => switchAppView('preferences')}
                >
                  <strong>Preferences</strong>
                  <span>User settings</span>
                </button>
              </div>
            )}
          </div>

          <div className="app-brand">
            <span>Tab Engine</span>
          </div>

          <div className="transport-cluster" role="group" aria-label="Playback controls">
            <ToolbarButton className="icon-button transport-button transport-skip-btn" onClick={seekToSongStart} isDisabled={!score} aria-label="Skip to start" tooltip="Skip to start">
              <Icon name="skip-back" />
            </ToolbarButton>
            <ToolbarButton className="icon-button transport-button" onClick={handleRewindBar} isDisabled={!score} aria-label="Rewind" tooltip="Rewind 1 bar">
              <Icon name="rewind" />
            </ToolbarButton>
            <ToolbarButton className="play-button" onClick={handlePlayPause} isDisabled={!score} aria-label={isPlaying ? 'Pause' : 'Play'} tooltip={isPlaying ? 'Pause (Space)' : 'Play (Space)'}>
              <Icon name={isPlaying ? 'pause' : 'play'} />
            </ToolbarButton>
            <ToolbarButton className="icon-button transport-button" onClick={handleForwardBar} isDisabled={!score} aria-label="Forward" tooltip="Forward 1 bar">
              <Icon name="fast-forward" />
            </ToolbarButton>
            <ToolbarButton className="icon-button transport-button transport-stop-btn" onClick={handleStop} isDisabled={!score} aria-label="Stop" tooltip="Stop">
              <Icon name="stop" />
            </ToolbarButton>
            <ToolbarButton
              className={`icon-button count-in-toggle-button ${isLoopEnabled ? 'active' : ''}`}
              onClick={toggleLoop}
              isDisabled={!score}
              aria-pressed={isLoopEnabled}
              aria-label="Loop playback"
              tooltip={
                isLoopEnabled
                  ? loopBarRange
                    ? `Looping bars ${loopBarRange.startBar + 1}–${loopBarRange.endBar + 1} (L)`
                    : 'Looping full song (L)'
                  : 'Enable loop (L, or [ and ] to set bars)'
              }
            >
              <Icon name="loop" />
            </ToolbarButton>
            <div className="time-readout">
              <span ref={currentTimeSpanRef}>0:00</span>
              <span>/</span>
              <span ref={endTimeSpanRef}>0:00</span>
            </div>
            <div
              className={`audio-mode-segmented ${studioSnapshot.isRenderingAny ? 'is-rendering' : ''}`}
              role="group"
              aria-label="Audio playback engine"
              style={{
                '--tab-count': 2,
                '--active-index': studioSnapshot.playbackMode === 'studio' ? 1 : 0
              } as React.CSSProperties}
            >
              <button
                type="button"
                className={studioSnapshot.playbackMode === 'classic' ? 'active' : ''}
                aria-pressed={studioSnapshot.playbackMode === 'classic'}
                disabled={!score}
                title="Play all tracks with built-in MIDI synthesizer"
                onClick={() => handleSetAudioPlaybackMode('classic')}
              >
                MIDI
              </button>
              <button
                type="button"
                className={studioSnapshot.playbackMode === 'studio' ? 'active' : ''}
                aria-pressed={studioSnapshot.playbackMode === 'studio'}
                disabled={!score}
                title={
                  studioSnapshot.hasAnyRenderedStem
                    ? `Play rendered Studio Engine tracks (${studioSnapshot.renderedTrackCount}/${studioSnapshot.totalTrackCount} ready)`
                    : 'Generate realistic Studio Engine audio for all tracks'
                }
                onClick={() => handleSetAudioPlaybackMode('studio')}
              >
                Studio Engine
                {studioSnapshot.isRenderingAny ? (
                  <span className="studio-spinner" aria-hidden="true" />
                ) : studioSnapshot.hasAnyRenderedStem ? (
                  <span className="audio-mode-count">
                    {studioSnapshot.renderedTrackCount}/{studioSnapshot.totalTrackCount}
                  </span>
                ) : null}
              </button>
            </div>
            <div className="history-cluster" role="group" aria-label="History controls">
              <ToolbarButton
                className="icon-button history-button"
                isDisabled={!historyMeta.undoLabel}
                onClick={handleUndo}
                aria-label="Undo"
                tooltip={historyMeta.undoLabel ? `Undo: ${historyMeta.undoLabel} (Ctrl+Z)` : 'Nothing to undo (Ctrl+Z)'}
              >
                <Icon name="undo" />
              </ToolbarButton>
              <ToolbarButton
                className="icon-button history-button"
                isDisabled={!historyMeta.redoLabel}
                onClick={handleRedo}
                aria-label="Redo"
                tooltip={historyMeta.redoLabel ? `Redo: ${historyMeta.redoLabel} (Ctrl+Y)` : 'Nothing to redo (Ctrl+Y)'}
              >
                <Icon name="redo" />
              </ToolbarButton>
            </div>
          </div>

          <div className="song-title-nav" ref={songDropdownRef}>
            <div className="song-title-nav-track">
              <ToolbarButton
                className="song-nav-button previous-song"
                isDisabled={!previousPlaylistSong}
                onClick={() => previousPlaylistSong && switchPlaylistSong(previousPlaylistSong)}
                tooltip={previousPlaylistSong ? `Previous song: ${formatSongPreview(previousPlaylistSong)}` : 'No previous song'}
                aria-label={previousPlaylistSong ? `Previous song: ${formatSongPreview(previousPlaylistSong)}` : 'No previous song'}
              >
                <Icon name="song-prev" />
                <span>
                  <small>Previous</small>
                  <strong>{previousPlaylistSong?.title || '-'}</strong>
                </span>
              </ToolbarButton>

              <button
                type="button"
                className={`song-title-block ${!score ? 'is-empty' : ''} ${activeAlbumArt ? 'has-album-art' : ''} ${isSongDropdownOpen ? 'open' : ''}`}
                onClick={handleSongTitleClick}
                aria-haspopup="menu"
                aria-expanded={isSongDropdownOpen}
                title={score ? `${songTitle} — ${songArtist} (click to switch songs)` : 'No song loaded yet (click to open or try demo)'}
                aria-label={score ? `Switch song. Current song: ${songTitle}` : 'No song loaded yet. Open song switcher'}
              >
                {activeAlbumArt && (
                  <img
                    className="song-title-artwork"
                    src={activeAlbumArt.thumbUrl}
                    alt={`${songTitle} album art`}
                    width={36}
                    height={36}
                    decoding="async"
                    onError={() => markArtUrlFailed(activeAlbumArt.thumbUrl)}
                  />
                )}
                <div className="song-title-copy">
                  <div className="song-title-line">
                    <strong>{score ? songTitle : 'No song loaded yet'}</strong>
                    {score && hasUnsavedChanges && (
                      <span className="unsaved-dot" title="Unsaved changes" aria-label="Unsaved changes" />
                    )}
                  </div>
                  {score && <span className="song-title-artist">{songArtist}</span>}
                </div>
                <span className="song-title-chevron" aria-hidden="true">
                  <Icon name="chevron-down" />
                </span>
              </button>

              <ToolbarButton
                className="song-nav-button next-song"
                isDisabled={!nextPlaylistSong}
                onClick={() => nextPlaylistSong && switchPlaylistSong(nextPlaylistSong)}
                tooltip={nextPlaylistSong ? `Next song: ${formatSongPreview(nextPlaylistSong)}` : 'No next song'}
                aria-label={nextPlaylistSong ? `Next song: ${formatSongPreview(nextPlaylistSong)}` : 'No next song'}
              >
                <span>
                  <small>Next</small>
                  <strong>{nextPlaylistSong?.title || '-'}</strong>
                </span>
                <Icon name="song-next" />
              </ToolbarButton>
            </div>

            {isSongDropdownOpen && (
              <div className="song-dropdown-popover" role="menu" aria-label="Loaded songs">
                {playlist.length > 0 ? (
                  <div className="song-dropdown-list">
                    {playlist.map((song, index) => {
                      const songArt = resolveAlbumArt({
                        title: song.title,
                        artist: song.artist,
                        album: song.album
                      });
                      const isActive = song.id === activePlaylistId;
                      return (
                        <button
                          key={song.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          className={`song-dropdown-item ${isActive ? 'active' : ''}`}
                          onClick={() => {
                            setIsSongDropdownOpen(false);
                            if (appView !== 'main') setAppView('main');
                            switchPlaylistSong(song);
                          }}
                        >
                          {songArt ? (
                            <img
                              className="song-dropdown-art"
                              src={songArt.thumbUrl}
                              alt=""
                              width={34}
                              height={34}
                              loading="lazy"
                              decoding="async"
                              onError={() => markArtUrlFailed(songArt.thumbUrl)}
                            />
                          ) : (
                            <span className="song-dropdown-index">{index + 1}</span>
                          )}
                          <span className="song-dropdown-meta">
                            <strong>
                              {song.title}
                              {song.isDirty && <span className="unsaved-dot inline" title="Unsaved changes" />}
                            </strong>
                            <small>
                              {song.artist}
                              {song.album ? ` · ${song.album}` : ''}
                            </small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="song-dropdown-empty">
                    <strong>No songs loaded yet</strong>
                    <span>Load a Guitar Pro file or start with the built-in demo.</span>
                    <button
                      type="button"
                      className="song-dropdown-demo-btn"
                      onClick={() => {
                        setIsSongDropdownOpen(false);
                        loadDemo();
                      }}
                    >
                      Try Demo
                    </button>
                  </div>
                )}

                <div className="song-dropdown-footer">
                  <button
                    type="button"
                    onClick={() => {
                      setIsSongDropdownOpen(false);
                      setIsNewSongDialogOpen(true);
                    }}
                  >
                    <Icon name="file-plus" />
                    <span>New tab</span>
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      setIsSongDropdownOpen(false);
                      toolbarFileInputRef.current?.click();
                    }}
                  >
                    <img src={assetPath('music-icons/icons8-rhythm-100.png')} alt="" width={16} height={16} decoding="async" />
                    <span>Load song</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="song-stats">
            <div className="tempo-control" role="group" aria-label="Tempo control">
              <ToolbarButton
                className={`icon-button count-in-toggle-button ${isCountInEnabled ? 'active' : ''}`}
                onClick={toggleCountIn}
                aria-pressed={isCountInEnabled}
                aria-label="Count-in"
                tooltip={isCountInEnabled ? 'Count-in: On (1 bar before playback)' : 'Count-in: Off (1 bar before playback)'}
              >
                <Icon name="count-in" />
              </ToolbarButton>
              <span className="tempo-label">
                <ToolbarButton
                  className={`icon-button metronome-toggle-button ${isMetronomeEnabled ? 'active' : ''}`}
                  onClick={toggleMetronome}
                  aria-pressed={isMetronomeEnabled}
                  aria-label="Metronome"
                  tooltip={isMetronomeEnabled ? 'Metronome: On' : 'Metronome: Off'}
                >
                  <img src={assetPath('music-icons/icons8-metronome-100.png')} alt="" width={100} height={100} decoding="async" />
                </ToolbarButton>
                <span className="tempo-label-text">Tempo</span>
              </span>
              <input
                className="tempo-slider"
                type="range"
                min="30"
                max="240"
                step="1"
                value={Math.round(tempo)}
                style={{ '--slider-pct': `${Math.max(0, Math.min(100, ((Math.round(tempo) - 30) / 210) * 100))}%` } as React.CSSProperties}
                disabled={!score}
                onChange={(e) => updateTempo(parseInt(e.target.value, 10) || 30)}
                aria-label="Tempo"
                title={score ? `Tempo: ${Math.round(tempo)} BPM` : 'Tempo (load a song to adjust)'}
              />
              <div className="tempo-number-control">
                <input
                  className="tempo-number"
                  type="number"
                  min="30"
                  max="240"
                  value={tempoDraft ?? String(Math.round(tempo))}
                  disabled={!score}
                  onChange={(e) => setTempoDraft(e.target.value)}
                  onBlur={commitTempoDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      commitTempoDraft();
                      e.currentTarget.blur();
                    } else if (e.key === 'Escape') {
                      setTempoDraft(null);
                      e.currentTarget.blur();
                    }
                  }}
                  aria-label="Tempo BPM"
                  title={score ? `Tempo: ${Math.round(tempo)} BPM (30–240)` : 'Tempo BPM (load a song to edit)'}
                />
                <div className="tempo-stepper">
                  <ToolbarButton
                    className="tempo-step-button tempo-step-up"
                    isDisabled={!score}
                    onClick={() => updateTempo(tempo + 1)}
                    tabIndex={-1}
                    aria-label="Increase tempo"
                    tooltip="Increase tempo (+1 BPM)"
                  />
                  <ToolbarButton
                    className="tempo-step-button tempo-step-down"
                    isDisabled={!score}
                    onClick={() => updateTempo(tempo - 1)}
                    tabIndex={-1}
                    aria-label="Decrease tempo"
                    tooltip="Decrease tempo (-1 BPM)"
                  />
                </div>
              </div>
              <span className="tempo-unit">BPM</span>
              <ToolbarButton className="icon-button tempo-reset-button" isDisabled={!score} onClick={resetTempo} aria-label="Reset tempo to score default" tooltip="Reset tempo to score default">
                <Icon name="reset" />
              </ToolbarButton>
            </div>

            <ToolbarButton
              className={`icon-button count-in-toggle-button toolbar-fretboard-btn ${showFretboard ? 'active' : ''}`}
              onClick={handleToggleFretboard}
              aria-pressed={showFretboard}
              aria-label={
                effectiveVisualizerMode === 'drums'
                  ? 'Live drum kit'
                  : effectiveVisualizerMode === 'keyboard'
                    ? 'Live keyboard'
                    : 'Live fretboard'
              }
              tooltip={
                effectiveVisualizerMode === 'drums'
                  ? showFretboard
                    ? 'Hide live drum kit (F)'
                    : 'Show live drum kit (F)'
                  : effectiveVisualizerMode === 'keyboard'
                    ? showFretboard
                      ? 'Hide live keyboard (F)'
                      : 'Show live keyboard (F)'
                    : showFretboard
                      ? 'Hide live fretboard (F)'
                      : 'Show live fretboard (F)'
              }
            >
              <Icon
                name={
                  effectiveVisualizerMode === 'drums'
                    ? 'drums'
                    : effectiveVisualizerMode === 'keyboard'
                      ? 'keyboard'
                      : 'fretboard'
                }
              />
            </ToolbarButton>

            <ToolbarButton
              className={`icon-button count-in-toggle-button toolbar-tuner-btn ${isTunerDialogOpen ? 'active' : ''}`}
              onClick={() => setIsTunerDialogOpen(true)}
              aria-pressed={isTunerDialogOpen}
              aria-label="Chromatic tuner"
              tooltip="Open chromatic tuner"
            >
              <Icon name="tuner" />
            </ToolbarButton>

            <button
              type="button"
              className={[
                'practice-trigger-button',
                hasActivePracticeTools ? 'has-active-tools' : '',
                hasActiveMobilePracticeTools ? 'has-mobile-active-tools' : ''
              ].filter(Boolean).join(' ')}
              title="Practice Studio: Tempo, Metronome, A–B Loop, Speed Trainer, Pitch Shift, Master Volume"
              {...({ popoverTarget: practicePopoverId } as Record<string, string>)}
            >
              <span className="practice-desktop-label">Practice</span>
              <span className="practice-tablet-bpm">{score ? `${Math.round(tempo)} BPM` : 'Practice'}</span>
              {speedTrainer.enabled && (
                <em className="practice-badge">{speedTrainer.currentPercent}%</em>
              )}
              {!speedTrainer.enabled && globalTransposeSemitones !== 0 && (
                <em className="practice-badge">
                  {globalTransposeSemitones > 0 ? `+${globalTransposeSemitones}` : globalTransposeSemitones}st
                </em>
              )}
            </button>
          </div>

          <div className="zoom-controls" role="group" aria-label="Zoom controls">
            <ToolbarButton className="icon-button" onClick={() => updateZoomPercent(zoom * 100 - 10)} aria-label="Zoom out" tooltip="Zoom out (-10%)"><Icon name="minus" /></ToolbarButton>
            <div className="zoom-percent-control">
              <input
                className="zoom-percent-input"
                type="number"
                min="50"
                max="300"
                value={zoomDraft ?? String(Math.round(zoom * 100))}
                onChange={(e) => setZoomDraft(e.target.value)}
                onBlur={commitZoomDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitZoomDraft();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    setZoomDraft(null);
                    e.currentTarget.blur();
                  }
                }}
                aria-label="Zoom percentage"
                title="Zoom percentage (50%–300%)"
              />
              <span>%</span>
            </div>
            <ToolbarButton className="icon-button" onClick={() => updateZoomPercent(zoom * 100 + 10)} aria-label="Zoom in" tooltip="Zoom in (+10%)"><Icon name="plus" /></ToolbarButton>
          </div>

          <div className="file-actions" role="group" aria-label="File and view actions">
            <ToolbarButton className="ghost-button toolbar-demo-btn" onClick={loadDemo} tooltip={`Load built-in demo song (${DEMO_SONG_TITLE})`}>Demo</ToolbarButton>
            <button
              type="button"
              className={[
                'save-trigger-button',
                score && hasUnsavedChanges ? 'has-unsaved' : ''
              ].filter(Boolean).join(' ')}
              title={
                !score
                  ? 'Load or create a song to save or export'
                  : hasUnsavedChanges
                    ? 'Save & Export (unsaved changes)'
                    : 'Save & Export (Ctrl+S)'
              }
              aria-label={hasUnsavedChanges ? 'Save and export (unsaved changes)' : 'Save and export'}
              {...({ popoverTarget: savePopoverId } as Record<string, string>)}
            >
              <Icon name="save" />
              <span className="save-trigger-label">Save</span>
              {score && hasUnsavedChanges && <i className="unsaved-dot" aria-hidden="true" />}
            </button>
            <ToolbarButton
              className="file-input-label toolbar-load-btn"
              onClick={() => toolbarFileInputRef.current?.click()}
              tooltip={`Open a score file (${SUPPORTED_IMPORT_SUMMARY})`}
            >
              <img src={assetPath('music-icons/icons8-rhythm-100.png')} alt="" width={100} height={100} decoding="async" />
              <span className="load-song-label">Load song</span>
              <span className="load-song-short-label">Load</span>
            </ToolbarButton>
            <input
              ref={toolbarFileInputRef}
              type="file"
              accept={SUPPORTED_IMPORT_ACCEPT}
              onChange={handleFileChange}
              tabIndex={-1}
              aria-hidden="true"
            />
            <ToolbarButton
              className="icon-button theme-toggle-button"
              onClick={toggleThemeMode}
              aria-label={themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              tooltip={themeMode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              <Icon name={themeMode === 'dark' ? 'moon' : 'sun'} />
            </ToolbarButton>
            <ToolbarButton
              className="icon-button fullscreen-button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              tooltip={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            >
              <Icon name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'} />
            </ToolbarButton>

            <div className="toolbar-more-menu" ref={moreMenuRef}>
              <ToolbarButton
                className={`icon-button more-menu-trigger ${isMoreMenuOpen ? 'active' : ''}`}
                aria-label="More actions and view tools"
                tooltip={isMoreMenuOpen ? '' : 'More tools & actions'}
                aria-expanded={isMoreMenuOpen}
                onClick={() => setIsMoreMenuOpen(open => !open)}
              >
                <Icon name="more" />
              </ToolbarButton>
              {isMoreMenuOpen && (
                <div className="more-menu-popover" role="menu" aria-label="More tools and actions">
                  <div className="more-menu-section more-menu-zoom-section">
                    <span className="more-menu-section-label">Zoom</span>
                    <div className="more-menu-zoom-row">
                      <button
                        type="button"
                        onClick={() => updateZoomPercent(zoom * 100 - 10)}
                        aria-label="Zoom out"
                      >
                        <Icon name="minus" />
                      </button>
                      <button
                        type="button"
                        className="more-menu-zoom-reset"
                        onClick={() => updateZoomPercent(100)}
                        title="Reset zoom to 100%"
                      >
                        {Math.round(zoom * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoomPercent(zoom * 100 + 10)}
                        aria-label="Zoom in"
                      >
                        <Icon name="plus" />
                      </button>
                    </div>
                  </div>

                  <div className="more-menu-section">
                    <span className="more-menu-section-label">File</span>
                    <div className="more-menu-grid">
                      <button
                        type="button"
                        role="menuitem"
                        className="more-menu-primary-action"
                        onClick={() => {
                          setIsMoreMenuOpen(false);
                          toolbarFileInputRef.current?.click();
                        }}
                      >
                        <img src={assetPath('music-icons/icons8-rhythm-100.png')} alt="" width={16} height={16} decoding="async" />
                        <span>Load song</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsMoreMenuOpen(false);
                          setIsNewSongDialogOpen(true);
                        }}
                      >
                        <Icon name="file-plus" />
                        <span>New song</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setIsMoreMenuOpen(false);
                          loadDemo();
                        }}
                      >
                        <Icon name="play" />
                        <span>Demo</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => openPopoverById(savePopoverId)}
                      >
                        <Icon name="save" />
                        <span>Save / Export</span>
                      </button>
                    </div>
                  </div>

                  <div className="more-menu-section more-menu-edit-section">
                    <span className="more-menu-section-label">Playback &amp; History</span>
                    <div className="more-menu-grid">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!historyMeta.undoLabel}
                        onClick={() => handleUndo()}
                      >
                        <Icon name="undo" />
                        <span>Undo</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!historyMeta.redoLabel}
                        onClick={() => handleRedo()}
                      >
                        <Icon name="redo" />
                        <span>Redo</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={!score}
                        onClick={() => {
                          seekToSongStart();
                          setIsMoreMenuOpen(false);
                        }}
                      >
                        <Icon name="skip-back" />
                        <span>To start</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={isMetronomeEnabled ? 'active' : ''}
                        onClick={toggleMetronome}
                      >
                        <Icon name="metronome" />
                        <span>Metronome</span>
                      </button>
                    </div>
                  </div>

                  <div className="more-menu-section">
                    <span className="more-menu-section-label">Tools &amp; View</span>
                    <div className="more-menu-grid">
                      <button
                        type="button"
                        role="menuitem"
                        className={scoreLayoutMode === 'horizontal' ? 'active' : ''}
                        onClick={() => {
                          applyScoreLayoutMode(scoreLayoutMode === 'horizontal' ? 'page' : 'horizontal');
                          setIsMoreMenuOpen(false);
                        }}
                      >
                        <Icon name="layout-horizontal" />
                        <span>{scoreLayoutMode === 'horizontal' ? 'Strip: On' : 'Horizontal'}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={showFretboard ? 'active' : ''}
                        onClick={() => {
                          handleToggleFretboard();
                          setIsMoreMenuOpen(false);
                        }}
                      >
                        <Icon
                          name={
                            effectiveVisualizerMode === 'drums'
                              ? 'drums'
                              : effectiveVisualizerMode === 'keyboard'
                                ? 'keyboard'
                                : 'fretboard'
                          }
                        />
                        <span>
                          {effectiveVisualizerMode === 'drums'
                            ? 'Drum Kit'
                            : effectiveVisualizerMode === 'keyboard'
                              ? 'Keyboard'
                              : 'Fretboard'}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className={isTunerDialogOpen ? 'active' : ''}
                        onClick={() => {
                          setIsMoreMenuOpen(false);
                          setIsTunerDialogOpen(true);
                        }}
                      >
                        <Icon name="tuner" />
                        <span>Tuner</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={toggleThemeMode}
                      >
                        <Icon name={themeMode === 'dark' ? 'sun' : 'moon'} />
                        <span>{themeMode === 'dark' ? 'Light theme' : 'Dark theme'}</span>
                      </button>
                      {canFullscreen && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            toggleFullscreen();
                            setIsMoreMenuOpen(false);
                          }}
                        >
                          <Icon name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'} />
                          <span>{isFullscreen ? 'Exit full' : 'Fullscreen'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="more-menu-mobile-footer">
                    <span>
                      Made by{' '}
                      <a href="http://sebastianungureanu.com/" target="_blank" rel="noreferrer">
                        Sebastian Ungureanu
                      </a>
                    </span>
                    <a
                      href="https://github.com/sebastian-ungureanu/tabengine"
                      target="_blank"
                      rel="noreferrer"
                    >
                      GitHub
                    </a>
                  </div>
                </div>
              )}
            </div>
          </div>

          <PracticePopover
            popoverId={practicePopoverId}
            scoreLoaded={Boolean(score)}
            totalBars={score?.masterBars.length ?? 0}
            currentBarIndex={currentBarIndex}
            isLoopEnabled={isLoopEnabled}
            loopBarRange={loopBarRange}
            onToggleLoop={toggleLoop}
            onSetLoopStartAtCurrent={setLoopStartAtCurrent}
            onSetLoopEndAtCurrent={setLoopEndAtCurrent}
            onLoopCurrentBar={loopCurrentBar}
            onUpdateLoopBars={handleUpdateLoopBars}
            onClearLoop={clearLoop}
            speedTrainer={speedTrainer}
            onUpdateSpeedTrainer={handleUpdateSpeedTrainer}
            onRestartSpeedTrainer={restartSpeedTrainer}
            masterVolumePercent={masterVolumePercent}
            onMasterVolumeChange={handleMasterVolumeChange}
            globalTransposeSemitones={globalTransposeSemitones}
            onGlobalTransposeChange={handleGlobalTransposeChange}
            showFretboard={showFretboard}
            visualizerLabel={
              effectiveVisualizerMode === 'drums'
                ? 'Live Visual Drum Kit'
                : effectiveVisualizerMode === 'keyboard'
                  ? 'Live Visual Keyboard'
                  : 'Live Visual Fretboard'
            }
            onToggleFretboard={handleToggleFretboard}
            onOpenTuner={() => setIsTunerDialogOpen(true)}
            tempo={tempo}
            onUpdateTempo={updateTempo}
            onResetTempo={resetTempo}
            isMetronomeEnabled={isMetronomeEnabled}
            onToggleMetronome={toggleMetronome}
            isCountInEnabled={isCountInEnabled}
            onToggleCountIn={toggleCountIn}
          />
          <Suspense fallback={null}>
            <SaveExportPopover
              popoverId={savePopoverId}
              scoreLoaded={Boolean(score)}
              songTitle={score ? songTitle : 'No song loaded'}
              hasUnsavedChanges={hasUnsavedChanges}
              lastSavedAt={lastSavedAt}
              lastAutosavedAt={lastAutosavedAt}
              exportNotice={exportNotice}
              isSaving={isSaving}
              renderedStemCount={studioSnapshot.renderedTrackCount + studioSnapshot.staleTrackCount}
              totalTrackCount={studioSnapshot.totalTrackCount}
              estimatedBundleBytes={studioSnapshot.estimatedBundleBytes}
              onSaveGp={() => void handleSaveGp(false)}
              onSaveGpAs={() => void handleSaveGp(true)}
              onSaveStudioBundle={() => void handleSaveStudioBundle()}
              onExportMixdownOgg={() => void handleExportMixdown('ogg')}
              onExportMixdownWav={() => void handleExportMixdown('wav')}
              onExportMidi={() => void handleExportMidi()}
              onExportAlphaTex={() => void handleExportAlphaTex()}
              onPrintPdf={handlePrintPdf}
            />
          </Suspense>
        </header>

        <div className={`app-view-shell ${appView !== 'main' ? 'hidden-view' : ''}`}>
          <div className={[
            'workspace-layout',
            activeDrawer !== 'none' ? `has-drawer-${activeDrawer}` : '',
            drawerTransitionsEnabled ? 'drawer-transitions-enabled' : '',
            isLeftPanelCollapsed ? 'left-collapsed' : '',
            isRightPanelCollapsed ? 'right-collapsed' : ''
          ].filter(Boolean).join(' ')}>
            <div
              className={`mobile-drawer-backdrop ${activeDrawer !== 'none' ? 'visible' : ''}`}
              onClick={() => setActiveDrawer('none')}
              aria-hidden="true"
            />
            <aside className={`left-panel ${activeDrawer === 'left' ? 'drawer-open' : ''}`}>
              <div className="mobile-drawer-header">
                <strong>Tracks &amp; Score</strong>
                <button
                  type="button"
                  className="icon-button mobile-drawer-close"
                  onClick={() => setActiveDrawer('none')}
                  aria-label="Close tracks panel"
                >
                  <Icon name="close" />
                </button>
              </div>
              <div
                className="panel-tabs"
                style={{
                  '--tab-count': 3,
                  '--active-index': leftPanelTab === 'tabs' ? 0 : leftPanelTab === 'chords' ? 1 : 2
                } as React.CSSProperties}
              >
                <button className={leftPanelTab === 'tabs' ? 'active' : ''} type="button" onClick={() => setLeftPanelTab('tabs')}>Tabs</button>
                <button className={leftPanelTab === 'chords' ? 'active' : ''} type="button" onClick={() => setLeftPanelTab('chords')}>Chords</button>
                <button className={leftPanelTab === 'lyrics' ? 'active' : ''} type="button" onClick={() => setLeftPanelTab('lyrics')}>Lyrics</button>
              </div>

              {leftPanelTab === 'tabs' && (
                <>
                  <section className="panel-section collapsible-panel-section display-section">
                    {renderSidebarSectionHeader('display', 'Display')}
                    <div
                      className="collapsible-section-content notation-toggle-list"
                      id={getSidebarSectionContentId('display')}
                      hidden={isSidebarSectionCollapsed('display')}
                    >
                      <div className="display-layout-row">
                        <span>Layout</span>
                        <div
  className="display-layout-segmented"
  role="group"
  aria-label="Score layout mode"
  style={{
    '--tab-count': 2,
    '--active-index': scoreLayoutMode === 'horizontal' ? 1 : 0
  } as React.CSSProperties}
>
                          <button
                            type="button"
                            className={scoreLayoutMode === 'page' ? 'active' : ''}
                            aria-pressed={scoreLayoutMode === 'page'}
                            onClick={() => applyScoreLayoutMode('page')}
                          >
                            Page
                          </button>
                          <button
                            type="button"
                            className={scoreLayoutMode === 'horizontal' ? 'active' : ''}
                            aria-pressed={scoreLayoutMode === 'horizontal'}
                            onClick={() => applyScoreLayoutMode('horizontal')}
                          >
                            Horizontal
                          </button>
                        </div>
                      </div>
                      <label className="notation-toggle">
                        <span>Musical notation</span>
                        <input
                          type="checkbox"
                          checked={showStandardNotation}
                          disabled={!score || (!showTablature && showStandardNotation)}
                          onChange={(e) => applyNotationVisibility(e.target.checked, showTablature)}
                        />
                      </label>
                      <label className="notation-toggle">
                        <span>Tabs</span>
                        <input
                          type="checkbox"
                          checked={showTablature}
                          disabled={!score || (!showStandardNotation && showTablature)}
                          onChange={(e) => applyNotationVisibility(showStandardNotation, e.target.checked)}
                        />
                      </label>
                      {showTabDurationToggle && (
                        <label className="notation-toggle contextual-toggle">
                          <span>Note durations</span>
                          <input
                            type="checkbox"
                            checked={showTabNoteDurations}
                            disabled={!score}
                            onChange={(e) => applyTabNoteDurations(e.target.checked)}
                          />
                        </label>
                      )}
                      <label className="notation-toggle">
                        <span>Dark score sheet</span>
                        <input
                          type="checkbox"
                          checked={scoreSurfaceMode === 'dark'}
                          onChange={(e) => applyScoreSurfaceMode(e.target.checked ? 'dark' : 'paper')}
                        />
                      </label>
                    </div>
                  </section>

                  <section className="panel-section tracks-section">
                    <div className="section-title-row">
                      <h2>Tracks</h2>
                      <button
                        className="icon-button"
                        type="button"
                        disabled={!score}
                        onClick={openAddTrackDialog}
                        title={score ? 'Add a new track' : 'Load a song to add tracks'}
                        aria-label="Add track"
                      >
                        <Icon name="plus" />
                      </button>
                    </div>
                    {score && (
                      <div className={`studio-audio-bar ${studioSnapshot.isRenderingAny ? 'is-rendering' : ''}`}>
                        <div className="studio-audio-bar-top">
                          <div className="studio-audio-bar-copy">
                            <span className="studio-audio-bar-title">
                              {studioSnapshot.isRenderingAny && (
                                <span className="studio-spinner" aria-hidden="true" />
                              )}
                              <strong>Studio Engine</strong>
                            </span>
                            <small>
                              {studioSnapshot.isRenderingAny
                                ? `Rendering (${studioSnapshot.renderedTrackCount}/${studioSnapshot.totalTrackCount})…`
                                : studioSnapshot.allTracksRendered
                                  ? `All ${studioSnapshot.totalTrackCount} tracks ready`
                                  : studioSnapshot.renderedTrackCount > 0
                                    ? `${studioSnapshot.renderedTrackCount}/${studioSnapshot.totalTrackCount} tracks rendered`
                                    : studioSnapshot.hasNativeVstHost
                                      ? 'Native VST Host ready'
                                      : 'NAM WASM · Client-side'}
                            </small>
                          </div>
                          {studioSnapshot.isRenderingAny ? (
                            <button
                              type="button"
                              className="studio-bar-action cancel"
                              onClick={handleCancelAllRenders}
                            >
                              Cancel
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="studio-bar-action primary"
                              disabled={studioSnapshot.allTracksRendered && studioSnapshot.staleTrackCount === 0}
                              onClick={handleRenderAllTracks}
                              title="Generate realistic Studio audio for all tracks"
                            >
                              {studioSnapshot.allTracksRendered && studioSnapshot.staleTrackCount === 0
                                ? 'All Ready'
                                : studioSnapshot.renderedTrackCount > 0
                                  ? 'Render Rest'
                                  : 'Generate All'}
                            </button>
                          )}
                        </div>
                        {studioSnapshot.isRenderingAny && studioSnapshot.totalTrackCount > 0 && (
                          <div className="studio-audio-bar-progress" aria-hidden="true">
                            <div
                              className="studio-audio-bar-progress-fill"
                              style={{
                                width: `${Math.max(
                                  4,
                                  Math.min(
                                    100,
                                    (Object.values(studioSnapshot.trackStates).reduce(
                                      (acc, st) =>
                                        acc + (st.status === 'ready' ? 1 : st.status === 'rendering' ? st.progress : 0),
                                      0
                                    ) /
                                      studioSnapshot.totalTrackCount) *
                                      100
                                  )
                                ).toFixed(1)}%`
                              }}
                            />
                          </div>
                        )}
                        <div className="studio-audio-bar-controls">
                          <div
                            className="display-layout-segmented studio-mode-switch"
                            role="group"
                            aria-label="Global audio mode"
                            style={{
                              '--tab-count': 2,
                              '--active-index': studioSnapshot.playbackMode === 'studio' ? 1 : 0
                            } as React.CSSProperties}
                          >
                            <button
                              type="button"
                              className={studioSnapshot.playbackMode === 'classic' ? 'active' : ''}
                              aria-pressed={studioSnapshot.playbackMode === 'classic'}
                              onClick={() => handleSetAudioPlaybackMode('classic')}
                            >
                              MIDI
                            </button>
                            <button
                              type="button"
                              className={studioSnapshot.playbackMode === 'studio' ? 'active' : ''}
                              aria-pressed={studioSnapshot.playbackMode === 'studio'}
                              disabled={!score}
                              title={
                                studioSnapshot.hasAnyRenderedStem
                                  ? `Play rendered Studio Engine tracks (${studioSnapshot.renderedTrackCount}/${studioSnapshot.totalTrackCount} ready)`
                                  : 'Generate realistic Studio Engine audio for all tracks'
                              }
                              onClick={() => handleSetAudioPlaybackMode('studio')}
                            >
                              {studioSnapshot.isRenderingAny && (
                                <span className="studio-spinner" aria-hidden="true" />
                              )}
                              <span>Studio Engine</span>
                            </button>
                          </div>
                          {studioSnapshot.hasAnyRenderedStem && (
                            <button
                              type="button"
                              className="studio-bar-save-btn"
                              disabled={isSaving}
                              onClick={() => void handleSaveStudioBundle()}
                              title="Save score and rendered tracks as a portable .tabengine file"
                            >
                              <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                              </svg>
                              <span>Save .tabengine</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    <div
                      ref={sideTrackListRef}
                      className={`side-track-list ${sideTrackDrag ? 'is-reordering' : ''}`}
                    >
                      {score ? (
                        <>
                          {visibleSideTracks.map((track, visiblePos) => {
                            const originalPos = orderedTracks.findIndex(t => t.index === track.index);
                            const settings = trackSettings[track.index] || DEFAULT_TRACK_SETTINGS;
                            const active = activeTrackSet.has(track.index);
                            const trackCategory = getInstrumentCategory(track);
                            const trackAccentColor = INSTRUMENT_COLORS[trackCategory];
                            const volPct = Math.max(0, Math.min(100, (settings.volume / MAX_TRACK_VOLUME) * 100));
                            const panPct = Math.max(0, Math.min(100, ((settings.pan - MIN_PAN) / (MAX_PAN - MIN_PAN)) * 100));
                            const previewBefore = sideTrackDrag !== null && sideTrackDrag.insertIndex === visiblePos && draggedSideTrackModel;
                            return (
                              <div key={track.index} className="side-track-slot">
                                {previewBefore && (
                                  <div
                                    className="side-track-drop-preview"
                                    style={{ '--track-accent': INSTRUMENT_COLORS[getInstrumentCategory(previewBefore)] } as React.CSSProperties}
                                    aria-hidden="true"
                                  >
                                    <InstrumentIcon track={previewBefore} revision={trackNameRevision} className="track-badge" />
                                    <div className="side-track-drop-preview-copy">
                                      <strong>{previewBefore.name}</strong>
                                      <span>
                                        <i className="track-accent-dot" />
                                        Drop here
                                      </span>
                                    </div>
                                  </div>
                                )}
                                <div
                                  data-side-track-other-pos={visiblePos}
                                  style={{ '--track-accent': trackAccentColor } as React.CSSProperties}
                                  className={[
                                    'side-track',
                                    active ? 'active' : ''
                                  ].filter(Boolean).join(' ')}
                                  onPointerDown={(event) => handleSideTrackPointerDown(event, track.index, originalPos)}
                                  onClick={(event) => {
                                    if (suppressTrackClickRef.current) return;
                                    const target = event.target as HTMLElement | null;
                                    if (target?.closest('.side-track-actions, .mini-toggle, .delete-track, .track-mix-control, input')) {
                                      return;
                                    }
                                    toggleTrack(track.index);
                                  }}
                                >
                                  <div className="side-track-header">
                                    <button
                                      className="track-main"
                                      type="button"
                                    >
                                      <InstrumentIcon track={track} revision={trackNameRevision} className="track-badge" />
                                      <span className="track-main-text">
                                        <strong title={track.name}>{track.name}</strong>
                                      </span>
                                    </button>
                                    <span className="track-drag-handle" aria-hidden="true" title="Drag to reorder track">
                                      <Icon name="grip" />
                                    </span>
                                  </div>
                                  <div className="side-track-subrow">
                                    <small className="track-category-label" title={trackCategory}>
                                      <i className="track-accent-dot" aria-hidden="true" />
                                      <span>{trackCategory}</span>
                                    </small>
                                    <div className="side-track-actions">
                                      <button className={`mini-toggle solo ${settings.solo ? 'active' : ''}`} type="button" onClick={() => handleTrackSettingsChange(track.index, { solo: !settings.solo })}>S</button>
                                      <button className={`mini-toggle mute ${settings.mute ? 'active' : ''}`} type="button" onClick={() => handleTrackSettingsChange(track.index, { mute: !settings.mute })}>M</button>
                                      <button
                                        className="mini-toggle delete-track"
                                        type="button"
                                        disabled={orderedTracks.length <= 1}
                                        onClick={() => requestDeleteTrack(track.index)}
                                        aria-label={`Delete ${track.name}`}
                                        title={orderedTracks.length <= 1 ? 'Cannot delete the only track' : `Delete ${track.name}`}
                                      >
                                        <Icon name="trash" />
                                      </button>
                                    </div>
                                  </div>
                                  <div className="side-track-controls">
                                    <label className="track-mix-control track-mix-volume">
                                      <span className="control-label">Vol {settings.volume}</span>
                                      <input
                                        type="range"
                                        min="0"
                                        max={MAX_TRACK_VOLUME}
                                        step="1"
                                        value={settings.volume}
                                        style={{ '--slider-pct': `${volPct}%` } as React.CSSProperties}
                                        draggable={false}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onDragStart={(e) => e.preventDefault()}
                                        onChange={(e) => handleTrackSettingsChange(track.index, { volume: parseInt(e.target.value, 10) })}
                                        aria-label={`${track.name} volume`}
                                      />
                                    </label>
                                    <label className="track-mix-control track-mix-pan">
                                      <span className="control-label">Pan {formatPan(settings.pan)}</span>
                                      <input
                                        type="range"
                                        min={MIN_PAN}
                                        max={MAX_PAN}
                                        step="1"
                                        value={settings.pan}
                                        style={{ '--slider-pct': `${panPct}%` } as React.CSSProperties}
                                        draggable={false}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onDragStart={(e) => e.preventDefault()}
                                        onChange={(e) => handleTrackSettingsChange(track.index, { pan: parseInt(e.target.value, 10) })}
                                        aria-label={`${track.name} pan`}
                                      />
                                    </label>
                                  </div>
                                  <StudioTrackControls
                                    track={track}
                                    state={studioSnapshot.trackStates[track.index]}
                                    hasNativeVstHost={studioSnapshot.hasNativeVstHost}
                                    onSelectTonePreset={handleSelectTrackTonePreset}
                                    onRenderTrack={handleRenderSingleTrack}
                                    onCancelRender={handleCancelTrackRender}
                                  />
                                </div>
                              </div>
                            );
                          })}
                          {sideTrackDrag !== null && sideTrackDrag.insertIndex >= visibleSideTracks.length && draggedSideTrackModel && (
                            <div
                              className="side-track-drop-preview"
                              style={{ '--track-accent': INSTRUMENT_COLORS[getInstrumentCategory(draggedSideTrackModel)] } as React.CSSProperties}
                              aria-hidden="true"
                            >
                              <InstrumentIcon track={draggedSideTrackModel} revision={trackNameRevision} className="track-badge" />
                              <div className="side-track-drop-preview-copy">
                                <strong>{draggedSideTrackModel.name}</strong>
                                <span>
                                  <i className="track-accent-dot" />
                                  Drop here
                                </span>
                              </div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="empty-panel-state">Load a Guitar Pro file to populate tracks.</div>
                      )}
                    </div>
                  </section>

                  <section className="panel-section collapsible-panel-section info-section">
                    {renderSidebarSectionHeader(
                      'info',
                      'Information',
                      metadataSaveNotice ? (
                        <span className="info-save-status" role="status" aria-live="polite">
                          {metadataSaveNotice}
                        </span>
                      ) : undefined
                    )}
                    <div
                      className="collapsible-section-content"
                      id={getSidebarSectionContentId('info')}
                      hidden={isSidebarSectionCollapsed('info')}
                    >
                      {score ? (
                        <form
                          className="info-form"
                          aria-labelledby="info-section-heading"
                          onSubmit={saveMetadata}
                        >
                          <div className="info-fields">
                            {METADATA_FIELDS.map((field, index) => {
                              const isFieldChanged = metadataDraft[field.key] !== savedMetadata[field.key];
                              return (
                                <div
                                  className={`info-field ${isFieldChanged ? 'changed' : ''}`}
                                  key={field.key}
                                >
                                  <label htmlFor={field.id}>{field.label}</label>
                                  <input
                                    id={field.id}
                                    name={field.key}
                                    type="text"
                                    value={metadataDraft[field.key]}
                                    placeholder="-"
                                    enterKeyHint={index < METADATA_FIELDS.length - 1 ? 'next' : 'done'}
                                    onChange={(e) => handleMetadataFieldChange(field.key, e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        e.preventDefault();
                                        resetMetadataDraft();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                  />
                                </div>
                              );
                            })}
                          </div>
                          {hasMetadataChanges && (
                            <div className="info-form-actions">
                              <button
                                type="button"
                                className="info-reset-button"
                                onClick={resetMetadataDraft}
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                className="info-save-button"
                              >
                                Save changes
                              </button>
                            </div>
                          )}
                        </form>
                      ) : (
                        <dl>
                          {METADATA_FIELDS.map(field => (
                            <div key={field.key}>
                              <dt>{field.label}</dt>
                              <dd>-</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  </section>
                </>
              )}

              {leftPanelTab === 'chords' && (
                <section className="chords-panel">
                  <h2>Chords</h2>
                  {songChords.length > 0 ? (
                    <>
                      <div className="chord-diagram-grid">
                        {chordCounts.map(chord => (
                          <button
                            className={`chord-diagram-card ${chord.shape ? 'has-diagram' : ''}`}
                            type="button"
                            key={chord.name}
                            onClick={() => {
                              const firstOccurrence = songChords.find(item => item.name === chord.name);
                              if (firstOccurrence) {
                                onSeek(firstOccurrence.tick);
                                if (window.innerWidth <= 1024) {
                                  setActiveDrawer('none');
                                }
                              }
                            }}
                          >
                            <div className="chord-diagram-card-top">
                              <strong>{chord.name}</strong>
                              <span>{chord.count}</span>
                            </div>
                            {chord.shape && (
                              <Suspense fallback={null}>
                                <ChordDiagram shape={chord.shape} />
                              </Suspense>
                            )}
                          </button>
                        ))}
                      </div>
                      <div className="chord-progression-list">
                        {songChords.map(chord => (
                          <button
                            className="chord-progression-item"
                            type="button"
                            key={chord.id}
                            onClick={() => {
                              onSeek(chord.tick);
                              if (window.innerWidth <= 1024) {
                                setActiveDrawer('none');
                              }
                            }}
                          >
                            <span>Bar {chord.barNumber}</span>
                            <strong>{chord.name}</strong>
                            <small>{chord.trackName}</small>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="chords-empty-state">
                      <div className="coming-soon-graphic chord-graphic" aria-hidden="true">
                        <svg className="empty-state-svg" viewBox="0 0 122 122" aria-hidden="true">
                          <g className="chord-markers" fill="none" stroke="var(--graphic-muted)" strokeWidth="1.5" strokeLinecap="round">
                            <path d="M23.5 13.5 28.5 18.5M28.5 13.5 23.5 18.5" />
                            <circle cx="68" cy="16" r="2.7" />
                            <circle cx="82" cy="16" r="2.7" />
                            <circle cx="96" cy="16" r="2.7" />
                          </g>
                          <rect x="25.5" y="24" width="71" height="3.2" rx="1.2" fill="var(--graphic-nut)" />
                          <g stroke="var(--graphic-fret-line)" strokeWidth="1">
                            <line x1="26" y1="40.5" x2="96" y2="40.5" />
                            <line x1="26" y1="54.5" x2="96" y2="54.5" />
                            <line x1="26" y1="68.5" x2="96" y2="68.5" />
                            <line x1="26" y1="82.5" x2="96" y2="82.5" />
                          </g>
                          <g stroke="var(--graphic-grid-line)" strokeWidth="1.2">
                            <line x1="26" y1="26.5" x2="26" y2="82.5" />
                            <line x1="40" y1="26.5" x2="40" y2="82.5" />
                            <line x1="54" y1="26.5" x2="54" y2="82.5" />
                            <line x1="68" y1="26.5" x2="68" y2="82.5" />
                            <line x1="82" y1="26.5" x2="82" y2="82.5" />
                            <line x1="96" y1="26.5" x2="96" y2="82.5" />
                          </g>
                          <g className="chord-dots" fill="var(--graphic-chord-dot)">
                            <circle cx="40" cy="61.5" r="5.5" />
                            <circle cx="54" cy="47.5" r="5.5" />
                          </g>
                        </svg>
                        <strong>Cmaj7</strong>
                      </div>
                      <h3>No embedded chords</h3>
                      <p>This file does not include chord annotations.</p>
                    </div>
                  )}
                </section>
              )}

              {leftPanelTab === 'lyrics' && (
                <section className="lyrics-panel">
                  <h2>Lyrics</h2>
                  {trackLyrics.length > 0 ? (
                    <div className="lyrics-track-list">
                      {trackLyrics.map(track => (
                        <article className="lyrics-track-card" key={track.trackIndex}>
                          <h3>{track.trackName}</h3>
                          {track.lines.map((line, index) => (
                            <p key={`${track.trackIndex}-${index}`}>{line}</p>
                          ))}
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="lyrics-empty-state">
                      <div className="coming-soon-graphic lyrics-graphic" aria-hidden="true">
                        <svg className="empty-state-svg" viewBox="0 0 122 122" aria-hidden="true">
                          <g className="lyrics-note" fill="var(--graphic-lyric-note)">
                            <path d="M49 24.5 86 18v6.2L49 30.7Z" />
                            <rect x="49" y="25" width="3.4" height="34" rx="1.2" />
                            <rect x="82.6" y="19" width="3.4" height="34" rx="1.2" />
                            <ellipse cx="44" cy="60" rx="7.6" ry="5.5" transform="rotate(-18 44 60)" />
                            <ellipse cx="77.6" cy="54" rx="7.6" ry="5.5" transform="rotate(-18 77.6 54)" />
                          </g>
                          <g fill="var(--graphic-lyric-line)">
                            <rect x="24" y="76" width="74" height="2.6" rx="1.3" />
                            <rect x="31" y="84" width="60" height="2.6" rx="1.3" />
                          </g>
                        </svg>
                        <strong>La</strong>
                      </div>
                      <h3>No embedded lyrics</h3>
                      <p>Lyrics were not found in this Guitar Pro file. Use an authorized public source for the full text.</p>
                      {score && (
                        <a href={lyricSearchUrl} target="_blank" rel="noreferrer">
                          Search public sources
                        </a>
                      )}
                    </div>
                  )}
                </section>
              )}
            </aside>

            <section className="center-stage">
              <div className="editor-stage">
                <ToolbarButton
                  className={`icon-button canvas-sidebar-toggle canvas-sidebar-toggle-left ${isLeftSidebarOpen ? 'active' : ''}`}
                  aria-label={isLeftSidebarOpen ? 'Hide tracks sidebar' : 'Show tracks sidebar'}
                  tooltip={isLeftSidebarOpen ? 'Hide tracks & score sidebar' : 'Show tracks & score sidebar'}
                  aria-pressed={isLeftSidebarOpen}
                  onClick={handleToggleLeftSidebar}
                >
                  <Icon name="panel-left" />
                </ToolbarButton>
                <ToolbarButton
                  className={`icon-button canvas-sidebar-toggle canvas-sidebar-toggle-right ${isRightSidebarOpen ? 'active' : ''}`}
                  aria-label={isRightSidebarOpen ? 'Hide inspector and playlist sidebar' : 'Show inspector and playlist sidebar'}
                  tooltip={isRightSidebarOpen ? 'Hide inspector & playlist' : 'Show inspector & playlist'}
                  aria-pressed={isRightSidebarOpen}
                  onClick={handleToggleRightSidebar}
                >
                  <Icon name="panel-right" />
                  {hasSelection && !isRightSidebarOpen && <i className="drawer-toggle-dot" aria-hidden="true" />}
                </ToolbarButton>
                {score && activeBackdropArtUrl && (
                  <div className="editor-artwork-backdrop" aria-hidden="true">
                    <div className="editor-artwork-half left">
                      <img
                        src={activeBackdropArtUrl}
                        alt=""
                        decoding="async"
                        onError={() => markArtUrlFailed(activeBackdropArtUrl)}
                      />
                    </div>
                    <div className="editor-artwork-half right">
                      <img
                        src={activeBackdropArtUrl}
                        alt=""
                        decoding="async"
                        onError={() => markArtUrlFailed(activeBackdropArtUrl)}
                      />
                    </div>
                  </div>
                )}
                <div className={`editor-container ${!score ? 'has-getting-started' : ''}`}>
                {!score && (
                  <section className="getting-started-screen" aria-labelledby="getting-started-title">
                    <div className="getting-started-panel">
                      <div className="getting-started-hero">
                        <div className="getting-started-hero-copy">
                          <span className="getting-started-kicker">Getting started</span>
                          <h1 id="getting-started-title">How to use Tab Engine</h1>
                          <p className="getting-started-lead">
                            Open Guitar Pro arrangements, mix multi-track instruments, loop tricky bars, and edit tablature directly in your browser.
                          </p>
                        </div>
                        <div className="getting-started-actions">
                          <label className="file-input-label getting-started-cta-primary" title={SUPPORTED_IMPORT_SUMMARY}>
                            <img src={assetPath('music-icons/icons8-rhythm-100.png')} alt="" width={100} height={100} decoding="async" />
                            Load song
                            <input type="file" accept={SUPPORTED_IMPORT_ACCEPT} onChange={handleFileChange} />
                          </label>
                          <button className="ghost-button getting-started-cta-secondary" type="button" onClick={loadDemo}>
                            Try with demo song
                          </button>
                        </div>
                      </div>
                      <ol className="getting-started-steps">
                        {GETTING_STARTED_STEPS.map((step, index) => (
                          <li key={step.title}>
                            <div className="getting-started-card-visual">
                              <img
                                src={step.imageSrc}
                                alt={step.imageAlt}
                                width={400}
                                height={200}
                                decoding="async"
                                {...(index === 0 ? { fetchPriority: 'high' as const } : {})}
                              />
                            </div>
                            <div className="getting-started-card-copy">
                              <span className="getting-started-step-number">{index + 1}</span>
                              <div>
                                <strong>{step.title}</strong>
                                <p>{step.description}</p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  </section>
                )}
                <AlphaTabEditor
                  ref={editorRef}
                  scoreTheme={scoreSurfaceMode}
                  layoutMode={scoreLayoutMode}
                  initialZoom={initialPrefs.zoom}
                  initialMasterVolume={initialPrefs.masterVolumePercent / 100}
                  selectedTabCell={selectedTabCell}
                  isMultiDigitPending={isMultiDigitPending}
                  onScoreLoaded={onScoreLoaded}
                  onPlaybackStatusChanged={setIsPlaying}
                  onTabCellSelect={onTabCellSelect}
                  onPositionChanged={onPositionChanged}
                  onActiveBeatsChanged={handleActiveBeatsChanged}
                  onPlayerFinished={advanceSpeedTrainerOnLoopWrap}
                  onSheetPlaybackRangeSelected={handleSheetPlaybackRangeSelected}
                  onError={handleEditorError}
                />
                </div>
                {score && hasSelection && activeDrawer === 'none' && (
                  <div className="mobile-selection-pill" role="region" aria-label="Selected note actions">
                    <span className="mobile-selection-pill-label">{mobileSelectionLabel}</span>
                    <button
                      type="button"
                      className="mobile-selection-pill-edit"
                      onClick={() => toggleDrawer('right', { rightTab: 'song', expandSection: 'edit-note' })}
                    >
                      Edit
                    </button>
                    {historyMeta.undoLabel && (
                      <button
                        type="button"
                        className="icon-button mobile-selection-pill-icon"
                        onClick={handleUndo}
                        aria-label="Undo"
                      >
                        <Icon name="undo" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button mobile-selection-pill-icon"
                      onClick={() => selectTabCell(null, null, null)}
                      aria-label="Clear selection"
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                )}
              </div>
              {showFretboard && (
                <Suspense fallback={null}>
                  {effectiveVisualizerMode === 'drums' ? (
                    <DrumKitView
                      ref={drumKitRef}
                      track={selectedTrack}
                      selectedBeat={selectedBeatModel}
                      currentBarIndex={currentBarIndex}
                      scoreEditRevision={scoreEditRevision}
                      trackNameRevision={trackNameRevision}
                      onToggleDrumPad={handleToggleDrumPad}
                      onClose={handleCloseFretboard}
                    />
                  ) : effectiveVisualizerMode === 'keyboard' ? (
                    <KeyboardView
                      ref={keyboardRef}
                      track={selectedTrack}
                      selectedBeat={selectedBeatModel}
                      currentBarIndex={currentBarIndex}
                      scoreEditRevision={scoreEditRevision}
                      trackNameRevision={trackNameRevision}
                      globalTransposeSemitones={globalTransposeSemitones}
                      onKeyClick={handleKeyboardKeyClick}
                      onClose={handleCloseFretboard}
                    />
                  ) : (
                    <FretboardView
                      ref={fretboardRef}
                      track={selectedTrack}
                      selectedBeat={selectedBeatModel}
                      selectedString={selectedTabCell?.string ?? null}
                      currentBarIndex={currentBarIndex}
                      scoreEditRevision={scoreEditRevision}
                      trackNameRevision={trackNameRevision}
                      globalTransposeSemitones={globalTransposeSemitones}
                      onFretClick={handleFretboardClick}
                      onClose={handleCloseFretboard}
                    />
                  )}
                </Suspense>
              )}
            </section>

            <aside className={`right-panel ${activeDrawer === 'right' ? 'drawer-open' : ''}`}>
              <div className="mobile-drawer-header">
                <strong>{rightPanelTab === 'playlist' ? 'Songs & Playlist' : 'Inspector & Edit'}</strong>
                <div className="mobile-drawer-header-actions">
                  {rightPanelTab === 'song' && (
                    <>
                      <button
                        type="button"
                        className="icon-button mobile-drawer-action"
                        disabled={!historyMeta.undoLabel}
                        onClick={handleUndo}
                        aria-label="Undo"
                        title={historyMeta.undoLabel ? `Undo: ${historyMeta.undoLabel}` : 'Nothing to undo'}
                      >
                        <Icon name="undo" />
                      </button>
                      <button
                        type="button"
                        className="icon-button mobile-drawer-action"
                        disabled={!historyMeta.redoLabel}
                        onClick={handleRedo}
                        aria-label="Redo"
                        title={historyMeta.redoLabel ? `Redo: ${historyMeta.redoLabel}` : 'Nothing to redo'}
                      >
                        <Icon name="redo" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="icon-button mobile-drawer-close"
                    onClick={() => setActiveDrawer('none')}
                    aria-label="Close inspector panel"
                  >
                    <Icon name="close" />
                  </button>
                </div>
              </div>
              <div
                className="inspector-tabs"
                style={{
                  '--tab-count': 2,
                  '--active-index': rightPanelTab === 'playlist' ? 1 : 0
                } as React.CSSProperties}
              >
                <button className={rightPanelTab === 'song' ? 'active' : ''} type="button" onClick={() => setRightPanelTab('song')}>
                  <img src={assetPath('music-icons/icons8-music-heart-100.png')} alt="" width={100} height={100} decoding="async" />
                  Song
                </button>
                <button className={rightPanelTab === 'playlist' ? 'active' : ''} type="button" onClick={() => setRightPanelTab('playlist')}>
                  <img src={assetPath('music-icons/icons8-albums-100.png')} alt="" width={100} height={100} decoding="async" />
                  Playlist
                </button>
              </div>

              {rightPanelTab === 'song' && (
                <>
                  <section className="panel-section collapsible-panel-section">
                    {renderSidebarSectionHeader('instrument', 'Instrument')}
                    <div
                      className="collapsible-section-content instrument-panel-content"
                      id={getSidebarSectionContentId('instrument')}
                      hidden={isSidebarSectionCollapsed('instrument')}
                    >
                      <div className="instrument-card">
                        <InstrumentIcon track={selectedTrack} revision={trackNameRevision} className="instrument-icon" />
                        <div className="instrument-card-meta">
                          <strong title={selectedTrack?.name || 'No track selected'}>{selectedTrack?.name || 'No track selected'}</strong>
                          <small>{getInstrumentCategory(selectedTrack)}</small>
                        </div>
                      </div>
                      <div className="instrument-select-field">
                        <label htmlFor={`${tuningSelectId}-instrument`}>Track instrument</label>
                        <StudioSelect
                          id={`${tuningSelectId}-instrument`}
                          value={selectedTrackInstrumentValue}
                          disabled={!selectedTrack}
                          placeholder="No track selected"
                          ariaLabel="Track instrument"
                          minMenuWidth={236}
                          options={
                            selectedTrack && !selectedTrackInstrumentPreset
                              ? [{
                                  value: '__current__',
                                  label: `${getInstrumentCategory(selectedTrack)} (GM #${selectedTrack.playbackInfo.program})`
                                }]
                              : undefined
                          }
                          groups={TRACK_INSTRUMENT_SELECT_GROUPS}
                          onChange={(nextValue) => {
                            if (selectedTrack && nextValue !== '__current__') {
                              changeTrackInstrument(selectedTrack.index, nextValue);
                            }
                          }}
                        />
                      </div>

                      <div className="tuning-panel-content">
                        <span className="edit-subsection-label">Tuning</span>

                        {hasStringTuning && selectedTrack && currentTuningValues.length > 0 ? (
                          <div className="tuning-card-selector" ref={tuningDropdownRef}>
                            <button
                              type="button"
                              className={`tuning-card tuning-card-interactive ${isTuningDropdownOpen ? 'open' : ''}`}
                              aria-haspopup="menu"
                              aria-expanded={isTuningDropdownOpen}
                              aria-controls={tuningSelectId}
                              aria-label={`Tuning: ${tuningName} (${tuningNotes})`}
                              onClick={() => setIsTuningDropdownOpen(open => !open)}
                            >
                              <img src={assetPath('music-icons/icons8-tuning-fork-100.png')} alt="" width={100} height={100} loading="lazy" decoding="async" />
                              <div className="tuning-card-copy">
                                <strong title={tuningName}>{tuningName}</strong>
                                <span>{tuningNotes}</span>
                              </div>
                              <svg className="tuning-card-chevron" viewBox="0 0 16 16" aria-hidden="true">
                                <path d="M4.5 6.25 8 9.75l3.5-3.5" />
                              </svg>
                            </button>

                            {isTuningDropdownOpen && (
                              <div
                                id={tuningSelectId}
                                className="tuning-dropdown-popover"
                                role="menu"
                                aria-label="Tuning presets"
                              >
                                <div className="tuning-dropdown-list">
                                  {tuningPresets.map(preset => {
                                    const isActive = selectedTuningPresetValue === preset.key;
                                    return (
                                      <button
                                        key={preset.key}
                                        type="button"
                                        role="menuitemradio"
                                        aria-checked={isActive}
                                        className={`tuning-dropdown-item ${isActive ? 'active' : ''}`}
                                        onClick={() => {
                                          setIsTuningDropdownOpen(false);
                                          setCustomTuningContext(null);
                                          applyTrackTuningPreset(selectedTrack.index, preset.key);
                                        }}
                                      >
                                        <span className="tuning-dropdown-item-copy">
                                          <strong>{preset.name}</strong>
                                          <small>{preset.notesLabel}</small>
                                        </span>
                                        {isActive && (
                                          <span className="tuning-dropdown-check" aria-hidden="true" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                                <div className="tuning-dropdown-footer">
                                  <button
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={selectedTuningPresetValue === '__custom__'}
                                    className={`tuning-dropdown-item tuning-dropdown-custom ${selectedTuningPresetValue === '__custom__' ? 'active' : ''}`}
                                    onClick={() => {
                                      setIsTuningDropdownOpen(false);
                                      if (score) {
                                        setCustomTuningContext({
                                          score,
                                          trackIndex: selectedTrack.index,
                                          stringCount: currentTuningValues.length
                                        });
                                      }
                                    }}
                                  >
                                    <span className="tuning-dropdown-item-copy">
                                      <strong>Custom Tuning</strong>
                                      <small>
                                        {matchedTuningPreset
                                          ? 'Edit individual strings'
                                          : formatTuningNotesLowToHigh(currentTuningValues, false)}
                                      </small>
                                    </span>
                                    {selectedTuningPresetValue === '__custom__' && (
                                      <span className="tuning-dropdown-check" aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="tuning-card">
                            <img src={assetPath('music-icons/icons8-tuning-fork-100.png')} alt="" width={100} height={100} loading="lazy" decoding="async" />
                            <div>
                              <strong title={tuningName}>{tuningName}</strong>
                              <span>{tuningNotes}</span>
                            </div>
                          </div>
                        )}

                        {hasStringTuning && selectedTrack && currentTuningValues.length > 0 && (
                          <>
                            <div className="tuning-quick-row">
                              <StudioSelect
                                value={String(currentTuningValues.length)}
                                ariaLabel="Number of strings"
                                minMenuWidth={136}
                                options={[
                                  ...(!TUNING_STRING_COUNTS.includes(currentTuningValues.length as 4 | 5 | 6 | 7)
                                    ? [{
                                        value: String(currentTuningValues.length),
                                        label: `${currentTuningValues.length} strings`
                                      }]
                                    : []),
                                  ...TUNING_STRING_COUNTS.map(count => ({
                                    value: String(count),
                                    label: `${count} strings`
                                  }))
                                ]}
                                onChange={(nextValue) => {
                                  const nextCount = parseInt(nextValue, 10);
                                  if (Number.isFinite(nextCount)) {
                                    changeTrackStringCount(selectedTrack.index, nextCount);
                                  }
                                }}
                              />
                              <button
                                type="button"
                                disabled={!canShiftTuningDown}
                                onClick={() => shiftTrackTuningSemitones(selectedTrack.index, -1)}
                                title="Tune all strings down ½ step"
                                aria-label="Tune all strings down half step"
                              >
                                -½
                              </button>
                              <button
                                type="button"
                                disabled={!canShiftTuningUp}
                                onClick={() => shiftTrackTuningSemitones(selectedTrack.index, 1)}
                                title="Tune all strings up ½ step"
                                aria-label="Tune all strings up half step"
                              >
                                +½
                              </button>
                            </div>

                            {isCustomTuningSelected && (
                              <div className="tuning-strings-list" role="group" aria-label="Per-string tuning">
                                {currentTuningValues.map((midi, arrayIndex) => {
                                  const stringNumber = arrayIndex + 1;
                                  return (
                                    <div className="tuning-string-row" key={stringNumber}>
                                      <span className="tuning-string-badge" title={`String ${stringNumber}`}>
                                        {stringNumber}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={midi <= MIN_TUNING_MIDI}
                                        onClick={() => updateTrackStringPitch(selectedTrack.index, arrayIndex, midi - 1)}
                                        aria-label={`Lower string ${stringNumber} by one semitone`}
                                        title="Lower ½ step"
                                      >
                                        <Icon name="minus" />
                                      </button>
                                      <StudioSelect
                                        size="compact"
                                        value={String(midi)}
                                        ariaLabel={`String ${stringNumber} pitch`}
                                        minMenuWidth={104}
                                        options={TUNING_MIDI_SELECT_OPTIONS}
                                        onChange={(nextValue) => {
                                          const nextMidi = parseInt(nextValue, 10);
                                          if (Number.isFinite(nextMidi)) {
                                            updateTrackStringPitch(selectedTrack.index, arrayIndex, nextMidi);
                                          }
                                        }}
                                      />
                                      <button
                                        type="button"
                                        disabled={midi >= MAX_TUNING_MIDI}
                                        onClick={() => updateTrackStringPitch(selectedTrack.index, arrayIndex, midi + 1)}
                                        aria-label={`Raise string ${stringNumber} by one semitone`}
                                        title="Raise ½ step"
                                      >
                                        <Icon name="plus" />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <div className="tuning-capo-row">
                              <span>Capo</span>
                              <div className="tuning-capo-controls">
                                <button
                                  type="button"
                                  disabled={currentCapo <= MIN_CAPO}
                                  onClick={() => updateTrackCapo(selectedTrack.index, currentCapo - 1)}
                                  aria-label="Decrease capo fret"
                                >
                                  <Icon name="minus" />
                                </button>
                                <span className="tuning-capo-value">
                                  {currentCapo === 0 ? 'Off' : `Fret ${currentCapo}`}
                                </span>
                                <button
                                  type="button"
                                  disabled={currentCapo >= MAX_CAPO}
                                  onClick={() => updateTrackCapo(selectedTrack.index, currentCapo + 1)}
                                  aria-label="Increase capo fret"
                                >
                                  <Icon name="plus" />
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </section>

                  <section className="panel-section collapsible-panel-section">
                    {renderSidebarSectionHeader(
                      'bar',
                      `Bar / Measure (${(selectedBeat ? selectedBeat.barNumber : currentBarIndex + 1)})`,
                      invalidBarCount > 0 ? (
                        <span
                          className="section-warning-badge"
                          title={`${invalidBarCount} ${invalidBarCount === 1 ? 'bar has' : 'bars have'} a beat duration mismatch`}
                        >
                          {invalidBarCount}
                        </span>
                      ) : undefined
                    )}
                    <div
                      className="collapsible-section-content"
                      id={getSidebarSectionContentId('bar')}
                      hidden={isSidebarSectionCollapsed('bar')}
                    >
                      {!isSidebarSectionCollapsed('bar') && (
                        <Suspense fallback={null}>
                          <BarEditorSection
                            score={score}
                            activeBarIndex={selectedBeat ? selectedBeat.barNumber - 1 : currentBarIndex}
                            activeStaff={activeStaffForValidation}
                            scoreEditRevision={scoreEditRevision}
                            hasBarClipboard={clipboard?.kind === 'bar'}
                            barValidations={activeStaffBarValidations}
                            onFillBarWithRests={handleFillBarWithRests}
                            onTrimExcessBeats={handleTrimExcessBeats}
                            onSelectBarIndex={handleSelectBarFromEditor}
                            onInsertBar={handleInsertBar}
                            onDuplicateBar={handleDuplicateBar}
                            onDeleteBar={handleDeleteBar}
                            onCopyBar={handleCopyBar}
                            onPasteBar={handlePaste}
                            onChangeTimeSignature={handleChangeTimeSignature}
                            onChangeKeySignature={handleChangeKeySignature}
                            onChangeBarTempo={handleChangeBarTempo}
                            onChangeBarSection={handleChangeBarSection}
                            onChangeBarRepeats={handleChangeBarRepeats}
                          />
                        </Suspense>
                      )}
                    </div>
                  </section>

                  {(selectedNote || selectedBeat) && (
                    <section className="panel-section collapsible-panel-section">
                      {renderSidebarSectionHeader(
                        'edit-note',
                        selectedBeat?.isPercussion
                          ? 'Edit Drums'
                          : selectedBeat?.isRest
                            ? 'Edit Break'
                            : 'Edit Note'
                      )}
                      <div
                        className="collapsible-section-content compact-section"
                        id={getSidebarSectionContentId('edit-note')}
                        hidden={isSidebarSectionCollapsed('edit-note')}
                      >
                        {selectedNote && selectedNote.isStringed && (
                          <>
                            <label className="field-row">
                              <span>Fret</span>
                              <div className="fret-number-control">
                                <input
                                  className="tempo-number fret-number"
                                  type="text"
                                  inputMode="numeric"
                                  maxLength={2}
                                  value={fretDraft ?? (selectedNote.isDead ? 'X' : String(selectedNote.fret))}
                                  onChange={(e) => setFretDraft(e.target.value)}
                                  onBlur={commitFretDraft}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      commitFretDraft();
                                      e.currentTarget.blur();
                                    } else if (e.key === 'Escape') {
                                      setFretDraft(null);
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  aria-label="Fret number or X for dead note"
                                />
                                <div className="tempo-stepper">
                                  <button
                                    className="tempo-step-button tempo-step-up"
                                    type="button"
                                    disabled={!selectedNote.isDead && selectedNote.fret >= MAX_FRET}
                                    onClick={() => updateFret(selectedNote.isDead ? selectedNote.fret : selectedNote.fret + 1)}
                                    tabIndex={-1}
                                    aria-label="Increase fret"
                                  />
                                  <button
                                    className="tempo-step-button tempo-step-down"
                                    type="button"
                                    disabled={!selectedNote.isDead && selectedNote.fret <= MIN_FRET}
                                    onClick={() => updateFret(selectedNote.isDead ? 0 : Math.max(0, selectedNote.fret - 1))}
                                    tabIndex={-1}
                                    aria-label="Decrease fret"
                                  />
                                </div>
                              </div>
                            </label>
                            <div className="note-edit-button-row">
                              <button
                                type="button"
                                disabled={!selectedNote.isStringed || selectedNote.stringCount <= 1 || selectedNote.string >= selectedNote.stringCount}
                                onClick={() => moveSelectedNoteToString(1)}
                                aria-label="Move note to next string"
                                title="Move note to next string"
                              >
                                <Icon name="arrow-up" />
                              </button>
                              <button
                                type="button"
                                disabled={!selectedNote.isStringed || selectedNote.stringCount <= 1 || selectedNote.string <= 1}
                                onClick={() => moveSelectedNoteToString(-1)}
                                aria-label="Move note to previous string"
                                title="Move note to previous string"
                              >
                                <Icon name="arrow-down" />
                              </button>
                              <button
                                type="button"
                                disabled={!selectedNote.isDead && selectedNote.fret >= MAX_FRET}
                                onClick={() => updateFret(selectedNote.isDead ? selectedNote.fret : selectedNote.fret + 1)}
                                aria-label="Increase fret"
                                title="Increase fret"
                              >
                                <Icon name="plus" />
                              </button>
                              <button
                                type="button"
                                disabled={!selectedNote.isDead && selectedNote.fret <= MIN_FRET}
                                onClick={() => updateFret(selectedNote.isDead ? 0 : selectedNote.fret - 1)}
                                aria-label="Decrease fret"
                                title="Decrease fret"
                              >
                                <Icon name="minus" />
                              </button>
                              <button
                                className={`dead-note-toggle ${selectedNote.isDead ? 'active' : ''}`}
                                type="button"
                                onClick={toggleDeadNote}
                                aria-pressed={selectedNote.isDead}
                                aria-label="Dead note (X)"
                                title="Dead / muted note (X)"
                              >
                                X
                              </button>
                            </div>
                          </>
                        )}

                        {selectedBeat && !selectedBeat.isStringed && selectedBeatModel && (
                          <Suspense fallback={null}>
                            <NonStringNoteEditor
                              beat={selectedBeatModel}
                              isPercussion={selectedBeat.isPercussion}
                              scoreEditRevision={scoreEditRevision}
                              onToggleDrumPad={handleToggleDrumPad}
                              onTogglePitchedNote={handleTogglePitchedNote}
                              onStepBeat={handleStepNonStringBeat}
                            />
                          </Suspense>
                        )}

                        {selectedBeat && (
                          <>
                            <div className="edit-subsection">
                              <span className="edit-subsection-label">Clipboard</span>
                              <div className="break-action-row">
                                <button
                                  type="button"
                                  title="Copy selected beat (Ctrl+C)"
                                  onClick={handleCopyBeat}
                                >
                                  Copy
                                </button>
                                <button
                                  type="button"
                                  title="Cut selected beat (Ctrl+X)"
                                  onClick={handleCutBeat}
                                >
                                  Cut
                                </button>
                                <button
                                  type="button"
                                  disabled={!clipboard}
                                  title={clipboard ? `Paste ${clipboard.summary} (Ctrl+V)` : 'Nothing copied yet'}
                                  onClick={handlePaste}
                                >
                                  Paste
                                </button>
                              </div>
                            </div>

                            <div className="edit-subsection">
                              <span className="edit-subsection-label">Duration</span>
                              <div className="duration-grid" role="group" aria-label="Note or break duration">
                                {DURATION_OPTIONS.map(option => {
                                  const active = selectedBeat.duration === option.duration;
                                  return (
                                    <button
                                      key={option.duration}
                                      className={active ? 'active' : ''}
                                      type="button"
                                      aria-pressed={active}
                                      title={option.title}
                                      onClick={() => updateBeatDuration(option.duration)}
                                    >
                                      <DurationIcon duration={option.duration} />
                                      <span>{option.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="duration-modifier-row" role="group" aria-label="Duration modifiers">
                                <button
                                  className={selectedBeat.dots === 1 ? 'active' : ''}
                                  type="button"
                                  aria-pressed={selectedBeat.dots === 1}
                                  title="Dotted (shortcut: .)"
                                  onClick={() => toggleBeatDots(1)}
                                >
                                  Dot
                                </button>
                                <button
                                  className={selectedBeat.dots === 2 ? 'active' : ''}
                                  type="button"
                                  aria-pressed={selectedBeat.dots === 2}
                                  title="Double-dotted"
                                  onClick={() => toggleBeatDots(2)}
                                >
                                  2× Dot
                                </button>
                                <button
                                  className={selectedBeat.isTriplet ? 'active' : ''}
                                  type="button"
                                  aria-pressed={selectedBeat.isTriplet}
                                  title="Triplet (3:2)"
                                  onClick={toggleBeatTriplet}
                                >
                                  Triplet
                                </button>
                              </div>
                            </div>

                            <div className="edit-subsection">
                              <span className="edit-subsection-label">Breaks</span>
                              <div className="break-action-row">
                                <button
                                  className={selectedBeat.isRest ? 'active' : ''}
                                  type="button"
                                  aria-pressed={selectedBeat.isRest}
                                  title="Turn beat into a rest/break (shortcut: R)"
                                  onClick={convertBeatToRest}
                                >
                                  Rest
                                </button>
                                <button
                                  type="button"
                                  title="Insert a rest/break after this beat"
                                  onClick={insertRestBeat}
                                >
                                  + Rest
                                </button>
                                <button
                                  className="break-delete-button"
                                  type="button"
                                  title={selectedBeat.beatCountInVoice <= 1 ? 'Clear bar to whole rest' : 'Remove this beat/break'}
                                  onClick={removeSelectedBeat}
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </>
                        )}

                        <p className="note-edit-hint">
                          Type 0–24 or X on the tab. Use + / - for duration, . for dot, R for rest, Backspace to clear.
                        </p>
                      </div>
                    </section>
                  )}

                  {selectedBeat && selectedBeatExpression && (
                    <section className="panel-section collapsible-panel-section">
                      {renderSidebarSectionHeader('expression', 'Dynamics & Expression')}
                      <div
                        className="collapsible-section-content compact-section"
                        id={getSidebarSectionContentId('expression')}
                        hidden={isSidebarSectionCollapsed('expression')}
                      >
                        {!isSidebarSectionCollapsed('expression') && (
                          <Suspense fallback={null}>
                            <BeatExpressionEditor
                              expression={selectedBeatExpression}
                              onChangeDynamics={handleChangeBeatDynamics}
                              onChangeCrescendo={handleChangeBeatCrescendo}
                              onChangeBrush={handleChangeBeatBrush}
                              onChangePickStroke={handleChangeBeatPickStroke}
                              onChangeTremolo={handleChangeBeatTremolo}
                              onApplyWhammyPreset={handleApplyWhammyPreset}
                              onApplyCustomWhammyPoints={handleApplyCustomWhammyPoints}
                              onClearWhammy={handleClearWhammy}
                            />
                          </Suspense>
                        )}
                      </div>
                    </section>
                  )}

                  <section className="panel-section collapsible-panel-section">
                    {renderSidebarSectionHeader('technique', 'Technique')}
                    <div
                      className="collapsible-section-content compact-section"
                      id={getSidebarSectionContentId('technique')}
                      hidden={isSidebarSectionCollapsed('technique')}
                    >
                      <div className="technique-grid">
                        {TECHNIQUES.map(technique => {
                          const active = isTechniqueActive(technique.id);
                          const requiresStringed =
                            technique.id === 'bend' ||
                            technique.id === 'slide' ||
                            technique.id === 'harmonic' ||
                            technique.id === 'tap' ||
                            technique.id === 'mute' ||
                            technique.id === 'letRing' ||
                            technique.id === 'hammerPull';
                          const isDisabled =
                            !selectedNote ||
                            (requiresStringed && !selectedNote.isStringed) ||
                            (selectedNoteDetail?.isPercussion && technique.id !== 'grace');
                          return (
                            <button
                              className={active ? 'active' : ''}
                              type="button"
                              key={technique.id}
                              disabled={isDisabled}
                              aria-pressed={active}
                              title={technique.title}
                              onClick={() => toggleTechnique(technique.id)}
                            >
                              <TechniqueIcon id={technique.id} />
                              <span>{technique.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      {selectedNoteDetail && (
                        <Suspense fallback={null}>
                          <TechniqueDetailEditor
                            detail={selectedNoteDetail}
                            onApplyBendPreset={handleApplyBendPreset}
                            onApplyCustomBendPoints={handleApplyCustomBendPoints}
                            onChangeHarmonic={handleChangeHarmonic}
                            onChangeSlide={handleChangeSlide}
                            onChangeVibratoWidth={handleChangeVibratoWidth}
                            onToggleGhost={handleToggleGhost}
                            onToggleStaccato={handleToggleStaccato}
                            onCycleAccent={handleCycleAccent}
                          />
                        </Suspense>
                      )}
                    </div>
                  </section>
                </>
              )}

              {rightPanelTab === 'playlist' && (
                <section className="panel-section playlist-section">
                  {score && (
                    <div className="playlist-now-playing">
                      <div className="playlist-now-playing-cover">
                        {activeNowPlayingArtUrl ? (
                          <img
                            src={activeNowPlayingArtUrl}
                            alt={`${songTitle} cover art`}
                            width={180}
                            height={180}
                            decoding="async"
                            onError={() => markArtUrlFailed(activeNowPlayingArtUrl)}
                          />
                        ) : (
                          <div className="playlist-now-playing-placeholder" aria-hidden="true">
                            <img src={assetPath('tabengine_logo.png')} alt="" width={44} height={44} decoding="async" />
                          </div>
                        )}
                      </div>
                      <div className="playlist-now-playing-body">
                        <span className="playlist-now-playing-kicker">Now Playing</span>
                        <strong title={songTitle}>{songTitle}</strong>
                        <small title={savedMetadata.album ? `${songArtist} · ${savedMetadata.album}` : songArtist}>
                          {songArtist}
                          {savedMetadata.album ? ` · ${savedMetadata.album}` : ''}
                        </small>
                      </div>
                    </div>
                  )}
                  <h2>Playlist</h2>
                  {playlist.length > 1 && (
                    <div className="playlist-quick-nav" role="group" aria-label="Switch song">
                      <button
                        type="button"
                        disabled={!previousPlaylistSong}
                        onClick={() => previousPlaylistSong && switchPlaylistSong(previousPlaylistSong)}
                      >
                        <Icon name="song-prev" />
                        <span>Previous</span>
                      </button>
                      <button
                        type="button"
                        disabled={!nextPlaylistSong}
                        onClick={() => nextPlaylistSong && switchPlaylistSong(nextPlaylistSong)}
                      >
                        <span>Next</span>
                        <Icon name="song-next" />
                      </button>
                    </div>
                  )}
                  {playlist.length > 0 ? (
                    <div
                      ref={playlistListRef}
                      className={`playlist-list ${playlistDrag ? 'is-reordering' : ''}`}
                    >
                      {visiblePlaylistSongs.map((song, visiblePos) => {
                        const originalPos = playlist.findIndex(s => s.id === song.id);
                        const displayIndex = playlistDrag
                          ? (visiblePos >= playlistDrag.insertIndex ? visiblePos + 2 : visiblePos + 1)
                          : visiblePos + 1;
                        const songArt = resolveAlbumArt({
                          title: song.title,
                          artist: song.artist,
                          album: song.album
                        });
                        const previewBefore =
                          playlistDrag !== null &&
                          playlistDrag.insertIndex === visiblePos &&
                          draggedPlaylistSong;
                        return (
                          <div key={song.id} className="playlist-slot">
                            {previewBefore && (
                              <div className="playlist-drop-preview" aria-hidden="true">
                                {draggedPlaylistArt ? (
                                  <span className="playlist-artwork-wrap">
                                    <img
                                      className="playlist-artwork"
                                      src={draggedPlaylistArt.thumbUrl}
                                      alt=""
                                      width={38}
                                      height={38}
                                      decoding="async"
                                    />
                                    <span className="playlist-artwork-index">{playlistDrag.insertIndex + 1}</span>
                                  </span>
                                ) : (
                                  <span className="playlist-index">{playlistDrag.insertIndex + 1}</span>
                                )}
                                <div className="playlist-drop-preview-copy">
                                  <strong>{previewBefore.title}</strong>
                                  <span>Drop here</span>
                                </div>
                              </div>
                            )}
                            <div
                              data-playlist-other-pos={visiblePos}
                              className={[
                                'playlist-item',
                                song.id === activePlaylistId ? 'active' : ''
                              ].filter(Boolean).join(' ')}
                              onPointerDown={(event) => handlePlaylistPointerDown(event, song.id, originalPos)}
                            >
                              <button
                                className="playlist-select"
                                type="button"
                                onClick={() => {
                                  if (suppressPlaylistClickRef.current) return;
                                  switchPlaylistSong(song);
                                }}
                              >
                                {songArt ? (
                                  <span className="playlist-artwork-wrap">
                                    <img
                                      className="playlist-artwork"
                                      src={songArt.thumbUrl}
                                      alt=""
                                      width={38}
                                      height={38}
                                      loading="lazy"
                                      decoding="async"
                                      onError={() => markArtUrlFailed(songArt.thumbUrl)}
                                    />
                                    <span className="playlist-artwork-index">{displayIndex}</span>
                                  </span>
                                ) : (
                                  <span className="playlist-index">{displayIndex}</span>
                                )}
                                <span className="playlist-meta">
                                  <strong>
                                    {song.title}
                                    {song.isDirty && <span className="unsaved-dot inline" title="Unsaved changes" aria-label="Unsaved changes" />}
                                  </strong>
                                  <small>
                                    {song.artist}
                                    {song.album ? ` - ${song.album}` : ''}
                                  </small>
                                  <em>{song.trackCount} {song.trackCount === 1 ? 'track' : 'tracks'}</em>
                                </span>
                              </button>
                              {playlist.length > 1 && (
                                <span className="track-drag-handle playlist-drag-handle" aria-hidden="true" title="Drag to reorder song">
                                  <Icon name="grip" />
                                </span>
                              )}
                              <button
                                className="playlist-delete-button"
                                type="button"
                                onClick={() => deletePlaylistSong(song)}
                                aria-label={`Remove ${song.title} from playlist`}
                                title={`Remove ${song.title}`}
                              >
                                <Icon name="trash" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {playlistDrag !== null &&
                        playlistDrag.insertIndex >= visiblePlaylistSongs.length &&
                        draggedPlaylistSong && (
                          <div className="playlist-drop-preview" aria-hidden="true">
                            {draggedPlaylistArt ? (
                              <span className="playlist-artwork-wrap">
                                <img
                                  className="playlist-artwork"
                                  src={draggedPlaylistArt.thumbUrl}
                                  alt=""
                                  width={38}
                                  height={38}
                                  decoding="async"
                                />
                                <span className="playlist-artwork-index">{playlistDrag.insertIndex + 1}</span>
                              </span>
                            ) : (
                              <span className="playlist-index">{playlistDrag.insertIndex + 1}</span>
                            )}
                            <div className="playlist-drop-preview-copy">
                              <strong>{draggedPlaylistSong.title}</strong>
                              <span>Drop here</span>
                            </div>
                          </div>
                        )}
                    </div>
                  ) : (
                    <div className="playlist-empty">
                      <strong>No songs loaded</strong>
                      <span>Open a Guitar Pro file to add it here.</span>
                    </div>
                  )}
                  <div className="playlist-action-buttons">
                    <button
                      type="button"
                      className="playlist-load-button secondary"
                      onClick={() => setIsNewSongDialogOpen(true)}
                    >
                      <Icon name="file-plus" />
                      New blank song
                    </button>
                    <label className="playlist-load-button" title={SUPPORTED_IMPORT_SUMMARY}>
                      <Icon name="plus" />
                      Add song to playlist
                      <input type="file" accept={SUPPORTED_IMPORT_ACCEPT} onChange={handleFileChange} />
                    </label>
                  </div>
                </section>
              )}
            </aside>
          </div>

          <TimelineView
            ref={timelineRef}
            score={score}
            activeSongId={activePlaylistId || 'timeline-empty'}
            barTiming={barTiming}
            themeMode={themeMode}
            scoreEditRevision={scoreEditRevision}
            trackNameRevision={trackNameRevision}
            orderedTrackIndices={trackOrder}
            activeTracks={activeTracks}
            onToggleTrack={toggleTrack}
            draggedTrackIndex={draggedTrackIndex}
            trackDropIndex={trackDropIndex}
            onTrackDragStart={handleTrackDragStart}
            onTrackDragOver={handleTrackDragOver}
            onTrackDrop={handleTrackDrop}
            onTrackDragEnd={clearTrackDragState}
            onSeek={handleTimelineSeek}
            timelineMode={timelineMode}
            onTimelineModeChange={setTimelineMode}
            snapToBarStart={snapToBarStart}
            onSnapToBarStartChange={setSnapToBarStart}
            selectionMode={selectionMode}
            onSelectionModeChange={setSelectionMode}
            trackSettings={trackSettings}
            onTrackSettingsChange={handleTrackSettingsChange}
            onRenameTrack={renameTrack}
            onRequestDeleteTrack={requestDeleteTrack}
            loopBarRange={loopBarRange}
            isLoopEnabled={isLoopEnabled}
            onLoopBarRangeChange={handleLoopBarRangeChange}
            onToggleLoop={toggleLoop}
            isCollapsed={isTimelineCollapsed}
            onToggleCollapsed={handleToggleTimelineCollapsed}
          />

          <div className="mobile-bottom-dock" role="region" aria-label="Mobile playback and navigation">
            <div className="mobile-transport-bar" role="group" aria-label="Playback controls">
              <button
                type="button"
                className="icon-button mobile-transport-btn"
                disabled={!score}
                onClick={handleRewindBar}
                aria-label="Rewind 1 bar"
              >
                <Icon name="rewind" />
              </button>
              <button
                type="button"
                className="mobile-play-btn"
                disabled={!score}
                onClick={handlePlayPause}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                <Icon name={isPlaying ? 'pause' : 'play'} />
              </button>
              <button
                type="button"
                className="icon-button mobile-transport-btn"
                disabled={!score}
                onClick={handleForwardBar}
                aria-label="Forward 1 bar"
              >
                <Icon name="fast-forward" />
              </button>
              <button
                type="button"
                className="icon-button mobile-transport-btn mobile-stop-btn"
                disabled={!score}
                onClick={handleStop}
                aria-label="Stop"
              >
                <Icon name="stop" />
              </button>
              <button
                type="button"
                className={`icon-button mobile-transport-btn mobile-loop-btn ${isLoopEnabled ? 'active' : ''}`}
                disabled={!score}
                aria-pressed={isLoopEnabled}
                onClick={toggleLoop}
                aria-label="Loop playback"
              >
                <Icon name="loop" />
              </button>
              <div className="mobile-time-readout" aria-label="Playback time">
                <span ref={mobileCurrentTimeSpanRef}>0:00</span>
                <span>/</span>
                <span ref={mobileEndTimeSpanRef}>0:00</span>
              </div>
              <button
                type="button"
                className={`mobile-bpm-chip ${isMetronomeEnabled || isCountInEnabled ? 'active' : ''}`}
                onClick={() => {
                  setActiveDrawer('none');
                  setIsMoreMenuOpen(false);
                }}
                aria-label={`Tempo ${score ? Math.round(tempo) : 120} BPM, open Practice Studio`}
                {...({ popoverTarget: practicePopoverId } as Record<string, string>)}
              >
                <strong>{score ? Math.round(tempo) : '—'}</strong>
                <span>BPM</span>
              </button>
            </div>

            <nav className="mobile-nav-bar" aria-label="Workspace panels">
              <button
                type="button"
                className={`mobile-nav-tab ${activeDrawer === 'left' ? 'active' : ''}`}
                aria-pressed={activeDrawer === 'left'}
                onClick={() => toggleDrawer('left')}
              >
                <Icon name="tracks" />
                <span>Tracks</span>
              </button>
              <button
                type="button"
                className={`mobile-nav-tab ${activeDrawer === 'right' && rightPanelTab === 'song' ? 'active' : ''}`}
                aria-pressed={activeDrawer === 'right' && rightPanelTab === 'song'}
                onClick={() => toggleDrawer('right', { rightTab: 'song' })}
              >
                <span className="mobile-nav-icon-wrap">
                  <Icon name="sliders" />
                  {hasSelection && <i className="mobile-nav-dot" aria-hidden="true" />}
                </span>
                <span>Edit</span>
              </button>
              <button
                type="button"
                className={`mobile-nav-tab ${!isTimelineCollapsed ? 'active' : ''}`}
                aria-pressed={!isTimelineCollapsed}
                onClick={() => {
                  setActiveDrawer('none');
                  handleToggleTimelineCollapsed();
                }}
              >
                <Icon name="timeline" />
                <span>Timeline</span>
              </button>
              <button
                type="button"
                className={`mobile-nav-tab ${hasActiveMobilePracticeTools ? 'has-indicator' : ''}`}
                onClick={() => {
                  setActiveDrawer('none');
                  setIsMoreMenuOpen(false);
                }}
                {...({ popoverTarget: practicePopoverId } as Record<string, string>)}
              >
                <span className="mobile-nav-icon-wrap">
                  <Icon name="metronome" />
                  {hasActiveMobilePracticeTools && <i className="mobile-nav-dot" aria-hidden="true" />}
                </span>
                <span>Practice</span>
              </button>
              <button
                type="button"
                className={`mobile-nav-tab ${activeDrawer === 'right' && rightPanelTab === 'playlist' ? 'active' : ''}`}
                aria-pressed={activeDrawer === 'right' && rightPanelTab === 'playlist'}
                onClick={() => toggleDrawer('right', { rightTab: 'playlist' })}
              >
                <span className="mobile-nav-icon-wrap">
                  <Icon name="playlist" />
                  {playlist.length > 0 && <em className="mobile-nav-count">{playlist.length}</em>}
                </span>
                <span>Songs</span>
              </button>
            </nav>
          </div>
        </div>

        {appView === 'preferences' && (
          <section className="preferences-view">
            <div className="preferences-header">
              <button
                type="button"
                className="preferences-back-button"
                onClick={() => switchAppView('main')}
              >
                <Icon name="arrow-left" />
                Back to app
              </button>
              <h1>Preferences</h1>
            </div>

            <div className="preferences-grid">
              <section className="preferences-panel">
                <h2>Display</h2>
                <div className="preference-row">
                  <span>Score layout</span>
                  <div
  className="display-layout-segmented"
  role="group"
  aria-label="Score layout mode"
  style={{
    '--tab-count': 2,
    '--active-index': scoreLayoutMode === 'horizontal' ? 1 : 0
  } as React.CSSProperties}
>
                    <button
                      type="button"
                      className={scoreLayoutMode === 'page' ? 'active' : ''}
                      aria-pressed={scoreLayoutMode === 'page'}
                      onClick={() => applyScoreLayoutMode('page')}
                    >
                      Page
                    </button>
                    <button
                      type="button"
                      className={scoreLayoutMode === 'horizontal' ? 'active' : ''}
                      aria-pressed={scoreLayoutMode === 'horizontal'}
                      onClick={() => applyScoreLayoutMode('horizontal')}
                    >
                      Horizontal
                    </button>
                  </div>
                </div>
                <label className="preference-row">
                  <span>Musical notation</span>
                  <input
                    type="checkbox"
                    checked={showStandardNotation}
                    disabled={!score || (!showTablature && showStandardNotation)}
                    onChange={(e) => applyNotationVisibility(e.target.checked, showTablature)}
                  />
                </label>
                <label className="preference-row">
                  <span>Tabs</span>
                  <input
                    type="checkbox"
                    checked={showTablature}
                    disabled={!score || (!showStandardNotation && showTablature)}
                    onChange={(e) => applyNotationVisibility(showStandardNotation, e.target.checked)}
                  />
                </label>
                {showTabDurationToggle && (
                  <label className="preference-row">
                    <span>Note durations</span>
                    <input
                      type="checkbox"
                      checked={showTabNoteDurations}
                      disabled={!score}
                      onChange={(e) => applyTabNoteDurations(e.target.checked)}
                    />
                  </label>
                )}
                <label className="preference-row">
                  <span>Live fretboard / keyboard / drums</span>
                  <input
                    type="checkbox"
                    checked={showFretboard}
                    onChange={(e) => setShowFretboard(e.target.checked)}
                  />
                </label>
                <label className="preference-row">
                  <span>Dark score sheet</span>
                  <input
                    type="checkbox"
                    checked={scoreSurfaceMode === 'dark'}
                    onChange={(e) => applyScoreSurfaceMode(e.target.checked ? 'dark' : 'paper')}
                  />
                </label>
              </section>

              <section className="preferences-panel">
                <h2>Default Track</h2>
                <div className="preference-choice-list" role="radiogroup" aria-label="Default track type">
                  {[
                    { value: 'guitar', label: 'Guitar' },
                    { value: 'bass', label: 'Bass' },
                    { value: 'drums', label: 'Drums' }
                  ].map(option => (
                    <label className="preference-choice" key={option.value}>
                      <span>{option.label}</span>
                      <input
                        type="radio"
                        name="default-track-type"
                        value={option.value}
                        checked={defaultTrackType === option.value}
                        onChange={() => setDefaultTrackType(option.value as DefaultTrackType)}
                      />
                    </label>
                  ))}
                </div>
              </section>

              <section className="preferences-panel">
                <h2>Timeline</h2>
                <label className="preference-row">
                  <span>Snap to bar start</span>
                  <input
                    type="checkbox"
                    checked={snapToBarStart}
                    onChange={(e) => setSnapToBarStart(e.target.checked)}
                  />
                </label>
                <div className="preference-choice-list" role="radiogroup" aria-label="Default timeline view">
                  {[
                    { value: 'bars', label: 'Bars' },
                    { value: 'timeline', label: 'Timeline' }
                  ].map(option => (
                    <label className="preference-choice" key={option.value}>
                      <span>{option.label}</span>
                      <input
                        type="radio"
                        name="default-timeline-view"
                        value={option.value}
                        checked={timelineMode === option.value}
                        onChange={() => setTimelineMode(option.value as TimelineMode)}
                      />
                    </label>
                  ))}
                </div>
              </section>

              <section className="preferences-panel">
                <h2>Track Selection</h2>
                <div className="preference-choice-list" role="radiogroup" aria-label="Default track selection mode">
                  {[
                    { value: 'single', label: 'Single' },
                    { value: 'multi', label: 'Multi' }
                  ].map(option => (
                    <label className="preference-choice" key={option.value}>
                      <span>{option.label}</span>
                      <input
                        type="radio"
                        name="default-selection-mode"
                        value={option.value}
                        checked={selectionMode === option.value}
                        onChange={() => setSelectionMode(option.value as SelectionMode)}
                      />
                    </label>
                  ))}
                </div>
              </section>

              <section className="preferences-panel">
                <h2>Session &amp; Autosave</h2>
                <p className="preferences-session-copy">
                  Your preferences, loaded playlist, track mixer settings, and unsaved score drafts are saved locally in this browser and restored automatically on reload.
                </p>
                <div className="preferences-session-actions">
                  <div className="preferences-session-footer">
                    <span className="preferences-session-status">
                      {playlist.length === 0
                        ? 'No songs stored in current session'
                        : `${playlist.length} ${playlist.length === 1 ? 'song' : 'songs'} stored locally`}
                    </span>
                    <button
                      type="button"
                      className="preferences-clear-session-button"
                      disabled={playlist.length === 0}
                      onClick={clearSavedSessionAndPlaylist}
                    >
                      Clear saved session
                    </button>
                  </div>
                  <div className="preferences-session-footer">
                    <span className="preferences-session-status">
                      {hasCustomInterfaceDisplayPreferences
                        ? 'Custom interface display preferences saved'
                        : 'Using default interface display'}
                    </span>
                    <button
                      type="button"
                      className="preferences-clear-session-button"
                      disabled={!hasCustomInterfaceDisplayPreferences}
                      onClick={clearInterfaceDisplayPreferences}
                    >
                      Clear interface preferences
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </section>
        )}

        <footer className="app-footer">
          <span className="footer-credit">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z" />
            </svg>
            <span>
              Made with love of music by{' '}
              <a href="http://sebastianungureanu.com/" target="_blank" rel="noreferrer">
                Sebastian Ungureanu
              </a>
              .
            </span>
          </span>
          <a
            className="footer-repo-link"
            href="https://github.com/sebastian-ungureanu/tabengine"
            target="_blank"
            rel="noreferrer"
          >
            <img src={assetPath('GitHub_Invertocat_White.svg')} alt="" width={16} height={16} loading="lazy" decoding="async" />
            sebastian-ungureanu/tabengine
          </a>
        </footer>
      </main>

      <dialog
        ref={studioWarningDialogRef}
        className="confirm-dialog studio-warning-dialog"
        aria-labelledby="studio-warning-dialog-title"
        aria-describedby="studio-warning-dialog-desc"
        onClose={handleStudioWarningDialogClose}
      >
        <div className="studio-warning-header">
          <span className="studio-warning-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            </svg>
          </span>
          <h1 id="studio-warning-dialog-title">Studio Engine is resource-intensive</h1>
        </div>
        <div id="studio-warning-dialog-desc" className="studio-warning-body">
          <p>
            <strong>Studio Engine</strong> runs neural amp modeling (NAM WASM), cabinet impulse-response convolution, and multi-sample instrument synthesis directly in your browser.
          </p>
          <p>
            Rendering realistic audio stems across tracks uses significant CPU and memory and may temporarily affect device responsiveness. You can cancel or switch back to MIDI at any time.
          </p>
        </div>
        <label className="studio-warning-dismiss">
          <input
            type="checkbox"
            checked={studioWarningDontShowAgain}
            onChange={(e) => setStudioWarningDontShowAgain(e.target.checked)}
          />
          <span>Don&apos;t show this warning again</span>
        </label>
        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="confirm-dialog-cancel"
            onClick={() => setPendingStudioWarningAction(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="confirm-dialog-primary"
            onClick={handleConfirmStudioWarning}
          >
            {pendingStudioWarningAction === 'render-all' ? 'Generate tracks' : 'Continue & generate'}
          </button>
        </div>
      </dialog>

      <dialog
        ref={deleteTrackDialogRef}
        className="confirm-dialog"
        aria-labelledby="delete-track-dialog-title"
        aria-describedby="delete-track-dialog-desc"
        onClose={handleDeleteTrackDialogClose}
      >
        <h1 id="delete-track-dialog-title">Delete track?</h1>
        <p id="delete-track-dialog-desc">
          Are you sure you want to delete <strong>{trackPendingDelete?.name}</strong>? This will remove the track and its notes from the current score.
        </p>
        <form method="dialog" className="confirm-dialog-actions">
          <button type="submit" value="cancel" className="confirm-dialog-cancel" autoFocus>
            Cancel
          </button>
          <button type="submit" value="delete" className="confirm-dialog-danger">
            Delete track
          </button>
        </form>
      </dialog>

      <dialog
        ref={addTrackDialogRef}
        className="confirm-dialog add-track-dialog"
        aria-labelledby="add-track-dialog-title"
        onClose={handleAddTrackDialogClose}
      >
        <h1 id="add-track-dialog-title">Add track</h1>
        <form className="add-track-form" onSubmit={handleAddTrackDialogSubmit}>
          <div className="add-track-preview">
            <InstrumentIcon preset={newTrackPreset} className="instrument-icon" />
            <div className="add-track-preview-meta">
              <strong>{newTrackPreset.label}</strong>
              <small>{newTrackPreset.summary}</small>
            </div>
          </div>

          <div className="add-track-field">
            <label htmlFor="new-track-instrument">Instrument</label>
            <StudioSelect
              id="new-track-instrument"
              value={newTrackInstrumentId}
              ariaLabel="Instrument"
              minMenuWidth={240}
              groups={NEW_TRACK_INSTRUMENT_SELECT_GROUPS}
              onChange={(nextValue) => handleNewTrackInstrumentChange(nextValue)}
            />
          </div>

          <label className="add-track-field" htmlFor="new-track-name">
            <span>Track name</span>
            <input
              id="new-track-name"
              type="text"
              value={newTrackName}
              onChange={(e) => {
                setNewTrackName(e.target.value);
                setIsNewTrackNameCustomized(true);
              }}
              placeholder={newTrackPreset.defaultName}
              maxLength={64}
            />
          </label>

          <div className="confirm-dialog-actions">
            <button
              type="button"
              className="confirm-dialog-cancel"
              onClick={() => setIsAddTrackDialogOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="confirm-dialog-primary">
              Add track
            </button>
          </div>
        </form>
      </dialog>

      <Suspense fallback={null}>
        <NewSongDialog
          isOpen={isNewSongDialogOpen}
          defaultInstrumentId={getDefaultInstrumentIdForTrackType(defaultTrackType)}
          onClose={() => setIsNewSongDialogOpen(false)}
          onCreate={handleCreateBlankSong}
        />
      </Suspense>

      <Suspense fallback={null}>
        <TunerDialog
          isOpen={isTunerDialogOpen}
          activeTrack={selectedTrack}
          globalTransposeSemitones={globalTransposeSemitones}
          onRequestPausePlayback={() => {
            if (stateRef.current.isPlaying) {
              editorRef.current?.playPause();
            }
          }}
          onClose={() => setIsTunerDialogOpen(false)}
        />
      </Suspense>

      {isFileDragActive && (
        <div className="file-drop-overlay" aria-live="polite">
          <div className="file-drop-overlay-card">
            <Icon name="file-plus" />
            <strong>Drop score file to open</strong>
            <span>{SUPPORTED_IMPORT_SUMMARY}</span>
          </div>
        </div>
      )}

      {sideTrackDrag && draggedSideTrackModel && (
        <div
          ref={setSideTrackDragGhostNode}
          className="side-track side-track-drag-ghost"
          style={{
            '--track-accent': INSTRUMENT_COLORS[getInstrumentCategory(draggedSideTrackModel)],
            width: `${sideTrackDrag.width}px`
          } as React.CSSProperties}
          aria-hidden="true"
        >
          <div className="side-track-header">
            <div className="track-main">
              <InstrumentIcon track={draggedSideTrackModel} revision={trackNameRevision} className="track-badge" />
              <span className="track-main-text">
                <strong>{draggedSideTrackModel.name}</strong>
              </span>
            </div>
            <span className="track-drag-handle">
              <Icon name="grip" />
            </span>
          </div>
          <div className="side-track-subrow">
            <small className="track-category-label">
              <i className="track-accent-dot" />
              <span>{getInstrumentCategory(draggedSideTrackModel)}</span>
            </small>
          </div>
        </div>
      )}

      {playlistDrag && draggedPlaylistSong && (
        <div
          ref={setPlaylistDragGhostNode}
          className={`playlist-item playlist-drag-ghost ${draggedPlaylistSong.id === activePlaylistId ? 'active' : ''}`}
          style={{ width: `${playlistDrag.width}px` }}
          aria-hidden="true"
        >
          <div className="playlist-select">
            {draggedPlaylistArt ? (
              <span className="playlist-artwork-wrap">
                <img
                  className="playlist-artwork"
                  src={draggedPlaylistArt.thumbUrl}
                  alt=""
                  width={38}
                  height={38}
                  decoding="async"
                />
                <span className="playlist-artwork-index">{playlistDrag.insertIndex + 1}</span>
              </span>
            ) : (
              <span className="playlist-index">{playlistDrag.insertIndex + 1}</span>
            )}
            <span className="playlist-meta">
              <strong>{draggedPlaylistSong.title}</strong>
              <small>
                {draggedPlaylistSong.artist}
                {draggedPlaylistSong.album ? ` - ${draggedPlaylistSong.album}` : ''}
              </small>
              <em>{draggedPlaylistSong.trackCount} {draggedPlaylistSong.trackCount === 1 ? 'track' : 'tracks'}</em>
            </span>
          </div>
          <span className="track-drag-handle playlist-drag-handle">
            <Icon name="grip" />
          </span>
        </div>
      )}

      {toastBanner && (
        <div className={`app-toast-banner ${toastBanner.kind}`} role={toastBanner.kind === 'error' ? 'alert' : 'status'}>
          <span>{toastBanner.message}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToastBanner(null)}
          >
            ×
          </button>
        </div>
      )}
      </ToolbarTooltipPortalProvider>
      <div className="toolbar-tooltip-portal" ref={setTooltipPortal} />
    </div>
  );
}

export default App;

import type * as alphaTab from '@coderline/alphatab';
import type { InstrumentCategory } from '../utils/instruments';

export type RenderBackendId = 'web-studio' | 'native-vst' | 'alphatab-fallback';
export type RenderBackendKind = 'web' | 'native-bridge';
export type AudioPlaybackMode = 'classic' | 'studio';

export type NoteArticulation =
  | 'normal'
  | 'palmMute'
  | 'dead'
  | 'harmonicNatural'
  | 'harmonicArtificial'
  | 'harmonicPinch'
  | 'hammerOn'
  | 'pullOff'
  | 'slideIn'
  | 'slideOut'
  | 'legatoSlide'
  | 'tap'
  | 'letRing'
  | 'ghost'
  | 'accent';

export interface BendCurvePoint {
  /** Normalized position within the note duration [0..1] */
  position: number;
  /** Semitone offset relative to base pitch (can be fractional or negative for whammy) */
  semitones: number;
}

export interface PerformanceNoteEvent {
  /** Onset time in seconds at 1.0x speed (matching alphaTab MidiTickLookup) */
  startSec: number;
  /** Playback duration in seconds at 1.0x speed */
  durationSec: number;
  /** Absolute sounding MIDI pitch (0-127, includes capo for stringed instruments) */
  midiPitch: number;
  /** Velocity normalized [0..1] */
  velocity: number;
  /** 1-based alphaTab string number (1 = highest pitch string), or null for non-stringed */
  string: number | null;
  /** Fret number (0 = open), or null for non-stringed */
  fret: number | null;
  /** Percussion articulation / GM drum pitch if isPercussion */
  percussionPitch: number | null;
  articulation: NoteArticulation;
  pickDirection: 'down' | 'up';
  /** Micro-delay applied for chord strumming (already included in startSec, exposed for diagnostics) */
  strumOffsetSec: number;
  /** Voice-stealing group ID (e.g., string number on guitar, or hi-hat choke group on drums) */
  voiceStealGroup: number | null;
  bendCurve: BendCurvePoint[] | null;
  vibrato: 'none' | 'slight' | 'wide';
  /** Optional delay (seconds from note onset) before vibrato swells in, e.g. when vibrato starts on a tied beat */
  vibratoStartOffsetSec?: number;
  isLetRing: boolean;
  isTiedDestination: boolean;
}

export interface TempoSegment {
  startTick: number;
  endTick: number;
  startSec: number;
  endSec: number;
  bpm: number;
}

export interface MetronomeBeatPoint {
  timeSec: number;
  tick: number;
  barIndex: number;
  beatIndexInBar: number;
  isBarDownbeat: boolean;
  numerator: number;
  denominator: number;
}

export interface CompiledSongTimeline {
  durationSec: number;
  totalTicks: number;
  tempoSegments: TempoSegment[];
  metronomeBeats: MetronomeBeatPoint[];
  /** Deterministic hash of tempo map & bar structure */
  timelineHash: string;
}

export interface TrackPerformancePlan {
  trackIndex: number;
  trackName: string;
  instrumentPresetId: string | null;
  category: InstrumentCategory;
  program: number;
  isPercussion: boolean;
  tuning: number[];
  capo: number;
  durationSec: number;
  timeline: CompiledSongTimeline;
  events: PerformanceNoteEvent[];
  /** Deterministic hash of this track's notes + tuning + capo + tempo map + instrument */
  trackContentHash: string;
  /** Optional isolated single-track Standard MIDI bytes for Option B native VST hosts */
  midiBytes?: Uint8Array;
}

export interface TonePresetDescriptor {
  id: string;
  label: string;
  description: string;
  category: InstrumentCategory;
  backendId: RenderBackendId;
  /** Optional UI section heading in the track tone selector */
  group?: string;
  /** Optional NAM model filename in public/audio-kit/nam/ */
  namModel?: string;
  /** Optional Cabinet IR filename in public/audio-kit/irs/ */
  cabIr?: string;
  /** Optional amp input drive multiplier */
  inputGain?: number;
  /** Optional amp output trim multiplier */
  outputGain?: number;
  /** When true, bypasses both baked reverb IRs and live playback room reverb send */
  isDry?: boolean;
  /** Optional native VST plugin identifier for Option B */
  nativePluginId?: string;
  nativePresetName?: string;
  isDefault?: boolean;
}

export interface BackendCapabilities {
  supportsCustomVstPlugins: boolean;
  supportsNamAmpModels: boolean;
  supportsCancellation: boolean;
  supportsProgress: boolean;
  supportedCategories: InstrumentCategory[];
}

export interface RenderProgress {
  /** 0..1 */
  progress: number;
  stage: string;
}

export interface TrackRenderRequest {
  plan: TrackPerformancePlan;
  tonePresetId: string;
  sampleRate: number;
  /** Optional native plugin override when using Option B */
  nativePluginId?: string;
  /** Optional alphaTab API ref for Tier-3 fallback backend */
  alphaTabApi?: alphaTab.AlphaTabApi | null;
}

export interface RenderedTrackPcm {
  sampleRate: number;
  channels: 1 | 2;
  /** Planar Float32 channel data */
  channelData: Float32Array[];
  durationSec: number;
  peakLinear: number;
  backendId: RenderBackendId;
  tonePresetId: string;
}

export interface IRenderBackend {
  readonly id: RenderBackendId;
  readonly name: string;
  readonly kind: RenderBackendKind;
  isAvailable(): Promise<boolean>;
  getCapabilities(): BackendCapabilities;
  listTonePresets(track: alphaTab.model.Track): Promise<TonePresetDescriptor[]>;
  renderTrack(
    request: TrackRenderRequest,
    onProgress: (progress: RenderProgress) => void,
    signal: AbortSignal
  ): Promise<RenderedTrackPcm>;
}

export type TrackStemCodec = 'audio/ogg;codecs=opus' | 'audio/wav';

export interface RenderedTrackStemMeta {
  trackIndex: number;
  trackName: string;
  trackContentHash: string;
  backendId: RenderBackendId;
  tonePresetId: string;
  codec: TrackStemCodec;
  sampleRate: number;
  channels: 1 | 2;
  durationSec: number;
  byteLength: number;
  renderedAt: number;
  /** Compact normalized amplitude envelope (~128 buckets) for mini waveform display */
  waveformPeaks: number[];
}

export interface StoredTrackStem {
  meta: RenderedTrackStemMeta;
  /** Compressed Ogg Opus (or WAV) bytes */
  audioBytes: Uint8Array;
}

export type TrackRenderStatus = 'idle' | 'queued' | 'rendering' | 'ready' | 'stale' | 'error';

export interface TrackRenderUiState {
  status: TrackRenderStatus;
  progress: number;
  stage: string;
  tonePresetId: string;
  backendId: RenderBackendId | null;
  /** Whether the user enabled realistic playback for this track (allows instant A/B toggle) */
  enabled: boolean;
  byteLength: number;
  renderedAt: number | null;
  errorMessage: string | null;
}

export interface TabEngineBundleManifest {
  format: 'tabengine-studio-bundle';
  version: 1;
  createdAt: number;
  updatedAt: number;
  song: {
    title: string;
    artist: string;
    album: string;
    scorePath: string;
    timelineHash: string;
    durationSec: number;
  };
  stems: Array<
    RenderedTrackStemMeta & {
      filePath: string;
    }
  >;
}

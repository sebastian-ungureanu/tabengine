import type * as alphaTab from '@coderline/alphatab';
import type { TrackSettings } from '../components/TimelineView';
import { defaultAudioKitPackManager } from './assets/PackManager';
import { defaultBackendRegistry } from './backends/BackendRegistry';
import { getDefaultTonePresetIdForTrack, getTonePresetById } from './backends/TonePresets';
import {
  compileScoreContext,
  compileTrackPerformancePlan,
  type CompiledScoreContext
} from './compiler/PerformanceCompiler';
import { HybridStemPlayer, type HybridTrackSource } from './playback/HybridStemPlayer';
import { defaultStemStore } from './storage/StemStore';
import { packTabEngineBundle } from './storage/tabengineBundle';
import type {
  AudioPlaybackMode,
  RenderBackendId,
  RenderedTrackPcm,
  StoredTrackStem,
  TonePresetDescriptor,
  TrackPerformancePlan,
  TrackRenderUiState
} from './types';

export interface StudioEngineSnapshot {
  /** Global binary playback switch: 'classic' (all MIDI) or 'studio' (all rendered stems) */
  playbackMode: AudioPlaybackMode;
  activeBackendName: string;
  hasNativeVstHost: boolean;
  totalTrackCount: number;
  renderedTrackCount: number;
  staleTrackCount: number;
  allTracksRendered: boolean;
  hasAnyRenderedStem: boolean;
  isRenderingAny: boolean;
  activeRenderTrackIndex: number | null;
  queuedCount: number;
  estimatedBundleBytes: number;
  trackStates: Record<number, TrackRenderUiState>;
}

export interface StudioEngineListener {
  (snapshot: StudioEngineSnapshot): void;
}

interface QueuedRenderJob {
  songId: string;
  trackIndex: number;
  tonePresetId: string;
  backendId?: RenderBackendId;
}

interface DecodedTrackBufferEntry {
  hash: string;
  tonePresetId: string;
  buffer: AudioBuffer;
}

const DEFAULT_RENDER_SAMPLE_RATE = 48000;

/**
 * High-level orchestrator for Tab Engine's Client-Side Realistic Sound Engine.
 *
 * Global binary playback model:
 *  - MIDI ('classic'): alphaTab's built-in SoundFont synth plays all tracks.
 *  - Studio ('studio'): HybridStemPlayer plays all rendered realistic stems in sample-accurate
 *    sync with alphaTab's cursor, timeline, loop, speed trainer, pitch shift, and visualizers.
 *
 * Performance architecture:
 *  - Parallel multi-track offline rendering (2-3 concurrent tracks across CPU cores)
 *  - Immediate AudioBuffer playback readiness the instant PCM finishes
 *  - Non-blocking background Opus Web Worker compression + IndexedDB persistence
 */
export class StudioAudioEngine {
  readonly player: HybridStemPlayer;

  private readonly listeners = new Set<StudioEngineListener>();
  private currentSongId: string | null = null;
  private currentScore: alphaTab.model.Score | null = null;
  private currentApi: alphaTab.AlphaTabApi | null = null;
  private compiledContext: CompiledScoreContext | null = null;
  private currentTrackHashes = new Map<number, string>();
  private currentTrackSettings: Record<number, TrackSettings> = {};

  private playbackMode: AudioPlaybackMode = 'classic';
  private trackStates: Record<number, TrackRenderUiState> = {};

  /** Decoded realistic AudioBuffers cached for active song (available immediately after render!) */
  private readonly decodedRealisticBuffers = new Map<number, DecodedTrackBufferEntry>();

  private renderQueue: QueuedRenderJob[] = [];
  private readonly activeJobs = new Map<number, { songId: string; controller: AbortController }>();
  private readonly pendingSaves = new Map<string, Promise<void>>();
  private readonly saveGenerations = new Map<string, number>();
  private autoSwitchToStudioOnQueueFinish = false;

  constructor(callbacks: {
    onTimeUpdate: (timeMs: number) => void;
    onPlaybackEnded: () => void;
    onLoopWrapped?: () => void;
  }) {
    this.player = new HybridStemPlayer(callbacks);
    void defaultBackendRegistry.detectAvailable().then(() => this.emit());
    // Silently pre-warm the audio kit manifest JSON so first render starts immediately
    void defaultAudioKitPackManager.loadManifest().catch(() => {});
  }

  private getMaxConcurrentRenders(): number {
    const cores =
      typeof navigator !== 'undefined' && Number.isFinite(navigator.hardwareConcurrency)
        ? navigator.hardwareConcurrency
        : 4;
    return Math.min(3, Math.max(2, Math.floor(cores / 2)));
  }

  private bumpSaveGeneration(songId: string, trackIndex: number): number {
    const key = `${songId}:${trackIndex}`;
    const next = (this.saveGenerations.get(key) ?? 0) + 1;
    this.saveGenerations.set(key, next);
    return next;
  }

  subscribe(listener: StudioEngineListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): StudioEngineSnapshot {
    const totalTrackCount = this.currentScore?.tracks.length ?? 0;
    const states = Object.values(this.trackStates);
    const renderedTrackCount = states.filter(s => s.status === 'ready').length;
    const staleTrackCount = states.filter(s => s.status === 'stale').length;
    const allTracksRendered = totalTrackCount > 0 && renderedTrackCount === totalTrackCount;
    const hasAnyRenderedStem = renderedTrackCount > 0 || staleTrackCount > 0;
    const isRenderingAny = states.some(s => s.status === 'rendering' || s.status === 'queued');
    const preferred = defaultBackendRegistry.getPreferredBackend();
    const firstActiveIter = this.activeJobs.keys().next();
    const activeRenderTrackIndex = firstActiveIter.done ? null : firstActiveIter.value;

    return {
      playbackMode: this.playbackMode,
      activeBackendName: preferred.name,
      hasNativeVstHost: defaultBackendRegistry.hasNativeVstHost(),
      totalTrackCount,
      renderedTrackCount,
      staleTrackCount,
      allTracksRendered,
      hasAnyRenderedStem,
      isRenderingAny,
      activeRenderTrackIndex,
      queuedCount: this.renderQueue.length,
      estimatedBundleBytes: this.getEstimatedBundleSizeBytes(),
      trackStates: { ...this.trackStates }
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  getCompiledContext(): CompiledScoreContext | null {
    return this.compiledContext;
  }

  async listTonePresetsForTrack(track: alphaTab.model.Track): Promise<TonePresetDescriptor[]> {
    return defaultBackendRegistry.listAllTonePresetsForTrack(track);
  }

  /**
   * Called whenever a song loads or switches in Tab Engine.
   * Hydrates any previously rendered stems (from IndexedDB or a loaded .tabengine bundle),
   * checks content hashes for freshness, and activates Studio mode if stems are ready.
   */
  async bindScore(
    songId: string,
    score: alphaTab.model.Score,
    api: alphaTab.AlphaTabApi | null,
    options?: {
      preloadedBundleStems?: StoredTrackStem[];
      trackSettings?: Record<number, TrackSettings>;
    }
  ): Promise<void> {
    this.cancelAllRenders();
    this.player.clearAllSources();
    this.decodedRealisticBuffers.clear();

    this.currentSongId = songId;
    this.currentScore = score;
    this.currentApi = api;
    if (options?.trackSettings) {
      this.currentTrackSettings = options.trackSettings;
      this.player.setTrackSettings(options.trackSettings);
    }

    await defaultBackendRegistry.detectAvailable();

    const ctx = compileScoreContext(score, api?.settings ?? null);
    this.compiledContext = ctx;
    this.player.setTimeline(ctx.timeline);

    this.currentTrackHashes.clear();
    for (const track of score.tracks) {
      const plan = compileTrackPerformancePlan(score, track, ctx);
      this.currentTrackHashes.set(track.index, plan.trackContentHash);
    }

    const loadedFromBundle = Boolean(options?.preloadedBundleStems && options.preloadedBundleStems.length > 0);
    if (loadedFromBundle && options?.preloadedBundleStems) {
      await defaultStemStore.putStemsFromBundle(songId, options.preloadedBundleStems);
    } else {
      await defaultStemStore.hydrateFromIndexedDb(songId);
    }

    if (this.currentSongId !== songId) return;

    const nextStates: Record<number, TrackRenderUiState> = {};
    let freshCount = 0;

    for (const track of score.tracks) {
      const stored = defaultStemStore.getStem(songId, track.index);
      const liveHash = this.currentTrackHashes.get(track.index);
      const defaultPreset = getDefaultTonePresetIdForTrack(track);

      if (stored) {
        const isFresh = stored.meta.trackContentHash === liveHash;
        if (isFresh) freshCount += 1;
        nextStates[track.index] = {
          status: isFresh ? 'ready' : 'stale',
          progress: 1,
          stage: isFresh ? 'Rendered' : 'Edited — re-render',
          tonePresetId: stored.meta.tonePresetId || defaultPreset,
          backendId: stored.meta.backendId,
          enabled: true,
          byteLength: stored.meta.byteLength,
          renderedAt: stored.meta.renderedAt,
          errorMessage: null
        };
      } else {
        nextStates[track.index] = {
          status: 'idle',
          progress: 0,
          stage: '',
          tonePresetId: defaultPreset,
          backendId: null,
          enabled: false,
          byteLength: 0,
          renderedAt: null,
          errorMessage: null
        };
      }
    }

    this.trackStates = nextStates;
    const shouldActivateStudio =
      freshCount > 0 && (freshCount === score.tracks.length || loadedFromBundle);
    this.playbackMode = shouldActivateStudio ? 'studio' : 'classic';
    this.emit();

    if (this.playbackMode === 'studio') {
      await this.syncPlayerSources();
    }
  }

  clearScore(): void {
    this.cancelAllRenders();
    this.player.clearAllSources();
    this.decodedRealisticBuffers.clear();
    this.currentSongId = null;
    this.currentScore = null;
    this.currentApi = null;
    this.compiledContext = null;
    this.currentTrackHashes.clear();
    this.trackStates = {};
    this.playbackMode = 'classic';
    this.emit();
  }

  /**
   * Re-checks track content hashes after any score/tempo/note edit.
   * Marks edited rendered tracks as 'stale'.
   */
  refreshAfterScoreEdit(): void {
    const score = this.currentScore;
    const songId = this.currentSongId;
    if (!score || !songId) return;

    const ctx = compileScoreContext(score, this.currentApi?.settings ?? null);
    this.compiledContext = ctx;
    this.player.setTimeline(ctx.timeline);

    let changed = false;
    const nextStates: Record<number, TrackRenderUiState> = {};

    for (const track of score.tracks) {
      const plan = compileTrackPerformancePlan(score, track, ctx);
      this.currentTrackHashes.set(track.index, plan.trackContentHash);

      const existingState = this.trackStates[track.index];
      const stored = defaultStemStore.getStem(songId, track.index);
      const liveDecoded = this.decodedRealisticBuffers.get(track.index);
      const renderedHash = liveDecoded?.hash ?? stored?.meta.trackContentHash;

      if (!existingState) {
        changed = true;
        nextStates[track.index] = {
          status: 'idle',
          progress: 0,
          stage: '',
          tonePresetId: getDefaultTonePresetIdForTrack(track),
          backendId: null,
          enabled: false,
          byteLength: 0,
          renderedAt: null,
          errorMessage: null
        };
        continue;
      }

      if (renderedHash && (existingState.status === 'ready' || existingState.status === 'stale')) {
        const isFresh = renderedHash === plan.trackContentHash;
        const nextStatus = isFresh ? 'ready' : 'stale';
        if (existingState.status !== nextStatus) {
          changed = true;
          nextStates[track.index] = {
            ...existingState,
            status: nextStatus,
            stage: isFresh ? 'Rendered' : 'Edited — re-render'
          };
          continue;
        }
      }

      nextStates[track.index] = existingState;
    }

    if (changed || Object.keys(nextStates).length !== Object.keys(this.trackStates).length) {
      this.trackStates = nextStates;
      this.emit();
    }
  }

  setTrackTonePreset(trackIndex: number, tonePresetId: string): void {
    const existing = this.trackStates[trackIndex];
    if (!existing) return;
    const stored = this.currentSongId ? defaultStemStore.getStem(this.currentSongId, trackIndex) : undefined;
    const liveDecoded = this.decodedRealisticBuffers.get(trackIndex);
    const hasRendered = Boolean(liveDecoded || stored);
    const renderedPreset = liveDecoded?.tonePresetId ?? stored?.meta.tonePresetId;
    const renderedHash = liveDecoded?.hash ?? stored?.meta.trackContentHash;
    const isSamePreset = renderedPreset === tonePresetId;
    const isHashFresh = renderedHash === this.currentTrackHashes.get(trackIndex);

    this.trackStates = {
      ...this.trackStates,
      [trackIndex]: {
        ...existing,
        tonePresetId,
        status:
          hasRendered && existing.status !== 'rendering' && existing.status !== 'queued'
            ? isSamePreset && isHashFresh
              ? 'ready'
              : 'stale'
            : existing.status,
        stage:
          hasRendered && !isSamePreset
            ? 'Tone changed — re-render'
            : existing.stage
      }
    };
    this.emit();
  }

  /**
   * Global binary switch between MIDI ('classic') and Studio Engine ('studio').
   * Pre-syncs Studio AudioBuffers before emitting so live mid-playback switches are seamless.
   */
  async setPlaybackMode(mode: AudioPlaybackMode): Promise<void> {
    if (mode === this.playbackMode) return;
    if (mode === 'studio') {
      const hasAnyStem = Object.values(this.trackStates).some(
        s => s.status === 'ready' || s.status === 'stale'
      );
      if (!hasAnyStem) return;
      const songIdAtStart = this.currentSongId;
      // Ensure decoded AudioBuffers are loaded into HybridStemPlayer BEFORE alphaTab switches
      await this.syncPlayerSources();
      if (this.currentSongId !== songIdAtStart) return;
      this.playbackMode = 'studio';
      this.emit();
    } else {
      // Do NOT pause player prematurely here: AlphaTabEditor captures live playback state &
      // exact position during the seamless handoff, then pauses ExternalMedia and resumes MIDI.
      this.playbackMode = 'classic';
      this.emit();
    }
  }

  setTrackSettings(settings: Record<number, TrackSettings>): void {
    this.currentTrackSettings = settings;
    this.player.setTrackSettings(settings);
  }

  setPlaybackRate(speed: number): void {
    this.player.playbackRate = speed;
  }

  setMasterVolume(volume01: number): void {
    this.player.masterVolume = volume01;
  }

  /**
   * Queues a single track for realistic rendering.
   */
  queueTrackRender(trackIndex: number, tonePresetId?: string): void {
    const songId = this.currentSongId;
    const score = this.currentScore;
    if (!songId || !score) return;

    const track = score.tracks.find(t => t.index === trackIndex);
    if (!track) return;

    const existing = this.trackStates[trackIndex];
    const resolvedPreset = tonePresetId ?? existing?.tonePresetId ?? getDefaultTonePresetIdForTrack(track);

    if (this.activeJobs.has(trackIndex)) return;
    this.renderQueue = this.renderQueue.filter(j => !(j.songId === songId && j.trackIndex === trackIndex));

    const presetObj = getTonePresetById(resolvedPreset);
    const backendId: RenderBackendId | undefined = resolvedPreset.startsWith('native:')
      ? 'native-vst'
      : presetObj?.backendId;

    this.renderQueue.push({
      songId,
      trackIndex,
      tonePresetId: resolvedPreset,
      backendId
    });

    this.trackStates = {
      ...this.trackStates,
      [trackIndex]: {
        status: 'queued',
        progress: 0,
        stage: 'Queued…',
        tonePresetId: resolvedPreset,
        backendId: backendId ?? existing?.backendId ?? null,
        enabled: true,
        byteLength: existing?.byteLength ?? 0,
        renderedAt: existing?.renderedAt ?? null,
        errorMessage: null
      }
    };
    this.emit();

    this.pumpRenderQueue();
  }

  /**
   * Queues all unrendered or stale tracks for fast parallel rendering across CPU cores,
   * then switches automatically into Studio mode once complete.
   */
  queueRenderAllTracks(orderedTrackIndices?: number[]): void {
    const score = this.currentScore;
    if (!score) return;
    const indices = orderedTrackIndices?.length
      ? orderedTrackIndices
      : score.tracks.map(t => t.index);

    let queuedAny = false;
    for (const idx of indices) {
      const state = this.trackStates[idx];
      if (!state || state.status === 'idle' || state.status === 'stale' || state.status === 'error') {
        this.queueTrackRender(idx);
        queuedAny = true;
      }
    }
    if (queuedAny) {
      this.autoSwitchToStudioOnQueueFinish = true;
    } else if (this.getSnapshot().allTracksRendered) {
      void this.setPlaybackMode('studio');
    }
  }

  private resetCancelledTrackState(trackIndex: number): void {
    const existing = this.trackStates[trackIndex];
    if (!existing || (existing.status !== 'queued' && existing.status !== 'rendering')) return;
    const stored = this.currentSongId ? defaultStemStore.getStem(this.currentSongId, trackIndex) : undefined;
    const liveDecoded = this.decodedRealisticBuffers.get(trackIndex);
    const renderedHash = liveDecoded?.hash ?? stored?.meta.trackContentHash;
    const isFresh = Boolean(renderedHash && renderedHash === this.currentTrackHashes.get(trackIndex));
    const hasStem = Boolean(liveDecoded || stored);

    this.trackStates = {
      ...this.trackStates,
      [trackIndex]: {
        ...existing,
        status: hasStem ? (isFresh ? 'ready' : 'stale') : 'idle',
        progress: hasStem ? 1 : 0,
        stage: hasStem ? (isFresh ? 'Rendered' : 'Edited — re-render') : '',
        errorMessage: null
      }
    };
  }

  cancelTrackRender(trackIndex: number): void {
    this.renderQueue = this.renderQueue.filter(j => j.trackIndex !== trackIndex);
    const active = this.activeJobs.get(trackIndex);
    if (active) {
      active.controller.abort();
      this.activeJobs.delete(trackIndex);
    }
    this.resetCancelledTrackState(trackIndex);
    this.emit();
    this.pumpRenderQueue();
  }

  cancelAllRenders(): void {
    this.autoSwitchToStudioOnQueueFinish = false;
    const queuedIndices = this.renderQueue.map(j => j.trackIndex);
    this.renderQueue = [];
    const activeIndices = Array.from(this.activeJobs.keys());
    for (const active of this.activeJobs.values()) {
      active.controller.abort();
    }
    this.activeJobs.clear();

    const toReset = [...queuedIndices, ...activeIndices];
    for (const idx of toReset) {
      this.resetCancelledTrackState(idx);
    }
    if (toReset.length > 0) {
      this.emit();
    }
  }

  async clearAllStems(): Promise<void> {
    this.cancelAllRenders();
    this.player.clearAllSources();
    this.decodedRealisticBuffers.clear();
    if (this.currentSongId && this.currentScore) {
      for (const t of this.currentScore.tracks) {
        this.bumpSaveGeneration(this.currentSongId, t.index);
      }
      await defaultStemStore.clearSong(this.currentSongId);
    }
    const nextStates: Record<number, TrackRenderUiState> = {};
    for (const [k, v] of Object.entries(this.trackStates)) {
      nextStates[Number(k)] = {
        ...v,
        status: 'idle',
        progress: 0,
        stage: '',
        backendId: null,
        enabled: false,
        byteLength: 0,
        renderedAt: null,
        errorMessage: null
      };
    }
    this.trackStates = nextStates;
    this.playbackMode = 'classic';
    this.emit();
  }

  async clearTrackStem(trackIndex: number): Promise<void> {
    this.cancelTrackRender(trackIndex);
    const songId = this.currentSongId;
    if (songId) {
      this.bumpSaveGeneration(songId, trackIndex);
      await defaultStemStore.removeStem(songId, trackIndex);
    }
    this.decodedRealisticBuffers.delete(trackIndex);
    this.player.removeSource(trackIndex);
    const existing = this.trackStates[trackIndex];
    if (existing) {
      this.trackStates = {
        ...this.trackStates,
        [trackIndex]: {
          ...existing,
          status: 'idle',
          progress: 0,
          stage: '',
          backendId: null,
          enabled: false,
          byteLength: 0,
          renderedAt: null,
          errorMessage: null
        }
      };
      const anyRemaining = Object.values(this.trackStates).some(
        s => s.status === 'ready' || s.status === 'stale'
      );
      if (!anyRemaining) {
        this.player.pause();
        this.playbackMode = 'classic';
      }
      this.emit();
    }
  }

  async handleTrackDeleted(deletedTrackIndex: number): Promise<void> {
    if (!this.currentSongId) return;
    this.cancelAllRenders();
    await this.flushPendingSaves();
    this.decodedRealisticBuffers.clear();
    await defaultStemStore.handleTrackDeleted(this.currentSongId, deletedTrackIndex);
    if (this.currentScore && this.currentSongId) {
      await this.bindScore(this.currentSongId, this.currentScore, this.currentApi, {
        trackSettings: this.currentTrackSettings
      });
    }
  }

  async deleteSongStems(songId: string): Promise<void> {
    await defaultStemStore.clearSong(songId);
    if (this.currentSongId === songId) {
      this.decodedRealisticBuffers.clear();
    }
  }

  /**
   * Launches up to `getMaxConcurrentRenders()` tracks in parallel so multi-track rendering
   * utilizes multiple CPU cores across independent OfflineAudioContexts & AudioWorklets.
   */
  private pumpRenderQueue(): void {
    const maxConcurrent = this.getMaxConcurrentRenders();

    while (this.activeJobs.size < maxConcurrent && this.renderQueue.length > 0) {
      const job = this.renderQueue.shift()!;
      if (job.songId !== this.currentSongId || !this.currentScore) continue;
      if (this.activeJobs.has(job.trackIndex)) continue;

      const controller = new AbortController();
      this.activeJobs.set(job.trackIndex, { songId: job.songId, controller });
      void this.runRenderJob(job, controller);
    }

    if (this.activeJobs.size === 0 && this.renderQueue.length === 0 && this.autoSwitchToStudioOnQueueFinish) {
      this.autoSwitchToStudioOnQueueFinish = false;
      const snap = this.getSnapshot();
      if (snap.renderedTrackCount > 0) {
        void this.setPlaybackMode('studio');
      }
    }
  }

  private async runRenderJob(job: QueuedRenderJob, abortController: AbortController): Promise<void> {
    let displayedProgress = 0.01;
    let targetProgress = 0.04;
    let latestStage = 'Compiling tab…';
    let lastEmittedBucket = -1;
    let lastEmittedStage = '';
    let isCompleting = false;
    let lastTickMs = performance.now();
    let completionResolve: (() => void) | null = null;

    const emitSmoothProgress = (force = false) => {
      if (abortController.signal.aborted || job.songId !== this.currentSongId) return;
      const bucket = Math.round(displayedProgress * 200);
      if (!force && bucket === lastEmittedBucket && latestStage === lastEmittedStage) {
        return;
      }
      lastEmittedBucket = bucket;
      lastEmittedStage = latestStage;
      this.updateTrackState(job.trackIndex, {
        status: 'rendering',
        progress: displayedProgress,
        stage: latestStage,
        errorMessage: null
      });
    };

    const stepDisplayedProgress = () => {
      if (abortController.signal.aborted || job.songId !== this.currentSongId) {
        completionResolve?.();
        return;
      }
      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.005, (now - lastTickMs) / 1000));
      lastTickMs = now;

      if (isCompleting) {
        const diff = 1.0 - displayedProgress;
        const speed = Math.max(2.2, Math.min(4.2, diff * 10));
        displayedProgress = Math.min(1.0, displayedProgress + speed * dt);
        emitSmoothProgress();
        if (displayedProgress >= 0.995) {
          completionResolve?.();
        }
        return;
      }

      const clampedTarget = Math.max(displayedProgress, Math.min(0.98, targetProgress));
      const diff = clampedTarget - displayedProgress;

      if (diff > 0.001) {
        // Bounded upward velocity so cached asset jumps step gradually through numbers
        const maxSpeed = 0.85;
        const minSpeed = 0.15;
        const speed = Math.max(minSpeed, Math.min(maxSpeed, diff * 4.8));
        displayedProgress = Math.min(clampedTarget, displayedProgress + speed * dt);
      } else {
        // Subtle creep during heavy DSP/WASM steps so progress never appears frozen
        const creepCeiling = Math.min(0.94, clampedTarget + 0.1);
        if (displayedProgress < creepCeiling) {
          displayedProgress = Math.min(creepCeiling, displayedProgress + 0.028 * dt);
        }
      }
      emitSmoothProgress();
    };

    let progressTimerId: ReturnType<typeof globalThis.setInterval> | null = null;
    const stopProgressTimer = () => {
      if (progressTimerId !== null) {
        globalThis.clearInterval(progressTimerId);
        progressTimerId = null;
      }
      completionResolve?.();
    };

    try {
      if (job.songId !== this.currentSongId || !this.currentScore) return;
      const track = this.currentScore.tracks.find(t => t.index === job.trackIndex);
      if (!track) return;

      emitSmoothProgress(true);
      progressTimerId = globalThis.setInterval(stepDisplayedProgress, 24);

      await defaultBackendRegistry.detectAvailable();
      if (abortController.signal.aborted || job.songId !== this.currentSongId) return;

      const backend =
        (job.backendId ? defaultBackendRegistry.get(job.backendId) : undefined) ??
        defaultBackendRegistry.getPreferredBackend();

      const ctx = this.compiledContext ?? compileScoreContext(this.currentScore, this.currentApi?.settings ?? null);
      this.compiledContext = ctx;

      const plan = compileTrackPerformancePlan(this.currentScore, track, ctx, {
        settings: this.currentApi?.settings ?? null,
        includeMidiBytes: backend.kind === 'native-bridge'
      });
      this.currentTrackHashes.set(track.index, plan.trackContentHash);
      targetProgress = Math.max(targetProgress, 0.06);

      const pcm = await backend.renderTrack(
        {
          plan,
          tonePresetId: job.tonePresetId,
          sampleRate: DEFAULT_RENDER_SAMPLE_RATE,
          alphaTabApi: this.currentApi
        },
        prog => {
          if (abortController.signal.aborted) return;
          if (prog.stage) latestStage = prog.stage;
          const clamped = Math.max(0.04, Math.min(0.98, prog.progress));
          if (clamped > targetProgress) {
            targetProgress = clamped;
          }
        },
        abortController.signal
      );

      if (abortController.signal.aborted || job.songId !== this.currentSongId) {
        return;
      }

      // Immediately create playable AudioBuffer BEFORE background Opus compression starts!
      const audioCtx = this.player.getAudioContext();
      const audioBuffer = audioCtx.createBuffer(pcm.channels, pcm.channelData[0].length, pcm.sampleRate);
      for (let ch = 0; ch < pcm.channels; ch++) {
        audioBuffer.copyToChannel(pcm.channelData[ch] as Float32Array<ArrayBuffer>, ch);
      }
      this.decodedRealisticBuffers.set(job.trackIndex, {
        hash: plan.trackContentHash,
        tonePresetId: pcm.tonePresetId,
        buffer: audioBuffer
      });

      // Let very fast/cached renders smoothly sweep through 100% rather than snapping abruptly
      if (displayedProgress < 0.985 && !abortController.signal.aborted && job.songId === this.currentSongId) {
        isCompleting = true;
        targetProgress = 1.0;
        latestStage = 'Finalizing…';
        await new Promise<void>(resolve => {
          completionResolve = resolve;
          const onAbort = () => resolve();
          abortController.signal.addEventListener('abort', onAbort, { once: true });
          stepDisplayedProgress();
        });
        completionResolve = null;
      }
      stopProgressTimer();

      if (abortController.signal.aborted || job.songId !== this.currentSongId) {
        return;
      }

      const renderedAt = Date.now();
      const estimatedBytes = Math.round(pcm.durationSec * (pcm.channels === 2 ? 14000 : 10000));

      this.updateTrackState(job.trackIndex, {
        status: 'ready',
        progress: 1,
        stage: 'Rendered',
        tonePresetId: pcm.tonePresetId,
        backendId: pcm.backendId,
        enabled: true,
        byteLength: estimatedBytes,
        renderedAt,
        errorMessage: null
      });

      if (this.playbackMode === 'studio') {
        const renderedPreset = getTonePresetById(pcm.tonePresetId);
        this.player.upsertSource({
          trackIndex: track.index,
          isPercussion: track.isPercussion,
          buffer: audioBuffer,
          isRealistic: true,
          isDry: Boolean(renderedPreset?.isDry)
        });
      }

      // Compress to Ogg Opus in the dedicated Web Worker & persist to IndexedDB in background!
      this.persistStemInBackground(job.songId, plan, pcm, renderedAt);
    } catch (err) {
      stopProgressTimer();
      if (err instanceof DOMException && err.name === 'AbortError') {
        // Cancelled cleanly
      } else {
        const msg = err instanceof Error ? err.message : 'Track render failed.';
        this.updateTrackState(job.trackIndex, {
          status: 'error',
          progress: 0,
          stage: 'Error',
          errorMessage: msg
        });
      }
    } finally {
      stopProgressTimer();
      const current = this.activeJobs.get(job.trackIndex);
      if (current?.controller === abortController) {
        this.activeJobs.delete(job.trackIndex);
      }
      this.pumpRenderQueue();
      this.emit();
    }
  }

  /**
   * Offloads Ogg Opus encoding to the background Web Worker (zero-copy buffer transfer)
   * and writes the compressed stem to IndexedDB without blocking playback or the next track render.
   */
  private persistStemInBackground(
    songId: string,
    plan: TrackPerformancePlan,
    pcm: RenderedTrackPcm,
    renderedAt: number
  ): void {
    const key = `${songId}:${plan.trackIndex}`;
    const generation = this.bumpSaveGeneration(songId, plan.trackIndex);

    const savePromise = defaultStemStore
      .saveRenderedPcm(songId, plan, pcm, {
        transferInput: true,
        renderedAt,
        shouldCommit: () => this.saveGenerations.get(key) === generation
      })
      .then(stored => {
        if (!stored) return;
        if (this.currentSongId !== songId) return;
        if (this.saveGenerations.get(key) !== generation) return;
        const currentState = this.trackStates[plan.trackIndex];
        if (currentState && currentState.renderedAt === renderedAt) {
          this.updateTrackState(plan.trackIndex, {
            byteLength: stored.meta.byteLength
          });
        }
      })
      .catch(err => {
        console.warn(`[TabEngine Studio] Background Opus save failed for track ${plan.trackIndex}:`, err);
      })
      .finally(() => {
        if (this.pendingSaves.get(key) === savePromise) {
          this.pendingSaves.delete(key);
        }
      });

    this.pendingSaves.set(key, savePromise);
  }

  /**
   * Awaits any in-flight background Opus worker compression & IndexedDB writes.
   */
  async flushPendingSaves(): Promise<void> {
    if (this.pendingSaves.size === 0) return;
    await Promise.allSettled(Array.from(this.pendingSaves.values()));
  }

  private updateTrackState(trackIndex: number, patch: Partial<TrackRenderUiState>): void {
    const prev = this.trackStates[trackIndex];
    if (!prev) return;
    this.trackStates = {
      ...this.trackStates,
      [trackIndex]: { ...prev, ...patch }
    };
    this.emit();
  }

  /**
   * Loads all rendered realistic stems for the active song into HybridStemPlayer.
   * Uses freshly rendered in-memory AudioBuffers immediately (even while Opus compresses in background).
   */
  async syncPlayerSources(): Promise<void> {
    const score = this.currentScore;
    const songId = this.currentSongId;
    if (!score || !songId) return;

    const audioCtx = this.player.getAudioContext();
    const sources: HybridTrackSource[] = [];

    for (const track of score.tracks) {
      let cached = this.decodedRealisticBuffers.get(track.index);
      const stored = defaultStemStore.getStem(songId, track.index);

      if (!cached && stored) {
        const decoded = await defaultStemStore.decodeStem(audioCtx, stored);
        if (this.currentSongId !== songId) return;
        cached = {
          hash: stored.meta.trackContentHash,
          tonePresetId: stored.meta.tonePresetId,
          buffer: decoded
        };
        this.decodedRealisticBuffers.set(track.index, cached);
      }

      if (!cached) continue;

      const preset = getTonePresetById(cached.tonePresetId);
      sources.push({
        trackIndex: track.index,
        isPercussion: track.isPercussion,
        buffer: cached.buffer,
        isRealistic: true,
        isDry: Boolean(preset?.isDry)
      });
    }

    if (this.currentSongId === songId) {
      this.player.setSources(sources);
    }
  }

  /**
   * Builds a self-contained portable `.tabengine` ZIP archive containing `score.gp`,
   * `manifest.json`, and all rendered Ogg Opus stems for the active song.
   */
  async exportStudioBundle(
    gpScoreBytes: Uint8Array
  ): Promise<{ bytes: Uint8Array; stemCount: number }> {
    const score = this.currentScore;
    const songId = this.currentSongId;
    if (!score || !songId) {
      throw new Error('No active score loaded.');
    }

    await this.flushPendingSaves();

    const stems = defaultStemStore.listStems(songId);
    const bytes = packTabEngineBundle({
      title: score.title || 'Untitled',
      artist: score.artist || '',
      album: score.album || '',
      timelineHash: this.compiledContext?.timeline.timelineHash ?? '',
      durationSec: this.compiledContext?.timeline.durationSec ?? 0,
      gpScoreBytes,
      stems
    });

    return { bytes, stemCount: stems.length };
  }

  /**
   * Exports a stereo audio mixdown (.ogg or .wav) of all rendered tracks respecting Vol/Pan/Mute/Solo.
   */
  async exportMixdownAudio(
    format: 'ogg' | 'wav' = 'ogg'
  ): Promise<{ bytes: Uint8Array; mimeType: string; extension: string }> {
    const score = this.currentScore;
    const songId = this.currentSongId;
    if (!score || !songId) {
      throw new Error('No active score loaded.');
    }

    const audioCtx = this.player.getAudioContext();
    const anySolo = Object.values(this.currentTrackSettings).some(s => s.solo);
    const mixInputs: Array<{
      buffer: AudioBuffer;
      volume01: number;
      panMinus1To1: number;
      muted: boolean;
    }> = [];

    for (const track of score.tracks) {
      const ts = this.currentTrackSettings[track.index] ?? { volume: 8, pan: 0, mute: false, solo: false };
      const muted = ts.mute || (anySolo && !ts.solo);
      if (muted) continue;

      let cached = this.decodedRealisticBuffers.get(track.index);
      const stored = defaultStemStore.getStem(songId, track.index);
      if (!cached && stored) {
        const decoded = await defaultStemStore.decodeStem(audioCtx, stored);
        cached = {
          hash: stored.meta.trackContentHash,
          tonePresetId: stored.meta.tonePresetId,
          buffer: decoded
        };
        this.decodedRealisticBuffers.set(track.index, cached);
      }
      if (!cached) continue;

      mixInputs.push({
        buffer: cached.buffer,
        volume01: Math.max(0, Math.min(1.5, (ts.volume / 16) * 1.15)),
        panMinus1To1: Math.max(-1, Math.min(1, ts.pan / 8)),
        muted: false
      });
    }

    if (mixInputs.length === 0) {
      throw new Error('Render at least one audible track before exporting Studio audio.');
    }

    return defaultStemStore.renderMixdown(mixInputs, format, score.title || 'Tab Engine Mix');
  }

  getStoredStemCount(): number {
    if (!this.currentSongId) return 0;
    return defaultStemStore.listStems(this.currentSongId).length;
  }

  getEstimatedBundleSizeBytes(): number {
    if (!this.currentSongId) return 0;
    let total = 48 * 1024;
    const counted = new Set<number>();
    for (const stem of defaultStemStore.listStems(this.currentSongId)) {
      total += stem.audioBytes.byteLength;
      counted.add(stem.meta.trackIndex);
    }
    for (const [trackIndex, decoded] of this.decodedRealisticBuffers.entries()) {
      if (!counted.has(trackIndex)) {
        total += Math.round(
          decoded.buffer.duration * (decoded.buffer.numberOfChannels === 2 ? 14000 : 10000)
        );
      }
    }
    return total;
  }

  dispose(): void {
    this.cancelAllRenders();
    this.player.dispose();
    this.listeners.clear();
  }
}

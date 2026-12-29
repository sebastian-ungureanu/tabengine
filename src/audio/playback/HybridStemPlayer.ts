import type * as alphaTab from '@coderline/alphatab';
import type { SignalsmithStretchNode } from 'signalsmith-stretch';
import { assetPath } from '../../utils/assetPaths';
import type { TrackSettings } from '../../components/TimelineView';
import type { CompiledSongTimeline, MetronomeBeatPoint } from '../types';

export interface HybridTrackSource {
  trackIndex: number;
  isPercussion: boolean;
  buffer: AudioBuffer;
  isRealistic: boolean;
  /** When true, skips the live room reverb send on playback */
  isDry?: boolean;
}

export interface HybridStemPlayerCallbacks {
  onTimeUpdate: (timeMs: number) => void;
  onPlaybackEnded: () => void;
  onLoopWrapped?: () => void;
}

interface ActiveTrackNodes {
  trackIndex: number;
  isPercussion: boolean;
  gainNode: GainNode;
  pannerNode: StereoPannerNode;
  reverbSendGain: GainNode;
  bufferSource: AudioBufferSourceNode | null;
  stretchNode: SignalsmithStretchNode | null;
}

const MAX_TRACK_VOLUME = 16;
const MAX_PAN = 8;

/**
 * Single-AudioContext hybrid playback engine implementing alphaTab's IExternalMediaHandler.
 *
 * Plays realistic rendered stems and auto-bounced fallback stems on ONE hardware audio clock
 * (0 ms drift), with:
 *  - Instant live Volume, Pan, Mute & Solo
 *  - Shared stereo room reverb send (allows guitars/bass to stay mono in RAM)
 *  - Dual-behavior pitch/time stretching via SignalsmithStretch (Melodic bus shifts pitch + tempo;
 *    Percussion bus stretches tempo ONLY so drums stay at natural pitch!)
 *  - Sample-accurate Web Audio Metronome & Count-in
 *  - Seamless A-B section looping
 */
export class HybridStemPlayer implements alphaTab.synth.IExternalMediaHandler {
  private audioContext: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbReturnGain: GainNode | null = null;
  private reverbLoadPromise: Promise<void> | null = null;

  private readonly callbacks: HybridStemPlayerCallbacks;
  private readonly sources = new Map<number, HybridTrackSource>();
  private readonly activeNodes = new Map<number, ActiveTrackNodes>();
  private trackSettings: Record<number, TrackSettings> = {};
  private timeline: CompiledSongTimeline | null = null;

  private _durationMs = 0;
  private _playbackRate = 1.0;
  private _masterVolume = 1.0;
  private _globalTranspose = 0;
  private _metronomeVolume = 0;
  private _countInVolume = 0;

  private loopEnabled = false;
  private loopStartMs = 0;
  private loopEndMs = 0;

  private isPlaying = false;
  private isStartingAudio = false;
  private skipNextCountIn = false;
  private positionSec = 0;
  private anchorAudioTime = 0;
  private anchorPositionSec = 0;
  private inCountIn = false;
  private countInEndAudioTime = 0;
  private nextMetronomeIndex = 0;
  private rafId: number | null = null;
  private startToken = 0;

  constructor(callbacks: HybridStemPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  get backingTrackDuration(): number {
    return this._durationMs;
  }

  get playbackRate(): number {
    return this._playbackRate;
  }

  set playbackRate(value: number) {
    const clamped = Math.max(0.25, Math.min(2.5, Number.isFinite(value) ? value : 1));
    if (Math.abs(clamped - this._playbackRate) < 0.0005) return;
    const currentPos = this.getCurrentPositionSec();
    this._playbackRate = clamped;
    this.positionSec = currentPos;
    if (this.isPlaying && !this.inCountIn) {
      void this.restartPlaybackFrom(currentPos, false);
    }
  }

  get masterVolume(): number {
    return this._masterVolume;
  }

  set masterVolume(value: number) {
    const clamped = Math.max(0, Math.min(1.5, Number.isFinite(value) ? value : 1));
    this._masterVolume = clamped;
    if (this.masterGain && this.audioContext) {
      this.masterGain.gain.setTargetAtTime(clamped, this.audioContext.currentTime, 0.015);
    }
  }

  getAudioContext(): AudioContext {
    if (!this.audioContext || this.audioContext.state === 'closed') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx({ sampleRate: 48000 });
      const masterGain = ctx.createGain();
      masterGain.gain.value = this._masterVolume;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      const reverbConvolver = ctx.createConvolver();
      const reverbReturn = ctx.createGain();
      reverbReturn.gain.value = 0.16;

      reverbConvolver.connect(reverbReturn);
      reverbReturn.connect(masterGain);
      masterGain.connect(limiter);
      limiter.connect(ctx.destination);

      this.audioContext = ctx;
      this.masterGain = masterGain;
      this.masterLimiter = limiter;
      this.reverbConvolver = reverbConvolver;
      this.reverbReturnGain = reverbReturn;
      this.reverbLoadPromise = this.loadRoomReverbIr(ctx, reverbConvolver);
    }
    return this.audioContext;
  }

  private async loadRoomReverbIr(ctx: AudioContext, convolver: ConvolverNode): Promise<void> {
    try {
      const res = await fetch(assetPath('audio-kit/irs/plate.wav'));
      if (!res.ok) return;
      const bytes = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(bytes);
      // Trim reverb tail to 1.2s for tight, uncluttered band playback
      const maxSamples = Math.min(decoded.length, Math.round(decoded.sampleRate * 1.2));
      const trimmed = ctx.createBuffer(decoded.numberOfChannels, maxSamples, decoded.sampleRate);
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const src = decoded.getChannelData(ch);
        const dst = trimmed.getChannelData(ch);
        for (let i = 0; i < maxSamples; i++) {
          const fade = i > maxSamples * 0.7 ? 1 - (i - maxSamples * 0.7) / (maxSamples * 0.3) : 1;
          dst[i] = src[i] * fade;
        }
      }
      convolver.buffer = trimmed;
    } catch {
      // Reverb IR is optional; dry playback still works cleanly
    }
  }

  setTimeline(timeline: CompiledSongTimeline | null): void {
    this.timeline = timeline;
    if (timeline && timeline.durationSec > 0) {
      // Keep backingTrackDuration locked to the exact 1.0x score duration (excluding reverb tail)
      // so alphaTab's BackingTrackPlayer sync math stays 1:1 across all playback speeds.
      this._durationMs = Math.round(timeline.durationSec * 1000);
    }
  }

  setSources(sources: HybridTrackSource[]): void {
    const wasPlaying = this.isPlaying;
    const resumePos = this.getCurrentPositionSec();

    this.sources.clear();
    for (const src of sources) {
      this.sources.set(src.trackIndex, src);
    }
    if (this.timeline && this.timeline.durationSec > 0) {
      this._durationMs = Math.round(this.timeline.durationSec * 1000);
    } else {
      let maxDurSec = 0;
      for (const src of sources) {
        if (src.buffer.duration > maxDurSec) maxDurSec = src.buffer.duration;
      }
      this._durationMs = Math.round(maxDurSec * 1000);
    }

    if (wasPlaying) {
      void this.restartPlaybackFrom(resumePos, false);
    }
  }

  upsertSource(source: HybridTrackSource): void {
    this.sources.set(source.trackIndex, source);
    if (!this.timeline || this.timeline.durationSec <= 0) {
      const durMs = Math.round(source.buffer.duration * 1000);
      if (durMs > this._durationMs) {
        this._durationMs = durMs;
      }
    }
    if (this.isPlaying && !this.inCountIn) {
      void this.restartPlaybackFrom(this.getCurrentPositionSec(), false);
    }
  }

  removeSource(trackIndex: number): void {
    this.sources.delete(trackIndex);
    const active = this.activeNodes.get(trackIndex);
    if (active) {
      this.disposeActiveTrackNodes(active);
      this.activeNodes.delete(trackIndex);
    }
  }

  clearAllSources(): void {
    this.pause();
    this.sources.clear();
    this.positionSec = 0;
    this._durationMs = 0;
  }

  setTrackSettings(settings: Record<number, TrackSettings>): void {
    this.trackSettings = settings;
    this.applyAllMixLevels();
  }

  setGlobalTranspose(semitones: number): void {
    const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
    if (clamped === this._globalTranspose) return;
    const currentPos = this.getCurrentPositionSec();
    this._globalTranspose = clamped;
    if (this.isPlaying && !this.inCountIn) {
      void this.restartPlaybackFrom(currentPos, false);
    }
  }

  setMetronomeVolume(volume: number): void {
    this._metronomeVolume = Math.max(0, Math.min(1.5, volume));
  }

  setCountInVolume(volume: number): void {
    this._countInVolume = Math.max(0, Math.min(1.5, volume));
  }

  setLoopRangeMs(startMs: number, endMs: number, enabled: boolean): void {
    const nextEnabled = enabled && endMs > startMs;
    const nextStart = nextEnabled ? Math.max(0, startMs) : 0;
    const nextEnd = nextEnabled ? Math.max(nextStart, endMs) : 0;
    if (
      nextEnabled === this.loopEnabled &&
      Math.abs(nextStart - this.loopStartMs) < 1 &&
      Math.abs(nextEnd - this.loopEndMs) < 1
    ) {
      return;
    }
    this.loopEnabled = nextEnabled;
    this.loopStartMs = nextStart;
    this.loopEndMs = nextEnd;

    if (this.isPlaying && !this.inCountIn && this.needsStretchMode()) {
      const currentPos = this.getCurrentPositionSec();
      void this.restartPlaybackFrom(currentPos, false);
    }
  }

  seekTo(timeMs: number): void {
    const maxSec = Math.max(0, this._durationMs / 1000);
    const clampedSec = Math.max(0, Math.min(maxSec, timeMs / 1000));
    if (this.isPlaying && !this.inCountIn && Math.abs(clampedSec - this.getCurrentPositionSec()) < 0.045) {
      return;
    }
    this.positionSec = clampedSec;
    this.anchorPositionSec = clampedSec;
    if (this.isPlaying) {
      void this.restartPlaybackFrom(clampedSec, false);
    }
  }

  isCurrentlyPlaying(): boolean {
    return this.isPlaying;
  }

  getCurrentPositionMs(): number {
    return this.getCurrentPositionSec() * 1000;
  }

  suppressNextCountIn(): void {
    this.skipNextCountIn = true;
  }

  play(): void {
    if (this.isPlaying) return;
    const ctx = this.getAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    let startSec = this.positionSec;
    if (this.loopEnabled && this.loopEndMs > this.loopStartMs) {
      if (startSec * 1000 < this.loopStartMs || startSec * 1000 >= this.loopEndMs - 20) {
        startSec = this.loopStartMs / 1000;
      }
    } else if (this._durationMs > 0 && startSec * 1000 >= this._durationMs - 30) {
      startSec = 0;
    }

    const allowCountIn = !this.skipNextCountIn && this._countInVolume > 0.01;
    this.skipNextCountIn = false;

    this.isPlaying = true;
    void this.restartPlaybackFrom(startSec, allowCountIn);
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.positionSec = this.getCurrentPositionSec();
    this.isPlaying = false;
    this.isStartingAudio = false;
    this.inCountIn = false;
    this.startToken += 1;
    this.stopAllAudioSources();
    this.stopRaf();
  }

  dispose(): void {
    this.pause();
    this.sources.clear();
    try {
      this.masterGain?.disconnect();
      this.masterLimiter?.disconnect();
      this.reverbConvolver?.disconnect();
      this.reverbReturnGain?.disconnect();
    } catch {
      // ignore
    }
    if (this.audioContext && this.audioContext.state !== 'closed') {
      void this.audioContext.close();
    }
    this.audioContext = null;
    this.masterGain = null;
    this.masterLimiter = null;
    this.reverbConvolver = null;
    this.reverbReturnGain = null;
  }

  private needsStretchMode(): boolean {
    return Math.abs(this._playbackRate - 1.0) > 0.001 || this._globalTranspose !== 0;
  }

  private computeEffectiveTrackMix(trackIndex: number): { gain: number; pan: number; muted: boolean } {
    const s = this.trackSettings[trackIndex] ?? { volume: 8, pan: 0, mute: false, solo: false };
    const anySolo = Object.values(this.trackSettings).some(ts => ts.solo);
    const muted = s.mute || (anySolo && !s.solo);
    const gain = muted ? 0 : Math.max(0, Math.min(1.5, (s.volume / MAX_TRACK_VOLUME) * 1.15));
    const pan = Math.max(-1, Math.min(1, s.pan / MAX_PAN));
    return { gain, pan, muted };
  }

  private applyAllMixLevels(): void {
    const ctx = this.audioContext;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const [trackIndex, node] of this.activeNodes.entries()) {
      const { gain, pan } = this.computeEffectiveTrackMix(trackIndex);
      node.gainNode.gain.setTargetAtTime(gain, now, 0.012);
      node.pannerNode.pan.setTargetAtTime(pan, now, 0.012);
    }
  }

  private getCurrentPositionSec(): number {
    if (!this.isPlaying || !this.audioContext || this.isStartingAudio) {
      return this.positionSec;
    }
    if (this.inCountIn) {
      return this.anchorPositionSec;
    }
    const elapsedWall = Math.max(0, this.audioContext.currentTime - this.anchorAudioTime);
    const rawPos = this.anchorPositionSec + elapsedWall * this._playbackRate;
    if (this.loopEnabled && this.loopEndMs > this.loopStartMs) {
      const loopStartSec = this.loopStartMs / 1000;
      const loopEndSec = this.loopEndMs / 1000;
      const loopLen = Math.max(0.05, loopEndSec - loopStartSec);
      if (rawPos >= loopEndSec) {
        return loopStartSec + ((rawPos - loopStartSec) % loopLen);
      }
    }
    return Math.min(this._durationMs / 1000, rawPos);
  }

  private stopAllAudioSources(): void {
    for (const node of this.activeNodes.values()) {
      this.disposeActiveTrackNodes(node);
    }
    this.activeNodes.clear();
  }

  private disposeActiveTrackNodes(node: ActiveTrackNodes): void {
    if (node.bufferSource) {
      try {
        node.bufferSource.stop();
      } catch {
        // ignore if already stopped
      }
      try {
        node.bufferSource.disconnect();
      } catch {
        // ignore
      }
      node.bufferSource = null;
    }
    if (node.stretchNode) {
      try {
        void node.stretchNode.stop();
        node.stretchNode.disconnect();
      } catch {
        // ignore
      }
      node.stretchNode = null;
    }
    try {
      node.gainNode.disconnect();
      node.pannerNode.disconnect();
      node.reverbSendGain.disconnect();
    } catch {
      // ignore
    }
  }

  private scheduleMetronomeClick(ctx: AudioContext, whenAudioTime: number, isDownbeat: boolean, volume: number): void {
    if (!this.masterGain || volume <= 0.001) return;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDownbeat ? 1320 : 880, whenAudioTime);
    osc.frequency.exponentialRampToValueAtTime(isDownbeat ? 820 : 540, whenAudioTime + 0.025);

    const peak = Math.min(0.75, volume * (isDownbeat ? 0.45 : 0.3));
    env.gain.setValueAtTime(0.0001, whenAudioTime);
    env.gain.linearRampToValueAtTime(peak, whenAudioTime + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, whenAudioTime + 0.045);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(whenAudioTime);
    osc.stop(whenAudioTime + 0.055);
  }

  private computeCountInDurationAndSchedule(
    ctx: AudioContext,
    songOffsetSec: number,
    baseStartAudioTime: number
  ): number {
    if (this._countInVolume <= 0.01) return 0;
    const beats = this.timeline?.metronomeBeats ?? [];
    // Find the beat/bar nearest songOffsetSec to determine BPM and time signature
    let numerator = 4;
    let beatDurSec = 0.5;
    if (beats.length > 0) {
      let idx = 0;
      for (let i = 0; i < beats.length; i++) {
        if (beats[i].timeSec <= songOffsetSec + 0.02) idx = i;
        else break;
      }
      const ref = beats[idx];
      numerator = Math.max(2, Math.min(12, ref.numerator || 4));
      if (idx + 1 < beats.length) {
        const diff = beats[idx + 1].timeSec - ref.timeSec;
        if (diff > 0.1 && diff < 2.5) beatDurSec = diff;
      } else if (this.timeline?.tempoSegments.length) {
        const bpm = this.timeline.tempoSegments[0].bpm || 120;
        beatDurSec = 60 / bpm;
      }
    }

    const scaledBeatDur = beatDurSec / this._playbackRate;
    for (let i = 0; i < numerator; i++) {
      this.scheduleMetronomeClick(
        ctx,
        baseStartAudioTime + i * scaledBeatDur,
        i === 0,
        this._countInVolume
      );
    }
    return numerator * scaledBeatDur;
  }

  private findNextMetronomeIndex(songSec: number): number {
    const beats = this.timeline?.metronomeBeats;
    if (!beats || beats.length === 0) return 0;
    let lo = 0;
    let hi = beats.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (beats[mid].timeSec < songSec - 0.005) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  private async restartPlaybackFrom(offsetSec: number, allowCountIn: boolean): Promise<void> {
    const token = ++this.startToken;
    this.isStartingAudio = true;
    this.positionSec = offsetSec;
    this.anchorPositionSec = offsetSec;
    this.stopAllAudioSources();
    this.stopRaf();

    const ctx = this.getAudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (this.reverbLoadPromise) {
      await this.reverbLoadPromise.catch(() => undefined);
    }
    if (token !== this.startToken || !this.isPlaying) {
      if (token === this.startToken) {
        this.isStartingAudio = false;
      }
      return;
    }

    const useStretch = this.needsStretchMode();
    const allSources = Array.from(this.sources.values());

    if (useStretch) {
      await this.startStretchedPlayback(ctx, allSources, offsetSec, allowCountIn, token);
    } else {
      this.startDirectPlayback(ctx, allSources, offsetSec, allowCountIn);
    }
  }

  private createTrackBus(ctx: AudioContext, src: HybridTrackSource): Omit<ActiveTrackNodes, 'bufferSource' | 'stretchNode'> {
    const { gain, pan } = this.computeEffectiveTrackMix(src.trackIndex);
    const gainNode = ctx.createGain();
    gainNode.gain.value = gain;

    const pannerNode = ctx.createStereoPanner();
    pannerNode.pan.value = pan;

    const reverbSendGain = ctx.createGain();
    // Add subtle room glue primarily to mono-rendered instruments, unless the preset is dry
    const sendAmount = src.isDry
      ? 0
      : src.isPercussion
        ? 0.08
        : src.buffer.numberOfChannels === 1
          ? 0.16
          : 0.06;
    reverbSendGain.gain.value = sendAmount;

    gainNode.connect(pannerNode);
    if (this.masterGain) {
      pannerNode.connect(this.masterGain);
    }
    if (this.reverbConvolver && sendAmount > 0) {
      pannerNode.connect(reverbSendGain);
      reverbSendGain.connect(this.reverbConvolver);
    }

    return {
      trackIndex: src.trackIndex,
      isPercussion: src.isPercussion,
      gainNode,
      pannerNode,
      reverbSendGain
    };
  }

  private startDirectPlayback(
    ctx: AudioContext,
    sources: HybridTrackSource[],
    offsetSec: number,
    allowCountIn: boolean
  ): void {
    const baseStart = ctx.currentTime + 0.035;
    const countInSec = allowCountIn ? this.computeCountInDurationAndSchedule(ctx, offsetSec, baseStart) : 0;
    const stemStartAudioTime = baseStart + countInSec;

    this.isStartingAudio = false;
    this.inCountIn = countInSec > 0;
    this.countInEndAudioTime = stemStartAudioTime;
    this.anchorAudioTime = stemStartAudioTime;
    this.anchorPositionSec = offsetSec;
    this.positionSec = offsetSec;
    this.nextMetronomeIndex = this.findNextMetronomeIndex(offsetSec);

    const loopActive = this.loopEnabled && this.loopEndMs > this.loopStartMs;
    const loopStartSec = this.loopStartMs / 1000;
    const loopEndSec = this.loopEndMs / 1000;

    for (const src of sources) {
      const bus = this.createTrackBus(ctx, src);
      const bufSource = ctx.createBufferSource();
      bufSource.buffer = src.buffer;
      bufSource.connect(bus.gainNode);

      if (loopActive) {
        bufSource.loop = true;
        bufSource.loopStart = Math.min(src.buffer.duration, loopStartSec);
        bufSource.loopEnd = Math.min(src.buffer.duration, loopEndSec);
      }

      const safeOffset = Math.min(Math.max(0, offsetSec), Math.max(0, src.buffer.duration - 0.005));
      if (safeOffset < src.buffer.duration) {
        bufSource.start(stemStartAudioTime, safeOffset);
      }

      this.activeNodes.set(src.trackIndex, {
        ...bus,
        bufferSource: bufSource,
        stretchNode: null
      });
    }

    this.startRaf();
  }

  private async startStretchedPlayback(
    ctx: AudioContext,
    sources: HybridTrackSource[],
    offsetSec: number,
    allowCountIn: boolean,
    token: number
  ): Promise<void> {
    const { default: SignalsmithStretch } = await import('signalsmith-stretch');
    if (token !== this.startToken || !this.isPlaying) return;
    // Instantiate one lightweight SignalsmithStretch node per source
    const useCheaperPreset = sources.length > 5;
    const prepared: Array<{ src: HybridTrackSource; node: SignalsmithStretchNode }> = [];

    for (const src of sources) {
      const channels = src.buffer.numberOfChannels;
      const node = await SignalsmithStretch(ctx, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [channels]
      });
      if (token !== this.startToken || !this.isPlaying) {
        try {
          node.disconnect();
        } catch {
          // ignore
        }
        return;
      }
      if (useCheaperPreset) {
        await node.configure({ preset: 'cheaper', splitComputation: true });
      }
      const planar: Float32Array[] = [];
      for (let ch = 0; ch < channels; ch++) {
        planar.push(src.buffer.getChannelData(ch).slice());
      }
      await node.addBuffers(planar);
      if (token !== this.startToken || !this.isPlaying) {
        try {
          node.disconnect();
        } catch {
          // ignore
        }
        return;
      }
      prepared.push({ src, node });
    }

    const baseStart = ctx.currentTime + 0.08;
    const countInSec = allowCountIn ? this.computeCountInDurationAndSchedule(ctx, offsetSec, baseStart) : 0;
    const stemStartAudioTime = baseStart + countInSec;

    this.isStartingAudio = false;
    this.inCountIn = countInSec > 0;
    this.countInEndAudioTime = stemStartAudioTime;
    this.anchorAudioTime = stemStartAudioTime;
    this.anchorPositionSec = offsetSec;
    this.positionSec = offsetSec;
    this.nextMetronomeIndex = this.findNextMetronomeIndex(offsetSec);

    const loopActive = this.loopEnabled && this.loopEndMs > this.loopStartMs;
    const loopStartSec = this.loopStartMs / 1000;
    const loopEndSec = this.loopEndMs / 1000;

    await Promise.all(
      prepared.map(async ({ src, node }) => {
        const bus = this.createTrackBus(ctx, src);
        node.connect(bus.gainNode);

        await node.schedule({
          output: stemStartAudioTime,
          active: true,
          input: Math.max(0, offsetSec),
          rate: this._playbackRate,
          // Never pitch-shift drum / percussion stems!
          semitones: src.isPercussion ? 0 : this._globalTranspose,
          loopStart: loopActive ? loopStartSec : 0,
          loopEnd: loopActive ? loopEndSec : 0
        });

        this.activeNodes.set(src.trackIndex, {
          ...bus,
          bufferSource: null,
          stretchNode: node
        });
      })
    );

    if (token !== this.startToken || !this.isPlaying) {
      this.stopAllAudioSources();
      return;
    }

    this.startRaf();
  }

  private pumpMetronome(ctx: AudioContext, currentSongSec: number): void {
    if (this._metronomeVolume <= 0.01) return;
    const beats: MetronomeBeatPoint[] | undefined = this.timeline?.metronomeBeats;
    if (!beats || beats.length === 0) return;

    const lookaheadSongSec = 0.14 * this._playbackRate;
    const limitSongSec = currentSongSec + lookaheadSongSec;

    while (this.nextMetronomeIndex < beats.length) {
      const beat = beats[this.nextMetronomeIndex];
      if (beat.timeSec > limitSongSec) break;
      if (beat.timeSec >= currentSongSec - 0.02) {
        const deltaSongSec = Math.max(0, beat.timeSec - currentSongSec);
        const whenAudioTime = ctx.currentTime + deltaSongSec / this._playbackRate;
        this.scheduleMetronomeClick(ctx, whenAudioTime, beat.isBarDownbeat, this._metronomeVolume);
      }
      this.nextMetronomeIndex += 1;
    }
  }

  private startRaf(): void {
    this.stopRaf();
    let prevPosSec = this.positionSec;

    const tick = () => {
      if (!this.isPlaying || !this.audioContext) return;
      const ctx = this.audioContext;

      if (this.inCountIn) {
        if (ctx.currentTime >= this.countInEndAudioTime) {
          this.inCountIn = false;
        } else {
          this.callbacks.onTimeUpdate(this.anchorPositionSec * 1000);
          this.rafId = window.requestAnimationFrame(tick);
          return;
        }
      }

      const elapsedWall = Math.max(0, ctx.currentTime - this.anchorAudioTime);
      let currentPosSec = this.anchorPositionSec + elapsedWall * this._playbackRate;

      if (this.loopEnabled && this.loopEndMs > this.loopStartMs) {
        const loopStartSec = this.loopStartMs / 1000;
        const loopEndSec = this.loopEndMs / 1000;
        const loopLen = Math.max(0.05, loopEndSec - loopStartSec);
        if (currentPosSec >= loopEndSec) {
          const wraps = Math.floor((currentPosSec - loopStartSec) / loopLen);
          currentPosSec = loopStartSec + ((currentPosSec - loopStartSec) % loopLen);
          this.anchorPositionSec = currentPosSec;
          this.anchorAudioTime = ctx.currentTime;
          this.nextMetronomeIndex = this.findNextMetronomeIndex(currentPosSec);
          if (wraps > 0) {
            this.callbacks.onLoopWrapped?.();
          }
        }
      } else if (this._durationMs > 0 && currentPosSec * 1000 >= this._durationMs) {
        this.positionSec = this._durationMs / 1000;
        this.callbacks.onTimeUpdate(this._durationMs);
        this.pause();
        this.callbacks.onPlaybackEnded();
        return;
      }

      this.positionSec = currentPosSec;
      if (currentPosSec < prevPosSec - 0.1) {
        this.nextMetronomeIndex = this.findNextMetronomeIndex(currentPosSec);
      }
      prevPosSec = currentPosSec;

      this.pumpMetronome(ctx, currentPosSec);
      this.callbacks.onTimeUpdate(currentPosSec * 1000);
      this.rafId = window.requestAnimationFrame(tick);
    };

    this.rafId = window.requestAnimationFrame(tick);
  }

  private stopRaf(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

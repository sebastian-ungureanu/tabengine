import * as alphaTab from '@coderline/alphatab';
import { normalizeAndSoftLimitPcm } from '../storage/opusCodec';
import type {
  BackendCapabilities,
  IRenderBackend,
  RenderedTrackPcm,
  RenderProgress,
  TonePresetDescriptor,
  TrackRenderRequest
} from '../types';
import { getTonePresetsForCategory } from './TonePresets';

/**
 * Uses alphaTab's built-in SoundFont audio exporter isolated to a single track.
 * Serves two vital purposes:
 *  1. Ultra-fast (~0.2-0.5s) synchronized fallback stems for unrendered tracks during Hybrid Studio Playback.
 *  2. Tier-3 fallback for exotic GM programs (0-127) outside the curated Studio kit.
 */
export const exportIsolatedAlphaTabTrackPcm = async (
  api: alphaTab.AlphaTabApi,
  trackIndex: number,
  sampleRate = 48000,
  onProgress?: (progress: RenderProgress) => void,
  signal?: AbortSignal
): Promise<{ channelData: Float32Array[]; sampleRate: number; durationSec: number }> => {
  const score = api.score;
  if (!score) {
    throw new Error('No score loaded in alphaTab.');
  }

  const options = new alphaTab.synth.AudioExportOptions();
  options.sampleRate = sampleRate;
  options.masterVolume = 1.0;
  options.metronomeVolume = 0;
  options.useSyncPoints = false;
  options.trackVolume = new Map<number, number>();
  for (const track of score.tracks) {
    options.trackVolume.set(track.index, track.index === trackIndex ? 1.0 : 0.0);
  }

  const exporter = await api.exportAudio(options);
  const leftChunks: Float32Array[] = [];
  const rightChunks: Float32Array[] = [];
  let totalFrames = 0;

  try {
    let chunkIndex = 0;
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Track export cancelled.', 'AbortError');
      }
      const chunk = await exporter.render(1000);
      if (!chunk || !chunk.samples || chunk.samples.length === 0) {
        break;
      }

      const interleaved = chunk.samples;
      const frames = Math.floor(interleaved.length / 2);
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        left[i] = interleaved[i * 2];
        right[i] = interleaved[i * 2 + 1];
      }
      leftChunks.push(left);
      rightChunks.push(right);
      totalFrames += frames;
      chunkIndex += 1;

      if (onProgress) {
        const estimatedTotal = Math.max(1, chunk.endTime || 1);
        const pct = Math.min(0.95, (chunk.currentTime || chunkIndex * 1000) / estimatedTotal);
        onProgress({ progress: pct, stage: 'Synthesizing GM audio…' });
      }
    }
  } finally {
    exporter.destroy();
  }

  const leftOut = new Float32Array(totalFrames);
  const rightOut = new Float32Array(totalFrames);
  let cursor = 0;
  for (let i = 0; i < leftChunks.length; i++) {
    leftOut.set(leftChunks[i], cursor);
    rightOut.set(rightChunks[i], cursor);
    cursor += leftChunks[i].length;
  }

  return {
    channelData: [leftOut, rightOut],
    sampleRate,
    durationSec: totalFrames / sampleRate
  };
};

export class AlphaTabFallbackBackend implements IRenderBackend {
  readonly id = 'alphatab-fallback' as const;
  readonly name = 'Mastered GM Fallback';
  readonly kind = 'web' as const;

  async isAvailable(): Promise<boolean> {
    return true;
  }

  getCapabilities(): BackendCapabilities {
    return {
      supportsCustomVstPlugins: false,
      supportsNamAmpModels: false,
      supportsCancellation: true,
      supportsProgress: true,
      supportedCategories: [
        'Acoustic guitar',
        'Electric guitar',
        'Bass',
        'Piano',
        'Strings',
        'Percussion',
        'Woodwind',
        'Vocals',
        'Others'
      ]
    };
  }

  async listTonePresets(track: alphaTab.model.Track): Promise<TonePresetDescriptor[]> {
    return getTonePresetsForCategory(track.isPercussion ? 'Percussion' : 'Others').filter(
      p => p.backendId === 'alphatab-fallback'
    );
  }

  async renderTrack(
    request: TrackRenderRequest,
    onProgress: (progress: RenderProgress) => void,
    signal: AbortSignal
  ): Promise<RenderedTrackPcm> {
    if (!request.alphaTabApi) {
      throw new Error('alphaTab API instance is required for GM fallback rendering.');
    }

    onProgress({ progress: 0.05, stage: 'Starting GM render…' });
    const raw = await exportIsolatedAlphaTabTrackPcm(
      request.alphaTabApi,
      request.plan.trackIndex,
      request.sampleRate,
      onProgress,
      signal
    );

    const peakLinear = normalizeAndSoftLimitPcm(raw.channelData, 0.88);
    onProgress({ progress: 1, stage: 'Done' });

    return {
      sampleRate: raw.sampleRate,
      channels: 2,
      channelData: raw.channelData,
      durationSec: raw.durationSec,
      peakLinear,
      backendId: this.id,
      tonePresetId: request.tonePresetId || 'gm-studio-mastered'
    };
  }
}

import {
  deleteAllPersistedSongStems,
  deletePersistedTrackStem,
  loadPersistedSongStems,
  savePersistedTrackStem
} from '../../utils/sessionStorage';
import type { RenderedTrackPcm, StoredTrackStem, TrackPerformancePlan } from '../types';
import {
  computeWaveformPeaks,
  decodeStemBytesToAudioBuffer,
  encodePcmToOpus,
  encodePcmToWav,
  normalizeAndSoftLimitPcm
} from './opusCodec';

const toOwnedArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
};

/**
 * Manages compressed rendered audio stems for songs in memory and IndexedDB.
 * Keeps memory lightweight by storing compact Ogg Opus bytes and decoding AudioBuffers lazily.
 */
export class StemStore {
  /** songId -> (trackIndex -> StoredTrackStem) */
  private readonly stemsBySong = new Map<string, Map<number, StoredTrackStem>>();

  getSongStems(songId: string): Map<number, StoredTrackStem> {
    let map = this.stemsBySong.get(songId);
    if (!map) {
      map = new Map();
      this.stemsBySong.set(songId, map);
    }
    return map;
  }

  getStem(songId: string, trackIndex: number): StoredTrackStem | undefined {
    return this.stemsBySong.get(songId)?.get(trackIndex);
  }

  listStems(songId: string): StoredTrackStem[] {
    return Array.from(this.stemsBySong.get(songId)?.values() ?? []).sort(
      (a, b) => a.meta.trackIndex - b.meta.trackIndex
    );
  }

  async hydrateFromIndexedDb(songId: string): Promise<StoredTrackStem[]> {
    const existing = this.stemsBySong.get(songId);
    if (existing && existing.size > 0) {
      return this.listStems(songId);
    }
    const records = await loadPersistedSongStems(songId);
    const map = this.getSongStems(songId);
    for (const rec of records) {
      map.set(rec.trackIndex, {
        meta: rec.meta,
        audioBytes: new Uint8Array(rec.audioBuffer)
      });
    }
    return this.listStems(songId);
  }

  async putStemsFromBundle(songId: string, stems: StoredTrackStem[]): Promise<void> {
    const map = this.getSongStems(songId);
    map.clear();
    await deleteAllPersistedSongStems(songId);
    const now = Date.now();
    await Promise.all(
      stems.map(async stem => {
        map.set(stem.meta.trackIndex, stem);
        await savePersistedTrackStem({
          key: `${songId}:${stem.meta.trackIndex}`,
          songId,
          trackIndex: stem.meta.trackIndex,
          meta: stem.meta,
          audioBuffer: toOwnedArrayBuffer(stem.audioBytes),
          updatedAt: now
        });
      })
    );
  }

  async saveRenderedPcm(
    songId: string,
    plan: TrackPerformancePlan,
    pcm: RenderedTrackPcm,
    options?: {
      transferInput?: boolean;
      renderedAt?: number;
      shouldCommit?: () => boolean;
    }
  ): Promise<StoredTrackStem | null> {
    const waveformPeaks = computeWaveformPeaks(pcm.channelData, 128);
    const encoded = await encodePcmToOpus(pcm.channelData, pcm.sampleRate, {
      bitrateKbps: pcm.channels === 1 ? 80 : 112,
      transferInput: options?.transferInput,
      meta: {
        title: plan.trackName,
        encoder: 'Tab Engine Studio'
      }
    });

    if (options?.shouldCommit && !options.shouldCommit()) {
      return null;
    }

    const now = options?.renderedAt ?? Date.now();
    const stem: StoredTrackStem = {
      meta: {
        trackIndex: plan.trackIndex,
        trackName: plan.trackName,
        trackContentHash: plan.trackContentHash,
        backendId: pcm.backendId,
        tonePresetId: pcm.tonePresetId,
        codec: encoded.codec,
        sampleRate: encoded.sampleRate,
        channels: encoded.channels,
        durationSec: pcm.durationSec,
        byteLength: encoded.bytes.byteLength,
        renderedAt: now,
        waveformPeaks
      },
      audioBytes: encoded.bytes
    };

    const map = this.getSongStems(songId);
    map.set(plan.trackIndex, stem);

    await savePersistedTrackStem({
      key: `${songId}:${plan.trackIndex}`,
      songId,
      trackIndex: plan.trackIndex,
      meta: stem.meta,
      audioBuffer: toOwnedArrayBuffer(stem.audioBytes),
      updatedAt: now
    });

    return stem;
  }

  async removeStem(songId: string, trackIndex: number): Promise<void> {
    this.stemsBySong.get(songId)?.delete(trackIndex);
    await deletePersistedTrackStem(songId, trackIndex);
  }

  async clearSong(songId: string): Promise<void> {
    this.stemsBySong.delete(songId);
    await deleteAllPersistedSongStems(songId);
  }

  /**
   * Re-indexes stored stems in memory and IndexedDB when a track is deleted from a score.
   */
  async handleTrackDeleted(songId: string, deletedTrackIndex: number): Promise<void> {
    const oldMap = this.stemsBySong.get(songId);
    if (!oldMap || oldMap.size === 0) return;

    const migrated: StoredTrackStem[] = [];
    for (const [idx, stem] of oldMap.entries()) {
      if (idx === deletedTrackIndex) continue;
      const nextIdx = idx > deletedTrackIndex ? idx - 1 : idx;
      migrated.push({
        meta: { ...stem.meta, trackIndex: nextIdx },
        audioBytes: stem.audioBytes
      });
    }
    await this.putStemsFromBundle(songId, migrated);
  }

  /**
   * Bounces a stereo mixdown of the provided track audio buffers (respecting Vol/Pan/Mute/Solo)
   * into Ogg Opus or 16-bit WAV for direct download.
   */
  async renderMixdown(
    tracks: Array<{
      buffer: AudioBuffer;
      volume01: number;
      panMinus1To1: number;
      muted: boolean;
    }>,
    format: 'ogg' | 'wav' = 'ogg',
    title = 'Tab Engine Mix'
  ): Promise<{ bytes: Uint8Array; mimeType: string; extension: string }> {
    const audible = tracks.filter(t => !t.muted && t.volume01 > 0.001);
    if (audible.length === 0) {
      throw new Error('No audible tracks available to mix down.');
    }

    const sampleRate = audible[0].buffer.sampleRate || 48000;
    let maxFrames = 0;
    for (const t of audible) {
      maxFrames = Math.max(maxFrames, t.buffer.length);
    }

    const left = new Float32Array(maxFrames);
    const right = new Float32Array(maxFrames);

    for (const track of audible) {
      const buf = track.buffer;
      const ch0 = buf.getChannelData(0);
      const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : ch0;
      const pan = Math.max(-1, Math.min(1, track.panMinus1To1));
      // Constant-power stereo panning law
      const angle = (pan + 1) * (Math.PI / 4);
      const gainL = track.volume01 * Math.cos(angle);
      const gainR = track.volume01 * Math.sin(angle);
      const len = buf.length;
      for (let i = 0; i < len; i++) {
        left[i] += ch0[i] * gainL;
        right[i] += ch1[i] * gainR;
      }
    }

    normalizeAndSoftLimitPcm([left, right], 0.92);

    if (format === 'wav') {
      return {
        bytes: encodePcmToWav([left, right], sampleRate),
        mimeType: 'audio/wav',
        extension: '.wav'
      };
    }

    const encoded = await encodePcmToOpus([left, right], sampleRate, {
      bitrateKbps: 160,
      meta: { title, encoder: 'Tab Engine Studio' }
    });
    return {
      bytes: encoded.bytes,
      mimeType: encoded.codec === 'audio/wav' ? 'audio/wav' : 'audio/ogg',
      extension: encoded.codec === 'audio/wav' ? '.wav' : '.ogg'
    };
  }

  async decodeStem(audioContext: BaseAudioContext, stem: StoredTrackStem): Promise<AudioBuffer> {
    return decodeStemBytesToAudioBuffer(audioContext, stem.audioBytes);
  }
}

export const defaultStemStore = new StemStore();

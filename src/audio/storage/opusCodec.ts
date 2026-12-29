import type { TrackStemCodec } from '../types';

export interface EncodedStemResult {
  bytes: Uint8Array;
  codec: TrackStemCodec;
  sampleRate: number;
  channels: 1 | 2;
}

interface PendingOpusJob {
  resolve: (result: EncodedStemResult) => void;
  reject: (err: Error) => void;
}

const DEFAULT_OPUS_COMPLEXITY = 3; // ~2x faster than complexity 8 with identical file size at 80-112 kbps

let opusWorker: Worker | null = null;
let opusWorkerFailed = false;
let nextWorkerJobId = 1;
const pendingWorkerJobs = new Map<number, PendingOpusJob>();

const getOpusWorker = (): Worker | null => {
  if (opusWorkerFailed || typeof Worker === 'undefined') return null;
  if (!opusWorker) {
    try {
      const worker = new Worker(new URL('./opusEncoder.worker.ts', import.meta.url), {
        type: 'module'
      });
      worker.onmessage = (event: MessageEvent<{
        id: number;
        ok: boolean;
        bytes?: ArrayBuffer;
        channels?: 1 | 2;
        error?: string;
      }>) => {
        const msg = event.data;
        const job = pendingWorkerJobs.get(msg.id);
        if (!job) return;
        pendingWorkerJobs.delete(msg.id);
        if (msg.ok && msg.bytes) {
          job.resolve({
            bytes: new Uint8Array(msg.bytes),
            codec: 'audio/ogg;codecs=opus',
            sampleRate: 48000,
            channels: msg.channels ?? 1
          });
        } else {
          job.reject(new Error(msg.error || 'Opus worker encode failed'));
        }
      };
      worker.onerror = () => {
        opusWorkerFailed = true;
        for (const job of pendingWorkerJobs.values()) {
          job.reject(new Error('Opus worker crashed'));
        }
        pendingWorkerJobs.clear();
        opusWorker = null;
      };
      opusWorker = worker;
    } catch {
      opusWorkerFailed = true;
      return null;
    }
  }
  return opusWorker;
};

/**
 * Computes a compact normalized peak envelope for UI waveform previews.
 */
export const computeWaveformPeaks = (
  channelData: Float32Array[],
  bucketCount = 128
): number[] => {
  const first = channelData[0];
  if (!first || first.length === 0) return [];
  const totalSamples = first.length;
  const count = Math.max(8, Math.min(bucketCount, totalSamples));
  const step = totalSamples / count;
  const peaks = new Array<number>(count);

  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(totalSamples, Math.max(start + 1, Math.floor((i + 1) * step)));
    let maxAbs = 0;
    for (let ch = 0; ch < channelData.length; ch++) {
      const buf = channelData[ch];
      for (let s = start; s < end; s++) {
        const v = Math.abs(buf[s]);
        if (v > maxAbs) maxAbs = v;
      }
    }
    peaks[i] = Math.round(Math.min(1, maxAbs) * 1000) / 1000;
  }

  return peaks;
};

/**
 * Soft-limits and normalizes planar PCM to avoid clipping while keeping natural headroom.
 */
export const normalizeAndSoftLimitPcm = (
  channelData: Float32Array[],
  targetPeakLinear = 0.89
): number => {
  let maxAbs = 0;
  for (let ch = 0; ch < channelData.length; ch++) {
    const buf = channelData[ch];
    for (let i = 0; i < buf.length; i++) {
      const v = Math.abs(buf[i]);
      if (v > maxAbs) maxAbs = v;
    }
  }
  if (maxAbs < 1e-6) return 0;

  // Only scale down if clipping or boost gently if very quiet (max +12 dB boost)
  const scale = maxAbs > targetPeakLinear
    ? targetPeakLinear / maxAbs
    : Math.min(4.0, targetPeakLinear / maxAbs);

  let outPeak = 0;
  for (let ch = 0; ch < channelData.length; ch++) {
    const buf = channelData[ch];
    for (let i = 0; i < buf.length; i++) {
      let sample = buf[i] * scale;
      if (sample > 0.98) {
        sample = 0.98 + 0.02 * Math.tanh((sample - 0.98) / 0.02);
      } else if (sample < -0.98) {
        sample = -0.98 - 0.02 * Math.tanh((-sample - 0.98) / 0.02);
      }
      buf[i] = sample;
      const a = Math.abs(sample);
      if (a > outPeak) outPeak = a;
    }
  }
  return outPeak;
};

/**
 * Encodes planar Float32 PCM into a standard 16-bit PCM WAV file.
 */
export const encodePcmToWav = (
  channelData: Float32Array[],
  sampleRate: number
): Uint8Array => {
  const numChannels = Math.max(1, Math.min(2, channelData.length));
  const numSamples = channelData[0]?.length ?? 0;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channelData[ch][i] ?? 0));
      view.setInt16(offset, sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff), true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
};

const encodePcmToOpusMainThread = async (
  channelData: Float32Array[],
  sampleRate: number,
  channels: 1 | 2,
  bitrate: number,
  complexity: number,
  meta?: Record<string, string | number>
): Promise<EncodedStemResult> => {
  const { default: encodeOpus } = await import('@audio/encode-opus');
  const encoder = await encodeOpus({
    sampleRate,
    channels,
    bitrate,
    application: 'audio',
    complexity,
    meta
  });

  try {
    const chunks: Uint8Array[] = [];
    let totalLength = 0;
    const totalSamples = channelData[0]?.length ?? 0;
    const sliceSamples = Math.max(4096, Math.round(sampleRate * 4));

    for (let offset = 0; offset < totalSamples; offset += sliceSamples) {
      const end = Math.min(totalSamples, offset + sliceSamples);
      const slice =
        channels === 2
          ? [channelData[0].subarray(offset, end), channelData[1].subarray(offset, end)]
          : [channelData[0].subarray(offset, end)];
      const encoded = encoder.encode(slice);
      if (encoded.byteLength > 0) {
        chunks.push(encoded);
        totalLength += encoded.byteLength;
      }
    }

    const tail = encoder.flush();
    if (tail.byteLength > 0) {
      chunks.push(tail);
      totalLength += tail.byteLength;
    }

    const out = new Uint8Array(totalLength);
    let cursor = 0;
    for (const chunk of chunks) {
      out.set(chunk, cursor);
      cursor += chunk.byteLength;
    }

    return {
      bytes: out,
      codec: 'audio/ogg;codecs=opus',
      sampleRate: 48000,
      channels
    };
  } finally {
    encoder.free();
  }
};

/**
 * Encodes planar Float32 PCM into compact 48 kHz Ogg Opus inside a background Web Worker
 * (zero UI thread blocking, ~2x faster at complexity 3 with identical bitrate/size).
 * Falls back transparently to main-thread Opus or 16-bit WAV if workers are unavailable.
 */
export const encodePcmToOpus = async (
  channelData: Float32Array[],
  sampleRate: number,
  options?: {
    bitrateKbps?: number;
    complexity?: number;
    meta?: Record<string, string | number>;
    /** If true, transfers channelData's backing ArrayBuffers directly to the worker (caller must not reuse them). */
    transferInput?: boolean;
  }
): Promise<EncodedStemResult> => {
  const channels = (channelData.length >= 2 ? 2 : 1) as 1 | 2;
  const bitrate = options?.bitrateKbps ?? (channels === 1 ? 80 : 112);
  const complexity = options?.complexity ?? DEFAULT_OPUS_COMPLEXITY;

  const worker = getOpusWorker();
  if (worker) {
    try {
      const buffers: ArrayBuffer[] = [];
      for (let ch = 0; ch < channels; ch++) {
        const arr = channelData[ch];
        if (
          options?.transferInput &&
          arr.byteOffset === 0 &&
          arr.byteLength === arr.buffer.byteLength &&
          arr.buffer instanceof ArrayBuffer
        ) {
          buffers.push(arr.buffer);
        } else {
          const copy = new Float32Array(arr.length);
          copy.set(arr);
          buffers.push(copy.buffer);
        }
      }

      const id = nextWorkerJobId++;
      return await new Promise<EncodedStemResult>((resolve, reject) => {
        pendingWorkerJobs.set(id, { resolve, reject });
        worker.postMessage(
          {
            id,
            channels: buffers,
            sampleRate,
            bitrateKbps: bitrate,
            complexity,
            meta: options?.meta
          },
          buffers
        );
      });
    } catch {
      // Fall through to main-thread fallback if worker failed (only possible if input wasn't detached)
    }
  }

  try {
    return await encodePcmToOpusMainThread(
      channelData,
      sampleRate,
      channels,
      bitrate,
      complexity,
      options?.meta
    );
  } catch (error) {
    console.warn('[TabEngine Audio] Opus encode failed; falling back to WAV:', error);
    return {
      bytes: encodePcmToWav(channelData, sampleRate),
      codec: 'audio/wav',
      sampleRate,
      channels
    };
  }
};

/**
 * Decodes stored Ogg Opus or WAV stem bytes into an AudioBuffer.
 */
export const decodeStemBytesToAudioBuffer = async (
  audioContext: BaseAudioContext,
  bytes: Uint8Array
): Promise<AudioBuffer> => {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return audioContext.decodeAudioData(copy);
};

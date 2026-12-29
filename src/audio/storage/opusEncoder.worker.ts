/// <reference lib="webworker" />

interface EncodeOpusWorkerRequest {
  id: number;
  channels: ArrayBuffer[];
  sampleRate: number;
  bitrateKbps: number;
  complexity: number;
  meta?: Record<string, string | number>;
}

interface EncodeOpusWorkerResponse {
  id: number;
  ok: boolean;
  bytes?: ArrayBuffer;
  channels?: 1 | 2;
  error?: string;
}

type EncodeOpusFn = (typeof import('@audio/encode-opus'))['default'];

let encodeOpusModulePromise: Promise<EncodeOpusFn> | null = null;

const getEncodeOpus = (): Promise<EncodeOpusFn> => {
  if (!encodeOpusModulePromise) {
    encodeOpusModulePromise = import('@audio/encode-opus').then(m => m.default);
  }
  return encodeOpusModulePromise;
};

self.onmessage = async (event: MessageEvent<EncodeOpusWorkerRequest>) => {
  const req = event.data;
  try {
    const encodeOpus = await getEncodeOpus();
    const chCount = (req.channels.length >= 2 ? 2 : 1) as 1 | 2;
    const channelArrays = req.channels.slice(0, chCount).map(buf => new Float32Array(buf));

    const encoder = await encodeOpus({
      sampleRate: req.sampleRate,
      channels: chCount,
      bitrate: req.bitrateKbps,
      application: 'audio',
      complexity: req.complexity,
      meta: req.meta
    });

    try {
      const chunks: Uint8Array[] = [];
      let totalLength = 0;
      const totalSamples = channelArrays[0]?.length ?? 0;
      const sliceSamples = Math.max(4096, Math.round(req.sampleRate * 4));

      for (let offset = 0; offset < totalSamples; offset += sliceSamples) {
        const end = Math.min(totalSamples, offset + sliceSamples);
        const slice =
          chCount === 2
            ? [channelArrays[0].subarray(offset, end), channelArrays[1].subarray(offset, end)]
            : [channelArrays[0].subarray(offset, end)];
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

      const response: EncodeOpusWorkerResponse = {
        id: req.id,
        ok: true,
        bytes: out.buffer,
        channels: chCount
      };
      self.postMessage(response, [out.buffer]);
    } finally {
      encoder.free();
    }
  } catch (err) {
    const response: EncodeOpusWorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err)
    };
    self.postMessage(response);
  }
};

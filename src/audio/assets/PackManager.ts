import { assetPath } from '../../utils/assetPaths';

export interface KitSampleEntry {
  layer: string;
  midi: number;
  velLayer: number;
  rr: number;
  path: string;
  channels: 1 | 2;
  durationSec: number;
  bytes: number;
}

export interface KitPackManifest {
  id: string;
  sampleCount: number;
  totalBytes: number;
  samples: KitSampleEntry[];
}

export interface AudioKitManifest {
  version: number;
  generatedAt: string;
  sampleRate: number;
  codec: string;
  packs: Record<string, KitPackManifest>;
}

export interface LoadedSample {
  entry: KitSampleEntry;
  buffer: AudioBuffer;
}

export interface LoadedPack {
  id: string;
  samples: LoadedSample[];
  byLayer: Map<string, LoadedSample[]>;
}

export interface LoadPackSubsetOptions {
  /** Only load entries belonging to these layers (omitting loads all layers in the pack). */
  layers?: readonly string[];
  /**
   * Optional per-layer target MIDI pitches needed for the active track.
   * For each target MIDI, all velocity layers & round-robins at the nearest sampled MIDI pitch
   * are included—producing 100% identical audio while avoiding unnecessary network fetches & decodes.
   */
  targetMidisByLayer?: Record<string, Iterable<number>>;
}

const CACHE_NAME = 'tabengine-audio-kit-v2';

/**
 * Lazy-loads CC0 sample packs, NAM amp models, and Cabinet/Reverb IRs from `public/audio-kit/`.
 * Persists fetched binary assets in Browser Cache Storage for fast offline reuse,
 * supports on-demand minimal subset loading per track, and caches decoded AudioBuffers in memory.
 */
export class AudioKitPackManager {
  private manifestPromise: Promise<AudioKitManifest> | null = null;
  private readonly rawBytesCache = new Map<string, Promise<ArrayBuffer>>();
  private readonly namModelTextCache = new Map<string, Promise<string>>();
  private readonly decodedSampleCache = new Map<string, AudioBuffer>();
  private readonly decodingSamplePromises = new Map<string, Promise<AudioBuffer>>();
  private readonly decodedIrCache = new Map<string, AudioBuffer>();
  private readonly decodingIrPromises = new Map<string, Promise<AudioBuffer>>();
  private decodeContext: AudioContext | null = null;

  private getDecodeContext(): AudioContext {
    if (!this.decodeContext || this.decodeContext.state === 'closed') {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.decodeContext = new Ctx({ sampleRate: 48000 });
    }
    return this.decodeContext;
  }

  private async fetchAssetBytes(relativeKitPath: string): Promise<ArrayBuffer> {
    const existing = this.rawBytesCache.get(relativeKitPath);
    if (existing) return existing;

    const promise = (async () => {
      const url = assetPath(`audio-kit/${relativeKitPath}`);
      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(CACHE_NAME);
          const cached = await cache.match(url);
          if (cached && cached.ok) {
            return await cached.arrayBuffer();
          }
          const res = await fetch(url);
          if (!res.ok) {
            throw new Error(`Failed to fetch audio asset "${relativeKitPath}" (HTTP ${res.status})`);
          }
          void cache.put(url, res.clone());
          return await res.arrayBuffer();
        } catch {
          // Fall back to direct fetch if Cache API is blocked in private mode
        }
      }

      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to fetch audio asset "${relativeKitPath}" (HTTP ${res.status})`);
      }
      return await res.arrayBuffer();
    })();

    this.rawBytesCache.set(relativeKitPath, promise);
    promise.catch(() => this.rawBytesCache.delete(relativeKitPath));
    return promise;
  }

  async loadManifest(): Promise<AudioKitManifest> {
    if (!this.manifestPromise) {
      this.manifestPromise = (async () => {
        const bytes = await this.fetchAssetBytes('kit-manifest.json');
        const text = new TextDecoder('utf-8').decode(bytes);
        return JSON.parse(text) as AudioKitManifest;
      })();
      this.manifestPromise.catch(() => {
        this.manifestPromise = null;
      });
    }
    return this.manifestPromise;
  }

  async loadNamModelJson(fileName: string): Promise<string> {
    const existing = this.namModelTextCache.get(fileName);
    if (existing) return existing;

    const promise = (async () => {
      const bytes = await this.fetchAssetBytes(`nam/${fileName}`);
      return new TextDecoder('utf-8').decode(bytes);
    })();
    this.namModelTextCache.set(fileName, promise);
    promise.catch(() => this.namModelTextCache.delete(fileName));
    return promise;
  }

  async loadIrBuffer(fileName: string): Promise<AudioBuffer> {
    const cached = this.decodedIrCache.get(fileName);
    if (cached) return cached;

    let inflight = this.decodingIrPromises.get(fileName);
    if (!inflight) {
      inflight = (async () => {
        const bytes = await this.fetchAssetBytes(`irs/${fileName}`);
        const decoded = await this.getDecodeContext().decodeAudioData(bytes.slice(0));
        this.decodedIrCache.set(fileName, decoded);
        return decoded;
      })();
      this.decodingIrPromises.set(fileName, inflight);
      inflight.finally(() => this.decodingIrPromises.delete(fileName));
    }
    return inflight;
  }

  private decodeSampleEntry(entry: KitSampleEntry): Promise<AudioBuffer> {
    const cached = this.decodedSampleCache.get(entry.path);
    if (cached) return Promise.resolve(cached);

    let inflight = this.decodingSamplePromises.get(entry.path);
    if (!inflight) {
      inflight = (async () => {
        const bytes = await this.fetchAssetBytes(entry.path);
        const decoded = await this.getDecodeContext().decodeAudioData(bytes.slice(0));
        this.decodedSampleCache.set(entry.path, decoded);
        return decoded;
      })();
      this.decodingSamplePromises.set(entry.path, inflight);
      inflight.finally(() => this.decodingSamplePromises.delete(entry.path));
    }
    return inflight;
  }

  /**
   * Filters a pack's manifest entries down to ONLY the samples needed by a track's
   * active layers and played MIDI pitches (preserving 100% identical selectBestSample picks).
   */
  private selectManifestEntries(
    packMeta: KitPackManifest,
    options?: LoadPackSubsetOptions
  ): KitSampleEntry[] {
    if (!options || (!options.layers && !options.targetMidisByLayer)) {
      return packMeta.samples;
    }

    const allowedLayers = options.layers ? new Set(options.layers) : null;
    const byLayer = new Map<string, KitSampleEntry[]>();
    for (const entry of packMeta.samples) {
      if (allowedLayers && !allowedLayers.has(entry.layer)) continue;
      const list = byLayer.get(entry.layer);
      if (list) list.push(entry);
      else byLayer.set(entry.layer, [entry]);
    }

    const targetMap = options.targetMidisByLayer;
    if (!targetMap) {
      const all: KitSampleEntry[] = [];
      for (const list of byLayer.values()) all.push(...list);
      return all;
    }

    const selected: KitSampleEntry[] = [];
    for (const [layer, entries] of byLayer.entries()) {
      const targets = targetMap[layer];
      if (!targets) {
        // Layer explicitly requested in `layers` without pitch filtering -> keep full layer
        if (allowedLayers?.has(layer)) {
          selected.push(...entries);
        }
        continue;
      }

      const neededSampleMidis = new Set<number>();
      for (const targetMidi of targets) {
        let bestDist = Infinity;
        let nearestMidi = entries[0].midi;
        for (let i = 0; i < entries.length; i++) {
          const dist = Math.abs(entries[i].midi - targetMidi);
          if (dist < bestDist) {
            bestDist = dist;
            nearestMidi = entries[i].midi;
          }
        }
        neededSampleMidis.add(nearestMidi);
      }

      if (neededSampleMidis.size === 0) continue;
      for (const entry of entries) {
        if (neededSampleMidis.has(entry.midi)) {
          selected.push(entry);
        }
      }
    }

    // Safety fallback if subset was unexpectedly empty for non-empty pack
    return selected.length > 0 ? selected : packMeta.samples;
  }

  async loadPack(
    packId: string,
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal,
    options?: LoadPackSubsetOptions
  ): Promise<LoadedPack> {
    const manifest = await this.loadManifest();
    const packMeta = manifest.packs[packId];
    if (!packMeta) {
      throw new Error(`Unknown audio kit pack "${packId}".`);
    }

    const entries = this.selectManifestEntries(packMeta, options);
    const total = entries.length;
    if (total === 0) {
      return { id: packId, samples: [], byLayer: new Map() };
    }

    const loadedSamples: LoadedSample[] = new Array(total);
    let doneCount = 0;

    // Fast-path: check if every requested entry is already decoded in memory
    let allCached = true;
    for (let i = 0; i < total; i++) {
      const cached = this.decodedSampleCache.get(entries[i].path);
      if (cached) {
        loadedSamples[i] = { entry: entries[i], buffer: cached };
        doneCount += 1;
      } else {
        allCached = false;
      }
    }

    if (allCached) {
      onProgress?.(total, total);
    } else {
      const CONCURRENCY = 12;
      let cursor = 0;

      const worker = async () => {
        while (cursor < total) {
          if (signal?.aborted) {
            throw new DOMException('Asset download cancelled.', 'AbortError');
          }
          const idx = cursor++;
          if (loadedSamples[idx]) continue;
          const entry = entries[idx];
          const buffer = await this.decodeSampleEntry(entry);
          if (signal?.aborted) {
            throw new DOMException('Asset download cancelled.', 'AbortError');
          }
          loadedSamples[idx] = { entry, buffer };
          doneCount += 1;
          onProgress?.(doneCount, total);
        }
      };

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total - doneCount) }, () => worker()));
    }

    const byLayer = new Map<string, LoadedSample[]>();
    for (const sample of loadedSamples) {
      const list = byLayer.get(sample.entry.layer);
      if (list) list.push(sample);
      else byLayer.set(sample.entry.layer, [sample]);
    }

    return {
      id: packId,
      samples: loadedSamples,
      byLayer
    };
  }
}

/**
 * Finds the best matching multi-sample for a target MIDI pitch, velocity, and round-robin index.
 */
export const selectBestSample = (
  samples: LoadedSample[],
  targetMidi: number,
  velocity01: number,
  rrCounter: number
): { sample: LoadedSample; playbackRate: number } | null => {
  if (samples.length === 0) return null;

  let bestDist = Infinity;
  let nearestMidi = samples[0].entry.midi;
  for (let i = 0; i < samples.length; i++) {
    const dist = Math.abs(samples[i].entry.midi - targetMidi);
    if (dist < bestDist) {
      bestDist = dist;
      nearestMidi = samples[i].entry.midi;
    }
  }

  const atPitch = samples.filter(s => s.entry.midi === nearestMidi);

  let maxVelLayer = 0;
  for (const s of atPitch) {
    if (s.entry.velLayer > maxVelLayer) maxVelLayer = s.entry.velLayer;
  }
  const desiredVelLayer =
    maxVelLayer === 0
      ? 0
      : Math.min(maxVelLayer, Math.floor(Math.max(0, Math.min(0.999, velocity01)) * (maxVelLayer + 1)));

  let velMatches = atPitch.filter(s => s.entry.velLayer === desiredVelLayer);
  if (velMatches.length === 0) velMatches = atPitch;

  const chosen = velMatches[rrCounter % velMatches.length];
  const semitoneDiff = targetMidi - chosen.entry.midi;
  const playbackRate = Math.pow(2, semitoneDiff / 12);

  return { sample: chosen, playbackRate };
};

export const defaultAudioKitPackManager = new AudioKitPackManager();

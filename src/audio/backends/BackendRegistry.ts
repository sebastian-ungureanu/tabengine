import type * as alphaTab from '@coderline/alphatab';
import type { IRenderBackend, RenderBackendId, TonePresetDescriptor } from '../types';
import { AlphaTabFallbackBackend } from './AlphaTabFallbackBackend';
import { NativeVstBridgeBackend } from './NativeVstBridgeBackend';
import { WebAudioStudioBackend } from './web/WebAudioStudioBackend';

export class BackendRegistry {
  private readonly backends = new Map<RenderBackendId, IRenderBackend>();
  private availableIds = new Set<RenderBackendId>();
  private initialized = false;

  constructor() {
    this.register(new WebAudioStudioBackend());
    this.register(new AlphaTabFallbackBackend());
    this.register(new NativeVstBridgeBackend());
  }

  register(backend: IRenderBackend): void {
    this.backends.set(backend.id, backend);
  }

  get(id: RenderBackendId): IRenderBackend | undefined {
    return this.backends.get(id);
  }

  async detectAvailable(forceRefresh = false): Promise<IRenderBackend[]> {
    if (this.initialized && !forceRefresh) {
      return this.getAvailableBackends();
    }
    const entries = Array.from(this.backends.values());
    const checks = await Promise.all(
      entries.map(async backend => ({
        backend,
        ok: await backend.isAvailable().catch(() => false)
      }))
    );
    this.availableIds = new Set(checks.filter(c => c.ok).map(c => c.backend.id));
    this.initialized = true;
    return this.getAvailableBackends();
  }

  getAvailableBackends(): IRenderBackend[] {
    const order: RenderBackendId[] = ['native-vst', 'web-studio', 'alphatab-fallback'];
    const result: IRenderBackend[] = [];
    for (const id of order) {
      if (this.availableIds.has(id)) {
        const backend = this.backends.get(id);
        if (backend) result.push(backend);
      }
    }
    return result;
  }

  getPreferredBackend(): IRenderBackend {
    if (this.availableIds.has('web-studio')) {
      return this.backends.get('web-studio')!;
    }
    if (this.availableIds.has('native-vst')) {
      return this.backends.get('native-vst')!;
    }
    return this.backends.get('alphatab-fallback')!;
  }

  hasNativeVstHost(): boolean {
    return this.availableIds.has('native-vst');
  }

  async listAllTonePresetsForTrack(track: alphaTab.model.Track): Promise<TonePresetDescriptor[]> {
    await this.detectAvailable();
    const presets: TonePresetDescriptor[] = [];
    const seen = new Set<string>();

    // Native VST plugins first if running in a desktop host (Option B)
    if (this.availableIds.has('native-vst')) {
      const nativeBackend = this.backends.get('native-vst');
      if (nativeBackend) {
        for (const p of await nativeBackend.listTonePresets(track)) {
          if (!seen.has(p.id)) {
            seen.add(p.id);
            presets.push(p);
          }
        }
      }
    }

    // Built-in Web Studio presets (Option A)
    if (this.availableIds.has('web-studio')) {
      const webBackend = this.backends.get('web-studio');
      if (webBackend) {
        for (const p of await webBackend.listTonePresets(track)) {
          if (!seen.has(p.id)) {
            seen.add(p.id);
            presets.push(p);
          }
        }
      }
    }

    // Universal GM fallback preset
    const fallback = this.backends.get('alphatab-fallback');
    if (fallback) {
      for (const p of await fallback.listTonePresets(track)) {
        if (!seen.has(p.id)) {
          seen.add(p.id);
          presets.push(p);
        }
      }
    }

    return presets;
  }
}

export const defaultBackendRegistry = new BackendRegistry();

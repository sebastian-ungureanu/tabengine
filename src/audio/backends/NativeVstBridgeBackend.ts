import type * as alphaTab from '@coderline/alphatab';
import { getInstrumentCategory, type InstrumentCategory } from '../../utils/instruments';
import type {
  BackendCapabilities,
  IRenderBackend,
  RenderedTrackPcm,
  RenderProgress,
  TonePresetDescriptor,
  TrackPerformancePlan,
  TrackRenderRequest
} from '../types';

/**
 * Option B Plug-and-Play Native Bridge Contract.
 *
 * Automatically activates when Tab Engine runs inside:
 *  - Tauri desktop shell (`window.__TAURI_INTERNALS__` + `tabengine_vst_*` commands)
 *  - Electron desktop shell (`window.tabEngineNative`)
 *  - An optional user-configured local VST companion server (`ws://127.0.0.1:<port>`)
 *
 * Any desktop host implementing this lightweight protocol can expose the user's locally
 * installed VST3 / AU / CLAP instruments (Shreddage, Ample Guitar, Neural DSP, EZdrummer, etc.)
 * directly inside Tab Engine's Track Tone selector without changing any UI or playback code.
 */
export interface NativePluginInfo {
  id: string;
  name: string;
  vendor: string;
  format: 'VST3' | 'AU' | 'CLAP';
  categories: InstrumentCategory[];
  presets?: string[];
}

export interface TabEngineNativeBridgeApi {
  version: number;
  listPlugins(): Promise<NativePluginInfo[]>;
  renderTrack(
    payload: {
      plan: Omit<TrackPerformancePlan, 'midiBytes'>;
      midiBase64?: string;
      pluginId: string;
      presetName?: string;
      sampleRate: number;
    },
    onProgress?: (progress: RenderProgress) => void
  ): Promise<{
    sampleRate: number;
    channels: 1 | 2;
    /** Interleaved Float32Array PCM returned from native host */
    interleavedPcm: Float32Array;
    durationSec: number;
  }>;
  cancelRender?(trackIndex: number): Promise<void>;
}

interface WindowWithNativeHost extends Window {
  tabEngineNative?: TabEngineNativeBridgeApi;
  __TAURI_INTERNALS__?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

const NATIVE_WS_STORAGE_KEY = 'tabengine:native-vst-bridge-url';

export const getConfiguredNativeBridgeUrl = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(NATIVE_WS_STORAGE_KEY)?.trim();
    return val && /^wss?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(val) ? val : null;
  } catch {
    return null;
  }
};

export const setConfiguredNativeBridgeUrl = (url: string | null): void => {
  if (typeof window === 'undefined') return;
  try {
    if (!url) {
      window.localStorage.removeItem(NATIVE_WS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(NATIVE_WS_STORAGE_KEY, url.trim());
    }
  } catch {
    // Ignore storage errors
  }
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

export class NativeVstBridgeBackend implements IRenderBackend {
  readonly id = 'native-vst' as const;
  readonly name = 'Native VST3 / CLAP Host';
  readonly kind = 'native-bridge' as const;

  private cachedPlugins: NativePluginInfo[] | null = null;

  private getDirectBridge(): TabEngineNativeBridgeApi | null {
    if (typeof window === 'undefined') return null;
    const win = window as WindowWithNativeHost;
    return win.tabEngineNative ?? null;
  }

  private getTauriInvoke() {
    if (typeof window === 'undefined') return null;
    const win = window as WindowWithNativeHost;
    return typeof win.__TAURI_INTERNALS__?.invoke === 'function'
      ? win.__TAURI_INTERNALS__.invoke
      : null;
  }

  async isAvailable(): Promise<boolean> {
    if (this.getDirectBridge()) return true;
    const tauriInvoke = this.getTauriInvoke();
    if (tauriInvoke) {
      try {
        await tauriInvoke('tabengine_vst_ping');
        return true;
      } catch {
        return false;
      }
    }

    const wsUrl = getConfiguredNativeBridgeUrl();
    if (!wsUrl) return false;
    return this.probeWebSocket(wsUrl);
  }

  private probeWebSocket(url: string): Promise<boolean> {
    return new Promise(resolve => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(ok);
      };
      const timer = window.setTimeout(() => done(false), 600);
      try {
        const ws = new WebSocket(url);
        ws.onopen = () => {
          ws.close();
          done(true);
        };
        ws.onerror = () => done(false);
      } catch {
        done(false);
      }
    });
  }

  getCapabilities(): BackendCapabilities {
    return {
      supportsCustomVstPlugins: true,
      supportsNamAmpModels: true,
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

  async listPlugins(): Promise<NativePluginInfo[]> {
    if (this.cachedPlugins) return this.cachedPlugins;

    const direct = this.getDirectBridge();
    if (direct) {
      this.cachedPlugins = await direct.listPlugins();
      return this.cachedPlugins;
    }

    const tauriInvoke = this.getTauriInvoke();
    if (tauriInvoke) {
      this.cachedPlugins = await tauriInvoke<NativePluginInfo[]>('tabengine_vst_list_plugins');
      return this.cachedPlugins;
    }

    const wsUrl = getConfiguredNativeBridgeUrl();
    if (wsUrl) {
      const plugins = await this.wsRpc<NativePluginInfo[]>(wsUrl, { method: 'listPlugins' });
      this.cachedPlugins = plugins;
      return plugins;
    }

    return [];
  }

  async listTonePresets(track: alphaTab.model.Track): Promise<TonePresetDescriptor[]> {
    const category = getInstrumentCategory(track);
    const plugins = await this.listPlugins();
    const matching = plugins.filter(
      p => p.categories.length === 0 || p.categories.includes(category)
    );
    return matching.map(plugin => ({
      id: `native:${plugin.id}`,
      label: `${plugin.name} (${plugin.format})`,
      description: `${plugin.vendor} · Local native plugin`,
      category,
      backendId: this.id,
      nativePluginId: plugin.id,
      nativePresetName: plugin.presets?.[0]
    }));
  }

  async renderTrack(
    request: TrackRenderRequest,
    onProgress: (progress: RenderProgress) => void,
    signal: AbortSignal
  ): Promise<RenderedTrackPcm> {
    const pluginId = request.nativePluginId || request.tonePresetId.replace(/^native:/, '');
    const { midiBytes, ...serializablePlan } = request.plan;
    const midiBase64 = midiBytes ? bytesToBase64(midiBytes) : undefined;

    onProgress({ progress: 0.05, stage: `Sending to native host (${pluginId})…` });

    const direct = this.getDirectBridge();
    if (direct) {
      const onAbort = () => {
        void direct.cancelRender?.(request.plan.trackIndex);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        const res = await direct.renderTrack(
          {
            plan: serializablePlan,
            midiBase64,
            pluginId,
            sampleRate: request.sampleRate
          },
          onProgress
        );
        return this.deinterleaveResult(res, request.tonePresetId);
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    }

    const tauriInvoke = this.getTauriInvoke();
    if (tauriInvoke) {
      const startedAt = performance.now();
      const estMs = Math.max(400, (request.plan.durationSec / 25) * 1000);
      const stageLabel = `Rendering via ${pluginId}…`;
      const progressTimer = globalThis.setInterval(() => {
        if (signal.aborted) return;
        const elapsed = performance.now() - startedAt;
        const frac = (1 - Math.exp(-elapsed / estMs)) * 0.88;
        onProgress({ progress: 0.06 + frac * 0.88, stage: stageLabel });
      }, 40);
      let res: {
        sampleRate: number;
        channels: 1 | 2;
        pcmBase64: string;
        durationSec: number;
      };
      try {
        res = await tauriInvoke<{
          sampleRate: number;
          channels: 1 | 2;
          pcmBase64: string;
          durationSec: number;
        }>('tabengine_vst_render_track', {
          plan: serializablePlan,
          midiBase64,
          pluginId,
          sampleRate: request.sampleRate
        });
      } finally {
        globalThis.clearInterval(progressTimer);
      }
      const raw = Uint8Array.from(atob(res.pcmBase64), c => c.charCodeAt(0));
      const interleavedPcm = new Float32Array(raw.buffer);
      onProgress({ progress: 1, stage: 'Done' });
      return this.deinterleaveResult(
        {
          sampleRate: res.sampleRate,
          channels: res.channels,
          interleavedPcm,
          durationSec: res.durationSec
        },
        request.tonePresetId
      );
    }

    const wsUrl = getConfiguredNativeBridgeUrl();
    if (wsUrl) {
      const res = await this.wsRpc<{
        sampleRate: number;
        channels: 1 | 2;
        pcmBase64: string;
        durationSec: number;
      }>(
        wsUrl,
        {
          method: 'renderTrack',
          params: {
            plan: serializablePlan,
            midiBase64,
            pluginId,
            sampleRate: request.sampleRate
          }
        },
        onProgress,
        signal
      );
      const raw = Uint8Array.from(atob(res.pcmBase64), c => c.charCodeAt(0));
      const interleavedPcm = new Float32Array(raw.buffer);
      onProgress({ progress: 1, stage: 'Done' });
      return this.deinterleaveResult(
        {
          sampleRate: res.sampleRate,
          channels: res.channels,
          interleavedPcm,
          durationSec: res.durationSec
        },
        request.tonePresetId
      );
    }

    throw new Error('Native VST host bridge is not available in this environment.');
  }

  private deinterleaveResult(
    res: {
      sampleRate: number;
      channels: 1 | 2;
      interleavedPcm: Float32Array;
      durationSec: number;
    },
    tonePresetId: string
  ): RenderedTrackPcm {
    const frames = Math.floor(res.interleavedPcm.length / res.channels);
    const channelData: Float32Array[] = [];
    let peak = 0;

    if (res.channels === 1) {
      const mono = res.interleavedPcm.slice(0, frames);
      for (let i = 0; i < mono.length; i++) {
        const a = Math.abs(mono[i]);
        if (a > peak) peak = a;
      }
      channelData.push(mono);
    } else {
      const left = new Float32Array(frames);
      const right = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        const l = res.interleavedPcm[i * 2];
        const r = res.interleavedPcm[i * 2 + 1];
        left[i] = l;
        right[i] = r;
        const m = Math.max(Math.abs(l), Math.abs(r));
        if (m > peak) peak = m;
      }
      channelData.push(left, right);
    }

    return {
      sampleRate: res.sampleRate,
      channels: res.channels,
      channelData,
      durationSec: res.durationSec || frames / res.sampleRate,
      peakLinear: peak,
      backendId: this.id,
      tonePresetId
    };
  }

  private wsRpc<T>(
    url: string,
    request: Record<string, unknown>,
    onProgress?: (p: RenderProgress) => void,
    signal?: AbortSignal
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const onAbort = () => {
        try {
          ws.send(JSON.stringify({ method: 'cancel' }));
          ws.close();
        } catch {
          // ignore
        }
        reject(new DOMException('Native render cancelled.', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      ws.onopen = () => {
        ws.send(JSON.stringify(request));
      };
      ws.onmessage = event => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            progress?: number;
            stage?: string;
            result?: T;
            error?: string;
          };
          if (msg.type === 'progress' && onProgress) {
            onProgress({ progress: msg.progress ?? 0, stage: msg.stage ?? 'Rendering VST…' });
            return;
          }
          signal?.removeEventListener('abort', onAbort);
          ws.close();
          if (msg.error) {
            reject(new Error(msg.error));
          } else {
            resolve(msg.result as T);
          }
        } catch (err) {
          signal?.removeEventListener('abort', onAbort);
          ws.close();
          reject(err);
        }
      };
      ws.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Failed to communicate with local Native VST bridge.'));
      };
    });
  }
}

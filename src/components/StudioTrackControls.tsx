import { memo, useEffect, useMemo, useState } from 'react';
import type * as alphaTab from '@coderline/alphatab';
import { defaultBackendRegistry } from '../audio/backends/BackendRegistry';
import { getDefaultTonePresetIdForTrack, getTonePresetsForTrack } from '../audio/backends/TonePresets';
import type { TonePresetDescriptor, TrackRenderUiState } from '../audio/types';
import { getInstrumentCategory } from '../utils/instruments';
import { StudioSelect, type StudioSelectGroup, type StudioSelectOption } from './StudioSelect';

export interface StudioTrackControlsProps {
  track: alphaTab.model.Track;
  state: TrackRenderUiState | undefined;
  hasNativeVstHost: boolean;
  onSelectTonePreset: (trackIndex: number, presetId: string) => void;
  onRenderTrack: (trackIndex: number, presetId: string) => void;
  onCancelRender: (trackIndex: number) => void;
}

const formatBytesShort = (bytes: number): string => {
  if (bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const StudioTrackControls = memo(({
  track,
  state,
  hasNativeVstHost,
  onSelectTonePreset,
  onRenderTrack,
  onCancelRender
}: StudioTrackControlsProps) => {
  const category = getInstrumentCategory(track);
  const [presets, setPresets] = useState<TonePresetDescriptor[]>(() =>
    getTonePresetsForTrack(track)
  );

  useEffect(() => {
    let cancelled = false;
    void defaultBackendRegistry.listAllTonePresetsForTrack(track).then(list => {
      if (!cancelled && list.length > 0) {
        setPresets(list);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [track, category, track.playbackInfo.program, track.isPercussion, hasNativeVstHost]);

  const { selectOptions, selectGroups } = useMemo<{
    selectOptions: StudioSelectOption[];
    selectGroups: StudioSelectGroup[] | undefined;
  }>(() => {
    const flat = presets.map(p => ({
      value: p.id,
      label: p.label,
      description: p.description
    }));
    const hasGroups = presets.some(p => Boolean(p.group));
    if (!hasGroups) {
      return { selectOptions: flat, selectGroups: undefined };
    }
    const groupMap = new Map<string, StudioSelectOption[]>();
    for (const p of presets) {
      const groupName = p.group ?? (p.backendId === 'native-vst' ? 'Local VST Plugins' : 'Studio Tones');
      const opt: StudioSelectOption = {
        value: p.id,
        label: p.label,
        description: p.description
      };
      const list = groupMap.get(groupName);
      if (list) list.push(opt);
      else groupMap.set(groupName, [opt]);
    }
    const groups: StudioSelectGroup[] = Array.from(groupMap.entries()).map(([label, options]) => ({
      label,
      options
    }));
    return { selectOptions: flat, selectGroups: groups };
  }, [presets]);

  const activePresetId = state?.tonePresetId || getDefaultTonePresetIdForTrack(track);
  const status = state?.status ?? 'idle';
  const rawProgress = Math.max(0, Math.min(1, state?.progress ?? 0));
  const pct = Math.round(rawProgress * 100);
  const fillWidthPct = status === 'queued' ? '0%' : `${Math.max(4, rawProgress * 100).toFixed(1)}%`;

  return (
    <div
      className={`track-studio-row status-${status}`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="track-studio-tone">
        <StudioSelect
          size="compact"
          minMenuWidth={240}
          value={selectOptions.some(o => o.value === activePresetId) ? activePresetId : (selectOptions[0]?.value ?? activePresetId)}
          disabled={status === 'rendering' || status === 'queued'}
          ariaLabel={`${track.name} studio tone preset`}
          options={selectGroups ? undefined : selectOptions}
          groups={selectGroups}
          onChange={(nextId) => onSelectTonePreset(track.index, nextId)}
        />
      </div>

      {status === 'rendering' || status === 'queued' ? (
        <div className="track-studio-progress-group">
          <div
            className="track-studio-progress-track"
            role="progressbar"
            aria-label={`${track.name} render progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={status === 'queued' ? undefined : pct}
            title={state?.stage || 'Rendering…'}
          >
            <div
              className="track-studio-progress-fill"
              style={{ width: fillWidthPct }}
            />
            <span className="track-studio-progress-label">
              <span className="studio-spinner xs" aria-hidden="true" />
              <span>{status === 'queued' ? 'Queued' : `${pct}%`}</span>
            </span>
          </div>
          <button
            type="button"
            className="track-studio-btn cancel"
            onClick={() => onCancelRender(track.index)}
            title="Cancel render"
            aria-label={`Cancel rendering ${track.name}`}
          >
            ×
          </button>
        </div>
      ) : status === 'ready' ? (
        <div className="track-studio-ready-group">
          <span
            className="track-studio-badge ready"
            title={`Rendered (${formatBytesShort(state?.byteLength ?? 0)})`}
          >
            <i className="studio-dot" aria-hidden="true" />
            {formatBytesShort(state?.byteLength ?? 0) || 'Ready'}
          </span>
          <button
            type="button"
            className="track-studio-btn subtle"
            onClick={() => onRenderTrack(track.index, activePresetId)}
            title="Re-render this track"
          >
            Re-render
          </button>
        </div>
      ) : status === 'stale' ? (
        <button
          type="button"
          className="track-studio-btn stale"
          onClick={() => onRenderTrack(track.index, activePresetId)}
          title={state?.stage || 'Tab or tone changed — click to re-render'}
        >
          Re-render
        </button>
      ) : status === 'error' ? (
        <button
          type="button"
          className="track-studio-btn error"
          onClick={() => onRenderTrack(track.index, activePresetId)}
          title={state?.errorMessage || 'Render failed — click to retry'}
        >
          Retry
        </button>
      ) : (
        <button
          type="button"
          className="track-studio-btn"
          onClick={() => onRenderTrack(track.index, activePresetId)}
          title="Generate realistic Studio audio for this track"
        >
          Render
        </button>
      )}
    </div>
  );
});

StudioTrackControls.displayName = 'StudioTrackControls';

export default StudioTrackControls;

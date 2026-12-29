import { memo, useMemo, useRef } from 'react';
import { supportsSaveFilePicker } from '../utils/scoreExport';

export interface SaveExportPopoverProps {
  popoverId: string;
  scoreLoaded: boolean;
  songTitle: string;
  hasUnsavedChanges: boolean;
  lastSavedAt: number | null;
  lastAutosavedAt?: number | null;
  exportNotice: string | null;
  isSaving: boolean;
  renderedStemCount?: number;
  totalTrackCount?: number;
  estimatedBundleBytes?: number;
  onSaveGp: () => void;
  onSaveGpAs: () => void;
  onSaveStudioBundle?: () => void;
  onExportMixdownOgg?: () => void;
  onExportMixdownWav?: () => void;
  onExportMidi: () => void;
  onExportAlphaTex: () => void;
  onPrintPdf: () => void;
}

const formatBundleSize = (bytes: number): string => {
  if (bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `~${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `~${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatSavedTime = (timestamp: number | null): string | null => {
  if (!timestamp) return null;
  try {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return null;
  }
};

export const SaveExportPopover = memo(({
  popoverId,
  scoreLoaded,
  songTitle,
  hasUnsavedChanges,
  lastSavedAt,
  lastAutosavedAt = null,
  exportNotice,
  isSaving,
  renderedStemCount = 0,
  totalTrackCount = 0,
  estimatedBundleBytes = 0,
  onSaveGp,
  onSaveGpAs,
  onSaveStudioBundle,
  onExportMixdownOgg,
  onExportMixdownWav,
  onExportMidi,
  onExportAlphaTex,
  onPrintPdf
}: SaveExportPopoverProps) => {
  const canPickFile = useMemo(() => supportsSaveFilePicker(), []);
  const savedTimeLabel = formatSavedTime(lastSavedAt);
  const autosavedTimeLabel = formatSavedTime(lastAutosavedAt);
  const popoverRef = useRef<HTMLDivElement>(null);
  const popoverProps = { popover: 'auto' } as Record<string, string>;

  return (
    <div
      ref={popoverRef}
      id={popoverId}
      className="practice-popover save-export-popover"
      {...popoverProps}
    >
      <div className="practice-popover-header">
        <strong>Save &amp; Export</strong>
        <div className="practice-popover-header-right">
          <span
            className={[
              'save-status-pill',
              !scoreLoaded ? 'idle' : hasUnsavedChanges ? 'dirty' : 'saved'
            ].join(' ')}
          >
            {!scoreLoaded
              ? 'No song'
              : hasUnsavedChanges
                ? 'Unsaved changes'
                : savedTimeLabel
                  ? `Saved ${savedTimeLabel}`
                  : 'Saved'}
          </span>
          <button
            type="button"
            className="popover-close-button"
            aria-label="Close Save and Export"
            onClick={() => popoverRef.current?.hidePopover?.()}
          >
            ×
          </button>
        </div>
      </div>

      {scoreLoaded && (
        <div className="save-export-song-meta">
          <span title={songTitle}>{songTitle}</span>
          {hasUnsavedChanges && autosavedTimeLabel && (
            <small className="save-export-autosave-hint">
              Draft autosaved locally at {autosavedTimeLabel}
            </small>
          )}
        </div>
      )}

      <div className="save-export-actions">
        <button
          type="button"
          className="save-export-row primary"
          disabled={!scoreLoaded || isSaving}
          onClick={onSaveGp}
        >
          <span className="save-export-row-copy">
            <strong>Save Guitar Pro (.gp)</strong>
            <small>Full score, tracks, tuning &amp; techniques</small>
          </span>
          <kbd>Ctrl+S</kbd>
        </button>

        {canPickFile && (
          <button
            type="button"
            className="save-export-row"
            disabled={!scoreLoaded || isSaving}
            onClick={onSaveGpAs}
          >
            <span className="save-export-row-copy">
              <strong>Save As .gp…</strong>
              <small>Choose destination folder &amp; filename</small>
            </span>
            <kbd>⇧S</kbd>
          </button>
        )}

        {onSaveStudioBundle && (
          <>
            <div className="save-export-divider" role="separator" />
            <button
              type="button"
              className={`save-export-row ${renderedStemCount > 0 ? 'primary' : ''}`}
              disabled={!scoreLoaded || isSaving}
              onClick={onSaveStudioBundle}
            >
              <span className="save-export-row-copy">
                <strong>Save Studio Bundle (.tabengine)</strong>
                <small>
                  {renderedStemCount > 0
                    ? `Score + ${renderedStemCount}/${totalTrackCount || renderedStemCount} rendered tracks (${formatBundleSize(estimatedBundleBytes)})`
                    : 'Saves score & any rendered Studio tracks for instant reload'}
                </small>
              </span>
              <span className="save-export-ext">.tabengine</span>
            </button>
          </>
        )}

        {onExportMixdownOgg && renderedStemCount > 0 && (
          <button
            type="button"
            className="save-export-row"
            disabled={!scoreLoaded || isSaving}
            onClick={onExportMixdownOgg}
          >
            <span className="save-export-row-copy">
              <strong>Export Studio Mix (.ogg)</strong>
              <small>Rendered tracks mixed with current volume &amp; pan</small>
            </span>
            <span className="save-export-ext">.ogg</span>
          </button>
        )}

        {onExportMixdownWav && renderedStemCount > 0 && (
          <button
            type="button"
            className="save-export-row"
            disabled={!scoreLoaded || isSaving}
            onClick={onExportMixdownWav}
          >
            <span className="save-export-row-copy">
              <strong>Export Studio Mix (.wav)</strong>
              <small>Uncompressed 16-bit PCM stereo mixdown</small>
            </span>
            <span className="save-export-ext">.wav</span>
          </button>
        )}

        <div className="save-export-divider" role="separator" />

        <button
          type="button"
          className="save-export-row"
          disabled={!scoreLoaded || isSaving}
          onClick={onExportMidi}
        >
          <span className="save-export-row-copy">
            <strong>Export MIDI (.mid)</strong>
            <small>For DAWs and external synthesizers</small>
          </span>
          <span className="save-export-ext">.mid</span>
        </button>

        <button
          type="button"
          className="save-export-row"
          disabled={!scoreLoaded || isSaving}
          onClick={onExportAlphaTex}
        >
          <span className="save-export-row-copy">
            <strong>Export AlphaTex (.atex)</strong>
            <small>Plain-text tab format for sharing</small>
          </span>
          <span className="save-export-ext">.atex</span>
        </button>

        <button
          type="button"
          className="save-export-row"
          disabled={!scoreLoaded || isSaving}
          onClick={onPrintPdf}
        >
          <span className="save-export-row-copy">
            <strong>Print / Save PDF</strong>
            <small>Clean sheet music &amp; tab layout</small>
          </span>
          <span className="save-export-ext">PDF</span>
        </button>
      </div>

      {exportNotice && (
        <div className="save-export-notice" role="status" aria-live="polite">
          {exportNotice}
        </div>
      )}
    </div>
  );
});

SaveExportPopover.displayName = 'SaveExportPopover';

export default SaveExportPopover;

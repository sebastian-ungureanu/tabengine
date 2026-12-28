import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { StudioSelect, type StudioSelectOption } from './StudioSelect';

const TRAINER_START_OPTIONS: readonly StudioSelectOption[] = [40, 50, 60, 70, 75, 80, 85, 90, 100].map(pct => ({
  value: String(pct),
  label: `${pct}%`
}));

const TRAINER_TARGET_OPTIONS: readonly StudioSelectOption[] = [75, 85, 90, 95, 100, 105, 110, 120, 125, 150].map(pct => ({
  value: String(pct),
  label: `${pct}%`
}));

const TRAINER_STEP_OPTIONS: readonly StudioSelectOption[] = [2, 5, 10, 15].map(pct => ({
  value: String(pct),
  label: `+${pct}%`
}));

const TRAINER_REPS_OPTIONS: readonly StudioSelectOption[] = [1, 2, 3, 4].map(reps => ({
  value: String(reps),
  label: `${reps}× loop`
}));

export interface SpeedTrainerState {
  enabled: boolean;
  startPercent: number;
  targetPercent: number;
  stepPercent: number;
  loopsPerStep: number;
  currentPercent: number;
  completedLoopsInStep: number;
}

export interface PracticePopoverProps {
  popoverId: string;
  scoreLoaded: boolean;
  totalBars: number;
  currentBarIndex: number;
  isLoopEnabled: boolean;
  loopBarRange: { startBar: number; endBar: number } | null;
  onToggleLoop: () => void;
  onSetLoopStartAtCurrent: () => void;
  onSetLoopEndAtCurrent: () => void;
  onLoopCurrentBar: () => void;
  onUpdateLoopBars: (startBar: number, endBar: number) => void;
  onClearLoop: () => void;
  speedTrainer: SpeedTrainerState;
  onUpdateSpeedTrainer: (patch: Partial<SpeedTrainerState>) => void;
  onRestartSpeedTrainer: () => void;
  masterVolumePercent: number;
  onMasterVolumeChange: (percent: number) => void;
  globalTransposeSemitones: number;
  onGlobalTransposeChange: (semitones: number) => void;
  showFretboard: boolean;
  visualizerLabel?: string;
  onToggleFretboard: () => void;
  onOpenTuner: () => void;
  tempo: number;
  onUpdateTempo: (bpm: number) => void;
  onResetTempo: () => void;
  isMetronomeEnabled: boolean;
  onToggleMetronome: () => void;
  isCountInEnabled: boolean;
  onToggleCountIn: () => void;
}

export const PracticePopover = memo(({
  popoverId,
  scoreLoaded,
  totalBars,
  currentBarIndex,
  isLoopEnabled,
  loopBarRange,
  onToggleLoop,
  onSetLoopStartAtCurrent,
  onSetLoopEndAtCurrent,
  onLoopCurrentBar,
  onUpdateLoopBars,
  onClearLoop,
  speedTrainer,
  onUpdateSpeedTrainer,
  onRestartSpeedTrainer,
  masterVolumePercent,
  onMasterVolumeChange,
  globalTransposeSemitones,
  onGlobalTransposeChange,
  showFretboard,
  visualizerLabel = 'Live Visual Fretboard',
  onToggleFretboard,
  onOpenTuner,
  tempo,
  onUpdateTempo,
  onResetTempo,
  isMetronomeEnabled,
  onToggleMetronome,
  isCountInEnabled,
  onToggleCountIn
}: PracticePopoverProps) => {
  const uid = useId();
  const popoverRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const popoverProps = { popover: 'auto' } as Record<string, string>;

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const handleToggle = (event: Event) => {
      const nextState = (event as ToggleEvent).newState;
      setIsOpen(nextState ? nextState === 'open' : el.matches(':popover-open'));
    };
    el.addEventListener('toggle', handleToggle);
    return () => el.removeEventListener('toggle', handleToggle);
  }, []);

  const barOptions = useMemo<StudioSelectOption[]>(() => {
    if (!isOpen || !scoreLoaded || totalBars <= 0) return [];
    return Array.from({ length: totalBars }, (_, i) => {
      const barNum = i + 1;
      return {
        value: String(barNum),
        label: `Bar ${barNum}`
      };
    });
  }, [isOpen, scoreLoaded, totalBars]);

  const startBar1 = loopBarRange ? loopBarRange.startBar + 1 : 1;
  const endBar1 = loopBarRange ? loopBarRange.endBar + 1 : Math.max(1, totalBars);

  return (
    <div
      ref={popoverRef}
      id={popoverId}
      className="practice-popover"
      {...popoverProps}
    >
      <div className="practice-popover-header">
        <strong>Practice Studio</strong>
        <div className="practice-popover-header-right">
          <span>Bar {scoreLoaded ? currentBarIndex + 1 : '-'}</span>
          <button
            type="button"
            className="popover-close-button"
            aria-label="Close Practice Studio"
            onClick={() => popoverRef.current?.hidePopover?.()}
          >
            ×
          </button>
        </div>
      </div>

      {/* Compact-viewport Tempo, Metronome & Count-in */}
      <div className="practice-section practice-tempo-section">
        <div className="practice-field">
          <div className="practice-field-top">
            <label htmlFor={`${uid}-tempo-range`}>Tempo</label>
            <strong>{scoreLoaded ? `${Math.round(tempo)} BPM` : '-'}</strong>
          </div>
          <div className="practice-volume-row">
            <input
              id={`${uid}-tempo-range`}
              type="range"
              min="30"
              max="240"
              step="1"
              disabled={!scoreLoaded}
              value={Math.round(tempo) || 120}
              style={{ '--slider-pct': `${Math.max(0, Math.min(100, (((Math.round(tempo) || 120) - 30) / 210) * 100))}%` } as React.CSSProperties}
              onChange={(e) => onUpdateTempo(parseInt(e.target.value, 10) || 120)}
            />
            <button
              type="button"
              disabled={!scoreLoaded}
              onClick={onResetTempo}
            >
              Reset
            </button>
          </div>
          <div className="practice-tempo-stepper-row" role="group" aria-label="Tempo fine adjustment">
            <button type="button" disabled={!scoreLoaded} onClick={() => onUpdateTempo(tempo - 5)}>-5</button>
            <button type="button" disabled={!scoreLoaded} onClick={() => onUpdateTempo(tempo - 1)}>-1</button>
            <button type="button" disabled={!scoreLoaded} onClick={() => onUpdateTempo(tempo + 1)}>+1</button>
            <button type="button" disabled={!scoreLoaded} onClick={() => onUpdateTempo(tempo + 5)}>+5</button>
          </div>
        </div>

        <div className="practice-rhythm-toggles">
          <button
            type="button"
            className={isMetronomeEnabled ? 'active' : ''}
            aria-pressed={isMetronomeEnabled}
            onClick={onToggleMetronome}
          >
            Metronome {isMetronomeEnabled ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            className={isCountInEnabled ? 'active' : ''}
            aria-pressed={isCountInEnabled}
            onClick={onToggleCountIn}
          >
            Count-in {isCountInEnabled ? 'On' : 'Off'}
          </button>
        </div>
      </div>

      {/* Master Volume & Global Pitch Shift */}
      <div className="practice-section">
        <div className="practice-field">
          <div className="practice-field-top">
            <label htmlFor={`${uid}-master-vol`}>Master Volume</label>
            <strong>{masterVolumePercent}%</strong>
          </div>
          <div className="practice-volume-row">
            <input
              id={`${uid}-master-vol`}
              type="range"
              min="0"
              max="100"
              step="1"
              value={masterVolumePercent}
              style={{ '--slider-pct': `${Math.max(0, Math.min(100, masterVolumePercent))}%` } as React.CSSProperties}
              onChange={(e) => onMasterVolumeChange(parseInt(e.target.value, 10) || 0)}
            />
            <button
              type="button"
              onClick={() => onMasterVolumeChange(masterVolumePercent === 0 ? 100 : 0)}
            >
              {masterVolumePercent === 0 ? 'Unmute' : 'Mute'}
            </button>
          </div>
        </div>

        <div className="practice-field">
          <div className="practice-field-top">
            <span id={`${uid}-pitch-label`}>Global Pitch Shift</span>
            <strong>
              {globalTransposeSemitones === 0
                ? 'Original (0 st)'
                : `${globalTransposeSemitones > 0 ? `+${globalTransposeSemitones}` : globalTransposeSemitones} st`}
            </strong>
          </div>
          <div className="practice-transpose-row" role="group" aria-labelledby={`${uid}-pitch-label`}>
            <button
              type="button"
              disabled={globalTransposeSemitones <= -12}
              onClick={() => onGlobalTransposeChange(globalTransposeSemitones - 1)}
              aria-label="Shift pitch down 1 semitone"
            >
              -1 st
            </button>
            <button
              type="button"
              disabled={globalTransposeSemitones === 0}
              onClick={() => onGlobalTransposeChange(0)}
            >
              Reset
            </button>
            <button
              type="button"
              disabled={globalTransposeSemitones >= 12}
              onClick={() => onGlobalTransposeChange(globalTransposeSemitones + 1)}
              aria-label="Shift pitch up 1 semitone"
            >
              +1 st
            </button>
          </div>
        </div>

        <div className="practice-toggle-row">
          <label htmlFor={`${uid}-fretboard-toggle`}>{visualizerLabel}</label>
          <input
            id={`${uid}-fretboard-toggle`}
            type="checkbox"
            checked={showFretboard}
            onChange={onToggleFretboard}
          />
        </div>

        <div className="practice-toggle-row">
          <span>Chromatic Tuner</span>
          <button
            type="button"
            className="practice-inline-button"
            onClick={() => {
              popoverRef.current?.hidePopover?.();
              onOpenTuner();
            }}
          >
            Open Tuner
          </button>
        </div>
      </div>

      {/* A-B Section Looping */}
      <div className="practice-section">
        <div className="practice-toggle-row">
          <label htmlFor={`${uid}-loop-enable`}>A–B Section Loop (L)</label>
          <input
            id={`${uid}-loop-enable`}
            type="checkbox"
            checked={isLoopEnabled}
            disabled={!scoreLoaded}
            onChange={onToggleLoop}
          />
        </div>

        <div className="practice-loop-quick-row">
          <button
            type="button"
            disabled={!scoreLoaded}
            onClick={onSetLoopStartAtCurrent}
            title="Set loop start A to current bar (shortcut: [)"
          >
            Set A ([)
          </button>
          <button
            type="button"
            disabled={!scoreLoaded}
            onClick={onSetLoopEndAtCurrent}
            title="Set loop end B to current bar (shortcut: ])"
          >
            Set B (])
          </button>
          <button
            type="button"
            disabled={!scoreLoaded}
            onClick={onLoopCurrentBar}
          >
            1 Bar
          </button>
          <button
            type="button"
            disabled={!loopBarRange && !isLoopEnabled}
            onClick={onClearLoop}
          >
            Clear
          </button>
        </div>

        {scoreLoaded && totalBars > 0 && isOpen && (
          <div className="practice-bar-bounds-row">
            <label htmlFor={`${uid}-loop-start`}>From</label>
            <StudioSelect
              id={`${uid}-loop-start`}
              size="compact"
              minMenuWidth={104}
              value={String(startBar1)}
              ariaLabel="Loop start bar"
              options={barOptions}
              onChange={(next) => {
                const nextStart = (parseInt(next, 10) || 1) - 1;
                const curEnd = loopBarRange ? loopBarRange.endBar : totalBars - 1;
                onUpdateLoopBars(nextStart, Math.max(nextStart, curEnd));
              }}
            />
            <label htmlFor={`${uid}-loop-end`}>To</label>
            <StudioSelect
              id={`${uid}-loop-end`}
              size="compact"
              minMenuWidth={104}
              align="right"
              value={String(endBar1)}
              ariaLabel="Loop end bar"
              options={barOptions}
              onChange={(next) => {
                const nextEnd = (parseInt(next, 10) || 1) - 1;
                const curStart = loopBarRange ? loopBarRange.startBar : 0;
                onUpdateLoopBars(Math.min(curStart, nextEnd), nextEnd);
              }}
            />
          </div>
        )}
      </div>

      {/* Progressive Speed Trainer */}
      <div className="practice-section">
        <div className="practice-toggle-row">
          <label htmlFor={`${uid}-trainer-enable`}>Speed Trainer (Auto-Ramp)</label>
          <input
            id={`${uid}-trainer-enable`}
            type="checkbox"
            checked={speedTrainer.enabled}
            disabled={!scoreLoaded}
            onChange={(e) => onUpdateSpeedTrainer({ enabled: e.target.checked })}
          />
        </div>

        <div className="speed-trainer-grid">
          <div className="trainer-select-cell">
            <label htmlFor={`${uid}-tr-start`}>Start</label>
            <StudioSelect
              id={`${uid}-tr-start`}
              size="compact"
              minMenuWidth={92}
              value={String(speedTrainer.startPercent)}
              disabled={!scoreLoaded}
              ariaLabel="Speed trainer start percentage"
              options={TRAINER_START_OPTIONS}
              onChange={(next) => {
                const start = parseInt(next, 10) || 70;
                onUpdateSpeedTrainer({
                  startPercent: start,
                  targetPercent: Math.max(start, speedTrainer.targetPercent)
                });
              }}
            />
          </div>

          <div className="trainer-select-cell">
            <label htmlFor={`${uid}-tr-target`}>Target</label>
            <StudioSelect
              id={`${uid}-tr-target`}
              size="compact"
              minMenuWidth={92}
              value={String(speedTrainer.targetPercent)}
              disabled={!scoreLoaded}
              ariaLabel="Speed trainer target percentage"
              options={TRAINER_TARGET_OPTIONS}
              onChange={(next) => {
                const target = parseInt(next, 10) || 100;
                onUpdateSpeedTrainer({
                  targetPercent: target,
                  startPercent: Math.min(speedTrainer.startPercent, target)
                });
              }}
            />
          </div>

          <div className="trainer-select-cell">
            <label htmlFor={`${uid}-tr-step`}>Step</label>
            <StudioSelect
              id={`${uid}-tr-step`}
              size="compact"
              minMenuWidth={92}
              value={String(speedTrainer.stepPercent)}
              disabled={!scoreLoaded}
              ariaLabel="Speed trainer step percentage"
              options={TRAINER_STEP_OPTIONS}
              onChange={(next) => onUpdateSpeedTrainer({ stepPercent: parseInt(next, 10) || 5 })}
            />
          </div>

          <div className="trainer-select-cell">
            <label htmlFor={`${uid}-tr-reps`}>Every</label>
            <StudioSelect
              id={`${uid}-tr-reps`}
              size="compact"
              minMenuWidth={102}
              align="right"
              value={String(speedTrainer.loopsPerStep)}
              disabled={!scoreLoaded}
              ariaLabel="Speed trainer loops per step"
              options={TRAINER_REPS_OPTIONS}
              onChange={(next) => onUpdateSpeedTrainer({ loopsPerStep: parseInt(next, 10) || 2 })}
            />
          </div>
        </div>

        {speedTrainer.enabled && (
          <div className="speed-trainer-status">
            <span>
              Now <strong>{speedTrainer.currentPercent}%</strong> → {speedTrainer.targetPercent}%
              {' '}({speedTrainer.completedLoopsInStep}/{speedTrainer.loopsPerStep} loops)
            </span>
            <button type="button" onClick={onRestartSpeedTrainer}>
              Restart
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

PracticePopover.displayName = 'PracticePopover';

export default PracticePopover;

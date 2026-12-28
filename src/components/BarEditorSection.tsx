import { memo, useEffect, useId, useMemo, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import type { BarDurationValidation } from '../utils/barValidation';
import { StudioSelect, type StudioSelectOption } from './StudioSelect';
import {
  getBarTempoAutomationValue,
  KEY_SIGNATURE_OPTIONS,
  SECTION_PRESETS
} from '../utils/scoreEditing';

export interface BarEditorSectionProps {
  score: alphaTab.model.Score | null;
  activeBarIndex: number;
  activeStaff: alphaTab.model.Staff | null;
  scoreEditRevision: number;
  hasBarClipboard: boolean;
  barValidations: BarDurationValidation[];
  onFillBarWithRests: () => void;
  onTrimExcessBeats: () => void;
  onSelectBarIndex: (barIndex: number) => void;
  onInsertBar: (position: 'before' | 'after') => void;
  onDuplicateBar: () => void;
  onDeleteBar: () => void;
  onCopyBar: () => void;
  onPasteBar: () => void;
  onChangeTimeSignature: (numerator: number, denominator: number) => void;
  onChangeKeySignature: (
    keySignature: alphaTab.model.KeySignature,
    keySignatureType: alphaTab.model.KeySignatureType
  ) => void;
  onChangeBarTempo: (bpm: number | null) => void;
  onChangeBarSection: (text: string, marker: string) => void;
  onChangeBarRepeats: (updates: {
    isRepeatStart?: boolean;
    repeatCount?: number;
    alternateEndings?: number;
  }) => void;
}

const TIME_SIG_PRESETS: ReadonlyArray<{ num: number; den: number; label: string }> = [
  { num: 4, den: 4, label: '4/4' },
  { num: 3, den: 4, label: '3/4' },
  { num: 2, den: 4, label: '2/4' },
  { num: 6, den: 8, label: '6/8' },
  { num: 12, den: 8, label: '12/8' },
  { num: 5, den: 4, label: '5/4' },
  { num: 7, den: 8, label: '7/8' }
];

const DENOMINATOR_OPTIONS = [2, 4, 8, 16] as const;

const BEAT_COUNT_OPTIONS: readonly StudioSelectOption[] = Array.from({ length: 16 }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1)
}));

const DENOMINATOR_SELECT_OPTIONS: readonly StudioSelectOption[] = DENOMINATOR_OPTIONS.map(d => ({
  value: String(d),
  label: String(d)
}));

const REPEAT_COUNT_OPTIONS: readonly StudioSelectOption[] = [
  { value: '0', label: 'End: Off' },
  { value: '2', label: ':| 2× Repeat' },
  { value: '3', label: ':| 3× Repeat' },
  { value: '4', label: ':| 4× Repeat' },
  { value: '6', label: ':| 6× Repeat' },
  { value: '8', label: ':| 8× Repeat' }
];

export const BarEditorSection = memo(({
  score,
  activeBarIndex,
  activeStaff,
  scoreEditRevision,
  hasBarClipboard,
  barValidations,
  onFillBarWithRests,
  onTrimExcessBeats,
  onSelectBarIndex,
  onInsertBar,
  onDuplicateBar,
  onDeleteBar,
  onCopyBar,
  onPasteBar,
  onChangeTimeSignature,
  onChangeKeySignature,
  onChangeBarTempo,
  onChangeBarSection,
  onChangeBarRepeats
}: BarEditorSectionProps) => {
  void scoreEditRevision;
  const uid = useId();
  const totalBars = score?.masterBars.length ?? 0;
  const safeBarIdx = totalBars > 0 ? Math.max(0, Math.min(totalBars - 1, activeBarIndex)) : 0;
  const masterBar = score?.masterBars[safeBarIdx] ?? null;
  const staffBar = activeStaff?.bars[safeBarIdx] ?? score?.tracks[0]?.staves[0]?.bars[safeBarIdx] ?? null;

  const currentNum = masterBar?.timeSignatureNumerator ?? 4;
  const currentDen = masterBar?.timeSignatureDenominator ?? 4;
  const currentKey = staffBar?.keySignature ?? alphaTab.model.KeySignature.C;
  const currentKeyType = staffBar?.keySignatureType ?? alphaTab.model.KeySignatureType.Major;
  const barTempo = getBarTempoAutomationValue(masterBar);
  const currentSectionText = masterBar?.section?.text ?? '';
  const currentSectionMarker = masterBar?.section?.marker ?? '';
  const isRepeatStart = Boolean(masterBar?.isRepeatStart);
  const repeatCount = masterBar?.repeatCount ?? 0;
  const alternateEndings = masterBar?.alternateEndings ?? 0;

  const [tempoInput, setTempoInput] = useState('');
  const [sectionTextInput, setSectionTextInput] = useState('');
  const [sectionMarkerInput, setSectionMarkerInput] = useState('');

  const currentValidation = barValidations[safeBarIdx] ?? null;
  const invalidBarIndices = useMemo(() => {
    const indices: number[] = [];
    for (let i = 0; i < barValidations.length; i++) {
      if (barValidations[i].status !== 'ok') {
        indices.push(barValidations[i].barIndex);
      }
    }
    return indices;
  }, [barValidations]);

  const keySignatureSelectOptions = useMemo<StudioSelectOption[]>(() => (
    KEY_SIGNATURE_OPTIONS.map(opt => ({
      value: String(opt.value),
      label: currentKeyType === alphaTab.model.KeySignatureType.Minor ? opt.minorLabel : opt.majorLabel,
      description: opt.signsLabel
    }))
  ), [currentKeyType]);

  const jumpToNextInvalidBar = () => {
    if (invalidBarIndices.length === 0) return;
    const next = invalidBarIndices.find(idx => idx > safeBarIdx) ?? invalidBarIndices[0];
    onSelectBarIndex(next);
  };

  useEffect(() => {
    setTempoInput(barTempo !== null ? String(barTempo) : '');
    setSectionTextInput(currentSectionText);
    setSectionMarkerInput(currentSectionMarker);
  }, [safeBarIdx, barTempo, currentSectionText, currentSectionMarker, scoreEditRevision]);

  if (!score || !masterBar) {
    return (
      <div className="empty-panel-state">
        Load a song to edit measures, time signatures, sections, and repeats.
      </div>
    );
  }

  const commitBarTempo = () => {
    const trimmed = tempoInput.trim();
    if (!trimmed) {
      if (barTempo !== null) onChangeBarTempo(null);
      return;
    }
    const parsed = parseInt(trimmed, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(30, Math.min(300, parsed));
      setTempoInput(String(clamped));
      if (clamped !== barTempo) {
        onChangeBarTempo(clamped);
      }
    } else {
      setTempoInput(barTempo !== null ? String(barTempo) : '');
    }
  };

  const commitSection = (nextText = sectionTextInput, nextMarker = sectionMarkerInput) => {
    if (nextText.trim() !== currentSectionText || nextMarker.trim() !== currentSectionMarker) {
      onChangeBarSection(nextText, nextMarker);
    }
  };

  const toggleAlternateEndingBit = (endingNumber: number) => {
    const bit = 1 << (endingNumber - 1);
    const nextMask = (alternateEndings & bit) !== 0
      ? (alternateEndings & ~bit)
      : (alternateEndings | bit);
    onChangeBarRepeats({ alternateEndings: nextMask });
  };

  return (
    <div className="bar-editor-content">
      {/* Bar Navigator */}
      <div className="bar-nav-strip">
        <button
          type="button"
          disabled={safeBarIdx <= 0}
          onClick={() => onSelectBarIndex(safeBarIdx - 1)}
          aria-label="Select previous bar"
        >
          ‹
        </button>
        <div className="bar-nav-label">
          <strong>Bar {safeBarIdx + 1}</strong>
          <span>of {totalBars}</span>
        </div>
        <button
          type="button"
          disabled={safeBarIdx >= totalBars - 1}
          onClick={() => onSelectBarIndex(safeBarIdx + 1)}
          aria-label="Select next bar"
        >
          ›
        </button>
      </div>

      {/* Bar Duration Validation Indicator */}
      {currentValidation && (
        <div
          className={`bar-validation-banner ${currentValidation.status}`}
          role="status"
          aria-live="polite"
        >
          <div className="bar-validation-copy">
            <strong>
              {currentValidation.status === 'ok'
                ? 'Timing OK'
                : currentValidation.status === 'incomplete'
                  ? 'Incomplete Bar'
                  : 'Bar Overflow'}
            </strong>
            <span>{currentValidation.summary}</span>
          </div>
          {currentValidation.status === 'incomplete' && (
            <button type="button" onClick={onFillBarWithRests}>
              Fill rests
            </button>
          )}
          {currentValidation.status === 'overflow' && (
            <button type="button" onClick={onTrimExcessBeats}>
              Trim excess
            </button>
          )}
        </div>
      )}

      {invalidBarIndices.length > 0 && (
        <div className="bar-validation-summary-row">
          <span>
            {invalidBarIndices.length}{' '}
            {invalidBarIndices.length === 1 ? 'bar has' : 'bars have'} timing issues
          </span>
          <button type="button" onClick={jumpToNextInvalidBar}>
            Next issue ›
          </button>
        </div>
      )}

      {/* Structural Actions */}
      <div className="edit-subsection">
        <span className="edit-subsection-label">Structure</span>
        <div className="bar-action-grid">
          <button type="button" onClick={() => onInsertBar('before')}>+ Before</button>
          <button type="button" onClick={() => onInsertBar('after')}>+ After</button>
          <button type="button" onClick={onDuplicateBar}>Duplicate</button>
          <button
            type="button"
            className="bar-danger-btn"
            disabled={totalBars <= 1}
            onClick={onDeleteBar}
          >
            Delete Bar
          </button>
        </div>
        <div className="bar-clipboard-row">
          <button type="button" onClick={onCopyBar}>Copy Bar</button>
          <button type="button" disabled={!hasBarClipboard} onClick={onPasteBar}>Paste Bar</button>
        </div>
      </div>

      {/* Time Signature */}
      <div className="edit-subsection">
        <span className="edit-subsection-label">Time Signature</span>
        <div className="time-sig-chip-grid" role="group" aria-label="Time signature presets">
          {TIME_SIG_PRESETS.map(preset => {
            const active = currentNum === preset.num && currentDen === preset.den;
            return (
              <button
                key={preset.label}
                type="button"
                className={active ? 'active' : ''}
                aria-pressed={active}
                onClick={() => onChangeTimeSignature(preset.num, preset.den)}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <div className="time-sig-custom-row">
          <label htmlFor={`${uid}-ts-num`}>Beats</label>
          <StudioSelect
            id={`${uid}-ts-num`}
            size="compact"
            minMenuWidth={72}
            value={String(currentNum)}
            ariaLabel="Beats per bar"
            options={BEAT_COUNT_OPTIONS}
            onChange={(next) => onChangeTimeSignature(parseInt(next, 10) || 4, currentDen)}
          />
          <span aria-hidden="true">/</span>
          <label htmlFor={`${uid}-ts-den`} className="visually-hidden">Note value</label>
          <StudioSelect
            id={`${uid}-ts-den`}
            size="compact"
            minMenuWidth={72}
            value={String(currentDen)}
            ariaLabel="Beat note value"
            options={DENOMINATOR_SELECT_OPTIONS}
            onChange={(next) => onChangeTimeSignature(currentNum, parseInt(next, 10) || 4)}
          />
        </div>
      </div>

      {/* Key Signature */}
      <div className="edit-subsection">
        <label className="edit-subsection-label" htmlFor={`${uid}-key-sig`}>Key Signature</label>
        <div className="key-sig-row">
          <StudioSelect
            id={`${uid}-key-sig`}
            size="compact"
            minMenuWidth={184}
            value={String(currentKey)}
            ariaLabel="Key signature"
            options={keySignatureSelectOptions}
            onChange={(next) =>
              onChangeKeySignature(
                parseInt(next, 10) as alphaTab.model.KeySignature,
                currentKeyType
              )
            }
          />
          <div className="key-mode-toggle" role="group" aria-label="Key mode">
            <button
              type="button"
              className={currentKeyType === alphaTab.model.KeySignatureType.Major ? 'active' : ''}
              aria-pressed={currentKeyType === alphaTab.model.KeySignatureType.Major}
              onClick={() => onChangeKeySignature(currentKey, alphaTab.model.KeySignatureType.Major)}
            >
              Maj
            </button>
            <button
              type="button"
              className={currentKeyType === alphaTab.model.KeySignatureType.Minor ? 'active' : ''}
              aria-pressed={currentKeyType === alphaTab.model.KeySignatureType.Minor}
              onClick={() => onChangeKeySignature(currentKey, alphaTab.model.KeySignatureType.Minor)}
            >
              Min
            </button>
          </div>
        </div>
      </div>

      {/* Tempo Marker */}
      <div className="edit-subsection">
        <label className="edit-subsection-label" htmlFor={`${uid}-bar-tempo`}>Tempo Change (BPM)</label>
        <div className="bar-tempo-row">
          <input
            id={`${uid}-bar-tempo`}
            type="text"
            inputMode="numeric"
            placeholder="Inherited"
            value={tempoInput}
            onChange={(e) => setTempoInput(e.target.value)}
            onBlur={commitBarTempo}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                commitBarTempo();
              } else if (e.key === 'Escape') {
                setTempoInput(barTempo !== null ? String(barTempo) : '');
              }
            }}
          />
          <button
            type="button"
            disabled={barTempo === null}
            onClick={() => {
              setTempoInput('');
              onChangeBarTempo(null);
            }}
          >
            Clear
          </button>
        </div>
      </div>

      {/* Section Marker */}
      <div className="edit-subsection">
        <label className="edit-subsection-label" htmlFor={`${uid}-section-text`}>Section Marker</label>
        <div className="section-preset-chips">
          {SECTION_PRESETS.map(preset => {
            const active = currentSectionText.toLowerCase() === preset.text.toLowerCase();
            return (
              <button
                key={preset.text}
                type="button"
                className={active ? 'active' : ''}
                aria-pressed={active}
                onClick={() => {
                  if (active) {
                    setSectionTextInput('');
                    setSectionMarkerInput('');
                    onChangeBarSection('', '');
                  } else {
                    setSectionTextInput(preset.text);
                    setSectionMarkerInput(preset.marker);
                    onChangeBarSection(preset.text, preset.marker);
                  }
                }}
              >
                {preset.text}
              </button>
            );
          })}
        </div>
        <div className="section-custom-row">
          <label htmlFor={`${uid}-section-marker`} className="visually-hidden">Section rehearsal letter</label>
          <input
            id={`${uid}-section-marker`}
            className="section-marker-input"
            type="text"
            maxLength={4}
            placeholder="A"
            value={sectionMarkerInput}
            onChange={(e) => setSectionMarkerInput(e.target.value)}
            onBlur={() => commitSection()}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                commitSection();
              }
            }}
          />
          <input
            id={`${uid}-section-text`}
            type="text"
            maxLength={32}
            placeholder="Section title (e.g. Chorus)"
            value={sectionTextInput}
            onChange={(e) => setSectionTextInput(e.target.value)}
            onBlur={() => commitSection()}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                commitSection();
              }
            }}
          />
        </div>
      </div>

      {/* Repeats & Endings */}
      <div className="edit-subsection">
        <span className="edit-subsection-label">Repeats & Endings</span>
        <div className="repeats-row">
          <button
            type="button"
            className={isRepeatStart ? 'active' : ''}
            aria-pressed={isRepeatStart}
            onClick={() => onChangeBarRepeats({ isRepeatStart: !isRepeatStart })}
          >
            |: Start
          </button>
          <label htmlFor={`${uid}-repeat-end`} className="visually-hidden">Repeat end count</label>
          <StudioSelect
            id={`${uid}-repeat-end`}
            size="compact"
            minMenuWidth={136}
            value={String(repeatCount)}
            ariaLabel="Repeat end count"
            options={REPEAT_COUNT_OPTIONS}
            onChange={(next) => onChangeBarRepeats({ repeatCount: parseInt(next, 10) || 0 })}
          />
        </div>
        <div className="alt-endings-row" role="group" aria-label="Alternate endings">
          {[1, 2, 3, 4].map(num => {
            const active = (alternateEndings & (1 << (num - 1))) !== 0;
            return (
              <button
                key={num}
                type="button"
                className={active ? 'active' : ''}
                aria-pressed={active}
                onClick={() => toggleAlternateEndingBit(num)}
              >
                {num}.
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});

BarEditorSection.displayName = 'BarEditorSection';

export default BarEditorSection;

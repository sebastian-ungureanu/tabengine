import { memo, useId, useMemo } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { BEND_PRESETS } from '../utils/scoreEditing';
import { StudioSelect, type StudioSelectOption } from './StudioSelect';

const BEND_POINT_SELECT_OPTIONS: readonly StudioSelectOption[] = [
  { value: '0', label: '0' },
  { value: '1', label: '¼' },
  { value: '2', label: '½' },
  { value: '3', label: '¾' },
  { value: '4', label: '1' },
  { value: '6', label: '1½' },
  { value: '8', label: '2' }
];

export interface NoteDetailSnapshot {
  isStringed: boolean;
  isPercussion: boolean;
  vibrato: alphaTab.model.VibratoType;
  bendType: alphaTab.model.BendType;
  bendPoints: Array<{ offset: number; value: number }>;
  harmonicType: alphaTab.model.HarmonicType;
  harmonicValue: number;
  slideInType: alphaTab.model.SlideInType;
  slideOutType: alphaTab.model.SlideOutType;
  isGhost: boolean;
  isStaccato: boolean;
  accentuated: alphaTab.model.AccentuationType;
}

export interface TechniqueDetailEditorProps {
  detail: NoteDetailSnapshot | null;
  onApplyBendPreset: (presetId: string) => void;
  onApplyCustomBendPoints: (points: Array<{ offset: number; value: number }>) => void;
  onChangeHarmonic: (type: alphaTab.model.HarmonicType, value: number) => void;
  onChangeSlide: (slideIn: alphaTab.model.SlideInType, slideOut: alphaTab.model.SlideOutType) => void;
  onChangeVibratoWidth: (vibrato: alphaTab.model.VibratoType) => void;
  onToggleGhost: () => void;
  onToggleStaccato: () => void;
  onCycleAccent: () => void;
}

const BEND_COLUMNS = [0, 15, 30, 45, 60] as const;
const MAX_CURVE_VALUE = 8; // 8 quarter-tones = 2 full steps

const HARMONIC_TYPES: ReadonlyArray<{ type: alphaTab.model.HarmonicType; label: string }> = [
  { type: alphaTab.model.HarmonicType.Natural, label: 'Natural (N.H.)' },
  { type: alphaTab.model.HarmonicType.Artificial, label: 'Artificial (A.H.)' },
  { type: alphaTab.model.HarmonicType.Pinch, label: 'Pinch (P.H.)' },
  { type: alphaTab.model.HarmonicType.Tap, label: 'Tap (T.H.)' },
  { type: alphaTab.model.HarmonicType.Semi, label: 'Semi (S.H.)' },
  { type: alphaTab.model.HarmonicType.Feedback, label: 'Feedback' }
];

const HARMONIC_NODES = [12, 7, 5, 4, 9, 19, 24] as const;

type SlideVariantId =
  | 'shift'
  | 'legato'
  | 'in-below'
  | 'in-above'
  | 'out-down'
  | 'out-up'
  | 'pick-down'
  | 'pick-up';

const SLIDE_VARIANTS: ReadonlyArray<{
  id: SlideVariantId;
  label: string;
  slideIn: alphaTab.model.SlideInType;
  slideOut: alphaTab.model.SlideOutType;
}> = [
  { id: 'shift', label: 'Shift', slideIn: alphaTab.model.SlideInType.None, slideOut: alphaTab.model.SlideOutType.Shift },
  { id: 'legato', label: 'Legato', slideIn: alphaTab.model.SlideInType.None, slideOut: alphaTab.model.SlideOutType.Legato },
  { id: 'in-below', label: 'In ↗', slideIn: alphaTab.model.SlideInType.IntoFromBelow, slideOut: alphaTab.model.SlideOutType.None },
  { id: 'in-above', label: 'In ↘', slideIn: alphaTab.model.SlideInType.IntoFromAbove, slideOut: alphaTab.model.SlideOutType.None },
  { id: 'out-up', label: 'Out ↗', slideIn: alphaTab.model.SlideInType.None, slideOut: alphaTab.model.SlideOutType.OutUp },
  { id: 'out-down', label: 'Out ↘', slideIn: alphaTab.model.SlideInType.None, slideOut: alphaTab.model.SlideOutType.OutDown },
  { id: 'pick-down', label: 'Pick ↘', slideIn: alphaTab.model.SlideInType.None, slideOut: alphaTab.model.SlideOutType.PickSlideDown },
  { id: 'pick-up', label: 'Pick ↗', slideIn: alphaTab.model.SlideInType.None, slideOut: alphaTab.model.SlideOutType.PickSlideUp }
];

const interpolateBendAtOffset = (
  points: ReadonlyArray<{ offset: number; value: number }>,
  targetOffset: number
): number => {
  if (points.length === 0) return 0;
  const exact = points.find(p => p.offset === targetOffset);
  if (exact) return Math.max(0, Math.min(MAX_CURVE_VALUE, exact.value));

  const sorted = [...points].sort((a, b) => a.offset - b.offset);
  if (targetOffset <= sorted[0].offset) return Math.min(MAX_CURVE_VALUE, sorted[0].value);
  if (targetOffset >= sorted[sorted.length - 1].offset) {
    return Math.min(MAX_CURVE_VALUE, sorted[sorted.length - 1].value);
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const left = sorted[i];
    const right = sorted[i + 1];
    if (targetOffset >= left.offset && targetOffset <= right.offset) {
      const span = Math.max(1, right.offset - left.offset);
      const ratio = (targetOffset - left.offset) / span;
      return Math.max(0, Math.min(MAX_CURVE_VALUE, Math.round(left.value + (right.value - left.value) * ratio)));
    }
  }
  return 0;
};

const formatPitchStepLabel = (quarterTones: number): string => {
  if (quarterTones === 0) return '0';
  if (quarterTones === 2) return '½';
  if (quarterTones === 4) return '1';
  if (quarterTones === 6) return '1½';
  if (quarterTones === 8) return '2';
  return `${(quarterTones / 4).toFixed(2)}`;
};

export const TechniqueDetailEditor = memo(({
  detail,
  onApplyBendPreset,
  onApplyCustomBendPoints,
  onChangeHarmonic,
  onChangeSlide,
  onChangeVibratoWidth,
  onToggleGhost,
  onToggleStaccato,
  onCycleAccent
}: TechniqueDetailEditorProps) => {
  const uid = useId();

  const sampledBendColumns = useMemo(() => {
    if (!detail || detail.bendType === alphaTab.model.BendType.None) {
      return BEND_COLUMNS.map(offset => ({ offset, value: 0 }));
    }
    return BEND_COLUMNS.map(offset => ({
      offset,
      value: interpolateBendAtOffset(detail.bendPoints, offset)
    }));
  }, [detail]);

  if (!detail) return null;

  const hasBend = detail.isStringed && (detail.bendType !== alphaTab.model.BendType.None || detail.bendPoints.length > 0);
  const hasHarmonic = detail.isStringed && detail.harmonicType !== alphaTab.model.HarmonicType.None;
  const hasSlide =
    detail.isStringed &&
    (detail.slideOutType !== alphaTab.model.SlideOutType.None ||
      detail.slideInType !== alphaTab.model.SlideInType.None);
  const hasVibrato = detail.vibrato !== alphaTab.model.VibratoType.None;

  const accentLabel =
    detail.accentuated === alphaTab.model.AccentuationType.Heavy
      ? 'Accent ^'
      : detail.accentuated === alphaTab.model.AccentuationType.Normal
        ? 'Accent >'
        : 'Accent';

  const handleCurveColumnChange = (colIndex: number, nextQuarterTones: number) => {
    const nextPoints = sampledBendColumns.map((pt, idx) =>
      idx === colIndex ? { offset: pt.offset, value: nextQuarterTones } : pt
    );
    onApplyCustomBendPoints(nextPoints);
  };

  // Build SVG polyline points for visual bend curve (viewBox 0 0 180 76)
  const chartLeft = 24;
  const chartRight = 170;
  const chartTop = 10;
  const chartBottom = 64;
  const colX = (idx: number) => chartLeft + (idx / (BEND_COLUMNS.length - 1)) * (chartRight - chartLeft);
  const valY = (v: number) => chartBottom - (v / MAX_CURVE_VALUE) * (chartBottom - chartTop);
  const polylinePoints = sampledBendColumns
    .map((pt, idx) => `${colX(idx).toFixed(1)},${valY(pt.value).toFixed(1)}`)
    .join(' ');

  return (
    <div className="technique-detail-stack">
      {/* Expressive Articulations (All Instruments) */}
      <div className="technique-modifiers-row" role="group" aria-label="Note articulations">
        <button
          type="button"
          className={detail.isGhost ? 'active' : ''}
          aria-pressed={detail.isGhost}
          onClick={onToggleGhost}
          title="Ghost note (parentheses, softer velocity)"
        >
          (Ghost)
        </button>
        <button
          type="button"
          className={detail.isStaccato ? 'active' : ''}
          aria-pressed={detail.isStaccato}
          onClick={onToggleStaccato}
          title="Staccato"
        >
          Stacc.
        </button>
        <button
          type="button"
          className={detail.accentuated !== alphaTab.model.AccentuationType.None ? 'active' : ''}
          aria-pressed={detail.accentuated !== alphaTab.model.AccentuationType.None}
          onClick={onCycleAccent}
          title="Cycle accentuation (None → Normal → Heavy)"
        >
          {accentLabel}
        </button>
      </div>

      {/* Vibrato Width */}
      {hasVibrato && (
        <div className="technique-subcard">
          <span className="edit-subsection-label">Vibrato Width</span>
          <div className="technique-pill-row" role="group" aria-label="Vibrato width">
            <button
              type="button"
              className={detail.vibrato === alphaTab.model.VibratoType.Slight ? 'active' : ''}
              aria-pressed={detail.vibrato === alphaTab.model.VibratoType.Slight}
              onClick={() => onChangeVibratoWidth(alphaTab.model.VibratoType.Slight)}
            >
              Slight
            </button>
            <button
              type="button"
              className={detail.vibrato === alphaTab.model.VibratoType.Wide ? 'active' : ''}
              aria-pressed={detail.vibrato === alphaTab.model.VibratoType.Wide}
              onClick={() => onChangeVibratoWidth(alphaTab.model.VibratoType.Wide)}
            >
              Wide
            </button>
          </div>
        </div>
      )}

      {/* Bend Curve & Presets */}
      {hasBend && (
        <div className="technique-subcard">
          <span className="edit-subsection-label">Bend Curve & Presets</span>
          <div className="bend-preset-grid" role="group" aria-label="Bend presets">
            {BEND_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyBendPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="bend-curve-editor">
            <svg
              className="bend-curve-svg"
              viewBox="0 0 180 76"
              role="img"
              aria-label="Bend pitch curve across beat duration"
            >
              <title>Bend pitch curve (0 to 2 steps)</title>
              {[0, 2, 4, 6, 8].map(level => {
                const y = valY(level);
                return (
                  <g key={`lvl-${level}`}>
                    <line
                      className="bend-grid-line"
                      x1={chartLeft}
                      y1={y}
                      x2={chartRight}
                      y2={y}
                    />
                    <text className="bend-grid-label" x={chartLeft - 5} y={y + 3} textAnchor="end">
                      {formatPitchStepLabel(level)}
                    </text>
                  </g>
                );
              })}
              <polyline className="bend-curve-line" points={polylinePoints} />
              {sampledBendColumns.map((pt, idx) => (
                <circle
                  key={`pt-${pt.offset}`}
                  className="bend-curve-dot"
                  cx={colX(idx)}
                  cy={valY(pt.value)}
                  r={3.8}
                />
              ))}
            </svg>

            <div className="bend-sliders-row" role="group" aria-label="Bend curve time points">
              {sampledBendColumns.map((pt, idx) => (
                <div className="bend-point-control" key={pt.offset}>
                  <label htmlFor={`${uid}-bp-${idx}`}>
                    {idx === 0 ? 'Start' : idx === 2 ? 'Mid' : idx === 4 ? 'End' : `${Math.round((pt.offset / 60) * 100)}%`}
                  </label>
                  <StudioSelect
                    id={`${uid}-bp-${idx}`}
                    size="compact"
                    className="studio-select-mini"
                    minMenuWidth={72}
                    value={String(pt.value)}
                    ariaLabel={`Bend point ${idx + 1} pitch`}
                    options={BEND_POINT_SELECT_OPTIONS}
                    onChange={(next) => handleCurveColumnChange(idx, parseInt(next, 10) || 0)}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Harmonic Type & Pitch */}
      {hasHarmonic && (
        <div className="technique-subcard">
          <label className="edit-subsection-label" htmlFor={`${uid}-harm-type`}>Harmonic Type</label>
          <StudioSelect
            id={`${uid}-harm-type`}
            size="compact"
            minMenuWidth={168}
            value={String(detail.harmonicType)}
            ariaLabel="Harmonic Type"
            options={HARMONIC_TYPES.map(item => ({
              value: String(item.type),
              label: item.label
            }))}
            onChange={(next) =>
              onChangeHarmonic(
                parseInt(next, 10) as alphaTab.model.HarmonicType,
                detail.harmonicValue || 12
              )
            }
          />
          <div className="harmonic-node-row" role="group" aria-label="Harmonic node fret offset">
            {HARMONIC_NODES.map(node => {
              const active = Math.round(detail.harmonicValue) === node;
              return (
                <button
                  key={node}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => onChangeHarmonic(detail.harmonicType, node)}
                >
                  +{node}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Slide Type */}
      {hasSlide && (
        <div className="technique-subcard">
          <span className="edit-subsection-label">Slide Type</span>
          <div className="slide-variant-grid" role="group" aria-label="Slide variants">
            {SLIDE_VARIANTS.map(variant => {
              const active =
                detail.slideInType === variant.slideIn &&
                detail.slideOutType === variant.slideOut;
              return (
                <button
                  key={variant.id}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => onChangeSlide(variant.slideIn, variant.slideOut)}
                >
                  {variant.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});

TechniqueDetailEditor.displayName = 'TechniqueDetailEditor';

export default TechniqueDetailEditor;

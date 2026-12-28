import { memo, useId, useMemo } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { DYNAMIC_OPTIONS, WHAMMY_PRESETS } from '../utils/scoreEditing';
import { StudioSelect, type StudioSelectOption } from './StudioSelect';

export interface BeatExpressionSnapshot {
  isStringed: boolean;
  isPercussion: boolean;
  isRest: boolean;
  dynamics: alphaTab.model.DynamicValue;
  crescendo: alphaTab.model.CrescendoType;
  brushType: alphaTab.model.BrushType;
  pickStroke: alphaTab.model.PickStroke;
  tremoloMarks: number;
  tremoloStyle: alphaTab.model.TremoloPickingStyle;
  whammyBarType: alphaTab.model.WhammyType;
  whammyBarPoints: Array<{ offset: number; value: number }>;
}

export interface BeatExpressionEditorProps {
  expression: BeatExpressionSnapshot;
  onChangeDynamics: (dynamics: alphaTab.model.DynamicValue) => void;
  onChangeCrescendo: (crescendo: alphaTab.model.CrescendoType) => void;
  onChangeBrush: (brushType: alphaTab.model.BrushType) => void;
  onChangePickStroke: (pickStroke: alphaTab.model.PickStroke) => void;
  onChangeTremolo: (marks: number, style: alphaTab.model.TremoloPickingStyle) => void;
  onApplyWhammyPreset: (presetId: string) => void;
  onApplyCustomWhammyPoints: (points: Array<{ offset: number; value: number }>) => void;
  onClearWhammy: () => void;
}

const WHAMMY_COLUMNS = [0, 15, 30, 45, 60] as const;
const WHAMMY_MIN_VALUE = -8;
const WHAMMY_MAX_VALUE = 4;

const WHAMMY_STEP_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: -8, label: '-2' },
  { value: -6, label: '-1½' },
  { value: -4, label: '-1' },
  { value: -2, label: '-½' },
  { value: 0, label: '0' },
  { value: 2, label: '+½' },
  { value: 4, label: '+1' }
];

const WHAMMY_STEP_SELECT_OPTIONS: readonly StudioSelectOption[] = WHAMMY_STEP_OPTIONS.map(opt => ({
  value: String(opt.value),
  label: opt.label
}));

const BRUSH_OPTIONS: ReadonlyArray<{ type: alphaTab.model.BrushType; label: string; title: string }> = [
  { type: alphaTab.model.BrushType.None, label: 'Off', title: 'No brush or arpeggio' },
  { type: alphaTab.model.BrushType.BrushDown, label: 'Brush ↓', title: 'Brush down' },
  { type: alphaTab.model.BrushType.BrushUp, label: 'Brush ↑', title: 'Brush up' },
  { type: alphaTab.model.BrushType.ArpeggioDown, label: 'Arp ↓', title: 'Arpeggio down' },
  { type: alphaTab.model.BrushType.ArpeggioUp, label: 'Arp ↑', title: 'Arpeggio up' }
];

const TREMOLO_OPTIONS: ReadonlyArray<{
  id: string;
  label: string;
  marks: number;
  style: alphaTab.model.TremoloPickingStyle;
}> = [
  { id: 'off', label: 'Off', marks: 0, style: alphaTab.model.TremoloPickingStyle.Default },
  { id: '8', label: '1/8', marks: 1, style: alphaTab.model.TremoloPickingStyle.Default },
  { id: '16', label: '1/16', marks: 2, style: alphaTab.model.TremoloPickingStyle.Default },
  { id: '32', label: '1/32', marks: 3, style: alphaTab.model.TremoloPickingStyle.Default },
  { id: 'buzz', label: 'Buzz', marks: 1, style: alphaTab.model.TremoloPickingStyle.BuzzRoll }
];

const interpolateWhammyAtOffset = (
  points: ReadonlyArray<{ offset: number; value: number }>,
  targetOffset: number
): number => {
  if (points.length === 0) return 0;
  const exact = points.find(p => p.offset === targetOffset);
  if (exact) return Math.max(WHAMMY_MIN_VALUE, Math.min(WHAMMY_MAX_VALUE, exact.value));

  const sorted = [...points].sort((a, b) => a.offset - b.offset);
  if (targetOffset <= sorted[0].offset) {
    return Math.max(WHAMMY_MIN_VALUE, Math.min(WHAMMY_MAX_VALUE, sorted[0].value));
  }
  if (targetOffset >= sorted[sorted.length - 1].offset) {
    return Math.max(WHAMMY_MIN_VALUE, Math.min(WHAMMY_MAX_VALUE, sorted[sorted.length - 1].value));
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const left = sorted[i];
    const right = sorted[i + 1];
    if (targetOffset >= left.offset && targetOffset <= right.offset) {
      const span = Math.max(1, right.offset - left.offset);
      const ratio = (targetOffset - left.offset) / span;
      const interp = Math.round(left.value + (right.value - left.value) * ratio);
      return Math.max(WHAMMY_MIN_VALUE, Math.min(WHAMMY_MAX_VALUE, interp));
    }
  }
  return 0;
};

export const BeatExpressionEditor = memo(({
  expression,
  onChangeDynamics,
  onChangeCrescendo,
  onChangeBrush,
  onChangePickStroke,
  onChangeTremolo,
  onApplyWhammyPreset,
  onApplyCustomWhammyPoints,
  onClearWhammy
}: BeatExpressionEditorProps) => {
  const uid = useId();

  const hasWhammy =
    expression.isStringed &&
    !expression.isRest &&
    (expression.whammyBarType !== alphaTab.model.WhammyType.None ||
      expression.whammyBarPoints.length > 0);

  const sampledWhammy = useMemo(() => {
    if (!hasWhammy) {
      return WHAMMY_COLUMNS.map(offset => ({ offset, value: 0 }));
    }
    return WHAMMY_COLUMNS.map(offset => ({
      offset,
      value: interpolateWhammyAtOffset(expression.whammyBarPoints, offset)
    }));
  }, [hasWhammy, expression.whammyBarPoints]);

  const handleWhammyColumnChange = (colIndex: number, nextQuarterTones: number) => {
    const nextPoints = sampledWhammy.map((pt, idx) =>
      idx === colIndex ? { offset: pt.offset, value: nextQuarterTones } : pt
    );
    onApplyCustomWhammyPoints(nextPoints);
  };

  // SVG polyline geometry matching TechniqueDetailEditor bend curve
  const chartLeft = 26;
  const chartRight = 170;
  const chartTop = 8;
  const chartBottom = 66;
  const colX = (idx: number) => chartLeft + (idx / (WHAMMY_COLUMNS.length - 1)) * (chartRight - chartLeft);
  const valY = (v: number) =>
    chartBottom - ((v - WHAMMY_MIN_VALUE) / (WHAMMY_MAX_VALUE - WHAMMY_MIN_VALUE)) * (chartBottom - chartTop);
  const polylinePoints = sampledWhammy
    .map((pt, idx) => `${colX(idx).toFixed(1)},${valY(pt.value).toFixed(1)}`)
    .join(' ');

  return (
    <div className="beat-expression-stack">
      {/* Dynamics */}
      <div className="edit-subsection">
        <span className="edit-subsection-label">Dynamics</span>
        <div className="dynamics-grid" role="group" aria-label="Beat dynamics">
          {DYNAMIC_OPTIONS.map(opt => {
            const active = expression.dynamics === opt.value;
            return (
              <button
                key={opt.label}
                type="button"
                className={active ? 'active' : ''}
                aria-pressed={active}
                title={opt.title}
                onClick={() => onChangeDynamics(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Hairpin / Crescendo */}
      <div className="edit-subsection">
        <span className="edit-subsection-label">Hairpin</span>
        <div className="break-action-row" role="group" aria-label="Crescendo and decrescendo">
          <button
            type="button"
            className={expression.crescendo === alphaTab.model.CrescendoType.None ? 'active' : ''}
            aria-pressed={expression.crescendo === alphaTab.model.CrescendoType.None}
            onClick={() => onChangeCrescendo(alphaTab.model.CrescendoType.None)}
          >
            None
          </button>
          <button
            type="button"
            className={expression.crescendo === alphaTab.model.CrescendoType.Crescendo ? 'active' : ''}
            aria-pressed={expression.crescendo === alphaTab.model.CrescendoType.Crescendo}
            onClick={() => onChangeCrescendo(alphaTab.model.CrescendoType.Crescendo)}
          >
            Cresc. &lt;
          </button>
          <button
            type="button"
            className={expression.crescendo === alphaTab.model.CrescendoType.Decrescendo ? 'active' : ''}
            aria-pressed={expression.crescendo === alphaTab.model.CrescendoType.Decrescendo}
            onClick={() => onChangeCrescendo(alphaTab.model.CrescendoType.Decrescendo)}
          >
            Decresc. &gt;
          </button>
        </div>
      </div>

      {/* Brush / Arpeggio */}
      {!expression.isPercussion && !expression.isRest && (
        <div className="edit-subsection">
          <span className="edit-subsection-label">Brush / Arpeggio</span>
          <div className="expression-chip-row" role="group" aria-label="Brush and arpeggio">
            {BRUSH_OPTIONS.map(opt => {
              const active = expression.brushType === opt.type;
              return (
                <button
                  key={opt.label}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  title={opt.title}
                  onClick={() => onChangeBrush(opt.type)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Pick Stroke */}
      {expression.isStringed && !expression.isRest && (
        <div className="edit-subsection">
          <span className="edit-subsection-label">Pick Stroke</span>
          <div className="break-action-row" role="group" aria-label="Pick stroke direction">
            <button
              type="button"
              className={expression.pickStroke === alphaTab.model.PickStroke.None ? 'active' : ''}
              aria-pressed={expression.pickStroke === alphaTab.model.PickStroke.None}
              onClick={() => onChangePickStroke(alphaTab.model.PickStroke.None)}
            >
              Off
            </button>
            <button
              type="button"
              className={expression.pickStroke === alphaTab.model.PickStroke.Down ? 'active' : ''}
              aria-pressed={expression.pickStroke === alphaTab.model.PickStroke.Down}
              onClick={() => onChangePickStroke(alphaTab.model.PickStroke.Down)}
            >
              Down ⊓
            </button>
            <button
              type="button"
              className={expression.pickStroke === alphaTab.model.PickStroke.Up ? 'active' : ''}
              aria-pressed={expression.pickStroke === alphaTab.model.PickStroke.Up}
              onClick={() => onChangePickStroke(alphaTab.model.PickStroke.Up)}
            >
              Up ∨
            </button>
          </div>
        </div>
      )}

      {/* Tremolo Picking */}
      {!expression.isRest && (
        <div className="edit-subsection">
          <span className="edit-subsection-label">Tremolo Picking</span>
          <div className="expression-chip-row" role="group" aria-label="Tremolo picking">
            {TREMOLO_OPTIONS.map(opt => {
              const active =
                opt.marks === 0
                  ? expression.tremoloMarks === 0
                  : expression.tremoloMarks === opt.marks && expression.tremoloStyle === opt.style;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => onChangeTremolo(opt.marks, opt.style)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Whammy Bar */}
      {expression.isStringed && !expression.isRest && (
        <div className="technique-subcard whammy-subcard">
          <span className="edit-subsection-label">Whammy Bar</span>
          <div className="bend-preset-grid" role="group" aria-label="Whammy bar presets">
            <button
              type="button"
              className={!hasWhammy ? 'active' : ''}
              aria-pressed={!hasWhammy}
              onClick={onClearWhammy}
            >
              Off
            </button>
            {WHAMMY_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyWhammyPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {hasWhammy && (
            <div className="bend-curve-editor whammy-curve-editor">
              <svg
                className="bend-curve-svg"
                viewBox="0 0 180 76"
                role="img"
                aria-label="Whammy bar pitch curve across beat duration"
              >
                <title>Whammy bar curve (-2 to +1 steps)</title>
                {[-8, -4, 0, 4].map(level => {
                  const y = valY(level);
                  const label = level === 0 ? '0' : level > 0 ? `+${level / 4}` : `${level / 4}`;
                  return (
                    <g key={`wlvl-${level}`}>
                      <line
                        x1={chartLeft}
                        x2={chartRight}
                        y1={y}
                        y2={y}
                        className={level === 0 ? 'whammy-zero-line' : 'bend-grid-line'}
                      />
                      <text x={chartLeft - 4} y={y + 3} textAnchor="end" className="bend-grid-label">
                        {label}
                      </text>
                    </g>
                  );
                })}
                <polyline points={polylinePoints} className="bend-curve-line" />
                {sampledWhammy.map((pt, idx) => (
                  <circle
                    key={`wpt-${pt.offset}`}
                    cx={colX(idx)}
                    cy={valY(pt.value)}
                    r={3.5}
                    className="bend-curve-dot"
                  />
                ))}
              </svg>
              <div className="bend-point-controls">
                {sampledWhammy.map((pt, idx) => (
                  <div key={`wctl-${pt.offset}`} className="bend-point-select">
                    <label htmlFor={`${uid}-w-${idx}`}>{Math.round((pt.offset / 60) * 100)}%</label>
                    <StudioSelect
                      id={`${uid}-w-${idx}`}
                      size="compact"
                      className="studio-select-mini"
                      minMenuWidth={78}
                      value={String(pt.value)}
                      ariaLabel={`Whammy point ${idx + 1} pitch`}
                      options={WHAMMY_STEP_SELECT_OPTIONS}
                      onChange={(next) => handleWhammyColumnChange(idx, parseInt(next, 10) || 0)}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

BeatExpressionEditor.displayName = 'BeatExpressionEditor';

export default BeatExpressionEditor;

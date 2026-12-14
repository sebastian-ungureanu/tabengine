import { memo } from 'react';
import type { ChordDiagramShape } from '../utils/chordShapes';

export interface ChordDiagramProps {
  shape: ChordDiagramShape;
  className?: string;
}

const FRET_ROWS = 4;

const describeVoicing = (shape: ChordDiagramShape): string => {
  const parts = shape.fretsLowToHigh.map(fret => (fret < 0 ? 'X' : String(fret)));
  return `${shape.name} chord diagram (${parts.join('-')})`;
};

export const ChordDiagram = memo(({ shape, className }: ChordDiagramProps) => {
  const stringCount = Math.max(4, shape.fretsLowToHigh.length);
  const positiveFrets = shape.fretsLowToHigh.filter(f => f > 0);
  const maxRelFret = positiveFrets.length > 0
    ? Math.max(...positiveFrets.map(f => f - shape.firstFret + 1))
    : 1;
  const rows = Math.max(FRET_ROWS, Math.min(5, maxRelFret));

  const gridLeft = shape.firstFret > 1 ? 26 : 18;
  const gridRight = 104;
  const gridTop = 24;
  const rowHeight = 14;
  const gridBottom = gridTop + rows * rowHeight;
  const stringStep = (gridRight - gridLeft) / (stringCount - 1);
  const svgHeight = gridBottom + 10;

  return (
    <svg
      className={className ? `chord-diagram-svg ${className}` : 'chord-diagram-svg'}
      viewBox={`0 0 120 ${svgHeight}`}
      role="img"
      aria-label={describeVoicing(shape)}
    >
      <title>{describeVoicing(shape)}</title>

      {/* Open / Muted markers above nut */}
      {shape.fretsLowToHigh.map((fret, index) => {
        const cx = gridLeft + index * stringStep;
        if (fret < 0) {
          return (
            <g
              key={`marker-${index}`}
              className="chord-diagram-muted"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            >
              <line x1={cx - 2.6} y1={11.4} x2={cx + 2.6} y2={16.6} />
              <line x1={cx + 2.6} y1={11.4} x2={cx - 2.6} y2={16.6} />
            </g>
          );
        }
        if (fret === 0) {
          return (
            <circle
              key={`marker-${index}`}
              className="chord-diagram-open"
              cx={cx}
              cy={14}
              r={2.8}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
          );
        }
        return null;
      })}

      {/* Nut or starting fret label */}
      {shape.firstFret <= 1 ? (
        <rect
          className="chord-diagram-nut"
          x={gridLeft - 1}
          y={gridTop - 2.5}
          width={gridRight - gridLeft + 2}
          height={3.5}
          rx={1.2}
        />
      ) : (
        <>
          <line
            className="chord-diagram-fret-line"
            x1={gridLeft}
            y1={gridTop}
            x2={gridRight}
            y2={gridTop}
            strokeWidth="1.4"
          />
          <text
            className="chord-diagram-fret-label"
            x={gridLeft - 5}
            y={gridTop + rowHeight * 0.68}
            textAnchor="end"
          >
            {shape.firstFret}fr
          </text>
        </>
      )}

      {/* Horizontal fret lines */}
      {Array.from({ length: rows }, (_, r) => {
        const y = gridTop + (r + 1) * rowHeight;
        return (
          <line
            key={`fret-${r}`}
            className="chord-diagram-fret-line"
            x1={gridLeft}
            y1={y}
            x2={gridRight}
            y2={y}
            strokeWidth="1"
          />
        );
      })}

      {/* Vertical string lines */}
      {Array.from({ length: stringCount }, (_, s) => {
        const x = gridLeft + s * stringStep;
        return (
          <line
            key={`string-${s}`}
            className="chord-diagram-string-line"
            x1={x}
            y1={gridTop}
            x2={x}
            y2={gridBottom}
            strokeWidth="1.15"
          />
        );
      })}

      {/* Barre pills */}
      {shape.barres.map((barre, index) => {
        const relRow = barre.fret - shape.firstFret;
        if (relRow < 0 || relRow >= rows) return null;
        const x1 = gridLeft + Math.max(0, barre.fromIndex) * stringStep;
        const x2 = gridLeft + Math.min(stringCount - 1, barre.toIndex) * stringStep;
        const cy = gridTop + relRow * rowHeight + rowHeight / 2;
        return (
          <rect
            key={`barre-${index}`}
            className="chord-diagram-barre"
            x={x1 - 4}
            y={cy - 4}
            width={Math.max(8, x2 - x1 + 8)}
            height={8}
            rx={4}
          />
        );
      })}

      {/* Individual finger dots */}
      {shape.fretsLowToHigh.map((fret, index) => {
        if (fret <= 0) return null;
        const relRow = fret - shape.firstFret;
        if (relRow < 0 || relRow >= rows) return null;
        const isCoveredByBarre = shape.barres.some(
          b => b.fret === fret && index >= b.fromIndex && index <= b.toIndex
        );
        if (isCoveredByBarre) return null;
        const cx = gridLeft + index * stringStep;
        const cy = gridTop + relRow * rowHeight + rowHeight / 2;
        return (
          <circle
            key={`dot-${index}`}
            className="chord-diagram-dot"
            cx={cx}
            cy={cy}
            r={4.5}
          />
        );
      })}
    </svg>
  );
});

ChordDiagram.displayName = 'ChordDiagram';

export default ChordDiagram;

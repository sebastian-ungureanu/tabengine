import { memo, useEffect, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import {
  findDrumNoteOnBeat,
  STANDARD_DRUM_PADS,
  type DrumPadDefinition
} from '../utils/scoreEditing';

export interface NonStringNoteEditorProps {
  beat: alphaTab.model.Beat;
  isPercussion: boolean;
  scoreEditRevision: number;
  onToggleDrumPad: (pad: DrumPadDefinition) => void;
  onTogglePitchedNote: (octave: number, tone: number) => void;
  onStepBeat: (direction: -1 | 1) => void;
}

const CHROMATIC_KEYS: ReadonlyArray<{ tone: number; name: string; isBlack: boolean }> = [
  { tone: 0, name: 'C', isBlack: false },
  { tone: 1, name: 'C#', isBlack: true },
  { tone: 2, name: 'D', isBlack: false },
  { tone: 3, name: 'D#', isBlack: true },
  { tone: 4, name: 'E', isBlack: false },
  { tone: 5, name: 'F', isBlack: false },
  { tone: 6, name: 'F#', isBlack: true },
  { tone: 7, name: 'G', isBlack: false },
  { tone: 8, name: 'G#', isBlack: true },
  { tone: 9, name: 'A', isBlack: false },
  { tone: 10, name: 'A#', isBlack: true },
  { tone: 11, name: 'B', isBlack: false }
];

const DRUM_PADS_DRUMS = STANDARD_DRUM_PADS.filter(p => p.group === 'Drums');
const DRUM_PADS_CYMBALS = STANDARD_DRUM_PADS.filter(p => p.group === 'Cymbals');

export const NonStringNoteEditor = memo(({
  beat,
  isPercussion,
  scoreEditRevision,
  onToggleDrumPad,
  onTogglePitchedNote,
  onStepBeat
}: NonStringNoteEditorProps) => {
  void scoreEditRevision;

  const firstPitchedOctave = !isPercussion && beat.notes.length > 0 && Number.isFinite(beat.notes[0].octave)
    ? beat.notes[0].octave
    : 5; // In alphaTab, MIDI 60 (Middle C / C4) has octave = Math.floor(60 / 12) = 5

  const [activeOctave, setActiveOctave] = useState<number>(firstPitchedOctave);

  useEffect(() => {
    if (!isPercussion && beat.notes.length > 0 && Number.isFinite(beat.notes[0].octave)) {
      setActiveOctave(beat.notes[0].octave);
    }
  }, [beat, isPercussion]);

  const beatNavHeader = (
    <div className="beat-step-nav">
      <button
        type="button"
        onClick={() => onStepBeat(-1)}
        aria-label="Previous beat"
      >
        ‹ Prev Beat
      </button>
      <span>Beat {beat.index + 1}</span>
      <button
        type="button"
        onClick={() => onStepBeat(1)}
        aria-label="Next beat"
      >
        Next Beat ›
      </button>
    </div>
  );

  if (isPercussion) {
    return (
      <div className="non-string-editor">
        {beatNavHeader}

        <div className="edit-subsection">
          <span className="edit-subsection-label">Drums</span>
          <div className="drum-pad-grid" role="group" aria-label="Drum pads">
            {DRUM_PADS_DRUMS.map(pad => {
              const active = Boolean(findDrumNoteOnBeat(beat, pad));
              return (
                <button
                  key={pad.id}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  title={pad.label}
                  onClick={() => onToggleDrumPad(pad)}
                >
                  {pad.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="edit-subsection">
          <span className="edit-subsection-label">Cymbals & Hi-Hat</span>
          <div className="drum-pad-grid" role="group" aria-label="Cymbal pads">
            {DRUM_PADS_CYMBALS.map(pad => {
              const active = Boolean(findDrumNoteOnBeat(beat, pad));
              return (
                <button
                  key={pad.id}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  title={pad.label}
                  onClick={() => onToggleDrumPad(pad)}
                >
                  {pad.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Pitched non-stringed staff (Piano, Synth, Strings, Winds, Vocals)
  // Note: alphaTab stores Note.octave such that MIDI = octave * 12 + tone (so C4 = MIDI 60 -> octave 5, displayOctave = octave - 1 = 4)
  const displayOctave = activeOctave - 1;
  const activeNotesList = beat.notes
    .filter(n => Number.isFinite(n.octave) && Number.isFinite(n.tone))
    .map(n => ({
      octave: n.octave,
      tone: n.tone,
      label: `${CHROMATIC_KEYS[((n.tone % 12) + 12) % 12]?.name ?? 'C'}${n.octave - 1}`
    }))
    .sort((a, b) => (a.octave * 12 + a.tone) - (b.octave * 12 + b.tone));

  return (
    <div className="non-string-editor">
      {beatNavHeader}

      <div className="piano-octave-bar">
        <span>Octave</span>
        <div className="piano-octave-controls">
          <button
            type="button"
            disabled={activeOctave <= 2}
            onClick={() => setActiveOctave(o => Math.max(2, o - 1))}
            aria-label="Decrease octave"
          >
            -
          </button>
          <strong>C{displayOctave}–B{displayOctave}</strong>
          <button
            type="button"
            disabled={activeOctave >= 8}
            onClick={() => setActiveOctave(o => Math.min(8, o + 1))}
            aria-label="Increase octave"
          >
            +
          </button>
        </div>
      </div>

      <div className="mini-piano-grid" role="group" aria-label={`Piano keys octave ${displayOctave}`}>
        {CHROMATIC_KEYS.map(key => {
          const active = beat.notes.some(n => n.octave === activeOctave && n.tone === key.tone);
          const fullLabel = `${key.name}${displayOctave}`;
          return (
            <button
              key={key.tone}
              type="button"
              className={[
                'mini-piano-key',
                key.isBlack ? 'black-key' : 'white-key',
                active ? 'active' : ''
              ].filter(Boolean).join(' ')}
              aria-pressed={active}
              onClick={() => onTogglePitchedNote(activeOctave, key.tone)}
            >
              {fullLabel}
            </button>
          );
        })}
      </div>

      {activeNotesList.length > 0 && (
        <div className="active-pitched-chips" role="group" aria-label="Notes on selected beat">
          {activeNotesList.map(item => (
            <button
              key={`${item.octave}:${item.tone}`}
              type="button"
              className="pitched-note-chip"
              onClick={() => onTogglePitchedNote(item.octave, item.tone)}
              aria-label={`Remove ${item.label}`}
            >
              {item.label} ×
            </button>
          ))}
        </div>
      )}
    </div>
  );
});

NonStringNoteEditor.displayName = 'NonStringNoteEditor';

export default NonStringNoteEditor;

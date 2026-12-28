import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import InstrumentIcon from './InstrumentIcon';
import { StudioSelect, type StudioSelectGroup, type StudioSelectOption } from './StudioSelect';
import type { BlankScoreOptions } from '../utils/createBlankScore';
import {
  DEFAULT_TRACK_INSTRUMENT_ID,
  getTrackInstrumentPresetById,
  TRACK_INSTRUMENT_GROUPS
} from '../utils/instruments';
import { KEY_SIGNATURE_OPTIONS } from '../utils/scoreEditing';

export interface NewSongDialogProps {
  isOpen: boolean;
  defaultInstrumentId?: string;
  onClose: () => void;
  onCreate: (options: Omit<BlankScoreOptions, 'showStandardNotation' | 'showTablature'>) => void;
}

const TIME_SIG_PRESETS: ReadonlyArray<{ num: number; den: number; label: string }> = [
  { num: 4, den: 4, label: '4/4' },
  { num: 3, den: 4, label: '3/4' },
  { num: 6, den: 8, label: '6/8' },
  { num: 2, den: 4, label: '2/4' },
  { num: 5, den: 4, label: '5/4' },
  { num: 7, den: 8, label: '7/8' },
  { num: 12, den: 8, label: '12/8' }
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

const STARTER_INSTRUMENT_GROUPS: readonly StudioSelectGroup[] = TRACK_INSTRUMENT_GROUPS.map(
  ({ group, instruments }) => ({
    label: group,
    options: instruments.map(instrument => ({
      value: instrument.id,
      label: instrument.label,
      description: instrument.summary
    }))
  })
);

export const NewSongDialog = memo(({
  isOpen,
  defaultInstrumentId = DEFAULT_TRACK_INSTRUMENT_ID,
  onClose,
  onCreate
}: NewSongDialogProps) => {
  const uid = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [title, setTitle] = useState('Untitled Song');
  const [artist, setArtist] = useState('');
  const [tempo, setTempo] = useState('120');
  const [barCount, setBarCount] = useState('8');
  const [timeSigNum, setTimeSigNum] = useState(4);
  const [timeSigDen, setTimeSigDen] = useState(4);
  const [keySignature, setKeySignature] = useState<alphaTab.model.KeySignature>(alphaTab.model.KeySignature.C);
  const [keySignatureType, setKeySignatureType] = useState<alphaTab.model.KeySignatureType>(alphaTab.model.KeySignatureType.Major);
  const [instrumentId, setInstrumentId] = useState(defaultInstrumentId);
  const [trackName, setTrackName] = useState('');
  const [isTrackNameCustomized, setIsTrackNameCustomized] = useState(false);

  const selectedPreset =
    getTrackInstrumentPresetById(instrumentId) ??
    getTrackInstrumentPresetById(DEFAULT_TRACK_INSTRUMENT_ID)!;

  const keySignatureSelectOptions = useMemo<StudioSelectOption[]>(() => (
    KEY_SIGNATURE_OPTIONS.map(opt => ({
      value: String(opt.value),
      label: keySignatureType === alphaTab.model.KeySignatureType.Minor ? opt.minorLabel : opt.majorLabel,
      description: opt.signsLabel
    }))
  ), [keySignatureType]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      const preset =
        getTrackInstrumentPresetById(defaultInstrumentId) ??
        getTrackInstrumentPresetById(DEFAULT_TRACK_INSTRUMENT_ID)!;
      setTitle('Untitled Song');
      setArtist('');
      setTempo('120');
      setBarCount('8');
      setTimeSigNum(4);
      setTimeSigDen(4);
      setKeySignature(alphaTab.model.KeySignature.C);
      setKeySignatureType(alphaTab.model.KeySignatureType.Major);
      setInstrumentId(preset.id);
      setTrackName(preset.defaultName);
      setIsTrackNameCustomized(false);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, defaultInstrumentId]);

  const handleInstrumentChange = (nextId: string) => {
    setInstrumentId(nextId);
    if (!isTrackNameCustomized) {
      const nextPreset = getTrackInstrumentPresetById(nextId);
      if (nextPreset) {
        setTrackName(nextPreset.defaultName);
      }
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedTempo = Math.max(30, Math.min(240, parseInt(tempo, 10) || 120));
    const parsedBars = Math.max(1, Math.min(128, parseInt(barCount, 10) || 8));

    onCreate({
      title: title.trim() || 'Untitled Song',
      artist: artist.trim(),
      tempo: parsedTempo,
      barCount: parsedBars,
      timeSignatureNumerator: timeSigNum,
      timeSignatureDenominator: timeSigDen,
      keySignature,
      keySignatureType,
      instrumentId: selectedPreset.id,
      trackName: trackName.trim() || selectedPreset.defaultName
    });
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog new-song-dialog"
      aria-labelledby={`${uid}-title`}
      onClose={onClose}
    >
      <h1 id={`${uid}-title`}>Create New Blank Song</h1>
      <form className="new-song-form" onSubmit={handleSubmit}>
        <div className="new-song-grid">
          <label className="add-track-field" htmlFor={`${uid}-song-title`}>
            <span>Title</span>
            <input
              id={`${uid}-song-title`}
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Untitled Song"
              maxLength={120}
              autoFocus
            />
          </label>
          <label className="add-track-field" htmlFor={`${uid}-song-artist`}>
            <span>Artist</span>
            <input
              id={`${uid}-song-artist`}
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="Optional"
              maxLength={120}
            />
          </label>
          <label className="add-track-field" htmlFor={`${uid}-song-tempo`}>
            <span>Tempo (BPM)</span>
            <input
              id={`${uid}-song-tempo`}
              type="number"
              min={30}
              max={240}
              value={tempo}
              onChange={(e) => setTempo(e.target.value)}
            />
          </label>
          <label className="add-track-field" htmlFor={`${uid}-song-bars`}>
            <span>Initial Bars</span>
            <input
              id={`${uid}-song-bars`}
              type="number"
              min={1}
              max={128}
              value={barCount}
              onChange={(e) => setBarCount(e.target.value)}
            />
          </label>
        </div>

        <div className="add-track-field">
          <span>Time Signature</span>
          <div className="time-sig-chip-grid" role="group" aria-label="Time signature presets">
            {TIME_SIG_PRESETS.map(preset => {
              const active = timeSigNum === preset.num && timeSigDen === preset.den;
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={active ? 'active' : ''}
                  aria-pressed={active}
                  onClick={() => {
                    setTimeSigNum(preset.num);
                    setTimeSigDen(preset.den);
                  }}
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
              value={String(timeSigNum)}
              ariaLabel="Beats per bar"
              options={BEAT_COUNT_OPTIONS}
              onChange={(next) => setTimeSigNum(parseInt(next, 10) || 4)}
            />
            <span aria-hidden="true">/</span>
            <label htmlFor={`${uid}-ts-den`} className="visually-hidden">Beat note value</label>
            <StudioSelect
              id={`${uid}-ts-den`}
              size="compact"
              minMenuWidth={72}
              value={String(timeSigDen)}
              ariaLabel="Beat note value"
              options={DENOMINATOR_SELECT_OPTIONS}
              onChange={(next) => setTimeSigDen(parseInt(next, 10) || 4)}
            />
          </div>
        </div>

        <div className="add-track-field">
          <label htmlFor={`${uid}-key-sig`}>Key Signature</label>
          <div className="key-sig-row">
            <StudioSelect
              id={`${uid}-key-sig`}
              size="compact"
              minMenuWidth={190}
              value={String(keySignature)}
              ariaLabel="Key signature"
              options={keySignatureSelectOptions}
              onChange={(next) => setKeySignature(parseInt(next, 10) as alphaTab.model.KeySignature)}
            />
            <div className="key-mode-toggle" role="group" aria-label="Key mode">
              <button
                type="button"
                className={keySignatureType === alphaTab.model.KeySignatureType.Major ? 'active' : ''}
                aria-pressed={keySignatureType === alphaTab.model.KeySignatureType.Major}
                onClick={() => setKeySignatureType(alphaTab.model.KeySignatureType.Major)}
              >
                Maj
              </button>
              <button
                type="button"
                className={keySignatureType === alphaTab.model.KeySignatureType.Minor ? 'active' : ''}
                aria-pressed={keySignatureType === alphaTab.model.KeySignatureType.Minor}
                onClick={() => setKeySignatureType(alphaTab.model.KeySignatureType.Minor)}
              >
                Min
              </button>
            </div>
          </div>
        </div>

        <div className="add-track-preview">
          <InstrumentIcon preset={selectedPreset} className="instrument-icon" />
          <div className="add-track-preview-meta">
            <strong>{selectedPreset.label}</strong>
            <small>{selectedPreset.summary}</small>
          </div>
        </div>

        <div className="new-song-grid">
          <div className="add-track-field">
            <label htmlFor={`${uid}-instrument`}>Starter Instrument</label>
            <StudioSelect
              id={`${uid}-instrument`}
              value={instrumentId}
              ariaLabel="Starter Instrument"
              minMenuWidth={240}
              groups={STARTER_INSTRUMENT_GROUPS}
              onChange={handleInstrumentChange}
            />
          </div>
          <label className="add-track-field" htmlFor={`${uid}-track-name`}>
            <span>Track Name</span>
            <input
              id={`${uid}-track-name`}
              type="text"
              value={trackName}
              onChange={(e) => {
                setTrackName(e.target.value);
                setIsTrackNameCustomized(true);
              }}
              placeholder={selectedPreset.defaultName}
              maxLength={64}
            />
          </label>
        </div>

        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="confirm-dialog-cancel"
            onClick={onClose}
          >
            Cancel
          </button>
          <button type="submit" className="confirm-dialog-primary">
            Create Song
          </button>
        </div>
      </form>
    </dialog>
  );
});

NewSongDialog.displayName = 'NewSongDialog';

export default NewSongDialog;

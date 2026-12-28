import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type * as alphaTab from '@coderline/alphatab';
import { StudioSelect, type StudioSelectOption } from './StudioSelect';
import {
  detectPitchYin,
  findClosestStringTarget,
  frequencyToPitchInfo,
  midiToFrequency,
  midiToNoteLabel,
  type PitchInfo
} from '../utils/pitchDetection';

export interface TunerDialogProps {
  isOpen: boolean;
  activeTrack: alphaTab.model.Track | null;
  globalTransposeSemitones: number;
  onRequestPausePlayback: () => void;
  onClose: () => void;
}

const REFERENCE_A4_OPTIONS = [432, 440, 442, 444] as const;

const REFERENCE_A4_SELECT_OPTIONS: readonly StudioSelectOption[] = REFERENCE_A4_OPTIONS.map(hz => ({
  value: String(hz),
  label: `${hz} Hz`
}));
const DEFAULT_GUITAR_TUNING_LOW_TO_HIGH = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
const MEDIAN_WINDOW_SIZE = 5;

const computeMedian = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
};

export const TunerDialog = memo(({
  isOpen,
  activeTrack,
  globalTransposeSemitones,
  onRequestPausePlayback,
  onClose
}: TunerDialogProps) => {
  const uid = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const audioContextRef = useRef<AudioContext | null>(null);
  const toneContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const recentFreqsRef = useRef<number[]>([]);
  const lastUiUpdateRef = useRef<number>(0);

  const [isListening, setIsListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [referenceA4, setReferenceA4] = useState<number>(440);
  const [applyCapoAndTranspose, setApplyCapoAndTranspose] = useState(true);
  const [pitchInfo, setPitchInfo] = useState<PitchInfo | null>(null);
  const [inputLevel, setInputLevel] = useState(0);
  const [activeToneIndex, setActiveToneIndex] = useState<number | null>(null);
  const toneStopTimerRef = useRef<number | null>(null);

  const staff = activeTrack?.staves[0] ?? null;
  const isNativeStringed = Boolean(
    staff && staff.isStringed && !staff.isPercussion && staff.tuning.length > 0
  );
  const capo = isNativeStringed && staff ? staff.capo : 0;

  const stringTargets = useMemo(() => {
    const rawLowToHigh = isNativeStringed && staff
      ? [...staff.tuning].reverse()
      : DEFAULT_GUITAR_TUNING_LOW_TO_HIGH;
    const semitoneOffset = applyCapoAndTranspose ? capo + globalTransposeSemitones : 0;

    return rawLowToHigh.map((baseMidi, idx) => {
      const midi = baseMidi + semitoneOffset;
      return {
        index: idx,
        stringNumber: rawLowToHigh.length - idx,
        midi,
        noteLabel: midiToNoteLabel(midi),
        frequency: midiToFrequency(midi, referenceA4)
      };
    });
  }, [isNativeStringed, staff, applyCapoAndTranspose, capo, globalTransposeSemitones, referenceA4]);

  const stopMicrophone = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    recentFreqsRef.current = [];
    setIsListening(false);
    setInputLevel(0);
    setPitchInfo(null);
  }, []);

  const stopReferenceTone = useCallback(() => {
    if (toneStopTimerRef.current !== null) {
      window.clearTimeout(toneStopTimerRef.current);
      toneStopTimerRef.current = null;
    }
    if (toneContextRef.current) {
      toneContextRef.current.close().catch(() => {});
      toneContextRef.current = null;
    }
    setActiveToneIndex(null);
  }, []);

  const startMicrophone = useCallback(async () => {
    setMicError(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setMicError('Microphone access is not available in this browser or context.');
      return;
    }

    onRequestPausePlayback();
    stopMicrophone();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioContext = new AudioCtx();
      await audioContext.resume().catch(() => {});

      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;
      source.connect(analyser);

      streamRef.current = stream;
      audioContextRef.current = audioContext;
      recentFreqsRef.current = [];
      setIsListening(true);

      const sampleBuffer = new Float32Array(analyser.fftSize);
      const sampleRate = audioContext.sampleRate;

      const tick = (now: number) => {
        if (!streamRef.current || !audioContextRef.current) return;
        analyser.getFloatTimeDomainData(sampleBuffer);

        const detected = detectPitchYin(sampleBuffer, sampleRate, 30, 1400);
        if (detected) {
          const buf = recentFreqsRef.current;
          buf.push(detected.frequency);
          if (buf.length > MEDIAN_WINDOW_SIZE) {
            buf.shift();
          }

          if (now - lastUiUpdateRef.current >= 50) {
            lastUiUpdateRef.current = now;
            const smoothedFreq = computeMedian(buf);
            setPitchInfo(frequencyToPitchInfo(smoothedFreq, referenceA4));
            setInputLevel(Math.min(1, detected.rms * 6));
          }
        } else if (now - lastUiUpdateRef.current >= 90) {
          lastUiUpdateRef.current = now;
          let sumSq = 0;
          for (let i = 0; i < sampleBuffer.length; i += 4) {
            sumSq += sampleBuffer[i] * sampleBuffer[i];
          }
          const rms = Math.sqrt(sumSq / (sampleBuffer.length / 4));
          setInputLevel(Math.min(1, rms * 6));
          if (rms < 0.008) {
            recentFreqsRef.current = [];
          }
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    } catch (error) {
      stopMicrophone();
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')) {
        setMicError('Microphone permission was denied. Allow mic access to use live tuning, or click a string below to hear a reference tone.');
      } else {
        setMicError('Could not access the microphone. Check your input device or click a string below for a reference tone.');
      }
    }
  }, [onRequestPausePlayback, stopMicrophone, referenceA4]);

  const playReferenceTone = useCallback((targetIndex: number, frequency: number) => {
    stopReferenceTone();
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const oscMain = ctx.createOscillator();
      oscMain.type = 'triangle';
      oscMain.frequency.setValueAtTime(frequency, now);

      const oscHarm = ctx.createOscillator();
      oscHarm.type = 'sine';
      oscHarm.frequency.setValueAtTime(frequency * 2, now);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.18, now);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0.001, now);
      masterGain.gain.exponentialRampToValueAtTime(0.28, now + 0.02);
      masterGain.gain.exponentialRampToValueAtTime(0.001, now + 1.85);

      oscMain.connect(masterGain);
      oscHarm.connect(harmGain);
      harmGain.connect(masterGain);
      masterGain.connect(ctx.destination);

      oscMain.start(now);
      oscHarm.start(now);
      oscMain.stop(now + 1.9);
      oscHarm.stop(now + 1.9);

      toneContextRef.current = ctx;
      setActiveToneIndex(targetIndex);
      toneStopTimerRef.current = window.setTimeout(() => {
        stopReferenceTone();
      }, 1950);
    } catch {
      stopReferenceTone();
    }
  }, [stopReferenceTone]);

  // Sync dialog open/close and guarantee full mic/audio cleanup
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setMicError(null);
      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      stopMicrophone();
      stopReferenceTone();
      if (dialog.open) {
        dialog.close();
      }
    }
  }, [isOpen, stopMicrophone, stopReferenceTone]);

  // Update active detection ref-pitch calculation when A4 changes while listening
  useEffect(() => {
    if (isListening) {
      void startMicrophone();
    }
    // Only restart if user explicitly changes referenceA4 while listening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referenceA4]);

  useEffect(() => {
    return () => {
      stopMicrophone();
      stopReferenceTone();
    };
  }, [stopMicrophone, stopReferenceTone]);

  const closestString = useMemo(() => {
    if (!pitchInfo) return null;
    return findClosestStringTarget(
      pitchInfo.frequency,
      stringTargets.map(t => t.midi),
      referenceA4
    );
  }, [pitchInfo, stringTargets, referenceA4]);

  const clampedCents = pitchInfo ? Math.max(-50, Math.min(50, pitchInfo.cents)) : 0;
  const absCents = pitchInfo ? Math.abs(pitchInfo.cents) : 0;
  const tuneState = !pitchInfo
    ? 'idle'
    : absCents <= 5
      ? 'in-tune'
      : absCents <= 15
        ? 'close'
        : 'off';

  const statusText = !isListening
    ? 'Mic stopped — click Start or play a string tone'
    : !pitchInfo
      ? 'Play a single note near your microphone…'
      : tuneState === 'in-tune'
        ? 'In Tune'
        : pitchInfo.cents < 0
          ? 'Flat — tune up ↑'
          : 'Sharp — tune down ↓';

  const needleLeftPct = 50 + (clampedCents / 50) * 46;

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog tuner-dialog"
      aria-labelledby={`${uid}-title`}
      onClose={() => {
        stopMicrophone();
        stopReferenceTone();
        onClose();
      }}
    >
      <div className="tuner-header">
        <div>
          <h1 id={`${uid}-title`}>Chromatic Tuner</h1>
          <small>
            {isNativeStringed && activeTrack
              ? `${activeTrack.name} (${stringTargets.length}-string)`
              : 'Standard Guitar (E2–E4)'}
          </small>
        </div>
        <div className="tuner-ref-control">
          <label htmlFor={`${uid}-a4`}>A4</label>
          <StudioSelect
            id={`${uid}-a4`}
            size="compact"
            align="right"
            minMenuWidth={92}
            value={String(referenceA4)}
            ariaLabel="A4 reference pitch"
            options={REFERENCE_A4_SELECT_OPTIONS}
            onChange={(next) => setReferenceA4(parseInt(next, 10) || 440)}
          />
        </div>
      </div>

      <div className={`tuner-display state-${tuneState}`}>
        <div className="tuner-note-readout">
          <span className="tuner-note-name">
            {pitchInfo ? pitchInfo.noteName : '—'}
            {pitchInfo && <sub>{pitchInfo.octave}</sub>}
          </span>
          <div className="tuner-freq-meta">
            <strong>{pitchInfo ? `${pitchInfo.frequency.toFixed(1)} Hz` : '— Hz'}</strong>
            <span>
              {pitchInfo
                ? `${pitchInfo.cents >= 0 ? '+' : ''}${Math.round(pitchInfo.cents)}¢`
                : '0¢'}
            </span>
          </div>
        </div>

        <div className="tuner-meter" aria-hidden="true">
          <div className="tuner-meter-ticks">
            <span>-50</span>
            <span>-25</span>
            <span className="center-tick">0</span>
            <span>+25</span>
            <span>+50</span>
          </div>
          <div className="tuner-meter-track">
            <div className="tuner-meter-sweetspot" />
            <div
              className="tuner-meter-needle"
              style={{
                left: `${needleLeftPct}%`,
                opacity: pitchInfo ? 1 : 0.28
              }}
            />
          </div>
        </div>

        <p className="tuner-status-label" role="status" aria-live="polite">
          {statusText}
        </p>

        <div className="tuner-level-wrap" aria-hidden="true">
          <span>Input</span>
          <div className="tuner-level-track">
            <div
              className="tuner-level-fill"
              style={{ width: `${Math.round(inputLevel * 100)}%` }}
            />
          </div>
        </div>
      </div>

      {micError && (
        <div className="tuner-error-banner" role="alert">
          {micError}
        </div>
      )}

      <div className="tuner-strings-section">
        <div className="tuner-strings-header">
          <span>Target Strings (click to hear reference tone)</span>
          {(capo > 0 || globalTransposeSemitones !== 0) && (
            <label className="tuner-offset-toggle">
              <input
                type="checkbox"
                checked={applyCapoAndTranspose}
                onChange={(e) => setApplyCapoAndTranspose(e.target.checked)}
              />
              Include {capo > 0 ? `capo ${capo}` : ''}{capo > 0 && globalTransposeSemitones !== 0 ? ' + ' : ''}{globalTransposeSemitones !== 0 ? `${globalTransposeSemitones > 0 ? '+' : ''}${globalTransposeSemitones}st` : ''}
            </label>
          )}
        </div>
        <div className="tuner-string-grid">
          {stringTargets.map(target => {
            const isMatched = Boolean(pitchInfo && closestString?.index === target.index);
            const isPlayingTone = activeToneIndex === target.index;
            return (
              <button
                key={target.stringNumber}
                type="button"
                className={[
                  'tuner-string-button',
                  isMatched ? 'matched' : '',
                  isPlayingTone ? 'playing-tone' : ''
                ].filter(Boolean).join(' ')}
                onClick={() => playReferenceTone(target.index, target.frequency)}
                title={`Play ${target.noteLabel} (${target.frequency.toFixed(1)} Hz) reference tone`}
              >
                <small>Str {target.stringNumber}</small>
                <strong>{target.noteLabel}</strong>
                <span>{target.frequency.toFixed(0)} Hz</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="confirm-dialog-actions tuner-actions">
        <button
          type="button"
          className={isListening ? 'confirm-dialog-danger' : 'confirm-dialog-primary'}
          onClick={() => {
            if (isListening) {
              stopMicrophone();
            } else {
              void startMicrophone();
            }
          }}
        >
          {isListening ? 'Stop Mic' : 'Start Mic'}
        </button>
        <button
          type="button"
          className="confirm-dialog-cancel"
          onClick={onClose}
        >
          Close
        </button>
      </div>
    </dialog>
  );
});

TunerDialog.displayName = 'TunerDialog';

export default TunerDialog;

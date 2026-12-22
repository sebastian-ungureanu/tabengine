import * as alphaTab from '@coderline/alphatab';
import { createRestBeatsForTicks } from './barValidation';
import {
  applyInstrumentPresetToTrack,
  DEFAULT_TRACK_INSTRUMENT_ID,
  getTrackInstrumentPresetById
} from './instruments';

export interface BlankScoreOptions {
  title: string;
  artist: string;
  tempo: number;
  timeSignatureNumerator: number;
  timeSignatureDenominator: number;
  keySignature: alphaTab.model.KeySignature;
  keySignatureType: alphaTab.model.KeySignatureType;
  barCount: number;
  instrumentId: string;
  trackName: string;
  showStandardNotation: boolean;
  showTablature: boolean;
}

const VALID_DENOMINATORS = new Set([2, 4, 8, 16]);

export const createBlankScore = (
  options: BlankScoreOptions,
  settings?: alphaTab.Settings
): alphaTab.model.Score => {
  const score = new alphaTab.model.Score();
  score.title = options.title.trim() || 'Untitled Song';
  score.artist = options.artist.trim();

  const barCount = Math.max(1, Math.min(128, Math.round(options.barCount || 8)));
  const tempo = Math.max(30, Math.min(240, Math.round(options.tempo || 120)));
  const numerator = Math.max(1, Math.min(16, Math.round(options.timeSignatureNumerator || 4)));
  const denominator = VALID_DENOMINATORS.has(options.timeSignatureDenominator)
    ? options.timeSignatureDenominator
    : 4;

  for (let i = 0; i < barCount; i++) {
    const mb = new alphaTab.model.MasterBar();
    mb.timeSignatureNumerator = numerator;
    mb.timeSignatureDenominator = denominator;
    mb.timeSignatureCommon = false;
    mb.tripletFeel = alphaTab.model.TripletFeel.NoTripletFeel;
    if (i === 0) {
      const tempoAuto = alphaTab.model.Automation.buildTempoAutomation(false, 0, tempo, 2, true);
      mb.tempoAutomations.push(tempoAuto);
    }
    score.addMasterBar(mb);
  }

  const preset =
    getTrackInstrumentPresetById(options.instrumentId) ??
    getTrackInstrumentPresetById(DEFAULT_TRACK_INSTRUMENT_ID)!;

  const track = new alphaTab.model.Track();
  track.name = options.trackName.trim() || preset.defaultName;
  track.shortName = preset.shortName;
  track.playbackInfo.volume = 12;
  track.playbackInfo.balance = 8;
  track.playbackInfo.isMute = false;
  track.playbackInfo.isSolo = false;

  const staff = new alphaTab.model.Staff();
  for (let i = 0; i < barCount; i++) {
    const masterBar = score.masterBars[i];
    const bar = new alphaTab.model.Bar();
    bar.keySignature = options.keySignature;
    bar.keySignatureType = options.keySignatureType;

    const voice = new alphaTab.model.Voice();
    const restBeats = createRestBeatsForTicks(masterBar.calculateDuration());
    for (const beat of restBeats) {
      voice.addBeat(beat);
    }
    bar.addVoice(voice);
    staff.addBar(bar);
  }

  track.addStaff(staff);
  applyInstrumentPresetToTrack(score, track, preset, {
    showStandardNotation: options.showStandardNotation,
    showTablature: options.showTablature,
    isNewTrack: true
  });

  score.addTrack(track);
  score.finish(settings ?? new alphaTab.Settings());
  return score;
};

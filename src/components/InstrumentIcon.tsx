import { memo } from 'react';
import * as alphaTab from '@coderline/alphatab';
import {
  getExplicitTrackInstrumentPreset,
  getInstrumentCategory,
  getTrackInstrumentPreset,
  type InstrumentCategory,
  type TrackInstrumentPreset
} from '../utils/instruments';
import { assetPath } from '../utils/assetPaths';

interface InstrumentIconProps {
  track?: alphaTab.model.Track | null;
  preset?: TrackInstrumentPreset | null;
  revision?: number;
  className?: string;
}

const MUSIC_ICON_BASE = assetPath('music-icons/');

const CATEGORY_ICONS: Record<InstrumentCategory, string> = {
  'Acoustic guitar': 'icons8-folk-100.png',
  'Electric guitar': 'icons8-guitar-100.png',
  Bass: 'icons8-guitar-strings-100.png',
  Piano: 'icons8-grand-piano-100.png',
  Strings: 'icons8-violin-100.png',
  Percussion: 'icons8-drums-100.png',
  Woodwind: 'icons8-clarinet-100.png',
  Vocals: 'icons8-microphone-100.png',
  Others: 'icons8-audio-wave2-100.png'
};

const TRACK_NAME_ICONS: Array<[RegExp, string]> = [
  [/\bbanjo\b/, 'icons8-banjo-100.png'],
  [/\bbassoon\b/, 'icons8-bassoon-100.png'],
  [/\bcello\b/, 'icons8-cello-100.png'],
  [/\bclarinet\b/, 'icons8-clarinet-100.png'],
  [/\bflute\b|\bpiccolo\b/, 'icons8-flute-100.png'],
  [/\bharmonica\b/, 'icons8-harmonica-100.png'],
  [/\bharp\b/, 'icons8-harp-100.png'],
  [/\bsax\b|\bsaxophone\b/, 'icons8-sax-100.png'],
  [/\btrombone\b/, 'icons8-trombone-100.png'],
  [/\btrumpet\b|\bcornet\b|\bflugelhorn\b/, 'icons8-trumpet-100.png'],
  [/\btuba\b/, 'icons8-tuba-100.png'],
  [/\bviolin\b|\bviola\b|\bfiddle\b/, 'icons8-violin-100.png'],
  [/\bgrand\b.*\bpiano\b|\bpiano\b.*\bgrand\b/, 'icons8-grand-piano-100.png'],
  [/\bpiano\b|\bkeyboard\b|\bkeys\b/, 'icons8-piano-100.png'],
  [/\bmarching\b.*\bdrum|\btenor drums?\b/, 'icons8-marching-tenor-drums-100.png'],
  [/\bdrums?\b|\bdrumkit\b|\bpercussion\b|\bkick\b|\bsnare\b|\bcymbal\b|\btom\b/, 'icons8-drums-100.png'],
  [/\bvocal\b|\bvocals\b|\bvoice\b|\bchoir\b|\bchorus\b|\bsinger\b|\bmicrophone\b/, 'icons8-microphone-100.png'],
  [/\bacoustic\b.*\bguitar\b|\bguitar\b.*\bacoustic\b|\bfolk\b/, 'icons8-folk-100.png'],
  [/\belectric\b.*\bguitar\b|\bguitar\b.*\belectric\b|\bguitar\b|\bdistortion\b|\boverdrive\b/, 'icons8-guitar-100.png']
];

const trackIconCache = new WeakMap<alphaTab.model.Track, { key: string; fileName: string }>();

const getIconFileName = (track: alphaTab.model.Track | null | undefined, category: InstrumentCategory) => {
  const explicitPreset = getExplicitTrackInstrumentPreset(track);
  if (explicitPreset) {
    return explicitPreset.iconFileName;
  }

  const matchedPreset = getTrackInstrumentPreset(track);
  if (matchedPreset) {
    return matchedPreset.iconFileName;
  }

  if (track) {
    const cacheKey = `${category}|${track.name}`;
    const cached = trackIconCache.get(track);
    if (cached && cached.key === cacheKey) {
      return cached.fileName;
    }
    const trackName = track.name.toLowerCase();
    const match = TRACK_NAME_ICONS.find(([pattern]) => pattern.test(trackName));
    const fileName = match?.[1] ?? CATEGORY_ICONS[category];
    trackIconCache.set(track, { key: cacheKey, fileName });
    return fileName;
  }

  return CATEGORY_ICONS[category];
};

const InstrumentIcon = memo(({ track, preset, revision, className = '' }: InstrumentIconProps) => {
  void revision;
  const category = preset ? preset.category : getInstrumentCategory(track);
  const iconFileName = preset ? preset.iconFileName : getIconFileName(track, category);

  return (
    <span
      className={`instrument-type-icon ${className}`}
      title={preset ? preset.label : category}
      aria-label={preset ? preset.label : category}
    >
      <img src={`${MUSIC_ICON_BASE}${iconFileName}`} alt="" width={100} height={100} loading="lazy" decoding="async" />
    </span>
  );
});

InstrumentIcon.displayName = 'InstrumentIcon';

export default InstrumentIcon;

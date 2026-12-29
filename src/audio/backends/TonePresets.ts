import type * as alphaTab from '@coderline/alphatab';
import { getInstrumentCategory, type InstrumentCategory } from '../../utils/instruments';
import type { TonePresetDescriptor } from '../types';

/**
 * Studio Tone Presets powered by Option A (Web Studio + NAM WASM + 15 CC0 multi-sample packs + procedural DSP).
 * All NAM A2 amp captures, Cabinet/Reverb IRs, and 622 curated CC0 samples live in `public/audio-kit/`.
 */
export const WEB_STUDIO_TONE_PRESETS: readonly TonePresetDescriptor[] = [
  // Electric Guitar — Clean (Dry, zero spring or room reverb)
  {
    id: 'egtr-clean-deluxe-dry',
    label: 'Clean Deluxe (Dry)',
    description: 'Fender Deluxe NAM capture + Eminence cab, tight & dry (no reverb)',
    category: 'Electric guitar',
    group: 'Clean (Dry — No Reverb)',
    backendId: 'web-studio',
    namModel: 'deluxe-a2.nam',
    cabIr: 'eminence.wav',
    inputGain: 0.92,
    outputGain: 1.05,
    isDry: true
  },
  {
    id: 'egtr-jazz-jc120-dry',
    label: 'Jazz Clean JC-120 (Dry)',
    description: 'Roland JC-120 NAM solid-state clean + Eminence cab (no reverb)',
    category: 'Electric guitar',
    group: 'Clean (Dry — No Reverb)',
    backendId: 'web-studio',
    namModel: 'jc.nam',
    cabIr: 'eminence.wav',
    inputGain: 0.92,
    outputGain: 1.05,
    isDry: true
  },
  {
    id: 'egtr-clean-ac10-dry',
    label: 'Crisp Chime AC10 (Dry)',
    description: 'Low-gain Vox AC10 NAM capture + Celestion G12 chime (no reverb)',
    category: 'Electric guitar',
    group: 'Clean (Dry — No Reverb)',
    backendId: 'web-studio',
    namModel: 'ac10.nam',
    cabIr: 'celestion.wav',
    inputGain: 0.72,
    outputGain: 1.06,
    isDry: true
  },
  {
    id: 'egtr-clean-dumble-dry',
    label: 'Boutique Warm Clean ODS (Dry)',
    description: 'Rolled-back Dumble ODS NAM capture + Eminence cab (no reverb)',
    category: 'Electric guitar',
    group: 'Clean (Dry — No Reverb)',
    backendId: 'web-studio',
    namModel: 'dumble.nam',
    cabIr: 'eminence.wav',
    inputGain: 0.62,
    outputGain: 1.08,
    isDry: true
  },
  {
    id: 'egtr-direct-di-dry',
    label: 'Studio Direct Clean DI (Dry)',
    description: 'Pure studio console clean DI with air EQ & compression (no amp or reverb)',
    category: 'Electric guitar',
    group: 'Clean (Dry — No Reverb)',
    backendId: 'web-studio',
    inputGain: 1.0,
    outputGain: 1.05,
    isDry: true
  },

  // Electric Guitar — Clean & Breakup (with Spring / Studio Room Reverb)
  {
    id: 'egtr-clean-deluxe',
    label: 'Clean Deluxe Reverb',
    description: 'Fender Deluxe Reverb NAM capture + Eminence cab + spring vibe',
    category: 'Electric guitar',
    group: 'Clean & Breakup (Reverb)',
    backendId: 'web-studio',
    namModel: 'deluxe-a2.nam',
    cabIr: 'eminence.wav',
    inputGain: 1.0,
    outputGain: 1.05,
    isDefault: true
  },
  {
    id: 'egtr-jazz-jc120',
    label: 'Jazz Clean JC-120',
    description: 'Roland JC-120 NAM capture for warm, articulate jazz tone',
    category: 'Electric guitar',
    group: 'Clean & Breakup (Reverb)',
    backendId: 'web-studio',
    namModel: 'jc.nam',
    cabIr: 'eminence.wav',
    inputGain: 0.95,
    outputGain: 1.05
  },
  {
    id: 'egtr-chime-ac10',
    label: 'Edge-of-Breakup AC10',
    description: 'Vox AC10 NAM capture with chimey midrange breakup',
    category: 'Electric guitar',
    group: 'Clean & Breakup (Reverb)',
    backendId: 'web-studio',
    namModel: 'ac10.nam',
    cabIr: 'celestion.wav',
    inputGain: 1.1,
    outputGain: 1.0
  },

  // Electric Guitar — Overdrive, Crunch & High-Gain
  {
    id: 'egtr-overdrive-dumble',
    label: 'Warm Overdrive ODS + G12',
    description: 'Dumble Overdrive Special NAM capture with smooth sustain',
    category: 'Electric guitar',
    group: 'Overdrive & High-Gain',
    backendId: 'web-studio',
    namModel: 'dumble.nam',
    cabIr: 'celestion.wav',
    inputGain: 1.15,
    outputGain: 1.0
  },
  {
    id: 'egtr-crunch-jcm800',
    label: 'Classic Rock JCM800 + G12',
    description: 'Marshall JCM800 NAM amp through Celestion G12 Vintage cab',
    category: 'Electric guitar',
    group: 'Overdrive & High-Gain',
    backendId: 'web-studio',
    namModel: 'jcm.nam',
    cabIr: 'celestion.wav',
    inputGain: 1.25,
    outputGain: 1.0
  },
  {
    id: 'egtr-high-gain-5153',
    label: 'High-Gain 5153 + Mesa 4×12',
    description: 'Boosted EVH 5153 NAM amp through Mesa 4×12 OS cabinet',
    category: 'Electric guitar',
    group: 'Overdrive & High-Gain',
    backendId: 'web-studio',
    namModel: '5153.nam',
    cabIr: 'mesa.wav',
    inputGain: 1.35,
    outputGain: 0.95
  },

  // Acoustic Guitar (Dedicated Steel + Dedicated Spanish Classical Nylon multi-samples, Dry & Room)
  {
    id: 'agtr-steel-dry',
    label: 'Studio Steel Acoustic (Dry)',
    description: 'Close-miked steel-string acoustic with zero room reverb',
    category: 'Acoustic guitar',
    group: 'Dry (No Reverb)',
    backendId: 'web-studio',
    isDry: true
  },
  {
    id: 'agtr-nylon-dry',
    label: 'Spanish Classical Nylon (Dry)',
    description: 'Close-miked concert nylon classical guitar with zero room reverb',
    category: 'Acoustic guitar',
    group: 'Dry (No Reverb)',
    backendId: 'web-studio',
    isDry: true
  },
  {
    id: 'agtr-steel-studio',
    label: 'Studio Steel Acoustic',
    description: 'Multi-sampled steel-string acoustic with condenser body warmth',
    category: 'Acoustic guitar',
    group: 'Studio Room',
    backendId: 'web-studio',
    isDefault: true
  },
  {
    id: 'agtr-nylon-concert',
    label: 'Spanish Classical Nylon',
    description: 'Real multi-sampled concert nylon classical guitar with studio room',
    category: 'Acoustic guitar',
    group: 'Studio Room',
    backendId: 'web-studio'
  },

  // Bass (Dedicated Finger DI, Picked DI, Slap/Bright DI + Ampeg NAM, and Real Upright Contrabass)
  {
    id: 'bass-ampeg-finger',
    label: 'Ampeg V-2 + 8×10 (Finger)',
    description: 'Fingerstyle bass DI through Ampeg V-2 NAM amp & 8×10 cab IR',
    category: 'Bass',
    backendId: 'web-studio',
    namModel: 'ampeg.nam',
    cabIr: 'ampeg.wav',
    inputGain: 1.1,
    outputGain: 1.05,
    isDefault: true
  },
  {
    id: 'bass-ampeg-pick',
    label: 'Ampeg Grit Rock (Picked)',
    description: 'Real picked bass multi-samples driven through Ampeg V-2 NAM',
    category: 'Bass',
    backendId: 'web-studio',
    namModel: 'ampeg.nam',
    cabIr: 'ampeg.wav',
    inputGain: 1.45,
    outputGain: 0.98
  },
  {
    id: 'bass-slap-punch',
    label: 'Modern Slap & Bright',
    description: 'Bright punchy bass multi-samples through Ampeg V-2 NAM + presence',
    category: 'Bass',
    backendId: 'web-studio',
    namModel: 'ampeg.nam',
    cabIr: 'ampeg.wav',
    inputGain: 1.08,
    outputGain: 1.05
  },
  {
    id: 'bass-upright-acoustic',
    label: 'Acoustic Upright Bass',
    description: 'Real solo contrabass pizzicato with natural woody resonance',
    category: 'Bass',
    backendId: 'web-studio'
  },

  // Drums & Percussion (61-sample VCSL Kit + China, Splash, Bongos, Congas, Cabasa, Shaker, Woodblock, Triangle)
  {
    id: 'drums-studio-rock',
    label: 'Studio Rock Kit',
    description: 'Punchy acoustic kit + Latin/aux percussion with bus comp & room',
    category: 'Percussion',
    backendId: 'web-studio',
    isDefault: true
  },
  {
    id: 'drums-tight-metal',
    label: 'Tight Metal Kit',
    description: 'Clicky kick attack, snappy snare, china/splash & tight overhead room',
    category: 'Percussion',
    backendId: 'web-studio'
  },
  {
    id: 'drums-natural-jazz',
    label: 'Natural Room Kit',
    description: 'Dynamic open acoustic drums with warm studio room ambience',
    category: 'Percussion',
    backendId: 'web-studio'
  },

  // Keyboards
  {
    id: 'keys-grand-piano',
    label: 'Concert Grand Piano',
    description: 'Multi-sampled Steinway B concert grand with sympathetic room tail',
    category: 'Piano',
    backendId: 'web-studio',
    isDefault: true
  },
  {
    id: 'keys-rhodes-ep',
    label: 'Vintage Tine Electric Piano',
    description: 'Procedural bell-tine Rhodes with stereo tremolo',
    category: 'Piano',
    backendId: 'web-studio'
  },
  {
    id: 'keys-hammond-organ',
    label: 'Rock Tonewheel Organ',
    description: 'Procedural 9-drawbar Hammond B3 with rotary chorus',
    category: 'Piano',
    backendId: 'web-studio'
  },

  // Strings (Dedicated Orchestral Ensemble, Solo Violin, Solo Cello)
  {
    id: 'strings-ensemble',
    label: 'Orchestral String Ensemble',
    description: 'Real stereo violin & cello sections with concert hall bloom',
    category: 'Strings',
    backendId: 'web-studio',
    isDefault: true
  },
  {
    id: 'strings-violin',
    label: 'Solo Violin',
    description: 'Real bowed solo violin with expressive vibrato & hall room',
    category: 'Strings',
    backendId: 'web-studio'
  },
  {
    id: 'strings-cello',
    label: 'Solo Cello',
    description: 'Real warm bowed solo cello with concert room ambience',
    category: 'Strings',
    backendId: 'web-studio'
  },

  // Woodwinds & Harmonica (All genuinely multi-sampled!)
  {
    id: 'winds-sax',
    label: 'Tenor Saxophone',
    description: 'Real multi-sampled tenor saxophone with warm studio room',
    category: 'Woodwind',
    backendId: 'web-studio',
    isDefault: true
  },
  {
    id: 'winds-flute',
    label: 'Concert Flute',
    description: 'Real orchestral concert flute with expressive breath vibrato',
    category: 'Woodwind',
    backendId: 'web-studio'
  },
  {
    id: 'winds-clarinet',
    label: 'Clarinet',
    description: 'Real orchestral clarinet across chalumeau & clarion registers',
    category: 'Woodwind',
    backendId: 'web-studio'
  },
  {
    id: 'winds-oboe',
    label: 'Oboe',
    description: 'Real concert oboe with focused double-reed tone',
    category: 'Woodwind',
    backendId: 'web-studio'
  },
  {
    id: 'winds-bassoon',
    label: 'Bassoon',
    description: 'Real bassoon with rich woody low-mid resonance',
    category: 'Woodwind',
    backendId: 'web-studio'
  },
  {
    id: 'winds-harmonica',
    label: 'Blues Harmonica',
    description: 'Real Hohner Special 20 diatonic harmonica with warm presence',
    category: 'Woodwind',
    backendId: 'web-studio'
  },

  // Brass (Dedicated Trumpet, Trombone, French Horn, Tuba & Layered Brass Section)
  {
    id: 'brass-trumpet',
    label: 'Solo Trumpet',
    description: 'Real multi-sampled orchestral trumpet with natural vibrato',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'brass-trombone',
    label: 'Tenor Trombone',
    description: 'Real tenor trombone with warm brass projection',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'brass-horn',
    label: 'French Horn',
    description: 'Real F horn with rich concert hall warmth',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'brass-tuba',
    label: 'Concert Tuba',
    description: 'Real concert tuba for deep brass foundation',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'brass-section',
    label: 'Studio Brass Section',
    description: 'Stereo brass ensemble layering real trumpet, horn & trombone',
    category: 'Others',
    backendId: 'web-studio'
  },

  // Mallets, Timpani & Concert Harp (All real stereo multi-samples!)
  {
    id: 'mallets-harp',
    label: 'Concert Harp',
    description: 'Real stereo concert harp with lush plucked decay',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'mallets-vibraphone',
    label: 'Jazz Vibraphone',
    description: 'Real stereo vibraphone with shimmering sustain',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'mallets-marimba',
    label: 'Concert Marimba',
    description: 'Real stereo rosewood marimba with warm mallet attack',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'mallets-glockenspiel',
    label: 'Glockenspiel / Bells',
    description: 'Real stereo concert glockenspiel with crystalline ring',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'mallets-timpani',
    label: 'Orchestral Timpani',
    description: 'Real stereo tuned orchestral kettledrums with hall decay',
    category: 'Others',
    backendId: 'web-studio'
  },

  // Vocals
  {
    id: 'vocals-choir-pad',
    label: 'Studio Choir / Voice',
    description: 'Formant-shaped studio choir & vocal lead',
    category: 'Vocals',
    backendId: 'web-studio',
    isDefault: true
  },

  // Synths & Universal GM Mastered Fallback
  {
    id: 'synth-analog-lead',
    label: 'Analog Poly Lead',
    description: 'Procedural detuned saw/pulse synth with resonant filter',
    category: 'Others',
    backendId: 'web-studio',
    isDefault: true
  },
  {
    id: 'synth-warm-pad',
    label: 'Lush Stereo Pad',
    description: 'Procedural slow-attack detuned pad with chorus & plate',
    category: 'Others',
    backendId: 'web-studio'
  },
  {
    id: 'gm-studio-mastered',
    label: 'Mastered GM Studio',
    description: 'Universal GM synth enhanced with studio EQ & plate reverb',
    category: 'Others',
    backendId: 'alphatab-fallback'
  }
];

const PRESET_BY_ID = new Map(WEB_STUDIO_TONE_PRESETS.map(p => [p.id, p]));

/** Legacy preset IDs kept resolvable so previously saved `.tabengine` bundles & IndexedDB stems never break. */
const LEGACY_PRESET_ALIASES: Record<string, string> = {
  'strings-chamber': 'strings-ensemble',
  'winds-studio': 'winds-sax'
};

export const getTonePresetById = (id: string): TonePresetDescriptor | undefined => {
  return PRESET_BY_ID.get(id) ?? PRESET_BY_ID.get(LEGACY_PRESET_ALIASES[id] ?? '');
};

export const getTonePresetsForCategory = (category: InstrumentCategory): TonePresetDescriptor[] => {
  const matching = WEB_STUDIO_TONE_PRESETS.filter(p => p.category === category);
  if (matching.length > 0) return matching;
  return WEB_STUDIO_TONE_PRESETS.filter(p => p.category === 'Others');
};

/**
 * Returns the most relevant ordered Studio Tone Presets for a specific track,
 * prioritizing Brass presets for GM 56–63, Mallets/Harp for GM 8–15/46/47,
 * and Harmonica + Woodwinds for GM 22.
 */
export const getTonePresetsForTrack = (track: alphaTab.model.Track): TonePresetDescriptor[] => {
  if (track.isPercussion) {
    return getTonePresetsForCategory('Percussion');
  }

  const program = track.playbackInfo.program;
  const category = getInstrumentCategory(track);
  const byPrefix = (prefix: string) => WEB_STUDIO_TONE_PRESETS.filter(p => p.id.startsWith(prefix));
  const byIds = (ids: string[]) =>
    ids.map(id => PRESET_BY_ID.get(id)).filter((p): p is TonePresetDescriptor => Boolean(p));

  // Harmonica (GM 22 has category 'Piano' in instruments.ts)
  if (program === 22) {
    return [
      ...byIds(['winds-harmonica']),
      ...byPrefix('winds-').filter(p => p.id !== 'winds-harmonica'),
      ...getTonePresetsForCategory('Piano')
    ];
  }

  // Brass (GM 56–63)
  if (program >= 56 && program <= 63) {
    return [
      ...byPrefix('brass-'),
      ...byPrefix('winds-'),
      ...byIds(['synth-analog-lead', 'gm-studio-mastered'])
    ];
  }

  // Chromatic Percussion / Mallets (GM 8–15)
  if (program >= 8 && program <= 15) {
    return [
      ...byPrefix('mallets-'),
      ...getTonePresetsForCategory('Piano'),
      ...byIds(['gm-studio-mastered'])
    ];
  }

  // Concert Harp (GM 46) & Timpani (GM 47) sit inside Strings (40–51) in GM
  if (program === 46 || program === 47) {
    return [
      ...byPrefix('mallets-'),
      ...getTonePresetsForCategory('Strings')
    ];
  }

  // Strings also allow picking Concert Harp or Timpani cleanly
  if (category === 'Strings') {
    return [
      ...getTonePresetsForCategory('Strings'),
      ...byIds(['mallets-harp', 'mallets-timpani'])
    ];
  }

  // Woodwinds also allow switching to Brass
  if (category === 'Woodwind') {
    return [
      ...getTonePresetsForCategory('Woodwind'),
      ...byPrefix('brass-')
    ];
  }

  // Piano/Keyboards also include Harmonica & Vibraphone/Marimba for flexible scoring
  if (category === 'Piano') {
    return [
      ...getTonePresetsForCategory('Piano'),
      ...byIds(['winds-harmonica', 'mallets-vibraphone', 'mallets-harp'])
    ];
  }

  // Synths & General 'Others': put Synths first, then Brass & Mallets & GM fallback
  if (category === 'Others') {
    return [
      ...byPrefix('synth-'),
      ...byPrefix('brass-'),
      ...byPrefix('mallets-'),
      ...byIds(['gm-studio-mastered'])
    ];
  }

  return getTonePresetsForCategory(category);
};

/**
 * Picks the smartest default Studio Tone Preset based on a track's GM program, name, and category.
 */
export const getDefaultTonePresetIdForTrack = (track: alphaTab.model.Track): string => {
  if (track.isPercussion) return 'drums-studio-rock';

  const program = track.playbackInfo.program;
  const category = getInstrumentCategory(track);
  const lowerName = track.name.toLowerCase();

  // Exact GM overrides before generic category defaults
  if (program === 22 || /\bharmonica\b/.test(lowerName)) return 'winds-harmonica';
  if (program === 46 || /\bharp\b/.test(lowerName)) return 'mallets-harp';
  if (program === 47 || /\btimpani\b/.test(lowerName)) return 'mallets-timpani';
  if (program === 9 || program === 10 || program === 8 || program === 14) return 'mallets-glockenspiel';
  if (program === 11) return 'mallets-vibraphone';
  if (program === 12 || program === 13 || program === 15) return 'mallets-marimba';

  // Brass (GM 56–63)
  if (program === 56 || program === 59) return 'brass-trumpet';
  if (program === 57) return 'brass-trombone';
  if (program === 58) return 'brass-tuba';
  if (program === 60) return 'brass-horn';
  if (program >= 61 && program <= 63) return 'brass-section';

  // Woodwinds (GM 64–79)
  if (program >= 64 && program <= 67) return 'winds-sax';
  if (program === 68 || program === 69) return 'winds-oboe';
  if (program === 70) return 'winds-bassoon';
  if (program === 71) return 'winds-clarinet';
  if (program >= 72 && program <= 79) return 'winds-flute';

  switch (category) {
    case 'Electric guitar':
      if (program === 30) return 'egtr-high-gain-5153';
      if (program === 29) return 'egtr-crunch-jcm800';
      if (/\bdry\b|\bdirect\b|\bdi\b/.test(lowerName)) {
        if (program === 26 || /\bjazz\b/.test(lowerName)) return 'egtr-jazz-jc120-dry';
        if (/\bdirect\b|\bdi\b/.test(lowerName)) return 'egtr-direct-di-dry';
        return 'egtr-clean-deluxe-dry';
      }
      if (program === 26) return 'egtr-jazz-jc120';
      if (program === 28) return 'egtr-chime-ac10';
      return 'egtr-clean-deluxe';
    case 'Acoustic guitar': {
      const wantNylon = program === 24 || /\bnylon\b|\bclassical\b/.test(lowerName);
      if (/\bdry\b/.test(lowerName)) {
        return wantNylon ? 'agtr-nylon-dry' : 'agtr-steel-dry';
      }
      return wantNylon ? 'agtr-nylon-concert' : 'agtr-steel-studio';
    }
    case 'Bass':
      if (program === 34 || /\bpick/.test(lowerName)) return 'bass-ampeg-pick';
      if (program === 36 || program === 37 || /\bslap\b/.test(lowerName)) return 'bass-slap-punch';
      if (program === 32 || /\bupright\b|\bacoustic\b|\bdouble\b|\bcontrabass\b/.test(lowerName)) {
        return 'bass-upright-acoustic';
      }
      return 'bass-ampeg-finger';
    case 'Percussion':
      return 'drums-studio-rock';
    case 'Piano':
      if (program >= 4 && program <= 5) return 'keys-rhodes-ep';
      if (program >= 16 && program <= 20) return 'keys-hammond-organ';
      return 'keys-grand-piano';
    case 'Strings':
      if (program === 40 || program === 41 || /\bviolin\b|\bviola\b/.test(lowerName)) {
        return 'strings-violin';
      }
      if (program === 42 || program === 43 || /\bcello\b/.test(lowerName)) {
        return 'strings-cello';
      }
      return 'strings-ensemble';
    case 'Woodwind':
      return 'winds-sax';
    case 'Vocals':
      return 'vocals-choir-pad';
    case 'Others':
    default:
      if (program >= 88 && program <= 95) return 'synth-warm-pad';
      if (program >= 80 && program <= 87) return 'synth-analog-lead';
      return 'gm-studio-mastered';
  }
};

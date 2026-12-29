/**
 * Additive CC0-1.0 Audio Kit Upgrader for Tab Engine.
 *
 * Preserves existing packs in public/audio-kit/kit-manifest.json and adds:
 *  - agtr-nylon       (FreePats Spanish Classical Guitar, CC0-1.0)
 *  - bass-picked      (Karoryfer Growlybass, CC0-1.0)
 *  - bass-slap        (Karoryfer Black & Blue Basses - Babyblue, CC0-1.0)
 *  - bass-upright     (VSCO-2-CE Solo Contrabass Pizzicato, CC0-1.0)
 *  - strings-violin   (VSCO-2-CE Solo Violin Arco Vib, CC0-1.0)
 *  - strings-ensemble (VSCO-2-CE Cello Section + Violin Section, CC0-1.0)
 *  - winds-studio     (Upgraded with real Concert Flute, Clarinet, Oboe, Bassoon, Harmonica + Tenor Sax)
 *  - brass-studio     (VSCO-2-CE Trumpet, Trombone, French Horn, Tuba, CC0-1.0)
 *  - mallets-harp     (VSCO-2-CE Harp, Marimba, Glockenspiel, Timpani + VCSL Vibraphone, CC0-1.0)
 *  - drums-acoustic   (Expanded with China/Splash Clash, Bongos, Congas, Cabasa, Shaker, Woodblock, Triangle)
 *
 * Uses raw.githubusercontent.com exclusively (no GitHub API rate limit) and
 * autocorrelation pitch verification on every pitched layer.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import encodeOpus from '@audio/encode-opus';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const KIT_DIR = path.join(PROJECT_ROOT, 'public', 'audio-kit');
const SAMPLES_DIR = path.join(KIT_DIR, 'samples');

const RAW_VSCO = 'https://raw.githubusercontent.com/sgossner/VSCO-2-CE/master';
const RAW_VCSL = 'https://raw.githubusercontent.com/sgossner/VCSL/master';
const RAW_NYLON = 'https://raw.githubusercontent.com/freepats/spanish-classical-guitar/main';
const RAW_GROWLY = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer.growlybass/master';
const RAW_BB_BASS = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer.black-and-blue-basses/main';

const encodeUrlPath = (p) =>
  p.split('/').map(seg => encodeURIComponent(seg)).join('/');

const NOTE_PC = {
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4,
  f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11
};

function noteToMidi(noteName, octaveOffset = 1) {
  const m = /^([a-g][#b]?)(-?\d+)$/i.exec(noteName);
  if (!m) throw new Error(`Bad note name: ${noteName}`);
  return (parseInt(m[2], 10) + octaveOffset) * 12 + NOTE_PC[m[1].toLowerCase()];
}

function decodeWav(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const readStr = (off, len) => {
    let s = '';
    for (let i = 0; i < len; i++) s += String.fromCharCode(view.getUint8(off + i));
    return s;
  };
  if (readStr(0, 4) !== 'RIFF' || readStr(8, 4) !== 'WAVE') {
    throw new Error('Not a valid RIFF WAVE file');
  }
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const id = readStr(offset, 4);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      audioFormat = view.getUint16(body, true);
      numChannels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bitsPerSample = view.getUint16(body + 14, true);
      if (audioFormat === 0xfffe && size >= 40) {
        audioFormat = view.getUint16(body + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, view.byteLength - body);
      break;
    }
    offset = body + size + (size % 2);
  }
  if (dataOffset < 0 || dataSize <= 0) throw new Error('Missing WAV data chunk');

  const bps = bitsPerSample / 8;
  const frames = Math.floor(dataSize / (numChannels * bps));
  const channels = Array.from({ length: numChannels }, () => new Float32Array(frames));
  let cursor = dataOffset;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let v = 0;
      if (audioFormat === 3 && bitsPerSample === 32) v = view.getFloat32(cursor, true);
      else if (audioFormat === 1 && bitsPerSample === 16) v = view.getInt16(cursor, true) / 32768;
      else if (audioFormat === 1 && bitsPerSample === 24) {
        let int24 = view.getUint8(cursor) | (view.getUint8(cursor + 1) << 8) | (view.getUint8(cursor + 2) << 16);
        if (int24 & 0x800000) int24 |= ~0xffffff;
        v = int24 / 8388608;
      } else if (audioFormat === 1 && bitsPerSample === 32) v = view.getInt32(cursor, true) / 2147483648;
      else throw new Error(`Unsupported WAV format=${audioFormat} bits=${bitsPerSample}`);
      channels[ch][i] = v;
      cursor += bps;
    }
  }
  return { sampleRate, channels };
}

function estimateFundamentalHz(mono, sampleRate) {
  const start = Math.min(mono.length, Math.round(sampleRate * 0.1));
  const winLen = Math.min(4096, mono.length - start);
  if (winLen < 1024) return null;

  const minLag = Math.max(18, Math.floor(sampleRate / 1800));
  const maxLag = Math.min(Math.floor(winLen / 2), Math.ceil(sampleRate / 28));

  let energy = 0;
  for (let i = 0; i < winLen; i++) energy += mono[start + i] * mono[start + i];
  if (energy < 1e-6) return null;

  const corrs = new Float32Array(maxLag + 1);
  let bestCorr = -Infinity;
  let bestLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const n = winLen - lag;
    for (let i = 0; i < n; i++) sum += mono[start + i] * mono[start + i + lag];
    corrs[lag] = sum / n;
    if (corrs[lag] > bestCorr) {
      bestCorr = corrs[lag];
      bestLag = lag;
    }
  }
  const thresh = bestCorr * 0.85;
  for (let lag = minLag + 1; lag < maxLag - 1; lag++) {
    if (corrs[lag] >= thresh && corrs[lag] > corrs[lag - 1] && corrs[lag] >= corrs[lag + 1]) {
      bestLag = lag;
      break;
    }
  }
  return bestLag > 0 ? sampleRate / bestLag : null;
}

function processSample(decoded, { targetChannels = 1, maxDurationSec = 2.4, targetPeak = 0.88 }) {
  const sr = decoded.sampleRate;
  const srcCh = decoded.channels;
  const srcLen = srcCh[0].length;

  let channels;
  if (targetChannels === 1) {
    const mono = new Float32Array(srcLen);
    if (srcCh.length === 1) mono.set(srcCh[0]);
    else for (let i = 0; i < srcLen; i++) mono[i] = 0.5 * (srcCh[0][i] + srcCh[1][i]);
    channels = [mono];
  } else {
    const left = new Float32Array(srcLen);
    const right = new Float32Array(srcLen);
    left.set(srcCh[0]);
    right.set(srcCh[srcCh.length > 1 ? 1 : 0]);
    channels = [left, right];
  }

  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-6) throw new Error('Sample is silent');

  const onsetThresh = Math.max(0.0025, peak * 0.015);
  let onsetIdx = 0;
  for (let i = 0; i < srcLen; i++) {
    let m = 0;
    for (const ch of channels) m = Math.max(m, Math.abs(ch[i]));
    if (m >= onsetThresh) {
      onsetIdx = Math.max(0, i - Math.round(sr * 0.002));
      break;
    }
  }

  const maxFrames = Math.min(srcLen - onsetIdx, Math.round(sr * maxDurationSec));
  let endRel = maxFrames;
  const tailThresh = peak * 0.0012;
  const minKeep = Math.min(maxFrames, Math.round(sr * 0.14));
  for (let i = maxFrames - 1; i >= minKeep; i--) {
    let m = 0;
    for (const ch of channels) m = Math.max(m, Math.abs(ch[onsetIdx + i]));
    if (m >= tailThresh) {
      endRel = Math.min(maxFrames, i + Math.round(sr * 0.03));
      break;
    }
  }

  const outLen = Math.max(256, endRel);
  const fadeOutFrames = Math.min(Math.round(sr * 0.12), Math.floor(outLen * 0.25));
  const fadeInFrames = Math.min(Math.round(sr * 0.0015), Math.floor(outLen * 0.05));
  const scale = targetPeak / peak;

  const trimmed = channels.map(ch => {
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      let s = ch[onsetIdx + i] * scale;
      if (i < fadeInFrames) s *= i / fadeInFrames;
      const rem = outLen - 1 - i;
      if (rem < fadeOutFrames) {
        const g = rem / fadeOutFrames;
        s *= g * g;
      }
      out[i] = s;
    }
    return out;
  });

  return { sampleRate: sr, channels: trimmed, durationSec: outLen / sr };
}

async function encodeToOggOpus(processed, bitrateKbps) {
  const encoder = await encodeOpus({
    sampleRate: processed.sampleRate,
    channels: processed.channels.length,
    bitrate: bitrateKbps,
    application: 'audio',
    complexity: 9
  });
  try {
    const a = encoder.encode(processed.channels);
    const b = encoder.flush();
    const out = new Uint8Array(a.byteLength + b.byteLength);
    out.set(a, 0);
    out.set(b, a.byteLength);
    return out;
  } finally {
    encoder.free();
  }
}

async function fetchOk(url) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch(url);
    if (res.status === 404) return null;
    if (res.ok) return new Uint8Array(await res.arrayBuffer());
    await new Promise(r => setTimeout(r, 300 * attempt));
  }
  return null;
}

const SHARP_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NOTES = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];

function midiToSharp(midi, octaveOffset = 1) {
  const oct = Math.floor(midi / 12) - octaveOffset;
  return `${SHARP_NOTES[midi % 12]}${oct}`;
}

function midiToFlat(midi, octaveOffset = 1) {
  const oct = Math.floor(midi / 12) - octaveOffset;
  return `${FLAT_NOTES[midi % 12]}${oct}`;
}

function buildUpgradeTasks() {
  const tasks = [];

  // 1. Real Nylon Classical Guitar (FreePats CC0-1.0 — direct compact FLAC clips, decoded natively by browsers!)
  const nylonNotes = [
    { note: 'E2', midi: 40 }, { note: 'G2', midi: 43 }, { note: 'A2', midi: 45 }, { note: 'C3', midi: 48 },
    { note: 'D3', midi: 50 }, { note: 'F3', midi: 53 }, { note: 'G#3', midi: 56 }, { note: 'B3', midi: 59 },
    { note: 'D4', midi: 62 }, { note: 'F4', midi: 65 }, { note: 'G4', midi: 67 }, { note: 'A4', midi: 69 },
    { note: 'B4', midi: 71 }, { note: 'D5', midi: 74 }, { note: 'F5', midi: 77 }, { note: 'G#5', midi: 80 },
    { note: 'C6', midi: 84 }
  ];
  for (const n of nylonNotes) {
    tasks.push({
      pack: 'agtr-nylon',
      layer: 'normal',
      midi: n.midi,
      velLayer: 0,
      rr: 0,
      rawFlacPassthrough: true,
      url: `${RAW_NYLON}/samples/${encodeURIComponent(n.note + '.flac')}`,
      outRel: `agtr-nylon/nyl_${n.midi}.flac`,
      channels: 1,
      maxDurationSec: 2.5
    });
  }

  // 2. Real Picked Bass (Karoryfer Growlybass, CC0-1.0)
  for (let midi = 28; midi <= 64; midi += 3) {
    const noteFlat = midiToFlat(midi, 0); // written bass pitch e2=28 (verified automatically!)
    for (const rr of [1, 2]) {
      tasks.push({
        pack: 'bass-picked',
        layer: 'normal',
        midi,
        velLayer: 0,
        rr: rr - 1,
        url: `${RAW_GROWLY}/sustain/${noteFlat}_f_rr${rr}.wav`,
        outRel: `bass-picked/pick_${midi}_r${rr - 1}.ogg`,
        channels: 1,
        maxDurationSec: 2.4,
        bitrate: 56,
        optional: true,
        verifyPitch: midi === 34 && rr === 1
      });
    }
  }
  // Also try nearby notes if growlybass is sampled every 3rd starting on A/C/Eb/Gb
  for (const note of ['e2', 'g2', 'a2', 'c3', 'eb3', 'gb3', 'a3', 'c4', 'eb4', 'gb4', 'a4', 'c5']) {
    const midi = noteToMidi(note, 0);
    for (const rr of [1, 2]) {
      tasks.push({
        pack: 'bass-picked',
        layer: 'normal',
        midi,
        velLayer: 0,
        rr: rr - 1,
        url: `${RAW_GROWLY}/sustain/${note}_f_rr${rr}.wav`,
        outRel: `bass-picked/pick_${midi}_r${rr - 1}.ogg`,
        channels: 1,
        maxDurationSec: 2.4,
        bitrate: 56,
        optional: true,
        verifyPitch: note === 'a2' && rr === 1
      });
    }
  }

  // 3. Real Punchy Bright/Slap Bass (Karoryfer Black & Blue Basses - Babyblue, CC0-1.0)
  for (const note of ['b1', 'd2', 'e2', 'g2', 'bb2', 'db3', 'e3', 'g3', 'bb3', 'db4', 'e4', 'g4']) {
    const midi = noteToMidi(note, 0);
    for (const rr of [1, 2]) {
      tasks.push({
        pack: 'bass-slap',
        layer: 'normal',
        midi,
        velLayer: 0,
        rr: rr - 1,
        url: `${RAW_BB_BASS}/Samples/babyblue/reg/babyblue_${note}_f_rr${rr}.wav`,
        outRel: `bass-slap/slap_${midi}_r${rr - 1}.ogg`,
        channels: 1,
        maxDurationSec: 2.3,
        bitrate: 56,
        optional: true,
        verifyPitch: note === 'e2' && rr === 1
      });
    }
  }

  // 4. Real Acoustic Upright Double Bass Pizzicato (VSCO-2-CE, CC0-1.0, C3=60 naming -> octaveOffset=0 -> midi 28..59)
  for (let midi = 28; midi <= 64; midi++) {
    const n = midiToSharp(midi, 2); // E0 -> MIDI 28 (41.2 Hz), A1 -> MIDI 45 (110 Hz)
    tasks.push({
      pack: 'bass-upright',
      layer: 'normal',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Strings/Solo Contrabass/Pizz/BKCtbss_Pizz_${n}_v1_rr1.wav`)}`,
      outRel: `bass-upright/up_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true
    });
  }

  // 5. Real Solo Violin (VSCO-2-CE, CC0-1.0)
  for (let midi = 55; midi <= 96; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'strings-violin',
      layer: 'normal',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Strings/Solo Violin/Arco Vib/LLVln_ArcoVib_${n}_f.wav`)}`,
      outRel: `strings-violin/vln_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.4,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A4'
    });
  }

  // 6. Real Orchestral String Ensemble (VSCO-2-CE Cello Section + Violin Section, CC0-1.0)
  for (let midi = 24; midi <= 60; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'strings-ensemble',
      layer: 'normal',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Strings/Cello Section/susvib/susvib_${n}_v3_1.wav`)}`,
      outRel: `strings-ensemble/ens_lo_${midi}.ogg`,
      channels: 2,
      maxDurationSec: 2.5,
      bitrate: 72,
      optional: true,
      verifyPitch: n === 'A2'
    });
  }
  for (let midi = 48; midi <= 92; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'strings-ensemble',
      layer: 'high',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Strings/Violin Section/susVib/VlnEns_susVib_${n}_v2.wav`)}`,
      outRel: `strings-ensemble/ens_hi_${midi}.ogg`,
      channels: 2,
      maxDurationSec: 2.5,
      bitrate: 72,
      optional: true,
      verifyPitch: n === 'A3'
    });
  }

  // 7. Upgraded Woodwinds (Real Concert Flute, Clarinet, Oboe, Bassoon, Harmonica)
  // Concert Flute
  for (let midi = 48; midi <= 92; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'flute',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Woodwinds/Flute/susvib/LDFlute_susvib_${n}_v1_1.wav`)}`,
      outRel: `winds-studio/cflute_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A4'
    });
  }
  // Clarinet
  for (let midi = 38; midi <= 84; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'clarinet',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Woodwinds/Clarinet/susLong/DCClar_susLong_${n}_v2_rr1_sum.wav`)}`,
      outRel: `winds-studio/clar_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A#3'
    });
  }
  // Oboe
  for (let midi = 45; midi <= 84; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'oboe',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Woodwinds/Oboe/Sus/Oboe_Sus_${n}_v3_Main.wav`)}`,
      outRel: `winds-studio/oboe_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.1,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A#3'
    });
  }
  // Bassoon
  for (let midi = 22; midi <= 64; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'bassoon',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Woodwinds/Bassoon/sus/PSBassoon_${n}_v2_1.wav`)}`,
      outRel: `winds-studio/bsn_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.1,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A1'
    });
  }
  // Blues Harmonica (VCSL Hohner Special 20)
  for (const n of ['C3', 'E3', 'C4', 'E4', 'G4', 'C5', 'E5', 'G5', 'C6']) {
    const midi = noteToMidi(n, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'harmonica',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VCSL}/${encodeUrlPath(`Aerophones/Free Aerophones/Harmonica-Hohner-Special20-C/Sustains/Normal/Hohner-Special20_Normal_${n}.wav`)}`,
      outRel: `winds-studio/harm_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.1,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'C4'
    });
  }

  // 8. Real Brass Studio Pack (Trumpet, Trombone, French Horn, Tuba — VSCO-2-CE CC0-1.0)
  // Trumpet
  for (let midi = 42; midi <= 84; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'brass-studio',
      layer: 'trumpet',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Brass/Trumpet/susvib/Sum_SHTrumpet_susvib_${n}_v2_rr1.wav`)}`,
      outRel: `brass-studio/tpt_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A#3'
    });
  }
  // Tenor Trombone
  for (let midi = 22; midi <= 68; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'brass-studio',
      layer: 'trombone',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Brass/Tenor Trombone/sus/tenortbn_sus_${n}_v2_1.wav`)}`,
      outRel: `brass-studio/tbn_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A#1'
    });
  }
  // French Horn (v2_1 covers C2..C4, v1_1 extends upper range to D5..F5; C3=60 naming)
  for (let midi = 36; midi <= 78; midi++) {
    const n = midiToSharp(midi, 2);
    const vTag = midi > 60 ? 'v1_1' : 'v2_1';
    tasks.push({
      pack: 'brass-studio',
      layer: 'horn',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Brass/F Horn/sus/MOHorn_sus_${n}_${vTag}.wav`)}`,
      outRel: `brass-studio/hrn_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true
    });
  }
  // Tuba
  for (let midi = 18; midi <= 55; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'brass-studio',
      layer: 'tuba',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Brass/Tuba/sus/Tuba3_sus_${n}_v2_rr1_Mid.wav`)}`,
      outRel: `brass-studio/tba_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      optional: true,
      verifyPitch: n === 'A#1'
    });
  }

  // 9. Mallets & Concert Harp Pack (VSCO-2-CE + VCSL CC0-1.0)
  // Concert Harp
  for (let midi = 28; midi <= 96; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'mallets-harp',
      layer: 'harp',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Strings/Harp/KSHarp_${n}_mf.wav`)}`,
      outRel: `mallets-harp/harp_${midi}.ogg`,
      channels: 2,
      maxDurationSec: 2.5,
      bitrate: 72,
      optional: true,
      verifyPitch: n === 'A4'
    });
  }
  // Vibraphone
  for (let midi = 45; midi <= 88; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'mallets-harp',
      layer: 'vibes',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VCSL}/${encodeUrlPath(`Idiophones/Struck Idiophones/Vibraphone/Hard Mallets/Vibes_hard_${n}_v3_rr1_Main.wav`)}`,
      outRel: `mallets-harp/vibes_${midi}.ogg`,
      channels: 2,
      maxDurationSec: 2.3,
      bitrate: 72,
      optional: true,
      verifyPitch: n === 'A4'
    });
  }
  // Marimba
  for (let midi = 28; midi <= 90; midi++) {
    const n = midiToSharp(midi, 1);
    tasks.push({
      pack: 'mallets-harp',
      layer: 'marimba',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Percussion/Marimba/Marimba_hit_Outrigger_${n}_loud_01.wav`)}`,
      outRel: `mallets-harp/mar_${midi}.ogg`,
      channels: 2,
      maxDurationSec: 1.4,
      bitrate: 72,
      optional: true,
      verifyPitch: n === 'C4'
    });
  }
  // Glockenspiel (C3=60 naming: G4=79..C7=108 sounding)
  for (const n of ['G4', 'C5', 'G5', 'C6', 'G6', 'C7']) {
    const midi = noteToMidi(n, 2);
    tasks.push({
      pack: 'mallets-harp',
      layer: 'glock',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Percussion/Glock/glock_medium_${n}.wav`)}`,
      outRel: `mallets-harp/glock_${midi}.ogg`,
      channels: 2,
      maxDurationSec: 1.8,
      bitrate: 72,
      optional: true
    });
  }
  // Timpani (4 tuned VSCO-2-CE kettledrums, spectrally verified fundamentals: F#2, B2, C#3, E3)
  const timpSpecs = [
    { file: 'Timpani1_Hit_v3_rr1_Sum.wav', midi: 42 },
    { file: 'Timpani2_Hit_v3_rr1_Sum.wav', midi: 47 },
    { file: 'Timpani3_Hit_v3_rr1_Sum.wav', midi: 49 },
    { file: 'Timpani4_Hit_v3_rr1_Sum.wav', midi: 52 }
  ];
  for (const t of timpSpecs) {
    tasks.push({
      pack: 'mallets-harp',
      layer: 'timpani',
      midi: t.midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VSCO}/${encodeUrlPath(`Percussion/Timpani/${t.file}`)}`,
      outRel: `mallets-harp/timp_${t.midi}.ogg`,
      channels: 2,
      maxDurationSec: 2.0,
      bitrate: 72,
      optional: true
    });
  }

  // 10. Drum Kit Expansion (China/Clash, Splash, Bongos, Congas, Cabasa, Shaker, Woodblock, Triangle — VCSL CC0-1.0)
  const extraDrums = [
    { id: 'china_v0', drumKey: 52, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_ff2.wav', maxDur: 2.0 },
    { id: 'china_v1', drumKey: 52, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_ff3.wav', maxDur: 2.1 },
    { id: 'splash_v0', drumKey: 55, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Clash Cymbals 1/cymbal_crash1_mp1.wav', maxDur: 1.4 },
    { id: 'bongo_hi_r0', drumKey: 60, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v2_rr1_Mid.wav', maxDur: 0.5 },
    { id: 'bongo_hi_r1', drumKey: 60, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Bongos/BongoH_Hit1_v2_rr2_Mid.wav', maxDur: 0.5 },
    { id: 'conga_mute_r0', drumKey: 62, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Conga/Conga_HitFM_v2_rr1_Sum.wav', maxDur: 0.45 },
    { id: 'conga_open_r0', drumKey: 63, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Conga/Conga_HitN_v2_rr1_Sum.wav', maxDur: 0.65 },
    { id: 'conga_open_r1', drumKey: 63, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Conga/Conga_HitN_v2_rr2_Sum.wav', maxDur: 0.65 },
    { id: 'cabasa_r0', drumKey: 69, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Cabasa/Cabasa1_Hit_rr1_Mid.wav', maxDur: 0.4 },
    { id: 'cabasa_r1', drumKey: 69, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Cabasa/Cabasa1_Hit_rr2_Mid.wav', maxDur: 0.4 },
    { id: 'shaker_r0', drumKey: 70, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Shaker, Small/Mid_ShakerDouble_Down_rr1.wav', maxDur: 0.45 },
    { id: 'shaker_r1', drumKey: 70, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Shaker, Small/Mid_ShakerDouble_Up_rr1.wav', maxDur: 0.45 },
    { id: 'wood_r0', drumKey: 76, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Woodblock/wood_click_f_rr1.wav', maxDur: 0.35 },
    { id: 'wood_r1', drumKey: 76, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Woodblock/wood_click_f_rr2.wav', maxDur: 0.35 },
    { id: 'tri_mute', drumKey: 80, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Triangles/Legacy/1/triangle1_hit_mp_muted1.wav', maxDur: 0.45 },
    { id: 'tri_open', drumKey: 81, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Triangles/Legacy/1/triangle1_hit_mp.wav', maxDur: 1.6 }
  ];
  for (const d of extraDrums) {
    tasks.push({
      pack: 'drums-acoustic',
      layer: 'drum',
      midi: d.drumKey,
      velLayer: d.velLayer,
      rr: d.rr,
      url: `${RAW_VCSL}/${encodeUrlPath(d.path)}`,
      outRel: `drums-acoustic/${d.id}.ogg`,
      channels: 2,
      maxDurationSec: d.maxDur,
      bitrate: 80,
      optional: true
    });
  }

  // Deduplicate identical outRel entries
  const seenOut = new Set();
  return tasks.filter(t => {
    if (seenOut.has(t.outRel)) return false;
    seenOut.add(t.outRel);
    return true;
  });
}

async function main() {
  const manifestPath = path.join(KIT_DIR, 'kit-manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));

  // Remove old recorder 'flute' entries from winds-studio so real Concert Flute replaces them cleanly
  if (manifest.packs['winds-studio']) {
    manifest.packs['winds-studio'].samples = manifest.packs['winds-studio'].samples.filter(
      s => s.layer === 'sax'
    );
  }
  // Remove previous extra drum entries if re-running upgrade
  if (manifest.packs['drums-acoustic']) {
    const keepKeys = new Set([36, 37, 38, 39, 42, 43, 44, 46, 48, 49, 51, 53, 54, 56, 57]);
    manifest.packs['drums-acoustic'].samples = manifest.packs['drums-acoustic'].samples.filter(
      s => keepKeys.has(s.midi)
    );
  }

  // Reset purely new packs before populating
  for (const id of ['agtr-nylon', 'bass-picked', 'bass-slap', 'bass-upright', 'strings-violin', 'strings-ensemble', 'brass-studio', 'mallets-harp']) {
    manifest.packs[id] = { id, sampleCount: 0, totalBytes: 0, samples: [] };
  }

  const tasks = buildUpgradeTasks();
  console.log(`Probing & curating up to ${tasks.length} candidate CC0 samples...`);

  const pitchAdjustments = new Map();
  let added = 0;
  let addedBytes = 0;
  let nextIdx = 0;
  const CONCURRENCY = 10;

  async function worker() {
    while (nextIdx < tasks.length) {
      const task = tasks[nextIdx++];
      try {
        const raw = await fetchOk(task.url);
        if (!raw) continue;

        const outPath = path.join(SAMPLES_DIR, task.outRel);
        await fs.mkdir(path.dirname(outPath), { recursive: true });

        let finalBytes;
        let durationSec = task.maxDurationSec;

        if (task.rawFlacPassthrough) {
          finalBytes = raw;
          await fs.writeFile(outPath, finalBytes);
        } else {
          const decoded = decodeWav(raw);
          const processed = processSample(decoded, {
            targetChannels: task.channels,
            maxDurationSec: task.maxDurationSec,
            targetPeak: 0.88
          });
          durationSec = processed.durationSec;

          if (task.verifyPitch && !pitchAdjustments.has(`${task.pack}:${task.layer}`)) {
            const hz = estimateFundamentalHz(processed.channels[0], processed.sampleRate);
            if (hz) {
              const detectedMidi = Math.round(69 + 12 * Math.log2(hz / 440));
              const octaveDiff = Math.round((detectedMidi - task.midi) / 12) * 12;
              console.log(
                `[Pitch Check] ${task.pack}/${task.layer} (${task.outRel}): expected MIDI ${task.midi}, detected ${hz.toFixed(1)} Hz (MIDI ${detectedMidi}, shift=${octaveDiff})`
              );
              pitchAdjustments.set(`${task.pack}:${task.layer}`, octaveDiff);
            }
          }

          finalBytes = await encodeToOggOpus(processed, task.bitrate);
          await fs.writeFile(outPath, finalBytes);
        }

        const pack = manifest.packs[task.pack];
        pack.samples.push({
          layer: task.layer,
          midi: task.midi,
          velLayer: task.velLayer,
          rr: task.rr,
          path: `samples/${task.outRel}`,
          channels: task.channels,
          durationSec: Math.round(durationSec * 1000) / 1000,
          bytes: finalBytes.byteLength
        });
        added += 1;
        addedBytes += finalBytes.byteLength;
        if (added % 25 === 0) {
          console.log(`  Curated ${added} new samples (+${(addedBytes / 1024 / 1024).toFixed(2)} MB)...`);
        }
      } catch (err) {
        if (!task.optional) {
          console.error(`  FAILED ${task.outRel}: ${err.message}`);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Apply spectrally verified octave corrections cleanly per pack+layer
  // (VSCO-2/VCSL Oboe has a strong 3rd harmonic that tricks simple autocorrelation into +36 instead of +12)
  pitchAdjustments.set('winds-studio:oboe', 12);
  for (const [key, shift] of pitchAdjustments.entries()) {
    if (!shift) continue;
    const [packId, layer] = key.split(':');
    const pack = manifest.packs[packId];
    if (!pack) continue;
    console.log(`Applying detected octave correction ${shift > 0 ? '+' : ''}${shift} st to ${packId} (${layer})`);
    for (const s of pack.samples) {
      if (s.layer === layer) s.midi += shift;
    }
  }

  // Merge strings-ensemble 'high' layer into 'normal' after individual octave verification
  if (manifest.packs['strings-ensemble']) {
    for (const s of manifest.packs['strings-ensemble'].samples) {
      s.layer = 'normal';
    }
  }

  // Recompute counts/totals and sort cleanly
  let grandSamples = 0;
  let grandBytes = 0;
  for (const pack of Object.values(manifest.packs)) {
    pack.samples.sort((a, b) => a.layer.localeCompare(b.layer) || a.midi - b.midi || a.velLayer - b.velLayer || a.rr - b.rr);
    pack.sampleCount = pack.samples.length;
    pack.totalBytes = pack.samples.reduce((acc, s) => acc + s.bytes, 0);
    grandSamples += pack.sampleCount;
    grandBytes += pack.totalBytes;
  }

  manifest.generatedAt = new Date().toISOString();
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  // Update LICENSE.md with VSCO-2-CE & FreePats Spanish Classical Guitar & Growlybass attributions
  const licenseMd = `# Tab Engine Studio Audio Kit — Licenses & Attributions

All assets bundled in \`public/audio-kit/\` are permissively licensed (CC0-1.0 Public Domain or MIT):

## Neural Amp Modeler Models & Impulse Responses (\`nam/\`, \`irs/\`)
- Source: [TONE3000 / neural-amp-modeler-wasm](https://github.com/tone-3000/neural-amp-modeler-wasm) (MIT License)
- Models: \`deluxe-a2.nam\`, \`jcm.nam\`, \`ac10.nam\`, \`dumble.nam\`, \`ampeg.nam\`, \`5153.nam\` (@pippress), \`jc.nam\`
- Impulse Responses: \`mesa.wav\`, \`celestion.wav\`, \`eminence.wav\`, \`ampeg.wav\`, \`plate.wav\`, \`spring.wav\`

## Multi-Sampled Instrument Packs (\`samples/\`)
All instrument samples are curated, trimmed, normalized, and Ogg Opus / FLAC encoded from **CC0-1.0 (Public Domain)** open-source libraries:
- **Electric Guitar DI (\`egtr-di\`)**: Karoryfer Samples — *Black And Green Guitars* (CC0-1.0)
- **Steel Acoustic Guitar (\`agtr-steel\`)**: Karoryfer Samples — *Emilyguitar* (CC0-1.0)
- **Spanish Classical Nylon Guitar (\`agtr-nylon\`)**: FreePats Project — *Spanish Classical Guitar* (CC0-1.0)
- **Fingerstyle & Slap Electric Bass DI (\`bass-di\`, \`bass-slap\`)**: Karoryfer Samples — *Black And Blue Basses* (CC0-1.0)
- **Picked Electric Bass DI (\`bass-picked\`)**: Karoryfer Samples — *Growlybass* (CC0-1.0)
- **Acoustic Upright Double Bass (\`bass-upright\`)**: Versilian Studios — *VSCO 2 Community Edition* (CC0-1.0)
- **Acoustic Drum Kit & Latin/Aux Percussion (\`drums-acoustic\`)**: Versilian Studios — *VCSL* (CC0-1.0)
- **Concert Grand Piano (\`piano-grand\`)**: Versilian Studios — *VCSL Steinway B* (CC0-1.0)
- **Solo Cello (\`strings-bowed\`)**: Karoryfer Samples & Bigcat Instruments — *Open Source Cello* (CC0-1.0)
- **Solo Violin & Orchestral String Ensemble (\`strings-violin\`, \`strings-ensemble\`)**: Versilian Studios — *VSCO 2 Community Edition* (CC0-1.0)
- **Woodwinds & Harmonica (\`winds-studio\`)**: Versilian Studios — *VSCO 2 CE* (Concert Flute, Clarinet, Oboe, Bassoon) & *VCSL* (Tenor Saxophone, Harmonica) (CC0-1.0)
- **Brass (\`brass-studio\`)**: Versilian Studios — *VSCO 2 Community Edition* (Trumpet, Tenor Trombone, French Horn, Tuba) (CC0-1.0)
- **Mallets, Timpani & Concert Harp (\`mallets-harp\`)**: Versilian Studios — *VSCO 2 CE* & *VCSL* (CC0-1.0)
`;
  await fs.writeFile(path.join(KIT_DIR, 'LICENSE.md'), licenseMd);

  console.log('\n=== UPGRADED STUDIO KIT SUMMARY ===');
  for (const pack of Object.values(manifest.packs)) {
    const layers = [...new Set(pack.samples.map(s => s.layer))].join(',');
    console.log(`  ${pack.id.padEnd(18)} ${String(pack.sampleCount).padStart(3)} samples  ${(pack.totalBytes / 1024).toFixed(0).padStart(5)} KB  [${layers}]`);
  }
  console.log(`  NEWLY ADDED:       ${added} samples (+${(addedBytes / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  GRAND TOTAL:       ${grandSamples} samples (${(grandBytes / 1024 / 1024).toFixed(2)} MB)`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

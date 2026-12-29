/**
 * Curates, trims, pitch-verifies, normalizes, and Opus-encodes Tab Engine's
 * bundled CC0-1.0 / MIT Studio Audio Kit into `public/audio-kit/`.
 *
 * Run with: node scripts/build-audio-kit.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import encodeOpus from '@audio/encode-opus';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const KIT_DIR = path.join(PROJECT_ROOT, 'public', 'audio-kit');
const SAMPLES_DIR = path.join(KIT_DIR, 'samples');

const RAW_BG_GUITAR = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer.black-and-green-guitars/main';
const RAW_EMILY = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer.emilyguitar/master';
const RAW_BB_BASS = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer.black-and-blue-basses/main';
const RAW_CELLO = 'https://raw.githubusercontent.com/sfzinstruments/karoryfer-bigcat.cello/master';
const RAW_VCSL = 'https://raw.githubusercontent.com/sgossner/VCSL/master';

const encodePath = (urlPath) =>
  urlPath
    .split('/')
    .map(seg => encodeURIComponent(seg))
    .join('/');

/**
 * Minimal robust WAV decoder supporting 16-bit PCM, 24-bit PCM, 32-bit PCM, and 32-bit IEEE Float.
 */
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
        // WAVE_FORMAT_EXTENSIBLE: read subformat GUID first 2 bytes
        audioFormat = view.getUint16(body + 24, true);
      }
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, view.byteLength - body);
      break;
    }

    offset = body + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) {
    throw new Error('Missing data chunk in WAV');
  }

  const bytesPerSample = bitsPerSample / 8;
  const totalFrames = Math.floor(dataSize / (numChannels * bytesPerSample));
  const channels = Array.from({ length: numChannels }, () => new Float32Array(totalFrames));

  let cursor = dataOffset;
  for (let i = 0; i < totalFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(cursor, true);
      } else if (audioFormat === 1 && bitsPerSample === 16) {
        val = view.getInt16(cursor, true) / 32768;
      } else if (audioFormat === 1 && bitsPerSample === 24) {
        let int24 =
          view.getUint8(cursor) |
          (view.getUint8(cursor + 1) << 8) |
          (view.getUint8(cursor + 2) << 16);
        if (int24 & 0x800000) int24 |= ~0xffffff;
        val = int24 / 8388608;
      } else if (audioFormat === 1 && bitsPerSample === 32) {
        val = view.getInt32(cursor, true) / 2147483648;
      } else {
        throw new Error(`Unsupported WAV format=${audioFormat} bits=${bitsPerSample}`);
      }
      channels[ch][i] = val;
      cursor += bytesPerSample;
    }
  }

  return { sampleRate, channels };
}

/**
 * Simple autocorrelation pitch estimator to verify actual acoustic octave of samples.
 */
function estimateFundamentalHz(mono, sampleRate) {
  const start = Math.min(mono.length, Math.round(sampleRate * 0.08));
  const winLen = Math.min(4096, mono.length - start);
  if (winLen < 1024) return null;

  const minLag = Math.max(20, Math.floor(sampleRate / 1200));
  const maxLag = Math.min(Math.floor(winLen / 2), Math.ceil(sampleRate / 28));

  let bestLag = -1;
  let bestCorr = -Infinity;
  let energy = 0;
  for (let i = 0; i < winLen; i++) {
    const x = mono[start + i];
    energy += x * x;
  }
  if (energy < 1e-6) return null;

  const corrs = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const n = winLen - lag;
    for (let i = 0; i < n; i++) {
      sum += mono[start + i] * mono[start + i + lag];
    }
    corrs[lag] = sum / n;
    if (corrs[lag] > bestCorr) {
      bestCorr = corrs[lag];
      bestLag = lag;
    }
  }

  // Pick first strong local peak >= 85% of global max to avoid sub-harmonic locking
  const threshold = bestCorr * 0.85;
  for (let lag = minLag + 1; lag < maxLag - 1; lag++) {
    if (corrs[lag] >= threshold && corrs[lag] > corrs[lag - 1] && corrs[lag] >= corrs[lag + 1]) {
      bestLag = lag;
      break;
    }
  }

  return bestLag > 0 ? sampleRate / bestLag : null;
}

/**
 * Trims leading silence, mixes to target channels, caps duration with smooth fade-out,
 * and normalizes peak amplitude.
 */
function processSample(decoded, opts) {
  const {
    targetChannels = 1,
    maxDurationSec = 2.4,
    targetPeak = 0.88,
    silenceThreshold = 0.0025
  } = opts;

  const sr = decoded.sampleRate;
  const srcCh = decoded.channels;
  const srcLen = srcCh[0].length;

  // Build mono/stereo working copy
  let channels;
  if (targetChannels === 1) {
    const mono = new Float32Array(srcLen);
    if (srcCh.length === 1) {
      mono.set(srcCh[0]);
    } else {
      for (let i = 0; i < srcLen; i++) {
        mono[i] = 0.5 * (srcCh[0][i] + srcCh[1][i]);
      }
    }
    channels = [mono];
  } else {
    const left = new Float32Array(srcLen);
    const right = new Float32Array(srcLen);
    left.set(srcCh[0]);
    right.set(srcCh[srcCh.length > 1 ? 1 : 0]);
    channels = [left, right];
  }

  // Find peak for relative silence gate & normalization
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-6) {
    throw new Error('Sample is silent');
  }

  // Find onset (leave 2ms pre-attack so pick/stick transient isn't clipped)
  const onsetThresh = Math.max(silenceThreshold, peak * 0.015);
  let onsetIdx = 0;
  for (let i = 0; i < srcLen; i++) {
    let m = 0;
    for (const ch of channels) m = Math.max(m, Math.abs(ch[i]));
    if (m >= onsetThresh) {
      onsetIdx = Math.max(0, i - Math.round(sr * 0.002));
      break;
    }
  }

  // Find tail end (trim dead silence after decay)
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
      if (i < fadeInFrames) {
        s *= i / fadeInFrames;
      }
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
  const chCount = processed.channels.length;
  const encoder = await encodeOpus({
    sampleRate: processed.sampleRate,
    channels: chCount,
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

async function fetchBufferWithRetry(url, retries = 3) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise(r => setTimeout(r, 400 * attempt));
    }
  }
}

const NOTE_PC = {
  c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4,
  f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11
};

function noteToMidi(noteName, octaveOffset = 1) {
  const m = /^([a-g][#b]?)(-?\d+)$/i.exec(noteName);
  if (!m) throw new Error(`Bad note name: ${noteName}`);
  const pc = NOTE_PC[m[1].toLowerCase()];
  const oct = parseInt(m[2], 10);
  return (oct + octaveOffset) * 12 + pc;
}

/**
 * Defines all curated CC0-1.0 packs.
 */
function buildTaskList() {
  const tasks = [];

  // 1. Electric Guitar DI (Karoryfer Black & Green Guitars — Green guitar, written pitch octaveOffset=0)
  const egtrNotes = ['e3', 'g3', 'bb3', 'db4', 'e4', 'g4', 'bb4', 'db5', 'e5', 'g5', 'bb5', 'db6', 'e6', 'g6', 'bb6', 'd7'];
  for (const note of egtrNotes) {
    const midi = noteToMidi(note, 0); // e3 -> 40 (E2), d7 -> 86 (D6)
    for (const vel of ['f', 'mf']) {
      for (const rr of [1, 2]) {
        tasks.push({
          pack: 'egtr-di',
          layer: 'normal',
          midi,
          velLayer: vel === 'f' ? 1 : 0,
          rr: rr - 1,
          url: `${RAW_BG_GUITAR}/Samples/green/ord/twang_${note}_${vel}_rr${rr}.wav`,
          outRel: `egtr-di/ord_${midi}_v${vel === 'f' ? 1 : 0}_r${rr - 1}.ogg`,
          channels: 1,
          maxDurationSec: 2.3,
          bitrate: 56,
          verifyPitch: note === 'e3' && vel === 'f' && rr === 1
        });
      }
    }
    // Palm-mute / staccato layer (2 round robins!)
    for (const rr of [1, 2]) {
      tasks.push({
        pack: 'egtr-di',
        layer: 'palmMute',
        midi,
        velLayer: 0,
        rr: rr - 1,
        url: `${RAW_BG_GUITAR}/Samples/green/stac/staccato_${note}_rr${rr}.wav`,
        outRel: `egtr-di/pm_${midi}_r${rr - 1}.ogg`,
        channels: 1,
        maxDurationSec: 0.42,
        bitrate: 56
      });
    }
  }
  // Hammer-on / legato layer (no pick attack)
  const egtrHammerNotes = ['e3', 'a3', 'd4', 'g4', 'b4', 'e5', 'a5', 'd6', 'g6', 'b6', 'd7'];
  for (const note of egtrHammerNotes) {
    const midi = noteToMidi(note, 0);
    tasks.push({
      pack: 'egtr-di',
      layer: 'legato',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_BG_GUITAR}/Samples/green/hammer/hammer_${note}_rr1.wav`,
      outRel: `egtr-di/leg_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 1.7,
      bitrate: 56
    });
  }
  // Dead-note percussive scratches
  for (let i = 1; i <= 4; i++) {
    tasks.push({
      pack: 'egtr-di',
      layer: 'dead',
      midi: 52,
      velLayer: 0,
      rr: i - 1,
      url: `${RAW_EMILY}/noises/muted${i}_rr1.wav`,
      outRel: `egtr-di/dead_r${i - 1}.ogg`,
      channels: 1,
      maxDurationSec: 0.18,
      bitrate: 48
    });
  }

  // 2. Acoustic Guitar (Karoryfer Emily Guitar — standard C4=60, octaveOffset=1)
  const emilyNotes = ['e2', 'gb2', 'a2', 'c3', 'eb3', 'gb3', 'a3', 'c4', 'eb4', 'gb4', 'a4', 'c5', 'eb5', 'gb5', 'a5', 'c6', 'd6'];
  for (const note of emilyNotes) {
    const midi = noteToMidi(note, 1); // e2 -> 40
    for (const vel of ['f', 'mp']) {
      for (const rr of [1, 2]) {
        tasks.push({
          pack: 'agtr-steel',
          layer: 'normal',
          midi,
          velLayer: vel === 'f' ? 1 : 0,
          rr: rr - 1,
          url: `${RAW_EMILY}/notes/${note}_${vel}_rr${rr}.wav`,
          outRel: `agtr-steel/ord_${midi}_v${vel === 'f' ? 1 : 0}_r${rr - 1}.ogg`,
          channels: 1,
          maxDurationSec: 2.5,
          bitrate: 56,
          verifyPitch: note === 'e2' && vel === 'f' && rr === 1
        });
      }
    }
  }
  for (let i = 1; i <= 3; i++) {
    tasks.push({
      pack: 'agtr-steel',
      layer: 'dead',
      midi: 52,
      velLayer: 0,
      rr: i - 1,
      url: `${RAW_EMILY}/noises/muted${i}_rr1.wav`,
      outRel: `agtr-steel/dead_r${i - 1}.ogg`,
      channels: 1,
      maxDurationSec: 0.18,
      bitrate: 48
    });
  }

  // 3. Electric Bass DI (Karoryfer Black & Blue Basses — Darkblack)
  // Note: written octave on bass is 1 octave above sounding (b1=B0=23, e2=E1=28, etc.) -> we verify pitch!
  const bassNotes = ['b1', 'd2', 'e2', 'g2', 'bb2', 'db3', 'e3', 'g3', 'bb3', 'db4', 'e4', 'g4', 'bb4', 'd5'];
  for (const note of bassNotes) {
    // Written bass clef pitch is 1 octave above sounding (e2 -> 28 = E1)
    const midi = noteToMidi(note, 0);
    for (const vel of ['f', 'mp']) {
      for (const rr of [1, 2]) {
        tasks.push({
          pack: 'bass-di',
          layer: 'normal',
          midi,
          velLayer: vel === 'f' ? 1 : 0,
          rr: rr - 1,
          url: `${RAW_BB_BASS}/Samples/darkblack/reg/darkblack_${note}_${vel}_rr${rr}.wav`,
          outRel: `bass-di/ord_${midi}_v${vel === 'f' ? 1 : 0}_r${rr - 1}.ogg`,
          channels: 1,
          maxDurationSec: 2.6,
          bitrate: 56,
          verifyPitch: note === 'e2' && vel === 'f' && rr === 1
        });
      }
    }
  }
  for (const note of ['e2', 'a2', 'd3', 'g3', 'c4']) {
    const midi = noteToMidi(note, 0);
    tasks.push({
      pack: 'bass-di',
      layer: 'dead',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_BB_BASS}/Samples/darkblack/ghost/darkblack_${note}_ghost_f_rr1.wav`,
      outRel: `bass-di/ghost_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 0.35,
      bitrate: 48
    });
  }

  // 4. Acoustic Drum Kit (VCSL — CC0-1.0)
  const drumSpecs = [
    // Kick (36) — 3 velocity layers x 2 RR
    { id: 'kick_v0_r0', drumKey: 36, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v2_rr1_Sum.wav', maxDur: 0.75, ch: 2 },
    { id: 'kick_v0_r1', drumKey: 36, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v2_rr2_Sum.wav', maxDur: 0.75, ch: 2 },
    { id: 'kick_v1_r0', drumKey: 36, velLayer: 1, rr: 0, path: 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav', maxDur: 0.75, ch: 2 },
    { id: 'kick_v1_r1', drumKey: 36, velLayer: 1, rr: 1, path: 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v5_rr2_Sum.wav', maxDur: 0.75, ch: 2 },
    { id: 'kick_v2_r0', drumKey: 36, velLayer: 2, rr: 0, path: 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v7_rr1_Sum.wav', maxDur: 0.75, ch: 2 },
    { id: 'kick_v2_r1', drumKey: 36, velLayer: 2, rr: 1, path: 'Membranophones/Struck Membranophones/Bass Drum 1/BDrumNew_hit_v7_rr2_Sum.wav', maxDur: 0.75, ch: 2 },

    // Snare (38) — 3 velocity layers x 2 RR
    { id: 'snare_v0_r0', drumKey: 38, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v3_rr1_Mid.wav', maxDur: 0.7, ch: 2 },
    { id: 'snare_v0_r1', drumKey: 38, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v3_rr2_Mid.wav', maxDur: 0.7, ch: 2 },
    { id: 'snare_v1_r0', drumKey: 38, velLayer: 1, rr: 0, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v6_rr1_Mid.wav', maxDur: 0.75, ch: 2 },
    { id: 'snare_v1_r1', drumKey: 38, velLayer: 1, rr: 1, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v6_rr2_Mid.wav', maxDur: 0.75, ch: 2 },
    { id: 'snare_v2_r0', drumKey: 38, velLayer: 2, rr: 0, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v9_rr1_Mid.wav', maxDur: 0.85, ch: 2 },
    { id: 'snare_v2_r1', drumKey: 38, velLayer: 2, rr: 1, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_HitSN_v9_rr2_Mid.wav', maxDur: 0.85, ch: 2 },

    // Sidestick / Rimshot (37)
    { id: 'stick_r0', drumKey: 37, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_stick_v1_rr1_Mid.wav', maxDur: 0.4, ch: 2 },
    { id: 'stick_r1', drumKey: 37, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Snare Drum, Modern 1/Snare2_stick_v1_rr2_Mid.wav', maxDur: 0.4, ch: 2 },

    // Closed Hi-Hat (42) — 3 vel x 2 RR
    { id: 'hhc_v0_r0', drumKey: 42, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v1_rr1_Mid.wav', maxDur: 0.35, ch: 2 },
    { id: 'hhc_v0_r1', drumKey: 42, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v1_rr2_Mid.wav', maxDur: 0.35, ch: 2 },
    { id: 'hhc_v1_r0', drumKey: 42, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v3_rr1_Mid.wav', maxDur: 0.4, ch: 2 },
    { id: 'hhc_v1_r1', drumKey: 42, velLayer: 1, rr: 1, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v3_rr2_Mid.wav', maxDur: 0.4, ch: 2 },
    { id: 'hhc_v2_r0', drumKey: 42, velLayer: 2, rr: 0, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v4_rr1_Mid.wav', maxDur: 0.45, ch: 2 },
    { id: 'hhc_v2_r1', drumKey: 42, velLayer: 2, rr: 1, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitC_v4_rr2_Mid.wav', maxDur: 0.45, ch: 2 },

    // Pedal Hi-Hat (44)
    { id: 'hhp_r0', drumKey: 44, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_Close_rr1_Mid.wav', maxDur: 0.35, ch: 2 },
    { id: 'hhp_r1', drumKey: 44, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_Close_rr2_Mid.wav', maxDur: 0.35, ch: 2 },

    // Open Hi-Hat (46)
    { id: 'hho_r0', drumKey: 46, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitO_rr1_Mid.wav', maxDur: 1.4, ch: 2 },
    { id: 'hho_r1', drumKey: 46, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitO_rr2_Mid.wav', maxDur: 1.4, ch: 2 },
    { id: 'hho_loose', drumKey: 46, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Hi-Hat Cymbal/HiHat_HitLoose_rr1_Mid.wav', maxDur: 1.1, ch: 2 },

    // Toms — Low/Floor (43) & High/Mid (48) with 2 vel x 2 RR
    { id: 'tomlo_v0_r0', drumKey: 43, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_lower/tenor_f_rr1.wav', maxDur: 0.9, ch: 2 },
    { id: 'tomlo_v0_r1', drumKey: 43, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_lower/tenor_f_rr2.wav', maxDur: 0.9, ch: 2 },
    { id: 'tomlo_v1_r0', drumKey: 43, velLayer: 1, rr: 0, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_lower/tenor_ff_rr1.wav', maxDur: 0.95, ch: 2 },
    { id: 'tomlo_v1_r1', drumKey: 43, velLayer: 1, rr: 1, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_lower/tenor_ff_rr2.wav', maxDur: 0.95, ch: 2 },
    { id: 'tomhi_v0_r0', drumKey: 48, velLayer: 0, rr: 0, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_higher/tenorH_f_rr1.wav', maxDur: 0.85, ch: 2 },
    { id: 'tomhi_v0_r1', drumKey: 48, velLayer: 0, rr: 1, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_higher/tenorH_f_rr2.wav', maxDur: 0.85, ch: 2 },
    { id: 'tomhi_v1_r0', drumKey: 48, velLayer: 1, rr: 0, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_higher/tenorH_ff_rr1.wav', maxDur: 0.9, ch: 2 },
    { id: 'tomhi_v1_r1', drumKey: 48, velLayer: 1, rr: 1, path: 'Membranophones/Struck Membranophones/Legacy Toms/tenor_higher/tenorH_ff_rr2.wav', maxDur: 0.9, ch: 2 },

    // Crash 1 (49) & Crash 2 / Splash (57, 55)
    { id: 'crash1_v0', drumKey: 49, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_f1.wav', maxDur: 2.2, ch: 2 },
    { id: 'crash1_v1', drumKey: 49, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_fff1.wav', maxDur: 2.4, ch: 2 },
    { id: 'crash2_v0', drumKey: 57, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_f1.wav', maxDur: 2.0, ch: 2 },
    { id: 'crash2_v1', drumKey: 57, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 2/susCymb2_hit_fff1.wav', maxDur: 2.2, ch: 2 },

    // Ride Bow (51) & Ride Bell (53)
    { id: 'ride_v0', drumKey: 51, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_stick_mp1.wav', maxDur: 1.6, ch: 2 },
    { id: 'ride_v1', drumKey: 51, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_stick_f1.wav', maxDur: 1.8, ch: 2 },
    { id: 'bell_v0', drumKey: 53, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_bell_mf1.wav', maxDur: 1.5, ch: 2 },
    { id: 'bell_v1', drumKey: 53, velLayer: 1, rr: 0, path: 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_bell_fff1.wav', maxDur: 1.6, ch: 2 },

    // Hand Clap (39), Tambourine (54), Cowbell (56)
    { id: 'clap_r0', drumKey: 39, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Claps/Clap_rr1.wav', maxDur: 0.45, ch: 2 },
    { id: 'clap_r1', drumKey: 39, velLayer: 0, rr: 1, path: 'Idiophones/Struck Idiophones/Claps/Clap_rr2.wav', maxDur: 0.45, ch: 2 },
    { id: 'tamb_v0', drumKey: 54, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Tambourine 1/Tamb1_Hit_v2_rr1_Mid.wav', maxDur: 0.55, ch: 2 },
    { id: 'cowbell_v0', drumKey: 56, velLayer: 0, rr: 0, path: 'Idiophones/Struck Idiophones/Cowbells/Cowbell1_Hit_v3_rr1_Mid.wav', maxDur: 0.65, ch: 2 }
  ];

  for (const d of drumSpecs) {
    tasks.push({
      pack: 'drums-acoustic',
      layer: 'drum',
      midi: d.drumKey,
      velLayer: d.velLayer,
      rr: d.rr,
      url: `${RAW_VCSL}/${encodePath(d.path)}`,
      outRel: `drums-acoustic/${d.id}.ogg`,
      channels: d.ch,
      maxDurationSec: d.maxDur,
      bitrate: 80
    });
  }

  // 5. Grand Piano (VCSL Steinway B — every 4th semitone, 2 velocity layers)
  const pianoNotes = [
    'C1', 'E1', 'G#1', 'C2', 'E2', 'G#2', 'C3', 'E3', 'G#3',
    'C4', 'E4', 'G#4', 'C5', 'E5', 'G#5', 'C6', 'E6', 'G#6', 'C7'
  ];
  // VCSL Steinway B has C, D, F#, G#, A# or let's pick notes confirmed present (C, D, A#, etc.)
  // Earlier we saw A#0..6, C1..7, D1..6 — let's use C, D, A# plus check F#/G# dynamically
  const confirmedPianoNotes = [
    'A#0', 'C1', 'D1', 'A#1', 'C2', 'D2', 'A#2', 'C3', 'D3',
    'A#3', 'C4', 'D4', 'A#4', 'C5', 'D5', 'A#5', 'C6', 'D6', 'A#6', 'C7'
  ];
  void pianoNotes;
  for (const note of confirmedPianoNotes) {
    const midi = noteToMidi(note, 1);
    for (const vl of [2, 4]) {
      tasks.push({
        pack: 'piano-grand',
        layer: 'normal',
        midi,
        velLayer: vl === 4 ? 1 : 0,
        rr: 0,
        url: `${RAW_VCSL}/${encodePath(`Chordophones/Zithers/Grand Piano, Steinway B/NoSus/JHPiano_NoSus_Close_${note}_vl${vl}_rr1.wav`)}`,
        outRel: `piano-grand/pno_${midi}_v${vl === 4 ? 1 : 0}.ogg`,
        channels: 2,
        maxDurationSec: 2.4,
        bitrate: 72,
        optional: true,
        verifyPitch: note === 'C4' && vl === 4
      });
    }
  }

  // 6. Bowed Strings (Karoryfer-Bigcat Cello sustain, CC0-1.0)
  // Cello C1..C5 in repo -> verify exact acoustic octave on C2_f_d.wav!
  const celloNotes = ['C1', 'Eb1', 'Gb1', 'A1', 'C2', 'Eb2', 'Gb2', 'A2', 'C3', 'Eb3', 'Gb3', 'A3', 'C4', 'Eb4', 'Gb4', 'A4', 'C5'];
  for (const note of celloNotes) {
    // Cello lowest string is C2 (MIDI 36); repo names it C1 -> octaveOffset = 2 (verified at runtime!)
    const midi = noteToMidi(note, 2);
    tasks.push({
      pack: 'strings-bowed',
      layer: 'normal',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_CELLO}/Samples/sus/${note}_mf_d.wav`,
      outRel: `strings-bowed/str_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.6,
      bitrate: 56,
      verifyPitch: note === 'C2'
    });
  }

  // 7. Winds (VCSL Tenor Sax + Soprano Recorder / Flute)
  const saxNotes = ['A#1', 'D2', 'F#2', 'A#2', 'D3', 'F#3', 'A#3', 'D4', 'F#4', 'A#4', 'D5'];
  for (const note of saxNotes) {
    const midi = noteToMidi(note, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'sax',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VCSL}/${encodePath(`Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato/BrettTenor_NV_Main_${note}_vl3_rr1.wav`)}`,
      outRel: `winds-studio/sax_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.2,
      bitrate: 56,
      verifyPitch: note === 'D3'
    });
  }
  const fluteNotes = ['C4', 'E4', 'G#4', 'C5', 'E5', 'G5', 'C6'];
  for (const note of fluteNotes) {
    const midi = noteToMidi(note, 1);
    tasks.push({
      pack: 'winds-studio',
      layer: 'flute',
      midi,
      velLayer: 0,
      rr: 0,
      url: `${RAW_VCSL}/${encodePath(`Aerophones/Edge-blown Aerophones/Baroque Soprano Recorder/Sustain/SopRecorder_Sus_${note}_rr1_Main.wav`)}`,
      outRel: `winds-studio/flute_${midi}.ogg`,
      channels: 1,
      maxDurationSec: 2.0,
      bitrate: 56
    });
  }

  return tasks;
}

async function main() {
  await fs.mkdir(SAMPLES_DIR, { recursive: true });
  const tasks = buildTaskList();
  console.log(`Curating ${tasks.length} CC0-1.0 multi-samples into public/audio-kit/samples/...`);

  const manifestPacks = {};
  const pitchAdjustments = new Map();
  let completed = 0;
  let failed = 0;
  let totalBytes = 0;

  const CONCURRENCY = 6;
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < tasks.length) {
      const idx = nextIdx++;
      const task = tasks[idx];
      try {
        const outPath = path.join(SAMPLES_DIR, task.outRel);
        await fs.mkdir(path.dirname(outPath), { recursive: true });

        const rawWav = await fetchBufferWithRetry(task.url);
        const decoded = decodeWav(rawWav);
        const processed = processSample(decoded, {
          targetChannels: task.channels,
          maxDurationSec: task.maxDurationSec,
          targetPeak: 0.88
        });

        if (task.verifyPitch) {
          const hz = estimateFundamentalHz(processed.channels[0], processed.sampleRate);
          if (hz) {
            const detectedMidi = Math.round(69 + 12 * Math.log2(hz / 440));
            const octaveDiff = Math.round((detectedMidi - task.midi) / 12) * 12;
            console.log(
              `[Pitch Check] ${task.pack}/${task.outRel}: expected MIDI ${task.midi}, detected ${hz.toFixed(1)} Hz (MIDI ${detectedMidi}, octaveShift=${octaveDiff})`
            );
            if (octaveDiff !== 0) {
              pitchAdjustments.set(`${task.pack}:${task.layer}`, octaveDiff);
            }
          }
        }

        const opusBytes = await encodeToOggOpus(processed, task.bitrate);
        await fs.writeFile(outPath, opusBytes);
        totalBytes += opusBytes.byteLength;

        if (!manifestPacks[task.pack]) {
          manifestPacks[task.pack] = {
            id: task.pack,
            sampleCount: 0,
            totalBytes: 0,
            samples: []
          };
        }
        manifestPacks[task.pack].samples.push({
          layer: task.layer,
          midi: task.midi,
          velLayer: task.velLayer,
          rr: task.rr,
          path: `samples/${task.outRel}`,
          channels: task.channels,
          durationSec: Math.round(processed.durationSec * 1000) / 1000,
          bytes: opusBytes.byteLength
        });
        manifestPacks[task.pack].sampleCount += 1;
        manifestPacks[task.pack].totalBytes += opusBytes.byteLength;
        completed += 1;
        if (completed % 25 === 0 || completed === tasks.length) {
          console.log(`  Progress: ${completed}/${tasks.length} (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`);
        }
      } catch (err) {
        if (task.optional) {
          // Silently skip optional missing velocity/pitch
        } else {
          failed += 1;
          console.error(`  FAILED ${task.outRel}: ${err.message}`);
        }
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Apply any detected octave adjustments cleanly across the pack layer
  for (const [key, shift] of pitchAdjustments.entries()) {
    const [packId, layer] = key.split(':');
    const pack = manifestPacks[packId];
    if (!pack) continue;
    console.log(`Applying detected octave correction ${shift > 0 ? '+' : ''}${shift} semitones to ${packId} (${layer})`);
    for (const s of pack.samples) {
      if (s.layer === layer || (packId === 'egtr-di' && layer === 'normal' && (s.layer === 'palmMute' || s.layer === 'legato')) || (packId === 'bass-di' && layer === 'normal' && s.layer === 'dead')) {
        s.midi += shift;
      }
    }
  }

  // Sort samples deterministically
  for (const pack of Object.values(manifestPacks)) {
    pack.samples.sort((a, b) => a.layer.localeCompare(b.layer) || a.midi - b.midi || a.velLayer - b.velLayer || a.rr - b.rr);
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sampleRate: 48000,
    codec: 'audio/ogg;codecs=opus',
    packs: manifestPacks
  };

  await fs.writeFile(path.join(KIT_DIR, 'kit-manifest.json'), JSON.stringify(manifest, null, 2));

  const licenseMd = `# Tab Engine Studio Audio Kit — Licenses & Attributions

All assets bundled in \`public/audio-kit/\` are permissively licensed (CC0-1.0 Public Domain or MIT):

## Neural Amp Modeler Models & Impulse Responses (\`nam/\`, \`irs/\`)
- Source: [TONE3000 / neural-amp-modeler-wasm](https://github.com/tone-3000/neural-amp-modeler-wasm) (MIT License)
- Models: \`deluxe-a2.nam\`, \`jcm.nam\`, \`ac10.nam\`, \`dumble.nam\`, \`ampeg.nam\`, \`5153.nam\` (@pippress), \`jc.nam\`
- Impulse Responses: \`mesa.wav\`, \`celestion.wav\`, \`eminence.wav\`, \`ampeg.wav\`, \`plate.wav\`, \`spring.wav\`

## Multi-Sampled Instrument Packs (\`samples/\`)
All instrument samples are curated, trimmed, normalized, and Ogg Opus encoded from **CC0-1.0 (Public Domain)** open-source SFZ libraries:
- **Electric Guitar DI (\`egtr-di\`)**: Karoryfer Samples — *Black And Green Guitars* (CC0-1.0)
- **Acoustic Guitar (\`agtr-steel\`)**: Karoryfer Samples — *Emilyguitar* (CC0-1.0)
- **Electric Bass DI (\`bass-di\`)**: Karoryfer Samples — *Black And Blue Basses* (CC0-1.0)
- **Acoustic Drum Kit (\`drums-acoustic\`)**: Versilian Studios — *Versilian Community Sample Library (VCSL)* (CC0-1.0)
- **Concert Grand Piano (\`piano-grand\`)**: Versilian Studios — *VCSL Steinway B* (CC0-1.0)
- **Bowed Strings (\`strings-bowed\`)**: Karoryfer Samples & Bigcat Instruments — *Open Source Cello* (CC0-1.0)
- **Winds & Saxophone (\`winds-studio\`)**: Versilian Studios — *VCSL Tenor Saxophone & Baroque Soprano Recorder* (CC0-1.0)
`;
  await fs.writeFile(path.join(KIT_DIR, 'LICENSE.md'), licenseMd);

  console.log('\n=== KIT SUMMARY ===');
  for (const pack of Object.values(manifestPacks)) {
    console.log(`  ${pack.id.padEnd(16)} ${String(pack.sampleCount).padStart(3)} samples   ${(pack.totalBytes / 1024).toFixed(0).padStart(5)} KB`);
  }
  console.log(`  TOTAL SAMPLES:   ${completed} succeeded, ${failed} failed, ${(totalBytes / 1024 / 1024).toFixed(2)} MB`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

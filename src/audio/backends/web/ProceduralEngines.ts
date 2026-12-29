import type { PerformanceNoteEvent } from '../../types';

const midiToFreq = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/**
 * Schedules a procedural Vintage Tine Electric Piano (Rhodes-style FM/additive bell + warm body)
 * onto an OfflineAudioContext. Zero sample bytes required.
 */
export const scheduleRhodesElectricPiano = (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  destination: AudioNode,
  preRollSec: number
): void => {
  // Subtle stereo tremolo bus
  const sum = ctx.createGain();
  sum.gain.value = 0.55;

  const panner = ctx.createStereoPanner();
  const tremLfo = ctx.createOscillator();
  const tremDepth = ctx.createGain();
  tremLfo.frequency.value = 4.2;
  tremDepth.gain.value = 0.28;
  tremLfo.connect(tremDepth);
  tremDepth.connect(panner.pan);
  tremLfo.start(0);

  const warmth = ctx.createBiquadFilter();
  warmth.type = 'lowshelf';
  warmth.frequency.value = 260;
  warmth.gain.value = 3.0;

  sum.connect(warmth);
  warmth.connect(panner);
  panner.connect(destination);

  for (const ev of events) {
    const t0 = Math.max(0, preRollSec + ev.startSec);
    const dur = Math.max(0.08, ev.durationSec);
    const tEnd = t0 + dur + 0.35;
    const f0 = midiToFreq(ev.midiPitch);
    const vel = ev.velocity;

    // Fundamental warm sine + soft 2nd harmonic
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(f0, t0);

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(f0 * 2, t0);
    const osc2Gain = ctx.createGain();
    osc2Gain.gain.setValueAtTime(0.18 * vel, t0);
    osc2Gain.gain.exponentialRampToValueAtTime(0.001, t0 + Math.min(0.65, dur + 0.15));

    // Classic Rhodes metallic tine ping (high partial, fast decay scaled by velocity)
    const tine = ctx.createOscillator();
    tine.type = 'sine';
    tine.frequency.setValueAtTime(f0 * 7, t0);
    const tineGain = ctx.createGain();
    tineGain.gain.setValueAtTime(0.0001, t0);
    tineGain.gain.linearRampToValueAtTime(0.24 * vel * vel, t0 + 0.004);
    tineGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);

    const env = ctx.createGain();
    const tDecayPivot = t0 + Math.min(0.55, dur);
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.45 * vel, t0 + 0.006);
    env.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.26 * vel), tDecayPivot);
    if (t0 + dur > tDecayPivot + 0.01) {
      const extraSec = t0 + dur - tDecayPivot;
      const tailSustain = Math.max(0.001, 0.26 * vel * Math.max(0.2, Math.exp(-extraSec / 4.5)));
      env.gain.exponentialRampToValueAtTime(tailSustain, t0 + dur);
    }
    env.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    osc1.connect(env);
    osc2.connect(osc2Gain);
    osc2Gain.connect(env);
    tine.connect(tineGain);
    tineGain.connect(env);
    env.connect(sum);

    osc1.start(t0);
    osc2.start(t0);
    tine.start(t0);
    osc1.stop(tEnd + 0.02);
    osc2.stop(tEnd + 0.02);
    tine.stop(t0 + 0.18);
  }
};

/**
 * Schedules a procedural Hammond B3 Tonewheel Rock Organ with drawbar harmonics,
 * subtle overdrive, and rotary speaker modulation. Zero sample bytes required.
 */
export const scheduleHammondOrgan = (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  destination: AudioNode,
  preRollSec: number
): void => {
  const sum = ctx.createGain();
  sum.gain.value = 0.42;

  // Classic B3 rock drawbar harmonic multipliers & weights (888000000 + percussion 3rd)
  const drawbars: Array<{ mult: number; gain: number }> = [
    { mult: 0.5, gain: 0.55 }, // 16' sub
    { mult: 1.0, gain: 1.0 },  // 8' fundamental
    { mult: 1.5, gain: 0.65 }, // 5 1/3' fifth
    { mult: 2.0, gain: 0.72 }, // 4' octave
    { mult: 3.0, gain: 0.35 }, // 2 2/3'
    { mult: 4.0, gain: 0.28 }  // 2'
  ];

  // Gentle Leslie overdrive + rotary stereo pitch/amp modulation
  const drive = ctx.createWaveShaper();
  const curve = new Float32Array(new ArrayBuffer(1024 * 4));
  for (let i = 0; i < 1024; i++) {
    const x = (i / 1023) * 2 - 1;
    curve[i] = Math.tanh(x * 2.2);
  }
  drive.curve = curve;

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.value = 4600;

  const panner = ctx.createStereoPanner();
  const rotLfo = ctx.createOscillator();
  const rotDepth = ctx.createGain();
  rotLfo.frequency.value = 5.6; // Fast Leslie swirl
  rotDepth.gain.value = 0.38;
  rotLfo.connect(rotDepth);
  rotDepth.connect(panner.pan);
  rotLfo.start(0);

  sum.connect(drive);
  drive.connect(lpf);
  lpf.connect(panner);
  panner.connect(destination);

  for (const ev of events) {
    const t0 = Math.max(0, preRollSec + ev.startSec);
    const dur = Math.max(0.05, ev.durationSec);
    const tEnd = t0 + dur + 0.06;
    const f0 = midiToFreq(ev.midiPitch);
    const vel = 0.65 + 0.35 * ev.velocity;

    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, t0);
    noteGain.gain.linearRampToValueAtTime(0.28 * vel, t0 + 0.008);
    noteGain.gain.setValueAtTime(0.28 * vel, t0 + dur);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
    noteGain.connect(sum);

    for (const db of drawbars) {
      const freq = f0 * db.mult;
      if (freq > 14000) continue;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      const g = ctx.createGain();
      g.gain.value = db.gain * 0.25;
      osc.connect(g);
      g.connect(noteGain);
      osc.start(t0);
      osc.stop(tEnd + 0.02);
    }
  }
};

/**
 * Schedules procedural Analog Poly Synth Lead or Lush Stereo Pad. Zero sample bytes required.
 */
export const scheduleAnalogSynth = (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  destination: AudioNode,
  preRollSec: number,
  mode: 'lead' | 'pad'
): void => {
  const isPad = mode === 'pad';
  const sumL = ctx.createGain();
  const sumR = ctx.createGain();
  sumL.gain.value = isPad ? 0.38 : 0.48;
  sumR.gain.value = isPad ? 0.38 : 0.48;

  const merger = ctx.createChannelMerger(2);
  sumL.connect(merger, 0, 0);
  sumR.connect(merger, 0, 1);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.ratio.value = 3;
  merger.connect(comp);
  comp.connect(destination);

  for (const ev of events) {
    const t0 = Math.max(0, preRollSec + ev.startSec);
    const dur = Math.max(0.06, ev.durationSec);
    const attack = isPad ? Math.min(0.32, dur * 0.45) : 0.012;
    const release = isPad ? 0.55 : 0.14;
    const tEnd = t0 + dur + release;
    const f0 = midiToFreq(ev.midiPitch);
    const vel = ev.velocity;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = isPad ? 1.4 : 3.2;
    const startCutoff = isPad ? 700 + vel * 1400 : 1200 + vel * 3800;
    const sustainCutoff = isPad ? 1800 + vel * 1200 : 900 + vel * 1500;
    filter.frequency.setValueAtTime(isPad ? 450 : startCutoff, t0);
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(120, sustainCutoff),
      t0 + (isPad ? Math.max(0.2, attack * 1.4) : Math.min(0.22, dur))
    );

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.36 * vel, t0 + attack);
    env.gain.setValueAtTime(0.32 * vel, t0 + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, tEnd);

    // Pair of detuned oscillators spread slightly left/right for rich analog width
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(f0, t0);
    oscA.detune.setValueAtTime(isPad ? -9 : -5, t0);

    const oscB = ctx.createOscillator();
    oscB.type = isPad ? 'sawtooth' : 'square';
    oscB.frequency.setValueAtTime(f0, t0);
    oscB.detune.setValueAtTime(isPad ? 9 : 5, t0);

    if (ev.bendCurve && ev.bendCurve.length > 0) {
      for (const pt of ev.bendCurve) {
        const ptTime = t0 + pt.position * dur;
        const cents = pt.semitones * 100;
        oscA.detune.linearRampToValueAtTime((isPad ? -9 : -5) + cents, ptTime);
        oscB.detune.linearRampToValueAtTime((isPad ? 9 : 5) + cents, ptTime);
      }
    }

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(env);
    env.connect(sumL);
    env.connect(sumR);

    oscA.start(t0);
    oscB.start(t0);
    oscA.stop(tEnd + 0.02);
    oscB.stop(tEnd + 0.02);
  }
};

/**
 * Schedules a warm formant-filtered Studio Choir / Vocal Pad for vocal tracks.
 */
export const scheduleFormantVocals = (
  ctx: OfflineAudioContext,
  events: PerformanceNoteEvent[],
  destination: AudioNode,
  preRollSec: number
): void => {
  const sum = ctx.createGain();
  sum.gain.value = 0.5;

  // Classic "Ah / Ooh" vocal formant filter bank (F1=650 Hz, F2=1120 Hz, F3=2550 Hz)
  const f1 = ctx.createBiquadFilter();
  f1.type = 'bandpass';
  f1.frequency.value = 650;
  f1.Q.value = 4.5;

  const f2 = ctx.createBiquadFilter();
  f2.type = 'bandpass';
  f2.frequency.value = 1120;
  f2.Q.value = 5.5;

  const f3 = ctx.createBiquadFilter();
  f3.type = 'bandpass';
  f3.frequency.value = 2550;
  f3.Q.value = 7.0;

  const g1 = ctx.createGain();
  g1.gain.value = 1.0;
  const g2 = ctx.createGain();
  g2.gain.value = 0.65;
  const g3 = ctx.createGain();
  g3.gain.value = 0.25;

  sum.connect(f1);
  sum.connect(f2);
  sum.connect(f3);
  f1.connect(g1);
  f2.connect(g2);
  f3.connect(g3);
  g1.connect(destination);
  g2.connect(destination);
  g3.connect(destination);

  for (const ev of events) {
    const t0 = Math.max(0, preRollSec + ev.startSec);
    const dur = Math.max(0.08, ev.durationSec);
    const attack = Math.min(0.14, dur * 0.35);
    const release = 0.28;
    const tEnd = t0 + dur + release;
    const f0 = midiToFreq(ev.midiPitch);
    const vel = ev.velocity;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.55 * vel, t0 + attack);
    env.gain.setValueAtTime(0.5 * vel, t0 + dur);
    env.gain.exponentialRampToValueAtTime(0.0001, tEnd);
    env.connect(sum);

    const vib = ctx.createOscillator();
    vib.frequency.value = 5.4;
    const vibDepth = ctx.createGain();
    vibDepth.gain.setValueAtTime(0, t0);
    vibDepth.gain.linearRampToValueAtTime(16, t0 + 0.22);
    vib.connect(vibDepth);

    for (const detune of [-7, 0, 7]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f0, t0);
      osc.detune.setValueAtTime(detune, t0);
      vibDepth.connect(osc.detune);
      osc.connect(env);
      osc.start(t0);
      osc.stop(tEnd + 0.02);
    }
    vib.start(t0);
    vib.stop(tEnd + 0.02);
  }
};

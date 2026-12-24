export type VoiceFxId =
  | 'echo-reverb'
  | 'bass-boom'
  | 'radio-megaphone'
  | 'laser-drop'
  | 'studio-clean';

export interface VoiceFxPreset {
  id: VoiceFxId;
  name: string;
  tagline: string;
}

export const VOICE_FX_PRESETS: VoiceFxPreset[] = [
  {
    id: 'echo-reverb',
    name: 'Club Echo + Hall',
    tagline: 'DJ repeat echo tail + stadium hall reverb',
  },
  {
    id: 'bass-boom',
    name: 'Bass Drop Boom',
    tagline: 'Sub-bass boom impact under DJ name drop',
  },
  {
    id: 'radio-megaphone',
    name: 'Roadshow Radio',
    tagline: 'Punchy sound-system megaphone + slap echo',
  },
  {
    id: 'laser-drop',
    name: 'Laser Drop FX',
    tagline: 'DJ laser sweep cue + stereo 1/8th delay',
  },
  {
    id: 'studio-clean',
    name: 'Clean Studio HD',
    tagline: 'Crisp broadcast vocal compression + air',
  },
];

const impulseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

function getHallImpulseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const existing = impulseCache.get(ctx);
  if (existing) return existing;

  const sampleRate = ctx.sampleRate;
  const durationSec = 1.35;
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  let seed = 0x5a17c0de;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, 2.75);
      // Warm damped reverb tail (low-passed diffuse noise)
      lp = lp * 0.62 + nextRand() * 0.38;
      data[i] = lp * env * 0.55;
    }
  }

  impulseCache.set(ctx, buffer);
  return buffer;
}

function createMegaphoneCurve(): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * 2.2) * 0.92;
  }
  return curve;
}

const sharedMegaphoneCurve = createMegaphoneCurve();

export function scheduleVoiceFxCue(
  ctx: BaseAudioContext,
  destination: AudioNode,
  startTime: number,
  fxId: VoiceFxId
): number {
  if (fxId === 'bass-boom') {
    const osc = ctx.createOscillator();
    const subOsc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lp = ctx.createBiquadFilter();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(102, startTime);
    osc.frequency.exponentialRampToValueAtTime(36, startTime + 0.55);

    subOsc.type = 'triangle';
    subOsc.frequency.setValueAtTime(150, startTime);
    subOsc.frequency.exponentialRampToValueAtTime(48, startTime + 0.35);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240, startTime);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(0.68, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.72);

    osc.connect(lp);
    subOsc.connect(lp);
    lp.connect(gain);
    gain.connect(destination);

    osc.start(startTime);
    subOsc.start(startTime);
    osc.stop(startTime + 0.76);
    subOsc.stop(startTime + 0.76);
    return 0.04;
  }

  if (fxId === 'laser-drop') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lp = ctx.createBiquadFilter();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1450, startTime);
    osc.frequency.exponentialRampToValueAtTime(110, startTime + 0.2);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2600, startTime);
    lp.frequency.exponentialRampToValueAtTime(380, startTime + 0.2);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(0.32, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.22);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(destination);

    osc.start(startTime);
    osc.stop(startTime + 0.24);
    return 0.16;
  }

  return 0;
}

export function scheduleProcessedVoiceDrop(
  ctx: BaseAudioContext,
  destination: AudioNode,
  voiceBuffer: AudioBuffer,
  startTime: number,
  fxId: VoiceFxId,
  bpm: number
): { source: AudioBufferSourceNode; voiceStart: number; tailEnd: number } {
  const cueOffset = scheduleVoiceFxCue(ctx, destination, startTime, fxId);
  const voiceStart = startTime + cueOffset;

  const src = ctx.createBufferSource();
  src.buffer = voiceBuffer;

  // Broadcast vocal chain: Rumble cut + DJ presence + compression
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = fxId === 'radio-megaphone' ? 320 : 95;

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.value = fxId === 'radio-megaphone' ? 3900 : 14000;

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = fxId === 'radio-megaphone' ? 1850 : 3200;
  presence.Q.value = fxId === 'radio-megaphone' ? 1.6 : 1.1;
  presence.gain.value = fxId === 'radio-megaphone' ? 5.0 : 3.4;

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 12;
  comp.ratio.value = 4.5;
  comp.attack.value = 0.004;
  comp.release.value = 0.12;

  src.connect(hpf);
  hpf.connect(lpf);

  if (fxId === 'radio-megaphone') {
    const shaper = ctx.createWaveShaper();
    shaper.curve = sharedMegaphoneCurve;
    shaper.oversample = '2x';
    lpf.connect(presence);
    presence.connect(shaper);
    shaper.connect(comp);
  } else {
    lpf.connect(presence);
    presence.connect(comp);
  }

  const dryGain = ctx.createGain();
  dryGain.gain.value = fxId === 'radio-megaphone' ? 0.96 : 1.05;
  comp.connect(dryGain);
  dryGain.connect(destination);

  let extraTailSec = 0.25;

  // Club Echo (BPM-synced DJ repeat tail)
  if (fxId === 'echo-reverb' || fxId === 'laser-drop' || fxId === 'radio-megaphone') {
    const delayTime =
      fxId === 'radio-megaphone'
        ? 0.115
        : Math.max(0.14, Math.min(0.45, (60 / Math.max(70, Math.min(170, bpm))) * 0.5));

    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = delayTime;

    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'bandpass';
    echoFilter.frequency.value = 1550;
    echoFilter.Q.value = 0.7;

    const feedback = ctx.createGain();
    feedback.gain.value = fxId === 'radio-megaphone' ? 0.22 : 0.34;

    const echoWet = ctx.createGain();
    echoWet.gain.value = fxId === 'radio-megaphone' ? 0.26 : 0.34;

    comp.connect(echoFilter);
    echoFilter.connect(delay);
    delay.connect(feedback);
    feedback.connect(echoFilter);
    delay.connect(echoWet);
    echoWet.connect(destination);

    extraTailSec = Math.max(extraTailSec, delayTime * 3.5);
  }

  // Stadium / Club Hall Reverb
  if (fxId === 'echo-reverb' || fxId === 'bass-boom' || fxId === 'studio-clean') {
    const convolver = ctx.createConvolver();
    convolver.buffer = getHallImpulseBuffer(ctx);

    const reverbWet = ctx.createGain();
    reverbWet.gain.value =
      fxId === 'echo-reverb' ? 0.26 : fxId === 'bass-boom' ? 0.18 : 0.08;

    comp.connect(convolver);
    convolver.connect(reverbWet);
    reverbWet.connect(destination);

    extraTailSec = Math.max(extraTailSec, fxId === 'studio-clean' ? 0.35 : 1.25);
  }

  src.start(voiceStart);

  return {
    source: src,
    voiceStart,
    tailEnd: voiceStart + voiceBuffer.duration + extraTailSec,
  };
}

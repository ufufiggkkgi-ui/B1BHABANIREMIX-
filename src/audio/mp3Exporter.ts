import { Mp3Encoder } from '@breezystack/lamejs';
import { VoiceFxId, scheduleProcessedVoiceDrop } from './voiceFxProcessor';
import { Id3Metadata, buildId3v23Tag, resolveCoverArtForExport } from './id3Writer';
import {
  DEFAULT_MASTER_CEILING_DB,
  DEFAULT_TARGET_MASTER_RMS_DB,
  MasteringProfile,
  computeNormalizationGain,
} from './autoMastering';

export interface ExportMixOptions {
  trackName: string;
  bassBoostDb: number;
  beatBoostDb?: number;
  bassFreqHz: number;
  trebleBoostDb: number;
  deckVolume: number;
  djEchoLevel: number;
  bpm: number;
  autoDjMixEnabled: boolean;
  remixVolume: number;
  autoFades: boolean;
  tagIntervalSec: number;
  includeIntroTag: boolean;
  autoDuck: boolean;
  voiceFx: VoiceFxId;
  sidechainRatio?: number;
  subHarmonicHz?: number;
  limiterThresholdDb?: number;
  dynamicSubEnabled?: boolean;
  beatTimes?: number[];
  barSemitones?: number[];
  barBassBoosts?: number[];
  barRoles?: string[];
  id3?: Id3Metadata;
  autoMasterEnabled?: boolean;
  masteringProfile?: MasteringProfile | null;
}

export interface ExportMixResult {
  blob: Blob;
  fileName: string;
  durationSec: number;
  sizeBytes: number;
  tagCount: number;
  id3Applied: boolean;
  id3FrameCount: number;
  hasCoverArt: boolean;
  id3Title: string;
  id3Artist: string;
  autoMasterApplied: boolean;
  finalRmsDb?: number;
  normalizationGainDb?: number;
  effectiveBassDb?: number;
}

function floatToInt16(floatSamples: Float32Array): Int16Array {
  const out = new Int16Array(floatSamples.length);
  for (let i = 0; i < floatSamples.length; i++) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

function createSoftTubeCurve(): Float32Array<ArrayBuffer> {
  const samples = 2049;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * 1.25) / Math.tanh(1.25);
  }
  return curve;
}

function sanitizeFileName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .trim();
  return cleaned || 'B1_DJ_Mix';
}

/**
 * Pre-renders the processed AI DJ voice drop (EQ, compression, FX cue, echo & reverb tail)
 * once in a tiny OfflineAudioContext so the full-song export doesn't instantiate repeated
 * ConvolverNodes and DelayNode feedback loops across the whole track.
 */
async function renderProcessedVoiceOnce(
  voiceBuffer: AudioBuffer,
  voiceFx: VoiceFxId,
  bpm: number,
  sampleRate: number
): Promise<{ buffer: AudioBuffer; voiceStartOffset: number }> {
  const maxTailSec = 2.0;
  const totalSec = Math.max(0.5, voiceBuffer.duration + maxTailSec);
  const frames = Math.max(1, Math.ceil(totalSec * sampleRate));
  const ctx = new OfflineAudioContext(2, frames, sampleRate);

  const bus = ctx.createGain();
  bus.gain.value = 1.0;
  bus.connect(ctx.destination);

  const scheduled = scheduleProcessedVoiceDrop(ctx, bus, voiceBuffer, 0, voiceFx, bpm);
  const rendered = await ctx.startRendering();
  return {
    buffer: rendered,
    voiceStartOffset: scheduled.voiceStart,
  };
}

/**
 * Fast pure-JS synthesis of the Dynamic Sub-Bass Synth layer into a single AudioBuffer
 * so OfflineAudioContext renders 1 lightweight buffer source instead of 3,000+ OscillatorNodes.
 */
function buildDynamicSubSynthBuffer(
  ctx: BaseAudioContext,
  durationSec: number,
  sampleRate: number,
  beatTimes: number[],
  beatSec: number,
  subHarmonicHz: number,
  options: ExportMixOptions
): AudioBuffer {
  const totalFrames = Math.max(1, Math.ceil(durationSec * sampleRate));
  const buffer = ctx.createBuffer(1, totalFrames, sampleRate);
  const data = buffer.getChannelData(0);
  const twoPi = Math.PI * 2;

  const writeSubPulse = (
    whenSec: number,
    freqHz: number,
    durSec: number,
    amplitude: number
  ) => {
    const startIdx = Math.max(0, Math.floor(whenSec * sampleRate));
    const pulseFrames = Math.floor(durSec * sampleRate);
    const endIdx = Math.min(totalFrames, startIdx + pulseFrames);
    if (endIdx <= startIdx) return;

    const attackFrames = Math.max(1, Math.floor(Math.min(0.065, durSec * 0.16) * sampleRate));
    const decayFrames = Math.max(1, endIdx - startIdx - attackFrames);

    for (let idx = startIdx; idx < endIdx; idx++) {
      const n = idx - startIdx;
      const t = n / sampleRate;
      const env =
        n < attackFrames
          ? (n / attackFrames) * amplitude
          : amplitude * Math.pow(0.002, (n - attackFrames) / decayFrames);

      const sine = Math.sin(twoPi * freqHz * t);
      // Band-limited 2x triangle approximation (fundamental + 3rd harmonic at 2x pitch)
      const phase2 = (freqHz * 2 * t) % 1;
      const tri2 = 1 - 4 * Math.abs(Math.round(phase2 - 0.25) - (phase2 - 0.25));
      data[idx] += (sine + 0.18 * tri2) * env;
    }
  };

  let lastSubTime = -1;
  for (let i = 0; i < beatTimes.length; i++) {
    const bt = beatTimes[i];
    if (bt < 0 || bt >= durationSec - 0.15) continue;
    if (bt - lastSubTime < Math.max(0.2, beatSec * 0.42)) continue;
    lastSubTime = bt;

    const barIndex = Math.floor(i / 4);
    const role = options.barRoles?.[barIndex] ?? 'groove';
    const barBoost = options.barBassBoosts?.[barIndex] ?? 1.05;

    let subHz = subHarmonicHz;
    if (options.barSemitones && options.barSemitones.length > 0) {
      const semi = options.barSemitones[barIndex % options.barSemitones.length] ?? 0;
      let keyHz = 55 * Math.pow(2, semi / 12);
      while (keyHz > 64) keyHz /= 2;
      while (keyHz < 40) keyHz *= 2;
      subHz = subHarmonicHz * 0.45 + keyHz * 0.55;
    }
    subHz = Math.max(38, Math.min(68, subHz));

    const roleWeight =
      role === 'intro' ? 0.55 : role === 'breakdown' ? 0.85 : role === 'drop' ? 1.0 : 0.88;
    const amp = Math.min(0.92, 0.7 * roleWeight * Math.min(1.2, barBoost));
    const voiceDur = Math.min(beatSec * 0.86, 0.52);

    writeSubPulse(bt, subHz, voiceDur, amp);

    if ((role === 'drop' || role === 'groove') && bt + beatSec * 0.5 < durationSec - 0.1) {
      writeSubPulse(
        bt + beatSec * 0.5,
        subHz,
        Math.min(beatSec * 0.42, 0.24),
        amp * 0.6
      );
    }
  }

  return buffer;
}

export async function renderAndEncodeMp3(
  songBuffer: AudioBuffer,
  remixBuffer: AudioBuffer | null,
  voiceBuffer: AudioBuffer | null,
  options: ExportMixOptions,
  onProgress: (stage: 'rendering' | 'encoding', percent: number) => void
): Promise<ExportMixResult> {
  const sampleRate = 44100;
  const channels = 2;
  const duration = songBuffer.duration;
  const totalFrames = Math.max(1, Math.ceil(duration * sampleRate));

  onProgress('rendering', 12);

  // Pre-render processed voice drop once (fast ~2s offline render) if voice drops are active
  const dropTimestamps: number[] = [];
  if (voiceBuffer) {
    const tagDur = voiceBuffer.duration;
    if (options.includeIntroTag && duration > tagDur + 1.2) {
      dropTimestamps.push(1.0);
    }
    if (options.tagIntervalSec > 0) {
      for (
        let t = options.tagIntervalSec;
        t < duration - Math.max(1.5, tagDur);
        t += options.tagIntervalSec
      ) {
        if (dropTimestamps.length === 0 || t - dropTimestamps[dropTimestamps.length - 1] >= tagDur + 2) {
          dropTimestamps.push(t);
        }
      }
    }
  }

  let preparedVoice: { buffer: AudioBuffer; voiceStartOffset: number } | null = null;
  if (voiceBuffer && dropTimestamps.length > 0) {
    preparedVoice = await renderProcessedVoiceOnce(
      voiceBuffer,
      options.voiceFx,
      options.bpm,
      sampleRate
    );
  }

  onProgress('rendering', 28);

  const offlineCtx = new OfflineAudioContext(channels, totalFrames, sampleRate);

  // Master Fade-In / Fade-Out envelope + Master Limiter (-0.1 dB)
  const masterGain = offlineCtx.createGain();
  if (options.autoFades && duration > 6) {
    const fadeInEnd = Math.min(1.5, duration * 0.15);
    const fadeOutStart = Math.max(fadeInEnd + 0.5, duration - 3.5);
    masterGain.gain.setValueAtTime(0.01, 0);
    masterGain.gain.linearRampToValueAtTime(1.0, fadeInEnd);
    masterGain.gain.setValueAtTime(1.0, fadeOutStart);
    masterGain.gain.linearRampToValueAtTime(0.001, duration);
  } else {
    masterGain.gain.setValueAtTime(1.0, 0);
  }
  masterGain.connect(offlineCtx.destination);

  const limiterThresholdDb = Math.max(-6, Math.min(-0.1, options.limiterThresholdDb ?? -0.1));
  const sidechainRatio = Math.max(1, Math.min(12, options.sidechainRatio ?? 4));
  const subHarmonicHz = Math.max(35, Math.min(70, options.subHarmonicHz ?? 50));

  const masterLimiter = offlineCtx.createDynamicsCompressor();
  masterLimiter.threshold.value = limiterThresholdDb;
  masterLimiter.knee.value = 0;
  masterLimiter.ratio.value = 20;
  masterLimiter.attack.value = 0.0008;
  masterLimiter.release.value = 0.045;
  masterLimiter.connect(masterGain);

  const masterAirFilter = offlineCtx.createBiquadFilter();
  masterAirFilter.type = 'highshelf';
  masterAirFilter.frequency.value = 9500;
  masterAirFilter.gain.value = 1.8;
  masterAirFilter.connect(masterLimiter);

  const compressor = offlineCtx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 12;
  compressor.ratio.value = sidechainRatio;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.14;
  compressor.connect(masterAirFilter);

  const autoMasterActive = Boolean(options.autoMasterEnabled && options.masteringProfile);
  const mp = options.masteringProfile ?? null;
  const effectiveBassDb =
    autoMasterActive && mp ? Math.min(options.bassBoostDb, mp.maxSafeBassDb) : options.bassBoostDb;
  const inputTrimGain = autoMasterActive && mp ? mp.inputTrimGain : 1.0;

  // Clean 24 dB/oct 3-Band Linkwitz-Riley-style Crossover Separation @ 150 Hz & 3500 Hz:
  //   Low  (<150Hz):      LP A -> LP B -> 30Hz HP -> Sub Weight -> Low-Shelf -> 105Hz Punch -> Beat Gain -> Tube Shaper -> Low Comp -> Makeup -> songGain
  //   Mid  (150-3500Hz):  HP150 A -> HP150 B -> LP3500 A -> LP3500 B -> 275Hz Mud Carve -> 2.8kHz Vocal Clarity -> Mid Comp -> Makeup -> songGain
  //   High (>3500Hz):     HP3500 A -> HP3500 B -> High-Shelf Air/Treble -> High Comp -> Makeup -> songGain
  const songSource = offlineCtx.createBufferSource();
  songSource.buffer = songBuffer;

  const songInputTrim = offlineCtx.createGain();
  songInputTrim.gain.value = inputTrimGain;
  songSource.connect(songInputTrim);

  const lowCrossHz = 150;
  const highCrossHz = 3500;

  const lowPassCrossoverA = offlineCtx.createBiquadFilter();
  lowPassCrossoverA.type = 'lowpass';
  lowPassCrossoverA.frequency.value = lowCrossHz;
  lowPassCrossoverA.Q.value = Math.SQRT1_2;

  const lowPassCrossoverB = offlineCtx.createBiquadFilter();
  lowPassCrossoverB.type = 'lowpass';
  lowPassCrossoverB.frequency.value = lowCrossHz;
  lowPassCrossoverB.Q.value = Math.SQRT1_2;

  const midHighPassCrossoverA = offlineCtx.createBiquadFilter();
  midHighPassCrossoverA.type = 'highpass';
  midHighPassCrossoverA.frequency.value = lowCrossHz;
  midHighPassCrossoverA.Q.value = Math.SQRT1_2;

  const midHighPassCrossoverB = offlineCtx.createBiquadFilter();
  midHighPassCrossoverB.type = 'highpass';
  midHighPassCrossoverB.frequency.value = lowCrossHz;
  midHighPassCrossoverB.Q.value = Math.SQRT1_2;

  const midLowPassCrossoverA = offlineCtx.createBiquadFilter();
  midLowPassCrossoverA.type = 'lowpass';
  midLowPassCrossoverA.frequency.value = highCrossHz;
  midLowPassCrossoverA.Q.value = Math.SQRT1_2;

  const midLowPassCrossoverB = offlineCtx.createBiquadFilter();
  midLowPassCrossoverB.type = 'lowpass';
  midLowPassCrossoverB.frequency.value = highCrossHz;
  midLowPassCrossoverB.Q.value = Math.SQRT1_2;

  const highPassCrossoverA = offlineCtx.createBiquadFilter();
  highPassCrossoverA.type = 'highpass';
  highPassCrossoverA.frequency.value = highCrossHz;
  highPassCrossoverA.Q.value = Math.SQRT1_2;

  const highPassCrossoverB = offlineCtx.createBiquadFilter();
  highPassCrossoverB.type = 'highpass';
  highPassCrossoverB.frequency.value = highCrossHz;
  highPassCrossoverB.Q.value = Math.SQRT1_2;

  // Low Band (<150Hz)
  const subSonicFilter = offlineCtx.createBiquadFilter();
  subSonicFilter.type = 'highpass';
  subSonicFilter.frequency.value = 30;
  subSonicFilter.Q.value = Math.SQRT1_2;

  const subWeightFilter = offlineCtx.createBiquadFilter();
  subWeightFilter.type = 'peaking';
  subWeightFilter.frequency.value = subHarmonicHz;
  subWeightFilter.Q.value = 0.9;
  subWeightFilter.gain.value = Math.min(5, Math.round(effectiveBassDb * 0.22));

  const bassFilter = offlineCtx.createBiquadFilter();
  bassFilter.type = 'lowshelf';
  bassFilter.frequency.value = options.bassFreqHz;
  bassFilter.gain.value = effectiveBassDb;

  const bassPunchFilter = offlineCtx.createBiquadFilter();
  bassPunchFilter.type = 'peaking';
  bassPunchFilter.frequency.value = 105;
  bassPunchFilter.Q.value = 1.35;
  bassPunchFilter.gain.value = Math.round(effectiveBassDb * 0.3);

  // Beat-triggered dynamic bass boost applied as scalar GainNode automation on isolated <150Hz lane
  const lowBandBeatGain = offlineCtx.createGain();
  lowBandBeatGain.gain.setValueAtTime(1.0, 0);

  const softTubeCurve = createSoftTubeCurve();
  const lowBandShaper = offlineCtx.createWaveShaper();
  lowBandShaper.curve = softTubeCurve;
  lowBandShaper.oversample = 'none';

  const lowBandCompressor = offlineCtx.createDynamicsCompressor();
  lowBandCompressor.threshold.value = autoMasterActive && mp ? mp.multiband.low.threshold : -15;
  lowBandCompressor.knee.value = autoMasterActive && mp ? mp.multiband.low.knee : 6;
  lowBandCompressor.ratio.value = autoMasterActive && mp ? mp.multiband.low.ratio : 4;
  lowBandCompressor.attack.value = autoMasterActive && mp ? mp.multiband.low.attack : 0.004;
  lowBandCompressor.release.value = autoMasterActive && mp ? mp.multiband.low.release : 0.11;

  const lowBandMakeupGain = offlineCtx.createGain();
  lowBandMakeupGain.gain.value = autoMasterActive && mp ? mp.multiband.low.makeupGain : 1.0;

  // Mid / Vocal Band (150–3500Hz)
  const midMudCutFilter = offlineCtx.createBiquadFilter();
  midMudCutFilter.type = 'peaking';
  midMudCutFilter.frequency.value = 275;
  midMudCutFilter.Q.value = 1.3;
  midMudCutFilter.gain.value =
    autoMasterActive && mp ? mp.mudCutDb : -Math.min(4, Math.round(effectiveBassDb * 0.16));

  const vocalClarityFilter = offlineCtx.createBiquadFilter();
  vocalClarityFilter.type = 'peaking';
  vocalClarityFilter.frequency.value = 2800;
  vocalClarityFilter.Q.value = 1.1;
  vocalClarityFilter.gain.value = autoMasterActive && mp ? mp.vocalClarityDb : 0.0;

  const midBandCompressor = offlineCtx.createDynamicsCompressor();
  midBandCompressor.threshold.value = autoMasterActive && mp ? mp.multiband.mid.threshold : -12;
  midBandCompressor.knee.value = autoMasterActive && mp ? mp.multiband.mid.knee : 8;
  midBandCompressor.ratio.value = autoMasterActive && mp ? mp.multiband.mid.ratio : 1.5;
  midBandCompressor.attack.value = autoMasterActive && mp ? mp.multiband.mid.attack : 0.01;
  midBandCompressor.release.value = autoMasterActive && mp ? mp.multiband.mid.release : 0.145;

  const midBandMakeupGain = offlineCtx.createGain();
  midBandMakeupGain.gain.value = autoMasterActive && mp ? mp.multiband.mid.makeupGain : 1.0;

  // High / Air Band (>3500Hz)
  const trebleFilter = offlineCtx.createBiquadFilter();
  trebleFilter.type = 'highshelf';
  trebleFilter.frequency.value = 7000;
  trebleFilter.gain.value = options.trebleBoostDb;

  const highBandCompressor = offlineCtx.createDynamicsCompressor();
  highBandCompressor.threshold.value = autoMasterActive && mp ? mp.multiband.high.threshold : -12;
  highBandCompressor.knee.value = autoMasterActive && mp ? mp.multiband.high.knee : 6;
  highBandCompressor.ratio.value = autoMasterActive && mp ? mp.multiband.high.ratio : 1.5;
  highBandCompressor.attack.value = autoMasterActive && mp ? mp.multiband.high.attack : 0.004;
  highBandCompressor.release.value = autoMasterActive && mp ? mp.multiband.high.release : 0.09;

  const highBandMakeupGain = offlineCtx.createGain();
  highBandMakeupGain.gain.value = autoMasterActive && mp ? mp.multiband.high.makeupGain : 1.0;

  const songGain = offlineCtx.createGain();
  songGain.gain.setValueAtTime(options.deckVolume, 0);

  // Wire <150Hz Low Crossover Lane
  songInputTrim.connect(lowPassCrossoverA);
  lowPassCrossoverA.connect(lowPassCrossoverB);
  lowPassCrossoverB.connect(subSonicFilter);
  subSonicFilter.connect(subWeightFilter);
  subWeightFilter.connect(bassFilter);
  bassFilter.connect(bassPunchFilter);
  bassPunchFilter.connect(lowBandBeatGain);
  lowBandBeatGain.connect(lowBandShaper);
  lowBandShaper.connect(lowBandCompressor);
  lowBandCompressor.connect(lowBandMakeupGain);
  lowBandMakeupGain.connect(songGain);

  // Wire 150–3500Hz Mid / Vocal Crossover Lane
  songInputTrim.connect(midHighPassCrossoverA);
  midHighPassCrossoverA.connect(midHighPassCrossoverB);
  midHighPassCrossoverB.connect(midLowPassCrossoverA);
  midLowPassCrossoverA.connect(midLowPassCrossoverB);
  midLowPassCrossoverB.connect(midMudCutFilter);
  midMudCutFilter.connect(vocalClarityFilter);
  vocalClarityFilter.connect(midBandCompressor);
  midBandCompressor.connect(midBandMakeupGain);
  midBandMakeupGain.connect(songGain);

  // Wire >3500Hz High / Air Crossover Lane
  songInputTrim.connect(highPassCrossoverA);
  highPassCrossoverA.connect(highPassCrossoverB);
  highPassCrossoverB.connect(trebleFilter);
  trebleFilter.connect(highBandCompressor);
  highBandCompressor.connect(highBandMakeupGain);
  highBandMakeupGain.connect(songGain);

  songGain.connect(compressor);
  songSource.start(0);

  // BPM-synced DJ Vocal Hall Echo FX bus (fed from Vocal/High bands so sub-bass never muddies delay)
  let fxGain: GainNode | null = null;
  if (options.djEchoLevel > 0.01) {
    const fxHighPass = offlineCtx.createBiquadFilter();
    fxHighPass.type = 'highpass';
    fxHighPass.frequency.value = 420;

    const fxLowPass = offlineCtx.createBiquadFilter();
    fxLowPass.type = 'lowpass';
    fxLowPass.frequency.value = 3600;

    const fxDelay = offlineCtx.createDelay(1.5);
    fxDelay.delayTime.value = Math.min(0.65, (60 / Math.max(70, Math.min(170, options.bpm))) * 0.75);

    const fxFeedback = offlineCtx.createGain();
    fxFeedback.gain.value = 0.24;

    fxGain = offlineCtx.createGain();
    fxGain.gain.setValueAtTime(options.djEchoLevel, 0);

    vocalClarityFilter.connect(fxHighPass);
    trebleFilter.connect(fxHighPass);
    fxHighPass.connect(fxLowPass);
    fxLowPass.connect(fxDelay);
    fxDelay.connect(fxFeedback);
    fxFeedback.connect(fxLowPass);
    fxDelay.connect(fxGain);
    fxGain.connect(compressor);
  }

  // Beat-to-beat Automatic DJ Remix Backing layer
  const remixExportGain = options.remixVolume * 1.32;
  let remixGain: GainNode | null = null;
  if (options.autoDjMixEnabled && remixBuffer) {
    const remixSource = offlineCtx.createBufferSource();
    remixSource.buffer = remixBuffer;
    remixGain = offlineCtx.createGain();
    remixGain.gain.setValueAtTime(remixExportGain, 0);
    remixSource.connect(remixGain);
    remixGain.connect(compressor);
    remixSource.start(0);
  }

  // Dynamic Sub-Bass Synthesizer Bus + Beat-Responsive Bass Boost across detected beats
  const rawBeatBoostDb = Math.max(0, Math.min(9, options.beatBoostDb ?? 6));
  const beatBoostDb =
    autoMasterActive && mp
      ? Math.min(rawBeatBoostDb, mp.optimalBeatBoostDb + 1.0)
      : rawBeatBoostDb;
  const dynamicSubEnabled = options.dynamicSubEnabled ?? true;
  const beatSec = 60 / Math.max(70, Math.min(170, options.bpm));
  const beatTimes =
    options.beatTimes && options.beatTimes.length > 0
      ? options.beatTimes
      : Array.from(
          { length: Math.floor(duration / beatSec) },
          (_, idx) => idx * beatSec
        );

  let dynamicSubBus: GainNode | null = null;
  let baseDynamicSubGain = 0;
  if (dynamicSubEnabled && effectiveBassDb > 0) {
    const dynamicSubFilter = offlineCtx.createBiquadFilter();
    dynamicSubFilter.type = 'lowpass';
    dynamicSubFilter.frequency.value = 125;
    dynamicSubFilter.Q.value = 1.1;

    const dynamicSubShaper = offlineCtx.createWaveShaper();
    dynamicSubShaper.curve = softTubeCurve;
    dynamicSubShaper.oversample = 'none';

    const dynamicSubLimiter = offlineCtx.createDynamicsCompressor();
    dynamicSubLimiter.threshold.value = -10;
    dynamicSubLimiter.knee.value = 3;
    dynamicSubLimiter.ratio.value = 8;
    dynamicSubLimiter.attack.value = 0.002;
    dynamicSubLimiter.release.value = 0.09;

    const bassScale = Math.min(1.15, 0.35 + (effectiveBassDb / 24) * 0.8);
    const baseSubLevel = options.autoDjMixEnabled && remixBuffer ? 0.34 : 0.66;
    baseDynamicSubGain = baseSubLevel * bassScale;

    dynamicSubBus = offlineCtx.createGain();
    dynamicSubBus.gain.setValueAtTime(baseDynamicSubGain, 0);

    const subBuffer = buildDynamicSubSynthBuffer(
      offlineCtx,
      duration,
      sampleRate,
      beatTimes,
      beatSec,
      subHarmonicHz,
      options
    );
    const subSource = offlineCtx.createBufferSource();
    subSource.buffer = subBuffer;

    subSource.connect(dynamicSubFilter);
    dynamicSubFilter.connect(dynamicSubShaper);
    dynamicSubShaper.connect(dynamicSubLimiter);
    dynamicSubLimiter.connect(dynamicSubBus);
    dynamicSubBus.connect(compressor);
    subSource.start(0);
  }

  // Beat-Triggered Dynamic Low-Band Boost envelope across beats
  if (beatBoostDb > 0) {
    let lastPulseTime = -1;
    for (let i = 0; i < beatTimes.length; i++) {
      const bt = beatTimes[i];
      if (bt < 0 || bt >= duration - 0.18) continue;
      if (bt - lastPulseTime < Math.max(0.24, beatSec * 0.52)) continue;
      lastPulseTime = bt;

      const barIndex = Math.floor(i / 4);
      const role = options.barRoles?.[barIndex] ?? 'groove';
      const scale = role === 'drop' ? 1.0 : role === 'intro' ? 0.55 : 0.82;
      const peakGain = Math.min(2.6, Math.pow(10, (beatBoostDb * scale * 0.72) / 20));
      const releaseStart = Math.min(duration - 0.05, bt + 0.09);

      lowBandBeatGain.gain.setTargetAtTime(peakGain, bt, 0.025);
      lowBandBeatGain.gain.setTargetAtTime(1.0, releaseStart, 0.18);
    }
  }

  // Schedule pre-rendered Studio AI DJ voice drops + smooth auto-ducking across song & beat
  if (voiceBuffer && preparedVoice && dropTimestamps.length > 0) {
    const voiceGain = offlineCtx.createGain();
    voiceGain.gain.value = 1.05;
    voiceGain.connect(compressor);

    const duckTarget = Math.max(0.08, options.deckVolume * 0.25);
    const remixDuckTarget = Math.max(0.08, remixExportGain * 0.25);

    for (const dropTime of dropTimestamps) {
      const dropSrc = offlineCtx.createBufferSource();
      dropSrc.buffer = preparedVoice.buffer;
      dropSrc.connect(voiceGain);
      dropSrc.start(dropTime);

      if (options.autoDuck) {
        const duckStart = Math.max(0, dropTime - 0.12);
        const duckRampEnd = Math.min(duration - 0.02, dropTime + 0.04);
        const rawEnd = dropTime + preparedVoice.voiceStartOffset + voiceBuffer.duration;
        const duckEnd = Math.min(duration - 0.01, Math.max(duckRampEnd + 0.05, rawEnd));
        const restoreEnd = Math.min(duration, duckEnd + 0.25);

        songGain.gain.setValueAtTime(options.deckVolume, duckStart);
        songGain.gain.linearRampToValueAtTime(duckTarget, duckRampEnd);
        songGain.gain.setValueAtTime(duckTarget, duckEnd);
        songGain.gain.linearRampToValueAtTime(options.deckVolume, restoreEnd);

        if (remixGain) {
          remixGain.gain.setValueAtTime(remixExportGain, duckStart);
          remixGain.gain.linearRampToValueAtTime(remixDuckTarget, duckRampEnd);
          remixGain.gain.setValueAtTime(remixDuckTarget, duckEnd);
          remixGain.gain.linearRampToValueAtTime(remixExportGain, restoreEnd);
        }

        if (fxGain) {
          fxGain.gain.setValueAtTime(options.djEchoLevel, duckStart);
          fxGain.gain.linearRampToValueAtTime(options.djEchoLevel * 0.2, duckRampEnd);
          fxGain.gain.setValueAtTime(options.djEchoLevel * 0.2, duckEnd);
          fxGain.gain.linearRampToValueAtTime(options.djEchoLevel, restoreEnd);
        }

        if (dynamicSubBus && baseDynamicSubGain > 0) {
          const subDuckTarget = baseDynamicSubGain * 0.24;
          dynamicSubBus.gain.setValueAtTime(baseDynamicSubGain, duckStart);
          dynamicSubBus.gain.linearRampToValueAtTime(subDuckTarget, duckRampEnd);
          dynamicSubBus.gain.setValueAtTime(subDuckTarget, duckEnd);
          dynamicSubBus.gain.linearRampToValueAtTime(baseDynamicSubGain, restoreEnd);
        }
      }
    }
  }

  onProgress('rendering', 45);

  let renderTick = 45;
  const renderTicker = window.setInterval(() => {
    renderTick = Math.min(94, renderTick + 5);
    onProgress('rendering', renderTick);
  }, 160);

  let renderedBuffer: AudioBuffer;
  try {
    renderedBuffer = await offlineCtx.startRendering();
  } finally {
    window.clearInterval(renderTicker);
  }

  onProgress('rendering', 100);

  // Extract stereo channels, apply two-pass RMS Loudness Normalization (when Auto-Master is on),
  // apply soft-knee Brickwall Master Ceiling, and convert to 16-bit PCM
  const leftFloat = renderedBuffer.getChannelData(0);
  const rightFloat =
    renderedBuffer.numberOfChannels > 1 ? renderedBuffer.getChannelData(1) : leftFloat;

  const targetCeilingDb = autoMasterActive && mp ? Math.min(limiterThresholdDb, DEFAULT_MASTER_CEILING_DB) : limiterThresholdDb;
  const ceilingLinear = Math.pow(10, targetCeilingDb / 20);
  const kneeStart = ceilingLinear * 0.9;
  const headroom = Math.max(0.01, ceilingLinear - kneeStart);

  let normGain = 1.0;
  let normalizationGainDb: number | undefined;
  let finalRmsDb: number | undefined;

  if (options.autoMasterEnabled !== false) {
    const targetRmsDb = mp?.targetMasterRmsDb ?? DEFAULT_TARGET_MASTER_RMS_DB;
    const norm = computeNormalizationGain(renderedBuffer, targetRmsDb, targetCeilingDb);
    normGain = norm.gain;
    normalizationGainDb = norm.gainDb;
    finalRmsDb = Number(Math.min(targetCeilingDb - 3.5, norm.measuredRmsDb + norm.gainDb).toFixed(1));
  }

  const normalizeAndLimit = (samples: Float32Array) => {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i] * normGain;
      const absX = x < 0 ? -x : x;
      if (absX > kneeStart) {
        const sign = x < 0 ? -1 : 1;
        const shaped = kneeStart + headroom * Math.tanh((absX - kneeStart) / headroom);
        samples[i] = sign * Math.min(ceilingLinear, shaped);
      } else {
        samples[i] = x;
      }
    }
  };
  normalizeAndLimit(leftFloat);
  if (rightFloat !== leftFloat) {
    normalizeAndLimit(rightFloat);
  }

  const leftInt16 = floatToInt16(leftFloat);
  const rightInt16 = floatToInt16(rightFloat);

  // Encode at 320 kbps stereo MP3 in non-blocking chunks
  const encoder = new Mp3Encoder(channels, sampleRate, 320);
  const mp3Chunks: BlobPart[] = [];
  const blockSize = 1152;
  const blocksPerYield = 80;
  const totalSamples = leftInt16.length;

  let blockCount = 0;
  for (let i = 0; i < totalSamples; i += blockSize) {
    const leftChunk = leftInt16.subarray(i, i + blockSize);
    const rightChunk = rightInt16.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(leftChunk, rightChunk);

    if (mp3buf.length > 0) {
      const copy = new Uint8Array(mp3buf.length);
      copy.set(mp3buf);
      mp3Chunks.push(copy.buffer);
    }

    blockCount++;
    if (blockCount % blocksPerYield === 0) {
      const pct = Math.min(98, Math.round((i / totalSamples) * 100));
      onProgress('encoding', pct);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    const copy = new Uint8Array(tail.length);
    copy.set(tail);
    mp3Chunks.push(copy.buffer);
  }

  onProgress('encoding', 100);

  let resolvedId3: Id3Metadata | undefined = options.id3;
  if (options.id3?.enabled && options.id3.coverArtDataUrl) {
    const resolvedArt = await resolveCoverArtForExport(
      options.id3.coverArtDataUrl,
      options.id3.coverArtMime
    );
    if (resolvedArt) {
      resolvedId3 = {
        ...options.id3,
        coverArtDataUrl: resolvedArt.dataUrl,
        coverArtMime: resolvedArt.mime,
      };
    }
  }

  const id3Result = resolvedId3
    ? buildId3v23Tag(resolvedId3, {
        title: options.trackName,
        bpm: options.bpm,
      })
    : null;

  const finalParts: BlobPart[] = id3Result ? [id3Result.buffer, ...mp3Chunks] : mp3Chunks;
  const blob = new Blob(finalParts, { type: 'audio/mpeg' });
  const suffix = options.autoDjMixEnabled ? 'AutoDJ_Remix_320kbps' : 'B1_DJ_320kbps';
  const fileName = `${sanitizeFileName(options.trackName)}_${suffix}.mp3`;

  return {
    blob,
    fileName,
    durationSec: duration,
    sizeBytes: blob.size,
    tagCount: dropTimestamps.length,
    id3Applied: Boolean(id3Result),
    id3FrameCount: id3Result?.frameCount ?? 0,
    hasCoverArt: id3Result?.hasCoverArt ?? false,
    id3Title: id3Result?.resolvedTitle ?? options.trackName,
    id3Artist: id3Result?.resolvedArtist ?? '',
    autoMasterApplied: options.autoMasterEnabled !== false,
    finalRmsDb,
    normalizationGainDb,
    effectiveBassDb,
  };
}

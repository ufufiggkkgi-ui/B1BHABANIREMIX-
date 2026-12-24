import {
  VoiceFxId,
  scheduleProcessedVoiceDrop,
  scheduleVoiceFxCue,
} from './voiceFxProcessor';
import type { SectionRole } from './autoDjRemixer';
import type { MasteringProfile } from './autoMastering';

export type HumPadType = 'sub' | 'drop' | 'vib' | 'swell';

export interface BeatSyncProfile {
  bpm: number;
  firstBeatSec: number;
  beatTimes: number[];
  rootBassHz: number;
  barSemitones: number[];
  barBassBoosts: number[];
  barRoles: SectionRole[];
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

function createBrickwallCurve(thresholdDb: number): Float32Array<ArrayBuffer> {
  const samples = 4097;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const ceiling = Math.pow(10, Math.max(-6, Math.min(-0.1, thresholdDb)) / 20);
  const knee = ceiling * 0.92;
  const headroom = Math.max(0.005, ceiling - knee);

  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const absX = x < 0 ? -x : x;
    if (absX <= knee) {
      curve[i] = x;
    } else {
      const sign = x < 0 ? -1 : 1;
      const shaped = knee + headroom * Math.tanh((absX - knee) / headroom);
      curve[i] = sign * Math.min(ceiling, shaped);
    }
  }
  return curve;
}

export interface TrackMetadata {
  name: string;
  duration: number;
  sampleRate: number;
  numberOfChannels: number;
  isDemo?: boolean;
}

export interface PadDefinition {
  id: HumPadType;
  label: string;
  shortcut: string;
  spec: string;
  baseDuration: number;
}

export const HUM_PADS: PadDefinition[] = [
  {
    id: 'sub',
    label: 'Sub Bass Hum',
    shortcut: '1',
    spec: '50 Hz Sub-Harmonic · Deep Sustain',
    baseDuration: 2.2,
  },
  {
    id: 'drop',
    label: 'Bass Drop',
    shortcut: '2',
    spec: '115 → 34 Hz · Sub Sweep',
    baseDuration: 1.8,
  },
  {
    id: 'vib',
    label: 'Vibration Hum',
    shortcut: '3',
    spec: '64 Hz · 8.5 Hz LFO Pulse',
    baseDuration: 2.4,
  },
  {
    id: 'swell',
    label: 'Warm Swell',
    shortcut: '4',
    spec: 'Harmonic Low-Pass Swell',
    baseDuration: 2.8,
  },
];

export class DjAudioEngine {
  private ctx: AudioContext | null = null;

  // Crossover & 3-Band Multiband Audio Processing Nodes:
  //   Low  (<150 Hz)      -> Sub Sonic -> Sub Weight -> Low-Shelf Bass -> Punch -> Tube Shaper -> Low Compressor
  //   Mid  (150–3500 Hz)  -> 275Hz Mud Carve -> 2.8kHz Vocal Clarity EQ -> Mid Compressor
  //   High (>3500 Hz)     -> High-Shelf Air/Treble -> High Compressor
  private deckInputGain: GainNode | null = null;
  private lowPassCrossoverA: BiquadFilterNode | null = null;
  private lowPassCrossoverB: BiquadFilterNode | null = null;
  private midHighPassCrossoverA: BiquadFilterNode | null = null;
  private midHighPassCrossoverB: BiquadFilterNode | null = null;
  private midLowPassCrossoverA: BiquadFilterNode | null = null;
  private midLowPassCrossoverB: BiquadFilterNode | null = null;
  private highPassCrossoverA: BiquadFilterNode | null = null;
  private highPassCrossoverB: BiquadFilterNode | null = null;
  private subSonicFilter: BiquadFilterNode | null = null;
  private subWeightFilter: BiquadFilterNode | null = null;
  private bassFilter: BiquadFilterNode | null = null;
  private bassPunchFilter: BiquadFilterNode | null = null;
  private lowBandShaper: WaveShaperNode | null = null;
  private lowBandCompressor: DynamicsCompressorNode | null = null;
  private lowBandMakeupGain: GainNode | null = null;
  private midMudCutFilter: BiquadFilterNode | null = null;
  private vocalClarityFilter: BiquadFilterNode | null = null;
  private midBandCompressor: DynamicsCompressorNode | null = null;
  private midBandMakeupGain: GainNode | null = null;
  private trebleFilter: BiquadFilterNode | null = null;
  private highBandCompressor: DynamicsCompressorNode | null = null;
  private highBandMakeupGain: GainNode | null = null;
  private deckGain: GainNode | null = null;

  // Real-Time Web Audio Beat Detection Nodes:
  //   1) 4096-pt FFT Spectral Flux Detector (35–160 Hz positive flux onset cue)
  //   2) 75 Hz Kick Bandpass RMS Transient Backup Detector
  private beatFluxAnalyser: AnalyserNode | null = null;
  private beatSpectrumBuf: Uint8Array<ArrayBuffer> | null = null;
  private prevBeatSpectrumBuf: Uint8Array<ArrayBuffer> | null = null;
  private averageBeatFlux = 0;
  private lastSpectralBeatCtxTime = -1;
  private lastBassBoostTriggerCtxTime = -1;

  private beatDetectBP: BiquadFilterNode | null = null;
  private beatDetectAnalyser: AnalyserNode | null = null;
  private beatTimeDomainBuf: Float32Array<ArrayBuffer> | null = null;
  private rollingKickEnergy = 0.04;
  private lastRealtimeBeatCtxTime = -1;
  private lastSubTriggerCtxTime = -1;

  // FX, Backing & Dynamic Sub-Bass Booster Nodes
  private fxDelay: DelayNode | null = null;
  private fxFeedback: GainNode | null = null;
  private fxGain: GainNode | null = null;
  private remixGain: GainNode | null = null;
  private dynamicSubFilter: BiquadFilterNode | null = null;
  private dynamicSubShaper: WaveShaperNode | null = null;
  private dynamicSubLimiter: DynamicsCompressorNode | null = null;
  private dynamicSubBus: GainNode | null = null;
  private lowEndFollowerAnalyser: AnalyserNode | null = null;
  private lowEndBins: Uint8Array<ArrayBuffer> | null = null;
  private padGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;

  // Master Sidechain Compression, Loudness Normalization & Brickwall Limiter Nodes
  private compressor: DynamicsCompressorNode | null = null;
  private masterNormalizeGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private brickwallClipper: WaveShaperNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  private buffer: AudioBuffer | null = null;
  private remixBuffer: AudioBuffer | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private remixSourceNode: AudioBufferSourceNode | null = null;
  private voiceSourceNode: AudioBufferSourceNode | null = null;

  private isPlaying = false;
  private isLooping = true;
  private startTime = 0;
  private pauseOffset = 0;

  private bassBoostDb = 20;
  private beatBoostDb = 6;
  private bassFreqHz = 80;
  private trebleBoostDb = 5;
  private sidechainRatio = 4;
  private subHarmonicHz = 50;
  private limiterThresholdDb = -0.1;
  private dynamicSubEnabled = true;
  private deckVolume = 0.85;
  private djEchoLevel = 0.24;
  private fxBpm = 128;
  private remixEnabled = false;
  private remixVolume = 0.9;
  private padVolume = 0.85;
  private isDucked = false;

  private beatSyncProfile: BeatSyncProfile | null = null;
  private autoMasterEnabled = true;
  private masteringProfile: MasteringProfile | null = null;
  private subSchedulerTimer: number | null = null;
  private lastScheduledBeatIndex = -1;
  private activeSubVoices = new Set<AudioNode>();

  private onEndedCallback: (() => void) | null = null;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // 1. Clean 24 dB/oct Linkwitz-Riley-style 3-Band Crossover @ 150 Hz & 3500 Hz
      //    Cleanly separates Low (<150Hz), Vocal/Mid (150-3500Hz), and High (>3500Hz)
      //    so each band receives dedicated dynamic EQ & multiband compression without distortion.
      this.deckInputGain = this.ctx.createGain();
      this.deckInputGain.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.inputTrimGain
          : 1.0;

      const lowCrossHz = 150;
      const highCrossHz = 3500;

      this.lowPassCrossoverA = this.ctx.createBiquadFilter();
      this.lowPassCrossoverA.type = 'lowpass';
      this.lowPassCrossoverA.frequency.value = lowCrossHz;
      this.lowPassCrossoverA.Q.value = Math.SQRT1_2;

      this.lowPassCrossoverB = this.ctx.createBiquadFilter();
      this.lowPassCrossoverB.type = 'lowpass';
      this.lowPassCrossoverB.frequency.value = lowCrossHz;
      this.lowPassCrossoverB.Q.value = Math.SQRT1_2;

      this.midHighPassCrossoverA = this.ctx.createBiquadFilter();
      this.midHighPassCrossoverA.type = 'highpass';
      this.midHighPassCrossoverA.frequency.value = lowCrossHz;
      this.midHighPassCrossoverA.Q.value = Math.SQRT1_2;

      this.midHighPassCrossoverB = this.ctx.createBiquadFilter();
      this.midHighPassCrossoverB.type = 'highpass';
      this.midHighPassCrossoverB.frequency.value = lowCrossHz;
      this.midHighPassCrossoverB.Q.value = Math.SQRT1_2;

      this.midLowPassCrossoverA = this.ctx.createBiquadFilter();
      this.midLowPassCrossoverA.type = 'lowpass';
      this.midLowPassCrossoverA.frequency.value = highCrossHz;
      this.midLowPassCrossoverA.Q.value = Math.SQRT1_2;

      this.midLowPassCrossoverB = this.ctx.createBiquadFilter();
      this.midLowPassCrossoverB.type = 'lowpass';
      this.midLowPassCrossoverB.frequency.value = highCrossHz;
      this.midLowPassCrossoverB.Q.value = Math.SQRT1_2;

      this.highPassCrossoverA = this.ctx.createBiquadFilter();
      this.highPassCrossoverA.type = 'highpass';
      this.highPassCrossoverA.frequency.value = highCrossHz;
      this.highPassCrossoverA.Q.value = Math.SQRT1_2;

      this.highPassCrossoverB = this.ctx.createBiquadFilter();
      this.highPassCrossoverB.type = 'highpass';
      this.highPassCrossoverB.frequency.value = highCrossHz;
      this.highPassCrossoverB.Q.value = Math.SQRT1_2;

      const effBass = this.getEffectiveBassDb();

      // 2. Isolated Low-End Multi-Band EQ + Dynamic Compression (<150 Hz lane)
      this.subSonicFilter = this.ctx.createBiquadFilter();
      this.subSonicFilter.type = 'highpass';
      this.subSonicFilter.frequency.value = 30;
      this.subSonicFilter.Q.value = Math.SQRT1_2;

      this.subWeightFilter = this.ctx.createBiquadFilter();
      this.subWeightFilter.type = 'peaking';
      this.subWeightFilter.frequency.value = this.subHarmonicHz;
      this.subWeightFilter.Q.value = 0.9;
      this.subWeightFilter.gain.value = Math.min(5, Math.round(effBass * 0.22));

      this.bassFilter = this.ctx.createBiquadFilter();
      this.bassFilter.type = 'lowshelf';
      this.bassFilter.frequency.value = this.bassFreqHz;
      this.bassFilter.gain.value = effBass;

      this.bassPunchFilter = this.ctx.createBiquadFilter();
      this.bassPunchFilter.type = 'peaking';
      this.bassPunchFilter.frequency.value = 105;
      this.bassPunchFilter.Q.value = 1.35;
      this.bassPunchFilter.gain.value = Math.round(effBass * 0.3);

      this.lowBandShaper = this.ctx.createWaveShaper();
      this.lowBandShaper.curve = createSoftTubeCurve();
      this.lowBandShaper.oversample = '2x';

      this.lowBandCompressor = this.ctx.createDynamicsCompressor();
      this.lowBandCompressor.threshold.value = this.masteringProfile?.multiband.low.threshold ?? -17;
      this.lowBandCompressor.knee.value = this.masteringProfile?.multiband.low.knee ?? 6;
      this.lowBandCompressor.ratio.value = this.masteringProfile?.multiband.low.ratio ?? 4;
      this.lowBandCompressor.attack.value = this.masteringProfile?.multiband.low.attack ?? 0.008;
      this.lowBandCompressor.release.value = this.masteringProfile?.multiband.low.release ?? 0.12;

      this.lowBandMakeupGain = this.ctx.createGain();
      this.lowBandMakeupGain.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.multiband.low.makeupGain
          : 1.0;

      // 3. Isolated Mid / Vocal Band (150–3500 Hz lane): Mud Carve + Vocal Clarity + Mid Compressor
      this.midMudCutFilter = this.ctx.createBiquadFilter();
      this.midMudCutFilter.type = 'peaking';
      this.midMudCutFilter.frequency.value = 275;
      this.midMudCutFilter.Q.value = 1.3;
      this.midMudCutFilter.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.mudCutDb
          : -Math.min(4, Math.round(effBass * 0.16));

      this.vocalClarityFilter = this.ctx.createBiquadFilter();
      this.vocalClarityFilter.type = 'peaking';
      this.vocalClarityFilter.frequency.value = 2800;
      this.vocalClarityFilter.Q.value = 1.1;
      this.vocalClarityFilter.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.vocalClarityDb
          : 2.0;

      this.midBandCompressor = this.ctx.createDynamicsCompressor();
      this.midBandCompressor.threshold.value = this.masteringProfile?.multiband.mid.threshold ?? -16;
      this.midBandCompressor.knee.value = this.masteringProfile?.multiband.mid.knee ?? 8;
      this.midBandCompressor.ratio.value = this.masteringProfile?.multiband.mid.ratio ?? 2.6;
      this.midBandCompressor.attack.value = this.masteringProfile?.multiband.mid.attack ?? 0.01;
      this.midBandCompressor.release.value = this.masteringProfile?.multiband.mid.release ?? 0.145;

      this.midBandMakeupGain = this.ctx.createGain();
      this.midBandMakeupGain.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.multiband.mid.makeupGain
          : 1.0;

      // 4. Isolated High / Air Band (>3500 Hz lane): High-Shelf Clarity + High Compressor
      this.trebleFilter = this.ctx.createBiquadFilter();
      this.trebleFilter.type = 'highshelf';
      this.trebleFilter.frequency.value = 7000;
      this.trebleFilter.gain.value = this.trebleBoostDb;

      this.highBandCompressor = this.ctx.createDynamicsCompressor();
      this.highBandCompressor.threshold.value = this.masteringProfile?.multiband.high.threshold ?? -19;
      this.highBandCompressor.knee.value = this.masteringProfile?.multiband.high.knee ?? 6;
      this.highBandCompressor.ratio.value = this.masteringProfile?.multiband.high.ratio ?? 3.0;
      this.highBandCompressor.attack.value = this.masteringProfile?.multiband.high.attack ?? 0.004;
      this.highBandCompressor.release.value = this.masteringProfile?.multiband.high.release ?? 0.09;

      this.highBandMakeupGain = this.ctx.createGain();
      this.highBandMakeupGain.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.multiband.high.makeupGain
          : 1.0;

      this.deckGain = this.ctx.createGain();
      this.deckGain.gain.value = this.deckVolume;

      // 4. Real-Time Web Audio Beat Detection Nodes:
      //    a) 4096-pt FFT Spectral Flux Analyser on pre-boost input (35-160 Hz)
      this.beatFluxAnalyser = this.ctx.createAnalyser();
      this.beatFluxAnalyser.fftSize = 4096;
      this.beatFluxAnalyser.smoothingTimeConstant = 0.15;
      this.beatSpectrumBuf = new Uint8Array(
        new ArrayBuffer(this.beatFluxAnalyser.frequencyBinCount)
      );
      this.prevBeatSpectrumBuf = new Uint8Array(
        new ArrayBuffer(this.beatFluxAnalyser.frequencyBinCount)
      );

      //    b) 75Hz kick bandpass -> time-domain RMS transient detector
      this.beatDetectBP = this.ctx.createBiquadFilter();
      this.beatDetectBP.type = 'bandpass';
      this.beatDetectBP.frequency.value = 75;
      this.beatDetectBP.Q.value = 1.5;

      this.beatDetectAnalyser = this.ctx.createAnalyser();
      this.beatDetectAnalyser.fftSize = 256;
      this.beatDetectAnalyser.smoothingTimeConstant = 0.22;
      this.beatTimeDomainBuf = new Float32Array(new ArrayBuffer(this.beatDetectAnalyser.fftSize * 4));

      // Real-time low-end spectral follower tapped from isolated low-band output
      this.lowEndFollowerAnalyser = this.ctx.createAnalyser();
      this.lowEndFollowerAnalyser.fftSize = 256;
      this.lowEndFollowerAnalyser.smoothingTimeConstant = 0.68;
      this.lowEndBins = new Uint8Array(new ArrayBuffer(this.lowEndFollowerAnalyser.frequencyBinCount));

      // 5. Real-Time Dynamic Sub-Bass Booster & Synthesizer Bus (with dedicated limiter protection)
      this.dynamicSubFilter = this.ctx.createBiquadFilter();
      this.dynamicSubFilter.type = 'lowpass';
      this.dynamicSubFilter.frequency.value = 125;
      this.dynamicSubFilter.Q.value = 1.1;

      this.dynamicSubShaper = this.ctx.createWaveShaper();
      this.dynamicSubShaper.curve = createSoftTubeCurve();
      this.dynamicSubShaper.oversample = '2x';

      this.dynamicSubLimiter = this.ctx.createDynamicsCompressor();
      this.dynamicSubLimiter.threshold.value = -10;
      this.dynamicSubLimiter.knee.value = 3;
      this.dynamicSubLimiter.ratio.value = 8;
      this.dynamicSubLimiter.attack.value = 0.002;
      this.dynamicSubLimiter.release.value = 0.09;

      this.dynamicSubBus = this.ctx.createGain();
      this.dynamicSubBus.gain.value = this.computeDynamicSubBusGain();

      // BPM-synced DJ Vocal Hall Echo bus (band-limited so bass stays tight)
      const fxHighPass = this.ctx.createBiquadFilter();
      fxHighPass.type = 'highpass';
      fxHighPass.frequency.value = 420;

      const fxLowPass = this.ctx.createBiquadFilter();
      fxLowPass.type = 'lowpass';
      fxLowPass.frequency.value = 3600;

      this.fxDelay = this.ctx.createDelay(1.5);
      this.fxDelay.delayTime.value = Math.min(0.65, (60 / this.fxBpm) * 0.75);

      this.fxFeedback = this.ctx.createGain();
      this.fxFeedback.gain.value = 0.24;

      this.fxGain = this.ctx.createGain();
      this.fxGain.gain.value = this.djEchoLevel;

      this.remixGain = this.ctx.createGain();
      this.remixGain.gain.value = this.remixEnabled ? this.remixVolume * 1.32 : 0;

      this.padGain = this.ctx.createGain();
      this.padGain.gain.value = this.padVolume;

      this.voiceGain = this.ctx.createGain();
      this.voiceGain.gain.value = 1.05;

      // Sidechain / Bus Compression (4:1 ratio default)
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 12;
      this.compressor.ratio.value = this.sidechainRatio;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.14;

      // 6. Loudness Normalization + Brickwall Master Limiter (true-peak zero-overshoot guard)
      this.masterNormalizeGain = this.ctx.createGain();
      this.masterNormalizeGain.gain.value =
        this.autoMasterEnabled && this.masteringProfile
          ? this.masteringProfile.normalizationGain
          : 1.0;

      this.masterLimiter = this.ctx.createDynamicsCompressor();
      this.masterLimiter.threshold.value = this.limiterThresholdDb;
      this.masterLimiter.knee.value = 0;
      this.masterLimiter.ratio.value = 20;
      this.masterLimiter.attack.value = 0.0008;
      this.masterLimiter.release.value = 0.045;

      this.brickwallClipper = this.ctx.createWaveShaper();
      this.brickwallClipper.curve = createBrickwallCurve(this.limiterThresholdDb);
      this.brickwallClipper.oversample = '2x';

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.78;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.96;

      const masterAirFilter = this.ctx.createBiquadFilter();
      masterAirFilter.type = 'highshelf';
      masterAirFilter.frequency.value = 9500;
      masterAirFilter.gain.value = 1.8;

      // Wire Branch A (Real-Time Beat Detectors on pre-EQ input):
      //   1) deckInputGain -> beatFluxAnalyser (4096-pt 35-160Hz spectral flux)
      //   2) deckInputGain -> beatDetectBP -> beatDetectAnalyser (75Hz kick RMS transient)
      this.deckInputGain.connect(this.beatFluxAnalyser);
      this.deckInputGain.connect(this.beatDetectBP);
      this.beatDetectBP.connect(this.beatDetectAnalyser);

      // Wire Branch B (<150Hz Low Crossover Lane):
      //   LP A -> LP B -> 30Hz HP -> Sub Weight -> Low-Shelf -> 105Hz Punch -> Tube Shaper -> Low Comp -> Makeup -> deckGain
      this.deckInputGain.connect(this.lowPassCrossoverA);
      this.lowPassCrossoverA.connect(this.lowPassCrossoverB);
      this.lowPassCrossoverB.connect(this.subSonicFilter);
      this.subSonicFilter.connect(this.subWeightFilter);
      this.subWeightFilter.connect(this.bassFilter);
      this.bassFilter.connect(this.bassPunchFilter);
      this.bassPunchFilter.connect(this.lowBandShaper);
      this.lowBandShaper.connect(this.lowBandCompressor);
      this.lowBandCompressor.connect(this.lowBandMakeupGain);
      this.lowBandMakeupGain.connect(this.deckGain);
      this.lowBandCompressor.connect(this.lowEndFollowerAnalyser);

      // Wire Branch C (150–3500Hz Mid / Vocal Crossover Lane):
      //   HP150 A -> HP150 B -> LP3500 A -> LP3500 B -> 275Hz Mud Carve -> 2.8kHz Vocal Clarity -> Mid Comp -> Makeup -> deckGain
      this.deckInputGain.connect(this.midHighPassCrossoverA);
      this.midHighPassCrossoverA.connect(this.midHighPassCrossoverB);
      this.midHighPassCrossoverB.connect(this.midLowPassCrossoverA);
      this.midLowPassCrossoverA.connect(this.midLowPassCrossoverB);
      this.midLowPassCrossoverB.connect(this.midMudCutFilter);
      this.midMudCutFilter.connect(this.vocalClarityFilter);
      this.vocalClarityFilter.connect(this.midBandCompressor);
      this.midBandCompressor.connect(this.midBandMakeupGain);
      this.midBandMakeupGain.connect(this.deckGain);

      // Wire Branch D (>3500Hz High / Air Crossover Lane):
      //   HP3500 A -> HP3500 B -> High-Shelf Air/Treble -> High Comp -> Makeup -> deckGain
      this.deckInputGain.connect(this.highPassCrossoverA);
      this.highPassCrossoverA.connect(this.highPassCrossoverB);
      this.highPassCrossoverB.connect(this.trebleFilter);
      this.trebleFilter.connect(this.highBandCompressor);
      this.highBandCompressor.connect(this.highBandMakeupGain);
      this.highBandMakeupGain.connect(this.deckGain);

      // Recombined Deck Bus -> Sidechain Bus Compressor
      this.deckGain.connect(this.compressor);

      // DJ Echo FX send (fed from Vocal/High bands so sub-bass never muddies delay)
      this.vocalClarityFilter.connect(fxHighPass);
      this.trebleFilter.connect(fxHighPass);
      fxHighPass.connect(fxLowPass);
      fxLowPass.connect(this.fxDelay);
      this.fxDelay.connect(this.fxFeedback);
      this.fxFeedback.connect(fxLowPass);
      this.fxDelay.connect(this.fxGain);
      this.fxGain.connect(this.compressor);

      // Dynamic Sub-Bass Booster chain: dynamicSubFilter -> dynamicSubShaper -> dynamicSubLimiter -> dynamicSubBus -> compressor
      this.dynamicSubFilter.connect(this.dynamicSubShaper);
      this.dynamicSubShaper.connect(this.dynamicSubLimiter);
      this.dynamicSubLimiter.connect(this.dynamicSubBus);
      this.dynamicSubBus.connect(this.compressor);

      // Beat-synced DJ remix backing chain: remixGain -> compressor
      this.remixGain.connect(this.compressor);

      // Pad chain: padGain -> compressor
      this.padGain.connect(this.compressor);

      // Clean Studio Voice chain: voiceGain -> compressor
      this.voiceGain.connect(this.compressor);

      // Master Chain: compressor -> masterAirFilter -> masterNormalizeGain -> masterLimiter -> brickwallClipper -> analyser -> masterGain -> destination
      this.compressor.connect(masterAirFilter);
      masterAirFilter.connect(this.masterNormalizeGain);
      this.masterNormalizeGain.connect(this.masterLimiter);
      this.masterLimiter.connect(this.brickwallClipper);
      this.brickwallClipper.connect(this.analyser);
      this.analyser.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    return this.ctx;
  }

  public unlockContext(): void {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  }

  public async decodeAudioFile(
    file: File
  ): Promise<{ buffer: AudioBuffer; metadata: TrackMetadata; peaks: number[] }> {
    const ctx = this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    this.setBuffer(decoded);
    const peaks = this.computeWaveformPeaks(decoded, 180);

    return {
      buffer: decoded,
      metadata: {
        name: file.name.replace(/\.[^/.]+$/, ''),
        duration: decoded.duration,
        sampleRate: decoded.sampleRate,
        numberOfChannels: decoded.numberOfChannels,
        isDemo: false,
      },
      peaks,
    };
  }

  public async decodeBase64Audio(base64: string): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return ctx.decodeAudioData(bytes.buffer.slice(0));
  }

  public async generateDemoBeat(): Promise<{
    buffer: AudioBuffer;
    metadata: TrackMetadata;
    peaks: number[];
  }> {
    this.ensureContext();
    const sampleRate = 44100;
    const bpm = 124;
    const beatSec = 60 / bpm;
    const bars = 8;
    const totalBeats = bars * 4;
    const duration = totalBeats * beatSec;
    const offline = new OfflineAudioContext(2, Math.floor(sampleRate * duration), sampleRate);

    const bus = offline.createGain();
    bus.gain.value = 0.85;
    bus.connect(offline.destination);

    const noiseLen = Math.floor(sampleRate * 0.25);
    const noiseBuffer = offline.createBuffer(1, noiseLen, sampleRate);
    const noiseData = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      noiseData[i] = Math.random() * 2 - 1;
    }

    const bassNotes = [55, 55, 65.41, 49, 55, 55, 73.42, 61.74];

    for (let beat = 0; beat < totalBeats; beat++) {
      const t = beat * beatSec;

      const kickOsc = offline.createOscillator();
      const kickGain = offline.createGain();
      kickOsc.type = 'sine';
      kickOsc.frequency.setValueAtTime(135, t);
      kickOsc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
      kickGain.gain.setValueAtTime(0.95, t);
      kickGain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      kickOsc.connect(kickGain);
      kickGain.connect(bus);
      kickOsc.start(t);
      kickOsc.stop(t + 0.36);

      const hatTime = t + beatSec * 0.5;
      const hatSrc = offline.createBufferSource();
      hatSrc.buffer = noiseBuffer;
      const hatFilter = offline.createBiquadFilter();
      hatFilter.type = 'highpass';
      hatFilter.frequency.value = 7200;
      const hatGain = offline.createGain();
      hatGain.gain.setValueAtTime(0.22, hatTime);
      hatGain.gain.exponentialRampToValueAtTime(0.001, hatTime + 0.12);
      hatSrc.connect(hatFilter);
      hatFilter.connect(hatGain);
      hatGain.connect(bus);
      hatSrc.start(hatTime);
      hatSrc.stop(hatTime + 0.13);

      if (beat % 2 === 1) {
        const clapSrc = offline.createBufferSource();
        clapSrc.buffer = noiseBuffer;
        const clapFilter = offline.createBiquadFilter();
        clapFilter.type = 'bandpass';
        clapFilter.frequency.value = 1800;
        clapFilter.Q.value = 1.4;
        const clapGain = offline.createGain();
        clapGain.gain.setValueAtTime(0.32, t);
        clapGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        clapSrc.connect(clapFilter);
        clapFilter.connect(clapGain);
        clapGain.connect(bus);
        clapSrc.start(t);
        clapSrc.stop(t + 0.18);
      }

      const noteFreq = bassNotes[Math.floor(beat / 2) % bassNotes.length];
      for (const subOffset of [0.25, 0.75]) {
        const bt = t + beatSec * subOffset;
        const bassOsc = offline.createOscillator();
        const bassFilter = offline.createBiquadFilter();
        const bGain = offline.createGain();
        bassOsc.type = 'sawtooth';
        bassOsc.frequency.setValueAtTime(noteFreq, bt);
        bassFilter.type = 'lowpass';
        bassFilter.frequency.setValueAtTime(280, bt);
        bassFilter.frequency.exponentialRampToValueAtTime(95, bt + 0.16);
        bGain.gain.setValueAtTime(0.34, bt);
        bGain.gain.exponentialRampToValueAtTime(0.001, bt + 0.18);
        bassOsc.connect(bassFilter);
        bassFilter.connect(bGain);
        bGain.connect(bus);
        bassOsc.start(bt);
        bassOsc.stop(bt + 0.19);
      }
    }

    const rendered = await offline.startRendering();
    this.setBuffer(rendered);
    const peaks = this.computeWaveformPeaks(rendered, 180);

    return {
      buffer: rendered,
      metadata: {
        name: 'B1 Club House Groove (124 BPM)',
        duration: rendered.duration,
        sampleRate: rendered.sampleRate,
        numberOfChannels: rendered.numberOfChannels,
        isDemo: true,
      },
      peaks,
    };
  }

  private setBuffer(buf: AudioBuffer): void {
    this.stop();
    this.buffer = buf;
    this.remixBuffer = null;
    this.pauseOffset = 0;
  }

  public setRemixBuffer(buf: AudioBuffer | null): void {
    this.remixBuffer = buf;
    if (this.isPlaying && this.buffer) {
      // Seamlessly restart phase-locked remix stream at current track offset
      const currentOffset = this.getCurrentTime();
      this.startRemixSource(currentOffset, this.ensureContext().currentTime);
    }
  }

  public getRemixBuffer(): AudioBuffer | null {
    return this.remixBuffer;
  }

  public getBuffer(): AudioBuffer | null {
    return this.buffer;
  }

  public computeWaveformPeaks(buf: AudioBuffer, bars: number): number[] {
    const channelData = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(channelData.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) {
      let max = 0;
      const start = i * step;
      const end = Math.min(start + step, channelData.length);
      for (let j = start; j < end; j += Math.max(1, Math.floor(step / 48))) {
        const val = Math.abs(channelData[j]);
        if (val > max) max = val;
      }
      peaks.push(Math.min(1, Math.max(0.06, max)));
    }
    return peaks;
  }

  public setOnEnded(cb: (() => void) | null): void {
    this.onEndedCallback = cb;
  }

  private startRemixSource(offset: number, when: number): void {
    this.stopRemixOnly();
    if (!this.remixBuffer || !this.ctx || !this.remixGain) return;

    const rSrc = this.ctx.createBufferSource();
    rSrc.buffer = this.remixBuffer;
    rSrc.loop = this.isLooping;
    rSrc.connect(this.remixGain);

    const clampedOffset = Math.max(0, Math.min(offset, this.remixBuffer.duration - 0.01));
    rSrc.start(when, clampedOffset);
    this.remixSourceNode = rSrc;
  }

  public play(offsetSeconds?: number): boolean {
    if (!this.buffer) return false;
    const ctx = this.ensureContext();
    this.stopSourceOnly();
    this.stopRemixOnly();

    const offset =
      offsetSeconds !== undefined
        ? Math.max(0, Math.min(offsetSeconds, this.buffer.duration - 0.01))
        : this.pauseOffset % this.buffer.duration;

    const startAt = ctx.currentTime + 0.015;

    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = this.isLooping;
    src.connect(this.deckInputGain!);

    src.onended = () => {
      if (this.sourceNode === src && !this.isLooping && this.isPlaying) {
        this.isPlaying = false;
        this.pauseOffset = 0;
        this.sourceNode = null;
        this.stopRemixOnly();
        this.stopSubBeatScheduler();
        this.onEndedCallback?.();
      }
    };

    src.start(startAt, offset);
    this.sourceNode = src;

    if (this.remixBuffer) {
      this.startRemixSource(offset, startAt);
    }

    this.startTime = startAt - offset;
    this.pauseOffset = offset;
    this.isPlaying = true;
    this.lastScheduledBeatIndex = -1;
    this.lastRealtimeBeatCtxTime = -1;
    this.lastSpectralBeatCtxTime = -1;
    this.lastBassBoostTriggerCtxTime = -1;
    this.lastSubTriggerCtxTime = -1;
    this.rollingKickEnergy = 0.04;
    this.averageBeatFlux = 0;
    this.prevBeatSpectrumBuf?.fill(0);
    this.startSubBeatScheduler();
    return true;
  }

  public pause(): void {
    if (!this.isPlaying || !this.ctx) return;
    this.pauseOffset = this.getCurrentTime();
    this.stopSourceOnly();
    this.stopRemixOnly();
    this.stopSubBeatScheduler();
    this.isPlaying = false;
  }

  public stop(): void {
    this.stopSourceOnly();
    this.stopRemixOnly();
    this.stopVoiceOnly();
    this.stopSubBeatScheduler();
    this.isPlaying = false;
    this.pauseOffset = 0;
    this.setDucked(false);
  }

  public seek(seconds: number): void {
    if (!this.buffer) return;
    const clamped = Math.max(0, Math.min(seconds, this.buffer.duration));
    this.pauseOffset = clamped;
    if (this.isPlaying) {
      this.play(clamped);
    }
  }

  private stopSourceOnly(): void {
    if (this.sourceNode) {
      const prev = this.sourceNode;
      this.sourceNode = null;
      prev.onended = null;
      try {
        prev.stop();
      } catch {
        // Ignore if already stopped
      }
      prev.disconnect();
    }
  }

  private stopRemixOnly(): void {
    if (this.remixSourceNode) {
      const prev = this.remixSourceNode;
      this.remixSourceNode = null;
      try {
        prev.stop();
      } catch {
        // Ignore if already stopped
      }
      prev.disconnect();
    }
  }

  private stopVoiceOnly(): void {
    if (this.voiceSourceNode) {
      const prev = this.voiceSourceNode;
      this.voiceSourceNode = null;
      prev.onended = null;
      try {
        prev.stop();
      } catch {
        // Ignore if already stopped
      }
      prev.disconnect();
    }
  }

  public getCurrentTime(): number {
    if (!this.buffer) return 0;
    if (!this.isPlaying || !this.ctx) return this.pauseOffset;
    const elapsed = Math.max(0, this.ctx.currentTime - this.startTime);
    if (this.isLooping) {
      return elapsed % this.buffer.duration;
    }
    return Math.min(elapsed, this.buffer.duration);
  }

  public getDuration(): number {
    return this.buffer ? this.buffer.duration : 0;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public setLoop(loop: boolean): void {
    this.isLooping = loop;
    if (this.sourceNode) {
      this.sourceNode.loop = loop;
    }
    if (this.remixSourceNode) {
      this.remixSourceNode.loop = loop;
    }
  }

  private computeDynamicSubBusGain(): number {
    const effBass = this.getEffectiveBassDb();
    if (!this.dynamicSubEnabled || effBass <= 0) return 0;
    const bassScale = Math.min(1.15, 0.35 + (effBass / 24) * 0.8);
    // Stronger standalone real-time sub synth when Auto DJ backing is off; clean harmonic reinforcement when on
    const baseGain = this.remixEnabled ? 0.36 : 0.68;
    const duckMultiplier = this.isDucked ? 0.24 : 1;
    return baseGain * bassScale * duckMultiplier;
  }

  private measureRealtimeLowEndEnergy(): number {
    if (!this.lowEndFollowerAnalyser || !this.lowEndBins || !this.ctx) return 0.5;
    this.lowEndFollowerAnalyser.getByteFrequencyData(this.lowEndBins);
    // Bins 0..3 cover ~0..340Hz low-end punch & sub energy
    let sum = 0;
    const binCount = Math.min(4, this.lowEndBins.length);
    for (let i = 0; i < binCount; i++) {
      sum += this.lowEndBins[i];
    }
    return binCount > 0 ? sum / (binCount * 255) : 0.5;
  }

  private getBeatSubHz(barIndex: number): number {
    const profile = this.beatSyncProfile;
    let hz = this.subHarmonicHz;
    if (profile && profile.barSemitones.length > 0) {
      const semi = profile.barSemitones[barIndex % profile.barSemitones.length] ?? 0;
      let keyHz = 55 * Math.pow(2, semi / 12);
      while (keyHz > 64) keyHz /= 2;
      while (keyHz < 40) keyHz *= 2;
      // Blend toward user-configured subHarmonicHz anchor (50Hz) while staying musically in key
      hz = this.subHarmonicHz * 0.45 + keyHz * 0.55;
    }
    return Math.max(38, Math.min(68, hz));
  }

  private scheduleRealtimeSubVoice(
    whenCtxTime: number,
    freqHz: number,
    durSec: number,
    amplitude: number
  ): void {
    if (!this.ctx || !this.dynamicSubFilter) return;
    const ctx = this.ctx;
    const subOsc = ctx.createOscillator();
    const harmOsc = ctx.createOscillator();
    const harmGain = ctx.createGain();
    const voiceEnv = ctx.createGain();

    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(freqHz, whenCtxTime);

    harmOsc.type = 'triangle';
    harmOsc.frequency.setValueAtTime(freqHz * 2, whenCtxTime);
    harmGain.gain.setValueAtTime(0.18, whenCtxTime);

    // Sidechained attack swell (4:1 pocket around kick transient) + smooth musical decay
    const duckAttack = Math.min(0.065, durSec * 0.16);
    const peakTime = whenCtxTime + duckAttack;
    const endTime = whenCtxTime + durSec;

    voiceEnv.gain.setValueAtTime(0.0008, whenCtxTime);
    voiceEnv.gain.exponentialRampToValueAtTime(Math.max(0.05, amplitude), peakTime);
    voiceEnv.gain.exponentialRampToValueAtTime(0.0008, endTime);

    subOsc.connect(voiceEnv);
    harmOsc.connect(harmGain);
    harmGain.connect(voiceEnv);
    voiceEnv.connect(this.dynamicSubFilter);

    this.activeSubVoices.add(subOsc);
    this.activeSubVoices.add(harmOsc);
    subOsc.onended = () => {
      this.activeSubVoices.delete(subOsc);
      this.activeSubVoices.delete(harmOsc);
      subOsc.disconnect();
      harmOsc.disconnect();
      harmGain.disconnect();
      voiceEnv.disconnect();
    };

    subOsc.start(whenCtxTime);
    harmOsc.start(whenCtxTime);
    subOsc.stop(endTime + 0.02);
    harmOsc.stop(endTime + 0.02);
  }

  private detectSpectralFluxBeat(nowCtxTime: number): { detected: boolean; strength: number } {
    if (
      !this.beatFluxAnalyser ||
      !this.beatSpectrumBuf ||
      !this.prevBeatSpectrumBuf ||
      !this.ctx
    ) {
      return { detected: false, strength: 0 };
    }

    this.beatFluxAnalyser.getByteFrequencyData(this.beatSpectrumBuf);

    const binWidth = this.ctx.sampleRate / this.beatFluxAnalyser.fftSize;
    const lowBin = Math.max(1, Math.floor(35 / binWidth));
    const highBin = Math.min(this.beatSpectrumBuf.length - 1, Math.ceil(160 / binWidth));

    let flux = 0;
    let count = 0;
    for (let i = lowBin; i <= highBin; i++) {
      const current = this.beatSpectrumBuf[i] / 255;
      const previous = this.prevBeatSpectrumBuf[i] / 255;
      flux += Math.max(0, current - previous);
      count++;
    }

    if (count > 0) flux /= count;
    this.prevBeatSpectrumBuf.set(this.beatSpectrumBuf);

    const threshold = Math.max(0.018, this.averageBeatFlux * 1.7);
    const isBeat = flux > threshold && nowCtxTime - this.lastSpectralBeatCtxTime > 0.22;

    // Smooth adaptive background flux estimate
    this.averageBeatFlux = this.averageBeatFlux * 0.94 + flux * 0.06;

    if (isBeat) {
      this.lastSpectralBeatCtxTime = nowCtxTime;
      const strength = Math.min(1, Math.max(0.55, flux / Math.max(0.02, threshold * 1.3)));
      return { detected: true, strength };
    }
    return { detected: false, strength: 0 };
  }

  private triggerBeatResponsiveBassBoost(whenCtxTime: number, scale = 1): void {
    if (!this.bassFilter || !this.ctx || this.beatBoostDb <= 0) return;
    const baseDb = this.getEffectiveBassDb();
    const dynamicLimit =
      this.autoMasterEnabled && this.masteringProfile
        ? Math.min(this.beatBoostDb, this.masteringProfile.optimalBeatBoostDb + 1.0)
        : this.beatBoostDb;
    const dynamicDelta = dynamicLimit * Math.max(0.45, Math.min(1, scale));
    const peakCeiling =
      this.autoMasterEnabled && this.masteringProfile
        ? this.masteringProfile.maxSafeBassDb + 4.5
        : 26;
    const peakDb = Math.min(peakCeiling, baseDb + dynamicDelta);
    const gainParam = this.bassFilter.gain;

    this.lastBassBoostTriggerCtxTime = whenCtxTime;
    gainParam.cancelScheduledValues(whenCtxTime);
    gainParam.setTargetAtTime(peakDb, whenCtxTime, 0.025);
    gainParam.setTargetAtTime(baseDb, whenCtxTime + 0.1, 0.18);
  }

  private detectRealtimeBeatNodeTransient(nowCtxTime: number, beatSec: number): boolean {
    if (!this.beatDetectAnalyser || !this.beatTimeDomainBuf) return false;
    this.beatDetectAnalyser.getFloatTimeDomainData(this.beatTimeDomainBuf);

    let sumSq = 0;
    for (let i = 0; i < this.beatTimeDomainBuf.length; i++) {
      const s = this.beatTimeDomainBuf[i];
      sumSq += s * s;
    }
    const instantRms = Math.sqrt(sumSq / this.beatTimeDomainBuf.length);

    // Smooth adaptive threshold tracker on the 75Hz kick detector node
    const prevAvg = this.rollingKickEnergy;
    this.rollingKickEnergy = prevAvg * 0.88 + instantRms * 0.12;

    const minRefractorySec = Math.max(0.24, beatSec * 0.65);
    const isBeatOnset =
      instantRms > Math.max(0.036, prevAvg * 1.38) &&
      nowCtxTime - this.lastRealtimeBeatCtxTime >= minRefractorySec;

    if (isBeatOnset) {
      this.lastRealtimeBeatCtxTime = nowCtxTime;
      return true;
    }
    return false;
  }

  private pulseSubWeightEq(whenCtxTime: number, boostAmountDb: number, durSec: number): void {
    if (!this.subWeightFilter || !this.ctx) return;
    const baseSubDb = Math.min(5, Math.round(this.getEffectiveBassDb() * 0.22));
    const peakSubDb = Math.min(8, baseSubDb + boostAmountDb);
    const gainParam = this.subWeightFilter.gain;
    gainParam.cancelScheduledValues(whenCtxTime);
    gainParam.setTargetAtTime(peakSubDb, whenCtxTime, 0.012);
    gainParam.setTargetAtTime(baseSubDb, whenCtxTime + Math.min(0.14, durSec * 0.35), 0.06);
  }

  private tickRealtimeSubScheduler(): void {
    if (!this.isPlaying || !this.ctx || !this.buffer) return;
    if (!this.dynamicSubEnabled && this.beatBoostDb <= 0) return;

    const ctx = this.ctx;
    const trackTime = this.getCurrentTime();
    const duration = this.buffer.duration;
    if (duration <= 0) return;

    const profile = this.beatSyncProfile;
    const bpm = profile?.bpm ?? this.fxBpm;
    const beatSec = 60 / Math.max(70, Math.min(170, bpm));
    const lookaheadSec = 0.12;
    const liveLowEnergy = this.measureRealtimeLowEndEnergy();

    // Dynamic envelope adaptation: lift sub synthesis when song low-end dips, tighten when already dense
    const dynamicGainScale = Math.max(0.65, Math.min(1.25, 1.12 - liveLowEnergy * 0.42));

    // Real-Time Web Audio Beat Detectors:
    //   1) 4096-pt 35-160Hz Spectral Flux Onset Detector
    //   2) 75Hz Bandpass Kick Transient Backup Detector
    const spectralBeat = this.detectSpectralFluxBeat(ctx.currentTime);
    const transientBeat = this.detectRealtimeBeatNodeTransient(ctx.currentTime, beatSec);
    const detectedLiveBeat = spectralBeat.detected || transientBeat;

    if (detectedLiveBeat && this.beatBoostDb > 0) {
      this.triggerBeatResponsiveBassBoost(
        ctx.currentTime,
        spectralBeat.detected ? spectralBeat.strength : 0.85
      );
    }

    if (!this.dynamicSubEnabled) return;

    if (profile && profile.beatTimes.length > 0) {
      const beats = profile.beatTimes;
      const windowEnd = trackTime + lookaheadSec;

      for (let i = 0; i < beats.length; i++) {
        const bt = beats[i];
        let delta = bt - trackTime;
        if (this.isLooping && delta < -duration * 0.5) {
          delta += duration;
        }
        if (delta >= -0.015 && delta <= lookaheadSec && i !== this.lastScheduledBeatIndex) {
          this.lastScheduledBeatIndex = i;
          const barIndex = Math.floor(i / 4);
          const role = profile.barRoles[barIndex] ?? 'groove';
          const barBoost = profile.barBassBoosts[barIndex] ?? 1.05;
          const subHz = this.getBeatSubHz(barIndex);
          const when = Math.max(ctx.currentTime, ctx.currentTime + delta);

          const roleWeight =
            role === 'intro' ? 0.55 : role === 'breakdown' ? 0.85 : role === 'drop' ? 1.0 : 0.88;
          const amp = Math.min(0.95, 0.72 * roleWeight * Math.min(1.2, barBoost) * dynamicGainScale);
          const voiceDur = Math.min(beatSec * 0.86, 0.52);

          if (when - this.lastSubTriggerCtxTime >= Math.max(0.2, beatSec * 0.42)) {
            this.lastSubTriggerCtxTime = when;
            this.scheduleRealtimeSubVoice(when, subHz, voiceDur, amp);
            this.pulseSubWeightEq(when, role === 'drop' ? 3 : 2, voiceDur);
            if (
              this.beatBoostDb > 0 &&
              when - this.lastBassBoostTriggerCtxTime >= Math.max(0.24, beatSec * 0.65)
            ) {
              this.triggerBeatResponsiveBassBoost(when, role === 'drop' ? 1 : 0.78);
            }
          }

          // Off-beat sub pulse on energetic groove/drop bars for rolling club bass
          if (role === 'drop' || role === 'groove') {
            const offWhen = when + beatSec * 0.5;
            if (bt + beatSec * 0.5 < duration - 0.08 && windowEnd >= bt) {
              this.scheduleRealtimeSubVoice(
                offWhen,
                subHz,
                Math.min(beatSec * 0.42, 0.24),
                amp * 0.62
              );
            }
          }
        }
      }

      // If live Web Audio beat node detects an extra kick transient between grid markers, fire dynamic booster
      if (detectedLiveBeat && ctx.currentTime - this.lastSubTriggerCtxTime >= Math.max(0.22, beatSec * 0.45)) {
        const approxBar = Math.max(0, Math.floor(trackTime / (beatSec * 4)));
        const subHz = this.getBeatSubHz(approxBar);
        this.lastSubTriggerCtxTime = ctx.currentTime;
        this.scheduleRealtimeSubVoice(
          ctx.currentTime,
          subHz,
          Math.min(beatSec * 0.65, 0.36),
          0.68 * dynamicGainScale
        );
        this.pulseSubWeightEq(ctx.currentTime, 2.5, beatSec * 0.65);
      }
      return;
    }

    // Real-time beat-node driven dynamic sub-bass booster when no pre-scanned beatTimes exist
    if (detectedLiveBeat) {
      this.lastSubTriggerCtxTime = ctx.currentTime;
      const dur = Math.min(beatSec * 0.82, 0.48);
      this.scheduleRealtimeSubVoice(ctx.currentTime, this.subHarmonicHz, dur, 0.78 * dynamicGainScale);
      this.pulseSubWeightEq(ctx.currentTime, 3, dur);
      return;
    }

    // Fallback steady beat grid if audio is quiet between beats
    const beatIndex = Math.floor((trackTime + lookaheadSec) / beatSec);
    if (beatIndex > this.lastScheduledBeatIndex) {
      this.lastScheduledBeatIndex = beatIndex;
      const beatTime = beatIndex * beatSec;
      const delta = beatTime - trackTime;
      if (delta >= -0.02 && delta <= lookaheadSec) {
        const when = Math.max(ctx.currentTime, ctx.currentTime + delta);
        if (when - this.lastSubTriggerCtxTime >= Math.max(0.22, beatSec * 0.5)) {
          this.lastSubTriggerCtxTime = when;
          const dur = Math.min(beatSec * 0.82, 0.48);
          this.scheduleRealtimeSubVoice(when, this.subHarmonicHz, dur, 0.7 * dynamicGainScale);
          this.pulseSubWeightEq(when, 2, dur);
        }
      }
    }
  }

  private startSubBeatScheduler(): void {
    this.stopSubBeatScheduler();
    if (!this.dynamicSubEnabled && this.beatBoostDb <= 0) return;
    this.tickRealtimeSubScheduler();
    this.subSchedulerTimer = window.setInterval(() => {
      this.tickRealtimeSubScheduler();
    }, 25);
  }

  private stopSubBeatScheduler(): void {
    if (this.subSchedulerTimer !== null) {
      window.clearInterval(this.subSchedulerTimer);
      this.subSchedulerTimer = null;
    }
    this.lastScheduledBeatIndex = -1;
    for (const node of this.activeSubVoices) {
      try {
        (node as OscillatorNode).stop();
      } catch {
        // Ignore already stopped oscillators
      }
      node.disconnect();
    }
    this.activeSubVoices.clear();
  }

  public setBeatSyncProfile(profile: BeatSyncProfile | null): void {
    this.beatSyncProfile = profile;
    this.lastScheduledBeatIndex = -1;
    if (profile?.bpm) {
      this.setFxBpm(profile.bpm);
    }
  }

  public setDynamicSubEnabled(enabled: boolean): void {
    this.dynamicSubEnabled = enabled;
    if (this.dynamicSubBus && this.ctx) {
      this.dynamicSubBus.gain.setTargetAtTime(
        this.computeDynamicSubBusGain(),
        this.ctx.currentTime,
        0.03
      );
    }
    if ((enabled || this.beatBoostDb > 0) && this.isPlaying) {
      this.startSubBeatScheduler();
    } else if (!enabled && this.beatBoostDb <= 0) {
      this.stopSubBeatScheduler();
    }
  }

  public setBeatBoostDb(db: number): void {
    this.beatBoostDb = Math.max(0, Math.min(9, db));
    if (this.bassFilter && this.ctx && this.beatBoostDb <= 0) {
      this.bassFilter.gain.setTargetAtTime(this.getEffectiveBassDb(), this.ctx.currentTime, 0.03);
    }
    if (this.isPlaying) {
      if (this.beatBoostDb > 0 && this.subSchedulerTimer === null) {
        this.startSubBeatScheduler();
      } else if (this.beatBoostDb <= 0 && !this.dynamicSubEnabled) {
        this.stopSubBeatScheduler();
      }
    }
  }

  private getEffectiveBassDb(): number {
    if (this.autoMasterEnabled && this.masteringProfile) {
      return Math.min(this.bassBoostDb, this.masteringProfile.maxSafeBassDb);
    }
    return this.bassBoostDb;
  }

  public setAutoMasterEnabled(enabled: boolean): void {
    this.autoMasterEnabled = enabled;
    this.applyMasteringState();
  }

  public setMasteringProfile(profile: MasteringProfile | null): void {
    this.masteringProfile = profile;
    this.applyMasteringState();
  }

  private applyMasteringState(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const active = this.autoMasterEnabled && this.masteringProfile !== null;
    const p = this.masteringProfile;

    if (this.deckInputGain) {
      this.deckInputGain.gain.setTargetAtTime(active && p ? p.inputTrimGain : 1.0, now, 0.03);
    }

    const effBass = this.getEffectiveBassDb();
    if (this.subWeightFilter) {
      this.subWeightFilter.gain.setTargetAtTime(
        Math.min(5, Math.round(effBass * 0.22)),
        now,
        0.025
      );
    }
    if (this.bassFilter) {
      this.bassFilter.gain.setTargetAtTime(effBass, now, 0.03);
    }
    if (this.bassPunchFilter) {
      this.bassPunchFilter.gain.setTargetAtTime(Math.round(effBass * 0.3), now, 0.025);
    }

    if (this.midMudCutFilter) {
      this.midMudCutFilter.gain.setTargetAtTime(
        active && p ? p.mudCutDb : -Math.min(4, Math.round(effBass * 0.16)),
        now,
        0.03
      );
    }
    if (this.vocalClarityFilter) {
      this.vocalClarityFilter.gain.setTargetAtTime(active && p ? p.vocalClarityDb : 0.0, now, 0.03);
    }

    if (this.lowBandCompressor) {
      this.lowBandCompressor.threshold.setTargetAtTime(active && p ? p.multiband.low.threshold : -15, now, 0.03);
      this.lowBandCompressor.knee.setTargetAtTime(active && p ? p.multiband.low.knee : 6, now, 0.03);
      this.lowBandCompressor.ratio.setTargetAtTime(active && p ? p.multiband.low.ratio : 4, now, 0.03);
      this.lowBandCompressor.attack.setTargetAtTime(active && p ? p.multiband.low.attack : 0.004, now, 0.03);
      this.lowBandCompressor.release.setTargetAtTime(active && p ? p.multiband.low.release : 0.11, now, 0.03);
    }
    if (this.lowBandMakeupGain) {
      this.lowBandMakeupGain.gain.setTargetAtTime(
        active && p ? p.multiband.low.makeupGain : 1.0,
        now,
        0.03
      );
    }

    if (this.midBandCompressor) {
      this.midBandCompressor.threshold.setTargetAtTime(active && p ? p.multiband.mid.threshold : -12, now, 0.03);
      this.midBandCompressor.knee.setTargetAtTime(active && p ? p.multiband.mid.knee : 8, now, 0.03);
      this.midBandCompressor.ratio.setTargetAtTime(active && p ? p.multiband.mid.ratio : 1.5, now, 0.03);
      this.midBandCompressor.attack.setTargetAtTime(active && p ? p.multiband.mid.attack : 0.01, now, 0.03);
      this.midBandCompressor.release.setTargetAtTime(active && p ? p.multiband.mid.release : 0.145, now, 0.03);
    }
    if (this.midBandMakeupGain) {
      this.midBandMakeupGain.gain.setTargetAtTime(
        active && p ? p.multiband.mid.makeupGain : 1.0,
        now,
        0.03
      );
    }

    if (this.highBandCompressor) {
      this.highBandCompressor.threshold.setTargetAtTime(active && p ? p.multiband.high.threshold : -12, now, 0.03);
      this.highBandCompressor.knee.setTargetAtTime(active && p ? p.multiband.high.knee : 6, now, 0.03);
      this.highBandCompressor.ratio.setTargetAtTime(active && p ? p.multiband.high.ratio : 1.5, now, 0.03);
      this.highBandCompressor.attack.setTargetAtTime(active && p ? p.multiband.high.attack : 0.004, now, 0.03);
      this.highBandCompressor.release.setTargetAtTime(active && p ? p.multiband.high.release : 0.09, now, 0.03);
    }
    if (this.highBandMakeupGain) {
      this.highBandMakeupGain.gain.setTargetAtTime(
        active && p ? p.multiband.high.makeupGain : 1.0,
        now,
        0.03
      );
    }

    if (this.masterNormalizeGain) {
      this.masterNormalizeGain.gain.setTargetAtTime(
        active && p ? p.normalizationGain : 1.0,
        now,
        0.04
      );
    }

    if (this.dynamicSubBus) {
      this.dynamicSubBus.gain.setTargetAtTime(this.computeDynamicSubBusGain(), now, 0.03);
    }
  }

  public setBassBoost(db: number): void {
    this.bassBoostDb = Math.max(0, Math.min(24, db));
    const effBass = this.getEffectiveBassDb();
    if (this.subWeightFilter && this.ctx) {
      this.subWeightFilter.gain.setTargetAtTime(
        Math.min(5, Math.round(effBass * 0.22)),
        this.ctx.currentTime,
        0.02
      );
    }
    if (this.bassFilter && this.ctx) {
      this.bassFilter.gain.setTargetAtTime(effBass, this.ctx.currentTime, 0.03);
    }
    if (this.bassPunchFilter && this.ctx) {
      this.bassPunchFilter.gain.setTargetAtTime(
        Math.round(effBass * 0.3),
        this.ctx.currentTime,
        0.02
      );
    }
    if (this.midMudCutFilter && this.ctx && !(this.autoMasterEnabled && this.masteringProfile)) {
      this.midMudCutFilter.gain.setTargetAtTime(
        -Math.min(4, Math.round(effBass * 0.16)),
        this.ctx.currentTime,
        0.02
      );
    }
    if (this.dynamicSubBus && this.ctx) {
      this.dynamicSubBus.gain.setTargetAtTime(
        this.computeDynamicSubBusGain(),
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public setBassFrequency(hz: number): void {
    this.bassFreqHz = hz;
    if (this.bassFilter && this.ctx) {
      this.bassFilter.frequency.setTargetAtTime(hz, this.ctx.currentTime, 0.02);
    }
  }

  public setTrebleBoost(db: number): void {
    this.trebleBoostDb = Math.max(0, Math.min(12, db));
    if (this.trebleFilter && this.ctx) {
      this.trebleFilter.gain.setTargetAtTime(this.trebleBoostDb, this.ctx.currentTime, 0.02);
    }
  }

  public setSidechainRatio(ratio: number): void {
    this.sidechainRatio = Math.max(1, Math.min(12, ratio));
    if (this.compressor && this.ctx) {
      this.compressor.ratio.setTargetAtTime(this.sidechainRatio, this.ctx.currentTime, 0.02);
    }
  }

  public setSubHarmonicHz(hz: number): void {
    this.subHarmonicHz = Math.max(35, Math.min(70, hz));
    if (this.subWeightFilter && this.ctx) {
      this.subWeightFilter.frequency.setTargetAtTime(
        this.subHarmonicHz,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public setMasterLimiterThreshold(db: number): void {
    this.limiterThresholdDb = Math.max(-6, Math.min(-0.1, db));
    if (this.masterLimiter && this.ctx) {
      this.masterLimiter.threshold.setTargetAtTime(
        this.limiterThresholdDb,
        this.ctx.currentTime,
        0.02
      );
    }
    if (this.brickwallClipper) {
      this.brickwallClipper.curve = createBrickwallCurve(this.limiterThresholdDb);
    }
  }

  public setDeckVolume(vol: number): void {
    this.deckVolume = Math.max(0, Math.min(1, vol));
    if (this.deckGain && this.ctx && !this.isDucked) {
      this.deckGain.gain.setTargetAtTime(this.deckVolume, this.ctx.currentTime, 0.02);
    }
  }

  public setDjEchoLevel(level: number): void {
    this.djEchoLevel = Math.max(0, Math.min(0.5, level));
    if (this.fxGain && this.ctx && !this.isDucked) {
      this.fxGain.gain.setTargetAtTime(this.djEchoLevel, this.ctx.currentTime, 0.03);
    }
  }

  public setFxBpm(bpm: number): void {
    this.fxBpm = Math.max(70, Math.min(170, bpm));
    if (this.fxDelay && this.ctx) {
      const delaySec = Math.min(0.65, (60 / this.fxBpm) * 0.75);
      this.fxDelay.delayTime.setTargetAtTime(delaySec, this.ctx.currentTime, 0.04);
    }
  }

  public setRemixEnabled(enabled: boolean): void {
    this.remixEnabled = enabled;
    if (this.remixGain && this.ctx && !this.isDucked) {
      const target = enabled ? this.remixVolume * 1.32 : 0;
      this.remixGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.04);
    }
    if (this.dynamicSubBus && this.ctx) {
      this.dynamicSubBus.gain.setTargetAtTime(
        this.computeDynamicSubBusGain(),
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public setRemixVolume(vol: number): void {
    this.remixVolume = Math.max(0, Math.min(1, vol));
    if (this.remixGain && this.ctx && !this.isDucked) {
      const target = this.remixEnabled ? this.remixVolume * 1.32 : 0;
      this.remixGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
    }
  }

  public setPadVolume(vol: number): void {
    this.padVolume = Math.max(0, Math.min(1, vol));
    if (this.padGain && this.ctx) {
      this.padGain.gain.setTargetAtTime(this.padVolume, this.ctx.currentTime, 0.02);
    }
  }

  public setDucked(ducked: boolean): void {
    this.isDucked = ducked;
    if (this.ctx) {
      if (this.deckGain) {
        const target = ducked ? this.deckVolume * 0.25 : this.deckVolume;
        this.deckGain.gain.setTargetAtTime(target, this.ctx.currentTime, ducked ? 0.05 : 0.16);
      }
      if (this.fxGain) {
        const target = ducked ? this.djEchoLevel * 0.2 : this.djEchoLevel;
        this.fxGain.gain.setTargetAtTime(target, this.ctx.currentTime, ducked ? 0.05 : 0.16);
      }
      if (this.remixGain) {
        const base = this.remixEnabled ? this.remixVolume * 1.32 : 0;
        const target = ducked ? base * 0.25 : base;
        this.remixGain.gain.setTargetAtTime(target, this.ctx.currentTime, ducked ? 0.05 : 0.16);
      }
      if (this.dynamicSubBus) {
        this.dynamicSubBus.gain.setTargetAtTime(
          this.computeDynamicSubBusGain(),
          this.ctx.currentTime,
          ducked ? 0.05 : 0.16
        );
      }
    }
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  public getTimeDomainData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteTimeDomainData(target);
    return true;
  }

  public getFrequencyBinCount(): number {
    return this.analyser ? this.analyser.frequencyBinCount : 256;
  }

  public async playVoiceFxIntro(fxId: VoiceFxId): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    scheduleVoiceFxCue(ctx, this.voiceGain!, ctx.currentTime, fxId);
  }

  public async playVoiceBuffer(
    voiceBuffer: AudioBuffer,
    options?: {
      autoDuck?: boolean;
      voiceFx?: VoiceFxId;
      onStart?: () => void;
      onEnd?: () => void;
    }
  ): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stopVoiceOnly();

    const { source } = scheduleProcessedVoiceDrop(
      ctx,
      this.voiceGain!,
      voiceBuffer,
      ctx.currentTime,
      options?.voiceFx ?? 'echo-reverb',
      this.fxBpm
    );

    if (options?.autoDuck) {
      this.setDucked(true);
    }
    options?.onStart?.();

    source.onended = () => {
      if (this.voiceSourceNode === source) {
        this.voiceSourceNode = null;
      }
      if (options?.autoDuck) {
        this.setDucked(false);
      }
      options?.onEnd?.();
    };

    this.voiceSourceNode = source;
  }

  public triggerHumPad(type: HumPadType, durationScale = 1): number {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const padDef = HUM_PADS.find((p) => p.id === type) ?? HUM_PADS[0];
    const dur = padDef.baseDuration * durationScale;

    if (type === 'sub') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const osc2Gain = ctx.createGain();
      const env = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(this.subHarmonicHz, now);
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(this.subHarmonicHz * 2, now);
      osc2Gain.gain.setValueAtTime(0.18, now);

      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.9, now + 0.045);
      env.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc1.connect(env);
      osc2.connect(osc2Gain);
      osc2Gain.connect(env);
      env.connect(this.padGain!);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + dur + 0.05);
      osc2.stop(now + dur + 0.05);
    } else if (type === 'drop') {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(118, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + dur * 0.72);

      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(1.0, now + 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, now + dur);

      osc.connect(env);
      env.connect(this.padGain!);

      osc.start(now);
      osc.stop(now + dur + 0.05);
    } else if (type === 'vib') {
      const carrier = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoDepth = ctx.createGain();
      const carrierGain = ctx.createGain();
      const env = ctx.createGain();

      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(64, now);
      carrierGain.gain.setValueAtTime(0.6, now);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(8.5, now);
      lfoDepth.gain.setValueAtTime(0.35, now);

      lfo.connect(lfoDepth);
      lfoDepth.connect(carrierGain.gain);

      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.92, now + 0.05);
      env.gain.exponentialRampToValueAtTime(0.001, now + dur);

      carrier.connect(carrierGain);
      carrierGain.connect(env);
      env.connect(this.padGain!);

      carrier.start(now);
      lfo.start(now);
      carrier.stop(now + dur + 0.05);
      lfo.stop(now + dur + 0.05);
    } else {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const oscSub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();

      oscA.type = 'sawtooth';
      oscA.frequency.setValueAtTime(73.42, now);
      oscB.type = 'sawtooth';
      oscB.frequency.setValueAtTime(74.15, now);
      oscSub.type = 'sine';
      oscSub.frequency.setValueAtTime(55, now);

      filter.type = 'lowpass';
      filter.Q.value = 2.2;
      filter.frequency.setValueAtTime(140, now);
      filter.frequency.linearRampToValueAtTime(580, now + dur * 0.42);
      filter.frequency.exponentialRampToValueAtTime(160, now + dur);

      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.55, now + dur * 0.25);
      env.gain.exponentialRampToValueAtTime(0.001, now + dur);

      oscA.connect(filter);
      oscB.connect(filter);
      oscSub.connect(filter);
      filter.connect(env);
      env.connect(this.padGain!);

      oscA.start(now);
      oscB.start(now);
      oscSub.start(now);
      oscA.stop(now + dur + 0.05);
      oscB.stop(now + dur + 0.05);
      oscSub.stop(now + dur + 0.05);
    }

    return dur * 1000;
  }

  public dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

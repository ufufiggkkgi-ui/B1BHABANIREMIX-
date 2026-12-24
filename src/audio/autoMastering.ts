export interface MultibandBandParams {
  threshold: number;
  knee: number;
  ratio: number;
  attack: number;
  release: number;
  makeupGain: number;
}

export interface FrequencyDistribution {
  low: number; // < 150 Hz
  lowMid: number; // 150 - 450 Hz
  vocal: number; // 450 - 3800 Hz
  high: number; // > 3800 Hz
}

export interface MasteringProfile {
  peakLinear: number;
  peakDb: number;
  rmsDb: number;
  crestFactorDb: number;
  bandRatios: FrequencyDistribution;
  inputTrimDb: number;
  inputTrimGain: number;
  maxSafeBassDb: number;
  optimalBassDb: number;
  optimalBassFreqHz: number;
  optimalBeatBoostDb: number;
  mudCutDb: number;
  vocalClarityDb: number;
  optimalTrebleDb: number;
  targetMasterRmsDb: number;
  normalizationGainDb: number;
  normalizationGain: number;
  limiterCeilingDb: number;
  multiband: {
    low: MultibandBandParams;
    mid: MultibandBandParams;
    high: MultibandBandParams;
  };
  summaryNote: string;
}

export interface NormalizationResult {
  gain: number;
  gainDb: number;
  measuredRmsDb: number;
  measuredPeakDb: number;
}

export const DEFAULT_TARGET_MASTER_RMS_DB = -9.5;
export const DEFAULT_MASTER_CEILING_DB = -0.3;

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  return 20 * Math.log10(Math.max(1e-7, linear));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function onePoleCoeff(cutoffHz: number, sampleRate: number): number {
  const wc = 2 * Math.PI * Math.min(cutoffHz, sampleRate * 0.42);
  return wc / (wc + sampleRate);
}

/**
 * Analyzes an uploaded AudioBuffer BEFORE any remix or EQ processing to measure:
 *  - True sample peak & active-frame RMS loudness
 *  - 4-band frequency energy distribution (<150Hz, 150-450Hz, 450-3800Hz, >3800Hz)
 *  - Safe low-shelf bass ceiling to prevent clipping & distortion
 *  - Vocal clarity boost & mud-cut EQ targets
 *  - Dynamic 3-band multiband compression thresholds/ratios
 *  - Output loudness normalization gain targeting a consistent club master level
 */
export function analyzeTrackForMastering(
  buffer: AudioBuffer,
  targetMasterRmsDb: number = DEFAULT_TARGET_MASTER_RMS_DB
): MasteringProfile {
  const channels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;

  const ch0 = buffer.getChannelData(0);
  const ch1 = channels > 1 ? buffer.getChannelData(1) : ch0;

  // 1. Measure true sample peak across channels (stride 1 for short tracks, max 2 for huge files)
  let peakLinear = 0;
  const peakStride = length > 44100 * 360 ? 2 : 1;
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += peakStride) {
      const abs = data[i] < 0 ? -data[i] : data[i];
      if (abs > peakLinear) peakLinear = abs;
    }
  }
  const peakDb = roundTo(clamp(linearToDb(peakLinear), -60, 6), 1);

  // 2. Measure gated RMS + 4-band frequency distribution in a fast single pass
  //    Downsample to ~16 kHz effective rate so Nyquist stays well above 3.8 kHz vocal/high split.
  const dsStride = Math.max(1, Math.floor(sampleRate / 16000));
  const dsRate = sampleRate / dsStride;

  const a150 = onePoleCoeff(150, dsRate);
  const a450 = onePoleCoeff(450, dsRate);
  const a3800 = onePoleCoeff(3800, dsRate);

  // Two-pole cascaded LPs give cleaner band separation (~12 dB/oct)
  let lp150a = 0;
  let lp150b = 0;
  let lp450a = 0;
  let lp450b = 0;
  let lp3800a = 0;
  let lp3800b = 0;

  const frameSamples = Math.max(32, Math.floor(dsRate * 0.05)); // 50ms analysis frames
  const silenceGateSq = Math.pow(dbToLinear(-45), 2);

  let activeEnergySum = 0;
  let activeFrameCount = 0;
  let lowSqSum = 0;
  let lowMidSqSum = 0;
  let vocalSqSum = 0;
  let highSqSum = 0;

  let frameEnergy = 0;
  let frameLow = 0;
  let frameLowMid = 0;
  let frameVocal = 0;
  let frameHigh = 0;
  let frameCount = 0;

  const flushFrame = () => {
    if (frameCount === 0) return;
    const meanSq = frameEnergy / frameCount;
    if (meanSq > silenceGateSq) {
      activeEnergySum += meanSq;
      activeFrameCount++;
      lowSqSum += frameLow / frameCount;
      lowMidSqSum += frameLowMid / frameCount;
      vocalSqSum += frameVocal / frameCount;
      highSqSum += frameHigh / frameCount;
    }
    frameEnergy = 0;
    frameLow = 0;
    frameLowMid = 0;
    frameVocal = 0;
    frameHigh = 0;
    frameCount = 0;
  };

  for (let i = 0; i < length; i += dsStride) {
    const mono = channels > 1 ? 0.5 * (ch0[i] + ch1[i]) : ch0[i];

    lp150a += a150 * (mono - lp150a);
    lp150b += a150 * (lp150a - lp150b);

    lp450a += a450 * (mono - lp450a);
    lp450b += a450 * (lp450a - lp450b);

    lp3800a += a3800 * (mono - lp3800a);
    lp3800b += a3800 * (lp3800a - lp3800b);

    const low = lp150b;
    const lowMid = lp450b - lp150b;
    const vocal = lp3800b - lp450b;
    const high = mono - lp3800b;

    frameEnergy += mono * mono;
    frameLow += low * low;
    frameLowMid += lowMid * lowMid;
    frameVocal += vocal * vocal;
    frameHigh += high * high;
    frameCount++;

    if (frameCount >= frameSamples) {
      flushFrame();
    }
  }
  flushFrame();

  const rmsLinear =
    activeFrameCount > 0 ? Math.sqrt(activeEnergySum / activeFrameCount) : peakLinear * 0.35;
  const rmsDb = roundTo(clamp(linearToDb(rmsLinear), -48, 0), 1);
  const crestFactorDb = roundTo(clamp(peakDb - rmsDb, 1, 30), 1);

  const totalBandEnergy = lowSqSum + lowMidSqSum + vocalSqSum + highSqSum;
  const bandRatios: FrequencyDistribution =
    totalBandEnergy > 1e-9
      ? {
          low: roundTo(lowSqSum / totalBandEnergy, 3),
          lowMid: roundTo(lowMidSqSum / totalBandEnergy, 3),
          vocal: roundTo(vocalSqSum / totalBandEnergy, 3),
          high: roundTo(highSqSum / totalBandEnergy, 3),
        }
      : { low: 0.34, lowMid: 0.24, vocal: 0.28, high: 0.14 };

  // 3. Pre-EQ Input Trim: bring track peak to a safe -3.5 dBFS headroom window before boosts
  //    (Prevents hot/clipped masters from distorting inside bass EQ & lifts quiet recordings cleanly)
  const desiredPrePeakDb = -3.5;
  const rawTrimDb = desiredPrePeakDb - peakDb;
  const inputTrimDb = roundTo(clamp(rawTrimDb, -10, 6), 1);
  const inputTrimGain = roundTo(dbToLinear(inputTrimDb), 4);

  // 4. Safe Low-Shelf Bass Cap & Optimal Bass Boost
  //    Tracks with heavy native low-end OR loud/compressed crest factor receive strictly limited bass boost
  //    so club bass hits hard without muddiness, pumping, or clipping.
  let maxSafeBassDb = 13;
  if (bandRatios.low >= 0.50) {
    maxSafeBassDb = 6;
  } else if (bandRatios.low >= 0.40) {
    maxSafeBassDb = 8;
  } else if (bandRatios.low >= 0.30) {
    maxSafeBassDb = 10;
  } else if (bandRatios.low >= 0.20) {
    maxSafeBassDb = 12;
  } else {
    maxSafeBassDb = 14;
  }

  // Tighten safe cap further if track is already heavily brickwall-mastered (very low crest factor)
  if (crestFactorDb < 7.5) {
    maxSafeBassDb = Math.max(4, maxSafeBassDb - 2);
  } else if (crestFactorDb < 9.5) {
    maxSafeBassDb = Math.max(5, maxSafeBassDb - 1);
  }

  // Pick optimal low-shelf bass boost inside the safe ceiling
  const rawOptimalBass =
    bandRatios.low < 0.18
      ? 12
      : bandRatios.low < 0.28
        ? 10
        : bandRatios.low < 0.38
          ? 8
          : bandRatios.low < 0.48
            ? 6
            : 4;
  const optimalBassDb = Math.round(clamp(rawOptimalBass, 2, maxSafeBassDb));
  const optimalBassFreqHz = bandRatios.low < 0.22 ? 95 : bandRatios.low < 0.38 ? 80 : 65;

  // Dynamic beat-triggered low-band lift capped conservatively to preserve headroom
  const optimalBeatBoostDb = roundTo(
    clamp(maxSafeBassDb * 0.38, 1.5, 5.0),
    1
  );

  // 5. Dynamic Mud Carve (275 Hz) & Vocal Clarity Boost (2.8 kHz)
  const mudCutDb = roundTo(
    -clamp(1.2 + Math.max(0, bandRatios.lowMid - 0.16) * 14, 1.2, 4.5),
    1
  );
  const vocalClarityDb = roundTo(
    clamp(2.2 + Math.max(0, 0.34 - bandRatios.vocal) * 12, 1.5, 5.0),
    1
  );

  // 6. High-Shelf Air / Brilliance (7.5 kHz)
  const optimalTrebleDb = Math.round(
    clamp(2 + (0.18 - bandRatios.high) * 20, 1, 6)
  );

  // 7. Dynamic 3-Band Multiband Compression tuning tailored to frequency density & crest factor
  const isDenseMaster = crestFactorDb < 9.5;
  const multiband = {
    low: {
      threshold: roundTo(clamp(-17 - Math.max(0, bandRatios.low - 0.32) * 12, -24, -14), 1),
      knee: 6,
      ratio: roundTo(clamp(3.6 + (bandRatios.low > 0.42 ? 1.2 : 0) + (isDenseMaster ? 0.6 : 0), 3.2, 6.0), 1),
      attack: 0.008,
      release: 0.12,
      makeupGain: 1.04,
    },
    mid: {
      threshold: roundTo(clamp(-16 - Math.max(0, bandRatios.vocal - 0.32) * 10, -22, -13), 1),
      knee: 8,
      ratio: roundTo(clamp(2.4 + (bandRatios.lowMid > 0.28 ? 0.6 : 0) + (isDenseMaster ? 0.4 : 0), 2.0, 3.8), 1),
      attack: 0.01,
      release: 0.145,
      makeupGain: roundTo(dbToLinear(clamp(1.2 + (0.28 - bandRatios.vocal) * 4, 0.6, 2.2)), 3),
    },
    high: {
      threshold: roundTo(clamp(-19 - Math.max(0, bandRatios.high - 0.18) * 14, -26, -15), 1),
      knee: 6,
      ratio: roundTo(clamp(2.8 + (bandRatios.high > 0.24 ? 1.1 : 0), 2.4, 4.4), 1),
      attack: 0.004,
      release: 0.09,
      makeupGain: 1.05,
    },
  };

  // 8. Estimated live playback loudness normalization gain
  //    (Offline MP3 export re-measures post-render RMS via computeNormalizationGain for exact accuracy.)
  const trimmedRmsDb = rmsDb + inputTrimDb;
  const estCompressionDeltaDb = isDenseMaster ? 1.2 : 2.5;
  const estPostEqRmsDb = trimmedRmsDb + estCompressionDeltaDb;
  const normalizationGainDb = roundTo(clamp(targetMasterRmsDb - estPostEqRmsDb, -6, 9), 1);
  const normalizationGain = roundTo(dbToLinear(normalizationGainDb), 4);

  const limiterCeilingDb = DEFAULT_MASTER_CEILING_DB;

  const bassReason =
    bandRatios.low >= 0.4
      ? 'heavy low-end detected'
      : crestFactorDb < 9.5
        ? 'dense master detected'
        : 'headroom-safe calibration';

  const summaryNote = `Peak ${peakDb.toFixed(1)} dB trimmed ${inputTrimDb >= 0 ? '+' : ''}${inputTrimDb.toFixed(1)} dB · Bass capped +${maxSafeBassDb} dB (${bassReason}) · Vocal +${vocalClarityDb.toFixed(1)} dB @ 2.8 kHz · Target ${targetMasterRmsDb.toFixed(1)} dB RMS`;

  return {
    peakLinear: roundTo(peakLinear, 4),
    peakDb,
    rmsDb,
    crestFactorDb,
    bandRatios,
    inputTrimDb,
    inputTrimGain,
    maxSafeBassDb,
    optimalBassDb,
    optimalBassFreqHz,
    optimalBeatBoostDb,
    mudCutDb,
    vocalClarityDb,
    optimalTrebleDb,
    targetMasterRmsDb,
    normalizationGainDb,
    normalizationGain,
    limiterCeilingDb,
    multiband,
    summaryNote,
  };
}

/**
 * Second-pass loudness normalization helper used after offline rendering:
 * measures true rendered RMS and sample peak across all channels and computes
 * the exact linear gain needed to reach a consistent master level without clipping.
 */
export function computeNormalizationGain(
  buffer: AudioBuffer,
  targetRmsDb: number = DEFAULT_TARGET_MASTER_RMS_DB,
  ceilingDb: number = DEFAULT_MASTER_CEILING_DB
): NormalizationResult {
  const channels = buffer.numberOfChannels;
  const length = buffer.length;
  const frameLen = Math.max(256, Math.floor(buffer.sampleRate * 0.05));
  const silenceGateSq = Math.pow(dbToLinear(-45), 2);

  let peakLinear = 0;
  let activeSum = 0;
  let activeCount = 0;

  for (let start = 0; start < length; start += frameLen) {
    const end = Math.min(length, start + frameLen);
    let sqSum = 0;
    let count = 0;
    for (let c = 0; c < channels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = start; i < end; i++) {
        const x = data[i];
        const abs = x < 0 ? -x : x;
        if (abs > peakLinear) peakLinear = abs;
        sqSum += x * x;
        count++;
      }
    }
    const frameMeanSq = count > 0 ? sqSum / count : 0;
    if (frameMeanSq > silenceGateSq) {
      activeSum += frameMeanSq;
      activeCount++;
    }
  }

  const measuredRms = activeCount > 0 ? Math.sqrt(activeSum / activeCount) : peakLinear * 0.35;
  const measuredRmsDb = roundTo(clamp(linearToDb(measuredRms), -60, 6), 1);
  const measuredPeakDb = roundTo(clamp(linearToDb(peakLinear), -60, 12), 1);

  const desiredGainDb = clamp(targetRmsDb - measuredRmsDb, -12, 12);
  // Allow modest gentle peak engagement (up to +2.5 dB over ceiling) for the soft-knee brickwall limiter
  // to absorb stray transients while keeping loudness rock-steady across tracks.
  const maxAllowedDb = ceilingDb + 2.5 - measuredPeakDb;
  const appliedGainDb = roundTo(clamp(Math.min(desiredGainDb, maxAllowedDb), -12, 12), 2);

  return {
    gain: dbToLinear(appliedGainDb),
    gainDb: appliedGainDb,
    measuredRmsDb,
    measuredPeakDb,
  };
}

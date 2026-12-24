export type RemixStyleId = 'vibration' | 'dholki' | 'festival' | 'bhakti';

export type SectionRole = 'intro' | 'groove' | 'buildup' | 'drop' | 'breakdown';

export interface RemixPreset {
  id: RemixStyleId;
  name: string;
  tagline: string;
  defaultBassDb: number;
  defaultTrebleDb: number;
  defaultBeatMix: number;
  targetBpmRange: [number, number];
}

export const REMIX_PRESETS: RemixPreset[] = [
  {
    id: 'vibration',
    name: 'Hard Vibration DJ',
    tagline: 'Dense 16-step club beat · 50Hz Sub Synth · +20dB Bass',
    defaultBassDb: 20,
    defaultTrebleDb: 5,
    defaultBeatMix: 0.94,
    targetBpmRange: [118, 142],
  },
  {
    id: 'dholki',
    name: 'Dholki Club Mix',
    tagline: 'Full desi dhol + dholki · Jhankaar 16ths · 50Hz Sub',
    defaultBassDb: 20,
    defaultTrebleDb: 6,
    defaultBeatMix: 0.92,
    targetBpmRange: [116, 138],
  },
  {
    id: 'festival',
    name: 'Festival Bass Drop',
    tagline: 'Big-room kick · 4:1 Sidechain · 50Hz Sub-Bass Drops',
    defaultBassDb: 20,
    defaultTrebleDb: 6,
    defaultBeatMix: 0.96,
    targetBpmRange: [122, 145],
  },
  {
    id: 'bhakti',
    name: 'Bhakti DJ Groove',
    tagline: 'Vocal-clear bhajan mix · Dholki + clap · 50Hz Hum',
    defaultBassDb: 20,
    defaultTrebleDb: 6,
    defaultBeatMix: 0.9,
    targetBpmRange: [114, 136],
  },
];

export interface BeatAnalysis {
  bpm: number;
  firstBeatSec: number;
  confidence: number;
}

export interface SongScanReport extends BeatAnalysis {
  recommendedStyle: RemixStyleId;
  recommendedBassDb: number;
  recommendedBassFreqHz: number;
  recommendedTrebleDb: number;
  recommendedBeatMix: number;
  lowRatio: number;
  trebleRatio: number;
  rootBassHz: number;
  detectedKeyLabel: string;
  beatTimes: number[];
  barRoles: SectionRole[];
  barIntensities: number[];
  barBassBoosts: number[];
  barTrebleBoosts: number[];
  barSemitones: number[];
  barDurationSec: number;
  dropBarsCount: number;
  humZonesCount: number;
  beatBarsCount: number;
}

const NOTE_NAMES = ['A', 'A#', 'B', 'C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#'];

function semitoneToSubHz(semitone: number): number {
  let hz = 55 * Math.pow(2, semitone / 12);
  while (hz > 76) hz /= 2;
  while (hz < 43) hz *= 2;
  return Number(hz.toFixed(2));
}

function detectWindowSemitone(
  ch0: Float32Array,
  ch1: Float32Array,
  sampleRate: number,
  startSec: number,
  maxDurationSec: number,
  biasSemitone?: number
): number {
  const stride = 24;
  const dsRate = sampleRate / stride;
  const startIdx = Math.max(0, Math.floor(startSec * sampleRate));
  const availSamples = Math.floor((ch0.length - startIdx) / stride);
  const maxSamples = Math.min(Math.floor((maxDurationSec * sampleRate) / stride), availSamples, 2200);
  if (maxSamples < 128) {
    return biasSemitone ?? 0;
  }

  const windowSamples = new Float32Array(maxSamples);
  for (let i = 0; i < maxSamples; i++) {
    const idx = startIdx + i * stride;
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (maxSamples - 1)));
    windowSamples[i] = 0.5 * (ch0[idx] + ch1[idx]) * hann;
  }

  const chromaPower = new Float32Array(12);

  for (let s = 0; s < 12; s++) {
    let totalPower = 0;
    for (const baseFreq of [
      110 * Math.pow(2, s / 12),
      220 * Math.pow(2, s / 12),
      440 * Math.pow(2, s / 12),
    ]) {
      const omega = (2 * Math.PI * baseFreq) / dsRate;
      const coeff = 2 * Math.cos(omega);
      let q1 = 0;
      let q2 = 0;
      for (let i = 0; i < maxSamples; i++) {
        const q0 = coeff * q1 - q2 + windowSamples[i];
        q2 = q1;
        q1 = q0;
      }
      totalPower += q1 * q1 + q2 * q2 - coeff * q1 * q2;
    }
    chromaPower[s] = totalPower;
  }

  let bestSemitone = biasSemitone ?? 0;
  let bestScore = -1;

  for (let s = 0; s < 12; s++) {
    // Tonic + Perfect Fifth (+7) + Major/Minor Third harmonic support for true key locking
    const fifth = chromaPower[(s + 7) % 12];
    const majThird = chromaPower[(s + 4) % 12];
    const minThird = chromaPower[(s + 3) % 12];
    let score = chromaPower[s] + fifth * 0.45 + Math.max(majThird, minThird) * 0.25;

    if (biasSemitone !== undefined && s === biasSemitone) {
      score *= 1.15; // Gentle harmonic stability across bar boundaries
    }

    if (score > bestScore) {
      bestScore = score;
      bestSemitone = s;
    }
  }

  return bestSemitone;
}

/**
 * Detects the song's musical root pitch via fast Goertzel power across 12 semitones
 * so all DJ sub-basslines and humming stay 100% in tune with the song/bhajan.
 */
function detectSongBassRoot(
  ch0: Float32Array,
  ch1: Float32Array,
  sampleRate: number,
  activeStartSec: number
): { rootBassHz: number; rootSemitone: number; keyLabel: string } {
  const bestSemitone = detectWindowSemitone(ch0, ch1, sampleRate, activeStartSec, 2.5);
  const rootHz = semitoneToSubHz(bestSemitone);

  return {
    rootBassHz: rootHz,
    rootSemitone: bestSemitone,
    keyLabel: `${NOTE_NAMES[bestSemitone]} (${Math.round(rootHz)} Hz)`,
  };
}

/**
 * Full-song bi-directional chorus-anchored beat scanner (< 25ms):
 * 1. Finds the most rhythmically active window in the song (ignoring slow free-tempo vocal intros).
 * 2. Detects 0.2-BPM precision tempo and strongest chorus anchor beat.
 * 3. Tracks every beat peak forward & backward from that anchor so the DJ beat
 *    locks 100% to the song's true groove from 0:00 to the end.
 */
export function scanSongForAutoDj(buffer: AudioBuffer): SongScanReport {
  const sampleRate = buffer.sampleRate;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : ch0;

  const frameSize = Math.max(1, Math.floor(sampleRate * 0.01)); // 10ms frames (100 fps)
  const frameRate = sampleRate / frameSize;
  const totalFrames = Math.floor(ch0.length / frameSize);

  if (totalFrames < 150) {
    const fallbackBeats: number[] = [];
    for (let t = 0; t < buffer.duration - 0.1; t += 60 / 128) {
      fallbackBeats.push(t);
    }
    return {
      bpm: 128,
      firstBeatSec: 0,
      confidence: 0.6,
      recommendedStyle: 'vibration',
      recommendedBassDb: 20,
      recommendedBassFreqHz: 80,
      recommendedTrebleDb: 5,
      recommendedBeatMix: 0.94,
      lowRatio: 0.3,
      trebleRatio: 0.22,
      rootBassHz: 55,
      detectedKeyLabel: 'A (55 Hz)',
      beatTimes: fallbackBeats,
      barRoles: ['drop'],
      barIntensities: [1.08],
      barBassBoosts: [1.18],
      barTrebleBoosts: [1.04],
      barSemitones: [0],
      barDurationSec: (60 / 128) * 4,
      dropBarsCount: 1,
      humZonesCount: 1,
      beatBarsCount: 1,
    };
  }

  const energy = new Float32Array(totalFrames);
  const subEnergy = new Float32Array(totalFrames);
  const trebleEnergy = new Float32Array(totalFrames);
  const step = Math.max(1, Math.floor(frameSize / 16));
  const dsSampleRate = sampleRate / step;
  const subAlpha = Math.min(0.85, (2 * Math.PI * 145) / (2 * Math.PI * 145 + dsSampleRate));
  const trebleFc = Math.min(dsSampleRate * 0.42, 3400);
  const trebleAlpha = Math.min(
    0.92,
    (2 * Math.PI * trebleFc) / (2 * Math.PI * trebleFc + dsSampleRate)
  );
  let lpSub = 0;
  let lpTreble = 0;

  for (let f = 0; f < totalFrames; f++) {
    let sum = 0;
    let subSum = 0;
    let trebleSum = 0;
    const start = f * frameSize;
    let count = 0;
    for (let i = 0; i < frameSize; i += step) {
      const s = 0.5 * (ch0[start + i] + ch1[start + i]);
      lpSub += subAlpha * (s - lpSub);
      lpTreble += trebleAlpha * (s - lpTreble);
      const hi = s - lpTreble;
      sum += s * s;
      subSum += lpSub * lpSub;
      trebleSum += hi * hi;
      count++;
    }
    energy[f] = Math.sqrt(sum / Math.max(1, count));
    subEnergy[f] = Math.sqrt(subSum / Math.max(1, count));
    trebleEnergy[f] = Math.sqrt(trebleSum / Math.max(1, count));
  }

  const onset = new Float32Array(totalFrames);
  for (let f = 1; f < totalFrames; f++) {
    const fullDiff = Math.max(0, energy[f] - energy[f - 1]);
    const subDiff = Math.max(0, subEnergy[f] - subEnergy[f - 1]);
    const trebleDiff = Math.max(0, trebleEnergy[f] - trebleEnergy[f - 1]);
    onset[f] = fullDiff + subDiff * 0.85 + trebleDiff * 0.35;
  }

  // Find the most rhythmically active 32s chorus window in the song
  const winFrames = Math.min(totalFrames, Math.floor(32 * frameRate));
  let tempoStartFrame = 0;
  let bestWinOnsetSum = -1;
  const strideWin = Math.max(1, Math.floor(4 * frameRate));

  for (let s = 0; s + winFrames <= totalFrames; s += strideWin) {
    let winSum = 0;
    for (let f = s; f < s + winFrames; f += 4) {
      winSum += onset[f] + energy[f] * 0.3;
    }
    if (winSum > bestWinOnsetSum) {
      bestWinOnsetSum = winSum;
      tempoStartFrame = s;
    }
  }
  const tempoEndFrame = Math.min(totalFrames, tempoStartFrame + winFrames);

  let sumWinEnergy = 0;
  let maxWinEnergy = 0;
  let bestActiveFrame = tempoStartFrame;
  for (let f = tempoStartFrame; f < tempoEndFrame; f++) {
    sumWinEnergy += energy[f];
    if (energy[f] > maxWinEnergy) {
      maxWinEnergy = energy[f];
      bestActiveFrame = f;
    }
  }
  const avgEnergy = sumWinEnergy / Math.max(1, tempoEndFrame - tempoStartFrame);
  const dynamicRange = maxWinEnergy - avgEnergy;

  const scoreBpm = (bpmCandidate: number): number => {
    const lag = Math.round((60 / bpmCandidate) * frameRate);
    let sc = 0;
    let cnt = 0;
    for (let f = tempoStartFrame; f + lag < tempoEndFrame; f += 2) {
      sc += onset[f] * onset[f + lag];
      cnt++;
    }
    const lag2 = lag * 2;
    for (let f = tempoStartFrame; f + lag2 < tempoEndFrame; f += 2) {
      sc += 0.55 * onset[f] * onset[f + lag2];
    }
    return cnt > 0 ? sc / cnt : 0;
  };

  let bestRawBpm = 128;
  let bestScore = -1;
  let totalScore = 0;
  let checks = 0;

  for (let b = 60; b <= 180; b += 2) {
    const sc = scoreBpm(b);
    totalScore += sc;
    checks++;
    if (sc > bestScore) {
      bestScore = sc;
      bestRawBpm = b;
    }
  }
  for (let b = Math.max(60, bestRawBpm - 2); b <= Math.min(180, bestRawBpm + 2); b += 1) {
    const sc = scoreBpm(b);
    if (sc > bestScore) {
      bestScore = sc;
      bestRawBpm = b;
    }
  }
  const baseRaw = bestRawBpm;
  for (let b = Math.max(60, baseRaw - 0.8); b <= Math.min(180, baseRaw + 0.8); b += 0.2) {
    const sc = scoreBpm(b);
    if (sc > bestScore) {
      bestScore = sc;
      bestRawBpm = b;
    }
  }

  // Fold into professional Indian/Club DJ tempo range (118..142 BPM)
  let djBpm = bestRawBpm;
  while (djBpm < 118 && djBpm * 2 <= 150) {
    djBpm *= 2;
  }
  while (djBpm > 142 && djBpm / 2 >= 104) {
    djBpm /= 2;
  }

  const baseBeatPeriod = 60 / djBpm;

  // Find phase alignment inside the strongest rhythmic window
  const phaseSteps = 24;
  const winStartSec = tempoStartFrame / frameRate;
  const winEndSec = Math.min(buffer.duration - 0.1, tempoEndFrame / frameRate);
  let bestPhaseInWin = winStartSec;
  let bestPhaseScore = -1;

  for (let p = 0; p < phaseSteps; p++) {
    const offset = (p / phaseSteps) * baseBeatPeriod;
    let pScore = 0;
    for (let t = winStartSec + offset; t < winEndSec; t += baseBeatPeriod) {
      const fIdx = Math.min(totalFrames - 1, Math.floor(t * frameRate));
      const localPeak = Math.max(
        onset[Math.max(0, fIdx - 1)],
        onset[fIdx],
        onset[Math.min(totalFrames - 1, fIdx + 1)]
      );
      pScore += localPeak + subEnergy[fIdx] * 0.25;
    }
    if (pScore > bestPhaseScore) {
      bestPhaseScore = pScore;
      bestPhaseInWin = winStartSec + offset;
    }
  }

  // Bi-directional onset-snapped beat tracking from the chorus anchor
  const searchRadiusFrames = Math.max(2, Math.round(0.036 * frameRate)); // ±36ms
  const maxPeriod = baseBeatPeriod * 1.02;
  const minPeriod = baseBeatPeriod * 0.98;

  const snapPeak = (expectedTime: number): number => {
    const centerFrame = Math.min(totalFrames - 1, Math.max(0, Math.round(expectedTime * frameRate)));
    let bestFrame = centerFrame;
    let bestVal = -1;
    const fMin = Math.max(0, centerFrame - searchRadiusFrames);
    const fMax = Math.min(totalFrames - 1, centerFrame + searchRadiusFrames);
    for (let f = fMin; f <= fMax; f++) {
      const distPenalty = 1 - 0.4 * (Math.abs(f - centerFrame) / searchRadiusFrames);
      const val = onset[f] * distPenalty;
      if (val > bestVal) {
        bestVal = val;
        bestFrame = f;
      }
    }
    const peakTime = bestFrame / frameRate;
    return bestVal > avgEnergy * 0.04 ? expectedTime * 0.36 + peakTime * 0.64 : expectedTime;
  };

  // Track backward from chorus anchor to 0.00s
  const backBeats: number[] = [];
  let backCursor = bestPhaseInWin - baseBeatPeriod;
  let backPeriod = baseBeatPeriod;
  while (backCursor >= 0.02) {
    const tracked = snapPeak(backCursor);
    backBeats.push(tracked);
    const err = backCursor - tracked;
    backPeriod = Math.max(minPeriod, Math.min(maxPeriod, backPeriod + err * 0.1));
    backCursor = tracked - backPeriod;
  }
  backBeats.reverse();

  // Track forward from chorus anchor to end of song
  const fwdBeats: number[] = [];
  let fwdCursor = bestPhaseInWin;
  let fwdPeriod = baseBeatPeriod;
  while (fwdCursor < buffer.duration - 0.12) {
    const tracked = snapPeak(fwdCursor);
    fwdBeats.push(tracked);
    const err = tracked - fwdCursor;
    fwdPeriod = Math.max(minPeriod, Math.min(maxPeriod, fwdPeriod + err * 0.1));
    fwdCursor = tracked + fwdPeriod;
  }

  const beatTimes = [...backBeats, ...fwdBeats];
  const firstBeatSec = beatTimes.length > 0 ? beatTimes[0] : 0;

  const activeStartSec = Math.max(0, bestActiveFrame / frameRate - 1);
  const { rootBassHz, rootSemitone, keyLabel } = detectSongBassRoot(
    ch0,
    ch1,
    sampleRate,
    activeStartSec
  );

  const barCount = Math.max(1, Math.ceil(beatTimes.length / 4));
  const barEnergies = new Float32Array(barCount);
  const barSubEnergies = new Float32Array(barCount);
  const barTrebleEnergies = new Float32Array(barCount);
  const barSemitones: number[] = new Array(barCount).fill(rootSemitone);
  let meanBarEnergy = 0;
  let meanBarSubEnergy = 0;
  let meanBarTrebleEnergy = 0;

  for (let b = 0; b < barCount; b++) {
    const startBeatIdx = b * 4;
    const endBeatIdx = Math.min(beatTimes.length - 1, startBeatIdx + 4);
    const barStartSec = beatTimes[startBeatIdx] ?? b * baseBeatPeriod * 4;
    const barEndSec =
      endBeatIdx > startBeatIdx ? beatTimes[endBeatIdx] : barStartSec + baseBeatPeriod * 4;

    const fStart = Math.min(totalFrames - 1, Math.floor(barStartSec * frameRate));
    const fEnd = Math.min(totalFrames, Math.ceil(barEndSec * frameRate));

    let eSum = 0;
    let subSum = 0;
    let trebleSum = 0;
    let cnt = 0;
    for (let f = fStart; f < fEnd; f++) {
      eSum += energy[f];
      subSum += subEnergy[f];
      trebleSum += trebleEnergy[f];
      cnt++;
    }
    const barRms = cnt > 0 ? eSum / cnt : avgEnergy;
    const barSubRms = cnt > 0 ? subSum / cnt : avgEnergy * 0.32;
    const barTrebleRms = cnt > 0 ? trebleSum / cnt : avgEnergy * 0.22;
    barEnergies[b] = barRms;
    barSubEnergies[b] = barSubRms;
    barTrebleEnergies[b] = barTrebleRms;
    meanBarEnergy += barRms;
    meanBarSubEnergy += barSubRms;
    meanBarTrebleEnergy += barTrebleRms;

    // Extract the song's exact musical root note for this bar so bass & humming lock 100% in tune
    barSemitones[b] = detectWindowSemitone(
      ch0,
      ch1,
      sampleRate,
      barStartSec,
      Math.max(0.6, barEndSec - barStartSec),
      rootSemitone
    );
  }
  meanBarEnergy /= barCount;
  meanBarSubEnergy /= barCount;
  meanBarTrebleEnergy /= barCount;

  let lowSum = 0;
  let trebleSumTotal = 0;
  let fullSum = 0;
  for (let f = tempoStartFrame; f < tempoEndFrame; f++) {
    lowSum += subEnergy[f];
    trebleSumTotal += trebleEnergy[f];
    fullSum += energy[f];
  }
  const lowRatio = fullSum > 0 ? lowSum / fullSum : 0.32;
  const trebleRatio = fullSum > 0 ? trebleSumTotal / fullSum : 0.22;

  const avgScore = totalScore / Math.max(1, checks);
  const confidence = avgScore > 0 ? Math.min(1, bestScore / (avgScore * 3)) : 0.65;

  let recommendedStyle: RemixStyleId = 'vibration';
  if (bestRawBpm < 105 && dynamicRange > 0.14) {
    recommendedStyle = 'dholki';
  } else if (djBpm >= 132 && confidence > 0.52) {
    recommendedStyle = 'festival';
  } else if (bestRawBpm < 98 && lowRatio < 0.28) {
    recommendedStyle = 'bhakti';
  } else {
    recommendedStyle = 'vibration';
  }

  const preset = REMIX_PRESETS.find((p) => p.id === recommendedStyle) ?? REMIX_PRESETS[0];

  // Auto-calibrated Bass EQ centered on +20dB Low-Shelf Bass Boost target
  const bassAdjustment =
    lowRatio < 0.18 ? 2 : lowRatio > 0.54 ? -2 : 0;
  const recommendedBassDb = Math.max(18, Math.min(22, preset.defaultBassDb + bassAdjustment));
  const recommendedBassFreqHz = lowRatio < 0.22 ? 100 : lowRatio < 0.36 ? 80 : 60;

  // Auto-calibrated Treble EQ matched to the song's native high-frequency brightness
  const trebleAdjustment =
    trebleRatio < 0.13
      ? 3
      : trebleRatio < 0.19
        ? 1
        : trebleRatio > 0.34
          ? -3
          : trebleRatio > 0.26
            ? -1
            : 0;
  const recommendedTrebleDb = Math.max(1, Math.min(9, preset.defaultTrebleDb + trebleAdjustment));
  const recommendedBeatMix = preset.defaultBeatMix;

  const barRoles: SectionRole[] = [];
  const barIntensities: number[] = [];
  const barBassBoosts: number[] = [];
  const barTrebleBoosts: number[] = [];
  let dropBarsCount = 0;
  let humZonesCount = 0;
  let beatBarsCount = 0;

  for (let b = 0; b < barCount; b++) {
    const rel = meanBarEnergy > 0 ? barEnergies[b] / meanBarEnergy : 1;
    const subRel = meanBarSubEnergy > 0 ? barSubEnergies[b] / meanBarSubEnergy : 1;
    const trebleRel = meanBarTrebleEnergy > 0 ? barTrebleEnergies[b] / meanBarTrebleEnergy : 1;
    const prevRel = b > 0 && meanBarEnergy > 0 ? barEnergies[b - 1] / meanBarEnergy : rel;
    const nextRel = b + 1 < barCount && meanBarEnergy > 0 ? barEnergies[b + 1] / meanBarEnergy : rel;

    let role: SectionRole = 'groove';
    if (b === 0 && rel < 0.45) {
      role = 'intro';
    } else if (rel < 0.72 && b > 0 && b % 4 !== 3) {
      role = 'breakdown';
    } else if (b > 0 && b % 4 === 3) {
      role = 'buildup';
    } else if (nextRel - rel > 0.25 && b < barCount - 1) {
      role = 'buildup';
    } else if (b % 4 === 0 || rel >= 1.04 || rel - prevRel > 0.15) {
      role = 'drop';
    } else {
      role = 'groove';
    }

    const lowBassDeficit = Math.max(-0.18, 0.96 - subRel);
    const bassLift = Math.max(0.92, Math.min(1.36, 1.04 + lowBassDeficit * 0.56));

    // Balance high-frequency percussion crispness inversely with bar treble density
    const trebleDeficit = 1.0 - trebleRel;
    const songAirOffset = trebleRatio < 0.16 ? 0.12 : trebleRatio > 0.3 ? -0.14 : 0;
    const trebleLift = Math.max(
      0.74,
      Math.min(1.3, 1.0 + trebleDeficit * 0.28 + songAirOffset)
    );

    barRoles.push(role);
    barIntensities.push(Math.max(0.88, Math.min(1.22, 0.9 + rel * 0.24)));
    barBassBoosts.push(Number(bassLift.toFixed(3)));
    barTrebleBoosts.push(Number(trebleLift.toFixed(3)));

    if (role === 'drop') {
      dropBarsCount++;
      beatBarsCount++;
      humZonesCount++;
    } else if (role === 'groove' || role === 'buildup') {
      beatBarsCount++;
    } else if (role === 'intro' || role === 'breakdown') {
      beatBarsCount++;
      humZonesCount++;
    }
  }

  return {
    bpm: Math.round(djBpm),
    firstBeatSec: Number(firstBeatSec.toFixed(3)),
    confidence,
    recommendedStyle,
    recommendedBassDb,
    recommendedBassFreqHz,
    recommendedTrebleDb,
    recommendedBeatMix,
    lowRatio: Number(lowRatio.toFixed(3)),
    trebleRatio: Number(trebleRatio.toFixed(3)),
    rootBassHz,
    detectedKeyLabel: keyLabel,
    beatTimes,
    barRoles,
    barIntensities,
    barBassBoosts,
    barTrebleBoosts,
    barSemitones,
    barDurationSec: baseBeatPeriod * 4,
    dropBarsCount,
    humZonesCount,
    beatBarsCount,
  };
}

function buildFallbackBeatTimes(durationSec: number, bpm: number, firstBeatSec: number): number[] {
  const beatSec = 60 / Math.max(70, Math.min(170, bpm));
  const times: number[] = [];
  for (let t = Math.max(0, firstBeatSec); t < durationSec - 0.12; t += beatSec) {
    times.push(t);
  }
  return times;
}

function buildFallbackBarRoles(totalBeats: number): {
  roles: SectionRole[];
  intensities: number[];
  bassBoosts: number[];
  trebleBoosts: number[];
  semitones: number[];
} {
  const totalBars = Math.max(1, Math.ceil(totalBeats / 4));
  const roles: SectionRole[] = [];
  const intensities: number[] = [];
  const bassBoosts: number[] = [];
  const trebleBoosts: number[] = [];
  const semitones: number[] = [];
  for (let b = 0; b < totalBars; b++) {
    semitones.push(0);
    trebleBoosts.push(1.0);
    if (b > 0 && b % 4 === 3) {
      roles.push('buildup');
      intensities.push(1.06);
      bassBoosts.push(1.1);
    } else if (b % 4 === 0 || b % 4 === 1) {
      roles.push('drop');
      intensities.push(1.15);
      bassBoosts.push(1.2);
    } else {
      roles.push('groove');
      intensities.push(1.0);
      bassBoosts.push(1.08);
    }
  }
  return { roles, intensities, bassBoosts, trebleBoosts, semitones };
}

// ---------- Pro Studio 16-Step DJ Drums, Percussion, Crash, Toms & Key-Locked Bass ----------

function synthProClubKick(
  sr: number,
  topHz: number,
  tailSec: number,
  rootSubHz = 46
): Float32Array {
  const len = Math.floor(sr * tailSec);
  const out = new Float32Array(len);
  let phase = 0;
  let lpNoise = 0;
  const endHz = Math.max(40, Math.min(54, rootSubHz * 0.86));
  const sweepSec = 0.064;
  const ratio = endHz / topHz;

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = t < sweepSec ? topHz * Math.pow(ratio, t / sweepSec) : endHz;
    phase += (2 * Math.PI * freq) / sr;
    const attack = t < 0.001 ? t / 0.001 : 1;
    const bodyEnv = Math.exp(-t / (tailSec * 0.31));
    const subBody =
      Math.sin(phase) * 0.96 +
      Math.sin(phase * 2) * 0.2 * Math.exp(-t / 0.072);

    // Acoustic beater transient + crisp 1.8kHz transient focus (cuts through busy mixes)
    const white = Math.random() * 2 - 1;
    lpNoise += 0.16 * (white - lpNoise);
    const skinTap = t < 0.01 ? lpNoise * Math.exp(-t / 0.0028) * 0.38 : 0;
    const chestPunch =
      t < 0.045 ? Math.sin(2 * Math.PI * 102 * t) * Math.exp(-t / 0.015) * 0.36 : 0;
    out[i] = Math.tanh((subBody * bodyEnv * attack + skinTap + chestPunch) * 1.45) * 0.97;
  }
  return out;
}

function synthGhostKick(sr: number, rootSubHz = 46): Float32Array {
  return synthProClubKick(sr, 106, 0.2, rootSubHz);
}

function synthCrispHat(sr: number, openHat = false): Float32Array {
  const dur = openHat ? 0.22 : 0.068;
  const len = Math.floor(sr * dur);
  const out = new Float32Array(len);
  let prevIn = 0;
  let prevOut = 0;
  const rc = 1 / (2 * Math.PI * (openHat ? 7200 : 8400));
  const dt = 1 / sr;
  const alpha = rc / (rc + dt);
  const decay = openHat ? 0.078 : 0.018;

  // TR-909-inspired high-frequency metallic shimmer partials + silky air noise
  const metalFreqs = [3420, 4610, 5940, 7420, 9180];

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const white = Math.random() * 2 - 1;
    let metal = 0;
    for (let m = 0; m < metalFreqs.length; m++) {
      metal += Math.sin(2 * Math.PI * metalFreqs[m] * t);
    }
    metal = (metal / metalFreqs.length) * 0.35;

    const raw = white * 0.8 + metal;
    const hp = alpha * (prevOut + raw - prevIn);
    prevIn = raw;
    prevOut = hp;
    const att = t < 0.0018 ? t / 0.0018 : 1;
    out[i] = hp * att * Math.exp(-t / decay) * (openHat ? 0.62 : 0.82);
  }
  return out;
}

function synthShaker16(sr: number): Float32Array {
  const len = Math.floor(sr * 0.042);
  const out = new Float32Array(len);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const white = Math.random() * 2 - 1;
    const hp = 0.89 * (prevOut + white - prevIn);
    prevIn = white;
    prevOut = hp;
    const att = t < 0.004 ? t / 0.004 : 1;
    out[i] = hp * att * Math.exp(-t / 0.012) * 0.68;
  }
  return out;
}

function synthStudioClap(sr: number): Float32Array {
  const len = Math.floor(sr * 0.155);
  const out = new Float32Array(len);
  let lp = 0;
  let hpPrev = 0;
  let hpOut = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const white = Math.random() * 2 - 1;
    lp += 0.38 * (white - lp);
    hpOut = 0.86 * (hpOut + lp - hpPrev);
    hpPrev = lp;
    const multiClap =
      (t < 0.008 ? 1.0 : t < 0.018 ? 0.84 : t < 0.028 ? 0.92 : 0) * 0.74 +
      Math.exp(-t / 0.038) * 0.86;
    const body = t < 0.032 ? Math.sin(2 * Math.PI * 192 * t) * Math.exp(-t / 0.014) * 0.24 : 0;
    out[i] = (hpOut * multiClap + body) * 0.92;
  }
  return out;
}

function synthDholBayan(sr: number): Float32Array {
  const len = Math.floor(sr * 0.15);
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = 96 * Math.pow(52 / 96, Math.min(1, t / 0.065));
    phase += (2 * Math.PI * freq) / sr;
    const wave = Math.sin(phase) * 0.86 + Math.sin(phase * 2) * 0.14;
    out[i] = Math.tanh(wave * 1.15) * Math.exp(-t / 0.048) * 0.82;
  }
  return out;
}

function synthAcousticDholkiTap(sr: number, tightSkin: boolean): Float32Array {
  const len = Math.floor(sr * 0.068);
  const out = new Float32Array(len);
  let phase = 0;
  let lp = 0;
  let hpPrev = 0;
  let hpOut = 0;
  const startHz = tightSkin ? 172 : 132;
  const endHz = tightSkin ? 105 : 74;

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = t < 0.032 ? startHz * Math.pow(endHz / startHz, t / 0.032) : endHz;
    phase += (2 * Math.PI * freq) / sr;
    const skinTone = Math.sin(phase) * Math.exp(-t / 0.018) * 0.55;

    const white = Math.random() * 2 - 1;
    lp += 0.25 * (white - lp);
    hpOut = 0.78 * (hpOut + lp - hpPrev);
    hpPrev = lp;
    const palmSlap = t < 0.016 ? hpOut * Math.exp(-t / 0.005) * 0.65 : 0;

    out[i] = (skinTone + palmSlap) * 0.82;
  }
  return out;
}

function synthTomHit(sr: number, startHz: number): Float32Array {
  const len = Math.floor(sr * 0.16);
  const out = new Float32Array(len);
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = startHz * Math.pow(0.58, Math.min(1, t / 0.1));
    phase += (2 * Math.PI * freq) / sr;
    const snap = t < 0.008 ? (Math.random() * 2 - 1) * Math.exp(-t / 0.003) * 0.2 : 0;
    out[i] = (Math.sin(phase) * Math.exp(-t / 0.048) + snap) * 0.86;
  }
  return out;
}

function synthCrashCymbal(sr: number): Float32Array {
  const len = Math.floor(sr * 0.9);
  const out = new Float32Array(len);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const white = Math.random() * 2 - 1;
    const hp = 0.89 * (prevOut + white - prevIn);
    prevIn = white;
    prevOut = hp;
    const att = t < 0.006 ? t / 0.006 : 1;
    out[i] = hp * att * Math.exp(-t / 0.26) * 0.72;
  }
  return out;
}

/**
 * Pure Analog JBL/808 Studio Sub-Bass Pulse (zero sawtooth buzz, zero chirps):
 * Deep fundamental sine + soft 2nd-harmonic tube warmth tuned directly to the song's bar key.
 */
function synthPureAnalogSubBass(sr: number, freqHz: number, durSec: number): Float32Array {
  const len = Math.max(1, Math.floor(sr * durSec));
  const out = new Float32Array(len);
  let phase = 0;

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    phase = (phase + freqHz / sr) % 1;
    const pureSub = Math.sin(2 * Math.PI * phase);
    const warmHarm2 = Math.sin(4 * Math.PI * phase) * 0.18 * Math.exp(-t / (durSec * 0.45));
    const att = t < 0.016 ? t / 0.016 : 1;
    const dec = Math.exp(-t / (durSec * 0.52));
    out[i] = Math.tanh((pureSub + warmHarm2) * 1.18) * att * dec * 0.95;
  }
  return out;
}

function synthSubDrop(sr: number, rootHz: number): Float32Array {
  const len = Math.floor(sr * 0.92);
  const out = new Float32Array(len);
  let phase = 0;
  const targetSub = Math.max(36, Math.min(54, rootHz * 0.8));
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const freq = 112 * Math.pow(targetSub / 112, Math.min(1, t / 0.8));
    phase += (2 * Math.PI * freq) / sr;
    const att = t < 0.01 ? t / 0.01 : 1;
    const env = Math.exp(-t / 0.34) * att;
    const wave = Math.sin(phase) * 0.9 + Math.sin(phase * 2) * 0.14;
    out[i] = Math.tanh(wave * 1.12) * env * 0.95;
  }
  return out;
}

/**
 * High-Quality Song-Matched Deep Vibration Humming:
 * Smooth pure sub-bass foundation + warm 2nd/3rd-harmonic vocal-range humming body
 * with gentle 7.5 Hz club pulse and sidechain kick pocket.
 */
function synthKeyLockedVibrationHum(sr: number, rootHz: number, durSec: number): Float32Array {
  const len = Math.floor(sr * durSec);
  const out = new Float32Array(len);
  const humFreq = Math.max(44, Math.min(76, rootHz));
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const lfo = 0.68 + 0.32 * Math.sin(2 * Math.PI * 7.5 * t);
    const wave =
      Math.sin(2 * Math.PI * humFreq * t) * 0.78 +
      Math.sin(2 * Math.PI * (humFreq * 2) * t) * 0.28 +
      Math.sin(2 * Math.PI * (humFreq * 3) * t) * 0.09;
    // Sidechained swell-in (0.095s) so the club kick transient punches cleanly before humming blooms
    const att = t < 0.095 ? (t / 0.095) * (t / 0.095) : 1;
    const dec = Math.exp(-t / (durSec * 0.6));
    out[i] = Math.tanh(wave * 1.12) * lfo * att * dec * 0.66;
  }
  return out;
}

function synthKeyLockedSubHum(sr: number, rootHz: number, durSec: number): Float32Array {
  const len = Math.floor(sr * durSec);
  const out = new Float32Array(len);
  const humFreq = Math.max(44, Math.min(74, rootHz));
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const breath = 0.85 + 0.15 * Math.sin(2 * Math.PI * 4.2 * t);
    const wave =
      Math.sin(2 * Math.PI * humFreq * t) * 0.8 +
      Math.sin(2 * Math.PI * (humFreq * 2) * t) * 0.26 +
      Math.sin(2 * Math.PI * (humFreq * 3) * t) * 0.08;
    const att = t < 0.095 ? (t / 0.095) * (t / 0.095) : 1;
    const dec = Math.exp(-t / (durSec * 0.6));
    out[i] = Math.tanh(wave * 1.1) * breath * att * dec * 0.64;
  }
  return out;
}

/**
 * Pure Studio Warm Humming Pad for intro & low vocal sections (zero sawtooth buzz).
 */
function synthKeyLockedWarmSwell(sr: number, rootHz: number, durSec: number): Float32Array {
  const len = Math.floor(sr * durSec);
  const out = new Float32Array(len);
  const subHz = Math.max(44, Math.min(76, rootHz));
  const octHz = subHz * 2;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const ratio = t / durSec;
    const wave =
      Math.sin(2 * Math.PI * subHz * t) * 0.68 +
      Math.sin(2 * Math.PI * octHz * t) * 0.3 +
      Math.sin(2 * Math.PI * (octHz * 1.5) * t) * 0.11;
    const humBreath = 0.84 + 0.16 * Math.sin(2 * Math.PI * 4.5 * t);
    const env = ratio < 0.22 ? ratio / 0.22 : Math.exp(-(t - durSec * 0.22) / (durSec * 0.45));
    out[i] = Math.tanh(wave * 1.08) * humBreath * env * 0.56;
  }
  return out;
}

function synthRiser(sr: number, durSec: number, peak: number): Float32Array {
  const len = Math.floor(sr * durSec);
  const out = new Float32Array(len);
  let lp = 0;
  let hpPrev = 0;
  let hpOut = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const progress = t / durSec;
    const white = Math.random() * 2 - 1;
    const freq = 260 * Math.pow(4200 / 260, progress);
    const alpha = Math.min(0.82, (2 * Math.PI * freq) / sr);
    lp += alpha * (white - lp);
    hpOut = 0.9 * (hpOut + lp - hpPrev);
    hpPrev = lp;
    const env = Math.pow(progress, 2.0) * (progress > 0.96 ? (1 - progress) / 0.04 : 1);
    out[i] = hpOut * env * peak;
  }
  return out;
}

function synthSnareHit(sr: number): Float32Array {
  const len = Math.floor(sr * 0.11);
  const out = new Float32Array(len);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const white = Math.random() * 2 - 1;
    const hp = 0.83 * (prevOut + white - prevIn);
    prevIn = white;
    prevOut = hp;
    const tone = Math.sin(2 * Math.PI * 175 * t) * Math.exp(-t / 0.022) * 0.3;
    out[i] = (hp * 0.82 + tone) * Math.exp(-t / 0.032);
  }
  return out;
}

function mixSliceStereo(
  outL: Float32Array,
  outR: Float32Array,
  slice: Float32Array,
  startSec: number,
  sr: number,
  gain: number,
  pan = 0
): void {
  const startIdx = Math.floor(startSec * sr);
  if (startIdx >= outL.length || startIdx < 0) return;
  const maxCopy = Math.min(slice.length, outL.length - startIdx);
  const gL = gain * (1 - Math.max(0, pan));
  const gR = gain * (1 + Math.min(0, pan));
  for (let i = 0; i < maxCopy; i++) {
    const s = slice[i];
    outL[startIdx + i] += s * gL;
    outR[startIdx + i] += s * gR;
  }
}

/**
 * Dedicated 50Hz Sub-Harmonic Synth Layer:
 * Pure 50Hz sub-bass anchor blended with a key-locked sub-harmonic + gentle 2nd harmonic
 * for chest-shaking club weight that translates cleanly to both subwoofers and headphones.
 */
function synthSubHarmonicLayer(
  sr: number,
  subCenterHz: number,
  barRootHz: number,
  durSec: number
): Float32Array {
  const len = Math.max(1, Math.floor(sr * durSec));
  const out = new Float32Array(len);
  // Fold musical bar root into sub-harmonic window (38..62 Hz) to avoid phase clash with 50Hz core
  let foldedRoot = barRootHz;
  while (foldedRoot > 62) foldedRoot /= 2;
  while (foldedRoot < 38) foldedRoot *= 2;

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const subCore = Math.sin(2 * Math.PI * subCenterHz * t) * 0.72;
    const harmonicLock = Math.sin(2 * Math.PI * foldedRoot * t) * 0.28;
    const harm2 = Math.sin(2 * Math.PI * (subCenterHz * 2) * t) * 0.14;
    const att = t < 0.018 ? t / 0.018 : 1;
    const rel = t > durSec - 0.025 ? Math.max(0, (durSec - t) / 0.025) : 1;
    out[i] = Math.tanh((subCore + harmonicLock + harm2) * 1.08) * att * rel * 0.68;
  }
  return out;
}

/**
 * Sample-accurate 4:1 Sidechain Compressor keyed to the kick drum bus:
 * Ducks the 50Hz sub-harmonic synth & humming layers around each kick hit
 * so kicks punch cleanly through +20dB bass without mud or clipping.
 */
function applySidechainCompression(
  kickL: Float32Array,
  kickR: Float32Array,
  targetL: Float32Array,
  targetR: Float32Array,
  sr: number,
  ratio = 4
): void {
  const safeRatio = Math.max(1, Math.min(12, ratio));
  if (safeRatio <= 1.01) return;

  const threshold = 0.14; // ~ -17 dBFS sidechain trigger threshold
  const attackCoeff = Math.exp(-1 / (sr * 0.003)); // 3 ms fast attack
  const releaseCoeff = Math.exp(-1 / (sr * 0.14)); // 140 ms rhythmic club release
  const slope = 1 - 1 / safeRatio; // 0.75 at 4:1 ratio
  let env = 0;

  for (let i = 0; i < kickL.length; i++) {
    const keyLevel = Math.max(Math.abs(kickL[i]), Math.abs(kickR[i]));
    if (keyLevel > env) {
      env = attackCoeff * env + (1 - attackCoeff) * keyLevel;
    } else {
      env = releaseCoeff * env + (1 - releaseCoeff) * keyLevel;
    }

    let gain = 1;
    if (env > threshold) {
      gain = Math.pow(threshold / env, slope);
      if (gain < 0.22) gain = 0.22;
    }
    targetL[i] *= gain;
    targetR[i] *= gain;
  }
}

export interface RemixBuildOptions {
  beatTimes?: number[];
  barRoles?: SectionRole[];
  barIntensities?: number[];
  barBassBoosts?: number[];
  barTrebleBoosts?: number[];
  barSemitones?: number[];
  rootBassHz?: number;
  sidechainRatio?: number;
  subHarmonicHz?: number;
  subHarmonicLevel?: number;
}

/**
 * High-Quality Studio FL-Style DJ Beat, 50Hz Sub-Harmonic Synth Layer & 4:1 Sidechain Remix Generator:
 * Pure key-tuned club kicks, metallic studio closed/open hats scaled to bar treble density,
 * wide stereo claps, acoustic dhol/dholki, plus 4:1 kick-sidechained 50Hz sub-harmonic synth & humming!
 */
export async function buildRemixBackingBuffer(
  durationSec: number,
  bpm: number,
  firstBeatSec: number,
  style: RemixStyleId,
  options?: RemixBuildOptions | SectionRole[]
): Promise<AudioBuffer> {
  const sr = 44100;
  const totalSamples = Math.max(1, Math.ceil(durationSec * sr));

  let audioBuffer: AudioBuffer;
  if (typeof AudioBuffer === 'function') {
    audioBuffer = new AudioBuffer({ length: totalSamples, numberOfChannels: 2, sampleRate: sr });
  } else {
    const tmpCtx = new OfflineAudioContext(2, 1, sr);
    audioBuffer = tmpCtx.createBuffer(2, totalSamples, sr);
  }

  const outL = audioBuffer.getChannelData(0);
  const outR = audioBuffer.getChannelData(1);
  const kickBusL = new Float32Array(totalSamples);
  const kickBusR = new Float32Array(totalSamples);
  const subBusL = new Float32Array(totalSamples);
  const subBusR = new Float32Array(totalSamples);

  const opts: RemixBuildOptions = Array.isArray(options)
    ? { barRoles: options }
    : options ?? {};

  const sidechainRatio = opts.sidechainRatio ?? 4;
  const subHarmonicHz = opts.subHarmonicHz ?? 50;
  const subHarmonicLevel = opts.subHarmonicLevel ?? 0.92;

  const beatTimes =
    opts.beatTimes && opts.beatTimes.length > 0
      ? opts.beatTimes
      : buildFallbackBeatTimes(durationSec, bpm, firstBeatSec);

  const fallback = buildFallbackBarRoles(beatTimes.length);
  const barRoles = opts.barRoles && opts.barRoles.length > 0 ? opts.barRoles : fallback.roles;
  const barIntensities =
    opts.barIntensities && opts.barIntensities.length > 0
      ? opts.barIntensities
      : fallback.intensities;
  const barBassBoosts =
    opts.barBassBoosts && opts.barBassBoosts.length > 0
      ? opts.barBassBoosts
      : fallback.bassBoosts;
  const barTrebleBoosts =
    opts.barTrebleBoosts && opts.barTrebleBoosts.length > 0
      ? opts.barTrebleBoosts
      : fallback.trebleBoosts;

  const rootHz = opts.rootBassHz ?? 55;
  let fallbackSemitone = 0;
  let minDiff = Infinity;
  for (let s = 0; s < 12; s++) {
    const diff = Math.abs(semitoneToSubHz(s) - rootHz);
    if (diff < minDiff) {
      minDiff = diff;
      fallbackSemitone = s;
    }
  }
  const barSemitones =
    opts.barSemitones && opts.barSemitones.length > 0 ? opts.barSemitones : null;

  const avgBeatSec = 60 / Math.max(70, Math.min(170, bpm));

  // Pre-synthesize full studio DJ drum kit once, key-locked to the song's root bass frequency
  const kickNormal = synthProClubKick(sr, style === 'vibration' ? 118 : 112, 0.36, rootHz);
  const kickDrop = synthProClubKick(sr, style === 'festival' ? 128 : 122, 0.39, rootHz);
  const ghostKick = synthGhostKick(sr, rootHz);
  const hatSlice = synthCrispHat(sr, false);
  const openHatSlice = synthCrispHat(sr, true);
  const shaker16 = synthShaker16(sr);
  const clapSlice = synthStudioClap(sr);
  const dholBayan = synthDholBayan(sr);
  const dholkiHi = synthAcousticDholkiTap(sr, true);
  const dholkiLo = synthAcousticDholkiTap(sr, false);
  const tomHi = synthTomHit(sr, 168);
  const tomMid = synthTomHit(sr, 128);
  const tomLo = synthTomHit(sr, 88);
  const crashSlice = synthCrashCymbal(sr);
  const subDropSlice = synthSubDrop(sr, rootHz);
  const snareSlice = synthSnareHit(sr);
  const riserSlice = synthRiser(
    sr,
    Math.min(avgBeatSec * 3.8, 2.4),
    style === 'festival' ? 0.3 : 0.22
  );

  // Pre-synthesize 12-semitone Song-Matched Pure Sub-Bass, 50Hz Sub-Harmonic Synth & High Humming Bank
  const humDur = Math.min(avgBeatSec * 2.5, 1.55);
  const swellDur = Math.min(avgBeatSec * 3.8, 2.3);
  const subHarmonicDur = Math.min(avgBeatSec * 0.96, 0.72);
  const subBassBank: Float32Array[] = [];
  const subHarmonicBank: Float32Array[] = [];
  const subHumBank: Float32Array[] = [];
  const swellHumBank: Float32Array[] = [];

  for (let s = 0; s < 12; s++) {
    const hz = semitoneToSubHz(s);
    subBassBank.push(synthPureAnalogSubBass(sr, hz, avgBeatSec * 0.42));
    subHarmonicBank.push(synthSubHarmonicLayer(sr, subHarmonicHz, hz, subHarmonicDur));
    subHumBank.push(
      style === 'vibration' || style === 'festival'
        ? synthKeyLockedVibrationHum(sr, hz, humDur)
        : synthKeyLockedSubHum(sr, hz, humDur)
    );
    swellHumBank.push(synthKeyLockedWarmSwell(sr, hz, swellDur));
  }

  for (let beat = 0; beat < beatTimes.length; beat++) {
    const t = beatTimes[beat];
    if (t >= durationSec - 0.12) break;

    const localBeatSec =
      beat + 1 < beatTimes.length
        ? Math.max(0.32, Math.min(0.85, beatTimes[beat + 1] - t))
        : avgBeatSec;

    const barIndex = Math.floor(beat / 4);
    const beatInBar = beat % 4;
    const role: SectionRole = barRoles[barIndex] ?? 'groove';
    const prevRole: SectionRole = barIndex > 0 ? barRoles[barIndex - 1] ?? 'groove' : 'intro';
    const dynScale = barIntensities[barIndex] ?? 1.0;
    const bassLift = barBassBoosts[barIndex] ?? 1.08;
    const trebleLift = barTrebleBoosts[barIndex] ?? 1.0;
    const barSemitone = barSemitones ? barSemitones[barIndex] ?? fallbackSemitone : fallbackSemitone;

    const isDropBar = role === 'drop';
    const isBuildupBar = role === 'buildup';
    const isBreakdownBar = role === 'breakdown';
    const isIntroOnly = role === 'intro';
    const isDropImpact = isDropBar && beatInBar === 0 && (prevRole !== 'drop' || barIndex % 4 === 0);
    const isTurnaroundFill = isBuildupBar && beatInBar === 3;

    // 1. Song-Locked Lush Warm Humming Pad on Intro & Low-Energy Sections (routed to subBus for 4:1 sidechain)
    if ((isIntroOnly || isBreakdownBar) && beatInBar === 0) {
      const swell = swellHumBank[barSemitone];
      const swellGain = isBreakdownBar ? 0.94 : 0.85;
      mixSliceStereo(subBusL, subBusR, swell, t, sr, swellGain, -0.12);
      mixSliceStereo(subBusL, subBusR, swell, t + 0.012, sr, swellGain * 0.68, 0.12);
    }

    // 2. Sidechained Song-Matched Deep Vibration Humming across Low Sections, Drops & Groove
    const humSlice = subHumBank[barSemitone];
    if (isBreakdownBar && (beatInBar === 0 || beatInBar === 2)) {
      mixSliceStereo(subBusL, subBusR, humSlice, t, sr, 0.98 * bassLift, 0);
    } else if (!isIntroOnly && (isDropBar || beatInBar === 0)) {
      const humGain = (isDropBar ? 0.92 : 0.72) * dynScale * Math.min(1.18, bassLift);
      if (beatInBar === 0 || (isDropBar && beatInBar === 2)) {
        mixSliceStereo(subBusL, subBusR, humSlice, t, sr, humGain, 0);
      }
    }

    // 3. Stereo Riser Sweep on buildup into drops
    if (isBuildupBar && (barIndex % 8 === 7 || prevRole === 'breakdown') && beatInBar === 0) {
      mixSliceStereo(outL, outR, riserSlice, t, sr, 0.72 * trebleLift, 0.14);
      mixSliceStereo(outL, outR, riserSlice, t + 0.008, sr, 0.72 * trebleLift, -0.14);
    }

    // 4. Crash Cymbal + Deep Sub-Drop Boom Impact at Drop entries
    if (isDropImpact || (barIndex % 4 === 0 && beatInBar === 0 && !isIntroOnly && !isBreakdownBar)) {
      mixSliceStereo(outL, outR, crashSlice, t, sr, 0.22 * dynScale * trebleLift, 0.16);
      mixSliceStereo(outL, outR, crashSlice, t + 0.006, sr, 0.2 * dynScale * trebleLift, -0.16);
      if (isDropImpact) {
        mixSliceStereo(subBusL, subBusR, subDropSlice, t, sr, Math.min(1.18, bassLift), 0);
      }
    }

    // 5. Tight Studio 3-Tom + Snare Turnaround Fill before drops
    if (isTurnaroundFill) {
      mixSliceStereo(kickBusL, kickBusR, kickNormal, t, sr, 0.92 * dynScale * bassLift, 0);
      mixSliceStereo(outL, outR, tomHi, t + localBeatSec * 0.25, sr, 0.44 * dynScale, -0.2);
      mixSliceStereo(outL, outR, tomMid, t + localBeatSec * 0.5, sr, 0.48 * dynScale, 0.0);
      mixSliceStereo(outL, outR, tomLo, t + localBeatSec * 0.75, sr, 0.56 * dynScale, 0.2);
      for (let r = 0; r < 4; r++) {
        mixSliceStereo(
          outL,
          outR,
          snareSlice,
          t + localBeatSec * (0.5 + r * 0.125),
          sr,
          (0.26 + r * 0.08) * dynScale * trebleLift,
          r % 2 === 0 ? -0.1 : 0.1
        );
      }
      continue;
    }

    // 6. Deep Key-Tuned Club "DUG DUG DUG DUG" Kick scaled by barBassBoosts (also keys 4:1 sidechain)
    if (!isIntroOnly) {
      const baseKickVol = isBreakdownBar ? 0.76 : isDropBar ? 1.12 : 1.04;
      const kickVol = baseKickVol * dynScale * bassLift;
      mixSliceStereo(kickBusL, kickBusR, isDropBar ? kickDrop : kickNormal, t, sr, kickVol, 0);

      // Tight "dug-dug" bounce pickup on beat 2 & beat 4
      if (!isBreakdownBar && (beatInBar === 1 || beatInBar === 3)) {
        mixSliceStereo(
          kickBusL,
          kickBusR,
          ghostKick,
          t + localBeatSec * 0.75,
          sr,
          0.72 * dynScale * bassLift,
          0
        );
      }
    }

    // 7. Deep Dhol Bayan Chest Thump ("DUG") on beats 1 & 3
    if (!isIntroOnly && (beatInBar === 0 || beatInBar === 2)) {
      const bayanGain = (isBreakdownBar ? 0.34 : 0.48) * dynScale * bassLift;
      mixSliceStereo(outL, outR, dholBayan, t, sr, bayanGain, 0);
    }

    // 8. Metallic Studio Hats & Upbeat Open Hats scaled by barTrebleBoosts (keeps song treble balanced)
    const hatTime = t + localBeatSec * 0.5;
    if (hatTime < durationSec - 0.05) {
      const hatVol =
        (isIntroOnly ? 0.1 : isBreakdownBar ? 0.15 : isDropBar ? 0.27 : 0.21) *
        dynScale *
        trebleLift;
      mixSliceStereo(
        outL,
        outR,
        isDropBar ? openHatSlice : hatSlice,
        hatTime,
        sr,
        hatVol,
        beat % 2 === 0 ? 0.18 : -0.18
      );
    }

    // Crisp 16th-note closed-hat & shaker pocket
    if (!isIntroOnly && !isBreakdownBar) {
      const off16A = t + localBeatSec * 0.25;
      if (off16A < durationSec - 0.04) {
        mixSliceStereo(
          outL,
          outR,
          hatSlice,
          off16A,
          sr,
          0.11 * dynScale * trebleLift,
          beat % 2 === 0 ? -0.14 : 0.14
        );
      }

      const shakerTime = t + localBeatSec * 0.75;
      if (shakerTime < durationSec - 0.04) {
        mixSliceStereo(
          outL,
          outR,
          shaker16,
          shakerTime,
          sr,
          (isDropBar ? 0.16 : 0.12) * dynScale * trebleLift,
          beat % 2 === 0 ? -0.2 : 0.2
        );
      }
    }

    // 9. Wide Stereo Studio Clap + Snare on beats 2 & 4
    if (!isIntroOnly && !isBreakdownBar && (beatInBar === 1 || beatInBar === 3)) {
      const clapVol = (isDropBar ? 0.34 : 0.28) * dynScale * (0.7 + 0.3 * trebleLift);
      mixSliceStereo(outL, outR, clapSlice, t, sr, clapVol, -0.18);
      mixSliceStereo(outL, outR, clapSlice, t + 0.006, sr, clapVol * 0.78, 0.18);
      mixSliceStereo(outL, outR, snareSlice, t, sr, clapVol * 0.42, 0);
    }

    // 10. Subtle Acoustic Dholki Skin Percussion
    if (!isIntroOnly && (style === 'dholki' || style === 'bhakti' || isDropBar)) {
      const dBase = isBreakdownBar ? 0.14 : style === 'dholki' || style === 'bhakti' ? 0.26 : 0.18;
      const dVol = dBase * dynScale;
      mixSliceStereo(outL, outR, dholkiHi, t + localBeatSec * 0.5, sr, dVol * 0.72, 0.2);
      mixSliceStereo(outL, outR, dholkiLo, t + localBeatSec * 0.75, sr, dVol * 0.85, -0.2);
    }

    // 11. Dedicated 50Hz Sub-Harmonic Synth Layer + Key-Locked Sub-Bassline (4:1 sidechain-compressed against kickBus)
    if (!isIntroOnly) {
      const subHarmSlice = subHarmonicBank[barSemitone];
      const subHarmVol =
        (isBreakdownBar ? 0.46 : isDropBar ? 0.74 : 0.6) *
        subHarmonicLevel *
        dynScale *
        Math.min(1.18, bassLift);
      mixSliceStereo(subBusL, subBusR, subHarmSlice, t, sr, subHarmVol, 0);

      const subSlice = subBassBank[barSemitone];
      const baseBVol = isBreakdownBar ? 0.44 : isDropBar ? 0.64 : 0.54;
      const bVol = baseBVol * dynScale * bassLift;
      for (const subOffset of [0.35, 0.68]) {
        mixSliceStereo(subBusL, subBusR, subSlice, t + localBeatSec * subOffset, sr, bVol, 0);
      }
    }
  }

  // Apply real 4:1 Sidechain Compression to the 50Hz Sub-Harmonic Synth & Humming bus keyed to kickBus
  applySidechainCompression(kickBusL, kickBusR, subBusL, subBusR, sr, sidechainRatio);

  // Sum drums + kicks + 4:1 sidechained 50Hz sub-harmonic bus & apply -0.1dB soft-knee ceiling
  const ceiling = Math.pow(10, -0.1 / 20); // ~0.98855 (-0.1 dB)
  const kneeStart = 0.72;
  const headroom = ceiling - kneeStart;
  for (let i = 0; i < totalSamples; i++) {
    const l = outL[i] + kickBusL[i] + subBusL[i];
    const absL = l < 0 ? -l : l;
    if (absL > kneeStart) {
      const signL = l < 0 ? -1 : 1;
      outL[i] = signL * (kneeStart + headroom * Math.tanh((absL - kneeStart) / (headroom + 0.08)));
    } else {
      outL[i] = l;
    }

    const r = outR[i] + kickBusR[i] + subBusR[i];
    const absR = r < 0 ? -r : r;
    if (absR > kneeStart) {
      const signR = r < 0 ? -1 : 1;
      outR[i] = signR * (kneeStart + headroom * Math.tanh((absR - kneeStart) / (headroom + 0.08)));
    } else {
      outR[i] = r;
    }
  }

  return audioBuffer;
}

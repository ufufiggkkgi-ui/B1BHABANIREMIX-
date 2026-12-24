import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DjAudioEngine,
  HumPadType,
  TrackMetadata,
  formatTimecode,
} from './audio/djAudioEngine';
import { DJ_VOICES, DjVoicePreset, VoiceGender, getVoiceById } from './audio/djVoices';
import { VoiceFxId } from './audio/voiceFxProcessor';
import {
  REMIX_PRESETS,
  RemixBuildOptions,
  RemixStyleId,
  SectionRole,
  SongScanReport,
  buildRemixBackingBuffer,
  scanSongForAutoDj,
} from './audio/autoDjRemixer';
import { ExportMixResult, renderAndEncodeMp3 } from './audio/mp3Exporter';
import {
  Id3Metadata,
  loadId3Metadata,
  saveId3Metadata,
  stripFileExtension,
} from './audio/id3Writer';
import {
  MasteringProfile,
  analyzeTrackForMastering,
} from './audio/autoMastering';
import { StudioHeader } from './components/StudioHeader';
import { FrequencyVisualizer } from './components/FrequencyVisualizer';
import { ExportStage, WaveformDeck } from './components/WaveformDeck';
import { AutoDjMixPanel } from './components/AutoDjMixPanel';
import { TagDeliveryMode, VoiceTagPanel } from './components/VoiceTagPanel';
import { LiveHummingPads } from './components/LiveHummingPads';
import { AutoMasteringRack } from './components/AutoMasteringRack';
import { Id3MetadataPanel } from './components/Id3MetadataPanel';
import { ExportDownloadPanel } from './components/ExportDownloadPanel';
import {
  AlertCircle,
  CheckCircle2,
  FileAudio,
  Sliders,
  Upload,
  Volume2,
  X,
} from 'lucide-react';

interface BannerMessage {
  type: 'info' | 'success' | 'error';
  text: string;
}

function triggerBrowserDownload(url: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

class VoiceApiError extends Error {
  code: string;
  constructor(message: string, code = 'TTS_ERROR') {
    super(message);
    this.name = 'VoiceApiError';
    this.code = code;
  }
}

const MALE_VOICE_HINT =
  /\b(male|man|boy|ravi|prabhat|madhur|hemant|rishi|arjun|david|mark|george|daniel|alex|james|guy|ryan|christopher|eric|andrew|brian|steffan|oliver|william|thomas|aaron|fred)\b|google uk english male/i;

const FEMALE_VOICE_HINT =
  /\b(female|woman|girl|heera|neerja|swara|kalpana|lekha|veena|zira|hazel|susan|samantha|victoria|karen|moira|tessa|fiona|aria|jenny|sonia|libby|maisie|ava|emma|allison|google us english)\b|google हिन्दी|google uk english female/i;

async function loadBrowserVoices(): Promise<SpeechSynthesisVoice[]> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const existing = window.speechSynthesis.getVoices();
  if (existing.length > 0) return existing;

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener?.('voiceschanged', finish);
      resolve(window.speechSynthesis.getVoices());
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', finish);
    window.setTimeout(finish, 380);
  });
}

function pickBrowserSpeechVoice(
  gender: VoiceGender,
  phrase: string,
  voices: SpeechSynthesisVoice[]
): { voice: SpeechSynthesisVoice | null; genderMismatch: boolean } {
  if (!voices.length) return { voice: null, genderMismatch: false };

  const hasDevanagari = /[\u0900-\u097F]/.test(phrase);
  if (hasDevanagari) {
    const hindiVoices = voices.filter((v) => /^hi/i.test(v.lang));
    if (hindiVoices.length > 0) {
      const targetHint = gender === 'male' ? MALE_VOICE_HINT : FEMALE_VOICE_HINT;
      const oppositeHint = gender === 'male' ? FEMALE_VOICE_HINT : MALE_VOICE_HINT;
      const matched =
        hindiVoices.find((v) => targetHint.test(v.name)) ??
        hindiVoices.find((v) => !oppositeHint.test(v.name)) ??
        hindiVoices[0];
      return {
        voice: matched,
        genderMismatch: gender === 'male' && oppositeHint.test(matched.name),
      };
    }
  }

  const enOrHi = voices.filter((v) => /^(en|hi)/i.test(v.lang));
  const pool = enOrHi.length > 0 ? enOrHi : voices;

  if (gender === 'male') {
    const bestMale =
      pool.find((v) => MALE_VOICE_HINT.test(v.name) && /en-IN/i.test(v.lang)) ??
      pool.find((v) => MALE_VOICE_HINT.test(v.name) && v.localService) ??
      pool.find((v) => MALE_VOICE_HINT.test(v.name)) ??
      voices.find((v) => MALE_VOICE_HINT.test(v.name));
    if (bestMale) return { voice: bestMale, genderMismatch: false };

    // Avoid known female voices (like Google हिन्दी / Microsoft Heera / Google US English)
    const neutral =
      pool.find((v) => !FEMALE_VOICE_HINT.test(v.name) && v.localService) ??
      pool.find((v) => !FEMALE_VOICE_HINT.test(v.name));
    if (neutral) return { voice: neutral, genderMismatch: false };

    return { voice: pool[0] ?? null, genderMismatch: true };
  }

  const bestFemale =
    pool.find((v) => FEMALE_VOICE_HINT.test(v.name) && /en-IN|hi-IN/i.test(v.lang)) ??
    pool.find((v) => FEMALE_VOICE_HINT.test(v.name) && v.localService) ??
    pool.find((v) => FEMALE_VOICE_HINT.test(v.name)) ??
    voices.find((v) => FEMALE_VOICE_HINT.test(v.name));
  if (bestFemale) return { voice: bestFemale, genderMismatch: false };

  const neutralFemale =
    pool.find((v) => !MALE_VOICE_HINT.test(v.name)) ?? pool[0] ?? null;
  return { voice: neutralFemale, genderMismatch: Boolean(neutralFemale && MALE_VOICE_HINT.test(neutralFemale.name)) };
}

export default function App() {
  const engineRef = useRef<DjAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new DjAudioEngine();
  }
  const engine = engineRef.current;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const padTimersRef = useRef<Partial<Record<HumPadType, number>>>({});
  const voiceCacheRef = useRef<Map<string, AudioBuffer>>(new Map());
  const voiceInFlightRef = useRef<Map<string, Promise<AudioBuffer>>>(new Map());
  const speechTokenRef = useRef(0);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const remixJobRef = useRef(0);
  const builtRemixSpecRef = useRef<{
    buffer: AudioBuffer;
    bpm: number;
    firstBeatSec: number;
    style: RemixStyleId;
    sidechainRatio: number;
    subHarmonicHz: number;
  } | null>(null);
  const scanRolesRef = useRef<SectionRole[] | undefined>(undefined);

  const [track, setTrack] = useState<TrackMetadata | null>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);

  // Automatic DJ Mix Converter state (ON by default for zero-config auto remixing)
  const [autoDjMixEnabled, setAutoDjMixEnabled] = useState(true);
  const [isBuildingRemix, setIsBuildingRemix] = useState(false);
  const [remixStyle, setRemixStyle] = useState<RemixStyleId>('vibration');
  const [bpm, setBpm] = useState(124);
  const [firstBeatSec, setFirstBeatSec] = useState(0);
  const [beatMixVolume, setBeatMixVolume] = useState(0.88);
  const [autoFades, setAutoFades] = useState(true);
  const [scanReport, setScanReport] = useState<SongScanReport | null>(null);

  // Studio AI DJ Voice state
  const [djName, setDjName] = useState('DJ Bhabani Remix');
  const [voiceGender, setVoiceGender] = useState<VoiceGender>('male');
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>('male-charon');
  const [voiceFx, setVoiceFx] = useState<VoiceFxId>('bass-boom');
  const [tagDeliveryMode, setTagDeliveryMode] = useState<TagDeliveryMode>('exact');
  const [tagIntervalSec, setTagIntervalSec] = useState<number>(30);
  const [includeIntroTag, setIncludeIntroTag] = useState(true);
  const [autoDuck, setAutoDuck] = useState(true);

  const [trialLoadingVoiceId, setTrialLoadingVoiceId] = useState<string | null>(null);
  const [trialPlayingVoiceId, setTrialPlayingVoiceId] = useState<string | null>(null);
  const [isSynthesizingVoice, setIsSynthesizingVoice] = useState(false);
  const [isSpeakingTag, setIsSpeakingTag] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNoticeTone, setVoiceNoticeTone] = useState<'warning' | 'error'>('error');
  const [lastTagTime, setLastTagTime] = useState<string | null>(null);
  const [cacheVersion, setCacheVersion] = useState(0);

  // Bass Point, Treble, Mastering Dynamics, DJ Echo FX & Output EQ state
  const [bassBoostDb, setBassBoostDb] = useState(20);
  const [beatBoostDb, setBeatBoostDb] = useState(6);
  const [bassFreqHz, setBassFreqHz] = useState(80);
  const [trebleBoostDb, setTrebleBoostDb] = useState(5);
  const [sidechainRatio, setSidechainRatio] = useState(4);
  const [subHarmonicHz, setSubHarmonicHz] = useState(50);
  const [limiterThresholdDb, setLimiterThresholdDb] = useState(-0.1);
  const [autoMasterEnabled, setAutoMasterEnabled] = useState(true);
  const [masteringProfile, setMasteringProfile] = useState<MasteringProfile | null>(null);

  // Persistent ID3v2.3 Metadata & Cover Art state (saved locally for every MP3 export)
  const [id3Metadata, setId3Metadata] = useState<Id3Metadata>(() => loadId3Metadata());
  useEffect(() => {
    saveId3Metadata(id3Metadata);
  }, [id3Metadata]);
  const [dynamicSubEnabled, setDynamicSubEnabled] = useState(true);
  const [djEchoLevel, setDjEchoLevel] = useState(0.24);
  const [deckVolume, setDeckVolume] = useState(0.85);
  const [padVolume, setPadVolume] = useState(0.85);
  const [sustainMode, setSustainMode] = useState<'short' | 'standard' | 'long'>('standard');

  // Export state
  const [exportStage, setExportStage] = useState<ExportStage>('idle');
  const [exportPercent, setExportPercent] = useState(0);
  const [exportResult, setExportResult] = useState<ExportMixResult | null>(null);
  const [exportDownloadUrl, setExportDownloadUrl] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportUrlRef = useRef<string | null>(null);

  const [activePads, setActivePads] = useState<Record<HumPadType, boolean>>({
    sub: false,
    drop: false,
    vib: false,
    swell: false,
  });

  const [banner, setBanner] = useState<BannerMessage | null>(null);

  const showBanner = useCallback((type: BannerMessage['type'], text: string) => {
    setBanner({ type, text });
  }, []);

  // Wire engine callbacks & cleanup
  useEffect(() => {
    engine.setOnEnded(() => {
      setIsPlaying(false);
    });
    return () => {
      Object.values(padTimersRef.current).forEach((id) => {
        if (id) window.clearTimeout(id);
      });
      if (exportUrlRef.current) {
        URL.revokeObjectURL(exportUrlRef.current);
        exportUrlRef.current = null;
      }
      engine.dispose();
    };
  }, [engine]);

  // Sync audio parameters to Web Audio nodes
  useEffect(() => {
    engine.setBassBoost(bassBoostDb);
  }, [engine, bassBoostDb]);

  useEffect(() => {
    engine.setBeatBoostDb(beatBoostDb);
  }, [engine, beatBoostDb]);

  useEffect(() => {
    engine.setBassFrequency(bassFreqHz);
  }, [engine, bassFreqHz]);

  useEffect(() => {
    engine.setTrebleBoost(trebleBoostDb);
  }, [engine, trebleBoostDb]);

  useEffect(() => {
    engine.setSidechainRatio(sidechainRatio);
  }, [engine, sidechainRatio]);

  useEffect(() => {
    engine.setSubHarmonicHz(subHarmonicHz);
  }, [engine, subHarmonicHz]);

  useEffect(() => {
    engine.setMasterLimiterThreshold(limiterThresholdDb);
  }, [engine, limiterThresholdDb]);

  useEffect(() => {
    engine.setDynamicSubEnabled(dynamicSubEnabled);
  }, [engine, dynamicSubEnabled]);

  useEffect(() => {
    engine.setAutoMasterEnabled(autoMasterEnabled);
  }, [engine, autoMasterEnabled]);

  useEffect(() => {
    engine.setMasteringProfile(masteringProfile);
  }, [engine, masteringProfile]);

  useEffect(() => {
    if (!scanReport) {
      engine.setBeatSyncProfile(null);
      return;
    }
    engine.setBeatSyncProfile({
      bpm,
      firstBeatSec: scanReport.firstBeatSec,
      beatTimes: scanReport.bpm === bpm ? scanReport.beatTimes : [],
      rootBassHz: scanReport.rootBassHz,
      barSemitones: scanReport.barSemitones,
      barBassBoosts: scanReport.barBassBoosts,
      barRoles: scanReport.barRoles,
    });
  }, [engine, scanReport, bpm]);

  useEffect(() => {
    engine.setDjEchoLevel(djEchoLevel);
  }, [engine, djEchoLevel]);

  useEffect(() => {
    engine.setFxBpm(bpm);
  }, [engine, bpm]);

  useEffect(() => {
    engine.setDeckVolume(deckVolume);
  }, [engine, deckVolume]);

  useEffect(() => {
    engine.setRemixEnabled(autoDjMixEnabled);
  }, [engine, autoDjMixEnabled]);

  useEffect(() => {
    engine.setRemixVolume(beatMixVolume);
  }, [engine, beatMixVolume]);

  useEffect(() => {
    engine.setPadVolume(padVolume);
  }, [engine, padVolume]);

  useEffect(() => {
    engine.setLoop(isLooping);
  }, [engine, isLooping]);

  // Build or rebuild beat-to-beat DJ remix backing whenever Auto DJ Mix is ON
  const rebuildRemixBacking = useCallback(
    async (
      songBuffer: AudioBuffer,
      targetBpm: number,
      beatOffsetSec: number,
      style: RemixStyleId,
      buildOptions?: RemixBuildOptions
    ) => {
      const existingSpec = builtRemixSpecRef.current;
      const existingRemix = engine.getRemixBuffer();
      const targetSc = buildOptions?.sidechainRatio ?? sidechainRatio;
      const targetSub = buildOptions?.subHarmonicHz ?? subHarmonicHz;
      if (
        existingRemix &&
        existingSpec &&
        existingSpec.buffer === songBuffer &&
        existingSpec.bpm === targetBpm &&
        existingSpec.firstBeatSec === beatOffsetSec &&
        existingSpec.style === style &&
        existingSpec.sidechainRatio === targetSc &&
        existingSpec.subHarmonicHz === targetSub
      ) {
        return existingRemix;
      }

      const jobId = ++remixJobRef.current;
      setIsBuildingRemix(true);
      try {
        const remixBuf = await buildRemixBackingBuffer(
          songBuffer.duration,
          targetBpm,
          beatOffsetSec,
          style,
          {
            ...buildOptions,
            sidechainRatio: targetSc,
            subHarmonicHz: targetSub,
          }
        );
        if (remixJobRef.current !== jobId) return null;
        builtRemixSpecRef.current = {
          buffer: songBuffer,
          bpm: targetBpm,
          firstBeatSec: beatOffsetSec,
          style,
          sidechainRatio: targetSc,
          subHarmonicHz: targetSub,
        };
        engine.setRemixBuffer(remixBuf);
        return remixBuf;
      } finally {
        if (remixJobRef.current === jobId) {
          setIsBuildingRemix(false);
        }
      }
    },
    [engine, sidechainRatio, subHarmonicHz]
  );

  // Trigger rebuild when BPM, Remix Style, Sidechain Ratio or Sub-Harmonic Hz changes while Auto DJ Mix is enabled
  useEffect(() => {
    const songBuf = engine.getBuffer();
    if (!autoDjMixEnabled || !songBuf) return;
    const isTrackedBpm = Boolean(scanReport && scanReport.bpm === bpm);
    const buildOptions: RemixBuildOptions = {
      beatTimes: isTrackedBpm ? scanReport?.beatTimes : undefined,
      barRoles: isTrackedBpm ? scanRolesRef.current : undefined,
      barIntensities: isTrackedBpm ? scanReport?.barIntensities : undefined,
      barBassBoosts: isTrackedBpm ? scanReport?.barBassBoosts : undefined,
      barTrebleBoosts: isTrackedBpm ? scanReport?.barTrebleBoosts : undefined,
      barSemitones: isTrackedBpm ? scanReport?.barSemitones : undefined,
      rootBassHz: scanReport?.rootBassHz,
      sidechainRatio,
      subHarmonicHz,
    };
    void rebuildRemixBacking(songBuf, bpm, firstBeatSec, remixStyle, buildOptions);
  }, [
    autoDjMixEnabled,
    bpm,
    firstBeatSec,
    remixStyle,
    sidechainRatio,
    subHarmonicHz,
    engine,
    rebuildRemixBacking,
    scanReport,
  ]);

  const handleToggleAutoDjMix = useCallback(async () => {
    engine.unlockContext();
    const songBuf = engine.getBuffer();
    if (!songBuf || !track) {
      showBanner('info', 'Upload any song — Auto DJ Mix runs automatically as soon as you drop a file.');
      return;
    }

    if (autoDjMixEnabled) {
      setAutoDjMixEnabled(false);
      engine.setRemixEnabled(false);
      showBanner('info', 'Auto DJ Mix turned off. Playing original track + EQ.');
      return;
    }

    const preset = REMIX_PRESETS.find((p) => p.id === remixStyle) ?? REMIX_PRESETS[0];
    setBassBoostDb(scanReport?.recommendedBassDb ?? preset.defaultBassDb);
    setTrebleBoostDb(scanReport?.recommendedTrebleDb ?? preset.defaultTrebleDb);
    setBeatMixVolume(preset.defaultBeatMix);
    setAutoDjMixEnabled(true);
    engine.setRemixEnabled(true);

    const isTrackedBpm = Boolean(scanReport && scanReport.bpm === bpm);
    const built = await rebuildRemixBacking(songBuf, bpm, firstBeatSec, remixStyle, {
      beatTimes: isTrackedBpm ? scanReport?.beatTimes : undefined,
      barRoles: isTrackedBpm ? scanRolesRef.current : undefined,
      barIntensities: isTrackedBpm ? scanReport?.barIntensities : undefined,
      barBassBoosts: isTrackedBpm ? scanReport?.barBassBoosts : undefined,
      barTrebleBoosts: isTrackedBpm ? scanReport?.barTrebleBoosts : undefined,
      barSemitones: isTrackedBpm ? scanReport?.barSemitones : undefined,
      rootBassHz: scanReport?.rootBassHz,
    });
    if (built && !engine.getIsPlaying()) {
      const started = engine.play(0);
      setIsPlaying(started);
    }

    showBanner(
      'success',
      `Automatic DJ Mix active (${preset.name} · ${bpm} BPM beat-to-beat synced with Bass, Treble & Drops).`
    );
  }, [
    autoDjMixEnabled,
    bpm,
    engine,
    firstBeatSec,
    rebuildRemixBacking,
    remixStyle,
    scanReport,
    showBanner,
    track,
  ]);

  const handleSelectRemixStyle = useCallback(
    (style: RemixStyleId) => {
      setRemixStyle(style);
      const preset = REMIX_PRESETS.find((p) => p.id === style);
      if (preset) {
        setBassBoostDb(preset.defaultBassDb);
        setTrebleBoostDb(preset.defaultTrebleDb);
        setBeatMixVolume(preset.defaultBeatMix);
      }
      // If a song is loaded and user picks a template, activate Auto DJ Mix right away
      if (engine.getBuffer() && !autoDjMixEnabled) {
        setAutoDjMixEnabled(true);
        engine.setRemixEnabled(true);
      }
    },
    [autoDjMixEnabled, engine]
  );

  const spokenPhrase = useMemo(() => {
    const clean = djName.trim() || 'DJ';
    if (tagDeliveryMode === 'setup') {
      return `This is ${clean}, exclusive DJ mix!`;
    }
    return clean;
  }, [djName, tagDeliveryMode]);

  const cachedVoiceIds = useMemo(() => {
    void cacheVersion;
    const ids = new Set<string>();
    for (const voice of DJ_VOICES) {
      if (voiceCacheRef.current.has(`${voice.id}::${spokenPhrase}`)) {
        ids.add(voice.id);
      }
    }
    return ids;
  }, [cacheVersion, spokenPhrase]);

  const ensureStudioVoiceBuffer = useCallback(
    async (voiceIdOverride?: string): Promise<AudioBuffer> => {
      const targetVoiceId = voiceIdOverride ?? selectedVoiceId;
      const key = `${targetVoiceId}::${spokenPhrase}`;

      const cached = voiceCacheRef.current.get(key);
      if (cached) return cached;

      const existingPromise = voiceInFlightRef.current.get(key);
      if (existingPromise) return existingPromise;

      const promise = (async () => {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 8000);
        let response: Response;
        try {
          response = await fetch('/api/dj-voice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: spokenPhrase,
              voiceId: targetVoiceId,
            }),
            signal: controller.signal,
          });
        } catch (fetchErr) {
          if (fetchErr instanceof Error && fetchErr.name === 'AbortError') {
            throw new VoiceApiError(
              'Studio AI voice timed out — continuing with instant preview/export.',
              'TTS_FAILED'
            );
          }
          throw fetchErr;
        } finally {
          window.clearTimeout(timeoutId);
        }

        const payload = (await response.json().catch(() => ({}))) as {
          audioBase64?: string;
          error?: string;
          code?: string;
        };

        if (!response.ok || !payload.audioBase64) {
          throw new VoiceApiError(
            payload.error || 'Could not synthesize Studio AI DJ voice.',
            payload.code || `HTTP_${response.status}`
          );
        }

        const decoded = await engine.decodeBase64Audio(payload.audioBase64);
        voiceCacheRef.current.set(key, decoded);
        setCacheVersion((v) => v + 1);
        return decoded;
      })();

      voiceInFlightRef.current.set(key, promise);
      try {
        return await promise;
      } finally {
        voiceInFlightRef.current.delete(key);
      }
    },
    [engine, selectedVoiceId, spokenPhrase]
  );

  const speakBrowserDjTrialFallback = useCallback(
    async (
      phrase: string,
      preset: DjVoicePreset,
      voiceId: string,
      fxId: VoiceFxId
    ): Promise<{ played: boolean; genderMismatch: boolean }> => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return { played: false, genderMismatch: false };
      }

      const token = ++speechTokenRef.current;
      const voices = await loadBrowserVoices();
      if (speechTokenRef.current !== token) {
        return { played: true, genderMismatch: false };
      }

      const { voice: matchedVoice, genderMismatch } = pickBrowserSpeechVoice(
        preset.gender,
        phrase,
        voices
      );

      return new Promise((resolve) => {
        try {
          window.speechSynthesis.cancel();

          window.setTimeout(() => {
            if (speechTokenRef.current !== token) {
              resolve({ played: true, genderMismatch });
              return;
            }

            const utterance = new SpeechSynthesisUtterance(phrase);
            activeUtteranceRef.current = utterance;

            if (matchedVoice) {
              utterance.voice = matchedVoice;
              utterance.lang = matchedVoice.lang;
            }
            utterance.pitch =
              genderMismatch && preset.gender === 'male' ? 0.55 : preset.browserPitch;
            utterance.rate = preset.browserRate;
            utterance.volume = 1;

            let settled = false;
            let safetyTimer: number | undefined;

            const finish = (played: boolean) => {
              if (settled) return;
              settled = true;
              if (safetyTimer) window.clearTimeout(safetyTimer);
              if (speechTokenRef.current === token) {
                activeUtteranceRef.current = null;
                engine.setDucked(false);
                setTrialPlayingVoiceId((prev) => (prev === voiceId ? null : prev));
                setIsSpeakingTag(false);
              }
              resolve({ played, genderMismatch });
            };

            utterance.onstart = () => {
              if (speechTokenRef.current !== token) return;
              if (autoDuck) engine.setDucked(true);
              setTrialPlayingVoiceId(voiceId);
              setIsSpeakingTag(true);
            };

            utterance.onend = () => finish(true);
            utterance.onerror = () => finish(speechTokenRef.current !== token);

            const maxDurationMs = Math.max(4500, Math.min(10000, phrase.length * 170));
            safetyTimer = window.setTimeout(() => finish(true), maxDurationMs);

            if (autoDuck) engine.setDucked(true);
            setTrialPlayingVoiceId(voiceId);
            setIsSpeakingTag(true);
            void engine.playVoiceFxIntro(fxId);
            window.speechSynthesis.speak(utterance);
            window.speechSynthesis.resume();
          }, 55);
        } catch {
          if (speechTokenRef.current === token) {
            activeUtteranceRef.current = null;
            engine.setDucked(false);
            setTrialPlayingVoiceId(null);
            setIsSpeakingTag(false);
          }
          resolve({ played: false, genderMismatch });
        }
      });
    },
    [autoDuck, engine]
  );

  const isFallbackEligibleError = (err: unknown): boolean => {
    if (err instanceof VoiceApiError) {
      return (
        err.code === 'QUOTA_EXCEEDED' ||
        err.code === 'NO_API_KEY' ||
        err.code === 'TTS_FAILED' ||
        err.code === 'HTTP_429' ||
        err.code === 'HTTP_503'
      );
    }
    return false;
  };

  const handleSelectVoice = useCallback((voiceId: string) => {
    setSelectedVoiceId(voiceId);
    const preset = getVoiceById(voiceId);
    setVoiceFx(preset.defaultFx);
  }, []);

  const handleTrialVoice = useCallback(
    async (voiceId: string) => {
      engine.unlockContext();
      const preset = getVoiceById(voiceId);
      const fxToUse = voiceId === selectedVoiceId ? voiceFx : preset.defaultFx;
      setSelectedVoiceId(voiceId);
      setVoiceFx(fxToUse);
      setTrialLoadingVoiceId(voiceId);
      setVoiceError(null);
      setVoiceNoticeTone('error');
      try {
        const voiceBuffer = await ensureStudioVoiceBuffer(voiceId);
        setTrialLoadingVoiceId(null);

        await engine.playVoiceBuffer(voiceBuffer, {
          autoDuck,
          voiceFx: fxToUse,
          onStart: () => {
            setTrialPlayingVoiceId(voiceId);
            setIsSpeakingTag(true);
          },
          onEnd: () => {
            setTrialPlayingVoiceId((prev) => (prev === voiceId ? null : prev));
            setIsSpeakingTag(false);
          },
        });

        const now = new Date();
        setLastTagTime(
          now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        );
      } catch (err) {
        setTrialLoadingVoiceId(null);

        if (isFallbackEligibleError(err)) {
          const baseNotice =
            err instanceof Error
              ? err.message
              : 'Cloud Studio AI voice limit reached — playing Live Browser DJ Preview.';
          setVoiceNoticeTone('warning');
          setVoiceError(baseNotice);

          const fallbackRes = await speakBrowserDjTrialFallback(
            spokenPhrase,
            preset,
            voiceId,
            fxToUse
          );
          if (fallbackRes.genderMismatch && preset.gender === 'male') {
            setVoiceError(
              'Cloud Studio AI daily limit (10/day) is full, and this browser only has a female/default OS voice installed. Add a billing-enabled API key in Settings > Secrets to restore genuine Cloud Male & Female AI voices with full Echo/Reverb.'
            );
          }
          if (fallbackRes.played) {
            const now = new Date();
            setLastTagTime(
              now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
            );
            showBanner(
              'info',
              `Playing Live DJ Preview for "${preset.name}". Add a billing-enabled Gemini API key in Settings > Secrets for Cloud HD Male/Female voices.`
            );
            return;
          }
        }

        setTrialPlayingVoiceId(null);
        setIsSpeakingTag(false);
        const message =
          err instanceof Error ? err.message : 'Unable to generate Studio AI DJ voice.';
        setVoiceNoticeTone('error');
        setVoiceError(message);
        showBanner('error', message);
      }
    },
    [
      autoDuck,
      engine,
      ensureStudioVoiceBuffer,
      selectedVoiceId,
      showBanner,
      speakBrowserDjTrialFallback,
      spokenPhrase,
      voiceFx,
    ]
  );

  const handleDropTag = useCallback(async () => {
    engine.unlockContext();
    setIsSynthesizingVoice(true);
    setVoiceError(null);
    setVoiceNoticeTone('error');
    try {
      const voiceBuffer = await ensureStudioVoiceBuffer(selectedVoiceId);
      setIsSynthesizingVoice(false);

      await engine.playVoiceBuffer(voiceBuffer, {
        autoDuck,
        voiceFx,
        onStart: () => {
          setTrialPlayingVoiceId(selectedVoiceId);
          setIsSpeakingTag(true);
        },
        onEnd: () => {
          setTrialPlayingVoiceId(null);
          setIsSpeakingTag(false);
        },
      });

      const now = new Date();
      setLastTagTime(
        now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    } catch (err) {
      setIsSynthesizingVoice(false);
      const preset = getVoiceById(selectedVoiceId);

      if (isFallbackEligibleError(err)) {
        const notice =
          err instanceof Error
            ? err.message
            : 'Cloud Studio AI voice limit reached — playing Live Browser DJ Preview.';
        setVoiceNoticeTone('warning');
        setVoiceError(notice);

        const fallbackRes = await speakBrowserDjTrialFallback(
          spokenPhrase,
          preset,
          selectedVoiceId,
          voiceFx
        );
        if (fallbackRes.genderMismatch && preset.gender === 'male') {
          setVoiceError(
            'Cloud Studio AI daily limit (10/day) is full, and this browser only has a female/default OS voice installed. Add a billing-enabled API key in Settings > Secrets to restore genuine Cloud Male & Female AI voices.'
          );
        }
        if (fallbackRes.played) {
          const now = new Date();
          setLastTagTime(
            now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          );
          return;
        }
      }

      setTrialPlayingVoiceId(null);
      setIsSpeakingTag(false);
      const message =
        err instanceof Error ? err.message : 'Unable to generate Studio AI DJ voice.';
      setVoiceNoticeTone('error');
      setVoiceError(message);
      showBanner('error', message);
    }
  }, [
    autoDuck,
    engine,
    ensureStudioVoiceBuffer,
    selectedVoiceId,
    showBanner,
    speakBrowserDjTrialFallback,
    spokenPhrase,
    voiceFx,
  ]);

  // Auto-Mix periodic DJ Voice Tag interval while playing
  useEffect(() => {
    if (!isPlaying || tagIntervalSec <= 0) return;

    const intervalId = window.setInterval(() => {
      void handleDropTag();
    }, tagIntervalSec * 1000);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, tagIntervalSec, handleDropTag]);

  const handleGenderChange = (gender: VoiceGender) => {
    setVoiceGender(gender);
    const currentPreset = DJ_VOICES.find((v) => v.id === selectedVoiceId);
    if (!currentPreset || currentPreset.gender !== gender) {
      const firstOfGender = DJ_VOICES.find((v) => v.gender === gender);
      if (firstOfGender) {
        setSelectedVoiceId(firstOfGender.id);
        setVoiceFx(firstOfGender.defaultFx);
      }
    }
  };

  const handleAudioFile = useCallback(
    async (file: File) => {
      engine.unlockContext();
      setIsLoadingAudio(true);
      setBanner(null);
      setExportStage('idle');
      setExportResult(null);
      setExportError(null);
      if (exportUrlRef.current) {
        URL.revokeObjectURL(exportUrlRef.current);
        exportUrlRef.current = null;
      }
      setExportDownloadUrl(null);
      try {
        const result = await engine.decodeAudioFile(file);
        const scan = scanSongForAutoDj(result.buffer);
        const mastering = analyzeTrackForMastering(result.buffer);
        scanRolesRef.current = scan.barRoles;

        // Pre-effect analysis determines safe low-shelf bass ceiling, trim, vocal EQ & multiband targets
        const targetBassDb = autoMasterEnabled ? mastering.optimalBassDb : scan.recommendedBassDb;
        const targetBassFreqHz = autoMasterEnabled
          ? mastering.optimalBassFreqHz
          : scan.recommendedBassFreqHz;
        const targetTrebleDb = autoMasterEnabled
          ? mastering.optimalTrebleDb
          : scan.recommendedTrebleDb;
        const targetBeatBoostDb = autoMasterEnabled ? mastering.optimalBeatBoostDb : 6;
        const targetLimiterDb = autoMasterEnabled
          ? mastering.limiterCeilingDb
          : limiterThresholdDb;

        // Zero-config Full Auto DJ Setup + Automated Mastering
        setTrack(result.metadata);
        setPeaks(result.peaks);
        setScanReport(scan);
        setMasteringProfile(mastering);
        setRemixStyle(scan.recommendedStyle);
        setBpm(scan.bpm);
        setId3Metadata((prev) => ({
          ...prev,
          title: prev.autoFillFromTrack ? stripFileExtension(result.metadata.name) : prev.title,
          bpm: prev.autoSyncBpm ? String(Math.round(scan.bpm)) : prev.bpm,
        }));
        setFirstBeatSec(scan.firstBeatSec);
        setBassBoostDb(targetBassDb);
        setBassFreqHz(targetBassFreqHz);
        setTrebleBoostDb(targetTrebleDb);
        setBeatBoostDb(targetBeatBoostDb);
        setLimiterThresholdDb(targetLimiterDb);
        setBeatMixVolume(scan.recommendedBeatMix);
        setDjEchoLevel(0.24);
        setAutoFades(true);
        setAutoDjMixEnabled(true);

        engine.setMasteringProfile(mastering);
        engine.setAutoMasterEnabled(autoMasterEnabled);
        engine.setBassBoost(targetBassDb);
        engine.setBassFrequency(targetBassFreqHz);
        engine.setTrebleBoost(targetTrebleDb);
        engine.setBeatBoostDb(targetBeatBoostDb);
        engine.setMasterLimiterThreshold(targetLimiterDb);
        engine.setDjEchoLevel(0.24);
        engine.setFxBpm(scan.bpm);
        engine.setRemixVolume(scan.recommendedBeatMix);
        engine.setRemixEnabled(true);
        engine.setBeatSyncProfile({
          bpm: scan.bpm,
          firstBeatSec: scan.firstBeatSec,
          beatTimes: scan.beatTimes,
          rootBassHz: scan.rootBassHz,
          barSemitones: scan.barSemitones,
          barBassBoosts: scan.barBassBoosts,
          barRoles: scan.barRoles,
        });

        await rebuildRemixBacking(
          result.buffer,
          scan.bpm,
          scan.firstBeatSec,
          scan.recommendedStyle,
          {
            beatTimes: scan.beatTimes,
            barRoles: scan.barRoles,
            barIntensities: scan.barIntensities,
            barBassBoosts: scan.barBassBoosts,
            barTrebleBoosts: scan.barTrebleBoosts,
            barSemitones: scan.barSemitones,
            rootBassHz: scan.rootBassHz,
          }
        );

        const started = engine.play(0);
        setIsPlaying(started);

        const chosenPreset =
          REMIX_PRESETS.find((p) => p.id === scan.recommendedStyle) ?? REMIX_PRESETS[0];

        showBanner(
          'success',
          `Auto-Mastered & Remixed "${result.metadata.name}" (${chosenPreset.name} · ${scan.bpm} BPM · ${mastering.summaryNote}).`
        );
      } catch {
        showBanner(
          'error',
          'Could not decode that audio file. Please upload a valid MP3, WAV, OGG, or M4A file.'
        );
      } finally {
        setIsLoadingAudio(false);
      }
    },
    [autoMasterEnabled, engine, limiterThresholdDb, rebuildRemixBacking, showBanner]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleAudioFile(file);
    }
    e.target.value = '';
  };

  const handleLoadDemoBeat = useCallback(async () => {
    engine.unlockContext();
    setIsLoadingAudio(true);
    setBanner(null);
    setExportStage('idle');
    setExportResult(null);
    setExportError(null);
    if (exportUrlRef.current) {
      URL.revokeObjectURL(exportUrlRef.current);
      exportUrlRef.current = null;
    }
    setExportDownloadUrl(null);
    try {
      const result = await engine.generateDemoBeat();
      const scan = scanSongForAutoDj(result.buffer);
      const mastering = analyzeTrackForMastering(result.buffer);
      scanRolesRef.current = scan.barRoles;

      const targetBassDb = autoMasterEnabled ? mastering.optimalBassDb : scan.recommendedBassDb;
      const targetBassFreqHz = autoMasterEnabled
        ? mastering.optimalBassFreqHz
        : scan.recommendedBassFreqHz;
      const targetTrebleDb = autoMasterEnabled
        ? mastering.optimalTrebleDb
        : scan.recommendedTrebleDb;
      const targetBeatBoostDb = autoMasterEnabled ? mastering.optimalBeatBoostDb : 6;
      const targetLimiterDb = autoMasterEnabled ? mastering.limiterCeilingDb : limiterThresholdDb;

      setTrack(result.metadata);
      setPeaks(result.peaks);
      setScanReport(scan);
      setMasteringProfile(mastering);
      setRemixStyle(scan.recommendedStyle);
      setBpm(scan.bpm);
      setId3Metadata((prev) => ({
        ...prev,
        title: prev.autoFillFromTrack ? stripFileExtension(result.metadata.name) : prev.title,
        bpm: prev.autoSyncBpm ? String(Math.round(scan.bpm)) : prev.bpm,
      }));
      setFirstBeatSec(scan.firstBeatSec);
      setBassBoostDb(targetBassDb);
      setBassFreqHz(targetBassFreqHz);
      setTrebleBoostDb(targetTrebleDb);
      setBeatBoostDb(targetBeatBoostDb);
      setLimiterThresholdDb(targetLimiterDb);
      setBeatMixVolume(scan.recommendedBeatMix);
      setAutoDjMixEnabled(true);
      engine.setMasteringProfile(mastering);
      engine.setAutoMasterEnabled(autoMasterEnabled);
      engine.setBassBoost(targetBassDb);
      engine.setBassFrequency(targetBassFreqHz);
      engine.setTrebleBoost(targetTrebleDb);
      engine.setBeatBoostDb(targetBeatBoostDb);
      engine.setMasterLimiterThreshold(targetLimiterDb);
      engine.setFxBpm(scan.bpm);
      engine.setRemixVolume(scan.recommendedBeatMix);
      engine.setRemixEnabled(true);
      engine.setBeatSyncProfile({
        bpm: scan.bpm,
        firstBeatSec: scan.firstBeatSec,
        beatTimes: scan.beatTimes,
        rootBassHz: scan.rootBassHz,
        barSemitones: scan.barSemitones,
        barBassBoosts: scan.barBassBoosts,
        barRoles: scan.barRoles,
      });

      await rebuildRemixBacking(result.buffer, scan.bpm, scan.firstBeatSec, scan.recommendedStyle, {
        beatTimes: scan.beatTimes,
        barRoles: scan.barRoles,
        barIntensities: scan.barIntensities,
        barBassBoosts: scan.barBassBoosts,
        barTrebleBoosts: scan.barTrebleBoosts,
        barSemitones: scan.barSemitones,
        rootBassHz: scan.rootBassHz,
      });
      const started = engine.play(0);
      setIsPlaying(started);
      showBanner('success', '124 BPM demo beat loaded with Auto DJ Beats, Drops & Humming.');
    } catch {
      showBanner('error', 'Unable to initialize Web Audio synthesizer.');
    } finally {
      setIsLoadingAudio(false);
    }
  }, [autoMasterEnabled, engine, limiterThresholdDb, rebuildRemixBacking, remixStyle, showBanner]);

  const handleReanalyzeMastering = useCallback(() => {
    const buf = engine.getBuffer();
    if (!buf) return;
    const mastering = analyzeTrackForMastering(buf);
    setMasteringProfile(mastering);
    setAutoMasterEnabled(true);
    setBassBoostDb(mastering.optimalBassDb);
    setBassFreqHz(mastering.optimalBassFreqHz);
    setTrebleBoostDb(mastering.optimalTrebleDb);
    setBeatBoostDb(mastering.optimalBeatBoostDb);
    setLimiterThresholdDb(mastering.limiterCeilingDb);
    engine.setMasteringProfile(mastering);
    engine.setAutoMasterEnabled(true);
    showBanner('info', `Re-analyzed mastering: ${mastering.summaryNote}.`);
  }, [engine, showBanner]);

  const handlePlayPause = useCallback(() => {
    if (!track) {
      showBanner('info', 'Upload an MP3/WAV file first, or load the 124 BPM demo beat.');
      return;
    }

    if (isPlaying) {
      engine.pause();
      setIsPlaying(false);
    } else {
      const started = engine.play();
      setIsPlaying(started);
    }
  }, [engine, isPlaying, showBanner, track]);

  const handleStop = useCallback(() => {
    engine.stop();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      ++speechTokenRef.current;
      activeUtteranceRef.current = null;
      window.speechSynthesis.cancel();
    }
    setIsPlaying(false);
    setTrialPlayingVoiceId(null);
    setIsSpeakingTag(false);
  }, [engine]);

  const handleSeek = useCallback(
    (seconds: number) => {
      engine.seek(seconds);
    },
    [engine]
  );

  const handleExportMp3 = useCallback(async () => {
    const songBuffer = engine.getBuffer();
    if (!songBuffer || !track) {
      showBanner('info', 'Please upload a song or load the demo beat before exporting.');
      return;
    }

    if (isPlaying) {
      engine.pause();
      setIsPlaying(false);
    }

    setExportError(null);
    setExportResult(null);
    if (exportUrlRef.current) {
      URL.revokeObjectURL(exportUrlRef.current);
      exportUrlRef.current = null;
    }
    setExportDownloadUrl(null);

    try {
      let remixBuffer = engine.getRemixBuffer();
      if (autoDjMixEnabled && !remixBuffer) {
        setExportStage('rendering');
        setExportPercent(10);
        const isTrackedBpm = Boolean(scanReport && scanReport.bpm === bpm);
        remixBuffer = await rebuildRemixBacking(songBuffer, bpm, firstBeatSec, remixStyle, {
          beatTimes: isTrackedBpm ? scanReport?.beatTimes : undefined,
          barRoles: isTrackedBpm ? scanRolesRef.current : undefined,
          barIntensities: isTrackedBpm ? scanReport?.barIntensities : undefined,
          barBassBoosts: isTrackedBpm ? scanReport?.barBassBoosts : undefined,
          barTrebleBoosts: isTrackedBpm ? scanReport?.barTrebleBoosts : undefined,
          barSemitones: isTrackedBpm ? scanReport?.barSemitones : undefined,
          rootBassHz: scanReport?.rootBassHz,
        });
      }

      let voiceBuffer: AudioBuffer | null = null;
      let skippedCloudVoiceForQuota = false;
      const shouldIncludeTag =
        djName.trim().length > 0 && (includeIntroTag || tagIntervalSec > 0);

      if (shouldIncludeTag) {
        setExportStage('synthesizing');
        setExportPercent(12);
        try {
          voiceBuffer = await ensureStudioVoiceBuffer();
        } catch (voiceErr) {
          if (isFallbackEligibleError(voiceErr)) {
            skippedCloudVoiceForQuota = true;
            voiceBuffer = null;
            setVoiceNoticeTone('warning');
            setVoiceError(
              voiceErr instanceof Error
                ? voiceErr.message
                : 'Cloud Studio AI voice limit reached — exported remix without embedded cloud voice tag.'
            );
          } else {
            throw voiceErr;
          }
        }
      }

      setExportStage('rendering');
      setExportPercent(22);

      const isTrackedBpm = Boolean(scanReport && scanReport.bpm === bpm);
      const result = await renderAndEncodeMp3(
        songBuffer,
        remixBuffer,
        voiceBuffer,
        {
          trackName: track.name,
          bassBoostDb,
          beatBoostDb,
          bassFreqHz,
          trebleBoostDb,
          deckVolume,
          djEchoLevel,
          bpm,
          autoDjMixEnabled,
          remixVolume: beatMixVolume,
          autoFades,
          tagIntervalSec,
          includeIntroTag,
          autoDuck,
          voiceFx,
          sidechainRatio,
          subHarmonicHz,
          limiterThresholdDb,
          dynamicSubEnabled,
          beatTimes: isTrackedBpm ? scanReport?.beatTimes : undefined,
          barSemitones: isTrackedBpm ? scanReport?.barSemitones : undefined,
          barBassBoosts: isTrackedBpm ? scanReport?.barBassBoosts : undefined,
          barRoles: isTrackedBpm ? scanRolesRef.current : undefined,
          id3: id3Metadata,
          autoMasterEnabled,
          masteringProfile,
        },
        (stage, percent) => {
          if (stage === 'rendering') {
            setExportStage('rendering');
            setExportPercent(22 + Math.round(percent * 0.25));
          } else {
            setExportStage('encoding');
            setExportPercent(47 + Math.round(percent * 0.53));
          }
        }
      );

      const nextUrl = URL.createObjectURL(result.blob);
      exportUrlRef.current = nextUrl;
      setExportDownloadUrl(nextUrl);
      setExportResult(result);
      setExportStage('complete');
      setExportPercent(100);

      triggerBrowserDownload(nextUrl, result.fileName);
      showBanner(
        skippedCloudVoiceForQuota ? 'info' : 'success',
        skippedCloudVoiceForQuota
          ? `Saved "${result.fileName}" (320 kbps DJ Remix MP3). Note: Cloud AI Voice Tag was skipped because the Free Tier 10/day quota is full — add a billing-enabled API key in Settings > Secrets to embed HD voice tags.`
          : `Saved "${result.fileName}" (320 kbps Stereo MP3${
              result.id3Applied
                ? ` · ID3v2.3${result.hasCoverArt ? ' + Cover Art' : ''}`
                : ''
            }). Check your Downloads / Music folder.`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to export 320kbps MP3.';
      setExportStage('error');
      setExportError(message);
      showBanner('error', message);
    }
  }, [
    autoDjMixEnabled,
    autoDuck,
    autoFades,
    autoMasterEnabled,
    bassBoostDb,
    bassFreqHz,
    beatBoostDb,
    beatMixVolume,
    bpm,
    deckVolume,
    djEchoLevel,
    djName,
    dynamicSubEnabled,
    engine,
    ensureStudioVoiceBuffer,
    firstBeatSec,
    id3Metadata,
    includeIntroTag,
    isPlaying,
    limiterThresholdDb,
    masteringProfile,
    rebuildRemixBacking,
    remixStyle,
    scanReport,
    showBanner,
    sidechainRatio,
    subHarmonicHz,
    tagIntervalSec,
    track,
    trebleBoostDb,
    voiceFx,
  ]);

  const handleDownloadAgain = useCallback(() => {
    if (!exportResult) return;
    if (exportUrlRef.current) {
      triggerBrowserDownload(exportUrlRef.current, exportResult.fileName);
      return;
    }
    const url = URL.createObjectURL(exportResult.blob);
    exportUrlRef.current = url;
    setExportDownloadUrl(url);
    triggerBrowserDownload(url, exportResult.fileName);
  }, [exportResult]);

  const canShareFile = useMemo(() => {
    return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  }, []);

  const handleShareFile = useCallback(async () => {
    if (!exportResult) return;
    try {
      const file = new File([exportResult.blob], exportResult.fileName, {
        type: 'audio/mpeg',
      });
      if (navigator.canShare && !navigator.canShare({ files: [file] })) {
        handleDownloadAgain();
        return;
      }
      await navigator.share({
        title: exportResult.fileName,
        files: [file],
      });
    } catch {
      handleDownloadAgain();
    }
  }, [exportResult, handleDownloadAgain]);

  const handleTriggerPad = useCallback(
    (padId: HumPadType) => {
      const scale = sustainMode === 'short' ? 0.65 : sustainMode === 'long' ? 1.45 : 1;
      const durationMs = engine.triggerHumPad(padId, scale);

      setActivePads((prev) => ({ ...prev, [padId]: true }));
      if (padTimersRef.current[padId]) {
        window.clearTimeout(padTimersRef.current[padId]);
      }
      padTimersRef.current[padId] = window.setTimeout(() => {
        setActivePads((prev) => ({ ...prev, [padId]: false }));
      }, Math.min(durationMs, 420));
    },
    [engine, sustainMode]
  );

  // Global studio keyboard shortcuts (1-4 pads, T tag, Space play/pause)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isFormField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');

      if (isFormField) return;

      if (e.key === '1') {
        handleTriggerPad('sub');
      } else if (e.key === '2') {
        handleTriggerPad('drop');
      } else if (e.key === '3') {
        handleTriggerPad('vib');
      } else if (e.key === '4') {
        handleTriggerPad('swell');
      } else if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        void handleDropTag();
      } else if (e.code === 'Space' && target?.tagName !== 'BUTTON') {
        e.preventDefault();
        handlePlayPause();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDropTag, handlePlayPause, handleTriggerPad]);

  const openFilePicker = () => {
    engine.unlockContext();
    fileInputRef.current?.click();
  };

  return (
    <div className="min-h-screen bg-[#0B0D10] text-zinc-100 flex flex-col">
      <input
        ref={fileInputRef}
        id="songInput"
        type="file"
        accept="audio/*"
        onChange={handleFileInputChange}
        className="sr-only"
      />

      <StudioHeader onUploadClick={openFilePicker} />

      <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 space-y-6">
        {/* Inline non-blocking feedback banner */}
        {banner && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
              banner.type === 'error'
                ? 'border-red-500/30 bg-red-500/10 text-red-200'
                : banner.type === 'success'
                ? 'border-[#00E5B0]/30 bg-[#00E5B0]/10 text-zinc-100'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-100'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {banner.type === 'error' ? (
                <AlertCircle className="h-4 w-4 text-red-400 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-[#00E5B0] shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="rounded p-1 text-zinc-400 hover:text-zinc-100 transition-colors cursor-pointer shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Real-Time Frequency Visualizer Canvas */}
        <FrequencyVisualizer
          engine={engine}
          isPlaying={isPlaying}
          bassBoostDb={bassBoostDb}
          bassFreqHz={bassFreqHz}
        />

        {/* Focal Anchor: Master Deck & Waveform Scrubber */}
        <WaveformDeck
          engine={engine}
          track={track}
          peaks={peaks}
          isPlaying={isPlaying}
          isLooping={isLooping}
          isSpeakingTag={isSpeakingTag}
          bassBoostDb={bassBoostDb}
          trebleBoostDb={trebleBoostDb}
          autoDjMixEnabled={autoDjMixEnabled}
          bpm={bpm}
          barRoles={scanReport?.barRoles}
          barBassBoosts={scanReport?.barBassBoosts}
          detectedKeyLabel={scanReport?.detectedKeyLabel}
          firstBeatSec={firstBeatSec}
          barDurationSec={scanReport ? (60 / bpm) * 4 : 0}
          scanSummary={
            scanReport
              ? {
                  dropBarsCount: scanReport.dropBarsCount,
                  humZonesCount: scanReport.humZonesCount,
                  beatBarsCount: scanReport.beatBarsCount,
                }
              : null
          }
          onPlayPause={handlePlayPause}
          onStop={handleStop}
          onToggleLoop={() => setIsLooping((prev) => !prev)}
          onSeek={handleSeek}
          onUploadClick={openFilePicker}
          onLoadDemoBeat={() => void handleLoadDemoBeat()}
          isLoadingAudio={isLoadingAudio}
        />

        {/* Main 2-Column Studio Console */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Column: Audio Source, Auto DJ Mix, Voice Bank & EQ */}
          <div className="lg:col-span-7 rounded-xl border border-white/[0.08] bg-[#13161B] divide-y divide-white/[0.06]">
            {/* Section 1: Upload Song (MP3/WAV) */}
            <section aria-label="Track Source" className="p-5 sm:p-6">
              <div className="flex items-center justify-between gap-4 mb-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-zinc-100">
                    01. Upload Song — Auto DJ Remix
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Upload any song and the studio automatically scans it to add DJ beats, heavy bass, drops, and humming.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#1A1E25] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#232830] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5 text-[#00E5B0]" aria-hidden="true" />
                  <span>Browse File</span>
                </button>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleAudioFile(file);
                }}
                onClick={openFilePicker}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openFilePicker();
                  }
                }}
                className={`flex items-center justify-between gap-4 rounded-lg border border-dashed px-4 py-3.5 transition-colors cursor-pointer ${
                  isDraggingFile
                    ? 'border-[#00E5B0] bg-[#00E5B0]/10'
                    : 'border-white/15 bg-[#0B0D10]/70 hover:border-white/30'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <FileAudio className="h-5 w-5 text-[#00E5B0] shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-zinc-200 truncate">
                      {track ? track.name : 'Drop MP3, WAV, OGG, or M4A song here for instant DJ Remix'}
                    </div>
                    <div className="text-xs text-zinc-500">
                      {track
                        ? `${formatTimecode(track.duration)} · ${bpm} BPM Auto-Scanned · Beats, Bass & Humming Active`
                        : 'Zero manual setup · Auto-adds beats, heavy bass, drops & humming'}
                    </div>
                  </div>
                </div>
                <span className="text-xs font-medium text-[#00E5B0] whitespace-nowrap shrink-0">
                  {track ? 'Replace' : 'Select'}
                </span>
              </div>
            </section>

            {/* Section 2: Automatic DJ Mix Converter */}
            <AutoDjMixPanel
              hasTrack={Boolean(track)}
              autoDjMixEnabled={autoDjMixEnabled}
              isBuildingRemix={isBuildingRemix}
              remixStyle={remixStyle}
              bpm={bpm}
              beatMixVolume={beatMixVolume}
              autoFades={autoFades}
              scanSummary={
                scanReport
                  ? {
                      dropBarsCount: scanReport.dropBarsCount,
                      humZonesCount: scanReport.humZonesCount,
                      beatBarsCount: scanReport.beatBarsCount,
                      bassBoostDb,
                      trebleBoostDb,
                    }
                  : null
              }
              onToggleAutoDjMix={() => void handleToggleAutoDjMix()}
              onSelectRemixStyle={handleSelectRemixStyle}
              onBpmChange={setBpm}
              onBeatMixVolumeChange={setBeatMixVolume}
              onAutoFadesChange={setAutoFades}
            />

            {/* Section 3: DJ Setup Studio Voice Bank & Live Trial */}
            <VoiceTagPanel
              djName={djName}
              selectedVoiceId={selectedVoiceId}
              voiceGender={voiceGender}
              voiceFx={voiceFx}
              tagDeliveryMode={tagDeliveryMode}
              tagIntervalSec={tagIntervalSec}
              includeIntroTag={includeIntroTag}
              autoDuck={autoDuck}
              trialLoadingVoiceId={trialLoadingVoiceId}
              trialPlayingVoiceId={trialPlayingVoiceId}
              isSynthesizingVoice={isSynthesizingVoice}
              isSpeakingTag={isSpeakingTag}
              cachedVoiceIds={cachedVoiceIds}
              voiceError={voiceError}
              voiceNoticeTone={voiceNoticeTone}
              lastTagTime={lastTagTime}
              onDjNameChange={setDjName}
              onGenderChange={handleGenderChange}
              onSelectVoice={handleSelectVoice}
              onVoiceFxChange={setVoiceFx}
              onTrialVoice={(voiceId) => void handleTrialVoice(voiceId)}
              onDeliveryModeChange={setTagDeliveryMode}
              onDropTag={() => void handleDropTag()}
              onIntervalChange={setTagIntervalSec}
              onIncludeIntroChange={setIncludeIntroTag}
              onAutoDuckChange={setAutoDuck}
            />

            {/* Section 4: Song Bass Point, Mastering & DJ Effects */}
            <section id="bass-eq" aria-label="Bass Point, Mastering, Treble and DJ Effects" className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-[#00E5B0]" aria-hidden="true" />
                  <h2 className="font-display text-base font-semibold text-zinc-100">
                    04. Low-Shelf Bass, Mastering &amp; DJ Effects
                  </h2>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-zinc-400 mr-1">Low-Shelf:</span>
                  {[50, 60, 80, 100].map((hz) => (
                    <button
                      key={hz}
                      type="button"
                      onClick={() => setBassFreqHz(hz)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-mono tabular-nums border transition-colors cursor-pointer ${
                        bassFreqHz === hz
                          ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0]'
                          : 'border-white/10 bg-[#0B0D10] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {hz} Hz
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label htmlFor="bassRange" className="font-medium text-zinc-300">
                      Base Low-Shelf Bass (+105Hz Punch)
                    </label>
                    <span
                      className={`font-mono tabular-nums font-semibold ${
                        autoMasterEnabled && masteringProfile && bassBoostDb > masteringProfile.maxSafeBassDb
                          ? 'text-amber-400'
                          : bassBoostDb >= 18
                            ? 'text-amber-400'
                            : 'text-[#00E5B0]'
                      }`}
                    >
                      +
                      {autoMasterEnabled && masteringProfile
                        ? Math.min(bassBoostDb, masteringProfile.maxSafeBassDb)
                        : bassBoostDb}{' '}
                      dB
                      {autoMasterEnabled &&
                      masteringProfile &&
                      bassBoostDb > masteringProfile.maxSafeBassDb
                        ? ' (safe cap)'
                        : ''}
                    </span>
                  </div>
                  <input
                    id="bassRange"
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={bassBoostDb}
                    onChange={(e) => setBassBoostDb(Number(e.target.value))}
                    className="studio-fader w-full"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] font-mono tabular-nums text-zinc-500">
                    <span>0 dB</span>
                    <span>
                      {autoMasterEnabled && masteringProfile
                        ? `Safe Max +${masteringProfile.maxSafeBassDb} dB`
                        : '+12 dB'}
                    </span>
                    <span>+24 dB Max</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label htmlFor="beatBoostRange" className="font-medium text-zinc-300">
                      Beat-Triggered Dynamic Boost (35–160 Hz Flux)
                    </label>
                    <span className="font-mono tabular-nums font-semibold text-[#00E5B0]">
                      +{beatBoostDb} dB
                    </span>
                  </div>
                  <input
                    id="beatBoostRange"
                    type="range"
                    min={0}
                    max={9}
                    step={0.5}
                    value={beatBoostDb}
                    onChange={(e) => setBeatBoostDb(Number(e.target.value))}
                    className="studio-fader w-full"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] font-mono tabular-nums text-zinc-500">
                    <span>0 dB Off</span>
                    <span>+4.5 dB</span>
                    <span>+9 dB Peak</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label htmlFor="djEchoRange" className="font-medium text-zinc-300">
                      DJ Echo &amp; Hall FX
                    </label>
                    <span className="font-mono tabular-nums font-semibold text-[#00E5B0]">
                      {Math.round(djEchoLevel * 200)}%
                    </span>
                  </div>
                  <input
                    id="djEchoRange"
                    type="range"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={djEchoLevel}
                    onChange={(e) => setDjEchoLevel(parseFloat(e.target.value))}
                    className="studio-fader w-full"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] font-mono tabular-nums text-zinc-500">
                    <span>Dry 0%</span>
                    <span>50%</span>
                    <span>100% Echo</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label htmlFor="trebleRange" className="font-medium text-zinc-300">
                      Vocal &amp; Treble Clarity
                    </label>
                    <span className="font-mono tabular-nums font-semibold text-[#00E5B0]">
                      +{trebleBoostDb} dB
                    </span>
                  </div>
                  <input
                    id="trebleRange"
                    type="range"
                    min={0}
                    max={12}
                    step={1}
                    value={trebleBoostDb}
                    onChange={(e) => setTrebleBoostDb(Number(e.target.value))}
                    className="studio-fader w-full"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] font-mono tabular-nums text-zinc-500">
                    <span>0 dB</span>
                    <span>+6 dB</span>
                    <span>+12 dB</span>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <label
                      htmlFor="deckVolumeRange"
                      className="inline-flex items-center gap-1.5 font-medium text-zinc-300"
                    >
                      <Volume2 className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
                      <span>Song Volume</span>
                    </label>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {Math.round(deckVolume * 100)}%
                    </span>
                  </div>
                  <input
                    id="deckVolumeRange"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={deckVolume}
                    onChange={(e) => setDeckVolume(parseFloat(e.target.value))}
                    className="studio-fader w-full"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] font-mono tabular-nums text-zinc-500">
                    <span>Mute</span>
                    <span>50%</span>
                    <span>100%</span>
                  </div>
                </div>
              </div>

              {/* Automated Mastering, Dynamic EQ & 3-Band Frequency Analysis */}
              <AutoMasteringRack
                enabled={autoMasterEnabled}
                profile={masteringProfile}
                requestedBassDb={bassBoostDb}
                hasTrack={Boolean(track)}
                onToggleEnabled={() => setAutoMasterEnabled((prev) => !prev)}
                onReanalyze={handleReanalyzeMastering}
              />

              {/* Pro Mastering & Sidechain Dynamics Rack */}
              <div className="rounded-lg border border-white/[0.06] bg-[#0B0D10]/80 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-zinc-300">
                    Multi-Band Punch EQ · Dynamic Sub Synth &amp; Brickwall Limiter
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDynamicSubEnabled((prev) => !prev)}
                      aria-pressed={dynamicSubEnabled}
                      className={`rounded border px-2.5 py-0.5 text-[11px] font-mono transition-colors cursor-pointer ${
                        dynamicSubEnabled
                          ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0] font-semibold'
                          : 'border-white/10 bg-[#13161B] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Live Sub Synth: {dynamicSubEnabled ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBassBoostDb(20);
                        setBeatBoostDb(6);
                        setSidechainRatio(4);
                        setSubHarmonicHz(50);
                        setLimiterThresholdDb(-0.1);
                        setDynamicSubEnabled(true);
                      }}
                      className="rounded border border-white/10 bg-[#13161B] px-2 py-0.5 text-[11px] text-zinc-300 hover:border-[#00E5B0]/50 hover:text-[#00E5B0] transition-colors cursor-pointer"
                    >
                      Club Spec
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">Sidechain Compression</div>
                    <div className="grid grid-cols-4 gap-1">
                      {[2, 4, 6, 8].map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setSidechainRatio(r)}
                          className={`py-1.5 rounded-md font-mono tabular-nums border text-[11px] transition-colors cursor-pointer ${
                            sidechainRatio === r
                              ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0] font-semibold'
                              : 'border-white/10 bg-[#13161B] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {r}:1
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">Sub-Harmonic Synth</div>
                    <div className="grid grid-cols-4 gap-1">
                      {[45, 50, 55, 60].map((hz) => (
                        <button
                          key={hz}
                          type="button"
                          onClick={() => setSubHarmonicHz(hz)}
                          className={`py-1.5 rounded-md font-mono tabular-nums border text-[11px] transition-colors cursor-pointer ${
                            subHarmonicHz === hz
                              ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0] font-semibold'
                              : 'border-white/10 bg-[#13161B] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {hz}Hz
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-zinc-400 mb-1.5">Master Limiter</div>
                    <div className="grid grid-cols-4 gap-1">
                      {[-0.1, -0.5, -1.0, -2.0].map((db) => (
                        <button
                          key={db}
                          type="button"
                          onClick={() => setLimiterThresholdDb(db)}
                          className={`py-1.5 rounded-md font-mono tabular-nums border text-[11px] transition-colors cursor-pointer ${
                            limiterThresholdDb === db
                              ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0] font-semibold'
                              : 'border-white/10 bg-[#13161B] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {db.toFixed(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Right Column: Live Humming Pads */}
          <div className="lg:col-span-5 flex flex-col">
            <LiveHummingPads
              activePads={activePads}
              padVolume={padVolume}
              sustainMode={sustainMode}
              onTriggerPad={handleTriggerPad}
              onPadVolumeChange={setPadVolume}
              onSustainModeChange={setSustainMode}
            />
          </div>
        </div>

        {/* Step 05: ID3v2.3 Metadata & Custom Cover Art Editor */}
        <Id3MetadataPanel
          metadata={id3Metadata}
          trackName={track?.name ?? null}
          djName={djName}
          bpm={bpm}
          onChange={setId3Metadata}
        />

        {/* Bottom Step 06: Final Master Export & Download (320kbps MP3) */}
        <ExportDownloadPanel
          track={track}
          djName={djName}
          selectedVoice={getVoiceById(selectedVoiceId)}
          autoDjMixEnabled={autoDjMixEnabled}
          remixStyle={remixStyle}
          bpm={bpm}
          bassBoostDb={bassBoostDb}
          bassFreqHz={bassFreqHz}
          trebleBoostDb={trebleBoostDb}
          djEchoLevel={djEchoLevel}
          sidechainRatio={sidechainRatio}
          subHarmonicHz={subHarmonicHz}
          limiterThresholdDb={limiterThresholdDb}
          autoFades={autoFades}
          tagIntervalSec={tagIntervalSec}
          includeIntroTag={includeIntroTag}
          autoDuck={autoDuck}
          exportStage={exportStage}
          exportPercent={exportPercent}
          exportResult={exportResult}
          exportDownloadUrl={exportDownloadUrl}
          exportError={exportError}
          canShareFile={canShareFile}
          onExportMp3={() => void handleExportMp3()}
          onDownloadAgain={handleDownloadAgain}
          onShareFile={() => void handleShareFile()}
          onUploadClick={openFilePicker}
          id3Metadata={id3Metadata}
          autoMasterEnabled={autoMasterEnabled}
          effectiveBassDb={
            autoMasterEnabled && masteringProfile
              ? Math.min(bassBoostDb, masteringProfile.maxSafeBassDb)
              : bassBoostDb
          }
        />
      </main>

      <footer className="border-t border-white/[0.06] py-4 px-4 sm:px-6">
        <div className="mx-auto max-w-[1280px] flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500">
          <span>B1 DJ Pro Studio · Automatic DJ Remix & 320kbps MP3 Console</span>
          <span className="font-mono tabular-nums">
            Shortcuts: Space Play/Pause · T Drop Tag · 1–4 Live Humming Pads
          </span>
        </div>
      </footer>
    </div>
  );
}

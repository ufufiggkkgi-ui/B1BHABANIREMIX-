import React, { useEffect, useRef, useState } from 'react';
import { DjAudioEngine, TrackMetadata, formatTimecode } from '../audio/djAudioEngine';
import { SectionRole } from '../audio/autoDjRemixer';
import {
  AudioWaveform,
  Pause,
  Play,
  Repeat,
  Sparkles,
  Square,
  Upload,
} from 'lucide-react';

export type ExportStage =
  | 'idle'
  | 'synthesizing'
  | 'rendering'
  | 'encoding'
  | 'complete'
  | 'error';

interface WaveformDeckProps {
  engine: DjAudioEngine;
  track: TrackMetadata | null;
  peaks: number[];
  isPlaying: boolean;
  isLooping: boolean;
  isSpeakingTag: boolean;
  bassBoostDb: number;
  trebleBoostDb?: number;
  autoDjMixEnabled?: boolean;
  bpm?: number;
  barRoles?: SectionRole[];
  barBassBoosts?: number[];
  detectedKeyLabel?: string;
  firstBeatSec?: number;
  barDurationSec?: number;
  scanSummary?: {
    dropBarsCount: number;
    humZonesCount: number;
    beatBarsCount: number;
  } | null;
  onPlayPause: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onSeek: (seconds: number) => void;
  onUploadClick: () => void;
  onLoadDemoBeat: () => void;
  isLoadingAudio: boolean;
}

export const WaveformDeck: React.FC<WaveformDeckProps> = ({
  engine,
  track,
  peaks,
  isPlaying,
  isLooping,
  isSpeakingTag,
  bassBoostDb,
  trebleBoostDb = 0,
  autoDjMixEnabled = false,
  bpm,
  barRoles,
  barBassBoosts,
  detectedKeyLabel,
  firstBeatSec = 0,
  barDurationSec = 0,
  scanSummary,
  onPlayPause,
  onStop,
  onToggleLoop,
  onSeek,
  onUploadClick,
  onLoadDemoBeat,
  isLoadingAudio,
}) => {
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playlistCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [hoverProgress, setHoverProgress] = useState<number | null>(null);

  // Sync playhead time at 60fps
  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      setCurrentTime(engine.getCurrentTime());
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => window.cancelAnimationFrame(rafId);
  }, [engine]);

  // Draw waveform peaks + playhead progress
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== Math.floor(rect.width * dpr)) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const w = rect.width;
    const h = rect.height;
    const midY = h / 2;

    if (peaks.length === 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();
      return;
    }

    const duration = track?.duration ?? 0;
    const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
    const barGap = 2;
    const barW = Math.max(1.5, (w - barGap * (peaks.length - 1)) / peaks.length);

    for (let i = 0; i < peaks.length; i++) {
      const barRatio = i / peaks.length;
      const x = i * (barW + barGap);
      const amp = peaks[i] * (h * 0.44);
      const isPlayed = barRatio <= progress;
      const isHovered = hoverProgress !== null && barRatio <= hoverProgress && !isPlayed;

      if (isPlayed) {
        ctx.fillStyle = '#00E5B0';
      } else if (isHovered) {
        ctx.fillStyle = 'rgba(0, 229, 176, 0.42)';
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      }

      ctx.fillRect(x, midY - amp, barW, Math.max(2, amp * 2));
    }

    // Draw Auto-Scan DJ section markers along bottom 3px edge (Drops = mint, Humming Swells = amber)
    if (autoDjMixEnabled && barRoles && barRoles.length > 0 && duration > 0 && barDurationSec > 0) {
      for (let b = 0; b < barRoles.length; b++) {
        const role = barRoles[b];
        if (role !== 'drop' && role !== 'breakdown' && role !== 'intro' && role !== 'buildup') {
          continue;
        }
        const tStart = Math.max(0, firstBeatSec + b * barDurationSec);
        const tEnd = Math.min(duration, tStart + barDurationSec);
        if (tEnd <= tStart) continue;
        const x1 = (tStart / duration) * w;
        const x2 = (tEnd / duration) * w;

        if (role === 'drop') {
          ctx.fillStyle = 'rgba(0, 229, 176, 0.72)';
        } else if (role === 'buildup') {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        } else {
          ctx.fillStyle = 'rgba(245, 158, 11, 0.65)';
        }
        ctx.fillRect(x1, h - 3, Math.max(2, x2 - x1 - 1), 3);
      }
    }

    const playheadX = progress * w;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(Math.max(0, Math.min(w - 2, playheadX)), 0, 2, h);
  }, [peaks, currentTime, track, hoverProgress, autoDjMixEnabled, barRoles, firstBeatSec, barDurationSec]);

  // Draw FL Studio-style 4-Lane Pattern Playlist (Beat, Bass Lift, Humming, Drop/FX)
  useEffect(() => {
    const canvas = playlistCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    if (canvas.width !== Math.floor(rect.width * dpr) || canvas.height !== Math.floor(rect.height * dpr)) {
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const w = rect.width;
    const h = rect.height;
    const laneH = h / 4;

    // Horizontal lane dividers
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let l = 1; l < 4; l++) {
      const y = Math.round(l * laneH) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    const duration = track?.duration ?? 0;
    if (!autoDjMixEnabled || !barRoles || barRoles.length === 0 || duration <= 0 || barDurationSec <= 0) {
      return;
    }

    const progress = Math.min(1, currentTime / duration);

    for (let b = 0; b < barRoles.length; b++) {
      const role = barRoles[b];
      const boost = barBassBoosts?.[b] ?? 1.06;
      const tStart = Math.max(0, firstBeatSec + b * barDurationSec);
      const tEnd = Math.min(duration, tStart + barDurationSec);
      if (tEnd <= tStart) continue;

      const x1 = (tStart / duration) * w;
      const bw = Math.max(2, ((tEnd - tStart) / duration) * w - 1.5);
      const isActiveBar = currentTime >= tStart && currentTime < tEnd;

      // Lane 0: BEAT Pattern Block
      if (role !== 'intro') {
        const beatAlpha = role === 'breakdown' ? 0.35 : role === 'drop' ? 0.85 : 0.62;
        ctx.fillStyle = isActiveBar ? 'rgba(0, 229, 176, 0.95)' : `rgba(0, 229, 176, ${beatAlpha})`;
        ctx.fillRect(x1, 3, bw, laneH - 6);
      }

      // Lane 1: BASS+ Lift Block (tall/bright when low bass points are boosted high)
      if (role !== 'intro') {
        const liftNorm = Math.max(0.25, Math.min(1, (boost - 0.98) / 0.38));
        const barHeight = Math.max(4, (laneH - 5) * (0.42 + liftNorm * 0.58));
        const yBass = laneH + (laneH - 2.5) - barHeight;
        ctx.fillStyle =
          boost >= 1.16
            ? isActiveBar
              ? '#38BDF8'
              : 'rgba(56, 189, 248, 0.86)'
            : isActiveBar
            ? '#00E5B0'
            : 'rgba(16, 185, 129, 0.6)';
        ctx.fillRect(x1, yBass, bw, barHeight);
      }

      // Lane 2: HUM Pattern Block (Auto-Humming on low breakdown bars, intro & drop bars)
      if (role === 'breakdown' || role === 'intro' || role === 'drop') {
        const humAlpha = role === 'breakdown' ? 0.9 : role === 'intro' ? 0.78 : 0.56;
        ctx.fillStyle = isActiveBar ? '#FBBF24' : `rgba(245, 158, 11, ${humAlpha})`;
        ctx.fillRect(x1, laneH * 2 + 3, bw, laneH - 6);
      }

      // Lane 3: DROP / FILL Block (Buildup fills & Drop Impacts)
      if (role === 'drop' || role === 'buildup') {
        ctx.fillStyle =
          role === 'drop'
            ? isActiveBar
              ? '#F472B6'
              : 'rgba(244, 114, 182, 0.82)'
            : 'rgba(255, 255, 255, 0.45)';
        ctx.fillRect(x1, laneH * 3 + 3, bw, laneH - 6);
      }
    }

    // Hover preview cursor
    if (hoverProgress !== null) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.fillRect(hoverProgress * w, 0, 1, h);
    }

    // Synchronized playhead line across all 4 FL Studio lanes
    const playheadX = progress * w;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(Math.max(0, Math.min(w - 2, playheadX)), 0, 2, h);
  }, [
    track,
    currentTime,
    hoverProgress,
    autoDjMixEnabled,
    barRoles,
    barBassBoosts,
    firstBeatSec,
    barDurationSec,
  ]);

  const handleWaveformClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!track) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * track.duration);
  };

  const handleWaveformMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!track) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverProgress(ratio);
  };

  const duration = track?.duration ?? 0;
  const remaining = Math.max(0, duration - currentTime);

  return (
    <section
      id="deck"
      aria-label="Auto-Mix Master Deck"
      className="rounded-xl border border-white/[0.08] bg-[#13161B] p-5 sm:p-6"
    >
      {/* Deck header row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-white/[0.06] pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <AudioWaveform className="h-4 w-4 text-[#00E5B0] shrink-0" aria-hidden="true" />
            <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100 truncate">
              {track ? track.name : 'No Audio Track Loaded'}
            </h1>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            {track ? (
              <>
                <span>{track.isDemo ? 'Synthesized Demo Loop' : 'Local Audio File'}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{(track.sampleRate / 1000).toFixed(1)} kHz</span>
                <span aria-hidden="true">·</span>
                <span>{track.numberOfChannels === 2 ? 'Stereo' : 'Mono'}</span>
                {typeof bpm === 'number' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-zinc-300">
                      {autoDjMixEnabled ? `${bpm} BPM Auto DJ ON` : `${bpm} BPM`}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Bass +{bassBoostDb} dB · Treble +{trebleBoostDb} dB
                </span>
                {autoDjMixEnabled && scanSummary && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[#00E5B0]">
                      {scanSummary.beatBarsCount} Beat Bars · {scanSummary.dropBarsCount} Drops · {scanSummary.humZonesCount} Hum Zones
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">320 kbps MP3 Ready</span>
                {isSpeakingTag && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-amber-400">AI Voice Tag Active (Ducking)</span>
                  </>
                )}
              </>
            ) : (
              <span>Upload an MP3 or WAV track, or load the built-in 124 BPM club groove to start mixing.</span>
            )}
          </div>
        </div>

        {/* Timecode readout */}
        <div className="flex items-baseline gap-3 font-mono tabular-nums shrink-0">
          <div className="text-right">
            <div className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
              {formatTimecode(currentTime)}
            </div>
            <div className="text-xs text-zinc-500">
              -{formatTimecode(remaining)} / {formatTimecode(duration)}
            </div>
          </div>
        </div>
      </div>

      {/* Waveform Scrubber + Empty State */}
      <div className="relative mt-4">
        <canvas
          ref={waveformCanvasRef}
          onClick={handleWaveformClick}
          onMouseMove={handleWaveformMove}
          onMouseLeave={() => setHoverProgress(null)}
          aria-label={track ? 'Track waveform scrubber' : 'Empty waveform display'}
          className={`h-24 sm:h-28 w-full rounded-lg bg-[#0B0D10] border border-white/[0.06] ${
            track ? 'cursor-pointer' : 'cursor-default'
          }`}
        />

        {!track && (
          <div className="absolute inset-0 flex flex-wrap items-center justify-center gap-3 px-4">
            <button
              type="button"
              onClick={onUploadClick}
              disabled={isLoadingAudio}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#00E5B0] px-4 py-2 text-sm font-semibold text-[#061410] hover:bg-[#2FFFD0] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{isLoadingAudio ? 'Scanning & Remixing...' : 'Upload Song / Bhajan'}</span>
            </button>
            <button
              type="button"
              onClick={onLoadDemoBeat}
              disabled={isLoadingAudio}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/15 bg-[#1A1E25] px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-[#232830] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 text-[#00E5B0]" aria-hidden="true" />
              <span>Load 124 BPM Demo Beat</span>
            </button>
          </div>
        )}
      </div>

      {/* FL Studio-Style 4-Lane Pattern Playlist Strip (Aligned 1:1 with Song Waveform) */}
      {track && autoDjMixEnabled && barRoles && barRoles.length > 0 && (
        <div className="mt-2.5 rounded-lg border border-white/[0.06] bg-[#0B0D10] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-1.5 px-0.5">
            <div className="font-mono text-zinc-300 font-medium">
              FL Studio Auto-Arrangement
              {detectedKeyLabel ? ` · Key ${detectedKeyLabel}` : ''}
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[2px] bg-[#00E5B0]" aria-hidden="true" />
                DUG BEAT
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[2px] bg-[#38BDF8]" aria-hidden="true" />
                HIGH BASS
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[2px] bg-[#F59E0B]" aria-hidden="true" />
                HUMMING
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[2px] bg-[#F472B6]" aria-hidden="true" />
                DROP / FILL
              </span>
            </div>
          </div>

          <div className="flex items-stretch gap-1.5">
            <div className="w-12 shrink-0 grid grid-rows-4 text-[9px] font-mono text-zinc-500 select-none leading-none">
              <span className="flex items-center">BEAT</span>
              <span className="flex items-center text-sky-400">BASS+</span>
              <span className="flex items-center text-amber-400">HUM</span>
              <span className="flex items-center text-pink-400">DROP</span>
            </div>
            <canvas
              ref={playlistCanvasRef}
              onClick={handleWaveformClick}
              onMouseMove={handleWaveformMove}
              onMouseLeave={() => setHoverProgress(null)}
              aria-label="FL Studio style auto DJ pattern timeline"
              className="h-16 flex-1 rounded border border-white/[0.05] bg-[#080A0D] cursor-pointer"
            />
          </div>
        </div>
      )}

      {/* Transport & Real-Time Spectrum Strip */}
      <div className="mt-4 flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onPlayPause}
            disabled={isLoadingAudio}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#00E5B0] px-5 py-2.5 text-sm font-semibold text-[#061410] hover:bg-[#2FFFD0] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0]"
          >
            {isPlaying ? (
              <>
                <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Pause Auto-Mix</span>
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>Confirm & Play Auto-Mix</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onStop}
            disabled={!track}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-white/10 bg-[#1A1E25] px-4 py-2.5 text-sm font-medium text-zinc-200 hover:bg-[#232830] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>Stop</span>
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            aria-pressed={isLooping}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              isLooping
                ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0]'
                : 'border-white/10 bg-[#1A1E25] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Repeat className="h-4 w-4" aria-hidden="true" />
            <span>{isLooping ? 'Loop On' : 'Loop Off'}</span>
          </button>

          {track && (
            <button
              type="button"
              onClick={onLoadDemoBeat}
              disabled={isLoadingAudio}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-[#1A1E25] px-3.5 py-2.5 text-sm font-medium text-zinc-300 hover:bg-[#232830] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Demo Beat</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
};

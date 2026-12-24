import React from 'react';
import { TrackMetadata, formatTimecode } from '../audio/djAudioEngine';
import { DjVoicePreset } from '../audio/djVoices';
import { REMIX_PRESETS, RemixStyleId } from '../audio/autoDjRemixer';
import { ExportMixResult } from '../audio/mp3Exporter';
import { ExportStage } from './WaveformDeck';
import {
  CheckCircle2,
  Download,
  Loader2,
  Share2,
  Sliders,
} from 'lucide-react';
import { Id3Metadata, stripFileExtension } from '../audio/id3Writer';

interface ExportDownloadPanelProps {
  track: TrackMetadata | null;
  djName: string;
  selectedVoice: DjVoicePreset;
  autoDjMixEnabled: boolean;
  remixStyle: RemixStyleId;
  bpm: number;
  bassBoostDb: number;
  bassFreqHz: number;
  trebleBoostDb: number;
  djEchoLevel?: number;
  sidechainRatio?: number;
  subHarmonicHz?: number;
  limiterThresholdDb?: number;
  autoFades: boolean;
  tagIntervalSec: number;
  includeIntroTag: boolean;
  autoDuck: boolean;
  exportStage: ExportStage;
  exportPercent: number;
  exportResult: ExportMixResult | null;
  exportDownloadUrl?: string | null;
  exportError: string | null;
  canShareFile: boolean;
  onExportMp3: () => void;
  onDownloadAgain: () => void;
  onShareFile: () => void;
  onUploadClick: () => void;
  id3Metadata?: Id3Metadata;
  autoMasterEnabled?: boolean;
  effectiveBassDb?: number;
}

export const ExportDownloadPanel: React.FC<ExportDownloadPanelProps> = ({
  track,
  djName,
  selectedVoice,
  autoDjMixEnabled,
  remixStyle,
  bpm,
  bassBoostDb,
  bassFreqHz,
  trebleBoostDb,
  djEchoLevel = 0.24,
  sidechainRatio = 4,
  subHarmonicHz = 50,
  limiterThresholdDb = -0.1,
  autoFades,
  tagIntervalSec,
  includeIntroTag,
  autoDuck,
  exportStage,
  exportPercent,
  exportResult,
  exportDownloadUrl,
  exportError,
  canShareFile,
  onExportMp3,
  onDownloadAgain,
  onShareFile,
  onUploadClick,
  id3Metadata,
  autoMasterEnabled = true,
  effectiveBassDb,
}) => {
  const isExporting =
    exportStage === 'synthesizing' ||
    exportStage === 'rendering' ||
    exportStage === 'encoding';

  const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  const activePreset = REMIX_PRESETS.find((p) => p.id === remixStyle) ?? REMIX_PRESETS[0];

  const scheduleSummary =
    includeIntroTag && tagIntervalSec > 0
      ? `Intro + every ${tagIntervalSec}s`
      : includeIntroTag
      ? 'Intro Drop (0:01)'
      : tagIntervalSec > 0
      ? `Every ${tagIntervalSec}s`
      : 'Manual';

  return (
    <section
      id="export-mp3"
      aria-label="Final Export and Download"
      className="rounded-xl border border-white/[0.08] bg-[#13161B] p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-white/[0.06] pb-4">
        <div>
          <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-100">
            06. Final Master Export &amp; Download (320kbps MP3)
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Applies your Automatic DJ Mix beat, Bass &amp; Treble EQ, Fades, Studio AI DJ Voice Tag, and ID3v2.3 metadata &amp; cover art into a 320kbps MP3.
          </p>
        </div>

        {track ? (
          <button
            type="button"
            onClick={onExportMp3}
            disabled={isExporting}
            className="inline-flex min-h-[48px] items-center justify-center gap-2.5 rounded-lg bg-[#00E5B0] px-6 py-3 text-sm font-semibold text-[#061410] hover:bg-[#2FFFD0] active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] focus-visible:ring-offset-2 focus-visible:ring-offset-[#13161B]"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span className="font-mono tabular-nums">Rendering {exportPercent}%</span>
              </>
            ) : (
              <>
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Apply Effects & Download 320kbps MP3</span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onUploadClick}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-lg border border-[#00E5B0]/50 bg-[#00E5B0]/10 px-5 py-2.5 text-sm font-semibold text-[#00E5B0] hover:bg-[#00E5B0]/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Upload Song to Enable Export</span>
          </button>
        )}
      </div>

      {/* Applied Mix Settings Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
        <div className="rounded-lg bg-[#0B0D10] border border-white/[0.06] px-4 py-3">
          <div className="text-zinc-500">Audio & Remix Mode</div>
          <div className="mt-1 font-medium text-zinc-100 truncate">
            {autoDjMixEnabled ? activePreset.name : track ? track.name : 'Not loaded'}
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-zinc-400">
            {track
              ? `${formatTimecode(track.duration)} · ${
                  autoDjMixEnabled ? `${bpm} BPM Beat-Synced` : 'Original Groove'
                }`
              : 'MP3 / WAV'}
          </div>
        </div>

        <div className="rounded-lg bg-[#0B0D10] border border-white/[0.06] px-4 py-3">
          <div className="text-zinc-500">Bass Point &amp; Mastering</div>
          <div className="mt-1 font-mono tabular-nums font-semibold text-[#00E5B0]">
            Low-Shelf +{effectiveBassDb ?? bassBoostDb}dB ({bassFreqHz}Hz) · {subHarmonicHz}Hz Sub
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-zinc-400">
            {autoMasterEnabled ? '3-Band Auto-Master · ' : ''}SC {sidechainRatio}:1 · Limiter {limiterThresholdDb.toFixed(1)}dB · Echo {Math.round(djEchoLevel * 200)}%
          </div>
        </div>

        <div className="rounded-lg bg-[#0B0D10] border border-white/[0.06] px-4 py-3">
          <div className="text-zinc-500">Studio AI Voice Tag</div>
          <div className="mt-1 font-medium text-zinc-100 truncate">
            {djName.trim() || 'DJ'}
          </div>
          <div className="mt-0.5 text-zinc-400 truncate">
            {selectedVoice.name}
          </div>
        </div>

        <div className="rounded-lg bg-[#0B0D10] border border-white/[0.06] px-4 py-3">
          <div className="text-zinc-500">ID3 Tags &amp; Format</div>
          <div className="mt-1 font-medium text-zinc-100 truncate">
            {id3Metadata?.enabled
              ? id3Metadata.title.trim() || (track ? stripFileExtension(track.name) : scheduleSummary)
              : scheduleSummary}
          </div>
          <div className="mt-0.5 font-mono tabular-nums text-zinc-400 truncate">
            320 kbps ·{' '}
            {id3Metadata?.enabled
              ? id3Metadata.coverArtDataUrl
                ? 'ID3v2.3 + Cover Art'
                : 'ID3v2.3 Tags'
              : autoDuck
              ? 'Auto-Duck On'
              : 'No Ducking'}
          </div>
        </div>
      </div>

      {/* Progress / Completion / Error Status */}
      {isExporting && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-2 font-medium text-zinc-200">
              <Sliders className="h-3.5 w-3.5 text-[#00E5B0]" aria-hidden="true" />
              <span>
                {exportStage === 'synthesizing'
                  ? 'Step 1/3 · Synthesizing Studio AI DJ Voice Tag...'
                  : exportStage === 'rendering'
                  ? 'Step 2/3 · Mixing Beat-to-Beat DJ Track, Bass, Treble & Fades...'
                  : 'Step 3/3 · Encoding High-Quality 320kbps Stereo MP3...'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-[#00E5B0] font-semibold">
              {exportPercent}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0B0D10] border border-white/[0.06]">
            <div
              className="h-full bg-[#00E5B0] transition-all duration-150"
              style={{ width: `${exportPercent}%` }}
            />
          </div>
        </div>
      )}

      {exportStage === 'complete' && exportResult && (
        <div className="rounded-lg border border-[#00E5B0]/30 bg-[#00E5B0]/10 px-4 py-3.5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              {exportResult.hasCoverArt && id3Metadata?.coverArtDataUrl ? (
                <img
                  src={id3Metadata.coverArtDataUrl}
                  alt={exportResult.id3Title || 'Exported MP3 cover art'}
                  referrerPolicy="no-referrer"
                  className="h-11 w-[78px] rounded-md object-contain bg-[#0B0D10] border border-white/15 shrink-0"
                />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-[#00E5B0] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-zinc-100 truncate">
                  Ready to Save: {exportResult.fileName}
                </div>
                <div className="text-xs text-zinc-300 font-mono tabular-nums mt-0.5">
                  320 kbps Stereo MP3 · {formatMb(exportResult.sizeBytes)} · {exportResult.tagCount}{' '}
                  DJ tag{exportResult.tagCount === 1 ? '' : 's'} mixed
                  {exportResult.autoMasterApplied && exportResult.finalRmsDb !== undefined
                    ? ` · Normalized ${exportResult.finalRmsDb.toFixed(1)} dB RMS`
                    : ''}
                  {exportResult.id3Applied
                    ? ` · ID3v2.3 (${exportResult.id3FrameCount} tags${
                        exportResult.hasCoverArt ? ' + Cover Art' : ''
                      })`
                    : ''}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {exportDownloadUrl ? (
                <a
                  href={exportDownloadUrl}
                  download={exportResult.fileName}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#00E5B0] px-4 py-2 text-xs font-semibold text-[#061410] hover:bg-[#2FFFD0] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download 320kbps MP3</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={onDownloadAgain}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#00E5B0] px-4 py-2 text-xs font-semibold text-[#061410] hover:bg-[#2FFFD0] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save MP3 Again</span>
                </button>
              )}
              {canShareFile && (
                <button
                  type="button"
                  onClick={onShareFile}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#1A1E25] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-[#232830] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Share2 className="h-3.5 w-3.5 text-[#00E5B0]" aria-hidden="true" />
                  <span>Save to Phone / Share</span>
                </button>
              )}
            </div>
          </div>

          {exportDownloadUrl && (
            <div className="pt-1 border-t border-white/[0.08]">
              <audio
                controls
                preload="metadata"
                src={exportDownloadUrl}
                className="w-full h-9 opacity-90"
              />
            </div>
          )}
        </div>
      )}

      {exportStage === 'error' && exportError && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
          <span>{exportError}</span>
          <button
            type="button"
            onClick={onExportMp3}
            className="rounded-md border border-red-400/40 px-3 py-1.5 font-medium text-red-100 hover:bg-red-500/15 cursor-pointer whitespace-nowrap"
          >
            Retry Export
          </button>
        </div>
      )}
    </section>
  );
};

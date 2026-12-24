import React from 'react';
import { REMIX_PRESETS, RemixStyleId } from '../audio/autoDjRemixer';
import { Check, Disc, Loader2, Minus, Plus, Zap } from 'lucide-react';

interface AutoDjMixPanelProps {
  hasTrack: boolean;
  autoDjMixEnabled: boolean;
  isBuildingRemix: boolean;
  remixStyle: RemixStyleId;
  bpm: number;
  beatMixVolume: number;
  autoFades: boolean;
  scanSummary?: {
    dropBarsCount: number;
    humZonesCount: number;
    beatBarsCount: number;
    bassBoostDb?: number;
    trebleBoostDb?: number;
  } | null;
  onToggleAutoDjMix: () => void;
  onSelectRemixStyle: (style: RemixStyleId) => void;
  onBpmChange: (bpm: number) => void;
  onBeatMixVolumeChange: (vol: number) => void;
  onAutoFadesChange: (enabled: boolean) => void;
}

export const AutoDjMixPanel: React.FC<AutoDjMixPanelProps> = ({
  hasTrack,
  autoDjMixEnabled,
  isBuildingRemix,
  remixStyle,
  bpm,
  beatMixVolume,
  autoFades,
  scanSummary,
  onToggleAutoDjMix,
  onSelectRemixStyle,
  onBpmChange,
  onBeatMixVolumeChange,
  onAutoFadesChange,
}) => {
  return (
    <section id="auto-dj-mix" aria-label="Automatic DJ Mix Converter" className="p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-zinc-100">
            02. Full-Auto DJ Scanner & Remix Engine
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Automatically scans pitch, bass density, treble brightness &amp; rhythm to generate a locked club beat &amp; remix.
          </p>
        </div>

        <button
          type="button"
          onClick={onToggleAutoDjMix}
          disabled={isBuildingRemix}
          aria-pressed={autoDjMixEnabled}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] ${
            autoDjMixEnabled
              ? 'bg-[#00E5B0] text-[#061410] hover:bg-[#2FFFD0]'
              : 'border border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0] hover:bg-[#00E5B0]/20'
          }`}
        >
          {isBuildingRemix ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Scanning & Remixing...</span>
            </>
          ) : (
            <>
              <Zap className="h-4 w-4 fill-current" aria-hidden="true" />
              <span>{autoDjMixEnabled ? 'Auto DJ Mix: ACTIVE' : 'Enable Auto DJ Mix'}</span>
            </>
          )}
        </button>
      </div>

      {/* 4 DJ Remix Style Templates */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
          <span className="font-medium text-zinc-300">Auto-Selected DJ Setup Profile</span>
          <span className="font-mono tabular-nums text-zinc-400">
            {hasTrack
              ? autoDjMixEnabled && scanSummary
                ? `${bpm} BPM · ${scanSummary.beatBarsCount} Beat Bars · Bass +${scanSummary.bassBoostDb ?? 20}dB · Treble +${scanSummary.trebleBoostDb ?? 5}dB`
                : `Detected Tempo: ${bpm} BPM`
              : 'Upload any song — auto-scans & converts immediately'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {REMIX_PRESETS.map((preset) => {
            const isSelected = preset.id === remixStyle;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectRemixStyle(preset.id)}
                aria-pressed={isSelected}
                className={`flex items-start justify-between gap-2.5 rounded-lg border px-3.5 py-2.5 min-h-[58px] text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] ${
                  isSelected
                    ? 'border-[#00E5B0] bg-[#00E5B0]/10'
                    : 'border-white/10 bg-[#0B0D10]/70 hover:border-white/25'
                }`}
              >
                <div className="min-w-0">
                  <div
                    className={`text-xs font-semibold truncate ${
                      isSelected ? 'text-[#00E5B0]' : 'text-zinc-100'
                    }`}
                  >
                    {preset.name}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                    {preset.tagline}
                  </div>
                </div>
                {isSelected && (
                  <Check className="h-3.5 w-3.5 text-[#00E5B0] shrink-0 mt-0.5" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tempo Fine-Tune + Beat Mix Volume + Auto Fades */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 items-end pt-1">
        <div>
          <div className="flex items-center justify-between text-xs mb-2">
            <label htmlFor="beatMixRange" className="inline-flex items-center gap-1.5 font-medium text-zinc-300">
              <Disc className="h-3.5 w-3.5 text-[#00E5B0]" aria-hidden="true" />
              <span>DJ Beat & Drop Level</span>
            </label>
            <span className="font-mono tabular-nums text-[#00E5B0] font-semibold">
              {Math.round(beatMixVolume * 100)}%
            </span>
          </div>
          <input
            id="beatMixRange"
            type="range"
            min={0.2}
            max={1}
            step={0.01}
            value={beatMixVolume}
            onChange={(e) => onBeatMixVolumeChange(parseFloat(e.target.value))}
            className="studio-fader w-full"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-zinc-400 mr-1">BPM:</span>
            <button
              type="button"
              onClick={() => onBpmChange(Math.max(80, bpm - 1))}
              aria-label="Decrease BPM"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-white/10 bg-[#0B0D10] text-zinc-300 hover:border-[#00E5B0]/50 cursor-pointer"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span className="min-w-[54px] text-center font-mono text-xs font-semibold tabular-nums text-zinc-100">
              {bpm}
            </span>
            <button
              type="button"
              onClick={() => onBpmChange(Math.min(165, bpm + 1))}
              aria-label="Increase BPM"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-white/10 bg-[#0B0D10] text-zinc-300 hover:border-[#00E5B0]/50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none min-h-[36px]">
            <input
              type="checkbox"
              checked={autoFades}
              onChange={(e) => onAutoFadesChange(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-[#0B0D10] accent-[#00E5B0] cursor-pointer"
            />
            <span>Auto Fade In/Out</span>
          </label>
        </div>
      </div>
    </section>
  );
};

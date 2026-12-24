import React from 'react';
import { MasteringProfile } from '../audio/autoMastering';
import { RefreshCw, ShieldCheck } from 'lucide-react';

interface AutoMasteringRackProps {
  enabled: boolean;
  profile: MasteringProfile | null;
  requestedBassDb: number;
  hasTrack: boolean;
  onToggleEnabled: () => void;
  onReanalyze: () => void;
}

export const AutoMasteringRack: React.FC<AutoMasteringRackProps> = ({
  enabled,
  profile,
  requestedBassDb,
  hasTrack,
  onToggleEnabled,
  onReanalyze,
}) => {
  const isBassCapped = Boolean(enabled && profile && requestedBassDb > profile.maxSafeBassDb);
  const effectiveBassDb =
    enabled && profile ? Math.min(requestedBassDb, profile.maxSafeBassDb) : requestedBassDb;

  const formatSignedDb = (val: number) => `${val >= 0 ? '+' : ''}${val.toFixed(1)} dB`;

  const bands = profile
    ? [
        { label: 'Low <150Hz', pct: Math.round(profile.bandRatios.low * 100) },
        { label: 'Mud 150–450', pct: Math.round(profile.bandRatios.lowMid * 100) },
        { label: 'Vocal 450–3.8k', pct: Math.round(profile.bandRatios.vocal * 100) },
        { label: 'High >3.8k', pct: Math.round(profile.bandRatios.high * 100) },
      ]
    : [];

  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#0B0D10]/90 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck
            className={`h-3.5 w-3.5 shrink-0 ${enabled ? 'text-[#00E5B0]' : 'text-zinc-500'}`}
            aria-hidden="true"
          />
          <span className="font-medium text-zinc-200 truncate">
            Auto-Mastering, Dynamic EQ &amp; 3-Band Normalization
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasTrack && (
            <button
              type="button"
              onClick={onReanalyze}
              className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#13161B] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-[#00E5B0]/50 hover:text-[#00E5B0] transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Re-Analyze</span>
            </button>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={onToggleEnabled}
            className={`rounded border px-2.5 py-1 text-[11px] font-mono transition-colors cursor-pointer whitespace-nowrap ${
              enabled
                ? 'border-[#00E5B0]/50 bg-[#00E5B0]/10 text-[#00E5B0] font-semibold'
                : 'border-white/10 bg-[#13161B] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Auto-Master: {enabled ? 'ON' : 'OFF'}
          </button>
        </div>
      </div>

      {!profile ? (
        <p className="text-[11px] text-zinc-500">
          Upload a track to analyze peak volume, loudness (RMS), and frequency distribution before applying bass, vocal EQ, multiband compression, and normalization.
        </p>
      ) : (
        <div className={`space-y-3 transition-opacity ${enabled ? 'opacity-100' : 'opacity-50'}`}>
          {/* Pre-Effect Measurement & Auto-Calculated Adjustments */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
            <div className="rounded border border-white/[0.05] bg-[#13161B] px-2.5 py-2">
              <div className="text-zinc-500">Peak → Trim</div>
              <div className="mt-0.5 font-mono tabular-nums font-semibold text-zinc-100">
                {profile.peakDb.toFixed(1)} → {formatSignedDb(profile.inputTrimDb)}
              </div>
            </div>

            <div className="rounded border border-white/[0.05] bg-[#13161B] px-2.5 py-2">
              <div className="text-zinc-500">RMS → Target</div>
              <div className="mt-0.5 font-mono tabular-nums font-semibold text-[#00E5B0]">
                {profile.rmsDb.toFixed(1)} → {profile.targetMasterRmsDb.toFixed(1)} dB
              </div>
            </div>

            <div className="rounded border border-white/[0.05] bg-[#13161B] px-2.5 py-2">
              <div className="text-zinc-500">Safe Bass Cap</div>
              <div
                className={`mt-0.5 font-mono tabular-nums font-semibold ${
                  isBassCapped ? 'text-amber-400' : 'text-zinc-100'
                }`}
              >
                +{effectiveBassDb} / max +{profile.maxSafeBassDb} dB
              </div>
            </div>

            <div className="rounded border border-white/[0.05] bg-[#13161B] px-2.5 py-2">
              <div className="text-zinc-500">Vocal / Mud EQ</div>
              <div className="mt-0.5 font-mono tabular-nums font-semibold text-zinc-100">
                +{profile.vocalClarityDb.toFixed(1)} / {profile.mudCutDb.toFixed(1)} dB
              </div>
            </div>
          </div>

          {/* 4-Band Frequency Distribution */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Analyzed Frequency Distribution (pre-EQ)</span>
              <span className="font-mono tabular-nums text-zinc-500">
                Crest {profile.crestFactorDb.toFixed(1)} dB
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {bands.map((band) => (
                <div key={band.label} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">{band.label}</span>
                    <span className="font-mono tabular-nums text-zinc-200">{band.pct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full bg-[#00E5B0]/80"
                      style={{ width: `${Math.min(100, Math.max(4, band.pct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Multiband Compression Strip */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/[0.06] pt-2 text-[11px] font-mono tabular-nums text-zinc-400">
            <span>
              Low {profile.multiband.low.threshold}dB ({profile.multiband.low.ratio}:1)
            </span>
            <span>
              Mid {profile.multiband.mid.threshold}dB ({profile.multiband.mid.ratio}:1)
            </span>
            <span>
              High {profile.multiband.high.threshold}dB ({profile.multiband.high.ratio}:1)
            </span>
            <span className="text-[#00E5B0]">
              Ceiling {profile.limiterCeilingDb.toFixed(1)} dB
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

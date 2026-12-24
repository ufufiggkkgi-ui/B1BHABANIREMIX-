import React from 'react';
import { HUM_PADS, HumPadType } from '../audio/djAudioEngine';
import { Disc3, Volume2 } from 'lucide-react';

interface LiveHummingPadsProps {
  activePads: Record<HumPadType, boolean>;
  padVolume: number;
  sustainMode: 'short' | 'standard' | 'long';
  onTriggerPad: (padId: HumPadType) => void;
  onPadVolumeChange: (vol: number) => void;
  onSustainModeChange: (mode: 'short' | 'standard' | 'long') => void;
}

export const LiveHummingPads: React.FC<LiveHummingPadsProps> = ({
  activePads,
  padVolume,
  sustainMode,
  onTriggerPad,
  onPadVolumeChange,
  onSustainModeChange,
}) => {
  return (
    <section
      id="live-pads"
      aria-label="Live Humming Pads"
      className="h-full rounded-xl border border-white/[0.08] bg-[#13161B] p-5 sm:p-6 flex flex-col justify-between"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
          <div>
            <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-100">
              Live Humming Pads
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Tap pads or press keys 1–4 to layer synthesized bass hums over your mix.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0B0D10] p-1 border border-white/[0.06]">
            {(['short', 'standard', 'long'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onSustainModeChange(mode)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer whitespace-nowrap ${
                  sustainMode === mode
                    ? 'bg-[#232830] text-[#00E5B0]'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        {/* 2x2 Tactile Pad Grid */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {HUM_PADS.map((pad) => {
            const isActive = activePads[pad.id];
            return (
              <button
                key={pad.id}
                type="button"
                onPointerDown={() => onTriggerPad(pad.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onTriggerPad(pad.id);
                  }
                }}
                aria-pressed={isActive}
                className={`group relative flex flex-col justify-between rounded-xl border p-4 sm:p-5 min-h-[124px] text-left select-none transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] ${
                  isActive
                    ? 'border-[#00E5B0] bg-[#00E5B0]/12 scale-[0.98]'
                    : 'border-white/[0.1] bg-[#1A1E25] hover:border-[#00E5B0]/50 hover:bg-[#1F242D]'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span
                    className={`font-mono text-xs font-medium tabular-nums ${
                      isActive ? 'text-[#00E5B0]' : 'text-zinc-500 group-hover:text-zinc-300'
                    }`}
                  >
                    Key {pad.shortcut}
                  </span>
                  <Disc3
                    className={`h-4 w-4 transition-transform duration-300 ${
                      isActive ? 'text-[#00E5B0] rotate-45' : 'text-zinc-500'
                    }`}
                    aria-hidden="true"
                  />
                </div>

                <div className="mt-5">
                  <div className="font-display text-base font-semibold text-zinc-100">
                    {pad.label}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-zinc-400 tabular-nums">
                    {pad.spec}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Pad Master Output Fader */}
      <div className="mt-6 border-t border-white/[0.06] pt-4">
        <div className="flex items-center justify-between text-xs mb-2">
          <label htmlFor="padVolumeRange" className="inline-flex items-center gap-2 font-medium text-zinc-300">
            <Volume2 className="h-4 w-4 text-[#00E5B0]" aria-hidden="true" />
            <span>Pad Synth Level</span>
          </label>
          <span className="font-mono tabular-nums text-zinc-300">
            {Math.round(padVolume * 100)}%
          </span>
        </div>
        <input
          id="padVolumeRange"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={padVolume}
          onChange={(e) => onPadVolumeChange(parseFloat(e.target.value))}
          className="studio-fader w-full"
        />
      </div>
    </section>
  );
};

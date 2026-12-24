import React from 'react';
import { DJ_VOICES, VoiceGender } from '../audio/djVoices';
import { VOICE_FX_PRESETS, VoiceFxId } from '../audio/voiceFxProcessor';
import { Check, Loader2, Megaphone, Play, Sparkles, Volume2 } from 'lucide-react';

export type TagDeliveryMode = 'exact' | 'setup';

interface VoiceTagPanelProps {
  djName: string;
  selectedVoiceId: string;
  voiceGender: VoiceGender;
  voiceFx: VoiceFxId;
  tagDeliveryMode: TagDeliveryMode;
  tagIntervalSec: number;
  includeIntroTag: boolean;
  autoDuck: boolean;
  trialLoadingVoiceId: string | null;
  trialPlayingVoiceId: string | null;
  isSynthesizingVoice: boolean;
  isSpeakingTag: boolean;
  cachedVoiceIds: Set<string>;
  voiceError: string | null;
  voiceNoticeTone?: 'warning' | 'error';
  lastTagTime: string | null;
  onDjNameChange: (name: string) => void;
  onGenderChange: (gender: VoiceGender) => void;
  onSelectVoice: (voiceId: string) => void;
  onVoiceFxChange: (fxId: VoiceFxId) => void;
  onTrialVoice: (voiceId: string) => void;
  onDeliveryModeChange: (mode: TagDeliveryMode) => void;
  onDropTag: () => void;
  onIntervalChange: (sec: number) => void;
  onIncludeIntroChange: (include: boolean) => void;
  onAutoDuckChange: (duck: boolean) => void;
}

export const VoiceTagPanel: React.FC<VoiceTagPanelProps> = ({
  djName,
  selectedVoiceId,
  voiceGender,
  voiceFx,
  tagDeliveryMode,
  tagIntervalSec,
  includeIntroTag,
  autoDuck,
  trialLoadingVoiceId,
  trialPlayingVoiceId,
  isSynthesizingVoice,
  isSpeakingTag,
  cachedVoiceIds,
  voiceError,
  voiceNoticeTone = 'error',
  lastTagTime,
  onDjNameChange,
  onGenderChange,
  onSelectVoice,
  onVoiceFxChange,
  onTrialVoice,
  onDeliveryModeChange,
  onDropTag,
  onIntervalChange,
  onIncludeIntroChange,
  onAutoDuckChange,
}) => {
  const visibleVoices = DJ_VOICES.filter((v) => v.gender === voiceGender);
  const maleCount = DJ_VOICES.filter((v) => v.gender === 'male').length;
  const femaleCount = DJ_VOICES.filter((v) => v.gender === 'female').length;
  const activeFx = VOICE_FX_PRESETS.find((f) => f.id === voiceFx) ?? VOICE_FX_PRESETS[0];

  return (
    <section id="voice-tag" aria-label="DJ Voice Tagging" className="p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-zinc-100">
            03. DJ Setup Studio Voice Bank & Voice FX
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            5 Male & 5 Female DJ voices with Club Echo, Bass Boom, Radio Megaphone & Laser Drop FX.
          </p>
        </div>
        <button
          type="button"
          onClick={onDropTag}
          disabled={isSynthesizingVoice}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#00E5B0]/40 bg-[#00E5B0]/10 px-4 py-2 text-xs font-semibold text-[#00E5B0] hover:bg-[#00E5B0]/20 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
        >
          {isSynthesizingVoice ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Generating Voice...</span>
            </>
          ) : isSpeakingTag ? (
            <>
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Playing Tag...</span>
            </>
          ) : (
            <>
              <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Drop Selected Tag</span>
            </>
          )}
        </button>
      </div>

      {/* DJ Name Tag Input + Delivery Style */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="djName" className="block text-xs font-medium text-zinc-300 mb-1.5">
            DJ Name Tag
          </label>
          <input
            id="djName"
            type="text"
            value={djName}
            maxLength={90}
            onChange={(e) => onDjNameChange(e.target.value)}
            placeholder="e.g. DJ Bhabani Remix"
            className="w-full min-h-[44px] rounded-lg border border-white/10 bg-[#0B0D10] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#00E5B0] focus:outline-none focus:ring-1 focus:ring-[#00E5B0]"
          />
        </div>

        <div>
          <span className="block text-xs font-medium text-zinc-300 mb-1.5">
            DJ Setup Delivery Style
          </span>
          <div
            role="radiogroup"
            aria-label="DJ Setup Delivery Style"
            className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#0B0D10] p-1 border border-white/10 min-h-[44px]"
          >
            <button
              type="button"
              role="radio"
              aria-checked={tagDeliveryMode === 'exact'}
              onClick={() => onDeliveryModeChange('exact')}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                tagDeliveryMode === 'exact'
                  ? 'bg-[#232830] text-[#00E5B0]'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Exact Name
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={tagDeliveryMode === 'setup'}
              onClick={() => onDeliveryModeChange('setup')}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                tagDeliveryMode === 'setup'
                  ? 'bg-[#232830] text-[#00E5B0]'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              DJ Setup Intro
            </button>
          </div>
        </div>
      </div>

      {/* DJ Voice Effect Selector */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
            <Sparkles className="h-3.5 w-3.5 text-[#00E5B0]" aria-hidden="true" />
            <span>DJ Voice Effect</span>
          </span>
          <span className="text-[11px] text-zinc-400">{activeFx.tagline}</span>
        </div>
        <div
          role="radiogroup"
          aria-label="DJ Voice Effect"
          className="grid grid-cols-2 sm:grid-cols-5 gap-1.5"
        >
          {VOICE_FX_PRESETS.map((fx) => {
            const isSelected = fx.id === voiceFx;
            return (
              <button
                key={fx.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => onVoiceFxChange(fx.id)}
                className={`min-h-[38px] rounded-lg border px-2.5 py-2 text-[11px] font-semibold transition-colors cursor-pointer text-center ${
                  isSelected
                    ? 'border-[#00E5B0] bg-[#00E5B0]/15 text-[#00E5B0]'
                    : 'border-white/10 bg-[#0B0D10]/70 text-zinc-300 hover:border-white/25 hover:text-zinc-100'
                }`}
              >
                {fx.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Male / Female DJ Category Switch */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="DJ Voice Category"
            className="grid grid-cols-2 gap-1.5 rounded-lg bg-[#0B0D10] p-1 border border-white/10 min-h-[44px] w-full sm:w-auto sm:min-w-[260px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={voiceGender === 'male'}
              onClick={() => onGenderChange('male')}
              className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                voiceGender === 'male'
                  ? 'bg-[#232830] text-[#00E5B0]'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Male DJ ({maleCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={voiceGender === 'female'}
              onClick={() => onGenderChange('female')}
              className={`rounded-md px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                voiceGender === 'female'
                  ? 'bg-[#232830] text-[#00E5B0]'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Female DJ ({femaleCount})
            </button>
          </div>

          <span className="text-xs text-zinc-500">
            Tap Trial on any of the 5 voices to hear it live
          </span>
        </div>

        {/* Voice Cards with built-in Trial Button */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {visibleVoices.map((voice) => {
            const isSelected = voice.id === selectedVoiceId;
            const isLoadingTrial = trialLoadingVoiceId === voice.id;
            const isPlayingTrial = trialPlayingVoiceId === voice.id;
            const isCached = cachedVoiceIds.has(voice.id);

            return (
              <div
                key={voice.id}
                className={`flex items-center justify-between gap-2.5 rounded-lg border px-3.5 py-2.5 min-h-[60px] transition-all ${
                  isSelected
                    ? 'border-[#00E5B0] bg-[#00E5B0]/10'
                    : 'border-white/10 bg-[#0B0D10]/70 hover:border-white/25'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectVoice(voice.id)}
                  aria-pressed={isSelected}
                  className="flex-1 min-w-0 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00E5B0] rounded"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`text-xs font-semibold truncate ${
                        isSelected ? 'text-[#00E5B0]' : 'text-zinc-100'
                      }`}
                    >
                      {voice.name}
                    </span>
                    {isSelected && (
                      <Check
                        className="h-3.5 w-3.5 text-[#00E5B0] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                    {voice.tagline}
                    {isCached ? ' · Cached' : ''}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onTrialVoice(voice.id)}
                  disabled={isLoadingTrial}
                  aria-label={`Trial ${voice.name}`}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer shrink-0 whitespace-nowrap disabled:opacity-60 ${
                    isPlayingTrial
                      ? 'border-[#00E5B0] bg-[#00E5B0] text-[#061410]'
                      : 'border-white/15 bg-[#1A1E25] text-zinc-200 hover:border-[#00E5B0]/60 hover:text-[#00E5B0]'
                  }`}
                >
                  {isLoadingTrial ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Loading</span>
                    </>
                  ) : isPlayingTrial ? (
                    <>
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Playing</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span>Trial</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {voiceError && (
          <div
            role={voiceNoticeTone === 'warning' ? 'status' : 'alert'}
            className={`rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${
              voiceNoticeTone === 'warning'
                ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                : 'border-red-500/30 bg-red-500/10 text-red-200'
            }`}
          >
            {voiceError}
          </div>
        )}
      </div>

      {/* Auto-Drop Interval & Export Mix Settings */}
      <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-zinc-400">Auto-Drop Every:</span>
          <div className="flex items-center gap-1 rounded-lg bg-[#0B0D10] p-1 border border-white/[0.06]">
            {[
              { label: '15s', val: 15 },
              { label: '30s', val: 30 },
              { label: '60s', val: 60 },
              { label: 'Manual', val: 0 },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => onIntervalChange(opt.val)}
                className={`px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-md transition-colors cursor-pointer ${
                  tagIntervalSec === opt.val
                    ? 'bg-[#232830] text-[#00E5B0]'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none min-h-[36px]">
            <input
              type="checkbox"
              checked={includeIntroTag}
              onChange={(e) => onIncludeIntroChange(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-[#0B0D10] accent-[#00E5B0] cursor-pointer"
            />
            <span>Intro Drop (0:01)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none min-h-[36px]">
            <input
              type="checkbox"
              checked={autoDuck}
              onChange={(e) => onAutoDuckChange(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-[#0B0D10] accent-[#00E5B0] cursor-pointer"
            />
            <span>Duck Music During Tag</span>
          </label>
        </div>
      </div>

      {lastTagTime && (
        <div className="text-xs text-zinc-500 font-mono tabular-nums">
          Last DJ voice drop played at {lastTagTime} ({activeFx.name})
        </div>
      )}
    </section>
  );
};


import React, { useEffect, useRef, useState } from 'react';
import { DjAudioEngine } from '../audio/djAudioEngine';
import { Activity } from 'lucide-react';

type VisualizerMode = 'bars' | 'peak' | 'wave';

interface FrequencyVisualizerProps {
  engine: DjAudioEngine;
  isPlaying: boolean;
  bassBoostDb: number;
  bassFreqHz: number;
}

export const FrequencyVisualizer: React.FC<FrequencyVisualizerProps> = ({
  engine,
  isPlaying,
  bassBoostDb,
  bassFreqHz,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<VisualizerMode>('bars');

  useEffect(() => {
    let rafId = 0;
    const freqData = new Uint8Array(new ArrayBuffer(256));
    const timeData = new Uint8Array(new ArrayBuffer(512));
    const peakHold = new Float32Array(96);
    const smoothedBars = new Float32Array(96);

    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = window.requestAnimationFrame(draw);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(1, Math.floor(rect.width * dpr));
      const targetH = Math.max(1, Math.floor(rect.height * dpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = rect.width;
      const h = rect.height;

      ctx.clearRect(0, 0, w, h);

      // Subtle studio dB reference gridlines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      for (const ratio of [0.25, 0.5, 0.75]) {
        const y = Math.round(h * ratio) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      if (mode === 'wave') {
        const hasTime = engine.getTimeDomainData(timeData);
        const len = timeData.length;

        ctx.beginPath();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#00E5B0';

        for (let i = 0; i < len; i++) {
          const v = hasTime ? timeData[i] / 128.0 : 1.0;
          const x = (i / (len - 1)) * w;
          const y = (v * h) / 2;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();

        // Subtle fill under wave
        ctx.lineTo(w, h / 2);
        ctx.lineTo(0, h / 2);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, 'rgba(0, 229, 176, 0.14)');
        grad.addColorStop(0.5, 'rgba(0, 229, 176, 0.03)');
        grad.addColorStop(1, 'rgba(0, 229, 176, 0.14)');
        ctx.fillStyle = grad;
        ctx.fill();
      } else {
        const hasFreq = engine.getFrequencyData(freqData);
        const barCount = mode === 'peak' ? 84 : 56;
        const gap = mode === 'peak' ? 2 : 3;
        const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);

        for (let i = 0; i < barCount; i++) {
          // Logarithmic-leaning mapping so sub-bass & mid frequencies get clear visual spread
          const normIdx = i / barCount;
          const binFloat = Math.pow(normIdx, 1.45) * 190;
          const binLow = Math.floor(binFloat);
          const binHigh = Math.min(255, binLow + 1);
          const rawVal = hasFreq
            ? (freqData[binLow] + freqData[binHigh]) / (2 * 255)
            : 0;

          // Smooth attack & natural decay
          const prev = smoothedBars[i];
          const val = rawVal > prev ? rawVal : prev * 0.84 + rawVal * 0.16;
          smoothedBars[i] = val;

          // Peak hold cap tracking
          if (val >= peakHold[i]) {
            peakHold[i] = val;
          } else {
            peakHold[i] = Math.max(0, peakHold[i] - (mode === 'peak' ? 0.0045 : 0.009));
          }

          const barH = Math.max(2, val * (h - 10));
          const x = i * (barW + gap);
          const y = h - barH;

          // Highlight sub-bass zone warmly when pushed hard, otherwise clean mint-teal gradient
          const isSubBassBand = i < Math.floor(barCount * 0.18);
          if (val > 0.03) {
            const barGrad = ctx.createLinearGradient(0, y, 0, h);
            if (isSubBassBand && bassBoostDb >= 14 && val > 0.65) {
              barGrad.addColorStop(0, '#F59E0B');
              barGrad.addColorStop(0.45, '#00E5B0');
              barGrad.addColorStop(1, 'rgba(0, 229, 176, 0.35)');
            } else {
              barGrad.addColorStop(0, '#2FFFD0');
              barGrad.addColorStop(0.4, '#00E5B0');
              barGrad.addColorStop(1, 'rgba(0, 229, 176, 0.28)');
            }
            ctx.fillStyle = barGrad;
          } else {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
          }

          ctx.fillRect(x, y, barW, barH);

          // Draw peak-hold cap
          if (peakHold[i] > 0.04) {
            const capY = Math.max(2, h - peakHold[i] * (h - 10) - 3);
            ctx.fillStyle = peakHold[i] > 0.85 ? '#F59E0B' : '#E4E4E7';
            ctx.fillRect(x, capY, barW, 2);
          }
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [engine, mode, bassBoostDb]);

  return (
    <section
      id="visualizer"
      aria-label="Real-Time Frequency Visualizer"
      className="rounded-xl border border-white/[0.08] bg-[#13161B] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Activity className="h-4 w-4 text-[#00E5B0] shrink-0" aria-hidden="true" />
          <h2 className="font-display text-sm sm:text-base font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
            Real-Time Frequency Analyzer
          </h2>
          <span className="hidden sm:inline text-xs text-zinc-500 font-mono tabular-nums whitespace-nowrap">
            · {isPlaying ? 'Live Signal' : 'Standby / Pad Ready'} · {bassFreqHz} Hz Shelf (+{bassBoostDb} dB)
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Visualizer display mode"
          className="flex items-center gap-1 rounded-lg bg-[#0B0D10] p-1 border border-white/[0.06]"
        >
          {(
            [
              { id: 'bars', label: 'Spectrum' },
              { id: 'peak', label: 'RTA Peak' },
              { id: 'wave', label: 'Oscilloscope' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => setMode(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === item.id
                  ? 'bg-[#232830] text-[#00E5B0]'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <canvas
        ref={canvasRef}
        aria-label="Live audio frequency spectrum visualizer"
        className="h-28 sm:h-36 w-full rounded-lg bg-[#0B0D10] border border-white/[0.06]"
      />

      {mode !== 'wave' && (
        <div className="mt-2 flex items-center justify-between text-[11px] font-mono tabular-nums text-zinc-500 px-1">
          <span>40 Hz Sub</span>
          <span>120 Hz Bass</span>
          <span>500 Hz Low-Mid</span>
          <span>2 kHz Presence</span>
          <span>12 kHz Air</span>
        </div>
      )}
    </section>
  );
};

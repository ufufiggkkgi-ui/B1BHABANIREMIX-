import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';
import { DJ_VOICES } from './src/audio/djVoices.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface CachedVoiceAudio {
  audioBase64: string;
  mimeType: string;
}

const MAX_VOICE_CACHE_ENTRIES = 120;
const ttsCache = new Map<string, CachedVoiceAudio>();
const ttsInFlight = new Map<string, Promise<CachedVoiceAudio>>();
const modelCooldownUntil = new Map<string, number>();

const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;

function setCachedVoice(key: string, value: CachedVoiceAudio): void {
  if (ttsCache.has(key)) {
    ttsCache.delete(key);
  } else if (ttsCache.size >= MAX_VOICE_CACHE_ENTRIES) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) ttsCache.delete(oldestKey);
  }
  ttsCache.set(key, value);
}

function parseErrorStatusAndRetry(err: unknown): {
  isQuota: boolean;
  retryAfterSec: number;
  rawMessage: string;
} {
  const errObj = err as { status?: number; code?: number; message?: string } | null;
  const rawMessage =
    err instanceof Error ? err.message : typeof err === 'string' ? err : 'TTS synthesis error';

  const isQuota =
    errObj?.status === 429 ||
    errObj?.code === 429 ||
    rawMessage.includes('429') ||
    rawMessage.includes('RESOURCE_EXHAUSTED') ||
    rawMessage.toLowerCase().includes('quota');

  let retryAfterSec = 300;
  const retryMatch = rawMessage.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (retryMatch) {
    retryAfterSec = Math.max(30, Number(retryMatch[1]));
  } else {
    const hmsMatch = rawMessage.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+)/i);
    if (hmsMatch) {
      const h = Number(hmsMatch[1] || 0);
      const m = Number(hmsMatch[2] || 0);
      const s = Number(hmsMatch[3] || 0);
      const total = h * 3600 + m * 60 + s;
      if (total > 0) retryAfterSec = total;
    }
  }

  return { isQuota, retryAfterSec, rawMessage };
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion: 'v1beta',
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/dj-voice', async (req, res) => {
    try {
      const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const voiceId = typeof req.body?.voiceId === 'string' ? req.body.voiceId : 'male-charon';

      if (!rawText) {
        res.status(400).json({ code: 'INVALID_INPUT', error: 'Please enter a DJ Name Tag first.' });
        return;
      }

      if (rawText.length > 120) {
        res
          .status(400)
          .json({ code: 'INVALID_INPUT', error: 'DJ Name Tag must be 120 characters or less.' });
        return;
      }

      const preset = DJ_VOICES.find((v) => v.id === voiceId) ?? DJ_VOICES[0];
      const cacheKey = `${preset.id}::${rawText.toLowerCase()}`;

      const cached = ttsCache.get(cacheKey);
      if (cached) {
        res.json({
          audioBase64: cached.audioBase64,
          mimeType: cached.mimeType,
          voiceId: preset.id,
          voiceName: preset.name,
          cached: true,
        });
        return;
      }

      const ai = getAiClient();
      if (!ai) {
        res.status(503).json({
          code: 'NO_API_KEY',
          error:
            'Cloud Studio AI voice key is not configured in Settings > Secrets. Playing live browser DJ preview.',
        });
        return;
      }

      let inFlight = ttsInFlight.get(cacheKey);
      if (!inFlight) {
        inFlight = (async () => {
          const requestBody = {
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: rawText,
                    speechMetadata: {
                      style: preset.stylePrompt,
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: preset.prebuiltVoice,
                  },
                },
              },
            },
          };

          const now = Date.now();
          const availableModels = TTS_MODELS.filter(
            (model) => (modelCooldownUntil.get(model) ?? 0) <= now
          );

          if (availableModels.length === 0) {
            const earliestWaitSec = Math.max(
              30,
              Math.ceil(
                (Math.min(...TTS_MODELS.map((m) => modelCooldownUntil.get(m) ?? now)) - now) / 1000
              )
            );
            const quotaErr = new Error('QUOTA_COOLDOWN') as Error & {
              isQuota?: boolean;
              retryAfterSec?: number;
            };
            quotaErr.isQuota = true;
            quotaErr.retryAfterSec = earliestWaitSec;
            throw quotaErr;
          }

          let lastErr: unknown = null;
          let maxRetryAfterSec = 300;
          let sawQuota = false;

          for (const model of availableModels) {
            try {
              const response = await ai.models.generateContent({
                model,
                ...requestBody,
              });
              const part = response.candidates?.[0]?.content?.parts?.[0];
              const audioBase64 = part?.inlineData?.data;
              const mimeType = part?.inlineData?.mimeType || 'audio/wav';
              if (!audioBase64) {
                throw new Error('Empty audio returned from Studio TTS.');
              }
              const result = { audioBase64, mimeType };
              setCachedVoice(cacheKey, result);
              return result;
            } catch (modelErr) {
              lastErr = modelErr;
              const parsed = parseErrorStatusAndRetry(modelErr);
              if (parsed.isQuota) {
                sawQuota = true;
                maxRetryAfterSec = Math.max(maxRetryAfterSec, parsed.retryAfterSec);
                // Cap local cooldown at 10 minutes so key updates in Settings take effect quickly
                const cooldownMs = Math.min(parsed.retryAfterSec * 1000, 10 * 60 * 1000);
                modelCooldownUntil.set(model, Date.now() + cooldownMs);
                console.warn(
                  `[TTS] Model ${model} hit 429 quota limit (cooldown ${Math.round(cooldownMs / 1000)}s).`
                );
              } else {
                console.warn(`[TTS] Model ${model} failed:`, parsed.rawMessage);
              }
            }
          }

          if (sawQuota) {
            const quotaErr = new Error('QUOTA_EXCEEDED') as Error & {
              isQuota?: boolean;
              retryAfterSec?: number;
            };
            quotaErr.isQuota = true;
            quotaErr.retryAfterSec = maxRetryAfterSec;
            throw quotaErr;
          }

          throw lastErr instanceof Error ? lastErr : new Error('Failed to synthesize studio DJ voice.');
        })();

        ttsInFlight.set(cacheKey, inFlight);
        inFlight.finally(() => {
          ttsInFlight.delete(cacheKey);
        });
      }

      const audio = await inFlight;
      res.json({
        audioBase64: audio.audioBase64,
        mimeType: audio.mimeType,
        voiceId: preset.id,
        voiceName: preset.name,
      });
    } catch (err) {
      const typedErr = err as Error & { isQuota?: boolean; retryAfterSec?: number };
      const parsed = parseErrorStatusAndRetry(err);
      if (typedErr?.isQuota || parsed.isQuota) {
        const retrySec = typedErr?.retryAfterSec ?? parsed.retryAfterSec;
        res.status(429).json({
          code: 'QUOTA_EXCEEDED',
          retryAfterSec: retrySec,
          error:
            'Cloud Studio AI voice Free Tier daily limit reached (10/day). Live browser DJ audition is playing instead — select a billing-enabled API key in Settings > Secrets for higher cloud voice limits.',
        });
        return;
      }

      console.error('TTS error:', parsed.rawMessage);
      res.status(502).json({
        code: 'TTS_FAILED',
        error: 'Cloud Studio AI voice is temporarily unavailable. Playing live browser DJ preview.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`B1 DJ Pro Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

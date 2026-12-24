import type { VoiceFxId } from './voiceFxProcessor';

export type VoiceGender = 'male' | 'female';

export type PrebuiltGeminiVoice =
  | 'Charon'
  | 'Fenrir'
  | 'Orus'
  | 'Alnilam'
  | 'Puck'
  | 'Kore'
  | 'Zephyr'
  | 'Aoede'
  | 'Leda'
  | 'Sulafat';

export interface DjVoicePreset {
  id: string;
  name: string;
  gender: VoiceGender;
  tagline: string;
  prebuiltVoice: PrebuiltGeminiVoice;
  defaultFx: VoiceFxId;
  stylePrompt: string;
  browserPitch: number;
  browserRate: number;
}

export const DJ_VOICES: DjVoicePreset[] = [
  // 5 Signature Male DJ Setup Voices
  {
    id: 'male-charon',
    name: 'Charon · Heavy Bass MC',
    gender: 'male',
    tagline: 'Deep chest voice + Bass Drop Boom',
    prebuiltVoice: 'Charon',
    defaultFx: 'bass-boom',
    stylePrompt:
      'Deep, booming, authoritative male club DJ setup announcer. Strong chest voice, crisp pronunciation, clean dry studio microphone with zero echo or reverb.',
    browserPitch: 0.68,
    browserRate: 0.91,
  },
  {
    id: 'male-orus',
    name: 'Orus · Club Echo Master',
    gender: 'male',
    tagline: 'Commanding MC + Club Echo & Hall',
    prebuiltVoice: 'Orus',
    defaultFx: 'echo-reverb',
    stylePrompt:
      'Firm, commanding male DJ sound-system announcer. Clear Indian and international club DJ tag style, confident punchy studio vocal, zero background noise.',
    browserPitch: 0.78,
    browserRate: 0.95,
  },
  {
    id: 'male-fenrir',
    name: 'Fenrir · Festival Laser Hype',
    gender: 'male',
    tagline: 'High-energy crowd hype + Laser Drop',
    prebuiltVoice: 'Fenrir',
    defaultFx: 'laser-drop',
    stylePrompt:
      'Bold, passionate, high-energy male festival DJ hype announcer. Punchy energetic delivery like a live DJ sound system intro, clean dry studio mic.',
    browserPitch: 0.86,
    browserRate: 1.04,
  },
  {
    id: 'male-alnilam',
    name: 'Alnilam · Roadshow Radio',
    gender: 'male',
    tagline: 'Hard sound-system + Radio Megaphone',
    prebuiltVoice: 'Alnilam',
    defaultFx: 'radio-megaphone',
    stylePrompt:
      'Strong, tight, lower-middle pitch male DJ drop voice. Built to cut cleanly through heavy bass mixes, crisp dry studio microphone.',
    browserPitch: 0.74,
    browserRate: 0.98,
  },
  {
    id: 'male-puck',
    name: 'Puck · Studio Broadcast MC',
    gender: 'male',
    tagline: 'Crisp lively DJ host + Clean Studio HD',
    prebuiltVoice: 'Puck',
    defaultFx: 'studio-clean',
    stylePrompt:
      'Upbeat, lively, energetic male radio and club remix DJ host. Bright confident studio diction, clean dry broadcast voice.',
    browserPitch: 0.94,
    browserRate: 1.05,
  },

  // 5 Signature Female DJ Setup Voices
  {
    id: 'female-kore',
    name: 'Kore · Power Club DJ',
    gender: 'female',
    tagline: 'Strong club announcer + Echo & Hall',
    prebuiltVoice: 'Kore',
    defaultFx: 'echo-reverb',
    stylePrompt:
      'Strong, firm, confident female club DJ setup announcer. Commanding studio microphone presence, crisp clear diction, zero echo or reverb.',
    browserPitch: 1.14,
    browserRate: 0.96,
  },
  {
    id: 'female-zephyr',
    name: 'Zephyr · Laser Party Hype',
    gender: 'female',
    tagline: 'Bright energetic host + Laser Drop',
    prebuiltVoice: 'Zephyr',
    defaultFx: 'laser-drop',
    stylePrompt:
      'Bright, energetic, crystal-clear female club remix DJ presenter. Upbeat polished delivery, clean dry studio vocal.',
    browserPitch: 1.26,
    browserRate: 1.04,
  },
  {
    id: 'female-aoede',
    name: 'Aoede · Bass Drop Diva',
    gender: 'female',
    tagline: 'Rich broadcast tag + Bass Drop Boom',
    prebuiltVoice: 'Aoede',
    defaultFx: 'bass-boom',
    stylePrompt:
      'Natural, expressive, broadcast-grade female DJ setup announcer. Confident studio warmth, sharp pronunciation, completely dry mic.',
    browserPitch: 1.18,
    browserRate: 0.97,
  },
  {
    id: 'female-leda',
    name: 'Leda · FM Radio Spark',
    gender: 'female',
    tagline: 'Youthful hype drop + Radio Megaphone',
    prebuiltVoice: 'Leda',
    defaultFx: 'radio-megaphone',
    stylePrompt:
      'Youthful, lively, energetic female festival DJ tag voice. Fast crisp studio delivery for dance and remix intros, dry clean vocal.',
    browserPitch: 1.34,
    browserRate: 1.06,
  },
  {
    id: 'female-sulafat',
    name: 'Sulafat · Warm Studio Silk',
    gender: 'female',
    tagline: 'Smooth midnight host + Clean Studio HD',
    prebuiltVoice: 'Sulafat',
    defaultFx: 'studio-clean',
    stylePrompt:
      'Warm, smooth, charismatic female late-night DJ remix host. Balanced studio clarity, clean uncolored vocal without effects.',
    browserPitch: 1.08,
    browserRate: 0.94,
  },
];

export function getVoiceById(id: string): DjVoicePreset {
  return DJ_VOICES.find((v) => v.id === id) ?? DJ_VOICES[0];
}

// Diktor ovozi (o'zbekcha): 1) edge-tts — bepul, Microsoft'ning uz-UZ Madina (ayol) / Sardor (erkak) ovozlari;
// 2) zaxira — Gemini TTS («AI video» bo'limidagi Google AI Studio kaliti bilan, o'zbek tilini qo'llaydi).
// Matn faqat LOTIN yozuvida bo'lishi kerak (kirill o'qilmaydi).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { getSettingValue, setSettingValue } from './ai-config.js';
import { edgeTts, toolsStatus } from './video-tools.js';
import { videoGenConfig } from './video-gen.js';

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';

export const VOICES = {
  female: { edge: 'uz-UZ-MadinaNeural', gemini: 'Kore', label: 'Madina (ayol)' },
  male: { edge: 'uz-UZ-SardorNeural', gemini: 'Charon', label: 'Sardor (erkak)' },
};
export const TTS_DEFAULT_MODEL = 'gemini-3.8-flash-tts';

export async function ttsConfig() {
  return {
    voice: (await getSettingValue('video_voice')) === 'male' ? 'male' : 'female',
    rate: (await getSettingValue('video_voice_rate')) || '+0%',
    geminiModel: (await getSettingValue('video_tts_model')) || process.env.VIDEO_TTS_MODEL || TTS_DEFAULT_MODEL,
  };
}
export async function saveTtsConfig({ voice, rate, geminiModel }) {
  if (voice !== undefined) await setSettingValue('video_voice', voice === 'male' ? 'male' : null);
  if (rate !== undefined) await setSettingValue('video_voice_rate', /^[+-]\d{1,2}%$/.test(rate) ? rate : null);
  if (geminiModel !== undefined) await setSettingValue('video_tts_model', String(geminiModel).trim().slice(0, 80) || null);
}

/** Diktor mavjudmi (edge-tts o'rnatilgan yoki Gemini kaliti bor) */
export async function ttsReady() {
  return (await toolsStatus()).edgeTts || !!(await videoGenConfig()).key;
}

/** O'zbek lotin matnini diktor uchun tozalash (emoji, kirill harflari, ortiqcha belgilarsiz) */
export function cleanSpeech(text) {
  return String(text || '')
    .replace(/(?<=[oOgG])[`'ʻʼ’]/g, 'ʻ').replace(/[`ʼ’]/g, 'ʼ')
    .replace(/[^\p{Script=Latin}\p{N}\s.,!?:;"ʻʼ'«»()\-–—%]/gu, '')
    .replace(/\s+/g, ' ').trim();
}

async function geminiTts(text, outMp3, voiceKey) {
  const { key } = await videoGenConfig();
  if (!key) return false;
  const { geminiModel } = await ttsConfig();
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `O‘zbek tilida, iliq va ishonchli reklama diktori ovozida, ravon o‘qing: ${text}` }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICES[voiceKey].gemini } } } },
    }),
    signal: AbortSignal.timeout(3 * 60_000),
  });
  const data = await res.json().catch(() => ({}));
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!res.ok || !part) { console.error('[tts:gemini]', data?.error?.message || res.status); return false; }
  // Gemini 24 kHz, 16-bit, mono PCM qaytaradi → mp3
  const pcm = `${outMp3}.pcm`;
  await writeFile(pcm, Buffer.from(part.inlineData.data, 'base64'));
  const rate = /rate=(\d+)/.exec(part.inlineData.mimeType || '')?.[1] || '24000';
  await run(FFMPEG, ['-y', '-v', 'error', '-f', 's16le', '-ar', rate, '-ac', '1', '-i', pcm, '-ar', '44100', '-ac', '2', '-b:a', '192k', outMp3], { timeout: 60_000 });
  return existsSync(outMp3);
}

/**
 * Bitta gapni ovozga aylantirish. voice: 'female' | 'male' (bo'lmasa sozlamadagi)
 * @returns true — outMp3 tayyor
 */
export async function speak(text, outMp3, voice) {
  const cfg = await ttsConfig();
  const v = VOICES[voice] ? voice : cfg.voice;
  const clean = cleanSpeech(text);
  if (!clean) return false;
  const txt = `${outMp3}.txt`;
  await writeFile(txt, clean);
  if (await edgeTts(txt, outMp3, VOICES[v].edge, cfg.rate)) return true;
  return geminiTts(clean, outMp3, v).catch((e) => { console.error('[tts:gemini]', e.message); return false; });
}

// AI video generatsiya (matn yoki rasmdan harakatli video) — Google Gemini Omni (Interactions API).
// Claude/Opus video chiza olmaydi: u ssenariy va har bir kadr uchun prompt yozadi, videoni esa Omni yaratadi.
// Kalit: Adminka → Sozlamalar → AI ulanishlari → «AI video» (Google AI Studio API kaliti) yoki .env dagi GEMINI_API_KEY.
// Eslatma: Veo 3.1 preview (predictLongRunning) 2026-10-22 da, OpenAI Sora API 2026-09-24 da yopilgan.
import { getSettingValue, setSettingValue } from './ai-config.js';

export const VIDEO_GEN_DEFAULT_MODEL = 'gemini-omni-1.2-flash';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export async function videoGenConfig() {
  const key = (await getSettingValue('ai_video_key')) || process.env.GEMINI_API_KEY || '';
  const model = (await getSettingValue('ai_video_model')) || process.env.VIDEO_GEN_MODEL || VIDEO_GEN_DEFAULT_MODEL;
  const resolution = (await getSettingValue('ai_video_resolution')) || '1080p';
  return { key, model, resolution };
}

export async function saveVideoGenConfig({ apiKey, removeKey, model, resolution }) {
  if (removeKey) await setSettingValue('ai_video_key', null);
  else if (apiKey) await setSettingValue('ai_video_key', String(apiKey).trim());
  if (model !== undefined) await setSettingValue('ai_video_model', String(model).trim().slice(0, 80) || null);
  if (resolution !== undefined) await setSettingValue('ai_video_resolution', ['360p', '720p', '1080p'].includes(resolution) ? resolution : null);
}

export const videoGenReady = async () => !!(await videoGenConfig()).key;

/**
 * Bitta klip yaratish (sinxron — javob kelguncha bir necha daqiqa kutiladi).
 * images: [{ data: base64, mime: 'image/jpeg' }] — 6 tagacha mos (reference) rasm
 * seconds: 3–15; aspect: '9:16' | '16:9'
 * @returns Buffer (mp4)
 */
export async function generateClip({ prompt, images = [], seconds = 8, aspect = '9:16' }) {
  const cfg = await videoGenConfig();
  if (!cfg.key) throw new Error('AI video kaliti ulanmagan: Adminka → Sozlamalar → AI ulanishlari → «AI video» ga Google AI Studio kalitini kiriting');
  const dur = Math.max(3, Math.min(15, Math.round(Number(seconds) || 8)));
  const input = images.length
    ? [...images.slice(0, 6).map((im) => ({ type: 'image', data: im.data, mime_type: im.mime || 'image/jpeg' })), { type: 'text', text: prompt }]
    : prompt;
  const res = await fetch(`${BASE}/interactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
    body: JSON.stringify({
      model: cfg.model,
      input,
      response_format: { type: 'video', aspect_ratio: aspect, resolution: cfg.resolution, duration: `${dur}s` },
    }),
    signal: AbortSignal.timeout(12 * 60_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(res.status === 401 || res.status === 403 ? `AI video: kalit noto‘g‘ri yoki ruxsat yo‘q (${msg})`
      : res.status === 429 ? `AI video: limit tugadi yoki balans yetarli emas (${msg})`
        : `AI video: ${msg}`.slice(0, 300));
  }
  for (const step of data.steps || []) {
    for (const c of step.content || []) {
      if (c?.type === 'video' && c.data) return Buffer.from(c.data, 'base64');
    }
  }
  // xavfsizlik filtri yoki boshqa sabab bilan video qaytmagan bo'lsa — model matnini ko'rsatamiz
  const why = (data.steps || []).flatMap((s) => s.content || []).find((c) => c?.type === 'text')?.text;
  throw new Error(`AI video yaratilmadi${data.status ? ` (${data.status})` : ''}${why ? `: ${String(why).slice(0, 200)}` : ''}`);
}

// Kadr uchun rasm generatsiyasi (Hikoya Reels: rahbar rasm yubormasa yoki kam yuborsa).
// Claude rasm chiza olmaydi — u har kadr uchun inglizcha prompt yozadi, rasmni esa generator yaratadi:
//   1) OpenAI (gpt-image) — Adminka → AI ulanishlari → «Codex API» (yoki OpenAI manzilli «Boshqa API») kaliti bilan;
//   2) Gemini (rasm modeli) — «AI video» bo'limidagi Google AI Studio kaliti bo'lsa;
//   3) Pollinations (FLUX) — bepul, kalitsiz zaxira (POLLINATIONS_TOKEN bo'lsa navbatsiz ishlaydi).
// Majburiy tanlov: sozlama video_image_provider = auto | openai | gemini | free (standart: auto — birinchi ulangani).
import { getSettingValue, getAiConfig } from './ai-config.js';
import { videoGenConfig } from './video-gen.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';

// Barcha kadrlar bitta uslubda bo'lsin (namunadagidek: qorong'i premium interyer, iliq LED, yong'oq, marmar)
export const IMAGE_STYLE = 'ultra photorealistic premium furniture commercial photo, luxury modern interior, warm hidden LED strip lighting, '
  + 'dark walnut wood, matte taupe lacquer, natural marble, soft cinematic contrast, shallow depth of field, 35mm lens, '
  + 'high detail textures, vertical 9:16 composition, no text, no letters, no logos, no watermark';

// ---- OpenAI
const OPENAI_MODELS = ['gpt-image-2', 'gpt-image-1.5', 'gpt-image-1'];
let openaiModelOk = null;

async function openaiKey() {
  const cfg = await getAiConfig().catch(() => null);
  const p = cfg?.providers || {};
  if (p.codex?.apiKey) return { key: p.codex.apiKey, base: p.codex.baseUrl || 'https://api.openai.com/v1' };
  if (p.custom?.apiKey && /api\.openai\.com/.test(p.custom.baseUrl || '')) return { key: p.custom.apiKey, base: p.custom.baseUrl };
  if (process.env.OPENAI_API_KEY) return { key: process.env.OPENAI_API_KEY, base: 'https://api.openai.com/v1' };
  return null;
}

async function openaiImage(prompt, { key, base }) {
  const own = (await getSettingValue('ai_image_model')) || process.env.VIDEO_IMAGE_MODEL;
  const models = own ? [own] : openaiModelOk ? [openaiModelOk] : OPENAI_MODELS;
  let last = null;
  for (const model of models) {
    const res = await fetch(`${base.replace(/\/$/, '')}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, prompt: `${prompt}. ${IMAGE_STYLE}`.slice(0, 3800), size: '1024x1536', quality: 'high', n: 1 }),
      signal: AbortSignal.timeout(4 * 60_000),
    });
    const data = await res.json().catch(() => ({}));
    const b64 = data?.data?.[0]?.b64_json;
    if (res.ok && b64) { openaiModelOk = model; return Buffer.from(b64, 'base64'); }
    const url = data?.data?.[0]?.url;
    if (res.ok && url) { openaiModelOk = model; return Buffer.from(await (await fetch(url)).arrayBuffer()); }
    const msg = data?.error?.message || `HTTP ${res.status}`;
    last = new Error(res.status === 401 ? `OpenAI rasm: kalit noto‘g‘ri (${msg})`
      : res.status === 429 ? `OpenAI rasm: limit yoki balans tugagan (${msg})`
        : /verif/i.test(msg) ? `OpenAI rasm: tashkilotni tasdiqlash kerak — platform.openai.com → Settings → Organization → Verify (${msg})`
          : `OpenAI rasm (${model}): ${msg}`);
    // model mavjud bo'lmasa — keyingisini sinaymiz, boshqa xatoda to'xtaymiz
    if (!(res.status === 404 || /model/i.test(msg))) break;
  }
  throw last;
}

// ---- Gemini
let geminiModelCache = null;

/** Kalitga ochiq eng yangi Gemini rasm modelini topish (yoki sozlamadagini olish) */
async function geminiImageModel(key) {
  const own = (await getSettingValue('ai_image_model')) || process.env.VIDEO_IMAGE_MODEL;
  if (own) return own;
  if (geminiModelCache && geminiModelCache.key === key) return geminiModelCache.model;
  const res = await fetch(`${BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20_000) });
  const data = await res.json().catch(() => ({}));
  const list = (data.models || [])
    .filter((m) => /image/i.test(m.name) && !/imagen|embedding|tts/i.test(m.name) && (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''));
  // Barqaror (preview emas) va yangiroq versiya afzal
  const ver = (n) => Number((/(\d+(?:\.\d+)?)/.exec(n) || [])[1] || 0);
  list.sort((a, b) => (/preview|exp/i.test(a) - /preview|exp/i.test(b)) || ver(b) - ver(a));
  const model = list[0] || null;
  geminiModelCache = { key, model };
  return model;
}

async function geminiImage(prompt, key) {
  const model = await geminiImageModel(key);
  if (!model) throw new Error('Gemini kalitida rasm modeli topilmadi');
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${prompt}. ${IMAGE_STYLE}` }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16' } },
    }),
    signal: AbortSignal.timeout(3 * 60_000),
  });
  const data = await res.json().catch(() => ({}));
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!res.ok || !part) throw new Error(`Gemini rasm: ${data?.error?.message || data?.candidates?.[0]?.finishReason || res.status}`.slice(0, 200));
  return Buffer.from(part.inlineData.data, 'base64');
}

async function pollinationsImage(prompt, seed) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(`${prompt}. ${IMAGE_STYLE}`.slice(0, 1500))}`
    + `?width=1080&height=1920&model=flux&nologo=true&enhance=false&seed=${seed}`;
  const headers = process.env.POLLINATIONS_TOKEN ? { Authorization: `Bearer ${process.env.POLLINATIONS_TOKEN}` } : {};
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(150_000) });
      const type = res.headers.get('content-type') || '';
      if (res.ok && type.startsWith('image/')) return Buffer.from(await res.arrayBuffer());
      last = new Error(`Pollinations: HTTP ${res.status}`);
      if (res.status !== 429 && res.status < 500) break;
    } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
  }
  throw last || new Error('Pollinations javob bermadi');
}

/** Qaysi generator ishlaydi — rahbarga oldindan aytish uchun */
export async function imageGenInfo() {
  const pref = (await getSettingValue('video_image_provider')) || process.env.VIDEO_IMAGE_PROVIDER || 'auto';
  const openai = !!(await openaiKey()) && ['auto', 'openai'].includes(pref);
  const gemini = !!(await videoGenConfig()).key && ['auto', 'gemini'].includes(pref);
  return { pref, openai, gemini, label: openai ? 'OpenAI' : gemini ? 'Gemini' : 'Pollinations (bepul)' };
}

/**
 * Bitta kadr rasmini yaratish. @returns { buf: Buffer, provider }
 * Gemini xato bersa (limit, model) — avtomatik bepul generatorga o'tadi (agar «gemini» majburiy qilinmagan bo'lsa).
 */
export async function generateImage(prompt, seed = 1) {
  const { pref, openai, gemini } = await imageGenInfo();
  let err = null;
  if (openai) {
    try { return { buf: await openaiImage(prompt, await openaiKey()), provider: 'openai' }; } catch (e) {
      console.error('[image-gen:openai]', e.message); err = e;
      if (pref === 'openai') throw e;
    }
  }
  if (gemini) {
    try { return { buf: await geminiImage(prompt, (await videoGenConfig()).key), provider: 'gemini' }; } catch (e) {
      console.error('[image-gen:gemini]', e.message); err = e;
      if (pref === 'gemini') throw e;
    }
  }
  try { return { buf: await pollinationsImage(prompt, seed), provider: 'pollinations', warn: err?.message }; } catch (e) {
    throw err || e;
  }
}

// ---------------------------------------------------------------- Kalit kadr: o'sha rasmning «keyingi holati»
// Hikoya animatsiyasi uchun: boshlang'ich rasm (masalan yopiq shkaf) → o'sha sahna, o'sha kamera, faqat harakat
// natijasi o'zgargan (eshiklar ochilgan, tortma chiqqan, yoritish yongan). Ikki kadr orasida keyin silliq o'tish qilinadi.
const EDIT_RULE = 'Keep EXACTLY the same scene, camera angle, framing, lens, lighting, materials and colors as the input image. '
  + 'Change only this: ';

async function openaiEdit(buf, prompt, { key, base }) {
  const own = (await getSettingValue('ai_image_model')) || process.env.VIDEO_IMAGE_MODEL;
  const models = own ? [own] : openaiModelOk ? [openaiModelOk] : OPENAI_MODELS;
  let last = null;
  for (const model of models) {
    const form = new FormData();
    form.append('model', model);
    form.append('image[]', new Blob([buf], { type: 'image/png' }), 'start.png');
    form.append('prompt', `${EDIT_RULE}${prompt}. No text, no logos.`.slice(0, 3800));
    form.append('size', '1024x1536');
    form.append('quality', 'high');
    form.append('n', '1');
    const res = await fetch(`${base.replace(/\/$/, '')}/images/edits`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(4 * 60_000),
    });
    const data = await res.json().catch(() => ({}));
    const b64 = data?.data?.[0]?.b64_json;
    if (res.ok && b64) return Buffer.from(b64, 'base64');
    const url = data?.data?.[0]?.url;
    if (res.ok && url) return Buffer.from(await (await fetch(url)).arrayBuffer());
    const msg = data?.error?.message || `HTTP ${res.status}`;
    last = new Error(`OpenAI rasm tahriri (${model}): ${msg}`.slice(0, 260));
    if (!(res.status === 404 || /model/i.test(msg))) break;
  }
  throw last;
}

async function geminiEdit(buf, prompt, key) {
  const model = await geminiImageModel(key);
  if (!model) throw new Error('Gemini kalitida rasm modeli topilmadi');
  const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ inlineData: { mimeType: 'image/png', data: buf.toString('base64') } }, { text: `${EDIT_RULE}${prompt}. No text, no logos.` }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '9:16' } },
    }),
    signal: AbortSignal.timeout(3 * 60_000),
  });
  const data = await res.json().catch(() => ({}));
  const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!res.ok || !part) throw new Error(`Gemini rasm tahriri: ${data?.error?.message || data?.candidates?.[0]?.finishReason || res.status}`.slice(0, 200));
  return Buffer.from(part.inlineData.data, 'base64');
}

/** Rasmning keyingi holati (OpenAI → Gemini). Bepul generator tahrirlay olmaydi — unda xato. @returns Buffer */
export async function editImage(buf, prompt) {
  const { openai, gemini } = await imageGenInfo();
  let err = null;
  if (openai) { try { return await openaiEdit(buf, prompt, await openaiKey()); } catch (e) { console.error('[image-edit:openai]', e.message); err = e; } }
  if (gemini) { try { return await geminiEdit(buf, prompt, (await videoGenConfig()).key); } catch (e) { console.error('[image-edit:gemini]', e.message); err = e; } }
  throw err || new Error('Rasm tahriri uchun OpenAI (Codex API) yoki Gemini kaliti kerak');
}

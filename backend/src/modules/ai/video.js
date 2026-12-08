// Video montaj: rahbar botga kliplarni yuboradi → Claude Opus 5.5 kadrlarni ko'rib montaj rejasini tuzadi
// (qaysi klipning qaysi qismi, qanday tartibda, qanday yozuv bilan) → ffmpeg rejani vertikal (9:16) videoga yig'adi
// → tayyor video Telegram'da rahbarga yuboriladi.
// Serverda ffmpeg o'rnatilgan bo'lishi kerak: apt install ffmpeg fonts-dejavu-core
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../../core/config.js';
// Kliplar rahbar botiga yuboriladi — file_id faqat o'sha botda ishlaydi, natija ham o'sha botdan qaytadi
import { bossState as telegramState, escHtml } from '../../core/telegram.js';
import { opusCall, opusMode } from './ai.js';

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const FONT = [process.env.VIDEO_FONT, '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf']
  .find((f) => f && existsSync(f)) || null;

export const VIDEO_LIMITS = { maxClips: 10, maxClipBytes: 20 * 1024 * 1024, maxTotalSec: 90 };
const W = 1080, H = 1920;

const workRoot = () => process.env.VIDEO_WORK_DIR || (existsSync('/var/lib/airoconcept') ? '/var/lib/airoconcept/video' : join(tmpdir(), 'airo-video'));

/** ffmpeg serverda bormi */
export async function ffmpegReady() {
  try { await run(FFMPEG, ['-version'], { timeout: 10_000 }); await run(FFPROBE, ['-version'], { timeout: 10_000 }); return true; } catch { return false; }
}

// ---------------------------------------------------------------- Telegram: yuklab olish va yuborish
async function tg(method, body) {
  const { token } = telegramState();
  const res = await fetch(`${config.telegramApiBase}/bot${token}/${method}`, {
    method: 'POST',
    ...(body instanceof FormData ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(5 * 60_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description || res.status}`);
  return data.result;
}

async function download(fileId, dest) {
  const f = await tg('getFile', { file_id: fileId });
  if (!f.file_path) throw new Error('Telegram faylni bermadi (20 MB dan katta bo‘lishi mumkin)');
  // Lokal Bot API server (TELEGRAM_API_BASE) to'liq yo'l qaytaradi
  if (f.file_path.startsWith('/') && existsSync(f.file_path)) { await writeFile(dest, await readFile(f.file_path)); return; }
  const { token } = telegramState();
  const res = await fetch(`${config.telegramApiBase}/file/bot${token}/${f.file_path}`, { signal: AbortSignal.timeout(5 * 60_000) });
  if (!res.ok) throw new Error(`Klipni yuklab bo‘lmadi (${res.status})`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
}

const say = (chatId, text) => tg('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => {});

// ---------------------------------------------------------------- ffmpeg yordamchilari
async function probe(file) {
  const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file], { timeout: 30_000 });
  const j = JSON.parse(stdout);
  return {
    duration: Number(j.format?.duration) || 0,
    hasVideo: (j.streams || []).some((s) => s.codec_type === 'video'),
    hasAudio: (j.streams || []).some((s) => s.codec_type === 'audio'),
  };
}

/** Klipdan teng oraliqda kadrlar (Claude ko'rishi uchun) */
async function frames(file, duration, dir, idx) {
  const n = Math.min(8, Math.max(3, Math.round(duration / 2)));
  const out = [];
  for (let k = 0; k < n; k++) {
    const t = Math.max(0, Math.min(duration - 0.1, (duration * (k + 0.5)) / n));
    const jpg = join(dir, `f${idx}_${k}.jpg`);
    await run(FFMPEG, ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '6', jpg], { timeout: 60_000 });
    if (existsSync(jpg)) out.push({ t: Number(t.toFixed(1)), data: (await readFile(jpg)).toString('base64') });
  }
  return out;
}

/** Yozuvni qatorlarga bo'lish (drawtext o'zi bo'lmaydi) */
function wrap(text, width = 22) {
  const lines = [];
  let line = '';
  for (const w of String(text).replace(/\s+/g, ' ').trim().split(' ')) {
    if (line && (line + ' ' + w).length > width) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.slice(0, 3).join('\n');
}

async function renderSegment(seg, clip, dir, i) {
  const dur = seg.end - seg.start;
  const out = join(dir, `seg${i}.mp4`);
  let vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30`;
  vf += `,fade=t=in:st=0:d=0.2,fade=t=out:st=${Math.max(0, dur - 0.2).toFixed(2)}:d=0.2`;
  if (seg.caption && FONT) {
    const txt = join(dir, `cap${i}.txt`);
    await writeFile(txt, wrap(seg.caption));
    vf += `,drawtext=fontfile='${FONT}':textfile='${txt}':fontcolor=white:fontsize=60:line_spacing=12`
      + ':box=1:boxcolor=black@0.45:boxborderw=26:x=(w-text_w)/2:y=h*0.70';
  }
  const args = ['-y', '-v', 'error', '-ss', seg.start.toFixed(2), '-t', dur.toFixed(2), '-i', clip.file];
  if (!clip.hasAudio) args.push('-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  args.push('-map', '0:v:0', '-map', clip.hasAudio ? '0:a:0' : '1:a:0', '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k', '-shortest', out);
  await run(FFMPEG, args, { timeout: 5 * 60_000 });
  return out;
}

// ---------------------------------------------------------------- Claude Opus 5.5: montaj rejasi
const PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'segments', 'post'],
  properties: {
    title: { type: 'string', description: 'Video nomi (qisqa)' },
    segments: {
      type: 'array',
      description: 'Montaj tartibida bo‘laklar',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['clip', 'start', 'end', 'caption'],
        properties: {
          clip: { type: 'integer', description: 'Klip raqami (1 dan boshlab)' },
          start: { type: 'number', description: 'Boshlanish, soniya' },
          end: { type: 'number', description: 'Tugash, soniya' },
          caption: { type: 'string', description: 'Ekrandagi qisqa yozuv (o‘zbekcha, 2–6 so‘z) yoki bo‘sh satr' },
        },
      },
    },
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
};

async function makePlan(clips, topic) {
  const mode = await opusMode();
  const content = [{
    type: 'text',
    text: `Mavzu / maqsad: ${topic || 'mebel brendi uchun Instagram Reels'}\n\n`
      + `Quyida ${clips.length} ta klip. Har biri uchun davomiyligi va undan olingan kadrlar (vaqti bilan) berilgan.\n`
      + clips.map((c, i) => `Klip ${i + 1}: ${c.duration.toFixed(1)} soniya${c.hasAudio ? ', ovozi bor' : ', ovozsiz'}`).join('\n'),
  }];
  if (mode === 'api') {
    clips.forEach((c, i) => {
      for (const f of c.frames) {
        content.push({ type: 'text', text: `Klip ${i + 1}, ${f.t} s:` });
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.data } });
      }
    });
  }
  return opusCall({
    system: [
      'Sen buyurtmaga mebel ishlab chiqaruvchi Airo Concept brendi uchun professional video montajchisan.',
      'Vazifa: berilgan kliplardan vertikal (9:16) Reels/TikTok uchun 15–45 soniyalik dinamik montaj rejasini tuz.',
      'Qoidalar: birinchi bo‘lak eng ta’sirli kadr (hook) bo‘lsin; har bir bo‘lak 1.5–6 soniya; xira, qorong‘i yoki takror kadrlarni tashla;',
      'start va end klip davomiyligi ichida bo‘lsin; bir klipdan bir necha bo‘lak olish mumkin; oxirgi bo‘lakda chaqiriq yozuvi bo‘lsin (masalan «Bepul o‘lchov — Directga yozing»).',
      'Ekrandagi yozuvlar qisqa, o‘zbek tilida (lotin), hamma bo‘lakka shart emas.',
      mode === 'api' ? '' : 'Kadrlar ko‘rsatilmagan — faqat davomiylik va mavzuga tayanib, kliplarni teng taqsimla.',
    ].filter(Boolean).join('\n'),
    content,
    schema: PLAN_SCHEMA,
    effort: 'high',
    maxTokens: 16000,
    purpose: 'bot:video',
  });
}

function cleanPlan(plan, clips) {
  const segs = [];
  let total = 0;
  for (const s of plan.segments || []) {
    const c = clips[Number(s.clip) - 1];
    if (!c) continue;
    let start = Math.max(0, Number(s.start) || 0);
    let end = Math.min(c.duration, Number(s.end) || 0);
    if (end - start > 8) end = start + 8;
    if (end - start < 0.5) continue;
    if (total + (end - start) > VIDEO_LIMITS.maxTotalSec) break;
    total += end - start;
    segs.push({ clipIndex: Number(s.clip) - 1, start, end, caption: String(s.caption || '').slice(0, 80) });
  }
  if (!segs.length) {
    // reja yaroqsiz bo'lsa — har klipning o'rtasidan 4 soniyadan
    for (const [i, c] of clips.entries()) {
      const len = Math.min(4, c.duration);
      const start = Math.max(0, c.duration / 2 - len / 2);
      segs.push({ clipIndex: i, start, end: start + len, caption: '' });
    }
  }
  return { title: String(plan.title || 'Montaj').slice(0, 100), post: String(plan.post || ''), segments: segs, total };
}

// ---------------------------------------------------------------- Asosiy jarayon (navbat bilan, bittadan)
let queue = Promise.resolve();
let waiting = 0;

/**
 * Montajni navbatga qo'yadi va darhol qaytadi. Natija (yoki xato) to'g'ridan-to'g'ri Telegram chatiga yuboriladi.
 * clips: [{ fileId }]
 */
export function enqueueMontage({ chatId, clips, topic }) {
  waiting++;
  const position = waiting;
  queue = queue.then(() => montage({ chatId, clips, topic })).catch(() => {}).finally(() => { waiting--; });
  return { position };
}

async function montage({ chatId, clips, topic }) {
  await mkdir(workRoot(), { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(workRoot(), 'job-'));
  try {
    if (!(await ffmpegReady())) throw new Error('Serverda ffmpeg o‘rnatilmagan (apt install ffmpeg fonts-dejavu-core)');
    await say(chatId, `📥 ${clips.length} ta klip yuklanmoqda…`);
    const info = [];
    for (const [i, c] of clips.entries()) {
      const file = join(dir, `clip${i}`);
      await download(c.fileId, file);
      const p = await probe(file);
      if (!p.hasVideo || p.duration < 0.5) throw new Error(`${i + 1}-klip video emas yoki juda qisqa`);
      info.push({ file, ...p, frames: await frames(file, p.duration, dir, i) });
    }

    await say(chatId, '🧠 Claude Opus 5.5 kliplarni ko‘rib, montaj rejasini tuzmoqda…');
    const plan = cleanPlan(await makePlan(info, topic), info);

    await say(chatId, `✂️ Montaj qilinmoqda: ${plan.segments.length} ta bo‘lak, ~${Math.round(plan.segments.reduce((a, s) => a + s.end - s.start, 0))} soniya…`);
    const parts = [];
    for (const [i, s] of plan.segments.entries()) parts.push(await renderSegment(s, info[s.clipIndex], dir, i));
    const list = join(dir, 'list.txt');
    await writeFile(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
    const out = join(dir, 'montaj.mp4');
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out], { timeout: 5 * 60_000 });

    const size = (await stat(out)).size;
    if (size > 49 * 1024 * 1024) throw new Error('Tayyor video 50 MB dan katta — kamroq yoki qisqaroq klip yuboring');
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', `🎬 ${plan.title}`.slice(0, 1000));
    form.append('supports_streaming', 'true');
    form.append('width', String(W));
    form.append('height', String(H));
    form.append('video', new Blob([await readFile(out)], { type: 'video/mp4' }), 'montaj.mp4');
    await tg('sendVideo', form);
    if (plan.post) await say(chatId, `📝 <b>Post matni</b>\n\n${escHtml(plan.post).slice(0, 3900)}`);
    if (!FONT) await say(chatId, 'ℹ️ Serverda shrift topilmadi — ekrandagi yozuvlar qo‘yilmadi (apt install fonts-dejavu-core).');
  } catch (e) {
    console.error('[video]', e.message);
    await say(chatId, `❌ Montaj bo‘lmadi: ${escHtml(e.message)}`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

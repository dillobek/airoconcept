// Video montaj: rahbar botga kliplarni yuboradi → Claude Opus 5.5 kadrlarni ko'rib montaj rejasini tuzadi
// (qaysi klipning qaysi qismi, qanday tartibda, qanday yozuv bilan) → ffmpeg rejani vertikal (9:16) videoga yig'adi
// → tayyor video Telegram'da rahbarga yuboriladi.
// Serverda ffmpeg o'rnatilgan bo'lishi kerak: apt install ffmpeg fonts-dejavu-core
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { config } from '../../core/config.js';
// Kliplar rahbar botiga yuboriladi — file_id faqat o'sha botda ishlaydi, natija ham o'sha botdan qaytadi
import { bossState as telegramState, escHtml } from '../../core/telegram.js';
import { opusCall } from './ai.js';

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
  const n = Math.min(10, Math.max(4, Math.round(duration / 1.5)));
  const out = [];
  for (let k = 0; k < n; k++) {
    const t = Math.max(0, Math.min(duration - 0.1, (duration * (k + 0.5)) / n));
    const jpg = join(dir, `f${idx}_${k}.jpg`);
    await run(FFMPEG, ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '6', jpg], { timeout: 60_000 });
    if (existsSync(jpg)) out.push({ t: Number(t.toFixed(1)), data: (await readFile(jpg)).toString('base64') });
  }
  return out;
}

/**
 * Ekrandagi yozuvni tozalash: emoji va shrift chizolmaydigan belgilar olib tashlanadi
 * (aks holda DejaVu shriftida «□» kvadrat chiqadi).
 */
export function cleanCaption(text) {
  return String(text || '')
    .replace(/(?<=[oOgG])[`'ʻʼ’]/g, '‘').replace(/[`'ʼ]/g, '’')
    .replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{N}\s.,!?:;"‘’«»()\-–—+&/]/gu, '')
    .replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** Yozuvni qatorlarga bo'lish (drawtext o'zi bo'lmaydi) */
function wrap(text, width = 18) {
  const lines = [];
  let line = '';
  for (const w of String(text).split(' ')) {
    if (line && (line + ' ' + w).length > width) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines.slice(0, 2).join('\n');
}

const XFADE = 0.35; // bo'laklar orasidagi silliq o'tish (qora "miltillash" o'rniga)
const MIN_SEG = 1.2;

/** Bitta bo'lak: 9:16 ga moslash, rang korreksiyasi, zamonaviy subtitr (qutisiz, kontur + soya, silliq paydo bo'ladi) */
async function renderSegment(seg, clip, dir, i) {
  const dur = seg.end - seg.start;
  const out = join(dir, `seg${i}.mp4`);
  let vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30`
    + ',eq=contrast=1.06:saturation=1.12:brightness=0.01,unsharp=5:5:0.5';
  const caption = cleanCaption(seg.caption);
  if (caption && FONT) {
    const txt = join(dir, `cap${i}.txt`);
    await writeFile(txt, wrap(caption.toUpperCase()));
    const fadeIn = 0.3, fadeOut = 0.25, end = Math.max(fadeIn + 0.1, dur - XFADE).toFixed(2);
    vf += `,drawtext=fontfile='${FONT}':textfile='${txt}':fontcolor=white:fontsize=66:line_spacing=14`
      + ':borderw=5:bordercolor=black@0.55:shadowx=0:shadowy=5:shadowcolor=black@0.45'
      + `:x=(w-text_w)/2:y=h*0.73-text_h/2`
      + `:alpha='max(0,min(1,min((t-0.15)/${fadeIn},(${end}-t)/${fadeOut})))'`;
  }
  const args = ['-y', '-v', 'error', '-ss', seg.start.toFixed(2), '-t', dur.toFixed(2), '-i', clip.file];
  if (!clip.hasAudio) args.push('-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  args.push('-map', '0:v:0', '-map', clip.hasAudio ? '0:a:0' : '1:a:0', '-vf', vf,
    '-af', 'aformat=sample_rates=44100:channel_layouts=stereo',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '160k', '-t', dur.toFixed(2), out);
  await run(FFMPEG, args, { timeout: 5 * 60_000 });
  return out;
}

/**
 * Bo'laklarni bitta videoga yig'ish: crossfade o'tishlar, boshida/oxirida yumshoq fade,
 * fon musiqasi (bo'lsa — asl shovqin pasaytiriladi), ovoz balandligini normallashtirish.
 */
async function assemble(parts, dir, music) {
  const durs = [];
  for (const p of parts) durs.push((await probe(p)).duration);
  const n = parts.length;
  const D = n > 1 ? XFADE : 0;
  const total = durs.reduce((a, b) => a + b, 0) - D * (n - 1);
  const args = ['-y', '-v', 'error'];
  for (const p of parts) args.push('-i', p);
  if (music) args.push('-stream_loop', '-1', '-i', music);
  const f = [];
  parts.forEach((_, i) => {
    f.push(`[${i}:v]settb=AVTB,setpts=PTS-STARTPTS,fps=30,format=yuv420p[v${i}]`);
    f.push(`[${i}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=stereo[a${i}]`);
  });
  let vl = 'v0', al = 'a0', len = durs[0];
  for (let i = 1; i < n; i++) {
    const off = Math.max(0, len - D);
    f.push(`[${vl}][v${i}]xfade=transition=fade:duration=${D}:offset=${off.toFixed(3)}[vx${i}]`);
    f.push(`[${al}][a${i}]acrossfade=d=${D}[ax${i}]`);
    vl = `vx${i}`; al = `ax${i}`; len = len + durs[i] - D;
  }
  const outFade = Math.max(0, total - 0.6).toFixed(2);
  f.push(`[${vl}]fade=t=in:st=0:d=0.4,fade=t=out:st=${outFade}:d=0.6[vout]`);
  if (music) {
    const mEnd = Math.max(0, total - 1.8).toFixed(2);
    f.push(`[${n}:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:${total.toFixed(2)},asetpts=PTS-STARTPTS,afade=t=in:d=0.8,afade=t=out:st=${mEnd}:d=1.8[m]`);
    f.push(`[${al}]volume=0.12[o]`); // dastgohlar shovqini fon sifatida juda past
    f.push('[m][o]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]');
  } else {
    f.push(`[${al}]afade=t=out:st=${outFade}:d=0.6,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`);
  }
  const out = join(dir, 'montaj.mp4');
  args.push('-filter_complex', f.join(';'), '-map', '[vout]', '-map', '[aout]',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-ar', '44100', '-b:a', '192k', '-t', total.toFixed(2), '-movflags', '+faststart', out);
  await run(FFMPEG, args, { timeout: 10 * 60_000 });
  return { out, total };
}

// ---------------------------------------------------------------- Fon musiqasi
// Musiqa manbalari: (1) rahbar botga yuborgan audio fayl; (2) serverdagi kutubxona papkasi
// (VIDEO_MUSIC_DIR yoki /var/lib/airoconcept/music) — fayl nomi kayfiyatni bildirsin,
// masalan «modern-upbeat-corporate.mp3», «calm-piano-luxury.mp3». Faqat litsenziyasi bor musiqa qo'ying.
const musicDir = () => process.env.VIDEO_MUSIC_DIR || (existsSync('/var/lib/airoconcept') ? '/var/lib/airoconcept/music' : join(tmpdir(), 'airo-music'));
async function musicLibrary() {
  try {
    return (await readdir(musicDir())).filter((f) => /\.(mp3|m4a|aac|wav|ogg|opus)$/i.test(f)).slice(0, 60);
  } catch { return []; }
}

// ---------------------------------------------------------------- Claude Opus 5.5: montaj rejasi
const planSchema = (tracks) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'segments', 'post', ...(tracks.length ? ['music'] : [])],
  properties: {
    ...(tracks.length ? { music: { type: 'string', enum: ['', ...tracks], description: 'Mavzuga eng mos fon musiqasi (fayl nomi)' } } : {}),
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
          caption: { type: 'string', description: 'Ekrandagi yozuv: 1–4 so‘z, o‘zbekcha lotin, emoji va belgilarsiz; yoki bo‘sh satr' },
        },
      },
    },
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

async function makePlan(clips, topic, tracks) {
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (eng muhim — albatta bajar):\n${topic || 'Mebel brendi uchun Instagram Reels'}\n\n`
      + `Quyida ${clips.length} ta klip. Har biri uchun davomiyligi va undan olingan kadrlar (vaqti bilan) berilgan — `
      + 'har bir kadrni diqqat bilan ko‘rib, unda qaysi jarayon (yoki mahsulot) ekanini aniqla.\n'
      + clips.map((c, i) => `Klip ${i + 1}: ${c.duration.toFixed(1)} soniya${c.hasAudio ? ', ovozi bor' : ', ovozsiz'}`).join('\n')
      + (tracks.length ? `\n\nFon musiqasi kutubxonasi (mavzuga eng mosini tanla):\n${tracks.join('\n')}` : ''),
  }];
  clips.forEach((c, i) => {
    for (const f of c.frames) {
      content.push({ type: 'text', text: `Klip ${i + 1}, ${f.t} s:` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.data } });
    }
  });
  return opusCall({
    system: [
      'Sen buyurtmaga mebel ishlab chiqaruvchi Airo Concept brendi uchun tajribali professional video montajchisan (Reels/TikTok).',
      'Vazifa: berilgan kliplardan vertikal (9:16) 20–40 soniyalik, ritmli, hikoya ko‘rinishidagi montaj rejasini tuz.',
      '',
      'HIKOYA: agar kliplar ishlab chiqarish haqida bo‘lsa — videoni «mebel qanday tug‘iladi» hikoyasi sifatida XRONOLOGIK tartibla:',
      'xom ashyo / plitalar ombori → bichish (kesish) → kromkalash → parmalash / CNC → yig‘ish → tayyor mahsulot yoki qadoqlash.',
      'Har bir kadrda qaysi bosqich ekanini aniqlab, kliplar yuborilgan tartibga emas, shu jarayon tartibiga qarab joylashtir.',
      '',
      'KADRLAR: birinchi bo‘lak (hook, 1.5–2.5 s) — eng ta’sirli, dinamik va chiroyli kadr. Har bir bo‘lak 1.2–4 soniya (ritm uchun qisqa).',
      'Faqat aniq, yorug‘, harakat bor kadrlarni ol; xira, qorong‘i, silkingan, takror, odam kamerani to‘sgan yoki «hech narsa bo‘lmayotgan» joylarni tashla.',
      'start va end klip davomiyligi ichida bo‘lsin; bir klipdan bir necha bo‘lak olish mumkin.',
      '',
      'YOZUVLAR (subtitr): har 2–3 bo‘lakda bitta, 1–4 so‘z, o‘zbek lotin, EMOJI va maxsus belgilarsiz.',
      'Jarayon nomini yoz: «Plitalarni bichish», «Kromkalash», «Aniq o‘lchov», «Yig‘ish», «Sifat nazorati».',
      'Chaqiriqni (CTA) boshida qo‘yma — faqat OXIRGI bo‘lakda: masalan «Bepul o‘lchov — Directga yozing».',
      tracks.length ? 'MUSIQA: kutubxonadan mavzu kayfiyatiga mos trekni tanla (zamonaviy, ritmli, premium).' : '',
    ].filter((s) => s !== '').join('\n'),
    content,
    schema: planSchema(tracks),
    effort: 'high',
    maxTokens: 16000,
    purpose: 'bot:video',
  });
}

function cleanPlan(plan, clips, tracks = []) {
  const segs = [];
  let total = 0;
  for (const s of plan.segments || []) {
    const c = clips[Number(s.clip) - 1];
    if (!c) continue;
    let start = Math.max(0, Number(s.start) || 0);
    let end = Math.min(c.duration - 0.05, Number(s.end) || 0);
    if (end - start > 6) end = start + 6;
    if (end - start < MIN_SEG) continue; // o'tish (crossfade) uchun bo'lak yetarlicha uzun bo'lsin
    if (total + (end - start) > VIDEO_LIMITS.maxTotalSec) break;
    total += end - start;
    segs.push({ clipIndex: Number(s.clip) - 1, start, end, caption: String(s.caption || '').slice(0, 80) });
  }
  if (!segs.length) {
    // reja yaroqsiz bo'lsa — har klipning o'rtasidan 4 soniyadan
    for (const [i, c] of clips.entries()) {
      const len = Math.min(3, c.duration - 0.05);
      if (len < MIN_SEG) continue;
      const start = Math.max(0, c.duration / 2 - len / 2);
      segs.push({ clipIndex: i, start, end: start + len, caption: '' });
    }
  }
  const music = tracks.includes(plan.music) ? plan.music : '';
  return { title: String(plan.title || 'Montaj').slice(0, 100), post: String(plan.post || ''), segments: segs, total, music };
}

// ---------------------------------------------------------------- Asosiy jarayon (navbat bilan, bittadan)
let queue = Promise.resolve();
let waiting = 0;

/**
 * Montajni navbatga qo'yadi va darhol qaytadi. Natija (yoki xato) to'g'ridan-to'g'ri Telegram chatiga yuboriladi.
 * clips: [{ fileId }]
 */
export function enqueueMontage({ chatId, clips, topic, music = null }) {
  waiting++;
  const position = waiting;
  queue = queue.then(() => montage({ chatId, clips, topic, music })).catch(() => {}).finally(() => { waiting--; });
  return { position };
}

/** music: { fileId } — rahbar yuborgan audio fayl (ixtiyoriy) */
async function montage({ chatId, clips, topic, music }) {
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

    // Fon musiqasi: rahbar yuborgan fayl > serverdagi kutubxona
    let musicFile = null;
    if (music?.fileId) {
      musicFile = join(dir, 'music');
      await download(music.fileId, musicFile);
      if (!(await probe(musicFile)).hasAudio) musicFile = null;
    }
    const tracks = musicFile ? [] : await musicLibrary();

    await say(chatId, '🧠 Claude Opus 5.5 kadrlarni ko‘rib, montaj rejasini tuzmoqda…');
    const plan = cleanPlan(await makePlan(info, topic, tracks), info, tracks);
    if (!musicFile && plan.music) musicFile = join(musicDir(), plan.music);

    await say(chatId, `✂️ Montaj qilinmoqda: ${plan.segments.length} ta bo‘lak, ~${Math.round(plan.segments.reduce((a, s) => a + s.end - s.start, 0))} soniya${musicFile ? ', fon musiqasi bilan' : ''}…`);
    const parts = [];
    for (const [i, s] of plan.segments.entries()) parts.push(await renderSegment(s, info[s.clipIndex], dir, i));
    const { out } = await assemble(parts, dir, musicFile);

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
    if (!musicFile) await say(chatId, 'ℹ️ Fon musiqasi qo‘yilmadi: keyingi safar kliplar bilan birga musiqa faylini (mp3) ham yuboring.');
  } catch (e) {
    console.error('[video]', e.message);
    await say(chatId, `❌ Montaj bo‘lmadi: ${escHtml(e.message)}`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

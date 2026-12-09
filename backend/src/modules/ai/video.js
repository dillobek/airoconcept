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
function enqueue(job) {
  waiting++;
  const position = waiting;
  queue = queue.then(job).catch(() => {}).finally(() => { waiting--; });
  return { position };
}

/**
 * Montajni navbatga qo'yadi va darhol qaytadi. Natija (yoki xato) to'g'ridan-to'g'ri Telegram chatiga yuboriladi.
 * clips: [{ fileId }]
 */
export function enqueueMontage({ chatId, clips, topic, music = null }) {
  return enqueue(() => montage({ chatId, clips, topic, music }));
}
/** Rasmlardan motion grafika video (Ken Burns harakati, animatsiyali sarlavhalar, intro/outro) */
export function enqueueMotion({ chatId, photos, topic, music = null }) {
  return enqueue(() => withJob(chatId, (dir) => motionJob({ chatId, photos, topic, music, dir })));
}
/** AI video generatsiya (Gemini Omni) — matn va/yoki rasmlardan */
export function enqueueAiVideo({ chatId, photos, topic, music = null }) {
  return enqueue(() => withJob(chatId, (dir) => aiVideoJob({ chatId, photos, topic, music, dir })));
}

/** Umumiy: vaqtinchalik papka, xatoni chatga yozish, tozalash */
async function withJob(chatId, fn) {
  await mkdir(workRoot(), { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(workRoot(), 'job-'));
  try {
    if (!(await ffmpegReady())) throw new Error('Serverda ffmpeg o‘rnatilmagan (apt install ffmpeg fonts-dejavu-core)');
    await fn(dir);
  } catch (e) {
    console.error('[video]', e.message);
    await say(chatId, `❌ Video bo‘lmadi: ${escHtml(e.message)}`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Rahbar yuborgan musiqa yoki kutubxona */
async function resolveMusic(music, dir) {
  if (music?.fileId) {
    const f = join(dir, 'music');
    await download(music.fileId, f);
    if ((await probe(f)).hasAudio) return { file: f, tracks: [] };
  }
  return { file: null, tracks: await musicLibrary() };
}

/** Tayyor videoni yuborish (+ post matni) */
async function sendResult(chatId, out, plan, musicFile) {
  const size = (await stat(out)).size;
  if (size > 49 * 1024 * 1024) throw new Error('Tayyor video 50 MB dan katta — kamroq material yuboring');
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', `🎬 ${plan.title || 'Video'}`.slice(0, 1000));
  form.append('supports_streaming', 'true');
  form.append('width', String(W));
  form.append('height', String(H));
  form.append('video', new Blob([await readFile(out)], { type: 'video/mp4' }), 'video.mp4');
  await tg('sendVideo', form);
  if (plan.post) await say(chatId, `📝 <b>Post matni</b>\n\n${escHtml(plan.post).slice(0, 3900)}`);
  if (!FONT) await say(chatId, 'ℹ️ Serverda shrift topilmadi — ekrandagi yozuvlar qo‘yilmadi (apt install fonts-dejavu-core).');
  if (!musicFile) await say(chatId, 'ℹ️ Fon musiqasi qo‘yilmadi: keyingi safar musiqa faylini (mp3) ham yuboring.');
}

/** Telegram rasmlarini yuklab, JPEG ga keltirish (+ Claude uchun kichik nusxa) */
async function loadPhotos(photos, dir) {
  const out = [];
  for (const [i, p] of photos.entries()) {
    const raw = join(dir, `photo${i}`);
    await download(p.fileId, raw);
    const jpg = join(dir, `photo${i}.jpg`);
    const small = join(dir, `photo${i}_s.jpg`);
    await run(FFMPEG, ['-y', '-v', 'error', '-i', raw, '-frames:v', '1', '-vf', "scale='min(2160,iw)':-2", '-q:v', '2', jpg], { timeout: 60_000 });
    await run(FFMPEG, ['-y', '-v', 'error', '-i', jpg, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '5', small], { timeout: 60_000 });
    if (!existsSync(jpg)) throw new Error(`${i + 1}-rasmni o‘qib bo‘lmadi`);
    out.push({ file: jpg, preview: (await readFile(small)).toString('base64') });
  }
  return out;
}

// ---------------------------------------------------------------- Motion grafika
const MOVES = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down'];

/** Ken Burns harakati: zoompan ifodalari (on — kadr raqami, N — jami kadrlar) */
function moveExpr(move, N) {
  const p = `(on/${N})`;
  const cx = "iw/2-(iw/zoom/2)", cy = "ih/2-(ih/zoom/2)";
  switch (move) {
    case 'zoom_out': return { z: `1.18-0.18*${p}`, x: cx, y: cy };
    case 'pan_left': return { z: '1.15', x: `(iw-iw/zoom)*(1-${p})`, y: cy };
    case 'pan_right': return { z: '1.15', x: `(iw-iw/zoom)*${p}`, y: cy };
    case 'pan_up': return { z: '1.15', x: cx, y: `(ih-ih/zoom)*(1-${p})` };
    case 'pan_down': return { z: '1.15', x: cx, y: `(ih-ih/zoom)*${p}` };
    default: return { z: `1+0.18*${p}`, x: cx, y: cy };
  }
}

/** drawtext (silliq paydo bo'ladigan, kontur + soya) */
async function textLayer(dir, name, text, { size, y, dur, delay = 0.15 }) {
  const t = cleanCaption(text);
  if (!t || !FONT) return '';
  const f = join(dir, `${name}.txt`);
  await writeFile(f, wrap(t.toUpperCase(), size > 80 ? 14 : 18));
  const end = Math.max(delay + 0.4, dur - XFADE).toFixed(2);
  return `,drawtext=fontfile='${FONT}':textfile='${f}':fontcolor=white:fontsize=${size}:line_spacing=${Math.round(size / 5)}`
    + `:borderw=${Math.max(3, Math.round(size / 13))}:bordercolor=black@0.55:shadowx=0:shadowy=5:shadowcolor=black@0.45`
    + `:x=(w-text_w)/2:y=${y}`
    + `:alpha='max(0,min(1,min((t-${delay})/0.35,(${end}-t)/0.25)))'`;
}

/**
 * Bitta rasmdan harakatli bo'lak: orqa fon — xiralashtirilgan rasm, oldinda — rasm to'liq ko'rinadi
 * (gorizontal rasmlar ham kesilmaydi), ustidan Ken Burns harakati va yozuv.
 * card: { title, sub } — intro/outro uchun katta sarlavha, fon qoraytiriladi.
 */
async function renderStill({ file, dur, move, caption, card }, dir, i) {
  const out = join(dir, `still${i}.mp4`);
  const N = Math.round(dur * 30);
  const m = moveExpr(move, N);
  const BW = W * 2, BH = H * 2; // katta o'lchamda harakat silliq bo'ladi
  let fc = '[0:v]format=yuv420p,split=2[s1][s2];'
    + `[s1]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},boxblur=40:4,eq=brightness=-0.10[bg];`
    + `[s2]scale=${BW}:${BH}:force_original_aspect_ratio=decrease[fg];`
    + `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p,`
    + `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${N}:s=${W}x${H}:fps=30,`
    + 'eq=contrast=1.05:saturation=1.10';
  if (card) {
    fc += ',drawbox=x=0:y=0:w=iw:h=ih:color=black@0.45:t=fill';
    fc += await textLayer(dir, `card${i}a`, card.title, { size: 96, y: 'h*0.42-text_h/2', dur, delay: 0.2 });
    fc += await textLayer(dir, `card${i}b`, card.sub, { size: 50, y: 'h*0.55', dur, delay: 0.55 });
  } else {
    fc += await textLayer(dir, `cap${i}`, caption, { size: 66, y: 'h*0.73-text_h/2', dur });
  }
  fc += '[v]';
  await run(FFMPEG, ['-y', '-v', 'error', '-i', file,
    '-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-filter_complex', fc, '-map', '[v]', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-t', dur.toFixed(2), out], { timeout: 5 * 60_000 });
  return out;
}

const motionSchema = (n, tracks) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'intro', 'slides', 'outro', 'post', ...(tracks.length ? ['music'] : [])],
  properties: {
    ...(tracks.length ? { music: { type: 'string', enum: ['', ...tracks] } } : {}),
    title: { type: 'string', description: 'Video nomi' },
    intro: {
      type: 'object', additionalProperties: false, required: ['photo', 'title', 'sub'],
      properties: {
        photo: { type: 'integer', description: `Intro foni uchun rasm (1–${n})` },
        title: { type: 'string', description: 'Katta sarlavha, 2–4 so‘z' },
        sub: { type: 'string', description: 'Kichik izoh, 2–5 so‘z yoki bo‘sh' },
      },
    },
    slides: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['photo', 'duration', 'move', 'caption'],
        properties: {
          photo: { type: 'integer', description: `Rasm raqami (1–${n})` },
          duration: { type: 'number', description: '2–4.5 soniya' },
          move: { type: 'string', enum: MOVES, description: 'Kamera harakati' },
          caption: { type: 'string', description: '1–4 so‘z yoki bo‘sh; emoji yo‘q' },
        },
      },
    },
    outro: {
      type: 'object', additionalProperties: false, required: ['photo', 'title', 'sub'],
      properties: {
        photo: { type: 'integer' },
        title: { type: 'string', description: 'Chaqiriq, masalan «Bepul o‘lchov»' },
        sub: { type: 'string', description: 'Masalan «Directga yozing» yoki telefon' },
      },
    },
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

async function motionJob({ chatId, photos, topic, music, dir }) {
  await say(chatId, `📥 ${photos.length} ta rasm yuklanmoqda…`);
  const pics = await loadPhotos(photos, dir);
  const { file: userMusic, tracks } = await resolveMusic(music, dir);

  await say(chatId, '🧠 Claude Opus 5.5 rasmlarni ko‘rib, motion video rejasini tuzmoqda…');
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (albatta bajar):\n${topic || 'Mebel brendi uchun Instagram Reels'}\n\n${pics.length} ta rasm berilgan.`
      + (tracks.length ? `\n\nFon musiqasi kutubxonasi:\n${tracks.join('\n')}` : ''),
  }];
  pics.forEach((p, i) => {
    content.push({ type: 'text', text: `Rasm ${i + 1}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.preview } });
  });
  const plan = await opusCall({
    system: [
      'Sen Airo Concept (buyurtma mebel) brendi uchun motion-dizayner va video montajchisan.',
      'Rasmlardan vertikal 9:16 Reels uchun 15–35 soniyalik motion video rejasini tuz: intro kartochka → slaydlar → outro (chaqiriq).',
      'Slaydlar: har bir rasm 2–4.5 s; eng chiroylisi birinchi; mantiqiy hikoya (umumiy ko‘rinish → detallar → natija yoki jarayon tartibida).',
      'Kamera harakatini kadrga mosla: keng interyer — pan_left/pan_right; detal (tutqich, faktura) — zoom_in; baland shkaf — pan_up; ketma-ket slaydlarda harakatni almashtirib tur.',
      'Bir rasmni ikki marta ishlatish mumkin (boshqa harakat bilan). Yozuvlar: 1–4 so‘z, o‘zbek lotin, emoji va belgilarsiz, har slaydga shart emas.',
      tracks.length ? 'Musiqa: kutubxonadan mos trekni tanla.' : '',
    ].filter(Boolean).join('\n'),
    content,
    schema: motionSchema(pics.length, tracks),
    effort: 'high',
    maxTokens: 8000,
    purpose: 'bot:motion',
  });

  const pic = (k) => pics[Math.min(pics.length, Math.max(1, Number(k) || 1)) - 1].file;
  const items = [];
  items.push({ file: pic(plan.intro?.photo), dur: 2.6, move: 'zoom_in', card: { title: plan.intro?.title || plan.title || 'Airo Concept', sub: plan.intro?.sub || '' } });
  let total = 2.6;
  for (const s of plan.slides || []) {
    const dur = Math.max(2, Math.min(4.5, Number(s.duration) || 3));
    if (total + dur > 55) break;
    items.push({ file: pic(s.photo), dur, move: MOVES.includes(s.move) ? s.move : 'zoom_in', caption: s.caption });
    total += dur;
  }
  if (items.length === 1) pics.forEach((p, i) => items.push({ file: p.file, dur: 3, move: MOVES[i % MOVES.length], caption: '' }));
  items.push({ file: pic(plan.outro?.photo || pics.length), dur: 3, move: 'zoom_out', card: { title: plan.outro?.title || 'Bepul o‘lchov', sub: plan.outro?.sub || 'Directga yozing' } });

  const musicFile = userMusic || (tracks.includes(plan.music) ? join(musicDir(), plan.music) : null);
  await say(chatId, `✨ Motion video yig‘ilmoqda: ${items.length} ta sahna${musicFile ? ', fon musiqasi bilan' : ''}…`);
  const parts = [];
  for (const [i, it] of items.entries()) parts.push(await renderStill(it, dir, i));
  const { out } = await assemble(parts, dir, musicFile);
  await sendResult(chatId, out, plan, musicFile);
}

// ---------------------------------------------------------------- AI video generatsiya
const AI_MAX_SHOTS = 3;
const aiSchema = (n, tracks) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'shots', 'post', ...(tracks.length ? ['music'] : [])],
  properties: {
    ...(tracks.length ? { music: { type: 'string', enum: ['', ...tracks] } } : {}),
    title: { type: 'string' },
    shots: {
      type: 'array',
      description: `1–${AI_MAX_SHOTS} ta kadr (har biri alohida generatsiya qilinadi — har biri pullik)`,
      items: {
        type: 'object', additionalProperties: false, required: ['prompt', 'photos', 'seconds', 'caption'],
        properties: {
          prompt: { type: 'string', description: 'Video generator uchun INGLIZCHA batafsil kinematografik prompt' },
          photos: { type: 'array', items: { type: 'integer' }, description: n ? `Mos rasm raqamlari (1–${n}), 0–3 ta` : 'Bo‘sh massiv' },
          seconds: { type: 'integer', description: '4–10 soniya' },
          caption: { type: 'string', description: 'Ekrandagi yozuv: 1–4 so‘z, o‘zbek lotin, yoki bo‘sh' },
        },
      },
    },
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

async function aiVideoJob({ chatId, photos, topic, music, dir }) {
  const { generateClip } = await import('./video-gen.js');
  const pics = photos.length ? await loadPhotos(photos, dir) : [];
  const { file: userMusic, tracks } = await resolveMusic(music, dir);

  await say(chatId, '🧠 Claude Opus 5.5 AI video ssenariysi va promptlarini yozmoqda…');
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (albatta bajar):\n${topic || 'Mebel brendi uchun premium Reels'}\n\n`
      + (pics.length ? `${pics.length} ta rasm berilgan (mahsulot yoki interyer) — videoda aynan shu mebel ko‘rinsin.` : 'Rasm berilmagan — faqat matndan video.')
      + (tracks.length ? `\n\nFon musiqasi kutubxonasi:\n${tracks.join('\n')}` : ''),
  }];
  pics.forEach((p, i) => {
    content.push({ type: 'text', text: `Rasm ${i + 1}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.preview } });
  });
  const plan = await opusCall({
    system: [
      'Sen Airo Concept (buyurtma mebel) uchun AI video rejissyorisan. Video generator modeli (Gemini Omni) uchun kadrlar rejasini tuz.',
      `Ko‘pi bilan ${AI_MAX_SHOTS} ta kadr, har biri 4–10 s, jami 8–25 s, vertikal 9:16.`,
      'Prompt INGLIZ tilida, aniq va kinematografik bo‘lsin: sahna, mebel (material, rang, faktura), yorug‘lik (soft natural daylight, warm interior light),',
      'kamera harakati (slow dolly-in, smooth orbit, gentle push-in, crane up), kayfiyat (premium, modern, minimal), «photorealistic, 4k commercial» uslubi.',
      'Rasm berilgan bo‘lsa — promptda «keep the furniture exactly as in the reference image» kabi aniq yoz va mos rasm raqamlarini photos ga qo‘y.',
      'Ekranda matn, logotip, suv belgisi yaratma (promptga «no text, no logos» qo‘sh); odam yuzlarini yirik planda ko‘rsatma.',
      'Ovoz: promptda faqat yumshoq atmosfera tovushi so‘ra (musiqa keyin alohida qo‘yiladi).',
    ].join('\n'),
    content,
    schema: aiSchema(pics.length, tracks),
    effort: 'high',
    maxTokens: 6000,
    purpose: 'bot:aivideo',
  });

  const shots = (plan.shots || []).slice(0, AI_MAX_SHOTS).filter((s) => s.prompt);
  if (!shots.length) throw new Error('Claude kadrlar rejasini bermadi — ko‘rsatmani aniqroq yozib qayta urinib ko‘ring');
  const clips = [];
  for (const [i, s] of shots.entries()) {
    await say(chatId, `🎞 AI video: ${i + 1}/${shots.length}-kadr yaratilmoqda (${Math.round(s.seconds) || 8} s, bir necha daqiqa)…`);
    const refs = (s.photos || []).map((k) => pics[Number(k) - 1]).filter(Boolean).slice(0, 3);
    const images = [];
    for (const r of refs) images.push({ data: (await readFile(r.file)).toString('base64'), mime: 'image/jpeg' });
    const buf = await generateClip({ prompt: s.prompt, images, seconds: Math.max(4, Math.min(10, s.seconds || 8)) });
    const file = join(dir, `gen${i}.mp4`);
    await writeFile(file, buf);
    const p = await probe(file);
    if (!p.hasVideo || p.duration < 1) throw new Error(`${i + 1}-kadr bo‘sh qaytdi`);
    clips.push({ file, ...p, caption: s.caption });
  }

  const musicFile = userMusic || (tracks.includes(plan.music) ? join(musicDir(), plan.music) : null);
  await say(chatId, `✂️ Kadrlar birlashtirilmoqda${musicFile ? ', fon musiqasi bilan' : ''}…`);
  const parts = [];
  for (const [i, c] of clips.entries()) {
    parts.push(await renderSegment({ start: 0, end: Math.max(MIN_SEG, c.duration - 0.05), caption: c.caption }, c, dir, i));
  }
  const { out } = await assemble(parts, dir, musicFile);
  await sendResult(chatId, out, plan, musicFile);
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

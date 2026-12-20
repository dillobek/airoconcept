// Premium video montaj (rahbar boti). Claude Opus 5.5 — rejissyor: kadrlarni ko'radi, nutqni o'qiydi, montaj rejasini
// tuzadi. Bajaruvchi — bepul vositalar (deploy/install-video-tools.sh bilan o'rnatiladi):
//   ffmpeg              — kesish, rang (LUT yoki iliq «premium» grade), barqarorlashtirish (vidstab), subtitr (libass)
//   PySceneDetect       — kliplarni sahnalarga bo'lish (Opus har sahnadan kadr ko'radi)
//   librosa             — musiqa zarbalari: kesishlar ritmga tushadi
//   faster-whisper      — gapirilgan videoda so'zma-so'z matn: pauza va qayta olingan joylarni kesish, karaoke-subtitr
//   DeepFilterNet       — ovozdagi shovqinni (stanok, shamol) tozalash
//   edge-tts / Gemini   — o'zbekcha diktor (ixtiyoriy)
//   HyperFrames + GSAP  — animatsiyali intro/outro kartochkalari
// Biror vosita o'rnatilmagan bo'lsa — o'sha qadam oddiyroq usulda bajariladi, video baribir chiqadi.
//
// Rejimlar: broll — gapirmasdan olingan kliplar (ishlab chiqarish, mahsulot, interyer);
//           talk  — gapirib olingan video (usta, menejer, mijoz fikri) + ixtiyoriy qo'shimcha kadrlar (B-roll);
//           motion — rasmlardan; ai — Gemini Omni generatsiya;
//           story — «hikoya Reels»: rasm/videolar + diktor + so'zma-so'z serif subtitr + logotip (namuna uslubi).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { config } from '../../core/config.js';
// Kliplar rahbar botiga yuboriladi — file_id faqat o'sha botda ishlaydi, natija ham o'sha botdan qaytadi
import { bossState as telegramState, escHtml } from '../../core/telegram.js';
import { opusCall, topCall } from './ai.js';
import { getSettingValue } from './ai-config.js';
import { findCandidates, previewFile, trackFile, attribution, musicSources } from './music.js';
import { detectScenes, detectBeats, transcribe, denoise, hyperframesRender, gsapFile, toolsStatus } from './video-tools.js';
import { speak, ttsReady, cleanSpeech } from './tts.js';
import { generateImage, imageGenInfo, editImage } from './image-gen.js';

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const pick = (list) => list.find((f) => f && existsSync(f)) || null;
const MONT_DIRS = ['/usr/share/fonts/opentype/montserrat', '/usr/share/fonts/truetype/montserrat'];
const mont = (...names) => MONT_DIRS.flatMap((d) => names.flatMap((n) => [`${d}/Montserrat-${n}.otf`, `${d}/Montserrat-${n}.ttf`]));
const FONT = pick([process.env.VIDEO_FONT, ...mont('ExtraBold', 'Bold'), '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf']);
const FONT_MED = pick([...mont('SemiBold', 'Medium'), FONT]);
const FONT_DIR = FONT ? dirname(FONT) : null;
const FONT_NAME = FONT && /montserrat/i.test(FONT) ? 'Montserrat' : 'DejaVu Sans';

export const VIDEO_LIMITS = { maxClips: 10, maxClipBytes: 20 * 1024 * 1024, maxTotalSec: 90 };
const W = 1080, H = 1920;
const XFADE = 0.35; // bo'laklar orasidagi silliq o'tish
const MIN_SEG = 1.2;
const INTRO_SEC = 2.2, OUTRO_SEC = 3;
const ACCENT = '#C8A46A'; // brendning oltin-yog'och aksenti

const BASE_DIR = existsSync('/var/lib/airoconcept') ? '/var/lib/airoconcept' : null;
const workRoot = () => process.env.VIDEO_WORK_DIR || (BASE_DIR ? join(BASE_DIR, 'video') : join(tmpdir(), 'airo-video'));
/** Brend rang palitrasi (.cube LUT): /var/lib/airoconcept/brand.cube yoki VIDEO_LUT. Bo'lmasa — o'rnatilgan iliq grade */
const lutFile = () => pick([process.env.VIDEO_LUT, BASE_DIR && join(BASE_DIR, 'brand.cube')]);
const brandName = async () => ((await getSettingValue('video_brand')) || process.env.VIDEO_BRAND || 'AIRO CONCEPT').slice(0, 30);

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
  if (!res.ok) throw new Error(`Faylni yuklab bo‘lmadi (${res.status})`);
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

async function frameAt(file, t, jpg, width = 480) {
  await run(FFMPEG, ['-y', '-v', 'error', '-ss', Math.max(0, t).toFixed(2), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', width > 600 ? '2' : '6', jpg], { timeout: 60_000 });
  return existsSync(jpg);
}

/** Klipdan teng oraliqda kadrlar (Claude ko'rishi uchun) */
async function frames(file, duration, dir, idx, max = 10) {
  const n = Math.min(max, Math.max(3, Math.round(duration / 1.5)));
  const out = [];
  for (let k = 0; k < n; k++) {
    const t = Math.max(0, Math.min(duration - 0.1, (duration * (k + 0.5)) / n));
    const jpg = join(dir, `f${idx}_${k}.jpg`);
    if (await frameAt(file, t, jpg)) out.push({ t: Number(t.toFixed(1)), data: (await readFile(jpg)).toString('base64') });
  }
  return out;
}

/** Sahnalar bo'yicha kadrlar: har sahna o'rtasidan bittadan (PySceneDetect bo'lmasa — teng oraliqda) */
async function sceneFrames(clip, dir, idx, quota) {
  let scenes = (await detectScenes(clip.file))?.filter(([s, e]) => e - s >= 0.6) || [];
  if (scenes.length < 2) return { scenes: null, frames: await frames(clip.file, clip.duration, dir, idx, quota) };
  if (scenes.length > quota) scenes = Array.from({ length: quota }, (_, k) => scenes[Math.floor((k * scenes.length) / quota)]);
  const out = [];
  for (const [k, [s, e]] of scenes.entries()) {
    const t = (s + e) / 2;
    const jpg = join(dir, `f${idx}_${k}.jpg`);
    if (await frameAt(clip.file, t, jpg)) out.push({ t: Number(t.toFixed(1)), scene: [Number(s.toFixed(1)), Number(e.toFixed(1))], data: (await readFile(jpg)).toString('base64') });
  }
  return { scenes, frames: out };
}

/**
 * Ekrandagi yozuvni tozalash: emoji va shrift chizolmaydigan belgilar olib tashlanadi
 * (aks holda «□» kvadrat chiqadi).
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

const FIT = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30`;
/** Rang: brend LUT yoki iliq «premium» grade (yog'och tonlari, yumshoq kontrast, sezilmas vinyetka) */
function grade() {
  const lut = lutFile();
  return lut
    ? `lut3d=file='${lut}':interp=tetrahedral,unsharp=5:5:0.35`
    : 'eq=contrast=1.07:saturation=1.08:gamma=0.98,colorbalance=rs=0.025:bs=-0.025:rh=0.03:bh=-0.03,vignette=angle=0.32,unsharp=5:5:0.35';
}
const AUDIO_FMT = 'aformat=sample_rates=44100:channel_layouts=stereo';
/** Nutq: past shovqinni kesish, kompressiya, ravshanlik */
const VOICE_FX = 'highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=120:makeup=2,equalizer=f=3200:t=q:w=1.2:g=2';

/** Premium yozuv: pastdan sirpanib, silliq paydo bo'ladi (kontursiz, yumshoq soya) */
async function titleLayer(dir, name, text, { size = 62, y = 'h*0.72', dur, delay = 0.2, font = FONT, color = 'white', upper = true }) {
  const t = cleanCaption(text);
  if (!t || !font) return '';
  const f = join(dir, `${name}.txt`);
  await writeFile(f, wrap(upper ? t.toUpperCase() : t, size > 80 ? 14 : 20));
  const end = Math.max(delay + 0.5, dur - XFADE - 0.05).toFixed(2);
  const p = `min(1,max(0,(t-${delay})/0.45))`;
  return `,drawtext=fontfile='${font}':textfile='${f}':fontcolor=${color}:fontsize=${size}:line_spacing=${Math.round(size / 4)}`
    + ':shadowx=0:shadowy=4:shadowcolor=black@0.55:borderw=2:bordercolor=black@0.3'
    + `:x=(w-text_w)/2:y='${y}-text_h/2+40*(1-${p})'`
    + `:alpha='max(0,min(1,min((t-${delay})/0.45,(${end}-t)/0.3)))'`;
}

/** Gapirmasdan olingan bo'lak: 9:16, barqarorlashtirish (kerak bo'lsa), rang, premium yozuv */
async function renderShot(seg, clip, dir, i, { caption = true } = {}) {
  const dur = seg.end - seg.start;
  const out = join(dir, `seg${i}.mp4`);
  let pre = '';
  if (seg.stabilize && (await toolsStatus()).vidstab) {
    const trf = join(dir, `stab${i}.trf`);
    try {
      await run(FFMPEG, ['-y', '-v', 'error', '-ss', seg.start.toFixed(2), '-t', dur.toFixed(2), '-i', clip.file,
        '-vf', `vidstabdetect=shakiness=6:accuracy=12:result='${trf}'`, '-f', 'null', '-'], { timeout: 5 * 60_000 });
      if (existsSync(trf)) pre = `vidstabtransform=input='${trf}':smoothing=20:zoom=4,`;
    } catch (e) { console.error('[vidstab]', e.message); }
  }
  let vf = `${pre}${FIT},${grade()}`;
  if (caption) vf += await titleLayer(dir, `cap${i}`, seg.caption, { dur });
  const args = ['-y', '-v', 'error', '-ss', seg.start.toFixed(2), '-t', dur.toFixed(2), '-i', clip.file];
  if (!clip.hasAudio) args.push('-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  args.push('-map', '0:v:0', '-map', clip.hasAudio ? '0:a:0' : '1:a:0', '-vf', vf, '-af', AUDIO_FMT,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '160k', '-t', dur.toFixed(2), out);
  await run(FFMPEG, args, { timeout: 8 * 60_000 });
  return out;
}

// ---------------------------------------------------------------- Intro / outro kartochkalari
const htmlEsc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** HyperFrames kompozitsiyasi: fon kadri sekin yaqinlashadi, brend, sarlavha, oltin chiziq, izoh — GSAP animatsiyasi */
function cardHtml({ title, sub, brand, dur }) {
  const clip = (track) => `class="clip" data-start="0" data-duration="${dur}" data-track-index="${track}"`;
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#000}
#stage{position:relative;width:${W}px;height:${H}px;overflow:hidden;font-family:Montserrat,'DejaVu Sans',sans-serif}
#bg{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;filter:brightness(.55) saturate(1.05)}
#shade{position:absolute;left:0;top:0;width:100%;height:100%;background:linear-gradient(180deg,rgba(0,0,0,.25) 0%,rgba(0,0,0,.05) 40%,rgba(0,0,0,.7) 100%)}
#brand{position:absolute;top:230px;left:0;right:0;text-align:center;color:#EAD9B8;letter-spacing:14px;font-size:34px;font-weight:600}
#title{position:absolute;left:80px;right:80px;top:760px;color:#fff;font-size:100px;line-height:1.06;font-weight:800;text-align:center;text-transform:uppercase}
#line{position:absolute;left:430px;top:1050px;width:220px;height:6px;background:${ACCENT};transform-origin:50% 50%}
#sub{position:absolute;left:80px;right:80px;top:1100px;color:#F4EEE4;font-size:48px;font-weight:500;text-align:center}
</style></head><body>
<div id="stage" data-composition-id="card" data-start="0" data-duration="${dur}" data-width="${W}" data-height="${H}" data-fps="30">
<img id="bg" ${clip(0)} src="bg.jpg">
<div id="shade" ${clip(1)}></div>
<div id="brand" ${clip(2)}>${htmlEsc(brand)}</div>
<div id="title" ${clip(3)}>${htmlEsc(title)}</div>
<div id="line" ${clip(4)}></div>
<div id="sub" ${clip(5)}>${htmlEsc(sub)}</div>
<script src="gsap.min.js"></script>
<script>
const tl = gsap.timeline({ paused: true });
tl.fromTo('#bg', { scale: 1.14 }, { scale: 1.0, duration: ${dur}, ease: 'none' }, 0)
  .from('#brand', { opacity: 0, y: -24, duration: 0.6, ease: 'power2.out' }, 0.1)
  .from('#title', { opacity: 0, y: 70, duration: 0.8, ease: 'power3.out' }, 0.25)
  .from('#line', { scaleX: 0, duration: 0.7, ease: 'power2.out' }, 0.6)
  .from('#sub', { opacity: 0, y: 30, duration: 0.6, ease: 'power2.out' }, 0.8);
window.__timelines = window.__timelines || {};
window.__timelines.card = tl;
</script>
</div></body></html>`;
}

async function renderCard({ title, sub, bg, dur, kind }, dir, i) {
  const out = join(dir, `card${i}.mp4`);
  const brand = await brandName();
  const gsap = gsapFile();
  if (!bg || !existsSync(bg)) { // fon kadri olinmagan bo'lsa — to'q yog'och rangidagi fon
    bg = join(dir, `card_bg${i}.jpg`);
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x2A211B:s=${W}x${H}`, '-frames:v', '1', bg], { timeout: 30_000 });
  }
  if (gsap) {
    const pdir = join(dir, `hf${i}`);
    await mkdir(pdir, { recursive: true });
    await copyFile(bg, join(pdir, 'bg.jpg'));
    await copyFile(gsap, join(pdir, 'gsap.min.js'));
    await writeFile(join(pdir, 'index.html'), cardHtml({ title: cleanCaption(title), sub: cleanCaption(sub), brand, dur }));
    if (await renderHfProject(pdir, dur, out)) return out;
  }
  // Zaxira: ffmpeg bilan (xiralashgan fon, Ken Burns, animatsiyali yozuvlar)
  return renderStill({ file: bg, dur, move: kind === 'intro' ? 'zoom_in' : 'zoom_out', card: { title, sub, brand } }, dir, `c${i}`);
}

/** HyperFrames loyihasini render qilib, montaj formatiga (1080x1920, 30 fps, jim ovoz yo'lagi) keltirish */
async function renderHfProject(pdir, dur, out) {
  const raw = join(pdir, 'out.mp4');
  if (!(await hyperframesRender(pdir, raw))) return false;
  try {
    await run(FFMPEG, ['-y', '-v', 'error', '-i', raw, '-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-map', '0:v:0', '-map', '1:a:0', '-vf', `${FIT},format=yuv420p,tpad=stop_mode=clone:stop_duration=1`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17',
      '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-t', dur.toFixed(2), out], { timeout: 3 * 60_000 });
    return existsSync(out) && (await probe(out)).duration >= dur - 0.2;
  } catch (e) { console.error('[hyperframes]', e.message); return false; }
}

// ---------------------------------------------------------------- Claude yozgan animatsiya sahnalari (HyperFrames)
// Claude har bir sahnani HTML + CSS + GSAP kodi qilib yozadi; bu yerda u xavfsiz «ramka»ga solinadi va render qilinadi.
// Sahna faqat berilgan rasmlarni (p1.jpg, p2.jpg …) ishlatadi; tashqi manzil, skript, tarmoq va tasodifiylik taqiqlanadi.
const SCENE_LIMIT = 20_000;
const BAD_CODE = /\b(?:https?|wss?|ftp|file):|\/\/[a-z0-9-]+\.[a-z]{2,}|\b(?:data|blob|javascript):(?=\S)|<\s*\/?\s*(?:script|iframe|object|embed|link|meta|base|style|form|frame)\b|@import|\bimport\s*\(|\brequire\s*\(|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|\beval\s*\(|new\s+Function|setTimeout|setInterval|requestAnimationFrame|Math\.random|Date\.now|new\s+Date|performance\.now|document\.write|\.(?:inner|outer)HTML|insertAdjacentHTML|\blocation\b|window\.open|localStorage|sessionStorage|navigator\.|\bon[a-z]+\s*=/i;
const ASSET_REF = /p(\d{1,2})\.jpg/g;

/** Kodni tekshirish: xato bo'lsa sababini qaytaradi, toza bo'lsa null */
export function checkSceneCode({ html = '', css = '', js = '' }, nPhotos) {
  for (const [name, v] of [['html', html], ['css', css], ['js', js]]) {
    if (String(v).length > SCENE_LIMIT) return `${name} juda uzun`;
    const m = BAD_CODE.exec(String(v));
    if (m) return `${name}: taqiqlangan «${m[0]}»`;
  }
  // rasm manbalari faqat p1.jpg … pN.jpg bo'lsin
  for (const m of String(html).matchAll(/\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) if (!/^p\d{1,2}\.jpg$/.test(m[1])) return `html: ruxsatsiz manba «${m[1]}»`;
  // SVG: faqat ichki havolalar (<use href="#id">); tashqi rasm/fayl yuklaydigan <image>, <use href="fayl"> yo'q
  if (/<\s*(?:image|feImage|video|audio|source|track)\b/i.test(html)) return 'html: ruxsatsiz media elementi';
  for (const m of String(html).matchAll(/\bhref\s*=\s*["']?([^"'\s>]+)/gi)) if (!m[1].startsWith('#')) return `html: ruxsatsiz havola «${m[1]}»`;
  // url(...) — faqat berilgan rasm yoki SVG ichidagi gradient/niqob (#id)
  for (const m of `${html} ${css}`.matchAll(/url\(\s*["']?([^"')]*)/gi)) if (!/^(?:p\d{1,2}\.jpg|#[\w-]+)$/.test(m[1])) return `css: ruxsatsiz manba «${m[1]}»`;
  for (const m of `${html}${css}${js}`.matchAll(ASSET_REF)) if (Number(m[1]) < 1 || Number(m[1]) > nPhotos) return `mavjud bo‘lmagan rasm p${m[1]}.jpg`;
  return null;
}

/** Claude sahnasini HyperFrames kompozitsiyasiga o'rash */
export function sceneHtml({ html, css, js }, dur) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
:root{--wood:#2A211B;--gold:${ACCENT};--cream:#F4EEE4;--ink:#141110;--sage:#7D8A74}
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#141110}
#stage{position:relative;width:${W}px;height:${H}px;overflow:hidden;font-family:Montserrat,'DejaVu Sans',sans-serif;color:#fff}
#root{position:absolute;left:0;top:0;width:${W}px;height:${H}px;overflow:hidden}
#root *{box-sizing:border-box}
#root img{display:block}
${css}
</style></head><body>
<div id="stage" data-composition-id="scene" data-start="0" data-duration="${dur}" data-width="${W}" data-height="${H}" data-fps="30">
<div id="root" class="clip" data-start="0" data-duration="${dur}" data-track-index="0">
${html}
</div>
<script src="gsap.min.js"></script>
<script>
const D = ${dur};
const tl = gsap.timeline({ paused: true, defaults: { ease: 'power3.out' } });
(function (tl, D, gsap) {
${js}
})(tl, D, gsap);
tl.to({}, { duration: D }, 0);
window.__timelines = window.__timelines || {};
window.__timelines.scene = tl;
</script>
</div></body></html>`;
}

/** Bitta sahnani render qilish. Kod xavfli yoki render bo'lmasa — null (zaxira usul ishlatiladi) */
async function renderCodeScene(scene, pics, dir, i) {
  const why = checkSceneCode(scene, pics.length);
  if (why) { console.error(`[scene ${i}] rad etildi: ${why}`); return null; }
  const gsap = gsapFile();
  if (!gsap) return null;
  const pdir = join(dir, `scene${i}`);
  await mkdir(pdir, { recursive: true });
  await copyFile(gsap, join(pdir, 'gsap.min.js'));
  const used = new Set([...`${scene.html}${scene.css}${scene.js}`.matchAll(ASSET_REF)].map((m) => Number(m[1])));
  for (const k of used) await copyFile(pics[k - 1].file, join(pdir, `p${k}.jpg`));
  await writeFile(join(pdir, 'index.html'), sceneHtml(scene, scene.duration));
  const out = join(dir, `scene${i}.mp4`);
  return (await renderHfProject(pdir, scene.duration, out)) ? out : null;
}

// ---------------------------------------------------------------- Musiqa, zarbalar, diktor, subtitr
/** Musiqani tayyorlash: tanlangan joyidan (namunada eshitilgan qism), boshidagi jimliksiz */
async function prepMusic(file, start, dir, len) {
  const out = join(dir, `music_${Date.now()}.wav`);
  await run(FFMPEG, ['-y', '-v', 'error', '-ss', Math.max(0, start).toFixed(1), '-i', file, '-t', len.toFixed(1),
    '-af', `silenceremove=start_periods=1:start_threshold=-45dB,${AUDIO_FMT}`, out], { timeout: 2 * 60_000 });
  return out;
}

/** Namunada eshitilgan joy (music.js previewFile bilan bir xil hisob) — video ham shu joydan boshlanadi */
const previewStart = (c) => (c?.src === 'own' || !c?.duration ? 0 : c.duration > 70 ? Math.min(c.duration * 0.25, c.duration - 35) : 0);

/**
 * Kesishlarni musiqa zarbasiga moslash: har «moslashuvchan» bo'lakni eng yaqin (oldingi) zarbagacha qisqartiramiz,
 * shunda o'tish (crossfade) o'rtasi aynan zarbaga tushadi.
 */
function beatFit(durs, flex, beats, D) {
  const use = [...durs];
  let cursor = 0;
  for (let i = 0; i < durs.length; i++) {
    if (flex[i] && i < durs.length - 1) {
      const lo = cursor + MIN_SEG, hi = cursor + durs[i] - D / 2;
      const cands = beats.filter((b) => b >= lo && b <= hi);
      if (cands.length) use[i] = Math.max(MIN_SEG, Math.min(durs[i], cands[cands.length - 1] - cursor + D / 2));
    }
    cursor += use[i] - D;
  }
  return use;
}

/** Diktor: har gap alohida ovozlanadi va ketma-ket joylanadi → bitta ovoz yo'lagi + gaplar vaqtlari */
async function buildVoice(lines, dir, voice, startAt) {
  const parts = [];
  for (const [k, text] of lines.entries()) {
    const mp3 = join(dir, `vo${k}.mp3`);
    if (await speak(text, mp3, voice).catch(() => false)) parts.push({ file: mp3, dur: (await probe(mp3)).duration, text });
  }
  if (!parts.length) return null;
  let t = startAt;
  const timed = parts.map((p) => { const r = { ...p, start: t, end: t + p.dur }; t += p.dur + 0.35; return r; });
  const out = join(dir, 'voice.wav');
  const args = ['-y', '-v', 'error'];
  for (const p of timed) args.push('-i', p.file);
  const f = timed.map((p, k) => { const ms = Math.round(p.start * 1000); return `[${k}:a]${AUDIO_FMT},adelay=${ms}|${ms}[d${k}]`; });
  f.push(timed.length > 1 ? `${timed.map((_, k) => `[d${k}]`).join('')}amix=inputs=${timed.length}:normalize=0:duration=longest[o]` : '[d0]anull[o]');
  args.push('-filter_complex', f.join(';'), '-map', '[o]', out);
  await run(FFMPEG, args, { timeout: 2 * 60_000 });
  return { file: out, lines: timed.map(({ start, end, text }) => ({ start, end, text })), end: t };
}

const assTime = (s) => {
  const cs = Math.max(0, Math.round(s * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
};
const assText = (s) => String(s).replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim();
const ACCENT_ASS = '&H006AA4C8&'; // #C8A46A → &HBBGGRR

/** Gapdagi so'zlarga taxminiy vaqt (diktor matni uchun — uzunligiga qarab) */
function wordsFromLine(text, start, end) {
  const ws = assText(text).split(' ').filter(Boolean);
  const total = ws.reduce((a, w) => a + w.length + 1, 0) || 1;
  let t = start;
  return ws.map((w) => { const d = ((w.length + 1) / total) * (end - start); const r = [t, t + d, w]; t += d; return r; });
}

/**
 * Karaoke-subtitr (ASS): 2–4 so'zli iboralar, aytilayotgan so'z oltin rangda va biroz kattalashadi.
 * words: [[start, end, word]] — yakuniy video vaqtida
 */
async function writeAss(words, file) {
  const chunks = [];
  let cur = [];
  for (const [k, w] of words.entries()) {
    cur.push(w);
    const next = words[k + 1];
    const endSentence = /[.!?…]$/.test(w[2]);
    const chars = cur.reduce((a, x) => a + x[2].length + 1, 0);
    if (cur.length >= 4 || !next || endSentence || next[0] - w[1] > 0.5 || chars > 24) { chunks.push(cur); cur = []; }
  }
  const ev = [];
  for (const [ci, ch] of chunks.entries()) {
    const texts = ch.map((w) => assText(w[2]).toUpperCase());
    const nextChunk = chunks[ci + 1]?.[0]?.[0] ?? Infinity;
    ch.forEach((w, j) => {
      const s = w[0];
      const e = j < ch.length - 1 ? ch[j + 1][0] : Math.min(w[1] + 0.25, nextChunk); // keyingi ibora bilan ustma-ust tushmasin
      if (e - s < 0.04) return;
      const line = texts.map((t, k) => (k === j ? `{\\c${ACCENT_ASS}\\fscx108\\fscy108}${t}{\\c&H00FFFFFF&\\fscx100\\fscy100}` : t)).join(' ');
      ev.push(`Dialogue: 0,${assTime(s)},${assTime(e)},Sub,,0,0,0,,${line}`);
    });
  }
  await writeFile(file, [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'ScaledBorderAndShadow: yes', 'WrapStyle: 0', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Sub,${FONT_NAME},76,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,1,0,1,5,3,2,90,90,560,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...ev, '',
  ].join('\n'));
  return file;
}

// ---------------------------------------------------------------- Yakuniy yig'ish
/**
 * Bo'laklarni bitta videoga yig'ish.
 * opts.mode: 'broll' | 'talk' | 'motion' | 'ai' — talk'da kesishlar keskin (nutq buzilmasin), boshqalarda crossfade
 * opts.flex: qaysi bo'laklarni musiqa zarbasiga moslab qisqartirish mumkin
 * opts.music: { file, start } — fon musiqasi; opts.voice: diktor yo'lagi fayli; opts.ass: subtitr fayli
 */
async function assemble(parts, dir, opts = {}) {
  const { music = null, mode = 'broll', flex = [], voice = null, ass = null, logo = null, fontsdir = FONT_DIR } = opts;
  const story = mode === 'story';
  const talk = mode === 'talk';
  const durs = [];
  for (const p of parts) durs.push((await probe(p)).duration);
  const n = parts.length;
  const D = n < 2 ? 0 : opts.xfade ?? (talk ? 0 : XFADE);
  const est = durs.reduce((a, b) => a + b, 0);
  let musicFile = null;
  let use = [...durs];
  if (music?.file) {
    musicFile = await prepMusic(music.file, music.start || 0, dir, est + 8);
    if (!talk) {
      const b = await detectBeats(musicFile, est + 8);
      if (b?.beats?.length > 4) use = beatFit(durs, flex, b.beats, D);
    }
  }
  // Merge at most two video streams at a time. A balanced merge keeps both
  // decoder memory and the number of re-encodes bounded as the montage grows.
  let group = parts.map((file, i) => ({ file, duration: use[i] }));
  const intermediate = [];
  const renderId = crypto.randomBytes(4).toString('hex');
  try {
    let level = 0;
    while (group.length > 1) {
      const next = [];
      for (let i = 0; i < group.length; i += 2) {
        const left = group[i], right = group[i + 1];
        if (!right) {
          next.push(left);
          continue;
        }
        const file = join(dir, `merge_${renderId}_${level}_${i}.mkv`);
        intermediate.push(file);
        const filters = [];
        for (const [index, part] of [left, right].entries()) {
          filters.push(`[${index}:v]trim=duration=${part.duration.toFixed(3)},setpts=PTS-STARTPTS,settb=AVTB,fps=30,format=yuv420p[v${index}]`);
          filters.push(`[${index}:a]atrim=duration=${part.duration.toFixed(3)},asetpts=PTS-STARTPTS,${AUDIO_FMT}[a${index}]`);
        }
        if (D) {
          filters.push(`[v0][v1]xfade=transition=fade:duration=${D}:offset=${Math.max(0, left.duration - D).toFixed(3)}[v]`);
          filters.push(`[a0][a1]acrossfade=d=${D}[a]`);
        } else {
          filters.push('[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]');
        }
        const duration = left.duration + right.duration - D;
        await run(FFMPEG, [
          '-y', '-v', 'error', '-filter_threads', '1', '-filter_complex_threads', '1',
          '-threads', '1', '-i', left.file, '-threads', '1', '-i', right.file,
          '-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]',
          '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
          '-c:a', 'flac', '-ar', '44100', '-ac', '2', '-t', duration.toFixed(3), file,
        ], { timeout: 12 * 60_000 });
        next.push({ file, duration });
      }
      group = next;
      level++;
    }

    const { file: merged, duration: total } = group[0];
    const args = ['-y', '-v', 'error', '-filter_threads', '1', '-filter_complex_threads', '1',
      '-threads', '1', '-i', merged];
    let idx = 1;
    const mIn = musicFile ? idx++ : -1;
    if (musicFile) args.push('-stream_loop', '-1', '-i', musicFile);
    const vIn = voice ? idx++ : -1;
    if (voice) args.push('-i', voice);
    const lIn = logo?.file ? idx++ : -1;
    if (logo?.file) args.push('-loop', '1', '-framerate', '30', '-t', total.toFixed(2), '-i', logo.file);

    const f = [
      `[0:v]trim=duration=${total.toFixed(3)},setpts=PTS-STARTPTS,fps=30,format=yuv420p[vc]`,
      `[0:a]atrim=duration=${total.toFixed(3)},asetpts=PTS-STARTPTS,${AUDIO_FMT}[ac]`,
    ];
    const vl = 'vc', al = 'ac';
    const outFade = Math.max(0, total - 0.6).toFixed(2);
    const subs = ass && (await toolsStatus()).libass ? `,ass=filename='${ass}'${fontsdir ? `:fontsdir='${fontsdir}'` : ''}` : '';
    // Hikoyada boshida qorayish yo'q — 0-kadr muqova bo'lib qoladi
    f.push(`[${vl}]${story ? '' : 'fade=t=in:st=0:d=0.3,'}fade=t=out:st=${outFade}:d=0.6${subs}[${lIn > 0 ? 'vs' : 'vout'}]`);
    if (lIn > 0) {
      // Yuqori chapda kichik oq logotip + oxirida markazda katta logotip iliq yorug'lik bilan paydo bo'ladi
      const rv = Math.max(0, Math.min(total - 1.2, logo.revealAt ?? total - 3)).toFixed(2);
      const rv2 = (Number(rv) + 0.3).toFixed(2);
      f.push(`[${lIn}:v]format=rgba,split=3[lw][lb][lg]`,
        '[lw]scale=200:-1,colorchannelmixer=aa=0.92[wm]',
        `[lb]scale=600:-1,fade=t=in:st=${rv}:d=1.1:alpha=1[big]`,
        `[lg]scale=600:-1,pad=iw+160:ih+160:80:80:color=black@0,boxblur=22:2,colorchannelmixer=rr=1:gg=0.86:bb=0.55:aa=1,fade=t=in:st=${rv2}:d=1.3:alpha=1[glow]`,
        '[vs][wm]overlay=44:58[v1]',
        `[v1][glow]overlay=(W-w)/2:H*0.4-h/2:enable='gte(t,${rv})'[v2]`,
        `[v2][big]overlay=(W-w)/2:H*0.4-h/2:enable='gte(t,${rv})',format=yuv420p[vout]`);
    }
    // Ovoz: talk — nutq asosiy; broll — dastgoh shovqini fonda juda past; diktor bo'lsa musiqa pasayadi
    const mix = [];
    f.push(`[${al}]volume=${talk ? 1 : voice ? 0.06 : 0.12}[o]`);
    mix.push('[o]');
    if (musicFile) {
      const mEnd = Math.max(0, total - 1.8).toFixed(2);
      const mVol = talk ? 0.11 : voice ? 0.3 : 1;
      f.push(`[${mIn}:a]${AUDIO_FMT},atrim=0:${total.toFixed(2)},asetpts=PTS-STARTPTS,afade=t=in:d=0.5,afade=t=out:st=${mEnd}:d=1.8,volume=${mVol}[m]`);
      mix.push('[m]');
    }
    if (voice) {
      f.push(`[${vIn}:a]${AUDIO_FMT},apad,atrim=0:${total.toFixed(2)},asetpts=PTS-STARTPTS[vo]`);
      mix.push('[vo]');
    }
    f.push(`${mix.join('')}${mix.length > 1 ? `amix=inputs=${mix.length}:duration=first:normalize=0,` : ''}afade=t=out:st=${outFade}:d=0.6,loudnorm=I=-14:TP=-1.5:LRA=11[aout]`);
    const out = join(dir, `montaj_${Date.now()}.mp4`);
    args.push('-filter_complex', f.join(';'), '-map', '[vout]', '-map', '[aout]',
      '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-ar', '44100', '-b:a', '192k', '-t', total.toFixed(2), '-movflags', '+faststart', out);
    await run(FFMPEG, args, { timeout: 12 * 60_000 });
    return { out, total };
  } finally {
    await Promise.all(intermediate.map((file) => rm(file, { force: true }).catch(() => {})));
  }
}

// ---------------------------------------------------------------- Claude Opus 5.5: umumiy qismlar
// Musiqa avtomatik qo'yilmaydi: Claude kayfiyat va teglarni beradi (music_brief) → bot namunalar yuboradi →
// rahbar eshitib tanlaydi → video shu musiqa bilan yig'iladi (music.js).
const MUSIC_BRIEF = {
  type: 'object', additionalProperties: false, required: ['mood', 'tags'],
  properties: {
    mood: { type: 'string', description: 'Fon musiqasi kayfiyati, o‘zbekcha 3–8 so‘z (masalan «zamonaviy, ritmli, ilhomlantiruvchi»)' },
    tags: { type: 'array', items: { type: 'string' }, description: '3–5 ta INGLIZCHA janr/kayfiyat tegi: corporate, upbeat, inspiring, modern, cinematic, lofi, house, piano, ambient, electronic, motivational' },
  },
};
const MUSIC_RULE = 'MUSIQA: music_brief da shu videoga eng mos fon musiqasi kayfiyati va inglizcha teglarni ber (trendga mos, zamonaviy, mebel brendiga munosib; ishlab chiqarish videosiga — ritmli, energik; interyer/mahsulotga — premium, yumshoq; gapirilgan videoga — nutqqa xalal bermaydigan yumshoq fon).';
const CARD = (what) => ({
  type: 'object', additionalProperties: false, required: ['title', 'sub'],
  properties: {
    title: { type: 'string', description: `${what}: 1–4 so‘z, o‘zbek lotin, emoji yo‘q` },
    sub: { type: 'string', description: '2–6 so‘z yoki bo‘sh' },
  },
});
const VOICE_PROP = { type: 'array', items: { type: 'string' }, description: 'Diktor matni: gaplar ro‘yxati (o‘zbek LOTIN). Diktor so‘ralmagan bo‘lsa — bo‘sh massiv' };
const voiceRule = (voice, seconds) => (voice
  ? `DIKTOR: voiceover ga ${Math.max(3, Math.round(seconds / 6))} ta atrofida qisqa, ta’sirli gap yoz (o‘zbek lotin, oddiy va ravon, reklama diktori uslubida; jami taxminan ${Math.round(seconds * 2.1)} so‘z — video uzunligiga sig‘sin). Raqam va qisqartmalarni so‘z bilan yoz. Birinchi gap — qiziqtiruvchi, oxirgisi — chaqiriq.`
  : 'DIKTOR so‘ralmagan: voiceover — bo‘sh massiv.');
const BASE_RULES = [
  'Sen Airo Concept (buyurtma mebel) brendining premium video montajchisi va rejissyorisan (Instagram Reels / TikTok, 9:16).',
  'Premium montaj qoidalari: birinchi 1.5–2.5 soniya — eng kuchli «hook» kadr; ritm — bo‘laklar 1.2–3.5 s; bir xil burchakdagi kadrlarni ketma-ket qo‘yma;',
  'harakat yo‘nalishi va shakli mos kadrlarni ulab «match cut» qil; xira, qorong‘i, keraksiz, odam kamerani to‘sgan joylarni tashla; oxirida tayyor mahsulotning eng chiroyli kadri.',
];

// ---------------------------------------------------------------- 1) Gapirmasdan olingan kliplar (B-roll montaj)
const brollSchema = () => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'intro', 'segments', 'outro', 'voiceover', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
    title: { type: 'string', description: 'Video nomi (qisqa)' },
    intro: CARD('Intro sarlavha (mavzu, masalan «Oshxona qanday yasaladi»)'),
    segments: {
      type: 'array',
      description: 'Montaj tartibida bo‘laklar',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['clip', 'start', 'end', 'caption', 'stabilize'],
        properties: {
          clip: { type: 'integer', description: 'Klip raqami (1 dan boshlab)' },
          start: { type: 'number', description: 'Boshlanish, soniya' },
          end: { type: 'number', description: 'Tugash, soniya' },
          caption: { type: 'string', description: 'Ekrandagi yozuv: 1–4 so‘z, o‘zbek lotin, emoji va belgilarsiz; yoki bo‘sh satr' },
          stabilize: { type: 'boolean', description: 'Kadr qo‘lda olingan va titrayotgan bo‘lsa true' },
        },
      },
    },
    outro: CARD('Chaqiriq (masalan «Bepul o‘lchov»)'),
    voiceover: VOICE_PROP,
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

async function makeBrollPlan(clips, topic, voice) {
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (eng muhim — albatta bajar):\n${topic || 'Mebel brendi uchun Instagram Reels'}\n\n`
      + `Quyida ${clips.length} ta klip. Har biri uchun davomiyligi va kadrlar berilgan (sahna aniqlangan bo‘lsa — har sahnadan bittadan, sahna chegaralari bilan). `
      + 'Har bir kadrni diqqat bilan ko‘rib, unda qaysi jarayon (yoki mahsulot) ekanini aniqla.\n'
      + clips.map((c, i) => `Klip ${i + 1}: ${c.duration.toFixed(1)} soniya${c.hasAudio ? ', ovozi bor' : ', ovozsiz'}${c.scenes ? `, ${c.scenes.length} ta sahna` : ''}`).join('\n'),
  }];
  clips.forEach((c, i) => {
    for (const f of c.frames) {
      content.push({ type: 'text', text: f.scene ? `Klip ${i + 1}, sahna ${f.scene[0]}–${f.scene[1]} s (kadr ${f.t} s):` : `Klip ${i + 1}, ${f.t} s:` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.data } });
    }
  });
  return topCall({
    system: [
      ...BASE_RULES,
      'Vazifa: berilgan kliplardan 20–45 soniyalik (intro va outro kartochkalaridan tashqari) ritmli, hikoya ko‘rinishidagi montaj rejasini tuz.',
      'HIKOYA: kliplar ishlab chiqarish haqida bo‘lsa — «mebel qanday tug‘iladi» hikoyasi, XRONOLOGIK tartibda:',
      'xom ashyo / plitalar → bichish → kromkalash → parmalash / CNC → yig‘ish → o‘rnatish → tayyor interyer. Kliplar yuborilgan tartibga emas, jarayon tartibiga qarab joyla.',
      'Bo‘lak bitta sahna ichida bo‘lsin (sahna chegarasidan o‘tmasin). start va end klip davomiyligi ichida; bir klipdan bir necha bo‘lak olish mumkin.',
      'Musiqa zarbalariga moslab bo‘laklar biroz qisqartirilishi mumkin — shuning uchun har bo‘lakni 0.3–0.5 s zaxira bilan uzunroq ol.',
      'YOZUVLAR: har 2–3 bo‘lakda bitta, 1–4 so‘z, jarayon nomi: «Aniq bichish», «Kromkalash», «Yig‘ish», «Sifat nazorati». Diktor bo‘lsa yozuvlar shart emas.',
      'INTRO va OUTRO — alohida animatsiyali kartochkalar: intro — mavzu sarlavhasi; outro — chaqiriq (CTA faqat shu yerda).',
      voiceRule(voice, 32),
      MUSIC_RULE,
    ].join('\n'),
    content,
    schema: brollSchema(),
    effort: 'high',
    maxTokens: 16000,
    purpose: 'bot:video',
  });
}

function cleanBrollPlan(plan, clips) {
  const segs = [];
  let total = 0;
  for (const s of plan.segments || []) {
    const c = clips[Number(s.clip) - 1];
    if (!c) continue;
    const start = Math.max(0, Number(s.start) || 0);
    let end = Math.min(c.duration - 0.05, Number(s.end) || 0);
    if (end - start > 6) end = start + 6;
    if (end - start < MIN_SEG) continue;
    if (total + (end - start) > VIDEO_LIMITS.maxTotalSec) break;
    total += end - start;
    segs.push({ clipIndex: Number(s.clip) - 1, start, end, caption: String(s.caption || '').slice(0, 80), stabilize: !!s.stabilize });
  }
  if (!segs.length) {
    for (const [i, c] of clips.entries()) {
      const len = Math.min(3, c.duration - 0.05);
      if (len < MIN_SEG) continue;
      const start = Math.max(0, c.duration / 2 - len / 2);
      segs.push({ clipIndex: i, start, end: start + len, caption: '', stabilize: false });
    }
  }
  return segs;
}

async function loadClips(clips, dir) {
  const info = [];
  for (const [i, c] of clips.entries()) {
    const file = join(dir, `clip${i}`);
    await download(c.fileId, file);
    const p = await probe(file);
    if (!p.hasVideo || p.duration < 0.5) throw new Error(`${i + 1}-klip video emas yoki juda qisqa`);
    info.push({ file, ...p });
  }
  return info;
}

async function brollJob({ chatId, clips, topic, music, voice, dir }) {
  await say(chatId, `📥 ${clips.length} ta klip yuklanmoqda…`);
  const info = await loadClips(clips, dir);
  const quota = Math.max(3, Math.floor(40 / info.length));
  await say(chatId, '🔎 Kliplar sahnalarga bo‘linmoqda…');
  for (const [i, c] of info.entries()) Object.assign(c, await sceneFrames(c, dir, i, quota));
  const { file: userMusic } = await resolveMusic(music, dir);

  await say(chatId, '🧠 GPT Astra (ChatGPT obuna) kadrlarni ko‘rib, montaj rejasini tuzmoqda…');
  const plan = await makeBrollPlan(info, topic, voice);
  const segs = cleanBrollPlan(plan, info);
  if (!segs.length) throw new Error('Kliplar juda qisqa — har biri kamida 2 soniya bo‘lsin');

  await say(chatId, `✂️ Montaj: ${segs.length} ta bo‘lak — rang, barqarorlashtirish va yozuvlar…`);
  const parts = [], flex = [];
  const first = segs[0], last = segs[segs.length - 1];
  const introBg = join(dir, 'intro_bg.jpg'), outroBg = join(dir, 'outro_bg.jpg');
  await frameAt(info[first.clipIndex].file, (first.start + first.end) / 2, introBg, 1080);
  await frameAt(info[last.clipIndex].file, (last.start + last.end) / 2, outroBg, 1080);
  parts.push(await renderCard({ ...cardOf(plan.intro, plan.title), bg: introBg, dur: INTRO_SEC, kind: 'intro' }, dir, 0)); flex.push(false);
  for (const [i, s] of segs.entries()) { parts.push(await renderShot(s, info[s.clipIndex], dir, i, { caption: !voice })); flex.push(true); }
  parts.push(await renderCard({ ...cardOf(plan.outro, 'Bepul o‘lchov', 'Directga yozing'), bg: outroBg, dur: OUTRO_SEC, kind: 'outro' }, dir, 1)); flex.push(false);

  const extra = await voiceAndSubs(chatId, plan.voiceover, voice, dir, INTRO_SEC - XFADE + 0.2);
  return finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief }, userMusic, { mode: 'broll', flex, ...extra });
}

const cardOf = (c, title, sub = '') => ({ title: c?.title || title || 'Airo Concept', sub: c?.sub ?? sub });

/** Diktor (so'ralgan bo'lsa) va uning subtitri */
async function voiceAndSubs(chatId, lines, voice, dir, startAt) {
  const list = (lines || []).map((s) => String(s).trim()).filter(Boolean).slice(0, 12);
  if (!voice || !list.length) return {};
  await say(chatId, '🎙 Diktor ovozi yozilmoqda…');
  const vo = await buildVoice(list, dir, voice, startAt);
  if (!vo) { await say(chatId, 'ℹ️ Diktor ovozi yaratilmadi (edge-tts o‘rnatilmagan va Gemini kaliti yo‘q) — video diktorsiz.'); return {}; }
  const words = vo.lines.flatMap((l) => wordsFromLine(l.text, l.start, l.end));
  return { voice: vo.file, ass: await writeAss(words, join(dir, 'voice.ass')) };
}

// ---------------------------------------------------------------- 2) Gapirib olingan video (talking head)
/** Whisper so'zlaridan gaplar: tinish belgisi, uzun pauza yoki 14 so'zda bo'linadi */
function buildSentences(words, clip, idStart) {
  const out = [];
  let cur = [];
  const flush = (lastIdx) => {
    if (!cur.length) return;
    out.push({ id: idStart + out.length, clip, first: lastIdx - cur.length + 1, last: lastIdx, start: cur[0][0], end: cur[cur.length - 1][1], text: cur.map((w) => w[2]).join(' ') });
    cur = [];
  };
  words.forEach((w, k) => {
    cur.push(w);
    const next = words[k + 1];
    if (!next || /[.!?…]$/.test(w[2]) || next[0] - w[1] > 0.7 || cur.length >= 14) flush(k);
  });
  return out;
}

/** Whisper yo'q bo'lsa: ffmpeg silencedetect bilan nutq bo'laklari (matnsiz) */
async function speechRegions(file, duration) {
  let log = '';
  try {
    const r = await run(FFMPEG, ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-32dB:d=0.45', '-f', 'null', '-'], { timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024 });
    log = r.stderr;
  } catch (e) { log = e.stderr || ''; }
  const sil = [];
  let s0 = null;
  for (const line of log.split('\n')) {
    const a = /silence_start: ([\d.]+)/.exec(line); if (a) s0 = Number(a[1]);
    const b = /silence_end: ([\d.]+)/.exec(line); if (b) { sil.push([s0 ?? 0, Number(b[1])]); s0 = null; }
  }
  if (s0 !== null) sil.push([s0, duration]);
  const regions = [];
  let t = 0;
  for (const [a, b] of sil) { if (a - t > 0.4) regions.push([t, a]); t = b; }
  if (duration - t > 0.4) regions.push([t, duration]);
  return regions.flatMap(([a, b]) => { // uzunlarini ~6 s ga bo'lamiz
    const n = Math.max(1, Math.round((b - a) / 6));
    return Array.from({ length: n }, (_, k) => [a + ((b - a) * k) / n, a + ((b - a) * (k + 1)) / n]);
  });
}

const talkSchema = () => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'keep', 'outro', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
    title: { type: 'string' },
    keep: {
      type: 'array',
      description: 'Videoda qoladigan gaplar, ko‘rsatiladigan tartibda',
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'broll_clip', 'broll_start'],
        properties: {
          id: { type: 'integer', description: 'Gap raqami (S raqami)' },
          broll_clip: { type: 'integer', description: 'Shu gap ustiga ko‘rsatiladigan qo‘shimcha kadr klipi raqami; 0 — gapirayotgan odamning o‘zi' },
          broll_start: { type: 'number', description: 'Qo‘shimcha kadr klipidagi boshlanish, soniya (broll_clip 0 bo‘lsa — 0)' },
        },
      },
    },
    outro: CARD('Chaqiriq (masalan «Bepul o‘lchov»)'),
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

async function talkJob({ chatId, clips, topic, music, dir }) {
  await say(chatId, `📥 ${clips.length} ta video yuklanmoqda…`);
  const info = await loadClips(clips, dir);
  const tools = await toolsStatus();
  const notes = [];

  await say(chatId, tools.whisper ? '🎙 Nutq so‘zma-so‘z matnga aylantirilmoqda (bir necha daqiqa)…' : '🎙 Nutq bo‘laklari aniqlanmoqda…');
  let sentences = [];
  for (const [i, c] of info.entries()) {
    c.words = [];
    if (!c.hasAudio) continue;
    if (tools.whisper) {
      const wav = join(dir, `a16_${i}.wav`);
      await run(FFMPEG, ['-y', '-v', 'error', '-i', c.file, '-vn', '-ac', '1', '-ar', '16000', wav], { timeout: 3 * 60_000 });
      c.words = (await transcribe(wav, 'uz'))?.words || [];
    }
    if (c.words.length >= 5) sentences = sentences.concat(buildSentences(c.words, i, sentences.length + 1));
  }
  if (!sentences.length) {
    if (tools.whisper) throw new Error('Videoda nutq topilmadi. Gapirmasdan olingan bo‘lsa — «✂️ Kliplardan montaj» rejimini tanlang');
    notes.push('ℹ️ faster-whisper o‘rnatilmagan — subtitr qo‘yilmadi, nutq pauzalar bo‘yicha kesildi (deploy/install-video-tools.sh).');
    for (const [i, c] of info.entries()) {
      if (!c.hasAudio) continue;
      for (const [a, b] of await speechRegions(c.file, c.duration)) sentences.push({ id: sentences.length + 1, clip: i, start: a, end: b, text: '', first: -1, last: -1 });
    }
    if (!sentences.length) throw new Error('Videoda ovoz topilmadi');
  }
  const aroll = new Set(sentences.map((s) => s.clip));

  await say(chatId, '🔇 Ovoz shovqindan tozalanmoqda…');
  for (const i of aroll) {
    const c = info[i];
    const raw = join(dir, `a48_${i}.wav`), clean = join(dir, `clean${i}.wav`);
    await run(FFMPEG, ['-y', '-v', 'error', '-i', c.file, '-vn', '-ac', '1', '-ar', '48000', raw], { timeout: 3 * 60_000 });
    if (!(await denoise(raw, clean))) {
      await run(FFMPEG, ['-y', '-v', 'error', '-i', raw, '-af', 'highpass=f=80,afftdn=nf=-25', clean], { timeout: 3 * 60_000 });
    }
    c.clean = clean;
  }
  for (const [i, c] of info.entries()) c.frames = await frames(c.file, c.duration, dir, i, aroll.has(i) ? 4 : 8);
  const { file: userMusic } = await resolveMusic(music, dir);

  await say(chatId, '🧠 GPT Astra (ChatGPT obuna) nutqni o‘qib, eng yaxshi qismlarni tanlamoqda…');
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (albatta bajar):\n${topic || 'Mebel brendi uchun gapirilgan Reels video'}\n\n`
      + `Kliplar: ${info.map((c, i) => `Klip ${i + 1} — ${c.duration.toFixed(1)} s, ${aroll.has(i) ? 'GAPIRILGAN' : 'qo‘shimcha kadr (B-roll)'}`).join('; ')}\n\n`
      + `NUTQ (gaplar, raqami bilan):\n${sentences.map((s) => `S${s.id} [klip ${s.clip + 1}, ${s.start.toFixed(1)}–${s.end.toFixed(1)} s]: ${s.text || '(matn aniqlanmadi)'}`).join('\n')}`,
  }];
  info.forEach((c, i) => {
    for (const f of c.frames) {
      content.push({ type: 'text', text: `Klip ${i + 1}, ${f.t} s:` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.data } });
    }
  });
  const plan = await topCall({
    system: [
      'Sen Airo Concept (buyurtma mebel) brendining premium video montajchisisan. Gapirib olingan videodan 20–60 soniyalik Reels montaj qil.',
      'Nutq whisper bilan avtomatik yozilgan — ayrim so‘zlar xato bo‘lishi mumkin, ma’nosiga qarab tushun.',
      'KESISH: qayta aytilgan gaplardan faqat eng yaxshisini (odatda oxirgisini) qoldir; «hmm», «ee», chala qolgan, chalkash, keraksiz gaplarni olib tashla.',
      'Birinchi gap — eng kuchli, qiziqtiradigan «hook». Mantiqiy tartib: muammo/savol → yechim/afzallik → natija → chaqiriq.',
      'QO‘SHIMCHA KADRLAR (B-roll): qo‘shimcha kadr kliplari bo‘lsa, gaplarning 30–50% ustiga mos kadr qo‘y (gapda nima haqida gapirilsa — o‘sha jarayon yoki mahsulot).',
      'Birinchi gapga B-roll qo‘yma (odamning yuzi ishonch beradi). broll_start shunday tanlansinki, kadr shu gap davomida yetarli bo‘lsin.',
      'OUTRO — alohida animatsiyali chaqiriq kartochkasi.',
      MUSIC_RULE,
    ].join('\n'),
    content,
    schema: talkSchema(),
    effort: 'high',
    maxTokens: 12000,
    purpose: 'bot:talk',
  });

  // Gaplardan kesimlar: chegaralar qo'shni so'zlarga tegmaydi; manbada ketma-ket gaplar bitta kesimga qo'shiladi
  const byId = new Map(sentences.map((s) => [s.id, s]));
  const cuts = [];
  let total = 0;
  for (const k of plan.keep || []) {
    const s = byId.get(Number(k.id));
    if (!s) continue;
    const c = info[s.clip];
    const prevEnd = s.first > 0 ? c.words[s.first - 1][1] : 0;
    const nextStart = s.last >= 0 && s.last < c.words.length - 1 ? c.words[s.last + 1][0] : c.duration;
    const start = Math.max(0, prevEnd + 0.02, s.start - 0.15);
    const end = Math.min(c.duration - 0.05, nextStart - 0.02, s.end + 0.22);
    if (end - start < 0.4) continue;
    if (total + (end - start) > 75) break;
    const bClip = Number(k.broll_clip) - 1;
    const broll = bClip >= 0 && info[bClip] && !aroll.has(bClip) ? { clip: bClip, start: Math.max(0, Number(k.broll_start) || 0) } : null;
    const prev = cuts[cuts.length - 1];
    if (prev && !prev.broll && !broll && prev.clip === s.clip && prev.lastId === s.id - 1 && start - prev.end < 0.35) {
      total += end - prev.end; prev.end = end; prev.lastId = s.id;
    } else {
      cuts.push({ clip: s.clip, start, end, broll, lastId: s.id });
      total += end - start;
    }
  }
  if (!cuts.length) throw new Error('Claude montaj uchun gap tanlamadi — ko‘rsatmani aniqroq yozib qayta urinib ko‘ring');

  await say(chatId, `✂️ Montaj: ${cuts.length} ta kesim, ~${Math.round(total)} soniya — rang, punch-in, qo‘shimcha kadrlar…`);
  const parts = [];
  let aCount = 0;
  for (const [k, cut] of cuts.entries()) {
    const punch = !cut.broll && aCount++ % 2 === 1; // har ikkinchi yuz kadrida yengil yaqinlashish (jump-cut sezilmaydi)
    parts.push(await renderTalkCut(cut, info, dir, k, punch));
  }
  const outroBg = join(dir, 'outro_bg.jpg');
  const lastVisual = [...cuts].reverse().find((c) => c.broll) || cuts[cuts.length - 1];
  if (lastVisual.broll) await frameAt(info[lastVisual.broll.clip].file, lastVisual.broll.start + 0.5, outroBg, 1080);
  else await frameAt(info[lastVisual.clip].file, (lastVisual.start + lastVisual.end) / 2, outroBg, 1080);
  parts.push(await renderCard({ ...cardOf(plan.outro, 'Bepul o‘lchov', 'Directga yozing'), bg: outroBg, dur: OUTRO_SEC, kind: 'outro' }, dir, 1));

  // Karaoke-subtitr: kesimlardagi so'zlar yakuniy video vaqtiga o'tkaziladi
  let ass = null;
  if (sentences.some((s) => s.text)) {
    if (!tools.libass) notes.push('ℹ️ ffmpeg’da libass yo‘q — subtitr qo‘yilmadi.');
    else {
      const words = [];
      let offset = 0;
      for (const [k, cut] of cuts.entries()) {
        for (const w of info[cut.clip].words) {
          if (w[0] >= cut.start - 0.01 && w[1] <= cut.end + 0.05) words.push([offset + w[0] - cut.start, offset + Math.min(w[1], cut.end) - cut.start, w[2]]);
        }
        offset += (await probe(parts[k])).duration;
      }
      if (words.length) ass = await writeAss(words, join(dir, 'talk.ass'));
    }
  }
  return finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief, notes }, userMusic, { mode: 'talk', ass });
}

/** Gapirilgan kesim: tasvir — odam yoki B-roll, ovoz — tozalangan nutq */
async function renderTalkCut(cut, info, dir, k, punch) {
  const a = info[cut.clip];
  const dur = cut.end - cut.start;
  const out = join(dir, `talk${k}.mp4`);
  let vSrc = a.file, vStart = cut.start;
  if (cut.broll) {
    const b = info[cut.broll.clip];
    vSrc = b.file;
    vStart = Math.max(0, Math.min(cut.broll.start, b.duration - Math.min(dur, b.duration) - 0.05));
  }
  const zoom = punch ? `,scale=${Math.round(W * 1.12)}:${Math.round(H * 1.12)},crop=${W}:${H}` : '';
  const vf = `${FIT}${zoom},${grade()},tpad=stop_mode=clone:stop_duration=${dur.toFixed(2)}`;
  const af = `${VOICE_FX},${AUDIO_FMT},afade=t=in:d=0.02,afade=t=out:st=${Math.max(0, dur - 0.04).toFixed(2)}:d=0.04`;
  await run(FFMPEG, ['-y', '-v', 'error',
    '-ss', vStart.toFixed(2), '-t', dur.toFixed(2), '-i', vSrc,
    '-ss', cut.start.toFixed(2), '-t', dur.toFixed(2), '-i', a.clean || a.file,
    '-map', '0:v:0', '-map', '1:a:0', '-vf', vf, '-af', af,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '192k', '-t', dur.toFixed(2), out], { timeout: 8 * 60_000 });
  return out;
}

// ---------------------------------------------------------------- Navbat (bittadan)
let queue = Promise.resolve();
let waiting = 0;
function enqueue(job) {
  waiting++;
  const position = waiting;
  queue = queue.then(job).catch(() => {}).finally(() => { waiting--; });
  return { position };
}

/** Gapirmasdan olingan kliplardan montaj. clips: [{ fileId }], voice: null | 'female' | 'male' */
export function enqueueMontage({ chatId, clips, topic, music = null, voice = null }) {
  return enqueue(() => withJob(chatId, (dir) => brollJob({ chatId, clips, topic, music, voice, dir })));
}
/** Gapirib olingan video (+ ixtiyoriy qo'shimcha kadrlar) */
export function enqueueTalk({ chatId, clips, topic, music = null }) {
  return enqueue(() => withJob(chatId, (dir) => talkJob({ chatId, clips, topic, music, dir })));
}
/** Rasmlardan motion grafika video */
export function enqueueMotion({ chatId, photos, topic, music = null, voice = null }) {
  return enqueue(() => withJob(chatId, (dir) => motionJob({ chatId, photos, topic, music, voice, dir })));
}
/** AI video generatsiya (Gemini Omni) — matn va/yoki rasmlardan */
export function enqueueAiVideo({ chatId, photos, topic, music = null }) {
  return enqueue(() => withJob(chatId, (dir) => aiVideoJob({ chatId, photos, topic, music, dir })));
}

/** Umumiy: vaqtinchalik papka, xatoni chatga yozish, tozalash (fn 'keep' qaytarsa — musiqa tanlovigacha saqlanadi) */
async function withJob(chatId, fn) {
  await mkdir(workRoot(), { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(workRoot(), 'job-'));
  let keep = false;
  try {
    if (!(await ffmpegReady())) throw new Error('Serverda ffmpeg o‘rnatilmagan (sudo bash deploy/install-video-tools.sh)');
    keep = (await fn(dir)) === 'keep';
  } catch (e) {
    console.error('[video]', e.message);
    await say(chatId, `❌ Video bo‘lmadi: ${escHtml(e.message)}`);
  } finally {
    if (!keep) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Rahbar oldindan yuborgan musiqa (bo'lsa — namuna taklif qilinmaydi) */
async function resolveMusic(music, dir) {
  if (music?.fileId) {
    const f = join(dir, 'music');
    await download(music.fileId, f);
    if ((await probe(f)).hasAudio) return { file: f };
  }
  return { file: null };
}

/**
 * Tayyor videoni yuborish. music — tanlangan trek (null = musiqasiz).
 * sessionId bo'lsa — video ostida «Musiqani almashtirish» / «Tayyor» tugmalari.
 */
async function sendResult(chatId, out, plan, music, sessionId = null, withPost = true) {
  const size = (await stat(out)).size;
  if (size > 49 * 1024 * 1024) throw new Error('Tayyor video 50 MB dan katta — kamroq material yuboring');
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const musicLine = music?.title ? `\n🎵 ${music.title}${music.artist ? ` — ${music.artist}` : ''}` : music === null ? '\n🔇 Musiqasiz' : '';
  form.append('caption', `🎬 ${plan.title || 'Video'}${musicLine}`.slice(0, 1000));
  form.append('supports_streaming', 'true');
  form.append('width', String(W));
  form.append('height', String(H));
  if (sessionId) {
    form.append('reply_markup', JSON.stringify({ inline_keyboard: [[
      { text: '🎵 Musiqani almashtirish', callback_data: `mus:${sessionId}:change` },
      { text: '✅ Tayyor', callback_data: `mus:${sessionId}:done` },
    ]] }));
  }
  form.append('video', new Blob([await readFile(out)], { type: 'video/mp4' }), 'video.mp4');
  await tg('sendVideo', form);
  if (withPost && plan.coverAt != null) { // muqova kadri — Instagram «cover» uchun alohida rasm
    try {
      const jpg = join(dirname(out), `cover_${Date.now()}.jpg`);
      await frameAt(out, plan.coverAt, jpg, 1080);
      const pf = new FormData();
      pf.append('chat_id', String(chatId));
      pf.append('caption', '🖼 Muqova — Reels/TikTok yuklashda «cover» sifatida tanlang');
      pf.append('photo', new Blob([await readFile(jpg)], { type: 'image/jpeg' }), 'cover.jpg');
      await tg('sendPhoto', pf);
      await rm(jpg, { force: true }).catch(() => {});
    } catch (e) { console.error('[cover]', e.message); }
  }
  const credit = attribution(music);
  if (withPost && plan.post) await say(chatId, `📝 <b>Post matni</b>\n\n${escHtml(plan.post).slice(0, 3700)}${credit ? `\n\n${escHtml(credit)}` : ''}`);
  else if (credit) await say(chatId, `ℹ️ Postga qo‘shing (litsenziya talabi): ${escHtml(credit)}`);
  if (withPost) {
    const notes = [...(plan.notes || [])];
    if (!FONT) notes.push('ℹ️ Serverda shrift topilmadi — ekrandagi yozuvlar qo‘yilmadi (sudo bash deploy/install-video-tools.sh).');
    if (notes.length) await say(chatId, notes.map(escHtml).join('\n'));
  }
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

// ---------------------------------------------------------------- 3) Motion grafika (rasmlardan)
const MOVES = ['zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'pan_up', 'pan_down'];

/** Ken Burns harakati: zoompan ifodalari (on — kadr raqami, N — jami kadrlar) */
function moveExpr(move, N) {
  const p = `(on/${N})`;
  const cx = 'iw/2-(iw/zoom/2)', cy = 'ih/2-(ih/zoom/2)';
  switch (move) {
    case 'zoom_out': return { z: `1.18-0.18*${p}`, x: cx, y: cy };
    case 'pan_left': return { z: '1.15', x: `(iw-iw/zoom)*(1-${p})`, y: cy };
    case 'pan_right': return { z: '1.15', x: `(iw-iw/zoom)*${p}`, y: cy };
    case 'pan_up': return { z: '1.15', x: cx, y: `(ih-ih/zoom)*(1-${p})` };
    case 'pan_down': return { z: '1.15', x: cx, y: `(ih-ih/zoom)*${p}` };
    default: return { z: `1+0.18*${p}`, x: cx, y: cy };
  }
}

/**
 * Bitta rasmdan harakatli bo'lak: orqa fon — xiralashtirilgan rasm, oldinda — rasm to'liq ko'rinadi
 * (gorizontal rasmlar ham kesilmaydi), ustidan Ken Burns harakati va yozuv.
 * card: { title, sub, brand } — intro/outro uchun katta sarlavha, fon qoraytiriladi (HyperFrames bo'lmasa zaxira).
 */
async function renderStill({ file, dur, move, caption, card }, dir, i) {
  const out = join(dir, `still${i}.mp4`);
  const N = Math.round(dur * 30);
  const m = moveExpr(move, N);
  const BW = W * 2, BH = H * 2; // katta o'lchamda harakat silliq bo'ladi
  let fc = '[0:v]format=yuv420p,split=2[s1][s2];'
    + `[s1]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},boxblur=40:4,eq=brightness=-0.10[bg];`
    + `[s2]scale=${BW}:${BH}:force_original_aspect_ratio=decrease[fg];`
    + '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p,'
    + `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${N}:s=${W}x${H}:fps=30,`
    + grade();
  if (card) {
    fc += ',drawbox=x=0:y=0:w=iw:h=ih:color=black@0.42:t=fill';
    if (card.brand) fc += await titleLayer(dir, `card${i}r`, card.brand, { size: 34, y: 'h*0.13', dur, delay: 0.1, font: FONT_MED, color: '0xEAD9B8' });
    fc += await titleLayer(dir, `card${i}a`, card.title, { size: 96, y: 'h*0.43', dur, delay: 0.25 });
    fc += await titleLayer(dir, `card${i}b`, card.sub, { size: 48, y: 'h*0.57', dur, delay: 0.7, font: FONT_MED, upper: false });
  } else {
    fc += await titleLayer(dir, `cap${i}`, caption, { size: 62, y: 'h*0.72', dur });
  }
  fc += '[v]';
  await run(FFMPEG, ['-y', '-v', 'error', '-i', file,
    '-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-filter_complex', fc, '-map', '[v]', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-t', dur.toFixed(2), out], { timeout: 5 * 60_000 });
  return out;
}

const motionSchema = (n) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'intro', 'slides', 'outro', 'voiceover', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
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
    voiceover: VOICE_PROP,
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

// ---- Claude yozadigan animatsiya (asosiy yo'l). HyperFrames o'rnatilmagan bo'lsa — oddiy motion (pastda).
const MOTION_GUIDE = `Sen Airo Concept (buyurtma mebel) brendining bosh motion-dizayneri va animatorisan. Rahbar bergan rasmlardan
vertikal 9:16 (1080x1920) Instagram Reels uchun 18–40 soniyalik PREMIUM animatsion video yarat. Har bir sahnani HTML + CSS + GSAP kodi qilib
o'zing yozasan — kod headless Chrome'da HyperFrames orqali kadrma-kadr render qilinadi.

TUZILMA: 1-sahna kind="intro" (hook: eng chiroyli rasm + kuchli sarlavha), so'ng 3–6 ta kind="scene", oxirgisi kind="outro" (chaqiriq).
Har sahna 2.5–6 soniya. Hikoya: umumiy ko'rinish → detallar (material, furnitura, faktura) → afzalliklar → natija → chaqiriq.

KOD SHARTNOMASI (qat'iy):
- html: #root ichiga qo'yiladigan elementlar (o'lcham 1080x1920, hamma narsa position:absolute, px birliklarda). <script>, <style>, <link>, <iframe> YO'Q.
- Rasmlar FAQAT p1.jpg … pN.jpg (N — berilgan rasmlar soni): <img src="p2.jpg"> yoki css'da url(p2.jpg). Boshqa hech qanday manzil, http, data: YO'Q.
- css: oddiy CSS (selektorlar #id va .class). @import, tashqi shrift YO'Q. Shriftlar: Montserrat (500/600/800) yoki 'DejaVu Serif' (elegant sarlavha uchun).
- js: faqat GSAP timeline'ga qo'shish. Tayyor o'zgaruvchilar: tl (paused timeline, defaults ease 'power3.out'), D (sahna uzunligi, soniya), gsap.
  Masalan: tl.fromTo('#bg', {scale: 1.15}, {scale: 1, duration: D, ease: 'none'}, 0).from('.word', {y: 90, opacity: 0, stagger: 0.1, duration: 0.7}, 0.3);
  Barcha harakatlar shu tl ichida va 0…D oralig'ida. TAQIQLANADI: setTimeout, setInterval, requestAnimationFrame, Math.random, Date, innerHTML,
  fetch, gsap.to bilan tl'siz animatsiya, repeat: -1 (cheksiz). So'zlarni harflab/so'zlab animatsiya qilish uchun ularni html'da oldindan <span class="word"> ga o'ra.
- Matnlar o'zbek LOTIN, emoji yo'q, qisqa (sarlavha 2–5 so'z, izoh 3–8 so'z). Tirnoq va apostrof: o‘, g‘ (U+2018).

DIZAYN TIZIMI: CSS o'zgaruvchilari tayyor: --wood #2A211B (to'q yog'och), --gold #C8A46A (aksent), --cream #F4EEE4, --ink #141110, --sage #7D8A74.
Premium his: ko'p bo'sh joy, katta va qalin tipografiya, ingichka oltin chiziqlar, yumshoq qorong'i gradientlar (matn o'qilishi uchun), sekin va silliq harakat.
Xavfsiz hudud: tepadan 200px va pastdan 380px ga matn qo'yma (Instagram tugmalari). Rasm har doim butun kadrni to'ldirsin (object-fit:cover), bo'sh qora joy qolmasin.

ANIMATSIYA USULLARI (sahnalarda almashtirib ishlat, har sahna boshqacha bo'lsin):
- sekin Ken Burns (scale 1.15→1 yoki xPercent siljish, ease 'none', butun D davomida) — har rasmli sahnada fon «tirik» tursin;
- parallaks: bir rasmning ikki qatlami (fon xira/qorong'i, oldingi qismi clip-path bilan) turli tezlikda siljiydi;
- niqob bilan ochilish: clip-path: inset(0 100% 0 0) → inset(0 0 0 0);
- so'zma-so'z chiqadigan sarlavha (stagger), oltin chiziqning chizilishi (scaleX 0→1);
- «oldin/keyin» pardasi (ikki rasm, yuqoridagisi clip-path bilan siljiydi) — mos rasmlar bo'lsa;
- detal kartochkasi: rasmning bir qismi yumaloq/to'rtburchak ramkada kattalashadi + yonida 2–3 so'zli izoh (material, furnitura nomi);
- afzalliklar ro'yxati: 3 ta qator ketma-ket chiqadi (oltin nuqta/chiziq bilan);
- outro: logotip o'rnida brend nomi (harflar orasi keng), katta chaqiriq, ostida kichik izoh; fon — oxirgi rasm qorong'ilashtirilgan.
Sahna oxirida elementlarni yo'qotma — sahnalar orasida montaj o'zi silliq o'tish qiladi.

RASMSIZ REJIM (rahbar rasm yubormagan — faqat ssenariy/ko'rsatma): videoni to'liq grafika bilan yarat, rasm ishlatma.
- Kinetik tipografiya: katta qalin so'zlar ketma-ket chiqadi, kattalashadi, almashadi; muhim so'z --gold rangda; ritm musiqaga mos (har 0.4–0.8 s yangi harakat).
- Fon: --ink / --wood ustida yumshoq radial va chiziqli gradientlar, sekin siljiydigan katta yumshoq shakllar (blur), nozik yog'och tolasini eslatuvchi ingichka chiziqlar (repeating-linear-gradient).
- Mebel va jarayonni inline SVG bilan soddalashtirilgan chiziqli illyustratsiya qilib chiz (oshxona moduli, shkaf, tortma, eshik, o'lchov ruletkasi, arra, CNC, rang namunalari) —
  chiziqlar stroke-dasharray/stroke-dashoffset bilan «chiziladi» (tl.fromTo(el, {strokeDashoffset: L}, {strokeDashoffset: 0})), qismlar yig'iladi, tortma ochiladi.
- Raqamlar va faktlar (muddat, kafolat, material) — katta raqam + izoh kartochkalari; bosqichlar — vaqt chizig'i (timeline) ko'rinishida.
- Outro: brend nomi, chaqiriq va kichik izoh; oltin chiziq chiziladi.
SVG faqat html ichida (<svg> ... </svg>), tashqi manzil va <image> YO'Q.

Har sahna uchun zaxira maydonlar ham to'ldir: photo (asosiy rasm raqami; rasm bo'lmasa 0) va caption (asosiy matn) — kod render bo'lmasa shular ishlatiladi.`;

const motionPlanSchema = (n) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'scenes', 'voiceover', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
    title: { type: 'string', description: 'Video nomi' },
    scenes: {
      type: 'array',
      description: 'Sahnalar tartibda: intro, 3–6 ta scene, outro',
      items: {
        type: 'object', additionalProperties: false,
        required: ['kind', 'duration', 'photo', 'caption', 'direction'],
        properties: {
          kind: { type: 'string', enum: ['intro', 'scene', 'outro'] },
          duration: { type: 'number', description: '2.5–6 soniya' },
          photo: { type: 'integer', description: n ? `Asosiy rasm (1–${n}) — zaxira uchun` : 'Rasm berilmagan — 0' },
          caption: { type: 'string', description: 'Asosiy matn (zaxira uchun), 1–5 so‘z' },
          direction: { type: 'string', description: 'Sahnaning vizual g‘oyasi, matnlari va animatsiya yo‘nalishi (2–4 gap)' },
        },
      },
    },
    voiceover: VOICE_PROP,
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

const MOTION_GENERATION_LIMIT = 15 * 60_000;
const MOTION_REQUEST_LIMIT = 5 * 60_000;
const motionCodeSchema = {
  type: 'object', additionalProperties: false, required: ['html', 'css', 'js'],
  properties: {
    html: { type: 'string', description: '#root ichidagi HTML' },
    css: { type: 'string', description: 'Sahna CSS' },
    js: { type: 'string', description: 'GSAP: faqat tl ga qo‘shish' },
  },
};

function formatWait(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)} daq ${String(seconds % 60).padStart(2, '0')} son`;
}

async function generateMotion(chatId, content, planSchema, voice) {
  const started = Date.now();
  const remaining = () => Math.max(0, MOTION_GENERATION_LIMIT - (Date.now() - started));
  let stage = 'Ssenariy tuzilmoqda';
  const statusText = () => `🎨 Claude Opus 5.5 — ${stage}\nO‘tgan vaqt: ${formatWait(Date.now() - started)}\nQolgan maksimal vaqt: ${formatWait(remaining())} (jami 15 daqiqa)`;
  const status = await say(chatId, statusText());
  const update = async () => {
    if (status?.message_id) await tg('editMessageText', { chat_id: chatId, message_id: status.message_id, text: statusText() }).catch(() => {});
    else await say(chatId, statusText());
  };
  const progress = setInterval(() => { void update(); }, 60_000);
  const request = async (label, args) => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (remaining() < 1000) throw new Error(`Claude animatsiya generatsiyasi uchun 15 daqiqa tugadi`);
      stage = attempt === 1 ? label : `${label} — qayta urinish (2/2)`;
      await update();
      try {
        if (remaining() < 1000) throw new Error('Claude animatsiya generatsiyasi uchun 15 daqiqa tugadi');
        return await opusCall({ ...args, timeoutMs: Math.min(MOTION_REQUEST_LIMIT, remaining()) });
      } catch (error) {
        if (attempt === 2 || error.retriable !== true || remaining() < 1000) throw error;
        await new Promise((resolve) => setTimeout(resolve, Math.min(2000, remaining())));
      }
    }
  };
  try {
    const plan = await request('Ssenariy va sahnalar rejasi tuzilmoqda', {
      system: [MOTION_GUIDE, voiceRule(voice, 28), MUSIC_RULE, 'Birinchi bosqich: faqat ssenariy va sahnalar rejasi. HTML, CSS va JS yozma. Har sahna uchun aniq vizual yo‘nalish ber.'].join('\n\n'),
      content, schema: planSchema, effort: 'medium', maxTokens: 6000, purpose: 'bot:motion-code',
    });
    const scenes = [];
    let total = 0;
    for (const s of plan.scenes || []) {
      const duration = Math.round(Math.max(2.5, Math.min(6, Number(s.duration) || 4)) * 10) / 10;
      if (scenes.length >= 9 || total + duration > 50) break;
      scenes.push({ ...s, kind: ['intro', 'scene', 'outro'].includes(s.kind) ? s.kind : 'scene', duration });
      total += duration;
    }
    if (!scenes.length) throw new Error('Claude sahnalarni bermadi — ko‘rsatmani aniqroq yozib qayta urinib ko‘ring');
    const textBlocks = content.filter((block) => block.type === 'text');
    const imageBlocks = content.filter((block) => block.type === 'image');
    for (const [i, scene] of scenes.entries()) {
      const sceneContext = [...textBlocks];
      if (imageBlocks[scene.photo - 1]) {
        sceneContext.push({ type: 'text', text: `Bu sahnaning asosiy rasmi: p${scene.photo}.jpg` }, imageBlocks[scene.photo - 1]);
      }
      sceneContext.push({ type: 'text', text: `Video rejasi: ${JSON.stringify(scenes)}\nFaqat ${i + 1}/${scenes.length}-sahna uchun mustaqil HTML, CSS va GSAP kod yoz. Sahna: ${JSON.stringify(scene)}` });
      try {
        const code = await request(`${i + 1}/${scenes.length}-sahna kodi yozilmoqda`, {
          system: MOTION_GUIDE, content: sceneContext, schema: motionCodeSchema, effort: 'medium', maxTokens: 5000, purpose: 'bot:motion-code-scene',
        });
        scene.html = String(code.html || '');
        scene.css = String(code.css || '');
        scene.js = String(code.js || '');
      } catch (error) {
        if (error.retriable !== true || !remaining()) throw error;
        scene.codeFailed = true;
        await say(chatId, `⚠️ ${i + 1}-sahna kodi ikki urinishda tayyorlanmadi. Zaxira animatsiya ishlatiladi.`);
      }
    }
    stage = 'Kodlar tayyor, render boshlanmoqda';
    await update();
    return { ...plan, scenes };
  } catch (error) {
    stage = 'Xato';
    await update();
    throw new Error(`${error.message} (generatsiya davomiyligi: ${formatWait(Date.now() - started)}).`);
  } finally {
    clearInterval(progress);
  }
}

async function imageSize(file) {
  try {
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', file], { timeout: 20_000 });
    return stdout.trim();
  } catch { return '?'; }
}

async function motionJob(args) {
  const st = await toolsStatus();
  if (st.hyperframes && gsapFile()) return motionCodeJob(args);
  if (!args.photos?.length) {
    await say(args.chatId, 'ℹ️ HyperFrames o‘rnatilmagan — rasmsiz video soddaroq usulda (gradient fon + animatsiyali matn) yasaladi. To‘liq animatsiya uchun serverda: sudo bash deploy/install-video-tools.sh');
    return textMotionJob(args);
  }
  await say(args.chatId, 'ℹ️ HyperFrames o‘rnatilmagan — oddiy motion usuli ishlatiladi (sudo bash deploy/install-video-tools.sh).');
  return motionSimpleJob(args);
}

async function motionCodeJob({ chatId, photos, topic, music, voice, dir }) {
  if (photos.length) await say(chatId, `📥 ${photos.length} ta rasm yuklanmoqda…`);
  const pics = photos.length ? await loadPhotos(photos, dir) : [];
  for (const p of pics) p.size = await imageSize(p.file);
  const { file: userMusic } = await resolveMusic(music, dir);
  const brand = await brandName();

  await say(chatId, '🎨 Claude Opus 5.5 animatsiya ssenariysini va har sahnaning kodini yozmoqda (maksimal 15 daqiqa)…');
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (albatta bajar):\n${topic || 'Mebel brendi uchun premium Instagram Reels'}\n\n`
      + `Brend nomi (outro va intro uchun): ${brand}\n`
      + (pics.length ? `${pics.length} ta rasm (fayl nomi va o‘lchami): ${pics.map((p, i) => `p${i + 1}.jpg — ${p.size}`).join(', ')}\n`
        : 'RASM BERILMAGAN — «RASMSIZ REJIM»: butun videoni tipografiya, CSS shakllar va SVG grafika bilan chiz (p1.jpg kabi fayllar YO‘Q, photo = 0).\n')
      + (voice ? 'DIKTOR yoqilgan: pastdagi subtitr uchun y=1250…1460 oralig‘ini matnsiz qoldir.' : ''),
  }];
  pics.forEach((p, i) => {
    content.push({ type: 'text', text: `p${i + 1}.jpg:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.preview } });
  });
  const generationStarted = Date.now();
  const plan = await generateMotion(chatId, content, motionPlanSchema(pics.length), voice);
  const renderStarted = Date.now();
  await say(chatId, `✅ Claude kodlarni ${formatWait(renderStarted - generationStarted)} da tayyorladi. Endi sahnalar render qilinadi.`);
  const { scenes } = plan;
  const pic = (k) => (pics.length ? pics[Math.min(pics.length, Math.max(1, Number(k) || 1)) - 1].file : null);
  const parts = [], flex = [];
  let fallback = 0;
  for (const [i, s] of scenes.entries()) {
    await say(chatId, `🎞 ${i + 1}/${scenes.length}-sahna render qilinmoqda…`);
    let out = s.codeFailed ? null : await renderCodeScene(s, pics, dir, i);
    if (!out) {
      fallback++;
      out = s.kind === 'scene' && pics.length
        ? await renderStill({ file: pic(s.photo), dur: s.duration, move: MOVES[i % MOVES.length], caption: voice ? '' : s.caption }, dir, `f${i}`)
        : await renderCard({ title: s.caption || (s.kind === 'outro' ? 'Bepul o‘lchov' : plan.title), sub: '', bg: pic(s.photo), dur: s.duration, kind: s.kind }, dir, `f${i}`);
    }
    parts.push(out);
    flex.push(s.kind === 'scene');
  }
  const notes = fallback ? [`ℹ️ ${fallback} ta sahna kodi render bo‘lmadi — ular oddiy usulda chizildi.`] : [];
  const introLen = scenes[0].kind === 'intro' ? scenes[0].duration : 0;
  const extra = await voiceAndSubs(chatId, plan.voiceover, voice, dir, Math.max(0.3, introLen - XFADE + 0.2));
  const result = await finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief, notes }, userMusic, { mode: 'motion', flex, ...extra });
  const elapsed = formatWait(Date.now() - generationStarted);
  await say(chatId, result === 'keep' ? `⏱ Sahnalar ${elapsed} da tayyor bo‘ldi. Musiqa tanlovi kutilmoqda.` : `✅ Video ${elapsed} da tayyor bo‘ldi.`);
  return result;
}

// ---- Rasmsiz zaxira (HyperFrames yo'q): har sahna — gradient fon, sekin harakat, animatsiyali sarlavha va izoh
const GRADIENTS = [['0x2A211B', '0x0E0B0A'], ['0x3A2C20', '0x141110'], ['0x1E2420', '0x0B0D0C'], ['0x2E241C', '0x100D0B'], ['0x252A2E', '0x0D0F11']];

async function gradientFrame(dir, i) {
  const out = join(dir, `grad${i}.jpg`);
  const [c0, c1] = GRADIENTS[i % GRADIENTS.length];
  try {
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `gradients=s=${W}x${H}:c0=${c0}:c1=${c1}:x0=0:y0=0:x1=${W}:y1=${H}:nb_colors=2`, '-frames:v', '1', out], { timeout: 30_000 });
  } catch {
    await run(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${c0}:s=${W}x${H}`, '-vf', 'vignette=angle=0.6', '-frames:v', '1', out], { timeout: 30_000 });
  }
  return out;
}

const textMotionSchema = {
  type: 'object', additionalProperties: false,
  required: ['title', 'scenes', 'voiceover', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
    title: { type: 'string', description: 'Video nomi' },
    scenes: {
      type: 'array', description: '5–8 sahna: 1-si hook, oxirgisi chaqiriq',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'sub', 'duration'],
        properties: {
          title: { type: 'string', description: 'Katta matn, 1–4 so‘z' },
          sub: { type: 'string', description: 'Izoh, 2–7 so‘z yoki bo‘sh' },
          duration: { type: 'number', description: '2.5–4.5 soniya' },
        },
      },
    },
    voiceover: VOICE_PROP,
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
};

async function textMotionJob({ chatId, topic, music, voice, dir }) {
  const { file: userMusic } = await resolveMusic(music, dir);
  const brand = await brandName();
  await say(chatId, '🧠 Claude Opus 5.5 ssenariy asosida sahnalarni tuzmoqda…');
  const plan = await opusCall({
    system: [
      'Sen Airo Concept (buyurtma mebel) brendi uchun premium motion-dizaynersan. Rasm yo‘q — video faqat kinetik tipografiyadan iborat (to‘q yog‘och rangli gradient fon, oltin aksent).',
      'Rahbar ssenariysi bo‘yicha 18–35 soniyalik vertikal Reels uchun 5–8 sahna tuz: 1-sahna — kuchli hook, so‘ng asosiy fikrlar/bosqichlar/afzalliklar (har sahnada bitta fikr), oxirgisi — chaqiriq.',
      'Matnlar o‘zbek LOTIN, emoji yo‘q, juda qisqa va ta’sirli; raqamlar bo‘lsa ishlat («3 yil kafolat», «14 kunda tayyor»). Apostrof: o‘, g‘.',
      voiceRule(voice, 28), MUSIC_RULE,
    ].join('\n'),
    content: [{ type: 'text', text: `RAHBAR SSENARIYSI / KO‘RSATMASI (albatta bajar):\n${topic}\n\nBrend: ${brand}` }],
    schema: textMotionSchema,
    effort: 'medium',
    maxTokens: 6000,
    purpose: 'bot:motion-text',
  });
  const scenes = (plan.scenes || []).slice(0, 9);
  if (!scenes.length) throw new Error('Claude sahnalarni bermadi — ssenariyni aniqroq yozib qayta urinib ko‘ring');
  const parts = [], flex = [];
  for (const [i, sc] of scenes.entries()) {
    await say(chatId, `🎞 ${i + 1}/${scenes.length}-sahna…`);
    const dur = Math.round(Math.max(2.5, Math.min(4.5, Number(sc.duration) || 3.5)) * 10) / 10;
    const last = i === scenes.length - 1;
    parts.push(await renderStill({ file: await gradientFrame(dir, i), dur, move: i % 2 ? 'zoom_out' : 'zoom_in',
      card: { title: sc.title, sub: sc.sub, brand: i === 0 || last ? brand : '' } }, dir, `t${i}`));
    flex.push(i > 0 && !last);
  }
  const extra = await voiceAndSubs(chatId, plan.voiceover, voice, dir, 0.3);
  return finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief, notes: [] }, userMusic, { mode: 'motion', flex, ...extra });
}

async function motionSimpleJob({ chatId, photos, topic, music, voice, dir }) {
  await say(chatId, `📥 ${photos.length} ta rasm yuklanmoqda…`);
  const pics = await loadPhotos(photos, dir);
  const { file: userMusic } = await resolveMusic(music, dir);

  await say(chatId, '🧠 GPT Astra (ChatGPT obuna) rasmlarni ko‘rib, motion video rejasini tuzmoqda…');
  const content = [{ type: 'text', text: `RAHBAR KO‘RSATMALARI (albatta bajar):\n${topic || 'Mebel brendi uchun Instagram Reels'}\n\n${pics.length} ta rasm berilgan.` }];
  pics.forEach((p, i) => {
    content.push({ type: 'text', text: `Rasm ${i + 1}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.preview } });
  });
  const plan = await topCall({
    system: [
      'Sen Airo Concept (buyurtma mebel) brendi uchun premium motion-dizayner va video montajchisan.',
      'Rasmlardan vertikal 9:16 Reels uchun 15–35 soniyalik motion video rejasini tuz: intro kartochka → slaydlar → outro (chaqiriq).',
      'Slaydlar: har bir rasm 2–4.5 s; eng chiroylisi birinchi; mantiqiy hikoya (umumiy ko‘rinish → detallar → natija yoki jarayon tartibida).',
      'Kamera harakatini kadrga mosla: keng interyer — pan_left/pan_right; detal (tutqich, faktura) — zoom_in; baland shkaf — pan_up; ketma-ket slaydlarda harakatni almashtirib tur.',
      'Bir rasmni ikki marta ishlatish mumkin (boshqa harakat bilan). Yozuvlar: 1–4 so‘z, o‘zbek lotin, emoji va belgilarsiz, har slaydga shart emas.',
      voiceRule(voice, 25),
      MUSIC_RULE,
    ].join('\n'),
    content,
    schema: motionSchema(pics.length),
    effort: 'high',
    maxTokens: 8000,
    purpose: 'bot:motion',
  });

  const pic = (k) => pics[Math.min(pics.length, Math.max(1, Number(k) || 1)) - 1].file;
  const parts = [], flex = [];
  let total = INTRO_SEC;
  await say(chatId, '✨ Motion video sahnalari tayyorlanmoqda…');
  parts.push(await renderCard({ title: plan.intro?.title || plan.title || 'Airo Concept', sub: plan.intro?.sub || '', bg: pic(plan.intro?.photo), dur: INTRO_SEC, kind: 'intro' }, dir, 0));
  flex.push(false);
  const slides = (plan.slides || []).length ? plan.slides : pics.map((_, i) => ({ photo: i + 1, duration: 3, move: MOVES[i % MOVES.length], caption: '' }));
  for (const [i, s] of slides.entries()) {
    const dur = Math.max(2, Math.min(4.5, Number(s.duration) || 3));
    if (total + dur > 55) break;
    parts.push(await renderStill({ file: pic(s.photo), dur, move: MOVES.includes(s.move) ? s.move : 'zoom_in', caption: voice ? '' : s.caption }, dir, i));
    flex.push(true);
    total += dur;
  }
  parts.push(await renderCard({ title: plan.outro?.title || 'Bepul o‘lchov', sub: plan.outro?.sub || 'Directga yozing', bg: pic(plan.outro?.photo || pics.length), dur: OUTRO_SEC, kind: 'outro' }, dir, 1));
  flex.push(false);
  const extra = await voiceAndSubs(chatId, plan.voiceover, voice, dir, INTRO_SEC - XFADE + 0.2);
  return finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief }, userMusic, { mode: 'motion', flex, ...extra });
}

// ---------------------------------------------------------------- 4) AI video generatsiya
const AI_MAX_SHOTS = 3;
const aiSchema = (n) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'shots', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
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
  const { file: userMusic } = await resolveMusic(music, dir);

  await say(chatId, '🧠 GPT Astra (ChatGPT obuna) AI video ssenariysi va promptlarini yozmoqda…');
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMALARI (albatta bajar):\n${topic || 'Mebel brendi uchun premium Reels'}\n\n`
      + (pics.length ? `${pics.length} ta rasm berilgan (mahsulot yoki interyer) — videoda aynan shu mebel ko‘rinsin.` : 'Rasm berilmagan — faqat matndan video.'),
  }];
  pics.forEach((p, i) => {
    content.push({ type: 'text', text: `Rasm ${i + 1}:` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.preview } });
  });
  const plan = await topCall({
    system: [
      'Sen Airo Concept (buyurtma mebel) uchun AI video rejissyorisan. Video generator modeli (Gemini Omni) uchun kadrlar rejasini tuz.',
      `Ko‘pi bilan ${AI_MAX_SHOTS} ta kadr, har biri 4–10 s, jami 8–25 s, vertikal 9:16.`,
      'Prompt INGLIZ tilida, aniq va kinematografik bo‘lsin: sahna, mebel (material, rang, faktura), yorug‘lik (soft natural daylight, warm interior light),',
      'kamera harakati (slow dolly-in, smooth orbit, gentle push-in, crane up), kayfiyat (premium, modern, minimal), «photorealistic, 4k commercial» uslubi.',
      'Rasm berilgan bo‘lsa — promptda «keep the furniture exactly as in the reference image» kabi aniq yoz va mos rasm raqamlarini photos ga qo‘y.',
      'Ekranda matn, logotip, suv belgisi yaratma (promptga «no text, no logos» qo‘sh); odam yuzlarini yirik planda ko‘rsatma.',
      'Ovoz: promptda faqat yumshoq atmosfera tovushi so‘ra (musiqa keyin alohida qo‘yiladi).',
      MUSIC_RULE,
    ].join('\n'),
    content,
    schema: aiSchema(pics.length),
    effort: 'high',
    maxTokens: 6000,
    purpose: 'bot:aivideo',
  });

  const shots = (plan.shots || []).slice(0, AI_MAX_SHOTS).filter((s) => s.prompt);
  if (!shots.length) throw new Error('Claude kadrlar rejasini bermadi — ko‘rsatmani aniqroq yozib qayta urinib ko‘ring');
  const parts = [];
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
    parts.push(await renderShot({ start: 0, end: Math.max(MIN_SEG, p.duration - 0.05), caption: s.caption }, { file, ...p }, dir, i));
  }
  return finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief }, userMusic, { mode: 'ai', flex: parts.map(() => false) });
}

// ---------------------------------------------------------------- 5) Hikoya Reels (diktor + so'zma-so'z subtitr)
// Namuna uslubi: 0-kadrda muqova (poster), so'ng har gapga yangi premium kadr (sekin yaqinlashish, keskin kesish),
// markazda katta serif subtitr — so'zlar diktor aytgan sari paydo bo'ladi, aytilayotgan so'z oltin-sariq va yorqin,
// yuqori chapda oq logotip, oxirida logotip devorda yorishib paydo bo'ladi + chaqiriq.
const SERIF = pick([process.env.VIDEO_SERIF_FONT, '/usr/share/fonts/truetype/dmserif/DMSerifDisplay-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf', '/usr/share/fonts/TTF/DejaVuSerif-Bold.ttf']);
const SERIF_NAME = SERIF && /DMSerif/i.test(SERIF) ? 'DM Serif Display' : 'DejaVu Serif';
const STORY_GOLD = '&H005AE1F7&'; // #F7E15A → &HBBGGRR
const COVER_SEC = 0.55; // muqova faqat birinchi lahzada (Reels/Telegram oldindan ko'rinishi uchun)
const STORY_TAIL = 2.6; // oxirgi gapdan keyin logotip uchun vaqt
const STORY_MAX_PHOTOS = 12;
const STORY_MAX_GEN = 10; // bitta videoga ko'pi bilan shuncha yangi rasm generatsiya qilinadi
const STORY_MAX_ANIM = 6; // shundan nechtasi harakatga keltiriladi (har biri +1 rasm tahriri yoki AI video — pullik)
const STORY_MAX_AI_VIDEO = Number(process.env.STORY_MAX_AI_VIDEO || 4); // haqiqiy AI video (Gemini Omni) ko'pi bilan
const STORY_ACTIONS = ['none', 'doors_open', 'drawer_out', 'lift_down', 'light_on', 'reveal'];
const REPO_LOGO = fileURLToPath(new URL('../../../../admin/assets/logo.png', import.meta.url));

/** Oq, shaffof fonli logotip: VIDEO_LOGO (tayyor PNG) yoki adminkadagi logotipdan (yashil fon olib tashlanadi) */
async function prepLogo(dir) {
  const own = process.env.VIDEO_LOGO;
  if (own && existsSync(own)) return own;
  if (!existsSync(REPO_LOGO)) return null;
  const out = join(dir, 'logo_w.png');
  try {
    await run(FFMPEG, ['-y', '-v', 'error', '-i', REPO_LOGO, '-frames:v', '1', '-vf',
      "crop=iw*0.84:ih*0.37:iw*0.08:ih*0.305,format=rgba,geq=r='255':g='255':b='255':a='clip((r(X,Y)+g(X,Y)+b(X,Y))*0.75-270,0,255)'",
      out], { timeout: 60_000 });
    return existsSync(out) ? out : null;
  } catch (e) { console.error('[logo]', e.message); return null; }
}

/** Sekin, nozik kamera harakati (namunadagidek: 6–8% yaqinlashish yoki yon tomonga siljish) */
function storyMove(move, N) {
  const p = `(on/${N})`;
  const cx = 'iw/2-(iw/zoom/2)', cy = 'ih/2-(ih/zoom/2)';
  switch (move) {
    case 'zoom_out': return { z: `1.09-0.08*${p}`, x: cx, y: cy };
    case 'pan_left': return { z: '1.09', x: `(iw-iw/zoom)*(1-${p})`, y: cy };
    case 'pan_right': return { z: '1.09', x: `(iw-iw/zoom)*${p}`, y: cy };
    case 'pan_up': return { z: '1.09', x: cx, y: `(ih-ih/zoom)*(1-${p})` };
    case 'pan_down': return { z: '1.09', x: cx, y: `(ih-ih/zoom)*${p}` };
    default: return { z: `1.01+0.08*${p}`, x: cx, y: cy };
  }
}

/** Rasm → to'liq ekran (kesib), sekin harakat, iliq rang */
async function renderStoryStill(file, dur, move, dir, i) {
  const out = join(dir, `story${i}.mp4`);
  const N = Math.round(dur * 30) + 2;
  const m = storyMove(move, N);
  const BW = W * 2, BH = H * 2;
  const fc = `[0:v]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},setsar=1,format=yuv420p,`
    + `zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${N}:s=${W}x${H}:fps=30,${grade()}[v]`;
  await run(FFMPEG, ['-y', '-v', 'error', '-i', file,
    '-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-filter_complex', fc, '-map', '[v]', '-map', '1:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-t', dur.toFixed(2), out], { timeout: 5 * 60_000 });
  return out;
}

/**
 * Harakat animatsiyasi (AI video kaliti bo'lmasa): boshlang'ich holat (yopiq) → tugagan holat (ochiq).
 * Kamera ikkala kadrda uzluksiz bir xil harakatlanadi, o'rtada holatlar silliq almashadi — eshik/tortma ochilgandek.
 */
async function renderStoryMorph(fileA, fileB, dur, move, dir, i) {
  const out = join(dir, `story${i}.mp4`);
  const N = Math.round(dur * 30) + 2;
  const off = Math.max(0.3, dur * 0.28);
  const tr = Math.max(0.4, Math.min(dur * 0.5, dur - off - 0.25));
  const offF = Math.round(off * 30);
  const BW = W * 2, BH = H * 2;
  const zp = (shift) => {
    const m = storyMove(move === 'zoom_out' ? 'zoom_out' : 'zoom_in', N);
    const fix = (e) => e.replaceAll('on/', `(on+${shift})/`);
    return `zoompan=z='${fix(m.z)}':x='${m.x}':y='${m.y}':d=${N}:s=${W}x${H}:fps=30`;
  };
  const pre = `scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},setsar=1,format=yuv420p`;
  const fc = `[0:v]${pre},${zp(0)},trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS[a];`
    + `[1:v]${pre},${zp(offF)},trim=duration=${dur.toFixed(3)},setpts=PTS-STARTPTS[b];`
    + `[a][b]xfade=transition=fade:duration=${tr.toFixed(3)}:offset=${off.toFixed(3)},${grade()}[v]`;
  await run(FFMPEG, ['-y', '-v', 'error', '-i', fileA, '-i', fileB,
    '-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-filter_complex', fc, '-map', '[v]', '-map', '2:a:0',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-t', dur.toFixed(2), out], { timeout: 5 * 60_000 });
  return out;
}

/**
 * Video klip → kerakli uzunlikdagi bo'lak, ovozsiz. [from, to] — Claude tanlagan harakat oynasi (masalan pantograf to'liq
 * tushishi): u bo'lak uzunligiga tezlik bilan sig'diriladi (0.6×–2.5×), shunda harakat boshidan oxirigacha ko'rinadi.
 * Telefonda olingan xom kadr: kerak bo'lsa barqarorlashtiriladi, biroz tiniqlashtiriladi.
 */
async function renderStoryClip(clip, from, to, dur, dir, i, stabilize = false) {
  const out = join(dir, `story${i}.mp4`);
  const avail = Math.max(0.3, clip.duration - 0.05);
  let start = Math.max(0, Math.min(Number(from) || 0, avail - 0.3));
  let win = Number(to) > start + 0.3 ? Math.min(Number(to), avail) - start : dur;
  win = Math.max(0.3, Math.min(win, avail - start));
  if (win < dur && start + dur <= avail && !(Number(to) > start)) win = dur;
  const speed = Math.max(0.6, Math.min(2.5, win / dur)); // >1 — tezlashtirish
  win = Math.min(avail - start, dur * speed);
  let pre = '';
  if (stabilize && (await toolsStatus()).vidstab) {
    const trf = join(dir, `sstab${i}.trf`);
    try {
      await run(FFMPEG, ['-y', '-v', 'error', '-ss', start.toFixed(2), '-t', win.toFixed(2), '-i', clip.file,
        '-vf', `vidstabdetect=shakiness=7:accuracy=12:result='${trf}'`, '-f', 'null', '-'], { timeout: 5 * 60_000 });
      if (existsSync(trf)) pre = `vidstabtransform=input='${trf}':smoothing=24:zoom=5,`;
    } catch (e) { console.error('[vidstab]', e.message); }
  }
  const vf = `${pre}setpts=${(1 / speed).toFixed(4)}*PTS,${FIT},unsharp=5:5:0.55:5:5:0,${grade()},tpad=stop_mode=clone:stop_duration=3`;
  await run(FFMPEG, ['-y', '-v', 'error', '-ss', start.toFixed(2), '-t', (win + 0.15).toFixed(2), '-i', clip.file,
    '-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
    '-map', '0:v:0', '-map', '1:a:0', '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-t', dur.toFixed(2), out], { timeout: 8 * 60_000 });
  return out;
}

const coverText = (s) => assText(s).toUpperCase();

/**
 * Hikoya subtitri: 2 qatorgacha ibora, so'zlar aytilgan sari paydo bo'ladi (oldingilari oq, joriysi sariq + kichik «pop»),
 * yumshoq yorug'lik (glow). Boshida — muqova (qoraytirilgan fon, katta sarlavha, sariq urg'u, belgi).
 */
async function writeStoryAss(words, cover, file) {
  const chunks = [];
  let cur = [];
  for (const [k, w] of words.entries()) {
    cur.push(w);
    const next = words[k + 1];
    const chars = cur.reduce((a, x) => a + x[2].length + 1, 0);
    if (cur.length >= 5 || !next || /[.!?…]$/.test(w[2]) || next[0] - w[1] > 0.45 || chars > 26) { chunks.push(cur); cur = []; }
  }
  const Y = Math.round(H * 0.6);
  const ev = [];
  for (const [ci, ch] of chunks.entries()) {
    const texts = ch.map((w) => assText(w[2]).replace(/[.,…;:]+$/, '')); // savol/undov belgisi qoladi
    const total = texts.reduce((a, t) => a + t.length + 1, 0);
    let brk = -1; // shu so'zdan keyin yangi qator
    if (total > 15 && texts.length > 1) {
      let acc = 0;
      for (let k = 0; k < texts.length - 1; k++) { acc += texts[k].length + 1; if (acc >= total / 2) { brk = k; break; } }
      if (brk < 0) brk = texts.length - 2;
    }
    const nextChunk = chunks[ci + 1]?.[0]?.[0] ?? Infinity;
    ch.forEach((w, j) => {
      const s = w[0];
      const e = j < ch.length - 1 ? ch[j + 1][0] : Math.min(w[1] + 0.4, nextChunk);
      if (e - s < 0.04) return;
      let line = '';
      for (let k = 0; k <= j; k++) {
        const t = k === j
          ? `{\\c${STORY_GOLD}\\3c${STORY_GOLD}\\fscx114\\fscy114\\t(0,150,\\fscx100\\fscy100)}${texts[k]}{\\c&HFFFFFF&\\3c&HFFFFFF&\\fscx100\\fscy100}`
          : texts[k];
        line += t + (k === brk && k < j ? '\\N' : k < j ? ' ' : '');
      }
      ev.push(`Dialogue: 1,${assTime(s)},${assTime(e)},Story,,0,0,0,,{\\pos(540,${Y})\\blur7${j === 0 ? '\\fad(120,0)' : ''}}${line}`);
    });
  }
  const c = cover || {};
  const top = coverText(c.top), accent = coverText(c.accent), badge = coverText(c.badge), bottom = coverText(c.bottom);
  if (top || accent) {
    const end = assTime(COVER_SEC);
    const fs = (t) => (t.length > 14 ? 92 : t.length > 10 ? 108 : 124);
    ev.push(`Dialogue: 0,0:00:00.00,${end},Cover,,0,0,0,,{\\an7\\pos(0,0)\\p1\\c&H000000&\\alpha&H6A&\\bord0\\shad0}m 0 0 l ${W} 0 ${W} ${H} 0 ${H}{\\p0}`);
    if (top) ev.push(`Dialogue: 1,0:00:00.00,${end},Cover,,0,0,0,,{\\an2\\pos(540,800)\\fs${fs(top)}}${top}`);
    if (accent) ev.push(`Dialogue: 1,0:00:00.00,${end},Cover,,0,0,0,,{\\an8\\pos(540,812)\\fs${fs(accent)}\\c${STORY_GOLD}}${accent}`);
    if (badge) ev.push(`Dialogue: 1,0:00:00.00,${end},Badge,,0,0,0,,{\\an8\\pos(540,1000)}${badge}`);
    if (bottom) ev.push(`Dialogue: 1,0:00:00.00,${end},Cover,,0,0,0,,{\\an8\\pos(540,1150)\\fs50\\bord0}${bottom}`);
  }
  const bold = SERIF_NAME === 'DejaVu Serif' ? -1 : 0;
  await writeFile(file, [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${W}`, `PlayResY: ${H}`, 'ScaledBorderAndShadow: yes', 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Story,${SERIF_NAME},84,&H00FFFFFF,&H00FFFFFF,&H90FFFFFF,&H70000000,${bold},0,0,0,100,100,0,0,1,5,2,8,60,60,0,1`,
    `Style: Cover,${FONT_NAME},120,&H00FFFFFF,&H00FFFFFF,&H00000000,&H90000000,-1,0,0,0,100,100,1,0,1,0,5,5,50,50,0,1`,
    `Style: Badge,${FONT_NAME},78,&H00141414,&H00141414,${STORY_GOLD.replace(/&$/, '')},&H00000000,-1,0,0,0,100,100,2,0,3,16,0,8,50,50,0,1`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...ev, '',
  ].join('\n'));
  return file;
}

const storySchema = (n) => ({
  type: 'object',
  additionalProperties: false,
  required: ['title', 'cover', 'new_images', 'lines', 'logo_from_line', 'post', 'music_brief'],
  properties: {
    music_brief: MUSIC_BRIEF,
    new_images: {
      type: 'array',
      description: `Yangi yaratiladigan kadrlar (0–${STORY_MAX_GEN} ta). Ular M${n + 1}, M${n + 2}… raqamini oladi va shots ichida shu raqam bilan ishlatiladi`,
      items: {
        type: 'object', additionalProperties: false, required: ['prompt', 'action', 'end_prompt', 'video_prompt'],
        properties: {
          prompt: { type: 'string', description: 'Rasm generatori uchun INGLIZCHA batafsil prompt: nima, qaysi plan (close-up / wide), material, rang, yorug‘lik, kamera burchagi. Harakat bo‘lsa — BOSHLANG‘ICH holat (masalan eshiklar yopiq)' },
          action: { type: 'string', enum: STORY_ACTIONS, description: 'Kadrdagi harakat: doors_open — shkaf/javon eshiklari ochiladi; drawer_out — tortma chiqadi; lift_down — pantograf (kiyim lifti) tushadi; light_on — ichki LED yonadi; reveal — boshqa o‘zgarish; none — harakatsiz' },
          end_prompt: { type: 'string', description: 'INGLIZCHA: harakat tugagandagi holat — faqat nima o‘zgargani (masalan «the wardrobe doors are now fully open, revealing illuminated shelves with neatly folded clothes»). none bo‘lsa bo‘sh' },
          video_prompt: { type: 'string', description: 'INGLIZCHA: AI video uchun harakat tavsifi (masalan «the hinged walnut doors slowly and smoothly swing open, static camera with a gentle push-in, no people»). none bo‘lsa bo‘sh' },
        },
      },
    },
    title: { type: 'string', description: 'Video nomi' },
    cover: {
      type: 'object', additionalProperties: false, required: ['top', 'accent', 'badge', 'bottom'],
      description: 'Muqova (poster) — videoning 0-kadri, Reels oldindan ko‘rinishi',
      properties: {
        top: { type: 'string', description: '1–2 so‘z (oq), masalan «Mebelning»' },
        accent: { type: 'string', description: '1–2 so‘z (oltin rangda), masalan «sifatini»' },
        badge: { type: 'string', description: '1–3 so‘z sariq plashkada, masalan «3 soniyada» yoki bo‘sh' },
        bottom: { type: 'string', description: '2–4 so‘zli savol, masalan «qanday bilish mumkin?» yoki bo‘sh' },
      },
    },
    lines: {
      type: 'array',
      description: 'Diktor gaplari ketma-ketligi; har gap ostida 1–3 kadr',
      items: {
        type: 'object', additionalProperties: false, required: ['text', 'shots'],
        properties: {
          text: { type: 'string', description: 'Gap: 3–9 so‘z, o‘zbek LOTIN, raqamlar so‘z bilan' },
          shots: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false, required: ['media', 'from', 'to', 'move', 'stabilize'],
              properties: {
                media: { type: 'integer', description: `Material raqami: mavjudlar 1–${n}, yangi yaratiladiganlar ${n + 1} dan boshlab` },
                from: { type: 'number', description: 'Video bo‘lsa — kerakli harakat boshlanishi, soniya; rasm bo‘lsa 0' },
                to: { type: 'number', description: 'Video bo‘lsa — harakat tugashi, soniya (oyna kadr uzunligiga tezlik bilan sig‘diriladi); rasm bo‘lsa 0' },
                stabilize: { type: 'boolean', description: 'Video qo‘lda olingan va titrayotgan bo‘lsa true' },
                move: { type: 'string', enum: MOVES, description: 'Rasm uchun kamera harakati' },
              },
            },
          },
        },
      },
    },
    logo_from_line: { type: 'integer', description: 'Logotip qaysi gapdan (1 dan) paydo bo‘ladi — odatda brend nomi aytilgan gap' },
    post: { type: 'string', description: 'Instagram/Telegram post matni va 5–8 xeshteg' },
  },
});

async function storyJob({ chatId, clips = [], photos = [], topic, music, voice, dir, animated = false }) {
  const maxAnim = animated ? STORY_MAX_GEN : STORY_MAX_ANIM;
  if (!(await ttsReady())) throw new Error('Diktor o‘rnatilmagan — serverda: sudo bash deploy/install-video-tools.sh');
  if (clips.length || photos.length) await say(chatId, `📥 Materiallar yuklanmoqda (${clips.length} ta video, ${photos.length} ta rasm)…`);
  const info = clips.length ? await loadClips(clips, dir) : [];
  // Xom (telefonda olingan) uzun videolar: har ~2.5 s dan kadr — Claude har harakatni (pantograf, tortma, eshik) ko'rsin
  const perClip = (c) => Math.max(4, Math.min(16, Math.round(c.duration / 2.5), Math.floor(64 / Math.max(1, info.length))));
  if (info.length) await say(chatId, '🔎 Videolar kadrma-kadr tahlilga tayyorlanmoqda…');
  for (const [i, c] of info.entries()) Object.assign(c, await sceneFrames(c, dir, i, perClip(c)));
  const pics = photos.length ? await loadPhotos(photos.slice(0, STORY_MAX_PHOTOS), dir) : [];
  const media = [...info.map((c) => ({ kind: 'video', clip: c })), ...pics.map((p) => ({ kind: 'photo', file: p.file, preview: p.preview }))];
  if (!media.length && !String(topic || '').trim()) throw new Error('Rasm yuborilmagan bo‘lsa — mavzu yoki ssenariy yozing, kadrlarni o‘zim yarataman');
  const gen = await imageGenInfo();
  const own = media.length;
  const { file: userMusic } = await resolveMusic(music, dir);
  const brand = await brandName();

  await say(chatId, '🧠 GPT Astra (ChatGPT obuna) hikoya ssenariysi, diktor matni va kadrlar tartibini tuzmoqda…');
  const content = [{
    type: 'text',
    text: `RAHBAR KO‘RSATMASI (albatta bajar):\n${topic || 'Mebel sifati haqida premium Reels'}\n\nBrend: ${brand}\n\nMateriallar (${media.length} ta):\n`
      + (media.length ? media.map((m, i) => `M${i + 1}: ${m.kind === 'video' ? `video, ${m.clip.duration.toFixed(1)} s` : 'rasm'}`).join('\n') : '(rahbar material yubormagan — barcha kadrlarni new_images orqali yarat)'),
  }];
  media.forEach((m, i) => {
    if (m.kind === 'photo') {
      content.push({ type: 'text', text: `M${i + 1} (rasm):` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: m.preview } });
    } else {
      for (const f of m.clip.frames) {
        content.push({ type: 'text', text: `M${i + 1} (video), ${f.t} s:` });
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f.data } });
      }
    }
  });
  const plan = await topCall({
    system: [
      `Sen ${brand} (buyurtma mebel) brendining premium Reels rejissyori va kopirayterisan. Format: «hikoya Reels» — diktor gapiradi, ekranda so‘zma-so‘z subtitr, har gapda yangi chiroyli kadr.`,
      'TUZILMA (25–40 soniya, 8–13 gap): 1) hook-savol yoki qiziqtiruvchi fikr («Mukammallik tasodifmi?»); 2) javob/sir («Aslida hammasi materialdan boshlanadi»);',
      '3) 4–7 gap — detallar va afzalliklar: material, furnitura, har harakat silliqligi, aniq chiziqlar, ichki qulaylik, dizayn yaxlitligi (har gap — bitta fikr, kadrdagi narsaga mos);',
      '4) natija («Natijada bu shunchaki mebel emas…»); 5) brend gapi («AIROCONCEPT — loyihangizni birgalikda yaratamiz»); 6) chaqiriq («Batafsil ma’lumot uchun profilga o‘ting»).',
      'Gaplar qisqa (3–9 so‘z), ritmik, ilhomlantiruvchi; o‘zbek LOTIN, apostrof: o‘ g‘; emoji va qisqartma yo‘q; raqamlar so‘z bilan («uch soniyada»).',
      'Agar rahbar diktor matnini to‘liq yozgan bo‘lsa — aynan o‘sha matnni o‘zgartirmasdan gaplarga bo‘lib ishlat.',
      'KADRLAR: har gapga 1–2 kadr (gap 6 so‘zdan uzun bo‘lsa — 2 ta). Kadr gap ma’nosiga mos bo‘lsin (material haqida — faktura yaqin plani, furnitura — mexanizm, natija — umumiy interyer).',
      'Barcha materiallardan foydalan, bir xil materialni ketma-ket qo‘yma; eng chiroyli umumiy interyer — oxirgi gaplar uchun (unda logotip paydo bo‘ladi). Video uchun from — eng chiroyli harakat boshlanishi.',
      'XOM VIDEO (telefonda olingan showroom/obyekt kadrlari): eng ta’sirli harakatlarni top — pantograf (kiyim lifti) tushishi, tortma/poyabzal tokchasi chiqishi, eshik silliq ochilishi, yoritilgan oyna, faktura yaqin plani.',
      'Har harakatni [from, to] oynasi bilan to‘liq ol (boshlanishidan tugashigacha) — u kadrga 1.3–2× tezlashtirib sig‘diriladi; sekin, bir joyda turgan joylarni tashla. Qora kadr, xira/fokussiz, kamera keskin burilgan, odam kadrni to‘sgan va yuzi yirik ko‘ringan joylarni olma.',
      'Bir videodan turli lahzalarni bir necha kadr qilib olish mumkin (bir xil oynani takrorlama). Qo‘lda titrab olingan bo‘lsa stabilize=true. Diktor gapi shu kadrdagi funksiyani tushuntirsin («Kiyim lifti — yuqori javonga bo‘yingiz yetmasa ham», «Poyabzal uchun yashirin tokcha»).',
      'Rasm uchun harakat: detal/faktura — zoom_in; keng interyer — pan_left yoki pan_right; baland shkaf — pan_up; ketma-ket kadrlarda almashtir.',
      `YANGI KADRLAR: videoda 7–10 xil kadr bo‘lsin. Mavjud materiallar yetmasa (yoki yo‘q bo‘lsa) — yetishmaganini new_images bilan to‘ldir (ko‘pi bilan ${STORY_MAX_GEN} ta), ular M${media.length + 1} dan raqamlanadi.`,
      'new_images promptlari: bitta brend uslubida — qorong‘i premium interyer, iliq yashirin LED, yong‘oq yog‘och, mat taupe fasad, marmar; har biri boshqa plan: material/faktura makro, qo‘l tortmani ochmoqda, furnitura (blum petlya, tortma mexanizmi), stoleshnitsa qirrasi, ichki yoritilgan javon, umumiy oshxona, yotoqxona, mehmonxona devor paneli.',
      `ANIMATSIYA: yangi kadrlardan kamida 4 tasi (ko‘pi bilan ${maxAnim}) HARAKATLI bo‘lsin — shkaf eshiklari ochiladi, tortma chiqadi, kiyim lifti tushadi, ichki yoritish yonadi. Bunday kadr prompti boshlang‘ich holatni (yopiq), end_prompt — tugagan holatni (ochiq) tasvirlaydi, sahna va kamera bir xil qoladi.`,
      'Harakatli kadrni diktor shu harakatni aytayotgan gapga qo‘y (masalan «Eshiklar ovozsiz va silliq ochiladi»), unga yetarli vaqt ber: shu gapda faqat bitta kadr bo‘lsin. Hikoya animatsiya orqali aytilsin: yopiq → ochiq → ichki qulaylik → natija.',
      ...(animated ? ['ANIMATSION HIKOYA REJIMI: butun video harakatli kadrlardan iborat bo‘lsin — new_images ning deyarli hammasida action (none emas), 8–10 ta kadr; hikoya mebel «jonlanib» o‘z funksiyalarini ko‘rsatayotgandek aytilsin (eshik ochiladi → ichida yoritilgan javonlar → tortma chiqadi → lift tushadi → natija). Rahbar rasm bergan bo‘lsa ham yangi kadrlar shu mebel uslubida yaratiladi.'] : []),
      'Promptda matn, harf, logotip so‘rama; odam yuzi ko‘rinmasin (faqat qo‘l bo‘lishi mumkin). Rahbar rasm bergan bo‘lsa — yangi kadrlar ham o‘sha uslub va ranglarda bo‘lsin.',
      'MUQOVA: qisqa, kuchli va’da yoki savol (masalan top «Mebelning», accent «sifatini», badge «3 soniyada», bottom «qanday bilish mumkin?»).',
      MUSIC_RULE + ' Bu formatga — sokin, premium, kinematik fon (piano/ambient/cinematic), diktorga xalal bermasin.',
    ].join('\n'),
    content,
    schema: storySchema(media.length),
    effort: 'high',
    maxTokens: 10000,
    purpose: 'bot:story',
  });

  const newImgs = (plan.new_images || []).filter((x) => String(x.prompt || '').trim()).slice(0, STORY_MAX_GEN);
  const prompts = newImgs.map((x) => String(x.prompt).trim());
  let animLeft = maxAnim;
  let aiLeft = STORY_MAX_AI_VIDEO;
  const vgen = await import('./video-gen.js');
  const realVideo = await vgen.videoGenReady();
  let animWarned = false;
  if (prompts.length) {
    const nAnim = Math.min(maxAnim, newImgs.filter((x) => x.action && x.action !== 'none').length);
    await say(chatId, `🖼 ${prompts.length} ta kadr rasmi yaratilmoqda (${gen.label})${nAnim ? `, ${nAnim} tasi harakatga keltiriladi (${realVideo ? 'AI video — Gemini Omni' : 'kalit kadrlar animatsiyasi'})` : ''}…`);
    let warned = false;
    for (const [k, p] of prompts.entries()) {
      try {
        const r = await generateImage(p, 1000 + k);
        const file = join(dir, `gen_img${k}.png`);
        await writeFile(file, r.buf);
        const spec = newImgs[k];
        const entry = { kind: 'photo', file };
        if (spec.action && spec.action !== 'none' && animLeft > 0) {
          animLeft--;
          try {
            if (realVideo && aiLeft > 0 && spec.video_prompt) {
              aiLeft--;
              const vbuf = await vgen.generateClip({ prompt: `${spec.video_prompt}. Keep the furniture, materials and camera exactly as in the reference image. Photorealistic premium commercial, no text, no people faces.`, images: [{ data: r.buf.toString('base64'), mime: 'image/png' }], seconds: 5 });
              const vfile = join(dir, `gen_vid${k}.mp4`);
              await writeFile(vfile, vbuf);
              const pv = await probe(vfile);
              if (pv.hasVideo && pv.duration > 1) Object.assign(entry, { kind: 'video', anim: true, clip: { file: vfile, ...pv } });
            }
            if (entry.kind === 'photo' && spec.end_prompt) {
              const end = join(dir, `gen_img${k}_end.png`);
              await writeFile(end, await editImage(r.buf, spec.end_prompt));
              entry.endFile = end;
            }
          } catch (e) {
            console.error('[story anim]', e.message);
            if (!animWarned) { animWarned = true; await say(chatId, `⚠️ Harakatli kadr yaratilmadi (oddiy kadr ishlatiladi): ${escHtml(e.message)}`); }
          }
        }
        media.push(entry);
        if (r.warn && !warned) { warned = true; await say(chatId, `ℹ️ ${escHtml(r.warn)} — bepul generatorga o‘tildi.`); }
      } catch (e) {
        console.error('[story img]', e.message);
        if (!warned) { warned = true; await say(chatId, `⚠️ Rasm yaratilmadi: ${escHtml(e.message)}`); }
        media.push(null); // raqamlash buzilmasin
      }
    }
  }
  const okMedia = media.filter(Boolean);
  if (okMedia.length < 2) throw new Error(own ? 'Kadrlar yetarli emas — ko‘proq rasm yuboring' : 'Kadr rasmlari yaratilmadi — OpenAI kaliti va balansini tekshiring yoki rasm yuboring');
  const lines = (plan.lines || []).filter((l) => cleanSpeech(l.text)).slice(0, 14);
  if (lines.length < 2) throw new Error('Claude ssenariyni bermadi — ko‘rsatmani aniqroq yozib qayta urinib ko‘ring');
  await say(chatId, '🎙 Diktor ovozi yozilmoqda…');
  const vo = await buildVoice(lines.map((l) => l.text), dir, voice, COVER_SEC + 0.05);
  if (!vo) throw new Error('Diktor ovozi yaratilmadi (edge-tts o‘rnatilmagan va Gemini kaliti yo‘q)');
  // Ovozlangan gaplarni reja gaplariga bog'lash (biror gap ovozlanmagan bo'lsa ham tartib saqlanadi)
  const timed = [];
  let cursor = 0;
  for (const t of vo.lines) {
    const k = lines.findIndex((l, idx) => idx >= cursor && l.text === t.text);
    const idx = k >= 0 ? k : Math.min(cursor, lines.length - 1);
    timed.push({ ...t, shots: lines[idx].shots || [], idx });
    cursor = idx + 1;
  }
  const total = timed[timed.length - 1].end + STORY_TAIL;
  const pickMedia = (n, fallback) => media[Math.min(media.length, Math.max(1, Number(n) || fallback)) - 1] || okMedia[(Number(n) || fallback) % okMedia.length];

  await say(chatId, `🎞 Kadrlar tayyorlanmoqda (${timed.length} ta gap)…`);
  const parts = [];
  let used = 0;
  for (const [k, t] of timed.entries()) {
    const from = k === 0 ? 0 : Math.max(0, t.start - 0.12);
    const to = k === timed.length - 1 ? total : Math.max(from + 0.9, timed[k + 1].start - 0.12);
    const shots = (t.shots.length ? t.shots : [{ media: (k % okMedia.length) + 1, from: 0, move: MOVES[k % MOVES.length] }]).slice(0, 3);
    const n = Math.max(1, Math.min(shots.length, Math.floor((to - from) / 1.1)));
    const each = (to - from) / n;
    for (let j = 0; j < n; j++) {
      const s = shots[j];
      const m = pickMedia(s.media, (used % okMedia.length) + 1);
      const dur = Math.round(each * 1000) / 1000;
      const mv = MOVES.includes(s.move) ? s.move : 'zoom_in';
      parts.push(m.kind === 'video'
        ? (m.anim ? await renderStoryClip(m.clip, 0, m.clip.duration, dur, dir, used) : await renderStoryClip(m.clip, s.from, s.to, dur, dir, used, !!s.stabilize))
        : m.endFile ? await renderStoryMorph(m.file, m.endFile, dur, mv, dir, used)
          : await renderStoryStill(m.file, dur, mv, dir, used));
      used++;
    }
  }

  const words = timed.flatMap((l) => wordsFromLine(l.text, l.start, l.end));
  const ass = await writeStoryAss(words, plan.cover, join(dir, 'story.ass'));
  const logoLine = timed.find((t) => t.idx >= (Number(plan.logo_from_line) || lines.length) - 1) || timed[timed.length - 1];
  const logoFile = await prepLogo(dir);
  const notes = [];
  if (!SERIF || SERIF_NAME !== 'DM Serif Display') notes.push('ℹ️ Namunadagi serif shrift (DM Serif Display) serverda yo‘q — o‘xshash DejaVu Serif ishlatildi. To‘liq uslub uchun: sudo bash deploy/install-video-tools.sh');
  if (!(await toolsStatus()).libass) notes.push('ℹ️ Serverda libass yo‘q — subtitr qo‘yilmadi (sudo bash deploy/install-video-tools.sh).');
  return finish(chatId, dir, parts, { title: plan.title, post: plan.post, musicBrief: plan.music_brief, notes, coverAt: plan.cover?.top || plan.cover?.accent ? 0.2 : null }, userMusic, {
    mode: 'story', flex: parts.map(() => false), xfade: 0, voice: vo.file, ass,
    logo: logoFile ? { file: logoFile, revealAt: Math.max(1, logoLine.start - 0.1) } : null,
    fontsdir: SERIF ? dirname(SERIF) : FONT_DIR,
  });
}

/** Hikoya Reels: rasmlar va/yoki videolar + ko'rsatma → diktorli, subtitrli premium video */
export function enqueueStory({ chatId, clips = [], photos = [], topic, music = null, voice = null, animated = false }) {
  return enqueue(() => withJob(chatId, (dir) => storyJob({ chatId, clips, photos, topic, music, voice, dir, animated })));
}

// ---------------------------------------------------------------- Fon musiqasi: namunalar → tanlov → yakuniy video
// Video bo'laklari tayyor bo'lgach, bot mos musiqadan 3 ta namuna (30 s) yuboradi. Rahbar eshitib tanlaydi
// (yoki «Boshqa variantlar», «O‘zim yuboraman», «Musiqasiz») → video shu musiqa bilan yig'iladi
// (kesishlar tanlangan musiqaning zarbalariga moslashadi). «Musiqani almashtirish» — boshqa trek bilan qayta yig'ish.
const sessions = new Map(); // id → { chatId, dir, parts, plan, opts, candidates, page, chosen, busy, awaitOwn, timer }
const SESSION_TTL = 3 * 3600 * 1000;
const PAGE = 3;
const NUM = ['1️⃣', '2️⃣', '3️⃣'];
const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Bo'laklar tayyor: rahbar musiqa bergan bo'lsa — darhol yig'iladi, aks holda namunalar taklif qilinadi */
async function finish(chatId, dir, parts, plan, userMusic, opts = {}) {
  if (userMusic) {
    await say(chatId, '🎬 Yakuniy video yig‘ilmoqda…');
    const { out } = await assemble(parts, dir, { ...opts, music: { file: userMusic, start: 0 } });
    await sendResult(chatId, out, plan, { src: 'own' }, null, true);
    return;
  }
  await say(chatId, '🎧 Videoga mos fon musiqasi qidirilmoqda…');
  const candidates = await findCandidates(plan.musicBrief || {}).catch((e) => { console.error('[music]', e.message); return []; });
  const id = crypto.randomBytes(4).toString('hex');
  const s = { id, chatId, dir, parts, plan, opts, candidates, page: 0, chosen: undefined, busy: false, awaitOwn: false, postSent: false };
  sessions.set(id, s);
  s.timer = setTimeout(() => closeSession(id, true), SESSION_TTL);
  await offerPage(s);
  return 'keep'; // papka saqlanadi — tanlovdan keyin yig'iladi
}

async function offerPage(s) {
  const from = s.page * PAGE;
  const list = s.candidates.slice(from, from + PAGE);
  const mood = s.plan.musicBrief?.mood ? `\nKayfiyat: <i>${escHtml(s.plan.musicBrief.mood)}</i>` : '';
  if (!list.length) {
    const src = await musicSources();
    await say(s.chatId, `🎵 <b>Fon musiqasi</b>${mood}\n\nMos namuna topilmadi${!src.library && !src.jamendo && !src.openverse ? ' — musiqa manbasi ulanmagan (Adminka → Sozlamalar → AI ulanishlari → «Fon musiqasi»)' : ''}.\nO‘zingiz mp3 yuboring yoki musiqasiz davom eting.`);
  } else {
    await say(s.chatId, `🎵 <b>Fon musiqasini tanlang</b>${mood}\n\nQuyidagi ${list.length} ta namunani eshitib ko‘ring (har biri 30 soniya). Video kesishlari tanlangan musiqa ritmiga moslanadi:`);
    for (const [k, c] of list.entries()) {
      const n = from + k;
      try {
        const f = await previewFile(c, s.dir, n);
        const form = new FormData();
        form.append('chat_id', String(s.chatId));
        form.append('title', `${n + 1}. ${c.title}`.slice(0, 64));
        form.append('performer', String(c.artist || '').slice(0, 64));
        form.append('caption', `${NUM[k]} ${c.title}${c.artist ? ` — ${c.artist}` : ''}${c.duration ? ` · ${fmtDur(c.duration)}` : ''}${c.tags?.length ? `\n🏷 ${c.tags.join(', ')}` : ''}`.slice(0, 1000));
        form.append('reply_markup', JSON.stringify({ inline_keyboard: [[{ text: `✅ ${n + 1}-musiqani tanlash`, callback_data: `mus:${s.id}:pick:${n}` }]] }));
        form.append('audio', new Blob([await readFile(f)], { type: 'audio/mpeg' }), `namuna_${n + 1}.mp3`);
        await tg('sendAudio', form);
      } catch (e) { console.error('[music preview]', e.message); }
    }
  }
  const rows = [];
  if (list.length) rows.push(list.map((_, k) => ({ text: `${NUM[k]} tanlash`, callback_data: `mus:${s.id}:pick:${from + k}` })));
  if (s.candidates.length > PAGE) rows.push([{ text: '🔁 Boshqa variantlar', callback_data: `mus:${s.id}:more` }]);
  rows.push([{ text: '🎵 O‘zim yuboraman', callback_data: `mus:${s.id}:own` }, { text: '🔇 Musiqasiz', callback_data: `mus:${s.id}:none` }]);
  await tg('sendMessage', { chat_id: s.chatId, text: 'Qaysi musiqa videoga mos? Tanlang — video shu musiqa bilan yig‘iladi.', reply_markup: { inline_keyboard: rows } }).catch(() => {});
}

/** Tanlangan musiqa bilan yig'ish (navbat orqali) */
function renderWith(s, c) {
  s.busy = true;
  const { position } = enqueue(async () => {
    try {
      await say(s.chatId, c ? `🎬 Video «${escHtml(c.title)}» musiqasi bilan yig‘ilmoqda…` : '🎬 Video musiqasiz yig‘ilmoqda…');
      const file = c ? await trackFile(c, s.dir) : null;
      const { out } = await assemble(s.parts, s.dir, { ...s.opts, music: file ? { file, start: previewStart(c) } : null });
      await sendResult(s.chatId, out, s.plan, c, s.id, !s.postSent);
      await rm(out, { force: true }).catch(() => {});
      s.postSent = true;
      s.chosen = c;
    } catch (e) {
      console.error('[video]', e.message);
      await say(s.chatId, `❌ Video bo‘lmadi: ${escHtml(e.message)}`);
    } finally { s.busy = false; }
  });
  return position > 1 ? `Navbatda ${position}-o‘rin` : 'Qabul qilindi — video yig‘ilmoqda';
}

async function closeSession(id, expired = false) {
  const s = sessions.get(id);
  if (!s) return;
  clearTimeout(s.timer);
  sessions.delete(id);
  await rm(s.dir, { recursive: true, force: true }).catch(() => {});
  if (expired && s.chosen === undefined) await say(s.chatId, '⌛ Musiqa tanlanmadi — tayyorlangan fayllar o‘chirildi. Kerak bo‘lsa videoni qayta yasang.');
}

/**
 * Bot tugmalari: action — pick | more | own | none | change | done
 * @returns matn (callback javobi uchun)
 */
export async function musicAction(chatId, id, action, arg) {
  const s = sessions.get(id);
  if (!s || s.chatId !== chatId) return 'Bu tanlov muddati o‘tgan — videoni qayta yasang';
  if (s.busy && action !== 'done') return 'Video yig‘ilmoqda, biroz kuting…';
  switch (action) {
    case 'more':
      s.page = (s.page + 1) % Math.max(1, Math.ceil(s.candidates.length / PAGE));
      await offerPage(s);
      return 'Yangi variantlar';
    case 'change':
      await offerPage(s);
      return 'Musiqani tanlang';
    case 'own':
      for (const o of sessions.values()) if (o.chatId === chatId) o.awaitOwn = false;
      s.awaitOwn = true;
      await say(chatId, '🎵 Musiqa faylini (mp3) shu chatga yuboring — video o‘sha musiqa bilan yig‘iladi.');
      return 'Faylni yuboring';
    case 'none':
      return renderWith(s, null);
    case 'pick': {
      const c = s.candidates[Number(arg)];
      if (!c) return 'Trek topilmadi';
      return renderWith(s, c);
    }
    case 'done':
      await closeSession(id);
      return 'Tayyor ✅';
    default:
      return '';
  }
}

/** Rahbar «O‘zim yuboraman» dan keyin audio yubordimi */
export const awaitingOwnMusic = (chatId) => [...sessions.values()].some((s) => s.chatId === chatId && s.awaitOwn);
export async function musicOwnFile(chatId, fileId, title = '') {
  const s = [...sessions.values()].find((x) => x.chatId === chatId && x.awaitOwn);
  if (!s) return 'Musiqa kutilmayapti';
  s.awaitOwn = false;
  const file = join(s.dir, `own_${Date.now()}`);
  await download(fileId, file);
  if (!(await probe(file)).hasAudio) throw new Error('Bu faylda ovoz topilmadi — mp3 yuboring');
  return renderWith(s, { src: 'own', id: `own${Date.now()}`, title: title || 'Sizning musiqangiz', file });
}

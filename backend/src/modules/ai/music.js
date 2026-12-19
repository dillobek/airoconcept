// Fon musiqasi: video uchun mos treklarni topish va namunalar (preview) tayyorlash.
// Manbalar:
//  1) serverdagi kutubxona — VIDEO_MUSIC_DIR yoki /var/lib/airoconcept/music (o'zingiz qo'ygan litsenziyali treklar);
//  2) Jamendo — tijoratda ishlatish mumkin bo'lgan (CC BY / CC BY-SA) bepul musiqa katalogi.
//     Kalit (client_id): devportal.jamendo.com → adminka → Sozlamalar → AI ulanishlari → «Fon musiqasi».
//  3) Openverse — Creative Commons audio qidiruvi (Jamendo, Freesound, ccMixter…), kalitsiz ishlaydi.
// Mualliflik huquqi bilan himoyalangan «trend» qo'shiqlar avtomatik qo'yilmaydi — ularni Instagram/TikTok
// ilovasining o'zida qo'shish kerak (u yerda litsenziya platforma tomonidan berilgan).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSettingValue, setSettingValue } from './ai-config.js';

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

export const musicDir = () => process.env.VIDEO_MUSIC_DIR || (existsSync('/var/lib/airoconcept') ? '/var/lib/airoconcept/music' : join(tmpdir(), 'airo-music'));

export async function musicConfig() {
  return { jamendoId: (await getSettingValue('music_jamendo_id')) || process.env.JAMENDO_CLIENT_ID || '' };
}
export async function saveMusicConfig({ jamendoId, removeKey }) {
  if (removeKey) await setSettingValue('music_jamendo_id', null);
  else if (jamendoId) await setSettingValue('music_jamendo_id', String(jamendoId).trim());
}
export async function musicSources() {
  const lib = await libraryFiles();
  const { jamendoId } = await musicConfig();
  return { library: lib.length, jamendo: !!jamendoId, openverse: true };
}

/**
 * Openverse (WordPress jamg'armasi) — Creative Commons audio qidiruvi, KALITSIZ ishlaydi.
 * Jamendo, Freesound, ccMixter va boshqa katalogalarni qamrab oladi. Faqat tijoratda ishlatish va
 * o'zgartirish (montaj) mumkin bo'lgan litsenziyalar: CC0, CC BY, CC BY-SA, PDM.
 */
async function openverseSearch(tags, limit = 20) {
  const q = new URLSearchParams({
    q: tags.slice(0, 4).join(' '), category: 'music', license_type: 'commercial,modification',
    page_size: String(limit), mature: 'false',
  });
  const res = await fetch(`https://api.openverse.org/v1/audio/?${q}`, {
    headers: { 'User-Agent': 'AiroconceptVideoBot/1.0' }, signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Openverse: ${res.status}`);
  const data = await res.json().catch(() => ({}));
  return (data.results || [])
    .filter((t) => t.url && !/nc|nd/i.test(String(t.license || '')))
    .map((t) => ({ ...t, durSec: Number(t.duration) > 1000 ? Number(t.duration) / 1000 : Number(t.duration) || 0 }))
    .filter((t) => !t.durSec || (t.durSec >= 45 && t.durSec <= 480)) // to'liq trek (qisqa effekt emas)
    .map((t) => ({
      src: 'openverse', id: `o${String(t.id).replace(/\W/g, '').slice(0, 24)}`, title: t.title || 'Nomsiz', artist: t.creator || '',
      duration: t.durSec, url: t.url, link: t.foreign_landing_url || '', provider: t.source || t.provider || '',
      license: `${String(t.license || '').toUpperCase()}${t.license_version ? ` ${t.license_version}` : ''}`,
      credit: t.attribution || '', tags: (t.tags || []).map((x) => x.name).filter(Boolean).slice(0, 4),
    }));
}

async function libraryFiles() {
  try { return (await readdir(musicDir())).filter((f) => /\.(mp3|m4a|aac|wav|ogg|opus)$/i.test(f)); } catch { return []; }
}

async function duration(file) {
  try {
    const { stdout } = await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 20_000 });
    return Number(stdout.trim()) || 0;
  } catch { return 0; }
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9а-яёўқғҳ]+/i).filter((w) => w.length > 2);

/** Jamendo: litsenziyasi tijoratga ruxsat beradigan (NC va ND emas) instrumental treklar */
async function jamendoSearch(clientId, tags, limit = 12) {
  const q = new URLSearchParams({
    client_id: clientId, format: 'json', limit: String(limit), audioformat: 'mp32',
    fuzzytags: tags.slice(0, 5).join('+'), vocalinstrumental: 'instrumental', order: 'popularity_month',
    include: 'musicinfo licenses', durationbetween: '60_420',
  });
  const res = await fetch(`https://api.jamendo.com/v3.0/tracks/?${q.toString().replace(/%2B/g, '+')}`, { signal: AbortSignal.timeout(20_000) });
  const data = await res.json().catch(() => ({}));
  if (data?.headers?.status !== 'success') throw new Error(`Jamendo: ${data?.headers?.error_message || res.status}`);
  return (data.results || [])
    .filter((t) => t.audiodownload_allowed !== false && (t.audiodownload || t.audio))
    .filter((t) => !/-nc|-nd|\/nc|\/nd/i.test(String(t.license_ccurl || '')))
    .map((t) => ({
      src: 'jamendo', id: `j${t.id}`, title: t.name, artist: t.artist_name, duration: Number(t.duration) || 0,
      url: t.audiodownload || t.audio, license: t.license_ccurl || '', link: t.shareurl || '',
      tags: [...(t.musicinfo?.tags?.genres || []), ...(t.musicinfo?.tags?.vartags || [])].slice(0, 4),
    }));
}

/**
 * Mos treklar ro'yxati (eng moslari birinchi).
 * brief: { mood: 'o‘zbekcha tavsif', tags: ['corporate','upbeat',...] (inglizcha) }
 */
export async function findCandidates(brief = {}, max = 12) {
  const tags = (brief.tags || []).map((t) => String(t).toLowerCase().trim()).filter(Boolean);
  const out = [];
  // 1) kutubxona: fayl nomi teglar bilan qanchalik mos
  const files = await libraryFiles();
  const scored = files.map((f) => {
    const w = new Set(words(f));
    return { f, score: tags.reduce((a, t) => a + (words(t).some((x) => w.has(x)) ? 1 : 0), 0) + Math.random() * 0.3 };
  }).sort((a, b) => b.score - a.score).slice(0, 6);
  for (const { f } of scored) {
    const file = join(musicDir(), f);
    out.push({ src: 'library', id: `l${f}`, title: f.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), artist: 'Kutubxona', duration: await duration(file), file, license: '', tags: [] });
  }
  // 2) Jamendo
  const { jamendoId } = await musicConfig();
  if (jamendoId) {
    try {
      let found = await jamendoSearch(jamendoId, tags.length ? tags : ['corporate', 'upbeat', 'inspiring']);
      if (found.length < 3 && tags.length > 2) found = found.concat(await jamendoSearch(jamendoId, tags.slice(0, 2)));
      const seen = new Set();
      for (const t of found) if (!seen.has(t.id)) { seen.add(t.id); out.push(t); }
    } catch (e) { console.error('[music]', e.message); }
  }
  // 3) Openverse (kalitsiz)
  try {
    let found = await openverseSearch(tags.length ? tags : ['corporate', 'upbeat']);
    if (found.length < 4 && tags.length > 1) found = found.concat(await openverseSearch(tags.slice(0, 1)));
    const seen = new Set(out.map((x) => `${x.title}|${x.artist}`.toLowerCase()));
    for (const t of found) {
      const k = `${t.title}|${t.artist}`.toLowerCase();
      if (!seen.has(k)) { seen.add(k); out.push(t); }
    }
  } catch (e) { console.error('[music]', e.message); }
  // aralashtirib beramiz: Jamendo, Openverse va kutubxona navbatma-navbat
  const groups = ['jamendo', 'openverse', 'library'].map((src) => out.filter((x) => x.src === src));
  const mixed = [];
  while (groups.some((g) => g.length)) for (const g of groups) if (g.length) mixed.push(g.shift());
  return mixed.slice(0, max);
}

/** Trekni lokal faylga olish (Jamendo — yuklab olinadi) */
export async function trackFile(c, dir) {
  if (c.file) return c.file;
  const dest = join(dir, `track_${c.id.replace(/\W/g, '')}.mp3`);
  if (existsSync(dest)) return dest;
  const res = await fetch(c.url, { signal: AbortSignal.timeout(2 * 60_000) });
  if (!res.ok) throw new Error(`Musiqani yuklab bo‘lmadi (${res.status})`);
  await writeFile(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

/** Eshitib ko'rish uchun 30 soniyalik namuna (trekning «jonli» qismidan, yumshoq kirish/chiqish) */
export async function previewFile(c, dir, idx) {
  const src = await trackFile(c, dir);
  const dur = c.duration || (await duration(src));
  const start = dur > 70 ? Math.min(dur * 0.25, dur - 35) : 0;
  const out = join(dir, `preview_${idx}.mp3`);
  await run(FFMPEG, ['-y', '-v', 'error', '-ss', start.toFixed(1), '-t', '30', '-i', src,
    '-af', 'afade=t=in:d=0.6,afade=t=out:st=28:d=2,loudnorm=I=-16:TP=-1.5',
    '-ac', '2', '-ar', '44100', '-b:a', '128k', out], { timeout: 60_000 });
  return out;
}

/** Post uchun muallif ko'rsatmasi (CC BY talab qiladi) */
export const attribution = (c) => {
  if (c?.src === 'jamendo') return `🎵 Musiqa: «${c.title}» — ${c.artist} (Jamendo, ${/by-sa/i.test(c.license) ? 'CC BY-SA' : 'CC BY'})`;
  if (c?.src === 'openverse') {
    if (/CC0|PDM/i.test(c.license)) return '';
    return `🎵 Musiqa: «${c.title}»${c.artist ? ` — ${c.artist}` : ''} (${c.license}${c.provider ? `, ${c.provider}` : ''})`;
  }
  return '';
};

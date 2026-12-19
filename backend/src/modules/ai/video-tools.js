// Video montaj uchun tashqi bepul vositalar: Python yordamchisi (PySceneDetect, librosa, faster-whisper,
// DeepFilterNet, edge-tts), ffmpeg filtrlari (vidstab, libass) va HyperFrames (animatsiyali kartochkalar).
// O'rnatish: sudo bash deploy/install-video-tools.sh. Har bir vosita ixtiyoriy — yo'q bo'lsa, montaj
// o'sha qadamni oddiyroq usulda bajaradi (shuning uchun hamma funksiyalar xatoni yutib, null qaytaradi).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const BASE = existsSync('/var/lib/airoconcept') ? '/var/lib/airoconcept' : null;
const VENV = process.env.VIDEO_VENV || (BASE ? join(BASE, 'venv') : '');
const CACHE = process.env.VIDEO_CACHE_DIR || (BASE ? join(BASE, 'cache') : '');
const TOOLS = process.env.VIDEO_TOOLS_DIR || (BASE ? join(BASE, 'tools') : '');
const HELPER = join(dirname(fileURLToPath(import.meta.url)), '../../../tools/video/helper.py');
const PY = process.env.VIDEO_PYTHON || (VENV && existsSync(join(VENV, 'bin/python')) ? join(VENV, 'bin/python') : 'python3');
const HF_BIN = process.env.HYPERFRAMES_BIN || (TOOLS ? join(TOOLS, 'node_modules/.bin/hyperframes') : '');

/** Python va HyperFrames uchun yoziladigan kesh papkalari (xizmat faqat /var/lib/airoconcept ga yoza oladi) */
export function toolEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  if (CACHE) {
    Object.assign(env, {
      HOME: join(CACHE, 'home'), XDG_CACHE_HOME: CACHE, HF_HOME: join(CACHE, 'hf'),
      NUMBA_CACHE_DIR: join(CACHE, 'numba'), MPLCONFIGDIR: join(CACHE, 'mpl'),
    });
  }
  // venv (python) va joriy node (HyperFrames CLI «#!/usr/bin/env node» bilan ishga tushadi) PATH boshida bo'lsin
  env.PATH = [VENV && join(VENV, 'bin'), dirname(process.execPath), process.env.PATH || '/usr/bin:/bin'].filter(Boolean).join(':');
  return env;
}

async function helper(cmd, args, timeout) {
  const { stdout } = await run(PY, [HELPER, cmd, ...args.map(String)], { timeout, env: toolEnv(), maxBuffer: 64 * 1024 * 1024 });
  const line = stdout.trim().split('\n').pop() || '{}';
  const data = JSON.parse(line);
  if (data.error) throw new Error(data.error);
  return data;
}

// ---------------------------------------------------------------- Holat (1 soat keshlanadi)
let statusCache = null;
export async function toolsStatus(force = false) {
  if (!force && statusCache && Date.now() - statusCache.at < 3600_000) return statusCache.value;
  const value = { python: false, scenedetect: false, librosa: false, whisper: false, deepfilternet: false, edgeTts: false, vidstab: false, libass: false, hyperframes: false };
  try {
    const c = await helper('check', [], 60_000);
    Object.assign(value, { python: true, scenedetect: !!c.scenedetect, librosa: !!c.librosa, whisper: !!c.faster_whisper, deepfilternet: !!c.deepfilternet, edgeTts: !!c.edge_tts });
  } catch { /* python yoki venv yo'q */ }
  try {
    const { stdout } = await run(FFMPEG, ['-hide_banner', '-filters'], { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 });
    value.vidstab = /\svidstabdetect\s/.test(stdout);
    value.libass = /^\s\S{3}\sass\s/m.test(stdout);
  } catch { /* ffmpeg yo'q */ }
  value.hyperframes = !!(HF_BIN && existsSync(HF_BIN));
  statusCache = { at: Date.now(), value };
  return value;
}

const safe = async (label, fn) => {
  try { return await fn(); } catch (e) { console.error(`[video-tools:${label}]`, e.message); return null; }
};

/** Sahnalar: [[start, end], ...] soniyada yoki null */
export const detectScenes = (file) => safe('scenes', async () => {
  if (!(await toolsStatus()).scenedetect) return null;
  return (await helper('scenes', [file], 5 * 60_000)).scenes;
});

/** Musiqa zarbalari: { tempo, beats: [s], strength: [] } yoki null */
export const detectBeats = (file, maxSec = 240) => safe('beats', async () => {
  if (!(await toolsStatus()).librosa) return null;
  return helper('beats', [file, maxSec], 3 * 60_000);
});

/** Nutq: { words: [[start, end, word]] } yoki null. audio — 16 kHz mono wav */
export const transcribe = (file, lang = 'uz') => safe('whisper', async () => {
  if (!(await toolsStatus()).whisper) return null;
  return helper('transcribe', [file, lang], 20 * 60_000);
});

/** Shovqinni tozalash (DeepFilterNet). true — out yozildi */
export const denoise = (input, output) => safe('denoise', async () => {
  if (!(await toolsStatus()).deepfilternet) return null;
  await helper('denoise', [input, output], 15 * 60_000);
  return existsSync(output) ? true : null;
});

/** edge-tts: matn faylidan mp3. true — tayyor */
export const edgeTts = (textFile, out, voice, rate = '+0%') => safe('tts', async () => {
  if (!(await toolsStatus()).edgeTts) return null;
  await helper('tts', [textFile, out, voice, rate], 3 * 60_000);
  return existsSync(out) ? true : null;
});

/** HyperFrames: loyiha papkasidagi index.html → mp4 (ovozsiz). true — tayyor */
export const hyperframesRender = (projectDir, out) => safe('hyperframes', async () => {
  if (!(await toolsStatus()).hyperframes) return null;
  await run(HF_BIN, ['render', '-o', out, '-q', 'standard'], { cwd: projectDir, timeout: 6 * 60_000, env: toolEnv(), maxBuffer: 32 * 1024 * 1024 });
  return existsSync(out) ? true : null;
});

/** GSAP kutubxonasi fayli (HyperFrames kartochkalari uchun, internetsiz ishlashi uchun lokal nusxa) */
export const gsapFile = () => {
  const f = TOOLS ? join(TOOLS, 'node_modules/gsap/dist/gsap.min.js') : '';
  return f && existsSync(f) ? f : null;
};

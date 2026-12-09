// Claude obunasini (Pro/Max) "Ulash" tugmasi bilan ulash.
// OAuth'ni biz emas, Anthropic'ning rasmiy Claude Code dasturi (`claude setup-token`) bajaradi:
// u kirish havolasini beradi → foydalanuvchi claude.ai'da kiradi → chiqqan kodni adminkaga qo'yadi →
// dastur 1 yillik tokenni chiqaradi va biz uni faqat serverda saqlaymiz.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setSettingValue } from './ai-config.js';

/** Claude Code uchun yoziladigan papka (systemd ProtectSystem=strict: faqat /var/lib/airoconcept yoziladi) */
export function sdkDir() {
  const base = process.env.CLAUDE_SDK_DIR || (existsSync('/var/lib/airoconcept') ? '/var/lib/airoconcept/claude-sdk' : join(tmpdir(), 'airo-claude-sdk'));
  for (const d of ['config', 'tmp', 'login']) mkdirSync(join(base, d), { recursive: true, mode: 0o700 });
  return base;
}

/** SDK bilan birga keladigan rasmiy `claude` dasturi */
function claudeBin() {
  if (process.env.CLAUDE_BIN_PATH && existsSync(process.env.CLAUDE_BIN_PATH)) return process.env.CLAUDE_BIN_PATH;
  let root;
  try { root = dirname(dirname(fileURLToPath(import.meta.resolve('@anthropic-ai/claude-agent-sdk')))); } catch { return null; }
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const names = process.platform === 'win32' ? [`win32-${arch}/claude.exe`] : process.platform === 'darwin' ? [`darwin-${arch}/claude`] : [`linux-${arch}/claude`, `linux-${arch}-musl/claude`];
  for (const n of names) {
    const p = join(root, `claude-agent-sdk-${n}`);
    if (existsSync(p)) return p;
  }
  return null;
}

const clean = (s) => s
  .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, ' ')
  .replace(/\x1b\[[0-9;?>=]*[a-zA-Z]/g, ' ')
  .replace(/\x1b[()][A-Z0-9]/g, '')
  .replace(/[\x00-\x08\x0e-\x1f]/g, '');

let session = null; // bir vaqtda bitta ulash jarayoni

function stop() {
  if (!session) return;
  clearTimeout(session.timer);
  try { session.proc.kill('SIGKILL'); } catch { /* */ }
  session = null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 1-qadam: kirish havolasini olish */
export async function startLogin(userId) {
  stop();
  const bin = claudeBin();
  if (!bin) throw Object.assign(new Error('Claude dasturi topilmadi — serverda `npm ci` ishlatilganini tekshiring'), { status: 500 });
  if (process.platform === 'win32') throw Object.assign(new Error('Ulash faqat Linux serverda ishlaydi (lokalda token bilan ulang)'), { status: 400 });
  const dir = sdkDir();
  const home = join(dir, 'login');
  const env = {
    PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), TMPDIR: join(dir, 'tmp'),
    TERM: 'xterm-256color', COLUMNS: '300', LINES: '60', BROWSER: 'true',
    DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  };
  // `script` dasturga terminal (pty) beradi — Claude Code interaktiv rejimda ishlaydi
  // MUHIM: `script` yaratgan pty kengligi standart 80 ustun — ~108 belgilik token 2 qatorga bo'linib,
  // qirqilgan (yaroqsiz) token saqlanib qolardi → 401 "OAuth access token is invalid".
  // Shuning uchun pty kengligini aniq kattalashtiramiz.
  const proc = spawn('script', ['-qfec', `stty cols 1000 rows 60 2>/dev/null; exec "${bin}" setup-token`, '/dev/null'], { env, cwd: home, stdio: ['pipe', 'pipe', 'pipe'] });
  const s = { proc, raw: '', userId, startedAt: Date.now(), timer: setTimeout(stop, 10 * 60_000) };
  session = s;
  proc.stdout.on('data', (d) => { s.raw = (s.raw + d).slice(-200_000); });
  proc.stderr.on('data', (d) => { s.raw = (s.raw + d).slice(-200_000); });
  proc.on('error', () => {});
  proc.on('exit', () => { s.exited = true; });
  for (let i = 0; i < 60 && !s.exited; i++) {
    const m = s.raw.match(/\x1b\]8;[^;]*;(https:\/\/claude\.(?:ai|com)\/[^\x07\x1b\s]+)/) || clean(s.raw).match(/(https:\/\/claude\.(?:ai|com)\/oauth\/authorize\S+)/);
    if (m) { s.url = m[1]; return { url: s.url, expiresIn: 600 }; }
    await wait(250);
  }
  const tail = clean(s.raw).replace(/\s+/g, ' ').slice(-200);
  stop();
  throw Object.assign(new Error(`Kirish havolasini olib bo‘lmadi${tail ? `: ${tail}` : ''}`), { status: 502 });
}

/** 2-qadam: claude.ai bergan kodni yuborish → token */
export async function finishLogin(code, onToken) {
  const s = session;
  if (!s || s.exited) throw Object.assign(new Error('Ulash jarayoni topilmadi yoki vaqti o‘tdi — «Ulash» tugmasini qayta bosing'), { status: 400 });
  code = String(code || '').trim();
  if (!/^[\w\-#.~]{10,600}$/.test(code)) throw Object.assign(new Error('Kod noto‘g‘ri ko‘rinishda — claude.ai sahifasidagi kodni to‘liq nusxalang'), { status: 400 });
  const from = s.raw.length;
  s.proc.stdin.write(code);
  await wait(300);
  s.proc.stdin.write('\r');
  for (let i = 0; i < 120; i++) {
    await wait(250);
    const out = clean(s.raw.slice(from));
    const tok = out.match(/sk-ant-oat01-[A-Za-z0-9_\-]{20,}/);
    if (tok) {
      // token to'liq chiqib bo'lguncha biroz kutamiz va qayta o'qiymiz
      await wait(500);
      const full = clean(s.raw.slice(from)).match(/sk-ant-oat01-[A-Za-z0-9_\-]{20,}/)?.[0] || tok[0];
      stop();
      // to'liq OAuth token ~108 belgi; qisqasi — qirqilgan, uni saqlamaymiz
      if (full.length < 90) throw Object.assign(new Error('Token to‘liq o‘qilmadi (qirqilgan) — «Ulash»ni qayta bosing'), { status: 502 });
      await onToken(full);
      await setSettingValue('ai_claude_sub_since', new Date().toISOString());
      return { ok: true };
    }
    const err = out.match(/(OAuth error[^\n]*|Invalid[^\n]*|error[^\n]*)/i);
    if (err && /error|invalid/i.test(err[1])) {
      stop();
      throw Object.assign(new Error(`Claude kirishni rad etdi: ${err[1].replace(/Press Enter to retry/i, '').replace(/\s+/g, ' ').trim().slice(0, 200)} — «Ulash»ni qayta bosing`), { status: 400 });
    }
    if (s.exited) break;
  }
  stop();
  throw Object.assign(new Error('Token olinmadi (javob kelmadi) — «Ulash»ni qayta bosing'), { status: 502 });
}

export function cancelLogin() { stop(); }
export const loginPending = () => !!(session && !session.exited && session.url);

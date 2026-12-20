// Codex — sotib olingan ChatGPT obunasi (Plus/Pro/Business) orqali.
// Kirishni OpenAI'ning rasmiy Codex CLI'si bajaradi (`codex login --device-auth`):
// u havola va bir martalik kod beradi → foydalanuvchi auth.openai.com'da kiradi → CLI o'zi tokenni saqlaydi.
// So'rovlar `codex exec` orqali; Codex'ning o'z vositalari (shell, fayl, internet, rasm) O'CHIRILGAN,
// model faqat MCP ko'prik orqali tizimimizning o'qish/taklif vositalarini ko'radi.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { config } from '../../core/config.js';
import { sdkDir } from './claude-login.js';
import { setSettingValue } from './ai-config.js';

const BRIDGE = fileURLToPath(new URL('./mcp-bridge.mjs', import.meta.url));

function codexJs() {
  if (process.env.CODEX_BIN_PATH && existsSync(process.env.CODEX_BIN_PATH)) return process.env.CODEX_BIN_PATH;
  try { return fileURLToPath(import.meta.resolve('@openai/codex/bin/codex.js')); } catch { return null; }
}
function dirs() {
  const base = sdkDir();
  const home = join(base, 'codex');
  const work = join(base, 'codex-work');
  for (const d of [home, work]) mkdirSync(d, { recursive: true, mode: 0o700 });
  return { base, home, work };
}
function envFor(d) {
  return {
    PATH: process.env.PATH, HOME: d.base, CODEX_HOME: d.home, TMPDIR: join(d.base, 'tmp'),
    NO_COLOR: '1', RUST_LOG: 'error', CODEX_DISABLE_UPDATE_CHECK: '1',
  };
}
function run(args, { env, cwd, input = null, timeout = 150_000 } = {}) {
  const js = codexJs();
  if (!js) return Promise.reject(Object.assign(new Error('Codex dasturi topilmadi — serverda `npm ci` ishlatilganini tekshiring'), { status: 500 }));
  const cmd = js.endsWith('.js') ? process.execPath : js;
  const argv = js.endsWith('.js') ? [js, ...args] : args;
  return new Promise((resolve) => {
    const p = spawn(cmd, argv, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* */ } }, timeout);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: err + e.message }); });
    p.on('exit', (code) => { clearTimeout(t); resolve({ code, out, err }); });
    if (input !== null) p.stdin.end(input); else p.stdin.end();
  });
}

// ---------------------------------------------------------------- Kirish (device code)
let login = null;
const strip = (s) => s.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '');

export async function codexLoginStart() {
  codexLoginCancel();
  const js = codexJs();
  if (!js) throw Object.assign(new Error('Codex dasturi topilmadi — serverda `npm ci` ishlatilganini tekshiring'), { status: 500 });
  const d = dirs();
  const cmd = js.endsWith('.js') ? process.execPath : js;
  const argv = [...(js.endsWith('.js') ? [js] : []), 'login', '--device-auth'];
  const proc = spawn(cmd, argv, { env: envFor(d), cwd: d.work, stdio: ['ignore', 'pipe', 'pipe'] });
  const s = { proc, raw: '', state: 'pending', error: null, timer: setTimeout(codexLoginCancel, 16 * 60_000) };
  login = s;
  const onData = (x) => { s.raw = (s.raw + x).slice(-50_000); };
  proc.stdout.on('data', onData); proc.stderr.on('data', onData);
  proc.on('error', (e) => { s.state = 'error'; s.error = e.message; });
  proc.on('exit', async (code) => {
    clearTimeout(s.timer);
    if (s.state === 'cancelled') return;
    if (code === 0 && /Successfully logged in/i.test(s.raw)) {
      s.state = 'done';
      try { await onLoggedIn(); } catch (e) { s.state = 'error'; s.error = e.message; }
    } else if (s.state === 'pending') {
      s.state = 'error';
      s.error = strip(s.raw).split('\n').map((l) => l.trim()).filter((l) => l && !/^WARNING/.test(l)).slice(-2).join(' ').slice(0, 240) || 'Kirish yakunlanmadi';
    }
  });
  for (let i = 0; i < 80 && s.state === 'pending'; i++) {
    const t = strip(s.raw);
    const url = t.match(/https:\/\/[^\s]*\/codex\/device[^\s]*/)?.[0] || t.match(/https:\/\/auth\.openai\.com\/[^\s]+/)?.[0];
    const code = t.match(/\b[A-Z0-9]{4,5}-[A-Z0-9]{4,5}\b/)?.[0];
    if (url && code) { s.url = url; s.code = code; return { url, code, expiresIn: 900 }; }
    await new Promise((r) => setTimeout(r, 250));
  }
  const why = s.error || strip(s.raw).split('\n').filter((l) => l.trim() && !/^WARNING/.test(l)).slice(-1)[0] || '';
  codexLoginCancel();
  throw Object.assign(new Error(`Kirish kodini olib bo‘lmadi${why ? `: ${why.slice(0, 200)}` : ''}`), { status: 502 });
}

let onLoggedIn = async () => {};
export function onCodexLoggedIn(fn) { onLoggedIn = fn; }

export function codexLoginStatus() {
  if (!login) return { state: 'idle' };
  return { state: login.state, error: login.error, url: login.url, code: login.code };
}
export function codexLoginCancel() {
  if (!login) return;
  if (login.state === 'pending') login.state = 'cancelled';
  clearTimeout(login.timer);
  try { login.proc.kill('SIGKILL'); } catch { /* */ }
  login = null;
}
export async function codexLogout() {
  codexLoginCancel();
  const d = dirs();
  await run(['logout'], { env: envFor(d), cwd: d.work, timeout: 20_000 }).catch(() => {});
  rmSync(join(d.home, 'auth.json'), { force: true });
  await setSettingValue('ai_codex_sub_since', '');
}
export const codexLoggedIn = () => { try { return existsSync(join(dirs().home, 'auth.json')); } catch { return false; } };

// ---------------------------------------------------------------- MCP ko'prik (faqat localhost)
const bridges = new Map(); // token -> { tools, exec, until }
export const mcpRouter = Router();
mcpRouter.use((req, res, next) => {
  const ip = req.socket.remoteAddress || '';
  if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) return res.status(403).json({ error: 'forbidden' });
  const b = bridges.get(String(req.get('x-mcp-token') || ''));
  if (!b || b.until < Date.now()) return res.status(403).json({ error: 'token' });
  req.bridge = b;
  next();
});
mcpRouter.post('/list', (req, res) => res.json({ tools: req.bridge.tools.map((t) => ({ name: t.name, description: t.description, schema: t.schema })) }));
mcpRouter.post('/call', async (req, res) => {
  const { name, input } = req.body || {};
  if (!req.bridge.tools.some((t) => t.name === name)) return res.status(400).json({ error: 'Bunday vosita yo‘q' });
  try { res.json({ result: await req.bridge.exec(name, input || {}) }); } catch (e) { res.json({ result: { xato: e.message } }); }
});

const DISABLE = ['shell_tool', 'unified_exec', 'browser_use', 'browser_use_external', 'computer_use', 'apps', 'tool_suggest',
  'sleep_tool', 'code_mode_host', 'view_image', 'multi_agent', 'goals', 'image_generation'];
const tomlStr = (s) => JSON.stringify(String(s));

/** Bitta so'rov: { system, messages, tools, exec } → { text, usage } */
export async function codexSubCall(p, { system, messages, tools = [], exec = null }) {
  const d = dirs();
  if (!codexLoggedIn()) throw Object.assign(new Error('Codex: ChatGPT akkaunti ulanmagan'), { status: 400, retriable: true });
  const last = messages[messages.length - 1];
  const prior = messages.slice(0, -1).filter((m) => typeof m.content === 'string' && m.content);
  const prompt = [
    '<tizim_korsatmasi>', system, '</tizim_korsatmasi>',
    'Sen dasturchi emas, biznes yordamchisisan: kod yozma, fayllar bilan ishlama. Faqat berilgan airo vositalaridan foydalan va oddiy matnda javob ber.',
    prior.length ? `\nOldingi suhbat:\n${prior.map((m) => `${m.role === 'user' ? 'Foydalanuvchi' : 'Sen'}: ${m.content}`).join('\n')}` : '',
    `\nYangi xabar:\n${typeof last?.content === 'string' ? last.content : ''}`,
  ].filter(Boolean).join('\n');

  const args = ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only',
    '-m', p.model, '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="low"',
    ...DISABLE.flatMap((f) => ['--disable', f])];
  if (p.baseUrl) { // faqat sinov uchun (soxta server)
    args.push('-c', 'model_provider="airo_test"', '-c', `model_providers.airo_test={name="test",base_url=${tomlStr(p.baseUrl)},env_key="AIRO_TEST_KEY",wire_api="responses"}`);
  }
  let token = null;
  if (exec && tools.length) {
    token = randomBytes(24).toString('hex');
    bridges.set(token, { tools, exec, until: Date.now() + 5 * 60_000 });
    const url = `http://127.0.0.1:${config.port}/api/internal/mcp`;
    args.push('-c', 'mcp_servers.airo.command=' + tomlStr(process.execPath),
      '-c', `mcp_servers.airo.args=[${tomlStr(BRIDGE)}]`,
      '-c', `mcp_servers.airo.env={AIRO_MCP_URL=${tomlStr(url)},AIRO_MCP_TOKEN=${tomlStr(token)}}`,
      '-c', 'mcp_servers.airo.default_tools_approval_mode="approve"',
      '-c', 'mcp_servers.airo.startup_timeout_sec=20');
  }
  args.push('-'); // so'rov stdin orqali (buyruq qatorida ko'rinmasin)
  const env = { ...envFor(d), ...(p.baseUrl ? { AIRO_TEST_KEY: 'test' } : {}) };
  const r = await run(args, { env, cwd: d.work, input: prompt }).finally(() => { if (token) bridges.delete(token); });
  let text = ''; let usage = {}; let err = null;
  for (const line of r.out.split('\n')) {
    let ev; try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') text = ev.item.text || text;
    else if (ev.type === 'turn.completed') usage = { input: ev.usage?.input_tokens, output: ev.usage?.output_tokens };
    else if (ev.type === 'turn.failed') err = ev.error?.message || 'xato';
    else if (ev.type === 'error') err = ev.message || err;
  }
  if (!text) {
    const why = err || strip(r.err).split('\n').filter((l) => l.trim() && !/^WARNING/.test(l)).slice(-1)[0] || `kod ${r.code}`;
    const auth = /401|unauthor|login|sign in|expired|token/i.test(why);
    throw Object.assign(new Error(auth ? `Codex: ChatGPT akkaunti qayta ulanishi kerak (${why.slice(0, 160)})` : `Codex: ${why.slice(0, 240)}`), { status: 502, retriable: true });
  }
  return { text: text.trim(), usage };
}

// ---------------------------------------------------------------- Video montaj rejasi: kadrlar (rasmlar) + JSON javob
// Claude content bloklari ([{type:'text'}, {type:'image', source:{base64}}]) → matn + `--image` fayllar.
// JSON Schema berilsa — `--output-schema` (OpenAI strict talablariga mos bo'lsa), aks holda sxema matnda beriladi.
function strictOk(s) {
  if (!s || typeof s !== 'object') return true;
  if (s.type === 'object') {
    const keys = Object.keys(s.properties || {});
    if (s.additionalProperties !== false) return false;
    if (keys.some((k) => !(s.required || []).includes(k))) return false;
    return keys.every((k) => strictOk(s.properties[k]));
  }
  if (s.type === 'array') return strictOk(s.items);
  return true;
}
const STRIP_KEYS = new Set(['minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'format']);
function cleanSchema(s) {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (!s || typeof s !== 'object') return s;
  return Object.fromEntries(Object.entries(s).filter(([k]) => !STRIP_KEYS.has(k)).map(([k, v]) => [k, cleanSchema(v)]));
}

export async function codexVisionCall({ model, system, content, schema = null, effort = 'high', timeoutMs = 20 * 60_000 }) {
  const d = dirs();
  if (!codexLoggedIn()) throw Object.assign(new Error('Codex: ChatGPT akkaunti ulanmagan (Adminka → Sozlamalar → AI ulanishlari → Codex obuna)'), { status: 400, retriable: false });
  const job = join(d.work, `v-${randomBytes(6).toString('hex')}`);
  mkdirSync(job, { recursive: true, mode: 0o700 });
  try {
    const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
    const images = []; const parts = [];
    for (const b of blocks) {
      if (b.type === 'text') parts.push(b.text);
      else if (b.type === 'image' && b.source?.data) {
        const ext = /png/.test(b.source.media_type || '') ? 'png' : 'jpg';
        const f = join(job, `k${String(images.length + 1).padStart(3, '0')}.${ext}`);
        writeFileSync(f, Buffer.from(b.source.data, 'base64'));
        images.push(f);
        parts.push(`[biriktirilgan rasm №${images.length}]`);
      }
    }
    const useSchema = schema && strictOk(schema) ? cleanSchema(schema) : null;
    if (useSchema) writeFileSync(join(job, 'schema.json'), JSON.stringify(useSchema));
    const prompt = [
      '<tizim_korsatmasi>', system, '</tizim_korsatmasi>',
      'Sen video rejissyor-montajchisan: kod yozma, fayl yaratma, buyruq ishlatma. Biriktirilgan rasmlar matndagi «[biriktirilgan rasm №N]» belgilari tartibida keladi.',
      schema ? `Javobni FAQAT shu JSON Schema'ga mos bitta JSON obyekt qilib qaytar, boshqa matnsiz:\n${JSON.stringify(schema)}` : '',
      '', parts.join('\n\n'),
    ].filter((x) => x !== '').join('\n');
    const args = ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only',
      '-m', model, '-c', 'approval_policy="never"', '-c', 'web_search="disabled"', '-c', `model_reasoning_effort=${tomlStr(effort)}`,
      ...DISABLE.flatMap((f) => ['--disable', f])];
    if (useSchema) args.push('--output-schema', join(job, 'schema.json'));
    if (images.length) args.push(`--image=${images.join(',')}`);
    args.push('-');
    const r = await run(args, { env: envFor(d), cwd: job, input: prompt, timeout: timeoutMs });
    let text = ''; let usage = {}; let err = null;
    for (const line of r.out.split('\n')) {
      let ev; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'item.completed' && ev.item?.type === 'agent_message') text = ev.item.text || text;
      else if (ev.type === 'turn.completed') usage = { input: ev.usage?.input_tokens, output: ev.usage?.output_tokens };
      else if (ev.type === 'turn.failed') err = ev.error?.message || 'xato';
      else if (ev.type === 'error') err = ev.message || err;
    }
    if (!text) {
      const why = err || strip(r.err).split('\n').filter((l) => l.trim() && !/^WARNING/.test(l)).slice(-1)[0] || `kod ${r.code}`;
      const auth = /401|unauthor|login|sign in|expired/i.test(why);
      const noModel = /model.*(not (found|supported|available)|does not exist)|unknown model|invalid model/i.test(why);
      throw Object.assign(new Error(auth ? `Codex: ChatGPT akkaunti qayta ulanishi kerak (${why.slice(0, 160)})`
        : `Codex (${model}): ${why.slice(0, 240)}`), { status: 502, retriable: !auth, noModel });
    }
    return { text: text.trim(), usage };
  } finally {
    rmSync(job, { recursive: true, force: true });
  }
}

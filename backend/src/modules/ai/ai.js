// AI agentning "miyasi": LLM (Claude yoki OpenAI-mos API) + tizim ma'lumotlarini o'qiydigan vositalar.
// Qoida: AI faqat o'qiydi va TAKLIF qiladi. Har bir harakat suggestions jadvaliga tushadi va
// mustaqillik darajasiga qarab foydalanuvchi tasdiqlaydi (yoki xavfsiz harakatlarni agent o'zi bajaradi).
import { all, get, run, nowIso } from '../../db/index.js';
import { hasPerm, isBoss } from '../../core/auth.js';
import { getAiConfig, getSettingValue, setSettingValue } from './ai-config.js';
import { suggest, summary } from './brain.js';
import { LEAD_STAGES, ORDER_STAGES, waitingDays, orderView, taskView, cashBalances, monthStats, mln, startOfToday } from '../../rules/domain.js';
import { sendMessage, webAppKeyboard, escHtml, bossState, sendBossMessage } from '../../core/telegram.js';
import { join } from 'node:path';
import { sdkDir } from './claude-login.js';
import { codexSubCall, codexVisionCall, codexLoggedIn } from './codex-sub.js';
import { attributionSql } from '../../rules/metrics.js';

// ---------------------------------------------------------------- LLM chaqiruvi
// ---------------------------------------------------------------- LLM chaqiruvi (Claude / Codex / OpenAI-mos)
const httpErr = (msg, status = 502, retriable = true) => Object.assign(new Error(msg), { status, retriable });

async function logUsage(row) {
  try {
    await run(`INSERT INTO ai_usage (provider, model, ok, input_tokens, output_tokens, ms, purpose, error) VALUES (?,?,?,?,?,?,?,?)`,
      row.provider, row.model, row.ok ? 1 : 0, row.input || 0, row.output || 0, row.ms || null, row.purpose || null, row.error ? String(row.error).slice(0, 300) : null);
  } catch { /* statistika — muhim emas */ }
}

async function postJson(url, headers, body) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(90_000), headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch (e) {
    throw httpErr(`AI bilan aloqa yo‘q: ${e.name === 'TimeoutError' ? 'javob kutish vaqti tugadi' : e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || data.message || `HTTP ${res.status}`;
    // 401/403/400 — kalit yoki so'rov xatosi; 429/5xx — vaqtinchalik
    throw httpErr(`AI xatosi (${res.status}): ${msg}`, 502, res.status === 429 || res.status >= 500 || res.status === 401 || res.status === 403);
  }
  return data;
}

/** Claude — Anthropic Messages API */
async function callClaude(p, { system, messages, tools, maxTokens }) {
  const data = await postJson(`${p.baseUrl}/v1/messages`, { 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01' }, {
    model: p.model, max_tokens: maxTokens, system, messages,
    ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })) } : {}),
  });
  return {
    text: (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(),
    toolCalls: (data.content || []).filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input || {} })),
    assistantMessage: { role: 'assistant', content: data.content || [] },
    toolResultsMessage: (results) => ({ role: 'user', content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content })) }),
    usage: { input: data.usage?.input_tokens, output: data.usage?.output_tokens },
  };
}

/** Codex — OpenAI Responses API (gpt-5.x / *-codex modellari faqat shu API'da ishlaydi) */
async function callCodex(p, { system, messages, tools, maxTokens }) {
  const last = messages[messages.length - 1];
  const body = {
    model: p.model,
    instructions: system,
    max_output_tokens: maxTokens + 3000, // fikrlash (reasoning) tokenlari uchun zaxira
    reasoning: { effort: 'low' },
    ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.schema })) } : {}),
  };
  if (last?._codexOutputs) {
    // vosita natijalari: avvalgi javobga zanjir bilan ulanamiz
    body.previous_response_id = last._prevId;
    body.input = last._codexOutputs.map((o) => ({ type: 'function_call_output', call_id: o.id, output: o.content }));
  } else {
    body.input = messages.filter((m) => typeof m.content === 'string').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  }
  const data = await postJson(`${p.baseUrl}/responses`, { authorization: `Bearer ${p.apiKey}` }, body);
  const out = data.output || [];
  const text = out.filter((o) => o.type === 'message').flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n').trim();
  const calls = out.filter((o) => o.type === 'function_call').map((o) => {
    let input = {}; try { input = JSON.parse(o.arguments || '{}'); } catch { /* */ }
    return { id: o.call_id, name: o.name, input };
  });
  return {
    text, toolCalls: calls,
    assistantMessage: { role: 'assistant', content: text, _responseId: data.id },
    toolResultsMessage: (results) => ({ role: 'tool', _prevId: data.id, _codexOutputs: results }),
    usage: { input: data.usage?.input_tokens, output: data.usage?.output_tokens },
  };
}

/** Boshqa OpenAI-mos API (Chat Completions) */
async function callChat(p, { system, messages, tools, maxTokens }) {
  const data = await postJson(`${p.baseUrl}/chat/completions`, { authorization: `Bearer ${p.apiKey}` }, {
    model: p.model, max_tokens: maxTokens,
    messages: [{ role: 'system', content: system }, ...messages],
    ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.schema } })) } : {}),
  });
  const msg = data.choices?.[0]?.message || {};
  return {
    text: (msg.content || '').trim(),
    toolCalls: (msg.tool_calls || []).map((c) => { let input = {}; try { input = JSON.parse(c.function.arguments || '{}'); } catch { /* */ } return { id: c.id, name: c.function.name, input }; }),
    assistantMessage: { role: 'assistant', content: msg.content || '', ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}) },
    toolResultsMessage: (results) => results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content })),
    usage: { input: data.usage?.prompt_tokens, output: data.usage?.completion_tokens },
  };
}

/* Claude obuna (Pro/Max) — rasmiy Claude Agent SDK orqali.
   Token `claude setup-token` buyrug'i bilan olinadi (brauzerda Claude akkauntiga kirib tasdiqlanadi).
   Xavfsizlik: Claude Code'ning o'z vositalari (Bash, fayllar, internet) TO'LIQ o'chirilgan —
   model faqat tizimimizning o'qish/taklif vositalaridan foydalana oladi. */
let sdkMod = null;
async function loadSdk() {
  if (!sdkMod) {
    try {
      const [sdk, zod] = await Promise.all([import('@anthropic-ai/claude-agent-sdk'), import('zod')]);
      sdkMod = { ...sdk, z: zod.z };
    } catch (e) {
      throw httpErr(`Claude Agent SDK o‘rnatilmagan (serverda npm ci kerak): ${e.message}`, 500, true);
    }
  }
  return sdkMod;
}
function zodShape(z, schema = {}) {
  const req = new Set(schema.required || []);
  const shape = {};
  for (const [k, s] of Object.entries(schema.properties || {})) {
    let t = s.enum ? z.enum(s.enum) : s.type === 'integer' ? z.number().int() : s.type === 'number' ? z.number() : s.type === 'boolean' ? z.boolean() : z.string();
    if (s.description) t = t.describe(s.description);
    shape[k] = req.has(k) ? t : t.optional();
  }
  return shape;
}
async function callAgentSdk(p, { system, messages, tools, exec, timeoutMs }) {
  const { query, createSdkMcpServer, tool, z } = await loadSdk();
  const dir = sdkDir();
  const last = messages[messages.length - 1];
  const prior = messages.slice(0, -1).filter((m) => typeof m.content === 'string' && m.content);
  const head = prior.length
    ? `Oldingi suhbat:\n${prior.map((m) => `${m.role === 'user' ? 'Foydalanuvchi' : 'Sen'}: ${m.content}`).join('\n')}\n\nYangi xabar:\n`
    : '';
  // Kontent bloklari (matn + rasm) bo'lsa — SDK'ning "streaming input" rejimi orqali rasmlar ham yuboriladi
  const withImages = Array.isArray(last?.content) && last.content.some((b) => b?.type === 'image');
  const prompt = withImages
    ? (async function* userMessage() {
      const content = last.content.filter((b) => b && (b.type === 'text' ? b.text : b.type === 'image'));
      yield { type: 'user', message: { role: 'user', content: head ? [{ type: 'text', text: head }, ...content] : content }, parent_tool_use_id: null, session_id: '' };
    })()
    : head + (typeof last?.content === 'string' ? last.content
      : Array.isArray(last?.content) ? last.content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n\n') : '');
  const runnable = exec && tools.length ? tools : [];
  const server = runnable.length ? createSdkMcpServer({
    name: 'airo', version: '1.0.0',
    tools: runnable.map((t) => tool(t.name, t.description, zodShape(z, t.schema), async (args) => {
      let out;
      try { out = await exec(t.name, args || {}); } catch (e) { out = { xato: e.message }; }
      return { content: [{ type: 'text', text: JSON.stringify(out).slice(0, 12000) }] };
    })),
  }) : null;
  const ac = new AbortController();
  const waitMs = timeoutMs ?? (withImages ? 360_000 : 150_000);
  const startedAt = Date.now();
  const timer = setTimeout(() => ac.abort(), waitMs);
  let text = ''; let usage = {}; let err = null;
  try {
    for await (const m of query({
      prompt,
      options: {
        systemPrompt: system,
        model: p.model,
        tools: [], // Claude Code'ning o'z vositalari o'chiq
        allowedTools: runnable.map((t) => `mcp__airo__${t.name}`),
        mcpServers: server ? { airo: server } : {},
        strictMcpConfig: true,
        settingSources: [],
        permissionMode: 'dontAsk',
        maxTurns: runnable.length ? 8 : 1,
        cwd: dir,
        abortController: ac,
        env: {
          PATH: process.env.PATH, HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'config'), TMPDIR: join(dir, 'tmp'),
          CLAUDE_CODE_OAUTH_TOKEN: p.apiKey,
          DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
          CLAUDE_AGENT_SDK_CLIENT_APP: 'airoconcept/1.0',
          ...(p.baseUrl ? { ANTHROPIC_BASE_URL: p.baseUrl } : {}),
        },
      },
    })) {
      if (m.type === 'result') {
        usage = { input: m.usage?.input_tokens, output: m.usage?.output_tokens };
        if (m.subtype === 'success' && !m.is_error) text = m.result || '';
        else err = (m.errors || []).join('; ') || m.result || m.subtype;
      }
    }
  } catch (e) {
    err = ac.signal.aborted ? 'javob kutish vaqti tugadi' : e.message;
  } finally { clearTimeout(timer); }
  if (ac.signal.aborted && !text) {
    const seconds = Math.round((Date.now() - startedAt) / 1000);
    throw httpErr(`Claude obuna: javob kutish vaqti tugadi (${Math.floor(seconds / 60)} daqiqa ${seconds % 60} soniya)`, 504, true);
  }
  if (err && !text) {
    const msg = String(err).replace(/sk-ant-[\w-]+/g, 'sk-ant-•••');
    const authError = /401|auth|oauth|token|login|expired|invalid api key/i.test(msg);
    throw httpErr(authError
      ? `Claude obuna: token yaroqsiz yoki muddati tugagan — «Uzish» bosib, qayta «Ulash» orqali yangi token oling (${msg.slice(0, 160)})`
      : `Claude obuna: ${msg.slice(0, 240)}`, authError ? 401 : 502, !authError);
  }
  return {
    text: text.trim(), toolCalls: [], // vositalar SDK ichida bajarildi
    assistantMessage: { role: 'assistant', content: text }, toolResultsMessage: () => [],
    usage,
  };
}

async function callCodexSub(p, args) {
  try {
    const r = await codexSubCall(p, args);
    return { text: r.text, toolCalls: [], assistantMessage: { role: 'assistant', content: r.text }, toolResultsMessage: () => [], usage: r.usage };
  } catch (e) { throw httpErr(e.message, 502, e.retriable !== false); }
}

const CALLERS = { anthropic: callClaude, responses: callCodex, chat: callChat, agentsdk: callAgentSdk, codexsub: callCodexSub };

/** Bitta provayderga so'rov (statistika bilan) */
export async function callProvider(p, args, purpose = null) {
  if (!p?.apiKey) throw httpErr(`${p?.label || 'AI'}: kalit kiritilmagan`, 400, false);
  const t0 = Date.now();
  try {
    const r = await CALLERS[p.api](p, { tools: [], maxTokens: 1200, ...args });
    void logUsage({ provider: p.id, model: p.model, ok: true, input: r.usage?.input, output: r.usage?.output, ms: Date.now() - t0, purpose });
    return { ...r, provider: p.id, model: p.model };
  } catch (e) {
    void logUsage({ provider: p.id, model: p.model, ok: false, ms: Date.now() - t0, purpose, error: e.message });
    throw e;
  }
}

/**
 * Asosiy provayder bilan so'rov; u ishlamasa — zaxira provayderga o'tiladi.
 * session: bir suhbat (vositalar zanjiri) davomida bitta provayderda qolish uchun.
 */
async function llm({ system, messages, tools = [], maxTokens = 1200, session = null, purpose = null, exec = null }) {
  const cfg = await getAiConfig();
  const order = session?.provider ? [session.provider] : [cfg.provider, cfg.fallback].filter(Boolean);
  if (!cfg.providers[order[0]]?.apiKey) {
    if (!cfg.fallback) throw httpErr('AI kaliti kiritilmagan (AI agent → Sozlamalar → Ulanishlar)', 400, false);
    order.shift();
  }
  let lastErr;
  for (const id of order) {
    const p = cfg.providers[id];
    if (!p?.apiKey) continue;
    try {
      const r = await callProvider(p, { system, messages, tools, maxTokens, exec }, purpose);
      if (session) session.provider = id;
      return r;
    } catch (e) {
      lastErr = e;
      if (!e.retriable || session?.provider) break;
      console.warn(`[ai] ${p.label} ishlamadi, zaxiraga o‘tilmoqda: ${e.message}`);
    }
  }
  throw lastErr || httpErr('AI ishlamadi');
}

// ---------------------------------------------------------------- Vositalar (tools)
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null);
const anyOf = (u, ...perms) => perms.some((p) => hasPerm(u, p));

async function overview() {
  const m = await monthStats();
  const cash = await cashBalances();
  const orders = (await all('SELECT * FROM orders')).map(orderView);
  const open = orders.filter((o) => o.rest > 0);
  const tasks = (await all('SELECT * FROM tasks WHERE done = 0')).map(taskView);
  const leads = await all(`SELECT * FROM leads WHERE stage != 'lost'`);
  const day = startOfToday().toISOString();
  return {
    bugun: new Date().toLocaleDateString('ru-RU'),
    oy: { kirim: m.income, chiqim: m.expense, natija: m.profit, reja: m.plan, rejaFoizi: m.plan ? Math.round((m.income / m.plan) * 100) : null },
    kassa: { naqd: cash.naqd, karta: cash.karta, jami: cash.naqd + cash.karta },
    qarzdorlik: { jami: open.reduce((a, o) => a + o.rest, 0), muddatiOtgan: open.filter((o) => o.overdue).length },
    lidlar: { voronkada: leads.length, bugunYangi: leads.filter((l) => l.created_at >= day).length, javobKutayotgan: leads.filter((l) => waitingDays(l) > 0).length },
    buyurtmalar: { faol: orders.filter((o) => o.stage !== 'closed').length },
    vazifalar: { ochiq: tasks.length, kechikkan: tasks.filter((t) => t.status === 'late').length },
    agent: (await summary()).text,
  };
}

const TOOLS = [
  {
    name: 'get_business_overview',
    description: 'Biznesning umumiy holati: oy kirim/chiqimi, kassa, qarzdorlik, lidlar, buyurtmalar, kechikkan vazifalar.',
    schema: { type: 'object', properties: {} },
    allowed: (u) => anyOf(u, 'dashboard', 'crm', 'erp', 'coord'),
    run: overview,
  },
  {
    name: 'search_leads',
    description: 'CRM lidlarini qidirish. stage: new|contacted|measure|measured|design|offer|negotiation|contract|won|lost. waiting_only: faqat javob kutayotganlar.',
    schema: { type: 'object', properties: { stage: { type: 'string' }, waiting_only: { type: 'boolean' }, query: { type: 'string' }, limit: { type: 'integer' } } },
    allowed: (u) => hasPerm(u, 'crm'),
    run: async (a) => {
      let rows = await all(`SELECT l.*, u.name AS manager FROM leads l LEFT JOIN users u ON u.id = l.manager_id ORDER BY l.id DESC LIMIT 300`);
      if (a.stage) rows = rows.filter((l) => l.stage === a.stage);
      if (a.waiting_only) rows = rows.filter((l) => waitingDays(l) > 0);
      if (a.query) { const q = String(a.query).toLowerCase(); rows = rows.filter((l) => `${l.name} ${l.item} ${l.phone} ${l.source}`.toLowerCase().includes(q)); }
      return rows.slice(0, Math.min(a.limit || 15, 30)).map((l) => ({ id: l.id, ism: l.name, mahsulot: l.item, manba: l.source, holat: l.temp, bosqich: l.stage, summa: l.sum, menejer: l.manager, javobsizKun: waitingDays(l), yaratilgan: fmtDate(l.created_at) }));
    },
  },
  {
    name: 'list_orders',
    description: 'Buyurtmalar: bosqich, to‘lov, qoldiq, muddat. overdue_only: faqat to‘lov muddati o‘tganlar.',
    schema: { type: 'object', properties: { overdue_only: { type: 'boolean' }, stage: { type: 'string' }, query: { type: 'string' } } },
    allowed: (u) => anyOf(u, 'erp', 'coord'),
    run: async (a) => {
      let rows = (await all('SELECT * FROM orders ORDER BY id DESC LIMIT 200')).map(orderView);
      if (a.overdue_only) rows = rows.filter((o) => o.overdue);
      if (a.stage) rows = rows.filter((o) => o.stage === a.stage);
      if (a.query) { const q = String(a.query).toLowerCase(); rows = rows.filter((o) => `${o.number} ${o.client_name} ${o.item}`.toLowerCase().includes(q)); }
      return rows.slice(0, 25).map((o) => ({ raqam: o.number, mijoz: o.client_name, mahsulot: o.item, bosqich: o.stageName, jami: o.total, tolangan: o.paid, qoldiq: o.rest, muddatiOtgan: o.overdue, muddat: o.due_date?.slice(0, 10) }));
    },
  },
  {
    name: 'list_tasks',
    description: 'Ochiq vazifalar. late_only: faqat kechikkanlar. assignee: xodim ismi bo‘yicha.',
    schema: { type: 'object', properties: { late_only: { type: 'boolean' }, assignee: { type: 'string' } } },
    allowed: (u) => anyOf(u, 'coord', 'tasks'),
    run: async (a, u) => {
      let rows = (await all(`SELECT t.*, u.name AS assignee_name, o.number AS order_number FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id LEFT JOIN orders o ON o.id = t.order_id WHERE t.done = 0 ORDER BY t.due_at`)).map(taskView);
      if (!hasPerm(u, 'coord')) rows = rows.filter((t) => t.assignee_id === u.id);
      if (a.late_only) rows = rows.filter((t) => t.status === 'late');
      if (a.assignee) rows = rows.filter((t) => (t.assignee_name || '').toLowerCase().includes(String(a.assignee).toLowerCase()));
      return rows.slice(0, 30).map((t) => ({ vazifa: t.title, masul: t.assignee_name, buyurtma: t.order_number, muddat: t.dueText, holat: t.status }));
    },
  },
  {
    name: 'list_stock',
    description: 'Ombordagi materiallar qoldig‘i. low_only: faqat minimaldan kam qolganlar.',
    schema: { type: 'object', properties: { low_only: { type: 'boolean' } } },
    allowed: (u) => hasPerm(u, 'erp'),
    run: async (a) => {
      let rows = await all('SELECT * FROM stock_items ORDER BY name');
      if (a.low_only) rows = rows.filter((s) => s.qty < s.min_qty);
      return rows.map((s) => ({ material: s.name, qoldiq: `${s.qty} ${s.unit}`, minimal: s.min_qty, yetkazibBeruvchi: s.supplier }));
    },
  },
  {
    name: 'ads_performance',
    description: 'Reklama kampaniyalari (Meta Ads va Telegram Ads): xarajat, lidlar, 1 lid narxi, shartnomalar, daromad. Qaysi reklama samarali/samarasiz ekanini aniqlash uchun.',
    schema: { type: 'object', properties: { platform: { type: 'string', enum: ['meta', 'telegram'] } } },
    allowed: (u) => hasPerm(u, 'ads'),
    run: async (a) => {
      const rows = await all(`SELECT a.*, ${attributionSql('l.campaign_id = a.id')}
        FROM ad_campaigns a ${a.platform ? 'WHERE a.platform = ?' : ''} ORDER BY a.spend DESC`, ...(a.platform ? [a.platform] : []));
      return rows.map((c) => {
        const n = Math.max(Number(c.leads), Number(c.platform_leads));
        return { kampaniya: c.name, platforma: c.platform, holat: c.status, xarajat: Number(c.spend), lidlar: n, birLidNarxi: n ? Math.round(c.spend / n) : null, shartnomalar: Number(c.contracts), sotuvlar: Number(c.won), daromad_sotuvlardan: Number(c.revenue) };
      });
    },
  },
  {
    name: 'inbox_overview',
    description: 'Yozishmalar: Instagram/Facebook/Telegram bo‘yicha suhbatlar soni, javobsiz (o‘qilmagan) suhbatlar va oxirgi xabarlari.',
    schema: { type: 'object', properties: {} },
    allowed: (u) => hasPerm(u, 'inbox'),
    run: async () => {
      const counts = await all(`SELECT channel, COUNT(*) total, SUM(CASE WHEN unread > 0 THEN 1 ELSE 0 END) unread FROM conversations GROUP BY channel`);
      const waiting = await all(`SELECT name, channel, last_text, last_message_at FROM conversations WHERE unread > 0 ORDER BY last_message_at DESC LIMIT 10`);
      return { kanallar: counts.map((c) => ({ kanal: c.channel, jami: Number(c.total), javobsiz: Number(c.unread) })), javobKutayotganlar: waiting.map((w) => ({ mijoz: w.name, kanal: w.channel, oxirgiXabar: w.last_text, vaqt: fmtDate(w.last_message_at) })) };
    },
  },
  {
    name: 'finance_by_month',
    description: 'Oxirgi oylar bo‘yicha kirim (sotuv) va chiqim, toifalar bo‘yicha xarajat.',
    schema: { type: 'object', properties: { months: { type: 'integer' } } },
    allowed: (u) => anyOf(u, 'erp', 'dashboard'),
    run: async (a) => monthlySeries(Math.min(Math.max(a.months || 6, 1), 12)),
  },
  {
    name: 'propose_task',
    description: 'Xodimga vazifa berishni TAKLIF qilish (foydalanuvchi tasdiqlaydi). due_date: YYYY-MM-DD, due_time: HH:MM.',
    schema: { type: 'object', properties: { title: { type: 'string' }, assignee_name: { type: 'string' }, due_date: { type: 'string' }, due_time: { type: 'string' }, order_number: { type: 'string' }, hours: { type: 'integer' } }, required: ['title'] },
    allowed: (u) => anyOf(u, 'coord', 'crm'),
    run: async (a) => {
      const users = await all(`SELECT id, name FROM users WHERE active = 1 AND role != 'agent'`);
      const assignee = a.assignee_name ? users.find((x) => x.name.toLowerCase().includes(String(a.assignee_name).toLowerCase())) : null;
      const order = a.order_number ? await get('SELECT id, number FROM orders WHERE number = ? OR number = ?', a.order_number, `№${String(a.order_number).replace(/\D/g, '')}`) : null;
      let due = a.due_date ? new Date(`${a.due_date}T${/^\d{2}:\d{2}$/.test(a.due_time || '') ? a.due_time : '18:00'}`) : null;
      if (!due || isNaN(due)) { due = startOfToday(); due.setHours(18, 0, 0, 0); }
      const title = String(a.title).slice(0, 160);
      const id = await suggest({
        scope: 'coord', kind: 'AI TAKLIFI', tone: 'green',
        text: `Vazifa: «${title}»${assignee ? ` — ${assignee.name}` : ''}${order ? ` (${order.number})` : ''}, muddat ${fmtDate(due.toISOString())}.`,
        action_label: 'Vazifa berish', action_type: 'create_task',
        payload: { title, assigneeId: assignee?.id || null, assigneeName: assignee?.name || null, orderId: order?.id || null, dueAt: due.toISOString(), hours: a.hours || 2 },
        dedup_key: `ai-task:${Date.now()}:${Math.random()}`,
      });
      return id ? { taklifId: id, holat: 'Taklif yaratildi — foydalanuvchi tasdiqlashi kerak', masul: assignee?.name || 'topilmadi' } : { holat: 'Bu turdagi harakat sozlamalarda o‘chirilgan' };
    },
  },
  {
    name: 'propose_lead_stage',
    description: 'Lidni boshqa bosqichga o‘tkazishni TAKLIF qilish. stage: new|contacted|measure|measured|design|offer|negotiation|contract|won|lost.',
    schema: { type: 'object', properties: { lead_id: { type: 'integer' }, stage: { type: 'string' }, reason: { type: 'string' } }, required: ['lead_id', 'stage'] },
    allowed: (u) => hasPerm(u, 'crm'),
    run: async (a) => {
      const l = await get('SELECT * FROM leads WHERE id = ?', a.lead_id);
      const st = [...LEAD_STAGES, { id: 'lost', name: 'Yo‘qotilgan' }].find((x) => x.id === a.stage);
      if (!l || !st) return { xato: 'Lid yoki bosqich topilmadi' };
      const id = await suggest({
        scope: 'crm', kind: 'AI TAKLIFI', tone: 'orange',
        text: `${l.name}ni «${st.name}» bosqichiga o‘tkazish${a.reason ? `: ${String(a.reason).slice(0, 200)}` : ''}.`,
        action_label: 'O‘tkazish', action_type: 'move_lead', payload: { leadId: l.id, stage: st.id }, dedup_key: `ai-lead:${l.id}:${st.id}`,
      });
      return id ? { taklifId: id, holat: 'Taklif yaratildi — foydalanuvchi tasdiqlashi kerak' } : { holat: 'Shunday taklif allaqachon bor yoki o‘chirilgan' };
    },
  },
];

export async function monthlySeries(n = 6) {
  const NAMES = ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyun', 'Iyul', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
  const out = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const from = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const to = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const inc = Number((await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE date >= ? AND date < ? AND amount > 0 AND category = 'sotuv'`, from.toISOString(), to.toISOString())).s);
    const exp = -Number((await get(`SELECT COALESCE(SUM(amount),0) s FROM transactions WHERE date >= ? AND date < ? AND amount < 0`, from.toISOString(), to.toISOString())).s);
    out.push({ month: `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}`, label: NAMES[from.getMonth()], income: inc, expense: exp });
  }
  return out;
}

// ---------------------------------------------------------------- Suhbat
async function systemPrompt(user) {
  const cfg = await getAiConfig();
  return [
    'Sen Airoconcept (buyurtmaga mebel ishlab chiqaruvchi korxona) boshqaruv tizimidagi AI agentsan.',
    'Har doim o‘zbek tilida (lotin yozuvida), qisqa va aniq javob ber. Raqamlarni vositalardan ol, hech qachon o‘ylab topma.',
    'Pul summalarini so‘mda, 1 234 567 ko‘rinishida yoz. Kerak bo‘lsa ro‘yxat ishlat.',
    'Sen faqat o‘qiysan va TAKLIF qilasan: vazifa berish yoki lid bosqichini o‘zgartirish kerak bo‘lsa, propose_* vositasini chaqir — foydalanuvchi tasdiqlaydi.',
    'Pul chiqimi, xarid va narxlarni o‘zgartirishni taklif qilma — bu faqat rahbarning ishi.',
    `Suhbatdosh: ${user.name} (${user.title || user.role}). Bugun: ${new Date().toLocaleDateString('ru-RU')}.`,
    cfg.instructions ? `Biznes haqida qo‘shimcha ma’lumot va qoidalar (rahbar yozgan):\n${cfg.instructions}` : '',
  ].filter(Boolean).join('\n');
}

export async function chat(user, text) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) throw Object.assign(new Error('AI agent yoqilmagan. AI agent → Sozlamalar bo‘limida kalitni kiriting va yoqing.'), { status: 400 });
  const tools = TOOLS.filter((t) => t.allowed(user));
  const raw = (await all('SELECT role, content FROM ai_messages WHERE user_id = ? ORDER BY id DESC LIMIT 12', user.id)).reverse();
  // qat'iy navbatma-navbat: user, assistant, user... (API shuni talab qiladi)
  const history = [];
  for (const m of raw) {
    if (!history.length && m.role !== 'user') continue;
    if (history.length && history[history.length - 1].role === m.role) history[history.length - 1] = m; else history.push(m);
  }
  if (history.length && history[history.length - 1].role === 'user') history.pop();
  const messages = [...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: String(text).slice(0, 4000) }];
  await run('INSERT INTO ai_messages (user_id, role, content) VALUES (?,?,?)', user.id, 'user', String(text).slice(0, 4000));

  const proposals = [];
  const used = [];
  let reply = '';
  const session = {};
  // vositani bajarish (Claude obunada SDK o'zi chaqiradi, boshqalarda — quyidagi sikl)
  const exec = async (name, input) => {
    const tool = tools.find((t) => t.name === name);
    let out;
    try { out = tool ? await tool.run(input || {}, user) : { xato: 'Bunday vosita yo‘q yoki ruxsat yo‘q' }; } catch (e) { out = { xato: e.message }; }
    if (out?.taklifId) proposals.push(out.taklifId);
    used.push(name);
    return out;
  };
  for (let step = 0; step < 6; step++) {
    const r = await llm({ system: await systemPrompt(user), messages, tools, session, purpose: 'chat', exec });
    if (!r.toolCalls.length) { reply = r.text; break; }
    messages.push(r.assistantMessage);
    const results = [];
    for (const c of r.toolCalls) results.push({ id: c.id, content: JSON.stringify(await exec(c.name, c.input)).slice(0, 12000) });
    const tr = r.toolResultsMessage(results);
    Array.isArray(tr) ? messages.push(...tr) : messages.push(tr);
    reply = r.text;
  }
  reply = reply || 'Javob tayyorlab bo‘lmadi, savolni boshqacha bering.';
  await run('INSERT INTO ai_messages (user_id, role, content, meta) VALUES (?,?,?,?)', user.id, 'assistant', reply.slice(0, 8000), JSON.stringify({ proposals, tools: [...new Set(used)] }));
  const props = proposals.length
    ? await all(`SELECT id, scope, kind, text, action_label, status FROM suggestions WHERE id IN (${proposals.map(() => '?').join(',')})`, ...proposals)
    : [];
  return { reply, proposals: props, tools: [...new Set(used)], provider: session.provider };
}

// ---------------------------------------------------------------- Javob qoralamasi
export async function enrichSuggestion(id) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) return;
  const s = await get('SELECT * FROM suggestions WHERE id = ?', id);
  if (!s || s.status !== 'pending') return;
  const p = JSON.parse(s.payload || '{}');
  if (p.aiDraft) return;
  const l = await get('SELECT * FROM leads WHERE id = ?', p.leadId);
  if (!l) return;
  const r = await llm({
    system: (await systemPrompt({ name: 'tizim', role: 'agent' })) + '\nMijozga yuboriladigan qisqa (2-3 gap), samimiy va professional xabar yoz. Faqat xabar matnini qaytar.',
    messages: [{ role: 'user', content: `Mijoz: ${l.name}. Qiziqishi: ${l.item}. Manba: ${l.source}. ${waitingDays(l)} kundan beri javob kutmoqda. Bepul o‘lchovga taklif qil.` }],
    maxTokens: 300,
  });
  if (!r.text) return;
  p.aiDraft = r.text.slice(0, 600);
  await run('UPDATE suggestions SET payload = ?, text = ? WHERE id = ?', JSON.stringify(p), `${s.text}\n\n✍️ «${p.aiDraft}»`, id);
}

// ---------------------------------------------------------------- Kunlik hisobot
export async function dailyReport() {
  const cfg = await getAiConfig();
  const data = await overview();
  let text;
  if (cfg.enabled) {
    try {
      const r = await llm({
        system: (await systemPrompt({ name: 'Rahbar', role: 'owner' })) + '\nRahbar uchun kunlik hisobot yoz: 5-8 qator, eng muhim raqamlar, xavflar va ertangi 2-3 ustuvor ish. Emoji bilan bo‘limlarga ajrat. HTML teglarsiz.',
        messages: [{ role: 'user', content: `Bugungi ma’lumotlar (JSON): ${JSON.stringify(data)}` }],
        maxTokens: 700,
      });
      text = r.text;
    } catch (e) { console.error('[ai report]', e.message); }
  }
  if (!text) {
    text = [`📊 Kunlik hisobot — ${data.bugun}`, `💰 Oy kirimi: ${mln(data.oy.kirim)} (reja ${data.oy.rejaFoizi ?? '—'}%), chiqim: ${mln(data.oy.chiqim)}`,
      `🏦 Kassa: ${mln(data.kassa.jami)} · Qarzdorlik: ${mln(data.qarzdorlik.jami)} (${data.qarzdorlik.muddatiOtgan} ta muddati o‘tgan)`,
      `🧲 Lidlar: bugun ${data.lidlar.bugunYangi} ta yangi, ${data.lidlar.javobKutayotgan} ta javob kutmoqda`,
      `🧭 ${data.agent}`].join('\n');
  }
  await setSettingValue('ai_last_report', JSON.stringify({ text, at: nowIso() }));
  return text;
}

export async function sendDailyReport() {
  const text = await dailyReport();
  let sent = 0;
  if (bossState().token) {
    // Rahbar boti ulangan: hisobot faqat rahbar va super adminlarga, rahbar botidan
    const bosses = (await all(`SELECT * FROM users WHERE active = 1 AND telegram_id IS NOT NULL`)).filter(isBoss);
    for (const u of bosses) if (await sendBossMessage(u.telegram_id, escHtml(text))) sent++;
    return { text, sent };
  }
  const users = (await all(`SELECT * FROM users WHERE active = 1 AND telegram_id IS NOT NULL`)).filter((u) => hasPerm(u, 'dashboard') || hasPerm(u, 'users'));
  for (const u of users) if (await sendMessage(u.telegram_id, escHtml(text), webAppKeyboard('📊 Dashboard’ni ochish', 'dashboard'))) sent++;
  return { text, sent };
}

export async function lastReport() {
  try { return JSON.parse((await getSettingValue('ai_last_report')) || 'null'); } catch { return null; }
}

/** Har daqiqada: belgilangan vaqtda kunlik hisobotni Telegram'ga yuborish */
export function startReportScheduler() {
  setInterval(async () => {
    try {
      const cfg = await getAiConfig();
      if (!cfg.reportTime) return;
      const now = new Date();
      const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const today = now.toISOString().slice(0, 10);
      if (hm < cfg.reportTime || (await getSettingValue('ai_report_day')) === today) return;
      await setSettingValue('ai_report_day', today);
      await sendDailyReport();
    } catch (e) { console.error('[ai report]', e.message); }
  }, 60_000);
}

/** Bitta provayderni tekshirish (saqlanmagan kalit bilan ham) */
export async function testConnection(providerId = null, override = {}) {
  const cfg = await getAiConfig();
  const base = cfg.providers[providerId || cfg.provider];
  if (!base) throw httpErr('Provayder noto‘g‘ri', 400, false);
  const p = { ...base, ...Object.fromEntries(Object.entries(override).filter(([, v]) => v)) };
  const t0 = Date.now();
  const r = await callProvider(p, { system: 'Faqat "OK" deb javob ber.', messages: [{ role: 'user', content: 'ping' }], maxTokens: 16 }, 'test');
  return { reply: (r.text || 'OK').slice(0, 40), model: p.model, ms: Date.now() - t0 };
}

export { ORDER_STAGES };

// ---------------------------------------------------------------- Claude Opus 5.5 (ssenariy, g'oyalar, video montaj)
// Rahbar bo'limlari doim Claude Opus 5.5 da ishlaydi:
//  * Claude API kaliti bo'lsa — rasmiy Anthropic SDK orqali (rasmlar/kadrlarni ham ko'radi);
//  * faqat Claude obunasi (Pro/Max) ulangan bo'lsa — Agent SDK orqali (matn + rasmlar).
export const OPUS_MODEL = 'claude-opus-5-5';
let anthropicMod = null;

export async function opusMode() {
  const cfg = await getAiConfig();
  if (cfg.providers.claude?.apiKey) return 'api';
  if (cfg.providers.claude_sub?.apiKey) return 'sub';
  return null;
}

/**
 * content: Anthropic content bloklari ([{type:'text'}, {type:'image'}...]) yoki matn.
 * schema: JSON Schema berilsa — javob shu sxemadagi JSON bo'ladi (structured outputs) va obyekt qaytariladi.
 */
export async function opusCall({ system, content, maxTokens = 16000, effort = 'high', schema = null, purpose = null, timeoutMs }) {
  const useModel = OPUS_MODEL;
  const cfg = await getAiConfig();
  const mode = await opusMode();
  if (!mode) throw httpErr('Claude ulanmagan: Adminka → Sozlamalar → AI ulanishlarida Claude API kaliti yoki Claude obunasini ulang', 400, false);
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;

  if (mode === 'sub') {
    // Obuna (Agent SDK): matn va rasmlar (kadrlar) birga yuboriladi
    const hasImages = blocks.some((b) => b.type === 'image');
    const content = hasImages ? blocks : blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    const sys = schema ? `${system}\n\nJavobni FAQAT quyidagi JSON Schema'ga mos JSON obyekt sifatida qaytar, boshqa matnsiz:\n${JSON.stringify(schema)}` : system;
    const r = await callProvider({ ...cfg.providers.claude_sub, model: useModel }, { system: sys, messages: [{ role: 'user', content }], maxTokens, timeoutMs }, purpose);
    return schema ? parseJsonLoose(r.text) : r.text;
  }

  if (!anthropicMod) {
    try { anthropicMod = (await import('@anthropic-ai/sdk')).default; } catch (e) { throw httpErr(`Anthropic SDK o‘rnatilmagan (serverda npm ci kerak): ${e.message}`, 500, false); }
  }
  const p = cfg.providers.claude;
  const client = new anthropicMod({ apiKey: p.apiKey, baseURL: p.baseUrl || undefined, timeout: timeoutMs ?? 10 * 60_000, ...(timeoutMs ? { maxRetries: 0 } : {}) });
  const t0 = Date.now();
  let msg;
  try {
    // Uzun javoblar uchun streaming; xavfsizlik filtri rad etsa — server o'zi zaxira modelga o'tadi (fallbacks)
    const stream = client.beta.messages.stream({
      model: useModel,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort, ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
      system,
      messages: [{ role: 'user', content: blocks }],
    });
    msg = await stream.finalMessage();
  } catch (e) {
    void logUsage({ provider: 'claude', model: useModel, ok: false, ms: Date.now() - t0, purpose, error: e.message });
    const status = e instanceof anthropicMod.AuthenticationError ? 'kalit noto‘g‘ri'
      : e instanceof anthropicMod.RateLimitError ? 'limit tugadi, birozdan keyin urinib ko‘ring'
        : e instanceof anthropicMod.APIError ? `xato ${e.status ?? ''}` : 'aloqa yo‘q';
    const retryable = e instanceof anthropicMod.APIError ? e.status == null || e.status === 429 || e.status >= 500 : !(e instanceof anthropicMod.AuthenticationError);
    throw httpErr(`Claude (${useModel}): ${status} (${String(e.message).slice(0, 200)})`, 502, retryable);
  }
  void logUsage({ provider: 'claude', model: msg.model || useModel, ok: true, input: msg.usage?.input_tokens, output: msg.usage?.output_tokens, ms: Date.now() - t0, purpose });
  if (msg.stop_reason === 'refusal') throw httpErr('Claude bu so‘rovni bajarishdan bosh tortdi — mavzuni boshqacha yozib ko‘ring', 400, false);
  if (msg.stop_reason === 'max_tokens') throw httpErr('Claude javobi juda uzun bo‘lib ketdi — so‘rovni qisqartiring', 502, false);
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return schema ? parseJsonLoose(text) : text;
}


// ---- Video montaj rejasi: ChatGPT obunasi (Codex) orqali GPT Astra — OpenAI'ning eng kuchli modeli.
// Model video_ai_model sozlamasi / VIDEO_AI_MODEL bilan o'zgartiriladi; berilmasa Astra nomzodlari ketma-ket sinaladi.
// Obuna ulanmagan yoki ishlamasa — Claude Opus 5.5 zaxira (u ham ulanmagan bo'lsa — xato).
const ASTRA_MODELS = ['gpt-6.3-astra', 'gpt-6-astra'];
let astraOk = null; // ishlagan model nomi (jarayon davomida eslab qolinadi)
const CODEX_EFFORT = { low: 'low', medium: 'medium', high: 'xhigh', xhigh: 'xhigh', max: 'xhigh' };

export async function topCall(args) {
  const { system, content, schema = null, effort = 'high', purpose = null } = args;
  if (!codexLoggedIn()) return opusCall(args);
  const fixed = (await getSettingValue('video_ai_model')) || process.env.VIDEO_AI_MODEL || '';
  const list = fixed ? [fixed] : astraOk ? [astraOk] : ASTRA_MODELS;
  let last = null;
  for (const model of list) {
    const t0 = Date.now();
    try {
      const r = await codexVisionCall({ model, system, content, schema, effort: CODEX_EFFORT[effort] || 'xhigh', timeoutMs: args.timeoutMs ?? 20 * 60_000 });
      void logUsage({ provider: 'codex_sub', model, ok: true, input: r.usage.input, output: r.usage.output, ms: Date.now() - t0, purpose });
      if (!fixed) astraOk = model;
      return schema ? parseJsonLoose(r.text) : r.text;
    } catch (e) {
      void logUsage({ provider: 'codex_sub', model, ok: false, ms: Date.now() - t0, purpose, error: e.message });
      last = e;
      if (!e.noModel) break; // model nomi muammosi bo'lsa — keyingi nomzod
    }
  }
  console.error('[topCall] GPT Astra (Codex obuna) ishlamadi, Claude Opus 5.5 ga o‘tildi:', last?.message);
  if (!(await opusMode())) throw httpErr(last?.message || 'GPT Astra ishlamadi', 502, true);
  return opusCall(args);
}

function parseJsonLoose(text) {
  const s = String(text || '');
  const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw httpErr('Claude JSON qaytarmadi', 502, false);
  try { return JSON.parse(s.slice(a, b + 1)); } catch { throw httpErr('Claude javobidagi JSON buzuq', 502, false); }
}

// ---------------------------------------------------------------- Rahbar (super admin) uchun: Telegram bot bo'limlari
const toolRun = (name, args = {}) => TOOLS.find((t) => t.name === name).run(args);

async function brandContext() {
  // AI kontent yozishda tayanadigan haqiqiy ma'lumotlar: nimaga talab bor, qaysi reklama ishlayapti
  const items = await all(`SELECT item, COUNT(*) c FROM leads WHERE created_at >= ? GROUP BY item ORDER BY c DESC LIMIT 8`,
    new Date(Date.now() - 90 * 86400_000).toISOString());
  const sources = await all(`SELECT source, COUNT(*) c FROM leads WHERE created_at >= ? GROUP BY source ORDER BY c DESC LIMIT 6`,
    new Date(Date.now() - 90 * 86400_000).toISOString());
  return { talabYuqoriMahsulotlar: items.map((r) => ({ mahsulot: r.item, lidlar: Number(r.c) })), lidManbalari: sources.map((r) => ({ manba: r.source, lidlar: Number(r.c) })) };
}

async function metaData() {
  let sync = null;
  try {
    const { syncCampaigns } = await import('../inbox/graph.js');
    const r = await syncCampaigns();
    sync = `Meta’dan yangilandi: ${r.synced} ta kampaniya`;
  } catch (e) { sync = `Meta’dan yangilab bo‘lmadi (${e.message}) — bazadagi oxirgi ma’lumotlar ishlatildi`; }
  const kampaniyalar = await toolRun('ads_performance', { platform: 'meta' });
  let yozishmalar = null;
  try { yozishmalar = await toolRun('inbox_overview'); } catch { /* */ }
  return { sync, kampaniyalar, yozishmalar };
}

const BOSS_TASKS = {
  scenario: {
    title: '🎬 Ssenariy',
    needsTopic: true,
    prompt: 'Sen mebel brendi uchun Instagram Reels / TikTok / YouTube Shorts ssenariynavisisan. Berilgan mavzu bo‘yicha 30–60 soniyalik video ssenariy yoz: '
      + '1) Hook (birinchi 3 soniya), 2) sahnalar ro‘yxati — har birida vaqt, kadrda nima ko‘rinadi, ovoz/matn, 3) ekrandagi yozuvlar, 4) yakuniy chaqiriq (bepul o‘lchovga yozilish), 5) post matni va 5–8 xeshteg. '
      + 'Talab yuqori mahsulotlar ma’lumotidan foydalan.',
  },
  ideas: {
    title: '💡 G‘oyalar',
    needsTopic: false,
    prompt: 'Sen mebel biznesi uchun marketing va o‘sish bo‘yicha maslahatchisan. Biznes ma’lumotlari asosida 7–10 ta aniq, amalga oshirsa bo‘ladigan g‘oya ber: '
      + 'kontent (reels mavzulari), reklama, sotuvni oshirish, mijozlarni qaytarish. Har bir g‘oya: nomi, nima qilish kerak (1–2 gap), kutilayotgan natija. '
      + 'Mavzu berilgan bo‘lsa — shu mavzuga yo‘naltir.',
  },
  meta: {
    title: '📈 Meta hisobot',
    needsTopic: false,
    prompt: 'Sen Meta (Facebook/Instagram) reklama tahlilchisisan. Kampaniyalar ma’lumotlari asosida rahbar uchun hisobot yoz: '
      + 'jami xarajat, lidlar, o‘rtacha 1 lid narxi, eng yaxshi va eng yomon kampaniyalar, yozishmalarda javobsiz qolganlar, '
      + 'keyin 3–5 ta aniq tavsiya (qaysi kampaniyani to‘xtatish/byudjetni oshirish). Ma’lumot bo‘lmasa — buni ochiq ayt.',
  },
};

/**
 * Botdagi rahbar bo'limlari: ssenariy, video, g'oyalar, umumiy hisobot, Meta hisobot.
 * Faqat matn qaytaradi — hech narsani o'zgartirmaydi.
 */
export async function bossGenerate(kind, topic = '') {
  if (kind === 'report') return dailyReport();
  const t = BOSS_TASKS[kind];
  if (!t) throw Object.assign(new Error('Noma’lum bo‘lim'), { status: 400 });
  topic = String(topic || '').trim().slice(0, 1000);
  if (t.needsTopic && !topic) throw Object.assign(new Error('Mavzuni yozing'), { status: 400 });
  const data = kind === 'meta' ? await metaData() : { biznes: await brandContext() };
  // Ssenariy, g'oyalar va Meta tahlili — Claude Opus 5.5
  const text = await opusCall({
    system: [
      (await systemPrompt({ name: 'Rahbar', role: 'owner' })),
      t.prompt,
      'Javob Telegram’da o‘qiladi: HTML yoki Markdown teglarsiz, oddiy matn, emoji bilan bo‘limlarga ajrat.',
    ].join('\n'),
    content: `${topic ? `Mavzu / so‘rov: ${topic}\n\n` : ''}Ma’lumotlar (JSON): ${JSON.stringify(data)}`,
    maxTokens: 16000,
    purpose: `bot:${kind}`,
  });
  if (!text) throw new Error('AI javob bermadi, qayta urinib ko‘ring');
  return `${t.title}${topic ? ` — ${topic.slice(0, 80)}` : ''}\n\n${text}`;
}

// ---------------------------------------------------------------- Yozishmalar: mijozga javob
/** Instagram/Facebook/Telegram yozishmasi uchun AI javobi. history: [{direction, text}] */
export async function inboxReply(history, { channel, name } = {}) {
  const cfg = await getAiConfig();
  if (!cfg.enabled) throw Object.assign(new Error('AI yoqilmagan (AI agent → Sozlamalar)'), { status: 400 });
  const msgs = [];
  for (const m of history.slice(-12)) {
    const role = m.direction === 'in' ? 'user' : 'assistant';
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += `\n${m.text}`;
    else msgs.push({ role, content: m.text });
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  if (!msgs.length || msgs[msgs.length - 1].role !== 'user') return null;
  const r = await llm({
    system: [
      'Sen Airo Concept (buyurtma asosida mebel ishlab chiqarish) kompaniyasining savdo yordamchisisan.',
      `Mijoz ${channel || 'ijtimoiy tarmoq'} orqali yozmoqda${name ? `, ismi: ${name}` : ''}.`,
      'Qisqa (1-3 gap), samimiy, o‘zbek tilida (mijoz rus tilida yozsa — rus tilida) javob ber.',
      'Narxni aniq aytma: narx o‘lchov va materialga bog‘liq, bepul o‘lchovga taklif qil va telefon raqamini so‘ra.',
      'Bilmagan narsangni o‘ylab topma — menejer tez orada bog‘lanishini ayt.',
      cfg.instructions ? `Qo‘shimcha ko‘rsatma: ${cfg.instructions}` : '',
    ].filter(Boolean).join('\n'),
    messages: msgs,
    maxTokens: 300,
  });
  return r.text ? r.text.slice(0, 900) : null;
}

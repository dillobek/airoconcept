#!/usr/bin/env node
// Codex (ChatGPT obunasi) uchun MCP ko'prik: Codex shu jarayonni ishga tushiradi va vositalarni chaqiradi,
// biz esa chaqiruvni backend'ga (faqat localhost, bir martalik token bilan) uzatamiz.
// Codex'ning o'z vositalari (shell, fayl, internet) o'chirilgan — model faqat shu vositalarni ko'radi.
import { createInterface } from 'node:readline';

const URL_ = process.env.AIRO_MCP_URL;
const TOKEN = process.env.AIRO_MCP_TOKEN;
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

async function backend(path, body) {
  const res = await fetch(`${URL_}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mcp-token': TOKEN }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const rl = createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const { id, method, params } = msg;
  if (id === undefined) return; // bildirishnomalar (notifications/*)
  try {
    if (method === 'initialize') {
      return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'airo', version: '1.0.0' } } });
    }
    if (method === 'tools/list') {
      const { tools } = await backend('/list');
      return send({ jsonrpc: '2.0', id, result: { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) } });
    }
    if (method === 'tools/call') {
      const { result } = await backend('/call', { name: params?.name, input: params?.arguments || {} });
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result).slice(0, 12000) }] } });
    }
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
  } catch (e) {
    send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: `Xato: ${e.message}` }] } });
  }
});

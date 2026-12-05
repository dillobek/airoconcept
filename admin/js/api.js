// Backend bilan ishlash: token, so'rovlar, fayl yuklab olish
const API = '/api';
const KEY = 'airo-token';

export const token = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(KEY, v); } catch { /* */ } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* */ } },
};

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function request(method, path, body) {
  const headers = { Accept: 'application/json' };
  const t = token.get();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'Server bilan aloqa yo‘q. Backend ishga tushganini tekshiring.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/auth/login') {
    token.clear();
    window.dispatchEvent(new Event('airo:logout'));
  }
  if (!res.ok) throw new ApiError(res.status, data.error || `Xatolik (${res.status})`);
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  patch: (p, b = {}) => request('PATCH', p, b),
  put: (p, b = {}) => request('PUT', p, b),
  del: (p) => request('DELETE', p),

  async download(path, filename) {
    const res = await fetch(API + path, { headers: { Authorization: `Bearer ${token.get()}` } });
    if (!res.ok) throw new ApiError(res.status, 'Faylni yuklab bo‘lmadi');
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },

  /** Real vaqt hodisalari (SSE) */
  events(onChange, onAccount) {
    const es = new EventSource(`${API}/events?token=${encodeURIComponent(token.get() || '')}`);
    es.addEventListener('change', (e) => { try { onChange(JSON.parse(e.data)); } catch { /* */ } });
    es.addEventListener('inbox', (e) => { try { onChange({ ...JSON.parse(e.data), type: 'inbox', scope: 'inbox' }); } catch { /* */ } });
    es.addEventListener('account', (e) => { try { onAccount?.(JSON.parse(e.data)); } catch { /* */ } });
    return es;
  },
};

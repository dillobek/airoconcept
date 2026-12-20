// Trello uslubidagi doska: gradient fon, kulrang ro'yxatlar (ustunlar), oq kartochkalar, rangli belgilar,
// pastda «+ Kartochka qo'shish», sichqoncha bilan sudrab o'tkazish. CRM, ERP va vazifalar shu komponentdan foydalanadi.
import { esc, ic } from './ui.js';

/** Trello belgilari ranglari */
export const LABELS = {
  green: '#4BCE97', yellow: '#E2B203', orange: '#FEA362', red: '#F87168', purple: '#9F8FEF',
  blue: '#579DFF', sky: '#6CC3E0', lime: '#94C748', pink: '#E774BB', gray: '#8590A2',
};

export const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Doska: ro'yxatlar gorizontal joylashadi; tor ekranda bittadan suriladi */
export const tBoard = (lists, cls = '') => `<div class="tb ${cls}"><div class="tb-lists">${lists.join('')}</div></div>`;

/**
 * Ro'yxat (ustun).
 * id — data-list qiymati; color — tepadagi ingichka rang chizig'i; meta — sarlavha ostidagi kichik matn;
 * add — pastdagi «+ …» tugmasi (matn) yoki tayyor HTML (masalan, tezkor forma); drop — sudrab tashlash mumkinmi.
 */
export function tList({ id, title, color = '', count = null, meta = '', cards = '', empty = '', add = '', drop = true, hint = '', head = '', ldrag = false }) {
  return `<section class="tl" data-list="${esc(id)}" ${drop ? 'data-drop="1"' : ''} style="${color ? `--lc:${color}` : ''}" aria-label="${esc(title)}">
    <header class="tl-head" ${hint ? `title="${esc(hint)}"` : ''} ${ldrag ? 'draggable="true" data-ldrag' : ''}>
      <h3 class="tl-title">${esc(title)}</h3>${count !== null ? `<span class="tl-count">${count}</span>` : ''}${head}
    </header>
    ${meta ? `<div class="tl-meta">${meta}</div>` : ''}
    <div class="tl-cards">${cards || (empty ? `<div class="tl-empty">${empty}</div>` : '')}</div>
    ${add ? `<footer class="tl-foot">${add}</footer>` : ''}
  </section>`;
}

/**
 * Kartochka.
 * labels: [{ c: 'red', t: 'Issiq' }]; badges: [{ i: 'clock', t: '12.05', cls: 'late|warn|ok', title }];
 * members: ['Ali Valiyev']; cover — tepadagi rang chizig'i; extra — kartochka ichidagi qo'shimcha HTML.
 */
export function tCard({ id, attr = 'card', labels = [], title, sub = '', badges = [], members = [], cover = '', extra = '', drag = true, cls = '', aria = '' }) {
  return `<article class="tc ${cls}" data-${attr}="${esc(id)}" data-card="${esc(id)}" ${drag ? 'draggable="true"' : ''} tabindex="0" aria-label="${esc(aria || title)}">
    ${cover ? `<div class="tc-cover" style="background:${cover}"></div>` : ''}
    ${labels.length ? `<div class="tc-labels">${labels.map((l) => `<span class="tc-label" style="--tl:${LABELS[l.c] || l.c}">${esc(l.t)}</span>`).join('')}</div>` : ''}
    <div class="tc-title">${esc(title)}</div>
    ${sub ? `<div class="tc-sub">${esc(sub)}</div>` : ''}
    ${extra}
    ${badges.length || members.length ? `<div class="tc-foot">
      <div class="tc-badges">${badges.filter(Boolean).map((b) => `<span class="tc-badge ${b.cls || ''}" ${b.title ? `title="${esc(b.title)}"` : ''}>${b.i ? ic(b.i) : ''}${b.html ?? esc(b.t)}</span>`).join('')}</div>
      ${members.length ? `<div class="tc-members">${members.filter(Boolean).map((m) => `<span class="tc-av" title="${esc(m)}">${esc(initials(m))}</span>`).join('')}</div>` : ''}
    </div>` : ''}
  </article>`;
}

/** «+ Kartochka qo'shish» tugmasi */
export const tAdd = (text = 'Kartochka qo‘shish', attrs = '') => `<button type="button" class="tl-add" ${attrs}>${ic('plus')}<span>${esc(text)}</span></button>`;

/**
 * Sudrab o'tkazish va ochish.
 * onMove(cardId, fromListId, toListId) — kartochka boshqa ro'yxatga tashlanganda (Promise qaytarishi mumkin);
 * onOpen(cardId) — bosilganda yoki Enter.
 * onListMove(listId, targetListId, after) — ustun sarlavhasidan sudrab boshqa ustun oldiga/ortiga qo'yilganda.
 */
export function bindBoard(root, { onMove, onOpen, onListMove } = {}) {
  const board = root.querySelector('.tb');
  if (!board) return;
  let dragFrom = null;
  let listDrag = null;
  const clearL = () => board.querySelectorAll('.l-before,.l-after').forEach((x) => x.classList.remove('l-before', 'l-after'));
  if (onListMove) board.querySelectorAll('.tl-head[data-ldrag]').forEach((h) => {
    h.addEventListener('dragstart', (e) => {
      if (e.target !== h) return;
      listDrag = h.closest('.tl');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-list', listDrag.dataset.list);
      requestAnimationFrame(() => listDrag?.classList.add('l-dragging'));
    });
    h.addEventListener('dragend', () => { listDrag?.classList.remove('l-dragging'); listDrag = null; clearL(); });
  });
  board.querySelectorAll('.tc').forEach((el) => {
    if (onOpen) {
      el.addEventListener('click', (e) => { if (!e.target.closest('button,a,input,select,textarea,label')) onOpen(el.dataset.card); });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === el) onOpen(el.dataset.card); });
    }
    if (el.draggable) {
      el.addEventListener('dragstart', (e) => {
        dragFrom = el.closest('.tl')?.dataset.list;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', el.dataset.card);
        requestAnimationFrame(() => el.classList.add('dragging'));
        board.classList.add('is-dragging');
      });
      el.addEventListener('dragend', () => { el.classList.remove('dragging'); board.classList.remove('is-dragging'); board.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over')); });
    }
  });
  board.querySelectorAll('.tl').forEach((col) => {
    if (!onListMove) return;
    col.addEventListener('dragover', (e) => {
      if (!listDrag || col === listDrag) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const r = col.getBoundingClientRect(); const after = e.clientX > r.left + r.width / 2;
      clearL(); col.classList.add(after ? 'l-after' : 'l-before');
    });
    col.addEventListener('drop', (e) => {
      if (!listDrag) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const after = col.classList.contains('l-after'); const id = listDrag.dataset.list;
      clearL(); listDrag.classList.remove('l-dragging'); listDrag = null;
      if (id !== col.dataset.list) onListMove(id, col.dataset.list, after);
    });
  });
  board.querySelectorAll('.tl[data-drop]').forEach((col) => {
    col.addEventListener('dragover', (e) => { if (listDrag) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('drag-over'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over'); });
    col.addEventListener('drop', (e) => {
      e.preventDefault(); col.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      if (id && dragFrom !== col.dataset.list && onMove) onMove(id, dragFrom, col.dataset.list);
      dragFrom = null;
    });
  });
  // sichqoncha g'ildiragi bilan gorizontal surish (bo'sh joyda) — Trello'dagidek
  const lists = board.querySelector('.tb-lists');
  lists.addEventListener('wheel', (e) => {
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.target.closest('.tl-cards')) return;
    lists.scrollLeft += e.deltaY;
  }, { passive: true });
}

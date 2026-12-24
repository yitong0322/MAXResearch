// The one script of the exported page. It is fixed text: nothing of the paper or of the user is put into it, and it
// reads the page alone (no network, no storage). It
// - shows the same picture or interactive figure in every view (the page holds each once, by the pages),
// - switches the view (1 2 3) and the amount of text ([ less, ] more), staying with what the reader is at; the Chinese
//   beside the English, the term notes,
// - opens the drawers of the dictionary and of what to read next (Esc closes them),
// - lights a sentence in both languages where one of them is pointed at,
// - dims what does not have the words searched for, the original words of a card included,
// - leads a link, a line of the framework or a word of the dictionary to where that is in the view one is in,
// - opens a sentence of 通读 with less text to its pages.
export const OFFLINE_RUNTIME = String.raw`(() => {
  const body = document.body;
  const byId = (id) => document.getElementById(id);
  const all = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const VIEWS = ['read', 'nested', 'tree'];
  const LEVELS = ['full', 'takeaway', 'topic'];

  for (const copy of all('[data-same]')) {
    const from = byId(copy.getAttribute('data-same'));
    if (!from) continue;
    if (copy.tagName === 'IMG') copy.setAttribute('src', from.getAttribute('src') || '');
    else copy.setAttribute('srcdoc', from.getAttribute('srcdoc') || '');
  }

  const pressed = (sel, attr, value) => all(sel).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === value)));
  const setView = (v) => { body.dataset.view = v; pressed('[data-set-view]', 'data-set-view', v); };
  const setLevel = (l) => { body.dataset.level = l; pressed('[data-set-level]', 'data-set-level', l); };
  const order = () => (body.dataset.view !== 'read' ? 'argument' : body.dataset.level === 'full' ? 'page' : 'rows');
  const pages = () => all('.mx-by-page > .mx-part');

  // --- where something is in the view one is in ---
  const outer = (sec) => (sec.parentElement ? sec.parentElement.closest('.mx-sec') : null);
  /** By the pages: the first card or figure of a section. */
  function firstOf(sec) {
    const ids = new Set(all('[data-box-id]', sec).map((e) => e.getAttribute('data-box-id')));
    return pages().find((p) => ids.has(p.getAttribute('data-box-id'))) || null;
  }
  /** In rows: the sentence it is in; with the fewest words, a deeper section is in the one it is in. */
  function inRows(kind, id, start) {
    if (kind === 'box' && byId('row-box-' + id)) return byId('row-box-' + id);
    const take = body.dataset.level === 'takeaway';
    let sec = kind === 'sec' ? start : start.closest('.mx-sec');
    if (take && kind !== 'sec' && sec && sec.dataset.depth === '0' && byId('row-own-' + sec.id.slice(4))) return byId('row-own-' + sec.id.slice(4));
    for (; sec; sec = outer(sec)) {
      const row = byId('row-sec-' + sec.id.slice(4));
      if (row && !(take && row.classList.contains('mx-deep'))) return row;
    }
    return null;
  }
  function find(kind, id) {
    const at = byId((kind === 'sec' ? 'sec-' : kind + '-') + id);
    const o = order();
    if (o === 'page') return kind === 'sec' ? byId('read-sec-' + id) || (at && firstOf(at)) : byId('read-' + id);
    if (!at) return null;
    if (o === 'rows') return inRows(kind, id, at);
    if (body.dataset.view === 'tree') {
      const sec = kind === 'sec' ? at : at.closest('.mx-sec');
      return sec && sec.querySelector('.mx-head');
    }
    if (kind === 'sec' && at.classList.contains('mx-leaf')) return at.querySelector('.mx-part');
    if (kind === 'box' && body.dataset.level === 'topic') return at.closest('.mx-part') || at.closest('.mx-sec');
    return at;
  }
  const NAMES = /^#(read-sec|read|card|box|sec)-(.+)$/;
  const KINDS = { 'read-sec': 'sec', sec: 'sec', card: 'card', box: 'box' };
  function targetOf(hash) {
    const m = NAMES.exec(hash);
    if (!m) return undefined;
    const id = decodeURIComponent(m[2]);
    return find(KINDS[m[1]] || (byId('card-' + id) ? 'card' : 'box'), id);
  }

  /** What is at the top of the window now, as [kind, id]. */
  function atTop() {
    const bar = document.querySelector('.mx-top');
    const top = (bar ? bar.getBoundingClientRect().bottom : 0) + 8;
    const o = order();
    const sel =
      o === 'page' ? '.mx-by-page > .mx-part, .mx-by-page > .mx-chapter'
      : o === 'rows' ? '.mx-by-rows > .mx-row, .mx-by-rows > .mx-chapter'
      : body.dataset.view === 'tree' ? '.mx-by-argument .mx-head'
      : '.mx-by-argument .mx-part, .mx-by-argument .mx-head';
    const el = all(sel).find((e) => {
      const r = e.getBoundingClientRect();
      return r.height > 0 && r.bottom > top;
    });
    if (!el) return null;
    if (el.classList.contains('mx-head')) return ['sec', el.parentElement.id.slice(4)];
    if (el.classList.contains('mx-chapter')) return ['sec', el.id.replace(/^(read|row)-sec-/, '')];
    if (el.classList.contains('mx-row')) {
      const first = (el.dataset.cards || '').split(' ').filter(Boolean)[0];
      return first ? ['card', first] : ['sec', el.id.replace(/^row-sec-/, '')];
    }
    const id = el.getAttribute('data-box-id');
    return [byId('card-' + id) ? 'card' : 'box', id];
  }
  /** Changes the view or the text, and puts what was at the top of the window there again. */
  function stay(change) {
    const was = atTop();
    change();
    const now = was && find(was[0], was[1]);
    if (now) now.scrollIntoView({ block: 'start' });
  }

  const still = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  let fading = 0;
  function flash(el) {
    all('.mx-flash').forEach((e) => e.classList.remove('mx-flash'));
    el.classList.add('mx-flash');
    el.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    clearTimeout(fading);
    fading = setTimeout(() => el.classList.remove('mx-flash'), 1600);
  }
  function openRow(row) {
    const ids = new Set((row.dataset.cards || '').split(' ').filter(Boolean));
    const first = pages().find((p) => ids.has(p.getAttribute('data-box-id')));
    if (!first) return;
    setLevel('full');
    flash(first);
  }

  // --- the drawers ---
  function closeDrawers() {
    all('.mx-drawer').forEach((d) => d.setAttribute('data-open', 'false'));
    pressed('[data-open-drawer]', 'data-open-drawer', '');
  }
  function toggleDrawer(id) {
    const drawer = byId(id);
    if (!drawer) return;
    const open = drawer.getAttribute('data-open') !== 'true';
    closeDrawers();
    if (!open) return;
    drawer.setAttribute('data-open', 'true');
    pressed('[data-open-drawer]', 'data-open-drawer', id);
  }

  document.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const b = t.closest('[data-set-view],[data-set-level],[data-toggle],[data-open-drawer],[data-close-drawer],[data-dict-tab]');
    if (b) {
      if (b.hasAttribute('data-set-view')) stay(() => setView(b.getAttribute('data-set-view')));
      else if (b.hasAttribute('data-set-level')) stay(() => setLevel(b.getAttribute('data-set-level')));
      else if (b.hasAttribute('data-toggle')) {
        const key = b.getAttribute('data-toggle') === 'bilingual' ? 'bilingual' : 'termNotes';
        const on = body.dataset[key] !== 'on';
        body.dataset[key] = on ? 'on' : 'off';
        b.setAttribute('aria-pressed', String(on));
      } else if (b.hasAttribute('data-open-drawer')) toggleDrawer(b.getAttribute('data-open-drawer'));
      else if (b.hasAttribute('data-close-drawer')) closeDrawers();
      else {
        const tab = b.getAttribute('data-dict-tab');
        const drawer = b.closest('.mx-drawer');
        if (drawer) drawer.setAttribute('data-tab', tab);
        pressed('[data-dict-tab]', 'data-dict-tab', tab);
      }
      return;
    }
    const a = t.closest('a[href^="#"]');
    if (a) {
      const to = targetOf(a.getAttribute('href'));
      if (to === undefined) return;
      e.preventDefault();
      if (to) flash(to);
      return;
    }
    const row = t.closest('.mx-row');
    if (row && !t.closest('a, button, iframe, summary, input')) openRow(row);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return closeDrawers();
    const t = e.target instanceof Element ? e.target : null;
    if (e.metaKey || e.ctrlKey || e.altKey || (t && t.closest('input, textarea, select, [contenteditable]'))) return;
    if (t && t.classList.contains('mx-row') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return openRow(t);
    }
    const view = e.key.length === 1 ? VIEWS['123'.indexOf(e.key)] : undefined;
    const step = e.key === '[' ? 1 : e.key === ']' ? -1 : 0;
    if (view) stay(() => setView(view));
    else if (step) stay(() => setLevel(LEVELS[Math.max(0, Math.min(LEVELS.length - 1, LEVELS.indexOf(body.dataset.level) + step))]));
    else return;
    e.preventDefault();
  });

  // --- a sentence and its Chinese ---
  const pairs = new Map();
  for (const s of all('.mx-by-page .mx-s[data-pair]')) pairs.set(s.getAttribute('data-pair'), (pairs.get(s.getAttribute('data-pair')) || []).concat(s));
  function light(e, on) {
    const s = e.target instanceof Element ? e.target.closest('.mx-s[data-pair]') : null;
    const both = s && body.dataset.bilingual === 'on' ? pairs.get(s.getAttribute('data-pair')) : null;
    if (both && both.length > 1) both.forEach((x) => x.classList.toggle('mx-sync', on));
  }
  document.addEventListener('mouseover', (e) => light(e, true));
  document.addEventListener('mouseout', (e) => light(e, false));

  // --- search ---
  const search = byId('mx-search');
  const items = all('.mx-part, .mx-row, .mx-by-argument > .mx-parts > .mx-extra, .mx-by-page > .mx-extra, .mx-by-rows > .mx-extra');
  let texts = null;
  /** Its words, with those it has in the other views: the original words of a card are only by the pages. */
  function textOf(el) {
    const ids = el.classList.contains('mx-row') ? (el.dataset.cards || '').split(' ').filter(Boolean) : [el.getAttribute('data-box-id')];
    let text = el.textContent;
    for (const id of ids) {
      for (const p of ['read-', 'card-', 'box-']) {
        const other = byId(p + id);
        if (other && other !== el) text += ' ' + other.textContent;
      }
    }
    return text.toLowerCase();
  }
  if (search) {
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      texts = texts || items.map(textOf);
      items.forEach((el, i) => el.classList.toggle('mx-miss', !!q && !texts[i].includes(q)));
    });
  }
})();`;

/* Cititorul interactiv RUFOR (încărcat la cerere, doar pe rutele #/rufor*). Fără dependențe, fără handler inline. */
(() => {
  'use strict';
  const MARKS = /[̀-ͯ]/g;
  /* normalizare fără diacritice, cu păstrarea lungimii (1:1), ca pozițiile să corespundă textului afișat */
  const prep = s => {
    const o = String(s ?? '').normalize('NFC').replace(MARKS, '');
    let n = o.replace(/[\u0080-￿]/g, c => { const m = c.normalize('NFD')[0]; const l = m.toLowerCase(); return l.length === 1 ? l : m; }).toLowerCase();
    if (n.length !== o.length) n = o;
    return { o, n };
  };
  const pad = p => String(p).padStart(3, '0');
  const ORIG = 'https://asfanufo.ro/index.php/revista-rufor';
  let CATP = null, IDXP = null; const IDX = new Map(), TXT = new Map(), TXP = new Map();
  const UI = { q: '', side: true, tab: 'text', snd: false };
  const LSG = k => { try { return localStorage.getItem(k); } catch { return null; } }, LSS = (k, v) => { try { localStorage.setItem(k, v); } catch { } };
  try { UI.snd = LSG('asfan-rf-snd') === '1'; } catch { }
  const lastGet = id => { try { return +(JSON.parse(LSG('asfan-rf-pg') || '{}')[id]) || 0; } catch { return 0; } };
  const lastSet = (id, p) => { try { const o = JSON.parse(LSG('asfan-rf-pg') || '{}'); o[id] = p; LSS('asfan-rf-pg', JSON.stringify(o)); } catch { } };
  /* ---- text pentru lectură: curățare OCR + detectarea limbii ---- */
  const LET = /\p{L}/gu, nl = s => (s.match(LET) || []).length;
  const WORDS = {
    ro: 'si sau care este sunt pentru din cu mai nu ca au fost acest aceasta aceste lui ale unui dar prin cand dupa intr cel cea ce se la pe un o in de a fi am va dupa iar fara intre despre',
    en: 'the and of to is was that with for as are this from by on it which have has been were their they not but or an at be had its there when who one into',
    fr: 'le les des du et est une un que qui dans pour sur au aux par avec sont ete ce cette pas plus ses son il elle nous vous ont leur mais ou comme aussi tres ces'
  };
  const WS = {}; for (const k in WORDS) WS[k] = new Set(WORDS[k].split(' '));
  const clean = raw => {
    let t = String(raw || '').replace(/(\p{L})-[ \t]*\r?\n[ \t]*(\p{L})/gu, '$1$2').split(/\r?\n/).map(l => {
      if (nl(l) < 3) return ''; // linii scurte / fără litere
      return l.split(/\s+/).filter(w => { const a = (w.match(/[\p{L}\p{N}]/gu) || []).length; return a * 2 > w.length; }).join(' ');
    }).filter(l => nl(l) >= 3).join('\n');
    t = t.replace(/(\p{L})- (\p{L})/gu, '$1$2').replace(/[ \t]+/g, ' ');
    const L = nl(t), up = (t.match(/\p{Lu}/gu) || []).length; if (L && up / L > 0.7) t = t.toLocaleLowerCase();
    return t.trim();
  };
  const detect = (t, prev) => {
    const w = t.normalize('NFD').replace(MARKS, '').toLowerCase().match(/[a-z]+/g) || []; if (w.length < 12) return prev || 'ro';
    let best = prev || 'ro', bs = 0, sc = {}; for (const k in WS) { let c = 0; for (const x of w) if (WS[k].has(x)) c++; sc[k] = c / w.length; if (sc[k] > bs) { bs = sc[k]; best = k; } }
    return bs < 0.06 ? (prev || 'ro') : best;
  };
  /* sunet de foaie sintetizat (WebAudio), dezactivat implicit */
  let AC = null;
  const rustle = () => {
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume();
      const n = Math.floor(AC.sampleRate * 0.22), buf = AC.createBuffer(1, n, AC.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) { const e = Math.sin(Math.PI * i / n); d[i] = (Math.random() * 2 - 1) * e * e; }
      const src = AC.createBufferSource(); src.buffer = buf; const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.7; f.frequency.setValueAtTime(1800, AC.currentTime); f.frequency.exponentialRampToValueAtTime(5200, AC.currentTime + 0.22);
      const g = AC.createGain(); g.gain.value = 0.07; src.connect(f); f.connect(g); g.connect(AC.destination); src.start();
    } catch { }
  };

  /* ---- încărcarea textelor (partajată cu căutarea globală din search.js, prin window.__rufor.idx) ---- */
  const loadCatalog = BASE => CATP || (CATP = fetch(BASE + 'catalog.json').then(r => { if (!r.ok) throw 0; return r.json(); }).then(c => {
    c.all = []; c.byId = {};
    for (const s of c.series) { s.issues.forEach((it, i) => { it.ser = s; it.i = i; c.all.push(it); c.byId[it.id] = it; }); }
    return c;
  }).catch(e => { CATP = null; throw e; }));
  const FAILED = new Set();
  const getTextB = (BASE, id, signal) => TXP.get(id) || (TXT.has(id) ? Promise.resolve(TXT.get(id)) : (() => {
    const p = fetch(BASE + id + '/text.json', signal ? { signal } : undefined).then(r => { if (!r.ok) throw new Error('http'); return r.json(); }).then(a => {
      const o = [], n = []; (Array.isArray(a) ? a : []).forEach(s => { const x = prep(s); o.push(x.o); n.push(x.n); });
      TXT.set(id, o); IDX.set(id, n); FAILED.delete(id); return o;
    }).catch(e => { TXP.delete(id); if (signal && signal.aborted) throw e; FAILED.add(id); return []; });
    TXP.set(id, p); return p;
  })());
  /* descarcă progresiv toate numerele (6 în paralel); signal îl poate opri; întoarce numărul de eșecuri */
  const loadAll = async (BASE, cat, prog, signal) => {
    const q = cat.all.filter(it => !TXT.has(it.id)), tot = cat.all.length; let done = tot - q.length; if (prog) prog(done, tot);
    await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) { if (signal && signal.aborted) return; const it = q.shift(); try { await getTextB(BASE, it.id, signal); } catch { return; } done++; if (prog) prog(done, tot); } }));
    if (signal && signal.aborted) throw new DOMException('abort', 'AbortError');
    return cat.all.filter(it => FAILED.has(it.id)).length;
  };

  function mount(root, X) {
    const { _, esc, cfg } = X, _n = X._n || _; // _n: fără oglindirea săgeților (cititorul are aspect LTR forțat)
    const BASE = (cfg.localBase ? cfg.localBase + '/' : '/') + 'media/rufor/';
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cleanups = []; let dead = false; const timers = [];
    const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); cleanups.push(() => t.removeEventListener(ev, fn, o)); };
    const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
    const titleOf = it => { const m = /^RUFOR nr\.\s*(.+)$/.exec(it.title || ''); return m ? _('RUFOR nr. {0}', m[1]) : (it.title || it.id); };
    const serTitle = s => ({ oficiala: _('Seria oficială'), samizdat: _('Seria samizdat') })[s.key] || s.title;
    const loadCat = () => loadCatalog(BASE);
    const getText = id => getTextB(BASE, id);
    const ensureIndex = (cat, prog) => {
      if (!IDXP) IDXP = loadAll(BASE, cat, (a, b) => IDXP && IDXP.prog && IDXP.prog(a, b));
      IDXP.prog = prog; return IDXP;
    };
    const markUp = (raw, terms) => {
      const n = prep(raw).n, r = [];
      for (const t of terms) { let p = n.indexOf(t); while (p >= 0) { r.push([p, p + t.length]); p = n.indexOf(t, p + t.length); } }
      r.sort((a, b) => a[0] - b[0]); const m = [];
      for (const x of r) { const l = m[m.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else m.push(x); }
      let h = '', i = 0; const o = prep(raw).o;
      for (const [a, b] of m) { h += esc(o.slice(i, a)) + '<mark>' + esc(o.slice(a, b)) + '</mark>'; i = b; }
      return h + esc(o.slice(i));
    };
    let token = 0;
    async function runSearch(cat, q, status) {
      const my = ++token, terms = [...new Set(prep(q).n.split(/\s+/).filter(t => t.length > 1))];
      if (!terms.length) return { hits: [], terms, issues: 0, tot: 0 };
      await ensureIndex(cat, (a, b) => { if (my === token && status) status(_('Se încarcă textul… {0}/{1}', a, b)); });
      if (my !== token) return null;
      const hits = []; const iss = new Set(); let tot = 0;
      for (const it of cat.all) {
        const ns = IDX.get(it.id), os = TXT.get(it.id); if (!ns) continue;
        ns.forEach((n, i) => {
          let first = -1, c = 0;
          for (const t of terms) { let p = n.indexOf(t); if (p < 0) return; if (first < 0 || p < first) first = p; while (p >= 0) { c++; p = n.indexOf(t, p + t.length); } }
          const o = os[i], a = Math.max(0, first - 60), b = Math.min(o.length, first + 100);
          hits.push({ id: it.id, page: i + 1, n: c, a, b, o }); iss.add(it.id); tot += c;
        });
      }
      return { hits, terms, issues: iss.size, tot };
    }
    const snip = (h, terms) => (h.a > 0 ? '…' : '') + markUp(h.o.slice(h.a, h.b).replace(/\s+/g, ' '), terms) + (h.b < h.o.length ? '…' : '');
    const resItem = (cat, h, terms, cur) => {
      const it = cat.byId[h.id];
      return `<li><a href="#/rufor/${h.id}/${h.page}" data-id="${h.id}" data-p="${h.page}"${cur ? ' aria-current="true"' : ''}><span class="rf-rh">${esc(titleOf(it))} · ${esc(_('pagina {0}', h.page))}${h.n > 1 ? ' · ×' + h.n : ''}</span><span class="rf-rs">${snip(h, terms)}</span></a></li>`;
    };
    /* listă de rezultate cu „arată mai multe” */
    function showResults(cat, box, ul, res, cur) {
      const PAGE = 40; let shown = 0; ul.innerHTML = '';
      const more = box.querySelector('.rf-more');
      const step = () => { const part = res.hits.slice(shown, shown + PAGE); ul.insertAdjacentHTML('beforeend', part.map(h => resItem(cat, h, res.terms, cur && cur.id === h.id && cur.page === h.page)).join('')); shown += part.length; if (more) more.hidden = shown >= res.hits.length; };
      step(); if (more) more.onclick = step;
    }

    root.innerHTML = `<p class="muted" role="status">${_('Se încarcă…')}</p>`;
    const [id, pg] = (X.b || '').split('/');
    loadCat().then(cat => { if (dead) return; if (id) { const it = cat.byId[id]; if (it) { if (/^t$/.test(pg || '')) textView(cat, it); else reader(cat, it, parseInt(pg, 10)); } else missing(); } else shelf(cat); })
      .catch(e => { if (e) console.error(e); if (!dead) root.innerHTML = `<p>${_('Arhiva online nu este încă disponibilă.')} <a href="${ORIG}" rel="noopener" target="_blank">${_('Pagina originală')}</a></p>`; });
    const missing = () => { root.innerHTML = `<h1>${_('Numărul nu a fost găsit')}</h1><p><a href="#/rufor">${_('← Toate numerele')}</a></p>`; };

    /* ---------- raftul ---------- */
    function shelf(cat) {
      document.title = _('Revista RUFOR — arhivă online') + ' · ASFAN';
      root.innerHTML = `<div class="rf-shelf"><h1 tabindex="-1">${_('Revista RUFOR — arhivă online')}</h1>
<p class="muted">${_('Numerele revistei RUFOR, scanate pagină cu pagină. Răsfoiește-le ca pe o carte sau caută un cuvânt în tot textul.')}</p>
<form class="rf-sf" role="search"><label for="rfq" class="sr">${_('Caută în tot textul revistei')}</label><input id="rfq" type="search" autocomplete="off" placeholder="${esc(_('Caută în tot textul revistei'))}"><button class="btn" type="submit">${_('Caută')}</button></form>
<p class="rf-st muted" role="status" aria-live="polite"></p>
<section class="rf-rb" hidden aria-label="${esc(_('Rezultatele căutării'))}"><ol class="rf-res"></ol><p><button type="button" class="btn ghost rf-more" hidden>${_('Arată mai multe')}</button></p></section>
${cat.series.map(s => `<section class="rf-ser"><h2 class="sect">${esc(serTitle(s))} <small class="muted">${esc(s.years || '')} · ${esc(_('{0} numere', s.issues.length))}</small></h2><ul class="rf-grid">${s.issues.map(it => `<li class="rf-card"><a class="rf-cover" href="#/rufor/${it.id}" tabindex="-1"><img src="${BASE}${it.id}/p001.webp" loading="lazy" decoding="async" alt="${esc(_('{0}, coperta', titleOf(it)))}"${it.w && it.h ? ` width="${it.w}" height="${it.h}"` : ''}></a><div class="rf-ci"><h3>${esc(titleOf(it))}</h3><p class="muted">${esc(_('{0} pagini', it.pages))}${it.year ? ' · ' + esc(it.year) : ''}</p><a class="btn" href="#/rufor/${it.id}" aria-label="${esc(_('Deschide {0}', titleOf(it)))}">${_('Deschide')}</a></div></li>`).join('')}</ul></section>`).join('')}
<p class="muted"><a href="${ORIG}" rel="noopener" target="_blank">${_('Pagina originală')}</a></p></div>`;
      const q = root.querySelector('#rfq'), st = root.querySelector('.rf-st'), box = root.querySelector('.rf-rb'), ul = root.querySelector('.rf-res');
      const go = async () => {
        UI.q = q.value.trim(); if (!UI.q) { box.hidden = true; st.textContent = ''; token++; return; }
        st.textContent = _('Se caută…'); const r = await runSearch(cat, UI.q, m => { st.textContent = m; });
        if (!r || dead) return;
        if (!r.hits.length) { box.hidden = true; st.textContent = _('Niciun rezultat.'); return; }
        st.textContent = _('{0} pagini în {1} numere', r.hits.length, r.issues); box.hidden = false; showResults(cat, box, ul, r);
      };
      ul.addEventListener('click', e => { if (e.target.closest('a[data-id]')) { UI.side = true; UI.tab = 'text'; } });
      q.value = UI.q; let t = 0; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(go, 350); }); timers.push(t);
      root.querySelector('.rf-sf').addEventListener('submit', e => { e.preventDefault(); clearTimeout(t); go(); });
      if (UI.q) go();
    }

    /* ---------- cititorul ---------- */
    function initRead(lg) {
      const T = window.FANTTS, tb = root.querySelector('#rf-tb');
      if (!(T && T.attach && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') || !tb) return;
      const sel = 'p[lang],h2', blocks = () => [...tb.querySelectorAll(sel)];
      // panou complet: Ascultă / Pauză, paragraf anterior–următor, oprire, voce, viteză
      const ctl = T.attach({ host: tb, scope: tb, lang: lg, blocks, textOf: el => el.textContent });
      if (!ctl) return;
      tb.classList.add('rf-clk');
      // clic pe un paragraf = citește de acolo
      on(tb, 'click', e => { if (e.target.closest('a,button')) return; const el = e.target.closest(sel); if (!el) return; const sl = getSelection && getSelection(); if (sl && String(sl).length) return; ctl.start(el); });
    }
    function textView(cat, it) {
      const $ = q => root.querySelector(q), lang = (cfg.lang || 'ro'), title = titleOf(it), my = ++token;
      const back = `#/rufor/${it.id}`;
      root.innerHTML = `<article class="rf-art"><p><a class="rf-back" href="#/rufor">${_('← Toate numerele')}</a> · <a href="${back}">${_('Vezi paginile scanate')}</a>${it.pdf ? ` · <a href="${esc(it.pdf)}" target="_blank" rel="noopener">${_('Descarcă PDF')}</a>` : ''}</p><h1 tabindex="-1">${esc(title)}</h1><p class="muted" id="rf-tst">${_('Se încarcă…')}</p><div id="rf-tb"></div></article>`;
      const get = u => fetch(u).then(r => r.ok ? r.json() : Promise.reject(new Error(r.status)));
      const base = BASE + it.id + '/';
      Promise.all([get(base + 'read.json'), lang === 'ro' ? null : get(base + 'read.' + lang + '.json').catch(() => null)]).then(([d, tr]) => {
        if (dead || my !== token) return;
        let k = 0, h = '';
        d.pages.forEach((pg, i) => {
          h += `<section class="rf-pg" id="rf-pg-${i + 1}"><a class="rf-pn" href="#/rufor/${it.id}/${i + 1}" aria-label="${esc(_('Pagina {0} în paginile scanate', i + 1))}">${_('pag. {0}', i + 1)}</a>`;
          for (const x of pg) {
            if (Array.isArray(x) && x[0] === 'i') { h += `<figure class="rf-fig"><img loading="lazy" decoding="async" src="${esc(base + 'img/' + x[1])}" width="${x[2]}" height="${x[3]}" alt=""></figure>`; continue; }
            const hd = Array.isArray(x), raw = hd ? x[1] : x, t = (tr && tr.t && tr.t[k] != null) ? tr.t[k] : raw; k++;
            h += hd ? `<h2>${esc(t)}</h2>` : `<p lang="${tr && tr.t ? lang : 'ro'}">${esc(t)}</p>`;
          }
          h += '</section>';
        });
        $('#rf-tb').innerHTML = h;
        initRead(tr && tr.t ? lang : 'ro');
        $('#rf-tst').textContent = (lang !== 'ro' && !(tr && tr.t)) ? _('Textul acestui număr nu este încă tradus; se afișează în română.') : _('Text recunoscut automat (OCR) din scanări; pot exista erori. Paginile scanate rămân varianta de referință.');
      }).catch(() => { const e = $('#rf-tst'); if (e) e.textContent = _('Versiunea text nu este încă disponibilă pentru acest număr.'); });
    }
    function reader(cat, it, startPage) {
      const GR = `<div class="rf-grab"><span class="rf-hd" aria-hidden="true"></span><button type="button" class="rf-b rf-x" data-a="x" aria-label="${esc(_('Închide panoul'))}">✕</button></div>`;
      const N = it.pages || 1, title = titleOf(it), ratio = (it.w && it.h) ? it.w / it.h : 0.71;
      const ser = it.ser.issues, prevIt = ser[it.i - 1], nextIt = ser[it.i + 1];
      const pdf = it.pdf || ORIG;
      let page = Math.min(N, Math.max(1, startPage || 1)), si = 0, two = false, spreads = [], z = 1, px = 0, py = 0, busy = null, sw = 300, sh = 420;
      root.innerHTML = `<div class="rf" id="rf" dir="ltr" role="region" aria-label="${esc(_('Cititor: {0}', title))}">
<div class="rf-bar"><a class="rf-back" href="#/rufor">${_n('← Toate numerele')}</a><a class="rf-back rf-rt" href="#/rufor/${it.id}/t">${_('Versiune text')}</a><h1 class="rf-title" tabindex="-1">${esc(title)}</h1><button type="button" class="rf-b rf-mb" data-a="lnk" aria-expanded="false" aria-controls="rf-links" aria-label="${esc(_('Legăturile numărului'))}">⋯</button><span class="rf-links" id="rf-links">${GR}${prevIt ? `<a class="rf-lk" href="#/rufor/${prevIt.id}" rel="prev">${_('‹ Numărul anterior')}</a>` : `<span class="rf-lk off" aria-disabled="true">${_('‹ Numărul anterior')}</span>`}${nextIt ? `<a class="rf-lk" href="#/rufor/${nextIt.id}" rel="next">${_('Numărul următor ›')}</a>` : `<span class="rf-lk off" aria-disabled="true">${_('Numărul următor ›')}</span>`}<a class="rf-lk" href="${esc(pdf)}" rel="noopener" target="_blank">${_('Descarcă PDF')}</a><a class="rf-lk" href="${ORIG}" rel="noopener" target="_blank">${_('Pagina originală')}</a></span></div>
<div class="rf-tools" role="toolbar" aria-label="${esc(_('Unelte cititor'))}">
<button type="button" class="rf-b nv" data-a="prev" aria-label="${esc(_('Pagina anterioară'))}">‹</button><span class="rf-ind" aria-live="polite"></span><button type="button" class="rf-b nv" data-a="next" aria-label="${esc(_('Pagina următoare'))}">›</button>
<span class="rf-sp"></span>
<span class="rf-zg"><button type="button" class="rf-b" data-a="zout" aria-label="${esc(_('Micșorează'))}">−</button><span class="rf-zv" aria-hidden="true">100%</span><button type="button" class="rf-b" data-a="zin" aria-label="${esc(_('Mărește'))}">+</button></span><a class="rf-hint" href="${esc(pdf)}" rel="noopener" target="_blank" hidden>${_('Pentru rezoluție maximă: Descarcă PDF')}</a>
<button type="button" class="rf-b" data-a="listen" aria-pressed="false" aria-controls="rf-tts" hidden><i class="rf-i k" aria-hidden="true">🔊</i> <span class="rf-l">${_('Ascultă')}</span></button>
<button type="button" class="rf-b" data-a="thumbs" aria-pressed="false" aria-controls="rf-strip" hidden><i class="rf-i" aria-hidden="true">▦</i><span class="rf-l">${_('Miniaturi')}</span></button>
<button type="button" class="rf-b" data-a="search" aria-expanded="false" aria-controls="rf-side"><i class="rf-i" aria-hidden="true">⌕</i><span class="rf-l">${_('Căutare')}</span></button>
<button type="button" class="rf-b" data-a="text" aria-expanded="false" aria-controls="rf-side"><i class="rf-i" aria-hidden="true">Aa</i><span class="rf-l">${_('Text')}</span></button>
<button type="button" class="rf-b rf-mb" data-a="more" aria-expanded="false" aria-controls="rf-extra"><i class="rf-i" aria-hidden="true">⋯</i><span class="rf-l">${_('Mai mult')}</span></button>
<div class="rf-extra" id="rf-extra">${GR}<form class="rf-go"><label class="sr" for="rf-gi">${_('Mergi la pagina…')}</label><input id="rf-gi" type="number" min="1" max="${N}" inputmode="numeric" placeholder="${esc(_('Mergi la pagina…'))}"><button type="submit" class="rf-b">${_('Mergi')}</button></form>
<button type="button" class="rf-b" data-a="ov" aria-expanded="false" aria-controls="rf-ov" hidden><i class="rf-i" aria-hidden="true">▦</i><span class="rf-l">${_('Prezentare generală')}</span></button>
<button type="button" class="rf-b" data-a="snd" aria-pressed="false" aria-label="${esc(_('Sunet de foaie'))}" title="${esc(_('Sunet de foaie'))}"><i class="rf-i k" aria-hidden="true">♪</i><span class="rf-l mo">${_('Sunet de foaie')}</span></button>
<button type="button" class="rf-b" data-a="fs" aria-pressed="false"><i class="rf-i" aria-hidden="true">⛶</i><span class="rf-l">${_('Ecran complet')}</span></button></div></div>
<p class="rf-cont" hidden></p>
<div class="tts rf-tts" id="rf-tts" role="group" aria-label="${esc(_('Lectură audio'))}" hidden><button type="button" class="tts-play" aria-pressed="false">▶ <span>${_('Ascultă')}</span></button><button type="button" class="tts-prev" aria-label="${esc(_('Pagina anterioară'))}">⏮</button><button type="button" class="tts-next" aria-label="${esc(_('Pagina următoare'))}">⏭</button><button type="button" class="tts-stop" aria-label="${esc(_('Oprește lectura'))}">⏹</button><button type="button" class="rf-tgl" aria-expanded="false" aria-label="${esc(_('Voce și viteză'))}">⚙</button><label><span class="sr">${_('Voce')}</span><select class="tts-voice"></select></label><label><span class="sr">${_('Viteză')}</span><select class="tts-rate">${[.8, .9, 1, 1.1, 1.25, 1.5].map(r => `<option value="${r}"${r === 1 ? ' selected' : ''}>${r}×</option>`).join('')}</select></label><span class="rf-tl muted" aria-live="polite"></span><p class="tts-st muted" aria-live="polite"></p>${it.ocr ? `<p class="rf-ocr muted">${esc(_('Textul provine din OCR și poate conține erori; citirea poate fi imperfectă.'))}</p>` : ''}</div>
<div class="rf-main"><div class="rf-stage" tabindex="0" aria-label="${esc(_('Paginile revistei; săgețile stânga și dreapta întorc pagina'))}"><div class="rf-zoom"><div class="rf-persp"><div class="rf-book"><div class="rf-slot l"></div><div class="rf-slot r"></div></div></div></div>
<button type="button" class="rf-edge l" data-a="prev" aria-label="${esc(_('Pagina anterioară'))}"><span aria-hidden="true">‹</span></button><button type="button" class="rf-edge r" data-a="next" aria-label="${esc(_('Pagina următoare'))}"><span aria-hidden="true">›</span></button></div>
<div class="rf-ov" id="rf-ov" role="dialog" aria-label="${esc(_('Prezentare generală'))}" hidden></div>
<aside class="rf-side" id="rf-side" aria-label="${esc(_('Căutare și text'))}" hidden>${GR}<div class="rf-tabs" role="group"><button type="button" class="rf-b" data-t="search">${_('Căutare')}</button><button type="button" class="rf-b" data-t="text">${_('Text')}</button></div>
<div class="rf-pan" data-p="search"><form class="rf-sf" role="search"><label class="sr" for="rf-q">${_('Caută în tot textul revistei')}</label><input id="rf-q" type="search" autocomplete="off" placeholder="${esc(_('Caută în tot textul revistei'))}"><button type="submit" class="rf-b">${_('Caută')}</button></form><p class="rf-st muted" role="status" aria-live="polite"></p><ol class="rf-res"></ol><p><button type="button" class="btn ghost rf-more" hidden>${_('Arată mai multe')}</button></p></div>
<div class="rf-pan" data-p="text" hidden><p class="muted rf-tn"></p><div class="rf-txt" tabindex="0" lang="ro"></div></div></aside></div><nav class="rf-strip" id="rf-strip" aria-label="${esc(_('Miniaturi'))}" hidden>${GR}<div class="rf-sl"></div></nav><div class="rf-scrim" hidden></div></div>`;
      const $ = s => root.querySelector(s), rf = $('#rf'), stage = $('.rf-stage'), zoomEl = $('.rf-zoom'), book = $('.rf-book'), L = $('.rf-slot.l'), R = $('.rf-slot.r');
      const ind = $('.rf-ind'), gi = $('#rf-gi'), zv = $('.rf-zv'), side = $('#rf-side'), tools = $('.rf-tools'), bar = $('.rf-bar'), scrim = $('.rf-scrim'), hint = $('.rf-hint');
      const cmq = matchMedia('(max-width:899px),(pointer:coarse)'), cs = () => rf.classList.contains('m'), html = document.documentElement;
      let fw = false, vo = false; rf.classList.toggle('m', cmq.matches); if (cmq.matches) UI.side = false;
      const conn = navigator.connection || {}, slow = !!(conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''));
      document.title = title + ' · ASFAN';
      const sizeOf = p => { const s = it.sizes; if (!s) return null; const v = Array.isArray(s) ? (s[p - 1] ?? s[p]) : (s[p] ?? s[String(p)]); if (!v) return null; return Array.isArray(v) ? v : (v.w ? [v.w, v.h] : null); };
      const alt = p => _('{0}, pagina {1}', title, p);
      const src = p => BASE + it.id + '/p' + pad(p) + '.webp';
      const mkImg = (p, hidden) => { const im = new Image(); im.alt = hidden ? '' : alt(p); im.decoding = 'async'; im.draggable = false; im.dataset.p = p; im.src = src(p); const s = sizeOf(p); if (s) { im.width = s[0]; im.height = s[1]; } im.addEventListener('error', () => { im.replaceWith(Object.assign(document.createElement('span'), { className: 'rf-err', textContent: _('Pagina nu a putut fi încărcată.') })); }); return im; };
      const drop = el => el.querySelectorAll('img').forEach(i => { if (!i.complete) i.removeAttribute('src'); });
      const fill = (el, p, hidden) => { drop(el); el.textContent = ''; el.classList.toggle('empty', !p); if (p) el.append(mkImg(p, hidden)); };
      /* perechi de pagini: copertă singură, apoi 2-3, 4-5 …; pe mobil o pagină */
      const build = () => { spreads = []; if (two) { spreads.push({ l: null, r: 1 }); for (let p = 2; p <= N; p += 2) spreads.push({ l: p, r: p + 1 <= N ? p + 1 : null }); } else for (let p = 1; p <= N; p++) spreads.push({ l: null, r: p }); };
      const spreadOf = p => two ? (p === 1 ? 0 : Math.min(spreads.length - 1, Math.floor(p / 2))) : p - 1;
      const shiftOf = sp => two ? (!sp.l ? -sw / 2 : !sp.r ? sw / 2 : 0) : 0;
      const paint = sp => { fill(L, sp.l); fill(R, sp.r); book.style.transform = `translateX(${shiftOf(sp)}px)`; book.classList.toggle('both', !!(sp.l && sp.r)); };
      const prim = sp => sp.l || sp.r;

      const topPy = () => fw ? Math.max(0, (sh - stage.clientHeight) / 2) : 0;
      const zmax = () => Math.max(1.5, Math.min(4, 2400 / sw));
      const layout = () => {
        const m = cmq.matches; rf.classList.toggle('m', m); html.classList.toggle('rf-lock', m);
        const cw = stage.clientWidth, ch = stage.clientHeight; if (!cw || !ch) return;
        let nt, f = false;
        if (!m) { nt = innerWidth >= 900; sh = Math.max(140, Math.min(ch - 12, (cw - 12) / (nt ? 2 : 1) / ratio)); sw = sh * ratio; }
        else {
          const land = cw > ch, h2 = Math.min(ch, cw / 2 / ratio), h1 = Math.min(ch, cw / ratio);
          if (land && h2 * ratio >= 300) { nt = true; sh = h2; }
          else if (land && h1 * ratio < 300) { nt = false; f = true; sh = cw / ratio; }
          else { nt = false; sh = h1; }
          sw = sh * ratio;
        }
        rf.style.setProperty('--rf-bb', tools.offsetHeight + 'px'); rf.style.setProperty('--rf-tb', Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) + 'px');
        book.style.setProperty('--sw', sw + 'px'); book.style.setProperty('--sh', sh + 'px'); book.classList.toggle('two', nt); book.classList.toggle('one', !nt);
        const fc = f !== fw; fw = f;
        if (nt !== two || !spreads.length) { two = nt; build(); si = spreadOf(page); if (busy) busy.fin(); paint(spreads[si]); ui(); } else book.style.transform = `translateX(${shiftOf(spreads[si])}px)`;
        if (fc) { px = 0; py = topPy(); }
        clampPan(); applyZoom(); scrimSync();
      };
      const rq = () => { cancelAnimationFrame(rq.i); rq.i = requestAnimationFrame(layout); };
      const vvSync = () => { const v = window.visualViewport; if (v) { rf.style.setProperty('--vvh', Math.round(v.height) + 'px'); rf.style.setProperty('--vvt', Math.round(v.offsetTop) + 'px'); } };
      const PRE = new Map(); let pt = 0;
      const pre = p => { if (p < 1 || p > N || PRE.has(p)) return; const im = new Image(); im.decoding = 'async'; im.fetchPriority = 'low'; im.src = src(p); PRE.set(p, im); };
      /* vecini ±2 pagini; încărcările în curs din afara ferestrei sunt anulate */
      const preload = () => { clearTimeout(pt); pt = later(() => { const sp = spreads[si]; if (!sp) return; const W = slow ? 1 : 2, a = (sp.l || sp.r) - W, b = (sp.r || sp.l) + W, keep = new Set();
        for (let q = a; q <= b; q++) keep.add(q); for (const [q, im] of PRE) if (!keep.has(q) && !im.complete) { im.removeAttribute('src'); PRE.delete(q); }
        (W > 1 ? [b - 1, a + 1, b, a] : [b, a]).forEach(pre); }, 350); };
      const lang = () => { const h = location.hash; root.ownerDocument.querySelectorAll('.langs a').forEach(a => { a.href = a.getAttribute('href').replace(/#.*$/, '') + h; }); };
      const ui = () => {
        const sp = spreads[si]; page = prim(sp);
        ind.textContent = sp.l && sp.r ? _('paginile {0}–{1} din {2}', sp.l, sp.r, N) : _('pagina {0} din {1}', page, N);
        gi.value = ''; gi.placeholder = _('Mergi la pagina…');
        rf.querySelectorAll('[data-a=prev]').forEach(b => b.disabled = si <= 0); rf.querySelectorAll('[data-a=next]').forEach(b => b.disabled = si >= spreads.length - 1);
        const h = `#/rufor/${it.id}/${page}`; if (location.hash !== h) history.replaceState(null, '', h); lang();
        preload(); refreshSide(); if (!hold) lastSet(it.id, page); strip(); hl(); if (inSp(rd.p)) rd.nav = false; else if (rd.on && !rd.nav && rd.restart) rd.restart();
      };
      let hold = false;
      const inSp = p => { const sp = spreads[si]; return sp && (sp.l === p || sp.r === p); };
      /* întoarcerea paginii (CSS 3D) */
      const DUR = 600;
      function flip(target) {
        const dir = target > si ? 1 : -1, cur = spreads[si], nxt = spreads[target];
        if (busy) busy.fin();
        if (UI.snd) rustle();
        if (reduced()) { si = target; paint(nxt); ui(); return; }
        const leaf = document.createElement('div'); leaf.className = 'rf-leaf'; const f = document.createElement('div'), b = document.createElement('div'); f.className = 'rf-face f'; b.className = 'rf-face b'; leaf.append(f, b);
        let a0, a1, o;
        if (two) {
          if (dir > 0) { fill(f, cur.r, true); fill(b, nxt.l, true); leaf.style.left = sw + 'px'; o = 'left'; a0 = 0; a1 = -180; fill(R, nxt.r); }
          else { fill(f, cur.l, true); fill(b, nxt.r, true); leaf.style.left = '0px'; o = 'right'; a0 = 0; a1 = 180; fill(L, nxt.l); }
        } else {
          leaf.style.left = '0px'; o = 'left';
          if (dir > 0) { fill(f, cur.r, true); fill(b, null); a0 = 0; a1 = -180; fill(R, nxt.r); }
          else { fill(f, nxt.r, true); fill(b, null); a0 = -180; a1 = 0; }
        }
        leaf.style.transformOrigin = o + ' center'; leaf.style.transform = `rotateY(${a0}deg)`; book.append(leaf);
        book.style.transform = `translateX(${shiftOf(nxt)}px)`; book.classList.remove('both');
        let fin = () => { clearTimeout(tm); leaf.remove(); busy = null; si = target; paint(nxt); ui(); };
        const tm = setTimeout(() => busy && busy.fin(), DUR + 120); timers.push(tm);
        busy = { fin: () => fin() };
        leaf.getBoundingClientRect();
        leaf.style.transition = `transform ${DUR}ms cubic-bezier(.45,.05,.25,1)`; leaf.style.transform = `rotateY(${a1}deg)`;
        leaf.addEventListener('transitionend', e => { if (e.target === leaf && busy) busy.fin(); });
      }
      const goSpread = t => { t = Math.max(0, Math.min(spreads.length - 1, t)); if (t === si) return; hold = false; contBox.hidden = true; (z > 1 || fw) && (px = 0, py = topPy(), applyZoom()); if (Math.abs(t - si) === 1) flip(t); else { if (busy) busy.fin(); si = t; paint(spreads[si]); ui(); } };
      const step = d => goSpread(si + d);
      const goPage = p => { p = Math.max(1, Math.min(N, p | 0)); const t = spreadOf(p); if (t === si) { page = p; return; } goSpread(t); };
      /* zoom și mutare */
      const clampPan = () => { const mg = cs() ? 0 : 30, bw = sw * (two ? 2 : 1) * z, bh = sh * z, mx = Math.max(0, (bw - stage.clientWidth) / 2 + mg), my = Math.max(0, (bh - stage.clientHeight) / 2 + mg); px = Math.max(-mx, Math.min(mx, px)); py = Math.max(-my, Math.min(my, py)); };
      const vOver = () => sh * z > stage.clientHeight + 2;
      const applyZoom = () => { zoomEl.style.transform = z === 1 && !px && !py ? '' : `translate(${px}px,${py}px) scale(${z})`; const zd = z > 1.001; stage.classList.toggle('zoomed', zd); stage.classList.toggle('pa', zd || vOver()); stage.classList.toggle('hi', z > 1.6); hint.hidden = z <= 1.6; zv.textContent = Math.round(z * 100) + '%'; };
      const zoomTo = (nz, cx = 0, cy = 0) => { nz = Math.max(1, Math.min(zmax(), nz)); const k = nz / z; px = cx - (cx - px) * k; py = cy - (cy - py) * k; z = nz; if (z === 1) { px = 0; py = topPy(); } clampPan(); applyZoom(); };
      const rel = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
      on(stage, 'wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); const [x, y] = rel(e); zoomTo(z * Math.exp(-e.deltaY * 0.0025), x, y); }, { passive: false });
      let lastT = 'mouse';
      on(stage, 'dblclick', e => { if (lastT !== 'mouse' || e.target.closest('button')) return; const [x, y] = rel(e); z > 1 ? zoomTo(1) : zoomTo(2.5, x, y); });
      const PT = new Map(); let G = null, tapP = null, tapT = 0, fl = 0;
      const dist = () => { const [a, b] = [...PT.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
      const mid = () => { const [a, b] = [...PT.values()]; return rel({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 }); };
      const begin = (p, m) => { const t = performance.now(); G = { m, x: p.x, y: p.y, px, py, t, lx: p.x, ly: p.y, lt: t, vx: 0, vy: 0 }; };
      const fling = (vx, vy) => { cancelAnimationFrame(fl); if (reduced()) return; let l = performance.now(); const f = t => { const d = Math.min(40, t - l); l = t; const ox = px, oy = py; px += vx * d; py += vy * d; clampPan(); applyZoom(); const k = Math.pow(0.94, d / 16); vx *= k; vy *= k; if ((Math.abs(vx) > 0.02 || Math.abs(vy) > 0.02) && (px !== ox || py !== oy)) fl = requestAnimationFrame(f); }; fl = requestAnimationFrame(f); };
      const tap = e => {
        const n = performance.now();
        if (tapP && n - tapP.t < 300 && Math.hypot(e.clientX - tapP.x, e.clientY - tapP.y) < 40) { clearTimeout(tapT); tapP = null; const [x, y] = rel(e); z > 1.001 ? zoomTo(1) : zoomTo(Math.min(2.5, zmax()), x, y); return; }
        tapP = { t: n, x: e.clientX, y: e.clientY }; clearTimeout(tapT); tapT = later(() => { tapP = null; if (cs()) { rf.classList.toggle('nc'); later(layout, 30); } }, 300);
      };
      on(stage, 'pointerdown', e => {
        if (e.target.closest('button,a,input') || (e.pointerType === 'mouse' && e.button !== 0)) return; lastT = e.pointerType; cancelAnimationFrame(fl);
        PT.set(e.pointerId, { x: e.clientX, y: e.clientY }); try { stage.setPointerCapture(e.pointerId); } catch { }
        if (PT.size === 1) begin(PT.get(e.pointerId), ''); else if (PT.size === 2) { clearTimeout(tapT); tapP = null; const c = mid(); G = { m: 'pinch', d0: dist() || 1, z0: z, px0: px, py0: py, cx0: c[0], cy0: c[1] }; }
      });
      on(stage, 'pointermove', e => {
        const p = PT.get(e.pointerId); if (!p) return; p.x = e.clientX; p.y = e.clientY; if (!G) return;
        if (G.m === 'pinch') { if (PT.size < 2) return; const nz = Math.max(1, Math.min(zmax() * 1.15, G.z0 * dist() / G.d0)), c = mid(), k = nz / G.z0; px = c[0] - (G.cx0 - G.px0) * k; py = c[1] - (G.cy0 - G.py0) * k; z = nz; clampPan(); applyZoom(); return; }
        const dx = e.clientX - G.x, dy = e.clientY - G.y;
        if (!G.m && Math.hypot(dx, dy) > 8) G.m = z > 1.001 ? 'pan' : Math.abs(dx) > 1.2 * Math.abs(dy) ? 'swipe' : vOver() ? 'pan' : 'v';
        if (G.m === 'pan') { const n = performance.now(), d = Math.max(1, n - G.lt); G.vx = 0.7 * (e.clientX - G.lx) / d + 0.3 * G.vx; G.vy = 0.7 * (e.clientY - G.ly) / d + 0.3 * G.vy; G.lx = e.clientX; G.ly = e.clientY; G.lt = n; px = G.px + dx; py = G.py + dy; clampPan(); applyZoom(); }
      });
      const pend = e => {
        const p = PT.get(e.pointerId); if (!p) return; PT.delete(e.pointerId); const g = G; if (!g) return;
        if (g.m === 'pinch') { if (PT.size < 2) { if (z < 1.03) { z = 1; px = 0; py = topPy(); applyZoom(); } const r = [...PT.values()][0]; r ? begin(r, z > 1.001 ? 'pan' : 'x') : (G = null); } return; }
        G = null; if (e.type === 'pointercancel') return;
        const dx = e.clientX - g.x, dy = e.clientY - g.y, dt = performance.now() - g.t;
        if (g.m === 'swipe') { if (Math.abs(dx) > 45 || (Math.abs(dx) > 28 && Math.abs(dx) / dt > 0.45)) step(dx < 0 ? 1 : -1); }
        else if (g.m === 'pan') { if (performance.now() - g.lt < 80 && (Math.abs(g.vx) > 0.15 || Math.abs(g.vy) > 0.15)) fling(g.vx, g.vy); }
        else if (!g.m && e.pointerType !== 'mouse' && dt < 350) tap(e);
      };
      on(stage, 'pointerup', pend); on(stage, 'pointercancel', pend);
      on(stage, 'dragstart', e => e.preventDefault());
      /* butoane */
      const fsOk = !!(document.fullscreenEnabled && rf.requestFullscreen), fsb = $('[data-a=fs]'); if (!fsOk) fsb.hidden = true;
      /* panouri „bottom sheet” pe mobil: unul singur deschis; glisare în jos / buton / Esc / atingere în afară închid */
      const scrimSync = () => { const o = cs() && (UI.side || !strip$.hidden || !!rf.dataset.sheet); scrim.hidden = !o; rf.classList.toggle('sh', o); rf.querySelectorAll('[data-a=lnk],[data-a=more]').forEach(b => b.setAttribute('aria-expanded', rf.dataset.sheet === (b.dataset.a === 'lnk' ? 'links' : 'more'))); };
      const closeAll = () => { rf.dataset.sheet = ''; if (UI.side) sideOpen(false); if (!strip$.hidden) setStrip(false); scrimSync(); };
      const tgSheet = n => { const w = rf.dataset.sheet === n; closeAll(); rf.dataset.sheet = w ? '' : n; scrimSync(); };
      on(scrim, 'click', closeAll);
      on(rf, 'pointerdown', e => {
        const g = e.target.closest('.rf-grab'); if (!g || e.target.closest('button')) return; const sh = g.parentElement, y0 = e.clientY, t0 = performance.now(); let dy = 0; try { g.setPointerCapture(e.pointerId); } catch { }
        const mv = v => { dy = Math.max(0, v.clientY - y0); sh.style.transition = 'none'; sh.style.transform = `translateY(${dy}px)`; };
        const up = () => { g.removeEventListener('pointermove', mv); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); sh.style.transition = ''; sh.style.transform = ''; if (dy > 70 || dy / (performance.now() - t0) > 0.5) closeAll(); };
        g.addEventListener('pointermove', mv); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
      });
      const sideTab = t => { UI.tab = t; side.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t)); side.querySelectorAll('.rf-pan').forEach(p => p.hidden = p.dataset.p !== t); rf.querySelectorAll('.rf-tools [data-a=search],.rf-tools [data-a=text]').forEach(b => b.setAttribute('aria-expanded', UI.side && b.dataset.a === t)); if (t === 'text') showText(); };
      const sideOpen = (open, t) => { if (open && cs()) { rf.dataset.sheet = ''; if (!strip$.hidden) setStrip(false); } UI.side = open; side.hidden = !open; rf.classList.toggle('side', open); if (open) sideTab(t || UI.tab); else rf.querySelectorAll('.rf-tools [data-a=search],.rf-tools [data-a=text]').forEach(b => b.setAttribute('aria-expanded', 'false')); scrimSync(); later(layout, 30); };
      on(rf, 'click', e => {
        const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
        ({ prev: () => step(-1), next: () => step(1), zin: () => zoomTo(z * 1.4), zout: () => zoomTo(z / 1.4),
          fs: () => closeAll() || document.fullscreenElement ? document.exitFullscreen() : rf.requestFullscreen().catch(() => { }),
          thumbs: () => setStrip(strip$.hidden), ov: () => { closeAll(); ov.hidden ? openOv() : closeOv(); }, x: closeAll, lnk: () => tgSheet('links'), more: () => tgSheet('more'),
          snd: () => { UI.snd = !UI.snd; LSS('asfan-rf-snd', UI.snd ? '1' : '0'); sbtn.setAttribute('aria-pressed', UI.snd); if (UI.snd) rustle(); }, listen: () => {},
          search: () => sideOpen(!(UI.side && UI.tab === 'search'), 'search'), text: () => sideOpen(!(UI.side && UI.tab === 'text'), 'text') })[b.dataset.a]();
      });
      on(side, 'click', e => { const t = e.target.closest('[data-t]'); if (t) sideTab(t.dataset.t); });
      on(document, 'keydown', e => { if (e.key === 'Escape' && cs() && !e.defaultPrevented && ov.hidden && !scrim.hidden) { e.preventDefault(); closeAll(); } });
      on(rf, 'click', e => { if (e.target.closest('.rf-links a')) { rf.dataset.sheet = ''; scrimSync(); } const t = e.target.closest('.rf-tgl'); if (t) { const o = tp.classList.toggle('mo'); t.setAttribute('aria-expanded', o); } });
      on(document, 'fullscreenchange', () => { const f = document.fullscreenElement === rf; fsb.setAttribute('aria-pressed', f); fsb.textContent = f ? _('Ieși din ecran complet') : _('Ecran complet'); later(layout, 60); });
      on($('.rf-go'), 'submit', e => { e.preventDefault(); const v = parseInt(gi.value, 10); if (v) { goPage(v); closeAll(); } });
      on(document, 'keydown', e => {
        if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || e.target.closest('input,textarea,select,[contenteditable]') || !ov.hidden) return;
        const k = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), Home: () => goSpread(0), End: () => goSpread(spreads.length - 1), '+': () => zoomTo(z * 1.4), '=': () => zoomTo(z * 1.4), '-': () => zoomTo(z / 1.4), 0: () => zoomTo(1) }[e.key];
        if (k) { e.preventDefault(); k(); }
      });
      if (window.ResizeObserver) { const ro = new ResizeObserver(() => layout()); ro.observe(stage); cleanups.push(() => ro.disconnect()); } else on(window, 'resize', layout);
      vvSync(); on(window, 'resize', () => { vvSync(); rq(); }); on(window, 'orientationchange', () => { vvSync(); rq(); later(() => { vvSync(); rq(); }, 300); });
      if (window.visualViewport) { on(visualViewport, 'resize', () => { vvSync(); rq(); }); on(visualViewport, 'scroll', vvSync); }
      on(cmq, 'change', rq); cleanups.push(() => html.classList.remove('rf-lock'));
      cleanups.push(() => { if (document.fullscreenElement === rf) document.exitFullscreen().catch(() => { }); });
      /* bara laterală: căutare + text */
      const qIn = $('#rf-q'), sst = side.querySelector('.rf-st'), sbox = side.querySelector('[data-p=search]'), sul = side.querySelector('.rf-res'); let lastRes = null;
      const refreshSide = () => { if (!UI.side) return; if (UI.tab === 'text') showText(); else if (lastRes) sul.querySelectorAll('a').forEach(a => a.toggleAttribute('aria-current', a.dataset.id === it.id && +a.dataset.p === page || (!!spreads[si].l && a.dataset.id === it.id && +a.dataset.p === spreads[si].r))); };
      const doSearch = async () => {
        UI.q = qIn.value.trim(); if (!UI.q) { lastRes = null; sul.innerHTML = ''; sst.textContent = ''; sbox.querySelector('.rf-more').hidden = true; token++; refreshText(); return; }
        sst.textContent = _('Se caută…'); const r = await runSearch(cat, UI.q, m => { sst.textContent = m; }); if (!r || dead) return;
        lastRes = r; sst.textContent = r.hits.length ? _('{0} pagini în {1} numere', r.hits.length, r.issues) : _('Niciun rezultat.');
        showResults(cat, sbox, sul, r, { id: it.id, page }); refreshText();
      };
      let st = 0; qIn.value = UI.q; on(qIn, 'input', () => { clearTimeout(st); st = setTimeout(doSearch, 350); });
      on(sbox.querySelector('form'), 'submit', e => { e.preventDefault(); clearTimeout(st); doSearch(); });
      on(sul, 'click', e => { const a = e.target.closest('a[data-id]'); if (a && a.dataset.id !== it.id) { UI.side = true; UI.tab = 'text'; } if (!a || a.dataset.id !== it.id || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); goPage(+a.dataset.p); UI.tab = 'text'; sideOpen(true, 'text'); });
      const txtBox = side.querySelector('.rf-txt'), tnote = side.querySelector('.rf-tn');
      const terms = () => [...new Set(prep(UI.q).n.split(/\s+/).filter(t => t.length > 1))];
      let tk = 0; const refreshText = () => { if (UI.side && UI.tab === 'text') showText(); };
      async function showText() {
        const my = ++tk; txtBox.textContent = _('Se încarcă…'); const arr = await getText(it.id); if (my !== tk || dead) return;
        const sp = spreads[si], ts = UI.q ? terms() : [], ps = [sp.l, sp.r].filter(Boolean);
        tnote.textContent = it.ocr ? _('Text recunoscut automat (OCR); poate conține erori.') : '';
        txtBox.innerHTML = ps.map(p => { const t = (arr[p - 1] || '').trim(); return `<h3>${esc(_('pagina {0}', p))}</h3><div class="rf-pre" data-pg="${p}">${t ? (ts.length ? markUp(t, ts) : esc(t)) : `<span class="muted">${esc(_('Nu există text pentru această pagină.'))}</span>`}</div>`; }).join('');
        hl(); const mk = txtBox.querySelector('mark'); if (mk) mk.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
      }

      /* ---------- miniaturi, prezentare generală ---------- */
      const strip$ = $('#rf-strip'), ov = $('#rf-ov'), contBox = $('.rf-cont'), tbtn = $('[data-a=thumbs]'), obtn = $('[data-a=ov]'), sbtn = $('[data-a=snd]');
      const tsrc = p => BASE + it.id + '/t' + pad(p) + '.webp';
      const lbl = p => p === 1 ? _('Copertă') : p === N && N > 2 ? _('Contracopertă') : p;
      const thumb = p => `<button type="button" class="rf-t" data-p="${p}" aria-label="${esc(_('pagina {0}', p))}"><img loading="lazy" decoding="async" src="${tsrc(p)}" width="${it.tw || 150}" height="${it.th || Math.round(150 / ratio)}" alt=""><span>${esc(lbl(p))}</span></button>`;
      const hasT = () => it.thumbs === true;
      let sbuilt = false, lastStrip = '';
      const strip = () => {
        if (!hasT() || strip$.hidden || !spreads[si]) return;
        if (!sbuilt) { sbuilt = true; strip$.querySelector('.rf-sl').innerHTML = Array.from({ length: N }, (_x, i) => thumb(i + 1)).join(''); }
        const sp = spreads[si]; let first = null;
        strip$.querySelectorAll('.rf-t').forEach(b => { const on = +b.dataset.p === sp.l || +b.dataset.p === sp.r; b.toggleAttribute('aria-current', on); if (on && !first) first = b; });
        if (first && lastStrip !== first.dataset.p) { lastStrip = first.dataset.p; if (cs()) first.scrollIntoView({ block: 'nearest' }); else { const sl = strip$.querySelector('.rf-sl'), cur = [...strip$.querySelectorAll('.rf-t[aria-current]')], last = cur[cur.length - 1] || first, a = first.offsetLeft, b = last.offsetLeft + last.offsetWidth; sl.scrollTo({ left: Math.max(0, (a + b) / 2 - sl.clientWidth / 2), behavior: reduced() ? 'auto' : 'smooth' }); } }
      };
      const setStrip = on => { if (on && cs()) { rf.dataset.sheet = ''; if (UI.side) sideOpen(false); } UI.th = on; strip$.hidden = !on || !hasT(); rf.classList.toggle('th', !strip$.hidden); tbtn.setAttribute('aria-pressed', !strip$.hidden); lastStrip = ''; strip(); scrimSync(); later(layout, 30); };
      const closeOv = () => { if (ov.hidden) return; ov.hidden = true; obtn.setAttribute('aria-expanded', 'false'); obtn.focus(); };
      const openOv = () => {
        if (!ov.dataset.b) { ov.dataset.b = 1; ov.innerHTML = `<div class="rf-ovh"><strong>${esc(title)}</strong><button type="button" class="rf-b" data-o="x">${_('Închide')}</button></div><div class="rf-og">${Array.from({ length: N }, (_x, i) => thumb(i + 1)).join('')}</div>`; }
        ov.hidden = false; obtn.setAttribute('aria-expanded', 'true');
        const sp = spreads[si]; ov.querySelectorAll('.rf-t').forEach(b => b.toggleAttribute('aria-current', +b.dataset.p === sp.l || +b.dataset.p === sp.r));
        const c = ov.querySelector('[aria-current]') || ov.querySelector('.rf-t'); c && c.focus({ preventScroll: true }); c && c.scrollIntoView({ block: 'center' });
      };
      on(ov, 'click', e => { if (e.target.closest('[data-o=x]')) return closeOv(); const b = e.target.closest('.rf-t'); if (b) { goPage(+b.dataset.p); closeOv(); } });
      on(strip$, 'click', e => { const b = e.target.closest('.rf-t'); if (b) goPage(+b.dataset.p); });
      on(document, 'keydown', e => { if (e.key === 'Escape' && !ov.hidden) { e.preventDefault(); closeOv(); } });
      const thumbsReady = () => { if (!hasT()) return; tbtn.hidden = obtn.hidden = false; setStrip(cs() ? false : UI.th === undefined ? innerWidth >= 900 : UI.th); };
      if (it.thumbs === undefined) fetch(BASE + it.id + '/meta.json').then(r => r.ok ? r.json() : {}).catch(() => ({})).then(m => { if (dead) return; it.thumbs = !!m.thumbs; if (m.tw) it.tw = m.tw; if (m.th) it.th = m.th; thumbsReady(); }); else thumbsReady();
      sbtn.setAttribute('aria-pressed', UI.snd);
      /* ---------- continuă de la pagina X ---------- */
      const saved = lastGet(it.id);
      if (!startPage && saved > 1 && saved <= N) {
        hold = true; contBox.hidden = false;
        contBox.innerHTML = `${esc(_('Ai citit ultima dată până la pagina {0}.', saved))} <button type="button" class="rf-b" data-c="go">${esc(_('Continuă de la pagina {0}', saved))}</button> <button type="button" class="rf-b" data-c="no">${_('De la început')}</button>`;
        on(contBox, 'click', e => { const b = e.target.closest('[data-c]'); if (!b) return; contBox.hidden = true; if (b.dataset.c === 'go') goPage(saved); hold = false; lastSet(it.id, page); });
      }
      /* ---------- lectură audio ---------- */
      const T = window.FANTTS, syn = window.speechSynthesis, canTts = !!(T && syn && typeof SpeechSynthesisUtterance !== 'undefined');
      const lb = $('[data-a=listen]'), tp = $('#rf-tts'), rd = { on: false, p: 1, ci: 0, tok: 0, lang: 'ro', nav: false };
      const hl = () => { [L, R].forEach(sl => { const im = sl.firstElementChild; sl.classList.toggle('rd', !!(rd.on && im && +im.dataset.p === rd.p)); }); txtBox.querySelectorAll('[data-pg]').forEach(d => d.classList.toggle('rd', rd.on && +d.dataset.pg === rd.p)); };
      if (canTts) {
        lb.hidden = false;
        const vsel = tp.querySelector('.tts-voice'), rsel = tp.querySelector('.tts-rate'), st = tp.querySelector('.tts-st'), play = tp.querySelector('.tts-play'), tl = tp.querySelector('.rf-tl');
        let pref = {}; try { pref = JSON.parse(T.LS('asfan-tts') || '{}'); } catch { } if (pref.rate) rsel.value = pref.rate;
        const ulang = cfg.bcp || cfg.lang || 'ro', dn = c => { const k = String(c).toLowerCase(), L = cfg.langs || [], l = L.find(x => x.b.toLowerCase() === k || x.c === k) || L.find(x => x.c === k.split('-')[0] || x.b.toLowerCase().split('-')[0] === k.split('-')[0]); if (l) return l.n; try { return new Intl.DisplayNames([ulang], { type: 'language' }).of(c) || c; } catch { return c; } };
        let voices = [], used = '', fb = '';
        const cur = () => voices.find(v => v.voiceURI === vsel.value) || voices[0];
        const note = () => { const v = cur(); if (!rd.on || !st.textContent) st.textContent = voices.length ? [fb, v && !v.localService ? _('Voce online (☁): textul poate fi trimis furnizorului vocii.') : ''].filter(Boolean).join(' ') : _('Nu există o voce pentru limba {0} pe acest dispozitiv. Instalează una în setările sistemului (de ex. voci „Natural”, „Premium” sau „Enhanced”).', dn(rd.lang)); };
        const loadV = () => {
          const all = syn.getVoices(), lg = rd.lang; used = lg; voices = [];
          for (const g of (T.FB[lg] || [lg])) { const l2 = all.map(v => [v, T.score(v, g)]).filter(x => x[1] >= 0).sort((a, b) => b[1] - a[1]).map(x => x[0]); if (l2.length) { voices = l2; used = g; break; } }
          vsel.innerHTML = voices.map((v, i) => `<option value="${esc(v.voiceURI)}">${i === 0 ? '★ ' : ''}${esc(v.name)}${used !== lg ? ' (' + esc(v.lang) + ')' : ''}${v.localService ? '' : ' ☁'}</option>`).join('');
          fb = voices.length && used !== lg ? _('Nu există o voce pentru limba {0} pe acest dispozitiv; se folosește cea mai apropiată: {1}.', dn(lg), dn(used)) : '';
          const want = pref[lg]; if (want && voices.some(v => v.voiceURI === want)) vsel.value = want;
          vsel.hidden = !voices.length; play.disabled = !voices.length; tl.textContent = _('Limba paginii: {0}', dn(lg)); st.textContent = ''; note();
        };
        const pd = new Map();
        const pageData = async p => { if (pd.has(p)) return pd.get(p); await getText(it.id); const t = clean((TXT.get(it.id) || [])[p - 1]), d = { ok: nl(t) >= 40, lang: detect(t, rd.lang), chunks: T.split(t.replace(/\n/g, ' ')) }; pd.set(p, d); return d; };
        const ui2 = () => { play.setAttribute('aria-pressed', rd.on); play.innerHTML = rd.on ? `⏸ <span>${_('Pauză')}</span>` : `▶ <span>${_('Ascultă')}</span>`; lb.setAttribute('aria-pressed', !tp.hidden); hl(); };
        const halt = () => { rd.tok++; try { syn.cancel(); } catch { } };
        const end = () => { rd.on = false; halt(); rd.ci = 0; ui2(); };
        const run = async () => {
          const my = ++rd.tok; if (!rd.on) return;
          if (rd.p > N) return end();
          const d = await pageData(rd.p); if (my !== rd.tok || !rd.on) return;
          if (!d.ok) { rd.p++; rd.ci = 0; return run(); } /* gunoi OCR: pagina se sare */
          if (d.lang !== rd.lang || !voices.length) { rd.lang = d.lang; loadV(); }
          if (!voices.length) return end();
          if (!inSp(rd.p)) { rd.nav = true; goPage(rd.p); }
          ui2(); let ci = Math.min(rd.ci, d.chunks.length);
          const nx = () => {
            if (my !== rd.tok || !rd.on) return; rd.ci = ci;
            if (ci >= d.chunks.length) { rd.p++; rd.ci = 0; return run(); }
            const u = new SpeechSynthesisUtterance(d.chunks[ci]), v = cur(); u.lang = v ? v.lang : rd.lang; if (v) try { u.voice = v; } catch { } u.rate = +rsel.value || 1;
            u.onend = () => { if (my === rd.tok && rd.on) { ci++; nx(); } };
            u.onerror = e => { if (my === rd.tok && e.error !== 'canceled' && e.error !== 'interrupted') { end(); st.textContent = _('Lectura nu a putut porni. Încearcă altă voce.'); } };
            try { syn.speak(u); } catch { end(); }
          };
          nx();
        };
        const start = p => { rd.on = true; rd.p = p; rd.ci = 0; halt(); st.textContent = ''; try { syn.resume(); } catch { } later(run, 60); ui2(); };
        rd.restart = () => { if (rd.on) start(page); };
        play.onclick = () => { if (rd.on) { rd.on = false; halt(); ui2(); } else { rd.on = true; halt(); st.textContent = ''; try { syn.resume(); } catch { } later(run, 60); ui2(); if (!rd.p || !inSp(rd.p)) { rd.p = page; rd.ci = 0; } } };
        tp.querySelector('.tts-prev').onclick = () => start(Math.max(1, (rd.on || inSp(rd.p) ? rd.p : page) - 1));
        tp.querySelector('.tts-next').onclick = () => start(Math.min(N, (rd.on || inSp(rd.p) ? rd.p : page) + 1));
        tp.querySelector('.tts-stop').onclick = () => { end(); rd.p = page; note(); };
        vsel.onchange = () => { pref[rd.lang] = vsel.value; T.LS('asfan-tts', JSON.stringify(pref)); st.textContent = ''; note(); if (rd.on) { halt(); later(run, 60); } };
        rsel.onchange = () => { pref.rate = rsel.value; T.LS('asfan-tts', JSON.stringify(pref)); if (rd.on) { halt(); later(run, 60); } };
        lb.onclick = () => { if (cs() && !scrim.hidden) { closeAll(); if (!tp.hidden) return; } tp.hidden = !tp.hidden; if (tp.hidden) { end(); } else { rd.lang = 'ro'; loadV(); rd.p = page; } ui2(); later(layout, 30); };
        const vc = () => { if (!tp.hidden) loadV(); };
        if (syn.addEventListener) syn.addEventListener('voiceschanged', vc); else syn.onvoiceschanged = vc;
        cleanups.push(() => { rd.on = false; rd.tok++; try { syn.cancel(); } catch { } if (syn.removeEventListener) syn.removeEventListener('voiceschanged', vc); });
        on(window, 'pagehide', () => { rd.on = false; try { syn.cancel(); } catch { } });
      }
      if (canTts) lb.addEventListener('click', () => { UI.aud = !tp.hidden; });
      layout();
      if (UI.side) { sideOpen(true, UI.tab); if (UI.q) doSearch(); }
      if (canTts && UI.aud !== false && !cs() && tp.hidden) lb.click(); // desktop: panoul text și cititorul audio sunt deschise implicit
    }
    return () => { dead = true; token++; timers.forEach(clearTimeout); cleanups.forEach(f => f()); };
  }
  window.__rufor = { mount, idx: { prep, catalog: loadCatalog, loadAll, IDX, TXT, FAILED, setQ: q => { UI.q = String(q || '') } } };
})();

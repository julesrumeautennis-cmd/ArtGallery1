const el = (id) => document.getElementById(id);
const root = document.body;
const $ = (tag, cls, txt) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = txt;
  return node;
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#ic-' + name);
  svg.setAttribute('aria-hidden', 'true');
  svg.append(use);
  return svg;
}
async function data(path) {
  const response = await fetch('./' + path);
  if (!response.ok) throw Error('Could not load ' + path);
  return response.json();
}
const formatNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const normalize = (s) =>
  (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .toLocaleLowerCase('en-US');
const albumPhoto = (id) => './photos/' + id + '.webp';
const local = (path) => path?.replace(/^\//, './');
const allowedDialogs = ['work-dialog', 'info-dialog', 'help-dialog', 'search-dialog'];
let works = [],
  byId = new Map(),
  visit = null,
  focus = null,
  selected = null,
  view = 'gallery',
  graphicsOK = true,
  started = false;

function composeCatalogue(catalogue, models, installation) {
  const documented = catalogue.works.map((w) => {
    const model = models[w.id];
    // In installation view 10 the unlabeled height of 04 spans about 52 px
    // at an interpolated 88 px/m between its two documented neighbours.
    const height = w.inches ? w.inches[0] * 0.0254 : 0.59;
    return {
      ...w,
      height,
      tripo: model.tripo,
      width: model.tripo && w.inches?.[1] ? w.inches[1] * 0.0254 : height * model.width,
      depth: model.tripo && w.inches?.[2] ? w.inches[2] * 0.0254 : height * model.depth,
      photo: albumPhoto(w.id),
      thumb: './photos/thumbnails/' + w.id + '.webp',
      views: w.views.map(albumPhoto),
    };
  });
  const panels = installation.panels.map((p) => ({
    id: p.id,
    title: p.titleEn,
    subtitle: '',
    panel: true,
    order: p.placement.exhibitionOrder,
    alt: 'Animal panel depicting ' + p.titleEn.toLowerCase() + '.',
    photo: local(p.photo),
    thumb: local(p.photo),
    model: local(p.model),
    views: [albumPhoto('30'), albumPhoto('29')],
    angle: 3.3 + (7 - p.placement.exhibitionOrder) * 0.067,
    center: p.placement.centerHeightM,
    height: p.heightM,
    width: p.widthM,
    depth: p.depthM,
  }));
  return [...documented, ...panels].sort((a, b) => a.angle - b.angle);
}
function buildList() {
  const items = document.createDocumentFragment();
  for (const w of works) {
    const row = $('button', 'list-row');
    row.dataset.work = w.id;
    const img = $('img', 'list-thumb');
    img.loading = items.childElementCount < 4 ? 'eager' : 'lazy';
    img.src = w.thumb;
    img.alt = '';
    const text = $('div');
    text.append($('span', 'row-title', w.title));
    if (w.subtitle) text.append($('span', 'row-sub', '(' + w.subtitle + ')'));
    text.append($('span', 'micro', w.panel ? 'Animal panel · descriptive title' : String(w.year)));
    row.append(img, text, icon('next'));
    row.addEventListener('click', () => openWork(w));
    items.append(row);
  }
  el('works-list').replaceChildren(items);
  el('index-count').textContent = works.length + ' works';
}
function findWorks() {
  const tokens = normalize(el('search-input').value.trim()).split(/\s+/).filter(Boolean);
  const matches = works.filter((w) => {
    const hay = normalize(
      [w.title, w.subtitle, w.originalTitle, w.materials, w.year, w.panel ? 'animal panel' : ''].join(
        ' ',
      ),
    );
    return tokens.every((x) => hay.includes(x));
  });
  const rows = matches.map((w) => {
    const b = $('button', 'search-result');
    const i = $('img');
    i.loading = 'lazy';
    i.src = w.thumb;
    i.alt = '';
    b.append(i, $('span', null, w.title), $('span', null, w.year ?? ''));
    b.addEventListener('click', () => openWork(w, true));
    return b;
  });
  if (!rows.length) rows.push($('p', null, 'No works match your search.'));
  el('search-results').replaceChildren(...rows);
}
function fact(term, value, secondary) {
  const row = $('div', 'fact'),
    dd = $('dd', null, value);
  if (secondary) dd.append($('small', null, secondary));
  row.append($('dt', null, term), dd);
  return row;
}
function setPhoto(index) {
  const photos = [selected.photo, ...selected.views];
  const img = el('work-photo');
  img.src = photos[index];
  img.alt = index === 0
    ? selected.alt
    : selected.panel && index === 1
      ? 'Group of animal panels on the wall at Andrew Rafacz.'
      : 'Installation view of ' + selected.title + ' at Andrew Rafacz.';
  const controls = el('photo-tabs');
  controls.replaceChildren(
    ...photos.map((url, i) => {
      const label =
        i === 0
          ? 'Artwork'
          : selected.panel
            ? i === 1
              ? 'Panel group'
              : 'Installation view'
            : i === 1
              ? 'Installation view'
              : 'View ' + (i + 1);
      const b = $('button', null, label);
      b.setAttribute('aria-pressed', String(i === index));
      b.addEventListener('click', () => setPhoto(i));
      return b;
    }),
  );
}
function writeWork(w) {
  selected = w;
  el('work-dialog').dataset.work = w.id;
  el('work-position').textContent =
    'Work ' + String(works.indexOf(w) + 1).padStart(2, '0') + ' / ' + works.length;
  el('work-title').textContent = w.title;
  const sub = el('work-subtitle');
  sub.textContent = w.subtitle ? '(' + w.subtitle + ')' : '';
  sub.hidden = !w.subtitle;
  const facts = [];
  if (w.panel)
    facts.push(
      fact(
        'Title',
        'The gallery shows these panels as a group. This title describes the animals depicted in this panel.',
      ),
    );
  else {
    facts.push(fact('Year', String(w.year)));
    if (w.materials) facts.push(fact('Materials', w.materials));
    if (w.inches)
      facts.push(
        fact(
          'Dimensions',
          w.inches.map((v) => formatNumber.format(v * 2.54)).join(' × ') + ' cm',
          w.inches.join(' × ') + ' in.',
        ),
      );
  }
  el('work-facts').replaceChildren(...facts);
  el('examine').hidden = !graphicsOK;
  setPhoto(0);
  el('work-dialog').scrollTop = 0;
}
function adjacent(offset) {
  if (!selected) return;
  const idx = (works.indexOf(selected) + offset + works.length) % works.length;
  openWork(works[idx], true);
}
function hover(w, x, y) {
  const tag = el('pointer-label');
  tag.hidden = !w;
  if (w) {
    if (tag.textContent !== w.title) tag.textContent = w.title;
    tag.style.left = Math.max(8, Math.min(innerWidth - tag.offsetWidth - 8, x + 15)) + 'px';
    tag.style.top = Math.max(8, Math.min(innerHeight - tag.offsetHeight - 8, y + 16)) + 'px';
  }
}
function inspectChanged(w) {
  focus = w;
  root.classList.toggle('is-closeup', !!w);
  el('closeup-bar').hidden = !w;
  if (w) {
    el('closeup-title').textContent = w.title;
    setMoveMode(false);
  }
}
function setMoveMode(move) {
  el('move-work').setAttribute('aria-pressed', String(move));
  el('rotate-work').setAttribute('aria-pressed', String(!move));
  visit?.setMoveMode(move);
}
function changeView(mode) {
  view = mode === 'index' || !graphicsOK ? 'index' : 'gallery';
  el('index').hidden = view !== 'index';
  el('visit').hidden = view === 'index';
  el('show-index').setAttribute('aria-pressed', String(view === 'index'));
  el('show-gallery').setAttribute('aria-pressed', String(view === 'gallery'));
  visit?.setVisible(view === 'gallery');
  root.classList.toggle('is-closeup', view === 'gallery' && !!focus);
}
const legacyRoutes = new Map([
  ['galerie', 'gallery'], ['oeuvre', 'work'], ['exposition', 'exhibition'],
  ['aide', 'help'], ['recherche', 'search'],
]);
const currentHash = () => location.hash || '#gallery';
function go(hash, replace = false) {
  if (!started) return;
  if (currentHash() === hash) {
    return;
  }
  const old = currentHash();
  const state = {
    galleryRoute: true,
    canGoBack: replace ? !!history.state?.canGoBack : true,
    under: replace ? (history.state?.under ?? '#gallery') : old,
    base: view,
  };
  history[replace ? 'replaceState' : 'pushState'](state, '', hash);
  renderRoute();
}
function openWork(w, replace = false) {
  if (w) go('#work/' + w.id, replace);
}
function dismiss() {
  if (history.state?.canGoBack && history.state.under !== currentHash()) history.back();
  else {
    history.replaceState(null, '', view === 'index' ? '#index' : '#gallery');
    renderRoute();
  }
}
function renderRoute() {
  if (!started) return;
  const [route, id] = decodeURIComponent(currentHash().replace(/^#\/?/, '')).split('/');
  const kind = legacyRoutes.get(route) ?? route;
  if (kind !== route) {
    history.replaceState(history.state, '', '#' + kind + (id ? '/' + encodeURIComponent(id) : ''));
  }
  const work = byId.get(id);
  const mod =
    kind === 'work' && work
      ? 'work-dialog'
      : { exhibition: 'info-dialog', help: 'help-dialog', search: 'search-dialog' }[kind];
  for (const name of allowedDialogs) {
    if (name !== mod && el(name).open) el(name).close();
  }
  let background = kind === 'index' ? 'index' : 'gallery';
  if (mod) background = history.state?.base === 'index' ? 'index' : 'gallery';
  changeView(background);
  if (kind === 'relief' && work && graphicsOK) {
    if (focus?.id !== work.id) visit?.inspect(work);
  } else if (!mod && focus) visit?.leave();
  if (mod === 'work-dialog') writeWork(work);
  if (mod === 'search-dialog') {
    el('search-input').value = '';
    findWorks();
  }
  if (mod && !el(mod).open) {
    el(mod).showModal();
    if (mod === 'search-dialog') el('search-input').focus();
  }
  visit?.pause(!!mod);
  document.title =
    mod === 'work-dialog' ? work.title + ' — Andrew Rafacz' : 'Andrew Rafacz — Juan Pablo Garza';
}
function fallback() {
  graphicsOK = false;
  el('graphics-note').hidden = false;
  el('show-gallery').disabled = true;
  el('loading').hidden = true;
  inspectChanged(null);
  changeView('index');
  el('examine').hidden = true;
}
function bind() {
  el('home').onclick = () => {
    if (currentHash() !== '#gallery') go('#gallery');
    visit?.home();
  };
  for (const id of ['nav-index', 'show-index']) el(id).onclick = () => go('#index');
  el('show-gallery').onclick = () => go('#gallery');
  for (const id of ['nav-exhibition', 'exhibit-link']) el(id).onclick = () => go('#exhibition');
  el('nav-help').onclick = () => go('#help');
  el('nav-search').onclick = () => go('#search');
  el('search-input').addEventListener('input', findWorks);
  el('walk-prev').onclick = () => visit?.step(-1);
  el('walk-next').onclick = () => visit?.step(1);
  el('work-prev').onclick = () => adjacent(-1);
  el('work-next').onclick = () => adjacent(1);
  el('close-work').onclick = dismiss;
  el('examine').onclick = () => {
    const hash = '#relief/' + selected.id;
    if (history.state?.under === hash) dismiss();
    else go(hash, true);
  };
  el('move-work').onclick = () => setMoveMode(true);
  el('rotate-work').onclick = () => setMoveMode(false);
  el('closeup-photo').onclick = () => openWork(focus);
  el('back-walk').onclick = dismiss;
  const enlarged = el('zoom-image'),
    zoomScroll = el('zoom-scroll'),
    zoom = el('zoom-dialog');
  function centerZoom() {
    zoomScroll.scrollTo(
      (zoomScroll.scrollWidth - zoomScroll.clientWidth) / 2,
      (zoomScroll.scrollHeight - zoomScroll.clientHeight) / 2,
    );
  }
  el('zoom-photo').onclick = () => {
    const photo = el('work-photo'),
      normal = photo.src;
    enlarged.src = normal;
    enlarged.alt = photo.alt;
    zoom.showModal();
    zoomScroll.focus();
    requestAnimationFrame(centerZoom);
    const name = new URL(normal).pathname.split('/').pop();
    if (/^[0-9]{2}\.webp$/.test(name) && name !== '30.webp') {
      const high = new Image();
      high.src = './photos/zoom/' + (name === '31.webp' ? '01.webp' : name);
      high
        .decode()
        .then(() => {
          if (zoom.open && photo.src === normal) {
            enlarged.src = high.src;
            requestAnimationFrame(centerZoom);
          }
        })
        .catch(() => {});
    }
  };
  const closeZoom = () => zoom.close();
  el('close-zoom').onclick = closeZoom;
  let drag = null;
  enlarged.draggable = false;
  zoomScroll.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    drag = {
      x: e.clientX,
      y: e.clientY,
      left: zoomScroll.scrollLeft,
      top: zoomScroll.scrollTop,
      moved: false,
    };
    zoomScroll.setPointerCapture(e.pointerId);
  });
  zoomScroll.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) zoomScroll.scrollTo(drag.left - dx, drag.top - dy);
  });
  zoomScroll.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (zoomScroll.hasPointerCapture(e.pointerId)) zoomScroll.releasePointerCapture(e.pointerId);
    if (!moved) closeZoom();
  });
  zoomScroll.addEventListener('pointercancel', () => {
    drag = null;
  });
  for (const name of allowedDialogs) {
    const d = el(name);
    d.addEventListener('cancel', (e) => {
      e.preventDefault();
      dismiss();
    });
    d.addEventListener('click', (e) => {
      if (e.target !== d) return;
      const b = d.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
        dismiss();
    });
    d.querySelector('[data-dismiss]')?.addEventListener('click', dismiss);
  }
  el('work-dialog').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      adjacent(e.key === 'ArrowRight' ? 1 : -1);
    }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !el('zoom-dialog').open) {
      e.preventDefault();
      if (el('search-dialog').open) dismiss();
      else go('#search');
    }
  });
  window.addEventListener('popstate', renderRoute);
  window.addEventListener('hashchange', () => {
    if (!history.state?.galleryRoute) renderRoute();
  });
  if (!/Mac|iPhone|iPad/.test(navigator.platform)) el('shortcut').textContent = 'Ctrl K';
  const full = el('fullscreen');
  if (!document.fullscreenEnabled) full.hidden = true;
  full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      full.hidden = true;
    }
  };
  document.addEventListener('fullscreenchange', () => {
    const text = document.fullscreenElement ? 'Exit full screen' : 'Enter full screen';
    full.setAttribute('aria-label', text);
    full.title = text;
  });
}
async function start() {
  const [catalogue, models, installation] = await Promise.all([
    data('catalogue.json'),
    data('models/manifests.json'),
    data('installation/manifest.json'),
  ]);
  works = composeCatalogue(catalogue, models, installation);
  byId = new Map(works.map((w) => [w.id, w]));
  buildList();
  bind();
  started = true;
  try {
    const { createVisit } = await import('./visit.js');
    visit = createVisit(el('room'), works, installation.murals ?? [], {
      onOpen: openWork,
      onHover: hover,
      onStop(w) {
        el('walk-title').textContent = w?.title ?? '';
        el('walk-title').hidden = !w;
        el('tour-title').hidden = !!w;
      },
      onLoss: fallback,
      onInspect(w) {
        inspectChanged(w);
        if (!currentHash().startsWith('#relief/')) return;
        if (!w) dismiss();
        else if (currentHash() !== '#relief/' + w.id)
          history.replaceState(history.state, '', '#relief/' + w.id);
      },
      onReady() {
        root.classList.add('scene-ready');
        el('loading').hidden = true;
      },
    });
  } catch (error) {
    console.error(error);
    fallback();
  }
  renderRoute();
}
start().catch((error) => {
  console.error(error);
  el('loading').replaceChildren(document.createTextNode('The gallery could not load. '));
  const retry = $('button', 'text-link', 'Try again');
  retry.onclick = () => location.reload();
  el('loading').append(retry);
});

// Stop other sites from showing this page inside a frame (clickjacking)
if (window.top !== window.self) {
  document.documentElement.textContent = 'Open Repo Hub in its own tab.';
  throw new Error('framed');
}
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let config = {repos: []}, repos = [];

// GitHub allows 60 requests/hour without login, so cache for 1 hour
async function gh(path, html) {
  const key = 'gh:' + path;
  let old;
  try { old = JSON.parse(localStorage.getItem(key)); } catch {}
  if (old && Date.now() - old.t < 3600000) return old.d;
  const res = await fetch('https://api.github.com/' + path, {headers: {Accept: html ? 'application/vnd.github.html' : 'application/vnd.github+json'}});
  if (!res.ok) { if (old) return old.d; throw new Error(res.status); }
  const d = html ? await res.text() : await res.json();
  try { localStorage.setItem(key, JSON.stringify({t: Date.now(), d})); } catch {}
  return d;
}

const clean = s => s.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').split('/').slice(0, 2).join('/');

async function load() {
  try {
    config = await (await fetch('repos.json', {cache: 'no-store'})).json();
  } catch {
    $('status').textContent = 'Projects could not be loaded. Open this site through GitHub Pages or a local server, not by double-clicking the file.';
    return;
  }
  $('brand').textContent = document.title = config.title || 'Repo Hub';
  $('tagline').textContent = config.tagline || '';
  const results = await Promise.allSettled(config.repos.map(r => gh('repos/' + clean(r))));
  repos = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const failed = config.repos.filter((_, i) => results[i].status === 'rejected');
  $('status').textContent = failed.length ? 'Could not load (wrong name, private, or GitHub rate limit): ' + failed.join(', ') : '';
  refresh();
}

function refresh() {
  const stats = [['Projects', repos.length], ['Languages', new Set(repos.map(r => r.language).filter(Boolean)).size], ['GitHub stars', repos.reduce((n, r) => n + r.stargazers_count, 0).toLocaleString()]];
  $('stats').innerHTML = repos.length ? stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('') : '';
  render();
  // A shared link such as ?repo=owner/name opens that project once it has loaded
  const wanted = repos.find(r => r.full_name === linked);
  if (wanted) { linked = null; open_(wanted); }
}

// Keep the search text and the open project in the address bar, so the link can be shared
let linked = new URLSearchParams(location.search).get('repo');
function setParam(key, value) {
  const url = new URL(location.href);
  value ? url.searchParams.set(key, value) : url.searchParams.delete(key);
  history.replaceState(null, '', url);
}

function render() {
  const q = $('search').value.toLowerCase();
  $('grid').innerHTML = '';
  repos.filter(r => [r.full_name, r.description, r.language, ...(r.topics || [])].join(' ').toLowerCase().includes(q)).forEach(r => {
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.innerHTML = `<button class="card"><h3>${esc(r.name)}</h3><p>${esc(r.description || 'No description')}</p>
      <span class="meta"><span>${esc(r.language || 'Other')}</span><span>★ ${r.stargazers_count}</span></span></button>`;
    const card = slot.firstElementChild;
    card.onclick = () => open_(r);
    $('grid').append(slot);
  });
}

async function open_(r) {
  const demo = /^https?:\/\//.test(r.homepage || '') ? r.homepage : '';
  // Preview only https pages. A page on this site's own origin must not get same-origin access.
  let frame = '';
  try {
    const u = new URL(demo);
    if (u.protocol === 'https:') frame = `<h3>Live preview</h3><iframe src="${esc(u.href)}" title="Live preview" referrerpolicy="no-referrer" sandbox="allow-scripts allow-forms allow-popups${u.origin === location.origin ? '' : ' allow-same-origin'}"></iframe>`;
  } catch {}
  const link = (href, text, cls = '') => `<a class="btn ${cls}" href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;
  $('body').innerHTML = `<h2 id="detailTitle">${esc(r.full_name)}</h2><p>${esc(r.description)}</p>
    <div class="actions" id="actions">
      ${demo ? link(demo, 'Open app', 'primary') : ''}
      ${link(r.html_url + '/archive/HEAD.zip', 'Download ZIP')}
      ${link('https://github.dev/' + r.full_name, 'View code')}
      ${link(r.html_url, 'GitHub')}
    </div>
    <pre>git clone ${esc(r.clone_url)}</pre>
    ${frame}
    <h3>About (README)</h3><div id="readme">Loading…</div>`;
  $('detail').showModal();
  setParam('repo', r.full_name);
  const box = $('readme'), actions = $('actions');

  gh(`repos/${r.full_name}/releases/latest`).then(rel => {
    actions.insertAdjacentHTML('beforeend', link(rel.html_url, 'Latest release: ' + esc(rel.tag_name), 'primary'));
  }).catch(() => {});

  try {
    box.innerHTML = await gh(`repos/${r.full_name}/readme`, true); // HTML is sanitized by GitHub
    const fix = (sel, attr, base) => box.querySelectorAll(sel).forEach(el => {
      const v = el.getAttribute(attr);
      if (v && !v.startsWith('#')) el.setAttribute(attr, new URL(v, base).href);
    });
    fix('img', 'src', `https://raw.githubusercontent.com/${r.full_name}/HEAD/`);
    fix('a', 'href', `https://github.com/${r.full_name}/blob/HEAD/`);
    box.querySelectorAll('a:not([href^="#"])').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
  } catch {
    box.textContent = 'No README available.';
  }
}

$('search').value = new URLSearchParams(location.search).get('q') || '';
$('search').oninput = () => { setParam('q', $('search').value); render(); };
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
$('detail').onclose = () => { $('body').innerHTML = ''; setParam('repo'); };

const ready = load();

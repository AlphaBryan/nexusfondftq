import { Terminal } from '/vendor/xterm/xterm.mjs';
import { FitAddon } from '/vendor/xterm-addon-fit/addon-fit.mjs';

const appEl = document.getElementById('app');

const state = {
  repoContext: null,
  resolvedActions: [],
  selectedActionId: null,
  formValues: {},
  azure: null,
  activeNav: 'overview',
  workItemFilter: 'all',
};

// ---------- tiny DOM helper ----------

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value);
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

// ---------- authored icon set (one stroke family, 20x20) ----------

const ICONS = {
  overview:
    '<rect x="2.5" y="2.5" width="6.5" height="6.5" rx="1.2"/><rect x="11" y="2.5" width="6.5" height="6.5" rx="1.2"/><rect x="2.5" y="11" width="6.5" height="6.5" rx="1.2"/><rect x="11" y="11" width="6.5" height="6.5" rx="1.2"/>',
  ticket:
    '<rect x="3.5" y="2.5" width="13" height="15" rx="1.8"/><line x1="7" y1="7" x2="13" y2="7"/><line x1="7" y1="10.5" x2="13" y2="10.5"/><line x1="7" y1="14" x2="11" y2="14"/>',
  pull:
    '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="15" r="2"/><circle cx="15" cy="10" r="2"/><path d="M6 7v6M6 10.5c0-3 2.4-5.5 5.4-5.5H13"/>',
  bug: '<circle cx="10" cy="11.5" r="4.6"/><path d="M7 5.2 8.6 7.6M13 5.2 11.4 7.6M3 9.4l2.6.6M17 9.4l-2.6.6M3 14l2.6-.6M17 14l-2.6-.6M10 7v9"/>',
  spark: '<path d="M10 2.2 11.3 8 17 9.4 11.3 10.8 10 16.6 8.7 10.8 3 9.4 8.7 8Z"/>',
  wrench: '<circle cx="5.3" cy="14.7" r="2.4"/><path d="M7 13l6.8-6.8M12.8 4.6h4v4"/>',
  search: '<circle cx="8.6" cy="8.6" r="5.4"/><line x1="12.6" y1="12.6" x2="17.2" y2="17.2"/>',
  person: '<circle cx="10" cy="6.6" r="3.2"/><path d="M3.4 17c0-4 3-6.6 6.6-6.6s6.6 2.6 6.6 6.6"/>',
  flag: '<path d="M4 17V3M4 3h10l-2.6 3.2L14 9.4H4"/>',
  dot: '<circle cx="10" cy="10" r="2.4"/>',
  external: '<path d="M8 5H4.6A1.6 1.6 0 0 0 3 6.6v8.8A1.6 1.6 0 0 0 4.6 17h8.8A1.6 1.6 0 0 0 15 15.4V12M11 3h6v6M9.5 10.5 17 3"/>',
  comment: '<path d="M3 4.5h14v9H8.2L5 17v-3.5H3Z"/>',
};

function icon(name, { filled = false, size = 18 } = {}) {
  const wrap = document.createElement('span');
  const stroke = filled ? 'none' : 'currentColor';
  const fill = filled ? 'currentColor' : 'none';
  wrap.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`;
  return wrap.firstElementChild;
}

// ---------- api ----------

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method ?? 'GET',
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error ?? `erreur HTTP ${response.status}`);
  }
  return data;
}

async function loadState() {
  const data = await api('/api/state');
  state.repoContext = data.repoContext;
  state.resolvedActions = data.resolvedActions;
}

function findSelectedAction() {
  return state.resolvedActions.find((a) => a.id === state.selectedActionId);
}

// ---------- shell ----------

const SHOW_COPILOT_SECTION = false;

const NAV_SECTIONS = [
  {
    group: 'Vue',
    items: [{ id: 'overview', label: 'Overview', icon: 'overview' }],
  },
  {
    group: 'Azure DevOps',
    items: [
      { id: 'workitems', label: 'Éléments de travail', icon: 'ticket' },
      { id: 'pullrequests', label: 'Pull requests', icon: 'pull' },
    ],
  },
  ...(SHOW_COPILOT_SECTION
    ? [
        {
          group: 'Copilot',
          items: [
            { id: 'action:bug', label: 'Bug', icon: 'bug' },
            { id: 'action:feature', label: 'Feature', icon: 'spark' },
            { id: 'action:task', label: 'Task', icon: 'wrench' },
            { id: 'action:review', label: 'Review ma branche', icon: 'search' },
          ],
        },
      ]
    : []),
  {
    group: 'Compte',
    items: [{ id: 'connexions', label: 'Connexions', icon: 'person' }],
  },
];

function navCountBadge(unseen, total) {
  if (unseen > 0) {
    return h('span', { class: 'nav-badge' }, String(unseen));
  }
  return h('span', { class: 'count' }, String(total));
}

function renderShell(activeNavId, contentEl) {
  state.activeNav = activeNavId;
  const rail = h('div', { class: 'rail' });
  rail.appendChild(
    h('div', { class: 'brand' }, [icon('overview', { filled: false, size: 16 }), h('span', {}, 'copilot-hub')]),
  );

  for (const section of NAV_SECTIONS) {
    rail.appendChild(h('div', { class: 'nav-group' }, section.group));
    for (const item of section.items) {
      const isActive = item.id === activeNavId;
      const button = h(
        'button',
        {
          class: `nav-item${isActive ? ' active' : ''}`,
          onclick: () => navigate(item.id),
        },
        [icon(item.icon, { size: 16 }), h('span', { class: 'label' }, item.label)],
      );
      if (item.id === 'workitems' && state.azure) {
        button.appendChild(navCountBadge(state.unseenWorkItems, state.azure.workItems.length));
      }
      if (item.id === 'pullrequests' && state.azure) {
        button.appendChild(navCountBadge(state.unseenPullRequests, state.azure.pullRequests.length));
      }
      rail.appendChild(button);
    }
  }

  const main = h('div', { class: 'main' }, contentEl);
  renderScreen(h('div', { class: 'shell' }, [rail, main]));
}

function renderScreen(screenEl) {
  appEl.innerHTML = '';
  appEl.appendChild(screenEl);
}

function navigate(navId) {
  if (navId.startsWith('action:')) {
    selectAction(navId.slice('action:'.length));
    return;
  }
  if (navId === 'connexions') return renderConnections();
  if (navId === 'workitems') return renderOverview({ focus: 'workitems' });
  if (navId === 'pullrequests') return renderOverview({ focus: 'pullrequests' });
  return renderOverview({});
}

// ---------- overview ----------

const ATTENTION_DAYS = 7;
const STALE_DAYS = 14;
const FRESH_HOURS = 48;

function daysSince(iso) {
  return (Date.now() - new Date(iso).getTime()) / 86_400_000;
}

function relativeTime(iso) {
  const days = daysSince(iso);
  if (days < 1) return "aujourd'hui";
  if (days < 2) return 'hier';
  return `il y a ${Math.floor(days)} j`;
}

function itemFlag(iso) {
  const days = daysSince(iso);
  if (days * 24 < FRESH_HOURS) return 'new';
  if (days >= STALE_DAYS) return 'stale';
  if (days >= ATTENTION_DAYS) return 'attention';
  return 'quiet';
}

function strip({ clipFlag, href, cells }) {
  const clip = h('div', { class: clipFlag ? `clip ${clipFlag}` : 'clip' });
  const body = h('div', { class: 'strip-body' }, cells);
  const tag = href ? 'a' : 'div';
  const attrs = href ? { class: 'strip is-link', href, target: '_blank', rel: 'noopener noreferrer' } : { class: 'strip' };
  return h(tag, attrs, [clip, body]);
}

function renderRackRow(item) {
  const flag = itemFlag(item.changedDate);
  return strip({
    clipFlag: flag === 'quiet' ? null : flag,
    href: item.url,
    cells: [
      h('span', { class: 'c-id' }, `#${item.id}`),
      h('span', { class: 'c-title' }, item.title),
      h('span', { class: 'c-project' }, item.project),
      h('span', { class: 'c-state' }, item.state),
      h('span', { class: 'c-when' }, relativeTime(item.changedDate)),
    ],
  });
}

const SEEN_WORKITEMS_KEY = 'copilot-hub:seen-workitems';
const SEEN_PR_COMMENTS_KEY = 'copilot-hub:seen-pr-comments';

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // stockage indisponible (navigation privee, quota depasse) : pas bloquant
  }
}

async function loadAzure() {
  try {
    state.azure = await api('/api/azure-devops');
  } catch (err) {
    state.azure = { workItems: [], pullRequests: [], errors: [{ project: '—', section: 'Connexion', message: err.message }] };
  }

  // Un element est "non vu" s'il est nouveau depuis la derniere fois que
  // cette liste a ete affichee, ou si sa PR a recu de nouveaux commentaires.
  const seenWorkItemIds = new Set(readJSON(SEEN_WORKITEMS_KEY, []));
  state.unseenWorkItems = state.azure.workItems.filter((i) => !seenWorkItemIds.has(i.id)).length;
  writeJSON(SEEN_WORKITEMS_KEY, state.azure.workItems.map((i) => i.id));

  const seenPrComments = readJSON(SEEN_PR_COMMENTS_KEY, {});
  for (const pr of state.azure.pullRequests) {
    pr.isNewPr = !(pr.id in seenPrComments);
    pr.hasNewComments = !pr.isNewPr && pr.commentCount > seenPrComments[pr.id];
  }
  state.unseenPullRequests = state.azure.pullRequests.filter((pr) => pr.isNewPr || pr.hasNewComments).length;
  const nextSeenPrComments = {};
  for (const pr of state.azure.pullRequests) nextSeenPrComments[pr.id] = pr.commentCount;
  writeJSON(SEEN_PR_COMMENTS_KEY, nextSeenPrComments);
}

async function renderOverview({ focus } = {}) {
  await loadAzure();
  const d = state.azure;

  const header = h('div', { class: 'page-header' }, [
    h('div', {}, [h('h1', {}, 'Overview'), h('div', { class: 'sub' }, 'fstq.visualstudio.com')]),
  ]);

  const content = h('div', {}, [header]);

  for (const err of d.errors) {
    content.appendChild(h('p', { class: 'error' }, `${err.project} — ${err.section} : ${err.message}`));
  }

  const attention = d.workItems.filter((i) => ['attention', 'stale'].includes(itemFlag(i.changedDate))).length;
  const fresh = d.workItems.filter((i) => itemFlag(i.changedDate) === 'new').length;

  const tiles = h('div', { class: 'tiles' }, [
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(d.workItems.length)), h('div', { class: 'l' }, 'Éléments assignés')]),
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(d.pullRequests.length)), h('div', { class: 'l' }, 'Pull requests actives')]),
    h('div', { class: attention > 0 ? 'tile amber' : 'tile' }, [h('div', { class: 'n' }, String(attention)), h('div', { class: 'l' }, `Besoin d'attention (>${ATTENTION_DAYS} j)`)]),
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(fresh)), h('div', { class: 'l' }, 'Mis à jour récemment')]),
  ]);
  content.appendChild(tiles);

  const sections = h('div', { class: 'sections' });

  if (!focus || focus === 'workitems') {
    sections.appendChild(renderWorkItemsSection(d.workItems, focus));
  }
  if (!focus || focus === 'pullrequests') {
    const prRows = d.pullRequests.map((pr) =>
      strip({
        clipFlag: pr.isNewPr || pr.hasNewComments ? 'new' : null,
        href: pr.url,
        cells: [
          h('span', { class: 'c-id' }, `!${pr.id}`),
          h('span', { class: 'c-title' }, pr.title),
          h('span', { class: 'c-project' }, pr.project),
          h('span', { class: 'c-state' }, pr.repository),
          h(
            'span',
            { class: pr.hasNewComments ? 'c-when comment-count is-new' : 'c-when comment-count' },
            pr.commentCount > 0 ? [icon('comment', { size: 12 }), ` ${pr.commentCount}`] : '',
          ),
        ],
      }),
    );
    sections.appendChild(wrapRack('Pull requests actives', prRows));
  }

  content.appendChild(sections);
  renderShell('overview', content);
}

function buildRackBody(rows) {
  const rack = h('div', { class: 'rack' }, [
    h('div', { class: 'rack-head' }, [
      h('span', { class: 'c-id' }, 'ID'),
      h('span', { class: 'c-title' }, 'Titre'),
      h('span', { class: 'c-project' }, 'Projet'),
      h('span', { class: 'c-state' }, 'État'),
      h('span', { class: 'c-when' }, ''),
    ]),
  ]);
  if (rows.length === 0) {
    rack.appendChild(h('div', { class: 'empty' }, 'Rien ici pour le moment.'));
  } else {
    rows.forEach((row) => rack.appendChild(row));
  }
  return rack;
}

function wrapRack(title, rows) {
  const wrap = h('div', {});
  wrap.appendChild(h('h2', {}, title));
  wrap.appendChild(buildRackBody(rows));
  return wrap;
}

function renderWorkItemsSection(items, focus) {
  const wrap = h('div', {});
  wrap.appendChild(h('h2', {}, 'Éléments de travail'));

  const states = Array.from(new Set(items.map((i) => i.state))).sort();
  if (state.workItemFilter !== 'all' && !states.includes(state.workItemFilter)) {
    state.workItemFilter = 'all';
  }

  function chip(value, label, count) {
    const active = state.workItemFilter === value;
    return h(
      'button',
      {
        type: 'button',
        class: active ? 'filter-chip active' : 'filter-chip',
        onclick: () => {
          state.workItemFilter = value;
          renderOverview({ focus });
        },
      },
      `${label} (${count})`,
    );
  }

  const filterRow = h('div', { class: 'filter-row' }, [chip('all', 'Tous', items.length)]);
  for (const s of states) {
    filterRow.appendChild(chip(s, s, items.filter((i) => i.state === s).length));
  }
  wrap.appendChild(filterRow);

  const filtered = state.workItemFilter === 'all' ? items : items.filter((i) => i.state === state.workItemFilter);
  wrap.appendChild(buildRackBody(filtered.map(renderRackRow)));
  return wrap;
}

// ---------- connexions ----------

async function renderConnections() {
  const content = h('div', {});
  content.appendChild(h('div', { class: 'page-header' }, h('h1', {}, 'Compte et connexions')));

  const card = h('div', { class: 'card' });
  card.appendChild(h('h3', {}, 'Azure DevOps'));
  card.appendChild(h('p', { class: 'muted' }, 'Organisation : fstq.visualstudio.com'));
  const status = h('p', { class: 'muted' }, 'Chargement de la connexion…');
  card.appendChild(status);

  card.appendChild(h('h3', {}, 'Azure CLI'));
  card.appendChild(
    h('p', {}, [
      'Connecte-toi avec ton compte Microsoft dans un terminal : ',
      h('code', {}, 'az login --allow-no-subscriptions'),
      ', puis sélectionne cette connexion ici.',
    ]),
  );
  const cliButton = h('button', { class: 'icon-button', type: 'button' }, [icon('person', { size: 15 }), 'Utiliser Azure CLI']);
  card.appendChild(cliButton);

  card.appendChild(h('h3', {}, 'Jeton personnel (PAT)'));
  card.appendChild(
    h('p', { class: 'muted' }, "Le jeton est conservé dans le coffre sécurisé de cet ordinateur. Il doit avoir les droits de lecture des projets, éléments de travail et dépôts."),
  );
  const form = h('form', { class: 'action-form' });
  const token = h('input', { type: 'password', name: 'token', autocomplete: 'off', required: 'true' });
  form.appendChild(h('label', {}, ['Jeton personnel', token]));
  const patButton = h('button', { type: 'submit' }, 'Enregistrer et vérifier le jeton');
  form.appendChild(patButton);
  card.appendChild(form);

  const message = h('p', { 'aria-live': 'polite' });
  card.appendChild(message);
  const disconnectButton = h('button', { type: 'button' }, 'Déconnecter du hub');
  card.appendChild(disconnectButton);
  card.appendChild(h('p', { class: 'muted' }, 'La déconnexion retire le jeton du hub, sans déconnecter Azure CLI des autres outils.'));

  content.appendChild(card);
  renderShell('connexions', content);

  for (const button of [cliButton, patButton, disconnectButton]) button.disabled = true;

  const labels = { cli: 'Azure CLI', pat: 'jeton personnel', none: 'aucune' };
  function showMethod(method) {
    status.textContent = `Méthode active : ${labels[method]}`;
  }
  async function changeConnection(body) {
    for (const button of [cliButton, patButton, disconnectButton]) button.disabled = true;
    message.className = 'muted';
    message.textContent = 'Vérification en cours…';
    try {
      const result = await api('/api/connections/azure-devops', { method: 'POST', body });
      token.value = '';
      showMethod(result.method);
      message.textContent = result.method === 'none' ? 'Connexion supprimée du hub.' : 'Connexion vérifiée et enregistrée.';
    } catch (err) {
      message.className = 'error';
      message.textContent = err.message;
    } finally {
      for (const button of [cliButton, patButton, disconnectButton]) button.disabled = false;
    }
  }
  cliButton.addEventListener('click', () => changeConnection({ method: 'cli' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    changeConnection({ method: 'pat', token: token.value });
  });
  disconnectButton.addEventListener('click', () => changeConnection({ method: 'none' }));

  try {
    const result = await api('/api/connections/azure-devops');
    showMethod(result.method);
  } catch (err) {
    status.className = 'error';
    status.textContent = `Impossible de lire la connexion : ${err.message}`;
  } finally {
    for (const button of [cliButton, patButton, disconnectButton]) button.disabled = false;
  }
}

// ---------- copilot actions ----------

async function selectAction(id) {
  state.selectedActionId = id;
  state.formValues = {};
  const action = findSelectedAction();
  if (!action) return renderOverview({});
  if (action.fields.length === 0) {
    await showPreview();
  } else {
    renderForm(action);
  }
}

function renderForm(action) {
  const content = h('div', {});
  content.appendChild(h('div', { class: 'page-header' }, [h('div', {}, [h('h1', {}, action.label), h('div', { class: 'sub' }, action.description)])]));

  const form = h('form', { class: 'action-form' });
  const inputs = {};

  for (const field of action.fields) {
    const control = field.multiline ? h('textarea', { name: field.name, rows: '6' }) : h('input', { type: 'text', name: field.name });
    inputs[field.name] = control;
    form.appendChild(h('label', {}, [field.label + (field.required ? ' *' : ''), control]));
  }

  const error = h('p', { class: 'error' });
  error.style.display = 'none';
  form.appendChild(error);

  const row = h('div', { class: 'row' });
  row.appendChild(h('button', { type: 'submit', class: 'primary' }, "Voir l'aperçu"));
  row.appendChild(h('button', { type: 'button', onclick: () => renderOverview({}) }, 'Retour'));
  form.appendChild(row);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const missing = action.fields.find((f) => f.required && !inputs[f.name].value.trim());
    if (missing) {
      error.textContent = `${missing.label} est obligatoire.`;
      error.style.display = 'block';
      return;
    }
    state.formValues = {};
    for (const field of action.fields) {
      state.formValues[field.name] = inputs[field.name].value;
    }
    await showPreview();
  });

  content.appendChild(form);
  renderShell(`action:${action.id}`, content);
}

async function showPreview() {
  const action = findSelectedAction();
  let data;
  try {
    data = await api(`/api/actions/${action.id}/preview`, { method: 'POST', body: state.formValues });
  } catch (err) {
    alert(err.message);
    return;
  }
  renderPreview(action, data.command);
}

function renderPreview(action, command) {
  const content = h('div', {});
  content.appendChild(h('div', { class: 'page-header' }, h('h1', {}, `Aperçu — ${action.label}`)));

  const card = h('div', { class: 'card' });
  card.appendChild(h('p', {}, ['agent : ', h('strong', {}, action.agent)]));
  card.appendChild(h('p', {}, `outils autorisés : ${action.effectiveAllowTools.join(', ')}`));
  if (action.effectiveDenyTools.length > 0) {
    card.appendChild(h('p', {}, `outils refusés : ${action.effectiveDenyTools.join(', ')}`));
  }
  card.appendChild(h('p', { class: 'muted' }, 'commande exacte :'));
  const pre = h('pre', { class: 'command' });
  pre.textContent = command.displayCommand;
  card.appendChild(pre);

  const row = h('div', { class: 'row' });
  row.appendChild(h('button', { class: 'primary', onclick: () => startLocal(action) }, 'Lancer ici'));
  row.appendChild(h('button', { onclick: () => (action.fields.length > 0 ? renderForm(action) : renderOverview({})) }, 'Annuler'));
  card.appendChild(row);

  content.appendChild(card);
  renderShell(`action:${action.id}`, content);
}

async function startLocal(action) {
  let data;
  try {
    data = await api(`/api/actions/${action.id}/start-local`, { method: 'POST', body: state.formValues });
  } catch (err) {
    alert(err.message);
    return;
  }
  renderTerminal(data.sessionId, data.displayCommand);
}

function renderTerminal(sessionId, displayCommand) {
  const content = h('div', { class: 'screen-terminal' });
  content.appendChild(h('div', { class: 'page-header' }, h('h1', {}, 'Session Copilot')));
  const pre = h('pre', { class: 'command' });
  pre.textContent = displayCommand;
  content.appendChild(pre);
  const status = h('p', { class: 'muted' }, 'session en cours…');
  content.appendChild(status);
  const termEl = h('div', { class: 'terminal' });
  content.appendChild(termEl);

  const backBtn = h('button', { disabled: 'true', onclick: () => renderOverview({}) }, "Retour à l'accueil");
  content.appendChild(h('div', { class: 'row' }, backBtn));

  renderShell('overview', content);

  const term = new Terminal({ convertEol: true, cursorBlink: true });
  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  term.open(termEl);
  fitAddon.fit();

  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${protocol}://${location.host}/pty?session=${encodeURIComponent(sessionId)}`);

  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
  });

  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'data') {
      term.write(message.data);
    } else if (message.type === 'exit') {
      status.textContent = `Terminé (code ${message.exitCode})`;
      backBtn.removeAttribute('disabled');
    }
  });

  ws.addEventListener('close', () => {
    backBtn.removeAttribute('disabled');
  });

  term.onData((data) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'input', data }));
    }
  });

  window.addEventListener('resize', () => {
    fitAddon.fit();
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    }
  });
}

// ---------- boot ----------

async function init() {
  try {
    await loadState();
    await renderOverview({});
  } catch (err) {
    appEl.textContent = `Erreur de chargement : ${err.message}`;
  }
}

init();

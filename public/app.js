import { Terminal } from '/vendor/xterm/xterm.mjs';
import { FitAddon } from '/vendor/xterm-addon-fit/addon-fit.mjs';

const appEl = document.getElementById('app');
const SHOW_COPILOT_ACTIONS = false;

const state = {
  repoContext: null,
  resolvedActions: [],
  selectedActionId: null,
  formValues: {},
};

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

function renderScreen(screenEl) {
  appEl.innerHTML = '';
  appEl.appendChild(screenEl);
}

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

function renderHome() {
  const ctx = state.repoContext;
  const container = h('div', { class: 'screen' });
  container.appendChild(h('header', { class: 'home-header' }, [
    h('h1', {}, 'copilot-hub'),
    h('button', { class: 'secondary account-button', 'aria-label': 'Compte et connexions', onclick: renderConnections }, '👤 Connexions'),
  ]));
  container.appendChild(renderAzureDashboard());

  if (!SHOW_COPILOT_ACTIONS) {
    renderScreen(container);
    return;
  }

  if (!ctx.inGitRepo) {
    container.appendChild(
      h(
        'p',
        { class: 'warn' },
        "hub n'est pas lance depuis un repo git. Clone le repo voulu puis relance `hub` depuis ce dossier.",
      ),
    );
    renderScreen(container);
    return;
  }

  function renderAzureDashboard() {
    const section = h('section', { class: 'azure-dashboard' });
    section.appendChild(h('h2', {}, 'Azure DevOps'));
    const content = h('div');
    const button = h('button', { class: 'secondary' }, 'Actualiser');
    async function loadDashboard() {
      button.disabled = true;
      content.className = '';
      content.textContent = 'Chargement Azure DevOps…';
      try {
        const data = await api('/api/azure-devops');
        content.innerHTML = '';
        for (const error of data.errors) {
          content.appendChild(h('p', { class: 'error' }, `${error.project} — ${error.section} : ${error.message}`));
        }
        const renderList = (title, items, describe) => {
          content.appendChild(h('h3', {}, `${title} (${items.length})`));
          if (items.length === 0) {
            content.appendChild(h('p', { class: 'muted' }, 'Aucun résultat disponible.'));
            return;
          }
          const list = h('ul', { class: 'azure-list' });
          for (const item of items) {
            const link = h('a', { href: item.url, target: '_blank', rel: 'noopener noreferrer' }, `#${item.id} ${item.title}`);
            list.appendChild(h('li', {}, [link, h('div', { class: 'muted' }, describe(item))]));
          }
          content.appendChild(list);
        };
        renderList('Éléments de travail attribués', data.workItems, (item) => `${item.project} · ${item.type} · ${item.state}`);
        renderList('Mes PR ouvertes', data.pullRequests, (item) => `${item.project} · ${item.repository}`);
      } catch (err) {
        content.textContent = `Erreur Azure DevOps : ${err.message}`;
        content.className = 'error';
      } finally {
        button.disabled = false;
      }
    }
    button.addEventListener('click', loadDashboard);
    section.appendChild(button);
    section.appendChild(content);
    loadDashboard();
    return section;
  }

  const repoLabel = ctx.remote ? `${ctx.remote.owner}/${ctx.remote.repo}` : '(sans remote origin)';
  const statusClass = ctx.isClean ? 'status-clean' : 'status-dirty';
  const statusLabel = ctx.isClean ? 'propre' : 'modifications non commitees';

  container.appendChild(
    h('p', { class: 'repo-info' }, [
      `${repoLabel} · branche `,
      h('strong', {}, ctx.branch),
      ' · ',
      h('span', { class: statusClass }, statusLabel),
      ctx.detectedStacks.length > 0 ? ` · stack: ${ctx.detectedStacks.join(', ')}` : '',
    ]),
  );

  const list = h('div', { class: 'action-list' });
  for (const action of state.resolvedActions.filter((a) => a.modes.includes('local'))) {
    list.appendChild(
      h('button', { class: 'action-button', onclick: () => selectAction(action.id) }, action.label),
    );
  }
  container.appendChild(list);
  renderScreen(container);
}

async function renderConnections() {
  const container = h('div', { class: 'screen' });
  container.appendChild(h('h1', {}, 'Compte et connexions'));
  container.appendChild(h('h2', {}, 'Azure DevOps'));
  container.appendChild(h('p', { class: 'muted' }, 'Organisation : fstq.visualstudio.com'));
  const status = h('p', { class: 'muted' }, 'Chargement de la connexion…');
  container.appendChild(status);

  container.appendChild(h('h3', {}, 'Azure CLI'));
  container.appendChild(h('p', {}, [
    'Connecte-toi avec ton compte Microsoft dans un terminal : ',
    h('code', {}, 'az login --allow-no-subscriptions'),
    ', puis sélectionne cette connexion ici.',
  ]));
  const cliButton = h('button', { class: 'secondary', type: 'button' }, 'Utiliser Azure CLI');
  container.appendChild(cliButton);

  container.appendChild(h('h3', {}, 'Jeton personnel (PAT)'));
  container.appendChild(h('p', { class: 'muted' }, "Le jeton est conservé dans le coffre sécurisé de cet ordinateur. Il doit avoir les droits de lecture des projets, éléments de travail et dépôts."));
  const form = h('form', { class: 'action-form' });
  const token = h('input', { type: 'password', name: 'token', autocomplete: 'off', required: 'true' });
  form.appendChild(h('label', {}, ['Jeton personnel', token]));
  const patButton = h('button', { class: 'secondary', type: 'submit' }, 'Enregistrer et vérifier le jeton');
  form.appendChild(patButton);
  container.appendChild(form);

  const message = h('p', { 'aria-live': 'polite' });
  container.appendChild(message);
  const disconnectButton = h('button', { class: 'secondary', type: 'button' }, 'Déconnecter du hub');
  container.appendChild(disconnectButton);
  container.appendChild(h('p', { class: 'muted' }, "La déconnexion retire le jeton du hub, sans déconnecter Azure CLI des autres outils."));
  container.appendChild(h('div', { class: 'row' }, h('button', { class: 'secondary', onclick: renderHome }, "Retour à l'accueil")));
  renderScreen(container);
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

async function selectAction(id) {
  state.selectedActionId = id;
  state.formValues = {};
  const action = findSelectedAction();
  if (action.fields.length === 0) {
    await showPreview();
  } else {
    renderForm(action);
  }
}

function renderForm(action) {
  const container = h('div', { class: 'screen' });
  container.appendChild(h('h1', {}, action.label));
  container.appendChild(h('p', { class: 'muted' }, action.description));

  const form = h('form', { class: 'action-form' });
  const inputs = {};

  for (const field of action.fields) {
    const control = field.multiline
      ? h('textarea', { name: field.name, rows: '6' })
      : h('input', { type: 'text', name: field.name });
    inputs[field.name] = control;
    form.appendChild(h('label', {}, [field.label + (field.required ? ' *' : ''), control]));
  }

  const error = h('p', { class: 'error' });
  error.style.display = 'none';
  form.appendChild(error);

  const row = h('div', { class: 'row' });
  row.appendChild(h('button', { type: 'submit', class: 'primary' }, "Voir l'apercu"));
  row.appendChild(h('button', { type: 'button', class: 'secondary', onclick: renderHome }, 'Retour'));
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

  container.appendChild(form);
  renderScreen(container);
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
  const container = h('div', { class: 'screen' });
  container.appendChild(h('h1', {}, `Apercu — ${action.label}`));
  container.appendChild(h('p', {}, ['agent : ', h('strong', {}, action.agent)]));
  container.appendChild(h('p', {}, `outils autorises : ${action.effectiveAllowTools.join(', ')}`));
  if (action.effectiveDenyTools.length > 0) {
    container.appendChild(h('p', {}, `outils refuses : ${action.effectiveDenyTools.join(', ')}`));
  }
  container.appendChild(h('p', { class: 'muted' }, 'commande exacte :'));
  const pre = h('pre', { class: 'command' });
  pre.textContent = command.displayCommand;
  container.appendChild(pre);

  const row = h('div', { class: 'row' });
  row.appendChild(h('button', { class: 'primary', onclick: () => startLocal(action) }, 'Lancer ici'));
  row.appendChild(
    h(
      'button',
      {
        class: 'secondary',
        onclick: () => (action.fields.length > 0 ? renderForm(action) : renderHome()),
      },
      'Annuler',
    ),
  );
  container.appendChild(row);

  renderScreen(container);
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
  const container = h('div', { class: 'screen screen-terminal' });
  const pre = h('pre', { class: 'command' });
  pre.textContent = displayCommand;
  container.appendChild(pre);
  const status = h('p', { class: 'muted' }, 'session en cours…');
  container.appendChild(status);
  const termEl = h('div', { class: 'terminal' });
  container.appendChild(termEl);

  const backBtn = h('button', { class: 'secondary', disabled: 'true', onclick: renderHome }, "Retour a l'accueil");
  container.appendChild(h('div', { class: 'row' }, backBtn));

  renderScreen(container);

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
      status.textContent = `Termine (code ${message.exitCode})`;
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

async function init() {
  try {
    await loadState();
    renderHome();
  } catch (err) {
    appEl.textContent = `Erreur de chargement : ${err.message}`;
  }
}

init();

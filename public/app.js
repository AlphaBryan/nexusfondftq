import { Terminal } from '/vendor/xterm/xterm.mjs';
import { FitAddon } from '/vendor/xterm-addon-fit/addon-fit.mjs';

const appEl = document.getElementById('app');
const MY_COURT_FILTER = '__my_court__';
const ANALYST_FILTER = '__analyst__';

const state = {
  repoContext: null,
  resolvedActions: [],
  selectedActionId: null,
  formValues: {},
  azure: null,
  azureError: null,
  azureLoadedAt: 0,
  azureConnectionRevision: null,
  activeNav: 'overview',
  dashboardVisible: false,
  workItemFilter: MY_COURT_FILTER,
  expandedWorkItems: new Set(),
  calendar: null,
  calendarWeek: 'current',
  calendarEditing: null,
  calendarDate: null,
  calendarFormOpen: false,
  calendarStatus: '',
};

let azureRequest = null;
let calendarSync = null;
let calendarTimer = null;
let calendarLastSyncAt = 0;
let azureGeneration = 0;
const AZURE_REFRESH_INTERVAL = 60_000;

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
  calendar: '<rect x="3" y="4.5" width="14" height="12.5" rx="1.5"/><path d="M6.5 2.5v4M13.5 2.5v4M3 8h14M6.5 11h2M11.5 11h2M6.5 14h2"/>',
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
  state.azureConnectionRevision = data.azureConnectionRevision;
  restoreAzureCache();
}

function findSelectedAction() {
  return state.resolvedActions.find((a) => a.id === state.selectedActionId);
}

// ---------- shell ----------

const SHOW_COPILOT_SECTION = false;

const NAV_SECTIONS = [
  {
    group: 'Vue',
    items: [{ id: 'overview', label: 'Overview', icon: 'overview' }, { id: 'calendar', label: 'Calendrier', icon: 'calendar' }],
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

function renderShell(activeNavId, contentEl, dashboardVisible = false) {
  state.activeNav = activeNavId;
  state.dashboardVisible = dashboardVisible;
  const rail = h('div', { class: 'rail' });
  rail.appendChild(
    h('div', { class: 'brand' }, [icon('overview', { filled: false, size: 16 }), h('span', {}, 'Nexus-Fondftq')]),
  );

  for (const section of NAV_SECTIONS) {
    rail.appendChild(h('div', { class: 'nav-group' }, section.group));
    for (const item of section.items) {
      const isActive = item.id === activeNavId;
      const button = h(
        'button',
        {
          class: `nav-item${isActive ? ' active' : ''}`,
          'aria-label': item.label,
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
  if (navId === 'calendar') return openCalendar();
  if (navId === 'workitems') return renderOverview({ focus: 'workitems' });
  if (navId === 'pullrequests') return renderOverview({ focus: 'pullrequests' });
  return renderOverview({});
}

// ---------- calendrier ----------

function calendarDate(value, offset = 0) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function calendarLabel(value, options) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-CA', options).format(new Date(year, month - 1, day));
}

async function openCalendar() {
  renderShell('calendar', h('div', {}, [
    h('div', { class: 'page-header' }, h('h1', {}, 'Calendrier')),
    h('p', { class: 'muted', 'aria-live': 'polite' }, 'Chargement du calendrier…'),
  ]));
  try {
    state.calendar = await api('/api/calendar');
    if (state.activeNav === 'calendar') {
      renderCalendar();
      syncCalendar();
      if (!calendarTimer) {
        calendarTimer = window.setInterval(() => {
          const today = new Date();
          const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
          if (state.activeNav !== 'calendar') return;
          if (state.calendar?.range.today !== localToday) {
            if (!state.calendarFormOpen) openCalendar();
          } else if (Date.now() - calendarLastSyncAt >= 300_000) {
            syncCalendar();
          }
        }, 60_000);
      }
    }
  } catch (error) {
    if (state.activeNav === 'calendar') {
      renderShell('calendar', h('div', {}, [
        h('div', { class: 'page-header' }, h('h1', {}, 'Calendrier')),
        h('p', { class: 'error', role: 'alert' }, error.message),
        h('button', { type: 'button', onclick: openCalendar }, 'Réessayer'),
      ]));
    }
  }
}

function syncCalendar() {
  if (calendarSync) return calendarSync;
  calendarLastSyncAt = Date.now();
  const date = state.calendar.range.today;
  const weekday = new Date(...date.split('-').map((part, index) => Number(part) - (index === 1 ? 1 : 0))).getDay();
  if (weekday === 0 || weekday === 6) return Promise.resolve();
  const request = (async () => {
    try {
      if (!state.azureLoadedAt || Date.now() - state.azureLoadedAt >= AZURE_REFRESH_INTERVAL || state.azureError) await refreshAzure();
      if (!state.azure || state.azureError) throw new Error(state.azureError ?? 'Azure DevOps est indisponible.');
      const failures = state.azure.errors.filter((error) => error.section !== 'Pull requests');
      if (failures.length) throw new Error('Certaines tâches Azure sont indisponibles. Réessaie après l’actualisation.');
      const items = groupWorkItems(state.azure.workItems, state.azure.contextParents ?? [])
        .filter((group) => isInMyCourt(group.item))
        .map(({ item }) => ({ title: item.title, workItemId: item.id, url: item.url }));
      const result = await api('/api/calendar/sync', { method: 'POST', body: { date, items } });
      state.calendarStatus = result.added ? `${result.added} tâche(s) de ta cour ajoutée(s) aujourd’hui.` : '';
      if (result.added) state.calendar = await api('/api/calendar');
      if (state.activeNav === 'calendar' && !state.calendarFormOpen) renderCalendar();
      else if (state.activeNav === 'calendar') {
        const status = document.getElementById('calendar-status');
        if (status) status.textContent = state.calendarStatus;
      }
    } catch (error) {
      state.calendarStatus = `Ajout automatique indisponible : ${error.message} Tu peux toujours saisir une tâche manuellement.`;
      if (state.activeNav === 'calendar') {
        const status = document.getElementById('calendar-status');
        if (status) status.textContent = state.calendarStatus;
      }
    }
  })().finally(() => { if (calendarSync === request) calendarSync = null; });
  calendarSync = request;
  return request;
}

function renderCalendar() {
  const { entries, range } = state.calendar;
  const start = state.calendarWeek === 'current' ? range.currentWeek : range.start;
  const end = calendarDate(start, 4);
  const editing = state.calendarEditing;
  const selectedDate = editing?.date ?? state.calendarDate;
  const date = selectedDate && selectedDate >= range.start && selectedDate <= range.today
    ? selectedDate : (state.calendarWeek === 'current' ? range.today : start);
  const uniqueTasks = groupWorkItems(state.azure?.workItems ?? [], state.azure?.contextParents ?? [])
    .map((group) => group.item)
    .filter((item) => item.url);
  if (editing?.workItemId && !uniqueTasks.some((item) => item.id === editing.workItemId)) {
    uniqueTasks.push({ id: editing.workItemId, title: editing.title, url: editing.url });
  }
  uniqueTasks.sort((a, b) => a.title.localeCompare(b.title, 'fr'));

  const selector = h('select', { id: 'calendar-task' }, [
    h('option', { value: '' }, 'Saisie manuelle'),
    ...uniqueTasks.map((item) => h('option', { value: String(item.id) }, `#${item.id} — ${item.title}`)),
  ]);
  selector.value = editing?.workItemId ? String(editing.workItemId) : '';
  const title = h('input', { id: 'calendar-title', type: 'text', maxlength: '500', placeholder: 'Ex. Réunion d’équipe' });
  title.value = editing?.workItemId ? '' : (editing?.title ?? '');
  const titleField = h('label', { class: 'calendar-field' }, [h('span', {}, 'Nom de la tâche'), title]);
  titleField.hidden = Boolean(selector.value);
  title.required = !selector.value;
  selector.addEventListener('change', () => {
    titleField.hidden = Boolean(selector.value);
    title.required = !selector.value;
  });
  const dateInput = h('input', { id: 'calendar-date', type: 'date', min: range.start, max: range.today, required: 'true' });
  dateInput.value = date;
  const hours = h('input', { id: 'calendar-hours', type: 'number', min: '0', max: '24', step: 'any', placeholder: 'Facultatif' });
  if (editing?.hours !== undefined) hours.value = String(editing.hours);
  const feedback = h('p', { class: 'error calendar-feedback', role: 'alert' }, '');
  const submit = h('button', { type: 'submit', class: 'primary' }, editing ? 'Enregistrer les modifications' : 'Ajouter');
  const form = h('form', { class: 'calendar-form' }, [
    h('h2', {}, editing ? 'Modifier l’entrée' : 'Ajouter une tâche'),
    h('div', { class: 'calendar-fields' }, [
      h('label', { class: 'calendar-field' }, [h('span', {}, 'Jour'), dateInput]),
      h('label', { class: 'calendar-field calendar-task-field' }, [h('span', {}, 'Tâche Azure DevOps ou saisie manuelle'), selector]),
      titleField,
      h('label', { class: 'calendar-field calendar-hours-field' }, [h('span', {}, 'Heures (facultatif)'), hours]),
    ]),
    !state.azure ? h('p', { class: 'muted' }, 'Les tâches Azure ne sont pas chargées. La saisie manuelle reste disponible.') : h('span'),
    feedback,
    h('div', { class: 'calendar-actions' }, [
      submit,
      h('button', { type: 'button', onclick: () => { state.calendarEditing = null; state.calendarFormOpen = false; renderCalendar(); } }, 'Annuler'),
    ]),
  ]);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const item = uniqueTasks.find((task) => String(task.id) === selector.value);
    const body = { date: dateInput.value, title: item ? item.title : title.value };
    if (item) { body.workItemId = item.id; body.url = item.url; }
    if (hours.value !== '') body.hours = Number(hours.value);
    submit.disabled = true;
    feedback.textContent = '';
    try {
      await api(editing ? `/api/calendar/${editing.id}` : '/api/calendar', { method: editing ? 'PUT' : 'POST', body });
      state.calendarEditing = null;
      state.calendarFormOpen = false;
      state.calendarDate = dateInput.value;
      state.calendarWeek = dateInput.value < range.currentWeek ? 'previous' : 'current';
      if (state.activeNav === 'calendar') await openCalendar();
    } catch (error) {
      feedback.textContent = error.message;
      submit.disabled = false;
    }
  });

  const weekButtons = h('div', { class: 'filter-row calendar-week-controls', 'aria-label': 'Semaine affichée' }, [
    ...[['previous', 'Semaine précédente'], ['current', 'Semaine courante']].map(([value, label]) =>
      h('button', {
        type: 'button', class: `filter-chip${state.calendarWeek === value ? ' active' : ''}`,
        'aria-pressed': String(state.calendarWeek === value),
        onclick: () => { state.calendarWeek = value; state.calendarEditing = null; state.calendarDate = null; state.calendarFormOpen = false; renderCalendar(); },
      }, label)),
  ]);
  const days = h('div', { class: 'calendar-days' });
  for (let offset = 0; offset < 7; offset++) {
    const day = calendarDate(start, offset);
    const future = day > range.today;
    const dayEntries = entries.filter((entry) => entry.date === day);
    if (offset >= 5 && !dayEntries.length) continue;
    const rows = dayEntries.map((entry) => {
      const name = entry.url
        ? h('a', { href: entry.url, target: '_blank', rel: 'noopener noreferrer' }, `#${entry.workItemId} — ${entry.title}`)
        : h('span', {}, entry.title);
      const deleteButton = h('button', { type: 'button', onclick: async () => {
        if (!window.confirm('Supprimer cette entrée du calendrier ?')) return;
        deleteButton.disabled = true;
        try {
          await api(`/api/calendar/${entry.id}`, { method: 'DELETE', body: {} });
          if (state.calendarEditing?.id === entry.id) state.calendarEditing = null;
          if (state.activeNav === 'calendar') await openCalendar();
        } catch (error) {
          state.calendarStatus = error.message;
          const status = document.getElementById('calendar-status');
          if (status) status.textContent = error.message;
          deleteButton.disabled = false;
        }
      } }, 'Supprimer');
      return h('li', { class: 'calendar-entry' }, [
        h('div', { class: 'calendar-entry-name' }, name),
        h('span', { class: 'calendar-entry-hours' }, entry.hours === undefined ? '—' : `${entry.hours} h`),
        h('div', { class: 'calendar-entry-actions' }, [
          h('button', { type: 'button', onclick: () => { state.calendarEditing = entry; state.calendarFormOpen = true; renderCalendar(); document.getElementById('calendar-task').focus(); } }, 'Modifier'),
          deleteButton,
        ]),
      ]);
    });
    days.appendChild(h('section', { class: `calendar-day${future ? ' is-future' : ''}` }, [
      h('div', { class: 'calendar-day-heading' }, [
        h('h3', {}, calendarLabel(day, { weekday: 'long', day: 'numeric', month: 'short' })),
        h('span', { class: 'muted' }, day === range.today ? 'Aujourd’hui' : future ? 'À venir' : ''),
      ]),
      rows.length ? h('ul', { class: 'calendar-entries' }, rows) : h('p', { class: 'calendar-empty' }, future ? 'Jour à venir' : 'Aucune tâche inscrite'),
      ...(!future ? [h('button', { type: 'button', class: 'calendar-add-day', onclick: () => {
        state.calendarEditing = null; state.calendarDate = day; state.calendarFormOpen = true; renderCalendar();
        document.getElementById('calendar-task').focus();
      } }, 'Ajouter une tâche')] : []),
    ]));
  }
  renderShell('calendar', h('div', {}, [
    h('div', { class: 'page-header' }, [
      h('div', {}, [h('h1', {}, 'Calendrier'), h('div', { class: 'sub' }, 'Tes tâches de la semaine, conservées sur ce poste pendant deux semaines.')]),
      h('button', { type: 'button', class: 'primary', onclick: () => {
        state.calendarEditing = null; state.calendarDate = state.calendarWeek === 'current' ? range.today : start;
        state.calendarFormOpen = true; renderCalendar(); document.getElementById('calendar-task').focus();
      } }, 'Ajouter une tâche'),
    ]),
    h('div', { class: 'calendar-toolbar' }, [
      h('p', { class: 'calendar-period' }, `${calendarLabel(start, { day: 'numeric', month: 'long' })} au ${calendarLabel(end, { day: 'numeric', month: 'long', year: 'numeric' })}`),
      weekButtons,
    ]),
    h('p', { class: 'calendar-status muted', id: 'calendar-status', role: 'status' }, state.calendarStatus || 'Les tâches dans ta cour sont ajoutées automatiquement pour aujourd’hui, à l’ouverture du calendrier.'),
    ...(state.calendarFormOpen ? [form] : []),
    days,
  ]));
}

// ---------- overview ----------

const ATTENTION_DAYS = 7;
const STALE_DAYS = 14;
const FRESH_HOURS = 48;
const DEVELOPER_WORK_ITEM_STATES = new Set(['active', 'actif', 'revue de code', 'prêt au sprint', 'new']);

function isInMyCourt(item) {
  const itemState = item.state.trim().toLowerCase();
  return DEVELOPER_WORK_ITEM_STATES.has(itemState);
}

function isTestableByAnalyst(item) {
  return /(^|[^\p{L}\p{N}])ti(?=$|[^\p{L}\p{N}])/iu.test(item.state);
}

function groupWorkItems(items, parents) {
  const assignedIds = new Set(items.map((item) => item.id));
  const byId = new Map([...parents, ...items].map((item) => [item.id, item]));
  const nodes = new Map();
  const roots = new Map();

  for (const item of items) {
    let path = [item];
    const visited = new Set([item.id]);
    while ((path.at(-1).type ?? '').trim().toLowerCase() === 'task' && path.at(-1).parentId) {
      const child = path.at(-1);
      if (visited.has(child.parentId)) {
        path = [item];
        break;
      }
      visited.add(child.parentId);
      const parent = byId.get(child.parentId) ?? {
        id: child.parentId,
        title: 'Parent inaccessible',
        state: 'Indisponible',
        project: child.project,
        changedDate: null,
      };
      path.push(parent);
    }

    for (const entry of path) {
      if (!nodes.has(entry.id)) nodes.set(entry.id, { item: entry, children: [], contextOnly: !assignedIds.has(entry.id) });
    }
    for (let i = path.length - 1; i > 0; i--) {
      const parent = nodes.get(path[i].id);
      const child = nodes.get(path[i - 1].id);
      if (!parent.children.includes(child)) parent.children.push(child);
    }
    const root = nodes.get(path.at(-1).id);
    roots.set(root.item.id, root);
  }
  return sortByLatestUpdate([...roots.values()]);
}

function sortByLatestUpdate(nodes) {
  nodes.sort((a, b) => {
    const first = Date.parse(a.item.changedDate);
    const second = Date.parse(b.item.changedDate);
    if (Number.isNaN(first)) return Number.isNaN(second) ? 0 : 1;
    if (Number.isNaN(second)) return -1;
    return second - first;
  });
  for (const node of nodes) sortByLatestUpdate(node.children);
  return nodes;
}

function daysSince(iso) {
  return (Date.now() - Date.parse(iso)) / 86_400_000;
}

function relativeTime(iso) {
  const days = daysSince(iso);
  if (!Number.isFinite(days)) return 'Date inconnue';
  if (days < 1) return "aujourd'hui";
  if (days < 2) return 'hier';
  return `il y a ${Math.floor(days)} j`;
}

function itemFlag(iso) {
  const days = daysSince(iso);
  if (!Number.isFinite(days)) return 'quiet';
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

function renderRackRow(item, contextOnly = false, toggle = null) {
  const flag = itemFlag(item.changedDate);
  const title = `${item.title}${contextOnly ? ' (parent)' : ''}`;
  let titleContent = title;
  if (toggle) {
    const titleLabel = h('span', { class: 'work-item-title-label' }, title);
    const titleLink = item.url
      ? h('a', { class: 'work-item-title-link', href: item.url, target: '_blank', rel: 'noopener noreferrer' }, titleLabel)
      : titleLabel;
    titleContent = [titleLink, toggle];
  }
  return strip({
    clipFlag: flag === 'quiet' ? null : flag,
    href: toggle ? null : item.url,
    cells: [
      h('span', { class: 'c-id' }, `#${item.id}`),
      h('span', { class: 'c-title' }, titleContent),
      h('span', { class: 'c-project' }, item.project),
      h('span', { class: 'c-state' }, item.state),
      h('span', { class: 'c-when' }, relativeTime(item.changedDate)),
    ],
  });
}

function renderWorkItemGroup(node) {
  if (!node.children.length) return renderRackRow(node.item, node.contextOnly);

  const expanded = state.expandedWorkItems.has(node.item.id);
  const children = h('div', { class: 'work-item-children' }, node.children.map(renderWorkItemGroup));
  children.hidden = !expanded;
  const toggle = h('button', {
    type: 'button',
    class: 'work-item-toggle',
    'aria-expanded': String(expanded),
    'aria-label': `Sous-tâches de #${node.item.id}`,
    onclick: () => {
      children.hidden = !children.hidden;
      toggle.setAttribute('aria-expanded', String(!children.hidden));
      if (children.hidden) state.expandedWorkItems.delete(node.item.id);
      else state.expandedWorkItems.add(node.item.id);
    },
  }, `Sous-tâches (${node.children.length})`);
  return h('div', { class: 'work-item-group' }, [
    h('div', { class: node.item.url ? 'work-item-row is-link' : 'work-item-row' }, [renderRackRow(node.item, node.contextOnly, toggle)]),
    children,
  ]);
}

const SEEN_WORKITEMS_KEY = 'copilot-hub:seen-workitems';
const SEEN_PR_COMMENTS_KEY = 'copilot-hub:seen-pr-comments';
const AZURE_CACHE_KEY = 'copilot-hub:azure-dashboard';

function isCachedDashboard(data) {
  const isWorkItem = (item) => item && typeof item.id === 'number'
    && ['title', 'state', 'project', 'url', 'changedDate'].every((field) => typeof item[field] === 'string')
    && (item.type === undefined || typeof item.type === 'string');
  const isPullRequest = (pr) => pr && typeof pr.id === 'number' && typeof pr.commentCount === 'number'
    && ['title', 'project', 'repository', 'url'].every((field) => typeof pr[field] === 'string');
  const isError = (err) => err && ['project', 'section', 'message'].every((field) => typeof err[field] === 'string');
  return data && Array.isArray(data.workItems) && data.workItems.every(isWorkItem)
    && (data.contextParents === undefined || (Array.isArray(data.contextParents) && data.contextParents.every(isWorkItem)))
    && Array.isArray(data.pullRequests) && data.pullRequests.every(isPullRequest)
    && Array.isArray(data.errors) && data.errors.every(isError);
}

function clearAzureCache() {
  try {
    sessionStorage.removeItem(AZURE_CACHE_KEY);
  } catch (err) {
    console.warn('Impossible de supprimer le cache Azure DevOps de cet onglet.', err);
  }
}

function restoreAzureCache() {
  if (typeof state.azureConnectionRevision !== 'string') return;
  try {
    const raw = sessionStorage.getItem(AZURE_CACHE_KEY);
    if (!raw) return;
    const cached = JSON.parse(raw);
    if (cached.revision !== state.azureConnectionRevision) {
      clearAzureCache();
      return;
    }
    if (!isCachedDashboard(cached.dashboard)) throw new Error('Données en cache invalides.');
    updateAzure(cached.dashboard);
  } catch (err) {
    console.warn('Impossible de restaurer le cache Azure DevOps de cet onglet.', err);
    clearAzureCache();
  }
}

function saveAzureCache(data) {
  if (typeof data.azureConnectionRevision !== 'string') return;
  try {
    sessionStorage.setItem(AZURE_CACHE_KEY, JSON.stringify({
      revision: data.azureConnectionRevision,
      dashboard: data,
    }));
  } catch (err) {
    console.warn('Impossible de conserver le cache Azure DevOps de cet onglet.', err);
  }
}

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
    const data = await api('/api/azure-devops');
    return data;
  } catch (err) {
    throw new Error(`Impossible d'actualiser Azure DevOps : ${err.message}`);
  }
}

function updateAzure(data) {
  state.azure = data;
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

function refreshAzure() {
  if (azureRequest) return azureRequest;
  const generation = azureGeneration;
  const request = loadAzure()
    .then((data) => {
      if (generation !== azureGeneration) return;
      state.azureConnectionRevision = data.azureConnectionRevision;
      updateAzure(data);
      saveAzureCache(data);
      state.azureError = null;
      state.azureLoadedAt = Date.now();
    })
    .catch((err) => {
      if (generation === azureGeneration) state.azureError = err.message;
    })
    .finally(() => {
      if (azureRequest !== request) return;
      azureRequest = null;
      if (state.dashboardVisible) {
        renderOverview({ focus: state.activeNav === 'overview' ? undefined : state.activeNav, refresh: false });
      }
    });
  azureRequest = request;
  return request;
}

function renderOverview({ focus, refresh = true } = {}) {
  if (refresh && !azureRequest && (!state.azureLoadedAt || Date.now() - state.azureLoadedAt >= AZURE_REFRESH_INTERVAL)) {
    refreshAzure();
  }
  const d = state.azure;

  const header = h('div', { class: 'page-header' }, [
    h('div', {}, [h('h1', {}, 'Overview'), h('div', { class: 'sub' }, 'fstq.visualstudio.com')]),
    h('button', { type: 'button', onclick: () => { refreshAzure(); renderOverview({ focus, refresh: false }); } }, 'Actualiser'),
  ]);

  const content = h('div', {}, [header]);

  if (azureRequest && !d) content.appendChild(h('p', { class: 'muted', 'aria-live': 'polite' }, 'Chargement Azure DevOps en cours…'));
  if (state.azureError) content.appendChild(h('p', { class: 'error', role: 'alert' }, state.azureError));
  if (!d) {
    renderShell(focus ?? 'overview', content, true);
    return;
  }

  for (const err of d.errors) {
    content.appendChild(h('p', { class: 'error' }, `${err.project} — ${err.section} : ${err.message}`));
  }

  const groups = groupWorkItems(d.workItems, d.contextParents ?? []);
  const myCourt = groups.filter((group) => isInMyCourt(group.item));
  const testable = groups.filter((group) => isTestableByAnalyst(group.item)).length;
  const attention = myCourt.filter((group) => ['attention', 'stale'].includes(itemFlag(group.item.changedDate))).length;
  const fresh = myCourt.filter((group) => itemFlag(group.item.changedDate) === 'new').length;

  const tiles = h('div', { class: 'tiles' }, [
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(myCourt.length)), h('div', { class: 'l' }, 'Dans ma cour')]),
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(testable)), h('div', { class: 'l' }, 'Testable par l’analyste')]),
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(d.pullRequests.length)), h('div', { class: 'l' }, 'Pull requests actives')]),
    h('div', { class: attention > 0 ? 'tile amber' : 'tile' }, [h('div', { class: 'n' }, String(attention)), h('div', { class: 'l' }, `Sans mise à jour (${ATTENTION_DAYS} j et plus)`)]),
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, String(fresh)), h('div', { class: 'l' }, 'Mis à jour récemment')]),
  ]);
  content.appendChild(tiles);

  const sections = h('div', { class: 'sections' });

  if (!focus || focus === 'workitems') {
    sections.appendChild(renderWorkItemsSection(groups, focus));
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
  renderShell(focus ?? 'overview', content, true);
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

function renderWorkItemsSection(groups, focus) {
  const wrap = h('div', {});
  wrap.appendChild(h('h2', {}, 'Éléments de travail'));

  const states = Array.from(new Set(groups.map((group) => group.item.state))).sort();
  if (state.workItemFilter !== 'all' && state.workItemFilter !== MY_COURT_FILTER && state.workItemFilter !== ANALYST_FILTER && !states.includes(state.workItemFilter)) {
    state.workItemFilter = MY_COURT_FILTER;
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
          renderOverview({ focus, refresh: false });
        },
      },
      `${label} (${count})`,
    );
  }

  const grouped = (predicate) => groups.filter((group) => predicate(group.item));
  const filterRow = h('div', { class: 'filter-row' }, [
    chip(MY_COURT_FILTER, 'Dans ma cour', grouped(isInMyCourt).length),
    chip(ANALYST_FILTER, 'Testable par l’analyste', grouped(isTestableByAnalyst).length),
    chip('all', 'Tous', groups.length),
  ]);
  for (const s of states) {
    filterRow.appendChild(chip(s, s, grouped((i) => i.state === s).length));
  }
  wrap.appendChild(filterRow);

  const predicate = state.workItemFilter === MY_COURT_FILTER ? isInMyCourt
    : state.workItemFilter === ANALYST_FILTER ? isTestableByAnalyst
    : state.workItemFilter === 'all' ? () => true : (i) => i.state === state.workItemFilter;
  wrap.appendChild(buildRackBody(grouped(predicate).map(renderWorkItemGroup)));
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
      azureGeneration++;
      azureRequest = null;
      state.azure = null;
      state.azureError = null;
      state.azureLoadedAt = 0;
      state.azureConnectionRevision = result.azureConnectionRevision;
      clearAzureCache();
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

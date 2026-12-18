import { Terminal } from '/vendor/xterm/xterm.mjs';
import { FitAddon } from '/vendor/xterm-addon-fit/addon-fit.mjs';
import { detectWorkload, groupWorkItems, isInMyCourt, isInvestigableType, isTestableByAnalyst } from '/work-items.js';
import '/knight-dragon/element.js';
import { createSwitch } from '/switch.js';

const WORKLOAD_LABELS = { 'logic-app': 'Logic App', 'azure-function': 'Azure Function', microservice: 'Microservice' };

const appEl = document.getElementById('app');
const MY_COURT_FILTER = '__my_court__';
const ANALYST_FILTER = '__analyst__';
const GREETINGS = ['Bonjour', 'Hello', 'おはよう', 'Hola', 'Ciao', 'صباح الخير'];
const GREETING_LANGUAGES = ['fr', 'en', 'ja', 'es', 'it', 'ar'];
const GREETING_FADE_MS = 650;

const state = {
  repoContext: null,
  azureOrganization: null,
  azure: null,
  azureError: null,
  azureLoadedAt: 0,
  azureConnectionRevision: null,
  activeNav: 'overview',
  dashboardVisible: false,
  workItemFilter: MY_COURT_FILTER,
  overviewFilter: MY_COURT_FILTER,
  workItemFiltersExpanded: false,
  expandedWorkItems: new Set(),
  calendar: null,
  calendarWeek: 'current',
  calendarEditing: null,
  calendarDate: null,
  calendarFormOpen: false,
  calendarStatus: '',
  calendarRequests: new Map(),
  calendarRequestOpen: false,
  setupNoticeDismissed: false,
  /** null tant que le statut n’est pas connu. */
  azureDevOpsConnected: null,
};

let azureRequest = null;
let manualAzureRequest = null;
let pullRequestHistory = null;
const uncertainPullRequestCompletions = new Set();
const UNCERTAIN_PULL_REQUESTS_KEY = 'nexus-fondftq:uncertain-pull-request-completions';
let repositoryTracking = null;
let repositoryIndicators = [];
let timeIndicators = [];
let effortIndicators = [];
let deploymentIndicators = [];
let deploymentPollTimer = null;
let deploymentPollGeneration = 0;
let autoDeploymentDialog = null;
const inlineDeployments = new Map();
let inlineDeploymentDialog = null;
let deploymentNotificationRegion = null;
let investigationIndicators = [];
let investigationTimer = null;
let estimateTracking = null;
let startupChecksPromise = null;
let azureDevOpsStatusPromise = null;
let startupChecks = null;
const effortDrafts = new Map();
let greetingEl = null;
let greetingWordEl = null;
let greetingAnimation = null;
let greetingAnimationError = null;
let greetingRenderedEl = null;
let greetingRenderedName = null;
let greetingRenderedMotion = null;
let greetingTimer = null;
let greetingIndex = 0;
let greetingPhase = '';
let greetingPhaseStartedAt = 0;
let topbarAnimation = null;
let topbarAnimationError = null;
let animationsEnabled = false;
let motionRequestVersion = 0;
let motionErrorToast = null;
const motionMedia = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const motionListeners = new Set();
const motionAllowed = () => animationsEnabled && !motionMedia?.matches;

function applyMotion() {
  document.documentElement.setAttribute?.('data-motion', motionAllowed() ? 'on' : 'off');
  updateGreeting();
  if (topbarAnimation) {
    if (motionAllowed()) topbarAnimation.removeAttribute('paused');
    else topbarAnimation.setAttribute('paused', '');
  }
  for (const listener of motionListeners) listener();
}

function applyFeatureMotion(data) {
  const flag = data?.features?.find((feature) => feature.id === 'animations');
  if (typeof flag?.enabled !== 'boolean') return;
  ++motionRequestVersion;
  motionErrorToast?.remove();
  motionErrorToast = null;
  animationsEnabled = flag.enabled;
  applyMotion();
}

async function loadMotionPreference() {
  const version = ++motionRequestVersion;
  try {
    const data = await api('/api/features');
    if (version !== motionRequestVersion) return;
    const flag = data?.features?.find((feature) => feature.id === 'animations');
    if (typeof flag?.enabled !== 'boolean') throw new Error('Réglage des animations absent ou invalide.');
    animationsEnabled = flag.enabled;
    motionErrorToast?.remove();
    motionErrorToast = null;
  } catch (error) {
    if (version !== motionRequestVersion) return;
    animationsEnabled = false;
    console.warn('Impossible de lire le réglage des animations; les mouvements restent désactivés.', error);
    if (!motionErrorToast?.isConnected) motionErrorToast = showToast('Réglage des animations indisponible : les mouvements restent désactivés. Ouvre Paramètres pour réessayer.', 'error');
  }
  applyMotion();
}

motionMedia?.addEventListener?.('change', applyMotion);
let helpNavButton = null;
let helpNavDot = null;
let analysisRequest = 0;
let disposeCopilotView = null;
const COPILOT_TERMINAL_KEY = 'nexus-fondftq:copilot-terminal';
const THEME_KEY = 'nexus-fondftq:theme';
const analysisCache = new Map();
const ANALYSIS_CACHE_TTL = 5 * 60_000;
let analysisPrefetch = null;
let notifications = null;
let notificationAccount = null;
let notificationBadges = {};
let notificationIndicators = [];
let noteIndicators = [];
const noteCountsVersions = new Map();
const lastNoteCache = new Map(); // Cache des dernières notes par workitem id
let closeOpenActions = null;
let actionsSequence = 0;
let calendarSync = null;
let calendarTimer = null;
let calendarLastSyncAt = 0;
let azureGeneration = 0;
const AZURE_REFRESH_INTERVAL = 10 * 60_000;

function readTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch (error) {
    console.warn('Impossible de lire la préférence de thème.', error);
    return 'dark';
  }
}

let currentTheme = readTheme();
appEl.setAttribute('data-theme', currentTheme);

// ---------- tiny DOM helper ----------

function h(tag, attrs = {}, children = []) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') el.className = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), value);
    else el.setAttribute(key, value);
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined || child === false) continue;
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
  subtaskAdd:
    '<rect x="2" y="2.5" width="6" height="6" rx="1"/><path d="M5 8.5v5h2"/><rect x="7" y="10.5" width="5" height="6" rx="1"/><path d="M16 13v4M14 15h4"/>',
  copy: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M13 7V4.5A1.5 1.5 0 0 0 11.5 3h-7A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13H7"/>',
  pull:
    '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="15" r="2"/><circle cx="15" cy="10" r="2"/><path d="M6 7v6M6 10.5c0-3 2.4-5.5 5.4-5.5H13"/>',
  merge:
    '<circle cx="5" cy="4.5" r="2"/><circle cx="5" cy="15.5" r="2"/><circle cx="15" cy="10" r="2"/><path d="M5 6.5v7M5 6.5A3.5 3.5 0 0 0 8.5 10H13"/>',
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
  refresh: '<path d="M16.5 7A7 7 0 1 0 17 12M16.5 2.5V7H12"/>',
  check: '<circle cx="10" cy="10" r="7.5"/><path d="m6.5 10 2.5 2.5 4.5-5"/>',
  cross: '<circle cx="10" cy="10" r="7.5"/><path d="m7 7 6 6M13 7l-6 6"/>',
  chevron: '<path d="m8 5 5 5-5 5"/>',
  clock: '<circle cx="10" cy="10" r="7.5"/><path d="M10 5.5V10l3 2"/>',
  info: '<circle cx="10" cy="10" r="7.5"/><path d="M10 9v5M10 6v.2"/>',
  sun: '<circle cx="10" cy="10" r="3.5"/><path d="M10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6 16 16M16 4l-1.4 1.4M5.4 14.6 4 16"/>',
  moon: '<path d="M16.8 12.5A7.4 7.4 0 0 1 7.5 3.2a7.5 7.5 0 1 0 9.3 9.3Z"/>',
  help: '<circle cx="10" cy="10" r="7.5"/><path d="M7.5 7.3a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2.9-1.2 1.8M10 14.3v.2"/>',
  star: '<path d="m10 2.5 2.25 4.65 5.1.74-3.68 3.58.87 5.08L10 14.15l-4.54 2.4.87-5.08-3.68-3.58 5.1-.74Z"/>',
  chart: '<path d="M3 17h14M5.5 14V9.5M10 14V4.5M14.5 14v-6"/>',
  shield: '<path d="M10 1.5L3.5 4.5v5a6.5 6.5 0 0 0 6.5 6.5 6.5 6.5 0 0 0 6.5-6.5v-5L10 1.5Z"/>',
};

function icon(name, { filled = false, size = 18 } = {}) {
  const wrap = document.createElement('span');
  const stroke = filled ? 'none' : 'currentColor';
  const fill = filled ? 'currentColor' : 'none';
  wrap.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 20 20" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ''}</svg>`;
  return wrap.firstElementChild;
}

function updateThemeButtonUI(button) {
  if (!button) return;
  const label = currentTheme === 'dark' ? 'Mode clair' : 'Mode sombre';
  const accessibleLabel = `Activer le ${label.toLowerCase()}`;
  const themeIcon = icon(currentTheme === 'dark' ? 'sun' : 'moon');
  themeIcon.setAttribute('aria-hidden', 'true');
  button.innerHTML = '';
  button.appendChild(themeIcon);
  button.setAttribute('aria-label', accessibleLabel);
  button.setAttribute('title', accessibleLabel);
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
    throw Object.assign(new Error(data.error ?? `erreur HTTP ${response.status}`), { status: response.status, ...(typeof data.code === 'string' ? { code: data.code } : {}) });
  }
  return data;
}

async function loadState() {
  const data = await api('/api/state');
  state.repoContext = data.repoContext;
  state.azureOrganization = data.azureOrganization ?? 'https://fstq.visualstudio.com';
  state.azureConnectionRevision = data.azureConnectionRevision;
  restoreAzureCache();
  return data;
}

function loadStartupChecks() {
  if (!startupChecksPromise) {
    startupChecksPromise = Promise.allSettled([
      api('/api/setup'),
      azureDevOpsStatus(),
      api('/api/connections/copilot'),
      api('/api/connections/azure-portal'),
    ]).then(([setup, azureDevOps, copilot, azurePortal]) => {
      startupChecks = { setup, azureDevOps, copilot, azurePortal };
      return startupChecks;
    });
  }
  return startupChecksPromise;
}

/** Statut Azure DevOps seul, sans attendre les autres vérifications (Azure CLI peut prendre plusieurs secondes). */
function azureDevOpsStatus() {
  if (!azureDevOpsStatusPromise) {
    const generation = azureGeneration;
    azureDevOpsStatusPromise = api('/api/connections/azure-devops').then((value) => {
      if (generation === azureGeneration && typeof value?.connected === 'boolean') state.azureDevOpsConnected = value.connected;
      return value;
    });
  }
  return azureDevOpsStatusPromise;
}

function azureDisconnected() {
  return state.azureDevOpsConnected === false;
}

function updateStartupCheck(key, value) {
  if (key === 'azureDevOps' && typeof value?.connected === 'boolean') state.azureDevOpsConnected = value.connected;
  if (startupChecks) startupChecks[key] = { status: 'fulfilled', value };
}

function startupCheckError(result) {
  return result.reason instanceof Error ? result.reason.message : String(result.reason);
}

// ---------- shell ----------

const NAV_SECTIONS = [
  {
    group: 'Vue',
    items: [
      { id: 'overview', label: 'Overview', icon: 'overview' },
      { id: 'calendar', label: 'Calendrier', icon: 'calendar' },
      { id: 'statistics', label: 'Statistiques', icon: 'chart' },
    ],
  },
  {
    group: 'Azure DevOps',
    items: [
      { id: 'workitems', label: 'Éléments de travail', icon: 'ticket' },
      { id: 'pullrequests', label: 'Pull requests', icon: 'pull' },
    ],
  },
  {
    group: 'Compte',
    items: [
      { id: 'connexions', label: 'Connexions', icon: 'person' },
      { id: 'ia-permissions', label: 'IA Permissions', icon: 'shield' },
      { id: 'costs', label: 'Suivi des coûts', icon: 'chart' },
      { id: 'features', label: 'IA Feature flags', icon: 'flag' },
      { id: 'settings', label: 'Paramètres', icon: 'wrench' },
    ],
  },
  {
    group: 'Aide',
    items: [{ id: 'help', label: 'Aide et avis', icon: 'help' }],
  },
];

function renderShell(activeNavId, contentEl, dashboardVisible = false, topbarAction = null) {
  for (const tracker of inlineDeployments.values()) {
    if (!tracker.current()) tracker.dispose();
  }
  if (activeNavId !== 'statistics') dismissStatisticsReward?.();
  if (activeNavId !== 'workitems') clearInvestigationPolling();
  if (activeNavId !== 'pullrequests' || !dashboardVisible) clearDeploymentPolling();
  state.activeNav = activeNavId;
  state.dashboardVisible = dashboardVisible;
  if (activeNavId !== 'overview' || !dashboardVisible) {
    greetingEl = null;
    greetingAnimation = null;
    stopGreeting();
  }
  const rail = h('nav', { class: 'rail', 'aria-label': 'Navigation principale' });
  notificationBadges = {};
  rail.appendChild(
    h('div', { class: 'brand' }, [
      h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'D'),
      h('span', { class: 'brand-name' }, 'Dragon Board'),
    ]),
  );

  for (const section of NAV_SECTIONS) {
    rail.appendChild(h('div', { class: 'nav-group' }, section.group));
    for (const item of section.items) {
      const isActive = item.id === activeNavId || (item.id === 'workitems' && activeNavId.startsWith('analysis:'));
      const button = h(
        'button',
        {
          class: `nav-item${isActive ? ' active' : ''}`,
          'aria-label': item.label,
          ...(isActive ? { 'aria-current': 'page' } : {}),
          onclick: () => navigate(item.id),
        },
        [icon(item.icon, { size: 16 }), h('span', { class: 'label' }, item.label)],
      );
      if (['workitems', 'pullrequests'].includes(item.id)) {
        const badge = h('span', { class: 'nav-badge', role: 'status', 'aria-live': 'polite' });
        notificationBadges[item.id] = badge;
        button.appendChild(badge);
      }
      if (item.id === 'statistics') {
        statisticsNavButton = button;
        statisticsNavDot = h('span', { class: 'help-nav-dot stats-nav-dot', 'aria-hidden': 'true' });
        button.appendChild(statisticsNavDot);
        updateStatisticsIndicator();
      }
      if (item.id === 'help') {
        helpNavButton = button;
        helpNavDot = h('span', { class: 'help-nav-dot', 'aria-hidden': 'true' });
        button.appendChild(helpNavDot);
        updateHelpNavIndicator();
      }
      rail.appendChild(button);
    }
  }

  const themeMessage = h('span', { class: 'theme-message error', role: 'status' });
  const themeButton = activeNavId === 'overview' ? h('button', { type: 'button', class: 'theme-button', onclick: () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    appEl.setAttribute('data-theme', currentTheme);
    updateThemeButtonUI(themeButton);
    try {
      localStorage.setItem(THEME_KEY, currentTheme);
      themeMessage.textContent = '';
    } catch (error) {
      console.warn('Impossible de mémoriser le thème.', error);
      themeMessage.textContent = 'Préférence de thème non enregistrée sur ce navigateur.';
    }
  } }) : null;
  if (themeButton) updateThemeButtonUI(themeButton);
  
  // Initialiser l'animation knight-dragon pour la topbar (créée une seule fois, de manière lazy)
  if (!topbarAnimation) {
    topbarAnimation = h('knight-dragon-animation', { 'reduced-motion': 'still', 'knight-scale': '1.5', label: 'Un chevalier combat un dragon', class: 'topbar-animation' });
    const animation = topbarAnimation;
    topbarAnimation.addEventListener('ready', () => {
      if (!animation.isConnected) return;
      topbarAnimationError?.remove();
      topbarAnimationError = null;
    });
    topbarAnimation.addEventListener('error', (event) => {
      if (!animation.isConnected) return;
      console.error("Impossible de charger les images de l'animation de la topbar.", event.detail);
      if (!topbarAnimationError?.isConnected) {
        topbarAnimationError = showToast("Animation indisponible : images introuvables ou illisibles. Actualise la page pour réessayer.", 'error');
      }
    });
  }
  if (topbarAnimation) {
    if (motionAllowed()) topbarAnimation.removeAttribute('paused');
    else topbarAnimation.setAttribute('paused', '');
  }
  
  const topbarActionsContent = activeNavId === 'overview' ? [topbarAction, themeButton].filter(Boolean) : (activeNavId === 'settings' ? [] : (topbarAnimation ? [topbarAnimation] : []).filter(Boolean));
  const topbar = h('header', { class: 'topbar' }, [
    h('span', { class: 'topbar-title' }, 'Ton espace de travail'),
    themeMessage, h('div', { class: 'topbar-actions' }, topbarActionsContent),
  ]);
  const main = h('main', { class: activeNavId === 'overview' && dashboardVisible ? 'main overview-main' : 'main', id: 'main-content' }, contentEl);
  renderScreen(h('div', { class: 'shell' }, [rail, h('div', { class: 'workspace' }, [topbar, main])]));
  updateNotificationBadges();
}

function stopGreeting() {
  if (greetingTimer !== null) window.clearInterval(greetingTimer);
  greetingTimer = null;
  greetingIndex = 0;
  greetingPhase = '';
  greetingPhaseStartedAt = 0;
  greetingWordEl = null;
  greetingRenderedEl = null;
}

function finishGreetingFade(phaseEndedAt = Date.now()) {
  if (!greetingPhase || !greetingWordEl) return;
  const current = greetingWordEl.querySelector('.greeting-word-current');
  const next = greetingWordEl.querySelector('.greeting-word-next');
  if (!current) return;
  if (greetingPhase === 'out' && next) {
    current.remove();
    next.className = 'greeting-word-current';
    greetingIndex = (greetingIndex + 1) % GREETINGS.length;
    greetingPhase = 'in';
    greetingPhaseStartedAt = phaseEndedAt;
    greetingWordEl.style.setProperty('--greeting-word-delay', `${-Math.max(0, Date.now() - phaseEndedAt)}ms`);
    greetingWordEl.setAttribute('data-greeting-phase', 'in');
  } else if (greetingPhase === 'in') {
    greetingPhase = '';
    greetingWordEl.removeAttribute('data-greeting-phase');
  }
}

function syncGreetingFade() {
  while (greetingPhase && Date.now() - greetingPhaseStartedAt >= GREETING_FADE_MS / 2) {
    finishGreetingFade(greetingPhaseStartedAt + GREETING_FADE_MS / 2);
  }
}

function greetingWordAttributes(index, className) {
  return { class: className, lang: GREETING_LANGUAGES[index], dir: GREETING_LANGUAGES[index] === 'ar' ? 'rtl' : 'ltr' };
}

function updateGreeting() {
  if (!greetingEl) return;
  const name = state.azure?.displayName?.trim();
  if (!name) {
    stopGreeting();
    greetingAnimation = null;
    greetingEl.innerHTML = '';
    greetingEl.removeAttribute('aria-label');
    greetingEl.textContent = 'Overview';
    return;
  }
  const firstName = name.split(/\s+/)[0];
  const moving = motionAllowed();
  if (!moving) stopGreeting();
  else if (greetingTimer === null) {
    greetingIndex = 0;
    greetingTimer = window.setInterval(() => {
      if (!greetingWordEl || !motionAllowed()) return;
      syncGreetingFade();
      if (greetingPhase) return;
      const nextIndex = (greetingIndex + 1) % GREETINGS.length;
      // Le prochain mot reste masqué jusqu'à la fin du fondu sortant, à opacité zéro.
      const next = h('span', greetingWordAttributes(nextIndex, 'greeting-word-next'));
      next.textContent = GREETINGS[nextIndex];
      greetingWordEl.appendChild(next);
      greetingPhaseStartedAt = Date.now();
      greetingPhase = 'out';
      greetingWordEl.style.setProperty('--greeting-phase-duration', `${GREETING_FADE_MS / 2}ms`);
      greetingWordEl.style.setProperty('--greeting-word-delay', '0ms');
      greetingWordEl.setAttribute('data-greeting-phase', greetingPhase);
    }, 2000);
  }
  syncGreetingFade();
  if (greetingRenderedEl === greetingEl && greetingRenderedName === firstName && greetingRenderedMotion === moving) return;
  greetingEl.innerHTML = '';
  greetingEl.textContent = '';
  greetingEl.setAttribute('aria-label', `Bonjour Slayer ${firstName}`);
  const word = h('span', { class: 'greeting-word', 'aria-hidden': 'true' });
  word.style.setProperty('--greeting-phase-duration', `${GREETING_FADE_MS / 2}ms`);
  GREETINGS.forEach((greeting, index) => word.appendChild(h('span', greetingWordAttributes(index, 'greeting-word-measure'), greeting)));
  const current = h('span', greetingWordAttributes(greetingIndex, 'greeting-word-current'));
  current.textContent = GREETINGS[greetingIndex];
  word.appendChild(current);
  if (greetingPhase) {
    if (greetingPhase === 'out') {
      const next = h('span', greetingWordAttributes((greetingIndex + 1) % GREETINGS.length, 'greeting-word-next'));
      next.textContent = GREETINGS[(greetingIndex + 1) % GREETINGS.length];
      word.appendChild(next);
    }
    word.style.setProperty('--greeting-word-delay', `${-Math.max(0, Date.now() - greetingPhaseStartedAt)}ms`);
    word.setAttribute('data-greeting-phase', greetingPhase);
  }
  word.addEventListener('animationend', (event) => {
    if (word !== greetingWordEl || !motionAllowed()) return;
    if (event.target !== word.querySelector('.greeting-word-current')) return;
    if (greetingPhase === 'out' && event.animationName === 'greeting-out'
      || greetingPhase === 'in' && event.animationName === 'greeting-in') finishGreetingFade();
  });
  if (!greetingAnimation) {
    greetingAnimation = h('knight-dragon-animation', { 'reduced-motion': 'still', 'knight-scale': '1.5', label: 'Un chevalier combat un dragon', 'data-role': 'greeting-animation', 'data-greeting': 'true' });
    const animation = greetingAnimation;
    greetingAnimation.addEventListener('ready', () => {
      if (!animation.isConnected) return;
      greetingAnimationError?.remove();
      greetingAnimationError = null;
    });
    greetingAnimation.addEventListener('error', (event) => {
      if (!animation.isConnected) return;
      console.error('Impossible de charger les images de l’animation.', event.detail);
      if (!greetingAnimationError?.isConnected) {
        greetingAnimationError = showToast('Animation indisponible : images introuvables ou illisibles. Actualise la page pour réessayer.', 'error');
      }
    });
  }
  if (moving) greetingAnimation.removeAttribute('paused');
  else greetingAnimation.setAttribute('paused', '');
  const scene = h('span', { class: 'greeting-scene', 'aria-hidden': 'true' }, greetingAnimation);
  greetingEl.appendChild(h('span', { class: 'greeting-content', 'aria-hidden': 'true' }, [
    h('span', { class: 'greeting-text' }, [word, h('span', { class: 'greeting-name' }, `Slayer ${firstName}`)]), scene,
  ]));
  greetingWordEl = word;
  greetingRenderedEl = greetingEl;
  greetingRenderedName = firstName;
  greetingRenderedMotion = moving;
}

const SETUP_NOTICE_KEY = 'nexus-fondftq:setup-notice-dismissed';

function setupNoticeDismissed() {
  try {
    return localStorage.getItem(SETUP_NOTICE_KEY) === 'true';
  } catch (error) {
    console.warn('Impossible de lire la préférence de configuration.', error);
    return false;
  }
}

function dismissSetupNotice() {
  try {
    localStorage.setItem(SETUP_NOTICE_KEY, 'true');
  } catch (error) {
    console.warn('Impossible de mémoriser la fermeture du rappel de configuration.', error);
  }
}

function renderScreen(screenEl) {
  inlineDeploymentDialog?.close();
  autoDeploymentDialog?.close();
  closeOpenActions?.();
  dismissStatisticsTooltip?.();
  disposeCopilotView?.();
  disposeCopilotView = null;
  appEl.innerHTML = '';
  appEl.appendChild(screenEl);
  if (deploymentNotificationRegion) appEl.appendChild(deploymentNotificationRegion);
}

function navigate(navId) {
  if (state.azureDevOpsConnected === true && navId !== 'statistics') void loadStatisticsCache();
  if (navId === 'connexions' || navId === 'configuration') return renderConnections();
  if (navId === 'ia-permissions') return renderIAPermissions();
  if (navId === 'costs') return renderCosts();
  if (navId === 'features') return renderFeatures();
  if (navId === 'settings') return renderSettings();
  if (navId === 'help') return renderHelp();
  if (navId === 'calendar') return openCalendar();
  if (navId === 'statistics') return openStatistics();
  if (navId === 'workitems') return renderOverview({ focus: 'workitems' });
  if (navId === 'pullrequests') return renderOverview({ focus: 'pullrequests' });
  return renderOverview({});
}

// ---------- premiers pas ----------

function renderConnectFirst(purpose) {
  const connected = (key) => startupChecks?.[key]?.status === 'fulfilled' && startupChecks[key].value?.connected === true;
  const steps = [
    { name: 'Azure DevOps', detail: 'Requis. Tes tâches, tes pull requests et tes statistiques en dépendent.', done: false, required: true },
    { name: 'GitHub Copilot', detail: 'Optionnel. Préparation, investigation et vérification des déploiements.', done: connected('copilot') },
    { name: 'Azure Portal', detail: 'Optionnel. Lecture des exécutions Azure pendant une investigation.', done: connected('azurePortal') },
  ];
  return h('section', { class: 'onboarding', 'aria-labelledby': 'onboarding-title' }, [
    h('img', { class: 'onboarding-logo', src: '/assets/dragon-slayers-logo.png', alt: '', width: '96', height: '144' }),
    h('div', { class: 'onboarding-body' }, [
      h('h2', { id: 'onboarding-title' }, 'Bienvenue, Slayer'),
      h('p', { class: 'onboarding-lead' }, `Connecte d’abord Azure DevOps : ${purpose}`),
      h('ol', { class: 'onboarding-steps' }, steps.map((step, index) => h('li', { class: step.done ? 'done' : step.required ? 'required' : '' }, [
        h('span', { class: 'onboarding-step-mark', 'aria-hidden': 'true' }, step.done ? icon('check', { size: 16 }) : String(index + 1)),
        h('strong', {}, step.name),
        h('span', { class: 'onboarding-step-detail' }, step.done ? `${step.detail} Connecté.` : step.detail),
      ]))),
      h('button', { type: 'button', class: 'onboarding-action', onclick: () => navigate('connexions') }, 'Ouvrir Connexions'),
    ]),
  ]);
}

// ---------- statistiques ----------

const STAT_WORKLOADS = ['logic-app', 'azure-function', 'microservice', 'other'];
const STAT_LABELS = { ...WORKLOAD_LABELS, other: 'Autres' };
const STAT_TIERS = ['Apprenti', 'Écuyer', 'Chevalier', 'Tueur de dragons', 'Légende'];
const BADGE_TEXT = { 'logic-app': 'LA', 'azure-function': 'AF', microservice: 'MS' };
const BADGE_ICON = { bugs: 'bug', 'pull-requests': 'pull', reviews: 'comment', hours: 'clock', versatile: 'spark', rank: 'star' };
const STATISTICS_POLL_MS = 1500;
let dismissStatisticsTooltip = null;
let statisticsNavButton = null;
let statisticsNavDot = null;
const statisticsSeen = new Map();
let dismissStatisticsReward = null;
const newStatisticsView = () => ({ data: null, error: null, notConnected: false, request: null, cacheRequest: null, warmed: false, revision: 0, timer: null, pending: [], storageError: false });
let statisticsView = newStatisticsView();

function resetStatistics() {
  dismissStatisticsReward?.();
  window.clearTimeout(statisticsView.timer);
  statisticsView = newStatisticsView();
  updateStatisticsIndicator();
}

// Les nouveaux caches fournissent le rang global par XP; les anciens gardent leur repli historique.
function statisticsRank(stats) {
  return stats.rank ? stats.rank.tier : Math.max(0, ...(stats.badges ?? []).map((badge) => badge.tier));
}

function statisticsSeenKey(account) {
  return 'nexus-fondftq:statistics-seen:' + account;
}

function saveStatisticsSeen(account, seen) {
  statisticsSeen.set(account, seen);
  try { localStorage.setItem(statisticsSeenKey(account), JSON.stringify(seen)); }
  catch { statisticsView.storageError = true; }
}

function detectStatisticsRewards(data) {
  const account = data.accountKey;
  statisticsView.pending = [];
  if (!account || !data.statistics) return;
  let seen = statisticsSeen.get(account);
  if (!seen) {
    try {
      const saved = JSON.parse(localStorage.getItem(statisticsSeenKey(account)) ?? 'null');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)
        && Object.values(saved).every((tier) => Number.isInteger(tier) && tier >= 0 && tier <= 4)) seen = saved;
    } catch { statisticsView.storageError = true; }
  }
  // Premier passage : référence silencieuse, sans avalanche de récompenses historiques.
  if (!seen) {
    seen = Object.fromEntries(data.statistics.badges.map((badge) => [badge.id, badge.tier]));
    saveStatisticsSeen(account, seen);
  }
  statisticsSeen.set(account, seen);
  statisticsView.pending = data.statistics.badges.filter((badge) => badge.tier > (seen[badge.id] ?? 0));
}

function updateStatisticsIndicator() {
  const pending = statisticsView.pending.length > 0;
  if (statisticsNavDot) statisticsNavDot.hidden = !pending;
  if (statisticsNavButton) {
    statisticsNavButton.setAttribute('aria-label', pending ? 'Statistiques — nouveaux paliers de badges' : 'Statistiques');
    statisticsNavButton.setAttribute('title', pending ? 'Nouveaux paliers de badges à découvrir' : 'Statistiques');
  }
}

// GET lit seulement le cache local, y compris pendant la préparation du POST.
function loadStatisticsCache() {
  const view = statisticsView;
  if (azureDisconnected() || view.request) return Promise.resolve();
  if (view.cacheRequest) return view.cacheRequest;
  const revision = ++view.revision;
  const connection = state.azureConnectionRevision;
  view.cacheRequest = api('/api/statistics').then((data) => {
    if (view !== statisticsView || revision !== view.revision
      || connection !== state.azureConnectionRevision) return;
    const changed = Boolean(view.error) || JSON.stringify(view.data) !== JSON.stringify(data);
    view.error = null;
    applyStatistics(data);
    if (changed) rerenderStatistics();
  }).catch((error) => {
    if (view === statisticsView && revision === view.revision && connection === state.azureConnectionRevision) {
      statisticsError('Cache des statistiques indisponible : ' + error.message);
      rerenderStatistics();
    }
  }).finally(() => {
    if (view !== statisticsView) return;
    view.cacheRequest = null;
    scheduleStatisticsPoll();
  });
  return view.cacheRequest;
}

function statisticsError(message) {
  if (statisticsView.error !== message) showToast(`Statistiques : ${message} Réessaie avec Actualiser dans Statistiques.`, 'error');
  statisticsView.error = message;
}

function warmStatistics() {
  if (state.azureDevOpsConnected !== true || typeof state.azureConnectionRevision !== 'string'
    || statisticsView.warmed) return;
  void loadStatisticsCache();
  void startStatistics();
}

// Ne mémoriser que le badge effectivement présenté, jamais toute la file en attente.
function acknowledgeStatisticsReward(view, badge, account) {
  if (view !== statisticsView || !account) return;
  const seen = { ...statisticsSeen.get(account) };
  seen[badge.id] = Math.max(seen[badge.id] ?? 0, badge.tier);
  saveStatisticsSeen(account, seen);
  detectStatisticsRewards(view.data);
  updateStatisticsIndicator();
}

function formatStatNumber(value) {
  return new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 1 }).format(value);
}

function validStatistics(data) {
  if (!data || !['idle', 'running', 'completed', 'failed'].includes(data.status)) return false;
  const stats = data.statistics;
  return stats === null || (Array.isArray(stats.weeks) && Array.isArray(stats.badges) && Array.isArray(stats.strengths)
    && Array.isArray(stats.recentFocus) && stats.totals && STAT_WORKLOADS.every((workload) => stats.workloads?.[workload]));
}

function applyStatistics(data) {
  if (!validStatistics(data)) throw new Error('Statistiques invalides. Réessaie avec Actualiser.');
  if (statisticsView.data?.accountKey !== data.accountKey) dismissStatisticsReward?.();
  statisticsView.data = data;
  statisticsView.notConnected = false;
  detectStatisticsRewards(data);
  updateStatisticsIndicator();
  if (data.status === 'failed') statisticsError(`La synchronisation a échoué : ${data.error ?? 'erreur inconnue'}`);
}

function rerenderStatistics() {
  if (state.activeNav === 'statistics') renderStatistics();
}

function scheduleStatisticsPoll() {
  const view = statisticsView;
  window.clearTimeout(view.timer);
  if (azureDisconnected() || view.request || view.error || view.data?.status !== 'running') return;
  // Suivre le calcul hors section, mais arrêter à sa fin ou en cas d’erreur.
  view.timer = window.setTimeout(() => {
    if (view !== statisticsView) return;
    if (document.visibilityState === 'hidden') scheduleStatisticsPoll();
    else void loadStatisticsCache();
  }, STATISTICS_POLL_MS);
}

window.addEventListener('focus', () => {
  if (state.azureDevOpsConnected === true) void loadStatisticsCache();
});
document.addEventListener?.('visibilitychange', () => {
  if (document.visibilityState !== 'hidden' && state.azureDevOpsConnected === true) void loadStatisticsCache();
});

/** Demande au serveur de rafraîchir l’historique ; il ne relit Azure que si le cache est absent ou ancien, sauf `refresh`. */
function startStatistics(refresh = false) {
  if (state.azureDevOpsConnected !== true || typeof state.azureConnectionRevision !== 'string') return;
  const view = statisticsView;
  if (view.request) return view.request;
  if (!refresh && view.warmed) return;
  view.warmed = true;
  view.error = null;
  const connection = state.azureConnectionRevision;
  const current = () => view === statisticsView && connection === state.azureConnectionRevision && !azureDisconnected();
  view.request = api('/api/statistics', { method: 'POST', body: { refresh } })
    .then((data) => {
      if (!current()) return;
      ++view.revision; // Le cache peut s’afficher avant le POST, jamais l’écraser après.
      view.error = null;
      applyStatistics(data);
    })
    .catch((error) => {
      if (!current()) return;
      ++view.revision;
      if (error.code === 'not-connected') {
        view.notConnected = true;
        updateStartupCheck('azureDevOps', { method: 'none', connected: false });
      }
      statisticsError(error.message);
    })
    .finally(() => {
      if (view !== statisticsView || connection !== state.azureConnectionRevision) return;
      view.request = null;
      rerenderStatistics();
      scheduleStatisticsPoll();
    });
  rerenderStatistics();
  return view.request;
}

function openStatistics() {
  renderStatistics();
  warmStatistics();
}

function renderEmblem(id, tier, size = 48) {
  const wrap = h('span', { class: 'stats-emblem', 'data-tier': String(tier), 'aria-hidden': 'true' });
  const glyph = BADGE_TEXT[id]
    ? `<text x="20" y="25.5" text-anchor="middle">${BADGE_TEXT[id]}</text>`
    : `<g class="glyph" transform="translate(10 10.5)" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[BADGE_ICON[id]] ?? ''}</g>`;
  wrap.innerHTML = `<svg width="${size}" height="${Math.round(size * 1.1)}" viewBox="0 0 40 44"><path class="shield" d="M20 2.5 35.5 8v11.5c0 10.6-6.6 17.8-15.5 21.8C11.1 37.3 4.5 30.1 4.5 19.5V8Z"/>${glyph}</svg>`;
  return wrap;
}

function renderStatsLoading(data) {
  return h('section', { class: 'stats-loading', role: 'status', 'aria-live': 'polite' }, [
    renderEmblem('rank', 0, 56),
    h('div', {}, [
      h('h2', {}, data?.firstSync === false ? 'Analyse en cours' : 'Première analyse de ton historique'),
      h('p', { class: 'muted' }, 'Dragon Board lit tes 12 derniers mois dans Azure DevOps, en lecture seule. Cette première collecte peut prendre une minute ; ensuite, seules les nouveautés sont relues et la page s’ouvre aussitôt.'),
      h('div', { class: 'stats-loading-bar', 'aria-hidden': 'true' }, h('span')),
      h('p', { class: 'stats-loading-step' }, data?.progress ?? 'Préparation…'),
    ]),
  ]);
}

function renderStatsHero(stats) {
  const best = statisticsRank(stats);
  const strength = stats.strengths[0];
  const focus = stats.recentFocus[0];
  const earned = stats.badges.filter((badge) => badge.tier > 0).length;
  const focusText = !focus ? 'Aucune mission classée ces 2 dernières semaines.'
    : strength && focus !== strength ? `Ces 2 dernières semaines : surtout ${STAT_LABELS[focus]}. Tu élargis ton terrain de chasse.`
      : `Ces 2 dernières semaines : surtout ${STAT_LABELS[focus]}.`;
  return h('section', { class: 'stats-hero', 'aria-label': 'Ton rang' }, [
    renderEmblem('rank', best, 64),
    h('div', { class: 'stats-hero-text' }, [
      h('span', { class: 'stats-eyebrow' }, 'Rang actuel'),
      h('h2', {}, STAT_TIERS[best]),
      h('p', {}, strength ? `Ta spécialité : ${STAT_LABELS[strength]}.` : 'Termine des missions Logic App, Azure Function ou microservice pour révéler ta spécialité.'),
      h('p', { class: 'stats-focus' }, focusText),
    ]),
    h('div', { class: 'stats-hero-count' }, [h('strong', {}, `${earned}/${stats.badges.length}`), h('span', {}, 'badges obtenus')]),
  ]);
}

function renderStatsRanks(stats) {
  const best = statisticsRank(stats);
  const rank = stats.rank;
  const thresholds = rank?.thresholds ?? [0, 150, 400, 1300, 2500];
  // Repli de présentation pour les anciens caches qui ne contiennent pas encore le détail XP.
  const candidates = rank ? [] : stats.badges.filter((badge) => badge.thresholds?.[best] > 0)
    .map((badge) => ({ badge, target: badge.thresholds[best], ratio: badge.value / badge.thresholds[best] }))
    .sort((a, b) => b.ratio - a.ratio);
  const closest = candidates[0];
  const sourceNames = { missions: 'Missions', bugs: 'Bugs et issues résolus', pullRequests: 'PR fusionnées', reviews: 'PR révisées', hours: 'Heures déclarées' };
  const sourceWeights = { missions: 10, bugs: 5, pullRequests: 4, reviews: 3, hours: 1 };
  const progress = rank ? Math.max(0, Math.min(1, rank.progress)) : 0;
  const remaining = rank?.next == null ? 0 : Math.max(0, rank.next - rank.xp);
  const xpDetails = rank ? [
    h('div', { class: 'stats-xp-total' }, [h('strong', {}, formatStatNumber(rank.xp) + ' XP'), h('span', {}, 'XP cumulée')]),
    rank.next !== null
      ? h('div', { class: 'stats-xp-next' }, [
        h('p', {}, 'Encore ' + formatStatNumber(remaining) + ' XP pour ' + STAT_TIERS[best + 1] + '.'),
        h('div', { class: 'stats-progress stats-rank-progress', role: 'progressbar', 'aria-label': 'Progression vers ' + STAT_TIERS[best + 1],
          'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(progress * 100)) },
        h('span', { style: 'width:' + Math.round(progress * 100) + '%' })),
      ])
      : h('p', { class: 'stats-xp-next' }, 'Rang maximal atteint : aucune étape XP suivante.'),
    Array.isArray(rank.sources) && rank.sources.length
      ? h('ul', { class: 'stats-xp-sources', 'aria-label': 'Répartition des XP par source' }, rank.sources.map((source) => {
        const name = sourceNames[source.source] ?? source.source;
        const weight = sourceWeights[source.source];
        return h('li', {}, name + ' : ' + formatStatNumber(source.count) + (weight ? ' × ' + weight : '') + ' = ' + formatStatNumber(source.xp) + ' XP');
      }))
      : h('p', { class: 'muted' }, 'Détail des XP par source indisponible.'),
  ] : [h('p', { class: 'stats-xp-unavailable' }, 'Le rang global se calcule avec l’XP cumulée. Ce cache ancien ne contient pas encore le détail XP; actualise les statistiques pour le consulter.')];
  const details = h('details', { class: 'stats-ranks stats-panel', ontoggle: () => { statisticsView.ranksOpen = details.open; } }, [
    h('summary', {}, 'Échelle des rangs'),
    h('p', { class: 'stats-panel-sub' }, 'Le rang global dépend de l’XP cumulée; les paliers de chaque badge restent indépendants.'),
    ...xpDetails,
    h('ol', { class: 'stats-rank-list' }, STAT_TIERS.map((name, tier) => h('li', {
      class: tier === best ? 'current' : '', ...(tier === best ? { 'aria-current': 'step' } : {}),
    }, [renderEmblem('rank', tier, 32), h('strong', {}, name), h('span', { class: 'stats-rank-threshold' }, formatStatNumber(thresholds[tier] ?? [0, 150, 400, 1300, 2500][tier]) + ' XP'), h('span', { class: 'stats-rank-status' }, tier === best ? 'Tu es ici' : tier < best ? 'Rang franchi' : 'À atteindre')]))),
    ...(!rank ? [h('p', {}, best === 4 ? 'Légende : rang maximal atteint.' : closest
      ? 'Vers ' + STAT_TIERS[best + 1] + ' : encore ' + formatStatNumber(Math.max(0, closest.target - closest.badge.value)) + ' pour « ' + closest.badge.name + ' » (' + formatStatNumber(closest.badge.value) + ' / ' + formatStatNumber(closest.target) + ' ' + closest.badge.unit + ').'
      : 'Consulte les prochains paliers des badges pour progresser. Les seuils détaillés ne sont pas disponibles dans ce cache.')]
      : best === 4 ? [h('p', {}, 'Légende : rang maximal atteint.')]
        : [h('p', {}, 'Ton rang actuel est ' + (rank.name ?? STAT_TIERS[best]) + ', au seuil de ' + formatStatNumber(rank.floor) + ' XP.')]),
    ...(!rank && best < 4 && closest ? [h('div', {
      class: 'stats-progress', role: 'progressbar', 'aria-label': 'Vers ' + STAT_TIERS[best + 1] + ' avec ' + closest.badge.name,
      'aria-valuemin': '0', 'aria-valuemax': String(closest.target), 'aria-valuenow': String(Math.min(closest.target, closest.badge.value)),
    }, h('span', { style: 'width:' + Math.min(100, closest.ratio * 100) + '%' }))] : []),
  ]);
  details.open = Boolean(statisticsView.ranksOpen);
  return details;
}

// Hors du shell : un rafraîchissement ne redémarre ni la scène ni le focus.
function revealStatisticsRewards() {
  const view = statisticsView;
  if (dismissStatisticsReward || !view.pending.length || state.activeNav !== 'statistics') return;
  const account = view.data?.accountKey;
  const previousFocus = document.activeElement;
  const reduced = () => !motionAllowed();
  const dialog = h('dialog', { class: 'stats-reveal-dialog stats-page', 'aria-label': 'Récompenses', 'aria-describedby': 'stats-reveal-announcement' });
  const announcement = h('div', { id: 'stats-reveal-announcement', class: 'stats-reveal-announcement', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const stage = h('div', { class: 'stats-reveal-stage' });
  let timer = null;
  let active = true;
  let flying = false;
  let badge;
  let medal;
  let flight;
  let arrivalAnimation;
  const presented = new Set();
  const later = (callback, delay) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(callback, delay);
  };
  const finish = () => {
    if (!active) return;
    active = false;
    window.clearTimeout(timer);
    flight?.cancel();
    arrivalAnimation?.cancel();
    motionListeners.delete(onMotionChange);
    dialog.close();
    dialog.remove();
    dismissStatisticsReward = null;
    if (previousFocus?.isConnected && previousFocus !== document.body && previousFocus !== document.documentElement && !previousFocus.disabled) previousFocus.focus({ preventScroll: true });
    else if (state.activeNav === 'statistics') document.querySelector?.('.refresh-button')?.focus({ preventScroll: true });
  };
  dismissStatisticsReward = finish;
  const next = () => {
    if (!active || view !== statisticsView || state.activeNav !== 'statistics') { finish(); return; }
    badge = view.pending.find((candidate) => !presented.has(candidate.id + ':' + candidate.tier));
    if (!badge) { finish(); return; }
    presented.add(badge.id + ':' + badge.tier);
    flying = false;
    dialog.setAttribute('data-phase', 'reveal');
    stage.innerHTML = '';
    announcement.innerHTML = '';
    medal = h('div', { class: 'stats-reveal-medal', 'aria-hidden': 'true' });
    const coin = h('div', { class: 'stats-medal-coin', 'data-tier': String(badge.tier) }, [
      ...Array.from({ length: 9 }, (_, i) => h('span', { class: 'stats-medal-layer', style: 'transform:translateZ(' + (i * 2 - 8) + 'px)' })),
      h('span', { class: 'stats-medal-face stats-medal-back' }, renderEmblem(badge.id, badge.tier, 138)),
      h('span', { class: 'stats-medal-face stats-medal-front' }, [renderEmblem(badge.id, badge.tier, 138), h('i', { class: 'stats-medal-shine' })]),
    ]);
    medal.appendChild(coin);
    stage.appendChild(h('div', { class: 'stats-reveal-rays', 'aria-hidden': 'true' }));
    stage.appendChild(h('div', { class: 'stats-reveal-particles', 'aria-hidden': 'true' }, Array.from({ length: 12 }, (_, i) => h('i', { style: '--angle:' + i * 30 + 'deg;--delay:' + (i % 3) * 70 + 'ms' }))));
    stage.appendChild(medal);
    announcement.appendChild(h('p', { class: 'stats-eyebrow' }, 'Palier obtenu'));
    announcement.appendChild(h('h2', {}, badge.name));
    announcement.appendChild(h('p', { class: 'stats-reveal-tier' }, badge.tierName));
    announcement.appendChild(h('p', {}, formatStatNumber(badge.value) + ' ' + badge.unit));
    button.focus({ preventScroll: true });
    later(arrive, reduced() ? 1800 : 2700);
  };
  const complete = () => {
    if (!active) return;
    acknowledgeStatisticsReward(view, badge, account);
    renderStatistics();
    const target = document.querySelector?.('[data-badge-id="' + badge.id + '"]');
    if (!reduced()) arrivalAnimation = target?.animate?.([
      { transform: 'scale(1)', borderColor: 'var(--brand-orange)' },
      { transform: 'scale(1.035)', offset: 0.4, borderColor: 'var(--brand-orange)' },
      { transform: 'scale(1)' },
    ], { duration: 450, easing: 'cubic-bezier(0.2,0,0,1)' });
    dialog.setAttribute('data-phase', 'arrival');
    later(next, reduced() ? 180 : 450);
  };
  const arrive = () => {
    if (!active || flying) return;
    flying = true;
    window.clearTimeout(timer);
    // Garder le focus dans la modale, pas sur le bouton qui devient invisible.
    dialog.focus({ preventScroll: true });
    dialog.setAttribute('data-phase', 'flight');
    const target = document.querySelector?.('[data-badge-id="' + badge.id + '"] > .stats-emblem');
    // La vraie carte entre dans la fenêtre AVANT la mesure des rectangles (FLIP).
    if (!reduced() && target && medal.animate) {
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const from = medal.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const dx = to.left + to.width / 2 - from.left - from.width / 2;
      const dy = to.top + to.height / 2 - from.top - from.height / 2;
      const scale = to.width / from.width;
      const transform = (x, y, k) => 'translate(' + x + 'px, ' + y + 'px) scale(' + k + ')';
      flight = medal.animate([
        { transform: transform(0, 0, 1) },
        { transform: transform(dx * 0.32, dy * 0.22 - 24, 0.78), offset: 0.32 },
        { transform: transform(dx * 0.7, dy * 0.62 - 16, 0.43), offset: 0.68 },
        { transform: transform(dx, dy, scale) },
      ], { duration: 650, easing: 'cubic-bezier(0.4,0,0.2,1)', fill: 'forwards' });
      later(complete, 650);
    } else later(complete, reduced() ? 180 : 0);
  };
  const onMotionChange = () => {
    if (!active || motionAllowed()) return;
    arrivalAnimation?.cancel();
    if (flying) {
      flight?.cancel();
      if (dialog.getAttribute('data-phase') === 'flight') complete();
    }
  };
  motionListeners.add(onMotionChange);
  const skip = () => {
    if (flying) {
      flight?.finish();
      window.clearTimeout(timer);
      if (dialog.getAttribute('data-phase') === 'arrival') next();
      else complete();
    } else arrive();
  };
  const button = h('button', { type: 'button', class: 'stats-reveal-skip', onclick: (event) => { event.stopPropagation(); skip(); } }, 'Passer');
  dialog.appendChild(h('p', { class: 'stats-reveal-caption' }, 'Ton tableau de chasse s’agrandit'));
  dialog.appendChild(stage);
  dialog.appendChild(announcement);
  dialog.appendChild(button);
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') { event.preventDefault(); (flying ? dialog : button).focus({ preventScroll: true }); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); skip(); }
  });
  dialog.addEventListener('click', skip);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); skip(); });
  dialog.addEventListener('close', finish);
  document.body.appendChild(dialog);
  dialog.showModal();
  button.focus();
  next();
}

function renderStrengths(stats) {
  const rows = STAT_WORKLOADS.map((workload) => {
    const totals = stats.workloads[workload];
    return { workload, totals, score: totals.missions * 3 + totals.pullRequests * 2 + totals.reviews };
  });
  const max = Math.max(1, ...rows.map((row) => row.score));
  return h('section', { class: 'stats-panel', 'aria-labelledby': 'stats-strengths-title' }, [
    h('h2', { id: 'stats-strengths-title' }, 'Forces sur 12 mois'),
    h('p', { class: 'stats-panel-sub' }, '3 points par mission terminée, 2 par PR fusionnée, 1 par revue.'),
    h('ul', { class: 'stats-strengths' }, rows.map(({ workload, totals, score }) => h('li', {}, [
      h('span', { class: 'stats-workload' }, [h('span', { class: `stats-swatch w-${workload}`, 'aria-hidden': 'true' }), STAT_LABELS[workload]]),
      h('span', { class: 'stats-score' }, formatStatNumber(score)),
      h('span', { class: 'stats-bar', 'aria-hidden': 'true' }, h('span', { class: `w-${workload}`, style: `width:${Math.round(score / max * 100)}%` })),
      h('span', { class: 'stats-strength-detail' },
        `${formatStatNumber(totals.missions)} missions · ${formatStatNumber(totals.pullRequests)} PR · ${formatStatNumber(totals.reviews)} revues · ${formatStatNumber(totals.hours)} h`),
    ]))),
  ]);
}

function renderMissionTile(value) {
  const tip = h('div', { class: 'stats-week-tooltip stats-mission-tooltip', id: 'stats-mission-tip', role: 'tooltip' },
    'Tâches complétées au cours des 365 derniers jours qui ne sont plus dans ta cour (c\'est-à-dire qui ne sont pas en cours ou en attente).');
  tip.hidden = true;
  let hovered = false;
  let focused = false;
  const escape = (event) => { if (event.key === 'Escape') hide(); };
  const hide = () => {
    tip.hidden = true;
    window.removeEventListener('keydown', escape);
    window.removeEventListener('scroll', position, true);
    window.removeEventListener('resize', position);
    if (dismissStatisticsTooltip === hide) dismissStatisticsTooltip = null;
  };
  const position = () => {
    const anchor = tile.getBoundingClientRect();
    const width = tip.offsetWidth;
    const height = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(anchor.left, document.documentElement.clientWidth - width - 8)) + 'px';
    tip.style.top = Math.max(8, Math.min(anchor.bottom + height <= window.innerHeight - 8 ? anchor.bottom : anchor.top - height, window.innerHeight - height - 8)) + 'px';
  };
  const show = () => {
    dismissStatisticsTooltip?.();
    dismissStatisticsTooltip = hide;
    window.addEventListener('keydown', escape);
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    tip.hidden = false;
    position();
  };
  const info = icon('info', { size: 15 });
  info.setAttribute('aria-hidden', 'true');
  const tile = h('div', {
    class: 'tile stats-mission-tile', tabindex: '0', role: 'group', 'aria-label': `Tâches terminées : ${formatStatNumber(value)}`,
    'aria-describedby': 'stats-mission-tip',
    onmouseenter: () => { hovered = true; show(); }, onmouseleave: () => { hovered = false; if (!focused) hide(); },
    onfocus: () => { focused = true; show(); }, onblur: () => { focused = false; if (!hovered) hide(); },
    onkeydown: (event) => { if (event.key === 'Escape') { hide(); event.stopPropagation(); } },
  }, [h('div', { class: 'n' }, formatStatNumber(value)), h('div', { class: 'l stats-mission-label' }, ['Tâches terminées', info]), tip]);
  return tile;
}

function renderWeeks(stats) {
  const totals = stats.weeks.map((week) => STAT_WORKLOADS.reduce((sum, workload) => sum + week.byWorkload[workload].points, 0));
  const max = Math.max(1, ...totals);
  const format = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short' });
  const weekFormat = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
  const recentFrom = stats.weeks.length - 2;
  return h('section', { class: 'stats-panel', 'aria-labelledby': 'stats-weeks-title' }, [
    h('h2', { id: 'stats-weeks-title' }, 'Activité des 12 dernières semaines'),
    h('p', { class: 'stats-panel-sub' }, 'Survole une semaine ou utilise Tab pour son détail. Un point = une mission terminée, une PR fusionnée ou une revue.'),
    h('div', { class: 'stats-weeks', role: 'group', 'aria-label': 'Activité par semaine et par domaine' }, stats.weeks.map((week, index) => {
      const label = 'Semaine du ' + weekFormat.format(new Date(week.start + 'T12:00:00'));
      const tooltip = h('div', { class: 'stats-week-tooltip', id: 'stats-week-tip-' + index, role: 'tooltip' }, [
        h('strong', {}, label),
        h('table', {}, [
          h('thead', {}, h('tr', {}, ['Domaine', 'Points', 'Heures'].map((text) => h('th', { scope: 'col' }, text)))),
          h('tbody', {}, STAT_WORKLOADS.map((workload) => h('tr', {}, [
            h('th', { scope: 'row' }, STAT_LABELS[workload]),
            h('td', {}, formatStatNumber(week.byWorkload[workload].points)),
            h('td', {}, formatStatNumber(week.byWorkload[workload].hours) + ' h'),
          ]))),
        ]),
      ]);
      tooltip.hidden = true;
      let hovered = false;
      let focused = false;
      const escape = (event) => { if (event.key === 'Escape') hide(); };
      const hide = () => {
        tooltip.hidden = true;
        window.removeEventListener('keydown', escape);
        window.removeEventListener('scroll', position, true);
        window.removeEventListener('resize', position);
        if (dismissStatisticsTooltip === hide) dismissStatisticsTooltip = null;
      };
      const position = () => {
        // Keep the tooltip near the bar, within the panel and viewport.
        const panel = column.parentElement?.parentElement;
        if (panel) {
          const box = panel.getBoundingClientRect();
          const bar = column.querySelector('.stats-week-bar');
          const anchor = (bar.lastElementChild ?? bar).getBoundingClientRect();
          const left = Math.max(box.left + 8, 8);
          const right = Math.min(box.right - 8, document.documentElement.clientWidth - 8);
          tooltip.style.width = Math.max(0, Math.min(340, right - left)) + 'px';
          const width = tooltip.offsetWidth;
          const height = tooltip.offsetHeight;
          const x = anchor.right + 8 + width <= right ? anchor.right + 8
            : anchor.left - 8 - width >= left ? anchor.left - 8 - width
              : Math.max(left, Math.min((anchor.left + anchor.right - width) / 2, right - width));
          const top = Math.max(box.top + 8, 8);
          const bottom = Math.min(box.bottom - 8, window.innerHeight - 8);
          const minY = bottom - top >= height ? top : 8;
          const maxY = bottom - top >= height ? bottom - height : Math.max(8, window.innerHeight - height - 8);
          const y = Math.max(minY, Math.min(anchor.top - height - 8, maxY));
          tooltip.style.left = (x - box.left - panel.clientLeft) + 'px';
          tooltip.style.top = (y - box.top - panel.clientTop) + 'px';
        }
      };
      const show = () => {
        dismissStatisticsTooltip?.();
        dismissStatisticsTooltip = hide;
        window.addEventListener('keydown', escape);
        window.addEventListener('scroll', position, true);
        window.addEventListener('resize', position);
        tooltip.hidden = false;
        position();
      };
      const column = h('div', {
        class: 'stats-week' + (index >= recentFrom ? ' recent' : ''), tabindex: '0', role: 'group',
        'aria-label': label + ' : ' + totals[index] + ' points', 'aria-describedby': 'stats-week-tip-' + index,
        onmouseenter: () => { hovered = true; show(); }, onmouseleave: () => { hovered = false; if (!focused) hide(); },
        onfocus: () => { focused = true; show(); }, onblur: () => { focused = false; if (!hovered) hide(); },
        onkeydown: (event) => { if (event.key === 'Escape') { hide(); event.stopPropagation(); } },
      }, [
        h('span', { class: 'stats-week-total' }, totals[index] ? String(totals[index]) : ''),
        h('div', { class: 'stats-week-bar', 'aria-hidden': 'true' }, STAT_WORKLOADS.filter((workload) => week.byWorkload[workload].points).map((workload) => h('span', {
          class: 'w-' + workload, style: 'height:' + week.byWorkload[workload].points / max * 100 + '%',
        }))),
        h('span', { class: 'stats-week-label' }, format.format(new Date(week.start + 'T12:00:00'))), tooltip,
      ]);
      return column;
    })),
    h('ul', { class: 'stats-legend' }, [
      ...STAT_WORKLOADS.map((workload) => h('li', {}, [h('span', { class: `stats-swatch w-${workload}`, 'aria-hidden': 'true' }), STAT_LABELS[workload]])),
      h('li', { class: 'stats-legend-recent' }, [h('span', { class: 'stats-swatch recent', 'aria-hidden': 'true' }), '2 dernières semaines']),
    ]),
  ]);
}

function renderBadge(badge, stats) {
  const versatileDomains = ['logic-app', 'azure-function', 'microservice'];
  const domainMissions = badge.id === 'versatile' ? versatileDomains.map((key) => stats?.workloads?.[key]?.missions) : [];
  const hasDomainMissions = domainMissions.length === 3 && domainMissions.every(Number.isFinite);
  const versatileXp = hasDomainMissions ? domainMissions.reduce((sum, count) => sum + Math.min(10, count), 0) : 0;
  const versatileProgress = badge.id === 'versatile' && badge.tier === 3 && hasDomainMissions
    ? Math.round(versatileXp / 30 * 100) : null;
  const progress = versatileProgress ?? (badge.next ? Math.min(100, Math.round(badge.value / badge.next * 100)) : 100);
  const progressMax = versatileProgress === null ? (badge.next ?? badge.value) : 30;
  const progressNow = versatileProgress === null ? badge.value : versatileXp;
  const nextText = badge.id === 'versatile' && badge.tier === 3
    ? hasDomainMissions
      ? 'Encore ' + formatStatNumber(30 - versatileXp) + ' mission' + (30 - versatileXp === 1 ? '' : 's') + ' dans les trois domaines pour Légende'
      : 'Légende : 10 missions ou plus dans chacun des trois domaines'
    : badge.next ? 'Encore ' + formatStatNumber(badge.next - badge.value) + ' pour ' + STAT_TIERS[badge.tier + 1] : 'Palier maximal atteint';
  const versatileThresholds = [
    'Écuyer : 1 domaine à 3 missions ou plus',
    'Chevalier : 2 domaines à 3 missions ou plus',
    'Tueur de dragons : 3 domaines à 3 missions ou plus',
    'Légende : 10 missions ou plus dans chacun des trois domaines',
  ];
  return h('li', { class: 'stats-badge' + (badge.tier ? '' : ' locked'), 'data-tier': String(badge.tier), 'data-badge-id': badge.id }, [
    renderEmblem(badge.id, badge.tier),
    h('div', { class: 'stats-badge-body' }, [
      h('strong', {}, badge.name),
      h('span', { class: 'stats-badge-tier' }, badge.tier ? badge.tierName : 'Verrouillé · À débloquer'),
      h('span', { class: 'stats-badge-value' }, formatStatNumber(badge.value) + ' ' + badge.unit),
      h('span', {
        class: 'stats-progress', role: 'progressbar', 'aria-label': 'Progression : ' + badge.name,
        'aria-valuemin': '0', 'aria-valuemax': String(progressMax), 'aria-valuenow': String(Math.min(progressMax, progressNow)),
      }, h('span', { style: 'width:' + progress + '%' })),
      h('span', { class: 'stats-badge-next' }, nextText),
      h('details', { class: 'stats-badge-thresholds' }, [
        h('summary', { 'aria-label': 'Paliers et objectifs — ' + badge.name }, 'Paliers et objectifs'),
        h('p', {}, 'Objectif : ' + badge.unit + '.'),
        badge.id === 'versatile'
          ? h('ol', {}, versatileThresholds.map((label, index) => h('li', {}, label + (badge.tier >= index + 1 ? ' · Atteint' : ''))))
          : badge.thresholds?.length === 4
            ? h('ol', {}, badge.thresholds.map((threshold, index) => h('li', {}, STAT_TIERS[index + 1] + ' : ' + formatStatNumber(threshold) + ' ' + badge.unit + (badge.value >= threshold ? ' · Atteint' : ''))))
            : h('p', {}, 'Seuils détaillés indisponibles dans ce cache. Actualise les statistiques.'),
        badge.id === 'versatile' ? h('p', {}, 'Les domaines concernés sont Logic App, Azure Function et microservice.') : null,
      ]),
    ]),
  ]);
}

function renderStatistics(focusRefresh = false) {
  const data = statisticsView.data;
  const running = (!statisticsView.error && data?.status === 'running') || Boolean(statisticsView.request);
  const disconnected = azureDisconnected() || statisticsView.notConnected;
  const refreshIcon = icon('refresh', { size: 14 });
  refreshIcon.setAttribute('aria-hidden', 'true');
  const refreshButton = h('button', {
    type: 'button', class: 'refresh-button', 'aria-busy': running ? 'true' : 'false', onclick: () => startStatistics(true),
  }, [refreshIcon, running ? 'Synchronisation…' : 'Actualiser']);
  refreshButton.disabled = running || disconnected;
  const content = h('div', { class: 'stats-page' }, h('div', { class: 'page-header' }, [
    h('div', {}, [h('h1', {}, 'Statistiques'), h('div', { class: 'sub' }, 'Ton tableau de chasse des 12 derniers mois')]),
    refreshButton,
  ]));
  if (disconnected) {
    content.appendChild(renderConnectFirst('Dragon Board lira ensuite ton historique pour révéler tes forces et tes badges.'));
    renderShell('statistics', content);
    return;
  }
  if (statisticsView.error) content.appendChild(h('p', { class: 'error', role: 'alert' }, statisticsView.error));
  if (data?.status === 'failed' && data.error && !statisticsView.error) {
    content.appendChild(h('p', { class: 'error', role: 'alert' }, `La synchronisation a échoué : ${data.error}`));
  }
  const stats = data?.statistics;
  if (!stats) {
    if (running || (!data && !statisticsView.error)) content.appendChild(renderStatsLoading(data));
    else content.appendChild(h('button', { type: 'button', onclick: () => startStatistics(true) }, 'Relancer l’analyse'));
    renderShell('statistics', content);
    return;
  }
  if (data.status === 'running') {
    content.appendChild(h('p', { class: 'stats-sync', role: 'status' }, `Mise à jour en arrière-plan · ${data.progress ?? 'Préparation…'}`));
  }
  content.appendChild(renderStatsHero(stats));
  content.appendChild(renderStatsRanks(stats));
  content.appendChild(h('div', { class: 'tiles stats-tiles' }, [
    renderMissionTile(stats.totals.missions),
    ...[
      ['Bugs et issues résolus', stats.totals.bugs],
      ['PR fusionnées', stats.totals.pullRequests],
      ['PR révisées', stats.totals.reviews],
    ].map(([label, value]) => h('div', { class: 'tile' }, [h('div', { class: 'n' }, formatStatNumber(value)), h('div', { class: 'l' }, label)])),
  ]));
  content.appendChild(h('div', { class: 'stats-grid' }, [renderStrengths(stats), renderWeeks(stats)]));
  content.appendChild(h('section', { class: 'stats-badges-section', 'aria-labelledby': 'stats-badges-title' }, [
    h('h2', { id: 'stats-badges-title' }, 'Badges'),
    h('ul', { class: 'stats-badges' }, stats.badges.map((badge) => renderBadge(badge, stats))),
  ]));
  const synced = data.syncedAt ? new Intl.DateTimeFormat('fr-CA', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(data.syncedAt)) : null;
  content.appendChild(h('p', { class: 'stats-footnote' }, `${synced ? `Synchronisé le ${synced}. ` : ''}Historique conservé sur ce poste ; seules les nouveautés sont relues dans Azure DevOps.`));
  for (const warning of data.warnings ?? []) content.appendChild(h('p', { class: 'stats-footnote warning' }, `Projet non lu : ${warning}`));
  renderShell('statistics', content);
  revealStatisticsRewards();
  if (focusRefresh) refreshButton.focus();
  if (statisticsView.storageError) content.appendChild(h('p', { class: 'stats-footnote warning', role: 'status' }, 'Les paliers vus sont mémorisés pour cette session seulement : le stockage local est indisponible.'));
}

// ---------- aide et retours ----------

const HELP_TOPICS = [
  ['Premiers pas et connexions', [
    'Dans Connexions, choisis Azure CLI ou un jeton personnel pour Azure DevOps, puis actualise le tableau de bord. La création de sous-tâches et la modification des heures demandent les droits d’écriture.',
    'Connecte GitHub Copilot pour la préparation, l’implémentation et la vérification du déploiement. Pour les lectures Azure, connecte séparément Azure Portal et choisis un abonnement ; cela ne donne aucun droit supplémentaire.',
  ]],
  ['Retrouver mon travail et mes pull requests', [
    'Overview résume les tâches dans ta cour, les éléments testables et les PR actives. Dans Éléments de travail, filtre aussi par état ou affiche tous les groupes.',
    'Utilise le chevron à côté du titre pour voir les sous-tâches qui te sont assignées. Le lien du numéro ouvre Azure DevOps ; le titre d’une tâche principale ouvre son analyse dans Dragon Board.',
    'Les points et compteurs signalent les nouveautés non lues. Ouvrir la tâche, son analyse ou la PR concernée marque les versions consultées comme lues.',
    'Sur les lignes qui regroupent plusieurs commandes, survole Actions ou active le bouton pour les afficher ; Échap ferme les actions. Le nombre indique les notes personnelles.',
    'Pull requests réunit celles que tu as créées et celles qui te sont assignées pour revue. Les statuts CI, les politiques de fusion et ton vote sont affichés lorsqu’Azure les fournit ; une indisponibilité reste signalée.',
    'Copier la demande de revue prépare un message à coller dans Teams ; complète la mention toi-même. Dragon Board n’envoie pas le message.',
  ]],
  ['Créer une sous-tâche et suivre les heures', [
    'Sur une tâche principale, ouvre Actions puis choisis Ajouter une sous-tâche, saisis son titre et décide si tu veux te l’assigner. Le secteur et l’itération du parent sont repris.',
    'L’estimation initiale est facultative. Si tu la renseignes, le restant est initialisé à la même valeur et le temps complété à zéro. Vérifie le parent dans Azure avant de réessayer si la réponse de création est perdue.',
    'Déplie une sous-tâche assignée et utilise Modifier les heures Azure pour ajuster estimation, restant et complété. Les totaux ne couvrent que les sous-tâches affichées ; les alertes indiquent les heures manquantes ou à actualiser.',
  ], { id: 'subtasks-hours', featured: true, newVersion: '2026-12-09' }],
  ['Lire une analyse', [
    'Ouvre le titre d’une tâche principale pour consulter sa description, son besoin, ses critères et les pages wiki accessibles. Les éléments liés sont du contexte, pas automatiquement du travail à réaliser.',
    'Les passages surlignés sont à examiner, pas un diff officiel. Consulte les sources et les avertissements ; Recharger l’analyse récupère les informations à jour.',
  ]],
  ['Implémenter ou investiguer', [
    'Dans l’analyse, ouvre Implémenter avec Copilot, choisis un dépôt confirmé, une référence locale et un plan ou une investigation. Dragon Board crée une branche et un worktree séparés avant l’analyse.',
    'Échange avec Copilot et examine les permissions. Valide le plan avant de demander les modifications, puis consulte la revue, les fichiers et les tests. Aucun commit ni push automatique ; vérifie et publie toi-même les changements.',
  ]],
  ['Investiguer un bug', [
    'Sur un Bug ou une Issue de la liste des tâches, choisis Investiguer. Confirme le dépôt associé : Dragon Board cherche son clone local, vérifie que son remote correspond au dépôt Azure DevOps et te demande le chemin s’il ne le trouve pas. Le chemin est mémorisé pour ce dépôt et redemandé s’il devient invalide.',
    'Copilot lit le ticket, ses commentaires et ses captures, puis le code et l’historique Git du clone. Pour une Logic App, il consulte ensuite ses exécutions Azure ; pour un microservice, la version déployée et la télémétrie Application Insights. Le type est détecté d’après le clone. Le rapport distingue causes confirmées et hypothèses, avec preuves, correctif proposé non appliqué et limites.',
    'L’investigation est en lecture seule : aucune modification du code ni d’Azure, aucun message Service Bus, aucune donnée envoyée à un service tiers. Pour valider un correctif par un message de test, utilise séparément le skill send-logic-app-test-message, avec ton consentement.',
  ], { id: 'investigation', featured: true, newVersion: '2026-12-10' }],
  ['Vérifier un déploiement', [
    'Depuis une PR terminée, ouvre la vérification du déploiement, choisis TI ou TI MIG et lance-la.',
    'Copilot recherche les preuves entre la modification, le build et le déploiement. Examine les sources et les limites : une vérification ne déploie rien et ne remplace pas un test fonctionnel.',
  ], { id: 'deployment', featured: true, newVersion: '2026-12-09' }],
  ['Organiser mon calendrier', [
    'Dans Calendrier, ajoute ou modifie une tâche Azure ou une entrée manuelle, avec des heures si nécessaire. Les tâches dans ta cour sont ajoutées au jour courant ouvrable après une actualisation réussie : vérifie-les avant de déclarer tes heures.',
    'Demander des lignes de temps prépare un message modifiable à copier. Les entrées sont locales et seules la semaine courante et la précédente sont conservées.',
  ], { id: 'calendar', featured: true, newVersion: '2026-12-09' }],
];

const HELP_DRAFT_KEY = 'nexus-fondftq:help-feedback-draft';

function helpFeatureKey(feature) {
  return `nexus-fondftq:help-feature:${feature.id}:${feature.newVersion}`;
}

function isHelpFeatureSeen(feature) {
  const seen = localStorage.getItem(helpFeatureKey(feature));
  if (seen !== null && seen !== 'seen') throw new Error('Données de suivi invalides.');
  return seen === 'seen';
}

function updateHelpNavIndicator() {
  if (!helpNavButton || !helpNavDot) return;
  let label = 'Aide et avis';
  try {
    const unread = HELP_TOPICS.some(([, , feature]) => feature?.newVersion && !isHelpFeatureSeen(feature));
    helpNavDot.hidden = !unread;
    if (unread) label += ' — nouveautés à consulter';
  } catch (error) {
    helpNavDot.hidden = false;
    label += ' — suivi des nouveautés indisponible';
    console.error('Suivi des nouveautés indisponible :', error);
  }
  helpNavButton.setAttribute('aria-label', label);
  helpNavButton.setAttribute('title', label);
}

function renderHelp() {
  const notice = h('p', { class: 'error', role: 'alert' });
  notice.hidden = true;
  const topics = h('div', { class: 'help-topics' }, HELP_TOPICS.map(([title, steps, feature], index) => {
    const summary = h('summary', {}, title);
    let badge;
    let key;
    if (feature?.featured) {
      const star = icon('star', { filled: true, size: 15 });
      star.setAttribute('aria-hidden', 'true');
      summary.appendChild(h('span', { class: 'help-feature-star', role: 'img', 'aria-label': 'Fonctionnalité en vedette' }, star));
    }
    if (feature?.newVersion) {
      key = helpFeatureKey(feature);
      badge = h('span', { class: 'help-feature-new' }, 'Nouveau');
      try {
        badge.hidden = isHelpFeatureSeen(feature);
      } catch (error) {
        notice.textContent = `Suivi des nouveautés indisponible : ${error.message}`;
        notice.hidden = false;
      }
      summary.appendChild(badge);
    }
    const topic = h('details', { class: 'help-topic', ...(index === 0 ? { open: '' } : {}) }, [
      summary,
      h('ul', {}, steps.map((step) => h('li', {}, step))),
    ]);
    if (badge && key) topic.addEventListener('toggle', () => {
      if (!topic.open || badge.hidden) return;
      try {
        localStorage.setItem(key, 'seen');
        badge.hidden = true;
        updateHelpNavIndicator();
      } catch (error) {
        notice.textContent = `Impossible de mémoriser la consultation : ${error.message}`;
        notice.hidden = false;
      }
    });
    return topic;
  }));
  const content = h('div', { class: 'help-page' }, [
    h('div', { class: 'page-header' }, h('div', {}, [
      h('h1', {}, 'Aide et avis'),
      h('div', { class: 'sub' }, 'Retrouve les parcours de Dragon Board et partage tes idées.'),
    ])),
    h('p', { class: 'help-shortcut' }, h('a', { href: '#help-feedback-heading' }, 'Proposer une idée ou donner un avis')),
    h('section', { 'aria-labelledby': 'help-guide-heading' }, [
      h('h2', { id: 'help-guide-heading' }, 'Comment utiliser Dragon Board'),
      h('p', { class: 'muted' }, 'Choisis un sujet pour afficher les étapes. Les étoiles indiquent les fonctions en vedette ; « Nouveau » disparaît après consultation.'),
      notice, topics,
    ]),
    renderHelpFeedback(),
  ]);
  renderShell('help', content);
}

function renderHelpFeedback() {
  const kind = h('select', { id: 'help-feedback-kind' }, [
    h('option', { value: 'feature' }, 'Proposer une fonctionnalité'),
    h('option', { value: 'avis' }, 'Donner un avis'),
    h('option', { value: 'probleme' }, 'Signaler un problème'),
  ]);
  kind.value = 'feature';
  const message = h('textarea', { id: 'help-feedback-message', rows: '6', placeholder: 'Décris ton idée, ton avis ou le problème rencontré…' });
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' });
  const manual = h('textarea', { rows: '7', readonly: '', 'aria-label': 'Message à copier manuellement' });
  manual.hidden = true;
  const setStatus = (text, error = false) => {
    status.className = error ? 'error' : 'muted';
    status.setAttribute('role', error ? 'alert' : 'status');
    status.textContent = text;
  };
  try {
    const saved = localStorage.getItem(HELP_DRAFT_KEY);
    if (saved !== null) {
      const draft = JSON.parse(saved);
      if (!draft || !['feature', 'avis', 'probleme'].includes(draft.kind) || typeof draft.message !== 'string') throw new Error('Brouillon enregistré invalide.');
      kind.value = draft.kind;
      message.value = draft.message;
      setStatus('Brouillon enregistré sur ce navigateur chargé.');
    }
  } catch (error) {
    setStatus(`Lecture du brouillon impossible : ${error.message}`, true);
  }
  const copy = h('button', { type: 'button', class: 'primary', onclick: async () => {
    const text = message.value.trim();
    if (!text) { setStatus('Écris ton message avant de le copier.', true); message.focus(); return; }
    const labels = { feature: 'Suggestion de fonctionnalité', avis: 'Avis sur Dragon Board', probleme: 'Problème rencontré' };
    const selectedKind = kind.value;
    const draft = `${labels[selectedKind]}\n\n${text}`;
    copy.disabled = true;
    manual.hidden = true;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Le presse-papiers n’est pas disponible.');
      await navigator.clipboard.writeText(draft);
      setStatus(message.value.trim() === text && kind.value === selectedKind
        ? 'Message copié. Tu peux le coller sur GitHub après avoir vérifié son contenu.'
        : 'La version précédente a été copiée. Copie à nouveau pour inclure tes modifications.');
    } catch (error) {
      manual.value = draft;
      manual.hidden = false;
      setStatus(`Copie impossible : ${error.message} Sélectionne le message ci-dessous pour le copier manuellement.`, true);
      manual.focus();
      manual.select();
    } finally { copy.disabled = false; }
  } }, 'Copier le message');
  const save = h('button', { type: 'button', onclick: () => {
    try {
      localStorage.setItem(HELP_DRAFT_KEY, JSON.stringify({ kind: kind.value, message: message.value }));
      setStatus('Brouillon enregistré dans ce navigateur sur ce poste.');
    } catch (error) { setStatus(`Enregistrement local impossible : ${error.message}`, true); }
  } }, 'Enregistrer le brouillon');
  const clear = h('button', { type: 'button', onclick: () => {
    if (!window.confirm('Effacer ce brouillon et sa copie enregistrée dans ce navigateur ?')) return;
    try {
      localStorage.removeItem(HELP_DRAFT_KEY);
      kind.value = 'feature';
      message.value = '';
      manual.value = '';
      manual.hidden = true;
      setStatus('Brouillon effacé de ce navigateur.');
    } catch (error) { setStatus(`Suppression locale impossible : ${error.message}`, true); }
  } }, 'Effacer le brouillon');
  const edited = () => { manual.hidden = true; setStatus('Modifications non enregistrées.'); };
  kind.addEventListener('change', edited);
  message.addEventListener('input', edited);
  return h('section', { class: 'help-feedback', 'aria-labelledby': 'help-feedback-heading' }, [
    h('h2', { id: 'help-feedback-heading' }, 'Une idée ou un avis ?'),
    h('p', {}, 'Prépare ton retour, puis copie-le pour le partager. Tu peux enregistrer un brouillon dans ce navigateur ; rien n’est envoyé automatiquement.'),
    h('label', { class: 'calendar-field', for: 'help-feedback-kind' }, [h('span', {}, 'Type de retour'), kind]),
    h('label', { class: 'calendar-field', for: 'help-feedback-message' }, [h('span', {}, 'Ton message'), message]),
    h('p', { class: 'muted' }, 'Le brouillon enregistré est en clair sur ce poste. Ne mets pas de secret ni de données confidentielles. Les suggestions GitHub du projet sont publiques.'),
    h('div', { class: 'row help-feedback-actions' }, [copy, save, clear]),
    status, manual,
    h('p', {}, [
      h('a', { href: 'https://github.com/AlphaBryan/nexusfondftq/issues/new', target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir une suggestion sur GitHub'),
      ' · Colle ton message, vérifie-le et publie-le toi-même.',
    ]),
  ]);
}

// ---------- contexte d’analyse ----------

function analysisNeedsRefresh(id, entry) {
  return !entry?.context || Date.now() - entry.loadedAt >= ANALYSIS_CACHE_TTL
    || workItemVersions(findWorkItemGroup(id)).some((item) => Date.parse(item.date) > entry.loadedAt);
}

function loadAnalysis(id, refresh = false) {
  let entry = analysisCache.get(id);
  if (entry?.pending) return entry.pending;
  if (!refresh && !analysisNeedsRefresh(id, entry)) return Promise.resolve(entry.context);
  if (entry?.context && workItemVersions(findWorkItemGroup(id)).some((item) => Date.parse(item.date) > entry.loadedAt)) refresh = true;
  if (!entry) entry = {};
  const generation = azureGeneration;
  const revision = state.azureConnectionRevision;
  const account = notificationAccount;
  const pending = api(`/api/azure-devops/workitems/${id}/analysis${refresh ? '?refresh=true' : ''}`)
    .then((context) => {
      if (generation !== azureGeneration || revision !== state.azureConnectionRevision || account !== notificationAccount) throw new Error('La connexion Azure DevOps a changé. Réessaie.');
      entry.context = context;
      entry.loadedAt = context.loadedAt ?? Date.now();
      observeAnalysis(id, context);
      return context;
    })
    .finally(() => {
      if (entry.pending === pending) entry.pending = null;
    });
  entry.pending = pending;
  analysisCache.delete(id);
  analysisCache.set(id, entry);
  if (analysisCache.size > 20) analysisCache.delete(analysisCache.keys().next().value);
  return pending;
}

function prefetchAnalysis(id) {
  return loadAnalysis(id).then((context) => {
    if (context.warnings?.length) console.warn(`Suivi de l’analyse de #${id} incomplet.`, context.warnings);
    return context;
  }).catch((error) => {
    console.warn(`Impossible de précharger l’analyse de #${id}.`, error.message);
  });
}

function prefetchMyCourt() {
  if (analysisPrefetch || !state.azure || typeof state.azureConnectionRevision !== 'string') return;
  const priority = groupWorkItems(state.azure.workItems, state.azure.contextParents ?? [])
    .filter((group) => isInMyCourt(group.item)).slice(0, 3).map((group) => group.item.id);
  const watched = Object.entries(notifications?.items ?? {})
    .filter(([, item]) => item.watchedAt > 0).sort((a, b) => b[1].watchedAt - a[1].watchedAt).slice(0, 20)
    .filter(([, item]) => Date.now() - item.checkedAt >= ANALYSIS_CACHE_TTL).map(([id]) => Number(id));
  const queue = [...new Set([...priority, ...watched])];
  const generation = azureGeneration;
  const account = notificationAccount;
  const pending = Promise.all(Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (queue.length && generation === azureGeneration && account === notificationAccount) await prefetchAnalysis(queue.shift());
  })).finally(() => {
    if (analysisPrefetch === pending) analysisPrefetch = null;
  });
  analysisPrefetch = pending;
}

function analysisUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function renderAnalysisHtml(html, base, images) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const allowed = new Set(['div', 'span', 'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'mark', 'ul', 'ol', 'li',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'code', 'blockquote', 'hr', 'a', 'img']);
  const blocked = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'link', 'meta', 'template']);
  function append(parent, node) {
    if (node.nodeType === 3) { parent.appendChild(document.createTextNode(node.textContent)); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (blocked.has(tag)) return;
    if (tag === 'img') {
      const url = analysisUrl(node.getAttribute('src'), base);
      const image = images.find((entry) => entry.url === url);
      if (!image) return;
      const preview = image.previewUrl;
      if (!preview || !preview.startsWith('/api/azure-devops/analysis/image?')) {
        parent.appendChild(h('a', { href: image.url, target: '_blank', rel: 'noopener noreferrer' }, image.alt || 'Ouvrir l’image externe'));
        return;
      }
      const error = h('span', { class: 'error', role: 'alert' });
      error.hidden = true;
      const img = h('img', { src: preview, alt: image.alt || 'Illustration de l’analyse', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', () => {
        img.hidden = true;
        error.hidden = false;
        error.textContent = 'Image indisponible. Consulte la source Azure DevOps.';
      });
      parent.appendChild(h('figure', {}, [
        h('a', { href: preview, target: '_blank', rel: 'noopener noreferrer', 'aria-label': image.alt || 'Agrandir l’image' }, img),
        error,
      ]));
      return;
    }
    if (!allowed.has(tag)) { for (const child of node.childNodes) append(parent, child); return; }
    const attrs = {};
    if (tag === 'a') {
      const url = analysisUrl(node.getAttribute('href'), base);
      if (url) { attrs.href = url; attrs.target = '_blank'; attrs.rel = 'noopener noreferrer'; }
    }
    if (tag === 'td' || tag === 'th') {
      for (const name of ['colspan', 'rowspan']) {
        const value = Number(node.getAttribute(name));
        if (Number.isInteger(value) && value > 0 && value <= 100) attrs[name] = String(value);
      }
    }
    const element = h(tag, attrs);
    for (const child of node.childNodes) append(element, child);
    parent.appendChild(element);
  }
  const body = h('div', { class: 'analysis-rich' });
  for (const node of template.content.childNodes) append(body, node);
  return body;
}

async function openAnalysis(id, returnNav = state.activeNav, refresh = false) {
  const request = ++analysisRequest;
  const generation = azureGeneration;
  const nav = `analysis:${id}`;
  const back = ['overview', 'workitems', 'pullrequests'].includes(returnNav) ? returnNav : 'workitems';
  const cached = analysisCache.get(id);
  const readVersions = workItemVersions(findWorkItemGroup(id));
  const readAccount = notificationAccount;
  const heading = h('h1', {}, `Analyse · #${id}`);
  const content = h('div', { class: 'analysis-page' }, [
    h('div', { class: 'page-header' }, [
      h('div', {}, [heading, h('div', { class: 'sub' }, 'Description, documents et sources Azure DevOps')]),
      h('button', { type: 'button', onclick: () => navigate(back) }, 'Retour aux tâches'),
    ]),
  ]);
  const progress = h('p', { class: 'muted', role: 'status' }, 'Chargement des descriptions et de l’analyse…');
  content.appendChild(progress);
  const body = h('div');
  content.appendChild(body);
  renderShell(nav, content);
  function display(context) {
    const currentSource = context.sources.find((source) => source.id === id);
    heading.textContent = currentSource?.title ? `Analyse · #${id} — ${currentSource.title}` : `Analyse · #${id}`;
    disposeCopilotView?.();
    disposeCopilotView = null;
    body.innerHTML = '';
    for (const warning of context.warnings) body.appendChild(h('p', { class: 'error', role: 'alert' }, warning));
    body.appendChild(renderCopilotActions(id, currentSource?.title ?? ''));
    const repositories = renderAnalysisRepositories(id);
    const implementation = renderImplementation(id);
    const disposePreparation = disposeCopilotView;
    disposeCopilotView = () => { disposePreparation?.(); repositories.dispose(); implementation.dispose(); };
    body.appendChild(repositories.panel);
    body.appendChild(implementation.panel);
    body.appendChild(h('p', { class: 'muted' }, 'La description de la tâche précise le travail demandé ; le wiki et les tâches liées apportent le contexte.'));
    const layout = h('div', { class: 'analysis-layout' });
    const sources = h('aside', { class: 'analysis-sources', 'aria-label': 'Sources de l’analyse' }, h('h2', {}, 'Sources'));
    for (const source of context.sources) {
      sources.appendChild(h('div', { class: 'analysis-source' }, [
        h('a', {
          href: source.url, target: '_blank', rel: 'noopener noreferrer',
          ...workItemReadHandlers(workItemVersions(findWorkItemGroup(source.id))),
        }, `#${source.id} — ${source.title}`),
        h('p', { class: 'muted' }, source.id === id ? 'Tâche consultée'
          : source.via ? `${source.via.relation} depuis #${source.via.from} · contexte associé à vérifier` : 'Contexte associé à vérifier'),
      ]));
    }
    sources.appendChild(h('h2', {}, 'Pages wiki'));
    if (!context.wikis.length) sources.appendChild(h('p', { class: 'muted' }, 'Aucune page wiki chargée.'));
    for (const wiki of context.wikis) sources.appendChild(h('p', {}, h('a', {
      href: wiki.url, target: '_blank', rel: 'noopener noreferrer',
    }, wiki.path.split('/').filter(Boolean).at(-1) || wiki.path)));
    const documents = h('div', { class: 'analysis-documents' });
    const relatedSources = context.sources.filter((source) => source.id !== id);
    const directWikis = context.wikis.filter((wiki) => wiki.sourceIds.includes(id));
    const relatedWikis = context.wikis.filter((wiki) => !wiki.sourceIds.includes(id));
    documents.appendChild(h('h2', {}, `Tâche #${id} · demande`));
    if (!currentSource) documents.appendChild(h('p', { class: 'error', role: 'alert' }, 'La description de la tâche consultée est indisponible. Vérifie la tâche dans Azure DevOps.'));
    else if (!currentSource.sections.length) documents.appendChild(h('p', { class: 'muted' }, 'Aucune description disponible pour cette tâche. Confirme le travail demandé avant de te baser sur les éléments liés.'));
    if (currentSource) {
      for (const section of currentSource.sections) documents.appendChild(h('details', {
        class: 'analysis-document', open: '',
      }, [
        h('summary', {}, `${section.name} · #${currentSource.id}`),
        renderAnalysisHtml(section.html, currentSource.url, section.images),
      ]));
    }
    const renderWiki = (wiki) => h('details', { class: 'analysis-document' }, [
      h('summary', {}, wiki.path.split('/').filter(Boolean).at(-1) || wiki.path),
      h('p', { class: 'analysis-provenance muted' }, wiki.sourceIds.length
        ? `Lien trouvé dans ${wiki.sourceIds.map((value) => `#${value}`).join(', ')}`
        : 'Tâche source non indiquée.'),
      renderAnalysisHtml(wiki.html, wiki.url, wiki.images),
    ]);
    documents.appendChild(h('h2', {}, 'Analyse wiki'));
    if (!directWikis.length) documents.appendChild(h('p', { class: 'muted' }, context.wikis.length
      ? 'Aucune page wiki liée directement à cette tâche. Les pages trouvées dans les éléments liés sont dans le contexte associé.'
      : 'Aucun wiki accessible trouvé dans la tâche ou les liens explorés. Consulte les sources Azure DevOps.'));
    for (const wiki of directWikis) documents.appendChild(renderWiki(wiki));
    if (relatedSources.length || relatedWikis.length) {
      const related = h('details', { class: 'analysis-related' }, [
        h('summary', {}, `Contexte associé · ${relatedSources.length} élément(s) · ${relatedWikis.length} page(s) wiki`),
        h('p', { class: 'muted' }, 'Les éléments liés et leurs wikis apportent du contexte ; ils ne définissent pas automatiquement le travail demandé.'),
      ]);
      for (const source of relatedSources) {
        related.appendChild(h('h3', {}, `#${source.id} — ${source.title}`));
        if (source.via) related.appendChild(h('p', { class: 'muted' }, `${source.via.relation} depuis #${source.via.from}`));
        if (!source.sections.length) related.appendChild(h('p', { class: 'muted' }, `#${source.id} : aucune description disponible.`));
        for (const section of source.sections) related.appendChild(h('details', { class: 'analysis-document' }, [
          h('summary', {}, `${section.name} · #${source.id}`),
          renderAnalysisHtml(section.html, source.url, section.images),
        ]));
      }
      if (relatedWikis.length) related.appendChild(h('h3', {}, 'Pages wiki associées'));
      for (const wiki of relatedWikis) related.appendChild(renderWiki(wiki));
      documents.appendChild(related);
    }
    layout.appendChild(documents);
    layout.appendChild(sources);
    body.appendChild(layout);
    body.appendChild(h('button', { type: 'button', onclick: () => openAnalysis(id, back, true) }, 'Recharger l’analyse'));
    if (readAccount === notificationAccount) markWorkItemsRead(readVersions, id, context.wikiVersion, context.loadedAt ?? Date.now());
  }
  if (cached?.context) {
    display(cached.context);
    if (!refresh && !analysisNeedsRefresh(id, cached)) {
      progress.hidden = true;
      return;
    }
    progress.textContent = 'Analyse en mémoire affichée · Actualisation en cours…';
  }
  try {
    const context = await loadAnalysis(id, refresh);
    if (request !== analysisRequest || generation !== azureGeneration || state.activeNav !== nav) return;
    progress.hidden = true;
    display(context);
  } catch (error) {
    if (request !== analysisRequest || generation !== azureGeneration || state.activeNav !== nav) return;
    progress.className = 'error';
    progress.setAttribute('role', 'alert');
    progress.textContent = cached?.context ? `Analyse en mémoire affichée · ${error.message}` : error.message;
    content.appendChild(h('button', { type: 'button', onclick: () => openAnalysis(id, back, true) }, 'Réessayer'));
  }
}

// ---------- actions documentaires Copilot ----------

function renderImplementationText(text) {
  const lines = String(text || '').split('\n');
  const result = h('div', {});
  let body = [];
  let fence = null;
  const flush = () => { if (body.length) { result.appendChild(h('p', { class: 'implementation-text' }, body.join('\n'))); body = []; } };
  for (const line of lines) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      body.push(line);
      continue;
    }
    const heading = !fence && line.match(/^##\s+(.+?)\s*$/);
    if (heading) { flush(); result.appendChild(h('h4', {}, heading[1])); }
    else body.push(line);
  }
  flush();
  return result;
}

function renderImplementation(id, options = {}) {
  const endpoint = `/api/copilot/workitems/${id}/implementation`;
  let disposed = false;
  let job = null;
  let busy = false;
  let polling = null;
  let snapshot = '';
  let refreshVersion = 0;
  let chatDraft = '';
  let answerDraft = '';
  const trigger = h('button', { type: 'button', class: 'primary' }, 'Implémenter avec Copilot');
  const content = h('div', { class: 'implementation-content', 'aria-live': 'polite' });
  content.hidden = !options.investigation;
  const dialog = h('dialog', { class: 'implementation-dialog', 'aria-labelledby': 'implementation-dialog-heading' });
  const panel = h('section', { class: 'copilot-panel implementation-panel' }, [
    h('div', { class: 'copilot-heading' }, [h('h2', {}, 'Implémentation'), trigger]),
    h('p', { class: 'muted' }, 'Analyse du code, plan ou investigation, puis validation avant toute modification.'),
    content, dialog,
  ]);
  if (options.investigation) { trigger.hidden = true; panel.hidden = true; }
  const stopPolling = () => {
    if (polling !== null) window.clearInterval(polling);
    polling = null;
  };
  const error = h('p', { class: 'error', role: 'alert' });
  error.hidden = true;
  panel.appendChild(error);
  const retryTracking = h('button', { type: 'button', onclick: () => refresh() }, 'Réessayer le suivi du correctif');
  retryTracking.hidden = true;
  if (options.investigation) panel.appendChild(retryTracking);
  const showError = (reason) => { if (!disposed) { if (options.investigation) { panel.hidden = false; retryTracking.hidden = false; } error.textContent = reason.message; error.hidden = false; } };
  const checkRevision = (data) => {
    if (data.azureConnectionRevision !== state.azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé. Actualise les tâches.');
  };
  const refresh = async () => {
    if (busy || disposed) return;
    const version = ++refreshVersion;
    try {
      const data = await api(endpoint);
      if (disposed || version !== refreshVersion) return;
      checkRevision(data);
      job = data.job;
      error.hidden = true;
      retryTracking.hidden = true;
      update();
    } catch (reason) { if (version === refreshVersion) { stopPolling(); showError(reason); } }
  };
  const action = async (name, body = {}) => {
    if (busy || disposed) return;
    busy = true;
    refreshVersion++;
    error.hidden = true;
    update();
    try {
      const data = await api(`${endpoint}/${name}`, { method: 'POST', body: { azureConnectionRevision: state.azureConnectionRevision, ...body } });
      if (disposed) return;
      checkRevision(data);
      job = data.job;
      if (name === 'chat') chatDraft = '';
      if (name === 'answer') answerDraft = '';
    } catch (reason) { showError(reason); }
    finally { busy = false; if (!disposed) update(); }
  };
  const openSetup = () => {
    const tracking = repositoryTracking;
    const association = tracking?.data?.items[id];
    if (!association) {
      showError(new Error('Aucun dépôt disponible. Actualise la recherche depuis les éléments de travail.'));
      return;
    }
    const candidates = association.confirmed ? (association.suggestions ?? association.matches) : association.matches;
    if (!candidates.length) {
      showError(new Error('Aucun dépôt proposé. Actualise la recherche depuis les éléments de travail.'));
      return;
    }
    let selected = repositoryRetained(association) && association.matches.length === 1 ? association.matches[0].repository.id : '';
    let mode = 'plan';
    const baseBranch = h('input', { type: 'text', value: 'HEAD', autocomplete: 'off' });
    const notice = h('p', { class: 'error', role: 'alert' });
    notice.hidden = true;
    const confirm = h('button', { type: 'button', class: 'primary' }, 'Analyser le code');
    const close = h('button', { type: 'button', onclick: () => dialog.close() }, 'Annuler');
    dialog.innerHTML = '';
    dialog.appendChild(h('h2', { id: 'implementation-dialog-heading' }, 'Préparer l’implémentation'));
    dialog.appendChild(h('p', { class: 'muted' }, 'Choisis un dépôt. Son clone local et son remote seront vérifiés avant toute lecture.'));
    const choices = h('fieldset', {}, [h('legend', {}, 'Dépôt à utiliser')]);
    for (const match of candidates) {
      const radio = h('input', { type: 'radio', name: `implementation-repository-${id}` });
      radio.checked = selected === match.repository.id;
      radio.addEventListener('change', () => { if (radio.checked) selected = match.repository.id; });
      choices.appendChild(h('label', { class: 'implementation-choice' }, [
        radio, h('span', {}, [match.repository.name, ...(match.repository.project ? [` · ${match.repository.project}`] : [])]),
      ]));
    }
    dialog.appendChild(choices);
    const modes = h('fieldset', {}, [h('legend', {}, 'Première étape')]);
    for (const [value, label] of [['plan', 'Plan d’implémentation'], ['bug', 'Investigation du bug et solutions']]) {
      const radio = h('input', { type: 'radio', name: `implementation-mode-${id}` });
      radio.checked = value === mode;
      radio.addEventListener('change', () => { if (radio.checked) mode = value; });
      modes.appendChild(h('label', { class: 'implementation-choice' }, [radio, label]));
    }
    dialog.appendChild(modes);
    dialog.appendChild(h('label', { class: 'implementation-image' }, [
      h('span', {}, 'Branche de départ (HEAD ou origin/nom)'), baseBranch,
    ]));
    dialog.appendChild(h('p', { class: 'muted' }, 'Utilise une référence déjà présente localement, par exemple origin/projet/tr-manage. Les commandes et tests sur ton poste peuvent demander ton autorisation.'));
    dialog.appendChild(h('p', { class: 'muted' }, 'Les extraits des fichiers lus et la description de la tâche sont transmis à Copilot.'));
    dialog.appendChild(h('p', { class: 'muted' }, 'Une branche locale et un worktree sont créés avant l’analyse. Les commandes autorisées peuvent agir hors du worktree ou sur le réseau. Aucun commit ni push automatique.'));
    dialog.appendChild(notice);
    dialog.appendChild(h('div', { class: 'row' }, [confirm, close]));
    confirm.addEventListener('click', async () => {
      if (!selected) { notice.textContent = 'Sélectionne un dépôt.'; notice.hidden = false; return; }
      if (busy) return;
      busy = true;
      confirm.disabled = true;
      notice.hidden = true;
      try {
        if (!repositoryRetained(association) || association.matches.length !== 1 || association.matches[0].repository.id !== selected) {
          await confirmRepositoryAssociation({ id }, [selected]);
          const confirmed = tracking.data?.items[id];
          if (tracking !== repositoryTracking || tracking.confirmError?.id === id || !confirmed?.confirmed
            || confirmed.matches.length !== 1 || confirmed.matches[0].repository.id !== selected) {
            throw new Error(tracking.confirmError?.message || 'Impossible de confirmer le dépôt. Réessaie.');
          }
        }
        const data = await api(endpoint, { method: 'POST', body: { azureConnectionRevision: state.azureConnectionRevision, mode, image: '', baseBranch: baseBranch.value.trim() || 'HEAD' } });
        if (disposed) return;
        checkRevision(data);
        job = data.job;
        dialog.close();
      } catch (reason) { notice.textContent = reason.message; notice.hidden = false; }
      finally { busy = false; confirm.disabled = false; if (!disposed) update(); }
    });
    dialog.showModal();
  };
  const update = () => {
    if (disposed) return;
    if (options.investigation) panel.hidden = !job;
    trigger.disabled = busy;
    trigger.textContent = job ? 'Afficher le parcours' : 'Implémenter avec Copilot';
    const key = JSON.stringify([job, busy]);
    if (key === snapshot) return;
    snapshot = key;
    content.innerHTML = '';
    if (!job) {
      content.appendChild(h('p', { class: 'muted' }, 'Aucun parcours lancé.'));
      content.appendChild(h('button', { type: 'button', class: 'primary', ...(busy ? { disabled: 'true' } : {}), onclick: openSetup }, 'Commencer'));
      stopPolling();
      return;
    }
    const main = h('div', { class: 'inv-col' });
    const dossier = h('div', {});
    const running = ['preparing', 'planning', 'implementing', 'reviewing'].includes(job.phase);
    const phases = { preparing: 'Préparation', planning: 'Planification', approval: 'Validation du plan', implementing: 'Implémentation', reviewing: 'Revue', ready: 'Terminé', failed: 'Échec', cancelled: 'Annulé' };
    const phase = phases[job.phase] || job.phase;
    content.appendChild(h('div', { class: 'implementation-report' }, [
      h('div', { class: 'inv-head' }, h('div', {}, [h('div', { class: 'inv-pretitle' }, 'Implémentation'),
        h('h3', {}, ['Phase : ', h('span', { class: 'inv-pill inv-pill-muted' }, phase)])])),
      h('div', { class: 'inv-grid' }, [main, h('aside', { class: 'inv-col' }, [renderInvestigationCard('Dossier', dossier)])]),
    ]));
    if (job.outcome) {
      const o = job.outcome;
      const label = !o.implemented ? 'Aucun changement' : o.tested === 'passed' ? 'Implémenté et testé ✓' : o.tested === 'failed' ? 'Implémenté, tests échoués' : 'Implémenté, non testé — voir Comment tester';
      main.appendChild(h('section', { class: 'implementation-verdict', 'aria-label': 'Verdict du correctif' }, [h('strong', {}, label), h('p', {}, o.summary)]));
    }
    main.appendChild(h('p', { class: job.phase === 'failed' ? 'error' : 'muted', role: job.phase === 'failed' ? 'alert' : 'status' },
      job.error ? `${job.progress} ${job.error}` : job.progress));
    dossier.appendChild(h('p', { class: 'muted' }, `Dépôt : ${job.repository.name} · ${job.repository.project}`));
    if (job.baseBranch) dossier.appendChild(h('p', { class: 'muted' }, 'Branche de départ : ' + job.baseBranch + (job.baseRevision ? ' · révision ' + job.baseRevision : '') + (job.baseFetched ? ' · à jour d’origin' : '')));
    if (job.baseWarning) dossier.appendChild(h('p', { class: 'error', role: 'alert' }, job.baseWarning));
    if (job.workload !== undefined) dossier.appendChild(h('p', { class: 'muted' }, job.workload && WORKLOAD_LABELS[job.workload]
      ? `Consignes ${WORKLOAD_LABELS[job.workload]} chargées d’après le titre ; type à vérifier dans le code.`
      : 'Type technique non déterminé ou ambigu : consignes générales uniquement.'));
    if (job.branch && job.worktree) dossier.appendChild(h('div', { class: 'implementation-location' }, [
      h('p', {}, `Branche : ${job.branch}`), h('p', {}, `Worktree : ${job.worktree}`),
      h('p', { class: 'muted' }, 'Les changements du clone d’origine ne sont pas inclus. Le worktree est conservé si tu fermes le parcours ; les filtres Git, notamment LFS, ne sont pas exécutés automatiquement.'),
    ]));
    const transcript = h('div', { class: 'implementation-transcript', 'aria-label': 'Conversation Copilot' });
    for (const entry of job.messages) transcript.appendChild(h('section', { class: 'implementation-message' }, [
      h('h3', {}, entry.role === 'user' ? 'Toi' : entry.role === 'review' ? 'Revue indépendante' : 'Copilot'),
      entry.html ? renderAnalysisHtml(entry.html, 'https://fstq.visualstudio.com', [])
        : renderImplementationText(entry.text),
    ]));
    main.appendChild(transcript);
    if (job.inspectedFiles?.length) main.appendChild(h('details', { class: 'implementation-tests' }, [
      h('summary', {}, `Fichiers consultés par Dragon Board · ${job.inspectedFiles.length}`),
      h('pre', {}, job.inspectedFiles.join('\n')),
    ]));
    if (job.toolFailures?.length) main.appendChild(h('details', { class: 'implementation-tests' }, [
      h('summary', {}, `Appels d’outil échoués · ${job.toolFailures.length}`),
      ...job.toolFailures.map((failure) => h('p', { class: 'error' }, failure)),
    ]));
    if (job.tests?.length) {
      const tests = h('details', { class: 'implementation-tests' }, [h('summary', {}, `Tests · ${job.tests.length}`)]);
      for (const test of job.tests) tests.appendChild(h('section', {}, [
        h('h3', {}, test.status === 'passed' ? 'Réussi' : test.status === 'failed' ? 'Échoué' : 'Non exécuté'),
        h('pre', {}, test.command), h('pre', {}, test.output),
      ]));
      main.appendChild(tests);
    }
    if (job.changes !== undefined) main.appendChild(h('details', { class: 'implementation-tests' }, [
      h('summary', {}, 'Fichiers modifiés selon Git'), h('pre', {}, job.changes || 'Aucune modification détectée.'),
    ]));
    if (job.question) {
      const question = h('section', { class: 'implementation-question', 'aria-label': 'Question de Copilot' }, [
        h('h3', {}, 'Copilot attend ta réponse'), h('p', { class: 'implementation-text' }, job.question.question),
      ]);
      for (const choice of job.question.choices) question.appendChild(h('button', {
        type: 'button', ...(busy ? { disabled: 'true' } : {}),
        onclick: () => action('answer', { questionId: job.question.id, answer: choice }),
      }, choice));
      if (job.question.allowFreeform) {
        const answer = h('textarea', { rows: '3', 'aria-label': 'Ta réponse à Copilot' });
        answer.value = answerDraft;
        answer.addEventListener('input', () => { answerDraft = answer.value; });
        question.appendChild(answer);
        question.appendChild(h('button', {
          type: 'button', ...(busy ? { disabled: 'true' } : {}),
          onclick: () => action('answer', { questionId: job.question.id, answer: answer.value }),
        }, 'Répondre'));
      }
      main.appendChild(question);
    } else if (job.phase === 'approval' || job.phase === 'ready') {
      const message = h('textarea', { rows: '3', 'aria-label': 'Message à Copilot', placeholder: 'Pose une question ou demande un changement…' });
      message.value = chatDraft;
      message.addEventListener('input', () => { chatDraft = message.value; });
      main.appendChild(message);
      const buttons = h('div', { class: 'row' }, [
        h('button', { type: 'button', ...(busy ? { disabled: 'true' } : {}), onclick: () => action('chat', { prompt: message.value, apply: false }) }, 'Poser une question'),
      ]);
      if (job.phase === 'approval') buttons.appendChild(h('button', {
        type: 'button', class: 'primary', ...(busy ? { disabled: 'true' } : {}), onclick: () => action('approve'),
      }, 'Valider le plan et implémenter'));
      if (job.phase === 'ready') buttons.appendChild(h('button', {
        type: 'button', class: 'primary', ...(busy ? { disabled: 'true' } : {}),
        onclick: () => action('chat', { prompt: message.value, apply: true }),
      }, 'Demander et autoriser les changements'));
      main.appendChild(buttons);
    }
    if (job.phase === 'ready' && job.branch && /^https:\/\/fstq\.visualstudio\.com\/[^?#]+\/_git\/[^/?#]+$/.test(job.repository.url)) {
      const url = `${job.repository.url}/pullrequestcreate?sourceRef=${encodeURIComponent(`refs/heads/${job.branch}`)}`;
      main.appendChild(h('p', { class: 'muted' }, 'Après avoir créé ton commit et poussé ta branche, ouvre Azure DevOps pour créer la PR.'));
      main.appendChild(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir la création de PR'));
    }
    main.appendChild(h('button', {
      type: 'button', ...(busy ? { disabled: 'true' } : {}),
      onclick: () => {
        if (window.confirm('Fermer ce parcours ? Le worktree et ses modifications seront conservés.')) action('close');
      },
    }, running ? 'Annuler et fermer le parcours' : 'Fermer le parcours'));
    if (running && polling === null) polling = window.setInterval(refresh, 2000);
    if (!running) stopPolling();
  };
  trigger.addEventListener('click', async () => {
    content.hidden = !content.hidden;
    if (!content.hidden) await refresh();
  });
  update();
  if (options.investigation) void refresh();
  return { panel, refresh, setJob: (value) => { refreshVersion++; job = value; error.hidden = true; retryTracking.hidden = true; content.hidden = false; update(); }, dispose: () => { disposed = true; stopPolling(); if (dialog.open) dialog.close(); } };
}

function showCopilotTerminal() {
  try {
    return localStorage.getItem(COPILOT_TERMINAL_KEY) === 'true';
  } catch (error) {
    console.warn('Préférence du terminal Copilot indisponible :', error);
    return false;
  }
}

const COPILOT_KIND_CONFIG = {
  estimation: {
    endpointSuffix: '',
    heading: 'Estimation',
    actionLabel: 'Estimer avec Copilot',
    relaunchLabel: 'Relancer l’estimation',
    runningLabel: 'Estimation en cours…',
    cancelNoun: 'l’estimation',
    description: 'Estime le travail demandé dans la tâche, en utilisant le wiki comme contexte. Fourchette indicative ; images et code exclus.',
    runningStatus: 'Estimation en arrière-plan… Tu peux changer de page et revenir ici.',
    completedStatus: 'Estimation indicative terminée · À valider par le développeur.',
    idleStatus: 'Aucune estimation lancée. Le résultat restera disponible ici pendant cette session.',
  },
  validation: {
    endpointSuffix: '/validation',
    heading: 'Relecture de la tâche',
    actionLabel: 'Relire la tâche',
    relaunchLabel: 'Relancer la relecture',
    runningLabel: 'Relecture en cours…',
    cancelNoun: 'la relecture',
    description: 'Compare la demande de la tâche au wiki et relève les incohérences, cas manquants et questions. Relecture documentaire : ni code, ni images, ni accès vérifiés.',
    runningStatus: 'Relecture en arrière-plan… Tu peux changer de page et revenir ici.',
    completedStatus: 'Relecture terminée · Les remarques restent à confirmer.',
    idleStatus: 'Aucune validation lancée. Le résultat restera disponible ici pendant cette session.',
  },
  verification: {
    endpointSuffix: '/verification',
    heading: 'Vérifications techniques réelles',
    actionLabel: 'Vérifier les accès et le code',
    relaunchLabel: 'Relancer les vérifications',
    runningLabel: 'Vérification en cours…',
    cancelNoun: 'la vérification active',
    description: 'Vérifie les accès, secrets, contrats et dépôts pertinents pour la tâche avec Azure CLI et des appels réels. Les opérations non testables et les limites sont indiquées.',
    runningStatus: 'Vérifications en cours (Azure CLI, API, dépôts). Tu peux consulter les documents en attendant.',
    completedStatus: 'Vérifications terminées · Résultats et limites ci-dessous.',
    idleStatus: 'Aucune vérification technique lancée. Le résultat restera disponible ici pendant cette session.',
  },
  deploiement: {
    endpointSuffix: '/deploiement',
    heading: 'Vérification du déploiement',
    actionLabel: 'Vérifier le déploiement',
    relaunchLabel: 'Relancer la vérification',
    runningLabel: 'Vérification en cours…',
    cancelNoun: 'la vérification du déploiement',
    description: 'Compare le changement, le build et l’artefact avec le déploiement de l’environnement choisi.',
    runningStatus: 'Vérification du déploiement en cours…',
    completedStatus: 'Vérification terminée · Consulte les preuves et les limites.',
    idleStatus: 'Aucune vérification du déploiement lancée.',
  },
  investigation: {
    endpointSuffix: '/investigation',
    heading: 'Investigation du bug',
    actionLabel: 'Lancer l’investigation',
    relaunchLabel: 'Relancer l’investigation',
    runningLabel: 'Investigation en cours…',
    cancelNoun: 'l’investigation',
    description: 'Lit le ticket et ses captures, le code et l’historique Git du clone, puis les exécutions de la Logic App ou le déploiement et la télémétrie Azure du microservice. Lecture seule : rien n’est modifié ni envoyé.',
    runningStatus: 'Investigation en cours (ticket, code, exécutions Azure). Tu peux quitter cette page et y revenir.',
    completedStatus: 'Investigation terminée · Causes, preuves et limites ci-dessous.',
    idleStatus: 'Aucune investigation lancée pour ce bug.',
  },
};

function renderCopilotActions(id, title) {
  let views = [];
  let changing = false;
  let disposed = false;
  const start = h('button', { type: 'button', class: 'primary' }, 'Préparer le développement');
  const cancel = h('button', { type: 'button' }, 'Annuler la préparation');
  const overview = h('div', { class: 'preparation-overview', 'aria-live': 'polite' });
  const status = h('p', { class: 'muted', role: 'status' });
  const update = () => {
    if (disposed || views.length !== 3) return;
    const snapshots = views.map((view) => view.snapshot());
    const running = snapshots.some((entry) => entry.job?.status === 'running');
    const loading = snapshots.some((entry) => entry.loading);
    const busy = changing || snapshots.some((entry) => entry.busy);
    start.disabled = loading || busy || running;
    start.setAttribute('aria-busy', String(busy || running));
    start.textContent = busy ? 'Lancement…' : running ? 'Préparation en cours…'
      : snapshots.some((entry) => entry.job) ? 'Relancer la préparation' : 'Préparer le développement';
    cancel.hidden = !running;
    cancel.disabled = busy;
    status.textContent = loading ? 'Chargement des résultats…' : running
      ? 'Préparation en cours. Tu peux quitter cette page et y revenir.' : '';
    overview.innerHTML = '';
    for (const entry of snapshots) {
      const { kind, job, error } = entry;
      let value = loading && entry.loading ? 'Chargement…' : error ? 'Suivi indisponible'
        : !job ? 'Non lancé' : job.status === 'running' ? 'En cours…'
          : job.status === 'failed' ? 'Échec' : job.status === 'cancelled' ? 'Annulé' : 'Terminé';
      if (!error && job?.status === 'completed') {
        if (kind === 'estimation' && job.estimate) value = job.estimate.canEstimate
          ? `${job.estimate.totalMinimumHours.toLocaleString('fr-CA')} – ${job.estimate.totalMaximumHours.toLocaleString('fr-CA')} h`
          : 'Estimation impossible';
        if (kind === 'validation' && job.review) value = `${job.review.inconsistencyCount} incohérence(s) · ${job.review.gapCount} cas manquant(s)`;
        if (kind === 'verification' && job.verification) value = job.log?.some((line) => /^0 appels? d’outil/.test(line))
          ? 'Aucun appel exécuté' : `${job.verification.confirmedCount} confirmé(s) · ${job.verification.deniedCount} infirmé(s) · ${job.verification.untestableCount} non testable(s)`;
      }
      overview.appendChild(h('div', { class: 'preparation-metric' }, [
        h('span', { class: 'muted' }, kind === 'validation' ? 'Points à clarifier' : kind === 'verification' ? 'Vérifications réelles' : 'Estimation Copilot'),
        h('strong', {}, value),
        ...(job?.status === 'running' && job.progress ? [h('span', { class: 'muted' }, job.progress)] : []),
        ...(!error && job?.status === 'completed' && kind !== 'verification' && job.log?.some((line) => /^0 appels? d’outil/.test(line))
          ? [h('span', { class: 'preparation-warning' }, kind === 'validation'
            ? 'Documents fournis ; aucun outil utilisé pour cette relecture.'
            : 'Documents fournis ; aucun outil utilisé pour cette estimation.')] : []),
      ]));
    }
  };
  views = ['validation', 'verification', 'estimation'].map((kind) => renderCopilotAction(id, kind, update));
  start.addEventListener('click', async () => {
    if (changing || start.disabled) return;
    changing = true;
    update();
    await Promise.all(views.map((view) => view.change('start')));
    changing = false;
    update();
  });
  cancel.addEventListener('click', async () => {
    if (changing || cancel.disabled) return;
    changing = true;
    update();
    await Promise.all(views.filter((view) => view.snapshot().job?.status === 'running').map((view) => view.change('cancel')));
    changing = false;
    update();
  });
  disposeCopilotView = () => { disposed = true; for (const view of views) view.dispose(); };
  const panel = h('section', { class: 'copilot-panel preparation-panel', 'aria-labelledby': 'preparation-heading' }, [
    h('div', { class: 'copilot-heading' }, [h('h2', { id: 'preparation-heading' }, 'Préparation au développement'), h('div', { class: 'row' }, [start, cancel])]),
    h('p', { class: 'muted' }, 'Un clic lance la relecture, les vérifications et l’estimation avec Copilot. Chaque volet peut consulter les dépôts, Azure CLI et des API. Les demandes d’autorisation apparaissent ici.'),
    h('p', { class: 'muted' }, detectWorkload(title)
      ? `Type suggéré d’après le titre : ${WORKLOAD_LABELS[detectWorkload(title)]}. Les consignes spécialisées seront utilisées dans chaque volet ; le type reste à vérifier.`
      : 'Type technique non déterminé ou ambigu d’après le titre : les consignes générales seront utilisées.'),
    status, overview, ...views.map((view) => view.panel),
  ]);
  update();
  return panel;
}

function renderTaskReport(className, title, main, side) {
  return h('div', { class: className }, h('div', { class: 'copilot-task-report' }, [
    h('div', { class: 'inv-head' }, h('div', {}, [
      h('div', { class: 'inv-pretitle' }, title),
      h('h3', {}, ['Synthèse', h('span', { class: 'inv-pill inv-pill-green' }, 'Terminé')]),
    ])),
    h('div', { class: side.length ? 'inv-grid' : 'inv-grid inv-grid-single' }, [
      h('div', { class: 'inv-col' }, main), ...(side.length ? [h('aside', { class: 'inv-col' }, side)] : []),
    ]),
  ]));
}

function renderEstimateSummary(estimate) {
  const range = (minimum, maximum) => minimum.toLocaleString('fr-CA') + ' – ' + maximum.toLocaleString('fr-CA') + ' h';
  const table = estimate.canEstimate ? h('table', { class: 'copilot-summary-table copilot-estimate-table' }, [
    h('caption', {}, 'Estimation en heures de travail'),
    h('thead', {}, h('tr', {}, [h('th', { scope: 'col' }, 'Étape'), h('th', { scope: 'col' }, 'Fourchette')])),
    h('tbody', {}, estimate.steps.map((step) => h('tr', {}, [
      h('th', { scope: 'row' }, step.label), h('td', {}, range(step.minimumHours, step.maximumHours)),
    ]))),
    h('tfoot', {}, h('tr', {}, [
      h('th', { scope: 'row' }, 'Total'), h('td', {}, range(estimate.totalMinimumHours, estimate.totalMaximumHours)),
    ])),
  ]) : h('p', { class: 'muted' }, 'Contexte insuffisant pour proposer une fourchette fiable.');
  return renderTaskReport('copilot-estimate-summary', 'Estimation', [
    renderInvestigationCard('Estimation en heures de travail', table),
    renderInvestigationCard('Hypothèses et explications', h('details', { class: 'copilot-summary-details copilot-estimate-details' }, [
      h('summary', {}, [icon('info', { size: 16 }), 'Hypothèses et explications']),
      renderAnalysisHtml(estimate.detailsHtml, 'https://fstq.visualstudio.com', []),
    ])),
  ], estimate.canEstimate ? [renderInvestigationCard('Bilan', h('p', {}, ['Total : ', h('strong', {}, range(estimate.totalMinimumHours, estimate.totalMaximumHours))]))] : []);
}

function renderReviewSummary(review) {
  const table = h('table', { class: 'copilot-summary-table copilot-review-table' }, [
    h('caption', {}, 'Points à clarifier'),
    h('thead', {}, h('tr', {}, [h('th', { scope: 'col' }, 'Catégorie'), h('th', { scope: 'col' }, 'Nombre')])),
    h('tbody', {}, [
      ['Incohérences', review.inconsistencyCount.toLocaleString('fr-CA')],
      ['Trous et cas manquants', review.gapCount.toLocaleString('fr-CA')],
    ].map(([label, count]) => h('tr', {}, [h('th', { scope: 'row' }, label), h('td', {}, count)]))),
  ]);
  return renderTaskReport('copilot-review-summary', 'Relecture de la tâche', [
    renderInvestigationCard('Synthèse', h('p', {}, review.summary)),
    renderInvestigationCard('Points à clarifier', renderFindingDetails(review.detailsHtml)),
  ], [renderInvestigationCard('Bilan', [table,
    h('p', { class: 'muted' }, 'Les remarques restent à confirmer. Aucun point relevé ne garantit l’absence d’erreur.'),
  ])]);
}

function renderVerificationSummary(verification, title = 'Vérifications techniques réelles') {
  const table = h('table', { class: 'copilot-summary-table copilot-verification-table' }, [
    h('caption', {}, 'Résultats et limites des vérifications'),
    h('thead', {}, h('tr', {}, [h('th', { scope: 'col' }, 'Catégorie'), h('th', { scope: 'col' }, 'Nombre')])),
    h('tbody', {}, [
      ['Confirmés', verification.confirmedCount.toLocaleString('fr-CA')],
      ['Infirmés', verification.deniedCount.toLocaleString('fr-CA')],
      ['Non testables', verification.untestableCount.toLocaleString('fr-CA')],
    ].map(([label, count]) => h('tr', {}, [h('th', { scope: 'row' }, label), h('td', {}, count)]))),
  ]);
  return renderTaskReport('copilot-verification-summary', title, [
    renderInvestigationCard('Synthèse', h('p', {}, verification.summary)),
    renderInvestigationCard('Résultats et limites des vérifications', renderFindingDetails(verification.detailsHtml)),
  ], [renderInvestigationCard('Bilan', [table,
    h('p', { class: 'muted' }, 'Les éléments non testables n’ont été ni confirmés ni infirmés. Consulte les preuves et limites ci-dessous.'),
  ])]);
}

function renderFindingDetails(html, options) {
  return renderFindings(renderAnalysisHtml(html, 'https://fstq.visualstudio.com', []), options);
}

function renderFindings(source, { headingSummary = false } = {}) {
  const result = h('div', { class: 'verification-findings' });
  let point = null;
  let heading = null;
  let summaryElement = null;
  let hasSummary = false;
  function finishPoint() {
    if (!point) return;
    result.appendChild(point.children.length > 1
      ? point
      : h('div', { class: 'verification-point verification-point-static' }, summaryElement || heading));
    point = null;
    heading = null;
    summaryElement = null;
    hasSummary = false;
  }
  for (const element of Array.from(source.children)) {
    const tag = element.tagName?.toLowerCase();
    if (tag === 'h2') {
      finishPoint();
      result.appendChild(element);
    } else if (tag === 'h3') {
      finishPoint();
      heading = element;
      point = h('details', { class: 'verification-point' });
      point.appendChild(h('summary', {}, element.textContent));
    } else if (point && tag === 'p' && !hasSummary && !headingSummary) {
      const text = element.textContent.trim();
      if (!text) continue;
      const sentence = text.match(/^.*?[.!?](?=\s|$)/)?.[0] || text;
      point.children[0].textContent = sentence;
      summaryElement = element;
      hasSummary = true;
      if (text !== sentence) point.appendChild(element);
    } else if (point && tag === 'p' && !element.textContent.trim()) {
      continue;
    } else {
      (point || result).appendChild(element);
    }
  }
  finishPoint();
  return result;
}

function renderCopilotAction(id, kind, onChange, options = {}) {
  const config = COPILOT_KIND_CONFIG[kind];
  const endpoint = `/api/copilot/${options.subject ?? 'workitems'}/${id}${config.endpointSuffix}`;
  const connection = state.azureConnectionRevision;
  const account = state.azure?.accountKey;
  let disposed = false;
  let job = null;
  let busy = false;
  let loading = true;
  let polling = null;
  let pending = false;
  let revision = 0;
  let lastOutput = null;
  let term = null;
  let fit = null;
  let transcript = '';
  let trackingError = '';
  let permissionVersion = '';
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, `Vérification des résultats · ${config.heading}…`);
  const output = h('div', { class: 'copilot-result' });
  const permission = h('div', { class: 'implementation-question', 'aria-live': 'polite' });
  permission.hidden = true;
  const start = h('button', { type: 'button', class: 'icon-button refresh-button' }, [icon('refresh', { size: 15 }), config.actionLabel]);
  const cancel = h('button', { type: 'button' }, `Annuler ${config.cancelNoun}`);
  cancel.hidden = true;
  start.disabled = true;
  const retry = h('button', { type: 'button', onclick: () => refresh() }, 'Réessayer le suivi');
  retry.hidden = true;
  const panel = h('details', { class: 'preparation-detail' }, [
    h('summary', {}, kind === 'validation' ? 'Points à clarifier' : config.heading),
    status, ...(options.separatePermissions ? [] : [permission]), output, retry,
  ]);
  if (showCopilotTerminal()) {
    const terminalEl = h('div', { class: 'copilot-terminal', 'aria-label': `Terminal de ${config.heading}, lecture seule` });
    const consoleDetails = h('details', { class: 'copilot-console', open: '' }, [
      h('summary', {}, 'Terminal d’exécution · lecture seule'),
      h('p', { class: 'muted' }, 'Suit le même traitement en arrière-plan, sans lancer une deuxième session.'),
      terminalEl,
    ]);
    consoleDetails.addEventListener('toggle', fitTerminal);
    panel.appendChild(consoleDetails);
    term = new Terminal({ convertEol: true, disableStdin: true, cursorBlink: false, scrollback: 3000 });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(terminalEl);
    window.requestAnimationFrame(() => { if (!disposed) fit.fit(); });
    window.addEventListener('resize', fitTerminal);
  }
  function fitTerminal() { if (!disposed) fit?.fit(); }
  function stopPolling() {
    if (polling !== null) window.clearInterval(polling);
    polling = null;
  }
  function current() {
    if (disposed) return false;
    if (connection === state.azureConnectionRevision && account === state.azure?.accountKey) return true;
    stopPolling();
    start.disabled = true;
    cancel.disabled = true;
    permission.hidden = true;
    permission.innerHTML = '';
    output.innerHTML = '';
    status.className = 'error';
    status.setAttribute('role', 'alert');
    status.textContent = 'La connexion Azure DevOps a changé. Rouvre cette page pour reprendre le suivi.';
    retry.hidden = true;
    options.onStale?.();
    return false;
  }
  function update() {
    if (!current()) return;
    status.className = 'muted';
    status.setAttribute('role', 'status');
    const running = job?.status === 'running';
    start.disabled = loading || busy || running || (options.canStart ? !options.canStart() : false);
    start.setAttribute('aria-busy', String(busy || running));
    start.innerHTML = '';
    start.appendChild(icon('refresh', { size: 15 }));
    start.appendChild(document.createTextNode(running ? config.runningLabel
      : busy ? 'Lancement…' : job?.status === 'completed' ? config.relaunchLabel : config.actionLabel));
    cancel.hidden = !running;
    cancel.disabled = busy;
    cancel.setAttribute('aria-busy', String(busy));
    cancel.textContent = busy ? 'Annulation…' : `Annuler ${config.cancelNoun}`;
    if (job) {
      permission.hidden = !job.permission;
      const nextPermission = JSON.stringify([job.permission ?? null, busy]);
      if (nextPermission !== permissionVersion) permission.innerHTML = '';
      if (job.permission && nextPermission !== permissionVersion) {
        panel.open = true;
        const permissionId = job.permission.id;
        if (!options.separatePermissions) permission.appendChild(h('h3', {}, 'Autorisation demandée'));
        permission.appendChild(h('p', { class: 'muted' }, 'Cette action peut modifier des fichiers, agir hors du dépôt ou contacter le réseau. Vérifie tous les détails avant de décider.'));
        permission.appendChild(h('pre', {}, job.permission.details));
        const scope = job.permission.sessionScope;
        if (scope === 'read' || scope === 'command') {
          permission.appendChild(h('p', { class: 'muted' }, scope === 'read'
            ? 'Tu peux réutiliser cette autorisation pour la lecture du même chemin, uniquement pendant ce traitement.'
            : 'Tu peux réutiliser cette autorisation pour cette commande exacte dans le même dossier, uniquement pendant ce traitement.'));
        }
        const choices = [
          { label: 'Autoriser une fois', allowed: true },
          ...(scope === 'read' || scope === 'command' ? [{
            label: scope === 'read' ? 'Autoriser cette lecture pour ce traitement' : 'Autoriser cette commande pour ce traitement',
            allowed: true, remember: true,
          }] : []),
          { label: 'Refuser', allowed: false },
        ];
        for (const { label, allowed, remember } of choices) {
          permission.appendChild(h('button', { type: 'button', ...(busy ? { disabled: 'true' } : {}),
            onclick: async () => {
              if (busy || !current()) return;
              busy = true;
              update();
              try {
                const data = await api(`${endpoint}/permission`, { method: 'POST', body: { id: permissionId, allowed, ...(remember ? { remember } : {}) } });
                if (current()) { job = data.job; trackingError = ''; }
              } catch (problem) { if (current()) showError(problem); }
              finally { busy = false; if (current()) update(); }
            },
          }, label));
        }
      }
      permissionVersion = nextPermission;
      status.className = job.status === 'failed' ? 'error' : 'muted';
      status.setAttribute('role', job.status === 'failed' ? 'alert' : 'status');
      status.textContent = (running ? config.runningStatus
        : job.status === 'completed' ? config.completedStatus
          : job.error) + (kind === 'deploiement' && job.environment ? ` Environnement : ${job.environment}.` : '');
      const currentOutput = `${job.status}:${job.output}`;
      if (currentOutput !== lastOutput) {
        output.innerHTML = '';
        if (kind === 'estimation' && job.status === 'completed' && job.estimate) {
          estimateTracking = null;
          output.appendChild(renderEstimateSummary(job.estimate));
        }
        else if (kind === 'validation' && job.status === 'completed' && job.review) output.appendChild(renderReviewSummary(job.review));
        else if ((kind === 'verification' || kind === 'deploiement') && job.status === 'completed' && job.verification) output.appendChild(renderVerificationSummary(job.verification, config.heading));
        else if (kind === 'investigation' && job.status === 'completed' && job.investigation) output.appendChild(renderInvestigationSummary(job.investigation, id, options.onFix));
        else if (job.status === 'completed' && job.html) output.appendChild(renderTaskReport('copilot-generic-summary', config.heading, [renderInvestigationCard(config.heading, renderAnalysisHtml(job.html, 'https://fstq.visualstudio.com', []))], []));
        lastOutput = currentOutput;
      }
      if (term) {
        const next = [...[...job.log, '', job.output].join('\n')].filter((character) =>
          character === '\n' || character === '\t' || (character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)).join('');
        if (!next.startsWith(transcript)) { term.reset(); transcript = ''; }
        term.write(next.slice(transcript.length));
        transcript = next;
      }
    } else if (!loading) {
      status.textContent = config.idleStatus;
    }
    if (running && polling === null) polling = window.setInterval(() => { if (!pending) return refresh(); }, 1000);
    if (!running) stopPolling();
    onChange();
  }
  function showError(error) {
    if (!current()) return;
    status.className = 'error';
    status.setAttribute('role', 'alert');
    status.textContent = error.message;
    trackingError = error.message;
    retry.hidden = false;
    stopPolling();
    onChange();
  }
  async function refresh() {
    if (!current() || pending) return;
    const request = revision;
    pending = true;
    try {
      const data = await api(endpoint);
      if (!current() || request !== revision) return;
      job = data.job;
      loading = false;
      trackingError = '';
      retry.hidden = true;
      update();
    } catch (error) {
      if (current() && request === revision) { loading = false; showError(error); }
    } finally {
      pending = false;
    }
  }
  async function change(action) {
    if (busy || !current()) return;
    if (action === 'start' && options.startBody && !options.startBody()) {
      showError(new Error(options.startError ?? 'Choisis TI ou TI MIG avant de lancer la vérification.'));
      return;
    }
    busy = true;
    revision++;
    stopPolling();
    update();
    status.textContent = action === 'cancel' ? `Annulation de ${config.cancelNoun}…` : 'Lancement de Copilot…';
    if (action === 'start') { trackingError = ''; onChange(); }
    try {
      const data = await api(`${endpoint}${action === 'cancel' ? '/cancel' : ''}`, {
        method: 'POST', body: action === 'start' && options.startBody ? options.startBody() : {},
      });
      if (!current()) return;
      job = data.job;
      loading = false;
      trackingError = '';
      retry.hidden = true;
      busy = false;
      update();
    } catch (error) {
      if (!current()) return;
      busy = false;
      update();
      showError(error);
      options.onError?.(error);
    }
  }
  start.addEventListener('click', () => change('start'));
  cancel.addEventListener('click', () => change('cancel'));
  const dispose = () => {
    disposed = true;
    stopPolling();
    if (term) {
      window.removeEventListener('resize', fitTerminal);
      term.dispose();
    }
  };
  void refresh();
  return { panel, permission, start, cancel, dispose, change, refresh, refreshControls: update, snapshot: () => ({ kind, job, loading, busy, error: trackingError }) };
}

function renderDeploymentAction(id, subject) {
  const environment = h('select', { 'aria-label': 'Environnement de déploiement' }, [
    h('option', { value: '' }, 'Choisir un environnement'),
    h('option', { value: 'TI' }, 'TI'),
    h('option', { value: 'TI MIG' }, 'TI MIG'),
  ]);
  let environmentInitialized = false;
  const action = renderCopilotAction(id, 'deploiement', () => {
    const snapshot = action.snapshot();
    if (!environmentInitialized && !snapshot.loading) {
      environmentInitialized = true;
      if (!environment.value && ['TI', 'TI MIG'].includes(snapshot.job?.environment)) {
        environment.value = snapshot.job.environment;
      }
    }
  }, {
    subject,
    startBody: () => ['TI', 'TI MIG'].includes(environment.value)
      ? { environment: environment.value, azureConnectionRevision: state.azureConnectionRevision } : null,
  });
  action.panel.open = true;
  return {
    panel: h('section', { class: 'copilot-panel', 'aria-label': 'Vérification du déploiement' }, [
      h('h2', {}, 'Vérifier le déploiement'),
      h('p', { class: 'muted' }, COPILOT_KIND_CONFIG.deploiement.description + ' Les demandes d’autorisation doivent être vérifiées avant approbation.'),
      h('div', { class: 'row' }, [environment, action.start, action.cancel]),
      action.panel,
    ]),
    dispose: action.dispose,
  };
}

function openDeployment(subject, item) {
  if (subject === 'pullrequests') {
    trackInlineDeployment(subject, item).open();
    return;
  }
  const isPr = subject === 'pullrequests';
  const content = h('div', { class: 'analysis-page' }, [
    h('div', { class: 'page-header' }, [
      h('div', {}, [h('h1', {}, `Déploiement · ${isPr ? `PR !${item.id}` : `#${item.id}`} — ${item.title}`),
        h('div', { class: 'sub' }, isPr ? item.repository : item.project)]),
      h('button', { type: 'button', onclick: () => navigate(isPr ? 'pullrequests' : 'workitems') }, isPr ? 'Retour aux PR' : 'Retour aux tâches'),
    ]),
  ]);
  renderShell(`deployment:${subject}:${item.id}`, content);
  const deployment = renderDeploymentAction(item.id, subject);
  content.appendChild(deployment.panel);
  disposeCopilotView = deployment.dispose;
}

function trackInlineDeployment(subject, item) {
  const connection = state.azureConnectionRevision;
  const account = state.azure?.accountKey;
  for (const tracker of inlineDeployments.values()) {
    if (!tracker.current()) tracker.dispose();
  }
  const key = JSON.stringify([connection, account, subject, item.id]);
  if (inlineDeployments.has(key)) return inlineDeployments.get(key);
  let action;
  let selectedEnvironment = '';
  let notification = null;
  let notificationVersion = '';
  let dialog = null;
  let dialogMode = null;
  let controls = null;
  let lastPrompted = null;
  let disposed = false;
  const current = () => !disposed && connection === state.azureConnectionRevision && account === state.azure?.accountKey;
  const dispose = () => {
    disposed = true;
    action?.dispose();
    dialog?.close();
    notification?.remove();
    inlineDeployments.delete(key);
  };
  function show(mode) {
    if (!current()) { dispose(); return; }
    if (mode === 'permission') lastPrompted = action.snapshot().job?.permission?.id;
    const opener = document.activeElement?.actionTrigger ?? document.activeElement;
    inlineDeploymentDialog?.close();
    closeOpenActions?.();
    const modal = h('dialog', { class: 'implementation-dialog copilot-panel deployment-dialog', 'aria-labelledby': 'deployment-dialog-heading' });
    dialog = inlineDeploymentDialog = modal;
    dialogMode = mode;
    modal.appendChild(h('h2', { id: 'deployment-dialog-heading' }, `${mode === 'permission' ? 'Autorisation requise' : 'Déploiement'} · PR !${item.id}`));
    const itemTitle = h('p', { class: 'muted deployment-item-title' }, item.title);
    modal.appendChild(mode === 'permission'
      ? h('details', { class: 'deployment-item-context' }, [h('summary', {}, 'Contexte de la PR'), itemTitle])
      : itemTitle);
    const close = h('button', { type: 'button', onclick: () => modal.close() }, mode === 'permission' ? 'Décider plus tard' : 'Fermer');
    if (mode === 'permission') {
      modal.appendChild(action.permission);
      const error = h('p', { class: 'error', role: 'alert' });
      modal.appendChild(error);
      controls = { permissionError: error };
      modal.appendChild(h('p', { class: 'muted' }, 'Fermer laisse la demande en attente. Retrouve-la dans la notification de déploiement.'));
    } else {
      const environment = h('select', { id: 'deployment-environment', 'aria-label': 'Environnement de déploiement' }, [
        h('option', { value: '' }, 'Choisir un environnement'),
        h('option', { value: 'TI' }, 'TI'),
        h('option', { value: 'TI MIG' }, 'TI MIG'),
      ]);
      environment.value = selectedEnvironment;
      environment.addEventListener('change', () => { selectedEnvironment = environment.value; });
      const error = h('p', { class: 'error', role: 'alert' });
      const confirm = h('button', { type: 'submit', class: 'primary' }, 'Vérifier le déploiement');
      const form = h('form', { class: 'deployment-environment-form' }, [
        h('label', { for: 'deployment-environment' }, 'Environnement'),
        h('div', { class: 'deployment-environment-controls' }, [environment, confirm]),
        error,
      ]);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!current() || action.snapshot().busy || action.snapshot().loading || action.snapshot().job?.status === 'running') return;
        selectedEnvironment = environment.value;
        if (!['TI', 'TI MIG'].includes(selectedEnvironment)) {
          error.textContent = 'Choisis TI ou TI MIG avant de lancer la vérification.';
          environment.focus();
          return;
        }
        modal.close();
        void action.change('start');
      });
      modal.appendChild(h('p', { class: 'muted' }, 'Choisis la cible. La vérification continue en arrière-plan, sans quitter cette page.'));
      modal.appendChild(form);
      modal.appendChild(action.panel);
      modal.appendChild(action.cancel);
      controls = { environment, confirm };
    }
    modal.appendChild(close);
    modal.addEventListener('close', () => {
      if (inlineDeploymentDialog === modal) inlineDeploymentDialog = null;
      if (dialog === modal) { dialog = null; dialogMode = null; controls = null; }
      modal.remove();
      if (opener?.isConnected) opener.focus();
    });
    appEl.appendChild(modal);
    modal.showModal();
    update();
    if (modal.open) (mode === 'permission' ? action.permission.querySelector('button') : controls?.environment)?.focus();
  }
  function update() {
    if (!action) return;
    if (!current()) { dispose(); return; }
    const snapshot = action.snapshot();
    const job = snapshot.job;
    if (!selectedEnvironment && ['TI', 'TI MIG'].includes(job?.environment)) {
      selectedEnvironment = job.environment;
      if (controls?.environment) controls.environment.value = selectedEnvironment;
    }
    if (controls?.permissionError) controls.permissionError.textContent = snapshot.error;
    if (controls?.confirm) {
      controls.confirm.disabled = snapshot.loading || snapshot.busy || job?.status === 'running';
      controls.environment.disabled = snapshot.busy || job?.status === 'running';
      controls.confirm.textContent = job?.status === 'completed' ? 'Relancer la vérification' : 'Vérifier le déploiement';
    }
    for (const entry of deploymentIndicators) {
      if (entry.subject === subject && entry.id === item.id && !snapshot.loading) {
        updateDeploymentIndicator(entry, job ? { ...job, verdict: job.deploymentVerdict } : null, snapshot.error);
      }
    }
    const version = JSON.stringify([job?.id, job?.status, job?.permission?.id, snapshot.error, snapshot.busy]);
    if ((job || snapshot.error || snapshot.busy) && notificationVersion !== version) {
      notificationVersion = version;
      notification?.remove();
      const message = snapshot.error ? `Suivi interrompu : ${snapshot.error}`
        : job?.permission ? 'Copilot attend ton autorisation.'
          : snapshot.busy ? 'Lancement de la vérification…'
            : job?.status === 'running' ? 'Vérification en cours.'
              : job?.status === 'completed' ? 'Vérification terminée.'
                : job?.status === 'cancelled' ? 'Vérification annulée.' : 'La vérification a échoué.';
      notification = h('div', { class: 'deployment-notification toast', role: snapshot.error || job?.status === 'failed' ? 'alert' : 'status' }, [
        h('div', { class: 'toast-body' }, [
          h('strong', {}, `Déploiement · PR !${item.id}${job?.environment ? ` · ${job.environment}` : ''}`),
          h('span', {}, message),
          h('button', { type: 'button', onclick: () => show(action.snapshot().job?.permission ? 'permission' : 'result') },
            job?.permission ? 'Répondre à la demande' : 'Voir le suivi'),
        ]),
        ...(!snapshot.busy && job?.status !== 'running' ? [
          h('button', { type: 'button', class: 'toast-close', 'aria-label': 'Fermer la notification de déploiement', onclick: dispose }, '×'),
        ] : []),
      ]);
      if (!deploymentNotificationRegion) {
        deploymentNotificationRegion = h('div', { class: 'toast-region deployment-notifications', 'aria-label': 'Suivi des déploiements' });
        appEl.appendChild(deploymentNotificationRegion);
      }
      deploymentNotificationRegion.appendChild(notification);
    }
    if (dialogMode === 'permission' && !job?.permission) dialog?.close();
    if (job?.permission && job.permission.id !== lastPrompted
      && (!document.body.querySelector('dialog[open]') || (dialog?.open && dialogMode === 'result'))) {
      lastPrompted = job.permission.id;
      show('permission');
    }
  }
  const tracker = { current, dispose, open: () => show(action.snapshot().job?.permission ? 'permission' : 'result') };
  inlineDeployments.set(key, tracker);
  action = renderCopilotAction(item.id, 'deploiement', update, {
    subject, separatePermissions: true, onStale: dispose,
    startBody: () => ['TI', 'TI MIG'].includes(selectedEnvironment)
      ? { environment: selectedEnvironment, azureConnectionRevision: connection } : null,
  });
  action.panel.open = true;
  return tracker;
}

// ---------- investigation des bugs ----------

function renderInvestigateButton(item) {
  return h('button', {
    type: 'button', class: 'work-item-toggle investigate-button',
    title: 'Investiguer ce bug en lecture seule (ticket, code, exécutions Azure)',
    'aria-label': `Investiguer #${item.id}`,
    onclick: () => openInvestigation(item),
  }, [icon('search', { size: 14 }), 'Investiguer']);
}

const INVESTIGATION_QUEST_KEY = 'dragon-board:investigation-quests';

function readInvestigationQuests(workItemId) {
  try { return new Set(JSON.parse(localStorage.getItem(`${INVESTIGATION_QUEST_KEY}:${workItemId}`) || '[]')); }
  catch { return new Set(); }
}

function saveInvestigationQuests(workItemId, done) {
  try { localStorage.setItem(`${INVESTIGATION_QUEST_KEY}:${workItemId}`, JSON.stringify([...done])); }
  catch { /* stockage local indisponible : la progression reste en mémoire */ }
}

function renderInvestigationCard(title, children, className = '') {
  return h('section', { class: `inv-card ${className}`.trim() }, [
    h('header', { class: 'inv-card-header' }, title),
    h('div', { class: 'inv-card-body' }, children),
  ]);
}

function renderInvestigationCause(cause, index) {
  const confirmed = cause.status === 'confirmed';
  const evidence = [
    ['bug', 'Ticket', cause.bugEvidence],
    ['wrench', 'Code', cause.codeEvidence],
    ['search', 'Azure', cause.azureEvidence],
  ];
  return h('li', { class: `inv-cause ${confirmed ? 'is-confirmed' : 'is-hypothesis'}` }, h('details', {}, [
    h('summary', {}, [
      h('span', { class: 'inv-cause-avatar', 'aria-hidden': 'true' }, String(index + 1)),
      h('span', { class: 'inv-cause-main' }, [
        h('strong', {}, cause.title),
        h('span', { class: 'inv-cause-sources' }, evidence.map(([glyph, label]) => h('span', {}, [icon(glyph, { size: 11 }), label]))),
      ]),
      h('span', { class: `inv-pill ${confirmed ? 'inv-pill-green' : 'inv-pill-yellow'}` }, confirmed ? 'Confirmée' : 'Hypothèse'),
    ]),
    h('dl', { class: 'inv-cause-proofs' }, evidence.map(([glyph, label, text]) => h('div', {}, [
      h('dt', {}, [icon(glyph, { size: 12 }), label]), h('dd', {}, text),
    ]))),
    h('div', { class: 'inv-fix' }, [h('strong', {}, 'Correctif proposé · non appliqué'), h('p', {}, cause.fix)]),
  ]));
}

function renderInvestigationQuests(steps, workItemId, onProgress) {
  const done = readInvestigationQuests(workItemId);
  for (const step of [...done]) if (!steps.includes(step)) done.delete(step);
  const fill = h('span', {});
  const meter = h('div', { class: 'inv-meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(steps.length) }, fill);
  const counter = h('span', { class: 'inv-card-count' });
  const list = h('ol', { class: 'inv-quests' });
  function refresh() {
    const count = steps.filter((step) => done.has(step)).length;
    meter.setAttribute('aria-valuenow', String(count));
    meter.setAttribute('aria-label', `${count} étape${count > 1 ? 's' : ''} faite${count > 1 ? 's' : ''} sur ${steps.length}`);
    fill.style.width = `${Math.round((count / steps.length) * 100)}%`;
    counter.textContent = `${count}/${steps.length}`;
    onProgress(count);
  }
  for (const step of steps) {
    const box = h('input', { type: 'checkbox' });
    box.checked = done.has(step);
    box.addEventListener('change', () => {
      if (box.checked) done.add(step); else done.delete(step);
      saveInvestigationQuests(workItemId, done);
      refresh();
    });
    list.appendChild(h('li', {}, h('label', {}, [box, h('span', {}, step)])));
  }
  const card = renderInvestigationCard([h('span', {}, 'Prochaines étapes'), counter], [meter, list], 'inv-quests-card');
  return { card, refresh };
}

function renderInvestigationCode(investigation) {
  const files = investigation.filesRead;
  const review = Array.isArray(investigation.report.codeReview) ? investigation.report.codeReview : [];
  const entries = new Map();
  if (Array.isArray(files)) for (const path of files) {
    if (!entries.has(path)) entries.set(path, []);
  }
  for (const finding of review) {
    if (!entries.has(finding.path)) entries.set(finding.path, []);
    if (finding.finding) entries.get(finding.path).push(finding.finding);
  }
  const rows = [...entries].map(([path, findings]) => h('div', {}, [
    h('dt', {}, h('code', {}, path)),
    ...(findings.length ? [h('dd', {}, [...new Set(findings)].join(' · '))] : []),
  ]));
  return renderInvestigationCard('Code lu', [
    h('p', { class: 'muted' }, !Array.isArray(files) ? 'Fichiers lus non disponibles pour ce rapport.' : files.length ? files.length + ' fichier(s) du clone réellement lu(s).' : 'Aucun fichier du clone n’a été lu.'),
    ...(rows.length ? [h('dl', { class: 'inv-file-review' }, rows)] : []),
    ...(!review.length ? [h('p', { class: 'muted' }, 'Aucun constat de code disponible.')] : []),
  ]);
}
function renderInvestigationFix(fix, onFix) {
  if (!fix) return renderInvestigationCard('Correctif proposé', h('p', { class: 'muted' }, 'Aucun correctif proposé dans ce rapport. Relance l’investigation pour en obtenir un.'));
  const confidence = { high: 'Élevée', medium: 'Moyenne', low: 'Faible' }[fix.confidence] || 'Inconnue';
  return renderInvestigationCard([h('span', {}, 'Correctif proposé'), h('span', { class: 'inv-pill inv-pill-muted' }, 'Non appliqué')], [
    h('p', {}, fix.summary), h('p', {}, ['Confiance : ', h('span', { class: 'inv-pill inv-pill-blue' }, confidence), ' · Branche cible : ', h('code', {}, fix.baseBranch || 'Non précisée')]),
    h('h4', {}, 'Changements proposés'), fix.changes?.length ? h('dl', { class: 'inv-file-review' }, fix.changes.map((entry) => h('div', {}, [h('dt', {}, h('code', {}, entry.path)), h('dd', {}, entry.change)]))) : h('p', { class: 'muted' }, 'Aucun changement précisé.'),
    h('h4', {}, 'Tests proposés'), fix.tests?.length ? h('ul', { class: 'inv-file-list' }, fix.tests.map((test) => h('li', {}, test))) : h('p', { class: 'muted' }, 'Aucun test précisé.'),
    h('h4', {}, 'Risques'), h('p', {}, fix.risks || 'Non précisés.'), onFix ? h('button', { type: 'button', class: 'primary', onclick: onFix }, 'Valider et implémenter le correctif') : null,
  ], 'inv-proposed-fix');
}

function renderInvestigationReport(investigation, workItemId, onFix) {
  const report = investigation.report;
  const confirmed = investigation.confirmedCount;
  const hypotheses = investigation.causeCount - confirmed;
  const gaps = report.unverified.length;
  const maxFailures = Math.max(1, ...report.failures.map((failure) => failure.count));
  const level = confirmed ? 'confirmed' : investigation.causeCount ? 'hypothesis' : 'unknown';
  const verdict = { confirmed: 'Cause confirmée', hypothesis: 'Pistes à confirmer', unknown: 'Aucune piste solide' }[level];
  const pill = { confirmed: 'inv-pill-green', hypothesis: 'inv-pill-yellow', unknown: 'inv-pill-red' }[level];

  const timelineSteps = [
    { label: 'Ticket lu', meta: 'Ticket et captures', state: 'done' },
    { label: 'Code analysé', meta: `${investigation.causeCount} piste${investigation.causeCount > 1 ? 's' : ''}`, state: (Array.isArray(investigation.filesRead) ? investigation.filesRead.length > 0 : report.causes.some((cause) => cause.codeEvidence)) ? 'done' : 'todo' },
    { label: 'Azure interrogé', meta: report.failures.length ? `${investigation.failureCount} échec${investigation.failureCount > 1 ? 's' : ''} observé${investigation.failureCount > 1 ? 's' : ''}` : 'Rien d’observé', state: report.failures.length ? 'done' : 'todo' },
    { label: 'Cause confirmée', meta: `${confirmed}/${investigation.causeCount}`, state: confirmed ? 'done' : 'active' },
    { label: 'Étapes suivies', meta: '', state: 'todo' },
  ];
  const timelineItems = timelineSteps.map((step) => {
    const meta = h('span', { class: 'inv-step-meta' }, step.meta);
    const item = h('li', { class: `inv-step is-${step.state}` }, [
      h('span', { class: 'inv-step-dot', 'aria-hidden': 'true' }),
      h('span', {}, [h('span', { class: 'inv-step-label' }, step.label), meta]),
    ]);
    return { item, meta };
  });
  const lastStep = timelineItems[timelineItems.length - 1];
  const quests = report.nextSteps.length ? renderInvestigationQuests(report.nextSteps, workItemId, (count) => {
    lastStep.meta.textContent = `${count}/${report.nextSteps.length}`;
    lastStep.item.className = `inv-step is-${count === report.nextSteps.length ? 'done' : count ? 'active' : 'todo'}`;
  }) : null;
  if (quests) quests.refresh();
  else lastStep.meta.textContent = 'Aucune proposée';

  const totals = [
    ['Causes confirmées', confirmed, 'green'],
    ['Hypothèses', hypotheses, 'yellow'],
    ['Échecs distincts', investigation.failureCount, 'red'],
    ['Zones d’ombre', gaps, 'muted'],
  ];
  const more = (title, count, children) => h('details', { class: 'inv-more' }, [
    h('summary', {}, [title, count === null ? null : h('span', { class: 'inv-card-count' }, String(count))]), ...children,
  ]);

  return h('div', { class: 'investigation-summary investigation-dossier' }, [
    h('div', { class: 'inv-head' }, [
      h('div', {}, [
        h('div', { class: 'inv-pretitle' }, 'Rapport d’enquête'),
        h('h3', {}, ['Synthèse', h('span', { class: `inv-pill ${pill}` }, verdict)]),
        h('p', { class: 'inv-summary' }, investigation.summary),
      ]),
      h('span', { class: 'inv-pill inv-pill-blue', title: 'Rien n’a été modifié ni envoyé' }, [icon('check', { size: 12 }), 'Lecture seule']),
    ]),
    h('ol', { class: 'inv-timeline', 'aria-label': 'Avancement de l’enquête' }, timelineItems.map(({ item }) => item)),
    h('div', { class: 'inv-grid' }, [
      h('div', { class: 'inv-col' }, [
        report.causes.length ? renderInvestigationCard([h('span', {}, 'Pistes'), h('span', { class: 'inv-card-count' }, String(report.causes.length))],
          h('ol', { class: 'inv-causes' }, report.causes.map(renderInvestigationCause))) : null,
        renderInvestigationCode(investigation),
        renderInvestigationFix(report.proposedFix, onFix),
        quests?.card ?? null,
        h('div', { class: 'inv-mores' }, [
          report.context ? more('Contexte', null, [h('p', {}, report.context)]) : null,
          more('Non vérifié et limites', gaps, [
            gaps ? h('ul', {}, report.unverified.map((entry) => h('li', {}, entry))) : null,
            report.limitations ? h('p', { class: 'muted' }, report.limitations) : null,
          ]),
        ]),
      ]),
      h('aside', { class: 'inv-col' }, [
        renderInvestigationCard('Bilan', h('table', { class: 'inv-totals' }, [
          h('tbody', {}, [
            ...totals.map(([label, value, tone]) => h('tr', {}, [
              h('th', { scope: 'row' }, [h('span', { class: `inv-dot inv-dot-${tone}`, 'aria-hidden': 'true' }), label]),
              h('td', {}, value.toLocaleString('fr-CA')),
            ])),
            h('tr', { class: 'inv-totals-grand' }, [
              h('th', { scope: 'row' }, 'Certitude'),
              h('td', {}, `${confirmed}/${investigation.causeCount}`),
            ]),
          ]),
        ])),
        report.failures.length ? renderInvestigationCard('Échecs observés', h('ul', { class: 'inv-failures' }, report.failures.map((failure) => h('li', {}, [
          h('div', { class: 'inv-failure-head' }, [h('code', {}, failure.action), h('strong', {}, `×${failure.count}`)]),
          h('span', { class: 'inv-failure-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.round((failure.count / maxFailures) * 100)}%` })),
          h('p', {}, failure.error),
        ])))) : null,
        report.decisions.length ? renderInvestigationCard('À trancher', h('ul', { class: 'inv-decisions' }, report.decisions.map((decision) => h('li', {}, decision))), 'inv-decisions-card') : null,
        renderInvestigationCard('Dossier', [
          h('div', { class: 'inv-info-row' }, [h('span', {}, 'Dépôt'), h('strong', {}, investigation.repository.name)]),
          h('div', { class: 'inv-info-row' }, [h('span', {}, 'HEAD'), h('code', {}, investigation.head.slice(0, 10))]),
          h('div', { class: 'inv-info-row', title: investigation.clonePath }, [h('span', {}, 'Clone'), h('strong', { class: 'inv-ellipsis' }, investigation.clonePath)]),
          h('div', { class: 'inv-info-row' }, [h('span', {}, 'Correctif'), h('span', { class: 'inv-pill inv-pill-muted' }, 'Non appliqué')]),
        ]),
      ]),
    ]),
  ]);
}

function renderInvestigationSummary(investigation, workItemId, onFix) {
  if (investigation.report) return renderInvestigationReport(investigation, workItemId, onFix);
  return h('div', { class: 'copilot-verification-summary investigation-summary' }, [
    h('h3', {}, 'Synthèse'),
    h('p', {}, investigation.summary),
    h('table', { class: 'copilot-summary-table copilot-verification-table' }, [
      h('caption', {}, 'Résultat de l’investigation'),
      h('thead', {}, h('tr', {}, [h('th', { scope: 'col' }, 'Catégorie'), h('th', { scope: 'col' }, 'Nombre')])),
      h('tbody', {}, [
        ['Causes confirmées', investigation.confirmedCount],
        ['Hypothèses', investigation.causeCount - investigation.confirmedCount],
        ['Échecs distincts observés', investigation.failureCount],
      ].map(([label, count]) => h('tr', {}, [h('th', { scope: 'row' }, label), h('td', {}, count.toLocaleString('fr-CA'))]))),
    ]),
    h('p', { class: 'muted' }, `Clone : ${investigation.clonePath} · ${investigation.head.slice(0, 10)} · ${investigation.repository.name}`),
    h('p', { class: 'muted' }, 'Aucun correctif n’a été appliqué. Les hypothèses restent à confirmer. Relance l’investigation pour obtenir un correctif proposé.'),
    renderFindingDetails(investigation.detailsHtml, { headingSummary: true }),
  ]);
}

function openInvestigation(item) {
  const id = item.id;
  let disposed = false;
  let repositoryId = '';
  let clone = { loading: false, data: null, error: '' };
  let cloneRequest = 0;
  let editingPath = false;
  let pathDraft = '';
  let savingPath = false;
  let lastRepositories = '';
  const includeImages = h('input', { type: 'checkbox' });
  includeImages.checked = true;
  const repositoryContent = h('div', { class: 'investigation-step-content' });
  const cloneContent = h('div', { class: 'investigation-step-content', 'aria-live': 'polite' });
  const content = h('div', { class: 'analysis-page investigation-page' }, [
    h('div', { class: 'page-header' }, [
      h('div', {}, [h('h1', {}, `Investigation · #${id} — ${item.title}`),
        h('div', { class: 'sub' }, [item.type, item.project].filter(Boolean).join(' · '))]),
      h('button', { type: 'button', onclick: () => navigate('workitems') }, 'Retour aux tâches'),
    ]),
  ]);
  renderShell(`investigation:${id}`, content);
  const ready = () => !!repositoryId && clone.data?.status === 'found' && clone.data.repository.id === repositoryId;
  let retryFixBranches = false;
  let fixCloneError = '';
  const implementation = renderImplementation(id, { investigation: true });
  const fixDialog = h('dialog', { class: 'implementation-dialog', 'aria-labelledby': 'fix-dialog-heading' });
  const action = renderCopilotAction(id, 'investigation', () => {}, {
    onFix: openFixDialog,
    canStart: ready,
    startBody: () => ready()
      ? { azureConnectionRevision: state.azureConnectionRevision, repositoryId, includeImages: includeImages.checked } : null,
    startError: 'Confirme le dépôt et un clone local vérifié avant de lancer l’investigation.',
    onError: (error) => { if (error.code === 'clone-required') loadClone(); },
  });
  action.panel.open = true;

  async function loadClone() {
    if (!repositoryId) return;
    const request = ++cloneRequest;
    clone = { loading: true, data: null, error: '' };
    renderClone();
    try {
      const data = await api(`/api/azure-devops/repositories/${encodeURIComponent(repositoryId)}/clone`);
      if (disposed || request !== cloneRequest) return;
      clone = { loading: false, data, error: fixCloneError };
      fixCloneError = '';
      editingPath = data.status !== 'found';
      if (data.previousPath && !pathDraft) pathDraft = data.previousPath;
    } catch (error) {
      if (disposed || request !== cloneRequest) return;
      clone = { loading: false, data: null, error: error.message };
    }
    renderClone();
    if (retryFixBranches) cloneContent.querySelector?.('input, button')?.focus();
  }

  async function savePath(notice) {
    if (savingPath || !repositoryId) return;
    if (!pathDraft.trim()) { notice.textContent = 'Indique le chemin du clone.'; notice.hidden = false; return; }
    savingPath = true;
    renderClone();
    const request = ++cloneRequest;
    try {
      const data = await api(`/api/azure-devops/repositories/${encodeURIComponent(repositoryId)}/clone`, { method: 'POST', body: { path: pathDraft.trim() } });
      if (disposed || request !== cloneRequest) return;
      clone = { loading: false, data, error: '' };
      editingPath = false;
    } catch (error) {
      if (disposed || request !== cloneRequest) return;
      clone = { ...clone, error: error.message };
    } finally { savingPath = false; }
    renderClone();
    if (retryFixBranches && clone.data?.status === 'found') { retryFixBranches = false; void openFixDialog(); }
  }

  function renderClone() {
    if (disposed) return;
    action.refreshControls();
    cloneContent.innerHTML = '';
    if (!repositoryId) { cloneContent.appendChild(h('p', { class: 'muted' }, 'Choisis d’abord le dépôt.')); return; }
    if (clone.loading) { cloneContent.appendChild(h('p', { class: 'muted', role: 'status' }, 'Recherche et vérification du clone local…')); return; }
    const data = clone.data;
    if (data?.status === 'found') {
      cloneContent.appendChild(h('p', {}, [h('strong', {}, 'Clone vérifié : '), data.path]));
      cloneContent.appendChild(h('p', { class: 'muted' }, `HEAD ${data.head.slice(0, 10)} · remote conforme à ${data.repository.name}${data.dirty ? ' · changements locaux non commités' : ''}${data.source === 'saved' ? ' · chemin mémorisé' : ' · trouvé dans le dossier des dépôts'}`));
      if (!editingPath) cloneContent.appendChild(h('button', { type: 'button', onclick: () => { editingPath = true; pathDraft = data.path; renderClone(); } }, 'Utiliser un autre chemin'));
      if (retryFixBranches) cloneContent.appendChild(h('button', { type: 'button', onclick: () => { retryFixBranches = false; void openFixDialog(); } }, 'Réessayer le chargement des branches'));
    } else if (data?.status === 'missing') {
      cloneContent.appendChild(h('p', { class: 'error', role: 'alert' }, data.reason));
    }
    if (clone.error) cloneContent.appendChild(h('p', { class: 'error', role: 'alert' }, clone.error));
    if (editingPath || !data) {
      const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'C:\\chemin\\vers\\le-clone', 'aria-label': 'Chemin du clone local' });
      input.value = pathDraft;
      input.addEventListener('input', () => { pathDraft = input.value; });
      const notice = h('p', { class: 'error', role: 'alert' });
      notice.hidden = true;
      cloneContent.appendChild(h('label', { class: 'implementation-image' }, [h('span', {}, 'Chemin absolu du clone local'), input]));
      cloneContent.appendChild(h('p', { class: 'muted' }, 'Le remote origin doit correspondre au dépôt Azure DevOps. Le chemin est mémorisé pour ce dépôt et redemandé s’il devient invalide.'));
      cloneContent.appendChild(notice);
      cloneContent.appendChild(h('div', { class: 'row' }, [
        h('button', { type: 'button', class: 'primary', ...(savingPath ? { disabled: 'true' } : {}), onclick: () => savePath(notice) },
          savingPath ? 'Vérification…' : 'Vérifier et mémoriser'),
        ...(data?.status === 'found' ? [h('button', { type: 'button', onclick: () => { editingPath = false; renderClone(); } }, 'Annuler')] : []),
      ]));
    }
  }

  async function openFixDialog() {
    if (disposed) return;
    fixDialog.innerHTML = '';
    const notice = h('p', { class: 'error', role: 'alert' }); notice.hidden = true;
    const status = h('p', { class: 'muted', role: 'status' }, 'Chargement des branches…');
    const select = h('select', { 'aria-label': 'Branche de base' });
    const image = h('input', { type: 'text', autocomplete: 'off', 'aria-label': 'Image Docker optionnelle' });
    const confirm = h('button', { type: 'button', class: 'primary', disabled: 'true' }, 'Implémenter le correctif');
    const close = h('button', { type: 'button', onclick: () => fixDialog.close() }, 'Annuler');
    fixDialog.appendChild(h('h2', { id: 'fix-dialog-heading' }, 'Valider le correctif'));
    fixDialog.appendChild(h('label', { class: 'implementation-image' }, [h('span', {}, 'Branche de base'), select]));
    fixDialog.appendChild(status);
    fixDialog.appendChild(h('label', { class: 'implementation-image' }, [h('span', {}, 'Image Docker optionnelle'), image]));
    fixDialog.appendChild(h('p', { class: 'muted' }, 'Sans image, les tests tournent localement après ton accord pour chaque commande.'));
    fixDialog.appendChild(h('p', { class: 'muted' }, 'Nouvelle branche bugfix/… à jour de la base si la mise à jour réussit ; ton clone n’est pas modifié, rien n’est commité ni poussé.'));
    fixDialog.appendChild(notice); fixDialog.appendChild(h('div', { class: 'row' }, [confirm, close]));
    if (!fixDialog.open) fixDialog.showModal();
    const failure = (error) => {
      if (disposed) return;
      status.textContent = ''; notice.textContent = error.message; notice.hidden = false;
      if (error.code === 'clone-required') { retryFixBranches = true; fixCloneError = error.message; fixDialog.close(); void loadClone(); cloneContent.scrollIntoView?.({ block: 'center' }); }
    };
    try {
      const data = await api('/api/copilot/workitems/' + id + '/investigation/branches');
      if (disposed || !fixDialog.open) return;
      if (data.azureConnectionRevision !== state.azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé. Actualise les tâches.');
      for (const branch of data.branches) select.appendChild(h('option', { value: branch }, branch));
      const equivalent = (ref) => String(ref || '').replace(/^origin\//, '');
      const selected = data.branches.find((branch) => branch === data.suggested) || data.branches.find((branch) => equivalent(branch) === equivalent(data.suggested)) || data.branches.find((branch) => branch === data.defaultBranch) || data.branches.find((branch) => equivalent(branch) === equivalent(data.defaultBranch));
      if (selected) select.value = selected;
      else if (data.branches.length) {
        const placeholder = h('option', { value: '' }, 'Choisir une branche');
        select.prepend(placeholder);
        select.value = '';
      }
      status.textContent = data.branches.length ? (selected ? 'Clone : ' + data.clonePath : 'Branche suggérée et branche par défaut indisponibles. Choisis une branche.') : 'Aucune branche disponible. Vérifie le clone et réessaie.';
      confirm.disabled = !data.branches.length;
      confirm.addEventListener('click', async () => {
        if (!select.value) { notice.textContent = 'Choisis une branche de base.'; notice.hidden = false; return; }
        confirm.disabled = true; notice.hidden = true;
        try {
          const result = await api('/api/copilot/workitems/' + id + '/investigation/fix', { method: 'POST', body: { azureConnectionRevision: data.azureConnectionRevision, baseBranch: select.value, ...(image.value.trim() ? { image: image.value.trim() } : {}) } });
          if (disposed) return;
          if (result.azureConnectionRevision !== state.azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé. Actualise les tâches.');
          fixDialog.close(); implementation.setJob(result.job); implementation.panel.scrollIntoView?.({ block: 'start' });
        } catch (error) { failure(error); } finally { confirm.disabled = false; }
      });
      select.focus();
    } catch (error) { failure(error); }
  }

  function selectRepository(value) {
    if (value === repositoryId) return;
    repositoryId = value;
    editingPath = false;
    pathDraft = '';
    clone = { loading: false, data: null, error: '' };
    if (repositoryId) void loadClone();
    else renderClone();
  }

  function renderRepositories() {
    if (disposed) return;
    const tracking = repositoryTracking;
    const association = tracking?.data?.items[id];
    const snapshot = JSON.stringify([association, tracking?.error, tracking?.confirming?.has(id), tracking?.confirmError?.id === id && tracking.confirmError.message, repositoryId]);
    if (snapshot === lastRepositories) return;
    lastRepositories = snapshot;
    repositoryContent.innerHTML = '';
    if (!association) {
      repositoryContent.appendChild(h('p', { class: 'muted' }, tracking?.error
        ? `Recherche des dépôts indisponible : ${tracking.error}`
        : tracking?.data?.status === 'running' || tracking?.request ? 'Recherche des dépôts associés…'
          : 'Aucun dépôt associé connu. Actualise la recherche depuis la liste des tâches.'));
      selectRepository('');
      return;
    }
    if (repositoryRetained(association)) {
      if (!association.matches.length) {
        repositoryContent.appendChild(h('p', { class: 'muted' }, 'Tu as indiqué qu’aucun dépôt ne correspond à ce bug.'));
        selectRepository('');
      } else if (association.matches.length === 1) {
        repositoryContent.appendChild(h('p', {}, [association.confirmed ? 'Dépôt validé : ' : 'Dépôt détecté automatiquement : ', h('a', { href: association.matches[0].repository.url, target: '_blank', rel: 'noopener noreferrer' }, association.matches[0].repository.name)]));
        selectRepository(association.matches[0].repository.id);
      } else {
        repositoryContent.appendChild(h('p', { class: 'muted' }, 'Plusieurs dépôts validés : choisis celui à investiguer.'));
        for (const match of association.matches) {
          const radio = h('input', { type: 'radio', name: `investigation-repository-${id}` });
          radio.checked = match.repository.id === repositoryId;
          radio.addEventListener('change', () => { if (radio.checked) { selectRepository(match.repository.id); lastRepositories = ''; renderRepositories(); } });
          repositoryContent.appendChild(h('label', { class: 'implementation-choice' }, [radio, h('span', {}, `${match.repository.name} · ${match.repository.project}`)]));
        }
        if (!association.matches.some((match) => match.repository.id === repositoryId)) selectRepository('');
      }
      repositoryContent.appendChild(h('button', {
        type: 'button', onclick: (event) => openRepositorySettings({ id }, event.currentTarget),
      }, 'Configurer le dépôt'));
    } else if (association.matches.length) {
      selectRepository('');
      repositoryContent.appendChild(h('p', { class: 'muted' }, 'Dépôts suggérés, non validés. Confirme celui à investiguer.'));
      for (const match of association.matches) {
        repositoryContent.appendChild(h('div', { class: 'analysis-repository-option' }, [
          h('span', {}, [
            h('a', { href: match.repository.url, target: '_blank', rel: 'noopener noreferrer' }, match.repository.name),
            h('span', { class: 'repository-source' }, [match.repository.project, match.reason].filter(Boolean).join(' · ')),
          ]),
          h('button', {
            type: 'button', ...(tracking.confirming?.has(id) ? { disabled: 'true' } : {}),
            onclick: () => confirmRepositoryAssociation({ id }, [match.repository.id]),
          }, 'Confirmer ce dépôt'),
        ]));
      }
    } else {
      selectRepository('');
      repositoryContent.appendChild(h('p', { class: 'muted' }, 'Aucun dépôt proposé pour ce bug. Ajoute un lien vers le dépôt ou une PR dans Azure DevOps, puis actualise.'));
    }
    if (tracking?.confirmError?.id === id) repositoryContent.appendChild(h('p', { class: 'error', role: 'alert' }, tracking.confirmError.message));
  }

  content.appendChild(h('section', { class: 'copilot-panel investigation-panel', 'aria-label': 'Investigation du bug' }, [
    h('h2', {}, 'Investiguer le bug'),
    h('p', { class: 'muted' }, `${COPILOT_KIND_CONFIG.investigation.description} Bugs Logic App (Standard) et microservice / API pris en charge ; le type est détecté d’après le clone.`),
    h('ol', { class: 'investigation-steps' }, [
      h('li', {}, [h('h3', {}, 'Dépôt associé'), repositoryContent]),
      h('li', {}, [h('h3', {}, 'Clone local'), cloneContent]),
      h('li', {}, [
        h('h3', {}, 'Lancement'),
        h('label', { class: 'investigation-option' }, [includeImages,
          h('span', {}, 'Inclure les captures du ticket. Elles sont téléchargées depuis Azure DevOps dans un dossier local temporaire, lues par Copilot puis supprimées ; elles ne sont envoyées à aucun autre service.')]),
        h('p', { class: 'muted' }, 'Lectures du clone et commandes Azure en lecture : automatiques. Écritures, mutations Azure, envoi de messages et destinations tierces : refusés. Cas ambigus : soumis à ton autorisation ci-dessous.'),
        h('div', { class: 'row' }, [action.start, action.cancel]),
      ]),
    ]),
    action.panel,
    fixDialog,
  ]));
  content.appendChild(implementation.panel);
  repositoryIndicators.push(renderRepositories);
  renderRepositories();
  renderClone();
  if (!repositoryTracking && state.azure) refreshRepositoryAssociations();
  else if (repositoryTracking) scheduleRepositoryPolling(repositoryTracking);
  disposeCopilotView = () => {
    disposed = true;
    repositoryIndicators = repositoryIndicators.filter((entry) => entry !== renderRepositories);
    action.dispose();
    implementation.dispose();
    if (fixDialog.open) fixDialog.close();
  };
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

function calendarHours(entries) {
  return Number(entries.reduce((total, entry) => total + (entry.hours ?? 0), 0).toPrecision(14));
}

function calendarHoursLabel(hours) {
  return `${hours.toLocaleString('fr-CA', { maximumFractionDigits: 12 })} h`;
}

function calendarTaskBreakdown(entries) {
  const tasks = new Map();
  let entriesWithoutHours = 0;
  for (const entry of entries) {
    const title = String(entry.title ?? '').trim().replace(/\s+/g, ' ') || 'Sans titre';
    const hasWorkItemId = entry.workItemId !== undefined && entry.workItemId !== null;
    const key = hasWorkItemId ? `azure:${entry.workItemId}` : `manual:${title.toLocaleLowerCase('fr-CA')}`;
    let task = tasks.get(key);
    if (!task) {
      task = { key, title, workItemId: hasWorkItemId ? entry.workItemId : null, url: entry.url || '', hours: 0, days: new Set(), dailyHours: new Map() };
      tasks.set(key, task);
    }
    task.days.add(entry.date);
    if (entry.url && !task.url) task.url = entry.url;
    if (typeof entry.hours !== 'number' || !Number.isFinite(entry.hours)) {
      entriesWithoutHours++;
      continue;
    }
    task.hours += entry.hours;
    task.dailyHours.set(entry.date, (task.dailyHours.get(entry.date) ?? 0) + entry.hours);
  }
  const rows = [...tasks.values()].map((task) => ({
    ...task,
    hours: Number(task.hours.toPrecision(14)),
    days: task.days.size,
    dailyHours: [...task.dailyHours.entries()].sort(([a], [b]) => a.localeCompare(b)),
  })).sort((a, b) => b.hours - a.hours || a.title.localeCompare(b.title, 'fr-CA'));
  const totalHours = Number(rows.reduce((total, task) => total + task.hours, 0).toPrecision(14));
  for (const task of rows) task.share = totalHours > 0 ? task.hours / totalHours * 100 : 0;
  return { rows, totalHours, entriesWithoutHours };
}

async function openCalendar() {
  renderShell('calendar', h('div', {}, [
    h('div', { class: 'page-header' }, h('h1', {}, 'Calendrier')),
    h('p', { class: 'muted', 'aria-live': 'polite' }, 'Chargement du calendrier…'),
  ]));
  try {
    state.calendar = await api('/api/calendar');
    for (const week of state.calendarRequests.keys()) {
      if (![state.calendar.range.start, state.calendar.range.currentWeek].includes(week)) state.calendarRequests.delete(week);
    }
    if (state.activeNav === 'calendar') {
      renderCalendar();
      syncCalendar();
      if (!calendarTimer) {
        calendarTimer = window.setInterval(() => {
          const today = new Date();
          const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
          if (state.activeNav !== 'calendar') return;
          if (state.calendar?.range.today !== localToday) {
            if (!state.calendarFormOpen && !state.calendarRequestOpen) openCalendar();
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
      const failures = state.azure.errors.filter((error) => !['Pull requests', 'Commentaires PR'].includes(error.section));
      if (failures.length) throw new Error('Certaines tâches Azure sont indisponibles. Réessaie après l’actualisation.');
      const items = groupWorkItems(state.azure.workItems, state.azure.contextParents ?? [])
        .filter((group) => isInMyCourt(group.item))
        .map(({ item }) => ({ title: item.title, workItemId: item.id, url: item.url }));
      const result = await api('/api/calendar/sync', { method: 'POST', body: { date, items } });
      state.calendarStatus = result.added ? `${result.added} tâche(s) de ta cour ajoutée(s) aujourd’hui.` : '';
      if (result.added) state.calendar = await api('/api/calendar');
      if (state.activeNav === 'calendar' && !state.calendarFormOpen && !state.calendarRequestOpen) renderCalendar();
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

function prepareTimeRequest(start) {
  const end = calendarDate(start, 6);
  const tasks = new Map();
  const entries = state.calendar.entries.filter((entry) => entry.date >= start && entry.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const entry of entries) {
    const title = entry.title.trim().replace(/\s+/g, ' ');
    const key = entry.workItemId ? `azure:${entry.workItemId}` : `manual:${title.toLocaleLowerCase('fr-CA')}`;
    if (entry.workItemId || !tasks.has(key)) tasks.set(key, entry.url ? `${title} - ${entry.url}` : title);
  }
  const message = `Hello\n\nJoanne, j'aurais besoin d'heures pour :\n\n${[...tasks.values()].join('\n\n')}\n\nMerci !`;
  return { message, generatedMessage: message, count: tasks.size };
}

function renderTimeRequest(start) {
  const draft = state.calendarRequests.get(start);
  const message = h('textarea', { id: 'calendar-request-message', rows: '12', spellcheck: 'true' });
  message.value = draft.message;
  const feedback = h('p', { class: 'calendar-feedback muted', role: 'status' });
  let copying = false;
  const copy = h('button', { type: 'button', class: 'primary', onclick: async () => {
    const text = message.value;
    copying = true;
    copy.disabled = true;
    feedback.className = 'calendar-feedback muted';
    feedback.setAttribute('role', 'status');
    feedback.textContent = 'Copie en cours…';
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Le presse-papiers n’est pas disponible dans ce navigateur.');
      await navigator.clipboard.writeText(text);
      feedback.textContent = message.value === text
        ? 'Message copié. Tu peux le coller dans Teams.'
        : 'La version précédente a été copiée. Copie à nouveau pour inclure tes modifications.';
    } catch (error) {
      feedback.className = 'calendar-feedback error';
      feedback.setAttribute('role', 'alert');
      feedback.textContent = `Copie impossible : ${error.message} Sélectionne le brouillon pour le copier manuellement.`;
      message.focus();
      message.select();
    } finally {
      copying = false;
      copy.disabled = !message.value.trim();
    }
  } }, 'Copier le message');
  copy.disabled = !draft.message.trim();
  message.addEventListener('input', () => {
    draft.message = message.value;
    feedback.textContent = '';
    copy.disabled = copying || !message.value.trim();
  });
  const regenerate = h('button', { type: 'button', onclick: () => {
    if (draft.message !== draft.generatedMessage && !window.confirm('Remplacer tes modifications par un nouveau message généré depuis le calendrier ?')) return;
    state.calendarRequests.set(start, prepareTimeRequest(start));
    renderCalendar();
    document.getElementById('calendar-request-message').focus();
  } }, 'Régénérer depuis le calendrier');
  regenerate.disabled = !state.calendar.entries.some((entry) => entry.date >= start && entry.date <= calendarDate(start, 6));
  return h('section', { class: 'calendar-form calendar-request', 'aria-labelledby': 'calendar-request-heading' }, [
    h('h2', { id: 'calendar-request-heading' }, 'Demande de lignes de temps'),
    h('p', { class: 'muted calendar-request-summary' },
      `${draft.count} ${draft.count === 1 ? 'tâche unique' : 'tâches uniques'} · Semaine du ${calendarLabel(start, { day: 'numeric', month: 'long', year: 'numeric' })}`),
    h('label', { class: 'calendar-field' }, [h('span', {}, 'Brouillon du message'), message]),
    h('p', { class: 'muted' }, 'Vérifie les tâches et modifie le message au besoin. Aucun envoi automatique.'),
    feedback,
    h('div', { class: 'calendar-actions' }, [
      copy, regenerate,
      h('button', { type: 'button', onclick: () => { state.calendarRequestOpen = false; renderCalendar(); } }, 'Fermer le brouillon'),
    ]),
  ]);
}

// Recherche locale; les indices normalisés servent aussi au surlignage.
function calendarNormalize(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr-CA');
}

function calendarHighlight(text, words) {
  let normalized = '';
  const positions = [];
  for (let i = 0; i < text.length; i++) {
    const part = calendarNormalize(text[i]);
    normalized += part;
    for (let j = 0; j < part.length; j++) positions.push(i);
  }
  const marked = new Set();
  for (const word of words) {
    let at = 0;
    while (word && (at = normalized.indexOf(word, at)) !== -1) {
      for (let i = at; i < at + word.length; i++) marked.add(positions[i]);
      at += word.length;
    }
  }
  const result = [];
  let start = 0;
  while (start < text.length) {
    const highlight = marked.has(start);
    let end = start + 1;
    while (end < text.length && marked.has(end) === highlight) end++;
    result.push(highlight ? h('mark', {}, text.slice(start, end)) : text.slice(start, end));
    start = end;
  }
  return result;
}

function calendarTaskPicker(tasks, entries, start, editing) {
  const previous = calendarDate(start, -7);
  const end = calendarDate(start, 6);
  const ranked = tasks.map((item) => {
    const uses = entries.filter((entry) => entry.workItemId === item.id && entry.date >= previous && entry.date <= end);
    const changed = item.changedDate ? new Date(item.changedDate) : null;
    const changedDay = changed && !Number.isNaN(changed.getTime())
      ? `${changed.getFullYear()}-${String(changed.getMonth() + 1).padStart(2, '0')}-${String(changed.getDate()).padStart(2, '0')}` : '';
    const inCourt = item.state ? isInMyCourt(item) : false;
    const modified = changedDay >= start && changedDay <= end;
    const reasons = [uses.length ? 'Déjà au calendrier' : '', inCourt ? 'Dans ta cour' : '', modified ? 'Modifiée cette semaine' : ''].filter(Boolean);
    return { item, reasons, score: Number(uses.length > 0) + Number(inCourt) + Number(modified),
      last: [changedDay, ...uses.map((entry) => entry.date)].sort().pop() ?? '' };
  }).sort((a, b) => b.score - a.score || b.last.localeCompare(a.last) || a.item.title.localeCompare(b.item.title, 'fr'));
  let selected = editing?.workItemId ? tasks.find((item) => item.id === editing.workItemId) : null;
  let active = -1;
  let options = [];
  const input = h('input', { id: 'calendar-task', type: 'text', maxlength: '500', required: 'true',
    role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'calendar-task-list',
    placeholder: 'Rechercher par numéro ou titre, ou saisir une tâche' });
  input.value = selected ? `#${selected.id} — ${selected.title}` : (editing?.title ?? '');
  const list = h('div', { id: 'calendar-task-list', class: 'calendar-task-list', role: 'listbox', 'aria-label': 'Suggestions de tâches' });
  list.hidden = true;
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function choose(option) {
    selected = option.item ?? null;
    input.value = selected ? `#${selected.id} — ${selected.title}` : input.value.trim();
    close();
    input.focus();
  }
  function renderList() {
    const words = calendarNormalize(selected ? '' : input.value).trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/^#(?=\d)/, ''));
    const matches = ranked.filter(({ item }) => words.every((word) => calendarNormalize(`${item.id} ${item.title}`).includes(word)));
    options = [];
    active = -1;
    list.innerHTML = '';
    input.removeAttribute('aria-activedescendant');
    for (const [label, group] of [['Probablement touchées cette semaine', matches.filter((entry) => entry.score)], ['Autres tâches', matches.filter((entry) => !entry.score)]]) {
      if (!group.length) continue;
      const headingId = `calendar-task-group-${options.length}`;
      const container = h('div', { role: 'group', 'aria-labelledby': headingId }, h('div', { id: headingId, class: 'calendar-task-group' }, label));
      for (const entry of group) {
        const option = { item: entry.item, element: null };
        option.element = h('div', { role: 'option', id: `calendar-task-option-${options.length}`, 'aria-selected': 'false', class: 'calendar-task-option',
          onmousedown: (event) => event.preventDefault(), onclick: () => choose(option) }, [
          h('span', { class: 'calendar-task-option-title' }, calendarHighlight(`#${entry.item.id} — ${entry.item.title}`, words)),
          ...(entry.reasons.length ? [h('span', { class: 'calendar-task-reason' }, entry.reasons.join(' · '))] : []),
        ]);
        options.push(option);
        container.appendChild(option.element);
      }
      list.appendChild(container);
    }
    if (!selected && input.value.trim()) {
      const option = { item: null, element: null };
      option.element = h('div', { role: 'option', id: `calendar-task-option-${options.length}`, 'aria-selected': 'false', class: 'calendar-task-option calendar-task-manual',
        onmousedown: (event) => event.preventDefault(), onclick: () => choose(option) }, `Utiliser « ${input.value.trim()} » comme saisie manuelle`);
      options.push(option);
      list.appendChild(option.element);
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }
  input.addEventListener('focus', () => {
    // En édition, le focus (modale, retour clavier) n'est pas une intention
    // de changer de tâche. La découverte au focus reste utile en création.
    if (!editing) renderList();
  });
  input.addEventListener('click', () => { if (list.hidden) renderList(); });
  input.addEventListener('input', () => { selected = null; renderList(); });
  input.addEventListener('blur', (event) => {
    // Dans le formulaire, le clic ferme la liste après activation du contrôle :
    // la remise en page ne doit pas déplacer sa cible entre appui et relâchement.
    if (!input.form?.contains(event.relatedTarget)) close();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      close();
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) renderList();
      if (!options.length) return;
      if (active >= 0) options[active].element.setAttribute('aria-selected', 'false');
      active = active < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
        : (active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
      options[active].element.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', options[active].element.getAttribute('id'));
      options[active].element.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter' && !list.hidden && active >= 0) {
      event.preventDefault();
      choose(options[active]);
    }
  });
  return { element: h('div', { class: 'calendar-field calendar-task-field' }, [
    h('label', { for: 'calendar-task' }, 'Tâche Azure DevOps ou saisie manuelle'),
    h('div', { class: 'calendar-task-picker' }, [input, list]),
  ]), input, close, selected: () => selected };
}
function openCalendarForm(opener) {
  const { entries, range } = state.calendar;
  const start = state.calendarWeek === 'current' ? range.currentWeek : range.start;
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
  const picker = calendarTaskPicker(uniqueTasks, entries, start, editing);
  const dateInput = h('input', { id: 'calendar-date', type: 'date', min: range.start, max: range.today, required: 'true' });
  dateInput.value = date;
  const hours = h('input', { id: 'calendar-hours', type: 'number', min: '0', max: '24', step: 'any', placeholder: 'Facultatif' });
  if (editing?.hours !== undefined) hours.value = String(editing.hours);
  const feedback = h('p', { class: 'error calendar-feedback', role: 'alert' }, '');
  const submit = h('button', { type: 'submit', class: 'primary' }, editing ? 'Enregistrer les modifications' : 'Ajouter');
  const form = h('form', { class: 'calendar-form' }, [
    h('h2', { id: 'calendar-dialog-heading' }, editing ? 'Modifier l’entrée' : 'Ajouter une tâche'),
    h('div', { class: 'calendar-fields' }, [
      picker.element,
      h('label', { class: 'calendar-field' }, [h('span', {}, 'Jour'), dateInput]),
      h('label', { class: 'calendar-field calendar-hours-field' }, [h('span', {}, 'Heures (facultatif)'), hours]),
    ]),
    !state.azure ? h('p', { class: 'muted' }, 'Les tâches Azure ne sont pas chargées. La saisie manuelle reste disponible.') : h('span'),
    feedback,
    h('div', { class: 'calendar-actions' }, [
      submit,
      h('button', { type: 'button', onclick: () => { if (!submit.disabled) closeForm(); } }, 'Annuler'),
    ]),
  ]);
  form.addEventListener('click', (event) => {
    if (!picker.element.contains(event.target)) picker.close();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const item = picker.selected();
    const body = { date: dateInput.value, title: item ? item.title : picker.input.value };
    if (item) { body.workItemId = item.id; body.url = item.url; }
    if (hours.value !== '') body.hours = Number(hours.value);
    submit.disabled = true;
    feedback.textContent = '';
    try {
      await api(editing ? `/api/calendar/${editing.id}` : '/api/calendar', { method: editing ? 'PUT' : 'POST', body });
      closeForm();
      state.calendarDate = dateInput.value;
      state.calendarWeek = dateInput.value < range.currentWeek ? 'previous' : 'current';
      if (state.activeNav === 'calendar') {
        await openCalendar();
        document.getElementById(opener.id)?.focus();
      }
    } catch (error) {
      feedback.textContent = error.message;
      submit.disabled = false;
    }
  });

  const dialog = h('dialog', { class: 'calendar-dialog', 'aria-labelledby': 'calendar-dialog-heading' }, form);
  const initial = { task: picker.input.value, item: picker.selected(), date: dateInput.value, hours: hours.value };
  function closeForm() {
    state.calendarEditing = null;
    state.calendarFormOpen = false;
    if (dialog.open) dialog.close();
    dialog.remove();
    opener.focus();
  }
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('input:not([disabled]), button:not([disabled])')];
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); if (!submit.disabled) closeForm(); });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog || submit.disabled) return;
    const rect = dialog.getBoundingClientRect();
    const outside = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    const dirty = picker.input.value !== initial.task || picker.selected() !== initial.item
      || dateInput.value !== initial.date || hours.value !== initial.hours;
    if (outside && !dirty) closeForm();
    else if (outside) picker.input.focus();
  });
  state.calendarFormOpen = true;
  appEl.appendChild(dialog);
  dialog.showModal();
  picker.input.focus();
  picker.input.setSelectionRange?.(0, 0);
  picker.input.scrollLeft = 0;
}

function renderCalendar() {
  const { entries, range } = state.calendar;
  const start = state.calendarWeek === 'current' ? range.currentWeek : range.start;
  const end = calendarDate(start, 4);
  const weekEntries = entries.filter((entry) => entry.date >= start && entry.date <= calendarDate(start, 6));
  const weekHours = calendarHours(weekEntries);
  const goal = 37.5;
  const remaining = Number(Math.max(0, goal - weekHours).toPrecision(14));
  const weekState = weekHours > goal ? 'Objectif dépassé' : weekHours === goal ? 'Objectif atteint' : `${calendarHoursLabel(remaining)} restantes`;
  const weekButtons = h('div', { class: 'filter-row calendar-week-controls', 'aria-label': 'Semaine affichée' }, [
    ...[['previous', 'Semaine précédente'], ['current', 'Semaine courante']].map(([value, label]) =>
      h('button', {
        type: 'button', class: `filter-chip${state.calendarWeek === value ? ' active' : ''}`,
        'aria-pressed': String(state.calendarWeek === value),
        onclick: () => {
          state.calendarWeek = value; state.calendarEditing = null; state.calendarDate = null;
          state.calendarFormOpen = false; state.calendarRequestOpen = false; renderCalendar();
        },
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
        ? h('a', {
          href: entry.url, target: '_blank', rel: 'noopener noreferrer',
          ...workItemReadHandlers(workItemVersions(findWorkItemGroup(entry.workItemId))),
        }, `#${entry.workItemId} — ${entry.title}`)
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
        h('span', { class: 'calendar-entry-hours' }, entry.hours === undefined ? '—' : calendarHoursLabel(entry.hours)),
        h('div', { class: 'calendar-entry-actions' }, renderRowActions(`l’entrée ${entry.title}`, [
          h('button', { type: 'button', onclick: (event) => { state.calendarEditing = entry; openCalendarForm(event.currentTarget.actionTrigger || event.currentTarget); } }, 'Modifier'),
          deleteButton,
        ], { id: `calendar-edit-${entry.id}` })),
      ]);
    });
    days.appendChild(h('section', { class: `calendar-day${future ? ' is-future' : ''}` }, [
      h('div', { class: 'calendar-day-heading' }, [
        h('h3', {}, calendarLabel(day, { weekday: 'long', day: 'numeric', month: 'short' })),
        h('span', { class: 'muted' }, day === range.today ? 'Aujourd’hui' : future ? 'À venir' : ''),
        h('span', { class: 'calendar-day-total' }, offset < 5
          ? `${calendarHoursLabel(calendarHours(dayEntries))} / 7,5 h` : calendarHoursLabel(calendarHours(dayEntries))),
      ]),
      rows.length ? h('ul', { class: 'calendar-entries' }, rows) : h('p', { class: 'calendar-empty' }, future ? 'Jour à venir' : 'Aucune tâche inscrite'),
      ...(!future ? [h('button', { type: 'button', class: 'calendar-add-day', id: `calendar-add-${day}`, onclick: (event) => {
        state.calendarEditing = null; state.calendarDate = day; openCalendarForm(event.currentTarget);
      } }, 'Ajouter une tâche')] : []),
    ]));
  }
  const breakdown = calendarTaskBreakdown(weekEntries);
  const taskChart = (() => {
    const missingHoursNote = breakdown.entriesWithoutHours
      ? h('p', { class: 'calendar-task-chart-note' }, `${breakdown.entriesWithoutHours} entrée${breakdown.entriesWithoutHours === 1 ? '' : 's'} sans heures`)
      : null;
    const hasRecordedHours = weekEntries.some((entry) => typeof entry.hours === 'number' && Number.isFinite(entry.hours));
    const rows = hasRecordedHours ? breakdown.rows.map((task, index) => {
      const share = task.share;
      const shareLabel = `${share.toLocaleString('fr-CA', { maximumFractionDigits: 1 })} %`;
      const dayDetails = task.dailyHours.map(([date, hours]) =>
        `${calendarLabel(date, { weekday: 'short' })} ${calendarHoursLabel(hours)}`);
      const daysWithoutHours = task.days - task.dailyHours.length;
      const tooltip = [
        dayDetails.length ? dayDetails.join(' · ') : 'Aucune heure renseignée pour cette tâche',
        ...(daysWithoutHours ? [`${daysWithoutHours} jour${daysWithoutHours === 1 ? '' : 's'} sans heures`] : []),
      ].join(' · ');
      const fullTitle = task.workItemId ? `#${task.workItemId} — ${task.title}` : task.title;
      const name = task.url
        ? h('a', { class: 'calendar-task-chart-name', href: task.url, target: '_blank', rel: 'noopener noreferrer', title: fullTitle }, fullTitle)
        : h('span', { class: 'calendar-task-chart-name', title: fullTitle }, fullTitle);
      const bar = h('span', {
        class: 'calendar-task-chart-bar', role: 'img', tabindex: '0',
        'aria-label': `${fullTitle} : ${calendarHoursLabel(task.hours)}, ${shareLabel} du total de la semaine, saisie ${task.days} jour${task.days === 1 ? '' : 's'}. ${tooltip}`,
        title: tooltip, 'data-tooltip': tooltip,
      }, h('span', { class: `task-color-${index % CALENDAR_TASK_COLORS}`, style: `width:${Math.max(0, Math.min(share, 100))}%` }));
      return h('li', { class: 'calendar-task-chart-row' }, [
        h('div', { class: 'calendar-task-chart-label' }, name),
        h('div', { class: 'calendar-task-chart-track' }, bar),
        h('div', { class: 'calendar-task-chart-metric' }, [h('span', { class: 'calendar-task-chart-metric-label' }, 'Total'), h('span', {}, calendarHoursLabel(task.hours))]),
        h('div', { class: 'calendar-task-chart-metric' }, [h('span', { class: 'calendar-task-chart-metric-label' }, 'Part'), h('span', {}, shareLabel)]),
        h('div', { class: 'calendar-task-chart-metric' }, [h('span', { class: 'calendar-task-chart-metric-label' }, 'Jours'), h('span', {}, String(task.days))]),
      ]);
    }) : [];
    const content = hasRecordedHours
      ? h('ul', { class: 'calendar-task-chart-list', 'aria-label': 'Heures, part et jours saisis par tâche' }, rows)
      : h('p', { class: 'calendar-task-chart-empty' }, weekEntries.length ? 'Aucune heure renseignée cette semaine.' : 'Aucune heure saisie cette semaine.');
    return h('section', { class: 'calendar-task-chart', 'aria-labelledby': 'calendar-task-chart-heading' }, [
      h('div', { class: 'calendar-task-chart-heading' }, [
        h('h2', { id: 'calendar-task-chart-heading' }, 'Heures par tâche'),
        ...(hasRecordedHours ? [h('span', { class: 'muted' }, `${calendarHoursLabel(breakdown.totalHours)} au total`)] : []),
      ]),
      content,
      missingHoursNote,
    ]);
  })();
  const requestButton = h('button', { type: 'button', onclick: () => {
    if (!state.calendarRequests.has(start)) state.calendarRequests.set(start, prepareTimeRequest(start));
    state.calendarRequestOpen = true;
    renderCalendar();
    document.getElementById('calendar-request-message').focus();
  } }, 'Demander des lignes de temps');
  requestButton.disabled = !entries.some((entry) => entry.date >= start && entry.date <= calendarDate(start, 6));
  if (requestButton.disabled) requestButton.setAttribute('title', 'Ajoute une tâche cette semaine pour préparer une demande.');
  renderShell('calendar', h('div', {}, [
    h('div', { class: 'page-header calendar-page-header' }, [
      h('div', {}, [h('h1', {}, 'Calendrier'), h('div', { class: 'sub' }, 'Tes tâches de la semaine, conservées sur ce poste pendant deux semaines.')]),
      h('div', { class: 'calendar-header-actions' }, [
        requestButton,
        h('button', { type: 'button', class: 'primary', id: 'calendar-add-header', onclick: (event) => {
          state.calendarEditing = null; state.calendarDate = state.calendarWeek === 'current' ? range.today : start;
          openCalendarForm(event.currentTarget);
        } }, 'Ajouter une tâche'),
      ]),
    ]),
    h('div', { class: 'calendar-toolbar' }, [
      h('div', { class: 'calendar-period-group' }, [
        h('p', { class: 'calendar-period' }, `${calendarLabel(start, { day: 'numeric', month: 'long' })} au ${calendarLabel(end, { day: 'numeric', month: 'long', year: 'numeric' })}`),
        h('div', { class: `calendar-week-progress${weekHours >= goal ? ' is-complete' : ''}` }, [
          h('div', { class: 'calendar-week-progress-labels' }, [
            h('span', { class: 'calendar-week-total' }, `${calendarHoursLabel(weekHours)} / 37,5 h`),
            h('span', { class: 'calendar-week-state' }, weekState),
          ]),
          h('div', { class: 'calendar-progress-track', role: 'progressbar', 'aria-label': 'Heures inscrites cette semaine',
            'aria-valuemin': '0', 'aria-valuemax': String(goal), 'aria-valuenow': String(Math.min(weekHours, goal)),
            'aria-valuetext': `${calendarHoursLabel(weekHours)} sur 37,5 h · ${weekState}` },
          h('span', { style: `width: ${Math.min(weekHours / goal * 100, 100)}%` })),
          ...(weekEntries.some((entry) => entry.hours === undefined)
            ? [h('p', { class: 'calendar-hours-note' }, 'Certaines tâches n’ont pas d’heures renseignées.')] : []),
        ]),
      ]),
      weekButtons,
    ]),
    h('p', { class: 'calendar-status muted', id: 'calendar-status', role: 'status' }, state.calendarStatus || 'Les tâches dans ta cour sont ajoutées automatiquement pour aujourd’hui, à l’ouverture du calendrier.'),
    ...(state.calendarRequestOpen && state.calendarRequests.has(start) ? [renderTimeRequest(start)] : []),
    days,
    taskChart,
  ]));
}

// ---------- overview ----------

const ATTENTION_DAYS = 7;
const STALE_DAYS = 14;
const FRESH_HOURS = 48;
function daysSince(iso) {
  return (Date.now() - Date.parse(iso)) / 86_400_000;
}

function itemFlag(iso) {
  const days = daysSince(iso);
  if (!Number.isFinite(days)) return 'quiet';
  if (days * 24 < FRESH_HOURS) return 'new';
  if (days >= STALE_DAYS) return 'stale';
  if (days >= ATTENTION_DAYS) return 'attention';
  return 'quiet';
}

const EFFORT_STALE_HOURS = 24;

function effortAlerts(group) {
  const alerts = group.children.flatMap(effortAlerts);
  const item = group.item;
  if (group.contextOnly || (item.type ?? '').trim().toLowerCase() !== 'task' || !item.parentId
    || !/^(active|actif)$/i.test((item.state ?? '').trim())) return alerts;
  const effort = item.effort;
  if (!effort) return [...alerts, { id: item.id, reason: 'unknown' }];
  if ([effort.originalEstimate, effort.remaining, effort.completed].every((value) => value === null)) {
    return [...alerts, { id: item.id, reason: 'missing' }];
  }
  const updated = typeof effort.updatedAt === 'string' ? Date.parse(effort.updatedAt) : NaN;
  if (!Number.isFinite(updated) || updated > Date.now()) return [...alerts, { id: item.id, reason: 'unknown' }];
  if (Date.now() - updated > EFFORT_STALE_HOURS * 60 * 60 * 1000) return [...alerts, { id: item.id, reason: 'stale' }];
  return alerts;
}

function effortAlertText(alerts) {
  const missing = alerts.filter((alert) => alert.reason === 'missing').length;
  const stale = alerts.filter((alert) => alert.reason === 'stale').length;
  const unknown = alerts.filter((alert) => alert.reason === 'unknown').length;
  return [
    missing ? `${missing} sans heures` : '',
    stale ? `${stale} sans mise à jour des heures depuis plus de ${EFFORT_STALE_HOURS} h` : '',
    unknown ? `${unknown} avec suivi des heures indisponible` : '',
  ].filter(Boolean).join(' · ');
}

function strip({ clipFlag, href, cells }) {
  const clip = h('div', { class: clipFlag ? `clip ${clipFlag}` : 'clip' });
  const body = h('div', { class: 'strip-body' }, cells);
  const tag = href ? 'a' : 'div';
  const attrs = href ? { class: 'strip is-link', href, target: '_blank', rel: 'noopener noreferrer' } : { class: 'strip' };
  return h(tag, attrs, [clip, body]);
}

function preparePullRequestReview(pr) {
  const url = analysisUrl(pr.url);
  if (!url) throw new Error('Le lien de cette PR est invalide.');
  const label = `Pull request ${pr.id}: ${pr.title} - Repos`;
  const escape = (value) => value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  return {
    text: `Bonjour [${label.replace(/[\\[\]]/g, '\\$&')}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})\n\nMerci 🙂\n@`,
    html: `<p>Bonjour <a href="${escape(url)}">${escape(label)}</a></p><p>Merci 🙂<br>@</p>`,
  };
}

const CALENDAR_TASK_COLORS = 8;
const TOAST_LIMIT = 3;
const TOAST_DURATION_MS = 5000;

// Notifications d'action affichées en bas à droite, sans déplacer la mise en page.
function showToast(message, kind = 'success', extra = null) {
  const region = document.getElementById('toast-region');
  if (!region) return;
  let toast;
  const dismiss = () => toast.remove?.();
  const toastGlyph = kind === 'pending' ? icon('clock', { size: 14 }) : null;
  toastGlyph?.setAttribute('aria-hidden', 'true');
  toast = h('div', { class: `toast toast-${kind}`, role: kind === 'error' ? 'alert' : 'status' }, [
    h('span', { class: 'toast-icon', 'aria-hidden': 'true' }, toastGlyph ?? (kind === 'error' ? '!' : '✓')),
    h('div', { class: 'toast-body' }, [h('span', { class: 'toast-text' }, message), ...(extra ? [extra] : [])]),
    h('button', { type: 'button', class: 'toast-close', 'aria-label': 'Fermer la notification', onclick: dismiss }, '×'),
  ]);
  region.appendChild(toast);
  const toasts = [...(region.children ?? [])].filter((child) => String(child.className ?? '').startsWith('toast '));
  toasts.slice(0, Math.max(0, toasts.length - TOAST_LIMIT)).forEach((old) => old.remove?.());
  if (kind !== 'error' && kind !== 'pending') window.setTimeout(dismiss, TOAST_DURATION_MS);
  return toast;
}

function renderPullRequestReviewCopy(pr) {
  const label = 'Copier la demande de revue';
  const copy = h('button', {
    type: 'button', class: 'pr-copy-button', title: label, 'aria-label': `${label} pour la PR !${pr.id}`, 'aria-busy': 'false',
    onclick: async () => {
      if (copy.disabled) return;
      copy.disabled = true;
      copy.textContent = '…';
      copy.setAttribute('aria-busy', 'true');
      let text = '';
      try {
        const message = preparePullRequestReview(pr);
        text = message.text;
        const rich = navigator.clipboard?.write && typeof ClipboardItem !== 'undefined'
          && (typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports('text/html'));
        if (rich) {
          await navigator.clipboard.write([new ClipboardItem({
            'text/plain': new Blob([text], { type: 'text/plain' }),
            'text/html': new Blob([message.html], { type: 'text/html' }),
          })]);
        } else {
          if (!navigator.clipboard?.writeText) throw new Error('Le presse-papiers n’est pas disponible dans ce navigateur.');
          await navigator.clipboard.writeText(text);
        }
        copy.textContent = '✓';
        showToast(rich
          ? 'Message copié avec le lien. Complète le @ dans Teams.'
          : 'Message copié en texte brut. Complète le @ dans Teams.');
      } catch (error) {
        copy.textContent = '⧉';
        let manual = null;
        if (text) {
          manual = h('textarea', { rows: '5', readonly: 'true', 'aria-label': `Demande de revue pour la PR !${pr.id}` });
          manual.value = text;
        }
        showToast(`Copie impossible : ${error.message}${text ? ' Sélectionne le message ci-dessous pour le copier manuellement.' : ''}`, 'error', manual);
        if (manual) {
          manual.focus();
          manual.select();
        }
      } finally {
        copy.disabled = false;
        copy.setAttribute('aria-busy', 'false');
        const glyph = icon('copy', { size: 18 });
        glyph.setAttribute('aria-hidden', 'true');
        copy.appendChild(glyph);
      }
    },
  }, '⧉');
  copy.setAttribute('data-action-label', label);
  return copy;
}

// Le panneau est temporairement porté par #app : les conteneurs défilants ne le coupent pas.
function renderRowActions(subject, buttons, options = {}) {
  const id = `row-actions-${++actionsSequence}`;
  const badge = h('span', { class: 'note-badge' });
  badge.setAttribute('aria-hidden', 'true');
  badge.hidden = true;
  const description = h('span', { class: 'row-actions-description', id: `${id}-notes` });
  const triggerLabel = h('span', { class: 'row-actions-trigger-label' }, 'Actions');
  const trigger = h('button', {
    type: 'button', class: 'row-actions-trigger', 'aria-label': `Actions pour ${subject}`,
    'aria-expanded': 'false', 'aria-haspopup': 'menu', 'aria-controls': id, ...(options.id ? { id: options.id } : {}),
  }, [triggerLabel, badge]);
  if (!buttons.length) {
    trigger.disabled = true;
    trigger.setAttribute('title', 'Aucune action disponible');
  }
  const panel = h('div', { class: 'row-actions-panel', id, role: 'menu', 'aria-label': `Actions pour ${subject}` });
  panel.hidden = true;
  const owner = h('span', { class: 'row-actions' }, [trigger, description, panel]);
  let timer = null;
  let openedByHover = false;
  let opening = false;
  let suppressHover = false;
  let hoveredButton = null;
  let focusedButton = null;
  let pointerWithin = false;
  const actionLabels = new Map();
  const updateLabel = () => {
    const active = hoveredButton || focusedButton;
    triggerLabel.textContent = actionLabels.get(active) || 'Actions';
    buttons.forEach((button) => button.setAttribute('data-active', String(button === active)));
  };
  const resetSelection = () => { hoveredButton = null; focusedButton = null; updateLabel(); };
  const cancelClose = () => { if (timer !== null) window.clearTimeout(timer); timer = null; };
  const close = (restore = false) => {
    cancelClose();
    if (closeOpenActions !== close) return;
    closeOpenActions = null;
    openedByHover = false;
    hoveredButton = null;
    focusedButton = null;
    updateLabel();
    panel.hidden = true;
    owner.appendChild(trigger);
    owner.appendChild(panel);
    owner.style.width = '';
    owner.style.height = '';
    trigger.style.left = '';
    trigger.style.top = '';
    trigger.style.width = '';
    trigger.className = 'row-actions-trigger';
    trigger.setAttribute('aria-expanded', 'false');
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('keydown', keyboard, true);
    window.removeEventListener('scroll', scrolled, true);
    window.removeEventListener('resize', scrolled);
    window.removeEventListener('pointermove', trackPointer, true);
    pointerWithin = false;
    if (restore) {
      suppressHover = true;
      window.setTimeout(() => { suppressHover = false; }, 300);
      trigger.focus();
    }
    resetSelection();
  };
  const outside = (event) => { if (!panel.contains(event.target) && !trigger.contains(event.target)) close(); };
  const keyboard = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
      const available = buttons.filter((button) => !button.disabled);
      if (!available.length) return;
      const index = available.indexOf(document.activeElement);
      const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1
        : index < 0 ? (forward ? 0 : available.length - 1)
          : (index + (forward ? 1 : -1) + available.length) % available.length;
      event.preventDefault();
      event.stopPropagation();
      openedByHover = false;
      available[next].focus();
      hoveredButton = null;
      focusedButton = available[next];
      updateLabel();
    }
  };
  const scrolled = (event) => {
    if (event.type !== 'resize' && (opening || panel.contains(event.target))) return;
    close(panel.contains(document.activeElement));
  };
  const scheduleClose = () => {
    if (timer !== null) return;
    timer = window.setTimeout(() => {
      timer = null;
      if (!pointerWithin && (openedByHover || (!panel.contains(document.activeElement) && document.activeElement !== trigger))) close();
    }, 250);
  };
  // Le déclencheur change de parent ET de position à l'ouverture. Les événements
  // enter/leave seuls peuvent donc arriver dans l'ordre inverse du transfert.
  // Garder l'union du bouton de ligne et du vrai disque, pas son ancien wrapper.
  const trackPointer = (event) => {
    if (event.pointerType === 'touch' || closeOpenActions !== close) return;
    const source = owner.getBoundingClientRect();
    const wheel = panel.getBoundingClientRect();
    const x = event.clientX, y = event.clientY;
    const inSource = x >= source.left && x <= source.right && y >= source.top && y <= source.bottom;
    const inWheel = panel.className.includes('is-compact')
      ? x >= wheel.left && x <= wheel.right && y >= wheel.top && y <= wheel.bottom
      : Math.hypot(x - wheel.left - wheel.width / 2, y - wheel.top - wheel.height / 2) <= wheel.width / 2;
    pointerWithin = inSource || inWheel;
    if (pointerWithin) cancelClose();
    else scheduleClose();
  };
  const leave = (event) => {
    if (event && Number.isFinite(event.clientX)) trackPointer(event);
    else { pointerWithin = false; scheduleClose(); }
  };
  const open = (focus = false) => {
    if (!buttons.length) return;
    if (closeOpenActions && closeOpenActions !== close) closeOpenActions();
    if (closeOpenActions !== close) {
      closeOpenActions = close;
      resetSelection();
      opening = true;
      window.setTimeout(() => { opening = false; }, 150);
      // Une boîte de dialogue modale forme sa propre couche interactive.
      (trigger.closest('dialog[open]') || appEl).appendChild(panel);
      panel.className = 'row-actions-panel';
      panel.style.left = '';
      panel.style.top = '';
      panel.style.width = '';
      panel.style.height = '';
      panel.hidden = false;
      const rect = trigger.getBoundingClientRect();
      const restoreTriggerFocus = document.activeElement === trigger;
      const width = 156;
      const height = width;
      const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
      const compact = () => {
        const margin = 8;
        const gap = 6;
        const menuWidth = Math.max(0, Math.min(360, window.innerWidth - margin * 2));
        panel.className = 'row-actions-panel is-compact';
        panel.style.width = `${menuWidth}px`;
        panel.style.height = 'auto';
        const naturalHeight = panel.scrollHeight;
        const above = Math.max(0, rect.top - gap - margin);
        const below = Math.max(0, window.innerHeight - rect.bottom - gap - margin);
        const desiredHeight = Math.min(naturalHeight, Math.max(0, window.innerHeight - margin * 2));
        const useBelow = below >= desiredHeight || below >= above;
        const availableHeight = useBelow ? below : above;
        const menuHeight = Math.min(desiredHeight, availableHeight);
        const top = useBelow ? rect.bottom + gap : rect.top - gap - menuHeight;
        const maxLeft = Math.max(margin, window.innerWidth - menuWidth - margin);
        panel.style.left = `${clamp(rect.right - menuWidth, margin, maxLeft)}px`;
        panel.style.top = `${clamp(top, margin, Math.max(margin, window.innerHeight - menuHeight - margin))}px`;
        panel.style.height = `${menuHeight}px`;
      };
      if (options.compact === true || width > window.innerWidth - 16 || height > window.innerHeight - 16 || buttons.length > 8) {
        compact();
      } else {
        const left = clamp(rect.left + rect.width / 2 - width / 2, 8, window.innerWidth - width - 8);
        const top = clamp(rect.top + rect.height / 2 - height / 2, 8, window.innerHeight - height - 8);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
        // Déplacer le vrai déclencheur dans la couche du menu sans déplacer sa ligne.
        owner.style.width = `${rect.width}px`;
        owner.style.height = `${rect.height}px`;
        trigger.className = 'row-actions-trigger is-centered';
        trigger.style.width = '72px';
        trigger.style.left = '50%';
        trigger.style.top = '50%';
        panel.appendChild(trigger);
        // Mesurer tous les vrais libellés avant interaction : aucun changement
        // de diamètre ni texte coupé pendant le passage d'un secteur à l'autre.
        const labelFits = [...actionLabels.values()].every((label) => {
          triggerLabel.textContent = label;
          return !(triggerLabel.scrollHeight > trigger.clientHeight - 12 || triggerLabel.scrollWidth > trigger.clientWidth - 12);
        });
        updateLabel();
        if (!labelFits) {
          owner.appendChild(trigger);
          trigger.className = 'row-actions-trigger';
          trigger.style.width = '';
          trigger.style.left = '';
          trigger.style.top = '';
          compact();
        }
        if (restoreTriggerFocus) trigger.focus({ preventScroll: true });
      }
      trigger.setAttribute('aria-expanded', 'true');
      window.addEventListener('pointerdown', outside, true);
      window.addEventListener('keydown', keyboard, true);
      window.addEventListener('scroll', scrolled, true);
      window.addEventListener('resize', scrolled);
      window.addEventListener('pointermove', trackPointer, true);
    }
    cancelClose();
    if (focus || panel.className.includes('is-compact')) buttons.find((button) => !button.disabled)?.focus({ preventScroll: true });
  };
  buttons.forEach((button, index) => {
    button.actionTrigger = trigger;
    button.setAttribute('role', 'menuitem');
    button.setAttribute('tabindex', '-1');
    const label = button.getAttribute('data-action-label') || button.textContent.trim() || button.getAttribute('title') || button.getAttribute('aria-label') || 'Action';
    actionLabels.set(button, label);
    if (!button.getAttribute('aria-label')) button.setAttribute('aria-label', label);
    if (!button.querySelector('svg')) {
      const glyph = icon(button.getAttribute('data-action-icon') || (label.toLowerCase().includes('copier') ? 'copy' : label.toLowerCase().includes('supprim') ? 'cross' : label.toLowerCase().includes('modifi') ? 'wrench' : 'ticket'), { size: 18 });
      glyph.setAttribute('aria-hidden', 'true');
      button.appendChild(glyph);
    }
    if (button.className === 'note-button') {
      trigger.setAttribute('aria-describedby', `${id}-notes`);
      button.updateActionCount = (count, summary) => {
        badge.hidden = !count;
        badge.textContent = count ? String(count) : '';
        description.textContent = summary;
      };
      button.updateActionCount(0, button.noteSummary);
    }
    const control = button.className === 'pr-copy-button' ? h('div', { class: 'pr-review-copy' }, button) : button;
    const slot = h('div', { class: `row-actions-slot row-actions-slot-${index}`, role: 'none' }, control);
    // Le même contour découpe le rendu ET le hit target natif du bouton.
    // Deux arcs opposés excluent réellement le moyeu (pas de rectangle superposé).
    const sweep = 360 / buttons.length;
    const start = -90 - sweep / 2 + index * sweep;
    slot.style.setProperty('--separator-angle', `${start}deg`);
    slot.style.setProperty('--separator-display', buttons.length > 1 ? 'block' : 'none');
    const points = [];
    const polar = (radius, angle) => {
      const radians = angle * Math.PI / 180;
      return `${50 + radius * Math.cos(radians)}% ${50 + radius * Math.sin(radians)}%`;
    };
    const steps = Math.ceil(sweep / 2);
    const gap = buttons.length > 1 ? 0.35 : 0;
    for (let step = 0; step <= steps; step++) points.push(polar(50, start + gap + (sweep - gap * 2) * step / steps));
    for (let step = steps; step >= 0; step--) points.push(polar(23.6, start + gap + (sweep - gap * 2) * step / steps));
    slot.style.setProperty('--sector-clip', `polygon(${points.join(',')})`);
    const middle = (start + sweep / 2) * Math.PI / 180;
    const badgeAngle = middle + Math.min(25, sweep / 3) * Math.PI / 180;
    slot.style.setProperty('--icon-x', `${50 + 38 * Math.cos(middle)}%`);
    slot.style.setProperty('--icon-y', `${50 + 38 * Math.sin(middle)}%`);
    slot.style.setProperty('--badge-x', `${50 + 38 * Math.cos(badgeAngle)}%`);
    slot.style.setProperty('--badge-y', `${50 + 38 * Math.sin(badgeAngle)}%`);
    button.addEventListener('pointerenter', (event) => {
      if (closeOpenActions === close && event.pointerType !== 'touch' && !button.disabled) { focusedButton = null; hoveredButton = button; updateLabel(); }
    });
    button.addEventListener('focus', () => {
      if (closeOpenActions === close) { hoveredButton = null; focusedButton = button; updateLabel(); }
    });
    button.addEventListener('pointerleave', () => { if (hoveredButton === button) hoveredButton = null; updateLabel(); });
    button.addEventListener('blur', () => { if (focusedButton === button) focusedButton = null; updateLabel(); });
    button.addEventListener('click', (event) => { event.stopPropagation(); close(panel.contains(document.activeElement)); });
    panel.appendChild(slot);
  });
  trigger.addEventListener('pointerenter', (event) => {
    cancelClose();
    pointerWithin = true;
    resetSelection();
    if (trigger.className.includes('is-centered') && buttons.includes(document.activeElement)) trigger.focus({ preventScroll: true });
    if (!suppressHover && event.pointerType !== 'touch' && closeOpenActions !== close) { openedByHover = true; open(); }
  });
  trigger.addEventListener('focus', resetSelection);
  trigger.addEventListener('pointerleave', leave);
  trigger.addEventListener('focusout', () => window.setTimeout(() => {
    if (!pointerWithin && !panel.contains(document.activeElement) && document.activeElement !== trigger) close();
  }, 0));
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    if (closeOpenActions === close && !openedByHover) close(true);
    else { openedByHover = false; open(event.detail === 0); }
  });
  panel.addEventListener('pointerenter', () => { pointerWithin = true; cancelClose(); });
  panel.addEventListener('pointerleave', leave);
  panel.addEventListener('pointermove', trackPointer);
  panel.addEventListener('pointerdown', (event) => {
    if (panel.classList.contains('is-compact') || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    const rect = panel.getBoundingClientRect();
    const radius = Math.min(rect.width, rect.height) / 2;
    if (Math.hypot(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2) > radius) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }, true);
  panel.addEventListener('click', (event) => event.stopPropagation());
  panel.addEventListener('focusout', () => window.setTimeout(() => {
    if (!pointerWithin && !panel.contains(document.activeElement) && document.activeElement !== trigger) close();
  }, 0));
  return owner;
}

function renderRackRow(item, contextOnly = false, toggle = null, group = { item, children: [] }, showRepositories = false, isSubtask = false) {
  const flag = itemFlag(item.changedDate);
  const title = `${item.title}${contextOnly ? ' (parent)' : ''}`;
  const versions = workItemVersions(group);
  const titleLabel = h('span', { class: 'work-item-title-label' }, title);
  const titleLink = !isSubtask
    ? h('button', {
      type: 'button', class: 'work-item-title-link', 'aria-label': `Analyse de #${item.id} : ${title}`,
      onclick: () => openAnalysis(item.id),
      onpointerenter: () => { prefetchAnalysis(item.id); },
      onfocus: () => { prefetchAnalysis(item.id); },
    }, titleLabel)
    : titleLabel;
  const idLink = item.url
    ? h('a', {
      href: item.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Ouvrir #${item.id} dans Azure DevOps`,
      ...workItemReadHandlers(versions),
    }, `#${item.id}`)
    : document.createTextNode(`#${item.id}`);
  const indicator = h('span', { class: 'work-item-unread', role: 'img' });
  notificationIndicators.push(() => {
    const reason = workItemNotice(versions);
    indicator.hidden = !reason;
    indicator.setAttribute('aria-label', reason);
    indicator.setAttribute('title', reason);
  });
  const effortIndicator = h('span', { class: 'effort-alert', role: 'img' });
  effortIndicators.push(() => {
    const alerts = effortAlerts(group);
    effortIndicator.hidden = !alerts.length;
    const actionable = alerts.filter((alert) => alert.reason !== 'unknown');
    effortIndicator.textContent = alerts.length > 1 ? `${alerts.length} sous-tâches à vérifier`
      : actionable[0]?.reason === 'missing' ? 'Heures manquantes'
      : actionable[0]?.reason === 'stale' ? 'Heures à actualiser' : 'Suivi indisponible';
    effortIndicator.setAttribute('title', effortAlertText(alerts));
    effortIndicator.setAttribute('aria-label', effortAlertText(alerts));
    effortIndicator.className = alerts.some((alert) => alert.reason !== 'unknown') ? 'effort-alert' : 'effort-alert unknown';
  });
  const workload = showRepositories && !isSubtask ? detectWorkload(item.title) : null;
  const note = renderNoteButton('workitem', item);
  const linkedPrs = h('button', {
    type: 'button', 'data-action-label': 'PR liées', 'data-action-icon': 'pull',
    'aria-label': `PR liées à l’élément #${item.id}`,
    onclick: () => openLinkedPullRequests(item, linkedPrs.actionTrigger),
  }, 'PR liées');
  const creator = showRepositories && !isSubtask && item.type ? renderSubtaskCreator(item) : null;
  const titleLine = toggle ? h('span', { class: 'work-item-title-line' }, [titleLink, toggle]) : titleLink;
  
  // Créer l'élément de la dernière note (sera rempli asynchronement)
  const lastNoteSpan = h('span', { class: 'work-item-last-note' });
  lastNoteSpan.hidden = true;
  
  // Charger la note de façon asynchrone (retardée via Promise pour après le rendu et le chargement des comptages)
  Promise.resolve().then(async () => {
    const note = await loadLastNoteForWorkItem(item.id);
    if (note && note.text) {
      lastNoteSpan.textContent = note.text;
      lastNoteSpan.hidden = false;
    } else {
      lastNoteSpan.hidden = true;
    }
  });
  
  // Ajouter un indicateur de mise à jour quand les notes changent
  noteIndicators.push(() => {
    lastNoteCache.delete(item.id); // Invalider le cache
    Promise.resolve().then(async () => {
      const note = await loadLastNoteForWorkItem(item.id);
      if (note && note.text) {
        lastNoteSpan.textContent = note.text;
        lastNoteSpan.hidden = false;
      } else {
        lastNoteSpan.hidden = true;
      }
    });
  });
  
  const row = strip({
    clipFlag: flag === 'quiet' ? null : flag,
    href: null,
    cells: [
      h('span', { class: 'c-id' }, [idLink, indicator]),
      h('span', { class: 'c-title' }, [h('div', { class: 'work-item-title-wrapper' }, [titleLine, effortIndicator, lastNoteSpan])]),
      ...(showRepositories ? [renderRepositoryCell(item)] : []),
      ...(showRepositories ? [h('span', { class: 'c-analyst', title: 'Créateur de l’élément dans Azure DevOps' }, item.createdBy || 'Indisponible')] : []),
      ...(showRepositories ? [h('span', { class: 'c-workload', ...(!isSubtask ? { title: 'Suggestion basée uniquement sur le titre' } : {}) },
        isSubtask ? '' : workload ? WORKLOAD_LABELS[workload] : 'Non déterminé')] : []),
      h('span', { class: 'c-state' }, item.state),
      ...(showRepositories ? [h('span', { class: 'c-investigation' }, isInvestigableType(item.type) ? renderInvestigationControl(item) : '')] : []),
      ...(showRepositories ? renderTimeCells(group, isSubtask) : []),
      h('span', { class: 'c-actions' }, [renderRowActions(`#${item.id}`, [
        ...(creator ? [creator.button] : []), note, linkedPrs,
        ...(showRepositories && !isSubtask ? renderRepositoryActions(item) : []),
      ]), ...(creator ? [creator.dialog] : [])]),
    ],
  });
  row.setAttribute('role', 'row');
  row.children[0].setAttribute('aria-hidden', 'true');
  row.children[1].setAttribute('role', 'presentation');
  for (const cell of row.children[1].children) cell.setAttribute('role', 'cell');
  return row;
}

let linkedPrDialog = null;
function openLinkedPullRequests(item, opener) {
  if (linkedPrDialog?.open) linkedPrDialog.close();
  closeOpenActions?.();
  const revision = state.azureConnectionRevision;
  const account = state.azure?.accountKey;
  let request = 0;
  const dialog = h('dialog', { class: 'implementation-dialog linked-pr-dialog', 'aria-labelledby': 'linked-pr-heading' });
  linkedPrDialog = dialog;
  const content = h('div', { class: 'linked-pr-content', 'aria-live': 'polite' });
  const close = h('button', { type: 'button', onclick: () => dialog.close() }, 'Fermer');
  const current = (generation) => dialog.open && linkedPrDialog === dialog && generation === request
    && revision === state.azureConnectionRevision && account === state.azure?.accountKey;
  const load = async () => {
    const generation = ++request;
    if (content.contains(document.activeElement)) close.focus();
    content.innerHTML = '';
    content.appendChild(h('p', { role: 'status' }, 'Chargement des PR liées…'));
    try {
      const data = await api(`/api/azure-devops/workitems/${item.id}/pullrequests?revision=${encodeURIComponent(revision ?? '')}`);
      if (!current(generation)) return;
      if (data.azureConnectionRevision !== revision || !Array.isArray(data.pullRequests)) throw new Error('Réponse inattendue.');
      content.innerHTML = '';
      if (!data.pullRequests.length) {
        content.appendChild(h('p', { role: 'status' }, 'Aucune PR liée à cet élément.'));
        return;
      }
      const list = h('ul', { class: 'linked-pr-list' });
      const statuses = new Map([['active', 'Active'], ['completed', 'Terminée'], ['abandoned', 'Abandonnée']]);
      for (const pr of data.pullRequests) {
        const status = statuses.get(pr.status) || (pr.status ? `Inconnu (${pr.status})` : 'Indisponible');
        const link = h('a', { href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, `!${pr.id} · ${pr.title}`);
        list.appendChild(h('li', {}, [link, h('p', { class: 'muted' }, `${pr.project || 'Projet indisponible'} · ${pr.repository || 'Dépôt indisponible'} · ${status}`)]));
      }
      content.appendChild(list);
    } catch (error) {
      if (!current(generation)) return;
      content.innerHTML = '';
      content.appendChild(h('p', { class: 'error', role: 'alert' }, `Impossible de charger les PR liées : ${error.message}`));
      content.appendChild(h('button', { type: 'button', onclick: load }, 'Réessayer'));
    }
  };
  dialog.appendChild(h('h2', { id: 'linked-pr-heading' }, `PR liées · #${item.id}`));
  dialog.appendChild(h('p', { class: 'muted linked-pr-item-title' }, item.title));
  dialog.appendChild(content);
  dialog.appendChild(close);
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const controls = [...dialog.querySelectorAll('a[href], button:not([disabled])')];
    if (!controls.length) return;
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  dialog.addEventListener('close', () => {
    request++;
    if (linkedPrDialog === dialog) linkedPrDialog = null;
    dialog.remove();
    opener?.focus();
  });
  appEl.appendChild(dialog);
  dialog.showModal();
  close.focus();
  void load();
}

let pullRequestCompletionDialog = null;

function uncertainPullRequestCompletionKey(id, revision) {
  return `${revision}:${id}`;
}

function isPullRequestCompletionUncertain(id, revision) {
  const key = uncertainPullRequestCompletionKey(id, revision);
  if (uncertainPullRequestCompletions.has(key)) return true;
  try {
    const stored = JSON.parse(sessionStorage.getItem(UNCERTAIN_PULL_REQUESTS_KEY) ?? '[]');
    if (Array.isArray(stored) && stored.includes(key)) {
      uncertainPullRequestCompletions.add(key);
      return true;
    }
  } catch (storageError) {
    console.warn('Impossible de lire le statut incertain des fusions.', storageError);
  }
  return false;
}

function markPullRequestCompletionUncertain(id, revision) {
  const key = uncertainPullRequestCompletionKey(id, revision);
  uncertainPullRequestCompletions.add(key);
  try {
    sessionStorage.setItem(UNCERTAIN_PULL_REQUESTS_KEY, JSON.stringify([...uncertainPullRequestCompletions].slice(-100)));
  } catch (storageError) {
    console.warn('Impossible de mémoriser le statut incertain de la fusion.', storageError);
  }
}

function clearPullRequestCompletionUncertain(id, revision) {
  const key = uncertainPullRequestCompletionKey(id, revision);
  uncertainPullRequestCompletions.delete(key);
  try {
    const stored = JSON.parse(sessionStorage.getItem(UNCERTAIN_PULL_REQUESTS_KEY) ?? '[]');
    if (Array.isArray(stored)) sessionStorage.setItem(UNCERTAIN_PULL_REQUESTS_KEY, JSON.stringify(stored.filter((entry) => entry !== key)));
  } catch (storageError) {
    console.warn('Impossible d’effacer le statut incertain de la fusion.', storageError);
  }
}

function pullRequestAzureLink(pr, label) {
  const url = analysisUrl(pr.url);
  return url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label) : null;
}

function renderPullRequestCompletionButton(pr) {
  const uncertain = isPullRequestCompletionUncertain(pr.id, state.azureConnectionRevision);
  const label = uncertain ? 'Vérifier avant nouvel essai' : 'Compléter la PR…';
  return h('button', {
    type: 'button',
    class: 'pr-complete-action',
    'data-action-icon': 'merge',
    'aria-label': `${label} !${pr.id}`,
    title: uncertain ? 'Vérifie l’état dans Azure DevOps avant une nouvelle tentative' : 'Préparer la fusion de cette PR',
    onclick: (event) => openPullRequestCompletion(pr, event.currentTarget),
  }, label);
}

function openPullRequestCompletion(pr, opener) {
  if (!Number.isSafeInteger(pr.id)) return;
  if (pullRequestCompletionDialog?.open) pullRequestCompletionDialog.close();
  closeOpenActions?.();

  const revision = state.azureConnectionRevision;
  let requestSequence = 0;
  let busy = false;
  let prepared = null;
  const dialog = h('dialog', {
    class: 'implementation-dialog pr-completion-dialog',
    'aria-labelledby': `pr-completion-heading-${pr.id}`,
    'aria-describedby': `pr-completion-copy-${pr.id}`,
  });
  pullRequestCompletionDialog = dialog;

  const details = h('div', { class: 'pr-completion-details', 'aria-live': 'polite' });
  const error = h('p', { class: 'error', role: 'alert' });
  error.hidden = true;
  const status = h('p', { class: 'pr-completion-status', role: 'status', 'aria-live': 'polite' });
  status.hidden = true;
  const verificationCheckbox = h('input', {
    type: 'checkbox',
    'aria-label': 'J’ai vérifié dans Azure DevOps que la PR n’est ni fusionnée ni en cours de fusion',
  });
  verificationCheckbox.checked = false;
  const verificationButton = h('button', { type: 'button', disabled: '' }, 'J’ai vérifié : recharger les détails');
  verificationButton.disabled = true;
  const verificationLink = pullRequestAzureLink(pr, 'Ouvrir cette PR dans Azure DevOps');
  const verification = h('section', { class: 'pr-completion-verification', 'aria-label': 'Vérification requise' }, [
    h('p', {}, 'Vérifie l’état directement dans Azure DevOps avant toute nouvelle tentative.'),
    ...(verificationLink ? [verificationLink] : []),
    h('label', { class: 'pr-completion-option' }, [
      verificationCheckbox,
      h('span', {}, 'J’ai vérifié que la PR n’est ni fusionnée ni en cours de fusion.'),
    ]),
    verificationButton,
  ]);
  verification.hidden = true;
  const deleteBranch = h('input', { type: 'checkbox', 'aria-describedby': `pr-completion-copy-${pr.id}` });
  deleteBranch.checked = false;
  deleteBranch.disabled = true;
  const deleteBranchLabel = h('label', { class: 'pr-completion-option' }, [
    deleteBranch,
    h('span', {}, 'Supprimer la branche source après la fusion'),
  ]);
  const retry = h('button', { type: 'button', onclick: () => { void prepare(); } }, 'Recharger les détails');
  retry.hidden = true;
  const submit = h('button', { type: 'button', class: 'primary', onclick: () => { void complete(); } }, 'Confirmer la fusion squash');
  submit.disabled = true;
  const close = h('button', { type: 'button', onclick: () => dialog.close() }, 'Annuler');
  const actions = h('div', { class: 'pr-completion-actions' }, [retry, close, submit]);

  dialog.appendChild(h('h2', { id: `pr-completion-heading-${pr.id}` }, `Confirmer la fusion · PR !${pr.id}`));
  dialog.appendChild(h('p', { id: `pr-completion-copy-${pr.id}`, class: 'muted' },
    'Vérifie les détails avant de confirmer. Azure DevOps conserve l’application de ses politiques et permissions.'));
  dialog.appendChild(details);
  dialog.appendChild(h('p', { class: 'pr-completion-strategy' }, 'Stratégie de fusion : squash (obligatoire).'));
  dialog.appendChild(deleteBranchLabel);
  dialog.appendChild(error);
  dialog.appendChild(status);
  dialog.appendChild(verification);
  dialog.appendChild(actions);

  const active = () => dialog.open && pullRequestCompletionDialog === dialog;
  const showError = (message, canRetry = true) => {
    error.textContent = message;
    error.hidden = false;
    retry.hidden = !canRetry;
    submit.disabled = true;
  };
  const requireAzureVerification = (message) => {
    markPullRequestCompletionUncertain(pr.id, revision);
    status.textContent = message;
    status.hidden = false;
    verification.hidden = false;
    verificationCheckbox.checked = false;
    verificationButton.disabled = true;
    retry.hidden = true;
    submit.disabled = true;
    deleteBranch.disabled = true;
  };
  const field = (label, value) => h('div', { class: 'pr-completion-detail' }, [
    h('dt', {}, label),
    h('dd', {}, value),
  ]);

  async function prepare() {
    if (busy || !active()) return;
    const generation = ++requestSequence;
    prepared = null;
    submit.disabled = true;
    deleteBranch.checked = false;
    deleteBranch.disabled = true;
    error.hidden = true;
    status.hidden = true;
    retry.hidden = true;
    details.innerHTML = '';
    details.appendChild(h('p', { role: 'status' }, 'Chargement des détails de la PR…'));
    if (typeof revision !== 'string') {
      details.innerHTML = '';
      showError('La connexion Azure DevOps est inconnue. Actualise les PR avant de recommencer.', false);
      return;
    }

    try {
      const data = await api(`/api/azure/pull-requests/${encodeURIComponent(pr.id)}/prepare`, {
        method: 'POST',
        body: { azureConnectionRevision: revision },
      });
      if (!active() || generation !== requestSequence) return;
      if (revision !== state.azureConnectionRevision || data.azureConnectionRevision !== revision) {
        details.innerHTML = '';
        showError('La connexion Azure DevOps a changé. Ferme cette fenêtre, actualise les PR et recommence.', false);
        return;
      }
      const item = data.pullRequest;
      if (!item || item.id !== pr.id || typeof item.title !== 'string'
        || typeof item.sourceRefName !== 'string' || !item.sourceRefName
        || typeof item.targetRefName !== 'string' || !item.targetRefName
        || typeof item.sourceCommit !== 'string' || !item.sourceCommit) {
        throw new Error('Les détails de la PR reçus sont incomplets.');
      }
      prepared = item;
      details.innerHTML = '';
      details.appendChild(h('dl', {}, [
        field('Titre', item.title),
        field('Branche source', h('code', {}, item.sourceRefName)),
        field('Branche cible', h('code', {}, item.targetRefName)),
      ]));
      deleteBranch.disabled = false;
      submit.disabled = false;
    } catch (requestError) {
      if (!active() || generation !== requestSequence) return;
      details.innerHTML = '';
      showError(`Impossible de préparer la fusion : ${requestError.message}`);
    }
  }

  verificationCheckbox.addEventListener('change', () => {
    verificationButton.disabled = !verificationCheckbox.checked;
  });
  verificationButton.addEventListener('click', () => {
    if (!verificationCheckbox.checked || busy || !active()) return;
    clearPullRequestCompletionUncertain(pr.id, revision);
    verification.hidden = true;
    status.hidden = true;
    void prepare();
  });

  async function complete() {
    if (busy || !active() || !prepared || submit.disabled) return;
    if (revision !== state.azureConnectionRevision) {
      showError('La connexion Azure DevOps a changé. Actualise les PR avant de confirmer.', false);
      return;
    }
    busy = true;
    const generation = ++requestSequence;
    submit.disabled = true;
    close.disabled = true;
    retry.hidden = true;
    deleteBranch.disabled = true;
    submit.textContent = 'Envoi en cours…';
    dialog.setAttribute('aria-busy', 'true');
    error.hidden = true;
    status.hidden = true;
    try {
      const result = await api(`/api/azure/pull-requests/${encodeURIComponent(pr.id)}/complete`, {
        method: 'POST',
        body: {
          azureConnectionRevision: revision,
          sourceCommit: prepared.sourceCommit,
          sourceRefName: prepared.sourceRefName,
          targetRefName: prepared.targetRefName,
          deleteSourceBranch: deleteBranch.checked,
        },
      });
      if (!active() || generation !== requestSequence) return;
      if (revision !== state.azureConnectionRevision || result.azureConnectionRevision !== revision) {
        showError('La connexion a changé; le résultat ne peut pas être confirmé.', false);
        requireAzureVerification('Le résultat est incertain. Vérifie la PR dans Azure DevOps avant toute nouvelle tentative.');
        return;
      }
      if (result.status !== 'completed' && result.status !== 'pending') {
        showError('Résultat de fusion invalide.', false);
        requireAzureVerification('Le résultat est incertain. Vérifie la PR dans Azure DevOps avant toute nouvelle tentative.');
        return;
      }
      if (result.status === 'completed') {
        showToast(`La PR !${pr.id} est fusionnée.`);
      } else {
        markPullRequestCompletionUncertain(pr.id, revision);
        showToast(
          `La demande de fusion de la PR !${pr.id} est peut-être en cours. Vérifie son état dans Azure DevOps avant toute nouvelle tentative.`,
          'pending',
          verificationLink,
        );
      }
      dialog.close();
      void refreshAzure();
    } catch (requestError) {
      if (!active() || generation !== requestSequence) return;
      showError(`Impossible de confirmer le résultat de la demande : ${requestError.message}`, false);
      requireAzureVerification('Le résultat peut être incertain. Vérifie la PR dans Azure DevOps avant toute nouvelle tentative.');
    } finally {
      if (active() && generation === requestSequence) {
        busy = false;
        submit.textContent = 'Confirmer la fusion squash';
        close.disabled = false;
        dialog.setAttribute('aria-busy', 'false');
      }
    }
  }

  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    requestSequence++;
    if (pullRequestCompletionDialog === dialog) pullRequestCompletionDialog = null;
    dialog.remove();
    opener?.focus();
  });
  appEl.appendChild(dialog);
  dialog.showModal();
  close.focus();
  if (isPullRequestCompletionUncertain(pr.id, revision)) {
    requireAzureVerification('Une demande précédente a un résultat incertain. Vérifie son état dans Azure DevOps.');
  } else {
    void prepare();
  }
}

function renderSubtaskCreator(item) {
  const dialog = h('dialog', { class: 'implementation-dialog subtask-dialog', 'aria-labelledby': `subtask-heading-${item.id}` });
  const title = h('input', { type: 'text', maxlength: '255', required: '', autocomplete: 'off', 'aria-label': 'Titre de la sous-tâche' });
  const estimate = h('input', { type: 'text', inputmode: 'decimal', id: `subtask-estimate-${item.id}` });
  const assigned = h('input', { type: 'checkbox' });
  assigned.checked = true;
  const notice = h('p', { class: 'error', role: 'alert' });
  notice.hidden = true;
  const result = h('p', { role: 'status' });
  result.hidden = true;
  const submit = h('button', { type: 'button', class: 'primary' }, 'Créer la sous-tâche');
  let busy = false;
  let created = false;
  const close = h('button', { type: 'button', onclick: () => {
    if (busy) return;
    dialog.close();
    if (created) void refreshAzure();
  } }, 'Annuler');
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
    else if (created) void refreshAzure();
  });
  dialog.appendChild(h('h2', { id: `subtask-heading-${item.id}` }, `Nouvelle sous-tâche · #${item.id}`));
  dialog.appendChild(h('p', { class: 'muted' }, item.title));
  dialog.appendChild(h('label', { class: 'implementation-image' }, [h('span', {}, 'Titre'), title]));
  dialog.appendChild(h('label', { class: 'implementation-image subtask-estimate', for: `subtask-estimate-${item.id}` }, [h('span', {}, 'Estimation initiale (h) · facultatif'), estimate]));
  dialog.appendChild(h('label', { class: 'implementation-choice' }, [assigned, 'Me l’assigner']));
  dialog.appendChild(h('p', { class: 'muted' }, 'Si tu saisis une estimation, le restant sera initialisé à cette valeur et le temps complété à 0 h dans Azure DevOps.'));
  dialog.appendChild(h('p', { class: 'muted' }, 'La sous-tâche reprend le secteur et l’itération du parent. Si elle ne t’est pas assignée, elle ne figurera pas dans ta liste personnelle.'));
  dialog.appendChild(notice);
  dialog.appendChild(result);
  dialog.appendChild(h('div', { class: 'row' }, [submit, close]));
  submit.addEventListener('click', async () => {
    if (busy || created) return;
    const value = title.value.trim();
    if (!value) { notice.textContent = 'Saisis un titre.'; notice.hidden = false; title.focus(); return; }
    let originalEstimate;
    try { originalEstimate = parseHours(estimate); }
    catch (error) { notice.textContent = error.message; notice.hidden = false; estimate.focus(); return; }
    busy = true;
    submit.disabled = true;
    close.disabled = true;
    for (const input of [title, estimate, assigned]) input.disabled = true;
    notice.hidden = true;
    try {
      const data = await api(`/api/azure-devops/workitems/${item.id}/subtasks`, {
        method: 'POST', body: { title: value, assignToMe: assigned.checked, ...(originalEstimate !== null ? { originalEstimate } : {}), azureConnectionRevision: state.azureConnectionRevision },
      });
      if (data.azureConnectionRevision !== state.azureConnectionRevision || !Number.isSafeInteger(data.subtask?.id) || data.subtask.id <= 0) {
        throw new Error('Réponse de création invalide. Vérifie le parent dans Azure DevOps avant de réessayer.');
      }
      created = true;
      title.disabled = true;
      estimate.disabled = true;
      assigned.disabled = true;
      submit.hidden = true;
      close.textContent = 'Fermer et actualiser';
      result.appendChild(document.createTextNode('Sous-tâche créée : '));
      result.appendChild(h('a', { href: `https://fstq.visualstudio.com/${encodeURIComponent(item.project)}/_workitems/edit/${data.subtask.id}`, target: '_blank', rel: 'noopener noreferrer' }, `#${data.subtask.id}`));
      if (assigned.checked && data.subtask.assignmentConfirmed !== true) {
        result.appendChild(document.createTextNode(' L’assignation à ton compte n’a pas été confirmée : vérifie-la dans Azure DevOps.'));
      }
      result.hidden = false;
    } catch (error) {
      notice.textContent = error.status === 404
        ? 'La création de sous-tâches n’est pas disponible sur ce serveur. Redémarre Dragon Board, puis réessaie.'
        : error instanceof TypeError
          ? 'La réponse est indisponible : la sous-tâche a peut-être été créée. Vérifie le parent dans Azure DevOps avant de réessayer.'
          : error.message;
      notice.hidden = false;
    } finally {
      busy = false;
      submit.disabled = false;
      close.disabled = false;
      if (!created) for (const input of [title, estimate, assigned]) input.disabled = false;
    }
  });
  const open = h('button', { type: 'button', class: 'work-item-toggle', 'data-action-icon': 'subtaskAdd', 'aria-label': `Créer une sous-tâche pour #${item.id}`,
    onclick: () => { dialog.showModal(); title.focus(); },
  }, 'Ajouter une sous-tâche');
  dialog.addEventListener('close', () => open.actionTrigger?.focus());
  return { button: open, dialog };
}

function parseHours(input) {
  const text = input.value.trim().replace(',', '.');
  if (!text) return null;
  if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(Number(text))) throw new Error('Entre un nombre positif ou zéro, ou laisse le champ vide.');
  return Number(text);
}

function timeKey(id) {
  const account = state.azure?.accountKey;
  return account ? `nexus-fondftq:work-time:${encodeURIComponent(account)}:${id}` : null;
}

function readWorkTime(id) {
  const key = timeKey(id);
  if (!key) throw new Error('Connecte Azure DevOps pour enregistrer les heures.');
  const raw = localStorage.getItem(key);
  if (!raw) return { estimated: null, spent: null };
  const value = JSON.parse(raw);
  if (!value || ['estimated', 'spent'].some((field) => value[field] !== null && (typeof value[field] !== 'number' || !Number.isFinite(value[field]) || value[field] < 0))) {
    throw new Error('Les heures enregistrées sont invalides.');
  }
  return value;
}

function workTimeTotals(node, isSubtask = false) {
  const own = isSubtask ? { estimated: null, spent: null } : readWorkTime(node.item.id);
  const effort = isSubtask ? node.item.effort : null;
  const children = node.children.map((child) => workTimeTotals(child, true));
  const hasChildEstimate = children.some((child) => child.hasEstimate);
  const ai = estimateTracking?.estimates[node.item.id];
  const ownEstimate = effort?.originalEstimate != null ? { minimum: effort.originalEstimate, maximum: effort.originalEstimate, source: 'Azure DevOps' }
    : !isSubtask && own.estimated !== null ? { minimum: own.estimated, maximum: own.estimated, source: 'local antérieur' }
    : ai ? { ...ai, source: 'Copilot' } : null;
  const childEstimates = children.filter((child) => child.hasEstimate);
  const estimates = [...childEstimates, ...(ownEstimate && (ownEstimate.source !== 'Copilot' || !hasChildEstimate) ? [ownEstimate] : [])];
  const ownSpent = isSubtask ? effort?.completed ?? null : own.spent;
  const ownRemaining = isSubtask ? effort?.remaining ?? null : null;
  return {
    ownEstimate,
    childrenEstimate: childEstimates.length ? {
      minimum: childEstimates.reduce((sum, entry) => sum + entry.minimum, 0),
      maximum: childEstimates.reduce((sum, entry) => sum + entry.maximum, 0),
      source: [...new Set(childEstimates.map((entry) => entry.source))].join(' + '),
    } : null,
    hasEstimate: estimates.length > 0,
    minimum: estimates.reduce((sum, entry) => sum + entry.minimum, 0),
    maximum: estimates.reduce((sum, entry) => sum + entry.maximum, 0),
    source: [...new Set(estimates.map((entry) => entry.source))].join(' + '),
    hasSpent: ownSpent !== null || children.some((child) => child.hasSpent),
    spent: (ownSpent ?? 0) + children.reduce((sum, child) => sum + child.spent, 0),
    hasRemaining: ownRemaining !== null || children.some((child) => child.hasRemaining),
    remaining: (ownRemaining ?? 0) + children.reduce((sum, child) => sum + child.remaining, 0),
    hasLocalSpent: (!isSubtask && own.spent !== null) || children.some((child) => child.hasLocalSpent),
    incomplete: (isSubtask && !effort) || children.some((child) => child.incomplete),
  };
}

function renderTimeCells(group, isSubtask = false) {
  const estimate = h('span', { class: 'c-estimate time-value' });
  const childrenEstimate = h('span', { class: 'c-subtask-estimate time-value' });
  const remaining = h('span', { class: 'c-remaining time-value' });
  const spent = h('span', { class: 'c-spent time-value' });
  const error = h('p', { class: 'error', role: 'alert' });
  const saved = h('span', { class: 'repository-source', role: 'status' });
  const effort = group.item.effort;
  const draftKey = `${state.azure?.accountKey}:${group.item.id}`;
  let draft = isSubtask ? effortDrafts.get(draftKey) : null;
  let baseline = draft?.baseline ?? (effort ? { ...effort } : null);
  const estimatedInput = h('input', { type: 'text', inputmode: 'decimal', id: `estimate-${group.item.id}`, oninput: rememberDraft });
  const remainingInput = h('input', { type: 'text', inputmode: 'decimal', id: `remaining-${group.item.id}`, oninput: rememberDraft });
  const spentInput = h('input', { type: 'text', inputmode: 'decimal', id: `spent-${group.item.id}`, oninput: rememberDraft });
  function rememberDraft() {
    if (!baseline) return;
    draft = { baseline, estimated: estimatedInput.value, remaining: remainingInput.value, spent: spentInput.value };
    effortDrafts.set(draftKey, draft);
  }
  let legacy = null;
  try {
    legacy = readWorkTime(group.item.id);
    estimatedInput.value = draft?.estimated ?? (effort?.originalEstimate == null ? '' : String(effort.originalEstimate));
    remainingInput.value = draft?.remaining ?? (effort?.remaining == null ? '' : String(effort.remaining));
    spentInput.value = draft?.spent ?? (effort?.completed == null ? '' : String(effort.completed));
  } catch (problem) {
    error.textContent = `Anciennes heures locales indisponibles : ${problem.message}`;
  }
  const save = h('button', { type: 'submit' }, 'Enregistrer');
  save.disabled = !effort || baseline?.revision !== effort.revision;
  if (effort && baseline?.revision !== effort.revision) error.textContent = 'La sous-tâche a changé dans Azure. Recharge les valeurs avant de sauvegarder.';
  let saving = false;
  const editor = h('details', { class: 'time-editor', ...(draft ? { open: '' } : {}) }, [
    h('summary', {}, 'Modifier les heures Azure'),
    h('form', { onsubmit: async (event) => {
      event.preventDefault();
      if (saving || !effort || !baseline || baseline.revision !== effort.revision) return;
      try {
        const values = { originalEstimate: parseHours(estimatedInput), remaining: parseHours(remainingInput), completed: parseHours(spentInput) };
        const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== baseline[key]));
        if (!Object.keys(changes).length) {
          error.textContent = 'Aucune modification à enregistrer.';
          return;
        }
        saving = true;
        save.disabled = true;
        for (const input of [estimatedInput, remainingInput, spentInput]) input.disabled = true;
        error.textContent = '';
        saved.textContent = '';
        const revision = state.azureConnectionRevision;
        const result = await api(`/api/azure-devops/workitems/${group.item.id}/effort`, {
          method: 'POST', body: { azureConnectionRevision: revision, revision: baseline.revision, changes },
        });
        if (result.azureConnectionRevision !== revision || state.azureConnectionRevision !== revision
          || !result.effort || !Number.isSafeInteger(result.effort.revision) || result.effort.revision <= 0
          || !['originalEstimate', 'remaining', 'completed'].every((key) => result.effort[key] === null || (typeof result.effort[key] === 'number' && Number.isFinite(result.effort[key]) && result.effort[key] >= 0))) {
          throw new Error('Réponse Azure invalide ou connexion modifiée. Actualise pour vérifier les valeurs.');
        }
        Object.assign(effort, result.effort);
        effort.updatedAt = result.effort.updatedAt ?? null;
        effortDrafts.delete(draftKey);
        draft = null;
        baseline = { ...result.effort };
        const currentItem = state.azure?.workItems?.find((item) => item.id === group.item.id);
        if (currentItem && (!currentItem.effort || currentItem.effort.revision <= effort.revision)) currentItem.effort = effort;
        if (state.azure) saveAzureCache(state.azure);
        error.textContent = '';
        for (const update of timeIndicators) update();
        for (const update of effortIndicators) update();
        editor.open = false;
        saved.textContent = 'Enregistré dans Azure DevOps.';
      } catch (problem) {
        error.textContent = `Enregistrement impossible : ${problem.message}`;
      } finally {
        saving = false;
        save.disabled = !effort || baseline?.revision !== effort.revision;
        for (const input of [estimatedInput, remainingInput, spentInput]) input.disabled = !effort;
      }
    } }, [
      h('label', { for: `estimate-${group.item.id}` }, 'Original Estimate (h)'),
      estimatedInput,
      h('label', { for: `remaining-${group.item.id}` }, 'Remaining (h)'),
      remainingInput,
      h('label', { for: `spent-${group.item.id}` }, 'Completed (h)'),
      spentInput,
      h('p', { class: 'muted' }, 'Ces valeurs seront enregistrées dans Azure DevOps. Un champ vide efface sa valeur.'),
      save,
    ]),
    ...(effort ? [h('button', { type: 'button', onclick: () => {
      if (saving) return;
      effortDrafts.delete(draftKey);
      draft = null;
      baseline = { ...effort };
      estimatedInput.value = effort.originalEstimate == null ? '' : String(effort.originalEstimate);
      remainingInput.value = effort.remaining == null ? '' : String(effort.remaining);
      spentInput.value = effort.completed == null ? '' : String(effort.completed);
      save.disabled = false;
      error.textContent = '';
      saved.textContent = '';
    } }, 'Recharger les valeurs affichées')] : []),
    ...(!effort ? [h('p', { class: 'error' }, 'Heures Azure indisponibles. Actualise les tâches avant de modifier.')] : []),
    ...(isSubtask && legacy && (legacy.estimated !== null || legacy.spent !== null) ? [
      h('p', { class: 'muted' }, `Anciennes heures locales : estimation ${legacy.estimated ?? '—'} h, temps réel ${legacy.spent ?? '—'} h. Elles ne sont pas envoyées automatiquement.`),
      h('button', { type: 'button', onclick: () => {
        if (saving) return;
        if (legacy.estimated !== null) estimatedInput.value = String(legacy.estimated);
        if (legacy.spent !== null) spentInput.value = String(legacy.spent);
        rememberDraft();
      } }, 'Copier les anciennes heures dans le formulaire'),
    ] : []),
    error,
  ]);
  if (!effort) for (const input of [estimatedInput, remainingInput, spentInput]) input.disabled = true;
  timeIndicators.push(() => {
    try {
      const total = workTimeTotals(group, isSubtask);
      const format = (number) => number.toLocaleString('fr-CA', { maximumFractionDigits: 20 });
      const range = (value) => `${format(value.minimum)}${value.minimum === value.maximum ? '' : ` – ${format(value.maximum)}`} h`;
      const own = total.ownEstimate;
      const unavailable = isSubtask && !group.item.effort;
      estimate.textContent = own ? range(own) : unavailable ? 'Indisponible' : estimateTracking?.loading ? 'Chargement…' : estimateTracking?.error ? 'Indisponible' : '';
      estimate.appendChild(h('small', {
        class: !own && !unavailable && !estimateTracking?.loading && !estimateTracking?.error ? 'estimate-missing' : '',
      }, own ? own.source === 'Copilot' ? 'Estimé par Copilot' : own.source === 'Azure DevOps' ? 'Original Estimate · Azure' : 'Estimation locale antérieure' : unavailable ? 'Heures Azure indisponibles' : estimateTracking?.loading || estimateTracking?.error ? '' : 'Non estimé'));
      childrenEstimate.textContent = total.childrenEstimate ? range(total.childrenEstimate) : '';
      if (total.childrenEstimate) {
        if (total.childrenEstimate.source !== 'Azure DevOps' || total.incomplete) childrenEstimate.appendChild(h('small', {}, `${total.childrenEstimate.source}${total.incomplete ? ' · données incomplètes' : ''}`));
      } else {
        childrenEstimate.appendChild(h('small', {}, group.children.length ? total.incomplete ? 'Données Azure incomplètes' : 'Sous-tâches non estimées' : 'Sans sous-tâche'));
      }
      remaining.textContent = total.hasRemaining ? `${format(total.remaining)} h` : total.incomplete ? 'Indisponible' : '—';
      if (total.incomplete || (total.hasRemaining && group.children.length)) remaining.appendChild(h('small', {}, total.incomplete ? 'Données incomplètes' : 'Total sous-tâches'));
      spent.textContent = total.hasSpent ? `${format(total.spent)} h` : total.incomplete ? 'Indisponible' : '—';
      if (total.incomplete || total.hasLocalSpent || (total.hasSpent && group.children.length)) spent.appendChild(h('small', {}, total.incomplete ? 'Données incomplètes' : total.hasLocalSpent ? 'Inclut du temps local antérieur' : 'Total sous-tâches'));
    } catch (problem) {
      estimate.textContent = 'Indisponible';
      childrenEstimate.textContent = 'Indisponible';
      remaining.textContent = 'Indisponible';
      spent.textContent = 'Indisponible';
      error.textContent = `Heures indisponibles : ${problem.message}`;
    }
  });
  return [h('span', { class: 'c-time-estimate' }, [estimate, ...(isSubtask ? [editor, saved] : [error])]), childrenEstimate, remaining, spent];
}

function refreshEstimates(groups) {
  const ids = [];
  const collect = (node) => { ids.push(node.item.id); node.children.forEach(collect); };
  groups.forEach(collect);
  const account = state.azure?.accountKey;
  if (!account || !ids.length) return;
  const key = `${account}:${state.azureConnectionRevision}:${ids.join(',')}`;
  if (estimateTracking?.key === key) return;
  const tracking = { key, estimates: {}, error: '', loading: true };
  estimateTracking = tracking;
  Promise.all(Array.from({ length: Math.ceil(ids.length / 200) }, (_, index) =>
    api(`/api/copilot/estimates?ids=${ids.slice(index * 200, (index + 1) * 200).join(',')}`)))
    .then((results) => {
      if (estimateTracking !== tracking) return;
      for (const result of results) {
        if (result.azureConnectionRevision !== state.azureConnectionRevision || !result.estimates || typeof result.estimates !== 'object') {
          throw new Error('Réponse d’estimation invalide ou connexion modifiée.');
        }
        Object.assign(tracking.estimates, result.estimates);
      }
    })
    .catch((problem) => { if (estimateTracking === tracking) tracking.error = `Estimations Copilot indisponibles : ${problem.message}`; })
    .finally(() => {
      if (estimateTracking === tracking) {
        tracking.loading = false;
        for (const update of timeIndicators) update();
      }
    });
}

function renderWorkItemGroup(node, showRepositories = false, isSubtask = false) {
  const rowClass = `work-item-row${node.item.url ? ' is-link' : ''}${showRepositories ? ' has-repositories' : ''}`;
  if (!node.children.length) return h('div', { class: rowClass }, renderRackRow(node.item, node.contextOnly, null, node, showRepositories, isSubtask));

  const expanded = state.expandedWorkItems.has(node.item.id);
  const childrenId = `work-item-children-${node.item.id}`;
  const children = h('div', { class: 'work-item-children', id: childrenId }, node.children.map((child) => renderWorkItemGroup(child, showRepositories, true)));
  children.hidden = !expanded;
  const count = node.children.length;
  const label = `${count} sous-tâche${count === 1 ? '' : 's'} pour #${node.item.id}`;
  const chevron = icon('chevron', { size: 16 });
  chevron.setAttribute('aria-hidden', 'true');
  const toggle = h('button', {
    type: 'button',
    class: 'work-item-disclosure',
    'aria-expanded': String(expanded),
    'aria-controls': childrenId,
    'aria-label': label,
    title: label,
    onclick: () => {
      children.hidden = !children.hidden;
      toggle.setAttribute('aria-expanded', String(!children.hidden));
      if (children.hidden) state.expandedWorkItems.delete(node.item.id);
      else state.expandedWorkItems.add(node.item.id);
    },
  }, chevron);
  return h('div', { class: 'work-item-group' }, [
    h('div', { class: rowClass }, [renderRackRow(node.item, node.contextOnly, toggle, node, showRepositories, isSubtask)]),
    children,
  ]);
}

const AZURE_CACHE_KEY = 'copilot-hub:azure-dashboard';

function isCachedDashboard(data) {
  const isWorkItem = (item) => item && typeof item.id === 'number'
    && ['title', 'state', 'project', 'url', 'changedDate'].every((field) => typeof item[field] === 'string')
    && (item.type === undefined || typeof item.type === 'string')
    && (item.createdBy === undefined || typeof item.createdBy === 'string')
    && (item.effort === undefined || (item.effort && Number.isSafeInteger(item.effort.revision) && item.effort.revision > 0
      && ['originalEstimate', 'remaining', 'completed'].every((field) => item.effort[field] === null
        || (typeof item.effort[field] === 'number' && Number.isFinite(item.effort[field]) && item.effort[field] >= 0))));
  const isPullRequest = (pr) => pr && typeof pr.id === 'number' && typeof pr.commentCount === 'number'
    && ['title', 'project', 'repository', 'url'].every((field) => typeof pr[field] === 'string')
    && (pr.createdByMe === undefined || typeof pr.createdByMe === 'boolean')
    && (pr.reviewRequested === undefined || typeof pr.reviewRequested === 'boolean')
    && (pr.reviewerVote === undefined || pr.reviewerVote === null || typeof pr.reviewerVote === 'number')
    && (pr.mergeStatus === undefined || pr.mergeStatus === null || typeof pr.mergeStatus === 'string')
    && (pr.isDraft === undefined || typeof pr.isDraft === 'boolean')
    && (pr.policyStatus === undefined || ['approved', 'pending', 'blocked'].includes(pr.policyStatus))
    && (pr.policyBlockers === undefined || (Array.isArray(pr.policyBlockers) && pr.policyBlockers.every((blocker) => blocker
      && ['approvals', 'requiredReviewers', 'comments', 'build', 'workItems', 'status', 'other'].includes(blocker.kind)
      && ['blocked', 'pending'].includes(blocker.status))))
    && (pr.unresolvedThreadsAvailable === undefined || typeof pr.unresolvedThreadsAvailable === 'boolean')
    && ['unresolvedThreadCount', 'myOpenThreadCount', 'approvalCount', 'requiredApprovals']
      .every((field) => pr[field] === undefined || (Number.isSafeInteger(pr[field]) && pr[field] >= 0))
    && (pr.reviewerVotes === undefined || (pr.reviewerVotes && ['approved', 'suggestions', 'waitingForAuthor', 'rejected', 'noVote']
      .every((field) => Number.isSafeInteger(pr.reviewerVotes[field]) && pr.reviewerVotes[field] >= 0)))
    && (pr.checksAvailable === undefined || typeof pr.checksAvailable === 'boolean')
    && (pr.checks === undefined || (Array.isArray(pr.checks) && pr.checks.every((check) => check
      && typeof check.name === 'string' && typeof check.state === 'string')))
    && (pr.pipelinesAvailable === undefined || typeof pr.pipelinesAvailable === 'boolean')
    && (pr.pipelines === undefined || (Array.isArray(pr.pipelines) && pr.pipelines.every((pipeline) => pipeline
      && typeof pipeline.name === 'string' && typeof pipeline.url === 'string'
      && ['succeeded', 'failed', 'pending', 'canceled', 'partiallySucceeded', 'unknown'].includes(pipeline.status)
      && ['current', 'outdated', 'unknown'].includes(pipeline.freshness))));
  const isError = (err) => err && ['project', 'section', 'message'].every((field) => typeof err[field] === 'string');
  return data && Array.isArray(data.workItems) && data.workItems.every(isWorkItem)
    && (data.accountKey === undefined || typeof data.accountKey === 'string')
    && (data.displayName === undefined || typeof data.displayName === 'string')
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
  updateGreeting();
  if (notificationAccount !== (data.accountKey ?? null)) {
    notificationAccount = data.accountKey ?? null;
    notifications = null;
    if (notificationAccount) {
      try {
        const raw = localStorage.getItem(`nexus-fondftq:notifications:${notificationAccount}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          const versions = (value) => value === null || (Array.isArray(value) && value.every((id) => typeof id === 'string'));
          if (parsed.version !== 1 || typeof parsed.initialized !== 'boolean'
            || !parsed.items || Array.isArray(parsed.items) || !parsed.prs || Array.isArray(parsed.prs)
            || !Object.values(parsed.items).every((item) => item && typeof item.date === 'string'
              && (item.seen === null || typeof item.seen === 'string') && typeof item.checkedAt === 'number' && typeof item.watchedAt === 'number'
              && (item.wikiCurrent === null || typeof item.wikiCurrent === 'string') && (item.wikiSeen === null || typeof item.wikiSeen === 'string'))
            || !Object.values(parsed.prs).every((pr) => pr && typeof pr.count === 'number' && typeof pr.seenCount === 'number'
              && versions(pr.ids) && versions(pr.seenIds))) throw new Error('Données de suivi invalides.');
          notifications = parsed;
        }
      } catch (error) {
        console.warn('Impossible de restaurer le suivi des nouveautés Azure DevOps.', error);
      }
      notifications ??= { version: 1, initialized: false, items: {}, prs: {} };
    }
  }
  if (!notifications) { updateNotificationBadges(); return; }
  const items = [...(data.contextParents ?? []), ...data.workItems];
  const assignedIds = new Set(data.workItems.map((item) => item.id));
  for (const item of items) {
    notifications.items[item.id] ??= {
      seen: notifications.initialized && assignedIds.has(item.id) ? null : item.changedDate,
      wikiCurrent: null, wikiSeen: null, checkedAt: 0, watchedAt: 0,
    };
    notifications.items[item.id].date = item.changedDate;
  }
  for (const pr of data.pullRequests) {
    if (pr.commentsAvailable === false) continue;
    notifications.prs[pr.id] ??= {
      seenCount: notifications.initialized ? 0 : pr.commentCount,
      seenIds: notifications.initialized ? [] : pr.commentIds ?? null,
    };
    Object.assign(notifications.prs[pr.id], { count: pr.commentCount, ids: pr.commentIds ?? null });
  }
  if (!data.errors.length) {
    const itemIds = new Set(items.map((item) => String(item.id)));
    const prIds = new Set(data.pullRequests.map((pr) => String(pr.id)));
    for (const id of Object.keys(notifications.items)) if (!itemIds.has(id)) delete notifications.items[id];
    for (const id of Object.keys(notifications.prs)) if (!prIds.has(id)) delete notifications.prs[id];
    notifications.initialized = true;
  }
  saveNotifications();
  updateNotificationBadges();
}

function saveNotifications() {
  if (!notificationAccount || !notifications) return;
  try {
    localStorage.setItem(`nexus-fondftq:notifications:${notificationAccount}`, JSON.stringify(notifications));
  } catch (error) {
    console.warn('Impossible de conserver le suivi des nouveautés Azure DevOps.', error);
  }
}

function findWorkItemGroup(id, groups = state.azure ? groupWorkItems(state.azure.workItems, state.azure.contextParents ?? []) : []) {
  for (const group of groups) {
    if (group.item.id === id) return group;
    const found = findWorkItemGroup(id, group.children);
    if (found) return found;
  }
}

function workItemVersions(group) {
  if (!group) return [];
  return [
    { id: group.item.id, date: group.item.changedDate, wikiVersion: notifications?.items[group.item.id]?.wikiCurrent ?? null },
    ...group.children.flatMap(workItemVersions),
  ];
}

function workItemNotice(versions) {
  const reasons = new Set();
  for (const { id } of versions) {
    const item = notifications?.items[id];
    if (!item) continue;
    if (item.seen === null) reasons.add('Nouvelle tâche assignée');
    else if (item.seen !== item.date) reasons.add('Tâche modifiée');
    if (item.wikiSeen && item.wikiCurrent !== item.wikiSeen) reasons.add('Analyse wiki modifiée');
  }
  return [...reasons].join(' · ');
}

function hasNewComments(pr) {
  const record = notifications?.prs[pr.id];
  return !!record && (record.ids && record.seenIds
    ? record.ids.some((id) => !record.seenIds.includes(id)) : record.count > record.seenCount);
}

function updateNotificationBadges() {
  const groups = state.azure ? groupWorkItems(state.azure.workItems, state.azure.contextParents ?? []) : [];
  state.unseenWorkItems = groups.filter((group) => workItemNotice(workItemVersions(group))).length;
  state.unseenPullRequests = state.azure?.pullRequests.filter(hasNewComments).length ?? 0;
  for (const [section, count, label] of [
    ['workitems', state.unseenWorkItems, state.unseenWorkItems === 1 ? 'tâche nouvelle ou modifiée non lue' : 'tâches nouvelles ou modifiées non lues'],
    ['pullrequests', state.unseenPullRequests, `${state.unseenPullRequests === 1 ? 'pull request' : 'pull requests'} avec de nouveaux commentaires non lus`],
  ]) {
    const badge = notificationBadges[section];
    if (!badge) continue;
    badge.hidden = count === 0;
    badge.textContent = count ? String(count) : '';
    badge.setAttribute('aria-label', `${count} ${label}`);
    badge.setAttribute('title', `${count} ${label}`);
  }
  for (const update of notificationIndicators) update();
}

function markWorkItemsRead(versions, analysisId, wikiVersion, loadedAt) {
  if (!notifications) return;
  for (const version of versions) {
    const item = notifications.items[version.id];
    if (!item || (loadedAt && Date.parse(version.date) > loadedAt)) continue;
    item.seen = version.date;
    if (version.id !== analysisId) item.wikiSeen = version.wikiVersion;
    else if (typeof wikiVersion === 'string') item.wikiSeen = wikiVersion;
  }
  if (analysisId && notifications.items[analysisId]?.watchedAt) notifications.items[analysisId].watchedAt = Date.now();
  saveNotifications();
  updateNotificationBadges();
}

function workItemReadHandlers(versions) {
  const account = notificationAccount;
  const mark = () => { if (account === notificationAccount) markWorkItemsRead(versions); };
  return {
    onclick: mark,
    onauxclick: (event) => { if (event.button === 1) mark(); },
  };
}

function markPullRequestRead(pr) {
  const record = notifications?.prs[pr.id];
  if (!record || pr.commentsAvailable === false) return;
  record.seenCount = pr.commentCount;
  record.seenIds = pr.commentIds ?? null;
  saveNotifications();
  updateNotificationBadges();
}

function observeAnalysis(id, context) {
  const item = notifications?.items[id];
  if (!item) return;
  item.checkedAt = typeof context.wikiVersion === 'string' ? context.loadedAt ?? Date.now() : Date.now();
  if (typeof context.wikiVersion === 'string') {
    if (!item.wikiCurrent) item.wikiSeen = context.wikiVersion;
    item.wikiCurrent = context.wikiVersion;
    if (context.wikis.length && !item.watchedAt) item.watchedAt = Date.now();
  }
  saveNotifications();
  updateNotificationBadges();
}

function refreshAzure() {
  if (azureRequest) return azureRequest;
  const generation = azureGeneration;
  const request = loadAzure()
    .then((data) => {
      if (generation !== azureGeneration) return;
      if (state.azureConnectionRevision !== data.azureConnectionRevision || state.azure?.accountKey !== data.accountKey) {
        if (linkedPrDialog?.open) linkedPrDialog.close();
        if (state.azureConnectionRevision !== data.azureConnectionRevision
          || (state.azure?.accountKey && state.azure.accountKey !== data.accountKey)) resetStatistics();
        analysisCache.clear();
        pullRequestHistory = null;
        clearRepositoryTracking();
      }
      state.azureConnectionRevision = data.azureConnectionRevision;
      updateAzure(data);
      warmStatistics();
      saveAzureCache(data);
      state.azureError = null;
      state.azureLoadedAt = Date.now();
      prefetchMyCourt();
      if (typeof data.accountKey === 'string') refreshPullRequestHistory();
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

function refreshPullRequestHistory(force = false) {
  const history = pullRequestHistory ?? (pullRequestHistory = { data: null, error: null, loadedAt: 0, request: null, week: 0 });
  if (history.request || (!force && (history.error || (history.loadedAt
    && Date.now() - history.loadedAt < AZURE_REFRESH_INTERVAL
    && new Date(history.loadedAt).toDateString() === new Date().toDateString())))) return history.request;
  const revision = state.azureConnectionRevision;
  const generation = azureGeneration;
  history.error = null;
  history.request = api('/api/azure-devops/pullrequests/history')
    .then((data) => {
      if (history !== pullRequestHistory || generation !== azureGeneration) return;
      if (data.azureConnectionRevision !== revision || revision !== state.azureConnectionRevision) {
        throw new Error('La connexion Azure DevOps a changé. Actualise la page.');
      }
      if (!Array.isArray(data.pullRequests) || !Array.isArray(data.errors)
        || !Number.isFinite(Date.parse(data.startDate)) || !Number.isFinite(Date.parse(data.endDate))
        || !data.pullRequests.every((pr) => Number.isSafeInteger(pr.id) && typeof pr.title === 'string'
          && typeof pr.project === 'string' && typeof pr.repository === 'string' && typeof pr.url === 'string'
          && ['active', 'completed', 'abandoned'].includes(pr.status) && Number.isFinite(Date.parse(pr.creationDate)))) {
        throw new Error('Historique des PR invalide. Réessaie avec Actualiser.');
      }
      if (history.data && new Date(history.data.startDate).getTime() !== new Date(data.startDate).getTime()) history.week = 0;
      history.data = data;
      history.loadedAt = Date.now();
    })
    .catch((error) => { if (history === pullRequestHistory && generation === azureGeneration) history.error = error.message; })
    .finally(() => {
      history.request = null;
      if (history === pullRequestHistory && state.dashboardVisible && state.activeNav === 'pullrequests') {
        renderOverview({ focus: 'pullrequests', refresh: false });
      }
    });
  return history.request;
}

function refreshManually(focus) {
  if (manualAzureRequest) return manualAzureRequest;
  const pending = Promise.all([
    refreshAzure(),
    focus === 'pullrequests' ? refreshPullRequestHistory(true) : null,
  ]).finally(() => {
    if (manualAzureRequest !== pending) return;
    manualAzureRequest = null;
    if (state.dashboardVisible) {
      renderOverview({ focus: state.activeNav === 'overview' ? undefined : state.activeNav, refresh: false });
    }
  });
  manualAzureRequest = pending;
  renderOverview({ focus, refresh: false });
  return pending;
}

function renderOverview({ focus, refresh = true } = {}) {
  noteIndicators = [];
  notificationIndicators = [];
  repositoryIndicators = [];
  effortIndicators = [];
  deploymentIndicators = [];
  clearDeploymentPolling();
  clearInvestigationPolling();
  investigationIndicators = [];
  const disconnected = azureDisconnected();
  if (refresh && !disconnected && !azureRequest && (!state.azureLoadedAt || Date.now() - state.azureLoadedAt >= AZURE_REFRESH_INTERVAL)) {
    refreshAzure();
  }
  const d = state.azure;
  let deploymentAutoError = null;

  const refreshIcon = icon('refresh', { size: 14 });
  refreshIcon.setAttribute('aria-hidden', 'true');
  const refreshButton = h('button', {
    type: 'button', class: 'refresh-button',
    'aria-busy': manualAzureRequest ? 'true' : 'false',
    onclick: () => refreshManually(focus),
  }, [refreshIcon, manualAzureRequest ? 'Actualisation…' : 'Actualiser']);
  refreshButton.disabled = Boolean(manualAzureRequest) || (disconnected && !d);
  const title = h('h1', {}, focus === 'pullrequests' ? 'Pull requests' : focus === 'workitems' ? 'Éléments de travail' : 'Overview');
  greetingEl = focus ? null : title;
  updateGreeting();
  const header = h('div', { class: 'page-header' }, [
    h('div', { class: 'overview-heading' }, [
      title,
    ]),
    focus ? refreshButton : null,
  ]);
  const topbarRefresh = focus ? null : refreshButton;

  const content = h('div', {}, [header]);

  if (disconnected && !d) {
    content.appendChild(renderConnectFirst('Dragon Board pourra alors charger tes tâches et tes pull requests.'));
    renderShell(focus ?? 'overview', content, true, topbarRefresh);
    return;
  }

  if (!state.setupNoticeDismissed && !setupNoticeDismissed()) {
    content.appendChild(h('section', { class: 'setup-notice', 'aria-label': 'Premiers pas' }, [
      h('strong', {}, 'Nouveau Slayer sur le Dragon Board ?'),
      h('span', {}, 'Vérifie les outils requis et les connexions avant ta première action.'),
      h('button', { type: 'button', onclick: () => navigate('connexions') }, 'Vérifier la configuration'),
      h('button', { type: 'button', class: 'setup-dismiss', onclick: () => {
        dismissSetupNotice();
        state.setupNoticeDismissed = true;
        renderOverview({ focus, refresh: false });
      } }, 'Masquer'),
    ]));
  }

  if (azureRequest && !d) content.appendChild(h('p', { class: 'muted', 'aria-live': 'polite' }, 'Chargement Azure DevOps en cours…'));
  if (state.azureError) content.appendChild(h('p', { class: 'error', role: 'alert' }, state.azureError));
  if (!d) {
    renderShell(focus ?? 'overview', content, true, topbarRefresh);
    return;
  }
  if (focus === 'pullrequests') refreshPullRequestHistory();

  for (const err of d.errors) {
    content.appendChild(h('p', { class: 'error' }, `${err.project} — ${err.section} : ${err.message}`));
  }

  const noteStatus = h('p', { class: 'error', role: 'status' });
  content.appendChild(noteStatus);
  const groups = groupWorkItems(d.workItems, d.contextParents ?? []);
  const myCourt = groups.filter((group) => isInMyCourt(group.item));
  const testable = groups.filter((group) => isTestableByAnalyst(group.item)).length;
  const reviewCount = d.pullRequests.filter((pr) => pr.reviewRequested && pr.createdByMe === false).length;
  const incompleteWork = d.errors.some((error) => ['Elements de travail', 'Parents des tâches'].includes(error.section));
  const incompletePrs = d.errors.some((error) => ['Pull requests', 'PR à réviser'].includes(error.section));
  const count = (value, incomplete) => incomplete ? '—' : String(value);
  const tiles = h('div', { class: focus === 'workitems' ? 'tiles work-item-tiles' : !focus ? 'tiles overview-tiles' : 'tiles' }, [
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, count(myCourt.length, incompleteWork)), h('div', { class: 'l' }, 'Dans ma cour')]),
    ...(!focus ? [h('div', { class: 'tile' }, [h('div', { class: 'n' }, count(reviewCount, incompletePrs)), h('div', { class: 'l' }, 'PR à réviser')])] : []),
    h('div', { class: 'tile' }, [h('div', { class: 'n' }, count(testable, incompleteWork)), h('div', { class: 'l' }, 'Testable par l’analyste')]),
    ...(focus === 'workitems' ? [] : [h('div', { class: 'tile' }, [h('div', { class: 'n' }, count(d.pullRequests.length, incompletePrs)), h('div', { class: 'l' }, 'Pull requests actives')])]),
  ]);
  content.appendChild(tiles);

  if (!focus) {
    const bannerText = h('span', {});
    const banner = h('div', { class: 'effort-banner', role: 'status' }, [
      h('strong', {}, 'Suivi des heures'),
      bannerText,
      h('button', { type: 'button', onclick: () => {
        state.workItemFilter = MY_COURT_FILTER;
        navigate('workitems');
      } }, 'Voir les tâches'),
    ]);
    effortIndicators.push(() => {
      const alerts = myCourt.flatMap(effortAlerts);
      banner.hidden = !alerts.length;
      bannerText.textContent = `${effortAlertText(alerts)} parmi les sous-tâches actives assignées de ta cour.`;
      banner.className = alerts.some((alert) => alert.reason !== 'unknown') ? 'effort-banner' : 'effort-banner unknown';
    });
    content.appendChild(banner);
  }

  const sections = h('div', { class: focus ? 'sections' : 'sections overview-dashboard-sections' });
  const workColumn = focus ? sections : h('div', { class: 'overview-column' });
  const prColumn = focus ? sections : h('div', { class: 'overview-column' });
  if (!focus) {
    sections.appendChild(workColumn);
    sections.appendChild(prColumn);
  }

  if (!focus || focus === 'workitems') {
    workColumn.appendChild(renderWorkItemsSection(groups, focus));
  }
  if (!focus || focus === 'pullrequests') {
    const renderPrRow = (pr, { review = false } = {}) => {
      const newComments = hasNewComments(pr);
      const completeButton = renderPullRequestCompletionButton(pr);
      const titleLink = h('a', {
        class: 'pr-title-link', href: pr.url, target: '_blank', rel: 'noopener noreferrer',
        onclick: () => markPullRequestRead(pr),
        onauxclick: (event) => { if (event.button === 1) markPullRequestRead(pr); },
      }, pr.title);
      const commentLabel = h('span', { class: 'pr-unread muted', role: 'status' }, newComments ? 'Nouveaux commentaires' : '');
      const currentVote = pr.reviewerVote;
      const voteLabel = currentVote === 10 ? 'Approuvée par toi'
        : currentVote === 5 ? 'Approuvée avec suggestions'
          : currentVote === -5 ? 'Changements demandés'
            : currentVote === -10 ? 'Rejetée par toi'
              : pr.reviewRequested ? 'Avis demandé' : '';
      const voteCounts = pr.reviewerVotes;
      const unresolvedLabel = pr.unresolvedThreadsAvailable === true && Number.isSafeInteger(pr.unresolvedThreadCount) && pr.unresolvedThreadCount >= 0
        ? pr.unresolvedThreadCount
          ? `${pr.unresolvedThreadCount} discussion${pr.unresolvedThreadCount > 1 ? 's' : ''} à traiter`
          : 'Aucune discussion à traiter'
        : 'Discussions : état indisponible';
      const failedChecks = (pr.checks ?? []).filter((check) => ['failed', 'error'].includes(check.state));
      const pendingChecks = (pr.checks ?? []).filter((check) => check.state === 'pending');
      const canceledChecks = (pr.checks ?? []).filter((check) => ['canceled', 'cancelled'].includes(check.state));
      const knownCheckStates = new Set(['notApplicable', 'notSet', 'pending', 'succeeded', 'failed', 'error', 'canceled', 'cancelled', 'notFound', 'unknown']);
      const unknownChecks = (pr.checks ?? []).filter((check) => check.state === 'unknown' || !knownCheckStates.has(check.state));
      const observedChecks = (pr.checks ?? []).filter((check) => !['notApplicable', 'notSet', 'notFound', 'unknown'].includes(check.state));
      const draft = { text: 'PR en brouillon', className: 'pending' };
      const conflicts = { text: 'Conflits', className: 'failed' };
      const azureRefusal = { text: 'Fusion refusée par Azure', className: 'failed' };
      const policiesBlocked = { text: 'Politiques non satisfaites', className: 'failed' };
      const policiesPending = { text: 'Politiques en cours', className: 'pending' };
      const mergeQueued = { text: 'Calcul de fusion', className: 'pending' };
      const mergeLabel = pr.isDraft ? draft
        : pr.mergeStatus === 'conflicts' ? conflicts
          : pr.mergeStatus === 'rejected' || pr.mergeStatus === 'failure' ? azureRefusal
            : pr.policyStatus === 'blocked' ? policiesBlocked
              : pr.policyStatus === 'pending' ? policiesPending
                : pr.mergeStatus === 'queued' ? mergeQueued
                  : pr.policyStatus === 'approved' && pr.mergeStatus === 'succeeded'
                    ? { text: pr.isDraft === false ? 'Fusion possible · politiques satisfaites' : 'Politiques satisfaites · aucun conflit', className: 'passed' }
                    : { text: 'Fusion à vérifier', className: 'unavailable' };
      const approvalCountKnown = Number.isSafeInteger(pr.approvalCount) && pr.approvalCount >= 0;
      const approvals = approvalCountKnown ? pr.approvalCount
        : voteCounts ? voteCounts.approved + voteCounts.suggestions : null;
      const required = Number.isSafeInteger(pr.requiredApprovals) && pr.requiredApprovals > 0 ? pr.requiredApprovals : null;
      const approvalText = approvals === null ? `Approbations indisponibles${required !== null ? ` · minimum : ${required}` : ''}`
        : !approvalCountKnown && required !== null ? `${approvals} vote${approvals === 1 ? '' : 's'} d’approbation · minimum : ${required}`
        : required !== null ? `${approvals}/${required} approbation${required > 1 ? 's' : ''}`
          : `${approvals} approbation${approvals > 1 ? 's' : ''} · aucun minimum exigé`;
      const checkSignals = [
        ...(pr.checksAvailable !== true ? [{ text: 'Statuts indisponibles', className: 'unavailable' }] : []),
        ...(failedChecks.length ? [{ text: `${failedChecks.length} vérification${failedChecks.length > 1 ? 's' : ''} en échec`, className: 'failed' }] : []),
        ...(pendingChecks.length ? [{ text: `${pendingChecks.length} vérification${pendingChecks.length > 1 ? 's' : ''} en cours`, className: 'pending' }] : []),
        ...(canceledChecks.length ? [{ text: `${canceledChecks.length} vérification${canceledChecks.length > 1 ? 's' : ''} annulée${canceledChecks.length > 1 ? 's' : ''}`, className: 'pending' }] : []),
        ...(unknownChecks.length ? [{ text: `${unknownChecks.length} vérification${unknownChecks.length > 1 ? 's' : ''} à l’état inconnu`, className: 'unavailable' }] : []),
        ...(pr.checksAvailable === true && !observedChecks.length && !unknownChecks.length ? [{ text: 'Aucun statut publié', className: 'unavailable' }] : []),
        ...(pr.checksAvailable === true && observedChecks.length && !failedChecks.length && !pendingChecks.length && !canceledChecks.length && !unknownChecks.length ? [{ text: 'Vérifications réussies', className: 'passed' }] : []),
      ];
      const statusElement = (signal) => {
        const glyph = icon({ passed: 'check', failed: 'cross', pending: 'clock' }[signal.className] ?? 'info', { size: 18 });
        glyph.setAttribute('aria-hidden', 'true');
        return h('span', { class: `pr-status-icon ${signal.className}`, role: 'img', 'aria-label': signal.text, title: signal.text, tabindex: '0' }, glyph);
      };
      const pipelineLabels = { succeeded: 'réussi', failed: 'en échec', pending: 'en cours', canceled: 'annulé', partiallySucceeded: 'partiellement réussi', unknown: 'résultat inconnu' };
      const knownPipelineStatuses = new Set(Object.keys(pipelineLabels));
      const pipelineReasons = pr.pipelinesAvailable !== true || !Array.isArray(pr.pipelines) ? ['Pipelines indisponibles']
        : pr.pipelines.length === 0 ? ['Aucune exécution PR trouvée']
          : pr.pipelines.map((pipeline) => `${pipeline.name} : ${pipelineLabels[pipeline.status] ?? 'résultat inconnu'}${pipeline.freshness === 'outdated' ? ' · autre révision' : pipeline.freshness === 'unknown' ? ' · révision inconnue' : ''}`);
      const pipelineFailed = (pr.pipelines ?? []).some((pipeline) => pipeline.freshness === 'current' && pipeline.status === 'failed');
      const pipelinePending = (pr.pipelines ?? []).some((pipeline) => pipeline.freshness === 'current' && ['pending', 'canceled', 'partiallySucceeded'].includes(pipeline.status));
      const pipelineUnknown = (pr.pipelines ?? []).some((pipeline) => pipeline.freshness === 'unknown'
        || (pipeline.freshness === 'current' && (pipeline.status === 'unknown' || !knownPipelineStatuses.has(pipeline.status))));
      const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
      const approvalVerb = (isPlural) => isPlural ? ' doivent approuver' : ' doit approuver';
      const approvalsNeeded = (count) => `${plural(count, 'réviseur')}${approvalVerb(count > 1)}`;
      const commentsRule = 'Règle de commentaires non satisfaite';
      const blockerOf = (kind) => (pr.policyBlockers ?? []).find((blocker) => blocker.kind === kind);
      const openThreads = pr.unresolvedThreadsAvailable === true && Number.isSafeInteger(pr.unresolvedThreadCount) && pr.unresolvedThreadCount >= 0 ? pr.unresolvedThreadCount : null;
      const missingApprovals = approvals !== null && required !== null ? Math.max(required - approvals, 0) : null;
      const buildBlocker = blockerOf('build');
      const statusBlocker = blockerOf('status');
      const requiredPolicies = pr.requiredReviewerPolicies ?? [];
      const requiredReviewers = pr.requiredReviewers ?? [];
      const reviewerForId = (id) => requiredReviewers.find((reviewer) => reviewer.id.toLowerCase() === id.toLowerCase());
      const reviewerDescription = (reviewer) => reviewer?.displayName
        ? `${reviewer.isContainer === true ? 'groupe ' : ''}${reviewer.displayName}` : 'nom indisponible';
      const reviewerVisibleName = (reviewer) => reviewer?.displayName
        ? reviewer.isContainer === true ? reviewer.displayName.replace(/^\[[^\]]+\]\\/, '') : reviewer.displayName
        : null;
      const requiredPolicyDetails = requiredPolicies.map((policy) => {
        const minimum = Number.isSafeInteger(policy.minimumApproverCount) ? `minimum ${plural(policy.minimumApproverCount, 'approbation')}` : 'minimum indisponible';
        const candidates = policy.requiredReviewerIds?.length
          ? policy.requiredReviewerIds.map((id) => reviewerDescription(reviewerForId(id))).join(', ') : 'réviseurs non précisés';
        return `Règle de réviseurs obligatoires : ${minimum} · ${candidates}`;
      });
      const reviewerRules = requiredPolicies.map((policy) => ({
        ids: [...new Set((policy.requiredReviewerIds ?? []).map((id) => id.toLowerCase()))],
        minimum: policy.minimumApproverCount,
      }));
      const higherGroupThresholdIds = new Set(reviewerRules.filter(({ ids, minimum }) => ids.length === 1 && minimum > 1)
        .map(({ ids }) => ids[0]));
      const pendingRequiredReviewers = [...new Set(reviewerRules.flatMap(({ ids }) => ids))]
        .flatMap((id) => {
          const reviewer = reviewerForId(id);
          if (!reviewer?.displayName) return [];
          const pendingVote = reviewer.vote !== 5 && reviewer.vote !== 10;
          // Un vote positif du groupe peut ne représenter qu’une partie du seuil.
          return pendingVote || (reviewer.isContainer === true && higherGroupThresholdIds.has(id)) ? [{ reviewer, pendingVote }] : [];
        });
      const nameKey = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      const knownRoles = new Map([
        ['developpeurs principaux', ['développeur principal', 'développeurs principaux']],
        ['integrateur applicatif', ['intégrateur applicatif', 'intégrateurs applicatifs']],
        ['integrateurs applicatifs', ['intégrateur applicatif', 'intégrateurs applicatifs']],
      ]);
      const roleFor = (reviewer) => reviewer.isContainer === true ? knownRoles.get(nameKey(reviewerVisibleName(reviewer))) : undefined;
      const collisionKeys = (reviewer) => new Set([reviewerVisibleName(reviewer), ...(roleFor(reviewer) ?? [])].map(nameKey));
      const visibleNameCounts = new Map();
      for (const { reviewer } of pendingRequiredReviewers) {
        for (const key of collisionKeys(reviewer)) visibleNameCounts.set(key, (visibleNameCounts.get(key) ?? 0) + 1);
      }
      const requiredNames = new Map(pendingRequiredReviewers.map(({ reviewer, pendingVote }) => {
        const visibleName = reviewerVisibleName(reviewer);
        const collision = [...collisionKeys(reviewer)].some((key) => visibleNameCounts.get(key) > 1);
        const name = collision ? reviewer.displayName : visibleName;
        return [reviewer.id.toLowerCase(), { name: `« ${name} »`, role: collision ? undefined : roleFor(reviewer), isGroup: reviewer.isContainer === true, pendingVote }];
      }));
      const joinSources = (items, conjunction = 'et') => items.flatMap((item, index) => [
        ...(index ? [index === items.length - 1 ? ` ${conjunction} ` : ', '] : []), item,
      ]);
      const singletons = new Map();
      const sharedRules = new Map();
      const noApprovals = approvals === 0 && !(voteCounts?.approved || voteCounts?.suggestions);
      for (const { ids, minimum } of reviewerRules) {
        const reviewer = ids.length === 1 ? requiredNames.get(ids[0]) : null;
        if (reviewer && (reviewer.pendingVote || minimum > 1)) {
          const previous = singletons.get(ids[0]);
          const threshold = Math.max(previous?.threshold ?? 0, minimum ?? 0);
          singletons.set(ids[0], { threshold, needsApproval: previous?.needsApproval || minimum !== 0 });
        } else if (ids.length > 1) {
          sharedRules.set(JSON.stringify([...ids].sort()), ids);
        }
      }
      const subjects = [...singletons].map(([id, { threshold, needsApproval }], index) => {
        const { name, role, isGroup, pendingVote } = requiredNames.get(id);
        if (!isGroup) return { text: name, plural: false };
        if (!needsApproval) return { text: `${index ? 'le' : 'Le'} groupe ${role ? `des ${role[1]}` : name}`, plural: false };
        // Sans vote positif, le seuil entier reste à satisfaire. Sinon, seule
        // la règle à 1 donne un nombre exact sans détail des votes du groupe.
        const exactCount = threshold === 1 || (threshold > 1 && noApprovals && pendingVote) ? threshold : null;
        const count = exactCount ?? 1;
        const quantity = exactCount === null ? (index ? 'au moins 1' : 'Au moins 1') : String(count);
        const label = role?.[count > 1 ? 1 : 0] ?? `membre${count > 1 ? 's' : ''} du groupe ${name}`;
        return { text: { strong: `${quantity} ${label}` }, plural: count > 1 };
      });
      const reviewerParts = subjects.length
        ? [...joinSources(subjects.map(({ text }) => text)), approvalVerb(subjects.length > 1 || subjects[0].plural)]
        : [];
      for (const ids of sharedRules.values()) {
        // Le minimum est commun à la règle : les noms sont des candidats, pas des obligations distinctes.
        const candidates = ids.flatMap((id) => {
          const reviewer = requiredNames.get(id);
          if (!reviewer?.pendingVote) return [];
          const { name, role, isGroup } = reviewer;
          return [role ? `les ${role[1]}` : isGroup ? `les membres du groupe ${name}` : name];
        });
        if (candidates.length && candidates.length < ids.length) candidates.push('d’autres réviseurs visés par la règle');
        reviewerParts.push(...(reviewerParts.length ? [' · '] : []),
          ...(candidates.length ? ['Des réviseurs parmi ', ...joinSources(candidates, 'ou')] : ['Des réviseurs visés par la règle']),
          approvalVerb(true));
      }
      if (!reviewerParts.length) reviewerParts.push('Réviseurs obligatoires');
      const requiredText = reviewerParts.map((part) => part.strong ?? part).join('');
      const reviewerApprovalDisplay = reviewerParts.some((part) => part.strong)
          ? h('span', {}, reviewerParts.map((part) => part.strong ? h('strong', {}, part.strong) : part)) : null;
      const mergeBlockers = [
          ...(pr.mergeStatus === 'conflicts' ? [conflicts] : []),
          ...(pr.mergeStatus === 'rejected' || pr.mergeStatus === 'failure' ? [azureRefusal] : []),
        ...(voteCounts?.rejected ? [{ text: 'Rejetée par un réviseur', className: 'failed' }] : []),
        ...(failedChecks.length || pipelineFailed || buildBlocker?.status === 'blocked' ? [{ text: 'Build en échec', className: 'failed' }] : []),
        ...(statusBlocker?.status === 'blocked' && !failedChecks.length ? [{ text: 'Statut requis en échec', className: 'failed' }] : []),
        ...(pr.isDraft ? [draft] : []),
        ...(blockerOf('requiredReviewers') ? [{ text: requiredText, displayText: reviewerApprovalDisplay, className: 'pending' }] : []),
        ...(blockerOf('approvals') || (missingApprovals && pr.policyBlockers === undefined)
          ? [{ text: missingApprovals && approvalCountKnown ? approvalsNeeded(missingApprovals) : 'Approbations à vérifier', className: 'pending' }] : []),
        ...(voteCounts?.waitingForAuthor ? [{ text: 'Changements demandés', className: 'pending' }] : []),
        ...(openThreads && (blockerOf('comments') || pr.policyBlockers === undefined) ? [{ kind: 'comments', text: `${plural(openThreads, 'commentaire')} à résoudre`, className: 'pending' }]
          : blockerOf('comments') ? [{ kind: 'comments', text: commentsRule, className: 'pending' }] : []),
        ...(blockerOf('workItems') ? [{ text: 'Élément de travail à lier', className: 'pending' }] : []),
        ...(!failedChecks.length && !pipelineFailed && buildBlocker?.status !== 'blocked' && (pendingChecks.length || pipelinePending || buildBlocker?.status === 'pending') ? [{ text: 'Build en cours', className: 'pending' }] : []),
        ...(statusBlocker?.status === 'pending' && !pendingChecks.length ? [{ text: 'Statut requis en attente', className: 'pending' }] : []),
        ...(blockerOf('other') ? [{ text: 'Autre règle à satisfaire', className: 'pending' }] : []),
        ...(pr.mergeStatus === 'queued' ? [mergeQueued] : []),
      ];
      // Les anciennes réponses du serveur ne donnent que l’état agrégé des politiques.
      if (!mergeBlockers.length && pr.policyStatus === 'blocked') mergeBlockers.push(policiesBlocked);
      if (!mergeBlockers.length && pr.policyStatus === 'pending') mergeBlockers.push(policiesPending);
      const reasons = [mergeBlockers.length && mergeLabel.className === 'passed' ? 'Fusion bloquée' : mergeLabel.text,
        approvalText, ...requiredPolicyDetails, ...checkSignals.map((signal) => signal.text), unresolvedLabel, ...pipelineReasons];
      const combinedClass = mergeBlockers.some((blocker) => blocker.className === 'failed') ? 'failed'
        : mergeBlockers.length ? 'pending'
          : mergeLabel.className !== 'passed' || pr.isDraft !== false || approvals === null || pr.checksAvailable !== true || unknownChecks.length || pipelineUnknown || pr.unresolvedThreadsAvailable !== true || !Number.isSafeInteger(pr.unresolvedThreadCount) || pr.unresolvedThreadCount < 0 || pr.pipelinesAvailable !== true ? 'unavailable' : 'passed';
      const combinedText = mergeBlockers.length
        ? mergeBlockers[0].text
        : combinedClass === 'passed' ? 'Fusion possible' : 'Fusion à vérifier';
      const blockerTexts = mergeBlockers.map((blocker) => blocker.text);
      const combinedStatus = {
        text: mergeBlockers.length
          ? `${blockerTexts.join(' · ')}. Détails : ${reasons.filter((reason) => !blockerTexts.includes(reason)).join(' · ')}`
          : `${combinedText} : ${reasons.filter((reason) => reason !== combinedText).join(' · ')}`,
        className: combinedClass,
        displayText: mergeBlockers[0]?.displayText,
      };
      const commentsBlocker = mergeBlockers.find((blocker) => blocker.kind === 'comments');
      const commentsStatus = commentsBlocker && !openThreads
        ? { text: `${commentsRule} · ${openThreads === 0 ? 'Aucun commentaire à traiter' : 'Commentaires indisponibles'}`, visibleText: commentsRule, className: 'pending' }
        : openThreads === 0 ? { text: 'Aucun commentaire à traiter', className: 'passed' }
          : openThreads !== null ? commentsBlocker
            ? { text: `${commentsBlocker.text} · ${blockerOf('comments') ? commentsRule : 'fusion en attente'}`, visibleText: `${openThreads} à traiter`, className: 'pending' }
            : { text: `${openThreads} à traiter`, className: 'pending' }
            : { text: 'Commentaires indisponibles', className: 'unavailable' };
      const myCommentsStatus = pr.unresolvedThreadsAvailable === true && Number.isSafeInteger(pr.myOpenThreadCount)
        ? pr.myOpenThreadCount === 0 ? { text: 'Aucun de mes commentaires ouvert', className: 'passed' }
          : { text: `${pr.myOpenThreadCount} ouvert${pr.myOpenThreadCount > 1 ? 's' : ''}`, className: 'pending' }
        : { text: 'Mes commentaires indisponibles', className: 'unavailable' };
      const myVoteStatus = currentVote === 10 || currentVote === 5 ? { text: voteLabel, className: 'passed' }
        : currentVote === -5 ? { text: voteLabel, className: 'pending' }
          : currentVote === -10 ? { text: voteLabel, className: 'failed' }
            : { text: 'Pas encore voté', className: 'unavailable' };
      const statusCell = (signal, visibleText) => h('div', { class: 'pr-review-meta pr-status-list' },
        [statusElement(signal), ...(visibleText ? [h('span', { class: signal.className }, visibleText)] : [])]);
      // Soit l’icône seule quand tout va bien, soit le texte coloré seul quand il reste une action.
      const reviewCell = (signal, visibleText, accessibleDetails = false) => signal.className === 'passed' ? statusCell(signal, '')
        : h('div', { class: 'pr-review-meta pr-status-list' },
          h('span', { class: `pr-status-text ${signal.className}`, title: signal.text, ...(accessibleDetails ? { role: 'img', 'aria-label': signal.text, tabindex: '0' } : {}) }, visibleText || signal.text));
      const row = strip({
        clipFlag: newComments ? 'new' : null,
        href: null,
        cells: [
          h('span', { class: 'c-id' }, `!${pr.id}`),
          h('div', { class: 'c-title' }, [titleLink, commentLabel]),
          h('span', { class: 'c-project', title: pr.repository }, pr.repository),
          ...(review ? [
            reviewCell(myVoteStatus, myVoteStatus.text),
            reviewCell(myCommentsStatus, myCommentsStatus.text),
          ] : [
            reviewCell(commentsStatus, commentsStatus.visibleText || commentsStatus.text, true),
          ]),
          reviewCell(combinedStatus, combinedStatus.displayText || combinedText, true),
          h('div', { class: 'c-actions' }, renderRowActions(`la PR !${pr.id}`, [
            ...(completeButton ? [completeButton] : []),
            ...(!review ? [renderPullRequestReviewCopy(pr)] : []),
            renderNoteButton('pullrequest', pr),
          ])),
        ],
      });
      row.className = 'strip pr-review-row';
      notificationIndicators.push(() => {
        const unread = hasNewComments(pr);
        row.children[0].className = unread ? 'clip new' : 'clip';
        commentLabel.textContent = unread ? 'Nouveaux commentaires' : '';
      });
      return row;
    };
    const mine = d.pullRequests.filter((pr) => pr.createdByMe !== false);
    const assignedToMe = d.pullRequests.filter((pr) => pr.reviewRequested && pr.createdByMe === false);
    if (assignedToMe.length) {
      const reviewRows = assignedToMe.map((pr) => renderPrRow(pr, { review: true }));
      const reviews = wrapRack('À réviser par moi', reviewRows, ['Mon vote', 'Mes commentaires', 'Fusion', 'Actions']);
      reviews.className = 'pr-active pr-review-requests';
      prColumn.appendChild(reviews);
    }
    const prRows = mine.map((pr) => renderPrRow(pr));
    const activePrs = wrapRack('Pull requests actives', prRows, ['Commentaires', 'Fusion', 'Actions']);
    activePrs.className = 'pr-active';
    (focus ? prColumn : workColumn).appendChild(activePrs);
    if (focus === 'pullrequests') prColumn.appendChild(renderPullRequestHistory());
  }

  function renderPullRequestHistory() {
    const history = pullRequestHistory;
    const section = h('section', { class: 'pr-history', 'aria-label': 'Mes PR récentes' }, [h('h2', {}, 'Mes PR récentes · 4 semaines')]);
    const autoError = h('p', { class: 'error', role: 'alert' });
    deploymentAutoError = autoError;
    section.appendChild(autoError);
    if (history?.error) section.appendChild(h('p', { class: 'error', role: 'alert' }, history.error));
    if (!history?.data) {
      if (history?.request) section.appendChild(h('p', { class: 'muted', role: 'status' }, 'Chargement des PR récentes…'));
      return section;
    }
    const { endDate, pullRequests, errors } = history.data;
    const formatDate = (date) => new Date(date).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
    section.appendChild(h('p', { class: 'muted' }, `PR terminées créées au cours des 4 semaines, fins de semaine incluses. Données jusqu’au ${formatDate(endDate)}.`));
    for (const error of errors) section.appendChild(h('p', { class: 'error' }, `${error.project} — ${error.section} : ${error.message}`));
    const dates = h('p', { class: 'pr-history-dates', role: 'status', 'aria-live': 'polite' });
    const pageBody = h('div', {});
    const newer = h('button', { type: 'button', onclick: () => changeWeek(-1) }, 'Plus récent');
    const older = h('button', { type: 'button', onclick: () => changeWeek(1) }, 'Plus ancien');
    section.appendChild(h('nav', { class: 'pr-history-pagination', 'aria-label': 'Semaines des PR récentes' }, [newer, dates, older]));
    section.appendChild(h('p', { class: 'pr-scroll-hint muted' }, 'Défile horizontalement pour voir les autres colonnes.'));
    section.appendChild(pageBody);
    function changeWeek(delta) {
      history.week = Math.max(0, Math.min(3, history.week + delta));
      renderWeek();
      if (delta < 0 && newer.disabled) older.focus();
      if (delta > 0 && older.disabled) newer.focus();
    }
    function renderWeek() {
      deploymentIndicators = deploymentIndicators.filter((entry) => entry.subject !== 'pullrequests');
      clearDeploymentPolling();
      autoError.textContent = '';
      const start = new Date(endDate);
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - (start.getDay() + 6) % 7 - history.week * 7);
      const next = new Date(start);
      next.setDate(next.getDate() + 7);
      const sunday = new Date(start);
      sunday.setDate(sunday.getDate() + 6);
      const weekLabels = ['Cette semaine', 'La semaine passée', 'Il y a deux semaines', 'Il y a trois semaines'];
      dates.innerHTML = '';
      dates.appendChild(h('strong', {}, weekLabels[history.week]));
      dates.appendChild(document.createTextNode(` · ${formatDate(start)} au ${formatDate(sunday)}`));
      newer.disabled = history.week === 0;
      older.disabled = history.week === 3;
      pageBody.innerHTML = '';
      const rows = pullRequests.filter((pr) => {
        const created = new Date(pr.creationDate).getTime();
        return pr.status === 'completed' && created >= start.getTime() && created < next.getTime();
      }).map((pr) => {
        const [deployment, actions] = renderDeploymentControl('pullrequests', pr, true);
        return strip({
          href: null,
          cells: [
            h('span', { class: 'c-id' }, `!${pr.id}`),
            h('span', { class: 'c-title', title: pr.title }, [
              h('a', { href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, pr.title),
            ]),
            h('span', { class: 'c-project', title: pr.repository }, pr.repository),
            h('time', { class: 'c-when', datetime: pr.creationDate, title: new Date(pr.creationDate).toLocaleString('fr-CA') }, new Date(pr.creationDate).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short' })),
            h('span', { class: 'c-deployment' }, deployment),
            h('span', { class: 'c-actions' }, actions),
          ],
        });
      });
      pageBody.appendChild(buildRackBody(rows, { dateLabel: 'Créée le', projectLabel: 'Dépôt', showDeployment: true, showState: false, showActions: true, emptyText: 'Aucune PR terminée créée cette semaine dans les projets chargés.' }));
      if (section.parentElement) void refreshDeploymentIndicators(autoError);
    }
    renderWeek();
    return section;
  }

  content.appendChild(sections);
  if (!focus) {
    const tools = h('div', { class: 'overview-tools' });
    const calendarSummary = h('div', { class: 'calendar-summary', role: 'status' }, 'Chargement du calendrier…');
    const renderCalendarSummary = (calendar) => {
      calendarSummary.innerHTML = '';
      if (!calendar?.range?.currentWeek || !calendar?.range?.today || !Array.isArray(calendar.entries)) throw new Error('Réponse du calendrier invalide.');
      const days = Array.from({ length: 5 }, (_, i) => calendarDate(calendar.range.currentWeek, i));
      const perDay = days.map((date) => {
        const dayEntries = calendar.entries.filter((entry) => entry.date === date);
        const hours = dayEntries.reduce((sum, entry) => sum + (typeof entry.hours === 'number' && Number.isFinite(entry.hours) ? entry.hours : 0), 0);
        return { date, count: dayEntries.length, hours, entries: dayEntries };
      });
      const taskKey = (entry) => entry.workItemId ? `wi-${entry.workItemId}` : `t-${String(entry.title ?? '').trim().toLowerCase()}`;
      const tasks = new Map();
      for (const day of perDay) {
        for (const entry of day.entries) {
          const key = taskKey(entry);
          const hours = typeof entry.hours === 'number' && Number.isFinite(entry.hours) ? entry.hours : 0;
          const task = tasks.get(key) ?? { key, title: entry.title || 'Sans titre', workItemId: entry.workItemId, hours: 0, color: tasks.size % CALENDAR_TASK_COLORS };
          task.hours += hours;
          tasks.set(key, task);
        }
      }
      const totalHours = perDay.reduce((sum, day) => sum + day.hours, 0);
      const totalEntries = perDay.reduce((sum, day) => sum + day.count, 0);
      const scale = Math.max(1, ...perDay.map((day) => day.hours));
      const formatHours = (value) => `${Number(value.toFixed(2)).toLocaleString('fr-CA')} h`;
      calendarSummary.appendChild(h('p', { class: 'calendar-chart-total' }, totalEntries
        ? `${formatHours(totalHours)} inscrites · ${totalEntries} ${totalEntries === 1 ? 'entrée' : 'entrées'}`
        : 'Aucune entrée cette semaine.'));
      const week = h('div', { class: 'calendar-week' });
      calendarSummary.appendChild(week);
      week.appendChild(h('div', { class: 'calendar-chart', role: 'list', 'aria-label': 'Heures inscrites par jour ouvrable' }, perDay.map((day) => {
        const isToday = day.date === calendar.range.today;
        const future = day.date > calendar.range.today;
        const label = calendarLabel(day.date, { weekday: 'long', day: 'numeric' });
        const bar = h('span', { class: 'calendar-chart-bar' }, day.entries
          .filter((entry) => typeof entry.hours === 'number' && Number.isFinite(entry.hours) && entry.hours > 0)
          .map((entry) => {
            const task = tasks.get(taskKey(entry));
            const block = h('span', { class: `calendar-chart-block task-color-${task.color}`, title: `${task.title} · ${formatHours(entry.hours)}` });
            block.style.flexGrow = String(entry.hours);
            return block;
          }));
        bar.style.height = `${day.hours ? Math.max(6, (day.hours / scale) * 100) : 0}%`;
        return h('div', {
          class: `calendar-chart-day${isToday ? ' is-today' : ''}${future ? ' is-future' : ''}`, role: 'listitem',
          'aria-label': `${label}${isToday ? ', aujourd’hui' : ''} : ${day.count ? `${formatHours(day.hours)}, ${day.count} ${day.count === 1 ? 'entrée' : 'entrées'}` : 'aucune entrée'}`,
        }, [
          h('span', { class: 'calendar-chart-value', 'aria-hidden': 'true' }, day.hours ? formatHours(day.hours) : day.count ? `${day.count} ent.` : '—'),
          h('span', { class: 'calendar-chart-track', 'aria-hidden': 'true' }, bar),
          h('span', { class: 'calendar-chart-label', 'aria-hidden': 'true' }, calendarLabel(day.date, { weekday: 'short' }).replace('.', '')),
        ]);
      })));
      const legendTasks = [...tasks.values()].filter((task) => task.hours > 0).sort((a, b) => b.hours - a.hours);
      if (legendTasks.length) {
        const shown = legendTasks.slice(0, 6);
        const legendHours = legendTasks.reduce((sum, task) => sum + task.hours, 0);
        week.appendChild(h('div', { class: 'calendar-week-tasks' }, [
          h('h3', {}, 'Répartition par tâche'),
          h('ul', { class: 'calendar-chart-legend', 'aria-label': 'Heures par tâche cette semaine' }, [
          ...shown.map((task) => {
            const tag = /^\[([^\]]{1,12})\]\s*/.exec(task.title);
            let name = tag ? task.title.slice(tag[0].length) : task.title;
            if (task.workItemId) name = name.replace(new RegExp(`^#?${task.workItemId}\\s*[-–:·]?\\s*`), '');
            // Seul le segment avant le premier « - » espacé est gardé (ex. « Données Entreprise »), sans couper « M-Files ».
            name = name.split(/\s+[-–—]\s+/)[0].replace(/\s+/g, ' ').trim() || task.title;
            const fullTitle = task.workItemId ? `#${task.workItemId} ${task.title}` : task.title;
            return h('li', { title: `${fullTitle} · ${formatHours(task.hours)}` }, [
              h('span', { class: `calendar-chart-swatch task-color-${task.color}`, 'aria-hidden': 'true' }),
              h('span', { class: 'calendar-chart-task' }, [
                ...(task.workItemId ? [h('span', { class: 'calendar-chart-task-id' }, `#${task.workItemId}`)] : []),
                ...(tag ? [h('span', { class: 'calendar-chart-task-tag' }, tag[1])] : []),
                h('span', { class: 'calendar-chart-task-name' }, name),
              ]),
              h('span', { class: 'calendar-chart-task-hours' }, formatHours(task.hours)),
              h('span', { class: 'calendar-chart-share', 'aria-hidden': 'true' },
                h('span', { class: `task-color-${task.color}`, style: `width:${Math.round((task.hours / legendHours) * 100)}%` })),
            ]);
          }),
          ...(legendTasks.length > shown.length ? [h('li', { class: 'muted' }, `+ ${legendTasks.length - shown.length} autre${legendTasks.length - shown.length > 1 ? 's' : ''}`)] : []),
          ]),
        ]));
      }
    };
    api('/api/calendar?overview=1').then(renderCalendarSummary).catch((error) => {
      calendarSummary.textContent = `Calendrier indisponible : ${error.message}. Ouvre le calendrier pour réessayer.`;
      calendarSummary.className = 'calendar-summary error';
    });
    tools.appendChild(h('section', { class: 'quick-actions today-action', 'aria-labelledby': 'today-action-heading' }, [
      h('div', {}, [h('h2', { id: 'today-action-heading' }, 'Calendrier · cette semaine'), calendarSummary]),
      h('button', { type: 'button', onclick: () => navigate('calendar') }, 'Ouvrir le calendrier'),
    ]));
    prColumn.appendChild(tools);
  }
  for (const update of effortIndicators) update();
  renderShell(focus ?? 'overview', content, true, topbarRefresh);
  void loadNoteCounts(noteIndicators, noteStatus);
  void refreshDeploymentIndicators(deploymentAutoError);
  void refreshInvestigationIndicators();
}

function renderDeploymentControl(subject, item, groupActions = false) {
  const isPr = subject === 'pullrequests';
  const status = h('span', { class: 'deployment-status', role: 'status' }, 'Chargement…');
  const button = h('button', {
    ...(isPr ? { class: 'deployment-icon' } : {}),
    type: 'button', title: 'Consulter ou relancer la vérification du déploiement',
    'aria-label': `Vérifier le déploiement de ${isPr ? `la PR !${item.id}` : `#${item.id}`}`,
    onclick: () => openDeployment(subject, item),
  }, isPr ? [icon('search', { size: 18 }), h('span', { class: 'deployment-icon-label' }, 'Déploiement')] : 'Déploiement');
  deploymentIndicators.push({ subject, item, id: item.id, status, button });
  if (groupActions) return [
    h('span', { class: 'deployment-control' }, status),
    renderRowActions(`la PR !${item.id}`, [button, renderNoteButton('pullrequest', item)]),
  ];
  return h('span', { class: 'deployment-control' }, [button, status]);
}

function updateDeploymentIndicator(entry, job, error = '', auto = null) {
    const labels = { deployed: 'Déployé', not_deployed: 'Non déployé', unknown: 'À confirmer' };
    const status = entry.status;
    const label = error ? 'Statut indisponible' : !job ? auto?.state === 'queued' ? 'En attente' : auto?.state === 'blocked' ? 'Configuration requise' : 'À vérifier'
      : job.status === 'running' ? job.permission || job.waitingPermission ? 'Autorisation requise' : 'En cours' : job.status === 'failed' ? 'Échec'
        : job.status === 'cancelled' ? 'Annulé' : labels[job.verdict] ?? 'Résultat à consulter';
    const verdict = !error && job?.status === 'completed' && ['deployed', 'not_deployed'].includes(job.verdict) ? job.verdict : 'neutral';
    status.className = `deployment-status ${verdict}`;
    status.textContent = label;
    if (entry.subject === 'pullrequests') {
      entry.button.className = `deployment-icon${verdict === 'deployed' ? ' deployed' : ''}`;
      entry.button.innerHTML = '';
      entry.button.appendChild(icon(verdict === 'deployed' ? 'check' : 'search', { size: 18 }));
      entry.button.appendChild(h('span', { class: 'deployment-icon-label' }, 'Déploiement'));
    }
    const date = job?.finishedAt && Number.isFinite(Date.parse(job.finishedAt))
      ? new Date(job.finishedAt).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    const context = [entry.subject === 'workitems' ? job?.environment : '', date].filter(Boolean).join(' · ');
    if (context) status.appendChild(h('small', {}, context));
    status.setAttribute('title', error || (job ? 'Résultat Copilot : ouvre la vérification pour consulter les preuves et les limites.' : auto?.reason || 'Aucune vérification enregistrée.'));
    if (!job && auto?.reason && ['queued', 'blocked'].includes(auto.state)) status.setAttribute('tabindex', '0');
    else status.removeAttribute('tabindex');
}

function isCurrentWeekDeploymentCandidate(item) {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  const created = new Date(item.creationDate).getTime();
  return item.status === 'completed' && created >= start.getTime() && created <= now.getTime();
}

function clearDeploymentPolling() {
  deploymentPollGeneration++;
  if (deploymentPollTimer !== null) window.clearTimeout(deploymentPollTimer);
  deploymentPollTimer = null;
}

async function refreshDeploymentIndicators(autoError = null) {
  const indicators = deploymentIndicators;
  const revision = state.azureConnectionRevision;
  const account = state.azure?.accountKey;
  const generation = deploymentPollGeneration;
  if (!indicators.length) return;
  const current = () => generation === deploymentPollGeneration && indicators === deploymentIndicators && revision === state.azureConnectionRevision && account === state.azure?.accountKey && !azureDisconnected();
  if (!account || !revision) {
    for (const entry of indicators) updateDeploymentIndicator(entry, null, 'Actualise Azure DevOps pour consulter les résultats.');
    return;
  }
  try {
    let autoEnabled = false;
    for (const subject of ['workitems', 'pullrequests']) {
      const entries = indicators.filter((entry) => entry.subject === subject);
      const ids = [...new Set(entries.map((entry) => entry.id))];
      for (let index = 0; index < ids.length; index += 200) {
        const result = await api(`/api/copilot/deployments?subject=${subject}&ids=${ids.slice(index, index + 200).join(',')}`);
        if (!current()) return;
        if (result.azureConnectionRevision !== revision || !result.deployments || typeof result.deployments !== 'object') {
          throw new Error('Réponse de déploiement invalide ou connexion modifiée.');
        }
        if (subject === 'pullrequests') {
          autoEnabled ||= result.autoDeploymentEnabled === true;
          if (autoError) autoError.textContent = result.autoDeploymentError ? `Vérification automatique indisponible : ${result.autoDeploymentError}. Utilise Actualiser pour réessayer.` : '';
        }
        for (const entry of entries.filter((entry) => ids.slice(index, index + 200).includes(entry.id))) {
          if (!Object.hasOwn(result.deployments, entry.id)) throw new Error('Résultat de déploiement manquant.');
          const job = result.deployments[entry.id];
          const auto = subject === 'pullrequests' && isCurrentWeekDeploymentCandidate(entry.item) ? result.autoDeployments?.[entry.id] : null;
          updateDeploymentIndicator(entry, job, !job && result.autoDeploymentError ? `Vérification automatique indisponible : ${result.autoDeploymentError}` : '', auto);
          if (job?.status === 'running' && entry.subject === 'pullrequests') trackInlineDeployment(entry.subject, entry.item);
        }
      }
    }
    if (autoEnabled && current() && state.dashboardVisible && state.activeNav === 'pullrequests') {
      deploymentPollTimer = window.setTimeout(() => {
        deploymentPollTimer = null;
        if (current() && state.dashboardVisible && state.activeNav === 'pullrequests') void refreshDeploymentIndicators(autoError);
      }, 5000);
    }
  } catch (error) {
    if (current()) for (const entry of indicators) updateDeploymentIndicator(entry, null, `Impossible de charger le statut : ${error.message}`);
  }
}

function clearInvestigationPolling() {
  if (investigationTimer !== null) window.clearTimeout(investigationTimer);
  investigationTimer = null;
}
function renderInvestigationControl(item) {
  const button = renderInvestigateButton(item);
  button.className = 'investigation-status';
  investigationIndicators.push({ id: item.id, button });
  return button;
}
async function refreshInvestigationIndicators() {
  const indicators = investigationIndicators, revision = state.azureConnectionRevision, account = state.azure?.accountKey;
  if (!indicators.length) return;
  const current = () => indicators === investigationIndicators && revision === state.azureConnectionRevision && account === state.azure?.accountKey && state.activeNav === 'workitems';
  const update = (entry, value, error = '') => {
    const job = value?.job, auto = value?.auto;
    let label = 'Investiguer', detail = 'Investiguer ce bug en lecture seule.', kind = 'unknown';
    if (error) { label = 'Statut indisponible'; detail = error + ' Actualise les tâches pour réessayer.'; }
    else if (job?.status === 'running') { label = job.waitingPermission ? 'Autorisation requise' : 'En cours'; detail = job.progress || label; kind = 'pending'; }
    else if (job?.status === 'completed') {
      label = (Number.isSafeInteger(job.causeCount) ? job.causeCount : '—') + ' causes · ' + (Number.isSafeInteger(job.confirmedCount) ? job.confirmedCount : '—') + ' confirmées' + (job.fixAvailable ? ' · Correctif proposé' : '');
      detail = 'Ouvre l’investigation pour consulter les résultats et leurs limites.'; kind = 'passed';
    } else if (job?.status === 'failed' || job?.status === 'cancelled') { label = job.status === 'failed' ? 'Échec' : 'Annulée'; detail = label; kind = job.status === 'failed' ? 'failed' : 'unknown'; }
    else if (auto?.state === 'blocked') { label = 'Bloquée'; detail = auto.reason || 'Raison indisponible'; kind = 'failed'; }
    else if (auto?.state === 'queued' || auto?.state === 'started') { label = auto.state === 'queued' ? 'En file' : 'Démarrée'; detail = auto.reason || label; kind = 'pending'; }
    else if (job || auto) { label = 'État inconnu'; detail = 'Ouvre l’investigation pour vérifier son état.'; }
    entry.button.className = 'investigation-status ' + kind + (job?.waitingPermission ? ' permission' : '');
    entry.button.innerHTML = '';
    const glyph = icon({ passed: 'check', failed: 'cross', pending: 'clock' }[kind] ?? 'info', { size: 14 }); glyph.setAttribute('aria-hidden', 'true');
    entry.button.appendChild(glyph); entry.button.appendChild(document.createTextNode(label));
    entry.button.setAttribute('title', detail);
    entry.button.setAttribute('aria-label', label === 'Investiguer' ? 'Investiguer #' + entry.id : 'Investigation #' + entry.id + ' : ' + label + '. ' + detail);
  };
  if (!account || !revision) { for (const entry of indicators) update(entry, null, 'Connexion Azure DevOps indisponible.'); return; }
  let pending = false;
  try {
    const ids = [...new Set(indicators.map((entry) => entry.id))];
    for (let index = 0; index < ids.length; index += 200) {
      const batch = ids.slice(index, index + 200);
      const result = await api('/api/copilot/investigations?ids=' + batch.join(','));
      if (!current()) return;
      if (result.azureConnectionRevision !== revision || !result.investigations || typeof result.investigations !== 'object') throw new Error('Réponse invalide ou connexion modifiée.');
      for (const entry of indicators.filter((item) => batch.includes(item.id))) {
        if (!Object.hasOwn(result.investigations, entry.id)) throw new Error('Résultat manquant.');
        const value = result.investigations[entry.id]; update(entry, value);
        if (value?.job?.status === 'running' || ['queued', 'started'].includes(value?.auto?.state)) pending = true;
      }
    }
  } catch (error) { if (current()) for (const entry of indicators) update(entry, null, 'Impossible de charger le statut : ' + error.message); return; }
  if (current() && pending) investigationTimer = window.setTimeout(() => { investigationTimer = null; void refreshInvestigationIndicators(); }, 10000);
}

function buildRackBody(rows, { dateLabel = '', projectLabel = 'Projet', showTimes = false, showDeployment = false, showState = true, showPrDetails = false, showActions = false, prColumns = ['Commentaires', 'Fusion'], emptyText = 'Rien ici pour le moment.' } = {}) {
  const table = showPrDetails || showTimes || showActions;
  const workTable = showTimes || (showActions && !showDeployment);
  const rack = h('div', table ? { class: 'rack', role: 'region', 'aria-label': workTable ? 'Tableau des éléments de travail, défilement horizontal' : 'Tableau des pull requests, défilement horizontal', tabindex: '0' } : { class: 'rack' });
  const header = h('div', { class: 'rack-head' }, [
      h('span', { class: 'c-id' }, 'ID'),
      h('span', { class: 'c-title' }, 'Titre'),
      ...(projectLabel ? [h('span', { class: 'c-project' }, projectLabel)] : []),
      ...(showTimes ? [h('span', { class: 'c-analyst', title: 'Créateur de l’élément dans Azure DevOps' }, 'Analyste (créateur)')] : []),
      ...(showTimes ? [h('span', { class: 'c-workload' }, 'Type de tâche')] : []),
      ...(showState ? [h('span', { class: 'c-state' }, 'État')] : []),
      ...(showTimes ? [h('span', { class: 'c-investigation' }, 'Investigation')] : []),
      ...(showTimes ? [h('span', { class: 'c-time-estimate' }, 'Estimation'), h('span', { class: 'c-subtask-estimate', title: 'Valeurs disponibles, Azure sauf indication contraire' }, 'Estimé sous-tâches'), h('span', { class: 'c-remaining' }, 'Restant (Azure)'), h('span', { class: 'c-spent' }, 'Complété (Azure)')] : []),
      ...(showPrDetails ? prColumns.map((label) => h('span', {}, label)) : dateLabel ? [h('span', { class: 'c-when' }, dateLabel)] : []),
      ...(showDeployment ? [h('span', { class: 'c-deployment' }, 'Déploiement')] : []),
      ...(showActions ? [h('span', { class: 'c-actions' }, 'Actions')] : []),
  ]);
  let body = rack;
  if (table) {
    header.setAttribute('role', 'row');
    for (const cell of header.children) cell.setAttribute('role', 'columnheader');
    body = h('div', { role: 'table', 'aria-label': workTable ? 'Éléments de travail' : 'Pull requests' });
    body.appendChild(header);
    rack.appendChild(body);
  } else rack.appendChild(header);
  if (rows.length === 0) {
    body.appendChild(table
      ? h('div', { role: 'row' }, h('div', { class: 'empty', role: 'cell', 'aria-colspan': String(header.children.length) }, emptyText))
      : h('div', { class: 'empty' }, emptyText));
  } else {
    rows.forEach((row) => {
      if (showPrDetails || showDeployment) {
        row.setAttribute('role', 'row');
        row.children[0].setAttribute('aria-hidden', 'true');
        row.children[1].setAttribute('role', 'presentation');
        for (const cell of row.children[1].children) cell.setAttribute('role', 'cell');
      }
      body.appendChild(row);
    });
  }
  return rack;
}

function wrapRack(title, rows, prColumns) {
  const wrap = h('div', {});
  wrap.appendChild(h('h2', {}, title));
  wrap.appendChild(h('p', { class: 'pr-scroll-hint muted' }, 'Défile horizontalement pour voir les autres colonnes.'));
  wrap.appendChild(buildRackBody(rows, { projectLabel: 'Dépôt', showState: false, showPrDetails: true, ...(prColumns ? { prColumns } : {}) }));
  return wrap;
}

function renderWorkItemsSection(groups, focus) {
  const showRepositories = focus === 'workitems';
  timeIndicators = [];
  const wrap = h('div', { class: showRepositories ? 'work-items-repositories' : 'work-items-overview' });
  const heading = h('h2', {}, 'Éléments de travail');
  const overviewHeader = showRepositories ? null : h('div', { class: 'overview-work-header' }, heading);
  wrap.appendChild(overviewHeader ?? heading);
  if (showRepositories) {
    wrap.appendChild(renderRepositoryProgress());
    if (typeof state.azure?.accountKey === 'string') refreshRepositoryAssociations();
    refreshEstimates(groups);
    const timeStatus = h('p', { class: 'error', role: 'status' });
    timeStatus.hidden = true;
    timeIndicators.push(() => {
      timeStatus.textContent = estimateTracking?.error || '';
      timeStatus.hidden = !estimateTracking?.error;
    });
    wrap.appendChild(timeStatus);
  }

  const states = Array.from(new Set(groups.map((group) => group.item.state))).sort();
  const filterKey = focus === 'workitems' ? 'workItemFilter' : 'overviewFilter';
  if (state[filterKey] !== 'all' && state[filterKey] !== MY_COURT_FILTER && state[filterKey] !== ANALYST_FILTER && !states.includes(state[filterKey])) {
    state[filterKey] = MY_COURT_FILTER;
  }

  function chip(value, label, count) {
    const active = state[filterKey] === value;
    return h(
      'button',
      {
        type: 'button',
        class: active ? 'filter-chip active' : 'filter-chip',
        onclick: () => {
          state[filterKey] = value;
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
  ]);
  (overviewHeader ?? wrap).appendChild(filterRow);
  if (focus === 'workitems') {
    const additionalFilters = h('div', { class: 'filter-row additional-filters', id: 'additional-work-item-filters' }, [
      chip('all', 'Tous', groups.length),
    ]);
    for (const s of states) {
      additionalFilters.appendChild(chip(s, s, grouped((i) => i.state === s).length));
    }
    additionalFilters.hidden = !state.workItemFiltersExpanded;
    const selected = state[filterKey] === MY_COURT_FILTER || state[filterKey] === ANALYST_FILTER
      ? '' : ` · ${state[filterKey] === 'all' ? 'Tous' : state[filterKey]}`;
    const toggle = h('button', {
      type: 'button', class: 'filter-chip filter-toggle',
      'aria-expanded': String(state.workItemFiltersExpanded),
      'aria-controls': 'additional-work-item-filters',
      onclick: () => {
        state.workItemFiltersExpanded = !state.workItemFiltersExpanded;
        additionalFilters.hidden = !state.workItemFiltersExpanded;
        toggle.setAttribute('aria-expanded', String(state.workItemFiltersExpanded));
      },
    }, `Autres filtres${selected}`);
    filterRow.appendChild(toggle);
    wrap.appendChild(additionalFilters);
  }

  const predicate = state[filterKey] === MY_COURT_FILTER ? isInMyCourt
    : state[filterKey] === ANALYST_FILTER ? isTestableByAnalyst
    : state[filterKey] === 'all' ? () => true : (i) => i.state === state[filterKey];
  wrap.appendChild(h('p', { class: 'pr-scroll-hint muted' }, 'Défile horizontalement pour voir les autres colonnes.'));
  wrap.appendChild(buildRackBody(grouped(predicate).map((group) => renderWorkItemGroup(group, showRepositories)), { projectLabel: showRepositories ? 'Dépôts concernés' : null, showTimes: showRepositories, showActions: true }));
  if (showRepositories) for (const update of timeIndicators) update();
  return wrap;
}

// ---------- charger la dernière note pour affichage dans le tableau ----------
async function loadLastNoteForWorkItem(itemId) {
  try {
    const cached = lastNoteCache.get(itemId);
    if (cached !== undefined) return cached; // null ou { day, text }
    
    const result = await api(`/api/notes/workitem/${itemId}`);
    if (!Array.isArray(result.notes)) throw new Error('Format de réponse invalide');
    
    // Trouver la note la plus récente (triée par jour DESC, puis createdAt DESC)
    const sorted = [...result.notes].sort((a, b) => {
      const dayDiff = b.day.localeCompare(a.day);
      if (dayDiff !== 0) return dayDiff;
      return b.createdAt.localeCompare(a.createdAt);
    });
    
    const lastNote = sorted[0] ? { day: sorted[0].day, text: sorted[0].text } : null;
    lastNoteCache.set(itemId, lastNote);
    return lastNote;
  } catch (error) {
    lastNoteCache.set(itemId, null);
    return null;
  }
}

// ---------- notes personnelles locales ----------
function renderNoteButton(subject, item) {
  const glyph = icon('ticket', { size: 15 });
  glyph.setAttribute('aria-hidden', 'true');
  const badge = h('span', { class: 'note-badge' });
  const button = h('button', { type: 'button', class: 'note-button', onclick: () => openNotes(subject, item, button.actionTrigger || button) }, [glyph, 'Note', badge]);
  const update = (count, error = '') => {
    badge.hidden = !count;
    badge.textContent = count ? String(count) : '';
    button.noteSummary = error ? 'Nombre de notes indisponible ou en chargement.' : `${count} note${count === 1 ? '' : 's'} personnelle${count === 1 ? '' : 's'}.`;
    button.updateActionCount?.(count, button.noteSummary);
    button.setAttribute('aria-label', `Notes pour ${item.title} · ${error ? 'nombre indisponible' : `${count} note${count === 1 ? '' : 's'}`}`);
    button.setAttribute('title', error || 'Notes personnelles');
  };
  noteIndicators.push({ subject, id: item.id, update });
  update(0, 'Chargement du nombre de notes…');
  button.setAttribute('aria-label', `Notes pour ${item.title} · nombre en chargement`);
  return button;
}

async function loadNoteCounts(indicators, status) {
  const versions = new Map(noteCountsVersions);
  await Promise.all(['workitem', 'pullrequest'].map(async (subject) => {
    try {
      const result = await api(`/api/notes/${subject}`);
      if (!result.counts || typeof result.counts !== 'object') throw new Error('Réponse invalide');
      if (indicators !== noteIndicators) return;
      indicators.filter((entry) => entry.subject === subject && versions.get(entry.subject + ':' + entry.id) === noteCountsVersions.get(entry.subject + ':' + entry.id)).forEach((entry) => entry.update(result.counts[entry.id] || 0));
    } catch (error) {
      if (indicators !== noteIndicators) return;
      indicators.filter((entry) => entry.subject === subject && versions.get(entry.subject + ':' + entry.id) === noteCountsVersions.get(entry.subject + ':' + entry.id)).forEach((entry) => entry.update(0, error.message));
      status.textContent = 'Nombre de notes indisponible. Ouvre les notes ou actualise la page pour réessayer.';
    }
  }));
}

function openNotes(subject, item, opener) {
  const base = `/api/notes/${subject}/${item.id}`;
  const dialog = h('dialog', { class: 'implementation-dialog notes-dialog', 'aria-labelledby': 'notes-heading' });
  const list = h('div', { class: 'notes-list', 'aria-live': 'polite' }, 'Chargement des notes…');
  const error = h('p', { class: 'error', role: 'alert' });
  const text = h('textarea', { rows: '4', maxlength: '10000', required: '', 'aria-label': 'Texte de la note' });
  const day = h('input', { type: 'date', required: '', 'aria-label': 'Jour de la note' });
  const now = new Date();
  day.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const submit = h('button', { type: 'submit', class: 'primary' }, 'Ajouter la note');
  const form = h('form', { class: 'notes-form' }, [h('h3', {}, 'Ajouter une note'), h('label', { class: 'calendar-field' }, [h('span', {}, 'Note'), text]), h('label', { class: 'calendar-field' }, [h('span', {}, 'Jour'), day]), submit]);
  form.hidden = true;
  let notes = [], busy = false;
  const updateBadge = () => { const key = `${subject}:${item.id}`; noteCountsVersions.set(key, (noteCountsVersions.get(key) || 0) + 1); noteIndicators.filter((entry) => entry.subject === subject && entry.id === item.id).forEach((entry) => entry.update(notes.length)); };
  const fail = (problem) => { error.textContent = problem.message; showToast(`Notes : ${problem.message}`, 'error'); };
  const draw = () => {
    list.innerHTML = '';
    if (!notes.length) list.appendChild(h('p', { class: 'muted' }, 'Aucune note pour le moment.'));
    for (const note of [...notes].sort((a, b) => b.day.localeCompare(a.day) || b.createdAt.localeCompare(a.createdAt))) {
      const edit = h('button', { type: 'button' }, 'Modifier');
      const remove = h('button', { type: 'button' }, 'Supprimer');
      const entry = h('article', { class: 'note-entry' }, [h('time', { datetime: note.day }, note.day), h('p', { class: 'note-text' }, note.text), h('div', { class: 'notes-actions' }, renderRowActions(`la note du ${note.day}`, [edit, remove]))]);
      edit.addEventListener('click', () => {
        const editedText = h('textarea', { rows: '4', maxlength: '10000', required: '', 'aria-label': 'Texte modifié' }); editedText.value = note.text;
        const editedDay = h('input', { type: 'date', required: '', 'aria-label': 'Jour modifié' }); editedDay.value = note.day;
        const save = h('button', { type: 'submit', class: 'primary' }, 'Enregistrer');
        const editor = h('form', { class: 'notes-form' }, [h('label', { class: 'calendar-field' }, [h('span', {}, 'Note'), editedText]), h('label', { class: 'calendar-field' }, [h('span', {}, 'Jour'), editedDay]), h('div', { class: 'notes-actions' }, [save, h('button', { type: 'button', onclick: draw }, 'Annuler')])]);
        editor.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (busy || !window.confirm('Enregistrer les modifications de cette note ?')) return;
          busy = true; save.disabled = true; error.textContent = '';
          try { const result = await api(`${base}/${encodeURIComponent(note.id)}`, { method: 'PUT', body: { text: editedText.value, day: editedDay.value } }); notes = notes.map((n) => n.id === note.id ? result.note : n); draw(); showToast('Note modifiée.'); }
          catch (problem) { fail(problem); } finally { busy = false; save.disabled = false; }
        });
        entry.innerHTML = ''; entry.appendChild(editor); editedText.focus();
      });
      remove.addEventListener('click', async () => {
        if (busy || !window.confirm('Supprimer cette note ?')) return;
        busy = true; remove.disabled = true; error.textContent = '';
        try { await api(`${base}/${encodeURIComponent(note.id)}`, { method: 'DELETE', body: {} }); notes = notes.filter((n) => n.id !== note.id); updateBadge(); draw(); showToast('Note supprimée.'); }
        catch (problem) { fail(problem); } finally { busy = false; remove.disabled = false; }
      });
      list.appendChild(entry);
    }
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); if (busy) return;
    busy = true; submit.disabled = true; error.textContent = '';
    try { const result = await api(base, { method: 'POST', body: { text: text.value, day: day.value } }); notes.push(result.note); text.value = ''; updateBadge(); draw(); showToast('Note ajoutée.'); }
    catch (problem) { fail(problem); } finally { busy = false; submit.disabled = false; }
  });
  dialog.appendChild(h('h2', { id: 'notes-heading' }, `Notes · ${item.title}`));
  dialog.appendChild(h('p', { class: 'muted' }, 'Ces notes restent uniquement sur ce poste ; elles ne sont pas envoyées à Azure ni à Copilot.'));
  dialog.appendChild(error); dialog.appendChild(list); dialog.appendChild(form);
  dialog.appendChild(h('button', { type: 'button', onclick: () => dialog.close() }, 'Fermer'));
  dialog.addEventListener('close', () => { closeOpenActions?.(); dialog.remove(); opener.focus(); });
  appEl.appendChild(dialog); dialog.showModal();
  api(base).then((result) => { notes = result.notes; updateBadge(); draw(); form.hidden = false; if (dialog.open) text.focus(); }).catch((problem) => { list.textContent = 'Impossible de charger les notes. Ferme et rouvre le panneau pour réessayer.'; fail(problem); });
}
// ---------- associations des dépôts ----------

function clearRepositoryTracking() {
  if (repositoryTracking?.timer !== null && repositoryTracking?.timer !== undefined) window.clearInterval(repositoryTracking.timer);
  repositoryTracking = null;
}

function updateRepositoryIndicators() {
  for (const update of repositoryIndicators) update();
}

function repositoryRetained(association) {
  return association?.confirmed || (association?.accepted === true && repositoryTracking?.data?.autoRepositoryDetection !== false);
}

function renderRepositoryActions(item) {
  const configure = h('button', {
    type: 'button', 'data-action-label': 'Configurer le dépôt', 'data-action-icon': 'wrench',
    onclick: () => openRepositorySettings(item, configure),
  }, 'Configurer le dépôt');
  const update = () => {
    const tracking = repositoryTracking;
    const association = tracking?.data?.items[item.id];
    const busy = tracking?.confirming?.has(item.id);
    configure.disabled = !association || !!busy;
  };
  repositoryIndicators.push(update);
  update();
  return [configure];
}

function openRepositorySettings(item, opener) {
  const tracking = repositoryTracking;
  const association = tracking?.data?.items[item.id];
  if (!association) {
    showToast('Les dépôts ne sont pas encore disponibles. Actualise la recherche.', 'error');
    return;
  }
  const candidates = association.suggestions ?? association.matches;
  const selected = new Set(association.matches.map((match) => match.repository.id));
  const trigger = opener?.actionTrigger || opener;
  const analysisPanel = trigger?.closest('[aria-labelledby="analysis-repositories-heading"]');
  const dialog = h('dialog', { class: 'implementation-dialog repository-settings-dialog', 'aria-labelledby': `repository-settings-${item.id}` });
  const notice = h('p', { class: 'error', role: 'alert' });
  const save = h('button', { type: 'button', class: 'primary' }, 'Enregistrer la sélection');
  const reject = h('button', { type: 'button' }, 'Aucun de ces dépôts');
  const cancel = h('button', { type: 'button', onclick: () => dialog.close() }, 'Annuler');
  const reset = association.confirmed ? h('button', { type: 'button' }, 'Annuler la validation') : null;
  let busy = false;
  const choices = h('fieldset', {}, h('legend', {}, 'Dépôts concernés'));
  const controls = [];
  for (const match of candidates) {
    const input = h('input', { type: 'checkbox' });
    input.checked = selected.has(match.repository.id);
    input.addEventListener('change', () => {
      if (input.checked) selected.add(match.repository.id);
      else selected.delete(match.repository.id);
    });
    controls.push(input);
    choices.appendChild(h('label', { class: 'implementation-choice' }, [
      input, h('span', {}, [match.repository.name, h('span', { class: 'repository-source' }, match.repository.project ? ` · ${match.repository.project}` : '')]),
    ]));
  }
  const submit = async (ids) => {
    if (busy) return;
    if (tracking !== repositoryTracking || tracking.revision !== state.azureConnectionRevision) {
      notice.textContent = 'La connexion Azure DevOps a changé. Ferme ce panneau et actualise les tâches.';
      return;
    }
    const focused = document.activeElement;
    busy = true;
    const allControls = [save, reject, cancel, ...controls, ...(reset ? [reset] : [])];
    for (const control of allControls) control.disabled = true;
    dialog.focus();
    notice.textContent = '';
    try {
      if (await confirmRepositoryAssociation(item, ids)) {
        dialog.close();
        showToast(ids === null
          ? 'Validation annulée. Ton choix manuel a été supprimé.'
          : ids.length ? 'Dépôts validés par toi.' : 'Dépôts invalidés. Ce choix est conservé après actualisation.');
      } else {
        notice.textContent = tracking.confirmError?.message || 'Le contexte a changé. Ferme ce panneau et réessaie.';
      }
    } finally {
      busy = false;
      for (const control of allControls) control.disabled = false;
      save.disabled = !candidates.length;
      if (dialog.open && allControls.includes(focused) && !focused.disabled) focused.focus();
    }
  };
  save.disabled = !candidates.length;
  save.addEventListener('click', () => submit([...selected]));
  reject.addEventListener('click', () => submit([]));
  reset?.addEventListener('click', () => submit(null));
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    const focusTarget = trigger?.isConnected !== false ? trigger
      : analysisPanel?.querySelector('.row-actions-trigger') || analysisPanel?.querySelector('h2');
    focusTarget?.focus();
  });
  dialog.appendChild(h('h2', { id: `repository-settings-${item.id}` }, `Dépôt concerné · #${item.id}`));
  dialog.appendChild(h('p', { class: 'muted' }, tracking.data.autoRepositoryDetection === false
    ? 'La détection automatique est désactivée : ses résultats ne sont pas retenus. Ton choix manuel est prioritaire et reste enregistré. Si aucun dépôt ne convient, ajoute le bon lien dans Azure DevOps avant de relancer la détection.'
    : 'La détection est retenue par défaut. Ton choix manuel est prioritaire et reste enregistré. Si aucun dépôt ne convient, ajoute le bon lien dans Azure DevOps avant de relancer la détection.'));
  if (candidates.length) dialog.appendChild(choices);
  else dialog.appendChild(h('p', { class: 'muted' }, 'Aucun dépôt proposé pour cet élément.'));
  if (reset) dialog.appendChild(h('p', { class: 'muted' }, tracking.data.autoRepositoryDetection === false
    ? 'Annuler la validation supprime ton choix manuel et revient au résultat automatique, qui ne sera pas retenu tant que la détection est désactivée.'
    : 'Annuler la validation supprime ton choix manuel et revient au résultat de la détection automatique.'));
  dialog.appendChild(notice);
  dialog.appendChild(h('div', { class: 'row' }, [save, reject, ...(reset ? [reset] : []), cancel]));
  appEl.appendChild(dialog);
  dialog.showModal();
  (controls[0] ?? reject).focus();
}

function repositoriesVisible() {
  return (state.dashboardVisible && state.activeNav === 'workitems')
    || /^(?:analysis|investigation):\d+$/.test(state.activeNav);
}

function renderAnalysisRepositories(id) {
  const contents = h('div', { class: 'repository-analysis-content' });
  const selected = new Set();
  let lastRender = '';
  let lastCandidates = '';
  const panel = h('section', { class: 'copilot-panel', 'aria-labelledby': 'analysis-repositories-heading' }, [
    h('h2', { id: 'analysis-repositories-heading', tabindex: '-1' }, 'Dépôts concernés'),
    h('p', { class: 'muted' }, 'Vérifie les dépôts associés à cette tâche avant de travailler sur son code.'),
    contents,
  ]);
  const update = () => {
    const tracking = repositoryTracking;
    const association = tracking?.data?.items[id];
    const snapshot = JSON.stringify([association, tracking?.error, tracking?.confirming?.has(id), tracking?.confirmError?.id === id && tracking.confirmError.message]);
    if (snapshot === lastRender) return;
    lastRender = snapshot;
    const candidates = JSON.stringify([association?.confirmed, association?.matches.map((match) => match.repository.id)]);
    if (candidates !== lastCandidates) { selected.clear(); lastCandidates = candidates; }
    contents.innerHTML = '';
    if (!association) {
      contents.appendChild(h('p', { class: 'muted' }, tracking?.error
        ? `Recherche indisponible : ${tracking.error}`
        : 'Aucun dépôt disponible ici. Actualise la recherche depuis la liste des tâches.'));
      return;
    }
    if (repositoryRetained(association)) {
      contents.appendChild(h('p', { class: 'muted' }, association.matches.length
        ? association.confirmed ? 'Dépôts validés par toi.' : 'Dépôts détectés automatiquement.'
        : 'Aucun dépôt correspondant validé par toi.'));
      for (const match of association.matches) {
        contents.appendChild(h('p', {}, h('a', { href: match.repository.url, target: '_blank', rel: 'noopener noreferrer' }, match.repository.name)));
      }
      contents.appendChild(renderRowActions(`#${id}`, renderRepositoryActions({ id })));
    } else if (association.matches.length) {
      const save = h('button', {
        type: 'button', ...(tracking.confirming?.has(id) ? { disabled: 'true' } : {}),
        onclick: () => confirmRepositoryAssociation({ id }, [...selected]),
      }, 'Confirmer la sélection');
      contents.appendChild(h('p', { class: 'muted' }, 'Sélectionne les dépôts pertinents ; une sélection vide signifie qu’aucun ne convient.'));
      for (const match of association.matches) {
        const checkbox = h('input', { type: 'checkbox' });
        checkbox.checked = selected.has(match.repository.id);
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) selected.add(match.repository.id);
          else selected.delete(match.repository.id);
        });
        contents.appendChild(h('label', { class: 'analysis-repository-option' }, [
          checkbox,
          h('span', {}, [
            h('a', { href: match.repository.url, target: '_blank', rel: 'noopener noreferrer' }, match.repository.name),
            h('span', { class: 'repository-source' }, [match.repository.project, match.reason].filter(Boolean).join(' · ')),
          ]),
        ]));
      }
      contents.appendChild(save);
    } else {
      contents.appendChild(h('p', { class: 'muted' }, 'Aucun dépôt proposé pour cette tâche.'));
      contents.appendChild(h('button', {
        type: 'button', ...(tracking.confirming?.has(id) ? { disabled: 'true' } : {}),
        onclick: () => confirmRepositoryAssociation({ id }, []),
      }, 'Confirmer qu’aucun dépôt ne convient'));
    }
    if (tracking.error) contents.appendChild(h('p', { class: 'error', role: 'alert' }, `Recherche des dépôts : ${tracking.error}`));
    if (tracking.confirmError?.id === id) contents.appendChild(h('p', { class: 'error', role: 'alert' }, tracking.confirmError.message));
  };
  repositoryIndicators.push(update);
  update();
  if (repositoryTracking) scheduleRepositoryPolling(repositoryTracking);
  return { panel, dispose: () => { repositoryIndicators = repositoryIndicators.filter((entry) => entry !== update); } };
}

function refreshRepositoryAssociations(retry = false) {
  const dashboard = state.azure;
  if (!dashboard) return;
  const scope = groupWorkItems(dashboard.workItems, dashboard.contextParents ?? [])
    .map(({ item }) => item).filter((item) => item.url && (isInMyCourt(item) || isTestableByAnalyst(item)));
  const key = JSON.stringify([state.azureConnectionRevision, dashboard.accountKey, state.azureLoadedAt,
    scope.map(({ id, title, state, changedDate }) => ({ id, title, state, changedDate }))]);
  if (!repositoryTracking || repositoryTracking.key !== key) {
    // Les dépôts déjà trouvés restent affichés jusqu'à la réponse suivante (même compte, même connexion).
    const previous = repositoryTracking;
    const kept = previous?.data && previous.revision === state.azureConnectionRevision
      && previous.generation === azureGeneration && previous.account === dashboard.accountKey ? previous.data : null;
    clearRepositoryTracking();
    repositoryTracking = {
      key, scope: new Set(scope.map(({ id }) => id)), revision: state.azureConnectionRevision, account: dashboard.accountKey,
      generation: azureGeneration, data: kept, error: null, request: null, timer: null, started: false,
    };
  }
  const tracking = repositoryTracking;
  if (tracking.request || (tracking.started && !retry)) {
    scheduleRepositoryPolling(tracking);
    return tracking.request;
  }
  tracking.started = true;
  return requestRepositoryAssociations(tracking, { method: 'POST', body: { retry } });
}

function scheduleRepositoryPolling(tracking) {
  if (tracking !== repositoryTracking || tracking.timer !== null || tracking.data?.status !== 'running' || tracking.error) return;
  tracking.timer = window.setInterval(() => {
    if (tracking !== repositoryTracking || !repositoriesVisible()) {
      window.clearInterval(tracking.timer);
      tracking.timer = null;
      return;
    }
    requestRepositoryAssociations(tracking);
  }, 2000);
}

function requestRepositoryAssociations(tracking, options = {}) {
  if (tracking.request) return tracking.request;
  tracking.error = null;
  tracking.request = api('/api/azure-devops/repositories', options).then((data) => {
    if (tracking !== repositoryTracking || tracking.generation !== azureGeneration) return;
    if (data.azureConnectionRevision !== tracking.revision || tracking.revision !== state.azureConnectionRevision) {
      throw new Error('La connexion Azure DevOps a changé. Actualise les tâches.');
    }
    if (!['idle', 'running', 'completed', 'failed'].includes(data.status)
      || (data.autoRepositoryDetection !== undefined && typeof data.autoRepositoryDetection !== 'boolean')
      || !['total', 'processed', 'copilotCalls', 'cacheHits'].every((key) => Number.isSafeInteger(data[key]) && data[key] >= 0)
      || !data.items || typeof data.items !== 'object' || Array.isArray(data.items)
      || !Array.isArray(data.warnings) || !data.warnings.every((warning) => typeof warning === 'string')
      || !Object.values(data.items).every((item) => Array.isArray(item.matches) && typeof item.reason === 'string'
        && (item.accepted === undefined || typeof item.accepted === 'boolean')
        && item.matches.every((match) => ['pr', 'description', 'title', 'copilot', 'user'].includes(match.source)
          && typeof match.reason === 'string' && typeof match.repository?.name === 'string'
          && /^https:\/\/fstq\.visualstudio\.com\/[^?#]+\/_git\/[^/?#]+$/.test(match.repository.url)))) {
      throw new Error('Réponse d’association invalide. Réessaie la recherche des dépôts.');
    }
    tracking.data = data;
  }).catch((error) => {
    if (tracking === repositoryTracking && tracking.generation === azureGeneration) tracking.error = error.message;
  }).finally(() => {
    tracking.request = null;
    if (tracking !== repositoryTracking) return;
    if (tracking.data?.status !== 'running' || tracking.error) {
      if (tracking.timer !== null) window.clearInterval(tracking.timer);
      tracking.timer = null;
    }
    if (repositoriesVisible()) {
      updateRepositoryIndicators();
      scheduleRepositoryPolling(tracking);
    }
  });
  updateRepositoryIndicators();
  return tracking.request;
}

function renderRepositoryProgress() {
  const progress = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' });
  const retry = h('button', { type: 'button', onclick: () => refreshRepositoryAssociations(true) }, 'Réessayer l’association');
  retry.hidden = true;
  const warnings = h('details', { class: 'repository-warnings' });
  const container = h('div', { class: 'repository-progress' }, [progress, retry, warnings]);
  const update = () => {
    const tracking = repositoryTracking;
    const data = tracking?.data;
    const error = tracking?.error || data?.error || (data?.status === 'failed' ? 'L’association des dépôts a échoué.' : '');
    const loading = !!tracking && (!!tracking.request || !data || data.status === 'running' || data.status === 'idle');
    progress.className = error ? 'error' : 'muted';
    progress.textContent = error || (data?.autoRepositoryDetection === false
      ? 'Détection automatique désactivée. Tes validations manuelles sont conservées. Active-la dans Compte → IA Feature flags.'
      : data ? `Recherche des dépôts · ${data.processed}/${data.total}` : 'Recherche des dépôts…');
    progress.hidden = !error && !loading && data?.autoRepositoryDetection !== false;
    retry.hidden = !error;
    retry.disabled = !!tracking?.request;
    retry.setAttribute('aria-busy', String(!!tracking?.request));
    retry.textContent = tracking?.request ? 'Nouvelle recherche…' : 'Réessayer l’association';
    warnings.innerHTML = '';
    warnings.hidden = !data?.warnings.length;
    if (data?.warnings.length) {
      warnings.appendChild(h('summary', {}, `${data.warnings.length} point${data.warnings.length > 1 ? 's' : ''} à vérifier`));
      for (const warning of data.warnings) warnings.appendChild(h('p', { class: 'muted' }, warning));
    }
    container.hidden = progress.hidden && retry.hidden && warnings.hidden;
  };
  repositoryIndicators.push(update);
  update();
  return container;
}

async function confirmRepositoryAssociation(item, repositoryIds) {
  const tracking = repositoryTracking;
  if (!tracking || tracking.confirming?.has(item.id)) return false;
  tracking.confirming ??= new Set();
  tracking.confirming.add(item.id);
  tracking.confirmError = null;
  updateRepositoryIndicators();
  try {
    const data = await api(`/api/azure-devops/repositories/${item.id}/confirmation`, { method: 'POST', body: { repositoryIds } });
    if (tracking !== repositoryTracking || data.azureConnectionRevision !== tracking.revision) return false;
    if (tracking.data && data.items?.[item.id]) tracking.data.items[item.id] = data.items[item.id];
    else throw new Error('Réponse de validation invalide. Actualise les dépôts puis réessaie.');
    return true;
  } catch (error) {
    if (tracking === repositoryTracking) tracking.confirmError = { id: item.id, message: error.message };
    return false;
  } finally {
    tracking.confirming.delete(item.id);
    updateRepositoryIndicators();
  }
}

function renderRepositoryCell(item) {
  const cell = h('span', { class: 'c-project repository-links', title: item.project });
  const labels = { pr: 'Confirmé · PR liée', description: 'Dépôt cité', title: 'Suggéré · titre', copilot: 'Suggéré · Copilot', user: 'Validé par toi' };
  const update = () => {
    cell.innerHTML = '';
    const tracking = repositoryTracking;
    const association = tracking?.data?.items[item.id];
    if (association?.matches.length) {
      for (const match of association.matches) {
        cell.appendChild(h('span', { class: 'repository-match', title: match.reason }, [
          h('a', {
            href: match.repository.url, target: '_blank', rel: 'noopener noreferrer',
            'aria-label': `Ouvrir le dépôt ${match.repository.name} dans Azure DevOps (nouvel onglet)`,
          }, match.repository.name),
          h('span', { class: 'repository-source' }, !association.confirmed && repositoryRetained(association)
            ? `Détecté automatiquement · ${match.source === 'copilot' ? 'Copilot' : match.source === 'title' ? 'titre' : match.source === 'pr' ? 'PR liée' : 'description'}`
            : labels[match.source]),
        ]));
      }
    } else {
      const error = tracking?.error || tracking?.data?.status === 'failed';
      cell.appendChild(h('span', { class: 'repository-source', title: association?.reason || '' },
        association?.confirmed ? 'Aucun dépôt (validé par toi)'
          : tracking?.data?.autoRepositoryDetection === false ? 'Détection désactivée'
          : association ? 'À déterminer' : !tracking?.scope.has(item.id) ? 'Hors périmètre'
          : error ? 'Non analysé' : 'Recherche…'));
    }
    if (tracking?.confirmError?.id === item.id) cell.appendChild(h('span', { class: 'repository-source error', role: 'alert' }, tracking.confirmError.message));
  };
  repositoryIndicators.push(update);
  update();
  return cell;
}

// ---------- feature flags ----------

function renderFeatures() {
  const content = h('div', {}, [
    h('div', { class: 'page-header' }, h('div', {}, [
      h('h1', {}, 'IA Feature flags'),
      h('div', { class: 'sub' }, 'Active ou désactive les fonctionnalités de Dragon Board.'),
    ])),
    renderFeaturesCard(),
  ]);
  renderShell('features', content);
}

function renderSettings() {
  renderShell('settings', h('div', {}, [
    h('div', { class: 'page-header' }, h('div', {}, [
      h('h1', {}, 'Paramètres'),
      h('div', { class: 'sub' }, 'La préférence système de réduction des mouvements reste prioritaire.'),
    ])),
    h('section', { class: 'card settings-preferences-card', 'aria-labelledby': 'settings-preferences-heading' }, [
      h('h2', { id: 'settings-preferences-heading' }, 'Préférences'),
      renderPreferencesRow(),
    ]),
    h('section', { class: 'card settings-animations-card', 'aria-labelledby': 'settings-animation-heading' }, [
      h('h2', { id: 'settings-animation-heading' }, 'Animations'),
      renderAppAnimationsRow(), renderWindowsAnimationsRow(),
    ]),
  ]));
}

function renderPreferencesRow() {
  const themeMessage = h('span', { class: 'theme-message error', role: 'status' });
  const themeButton = h('button', { type: 'button', class: 'theme-button settings-theme-button', onclick: () => {
    currentTheme = currentTheme === 'dark' ? 'light' : 'dark';
    appEl.setAttribute('data-theme', currentTheme);
    updateThemeButtonUI(themeButton);
    try {
      localStorage.setItem(THEME_KEY, currentTheme);
      themeMessage.textContent = '';
    } catch (error) {
      console.warn('Impossible de mémoriser le thème.', error);
      themeMessage.textContent = 'Préférence de thème non enregistrée sur ce navigateur.';
    }
  } });
  updateThemeButtonUI(themeButton);

  const row = h('div', { class: 'settings-preferences-row' }, [
    h('div', { class: 'preference-item' }, [
      h('label', { for: 'theme-toggle' }, 'Thème'),
      h('div', { class: 'preference-control' }, themeButton),
    ]),
    themeMessage,
  ]);
  return row;
}

function renderAppAnimationsRow() {
  const appSwitch = createSwitch({ label: 'Dans Dragon Board', name: 'Animations', id: 'app-animation-switch', disabled: true, describedBy: 'app-animation-status' });
  const input = appSwitch.control;
  const status = h('p', { class: 'muted settings-status', role: 'status', 'aria-live': 'polite', id: 'app-animation-status' }, 'Chargement…');
  const retry = h('button', { type: 'button', onclick: () => load() }, 'Réessayer');
  retry.hidden = true;
  const row = h('div', { class: 'settings-animation-row' }, [
    appSwitch.element,
    status, retry,
  ]);
  let busy = false;
  const current = () => state.activeNav === 'settings' && row.isConnected;
  function read(data) {
    const flag = data?.features?.find((feature) => feature.id === 'animations');
    if (typeof flag?.enabled !== 'boolean') throw new Error('Réglage des animations absent ou invalide');
    applyFeatureMotion(data);
    appSwitch.setState(flag.enabled);
  }
  async function load() {
    if (busy) return;
    busy = true; input.disabled = true; retry.hidden = true;
    status.className = 'muted settings-status'; status.textContent = 'Chargement…';
    try {
      const data = await api('/api/features');
      if (!current()) return;
      read(data); status.textContent = '';
    } catch (error) {
      if (current()) {
        status.className = 'error settings-status'; status.textContent = `Réglage indisponible : ${error.message}. Réessaie.`;
        retry.hidden = false;
      }
    } finally { busy = false; input.disabled = !retry.hidden; }
  }
  input.addEventListener('change', async () => {
    if (busy) return;
    const target = input.checked, restoreFocus = document.activeElement === input;
    busy = true; input.disabled = true; retry.hidden = true;
    status.className = 'muted settings-status'; status.textContent = 'Enregistrement…';
    try {
      const data = await api('/api/features', { method: 'PUT', body: { animations: target } });
      if (!current()) { applyFeatureMotion(data); return; }
      read(data); status.textContent = 'Enregistré.';
    } catch (error) {
      if (current()) {
        appSwitch.setState(animationsEnabled);
        status.className = 'error settings-status'; status.textContent = `Enregistrement impossible : ${error.message}. Réessaie.`;
      }
    } finally { busy = false; input.disabled = false; if (restoreFocus && current()) input.focus(); }
  });
  void load();
  return row;
}

function renderWindowsAnimationsRow() {
  const status = h('p', { class: 'muted settings-status', role: 'status', 'aria-live': 'polite', id: 'windows-animation-status' }, 'Chargement…');
  const windowsSwitch = createSwitch({ label: 'Dans Windows', name: 'Animations dans Windows', id: 'windows-animation-switch',
    description: 'Affecte toutes les applications de ce poste.', descriptionId: 'windows-animation-scope',
    describedBy: 'windows-animation-status', confirmedOnly: true, checked: null, disabled: true });
  const action = windowsSwitch.control;
  action.addEventListener('click', () => confirmChange());
  const refresh = h('button', { type: 'button', onclick: () => load() }, 'Réessayer');
  refresh.hidden = true;
  const row = h('div', { class: 'settings-animation-row windows-animations-row' }, [
    windowsSwitch.element,
    status, refresh,
  ]);
  let enabled = null, busy = false;
  const current = () => state.activeNav === 'settings' && row.isConnected;
  function unknown() {
    enabled = null; action.disabled = true;
    windowsSwitch.setState(null);
  }
  function read(data) {
    if (typeof data?.supported !== 'boolean' || (data.supported ? typeof data.enabled !== 'boolean' : data.enabled !== null)) throw new Error('Réponse du réglage Windows invalide');
    status.className = 'muted settings-status';
    if (!data.supported) {
      unknown(); status.textContent = 'Disponible uniquement sur un serveur local Windows.';
      return;
    }
    enabled = data.enabled; action.disabled = false;
    windowsSwitch.setState(enabled);
    status.textContent = '';
  }
  async function load() {
    if (busy) return;
    busy = true; action.disabled = true; refresh.disabled = true;
    refresh.hidden = true;
    status.className = 'muted settings-status'; status.textContent = 'Chargement…';
    try {
      const data = await api('/api/windows/animations');
      if (current()) read(data);
    } catch (error) {
      if (current()) {
        unknown(); status.className = 'error settings-status';
        status.textContent = `État Windows inconnu : ${error.message}. Réessaie.`;
        refresh.hidden = false;
      }
    } finally { busy = false; refresh.disabled = false; }
  }
  function confirmChange() {
    if (busy || typeof enabled !== 'boolean') return;
    const target = !enabled;
    const dialog = h('dialog', { class: 'implementation-dialog windows-animation-dialog', 'aria-labelledby': 'windows-confirm-heading', 'aria-describedby': 'windows-confirm-scope' });
    action.disabled = true;
    const error = h('p', { class: 'error', role: 'alert' });
    const cancel = h('button', { type: 'button', onclick: () => dialog.close() }, 'Annuler');
    const confirm = h('button', { type: 'submit', class: 'primary' }, target ? 'Confirmer l’activation Windows' : 'Confirmer la désactivation Windows');
    const form = h('form', { onsubmit: async (event) => {
      event.preventDefault();
      if (busy || !current() || !dialog.open) return;
      busy = true; confirm.disabled = true; cancel.disabled = true; refresh.disabled = true; action.disabled = true;
      dialog.focus();
      error.textContent = ''; status.className = 'muted settings-status'; status.textContent = 'Enregistrement…';
      try {
        const data = await api('/api/windows/animations', { method: 'POST', body: { enabled: target, confirmGlobalChange: true } });
        if (!current()) { dialog.close(); return; }
        if (data?.supported !== true || data.enabled !== target) throw new Error('Le système n’a pas confirmé le réglage demandé');
        read(data);
        status.textContent = 'Enregistré.';
        applyMotion();
        dialog.close();
      } catch (err) {
        if (current()) {
          unknown(); refresh.hidden = false;
          status.className = 'error settings-status'; status.textContent = 'État Windows inconnu après la tentative. Réessaie.';
          error.textContent = `Modification impossible : ${err.message}. Annule, puis réessaie la lecture du réglage.`;
        }
      } finally {
        busy = false; cancel.disabled = false; refresh.disabled = false;
        action.disabled = typeof enabled !== 'boolean';
        if (dialog.open && current()) cancel.focus();
      }
    } }, [error, h('div', { class: 'settings-actions' }, [cancel, confirm])]);
    dialog.appendChild(h('h2', { id: 'windows-confirm-heading' }, target ? 'Activer les animations Windows?' : 'Désactiver les animations Windows?'));
    dialog.appendChild(h('p', { id: 'windows-confirm-scope' }, 'Cette modification affecte TOUTES les applications de l’utilisateur Windows du serveur local, pas une machine distante. Le choix Animations dans Dragon Board ne sera pas modifié. Confirme uniquement si ce serveur Windows est bien ton poste local.'));
    dialog.appendChild(form);
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      if (cancel.disabled && confirm.disabled) { event.preventDefault(); return; }
      if (event.shiftKey && document.activeElement === cancel) { event.preventDefault(); (confirm.disabled ? cancel : confirm).focus(); }
      else if (!event.shiftKey && document.activeElement === (confirm.disabled ? cancel : confirm)) { event.preventDefault(); cancel.focus(); }
    });
    dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      action.disabled = typeof enabled !== 'boolean';
      if (current()) (action.disabled ? refresh : action).focus();
    });
    row.appendChild(dialog); dialog.showModal(); cancel.focus();
  }
  void load();
  return row;
}

function renderIAPermissions() {
  const permissions = [
    { name: "Lire les fichiers du projet", status: "granted", date: "15 déc 2024", description: "Accès en lecture aux fichiers et répertoires du projet pour l'analyse." },
    { name: "Accès à Git (commits, branches)", status: "granted", date: "15 déc 2024", description: "Consulter l'historique, les branches et effectuer des opérations Git." },
    { name: "Accès API Copilot", status: "granted", date: "16 déc 2024", description: "Faire des appels à l'API de Copilot pour les suggestions de code." },
    { name: "Exécuter des commandes shell", status: "granted", date: "16 déc 2024", description: "Lancer des scripts et commandes dans l'environnement système." },
    { name: "Accès aux secrets (.env, tokens)", status: "denied", date: "15 déc 2024", description: "Accès aux fichiers d'environnement et tokens sensibles." },
    { name: "Modifier les fichiers de config CI/CD", status: "requested", date: "16 déc 2024, 23:45", description: "Éditer les fichiers de configuration pipelines (GitHub Actions, Azure DevOps)." },
    { name: "Accès base de données", status: "denied", date: "12 déc 2024", description: "Se connecter et interroger les bases de données du projet." },
    { name: "Créer des branches et pull requests", status: "granted", date: "16 déc 2024", description: "Créer et pousser des branches, ouvrir des pull requests." },
  ];

  let currentFilter = 'all';
  let openDialog = null;

  function updatePermissionsTable() {
    const permissionsTable = document.querySelector('.permissions-table-body');
    if (!permissionsTable) return;

    // Réinitialiser la table
    const rows = permissionsTable.querySelectorAll('.table-row');
    rows.forEach(row => row.remove());

    // Filtrer les permissions
    const filtered = currentFilter === 'all' 
      ? permissions 
      : permissions.filter(p => p.status === currentFilter);

    // Ajouter les lignes filtrées
    for (const perm of filtered) {
      const statusLabel = perm.status === "granted" ? "Accordé" : perm.status === "denied" ? "Refusé" : perm.status === "requested" ? "Demandée" : "Révoqué";
      const statusIcon = perm.status === "granted" ? "check" : perm.status === "denied" ? "cross" : perm.status === "requested" ? "clock" : "info";
      
      const statusButton = h('button', {
        type: 'button',
        class: `permission-status-button status-${perm.status}`,
        'aria-label': `Permission ${perm.name} : ${statusLabel}, cliquer pour changer`,
        title: statusLabel,
        onclick: (e) => {
          e.stopPropagation();
          showPermissionModal(perm, statusButton);
        }
      }, [
        icon(statusIcon, { size: 16 }),
      ]);
      
      const permNameEl = h('div', { class: 'permission-name' }, [
        h('div', { class: 'permission-label' }, perm.name),
        h('div', { class: 'permission-description' }, perm.description),
      ]);
      
      const row = h('div', { class: 'table-row' }, [
        permNameEl,
        statusButton,
        h('div', { class: 'permission-date' }, perm.date),
      ]);
      permissionsTable.appendChild(row);
    }
  }

  function showPermissionModal(perm, triggerButton) {
    // Fermer le dialog précédent si existe
    openDialog?.close();
    openDialog?.remove();

    const statuses = [
      { value: "granted", label: "Accordé", icon: "check", desc: "Permission active et autorisée." },
      { value: "denied", label: "Refusé", icon: "cross", desc: "Permission refusée ou révoquée." },
      { value: "requested", label: "Demandée", icon: "clock", desc: "Permission en attente de réponse." },
    ];

    const modal = h('dialog', { class: 'permission-modal', 'aria-labelledby': 'permission-modal-title' });
    modal.appendChild(h('h2', { id: 'permission-modal-title' }, perm.name));
    modal.appendChild(h('p', { class: 'muted' }, perm.description));

    const statusGroup = h('div', { class: 'permission-status-group' });
    for (const s of statuses) {
      const isActive = s.value === perm.status;
      const button = h('button', {
        type: 'button',
        class: `permission-status-option ${isActive ? 'active' : ''}`,
        'aria-pressed': String(isActive),
        'aria-label': `${s.label} : ${s.desc}`,
        title: s.desc,
        onclick: () => {
          perm.status = s.value;
          // Mettre à jour le bouton déclencheur
          triggerButton.className = `permission-status-button status-${perm.status}`;
          triggerButton.setAttribute('aria-label', `Permission ${perm.name} : ${s.label}, cliquer pour changer`);
          triggerButton.setAttribute('title', s.label);
          triggerButton.innerHTML = '';
          triggerButton.appendChild(icon(s.icon, { size: 16 }));
          // Fermer la modal
          modal.close();
          setTimeout(() => triggerButton.focus(), 100);
        }
      }, [
        icon(s.icon, { size: 20 }),
        h('div', {}, [
          h('div', { class: 'option-label' }, s.label),
          h('div', { class: 'option-desc muted' }, s.desc),
        ]),
      ]);
      statusGroup.appendChild(button);
    }

    modal.appendChild(statusGroup);
    const closeButton = h('button', { type: 'button', class: 'button-close', 'aria-label': 'Fermer', onclick: () => modal.close() }, '×');
    modal.appendChild(closeButton);

    appEl.appendChild(modal);
    openDialog = modal;
    modal.showModal();
    modal.querySelector('button')?.focus();
  }

  function chip(value, label, count) {
    const active = currentFilter === value;
    return h('button', {
      type: 'button',
      class: `filter-chip ${active ? 'active' : ''}`,
      'aria-pressed': String(active),
      onclick: () => {
        currentFilter = value;
        updateChips();
        updatePermissionsTable();
      }
    }, `${label} (${count})`);
  }

  function updateChips() {
    const chips = document.querySelectorAll('.permissions-filter-row .filter-chip');
    const filterValues = ['all', 'granted', 'denied', 'requested'];
    chips.forEach((chip, idx) => {
      const isActive = currentFilter === filterValues[idx];
      chip.classList.toggle('active', isActive);
      chip.setAttribute('aria-pressed', String(isActive));
    });
  }

  const grantedCount = permissions.filter(p => p.status === 'granted').length;
  const deniedCount = permissions.filter(p => p.status === 'denied').length;
  const requestedCount = permissions.filter(p => p.status === 'requested').length;

  const filterRow = h('div', { class: 'permissions-filter-row filter-row' }, [
    chip('all', 'Tous', permissions.length),
    chip('granted', 'Accordé', grantedCount),
    chip('denied', 'Refusé', deniedCount),
    chip('requested', 'Demandée', requestedCount),
  ]);

  const tableWrapper = h('div', { class: 'permissions-table-wrapper', role: 'region', 'aria-label': 'Tableau des permissions' });
  
  const headerRow = h('div', { class: 'table-header' }, [
    h('div', { class: 'header-permission' }, 'Permission'),
    h('div', { class: 'header-status' }, 'Statut'),
    h('div', { class: 'header-date' }, 'Date'),
  ]);
  tableWrapper.appendChild(headerRow);

  const permissionsTable = h('div', { class: 'permissions-table-body' });
  
  for (const perm of permissions) {
    const statusLabel = perm.status === "granted" ? "Accordé" : perm.status === "denied" ? "Refusé" : perm.status === "requested" ? "Demandée" : "Révoqué";
    const statusIcon = perm.status === "granted" ? "check" : perm.status === "denied" ? "cross" : perm.status === "requested" ? "clock" : "info";
    
    const statusButton = h('button', {
      type: 'button',
      class: `permission-status-button status-${perm.status}`,
      'aria-label': `Permission ${perm.name} : ${statusLabel}, cliquer pour changer`,
      title: statusLabel,
      onclick: (e) => {
        e.stopPropagation();
        showPermissionModal(perm, statusButton);
      }
    }, [
      icon(statusIcon, { size: 16 }),
    ]);
    
    const permNameEl = h('div', { class: 'permission-name' }, [
      h('div', { class: 'permission-label' }, perm.name),
      h('div', { class: 'permission-description' }, perm.description),
    ]);
    
    const row = h('div', { class: 'table-row' }, [
      permNameEl,
      statusButton,
      h('div', { class: 'permission-date' }, perm.date),
    ]);
    permissionsTable.appendChild(row);
  }

  tableWrapper.appendChild(permissionsTable);

  renderShell('ia-permissions', h('div', {}, [
    h('div', { class: 'page-header' }, h('div', {}, [
      h('h1', {}, 'IA Permissions'),
      h('div', { class: 'sub' }, "Inventaire des permissions accordées à Copilot pour cette application (Donnée de test - Section en développement)."),
    ])),
    filterRow,
    tableWrapper,
  ]));
}

function renderCosts() {
  // Données par période
  const periodData = {
    week: { tokensUsed: 145.2, calls: 342, cost: 2.84, limit: 200, change: '+12%', callsChange: '+8%', costChange: '+15%' },
    month: { tokensUsed: 612.5, calls: 1456, cost: 12.08, limit: 1000, change: '+8%', callsChange: '+5%', costChange: '+12%' },
    year: { tokensUsed: 7450.3, calls: 17892, cost: 148.75, limit: 10000, change: '+3%', callsChange: '-2%', costChange: '+5%' },
  };

  const costsDataByPeriod = {
    week: [
      { action: 'Code Completion', calls: 156, tokens: 78.5, cost: 1.24 },
      { action: 'Code Review', calls: 89, tokens: 42.3, cost: 0.68 },
      { action: 'Documentation Generation', calls: 67, tokens: 18.9, cost: 0.72 },
      { action: 'Bug Investigation', calls: 30, tokens: 5.5, cost: 0.20 },
    ],
    month: [
      { action: 'Code Completion', calls: 652, tokens: 325.2, cost: 5.12 },
      { action: 'Code Review', calls: 378, tokens: 189.4, cost: 2.98 },
      { action: 'Documentation Generation', calls: 289, tokens: 92.1, cost: 3.22 },
      { action: 'Bug Investigation', calls: 137, tokens: 29.8, cost: 0.76 },
    ],
    year: [
      { action: 'Code Completion', calls: 7892, tokens: 3892.5, cost: 61.44 },
      { action: 'Code Review', calls: 4521, tokens: 2234.8, cost: 35.18 },
      { action: 'Documentation Generation', calls: 3456, tokens: 1125.6, cost: 38.92 },
      { action: 'Bug Investigation', calls: 2023, tokens: 445.4, cost: 13.21 },
    ],
  };

  let currentPeriod = 'week';
  
  function updateCosts() {
    const data = periodData[currentPeriod];
    const costsData = costsDataByPeriod[currentPeriod];
    const usagePercent = Math.min(100, Math.round((data.tokensUsed / data.limit) * 100));
    
    // Mettre à jour les KPI cards
    const kpiCards = document.querySelectorAll('.kpi-card');
    if (kpiCards[0]) kpiCards[0].querySelector('.kpi-value').textContent = data.tokensUsed + 'K';
    if (kpiCards[0]) kpiCards[0].querySelector('.kpi-change').textContent = `↑ ${data.change} vs période précédente`;
    if (kpiCards[1]) kpiCards[1].querySelector('.kpi-value').textContent = data.calls.toString();
    if (kpiCards[1]) kpiCards[1].querySelector('.kpi-change').textContent = `↑ ${data.callsChange} vs période précédente`;
    if (kpiCards[2]) kpiCards[2].querySelector('.kpi-value').textContent = '$' + data.cost.toFixed(2);
    if (kpiCards[2]) kpiCards[2].querySelector('.kpi-change').textContent = `↑ ${data.costChange} vs période précédente`;

    // Mettre à jour la jauge
    const gauge = document.querySelector('.usage-gauge-fill');
    const gaugePercent = document.querySelector('.usage-percent');
    if (gauge) gauge.style.width = usagePercent + '%';
    if (gaugePercent) gaugePercent.textContent = usagePercent + '%';

    // Mettre à jour le texte limite
    const limitText = document.querySelector('.usage-limit-text');
    if (limitText) limitText.textContent = `${data.tokensUsed}K / ${data.limit}K tokens`;

    // Mettre à jour le tableau - vider et recréer les lignes
    const costsTable = document.querySelector('.costs-table');
    if (costsTable) {
      // Garder l'en-tête et supprimer uniquement les lignes
      const rows = costsTable.querySelectorAll('.costs-row');
      rows.forEach(row => row.remove());
      
      // Ajouter les nouvelles lignes
      for (const item of costsData) {
        const row = h('div', { class: 'costs-row' }, [
          h('div', { class: 'action-name' }, item.action),
          h('div', { class: 'action-count' }, item.calls.toString()),
          h('div', { class: 'action-tokens' }, item.tokens.toFixed(1) + 'K'),
          h('div', { class: 'action-cost' }, '$' + item.cost.toFixed(2)),
        ]);
        costsTable.appendChild(row);
      }
    }

    // Mettre à jour les chips
    const chips = document.querySelectorAll('.costs-filter-row .filter-chip');
    chips.forEach((chip, index) => {
      const periods = ['week', 'month', 'year'];
      const labels = ['Cette semaine', 'Ce mois', 'Cette année'];
      chip.classList.toggle('active', periods[index] === currentPeriod);
      chip.textContent = `${labels[index]} (${Object.keys(costsDataByPeriod[periods[index]]).length} actions)`;
    });
  }

  const data = periodData[currentPeriod];
  const costsData = costsDataByPeriod[currentPeriod];
  const usagePercent = Math.min(100, Math.round((data.tokensUsed / data.limit) * 100));

  // Chips pour les périodes (style standard)
  const periodChip = (value, label) => {
    const active = currentPeriod === value;
    return h('button', {
      type: 'button',
      class: active ? 'filter-chip active' : 'filter-chip',
      onclick: () => {
        currentPeriod = value;
        updateCosts();
      }
    }, `${label} (${Object.keys(costsDataByPeriod[value]).length} actions)`);
  };

  const periodSelector = h('div', { class: 'costs-filter-row filter-row' }, [
    periodChip('week', 'Cette semaine'),
    periodChip('month', 'Ce mois'),
    periodChip('year', 'Cette année'),
  ]);

  const usageGauge = h('div', { class: 'usage-gauge-container' }, [
    h('div', { class: 'usage-gauge-label' }, 'Utilisation du crédit'),
    h('div', { class: 'usage-gauge' }, [
      h('div', { class: 'usage-gauge-fill', style: `width: ${usagePercent}%` }),
    ]),
    h('div', { class: 'usage-gauge-info' }, [
      h('span', { class: 'usage-percent' }, usagePercent + '%'),
      h('span', { class: 'usage-limit-text' }, `${data.tokensUsed}K / ${data.limit}K tokens`),
    ]),
  ]);

  const kpiGrid = h('div', { class: 'kpi-grid' }, [
    h('div', { class: 'kpi-card' }, [
      h('div', { class: 'kpi-label' }, 'Tokens utilisés'),
      h('div', { class: 'kpi-value' }, data.tokensUsed + 'K'),
      h('div', { class: 'kpi-change positive' }, `↑ ${data.change} vs période précédente`),
    ]),
    h('div', { class: 'kpi-card' }, [
      h('div', { class: 'kpi-label' }, 'Appels API'),
      h('div', { class: 'kpi-value' }, data.calls.toString()),
      h('div', { class: 'kpi-change positive' }, `↑ ${data.callsChange} vs période précédente`),
    ]),
    h('div', { class: 'kpi-card' }, [
      h('div', { class: 'kpi-label' }, 'Coût estimé'),
      h('div', { class: 'kpi-value' }, '$' + data.cost.toFixed(2)),
      h('div', { class: 'kpi-change negative' }, `↑ ${data.costChange} vs période précédente`),
    ]),
  ]);

  const costsTable = h('div', { class: 'costs-table' });
  
  const costsHeaderRow = h('div', { class: 'costs-header' }, [
    h('div', {}, 'Action'),
    h('div', {}, 'Appels'),
    h('div', {}, 'Tokens'),
    h('div', {}, 'Coût'),
  ]);
  costsTable.appendChild(costsHeaderRow);

  for (const item of costsData) {
    const row = h('div', { class: 'costs-row' }, [
      h('div', { class: 'action-name' }, item.action),
      h('div', { class: 'action-count' }, item.calls.toString()),
      h('div', { class: 'action-tokens' }, item.tokens.toFixed(1) + 'K'),
      h('div', { class: 'action-cost' }, '$' + item.cost.toFixed(2)),
    ]);
    costsTable.appendChild(row);
  }

  renderShell('costs', h('div', {}, [
    h('div', { class: 'page-header' }, h('div', {}, [
      h('h1', {}, 'Suivi des coûts'),
      h('div', { class: 'sub' }, "Suivi de l'utilisation des tokens Copilot (Donnée de test - Section en développement)."),
    ])),
    h('section', { class: 'costs-container', 'aria-labelledby': 'costs-heading' }, [
      h('h2', { id: 'costs-heading', style: 'display: none' }, 'Suivi des coûts'),
      periodSelector,
      usageGauge,
      kpiGrid,
      costsTable,
    ]),
  ]));
}

function renderFeaturesCard() {
  const navId = 'features';
  const list = h('div', { class: 'features-list' });
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Chargement des fonctionnalités…');
  const retry = h('button', { type: 'button', onclick: () => load() }, 'Réessayer'); retry.hidden = true;
  const card = h('section', { class: 'card features-card', 'aria-labelledby': 'features-heading' }, [h('h2', { id: 'features-heading' }, 'Fonctionnalités'), list, status, retry]);
  let busy = false, controls = [];
  function configureAutomaticDeployment(feature, data, input) {
    if (busy || autoDeploymentDialog) return;
    const revision = data.azureConnectionRevision;
    const stateRevision = state.azureConnectionRevision;
    const account = state.azure?.accountKey;
    const generation = azureGeneration;
    const current = () => state.activeNav === 'features' && generation === azureGeneration
      && state.azureConnectionRevision === stateRevision && state.azure?.accountKey === account;
    const dialog = h('dialog', { class: 'implementation-dialog copilot-panel auto-deployment-dialog', 'aria-labelledby': 'auto-deployment-heading', 'aria-describedby': 'auto-deployment-explanation' });
    autoDeploymentDialog = dialog;
    const environment = h('select', { id: 'auto-deployment-environment' }, [
      h('option', { value: '' }, 'Choisir un environnement'),
      h('option', { value: 'TI' }, 'TI'),
      h('option', { value: 'TI MIG' }, 'TI MIG'),
    ]);
    environment.value = ['TI', 'TI MIG'].includes(data.autoDeploymentEnvironment) ? data.autoDeploymentEnvironment : '';
    const error = h('p', { class: 'error', role: 'alert' });
    const cancel = h('button', { type: 'button', onclick: () => dialog.close() }, 'Annuler');
    const confirm = h('button', { type: 'submit', class: 'primary' }, 'Confirmer');
    const form = h('form', { onsubmit: async (event) => {
      event.preventDefault();
      if (busy) return;
      if (!current() || typeof revision !== 'string' || !revision) {
        error.textContent = 'La connexion Azure DevOps a changé ou est indisponible. Annule et recharge les fonctionnalités.';
        return;
      }
      if (!['TI', 'TI MIG'].includes(environment.value)) {
        error.textContent = 'Choisis un environnement avant de confirmer.';
        environment.focus();
        return;
      }
      busy = true; controls.forEach((c) => { c.disabled = true; });
      environment.disabled = true; cancel.disabled = true; confirm.disabled = true;
      error.textContent = '';
      try {
        const result = await api('/api/features', { method: 'PUT', body: {
          autoRecentDeployment: true, autoDeploymentEnvironment: environment.value, azureConnectionRevision: revision,
        } });
        if (!dialog.open) return;
        if (!current()) throw new Error('La connexion Azure DevOps a changé. Annule et recharge les fonctionnalités.');
        if (result.azureConnectionRevision !== revision) throw new Error('La connexion Azure DevOps a changé. Annule et recharge les fonctionnalités.');
        dialog.close();
        render(result);
        status.className = 'muted'; status.textContent = 'Enregistré.';
        controls.find((c) => c.getAttribute('aria-label') === feature.name)?.focus();
      } catch (err) {
        if (dialog.open) error.textContent = `Enregistrement impossible : ${err.message}. Réessaie ou annule.`;
      } finally {
        busy = false; controls.forEach((c) => { c.disabled = false; });
        environment.disabled = false; cancel.disabled = false; confirm.disabled = false;
      }
    } }, [
      h('label', { for: 'auto-deployment-environment' }, 'Environnement'),
      environment, error,
      h('div', { class: 'auto-deployment-actions' }, [cancel, confirm]),
    ]);
    dialog.appendChild(h('h2', { id: 'auto-deployment-heading' }, 'Vérification automatique des MR récentes'));
    dialog.appendChild(h('p', { id: 'auto-deployment-explanation' }, 'Seules les PR terminées créées cette semaine, du lundi local au dimanche inclusivement et sans date future, sont admissibles. Une seule vérification à la fois, uniquement sans résultat de vérification existant : les choix manuels sont conservés, peu importe leur état ou leur environnement. Aucun nouvel essai automatique en boucle après un échec. Les permissions Copilot restent manuelles, par notification et boîte de dialogue. Désactiver la fonction arrête les nouvelles vérifications, sans annuler celles en cours.'));
    dialog.appendChild(form);
    dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      if (autoDeploymentDialog === dialog) autoDeploymentDialog = null;
      input.checked = feature.enabled;
      dialog.remove();
      if (current()) input.focus();
    });
    card.appendChild(dialog);
    dialog.showModal();
    environment.focus();
  }
  const render = (data) => {
    if (!Array.isArray(data.features) || !data.features.every((f) => typeof f.id === 'string' && typeof f.name === 'string' && typeof f.description === 'string' && typeof f.enabled === 'boolean')) throw new Error('Réponse de fonctionnalités invalide.');
    applyFeatureMotion(data);
    list.innerHTML = ''; controls = [];
    const visibleFeatures = data.features.filter((feature) => feature.id !== 'animations');
    for (const feature of visibleFeatures) {
      const featureSwitch = createSwitch({ label: feature.name, description: feature.description, id: `feature-${feature.id}`, checked: feature.enabled });
      const input = featureSwitch.control; controls.push(input);
      input.addEventListener('change', async () => {
        if (busy) return;
        if (feature.id === 'autoRecentDeployment' && input.checked) {
          input.checked = feature.enabled;
          configureAutomaticDeployment(feature, data, input);
          return;
        }
        const restoreFocus = document.activeElement === input;
        const controlIndex = controls.indexOf(input);
        busy = true; controls.forEach((c) => { c.disabled = true; });
        status.className = 'muted'; status.textContent = 'Enregistrement…'; retry.hidden = true;
        try {
          const result = await api('/api/features', { method: 'PUT', body: { [feature.id]: input.checked } });
          if (state.activeNav !== navId || !card.isConnected) { applyFeatureMotion(result); return; }
          render(result);
          if (feature.id === 'autoRepositoryDetection') clearRepositoryTracking();
          status.textContent = 'Enregistré.';
        }
        catch (error) { input.checked = feature.enabled; status.className = 'error'; status.textContent = 'Enregistrement impossible : ' + error.message + '. Réessaie.'; }
        finally { busy = false; controls.forEach((c) => { c.disabled = false; }); if (restoreFocus) controls[controlIndex]?.focus(); }
      });
      const option = h('div', { class: 'feature-entry card' }, [
        featureSwitch.element,
      ]);
      if (feature.id === 'autoRecentDeployment') {
        const environment = ['TI', 'TI MIG'].includes(data.autoDeploymentEnvironment) ? data.autoDeploymentEnvironment : null;
        option.appendChild(h('div', { class: 'feature-configuration' }, [
          h('span', { class: 'muted' }, environment ? `Environnement choisi : ${environment}` : 'Aucun environnement choisi.'),
          ...(feature.enabled ? [h('button', { type: 'button', onclick: () => configureAutomaticDeployment(feature, data, input) }, 'Modifier l’environnement')] : []),
        ]));
      }
      list.appendChild(option);
    }
    if (!visibleFeatures.length) status.textContent = 'Aucune fonctionnalité disponible.';
  };
  async function load() {
    const revision = state.azureConnectionRevision, account = state.azure?.accountKey, generation = azureGeneration;
    retry.hidden = true; status.className = 'muted'; status.textContent = 'Chargement des fonctionnalités…';
    try {
      const data = await api('/api/features');
      if (state.activeNav !== navId || !card.isConnected) return;
      if (revision !== state.azureConnectionRevision || account !== state.azure?.accountKey || generation !== azureGeneration) throw new Error('La connexion Azure DevOps a changé. Réessaie');
      render(data); if (data.features.some((feature) => feature.id !== 'animations')) status.textContent = '';
    }
    catch (error) { status.className = 'error'; status.textContent = 'Fonctionnalités indisponibles : ' + error.message + '.'; retry.hidden = false; }
  }
  void load(); return card;
}

// ---------- connexions ----------

async function renderConnections() {
  const startupPromise = loadStartupChecks();
  const content = h('div', {});
  content.appendChild(h('div', { class: 'page-header' }, h('div', {}, [
    h('h1', {}, 'Connexions'),
    h('div', { class: 'sub' }, 'Connecte tes services et vérifie les prérequis de ce poste.'),
  ])));

  const card = h('div', { class: 'card azure-devops-connection' });
  card.appendChild(h('h3', {}, 'Azure DevOps'));
  card.appendChild(h('p', { class: 'muted' }, `Organisation : ${state.azureOrganization ?? 'https://fstq.visualstudio.com'}`));
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Vérification de la connexion Azure DevOps…');
  card.appendChild(status);

  const methodsSummary = h('summary', {}, 'Choisir une méthode de connexion');
  const methods = h('details', { class: 'connection-methods' }, methodsSummary);
  methods.open = true;
  card.appendChild(methods);
  methods.appendChild(h('h3', {}, 'Connexion Microsoft'));
  methods.appendChild(h('p', { class: 'muted' }, 'Connecte-toi dans le navigateur avec le compte autorisé pour Azure DevOps. Azure CLI doit être installé ; Dragon Board utilise son propre profil, sans changer ta session CLI habituelle.'));
  const browserButton = h('button', { type: 'button' }, 'Se connecter avec Microsoft');
  methods.appendChild(browserButton);
  methods.appendChild(h('h3', {}, 'Azure CLI existante'));
  methods.appendChild(
    h('p', {}, [
      'Connecte-toi avec ton compte Microsoft dans un terminal : ',
      h('code', {}, 'az login --allow-no-subscriptions'),
      ', puis sélectionne cette connexion ici.',
    ]),
  );
  const cliButton = h('button', { class: 'icon-button', type: 'button' }, [icon('person', { size: 15 }), 'Utiliser Azure CLI']);
  methods.appendChild(cliButton);

  methods.appendChild(h('h3', {}, 'Jeton personnel (PAT)'));
  methods.appendChild(
    h('p', { class: 'muted' }, "Le jeton est conservé dans le coffre sécurisé de cet ordinateur. Il doit avoir les droits de lecture des projets, éléments de travail et dépôts."),
  );
  const form = h('form', { class: 'action-form' });
  const token = h('input', { type: 'password', name: 'token', autocomplete: 'off', required: 'true' });
  form.appendChild(h('label', {}, ['Jeton personnel', token]));
  const patButton = h('button', { type: 'submit' }, 'Enregistrer et vérifier le jeton');
  form.appendChild(patButton);
  methods.appendChild(form);

  const message = h('p', { 'aria-live': 'polite' });
  card.appendChild(message);
  const disconnectButton = h('button', { type: 'button' }, 'Déconnecter Azure DevOps');
  card.appendChild(disconnectButton);
  card.appendChild(h('p', { class: 'muted' }, 'La déconnexion retire le PAT ou déconnecte le profil Microsoft associé à Dragon Board, sans déconnecter Azure CLI des autres outils.'));

  const copilotConnection = renderCopilotConnection();
  const portalConnection = renderAzurePortalConnection();
  content.appendChild(h('section', { 'aria-labelledby': 'connections-heading' }, [
    h('h2', { id: 'connections-heading' }, 'Connexions'),
    h('div', { class: 'connections-grid' }, [card, copilotConnection.card, portalConnection.card]),
  ]));
  const checks = h('div', { class: 'setup-checks', 'aria-live': 'polite' }, h('p', { class: 'muted' }, 'Vérification des outils locaux…'));
  const organization = h('p', { class: 'muted' }, 'Chargement…');
  const configPath = h('p', { class: 'muted' }, '');
  const setupError = h('p', { class: 'error', role: 'alert' });
  setupError.hidden = true;
  content.appendChild(h('div', { class: 'setup-page connections-diagnostics' }, [
    setupError,
    h('section', { 'aria-labelledby': 'setup-tools-heading' }, [
      h('h2', { id: 'setup-tools-heading' }, 'Outils locaux'),
      h('p', { class: 'muted' }, 'La vérification exécute uniquement les commandes de version. Elle ne se connecte pas à tes comptes.'),
      checks,
    ]),
    h('section', { 'aria-labelledby': 'setup-org-heading' }, [
      h('h2', { id: 'setup-org-heading' }, 'Organisation Azure DevOps'),
      organization,
      configPath,
      h('p', { class: 'muted' }, 'Pour changer l’organisation, configure azureOrganization dans le fichier JSON indiqué, ou utilise NEXUS_AZURE_ORGANIZATION. Ne place aucun jeton ni secret dans ce fichier.'),
    ]),
  ]));
  for (const button of [browserButton, cliButton, patButton, disconnectButton]) button.disabled = true;
  renderShell('connexions', content);
  disposeCopilotView = () => { copilotConnection.dispose(); portalConnection.dispose(); };
  const startup = await startupPromise;
  copilotConnection.load(startup.copilot);
  portalConnection.load(startup.azurePortal);
  if (startup.setup.status === 'fulfilled' && Array.isArray(startup.setup.value.checks)) {
    checks.innerHTML = '';
    for (const check of startup.setup.value.checks) {
      checks.appendChild(h('div', { class: 'setup-check' }, [
        h('strong', {}, check.label),
        h('span', { class: check.ready ? 'setup-state ready' : check.required ? 'setup-state missing' : 'setup-state optional' },
          check.ready ? 'Prêt' : check.required ? 'À vérifier' : 'Optionnel'),
        h('span', { class: 'muted' }, check.detail),
      ]));
    }
    organization.textContent = startup.setup.value.organization;
    configPath.textContent = `Fichier de configuration : ${startup.setup.value.configPath}`;
  } else {
    const detail = startup.setup.status === 'rejected' ? startupCheckError(startup.setup) : 'Réponse de diagnostic invalide.';
    setupError.textContent = `Impossible de charger le diagnostic : ${detail}`;
    setupError.hidden = false;
    checks.innerHTML = '';
    organization.textContent = 'Diagnostic indisponible.';
  }

  const labels = { cli: 'Azure CLI', pat: 'jeton personnel', none: 'aucune' };
  function showMethod(method, connected) {
    updateStartupCheck('azureDevOps', { method, connected });
    methods.open = !connected;
    methodsSummary.textContent = connected ? 'Changer de connexion' : 'Choisir une méthode de connexion';
    status.innerHTML = '';
    status.className = connected ? 'copilot-connection-status' : 'muted';
    if (connected) {
      const label = h('strong');
      label.textContent = `Connecté à Azure DevOps · ${labels[method]}`;
      status.appendChild(label);
      status.appendChild(h('span', { class: 'copilot-connection-check', 'aria-hidden': 'true' }, icon('check', { size: 20 })));
    } else status.textContent = method === 'none' ? 'Azure DevOps n’est pas connecté.'
      : `Méthode enregistrée : ${labels[method]} · Connexion non vérifiée.`;
  }
  async function changeConnection(body) {
    for (const button of [browserButton, cliButton, patButton, disconnectButton]) button.disabled = true;
    status.className = 'muted';
    status.innerHTML = '';
    status.textContent = body.method === 'browser' ? 'Connexion Microsoft en cours…' : 'Vérification de la connexion Azure DevOps…';
    message.className = 'muted';
    message.textContent = body.method === 'browser' ? 'Termine la connexion dans le navigateur Microsoft. Dragon Board attend sa confirmation…' : 'Vérification en cours…';
    try {
      const result = await api('/api/connections/azure-devops', { method: 'POST', body });
      if (linkedPrDialog?.open) linkedPrDialog.close();
      azureGeneration++;
      resetStatistics();
      pullRequestHistory = null;
      clearRepositoryTracking();
      analysisCache.clear();
      analysisPrefetch = null;
      notifications = null;
      notificationAccount = null;
      azureRequest = null;
      manualAzureRequest = null;
      state.azure = null;
      updateGreeting();
      state.azureError = null;
      state.azureLoadedAt = 0;
      state.azureConnectionRevision = result.azureConnectionRevision;
      clearAzureCache();
      updateNotificationBadges();
      token.value = '';
      showMethod(result.method, result.connected);
      if (result.connected === true) warmStatistics();
      message.textContent = result.method === 'none' ? 'Connexion supprimée.' : 'Connexion vérifiée et enregistrée.';
      if (result.method !== 'none') {
        const revision = result.azureConnectionRevision;
        refreshAzure().then(() => {
          if (state.azureConnectionRevision === revision && state.azureError && state.activeNav === 'connexions') {
            message.className = 'error';
            message.textContent = `Connexion enregistrée, mais ${state.azureError}`;
          }
        });
      }
    } catch (err) {
      status.className = 'error';
      status.textContent = 'Connexion Azure DevOps non confirmée.';
      methods.open = true;
      methodsSummary.textContent = 'Choisir une méthode de connexion';
      message.className = 'error';
      message.textContent = err.message;
    } finally {
      for (const button of [browserButton, cliButton, patButton, disconnectButton]) button.disabled = false;
    }
  }
  browserButton.addEventListener('click', () => changeConnection({ method: 'browser' }));
  cliButton.addEventListener('click', () => changeConnection({ method: 'cli' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    changeConnection({ method: 'pat', token: token.value });
  });
  disconnectButton.addEventListener('click', () => changeConnection({ method: 'none' }));

  if (startup.azureDevOps.status === 'fulfilled') {
    showMethod(startup.azureDevOps.value.method, startup.azureDevOps.value.connected);
  } else {
    status.className = 'error';
    status.textContent = `Impossible de lire la connexion : ${startupCheckError(startup.azureDevOps)}`;
    methods.open = true;
  }
  for (const button of [browserButton, cliButton, patButton, disconnectButton]) button.disabled = false;
}

function renderAzurePortalConnection() {
  let disposed = false;
  let busy = null;
  let polling = null;
  let current = null;
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Vérification d’Azure Portal…');
  const login = h('button', { type: 'button' }, 'Se connecter à Azure');
  const check = h('button', { type: 'button' }, 'Actualiser Azure');
  const cancel = h('button', { type: 'button' }, 'Annuler la connexion Azure');
  const disconnect = h('button', { type: 'button' }, 'Déconnecter Azure Portal');
  const subscriptions = h('select', { 'aria-label': 'Abonnement Azure' });
  const apply = h('button', { type: 'button' }, 'Utiliser cet abonnement');
  const identity = h('p', { class: 'muted' });
  const controls = [[login, 'login'], [check, 'verify'], [cancel, 'cancel'], [disconnect, 'disconnect'], [apply, 'subscription']];
  const selection = h('div', { class: 'action-form' }, [
    h('label', {}, ['Abonnement Azure', subscriptions]), apply, identity,
  ]);
  selection.hidden = true;
  cancel.hidden = true;
  disconnect.hidden = true;
  const card = h('div', { class: 'card copilot-connection azure-portal-connection' }, [
    h('h3', {}, 'Azure Portal'),
    h('p', { class: 'muted' }, 'Connexion Microsoft séparée, gérée par Azure CLI dans un profil distinct. Azure DevOps et tes autres outils ne changent pas de compte.'),
    status, h('div', { class: 'row' }, [login, check, cancel, disconnect]), selection,
    h('p', { class: 'muted' }, 'Se connecter ouvre l’authentification Microsoft dans ton navigateur. Aucune clé ni aucun jeton à coller ici. Azure CLI doit être installé.'),
    h('p', { class: 'muted' }, 'Préparation des futures lectures Azure : aucun outil Azure n’est encore transmis à Copilot. La connexion n’ajoute aucun droit RBAC et ne réduit pas les droits de ton compte. Les accès Copilot devront être limités à la lecture lors de leur ajout.'),
  ]);
  function stopPolling() {
    if (polling !== null) window.clearInterval(polling);
    polling = null;
  }
  function buttons() {
    const running = current?.loginFlow?.status === 'running';
    for (const [button, action] of controls) {
      button.disabled = !!busy;
      button.setAttribute('aria-busy', String(busy === action));
    }
    login.disabled = !!busy || running;
    login.textContent = busy === 'login' || running ? 'Connexion Microsoft en cours…' : current?.connected ? 'Se reconnecter à Azure' : 'Se connecter à Azure';
    login.setAttribute('aria-busy', String(busy === 'login' || running));
    check.textContent = busy === 'verify' ? 'Vérification Azure…' : 'Actualiser Azure';
    cancel.hidden = !running;
    cancel.textContent = busy === 'cancel' ? 'Annulation…' : 'Annuler la connexion Azure';
    disconnect.hidden = !current?.connected;
    disconnect.textContent = busy === 'disconnect' ? 'Déconnexion…' : 'Déconnecter Azure Portal';
    subscriptions.disabled = !!busy || !current?.connected;
    apply.disabled = !!busy || !subscriptions.value || subscriptions.value === current?.subscriptionId;
    apply.textContent = busy === 'subscription' ? 'Vérification de l’abonnement…' : 'Utiliser cet abonnement';
  }
  function show(result) {
    updateStartupCheck('azurePortal', result);
    current = result;
    const running = result.loginFlow?.status === 'running';
    status.innerHTML = '';
    status.className = 'muted';
    if (result.connected) {
      status.className = 'copilot-connection-status';
      const label = h('strong');
      label.textContent = result.subscriptionId ? 'Connecté à Azure · Abonnement sélectionné' : 'Connecté à Azure · Choisis un abonnement';
      status.appendChild(label);
      status.appendChild(h('span', { class: 'copilot-connection-check', 'aria-hidden': 'true' }, icon('check', { size: 20 })));
    } else {
      status.textContent = running ? 'Termine la connexion dans la fenêtre Microsoft. Dragon Board attend sa confirmation…'
        : result.loginFlow?.status === 'failed' ? result.loginFlow.error : 'Azure Portal n’est pas connecté.';
      if (result.loginFlow?.status === 'failed') status.className = 'error';
    }
    selection.hidden = !result.connected;
    subscriptions.innerHTML = '';
    subscriptions.appendChild(h('option', { value: '' }, 'Choisir un abonnement'));
    for (const item of result.subscriptions) {
      subscriptions.appendChild(h('option', { value: item.id }, `${item.name} · ${item.tenantId}`));
    }
    subscriptions.value = result.subscriptionId ?? '';
    const selected = result.subscriptions.find((item) => item.id === result.subscriptionId);
    identity.textContent = selected ? `Abonnement : ${selected.name} · Compte : ${selected.account} · Tenant : ${selected.tenantId}` : '';
    if (running && polling === null) polling = window.setInterval(() => request('verify'), 2000);
    if (!running) stopPolling();
    buttons();
  }
  async function request(action) {
    if (busy || disposed) return;
    busy = action;
    buttons();
    try {
      const result = await api(`/api/connections/azure-portal${action === 'verify' ? '' : `/${action}`}`,
        action === 'verify' ? {} : { method: 'POST', body: action === 'subscription' ? { subscriptionId: subscriptions.value } : {} });
      if (!disposed) show(result);
    } catch (error) {
      if (disposed) return;
      status.className = 'error';
      status.innerHTML = '';
      status.textContent = error.message;
      stopPolling();
    } finally {
      busy = null;
      if (!disposed) buttons();
    }
  }
  subscriptions.addEventListener('change', buttons);
  for (const [button, action] of controls) {
    button.addEventListener('click', () => request(action));
  }
  for (const button of [login, check]) button.disabled = true;
  function load(result) {
    if (result.status === 'fulfilled') show(result.value);
    else {
      status.className = 'error';
      status.textContent = `Impossible de vérifier Azure Portal : ${startupCheckError(result)}`;
      buttons();
    }
  }
  return { card, load, verify: () => request('verify'), dispose: () => { disposed = true; stopPolling(); } };
}

function renderCopilotConnection() {
  let disposed = false;
  let busy = null;
  let polling = null;
  let current = null;
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Vérification de Copilot…');
  const login = h('button', { type: 'button' }, 'Se connecter à GitHub');
  const check = h('button', { type: 'button' }, 'Vérifier la connexion');
  const cancel = h('button', { type: 'button' }, 'Annuler la connexion');
  cancel.hidden = true;
  const preference = h('p', { class: 'muted', 'aria-live': 'polite' });
  const flowError = h('p', { class: 'error', role: 'alert' });
  flowError.hidden = true;
  const code = h('code', { class: 'copilot-device-code', tabindex: '0', 'aria-label': 'Code de connexion GitHub' });
  const authorize = h('a', { target: '_blank', rel: 'noopener noreferrer' }, 'Ouvrir GitHub pour saisir ce code');
  const copy = h('button', { type: 'button' }, 'Copier le code');
  const expiry = h('p', { class: 'muted' });
  const device = h('div', { class: 'copilot-device' }, [
    h('p', {}, '1. Copie ce code :'),
    code, h('div', { class: 'row' }, copy),
    h('p', {}, ['2. ', authorize]),
    h('p', { class: 'muted' }, '3. Valide sur GitHub. Dragon Board détectera automatiquement la connexion. Ne saisis que le code affiché ici.'),
    expiry,
  ]);
  device.hidden = true;
  const terminal = h('input', { type: 'checkbox' });
  terminal.checked = showCopilotTerminal();
  terminal.addEventListener('change', () => {
    try {
      localStorage.setItem(COPILOT_TERMINAL_KEY, String(terminal.checked));
      preference.className = 'muted';
      preference.textContent = 'Préférence enregistrée sur ce navigateur.';
    } catch (error) {
      preference.className = 'error';
      preference.textContent = `Impossible d’enregistrer la préférence : ${error.message}`;
    }
  });
  const card = h('div', { class: 'card copilot-connection' }, [
    h('h3', {}, 'GitHub Copilot'),
    h('p', { class: 'muted' }, 'Dragon Board utilise le compte de Copilot CLI. Un abonnement Copilot autorisant cette utilisation est nécessaire.'),
    status,
    h('div', { class: 'row' }, [login, check, cancel]),
    device, flowError,
    h('p', { class: 'muted' }, 'Le code de connexion apparaît ici avant l’ouverture de GitHub. Aucun jeton à coller ici.'),
    h('h3', {}, 'Pendant une estimation'),
    h('label', { class: 'copilot-setting' }, [terminal, 'Afficher le terminal intégré']),
    h('p', { class: 'muted' }, 'Le terminal montre la sortie de l’estimation en lecture seule. Le traitement continue si tu changes de page.'),
    preference,
    h('p', { class: 'muted' }, 'Les identifiants restent gérés par Copilot CLI. Pour déconnecter ce compte des outils CLI : copilot logout.'),
  ]);
  login.disabled = true;
  check.disabled = true;
  cancel.disabled = true;
  function stopPolling() {
    if (polling !== null) window.clearInterval(polling);
    polling = null;
  }
  function buttons() {
    const waiting = current?.loginFlow?.status === 'waiting';
    login.disabled = !!busy;
    check.disabled = !!busy;
    cancel.disabled = !!busy;
    cancel.hidden = !waiting;
    login.setAttribute('aria-busy', String(busy === 'login'));
    check.setAttribute('aria-busy', String(busy === 'verify'));
    cancel.setAttribute('aria-busy', String(busy === 'cancel'));
    login.textContent = busy === 'login' ? 'Génération du code…' : waiting ? 'Ouvrir GitHub'
      : current?.connected ? 'Se reconnecter à GitHub' : 'Se connecter à GitHub';
    check.textContent = busy === 'verify' ? 'Vérification…' : current?.connected ? 'Actualiser l’état' : 'Vérifier la connexion';
    cancel.textContent = busy === 'cancel' ? 'Annulation…' : 'Annuler la connexion';
  }
  function show(result) {
    updateStartupCheck('copilot', result);
    current = result;
    const flow = result.loginFlow;
    const waiting = flow?.status === 'waiting';
    status.innerHTML = '';
    if (result.connected && !waiting) {
      status.className = 'copilot-connection-status';
      const account = h('strong');
      account.textContent = `Connecté à Copilot${result.login ? ` · ${result.login}` : ''}`;
      status.appendChild(account);
      status.appendChild(h('span', { class: 'copilot-connection-check', 'aria-hidden': 'true' }, icon('check', { size: 20 })));
    } else {
      status.className = 'muted';
      status.textContent = waiting ? 'Un code est prêt. Copie-le ci-dessous, puis saisis-le sur GitHub.'
        : 'Copilot n’est pas connecté. Connecte ton compte GitHub pour lancer une estimation.';
    }
    device.hidden = !waiting;
    code.textContent = waiting ? flow.userCode : '';
    flowError.hidden = flow?.status !== 'failed';
    flowError.textContent = flow?.status === 'failed' ? flow.error : '';
    if (waiting) {
      authorize.setAttribute('href', flow.verificationUri);
      expiry.textContent = `Code valable jusqu’à ${new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit' }).format(new Date(flow.expiresAt))}.`;
      if (polling === null) polling = window.setInterval(() => request('verify'), 2000);
    } else stopPolling();
    buttons();
  }
  async function request(action) {
    if (busy || disposed) return;
    busy = action;
    buttons();
    if (action === 'login') {
      status.className = 'muted';
      status.innerHTML = '';
      status.textContent = 'Génération du code de connexion GitHub…';
    }
    try {
      const result = await api(`/api/connections/copilot${action === 'cancel' ? '/cancel' : ''}`,
        action === 'verify' ? {} : { method: 'POST', body: {} });
      if (!disposed) show(result);
    } catch (error) {
      if (disposed) return;
      status.className = 'error';
      status.textContent = error.message;
      stopPolling();
    } finally {
      busy = null;
      if (!disposed) buttons();
    }
  }
  copy.addEventListener('click', async () => {
    copy.disabled = true;
    copy.setAttribute('aria-busy', 'true');
    try {
      await navigator.clipboard.writeText(code.textContent);
      preference.className = 'muted';
      preference.textContent = 'Code copié. Colle-le sur la page GitHub.';
    } catch (error) {
      preference.className = 'error';
      preference.textContent = `Copie impossible : ${error.message}. Sélectionne le code manuellement.`;
    } finally {
      copy.disabled = false;
      copy.setAttribute('aria-busy', 'false');
    }
  });
  login.addEventListener('click', () => {
    if (current?.loginFlow?.status === 'waiting') {
      window.open(current.loginFlow.verificationUri, '_blank', 'noopener,noreferrer');
      status.textContent = 'Sur GitHub, saisis le code affiché ci-dessous.';
      return;
    }
    return request('login');
  });
  check.addEventListener('click', () => request('verify'));
  cancel.addEventListener('click', () => request('cancel'));
  function load(result) {
    if (result.status === 'fulfilled') show(result.value);
    else {
      status.className = 'error';
      status.textContent = `Impossible de vérifier Copilot : ${startupCheckError(result)}`;
      buttons();
    }
  }
  return {
    card, load, verify: () => request('verify'),
    dispose: () => { disposed = true; stopPolling(); },
  };
}

// ---------- boot ----------

const STARTUP_INSTANCE_KEY = 'nexus-fondftq:startup-instance';
const STARTUP_MESSAGE_KEY = 'nexus-fondftq:startup-message';
const STARTUP_MESSAGES = [
  'On réveille le dragon… il cherche son café.',
  'Le dragon polit ses écailles avant la bataille.',
  'Le dragon rassemble ses parchemins.',
  'Le dragon vérifie si son café est prêt.',
  'Le dragon compte ses trésors numériques.',
  'Un instant… le dragon retrouve ses lunettes.',
  'Le dragon prépare son envol.',
  'Les lutins rangent les tickets du dragon.',
];
const STARTUP_MINIMUM_MS = 2500;
let startupGeneration = 0;
let startupVisible = false;
let startupStatusEl = null;
let startupContinueEl = null;
let startupContinue = null;
let startupTimers = [];
let lastStartupMessage = null;
let startupMessage = '';

function clearStartupTimers() {
  for (const timer of startupTimers) window.clearTimeout(timer);
  startupTimers = [];
}

function startupInstance() {
  try { return localStorage.getItem(STARTUP_INSTANCE_KEY); }
  catch (error) {
    console.warn('Impossible de lire le démarrage précédent.', error);
    return null;
  }
}

function rememberStartup(instanceId) {
  try { localStorage.setItem(STARTUP_INSTANCE_KEY, instanceId); }
  catch (error) { console.warn('Impossible de mémoriser le démarrage.', error); }
}

function chooseStartupMessage() {
  let previous = lastStartupMessage;
  if (previous === null) {
    try { previous = localStorage.getItem(STARTUP_MESSAGE_KEY); }
    catch (error) { console.warn('Impossible de lire la phrase du démarrage précédent.', error); }
  }
  const choices = STARTUP_MESSAGES.filter((message) => message !== previous);
  lastStartupMessage = choices[Math.floor(Math.random() * choices.length)];
  try { localStorage.setItem(STARTUP_MESSAGE_KEY, lastStartupMessage); }
  catch (error) { console.warn('Impossible de mémoriser la phrase de démarrage.', error); }
  return lastStartupMessage;
}

function renderStartup(message, error = false, canContinue = false) {
  greetingEl = null;
  greetingAnimation = null;
  stopGreeting();
  if (startupVisible && !error && startupStatusEl) {
    startupStatusEl.textContent = message;
    startupContinueEl.hidden = !canContinue;
    return;
  }
  startupVisible = true;
  startupStatusEl = h('div', { class: `startup-status${error ? ' is-error' : ''}`, role: error ? 'alert' : 'status', 'aria-live': 'polite' }, message);
  startupContinueEl = h('button', { type: 'button', class: 'startup-continue', onclick: () => startupContinue?.() }, 'Continuer pendant le chargement');
  startupContinueEl.hidden = !canContinue;
  const content = h('main', { class: `startup-screen${error ? ' is-error' : ''}` }, [
    h('div', { class: 'startup-content' }, [
      h('div', { class: 'startup-scene', 'aria-hidden': 'true' }, [
        h('div', { class: 'startup-orbit startup-orbit-outer' }),
        h('div', { class: 'startup-orbit startup-orbit-inner' }),
        h('div', { class: 'startup-trail startup-trail-one' }),
        h('div', { class: 'startup-trail startup-trail-two' }),
        h('img', { class: 'startup-logo', src: '/assets/dragon-slayers-logo.png', alt: '', width: '768', height: '1152' }),
      ]),
      h('h1', {}, 'Dragon Board'),
      h('p', { class: 'startup-description' }, error
        ? 'Impossible de préparer ton espace de travail.'
        : startupMessage),
      startupStatusEl,
      ...(!error ? [h('div', { class: 'startup-progress', 'aria-hidden': 'true' }, h('span'))] : []),
      ...(error ? [h('button', { type: 'button', onclick: () => { void init(); } }, 'Réessayer')]
        : [startupContinueEl]),
    ]),
  ]);
  renderScreen(content);
}

async function init() {
  const generation = ++startupGeneration;
  void loadMotionPreference();
  clearStartupTimers();
  startupVisible = false;
  let minimumElapsed = false;
  let stateReady = false;
  let azureReady = false;
  let instanceId = null;
  const finishStartup = () => {
    if (generation !== startupGeneration || !startupVisible || !stateReady) return;
    startupVisible = false;
    clearStartupTimers();
    if (instanceId) rememberStartup(instanceId);
    renderOverview({ refresh: false });
  };
  const startAnimation = () => {
    startupMessage = chooseStartupMessage();
    renderStartup('Préparation de l’application…');
    startupTimers.push(window.setTimeout(() => {
      minimumElapsed = true;
      if (azureReady) finishStartup();
    }, STARTUP_MINIMUM_MS));
  };
  startupContinue = finishStartup;
  const previousInstance = startupInstance();
  if (!previousInstance) startAnimation();
  void loadStartupChecks();
  // Un nouveau poste n’a encore aucune connexion : on remplace le chargement voué à l’échec par les premiers pas.
  const showConnectFirst = () => {
    if (generation !== startupGeneration || state.azure || !azureDisconnected()) return false;
    startupVisible = false;
    clearStartupTimers();
    renderOverview({ refresh: false });
    return true;
  };
  const stateRequest = loadState();
  Promise.all([stateRequest, azureDevOpsStatus()]).then(([data, connection]) => {
    if (generation !== startupGeneration || data.azureConnectionRevision !== state.azureConnectionRevision) return;
    if (startupVisible) showConnectFirst();
    if (connection.connected === true) warmStatistics();
  }, () => {});
  try {
    const data = await stateRequest;
    if (generation !== startupGeneration) return;
    if (showConnectFirst()) {
      // Rien d’autre à charger tant qu’Azure DevOps n’est pas connecté.
    } else if (typeof data.instanceId === 'string' && data.instanceId !== previousInstance) {
      instanceId = data.instanceId;
      if (!startupVisible) startAnimation();
      stateReady = true;
      renderStartup('Chargement des tâches et des pull requests…', false, true);
      void refreshAzure().then(() => {
        if (generation !== startupGeneration) return;
        azureReady = true;
        rememberStartup(data.instanceId);
        if (minimumElapsed) finishStartup();
      }).catch((error) => {
        if (generation === startupGeneration && startupVisible && !showConnectFirst()) {
          clearStartupTimers();
          renderStartup(`Erreur de chargement : ${error.message}`, true);
        }
      });
    } else {
      startupVisible = false;
      clearStartupTimers();
      if (typeof data.instanceId === 'string' && state.azure) rememberStartup(data.instanceId);
      renderOverview({});
    }
    window.setInterval(() => {
      if (state.azure && document.visibilityState !== 'hidden') refreshAzure();
    }, AZURE_REFRESH_INTERVAL);
  } catch (err) {
    if (generation === startupGeneration) {
      clearStartupTimers();
      renderStartup(`Erreur de chargement : ${err.message}`, true);
    }
  }
}

init();

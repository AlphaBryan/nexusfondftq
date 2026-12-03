import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

class Element {
  children: Element[] = [];
  content = { childNodes: [] };
  listeners: Record<string, () => unknown> = {};
  className = '';
  textContent = '';
  disabled = false;
  checked = false;
  hidden = false;
  value = '';
  attributes: Record<string, string> = {};

  constructor(public tag: string) {}

  set innerHTML(_value: string) {
    this.children = [];
  }
  get firstElementChild(): Element {
    return new Element('svg');
  }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  addEventListener(name: string, callback: () => unknown): void {
    this.listeners[name] = callback;
  }
  appendChild(child: Element): void {
    this.children.push(child);
  }
  focus(): void {}
  select(): void {}
}

function find(element: Element, predicate: (element: Element) => boolean): Element | undefined {
  if (predicate(element)) return element;
  for (const child of element.children) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const response = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function app(fetchMock: typeof fetch, session = new Map<string, string>(), storage = new Map<string, string>(), options: {
  writeClipboard?: (text: string) => Promise<void>;
  writeRichClipboard?: (items: Array<{ getType: (type: string) => Promise<Blob> }>) => Promise<void>;
  confirm?: (message: string) => boolean;
  setInterval?: (callback: () => void, delay: number) => number;
  visibilityState?: () => string;
  clearInterval?: (id: number) => void;
  terminalWrite?: (text: string) => void;
  terminalDispose?: () => void;
  openWindow?: (url: string, target: string, features: string) => unknown;
  portalFetch?: typeof fetch;
} = {}) {
  const root = new Element('root');
  const scope = readFileSync(new URL('../public/work-items.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  const source = scope + '\n' + readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/\r?\ninit\(\);\s*$/, '\nglobalThis.testApp = { state, navigate, renderOverview, refreshAzure, refreshPullRequestHistory, renderConnections, openCalendar, syncCalendar, openAnalysis, init };');
  const context = {
    document: {
      get visibilityState() { return options.visibilityState?.() ?? 'visible'; },
      getElementById: () => root,
      createElement: (tag: string) => new Element(tag),
      createTextNode: (text: string) => Object.assign(new Element('#text'), { textContent: text }),
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    sessionStorage: {
      getItem: (key: string) => session.get(key) ?? null,
      setItem: (key: string, value: string) => session.set(key, value),
      removeItem: (key: string) => session.delete(key),
    },
    console,
    Date,
    URL,
    Blob,
    ClipboardItem: class {
      constructor(private readonly data: Record<string, Blob>) {}
      async getType(type: string): Promise<Blob> {
        const blob = this.data[type];
        if (!blob) throw new Error(`Type de presse-papiers absent : ${type}`);
        return blob;
      }
    },
    Terminal: class {
      loadAddon(): void {}
      open(): void {}
      write(text: string): void { options.terminalWrite?.(text); }
      reset(): void {}
      dispose(): void { options.terminalDispose?.(); }
    },
    FitAddon: class { fit(): void {} },
    navigator: { clipboard: {
      writeText: options.writeClipboard ?? (async () => {}),
      ...(options.writeRichClipboard ? { write: options.writeRichClipboard } : {}),
    } },
    fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => String(input).includes('/api/connections/azure-portal')
      ? options.portalFetch?.(input, init) ?? Promise.resolve(response({ connected: false, subscriptionId: null, subscriptions: [] }))
      : fetchMock(input, init),
    window: {
      setInterval: options.setInterval ?? (() => 1),
      clearInterval: options.clearInterval ?? (() => {}),
      requestAnimationFrame: (callback: () => void) => { callback(); return 1; },
      addEventListener: () => {},
      removeEventListener: () => {},
      open: options.openWindow ?? (() => null),
      confirm: options.confirm ?? (() => true),
    },
  };
  runInNewContext(source, context);
  return { root, ...((context as typeof context & {
    testApp: {
      state: { activeNav: string; azure: object | null; azureError: string | null };
      navigate: (id: string) => void;
      renderOverview: (options?: object) => void;
      refreshAzure: () => Promise<void>;
      refreshPullRequestHistory: (force?: boolean) => Promise<void> | null;
      renderConnections: () => Promise<void>;
      openCalendar: () => Promise<void>;
      syncCalendar: () => Promise<void>;
      openAnalysis: (id: number, returnNav?: string, refresh?: boolean) => Promise<void>;
      init: () => Promise<void>;
    };
  }).testApp) };
}

const dashboard = {
  workItems: [{ id: 1, title: 'Test', state: 'Active', project: 'Test', url: 'https://example.com', changedDate: '2026-11-30T00:00:00Z' }],
  pullRequests: [],
  errors: [],
};

function badge(root: Element, label = 'Éléments de travail') {
  const nav = find(root, (element) => element.attributes['aria-label'] === label)!;
  return find(nav, (element) => element.className === 'nav-badge')!;
}

function namedButton(root: Element, text: string) {
  return find(root, (element) => element.tag === 'button' && element.children.some((child) => child.textContent === text))!;
}

describe('navigation du tableau de bord', () => {
  it('copie une demande de revue avec lien HTML sûr, @ final et retour visuel sans double copie', async () => {
    const pending = deferred<void>();
    const writeRichClipboard = vi.fn((_items: Array<{ getType: (type: string) => Promise<Blob> }>) => pending.promise);
    const writeClipboard = vi.fn(async (_text: string) => {});
    const pr = {
      id: 42, title: 'Feature/42 <script>alert("x")</script> & [recette]', repository: 'demo', project: 'Projet', commentCount: 0,
      url: 'https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42?iteration=1&view=files',
    };
    const fetchMock = vi.fn<typeof fetch>(async () => response(dashboard));
    const ui = app(fetchMock, undefined, undefined, { writeRichClipboard, writeClipboard });
    ui.state.azure = { ...dashboard, pullRequests: [pr] };
    ui.renderOverview({ refresh: false });
    const copy = namedButton(ui.root, 'Copier la demande de revue');
    const running = copy.listeners.click!();
    expect(copy.disabled).toBe(true);
    expect(copy.textContent).toBe('Copie…');
    expect(copy.attributes['aria-busy']).toBe('true');
    await copy.listeners.click!();
    expect(writeRichClipboard).toHaveBeenCalledOnce();
    const item = writeRichClipboard.mock.calls[0]![0][0]!;
    expect(await (await item.getType('text/plain')).text()).toBe(
      `Bonjour [Pull request 42: Feature/42 <script>alert("x")</script> & \\[recette\\] - Repos](${pr.url})\n\nMerci 🙂\n@`,
    );
    const html = await (await item.getType('text/html')).text();
    expect(html).toBe('<p>Bonjour <a href="https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42?iteration=1&amp;view=files">Pull request 42: Feature/42 &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; [recette] - Repos</a></p><p>Merci 🙂<br>@</p>');
    expect(writeClipboard).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    pending.resolve();
    await running;
    expect(copy.disabled).toBe(false);
    expect(copy.attributes['aria-busy']).toBe('false');
    expect(copy.textContent).toBe('Copié');
    expect(find(ui.root, (element) => element.textContent === 'Message copié avec le lien. Complète le @ dans Teams.')).toBeDefined();
    const link = find(ui.root, (element) => element.tag === 'a' && element.attributes.href === pr.url)!;
    expect(namedButton(link, 'Copier la demande de revue')).toBeUndefined();
  });

  it('copie le modèle exact en texte brut quand la copie HTML n’est pas disponible', async () => {
    const writeClipboard = vi.fn(async (_text: string) => {});
    const ui = app(async () => response(dashboard), undefined, undefined, { writeClipboard });
    ui.state.azure = { ...dashboard, pullRequests: [{
      id: 42, title: 'Feature/42 Details demo', repository: 'demo', project: 'Projet', commentCount: 0,
      url: 'https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42',
    }] };
    ui.renderOverview({ refresh: false });
    await namedButton(ui.root, 'Copier la demande de revue').listeners.click!();
    expect(writeClipboard).toHaveBeenCalledWith('Bonjour [Pull request 42: Feature/42 Details demo - Repos](https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42)\n\nMerci 🙂\n@');
    expect(find(ui.root, (element) => element.textContent === 'Message copié en texte brut. Complète le @ dans Teams.')).toBeDefined();
  });

  it('rend le message copiable manuellement si le presse-papiers est refusé sans masquer cet échec', async () => {
    const writeClipboard = vi.fn(async (_text: string) => {});
    const writeRichClipboard = vi.fn(async () => { throw new Error('Accès refusé'); });
    const ui = app(async () => response(dashboard), undefined, undefined, { writeClipboard, writeRichClipboard });
    ui.state.azure = { ...dashboard, pullRequests: [{
      id: 42, title: 'Demonstration', repository: 'demo', project: 'Projet', commentCount: 0,
      url: 'https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42',
    }] };
    ui.renderOverview({ refresh: false });
    const copy = namedButton(ui.root, 'Copier la demande de revue');
    await copy.listeners.click!();
    expect(writeClipboard).not.toHaveBeenCalled();
    expect(find(ui.root, (element) => element.attributes.role === 'alert' && element.textContent.startsWith('Copie impossible : Accès refusé'))).toBeDefined();
    const manual = find(ui.root, (element) => element.tag === 'textarea')!;
    expect(manual.hidden).toBe(false);
    expect(manual.value).toBe('Bonjour [Pull request 42: Demonstration - Repos](https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42)\n\nMerci 🙂\n@');
    expect(copy.textContent).toBe('Copier la demande de revue');
    expect(copy.disabled).toBe(false);
    expect(copy.attributes['aria-busy']).toBe('false');
  });

  it('associe automatiquement les dépôts dans Éléments de travail et actualise les preuves sans reconstruire les filtres', async () => {
    const timers: Array<{ run: () => void; delay: number }> = [];
    const clearInterval = vi.fn();
    let data: object = {
      status: 'running', total: 1, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [], azureConnectionRevision: null,
    };
    const fetchMock = vi.fn<typeof fetch>(async () => response(data));
    const ui = app(fetchMock, undefined, undefined, {
      setInterval: (run, delay) => { timers.push({ run, delay }); return timers.length; }, clearInterval,
    });
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    const filter = namedButton(ui.root, 'Dans ma cour (1)');
    await vi.waitFor(() => expect(timers.length).toBe(1));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/azure-devops/repositories');
    expect(fetchMock.mock.calls[0]![1]?.method).toBe('POST');
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({ retry: false });
    expect(timers[0]!.delay).toBe(2000);
    data = {
      status: 'completed', total: 1, processed: 1, copilotCalls: 0, cacheHits: 0, warnings: [], azureConnectionRevision: null,
      items: { 1: { reason: '', matches: [
        { repository: { id: 'alpha', name: 'depot-fictif', url: 'https://fstq.visualstudio.com/Code/_git/alpha' },
          source: 'pr', reason: 'PR !7 liée.' },
      ] } },
    };
    timers[0]!.run();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.href === 'https://fstq.visualstudio.com/Code/_git/alpha')).toBeDefined());
    expect(find(ui.root, (element) => element.textContent === 'Confirmé · PR liée')).toBeDefined();
    expect(namedButton(ui.root, 'Dans ma cour (1)')).toBe(filter);
    expect(clearInterval).toHaveBeenCalledOnce();
    ui.renderOverview({ refresh: false });
    expect(find(ui.root, (element) => element.className === 'c-project repository-links')).toBeUndefined();
  });

  it('valide un dépôt suggéré d’un clic, l’enregistre côté serveur et permet d’annuler', async () => {
    const repository = { id: 'alpha', name: 'depot-fictif', url: 'https://fstq.visualstudio.com/Code/_git/alpha' };
    const suggested = { reason: 'Titre proche.', matches: [{ repository, source: 'copilot', reason: 'Titre proche.' }] };
    const confirmed = { reason: 'Titre proche.', confirmed: true, matches: [{ repository, source: 'user', reason: 'Dépôt validé manuellement.' }] };
    const state = (item: object) => ({
      status: 'completed', total: 1, processed: 1, copilotCalls: 1, cacheHits: 0, warnings: [], azureConnectionRevision: null, items: { 1: item },
    });
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input).endsWith('/confirmation')) {
        return response(state(JSON.parse(String(options?.body)).repositoryIds === null ? suggested : confirmed));
      }
      return response(state(suggested));
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(namedButton(ui.root, '✓ C’est le bon')).toBeDefined());
    expect(namedButton(ui.root, 'Aucun de ceux-ci')).toBeDefined();
    await namedButton(ui.root, '✓ C’est le bon').listeners.click!();
    const call = fetchMock.mock.calls.find(([input]) => String(input) === '/api/azure-devops/repositories/1/confirmation')!;
    expect(call[1]?.method).toBe('POST');
    expect(JSON.parse(String(call[1]?.body))).toEqual({ repositoryIds: ['alpha'] });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Validé par toi')).toBeDefined());
    expect(namedButton(ui.root, '✓ C’est le bon')).toBeUndefined();
    await namedButton(ui.root, 'Annuler la validation').listeners.click!();
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ repositoryIds: null });
    await vi.waitFor(() => expect(namedButton(ui.root, '✓ C’est le bon')).toBeDefined());
  });

  it('affiche les erreurs d’association et propose une reprise sans accepter un lien de dépôt étranger', async () => {
    const ui = app(async () => response({
      status: 'completed', total: 1, processed: 1, copilotCalls: 1, cacheHits: 0, warnings: [], azureConnectionRevision: null,
      items: { 1: { reason: '', matches: [{ source: 'copilot', reason: 'Inventé', repository: { name: 'faux', url: 'https://example.invalid/repo' } }] } },
    }));
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(namedButton(ui.root, 'Réessayer l’association').hidden).toBe(false));
    expect(find(ui.root, (element) => element.attributes.href === 'https://example.invalid/repo')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent.includes('Réponse d’association invalide'))).toBeDefined();
  });

  it('montre le code dans Connexions, le copie et attend la validation GitHub sans ouvrir de terminal', async () => {
    const pending = deferred<Response>();
    let result: object = { connected: false };
    const timers: Array<{ run: () => void; delay: number }> = [];
    const clipboard = vi.fn(async (_text: string) => {});
    const openWindow = vi.fn();
    const fetchMock = vi.fn<typeof fetch>((input, options) => {
      if (String(input).endsWith('/copilot')) return options?.method === 'POST' ? pending.promise : Promise.resolve(response(result));
      return Promise.resolve(response({ method: 'cli' }));
    });
    const ui = app(fetchMock, undefined, undefined, {
      writeClipboard: clipboard, openWindow, setInterval: (run, delay) => { timers.push({ run, delay }); return timers.length; },
    });
    await ui.renderConnections();
    const login = namedButton(ui.root, 'Se connecter à GitHub');
    await vi.waitFor(() => expect(login.disabled).toBe(false));
    const launching = login.listeners.click!();
    expect(login.textContent).toBe('Génération du code…');
    expect(login.disabled).toBe(true);
    result = { connected: false, loginFlow: {
      status: 'waiting', userCode: 'DEMO-CODE', verificationUri: 'https://github.com/login/device',
      expiresAt: '2026-12-02T12:15:00Z',
    } };
    pending.resolve(response(result));
    await launching;
    expect(login.textContent).toBe('Ouvrir GitHub');
    expect(login.disabled).toBe(false);
    login.listeners.click!();
    expect(openWindow).toHaveBeenCalledWith('https://github.com/login/device', '_blank', 'noopener,noreferrer');
    expect(find(ui.root, (element) => element.className === 'copilot-device')?.hidden).toBe(false);
    expect(find(ui.root, (element) => element.className === 'copilot-device-code')?.textContent).toBe('DEMO-CODE');
    expect(find(ui.root, (element) => element.attributes.href === 'https://github.com/login/device')).toBeDefined();
    await namedButton(ui.root, 'Copier le code').listeners.click!();
    expect(clipboard).toHaveBeenCalledWith('DEMO-CODE');
    expect(timers[0]?.delay).toBe(2000);
    result = { connected: true, login: 'demo' };
    timers[0]!.run();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Connecté à Copilot · demo')).toBeDefined());
    expect(find(ui.root, (element) => element.className === 'copilot-device')?.hidden).toBe(true);
    expect(find(ui.root, (element) => element.className === 'copilot-device-code')?.textContent).toBe('');
    expect(login.textContent).toBe('Se reconnecter à GitHub');
  });

  it('ne lance Copilot que sur clic, montre le chargement, évite un doublon et suit le résultat', async () => {
    const pending = deferred<Response>();
    let job: object | null = null;
    const timers: Array<{ run: () => void; delay: number }> = [];
    const fetchMock = vi.fn<typeof fetch>((input, options) => {
      if (String(input).includes('/api/copilot/')) return options?.method === 'POST' ? pending.promise : Promise.resolve(response({ job }));
      return Promise.resolve(response({ sources: [], wikis: [], warnings: [] }));
    });
    const ui = app(fetchMock, undefined, undefined, {
      setInterval: (run, delay) => { timers.push({ run, delay }); return timers.length; },
    });
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Estimer avec Copilot').disabled).toBe(false));
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    const click = namedButton(ui.root, 'Estimer avec Copilot').listeners.click!;
    const launched = click();
    expect(namedButton(ui.root, 'Lancement…').disabled).toBe(true);
    expect(namedButton(ui.root, 'Lancement…').attributes['aria-busy']).toBe('true');
    await click();
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    job = { id: 'demo', workItemId: 1, status: 'running', output: '', html: '', log: ['Préparation…'] };
    pending.resolve(response({ job }));
    await launched;
    expect(namedButton(ui.root, 'Estimation en cours…').disabled).toBe(true);
    expect(timers).toHaveLength(1);
    job = { ...job, status: 'completed', output: '4 à 8 heures', html: '<p>4 à 8 heures</p>' };
    timers[0]!.run();
    await vi.waitFor(() => expect(namedButton(ui.root, 'Relancer l’estimation').disabled).toBe(false));
    expect(find(ui.root, (element) => element.textContent === 'Estimation indicative terminée · À valider par le développeur.')).toBeDefined();
  });

  it('retrouve l’estimation après navigation et le terminal ne crée pas une deuxième exécution', async () => {
    const running = { id: 'demo', workItemId: 1, status: 'running', output: 'Réponse progressive', html: '', log: ['Skill chargé'] };
    const terminalWrite = vi.fn();
    const terminalDispose = vi.fn();
    const clearInterval = vi.fn();
    const fetchMock = vi.fn<typeof fetch>((input) => Promise.resolve(response(
      String(input).includes('/validation') || String(input).includes('/verification') ? { job: null }
        : String(input).includes('/api/copilot/') ? { job: running }
          : String(input).includes('/analysis') ? { sources: [], wikis: [], warnings: [] } : dashboard,
    )));
    const ui = app(fetchMock, undefined, new Map([['nexus-fondftq:copilot-terminal', 'true']]), {
      terminalWrite, terminalDispose, clearInterval,
    });
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Estimation en cours…').disabled).toBe(true));
    expect(terminalWrite).toHaveBeenCalledWith(expect.stringContaining('Réponse progressive'));
    ui.navigate('overview');
    expect(terminalDispose).toHaveBeenCalledTimes(3);
    expect(clearInterval).toHaveBeenCalledOnce();
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Estimation en cours…').disabled).toBe(true));
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
    ui.navigate('overview');
  });

  it.each([true, false])('affiche le résumé d’estimation et garde les explications repliées (estimable : %s)', async (canEstimate) => {
    const estimate = {
      canEstimate,
      steps: canEstimate ? [
        { label: 'Développement', minimumHours: 8, maximumHours: 14 },
        { label: 'Tests', minimumHours: 4, maximumHours: 8 },
        { label: 'Validation', minimumHours: 2, maximumHours: 4 },
      ] : [],
      totalMinimumHours: canEstimate ? 14 : 0, totalMaximumHours: canEstimate ? 26 : 0, detailsHtml: '<p>Hypothèses détaillées.</p>',
    };
    const job = { id: 'estimate', status: 'completed', output: 'Résumé', html: '<p>Rapport complet.</p>', log: [], estimate };
    const ui = app(async (input) => response(String(input).includes('/validation') ? { job: null }
      : String(input).includes('/api/copilot/') ? { job } : { sources: [], wikis: [], warnings: [] }));
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(find(ui.root, (element) => element.className === 'copilot-estimate-summary')).toBeDefined());
    const details = find(ui.root, (element) => element.className.includes('copilot-estimate-details'))!;
    expect(details.tag).toBe('details');
    expect(details.attributes.open).toBeUndefined();
    expect(find(details, (element) => element.textContent === 'Hypothèses et explications')).toBeDefined();
    const table = find(ui.root, (element) => element.tag === 'table');
    if (canEstimate) {
      expect(find(table!, (element) => element.tag === 'tfoot')).toBeDefined();
      expect(find(table!, (element) => element.textContent === '14 – 26 h')).toBeDefined();
    } else {
      expect(table).toBeUndefined();
      expect(find(ui.root, (element) => element.textContent === 'Contexte insuffisant pour proposer une fourchette fiable.')).toBeDefined();
    }
  });

  it.each([[2, 3], [0, 0]])('affiche la synthèse, les compteurs %s/%s et les détails de relecture fermés', async (inconsistencyCount, gapCount) => {
    const job = {
      id: 'validation', status: 'completed', output: 'Relecture', html: '<p>Rapport complet.</p>', log: [],
      review: {
        summary: 'Une clarification est nécessaire.',
        inconsistencyCount, gapCount, bugCount: null, detailsHtml: '<p>Questions détaillées.</p>',
      },
    };
    const ui = app(async (input) => response(String(input).endsWith('/validation') ? { job }
      : String(input).includes('/api/copilot/') ? { job: null } : { sources: [], wikis: [], warnings: [] }));
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(find(ui.root, (element) => element.className === 'copilot-review-summary')).toBeDefined());
    const summary = find(ui.root, (element) => element.className === 'copilot-review-summary')!;
    expect(summary.children[1]?.children[0]?.textContent).toBe('Une clarification est nécessaire.');
    const rows = find(summary, (element) => element.tag === 'tbody')!.children;
    expect(rows.map((row) => row.children.map((cell) => cell.children[0]?.textContent))).toEqual([
      ['Incohérences', String(inconsistencyCount)], ['Trous et cas manquants', String(gapCount)], ['Bugs', 'Non vérifiés'],
    ]);
    const details = find(summary, (element) => element.tag === 'details')!;
    expect(details.attributes.open).toBeUndefined();
    expect(find(details, (element) => element.textContent === 'Détails et points à confirmer')).toBeDefined();
  });

  it('lance la validation uniquement sur clic et garde son suivi séparé de l’estimation', async () => {
    const pending = deferred<Response>();
    let validation: object | null = null;
    const timers: Array<{ run: () => void; delay: number }> = [];
    const estimate = {
      id: 'estimate', status: 'completed', output: 'Estimation conservée', html: '', log: [],
      estimate: { canEstimate: true, steps: [{ label: 'Développement', minimumHours: 8, maximumHours: 14 }],
        totalMinimumHours: 8, totalMaximumHours: 14, detailsHtml: '<p>Hypothèses.</p>' },
    };
    const fetchMock = vi.fn<typeof fetch>((input, options) => {
      if (String(input).endsWith('/validation')) return options?.method === 'POST' ? pending.promise : Promise.resolve(response({ job: validation }));
      return Promise.resolve(response(String(input).includes('/api/copilot/') ? { job: estimate }
        : String(input).includes('/analysis') ? { sources: [], wikis: [], warnings: [] } : dashboard));
    });
    const ui = app(fetchMock, undefined, undefined, {
      setInterval: (run, delay) => { timers.push({ run, delay }); return timers.length; },
    });
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Valider l’analyse').disabled).toBe(false));
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    const click = namedButton(ui.root, 'Valider l’analyse').listeners.click!;
    const launched = click();
    await click();
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    expect(fetchMock.mock.calls.find(([, options]) => options?.method === 'POST')![0]).toBe('/api/copilot/workitems/1/validation');
    validation = { id: 'validation', status: 'running', output: '{"summary":"Réponse incomplète', html: '', log: [] };
    pending.resolve(response({ job: validation }));
    await launched;
    expect(namedButton(ui.root, 'Validation en cours…').disabled).toBe(true);
    expect(namedButton(ui.root, 'Annuler la validation').hidden).toBe(false);
    expect(namedButton(ui.root, 'Relancer l’estimation').disabled).toBe(false);
    expect(find(ui.root, (element) => element.tag === 'pre')).toBeUndefined();
    expect(timers).toHaveLength(1);
    validation = { ...validation, status: 'completed', output: 'Points à confirmer', html: '<p>Points à confirmer.</p>' };
    timers[0]!.run();
    await vi.waitFor(() => expect(namedButton(ui.root, 'Relancer la validation').disabled).toBe(false));
    expect(find(ui.root, (element) => element.tag === 'table')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Relecture documentaire terminée · Les remarques restent à confirmer.')).toBeDefined();
    ui.navigate('overview');
  });

  it('affiche l’échec Copilot et permet une nouvelle tentative au lieu de rester en chargement', async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => Promise.resolve(response(
      String(input).includes('/api/copilot/') ? {
        job: { id: 'demo', status: 'failed', output: '', html: '', log: [], error: 'Copilot n’est pas connecté.' },
      } : { sources: [], wikis: [], warnings: [] },
    )));
    const ui = app(fetchMock);
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Estimer avec Copilot').disabled).toBe(false));
    expect(find(ui.root, (element) => element.textContent === 'Copilot n’est pas connecté.')).toBeDefined();
    expect(namedButton(ui.root, 'Configurer Copilot et le terminal')).toBeUndefined();
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Connexions')).toBeDefined();
  });

  it.each([
    { method: 'cli', connected: true, label: 'Azure CLI' },
    { method: 'pat', connected: true, label: 'jeton personnel' },
    { method: 'none', connected: false, label: '' },
  ])('signale la connexion Azure DevOps $method avec une confirmation seulement si vérifiée', async (result) => {
    const ui = app(async (input) => response(String(input).endsWith('/azure-devops') ? result : { connected: false }));
    await ui.renderConnections();
    const card = find(ui.root, (element) => element.className === 'card azure-devops-connection')!;
    const label = find(card, (element) => element.tag === 'strong');
    const check = find(card, (element) => element.className === 'copilot-connection-check');
    if (result.connected) {
      expect(label?.textContent).toBe(`Connecté à Azure DevOps · ${result.label}`);
      expect(check?.attributes['aria-hidden']).toBe('true');
    } else {
      expect(label).toBeUndefined();
      expect(check).toBeUndefined();
    }
  });

  it('ne montre aucune coche Azure DevOps quand la vérification échoue', async () => {
    const ui = app(async (input) => String(input).endsWith('/azure-devops')
      ? response({ error: 'Connexion expirée.' }, 502) : response({ connected: false }));
    await ui.renderConnections();
    const card = find(ui.root, (element) => element.className === 'card azure-devops-connection')!;
    expect(find(card, (element) => element.className === 'copilot-connection-check')).toBeUndefined();
    expect(find(card, (element) => element.textContent.includes('Connexion expirée.'))).toBeDefined();
  });

  it('montre le compte Copilot dans Connexions et mémorise la préférence du terminal', async () => {
    const storage = new Map<string, string>();
    const ui = app(async (input) => response(String(input).endsWith('/copilot')
      ? { connected: true, login: 'demo' } : { method: 'cli' }), undefined, storage);
    await ui.renderConnections();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Connecté à Copilot · demo')).toBeDefined());
    const status = find(ui.root, (element) => element.className === 'copilot-connection-status')!;
    expect(status.children[0]).toMatchObject({ tag: 'strong', textContent: 'Connecté à Copilot · demo' });
    expect(status.children[1]).toMatchObject({
      className: 'copilot-connection-check', attributes: { 'aria-hidden': 'true' },
    });
    expect(find(ui.root, (element) => element.tag === 'button' && element.textContent === 'Se reconnecter à GitHub')).toBeDefined();
    expect(find(ui.root, (element) => element.tag === 'button' && element.textContent === 'Actualiser l’état')).toBeDefined();
    const checkbox = find(ui.root, (element) => element.attributes.type === 'checkbox')!;
    expect(checkbox.checked).toBe(false);
    checkbox.checked = true;
    checkbox.listeners.change!();
    expect(storage.get('nexus-fondftq:copilot-terminal')).toBe('true');
    await ui.renderConnections();
    expect(find(ui.root, (element) => element.attributes.type === 'checkbox')?.checked).toBe(true);
  });

  it('connecte Azure séparément sur clic, suit Microsoft et sélectionne explicitement un abonnement', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const tenantId = '22222222-2222-4222-8222-222222222222';
    let result: object = { connected: false, subscriptionId: null, subscriptions: [] };
    const timers: Array<() => void> = [];
    const clearInterval = vi.fn();
    const portalFetch = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input).endsWith('/login')) result = { ...result, loginFlow: { status: 'running' } };
      if (String(input).endsWith('/subscription')) {
        expect(JSON.parse(String(options?.body))).toEqual({ subscriptionId: id });
        result = { connected: true, subscriptionId: id, subscriptions: [{ id, tenantId, name: 'Démo', account: 'demo@example.invalid' }] };
      }
      return response(result);
    });
    const ui = app(async (input) => response(String(input).endsWith('/copilot') ? { connected: false } : { method: 'cli' }),
      undefined, undefined, { portalFetch, clearInterval, setInterval: (run) => { timers.push(run); return timers.length; } });
    await ui.renderConnections();
    await vi.waitFor(() => expect(namedButton(ui.root, 'Se connecter à Azure').disabled).toBe(false));
    expect(portalFetch.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    await namedButton(ui.root, 'Se connecter à Azure').listeners.click!();
    expect(find(ui.root, (element) => element.tag === 'button' && element.textContent === 'Connexion Microsoft en cours…')?.disabled).toBe(true);
    expect(namedButton(ui.root, 'Annuler la connexion Azure').hidden).toBe(false);
    result = { connected: true, subscriptionId: null, subscriptions: [{ id, tenantId, name: 'Démo', account: 'demo@example.invalid' }] };
    timers[0]!();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Connecté à Azure · Choisis un abonnement')).toBeDefined());
    expect(namedButton(ui.root, 'Utiliser cet abonnement').disabled).toBe(true);
    const select = find(ui.root, (element) => element.attributes['aria-label'] === 'Abonnement Azure')!;
    select.value = id;
    select.listeners.change!();
    await namedButton(ui.root, 'Utiliser cet abonnement').listeners.click!();
    expect(find(ui.root, (element) => element.textContent === 'Connecté à Azure · Abonnement sélectionné')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === `Abonnement : Démo · Compte : demo@example.invalid · Tenant : ${tenantId}`)).toBeDefined();
    expect(clearInterval).toHaveBeenCalledOnce();
  });

  it('retire la confirmation visuelle pendant une reconnexion et rétablit les actions non connectées après échec', async () => {
    const pending = deferred<Response>();
    const ui = app(async (input, options) => {
      if (!String(input).endsWith('/copilot')) return response({ method: 'cli' });
      return options?.method === 'POST' ? pending.promise : response({ connected: true, login: 'demo' });
    });
    await ui.renderConnections();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Se reconnecter à GitHub')).toBeDefined());
    const reconnect = find(ui.root, (element) => element.tag === 'button' && element.textContent === 'Se reconnecter à GitHub')!;
    const running = reconnect.listeners.click!();
    expect(reconnect.disabled).toBe(true);
    expect(reconnect.textContent).toBe('Génération du code…');
    expect(find(ui.root, (element) => element.className === 'copilot-connection-check')).toBeUndefined();
    pending.resolve(response({ connected: false, loginFlow: { status: 'failed', error: 'Connexion refusée.' } }));
    await running;
    expect(reconnect.textContent).toBe('Se connecter à GitHub');
    expect(reconnect.disabled).toBe(false);
    expect(find(ui.root, (element) => element.className === 'copilot-connection-status')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === 'Connexion refusée.')).toBeDefined();
  });

  it('montre le chargement manuel jusqu’à la fin des deux requêtes PR, bloque les doubles clics et réactive le bouton après erreur', async () => {
    let slow = false;
    const dashboardPending = deferred<Response>();
    const historyPending = deferred<Response>();
    const data = { ...dashboard, workItems: [], azureConnectionRevision: 'a', pullRequests: [
      { id: 99, title: 'PR active', project: 'Projet', repository: 'repo-complet', commentCount: 0,
        url: 'https://fstq.visualstudio.com/p/_git/r/pullrequest/99' },
    ] };
    const history = {
      azureConnectionRevision: 'a', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
      pullRequests: [{ id: 10, title: 'Historique connu', project: 'Projet', repository: 'repo-complet',
        status: 'completed', creationDate: '2026-12-01T12:00:00Z', url: 'https://fstq.visualstudio.com/p/_git/r/pullrequest/10' }],
    };
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).endsWith('/history')
      ? slow ? historyPending.promise : Promise.resolve(response(history))
      : slow ? dashboardPending.promise : Promise.resolve(response(data)));
    const ui = app(fetchMock);
    ui.navigate('pullrequests');
    await ui.refreshAzure();
    await ui.refreshPullRequestHistory();
    const active = find(ui.root, (element) => element.className === 'pr-active')!;
    expect(find(active, (element) => element.className === 'c-project')?.children[0]?.textContent).toBe('Dépôt');
    expect(find(active, (element) => element.attributes.title === 'repo-complet')?.children[0]?.textContent).toBe('repo-complet');
    slow = true;
    const click = namedButton(ui.root, 'Actualiser').listeners.click!;
    const request = click();
    const loading = namedButton(ui.root, 'Actualisation…');
    expect(loading.disabled).toBe(true);
    expect(loading.attributes['aria-busy']).toBe('true');
    expect(click()).toBe(request);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(find(ui.root, (element) => element.textContent === 'Historique connu')).toBeDefined();
    dashboardPending.resolve(response({ error: 'Dashboard indisponible' }, 502));
    await ui.refreshAzure();
    expect(namedButton(ui.root, 'Actualisation…').disabled).toBe(true);
    historyPending.resolve(response({ error: 'Historique indisponible' }, 502));
    await request;
    expect(namedButton(ui.root, 'Actualiser').disabled).toBe(false);
    expect(namedButton(ui.root, 'Actualiser').attributes['aria-busy']).toBe('false');
    expect(find(ui.root, (element) => element.textContent === "Impossible d'actualiser Azure DevOps : Dashboard indisponible")).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Historique indisponible')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Historique connu')).toBeDefined();
  });

  it('programme une actualisation automatique toutes les dix minutes, discrète et suspendue si l’onglet est masqué', async () => {
    const timers: Array<{ run: () => void; delay: number }> = [];
    let hidden = false;
    let calls = 0;
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).endsWith('/api/state')
      ? Promise.resolve(response({ repoContext: { inGitRepo: false }, resolvedActions: [], azureConnectionRevision: 'a' }))
      : ++calls === 1 ? Promise.resolve(response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' })) : pending.promise);
    const ui = app(fetchMock, undefined, undefined, {
      setInterval: (run, delay) => { timers.push({ run, delay }); return timers.length; },
      visibilityState: () => hidden ? 'hidden' : 'visible',
    });
    await ui.init();
    await ui.refreshAzure();
    expect(timers).toHaveLength(1);
    expect(timers[0]!.delay).toBe(10 * 60_000);
    hidden = true;
    timers[0]!.run();
    expect(calls).toBe(1);
    hidden = false;
    timers[0]!.run();
    expect(calls).toBe(2);
    expect(namedButton(ui.root, 'Actualiser').disabled).toBe(false);
    expect(find(ui.root, (element) => element.children.some((child) => child.textContent === 'Actualisation…'))).toBeUndefined();
    pending.resolve(response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    expect(namedButton(ui.root, 'Actualiser').attributes['aria-busy']).toBe('false');
  });

  it('précharge les PR après le dashboard identifié et garde les résultats visibles pendant une actualisation lente', async () => {
    let slow = false;
    const pending = deferred<Response>();
    const history = {
      azureConnectionRevision: 'a', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
      pullRequests: [{ id: 10, title: 'PR préchargée', project: 'Projet', repository: 'Repo',
        status: 'completed', creationDate: '2026-12-01T12:00:00Z', url: 'https://fstq.visualstudio.com/p/_git/r/pullrequest/10' }],
    };
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).endsWith('/history')
      ? slow ? pending.promise : Promise.resolve(response(history))
      : Promise.resolve(response({ ...dashboard, workItems: [], accountKey: 'account', azureConnectionRevision: 'a' })));
    const ui = app(fetchMock);
    ui.navigate('overview');
    await ui.refreshAzure();
    await ui.refreshPullRequestHistory();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/history'))).toHaveLength(1);
    expect(find(ui.root, (element) => element.className === 'pr-history')).toBeUndefined();
    ui.navigate('pullrequests');
    expect(find(ui.root, (element) => element.textContent === 'PR préchargée')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Chargement des PR récentes…')).toBeUndefined();
    slow = true;
    const refresh = ui.refreshPullRequestHistory(true);
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    expect(find(ui.root, (element) => element.textContent === 'PR préchargée')).toBeDefined();
    expect(ui.refreshPullRequestHistory(true)).toBe(refresh);
    pending.resolve(response({ error: 'Azure indisponible' }, 502));
    await refresh;
    expect(find(ui.root, (element) => element.textContent === 'PR préchargée')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Azure indisponible')).toBeDefined();
  });

  it('limite l’Overview à deux filtres et conserve les filtres détaillés séparément dans Éléments de travail', async () => {
    const ui = app(async () => response({
      ...dashboard,
      workItems: [...dashboard.workItems,
        { ...dashboard.workItems[0], id: 2, state: 'Closed' },
        { ...dashboard.workItems[0], id: 3, state: 'QA TI' }],
    }));
    ui.navigate('overview');
    await ui.refreshAzure();
    const chips = (node: Element): Element[] => [
      ...(node.className.startsWith('filter-chip') ? [node] : []), ...node.children.flatMap(chips),
    ];
    expect(chips(ui.root).map((chip) => chip.children[0]?.textContent)).toEqual(['Dans ma cour (1)', 'Testable par l’analyste (1)']);
    namedButton(ui.root, 'Testable par l’analyste (1)').listeners.click!();
    ui.navigate('workitems');
    expect(namedButton(ui.root, 'Tous (3)')).toBeDefined();
    expect(namedButton(ui.root, 'Closed (1)')).toBeDefined();
    namedButton(ui.root, 'Tous (3)').listeners.click!();
    ui.navigate('overview');
    expect(chips(ui.root)).toHaveLength(2);
    expect(namedButton(ui.root, 'Testable par l’analyste (1)').className).toBe('filter-chip active');
    expect(find(ui.root, (element) => element.textContent === '#2')).toBeUndefined();
    ui.navigate('workitems');
    expect(namedButton(ui.root, 'Tous (3)').className).toBe('filter-chip active');
  });

  it('charge l’historique à l’ouverture s’il n’est pas préparé et ne le montre jamais dans l’Overview', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).endsWith('/history')
      ? pending.promise : Promise.resolve(response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' })));
    const ui = app(fetchMock);
    ui.navigate('overview');
    await ui.refreshAzure();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(find(ui.root, (element) => element.className === 'pr-history')).toBeUndefined();
    ui.navigate('pullrequests');
    expect(find(ui.root, (element) => element.textContent === 'Chargement des PR récentes…')).toBeDefined();
    ui.navigate('overview');
    pending.resolve(response({
      azureConnectionRevision: 'a', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
      pullRequests: ['active', 'completed', 'abandoned'].map((status, i) => ({
        id: i + 10, title: `Historique ${status}`, status, creationDate: '2026-12-01T12:00:00Z',
        project: 'Projet', repository: 'Repo', url: `https://fstq.visualstudio.com/p/_git/r/pullrequest/${i + 10}`,
      })),
    }));
    ui.navigate('pullrequests');
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Historique completed')).toBeDefined());
    for (const label of ['Active', 'Terminée', 'Abandonnée', 'Créée le']) {
      expect(find(ui.root, (element) => element.children.some((child) => child.textContent === label))).toBeDefined();
    }
    const history = find(ui.root, (element) => element.className === 'pr-history')!;
    const header = find(history, (element) => element.className === 'rack-head')!;
    expect(header.children[2]?.children[0]?.textContent).toBe('Dépôt');
    const repository = find(history, (element) => element.className === 'c-project' && element.attributes.title === 'Repo');
    expect(repository?.children[0]?.textContent).toBe('Repo');
    expect(find(history, (element) => element.textContent === 'Projet')).toBeUndefined();
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.className === 'pr-history')).toBeUndefined();
    ui.navigate('pullrequests');
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/history'))).toHaveLength(1);
  });

  it('signale un échec d’historique sans boucle de requêtes et permet de réessayer avec Actualiser', async () => {
    let fail = true;
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/history')
      ? fail ? response({ error: 'Historique indisponible' }, 502) : response({
        azureConnectionRevision: 'a', startDate: '2026-11-19', endDate: '2026-12-02',
        pullRequests: [], errors: [{ project: 'Projet', section: 'Historique PR', message: 'Accès refusé' }],
      }) : response({ ...dashboard, azureConnectionRevision: 'a' }));
    const ui = app(fetchMock);
    ui.navigate('pullrequests');
    await ui.refreshAzure();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Historique indisponible')).toBeDefined());
    ui.navigate('overview');
    ui.navigate('pullrequests');
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/history'))).toHaveLength(1);
    fail = false;
    namedButton(ui.root, 'Actualiser').listeners.click!();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Projet — Historique PR : Accès refusé')).toBeDefined());
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/history'))).toHaveLength(2);
  });

  it('génère et copie la demande de la semaine affichée, dédupliquée, avec les liens et sans heures', async () => {
    const url = 'https://fstq.visualstudio.com/p/_workitems/edit/';
    const calendar = {
      range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-02' },
      entries: [
        { id: 'old', date: '2026-11-25', title: 'Tâche précédente', workItemId: 99, url: `${url}99`, hours: 2 },
        { id: 'a', date: '2026-11-30', title: 'Ancien titre', workItemId: 1, url: `${url}1`, hours: 3 },
        { id: 'b', date: '2026-11-30', title: 'Point équipe', hours: 1 },
        { id: 'c', date: '2026-12-01', title: 'Compte bancaire Employeur', workItemId: 1, url: `${url}1`, hours: 4 },
        { id: 'd', date: '2026-12-02', title: '  Point   équipe  ', hours: 2 },
        { id: 'e', date: '2026-12-02', title: 'Compte bancaire Employeur', workItemId: 2, url: `${url}2` },
      ],
    };
    const writeClipboard = vi.fn(async (_text: string) => {});
    const fetchMock = vi.fn<typeof fetch>(async (input) => response(String(input).endsWith('/api/calendar') ? calendar
      : String(input).endsWith('/api/calendar/sync') ? { added: 0 } : dashboard));
    const ui = app(fetchMock, undefined, undefined, { writeClipboard });
    await ui.openCalendar();
    await ui.syncCalendar();
    namedButton(ui.root, 'Demander des lignes de temps').listeners.click!();
    const expected = `Hello\n\nJoanne, j'aurais besoin d'heures pour :\n\nCompte bancaire Employeur - ${url}1\n\nPoint équipe\n\nCompte bancaire Employeur - ${url}2\n\nMerci !`;
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).toBe(expected);
    await namedButton(ui.root, 'Copier le message').listeners.click!();
    expect(writeClipboard).toHaveBeenCalledWith(expected);
    expect(find(ui.root, (element) => element.textContent === 'Message copié. Tu peux le coller dans Teams.')).toBeDefined();
    expect(fetchMock.mock.calls.every(([input]) => String(input).startsWith('/api/'))).toBe(true);
  });

  it('conserve les brouillons modifiés par semaine et pendant la synchronisation, sans les écraser sans accord', async () => {
    const range = { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-02' };
    let entries = [
      { id: 'a', date: '2026-11-25', title: 'Tâche précédente' },
      { id: 'b', date: '2026-11-30', title: 'Tâche courante' },
    ];
    let added = 0;
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const ui = app(async (input) => response(String(input).endsWith('/api/calendar') ? { range, entries }
      : String(input).endsWith('/api/calendar/sync') ? { added } : dashboard), undefined, undefined, { confirm });
    await ui.openCalendar();
    await ui.syncCalendar();
    namedButton(ui.root, 'Demander des lignes de temps').listeners.click!();
    const editor = find(ui.root, (element) => element.tag === 'textarea')!;
    editor.value = 'Hello\n\nAutre destinataire, voici mon message personnalisé.\n\nMerci !';
    editor.listeners.input!();
    entries = [...entries, { id: 'c', date: '2026-12-02', title: 'Nouvelle tâche' }];
    added = 1;
    await ui.syncCalendar();
    expect(find(ui.root, (element) => element.tag === 'textarea')).toBe(editor);
    namedButton(ui.root, 'Semaine précédente').listeners.click!();
    namedButton(ui.root, 'Demander des lignes de temps').listeners.click!();
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).toContain('Tâche précédente');
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).not.toContain('Tâche courante');
    namedButton(ui.root, 'Semaine courante').listeners.click!();
    namedButton(ui.root, 'Demander des lignes de temps').listeners.click!();
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).toBe(editor.value);
    namedButton(ui.root, 'Régénérer depuis le calendrier').listeners.click!();
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).toBe(editor.value);
    namedButton(ui.root, 'Régénérer depuis le calendrier').listeners.click!();
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).toContain('Nouvelle tâche');
    expect(find(ui.root, (element) => element.tag === 'textarea')?.value).not.toContain('message personnalisé');
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('désactive les demandes vides et conserve le brouillon en cas de refus du presse-papiers', async () => {
    const calendar = {
      range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-02' },
      entries: [] as Array<{ id: string; date: string; title: string }>,
    };
    const writeClipboard = vi.fn(async (_text: string) => { throw new Error('Accès refusé'); });
    const ui = app(async (input) => response(String(input).endsWith('/api/calendar') ? calendar
      : String(input).endsWith('/api/calendar/sync') ? { added: 0 } : dashboard), undefined, undefined, { writeClipboard });
    await ui.openCalendar();
    await ui.syncCalendar();
    expect(namedButton(ui.root, 'Demander des lignes de temps').disabled).toBe(true);
    calendar.entries.push({ id: 'a', date: '2026-12-01', title: 'Point équipe' });
    await ui.openCalendar();
    await ui.syncCalendar();
    namedButton(ui.root, 'Demander des lignes de temps').listeners.click!();
    const editor = find(ui.root, (element) => element.tag === 'textarea')!;
    const original = editor.value;
    editor.value = '';
    editor.listeners.input!();
    expect(namedButton(ui.root, 'Copier le message').disabled).toBe(true);
    editor.value = original;
    editor.listeners.input!();
    await namedButton(ui.root, 'Copier le message').listeners.click!();
    expect(find(ui.root, (element) => element.attributes.role === 'alert' && element.textContent.includes('Copie impossible : Accès refusé'))).toBeDefined();
    expect(editor.value).toBe(original);
    expect(namedButton(ui.root, 'Copier le message').disabled).toBe(false);
  });

  it('remplace les totaux par les nouveautés persistantes et ne les acquitte qu’à l’ouverture de la tâche', async () => {
    const storage = new Map<string, string>();
    let data = {
      ...dashboard, accountKey: 'compte-a',
      workItems: [{ ...dashboard.workItems[0]!, url: 'https://fstq.visualstudio.com/p/_workitems/edit/1' }],
    };
    const fetchMock = vi.fn<typeof fetch>(async () => response(data));
    const ui = app(fetchMock, undefined, storage);
    ui.navigate('workitems');
    await ui.refreshAzure();
    expect(badge(ui.root).hidden).toBe(true);
    expect(badge(ui.root).textContent).toBe('');
    data = { ...data, workItems: [
      { ...data.workItems[0]!, changedDate: '2026-12-01T10:00:00Z' },
      { ...data.workItems[0]!, id: 2, url: 'https://fstq.visualstudio.com/p/_workitems/edit/2' },
    ] };
    await ui.refreshAzure();
    expect(badge(ui.root).textContent).toBe('2');
    ui.navigate('overview');
    ui.navigate('workitems');
    await ui.refreshAzure();
    expect(badge(ui.root).textContent).toBe('2');
    const reloaded = app(fetchMock, undefined, storage);
    reloaded.navigate('workitems');
    await reloaded.refreshAzure();
    expect(badge(reloaded.root).textContent).toBe('2');
    await find(reloaded.root, (element) => element.tag === 'a'
      && element.attributes.href === data.workItems[0]!.url)!.listeners.click!();
    expect(badge(reloaded.root).textContent).toBe('1');
    await reloaded.refreshAzure();
    expect(badge(reloaded.root).textContent).toBe('1');
    data = { ...data, accountKey: 'compte-b' };
    await reloaded.refreshAzure();
    expect(badge(reloaded.root).hidden).toBe(true);
    data = { ...data, accountKey: 'compte-a' };
    await reloaded.refreshAzure();
    expect(badge(reloaded.root).textContent).toBe('1');
  });

  it('compte une seule nouveauté par tâche principale et acquitte ses sous-tâches ensemble', async () => {
    const parent = { ...dashboard.workItems[0]!, type: 'User Story' };
    let workItems = [parent];
    const ui = app(async () => response({ ...dashboard, accountKey: 'a', workItems }));
    ui.navigate('workitems');
    await ui.refreshAzure();
    workItems = [parent, ...[2, 3].map((id) => ({ ...parent, id, type: 'Task', parentId: 1 }))];
    await ui.refreshAzure();
    expect(badge(ui.root).textContent).toBe('1');
    expect(find(ui.root, (element) => element.attributes.title === 'Nouvelle tâche assignée' && !element.hidden)).toBeDefined();
    await find(ui.root, (element) => element.className === 'work-item-title-link')!.listeners.click!();
    expect(badge(ui.root).hidden).toBe(true);
    expect(find(ui.root, (element) => element.className === 'work-item-unread' && !element.hidden)).toBeUndefined();
  });

  it('ne marque pas lu un changement de tâche arrivé pendant le chargement de son analyse', async () => {
    const pending = deferred<Response>();
    let item = { ...dashboard.workItems[0]! };
    const ui = app(async (input) => String(input).includes('/analysis') ? pending.promise
      : response({ ...dashboard, accountKey: 'a', workItems: [item] }));
    ui.navigate('workitems');
    await ui.refreshAzure();
    const loading = ui.openAnalysis(1);
    item = { ...item, changedDate: '2026-12-01T10:00:00Z' };
    await ui.refreshAzure();
    expect(badge(ui.root).textContent).toBe('1');
    pending.resolve(response({ sources: [], wikis: [], warnings: [], loadedAt: Date.now() }));
    await loading;
    expect(badge(ui.root).textContent).toBe('1');
  });

  it('signale un wiki modifié après contrôle en arrière-plan sans le marquer lu ni masquer un accès partiel', async () => {
    let version: string | null = 'wiki-v1';
    const now = Date.now();
    const storage = new Map<string, string>();
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).includes('/analysis') ? response({
      workItemId: 1, sources: [], warnings: version ? [] : ['Wiki inaccessible'], loadedAt: Date.now(), wikiVersion: version,
      wikis: version ? [{ url: 'https://fstq.visualstudio.com/p/_wiki/wikis/wiki/1', path: '/Page', html: '', sourceIds: [1], images: [] }] : [],
    }) : response({
      ...dashboard, accountKey: 'a', azureConnectionRevision: 'r',
      workItems: [{ ...dashboard.workItems[0]!, state: 'QA TI' }],
    }));
    const ui = app(fetchMock, undefined, storage);
    ui.navigate('workitems');
    await ui.refreshAzure();
    await ui.openAnalysis(1);
    expect(badge(ui.root).hidden).toBe(true);
    ui.navigate('workitems');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 6 * 60_000);
    try {
      version = 'wiki-v2';
      await ui.refreshAzure();
      await vi.waitFor(() => expect(badge(ui.root).textContent).toBe('1'));
      expect(find(ui.root, (element) => element.textContent === 'Analyse wiki')).toBeUndefined();
      ui.navigate('workitems');
      expect(badge(ui.root).textContent).toBe('1');
      version = null;
      const reopened = app(fetchMock, undefined, storage);
      reopened.navigate('workitems');
      await reopened.refreshAzure();
      await reopened.openAnalysis(1, undefined, true);
      expect(badge(reopened.root).textContent).toBe('1');
      version = 'wiki-v2';
      await reopened.openAnalysis(1, undefined, true);
      expect(badge(reopened.root).hidden).toBe(true);
    } finally {
      clock.mockRestore();
    }
  });

  it('signale les nouveaux commentaires même à total égal et attend l’ouverture de la PR', async () => {
    const pr = { id: 7, title: 'Une PR', project: 'Test', repository: 'Repo', url: 'https://fstq.visualstudio.com/p/_git/repo/pullrequest/7', commentCount: 1, commentIds: ['1:1'], commentsAvailable: true };
    let data = { ...dashboard, accountKey: 'a', pullRequests: [pr] };
    const ui = app(async () => response(data));
    ui.navigate('pullrequests');
    await ui.refreshAzure();
    expect(badge(ui.root, 'Pull requests').hidden).toBe(true);
    data = { ...data, pullRequests: [{ ...pr, commentIds: ['1:2'] }] };
    await ui.refreshAzure();
    expect(badge(ui.root, 'Pull requests').textContent).toBe('1');
    await namedButton(ui.root, 'Copier la demande de revue').listeners.click!();
    expect(badge(ui.root, 'Pull requests').textContent).toBe('1');
    ui.navigate('pullrequests');
    expect(badge(ui.root, 'Pull requests').textContent).toBe('1');
    data = { ...data, pullRequests: [{ ...pr, commentCount: 0, commentsAvailable: false }] };
    await ui.refreshAzure();
    expect(badge(ui.root, 'Pull requests').textContent).toBe('1');
    data = { ...data, pullRequests: [{ ...pr, commentIds: ['1:2'] }] };
    await ui.refreshAzure();
    await find(ui.root, (element) => element.tag === 'a' && element.attributes.href === pr.url)!.listeners.click!();
    expect(badge(ui.root, 'Pull requests').hidden).toBe(true);
    await ui.refreshAzure();
    expect(badge(ui.root, 'Pull requests').hidden).toBe(true);
  });

  it('charge l’analyse au clic et ignore une réponse après un changement de vue', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).includes('/workitems/1/analysis')
      ? pending.promise : Promise.resolve(response(dashboard)));
    const ui = app(fetchMock);
    ui.navigate('workitems');
    await ui.refreshAzure();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/analysis'))).toBe(false);
    const button = find(ui.root, (element) => element.attributes['aria-label'] === 'Analyse de #1')!;
    const request = button.listeners.click!();
    expect(ui.state.activeNav).toBe('analysis:1');
    ui.navigate('overview');
    pending.resolve(response({ sources: [], wikis: [], warnings: [] }));
    await request;
    expect(ui.state.activeNav).toBe('overview');
    expect(find(ui.root, (element) => element.textContent === 'Analyse wiki')).toBeUndefined();
  });

  it('signale un échec de récupération de l’analyse et propose de réessayer', async () => {
    const ui = app(vi.fn<typeof fetch>().mockResolvedValue(response({ error: 'Accès refusé' }, 502)));
    await ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.textContent === 'Accès refusé')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Réessayer')).toBeDefined();
  });

  it('précharge dans ma cour, partage la requête avec le clic et réouvre immédiatement le document', async () => {
    const pending = deferred<Response>();
    const context = { sources: [], wikis: [], warnings: [], loadedAt: Date.now() };
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.includes('/analysis')) return pending.promise;
      if (path.endsWith('/api/state')) return Promise.resolve(response({ resolvedActions: [], azureConnectionRevision: 'a' }));
      return Promise.resolve(response({
        ...dashboard, azureConnectionRevision: 'a',
        workItems: [...dashboard.workItems, { ...dashboard.workItems[0], id: 2, state: 'QA TI' }],
      }));
    });
    const ui = app(fetchMock);
    await ui.init();
    await ui.refreshAzure();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/analysis')).map(([input]) => input))
      .toEqual(['/api/azure-devops/workitems/1/analysis']);
    const request = ui.openAnalysis(1);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/analysis'))).toHaveLength(1);
    pending.resolve(response(context));
    await request;
    ui.navigate('workitems');
    const reopened = ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.textContent === 'Analyse wiki')).toBeDefined();
    expect(find(ui.root, (element) => element.attributes.role === 'status')?.hidden).toBe(true);
    await reopened;
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/analysis'))).toHaveLength(1);
  });

  it('prépare les autres tâches au survol ou au focus et conserve le document si le rechargement échoue', async () => {
    const pending = deferred<Response>();
    const failed = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.endsWith('?refresh=true')) return failed.promise;
      if (path.includes('/analysis')) return pending.promise;
      return Promise.resolve(response(dashboard));
    });
    const ui = app(fetchMock);
    ui.navigate('workitems');
    await ui.refreshAzure();
    const button = find(ui.root, (element) => element.attributes['aria-label'] === 'Analyse de #1')!;
    button.listeners.pointerenter!();
    button.listeners.focus!();
    const request = button.listeners.click!();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/analysis'))).toHaveLength(1);
    pending.resolve(response({ sources: [], wikis: [], warnings: [] }));
    await request;
    const reload = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Recharger l’analyse'))!.listeners.click!();
    expect(find(ui.root, (element) => element.textContent === 'Analyse wiki')).toBeDefined();
    failed.resolve(response({ error: 'Azure indisponible' }, 502));
    await reload;
    expect(find(ui.root, (element) => element.textContent === 'Analyse wiki')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent.includes('Analyse en mémoire affichée · Azure indisponible'))).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Réessayer')).toBeDefined();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/analysis'))).toHaveLength(2);
  });

  it('ne réutilise pas une analyse ni son chargement après une déconnexion', async () => {
    const pending = deferred<Response>();
    let analysisCalls = 0;
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).includes('/analysis')) {
        analysisCalls++;
        return analysisCalls === 1 ? pending.promise : Promise.resolve(response({ sources: [], wikis: [], warnings: ['Nouvelle réponse'] }));
      }
      return Promise.resolve(response({ method: init?.method === 'POST' ? 'none' : 'cli', azureConnectionRevision: 'b' }));
    });
    const ui = app(fetchMock);
    const old = ui.openAnalysis(1);
    await ui.renderConnections();
    await find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Déconnecter du hub'))!.listeners.click!();
    pending.resolve(response({ sources: [], wikis: [], warnings: ['Ancienne réponse'] }));
    await old;
    await ui.openAnalysis(1);
    expect(analysisCalls).toBe(2);
    expect(find(ui.root, (element) => element.textContent === 'Ancienne réponse')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === 'Nouvelle réponse')).toBeDefined();
  });

  it('ajoute au jour courant uniquement les groupes dans ma cour', async () => {
    const workItems = [
      { id: 11, title: 'Sous-tâche', state: 'New', type: 'Task', parentId: 10, project: 'Test', url: 'https://fstq.visualstudio.com/p/_workitems/edit/11', changedDate: '2026-12-30' },
      { id: 20, title: 'Analyste', state: 'QA TI', type: 'Task', project: 'Test', url: 'https://fstq.visualstudio.com/p/_workitems/edit/20', changedDate: '2026-12-30' },
    ];
    const contextParents = [{ id: 10, title: 'Parent actif', state: 'Active', type: 'User Story', project: 'Test', url: 'https://fstq.visualstudio.com/p/_workitems/edit/10', changedDate: '2026-12-30' }];
    const calendar = {
      entries: [{ id: 'existing', date: '2026-12-30', title: 'Sous-tâche', workItemId: 11, url: workItems[0]!.url }],
      range: { start: '2026-12-21', currentWeek: '2026-12-28', end: '2027-01-03', today: '2026-12-30' },
    };
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' }));
      if (path.endsWith('/api/azure-devops')) return Promise.resolve(response({
        workItems, contextParents, pullRequests: [],
        errors: [{ project: 'Test', section: 'Commentaires PR', message: 'Commentaires indisponibles' }],
        azureConnectionRevision: 'a',
      }));
      if (path.endsWith('/api/calendar/sync')) return Promise.resolve(response({ added: 0 }));
      return Promise.resolve(response(calendar));
    });
    const ui = app(fetchMock);
    await ui.init();
    await ui.refreshAzure();
    await ui.openCalendar();
    await ui.syncCalendar();
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/api/calendar/sync'));
    expect(call).toBeDefined();
    expect(JSON.parse(String(call![1]?.body))).toEqual({
      date: '2026-12-30',
      items: [{ title: 'Parent actif', workItemId: 10, url: 'https://fstq.visualstudio.com/p/_workitems/edit/10' }],
    });
    expect(find(ui.root, (element) => element.textContent.includes('vendredi'))).toBeDefined();
    expect(find(ui.root, (element) => element.textContent.includes('samedi'))).toBeUndefined();
    find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Ajouter une tâche'))!.listeners.click!();
    const selector = find(ui.root, (element) => element.tag === 'select')!;
    expect(selector.children.map((option) => option.attributes.value)).toEqual(['', '20', '10']);
    find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Annuler'))!.listeners.click!();
    find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Modifier'))!.listeners.click!();
    const editingSelector = find(ui.root, (element) => element.tag === 'select')!;
    expect(editingSelector.children.some((option) => option.attributes.value === '11')).toBe(true);
    expect(editingSelector.value).toBe('11');
  });

  it('réaffiche le cache de l’onglet et actualise discrètement en arrière-plan', async () => {
    const session = new Map<string, string>();
    const pending = deferred<Response>();
    const revision = 'revision-a';
    const apiState = { repoContext: null, resolvedActions: [], azureConnectionRevision: revision };
    const firstFetch = vi.fn<typeof fetch>((input) => Promise.resolve(String(input).endsWith('/api/state')
      ? response(apiState)
      : response({ ...dashboard, azureConnectionRevision: revision })));
    const first = app(firstFetch, session);
    await first.init();
    await first.refreshAzure();
    expect(session.has('copilot-hub:azure-dashboard')).toBe(true);

    const nextFetch = vi.fn<typeof fetch>((input) => String(input).endsWith('/api/state')
      ? Promise.resolve(response(apiState))
      : pending.promise);
    const reloaded = app(nextFetch, session);
    await reloaded.init();
    expect(find(reloaded.root, (element) => element.textContent === 'Test')).toBeDefined();
    expect(find(reloaded.root, (element) => element.textContent === 'Nexus-Fondftq')).toBeDefined();
    expect(find(reloaded.root, (element) => element.textContent.includes('Azure DevOps en cours'))).toBeUndefined();
    expect(nextFetch).toHaveBeenCalledTimes(2);
    const request = reloaded.refreshAzure();
    pending.resolve(response({
      ...dashboard,
      workItems: [{ ...dashboard.workItems[0], title: 'Mis à jour' }],
      azureConnectionRevision: revision,
    }));
    await request;
    expect(find(reloaded.root, (element) => element.textContent === 'Mis à jour')).toBeDefined();
    expect(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')).toContain('<title>Nexus-Fondftq</title>');
  });

  it('ne restaure pas le cache après un changement de connexion dans un autre onglet', async () => {
    const key = 'copilot-hub:azure-dashboard';
    const session = new Map([[key, JSON.stringify({ revision: 'ancienne', dashboard })]]);
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).endsWith('/api/state')
      ? Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'nouvelle' }))
      : pending.promise);
    const ui = app(fetchMock, session);
    await ui.init();
    expect(session.has(key)).toBe(false);
    expect(find(ui.root, (element) => element.textContent === 'Test')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === 'Chargement Azure DevOps en cours…')).toBeDefined();
    const request = ui.refreshAzure();
    pending.resolve(response({ ...dashboard, azureConnectionRevision: 'nouvelle' }));
    await request;
    expect(find(ui.root, (element) => element.textContent === 'Test')).toBeDefined();
  });

  it('conserve le cache affiché et signale une erreur d’actualisation', async () => {
    const session = new Map([['copilot-hub:azure-dashboard', JSON.stringify({ revision: 'a', dashboard })]]);
    const fetchMock = vi.fn<typeof fetch>((input) => Promise.resolve(String(input).endsWith('/api/state')
      ? response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' })
      : response({ error: 'indisponible' }, 502)));
    const ui = app(fetchMock, session);
    await ui.init();
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.textContent === 'Test')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent.includes('indisponible'))).toBeDefined();
  });

  it('efface le cache de l’onglet lors de la déconnexion', async () => {
    const namedDashboard = { ...dashboard, displayName: 'Camille Exemple' };
    const session = new Map([['copilot-hub:azure-dashboard', JSON.stringify({ revision: 'a', dashboard: namedDashboard })]]);
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' }));
      if (String(input).endsWith('/api/azure-devops')) return Promise.resolve(response({ ...namedDashboard, azureConnectionRevision: 'a' }));
      return Promise.resolve(response({ method: init?.method === 'POST' ? 'none' : 'cli', azureConnectionRevision: 'b' }));
    });
    const ui = app(fetchMock, session);
    await ui.init();
    await ui.refreshAzure();
    await ui.renderConnections();
    expect(find(ui.root, (element) => element.textContent === 'Bonjour Camille Exemple' && !element.hidden)).toBeDefined();
    const disconnect = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Déconnecter du hub'));
    expect(disconnect).toBeDefined();
    await disconnect!.listeners.click!();
    expect(session.has('copilot-hub:azure-dashboard')).toBe(false);
    expect(ui.state.azure).toBeNull();
    expect(find(ui.root, (element) => element.className === 'user-greeting')?.hidden).toBe(true);
  });

  it('met à jour le nom après un chargement en arrière-plan sur une autre vue', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      if (String(input).endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' }));
      if (String(input).endsWith('/api/azure-devops')) return pending.promise;
      return Promise.resolve(response({ method: 'cli' }));
    });
    const ui = app(fetchMock);
    await ui.init();
    await ui.renderConnections();
    expect(find(ui.root, (element) => element.className === 'user-greeting')?.hidden).toBe(true);
    pending.resolve(response({ ...dashboard, displayName: 'Camille Exemple', azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.textContent === 'Bonjour Camille Exemple' && !element.hidden)).toBeDefined();
  });

  it('charge le nom du nouveau compte après un changement de connexion', async () => {
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' }));
      if (String(input).endsWith('/api/azure-devops')) return Promise.resolve(response({ ...dashboard, displayName: 'Nouveau compte', azureConnectionRevision: 'b' }));
      return Promise.resolve(response({ method: 'cli', azureConnectionRevision: init?.method === 'POST' ? 'b' : 'a' }));
    });
    const ui = app(fetchMock);
    await ui.init();
    await ui.refreshAzure();
    await ui.renderConnections();
    const button = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Utiliser Azure CLI'));
    await button!.listeners.click!();
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.textContent === 'Bonjour Nouveau compte' && !element.hidden)).toBeDefined();
  });

  it('trie les parents et leurs sous-tâches par dernière mise à jour, les dates inconnues en dernier', async () => {
    const item = (id: number, changedDate: string, type = 'User Story', parentId?: number) => ({
      id, title: `Item ${id}`, state: 'Active', type, parentId, project: 'Test',
      url: `https://example.com/${id}`, changedDate,
    });
    const workItems = [
      item(11, '2026-03-01T00:00:00Z', 'Task', 10),
      item(2, '2026-07-01T00:00:00Z'),
      item(12, '2026-05-01T00:00:00Z', 'Task', 10),
      item(3, '2026-02-01T00:00:00Z'),
      item(4, '2026-06-30T20:00:00-04:00'),
      item(5, '2026-08-01T00:00:00Z', 'Task', 99),
    ];
    const contextParents = [item(10, '2026-04-01T00:00:00Z')];
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({ ...dashboard, workItems, contextParents }));
    const ui = app(fetchMock);
    ui.navigate('workitems');
    await ui.refreshAzure();

    const ids = (elements: Element[]) => elements.map((row) =>
      find(row, (element) => element.className === 'c-id')?.children[0]?.textContent);
    const rack = () => find(ui.root, (element) => element.className === 'rack')!;
    expect(ids(rack().children.slice(1))).toEqual(['#2', '#4', '#10', '#3']);
    const parent = rack().children[3]!;
    expect(ids(parent.children[1]!.children)).toEqual(['#12', '#11']);
    const all = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Tous (5)'));
    expect(all).toBeDefined();
    all!.listeners.click!();
    expect(ids(rack().children.slice(1))).toEqual(['#2', '#4', '#10', '#3', '#99']);
    expect(find(rack().children[5]!, (element) => element.textContent === 'Date inconnue')).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('classe les groupes selon le parent, même si les sous-tâches ont un autre état', async () => {
    const date = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const item = (id: number, type: string, state: string, parentId?: number, days = 0) => ({
      id, title: `Item ${id}`, type, state, parentId, project: 'Test',
      url: `https://example.com/${id}`, changedDate: date(days),
    });
    const workItems = [
      item(11, 'Task', 'Active', 10, 8), item(12, 'Task', 'New', 10),
      item(13, 'Task', 'QA TA', 10), item(14, 'Task', 'QA TI', 10),
      item(15, 'Task', 'Actif - TI-MIG', 10), item(20, 'User Story', 'Active', undefined, 8),
      item(21, 'Task', 'Closed', 20), item(30, 'User Story', 'Active'),
      item(31, 'User Story', 'Active', 99), item(41, 'Task', 'New', 40),
    ];
    const contextParents = [item(10, 'User Story', 'QA TI'), item(40, 'User Story', 'Sprint Terminé')];
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({ ...dashboard, workItems, contextParents }));
    const ui = app(fetchMock);
    ui.navigate('workitems');
    await ui.refreshAzure();

    const countFor = (label: string) => {
      const tile = find(ui.root, (element) => element.className.startsWith('tile')
        && element.children.some((child) => child.children.some((text) => text.textContent === label)));
      return tile?.children[0]?.children[0]?.textContent;
    };
    expect(countFor('Dans ma cour')).toBe('3');
    expect(countFor('Testable par l’analyste')).toBe('1');
    expect(countFor('Sans mise à jour (7 j et plus)')).toBe('1');
    expect(countFor('Mis à jour récemment')).toBe('2');
    const filter = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Dans ma cour (3)'));
    expect(filter).toBeDefined();
    expect(filter!.className).toBe('filter-chip active');
    expect(find(ui.root, (element) => element.textContent === '#10')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === '#40')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === '#20')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === '#21')).toBeDefined();
    const analystFilter = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Testable par l’analyste (1)'));
    expect(analystFilter).toBeDefined();
    analystFilter!.listeners.click!();
    ui.navigate('overview');
    ui.navigate('workitems');
    expect(find(ui.root, (element) => element.className === 'filter-chip active'
      && element.children.some((child) => child.textContent === 'Testable par l’analyste (1)'))).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === '#20')).toBeUndefined();
    const parent = find(ui.root, (element) => element.className === 'work-item-group'
      && Boolean(find(element.children[0]!, (child) => child.textContent === '#10')));
    expect(parent).toBeDefined();
    const children = parent!.children[1]!;
    expect(children.hidden).toBe(true);
    expect(find(children, (element) => element.textContent === '#11')).toBeDefined();
    expect(find(children, (element) => element.textContent === '#12')).toBeDefined();
    expect(find(children, (element) => element.textContent === '#13')).toBeDefined();
    expect(find(children, (element) => element.textContent === '#14')).toBeDefined();
    const toggle = find(parent!, (element) => element.className === 'work-item-toggle')!;
    const title = find(parent!, (element) => element.className === 'c-title')!;
    expect(title.children[0]?.tag).toBe('a');
    expect(title.children[0]?.attributes.href).toBe('https://example.com/10');
    expect(title.children[1]).toBe(toggle);
    expect(toggle.attributes['aria-expanded']).toBe('false');
    toggle.listeners.click!();
    expect(children.hidden).toBe(false);
    expect(toggle.attributes['aria-expanded']).toBe('true');
    expect(find(ui.root, (element) => element.textContent === '#31')).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('conserve un regroupement explicite lorsque le parent est inaccessible', async () => {
    const workItems = [1, 2].map((id) => ({
      id, type: 'Task', parentId: 99, state: 'Active', title: `Item ${id}`, project: 'Test',
      url: 'https://example.com', changedDate: new Date().toISOString(),
    }));
    const ui = app(vi.fn<typeof fetch>().mockResolvedValue(response({ ...dashboard, workItems })));
    ui.navigate('workitems');
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.textContent === 'Dans ma cour (0)')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Parent inaccessible (parent)')).toBeUndefined();
    const all = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Tous (1)'));
    expect(all).toBeDefined();
    all!.listeners.click!();
    expect(find(ui.root, (element) => element.textContent === 'Parent inaccessible (parent)')).toBeDefined();
  });

  it('sépare les états dans ma cour des états testables par l’analyste', async () => {
    const now = Date.now();
    const states = ['Active', 'Revue de code', 'Prêt au sprint', ' Actif - TI-MIG ', 'NEW', 'QA TI', 'QA TA', 'Closed', 'En ti', 'TI_MIG', 'Validation', 'ÉTI', 'Actif'];
    const workItems = states.map((state, index) => ({
      id: index + 1,
      title: `Item ${index + 1}`,
      state,
      project: 'Test',
      url: 'https://example.com',
      changedDate: new Date(now - (index % 2 === 0 ? 8 * 24 : 12) * 60 * 60 * 1000).toISOString(),
    }));
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({ ...dashboard, workItems }));
    const ui = app(fetchMock);
    ui.navigate('workitems');
    await ui.refreshAzure();

    const countFor = (label: string) => {
      const tile = find(ui.root, (element) => element.className.startsWith('tile')
        && element.children.some((child) => child.children.some((text) => text.textContent === label)));
      return tile?.children[0]?.children[0]?.textContent;
    };
    expect(countFor('Dans ma cour')).toBe('5');
    expect(countFor('Testable par l’analyste')).toBe('4');
    expect(countFor('Sans mise à jour (7 j et plus)')).toBe('4');
    expect(countFor('Mis à jour récemment')).toBe('1');

    const filter = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Dans ma cour (5)'));
    expect(filter).toBeDefined();
    filter!.listeners.click!();
    for (const id of [1, 2, 3, 5, 13]) {
      expect(find(ui.root, (element) => element.textContent === `#${id}`)).toBeDefined();
    }
    for (const id of [4, 6, 7, 8, 9, 10, 11, 12]) {
      expect(find(ui.root, (element) => element.textContent === `#${id}`)).toBeUndefined();
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('affiche les autres états par les filtres Tous et par état', async () => {
    const workItems = ['Active', 'Closed', 'Removed', 'Sprint Terminé', 'New', 'QA TA'].map((state, index) => ({
      id: index + 1,
      title: `Item ${index + 1}`,
      state,
      project: 'Test',
      url: 'https://example.com',
      changedDate: '2026-11-30T00:00:00Z',
    }));
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({ ...dashboard, workItems }));
    const ui = app(fetchMock);
    ui.navigate('workitems');
    await ui.refreshAzure();

    const textExists = (text: string) => Boolean(find(ui.root, (element) => element.textContent === text));
    const clickFilter = (label: string) => {
      const button = find(ui.root, (element) => element.tag === 'button'
        && element.children.some((child) => child.textContent === label));
      expect(button).toBeDefined();
      button!.listeners.click!();
    };

    expect(find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent.startsWith('À suivre')))).toBeUndefined();
    expect(textExists('Tous (6)')).toBe(true);
    expect(textExists('#1')).toBe(true);
    expect(textExists('#5')).toBe(true);
    for (const id of [2, 3, 4, 6]) expect(textExists(`#${id}`)).toBe(false);

    clickFilter('Tous (6)');
    for (const id of [1, 2, 3, 4, 5, 6]) expect(textExists(`#${id}`)).toBe(true);
    clickFilter('QA TA (1)');
    expect(textExists('#6')).toBe(true);
    expect(textExists('#1')).toBe(false);
    clickFilter('Closed (1)');
    expect(textExists('#2')).toBe(true);
    expect(textExists('#1')).toBe(false);
    clickFilter('Dans ma cour (2)');
    expect(textExists('#2')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('navigue pendant le chargement, partage la requête et filtre sans recharger', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => String(input).endsWith('/history')
      ? Promise.resolve(response({ pullRequests: [], errors: [], startDate: '2026-11-19', endDate: '2026-12-02' }))
      : pending.promise);
    const ui = app(fetchMock);
    ui.navigate('workitems');
    expect(ui.state.activeNav).toBe('workitems');
    ui.navigate('pullrequests');
    expect(ui.state.activeNav).toBe('pullrequests');
    const request = ui.refreshAzure();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    pending.resolve(response(dashboard));
    await request;
    expect(ui.state.activeNav).toBe('pullrequests');
    ui.navigate('workitems');
    const filter = find(ui.root, (element) => element.className === 'filter-chip');
    expect(filter).toBeDefined();
    filter!.listeners.click!();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/azure-devops')).toHaveLength(1);
  });

  it('conserve les données et la page courante en cas d’échec en arrière-plan', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(dashboard))
      .mockImplementationOnce(() => pending.promise)
      .mockResolvedValue(response({ method: 'cli' }));
    const ui = app(fetchMock);
    ui.renderOverview();
    await ui.refreshAzure();
    const request = ui.refreshAzure();
    await ui.renderConnections();
    pending.resolve(response({ error: 'indisponible' }, 502));
    await request;
    expect(ui.state.activeNav).toBe('connexions');
    expect(ui.state.azure).toEqual(dashboard);
    expect(ui.state.azureError).toContain('indisponible');
    ui.navigate('workitems');
    expect(find(ui.root, (element) => element.className === 'error'
      && element.children.some((child) => child.textContent.includes('indisponible')))).toBeDefined();
  });

  it('ignore une ancienne réponse après un changement de connexion', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/azure-devops')) return pending.promise;
      return Promise.resolve(response({ method: init?.method === 'POST' ? 'none' : 'cli' }));
    });
    const ui = app(fetchMock);
    ui.renderOverview();
    const request = ui.refreshAzure();
    await ui.renderConnections();
    const disconnect = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Déconnecter du hub'));
    expect(disconnect).toBeDefined();
    await disconnect!.listeners.click!();
    pending.resolve(response(dashboard));
    await request;
    expect(ui.state.azure).toBeNull();
    expect(ui.state.activeNav).toBe('connexions');
  });
});

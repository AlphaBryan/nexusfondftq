import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

class Element {
  children: Element[] = [];
  listeners: Record<string, () => unknown> = {};
  className = '';
  textContent = '';
  disabled = false;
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

function app(fetchMock: typeof fetch, session = new Map<string, string>()) {
  const root = new Element('root');
  const storage = new Map<string, string>();
  const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/\r?\ninit\(\);\s*$/, '\nglobalThis.testApp = { state, navigate, renderOverview, refreshAzure, renderConnections, openCalendar, syncCalendar, init };');
  const context = {
    document: {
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
    fetch: fetchMock,
    window: { setInterval: () => 1 },
  };
  runInNewContext(source, context);
  return { root, ...((context as typeof context & {
    testApp: {
      state: { activeNav: string; azure: object | null; azureError: string | null };
      navigate: (id: string) => void;
      renderOverview: (options?: object) => void;
      refreshAzure: () => Promise<void>;
      renderConnections: () => Promise<void>;
      openCalendar: () => Promise<void>;
      syncCalendar: () => Promise<void>;
      init: () => Promise<void>;
    };
  }).testApp) };
}

const dashboard = {
  workItems: [{ id: 1, title: 'Test', state: 'Active', project: 'Test', url: 'https://example.com', changedDate: '2026-11-30T00:00:00Z' }],
  pullRequests: [],
  errors: [],
};

describe('navigation du tableau de bord', () => {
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
      if (path.endsWith('/api/azure-devops')) return Promise.resolve(response({ workItems, contextParents, pullRequests: [], errors: [], azureConnectionRevision: 'a' }));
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
    const session = new Map([['copilot-hub:azure-dashboard', JSON.stringify({ revision: 'a', dashboard })]]);
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' }));
      if (String(input).endsWith('/api/azure-devops')) return Promise.resolve(response({ ...dashboard, azureConnectionRevision: 'a' }));
      return Promise.resolve(response({ method: init?.method === 'POST' ? 'none' : 'cli', azureConnectionRevision: 'b' }));
    });
    const ui = app(fetchMock, session);
    await ui.init();
    await ui.refreshAzure();
    await ui.renderConnections();
    const disconnect = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Déconnecter du hub'));
    expect(disconnect).toBeDefined();
    await disconnect!.listeners.click!();
    expect(session.has('copilot-hub:azure-dashboard')).toBe(false);
    expect(ui.state.azure).toBeNull();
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
    const fetchMock = vi.fn<typeof fetch>(() => pending.promise);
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
    expect(fetchMock).toHaveBeenCalledTimes(1);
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

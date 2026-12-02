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
  confirm?: (message: string) => boolean;
} = {}) {
  const root = new Element('root');
  const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/\r?\ninit\(\);\s*$/, '\nglobalThis.testApp = { state, navigate, renderOverview, refreshAzure, renderConnections, openCalendar, syncCalendar, openAnalysis, init };');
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
    Date,
    navigator: { clipboard: { writeText: options.writeClipboard ?? (async () => {}) } },
    fetch: fetchMock,
    window: { setInterval: () => 1, confirm: options.confirm ?? (() => true) },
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

  it('charge l’historique à l’ouverture des PR seulement, conserve tous les statuts et ne le montre jamais dans l’Overview', async () => {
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

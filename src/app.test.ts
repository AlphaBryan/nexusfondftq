import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

class Element {
  static activeElement?: Element;
  children: Element[] = [];
  parentElement?: Element;
  content = { childNodes: [] };
  listeners: Record<string, (event?: { preventDefault: () => void; key?: string; stopPropagation?: () => void; pointerType?: string; target?: Element; animationName?: string }) => unknown> = {};
  className = '';
  textContent = '';
  disabled = false;
  checked = false;
  hidden = false;
  open = false;
  value = '';
  attributes: Record<string, string> = {};
  style: Record<string, string | ((name: string, value: string) => void)> = {
    setProperty: (name: string, value: string) => { this.style[name] = value; },
  };

  constructor(public tag: string) {}

  get tagName(): string { return this.tag.toUpperCase(); }
  get isConnected(): boolean { return this.tag === 'body' || !!this.parentElement?.isConnected; }
  set innerHTML(_value: string) {
    this.children = [];
  }
  get firstElementChild(): Element {
    return new Element('svg');
  }
  get lastElementChild(): Element | undefined { return this.children[this.children.length - 1]; }
  getAttribute(name: string): string | undefined { return this.attributes[name]; }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  remove(): void { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this); }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  addEventListener(name: string, callback: () => unknown): void {
    const previous = this.listeners[name];
    this.listeners[name] = (event) => {
      const actual = event ?? { currentTarget: this, preventDefault() {}, stopPropagation() {} };
      const result = previous?.(actual);
      const next = (callback as (event: unknown) => unknown)(actual);
      return result && typeof (result as Promise<unknown>).then === 'function' ? result : next;
    };
  }
  appendChild(child: Element): void {
    child.remove();
    child.parentElement = this;
    this.children.push(child);
  }
  contains(child?: Element): boolean { return this === child || this.children.some((item) => item.contains(child)); }
  closest(selector: string): Element | undefined {
    if (selector === 'dialog[open]' && this.tag === 'dialog' && this.open) return this;
    return this.parentElement?.closest(selector);
  }
  querySelector(selector: string): Element | undefined {
    return find(this, (item) => (selector.startsWith('.') && item.className.split(' ').includes(selector.slice(1)))
      || (selector === 'dialog[open]' && item.tag === 'dialog' && item.open) || item.tag === selector);
  }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
    return { left: 100, top: 100, width: 80, height: 32, right: 180, bottom: 132 };
  }
  focus(): void { Element.activeElement = this; }
  select(): void {}
  showModal(): void { this.open = true; }
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.listeners.close?.();
  }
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
  notesFetch?: typeof fetch;
  overviewCalendar?: typeof fetch;
  writeClipboard?: (text: string) => Promise<void>;
  writeRichClipboard?: (items: Array<{ getType: (type: string) => Promise<Blob> }>) => Promise<void>;
  confirm?: (message: string) => boolean;
  setInterval?: (callback: () => void, delay: number) => number;
  setTimeout?: (callback: () => void, delay: number) => number;
  clearTimeout?: (id: number) => void;
  visibilityState?: () => string;
  clearInterval?: (id: number) => void;
  terminalWrite?: (text: string) => void;
  terminalDispose?: () => void;
  openWindow?: (url: string, target: string, features: string) => unknown;
  portalFetch?: typeof fetch;
  setLocalStorage?: (key: string, value: string) => void;
  startupFeatures?: () => Promise<Response>;
  motionMedia?: { matches: boolean; addEventListener: (name: string, callback: () => void) => void };
} = {}) {
  const root = new Element('root');
  const body = new Element('body');
  const toastRegion = Object.assign(new Element('div'), { className: 'toast-region' });
  const windowListeners = new Map<string, Set<(event: never) => void>>();
  const documentListeners = new Map<string, (event: never) => void>();
  const documentElement = Object.assign(new Element('html'), { clientWidth: 800, attributes: { 'data-motion': 'off' } });
  let starting = false;
  body.appendChild(root);
  body.appendChild(toastRegion);
  body.attributes = root.attributes;
  const scope = readFileSync(new URL('../public/work-items.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  const switches = readFileSync(new URL('../public/switch.js', import.meta.url), 'utf8').replace(/^export /gm, '');
  const source = scope + '\n' + switches + '\n' + readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace(/\r?\ninit\(\);\s*$/, '\nglobalThis.testApp = { openDeployment, openLinkedPullRequests, openPullRequestCompletion, renderRowActions, calendarTaskBreakdown, renderCalendar, calendarTaskPicker, renderInvestigationFix, renderInvestigationCode, renderStatsRanks, renderBadge, statisticsRank, state, navigate, renderOverview, refreshAzure, refreshPullRequestHistory, renderConnections, openCalendar, syncCalendar, openAnalysis, openStatistics, init, readWorkTime, workTimeTotals, renderTimeCells, effortAlerts, renderFindings, setEstimates: (estimates, loading = false, error = "") => { estimateTracking = { estimates, loading, error }; }, updateTimes: () => timeIndicators.forEach((update) => update()) };');
  const context = {
    document: {
      body,
      get activeElement() { return Element.activeElement; },
      documentElement,
      get visibilityState() { return options.visibilityState?.() ?? 'visible'; },
      getElementById: (id: string) => id === 'toast-region' ? toastRegion : root,
      addEventListener: (name: string, callback: (event: never) => void) => documentListeners.set(name, callback),
      createElement: (tag: string) => new Element(tag),
      createTextNode: (text: string) => Object.assign(new Element('#text'), { textContent: text }),
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => options.setLocalStorage ? options.setLocalStorage(key, value) : storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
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
    fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => starting && String(input) === '/api/features'
      ? options.startupFeatures?.() ?? Promise.resolve(response({ features: [{ id: 'animations', enabled: true }] }))
      : String(input).includes('/api/notes/')
      ? options.notesFetch?.(input, init) ?? Promise.resolve(response({ counts: {}, notes: [] }))
      : String(input).endsWith('/api/calendar?overview=1')
      ? options.overviewCalendar?.(input, init) ?? Promise.resolve(response({ range: { currentWeek: '2026-12-07', today: '2026-12-10' }, entries: [] }))
      : String(input).includes('/api/connections/azure-portal')
      ? options.portalFetch?.(input, init) ?? Promise.resolve(response({ connected: false, subscriptionId: null, subscriptions: [] }))
      : String(input) === '/api/costs-tracking'
      ? Promise.resolve(response({ metrics: [] }))
      : fetchMock(input, init),
    window: {
      innerWidth: 800,
      innerHeight: 700,
      matchMedia: () => options.motionMedia,
      setInterval: options.setInterval ?? (() => 1),
      clearInterval: options.clearInterval ?? (() => {}),
      setTimeout: options.setTimeout ?? ((callback: () => void, delay: number) => {
        if (delay === 2500) queueMicrotask(callback);
        return delay;
      }),
      clearTimeout: options.clearTimeout ?? (() => {}),
      requestAnimationFrame: (callback: () => void) => { callback(); return 1; },
      addEventListener: (name: string, callback: (event: never) => void) => {
        if (!windowListeners.has(name)) windowListeners.set(name, new Set());
        windowListeners.get(name)!.add(callback);
      },
      removeEventListener: (name: string, callback: (event: never) => void) => windowListeners.get(name)?.delete(callback),
      open: options.openWindow ?? (() => null),
      confirm: options.confirm ?? (() => true),
    },
  };
  runInNewContext(source, context);
  const testApp = (context as typeof context & {
    testApp: {
      openDeployment: (subject: string, item: object) => void;
      openLinkedPullRequests: (item: object, opener: Element) => void;
      openPullRequestCompletion: (pr: object, opener: Element) => void;
      renderRowActions: (subject: string, buttons: Element[]) => Element;
      calendarTaskPicker: (tasks: object[], entries: object[], start: string, editing?: object) => { element: Element; input: Element; selected: () => { id: number } | null };
      renderInvestigationFix: (fix: object | null, onFix: () => void) => Element;
      renderInvestigationCode: (investigation: object) => Element;
      renderStatsRanks: (stats: object) => Element;
      renderBadge: (badge: object, stats?: object) => Element;
      statisticsRank: (stats: object) => number;
      state: { activeNav: string; azure: object | null; azureLoadedAt: number; azureError: string | null; azureConnectionRevision: string | null; azureDevOpsConnected: boolean | null; resolvedActions: object[]; calendar: { entries: object[]; range: { start: string; currentWeek: string; today: string } } | null; calendarWeek: string };
      calendarTaskBreakdown: (entries: object[]) => { rows: Array<{ key: string; title: string; workItemId: number | null; hours: number; days: number; share: number; dailyHours: Array<[string, number]> }>; totalHours: number; entriesWithoutHours: number };
      renderCalendar: () => void;
      navigate: (id: string) => void;
      renderOverview: (options?: object) => void;
      refreshAzure: () => Promise<void>;
      refreshPullRequestHistory: (force?: boolean) => Promise<void> | null;
      renderConnections: () => Promise<void>;
      openCalendar: () => Promise<void>;
      syncCalendar: () => Promise<void>;
      openAnalysis: (id: number, returnNav?: string, refresh?: boolean) => Promise<void>;
      openStatistics: () => void;
      init: () => Promise<void>;
      readWorkTime: (id: number) => { estimated: number | null; spent: number | null };
      workTimeTotals: (node: object) => { ownEstimate: object | null; childrenEstimate: object | null; hasEstimate: boolean; minimum: number; maximum: number; source: string; hasSpent: boolean; spent: number };
      renderTimeCells: (node: object, isSubtask?: boolean) => Element[];
      effortAlerts: (node: object) => Array<{ id: number; reason: string }>;
      renderFindings: (source: Element) => Element;
      setEstimates: (estimates: object, loading?: boolean, error?: string) => void;
      updateTimes: () => void;
    };
  }).testApp;
  return { root: body, documentElement, windowListeners, documentListeners, ...testApp, init: () => {
    starting = true;
    try { return testApp.init(); } finally { starting = false; }
  } };
}

describe('composant de switch partagé', () => {
  const make = () => {
    const context = {
      document: { createElement: (tag: string) => new Element(tag), createTextNode: (text: string) => Object.assign(new Element('#text'), { textContent: text }) },
    };
    const source = readFileSync(new URL('../public/switch.js', import.meta.url), 'utf8').replace(/^export /gm, '');
    runInNewContext(source + '\nglobalThis.makeSwitch = createSwitch;', context);
    return (context as typeof context & { makeSwitch: (options: {
      label: string; name?: string; description?: string; descriptionId?: string; describedBy?: string;
      confirmedOnly?: boolean; checked?: boolean | null; disabled?: boolean;
    }) => { element: Element; control: Element; setState: (value: boolean | null) => void } }).makeSwitch;
  };

  it('compose le label et le contrôle et garde chaque instance indépendante', () => {
    const create = make();
    const app = create({ label: 'Dans Dragon Board', checked: true });
    const feature = create({ label: 'Investigation', checked: false });
    expect(app.element.className).toBe('ui-switch');
    expect(app.element.attributes.for).toBe(app.control.attributes.id);
    expect(app.control.className).toBe('ui-switch-control');
    expect(app.control.attributes.role).toBe('switch');
    expect(app.control.checked).toBe(true);
    expect(app.control.attributes.id).not.toBe(feature.control.attributes.id);
    app.setState(false);
    expect(feature.control.checked).toBe(false);
    expect(feature.control.attributes['aria-label']).toBe('Investigation');
  });

  it('ne présente pas un état Windows inconnu comme faux et attend un état confirmé', () => {
    const windows = make()({ label: 'Dans Windows', confirmedOnly: true, checked: null, disabled: true,
      description: 'Affecte toutes les applications de ce poste.', descriptionId: 'scope', describedBy: 'status' });
    expect(windows.control.tag).toBe('button');
    expect(windows.control.attributes['aria-checked']).toBeUndefined();
    expect(windows.control.attributes['data-state']).toBe('unknown');
    expect(windows.control.disabled).toBe(true);
    expect(windows.control.attributes['aria-describedby']).toBe('scope status');
    windows.setState(true);
    expect(windows.control.attributes.role).toBe('switch');
    expect(windows.control.attributes['aria-checked']).toBe('true');
    windows.setState(false);
    expect(windows.control.attributes['aria-checked']).toBe('false');
  });

  it('encapsule survol et focus dans le composant sans modifier les préférences OS', () => {
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    expect(css).toContain('.ui-switch:hover:not(:has(> .ui-switch-control:disabled))');
    expect(css).toContain('transition: border-color 160ms ease-out');
    expect(css).toContain('.ui-switch > .ui-switch-control:focus-visible { outline: 3px');
    expect(css).not.toContain('.settings-switch');
    expect(css).not.toContain('.feature-option input');
    expect(css).toContain("html[data-motion='off']");
  });
});

describe('préférence globale de mouvement', () => {
  it('suit FR → EN → JP → ES → IT → AR avec deux phases sans chevauchement ni reset à l’actualisation', async () => {
    const timers = new Map<number, { run: () => void; delay: number }>();
    let id = 0, changed = () => {};
    const media = { matches: false, addEventListener: (_name: string, cb: () => void) => { changed = cb; } };
    const ui = app(async (input) => String(input) === '/api/features'
      ? response({ features: [{ id: 'animations', name: 'Animations', description: 'Mouvements', enabled: true }] })
      : response({ ...dashboard, displayName: 'Camille Exemple', azureConnectionRevision: 'a' }), undefined, undefined, {
      motionMedia: media,
      setInterval: (run, delay) => { timers.set(++id, { run, delay }); return id; },
      clearInterval: (timer) => { timers.delete(timer); },
    });
    ui.navigate('settings');
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')?.disabled).toBe(false));
    ui.state.azureConnectionRevision = 'a';
    ui.state.azure = { ...dashboard, displayName: 'Camille Exemple' };
    ui.renderOverview({ refresh: false });
    let word = find(ui.root, (el) => el.className === 'greeting-word')!;
    const current = () => word.querySelector('.greeting-word-current')!;
    const next = () => word.querySelector('.greeting-word-next');
    const cycle = () => [...timers.values()].find((timer) => timer.delay === 2000)!;
    expect(current().textContent).toBe('Bonjour');
    const battle = find(ui.root, (el) => el.tag === 'knight-dragon-animation' && el.attributes['data-greeting'] === 'true');
    for (const [greeting, lang, dir] of [['Hello','en','ltr'], ['おはよう','ja','ltr'], ['Hola','es','ltr'],
      ['Ciao','it','ltr'], ['صباح الخير','ar','rtl'], ['Bonjour','fr','ltr']]) {
      const previous = current().textContent;
      cycle().run();
      expect(current().textContent).toBe(previous);
      expect(next()?.textContent).toBe(greeting);
      expect(next()?.attributes.lang).toBe(lang);
      expect(next()?.attributes.dir).toBe(dir);
      expect(next()?.children).toHaveLength(0);
      expect(word.attributes['data-greeting-phase']).toBe('out');
      expect(word.style['--greeting-phase-duration']).toBe('325ms');
      await ui.refreshAzure();
      word = find(ui.root, (el) => el.className === 'greeting-word')!;
      expect(next()?.textContent).toBe(greeting);
      word.listeners.animationend!({ target: current(), animationName: 'greeting-out', preventDefault() {} });
      expect(current().textContent).toBe(greeting);
      expect(next()).toBeUndefined();
      expect(word.attributes['data-greeting-phase']).toBe('in');
      word.listeners.animationend!({ target: current(), animationName: 'greeting-in', preventDefault() {} });
      expect(word.attributes['data-greeting-phase']).toBeUndefined();
      expect(find(ui.root, (el) => el.tag === 'knight-dragon-animation' && el.attributes['data-greeting'] === 'true')).toBe(battle);
      expect([...timers.values()].filter((timer) => timer.delay === 2000)).toHaveLength(1);
    }
    cycle().run();
    expect(next()?.textContent).toBe('Hello');
    expect(word.attributes['data-greeting-phase']).toBe('out');
    media.matches = true; changed();
    expect(ui.documentElement.attributes['data-motion']).toBe('off');
    expect([...timers.values()].filter((timer) => timer.delay === 2000)).toHaveLength(0);
    expect(find(ui.root, (el) => el.className === 'greeting-word-current')?.textContent).toBe('Bonjour');
  });

  it('supprime la notice partagée et ses styles du code frontal, sans retirer le filtrage système', () => {
    const source = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    for (const text of ['makeMotionNotice', 'overviewMotionNotice', 'motion-notice', 'Animations suspendues', 'Pour les autoriser sous Windows 11']) {
      expect(source).not.toContain(text);
    }
    expect(css).not.toContain('.motion-notice');
    expect(source).toContain("const motionAllowed = () => animationsEnabled && !motionMedia?.matches;");
  });

  it.each([[true, true], [true, false], [false, true], [false, false]])(
    'ne rend plus la notice dans Overview, Feature flags, Paramètres ou les vues ciblées (flag %s, réduction %s)', async (enabled, reduce) => {
      const ui = app(async (input) => String(input) === '/api/features'
        ? response({ features: [{ id: 'animations', name: 'Animations', description: 'Mouvements', enabled }] })
        : response({ supported: false, enabled: null }), undefined, undefined,
      { motionMedia: { matches: reduce, addEventListener() {} } });
      ui.navigate('settings');
      await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')?.disabled).toBe(false));
      ui.state.azure = { ...dashboard, displayName: 'Camille Exemple' };
      ui.state.azureLoadedAt = Date.now();
      for (const nav of ['overview', 'features', 'settings', 'workitems', 'pullrequests']) {
        ui.navigate(nav);
        await Promise.resolve(); await Promise.resolve();
        expect(find(ui.root, (el) => el.className.includes('motion-notice'))).toBeUndefined();
        expect(find(ui.root, (el) => el.textContent.includes('Animations suspendues')
          || el.textContent.includes('Pour les autoriser sous Windows 11'))).toBeUndefined();
        expect(ui.documentElement.attributes['data-motion']).toBe(enabled && !reduce ? 'on' : 'off');
      }
    });

  it('conserve un seul cycle de salutation pendant les rendus et actualisations rapprochés', async () => {
    const timers = new Map<number, { run: () => void; delay: number }>();
    let id = 0;
    const media = { matches: false, addEventListener: (_name: string, _callback: () => void) => {} };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === '/api/state') return response({ repoContext: null, azureConnectionRevision: 'a' });
      if (String(input) === '/api/azure-devops') return response({ ...dashboard, displayName: 'Camille Exemple', azureConnectionRevision: 'a' });
      return response({ connected: true });
    });
    const ui = app(fetchMock, new Map(), new Map(), {
      motionMedia: media,
      setInterval: (run, delay) => { timers.set(++id, { run, delay }); return id; },
      clearInterval: (timer) => { timers.delete(timer); },
    });
    await ui.init();
    await vi.waitFor(() => expect(ui.documentElement.attributes['data-motion']).toBe('on'));
    ui.state.azure = { ...dashboard, displayName: 'Camille Exemple' };
    ui.state.azureDevOpsConnected = true;
    ui.renderOverview({ refresh: false });
    const overviewHeading = find(ui.root, (el) => el.className === 'overview-heading')!;
    expect(find(overviewHeading, (el) => el.className === 'sub')).toBeUndefined();
    expect(find(overviewHeading, (el) => el.tag === 'h1')?.attributes['aria-label']).toBe('Bonjour Slayer Camille');
    expect(find(overviewHeading, (el) => el.className === 'greeting-content')?.attributes['aria-hidden']).toBe('true');
    expect(find(overviewHeading, (el) => el.className === 'greeting-word-current')?.textContent).toBe('Bonjour');
    const greetingScene = find(overviewHeading, (el) => el.className === 'greeting-scene');
    const battle = greetingScene ? find(greetingScene, (el) => el.tag === 'knight-dragon-animation' && el.attributes['data-greeting'] === 'true') : null;
    expect(battle).toBeTruthy();
    expect(battle?.attributes['reduced-motion']).toBe('still');
    expect(battle?.attributes['knight-scale']).toBe('1.5');
    expect(battle?.attributes.paused).toBeUndefined();
    const greetingTimers = () => [...timers.entries()].filter(([, timer]) => timer.delay === 2000);
    const greeting = () => find(ui.root, (el) => el.className === 'greeting-word')!;
    expect(greeting().children.filter((el) => el.className === 'greeting-word-measure')).toHaveLength(6);
    const name = find(overviewHeading, (el) => el.className === 'greeting-name')!;
    const currentWord = () => find(greeting(), (el) => el.className === 'greeting-word-current')!;
    const nextWord = () => find(greeting(), (el) => el.className === 'greeting-word-next');
    const animationEnd = () => {
      greeting().listeners.animationend!({ target: currentWord(), animationName: 'greeting-out', preventDefault() {} });
      greeting().listeners.animationend!({ target: currentWord(), animationName: 'greeting-in', preventDefault() {} });
    };
    const original = greetingTimers()[0]!;
    original[1].run();
    expect(find(overviewHeading, (el) => el.className === 'greeting-name')).toBe(name);
    expect(currentWord().textContent).toBe('Bonjour');
    expect(nextWord()?.textContent).toBe('Hello');
    expect(greeting().attributes['data-greeting-phase']).toBe('out');
    original[1].run();
    expect(greeting().children).toHaveLength(8);
    expect(nextWord()?.textContent).toBe('Hello');
    for (let i = 0; i < 5; i++) {
      await ui.refreshAzure();
      expect(find(ui.root, (el) => el.tag === 'knight-dragon-animation' && el.attributes['data-greeting'] === 'true')).toBe(battle);
      expect(greetingTimers().map(([timer]) => timer)).toEqual([original[0]]);
      expect(currentWord().textContent).toBe('Bonjour');
      expect(nextWord()?.textContent).toBe('Hello');
      expect(greeting().attributes['data-greeting-phase']).toBe('out');
    }
    animationEnd();
    expect(currentWord().textContent).toBe('Hello');
    expect(nextWord()).toBeUndefined();
    await ui.refreshAzure();
    expect(currentWord().textContent).toBe('Hello');
    original[1].run();
    animationEnd();
    expect(currentWord().textContent).toBe('おはよう');
    ui.navigate('features');
    expect(greetingTimers()).toHaveLength(0);
  });

  it('charge le réglage, persiste son changement et nettoie les intervalles en naviguant ou en réduisant les mouvements', async () => {
    let enabled = true;
    let changeMotion = () => {};
    const media = { matches: false, addEventListener: (_name: string, callback: () => void) => { changeMotion = callback; } };
    const timers = new Map<number, { run: () => void; delay: number }>();
    let nextTimer = 0;
    const feature = () => ({ id: 'animations', name: 'Animations', description: 'Mouvements', enabled });
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === '/api/features') {
        if (init?.method === 'PUT') enabled = JSON.parse(String(init.body)).animations;
        return response({ features: [feature()] });
      }
      if (String(input) === '/api/state') return response({ repoContext: null, azureConnectionRevision: 'a' });
      return response({ connected: false });
    });
    const ui = app(fetchMock, new Map(), new Map(), {
      startupFeatures: async () => response({ features: [feature()] }),
      motionMedia: media,
      setInterval: (run, delay) => { timers.set(++nextTimer, { run, delay }); return nextTimer; },
      clearInterval: (id) => { timers.delete(id); },
    });
    await ui.init();
    await vi.waitFor(() => expect(ui.documentElement.attributes['data-motion']).toBe('on'));
    ui.state.azure = { ...dashboard, displayName: 'Camille Exemple' };
    ui.renderOverview({ refresh: false });
    const greeting = () => find(ui.root, (el) => el.className === 'greeting-word')!;
    const currentWord = () => find(greeting(), (el) => el.className === 'greeting-word-current')!;
    const interval = () => [...timers.values()].filter((timer) => timer.delay === 2000);
    expect(interval()).toHaveLength(1);
    interval()[0]!.run();
    expect(currentWord().textContent).toBe('Bonjour');
    const interrupted = greeting();
    media.matches = true; changeMotion();
    expect(interval()).toHaveLength(0);
    interrupted.listeners.animationend!({ target: interrupted.querySelector('.greeting-word-current'), animationName: 'greeting-out', preventDefault() {} });
    expect(currentWord().textContent).toBe('Bonjour');
    expect(find(ui.root, (el) => el.tag === 'knight-dragon-animation')?.attributes.paused).toBe('');
    media.matches = false; changeMotion();
    interval()[0]!.run();
    greeting().listeners.animationend!({ target: currentWord(), animationName: 'greeting-out', preventDefault() {} });
    greeting().listeners.animationend!({ target: currentWord(), animationName: 'greeting-in', preventDefault() {} });
    expect(currentWord().textContent).toBe('Hello');
    expect(find(ui.root, (el) => el.tag === 'h1')?.attributes['aria-label']).toBe('Bonjour Slayer Camille');
    media.matches = true; changeMotion();
    expect(ui.documentElement.attributes['data-motion']).toBe('off');
    expect(interval()).toHaveLength(0);
    expect(currentWord().textContent).toBe('Bonjour');
    expect(find(ui.root, (el) => el.className.includes('motion-notice'))).toBeUndefined();
    media.matches = false; changeMotion();
    expect(interval()).toHaveLength(1);
    expect(find(ui.root, (el) => el.tag === 'knight-dragon-animation')?.attributes.paused).toBeUndefined();
    expect(find(ui.root, (el) => el.className.includes('motion-notice'))).toBeUndefined();
    ui.navigate('settings');
    expect(interval()).toHaveLength(0);
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')?.disabled).toBe(false));
    const input = find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')!;
    input.checked = false;
    await input.listeners.change!();
    expect(fetchMock).toHaveBeenCalledWith('/api/features', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ animations: false }) }));
    expect(ui.documentElement.attributes['data-motion']).toBe('off');
    ui.navigate('overview');
    expect(interval()).toHaveLength(0);
    expect(currentWord().textContent).toBe('Bonjour');
    const restored = app(fetchMock, new Map(), new Map(), { startupFeatures: async () => response({ features: [feature()] }), motionMedia: media });
    await restored.init();
    await vi.waitFor(() => expect(restored.documentElement.attributes['data-motion']).toBe('off'));
    ui.navigate('settings');
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')?.disabled).toBe(false));
    const reenable = find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')!;
    reenable.checked = true;
    await reenable.listeners.change!();
    ui.navigate('overview');
    expect(interval()).toHaveLength(1);
    ui.navigate('settings');
    expect(interval()).toHaveLength(0);
  });

  it('ne laisse pas une lecture initiale tardive annuler un réglage enregistré', async () => {
    const pending = deferred<Response>();
    let enabled = true;
    const feature = () => ({ id: 'animations', name: 'Animations', description: 'Mouvements', enabled });
    const ui = app(async (input, init) => {
      if (String(input) === '/api/features') {
        if (init?.method === 'PUT') enabled = JSON.parse(String(init.body)).animations;
        return response({ features: [feature()] });
      }
      if (String(input) === '/api/state') return response({ repoContext: null, azureConnectionRevision: 'a' });
      return response({ connected: false });
    }, new Map(), new Map(), { startupFeatures: () => pending.promise });
    await ui.init();
    ui.navigate('settings');
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')?.disabled).toBe(false));
    const input = find(ui.root, (el) => el.attributes['aria-label'] === 'Animations')!;
    input.checked = false;
    await input.listeners.change!();
    pending.resolve(response({ features: [{ ...feature(), enabled: true }] }));
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(ui.documentElement.attributes['data-motion']).toBe('off');
  });

  it('reste statique et explique comment réessayer si le réglage est indisponible', async () => {
    const ui = app(async (input) => String(input) === '/api/features'
      ? response({ features: [{ id: 'animations', name: 'Animations', description: 'Mouvements', enabled: true }] })
      : String(input) === '/api/state' ? response({ repoContext: null, azureConnectionRevision: 'a' }) : response({ connected: false }),
    new Map(), new Map(), { startupFeatures: async () => response({ error: 'Indisponible' }, 503) });
    await ui.init();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent.includes('Réglage des animations indisponible'))).toBeDefined());
    expect(ui.documentElement.attributes['data-motion']).toBe('off');
    ui.navigate('settings');
    await vi.waitFor(() => expect(ui.documentElement.attributes['data-motion']).toBe('on'));
    expect(find(ui.root, (el) => el.textContent.includes('Réglage des animations indisponible'))).toBeUndefined();
  });

  it('bloque les animations CSS et conserve un chargement visible', () => {
    const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
    const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    expect(html).toContain('data-motion="off"');
    expect(css).toContain("html[data-motion='off'] :not(#motion-override)::after");
    expect(css).toContain('animation: none !important');
    expect(css).toContain("html[data-motion='off'] .stats-loading-bar span { width: 100%;");
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('Paramètres — animations app et Windows simulé', () => {
  const animation = (enabled: boolean) => ({ id: 'animations', name: 'Animations', description: 'Mouvements', enabled });
  const byId = (root: Element, id: string) => find(root, (el) => el.attributes.id === id)!;
  const switchInput = (root: Element) => find(root, (el) => el.attributes['aria-label'] === 'Animations')!;

  it('ne marque qu’une seule entrée active en ouvrant Paramètres depuis une autre page', async () => {
    const ui = app(async (input) => String(input) === '/api/features'
      ? response({ features: [animation(true)] }) : response({ supported: false, enabled: null }));
    ui.renderOverview({ refresh: false });
    ui.navigate('features');
    find(ui.root, (el) => el.attributes['aria-label'] === 'Paramètres')!.listeners.click!();
    await vi.waitFor(() => expect(switchInput(ui.root).disabled).toBe(false));
    const nav = find(ui.root, (el) => el.className === 'rail')!;
    const active = nav.children.filter((el) => el.className.split(' ').includes('active'));
    const current = nav.children.filter((el) => el.attributes['aria-current'] === 'page');
    expect(active).toHaveLength(1);
    expect(current).toEqual(active);
    expect(active[0]?.attributes['aria-label']).toBe('Paramètres');
    expect(find(nav, (el) => el.attributes['aria-label'] === 'Calendrier')?.attributes['aria-current']).toBeUndefined();
  });

  it.each([[true, false], [true, true], [false, false], [false, true]] as const)(
    'affiche le flag %s et respecte la réduction système %s sans états redondants', async (enabled, reduce) => {
      let changed = () => {};
      const media = { matches: reduce as boolean, addEventListener: (_name: string, cb: () => void) => { changed = cb; } };
      const fetchMock = vi.fn<typeof fetch>(async (input) => String(input) === '/api/features'
        ? response({ features: [animation(enabled)] }) : response({ supported: false, enabled: null }));
      const ui = app(fetchMock, undefined, undefined, { motionMedia: media });
      ui.renderOverview({ refresh: false });
      find(ui.root, (el) => el.attributes['aria-label'] === 'Paramètres')!.listeners.click!();
      await vi.waitFor(() => expect(switchInput(ui.root).disabled).toBe(false));
      expect(ui.state.activeNav).toBe('settings');
      expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Paramètres')!.attributes['aria-current']).toBe('page');
      const card = find(ui.root, (el) => el.className === 'card settings-animations-card')!;
      expect(card.children.filter((el) => el.className.includes('settings-animation-row'))).toHaveLength(2);
      expect(find(card, (el) => el.tag === 'strong' && el.children[0]?.textContent === 'Dans Dragon Board')).toBeDefined();
      expect(find(card, (el) => el.tag === 'strong' && el.children[0]?.textContent === 'Dans Windows')).toBeDefined();
      expect(find(card, (el) => el.className.includes('motion-notice'))).toBeUndefined();
      expect(switchInput(ui.root).checked).toBe(enabled);
      expect(ui.documentElement.attributes['data-motion']).toBe(enabled && !reduce ? 'on' : 'off');
      expect(switchInput(ui.root).attributes['aria-describedby']).toContain('app-animation-status');
      media.matches = !reduce; changed();
      expect(ui.documentElement.attributes['data-motion']).toBe(enabled && reduce ? 'on' : 'off');
      expect(byId(ui.root, 'app-animation-status').textContent).toBe('');
      ui.navigate('features');
      await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Aucune fonctionnalité disponible.')).toBeDefined());
      expect(switchInput(ui.root)).toBeUndefined();
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    });

  it('annonce chargement, erreur de sauvegarde et réussite, garde focus et persiste sans POST Windows', async () => {
    const saving = deferred<Response>();
    let enabled = true, fail = true;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) !== '/api/features') return response({ supported: false, enabled: null });
      if (init?.method === 'PUT') {
        if (fail) { fail = false; return saving.promise; }
        enabled = JSON.parse(String(init.body)).animations;
      }
      return response({ features: [animation(enabled)] });
    });
    const ui = app(fetchMock);
    ui.navigate('settings');
    expect(byId(ui.root, 'app-animation-status').textContent).toBe('Chargement…');
    await vi.waitFor(() => expect(switchInput(ui.root).disabled).toBe(false));
    const input = switchInput(ui.root); input.focus(); input.checked = false;
    const pending = input.listeners.change!();
    expect(input.disabled).toBe(true);
    expect(find(ui.root, (el) => el.textContent === 'Enregistrement…')).toBeDefined();
    saving.resolve(response({ error: 'Écriture refusée' }, 500)); await pending;
    expect(input.checked).toBe(true);
    expect(input.disabled).toBe(false);
    expect(Element.activeElement).toBe(input);
    expect(find(ui.root, (el) => el.textContent.includes('Écriture refusée'))).toBeDefined();
    input.checked = false; await input.listeners.change!();
    expect(find(ui.root, (el) => el.textContent === 'Enregistré.')).toBeDefined();
    expect(Element.activeElement).toBe(switchInput(ui.root));
    ui.navigate('settings');
    await vi.waitFor(() => expect(switchInput(ui.root)?.disabled).toBe(false));
    expect(switchInput(ui.root).checked).toBe(false);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it.each([false, true])('ne POST jamais sur ouverture/annulation et confirme sans optimisme (Windows initial %s)', async (initial) => {
    let windows = initial;
    const saving = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === '/api/features') return response({ features: [animation(true)] });
      if (init?.method === 'POST') return saving.promise;
      return response({ supported: true, enabled: windows });
    });
    const ui = app(fetchMock, undefined, undefined, { motionMedia: { matches: true, addEventListener() {} } });
    ui.navigate('settings');
    await vi.waitFor(() => expect(byId(ui.root, 'windows-animation-switch').disabled).toBe(false));
    const action = byId(ui.root, 'windows-animation-switch');
    expect(action.attributes.role).toBe('switch');
    expect(action.attributes['aria-checked']).toBe(String(initial));
    action.listeners.click!();
    expect(action.disabled).toBe(true);
    expect(action.attributes['aria-checked']).toBe(String(initial));
    let dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    expect(byId(dialog, 'windows-confirm-scope').children[0]?.textContent).toContain('TOUTES');
    expect(Element.activeElement).toBe(namedButton(dialog, 'Annuler'));
    namedButton(dialog, 'Annuler').listeners.click!();
    expect(Element.activeElement).toBe(action);
    action.listeners.click!();
    dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    dialog.listeners.cancel!(); dialog.close();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    action.listeners.click!();
    dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    const pending = find(dialog, (el) => el.tag === 'form')!.listeners.submit!();
    expect(action.disabled).toBe(true);
    expect(action.attributes['aria-checked']).toBe(String(initial));
    windows = !initial;
    saving.resolve(response({ supported: true, enabled: windows }));
    await pending;
    expect(fetchMock).toHaveBeenCalledWith('/api/windows/animations', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ enabled: !initial, confirmGlobalChange: true }),
    }));
    expect(byId(ui.root, 'windows-animation-status').textContent).toBe('Enregistré.');
    expect(action.attributes['aria-checked']).toBe(String(!initial));
    expect(action.disabled).toBe(false);
    expect(Element.activeElement).toBe(action);
    expect(ui.documentElement.attributes['data-motion']).toBe('off');
    expect(switchInput(ui.root).checked).toBe(true);
    expect(dialog.open).toBe(false);
  });

  it.each(['unsupported', 'get-error', 'post-error', 'bad-readback'])('garde les états Windows explicites (%s)', async (mode) => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === '/api/features') return response({ features: [animation(true)] });
      if (mode === 'unsupported') return response({ supported: false, enabled: null });
      if (mode === 'get-error' || (mode === 'post-error' && init?.method === 'POST')) return response({ error: 'Accès refusé' }, 503);
      return response({ supported: true, enabled: false });
    });
    const ui = app(fetchMock); ui.navigate('settings');
    if (mode === 'unsupported' || mode === 'get-error') {
      await vi.waitFor(() => expect(byId(ui.root, 'windows-animation-status').textContent).toContain(mode === 'unsupported' ? 'uniquement' : 'inconnu'));
      expect(byId(ui.root, 'windows-animation-switch').disabled).toBe(true);
      expect(byId(ui.root, 'windows-animation-switch').attributes['aria-checked']).toBeUndefined();
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
    } else {
      await vi.waitFor(() => expect(byId(ui.root, 'windows-animation-switch').disabled).toBe(false));
      byId(ui.root, 'windows-animation-switch').listeners.click!();
      const dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
      await find(dialog, (el) => el.tag === 'form')!.listeners.submit!();
      expect(find(dialog, (el) => el.textContent.includes('Modification impossible'))).toBeDefined();
      expect(byId(ui.root, 'windows-animation-status').textContent).toContain('inconnu');
      expect(byId(ui.root, 'windows-animation-switch').attributes['aria-checked']).toBeUndefined();
      expect(find(ui.root, (el) => el.textContent === 'Enregistré.')).toBeUndefined();
      expect(namedButton(dialog, 'Annuler').disabled).toBe(false);
      expect(namedButton(dialog, 'Confirmer l’activation Windows').disabled).toBe(true);
    }
  });
});

describe('modale des PR liées', () => {
  it('affiche erreur et reprise distinctement du résultat vide, puis restaure le focus', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ error: 'Permission refusée' }, 403))
      .mockResolvedValueOnce(response({ azureConnectionRevision: 'rev', pullRequests: [] }));
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'rev';
    ui.state.azure = { accountKey: 'alice' };
    const opener = new Element('button');
    ui.openLinkedPullRequests({ id: 12, title: 'Tâche' }, opener);
    const dialog = find(ui.root, (el) => el.className.includes('linked-pr-dialog'))!;
    await vi.waitFor(() => expect(find(dialog, (el) => el.getAttribute('role') === 'alert')).toBeDefined());
    expect(find(dialog, (el) => el.textContent.includes('Aucune PR'))).toBeUndefined();
    find(dialog, (el) => el.tag === 'button' && el.children.some((child) => child.textContent === 'Réessayer'))!.listeners.click!();
    await vi.waitFor(() => expect(find(dialog, (el) => el.textContent === 'Aucune PR liée à cet élément.')).toBeDefined());
    dialog.close(); dialog.listeners.close!();
    expect(Element.activeElement).toBe(opener);
  });

  it('écarte une réponse après fermeture ou changement de compte', async () => {
    const waiting = deferred<Response>();
    const ui = app(vi.fn(() => waiting.promise));
    ui.state.azureConnectionRevision = 'rev'; ui.state.azure = { accountKey: 'alice' };
    ui.openLinkedPullRequests({ id: 12, title: 'Tâche' }, new Element('button'));
    const dialog = find(ui.root, (el) => el.className.includes('linked-pr-dialog'))!;
    ui.state.azure = { accountKey: 'bob' };
    waiting.resolve(response({ azureConnectionRevision: 'rev', pullRequests: [{ id: 1, title: 'Ancienne', url: 'https://example.invalid' }] }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(find(dialog, (el) => el.textContent.includes('Ancienne'))).toBeUndefined();
    dialog.close(); dialog.listeners.close!();
  });

  it('ne mélange pas les réponses de deux éléments ouverts successivement', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'rev'; ui.state.azure = { accountKey: 'alice' };
    ui.openLinkedPullRequests({ id: 12, title: 'Première' }, new Element('button'));
    const old = find(ui.root, (el) => el.className.includes('linked-pr-dialog'))!;
    old.close(); old.listeners.close!();
    ui.openLinkedPullRequests({ id: 13, title: 'Deuxième' }, new Element('button'));
    const dialog = find(ui.root, (el) => el.className.includes('linked-pr-dialog'))!;
    second.resolve(response({ azureConnectionRevision: 'rev', pullRequests: [{ id: 7, title: 'PR terminée', status: 'completed', project: 'Projet', repository: 'Dépôt', url: 'https://example.invalid/pr/7' }] }));
    await vi.waitFor(() => expect(find(dialog, (el) => el.textContent.includes('PR terminée'))).toBeDefined());
    first.resolve(response({ azureConnectionRevision: 'rev', pullRequests: [{ id: 8, title: 'Ancienne PR', url: 'https://example.invalid/pr/8' }] }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(find(dialog, (el) => el.textContent.includes('Ancienne PR'))).toBeUndefined();
    expect(find(dialog, (el) => el.textContent.includes('Dépôt') && el.textContent.includes('Terminée'))).toBeDefined();
  });
});

describe('heures Azure des éléments de travail', () => {
  const node = () => ({
    item: { id: 1 },
    children: [{ item: { id: 2, effort: { revision: 5, originalEstimate: 3, remaining: 1, completed: 2 } }, children: [] }],
  });

  it('sépare la fourchette du parent des estimations des sous-tâches sans double compte', () => {
    const storage = new Map([
      ['nexus-fondftq:work-time:alice:2', JSON.stringify({ estimated: 3, spent: 2 })],
      ['nexus-fondftq:work-time:alice:1', JSON.stringify({ estimated: null, spent: 1 })],
    ]);
    const ui = app(vi.fn(), undefined, storage);
    ui.state.azure = { accountKey: 'alice' };
    ui.setEstimates({ 1: { minimum: 10, maximum: 20 }, 2: { minimum: 4, maximum: 6 } });
    expect(ui.workTimeTotals(node())).toMatchObject({
      ownEstimate: { minimum: 10, maximum: 20, source: 'Copilot' },
      childrenEstimate: { minimum: 3, maximum: 3, source: 'Azure DevOps' }, spent: 3, remaining: 1,
    });
    storage.set('nexus-fondftq:work-time:alice:1', JSON.stringify({ estimated: 5, spent: 1 }));
    expect(ui.workTimeTotals(node())).toMatchObject({ minimum: 8, maximum: 8, spent: 3 });
    storage.delete('nexus-fondftq:work-time:alice:2');
    storage.delete('nexus-fondftq:work-time:alice:1');
    expect(ui.workTimeTotals(node())).toMatchObject({ minimum: 3, maximum: 3, source: 'Azure DevOps', spent: 2 });
  });

  it('isole les comptes, accepte zéro et signale les données corrompues', () => {
    const storage = new Map([['nexus-fondftq:work-time:alice:1', JSON.stringify({ estimated: 0, spent: 2 })]]);
    const ui = app(vi.fn(), undefined, storage);
    ui.state.azure = { accountKey: 'alice' };
    expect(ui.readWorkTime(1)).toMatchObject({ estimated: 0, spent: 2 });
    ui.state.azure = { accountKey: 'bob' };
    expect(ui.readWorkTime(1)).toMatchObject({ estimated: null, spent: null });
    storage.set('nexus-fondftq:work-time:bob:1', '{"estimated":-1,"spent":null}');
    expect(() => ui.readWorkTime(1)).toThrow('invalides');
  });

  it('envoie uniquement les champs modifiés et refuse les nombres négatifs', async () => {
    const storage = new Map<string, string>();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({
      azureConnectionRevision: 'v1', effort: { revision: 6, originalEstimate: 2.5, remaining: 4, completed: 0 },
    }));
    const ui = app(fetchMock, undefined, storage);
    ui.state.azure = { accountKey: 'alice' };
    ui.state.azureConnectionRevision = 'v1';
    const group = { item: { id: 1, effort: { revision: 5, originalEstimate: 3, remaining: 4, completed: 1 } }, children: [] };
    const cells = ui.renderTimeCells(group, true);
    const estimateInput = find(cells[0]!, (element) => element.attributes.id === 'estimate-1')!;
    const spentInput = find(cells[0]!, (element) => element.attributes.id === 'spent-1')!;
    const form = find(cells[0]!, (element) => element.tag === 'form')!;
    estimateInput.value = '-1';
    await form.listeners.submit!({ preventDefault() {} });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(find(cells[0]!, (element) => element.attributes.role === 'alert')?.textContent).toContain('Enregistrement impossible');
    estimateInput.value = '2,5';
    spentInput.value = '0';
    await form.listeners.submit!({ preventDefault() {} });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body))).toEqual({
      azureConnectionRevision: 'v1', revision: 5, changes: { originalEstimate: 2.5, completed: 0 },
    });
    expect(group.item.effort).toMatchObject({ revision: 6, originalEstimate: 2.5, remaining: 4, completed: 0 });
    expect(ui.readWorkTime(1)).toMatchObject({ estimated: null, spent: null });
  });

  it('réserve les modifications Azure aux sous-tâches et conserve les anciennes heures locales', () => {
    const storage = new Map([['nexus-fondftq:work-time:alice:1', JSON.stringify({ estimated: 7, spent: 1 })]]);
    const ui = app(vi.fn(), undefined, storage);
    ui.state.azure = { accountKey: 'alice' };
    ui.setEstimates({ 1: { minimum: 10, maximum: 20 } });
    const cells = ui.renderTimeCells(node());
    expect(find(cells[0]!, (element) => element.attributes.id === 'estimate-1')).toBeUndefined();
    expect(find(cells[0]!, (element) => element.tag === 'form')).toBeUndefined();
    expect(ui.readWorkTime(1)).toMatchObject({ estimated: 7, spent: 1 });
    ui.updateTimes();
    expect(find(cells[0]!, (element) => element.textContent === 'Estimation locale antérieure')).toBeDefined();
  });

  it('signale un conflit sans écraser les champs ni les anciennes heures locales', async () => {
    const storage = new Map([['nexus-fondftq:work-time:alice:2', JSON.stringify({ estimated: 9, spent: 4 })]]);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({ error: 'La sous-tâche a changé. Actualise.' }, 409));
    const ui = app(fetchMock, undefined, storage);
    ui.state.azure = { accountKey: 'alice' };
    ui.state.azureConnectionRevision = 'v1';
    const group = node().children[0]!;
    const cells = ui.renderTimeCells(group, true);
    const input = find(cells[0]!, (element) => element.attributes.id === 'estimate-2')!;
    expect(input.value).toBe('3');
    input.value = '7';
    await find(cells[0]!, (element) => element.tag === 'form')!.listeners.submit!({ preventDefault() {} });
    expect(group.item.effort).toMatchObject({ revision: 5, originalEstimate: 3 });
    expect(ui.readWorkTime(2)).toMatchObject({ estimated: 9, spent: 4 });
    expect(find(cells[0]!, (element) => element.attributes.role === 'alert')?.textContent).toContain('a changé');
  });

  it('ne transfère les anciennes heures locales que si l’utilisateur les copie puis enregistre', async () => {
    const storage = new Map([['nexus-fondftq:work-time:alice:2', JSON.stringify({ estimated: 9, spent: 4 })]]);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response({
      azureConnectionRevision: 'v1', effort: { revision: 6, originalEstimate: 9, remaining: 1, completed: 4 },
    }));
    const ui = app(fetchMock, undefined, storage);
    ui.state.azure = { accountKey: 'alice' };
    ui.state.azureConnectionRevision = 'v1';
    const cells = ui.renderTimeCells(node().children[0]!, true);
    const estimated = find(cells[0]!, (element) => element.attributes.id === 'estimate-2')!;
    const remaining = find(cells[0]!, (element) => element.attributes.id === 'remaining-2')!;
    const spent = find(cells[0]!, (element) => element.attributes.id === 'spent-2')!;
    expect([estimated.value, remaining.value, spent.value]).toEqual(['3', '1', '2']);
    const copy = find(cells[0]!, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Copier les anciennes heures dans le formulaire'))!;
    copy.listeners.click!();
    expect([estimated.value, remaining.value, spent.value]).toEqual(['9', '1', '4']);
    expect(fetchMock).not.toHaveBeenCalled();
    await find(cells[0]!, (element) => element.tag === 'form')!.listeners.submit!({ preventDefault() {} });
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]?.body)).changes).toEqual({ originalEstimate: 9, completed: 4 });
    expect(ui.readWorkTime(2)).toMatchObject({ estimated: 9, spent: 4 });
  });

  it('conserve un brouillon lors d’une actualisation et bloque une révision devenue périmée', () => {
    const ui = app(vi.fn());
    ui.state.azure = { accountKey: 'alice' };
    const first = ui.renderTimeCells(node().children[0]!, true);
    const input = find(first[0]!, (element) => element.attributes.id === 'estimate-2')!;
    input.value = '7,5';
    input.listeners.input!();
    const refreshed = node().children[0]!;
    refreshed.item.effort.revision = 6;
    const cells = ui.renderTimeCells(refreshed, true);
    expect(find(cells[0]!, (element) => element.attributes.id === 'estimate-2')?.value).toBe('7,5');
    const save = find(cells[0]!, (element) => element.tag === 'button' && element.attributes.type === 'submit')!;
    expect(save.disabled).toBe(true);
    expect(find(cells[0]!, (element) => element.attributes.role === 'alert')?.textContent).toContain('a changé');
    const reset = find(cells[0]!, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Recharger les valeurs affichées'))!;
    reset.listeners.click!();
    expect(find(cells[0]!, (element) => element.attributes.id === 'estimate-2')?.value).toBe('3');
    expect(save.disabled).toBe(false);
  });

  it('affiche les libellés sans tiret ni source répétée', () => {
    const ui = app(vi.fn());
    ui.state.azure = { accountKey: 'alice' };
    ui.setEstimates({});
    const cells = ui.renderTimeCells({ item: { id: 1 }, children: [] });
    ui.updateTimes();
    const estimate = find(cells[0]!, (element) => element.className === 'c-estimate time-value')!;
    expect(estimate.textContent).toBe('');
    expect(find(estimate, (element) => element.textContent === 'Non estimé')).toBeDefined();
    expect(cells[1]!.textContent).toBe('');
    expect(find(cells[1]!, (element) => element.textContent === 'Sans sous-tâche')).toBeDefined();
    expect(cells[2]!.children).toHaveLength(0);
    expect(cells[3]!.children).toHaveLength(0);
  });

  it('signale une estimation absente, mais pas pendant le chargement ni en cas d’erreur', () => {
    const ui = app(vi.fn());
    ui.state.azure = { accountKey: 'alice' };
    const cells = ui.renderTimeCells({ item: { id: 1 }, children: [] });
    ui.setEstimates({}, true);
    ui.updateTimes();
    expect(find(cells[0]!, (element) => element.className === 'estimate-missing')).toBeUndefined();
    ui.setEstimates({});
    ui.updateTimes();
    expect(find(cells[0]!, (element) => element.className === 'estimate-missing')?.children[0]?.textContent).toBe('Non estimé');
    const failed = app(vi.fn());
    failed.state.azure = { accountKey: 'alice' };
    const failedCells = failed.renderTimeCells({ item: { id: 2 }, children: [] });
    failed.setEstimates({}, false, 'Erreur réseau');
    failed.updateTimes();
    expect(find(failedCells[0]!, (element) => element.className === 'estimate-missing')).toBeUndefined();
    expect(find(failedCells[0]!, (element) => element.textContent === 'Indisponible')).toBeDefined();
  });
});

describe('configuration de première installation', () => {
  it('affiche les prérequis, les connexions et le fichier de configuration', async () => {
    const portalFetch = vi.fn<typeof fetch>(async () => response({ connected: false, subscriptionId: null, subscriptions: [] }));
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return response({
        repoContext: { inGitRepo: false }, resolvedActions: [], azureConnectionRevision: 'revision',
        instanceId: 'instance', azureOrganization: 'https://dev.azure.com/fonds-ftq',
      });
      if (path.endsWith('/api/setup')) return response({
        organization: 'https://dev.azure.com/fonds-ftq',
        configPath: 'C:\\Users\\dev\\.nexus-fondftq\\config.json',
        checks: [
          { id: 'node', label: 'Node.js', required: true, ready: true, detail: 'v22.12.0' },
          { id: 'git', label: 'Git', required: true, ready: true, detail: 'git version 2.45.0' },
          { id: 'azure-cli', label: 'Azure CLI', required: false, ready: false, detail: 'Non installé ou absent du PATH.' },
          { id: 'copilot', label: 'GitHub Copilot CLI', required: true, ready: true, detail: '1.0.0' },
        ],
      });
      if (path.endsWith('/api/connections/azure-devops')) return response({ method: 'pat', connected: true });
      if (path.endsWith('/api/connections/copilot')) return response({ connected: false });
      if (path.endsWith('/api/azure-devops')) return response({
        accountKey: 'test', workItems: [], contextParents: [], pullRequests: [], errors: [],
        azureConnectionRevision: 'revision',
      });
      return response({});
    });
    const ui = app(fetchMock, undefined, undefined, { portalFetch });
    await ui.init();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/setup'))).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/connections/azure-devops'))).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/connections/copilot'))).toHaveLength(1);
    expect(portalFetch).toHaveBeenCalledTimes(1);
    await ui.renderConnections();

    expect(find(ui.root, (element) => element.className === 'setup-check'
      && !!find(element, (child) => child.textContent === 'Azure CLI')
      && !!find(element, (child) => child.textContent === 'Optionnel'))).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'https://dev.azure.com/fonds-ftq')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent.includes('config.json'))).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Connecté à Azure DevOps · jeton personnel')).toBeDefined();
    expect(find(ui.root, (element) => element.className.includes('copilot-connection'))).toBeDefined();
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Configuration')).toBeUndefined();
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Connexions')).toBeDefined();
    expect(find(ui.root, (element) => element.tag === 'h1' && element.children[0]?.textContent === 'Connexions')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Organisation : https://dev.azure.com/fonds-ftq')).toBeDefined();

    await ui.renderConnections();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/setup'))).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/connections/azure-devops'))).toHaveLength(1);
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/connections/copilot'))).toHaveLength(1);
    expect(portalFetch).toHaveBeenCalledTimes(1);
    expect(find(ui.root, (element) => element.textContent.includes('Vérification'))).toBeUndefined();
  });

  it('signale un diagnostic indisponible sans masquer les connexions', async () => {
    const ui = app(async (input) => String(input).endsWith('/api/setup')
      ? response({ error: 'Diagnostic inaccessible' }, 503)
      : response({ method: 'none', connected: false }));
    await ui.renderConnections();
    expect(find(ui.root, (element) => element.textContent.includes('Diagnostic inaccessible'))).toBeDefined();
    expect(find(ui.root, (element) => element.className.includes('azure-devops-connection'))).toBeDefined();
    expect(find(ui.root, (element) => element.className.includes('azure-portal-connection'))).toBeDefined();
  });
});

describe('résumé du calendrier', () => {
  it('présente les heures réelles par jour ouvrable et la journée courante', async () => {
    const calendar = { range: { currentWeek: '2026-12-07', today: '2026-12-10' }, entries: [
      { date: '2026-12-10', title: 'Tâche A', hours: 2 }, { date: '2026-12-10', title: 'Tâche B', hours: 1.5 },
      { date: '2026-12-08', title: 'Tâche C', hours: 7 }, { date: '2026-12-09', title: 'Sans heures' },
    ] };
    const ui = app(vi.fn(), undefined, undefined, { overviewCalendar: async () => response(calendar) });
    ui.state.azure = dashboard;
    ui.renderOverview({ refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.className === 'calendar-chart-day is-today')).toBeDefined());
    const days = find(ui.root, (element) => element.className === 'calendar-chart')!.children;
    expect(days).toHaveLength(5);
    const today = find(ui.root, (element) => element.className === 'calendar-chart-day is-today')!;
    expect(today.attributes['aria-label']).toContain('aujourd’hui : 3,5 h, 2 entrées');
    expect(find(today, (element) => element.className === 'calendar-chart-bar')!.style.height).toBe('50%');
    const blocks = find(today, (element) => element.className === 'calendar-chart-bar')!.children;
    expect(blocks.map((block) => block.attributes.title)).toEqual(['Tâche A · 2 h', 'Tâche B · 1,5 h']);
    expect(new Set(blocks.map((block) => block.className)).size).toBe(2);
    const legend = find(ui.root, (element) => element.className === 'calendar-chart-legend')!;
    expect(legend.children.map((item) => item.attributes.title)).toEqual(['Tâche C · 7 h', 'Tâche A · 2 h', 'Tâche B · 1,5 h']);
    expect(find(days[2]!, (element) => element.textContent === '1 ent.')).toBeDefined();
    expect(days[4]!.className).toContain('is-future');
    expect(find(ui.root, (element) => element.textContent === '10,5 h inscrites · 4 entrées')).toBeDefined();
    expect(namedButton(ui.root, 'Ouvrir le calendrier')).toBeDefined();
  });

  it('résume les titres longs de la légende sans perdre le titre complet', async () => {
    const title = '[MS] 297592 - Données Entreprise - GET domaine / Entité : $orderBy ne fonctionne pas';
    const calendar = { range: { currentWeek: '2026-12-07', today: '2026-12-10' }, entries: [
      { date: '2026-12-10', title, workItemId: 297592, hours: 4 },
      { date: '2026-12-10', title: '[LA] Importation M-Files - Vérification - Ajustement', workItemId: 297807, hours: 2 },
    ] };
    const ui = app(vi.fn(), undefined, undefined, { overviewCalendar: async () => response(calendar) });
    ui.state.azure = dashboard;
    ui.renderOverview({ refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.className === 'calendar-chart-legend')).toBeDefined());
    const item = find(ui.root, (element) => element.className === 'calendar-chart-legend')!.children[0]!;
    expect(item.attributes.title).toBe(`#297592 ${title} · 4 h`);
    const part = (name: string) => find(item, (element) => element.className === name)?.children[0]?.textContent;
    expect(part('calendar-chart-task-id')).toBe('#297592');
    expect(part('calendar-chart-task-tag')).toBe('MS');
    expect(part('calendar-chart-task-name')).toBe('Données Entreprise');
    const second = find(ui.root, (element) => element.className === 'calendar-chart-legend')!.children[1]!;
    expect(find(second, (element) => element.className === 'calendar-chart-task-name')?.children[0]?.textContent).toBe('Importation M-Files');
  });

  it('signale explicitement les erreurs du calendrier', async () => {
    const ui = app(vi.fn(), undefined, undefined, { overviewCalendar: async () => response({ error: 'Lecture impossible' }, 500) });
    ui.state.azure = dashboard;
    ui.renderOverview({ refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent.includes('Calendrier indisponible : Lecture impossible'))).toBeDefined());
  });
});

describe('pull requests à réviser', () => {
  const preparedPullRequest = {
    id: 91, title: 'Ranger les données client', sourceRefName: 'refs/heads/feature/données-client',
    targetRefName: 'refs/heads/main', sourceCommit: 'commit-prepared-91',
  };
  const activePullRequest = {
    id: 91, title: preparedPullRequest.title, project: 'Projet', repository: 'Catalogue',
    url: 'https://fstq.visualstudio.com/Projet/_git/Catalogue/pullrequest/91', commentCount: 0, createdByMe: true,
  };
  const textOf = (element: Element): string => element.textContent + element.children.map(textOf).join('');
  const openCompletion = (ui: ReturnType<typeof app>) => {
    const opener = new Element('button');
    ui.openPullRequestCompletion(activePullRequest, opener);
    return { opener, dialog: find(ui.root, (element) => element.className.includes('pr-completion-dialog'))! };
  };

  it('retire la section et les raccourcis Copilot généraux', () => {
    const ui = app(vi.fn());
    ui.state.azure = dashboard;
    ui.state.resolvedActions = [{ id: 'bug', label: 'Bug' }];
    ui.renderOverview({ refresh: false });
    for (const action of ['Bug', 'Feature', 'Task', 'Review ma branche']) {
      expect(find(ui.root, (element) => element.tag === 'button' && element.attributes['aria-label'] === action)).toBeUndefined();
    }
    expect(find(ui.root, (element) => element.textContent === 'Actions Copilot')).toBeUndefined();
  });

  it('propose la complétion dans la liste des PR actives et confirme les détails avant tout envoi', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/prepare')
      ? response({ pullRequest: preparedPullRequest, azureConnectionRevision: 'rev-91' })
      : response({}));
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'rev-91';
    ui.state.azure = { ...dashboard, pullRequests: [activePullRequest] };
    ui.renderOverview({ refresh: false });
    const opener = find(ui.root, (element) => element.attributes['aria-label'] === 'Compléter la PR… !91')!;
    expect(opener.attributes['data-action-icon']).toBe('merge');
    expect(find(opener, (element) => element.tag === 'svg')?.attributes['aria-hidden']).toBe('true');
    opener.listeners.click!();
    const dialog = find(ui.root, (element) => element.className.includes('pr-completion-dialog'))!;
    await vi.waitFor(() => expect(find(dialog, (element) => element.tag === 'dl')).toBeDefined());

    for (const detail of [
      'PR !91', preparedPullRequest.title, preparedPullRequest.sourceRefName, preparedPullRequest.targetRefName,
      'squash (obligatoire)',
    ]) expect(textOf(dialog).toLowerCase()).toContain(detail.toLowerCase());
    const deleteBranch = find(dialog, (element) => element.tag === 'input' && element.attributes.type === 'checkbox')!;
    expect(deleteBranch.checked).toBe(false);
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/complete'))).toBe(false);
    expect(find(dialog, (element) => element.tag === 'button'
      && textOf(element) === 'Confirmer la fusion squash')?.disabled).toBe(false);
  });

  it('envoie les références préparées telles quelles, le choix de suppression, puis actualise après une fusion confirmée', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const path = String(input);
      if (path.endsWith('/prepare')) return response({ pullRequest: preparedPullRequest, azureConnectionRevision: 'rev-91' });
      if (path.endsWith('/complete')) return response({ status: 'completed', azureConnectionRevision: 'rev-91' });
      if (path === '/api/azure-devops') return response({ ...dashboard, azureConnectionRevision: 'rev-91' });
      if (path.endsWith('/analysis')) return response({ sources: [], wikis: [], warnings: [] });
      return response({ error: `Requête inattendue ${path} ${init?.method ?? ''}` }, 500);
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'rev-91';
    ui.state.azure = { ...dashboard };
    const { dialog, opener } = openCompletion(ui);
    await vi.waitFor(() => expect(find(dialog, (element) => element.tag === 'dl')).toBeDefined());
    const deleteBranch = find(dialog, (element) => element.tag === 'input' && element.attributes.type === 'checkbox')!;
    deleteBranch.checked = true;
    namedButton(dialog, 'Confirmer la fusion squash').listeners.click!();

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/complete'))).toBe(true));
    const completeCall = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/complete'))!;
    expect(completeCall[0]).toBe('/api/azure/pull-requests/91/complete');
    expect(JSON.parse(String(completeCall[1]?.body))).toEqual({
      azureConnectionRevision: 'rev-91',
      sourceCommit: 'commit-prepared-91',
      sourceRefName: 'refs/heads/feature/données-client',
      targetRefName: 'refs/heads/main',
      deleteSourceBranch: true,
    });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.className.includes('toast-success')
      && textOf(element).includes('fusionnée'))).toBeDefined());
    expect(Element.activeElement).toBe(opener);
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input) === '/api/azure-devops')).toBe(true));
  });

  it('présente un résultat pending sans succès et rend les erreurs de préparation et de fusion visibles', async () => {
    const pendingFetch = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/prepare')
      ? response({ pullRequest: preparedPullRequest, azureConnectionRevision: 'rev-91' })
      : String(input).endsWith('/complete')
        ? response({ status: 'pending', azureConnectionRevision: 'rev-91' })
        : response({ ...dashboard, azureConnectionRevision: 'rev-91' }));
    const pendingUi = app(pendingFetch);
    pendingUi.state.azureConnectionRevision = 'rev-91';
    pendingUi.state.azure = { ...dashboard };
    const { dialog: pendingDialog } = openCompletion(pendingUi);
    await vi.waitFor(() => expect(find(pendingDialog, (element) => element.tag === 'dl')).toBeDefined());
    namedButton(pendingDialog, 'Confirmer la fusion squash').listeners.click!();
    await vi.waitFor(() => expect(find(pendingUi.root, (element) => element.className.includes('toast-pending'))).toBeDefined());
    expect(find(pendingUi.root, (element) => element.className.includes('toast-success'))).toBeUndefined();
    expect(find(pendingUi.root, (element) => element.className.includes('toast-pending') && textOf(element).includes('peut-être en cours'))).toBeDefined();
    expect(find(pendingUi.root, (element) => element.className.includes('toast-pending') && textOf(element).includes('fusionnée'))).toBeUndefined();
    const prepareCountBeforeVerification = pendingFetch.mock.calls.filter(([input]) => String(input).endsWith('/prepare')).length;
    const { dialog: verificationDialog } = openCompletion(pendingUi);
    expect(find(verificationDialog, (element) => element.className === 'pr-completion-verification' && !element.hidden)).toBeDefined();
    expect(pendingFetch.mock.calls.filter(([input]) => String(input).endsWith('/prepare'))).toHaveLength(prepareCountBeforeVerification);
    const verificationCheckbox = find(verificationDialog, (element) => element.tag === 'input'
      && (element.attributes['aria-label']?.includes('J’ai vérifié dans Azure DevOps') ?? false))!;
    const verificationButton = namedButton(verificationDialog, 'J’ai vérifié : recharger les détails');
    expect(verificationButton.disabled).toBe(true);
    verificationCheckbox.checked = true;
    verificationCheckbox.listeners.change!();
    expect(verificationButton.disabled).toBe(false);
    verificationButton.listeners.click!();
    await vi.waitFor(() => expect(pendingFetch.mock.calls.filter(([input]) => String(input).endsWith('/prepare')))
      .toHaveLength(prepareCountBeforeVerification + 1));

    const errorFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ error: 'Accès refusé.' }, 403))
      .mockResolvedValueOnce(response({ pullRequest: preparedPullRequest, azureConnectionRevision: 'rev-91' }))
      .mockResolvedValueOnce(response({ error: 'La PR a changé de branches.' }, 409));
    const errorUi = app(errorFetch);
    errorUi.state.azureConnectionRevision = 'rev-91';
    errorUi.state.azure = { ...dashboard };
    const { dialog } = openCompletion(errorUi);
    await vi.waitFor(() => expect(find(dialog, (element) => element.getAttribute('role') === 'alert'
      && element.textContent.includes('Accès refusé.'))).toBeDefined());
    namedButton(dialog, 'Recharger les détails').listeners.click!();
    await vi.waitFor(() => expect(find(dialog, (element) => element.tag === 'dl')).toBeDefined());
    namedButton(dialog, 'Confirmer la fusion squash').listeners.click!();
    await vi.waitFor(() => expect(find(dialog, (element) => element.getAttribute('role') === 'alert'
      && element.textContent.includes('La PR a changé de branches.'))).toBeDefined());
    expect(namedButton(dialog, 'Confirmer la fusion squash').disabled).toBe(true);
    expect(find(dialog, (element) => element.className === 'pr-completion-verification' && !element.hidden)).toBeDefined();
    expect(namedButton(dialog, 'J’ai vérifié : recharger les détails').disabled).toBe(true);
    expect(find(errorUi.root, (element) => element.className.includes('toast-success'))).toBeUndefined();
  });

  it('montre mon vote, mes commentaires ouverts et la fusion pour les PR à réviser', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [{
      id: 82, title: 'Remplacer un contrat API', project: 'Projet', repository: 'Catalogue',
      url: 'https://fstq.visualstudio.com/Projet/_git/Catalogue/pullrequest/82',
      commentCount: 0, createdByMe: false, reviewRequested: true, reviewerVote: -5,
      reviewerVotes: { approved: 1, suggestions: 1, waitingForAuthor: 1, rejected: 0, noVote: 0 },
      approvalCount: 2, requiredApprovals: 3,
      unresolvedThreadsAvailable: true, unresolvedThreadCount: 2, myOpenThreadCount: 1,
      mergeStatus: 'conflicts', checksAvailable: true, checks: [{ name: 'CI', state: 'failed' }],
      pipelinesAvailable: true, pipelines: [{ name: 'API', status: 'failed', freshness: 'current' }],
    }] };
    ui.renderOverview({ refresh: false });
    const section = find(ui.root, (element) => element.className.includes('pr-review-requests'))!;
    expect(find(section, (element) => element.attributes['aria-label'] === 'Compléter la PR… !82')).toBeDefined();
    const table = find(section, (element) => element.attributes.role === 'region')!;
    expect(table.attributes.tabindex).toBe('0');
    const header = find(section, (element) => element.className === 'rack-head')!;
    expect(header.children.map((cell) => cell.children[0]?.textContent)).toEqual([
      'ID', 'Titre', 'Dépôt', 'Mon vote', 'Mes commentaires', 'Fusion', 'Actions',
    ]);
    const cells = find(section, (element) => element.className === 'strip pr-review-row')!.children[1]!.children;
    expect(cells).toHaveLength(header.children.length);
    expect(find(cells[3]!, (element) => element.textContent === 'Changements demandés')).toBeDefined();
    expect(find(cells[4]!, (element) => element.textContent === '1 ouvert')).toBeDefined();
    for (const cell of [cells[3]!, cells[4]!, cells[5]!]) {
      expect(find(cell, (element) => element.className.includes('pr-status-icon'))).toBeUndefined();
    }
    const status = find(cells[5]!, (element) => element.className.includes('pr-status-text'))!;
    for (const text of ['Conflits', '1 vérification en échec', '2 discussions à traiter', 'API : en échec', '2/3 approbations']) {
      expect(status.attributes.title).toContain(text);
    }
    expect(status.className).toContain('failed');
  });

  it('ne montre que l’icône validée dans À réviser quand mon vote et mes commentaires sont en ordre', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [{
      id: 83, title: 'Ajout OrderBy', project: 'Projet', repository: 'donnees-entreprise',
      url: 'https://fstq.visualstudio.com/Projet/_git/donnees/pullrequest/83',
      commentCount: 0, createdByMe: false, reviewRequested: true, reviewerVote: 10,
      reviewerVotes: { approved: 1, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 0 },
      unresolvedThreadsAvailable: true, unresolvedThreadCount: 0, myOpenThreadCount: 0,
      mergeStatus: 'succeeded', policyStatus: 'approved', isDraft: false, checksAvailable: true, checks: [],
      pipelinesAvailable: true, pipelines: [],
    }] };
    ui.renderOverview({ refresh: false });
    const section = find(ui.root, (element) => element.className.includes('pr-review-requests'))!;
    const cells = find(section, (element) => element.className === 'strip pr-review-row')!.children[1]!.children;
    for (const [index, label] of [[3, 'Approuvée par toi'], [4, 'Aucun de mes commentaires ouvert']] as const) {
      const iconEl = find(cells[index]!, (element) => element.className.includes('pr-status-icon'))!;
      expect(iconEl.className).toContain('passed');
      expect(iconEl.attributes['aria-label']).toBe(label);
      expect(find(cells[index]!, (element) => element.className.includes('pr-status-text'))).toBeUndefined();
    }
  });

  it('signale les approbations manquantes dans la colonne Fusion de mes PR actives, sans colonne Approbations', () => {
    const base = { title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 0, createdByMe: true,
      reviewerVotes: { approved: 1, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 1 } };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1, approvalCount: 1, requiredApprovals: 2 },
    ] };
    ui.renderOverview({ refresh: false });
    const section = find(ui.root, (element) => element.className === 'pr-active')!;
    expect(find(section, (element) => element.className === 'rack-head')!.children.map((cell) => cell.children[0]?.textContent))
      .toEqual(['ID', 'Titre', 'Dépôt', 'Commentaires', 'Fusion', 'Actions']);
    const fusion = find(section, (element) => element.className === 'strip pr-review-row')!.children[1]!.children[4]!;
    const status = find(fusion, (element) => element.className === 'pr-status-text pending')!;
    expect(find(status, (element) => element.textContent === '1 réviseur doit approuver')).toBeDefined();
    expect(status.attributes.title).toContain('1/2 approbations');
  });

  it('ne masque pas les conflits et les politiques bloquées derrière un brouillon', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [{
      id: 8, title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 0,
      isDraft: true, mergeStatus: 'conflicts', policyStatus: 'blocked', checksAvailable: true,
      checks: [{ name: 'CI', state: 'failed' }, { name: 'Tests', state: 'pending' }],
      unresolvedThreadsAvailable: true, unresolvedThreadCount: 0, pipelinesAvailable: true, pipelines: [],
    }] };
    ui.renderOverview({ refresh: false });
    const status = find(ui.root, (element) => element.className === 'pr-status-text failed')!;
    for (const reason of ['Conflits', 'Build en échec', 'PR en brouillon', '1 vérification en échec', '1 vérification en cours']) {
      expect(status.attributes.title).toContain(reason);
    }
  });

  it('nomme précisément ce qui bloque la fusion sans signaler un problème pour une simple attente', () => {
    const base = { title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 1,
      reviewerVotes: { approved: 0, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 1 }, approvalCount: 0,
      mergeStatus: 'succeeded', isDraft: false, policyStatus: 'blocked', checksAvailable: true, checks: [{ name: 'CI', state: 'succeeded' }],
      pipelinesAvailable: true, pipelines: [], unresolvedThreadsAvailable: true, unresolvedThreadCount: 1 };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1, requiredApprovals: 1, policyBlockers: [{ kind: 'approvals', status: 'blocked' }, { kind: 'comments', status: 'blocked' }] },
      { ...base, id: 2, requiredApprovals: 1, policyBlockers: [{ kind: 'approvals', status: 'blocked' }] },
    ] };
    ui.renderOverview({ refresh: false });
    const fusion = (id: number) => find(ui.root, (element) => element.className === 'strip pr-review-row'
      && !!find(element, (child) => child.textContent === `!${id}`))!.children[1]!.children[4]!;
    expect(find(fusion(1), (element) => element.className === 'pr-status-text pending')).toBeDefined();
    expect(find(fusion(1), (element) => element.textContent === '1 réviseur doit approuver')).toBeDefined();
    expect(find(fusion(1), (element) => element.attributes['aria-label']?.includes('1 commentaire à résoudre') ?? false)).toBeDefined();
    expect(find(fusion(2), (element) => element.textContent === '1 réviseur doit approuver')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Problème détecté')).toBeUndefined();
  });

  it('montre une seule raison de fusion, même lorsque les commentaires sont déjà affichés', () => {
    const base = { title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 1,
      reviewerVotes: { approved: 0, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 1 }, approvalCount: 0,
      mergeStatus: 'succeeded', isDraft: false, policyStatus: 'blocked', checksAvailable: true, checks: [{ name: 'CI', state: 'succeeded' }],
      pipelinesAvailable: true, pipelines: [], unresolvedThreadsAvailable: true, unresolvedThreadCount: 1 };
    const comments = { kind: 'comments', status: 'blocked' };
    const ui = app(async () => response({ error: 'Historique indisponible' }, 500));
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1, policyBlockers: [comments] },
      { ...base, id: 2, requiredApprovals: 1, policyBlockers: [
        { kind: 'approvals', status: 'blocked' }, { kind: 'requiredReviewers', status: 'blocked' },
        comments, { kind: 'workItems', status: 'blocked' },
      ] },
      { ...base, id: 3, unresolvedThreadsAvailable: false, policyBlockers: [comments] },
      { ...base, id: 4, unresolvedThreadCount: 0, policyBlockers: [comments] },
      { ...base, id: 5, createdByMe: false, reviewRequested: true, myOpenThreadCount: 0, policyBlockers: [comments] },
    ] };
    for (const focus of [undefined, 'pullrequests']) {
      ui.renderOverview({ focus, refresh: false });
      const cells = (id: number) => find(ui.root, (element) => element.className === 'strip pr-review-row'
        && !!find(element, (child) => child.textContent === `!${id}`))!.children[1]!.children;
      const status = (cell: Element) => find(cell, (element) => element.className.startsWith('pr-status-text'))!;
      expect(status(cells(1)[3]!).children[0]!.textContent).toBe('1 à traiter');
      expect(status(cells(1)[3]!).attributes.title).toContain('Règle de commentaires non satisfaite');
      const onlyComments = status(cells(1)[4]!);
      expect(onlyComments.children[0]!.textContent).toBe('1 commentaire à résoudre');
      expect(onlyComments.className).toBe('pr-status-text pending');
      expect(onlyComments.attributes['aria-label']).toContain('1 commentaire à résoudre');
      expect(onlyComments.attributes.title).toBe(onlyComments.attributes['aria-label']);
      expect(onlyComments.attributes.tabindex).toBe('0');
      const multiple = status(cells(2)[4]!);
      expect(multiple.children[0]!.textContent).toBe('Réviseurs obligatoires');
      expect(multiple.attributes.title).toContain('1 réviseur doit approuver');
      expect(multiple.attributes.title).toContain('1 commentaire à résoudre');
      expect(multiple.attributes.title).toContain('Élément de travail à lier');
      for (const [id, detail] of [[3, 'Commentaires indisponibles'], [4, 'Aucun commentaire à traiter']] as const) {
        const comment = status(cells(id)[3]!);
        expect(comment.children[0]!.textContent).toBe('Règle de commentaires non satisfaite');
        expect(comment.attributes.title).toContain(detail);
        expect(comment.attributes['aria-label']).toContain('Règle de commentaires non satisfaite');
        expect(find(cells(id)[3]!, (element) => element.className.includes('passed'))).toBeUndefined();
        expect(status(cells(id)[4]!).children[0]!.textContent).toBe('Règle de commentaires non satisfaite');
      }
      expect(find(cells(5)[4]!, (element) => element.attributes['aria-label'] === 'Aucun de mes commentaires ouvert')).toBeDefined();
      expect(status(cells(5)[5]!).children[0]!.textContent).toBe('1 commentaire à résoudre');
    }
  });

  it('nomme les réviseurs obligatoires sans additionner les règles ni masquer les dangers', () => {
    const base = { title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 1,
      reviewerVotes: { approved: 0, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 1 }, approvalCount: 0,
      requiredApprovals: 1, mergeStatus: 'succeeded', isDraft: false, policyStatus: 'blocked',
      checksAvailable: true, checks: [{ name: 'CI', state: 'succeeded' }], pipelinesAvailable: true, pipelines: [],
      unresolvedThreadsAvailable: true, unresolvedThreadCount: 1, myOpenThreadCount: 0 };
    const policy = { minimumApproverCount: 1, requiredReviewerIds: ['group'] };
    const blockers = [{ kind: 'approvals', status: 'blocked' }, { kind: 'requiredReviewers', status: 'blocked' },
      { kind: 'comments', status: 'blocked' }, { kind: 'workItems', status: 'blocked' }];
    const group = { id: 'group', displayName: '[fstq]\\Integrateur applicatif', isContainer: true, vote: 0 };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1, policyBlockers: blockers, requiredReviewerPolicies: [policy],
        requiredReviewers: [group, { id: 'optional', displayName: 'Réviseuse optionnelle', isContainer: false, vote: 0 }] },
      { ...base, id: 2, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [{ ...group, displayName: 'Marie', isContainer: false }] },
      { ...base, id: 3, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [{ ...group, displayName: undefined }] },
      { ...base, id: 4, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [] },
      { ...base, id: 5, policyBlockers: blockers, requiredReviewerPolicies: [policy, { minimumApproverCount: 1, requiredReviewerIds: ['person'] }],
        requiredReviewers: [group, { id: 'person', displayName: 'Marie', isContainer: false, vote: 0 }] },
      { ...base, id: 6, policyBlockers: blockers, requiredReviewerPolicies: [policy, { ...policy, requiredReviewerIds: ['GROUP', 'group'] }],
        requiredReviewers: [group] },
      { ...base, id: 7, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [group], mergeStatus: 'conflicts' },
      { ...base, id: 8, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [group], checks: [{ name: 'CI', state: 'failed' }] },
      { ...base, id: 9, approvalCount: 0, policyBlockers: [{ kind: 'workItems', status: 'blocked' }], requiredReviewerPolicies: [], requiredReviewers: [{ ...group, vote: 10 }] },
      { ...base, id: 10, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [group], createdByMe: false, reviewRequested: true },
      { ...base, id: 11, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [{ ...group, vote: 5 }] },
      { ...base, id: 12, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [group], requiredApprovals: 2 },
      { ...base, id: 13, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [group],
        reviewerVotes: { ...base.reviewerVotes, rejected: 1 } },
      { ...base, id: 14, approvalCount: 1, policyBlockers: [{ kind: 'approvals', status: 'blocked' }, { kind: 'comments', status: 'blocked' }] },
      { ...base, id: 15, policyBlockers: blockers, requiredReviewerPolicies: [
        { minimumApproverCount: 1, requiredReviewerIds: ['group', 'second'] },
        { minimumApproverCount: 1, requiredReviewerIds: ['second'] },
      ], requiredReviewers: [group, { id: 'second', displayName: '[fstq]\\Developpeurs principaux', isContainer: true, vote: 0 }] },
      { ...base, id: 16, policyBlockers: blockers,
        requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['group', 'other-group'] }],
        requiredReviewers: [group, { id: 'other-group', displayName: '[autre]\\Intégrateur applicatif', isContainer: true, vote: 0 }] },
      { ...base, id: 17, requiredApprovals: 2, policyBlockers: blockers,
        requiredReviewerPolicies: [{ minimumApproverCount: 2, requiredReviewerIds: ['group', 'approved-group'] }],
        requiredReviewers: [group, { id: 'approved-group', displayName: 'Groupe déjà approuvé', isContainer: true, vote: 10 }] },
      { ...base, id: 18, policyBlockers: blockers, requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['second'] }, policy],
        requiredReviewers: [group, { id: 'second', displayName: '[fstq]\\Developpeurs principaux', isContainer: true, vote: 0 }] },
      { ...base, id: 19, policyBlockers: blockers, requiredReviewerPolicies: [{ minimumApproverCount: 2, requiredReviewerIds: ['group'] }],
        requiredReviewers: [group] },
      { ...base, id: 20, policyBlockers: blockers, requiredReviewerPolicies: [{ requiredReviewerIds: ['group'] }], requiredReviewers: [group] },
      { ...base, id: 21, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [{ ...group, isContainer: undefined }] },
      { ...base, id: 22, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [{ ...group, vote: 10 }] },
      { ...base, id: 23, policyBlockers: blockers,
        requiredReviewerPolicies: [policy, { minimumApproverCount: 2, requiredReviewerIds: ['group'] }], requiredReviewers: [group] },
      { ...base, id: 24, policyBlockers: blockers, requiredReviewerPolicies: [policy], requiredReviewers: [{ ...group,
        displayName: '[fstq]\\Un nom de groupe particulièrement long pour vérifier le retour à la ligne sans modifier son identité' }] },
      { ...base, id: 25, approvalCount: 1, requiredApprovals: 2, policyBlockers: blockers,
        requiredReviewerPolicies: [{ minimumApproverCount: 2, requiredReviewerIds: ['group'] }], requiredReviewers: [group] },
      { ...base, id: 26, policyBlockers: blockers, requiredReviewerPolicies: [policy, { minimumApproverCount: 1, requiredReviewerIds: ['unknown'] }],
        requiredReviewers: [group] },
      { ...base, id: 27, approvalCount: undefined, requiredApprovals: 3, policyBlockers: blockers,
        reviewerVotes: { ...base.reviewerVotes, approved: 1 }, requiredReviewerPolicies: [policy], requiredReviewers: [group] },
      { ...base, id: 28, policyBlockers: blockers, requiredReviewerPolicies: [policy],
        reviewerVotes: { ...base.reviewerVotes, approved: 1 }, requiredReviewers: [group] },
    ] };
    ui.renderOverview({ refresh: false });
    const cells = (id: number) => find(ui.root, (element) => element.className === 'strip pr-review-row'
      && !!find(element, (child) => child.textContent === `!${id}`))!.children[1]!.children;
    const status = (id: number, index = 4) => find(cells(id)[index]!, (element) => element.className.startsWith('pr-status-text'))!;
    const textOf = (element: Element): string => element.tag === '#text' ? element.textContent : element.children.map(textOf).join('');
    const visible = (id: number, index = 4) => textOf(status(id, index).children[0]!);
    expect(visible(1, 3)).toBe('1 à traiter');
    expect(visible(1)).toBe('1 intégrateur applicatif doit approuver');
    expect(status(1).children[0]!.children.filter((element) => element.tag === 'strong').map(textOf)).toEqual(['1 intégrateur applicatif']);
    expect(visible(2)).toBe('« Marie » doit approuver');
    expect(visible(3)).toBe('Réviseurs obligatoires');
    expect(visible(4)).toBe('Réviseurs obligatoires');
    expect(visible(5)).toBe('1 intégrateur applicatif et « Marie » doivent approuver');
    expect(visible(6)).toBe(visible(1));
    expect(visible(7)).toBe('Conflits');
    expect(visible(8)).toBe('Build en échec');
    expect(visible(9)).toBe('Élément de travail à lier');
    expect(visible(10, 5)).toBe(visible(1));
    expect(visible(11)).toBe('Réviseurs obligatoires');
    expect(visible(12)).toBe(visible(1));
    expect(visible(13)).toBe('Rejetée par un réviseur');
    expect(visible(14)).toBe('Approbations à vérifier');
    expect(visible(15)).toBe('1 développeur principal doit approuver · Des réviseurs parmi les intégrateurs applicatifs ou les développeurs principaux doivent approuver');
    expect(status(15).attributes.title!.match(/Règle de réviseurs obligatoires/g)).toHaveLength(2);
    expect(visible(16)).toBe('Des réviseurs parmi les membres du groupe « [fstq]\\Integrateur applicatif » ou les membres du groupe « [autre]\\Intégrateur applicatif » doivent approuver');
    expect(visible(17)).toBe('Des réviseurs parmi les intégrateurs applicatifs ou d’autres réviseurs visés par la règle doivent approuver');
    expect(visible(17)).not.toContain('Groupe déjà approuvé');
    expect(visible(18)).toBe('1 développeur principal et 1 intégrateur applicatif doivent approuver');
    expect(status(18).children[0]!.children.filter((element) => element.tag === 'strong').map(textOf)).toEqual(['1 développeur principal', '1 intégrateur applicatif']);
    expect(visible(19)).toBe('2 intégrateurs applicatifs doivent approuver');
    expect(visible(20)).toBe('Au moins 1 intégrateur applicatif doit approuver');
    expect(visible(21)).toBe('« [fstq]\\Integrateur applicatif » doit approuver');
    expect(visible(22)).toBe('Réviseurs obligatoires');
    expect(visible(23)).toBe(visible(19));
    expect(visible(24)).toContain('Un nom de groupe particulièrement long pour vérifier le retour à la ligne sans modifier son identité');
    expect(visible(25)).toBe(visible(20));
    expect(status(25).attributes.title).toContain('1 réviseur doit approuver');
    expect(status(25).attributes.title).toContain('1/2 approbations');
    expect(visible(26)).toBe(visible(1));
    expect(status(26).attributes.title).toContain('nom indisponible');
    expect(visible(27)).toBe(visible(1));
    expect(status(27).attributes.title).toContain('Approbations à vérifier');
    expect(status(27).attributes.title).not.toContain('2 réviseurs doivent approuver');
    expect(visible(28)).toBe(visible(1));
    for (const id of [1, 5, 6, 10, 18, 19, 25, 26]) {
      const detail = status(id, id === 10 ? 5 : 4);
      expect(detail.attributes.tabindex).toBe('0');
      expect(detail.attributes['aria-label']).toBe(detail.attributes.title);
      expect(detail.attributes.title?.startsWith(visible(id, id === 10 ? 5 : 4))).toBe(true);
      for (const text of ['1 commentaire à résoudre', 'Élément de travail à lier', 'groupe [fstq]\\Integrateur applicatif']) {
        expect(detail.attributes.title).toContain(text);
      }
      expect(detail.children[0]!.textContent).not.toContain('autre blocage');
    }
    expect(status(5).attributes.title).toContain('Marie');
    expect(status(8).attributes.title).toContain('Build en échec');
    expect(status(16).attributes.title).toContain('groupe [fstq]\\Integrateur applicatif');
    expect(status(16).attributes.title).toContain('groupe [autre]\\Intégrateur applicatif');
  });

  it('uniformise les besoins chiffrés dans chaque vue PR sans inventer les minimums inconnus', () => {
    const ui = app(vi.fn());
    const group = { id: 'group', displayName: '[fstq]\\Développeurs principaux', isContainer: true, vote: 0 };
    const integrators = { ...group, id: 'integrators', displayName: '[fstq]\\Intégrateur applicatif' };
    const base = { title: 'Exemple local', project: 'Projet', repository: 'Dépôt', url: '#local', commentCount: 0,
      approvalCount: 0, mergeStatus: 'succeeded', isDraft: false, policyStatus: 'blocked',
      checksAvailable: true, checks: [], pipelinesAvailable: true, pipelines: [],
      unresolvedThreadsAvailable: true, unresolvedThreadCount: 0, myOpenThreadCount: 0 };
    const reviewerBlocker = [{ kind: 'requiredReviewers', status: 'blocked' }];
    const withVotes = { approvalCount: 2, reviewerVotes: { approved: 1, suggestions: 1, waitingForAuthor: 0, rejected: 0, noVote: 2 } };
    const examples = [
      { ...base, ...withVotes, id: 36475, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['group'] }], requiredReviewers: [group] },
      { ...base, id: 90001, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['group'] }],
        requiredReviewers: [{ ...group, displayName: 'Marie', isContainer: false }] },
      { ...base, id: 90002, approvalCount: 1, requiredApprovals: 3, policyBlockers: [{ kind: 'approvals', status: 'blocked' }] },
      { ...base, id: 90003, unresolvedThreadCount: 2, policyBlockers: [{ kind: 'comments', status: 'blocked' }] },
      { ...base, id: 90004, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ requiredReviewerIds: ['group'] }], requiredReviewers: [group] },
      { ...base, id: 90005, policyBlockers: [{ kind: 'status', status: 'blocked' }], checks: [{ name: 'CI', state: 'failed' }] },
      { ...base, id: 90006, requiredApprovals: 3, policyBlockers: reviewerBlocker },
      { ...base, ...withVotes, id: 90007, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ minimumApproverCount: 1, requiredReviewerIds: ['group'] },
          { minimumApproverCount: 1, requiredReviewerIds: ['integrators'] }], requiredReviewers: [group, integrators] },
      { ...base, ...withVotes, id: 90008, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ minimumApproverCount: 2, requiredReviewerIds: ['group', 'integrators'] }],
        requiredReviewers: [group, integrators] },
      { ...base, ...withVotes, id: 90009, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ minimumApproverCount: 2, requiredReviewerIds: ['group', 'unknown'] }], requiredReviewers: [group] },
      { ...base, id: 90010, approvalCount: 1, requiredApprovals: 2, policyBlockers: [{ kind: 'approvals', status: 'blocked' }] },
      { ...base, ...withVotes, id: 90011, policyBlockers: reviewerBlocker,
        requiredReviewerPolicies: [{ minimumApproverCount: 3, requiredReviewerIds: ['group'] }], requiredReviewers: [{ ...group, vote: 10 }] },
    ];
    const expected = [
      '1 développeur principal doit approuver',
      '« Marie » doit approuver',
      '2 réviseurs doivent approuver',
      '2 commentaires à résoudre',
      'Au moins 1 développeur principal doit approuver',
      'Build en échec',
      'Réviseurs obligatoires',
      '1 développeur principal et 1 intégrateur applicatif doivent approuver',
      'Des réviseurs parmi les développeurs principaux ou les intégrateurs applicatifs doivent approuver',
      'Des réviseurs parmi les développeurs principaux ou d’autres réviseurs visés par la règle doivent approuver',
      '1 réviseur doit approuver',
      'Au moins 1 développeur principal doit approuver',
    ];
    const textOf = (element: Element): string => element.tag === '#text' ? element.textContent : element.children.map(textOf).join('');
    for (const review of [false, true]) {
      for (const focus of [undefined, 'pullrequests']) {
        ui.state.azure = { ...dashboard, pullRequests: examples.map((pr) => ({ ...pr, createdByMe: !review, reviewRequested: review })) };
        ui.renderOverview({ focus, refresh: false });
        examples.forEach((pr, index) => {
          const row = find(ui.root, (element) => element.className === 'strip pr-review-row'
            && !!find(element, (child) => child.textContent === `!${pr.id}`))!;
          const status = find(row.children[1]!.children[review ? 5 : 4]!, (element) => element.className.startsWith('pr-status-text'))!;
          expect(textOf(status.children[0]!)).toBe(expected[index]);
          expect(status.attributes.title?.startsWith(expected[index]!)).toBe(true);
          expect(status.attributes['aria-label']).toBe(status.attributes.title);
          expect(status.attributes.title).not.toMatch(/Approbation requise :|Il te manque|approbation\(s\) obligatoire\(s\)/);
        });
      }
    }
  });

  it('réserve la dernière colonne aux actions des deux listes de PR', () => {
    const base = { title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 0 };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1, createdByMe: true },
      { ...base, id: 2, createdByMe: false, reviewRequested: true },
    ] };
    ui.renderOverview({ refresh: false });
    const row = (id: number) => find(ui.root, (element) => element.className === 'strip pr-review-row'
      && !!find(element, (child) => child.textContent === `!${id}`))!;
    const actions = find(row(1), (element) => element.className === 'c-actions')!;
    expect(namedButton(actions, 'Copier la demande de revue')).toBeDefined();
    expect(namedButton(row(2), 'Copier la demande de revue')).toBeUndefined();
    const reviewCells = row(2).children[1]!.children;
    const reviewActions = reviewCells[reviewCells.length - 1]!;
    expect(reviewActions.className).toBe('c-actions');
    expect(find(reviewActions, (element) => element.className === 'note-button')).toBeDefined();
  });

  it('distingue zéro commentaire, données inconnues et statut de fusion incomplet', () => {
    const base = { title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 0,
      reviewerVotes: { approved: 0, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 0 },
      mergeStatus: 'succeeded', isDraft: false, policyStatus: 'approved', checksAvailable: true, checks: [{ name: 'CI', state: 'succeeded' }], pipelinesAvailable: true, pipelines: [] };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1, unresolvedThreadsAvailable: true, unresolvedThreadCount: 0 },
      { ...base, id: 2, unresolvedThreadsAvailable: false },
    ] };
    ui.renderOverview({ refresh: false });
    const row = (id: number) => find(ui.root, (element) => element.className === 'strip pr-review-row' && !!find(element, (child) => child.textContent === `!${id}`))!;
    expect(find(row(1), (element) => element.attributes['aria-label'] === 'Aucun commentaire à traiter')).toBeDefined();
    expect(find(row(1), (element) => (element.attributes['aria-label']?.startsWith('Fusion possible :') ?? false))).toBeDefined();
    expect(find(row(2), (element) => element.attributes.title === 'Commentaires indisponibles')).toBeDefined();
    expect(find(row(2), (element) => (element.attributes.title?.startsWith('Fusion à vérifier :') ?? false))).toBeDefined();
  });

  it('reconnaît les politiques approuvées sans exiger de contrôles facultatifs, mais refuse le vert si un signal est bloqué ou incomplet', () => {
    const base = {
      title: 'PR', project: 'Projet', repository: 'Repo', url: 'https://example.com/pr', commentCount: 0,
      reviewerVotes: { approved: 0, suggestions: 0, waitingForAuthor: 0, rejected: 0, noVote: 0 },
      approvalCount: 0, mergeStatus: 'succeeded', isDraft: false, policyStatus: 'approved',
      policyBlockers: [], requiredReviewerPolicies: [],
      checksAvailable: true, checks: [],
      pipelinesAvailable: true, pipelines: [],
      unresolvedThreadsAvailable: true, unresolvedThreadCount: 0,
    };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { ...base, id: 1 },
      { ...base, id: 2, checks: [{ name: 'CI', state: 'failed' }] },
      { ...base, id: 3, checks: [{ name: 'CI', state: 'pending' }] },
      { ...base, id: 4, checks: [{ name: 'CI', state: 'unexpected' }] },
      { ...base, id: 5, policyStatus: 'blocked' },
      { ...base, id: 6, policyStatus: 'pending' },
      { ...base, id: 7, policyStatus: undefined },
      { ...base, id: 8, mergeStatus: 'conflicts' },
      { ...base, id: 9, isDraft: true },
      { ...base, id: 10, isDraft: undefined },
      { ...base, id: 11, checksAvailable: false },
      { ...base, id: 12, pipelines: [{ name: 'API', url: '#api', status: 'unknown', freshness: 'current' }] },
      { ...base, id: 13, pipelines: [{ name: 'API', url: '#api', status: 'failed', freshness: 'current' }] },
      { ...base, id: 14, pipelinesAvailable: false },
      { ...base, id: 15, mergeStatus: 'unrecognized' },
      { ...base, id: 16, approvalCount: undefined, reviewerVotes: undefined },
      { ...base, id: 17, unresolvedThreadsAvailable: false },
      { ...base, id: 18, policyBlockers: [{ kind: 'other', status: 'pending' }] },
    ] };
    ui.renderOverview({ refresh: false });
    const fusionStatus = (id: number) => {
      const row = find(ui.root, (element) => element.className === 'strip pr-review-row'
        && !!find(element, (child) => child.textContent === `!${id}`))!;
      return find(row.children[1]!.children[4]!, (element) =>
        element.className.includes('pr-status-icon') || element.className.includes('pr-status-text'))!;
    };
    expect(fusionStatus(1).className).toContain('passed');
    for (const id of [2, 8, 13]) expect(fusionStatus(id).className).toContain('failed');
    for (const id of [3, 6, 9, 18]) expect(fusionStatus(id).className).toContain('pending');
    for (const id of [4, 7, 10, 11, 12, 14, 15, 16, 17]) expect(fusionStatus(id).className).toContain('unavailable');
    expect(fusionStatus(5).className).toContain('failed');
  });
});

it('garde les preuves des anciens rapports sous chaque résumé dépliable', () => {
  const ui = app(vi.fn());
  const source = new Element('div');
  const heading = Object.assign(new Element('h2'), { textContent: 'Confirmés' });
  const point = Object.assign(new Element('h3'), { textContent: 'Point 1' });
  const proof = Object.assign(new Element('p'), { textContent: 'Les secrets sont actifs. La commande a vérifié le coffre.' });
  const more = Object.assign(new Element('p'), { textContent: 'Détails supplémentaires.' });
  source.children.push(heading, point, proof, more);
  const result = ui.renderFindings(source);
  const details = result.children[1]!;
  expect(result.children[0]).toBe(heading);
  expect(details.tag).toBe('details');
  expect(details.children[0]?.textContent).toBe('Les secrets sont actifs.');
  expect(details.children.slice(1)).toEqual([proof, more]);
});

it('sépare le résumé simple des preuves techniques sans répéter la phrase', () => {
  const ui = app(vi.fn());
  const source = new Element('div');
  source.children.push(
    Object.assign(new Element('h3'), { textContent: 'Point 1' }),
    Object.assign(new Element('p'), { textContent: 'Les secrets sont actifs dans le coffre de TI.' }),
    Object.assign(new Element('p'), { textContent: 'La commande a confirmé leur état.' }),
  );
  const details = ui.renderFindings(source).children[0]!;
  expect(details.children[0]?.textContent).toBe('Les secrets sont actifs dans le coffre de TI.');
  expect(details.children[1]?.textContent).toBe('La commande a confirmé leur état.');
  expect(details.children).toHaveLength(2);
});

it('affiche les points sans détail comme du texte et conserve leur mise en forme', () => {
  const ui = app(vi.fn());
  const source = new Element('div');
  const heading = Object.assign(new Element('h2'), { textContent: 'Non testables' });
  const paragraph = Object.assign(new Element('p'), { textContent: 'Artefact non lu : voir la source.' });
  const link = Object.assign(new Element('a'), { textContent: 'la source' });
  link.setAttribute('href', 'https://example.com');
  paragraph.appendChild(link);
  const next = Object.assign(new Element('p'), { textContent: 'Instances non comparées.' });
  const nextHeading = Object.assign(new Element('h2'), { textContent: 'Limites' });
  source.children.push(
    heading,
    Object.assign(new Element('h3'), { textContent: 'Point 1' }),
    paragraph,
    Object.assign(new Element('p'), { textContent: '   ' }),
    Object.assign(new Element('h3'), { textContent: 'Point 2' }),
    next,
    nextHeading,
  );
  const result = ui.renderFindings(source);
  expect(result.children[0]).toBe(heading);
  expect(result.children[1]?.tag).toBe('div');
  expect(result.children[1]?.children[0]).toBe(paragraph);
  expect(result.children[1]?.children[0]?.children[0]).toBe(link);
  expect(result.children[2]?.tag).toBe('div');
  expect(result.children[2]?.children[0]).toBe(next);
  expect(result.children[3]).toBe(nextHeading);
  expect(find(result, (element) => element.tag === 'details')).toBeUndefined();
});

it('conserve les détails lorsqu’une phrase est suivie d’une liste', () => {
  const ui = app(vi.fn());
  const source = new Element('div');
  const list = Object.assign(new Element('ul'), { textContent: 'Build 123' });
  source.children.push(
    Object.assign(new Element('h3'), { textContent: 'Point 1' }),
    Object.assign(new Element('p'), { textContent: 'Déploiement confirmé.' }),
    Object.assign(new Element('p'), { textContent: ' ' }),
    list,
  );
  const details = ui.renderFindings(source).children[0]!;
  expect(details.tag).toBe('details');
  expect(details.children[0]?.textContent).toBe('Déploiement confirmé.');
  expect(details.children[1]).toBe(list);
  expect(details.children).toHaveLength(2);
});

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
  return find(root, (element) => element.tag === 'button' && (element.textContent === text || element.attributes['aria-label']?.startsWith(`${text} pour la PR`) || element.children.some((child) => child.textContent === text)))!;
}

describe('recherche de tâches du calendrier', () => {
  const tasks = [
    { id: 123, title: 'Révision sécurité réseau', state: 'Active', changedDate: '2026-12-09T12:00:00Z', url: 'https://example.com/123' },
    { id: 456, title: 'Réseau client', state: 'Terminé', changedDate: '2026-12-01T12:00:00Z', url: 'https://example.com/456' },
    { id: 789, title: 'Autre tâche', state: 'Terminé', changedDate: '2026-11-01T12:00:00Z', url: 'https://example.com/789' },
  ];
  const entries = [{ date: '2026-12-02', workItemId: 456 }];
  const text = (element: Element): string => element.textContent + element.children.map(text).join('');
  const options = (element: Element): Element[] => {
    const found: Element[] = [];
    const visit = (node: Element) => { if (node.attributes.role === 'option') found.push(node); node.children.forEach(visit); };
    visit(element); return found;
  };
  const setup = (editing?: object) => app(vi.fn()).calendarTaskPicker(tasks, entries, '2026-12-07', editing);

  it.each([{ workItemId: 123, title: tasks[0]!.title }, { title: 'Point équipe' }])(
    'garde les suggestions fermées au focus en édition : %j', (editing) => {
      const picker = setup(editing);
      const initial = picker.input.value;
      picker.input.listeners.focus!();
      expect(picker.input.attributes['aria-expanded']).toBe('false');
      expect(find(picker.element, (el) => el.attributes.role === 'listbox')?.hidden).toBe(true);
      expect(picker.input.attributes['aria-activedescendant']).toBeUndefined();
      expect(picker.input.value).toBe(initial);
      expect(picker.selected()?.id ?? null).toBe(editing.workItemId ?? null);
    },
  );

  it('ouvre explicitement en édition par clic, saisie et clavier, et ferme avec Escape', () => {
    const picker = setup({ workItemId: 123 });
    const list = find(picker.element, (el) => el.attributes.role === 'listbox')!;
    const escape = () => {
      const preventDefault = vi.fn(), stopPropagation = vi.fn();
      picker.input.listeners.keydown!({ key: 'Escape', preventDefault, stopPropagation });
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(stopPropagation).toHaveBeenCalledOnce();
      expect(list.hidden).toBe(true);
      expect(picker.input.attributes['aria-expanded']).toBe('false');
      expect(picker.input.attributes['aria-activedescendant']).toBeUndefined();
    };
    picker.input.listeners.click!();
    expect(list.hidden).toBe(false);
    expect(picker.input.attributes['aria-expanded']).toBe('true');
    expect(picker.selected()?.id).toBe(123);
    escape();
    picker.input.listeners.focus!();
    expect(list.hidden).toBe(true);
    picker.input.listeners.keydown!({ key: 'ArrowDown', preventDefault() {} });
    expect(list.hidden).toBe(false);
    expect(picker.input.attributes['aria-activedescendant']).toBeDefined();
    escape();
    expect(picker.selected()?.id).toBe(123);
    picker.input.value = 'reseau'; picker.input.listeners.input!();
    expect(list.hidden).toBe(false);
    expect(picker.input.attributes['aria-expanded']).toBe('true');
    expect(picker.selected()).toBeNull();
    options(picker.element)[1]!.listeners.click!();
    expect(picker.selected()?.id).toBe(456);
    expect(list.hidden).toBe(true);
    const preventDefault = vi.fn(), stopPropagation = vi.fn();
    picker.input.listeners.keydown!({ key: 'Escape', preventDefault, stopPropagation });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(stopPropagation).not.toHaveBeenCalled();
  });

  it('conserve la découverte au focus en création', () => {
    const picker = setup();
    picker.input.listeners.focus!();
    expect(picker.input.attributes['aria-expanded']).toBe('true');
    expect(find(picker.element, (el) => el.attributes.role === 'listbox')?.hidden).toBe(false);
    expect(options(picker.element)).toHaveLength(tasks.length);
  });

  it('filtre par numéro et par mots sans accents et surligne les correspondances', () => {
    const picker = setup();
    for (const query of ['#123', '123', 'RESEAU securite']) {
      picker.input.value = query; picker.input.listeners.input!();
      const results = options(picker.element);
      expect(results).toHaveLength(2);
      expect(text(results[0]!)).toContain('#123');
      expect(find(results[0]!, (el) => el.tag === 'mark')).toBeDefined();
    }
    picker.input.value = 'reseau inconnu'; picker.input.listeners.input!();
    expect(options(picker.element)).toHaveLength(1);
  });

  it('classe les signaux et conserve les groupes en recherche', () => {
    const picker = setup(); picker.input.listeners.focus!();
    let results = options(picker.element);
    expect(results.map(text)).toEqual([
      expect.stringContaining('#123'), expect.stringContaining('#456'), expect.stringContaining('#789'),
    ]);
    expect(text(results[0]!)).toContain('Dans ta cour · Modifiée cette semaine');
    expect(text(results[1]!)).toContain('Déjà au calendrier');
    picker.input.value = 'reseau'; picker.input.listeners.input!();
    results = options(picker.element);
    expect(text(results[0]!)).toContain('#123');
    expect(text(results[1]!)).toContain('#456');
    expect(text(picker.element)).toContain('Probablement touchées cette semaine');
  });

  it('permet la navigation au clavier, la sélection et la saisie manuelle', () => {
    const picker = setup(); picker.input.listeners.focus!();
    const key = (key: string) => picker.input.listeners.keydown!({ key, preventDefault: () => {} });
    key('ArrowDown'); key('ArrowDown'); key('Enter');
    expect(picker.selected()?.id).toBe(456);
    expect(picker.input.value).toContain('#456');
    expect(text(picker.element)).not.toContain('T\u00e2che Azure s\u00e9lectionn\u00e9e');
    expect(text(picker.element)).not.toContain('Effacer la s\u00e9lection');
    picker.input.value = 'R\u00e9union \u00e9quipe'; picker.input.listeners.input!();
    expect(picker.selected()).toBeNull();
    const manual = options(picker.element).at(-1)!;
    expect(text(manual)).toContain('Utiliser « Réunion équipe » comme saisie manuelle');
    manual.listeners.click!();
    expect(picker.selected()).toBeNull();
    expect(picker.input.value).toBe('Réunion équipe');
    picker.input.value = ''; picker.input.listeners.input!();
    expect(picker.selected()).toBeNull();
  });

  it('ferme les suggestions avec Tab sans intercepter le déplacement du focus', () => {
    const picker = setup({ workItemId: 123 });
    picker.input.listeners.focus!();
    picker.input.listeners.keydown!({ key: 'ArrowDown', preventDefault() {} });
    expect(picker.input.attributes['aria-activedescendant']).toBeDefined();
    const preventDefault = vi.fn();
    picker.input.listeners.keydown!({ key: 'Tab', preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(picker.input.attributes['aria-expanded']).toBe('false');
    expect(picker.input.attributes['aria-activedescendant']).toBeUndefined();
    expect(find(picker.element, (el) => el.attributes.role === 'listbox')?.hidden).toBe(true);
    expect(picker.selected()?.id).toBe(123);
  });

  it('conserve les charges utiles lors de l’ajout Azure et de la modification manuelle', async () => {
    const calendar = { range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-06' },
      entries: [{ id: 'm', date: '2026-12-01', title: 'Manuel initial' }] };
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => init?.method === 'POST' || init?.method === 'PUT'
      ? response({}) : response(String(input).endsWith('/api/calendar') ? calendar : dashboard));
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, workItems: tasks };
    await ui.openCalendar();
    namedButton(ui.root, 'Ajouter une tâche').listeners.click!();
    const input = find(ui.root, (el) => el.attributes.id === 'calendar-task')!;
    input.value = '123'; input.listeners.input!();
    input.listeners.keydown!({ key: 'ArrowDown', preventDefault: () => {} });
    input.listeners.keydown!({ key: 'Enter', preventDefault: () => {} });
    await find(ui.root, (el) => el.tag === 'form')!.listeners.submit!({ preventDefault: () => {} });
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(String(post[1]?.body))).toEqual({ date: '2026-12-06', title: tasks[0]!.title, workItemId: 123, url: tasks[0]!.url });
    namedButton(ui.root, 'Modifier').listeners.click!();
    const manual = find(ui.root, (el) => el.attributes.id === 'calendar-task')!;
    expect(manual.value).toBe('Manuel initial');
    manual.value = 'Manuel modifié'; manual.listeners.input!();
    await find(ui.root, (el) => el.tag === 'form')!.listeners.submit!({ preventDefault: () => {} });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(String(put[1]?.body))).toEqual({ date: '2026-12-01', title: 'Manuel modifié' });
  });
  it('préremplit les entrées Azure et manuelles', () => {
    const azure = setup({ workItemId: 123, title: 'Ancien titre' });
    expect(azure.selected()?.id).toBe(123);
    expect(azure.input.value).toContain('Révision sécurité réseau');
    const manual = setup({ title: 'Point équipe' });
    expect(manual.selected()).toBeNull();
    expect(manual.input.value).toBe('Point équipe');
  });
  it('ouvre et ferme la modale avec retour du focus', async () => {
    const calendar = { range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-06' }, entries: [] };
    const ui = app(vi.fn<typeof fetch>().mockResolvedValue(response(calendar)));
    await ui.openCalendar();
    const trigger = namedButton(ui.root, 'Ajouter une t\u00e2che');
    trigger.listeners.click!();
    const dialog = find(ui.root, (el) => el.className === 'calendar-dialog')!;
    expect(dialog.open).toBe(true);
    expect(Element.activeElement?.attributes.id).toBe('calendar-task');
    dialog.listeners.cancel!({ preventDefault() {} });
    expect(dialog.open).toBe(false);
    expect(Element.activeElement).toBe(trigger);
    trigger.listeners.click!();
    namedButton(ui.root, 'Annuler').listeners.click!();
    expect(Element.activeElement).toBe(trigger);
    expect(find(ui.root, (el) => el.className === 'calendar-dialog')).toBeUndefined();
  });

  it('retire les champs Azure si le texte de la t\u00e2che li\u00e9e est modifi\u00e9', async () => {
    const calendar = { range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-06' },
      entries: [{ id: 'a', date: '2026-12-01', title: tasks[0]!.title, workItemId: 123, url: tasks[0]!.url }] };
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => init?.method === 'PUT' ? response({}) : response(calendar));
    const ui = app(fetchMock); ui.state.azure = { ...dashboard, workItems: tasks };
    await ui.openCalendar();
    namedButton(ui.root, 'Modifier').listeners.click!();
    const dialog = find(ui.root, (el) => el.className === 'calendar-dialog')!;
    expect(text(dialog)).not.toContain('T\u00e2che Azure s\u00e9lectionn\u00e9e');
    expect(text(dialog)).not.toContain('Effacer la s\u00e9lection');
    const input = find(dialog, (el) => el.attributes.id === 'calendar-task')!;
    expect(input.value).toBe('#123 \u2014 R\u00e9vision s\u00e9curit\u00e9 r\u00e9seau');
    input.value = 'T\u00e2che modifi\u00e9e'; input.listeners.input!();
    await find(dialog, (el) => el.tag === 'form')!.listeners.submit!({ preventDefault() {} });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(String(put[1]?.body))).toEqual({ date: '2026-12-01', title: 'T\u00e2che modifi\u00e9e' });
  });

  it.each([true, false])('conserve la tâche lorsque seule la durée change (Azure : %s)', async (azure) => {
    const task = azure ? { title: tasks[0]!.title, workItemId: 123, url: tasks[0]!.url } : { title: 'Point équipe' };
    const calendar = { range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-06' },
      entries: [{ id: 'a', date: '2026-12-01', ...task, hours: 2.5 }] };
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => init?.method === 'PUT' ? response({}) : response(calendar));
    const ui = app(fetchMock); ui.state.azure = { ...dashboard, workItems: tasks }; await ui.openCalendar();
    namedButton(ui.root, 'Modifier').listeners.click!();
    const dialog = find(ui.root, (el) => el.className === 'calendar-dialog')!;
    const input = find(dialog, (el) => el.attributes.id === 'calendar-task')!;
    input.listeners.focus!();
    expect(input.attributes['aria-expanded']).toBe('false');
    expect(find(dialog, (el) => el.attributes.role === 'listbox')?.hidden).toBe(true);
    expect(find(dialog, (el) => el.attributes.id === 'calendar-date')!.value).toBe('2026-12-01');
    expect(find(dialog, (el) => el.attributes.id === 'calendar-hours')!.value).toBe('2.5');
    find(dialog, (el) => el.attributes.id === 'calendar-hours')!.value = '3';
    await find(dialog, (el) => el.tag === 'form')!.listeners.submit!({ preventDefault() {} });
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(String(put[1]?.body))).toEqual({ date: '2026-12-01', ...task, hours: 3 });
  });

  it('garde le titre long, la date et les heures après un échec et permet de réessayer', async () => {
    const title = 'Orchestrateur — Vérification des documents et des paramètres '.repeat(5);
    const calendar = { range: { start: '2026-11-23', currentWeek: '2026-11-30', today: '2026-12-06' },
      entries: [{ id: 'a', date: '2026-12-01', title, workItemId: 123, url: tasks[0]!.url, hours: 2.5 }] };
    let attempts = 0;
    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => init?.method === 'PUT'
      ? ++attempts === 1 ? response({ error: 'Enregistrement indisponible. Réessaie.' }, 503) : response({})
      : response(calendar));
    const ui = app(fetchMock);
    // Sans données Azure, le formulaire réintègre la tâche de l'entrée existante.
    await ui.openCalendar();
    const opener = namedButton(ui.root, 'Modifier');
    opener.listeners.click!();
    const dialog = find(ui.root, (el) => el.className === 'calendar-dialog')!;
    const input = find(dialog, (el) => el.attributes.id === 'calendar-task')!;
    const date = find(dialog, (el) => el.attributes.id === 'calendar-date')!;
    const hours = find(dialog, (el) => el.attributes.id === 'calendar-hours')!;
    expect(input.value).toBe(`#123 — ${title}`);
    expect(date.attributes).toMatchObject({ min: '2026-11-23', max: '2026-12-06' });
    date.value = '2026-12-02'; hours.value = '3.75';
    const form = find(dialog, (el) => el.tag === 'form')!;
    await form.listeners.submit!({ preventDefault() {} });
    expect(dialog.open).toBe(true);
    expect(find(dialog, (el) => el.attributes.role === 'alert')?.textContent).toContain('Réessaie');
    expect(namedButton(dialog, 'Enregistrer les modifications').disabled).toBe(false);
    expect(input.value).toBe(`#123 — ${title}`);
    expect(date.value).toBe('2026-12-02');
    expect(hours.value).toBe('3.75');
    await form.listeners.submit!({ preventDefault() {} });
    const saves = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
    expect(saves).toHaveLength(2);
    for (const [url, init] of saves) {
      expect(url).toBe('/api/calendar/a');
      expect(JSON.parse(String(init?.body))).toEqual({
        date: '2026-12-02', title, workItemId: 123, url: tasks[0]!.url, hours: 3.75,
      });
    }
    expect(dialog.open).toBe(false);
  });

  it('ne ferme le fond que lorsque le formulaire est intact', async () => {
    const calendar = { range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-06' }, entries: [] };
    const ui = app(vi.fn<typeof fetch>().mockResolvedValue(response(calendar))); await ui.openCalendar();
    const trigger = namedButton(ui.root, 'Ajouter une t\u00e2che'); trigger.listeners.click!();
    let dialog = find(ui.root, (el) => el.className === 'calendar-dialog')!;
    Object.assign(dialog, { getBoundingClientRect: () => ({ left: 10, top: 10, right: 100, bottom: 100 }) });
    const input = find(dialog, (el) => el.attributes.id === 'calendar-task')!;
    input.value = 'brouillon'; input.listeners.input!();
    dialog.listeners.click!({ target: dialog, clientX: 0, clientY: 0 } as never);
    expect(dialog.open).toBe(true);
    namedButton(dialog, 'Annuler').listeners.click!(); trigger.listeners.click!();
    dialog = find(ui.root, (el) => el.className === 'calendar-dialog')!;
    Object.assign(dialog, { getBoundingClientRect: () => ({ left: 10, top: 10, right: 100, bottom: 100 }) });
    dialog.listeners.click!({ target: dialog, clientX: 0, clientY: 0 } as never);
    expect(dialog.open).toBe(false); expect(Element.activeElement).toBe(trigger);
  });

});

describe('aide et avis', () => {
  const topic = (root: Element, title: string) => find(root, (element) => element.className === 'help-topic'
    && element.children[0]?.children[0]?.textContent === title)!;
  const helpButton = (root: Element) => find(root, (element) => element.tag === 'button'
    && (element.attributes['aria-label']?.startsWith('Aide et avis') ?? false))!;
  const helpDot = (root: Element) => find(helpButton(root), (element) => element.className === 'help-nav-dot')!;

  it('affiche le point dans la navigation jusqu’à la consultation de toutes les nouveautés', () => {
    const storage = new Map<string, string>();
    const ui = app(vi.fn(), new Map(), storage);
    ui.renderOverview({ refresh: false });
    expect(helpDot(ui.root).hidden).toBe(false);
    expect(helpButton(ui.root).attributes['aria-label']).toContain('nouveautés à consulter');
    ui.navigate('help');
    for (const [index, title] of ['Créer une sous-tâche et suivre les heures', 'Investiguer un bug', 'Vérifier un déploiement', 'Organiser mon calendrier'].entries()) {
      const entry = topic(ui.root, title);
      entry.open = true;
      entry.listeners.toggle!();
      expect(helpDot(ui.root).hidden).toBe(index === 3);
    }
    expect(helpButton(ui.root).attributes['aria-label']).toBe('Aide et avis');
    ui.renderOverview({ refresh: false });
    expect(helpDot(ui.root).hidden).toBe(true);
    const restored = app(vi.fn(), new Map(), storage);
    restored.renderOverview({ refresh: false });
    expect(helpDot(restored.root).hidden).toBe(true);
    storage.delete('nexus-fondftq:help-feature:deployment:2026-12-09');
    restored.renderOverview({ refresh: false });
    expect(helpDot(restored.root).hidden).toBe(false);
  });

  it('met en vedette les trois fonctions et mémorise uniquement celles consultées', () => {
    const storage = new Map<string, string>([['nexus-fondftq:help-feature:calendar:ancienne', 'seen']]);
    const ui = app(vi.fn(), new Map(), storage);
    ui.navigate('help');
    const titles = ['Créer une sous-tâche et suivre les heures', 'Vérifier un déploiement', 'Organiser mon calendrier'];
    for (const title of titles) {
      expect(find(topic(ui.root, title), (element) => element.className === 'help-feature-star')).toBeDefined();
      expect(find(topic(ui.root, title), (element) => element.className === 'help-feature-new')?.hidden).toBe(false);
    }
    expect(find(topic(ui.root, 'Lire une analyse'), (element) => element.className === 'help-feature-star')).toBeUndefined();
    const calendar = topic(ui.root, 'Organiser mon calendrier');
    calendar.open = true;
    calendar.listeners.toggle!();
    expect(find(calendar, (element) => element.className === 'help-feature-new')?.hidden).toBe(true);
    const restored = app(vi.fn(), new Map(), storage);
    restored.navigate('help');
    expect(find(topic(restored.root, 'Organiser mon calendrier'), (element) => element.className === 'help-feature-new')?.hidden).toBe(true);
    expect(find(topic(restored.root, 'Organiser mon calendrier'), (element) => element.className === 'help-feature-star')).toBeDefined();
    expect(find(topic(restored.root, 'Vérifier un déploiement'), (element) => element.className === 'help-feature-new')?.hidden).toBe(false);
  });

  it('signale un stockage indisponible sans masquer la nouveauté', () => {
    const storage = new Map([
      ['nexus-fondftq:help-feature:subtasks-hours:2026-12-09', 'seen'],
      ['nexus-fondftq:help-feature:calendar:2026-12-09', 'seen'],
    ]);
    const ui = app(vi.fn(), new Map(), storage, { setLocalStorage: () => { throw new Error('stockage refusé'); } });
    ui.navigate('help');
    const deployment = topic(ui.root, 'Vérifier un déploiement');
    deployment.open = true;
    deployment.listeners.toggle!();
    expect(find(deployment, (element) => element.className === 'help-feature-new')?.hidden).toBe(false);
    expect(helpDot(ui.root).hidden).toBe(false);
    expect(find(ui.root, (element) => element.textContent.includes('Impossible de mémoriser la consultation : stockage refusé'))?.hidden).toBe(false);
  });

  it('signale une consultation enregistrée invalide sans masquer la nouveauté', () => {
    const storage = new Map([['nexus-fondftq:help-feature:deployment:2026-12-09', 'invalide']]);
    const ui = app(vi.fn(), new Map(), storage);
    ui.navigate('help');
    expect(find(topic(ui.root, 'Vérifier un déploiement'), (element) => element.className === 'help-feature-new')?.hidden).toBe(false);
    expect(find(ui.root, (element) => element.textContent.includes('Suivi des nouveautés indisponible'))?.hidden).toBe(false);
  });

  it('ouvre le guide depuis la navigation sans demander de données Azure', () => {
    const fetchMock = vi.fn<typeof fetch>();
    const ui = app(fetchMock);
    ui.navigate('help');
    expect(ui.state.activeNav).toBe('help');
    expect(helpButton(ui.root)).toBeDefined();
    const work = topic(ui.root, 'Retrouver mon travail et mes pull requests');
    expect(work).toBeDefined();
    expect(find(work, (element) => element.tag === 'li' && (element.children[0]?.textContent.includes('Copier la demande de revue') ?? false))).toBeDefined();
    expect(find(work, (element) => element.tag === 'li' && (element.children[0]?.textContent.includes('Dans Éléments de travail') ?? false))).toBeDefined();
    for (const removed of ['Dépôts et type technique', 'Préparer le développement avec Copilot', 'Confidentialité et dépannage', 'Consulter les pull requests']) {
      expect(find(ui.root, (element) => element.tag === 'summary' && element.children[0]?.textContent === removed)).toBeUndefined();
    }
    expect(find(ui.root, (element) => element.tag === 'summary' && element.children[0]?.textContent === 'Vérifier un déploiement')).toBeDefined();
    expect(find(ui.root, (element) => element.attributes.href === 'https://github.com/AlphaBryan/nexusfondftq/issues/new')).toBeDefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enregistre et restaure le brouillon uniquement à la demande puis le copie sans envoi', async () => {
    const storage = new Map<string, string>();
    const writeClipboard = vi.fn(async (_text: string) => {});
    const fetchMock = vi.fn<typeof fetch>();
    const ui = app(fetchMock, new Map(), storage, { writeClipboard, confirm: () => true });
    ui.navigate('help');
    const kind = find(ui.root, (element) => element.attributes.id === 'help-feedback-kind')!;
    const message = find(ui.root, (element) => element.attributes.id === 'help-feedback-message')!;
    kind.value = 'avis';
    message.value = 'Retour de démonstration';
    expect(storage.has('nexus-fondftq:help-feedback-draft')).toBe(false);
    namedButton(ui.root, 'Enregistrer le brouillon').listeners.click!();
    expect(JSON.parse(storage.get('nexus-fondftq:help-feedback-draft')!)).toEqual({ kind: 'avis', message: 'Retour de démonstration' });
    const restored = app(fetchMock, new Map(), storage, { writeClipboard, confirm: () => true });
    restored.navigate('help');
    expect(find(restored.root, (element) => element.attributes.id === 'help-feedback-message')!.value).toBe('Retour de démonstration');
    await namedButton(restored.root, 'Copier le message').listeners.click!();
    expect(writeClipboard).toHaveBeenCalledWith('Avis sur Dragon Board\n\nRetour de démonstration');
    expect(fetchMock).not.toHaveBeenCalled();
    namedButton(restored.root, 'Effacer le brouillon').listeners.click!();
    expect(storage.has('nexus-fondftq:help-feedback-draft')).toBe(false);
    expect(find(restored.root, (element) => element.attributes.id === 'help-feedback-message')!.value).toBe('');
  });

  it('propose une copie manuelle si le presse-papiers est refusé', async () => {
    const ui = app(vi.fn(), new Map(), new Map(), { writeClipboard: async () => { throw new Error('refusé'); } });
    ui.navigate('help');
    find(ui.root, (element) => element.attributes.id === 'help-feedback-message')!.value = 'Mon idée';
    await namedButton(ui.root, 'Copier le message').listeners.click!();
    const manual = find(ui.root, (element) => element.attributes['aria-label'] === 'Message à copier manuellement')!;
    expect(manual.hidden).toBe(false);
    expect(manual.value).toBe('Suggestion de fonctionnalité\n\nMon idée');
    expect(find(ui.root, (element) => element.textContent.includes('Copie impossible : refusé'))).toBeDefined();
  });
});

describe('déploiement des PR sans navigation', () => {
  const pr = { id: 9, title: 'PR à vérifier', repository: 'Repo', project: 'Projet' };
  const running = { id: 'job-9', status: 'running', environment: 'TI', output: '', html: '', log: [] };
  const modal = (ui: ReturnType<typeof app>) => find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
  const submit = (ui: ReturnType<typeof app>) => find(ui.root, (el) => el.className === 'deployment-environment-form')!.listeners.submit!();

  it('ferme le choix de cible avant la réponse et poursuit le suivi hors de la vue PR sans double lancement', async () => {
    const started = deferred<Response>();
    let poll = () => {};
    let job: object | null = null;
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input).endsWith('/pullrequests/9/deploiement')) {
        return options?.method === 'POST' ? started.promise : response({ job });
      }
      return response({ counts: {}, job: null });
    });
    const ui = app(fetchMock, new Map(), new Map(), { setInterval: (callback) => { poll = callback; return 1; } });
    ui.state.activeNav = 'pullrequests';
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, accountKey: 'compte-a' };
    ui.openDeployment('pullrequests', pr);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Vérifier le déploiement').disabled).toBe(false));
    const selector = find(ui.root, (el) => el.getAttribute('aria-label') === 'Environnement de déploiement')!;
    const original = modal(ui);
    submit(ui);
    expect(original.open).toBe(true);
    expect(find(original, (el) => el.textContent.includes('Choisis TI'))).toBeDefined();
    selector.value = 'TI';
    const form = find(original, (el) => el.tag === 'form')!;
    submit(ui);
    expect(original.open).toBe(false);
    form.listeners.submit!();
    expect(ui.state.activeNav).toBe('pullrequests');
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
    job = running;
    started.resolve(response({ job }));
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Vérification en cours.')).toBeDefined());
    ui.navigate('help');
    job = { ...running, status: 'completed', deploymentVerdict: 'unknown', html: '<p>Preuve indisponible</p>' };
    poll();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Vérification terminée.')).toBeDefined());
    await namedButton(ui.root, 'Voir le suivi').listeners.click!();
    expect(ui.state.activeNav).toBe('help');
    expect(namedButton(modal(ui), 'Relancer la vérification')).toBeDefined();
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it('notifie une permission une seule fois, laisse décider plus tard et transmet le consentement exact', async () => {
    let poll = () => {};
    let job: object = { ...running, permission: { id: 'permission-1', details: 'Lecture du document', sessionScope: 'read' } };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/permission')) { job = running; return response({ job }); }
      return response({ job });
    });
    const ui = app(fetchMock, new Map(), new Map(), { setInterval: (callback) => { poll = callback; return 1; } });
    ui.state.azure = { accountKey: 'compte-a' };
    ui.state.azureConnectionRevision = 'revision';
    ui.openDeployment('pullrequests', pr);
    await vi.waitFor(() => expect(namedButton(modal(ui), 'Autoriser cette lecture pour ce traitement')).toBeDefined());
    const permissionModal = modal(ui);
    const firstButton = namedButton(permissionModal, 'Autoriser une fois');
    await poll();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(namedButton(modal(ui), 'Autoriser une fois')).toBe(firstButton);
    namedButton(permissionModal, 'Décider plus tard').listeners.click!();
    await poll();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(modal(ui)).toBeUndefined();
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    namedButton(ui.root, 'Répondre à la demande').listeners.click!();
    await namedButton(modal(ui), 'Autoriser cette lecture pour ce traitement').listeners.click!();
    const permission = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/permission'))!;
    expect(JSON.parse(String(permission[1]?.body))).toEqual({ id: 'permission-1', allowed: true, remember: true });
    expect(modal(ui)).toBeUndefined();
    expect(find(ui.root, (el) => el.textContent === 'Copilot attend ton autorisation.')).toBeUndefined();
    expect(find(ui.root, (el) => el.textContent === 'Vérification en cours.')).toBeDefined();
  });

  it('affiche un refus de réponse et permet de refuser sans mémoriser une permission sensible', async () => {
    let fail = true;
    const job = { ...running, permission: { id: 'sensitive', details: 'Action à examiner' } };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/permission')) {
        if (fail) { fail = false; return response({ error: 'Réponse non enregistrée' }, 502); }
        return response({ job: running });
      }
      return response({ job });
    });
    const ui = app(fetchMock);
    ui.state.azure = { accountKey: 'compte-a' };
    ui.openDeployment('pullrequests', pr);
    await vi.waitFor(() => expect(namedButton(modal(ui), 'Refuser')).toBeDefined());
    expect(find(modal(ui), (el) => el.tag === 'button' && el.children.some((c) => c.textContent.includes('pour ce traitement')))).toBeUndefined();
    await namedButton(modal(ui), 'Refuser').listeners.click!();
    expect(find(modal(ui), (el) => el.getAttribute('role') === 'alert' && el.textContent === 'Réponse non enregistrée')).toBeDefined();
    await namedButton(modal(ui), 'Refuser').listeners.click!();
    const posts = fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/permission'));
    expect(posts).toHaveLength(2);
    for (const [, options] of posts) expect(JSON.parse(String(options?.body))).toEqual({ id: 'sensitive', allowed: false });
    expect(modal(ui)).toBeUndefined();
  });

  it('ne remplace pas une autre modale et supprime les demandes obsolètes au changement de compte', async () => {
    let poll = () => {};
    let job: object = running;
    const ui = app(async () => response({ job }), new Map(), new Map(), { setInterval: (callback) => { poll = callback; return 1; } });
    ui.state.azure = { accountKey: 'compte-a' };
    ui.state.azureConnectionRevision = 'rev-a';
    ui.openDeployment('pullrequests', pr);
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Vérification en cours.')).toBeDefined());
    namedButton(modal(ui), 'Fermer').listeners.click!();
    const other = new Element('dialog');
    ui.root.appendChild(other);
    other.showModal();
    job = { ...running, permission: { id: 'pending', details: 'Demande' } };
    poll();
    await vi.waitFor(() => expect(namedButton(ui.root, 'Répondre à la demande')).toBeDefined());
    expect(modal(ui)).toBe(other);
    ui.state.azureConnectionRevision = 'rev-b';
    ui.state.azure = { accountKey: 'compte-b' };
    poll();
    await Promise.resolve();
    expect(find(ui.root, (el) => el.className.split(' ').includes('deployment-notification'))).toBeUndefined();
    expect(find(ui.root, (el) => el.className.includes('deployment-dialog'))).toBeUndefined();
    expect(other.open).toBe(true);
  });
});

describe('navigation du tableau de bord', () => {
  it('affiche le dernier verdict des PR terminées et permet de consulter ou relancer la vérification', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/history')) return response({
        azureConnectionRevision: 'revision', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
        pullRequests: [10, 11, 12, 13].map((id) => ({
          id, title: `PR ${id}`, status: 'completed', creationDate: '2026-12-01T12:00:00Z',
          project: 'Projet', repository: 'Repo', url: `https://example.com/${id}`,
        })),
      });
      if (String(input).includes('/copilot/deployments')) return response({
        azureConnectionRevision: 'revision', deployments: {
          10: { status: 'completed', environment: 'TI', verdict: 'deployed', finishedAt: '2026-12-02T12:00:00Z' },
          11: { status: 'completed', environment: 'TI MIG', verdict: 'not_deployed', finishedAt: '2026-12-02T12:00:00Z' },
          12: { status: 'completed', environment: 'TI', verdict: 'unknown', finishedAt: '2026-12-02T12:00:00Z' },
          13: null,
        },
      });
      return response({ job: null });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, workItems: [], accountKey: 'compte-a' };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    const buttonFor = (id: number) => find(ui.root, (element) => element.attributes['aria-label'] === `Vérifier le déploiement de la PR !${id}`)!;
    const statusFor = (id: number) => {
      const history = find(ui.root, (element) => element.className === 'pr-history')!;
      const row = find(history, (element) => element.className === 'strip' && !!find(element, (child) => child.textContent === `!${id}`))!;
      return find(row, (element) => element.className.startsWith('deployment-status'))!;
    };
    await vi.waitFor(() => expect(statusFor(10).textContent).toBe('Déployé'));
    expect(statusFor(10).className).toContain('deployed');
    expect(buttonFor(10).className).toBe('deployment-icon deployed');
    const date = find(statusFor(10), (element) => element.tag === 'small')?.children[0]?.textContent;
    expect(date).toContain('2026');
    expect(date).not.toContain('TI');
    expect(statusFor(11).textContent).toBe('Non déployé');
    expect(statusFor(12).textContent).toBe('À confirmer');
    expect(buttonFor(12).className).toBe('deployment-icon');
    expect(statusFor(13).textContent).toBe('À vérifier');
    expect(find(ui.root, (element) => element.className === 'deployment-recheck')).toBeUndefined();
    buttonFor(10).listeners.click!();
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Environnement de déploiement')).toBeDefined();
  });

  it('signale une erreur de chargement des statuts sans bloquer la vérification', async () => {
    const ui = app(async (input) => String(input).endsWith('/history')
      ? response({ azureConnectionRevision: 'revision', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
        pullRequests: [{ id: 1, title: 'PR', status: 'completed', creationDate: '2026-12-01T12:00:00Z', project: 'Projet', repository: 'Repo', url: 'https://example.com' }] })
      : String(input).includes('/copilot/deployments') ? response({ error: 'Lecture impossible' }, 502) : response({ job: null }));
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, accountKey: 'compte-a', contextParents: [] };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Statut indisponible')).toBeDefined());
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !1')?.disabled).toBe(false);
  });

  it('ignore les résultats des statuts reçus après un changement de compte', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/history')
      ? response({ azureConnectionRevision: 'ancienne', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
        pullRequests: [{ id: 1, title: 'PR', status: 'completed', creationDate: '2026-12-01T12:00:00Z', project: 'Projet', repository: 'Repo', url: 'https://example.com' }] })
      : String(input).includes('/copilot/deployments') ? pending.promise : response({ job: null }));
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'ancienne';
    ui.state.azure = { ...dashboard, accountKey: 'compte-a', contextParents: [] };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/copilot/deployments'))).toBe(true);
    ui.state.azureConnectionRevision = 'nouvelle';
    ui.state.azure = { ...dashboard, accountKey: 'compte-b', contextParents: [] };
    pending.resolve(response({ azureConnectionRevision: 'ancienne', deployments: { 1: { status: 'completed', verdict: 'deployed', environment: 'TI' } } }));
    await Promise.resolve();
    await Promise.resolve();
    expect(find(ui.root, (element) => element.className === 'deployment-status deployed')).toBeUndefined();
  });

  it('présélectionne le dernier environnement pour faciliter une nouvelle vérification', async () => {
    const ui = app(async (input) => String(input).endsWith('/history')
      ? response({ azureConnectionRevision: 'revision', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
        pullRequests: [{ id: 1, title: 'PR', status: 'completed', creationDate: '2026-12-01T12:00:00Z', project: 'Projet', repository: 'Repo', url: 'https://example.com' }] })
      : String(input).includes('/deploiement')
      ? response({ job: { status: 'completed', environment: 'TI MIG', output: '', html: '', log: [] } })
      : response({ job: null, azureConnectionRevision: 'revision', deployments: { 1: null } }));
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, accountKey: 'compte-a', contextParents: [] };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    find(ui.root, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !1')!.listeners.click!();
    const environment = find(ui.root, (element) => element.attributes['aria-label'] === 'Environnement de déploiement')!;
    await vi.waitFor(() => expect(environment.value).toBe('TI MIG'));
  });

  it('retire la colonne projet des tâches de l’Overview sans supposer un projet unique', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, contextParents: [], workItems: [
      { ...dashboard.workItems[0]!, project: 'Projet A' },
      { ...dashboard.workItems[0]!, id: 2, project: 'Projet B' },
    ] };
    ui.renderOverview({ refresh: false });
    const section = find(ui.root, (element) => element.className === 'work-items-overview')!;
    expect(find(section, (element) => element.className === 'c-project')).toBeUndefined();
    expect(find(section, (element) => element.className === 'c-state')).toBeDefined();
    expect(find(section, (element) => element.attributes['aria-label']?.startsWith('Analyse de #2') ?? false)).toBeDefined();
  });

  it('affiche le créateur de chaque élément dans la colonne analyste, sans l’ajouter à l’Overview', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, contextParents: [
      { ...dashboard.workItems[0]!, id: 10, type: 'User Story', createdBy: 'Analyste parent' },
    ], workItems: [
      { ...dashboard.workItems[0]!, id: 1, type: 'Task', parentId: 10, createdBy: 'Créateur sous-tâche' },
      { ...dashboard.workItems[0]!, id: 2, type: 'Bug' },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    const section = find(ui.root, (element) => element.className === 'work-items-repositories')!;
    const cells = (node: Element): Element[] => [
      ...(node.className === 'c-analyst' ? [node] : []), ...node.children.flatMap(cells),
    ];
    expect(cells(section).map((cell) => cell.children[0]?.textContent)).toEqual([
      'Analyste (créateur)', 'Analyste parent', 'Créateur sous-tâche', 'Indisponible',
    ]);
    ui.renderOverview({ refresh: false });
    expect(find(ui.root, (element) => element.className === 'c-analyst')).toBeUndefined();
  });

  it('place les PR actives sous les tâches et les raccourcis sous les révisions sur l’Overview', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, pullRequests: [
      { id: 2, title: 'À réviser', project: 'Test', repository: 'Repo', url: 'https://example.com', commentCount: 0, reviewRequested: true, createdByMe: false },
    ] };
    ui.renderOverview({ refresh: false });
    const sections = find(ui.root, (element) => element.className === 'sections overview-dashboard-sections')!;
    expect(sections.children).toHaveLength(2);
    expect(sections.children[0]?.children.map((child) => child.className)).toEqual(['work-items-overview', 'pr-active']);
    expect(sections.children[1]?.children.map((child) => child.className)).toEqual(['pr-active pr-review-requests', 'overview-tools']);

    ui.state.azure = { ...dashboard, pullRequests: [] };
    ui.renderOverview({ refresh: false });
    const emptySections = find(ui.root, (element) => element.className === 'sections overview-dashboard-sections')!;
    expect(emptySections.children[0]?.children.map((child) => child.className)).toEqual(['work-items-overview', 'pr-active']);
    expect(emptySections.children[1]?.children.map((child) => child.className)).toEqual(['overview-tools']);
  });

  it('affiche la marche à suivre après un refus de connexion Azure DevOps', async () => {
    const ui = app(async () => response({
      error: 'Azure DevOps : erreur HTTP 401. Ouvre l’onglet Connexions et reconnecte-toi à Azure DevOps.',
    }, 502));
    ui.renderOverview();
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.className === 'error'
      && element.children.some((child) => child.textContent.includes('Ouvre l’onglet Connexions et reconnecte-toi à Azure DevOps.')))).toBeDefined();
  });

  it('propose la vérification du déploiement depuis une PR terminée avec la cible choisie', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input).includes('/copilot/')) return response({
        job: options?.method === 'POST' ? { status: 'running', environment: 'TI MIG', output: '', html: '', log: [] } : null,
      });
      if (String(input).endsWith('/history')) return response({
        azureConnectionRevision: 'revision', startDate: '2026-11-19', endDate: '2026-12-02', errors: [],
        pullRequests: [{ id: 9, title: 'PR terminée', project: 'Projet', repository: 'Repo', status: 'completed',
          creationDate: '2026-12-01T12:00:00Z', url: 'https://fstq.visualstudio.com/Projet/_git/Repo/pullrequest/9' }],
      });
      return response({ sources: [], wikis: [], warnings: [] });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'revision';
    await ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Vérification du déploiement')).toBeUndefined();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/workitems/1/deploiement'))).toBe(false);

    ui.state.azure = { ...dashboard, pullRequests: [{ id: 8, title: 'PR', project: 'Projet', repository: 'Repo',
      url: 'https://fstq.visualstudio.com/Projet/_git/Repo/pullrequest/8', commentCount: 0 }] };
    ui.renderOverview({ refresh: false });
    expect(namedButton(ui.root, 'Copier la demande de revue')).toBeDefined();
    expect(namedButton(ui.root, 'Vérifier le déploiement')).toBeUndefined();
    expect(find(find(ui.root, (element) => element.className === 'pr-active')!, (element) => element.className === 'c-state')).toBeUndefined();
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    expect(namedButton(ui.root, 'Copier la demande de revue')).toBeDefined();
    expect(find(find(ui.root, (element) => element.className === 'pr-active')!, (element) => element.className === 'c-state')).toBeUndefined();
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !8')).toBeUndefined();
    await ui.refreshPullRequestHistory();
    const prAction = find(ui.root, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !9')!;
    expect(prAction).toBeDefined();
    prAction.listeners.click!();
    await vi.waitFor(() => expect(namedButton(ui.root, 'Vérifier le déploiement').disabled).toBe(false));
    find(ui.root, (element) => element.tag === 'form' && element.className === 'deployment-environment-form')!.listeners.submit!();
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    const prSelector = find(ui.root, (element) => element.attributes['aria-label'] === 'Environnement de déploiement')!;
    prSelector.value = 'TI';
    find(ui.root, (element) => element.tag === 'form' && element.className === 'deployment-environment-form')!.listeners.submit!();
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([input, options]) => String(input).endsWith('/pullrequests/9/deploiement') && options?.method === 'POST')).toBe(true));
    const prCall = fetchMock.mock.calls.find(([input, options]) => String(input).endsWith('/pullrequests/9/deploiement') && options?.method === 'POST')!;
    expect(JSON.parse(String(prCall[1]?.body))).toEqual({ environment: 'TI', azureConnectionRevision: 'revision' });
  });

  it('ne propose pas le déploiement dans les lignes de tâches ou de sous-tâches', () => {
    const fetchMock = vi.fn<typeof fetch>(async () => response({ estimates: {}, azureConnectionRevision: 'revision' }));
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, contextParents: [], workItems: [
      { ...dashboard.workItems[0]!, type: 'User Story' },
      { ...dashboard.workItems[0]!, id: 2, type: 'Task', parentId: 1 },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    expect(find(ui.root, (element) => element.className === 'deployment-control')).toBeUndefined();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('/copilot/deployments'))).toBe(false);
  });

  it('propose la création sous le parent et transmet le titre et l’assignation choisis', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/subtasks')) return response({
        azureConnectionRevision: 'revision', subtask: { id: 101, url: 'https://fstq.visualstudio.com/Test/_workitems/edit/101' },
      });
      if (String(input).includes('/copilot/')) return response({ estimates: {}, azureConnectionRevision: 'revision' });
      return response({ status: 'idle', items: {}, warnings: [], azureConnectionRevision: 'revision' });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [], workItems: [
      { ...dashboard.workItems[0]!, type: 'User Story' },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    const open = namedButton(ui.root, 'Ajouter une sous-tâche');
    expect(open.attributes['aria-label']).toBe('Créer une sous-tâche pour #1');
    open.listeners.click!();
    const dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    const input = find(dialog, (element) => element.attributes['aria-label'] === 'Titre de la sous-tâche')!;
    const submit = namedButton(dialog, 'Créer la sous-tâche');
    await submit.listeners.click!();
    expect(find(dialog, (element) => element.textContent === 'Saisis un titre.')).toBeDefined();
    input.value = 'Écrire les tests';
    const estimate = find(dialog, (element) => element.attributes.id === 'subtask-estimate-1')!;
    const assigned = find(dialog, (element) => element.tag === 'input' && element.attributes.type === 'checkbox')!;
    expect(assigned.checked).toBe(true);
    assigned.checked = false;
    estimate.value = '-1';
    await submit.listeners.click!();
    expect(find(dialog, (element) => element.textContent.includes('Entre un nombre positif ou zéro'))).toBeDefined();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/subtasks'))).toHaveLength(0);
    estimate.value = '2,5';
    await submit.listeners.click!();
    const request = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/subtasks'))!;
    expect(JSON.parse(String(request[1]?.body))).toEqual({ title: 'Écrire les tests', assignToMe: false, originalEstimate: 2.5, azureConnectionRevision: 'revision' });
    expect(find(dialog, (element) => element.tag === 'a' && element.children.some((child) => child.textContent === '#101'))).toBeDefined();
    expect(submit.hidden).toBe(true);
  });

  it('évite un double clic et prévient si l’assignation n’est pas confirmée', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/subtasks')) return pending.promise;
      if (String(input).includes('/copilot/')) return response({ estimates: {}, azureConnectionRevision: 'revision' });
      return response({ status: 'idle', items: {}, warnings: [], azureConnectionRevision: 'revision' });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [], workItems: [
      { ...dashboard.workItems[0]!, type: 'User Story' },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    namedButton(ui.root, 'Ajouter une sous-tâche').listeners.click!();
    const dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    find(dialog, (element) => element.attributes['aria-label'] === 'Titre de la sous-tâche')!.value = 'Test';
    const submit = namedButton(dialog, 'Créer la sous-tâche');
    const first = submit.listeners.click!();
    await submit.listeners.click!();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/subtasks'))).toHaveLength(1);
    pending.resolve(response({ azureConnectionRevision: 'revision', subtask: { id: 101, assignmentConfirmed: null } }));
    await first;
    expect(find(dialog, (element) => element.textContent.includes('assignation à ton compte n’a pas été confirmée'))).toBeDefined();
  });

  it('explique qu’il faut redémarrer Dragon Board si la route de création est absente', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/subtasks')) return new Response('Not Found', { status: 404 });
      if (String(input).includes('/copilot/')) return response({ estimates: {}, azureConnectionRevision: 'revision' });
      return response({ status: 'idle', items: {}, warnings: [], azureConnectionRevision: 'revision' });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'revision';
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [], workItems: [
      { ...dashboard.workItems[0]!, type: 'User Story' },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    namedButton(ui.root, 'Ajouter une sous-tâche').listeners.click!();
    const dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    find(dialog, (element) => element.attributes['aria-label'] === 'Titre de la sous-tâche')!.value = 'Test';
    await namedButton(dialog, 'Créer la sous-tâche').listeners.click!();
    expect(find(dialog, (element) => element.textContent.includes('Redémarre Dragon Board'))).toBeDefined();
  });

  it('signale les heures manquantes ou périmées sur les sous-tâches actives et leurs parents dans l’Overview', () => {
    const ui = app(vi.fn());
    const now = Date.now();
    const base = { type: 'Task', parentId: 1, project: 'Test', state: 'Active', title: 'Sous-tâche', url: 'https://example.com', changedDate: new Date(now).toISOString() };
    const effort = (updatedAt: string | null) => ({ revision: 2, originalEstimate: 0, remaining: null, completed: null, updatedAt });
    const items = [
      { ...dashboard.workItems[0], type: 'User Story' },
      { ...base, id: 2, effort: { ...effort(null), originalEstimate: null } },
      { ...base, id: 3, effort: effort(new Date(now - 24 * 3600000 - 1000).toISOString()) },
      { ...base, id: 4, effort: effort(new Date(now - 23 * 3600000).toISOString()) },
      { ...base, id: 5, state: 'Closed', effort: effort(null) },
      { ...base, id: 6, effort: effort(null) },
    ];
    ui.state.azure = { ...dashboard, workItems: items };
    ui.renderOverview({ refresh: false });
    const banner = find(ui.root, (element) => element.className === 'effort-banner')!;
    expect(banner.hidden).toBe(false);
    expect(banner.children[1]?.textContent).toContain('1 sans heures');
    expect(banner.children[1]?.textContent).toContain('1 sans mise à jour des heures depuis plus de 24 h');
    expect(banner.children[1]?.textContent).toContain('1 avec suivi des heures indisponible');
    const parentAlert = find(ui.root, (element) => element.className === 'effort-alert' && element.textContent === '3 sous-tâches à vérifier')!;
    expect(parentAlert.hidden).toBe(false);
    expect(parentAlert.attributes['aria-label']).toContain('1 sans heures');
    const missingAlert = find(ui.root, (element) => element.className === 'effort-alert' && element.textContent === 'Heures manquantes')!;
    expect(missingAlert.hidden).toBe(false);
    namedButton(banner, 'Voir les tâches').listeners.click!();
    expect(ui.state.activeNav).toBe('workitems');
    expect(namedButton(ui.root, 'Dans ma cour (1)').className).toBe('filter-chip active');
  });

  it('limite la banderole à Dans ma cour sans retirer les alertes des autres groupes', () => {
    const now = new Date().toISOString();
    const parent = { ...dashboard.workItems[0]!, type: 'User Story', changedDate: now };
    const child = { ...parent, type: 'Task', state: 'Active', effort: {
      originalEstimate: null, remaining: null, completed: null, updatedAt: null,
    } };
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, workItems: [
      parent, { ...child, id: 2, parentId: 1 },
      { ...parent, id: 3, state: 'QA TI' }, { ...child, id: 4, parentId: 3 },
    ] };
    ui.renderOverview({ refresh: false });
    const banner = find(ui.root, (element) => element.className === 'effort-banner')!;
    expect(banner.hidden).toBe(false);
    expect(banner.children[1]?.textContent).toContain('1 sans heures');
    expect(banner.children[1]?.textContent).toContain('de ta cour');
    namedButton(banner, 'Voir les tâches').listeners.click!();
    expect(namedButton(ui.root, 'Dans ma cour (1)').className).toBe('filter-chip active');
    namedButton(ui.root, 'Testable par l’analyste (1)').listeners.click!();
    expect(find(ui.root, (element) => element.className === 'effort-alert' && element.textContent === 'Heures manquantes')?.hidden).toBe(false);

    ui.state.azure = { ...dashboard, workItems: [{ ...parent, state: 'QA TI' }, { ...child, id: 2, parentId: 1 }] };
    ui.renderOverview({ refresh: false });
    expect(find(ui.root, (element) => element.className.startsWith('effort-banner'))?.hidden).toBe(true);
  });

  it('respecte le seuil de 24 h et distingue une date indisponible', () => {
    const ui = app(vi.fn());
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const base = { id: 2, type: 'Task', parentId: 1, state: 'Active', effort: { originalEstimate: 0, remaining: null, completed: null, updatedAt: new Date(now - 24 * 3600000).toISOString() } };
      expect(ui.effortAlerts({ item: base, children: [] })).toHaveLength(0);
      expect(ui.effortAlerts({ item: { ...base, effort: { ...base.effort, updatedAt: new Date(now - 24 * 3600000 - 1).toISOString() } }, children: [] })).toMatchObject([{ id: 2, reason: 'stale' }]);
      expect(ui.effortAlerts({ item: { ...base, effort: { ...base.effort, updatedAt: null } }, children: [] })).toMatchObject([{ id: 2, reason: 'unknown' }]);
    } finally { clock.mockRestore(); }
  });

  it('retire les avertissements du parent et de la sous-tâche après un enregistrement Azure réussi', async () => {
    const now = new Date().toISOString();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/effort')) return response({ azureConnectionRevision: 'v1', effort: {
        revision: 3, originalEstimate: 4, remaining: null, completed: null, updatedAt: now,
      } });
      if (String(input).includes('/repositories')) return response({
        status: 'completed', total: 0, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [], azureConnectionRevision: 'v1',
      });
      return response({ estimates: {}, azureConnectionRevision: 'v1' });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'v1';
    ui.state.azure = { ...dashboard, accountKey: 'alice', workItems: [
      { ...dashboard.workItems[0], type: 'User Story' },
      { ...dashboard.workItems[0], id: 2, type: 'Task', parentId: 1, effort: {
        revision: 2, originalEstimate: null, remaining: null, completed: null,
      } },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    const warning = find(ui.root, (element) => element.className === 'effort-alert' && !element.hidden)!;
    expect(warning.textContent).toBe('Heures manquantes');
    const input = find(ui.root, (element) => element.attributes.id === 'estimate-2')!;
    input.value = '4';
    await find(ui.root, (element) => element.tag === 'form' && find(element, (child) => child.attributes.id === 'estimate-2') !== undefined)!.listeners.submit!({ preventDefault() {} });
    expect(warning.hidden).toBe(true);
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/effort'))).toBe(true);
  });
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
    expect(copy.textContent).toBe('…');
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
    expect(copy.textContent).toBe('✓');
    expect(find(ui.root, (element) => element.textContent === 'Message copié avec le lien. Complète le @ dans Teams.')).toBeDefined();
    expect(find(ui.root, (element) => element.className === 'toast toast-success' && element.attributes.role === 'status')).toBeDefined();
    expect(find(find(ui.root, (element) => element.className === 'pr-review-copy')!, (element) => element.textContent.startsWith('Message copié'))).toBeUndefined();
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
    const alert = find(ui.root, (element) => element.attributes.role === 'alert' && element.className === 'toast toast-error')!;
    expect(find(alert, (element) => element.textContent.startsWith('Copie impossible : Accès refusé'))).toBeDefined();
    const manual = find(alert, (element) => element.tag === 'textarea')!;
    expect(find(find(ui.root, (element) => element.className === 'pr-review-copy')!, (element) => element.tag === 'textarea')).toBeUndefined();
    expect(manual.hidden).toBe(false);
    expect(manual.value).toBe('Bonjour [Pull request 42: Demonstration - Repos](https://fstq.visualstudio.com/Projet/_git/demo/pullrequest/42)\n\nMerci 🙂\n@');
    expect(copy.textContent).toBe('⧉');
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
    const progress = find(ui.root, (element) => element.className === 'repository-progress')!;
    expect(progress.hidden).toBe(false);
    expect(progress.children[0]?.textContent).toBe('Recherche des dépôts · 0/1');
    expect(find(ui.root, (element) => element.textContent.startsWith('Association automatique :'))).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent.startsWith('Les heures des sous-tâches sont lues'))).toBeUndefined();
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
    const repositoryLink = find(ui.root, (element) => element.attributes.href === 'https://fstq.visualstudio.com/Code/_git/alpha')!;
    expect(repositoryLink.tag).toBe('a');
    expect(repositoryLink.children[0]?.textContent).toBe('depot-fictif');
    expect(repositoryLink.attributes).toMatchObject({
      target: '_blank', rel: 'noopener noreferrer',
      'aria-label': 'Ouvrir le dépôt depot-fictif dans Azure DevOps (nouvel onglet)',
    });
    expect(progress.hidden).toBe(true);
    expect(find(ui.root, (element) => element.textContent === 'Confirmé · PR liée')).toBeDefined();
    expect(namedButton(ui.root, 'Dans ma cour (1)')).toBe(filter);
    expect(clearInterval).toHaveBeenCalledOnce();
    ui.renderOverview({ refresh: false });
    expect(find(ui.root, (element) => element.className === 'c-project repository-links')).toBeUndefined();
  });

  it('garde les dépôts déjà trouvés affichés quand les tâches sont actualisées', async () => {
    const repository = { id: 'alpha', name: 'depot-fictif', url: 'https://fstq.visualstudio.com/Code/_git/alpha' };
    const known = {
      status: 'completed', total: 1, processed: 1, copilotCalls: 0, cacheHits: 0, warnings: [], azureConnectionRevision: null,
      items: { 1: { reason: '', matches: [{ repository, source: 'pr', reason: 'PR !7 liée.' }] } },
    };
    const fetchMock = vi.fn<typeof fetch>(async () => response(known));
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.href === repository.url)).toBeDefined());
    fetchMock.mockImplementation(() => new Promise(() => {}));
    (ui.state as { azureLoadedAt?: number }).azureLoadedAt = Date.now() + 60_000;
    ui.renderOverview({ focus: 'workitems', refresh: false });
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/azure-devops/repositories')).toHaveLength(2);
    expect(find(ui.root, (element) => element.attributes.href === repository.url)).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Recherche…')).toBeUndefined();
  });

  it('retient le dépôt automatiquement et configure ou invalide depuis Actions, sans boutons dans la cellule', async () => {
    const repository = { id: 'alpha', name: 'depot-fictif', url: 'https://fstq.visualstudio.com/Code/_git/alpha' };
    const suggested = { reason: 'Titre proche.', accepted: true, matches: [{ repository, source: 'copilot', reason: 'Titre proche.' }] };
    const confirmed = { reason: 'Titre proche.', confirmed: true, matches: [{ repository, source: 'user', reason: 'Dépôt validé manuellement.' }] };
    const state = (item: object) => ({
      status: 'completed', total: 1, processed: 1, copilotCalls: 1, cacheHits: 0, warnings: [], azureConnectionRevision: null, items: { 1: item },
    });
    let rejectFailure = true;
    let resetFailure = true;
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input).endsWith('/confirmation')) {
        const ids = JSON.parse(String(options?.body)).repositoryIds;
        if (ids?.length === 0 && rejectFailure) {
          rejectFailure = false;
          return response({ error: 'Enregistrement indisponible' }, 409);
        }
        if (ids === null && resetFailure) {
          resetFailure = false;
          return response({ error: 'Réinitialisation indisponible' }, 409);
        }
        return response(state(ids === null ? suggested : ids.length ? confirmed : { ...confirmed, matches: [], suggestions: suggested.matches }));
      }
      return response(state(suggested));
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Détecté automatiquement · Copilot')).toBeDefined());
    expect(namedButton(ui.root, '✓ C’est le bon')).toBeUndefined();
    const cell = find(ui.root, (element) => element.className === 'c-project repository-links')!;
    expect(find(cell, (element) => element.tag === 'button')).toBeUndefined();
    await namedButton(ui.root, 'Configurer le dépôt').listeners.click!();
    let dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    expect(namedButton(dialog, 'Annuler la validation')).toBeUndefined();
    const menu = namedButton(ui.root, 'Configurer le dépôt').parentElement!;
    expect(find(menu, (element) => element.attributes['data-action-label'] === 'Annuler la validation')).toBeUndefined();
    await namedButton(dialog, 'Enregistrer la sélection').listeners.click!();
    const call = fetchMock.mock.calls.find(([input]) => String(input) === '/api/azure-devops/repositories/1/confirmation')!;
    expect(call[1]?.method).toBe('POST');
    expect(JSON.parse(String(call[1]?.body))).toEqual({ repositoryIds: ['alpha'] });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Validé par toi')).toBeDefined());
    expect(find(ui.root, (element) => element.tag === 'a' && element.attributes.href === repository.url)).toBeDefined();
    expect(namedButton(ui.root, '✓ C’est le bon')).toBeUndefined();
    await namedButton(ui.root, 'Configurer le dépôt').listeners.click!();
    dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    expect(namedButton(dialog, 'Annuler la validation')).toBeDefined();
    await namedButton(dialog, 'Aucun de ces dépôts').listeners.click!();
    expect(dialog.open).toBe(true);
    expect(find(dialog, (element) => element.textContent === 'Enregistrement indisponible')).toBeDefined();
    expect(namedButton(dialog, 'Aucun de ces dépôts').disabled).toBe(false);
    await namedButton(dialog, 'Aucun de ces dépôts').listeners.click!();
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ repositoryIds: [] });
    expect(find(ui.root, (element) => element.textContent === 'Aucun dépôt (validé par toi)')).toBeDefined();
    await namedButton(ui.root, 'Configurer le dépôt').listeners.click!();
    dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    await namedButton(dialog, 'Annuler la validation').listeners.click!();
    expect(dialog.open).toBe(true);
    expect(find(dialog, (element) => element.textContent === 'Réinitialisation indisponible')).toBeDefined();
    expect(namedButton(dialog, 'Annuler la validation').disabled).toBe(false);
    await namedButton(dialog, 'Annuler la validation').listeners.click!();
    expect(dialog.open).toBe(false);
    const calls = fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/confirmation'));
    expect(JSON.parse(String(calls.at(-1)![1]?.body))).toEqual({ repositoryIds: null });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Détecté automatiquement · Copilot')).toBeDefined());
  });

  it('annule une validation sans prétendre activer la détection désactivée', async () => {
    const repository = { id: 'alpha', name: 'depot-fictif', url: 'https://fstq.visualstudio.com/Code/_git/alpha' };
    const match = { repository, source: 'copilot', reason: 'Suggestion.' };
    const association = (confirmed: boolean) => ({
      status: 'completed', total: 1, processed: 1, copilotCalls: 1, cacheHits: 0,
      warnings: [], azureConnectionRevision: null, autoRepositoryDetection: false,
      items: { 1: { reason: '', confirmed, accepted: !confirmed, matches: [{ ...match, source: confirmed ? 'user' : 'copilot' }], suggestions: [match] } },
    });
    const fetchMock = vi.fn<typeof fetch>(async (input) => response(association(!String(input).endsWith('/confirmation'))));
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Validé par toi')).toBeDefined());
    await namedButton(ui.root, 'Configurer le dépôt').listeners.click!();
    const dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    expect(find(dialog, (element) => element.textContent.includes('ne sera pas retenu tant que la détection est désactivée'))).toBeDefined();
    await namedButton(dialog, 'Annuler la validation').listeners.click!();
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ repositoryIds: null });
    expect(dialog.open).toBe(false);
    expect(find(ui.root, (element) => element.textContent === 'Détecté automatiquement · Copilot')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === 'Suggéré · Copilot')).toBeDefined();
    await namedButton(ui.root, 'Configurer le dépôt').listeners.click!();
    const next = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    expect(namedButton(next, 'Annuler la validation')).toBeUndefined();
  });

  it('permet de confirmer plusieurs dépôts depuis l’analyse et de modifier cette validation', async () => {
    const repositories = ['alpha', 'beta'].map((id) => ({
      id, name: `depot-${id}`, url: `https://fstq.visualstudio.com/Code/_git/${id}`,
    }));
    const matches = repositories.map((repository) => ({ repository, source: 'pr', reason: 'PR liée.' }));
    const suggested = { reason: '', matches };
    const confirmed = { reason: '', confirmed: true, matches };
    const association = (item: object) => ({
      status: 'completed', total: 1, processed: 1, copilotCalls: 0, cacheHits: 0,
      warnings: [], azureConnectionRevision: null, items: { 1: item },
    });
    let failOnce = true;
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      const path = String(input);
      if (path.endsWith('/confirmation')) {
        if (failOnce) { failOnce = false; return response({ error: 'Enregistrement indisponible' }, 409); }
        return response(association(JSON.parse(String(options?.body)).repositoryIds === null ? suggested : confirmed));
      }
      if (path.includes('/analysis')) return response({ workItemId: 1, sources: [], wikis: [], warnings: [] });
      if (path.includes('/copilot/')) return response({ job: null });
      return response(association(suggested));
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.href === repositories[0]!.url)).toBeDefined());
    await ui.openAnalysis(1);
    const panel = find(ui.root, (element) => element.attributes['aria-labelledby'] === 'analysis-repositories-heading')!;
    const choices = panel.children[2]!.children.filter((element) => element.className === 'analysis-repository-option');
    expect(choices).toHaveLength(2);
    for (const choice of choices) {
      const checkbox = choice.children[0]!;
      checkbox.checked = true;
      checkbox.listeners.change!();
    }
    await namedButton(panel, 'Confirmer la sélection').listeners.click!();
    expect(find(panel, (element) => element.textContent === 'Enregistrement indisponible')).toBeDefined();
    expect(panel.children[2]!.children.filter((element) => element.className === 'analysis-repository-option')
      .every((choice) => choice.children[0]!.checked)).toBe(true);
    await namedButton(panel, 'Confirmer la sélection').listeners.click!();
    const confirmation = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/confirmation'))!;
    expect(JSON.parse(String(confirmation[1]?.body))).toEqual({ repositoryIds: ['alpha', 'beta'] });
    expect(find(panel, (element) => element.textContent === 'Dépôts validés par toi.')).toBeDefined();
    await namedButton(panel, 'Configurer le dépôt').listeners.click!();
    const dialog = find(ui.root, (element) => element.tag === 'dialog' && element.open)!;
    await namedButton(dialog, 'Annuler la validation').listeners.click!();
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)![1]?.body))).toEqual({ repositoryIds: null });
    expect(namedButton(panel, 'Confirmer la sélection')).toBeDefined();
  });

  it.each([false, true])('prépare l’implémentation sans confondre détection et validation humaine (automatique=%s)', async (automatic) => {
    const repository = { id: 'alpha', name: 'depot-alpha', project: 'Code', url: 'https://fstq.visualstudio.com/Code/_git/alpha' };
    const match = { repository, source: 'copilot', reason: 'Suggestion.' };
    const association = (confirmed: boolean) => ({
      status: 'completed', total: 1, processed: 1, copilotCalls: 1, cacheHits: 0, warnings: [], azureConnectionRevision: null,
      items: { 1: { reason: '', confirmed, accepted: automatic || confirmed, matches: [match] } },
    });
    const plan = {
      workItemId: 1, mode: 'plan', phase: 'approval', repository, progress: 'Plan à valider.', workload: 'logic-app',
      messages: [{ role: 'assistant', text: 'Plan fictif.\n## Résultat\nCorrigé.\n## Comment tester\nExécuter les tests.' }], tests: [],
    };
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      const path = String(input);
      if (path.endsWith('/confirmation')) return response(association(true));
      if (path.endsWith('/implementation/chat')) return response({ error: 'Service indisponible' }, 409);
      if (path.endsWith('/implementation/approve')) return response({ azureConnectionRevision: null, job: { ...plan, phase: 'implementing' } });
      if (path.endsWith('/implementation')) return response({ azureConnectionRevision: null, job: options?.method === 'POST' ? plan : null });
      if (path.includes('/analysis')) return response({ workItemId: 1, sources: [], wikis: [], warnings: [] });
      if (path.includes('/copilot/')) return response({ job: null });
      return response(association(false));
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.href === repository.url)).toBeDefined());
    await ui.openAnalysis(1);
    await namedButton(ui.root, 'Implémenter avec Copilot').listeners.click!();
    namedButton(ui.root, 'Commencer').listeners.click!();
    const dialog = find(ui.root, (element) => element.tag === 'dialog')!;
    expect(dialog.open).toBe(true);
    const choice = find(dialog, (element) => element.tag === 'input' && element.attributes.type === 'radio')!;
    choice.checked = true;
    choice.listeners.change!();
    await namedButton(dialog, 'Analyser le code').listeners.click!();
    expect(dialog.open).toBe(false);
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/confirmation'))).toBe(!automatic);
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/implementation/approve'))).toBe(false);
    expect(find(ui.root, (element) => element.textContent === 'Plan fictif.')).toBeDefined();
    expect(find(ui.root, (element) => element.tag === 'h4' && element.children[0]?.textContent === 'Résultat')).toBeDefined();
    expect(find(ui.root, (element) => element.tag === 'h4' && element.children[0]?.textContent === 'Comment tester')).toBeDefined();
    expect(find(ui.root, (element) => element.className === 'implementation-report')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Consignes Logic App chargées d’après le titre ; type à vérifier dans le code.')).toBeDefined();
    const message = find(ui.root, (element) => element.attributes['aria-label'] === 'Message à Copilot')!;
    message.value = 'Question à conserver';
    message.listeners.input!();
    await namedButton(ui.root, 'Poser une question').listeners.click!();
    expect(find(ui.root, (element) => element.textContent === 'Service indisponible')).toBeDefined();
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Message à Copilot')?.value).toBe('Question à conserver');
    await namedButton(ui.root, 'Valider le plan et implémenter').listeners.click!();
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/implementation/approve'))).toBe(true);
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

  it('conserve les avertissements d’association et les erreurs d’estimation visibles après la recherche', async () => {
    const ui = app(async (input) => String(input).includes('/repositories')
      ? response({ status: 'completed', total: 1, processed: 1, copilotCalls: 0, cacheHits: 0,
        warnings: ['Un dépôt reste à vérifier.'], items: {}, azureConnectionRevision: null })
      : response({ error: 'Estimations inaccessibles.' }, 502));
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => {
      const progress = find(ui.root, (element) => element.className === 'repository-progress')!;
      expect(progress.hidden).toBe(false);
      expect(find(progress, (element) => element.textContent === 'Un dépôt reste à vérifier.')).toBeDefined();
      const status = find(ui.root, (element) => element.textContent.includes('Estimations Copilot indisponibles'))!;
      expect(status.hidden).toBe(false);
    });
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
      if (String(input).includes('/api/copilot/')) return options?.method === 'POST' ? pending.promise.then((result) => result.clone()) : Promise.resolve(response({ job }));
      return Promise.resolve(response({ sources: [], wikis: [], warnings: [] }));
    });
    const ui = app(fetchMock, undefined, undefined, {
      setInterval: (run, delay) => { timers.push({ run, delay }); return timers.length; },
    });
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Préparer le développement').disabled).toBe(false));
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    const click = namedButton(ui.root, 'Préparer le développement').listeners.click!;
    const launched = click();
    expect(namedButton(ui.root, 'Lancement…').disabled).toBe(true);
    expect(namedButton(ui.root, 'Lancement…').attributes['aria-busy']).toBe('true');
    await click();
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(3);
    job = { id: 'demo', workItemId: 1, status: 'running', output: '', html: '', log: ['Préparation…'] };
    pending.resolve(response({ job }));
    await launched;
    expect(namedButton(ui.root, 'Préparation en cours…').disabled).toBe(true);
    expect(timers).toHaveLength(3);
    job = { ...job, status: 'completed', output: '4 à 8 heures', html: '<p>4 à 8 heures</p>' };
    timers.forEach((timer) => timer.run());
    await vi.waitFor(() => expect(namedButton(ui.root, 'Relancer la préparation').disabled).toBe(false));
    expect(find(ui.root, (element) => element.textContent === 'Estimation indicative terminée · À valider par le développeur.')).toBeDefined();
  });

  it('affiche et transmet une décision de permission pour la préparation', async () => {
    const pending = { id: 'demo', workItemId: 1, status: 'running', output: '', html: '', log: [],
      permission: { id: 'permission-1', details: 'Commande fictive complète' } };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith('/validation/permission')) return response({ job: { ...pending, permission: undefined } });
      if (path.endsWith('/validation')) return response({ job: pending });
      if (path.includes('/copilot/')) return response({ job: null });
      return response({ sources: [], wikis: [], warnings: [] });
    });
    const ui = app(fetchMock);
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Commande fictive complète')).toBeDefined());
    await namedButton(ui.root, 'Refuser').listeners.click!();
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/validation/permission'))!;
    expect(JSON.parse(String(call[1]?.body))).toEqual({ id: 'permission-1', allowed: false });
  });

  it('écarte une permission reçue après un changement de compte Azure DevOps', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith('/validation')) return pending.promise;
      if (path.includes('/copilot/')) return response({ job: null });
      return response({ sources: [], wikis: [], warnings: [] });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'ancienne';
    ui.state.azure = { ...dashboard, accountKey: 'compte-a' };
    await ui.openAnalysis(1);
    ui.state.azureConnectionRevision = 'nouvelle';
    ui.state.azure = { ...dashboard, accountKey: 'compte-b' };
    pending.resolve(response({ job: { status: 'running', output: '', html: '', log: [],
      permission: { id: 'ancienne', details: 'Détails de l’ancien compte' } } }));
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent
      === 'La connexion Azure DevOps a changé. Rouvre cette page pour reprendre le suivi.')).toBeDefined());
    expect(find(ui.root, (element) => element.textContent === 'Détails de l’ancien compte')).toBeUndefined();
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('propose une autorisation limitée au traitement uniquement pour une demande admissible', async () => {
    const pending = { id: 'demo', workItemId: 1, status: 'running', output: '', html: '', log: [],
      permission: { id: 'permission-1', details: 'Lecture fictive', sessionScope: 'read' } };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith('/validation/permission')) return response({ job: { ...pending, permission: undefined } });
      if (path.endsWith('/validation')) return response({ job: pending });
      if (path.includes('/copilot/')) return response({ job: null });
      return response({ sources: [], wikis: [], warnings: [] });
    });
    const ui = app(fetchMock);
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Autoriser cette lecture pour ce traitement')).toBeDefined());
    await namedButton(ui.root, 'Autoriser cette lecture pour ce traitement').listeners.click!();
    const call = fetchMock.mock.calls.find(([input]) => String(input).endsWith('/validation/permission'))!;
    expect(JSON.parse(String(call[1]?.body))).toEqual({ id: 'permission-1', allowed: true, remember: true });
  });

  it('retrouve l’estimation après navigation et le terminal ne crée pas une deuxième exécution', async () => {
    const running = { id: 'demo', workItemId: 1, status: 'running', output: 'Réponse progressive', html: '', log: ['Skill chargé'] };
    const terminalWrite = vi.fn();
    const terminalDispose = vi.fn();
    const clearInterval = vi.fn();
    const fetchMock = vi.fn<typeof fetch>((input) => Promise.resolve(response(
      String(input).includes('/validation') || String(input).includes('/verification') || String(input).includes('/deploiement') ? { job: null }
        : String(input).includes('/api/copilot/') ? { job: running }
          : String(input).includes('/analysis') ? { sources: [], wikis: [], warnings: [] } : dashboard,
    )));
    const ui = app(fetchMock, undefined, new Map([['nexus-fondftq:copilot-terminal', 'true']]), {
      terminalWrite, terminalDispose, clearInterval,
    });
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Préparation en cours…').disabled).toBe(true));
    expect(terminalWrite).toHaveBeenCalledWith(expect.stringContaining('Réponse progressive'));
    ui.navigate('overview');
    expect(terminalDispose).toHaveBeenCalledTimes(3);
    expect(clearInterval).toHaveBeenCalledOnce();
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Préparation en cours…').disabled).toBe(true));
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
    ui.navigate('overview');
  });

  it('affiche la progression propre à chaque volet en cours', async () => {
    const running = { id: 'demo', status: 'running', output: '', html: '', log: [], progress: 'Dernier appel : lecture d’un fichier · 2 appels lancés.' };
    const ui = app(async (input) => response(String(input).endsWith('/verification') ? { job: running }
      : String(input).includes('/api/copilot/') ? { job: null }
        : String(input).includes('/analysis') ? { sources: [], wikis: [], warnings: [] } : dashboard));
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === running.progress)).toBeDefined());
    ui.navigate('overview');
  });

  it('annule tous les volets en cours avec le bouton commun', async () => {
    const running = { id: 'demo', status: 'running', output: '', html: '', log: [] };
    const fetchMock = vi.fn<typeof fetch>((input, options) => Promise.resolve(response(
      String(input).includes('/api/copilot/')
        ? { job: options?.method === 'POST' ? { ...running, status: 'cancelled', error: 'Annulé.' } : running }
        : { sources: [], wikis: [], warnings: [] },
    )));
    const ui = app(fetchMock);
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(namedButton(ui.root, 'Annuler la préparation').hidden).toBe(false));
    await namedButton(ui.root, 'Annuler la préparation').listeners.click!();
    const calls = fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST').map(([input]) => String(input)).sort();
    expect(calls).toEqual([
      '/api/copilot/workitems/1/cancel', '/api/copilot/workitems/1/validation/cancel', '/api/copilot/workitems/1/verification/cancel',
    ]);
    expect(namedButton(ui.root, 'Relancer la préparation').disabled).toBe(false);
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

  it.each([[2, 3], [0, 0]])('affiche la synthèse, les compteurs %s/%s et les points de relecture', async (inconsistencyCount, gapCount) => {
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
    expect(find(summary, (element) => element.textContent === 'Une clarification est nécessaire.')).toBeDefined();
    expect(find(summary, (element) => element.className === 'inv-grid')).toBeDefined();
    expect(find(summary, (element) => element.tag === 'aside')).toBeDefined();
    const rows = find(summary, (element) => element.tag === 'tbody')!.children;
    expect(rows.map((row) => row.children.map((cell) => cell.children[0]?.textContent))).toEqual([
      ['Incohérences', String(inconsistencyCount)], ['Trous et cas manquants', String(gapCount)],
    ]);
    expect(find(summary, (element) => element.className === 'verification-findings')).toBeDefined();
  });

  it('distingue la relecture documentaire sans outil des vérifications techniques séparées', async () => {
    const review = {
      id: 'validation', status: 'completed', output: '', html: '', log: ['0 appel d’outil lancé.'],
      review: { summary: 'Points à confirmer.', inconsistencyCount: 6, gapCount: 7, bugCount: null, detailsHtml: '' },
    };
    const verification = {
      id: 'verification', status: 'completed', output: '', html: '', log: ['9 appels d’outil lancés.'],
      verification: { summary: 'Vérifications terminées.', confirmedCount: 3, deniedCount: 2, untestableCount: 5, detailsHtml: '' },
    };
    const ui = app(async (input) => response(String(input).endsWith('/validation') ? { job: review }
      : String(input).endsWith('/verification') ? { job: verification }
        : String(input).includes('/api/copilot/') ? { job: null } : { sources: [], wikis: [], warnings: [] }));
    await ui.openAnalysis(1);
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Documents fournis ; aucun outil utilisé pour cette relecture.')).toBeDefined());
    expect(find(ui.root, (element) => element.textContent === '3 confirmé(s) · 2 infirmé(s) · 5 non testable(s)')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Aucune ressource vérifiée')).toBeUndefined();
  });

  it('signale un échec partiel sans effacer les autres résultats', async () => {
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
    await vi.waitFor(() => expect(namedButton(ui.root, 'Relancer la préparation').disabled).toBe(false));
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
    const click = namedButton(ui.root, 'Relancer la préparation').listeners.click!;
    const launched = click();
    await click();
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(3);
    validation = { id: 'validation', status: 'failed', output: '', html: '', log: [], error: 'Relecture impossible.' };
    pending.resolve(response({ job: validation }));
    await launched;
    expect(namedButton(ui.root, 'Relancer la préparation').disabled).toBe(false);
    expect(find(ui.root, (element) => element.tag === 'pre')).toBeUndefined();
    expect(timers).toHaveLength(0);
    expect(find(ui.root, (element) => element.tag === 'table')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Relecture impossible.')).toBeDefined();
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
    await vi.waitFor(() => expect(namedButton(ui.root, 'Relancer la préparation').disabled).toBe(false));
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
    const methods = find(card, (element) => element.className === 'connection-methods')!;
    expect(methods.open).toBe(!result.connected);
    expect(methods.children[0]?.textContent).toBe(result.connected ? 'Changer de connexion' : 'Choisir une méthode de connexion');
    expect(find(methods, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Se connecter avec Microsoft'))).toBeDefined();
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
    expect(find(card, (element) => element.className === 'connection-methods')?.open).toBe(true);
  });

  it('réaffiche les méthodes après un échec de changement de connexion', async () => {
    const ui = app(async (input, init) => String(input).endsWith('/azure-devops')
      ? init?.method === 'POST' ? response({ error: 'Connexion refusée.' }, 502) : response({ method: 'cli', connected: true })
      : response({ connected: false }));
    await ui.renderConnections();
    const methods = find(ui.root, (element) => element.className === 'connection-methods')!;
    expect(methods.open).toBe(false);
    methods.open = true;
    await namedButton(ui.root, 'Se connecter avec Microsoft').listeners.click!();
    expect(methods.open).toBe(true);
    expect(find(ui.root, (element) => element.textContent === 'Connexion refusée.')).toBeDefined();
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

  it('place le vrai bouton Overview avant le thème et conserve son état pendant l’actualisation', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      return pending.promise;
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, workItems: [], azureConnectionRevision: 'a' };
    ui.state.azureConnectionRevision = 'a';
    ui.state.azureDevOpsConnected = true;
    ui.renderOverview({ refresh: false });
    const actions = find(ui.root, (el) => el.className === 'topbar-actions')!;
    const header = find(ui.root, (el) => el.className === 'page-header')!;
    const refresh = namedButton(ui.root, 'Actualiser');
    // On Overview: topbar-actions should contain the theme button, not knight-dragon-animation
    expect(actions.children[0]?.tag).toBe('button');
    expect(header.contains(refresh)).toBe(true);
    fetchMock.mockClear();
    fetchMock.mockImplementation((input) => {
      return pending.promise;
    });
    const request = refresh.listeners.click!();
    const loading = namedButton(ui.root, 'Actualisation…');
    expect(find(ui.root, (el) => el.className === 'page-header')?.contains(loading)).toBe(true);
    expect(loading.disabled).toBe(true);
    expect(loading.attributes['aria-busy']).toBe('true');
    expect(fetchMock).toHaveBeenCalledOnce();
    pending.resolve(response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' }));
    await request;
    expect(namedButton(ui.root, 'Actualiser').disabled).toBe(false);
    expect(namedButton(ui.root, 'Actualiser').attributes['aria-busy']).toBe('false');

    ui.renderOverview({ focus: 'workitems', refresh: false });
    expect(find(ui.root, (el) => el.className === 'page-header')?.contains(namedButton(ui.root, 'Actualiser'))).toBe(true);
    // On workitems page: topbar-actions should contain the knight-dragon-animation (reduced)
    expect(find(ui.root, (el) => el.className === 'topbar-actions')?.children[0]?.tag).toBe('knight-dragon-animation');
    ui.state.azure = null;
    ui.state.azureDevOpsConnected = false;
    ui.renderOverview({ refresh: false });
    expect(namedButton(ui.root, 'Actualiser').disabled).toBe(true);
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
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response({ repoContext: { inGitRepo: false }, resolvedActions: [], azureConnectionRevision: 'a' }));
      if (path.endsWith('/api/setup')) return Promise.resolve(response({ organization: '', configPath: '', checks: [] }));
      if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: 'none', connected: false }));
      if (path.endsWith('/api/connections/copilot')) return Promise.resolve(response({ connected: false }));
      if (path.endsWith('/api/statistics')) return Promise.resolve(response({ status: 'idle', statistics: null }));
      return ++calls === 1 ? Promise.resolve(response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' })) : pending.promise;
    });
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
    // The refresh button is now in page-header, not topbar
    expect(namedButton(ui.root, 'Actualiser')?.disabled).toBe(false);
    expect(find(ui.root, (element) => element.children.some((child) => child.textContent === 'Actualisation…'))).toBeUndefined();
    pending.resolve(response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    expect(namedButton(ui.root, 'Actualiser')?.attributes['aria-busy']).toBe('false');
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
    let extra = find(ui.root, (element) => element.attributes.id === 'additional-work-item-filters')!;
    let toggle = namedButton(ui.root, 'Autres filtres');
    expect(extra.hidden).toBe(true);
    expect(toggle.attributes['aria-expanded']).toBe('false');
    toggle.listeners.click!();
    expect(extra.hidden).toBe(false);
    expect(toggle.attributes['aria-expanded']).toBe('true');
    expect(namedButton(ui.root, 'Tous (3)')).toBeDefined();
    expect(namedButton(ui.root, 'Closed (1)')).toBeDefined();
    namedButton(ui.root, 'Tous (3)').listeners.click!();
    ui.navigate('overview');
    expect(chips(ui.root)).toHaveLength(2);
    expect(namedButton(ui.root, 'Testable par l’analyste (1)').className).toBe('filter-chip active');
    expect(find(ui.root, (element) => element.textContent === '#2')).toBeUndefined();
    ui.navigate('workitems');
    expect(namedButton(ui.root, 'Tous (3)').className).toBe('filter-chip active');
    extra = find(ui.root, (element) => element.attributes.id === 'additional-work-item-filters')!;
    toggle = namedButton(ui.root, 'Autres filtres · Tous');
    expect(extra.hidden).toBe(false);
    toggle.listeners.click!();
    expect(extra.hidden).toBe(true);
    ui.renderOverview({ focus: 'workitems', refresh: false });
    expect(namedButton(ui.root, 'Autres filtres · Tous').attributes['aria-expanded']).toBe('false');
    expect(find(ui.root, (element) => element.attributes.id === 'additional-work-item-filters')!.hidden).toBe(true);
  });

  it('retire uniquement le compteur de PR actives de la page des éléments de travail', () => {
    const ui = app(vi.fn());
    ui.state.azure = { ...dashboard, contextParents: [] };
    ui.navigate('workitems');
    expect(find(ui.root, (element) => element.textContent === 'Pull requests actives')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === 'Dans ma cour')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Testable par l’analyste')).toBeDefined();
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.textContent === 'Pull requests actives')).toBeDefined();
  });

  it('conserve le thème choisi pendant la navigation et au prochain chargement', () => {
    const storage = new Map<string, string>();
    const ui = app(vi.fn(), undefined, storage);
    ui.renderOverview({ refresh: false });
    expect(ui.root.attributes['data-theme']).toBe('dark');
    // Theme button is in topbar on Overview
    const button = find(ui.root, (element) => element.tag === 'button' && element.className === 'theme-button')!;
    expect(button.attributes['aria-label']).toBe('Activer le mode clair');
    expect(button.children[0]?.attributes['aria-hidden']).toBe('true');
    button.listeners.click!();
    expect(ui.root.attributes['data-theme']).toBe('light');
    expect(button.attributes['aria-label']).toBe('Activer le mode sombre');
    expect(storage.get('nexus-fondftq:theme')).toBe('light');
    ui.navigate('workitems');
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Activer le mode sombre')).toBeDefined();
    expect(app(vi.fn(), undefined, storage).root.attributes['data-theme']).toBe('light');
  });

  it('signale un échec de mémorisation du thème sans annuler le changement', () => {
    const ui = app(vi.fn(), undefined, undefined, { setLocalStorage: () => { throw new Error('Stockage indisponible'); } });
    ui.renderOverview({ refresh: false });
    // Theme button is now only in settings
    ui.navigate('settings');
    find(ui.root, (element) => element.attributes['aria-label'] === 'Activer le mode clair')!.listeners.click!();
    expect(ui.root.attributes['data-theme']).toBe('light');
    expect(find(ui.root, (element) => element.textContent.includes('Préférence de thème non enregistrée'))).toBeDefined();
  });

  it('compte les PR à réviser et marque les totaux incomplets comme indisponibles', () => {
    const ui = app(vi.fn());
    ui.state.azure = {
      ...dashboard,
      pullRequests: [
        { id: 2, title: 'À réviser', project: 'Test', repository: 'Repo', url: 'https://example.com', commentCount: 0, reviewRequested: true, createdByMe: false },
        { id: 3, title: 'Ma PR', project: 'Test', repository: 'Repo', url: 'https://example.com', commentCount: 0, createdByMe: true },
      ],
      errors: [],
    };
    const value = (label: string) => find(ui.root, (element) => element.className === 'tile'
      && !!find(element, (child) => child.textContent === label))?.children[0]?.children[0]?.textContent;
    ui.renderOverview({ refresh: false });
    expect(value('PR à réviser')).toBe('1');
    expect(value('Pull requests actives')).toBe('2');
    ui.state.azure = { ...dashboard, errors: [{ project: 'Test', section: 'PR à réviser', message: 'Indisponible' }] };
    ui.renderOverview({ refresh: false });
    expect(value('PR à réviser')).toBe('—');
    expect(value('Pull requests actives')).toBe('—');
    expect(value('Dans ma cour')).toBe('1');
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
    const history = find(ui.root, (element) => element.className === 'pr-history')!;
    expect(find(history, (element) => element.textContent === 'Historique active')).toBeUndefined();
    expect(find(history, (element) => element.textContent === 'Historique abandoned')).toBeUndefined();
    expect(find(history, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !10')).toBeUndefined();
    expect(find(history, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !11')).toBeDefined();
    expect(find(history, (element) => element.attributes['aria-label'] === 'Vérifier le déploiement de la PR !12')).toBeUndefined();
    const header = find(history, (element) => element.className === 'rack-head')!;
    expect(header.children[2]?.children[0]?.textContent).toBe('Dépôt');
    expect(header.children.map((cell) => cell.children[0]?.textContent)).toEqual(['ID', 'Titre', 'Dépôt', 'Créée le', 'Déploiement', 'Actions']);
    const cells = find(history, (element) => element.className === 'strip')!.children[1]!.children;
    expect(cells).toHaveLength(header.children.length);
    expect(find(cells[4]!, (element) => element.className.startsWith('deployment-status'))).toBeDefined();
    expect(find(cells[4]!, (element) => element.className === 'row-actions-trigger')).toBeUndefined();
    expect(find(cells[5]!, (element) => element.className === 'row-actions-trigger')).toBeDefined();
    expect(find(history, (element) => element.attributes.role === 'region')?.attributes.tabindex).toBe('0');
    const repository = find(history, (element) => element.className === 'c-project' && element.attributes.title === 'Repo');
    expect(repository?.children[0]?.textContent).toBe('Repo');
    expect(find(history, (element) => element.textContent === 'Projet')).toBeUndefined();
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.className === 'pr-history')).toBeUndefined();
    ui.navigate('pullrequests');
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/history'))).toHaveLength(1);
  });

  it('navigue quatre semaines de création, fins de semaine incluses, sans mêler les PR actives', async () => {
    const end = new Date(2027, 0, 3, 12);
    const days = [new Date(2026, 11, 28), new Date(2026, 11, 27, 23), new Date(2026, 11, 20, 12), new Date(2026, 11, 7)];
    const active = { id: 1, title: 'Active séparée', project: 'Projet', repository: 'Repo', url: 'https://example.com', commentCount: 0 };
    let historyEnd = end;
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/history')
      ? response({
        azureConnectionRevision: 'a', startDate: new Date(2026, 11, historyEnd === end ? 7 : 14).toISOString(),
        endDate: historyEnd.toISOString(), errors: [],
        pullRequests: days.map((date, index) => ({
          id: index + 10, title: `Semaine ${index + 1}`, status: 'completed', creationDate: date.toISOString(),
          project: 'Projet', repository: 'Repo', url: 'https://example.com',
        })),
      }) : response({ ...dashboard, azureConnectionRevision: 'a', pullRequests: [active] }));
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'a';
    ui.state.azure = { ...dashboard, pullRequests: [active] };
    ui.navigate('pullrequests');
    await ui.refreshPullRequestHistory();
    const history = () => find(ui.root, (element) => element.className === 'pr-history')!;
    const newer = () => namedButton(history(), 'Plus récent');
    const older = () => namedButton(history(), 'Plus ancien');
    expect(newer().disabled).toBe(true);
    expect(find(ui.root, (element) => element.textContent === 'Active séparée')).toBeDefined();
    const labels = ['Cette semaine', 'La semaine passée', 'Il y a deux semaines', 'Il y a trois semaines'];
    const ranges = [
      [new Date(2026, 11, 28), new Date(2027, 0, 3)],
      [new Date(2026, 11, 21), new Date(2026, 11, 27)],
      [new Date(2026, 11, 14), new Date(2026, 11, 20)],
      [new Date(2026, 11, 7), new Date(2026, 11, 13)],
    ];
    const formatDate = (date: Date) => date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
    for (let week = 0; week < 4; week++) {
      expect(find(history(), (element) => element.textContent === `Semaine ${week + 1}`)).toBeDefined();
      const dates = find(history(), (element) => element.className === 'pr-history-dates')!;
      expect(dates.attributes).toMatchObject({ role: 'status', 'aria-live': 'polite' });
      expect(dates.children.map((child) => child.tag)).toEqual(['strong', '#text']);
      expect(dates.children[0]?.children[0]?.textContent).toBe(labels[week]);
      expect(dates.children[1]?.textContent).toBe(` · ${formatDate(ranges[week]![0]!)} au ${formatDate(ranges[week]![1]!)}`);
      if (week < 3) older().listeners.click!();
    }
    expect(older().disabled).toBe(true);
    expect(Element.activeElement).toBe(newer());
    await ui.refreshPullRequestHistory(true);
    expect(find(history(), (element) => element.textContent === 'Semaine 4')).toBeDefined();
    newer().listeners.click!();
    expect(find(history(), (element) => element.textContent === 'Semaine 3')).toBeDefined();
    historyEnd = new Date(2027, 0, 4, 12);
    await ui.refreshPullRequestHistory(true);
    expect(newer().disabled).toBe(true);
    expect(find(history(), (element) => element.textContent === 'Aucune PR terminée créée cette semaine dans les projets chargés.')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Active séparée')).toBeDefined();
  });

  it('réinitialise la semaine et l’historique lorsque le compte change', async () => {
    let account = 'a';
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/history')
      ? response({ azureConnectionRevision: 'revision', startDate: new Date(2026, 11, 7).toISOString(),
        endDate: new Date(2027, 0, 3, 12).toISOString(), errors: [], pullRequests: [{
          id: account === 'a' ? 1 : 2, title: `Historique ${account}`, status: 'completed',
          creationDate: new Date(2026, 11, 28).toISOString(), project: 'Projet', repository: 'Repo', url: 'https://example.com',
        }] })
      : response({ ...dashboard, workItems: [], accountKey: account, azureConnectionRevision: 'revision' }));
    const ui = app(fetchMock);
    ui.navigate('pullrequests');
    await ui.refreshAzure();
    await ui.refreshPullRequestHistory();
    namedButton(ui.root, 'Plus ancien').listeners.click!();
    expect(find(ui.root, (element) => element.className === 'pr-history-dates')?.children[0]?.children[0]?.textContent).toBe('La semaine passée');
    account = 'b';
    await ui.refreshAzure();
    await ui.refreshPullRequestHistory();
    expect(find(ui.root, (element) => element.className === 'pr-history-dates')?.children[0]?.children[0]?.textContent).toBe('Cette semaine');
    expect(find(ui.root, (element) => element.textContent === 'Historique b')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Historique a')).toBeUndefined();
  });

  it('classe les bornes hebdomadaires autour du changement d’heure sans perdre le dimanche', async () => {
    const monday = new Date(2026, 2, 9);
    const dates = [monday, new Date(monday.getTime() - 1), new Date(2026, 2, 15, 11)];
    const fetchMock = vi.fn<typeof fetch>(async (input) => String(input).endsWith('/history')
      ? response({ azureConnectionRevision: 'a', startDate: new Date(2026, 1, 16).toISOString(),
        endDate: new Date(2026, 2, 15, 12).toISOString(), errors: [],
        pullRequests: dates.map((date, index) => ({ id: index + 1, title: `Borne ${index + 1}`, status: 'completed',
          creationDate: date.toISOString(), project: 'Projet', repository: 'Repo', url: 'https://example.com' })) })
      : response({ ...dashboard, workItems: [], azureConnectionRevision: 'a' }));
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'a';
    ui.state.azure = { ...dashboard, workItems: [] };
    ui.navigate('pullrequests');
    await ui.refreshPullRequestHistory();
    expect(find(ui.root, (element) => element.textContent === 'Borne 1')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Borne 3')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Borne 2')).toBeUndefined();
    namedButton(ui.root, 'Plus ancien').listeners.click!();
    expect(find(ui.root, (element) => element.textContent === 'Borne 2')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Borne 1')).toBeUndefined();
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
    const history = find(ui.root, (element) => element.className === 'pr-history')!;
    expect(find(history, (element) => element.className === 'empty')?.attributes['aria-colspan']).toBe('6');
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/history'))).toHaveLength(2);
  });

  it('additionne les heures de la semaine affichée, y compris la fin de semaine, et signale les heures manquantes', async () => {
    const calendar = {
      range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-06' },
      entries: [
        { id: 'old', date: '2026-11-25', title: 'Avant', hours: 2 },
        { id: 'a', date: '2026-11-30', title: 'A', hours: 4.5 },
        { id: 'b', date: '2026-11-30', title: 'B', hours: 1.5 },
        { id: 'c', date: '2026-12-01', title: 'C', hours: 4 },
        { id: 'd', date: '2026-12-02', title: 'Sans heures' },
        { id: 'e', date: '2026-12-05', title: 'Samedi', hours: 1 },
      ],
    };
    const ui = app(async (input) => response(String(input).endsWith('/api/calendar') ? calendar
      : String(input).endsWith('/api/calendar/sync') ? { added: 0 } : dashboard));
    await ui.openCalendar();
    await ui.syncCalendar();
    const text = (name: string) => find(ui.root, (element) => element.className === name)?.children[0]?.textContent;
    expect(text('calendar-day-total')).toBe('6 h / 7,5 h');
    expect(text('calendar-week-total')).toBe('11 h / 37,5 h');
    expect(text('calendar-week-state')).toBe('26,5 h restantes');
    expect(text('calendar-hours-note')).toContain('pas d’heures');
    const bar = find(ui.root, (element) => element.attributes.role === 'progressbar')!;
    expect(bar.attributes['aria-valuenow']).toBe('11');
    expect(bar.attributes['aria-valuetext']).toContain('26,5 h restantes');
    namedButton(ui.root, 'Semaine précédente').listeners.click!();
    expect(text('calendar-week-total')).toBe('2 h / 37,5 h');
    expect(text('calendar-hours-note')).toBeUndefined();
  });

  it('actualise les totaux après modification et distingue les objectifs atteints ou dépassés', async () => {
    const calendar = {
      range: { start: '2026-11-23', currentWeek: '2026-11-30', end: '2026-12-06', today: '2026-12-02' },
      entries: [{ id: 'a', date: '2026-11-30', title: 'A', hours: 4 },
        { id: 'b', date: '2026-12-01', title: 'B', hours: 20 },
        { id: 'c', date: '2026-12-02', title: 'C', hours: 10 }],
    };
    const ui = app(async (input, init) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { hours: number };
        calendar.entries[0]!.hours = body.hours;
        return response(calendar.entries[0]!);
      }
      return response(String(input).endsWith('/api/calendar') ? calendar
        : String(input).endsWith('/api/calendar/sync') ? { added: 0 } : dashboard);
    });
    await ui.openCalendar();
    await ui.syncCalendar();
    const text = (name: string) => find(ui.root, (element) => element.className === name)?.children[0]?.textContent;
    namedButton(ui.root, 'Modifier').listeners.click!();
    find(ui.root, (element) => element.attributes.id === 'calendar-hours')!.value = '7.5';
    await find(ui.root, (element) => element.tag === 'form')!.listeners.submit!({ preventDefault: () => {} });
    expect(text('calendar-day-total')).toBe('7,5 h / 7,5 h');
    expect(text('calendar-week-total')).toBe('37,5 h / 37,5 h');
    expect(text('calendar-week-state')).toBe('Objectif atteint');
    namedButton(ui.root, 'Modifier').listeners.click!();
    find(ui.root, (element) => element.attributes.id === 'calendar-hours')!.value = '8';
    await find(ui.root, (element) => element.tag === 'form')!.listeners.submit!({ preventDefault: () => {} });
    expect(text('calendar-week-state')).toBe('Objectif dépassé');
    const bar = find(ui.root, (element) => element.attributes.role === 'progressbar')!;
    expect(bar.attributes['aria-valuenow']).toBe('37.5');
    expect(bar.attributes['aria-valuetext']).toContain('38 h');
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
    await find(ui.root, (element) => element.tag === 'a' && element.attributes.href === parent.url)!.listeners.click!();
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
    const button = find(ui.root, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #1 :'))!;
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

  it('présente la tâche courante avant le contexte lié et classe les wikis selon leur provenance', async () => {
    const section = (name: string) => ({ name, html: '<p>Texte</p>', images: [] });
    const wiki = (path: string, sourceIds: number[]) => ({
      path, sourceIds, html: '<p>Wiki</p>', images: [], url: 'https://example.com/wiki',
    });

    const context = {
      workItemId: 1, warnings: [],
      sources: [
        { id: 2, title: 'Interface liée', url: 'https://example.com/2', via: { relation: 'Élément lié', from: 1 }, sections: [section('Besoin d’affaires')] },
        { id: 1, title: 'Service demandé', url: 'https://example.com/1', via: null, sections: [section('Description')] },
      ],
      wikis: [wiki('/Wiki lié', [2]), wiki('/Wiki direct et partagé', [1, 2]), wiki('/Provenance inconnue', [])],
    };
    const ui = app(async (input) => response(String(input).includes('/analysis') ? context : { job: null }));
    await ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Analyse · #1 — Service demandé');
    const body = find(ui.root, (element) => element.className === 'analysis-page')!.children[2]!;
    expect(body.children[0]?.className).toContain('preparation-panel');
    expect(body.children.findIndex((element) => element.className === 'analysis-layout')).toBeGreaterThan(0);
    const documents = find(ui.root, (element) => element.className === 'analysis-documents')!;
    expect(documents.children[0]?.children[0]?.textContent).toBe('Tâche #1 · demande');
    const current = documents.children[1]!;
    expect(current.tag).toBe('details');
    expect(current.attributes.open).toBe('');
    expect(find(current, (element) => element.textContent === 'Description · #1')).toBeDefined();
    const related = find(documents, (element) => element.className === 'analysis-related')!;
    expect(related.attributes.open).toBeUndefined();
    expect(find(related, (element) => element.textContent === 'Besoin d’affaires · #2')).toBeDefined();
    expect(find(related, (element) => element.textContent === 'Élément lié depuis #1')).toBeDefined();
    expect(find(related, (element) => element.textContent === 'Wiki lié')).toBeDefined();
    expect(find(related, (element) => element.textContent === 'Tâche source non indiquée.')).toBeDefined();
    expect(find(related, (element) => element.textContent === 'Wiki direct et partagé')).toBeUndefined();
    const direct = documents.children.find((element) => find(element, (child) => child.textContent === 'Wiki direct et partagé'))!;
    expect(direct.attributes.open).toBeUndefined();
    expect(find(direct, (element) => element.textContent === 'Lien trouvé dans #1, #2')).toBeDefined();
  });

  it('affiche le type suggéré sur la ligne et dans la préparation', async () => {
    const item = { id: 1, title: '[[LA] Orchestrateur', state: 'Active', project: 'Test', url: '', changedDate: '2026-01-01' };
    const child = { ...item, id: 2, parentId: 1, type: 'Task', title: '[MS] Sous-tâche' };
    const context = { workItemId: 1, warnings: [], sources: [{ id: 1, title: item.title, url: '', via: null, sections: [] }], wikis: [] };
    const ui = app(async (input) => response(String(input).includes('/analysis') ? context : { job: null }));
    ui.state.azure = { ...dashboard, workItems: [item, child], contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    expect(find(ui.root, (element) => element.className === 'c-workload' && element.children[0]?.textContent === 'Logic App')).toBeDefined();
    expect(find(ui.root, (element) => element.className === 'c-workload' && element.children[0]?.textContent === 'Microservice')).toBeUndefined();
    expect(find(ui.root, (element) => element.className === 'c-workload' && element.children[0]?.textContent === 'Type de tâche')).toBeDefined();
    await ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.textContent.startsWith('Type suggéré d’après le titre : Logic App.'))).toBeDefined();
  });

  it('actualise le titre avec la tâche courante sans utiliser le titre d’une tâche liée', async () => {
    let title: string | null = 'Titre initial';
    const ui = app(async (input) => response(String(input).includes('/analysis') ? {
      workItemId: 1, warnings: [], wikis: [],
      sources: [
        { id: 2, title: 'Tâche liée', url: 'https://example.com/2', via: { relation: 'Parent', from: 1 }, sections: [] },
        ...(title === null ? [] : [{ id: 1, title, url: 'https://example.com/1', via: null, sections: [] }]),
      ],
    } : { job: null }));
    await ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Analyse · #1 — Titre initial');
    title = 'Titre actualisé';
    await ui.openAnalysis(1, undefined, true);
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Analyse · #1 — Titre actualisé');
    title = null;
    await ui.openAnalysis(1, undefined, true);
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Analyse · #1');
  });

  it('signale une description courante absente sans présenter le contexte lié comme la demande', async () => {
    const context = {
      workItemId: 1, warnings: [], wikis: [],
      sources: [{ id: 1, title: 'Tâche', url: 'https://example.com/1', via: null, sections: [] },
        { id: 2, title: 'Liée', url: 'https://example.com/2', via: { relation: 'Parent', from: 1 }, sections: [] }],
    };
    const ui = app(async (input) => response(String(input).includes('/analysis') ? context : { job: null }));
    await ui.openAnalysis(1);
    expect(find(ui.root, (element) => element.textContent.includes('Aucune description disponible pour cette tâche'))).toBeDefined();
    expect(find(ui.root, (element) => element.className === 'analysis-related')?.attributes.open).toBeUndefined();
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
    const button = find(ui.root, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #1 :'))!;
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
      && element.children.some((child) => child.textContent === 'Déconnecter Azure DevOps'))!.listeners.click!();
    pending.resolve(response({ sources: [], wikis: [], warnings: ['Ancienne réponse'] }));
    await old;
    await ui.openAnalysis(1);
    expect(analysisCalls).toBe(2);
    expect(find(ui.root, (element) => element.textContent === 'Ancienne réponse')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === 'Nouvelle réponse')).toBeDefined();
  });

  it('regroupe les heures Azure par id et les tâches manuelles par titre normalisé, puis trie et calcule les parts', () => {
    const ui = app(vi.fn());
    const result = ui.calendarTaskBreakdown([
      { id: 'a', date: '2026-12-07', title: 'Tâche Azure', workItemId: 10, url: 'https://example.test/10', hours: 2 },
      { id: 'b', date: '2026-12-08', title: 'Tâche Azure actualisée', workItemId: 10, hours: 1 },
      { id: 'c', date: '2026-12-09', title: 'Tâche Azure', workItemId: 10 },
      { id: 'd', date: '2026-12-08', title: '  Appel   API ', hours: 4 },
      { id: 'e', date: '2026-12-09', title: 'appel API', hours: 0 },
      { id: 'f', date: '2026-12-10', title: 'Tâche Azure', workItemId: 11, hours: 3 },
    ]);
    expect(result.totalHours).toBe(10);
    expect(result.entriesWithoutHours).toBe(1);
    expect(result.rows.map(({ key, hours, days, share }) => ({ key, hours, days, share }))).toEqual([
      { key: 'manual:appel api', hours: 4, days: 2, share: 40 },
      { key: 'azure:10', hours: 3, days: 3, share: 30 },
      { key: 'azure:11', hours: 3, days: 1, share: 30 },
    ]);
    expect(result.rows.find(({ key }) => key === 'azure:10')).toMatchObject({ title: 'Tâche Azure', url: 'https://example.test/10', dailyHours: [['2026-12-07', 2], ['2026-12-08', 1]] });
  });

  it('affiche une absence d’heures sobre et actualise le graphique selon la semaine choisie', () => {
    const ui = app(vi.fn());
    ui.state.calendar = {
      range: { start: '2026-11-30', currentWeek: '2026-12-07', today: '2026-12-10' },
      entries: [
        { id: 'old', date: '2026-11-30', title: 'Tâche précédente', hours: 3 },
        { id: 'current', date: '2026-12-07', title: 'Tâche courante', hours: 5 },
        { id: 'missing', date: '2026-12-08', title: 'Sans heures' },
      ],
    };
    ui.renderCalendar();
    const chart = () => find(ui.root, (element) => element.className === 'calendar-task-chart')!;
    const chartText = () => {
      const visit = (element: Element): string => [element.textContent, ...element.children.map(visit)].join(' ');
      return visit(chart());
    };
    expect(chartText()).toContain('Tâche courante');
    expect(chartText()).toContain('5 h');
    expect(chartText()).toContain('1 entrée sans heures');
    expect(chartText()).not.toContain('Tâche précédente');
    const currentBar = find(chart(), (element) => element.className === 'calendar-task-chart-bar')!;
    expect(currentBar.attributes['aria-label']).toContain('lun. 5 h');
    expect(currentBar.attributes['aria-label']).toContain('100 %');
    find(ui.root, (element) => element.tag === 'button' && element.className.includes('filter-chip') && element.attributes['aria-pressed'] === 'false')!.listeners.click!();
    expect(ui.state.calendarWeek).toBe('previous');
    expect(chartText()).toContain('Tâche précédente');
    expect(chartText()).not.toContain('Tâche courante');
    find(ui.root, (element) => element.tag === 'button' && element.className.includes('filter-chip') && element.attributes['aria-pressed'] === 'false')!.listeners.click!();
    expect(ui.state.calendarWeek).toBe('current');
    expect(chartText()).toContain('Tâche courante');

    ui.state.calendar.entries = [{ id: 'none', date: '2026-12-07', title: 'Tâche sans saisie' }];
    ui.renderCalendar();
    expect(chartText()).toContain('Aucune heure renseignée cette semaine.');
    expect(chartText()).toContain('1 entrée sans heures');
    expect(find(chart(), (element) => element.className === 'calendar-task-chart-list')).toBeUndefined();

    ui.state.calendar.entries = [];
    ui.renderCalendar();
    expect(chartText()).toContain('Aucune heure saisie cette semaine.');
    expect(find(chart(), (element) => element.className === 'calendar-task-chart-list')).toBeUndefined();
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
    const selector = find(ui.root, (element) => element.attributes.id === 'calendar-task')!;
    selector.listeners.focus!();
    const suggestions = find(ui.root, (element) => element.attributes.id === 'calendar-task-list')!;
    expect(find(suggestions, (element) => element.className === 'calendar-task-option-title' && element.children.some((child) => child.textContent.includes('#10')))).toBeDefined();
    expect(find(suggestions, (element) => element.className === 'calendar-task-option-title' && element.children.some((child) => child.textContent.includes('#20')))).toBeDefined();
    find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Annuler'))!.listeners.click!();
    find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Modifier'))!.listeners.click!();
    const editingSelector = find(ui.root, (element) => element.attributes.id === 'calendar-task')!;
    expect(editingSelector.value).toBe('#11 — Sous-tâche');
  });

  it('affiche le démarrage une fois par instance et réutilise le cache au rafraîchissement', async () => {
    const storage = new Map<string, string>();
    const session = new Map<string, string>();
    const pending = deferred<Response>();
    const state = { repoContext: null, resolvedActions: [], azureConnectionRevision: 'revision-a', instanceId: 'instance-a' };
    const first = app((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response(state));
      if (path.endsWith('/api/setup')) return Promise.resolve(response({ organization: '', configPath: '', checks: [] }));
      if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: 'pat', connected: true }));
      if (path.endsWith('/api/connections/copilot')) return Promise.resolve(response({ connected: false }));
      if (path.endsWith('/api/statistics')) return Promise.resolve(response({ status: 'idle', statistics: null }));
      return pending.promise;
    }, session, storage);
    await first.init();
    expect(find(first.root, (element) => element.className === 'startup-screen')).toBeDefined();
    expect(find(first.root, (element) => element.tag === 'h1')?.children[0]?.textContent).toBe('Dragon Board');
    expect(find(first.root, (element) => element.className === 'startup-logo')?.attributes).toMatchObject({
      src: '/assets/dragon-slayers-logo.png', alt: '',
    });
    expect(find(first.root, (element) => element.className === 'startup-progress')?.attributes['aria-hidden']).toBe('true');
    expect(find(first.root, (element) => element.textContent === 'Chargement des tâches et des pull requests…')).toBeDefined();
    expect(storage.has('nexus-fondftq:startup-instance')).toBe(false);
    pending.resolve(response({ ...dashboard, azureConnectionRevision: 'revision-a' }));
    await vi.waitFor(() => expect(find(first.root, (element) => element.className === 'startup-screen')).toBeUndefined());
    expect(storage.get('nexus-fondftq:startup-instance')).toBe('instance-a');
    expect(session.has('copilot-hub:azure-dashboard')).toBe(true);

    const refresh = deferred<Response>();
    const reloaded = app((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response(state));
      if (path.endsWith('/api/setup')) return Promise.resolve(response({ organization: '', configPath: '', checks: [] }));
      if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: 'pat', connected: true }));
      if (path.endsWith('/api/connections/copilot')) return Promise.resolve(response({ connected: false }));
      if (path.endsWith('/api/statistics')) return Promise.resolve(response({ status: 'idle', statistics: null }));
      return refresh.promise;
    }, session, storage);
    await reloaded.init();
    expect(find(reloaded.root, (element) => element.className === 'startup-screen')).toBeUndefined();
    expect(find(reloaded.root, (element) => element.textContent === 'Test')).toBeDefined();
    refresh.resolve(response({ ...dashboard, azureConnectionRevision: 'revision-a' }));
    await reloaded.refreshAzure();

    const newTab = app(async (input) => String(input).endsWith('/api/state')
      ? response(state) : response({ ...dashboard, azureConnectionRevision: 'revision-a' }), new Map(), storage);
    await newTab.init();
    expect(find(newTab.root, (element) => element.className === 'startup-screen')).toBeUndefined();

    const restarted = deferred<Response>();
    const next = app((input) => String(input).endsWith('/api/state')
      ? Promise.resolve(response({ ...state, instanceId: 'instance-b', azureConnectionRevision: 'revision-b' }))
      : restarted.promise, session, storage);
    await next.init();
    expect(find(next.root, (element) => element.className === 'startup-screen')).toBeDefined();
    expect(find(next.root, (element) => element.textContent === 'Test')).toBeUndefined();
    restarted.resolve(response({ ...dashboard, azureConnectionRevision: 'revision-b' }));
    await vi.waitFor(() => expect(storage.get('nexus-fondftq:startup-instance')).toBe('instance-b'));
  });

  it('change la phrase entre deux démarrages et la garde pendant le chargement', async () => {
    const storage = new Map<string, string>();
    const statePending = deferred<Response>();
    const azurePending = deferred<Response>();
    const first = app((input) => String(input).endsWith('/api/state') ? statePending.promise : azurePending.promise,
      new Map(), storage);
    const init = first.init();
    const phrase = find(first.root, (element) => element.className === 'startup-description')?.children[0]?.textContent;
    expect(phrase).toBeTruthy();
    statePending.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' }));
    await init;
    expect(find(first.root, (element) => element.className === 'startup-description')?.children[0]?.textContent).toBe(phrase);

    const second = app(() => azurePending.promise, new Map(), storage);
    void second.init();
    const nextPhrase = find(second.root, (element) => element.className === 'startup-description')?.children[0]?.textContent;
    expect(nextPhrase).toBeTruthy();
    expect(nextPhrase).not.toBe(phrase);
  });

  it('garde le démarrage 2,5 secondes même si Azure répond immédiatement', async () => {
    const timers = new Map<number, () => void>();
    const storage = new Map<string, string>();
    const ui = app(async (input) => String(input).endsWith('/api/state')
      ? response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' })
      : response({ ...dashboard, azureConnectionRevision: 'a' }), undefined, storage, {
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    await ui.init();
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeDefined();
    expect(timers.has(2500)).toBe(true);
    timers.get(2500)!();
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined();
    expect(storage.get('nexus-fondftq:startup-instance')).toBe('instance-a');
    expect(timers.has(2500)).toBe(false);
  });

  it('garde le démarrage affiché jusqu’à la fin du chargement Azure, même après 4 secondes', async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred<Response>();
      const ui = app((input) => {
        if (String(input).endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' }));
        if (String(input).endsWith('/api/azure-devops')) return pending.promise;
        return Promise.resolve(response({}));
      }, undefined, undefined, {
        setTimeout: (callback, delay) => Number(setTimeout(callback, delay)),
        clearTimeout: (id) => clearTimeout(id),
      });
      await ui.init();
      await vi.advanceTimersByTimeAsync(5000);
      expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeDefined();
      expect(find(ui.root, (element) => element.className === 'startup-status')?.textContent).toBe('Chargement des tâches et des pull requests…');
      expect(namedButton(ui.root, 'Continuer pendant le chargement').hidden).toBe(false);
      pending.resolve(response({ ...dashboard, azureConnectionRevision: 'a' }));
      await ui.refreshAzure();
      expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined();
      expect(find(ui.root, (element) => element.textContent === 'Test')).toBeDefined();
      expect(find(ui.root, (element) => element.textContent === 'Chargement Azure DevOps en cours…')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('continue d’attendre la configuration essentielle sans message de lenteur', async () => {
    const timers = new Map<number, () => void>();
    const pendingState = deferred<Response>();
    const pendingAzure = deferred<Response>();
    const ui = app((input) => {
      if (String(input).endsWith('/api/state')) return pendingState.promise;
      if (String(input).endsWith('/api/azure-devops')) return pendingAzure.promise;
      return Promise.resolve(response({}));
    }, undefined, undefined, {
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    const initialization = ui.init();
    timers.get(2500)!();
    expect(timers.has(4000)).toBe(false);
    expect(find(ui.root, (element) => element.textContent === 'Préparation de l’application…')).toBeDefined();
    pendingState.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' }));
    await initialization;
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeDefined();
    pendingAzure.resolve(response({ ...dashboard, azureConnectionRevision: 'a' }));
    await vi.waitFor(() => expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined());
  });

  it('permet de continuer pendant le chargement sans reprendre la navigation', async () => {
    const pending = deferred<Response>();
    const ui = app((input) => String(input).endsWith('/api/state')
      ? Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' }))
      : pending.promise);
    await ui.init();
    namedButton(ui.root, 'Continuer pendant le chargement').listeners.click!();
    ui.navigate('help');
    pending.resolve(response({ ...dashboard, azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    expect(ui.state.activeNav).toBe('help');
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined();
  });

  it('quitte le démarrage et affiche une erreur si Azure est indisponible', async () => {
    const ui = app((input) => Promise.resolve(String(input).endsWith('/api/state')
      ? response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' })
      : response({ error: 'indisponible' }, 502)));
    await ui.init();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent.includes('indisponible'))).toBeDefined());
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined();
    // After init succeeds, the overview is displayed with Azure error message, but no Réessayer button
    // The layout shows the error message and Actualiser button is still in the main header
    expect(find(ui.root, (element) => element.textContent.includes('Impossible de préparer'))).toBeUndefined();
  });

  it('affiche l’erreur Azure si la requête échoue après une attente prolongée', async () => {
    const timers = new Map<number, () => void>();
    const pending = deferred<Response>();
    const ui = app((input) => {
      if (String(input).endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' }));
      if (String(input).endsWith('/api/azure-devops')) return pending.promise;
      return Promise.resolve(response({}));
    }, undefined, undefined, {
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    await ui.init();
    timers.get(2500)!();
    expect(timers.has(4000)).toBe(false);
    pending.resolve(response({ error: 'Azure indisponible' }, 502));
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent.includes('Azure indisponible'))).toBeDefined());
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined();
    // After init succeeds, the overview is displayed with Azure error message
    // No Réessayer button in this case - just error message
  });

  it('propose de réessayer si l’état initial est inaccessible', async () => {
    let failed = false;
    const ui = app(async (input) => {
      if (String(input).endsWith('/api/state')) {
        if (!failed) { failed = true; return response({ error: 'Serveur indisponible' }, 502); }
        return response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'instance-a' });
      }
      return response({ ...dashboard, azureConnectionRevision: 'a' });
    });
    await ui.init();
    expect(find(ui.root, (element) => element.textContent.includes('Serveur indisponible'))).toBeDefined();
    expect(find(ui.root, (element) => element.className === 'startup-progress')).toBeUndefined();
    namedButton(ui.root, 'Réessayer').listeners.click!();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Test')).toBeDefined());
  });

  it('salue le premier prénom avec un nom accessible stable et une illustration décorative', async () => {
    const ui = app(async (input) => String(input).endsWith('/api/state')
      ? response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' })
      : response({ ...dashboard, displayName: '  Bryan   Mevo  ', azureConnectionRevision: 'a' }));
    await ui.init();
    await ui.refreshAzure();
    const header = find(ui.root, (element) => element.className === 'page-header')!;
    expect(find(header, (element) => element.tag === 'h1'
      && element.attributes['aria-label'] === 'Bonjour Slayer Bryan')).toBeDefined();
    expect(find(header, (element) => element.className === 'greeting-scene')?.attributes['aria-hidden']).toBe('true');
    expect(find(ui.root, (element) => element.className === 'topbar'
      && !!find(element, (child) => child.textContent.startsWith('Bonjour Slayer')))).toBeUndefined();
  });

  it('affiche Overview quand le nom est inconnu et conserve les titres des autres vues', () => {
    const ui = app(vi.fn());
    ui.renderOverview({ refresh: false });
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Overview');
    ui.state.azure = { ...dashboard, displayName: 'Camille Exemple' };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    expect(find(ui.root, (element) => element.tag === 'h1')?.children[0]?.textContent).toBe('Éléments de travail');
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    expect(find(ui.root, (element) => element.tag === 'h1')?.children[0]?.textContent).toBe('Pull requests');
  });

  it('actualise le titre de l’accueil lorsque le nom arrive en arrière-plan', async () => {
    const pending = deferred<Response>();
    const ui = app((input) => String(input).endsWith('/api/azure-devops')
      ? pending.promise
      : Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' })));
    await ui.init();
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Overview');
    pending.resolve(response({ ...dashboard, displayName: 'Camille Exemple', azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.tag === 'h1'
      && element.attributes['aria-label'] === 'Bonjour Slayer Camille')).toBeDefined();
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

    const nextFetch = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response(apiState));
      if (path.endsWith('/api/setup')) return Promise.resolve(response({ organization: '', configPath: '', checks: [] }));
      if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: 'pat', connected: true }));
      if (path.endsWith('/api/connections/copilot')) return Promise.resolve(response({ connected: false }));
      if (path.endsWith('/api/statistics')) return Promise.resolve(response({ status: 'idle', statistics: null }));
      return pending.promise;
    });
    const reloaded = app(nextFetch, session);
    await reloaded.init();
    expect(find(reloaded.root, (element) => element.textContent === 'Test')).toBeDefined();
    expect(find(reloaded.root, (element) => element.textContent === 'Dragon Board')).toBeDefined();
    expect(find(reloaded.root, (element) => element.textContent.includes('Azure DevOps en cours'))).toBeUndefined();
    expect(nextFetch.mock.calls.filter(([input]) => String(input).endsWith('/api/azure-devops'))).toHaveLength(1);
    const request = reloaded.refreshAzure();
    pending.resolve(response({
      ...dashboard,
      workItems: [{ ...dashboard.workItems[0], title: 'Mis à jour' }],
      azureConnectionRevision: revision,
    }));
    await request;
    expect(find(reloaded.root, (element) => element.textContent === 'Mis à jour')).toBeDefined();
    expect(readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')).toContain('<title>Dragon Board</title>');
  });

  it('ne restaure pas le cache après un changement de connexion dans un autre onglet', async () => {
    const key = 'copilot-hub:azure-dashboard';
    const session = new Map([[key, JSON.stringify({ revision: 'ancienne', dashboard })]]);
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'nouvelle' }));
      if (path.endsWith('/api/setup')) return Promise.resolve(response({ organization: '', configPath: '', checks: [] }));
      if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: 'pat', connected: true }));
      if (path.endsWith('/api/connections/copilot')) return Promise.resolve(response({ connected: false }));
      if (path.endsWith('/api/statistics')) return Promise.resolve(response({ status: 'idle', statistics: null }));
      return pending.promise;
    });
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

  it('accueille un nouveau poste avec les premiers pas sans charger Azure DevOps', async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a', instanceId: 'neuf' }));
      if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: 'none', connected: false }));
      if (path.endsWith('/api/connections/copilot')) return Promise.resolve(response({ connected: false }));
      if (path.endsWith('/api/statistics')) return Promise.resolve(response({ status: 'idle', statistics: null }));
      return Promise.resolve(response({ organization: '', configPath: '', checks: [] }));
    });
    const ui = app(fetchMock);
    await ui.init();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Bienvenue, Slayer')).toBeDefined());
    expect(find(ui.root, (element) => element.className === 'startup-screen')).toBeUndefined();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/azure-devops'))).toHaveLength(0);
    find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Ouvrir Connexions'))!.listeners.click!();
    expect(ui.state.activeNav).toBe('connexions');
  });

  it('lance la collecte des statistiques, suit la progression et affiche badges et forces', async () => {
    const workload = (missions: number) => ({ missions, hours: missions * 4, pullRequests: 1, reviews: 2 });
    const week = (start: string, points: number) => ({ start, byWorkload: {
      'logic-app': { points, hours: 0 }, 'azure-function': { points: 0, hours: 0 },
      microservice: { points: 0, hours: 0 }, other: { points: 0, hours: 0 },
    } });
    const statistics = {
      totals: { missions: 14, bugs: 6, hours: 56, pullRequests: 4, reviews: 8 },
      workloads: { 'logic-app': workload(12), 'azure-function': workload(0), microservice: workload(2), other: workload(0) },
      strengths: ['logic-app', 'microservice'], recentFocus: ['microservice'],
      weeks: Array.from({ length: 12 }, (_, index) => week(`2026-${String(index + 1).padStart(2, '0')}-05`, index)),
      badges: [
        { id: 'logic-app', name: 'Dompteur de Logic Apps', unit: 'missions', tier: 3, tierName: 'Chevalier', value: 12, next: 25 },
        { id: 'reviews', name: 'Gardien des revues', unit: 'revues', tier: 0, tierName: null, value: 0, next: 3 },
      ],
    };
    const polls: Array<() => void> = [];
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/statistics') && init?.method === 'POST') {
        return Promise.resolve(response({ status: 'running', firstSync: true, progress: 'Projet Test : 120 éléments', statistics: null }, 202));
      }
      return Promise.resolve(response({ status: 'completed', firstSync: false, syncedAt: '2026-12-10T15:00:00Z', warnings: [], statistics }));
    });
    const ui = app(fetchMock, undefined, undefined, {
      setTimeout: (callback, delay) => { if (delay === 1500) polls.push(callback); return delay; },
    });
    Object.assign(ui.state, { azureDevOpsConnected: true, azureConnectionRevision: 'a' });
    ui.navigate('statistics');
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Projet Test : 120 éléments')).toBeDefined());
    expect(find(ui.root, (element) => element.textContent === 'Première analyse de ton historique')).toBeDefined();
    expect(JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')![1]?.body))).toEqual({ refresh: false });
    polls.shift()!();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Dompteur de Logic Apps')).toBeDefined());
    expect(find(ui.root, (element) => element.textContent === 'Chevalier')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Ta spécialité : Logic App.')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent.startsWith('Ces 2 dernières semaines : surtout Microservice.'))).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === 'Encore 3 pour Écuyer')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === '1/2')).toBeDefined();
    expect(polls).toHaveLength(0);
  });

  it('invite à connecter Azure DevOps quand les statistiques le demandent', async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(response(
      { error: 'Connecte Azure DevOps dans Connexions et outils.', code: 'not-connected' }, 409)));
    const ui = app(fetchMock);
    Object.assign(ui.state, { azureDevOpsConnected: true, azureConnectionRevision: 'a' });
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Bienvenue, Slayer')).toBeDefined());
    expect(find(ui.root, (element) => element.tag === 'button' && element.children.some((child) => child.textContent === 'Actualiser'))?.disabled).toBe(true);
    ui.openStatistics();
    expect(fetchMock).toHaveBeenCalledTimes(2);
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
    const disconnect = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Déconnecter Azure DevOps'));
    expect(disconnect).toBeDefined();
    await disconnect!.listeners.click!();
    expect(session.has('copilot-hub:azure-dashboard')).toBe(false);
    expect(ui.state.azure).toBeNull();
    expect(find(ui.root, (element) => element.className === 'connection-methods')?.open).toBe(true);
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.tag === 'h1')?.textContent).toBe('Overview');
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
    expect(find(ui.root, (element) => element.textContent.startsWith('Bonjour Slayer'))).toBeUndefined();
    pending.resolve(response({ ...dashboard, displayName: 'Camille Exemple', azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    expect(find(ui.root, (element) => element.textContent.startsWith('Bonjour Slayer'))).toBeUndefined();
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.tag === 'h1'
      && element.attributes['aria-label'] === 'Bonjour Slayer Camille')).toBeDefined();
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
    ui.navigate('overview');
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Bonjour Slayer Nouveau' && !element.hidden)).toBeDefined();
  });

  it('lance la connexion Microsoft dans le hub et indique son attente', async () => {
    const pending = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/connections/azure-devops') && init?.method === 'POST') return pending.promise;
      return Promise.resolve(response({ method: 'none', connected: false }));
    });
    const ui = app(fetchMock);
    await ui.renderConnections();
    const button = namedButton(ui.root, 'Se connecter avec Microsoft');
    const attempt = button.listeners.click!();
    expect(button.disabled).toBe(true);
    expect(find(ui.root, (element) => element.textContent.includes('Termine la connexion dans le navigateur Microsoft'))).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/connections/azure-devops', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ method: 'browser' }),
    }));
    pending.resolve(response({ method: 'cli', connected: true, azureConnectionRevision: 'b' }));
    await attempt;
    expect(button.disabled).toBe(false);
    expect(find(ui.root, (element) => element.textContent === 'Connecté à Azure DevOps · Azure CLI')).toBeDefined();
    expect(find(ui.root, (element) => element.className === 'connection-methods')?.open).toBe(false);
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

    const ids = (elements: Element[]) => elements.map((row) => {
      const id = find(row, (element) => element.className === 'c-id')?.children[0];
      return id?.children[0]?.textContent || id?.textContent;
    });
    const rack = () => find(ui.root, (element) => element.attributes.role === 'table' && element.attributes['aria-label'] === 'Éléments de travail')!;
    expect(ids(rack().children.slice(1))).toEqual(['#2', '#4', '#10', '#3']);
    const parent = rack().children[3]!;
    expect(ids(parent.children[1]!.children)).toEqual(['#12', '#11']);
    const all = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Tous (5)'));
    expect(all).toBeDefined();
    all!.listeners.click!();
    expect(ids(rack().children.slice(1))).toEqual(['#2', '#4', '#10', '#3', '#99']);
    expect(find(rack().children[5]!, (element) => element.className === 'clip')).toBeDefined();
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
    expect(countFor('Sans mise à jour (7 j et plus)')).toBeUndefined();
    expect(countFor('Mis à jour récemment')).toBeUndefined();
    const filter = find(ui.root, (element) => element.tag === 'button'
      && element.children.some((child) => child.textContent === 'Dans ma cour (3)'));
    expect(filter).toBeDefined();
    expect(filter!.className).toBe('filter-chip active');
    expect(find(ui.root, (element) => element.textContent === '#10')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === '#40')).toBeUndefined();
    expect(find(ui.root, (element) => element.textContent === '#20')).toBeDefined();
    expect(find(ui.root, (element) => element.textContent === '#21')).toBeDefined();
    expect(find(ui.root, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #20 :'))).toBeDefined();
    expect(find(ui.root, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #21 :'))).toBeUndefined();
    expect(find(ui.root, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #30 :'))).toBeDefined();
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
    expect(find(parent!.children[0]!, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #10 :'))).toBeDefined();
    expect(find(children, (element) => (element.attributes['aria-label'] || '').startsWith('Analyse de #11 :'))).toBeUndefined();
    const toggle = find(parent!, (element) => element.className === 'work-item-disclosure')!;
    const title = find(parent!, (element) => element.className === 'c-title')!;
    const titleButton = find(title, (element) => element.className === 'work-item-title-link' && element.tag === 'button')!;
    expect(titleButton?.tag).toBe('button');
    const parentId = find(parent!.children[0]!, (element) => element.tag === 'a' && element.attributes.href === 'https://example.com/10')!;
    expect(parentId.children[0]?.textContent).toBe('#10');
    expect(parentId.attributes.target).toBe('_blank');
    const childId = find(children, (element) => element.tag === 'a' && element.attributes.href === 'https://example.com/11')!;
    expect(childId.children[0]?.textContent).toBe('#11');
    expect(find(parent!, (element) => element.tag === 'button' && element.children.some((child) => child.textContent === 'Analyse'))).toBeUndefined();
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
      && element.children.some((child) => child.textContent === 'Déconnecter Azure DevOps'));
    expect(disconnect).toBeDefined();
    await disconnect!.listeners.click!();
    pending.resolve(response(dashboard));
    await request;
    expect(ui.state.azure).toBeNull();
    expect(ui.state.activeNav).toBe('connexions');
  });
});

describe('fonctionnalités et investigations automatiques', () => {
  const feature = { id: 'autoInvestigation', name: 'Investigation automatique', description: 'Analyse des bugs', enabled: false };
  const featureStatus = (root: Element) => find(find(root, (element) => element.className === 'card features-card')!, (element) => element.attributes.role === 'status')!;
  const navButton = (root: Element, label: string) => find(root, (element) => element.tag === 'button' && element.attributes['aria-label'] === label)!;

  it('demande explicitement la cible, permet annulation, erreur et reprise sans double sauvegarde', async () => {
    const auto = { id: 'autoRecentDeployment', name: 'Vérification automatique des MR récentes', description: 'PR récentes', enabled: false };
    const pending = deferred<Response>();
    let saves = 0;
    const fetchMock = vi.fn<typeof fetch>(async (_input, options) => {
      if (options?.method === 'PUT') {
        saves++;
        if (saves === 1) return pending.promise;
        return response({ azureConnectionRevision: 'rev', autoDeploymentEnvironment: 'TI MIG', features: [{ ...auto, enabled: true }] });
      }
      return response({ azureConnectionRevision: 'rev', autoDeploymentEnvironment: null, features: [auto] });
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'rev';
    ui.state.azure = { ...dashboard, accountKey: 'compte-a' };
    ui.navigate('features');
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes.role === 'switch')).toBeDefined());
    const control = find(ui.root, (el) => el.attributes.role === 'switch')!;
    control.checked = true; control.listeners.change!();
    let dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    expect(control.checked).toBe(false);
    expect(find(dialog, (el) => el.tag === 'select')!.value).toBe('');
    namedButton(dialog, 'Annuler').listeners.click!();
    expect(control.checked).toBe(false);
    control.checked = true; control.listeners.change!();
    dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    const form = find(dialog, (el) => el.tag === 'form')!;
    await form.listeners.submit!();
    expect(saves).toBe(0);
    expect(find(dialog, (el) => el.textContent.includes('Choisis un environnement'))).toBeDefined();
    find(dialog, (el) => el.tag === 'select')!.value = 'TI MIG';
    const saving = form.listeners.submit!();
    await form.listeners.submit!();
    expect(saves).toBe(1);
    expect(namedButton(dialog, 'Annuler').disabled).toBe(true);
    pending.resolve(response({ error: 'Refus temporaire' }, 503));
    await saving;
    expect(find(dialog, (el) => el.textContent.includes('Refus temporaire'))).toBeDefined();
    await form.listeners.submit!();
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))).toEqual({
      autoRecentDeployment: true, autoDeploymentEnvironment: 'TI MIG', azureConnectionRevision: 'rev',
    });
    expect(find(ui.root, (el) => el.attributes.role === 'switch')!.checked).toBe(true);
    expect(find(ui.root, (el) => el.children.some((c) => c.textContent === 'Environnement choisi : TI MIG'))).toBeDefined();
    namedButton(ui.root, 'Modifier l’environnement').listeners.click!();
    dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    expect(find(dialog, (el) => el.tag === 'select')!.value).toBe('TI MIG');
    ui.state.azureConnectionRevision = 'autre';
    await find(dialog, (el) => el.tag === 'form')!.listeners.submit!();
    expect(saves).toBe(2);
    expect(find(dialog, (el) => el.textContent.includes('connexion Azure DevOps a changé'))).toBeDefined();
  });

  it('affiche les états automatiques courants, priorise les résultats et arrête le polling hors vue', async () => {
    const now = new Date();
    const old = new Date(now); old.setDate(old.getDate() - 7);
    const make = (id: number, date: Date) => ({ id, title: `PR ${id}`, status: 'completed', creationDate: date.toISOString(), project: 'Projet', repository: 'Repo', url: 'https://example.com' });
    let calls = 0;
    let poll: (() => void) | undefined;
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/history')) return response({ azureConnectionRevision: 'rev', startDate: old.toISOString(), endDate: now.toISOString(), errors: [], pullRequests: [make(1, now), make(2, now), make(3, now), make(4, old)] });
      if (String(input).includes('/copilot/deployments?')) {
        calls++;
        const ids = new URL(String(input), 'http://localhost').searchParams.get('ids')!.split(',');
        return response({ azureConnectionRevision: 'rev', autoDeploymentEnabled: true,
          deployments: Object.fromEntries(ids.map((id) => [id, id === '3' ? { status: 'completed', verdict: 'deployed' } : null])),
          autoDeployments: Object.fromEntries(ids.map((id) => [id, { state: id === '2' ? 'blocked' : 'queued', reason: 'Raison locale', updatedAt: now.toISOString() }])),
        });
      }
      return response({});
    });
    const ui = app(fetchMock, undefined, undefined, { setTimeout: (callback, delay) => { if (delay === 5000) poll = callback; return delay; } });
    ui.state.azureConnectionRevision = 'rev';
    ui.state.azure = { ...dashboard, workItems: [], accountKey: 'compte-a' };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Configuration requise')).toBeDefined());
    expect(find(ui.root, (el) => el.textContent === 'En attente')?.attributes.title).toBe('Raison locale');
    expect(find(ui.root, (el) => el.textContent === 'Déployé')).toBeDefined();
    expect(poll).toBeDefined();
    const before = calls;
    poll!();
    await vi.waitFor(() => expect(calls).toBe(before + 1));
    namedButton(ui.root, 'Plus ancien').listeners.click!();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'À vérifier')).toBeDefined());
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('ids=4'))).toBe(true);
    ui.navigate('help');
    const stopped = calls;
    poll?.();
    await Promise.resolve();
    expect(calls).toBe(stopped);
  });

  it('désactive sans cible et ignore une sauvegarde revenue après changement de compte', async () => {
    const auto = { id: 'autoRecentDeployment', name: 'Vérification automatique des MR récentes', description: 'PR récentes', enabled: true };
    const pending = deferred<Response>();
    let active = true;
    const fetchMock = vi.fn<typeof fetch>(async (_input, options) => {
      if (options?.method === 'PUT') {
        const body = JSON.parse(String(options.body));
        if (body.autoRecentDeployment) return pending.promise;
        active = false;
      }
      return response({ azureConnectionRevision: 'rev', autoDeploymentEnvironment: 'TI', features: [{ ...auto, enabled: active }] });
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'a' };
    ui.state.azureConnectionRevision = 'rev';
    ui.navigate('features');
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes.role === 'switch')).toBeDefined());
    const control = find(ui.root, (el) => el.attributes.role === 'switch')!;
    control.checked = false;
    await control.listeners.change!();
    expect(JSON.parse(String(fetchMock.mock.calls.at(-1)?.[1]?.body))).toEqual({ autoRecentDeployment: false });
    const disabled = find(ui.root, (el) => el.attributes.role === 'switch')!;
    disabled.checked = true; disabled.listeners.change!();
    const dialog = find(ui.root, (el) => el.tag === 'dialog' && el.open)!;
    expect(find(dialog, (el) => el.tag === 'select')!.value).toBe('TI');
    const saving = find(dialog, (el) => el.tag === 'form')!.listeners.submit!();
    ui.state.azureConnectionRevision = 'autre';
    pending.resolve(response({ azureConnectionRevision: 'rev', autoDeploymentEnvironment: 'TI', features: [auto] }));
    await saving;
    expect(find(dialog, (el) => el.textContent.includes('connexion Azure DevOps a changé'))).toBeDefined();
    expect(disabled.checked).toBe(false);
  });

  it('affiche une erreur automatique dans l’historique sans masquer un verdict existant', async () => {
    const now = new Date();
    const ui = app(async (input) => {
      if (String(input).endsWith('/history')) return response({ azureConnectionRevision: 'rev', startDate: now.toISOString(), endDate: now.toISOString(), errors: [],
        pullRequests: [1, 2].map((id) => ({ id, title: 'PR', status: 'completed', creationDate: now.toISOString(), project: 'Projet', repository: 'Repo', url: 'https://example.com' })) });
      if (String(input).includes('/copilot/deployments?')) return response({ azureConnectionRevision: 'rev', autoDeploymentEnabled: true,
        autoDeploymentError: 'Service local indisponible', autoDeployments: {}, deployments: { 1: null, 2: { status: 'completed', verdict: 'deployed' } } });
      return response({});
    });
    ui.state.azureConnectionRevision = 'rev';
    ui.state.azure = { ...dashboard, workItems: [], accountKey: 'a' };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent.includes('Service local indisponible'))).toBeDefined());
    expect(find(ui.root, (el) => el.textContent === 'Statut indisponible')).toBeDefined();
    expect(find(ui.root, (el) => el.textContent === 'Déployé')).toBeDefined();
  });

  it('reconnecte un vrai traitement automatique et laisse la permission à la personne', async () => {
    const now = new Date();
    const job = { id: 'local', status: 'running', environment: 'TI', output: '', html: '', log: [],
      permission: { id: 'permission-locale', details: 'Lecture locale' } };
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).endsWith('/history')) return response({ azureConnectionRevision: 'rev', startDate: now.toISOString(), endDate: now.toISOString(), errors: [],
        pullRequests: [{ id: 9, title: 'PR', status: 'completed', creationDate: now.toISOString(), project: 'Projet', repository: 'Repo', url: 'https://example.com' }] });
      if (String(input).includes('/copilot/deployments?')) return response({ azureConnectionRevision: 'rev', autoDeploymentEnabled: true, autoDeployments: {}, deployments: { 9: job } });
      if (String(input).includes('/copilot/pullrequests/9/deploiement')) return response({ job });
      return response({});
    });
    const ui = app(fetchMock);
    ui.state.azureConnectionRevision = 'rev';
    ui.state.azure = { ...dashboard, workItems: [], accountKey: 'a' };
    ui.renderOverview({ focus: 'pullrequests', refresh: false });
    await ui.refreshPullRequestHistory();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Copilot attend ton autorisation.')).toBeDefined());
    expect(namedButton(ui.root, 'Autoriser une fois')).toBeDefined();
    expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(false);
  });

  it('ouvre IA Feature flags dans Compte, avec le composant partagé, sans attendre les connexions', async () => {
    const pending = deferred<Response>();
    let featureLoads = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input) => input === '/api/features'
      ? ++featureLoads === 1 ? pending.promise : response({ features: [feature] })
      : response({}));
    const ui = app(fetchMock);
    ui.state.azureDevOpsConnected = false;
    ui.navigate('features');
    expect(ui.state.activeNav).toBe('features');
    const nav = find(ui.root, (element) => element.className === 'rail')!;
    const entry = find(nav, (element) => element.attributes['aria-label'] === 'IA Feature flags')!;
    expect(entry.attributes['aria-current']).toBe('page');
    const compteGroup = find(nav, (element) => element.className === 'nav-group' && element.children.some((child) => child.tag === '#text' && child.textContent === 'Compte'));
    expect(compteGroup?.children.some((child) => child.tag === '#text' && child.textContent === 'Compte')).toBe(true);
    expect(find(ui.root, (element) => element.tag === 'h1' && element.children[0]?.textContent === 'IA Feature flags')).toBeDefined();
    expect(featureStatus(ui.root).textContent).toBe('Chargement des fonctionnalités…');
    expect(fetchMock.mock.calls.map(([input]) => input)).toEqual(['/api/features']);
    pending.resolve(response({ features: [feature] }));
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.role === 'switch')).toBeDefined());
    expect(find(ui.root, (element) => element.className === 'ui-switch')).toBeDefined();
    expect(find(ui.root, (element) => element.attributes.role === 'switch')?.className).toBe('ui-switch-control');
    await navButton(ui.root, 'Connexions').listeners.click!();
    expect(find(ui.root, (element) => element.className === 'card features-card')).toBeUndefined();
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/features')).toHaveLength(1);
    navButton(ui.root, 'IA Feature flags').listeners.click!();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.role === 'switch')).toBeDefined());
    expect(ui.state.activeNav).toBe('features');
    expect(fetchMock.mock.calls.filter(([input]) => input === '/api/features')).toHaveLength(2);
  });

  it.each([403, 500])('conserve la valeur et le focus après un refus de sauvegarde HTTP %s, puis permet de réessayer', async (status) => {
    const pending = deferred<Response>();
    let failed = false;
    const fetchMock = vi.fn<typeof fetch>(async (_input, options) => {
      if (options?.method === 'PUT') {
        if (!failed) { failed = true; return pending.promise; }
        return response({ features: [{ ...feature, enabled: true }, { ...feature, id: 'other', name: 'Autre fonctionnalité' }] });
      }
      return response({ features: [feature, { ...feature, id: 'other', name: 'Autre fonctionnalité' }] });
    });
    const ui = app(fetchMock);
    ui.navigate('features');
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.role === 'switch')).toBeDefined());
    const control = find(ui.root, (element) => element.attributes['aria-label'] === feature.name)!;
    control.focus();
    control.checked = true;
    const saving = control.listeners.change!();
    expect(control.disabled).toBe(true);
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Autre fonctionnalité')?.disabled).toBe(true);
    expect(featureStatus(ui.root).textContent).toBe('Enregistrement…');
    pending.resolve(response({ error: 'Modification refusée' }, status));
    await saving;
    expect(control.checked).toBe(false);
    expect(control.disabled).toBe(false);
    expect(Element.activeElement).toBe(control);
    expect(featureStatus(ui.root).textContent).toContain('Modification refusée');
    control.checked = true;
    await control.listeners.change!();
    const saved = find(ui.root, (element) => element.attributes['aria-label'] === feature.name)!;
    expect(saved.checked).toBe(true);
    expect(saved.disabled).toBe(false);
    expect(Element.activeElement).toBe(saved);
  });

  it('annonce les erreurs de chargement, offre Réessayer et conserve l’état vide', async () => {
    let calls = 0;
    const fetchMock = vi.fn<typeof fetch>(async () => ++calls === 1
      ? response({ error: 'Service indisponible' }, 503)
      : response({ features: [] }));
    const ui = app(fetchMock);
    ui.navigate('features');
    await vi.waitFor(() => expect(namedButton(ui.root, 'Réessayer').hidden).toBe(false));
    expect(featureStatus(ui.root).textContent).toContain('Fonctionnalités indisponibles');
    await namedButton(ui.root, 'Réessayer').listeners.click!();
    await vi.waitFor(() => expect(featureStatus(ui.root).textContent).toBe('Aucune fonctionnalité disponible.'));
    expect(namedButton(ui.root, 'Réessayer').hidden).toBe(true);
  });

  it('recharge la politique des dépôts après désactivation sans réutiliser le suivi de recherche précédent', async () => {
    let enabled = true;
    const repository = { id: 'alpha', name: 'depot-fictif', url: 'https://fstq.visualstudio.com/Code/_git/alpha' };
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input) === '/api/features') {
        if (options?.method === 'PUT') enabled = JSON.parse(String(options.body)).autoRepositoryDetection;
        return response({ features: [{ id: 'autoRepositoryDetection', name: 'Détection automatique des dépôts', description: 'Recherche des dépôts', enabled }] });
      }
      if (String(input) === '/api/azure-devops/repositories') return response({
        status: 'completed', total: 1, processed: 1, copilotCalls: 0, cacheHits: 0, warnings: [],
        azureConnectionRevision: null, autoRepositoryDetection: enabled,
        items: { 1: { accepted: enabled, reason: '', matches: [{ repository, source: 'copilot', reason: 'Suggestion.' }] } },
      });
      return response({});
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent === 'Détecté automatiquement · Copilot')).toBeDefined());
    ui.navigate('features');
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.role === 'switch')).toBeDefined());
    const control = find(ui.root, (element) => element.attributes.role === 'switch')!;
    control.checked = false;
    await control.listeners.change!();
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.textContent.includes('Détection automatique désactivée. Tes validations'))).toBeDefined());
    expect(find(ui.root, (element) => element.textContent.includes('Active-la dans Compte → IA Feature flags.'))).toBeDefined();
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/azure-devops/repositories')).toHaveLength(2);
    expect(find(ui.root, (element) => element.textContent === 'Détecté automatiquement · Copilot')).toBeUndefined();
  });

  it('liste les fonctionnalités et enregistre le changement par PUT', async () => {
    let enabled = false;
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      if (String(input) === '/api/features') {
        if (options?.method === 'PUT') enabled = JSON.parse(String(options.body)).autoInvestigation;
        return response({ features: [{ ...feature, enabled }] });
      }
      return response({});
    });
    const ui = app(fetchMock);
    ui.navigate('features');
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.role === 'switch')).toBeDefined());
    const control = find(ui.root, (element) => element.attributes.role === 'switch')!;
    expect(control.checked).toBe(false);
    control.checked = true;
    await control.listeners.change!();
    expect(fetchMock).toHaveBeenCalledWith('/api/features', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ autoInvestigation: true }) }));
    expect(find(ui.root, (element) => element.attributes.role === 'switch')?.checked).toBe(true);
    await ui.renderConnections();
    expect(find(ui.root, (element) => element.attributes.role === 'switch')).toBeUndefined();
    navButton(ui.root, 'IA Feature flags').listeners.click!();
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.role === 'switch')?.checked).toBe(true));
    const restored = find(ui.root, (element) => element.attributes.role === 'switch')!;
    restored.checked = false;
    await restored.listeners.change!();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/features', expect.objectContaining({ method: 'PUT', body: JSON.stringify({ autoInvestigation: false }) }));
    expect(find(ui.root, (element) => element.attributes.role === 'switch')?.checked).toBe(false);
  });

  it('affiche les statuts des bugs dans une colonne et programme le suivi', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes('/copilot/investigations?')) return response({ azureConnectionRevision: 'rev', investigations: {
        7: { job: { status: 'running', waitingPermission: true, progress: 'Permission Git' }, auto: null },
        8: { job: null, auto: { state: 'blocked', reason: 'Confirmer le dépôt' } },
      } });
      return response({});
    });
    const timer = vi.fn(() => 42);
    const ui = app(fetchMock, undefined, undefined, { setTimeout: timer });
    ui.state.azureConnectionRevision = 'rev';
    ui.state.azure = { ...dashboard, accountKey: 'test', contextParents: [], workItems: [
      { ...dashboard.workItems[0]!, id: 7, type: 'Bug' }, { ...dashboard.workItems[0]!, id: 8, type: 'Issue' },
      { ...dashboard.workItems[0]!, id: 9, type: 'User Story' },
    ] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => element.attributes.title === 'Permission Git')).toBeDefined());
    expect(find(ui.root, (element) => element.className === 'c-investigation' && element.children[0]?.textContent === 'Investigation')).toBeDefined();
    expect(find(ui.root, (element) => (element.attributes['aria-label']?.includes('Bloquée') ?? false) && element.attributes.title === 'Confirmer le dépôt')).toBeDefined();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes('ids=7,8'))).toBe(true);
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 10000);
  });
});

describe('investigation des bugs', () => {
  const hasText = (root: Element, text: string) => find(root, (element) => element.children.some((child) => child.tag === '#text' && child.textContent.includes(text)));

  it('affiche les fichiers réellement lus, le correctif et le repli des anciens rapports', () => {
    const ui = app(vi.fn());
    const code = ui.renderInvestigationCode({ filesRead: ['src/demo.json', 'src/sans-constat.ts'], report: { codeReview: [{ path: 'src/demo.json', finding: 'Valeur codée en dur.' }, { path: 'src/orphelin.ts', finding: 'Gestion d’erreur absente.' }] } });
    expect(hasText(code, 'src/demo.json')).toBeDefined();
    expect(hasText(code, 'Valeur codée en dur.')).toBeDefined();
    expect(hasText(code, 'src/sans-constat.ts')).toBeDefined();
    expect(hasText(code, 'src/orphelin.ts')).toBeDefined();
    const fileRows = find(code, (element) => element.className === 'inv-file-review')!;
    expect(fileRows.children).toHaveLength(3);
    expect(fileRows.children[1]?.children).toHaveLength(1);
    const action = vi.fn();
    const card = ui.renderInvestigationFix({ summary: 'Paramétrer la valeur.', confidence: 'low', baseBranch: 'origin/main', changes: [{ path: 'src/demo.json', change: 'Modifier la valeur.' }], tests: ['Tester le flux.'], risks: 'Régression possible.' }, action);
    expect(hasText(card, 'Faible')).toBeDefined();
    expect(hasText(card, 'Non appliqué')).toBeDefined();
    namedButton(card, 'Valider et implémenter le correctif').listeners.click!();
    expect(action).toHaveBeenCalledOnce();
    const old = ui.renderInvestigationFix(null, action);
    expect(hasText(old, 'Relance l’investigation')).toBeDefined();
    expect(find(old, (element) => element.tag === 'button')).toBeUndefined();
  });

  it('propose Investiguer sur un bug, demande et mémorise le clone, puis lance l’investigation en lecture seule', async () => {
    const repository = { id: 'r-la', name: 'la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r-la' };
    const bug = { id: 7, title: '[LA] Échec du workflow', state: 'Active', type: 'Bug', project: 'Projet', url: 'https://example.com/7', changedDate: '2026-12-01T00:00:00Z' };
    const task = { ...dashboard.workItems[0]!, type: 'User Story' };
    let cloneFound = false;
    const clone = () => cloneFound
      ? { status: 'found', repository, path: 'C:\\Depots\\la-demo', head: 'c'.repeat(40), dirty: true, source: 'saved', azureConnectionRevision: null }
      : { status: 'missing', repository, reason: 'Clone introuvable. Indique le chemin du clone local de la-demo.', azureConnectionRevision: null };
    const fetchMock = vi.fn<typeof fetch>(async (input, options) => {
      const path = String(input);
      if (path.endsWith('/clone')) {
        if (options?.method === 'POST') cloneFound = true;
        return response(clone());
      }
      if (path.endsWith('/investigation')) {
        return response({ azureConnectionRevision: null, job: options?.method === 'POST'
          ? { id: 'j', workItemId: 7, kind: 'investigation', status: 'running', createdAt: '', output: '', html: '', log: [], progress: 'Lecture du ticket…' }
          : null });
      }
      if (path.includes('/copilot/')) return response({ job: null });
      return response({
        status: 'completed', total: 2, processed: 2, copilotCalls: 0, cacheHits: 0, warnings: [], azureConnectionRevision: null,
        items: { 7: { reason: '', confirmed: true, matches: [{ repository, source: 'user', reason: 'Validé.' }] } },
      });
    });
    const ui = app(fetchMock);
    ui.state.azure = { ...dashboard, workItems: [task, bug], accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => (element.attributes['aria-label'] === 'Investiguer #7' || element.attributes['aria-label']?.startsWith('Investigation #7 :') === true))).toBeDefined());
    expect(find(ui.root, (element) => element.attributes['aria-label'] === 'Investiguer #1')).toBeUndefined();
    find(ui.root, (element) => (element.attributes['aria-label'] === 'Investiguer #7' || element.attributes['aria-label']?.startsWith('Investigation #7 :') === true))!.listeners.click!();
    expect(ui.state.activeNav).toBe('investigation:7');
    await vi.waitFor(() => expect(hasText(ui.root, 'Indique le chemin du clone local de la-demo.')).toBeDefined());
    const start = namedButton(ui.root, 'Lancer l’investigation');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(start.disabled).toBe(true);
    expect(fetchMock.mock.calls.some(([input, options]) => String(input).endsWith('/investigation') && options?.method === 'POST')).toBe(false);
    const input = find(ui.root, (element) => element.attributes['aria-label'] === 'Chemin du clone local')!;
    input.value = 'C:\\Depots\\la-demo';
    input.listeners.input!();
    await namedButton(ui.root, 'Vérifier et mémoriser').listeners.click!();
    const saved = fetchMock.mock.calls.find(([input, options]) => String(input).endsWith('/r-la/clone') && options?.method === 'POST')!;
    expect(JSON.parse(String(saved[1]?.body))).toEqual({ path: 'C:\\Depots\\la-demo' });
    await vi.waitFor(() => expect(hasText(ui.root, 'changements locaux non commités')).toBeDefined());
    await vi.waitFor(() => expect(start.disabled).toBe(false));
    await start.listeners.click!();
    const launched = fetchMock.mock.calls.find(([input, options]) => String(input).endsWith('/workitems/7/investigation') && options?.method === 'POST')!;
    expect(JSON.parse(String(launched[1]?.body))).toEqual({ azureConnectionRevision: null, repositoryId: 'r-la', includeImages: true });
  });

  it('présente le rapport en cartes : verdict, frise, pistes et étapes cochables mémorisées', async () => {
    const repository = { id: 'r-la', name: 'la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r-la' };
    const bug = { id: 7, title: '[LA] Échec du workflow', state: 'Active', type: 'Bug', project: 'Projet', url: 'https://example.com/7', changedDate: '2026-12-01T00:00:00Z' };
    const investigation = {
      summary: 'Les masques folio sont envoyés comme longueurs.', causeCount: 2, confirmedCount: 0, failureCount: 1,
      repository: { name: 'la-demo', project: 'Projet' }, clonePath: 'C:\\Depots\\la-demo', head: 'c'.repeat(40), detailsHtml: '<h2>Ancien rendu</h2>',
      report: {
        context: 'TI-MIG.', failures: [{ action: 'HTTP_Creer', count: 6, error: 'BadRequest' }],
        causes: [
          { title: 'Masques folio non convertis', status: 'hypothesis', bugEvidence: 'Capture 4.', codeEvidence: 'Init_variables.', azureEvidence: 'Corps non lu.', fix: 'formatNumber(...)' },
          { title: 'descriptionFrancais absent', status: 'hypothesis', bugEvidence: 'Wiki.', codeEvidence: 'Compose.', azureEvidence: 'Non vérifié.', fix: 'Ajouter le champ.' },
        ],
        decisions: ['Confirmer avec Manage.'], unverified: ['Corps BadRequest.'], nextSteps: ['Lire la réponse BadRequest.', 'Appliquer le correctif.'], limitations: 'Git refusé.',
      },
    };
    const storage = new Map<string, string>();
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith('/clone')) return response({ status: 'found', repository, path: 'C:\\Depots\\la-demo', head: 'c'.repeat(40), dirty: false, source: 'saved', azureConnectionRevision: null });
      if (path.endsWith('/investigation')) {
        return response({ azureConnectionRevision: null, job: { id: 'j', workItemId: 7, kind: 'investigation', status: 'completed', createdAt: '', finishedAt: '', output: 'x', html: '', log: [], progress: '', investigation } });
      }
      if (path.includes('/copilot/')) return response({ job: null });
      return response({
        status: 'completed', total: 1, processed: 1, copilotCalls: 0, cacheHits: 0, warnings: [], azureConnectionRevision: null,
        items: { 7: { reason: '', confirmed: true, matches: [{ repository, source: 'user', reason: 'Validé.' }] } },
      });
    });
    const ui = app(fetchMock, new Map(), storage);
    ui.state.azure = { ...dashboard, workItems: [bug], accountKey: 'synthetic', contextParents: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (element) => (element.attributes['aria-label'] === 'Investiguer #7' || element.attributes['aria-label']?.startsWith('Investigation #7 :') === true))).toBeDefined());
    find(ui.root, (element) => (element.attributes['aria-label'] === 'Investiguer #7' || element.attributes['aria-label']?.startsWith('Investigation #7 :') === true))!.listeners.click!();
    await vi.waitFor(() => expect(hasText(ui.root, 'Rapport d’enquête')).toBeDefined());
    expect(hasText(ui.root, 'Pistes à confirmer')).toBeDefined();
    expect(hasText(ui.root, 'Ancien rendu')).toBeUndefined();
    expect(find(ui.root, (element) => element.className.startsWith('inv-cause '))).toBeDefined();
    const steps = find(ui.root, (element) => element.attributes['aria-label'] === 'Avancement de l’enquête')!;
    expect(steps.children.map((step) => step.className)).toEqual(['inv-step is-done', 'inv-step is-done', 'inv-step is-done', 'inv-step is-active', 'inv-step is-todo']);
    const meter = find(ui.root, (element) => element.attributes.role === 'progressbar')!;
    expect(meter.attributes['aria-valuenow']).toBe('0');
    const quests = find(ui.root, (element) => element.className === 'inv-quests')!;
    const box = quests.children[0]!.children[0]!.children[0]!;
    box.checked = true;
    box.listeners.change!();
    expect(meter.attributes['aria-valuenow']).toBe('1');
    expect(steps.children[4]!.className).toBe('inv-step is-active');
    expect(JSON.parse(storage.get('dragon-board:investigation-quests:7')!)).toEqual(['Lire la réponse BadRequest.']);
  });
});


describe('statistiques interactives', () => {
  const cached = (tier = 1, accountKey = 'compte-a') => ({
    accountKey, status: 'completed', firstSync: false, warnings: [], syncedAt: '2026-12-11T12:00:00Z',
    statistics: {
      totals: { missions: 3, bugs: 0, hours: 8, pullRequests: 0, reviews: 0 },
      workloads: Object.fromEntries(['logic-app', 'azure-function', 'microservice', 'other'].map((w) => [w, { missions: 0, hours: 0, pullRequests: 0, reviews: 0 }])),
      strengths: [], recentFocus: [],
      weeks: [{ start: '2026-12-07', byWorkload: Object.fromEntries(['logic-app', 'azure-function', 'microservice', 'other'].map((w) => [w, { points: w === 'logic-app' ? 3 : 0, hours: w === 'logic-app' ? 8 : 0 }])) }],
      badges: [
        { id: 'logic-app', name: 'Dompteur de Logic Apps', unit: 'missions', tier, tierName: ['Apprenti', 'Écuyer', 'Chevalier'][tier], value: tier === 2 ? 10 : 3, next: tier === 2 ? 25 : 10, thresholds: [3, 10, 25, 50] },
        { id: 'reviews', name: 'Gardien des revues', unit: 'revues', tier: 0, tierName: 'Apprenti', value: 0, next: 5, thresholds: [5, 20, 50, 100] },
      ],
    },
  });
  const requests = (data = cached(), connected = true) => vi.fn<typeof fetch>((input) => {
    const path = String(input);
    if (path.endsWith('/api/statistics')) return Promise.resolve(response(data));
    if (path.endsWith('/api/state')) return Promise.resolve(response({ repoContext: null, resolvedActions: [], azureConnectionRevision: 'a' }));
    if (path.endsWith('/api/connections/azure-devops')) return Promise.resolve(response({ method: connected ? 'pat' : 'none', connected }));
    if (path.endsWith('/api/azure-devops')) return Promise.resolve(response({ ...dashboard, accountKey: data.accountKey, azureConnectionRevision: 'a' }));
    return Promise.resolve(response({ connected: false, checks: [], organization: '', configPath: '' }));
  });
  const dot = (ui: ReturnType<typeof app>) => find(ui.root, (el) => el.className === 'help-nav-dot stats-nav-dot');

  it.each(['état', 'connexion'])('prépare hors Stats dès que le contexte est connu (%s en premier), sans attendre les tâches ni l’animation', async (first) => {
    const state = deferred<Response>();
    const connection = deferred<Response>();
    const azure = deferred<Response>();
    const sync = deferred<Response>();
    const base = requests();
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      const path = String(input);
      if (path.endsWith('/api/state')) return state.promise;
      if (path.endsWith('/api/connections/azure-devops')) return connection.promise;
      if (path.endsWith('/api/azure-devops')) return azure.promise;
      if (path.endsWith('/api/statistics') && init?.method === 'POST') return sync.promise;
      return base(input, init);
    });
    const timers = new Map<number, () => void>();
    const ui = app(fetchMock, undefined, undefined, { setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; } });
    const initialization = ui.init();
    const resolveState = () => state.resolve(response({ repoContext: null, instanceId: 'local', azureConnectionRevision: 'a' }));
    const resolveConnection = () => connection.resolve(response({ method: 'pat', connected: true }));
    (first === 'état' ? resolveState : resolveConnection)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const posts = () => fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST');
    expect(posts()).toHaveLength(0);
    (first === 'état' ? resolveConnection : resolveState)();
    await initialization;
    await vi.waitFor(() => expect(posts()).toHaveLength(1));
    expect(ui.state.activeNav).toBe('overview');
    expect(find(ui.root, (el) => el.className === 'startup-screen')).toBeDefined();
    azure.resolve(response({ ...dashboard, accountKey: 'compte-a', azureConnectionRevision: 'a' }));
    await ui.refreshAzure();
    timers.get(2500)!();
    expect(find(ui.root, (el) => el.className === 'startup-screen')).toBeUndefined();
    expect(find(ui.root, (el) => el.className === 'stats-page')).toBeUndefined();
    expect(posts()).toHaveLength(1);
    sync.resolve(response(cached()));
  });

  it('partage le préchargement avec les clics Stats et affiche le cache pendant le POST', async () => {
    const sync = deferred<Response>();
    const base = requests();
    const fetchMock = vi.fn<typeof fetch>((input, init) => String(input).endsWith('/api/statistics') && init?.method === 'POST'
      ? sync.promise : base(input, init));
    const ui = app(fetchMock);
    await ui.init();
    ui.navigate('statistics');
    ui.openStatistics();
    ui.windowListeners.get('focus')?.forEach((callback) => callback(undefined as never));
    ui.documentListeners.get('visibilitychange')!(undefined as never);
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Dompteur de Logic Apps')).toBeDefined());
    expect(find(ui.root, (el) => el.className === 'refresh-button')?.attributes['aria-busy']).toBe('true');
    expect(fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST')).toHaveLength(1);
    sync.resolve(response(cached()));
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className === 'refresh-button')?.attributes['aria-busy']).toBe('false'));
  });

  it('arrête le polling après un cache frais et le suspend quand le document est masqué', async () => {
    let hidden = true;
    let data: object = { status: 'running', statistics: null };
    const base = requests();
    const fetchMock = vi.fn<typeof fetch>((input, init) => String(input).endsWith('/api/statistics')
      ? Promise.resolve(response(data)) : base(input, init));
    const timers = new Map<number, () => void>();
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const ui = app(fetchMock, undefined, storage, {
      visibilityState: () => hidden ? 'hidden' : 'visible',
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    await ui.init();
    await vi.waitFor(() => expect(timers.has(1500)).toBe(true));
    const calls = fetchMock.mock.calls.length;
    timers.get(1500)!();
    expect(fetchMock.mock.calls).toHaveLength(calls);
    hidden = false;
    data = cached(2);
    timers.get(1500)!();
    await vi.waitFor(() => expect(timers.has(1500)).toBe(false));
    expect(timers.has(5000)).toBe(false);
    expect(ui.state.activeNav).not.toBe('statistics');
    expect(dot(ui)?.hidden).toBe(false);
    expect(JSON.parse(storage.get('nexus-fondftq:statistics-seen:compte-a')!)['logic-app']).toBe(1);
    ui.openStatistics();
    expect(find(ui.root, (el) => el.className === 'refresh-button')?.attributes['aria-busy']).toBe('false');
    expect(fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST')).toHaveLength(1);
  });

  it.each(['POST', 'collecte', 'polling'])('signale un échec %s hors Stats sans relancer en boucle et permet Actualiser', async (failure) => {
    let attempts = 0;
    const base = requests();
    const timers = new Map<number, () => void>();
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (!String(input).endsWith('/api/statistics')) return base(input, init);
      if (init?.method === 'POST') {
        attempts++;
        if (attempts > 1) return Promise.resolve(response(cached()));
        if (failure === 'POST') return Promise.resolve(response({ error: 'Lecture refusée' }, 503));
        return Promise.resolve(response({ status: 'running', statistics: null }));
      }
      if (attempts && failure === 'polling') return Promise.resolve(response({ error: 'Lecture refusée' }, 503));
      if (attempts) return Promise.resolve(response({ status: 'failed', statistics: null, error: 'Lecture refusée' }));
      return Promise.resolve(response({ status: 'idle', statistics: null }));
    });
    const ui = app(fetchMock, undefined, undefined, {
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    await ui.init();
    if (failure !== 'POST') {
      await vi.waitFor(() => expect(timers.has(1500)).toBe(true));
      timers.get(1500)!();
    }
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className === 'toast-text'
      && !!find(el, (text) => text.textContent.includes('Lecture refusée')))).toBeDefined());
    expect(ui.state.activeNav).not.toBe('statistics');
    expect(timers.has(1500)).toBe(false);
    ui.openStatistics();
    ui.openStatistics();
    expect(attempts).toBe(1);
    expect(find(ui.root, (el) => el.attributes.role === 'alert' && el.className === 'error'
      && !!find(el, (text) => text.textContent.includes('Lecture refusée')))).toBeDefined();
    const refresh = find(ui.root, (el) => el.className === 'refresh-button')!;
    expect(refresh.disabled).toBe(false);
    await refresh.listeners.click!();
    expect(attempts).toBe(2);
    const posts = fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST');
    expect(posts.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([{ refresh: false }, { refresh: true }]);
    expect(find(ui.root, (el) => el.textContent === 'Dompteur de Logic Apps')).toBeDefined();
  });

  it.each(['compte', 'révision'])('ignore les GET/POST anciens lors d’un changement de %s et prépare le nouveau contexte', async (change) => {
    const oldGet = deferred<Response>();
    const oldPost = deferred<Response>();
    let revision = 'a';
    const account = () => change === 'compte' && revision === 'b' ? 'compte-b' : 'compte-a';
    const base = requests();
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      const path = String(input);
      if (path.endsWith('/api/connections/azure-devops') && init?.method === 'POST') {
        revision = 'b';
        return Promise.resolve(response({ connected: true, method: 'cli', azureConnectionRevision: revision }));
      }
      if (path.endsWith('/api/azure-devops')) return Promise.resolve(response({ ...dashboard, accountKey: account(), azureConnectionRevision: revision }));
      if (path.endsWith('/api/statistics')) {
        if (revision === 'a') return init?.method === 'POST' ? oldPost.promise : oldGet.promise;
        return Promise.resolve(response(cached(2, account())));
      }
      return base(input, init);
    });
    const storage = new Map<string, string>();
    const ui = app(fetchMock, undefined, storage);
    await ui.init();
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/statistics'))).toHaveLength(2));
    await ui.renderConnections();
    await namedButton(ui.root, 'Utiliser Azure CLI').listeners.click!();
    await vi.waitFor(() => expect(storage.has('nexus-fondftq:statistics-seen:' + account())).toBe(true));
    oldPost.resolve(response(cached(1)));
    oldGet.resolve(response(cached(1)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    ui.openStatistics();
    expect(find(ui.root, (el) => el.textContent === '10 missions')).toBeDefined();
    expect(dot(ui)?.hidden).toBe(true);
    if (change === 'compte') expect(storage.has('nexus-fondftq:statistics-seen:compte-a')).toBe(false);
    expect(fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST')).toHaveLength(2);
  });

  it('ne prépare rien sans connexion, puis prépare à la reconnexion sans rechargement', async () => {
    const base = requests(cached(), false);
    const fetchMock = vi.fn<typeof fetch>((input, init) => String(input).endsWith('/api/connections/azure-devops') && init?.method === 'POST'
      ? Promise.resolve(response({ connected: true, method: 'cli', azureConnectionRevision: 'a' })) : base(input, init));
    const ui = app(fetchMock);
    await ui.init();
    ui.openStatistics();
    ui.windowListeners.get('focus')?.forEach((callback) => callback(undefined as never));
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/statistics'))).toHaveLength(0);
    await ui.renderConnections();
    await namedButton(ui.root, 'Utiliser Azure CLI').listeners.click!();
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST')).toHaveLength(1));
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.textContent === 'Dompteur de Logic Apps')).toBeDefined());
  });

  it('écarte les réponses et le suivi de l’ancien compte après déconnexion', async () => {
    const oldGet = deferred<Response>();
    const oldPost = deferred<Response>();
    const base = requests();
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      if (String(input).endsWith('/api/connections/azure-devops') && init?.method === 'POST') {
        return Promise.resolve(response({ connected: false, method: 'none', azureConnectionRevision: 'b' }));
      }
      if (String(input).endsWith('/api/statistics')) return init?.method === 'POST' ? oldPost.promise : oldGet.promise;
      return base(input, init);
    });
    const timers = new Map<number, () => void>();
    const storage = new Map<string, string>();
    const ui = app(fetchMock, undefined, storage, {
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    await ui.init();
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/statistics'))).toHaveLength(2));
    await ui.renderConnections();
    await namedButton(ui.root, 'Déconnecter Azure DevOps').listeners.click!();
    oldGet.resolve(response(cached(2)));
    oldPost.resolve(response({ ...cached(2), status: 'running' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    ui.openStatistics();
    ui.windowListeners.get('focus')?.forEach((callback) => callback(undefined as never));
    expect(timers.has(1500)).toBe(false);
    expect(storage.has('nexus-fondftq:statistics-seen:compte-a')).toBe(false);
    expect(find(ui.root, (el) => el.textContent === 'Bienvenue, Slayer')).toBeDefined();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/statistics'))).toHaveLength(2);
  });

  it('réutilise le cache et prépare les statistiques une seule fois au démarrage connecté', async () => {
    const storage = new Map<string, string>();
    const fetchMock = requests();
    const ui = app(fetchMock, undefined, storage);
    await ui.init();
    await vi.waitFor(() => expect(storage.has('nexus-fondftq:statistics-seen:compte-a')).toBe(true));
    expect(dot(ui)?.hidden).toBe(true);
    const calls = fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/statistics'));
    expect(calls).toHaveLength(2);
    expect(calls[0]?.[1]?.method ?? 'GET').toBe('GET');
    expect(JSON.parse(String(calls[1]?.[1]?.body))).toEqual({ refresh: false });
    ui.openStatistics();
    ui.navigate('overview');
    ui.windowListeners.get('focus')?.forEach((callback) => callback(undefined as never));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST')).toHaveLength(1);
    expect(find(ui.root, (el) => el.className.startsWith('stats-reward'))).toBeUndefined();
  });

  it('signale, présente puis mémorise chaque badge seulement après son arrivée', async () => {
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const timers = new Map<number, () => void>();
    const ui = app(requests(cached(2)), undefined, storage, {
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
    });
    await ui.init();
    await vi.waitFor(() => expect(dot(ui)?.hidden).toBe(false));
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.tag === 'dialog')?.open).toBe(true));
    expect(dot(ui)?.hidden).toBe(false);
    expect(JSON.parse(storage.get('nexus-fondftq:statistics-seen:compte-a')!)['logic-app']).toBe(1);
    // La réponse POST reconstruit le shell, pas le dialogue.
    expect(find(ui.root, (el) => el.attributes['aria-live'] === 'polite' && el.attributes['aria-atomic'] === 'true')).toBeDefined();
    timers.get(2700)!();
    timers.get(0)!(); // Sans géométrie/WAAPI dans ce DOM : arrivée immédiate.
    expect(dot(ui)?.hidden).toBe(true);
    expect(JSON.parse(storage.get('nexus-fondftq:statistics-seen:compte-a')!)['logic-app']).toBe(2);
    timers.get(450)!();
    expect(find(ui.root, (el) => el.tag === 'dialog')).toBeUndefined();
    ui.openStatistics();
    expect(find(ui.root, (el) => el.tag === 'dialog')).toBeUndefined();
    const reloaded = app(requests(cached(2)), undefined, storage);
    await reloaded.init();
    await vi.waitFor(() => expect(dot(reloaded)?.hidden).toBe(true));
  });

  it('suit un calcul terminé hors section puis un cache modifié et préserve le point après reconstruction du menu', async () => {
    let data: object = { status: 'running', statistics: null };
    const base = requests();
    const fetchMock = vi.fn<typeof fetch>((input, init) => String(input).endsWith('/api/statistics')
      ? Promise.resolve(response(data)) : base(input, init));
    const timers = new Map<number, () => void>();
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const ui = app(fetchMock, undefined, storage, { setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; } });
    await ui.init();
    await vi.waitFor(() => expect(timers.has(1500)).toBe(true));
    data = cached(1);
    timers.get(1500)!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dot(ui)?.hidden).toBe(true);
    data = cached(2); // Recalcul, même syncedAt : ne pas se fier à la date du cache.
    ui.windowListeners.get('focus')?.forEach((callback) => callback(undefined as never));
    await vi.waitFor(() => expect(dot(ui)?.hidden).toBe(false));
    ui.renderOverview({ refresh: false });
    expect(dot(ui)?.hidden).toBe(false);
    expect(ui.state.activeNav).not.toBe('statistics');
    expect(fetchMock.mock.calls.filter(([input, init]) => String(input).endsWith('/api/statistics') && init?.method === 'POST')).toHaveLength(1);
  });

  it('ignore un GET ancien terminé après le POST de synchronisation', async () => {
    const pending = deferred<Response>();
    const base = requests(cached(2));
    const fetchMock = vi.fn<typeof fetch>((input, init) => String(input).endsWith('/api/statistics') && init?.method !== 'POST'
      ? pending.promise : base(input, init));
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const ui = app(fetchMock, undefined, storage);
    await ui.init();
    ui.openStatistics();
    await vi.waitFor(() => expect(dot(ui)?.hidden).toBe(false));
    pending.resolve(response(cached(1)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dot(ui)?.hidden).toBe(false);
    expect(find(ui.root, (el) => el.tag === 'dialog')?.open).toBe(true);
    expect(find(ui.root, (el) => el.textContent === '10 missions')).toBeDefined();
  });

  it('enchaîne les badges avec Passer et Échap sans acquitter les suivants prématurément', async () => {
    const data = cached(2);
    Object.assign(data.statistics.badges[1]!, { tier: 1, tierName: 'Écuyer', value: 5 });
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const timers = new Map<number, () => void>();
    const ui = app(requests(data), undefined, storage, { setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; } });
    await ui.init();
    await vi.waitFor(() => expect(dot(ui)?.hidden).toBe(false));
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.tag === 'dialog')?.open).toBe(true));
    const dialog = find(ui.root, (el) => el.tag === 'dialog')!;
    const skip = find(dialog, (el) => el.tag === 'button')!;
    const dialogFocus = vi.spyOn(dialog, 'focus');
    const skipFocus = vi.spyOn(skip, 'focus');
    dialog.listeners.keydown!({ key: 'Tab', preventDefault: () => {} });
    expect(skipFocus).toHaveBeenCalledOnce();
    skipFocus.mockClear();
    skip.listeners.click!({ preventDefault: () => {}, stopPropagation: () => {} });
    expect(dialog.attributes['data-phase']).toBe('flight');
    expect(dialogFocus).toHaveBeenCalledOnce();
    dialog.listeners.keydown!({ key: 'Tab', preventDefault: () => {} });
    expect(dialogFocus).toHaveBeenCalledTimes(2);
    expect(skipFocus).not.toHaveBeenCalled();
    timers.get(0)!();
    expect(dialog.attributes['data-phase']).toBe('arrival');
    expect(JSON.parse(storage.get('nexus-fondftq:statistics-seen:compte-a')!)).toEqual({ 'logic-app': 2, reviews: 0 });
    expect(dot(ui)?.hidden).toBe(false);
    const preventDefault = vi.fn();
    dialog.listeners.keydown!({ key: 'Escape', preventDefault, stopPropagation: () => {} });
    expect(find(dialog, (el) => el.textContent === 'Gardien des revues')).toBeDefined();
    expect(dialog.attributes['data-phase']).toBe('reveal');
    expect(skipFocus).toHaveBeenCalledOnce();
    dialog.listeners.keydown!({ key: 'Escape', preventDefault, stopPropagation: () => {} });
    timers.get(0)!(); timers.get(450)!();
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(JSON.parse(storage.get('nexus-fondftq:statistics-seen:compte-a')!).reviews).toBe(1);
    expect(dot(ui)?.hidden).toBe(true);
    expect(find(ui.root, (el) => el.tag === 'dialog')).toBeUndefined();
  });

  it('n’acquitte pas une révélation interrompue en quittant la section', async () => {
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const ui = app(requests(cached(2)), undefined, storage);
    await ui.init();
    await vi.waitFor(() => expect(dot(ui)?.hidden).toBe(false));
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.tag === 'dialog')?.open).toBe(true));
    ui.navigate('overview');
    expect(find(ui.root, (el) => el.tag === 'dialog')).toBeUndefined();
    expect(JSON.parse(storage.get('nexus-fondftq:statistics-seen:compte-a')!)['logic-app']).toBe(1);
    expect(dot(ui)?.hidden).toBe(false);
    ui.openStatistics();
    expect(find(ui.root, (el) => el.tag === 'dialog')?.open).toBe(true);
  });

  it('distingue un nouveau badge des comptes inconnus et ne consulte rien si déconnecté', async () => {
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ reviews: 0 })]]);
    const known = app(requests(), undefined, storage);
    await known.init();
    await vi.waitFor(() => expect(dot(known)?.hidden).toBe(false));
    const other = app(requests(cached(2, 'compte-b')), undefined, storage);
    await other.init();
    await vi.waitFor(() => expect(storage.has('nexus-fondftq:statistics-seen:compte-b')).toBe(true));
    expect(dot(other)?.hidden).toBe(true);
    const fetchMock = requests(cached(), false);
    const disconnected = app(fetchMock);
    await disconnected.init();
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/api/statistics'))).toBe(false);
  });

  it('affiche les badges verrouillés, tous leurs seuils et une échelle cohérente avec le héros', async () => {
    const ui = app(requests(cached(2)));
    await ui.init();
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className === 'stats-badge locked')).toBeDefined());
    expect(find(ui.root, (el) => el.textContent === 'Écuyer : 5 revues')).toBeDefined();
    expect(find(ui.root, (el) => el.textContent === 'Légende : 100 revues')).toBeDefined();
    const ranks = find(ui.root, (el) => el.className === 'stats-rank-list')!;
    expect(ranks.children).toHaveLength(5);
    expect(ranks.children[2]?.attributes['aria-current']).toBe('step');
    expect(find(ui.root, (el) => el.textContent === 'Vers Tueur de dragons : encore 15 pour « Dompteur de Logic Apps » (10 / 25 missions).')).toBeDefined();
  });

  it('calcule le rang global par XP et conserve le repli des anciens caches', () => {
    const ui = app(vi.fn());
    const legacy = cached(2).statistics;
    expect(ui.statisticsRank(legacy)).toBe(2);
    const current = {
      ...legacy,
      rank: {
        tier: 2, name: 'Chevalier', xp: 946, floor: 400, next: 1300, progress: 0.61,
        thresholds: [0, 150, 400, 1300, 2500],
        sources: [
          { source: 'missions', count: 32, xp: 320 }, { source: 'bugs', count: 16, xp: 80 },
          { source: 'pullRequests', count: 79, xp: 316 }, { source: 'reviews', count: 13, xp: 39 },
          { source: 'hours', count: 190.5, xp: 191 },
        ],
      },
    };
    expect(ui.statisticsRank(current)).toBe(2);
    const panel = ui.renderStatsRanks(current);
    expect(find(panel, (element) => element.textContent.includes('946 XP'))).toBeDefined();
    expect(find(panel, (element) => element.textContent.includes('Encore 354 XP pour Tueur de dragons.'))).toBeDefined();
    expect(find(panel, (element) => element.textContent.includes('Missions : 32 × 10 = 320 XP'))).toBeDefined();
    expect(find(panel, (element) => element.attributes.role === 'progressbar' && element.attributes['aria-valuenow'] === '61')).toBeDefined();
    expect(find(panel, (element) => element.tag === '#text' && element.textContent.replace(/\s/g, '') === '1300XP')).toBeDefined();
    expect(find(panel, (element) => element.tag === '#text' && element.textContent.replace(/\s/g, '') === '2500XP')).toBeDefined();
  });

  it('distingue les trois domaines du palier Légende de Lame polyvalente', () => {
    const ui = app(vi.fn());
    const badge = { id: 'versatile', name: 'Lame polyvalente', unit: 'domaines maîtrisés', tier: 3, tierName: 'Tueur de dragons', value: 3, next: null, thresholds: [1, 2, 3, 3] };
    const stats = { workloads: { 'logic-app': { missions: 10 }, 'azure-function': { missions: 5 }, microservice: { missions: 7 } } };
    const card = ui.renderBadge(badge, stats);
    expect(find(card, (element) => element.textContent.includes('Tueur de dragons : 3 domaines à 3 missions ou plus'))).toBeDefined();
    expect(find(card, (element) => element.textContent.includes('Légende : 10 missions ou plus dans chacun des trois domaines'))).toBeDefined();
    expect(find(card, (element) => element.textContent.includes('Encore 8 missions dans les trois domaines pour Légende'))).toBeDefined();
    expect(find(card, (element) => element.attributes.role === 'progressbar' && element.attributes['aria-valuemax'] === '30' && element.attributes['aria-valuenow'] === '22')).toBeDefined();
  });

  it('conserve les paliers vus en mémoire si le stockage local est bloqué', async () => {
    const storage = new Map([['nexus-fondftq:statistics-seen:compte-a', JSON.stringify({ 'logic-app': 1, reviews: 0 })]]);
    const timers = new Map<number, () => void>();
    const ui = app(requests(cached(2)), undefined, storage, {
      setLocalStorage: () => { throw new Error('Stockage bloqué'); },
      setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
    });
    await ui.init();
    await vi.waitFor(() => expect(dot(ui)?.hidden).toBe(false));
    ui.openStatistics();
    await vi.waitFor(() => expect(timers.has(2700)).toBe(true));
    timers.get(2700)!(); timers.get(0)!(); timers.get(450)!();
    expect(dot(ui)?.hidden).toBe(true);
    expect(find(ui.root, (el) => el.textContent.includes('cette session seulement'))).toBeDefined();
    ui.openStatistics();
    expect(find(ui.root, (el) => el.tag === 'dialog')).toBeUndefined();
  });

  it('explique le compteur de missions au survol et au focus clavier', async () => {
    const ui = app(requests());
    await ui.init();
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className === 'tile stats-mission-tile')).toBeDefined());
    const tile = find(ui.root, (el) => el.className === 'tile stats-mission-tile')!;
    const tip = find(tile, (el) => el.attributes.role === 'tooltip')!;
    const text = find(tip, (el) => el.tag === '#text')!.textContent;
    expect(tile.attributes.tabindex).toBe('0');
    expect(tile.attributes['aria-label']).toBe('Tâches terminées : 3');
    expect(tile.attributes['aria-describedby']).toBe(tip.attributes.id);
    expect(text).toBe('Tâches complétées au cours des 365 derniers jours qui ne sont plus dans ta cour (c\'est-à-dire qui ne sont pas en cours ou en attente).');
    expect(tip.hidden).toBe(true);
    tile.listeners.mouseenter!();
    expect(tip.hidden).toBe(false);
    tile.listeners.focus!();
    tile.listeners.mouseleave!();
    expect(tip.hidden).toBe(false);
    tile.listeners.blur!();
    expect(tip.hidden).toBe(true);
    tile.listeners.focus!();
    expect(tip.hidden).toBe(false);
    tile.listeners.keydown!({ key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} });
    expect(tip.hidden).toBe(true);
    tile.listeners.blur!();
  });


  it('positionne le detail hebdomadaire dans le panneau pres des colonnes de bord', async () => {
    const ui = app(requests());
    await ui.init();
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className.startsWith('stats-week '))).toBeDefined());
    const week = find(ui.root, (el) => el.className.startsWith('stats-week '))!;
    const tip = find(week, (el) => el.attributes.role === 'tooltip')!;
    const rect = { left: 550, right: 570, top: 350 };
    Object.assign(week, {
      parentElement: { parentElement: { getBoundingClientRect: () => ({ left: 100, right: 600, top: 200, bottom: 600 }), clientLeft: 1, clientTop: 1 } },
      querySelector: () => ({ lastElementChild: { getBoundingClientRect: () => rect } }),
    });
    Object.assign(tip, { offsetWidth: 340, offsetHeight: 160 });
    week.listeners.mouseenter!();
    expect(tip.style.left).toBe('101px');
    expect(tip.style.top).toBe('7px');
    week.listeners.mouseleave!();
    rect.left = 120; rect.right = 140;
    week.listeners.focus!();
    expect(tip.style.left).toBe('47px');
    expect(tip.style.top).toBe('7px');
    week.listeners.blur!();
  });

  it('donne le détail hebdomadaire au survol et au focus, et ferme avec ?chap', async () => {
    const ui = app(requests());
    await ui.init();
    ui.openStatistics();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className.startsWith('stats-week '))).toBeDefined());
    const week = find(ui.root, (el) => el.className.startsWith('stats-week '))!;
    const tip = find(week, (el) => el.attributes.role === 'tooltip')!;
    expect(week.attributes.tabindex).toBe('0');
    expect(week.attributes['aria-describedby']).toBe(tip.attributes.id);
    expect(tip.hidden).toBe(true);
    week.listeners.mouseenter!();
    expect(tip.hidden).toBe(false);
    expect(find(tip, (el) => el.textContent === '8 h')).toBeDefined();
    expect(find(tip, (el) => el.textContent === 'Autres')).toBeDefined();
    week.listeners.mouseleave!();
    expect(tip.hidden).toBe(true);
    week.listeners.focus!();
    expect(tip.hidden).toBe(false);
    week.listeners.keydown!({ key: 'Escape', preventDefault: () => {}, stopPropagation: () => {} });
    expect(tip.hidden).toBe(true);
    week.listeners.blur!();
  });
});

describe('notes personnelles', () => {
  const work = { id: 501, title: 'Tâche locale', state: 'Active', project: 'Projet', url: 'https://example.com', changedDate: '2026-12-10T12:00:00Z' };
  const pr = { id: 42, title: 'PR locale', project: 'Projet', repository: 'Dépôt', url: 'https://example.com', commentCount: 0 };
  const note = { id: 'n1', text: 'Première ligne\nDeuxième ligne', day: '2026-12-10', createdAt: '2026-12-10T12:00:00Z', updatedAt: '2026-12-10T12:00:00Z' };
  it('aligne les actions sans colonne Modifié et conserve le chevron dans les deux vues', () => {
    const ui = app(vi.fn());
    const recent = new Date().toISOString();
    const old = new Date(Date.now() - 15 * 86_400_000).toISOString();
    ui.state.azure = {
      workItems: [{ ...work, type: 'User Story', changedDate: recent }, { ...work, id: 502, type: 'Task', parentId: 501, changedDate: old }],
      pullRequests: [], errors: [],
    };
    for (const focus of [undefined, 'workitems'] as const) {
      ui.renderOverview({ focus, refresh: false });
      const section = find(ui.root, (el) => el.className === (focus ? 'work-items-repositories' : 'work-items-overview'))!;
      const region = find(section, (el) => el.attributes.role === 'region')!;
      expect(region.attributes.tabindex).toBe('0');
      const header = find(region, (el) => el.className === 'rack-head')!;
      expect(header.children[header.children.length - 1]!.children[0]?.textContent).toBe('Actions');
      expect(find(region, (el) => el.className === 'c-when')).toBeUndefined();
      if (!focus) expect(header.children.map((cell) => cell.children[0]?.textContent)).toEqual(['ID', 'Titre', 'État', 'Actions']);
      for (const id of [501, 502]) {
        const row = find(region, (el) => el.className === 'strip' && !!find(el, (child) => child.textContent === `#${id}`))!;
        expect(row.children[0]!.className).toBe(id === 501 ? 'clip new' : 'clip stale');
        const cells = row.children[1]!.children;
        expect(cells).toHaveLength(header.children.length);
        expect(cells[cells.length - 1]!.className).toBe('c-actions');
        expect(find(cells[1]!, (el) => el.className === 'note-button')).toBeUndefined();
        expect(find(cells[cells.length - 1]!, (el) => el.className === 'note-button')).toBeDefined();
      }
      const line = find(region, (el) => el.className === 'work-item-title-line')!;
      const [title, toggle] = line.children;
      expect(title?.attributes['aria-label']).toBe('Analyse de #501 : Tâche locale');
      expect(toggle?.tag).toBe('button');
      expect(toggle?.children.map((el) => el.tag)).toEqual(['svg']);
      expect(toggle?.attributes['aria-label']).toBe('1 sous-tâche pour #501');
      expect(toggle?.attributes.title).toBe(toggle?.attributes['aria-label']);
      const children = find(region, (el) => el.className === 'work-item-children')!;
      expect(toggle?.attributes['aria-controls']).toBe(children.attributes.id);
      expect(find(children, (el) => el.className === 'work-item-disclosure')).toBeUndefined();
      // L'état ouvert dans l'Overview est conservé dans la vue dédiée.
      expect(children.hidden).toBe(!focus);
      expect(toggle?.attributes['aria-expanded']).toBe(String(Boolean(focus)));
      toggle!.focus();
      toggle!.listeners.click!();
      expect(children.hidden).toBe(Boolean(focus));
      expect(toggle?.attributes['aria-expanded']).toBe(String(!focus));
      expect(Element.activeElement).toBe(toggle);
    }
  });
  it('conserve une cellule vide couvrant toutes les colonnes du tableau conditionnel', () => {
    const ui = app(vi.fn());
    ui.state.azure = { workItems: [], pullRequests: [], errors: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    const section = find(ui.root, (el) => el.className === 'work-items-repositories')!;
    const header = find(section, (el) => el.className === 'rack-head')!;
    expect(find(section, (el) => el.className === 'empty')?.attributes['aria-colspan']).toBe(String(header.children.length));
  });
  it('regroupe les actions de PR, conserve le nombre de notes et ferme avec Échap ou au dehors', async () => {
    const ui = app(vi.fn(), undefined, undefined, { notesFetch: async () => response({ counts: { 42: 2 } }) });
    ui.state.azure = { workItems: [], pullRequests: [pr, { ...pr, id: 43, title: 'Autre PR' }], errors: [] };
    ui.renderOverview({ refresh: false });
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Notes pour PR locale · 2 notes')).toBeDefined());
    const trigger = find(ui.root, (el) => el.attributes['aria-label'] === 'Actions pour la PR !42')!;
    const badge = find(trigger, (el) => el.className === 'note-badge')!;
    expect(badge.textContent).toBe('2');
    expect(badge.hidden).toBe(false);
    expect(find(ui.root, (el) => el.attributes.id === trigger.attributes['aria-describedby'])?.textContent).toBe('2 notes personnelles.');
    trigger.getBoundingClientRect = () => ({ left: 790, top: 690, width: 10, height: 10, right: 800, bottom: 700 });
    trigger.listeners.click!();
    expect(trigger.attributes['aria-expanded']).toBe('true');
    const panel = find(ui.root, (el) => el.className.startsWith('row-actions-panel') && el.attributes.id === trigger.attributes['aria-controls'])!;
    expect(panel.hidden).toBe(false);
    expect(panel.attributes.role).toBe('menu');
    expect(panel.children.filter((slot) => slot.className.startsWith('row-actions-slot'))).toHaveLength(3);
    expect(find(trigger, (el) => el.className === 'row-actions-trigger-label')?.textContent).toBe('Actions');
    const stopPropagation = vi.fn();
    for (const listener of ui.windowListeners.get('keydown') ?? []) listener({ key: 'Escape', preventDefault() {}, stopPropagation } as never);
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(panel.hidden).toBe(true);
    expect(Element.activeElement).toBe(trigger);

    trigger.listeners.pointerenter!({ preventDefault() {}, pointerType: 'mouse' });
    const other = find(ui.root, (el) => el.attributes['aria-label'] === 'Actions pour la PR !43')!;
    other.listeners.click!();
    expect(trigger.attributes['aria-expanded']).toBe('false');
    expect(other.attributes['aria-expanded']).toBe('true');
    for (const listener of ui.windowListeners.get('pointerdown') ?? []) listener({ target: ui.root } as never);
    expect(other.attributes['aria-expanded']).toBe('false');
  });
  it('garde les menus disponibles et désactive explicitement le cas sans action', () => {
    const ui = app(vi.fn());
    ui.state.azure = { workItems: [work], pullRequests: [{ ...pr, createdByMe: false, reviewRequested: true }], errors: [] };
    ui.renderOverview({ refresh: false });
    for (const name of ['Actions pour #501', 'Actions pour la PR !42']) {
      const trigger = find(ui.root, (el) => el.tag === 'button' && el.attributes['aria-label'] === name)!;
      expect(trigger.attributes['aria-haspopup']).toBe('menu');
      trigger.listeners.click!();
      const panel = find(ui.root, (el) => el.attributes.id === trigger.attributes['aria-controls'])!;
      expect(panel.hidden).toBe(false);
      expect(panel.children.filter((slot) => slot.className.startsWith('row-actions-slot'))).toHaveLength(2);
      if (name === 'Actions pour #501') expect(find(panel, (el) => el.attributes['data-action-label'] === 'PR liées')?.attributes.role).toBe('menuitem');
      expect(find(panel, (el) => el.className === 'note-button')?.attributes.role).toBe('menuitem');
      expect(find(ui.root, (el) => el.className === 'implementation-dialog notes-dialog')).toBeUndefined();
    }
    const empty = ui.renderRowActions('test', []);
    expect(empty.children[0]!.disabled).toBe(true);
    expect(empty.children[0]!.attributes.title).toBe('Aucune action disponible');
  });
  it('garde la roue ouverte au clic après un survol et la ferme à la sortie', () => {
    const timers = new Map<number, () => void>();
    let timerId = 0;
    const ui = app(vi.fn(), undefined, undefined, {
      setTimeout: (callback, delay) => { const id = ++timerId; if (delay === 250) timers.set(id, callback); return id; },
      clearTimeout: (id) => { timers.delete(id); },
    });
    ui.state.azure = { workItems: [], pullRequests: [pr], errors: [] };
    ui.renderOverview({ refresh: false });
    const trigger = find(ui.root, (el) => el.attributes['aria-label'] === 'Actions pour la PR !42')!;
    Element.activeElement = undefined;
    trigger.listeners.pointerenter!({ preventDefault() {}, pointerType: 'mouse' });
    expect(trigger.attributes['aria-expanded']).toBe('true');
    trigger.listeners.click!();
    expect(trigger.attributes['aria-expanded']).toBe('true');
    expect(find(trigger, (el) => el.className === 'row-actions-trigger-label')?.textContent).toBe('Actions');
    Element.activeElement = undefined;
    const panel = find(ui.root, (el) => el.className.startsWith('row-actions-panel') && el.attributes.id === trigger.attributes['aria-controls'])!;
    panel.getBoundingClientRect = () => ({ left: 200, top: 100, width: 180, height: 180, right: 380, bottom: 280 });
    const move = (clientX: number, clientY: number) => {
      for (const listener of ui.windowListeners.get('pointermove') ?? []) listener({ clientX, clientY, pointerType: 'mouse' } as never);
    };
    // Ordre possible à l'ouverture : enter panneau, puis leave bouton.
    panel.listeners.pointerenter!();
    trigger.listeners.pointerleave!({ clientX: 374, clientY: 190, pointerType: 'mouse' } as never);
    expect(timers.size).toBe(0);
    move(374, 190); // Dans le panneau, loin du bouton d'origine.
    expect(timers.size).toBe(0);
    move(228, 128); // Point du secteur radial, près du bord extérieur.
    expect(timers.size).toBe(0);
    move(390, 300); // Hors du panneau et du déclencheur.
    expect(timers.size).toBe(1);
    panel.listeners.pointerenter!();
    expect(timers.size).toBe(0);
    move(140, 116); // Le bouton de ligne fait toujours partie de l'union.
    expect(timers.size).toBe(0);
    panel.listeners.pointerleave!();
    for (const callback of timers.values()) callback();
    expect(trigger.attributes['aria-expanded']).toBe('false');
    expect(ui.windowListeners.get('pointermove')?.size).toBe(0);
    trigger.listeners.pointerenter!({ preventDefault() {}, pointerType: 'touch' });
    expect(trigger.attributes['aria-expanded']).toBe('false');
    trigger.listeners.click!();
    expect(trigger.attributes['aria-expanded']).toBe('true');
  });
  it('ouvre les notes depuis la roue et rend le focus au bouton de ligne', async () => {
    const notesFetch = vi.fn<typeof fetch>(async (input) => response(String(input).endsWith('/42') ? { notes: [] } : { counts: {} }));
    const ui = app(vi.fn(), undefined, undefined, { notesFetch });
    ui.state.azure = { workItems: [], pullRequests: [pr], errors: [] };
    ui.renderOverview({ refresh: false });
    const trigger = find(ui.root, (el) => el.attributes['aria-label'] === 'Actions pour la PR !42')!;
    trigger.listeners.click!();
    const action = find(ui.root, (el) => el.className === 'note-button')!;
    action.listeners.click!();
    expect(trigger.attributes['aria-expanded']).toBe('false');
    const dialog = find(ui.root, (el) => el.className === 'implementation-dialog notes-dialog')!;
    await vi.waitFor(() => expect(find(dialog, (el) => el.className === 'notes-form')?.hidden).toBe(false));
    dialog.listeners.close!();
    expect(Element.activeElement).toBe(trigger);
  });
  it('garde la création de sous-tâche et les commandes du calendrier accessibles dans leurs roues', () => {
    const ui = app(vi.fn());
    ui.state.azure = { workItems: [{ ...work, type: 'Task' }], pullRequests: [], errors: [] };
    ui.renderOverview({ focus: 'workitems', refresh: false });
    const trigger = find(ui.root, (el) => el.attributes['aria-label'] === 'Actions pour #501')!;
    trigger.listeners.click!();
    const creator = find(ui.root, (el) => el.attributes['aria-label'] === 'Créer une sous-tâche pour #501')!;
    creator.listeners.click!();
    const dialog = find(ui.root, (el) => el.className === 'implementation-dialog subtask-dialog')!;
    expect(dialog.open).toBe(true);
    dialog.listeners.close!();
    expect(Element.activeElement).toBe(trigger);

    ui.state.calendar = { range: { start: '2026-12-07', currentWeek: '2026-12-07', today: '2026-12-10' }, entries: [
      { id: 'local', date: '2026-12-10', title: 'Tâche locale', hours: 2 },
    ] };
    ui.renderCalendar();
    const calendarActions = find(ui.root, (el) => el.attributes['aria-label'] === 'Actions pour l’entrée Tâche locale')!;
    const calendarRow = find(ui.root, (el) => el.className === 'calendar-entry')!;
    expect(calendarRow.children[calendarRow.children.length - 1]!.className).toBe('calendar-entry-actions');
    calendarActions.listeners.click!();
    expect(find(ui.root, (el) => el.tag === 'button' && el.children[0]?.textContent === 'Modifier')).toBeDefined();
    expect(find(ui.root, (el) => el.tag === 'button' && el.children[0]?.textContent === 'Supprimer')).toBeDefined();
  });
  it('charge les deux comptes une fois et affiche les badges dans les deux tableaux', async () => {
    const notesFetch = vi.fn<typeof fetch>(async (input) => response({ counts: String(input).endsWith('workitem') ? { 501: 2 } : { 42: 1 } }));
    const ui = app(vi.fn(), undefined, undefined, { notesFetch });
    ui.state.azure = { workItems: [work], pullRequests: [pr], errors: [] };
    ui.renderOverview({ refresh: false });
    await vi.waitFor(() => expect(notesFetch).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Notes pour Tâche locale · 2 notes')).toBeDefined());
    expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Notes pour PR locale · 1 note')).toBeDefined();
  });
  it('ajoute, modifie et supprime une note avec confirmation et corps JSON', async () => {
    const notesFetch = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).endsWith('/workitem') || String(input).endsWith('/pullrequest')) return response({ counts: {} });
      if (init?.method === 'POST' || init?.method === 'PUT') return response({ note });
      if (init?.method === 'DELETE') return response({});
      return response({ notes: [] });
    });
    const confirm = vi.fn(() => true);
    const ui = app(vi.fn(), undefined, undefined, { notesFetch, confirm });
    ui.state.azure = { workItems: [work], pullRequests: [], errors: [] };
    ui.renderOverview({ refresh: false });
    await vi.waitFor(() => expect(notesFetch).toHaveBeenCalledTimes(2));
    find(ui.root, (el) => el.className === 'note-button')!.listeners.click!();
    await vi.waitFor(() => expect(find(ui.root, (el) => el.className === 'notes-form')?.hidden).toBe(false));
    const dialog = find(ui.root, (el) => el.className === 'implementation-dialog notes-dialog')!;
    const form = find(dialog, (el) => el.className === 'notes-form')!;
    find(form, (el) => el.tag === 'textarea')!.value = note.text;
    await form.listeners.submit!({ preventDefault() {} });
    expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Notes pour Tâche locale · 1 note')).toBeDefined();
    expect(find(dialog, (el) => el.className === 'note-text')?.children[0]?.textContent).toBe(note.text);
    const noteActions = find(dialog, (el) => el.attributes['aria-label'] === 'Actions pour la note du 2026-12-10')!;
    const noteRow = find(dialog, (el) => el.className === 'note-entry')!;
    expect(noteRow.children[noteRow.children.length - 1]!.className).toBe('notes-actions');
    noteActions.listeners.click!();
    const notePanel = find(dialog, (el) => el.className === 'row-actions-panel' && el.attributes.id === noteActions.attributes['aria-controls'])!;
    expect(notePanel.parentElement).toBe(dialog);
    expect(notePanel.hidden).toBe(false);
    find(dialog, (el) => el.tag === 'button' && el.children[0]?.textContent === 'Modifier')!.listeners.click!();
    const editor = find(dialog, (el) => el.tag === 'form' && !!find(el, (child) => child.attributes['aria-label'] === 'Texte modifié'))!;
    await editor.listeners.submit!({ preventDefault() {} });
    await find(dialog, (el) => el.tag === 'button' && el.children[0]?.textContent === 'Supprimer')!.listeners.click!();
    expect(confirm).toHaveBeenCalledTimes(2);
    const deletion = notesFetch.mock.calls.find(([, init]) => init?.method === 'DELETE')!;
    expect(deletion[1]?.body).toBe('{}');
    expect(deletion[1]?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(find(ui.root, (el) => el.attributes['aria-label'] === 'Notes pour Tâche locale · 0 notes')).toBeDefined();
  });
});
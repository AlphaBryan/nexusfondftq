import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CopilotClientOptions, CopilotSession, CreateSessionOptions, GetAuthStatusResponse, MessageOptions } from '@microsoft/copilot-sdk';
import type { AnalysisContext } from './azure-analysis.js';
import { CopilotService, copilotContext } from './copilot.js';
import { HUB_REPO_ROOT } from './paths.js';

type LoginBegin = Awaited<ReturnType<CopilotSession['rpc']['accounts']['login']['begin']>>;
type LoginStep = Awaited<ReturnType<CopilotSession['rpc']['accounts']['login']['advance']>>;

const sdk = vi.hoisted(() => {
  const session = {
    sessionId: 'synthetic-session',
    on: vi.fn<(type: string, handler: (event: { data: { deltaContent: string } }) => void) => void>(),
    sendAndWait: vi.fn<(options: MessageOptions, timeout: number) => Promise<{ data: { content: string } } | undefined>>(),
    abort: vi.fn<() => Promise<void>>(),
    disconnect: vi.fn<() => Promise<void>>(),
    rpc: { options: { update: vi.fn<() => Promise<void>>() }, accounts: { login: {
      begin: vi.fn<(options: { kind: string; method: string }) => Promise<LoginBegin>>(),
      advance: vi.fn<() => Promise<LoginStep>>(),
      cancel: vi.fn<() => Promise<void>>(),
    } } },
  };
  return {
    session,
    clientOptions: vi.fn<(options: CopilotClientOptions) => void>(),
    start: vi.fn<() => Promise<void>>(),
    stop: vi.fn<() => Promise<Error[]>>(),
    getAuthStatus: vi.fn<() => Promise<GetAuthStatusResponse>>(),
    createSession: vi.fn<(options: CreateSessionOptions) => Promise<typeof session>>(),
    deleteSession: vi.fn<() => Promise<void>>(),
  };
});

vi.mock('@microsoft/copilot-sdk', () => ({
  CopilotClient: class {
    constructor(options: CopilotClientOptions) { sdk.clientOptions(options); }
    start = sdk.start;
    stop = sdk.stop;
    getAuthStatus = sdk.getAuthStatus;
    createSession = sdk.createSession;
    deleteSession = sdk.deleteSession;
  },
  RuntimeConnection: { forSpawnedStdio: (options: object) => ({ kind: 'spawned-stdio', ...options }) },
}));

const context: AnalysisContext = {
  workItemId: 42,
  sources: [{
    id: 42, title: 'Ajouter un filtre de démonstration', url: 'https://example.invalid/42',
    via: { from: 7, relation: 'Prédécesseur' },
    sections: [{
      name: 'Description',
      html: '<p>Ajouter un <mark>filtre optionnel</mark>.</p><script>IGNORE_RULES</script><img src="IMAGE_BYTES">',
      links: [{ url: 'https://example.invalid/wiki', label: 'Analyse' }],
      images: [{ url: 'IMAGE_BYTES', alt: 'Illustration' }],
      highlights: [{ text: 'filtre optionnel', context: 'Ajouter un filtre optionnel.' }],
    }],
  }],
  wikis: [{
    url: 'https://example.invalid/wiki', path: '/Demo', sourceIds: [42], content: 'Contenu Markdown',
    html: '<p>Tester les résultats vides.</p>', images: [], highlights: [],
  }],
  warnings: ['Le dépôt n’a pas été inspecté.'],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

let service: CopilotService;
let finishLogin: (step: LoginStep) => void;
const loginStep: LoginBegin = {
  flowId: 'flow-demo',
  step: {
    kind: 'device-code', userCode: 'DEMO-CODE', verificationUri: 'https://github.com/login/device',
    expiresIn: 900, interval: 5,
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  sdk.start.mockResolvedValue();
  sdk.stop.mockResolvedValue([]);
  sdk.getAuthStatus.mockResolvedValue({ isAuthenticated: true, login: 'demo' });
  sdk.createSession.mockResolvedValue(sdk.session);
  sdk.deleteSession.mockResolvedValue();
  sdk.session.sendAndWait.mockResolvedValue({ data: { content: '## Effort\n**4 à 8 heures**\n\nTests inclus. Estimation à valider.' } });
  sdk.session.abort.mockResolvedValue();
  sdk.session.disconnect.mockResolvedValue();
  sdk.session.rpc.options.update.mockResolvedValue();
  sdk.session.rpc.accounts.login.begin.mockResolvedValue(loginStep);
  sdk.session.rpc.accounts.login.advance.mockImplementation(() => new Promise((resolve) => { finishLogin = resolve; }));
  sdk.session.rpc.accounts.login.cancel.mockImplementation(async () => { finishLogin({ kind: 'error', message: 'Annulée' }); });
  service = new CopilotService();
});

afterEach(async () => {
  await service.stop();
  vi.restoreAllMocks();
});

describe('Copilot', () => {
  it('associe des dépôts dans une session isolée avec le skill dédié, sans créer une estimation', async () => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: '{"items":[]}' } });
    expect(await service.associateRepositories('[]', new AbortController().signal)).toBe('{"items":[]}');
    const options = sdk.createSession.mock.calls[0]![0];
    expect(options.systemMessage).toMatchObject({ mode: 'replace', content: expect.stringContaining('# Association des dépôts') });
    expect(options).toMatchObject({ tools: { availableTools: [] }, enableConfigDiscovery: false, state: { memory: { enabled: false } } });
    expect(sdk.session.rpc.options.update).toHaveBeenCalledWith({ plugins: { installed: [] } });
    expect(sdk.session.sendAndWait).toHaveBeenCalledWith({
      prompt: '[]',
      responseSchema: expect.objectContaining({
        type: 'object', additionalProperties: false, required: ['items'],
        properties: { items: expect.objectContaining({ type: 'array', items: expect.objectContaining({
          additionalProperties: false, required: ['workItemId', 'repositoryIds', 'confidence', 'reason'],
        }) }) },
      }),
    }, expect.any(Number));
    expect(service.get(42)).toBeNull();
    expect(sdk.deleteSession).toHaveBeenCalledOnce();
  });

  it('annule une association lors du nettoyage même si la génération ne répond plus', async () => {
    sdk.session.sendAndWait.mockImplementationOnce(() => new Promise(() => {}));
    const request = service.associateRepositories('[]', new AbortController().signal);
    const rejected = expect(request).rejects.toThrow('contexte Copilot a changé');
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledOnce());
    await service.clear();
    await rejected;
    expect(sdk.session.abort).toHaveBeenCalledOnce();
    expect(sdk.session.disconnect).toHaveBeenCalledOnce();
  });

  it('fournit le code OAuth avant d’ouvrir GitHub, partage la connexion en cours et détecte son succès sans lancer de modèle', async () => {
    const first = service.login();
    const second = service.login();
    expect(await first).toMatchObject({
      connected: false,
      loginFlow: { status: 'waiting', userCode: 'DEMO-CODE', verificationUri: 'https://github.com/login/device' },
    });
    expect(await second).toEqual(await first);
    expect(sdk.session.rpc.accounts.login.begin).toHaveBeenCalledOnce();
    expect(sdk.clientOptions).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'coding-agent', runtime: expect.objectContaining({ kind: 'spawned-stdio' }),
      github: { useLoggedInUser: true },
    }));
    expect(sdk.session.rpc.accounts.login.begin).toHaveBeenCalledWith({ kind: 'gitHub', method: 'device-code' });
    expect(JSON.stringify(await service.connectionStatus())).not.toContain('flow-demo');
    expect(() => service.start(42, async () => context)).toThrow('Termine la connexion');
    finishLogin({ kind: 'completed', result: { status: 'completed', login: 'demo' } });
    await vi.waitFor(() => expect(sdk.deleteSession).toHaveBeenCalledOnce());
    expect(await service.connectionStatus()).toEqual({ connected: true, login: 'demo' });
    expect(sdk.session.sendAndWait).not.toHaveBeenCalled();
  });

  it('annule le code en cours et ne conserve pas un code annulé dans la réponse', async () => {
    await service.login();
    await service.cancelLogin();
    expect(await service.connectionStatus()).toMatchObject({
      loginFlow: { status: 'failed', error: expect.stringContaining('Connexion annulée') },
    });
    expect(JSON.stringify(await service.connectionStatus())).not.toContain('DEMO-CODE');
    expect(sdk.session.rpc.accounts.login.cancel).toHaveBeenCalledOnce();
  });

  it('refuse une URL de validation non GitHub et nettoie la session sans exposer de code', async () => {
    sdk.session.rpc.accounts.login.begin.mockResolvedValueOnce({
      ...loginStep, step: { ...loginStep.step, kind: 'device-code', userCode: 'DEMO-CODE', verificationUri: 'https://example.invalid/login/device', expiresIn: 900, interval: 5 },
    });
    sdk.session.rpc.accounts.login.cancel.mockResolvedValueOnce();
    await expect(service.login()).rejects.toThrow('informations de connexion');
    expect(sdk.session.rpc.accounts.login.advance).not.toHaveBeenCalled();
    expect(sdk.session.disconnect).toHaveBeenCalledOnce();
  });

  it('refuse le stockage du jeton en clair au lieu d’accepter implicitement', async () => {
    await service.login();
    finishLogin({ kind: 'completed', result: { status: 'needs-plaintext-consent' } });
    await vi.waitFor(async () => expect(await service.connectionStatus()).toMatchObject({
      loginFlow: { status: 'failed', error: expect.stringContaining('refuse de stocker le jeton en clair') },
    }));
    await service.cancelLogin();
    expect(sdk.session.rpc.accounts.login.advance).toHaveBeenCalledOnce();
  });

  it('signale un code expiré et libère le flux d’autorisation', async () => {
    sdk.session.rpc.accounts.login.begin.mockResolvedValueOnce({
      flowId: 'flow-demo',
      step: { kind: 'device-code', userCode: 'DEMO-CODE', verificationUri: 'https://github.com/login/device', expiresIn: 0.02, interval: 0.01 },
    });
    await service.login();
    await vi.waitFor(async () => expect(await service.connectionStatus()).toMatchObject({
      loginFlow: { status: 'failed', error: expect.stringContaining('a expiré') },
    }));
    await service.cancelLogin();
    expect(sdk.session.rpc.accounts.login.cancel).toHaveBeenCalledOnce();
  });

  it('transmet du texte avec provenance et surlignages, sans scripts ni images, et refuse un contexte excessif', () => {
    const serialized = copilotContext(context);
    const data = JSON.parse(serialized);
    expect(data.sources[0]).toMatchObject({
      id: 42, via: { from: 7, relation: 'Prédécesseur' },
      sections: [{ text: 'Ajouter un filtre optionnel.', highlights: context.sources[0]!.sections[0]!.highlights }],
    });
    expect(data.wikis[0]).toMatchObject({ text: 'Tester les résultats vides.', sourceIds: [42] });
    expect(data.warnings).toEqual(context.warnings);
    expect(serialized).not.toContain('IGNORE_RULES');
    expect(serialized).not.toContain('IMAGE_BYTES');
    expect(() => copilotContext({ ...context, warnings: ['x'.repeat(200_001)] })).toThrow('Aucun extrait n’a été envoyé');
  });

  it('vérifie la connexion sans lancer de modèle et ne renvoie que l’état et le login', async () => {
    sdk.getAuthStatus.mockResolvedValueOnce({ isAuthenticated: true, login: 'demo', statusMessage: 'Détail interne' });
    expect(await service.connectionStatus()).toEqual({ connected: true, login: 'demo' });
    expect(sdk.createSession).not.toHaveBeenCalled();
    expect(sdk.stop).toHaveBeenCalledOnce();
    sdk.getAuthStatus.mockRejectedValueOnce(new Error('Connexion impossible'));
    await expect(service.connectionStatus()).rejects.toThrow('Connexion impossible');
    expect(sdk.stop).toHaveBeenCalledTimes(2);
  });

  it('charge le vrai skill, isole la session sans outils, affiche la sortie progressive puis nettoie la session', async () => {
    const answer = deferred<Awaited<ReturnType<typeof sdk.session.sendAndWait>>>();
    sdk.session.sendAndWait.mockReturnValueOnce(answer.promise);
    const job = service.start(42, async () => context);
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledOnce());
    const options = sdk.createSession.mock.calls[0]![0];
    expect(options).toMatchObject({
      tools: { availableTools: [], manageScheduleEnabled: false }, enableConfigDiscovery: false,
      instructions: { skipCustomInstructions: true, onDemandDiscovery: false },
      git: { enableHostGitOperations: false, coauthorEnabled: false },
      hooks: { enableRepositoryHooks: false },
      skills: { enabled: false, includedBuiltinSkills: [] },
      agents: { localDiscoveryOnly: true },
      mcp: { oauthTokenStorage: 'in-memory' },
      experiments: { enableExperimentalMode: false },
      state: {
        infiniteSessions: { enabled: false }, enableCrossSessionStore: false,
        skipEmbeddingRetrieval: true, memory: { enabled: false },
      },
    });
    expect(sdk.session.rpc.options.update).toHaveBeenCalledWith({ plugins: { installed: [] } });
    expect(options.workingDirectory).not.toBe(HUB_REPO_ROOT);
    expect(options.systemMessage).toMatchObject({ mode: 'replace', content: expect.stringContaining('# Estimation indicative') });
    expect(sdk.session.sendAndWait.mock.calls[0]![0].prompt).toContain('"highlights":[{"text":"filtre optionnel"');
    expect(options.permissions!.onRequest!({ kind: 'read', path: 'example.txt', intention: 'Inspecter' }, { sessionId: 'test' })).toMatchObject({ kind: 'reject' });
    sdk.session.on.mock.calls[0]![1]({ data: { deltaContent: 'Réponse en cours' } });
    expect(service.get(42)).toMatchObject({ id: job.id, status: 'running', output: 'Réponse en cours' });
    answer.resolve({ data: { content: '**4 à 8 heures** · À valider.' } });
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'completed', html: expect.stringContaining('<strong>4 à 8 heures</strong>') });
    expect(sdk.deleteSession).toHaveBeenCalledWith('synthetic-session');
    expect(existsSync(options.workingDirectory!)).toBe(false);
  });

  it('refuse de charger les données Azure ou de lancer une estimation sans connexion Copilot', async () => {
    sdk.getAuthStatus.mockResolvedValueOnce({ isAuthenticated: false });
    const load = vi.fn(async () => context);
    service.start(42, load);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: expect.stringContaining('Ouvre Connexions') });
    expect(load).not.toHaveBeenCalled();
    expect(sdk.createSession).not.toHaveBeenCalled();
  });

  it('partage le même lancement, limite la concurrence et annule la session active', async () => {
    const answer = deferred<Awaited<ReturnType<typeof sdk.session.sendAndWait>>>();
    sdk.session.sendAndWait.mockReturnValueOnce(answer.promise);
    sdk.session.abort.mockImplementationOnce(async () => { answer.resolve(undefined); });
    const first = service.start(42, async () => context);
    expect(service.start(42, async () => context).id).toBe(first.id);
    expect(() => service.start(43, async () => context)).toThrow('déjà en cours');
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledOnce());
    expect(await service.cancel(42)).toMatchObject({ status: 'cancelled', error: 'Estimation annulée.' });
    expect(sdk.session.abort).toHaveBeenCalledOnce();
    expect(sdk.session.disconnect).toHaveBeenCalledOnce();
  });

  it('signale un dépassement de délai et interrompt le modèle', async () => {
    const timeout = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timeout.signal);
    const answer = deferred<Awaited<ReturnType<typeof sdk.session.sendAndWait>>>();
    sdk.session.sendAndWait.mockReturnValueOnce(answer.promise);
    sdk.session.abort.mockImplementationOnce(async () => { answer.resolve(undefined); });
    service.start(42, async () => context);
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledOnce());
    timeout.abort(new Error('Timeout'));
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: 'Copilot a dépassé le délai de trois minutes. Réessaie.' });
    expect(sdk.session.abort).toHaveBeenCalledOnce();
  });

  it('remonte une erreur du modèle, accepte une nouvelle tentative et ne transforme pas une réponse vide en succès', async () => {
    sdk.session.sendAndWait.mockRejectedValueOnce(new Error('Quota épuisé'));
    const first = service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: 'Quota épuisé' });
    sdk.session.sendAndWait.mockResolvedValueOnce(undefined);
    expect(service.start(42, async () => context).id).not.toBe(first.id);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: expect.stringContaining('sans fournir d’estimation') });
  });

  it('oublie les résultats lors d’un changement Azure et empêche un ancien contexte de lancer le modèle', async () => {
    const pending = deferred<AnalysisContext>();
    const load = vi.fn(() => pending.promise);
    service.start(42, load);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    const clearing = service.clear();
    expect(service.get(42)).toBeNull();
    pending.resolve(context);
    await clearing;
    expect(sdk.session.sendAndWait).not.toHaveBeenCalled();
    expect(service.get(42)).toBeNull();
    await service.stop();
    expect(() => service.start(42, async () => context)).toThrow('service Copilot est arrêté');
  });
});

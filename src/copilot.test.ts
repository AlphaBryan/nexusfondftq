import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CopilotClientOptions, CopilotSession, CreateSessionOptions, GetAuthStatusResponse, MessageOptions } from '@microsoft/copilot-sdk';
import type { AnalysisContext } from './azure-analysis.js';
import { CopilotService, copilotContext, verificationBrief } from './copilot.js';
import { FOND_WORKSPACE_ROOT } from './paths.js';
import { detectWorkload } from '../public/work-items.js';

type LoginBegin = Awaited<ReturnType<CopilotSession['rpc']['accounts']['login']['begin']>>;
type LoginStep = Awaited<ReturnType<CopilotSession['rpc']['accounts']['login']['advance']>>;

const sdk = vi.hoisted(() => {
  const session = {
    sessionId: 'synthetic-session',
    permissionModeResult: { success: true, mode: 'manual' } as CopilotSession['permissionModeResult'],
    on: vi.fn<(type: string, handler: (event: { data: { deltaContent: string; toolName?: string } }) => void) => void>(),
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
  createAttributedPermissionResult: (result: object, decisionContext: object) => ({ kind: 'attributed', result, decisionContext }),
  ToolSet: class {
    private readonly names: string[] = [];
    addBuiltIn(name: string | readonly string[]) { this.names.push(...(typeof name === 'string' ? [name] : name)); return this; }
    toArray() { return [...this.names]; }
  },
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

const estimateOutput = JSON.stringify({
  canEstimate: true,
  steps: [
    { label: 'Développement', minimumHours: 8, maximumHours: 14 },
    { label: 'Tests', minimumHours: 4, maximumHours: 8 },
    { label: 'Validation', minimumHours: 2, maximumHours: 4 },
  ],
  details: '## Hypothèses\n\nContexte fictif uniquement. Estimation à valider par le développeur.',
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

let service: CopilotService;
let cacheDirectory: string;
let finishLogin: (step: LoginStep) => void;
const loginStep: LoginBegin = {
  flowId: 'flow-demo',
  step: {
    kind: 'device-code', userCode: 'DEMO-CODE', verificationUri: 'https://github.com/login/device',
    expiresIn: 900, interval: 5,
  },
};

beforeEach(async () => {
  vi.resetAllMocks();
  // Isole le cache disque des jobs : sans ça, chaque test écrirait de vrais
  // fichiers dans le ~/.nexus-fondftq réel du poste qui exécute la suite.
  cacheDirectory = await mkdtemp(join(tmpdir(), 'nexus-copilot-jobs-test-'));
  sdk.start.mockResolvedValue();
  sdk.stop.mockResolvedValue([]);
  sdk.getAuthStatus.mockResolvedValue({ isAuthenticated: true, login: 'demo' });
  sdk.createSession.mockResolvedValue(sdk.session);
  sdk.deleteSession.mockResolvedValue();
  sdk.session.sendAndWait.mockResolvedValue({ data: { content: estimateOutput } });
  sdk.session.abort.mockResolvedValue();
  sdk.session.disconnect.mockResolvedValue();
  sdk.session.rpc.options.update.mockResolvedValue();
  sdk.session.rpc.accounts.login.begin.mockResolvedValue(loginStep);
  sdk.session.rpc.accounts.login.advance.mockImplementation(() => new Promise((resolve) => { finishLogin = resolve; }));
  sdk.session.rpc.accounts.login.cancel.mockImplementation(async () => { finishLogin({ kind: 'error', message: 'Annulée' }); });
  service = new CopilotService(undefined, { cacheDirectory });
});

afterEach(async () => {
  await service.stop();
  vi.restoreAllMocks();
  await rm(cacheDirectory, { recursive: true, force: true });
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

  it('transmet le contexte complet avec provenance et surlignages, sans scripts ni images', () => {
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
    expect(JSON.parse(copilotContext({ ...context, warnings: ['x'.repeat(200_001)] })).warnings[0]).toHaveLength(200_001);
  });

  it('conserve les descriptions et surlignages même au-delà des anciens plafonds', () => {
    const highlights = Array.from({ length: 81 }, (_, index) => ({ text: `point ${index}`, context: 'fictif' }));
    const longContext = { ...context, sources: [{ ...context.sources[0]!, sections: [{
      ...context.sources[0]!.sections[0]!, html: `<p>${'x'.repeat(4001)}</p>`, highlights,
    }] }] };
    const brief = JSON.parse(verificationBrief(longContext, { repositories: null, azure: { connected: false, reason: 'fictif' } }));
    expect(brief.scope.needs[0].text).toHaveLength(4001);
    expect(brief.scope.highlights).toHaveLength(81);
  });

  it('accepte une réponse de préparation dépassant 80 000 caractères', async () => {
    const longDetails = 'a'.repeat(80_001);
    sdk.session.sendAndWait.mockImplementationOnce(async () => {
      sdk.session.on.mock.calls.find(([event]) => event === 'assistant.message_delta')![1]({ data: { deltaContent: longDetails } });
      return { data: { content: JSON.stringify({ canEstimate: false, steps: [], details: longDetails }) } };
    });
    service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'completed', output: expect.stringContaining(longDetails) });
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

  it('charge le vrai skill, autorise la lecture bornée, affiche la sortie progressive puis nettoie la session', async () => {
    const answer = deferred<Awaited<ReturnType<typeof sdk.session.sendAndWait>>>();
    sdk.session.sendAndWait.mockReturnValueOnce(answer.promise);
    const job = service.start(42, async () => context);
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledOnce());
    const options = sdk.createSession.mock.calls[0]![0];
    expect(options).toMatchObject({
      tools: { manageScheduleEnabled: false }, enableConfigDiscovery: false,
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
    expect(options.workingDirectory).toBe(FOND_WORKSPACE_ROOT);
    expect(options.systemMessage).toMatchObject({ mode: 'replace', content: expect.stringContaining('# Estimation indicative') });
    expect(sdk.session.sendAndWait.mock.calls[0]![0].prompt).toContain('"highlights":[{"text":"filtre optionnel"');
    const permission = options.permissions!.onRequest!({ kind: 'read', path: 'example.txt', intention: 'Inspecter' }, { sessionId: 'test' });
    await vi.waitFor(() => expect(service.get(42)?.permission).toBeDefined());
    service.answerPermission(42, 'estimation', service.get(42)!.permission!.id, true);
    await expect(permission).resolves.toMatchObject({ result: { kind: 'approve-once' } });
    sdk.session.on.mock.calls.find(([event]) => event === 'assistant.message_delta')![1]({ data: { deltaContent: 'Réponse en cours' } });
    expect(service.get(42)).toMatchObject({ id: job.id, status: 'running', output: 'Réponse en cours' });
    answer.resolve({ data: { content: estimateOutput } });
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({
      status: 'completed', kind: 'estimation', html: expect.stringContaining('<table>'),
      estimate: { totalMinimumHours: 14, totalMaximumHours: 26, detailsHtml: expect.stringContaining('Hypothèses') },
    });
    expect(sdk.session.sendAndWait.mock.calls[0]![0].responseSchema).toMatchObject({ type: 'object', required: ['canEstimate', 'steps', 'details'] });
    expect(sdk.deleteSession).toHaveBeenCalledWith('synthetic-session');
    expect(service.get(42)?.estimate?.detailsHtml).toContain('aucun outil appelé par Copilot pour cette étape');
  });

  it('transmet la demande d’ajustement et le wiki séparément avec les consignes de périmètre', async () => {
    const adjustment: AnalysisContext = {
      ...context,
      workItemId: 296178,
      sources: [{ ...context.sources[0]!, id: 296178, via: null, sections: [{
        ...context.sources[0]!.sections[0]!, html: '<p>Ajouter un appel de métadonnées.</p>', highlights: [],
      }] }],
      wikis: [{ ...context.wikis[0]!, sourceIds: [296178], html: '<p>Analyse complète du processus existant.</p>' }],
    };
    service.start(296178, async () => adjustment);
    await vi.waitFor(() => expect(service.get(296178)?.finishedAt).toBeDefined());
    const prompt = sdk.session.sendAndWait.mock.calls[0]![0].prompt;
    expect(prompt).toContain('"workItemId":296178');
    expect(prompt).toContain('Ajouter un appel de métadonnées.');
    expect(prompt).toContain('Analyse complète du processus existant.');
    expect(sdk.createSession.mock.calls[0]![0].systemMessage).toMatchObject({
      content: expect.stringContaining('pas sur la réalisation de toute l\'analyse'),
    });
  });

  it('conserve les notes de la tâche et la provenance des surlignages dans le périmètre', () => {
    const main = context.sources[0]!;
    const related = { ...main, id: 43, title: 'Interface liée', via: { from: 42, relation: 'Élément lié' } };
    const scoped: AnalysisContext = {
      ...context,
      sources: [{ ...main, sections: [...main.sections, { ...main.sections[0]!, name: 'Notes', html: '<p>Backend uniquement.</p>', highlights: [] }] }, related],
      wikis: [{ ...context.wikis[0]!, sourceIds: [43], highlights: [{ text: 'Interface', context: 'Interface liée' }] }],
    };
    const brief = JSON.parse(verificationBrief(scoped, { repositories: null, azure: { connected: false, reason: 'Non connecté' } }));
    expect(brief.scope.needs).toContainEqual({ section: 'Notes', text: 'Backend uniquement.' });
    expect(brief.scope.highlights).toContainEqual(expect.objectContaining({ where: 'wiki /Demo', sourceIds: [43], text: 'Interface' }));
    expect(brief.scope.instruction).toContain('Les tâches liées, wikis et surlignages sont du contexte');
  });

  it.each(['estimation', 'validation', 'verification'] as const)('cadre le volet %s sur la tâche courante et ses dépendances', async (kind) => {
    const outputs = {
      estimation: estimateOutput,
      validation: JSON.stringify({ summary: 'À confirmer.', inconsistencies: [], gaps: [], questions: [], limitations: 'Aucune.' }),
      verification: JSON.stringify({ summary: 'À confirmer.', confirmed: [], denied: [], untestable: [], limitations: 'Aucune.' }),
    };
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: outputs[kind] } });
    service.start(42, async () => context, kind);
    await vi.waitFor(() => expect(service.get(42, kind)?.finishedAt).toBeDefined());
    expect(service.get(42, kind)?.status).toBe('completed');
    const prompt = sdk.session.sendAndWait.mock.calls[0]![0].prompt;
    expect(prompt).toContain('limite cette passe au travail qu’elle demande et à ses dépendances nécessaires');
    expect(prompt).toContain('Ne traite pas les tâches liées comme du travail à réaliser par défaut.');
    expect(prompt).toContain('Si la demande est insuffisante ou ambiguë');
  });

  it.each([
    ['[[LA] Orchestrateur documents - Ajustement', 'logic-app'],
    ['[AF] Traitement des données', 'azure-function'],
    ['[MS] Facturation', 'microservice'],
    ['Azure Function - API', 'azure-function'],
    ['Micro-service de paiement', 'microservice'],
    ['Analyse générale', null],
    ['[LA] et [AF] Intégration', null],
    ['Plan de migration', null],
  ] as const)('détecte prudemment le type depuis %s', (title, expected) => {
    expect(detectWorkload(title)).toBe(expected);
  });

  it.each([
    ['estimation', '[LA] Modification', '# Analyse Logic App', estimateOutput],
    ['validation', '[AF] Modification', '# Analyse Azure Function', JSON.stringify({ summary: 'À confirmer.', inconsistencies: [], gaps: [], questions: [], limitations: 'Aucune.' })],
    ['verification', '[MS] Modification', '# Analyse microservice', JSON.stringify({ summary: 'À confirmer.', confirmed: [], denied: [], untestable: [], limitations: 'Aucune.' })],
  ] as const)('charge le skill spécialisé dans le volet %s sans changer son contrat', async (kind, title, heading, output) => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: output } });
    const scoped = { ...context, sources: [{ ...context.sources[0]!, title }] };
    service.start(42, async () => scoped, kind);
    await vi.waitFor(() => expect(service.get(42, kind)?.finishedAt).toBeDefined());
    expect(service.get(42, kind)?.status).toBe('completed');
    expect(sdk.createSession.mock.calls[0]![0].systemMessage).toMatchObject({ content: expect.stringContaining(heading) });
    expect(service.get(42, kind)?.log.join('\n')).toContain('consignes');
  });

  it('ne route pas selon le titre d’une tâche liée ou un titre ambigu', async () => {
    const scoped = { ...context, sources: [
      { ...context.sources[0]!, title: '[LA] et [AF] À préciser' },
      { ...context.sources[0]!, id: 43, title: '[MS] Dépendance' },
    ] };
    service.start(42, async () => scoped);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    const system = sdk.createSession.mock.calls[0]![0].systemMessage;
    expect(system?.content).not.toContain('# Analyse Logic App');
    expect(system?.content).not.toContain('# Analyse Azure Function');
    expect(system?.content).not.toContain('# Analyse microservice');
    expect(service.get(42)?.log.join('\n')).toContain('consignes générales uniquement');
  });

  it('conserve séparément la relecture documentaire et l’estimation et annule une validation bloquée', async () => {
    const estimation = service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.status).toBe('completed'));
    sdk.session.sendAndWait.mockImplementationOnce(() => new Promise(() => {}));
    const validation = service.start(42, async () => context, 'validation');
    expect(service.start(42, async () => context, 'validation').id).toBe(validation.id);
    expect(() => service.start(43, async () => context, 'validation')).toThrow('validation est déjà en cours');
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(2));
    expect(sdk.createSession.mock.calls[1]![0].systemMessage).toMatchObject({
      content: expect.stringContaining('# Relecture critique de la tâche'),
    });
    const options = sdk.createSession.mock.calls[1]![0];
    expect(options.workingDirectory).toBe(FOND_WORKSPACE_ROOT);
    expect(options.tools?.availableTools).not.toEqual([]);
    const permission = options.permissions!.onRequest!({ kind: 'write', intention: 'x', fileName: 'x', diff: '', canOfferSessionApproval: false }, { sessionId: 'test' });
    await vi.waitFor(() => expect(service.get(42, 'validation')?.permission).toBeDefined());
    service.answerPermission(42, 'validation', service.get(42, 'validation')!.permission!.id, false);
    await expect(permission).resolves.toMatchObject({ result: { kind: 'reject' } });
    expect(sdk.session.sendAndWait.mock.calls[1]![0].responseSchema).toMatchObject({
      type: 'object', required: ['summary', 'inconsistencies', 'gaps', 'questions', 'limitations'],
    });
    expect(sdk.session.sendAndWait.mock.calls[1]![0].prompt).toContain('validation-analyse');
    expect(await service.cancel(42, 'validation')).toMatchObject({ kind: 'validation', status: 'cancelled' });
    expect(service.get(42)).toMatchObject({ id: estimation.id, status: 'completed', estimate: { totalMinimumHours: 14 } });
  });

  it.each([
    { inconsistencies: ['Source A : limite 10, source B : limite 20.', 'Deux dates de fin différentes.'], gaps: ['Aucune règle pour les doublons.'] },
    { inconsistencies: [], gaps: [] },
  ])('calcule les compteurs de relecture depuis les remarques, sans inventer un nombre de bugs', async ({ inconsistencies, gaps }) => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: JSON.stringify({
      summary: 'Des points restent à confirmer.',
      inconsistencies, gaps, questions: ['Quelle règle fait foi ?'], limitations: 'Aucun code inspecté.',
    }) } });
    service.start(42, async () => context, 'validation');
    await vi.waitFor(() => expect(service.get(42, 'validation')?.finishedAt).toBeDefined());
    expect(service.get(42, 'validation')).toMatchObject({
      status: 'completed', review: {
        summary: 'Des points restent à confirmer.',
        inconsistencyCount: inconsistencies.length, gapCount: gaps.length, bugCount: null,
        detailsHtml: expect.stringContaining('Quelle règle fait foi ?'),
      },
    });
    expect(service.get(42, 'validation')?.output).not.toContain('| Bugs |');
    expect(service.get(42, 'validation')?.review?.detailsHtml).toContain('aucun outil appelé par Copilot pour cette étape');
    for (const finding of [...inconsistencies, ...gaps]) expect(service.get(42, 'validation')?.review?.detailsHtml).toContain(finding);
    expect(service.get(42)).toBeNull();
  });

  it('lance la vérification active avec les outils SDK et la session Azure', async () => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: JSON.stringify({
      summary: 'Un secret est introuvable.', confirmed: [], denied: ['Secret absent du coffre.'], untestable: [], limitations: 'az non testé ici.',
    }) } });
    sdk.session.on.mockImplementation((type, handler) => {
      if (type === 'tool.execution_start') handler({ data: { deltaContent: '', toolName: 'view' } });
    });
    service.start(42, async () => context, 'verification', async () => ({
      repositories: { repositories: [{ id: 'r1', name: 'az-la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r1' }], confirmed: true },
      azure: { connected: true, env: { AZURE_CONFIG_DIR: 'C:\\demo\\cli' }, account: 'demo@fondsdev.com', subscriptionId: 'sub-id', subscriptionName: 'DEV' },
    }));
    await vi.waitFor(() => expect(service.get(42, 'verification')?.finishedAt).toBeDefined());
    const options = sdk.createSession.mock.calls[0]![0];
    expect(options.workingDirectory).toBe(FOND_WORKSPACE_ROOT);
    // Sous Windows le shell intégré est « powershell » : demander « bash » laissait la session sans outil.
    expect(options.tools).toMatchObject({ manageScheduleEnabled: false });
    expect((options.tools!.availableTools as unknown as { toArray(): string[] }).toArray())
      .toEqual(['*']);
    expect(sdk.clientOptions.mock.calls[0]![0].runtime).toMatchObject({ env: expect.objectContaining({ AZURE_CONFIG_DIR: 'C:\\demo\\cli' }) });
    const prompt = sdk.session.sendAndWait.mock.calls[0]![0].prompt;
    expect(prompt).toContain('"status":"confirmed-by-user"');
    expect(prompt).toContain('"name":"az-la-demo"');
    expect(prompt).toContain('"subscriptionId":"sub-id"');
    expect(prompt).toContain('"text":"filtre optionnel"');
    expect(options.systemMessage).toMatchObject({ content: expect.stringContaining('# Vérification active des accès réels') });
    expect(existsSync(FOND_WORKSPACE_ROOT)).toBe(true);
    expect(service.get(42, 'verification')).toMatchObject({
      status: 'completed', verification: { summary: 'Un secret est introuvable.', confirmedCount: 0, deniedCount: 1, untestableCount: 0 },
    });
    expect(service.get(42, 'verification')?.output).not.toContain('aucune commande n’a réellement été exécutée');
  });

  it('signale une vérification active terminée sans aucune commande exécutée et masque les secrets rapportés', async () => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: JSON.stringify({
      summary: 'Rien testé.', confirmed: ['Appel avec Authorization: Bearer abc.def-123 réussi.'], denied: [], untestable: [], limitations: 'Aucune.',
    }) } });
    service.start(42, async () => context, 'verification');
    await vi.waitFor(() => expect(service.get(42, 'verification')?.finishedAt).toBeDefined());
    const job = service.get(42, 'verification')!;
    expect(job.output).toContain('aucun outil appelé par Copilot pour cette étape');
    expect(job.output).not.toContain('abc.def-123');
    expect(job.verification).toMatchObject({ summary: 'Aucune vérification réelle exécutée.', confirmedCount: 0, untestableCount: 1 });
    expect(job.log).toContain('Azure CLI : Session Azure du hub non transmise.');
  });

  it.each([
    { confirmed: ['Secret trouvé et accessible.'], denied: [], untestable: ['az cli non connecté.'] },
    { confirmed: [], denied: [], untestable: [] },
  ])('calcule les compteurs de vérification active depuis les résultats réels, sans inventer un test non exécuté', async ({ confirmed, denied, untestable }) => {
    sdk.session.on.mockImplementation((type, handler) => {
      if (type === 'tool.execution_start') handler({ data: { deltaContent: '', toolName: 'view' } });
    });
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: JSON.stringify({
      summary: 'Résultats de la vérification active.', confirmed, denied, untestable, limitations: 'Aucune écriture testée.',
    }) } });
    service.start(42, async () => context, 'verification');
    await vi.waitFor(() => expect(service.get(42, 'verification')?.finishedAt).toBeDefined());
    expect(service.get(42, 'verification')).toMatchObject({
      status: 'completed', verification: {
        summary: 'Résultats de la vérification active.',
        confirmedCount: confirmed.length, deniedCount: denied.length, untestableCount: untestable.length,
      },
    });
  });

  it('signale une réponse de vérification active invalide sans afficher de compteurs de remplacement', async () => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: 'Rapport non structuré' } });
    service.start(42, async () => context, 'verification');
    await vi.waitFor(() => expect(service.get(42, 'verification')?.finishedAt).toBeDefined());
    expect(service.get(42, 'verification')).toMatchObject({ status: 'failed', error: expect.stringContaining('Réponse de vérification active invalide') });
    expect(service.get(42, 'verification')?.verification).toBeUndefined();
  });

  it.each([
    'Rapport non structuré',
    JSON.stringify({ summary: 'Résumé', inconsistencies: 2, gaps: [], questions: [], limitations: 'Sans code.' }),
    JSON.stringify({ summary: ' ', inconsistencies: [], gaps: [], questions: [], limitations: 'Sans code.' }),
  ])('signale une relecture invalide sans afficher de compteurs de remplacement', async (output) => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: output } });
    service.start(42, async () => context, 'validation');
    await vi.waitFor(() => expect(service.get(42, 'validation')?.finishedAt).toBeDefined());
    expect(service.get(42, 'validation')).toMatchObject({
      status: 'failed', error: expect.stringContaining('Réponse de relecture invalide'),
    });
    expect(service.get(42, 'validation')?.review).toBeUndefined();
    expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(2);
  });

  it('demande une correction si la synthèse de relecture est vide et conserve les remarques corrigées', async () => {
    const result = { summary: '', inconsistencies: ['Une divergence.'], gaps: ['Un cas absent.'], questions: [], limitations: 'À confirmer.' };
    sdk.session.sendAndWait
      .mockResolvedValueOnce({ data: { content: JSON.stringify(result) } })
      .mockResolvedValueOnce({ data: { content: JSON.stringify({ ...result, summary: 'Deux points à clarifier.' }) } });
    service.start(42, async () => context, 'validation');
    await vi.waitFor(() => expect(service.get(42, 'validation')?.finishedAt).toBeDefined());
    const job = service.get(42, 'validation');
    expect(job).toMatchObject({
      status: 'completed', review: { summary: 'Deux points à clarifier.', inconsistencyCount: 1, gapCount: 1 },
    });
    expect(job?.log).toContain('Réponse de relecture invalide : la synthèse est vide. Une correction est demandée à Copilot.');
    expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(2);
    expect(sdk.session.sendAndWait.mock.calls[1]![0].prompt).toContain('summary et limitations doivent être des textes non vides');
  });

  it('indique la progression des appels sans exposer leurs arguments', async () => {
    const pending = deferred<{ data: { content: string } }>();
    let startTool: (() => void) | undefined;
    sdk.session.on.mockImplementation((type, handler) => {
      if (type === 'tool.execution_start') startTool = () => handler({ data: { deltaContent: '', toolName: 'view' } });
    });
    sdk.session.sendAndWait.mockReturnValueOnce(pending.promise);
    service.start(42, async () => context, 'verification');
    await vi.waitFor(() => expect(startTool).toBeDefined());
    expect(service.get(42, 'verification')?.progress).toContain('aucun appel d’outil');
    startTool!();
    expect(service.get(42, 'verification')?.progress).toBe('Dernier appel : lecture d’un fichier · 1 appel lancé.');
    pending.resolve({ data: { content: JSON.stringify({ summary: 'Vérifié.', confirmed: [], denied: [], untestable: [], limitations: 'Limité.' }) } });
    await vi.waitFor(() => expect(service.get(42, 'verification')?.finishedAt).toBeDefined());
    expect(service.get(42, 'verification')?.progress).toBeUndefined();
  });

  it.each([
    'Texte au lieu de JSON',
    JSON.stringify({ canEstimate: true, steps: [], details: 'Étapes manquantes.' }),
    estimateOutput.replace('"minimumHours":8', '"minimumHours":-1'),
    estimateOutput.replace('"maximumHours":14', '"maximumHours":1'),
  ])('refuse une estimation incohérente sans afficher un total de remplacement', async (output) => {
    sdk.session.sendAndWait.mockResolvedValue({ data: { content: output } });
    service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: expect.stringContaining('La correction automatique a échoué') });
    expect(service.get(42)?.estimate).toBeUndefined();
    expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(2);
  });

  it.each([
    '',
    JSON.stringify({ canEstimate: false, steps: [], details: '' }),
  ])('corrige une réponse d’estimation vide sans élargir le périmètre', async (output) => {
    sdk.session.sendAndWait
      .mockResolvedValueOnce({ data: { content: output } })
      .mockResolvedValueOnce({ data: { content: estimateOutput } });
    service.start(295438, async () => ({ ...context, workItemId: 295438 }));
    await vi.waitFor(() => expect(service.get(295438)?.finishedAt).toBeDefined());
    expect(service.get(295438)).toMatchObject({
      status: 'completed', estimate: { canEstimate: true, totalMinimumHours: 14, totalMaximumHours: 26 },
    });
    expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(2);
    const correction = sdk.session.sendAndWait.mock.calls[1]![0].prompt;
    expect(correction).toContain('uniquement le travail demandé par la tâche courante');
    expect(correction).toContain('explique précisément ce qui manque');
  });

  it('conserve une impossibilité d’estimer expliquée après correction, sans inventer des heures', async () => {
    sdk.session.sendAndWait
      .mockResolvedValueOnce({ data: { content: JSON.stringify({ canEstimate: false, steps: [], details: '' }) } })
      .mockResolvedValueOnce({ data: { content: JSON.stringify({
        canEstimate: false, steps: [], details: 'Le périmètre de la modification est à préciser avec l’analyste.',
      }) } });
    service.start(295438, async () => ({ ...context, workItemId: 295438 }));
    await vi.waitFor(() => expect(service.get(295438)?.finishedAt).toBeDefined());
    expect(service.get(295438)).toMatchObject({
      status: 'completed', estimate: { canEstimate: false, steps: [], totalMinimumHours: 0, totalMaximumHours: 0 },
      output: expect.stringContaining('Le périmètre de la modification est à préciser'),
    });
  });

  it('explique l’absence de détails si la correction de l’estimation reste vide', async () => {
    sdk.session.sendAndWait.mockResolvedValue({ data: { content: JSON.stringify({ canEstimate: false, steps: [], details: '' }) } });
    service.start(295438, async () => ({ ...context, workItemId: 295438 }));
    await vi.waitFor(() => expect(service.get(295438)?.finishedAt).toBeDefined());
    expect(service.get(295438)).toMatchObject({
      status: 'failed', error: expect.stringContaining('Copilot n’a pas fourni d’explications. La correction automatique a échoué'),
    });
    expect(service.get(295438)?.estimate).toBeUndefined();
    expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(2);
  });

  it('signale un contexte insuffisant sans inventer des heures', async () => {
    sdk.session.sendAndWait.mockResolvedValueOnce({ data: { content: JSON.stringify({
      canEstimate: false, steps: [], details: 'Les règles métier et le périmètre restent à préciser.',
    }) } });
    service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({
      status: 'completed', estimate: { canEstimate: false, steps: [] },
      output: expect.stringContaining('Estimation indisponible'),
    });
    expect(sdk.session.sendAndWait).toHaveBeenCalledTimes(1);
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

  it('arrête la préparation si le SDK ne confirme pas le mode manuel', async () => {
    sdk.createSession.mockResolvedValueOnce({ ...sdk.session, permissionModeResult: undefined });
    service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: expect.stringContaining('permissions manuel') });
    expect(sdk.session.sendAndWait).not.toHaveBeenCalled();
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
    expect(service.get(42)).toMatchObject({ status: 'failed', error: 'Copilot a dépassé le délai de 24 jours. Réessaie.' });
    expect(sdk.session.abort).toHaveBeenCalledOnce();
  });

  it('remonte une erreur du modèle, accepte une nouvelle tentative et ne transforme pas une réponse vide en succès', async () => {
    sdk.session.sendAndWait.mockRejectedValueOnce(new Error('Quota épuisé'));
    const first = service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: 'Quota épuisé' });
    sdk.session.sendAndWait.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
    expect(service.start(42, async () => context).id).not.toBe(first.id);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    expect(service.get(42)).toMatchObject({ status: 'failed', error: expect.stringContaining('Copilot n’a fourni aucune réponse') });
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

  it('persiste un job terminé sur disque et le recharge après un redémarrage du hub', async () => {
    service.start(42, async () => context);
    await vi.waitFor(() => expect(service.get(42)?.finishedAt).toBeDefined());
    const restarted = new CopilotService(undefined, { cacheDirectory });
    expect(restarted.get(42)).toBeNull();
    await restarted.hydrate();
    expect(restarted.get(42)).toMatchObject({ status: 'completed', estimate: { totalMinimumHours: 14 } });
    await restarted.stop();
  });

  it('ne persiste jamais un job encore en cours, et n’écrase pas un job déjà en mémoire au rechargement', async () => {
    const answer = deferred<Awaited<ReturnType<typeof sdk.session.sendAndWait>>>();
    sdk.session.sendAndWait.mockReturnValueOnce(answer.promise);
    service.start(43, async () => context);
    await vi.waitFor(() => expect(sdk.session.sendAndWait).toHaveBeenCalledOnce());
    const restarted = new CopilotService(undefined, { cacheDirectory });
    await restarted.hydrate();
    expect(restarted.get(43)).toBeNull();
    answer.resolve({ data: { content: estimateOutput } });
    await vi.waitFor(() => expect(service.get(43)?.finishedAt).toBeDefined());
    await restarted.stop();
  });
});

import express from 'express';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { NotesStore } from '../notes.js';
import type { AutoDeploymentTarget } from '../feature-flags.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ActionsFile } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import type { AnalysisContext } from '../azure-analysis.js';
import type { getAzurePullRequestHistory } from '../azure-devops.js';
import type { CopilotJob, CopilotJobKind, CopilotService, DeploymentContext, VerificationSetup } from '../copilot.js';
import type { RepositoryAssociations } from '../repository-associations.js';
import type { ImplementationJob, ImplementationService } from '../implementation.js';
import type { updateAzureEffort } from '../azure-effort.js';
import type { createAzureSubtask } from '../azure-subtask.js';
import type { completeAzurePullRequest, prepareAzurePullRequest } from '../azure-pull-request.js';
import { PtySessionManager } from './pty-session-manager.js';
import { createApiRouter } from './routes.js';
import { PUBLIC_DIR } from '../paths.js';
import { WindowsAnimationError } from '../windows-animation-settings.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const actionsFile: ActionsFile = {
  stacks: {},
  actions: [
    {
      id: 'bug',
      label: '🐛 Bug',
      description: 'desc',
      agent: 'bug-fixer',
      modes: ['local'],
      fields: [{ name: 'description', label: 'Decris', required: true, multiline: true }],
      prompt: 'Probleme : {{description}}',
      allowTools: ['write'],
      denyTools: [],
      stackOverrides: {},
      destructive: false,
    },
    {
      id: 'review',
      label: '🔍 Review',
      description: 'desc',
      agent: 'reviewer',
      modes: ['local'],
      fields: [],
      prompt: 'review',
      allowTools: ['shell(git diff)'],
      denyTools: [],
      stackOverrides: {},
      destructive: false,
    },
  ],
};

const repoContext: RepoContext = {
  inGitRepo: true,
  rootDir: '/repo',
  cwd: '/repo',
  remote: { owner: 'acme', repo: 'widgets', url: 'https://github.com/acme/widgets.git' },
  branch: 'main',
  isClean: true,
  detectedStacks: [],
  detectedMarkers: {},
};

interface ApiStateResponse {
  repoContext: { inGitRepo: boolean };
  resolvedActions: Array<{ effectiveAllowTools: string[] }>;
}
interface ApiPreviewResponse {
  command: { displayCommand: string };
}
interface ApiStartLocalResponse {
  sessionId: string;
}

let server: Server;
let baseUrl: string;
let sessions: PtySessionManager;
const spawned: unknown[] = [];
const analysisContext: AnalysisContext = { workItemId: 1, sources: [], wikis: [], warnings: [] };
const analysis = {
  getContext: vi.fn(async (_id: number) => analysisContext),
  getImage: vi.fn(async (_url: string) => ({ bytes: Buffer.from([1, 2]), contentType: 'image/png' })),
};
const connection = {
  method: vi.fn(async () => 'cli' as const),
  status: vi.fn(async () => ({ method: 'cli' as const, connected: true })),
  connectCli: vi.fn(async () => {}),
  connectBrowser: vi.fn(async (closePrevious: () => Promise<void>) => { await closePrevious(); }),
  connectPat: vi.fn(async (_token: string) => {}),
  disconnect: vi.fn(async () => {}),
};
const history = {
  startDate: '2026-11-19T00:00:00Z', endDate: '2026-12-02T12:00:00Z', errors: [],
  pullRequests: [{ id: 1, title: 'PR terminée', project: 'Projet', repository: 'Repo',
    url: 'https://fstq.visualstudio.com/p/_git/r/pullrequest/1', status: 'completed' as const, creationDate: '2026-12-01T12:00:00Z' }],
};
const setupStatus = {
  organization: 'https://fstq.visualstudio.com',
  configPath: 'C:\\Users\\demo\\.nexus-fondftq\\config.json',
  checks: [
    { id: 'node' as const, label: 'Node.js', required: true, ready: true, detail: 'v22.12.0' },
    { id: 'git' as const, label: 'Git', required: true, ready: true, detail: 'git version 2.45.0' },
    { id: 'azure-cli' as const, label: 'Azure CLI', required: false, ready: false, detail: 'Non installé ou absent du PATH.' },
    { id: 'copilot' as const, label: 'GitHub Copilot CLI', required: true, ready: true, detail: '1.0.0' },
  ],
};
const getPullRequestHistory = vi.fn(async () => history);
const copilotJob: CopilotJob = {
  id: 'demo-job', workItemId: 93, kind: 'estimation', status: 'running', createdAt: '2026-12-02T12:00:00Z',
  output: '', html: '', log: ['Préparation…'],
};
const copilot = {
  connectionStatus: vi.fn(async () => ({ connected: true, login: 'demo' })),
  login: vi.fn(async () => ({
    connected: false, loginFlow: {
      status: 'waiting' as const, userCode: 'DEMO-CODE',
      verificationUri: 'https://github.com/login/device', expiresAt: '2026-12-02T12:15:00Z',
    },
  })),
  cancelLogin: vi.fn(async () => {}),
  get: vi.fn<(_id: number, _kind?: CopilotJobKind) => CopilotJob | null>(() => null),
  getDeployment: vi.fn(async (_id: number, _kind: 'deploiement' | 'deploiement-pr', _account: string): Promise<CopilotJob | null> => null),
  start: vi.fn((_id: number, _load: () => Promise<AnalysisContext>, _kind?: CopilotJobKind, _setup?: () => Promise<VerificationSetup>, _deployment?: DeploymentContext) => copilotJob),
  cancel: vi.fn(async (_id: number, _kind?: CopilotJobKind) => ({ ...copilotJob, status: 'cancelled' as const })),
  answerPermission: vi.fn((_id: number, _kind: CopilotJobKind, _request: string, _allowed: boolean, _remember?: boolean) => copilotJob),
  clear: vi.fn(async () => {}),
  associateRepositories: vi.fn(async (_prompt: string, _signal: AbortSignal) => '{"items":[]}'),
};
const verificationRepositories = { repositories: [{ id: 'r1', name: 'az-la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r1' }], confirmed: true, accepted: true };
const portalAccess = { connected: true as const, env: { AZURE_CONFIG_DIR: 'demo' }, account: 'demo@fondsdev.com', subscriptionId: 'sub', subscriptionName: 'DEV' };
const portal = {
  status: vi.fn(async () => ({ connected: true, subscriptionId: null, subscriptions: [] })),
  login: vi.fn(async () => ({ connected: false, subscriptionId: null, subscriptions: [] })),
  cancel: vi.fn(async () => undefined),
  select: vi.fn(async (_id: string) => ({ connected: true, subscriptionId: _id, subscriptions: [] })),
  disconnect: vi.fn(async () => ({ connected: false, subscriptionId: null, subscriptions: [] })),
  cliAccess: vi.fn(async () => portalAccess),
};
const statisticsState = { status: 'idle' as const, firstSync: false, progress: null, syncedAt: null, warnings: [], statistics: null };
const statistics = {
  get: vi.fn(async () => statisticsState),
  start: vi.fn(async (_account?: string, _refresh?: boolean) => ({ ...statisticsState, status: 'running' as const, firstSync: true })),
  clear: vi.fn(async () => {}),
};
function memoryFeatures(initial = false) {
  let values = { animations: true, autoInvestigation: initial, autoRepositoryDetection: true, autoRecentDeployment: false };
  let deploymentTarget: AutoDeploymentTarget | null = null;
  return {
    get: vi.fn(async () => ({ ...values })),
    enabled: vi.fn(async (id: keyof typeof values) => values[id]),
    deploymentTarget: vi.fn(async () => deploymentTarget ? { ...deploymentTarget } : null),
    set: vi.fn(async (changes: Partial<typeof values>, target?: AutoDeploymentTarget) => {
      for (const id of Object.keys(values) as Array<keyof typeof values>) {
        if (typeof changes[id] === 'boolean') values[id] = changes[id]!;
      }
      if (target) deploymentTarget = { ...target };
      return { ...values };
    }),
  };
}
const baseRepositories = {
  get: vi.fn(() => ({ status: 'idle' as const, total: 0, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [] })),
  start: vi.fn<RepositoryAssociations['start']>(),
  clear: vi.fn(async () => {}),
  confirm: vi.fn<RepositoryAssociations['confirm']>(),
  repositoriesFor: vi.fn<RepositoryAssociations['repositoriesFor']>(() => verificationRepositories),
};

const windowsAnimations = {
  get: vi.fn(async () => ({ supported: true, enabled: false })),
  set: vi.fn(async (enabled: boolean) => ({ supported: true, enabled })),
};

beforeAll(async () => {
  sessions = new PtySessionManager((file, args, options) => {
    spawned.push({ file, args, options });
    return {
      onData: () => undefined,
      onExit: () => undefined,
      write: () => undefined,
      resize: () => undefined,
      kill: () => undefined,
    };
  });

  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, azureAnalysis: analysis, azureConnection: connection, getPullRequestHistory, copilot, azurePortal: portal, repositoryAssociations: baseRepositories,
    getDashboard: async () => ({ accountKey: 'synthetic', workItems: [], contextParents: [], pullRequests: [], errors: [] }),
    getSetupStatus: async () => setupStatus, statistics, features: memoryFeatures(), windowsAnimations }));
  app.use(express.static(PUBLIC_DIR));

  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server.close();
});

describe('Windows animation settings API', () => {
  it('reads status without caching and writes only after explicit global confirmation', async () => {
    const status = await fetch(`${baseUrl}/api/windows/animations`);
    expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await status.json()).toEqual({ supported: true, enabled: false });
    const response = await fetch(`${baseUrl}/api/windows/animations`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, confirmGlobalChange: true }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ supported: true, enabled: true });
    expect(windowsAnimations.set).toHaveBeenLastCalledWith(true);
  });

  it('rejects foreign origins, missing confirmation and arbitrary extra commands without writing', async () => {
    windowsAnimations.set.mockClear();
    const foreign = await fetch(`${baseUrl}/api/windows/animations`, { headers: { Origin: 'https://example.invalid' } });
    expect(foreign.status).toBe(403);
    for (const origin of [undefined, 'https://example.invalid']) {
      const response = await fetch(`${baseUrl}/api/windows/animations`, {
        method: 'POST', headers: { ...(origin ? { Origin: origin } : {}), 'Content-Type': 'application/json' },
        body: '{"enabled":true,"confirmGlobalChange":true}',
      });
      expect(response.status).toBe(403);
    }
    for (const body of [
      { enabled: true }, { enabled: true, confirmGlobalChange: false },
      { enabled: 'true', confirmGlobalChange: true },
      { enabled: true, confirmGlobalChange: true, command: 'not-allowed' },
    ]) {
      const response = await fetch(`${baseUrl}/api/windows/animations`, {
        method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
    }
    expect(windowsAnimations.set).not.toHaveBeenCalled();
  });

  it('surfaces Windows refusal without a success-shaped response', async () => {
    windowsAnimations.set.mockRejectedValueOnce(new WindowsAnimationError('Windows n’a pas confirmé le réglage.', 409));
    const response = await fetch(`${baseUrl}/api/windows/animations`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: '{"enabled":true,"confirmGlobalChange":true}',
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'Windows n’a pas confirmé le réglage.' });
  });
});

describe('Favicon', () => {
  it('déclare une icône SVG locale et la sert avec le bon type MIME', async () => {
    const page = await fetch(`${baseUrl}/`);
    expect(page.status).toBe(200);
    const html = await page.text();
    const declarations = html.match(/<link\b[^>]*\brel="icon"[^>]*>/g);
    expect(declarations).toHaveLength(1);
    expect(declarations![0]).toContain('type="image/svg+xml"');
    expect(declarations![0]).toContain('sizes="any"');
    const href = declarations![0].match(/\bhref="([^"]+)"/)?.[1];
    expect(href).toBe('/assets/favicon.svg');
    const icon = await fetch(new URL(href!, baseUrl));
    expect(icon.status).toBe(200);
    expect(icon.headers.get('content-type')).toContain('image/svg+xml');
    const svg = await icon.text();
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('viewBox="0 0 32 32"');
    expect(svg).toContain('<title>Dragon Board — épée</title>');
  });
});

describe('GET /api/state', () => {
  it('limite les PR liées aux éléments chargés et rejette une réponse après changement de connexion', async () => {
    let finish!: (value: never[]) => void;
    const pending = new Promise<never[]>((resolve) => { finish = resolve; });
    const linked = vi.fn(() => pending)
      .mockRejectedValueOnce(new Error('Permission refusée'))
      .mockResolvedValueOnce([]);
    const dashboard = {
      accountKey: 'synthetic', errors: [], pullRequests: [], contextParents: [],
      workItems: [{ id: 11, title: 'Tâche', state: 'Active', type: 'Task', project: 'Projet', url: 'https://example.invalid/11', changedDate: '2026-12-01' }],
    };
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, copilot, azureConnection: connection,
      getDashboard: async () => dashboard, getLinkedPullRequests: linked }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    if (!address || typeof address === 'string') throw new Error('Port indisponible');
    const url = `http://127.0.0.1:${address.port}`;
    try {
      const state = await (await fetch(`${url}/api/state`)).json() as { azureConnectionRevision: string };
      const path = (id: string, revision = state.azureConnectionRevision) => `${url}/api/azure-devops/workitems/${id}/pullrequests?revision=${revision}`;
      expect((await fetch(path('11'))).status).toBe(409);
      await fetch(`${url}/api/azure-devops`);
      expect((await fetch(path('abc'))).status).toBe(400);
      expect((await fetch(path('99'))).status).toBe(403);
      expect((await fetch(path('11', 'ancien'))).status).toBe(409);
      expect(linked).not.toHaveBeenCalled();
      const failed = await fetch(path('11'));
      expect(failed.status).toBe(502);
      expect(await failed.json()).toMatchObject({ error: expect.stringContaining('Permission refusée') });
      expect(await (await fetch(path('11'))).json()).toMatchObject({ pullRequests: [], azureConnectionRevision: state.azureConnectionRevision });
      const loading = fetch(path('11'));
      await vi.waitFor(() => expect(linked).toHaveBeenCalledTimes(3));
      const changed = await fetch(`${url}/api/connections/azure-devops`, {
        method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: JSON.stringify({ method: 'none' }),
      });
      expect(changed.status).toBe(200);
      finish([]);
      expect((await loading).status).toBe(409);
    } finally { local.close(); }
  });

  it('retourne un diagnostic local sans cache et sans données de connexion', async () => {
    const response = await fetch(`${baseUrl}/api/setup`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual(setupStatus);
  });

  it('permet de désactiver et réactiver les animations par l’API locale', async () => {
    const setAnimations = (enabled: boolean) => fetch(`${baseUrl}/api/features`, {
      method: 'PUT', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ animations: enabled }),
    });
    try {
      const disabled = await setAnimations(false);
      expect(disabled.status).toBe(200);
      expect(await disabled.json()).toMatchObject({ features: expect.arrayContaining([expect.objectContaining({ id: 'animations', enabled: false })]) });
      const current = await (await fetch(`${baseUrl}/api/features`)).json();
      expect(current).toMatchObject({ features: expect.arrayContaining([expect.objectContaining({ id: 'animations', enabled: false })]) });
      const enabled = await setAnimations(true);
      expect(await enabled.json()).toMatchObject({ features: expect.arrayContaining([expect.objectContaining({ id: 'animations', enabled: true })]) });
    } finally { await setAnimations(true); }
  });

  it('crée une sous-tâche seulement pour un parent chargé et verrouille la connexion pendant l’écriture', async () => {
    let finish!: (value: { id: number; url: string; assignmentConfirmed: boolean | null }) => void;
    const pending = new Promise<{ id: number; url: string; assignmentConfirmed: boolean | null }>((resolve) => { finish = resolve; });
    const createSubtask = vi.fn<typeof createAzureSubtask>().mockReturnValue(pending);
    const dashboard = {
      accountKey: 'synthetic', errors: [], pullRequests: [],
      workItems: [{ id: 11, title: 'Enfant', state: 'Active', type: 'Task', parentId: 10, project: 'Projet', url: 'https://example.invalid/11', changedDate: '2026-12-01' }],
      contextParents: [{ id: 10, title: 'Parent', state: 'Active', type: 'User Story', project: 'Projet', url: 'https://example.invalid/10', changedDate: '2026-12-01' }],
    };
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, copilot, azureConnection: connection,
      getDashboard: async () => dashboard, createSubtask }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    if (!address || typeof address === 'string') throw new Error('Port de test indisponible.');
    const url = `http://127.0.0.1:${address.port}`;
    const headers = { origin: url, 'content-type': 'application/json' };
    const post = (id: number, body: object, origin = url) => fetch(`${url}/api/azure-devops/workitems/${id}/subtasks`, {
      method: 'POST', headers: { ...headers, origin }, body: JSON.stringify(body),
    });
    try {
      const state = await (await fetch(`${url}/api/state`)).json() as { azureConnectionRevision: string };
      await fetch(`${url}/api/azure-devops`);
      const body = { azureConnectionRevision: state.azureConnectionRevision, title: 'Faire le test', assignToMe: true };
      expect((await post(10, body, 'https://example.invalid')).status).toBe(403);
      expect((await post(99, body)).status).toBe(403);
      expect((await post(10, { ...body, title: ' ' })).status).toBe(400);
      expect((await post(10, { ...body, originalEstimate: -1 })).status).toBe(400);
      expect((await post(10, { ...body, azureConnectionRevision: 'ancien' })).status).toBe(409);
      expect(createSubtask).not.toHaveBeenCalled();
      const creating = post(10, { ...body, originalEstimate: 0 });
      await vi.waitFor(() => expect(createSubtask).toHaveBeenCalledWith(10, 'Projet', { title: 'Faire le test', assignToMe: true, originalEstimate: 0 }));
      expect((await fetch(`${url}/api/connections/azure-devops`, {
        method: 'POST', headers, body: JSON.stringify({ method: 'none' }),
      })).status).toBe(409);
      finish({ id: 100, url: 'https://fstq.visualstudio.com/Projet/_workitems/edit/100', assignmentConfirmed: true });
      expect(await (await creating).json()).toMatchObject({ subtask: { id: 100 } });
    } finally { local.close(); }
  });

  it('protège la fusion et ne cible que les PR chargées', async () => {
      const snapshot = { sourceCommit: 'a'.repeat(40), sourceRefName: 'refs/heads/feature', targetRefName: 'refs/heads/main' };
      const preparePullRequest = vi.fn<typeof prepareAzurePullRequest>().mockResolvedValue({ id: 10, title: 'PR', ...snapshot });
      const pending = deferred<'completed' | 'pending'>();
      const completePullRequest = vi.fn<typeof completeAzurePullRequest>().mockReturnValue(pending.promise);
      const dashboard = { accountKey: 'synthetic', errors: [], workItems: [], contextParents: [], pullRequests: [
        { id: 10, title: 'PR', project: 'Projet', repository: 'Repo', repositoryId: 'repo-id', url: 'https://example.invalid/pr', commentCount: 0 },
      ] };
      const app = express();
      app.use(express.json());
      app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, copilot, azureConnection: connection,
        getDashboard: async () => dashboard, preparePullRequest, completePullRequest }));
      const local = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => local.once('listening', resolve));
      const address = local.address();
      if (!address || typeof address === 'string') throw new Error('Port de test indisponible.');
      const url = `http://127.0.0.1:${address.port}`;
      const headers = { origin: url, 'content-type': 'application/json' };
      const post = (id: number, action: string, body: object, origin = url) => fetch(`${url}/api/azure/pull-requests/${id}/${action}`, {
        method: 'POST', headers: { ...headers, origin }, body: JSON.stringify(body),
      });
      try {
        const { azureConnectionRevision } = await (await fetch(`${url}/api/azure-devops`)).json() as { azureConnectionRevision: string };
        const prepare = { azureConnectionRevision };
        const complete = { azureConnectionRevision, ...snapshot, deleteSourceBranch: false };
        expect((await post(10, 'prepare', prepare, 'https://example.invalid')).status).toBe(403);
        expect((await post(99, 'prepare', prepare)).status).toBe(403);
        expect((await post(10, 'prepare', { azureConnectionRevision: 'ancien' })).status).toBe(409);
        expect((await post(10, 'complete', { ...complete, bypassPolicy: true })).status).toBe(400);
        expect(await (await post(10, 'prepare', prepare)).json()).toMatchObject({ pullRequest: { id: 10, ...snapshot } });
        const completing = post(10, 'complete', complete);
        await vi.waitFor(() => expect(completePullRequest).toHaveBeenCalledWith(
          { id: 10, project: 'Projet', repositoryId: 'repo-id' }, snapshot, false,
        ));
        expect((await post(10, 'complete', complete)).status).toBe(409);
        expect((await fetch(`${url}/api/connections/azure-devops`, {
          method: 'POST', headers, body: JSON.stringify({ method: 'none' }),
        })).status).toBe(409);
        pending.resolve('pending');
        expect(await (await completing).json()).toMatchObject({ status: 'pending', azureConnectionRevision });
      } finally { local.close(); }
  });

  it('protège le parcours d’implémentation et vérifie le dépôt confirmé avant l’approbation', async () => {
    let confirmed = false;
    let accepted = false;
    let selected = verificationRepositories.repositories[0]!;
    const repositories = { ...baseRepositories, repositoriesFor: vi.fn(() => ({ repositories: [selected], confirmed, accepted })) };
    const features = memoryFeatures();
    const job: ImplementationJob = {
      workItemId: 1, mode: 'plan', phase: 'approval', repository: selected,
      progress: 'Plan', messages: [], tests: [], inspectedFiles: ['demo.txt'], toolFailures: [],
    };
    const implementation = {
      get: vi.fn<ImplementationService['get']>(() => job),
      start: vi.fn<ImplementationService['start']>(() => job),
      startFix: vi.fn<ImplementationService['startFix']>(() => job),
      approve: vi.fn<ImplementationService['approve']>(() => ({ ...job, phase: 'implementing' })),
      answer: vi.fn<ImplementationService['answer']>(),
      chat: vi.fn<ImplementationService['chat']>(),
      close: vi.fn<ImplementationService['close']>(async () => undefined),
      clear: vi.fn<ImplementationService['clear']>(async () => undefined),
    };
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, azureAnalysis: analysis,
      azureConnection: connection, copilot, repositoryAssociations: repositories, implementation, features }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    try {
      const state = await (await fetch(`${url}/api/state`)).json() as { azureConnectionRevision: string };
      const post = (path: string, body: object, origin = url) => fetch(`${url}${path}`, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const start = { azureConnectionRevision: state.azureConnectionRevision, mode: 'plan', image: '', baseBranch: 'origin/projet/tr-manage' };
      expect((await post('/api/copilot/workitems/1/implementation', start, 'https://example.invalid')).status).toBe(403);
      expect((await post('/api/copilot/workitems/1/implementation', start)).status).toBe(409);
      accepted = true;
      expect((await post('/api/copilot/workitems/1/implementation', start)).status).toBe(202);
      expect(confirmed).toBe(false);
      await features.set({ autoRepositoryDetection: false });
      expect((await post('/api/copilot/workitems/1/implementation', start)).status).toBe(409);
      expect((await post('/api/copilot/workitems/1/implementation/approve', { azureConnectionRevision: state.azureConnectionRevision })).status).toBe(409);
      confirmed = true;
      expect((await post('/api/copilot/workitems/1/implementation', { ...start, azureConnectionRevision: 'ancien' })).status).toBe(409);
      expect((await post('/api/copilot/workitems/1/implementation', start)).status).toBe(202);
      expect(implementation.start).toHaveBeenCalledTimes(2);
      expect(implementation.start.mock.calls[0]![6]).toBe('origin/projet/tr-manage');
      selected = { ...selected, id: 'autre' };
      expect((await post('/api/copilot/workitems/1/implementation/approve', { azureConnectionRevision: state.azureConnectionRevision })).status).toBe(409);
      expect(implementation.approve).not.toHaveBeenCalled();
      selected = job.repository;
      expect((await post('/api/copilot/workitems/1/implementation/approve', { azureConnectionRevision: state.azureConnectionRevision })).status).toBe(200);
      expect(implementation.approve).toHaveBeenCalledWith(1);
    } finally { local.close(); }
  });

  it('n’investigue qu’un bug avec dépôt confirmé et clone vérifié, et mémorise le chemin fourni', async () => {
    const repository = { id: 'r-la', name: 'la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r-la' };
    const clone = { path: 'C:\\Depots\\la-demo', head: 'b'.repeat(40), dirty: false };
    const dashboard = {
      accountKey: 'synthetic', errors: [], pullRequests: [], contextParents: [],
      workItems: [
        { id: 5, title: '[LA] Bug', state: 'Active', type: 'Bug', project: 'Projet', url: 'https://example.invalid/5', changedDate: '2026-12-01' },
        { id: 6, title: 'Tâche', state: 'Active', type: 'Task', project: 'Projet', url: 'https://example.invalid/6', changedDate: '2026-12-01' },
      ],
    };
    const repositories = {
      ...baseRepositories,
      get: vi.fn(() => ({ status: 'completed' as const, total: 1, processed: 1, copilotCalls: 0, cacheHits: 0, warnings: [],
        items: { 5: { reason: '', confirmed: true, matches: [{ repository, source: 'user' as const, reason: 'Validé.' }] } } })),
      repositoriesFor: vi.fn<RepositoryAssociations['repositoriesFor']>(() => ({ repositories: [repository], confirmed: true })),
    };
    let found = false;
    const localClones = {
      resolve: vi.fn(async () => found
        ? { status: 'found' as const, repository, clone, source: 'saved' as const }
        : { status: 'missing' as const, repository, reason: 'Clone introuvable. Indique le chemin du clone local de la-demo.' }),
      remember: vi.fn(async (_repository: typeof repository, path: string) => {
        if (path !== clone.path) throw new Error('Le remote origin du clone ne correspond pas au dépôt Azure DevOps confirmé.');
        found = true;
        return { status: 'found' as const, repository, clone, source: 'saved' as const };
      }),
    };
    const loadBugReport = vi.fn(async () => ({ id: 5, title: '[LA] Bug', url: '', project: 'Projet', meta: {}, fields: [], comments: [], relations: [], images: [], warnings: [] }));
    const start = vi.fn<CopilotService['start']>(() => ({ ...copilotJob, kind: 'investigation' as const }));
    let workflows = ['Source/Wf/workflow.json'];
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, azureAnalysis: analysis,
      azureConnection: connection, copilot: { ...copilot, start }, azurePortal: portal, repositoryAssociations: repositories,
      getDashboard: async () => dashboard, localClones, loadBugReport, logicAppWorkflows: async () => workflows, statistics, features: memoryFeatures() }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    try {
      const state = await (await fetch(`${url}/api/state`)).json() as { azureConnectionRevision: string };
      await fetch(`${url}/api/azure-devops`);
      const post = (path: string, body: object) => fetch(`${url}${path}`, {
        method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const body = { azureConnectionRevision: state.azureConnectionRevision, repositoryId: repository.id, includeImages: true };
      expect((await post('/api/copilot/workitems/6/investigation', body)).status).toBe(403);
      const missing = await post('/api/copilot/workitems/5/investigation', body);
      expect(missing.status).toBe(409);
      expect(await missing.json()).toMatchObject({ code: 'clone-required', error: expect.stringContaining('Indique le chemin') });
      expect(await (await fetch(`${url}/api/azure-devops/repositories/${repository.id}/clone`)).json()).toMatchObject({ status: 'missing' });
      expect((await fetch(`${url}/api/azure-devops/repositories/inconnu/clone`)).status).toBe(404);
      const wrong = await post(`/api/azure-devops/repositories/${repository.id}/clone`, { path: 'C:\\Autre' });
      expect(wrong.status).toBe(400);
      expect(await (await post(`/api/azure-devops/repositories/${repository.id}/clone`, { path: clone.path })).json())
        .toMatchObject({ status: 'found', path: clone.path, head: clone.head });
      expect((await post('/api/copilot/workitems/5/investigation', body)).status).toBe(202);
      const [id, , kind, , , loadInvestigation, skill] = start.mock.calls[0]!;
      expect([id, kind, skill]).toEqual([5, 'investigation', 'investigation-logic-app']);
      const setup = await loadInvestigation!(portalAccess, new AbortController().signal);
      try {
        expect(setup).toMatchObject({ clonePath: clone.path, head: clone.head, readRoots: [clone.path, setup.evidenceDirectory] });
        expect(setup.tools.map((tool) => tool.name)).toEqual(['compare_logic_app_workflow']);
        expect(loadBugReport).toHaveBeenCalledWith(5, expect.objectContaining({ includeImages: true, evidenceDirectory: setup.evidenceDirectory }));
      } finally { await rm(setup.evidenceDirectory, { recursive: true, force: true }); }

      workflows = [];
      expect((await post('/api/copilot/workitems/5/investigation', body)).status).toBe(202);
      const [, , microKind, , , loadMicro, microSkill] = start.mock.calls[1]!;
      expect([microKind, microSkill]).toEqual(['investigation', 'investigation-microservice']);
      const microSetup = await loadMicro!(portalAccess, new AbortController().signal);
      try {
        expect(microSetup.tools).toEqual([]);
      } finally { await rm(microSetup.evidenceDirectory, { recursive: true, force: true }); }
    } finally { local.close(); }
  });

  it('gère les notes personnelles d’un élément de travail ou d’une PR depuis l’origine locale uniquement', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'notes-route-'));
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, copilot, azureConnection: connection,
      statistics, features: memoryFeatures(), notes: new NotesStore(join(directory, 'notes.json')) }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const send = (method: string, path: string, body?: object, origin = url) => fetch(`${url}/api/notes/${path}`, {
      method, headers: { Origin: origin, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    try {
      expect((await send('POST', 'workitem/7', { text: 'Note', day: '2026-12-11' }, 'https://example.invalid')).status).toBe(403);
      expect((await send('POST', 'workitem/7', { text: '   ', day: '2026-12-11' })).status).toBe(400);
      expect((await send('POST', 'sprint/7', { text: 'Note', day: '2026-12-11' })).status).toBe(400);
      const created = await send('POST', 'workitem/7', { text: '  Vérifier le paramètre TI.  ', day: '2026-12-11' });
      expect(created.status).toBe(201);
      const { note } = await created.json() as { note: { id: string; text: string } };
      expect(note.text).toBe('Vérifier le paramètre TI.');
      await send('POST', 'pullrequest/7', { text: 'Commentaire à revoir.', day: '2026-12-10' });
      expect(await (await fetch(`${url}/api/notes/workitem`)).json()).toEqual({ counts: { 7: 1 } });
      expect((await send('PUT', `workitem/7/${note.id}`, { text: 'Paramètre vérifié.' })).status).toBe(200);
      expect(await (await fetch(`${url}/api/notes/workitem/7`)).json()).toMatchObject({ notes: [{ text: 'Paramètre vérifié.', day: '2026-12-11' }] });
      expect((await send('DELETE', `workitem/7/${note.id}`, {})).status).toBe(200);
      expect((await send('DELETE', `workitem/7/${note.id}`, {})).status).toBe(404);
      expect(await (await fetch(`${url}/api/notes/pullrequest/7`)).json()).toMatchObject({ notes: [{ text: 'Commentaire à revoir.' }] });
    } finally { local.close(); await rm(directory, { recursive: true, force: true }); }
  });

  it('investigue automatiquement les bugs prêts quand la fonctionnalité est activée, et signale les bloqués', async () => {
    const repository = { id: 'r-la', name: 'la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r-la' };
    const clone = { path: 'C:\\Depots\\la-demo', head: 'b'.repeat(40), dirty: false };
    const item = (id: number, type: string, state = 'Active') => ({ id, title: `Élément ${id}`, state, type, project: 'Projet', url: `https://example.invalid/${id}`, changedDate: '2026-12-01' });
    const dashboard = { accountKey: 'synthetic', errors: [], pullRequests: [], contextParents: [],
      workItems: [item(5, 'Bug'), item(7, 'Issue'), item(8, 'Bug', 'Closed'), item(9, 'Task')] };
    const repositories = { ...baseRepositories, repositoriesFor: vi.fn<RepositoryAssociations['repositoriesFor']>((id) =>
      id === 5 ? { repositories: [repository], confirmed: true } : { repositories: [repository], confirmed: false }) };
    const localClones = { resolve: vi.fn(async () => ({ status: 'found' as const, repository, clone, source: 'saved' as const })), remember: vi.fn() };
    const jobs = new Map<number, CopilotJob>();
    const get = vi.fn<(_id: number, _kind?: CopilotJobKind) => CopilotJob | null>((id, kind) => kind === 'investigation' ? jobs.get(id) ?? null : null);
    const start = vi.fn<CopilotService['start']>((id) => {
      const job: CopilotJob = { ...copilotJob, workItemId: id, kind: 'investigation', status: 'running' };
      jobs.set(id, job);
      return job;
    });
    const features = memoryFeatures();
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, azureAnalysis: analysis,
      azureConnection: connection, copilot: { ...copilot, get, start }, azurePortal: portal, repositoryAssociations: repositories,
      getDashboard: async () => dashboard, localClones, loadBugReport: vi.fn(), logicAppWorkflows: async () => ['Wf/workflow.json'],
      statistics, features, autoInvestigationPollMs: 5 }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const statuses = async () => (await (await fetch(`${url}/api/copilot/investigations?ids=5,7,8,9`)).json()) as {
      autoInvestigation: boolean; investigations: Record<string, { job: { status: string; fixAvailable?: boolean } | null; auto: { state: string; code?: string } | null }>;
    };
    try {
      await fetch(`${url}/api/azure-devops`);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(start).not.toHaveBeenCalled();
      expect(await statuses()).toMatchObject({ autoInvestigation: false, investigations: { 5: { job: null, auto: null } } });

      expect((await fetch(`${url}/api/features`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"autoInvestigation":true}' })).status).toBe(403);
      const put = await fetch(`${url}/api/features`, { method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' }, body: '{"autoInvestigation":true}' });
      expect(await put.json()).toMatchObject({ features: [{ id: 'animations', enabled: true }, { id: 'autoInvestigation', enabled: true }, { id: 'autoRepositoryDetection', enabled: true }, { id: 'autoRecentDeployment', enabled: false }] });
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      expect(start.mock.calls[0]![0]).toBe(5);
      await vi.waitFor(async () => expect((await statuses()).investigations[7]?.auto).toMatchObject({ state: 'queued' }));

      jobs.set(5, { ...jobs.get(5)!, status: 'completed', investigation: {
        summary: 'Cause.', causeCount: 1, confirmedCount: 1, failureCount: 0, repository: { name: repository.name, project: repository.project },
        clonePath: clone.path, head: clone.head, detailsHtml: '',
        report: { context: '', failures: [], causes: [], decisions: [], unverified: [], nextSteps: [], limitations: '',
          proposedFix: { summary: 'Fix.', confidence: 'high', baseBranch: 'main', changes: [], tests: [], risks: '' } } } });
      await vi.waitFor(async () => expect((await statuses()).investigations[7]?.auto).toMatchObject({ state: 'blocked', code: 'repository-required' }));
      const result = await statuses();
      expect(result.investigations[5]).toMatchObject({ job: { status: 'completed', fixAvailable: true } });
      expect(result.investigations[8]).toEqual({ job: null, auto: null });
      expect(result.investigations[9]).toEqual({ job: null, auto: null });
      expect(start).toHaveBeenCalledOnce();
      expect((await fetch(`${url}/api/copilot/investigations?ids=abc`)).status).toBe(400);
    } finally { local.close(); }
  });

  it('vérifie automatiquement les MR de cette semaine une à la fois, sans écraser un résultat ni relancer un échec', async () => {
    const now = new Date();
    const monday = new Date(now);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    const previous = new Date(monday); previous.setDate(previous.getDate() - 1);
    const pr = (id: number, date: Date, status: 'active' | 'completed' | 'abandoned' = 'completed') => ({
      id, title: `MR ${id}`, project: 'Projet', repository: 'Repo', url: `https://example.invalid/pr/${id}`, creationDate: date.toISOString(), status,
    });
    const history = {
      startDate: previous.toISOString(), endDate: now.toISOString(), errors: [],
      pullRequests: [pr(1, monday), pr(2, now), pr(3, monday), pr(4, previous), pr(5, now, 'active'),
        pr(6, new Date(now.getTime() + 86_400_000)), pr(7, now, 'abandoned')],
    };
    const jobs = new Map<number, CopilotJob>([[3, { ...copilotJob, workItemId: 3, kind: 'deploiement-pr', status: 'failed', environment: 'TI' }]]);
    const start = vi.fn<CopilotService['start']>((id, _load, kind, _setup, deployment) => {
      const job = { ...copilotJob, id: `auto-${id}`, workItemId: id, kind: kind!, status: 'running' as const,
        environment: deployment!.environment, deploymentAccountKey: deployment!.accountKey };
      jobs.set(id, job);
      return job;
    });
    const getHistory = vi.fn(async () => history);
    let copilotConnected = false;
    const cancel = vi.fn(copilot.cancel);
    const answerPermission = vi.fn(copilot.answerPermission);
    const features = memoryFeatures();
    const app = express(); app.use(express.json());
    app.use('/api', createApiRouter({
      actionsFile, getRepoContext: () => repoContext, sessions, features, statistics, azureConnection: connection, repositoryAssociations: baseRepositories,
      getDashboard: async () => ({ accountKey: 'synthetic', workItems: [], contextParents: [], pullRequests: [], errors: [] }),
      getPullRequestHistory: getHistory, autoDeploymentPollMs: 10, azurePortal: portal,
      copilot: { ...copilot, start, cancel, answerPermission, connectionStatus: vi.fn(async () => ({ connected: copilotConnected })),
        getDeployment: vi.fn(async (id) => jobs.get(id) ?? null) },
    }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const put = (body: object) => fetch(`${url}/api/features`, { method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const { azureConnectionRevision } = await (await fetch(`${url}/api/azure-devops`)).json() as { azureConnectionRevision: string };
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(start).not.toHaveBeenCalled();
      expect(getHistory).not.toHaveBeenCalled();
      expect((await put({ autoRecentDeployment: true })).status).toBe(409);
      expect((await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'TI', azureConnectionRevision: 'stale' })).status).toBe(409);
      expect((await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'PROD', azureConnectionRevision })).status).toBe(400);
      const enabled = await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'TI MIG', azureConnectionRevision });
      expect(enabled.status).toBe(200);
      expect(await enabled.json()).toMatchObject({ autoDeploymentEnvironment: 'TI MIG' });
      await vi.waitFor(async () => {
        const status = await (await fetch(`${url}/api/copilot/deployments?subject=pullrequests&ids=1,2`)).json();
        expect(status).toMatchObject({ autoDeployments: { 1: { state: 'blocked', code: 'copilot-required' } } });
      });
      expect(start).not.toHaveBeenCalled();
      copilotConnected = true;
      await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
      expect(start.mock.calls[0]![0]).toBe(1);
      expect(start.mock.calls[0]![2]).toBe('deploiement-pr');
      expect(start.mock.calls[0]![4]).toMatchObject({ environment: 'TI MIG', subject: 'pullrequest', accountKey: 'synthetic', repository: 'Repo' });
      expect(await start.mock.calls[0]![1]()).toMatchObject({ workItemId: 1, sources: [{ id: 1, title: 'MR 1' }] });
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(start).toHaveBeenCalledOnce();
      const statuses = await (await fetch(`${url}/api/copilot/deployments?subject=pullrequests&ids=1,2,3,4,5,6,7`)).json() as { autoDeployments: Record<number, unknown> };
      expect(statuses).toMatchObject({
        autoDeploymentEnabled: true, deployments: { 1: { status: 'running', environment: 'TI MIG' }, 3: { status: 'failed', environment: 'TI' } },
        autoDeployments: { 2: { state: 'queued' } },
      });
      for (const id of [3, 4, 5, 6, 7]) expect(statuses.autoDeployments[id]).toBeUndefined();
      jobs.set(1, { ...jobs.get(1)!, status: 'failed' });
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(2));
      expect(start.mock.calls[1]![0]).toBe(2);
      expect((await put({ autoRecentDeployment: false })).status).toBe(200);
      expect(jobs.get(2)?.status).toBe('running');
      expect(cancel).not.toHaveBeenCalled();
      jobs.set(2, { ...jobs.get(2)!, status: 'completed' });
      await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'TI', azureConnectionRevision });
      await fetch(`${url}/api/azure-devops/pullrequests/history`);
      await new Promise(resolve => setTimeout(resolve, 40));
      expect(start).toHaveBeenCalledTimes(2);
      expect(answerPermission).not.toHaveBeenCalled();
    } finally { await put({ autoRecentDeployment: false }); local.close(); }
  });

  it('ne réutilise pas la cible automatique sur un autre compte et ignore un historique devenu obsolète', async () => {
    let account = 'compte-a';
    const historyReady = deferred<Awaited<ReturnType<typeof getAzurePullRequestHistory>>>();
    const getHistory = vi.fn(() => historyReady.promise);
    const features = memoryFeatures();
    const start = vi.fn(copilot.start);
    const app = express(); app.use(express.json());
    app.use('/api', createApiRouter({
      actionsFile, getRepoContext: () => repoContext, sessions, features, statistics, azureConnection: connection, repositoryAssociations: baseRepositories,
      getDashboard: async () => ({ accountKey: account, workItems: [], contextParents: [], pullRequests: [], errors: [] }),
      getPullRequestHistory: getHistory, autoDeploymentPollMs: 10,
      copilot: { ...copilot, start, getDeployment: vi.fn(async () => null), connectionStatus: vi.fn(async () => ({ connected: true })) },
    }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const put = (body: object) => fetch(`${url}/api/features`, { method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const { azureConnectionRevision } = await (await fetch(`${url}/api/azure-devops`)).json() as { azureConnectionRevision: string };
      await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'TI', azureConnectionRevision });
      await vi.waitFor(() => expect(getHistory).toHaveBeenCalledOnce());
      await fetch(`${url}/api/connections/azure-devops`, {
        method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'none' }),
      });
      account = 'compte-b';
      await fetch(`${url}/api/azure-devops`);
      const now = new Date().toISOString();
      historyReady.resolve({ startDate: now, endDate: now, errors: [], pullRequests: [{
        id: 25, title: 'Autre compte', project: 'Projet', repository: 'Repo', url: 'https://example.invalid/pr/25', status: 'completed', creationDate: now,
      }] });
      await vi.waitFor(async () => expect(await (await fetch(`${url}/api/features`)).json()).toMatchObject({ autoDeploymentEnvironment: null }));
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(start).not.toHaveBeenCalled();
      const statuses = await (await fetch(`${url}/api/copilot/deployments?subject=pullrequests&ids=25`)).json();
      expect(statuses).toMatchObject({ autoDeploymentError: expect.stringContaining('ce compte') });
    } finally { await put({ autoRecentDeployment: false }); local.close(); }
  });

  it('préserve une vérification manuelle terminée pendant la dernière lecture du résultat automatique', async () => {
    const resultReady = deferred<CopilotJob | null>();
    let manual: CopilotJob | null = null;
    let reads = 0;
    const getDeployment = vi.fn(async () => ++reads === 2 ? resultReady.promise : manual);
    const features = memoryFeatures();
    const start = vi.fn(copilot.start);
    const app = express(); app.use(express.json());
    app.use('/api', createApiRouter({
      actionsFile, getRepoContext: () => repoContext, sessions, features, statistics, azureConnection: connection, repositoryAssociations: baseRepositories,
      getDashboard: async () => ({ accountKey: 'synthetic', workItems: [], contextParents: [], pullRequests: [], errors: [] }),
      getPullRequestHistory: async () => {
        const now = new Date().toISOString();
        return { startDate: now, endDate: now, errors: [], pullRequests: [{
          id: 27, title: 'Vérification manuelle', project: 'Projet', repository: 'Repo', url: 'https://example.invalid/pr/27', status: 'completed', creationDate: now,
        }] };
      }, autoDeploymentPollMs: 10,
      copilot: { ...copilot, start, getDeployment, get: vi.fn(() => manual), connectionStatus: vi.fn(async () => ({ connected: true })) },
    }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const put = (body: object) => fetch(`${url}/api/features`, { method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const { azureConnectionRevision } = await (await fetch(`${url}/api/azure-devops`)).json() as { azureConnectionRevision: string };
      await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'TI', azureConnectionRevision });
      await vi.waitFor(() => expect(getDeployment).toHaveBeenCalledTimes(2));
      manual = { ...copilotJob, workItemId: 27, kind: 'deploiement-pr', status: 'completed', environment: 'TI MIG', deploymentAccountKey: 'synthetic' };
      resultReady.resolve(null);
      await vi.waitFor(() => expect(getDeployment.mock.calls.length).toBeGreaterThanOrEqual(3));
      expect(start).not.toHaveBeenCalled();
    } finally { resultReady.resolve(null); await put({ autoRecentDeployment: false }); local.close(); }
  });

  it('désactive la file pendant une attente Copilot sans lancer la MR après la réponse', async () => {
    const ready = deferred<{ connected: boolean }>();
    const features = memoryFeatures();
    const start = vi.fn(copilot.start);
    const connectionStatus = vi.fn(() => ready.promise);
    const app = express(); app.use(express.json());
    app.use('/api', createApiRouter({
      actionsFile, getRepoContext: () => repoContext, sessions, features, statistics, azureConnection: connection, repositoryAssociations: baseRepositories,
      getDashboard: async () => ({ accountKey: 'synthetic', workItems: [], contextParents: [], pullRequests: [], errors: [] }),
      getPullRequestHistory: async () => {
        const now = new Date().toISOString();
        return { startDate: now, endDate: now, errors: [], pullRequests: [{
          id: 26, title: 'En attente', project: 'Projet', repository: 'Repo', url: 'https://example.invalid/pr/26', status: 'completed', creationDate: now,
        }] };
      }, autoDeploymentPollMs: 10, copilot: { ...copilot, start, connectionStatus, getDeployment: vi.fn(async () => null) },
    }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    const put = (body: object) => fetch(`${url}/api/features`, { method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const { azureConnectionRevision } = await (await fetch(`${url}/api/azure-devops`)).json() as { azureConnectionRevision: string };
      await put({ autoRecentDeployment: true, autoDeploymentEnvironment: 'TI', azureConnectionRevision });
      await vi.waitFor(() => expect(connectionStatus).toHaveBeenCalledOnce());
      await put({ autoRecentDeployment: false });
      ready.resolve({ connected: true });
      await new Promise(resolve => setTimeout(resolve, 30));
      expect(start).not.toHaveBeenCalled();
      const status = await (await fetch(`${url}/api/copilot/deployments?subject=pullrequests&ids=26`)).json();
      expect(status).toMatchObject({ autoDeploymentEnabled: false, autoDeployments: {} });
    } finally { ready.resolve({ connected: false }); await put({ autoRecentDeployment: false }); local.close(); }
  });

  it('implémente le correctif d’une investigation terminée dans le clone vérifié mémorisé, sur la branche choisie', async () => {
    const repository = { id: 'r-la', name: 'la-demo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/r-la' };
    const clone = { path: 'C:\\Depots\\la-demo', head: 'b'.repeat(40), dirty: false };
    const proposedFix = { summary: 'Paramétrer l’abonnement.', confidence: 'high' as const, baseBranch: 'release/2026', changes: [{ path: 'Wf/workflow.json', change: 'Utiliser @parameters.' }], tests: ['Valider le JSON.'], risks: 'Aucun.' };
    const investigationJob: CopilotJob = {
      ...copilotJob, workItemId: 5, kind: 'investigation', status: 'completed',
      investigation: {
        summary: 'Abonnement codé en dur.', causeCount: 1, confirmedCount: 1, failureCount: 0,
        repository: { name: repository.name, project: repository.project }, clonePath: clone.path, head: clone.head, detailsHtml: '',
        report: { context: 'LA', failures: [], causes: [], decisions: [], unverified: [], nextSteps: [], limitations: 'Aucune.', proposedFix },
      },
    };
    let completed = false;
    const get = vi.fn<(_id: number, _kind?: CopilotJobKind) => CopilotJob | null>((_id, kind) => kind === 'investigation' && completed ? investigationJob : null);
    const repositories = { ...baseRepositories, repositoriesFor: vi.fn<RepositoryAssociations['repositoriesFor']>(() => ({ repositories: [repository], confirmed: true })) };
    const localClones = {
      resolve: vi.fn(async () => ({ status: 'found' as const, repository, clone, source: 'saved' as const })),
      remember: vi.fn(),
    };
    const job: ImplementationJob = { workItemId: 5, mode: 'bug', origin: 'investigation', phase: 'preparing', repository, progress: '', messages: [], tests: [], inspectedFiles: [], toolFailures: [] };
    const implementation = {
      get: vi.fn<ImplementationService['get']>(() => null), start: vi.fn<ImplementationService['start']>(),
      startFix: vi.fn<ImplementationService['startFix']>(() => job), approve: vi.fn<ImplementationService['approve']>(),
      answer: vi.fn<ImplementationService['answer']>(), chat: vi.fn<ImplementationService['chat']>(),
      close: vi.fn<ImplementationService['close']>(async () => undefined), clear: vi.fn<ImplementationService['clear']>(async () => undefined),
    };
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions, azureAnalysis: analysis,
      azureConnection: connection, copilot: { ...copilot, get }, repositoryAssociations: repositories, implementation, localClones }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    const url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    try {
      const state = await (await fetch(`${url}/api/state`)).json() as { azureConnectionRevision: string };
      const post = (body: object) => fetch(`${url}/api/copilot/workitems/5/investigation/fix`, {
        method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const body = { azureConnectionRevision: state.azureConnectionRevision, baseBranch: 'origin/release/2026' };
      const early = await post(body);
      expect(early.status).toBe(409);
      expect(await early.json()).toMatchObject({ error: expect.stringContaining('correctif proposé') });
      completed = true;
      expect((await post({ ...body, azureConnectionRevision: 'ancien' })).status).toBe(409);
      expect((await post({ ...body, baseBranch: '' })).status).toBe(400);
      expect((await post(body)).status).toBe(202);
      const [id, chosen, , fix, image, base] = implementation.startFix.mock.calls[0]!;
      expect([id, chosen, image, base]).toEqual([5, repository, '', 'origin/release/2026']);
      expect(fix).toMatchObject({ clonePath: clone.path, brief: { report: { proposedFix } } });
      localClones.resolve.mockResolvedValueOnce({ status: 'missing', repository, reason: 'Chemin invalide : indique le clone.' } as never);
      const invalid = await post(body);
      expect(invalid.status).toBe(409);
      expect(await invalid.json()).toMatchObject({ code: 'clone-required' });
      expect(implementation.startFix).toHaveBeenCalledOnce();
    } finally { local.close(); }
  });

  it('limite les écritures d’effort aux sous-tâches assignées et verrouille le changement de connexion', async () => {
    let finish!: (value: { revision: number; originalEstimate: number | null; remaining: number | null; completed: number | null }) => void;
    const pending = new Promise<{ revision: number; originalEstimate: number | null; remaining: number | null; completed: number | null }>((resolve) => { finish = resolve; });
    const updateEffort = vi.fn<typeof updateAzureEffort>().mockReturnValue(pending);
    const dashboard = {
      accountKey: 'synthetic', errors: [], contextParents: [], pullRequests: [],
      workItems: [
        { id: 101, title: 'Sous-tâche', state: 'Active', type: 'Task', parentId: 10, project: 'Projet', url: 'https://example.invalid/101', changedDate: '2026-12-01' },
        { id: 10, title: 'Parent', state: 'Active', type: 'User Story', project: 'Projet', url: 'https://example.invalid/10', changedDate: '2026-12-01' },
      ],
    };
    const localApp = express();
    localApp.use(express.json());
    localApp.use('/api', createApiRouter({
      actionsFile, getRepoContext: () => repoContext, sessions, copilot, azureConnection: connection,
      getDashboard: async () => dashboard, updateEffort,
    }));
    const local = localApp.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    if (!address || typeof address === 'string') throw new Error('Port de test indisponible.');
    const url = `http://127.0.0.1:${address.port}`;
    const headers = { origin: url, 'content-type': 'application/json' };
    try {
      const state = await (await fetch(`${url}/api/state`)).json() as { azureConnectionRevision: string };
      await fetch(`${url}/api/azure-devops`);
      const body = { azureConnectionRevision: state.azureConnectionRevision, revision: 5, changes: { remaining: 2 } };
      const post = (id: number, data: object, origin = url) => fetch(`${url}/api/azure-devops/workitems/${id}/effort`, {
        method: 'POST', headers: { ...headers, origin }, body: JSON.stringify(data),
      });
      expect((await post(101, body, 'https://example.invalid')).status).toBe(403);
      expect((await post(10, body)).status).toBe(403);
      expect((await post(102, body)).status).toBe(403);
      expect((await post(101, { ...body, changes: { remaining: -1 } })).status).toBe(400);
      expect((await post(101, { ...body, azureConnectionRevision: 'ancien' })).status).toBe(409);
      expect(updateEffort).not.toHaveBeenCalled();
      const writing = post(101, body);
      await vi.waitFor(() => expect(updateEffort).toHaveBeenCalledOnce());
      const changing = await fetch(`${url}/api/connections/azure-devops`, {
        method: 'POST', headers, body: JSON.stringify({ method: 'none' }),
      });
      expect(changing.status).toBe(409);
      finish({ revision: 6, originalEstimate: 4, remaining: 2, completed: 1 });
      expect(await (await writing).json()).toMatchObject({ effort: { revision: 6, remaining: 2 } });
      expect(updateEffort).toHaveBeenCalledWith(101, 5, { remaining: 2 });
    } finally {
      local.close();
    }
  });

  it('ne lance les associations que sur POST local avec le dashboard serveur, puis les efface au changement de compte', async () => {
    const dashboard = { accountKey: 'synthetic', workItems: [], contextParents: [], pullRequests: [], errors: [] };
    const state = { status: 'running' as const, total: 0, processed: 0, copilotCalls: 0, cacheHits: 0, items: {}, warnings: [] };
    const repositories = {
      get: vi.fn(() => state),
      start: vi.fn<RepositoryAssociations['start']>(() => state),
      clear: vi.fn(async () => {}),
      confirm: vi.fn<RepositoryAssociations['confirm']>(async () => state),
      repositoriesFor: vi.fn<RepositoryAssociations['repositoriesFor']>(() => null),
    };
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter({
      actionsFile, getRepoContext: () => repoContext, sessions, copilot,
      azureConnection: connection, repositoryAssociations: repositories, getDashboard: async () => dashboard,
      getPullRequestHistory: async () => history, statistics, features: memoryFeatures(),
    }));
    const local = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => local.once('listening', resolve));
    const address = local.address();
    if (!address || typeof address === 'string') throw new Error('Port de test indisponible.');
    const url = `http://127.0.0.1:${address.port}`;
    const post = (body: object, origin = url) => fetch(`${url}/api/azure-devops/repositories`, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    try {
      expect((await post({})).status).toBe(409);
      const current = await fetch(`${url}/api/azure-devops/repositories`);
      expect(current.headers.get('cache-control')).toBe('no-store');
      expect(repositories.start).not.toHaveBeenCalled();
      await fetch(`${url}/api/azure-devops`);
      expect((await post({}, 'https://example.invalid')).status).toBe(403);
      expect((await post({ ids: [999], prompt: 'Ne pas utiliser ce contexte' })).status).toBe(400);
      const started = await post({ retry: true });
      expect(started.status).toBe(202);
      expect(await started.json()).toMatchObject({ ...state, azureConnectionRevision: expect.any(String) });
      expect(repositories.start).toHaveBeenCalledWith(dashboard, expect.any(Function), true, true);
      const disabled = await fetch(`${url}/api/features`, {
        method: 'PUT', headers: { Origin: url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoRepositoryDetection: false }),
      });
      expect(disabled.status).toBe(200);
      expect(repositories.start).toHaveBeenLastCalledWith(dashboard, expect.any(Function), false, false);
      expect(await (await post({})).json()).toMatchObject({ autoRepositoryDetection: false });
      expect(repositories.start).toHaveBeenLastCalledWith(dashboard, expect.any(Function), false, false);
      await fetch(`${url}/api/connections/azure-devops`, {
        method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify({ method: 'none' }),
      });
      expect(repositories.clear).toHaveBeenCalledOnce();
      expect((await post({})).status).toBe(409);
      const confirm = (id: string, body: object) => fetch(`${url}/api/azure-devops/repositories/${id}/confirmation`, {
        method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      expect((await confirm('42', { repositoryIds: ['repo-a'] })).status).toBe(200);
      expect(repositories.confirm).toHaveBeenLastCalledWith(42, ['repo-a']);
      expect((await confirm('42', { repositoryIds: null })).status).toBe(200);
      expect(repositories.confirm).toHaveBeenLastCalledWith(42, null);
      for (const [id, body] of [['0', { repositoryIds: [] }], ['42', { repositoryIds: 'repo-a' }], ['42', { repositoryIds: [], extra: 1 }]] as const) {
        expect((await confirm(id, body)).status).toBe(400);
      }
      repositories.confirm.mockRejectedValueOnce(new Error('Seuls les dépôts proposés pour cette tâche peuvent être validés.'));
      expect((await confirm('42', { repositoryIds: ['autre'] })).status).toBe(409);
    } finally { await new Promise<void>((resolve, reject) => local.close((error) => error ? reject(error) : resolve())); }
  });

  it('expose l’historique des PR sans cache HTTP, avec sa révision de connexion et une erreur explicite en cas d’échec', async () => {
    const result = await fetch(`${baseUrl}/api/azure-devops/pullrequests/history`);
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(await result.json()).toMatchObject({ ...history, azureConnectionRevision: expect.any(String) });
    getPullRequestHistory.mockRejectedValueOnce(new Error('Azure indisponible'));
    const failed = await fetch(`${baseUrl}/api/azure-devops/pullrequests/history`);
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: 'Impossible de charger l’historique des PR : Azure indisponible' });
  });

  it('ne renvoie pas un historique chargé avec une connexion remplacée entre-temps', async () => {
    let release!: (value: typeof history) => void;
    let signalStarted!: () => void;
    const pending = new Promise<typeof history>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    getPullRequestHistory.mockImplementationOnce(() => { signalStarted(); return pending; });
    const request = fetch(`${baseUrl}/api/azure-devops/pullrequests/history`);
    await started;
    const changed = await fetch(`${baseUrl}/api/connections/azure-devops`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ method: 'none' }),
    });
    expect(changed.status).toBe(200);
    expect(statistics.clear).toHaveBeenCalled();
    release(history);
    const result = await request;
    expect(result.status).toBe(502);
    expect(await result.json()).toEqual({
      error: 'Impossible de charger l’historique des PR : La connexion Azure DevOps a changé pendant le chargement. Réessaie.',
    });
  });

  it('sert les statistiques en cache et ne lance la collecte que pour une requête locale connectée', async () => {
    expect(await (await fetch(`${baseUrl}/api/statistics`)).json()).toMatchObject({ status: 'idle', statistics: null });
    const post = (body: unknown, origin = baseUrl) => fetch(`${baseUrl}/api/statistics`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
    });
    expect((await post({}, 'https://example.invalid')).status).toBe(403);
    expect((await post({ refresh: 'oui' })).status).toBe(400);
    connection.status.mockResolvedValueOnce({ method: 'none' as never, connected: false });
    const disconnected = await post({});
    expect(disconnected.status).toBe(409);
    expect(await disconnected.json()).toMatchObject({ code: 'not-connected' });
    expect(statistics.start).not.toHaveBeenCalled();
    const started = await post({ refresh: true });
    expect(started.status).toBe(202);
    expect(await started.json()).toMatchObject({ status: 'running', firstSync: true });
    expect(statistics.start).toHaveBeenCalledWith(undefined, true);
  });

  it('relit les statistiques à chaque GET sans cache HTTP ni démarrage de collecte', async () => {
    const calls = statistics.start.mock.calls.length;
    const reads = statistics.get.mock.calls.length;
    statistics.get.mockResolvedValueOnce({ ...statisticsState, status: 'running' as never });
    statistics.get.mockResolvedValueOnce({ ...statisticsState, status: 'completed' as never });
    const running = await fetch(baseUrl + '/api/statistics');
    expect(running.headers.get('cache-control')).toBe('no-store');
    expect(await running.json()).toMatchObject({ status: 'running', azureConnectionRevision: expect.any(String) });
    const completed = await fetch(baseUrl + '/api/statistics');
    expect(completed.headers.get('cache-control')).toBe('no-store');
    expect(await completed.json()).toMatchObject({ status: 'completed' });
    expect(statistics.get.mock.calls.length - reads).toBe(2);
    expect(statistics.start.mock.calls.length).toBe(calls);
  });

  it('retourne le repoContext et les actions resolues', async () => {
    const res = await fetch(`${baseUrl}/api/state`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiStateResponse & { instanceId: string };
    expect(body.repoContext.inGitRepo).toBe(true);
    expect(body.resolvedActions).toHaveLength(2);
    expect(body.resolvedActions[0]?.effectiveAllowTools).toEqual(['write']);
    expect(body.instanceId).toMatch(/^[0-9a-f-]{36}$/);
    const again = await (await fetch(`${baseUrl}/api/state`)).json() as { instanceId: string };
    expect(again.instanceId).toBe(body.instanceId);
  });

  describe('contexte d’analyse à la demande', () => {
    it('valide le numéro, interdit le cache HTTP et ne conserve pas les erreurs', async () => {
      const invalid = await fetch(`${baseUrl}/api/azure-devops/workitems/invalid/analysis`);
      expect(invalid.status).toBe(400);
      expect(analysis.getContext).not.toHaveBeenCalled();
      const response = await fetch(`${baseUrl}/api/azure-devops/workitems/1/analysis`);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({
        ...analysisContext, loadedAt: expect.any(Number), wikiVersion: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      analysis.getContext.mockRejectedValueOnce(new Error('Accès refusé'));
      const failed = await fetch(`${baseUrl}/api/azure-devops/workitems/2/analysis`);
      expect(failed.status).toBe(502);
      expect(await failed.json()).toEqual({ error: 'Impossible de charger l’analyse : Accès refusé' });
      expect((await fetch(`${baseUrl}/api/azure-devops/workitems/2/analysis`)).status).toBe(200);
      expect(analysis.getContext.mock.calls.filter(([id]) => id === 2)).toHaveLength(2);
    });

    it('partage le chargement, réutilise le résultat et permet de forcer son renouvellement', async () => {
      let resolve!: (context: typeof analysisContext) => void;
      analysis.getContext.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
      const url = `${baseUrl}/api/azure-devops/workitems/3/analysis`;
      const first = fetch(url);
      const second = fetch(url);
      await vi.waitFor(() => expect(analysis.getContext.mock.calls.filter(([id]) => id === 3)).toHaveLength(1));
      resolve(analysisContext);
      const results = await Promise.all([first, second]);
      expect(await results[0]!.json()).toEqual(await results[1]!.json());
      await fetch(url);
      expect(analysis.getContext.mock.calls.filter(([id]) => id === 3)).toHaveLength(1);
      await fetch(`${url}?refresh=true`);
      expect(analysis.getContext.mock.calls.filter(([id]) => id === 3)).toHaveLength(2);
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
      try {
        await fetch(url);
        expect(analysis.getContext.mock.calls.filter(([id]) => id === 3)).toHaveLength(3);
      } finally {
        clock.mockRestore();
      }
    });

    it('efface les analyses à la déconnexion et empêche un ancien chargement de repeupler le cache', async () => {
      await fetch(`${baseUrl}/api/azure-devops/workitems/1/analysis`);
      const previousCalls = analysis.getContext.mock.calls.filter(([id]) => id === 1).length;
      let resolve!: (context: typeof analysisContext) => void;
      analysis.getContext.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
      const url = `${baseUrl}/api/azure-devops/workitems/4/analysis`;
      const old = fetch(url);
      await vi.waitFor(() => expect(analysis.getContext.mock.calls.filter(([id]) => id === 4)).toHaveLength(1));
      const changed = await fetch(`${baseUrl}/api/connections/azure-devops`, {
        method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'none' }),
      });
      expect(changed.status).toBe(200);
      const newContext = { ...analysisContext, warnings: ['Nouveau compte'] };
      analysis.getContext.mockResolvedValueOnce(newContext);
      expect(await (await fetch(url)).json()).toMatchObject(newContext);
      resolve(analysisContext);
      expect((await old).status).toBe(502);
      expect(await (await fetch(url)).json()).toMatchObject(newContext);
      expect(analysis.getContext.mock.calls.filter(([id]) => id === 4)).toHaveLength(2);
      await fetch(`${baseUrl}/api/azure-devops/workitems/1/analysis`);
      expect(analysis.getContext.mock.calls.filter(([id]) => id === 1)).toHaveLength(previousCalls + 1);
    });

    it('sert les images sans cache ni interprétation de contenu', async () => {
      expect((await fetch(`${baseUrl}/api/azure-devops/analysis/image`)).status).toBe(400);
      const response = await fetch(`${baseUrl}/api/azure-devops/analysis/image?url=test`);
      expect(response.headers.get('content-type')).toContain('image/png');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
    });

    it('détecte le contenu wiki modifié et ne produit pas de version pour une analyse incomplète', async () => {
      const context = {
        ...analysisContext, workItemId: 5, wikis: [{
          url: 'https://fstq.visualstudio.com/p/_wiki/wikis/wiki/1', path: '/Page',
          content: 'Version initiale', html: '<p>Version initiale</p>', sourceIds: [5], images: [], highlights: [],
        }],
      };
      const url = `${baseUrl}/api/azure-devops/workitems/5/analysis?refresh=true`;
      analysis.getContext.mockResolvedValueOnce(context);
      const first = await (await fetch(url)).json() as { wikiVersion: string };
      analysis.getContext.mockResolvedValueOnce({ ...context, sources: [], wikis: [{ ...context.wikis[0]!, sourceIds: [1, 5] }] });
      expect(await (await fetch(url)).json()).toMatchObject({ wikiVersion: first.wikiVersion });
      analysis.getContext.mockResolvedValueOnce({ ...context, wikis: [{ ...context.wikis[0]!, content: 'Version modifiée' }] });
      const changed = await (await fetch(url)).json() as { wikiVersion: string };
      expect(changed.wikiVersion).not.toBe(first.wikiVersion);
      analysis.getContext.mockResolvedValueOnce({ ...context, warnings: ['Une page est inaccessible'] });
      expect(await (await fetch(url)).json()).toMatchObject({ wikiVersion: null });
    });
  });
});

describe('POST /api/actions/:id/preview', () => {
  it('construit la commande sans lancer de process', async () => {
    const res = await fetch(`${baseUrl}/api/actions/bug/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'ca casse' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiPreviewResponse;
    expect(body.command.displayCommand).toContain('ca casse');
    expect(spawned).toHaveLength(0);
  });

  it('404 sur une action inconnue', async () => {
    const res = await fetch(`${baseUrl}/api/actions/does-not-exist/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/actions/:id/start-local', () => {
  it('demarre une session PTY et ne genere jamais --allow-all*', async () => {
    const res = await fetch(`${baseUrl}/api/actions/bug/start-local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description: 'ca casse encore' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiStartLocalResponse;
    expect(body.sessionId).toBeTypeOf('string');

    const last = spawned.at(-1) as { file: string; args: string[] };
    expect(last.file).toBe('copilot');
    expect(last.args.join(' ')).not.toMatch(/--allow-all|--yolo/);
  });

  it('fonctionne aussi pour une action sans champs (review)', async () => {
    const res = await fetch(`${baseUrl}/api/actions/review/start-local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
  });
});

describe('Copilot local', () => {
  it('protège la connexion, les lancements et les annulations par Origin et JSON', async () => {
    const calls = spawned.length;
    const invalidHeaders: Array<Record<string, string>> = [
      { 'Content-Type': 'application/json' },
      { Origin: 'https://example.invalid', 'Content-Type': 'application/json' },
      { Origin: baseUrl },
    ];
    for (const path of ['/connections/copilot', '/connections/copilot/cancel', '/copilot/workitems/93', '/copilot/workitems/93/cancel', '/copilot/workitems/93/validation', '/copilot/workitems/93/validation/cancel', '/copilot/workitems/93/verification', '/copilot/workitems/93/verification/cancel']) {
      for (const headers of invalidHeaders) {
        expect((await fetch(`${baseUrl}/api${path}`, { method: 'POST', headers, body: '{}' })).status).toBe(403);
      }
    }
    expect(spawned).toHaveLength(calls);
    expect(copilot.start).not.toHaveBeenCalled();
    expect(copilot.cancel).not.toHaveBeenCalled();
  });

  it('vérifie la connexion sans cache et fournit un code OAuth sans accepter de commande du navigateur', async () => {
    const status = await fetch(`${baseUrl}/api/connections/copilot`);
    expect(status.headers.get('cache-control')).toBe('no-store');
    expect(await status.json()).toEqual({ connected: true, login: 'demo' });
    copilot.connectionStatus.mockRejectedValueOnce(new Error('SDK indisponible'));
    const failed = await fetch(`${baseUrl}/api/connections/copilot`);
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: 'Impossible de vérifier Copilot : SDK indisponible' });
    const login = await fetch(`${baseUrl}/api/connections/copilot`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'IGNORED' }),
    });
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({ loginFlow: { status: 'waiting', userCode: 'DEMO-CODE' } });
    expect(copilot.login).toHaveBeenCalledWith();
    const cancelled = await fetch(`${baseUrl}/api/connections/copilot/cancel`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}',
    });
    expect(cancelled.status).toBe(200);
    expect(copilot.cancelLogin).toHaveBeenCalledOnce();
  });

  it('retourne uniquement les fourchettes Copilot terminées pour les identifiants demandés', async () => {
    copilot.get.mockImplementationOnce(() => ({
      ...copilotJob, status: 'completed', estimate: {
        canEstimate: true, steps: [], totalMinimumHours: 2, totalMaximumHours: 5, detailsHtml: '',
      },
    })).mockImplementationOnce(() => copilotJob);
    const result = await fetch(`${baseUrl}/api/copilot/estimates?ids=93,94`);
    expect(await result.json()).toMatchObject({ estimates: { 93: { minimum: 2, maximum: 5 } } });
    expect((await fetch(`${baseUrl}/api/copilot/estimates?ids=93,0`)).status).toBe(400);
  });

  it('valide les identifiants, répond avant l’estimation et utilise le contexte serveur partagé plutôt que le corps client', async () => {
    expect((await fetch(`${baseUrl}/api/copilot/workitems/invalid`)).status).toBe(400);
    await fetch(`${baseUrl}/api/azure-devops/workitems/93/analysis`);
    const calls = analysis.getContext.mock.calls.filter(([id]) => id === 93).length;
    const launched = await fetch(`${baseUrl}/api/copilot/workitems/93`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'IGNORED' }),
    });
    expect(launched.status).toBe(202);
    expect(await launched.json()).toEqual({ job: copilotJob });
    const [id, load, , setup] = copilot.start.mock.calls[0]!;
    expect(id).toBe(93);
    expect(await load()).toEqual(analysisContext);
    expect(await setup!()).toEqual({ repositories: verificationRepositories, azure: portalAccess });
    expect(analysis.getContext.mock.calls.filter(([id]) => id === 93)).toHaveLength(calls);
    copilot.get.mockReturnValueOnce(copilotJob);
    const progress = await fetch(`${baseUrl}/api/copilot/workitems/93`);
    expect(progress.headers.get('cache-control')).toBe('no-store');
    expect(await progress.json()).toEqual({ job: copilotJob });
    const cancelled = await fetch(`${baseUrl}/api/copilot/workitems/93/cancel`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}',
    });
    expect(await cancelled.json()).toMatchObject({ job: { status: 'cancelled' } });
    expect(copilot.cancel).toHaveBeenCalledWith(93, 'estimation');
    copilot.start.mockImplementationOnce(() => { throw new Error('Une estimation est déjà en cours.'); });
    expect((await fetch(`${baseUrl}/api/copilot/workitems/94`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}',
    })).status).toBe(409);
  });

  it('lance, retrouve et annule la validation indépendamment avec le contexte documentaire serveur', async () => {
    const job = { ...copilotJob, kind: 'validation' as const };
    copilot.start.mockReturnValueOnce(job);
    const launched = await fetch(`${baseUrl}/api/copilot/workitems/95/validation`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Ne doit pas être transmis' }),
    });

    expect(launched.status).toBe(202);
    const [id, load, kind, setup] = copilot.start.mock.calls.at(-1)!;
    expect([id, kind]).toEqual([95, 'validation']);
    expect(await load()).toEqual(analysisContext);
    expect(await setup!()).toEqual({ repositories: verificationRepositories, azure: portalAccess });
    copilot.get.mockReturnValueOnce(job);
    expect(await (await fetch(`${baseUrl}/api/copilot/workitems/95/validation`)).json()).toEqual({ job });
    expect(copilot.get).toHaveBeenLastCalledWith(95, 'validation');
    copilot.cancel.mockResolvedValueOnce({ ...job, status: 'cancelled' });
    const cancelled = await fetch(`${baseUrl}/api/copilot/workitems/95/validation/cancel`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}',
    });
    expect(cancelled.status).toBe(200);
    expect(copilot.cancel).toHaveBeenLastCalledWith(95, 'validation');
    expect((await fetch(`${baseUrl}/api/copilot/workitems/invalid/validation`)).status).toBe(400);
  });

  it('transmet uniquement une réponse de permission valide au volet correspondant', async () => {
    const url = `${baseUrl}/api/copilot/workitems/95/validation/permission`;
    const post = (body: object, origin = baseUrl) => fetch(url, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    expect((await post({ id: 'demande', allowed: true }, 'https://example.invalid')).status).toBe(403);
    expect((await post({ id: 'demande', allowed: 'true' })).status).toBe(400);
    expect((await post({ id: 'demande', allowed: false })).status).toBe(200);
    expect(copilot.answerPermission).toHaveBeenLastCalledWith(95, 'validation', 'demande', false, undefined);
    expect((await post({ id: 'demande', allowed: true, remember: true })).status).toBe(200);
    expect(copilot.answerPermission).toHaveBeenLastCalledWith(95, 'validation', 'demande', true, true);
    expect((await post({ id: 'demande', allowed: true, remember: 'oui' })).status).toBe(400);
    copilot.answerPermission.mockImplementationOnce(() => { throw new Error('Demande périmée'); });
    expect((await post({ id: 'demande', allowed: true })).status).toBe(409);
  });

  it('lance, retrouve et annule la vérification active indépendamment avec le contexte documentaire serveur', async () => {
    const job = { ...copilotJob, kind: 'verification' as const };
    copilot.start.mockReturnValueOnce(job);
    const launched = await fetch(`${baseUrl}/api/copilot/workitems/96/verification`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Ne doit pas être transmis' }),
    });
    expect(launched.status).toBe(202);
    const [id, load, kind, setup] = copilot.start.mock.calls.at(-1)!;
    expect([id, kind]).toEqual([96, 'verification']);
    expect(await load()).toEqual(analysisContext);
    expect(await setup!()).toEqual({ repositories: verificationRepositories, azure: portalAccess });
    expect(baseRepositories.repositoriesFor).toHaveBeenLastCalledWith(96);
    copilot.get.mockReturnValueOnce(job);
    expect(await (await fetch(`${baseUrl}/api/copilot/workitems/96/verification`)).json()).toEqual({ job });
    expect(copilot.get).toHaveBeenLastCalledWith(96, 'verification');
    copilot.cancel.mockResolvedValueOnce({ ...job, status: 'cancelled' });
    const cancelled = await fetch(`${baseUrl}/api/copilot/workitems/96/verification/cancel`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: '{}',
    });
    expect(cancelled.status).toBe(200);
    expect(copilot.cancel).toHaveBeenLastCalledWith(96, 'verification');
    expect((await fetch(`${baseUrl}/api/copilot/workitems/invalid/verification`)).status).toBe(400);
  });

  it('lance la vérification du déploiement avec un environnement explicite et un sujet issu du serveur', async () => {
    await fetch(`${baseUrl}/api/azure-devops`);
    const state = await (await fetch(`${baseUrl}/api/state`)).json() as { azureConnectionRevision: string };
    const post = (path: string, body: object) => fetch(`${baseUrl}/api/copilot/${path}/deploiement`, {
      method: 'POST', headers: { Origin: baseUrl, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const body = { environment: 'TI MIG', azureConnectionRevision: state.azureConnectionRevision };
    expect((await post('workitems/96', { ...body, environment: 'TA' })).status).toBe(400);
    expect((await post('workitems/96', { ...body, azureConnectionRevision: 'ancienne' })).status).toBe(409);
    expect((await post('pullrequests/999999', body)).status).toBe(404);
    expect((await post('workitems/96', body)).status).toBe(202);
    let [id, load, kind, setup, deployment] = copilot.start.mock.calls.at(-1)!;
    expect([id, kind, deployment]).toEqual([96, 'deploiement', { environment: 'TI MIG', subject: 'workitem', accountKey: 'synthetic' }]);
    expect(await load()).toEqual(analysisContext);
    expect(await setup!()).toEqual({ repositories: verificationRepositories, azure: portalAccess });

    expect((await post('pullrequests/1', { ...body, environment: 'TI' })).status).toBe(202);
    [id, load, kind, setup, deployment] = copilot.start.mock.calls.at(-1)!;
    expect([id, kind, deployment]).toEqual([1, 'deploiement-pr', {
      environment: 'TI', subject: 'pullrequest', accountKey: 'synthetic', project: 'Projet', repository: 'Repo',
      status: 'completed', url: history.pullRequests[0]!.url,
    }]);
    expect((await load()).sources[0]).toMatchObject({ id: 1, title: 'PR terminée', url: history.pullRequests[0]!.url });
    expect(await setup!()).toEqual({ repositories: null, azure: portalAccess });
  });

  it('expose uniquement le statut et cible le compte pour les déploiements demandés', async () => {
    await fetch(`${baseUrl}/api/azure-devops`);
    copilot.getDeployment.mockResolvedValueOnce({ ...copilotJob, kind: 'deploiement-pr', status: 'completed',
      environment: 'TI', finishedAt: '2026-12-02T12:15:00Z', deploymentVerdict: 'deployed', output: 'Détails privés' });
    const result = await fetch(`${baseUrl}/api/copilot/deployments?subject=pullrequests&ids=93,94`);
    expect(await result.json()).toMatchObject({ deployments: {
      93: { status: 'completed', environment: 'TI', finishedAt: '2026-12-02T12:15:00Z', verdict: 'deployed' }, 94: null,
    } });
    expect(copilot.getDeployment).toHaveBeenCalledWith(93, 'deploiement-pr', 'synthetic');
    expect((await fetch(`${baseUrl}/api/copilot/deployments?subject=pullrequests&ids=0`)).status).toBe(400);
    expect((await fetch(`${baseUrl}/api/copilot/deployments?subject=autre&ids=93`)).status).toBe(400);
  });
});

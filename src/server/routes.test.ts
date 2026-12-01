import express from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ActionsFile } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import { PtySessionManager } from './pty-session-manager.js';
import { createApiRouter } from './routes.js';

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
  app.use('/api', createApiRouter({ actionsFile, getRepoContext: () => repoContext, sessions }));

  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(() => {
  server.close();
});

describe('GET /api/state', () => {
  it('retourne le repoContext et les actions resolues', async () => {
    const res = await fetch(`${baseUrl}/api/state`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ApiStateResponse;
    expect(body.repoContext.inGitRepo).toBe(true);
    expect(body.resolvedActions).toHaveLength(2);
    expect(body.resolvedActions[0]?.effectiveAllowTools).toEqual(['write']);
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

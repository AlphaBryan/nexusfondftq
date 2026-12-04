import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execa } from 'execa';
import type { CreateSessionOptions } from '@microsoft/copilot-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisContext } from './azure-analysis.js';

const fake = vi.hoisted(() => ({ make: undefined as (() => unknown) | undefined }));
vi.mock('./copilot.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./copilot.js')>();
  return { ...original, createClient: () => fake.make?.() };
});

import { ImplementationService } from './implementation.js';

const repository = { id: 'synthetic-id', name: 'synthetic-repo', project: 'Projet', url: 'https://fstq.visualstudio.com/Projet/_git/synthetic-id' };
const context: AnalysisContext = {
  workItemId: 1, warnings: [], wikis: [],
  sources: [{ id: 1, title: 'Tâche fictive', url: 'https://example.invalid/1', via: null,
    sections: [{ name: 'Description', html: '<p>Modifier le fichier fictif</p>', links: [], images: [], highlights: [] }] }],
};
let fixture: string;
let repo: string;
let service: ImplementationService;

async function git(...args: string[]) {
  return execa('git', args, { cwd: repo, env: {
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  } });
}

beforeEach(async () => {
  fixture = await mkdtemp(join(tmpdir(), 'nexus-implementation-flow-'));
  repo = join(fixture, repository.name);
  await mkdir(repo);
  await git('init');
  await git('remote', 'add', 'origin', 'https://fstq.visualstudio.com/Projet/_git/synthetic-repo');
  await writeFile(join(repo, 'example.txt'), 'original\n');
  await git('add', 'example.txt');
  await git('-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=', 'commit', '-m', 'fixture');
}, 30_000);

afterEach(async () => {
  await service?.clear();
  await rm(fixture, { recursive: true, force: true });
  fake.make = undefined;
}, 30_000);

describe('parcours d’implémentation', () => {
  it('attend une réponse et une validation avant de modifier, puis effectue une revue distincte', async () => {
    let planning = true;
    let reviews = 0;
    fake.make = () => ({
      start: async () => undefined,
      getAuthStatus: async () => ({ isAuthenticated: true }),
      stop: async () => [],
      createSession: async (config: CreateSessionOptions) => {
        const tools = config.tools?.definitions ?? [];
        const call = async (name: string, args: object) => {
          const handler = tools.find((tool) => tool.name === name)?.handler;
          if (!handler) throw new Error(`Outil absent : ${name}`);
          return handler(args, { sessionId: 'fixture', toolCallId: '1', toolName: name, arguments: args });
        };
        const reviewer = !tools.some((tool) => tool.name === 'write_repository_file');
        return {
          rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
          disconnect: async () => undefined, abort: async () => undefined,
          sendAndWait: async () => {
            if (reviewer) {
              reviews++;
              expect(await call('read_repository_file', { path: 'example.txt' })).toBe('modifié\n');
              return { data: { content: 'Revue indépendante effectuée.' } };
            }
            if (planning) {
              planning = false;
              expect(await call('list_repository_files', {})).toEqual(['example.txt']);
              expect(await call('read_repository_file', { path: 'example.txt' })).toBe('original\n');
              await expect(call('write_repository_file', { path: 'example.txt', content: 'interdit' })).rejects.toThrow('validation');
              const answer = await config.interaction!.onUserInputRequest!(
                { question: 'Quel comportement ?', choices: ['A', 'B'], allowFreeform: false }, { sessionId: 'fixture' },
              );
              expect(answer.answer).toBe('A');
              return { data: { content: 'Plan fictif.' } };
            }
            await call('write_repository_file', { path: 'example.txt', content: 'modifié\n' });
            const clarification = await config.interaction!.onUserInputRequest!(
              { question: 'Précision pendant les changements ?' }, { sessionId: 'fixture' },
            );
            expect(clarification.answer).toBe('Continuer');
            expect(await call('run_isolated_test', { command: 'npm test' })).toContain('non exécuté');
            return { data: { content: 'Implémentation fictive.' } };
          },
        };
      },
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question).toBeDefined(), { timeout: 30_000 });
    const question = service.get(1)!.question!;
    expect(() => service.answer(1, question.id, 'autre')).toThrow('invalide');
    service.answer(1, question.id, 'A');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('approval'), { timeout: 30_000 });
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('original\n');
    expect(service.get(1)?.worktree).toBeUndefined();
    service.approve(1);
    await vi.waitFor(() => expect(service.get(1)?.question?.question).toBe('Précision pendant les changements ?'), { timeout: 30_000 });
    const implementationQuestion = service.get(1)!.question!;
    service.answer(1, implementationQuestion.id, 'Continuer');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('ready'), { timeout: 30_000 });
    const result = service.get(1)!;
    expect(result.branch).toMatch(/^nexus\/1-/);
    expect(result.tests[0]).toMatchObject({ command: 'npm test', status: 'not-run' });
    expect(result.messages.some((entry) => entry.role === 'review')).toBe(true);
    expect(reviews).toBe(1);
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('original\n');
    expect(await readFile(join(result.worktree!, 'example.txt'), 'utf8')).toBe('modifié\n');
  }, 90_000);

  it('refuse un plan lorsque Copilot ne lit aucun fichier du dépôt', async () => {
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async () => ({
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async () => ({ data: { content: 'Plan sans lecture.' } }),
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('failed'), { timeout: 30_000 });
    expect(service.get(1)?.error).toContain('aucun fichier');
    expect(() => service.approve(1)).toThrow('Aucun plan');
    expect((await git('branch', '--list', 'nexus/*')).stdout).toBe('');
  }, 45_000);

  it('annule une question en attente sans créer de branche', async () => {
    let prompt = '';
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async (config: CreateSessionOptions) => ({
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async (options: { prompt: string }) => {
          prompt = options.prompt;
          await config.interaction!.onUserInputRequest!({ question: 'Précision ?' }, { sessionId: 'fixture' });
          return { data: { content: 'Plan' } };
        },
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'bug', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question).toBeDefined(), { timeout: 30_000 });
    expect(prompt).toContain('Investigue le problème demandé');
    expect(prompt).toContain('solutions proposées');
    await service.close(1);
    expect(service.get(1)).toBeNull();
    expect((await git('branch', '--list', 'nexus/*')).stdout).toBe('');
  }, 45_000);
});

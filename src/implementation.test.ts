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
  it('conserve un plan dépassant 80 000 caractères', async () => {
    const plan = 'a'.repeat(80_001);
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async () => ({
        permissionModeResult: { success: true, mode: 'manual' },
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async () => ({ data: { content: plan } }),
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('approval'), { timeout: 30_000 });
    expect(service.get(1)?.messages[0]?.text).toBe(plan);
  }, 45_000);

  it('arrête le parcours si le SDK ne confirme pas le mode manuel', async () => {
    const send = vi.fn();
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async () => ({
        permissionModeResult: { success: false },
        disconnect: async () => undefined, sendAndWait: send,
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('failed'), { timeout: 30_000 });
    expect(service.get(1)?.error).toContain('permissions manuel');
    expect(send).not.toHaveBeenCalled();
  }, 45_000);

  it('présente les questions et permissions simultanées successivement et rejette les identifiants périmés', async () => {
    let results: unknown[] = [];
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async (config: CreateSessionOptions) => ({
        permissionModeResult: { success: true, mode: 'manual' },
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async () => {
          results = await Promise.all([
            config.interaction!.onUserInputRequest!({ question: 'Précision ?' }, { sessionId: 'fixture' }),
            config.permissions!.onRequest!({
              kind: 'shell', intention: 'Test fictif', fullCommandText: 'echo fixture',
              commands: [{ identifier: 'echo', readOnly: true }], possiblePaths: [], possibleUrls: [],
              hasWriteFileRedirection: false, canOfferSessionApproval: false,
            }, { sessionId: 'fixture' }),
          ]);
          return { data: { content: 'Plan.' } };
        },
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question?.question).toBe('Précision ?'), { timeout: 30_000 });
    const first = service.get(1)!.question!;
    service.answer(1, first.id, 'Détail');
    await vi.waitFor(() => expect(service.get(1)?.question?.question).toContain('echo fixture'), { timeout: 30_000 });
    expect(() => service.answer(1, first.id, 'Détail')).toThrow('plus en attente');
    service.answer(1, service.get(1)!.question!.id, 'Autoriser une fois');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('approval'), { timeout: 30_000 });
    expect(results).toMatchObject([{ answer: 'Détail' }, { result: { kind: 'approve-once' } }]);
  }, 60_000);

  it('annule aussi les demandes placées en attente derrière une question', async () => {
    let outcomes: PromiseSettledResult<unknown>[] = [];
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async (config: CreateSessionOptions) => ({
        permissionModeResult: { success: true, mode: 'manual' },
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async () => {
          outcomes = await Promise.allSettled([
            config.interaction!.onUserInputRequest!({ question: 'Précision ?' }, { sessionId: 'fixture' }),
            config.permissions!.onRequest!({
              kind: 'shell', intention: 'Test fictif', fullCommandText: 'echo fixture',
              commands: [{ identifier: 'echo', readOnly: true }], possiblePaths: [], possibleUrls: [],
              hasWriteFileRedirection: false, canOfferSessionApproval: false,
            }, { sessionId: 'fixture' }),
          ]);
          return { data: { content: 'Plan.' } };
        },
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question?.question).toBe('Précision ?'), { timeout: 30_000 });
    await service.close(1);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['rejected', 'rejected']);
  }, 60_000);

  it('demande une décision explicite pour une commande et transmet le refus au SDK', async () => {
    let decision: unknown;
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async (config: CreateSessionOptions) => ({
        permissionModeResult: { success: true, mode: 'manual' },
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async () => {
          decision = await config.permissions!.onRequest!({
            kind: 'shell', intention: 'Test fictif', fullCommandText: 'echo fixture',
            commands: [{ identifier: 'echo', readOnly: true }], possiblePaths: [], possibleUrls: [],
            hasWriteFileRedirection: false, canOfferSessionApproval: false,
          }, { sessionId: 'fixture' });
          return { data: { content: 'Plan sans commande.' } };
        },
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question).toBeDefined(), { timeout: 30_000 });
    expect(service.get(1)!.question!.question).toContain('echo fixture');
    expect(decision).toBeUndefined();
    service.answer(1, service.get(1)!.question!.id, 'Refuser');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('approval'), { timeout: 30_000 });
    expect(decision).toMatchObject({ result: { kind: 'reject' } });
  }, 60_000);

  it('attend une réponse et une validation avant de modifier, puis effectue une revue distincte', async () => {
    let planning = true;
    let reviews = 0;
    const instructions: string[] = [];
    fake.make = () => ({
      start: async () => undefined,
      getAuthStatus: async () => ({ isAuthenticated: true }),
      stop: async () => [],
      createSession: async (config: CreateSessionOptions) => {
        instructions.push(config.systemMessage?.content ?? '');
        const tools = config.tools?.definitions ?? [];
        const call = async (name: string, args: object) => {
          const handler = tools.find((tool) => tool.name === name)?.handler;
          if (!handler) throw new Error(`Outil absent : ${name}`);
          return handler(args, { sessionId: 'fixture', toolCallId: '1', toolName: name, arguments: args });
        };
        const reviewer = !tools.some((tool) => tool.name === 'write_repository_file');
        return {
          permissionModeResult: { success: true, mode: 'manual' },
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
              expect(String(await call('read_repository_file', { path: 'example.txt' })).replace(/\r\n/g, '\n')).toBe('original\n');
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
    const logicAppContext = { ...context, sources: [{ ...context.sources[0]!, title: '[LA] Tâche fictive' }] };
    service.start(1, 'plan', repository, logicAppContext, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question).toBeDefined(), { timeout: 30_000 });
    const question = service.get(1)!.question!;
    expect(() => service.answer(1, question.id, 'autre')).toThrow('invalide');
    service.answer(1, question.id, 'A');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('approval'), { timeout: 30_000 });
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('original\n');
    expect(service.get(1)?.worktree).toBeDefined();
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
    expect(result.workload).toBe('logic-app');
    expect(instructions).toHaveLength(2);
    expect(instructions.every((instruction) => instruction.includes('# Analyse Logic App'))).toBe(true);
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('original\n');
    expect(await readFile(join(result.worktree!, 'example.txt'), 'utf8')).toBe('modifié\n');
  }, 90_000);

  it('implémente directement le correctif validé d’une investigation dans le clone mémorisé, teste localement après accord et rend un verdict factuel', async () => {
    const prompts: string[] = [];
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async (config: CreateSessionOptions) => {
        const tools = config.tools?.definitions ?? [];
        const call = async (name: string, args: object) => tools.find((tool) => tool.name === name)!.handler!(args, { sessionId: 'fixture', toolCallId: '1', toolName: name, arguments: args });
        const reviewer = !tools.some((tool) => tool.name === 'write_repository_file');
        return {
          permissionModeResult: { success: true, mode: 'manual' },
          rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
          disconnect: async () => undefined, abort: async () => undefined,
          sendAndWait: async ({ prompt }: { prompt: string }) => {
            prompts.push(prompt);
            if (reviewer) return { data: { content: 'Revue.' } };
            await call('write_repository_file', { path: 'example.txt', content: 'corrigé\n' });
            expect(await call('run_isolated_test', { command: 'node --version' })).toContain('réussi');
            return { data: { content: '## Résultat\n\nImplémenté.\n\n## Comment tester\n\nÉtapes.' } };
          },
        };
      },
    });
    service = new ImplementationService(join(fixture, 'ailleurs'), undefined, join(fixture, 'worktrees'));
    const brief = { summary: 'Abonnement codé en dur.', report: { proposedFix: { summary: 'Paramétrer.' } } };
    service.startFix(1, repository, context, { clonePath: repo, brief }, '', 'HEAD');
    await vi.waitFor(() => expect(service.get(1)?.question?.question).toContain('node --version'), { timeout: 30_000 });
    expect(service.get(1)).toMatchObject({ origin: 'investigation', phase: 'implementing' });
    service.answer(1, service.get(1)!.question!.id, 'Exécuter localement');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('ready'), { timeout: 60_000 });
    const result = service.get(1)!;
    expect(result.branch).toMatch(/^bugfix\/1-/);
    expect(result.baseWarning).toContain('HEAD');
    expect(result.tests).toMatchObject([{ command: 'node --version', status: 'passed' }]);
    expect(result.outcome).toMatchObject({ implemented: true, tested: 'passed' });
    expect(result.progress).toContain('Rien n’est commité');
    expect(prompts[0]).toContain('Abonnement codé en dur.');
    expect(prompts.some((prompt) => prompt.includes('Prépare un plan'))).toBe(false);
    expect(await readFile(join(repo, 'example.txt'), 'utf8')).toBe('original\n');
    expect(await readFile(join(result.worktree!, 'example.txt'), 'utf8')).toBe('corrigé\n');
  }, 90_000);

  it('signale un plan sans lecture traçable et ne prétend pas avoir lu de fichier', async () => {
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async () => ({
        permissionModeResult: { success: true, mode: 'manual' },
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async () => ({ data: { content: 'Plan sans lecture.' } }),
      }),
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'plan', repository, context, [], '');
    await vi.waitFor(() => expect(service.get(1)?.phase).toBe('approval'), { timeout: 30_000 });
    expect(service.get(1)?.inspectedFiles).toEqual([]);
  }, 45_000);

  it('annule une question en attente en conservant la branche créée', async () => {
    let prompt = '';
    let instructions = '';
    fake.make = () => ({
      start: async () => undefined, getAuthStatus: async () => ({ isAuthenticated: true }), stop: async () => [],
      createSession: async (config: CreateSessionOptions) => {
        instructions = config.systemMessage?.content ?? '';
        return {
        permissionModeResult: { success: true, mode: 'manual' },
        rpc: { options: { update: async () => undefined } }, on: () => () => undefined,
        disconnect: async () => undefined, abort: async () => undefined,
        sendAndWait: async (options: { prompt: string }) => {
          prompt = options.prompt;
          await config.interaction!.onUserInputRequest!({ question: 'Précision ?' }, { sessionId: 'fixture' });
          return { data: { content: 'Plan' } };
        },
        };
      },
    });
    service = new ImplementationService(fixture, undefined, join(fixture, 'worktrees'));
    service.start(1, 'bug', repository, { ...context, sources: [{ ...context.sources[0]!, title: '[AF] Défaut fictif' }] }, [], '');
    await vi.waitFor(() => expect(service.get(1)?.question).toBeDefined(), { timeout: 30_000 });
    expect(prompt).toContain('Investigue le problème demandé');
    expect(prompt).toContain('solutions proposées');
    expect(instructions).toContain('# Analyse Azure Function');
    expect(service.get(1)?.workload).toBe('azure-function');
    await service.close(1);
    expect(service.get(1)).toBeNull();
    expect((await git('branch', '--list', 'nexus/*')).stdout).toContain('nexus/1-');
  }, 45_000);
});

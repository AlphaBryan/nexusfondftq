import { describe, expect, it } from 'vitest';
import type { RepoContext } from '../context/types.js';
import { buildCloudPayload, buildLocalCommand } from './build-command.js';
import { resolveAction } from './resolve.js';
import type { RawAction } from './types.js';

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

const raw: RawAction = {
  id: 'bug',
  label: 'Bug',
  description: 'desc',
  agent: 'bug-fixer',
  model: 'claude-sonnet-4.6',
  modes: ['local', 'cloud'],
  fields: [],
  prompt: 'Ticket {{ticket}} dans {{repo}} ({{branch}}): {{description}}',
  allowTools: ['write', 'shell(git diff)'],
  denyTools: [],
  stackOverrides: {},
  destructive: false,
};

describe('buildLocalCommand', () => {
  it('construit un argv explicite, jamais une string shell', () => {
    const resolved = resolveAction(raw, []);
    const command = buildLocalCommand(resolved, { ticket: 'T-1', description: 'ca casse' }, repoContext);

    expect(command.executable).toBe('copilot');
    expect(command.args[0]).toBe('-i');
    expect(command.args[1]).toContain('T-1 dans acme/widgets (main): ca casse');
    expect(command.args).toContain('--agent');
    expect(command.args).toContain('bug-fixer');
    expect(command.args).toContain('--model');
    expect(command.args).toContain('claude-sonnet-4.6');
  });

  it('inclut chaque allowTool via --allow-tool', () => {
    const resolved = resolveAction(raw, []);
    const command = buildLocalCommand(resolved, { description: 'x' }, repoContext);
    const allowIndexes = command.args.flatMap((a, i) => (a === '--allow-tool' ? [i] : []));
    expect(allowIndexes).toHaveLength(2);
    expect(command.args[allowIndexes[0]! + 1]).toBe('write');
    expect(command.args[allowIndexes[1]! + 1]).toBe('shell(git diff)');
  });
});

describe('buildCloudPayload', () => {
  it('construit un payload minimal avec prompt et model', () => {
    const resolved = resolveAction(raw, []);
    const payload = buildCloudPayload(resolved, { description: 'x' }, repoContext);
    expect(payload).toEqual({ prompt: expect.stringContaining('x'), model: 'claude-sonnet-4.6' });
  });

  it('omet "model" quand l\'action n\'en declare pas', () => {
    const resolved = resolveAction({ ...raw, model: undefined }, []);
    const payload = buildCloudPayload(resolved, { description: 'x' }, repoContext);
    expect(payload).not.toHaveProperty('model');
  });
});

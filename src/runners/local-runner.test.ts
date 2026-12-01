import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltCommand } from '../actions/types.js';
import { ExecaLocalRunner } from './local-runner.js';
import type { TerminalHandoff } from './types.js';

const execaMock = vi.fn();
vi.mock('execa', () => ({
  execa: (...args: unknown[]) => execaMock(...args),
}));

function makeHandoff(): TerminalHandoff & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    suspend: vi.fn(async () => {
      calls.push('suspend');
    }),
    resume: vi.fn(() => {
      calls.push('resume');
    }),
  };
}

const cleanCommand: BuiltCommand = {
  executable: 'copilot',
  args: ['-i', 'hello', '--agent', 'bug-fixer', '--allow-tool', 'write'],
  cwd: '/repo',
  displayCommand: 'copilot -i hello --agent bug-fixer --allow-tool write',
};

describe('ExecaLocalRunner', () => {
  beforeEach(() => {
    execaMock.mockReset();
  });

  it('suspend -> execa(stdio:inherit) -> resume, dans cet ordre', async () => {
    execaMock.mockResolvedValue({ exitCode: 0, signal: undefined });
    const handoff = makeHandoff();
    const runner = new ExecaLocalRunner(handoff);

    const result = await runner.run(cleanCommand);

    expect(handoff.calls).toEqual(['suspend', 'resume']);
    expect(execaMock).toHaveBeenCalledWith('copilot', cleanCommand.args, {
      cwd: '/repo',
      stdio: 'inherit',
      reject: false,
    });
    expect(result.ok).toBe(true);
    expect(result.exitCode).toBe(0);
  });

  it('rapporte un echec sur un exit code non nul, et resume quand meme', async () => {
    execaMock.mockResolvedValue({ exitCode: 1, signal: undefined });
    const handoff = makeHandoff();
    const runner = new ExecaLocalRunner(handoff);

    const result = await runner.run(cleanCommand);

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(handoff.calls).toEqual(['suspend', 'resume']);
  });

  it('resume est appele meme si execa rejette (process introuvable, etc.)', async () => {
    execaMock.mockRejectedValue(new Error('spawn ENOENT'));
    const handoff = makeHandoff();
    const runner = new ExecaLocalRunner(handoff);

    const result = await runner.run(cleanCommand);

    expect(result.ok).toBe(false);
    expect(result.errorMessage).toContain('ENOENT');
    expect(handoff.calls).toEqual(['suspend', 'resume']);
  });

  it('refuse de lancer une commande contenant un flag interdit, sans jamais suspendre le terminal', async () => {
    const handoff = makeHandoff();
    const runner = new ExecaLocalRunner(handoff);
    const dirty: BuiltCommand = { ...cleanCommand, args: [...cleanCommand.args, '--allow-all'] };

    await expect(runner.run(dirty)).rejects.toThrow(/flag interdit/);
    expect(execaMock).not.toHaveBeenCalled();
    expect(handoff.calls).toEqual([]);
  });
});

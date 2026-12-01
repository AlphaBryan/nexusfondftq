import { describe, expect, it, vi } from 'vitest';
import type { BuiltCommand } from '../actions/types.js';
import { PtySessionManager, type PtyLike } from './pty-session-manager.js';

function makeFakePty() {
  let exitListener: ((info: { exitCode: number }) => void) | null = null;
  const fake = {
    onData: () => undefined,
    onExit: (listener: (info: { exitCode: number }) => void) => {
      exitListener = listener;
    },
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    emitExit: (exitCode: number) => exitListener?.({ exitCode }),
  };
  return fake satisfies PtyLike;
}

const cmd: BuiltCommand = {
  executable: 'copilot',
  args: ['-i', 'hi', '--agent', 'bug-fixer'],
  cwd: '/repo',
  displayCommand: 'copilot -i hi --agent bug-fixer',
};

describe('PtySessionManager', () => {
  it('spawn via spawnFn injecte, avec cwd/cols/rows/env transmis', () => {
    const fake = makeFakePty();
    const spawnFn = vi.fn(() => fake);
    const manager = new PtySessionManager(spawnFn);

    const session = manager.start(cmd);

    expect(spawnFn).toHaveBeenCalledWith(
      'copilot',
      cmd.args,
      expect.objectContaining({ cwd: '/repo', cols: 80, rows: 24 }),
    );
    expect(manager.get(session.id)).toBe(session);
    expect(session.pty).toBe(fake);
  });

  it('retire la session de la map a la sortie du process', () => {
    const fake = makeFakePty();
    const manager = new PtySessionManager(() => fake);
    const session = manager.start(cmd);

    fake.emitExit(0);

    expect(manager.get(session.id)).toBeUndefined();
  });

  it('killAll tue toutes les sessions actives et vide la map', () => {
    const fakeA = makeFakePty();
    const fakeB = makeFakePty();
    let calls = 0;
    const manager = new PtySessionManager(() => (calls++ === 0 ? fakeA : fakeB));

    const sessionA = manager.start(cmd);
    const sessionB = manager.start(cmd);
    manager.killAll();

    expect(fakeA.kill).toHaveBeenCalledOnce();
    expect(fakeB.kill).toHaveBeenCalledOnce();
    expect(manager.get(sessionA.id)).toBeUndefined();
    expect(manager.get(sessionB.id)).toBeUndefined();
  });

  it('deux sessions ont des ids distincts', () => {
    const manager = new PtySessionManager(() => makeFakePty());
    const a = manager.start(cmd);
    const b = manager.start(cmd);
    expect(a.id).not.toBe(b.id);
  });
});

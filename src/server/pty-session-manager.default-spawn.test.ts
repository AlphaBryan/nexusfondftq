import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltCommand } from '../actions/types.js';

const spawnMock = vi.fn(() => ({
  onData: () => undefined,
  onExit: () => undefined,
  write: vi.fn(),
  resize: vi.fn(),
  kill: vi.fn(),
}));

vi.mock('node-pty', () => ({ spawn: spawnMock }));

const cmd: BuiltCommand = {
  executable: 'copilot',
  args: ['-i', 'hi'],
  cwd: '/repo',
  displayCommand: 'copilot -i hi',
};

describe('PtySessionManager (spawn par defaut)', () => {
  beforeEach(() => {
    spawnMock.mockClear();
  });

  it('force useConpty:false pour eviter le crash connu du helper conpty_console_list_agent sur Windows', async () => {
    const { PtySessionManager } = await import('./pty-session-manager.js');
    const manager = new PtySessionManager();

    manager.start(cmd);

    expect(spawnMock).toHaveBeenCalledWith(
      'copilot',
      cmd.args,
      expect.objectContaining({ useConpty: false, cwd: '/repo' }),
    );
  });
});

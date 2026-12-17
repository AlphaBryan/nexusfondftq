import { describe, expect, it, vi } from 'vitest';
import { WindowsAnimationSettings } from './windows-animation-settings.js';

const { execute } = vi.hoisted(() => ({
  execute: vi.fn(async (_file: string, _args: string[], _options: {
    env: NodeJS.ProcessEnv; extendEnv: boolean; timeout: number; stdin: string; windowsHide: boolean;
  }) => ({ stdout: '{"enabled":true}' })),
}));
vi.mock('execa', () => ({ execa: execute }));

describe('Windows animation settings', () => {
  it('uses a bounded noninteractive command without forwarding credential variables', async () => {
    vi.stubEnv('DRAGONBOARD_TEST_TOKEN', 'test-only');
    try {
      expect(await new WindowsAnimationSettings('win32').set(true)).toEqual({ supported: true, enabled: true });
      const options = execute.mock.calls.at(-1)?.[2];
      expect(options).toMatchObject({ extendEnv: false, timeout: 15_000, stdin: 'ignore', windowsHide: true });
      expect(options?.env).not.toHaveProperty('DRAGONBOARD_TEST_TOKEN');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not run a Windows command on unsupported platforms', async () => {
    const run = vi.fn();
    const settings = new WindowsAnimationSettings('linux', run);
    expect(await settings.get()).toEqual({ supported: false, enabled: null });
    await expect(settings.set(true)).rejects.toMatchObject({ status: 501 });
    expect(run).not.toHaveBeenCalled();
  });

  it('reads the real state and verifies both requested values after writing', async () => {
    const run = vi.fn()
      .mockResolvedValueOnce('{"enabled":false}')
      .mockResolvedValueOnce('{"enabled":true}')
      .mockResolvedValueOnce('{"enabled":false}');
    const settings = new WindowsAnimationSettings('win32', run);
    expect(await settings.get()).toEqual({ supported: true, enabled: false });
    expect(await settings.set(true)).toEqual({ supported: true, enabled: true });
    expect(await settings.set(false)).toEqual({ supported: true, enabled: false });
    expect(run).toHaveBeenNthCalledWith(2, expect.stringContaining('$desired = $true'));
    expect(run).toHaveBeenNthCalledWith(3, expect.stringContaining('$desired = $false'));
  });

  it('does not claim success for malformed or unchanged Windows responses', async () => {
    const run = vi.fn().mockResolvedValueOnce('{"enabled":"true"}').mockResolvedValueOnce('{"enabled":false}');
    const settings = new WindowsAnimationSettings('win32', run);
    await expect(settings.get()).rejects.toThrow('invalide');
    await expect(settings.set(true)).rejects.toMatchObject({ status: 409 });
  });

  it('rejects concurrent writes and allows a retry after an explicit failure', async () => {
    let reject!: (error: Error) => void;
    const run = vi.fn().mockImplementationOnce(() => new Promise<string>((_resolve, fail) => { reject = fail; }))
      .mockResolvedValueOnce('{"enabled":true}');
    const settings = new WindowsAnimationSettings('win32', run);
    const pending = settings.set(true);
    const failed = expect(pending).rejects.toThrow('Windows unavailable');
    await expect(settings.set(false)).rejects.toMatchObject({ status: 409 });
    reject(new Error('Windows unavailable'));
    await failed;
    expect(await settings.set(true)).toEqual({ supported: true, enabled: true });
  });
});

import { execa } from 'execa';
import { assertNoForbiddenFlags } from '../actions/guard.js';
import type { BuiltCommand } from '../actions/types.js';
import type { LocalRunner, RunResult, TerminalHandoff } from './types.js';

export const NOOP_TERMINAL_HANDOFF: TerminalHandoff = {
  suspend: async () => undefined,
  resume: () => undefined,
};

export class ExecaLocalRunner implements LocalRunner {
  constructor(private readonly handoff: TerminalHandoff) {}

  async run(cmd: BuiltCommand): Promise<RunResult> {
    assertNoForbiddenFlags(cmd.args);
    const start = Date.now();

    await this.handoff.suspend();
    try {
      const result = await execa(cmd.executable, cmd.args, {
        cwd: cmd.cwd,
        stdio: 'inherit',
        reject: false,
      });
      return {
        ok: result.exitCode === 0,
        exitCode: result.exitCode ?? null,
        signal: result.signal ?? null,
        durationMs: Date.now() - start,
      };
    } catch (error) {
      return {
        ok: false,
        exitCode: null,
        signal: null,
        durationMs: Date.now() - start,
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    } finally {
      this.handoff.resume();
    }
  }
}

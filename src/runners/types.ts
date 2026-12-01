import type { BuiltCommand } from '../actions/types.js';

export interface RunResult {
  ok: boolean;
  exitCode: number | null;
  signal: string | null;
  durationMs: number;
  errorMessage?: string;
}

/**
 * Permet au LocalRunner de rendre la main au terminal pendant que `copilot`
 * tourne en session interactive, sans que runners/ connaisse Ink. L'implementation
 * reelle (cli.ts) unmount/remount l'arbre Ink ; les tests injectent des no-op.
 */
export interface TerminalHandoff {
  suspend(): Promise<void>;
  resume(): void;
}

export interface LocalRunner {
  run(cmd: BuiltCommand): Promise<RunResult>;
}

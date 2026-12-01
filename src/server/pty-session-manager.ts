import { randomUUID } from 'node:crypto';
import * as pty from 'node-pty';
import type { BuiltCommand } from '../actions/types.js';

export interface PtyLike {
  onData(listener: (chunk: string) => void): void;
  onExit(listener: (info: { exitCode: number; signal?: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export type SpawnFn = (
  file: string,
  args: string[],
  options: Record<string, unknown>,
) => PtyLike;

export interface PtySession {
  id: string;
  pty: PtyLike;
}

const DEFAULT_SIZE = { cols: 80, rows: 24 };

/**
 * useConpty:false force le backend WinPTY au lieu de ConPTY sur Windows.
 * Evite le crash annexe du helper node-pty "conpty_console_list_agent"
 * (AttachConsole failed) constate lors des tests sur ce poste — voir
 * docs/VERIFICATIONS.md. Sans effet sur macOS/Linux.
 */
const defaultSpawn: SpawnFn = (file, args, options) =>
  pty.spawn(file, args, { useConpty: false, ...options } as Parameters<typeof pty.spawn>[2]);

export class PtySessionManager {
  private readonly sessions = new Map<string, PtySession>();

  constructor(private readonly spawnFn: SpawnFn = defaultSpawn) {}

  start(cmd: BuiltCommand, size: { cols: number; rows: number } = DEFAULT_SIZE): PtySession {
    const id = randomUUID();
    const handle = this.spawnFn(cmd.executable, cmd.args, {
      name: 'xterm-color',
      cols: size.cols,
      rows: size.rows,
      cwd: cmd.cwd,
      env: process.env,
    });

    const session: PtySession = { id, pty: handle };
    this.sessions.set(id, session);
    handle.onExit(() => this.sessions.delete(id));

    return session;
  }

  get(id: string): PtySession | undefined {
    return this.sessions.get(id);
  }

  killAll(): void {
    for (const session of this.sessions.values()) {
      session.pty.kill();
    }
    this.sessions.clear();
  }
}

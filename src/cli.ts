import open from 'open';
import { buildLocalCommand } from './actions/build-command.js';
import { loadActionsFile } from './actions/load.js';
import { resolveAction } from './actions/resolve.js';
import type { FormValues } from './actions/types.js';
import { buildRepoContext } from './context/index.js';
import { ACTIONS_FILE_PATH } from './paths.js';
import { PtySessionManager } from './server/pty-session-manager.js';
import { createServer } from './server/create-server.js';
import { CopilotService } from './copilot.js';

interface ParsedArgs {
  printCommandFor?: string;
  description?: string;
  ticket?: string;
  context?: string;
  noOpen?: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const result: ParsedArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--print-command') {
      result.printCommandFor = next();
    } else if (arg === '--description') {
      result.description = next();
    } else if (arg === '--ticket') {
      result.ticket = next();
    } else if (arg === '--context') {
      result.context = next();
    } else if (arg === '--no-open') {
      result.noOpen = true;
    }
  }
  return result;
}

export async function runPrintCommand(actionId: string, formValues: FormValues, cwd: string): Promise<string> {
  const actionsFile = loadActionsFile(ACTIONS_FILE_PATH);
  const raw = actionsFile.actions.find((a) => a.id === actionId);
  if (!raw) {
    const known = actionsFile.actions.map((a) => a.id).join(', ');
    throw new Error(`action "${actionId}" inconnue. Actions disponibles: ${known}`);
  }

  const repoContext = await buildRepoContext(cwd, actionsFile.stacks);
  const detectedStacks = repoContext.inGitRepo ? repoContext.detectedStacks : [];
  const resolved = resolveAction(raw, detectedStacks);
  const command = buildLocalCommand(resolved, formValues, repoContext);

  const lines = [
    repoContext.inGitRepo
      ? `repo: ${repoContext.remote ? `${repoContext.remote.owner}/${repoContext.remote.repo}` : '(sans remote)'} | branche: ${repoContext.branch} | propre: ${repoContext.isClean}`
      : 'hors repo git',
    repoContext.inGitRepo ? `stacks detectees: ${detectedStacks.join(', ') || '(aucune)'}` : '',
    `agent: ${resolved.agent}`,
    `allowTools: ${resolved.effectiveAllowTools.join(', ')}`,
    '',
    command.displayCommand,
  ];
  return lines.filter((l) => l.length > 0 || l === '').join('\n');
}

async function runServer(cwd: string, shouldOpenBrowser: boolean): Promise<void> {
  const actionsFile = loadActionsFile(ACTIONS_FILE_PATH);
  const repoContext = await buildRepoContext(cwd, actionsFile.stacks);
  const sessions = new PtySessionManager();
  const copilot = new CopilotService();

  const server = createServer({
    actionsFile,
    getRepoContext: () => repoContext,
    sessions,
    copilot,
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const url = `http://127.0.0.1:${port}/`;

  console.log(`Nexus-Fondftq est demarre sur ${url} — Ctrl+C pour arreter.`);
  if (shouldOpenBrowser) {
    await open(url);
  }

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    sessions.killAll();
    try {
      await copilot.stop();
    } catch (error) {
      console.error('Arrêt Copilot :', error);
      process.exitCode = 1;
    }
    server.close(() => process.exit(process.exitCode ?? 0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);

  if (args.printCommandFor) {
    const output = await runPrintCommand(
      args.printCommandFor,
      { description: args.description ?? '(description de test)', ticket: args.ticket, context: args.context },
      process.cwd(),
    );
    console.log(output);
    return;
  }

  await runServer(process.cwd(), !args.noOpen);
}

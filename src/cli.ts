import { buildRepoContext } from './context/index.js';
import { buildLocalCommand } from './actions/build-command.js';
import { loadActionsFile } from './actions/load.js';
import { resolveAction } from './actions/resolve.js';
import { ACTIONS_FILE_PATH } from './paths.js';
import type { FormValues } from './actions/types.js';

interface ParsedArgs {
  printCommandFor?: string;
  description?: string;
  ticket?: string;
  context?: string;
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

  console.log("Usage pour l'instant: hub --print-command <action-id> [--description <texte>] [--ticket <id>] [--context <texte>]");
  console.log("L'ecran Ink interactif arrive au jalon M2.");
}

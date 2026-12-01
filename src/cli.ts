import { render, type Instance } from 'ink';
import React from 'react';
import { buildLocalCommand } from './actions/build-command.js';
import { loadActionsFile } from './actions/load.js';
import { resolveAction } from './actions/resolve.js';
import type { FormValues } from './actions/types.js';
import { AppStore } from './app-store.js';
import { buildRepoContext } from './context/index.js';
import { ACTIONS_FILE_PATH } from './paths.js';
import { ExecaLocalRunner } from './runners/local-runner.js';
import type { TerminalHandoff } from './runners/types.js';
import { App } from './screens/App.js';
import { HubContext } from './screens/HubContext.js';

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

async function runInteractive(cwd: string): Promise<void> {
  const actionsFile = loadActionsFile(ACTIONS_FILE_PATH);
  const repoContext = await buildRepoContext(cwd, actionsFile.stacks);
  const detectedStacks = repoContext.inGitRepo ? repoContext.detectedStacks : [];
  const resolvedActions = actionsFile.actions.map((raw) => resolveAction(raw, detectedStacks));

  const store = new AppStore();
  // Assignee avant tout appel a renderRoot() ; reassignee par resume() a
  // chaque remount (voir runners/local-runner.ts et le handoff ci-dessous).
  let instance!: Instance;

  function renderRoot(): Instance {
    return render(
      React.createElement(
        HubContext.Provider,
        {
          value: {
            repoContext,
            resolvedActions,
            store,
            localRunner,
            exit: () => instance.unmount(),
          },
        },
        React.createElement(App),
      ),
    );
  }

  const handoff: TerminalHandoff = {
    suspend: async () => {
      instance.clear();
      instance.unmount();
      await instance.waitUntilExit();
    },
    resume: () => {
      instance = renderRoot();
    },
  };

  const localRunner = new ExecaLocalRunner(handoff);

  instance = renderRoot();
  await instance.waitUntilExit();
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

  if (!process.stdin.isTTY) {
    console.error(
      "hub doit etre lance depuis un vrai terminal interactif (pas de TTY detecte sur stdin).\n" +
        'Si tu es dans un script ou une CI, utilise plutot `hub --print-command <action-id>`.',
    );
    process.exitCode = 1;
    return;
  }

  await runInteractive(process.cwd());
}

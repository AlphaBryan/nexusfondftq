import type { RepoContext } from '../context/types.js';
import { assertNoForbiddenFlags } from './guard.js';
import { renderPrompt } from './prompt.js';
import type { BuiltCommand, CloudTaskPayload, FormValues, ResolvedAction } from './types.js';

function promptVars(formValues: FormValues, repoContext: RepoContext): Record<string, string> {
  const repo = repoContext.inGitRepo && repoContext.remote ? `${repoContext.remote.owner}/${repoContext.remote.repo}` : '(repo inconnu)';
  const branch = repoContext.inGitRepo ? repoContext.branch : '(hors repo git)';
  return {
    ticket: formValues.ticket ?? '',
    description: formValues.description ?? '',
    context: formValues.context ?? '',
    repo,
    branch,
  };
}

function quoteForDisplay(arg: string): string {
  if (/^[\w./:,@-]+$/.test(arg)) {
    return arg;
  }
  return `"${arg.replace(/"/g, '\\"')}"`;
}

export function buildLocalCommand(
  resolved: ResolvedAction,
  formValues: FormValues,
  repoContext: RepoContext,
): BuiltCommand {
  const prompt = renderPrompt(resolved.prompt, promptVars(formValues, repoContext));

  const args: string[] = ['-i', prompt, '--agent', resolved.agent];
  for (const tool of resolved.effectiveAllowTools) {
    args.push('--allow-tool', tool);
  }
  for (const tool of resolved.effectiveDenyTools) {
    args.push('--deny-tool', tool);
  }
  if (resolved.model) {
    args.push('--model', resolved.model);
  }

  assertNoForbiddenFlags(args);

  return {
    executable: 'copilot',
    args,
    cwd: repoContext.cwd,
    displayCommand: `copilot ${args.map(quoteForDisplay).join(' ')}`,
  };
}

export function buildCloudPayload(
  resolved: ResolvedAction,
  formValues: FormValues,
  repoContext: RepoContext,
): CloudTaskPayload {
  const prompt = renderPrompt(resolved.prompt, promptVars(formValues, repoContext));
  return resolved.model ? { prompt, model: resolved.model } : { prompt };
}

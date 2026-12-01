import { detectGitContext } from './git.js';
import { detectStacks } from './stack.js';
import type { RepoContext, StackDef, StackId } from './types.js';

export async function buildRepoContext(
  cwd: string,
  stackDefs: Record<StackId, StackDef>,
): Promise<RepoContext> {
  const base = await detectGitContext(cwd);
  if (!base.inGitRepo) {
    return base;
  }

  const { detectedStacks, detectedMarkers } = await detectStacks(cwd, stackDefs);
  return { ...base, detectedStacks, detectedMarkers };
}

export * from './types.js';

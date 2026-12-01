import { Router, type Response } from 'express';
import { buildLocalCommand } from '../actions/build-command.js';
import { resolveAction } from '../actions/resolve.js';
import { getAzureDashboard } from '../azure-devops.js';
import type { ActionsFile, FormValues, ResolvedAction } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import type { PtySessionManager } from './pty-session-manager.js';

export interface RouteDeps {
  actionsFile: ActionsFile;
  getRepoContext: () => RepoContext;
  sessions: PtySessionManager;
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveRequestedAction(deps: RouteDeps, id: string, res: Response): ResolvedAction | null {
  const raw = deps.actionsFile.actions.find((a) => a.id === id);
  if (!raw) {
    res.status(404).json({ error: `action "${id}" inconnue` });
    return null;
  }
  const repoContext = deps.getRepoContext();
  const detectedStacks = repoContext.inGitRepo ? repoContext.detectedStacks : [];
  return resolveAction(raw, detectedStacks);
}

export function createApiRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/state', (_req, res) => {
    const repoContext = deps.getRepoContext();
    const detectedStacks = repoContext.inGitRepo ? repoContext.detectedStacks : [];
    const resolvedActions = deps.actionsFile.actions.map((raw) => resolveAction(raw, detectedStacks));
    res.json({ repoContext, resolvedActions });
  });

  router.get('/azure-devops', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await getAzureDashboard());
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.post('/actions/:id/preview', (req, res) => {
    const action = resolveRequestedAction(deps, req.params.id, res);
    if (!action) return;
    try {
      const formValues = (req.body ?? {}) as FormValues;
      const command = buildLocalCommand(action, formValues, deps.getRepoContext());
      res.json({ command });
    } catch (error) {
      res.status(400).json({ error: toMessage(error) });
    }
  });

  router.post('/actions/:id/start-local', (req, res) => {
    const action = resolveRequestedAction(deps, req.params.id, res);
    if (!action) return;
    if (!action.modes.includes('local')) {
      res.status(400).json({ error: `action "${action.id}" ne supporte pas le mode local` });
      return;
    }
    try {
      const formValues = (req.body ?? {}) as FormValues;
      const command = buildLocalCommand(action, formValues, deps.getRepoContext());
      const session = deps.sessions.start(command);
      res.json({ sessionId: session.id, displayCommand: command.displayCommand });
    } catch (error) {
      res.status(400).json({ error: toMessage(error) });
    }
  });

  return router;
}

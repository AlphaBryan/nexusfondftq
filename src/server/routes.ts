import { Router, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { buildLocalCommand } from '../actions/build-command.js';
import { resolveAction } from '../actions/resolve.js';
import { getAzureDashboard } from '../azure-devops.js';
import { azureConnection, type AzureConnection } from '../azure-connection.js';
import { CalendarError, CalendarStore } from '../calendar.js';
import type { ActionsFile, FormValues, ResolvedAction } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import type { PtySessionManager } from './pty-session-manager.js';

export interface RouteDeps {
  actionsFile: ActionsFile;
  getRepoContext: () => RepoContext;
  sessions: PtySessionManager;
  azureConnection?: Pick<AzureConnection, 'method' | 'connectCli' | 'connectPat' | 'disconnect'>;
  calendar?: CalendarStore;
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
  const connection = deps.azureConnection ?? azureConnection;
  const calendar = deps.calendar ?? new CalendarStore();
  let azureConnectionRevision = randomUUID();

  router.get('/state', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const repoContext = deps.getRepoContext();
    const detectedStacks = repoContext.inGitRepo ? repoContext.detectedStacks : [];
    const resolvedActions = deps.actionsFile.actions.map((raw) => resolveAction(raw, detectedStacks));
    res.json({ repoContext, resolvedActions, azureConnectionRevision });
  });

  router.get('/azure-devops', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const revision = azureConnectionRevision;
      const dashboard = await getAzureDashboard();
      if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé pendant le chargement. Réessaie.');
      res.json({ ...dashboard, azureConnectionRevision: revision });
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.get('/calendar', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await calendar.list());
    } catch (error) {
      res.status(error instanceof CalendarError ? error.status : 500).json({ error: `Impossible de lire le calendrier : ${toMessage(error)}` });
    }
  });

  router.use('/calendar', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.hostname !== '127.0.0.1' || req.get('origin') !== `http://${req.get('host')}` || !req.is('application/json')) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    next();
  });

  router.post('/calendar', async (req, res) => {
    try {
      res.status(201).json(await calendar.save(req.body));
    } catch (error) {
      res.status(error instanceof CalendarError ? error.status : 500).json({ error: `Impossible d’enregistrer : ${toMessage(error)}` });
    }
  });

  router.post('/calendar/sync', async (req, res) => {
    try {
      res.json({ added: await calendar.sync(req.body) });
    } catch (error) {
      res.status(error instanceof CalendarError ? error.status : 500).json({ error: `Impossible d’ajouter les tâches automatiquement : ${toMessage(error)}` });
    }
  });

  router.put('/calendar/:id', async (req, res) => {
    try {
      res.json(await calendar.save(req.body, req.params.id));
    } catch (error) {
      res.status(error instanceof CalendarError ? error.status : 500).json({ error: `Impossible d’enregistrer : ${toMessage(error)}` });
    }
  });

  router.delete('/calendar/:id', async (req, res) => {
    try {
      await calendar.remove(req.params.id);
      res.json({ ok: true });
    } catch (error) {
      res.status(error instanceof CalendarError ? error.status : 500).json({ error: `Impossible de supprimer : ${toMessage(error)}` });
    }
  });

  router.get('/connections/azure-devops', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json({ method: await connection.method() });
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.post('/connections/azure-devops', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.hostname !== '127.0.0.1' || req.get('origin') !== `http://${req.get('host')}` || !req.is('application/json')) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || !('method' in body)) {
      res.status(400).json({ error: 'Méthode de connexion invalide.' });
      return;
    }
    try {
      if (body.method === 'cli') {
        await connection.connectCli();
      } else if (body.method === 'pat' && 'token' in body && typeof body.token === 'string') {
        await connection.connectPat(body.token);
      } else if (body.method === 'none') {
        await connection.disconnect();
      } else {
        res.status(400).json({ error: 'Méthode de connexion invalide.' });
        return;
      }
      azureConnectionRevision = randomUUID();
      res.json({ method: body.method, azureConnectionRevision });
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

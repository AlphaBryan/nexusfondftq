import { Router, type Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { buildLocalCommand } from '../actions/build-command.js';
import { resolveAction } from '../actions/resolve.js';
import { getAzureDashboard, getAzurePullRequestHistory } from '../azure-devops.js';
import { azureConnection, type AzureConnection } from '../azure-connection.js';
import { CalendarError, CalendarStore } from '../calendar.js';
import { AzureAnalysis, type AnalysisContext } from '../azure-analysis.js';
import { CopilotService } from '../copilot.js';
import type { ActionsFile, FormValues, ResolvedAction } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import type { PtySessionManager } from './pty-session-manager.js';

export interface RouteDeps {
  actionsFile: ActionsFile;
  getRepoContext: () => RepoContext;
  sessions: PtySessionManager;
  azureConnection?: Pick<AzureConnection, 'method' | 'connectCli' | 'connectPat' | 'disconnect'>;
  calendar?: CalendarStore;
  azureAnalysis?: Pick<AzureAnalysis, 'getContext' | 'getImage'>;
  getPullRequestHistory?: typeof getAzurePullRequestHistory;
  copilot?: Pick<CopilotService, 'connectionStatus' | 'login' | 'cancelLogin' | 'get' | 'start' | 'cancel' | 'clear'>;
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
  const analysis = deps.azureAnalysis ?? new AzureAnalysis();
  const copilot = deps.copilot ?? new CopilotService();
  let azureConnectionRevision = randomUUID();
  const analysisCache = new Map<number, { context: AnalysisContext; loadedAt: number }>();
  const analysisRequests = new Map<number, Promise<{ context: AnalysisContext; loadedAt: number }>>();

  async function loadAnalysis(id: number, refresh = false) {
    const revision = azureConnectionRevision;
    let cached = analysisCache.get(id);
    if (refresh || !cached || Date.now() - cached.loadedAt >= 5 * 60_000) {
      let pending = analysisRequests.get(id);
      if (!pending) {
        pending = analysis.getContext(id).then((context) => {
          const result = { context, loadedAt: Date.now() };
          if (revision === azureConnectionRevision) {
            analysisCache.delete(id);
            analysisCache.set(id, result);
            if (analysisCache.size > 20) analysisCache.delete(analysisCache.keys().next().value!);
          }
          return result;
        }).finally(() => {
          if (analysisRequests.get(id) === pending) analysisRequests.delete(id);
        });
        analysisRequests.set(id, pending);
      }
      cached = await pending;
    }
    if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé. Réessaie.');
    return cached;
  }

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

  router.get('/azure-devops/pullrequests/history', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const revision = azureConnectionRevision;
      const history = await (deps.getPullRequestHistory ?? getAzurePullRequestHistory)();
      if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé pendant le chargement. Réessaie.');
      res.json({ ...history, azureConnectionRevision: revision });
    } catch (error) {
      res.status(502).json({ error: `Impossible de charger l’historique des PR : ${toMessage(error)}` });
    }
  });

  router.get('/azure-devops/analysis/image', async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
    if (typeof req.query.url !== 'string') {
      res.status(400).json({ error: 'Adresse d’image invalide.' });
      return;
    }
    try {
      const revision = azureConnectionRevision;
      const image = await analysis.getImage(req.query.url);
      if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé. Réessaie.');
      res.type(image.contentType).send(image.bytes);
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.get('/azure-devops/workitems/:id/analysis', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = Number(req.params.id);
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id)) {
      res.status(400).json({ error: 'Numéro d’élément de travail invalide.' });
      return;
    }
    try {
      const cached = await loadAnalysis(id, req.query.refresh === 'true');
      const wikiVersion = cached.context.warnings.length ? null : createHash('sha256').update(JSON.stringify(
        cached.context.wikis.map(({ url, path, content }) => ({ url, path, content })).sort((a, b) => a.url.localeCompare(b.url)),
      )).digest('hex');
      res.json({ ...cached.context, loadedAt: cached.loadedAt, wikiVersion });
    } catch (error) {
      res.status(502).json({ error: `Impossible de charger l’analyse : ${toMessage(error)}` });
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
      analysisCache.clear();
      analysisRequests.clear();
      await copilot.clear();
      res.json({ method: body.method, azureConnectionRevision });
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.use(['/connections/copilot', '/copilot'], (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && (
      req.hostname !== '127.0.0.1' || req.get('origin') !== `http://${req.get('host')}` || !req.is('application/json')
    )) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    next();
  });

  router.get('/connections/copilot', async (_req, res) => {
    try {
      res.json(await copilot.connectionStatus());
    } catch (error) {
      res.status(502).json({ error: `Impossible de vérifier Copilot : ${toMessage(error)}` });
    }
  });

  router.post('/connections/copilot', async (_req, res) => {
    try {
      res.json(await copilot.login());
    } catch (error) {
      res.status(502).json({ error: `Impossible d’ouvrir la connexion Copilot : ${toMessage(error)}` });
    }
  });

  router.post('/connections/copilot/cancel', async (_req, res) => {
    try {
      await copilot.cancelLogin();
      res.json(await copilot.connectionStatus());
    } catch (error) {
      res.status(502).json({ error: `Impossible d’annuler la connexion Copilot : ${toMessage(error)}` });
    }
  });

  router.use('/copilot/workitems/:id', (req, res, next) => {
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(Number(req.params.id))) {
      res.status(400).json({ error: 'Numéro d’élément de travail invalide.' });
      return;
    }
    next();
  });

  router.get('/copilot/workitems/:id', (req, res) => {
    res.json({ job: copilot.get(Number(req.params.id)) });
  });

  router.post('/copilot/workitems/:id', (req, res) => {
    const id = Number(req.params.id);
    try {
      res.status(202).json({ job: copilot.start(id, async () => (await loadAnalysis(id)).context) });
    } catch (error) {
      res.status(409).json({ error: toMessage(error) });
    }
  });

  router.post('/copilot/workitems/:id/cancel', async (req, res) => {
    try {
      res.json({ job: await copilot.cancel(Number(req.params.id)) });
    } catch (error) {
      res.status(502).json({ error: `Impossible d’annuler l’estimation : ${toMessage(error)}` });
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

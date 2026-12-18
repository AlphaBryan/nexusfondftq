import { Router, type Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { buildLocalCommand } from '../actions/build-command.js';
import { resolveAction } from '../actions/resolve.js';
import { getAzureDashboard, getAzurePullRequestHistory, type AzureDashboard } from '../azure-devops.js';
import { getLinkedPullRequests } from '../linked-pull-requests.js';
import { AZURE_ORGANIZATION } from '../config.js';
import { azureConnection, type AzureConnection } from '../azure-connection.js';
import { AzurePortalConnection } from '../azure-portal.js';
import { CalendarError, CalendarStore } from '../calendar.js';
import { AzureAnalysis, type AnalysisContext } from '../azure-analysis.js';
import { AzureEffortError, effortChangesSchema, updateAzureEffort } from '../azure-effort.js';
import { AzureSubtaskError, createAzureSubtask, subtaskSchema } from '../azure-subtask.js';
import { AzurePullRequestError, completeAzurePullRequest, mergeSnapshotSchema, prepareAzurePullRequest } from '../azure-pull-request.js';
import { CopilotService, type DeploymentEnvironment, type InvestigationSkill } from '../copilot.js';
import { ImplementationService } from '../implementation.js';
import { defaultBaseBranch, listBaseBranches } from '../implementation-repository.js';
import { RepositoryAssociations, type Repository } from '../repository-associations.js';
import { LocalClones, type CloneResolution } from '../local-clones.js';
import { compareWorkflowTool, createEvidenceDirectory, isInvestigableType, loadBugReport, logicAppWorkflows, removeEvidenceDirectory } from '../bug-investigation.js';
import { isLocalHost, isLocalJsonRequest } from './local-origin.js';
import { WindowsAnimationError, WindowsAnimationSettings } from '../windows-animation-settings.js';
import { getSetupStatus } from '../setup.js';
import { StatisticsService } from '../statistics.js';
import { FEATURES, FeatureFlags, type FeatureId, type FeatureValues } from '../feature-flags.js';
import { MAX_NOTE_LENGTH, NOTE_SUBJECTS, NoteNotFoundError, NotesStore, type NoteSubject } from '../notes.js';
import type { ActionsFile, FormValues, ResolvedAction } from '../actions/types.js';
import type { RepoContext } from '../context/types.js';
import type { PtySessionManager } from './pty-session-manager.js';

export interface RouteDeps {
  actionsFile: ActionsFile;
  getRepoContext: () => RepoContext;
  sessions: PtySessionManager;
  azureConnection?: Pick<AzureConnection, 'method' | 'status' | 'connectCli' | 'connectBrowser' | 'connectPat' | 'disconnect'>;
  azurePortal?: Pick<AzurePortalConnection, 'status' | 'login' | 'cancel' | 'select' | 'disconnect' | 'cliAccess'>;
  calendar?: CalendarStore;
  azureAnalysis?: Pick<AzureAnalysis, 'getContext' | 'getImage'>;
  getPullRequestHistory?: typeof getAzurePullRequestHistory;
  getDashboard?: typeof getAzureDashboard;
  getLinkedPullRequests?: typeof getLinkedPullRequests;
  updateEffort?: typeof updateAzureEffort;
  createSubtask?: typeof createAzureSubtask;
  preparePullRequest?: typeof prepareAzurePullRequest;
  completePullRequest?: typeof completeAzurePullRequest;
  repositoryAssociations?: Pick<RepositoryAssociations, 'get' | 'start' | 'clear' | 'confirm' | 'repositoriesFor'>;
  copilot?: Pick<CopilotService, 'connectionStatus' | 'login' | 'cancelLogin' | 'get' | 'getDeployment' | 'start' | 'cancel' | 'clear' | 'associateRepositories' | 'answerPermission'>;
  implementation?: Pick<ImplementationService, 'get' | 'start' | 'startFix' | 'approve' | 'answer' | 'chat' | 'close' | 'clear'>;
  localClones?: Pick<LocalClones, 'resolve' | 'remember'>;
  loadBugReport?: typeof loadBugReport;
  logicAppWorkflows?: typeof logicAppWorkflows;
  getSetupStatus?: typeof getSetupStatus;
  statistics?: Pick<StatisticsService, 'get' | 'start' | 'clear'>;
  features?: Pick<FeatureFlags, 'get' | 'enabled' | 'set' | 'deploymentTarget'>;
  notes?: Pick<NotesStore, 'list' | 'counts' | 'add' | 'edit' | 'remove'>;
  windowsAnimations?: Pick<WindowsAnimationSettings, 'get' | 'set'>;
  autoInvestigationPollMs?: number;
  autoDeploymentPollMs?: number;
}

class InvestigationRefused extends Error {
  constructor(message: string, readonly status = 409, readonly code?: string) { super(message); }
}

interface AutoInvestigationState { state: 'queued' | 'blocked' | 'started'; reason: string; code?: string; updatedAt: string }

function autoState(state: AutoInvestigationState['state'], reason: string, code?: string): AutoInvestigationState {
  return { state, reason, ...(code ? { code } : {}), updatedAt: new Date().toISOString() };
}

const CLOSED_STATES = /^(closed|done|resolved|removed|fermé|terminé|résolu)$/i;

function cloneView(resolution: CloneResolution) {
  return resolution.status === 'found'
    ? { status: 'found', repository: resolution.repository, path: resolution.clone.path, head: resolution.clone.head, dirty: resolution.clone.dirty, source: resolution.source }
    : { status: 'missing', repository: resolution.repository, reason: resolution.reason, ...(resolution.previousPath ? { previousPath: resolution.previousPath } : {}) };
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
  const portal = deps.azurePortal ?? new AzurePortalConnection();
  const calendar = deps.calendar ?? new CalendarStore();
  const analysis = deps.azureAnalysis ?? new AzureAnalysis();
  const copilot = deps.copilot ?? new CopilotService();
  const implementation = deps.implementation ?? new ImplementationService();
  const repositories = deps.repositoryAssociations ?? new RepositoryAssociations((prompt, signal) => copilot.associateRepositories(prompt, signal));
  const localClones = deps.localClones ?? new LocalClones();
  const statistics = deps.statistics ?? new StatisticsService();
  const features = deps.features ?? new FeatureFlags();
  const notes = deps.notes ?? new NotesStore();
  const windowsAnimations = deps.windowsAnimations ?? new WindowsAnimationSettings();
  const loopbackRequest = (address: string | undefined) => address === '127.0.0.1'
    || address === '::1' || address === '::ffff:127.0.0.1';
  router.get('/windows/animations', async (req, res) => {
    if (!loopbackRequest(req.socket.remoteAddress) || !isLocalHost(req.get('host'))
      || (req.get('origin') && req.get('origin') !== `http://${req.get('host')}`)) {
      res.status(403).json({ error: 'Ce réglage est réservé au poste local.' });
      return;
    }
    res.set('Cache-Control', 'no-store');
    try { res.json(await windowsAnimations.get()); }
    catch (error) { res.status(error instanceof WindowsAnimationError ? error.status : 500).json({ error: toMessage(error) }); }
  });
  router.post('/windows/animations', async (req, res) => {
    if (!loopbackRequest(req.socket.remoteAddress) || !isLocalJsonRequest(req)) {
      res.status(403).json({ error: 'Ce réglage est réservé au poste local.' });
      return;
    }
    const parsed = z.object({ enabled: z.boolean(), confirmGlobalChange: z.literal(true) }).strict().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Confirme explicitement la modification des effets Windows pour toutes les applications.' });
      return;
    }
    res.set('Cache-Control', 'no-store');
    try { res.json(await windowsAnimations.set(parsed.data.enabled)); }
    catch (error) { res.status(error instanceof WindowsAnimationError ? error.status : 500).json({ error: toMessage(error) }); }
  });
  const AUTO_INVESTIGATION_POLL_MS = deps.autoInvestigationPollMs ?? 15_000;
  const knownRepository = (repositoryId: string): Repository | undefined => {
    for (const association of Object.values(repositories.get().items)) {
      const match = [...association.matches, ...(association.suggestions ?? [])].find((entry) => entry.repository.id === repositoryId);
      if (match) return match.repository;
    }
    return undefined;
  };
  const instanceId = randomUUID();
  let azureConnectionRevision = randomUUID();
  let latestDashboard: AzureDashboard | null = null;
  let effortWrites = 0;
  const completingPullRequests = new Set<number>();
  let changingConnection = false;
  let historyCache: { data: Awaited<ReturnType<typeof getAzurePullRequestHistory>>; loadedAt: number } | null = null;
  let historyRequest: Promise<Awaited<ReturnType<typeof getAzurePullRequestHistory>>> | null = null;
  const analysisCache = new Map<number, { context: AnalysisContext; loadedAt: number }>();
  const analysisRequests = new Map<number, Promise<{ context: AnalysisContext; loadedAt: number }>>();

  async function loadHistory(refresh = false) {
    if (!refresh && historyCache && Date.now() - historyCache.loadedAt < 10 * 60_000
      && new Date(historyCache.loadedAt).toDateString() === new Date().toDateString()) return historyCache.data;
    if (historyRequest) return historyRequest;
    const revision = azureConnectionRevision;
    const pending = (deps.getPullRequestHistory ?? getAzurePullRequestHistory)().then((history) => {
      if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé pendant le chargement. Réessaie.');
      historyCache = { data: history, loadedAt: Date.now() };
      return history;
    }).finally(() => { if (historyRequest === pending) historyRequest = null; });
    historyRequest = pending;
    return pending;
  }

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
    res.json({ repoContext, resolvedActions, azureConnectionRevision, instanceId, azureOrganization: AZURE_ORGANIZATION });
  });

  router.get('/setup', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await (deps.getSetupStatus ?? getSetupStatus)());
    } catch (error) {
      res.status(500).json({ error: `Impossible de vérifier les prérequis locaux : ${toMessage(error)}` });
    }
  });

  router.get('/azure-devops', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const revision = azureConnectionRevision;
      const dashboard = await (deps.getDashboard ?? getAzureDashboard)();
      if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé pendant le chargement. Réessaie.');
      latestDashboard = dashboard;
      pumpAutoInvestigations();
      pumpAutoDeployments();
      res.json({ ...dashboard, azureConnectionRevision: revision });
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.get('/azure-devops/pullrequests/history', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const revision = azureConnectionRevision;
      const history = await loadHistory(true);
      if (revision !== azureConnectionRevision) throw new Error('La connexion Azure DevOps a changé pendant le chargement. Réessaie.');
      pumpAutoDeployments();
      res.json({ ...history, azureConnectionRevision: revision });
    } catch (error) {
      res.status(502).json({ error: `Impossible de charger l’historique des PR : ${toMessage(error)}` });
    }
  });

  router.get('/statistics', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json({ ...(await statistics.get()), azureConnectionRevision }); }
    catch (error) { res.status(500).json({ error: `Impossible de lire les statistiques : ${toMessage(error)}` }); }
  });

  router.post('/statistics', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) { res.status(403).json({ error: 'Requête locale invalide.' }); return; }
    const body = z.object({ refresh: z.boolean().optional() }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Options de statistiques invalides.' }); return; }
    try {
      if (!(await connection.status()).connected) {
        res.status(409).json({ error: 'Connecte Azure DevOps dans Connexions et outils.', code: 'not-connected' });
        return;
      }
      res.status(202).json({ ...(await statistics.start(undefined, body.data.refresh === true)), azureConnectionRevision });
    } catch (error) { res.status(500).json({ error: toMessage(error) }); }
  });

  async function retainedRepositoriesFor(id: number) {
    const association = repositories.repositoriesFor(id);
    if (!association) return null;
    return {
      ...association,
      accepted: association.confirmed || (association.accepted === true && await features.enabled('autoRepositoryDetection')),
    };
  }

  router.get('/azure-devops/repositories', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const autoRepositoryDetection = await features.enabled('autoRepositoryDetection');
      res.json({ ...repositories.get(), autoRepositoryDetection, azureConnectionRevision });
      pumpAutoInvestigations();
    } catch (error) { res.status(500).json({ error: `Impossible de lire les dépôts : ${toMessage(error)}` }); }
  });

  router.post('/azure-devops/repositories', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some((key) => key !== 'retry') || ('retry' in body && typeof body.retry !== 'boolean')) {
      res.status(400).json({ error: 'Options d’association invalides.' });
      return;
    }
    if (!latestDashboard) {
      res.status(409).json({ error: 'Actualise Azure DevOps avant de rechercher les dépôts.' });
      return;
    }
    try {
      const autoRepositoryDetection = await features.enabled('autoRepositoryDetection');
      res.status(202).json({
        ...repositories.start(latestDashboard, () => loadHistory(), 'retry' in body && body.retry === true, autoRepositoryDetection),
        autoRepositoryDetection, azureConnectionRevision,
      });
    } catch (error) {
      res.status(409).json({ error: toMessage(error) });
    }
  });

  router.post('/azure-devops/repositories/:id/confirmation', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    const id = Number(req.params.id);
    const body: unknown = req.body;
    const repositoryIds = body && typeof body === 'object' && !Array.isArray(body) && 'repositoryIds' in body ? body.repositoryIds : undefined;
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id)
      || Object.keys(body ?? {}).some((key) => key !== 'repositoryIds')
      || !(repositoryIds === null || (Array.isArray(repositoryIds) && repositoryIds.length <= 3 && repositoryIds.every((value) => typeof value === 'string')))) {
      res.status(400).json({ error: 'Validation de dépôt invalide.' });
      return;
    }
    try {
      const confirmed = await repositories.confirm(id, repositoryIds as string[] | null);
      pumpAutoInvestigations();
      res.json({ ...confirmed, azureConnectionRevision });
    } catch (error) {
      res.status(409).json({ error: toMessage(error) });
    }
  });

  router.get('/azure-devops/repositories/:repositoryId/clone', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const repository = knownRepository(req.params.repositoryId);
    if (!repository) { res.status(404).json({ error: 'Dépôt inconnu. Actualise la recherche des dépôts.' }); return; }
    try { res.json({ ...cloneView(await localClones.resolve(repository)), azureConnectionRevision }); }
    catch (error) { res.status(500).json({ error: `Impossible de vérifier le clone local : ${toMessage(error)}` }); }
  });

  router.post('/azure-devops/repositories/:repositoryId/clone', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) { res.status(403).json({ error: 'Requête locale invalide.' }); return; }
    const body = z.object({ path: z.string().trim().min(1).max(1000) }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Chemin du clone invalide.' }); return; }
    const repository = knownRepository(req.params.repositoryId);
    if (!repository) { res.status(404).json({ error: 'Dépôt inconnu. Actualise la recherche des dépôts.' }); return; }
    try {
      const remembered = cloneView(await localClones.remember(repository, body.data.path));
      pumpAutoInvestigations();
      res.json({ ...remembered, azureConnectionRevision });
    }
    catch (error) { res.status(400).json({ error: toMessage(error) }); }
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

  router.post('/azure-devops/workitems/:id/effort', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    const id = Number(req.params.id);
    const body = z.object({
      azureConnectionRevision: z.string().min(1),
      revision: z.number().int().positive().safe(),
      changes: effortChangesSchema,
    }).strict().safeParse(req.body as unknown);
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) || !body.success) {
      res.status(400).json({ error: 'Modification des heures invalide.' });
      return;
    }
    if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
      res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise avant de réessayer.' });
      return;
    }
    const item = latestDashboard?.workItems.find((entry) => entry.id === id);
    if (!item || item.type.trim().toLowerCase() !== 'task' || !item.parentId) {
      res.status(403).json({ error: 'Seules les sous-tâches assignées chargées dans le tableau de bord peuvent être modifiées.' });
      return;
    }
    effortWrites++;
    try {
      const effort = await (deps.updateEffort ?? updateAzureEffort)(id, body.data.revision, body.data.changes);
      if (latestDashboard) {
        const current = latestDashboard.workItems.find((entry) => entry.id === id);
        if (current) current.effort = effort;
      }
      res.json({ effort, azureConnectionRevision });
    } catch (error) {
      res.status(error instanceof AzureEffortError ? error.status : 502).json({ error: toMessage(error) });
    } finally {
      effortWrites--;
    }
  });

  router.post('/azure-devops/workitems/:id/subtasks', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) { res.status(403).json({ error: 'Requête locale invalide.' }); return; }
    const id = Number(req.params.id);
    const body = subtaskSchema.extend({ azureConnectionRevision: z.string().min(1) }).strict().safeParse(req.body as unknown);
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) || !body.success) {
      res.status(400).json({ error: 'Sous-tâche invalide.' }); return;
    }
    if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
      res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise avant de réessayer.' }); return;
    }
    const item = [...(latestDashboard?.workItems ?? []), ...(latestDashboard?.contextParents ?? [])].find((entry) => entry.id === id);
    if (!item) { res.status(403).json({ error: 'Ce parent ne figure pas dans le tableau de bord chargé.' }); return; }
    effortWrites++;
    try {
      const created = await (deps.createSubtask ?? createAzureSubtask)(id, item.project, {
        title: body.data.title, assignToMe: body.data.assignToMe,
        ...(body.data.originalEstimate !== undefined ? { originalEstimate: body.data.originalEstimate } : {}),
      });
      res.status(201).json({ subtask: created, azureConnectionRevision });
    } catch (error) {
      res.status(error instanceof AzureSubtaskError ? error.status : 502).json({ error: toMessage(error) });
    } finally { effortWrites--; }
  });

  router.post('/azure/pull-requests/:id/:action', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        if (!isLocalJsonRequest(req)) { res.status(403).json({ error: 'Requête locale invalide.' }); return; }
        const id = Number(req.params.id);
        const action = req.params.action;
        const bodySchema = action === 'prepare'
          ? z.object({ azureConnectionRevision: z.string().min(1) }).strict()
          : action === 'complete'
            ? mergeSnapshotSchema.extend({ azureConnectionRevision: z.string().min(1), deleteSourceBranch: z.boolean() }).strict()
            : null;
        const body = bodySchema?.safeParse(req.body as unknown);
        if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id) || !body?.success) {
          res.status(400).json({ error: 'Demande de fusion invalide.' }); return;
        }
        if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
          res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise avant de réessayer.' }); return;
        }
        const item = latestDashboard?.pullRequests.find((entry) => entry.id === id);
        if (!item?.repositoryId) {
          res.status(403).json({ error: 'Cette PR ne figure pas dans le tableau de bord chargé. Actualise avant de réessayer.' }); return;
        }
        if (completingPullRequests.has(id)) {
          res.status(409).json({ error: 'Une fusion est déjà en cours pour cette PR. Vérifie son état dans Azure DevOps.' }); return;
        }
        const pr = { id, project: item.project, repositoryId: item.repositoryId };
        effortWrites++;
        if (action === 'complete') completingPullRequests.add(id);
        try {
          if (action === 'prepare') {
            const pullRequest = await (deps.preparePullRequest ?? prepareAzurePullRequest)(pr);
            res.json({ pullRequest, azureConnectionRevision });
          } else {
            const input = mergeSnapshotSchema.extend({ azureConnectionRevision: z.string().min(1), deleteSourceBranch: z.boolean() }).strict().parse(body.data);
            const status = await (deps.completePullRequest ?? completeAzurePullRequest)(pr, {
              sourceCommit: input.sourceCommit, sourceRefName: input.sourceRefName, targetRefName: input.targetRefName,
            }, input.deleteSourceBranch);
            res.json({ status, azureConnectionRevision });
          }
        } catch (error) {
          res.status(error instanceof AzurePullRequestError ? error.status : 502).json({ error: toMessage(error) });
        } finally {
          if (action === 'complete') completingPullRequests.delete(id);
          effortWrites--;
        }
  });

  router.get('/azure-devops/workitems/:id/pullrequests', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = Number(req.params.id);
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(id)) {
      res.status(400).json({ error: 'Numéro d’élément de travail invalide.' }); return;
    }
    const revision = azureConnectionRevision;
    const account = latestDashboard?.accountKey;
    if (changingConnection || !account || req.query.revision !== revision) {
      res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise avant de réessayer.' }); return;
    }
    if (![...latestDashboard!.workItems, ...latestDashboard!.contextParents].some((item) => item.id === id)) {
      res.status(403).json({ error: 'Cet élément ne figure pas dans le tableau de bord chargé.' }); return;
    }
    try {
      const pullRequests = await (deps.getLinkedPullRequests ?? getLinkedPullRequests)(id);
      if (changingConnection || revision !== azureConnectionRevision || account !== latestDashboard?.accountKey) {
        res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise avant de réessayer.' }); return;
      }
      res.json({ pullRequests, azureConnectionRevision: revision });
    } catch (error) {
      res.status(502).json({ error: `Impossible de charger les PR liées : ${toMessage(error)}` });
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
    if (!isLocalJsonRequest(req)) {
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

  const noteSubject = z.enum(NOTE_SUBJECTS);
  const noteDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const noteText = z.string().trim().min(1, 'La note est vide.').max(MAX_NOTE_LENGTH, `La note dépasse ${MAX_NOTE_LENGTH} caractères.`);
  router.use('/notes', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !isLocalJsonRequest(req)) { res.status(403).json({ error: 'Requête locale invalide.' }); return; }
    next();
  });

  router.get('/notes/:subject', async (req, res) => {
    const subject = noteSubject.safeParse(req.params.subject);
    if (!subject.success) { res.status(400).json({ error: 'Type de note invalide.' }); return; }
    try { res.json({ counts: await notes.counts(subject.data) }); }
    catch (error) { res.status(500).json({ error: `Impossible de lire les notes : ${toMessage(error)}` }); }
  });

  router.use('/notes/:subject/:id', (req, res, next) => {
    if (!noteSubject.safeParse(req.params.subject).success || !/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(Number(req.params.id))) {
      res.status(400).json({ error: 'Élément de note invalide.' }); return;
    }
    next();
  });
  const noteTarget = (params: { subject: string; id: string }) => [params.subject as NoteSubject, Number(params.id)] as const;

  router.get<{ subject: string; id: string }>('/notes/:subject/:id', async (req, res) => {
    try { res.json({ notes: await notes.list(...noteTarget(req.params)) }); }
    catch (error) { res.status(500).json({ error: `Impossible de lire les notes : ${toMessage(error)}` }); }
  });

  router.post<{ subject: string; id: string }>('/notes/:subject/:id', async (req, res) => {
    const body = z.object({ text: noteText, day: noteDay }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: body.error.issues[0]?.message ?? 'Note invalide.' }); return; }
    try { res.status(201).json({ note: await notes.add(...noteTarget(req.params), body.data.text, body.data.day) }); }
    catch (error) { res.status(409).json({ error: toMessage(error) }); }
  });

  router.put<{ subject: string; id: string; noteId: string }>('/notes/:subject/:id/:noteId', async (req, res) => {
    const body = z.object({ text: noteText.optional(), day: noteDay.optional() }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: body.error.issues[0]?.message ?? 'Note invalide.' }); return; }
    try { res.json({ note: await notes.edit(...noteTarget(req.params), req.params.noteId, body.data) }); }
    catch (error) { res.status(error instanceof NoteNotFoundError ? 404 : 500).json({ error: toMessage(error) }); }
  });

  router.delete<{ subject: string; id: string; noteId: string }>('/notes/:subject/:id/:noteId', async (req, res) => {
    try { await notes.remove(...noteTarget(req.params), req.params.noteId); res.json({ ok: true }); }
    catch (error) { res.status(error instanceof NoteNotFoundError ? 404 : 500).json({ error: toMessage(error) }); }
  });

  router.get('/connections/azure-devops', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await connection.status());
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    }
  });

  router.post('/connections/azure-devops', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    const body: unknown = req.body;
    if (!body || typeof body !== 'object' || !('method' in body)
      || !['cli', 'browser', 'pat', 'none'].includes(String(body.method))
      || (body.method === 'pat' && (!('token' in body) || typeof body.token !== 'string'))) {
      res.status(400).json({ error: 'Méthode de connexion invalide.' });
      return;
    }
    if (changingConnection || effortWrites) {
      res.status(409).json({ error: 'Une modification Azure DevOps est en cours. Réessaie après sa fin.' });
      return;
    }
    changingConnection = true;
    try {
      if (body.method === 'browser') {
        await connection.connectBrowser(() => implementation.clear());
      } else if (body.method === 'cli') {
        await implementation.clear();
        await connection.connectCli();
      } else if (body.method === 'pat' && 'token' in body && typeof body.token === 'string') {
        await implementation.clear();
        await connection.connectPat(body.token);
      } else if (body.method === 'none') {
        await implementation.clear();
        await connection.disconnect();
      } else {
        res.status(400).json({ error: 'Méthode de connexion invalide.' });
        return;
      }
      azureConnectionRevision = randomUUID();
      latestDashboard = null;
      autoStates.clear();
      autoDeploymentStates.clear();
      autoDeploymentError = null;
      if (autoDeploymentTimer) clearTimeout(autoDeploymentTimer);
      autoDeploymentTimer = null;
      historyCache = null;
      historyRequest = null;
      analysisCache.clear();
      analysisRequests.clear();
      await repositories.clear();
      await statistics.clear();
      await copilot.clear();
      res.json({ method: body.method === 'browser' ? 'cli' : body.method, connected: body.method !== 'none', azureConnectionRevision });
    } catch (error) {
      res.status(502).json({ error: toMessage(error) });
    } finally {
      changingConnection = false;
    }
  });

  router.use(['/connections/azure-portal', '/connections/copilot', '/copilot'], (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' && !isLocalJsonRequest(req)) {
      res.status(403).json({ error: 'Requête locale invalide.' });
      return;
    }
    next();
  });

  router.get('/connections/azure-portal', async (_req, res) => {
    try { res.json(await portal.status()); }
    catch (error) { res.status(502).json({ error: toMessage(error) }); }
  });

  router.post('/connections/azure-portal/:action', async (req, res) => {
    try {
      if (req.params.action === 'login') res.json(await portal.login());
      else if (req.params.action === 'cancel') { await portal.cancel(); res.json(await portal.status()); }
      else if (req.params.action === 'disconnect') res.json(await portal.disconnect());
      else if (req.params.action === 'subscription' && req.body && typeof req.body.subscriptionId === 'string') {
        res.json(await portal.select(req.body.subscriptionId));
      } else res.status(400).json({ error: 'Action Azure Portal invalide.' });
    } catch (error) { res.status(502).json({ error: toMessage(error) }); }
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

  router.get('/copilot/estimates', (req, res) => {
    const raw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = raw.split(',').map(Number);
    if (!/^[1-9]\d*(,[1-9]\d*)*$/.test(raw) || ids.length > 200 || ids.some((id) => !Number.isSafeInteger(id))) {
      res.status(400).json({ error: 'Liste de tâches invalide.' });
      return;
    }
    const estimates: Record<string, { minimum: number; maximum: number }> = {};
    for (const id of new Set(ids)) {
      const job = copilot.get(id, 'estimation');
      if (job?.status === 'completed' && job.estimate?.canEstimate) {
        estimates[id] = { minimum: job.estimate.totalMinimumHours, maximum: job.estimate.totalMaximumHours };
      }
    }
    res.json({ estimates, azureConnectionRevision });
  });

  router.get('/copilot/deployments', async (req, res) => {
    const raw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = raw.split(',').map(Number);
    const subject = req.query.subject;
    if (!/^[1-9]\d*(,[1-9]\d*)*$/.test(raw) || ids.length > 200 || ids.some((id) => !Number.isSafeInteger(id))
      || (subject !== 'workitems' && subject !== 'pullrequests')) {
      res.status(400).json({ error: 'Liste de déploiements invalide.' }); return;
    }
    const account = latestDashboard?.accountKey;
    const revision = azureConnectionRevision;
    if (changingConnection || !account) {
      res.status(409).json({ error: 'Actualise Azure DevOps pour identifier le compte avant de consulter les déploiements.' }); return;
    }
    try {
      const kind = subject === 'workitems' ? 'deploiement' : 'deploiement-pr';
      const entries = await Promise.all([...new Set(ids)].map(async (id) => {
        const job = await copilot.getDeployment(id, kind, account);
        return [id, job ? { status: job.status, environment: job.environment, finishedAt: job.finishedAt, verdict: job.deploymentVerdict, waitingPermission: Boolean(job.permission) } : null] as const;
      }));
      const autoDeploymentEnabled = subject === 'pullrequests' && await features.enabled('autoRecentDeployment');
      if (changingConnection || revision !== azureConnectionRevision || latestDashboard?.accountKey !== account) {
        res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise la page.' }); return;
      }
      res.json({
        deployments: Object.fromEntries(entries), azureConnectionRevision: revision, autoDeploymentEnabled,
        autoDeployments: autoDeploymentEnabled
          ? Object.fromEntries([...new Set(ids)].flatMap((id) => autoDeploymentStates.has(id) ? [[id, autoDeploymentStates.get(id)]] : [])) : {},
        ...(autoDeploymentEnabled && autoDeploymentError ? { autoDeploymentError } : {}),
      });
    } catch (error) {
      res.status(502).json({ error: `Impossible de lire les résultats de déploiement : ${toMessage(error)}` });
    }
  });

  router.use('/copilot/workitems/:id', (req, res, next) => {
    if (!/^[1-9]\d*$/.test(req.params.id) || !Number.isSafeInteger(Number(req.params.id))) {
      res.status(400).json({ error: 'Numéro d’élément de travail invalide.' });
      return;
    }
    next();
  });

  router.get('/copilot/workitems/:id/implementation', (req, res) => {
    res.json({ job: implementation.get(Number(req.params.id)), azureConnectionRevision });
  });

  router.post('/copilot/workitems/:id/implementation', async (req, res) => {
    const body = z.object({
      azureConnectionRevision: z.string().min(1), mode: z.enum(['plan', 'bug']), image: z.string().max(256),
      baseBranch: z.string().min(1).max(500).optional(),
    }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Options d’implémentation invalides.' }); return; }
    if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
      res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise les tâches.' }); return;
    }
    const id = Number(req.params.id);
    const association = await retainedRepositoriesFor(id);
    if (!association?.accepted || association.repositories.length !== 1) {
      res.status(409).json({ error: 'Choisis exactement un dépôt retenu pour cette implémentation.' }); return;
    }
    try {
      const context = (await loadAnalysis(id)).context;
      if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
        throw new Error('La connexion Azure DevOps a changé. Actualise les tâches.');
      }
      const current = await retainedRepositoriesFor(id);
      if (!current?.accepted || current.repositories.length !== 1 || current.repositories[0]!.id !== association.repositories[0]!.id) {
        throw new Error('La validation du dépôt a changé. Vérifie-la avant de continuer.');
      }
      const preparation = (['validation', 'verification', 'estimation'] as const)
        .map((kind) => copilot.get(id, kind)).filter((job): job is NonNullable<typeof job> => job !== null);
      res.status(202).json({ job: implementation.start(id, body.data.mode, current.repositories[0]!, context, preparation, body.data.image, body.data.baseBranch), azureConnectionRevision });
    } catch (error) { res.status(409).json({ error: toMessage(error) }); }
  });

  router.post('/copilot/workitems/:id/implementation/:action', async (req, res) => {
    const id = Number(req.params.id);
    const body = z.object({
      azureConnectionRevision: z.string().min(1), questionId: z.string().optional(), answer: z.string().optional(),
      prompt: z.string().optional(), apply: z.boolean().optional(),
    }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Action d’implémentation invalide.' }); return; }
    if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
      res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise les tâches.' }); return;
    }
    try {
      let job;
      if (req.params.action === 'close') {
        await implementation.close(id);
        job = null;
      } else if (req.params.action === 'approve') {
        const association = await retainedRepositoriesFor(id);
        const existing = implementation.get(id);
        if (!association?.accepted || association.repositories.length !== 1 || association.repositories[0]!.id !== existing?.repository.id) {
          throw new Error('Le dépôt confirmé a changé. Ferme le parcours et recommence.');
        }
        job = implementation.approve(id);
      } else if (req.params.action === 'answer' && body.data.questionId && body.data.answer !== undefined) {
        job = implementation.answer(id, body.data.questionId, body.data.answer);
      } else if (req.params.action === 'chat' && body.data.prompt !== undefined && body.data.apply !== undefined) {
        job = implementation.chat(id, body.data.prompt, body.data.apply);
      } else { res.status(400).json({ error: 'Action d’implémentation inconnue ou incomplète.' }); return; }
      res.json({ job, azureConnectionRevision });
    } catch (error) { res.status(409).json({ error: toMessage(error) }); }
  });

  const investigationPath = '/copilot/workitems/:id/investigation';
  router.get<{ id: string }>(investigationPath, (req, res) => {
    res.json({ job: copilot.get(Number(req.params.id), 'investigation'), azureConnectionRevision });
  });

  router.post<{ id: string }>(investigationPath, async (req, res) => {
    const body = z.object({
      azureConnectionRevision: z.string().min(1), repositoryId: z.string().min(1).max(200), includeImages: z.boolean(),
    }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Options d’investigation invalides.' }); return; }
    try {
      const job = await launchInvestigation(Number(req.params.id), body.data.repositoryId, body.data.includeImages, body.data.azureConnectionRevision);
      res.status(202).json({ job, azureConnectionRevision });
    } catch (error) {
      const status = error instanceof InvestigationRefused ? error.status : 409;
      res.status(status).json({ error: toMessage(error), ...(error instanceof InvestigationRefused && error.code ? { code: error.code } : {}) });
    }
  });

  /**
   * Lance une investigation en lecture seule après les mêmes contrôles que le
   * bouton : bug chargé, dépôt confirmé et clone vérifié. Le skill (Logic App
   * ou microservice) dépend de la présence de workflows Logic App dans le clone.
   */
  async function launchInvestigation(id: number, repositoryId: string, includeImages: boolean, revision: string) {
    const stale = () => changingConnection || revision !== azureConnectionRevision;
    if (stale()) throw new InvestigationRefused('La connexion Azure DevOps a changé. Actualise les tâches.');
    const item = [...(latestDashboard?.workItems ?? []), ...(latestDashboard?.contextParents ?? [])].find((entry) => entry.id === id);
    if (!item || !isInvestigableType(item.type)) {
      throw new InvestigationRefused('Seuls les bugs et issues chargés dans le tableau de bord peuvent être investigués.', 403);
    }
    const association = await retainedRepositoriesFor(id);
    const repository = association?.accepted ? association.repositories.find((entry) => entry.id === repositoryId) : undefined;
    if (!association || !repository) throw new InvestigationRefused('Confirme le dépôt associé à ce bug avant de l’investiguer.', 409, 'repository-required');
    const resolution = await localClones.resolve(repository);
    if (resolution.status !== 'found') throw new InvestigationRefused(resolution.reason, 409, 'clone-required');
    const workflows = await (deps.logicAppWorkflows ?? logicAppWorkflows)(resolution.clone);
    if (stale()) throw new InvestigationRefused('La connexion Azure DevOps a changé. Actualise les tâches.');
    // Sans workflow Logic App dans le clone, le bug est investigué comme un microservice/API.
    const investigationSkill: InvestigationSkill = workflows.length > 0 ? 'investigation-logic-app' : 'investigation-microservice';
    return copilot.start(id, async () => (await loadAnalysis(id)).context, 'investigation',
      async () => ({ repositories: association, azure: await portal.cliAccess() }), undefined,
      async (azure, signal) => {
        const current = await localClones.resolve(repository);
        if (current.status !== 'found') throw new Error(current.reason);
        const evidenceDirectory = await createEvidenceDirectory();
        try {
          const report = await (deps.loadBugReport ?? loadBugReport)(id, {
            authorization: () => azureConnection.authorization(), getImage: (url) => analysis.getImage(url),
            evidenceDirectory, includeImages,
          });
          signal.throwIfAborted();
          return {
            brief: {
              workItem: report, logicAppWorkflows: workflows,
              cloneState: current.clone.dirty ? 'Le clone contient des changements locaux non commités : distingue-les de la révision HEAD.' : 'Clone propre.',
            },
            clonePath: current.clone.path, head: current.clone.head,
            repository: { name: repository.name, project: repository.project },
            evidenceDirectory, readRoots: [current.clone.path, evidenceDirectory],
            tools: workflows.length > 0 ? [compareWorkflowTool(current.clone.path, azure, signal)] : [],
          };
        } catch (error) {
          await removeEvidenceDirectory(evidenceDirectory);
          throw error;
        }
      }, investigationSkill);
  }

  /**
   * Investigation automatique : après chaque chargement du tableau de bord,
   * les bugs assignés sans investigation sont lancés un par un. Un bug bloqué
   * (dépôt non confirmé, clone absent, pas de Logic App) est réévalué au
   * chargement suivant ; un bug déjà investigué (même en échec) n'est jamais
   * relancé automatiquement. Les captures ne sont pas transmises.
   */
  const autoStates = new Map<number, AutoInvestigationState>();
  let autoPumping = false;
  let autoAgain = false;
  let autoTimer: ReturnType<typeof setTimeout> | null = null;

  function pumpAutoInvestigations() {
    if (autoPumping) { autoAgain = true; return; }
    autoPumping = true;
    void (async () => {
      try {
        do { autoAgain = false; await autoInvestigationStep(); } while (autoAgain);
      } catch (error) { console.error('Investigation automatique :', toMessage(error)); }
      finally { autoPumping = false; }
    })();
  }

  function retryAutoInvestigations() {
    if (autoTimer) return;
    autoTimer = setTimeout(() => { autoTimer = null; pumpAutoInvestigations(); }, AUTO_INVESTIGATION_POLL_MS);
    autoTimer.unref?.();
  }

  async function autoInvestigationStep() {
    const dashboard = latestDashboard;
    const revision = azureConnectionRevision;
    if (!dashboard || changingConnection || !(await features.enabled('autoInvestigation'))) { autoStates.clear(); return; }
    const loaded = [...dashboard.workItems, ...dashboard.contextParents];
    const candidates = dashboard.workItems.filter((item) => isInvestigableType(item.type) && !CLOSED_STATES.test(item.state));
    const candidateIds = new Set(candidates.map((item) => item.id));
    for (const id of autoStates.keys()) if (!candidateIds.has(id)) autoStates.delete(id);
    const pending = candidates.filter((item) => !copilot.get(item.id, 'investigation'));
    if (!pending.length) return;
    if (loaded.some((item) => copilot.get(item.id, 'investigation')?.status === 'running')) {
      for (const item of pending) if (autoStates.get(item.id)?.state !== 'blocked') autoStates.set(item.id, autoState('queued', 'En attente de la fin de l’investigation en cours.'));
      retryAutoInvestigations();
      return;
    }
    let copilotReady: boolean | null = null;
    for (const item of pending) {
      if (revision !== azureConnectionRevision || changingConnection) return;
      const association = await retainedRepositoriesFor(item.id);
      if (!association?.accepted || association.repositories.length !== 1) {
        autoStates.set(item.id, autoState('blocked', association?.accepted
          ? 'Plusieurs dépôts sont confirmés : lance l’investigation manuellement en choisissant le dépôt.'
          : 'Confirme le dépôt associé à ce bug pour qu’il soit investigué automatiquement.', 'repository-required'));
        continue;
      }
      copilotReady ??= await copilot.connectionStatus().then((status) => status.connected, () => false);
      if (!copilotReady) {
        autoStates.set(item.id, autoState('blocked', 'Connecte GitHub Copilot dans Connexions et outils.', 'copilot-required'));
        continue;
      }
      try {
        await launchInvestigation(item.id, association.repositories[0]!.id, false, revision);
        autoStates.set(item.id, autoState('started', 'Investigation lancée automatiquement.'));
        retryAutoInvestigations();
        return;
      } catch (error) {
        autoStates.set(item.id, autoState('blocked', toMessage(error), error instanceof InvestigationRefused ? error.code : undefined));
      }
    }
  }

  function startDeployment(id: number, environment: DeploymentEnvironment, accountKey: string,
    pr?: Pick<Awaited<ReturnType<typeof getAzurePullRequestHistory>>['pullRequests'][number], 'id' | 'title' | 'url' | 'project' | 'repository'> & { status?: string }) {
    const loadContext = async (): Promise<AnalysisContext> => pr
      ? { workItemId: id, sources: [{ id, title: pr.title, url: pr.url, via: null, sections: [] }], wikis: [], warnings: [] }
      : (await loadAnalysis(id)).context;
    return copilot.start(id, loadContext, pr ? 'deploiement-pr' : 'deploiement',
      async () => ({ repositories: pr ? null : await retainedRepositoriesFor(id), azure: await portal.cliAccess() }),
      { environment, subject: pr ? 'pullrequest' : 'workitem', accountKey,
        ...(pr ? { project: pr.project, repository: pr.repository, url: pr.url, status: pr.status } : {}) });
  }

  const autoDeploymentStates = new Map<number, AutoInvestigationState>();
  let autoDeploymentError: string | null = null;
  let autoDeploymentTimer: ReturnType<typeof setTimeout> | null = null;
  let autoDeploymentPumping = false;
  let autoDeploymentAgain = false;
  let autoDeploymentSettingsRevision = 0;

  function retryAutoDeployments() {
    if (autoDeploymentTimer) return;
    autoDeploymentTimer = setTimeout(() => {
      autoDeploymentTimer = null;
      pumpAutoDeployments();
    }, deps.autoDeploymentPollMs ?? 15_000);
    autoDeploymentTimer.unref?.();
  }

  function pumpAutoDeployments() {
    if (autoDeploymentPumping) { autoDeploymentAgain = true; return; }
    autoDeploymentPumping = true;
    const revision = azureConnectionRevision;
    void (async () => {
      try {
        do { autoDeploymentAgain = false; await autoDeploymentStep(); } while (autoDeploymentAgain);
      } catch (error) {
        if (revision === azureConnectionRevision && !changingConnection) {
          autoDeploymentError = `Vérification automatique indisponible : ${toMessage(error)}`;
          console.error(autoDeploymentError);
          retryAutoDeployments();
        }
      } finally {
        autoDeploymentPumping = false;
        if (autoDeploymentAgain) pumpAutoDeployments();
      }
    })();
  }

  async function autoDeploymentStep() {
    const account = latestDashboard?.accountKey;
    const revision = azureConnectionRevision;
    const settingsRevision = autoDeploymentSettingsRevision;
    const stale = () => changingConnection || revision !== azureConnectionRevision || latestDashboard?.accountKey !== account
      || settingsRevision !== autoDeploymentSettingsRevision;
    if (!account || stale() || !(await features.enabled('autoRecentDeployment'))) {
      autoDeploymentStates.clear();
      autoDeploymentError = null;
      if (autoDeploymentTimer) clearTimeout(autoDeploymentTimer);
      autoDeploymentTimer = null;
      return;
    }
    const target = await features.deploymentTarget();
    if (stale()) return;
    if (target?.accountKey !== account) {
      autoDeploymentStates.clear();
      autoDeploymentError = 'Choisis un environnement pour ce compte dans Feature flags avant les vérifications automatiques.';
      return;
    }
    const history = await loadHistory();
    if (stale()) return;
    const now = new Date();
    const monday = new Date(now);
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    const candidates = history.pullRequests.filter((pr) => {
      const created = Date.parse(pr.creationDate);
      return pr.status === 'completed' && created >= monday.getTime() && created <= now.getTime();
    });
    const ids = new Set(candidates.map((pr) => pr.id));
    for (const id of autoDeploymentStates.keys()) if (!ids.has(id)) autoDeploymentStates.delete(id);
    autoDeploymentError = history.errors.length ? 'Historique incomplet : seules les MR des projets chargés peuvent être vérifiées automatiquement.' : null;
    const pending: typeof candidates = [];
    let running = false;
    for (const pr of candidates) {
      const job = await copilot.getDeployment(pr.id, 'deploiement-pr', account);
      if (stale()) return;
      if (job) {
        running ||= job.status === 'running';
        autoDeploymentStates.delete(pr.id);
      } else {
        pending.push(pr);
        autoDeploymentStates.set(pr.id, autoState('queued', 'En attente de la prochaine vérification automatique.'));
      }
    }
    if (!pending.length) return;
    if (running) { retryAutoDeployments(); return; }
    if (!(await copilot.connectionStatus()).connected) {
      if (stale()) return;
      for (const pr of pending) autoDeploymentStates.set(pr.id, autoState('blocked', 'Connecte GitHub Copilot dans Connexions.', 'copilot-required'));
      retryAutoDeployments();
      return;
    }
    const currentTarget = await features.deploymentTarget();
    if (stale() || !(await features.enabled('autoRecentDeployment'))
      || currentTarget?.accountKey !== account || currentTarget.environment !== target.environment) return;
    const pr = pending[0]!;
    const enabled = await features.enabled('autoRecentDeployment');
    if (!enabled || stale()) return;
    const saved = await copilot.getDeployment(pr.id, 'deploiement-pr', account);
    if (stale()) return;
    const current = copilot.get(pr.id, 'deploiement-pr');
    if (saved || current?.deploymentAccountKey === account) { retryAutoDeployments(); return; }
    try {
      startDeployment(pr.id, target.environment, account, pr);
      autoDeploymentStates.set(pr.id, autoState('started', `Vérification automatique lancée en ${target.environment}.`));
    } catch (error) {
      autoDeploymentStates.set(pr.id, autoState('blocked', toMessage(error), 'deployment-start-required'));
    }
    retryAutoDeployments();
  }

  async function featureResponse(values?: FeatureValues) {
    const revision = azureConnectionRevision;
    const account = latestDashboard?.accountKey;
    const [current, target] = await Promise.all([values ?? features.get(), features.deploymentTarget()]);
    if (revision !== azureConnectionRevision || changingConnection) throw new Error('La connexion Azure DevOps a changé. Actualise la page.');
    return {
      features: FEATURES.map((feature) => ({ id: feature.id, name: feature.name, description: feature.description, enabled: current[feature.id] })),
      autoDeploymentEnvironment: account && target?.accountKey === account ? target.environment : null,
      azureConnectionRevision: revision,
    };
  }

  router.get('/features', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      res.json(await featureResponse());
    } catch (error) { res.status(500).json({ error: `Impossible de lire les fonctionnalités : ${toMessage(error)}` }); }
  });

  router.put('/features', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isLocalJsonRequest(req)) { res.status(403).json({ error: 'Requête locale invalide.' }); return; }
    const shape = Object.fromEntries(FEATURES.map((feature) => [feature.id, z.boolean().optional()])) as Record<FeatureId, z.ZodOptional<z.ZodBoolean>>;
    const body = z.object(shape).extend({
      autoDeploymentEnvironment: z.enum(['TI', 'TI MIG']).optional(),
      azureConnectionRevision: z.string().min(1).optional(),
    }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Fonctionnalités invalides.' }); return; }
    try {
      const target = body.data.autoRecentDeployment === true ? {
        accountKey: latestDashboard?.accountKey, environment: body.data.autoDeploymentEnvironment,
      } : null;
      if (target && (changingConnection || !target.accountKey || !target.environment
        || body.data.azureConnectionRevision !== azureConnectionRevision)) {
        res.status(409).json({ error: 'Choisis un environnement pour le compte Azure DevOps courant et actualise la page si la connexion a changé.' }); return;
      }
      if (body.data.autoDeploymentEnvironment !== undefined && !target) {
        res.status(400).json({ error: 'Active la vérification automatique pour choisir son environnement.' }); return;
      }
      const values = await features.set(body.data,
        target?.accountKey && target.environment ? { accountKey: target.accountKey, environment: target.environment } : undefined);
      if (body.data.autoRecentDeployment !== undefined) autoDeploymentSettingsRevision++;
      if (body.data.autoRepositoryDetection !== undefined && latestDashboard) {
        repositories.start(latestDashboard, () => loadHistory(), false, values.autoRepositoryDetection);
      }
      pumpAutoInvestigations();
      pumpAutoDeployments();
      res.json(await featureResponse(values));
    } catch (error) { res.status(500).json({ error: `Impossible d’enregistrer les fonctionnalités : ${toMessage(error)}` }); }
  });

  router.get('/copilot/investigations', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const raw = typeof req.query.ids === 'string' ? req.query.ids : '';
    const ids = raw.split(',').map(Number);
    if (!/^[1-9]\d*(,[1-9]\d*)*$/.test(raw) || ids.length > 200 || ids.some((id) => !Number.isSafeInteger(id))) {
      res.status(400).json({ error: 'Liste d’investigations invalide.' }); return;
    }
    try {
      const auto = await features.enabled('autoInvestigation');
      const investigations = Object.fromEntries([...new Set(ids)].map((id) => {
        const job = copilot.get(id, 'investigation');
        const state = auto ? autoStates.get(id) : undefined;
        return [id, {
          job: job ? {
            status: job.status, createdAt: job.createdAt, finishedAt: job.finishedAt, progress: job.progress,
            waitingPermission: Boolean(job.permission),
            ...(job.investigation ? {
              causeCount: job.investigation.causeCount, confirmedCount: job.investigation.confirmedCount,
              fixAvailable: Boolean(job.investigation.report?.proposedFix),
              fixConfidence: job.investigation.report?.proposedFix?.confidence,
            } : {}),
          } : null,
          auto: state ?? null,
        }];
      }));
      res.json({ investigations, autoInvestigation: auto, azureConnectionRevision });
    } catch (error) { res.status(500).json({ error: `Impossible de lire les investigations : ${toMessage(error)}` }); }
  });

  /** Investigation terminée avec un correctif, son dépôt confirmé et son clone vérifié (chemin mémorisé). */
  async function fixableInvestigation(id: number) {
    const job = copilot.get(id, 'investigation');
    const investigation = job?.status === 'completed' ? job.investigation : undefined;
    if (!investigation?.report?.proposedFix) throw new Error('Aucune investigation terminée avec un correctif proposé : relance l’investigation.');
    const association = await retainedRepositoriesFor(id);
    const repository = association?.accepted ? association.repositories.find((entry) =>
      entry.name === investigation.repository.name && entry.project === investigation.repository.project) : undefined;
    if (!repository) throw new Error('Le dépôt investigué n’est plus confirmé pour ce bug.');
    const resolution = await localClones.resolve(repository);
    if (resolution.status !== 'found') throw Object.assign(new Error(resolution.reason), { code: 'clone-required' });
    return { investigation, repository, clone: resolution.clone };
  }

  router.get<{ id: string }>(`${investigationPath}/branches`, async (req, res) => {
    try {
      const { investigation, clone } = await fixableInvestigation(Number(req.params.id));
      const [branches, defaultBranch] = await Promise.all([listBaseBranches(clone), defaultBaseBranch(clone)]);
      const suggested = investigation.report!.proposedFix!.baseBranch.trim();
      res.json({ branches, defaultBranch, suggested, clonePath: clone.path, azureConnectionRevision });
    } catch (error) {
      res.status(409).json({ error: toMessage(error), ...(error instanceof Error && 'code' in error ? { code: error.code } : {}) });
    }
  });

  router.post<{ id: string }>(`${investigationPath}/fix`, async (req, res) => {
    const body = z.object({
      azureConnectionRevision: z.string().min(1), baseBranch: z.string().trim().min(1).max(200), image: z.string().max(256).optional(),
    }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Options du correctif invalides.' }); return; }
    if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
      res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise les tâches.' }); return;
    }
    const id = Number(req.params.id);
    try {
      const { investigation, repository, clone } = await fixableInvestigation(id);
      const context = (await loadAnalysis(id)).context;
      if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
        throw new Error('La connexion Azure DevOps a changé. Actualise les tâches.');
      }
      const brief = { summary: investigation.summary, repository: investigation.repository, investigatedHead: investigation.head, report: investigation.report };
      const job = implementation.startFix(id, repository, context, { clonePath: clone.path, brief }, body.data.image ?? '', body.data.baseBranch);
      res.status(202).json({ job, azureConnectionRevision });
    } catch (error) {
      res.status(409).json({ error: toMessage(error), ...(error instanceof Error && 'code' in error ? { code: error.code } : {}) });
    }
  });

  router.post<{ id: string }>(`${investigationPath}/cancel`, async (req, res) => {
    try { res.json({ job: await copilot.cancel(Number(req.params.id), 'investigation') }); }
    catch (error) { res.status(502).json({ error: `Impossible d’annuler l’investigation : ${toMessage(error)}` }); }
  });

  router.post<{ id: string }>(`${investigationPath}/permission`, (req, res) => {
    const body = z.object({ id: z.string().min(1), allowed: z.boolean(), remember: z.boolean().optional() }).strict().safeParse(req.body as unknown);
    if (!body.success) { res.status(400).json({ error: 'Réponse de permission invalide.' }); return; }
    try { res.json({ job: copilot.answerPermission(Number(req.params.id), 'investigation', body.data.id, body.data.allowed, body.data.remember) }); }
    catch (error) { res.status(409).json({ error: toMessage(error) }); }
  });

  const KIND_PATH_SUFFIXES = { estimation: '', validation: '/validation', verification: '/verification' } as const;
  const KIND_CANCEL_LABELS = { estimation: 'l’estimation', validation: 'la validation', verification: 'la vérification active' } as const;
  for (const kind of ['estimation', 'validation', 'verification'] as const) {
    const path = `/copilot/workitems/:id${KIND_PATH_SUFFIXES[kind]}`;
    router.get<{ id: string }>(path, (req, res) => {
      res.json({ job: copilot.get(Number(req.params.id), kind) });
    });
    router.post(path, (req, res) => {
      const id = Number(req.params.id);
      try {
        const loadContext = async () => (await loadAnalysis(id)).context;
        const job = copilot.start(id, loadContext, kind, async () => ({ repositories: await retainedRepositoriesFor(id), azure: await portal.cliAccess() }));
        res.status(202).json({ job });
      } catch (error) {
        res.status(409).json({ error: toMessage(error) });
      }
    });
    router.post<{ id: string }>(`${path}/cancel`, async (req, res) => {
      try {
        res.json({ job: await copilot.cancel(Number(req.params.id), kind) });
      } catch (error) {
        res.status(502).json({ error: `Impossible d’annuler ${KIND_CANCEL_LABELS[kind]} : ${toMessage(error)}` });
      }
    });
    router.post<{ id: string }>(`${path}/permission`, (req, res) => {
      const body = z.object({ id: z.string().min(1), allowed: z.boolean(), remember: z.boolean().optional() }).strict().safeParse(req.body as unknown);
      if (!body.success) { res.status(400).json({ error: 'Réponse de permission invalide.' }); return; }
      try { res.json({ job: copilot.answerPermission(Number(req.params.id), kind, body.data.id, body.data.allowed, body.data.remember) }); }
      catch (error) { res.status(409).json({ error: toMessage(error) }); }
    });
  }

  for (const subject of ['workitems', 'pullrequests'] as const) {
    const path = `/copilot/${subject}/:id/deploiement`;
    const kind = subject === 'workitems' ? 'deploiement' : 'deploiement-pr';
    const validId = (id: string) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
    router.get<{ id: string }>(path, async (req, res) => {
      if (!validId(req.params.id)) { res.status(400).json({ error: 'Identifiant invalide.' }); return; }
      const account = latestDashboard?.accountKey;
      const revision = azureConnectionRevision;
      if (changingConnection || !account) { res.status(409).json({ error: 'Actualise Azure DevOps pour identifier le compte.' }); return; }
      try {
        const job = await copilot.getDeployment(Number(req.params.id), kind, account);
        if (changingConnection || revision !== azureConnectionRevision || latestDashboard?.accountKey !== account) {
          res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise la page.' }); return;
        }
        res.json({ job });
      } catch (error) { res.status(502).json({ error: `Impossible de lire le résultat de déploiement : ${toMessage(error)}` }); }
    });
    router.post<{ id: string }>(path, async (req, res) => {
      const body = z.object({
        environment: z.enum(['TI', 'TI MIG']), azureConnectionRevision: z.string().min(1),
      }).strict().safeParse(req.body as unknown);
      if (!validId(req.params.id) || !body.success) { res.status(400).json({ error: 'Options de déploiement invalides.' }); return; }
      if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
        res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise la page.' }); return;
      }
      const accountKey = latestDashboard?.accountKey;
      if (!accountKey) { res.status(409).json({ error: 'Actualise Azure DevOps pour identifier le compte.' }); return; }
      const id = Number(req.params.id);
      try {
        const pr = subject === 'pullrequests'
          ? latestDashboard?.pullRequests.find((item) => item.id === id) ?? (await loadHistory()).pullRequests.find((item) => item.id === id)
          : undefined;
        if (subject === 'pullrequests' && !pr) {
          res.status(404).json({ error: 'PR introuvable dans le tableau de bord ou l’historique. Actualise la page.' }); return;
        }
        if (changingConnection || body.data.azureConnectionRevision !== azureConnectionRevision) {
          res.status(409).json({ error: 'La connexion Azure DevOps a changé. Actualise la page.' }); return;
        }
        const job = startDeployment(id, body.data.environment, accountKey, pr);
        res.status(202).json({ job });
      } catch (error) { res.status(409).json({ error: toMessage(error) }); }
    });
    router.post<{ id: string }>(`${path}/cancel`, async (req, res) => {
      if (!validId(req.params.id)) { res.status(400).json({ error: 'Identifiant invalide.' }); return; }
      try { res.json({ job: await copilot.cancel(Number(req.params.id), kind) }); }
      catch (error) { res.status(502).json({ error: toMessage(error) }); }
    });
    router.post<{ id: string }>(`${path}/permission`, (req, res) => {
      const body = z.object({ id: z.string().min(1), allowed: z.boolean(), remember: z.boolean().optional() }).strict().safeParse(req.body as unknown);
      if (!validId(req.params.id) || !body.success) { res.status(400).json({ error: 'Réponse de permission invalide.' }); return; }
      try { res.json({ job: copilot.answerPermission(Number(req.params.id), kind, body.data.id, body.data.allowed, body.data.remember) }); }
      catch (error) { res.status(409).json({ error: toMessage(error) }); }
    });
  }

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

  router.get('/costs-tracking', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!(await connection.status()).connected) {
        res.status(409).json({ error: 'Connecte Azure DevOps dans Connexions et outils.', code: 'not-connected' });
        return;
      }
      const dashboard = await deps.getDashboard?.();
      const workItems = dashboard?.workItems ?? [];
      
      // Calculate API calls and usage
      const completedWorkItems = workItems.filter((w) => w.state === 'Completed').length;
      const activeWorkItems = workItems.filter((w) => ['Active', 'In Progress'].includes(w.state)).length;
      
      const metrics = [
        {
          label: 'Tâches actives',
          description: 'Éléments de travail en cours cette semaine',
          value: activeWorkItems,
          displayValue: String(activeWorkItems),
          limitPercent: Math.min(Math.round((activeWorkItems / Math.max(workItems.length, 1)) * 100), 100),
        },
        {
          label: 'Tâches complétées',
          description: 'Tâches marquées comme terminées',
          value: completedWorkItems,
          displayValue: String(completedWorkItems),
          limitPercent: Math.min(Math.round((completedWorkItems / Math.max(workItems.length, 1)) * 100), 100),
        },
        {
          label: 'Charge de travail',
          description: `${workItems.length} tâche${workItems.length > 1 ? 's' : ''} totale${workItems.length > 1 ? 's' : ''}`,
          value: workItems.length,
          displayValue: String(workItems.length),
          limitPercent: null,
        },
      ];
      
      res.json({ metrics });
    } catch (error) {
      res.status(500).json({ error: `Impossible de charger le suivi des coûts : ${toMessage(error)}` });
    }
  });

  return router;
}

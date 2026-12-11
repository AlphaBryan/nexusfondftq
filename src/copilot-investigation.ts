import { posix, win32 } from 'node:path';
import { z } from 'zod';

export const INVESTIGATION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Verdict en 2 phrases courtes au plus (40 mots max) : cause la plus probable et son niveau de preuve.' },
    context: { type: 'string', description: '3 phrases au plus : ressource, environnement, symptôme et comportement attendu.' },
    failures: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          action: { type: 'string' }, count: { type: 'integer' },
          error: { type: 'string', description: 'Code ou message d’erreur observé, 1 phrase.' },
        },
        required: ['action', 'count', 'error'], additionalProperties: false,
      },
    },
    rootCauses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Titre de 10 mots au plus.' },
          status: { type: 'string', enum: ['confirmed', 'hypothesis'] },
          bugEvidence: { type: 'string', description: 'Preuve tirée du ticket ou des captures, 2 phrases au plus.' },
          codeEvidence: { type: 'string', description: 'Fichier, action et constat dans le code, 2 phrases au plus.' },
          azureEvidence: { type: 'string', description: 'Constat Azure observé ou ce qui n’a pas pu être vérifié, 2 phrases au plus.' },
          fix: { type: 'string', description: 'Correctif proposé, non appliqué, 2 phrases au plus (une expression de code est permise).' },
        },
        required: ['title', 'status', 'bugEvidence', 'codeEvidence', 'azureEvidence', 'fix'], additionalProperties: false,
      },
    },
    codeReview: {
      type: 'array',
      description: 'Fichiers du clone réellement lus avec un outil (view/grep) et ce qu’ils montrent ; 6 éléments au plus. Liste vide si aucun fichier n’a été lu.',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Chemin relatif au clone.' },
          finding: { type: 'string', description: 'Constat dans ce fichier, 1 phrase.' },
        },
        required: ['path', 'finding'], additionalProperties: false,
      },
    },
    proposedFix: {
      type: 'object',
      description: 'Correctif concret pour la cause principale, non appliqué, prêt à être implémenté par un développeur ou par le hub après validation.',
      properties: {
        summary: { type: 'string', description: 'Ce que change le correctif et pourquoi il résout la cause, 2 phrases au plus.' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: 'high seulement si le code et Azure établissent la cause.' },
        baseBranch: { type: 'string', description: 'Branche sur laquelle appliquer le correctif : la branche par défaut (ex. main) ou la branche concernée par le ticket ou le commit fautif.' },
        changes: {
          type: 'array',
          description: 'Modifications fichier par fichier ; liste vide si aucun correctif de code ne peut être proposé.',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'Chemin relatif au clone, lu pendant l’investigation.' },
              change: { type: 'string', description: 'Modification précise (expression, action, paramètre), 2 phrases au plus.' },
            },
            required: ['path', 'change'], additionalProperties: false,
          },
        },
        tests: { type: 'array', items: { type: 'string', description: '1 phrase, commence par un verbe.' }, description: 'Comment valider le correctif (test local, exécution ciblée, message de test hors production) ; 4 au plus.' },
        risks: { type: 'string', description: 'Effets de bord ou limites du correctif, 1 phrase.' },
      },
      required: ['summary', 'confidence', 'baseBranch', 'changes', 'tests', 'risks'], additionalProperties: false,
    },
    decisions: { type: 'array', items: { type: 'string', description: '1 phrase.' }, description: '3 éléments au plus.' },
    unverified: { type: 'array', items: { type: 'string', description: '1 phrase courte.' }, description: '5 éléments au plus.' },
    nextSteps: { type: 'array', items: { type: 'string', description: '1 phrase, commence par un verbe.' }, description: '4 éléments au plus, par priorité.' },
    limitations: { type: 'string', description: '2 phrases au plus, sans répéter la liste unverified.' },
  },
  required: ['summary', 'context', 'failures', 'rootCauses', 'codeReview', 'proposedFix', 'decisions', 'unverified', 'nextSteps', 'limitations'],
  additionalProperties: false,
};

const text = z.string().trim().min(1);
const schema = z.object({
  summary: text,
  context: text,
  failures: z.array(z.object({ action: text, count: z.number().int().nonnegative(), error: text }).strict()),
  rootCauses: z.array(z.object({
    title: text, status: z.enum(['confirmed', 'hypothesis']),
    bugEvidence: text, codeEvidence: text, azureEvidence: text, fix: text,
  }).strict()),
  codeReview: z.array(z.object({ path: text, finding: text }).strict()),
  proposedFix: z.object({
    summary: text, confidence: z.enum(['high', 'medium', 'low']), baseBranch: text,
    changes: z.array(z.object({ path: text, change: text }).strict()),
    tests: z.array(text), risks: text,
  }).strict(),
  decisions: z.array(text),
  unverified: z.array(text),
  nextSteps: z.array(text),
  limitations: text,
}).strict();
export type InvestigationResult = z.infer<typeof schema>;

export class InvestigationResponseError extends Error {}

export interface ProposedFix {
  summary: string;
  confidence: 'high' | 'medium' | 'low';
  baseBranch: string;
  changes: Array<{ path: string; change: string }>;
  tests: string[];
  risks: string;
}

export interface InvestigationReport {
  context: string;
  failures: Array<{ action: string; count: number; error: string }>;
  causes: Array<{ title: string; status: 'confirmed' | 'hypothesis'; bugEvidence: string; codeEvidence: string; azureEvidence: string; fix: string }>;
  /** Absents des rapports produits avant l'ajout du correctif structuré. */
  codeReview?: Array<{ path: string; finding: string }>;
  proposedFix?: ProposedFix;
  decisions: string[];
  unverified: string[];
  nextSteps: string[];
  limitations: string;
}

export interface CopilotInvestigation {
  summary: string;
  causeCount: number;
  confirmedCount: number;
  failureCount: number;
  repository: { name: string; project: string };
  clonePath: string;
  head: string;
  detailsHtml: string;
  /** Résultat structuré et caviardé, pour un affichage condensé côté interface. */
  report?: InvestigationReport;
  /** Fichiers du clone effectivement ouverts par un outil pendant l'investigation (mesurés par le hub). */
  filesRead?: string[];
}

/** Copie caviardée du résultat, sans la synthèse (portée par `summary`). */
export function investigationReport(result: InvestigationResult, redact: (value: string) => string): InvestigationReport {
  return {
    context: redact(result.context),
    failures: result.failures.map((failure) => ({ action: redact(failure.action), count: failure.count, error: redact(failure.error) })),
    causes: result.rootCauses.map((cause) => ({
      title: redact(cause.title), status: cause.status, bugEvidence: redact(cause.bugEvidence),
      codeEvidence: redact(cause.codeEvidence), azureEvidence: redact(cause.azureEvidence), fix: redact(cause.fix),
    })),
    codeReview: result.codeReview.map((entry) => ({ path: redact(entry.path), finding: redact(entry.finding) })),
    proposedFix: {
      summary: redact(result.proposedFix.summary), confidence: result.proposedFix.confidence,
      baseBranch: redact(result.proposedFix.baseBranch),
      changes: result.proposedFix.changes.map((change) => ({ path: redact(change.path), change: redact(change.change) })),
      tests: result.proposedFix.tests.map(redact), risks: redact(result.proposedFix.risks),
    },
    decisions: result.decisions.map(redact),
    unverified: result.unverified.map(redact),
    nextSteps: result.nextSteps.map(redact),
    limitations: redact(result.limitations),
  };
}

export function parseInvestigation(output: string): InvestigationResult {
  let json: unknown;
  try { json = JSON.parse(output); }
  catch (error) { throw new InvestigationResponseError('Réponse d’investigation invalide : format JSON attendu.', { cause: error }); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new InvestigationResponseError('Réponse d’investigation invalide : synthèse, échecs, causes et limites attendus.');
  return parsed.data;
}

/**
 * Sans aucun appel d'outil, rien n'a été observé : une cause « confirmée » ne
 * peut être qu'une hypothèse tirée des documents fournis.
 */
export function withoutObservation(result: InvestigationResult): InvestigationResult {
  return {
    ...result,
    summary: `Aucune vérification réelle exécutée : hypothèses à confirmer. ${result.summary}`,
    rootCauses: result.rootCauses.map((cause) => ({ ...cause, status: 'hypothesis' as const })),
  };
}

/**
 * Sans lecture mesurée d'un fichier du clone, le correctif proposé n'est pas
 * ancré dans le code : sa confiance est abaissée et l'absence est signalée.
 */
export function withoutCodeReading(result: InvestigationResult): InvestigationResult {
  return {
    ...result,
    codeReview: [],
    proposedFix: {
      ...result.proposedFix, confidence: 'low',
      summary: `Aucun fichier du clone n’a été lu : correctif à confirmer dans le code. ${result.proposedFix.summary}`,
    },
  };
}

const CONFIDENCE_LABELS = { high: 'élevée', medium: 'moyenne', low: 'faible' } as const;

/**
 * Chemin relatif au clone d'un fichier ouvert par l'outil `view`, ou `null`
 * s'il est hors du clone (captures, dossier de preuves) ou dans `.git`.
 */
export function cloneFileRead(clonePath: string, toolName: string, args: unknown): string | null {
  if (toolName !== 'view' || !args || typeof args !== 'object' || !('path' in args) || typeof args.path !== 'string' || !args.path) return null;
  const api = /^[a-zA-Z]:[\\/]/.test(clonePath) ? win32 : posix;
  const rel = api.relative(api.resolve(clonePath), api.resolve(clonePath, args.path));
  if (!rel || rel.startsWith('..') || api.isAbsolute(rel)) return null;
  const normalized = rel.split(api.sep).join('/');
  return /^\.git(?:\/|$)/i.test(normalized) ? null : normalized;
}

function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function list(items: string[], empty: string): string {
  return items.length ? items.map((item) => `- ${item}`).join('\n') : empty;
}

export function investigationMarkdown(result: InvestigationResult, redact: (value: string) => string): { summary: string; details: string } {
  const r = (value: string) => redact(value);
  const failures = result.failures.length
    ? `| Action | Nombre | Erreur |\n| --- | --- | --- |\n${result.failures.map((failure) => `| ${cell(r(failure.action))} | ${failure.count} | ${cell(r(failure.error))} |`).join('\n')}`
    : 'Aucun échec observé dans les exécutions consultées.';
  const causes = result.rootCauses.length
    ? result.rootCauses.map((cause, index) => [
      `### Cause ${index + 1} — ${cause.status === 'confirmed' ? 'Confirmée' : 'Hypothèse'} : ${r(cause.title)}`,
      `**Ticket :** ${r(cause.bugEvidence)}`,
      `**Code :** ${r(cause.codeEvidence)}`,
      `**Azure :** ${r(cause.azureEvidence)}`,
      `**Correctif proposé (non appliqué) :**\n\n${r(cause.fix)}`,
    ].join('\n\n')).join('\n\n')
    : 'Aucune cause établie.';
  const fix = result.proposedFix;
  const codeReview = result.codeReview.length
    ? result.codeReview.map((entry) => `- \`${r(entry.path)}\` : ${r(entry.finding)}`).join('\n')
    : 'Aucun fichier du clone n’a été lu.';
  const proposedFix = [
    `${r(fix.summary)}`,
    `**Confiance :** ${CONFIDENCE_LABELS[fix.confidence]} · **Branche cible :** \`${r(fix.baseBranch)}\``,
    fix.changes.length
      ? `**Modifications :**\n\n${fix.changes.map((change) => `- \`${r(change.path)}\` : ${r(change.change)}`).join('\n')}`
      : '**Modifications :** aucune modification de code proposée.',
    `**Tests :**\n\n${list(fix.tests.map(r), 'Aucun test proposé.')}`,
    `**Risques :** ${r(fix.risks)}`,
  ].join('\n\n');
  const details = [
    `## Contexte\n\n${r(result.context)}`,
    `## Échecs observés\n\n${failures}`,
    `## Causes\n\n${causes}`,
    `## Code lu\n\n${codeReview}`,
    `## Correctif proposé (non appliqué)\n\n${proposedFix}`,
    `## Décisions à prendre\n\n${list(result.decisions.map(r), 'Aucune décision externe identifiée.')}`,
    `## Non vérifié\n\n${list(result.unverified.map(r), 'Aucun point signalé.')}`,
    `## Prochaines étapes\n\n${list(result.nextSteps.map(r), 'Aucune.')}`,
    `## Limites de l’investigation\n\n${r(result.limitations)}`,
  ].join('\n\n');
  return { summary: r(result.summary), details };
}

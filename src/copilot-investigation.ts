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
    decisions: { type: 'array', items: { type: 'string', description: '1 phrase.' }, description: '3 éléments au plus.' },
    unverified: { type: 'array', items: { type: 'string', description: '1 phrase courte.' }, description: '5 éléments au plus.' },
    nextSteps: { type: 'array', items: { type: 'string', description: '1 phrase, commence par un verbe.' }, description: '4 éléments au plus, par priorité.' },
    limitations: { type: 'string', description: '2 phrases au plus, sans répéter la liste unverified.' },
  },
  required: ['summary', 'context', 'failures', 'rootCauses', 'decisions', 'unverified', 'nextSteps', 'limitations'],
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
  decisions: z.array(text),
  unverified: z.array(text),
  nextSteps: z.array(text),
  limitations: text,
}).strict();
export type InvestigationResult = z.infer<typeof schema>;

export class InvestigationResponseError extends Error {}

export interface InvestigationReport {
  context: string;
  failures: Array<{ action: string; count: number; error: string }>;
  causes: Array<{ title: string; status: 'confirmed' | 'hypothesis'; bugEvidence: string; codeEvidence: string; azureEvidence: string; fix: string }>;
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
  const details = [
    `## Contexte\n\n${r(result.context)}`,
    `## Échecs observés\n\n${failures}`,
    `## Causes\n\n${causes}`,
    `## Décisions à prendre\n\n${list(result.decisions.map(r), 'Aucune décision externe identifiée.')}`,
    `## Non vérifié\n\n${list(result.unverified.map(r), 'Aucun point signalé.')}`,
    `## Prochaines étapes\n\n${list(result.nextSteps.map(r), 'Aucune.')}`,
    `## Limites de l’investigation\n\n${r(result.limitations)}`,
  ].join('\n\n');
  return { summary: r(result.summary), details };
}

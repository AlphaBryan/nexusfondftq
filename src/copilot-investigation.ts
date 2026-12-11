import { z } from 'zod';

export const INVESTIGATION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    context: { type: 'string' },
    failures: {
      type: 'array',
      items: {
        type: 'object',
        properties: { action: { type: 'string' }, count: { type: 'integer' }, error: { type: 'string' } },
        required: ['action', 'count', 'error'], additionalProperties: false,
      },
    },
    rootCauses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          status: { type: 'string', enum: ['confirmed', 'hypothesis'] },
          bugEvidence: { type: 'string' },
          codeEvidence: { type: 'string' },
          azureEvidence: { type: 'string' },
          fix: { type: 'string' },
        },
        required: ['title', 'status', 'bugEvidence', 'codeEvidence', 'azureEvidence', 'fix'], additionalProperties: false,
      },
    },
    decisions: { type: 'array', items: { type: 'string' } },
    unverified: { type: 'array', items: { type: 'string' } },
    nextSteps: { type: 'array', items: { type: 'string' } },
    limitations: { type: 'string' },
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

export interface CopilotInvestigation {
  summary: string;
  causeCount: number;
  confirmedCount: number;
  failureCount: number;
  repository: { name: string; project: string };
  clonePath: string;
  head: string;
  detailsHtml: string;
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

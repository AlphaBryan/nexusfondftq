import { z } from 'zod';

export const VERIFICATION_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    confirmed: { type: 'array', items: { type: 'string' } },
    denied: { type: 'array', items: { type: 'string' } },
    untestable: { type: 'array', items: { type: 'string' } },
    limitations: { type: 'string' },
  },
  required: ['summary', 'confirmed', 'denied', 'untestable', 'limitations'],
  additionalProperties: false,
};

const deploymentEvidenceItem = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['confirmed', 'unknown', 'contradicted'] },
    details: { type: 'string' },
  },
  required: ['status', 'details'],
  additionalProperties: false,
};

export const DEPLOYMENT_RESPONSE_SCHEMA = {
  ...VERIFICATION_RESPONSE_SCHEMA,
  properties: {
    ...VERIFICATION_RESPONSE_SCHEMA.properties,
    verdict: { type: 'string', enum: ['deployed', 'not_deployed', 'unknown'] },
    deploymentEvidence: {
      type: 'object',
      properties: {
        change: deploymentEvidenceItem,
        build: deploymentEvidenceItem,
        deployment: deploymentEvidenceItem,
        active: deploymentEvidenceItem,
      },
      required: ['change', 'build', 'deployment', 'active'],
      additionalProperties: false,
    },
  },
  required: [...VERIFICATION_RESPONSE_SCHEMA.required, 'verdict', 'deploymentEvidence'],
};

const text = z.string().trim().min(1);
const schema = z.object({
  summary: text,
  confirmed: z.array(text),
  denied: z.array(text),
  untestable: z.array(text),
  limitations: text,
}).strict();
const evidenceItem = z.object({
  status: z.enum(['confirmed', 'unknown', 'contradicted']),
  details: text,
}).strict();
const deploymentSchema = schema.extend({
  verdict: z.enum(['deployed', 'not_deployed', 'unknown']),
  deploymentEvidence: z.object({
    change: evidenceItem,
    build: evidenceItem,
    deployment: evidenceItem,
    active: evidenceItem,
  }).strict(),
});

export class DeploymentVerificationResponseError extends Error {}

export type DeploymentVerdict = 'deployed' | 'not_deployed' | 'unknown';

export interface CopilotVerification {
  summary: string;
  confirmedCount: number;
  deniedCount: number;
  untestableCount: number;
  detailsHtml: string;
}

export function parseCopilotVerification(output: string) {
  let json: unknown;
  try { json = JSON.parse(output); }
  catch (error) { throw new Error('Réponse de vérification active invalide : format JSON attendu.', { cause: error }); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Error('Réponse de vérification active invalide : synthèse et listes de résultats attendues.');
  return parsed.data;
}

export function parseDeploymentVerification(output: string) {
  let json: unknown;
  try { json = JSON.parse(output); }
  catch (error) { throw new DeploymentVerificationResponseError('Réponse de déploiement invalide : format JSON attendu.', { cause: error }); }
  const parsed = deploymentSchema.safeParse(json);
  if (!parsed.success) throw new DeploymentVerificationResponseError('Réponse de déploiement invalide : verdict et preuves attendus.');
  return parsed.data;
}

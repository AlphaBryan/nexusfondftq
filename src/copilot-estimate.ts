import { z } from 'zod';

const labels = ['Développement', 'Tests', 'Validation'] as const;

export const ESTIMATE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    canEstimate: { type: 'boolean' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', enum: [...labels] },
          minimumHours: { type: 'number' },
          maximumHours: { type: 'number' },
        },
        required: ['label', 'minimumHours', 'maximumHours'],
        additionalProperties: false,
      },
    },
    details: { type: 'string' },
  },
  required: ['canEstimate', 'steps', 'details'],
  additionalProperties: false,
};

const schema = z.object({
  canEstimate: z.boolean(),
  steps: z.array(z.object({
    label: z.enum(labels),
    minimumHours: z.number().finite().nonnegative(),
    maximumHours: z.number().finite().nonnegative(),
  }).strict().refine((step) => step.minimumHours <= step.maximumHours)),
  details: z.string().trim().min(1),
}).strict().refine((value) => value.canEstimate
  ? value.steps.length === labels.length && new Set(value.steps.map((step) => step.label)).size === labels.length
  : value.steps.length === 0);

export interface CopilotEstimate {
  canEstimate: boolean;
  steps: Array<{ label: string; minimumHours: number; maximumHours: number }>;
  totalMinimumHours: number;
  totalMaximumHours: number;
  detailsHtml: string;
}

export class CopilotEstimateResponseError extends Error {}

export function parseCopilotEstimate(output: string) {
  let json: unknown;
  try { json = JSON.parse(output); }
  catch (error) { throw new CopilotEstimateResponseError('Réponse d’estimation invalide : format JSON attendu.', { cause: error }); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const emptyDetails = parsed.error.issues.some((issue) => issue.path.length === 1 && issue.path[0] === 'details' && issue.code === 'too_small');
    throw new CopilotEstimateResponseError(emptyDetails
      ? 'Réponse d’estimation invalide : Copilot n’a pas fourni d’explications.'
      : 'Réponse d’estimation invalide : les étapes, fourchettes et explications doivent être cohérentes.');
  }
  const estimate = parsed.data;
  const steps = labels.flatMap((label) => estimate.steps.filter((step) => step.label === label));
  const totalMinimumHours = steps.reduce((sum, step) => sum + step.minimumHours, 0);
  const totalMaximumHours = steps.reduce((sum, step) => sum + step.maximumHours, 0);
  if (!Number.isFinite(totalMinimumHours) || !Number.isFinite(totalMaximumHours)) {
    throw new CopilotEstimateResponseError('Réponse d’estimation invalide : total d’heures trop élevé.');
  }
  return { ...estimate, steps, totalMinimumHours, totalMaximumHours };
}

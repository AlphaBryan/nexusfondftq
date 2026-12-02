import { z } from 'zod';

export const REVIEW_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    inconsistencies: { type: 'array', items: { type: 'string' } },
    gaps: { type: 'array', items: { type: 'string' } },
    questions: { type: 'array', items: { type: 'string' } },
    limitations: { type: 'string' },
  },
  required: ['summary', 'inconsistencies', 'gaps', 'questions', 'limitations'],
  additionalProperties: false,
};

const text = z.string().trim().min(1);
const schema = z.object({
  summary: text,
  inconsistencies: z.array(text),
  gaps: z.array(text),
  questions: z.array(text),
  limitations: text,
}).strict();

export interface CopilotReview {
  summary: string;
  inconsistencyCount: number;
  gapCount: number;
  bugCount: null;
  detailsHtml: string;
}

export function parseCopilotReview(output: string) {
  let json: unknown;
  try { json = JSON.parse(output); }
  catch (error) { throw new Error('Réponse de relecture invalide : format JSON attendu.', { cause: error }); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new Error('Réponse de relecture invalide : synthèse, listes de remarques et limites attendues.');
  return parsed.data;
}

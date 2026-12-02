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

const text = z.string().trim().min(1);
const schema = z.object({
  summary: text,
  confirmed: z.array(text),
  denied: z.array(text),
  untestable: z.array(text),
  limitations: text,
}).strict();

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

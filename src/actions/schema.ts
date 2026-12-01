import { z } from 'zod';

/**
 * Forme `kind(argument)` documentee par `copilot help permissions`.
 * On rejette explicitement tout ce qui ressemble a un flag top-level
 * (--allow-all, --yolo...) : un ToolSpec est une VALEUR passee a
 * --allow-tool/--deny-tool, jamais un flag en soi.
 */
export const ToolSpecSchema = z
  .string()
  .min(1)
  .regex(/^[a-zA-Z][a-zA-Z0-9_.-]*(\([^()]*\))?$/, 'forme attendue: kind ou kind(argument)')
  .refine((spec) => !/allow-all|--yolo|^-/.test(spec), {
    message: 'un ToolSpec ne peut jamais referencer allow-all/yolo ou un flag top-level',
  });

export const StackIdSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'id de stack attendu en kebab-case (ex: npm, dotnet)');

export const StackDefSchema = z.object({
  markers: z.array(z.string().min(1)).min(1),
});

export const ModelSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9][a-z0-9.-]*$/i, 'nom de modele invalide');

export const FormFieldDefSchema = z.object({
  name: z.enum(['ticket', 'description', 'context']),
  label: z.string().min(1),
  required: z.boolean(),
  multiline: z.boolean().optional(),
});

export const StackOverrideSchema = z.object({
  allowTools: z.array(ToolSpecSchema).optional(),
  denyTools: z.array(ToolSpecSchema).optional(),
});

export const ActionSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9-]*$/, 'id action attendu en kebab-case'),
  label: z.string().min(1),
  description: z.string().min(1),
  agent: z.string().min(1),
  model: ModelSchema.optional(),
  modes: z.array(z.enum(['local', 'cloud'])).min(1),
  fields: z.array(FormFieldDefSchema).default([]),
  prompt: z.string().min(1),
  allowTools: z.array(ToolSpecSchema).default([]),
  denyTools: z.array(ToolSpecSchema).default([]),
  stackOverrides: z.record(StackIdSchema, StackOverrideSchema).default({}),
  destructive: z.boolean().default(false),
});

export const ActionsFileSchema = z.object({
  stacks: z.record(StackIdSchema, StackDefSchema).default({}),
  actions: z.array(ActionSchema).min(1),
});

export type ActionsFileInput = z.infer<typeof ActionsFileSchema>;

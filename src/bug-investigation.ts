import { defineTool } from '@microsoft/copilot-sdk';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { analysisText } from './azure-analysis.js';
import { AZURE_ORGANIZATION, createAzureClient } from './azure-client.js';
import { runAzure, type AzureCommand } from './azure-function-deployment.js';
import type { AzurePortalCliAccess } from './azure-portal.js';
import { listSnapshot, readWorktreeFile, type ImplementationRepository } from './implementation-repository.js';

export { isInvestigableType } from '../public/work-items.js';

const MAX_IMAGES = 12;
const MAX_FIELD_LENGTH = 20_000;
const MAX_COMMENTS = 50;
const FIELDS = [
  ['Microsoft.VSTS.TCM.ReproSteps', 'Étapes de reproduction'],
  ['System.Description', 'Description'],
  ['Microsoft.VSTS.TCM.SystemInfo', 'Informations système'],
  ['Microsoft.VSTS.Common.AcceptanceCriteria', 'Critères d’acceptation'],
  ['Custom.Besoindaffaires', 'Besoin d’affaires'],
  ['AgileFonds.Notes', 'Notes'],
  ['Microsoft.VSTS.Common.Resolution', 'Résolution'],
] as const;
const META = [
  ['System.WorkItemType', 'Type'], ['System.State', 'État'], ['System.AreaPath', 'Zone'],
  ['System.IterationPath', 'Itération'], ['Microsoft.VSTS.Common.Severity', 'Gravité'],
  ['Microsoft.VSTS.Common.Priority', 'Priorité'], ['Microsoft.VSTS.Build.FoundIn', 'Trouvé dans'],
  ['System.Tags', 'Étiquettes'], ['System.CreatedDate', 'Créé le'], ['System.ChangedDate', 'Modifié le'],
] as const;
const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const IMG = /<img\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\1[^>]*>/gi;

export interface BugReport {
  id: number;
  title: string;
  url: string;
  project: string;
  meta: Record<string, string>;
  fields: Array<{ name: string; text: string }>;
  comments: Array<{ date: string; text: string }>;
  relations: Array<{ type: string; url: string; name?: string }>;
  images: Array<{ label: string; file?: string; status: 'available' | 'excluded' | 'unavailable'; detail?: string }>;
  warnings: string[];
}

export interface BugReportOptions {
  authorization: () => Promise<string>;
  getImage: (url: string) => Promise<{ bytes: Buffer; contentType: string }>;
  evidenceDirectory: string;
  includeImages: boolean;
  request?: typeof fetch;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function textWithImages(html: string, base: string, images: string[]): string {
  const marked = html.replace(IMG, (_match, _quote, source: string) => {
    let url: string;
    try { url = new URL(source.replace(/&amp;/g, '&'), base).href; }
    catch { return ' [image illisible] '; }
    let index = images.indexOf(url);
    if (index < 0) { images.push(url); index = images.length - 1; }
    return ` [capture ${index + 1}] `;
  });
  const text = analysisText(marked);
  return text.length > MAX_FIELD_LENGTH ? `${text.slice(0, MAX_FIELD_LENGTH)} […tronqué]` : text;
}

const itemSchema = z.object({
  id: z.number().int().positive(),
  fields: z.object({ 'System.Title': z.string(), 'System.TeamProject': z.string() }).catchall(z.unknown()),
  relations: z.array(z.object({
    rel: z.string(), url: z.string(), attributes: z.object({ name: z.string().optional() }).passthrough().optional(),
  })).default([]),
});
const commentsSchema = z.object({
  comments: z.array(z.object({ text: z.string().nullable().optional(), createdDate: z.string().optional(), isDeleted: z.boolean().optional() })),
});

/**
 * Charge le ticket tel que l'investigation doit le lire : champs du bug (dont
 * les étapes de reproduction), commentaires, liens et captures. Les captures
 * sont téléchargées depuis Azure DevOps dans un dossier privé local ; elles ne
 * transitent par aucun autre service. Les auteurs des commentaires sont omis.
 */
export async function loadBugReport(id: number, options: BugReportOptions): Promise<BugReport> {
  const { call } = await createAzureClient(options.authorization, options.request);
  const item = (await call(`/_apis/wit/workitems/${id}?$expand=relations&api-version=7.1`, itemSchema)).data;
  const project = item.fields['System.TeamProject'];
  const url = `${AZURE_ORGANIZATION}/${encodeURIComponent(project)}/_workitems/edit/${item.id}`;
  const warnings: string[] = [];
  const imageUrls: string[] = [];
  const meta: Record<string, string> = {};
  for (const [field, label] of META) {
    const value = item.fields[field];
    if (typeof value === 'string' || typeof value === 'number') meta[label] = String(value);
  }
  const fields = FIELDS.flatMap(([field, name]) => {
    const value = item.fields[field];
    if (typeof value !== 'string' || !value.trim()) return [];
    const text = textWithImages(value, url, imageUrls);
    return text ? [{ name, text }] : [];
  });
  let comments: BugReport['comments'] = [];
  try {
    const result = (await call(`/${encodeURIComponent(project)}/_apis/wit/workItems/${item.id}/comments?$top=${MAX_COMMENTS}&api-version=7.1-preview.4`, commentsSchema)).data;
    comments = result.comments.filter((comment) => !comment.isDeleted && comment.text?.trim())
      .map((comment) => ({ date: comment.createdDate ?? '', text: textWithImages(comment.text!, url, imageUrls) }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch (error) { warnings.push(`Commentaires indisponibles : ${message(error)}`); }
  const relations = item.relations.map((relation) => ({
    type: relation.rel, url: relation.url, ...(relation.attributes?.name ? { name: relation.attributes.name } : {}),
  }));
  for (const relation of item.relations) {
    if (relation.rel === 'AttachedFile' && /\.(?:png|jpe?g|gif|webp)$/i.test(relation.attributes?.name ?? '') && !imageUrls.includes(relation.url)) {
      imageUrls.push(relation.url);
    }
  }
  const images: BugReport['images'] = [];
  for (const [index, source] of imageUrls.entries()) {
    const label = `capture ${index + 1}`;
    if (!options.includeImages) { images.push({ label, status: 'excluded', detail: 'Captures exclues par le développeur.' }); continue; }
    if (index >= MAX_IMAGES) { images.push({ label, status: 'unavailable', detail: `Limite de ${MAX_IMAGES} captures atteinte.` }); continue; }
    try {
      const image = await options.getImage(source);
      const file = join(options.evidenceDirectory, `capture-${String(index + 1).padStart(2, '0')}.${IMAGE_TYPES[image.contentType] ?? 'img'}`);
      await writeFile(file, image.bytes, { mode: 0o600, flag: 'wx' });
      images.push({ label, file, status: 'available' });
    } catch (error) {
      images.push({ label, status: 'unavailable', detail: message(error) });
    }
  }
  return { id: item.id, title: item.fields['System.Title'], url, project, meta, fields, comments, relations, images, warnings };
}

export async function createEvidenceDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'nexus-investigation-'));
}

export async function removeEvidenceDirectory(directory: string): Promise<void> {
  await rm(directory, { recursive: true, force: true });
}

/** Dossiers de workflows Logic App (Standard) suivis dans la révision du clone. */
export async function logicAppWorkflows(clone: ImplementationRepository): Promise<string[]> {
  return (await listSnapshot(clone)).filter((file) => /(?:^|\/)[^/]+\/workflow\.json$/i.test(file)).slice(0, 200);
}

const ARM_SITE = /^\/subscriptions\/([0-9a-f-]{36})\/resourceGroups\/[\w.()-]{1,90}\/providers\/Microsoft\.Web\/sites\/[A-Za-z0-9-]{1,60}$/i;
const compareSchema = z.object({
  logicAppId: z.string().regex(ARM_SITE),
  workflow: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
  localPath: z.string().min(1).max(500),
}).strict();

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function flatten(value: Json, path = '', output: Record<string, Json> = {}): Record<string, Json> {
  if (value && typeof value === 'object') {
    const keys = Array.isArray(value) ? value.map((_entry, index) => String(index)) : Object.keys(value).sort();
    if (!keys.length) output[path || '/'] = Array.isArray(value) ? [] : {};
    for (const key of keys) flatten((value as Record<string, Json>)[key]!, `${path}/${key}`, output);
  } else output[path || '/'] = value;
  return output;
}

function preview(value: Json | undefined): string {
  if (value === undefined) return '(absent)';
  const text = JSON.stringify(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * Compare la définition déployée d'un workflow (lecture ARM) au fichier local
 * du clone, clés triées pour éviter les faux écarts d'ordre. Lecture seule.
 */
export async function compareDeployedWorkflow(
  raw: unknown, clonePath: string, azure: AzurePortalCliAccess, signal: AbortSignal, run: AzureCommand = runAzure,
) {
  const input = compareSchema.parse(raw);
  if (!azure.connected) throw new Error(`Session Azure Portal indisponible : ${azure.reason}`);
  const subscription = ARM_SITE.exec(input.logicAppId)![1]!;
  const output = await run(['rest', '--method', 'get', '--subscription', subscription,
    '--url', `https://management.azure.com${input.logicAppId}/workflows/${input.workflow}?api-version=2022-03-01`,
    '--query', 'properties.files."workflow.json"', '--output', 'json', '--only-show-errors'], azure.env, signal);
  signal.throwIfAborted();
  let deployed: Json;
  try { deployed = JSON.parse(output || 'null') as Json; }
  catch { throw new Error('Azure ARM : définition déployée illisible.'); }
  if (!deployed || typeof deployed !== 'object') {
    return { workflow: input.workflow, identical: null, limitation: 'Définition déployée absente de la réponse ARM.' };
  }
  let local: Json;
  try { local = JSON.parse((await readWorktreeFile(clonePath, input.localPath)).replace(/^\uFEFF/, '')) as Json; }
  catch (error) { throw new Error(`Fichier local illisible (${input.localPath}) : ${message(error)}`); }
  const a = flatten(deployed);
  const b = flatten(local);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
    .filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
  return {
    workflow: input.workflow, localPath: input.localPath, identical: keys.length === 0, differenceCount: keys.length,
    differences: keys.slice(0, 100).map((key) => ({ path: key, deployed: preview(a[key]), local: preview(b[key]) })),
    ...(keys.length > 100 ? { limitation: 'Seuls les 100 premiers écarts sont listés.' } : {}),
  };
}

export function compareWorkflowTool(clonePath: string, azure: AzurePortalCliAccess, signal: AbortSignal) {
  return defineTool('compare_logic_app_workflow', {
    description: 'Comparer en lecture seule la définition déployée d’un workflow Logic App Standard avec son workflow.json dans le clone local (clés triées). Utilise la session Azure Portal du hub ; ne modifie rien.',
    parameters: {
      type: 'object',
      properties: {
        logicAppId: { type: 'string', description: 'ID ARM exact de la Logic App : /subscriptions/<id>/resourceGroups/<rg>/providers/Microsoft.Web/sites/<nom>.' },
        workflow: { type: 'string', description: 'Nom exact du workflow.' },
        localPath: { type: 'string', description: 'Chemin relatif du workflow.json dans le clone, par exemple Source/MonWorkflow/workflow.json.' },
      },
      required: ['logicAppId', 'workflow', 'localPath'], additionalProperties: false,
    },
    skipPermission: true,
    handler: (input) => compareDeployedWorkflow(input, clonePath, azure, signal),
  });
}

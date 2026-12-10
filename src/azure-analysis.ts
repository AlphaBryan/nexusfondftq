import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { marked } from 'marked';
import { z } from 'zod';
import { AZURE_ORGANIZATION, createAzureClient } from './azure-client.js';
import { azureConnection } from './azure-connection.js';
import { stripAzureOrganizationPath } from './config.js';

const MAX_SOURCES = 8;
const MAX_DEPTH = 2;
const MAX_WIKIS = 6;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const fields = [
  ['System.Description', 'Description'],
  ['Custom.Besoindaffaires', 'Besoin d’affaires'],
  ['AgileFonds.Notes', 'Notes'],
  ['Microsoft.VSTS.Common.AcceptanceCriteria', 'Critères d’acceptation'],
] as const;
const itemSchema = z.object({
  id: z.number().int().positive(),
  fields: z.object({ 'System.Title': z.string(), 'System.TeamProject': z.string() }).catchall(z.unknown()),
  relations: z.array(z.object({ rel: z.string(), url: z.string() })).default([]),
});
const pageSchema = z.object({ id: z.number(), path: z.string(), content: z.string(), remoteUrl: z.string().optional() });
const wikiSchema = z.object({
  repositoryId: z.string().uuid(),
  projectId: z.string().uuid(),
  versions: z.array(z.object({ version: z.string() })).optional(),
});
const supportedRelations: Record<string, string> = {
  'System.LinkTypes.Related': 'Élément lié',
  'System.LinkTypes.Dependency-Reverse': 'Prédécesseur',
  'System.LinkTypes.Hierarchy-Reverse': 'Parent',
};

interface AnalysisLink { url: string; label: string }
interface AnalysisImage { url: string; alt: string; previewUrl?: string }
interface AnalysisHighlight { text: string; context: string }
export interface AnalysisSection {
  name: string;
  html: string;
  links: AnalysisLink[];
  images: AnalysisImage[];
  highlights: AnalysisHighlight[];
}
interface AnalysisSource {
  id: number;
  title: string;
  url: string;
  via: { from: number; relation: string } | null;
  sections: AnalysisSection[];
}
interface AnalysisWiki {
  url: string;
  path: string;
  content: string;
  html: string;
  sourceIds: number[];
  images: AnalysisImage[];
  highlights: AnalysisHighlight[];
}
export interface AnalysisContext {
  workItemId: number;
  sources: AnalysisSource[];
  wikis: AnalysisWiki[];
  warnings: string[];
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeUrl(value: string, base: string): URL | undefined {
  if (!value.trim()) return undefined;
  try {
    const url = new URL(value, base);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
}

function azureUrl(value: string): URL | undefined {
  const url = safeUrl(value, AZURE_ORGANIZATION);
  if (!url || url.protocol !== 'https:') return undefined;
  const configured = new URL(AZURE_ORGANIZATION);
  const configuredAccount = configured.hostname === 'dev.azure.com'
    ? configured.pathname.split('/').filter(Boolean)[0]
    : configured.hostname.slice(0, -'.visualstudio.com'.length);
  if (url.origin === 'https://dev.azure.com') {
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0]?.toLowerCase() !== configuredAccount?.toLowerCase()) return undefined;
    const projectPath = `/${segments.slice(1).join('/')}`;
    if (configured.hostname !== 'dev.azure.com') return new URL(`${projectPath}${url.search}`, AZURE_ORGANIZATION);
  }
  if (url.origin !== configured.origin) return undefined;
  const pathname = stripAzureOrganizationPath(url.pathname);
  return pathname === undefined ? undefined : new URL(`${pathname}${url.search}`, configured.origin);
}

function workItemId(value: string): number | undefined {
  const url = azureUrl(value);
  const match = url?.pathname.match(/\/(?:_apis\/wit\/workitems|_workitems\/edit)\/(\d+)\/?$/i);
  const id = match ? Number(match[1]) : undefined;
  return id && Number.isSafeInteger(id) ? id : undefined;
}

interface WikiTarget { project: string; wiki: string; id?: number; path?: string }
function wikiTarget(value: string): WikiTarget | undefined {
  const url = azureUrl(value);
  const match = url?.pathname.match(/^\/([^/]+)\/_wiki\/wikis\/([^/]+)(?:\/(\d+)(?:\/.*)?)?\/?$/i);
  if (!url || !match) return undefined;
  const path = url.searchParams.get('pagePath') ?? url.searchParams.get('pagepath') ?? undefined;
  if (!match[3] && !path) return undefined;
  return { project: match[1]!, wiki: match[2]!, ...(match[3] ? { id: Number(match[3]) } : { path }) };
}

function imagePath(value: string): string | undefined {
  const url = azureUrl(value);
  if (!url) return undefined;
  const attachment = /^\/(?:[^/]+\/)?_apis\/wit\/attachments\/[0-9a-f-]{36}$/i.test(url.pathname);
  const gitPath = url.searchParams.get('path');
  const git = /^\/[0-9a-f-]{36}\/_apis\/git\/repositories\/[0-9a-f-]{36}\/items$/i.test(url.pathname)
    && gitPath?.startsWith('/.attachments/') && !gitPath.includes('\\')
    && !gitPath.split('/').some((part) => part === '..' || part === '.');
  if (!attachment && !git) return undefined;
  return `${url.pathname}${url.search}`;
}

function previewUrl(url: string): string | undefined {
  return imagePath(url) ? `/api/azure-devops/analysis/image?url=${encodeURIComponent(url)}` : undefined;
}

const blocks = new Set(['p', 'div', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function text(node: DefaultTreeAdapterMap['node']): string {
  if ('value' in node) return node.value;
  if ('tagName' in node && ['script', 'style', 'template'].includes(node.tagName)) return '';
  if ('tagName' in node && node.tagName === 'br') return ' ';
  const content = 'childNodes' in node ? node.childNodes.map(text).join('') : '';
  return 'tagName' in node && (blocks.has(node.tagName) || ['td', 'th'].includes(node.tagName)) ? `${content} ` : content;
}

export function analysisText(html: string): string {
  return text(parseFragment(html)).replace(/\s+/g, ' ').trim();
}

export function htmlInfo(html: string, base: string): Pick<AnalysisSection, 'links' | 'images' | 'highlights'> {
  const fragment = parseFragment(html);
  const links = new Map<string, AnalysisLink>();
  const images: AnalysisImage[] = [];
  const highlights: AnalysisHighlight[] = [];
  const normalizedText = (node: DefaultTreeAdapterMap['node']) => text(node).replace(/\s+/g, ' ').trim();
  function visit(node: DefaultTreeAdapterMap['node'], ancestors: DefaultTreeAdapterMap['element'][] = []) {
    if ('tagName' in node) {
      if (['script', 'style', 'template'].includes(node.tagName)) return;
      const attr = (name: string) => node.attrs.find((attribute) => attribute.name === name)?.value;
      if (node.tagName === 'a') {
        const url = safeUrl(attr('href') ?? '', base);
        if (url) links.set(url.href, { url: url.href, label: text(node).trim() || url.href });
      } else if (node.tagName === 'img') {
        const url = safeUrl(attr('src') ?? '', base);
        if (url) images.push({ url: url.href, alt: attr('alt') ?? '', previewUrl: previewUrl(url.href) });
      } else if (node.tagName === 'mark' && !ancestors.some((ancestor) => ancestor.tagName === 'mark')) {
        const markedText = normalizedText(node);
        if (markedText) {
          const nearest = [...ancestors].reverse();
          const row = nearest.find((ancestor) => ancestor.tagName === 'tr');
          const block = row ?? nearest.find((ancestor) => blocks.has(ancestor.tagName));
          const context = row
            ? row.childNodes.filter((child) => 'tagName' in child && ['td', 'th'].includes(child.tagName)).map(normalizedText).join(' | ')
            : normalizedText(block ?? node);
          highlights.push({ text: markedText, context });
        }
      }
      ancestors = [...ancestors, node];
    }
    if ('childNodes' in node) node.childNodes.forEach((child) => visit(child, ancestors));
  }
  visit(fragment);
  return { links: [...links.values()], images, highlights };
}

export class AzureAnalysis {
  constructor(
    private readonly authorization: () => Promise<string> = () => azureConnection.authorization(),
    private readonly request: typeof fetch = fetch,
  ) {}

  async getContext(id: number): Promise<AnalysisContext> {
    const { call } = await createAzureClient(this.authorization, this.request);
    const context: AnalysisContext = { workItemId: id, sources: [], wikis: [], warnings: [] };
    const queue: Array<{ id: number; depth: number; via: AnalysisSource['via'] }> = [{ id, depth: 0, via: null }];
    const visited = new Set<number>([id]);
    const wikiLinks = new Map<string, { url: string; target: WikiTarget; sourceIds: number[] }>();
    while (queue.length && context.sources.length < MAX_SOURCES) {
      const next = queue.shift()!;
      let item: z.infer<typeof itemSchema>;
      try {
        item = (await call(`/_apis/wit/workitems/${next.id}?$expand=relations&api-version=7.1`, itemSchema)).data;
      } catch (error) {
        if (!next.via) throw error;
        context.warnings.push(`#${next.id} : ${message(error)}`);
        continue;
      }
      const url = `${AZURE_ORGANIZATION}/${encodeURIComponent(item.fields['System.TeamProject'])}/_workitems/edit/${item.id}`;
      const sections = fields.flatMap(([field, name]) => {
        const html = item.fields[field];
        if (typeof html !== 'string' || !html.trim()) return [];
        const info = htmlInfo(html, url);
        return analysisText(html) || info.links.length || info.images.length ? [{ name, html, ...info }] : [];
      });
      context.sources.push({ id: item.id, title: item.fields['System.Title'], url, via: next.via, sections });
      const allLinks = [...sections.flatMap((section) => section.links), ...item.relations
        .filter((relation) => relation.rel === 'Hyperlink').map((relation) => ({ url: relation.url, label: '' }))];
      let hasWiki = false;
      for (const link of allLinks) {
        const target = wikiTarget(link.url);
        if (!target) continue;
        hasWiki = true;
        const key = `${target.project.toLowerCase()}/${target.wiki.toLowerCase()}/${target.id ?? target.path}`;
        const existing = wikiLinks.get(key);
        if (existing) { if (!existing.sourceIds.includes(item.id)) existing.sourceIds.push(item.id); }
        else wikiLinks.set(key, { url: link.url, target, sourceIds: [item.id] });
      }
      if (hasWiki) continue;
      const candidates = [
        ...item.relations.flatMap((relation) => {
          const targetId = supportedRelations[relation.rel] ? workItemId(relation.url) : undefined;
          return targetId ? [{ id: targetId, relation: supportedRelations[relation.rel]! }] : [];
        }),
        ...allLinks.flatMap((link) => {
          const targetId = workItemId(link.url);
          return targetId ? [{ id: targetId, relation: 'Référence dans la description' }] : [];
        }),
      ];
      for (const candidate of candidates) {
        if (visited.has(candidate.id)) continue;
        if (next.depth >= MAX_DEPTH || visited.size >= MAX_SOURCES) {
          context.warnings.push('Recherche des tâches liées limitée à 8 éléments et 2 niveaux. Consulte les liens Azure pour poursuivre.');
          break;
        }
        visited.add(candidate.id);
        queue.push({ id: candidate.id, depth: next.depth + 1, via: { from: item.id, relation: candidate.relation } });
      }
    }
    if (wikiLinks.size > MAX_WIKIS) context.warnings.push('Seules les 6 premières pages wiki sont chargées.');
    for (const link of [...wikiLinks.values()].slice(0, MAX_WIKIS)) {
      const base = `/${link.target.project}/_apis/wiki/wikis/${link.target.wiki}`;
      try {
        const query = new URLSearchParams({ includeContent: 'true', 'api-version': '7.1' });
        if (link.target.path) query.set('path', link.target.path);
        const page = (await call(`${base}/pages${link.target.id ? `/${link.target.id}` : ''}?${query}`, pageSchema)).data;
        const html = await marked.parse(page.content);
        const info = htmlInfo(html, link.url);
        // Wiki images use Git attachment paths rather than public image URLs.
        const relativeImages = info.images.filter((image) => {
          const url = azureUrl(image.url);
          return url?.pathname.startsWith('/.attachments/') ?? false;
        });
        if (relativeImages.length) {
          try {
            const wiki = (await call(`${base}?api-version=7.1`, wikiSchema)).data;
            for (const image of relativeImages) {
              const params = new URLSearchParams({
                path: decodeURIComponent(new URL(image.url).pathname), 'api-version': '7.1',
              });
              if (wiki.versions?.[0]) {
                params.set('versionDescriptor.version', wiki.versions[0].version);
                params.set('versionDescriptor.versionType', 'branch');
              }
              image.previewUrl = previewUrl(`${AZURE_ORGANIZATION}/${wiki.projectId}/_apis/git/repositories/${wiki.repositoryId}/items?${params}`);
            }
          } catch (error) {
            context.warnings.push(`Images du wiki ${page.path} : ${message(error)}`);
          }
        }
        context.wikis.push({
          url: link.url, path: page.path, content: page.content, html, sourceIds: link.sourceIds,
          images: info.images, highlights: info.highlights,
        });
      } catch (error) {
        context.warnings.push(`Wiki ${link.url} : ${message(error)}`);
      }
    }
    context.warnings = [...new Set(context.warnings)];
    return context;
  }

  async getImage(url: string): Promise<{ bytes: Buffer; contentType: string }> {
    const path = imagePath(url);
    if (!path) throw new Error('Seules les images jointes Azure DevOps de cette organisation sont autorisées.');
    const client = await createAzureClient(this.authorization, this.request);
    const response = await client.response(path, 'application/octet-stream');
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim();
    if (!contentType || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(contentType)) {
      throw new Error('Format d’image non pris en charge (PNG, JPEG, GIF ou WebP requis).');
    }
    if (!response.body) throw new Error('Azure DevOps a renvoyé une image vide.');
    const chunks: Uint8Array[] = [];
    let length = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > MAX_IMAGE_BYTES) throw new Error('Image trop volumineuse (maximum 10 Mo).');
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    if (!length) throw new Error('Azure DevOps a renvoyé une image vide.');
    return { bytes: Buffer.concat(chunks), contentType };
  }
}

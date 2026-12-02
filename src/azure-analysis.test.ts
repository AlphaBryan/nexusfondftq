import { describe, expect, it, vi } from 'vitest';
import { AzureAnalysis } from './azure-analysis.js';

const origin = 'https://fstq.visualstudio.com';
const wikiUrl = `${origin}/Analyses/_wiki/wikis/Analyses.wiki/100/Page`;
const imageUrl = `${origin}/_apis/wit/attachments/11111111-1111-1111-1111-111111111111?fileName=image.png`;
const projectId = '22222222-2222-2222-2222-222222222222';
const repositoryId = '33333333-3333-3333-3333-333333333333';
const json = (body: object) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
const item = (id: number, fields: Record<string, string> = {}, relations: Array<{ rel: string; url: string }> = []) => ({
  id, fields: { 'System.Title': `Tâche ${id}`, 'System.TeamProject': 'Projet', ...fields }, relations,
});
const service = (request: typeof fetch) => new AzureAnalysis(async () => 'Bearer test', request);

describe('contexte d’analyse Azure', () => {
  it.each(['', '   ', '<div><p><br></p></div>', '<p>&nbsp; &#160;</p>', '<!-- Notes --><style>p { color: red; }</style>'])(
    'omet les notes sans contenu visible même si le champ contient du HTML : %s', async (notes) => {
      const request: typeof fetch = async () => json(item(1, {
        'System.Description': '<p>Description utile.</p>', 'AgileFonds.Notes': notes,
      }));
      const context = await service(request).getContext(1);
      expect(context.sources[0]?.sections.map((section) => section.name)).toEqual(['Description']);
    },
  );

  it.each([
    '<p>Notes utiles.</p>',
    `<img src="${imageUrl}" alt="Capture">`,
    '<a href="https://example.invalid/document"></a>',
  ])('conserve les notes contenant du texte, une image ou un lien : %s', async (notes) => {
    const request: typeof fetch = async () => json(item(1, { 'AgileFonds.Notes': notes }));
    const context = await service(request).getContext(1);
    expect(context.sources[0]?.sections).toEqual([expect.objectContaining({ name: 'Notes', html: notes })]);
  });

  it('extrait les passages mark avec leur contexte sans perdre les balises ni la provenance', async () => {
    const markdown = '# Changements\n\n<table><tr><td>Type de document</td><td><mark>Réimmatriculation – <strong>Fiduciaire</strong> cessionnaire</mark></td><td>Obligatoire</td></tr></table>\n\n<p>Valider <mark>le format&nbsp;&amp; la date</mark> avant envoi.</p>';
    const request: typeof fetch = async (input) => {
      if (new URL(String(input)).pathname.endsWith('/workitems/1')) return json(item(1, {
        'Custom.Besoindaffaires': `<p>Vérifier <mark>la nouvelle règle</mark>.</p><a href="${wikiUrl}">Analyse</a>`,
      }));
      return json({ id: 100, path: '/Changements', content: markdown });
    };
    const context = await service(request).getContext(1);
    expect(context.sources[0]).toMatchObject({
      id: 1,
      sections: [{ name: 'Besoin d’affaires', highlights: [{ text: 'la nouvelle règle', context: 'Vérifier la nouvelle règle.' }] }],
    });
    expect(context.sources[0]?.sections[0]?.html).toContain('<mark>la nouvelle règle</mark>');
    expect(context.wikis[0]).toMatchObject({
      sourceIds: [1], path: '/Changements', content: markdown,
      highlights: [
        { text: 'Réimmatriculation – Fiduciaire cessionnaire', context: 'Type de document | Réimmatriculation – Fiduciaire cessionnaire | Obligatoire' },
        { text: 'le format & la date', context: 'Valider le format & la date avant envoi.' },
      ],
    });
    expect(context.wikis[0]?.html).toContain('<mark>Réimmatriculation');
  });

  it('ignore les marques vides ou citées en exemple et ne duplique pas les marques imbriquées', async () => {
    const request: typeof fetch = async () => json(item(1, { 'System.Description':
      '<p><mark> </mark>&lt;mark&gt;exemple&lt;/mark&gt;</p><p><mark>Une <mark>règle</mark></mark></p><script><mark>script</mark></script>',
    }));
    const context = await service(request).getContext(1);
    expect(context.sources[0]?.sections[0]?.highlights).toEqual([{ text: 'Une règle', context: 'Une règle' }]);
  });

  it('charge le besoin d’affaires, le wiki, son Markdown et les références d’images avec leur provenance', async () => {
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(origin);
      expect(init?.headers).toHaveProperty('Authorization', 'Bearer test');
      expect(init?.redirect).toBe('error');
      if (url.pathname.endsWith('/workitems/1')) return json(item(1, {
        'Custom.Besoindaffaires': `<p>Besoin <strong>important</strong><img src="${imageUrl}" alt="Capture"></p><a href="${wikiUrl}?x=1&amp;y=2">Analyse</a>`,
      }));
      if (url.pathname.endsWith('/pages/100')) return json({
        id: 100, path: '/Page', content: '# Analyse\n\nDescription.\n\n![Schéma](/.attachments/schema.png)',
      });
      if (url.pathname.endsWith('/wikis/Analyses.wiki')) return json({ projectId, repositoryId, versions: [{ version: 'wikiMaster' }] });
      throw new Error(`Unexpected ${url.pathname}`);
    });
    const context = await service(request).getContext(1);
    expect(context.sources[0]?.sections[0]?.name).toBe('Besoin d’affaires');
    expect(context.sources[0]?.sections[0]?.highlights).toEqual([]);
    expect(context.wikis[0]?.highlights).toEqual([]);
    expect(context.sources[0]?.sections[0]?.links[0]?.url).toBe(`${wikiUrl}?x=1&y=2`);
    expect(context.sources[0]?.sections[0]?.images[0]).toMatchObject({ url: imageUrl, alt: 'Capture' });
    expect(context.sources[0]?.sections[0]?.images[0]?.previewUrl).toContain('/api/azure-devops/analysis/image?url=');
    expect(context.wikis[0]).toMatchObject({ sourceIds: [1], path: '/Page', content: expect.stringContaining('# Analyse'), html: expect.stringContaining('<h1>Analyse</h1>') });
    const preview = new URL(context.wikis[0]!.images[0]!.previewUrl!, 'http://127.0.0.1');
    const image = new URL(preview.searchParams.get('url')!);
    expect(image.pathname).toBe(`/${projectId}/_apis/git/repositories/${repositoryId}/items`);
    expect(image.searchParams.get('path')).toBe('/.attachments/schema.png');
    expect(image.searchParams.get('versionDescriptor.version')).toBe('wikiMaster');
    expect(context.warnings).toEqual([]);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('remonte une tâche liée, évite les cycles et conserve les erreurs partielles', async () => {
    const requested: string[] = [];
    const request: typeof fetch = async (input) => {
      const url = new URL(String(input));
      requested.push(url.pathname);
      if (url.pathname.endsWith('/workitems/1')) return json(item(1, { 'System.Description': '<p>Suite</p>' }, [
        { rel: 'System.LinkTypes.Related', url: `${origin}/_apis/wit/workItems/2` },
        { rel: 'System.LinkTypes.Dependency-Reverse', url: `${origin}/_apis/wit/workItems/3` },
        { rel: 'System.LinkTypes.Hierarchy-Forward', url: `${origin}/_apis/wit/workItems/4` },
      ]));
      if (url.pathname.endsWith('/workitems/2')) return json(item(2, { 'System.Description': `<a href="${wikiUrl}">Analyse initiale</a>` }, [
        { rel: 'System.LinkTypes.Related', url: `${origin}/_apis/wit/workItems/1` },
      ]));
      if (url.pathname.endsWith('/workitems/3')) return new Response(null, { status: 403 });
      if (url.pathname.endsWith('/pages/100')) return json({ id: 100, path: '/Page', content: 'Analyse initiale' });
      throw new Error(`Unexpected ${url.pathname}`);
    };
    const context = await service(request).getContext(1);
    expect(context.sources.map((source) => source.id)).toEqual([1, 2]);
    expect(context.sources[1]?.via).toEqual({ from: 1, relation: 'Élément lié' });
    expect(context.wikis[0]?.sourceIds).toEqual([2]);
    expect(context.warnings).toEqual(['#3 : Azure DevOps : erreur HTTP 403']);
    expect(requested.filter((path) => path.endsWith('/workitems/1'))).toHaveLength(1);
    expect(requested.some((path) => path.endsWith('/workitems/4'))).toBe(false);
  });

  it('accepte les références explicites dans la description et les liens wiki par chemin', async () => {
    const request: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/workitems/1')) return json(item(1, {
        'AgileFonds.Notes': `<a href="${origin}/Projet/_workitems/edit/2">Suite de #2</a>`,
      }));
      if (url.pathname.endsWith('/workitems/2')) return json(item(2, {}, [
        { rel: 'Hyperlink', url: `${origin}/Analyses/_wiki/wikis/Analyses.wiki?pagePath=%2FUne%20page` },
      ]));
      expect(url.searchParams.get('path')).toBe('/Une page');
      return json({ id: 100, path: '/Une page', content: 'Contenu' });
    };
    const context = await service(request).getContext(1);
    expect(context.sources[1]?.via?.relation).toBe('Référence dans la description');
    expect(context.wikis[0]?.path).toBe('/Une page');
  });

  it('ne transmet jamais le jeton aux liens externes et signale un wiki refusé', async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      expect(url.origin).toBe(origin);
      if (url.pathname.endsWith('/workitems/1')) return json(item(1, { 'System.Description':
        `<a href="https://external.example/_wiki/wikis/x/1/Page">Autre wiki</a><a href="${wikiUrl}">Wiki</a><img src="https://external.example/image.png">`,
      }, [{ rel: 'System.LinkTypes.Related', url: 'https://external.example/_apis/wit/workitems/9' }]));
      return new Response(null, { status: 403 });
    });
    const context = await service(request).getContext(1);
    expect(context.wikis).toEqual([]);
    expect(context.sources[0]?.sections[0]?.images[0]?.previewUrl).toBeUndefined();
    expect(context.warnings[0]).toContain('HTTP 403');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('borne la recherche de tâches liées et signale la limite', async () => {
    const request = vi.fn<typeof fetch>(async (input) => {
      const id = Number(new URL(String(input)).pathname.split('/').at(-1));
      return json(item(id, {}, Array.from({ length: 10 }, (_, index) => ({
        rel: 'System.LinkTypes.Related', url: `${origin}/_apis/wit/workitems/${id * 10 + index}`,
      }))));
    });
    const context = await service(request).getContext(1);
    expect(context.sources.length).toBeLessThanOrEqual(8);
    expect(request.mock.calls.length).toBeLessThanOrEqual(8);
    expect(context.warnings[0]).toContain('limitée');
  });

  it('remonte explicitement une erreur sur la tâche demandée', async () => {
    await expect(service(async () => new Response(null, { status: 404 })).getContext(1)).rejects.toThrow('HTTP 404');
  });

  it('ne sert que des images jointes locales et refuse SVG et les fichiers trop grands', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png' } }));
    const analysis = service(request);
    expect(await analysis.getImage(imageUrl)).toMatchObject({ contentType: 'image/png', bytes: Buffer.from([1, 2]) });
    for (const url of [
      'https://external.example/image.png', `${origin}/_apis/projects`,
      'https://fstq.visualstudio.com.evil.example/_apis/wit/attachments/11111111-1111-1111-1111-111111111111',
      `${origin}/${projectId}/_apis/git/repositories/${repositoryId}/items?path=%2F.attachments%2F..%2Fsecret.png`,
    ]) {
      await expect(analysis.getImage(url)).rejects.toThrow('autorisées');
    }
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce(new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }));
    await expect(analysis.getImage(imageUrl)).rejects.toThrow('Format');
    request.mockResolvedValueOnce(new Response(new Uint8Array(10 * 1024 * 1024 + 1), { headers: { 'content-type': 'image/png' } }));
    await expect(analysis.getImage(imageUrl)).rejects.toThrow('volumineuse');
  });
});

import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareDeployedWorkflow, loadBugReport } from './bug-investigation.js';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'nexus-bug-test-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

const json = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const attachment = 'https://fstq.visualstudio.com/Projet/_apis/wit/attachments/11111111-1111-1111-1111-111111111111?fileName=run.png';
const attachedFile = 'https://fstq.visualstudio.com/Projet/_apis/wit/attachments/22222222-2222-2222-2222-222222222222';

function request() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.includes('/comments')) {
      return json({ comments: [
        { text: '<p>Testé en TI à 10 h</p>', createdDate: '2026-12-02T10:00:00Z', createdBy: { displayName: 'Personne Réelle' } },
        { text: 'supprimé', isDeleted: true },
      ] });
    }
    return json({
      id: 42,
      fields: {
        'System.Title': '[LA] Échec du workflow', 'System.TeamProject': 'Projet', 'System.WorkItemType': 'Bug', 'System.State': 'Active',
        'Microsoft.VSTS.TCM.ReproSteps': `<div>Envoyer le payload</div><img src="${attachment.replace('&', '&amp;')}">`,
      },
      relations: [
        { rel: 'AttachedFile', url: attachedFile, attributes: { name: 'erreur.PNG' } },
        { rel: 'ArtifactLink', url: 'vstfs:///Git/Commit/abc', attributes: { name: 'Fixed in Commit' } },
      ],
    });
  });
}

describe('rapport de bug', () => {
  it('lit les étapes de reproduction, les commentaires sans auteur et enregistre les captures en local', async () => {
    const getImage = vi.fn(async (_url: string) => ({ bytes: Buffer.from('png'), contentType: 'image/png' }));
    const report = await loadBugReport(42, { authorization: async () => 'Bearer t', request: request(), getImage, evidenceDirectory: directory, includeImages: true });
    expect(report.fields).toEqual([{ name: 'Étapes de reproduction', text: 'Envoyer le payload [capture 1]' }]);
    expect(report.meta).toMatchObject({ Type: 'Bug', État: 'Active' });
    expect(report.comments).toEqual([{ date: '2026-12-02T10:00:00Z', text: 'Testé en TI à 10 h' }]);
    expect(JSON.stringify(report)).not.toContain('Personne Réelle');
    expect(getImage.mock.calls.map(([url]) => url)).toEqual([attachment, attachedFile]);
    expect(report.images.map((image) => image.status)).toEqual(['available', 'available']);
    expect((await readdir(directory)).sort()).toEqual(['capture-01.png', 'capture-02.png']);
    expect(report.relations).toContainEqual({ type: 'ArtifactLink', url: 'vstfs:///Git/Commit/abc', name: 'Fixed in Commit' });
  });

  it('n’enregistre aucune capture si le développeur les exclut', async () => {
    const getImage = vi.fn();
    const report = await loadBugReport(42, { authorization: async () => 'Bearer t', request: request(), getImage, evidenceDirectory: directory, includeImages: false });
    expect(getImage).not.toHaveBeenCalled();
    expect(report.images.every((image) => image.status === 'excluded')).toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });
});

describe('comparaison du workflow déployé', () => {
  const azure = { connected: true as const, env: { AZURE_CONFIG_DIR: 'x' }, account: 'a', subscriptionId: 's', subscriptionName: 'n' };
  const id = '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-la/providers/Microsoft.Web/sites/la-demo';

  it('ignore l’ordre des clés, lit en GET et signale les écarts réels', async () => {
    await mkdir(join(directory, 'Source', 'Wf'), { recursive: true });
    await writeFile(join(directory, 'Source', 'Wf', 'workflow.json'), '\uFEFF{"kind":"Stateful","definition":{"b":1,"a":"x"}}');
    const run = vi.fn(async (_args: string[]) => JSON.stringify({ definition: { a: 'x', b: 1 }, kind: 'Stateful' }));
    const same = await compareDeployedWorkflow({ logicAppId: id, workflow: 'Wf', localPath: 'Source/Wf/workflow.json' }, directory, azure, new AbortController().signal, run);
    expect(same).toMatchObject({ identical: true, differenceCount: 0 });
    expect(run.mock.calls[0]![0].slice(0, 5)).toEqual(['rest', '--method', 'get', '--subscription', '00000000-0000-0000-0000-000000000000']);
    run.mockResolvedValueOnce(JSON.stringify({ definition: { a: 'DEV', b: 1 }, kind: 'Stateful' }));
    const changed = await compareDeployedWorkflow({ logicAppId: id, workflow: 'Wf', localPath: 'Source/Wf/workflow.json' }, directory, azure, new AbortController().signal, run);
    expect(changed).toMatchObject({ identical: false, differences: [{ path: '/definition/a', deployed: '"DEV"', local: '"x"' }] });
    await expect(compareDeployedWorkflow({ logicAppId: '/subscriptions/x', workflow: 'Wf', localPath: 'a' }, directory, azure, new AbortController().signal, run)).rejects.toThrow();
  });
});

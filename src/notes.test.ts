import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NoteNotFoundError, NotesStore } from './notes.js';

let directory: string | undefined;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });

describe('NotesStore', () => {
  it('conserve les notes par élément de travail ou PR, les modifie et les supprime', async () => {
    directory = await mkdtemp(join(tmpdir(), 'notes-'));
    const file = join(directory, 'notes.json');
    const store = new NotesStore(file);
    const first = await store.add('workitem', 42, 'Penser au paramètre TI.', '2026-12-10');
    await store.add('workitem', 42, 'Relancer le test.', '2026-12-11');
    await store.add('pullrequest', 42, 'Revoir le commentaire.', '2026-12-11');
    const reloaded = new NotesStore(file);
    expect((await reloaded.list('workitem', 42)).map((note) => note.text)).toEqual(['Penser au paramètre TI.', 'Relancer le test.']);
    expect(await reloaded.counts('workitem')).toEqual({ 42: 2 });
    expect(await reloaded.counts('pullrequest')).toEqual({ 42: 1 });
    expect(await reloaded.edit('workitem', 42, first.id, { text: 'Paramètre ajouté.' })).toMatchObject({ text: 'Paramètre ajouté.', day: '2026-12-10' });
    await reloaded.remove('pullrequest', 42, (await reloaded.list('pullrequest', 42))[0]!.id);
    expect(await reloaded.counts('pullrequest')).toEqual({});
    await expect(reloaded.remove('workitem', 42, 'inconnue')).rejects.toBeInstanceOf(NoteNotFoundError);
  });

  it('refuse d’écraser un fichier de notes illisible', async () => {
    directory = await mkdtemp(join(tmpdir(), 'notes-'));
    const file = join(directory, 'notes.json');
    await writeFile(file, '{oops');
    await expect(new NotesStore(file).add('workitem', 1, 'Texte', '2026-12-11')).rejects.toThrow();
  });
});

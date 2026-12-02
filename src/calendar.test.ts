import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CalendarStore } from './calendar.js';

let dir: string;
let file: string;
let now: Date;
let store: CalendarStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nexus-calendar-test-'));
  file = join(dir, 'calendar.json');
  now = new Date(2026, 11, 30, 12);
  store = new CalendarStore(file, () => now);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('calendrier local', () => {
  it('conserve les entrées après redémarrage, les modifie et les supprime', async () => {
    const manual = await store.save({ date: '2026-12-30', title: '  Réunion  ' });
    const azure = await store.save({
      date: '2026-12-29', title: 'Tâche Azure', hours: 2.5, workItemId: 123,
      url: 'https://fstq.visualstudio.com/Projet/_workitems/edit/123',
    });
    const restarted = new CalendarStore(file, () => now);
    expect((await restarted.list()).entries).toEqual([
      { id: manual.id, date: '2026-12-30', title: 'Réunion' },
      azure,
    ]);
    await restarted.save({ date: '2026-12-28', title: 'Réunion modifiée', hours: 0 }, manual.id);
    await restarted.remove(azure.id);
    expect((await store.list()).entries).toEqual([{ id: manual.id, date: '2026-12-28', title: 'Réunion modifiée', hours: 0 }]);
  });

  it('limite les dates à la semaine précédente et au présent, puis efface les anciennes entrées', async () => {
    expect((await store.list()).range).toEqual({
      start: '2026-12-21', currentWeek: '2026-12-28', end: '2027-01-03', today: '2026-12-30',
    });
    await store.save({ date: '2026-12-21', title: 'Ancienne semaine' });
    await store.save({ date: '2026-12-28', title: 'Cette semaine' });
    for (const date of ['2026-12-20', '2026-12-31', '2026-02-30']) {
      await expect(store.save({ date, title: 'Invalide' })).rejects.toThrow();
    }
    now = new Date(2027, 0, 4, 12);
    expect((await store.list()).entries.map((entry) => entry.title)).toEqual(['Cette semaine']);
    expect(await readFile(file, 'utf8')).not.toContain('Ancienne semaine');
  });

  it('garde toutes les écritures concurrentes entre instances', async () => {
    const other = new CalendarStore(file, () => now);
    await Promise.all(Array.from({ length: 10 }, (_, index) =>
      (index % 2 ? store : other).save({ date: '2026-12-30', title: `Tâche ${index}` })));
    expect((await store.list()).entries).toHaveLength(10);
  });

  it('ajoute les tâches du jour ouvrable une seule fois sans recréer celles supprimées', async () => {
    const item = { title: 'Tâche Azure', workItemId: 123, url: 'https://fstq.visualstudio.com/Projet/_workitems/edit/123' };
    const batch = { date: '2026-12-30', items: [item] };
    expect(await store.sync(batch)).toBe(1);
    const [entry] = (await store.list()).entries;
    expect(entry).toMatchObject({ date: batch.date, ...item });
    expect(await store.sync(batch)).toBe(0);
    await store.remove(entry!.id);
    expect(await new CalendarStore(file, () => now).sync(batch)).toBe(0);
    expect((await store.list()).entries).toEqual([]);
    await expect(store.sync({ ...batch, date: '2026-12-29' })).rejects.toThrow('jour ouvrable actuel');
    now = new Date(2027, 0, 2, 12);
    await expect(store.sync({ ...batch, date: '2027-01-02' })).rejects.toThrow('jour ouvrable actuel');
  });

  it('ajoute les nouvelles tâches en évitant les doublons manuels et les synchronisations simultanées', async () => {
    const first = { title: 'Première', workItemId: 123, url: 'https://fstq.visualstudio.com/Projet/_workitems/edit/123' };
    const second = { title: 'Deuxième', workItemId: 124, url: 'https://fstq.visualstudio.com/Projet/_workitems/edit/124' };
    await store.save({ ...first, date: '2026-12-30', hours: 2 });
    const other = new CalendarStore(file, () => now);
    const batch = { date: '2026-12-30', items: [first, second] };
    expect((await Promise.all([store.sync(batch), other.sync(batch)])).sort()).toEqual([0, 1]);
    expect((await store.list()).entries).toHaveLength(2);
    expect((await store.list()).entries.find((entry) => entry.workItemId === 123)?.hours).toBe(2);
  });

  it('signale les données invalides et les erreurs sans écraser le fichier', async () => {
    await expect(store.save({ date: '2026-12-30', title: 'Test', hours: -1 })).rejects.toThrow();
    await expect(store.save({ date: '2026-12-30', title: 'Test', url: 'pas une URL', workItemId: 1 })).rejects.toThrow();
    await expect(store.save({ date: '2026-12-30', title: 'Test' }, 'absent')).rejects.toThrow('introuvable');
    await writeFile(file, 'données invalides');
    await expect(store.list()).rejects.toThrow('invalide');
    await expect(store.save({ date: '2026-12-30', title: 'Test' })).rejects.toThrow('invalide');
    expect(await readFile(file, 'utf8')).toBe('données invalides');
  });
});

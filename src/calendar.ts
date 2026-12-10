import { randomUUID } from 'node:crypto';
import { open, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { AZURE_ORGANIZATION } from './config.js';

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year!, month! - 1, day);
  return date.getFullYear() === year && date.getMonth() === month! - 1 && date.getDate() === day;
});

const baseSchema = z.object({
  date: dateSchema,
  title: z.string().trim().min(1).max(500),
  hours: z.number().finite().min(0).max(24).optional(),
  workItemId: z.number().int().positive().optional(),
  url: z.string().url().refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && url.origin === new URL(AZURE_ORGANIZATION).origin && !url.username && !url.password;
    } catch {
      return false;
    }
  }).optional(),
}).strict();

const validReference = (value: { workItemId?: number; url?: string }) =>
  (value.workItemId === undefined) === (value.url === undefined);
const inputSchema = baseSchema.refine(validReference);
const entrySchema = baseSchema.extend({ id: z.string().uuid() }).refine(validReference);
const fileSchema = z.object({
  entries: z.array(entrySchema),
  autoDays: z.array(z.object({ date: dateSchema, workItemIds: z.array(z.number().int().positive()) }).strict()).default([]),
}).strict();
const syncSchema = z.object({
  date: dateSchema,
  items: z.array(baseSchema.pick({ title: true, workItemId: true, url: true }).refine(
    (item) => item.workItemId !== undefined && item.url !== undefined,
  )),
}).strict();
export type CalendarInput = z.infer<typeof inputSchema>;
export type CalendarEntry = z.infer<typeof entrySchema>;
type CalendarFile = z.infer<typeof fileSchema>;

export class CalendarError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function range(now: Date) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = new Date(today);
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const start = new Date(monday);
  start.setDate(start.getDate() - 7);
  const end = new Date(monday);
  end.setDate(end.getDate() + 6);
  return { start: localDate(start), currentWeek: localDate(monday), end: localDate(end), today: localDate(today) };
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code : undefined;
}

export class CalendarStore {
  constructor(
    private readonly file = join(homedir(), '.nexus-fondftq', 'calendar.json'),
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async locked<T>(operation: () => Promise<T>): Promise<T> {
    await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
    const lockPath = `${this.file}.lock`;
    let lock;
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        lock = await open(lockPath, 'wx', 0o600);
        break;
      } catch (error) {
        const code = errorCode(error);
        if (code === 'EPERM' && process.platform === 'win32') {
          try {
            await stat(lockPath);
          } catch (statError) {
            if (errorCode(statError) === 'ENOENT') throw error;
            throw statError;
          }
        } else if (code !== 'EEXIST') throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    if (!lock) throw new CalendarError(`Le calendrier est occupé. Ferme les autres instances de Dragon Slayers Board ; si le problème persiste après un arrêt inattendu, supprime le fichier ${lockPath}.`, 503);
    try {
      return await operation();
    } finally {
      await lock.close();
      await rm(lockPath);
    }
  }

  private async read(): Promise<CalendarFile> {
    let raw: string;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return { entries: [], autoDays: [] };
      throw error;
    }
    try {
      return fileSchema.parse(JSON.parse(raw) as unknown);
    } catch {
      throw new CalendarError('Le fichier du calendrier est invalide. Vérifie le fichier local avant de réessayer.', 500);
    }
  }

  private async write(data: CalendarFile): Promise<void> {
    const temp = join(dirname(this.file), `.calendar-${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      await rename(temp, this.file);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async list() {
    return this.locked(async () => {
      const bounds = range(this.now());
      const data = await this.read();
      const retained = {
        entries: data.entries.filter((entry) => entry.date >= bounds.start),
        autoDays: data.autoDays.filter((day) => day.date >= bounds.start),
      };
      if (retained.entries.length !== data.entries.length || retained.autoDays.length !== data.autoDays.length) await this.write(retained);
      return { entries: retained.entries, range: bounds };
    });
  }

  async save(raw: unknown, id?: string): Promise<CalendarEntry> {
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) throw new CalendarError('Tâche, date ou nombre d’heures invalide.', 400);
    return this.locked(async () => {
      const bounds = range(this.now());
      if (parsed.data.date < bounds.start || parsed.data.date > bounds.today) {
        throw new CalendarError('Choisis un jour passé ou aujourd’hui dans les deux semaines disponibles.', 400);
      }
      const data = await this.read();
      const entries = data.entries.filter((entry) => entry.date >= bounds.start);
      const index = id ? entries.findIndex((entry) => entry.id === id) : -1;
      if (id && index === -1) throw new CalendarError('Cette entrée du calendrier est introuvable.', 404);
      const entry: CalendarEntry = { ...parsed.data, id: id ?? randomUUID() };
      if (index === -1) entries.push(entry);
      else entries[index] = entry;
      await this.write({ entries, autoDays: data.autoDays.filter((day) => day.date >= bounds.start) });
      return entry;
    });
  }

  async remove(id: string): Promise<void> {
    await this.locked(async () => {
      const start = range(this.now()).start;
      const data = await this.read();
      const entries = data.entries.filter((entry) => entry.date >= start);
      const retained = entries.filter((entry) => entry.id !== id);
      if (retained.length === entries.length) throw new CalendarError('Cette entrée du calendrier est introuvable.', 404);
      await this.write({ entries: retained, autoDays: data.autoDays.filter((day) => day.date >= start) });
    });
  }

  async sync(raw: unknown): Promise<number> {
    const parsed = syncSchema.safeParse(raw);
    if (!parsed.success) throw new CalendarError('Tâches automatiques invalides.', 400);
    return this.locked(async () => {
      const now = this.now();
      const bounds = range(now);
      if (parsed.data.date !== bounds.today || now.getDay() === 0 || now.getDay() === 6) {
        throw new CalendarError('L’ajout automatique est réservé au jour ouvrable actuel.', 400);
      }
      const data = await this.read();
      data.entries = data.entries.filter((entry) => entry.date >= bounds.start);
      data.autoDays = data.autoDays.filter((day) => day.date >= bounds.start);
      let day = data.autoDays.find((value) => value.date === bounds.today);
      if (!day) {
        day = { date: bounds.today, workItemIds: [] };
        data.autoDays.push(day);
      }
      let added = 0;
      for (const item of parsed.data.items) {
        if (item.workItemId === undefined || item.url === undefined || day.workItemIds.includes(item.workItemId)) continue;
        day.workItemIds.push(item.workItemId);
        if (!data.entries.some((entry) => entry.date === bounds.today && entry.workItemId === item.workItemId)) {
          data.entries.push({ id: randomUUID(), date: bounds.today, title: item.title, workItemId: item.workItemId, url: item.url });
          added++;
        }
      }
      await this.write(data);
      return added;
    });
  }
}

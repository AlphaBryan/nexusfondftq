import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const NOTE_SUBJECTS = ['workitem', 'pullrequest'] as const;
export type NoteSubject = typeof NOTE_SUBJECTS[number];
export const MAX_NOTE_LENGTH = 10_000;
const MAX_NOTES_PER_SUBJECT = 200;

const noteSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1).max(MAX_NOTE_LENGTH),
  /** Jour de travail auquel la note se rapporte (AAAA-MM-JJ). */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  createdAt: z.string(),
  updatedAt: z.string(),
}).strict();
export type Note = z.infer<typeof noteSchema>;

const fileSchema = z.object({ version: z.literal(1), notes: z.record(z.string(), z.array(noteSchema)) }).strict();
type StoredNotes = z.infer<typeof fileSchema>['notes'];

export class NoteNotFoundError extends Error {}

function key(subject: NoteSubject, id: number): string { return `${subject}:${id}`; }

/** Notes personnelles, conservées uniquement sur ce poste et jamais envoyées à Azure DevOps ni à Copilot. */
export class NotesStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly file = join(homedir(), '.nexus-fondftq', 'notes.json')) {}

  async list(subject: NoteSubject, id: number): Promise<Note[]> {
    return (await this.read())[key(subject, id)] ?? [];
  }

  /** Nombre de notes par élément, pour afficher un indicateur dans les tableaux. */
  async counts(subject: NoteSubject): Promise<Record<number, number>> {
    const counts: Record<number, number> = {};
    for (const [entry, notes] of Object.entries(await this.read())) {
      const [kind, id] = entry.split(':');
      if (kind === subject && notes.length) counts[Number(id)] = notes.length;
    }
    return counts;
  }

  async add(subject: NoteSubject, id: number, text: string, day: string): Promise<Note> {
    const now = new Date().toISOString();
    const note = noteSchema.parse({ id: randomUUID(), text, day, createdAt: now, updatedAt: now });
    await this.update((notes) => {
      const list = notes[key(subject, id)] ??= [];
      if (list.length >= MAX_NOTES_PER_SUBJECT) throw new Error(`Limite de ${MAX_NOTES_PER_SUBJECT} notes atteinte pour cet élément.`);
      list.push(note);
    });
    return note;
  }

  async edit(subject: NoteSubject, id: number, noteId: string, changes: { text?: string; day?: string }): Promise<Note> {
    let updated!: Note;
    await this.update((notes) => {
      const list = notes[key(subject, id)] ?? [];
      const index = list.findIndex((note) => note.id === noteId);
      if (index < 0) throw new NoteNotFoundError('Note introuvable.');
      updated = noteSchema.parse({ ...list[index], ...changes, updatedAt: new Date().toISOString() });
      list[index] = updated;
    });
    return updated;
  }

  async remove(subject: NoteSubject, id: number, noteId: string): Promise<void> {
    await this.update((notes) => {
      const list = notes[key(subject, id)] ?? [];
      const next = list.filter((note) => note.id !== noteId);
      if (next.length === list.length) throw new NoteNotFoundError('Note introuvable.');
      if (next.length) notes[key(subject, id)] = next; else delete notes[key(subject, id)];
    });
  }

  private async read(): Promise<StoredNotes> {
    let text: string;
    try { text = await readFile(this.file, 'utf8'); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return {};
      throw error;
    }
    // Un fichier illisible n'est jamais écrasé : perdre des notes serait pire qu'une erreur.
    return fileSchema.parse(JSON.parse(text) as unknown).notes;
  }

  private update(change: (notes: StoredNotes) => void): Promise<void> {
    const task = this.queue.then(async () => {
      const notes = await this.read();
      change(notes);
      await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
      const temporary = `${this.file}-${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ version: 1, notes }), { mode: 0o600 });
        await rename(temporary, this.file);
      } finally { await rm(temporary, { force: true }); }
    });
    this.queue = task.catch(() => undefined);
    return task;
  }
}

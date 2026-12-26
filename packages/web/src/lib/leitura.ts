import { KINDS, type ReadingItem, STATUSES } from '@argos/core/reading';

export type { ReadingItem };

export interface ItemForm {
  title: string;
  kind: string;
  status: string;
  progress: string;
  totalChapters: string;
  score: string;
  url: string;
  notes: string;
}

export const emptyForm = (): ItemForm => ({
  title: '',
  kind: 'novel',
  status: 'reading',
  progress: '0',
  totalChapters: '',
  score: '',
  url: '',
  notes: '',
});

export const formOf = (i: ReadingItem): ItemForm => ({
  title: i.title,
  kind: i.kind,
  status: i.status,
  progress: String(i.progress),
  totalChapters: i.totalChapters ? String(i.totalChapters) : '',
  score: i.score == null ? '' : String(i.score / 10).replace('.', ','),
  url: i.url ?? '',
  notes: i.notes,
});

const int = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : Number.NaN;
};

export type Built = { ok: true; body: Record<string, unknown> } | { ok: false; message: string };

export const buildItem = (f: ItemForm): Built => {
  const title = f.title.trim();
  if (!title || title.length > 200) return { ok: false, message: 'Confira o título.' };
  if (!(KINDS as readonly string[]).includes(f.kind)) return { ok: false, message: 'Confira o tipo.' };
  if (!(STATUSES as readonly string[]).includes(f.status)) return { ok: false, message: 'Confira o status.' };
  const progress = int(f.progress) ?? 0;
  const total = int(f.totalChapters);
  if (Number.isNaN(progress) || progress > 100000) return { ok: false, message: 'Confira o capítulo atual.' };
  if (Number.isNaN(total)) return { ok: false, message: 'Confira o total de capítulos.' };
  let score: number | null = null;
  if (f.score.trim()) {
    const n = Number(f.score.trim().replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 10) return { ok: false, message: 'A nota vai de 0 a 10.' };
    score = n > 0 ? Math.round(n * 10) : null;
  }
  const url = f.url.trim();
  if (url && !/^https:\/\/\S+$/.test(url)) return { ok: false, message: 'O link precisa começar com https://.' };
  return {
    ok: true,
    body: {
      title,
      kind: f.kind,
      status: f.status,
      progress,
      totalChapters: total,
      score,
      url: url || null,
      notes: f.notes.trim() || null,
    },
  };
};

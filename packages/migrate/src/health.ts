import { bool, type Ctx, iso, num, type Row, str } from './engine.js';
import type { Transform } from './simple.js';

const EPOCH = '1970-01-01T00:00:00.000Z';

export const healthExams: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, ['member', 'date', 'issued', 'lab', 'place', 'episode', 'notes']);
  const row: Row = {
    id: r.id,
    member_id: String(r.member ?? ''),
    date: String(r.date ?? ''),
    issued: str(r.issued),
    lab: str(r.lab),
    place: str(r.place),
    episode: str(r.episode),
    notes: str(r.notes),
    file_id: null,
    updated_at: iso(r.updatedAt) ?? EPOCH,
  };
  return [{ table: 'health_exams', row }];
};

export const healthResults: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, [
    'member',
    'test',
    'date',
    'value',
    'cmp',
    'text',
    'unit',
    'low',
    'high',
    'highExcl',
    'refText',
    'flag',
    'source',
  ]);
  const cmp = str(r.cmp);
  if (cmp && cmp !== '<' && cmp !== '>') ctx.add('invalid', `cmp: ${cmp}`);
  const flag = str(r.flag);
  if (flag && !['ok', 'high', 'low'].includes(flag)) ctx.add('invalid', `flag: ${flag}`);
  const row: Row = {
    id: r.id,
    exam_id: String(r.source ?? ''),
    member_id: String(r.member ?? ''),
    test: String(r.test ?? ''),
    date: String(r.date ?? ''),
    value: num(r.value),
    cmp: cmp === '<' || cmp === '>' ? cmp : null,
    text: str(r.text),
    unit: str(r.unit),
    low: num(r.low),
    high: num(r.high),
    high_excl: r.highExcl === undefined ? null : bool(r.highExcl),
    ref_text: str(r.refText),
    flag: flag === 'ok' || flag === 'high' || flag === 'low' ? flag : null,
  };
  return [{ table: 'health_results', row }];
};

import { type Ctx, iso } from './engine.js';
import type { Transform } from './simple.js';

const EPOCH = '1970-01-01T00:00:00.000Z';

const pref = (key: string, value: unknown, updatedAt: number | undefined) => [
  { table: 'prefs', row: { key, value: JSON.stringify(value), rev: 1, updated_at: iso(updatedAt) ?? EPOCH } },
];

/** `car-prefs`: o registro `favorite` vira `car.favorite`; outro id vira `car.<id>` com o registro inteiro e um aviso. */
export const carPrefs: Transform = (r, ctx: Ctx) => {
  if (r.id === 'favorite') {
    ctx.unmapped(r, ['stationId', 'name']);
    return pref('car.favorite', { stationId: r.stationId ?? null, name: r.name ?? null }, r.updatedAt);
  }
  ctx.add('unmapped_field', `unknown car-prefs id: ${r.id}`);
  const { id: _i, updatedAt: _u, ...rest } = r;
  return pref(`car.${r.id}`, rest, r.updatedAt);
};

/** `bus-setup` registro `setup`: o `state` inteiro, sem `settings.proxy` (o v2 não usa proxy). */
export const busSetup: Transform = (r, ctx: Ctx) => {
  ctx.unmapped(r, ['state']);
  const state = structuredClone((r.state ?? {}) as Record<string, unknown>);
  const settings = state.settings as Record<string, unknown> | undefined;
  if (settings && typeof settings === 'object') delete settings.proxy;
  return pref(r.id === 'setup' ? 'bus.setup' : `bus.${r.id}`, state, r.updatedAt);
};

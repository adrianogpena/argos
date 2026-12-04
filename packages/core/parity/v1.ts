// biome-ignore lint/suspicious/noExplicitAny: the v1 modules are untyped JS
export type V1Module = Record<string, any>;

/** The v1 `lib/` of this worktree (same branch, pure ESM, no DOM), loaded by file URL. */
const V1 = new URL('../../../lib/', import.meta.url);

export const loadV1 = (name: string): Promise<V1Module> => import(/* @vite-ignore */ new URL(`${name}.js`, V1).href);

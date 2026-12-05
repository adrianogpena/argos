export interface Match {
  params: Record<string, string>;
}

/** Casa `/saude/:membro/exames` com `/saude/ana/exames`. Sem barra final; sem curingas. */
export const matchPath = (pattern: string, path: string): Match | null => {
  const a = pattern.split('/').filter(Boolean);
  const b = path.split('?')[0]?.split('#')[0]?.split('/').filter(Boolean) ?? [];
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    const p = a[i] as string;
    const s = b[i] as string;
    if (p.startsWith(':')) {
      try {
        params[p.slice(1)] = decodeURIComponent(s);
      } catch {
        return null;
      }
    } else if (p !== s) return null;
  }
  return { params };
};

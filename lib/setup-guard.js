// Aviso antes de "Salvar no cofre": o registro inteiro é substituído, então avisa o que o cofre tem a mais que o aparelho.

const COUNTED = [
  ['unirStops', 'paradas da UNIR'],
  ['stopNames', 'apelidos de paradas'],
  ['unirSkip', 'percursos descartados'],
  ['unirOnlyDest', 'paradas só-destino'],
  ['metroFav', 'estações favoritas'],
  ['lines', 'linhas'],
];

const size = v => Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.keys(v).length : 0;

/** Frases do tipo "paradas da UNIR: cofre 11, aparelho 2" para cada campo em que `local` tem menos itens que `remote`. */
export function setupShrink(remote, local) {
  if (!remote) return [];
  return COUNTED.flatMap(([k, label]) => {
    const r = size(remote[k]), l = size(local?.[k]);
    return l < r ? [`${label}: cofre ${r}, aparelho ${l}`] : [];
  });
}

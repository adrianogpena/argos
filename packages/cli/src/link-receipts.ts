type Receipt = { id: string; date: string; paid_cents: number; fiscal_doc_id: string | null };
type Doc = { id: string; date: string; total_cents: number };
type Link = { kind: string; doc_table: string; doc_id: string; target_id: string };

export type Match = { receiptId: string; docId: string; via: 'gasto' | 'data+total' };
export type LinkPlan = { matches: Match[]; ambiguous: string[]; unmatched: string[]; alreadyLinked: number };

/** Casa talões sem `fiscal_doc_id` com notas: pelo gasto em comum e, na falta, por data e total únicos (1 nota ↔ 1 talão). */
export const planLinks = (receipts: Receipt[], docs: Doc[], links: Link[]): LinkPlan => {
  const docsByExpense = new Map<string, string[]>();
  for (const k of links)
    if (k.kind === 'fiscal_doc' && k.doc_table === 'fiscal_docs')
      docsByExpense.set(k.target_id, [...(docsByExpense.get(k.target_id) ?? []), k.doc_id]);
  const docsByKey = new Map<string, Doc[]>();
  for (const d of docs) {
    const key = `${d.date}|${d.total_cents}`;
    docsByKey.set(key, [...(docsByKey.get(key) ?? []), d]);
  }
  const docIds = new Set(docs.map((d) => d.id));
  const taken = new Set(receipts.flatMap((r) => (r.fiscal_doc_id ? [r.fiscal_doc_id] : [])));
  const pick = (r: Receipt): { docId: string; via: Match['via'] } | 'ambiguous' | null => {
    const viaExp = links
      .filter((k) => k.kind === 'receipt' && k.doc_table === 'receipts' && k.doc_id === r.id)
      .flatMap((k) => docsByExpense.get(k.target_id) ?? [])
      .filter((id) => docIds.has(id));
    if (new Set(viaExp).size === 1) return { docId: viaExp[0] as string, via: 'gasto' };
    const byKey = docsByKey.get(`${r.date}|${r.paid_cents}`) ?? [];
    if (byKey.length === 1) return { docId: (byKey[0] as Doc).id, via: 'data+total' };
    return byKey.length > 1 || viaExp.length > 1 ? 'ambiguous' : null;
  };
  const plan: LinkPlan = { matches: [], ambiguous: [], unmatched: [], alreadyLinked: 0 };
  const claimed = new Map<string, number>();
  for (const r of receipts) {
    if (r.fiscal_doc_id) {
      plan.alreadyLinked++;
      continue;
    }
    const p = pick(r);
    if (p === 'ambiguous') plan.ambiguous.push(r.id);
    else if (!p) plan.unmatched.push(r.id);
    else if (taken.has(p.docId)) plan.ambiguous.push(r.id);
    else {
      plan.matches.push({ receiptId: r.id, docId: p.docId, via: p.via });
      claimed.set(p.docId, (claimed.get(p.docId) ?? 0) + 1);
    }
  }
  const dup = new Set([...claimed].filter(([, n]) => n > 1).map(([id]) => id));
  if (dup.size) {
    plan.ambiguous.push(...plan.matches.filter((m) => dup.has(m.docId)).map((m) => m.receiptId));
    plan.matches = plan.matches.filter((m) => !dup.has(m.docId));
  }
  return plan;
};

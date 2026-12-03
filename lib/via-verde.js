// Via Verde: extrato detalhado em CSV (portagens, estacionamento em parques e de rua, anuidade) -> registros da coleção `car-tolls`.
// Lógica pura. A gravação fica em tools/viaverde.mjs. Dados reais nunca entram no git.

const r2 = n => Math.round(n * 100) / 100;
const num = s => parseFloat(String(s ?? '').replace(/\./g, '').replace(',', '.'));
const plain = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "2024-01-13" ou "13-01-2024" -> "2024-01-13"; outro formato -> ''. */
export function isoDate(s) {
  const t = String(s || '').trim();
  let m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(t); if (m) return t;
  m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(t); return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** Tipo pelo serviço: toll | parking (parque) | street (estacionamento de rua) | fee (anuidade) | other. O extrato de dez/2023 e fev/2024 traz "31" no lugar do serviço da rua. */
export function kindOf(service, operator = '') {
  const s = plain(service);
  if (/portagen/.test(s)) return 'toll';
  if (/rua|^31$/.test(s)) return 'street';
  if (/parque|estacionamento/.test(s)) return 'parking';
  if (/transac|anuidade/.test(s) || /via verde portugal/.test(plain(operator))) return 'fee';
  return 'other';
}

/** Id determinístico: reimportar o mesmo extrato (ou outro que repita a passagem) não duplica. */
export function tollId(date, time, entry, exit, amount) {
  const s = [date, time, plain(entry), plain(exit), amount.toFixed(2)].join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return `vv-${date}-${time.replace(':', '')}-${h.toString(36)}`;
}

/** Texto do CSV (já decodificado, latin1) -> { rows:[registro], skipped:[linha] }. Cabeçalho em "IDENTIFICADOR;…". */
export function parseCsv(text) {
  const ls = String(text || '').split(/\r?\n/);
  const hi = ls.findIndex(l => /^IDENTIFICADOR;/i.test(l));
  if (hi < 0) return { rows: [], skipped: [] };
  const head = ls[hi].split(';').map(plain);
  const col = name => head.findIndex(h => h.startsWith(name));
  const ix = { de: col('data entrada'), he: col('hora entrada'), en: col('entrada'), ds: col('data sa'), hs: col('hora sa'), ex: col('sa'), v: col('valor'), d: col('valor desconto'), iva: col('taxa iva'), op: col('operador'), sv: col('servi'), dp: col('data pagamento'), pl: col('matr') };
  // "entrada" e "saída" colidem com "data/hora entrada": pega a coluna exata.
  ix.en = head.findIndex(h => h === 'entrada'); ix.ex = head.findIndex(h => /^sa.da$/.test(h)); ix.v = head.findIndex(h => h === 'valor');
  const rows = [], skipped = [];
  for (const l of ls.slice(hi + 1)) {
    if (!l.trim()) continue;
    const c = l.split(';');
    // Pórtico sem entrada (portagem de ponto único): vale a data e a hora da saída. Sem nenhuma data ("--"): usa a do pagamento e marca `approx`.
    const exitIso = isoDate(c[ix.ds]), payIso = isoDate(c[ix.dp]);
    const single = !isoDate(c[ix.de]);
    let date = isoDate(c[ix.de]) || exitIso, approx = false;
    const amount = num(c[ix.v]);
    if (!date && payIso) { date = payIso; approx = true; }
    if (!date || !Number.isFinite(amount)) { skipped.push(l.slice(0, 80)); continue; }
    const time = String(c[ix.he] || c[ix.hs] || '00:00').trim(), entry = (c[ix.en] || '').trim(), exit = (c[ix.ex] || '').trim();
    const operator = (c[ix.op] || '').trim(), service = (c[ix.sv] || '').trim();
    const kind = kindOf(service, operator);
    const discount = num(c[ix.d]) || 0;
    rows.push({
      id: tollId(date, time, entry, exit, amount), date, time, kind,
      entry, exit, exitDate: exitIso || date, exitTime: String(c[ix.hs] || '').trim(),
      amount: r2(amount), discount: r2(discount), vat: num(c[ix.iva]) || 0,
      operator, payDate: payIso, month: date.slice(0, 7), ...(approx && { approx: true }), ...(single && { single: true }),
    });
  }
  return { rows, skipped };
}

/** Minutos entre entrada e saída no mesmo dia ou no dia seguinte; null se faltar hora. */
export function minutes(r) {
  if (!r.exitTime || !r.time || r.approx || r.single) return null;
  const a = Date.parse(`${r.date}T${r.time}:00Z`), b = Date.parse(`${r.exitDate}T${r.exitTime}:00Z`);
  return b >= a ? Math.round((b - a) / 6e4) : null;
}

/** Rótulo curto do local: portagem "Entrada > Saída"; parque/rua, o nome do parque ou da zona. */
export function placeOf(r) {
  if (r.kind === 'toll') return [r.entry, r.exit].filter(Boolean).join(' > ');   // pórtico único: só um nome
  if (r.kind === 'parking') return r.entry || r.exit || r.operator;
  if (r.kind === 'street') return r.entry || r.exit || r.operator;
  return r.entry || r.operator;
}

export const KIND_LABEL = { toll: 'Portagem', parking: 'Parque', street: 'Rua', fee: 'Anuidade', other: 'Outros' };

/** Totais por mês e tipo, e por local (maiores gastos). */
export function summarize(rows) {
  const months = new Map(), places = new Map();
  let total = 0;
  for (const r of rows) {
    const m = months.get(r.month) || { month: r.month, total: 0, n: 0, toll: 0, parking: 0, street: 0, fee: 0, other: 0 };
    m.total = r2(m.total + r.amount); m.n++; m[r.kind] = r2(m[r.kind] + r.amount); months.set(r.month, m);
    total = r2(total + r.amount);
    if (r.kind !== 'fee') {
      const key = `${r.kind}|${placeOf(r)}`, p = places.get(key) || { kind: r.kind, place: placeOf(r), n: 0, total: 0, minutes: 0 };
      p.n++; p.total = r2(p.total + r.amount); p.minutes += minutes(r) || 0; places.set(key, p);
    }
  }
  return {
    total, n: rows.length,
    months: [...months.values()].sort((a, b) => b.month.localeCompare(a.month)),
    places: [...places.values()].sort((a, b) => b.total - a.total),
  };
}

#!/usr/bin/env node
// Via Verde (extrato detalhado em CSV) -> coleção `car-tolls` do cofre. Roda no computador do dono; dados nunca vão para o git. Lógica em lib/via-verde.js.
//
//   node tools/viaverde.mjs import <extrato.csv>... [--apply]   lê os CSV (latin1), junta, tira repetidas e grava (sem --apply só simula)
//   node tools/viaverde.mjs report [AAAA-MM]                    totais por mês e tipo; com mês, lista as passagens; sem mês, os maiores locais
//
// O PDF do extrato repete o CSV e o PDF de fim de mês é só o recibo fiscal por operador: só o CSV é lido. VAULT_URL e VAULT_TOKEN vêm do ambiente
// (ou de ~/.argos-vault.env carregado dentro do comando); o token nunca é escrito nem exibido.
import { readFileSync } from 'node:fs';
import { parseCsv, summarize, placeOf, minutes, KIND_LABEL } from '../lib/via-verde.js';

const args = process.argv.slice(2), cmd = args[0], rest = args.slice(1), flags = rest.filter(a => a.startsWith('--')), pos = rest.filter(a => !a.startsWith('--'));
const apply = flags.includes('--apply');
const url = (process.env.VAULT_URL || '').replace(/\/$/, ''), token = process.env.VAULT_TOKEN;
const need = () => { if (!/^https:\/\//.test(url) || !token) { console.error('Defina VAULT_URL (https://...) e VAULT_TOKEN no ambiente.'); process.exit(1); } };
async function call(method, path, body) {
  let res;
  for (let t = 1; t <= 5; t++) {
    try { res = await fetch(url + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); } catch { res = null; }
    if (res && res.status < 500) break;
    await new Promise(r => setTimeout(r, 1000 * t));
  }
  if (!res || !res.ok) throw new Error(`cofre respondeu ${res ? res.status : 'sem rede'} em ${method} ${path}`);
  return res.json();
}
const eur = n => (n ?? 0).toFixed(2) + ' €';
const pad = (s, n) => String(s).padEnd(n);

if (cmd === 'import' && pos.length) {
  const all = new Map(); let skipped = 0;
  for (const f of pos) {
    const { rows, skipped: sk } = parseCsv(new TextDecoder('latin1').decode(readFileSync(f)));
    skipped += sk.length;
    for (const r of rows) all.set(r.id, r);
  }
  const rows = [...all.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const s = summarize(rows);
  console.log('# mês | passagens | total | portagem | parque | rua | anuidade');
  for (const m of [...s.months].reverse()) console.log([m.month, m.n, eur(m.total), eur(m.toll), eur(m.parking), eur(m.street), eur(m.fee)].join(' | '));
  console.log(`\n${rows.length} passagens únicas, ${eur(s.total)}${skipped ? `, ${skipped} linha(s) ignorada(s)` : ''}.`);
  if (!apply) { console.log('\nSimulação: nada foi enviado. Acrescente --apply para gravar.'); process.exit(0); }
  need();
  const now = Date.now();
  await call('POST', '/v1/c/car-tolls', { items: rows.map(r => ({ ...r, updatedAt: now })) });
  console.log(`Gravadas ${rows.length} passagens em car-tolls.`);
} else if (cmd === 'report') {
  need();
  const rows = (await call('GET', '/v1/c/car-tolls')).items;
  const month = pos[0];
  if (month) {
    for (const r of rows.filter(r => r.month === month).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)))
      console.log([r.date, r.time, KIND_LABEL[r.kind], placeOf(r), minutes(r) != null ? minutes(r) + ' min' : '', eur(r.amount)].join(' | '));
  } else {
    const s = summarize(rows);
    for (const m of s.months) console.log([m.month, eur(m.total), `portagem ${eur(m.toll)}`, `parque ${eur(m.parking)}`, `rua ${eur(m.street)}`].join(' | '));
    console.log('\nMaiores locais:'); for (const p of s.places.slice(0, 10)) console.log(`${pad(KIND_LABEL[p.kind], 9)} ${pad(p.place, 36)} ${p.n}x ${eur(p.total)}`);
  }
} else { console.error('Uso: node tools/viaverde.mjs import <csv>... [--apply] | report [AAAA-MM]'); process.exit(1); }

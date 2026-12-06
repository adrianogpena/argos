// GTFS público do Metro do Porto: baixa o zip, guarda os arquivos brutos em data/public/metro/ e monta data/public/metro/net.json.
// Dado público de horários, sem dado pessoal. Usado pela Action semanal (.github/workflows/metro-gtfs.yml).
//   npm run metro:gtfs -- fetch    baixa, extrai em data/public/metro/ e monta net.json
//   npm run metro:gtfs -- build    monta net.json a partir dos arquivos já em data/public/metro/
//   npm run metro:gtfs -- info     resumo da rede e validade do feed
// O link do zip vem de METRO_GTFS_URL (variável do workflow); sem ela, usa o endereço público atual.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNet, type MetroNet } from '../packages/core/src/transport/metro-gtfs.js';

const DEFAULT_ZIP = 'https://www.metrodoporto.pt/metrodoporto/uploads/document/file/794/google_transit.zip';
const DIR = join(import.meta.dirname, '..', 'data', 'public', 'metro');
const NET = join(DIR, 'net.json');

const unzip = (zip: string, out: string): void => {
  const tries: [string, string[]][] = [
    ['unzip', ['-o', '-q', zip, '-d', out]],
    ['tar', ['-xf', zip, '-C', out]],
    ['powershell', ['-NoProfile', '-Command', `Expand-Archive -Force -LiteralPath '${zip}' -DestinationPath '${out}'`]],
  ];
  for (const [bin, args] of tries) {
    try {
      execFileSync(bin, args, { stdio: 'ignore' });
      if (readdirSync(out).some((f) => f.endsWith('.txt'))) return;
    } catch {
      // próximo
    }
  }
  throw new Error('não consegui extrair o zip (precisa de unzip, tar ou PowerShell)');
};

const build = (): MetroNet => {
  const files: Record<string, string> = {};
  for (const f of readdirSync(DIR).filter((n) => n.endsWith('.txt'))) files[f] = readFileSync(join(DIR, f), 'utf8');
  const net = buildNet(files);
  writeFileSync(NET, `${JSON.stringify(net)}\n`);
  return net;
};

const info = (net: MetroNet): void => {
  const variants = net.patterns.reduce((a, p) => a + p.variants.length, 0);
  console.log(
    `feed ${net.feed.start}..${net.feed.end} (versão ${net.feed.version || '-'}); ${Object.keys(net.stops).length} paradas, ${Object.keys(net.routes).length} linhas, ${net.patterns.length} padrões, ${variants} variantes, ${net.trips.length} viagens`,
  );
};

const cmd = process.argv[2];
if (cmd === 'fetch') {
  const url = process.env.METRO_GTFS_URL || DEFAULT_ZIP;
  const tmp = mkdtempSync(join(tmpdir(), 'metro-gtfs-'));
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`download falhou: HTTP ${r.status}`);
    if (Number(r.headers.get('content-length') ?? 0) > 100 * 1024 * 1024) throw new Error('zip acima de 100 MB');
    const zip = join(tmp, 'g.zip');
    writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
    const x = join(tmp, 'x');
    mkdirSync(x);
    unzip(zip, x);
    if (!readdirSync(x).includes('stop_times.txt')) throw new Error('zip sem stop_times.txt: link mudou?');
    mkdirSync(DIR, { recursive: true });
    // O repositório guarda LF; sem normalizar, todo download vira um diff de fim de linha.
    for (const f of readdirSync(x).filter((n) => n.endsWith('.txt')))
      writeFileSync(join(DIR, f), readFileSync(join(x, f), 'utf8').replace(/\r\n/g, '\n'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  info(build());
} else if (cmd === 'build') info(build());
else if (cmd === 'info') info(JSON.parse(readFileSync(NET, 'utf8')) as MetroNet);
else {
  console.error('uso: npm run metro:gtfs -- fetch | build | info');
  process.exit(1);
}

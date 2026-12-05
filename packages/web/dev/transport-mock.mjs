import { readFileSync } from 'node:fs';

const setup = JSON.parse(readFileSync(new URL('./fixtures/bus-setup.json', import.meta.url), 'utf8'));
let pref = { value: setup, rev: 1 };

const reply = (send, res, status, body) => {
  send(res, status, body);
  return true;
};

/** Configuração dos ônibus (prefs bus.setup) e a rede UNIR (vazia: sem ≈ nem percursos além dos diretos). */
export const transport = (req, res, url, live, readBody, send) => {
  const p = url.pathname;
  if (p === '/api/unir-net') return reply(send, res, 200, { records: [] });
  if (p === '/api/prefs/bus.setup') {
    if (req.method === 'GET')
      return reply(send, res, 200, { ok: true, key: 'bus.setup', value: pref.value, rev: pref.rev });
    if (live && req.method === 'PUT') {
      readBody(req).then((b) => {
        pref = { value: b.value, rev: pref.rev + 1 };
        send(res, 200, { ok: true, key: 'bus.setup', rev: pref.rev });
      });
      return true;
    }
    return reply(send, res, 409, { error: { code: 'mirror_readonly', message: 'mirror' } });
  }
  return false;
};

import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { authenticate, requireScope, sameOrigin } from './auth.js';
import { TOOLS, type ToolCtx } from './tools.js';
import type { AppEnv, Clock } from './types.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const MAX_BODY = 1_000_000;

type Id = string | number | null;
type Msg = { jsonrpc: '2.0'; id?: Id; method: string; params?: Record<string, unknown> };

const rpcError = (id: Id, code: number, message: string) => ({ jsonrpc: '2.0' as const, id, error: { code, message } });
const rpcOk = (id: Id, result: unknown) => ({ jsonrpc: '2.0' as const, id, result });

const text = (t: string, isError = false) => ({
  content: [{ type: 'text', text: t }],
  ...(isError ? { isError: true } : {}),
});

const listing = TOOLS.map((t) => {
  const { $schema: _s, ...inputSchema } = z.toJSONSchema(t.schema) as Record<string, unknown>;
  return {
    name: t.name,
    description: t.description,
    inputSchema,
    annotations: { readOnlyHint: t.readOnly, ...(t.readOnly ? {} : { destructiveHint: false }) },
  };
});

/** O escopo reading (token do celular) só alcança as ferramentas de Leitura que não gravam e a que guarda as respostas do dono. */
const allowed = (scope: string, t: { name: string; readOnly: boolean }): boolean =>
  scope !== 'reading' || t.name === 'reading_answer' || (t.readOnly && t.name.startsWith('reading_'));
const READING = new Set(TOOLS.filter((t) => allowed('reading', t)).map((t) => t.name));

const isMsg = (m: unknown): m is Msg =>
  !!m && typeof m === 'object' && (m as Msg).jsonrpc === '2.0' && typeof (m as Msg).method === 'string';

const handle = async (m: Msg, ctx: ToolCtx, scope: string): Promise<unknown | null> => {
  const hasId = m.id !== undefined && m.id !== null;
  if (!hasId) return null;
  const id = m.id as Id;
  switch (m.method) {
    case 'initialize': {
      const asked = typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '';
      return rpcOk(id, {
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'argos', version: '2' },
      });
    }
    case 'ping':
      return rpcOk(id, {});
    case 'tools/list':
      return rpcOk(id, { tools: scope === 'reading' ? listing.filter((t) => READING.has(t.name)) : listing });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === m.params?.name && allowed(scope, t));
      if (!tool) return rpcError(id, -32602, 'unknown tool');
      const args = tool.schema.safeParse(m.params?.arguments ?? {});
      if (!args.success)
        return rpcOk(id, text(`argumentos inválidos: ${args.error.issues.map((i) => i.message).join('; ')}`, true));
      try {
        return rpcOk(id, text(JSON.stringify(await tool.run(args.data, ctx))));
      } catch (e) {
        return rpcOk(id, text(e instanceof Error ? e.message : 'falhou', true));
      }
    }
    default:
      return rpcError(id, -32601, 'method not found');
  }
};

export const mcpRoutes = (app: Hono<AppEnv>, now: Clock): void => {
  const ctx = (c: Context<AppEnv>): ToolCtx => ({ db: c.env.DB, now, deviceId: c.get('deviceId') });

  app.use('/mcp', sameOrigin, authenticate(now), requireScope('mcp', 'admin', 'reading'));

  app.post('/mcp', async (c) => {
    const raw = await c.req.text();
    if (raw.length > MAX_BODY) return c.json(rpcError(null, -32600, 'body over 1 MB'), 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json(rpcError(null, -32700, 'parse error'), 400);
    }
    if (Array.isArray(body)) {
      if (!body.length || body.length > 20) return c.json(rpcError(null, -32600, 'invalid batch'), 400);
      const out = (
        await Promise.all(
          body.map((m) => (isMsg(m) ? handle(m, ctx(c), c.get('scope')) : rpcError(null, -32600, 'invalid request'))),
        )
      ).filter((r) => r !== null);
      return out.length ? c.json(out) : c.body(null, 202);
    }
    if (!isMsg(body)) return c.json(rpcError(null, -32600, 'invalid request'), 400);
    const res = await handle(body, ctx(c), c.get('scope'));
    return res === null ? c.body(null, 202) : c.json(res);
  });

  app.on(['GET', 'DELETE'], '/mcp', (c) => {
    c.header('Allow', 'POST');
    return c.body(null, 405);
  });
};

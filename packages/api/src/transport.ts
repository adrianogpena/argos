import type { Hono } from 'hono';
import { err } from './errors.js';
import type { AppEnv } from './types.js';

const UPSTREAM = 'https://stcp.pt';
const ALLOWED =
  /^\/api\/(stops\/[A-Za-z0-9._-]{1,16}(\/(realtime|routes))?|route\/[A-Za-z0-9_-]{1,16}\/(stops\/direction|services))$/;

export const transportRoutes = (app: Hono<AppEnv>): void => {
  app.get('/api/unir-net', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT json FROM unir_net ORDER BY id').all<{ json: string }>();
    return c.json({ records: results.map((r) => JSON.parse(r.json)) });
  });

  app.get('/api/stcp/*', async (c) => {
    const path = `/api/${c.req.path.slice('/api/stcp/'.length)}`;
    if (!ALLOWED.test(path)) return c.json(err('not_found', 'path not allowed'), 404);
    const upstream = new URL(UPSTREAM + path);
    const dir = c.req.query('direction_id');
    if (dir !== undefined) {
      if (!/^[01]$/.test(dir)) return c.json(err('validation', 'bad direction_id'), 400);
      upstream.searchParams.set('direction_id', dir);
    }
    const realtime = path.endsWith('/realtime');
    let res: Response;
    try {
      res = await fetch(upstream, {
        headers: { Accept: 'application/json', 'User-Agent': 'Argos personal proxy' },
        cf: { cacheTtl: realtime ? 20 : 3600, cacheEverything: true },
      } as RequestInit);
    } catch {
      return c.json(err('upstream', 'upstream unreachable'), 502);
    }
    return new Response(res.body, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('Content-Type') || 'application/json',
        'Cache-Control': realtime ? 'no-store' : 'private, max-age=3600',
      },
    });
  });
};

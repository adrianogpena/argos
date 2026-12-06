import { kvDel, kvGet, kvSet } from './kv.js';

export type ErrorKind =
  | 'auth'
  | 'rate_limited'
  | 'validation'
  | 'not_found'
  | 'conflict'
  | 'mirror_readonly'
  | 'limit'
  | 'network'
  | 'server';

export class ApiError extends Error {
  constructor(
    readonly kind: ErrorKind,
    readonly status: number,
    message: string,
    readonly retryAfter?: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const TOKEN_KEY = 'token';
let memoryToken: string | null | undefined;

export const getToken = async (): Promise<string | null> => {
  if (memoryToken === undefined) memoryToken = (await kvGet<string>(TOKEN_KEY)) ?? null;
  return memoryToken;
};
export const setToken = async (token: string): Promise<void> => {
  memoryToken = token;
  await kvSet(TOKEN_KEY, token);
};
export const clearToken = async (): Promise<void> => {
  memoryToken = null;
  await kvDel(TOKEN_KEY);
};
export const resetTokenCache = (): void => {
  memoryToken = undefined;
};

const kindFor = (status: number, code: unknown): ErrorKind => {
  if (code === 'mirror_readonly') return 'mirror_readonly';
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limited';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 413) return 'limit';
  if (status === 400) return 'validation';
  return 'server';
};

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export const request = async <T>(path: string, opts: RequestOptions = {}): Promise<T> => {
  const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
  if (opts.auth !== false) {
    const token = await getToken();
    if (!token) throw new ApiError('auth', 401, 'Este aparelho ainda não foi pareado.');
    headers.Authorization = `Bearer ${token}`;
  }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    const init: RequestInit = { method: opts.method ?? 'GET', headers };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    init.signal = opts.signal ?? AbortSignal.timeout(20_000);
    res = await fetch(path, init);
  } catch {
    throw new ApiError('network', 0, 'Sem conexão com o servidor.');
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    const retry = Number(res.headers.get('Retry-After'));
    throw new ApiError(
      kindFor(res.status, e?.code),
      res.status,
      e?.message ?? `Erro ${res.status}`,
      Number.isFinite(retry) && retry > 0 ? retry : undefined,
      e?.details,
    );
  }
  return data as T;
};

export const messageFor = (e: unknown): string => {
  if (!(e instanceof ApiError)) return 'Algo deu errado.';
  switch (e.kind) {
    case 'auth':
      return 'Token recusado ou aparelho revogado. Pareie de novo.';
    case 'rate_limited':
      return e.retryAfter
        ? `Muitas tentativas. Tente de novo em ${Math.ceil(e.retryAfter / 60)} min.`
        : 'Muitas tentativas.';
    case 'network':
      return 'Sem conexão. Mostrando o que está salvo neste aparelho.';
    case 'mirror_readonly':
      return 'Espelho do Argos atual: somente leitura.';
    case 'conflict':
      return 'Mudou em outro aparelho.';
    default:
      return e.message;
  }
};

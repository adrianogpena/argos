export type Send = (
  method: string,
  path: string,
  init?: { token?: string; body?: unknown },
) => Response | Promise<Response>;

export type Paired = { deviceId: string; scope: string; token: string };

const failed = async (what: string, res: Response): Promise<Error> => {
  let code = '';
  try {
    code = ((await res.json()) as { error?: { code?: string } }).error?.code ?? '';
  } catch {}
  return new Error(`${what}: ${res.status}${code ? ` ${code}` : ''}`);
};

/** Só gera o código de pareamento (curto, de uso único); quem resgata é o aparelho, então nenhum token aparece. */
export const makeCode = async (send: Send, adminToken: string, name: string, scope: string): Promise<string> => {
  const made = await send('POST', '/api/devices/pair', { token: adminToken, body: { name, scope } });
  if (!made.ok) throw await failed('pareamento', made);
  return ((await made.json()) as { code: string }).code;
};

/** Gera o código com o token admin e resgata na hora: o token do novo aparelho nunca passa pelo terminal. */
export const pairDevice = async (send: Send, adminToken: string, name: string, scope: string): Promise<Paired> => {
  const code = await makeCode(send, adminToken, name, scope);
  const red = await send('POST', '/api/pair/redeem', { body: { code } });
  if (!red.ok) throw await failed('resgate', red);
  return (await red.json()) as Paired;
};

export type DeviceRow = {
  id: string;
  name: string;
  scope: string;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
};

export const listDevices = async (send: Send, adminToken: string): Promise<DeviceRow[]> => {
  const res = await send('GET', '/api/devices', { token: adminToken });
  if (!res.ok) throw await failed('listar aparelhos', res);
  return ((await res.json()) as { items: DeviceRow[] }).items;
};

export const revokeDevice = async (send: Send, adminToken: string, id: string): Promise<void> => {
  const res = await send('DELETE', `/api/devices/${encodeURIComponent(id)}`, { token: adminToken });
  if (!res.ok) throw await failed('revogar', res);
};

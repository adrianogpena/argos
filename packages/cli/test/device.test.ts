import { describe, expect, it } from 'vitest';
import { harness } from '../../api/test/helpers.js';
import { listDevices, makeCode, pairDevice, revokeDevice, type Send } from '../src/device.js';

const sendFor =
  (h: ReturnType<typeof harness>): Send =>
  (method, path, init) =>
    h.req(path, {
      method,
      ...(init?.token ? { token: init.token } : {}),
      ...(init?.body === undefined ? {} : { body: init.body }),
    });

describe('argos device', () => {
  it('pareia, lista e revoga sem expor o token do novo aparelho', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const send = sendFor(h);
    const p = await pairDevice(send, admin.token, 'Claude', 'mcp');
    expect(p.token).toMatch(/^ag2_[0-9a-f]{64}$/);
    expect((await h.req('/api/me', { token: p.token })).status).toBe(200);
    const list = await listDevices(send, admin.token);
    expect(list.map((d) => d.scope).sort()).toEqual(['admin', 'mcp']);
    await revokeDevice(send, admin.token, p.deviceId);
    expect((await h.req('/api/me', { token: p.token })).status).toBe(401);
  });

  it('gera só o código, que o aparelho resgata depois', async () => {
    const h = harness();
    const admin = await h.addDevice('admin');
    const code = await makeCode(sendFor(h), admin.token, 'Celular', 'app');
    expect(code).not.toMatch(/^ag2_/);
    const red = await h.req('/api/pair/redeem', { method: 'POST', body: { code } });
    expect(red.status).toBe(201);
  });

  it('falha com mensagem curta quando o token admin é inválido', async () => {
    const h = harness();
    await expect(pairDevice(sendFor(h), 'ag2_errado', 'x', 'mcp')).rejects.toThrow('pareamento: 401');
  });
});

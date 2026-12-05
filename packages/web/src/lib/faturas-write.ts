import type { OcrItem } from '@argos/core/documents';
import { type WriteResult, write, writeData } from './gastos-write.js';

export interface QrSaved {
  ok: true;
  id: string;
  check: 'ok' | 'diff' | null;
  expenseId: string | null;
}

/** Salva o QR lido: o servidor confere, grava e liga ao gasto. Sem rede, fica na fila (uma por fatura). */
export const saveQr = (id: string, raw: string): Promise<{ result: WriteResult; data?: QrSaved }> =>
  writeData<QrSaved>(`fiscal:${id}`, 'POST', '/api/fiscal-docs/qr', { raw });

export const removeDoc = (id: string): Promise<WriteResult> =>
  write(`fiscal:${id}`, 'DELETE', `/api/fiscal-docs/${encodeURIComponent(id)}`);

/** Só os itens já conferidos (soma = total da fatura) chegam aqui; a foto nunca (decisão 7). */
export const saveItems = (id: string, items: OcrItem[]): Promise<WriteResult> =>
  write(`items:${id}`, 'PUT', `/api/fiscal-docs/${encodeURIComponent(id)}/items`, {
    items: items.map(({ bad: _bad, ...i }) => i),
  });

export const saveMerchant = (nif: string, name: string, category: string): Promise<WriteResult> =>
  write(`merchant:${nif}`, 'PUT', `/api/merchants/${nif}`, { name, category: category || null });

export const savePerson = (nif: string, name: string): Promise<WriteResult> =>
  write(`person:${nif}`, 'PUT', `/api/people/${nif}`, { name });

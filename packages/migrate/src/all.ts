import { cardLines, cardStatements } from './card.js';
import { expenses } from './expenses.js';
import { healthExams, healthResults } from './health.js';
import { busSetup, carPrefs } from './prefs.js';
import { efatura, receiptLines, receiptQr, receipts } from './receipts.js';
import { TRANSFORMS as SIMPLE, type Transform } from './simple.js';

/** Todas as coleções com transformação; `unir-net` e `zz-probe` ficam de fora (ver plano §4.4). */
export const ALL_TRANSFORMS: Record<string, Transform> = {
  ...SIMPLE,
  expenses,
  'card-statements': cardStatements,
  'card-lines': cardLines,
  receipts,
  'receipt-lines': receiptLines,
  'receipt-qr': receiptQr,
  efatura,
  'health-exams': healthExams,
  'health-results': healthResults,
  'car-prefs': carPrefs,
  'bus-setup': busSetup,
};

/** Ordem de carga respeitando as FKs (categorias antes de gastos e regras, extratos antes das linhas, etc.). */
export const LOAD_ORDER = [
  'health-members',
  'health-measures',
  'health-exams',
  'health-results',
  'bank-lines',
  'bank-months',
  'expense-rules',
  'expenses',
  'income',
  'card-statements',
  'card-lines',
  'car-fuel',
  'car-service',
  'car-status',
  'car-prices',
  'car-tolls',
  'car-prefs',
  'bus-setup',
  'qr-merchants',
  'qr-people',
  'receipt-qr',
  'efatura',
  'receipts',
  'receipt-lines',
] as const;

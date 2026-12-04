import type { Cents } from '../base/index.js';

export type ReceiptKind = 'item' | 'deposit' | 'discount';

export type ReceiptItem = {
  kind: ReceiptKind;
  name: string;
  section: string;
  flag: string;
  qty: number;
  weightKg?: number;
  unitCents: Cents;
  grossCents: Cents;
  discountCents: Cents;
  netCents: Cents;
  vat?: number;
  ok?: boolean;
};

export type ReceiptCheck = { ok: boolean; sumCents: Cents; diffCents: Cents | null };

export type ParsedReceipt = {
  store: string;
  items: ReceiptItem[];
  warnings: string[];
  vat: Record<string, number>;
  paidCents: Cents | null;
  grossCents: Cents | null;
  savingsCents: Cents;
  checkTotalCents?: Cents | null;
  savingsLinesCents?: Cents;
  check: ReceiptCheck;
  date: string;
  time: string;
  doc: string;
  branch: string;
  payment: string;
  card: string;
  cardType: string;
};

export type ReceiptSource = {
  store: string;
  branch: string;
  date: string;
  time: string;
  doc: string;
  grossCents: Cents | null;
  savingsCents: Cents;
  paidCents: Cents | null;
  payment: string;
  card: string;
  cardType: string;
  items: ReceiptItem[];
  check: ReceiptCheck;
};

export type ReceiptRecord = {
  id: string;
  month: string;
  store: string;
  branch: string;
  date: string;
  time: string;
  doc: string;
  grossCents: Cents | null;
  savingsCents: Cents;
  paidCents: Cents;
  payment: string;
  card: string;
  cardType: string;
  nLines: number;
  check: ReceiptCheck;
  updatedAt: number;
  [extra: string]: unknown;
};

export type ReceiptLineRecord = {
  id: string;
  rid: string;
  month: string;
  store: string;
  branch: string;
  date: string;
  time: string;
  seq: number;
  kind: ReceiptKind;
  name: string;
  pkey: string;
  section: string;
  flag: string;
  vat?: number;
  qty: number;
  weightKg?: number;
  unitCents: Cents;
  grossCents: Cents;
  discountCents: Cents;
  netCents: Cents;
  category: string;
  need: string;
  auto: boolean;
  updatedAt: number;
};

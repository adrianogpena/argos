export interface BankLinkItem {
  bank: string;
  accounts: string[];
  validUntil: string;
  daysLeft: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

export interface BankLinkStatus {
  ok: true;
  configured: boolean;
  items: BankLinkItem[];
}

export const RENEW_WARN_DAYS = 14;

export const needsRenewal = (i: BankLinkItem): boolean => i.daysLeft <= RENEW_WARN_DAYS;

export const daysLeftLabel = (days: number): string => {
  if (days < 0) return 'conexão expirada';
  if (days === 0) return 'expira hoje';
  return days === 1 ? 'falta 1 dia' : `faltam ${days} dias`;
};

export const syncLabel = (iso: string | null): string => {
  if (!iso) return 'ainda não sincronizou';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'ainda não sincronizou';
  return `última sincronização ${d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
};

export type MonthStatus = 'aberto' | 'aguardando' | 'pendente' | 'validado' | 'arquivado';

export interface BankMonthItem {
  month: string;
  status: MonthStatus;
  validatedAt: string | null;
  note: string | null;
  rev: number;
  lines: number;
}

export interface ReconItem {
  date: string;
  amountCents: number;
  desc: string;
}

export interface BankMonthReport {
  stmt: string;
  hasStatement: boolean;
  balanceCheck: {
    openingCents: number;
    expectedCents: number;
    liveCents: number | null;
    matches: boolean | null;
  } | null;
  recon: { api: number; pdf: number; matched: number; onlyApi: ReconItem[]; onlyPdf: ReconItem[]; ok: boolean } | null;
  cardPayments: {
    date: string;
    amountCents: number;
    status: 'ok' | 'diverge' | 'semExtrato';
    statement: { stmt: string; totalDueCents: number; payDate: string | null } | null;
    cardApi: boolean | null;
  }[];
  outside: { n: number; totalCents: number };
  outsideGroups: { key: string; n: number; totalCents: number; example: string }[];
}

export interface BankMonthDetail {
  ok: true;
  report: BankMonthReport;
  state: { status: MonthStatus; validatedAt: string | null; note: string | null; rev: number };
}

export const STATUS_LABEL: Record<MonthStatus, string> = {
  aberto: 'Aberto',
  aguardando: 'Aguardando extrato',
  pendente: 'Pendente de validação',
  validado: 'Validado',
  arquivado: 'Arquivado',
};

export const statusLabel = (s: string): string => STATUS_LABEL[s as MonthStatus] ?? s;

export const linesLabel = (n: number): string => (n === 1 ? '1 linha' : `${n} linhas`);

export const cardPaymentLabel = (p: BankMonthReport['cardPayments'][number]): string => {
  const api =
    p.cardApi === null ? '' : p.cardApi ? '; a API do cartão confirma' : '; a API do cartão não mostra o crédito';
  if (p.status === 'ok') return `confere com o extrato do cartão${api}`;
  if (p.status === 'diverge') return `o extrato do cartão tem outro valor${api}`;
  return `extrato do cartão ainda não importado${api}`;
};

export const balanceWarning = (b: NonNullable<BankMonthReport['balanceCheck']>): string | null => {
  if (b.matches === null) return 'Sem saldo do banco para comparar ainda.';
  if (b.matches) return null;
  return 'O saldo do banco difere do esperado. Pode ser atraso do banco: o saldo de um dia aparece nas linhas só no dia seguinte.';
};

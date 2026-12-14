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

import { PROFILES, type Profile } from '../base/index.js';

// Perfis locais, usados onde o perfil de base difere.
// `linkExpenses`: menor distância primeiro, depois prefere Mercado (o perfil de base inverte a ordem).
export const RECEIPT_PROFILE: Profile = {
  ...PROFILES.receipt,
  tieBreak: ['distance', { preferCategory: 'Mercado' }],
};

export const QR_PROFILE: Profile = {
  ...PROFILES.qr,
  tieBreak: ['distance', { preferCategory: 'Mercado' }],
};

// `fuelLinks`: menor distância, depois prefere o lançamento que já é combustível.
export const FUEL_CATEGORY = 'Combustível';
export const FUEL_PROFILE: Profile = {
  ...PROFILES.fuel,
  tieBreak: ['distance', { preferCategory: FUEL_CATEGORY }],
};

export const withMaxDays = (p: Profile, maxDays: number): Profile => ({
  ...p,
  window: { ...p.window, maxDays },
});

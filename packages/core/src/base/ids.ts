import type { Cents } from './money.js';
import { plain } from './text.js';

export function fnv1a36(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

export function bankId(date: string, cents: Cents, desc: string, seen: Map<string, number> = new Map()): string {
  const norm = plain(desc).replace(/\s+/g, ' ').trim();
  const base = `${date}|${cents / 100}|${norm}`;
  const n = (seen.get(base) ?? 0) + 1;
  seen.set(base, n);
  return `b${date.replace(/-/g, '')}-${fnv1a36(base)}${n}`;
}

export const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

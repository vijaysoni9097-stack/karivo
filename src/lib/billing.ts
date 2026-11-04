import type { BillKind, OpeningBalances, Party, RoughSummary, BillLine } from '../types';
import { formatUnits, parseUnits } from './calculations';

export const emptyBalances = (): OpeningBalances => ({
  saleCash: '0',
  purchaseCash: '0',
  saleGold: '0',
  purchaseGold: '0',
  saleSilver: '0',
  purchaseSilver: '0',
});
export function signedUnits(value: string, scale: number): bigint {
  const clean = value.trim();
  const negative = clean.startsWith('-');
  return (negative ? -1n : 1n) * parseUnits(clean.replace(/^[+-]/, ''), scale);
}
export function taxAmounts(taxable: bigint, rate: string, interstate: boolean) {
  const basisPoints = parseUnits(rate, 2);
  if (basisPoints > 10000n) throw new Error('GST rate must be between 0 and 100%.');
  const round = (denominator: bigint) => (taxable * basisPoints + denominator / 2n) / denominator;
  const cgst = interstate ? 0n : round(20000n);
  const sgst = cgst;
  const igst = interstate ? round(10000n) : 0n;
  return { cgst, sgst, igst, total: cgst + sgst + igst };
}
export function roughSummary(
  lines: BillLine[],
  badlaPercent: string,
  jama: BillLine[],
  party: Party,
  kind: BillKind,
  payment: string,
): RoughSummary {
  const metal = lines[0]?.metal ?? 'gold';
  if (lines.some((l) => l.metal !== metal) || jama.some((l) => l.metal !== metal))
    throw new Error('Use a separate temporary bill for each metal.');
  const rate = parseUnits(badlaPercent, 3);
  if (rate > 100000n) throw new Error('Badla must be between 0 and 100%.');
  const itemFine = lines.reduce((sum, l) => sum + parseUnits(l.fineWeight, 8), 0n);
  const badla = (itemFine * rate + 50000n) / 100000n;
  const total = lines.reduce((sum, l) => sum + parseUnits(l.value, 2), 0n);
  const cash = kind === 'sale' ? party.balances.saleCash : party.balances.purchaseCash;
  const oldFine =
    metal === 'gold'
      ? kind === 'sale'
        ? party.balances.saleGold
        : party.balances.purchaseGold
      : kind === 'sale'
        ? party.balances.saleSilver
        : party.balances.purchaseSilver;
  const jamaFine = jama.reduce((sum, l) => sum + parseUnits(l.fineWeight, 8), 0n);
  const combinedFine = signedUnits(oldFine, 8) + itemFine + badla;
  const combinedCash = signedUnits(cash, 2) + total;
  return {
    metal,
    badlaPercent,
    badlaFine: formatUnits(badla, 8),
    enteredWeight: formatUnits(
      lines.reduce((sum, l) => sum + parseUnits(l.weight, 3), 0n),
      3,
    ),
    itemFine: formatUnits(itemFine, 8),
    newFine: formatUnits(itemFine + badla, 8),
    oldCash: cash,
    oldFine,
    combinedCash: formatUnits(combinedCash, 2, false),
    combinedFine: formatUnits(combinedFine, 8),
    jamaFine: formatUnits(jamaFine, 8),
    finalCash: formatUnits(combinedCash - parseUnits(payment, 2), 2, false),
    finalFine: formatUnits(combinedFine - jamaFine, 8),
    jama,
  };
}
export function fixedGrams(value: string): string {
  const n = signedUnits(value, 8);
  const sign = n < 0n ? '-' : '';
  const rounded = ((n < 0n ? -n : n) + 50000n) / 100000n;
  return sign + formatUnits(rounded, 3, false);
}

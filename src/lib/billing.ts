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
  cashPricing = false,
): RoughSummary {
  const metal = lines[0]?.metal ?? 'gold';
  if (lines.some((l) => l.metal !== metal) || jama.some((l) => l.metal !== metal))
    throw new Error('Use a separate temporary bill for each metal.');
  const rate = parseUnits(badlaPercent, 3);
  if (rate > 100000n) throw new Error('Badla must be between 0 and 100%.');
  if (rate > 0n && (metal !== 'gold' || kind !== 'purchase'))
    throw new Error('Badla applies only when the shop buys gold from a customer.');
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
  let cashSettlement = null;
  let pricedJama = jama;
  if (cashPricing) {
    const perGram = parseUnits(lines[0]?.rate ?? '0', 2);
    if (perGram <= 0n || lines.some((l) => parseUnits(l.rate, 2) !== perGram))
      throw new Error(
        'Enter the same rate per fine gram on all main items in this temporary bill.',
      );
    if (jamaFine > itemFine + badla)
      throw new Error(
        `Jama exceeds this bill’s fine weight${metal === 'gold' && kind === 'purchase' ? ' including Badla' : ''}. Reduce Jama or use a metal-account bill for a metal advance.`,
      );
    const price = (fine: bigint) => (fine * perGram + 50_000_000n) / 100_000_000n;
    const badlaCash = price(badla);
    pricedJama = jama.map((l) => ({
      ...l,
      rate: lines[0].rate,
      value: formatUnits(price(parseUnits(l.fineWeight, 8)), 2, false),
    }));
    const jamaCash = pricedJama.reduce((sum, l) => sum + parseUnits(l.value, 2), 0n);
    const totalCash = total + badlaCash - jamaCash;
    if (totalCash < 0n)
      throw new Error(
        'Jama cash value exceeds this bill’s value. Reduce Jama or use a metal-account bill.',
      );
    cashSettlement = {
      rate: lines[0].rate,
      baseCash: formatUnits(total, 2, false),
      badlaCash: formatUnits(badlaCash, 2, false),
      jamaCash: formatUnits(jamaCash, 2, false),
      totalCash: formatUnits(totalCash, 2, false),
      netFine: formatUnits(itemFine + badla - jamaFine, 8),
    };
  }
  const combinedCash =
    signedUnits(cash, 2) + (cashSettlement ? parseUnits(cashSettlement.totalCash, 2) : total);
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
    finalFine: cashPricing ? oldFine : formatUnits(combinedFine - jamaFine, 8),
    jama: pricedJama,
    cashSettlement,
  };
}
export function fixedGrams(value: string): string {
  const n = signedUnits(value, 8);
  const sign = n < 0n ? '-' : '';
  const rounded = ((n < 0n ? -n : n) + 50000n) / 100000n;
  return sign + formatUnits(rounded, 3, false);
}

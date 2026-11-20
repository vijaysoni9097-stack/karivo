import type { Metal, Snapshot } from '../types';
import { formatUnits, parseUnits } from './calculations';
import { dateRangeError, inDateRange, type DateRange } from './reports';

export type RateSource = 'purchase' | 'sale' | 'reference';
export interface HistoricalRate {
  id: string;
  metal: Metal;
  date: string;
  amount: string;
  createdAt: string;
  source: RateSource;
  billId: string | null;
  billNumber: string;
  partyName: string;
  itemName: string;
  cancelled: boolean;
}
export const rateSourceLabels: Record<RateSource, string> = {
  purchase: 'Purchase',
  sale: 'Sale',
  reference: 'Past reference',
};

export function rateRecords(data: Snapshot, includeCancelled = false): HistoricalRate[] {
  return [
    ...data.rates.map((rate) => ({
      ...rate,
      id: `reference:${rate.id}`,
      source: 'reference' as const,
      billId: null,
      billNumber: '',
      partyName: '',
      itemName: '',
      cancelled: false,
    })),
    ...data.bills
      .filter((bill) => includeCancelled || bill.status === 'posted')
      .flatMap((bill) =>
        bill.lines.map((line) => ({
          id: `bill:${bill.id}:${line.id}`,
          metal: line.metal,
          date: bill.date,
          amount: line.rate,
          createdAt: bill.createdAt,
          source: bill.kind,
          billId: bill.id,
          billNumber: bill.number,
          partyName: bill.partyName,
          itemName: line.itemName,
          cancelled: bill.status === 'void',
        })),
      ),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
}

export function rateHistory(
  data: Snapshot,
  metal: Metal,
  range: DateRange,
  source: RateSource | '' = '',
  includeCancelled = false,
) {
  const error = dateRangeError(range);
  if (error) throw new Error(error);
  const records = rateRecords(data, includeCancelled).filter(
    (rate) =>
      rate.metal === metal && (!source || source === rate.source) && inDateRange(rate.date, range),
  );
  const days = new Map<string, { date: string; source: RateSource; sum: bigint; count: number }>();
  for (const record of records) {
    if (record.cancelled) continue;
    const key = `${record.date}:${record.source}`;
    const day = days.get(key) ?? { date: record.date, source: record.source, sum: 0n, count: 0 };
    day.sum += parseUnits(record.amount, 2);
    day.count++;
    days.set(key, day);
  }
  const points = [...days.values()]
    .map((day) => ({
      date: day.date,
      source: day.source,
      amount: formatUnits(
        (day.sum + BigInt(Math.floor(day.count / 2))) / BigInt(day.count),
        2,
        false,
      ),
      count: day.count,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { records, points };
}

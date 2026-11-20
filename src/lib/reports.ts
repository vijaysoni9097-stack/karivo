import type { Bill, BillKind, OpeningBalances, Snapshot } from '../types';
import { emptyBalances, signedUnits } from './billing';
import { businessDate, formatUnits, parseUnits, totalMoney } from './calculations';

export interface DateRange {
  from: string;
  to: string;
}
export type DatePreset = 'today' | 'yesterday' | 'week' | 'month' | 'all';
export function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function datePreset(preset: DatePreset, today = businessDate()): DateRange {
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: shiftDate(today, -1), to: shiftDate(today, -1) };
    case 'week':
      return { from: shiftDate(today, -6), to: today };
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'all':
      return { from: '', to: '' };
  }
}
export function dateRangeError(range: DateRange): string {
  for (const date of [range.from, range.to]) {
    if (
      date &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(`${date}T12:00:00Z`)) ||
        new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date)
    )
      return 'Choose a valid date.';
  }
  return range.from && range.to && range.from > range.to
    ? 'From date must be on or before To date.'
    : '';
}
export function inDateRange(date: string, range: DateRange): boolean {
  return (
    !dateRangeError(range) && (!range.from || date >= range.from) && (!range.to || date <= range.to)
  );
}
const keys = Object.keys(emptyBalances()) as (keyof OpeningBalances)[];
export function addBalances(a: OpeningBalances, b: OpeningBalances): OpeningBalances {
  return Object.fromEntries(
    keys.map((key) => {
      const scale = key.endsWith('Cash') ? 2 : 8;
      return [
        key,
        formatUnits(signedUnits(a[key], scale) + signedUnits(b[key], scale), scale, scale !== 2),
      ];
    }),
  ) as unknown as OpeningBalances;
}
function movement(
  kind: BillKind,
  cash = '0',
  metal?: 'gold' | 'silver',
  fine = '0',
): OpeningBalances {
  const delta = emptyBalances();
  delta[`${kind}Cash`] = cash;
  if (metal) delta[`${kind}${metal === 'gold' ? 'Gold' : 'Silver'}`] = fine;
  return delta;
}
export interface LedgerEntry {
  id: string;
  date: string;
  billId: string;
  billNumber: string;
  partyId: string;
  partyName: string;
  kind: BillKind;
  description: string;
  type: 'bill' | 'badla' | 'jama' | 'payment';
  delta: OpeningBalances;
}
export interface LedgerRow extends LedgerEntry {
  balance: OpeningBalances;
}

// Use postings, never the bill's carried-forward rough balance or its current
// "paid" total: a later payment must not change an earlier dated statement.
export function ledgerEntries(data: Snapshot, partyId = ''): LedgerEntry[] {
  const bills = [...data.bills]
    .reverse()
    .filter((b) => b.status === 'posted' && (!partyId || b.partyId === partyId));
  const byId = new Map(bills.map((b) => [b.id, b]));
  const entries: LedgerEntry[] = [];
  for (const bill of bills) {
    const rough = bill.details.rough;
    const cash = rough?.cashSettlement;
    const base = {
      date: bill.date,
      billId: bill.id,
      billNumber: bill.number,
      partyId: bill.partyId,
      partyName: bill.partyName,
      kind: bill.kind,
    };
    entries.push({
      ...base,
      id: bill.id,
      type: 'bill',
      description: `${bill.kind === 'sale' ? 'Sale' : 'Purchase'} · ${bill.documentType === 'temp' ? 'Temporary bill' : bill.documentType === 'gst' ? 'GST bill' : 'Bill'} · ${bill.lines.map((l) => l.itemName).join(', ')}`,
      delta: cash
        ? movement(bill.kind, cash.baseCash)
        : movement(bill.kind, bill.total, rough?.metal, rough?.itemFine),
    });
    if (rough && signedUnits(rough.badlaFine, 8) !== 0n)
      entries.push({
        ...base,
        id: `${bill.id}:badla`,
        type: 'badla',
        description: `Badla ${rough.badlaPercent}% · ${rough.metal}`,
        delta: cash
          ? movement(bill.kind, cash.badlaCash)
          : movement(bill.kind, '0', rough.metal, rough.badlaFine),
      });
    if (rough && signedUnits(rough.jamaFine, 8) !== 0n)
      entries.push({
        ...base,
        id: `${bill.id}:jama`,
        type: 'jama',
        description: `Jama · ${rough.jama.map((l) => l.itemName).join(', ')}`,
        delta: cash
          ? movement(bill.kind, formatUnits(-parseUnits(cash.jamaCash, 2), 2, false))
          : movement(bill.kind, '0', rough.metal, formatUnits(-signedUnits(rough.jamaFine, 8), 8)),
      });
  }
  for (const payment of [...data.payments].reverse()) {
    const bill = byId.get(payment.billId);
    if (!bill || payment.reversed) continue;
    entries.push({
      id: payment.id,
      date: payment.date,
      billId: bill.id,
      billNumber: bill.number,
      partyId: bill.partyId,
      partyName: bill.partyName,
      kind: bill.kind,
      type: 'payment',
      description: `${bill.kind === 'sale' ? 'Payment received' : 'Payment paid'} · ${payment.mode}${payment.reference ? ` · ${payment.reference}` : ''}`,
      delta: movement(bill.kind, formatUnits(-parseUnits(payment.amount, 2), 2, false)),
    });
  }
  // On the same business date list bills (with Badla/Jama) before payments.
  // Source insertion order is retained within each group.
  return entries.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || Number(a.type === 'payment') - Number(b.type === 'payment'),
  );
}
export function combinedLedger(data: Snapshot, range: DateRange, partyId = '') {
  if (dateRangeError(range)) throw new Error(dateRangeError(range));
  const parties = data.parties.filter((p) => !partyId || p.id === partyId);
  let opening = parties.reduce((sum, p) => addBalances(sum, p.opening), emptyBalances());
  const entries = ledgerEntries(data, partyId);
  for (const entry of entries)
    if (range.from && entry.date < range.from) opening = addBalances(opening, entry.delta);
  let closing = opening;
  const rows: LedgerRow[] = [];
  for (const entry of entries)
    if (inDateRange(entry.date, range)) {
      closing = addBalances(closing, entry.delta);
      rows.push({ ...entry, balance: closing });
    }
  return { opening, closing, rows };
}
export function balancesAsOf(data: Snapshot, to: string): Map<string, OpeningBalances> {
  const result = new Map(data.parties.map((p) => [p.id, { ...p.opening }]));
  for (const entry of ledgerEntries(data))
    if (!to || entry.date <= to)
      result.set(
        entry.partyId,
        addBalances(result.get(entry.partyId) ?? emptyBalances(), entry.delta),
      );
  return result;
}
export function outstandingBalances(values: Iterable<OpeningBalances>) {
  let receivable = 0n,
    payable = 0n;
  const positive = (n: bigint) => (n > 0n ? n : 0n);
  for (const value of values) {
    const sale = signedUnits(value.saleCash, 2),
      purchase = signedUnits(value.purchaseCash, 2);
    receivable += positive(sale) + positive(-purchase);
    payable += positive(purchase) + positive(-sale);
  }
  return { receivable: formatUnits(receivable, 2, false), payable: formatUnits(payable, 2, false) };
}
export function overviewReport(data: Snapshot, range: DateRange) {
  if (dateRangeError(range)) throw new Error(dateRangeError(range));
  const bills = data.bills
    .filter((b) => inDateRange(b.date, range))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const posted = bills.filter((b) => b.status === 'posted');
  const sum = (kind: BillKind) =>
    totalMoney(posted.filter((b) => b.kind === kind).map((b) => b.total));
  return {
    bills,
    posted,
    sales: sum('sale'),
    purchases: sum('purchase'),
    ...outstandingBalances(balancesAsOf(data, range.to).values()),
  };
}
export function tradingBuckets(bills: Bill[], range: DateRange) {
  const dated = bills.filter((b) => b.status === 'posted' && inDateRange(b.date, range));
  const to =
    range.to ||
    dated.reduce((max, b) => (b.date > max ? b.date : max), range.from || businessDate());
  const from = range.from || dated.reduce((min, b) => (b.date < min ? b.date : min), to);
  const length =
    Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
  const width = Math.max(1, Math.ceil(length / 7));
  return Array.from({ length: Math.ceil(length / width) }, (_, index) => {
    const start = shiftDate(from, index * width),
      end = shiftDate(from, Math.min(length - 1, (index + 1) * width - 1));
    const sum = (kind: BillKind) =>
      totalMoney(
        dated
          .filter((b) => b.kind === kind && b.date >= start && b.date <= end)
          .map((b) => b.total),
      );
    return { from: start, to: end, sale: sum('sale'), purchase: sum('purchase') };
  });
}
export function netBalances(value: OpeningBalances) {
  return {
    cash: formatUnits(
      signedUnits(value.saleCash, 2) - signedUnits(value.purchaseCash, 2),
      2,
      false,
    ),
    gold: formatUnits(signedUnits(value.saleGold, 8) - signedUnits(value.purchaseGold, 8), 8),
    silver: formatUnits(signedUnits(value.saleSilver, 8) - signedUnits(value.purchaseSilver, 8), 8),
  };
}

export type NetBalances = ReturnType<typeof netBalances>;
export function partyLedgerSummary(data: Snapshot, range: DateRange) {
  const entries = ledgerEntries(data);
  const openings = new Map(data.parties.map((p) => [p.id, { ...p.opening }]));
  const closings = new Map(data.parties.map((p) => [p.id, { ...p.opening }]));
  const empty = (): NetBalances => ({ cash: '0.00', gold: '0', silver: '0' });
  const movements = new Map(
    data.parties.map((p) => [p.id, { debit: empty(), credit: empty(), count: 0 }]),
  );
  if (dateRangeError(range)) throw new Error(dateRangeError(range));
  for (const entry of entries) {
    if (range.from && entry.date < range.from)
      openings.set(
        entry.partyId,
        addBalances(openings.get(entry.partyId) ?? emptyBalances(), entry.delta),
      );
    if (!range.to || entry.date <= range.to)
      closings.set(
        entry.partyId,
        addBalances(closings.get(entry.partyId) ?? emptyBalances(), entry.delta),
      );
    if (!inDateRange(entry.date, range)) continue;
    const movement = movements.get(entry.partyId);
    if (!movement) continue;
    movement.count++;
    const net = netBalances(entry.delta);
    for (const key of ['cash', 'gold', 'silver'] as const) {
      const scale = key === 'cash' ? 2 : 8;
      const units = signedUnits(net[key], scale);
      const side = units >= 0n ? movement.debit : movement.credit;
      side[key] = formatUnits(
        signedUnits(side[key], scale) + (units < 0n ? -units : units),
        scale,
        scale !== 2,
      );
    }
  }
  return data.parties.map((party) => ({
    party,
    opening: openings.get(party.id)!,
    closing: closings.get(party.id)!,
    net: netBalances(closings.get(party.id)!),
    ...movements.get(party.id)!,
  }));
}

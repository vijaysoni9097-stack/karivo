import type { Snapshot } from '../types';
import { formatUnits, parseUnits } from './calculations';
import { dateRangeError } from './reports';

export function cashBookReport(data: Snapshot, date: string) {
  if (!date || dateRangeError({ from: date, to: date }))
    throw new Error('Choose a valid cash-book date.');
  const opening = data.cashOpening;
  if (!opening) throw new Error('Set opening cash to start the cash book.');
  if (date < opening.date)
    throw new Error(`The cash book starts on ${opening.date}. Choose that date or a later day.`);
  const bills = new Map(data.bills.filter((b) => b.status === 'posted').map((b) => [b.id, b]));
  const payments = [...data.payments].reverse().flatMap((payment) => {
    const bill = bills.get(payment.billId);
    if (
      !bill ||
      payment.reversed ||
      payment.mode !== 'cash' ||
      payment.date < opening.date ||
      payment.date > date
    )
      return [];
    return [
      {
        ...payment,
        kind: bill.kind,
        delta: parseUnits(payment.amount, 2) * (bill.kind === 'sale' ? 1n : -1n),
      },
    ];
  });
  const expenses = [...data.expenses]
    .reverse()
    .filter(
      (expense) =>
        expense.status === 'posted' &&
        expense.mode === 'cash' &&
        expense.date >= opening.date &&
        expense.date <= date,
    )
    .map((expense) => ({
      id: `expense:${expense.id}`,
      date: expense.date,
      amount: expense.amount,
      partyName: expense.category,
      kind: 'expense' as const,
      billId: null,
      billNumber: 'Expense',
      reference: [expense.payee, expense.note].filter(Boolean).join(' · '),
      delta: -parseUnits(expense.amount, 2),
    }));
  const movements = [...payments, ...expenses].sort((a, b) => a.date.localeCompare(b.date));
  let start = parseUnits(opening.amount, 2);
  for (const movement of movements) if (movement.date < date) start += movement.delta;
  let balance = start,
    received = 0n,
    paid = 0n;
  const entries = movements
    .filter((m) => m.date === date)
    .map((movement) => {
      balance += movement.delta;
      if (movement.delta > 0n) received += movement.delta;
      else paid -= movement.delta;
      return {
        ...movement,
        cashIn: movement.delta > 0n ? movement.amount : '0.00',
        cashOut: movement.delta < 0n ? movement.amount : '0.00',
        balance: formatUnits(balance, 2, false),
      };
    });
  return {
    opening: formatUnits(start, 2, false),
    received: formatUnits(received, 2, false),
    paid: formatUnits(paid, 2, false),
    closing: formatUnits(balance, 2, false),
    entries,
  };
}

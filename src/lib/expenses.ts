import type { Expense, ExpenseInput } from '../types';
import { businessDate, formatUnits, parseUnits } from './calculations';
import { dateRangeError, inDateRange, type DateRange } from './reports';

export const expenseCategories = [
  'AC',
  'Fan',
  'Rent',
  'Salaries',
  'Tea',
  'Snacks',
  'Electricity bill',
  'Water bill',
  'Festival gifts',
  'Repairs',
  'Transport',
  'Other',
];
export const expensePaymentModes = [
  ['cash', 'Cash'],
  ['bank', 'Bank transfer'],
  ['upi', 'UPI'],
  ['card', 'Card'],
  ['other', 'Other'],
] as const;

export function normalizeExpense(input: ExpenseInput): ExpenseInput {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(input.requestId))
    throw new Error('Invalid expense request. Reopen the expense form.');
  if (!input.date || dateRangeError({ from: input.date, to: input.date }))
    throw new Error('Choose a valid expense date.');
  if (input.date > businessDate()) throw new Error('Record expenses on or before today.');
  const clean = (value: string, label: string, max: number, required = false) => {
    const result = value.trim();
    if (
      (required && !result) ||
      [...result].length > max ||
      /[\u0000-\u001f\u007f-\u009f]/.test(result)
    )
      throw new Error(`Enter a valid ${label} (up to ${max} characters).`);
    return result;
  };
  const amount = parseUnits(input.amount, 2);
  if (amount <= 0n || amount > 1_000_000_000_000_000n)
    throw new Error('Expense amount must be greater than zero and within the allowed limit.');
  if (!expensePaymentModes.some(([mode]) => input.mode === mode))
    throw new Error('Choose a payment mode.');
  return {
    ...input,
    category: clean(input.category, 'expense category', 80, true),
    amount: formatUnits(amount, 2, false),
    payee: clean(input.payee, 'payee', 120),
    note: clean(input.note, 'expense notes', 500),
  };
}

export function expenseReport(expenses: Expense[], range: DateRange, category = '', query = '') {
  const error = dateRangeError(range);
  if (error) throw new Error(error);
  const search = query.trim().toLocaleLowerCase();
  const rows = expenses.filter(
    (expense) =>
      inDateRange(expense.date, range) &&
      (!category || expense.category === category) &&
      (!search ||
        [expense.category, expense.payee, expense.note].some((value) =>
          value.toLocaleLowerCase().includes(search),
        )),
  );
  let total = 0n,
    cash = 0n,
    count = 0;
  for (const expense of rows)
    if (expense.status === 'posted') {
      const amount = parseUnits(expense.amount, 2);
      total += amount;
      if (expense.mode === 'cash') cash += amount;
      count++;
    }
  return {
    rows,
    count,
    total: formatUnits(total, 2, false),
    cash: formatUnits(cash, 2, false),
    nonCash: formatUnits(total - cash, 2, false),
  };
}

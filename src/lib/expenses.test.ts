import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './demo';
import { businessDate } from './calculations';
import { expenseReport, normalizeExpense } from './expenses';
import { cashBookReport } from './cashbook';
import type { ExpenseInput } from '../types';

const input = (values: Partial<ExpenseInput> = {}): ExpenseInput => ({
  requestId: crypto.randomUUID(),
  date: businessDate(),
  category: ' Tea ',
  amount: '10.25',
  mode: 'cash',
  payee: ' Tea seller ',
  note: ' Morning tea ',
  ...values,
});

it('validates expenses and keeps custom categories and decimal amounts exact', () => {
  assert.equal(normalizeExpense(input()).amount, '10.25');
  assert.equal(normalizeExpense(input()).category, 'Tea');
  assert.equal(
    normalizeExpense(input({ category: ' Security service ' })).category,
    'Security service',
  );
  for (const values of [
    { amount: '0' },
    { amount: '-1' },
    { amount: '1.001' },
    { amount: 'NaN' },
    { amount: '10000000000001' },
    { date: '2026-02-30' },
    { date: '9999-12-31' },
    { category: '' },
    { category: 'Tea\nSnacks' },
    { payee: 'A'.repeat(121) },
    { mode: 'cheque' },
    { requestId: 'invalid' },
  ])
    assert.throws(() => normalizeExpense(input(values)));
});

it('carries cash expenses into the cash book and excludes non-cash, cancelled and pre-baseline expenses', async () => {
  const api = createDemoApi();
  const token = 'browser-preview';
  await api.setOpeningCash(token, { amount: '1000.50', date: '2026-11-01' });
  for (const values of [
    { amount: '100', date: '2026-10-31' },
    { amount: '100', date: '2026-11-01' },
    { amount: '10.25', date: '2026-11-02' },
    { amount: '20.50', date: '2026-11-02', mode: 'bank' },
    { amount: '30', date: '2026-11-02', mode: 'upi' },
    { amount: '40', date: '2026-11-02', mode: 'card' },
    { amount: '50', date: '2026-11-02', mode: 'other' },
  ])
    await api.addExpense(token, input(values));
  const wrong = input({ amount: '200', date: '2026-11-02' });
  const id = await api.addExpense(token, wrong);
  await api.cancelExpense(token, id, 'Duplicate entry');
  await api.cancelExpense(token, id, 'Retry');
  assert.equal(await api.addExpense(token, wrong), id);
  await assert.rejects(api.addExpense(token, { ...wrong, amount: '300' }), /different details/);
  const data = await api.snapshot(token);
  const cash = cashBookReport(data, '2026-11-02');
  assert.equal(cash.opening, '900.50');
  assert.equal(cash.received, '0.00');
  assert.equal(cash.paid, '10.25');
  assert.equal(cash.closing, '890.25');
  assert.equal(cash.entries.length, 1);
  assert.equal(cash.entries[0].kind, 'expense');
  assert.equal(cash.entries[0].billId, null);
  assert.equal(cashBookReport(data, '2026-11-03').opening, '890.25');
  const report = expenseReport(data.expenses, { from: '2026-11-02', to: '2026-11-02' });
  assert.equal(report.rows.length, 6);
  assert.equal(report.count, 5);
  assert.equal(report.total, '150.75');
  assert.equal(report.cash, '10.25');
  assert.equal(report.nonCash, '140.50');
});

it('filters expense totals by date, custom category and notes without counting cancelled entries', async () => {
  const api = createDemoApi();
  const token = 'browser-preview';
  await api.addExpense(
    token,
    input({
      date: '2026-11-01',
      category: 'Security service',
      amount: '1.01',
      note: 'Night shift',
    }),
  );
  await api.addExpense(token, input({ date: '2026-11-02', category: 'Rent', amount: '100' }));
  const data = await api.snapshot(token);
  assert.equal(
    expenseReport(data.expenses, { from: '', to: '' }, 'Security service', 'NIGHT').total,
    '1.01',
  );
  assert.equal(
    expenseReport(data.expenses, { from: '2026-11-02', to: '' }, 'Security service').total,
    '0.00',
  );
  assert.throws(() => expenseReport(data.expenses, { from: '2026-11-03', to: '2026-11-01' }));
});

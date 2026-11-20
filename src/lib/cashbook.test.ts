import { it } from 'node:test';
import assert from 'node:assert/strict';
import type { Bill, Payment, Snapshot } from '../types';
import { createDemoApi } from './demo';
import { cashBookReport } from './cashbook';

async function fixture(): Promise<Snapshot> {
  const data = await createDemoApi().snapshot('browser-preview');
  return {
    ...data,
    cashOpening: { amount: '1000.50', date: '2026-11-01', createdAt: '2026-11-01T00:00:00Z' },
    bills: [],
    payments: [],
  };
}
function bill(kind: 'sale' | 'purchase', id: string = kind): Bill {
  return {
    id,
    number: id,
    kind,
    date: '2026-11-01',
    partyId: 'mehta',
    partyName: 'Trader',
    total: '99999.00',
    paid: '0',
    status: 'posted',
    note: '',
    createdAt: '2026-11-01T00:00:00Z',
    lines: [],
    documentType: 'legacy',
    details: { shop: null, party: null, tax: null, rough: null },
  };
}
function payment(
  billId: string,
  amount: string,
  date: string,
  mode = 'cash',
  reversed = false,
): Payment {
  return {
    id: crypto.randomUUID(),
    billId,
    billNumber: billId,
    partyName: 'Trader',
    kind: billId === 'sale' ? 'sale' : 'purchase',
    amount,
    date,
    mode,
    reference: '',
    reversed,
  };
}
it('carries prior cash into each day and applies only actual cash receipts and payments', async () => {
  const data = await fixture();
  data.bills = [bill('sale'), bill('purchase')];
  data.payments = [
    payment('sale', '100', '2026-11-03'),
    payment('purchase', '40.25', '2026-11-02'),
    payment('sale', '50.75', '2026-11-02'),
    payment('sale', '500.00', '2026-11-01'),
  ];
  const day = cashBookReport(data, '2026-11-02');
  assert.equal(day.opening, '1500.50');
  assert.equal(day.received, '50.75');
  assert.equal(day.paid, '40.25');
  assert.equal(day.closing, '1511.00');
  assert.deepEqual(
    day.entries.map((e) => e.balance),
    ['1551.25', '1511.00'],
  );
  const empty = cashBookReport(data, '2026-11-04');
  assert.equal(empty.opening, '1611.00');
  assert.equal(empty.closing, '1611.00');
  assert.equal(empty.entries.length, 0);
});
it('excludes non-cash modes, cancelled bills, reversed payments and payments before the opening baseline', async () => {
  const data = await fixture();
  data.bills = [bill('sale'), { ...bill('sale', 'void'), status: 'void' }];
  data.payments = [
    payment('sale', '9', '2026-11-02', 'cash'),
    payment('sale', '100', '2026-10-31'),
    payment('void', '100', '2026-11-02'),
    payment('sale', '100', '2026-11-02', 'cash', true),
    ...['bank', 'upi', 'card', 'other'].map((mode) => payment('sale', '100', '2026-11-02', mode)),
  ];
  const report = cashBookReport(data, '2026-11-02');
  assert.equal(report.opening, '1000.50');
  assert.equal(report.received, '9.00');
  assert.equal(report.closing, '1009.50');
  assert.equal(report.entries.length, 1);
});
it('requires a baseline and valid date, and preserves exact negative cash instead of hiding a shortfall', async () => {
  const data = await fixture();
  assert.throws(
    () => cashBookReport({ ...data, cashOpening: null }, '2026-11-02'),
    /Set opening cash/,
  );
  assert.throws(() => cashBookReport(data, '2026-10-31'), /cash book starts/);
  assert.throws(() => cashBookReport(data, ''), /valid cash-book date/);
  assert.throws(() => cashBookReport(data, '2026-02-30'), /valid cash-book date/);
  data.bills = [bill('purchase')];
  data.payments = [payment('purchase', '1000.51', '2026-11-01')];
  assert.equal(cashBookReport(data, '2026-11-01').closing, '-0.01');
});

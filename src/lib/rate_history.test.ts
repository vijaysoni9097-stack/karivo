import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './demo';
import { businessDate } from './calculations';
import { rateHistory, rateRecords } from './rate_history';

it('keeps agreed rates on bills without a reference rate and groups purchase/sale history separately', async () => {
  const api = createDemoApi(),
    token = 'browser-preview';
  const date = '2098-01-01'; // No reference rate exists for this date.
  const purchase = (rate: string) =>
    api.postBill(token, {
      requestId: crypto.randomUUID(),
      documentType: 'temp',
      kind: 'purchase',
      date,
      partyId: 'mehta',
      lines: [{ itemTypeId: 'gold-batiya', weight: '10', purity: '50', rate }],
      payment: '0',
      paymentMode: 'cash',
      note: '',
      tax: null,
      rough: { cashPricing: true, badlaPercent: '0.3', lineAmounts: [], jama: [] },
    });
  const id = await purchase('6000.01');
  await purchase('6000.02');
  await api.postBill(token, {
    requestId: crypto.randomUUID(),
    documentType: 'temp',
    kind: 'sale',
    date,
    partyId: 'aarav',
    lines: [{ itemTypeId: 'gold-batiya', weight: '1', purity: '50', rate: '7000' }],
    payment: '0',
    paymentMode: 'cash',
    note: '',
    tax: null,
    rough: { cashPricing: true, badlaPercent: '0', lineAmounts: [], jama: [] },
  });
  let data = await api.snapshot(token);
  assert.equal(
    data.rates.some((rate) => rate.date === date),
    false,
  );
  assert.equal(data.bills.find((bill) => bill.id === id)!.lines[0].rate, '6000.01');
  let history = rateHistory(data, 'gold', { from: date, to: date });
  assert.equal(history.records.length, 3);
  assert.equal(history.points.find((point) => point.source === 'purchase')!.amount, '6000.02');
  assert.equal(history.points.find((point) => point.source === 'purchase')!.count, 2);
  assert.equal(history.points.find((point) => point.source === 'sale')!.amount, '7000.00');
  await api.saveRate(token, 'gold', date, '9000');
  data = await api.snapshot(token);
  assert.equal(data.bills.find((bill) => bill.id === id)!.lines[0].rate, '6000.01');
  history = rateHistory(data, 'gold', { from: date, to: date });
  assert.equal(history.points.find((point) => point.source === 'reference')!.amount, '9000.00');
  assert.equal(rateHistory(data, 'silver', { from: date, to: date }).records.length, 0);
  assert.equal(rateHistory(data, 'gold', { from: date, to: date }, 'sale').records.length, 1);
  assert.throws(() => rateHistory(data, 'gold', { from: '2026-11-05', to: '2026-11-01' }));
});

it('retains cancelled rate records on request while excluding them from the chart', async () => {
  const api = createDemoApi(),
    token = 'browser-preview';
  const date = businessDate();
  const id = await api.postBill(token, {
    requestId: crypto.randomUUID(),
    kind: 'purchase',
    documentType: 'temp',
    date,
    partyId: 'mehta',
    lines: [{ itemTypeId: 'silver-batiya', weight: '1', purity: '50', rate: '100.25' }],
    payment: '0',
    paymentMode: 'cash',
    note: '',
    tax: null,
    rough: { cashPricing: true, badlaPercent: '0', lineAmounts: [], jama: [] },
  });
  await api.voidBill(token, id, 'Wrong rate');
  const data = await api.snapshot(token);
  data.bills = data.bills.filter((bill) => bill.id === id);
  assert.equal(rateHistory(data, 'silver', { from: date, to: date }, 'purchase').records.length, 0);
  const cancelled = rateHistory(data, 'silver', { from: date, to: date }, 'purchase', true);
  assert.equal(cancelled.records.length, 1);
  assert.equal(cancelled.records[0].cancelled, true);
  assert.equal(cancelled.records[0].amount, '100.25');
  assert.equal(cancelled.points.length, 0);
  assert.ok(rateRecords(data).every((record) => !record.cancelled));
});

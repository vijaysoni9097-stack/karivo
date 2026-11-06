import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bill, Payment, Snapshot } from '../types';
import { createDemoApi } from './demo';
import { emptyBalances, signedUnits } from './billing';
import { businessDate, formatUnits, totalMoney } from './calculations';
import {
  balancesAsOf,
  combinedLedger,
  datePreset,
  dateRangeError,
  inDateRange,
  netBalances,
  overviewReport,
  partyLedgerSummary,
  tradingBuckets,
} from './reports';
import { Overview } from '../components/Screens';
import { Ledger } from '../components/Ledger';

async function fixture(): Promise<Snapshot> {
  const data = await createDemoApi().snapshot('browser-preview');
  return {
    ...data,
    parties: data.parties
      .slice(0, 2)
      .map((p) => ({ ...p, opening: emptyBalances(), balances: emptyBalances() })),
    bills: [],
    payments: [],
  };
}
function bill(data: Snapshot, input: Partial<Bill> = {}): Bill {
  return {
    id: 'bill-1',
    number: 'S-001',
    kind: 'sale',
    date: '2026-11-04',
    partyId: data.parties[0].id,
    partyName: data.parties[0].name,
    total: '100.00',
    paid: '0.00',
    status: 'posted',
    note: '',
    createdAt: '2026-11-04T10:00:00Z',
    lines: [],
    documentType: 'gst',
    details: { shop: null, party: null, tax: null, rough: null },
    ...input,
  };
}
function payment(b: Bill, input: Partial<Payment> = {}): Payment {
  return {
    id: 'pay-1',
    billId: b.id,
    billNumber: b.number,
    partyName: b.partyName,
    kind: b.kind,
    amount: '20.00',
    date: b.date,
    mode: 'cash',
    reference: '',
    reversed: false,
    ...input,
  };
}
const day = { from: '2026-11-04', to: '2026-11-04' };

it('validates date order and calendar dates and includes both endpoints', () => {
  assert.equal(dateRangeError(day), '');
  assert.ok(inDateRange('2026-11-04', day));
  assert.ok(!inDateRange('2026-11-05', day));
  assert.ok(inDateRange('2000-01-01', { from: '', to: '' }));
  assert.ok(dateRangeError({ from: '2026-11-05', to: '2026-11-04' }));
  assert.ok(dateRangeError({ from: '2026-02-30', to: '' }));
  assert.ok(dateRangeError({ from: 'bad', to: '' }));
  assert.equal(dateRangeError({ from: '2028-02-29', to: '' }), '');
  assert.deepEqual(datePreset('week', '2026-01-03'), { from: '2025-12-28', to: '2026-01-03' });
  assert.deepEqual(datePreset('yesterday', '2028-03-01'), { from: '2028-02-29', to: '2028-02-29' });
  assert.deepEqual(datePreset('month', '2026-11-04'), { from: '2026-11-01', to: '2026-11-04' });
});

it('uses payment business dates, not the bill’s current paid total, for earlier balances', async () => {
  const data = await fixture();
  const b = bill(data, { paid: '50.00' });
  data.bills = [b];
  data.payments = [payment(b, { id: 'later', date: '2026-11-06', amount: '30.00' }), payment(b)];
  const earlier = combinedLedger(data, day, b.partyId);
  assert.equal(earlier.closing.saleCash, '80.00');
  assert.equal(overviewReport(data, day).receivable, '80.00');
  assert.equal(overviewReport(data, day).sales, '100.00');
  const later = combinedLedger(data, { from: '2026-11-06', to: '2026-11-06' }, b.partyId);
  assert.equal(later.opening.saleCash, '80.00');
  assert.equal(later.closing.saleCash, '50.00');
  assert.equal(later.rows.length, 1);
  assert.equal(later.rows[0].type, 'payment');
  const summary = partyLedgerSummary(data, day)[0];
  assert.equal(summary.debit.cash, '100.00');
  assert.equal(summary.credit.cash, '20.00');
  assert.equal(summary.net.cash, '80.00');
});

it('carries old fine and cash once and includes exact Badla and Jama movements', async () => {
  const data = await fixture();
  data.parties[0].opening = { ...emptyBalances(), purchaseCash: '-4900', purchaseGold: '-60.615' };
  const b = bill(data, {
    kind: 'purchase',
    documentType: 'temp',
    total: '0',
    details: {
      shop: null,
      party: null,
      tax: null,
      rough: {
        metal: 'gold',
        badlaPercent: '0.300',
        badlaFine: '0.244896',
        enteredWeight: '81.632',
        itemFine: '81.632',
        newFine: '81.876896',
        oldCash: '-4900',
        oldFine: '-60.615',
        combinedCash: '-4900',
        combinedFine: '21.261896',
        jamaFine: '74.920',
        finalCash: '-4900',
        finalFine: '-53.658104',
        jama: [],
      },
    },
  });
  data.bills = [b];
  const ledger = combinedLedger(data, day, b.partyId);
  assert.deepEqual(
    ledger.rows.map((r) => r.type),
    ['bill', 'badla', 'jama'],
  );
  assert.equal(ledger.closing.purchaseCash, '-4900.00');
  assert.equal(ledger.closing.purchaseGold, '-53.658104');
  assert.equal(netBalances(ledger.closing).gold, '53.658104');
  const summary = partyLedgerSummary(data, day)[0];
  assert.equal(summary.debit.gold, '74.92');
  assert.equal(summary.credit.gold, '81.876896');
  assert.equal(summary.net.gold, '53.658104');
});

it('keeps customer/supplier and gold/silver balances separate; GST has no fine-metal debt', async () => {
  const data = await fixture();
  data.parties[0].opening = {
    ...emptyBalances(),
    saleCash: '30',
    purchaseCash: '20',
    saleGold: '1.00000001',
    purchaseGold: '2',
    saleSilver: '3',
    purchaseSilver: '4',
  };
  data.bills = [
    bill(data, {
      lines: [
        {
          id: 'line',
          itemTypeId: 'gold',
          itemName: 'Gold',
          metal: 'gold',
          weight: '10',
          purity: '50',
          fineWeight: '5',
          rate: '20',
          value: '100',
        },
      ],
    }),
    bill(data, { id: 'purchase', kind: 'purchase', total: '40' }),
  ];
  const ledger = combinedLedger(data, day, data.parties[0].id);
  assert.equal(ledger.closing.saleCash, '130.00');
  assert.equal(ledger.closing.purchaseCash, '60.00');
  assert.equal(ledger.closing.saleGold, '1.00000001');
  assert.equal(netBalances(ledger.closing).gold, '-0.99999999');
  assert.equal(netBalances(ledger.closing).silver, '-1');
  assert.equal(overviewReport(data, day).receivable, '130.00');
  assert.equal(overviewReport(data, day).payable, '60.00');
});

it('excludes cancelled bills, their payments, and reversed payments while retaining empty accounts', async () => {
  const data = await fixture();
  const posted = bill(data),
    cancelled = bill(data, { id: 'void', status: 'void', total: '900' });
  data.bills = [posted, cancelled];
  data.payments = [payment(posted, { reversed: true }), payment(cancelled)];
  const rows = combinedLedger(data, day).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].balance.saleCash, '100.00');
  assert.equal(partyLedgerSummary(data, day).length, 2);
  assert.equal(partyLedgerSummary(data, day)[1].net.cash, '0.00');
  assert.equal(overviewReport(data, day).sales, '100.00');
});

it('carries a balance into an empty period and never includes later entries', async () => {
  const data = await fixture();
  data.bills = [bill(data), bill(data, { id: 'future', date: '2026-12-01', total: '200' })];
  const range = { from: '2026-11-10', to: '2026-11-12' };
  const ledger = combinedLedger(data, range, data.parties[0].id);
  assert.equal(ledger.rows.length, 0);
  assert.equal(ledger.opening.saleCash, '100.00');
  assert.equal(ledger.closing.saleCash, '100.00');
  assert.equal(partyLedgerSummary(data, range)[0].net.cash, '100.00');
  assert.throws(() => combinedLedger(data, { from: '2026-12-01', to: '2026-11-01' }));
});

it('reconciles every combined party summary with the application’s posted account balances', async () => {
  const api = createDemoApi(),
    data = await api.snapshot('browser-preview');
  const summaries = partyLedgerSummary(data, { from: '', to: '' });
  const asOf = balancesAsOf(data, '');
  for (const row of summaries) {
    for (const key of Object.keys(emptyBalances()) as (keyof ReturnType<typeof emptyBalances>)[]) {
      const scale = key.endsWith('Cash') ? 2 : 8;
      assert.equal(
        signedUnits(row.closing[key], scale),
        signedUnits(row.party.balances[key], scale),
        `${row.party.name} ${key}`,
      );
      assert.equal(
        signedUnits(asOf.get(row.party.id)![key], scale),
        signedUnits(row.party.balances[key], scale),
      );
    }
  }
});

it('groups the full selected period in the chart without losing values or counting voids', async () => {
  const data = await fixture();
  data.bills = [
    bill(data, { date: '2026-11-01', total: '0.01' }),
    bill(data, { id: 'end', date: '2026-11-30', total: '999999999.99' }),
    bill(data, { id: 'void', status: 'void', total: '50' }),
  ];
  const buckets = tradingBuckets(data.bills, { from: '2026-11-01', to: '2026-11-30' });
  assert.ok(buckets.length <= 7);
  assert.equal(buckets[0].from, '2026-11-01');
  assert.equal(buckets.at(-1)!.to, '2026-11-30');
  assert.equal(totalMoney(buckets.map((b) => b.sale)), '1000000000.00');
  assert.equal(
    formatUnits(
      buckets.reduce((sum, b) => sum + signedUnits(b.purchase, 2), 0n),
      2,
      false,
    ),
    '0.00',
  );
});

it('renders date selection on Overview and reference-style combined ledger groups', async () => {
  const data = await fixture();
  data.bills = [bill(data, { date: businessDate() })];
  const overview = renderToStaticMarkup(
    createElement(Overview, { data, open: () => {}, navigate: () => {} }),
  );
  for (const text of [
    'overview-from',
    'overview-to',
    'Last 7 days',
    'Sales in period',
    'Current stock',
  ])
    assert.ok(overview.includes(text), text);
  const ledger = renderToStaticMarkup(
    createElement(Ledger, { data, open: () => {}, print: async () => {} }),
  );
  for (const text of [
    'Combined ledger',
    'ledger-from',
    'ledger-to',
    'Naam',
    'Jama',
    'Closing balance',
    'Gold fine g',
    'Silver fine g',
    'Hide zero balances',
    'Print balance',
    'Print detail',
  ])
    assert.ok(ledger.includes(text), text);
  const detail = renderToStaticMarkup(
    createElement(Ledger, {
      data,
      open: () => {},
      print: async () => {},
      initialPartyId: data.parties[0].id,
    }),
  );
  assert.ok(ledger.includes('2 parties ·'));
  assert.ok(detail.includes('1 party ·'));
  assert.ok(!ledger.includes('{rows.length'));
  for (const text of [
    'Opening balance',
    'Running balance',
    'Separate accounts at closing',
    'Customer account',
    'Supplier account',
  ])
    assert.ok(detail.includes(text), text);
});

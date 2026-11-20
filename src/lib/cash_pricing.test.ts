import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BillLine, Party } from '../types';
import { calculate, businessDate } from './calculations';
import { emptyBalances, roughSummary } from './billing';
import { createDemoApi } from './demo';
import { combinedLedger, partyLedgerSummary } from './reports';
import { DocumentPrint } from '../components/Receipts';

function line(weight: string, purity: string, rate = '6000'): BillLine {
  return {
    id: crypto.randomUUID(),
    itemTypeId: 'gold',
    itemName: 'Batiya',
    metal: 'gold',
    weight,
    purity,
    rate,
    ...calculate(weight, purity, rate),
  };
}
const party: Party = {
  id: 'party',
  name: 'Pricing example',
  phone: '1',
  address: '',
  gstin: '',
  stateCode: '',
  opening: emptyBalances(),
  balances: { ...emptyBalances(), purchaseCash: '123.45', purchaseGold: '7.5' },
  receivable: '0.00',
  payable: '123.45',
};

it('uses fine-weight cash alone without Badla/Jama, then adds Badla and deducts Jama at the same rate', () => {
  const plain = roughSummary([line('10', '50')], '0', [], party, 'purchase', '0', true);
  assert.equal(plain.cashSettlement?.totalCash, '30000.00');
  assert.equal(plain.finalCash, '30123.45');
  assert.equal(plain.finalFine, '7.5');
  const adjusted = roughSummary(
    [line('10', '50')],
    '0.300',
    [line('1', '100')],
    party,
    'purchase',
    '1000',
    true,
  );
  assert.equal(adjusted.cashSettlement?.badlaCash, '90.00');
  assert.equal(adjusted.badlaFine, '0.015'); // 15 mg extra for the gold seller.
  assert.equal(adjusted.cashSettlement?.jamaCash, '6000.00');
  assert.equal(adjusted.cashSettlement?.totalCash, '24090.00');
  assert.equal(adjusted.finalCash, '23213.45');
  assert.equal(adjusted.finalFine, '7.5');
  assert.throws(
    () => roughSummary([line('10', '50')], '0', [line('6', '100')], party, 'purchase', '0', true),
    /Jama exceeds/,
  );
});

it('allows Badla only on gold purchases in both cash and metal settlement', () => {
  for (const cashPricing of [true, false]) {
    const gold = line('10', '50');
    for (const [metal, kind] of [
      ['gold', 'sale'],
      ['silver', 'sale'],
      ['silver', 'purchase'],
    ] as const) {
      const item = { ...gold, metal };
      assert.throws(
        () => roughSummary([item], '0.3', [], party, kind, '0', cashPricing),
        /only when the shop buys gold/,
      );
      const plain = roughSummary([item], '0', [], party, kind, '0', cashPricing);
      assert.equal(plain.badlaFine, '0');
      assert.equal(plain.newFine, '5');
    }
    const benefit = roughSummary([gold], '0.3', [], party, 'purchase', '0', cashPricing);
    assert.equal(benefit.newFine, '5.015');
    if (cashPricing) assert.equal(benefit.cashSettlement?.totalCash, '30090.00');
    else assert.equal(benefit.finalFine, '12.515');
  }
});

it('rounds cash components at paise precision and rejects mixed-metal cash settlement', () => {
  const result = roughSummary(
    [line('10', '99', '1.23')],
    '0.300',
    [line('0.001', '50')],
    party,
    'purchase',
    '0',
    true,
  );
  assert.equal(result.cashSettlement?.baseCash, '12.18');
  assert.equal(result.cashSettlement?.badlaCash, '0.04');
  assert.equal(result.cashSettlement?.jamaCash, '0.00');
  assert.equal(result.cashSettlement?.totalCash, '12.22');
  assert.throws(
    () =>
      roughSummary(
        [line('10', '50')],
        '0',
        [{ ...line('1', '100'), metal: 'silver' }],
        party,
        'purchase',
        '0',
        true,
      ),
    /separate temporary bill/,
  );
});

it('reconciles cash-priced base, Badla, Jama and payment in the combined ledger and receipt', async () => {
  const api = createDemoApi(),
    token = 'browser-preview',
    id = crypto.randomUUID();
  await api.saveParty(token, {
    id,
    name: 'Cash-price test',
    phone: '1',
    address: '',
    gstin: '',
    stateCode: '',
    opening: emptyBalances(),
  });
  await api.saveRate(token, 'gold', businessDate(), '6000');
  await api.addOpeningStock(
    token,
    { itemTypeId: 'gold-bread', weight: '1', purity: '100' },
    'Test Jama stock',
  );
  const billId = await api.postBill(token, {
    requestId: crypto.randomUUID(),
    kind: 'purchase',
    documentType: 'temp',
    partyId: id,
    date: businessDate(),
    lines: [{ itemTypeId: 'gold-batiya', weight: '10', purity: '50' }],
    payment: '90',
    paymentMode: 'cash',
    note: '',
    tax: null,
    rough: {
      cashPricing: true,
      badlaPercent: '0.3',
      lineAmounts: ['1'],
      jama: [{ itemTypeId: 'gold-bread', weight: '1', purity: '100' }],
    },
  });
  const data = await api.snapshot(token);
  const ledger = combinedLedger(data, { from: '', to: '' }, id);
  assert.deepEqual(
    ledger.rows.map((row) => row.delta.purchaseCash),
    ['30000.00', '90.00', '-6000.00', '-90.00'],
  );
  assert.equal(ledger.closing.purchaseCash, '24000.00');
  assert.equal(ledger.closing.purchaseGold, '0');
  const summary = partyLedgerSummary(data, { from: '', to: '' }).find(
    (row) => row.party.id === id,
  )!;
  assert.equal(summary.credit.cash, '30090.00');
  assert.equal(summary.debit.cash, '6090.00');
  assert.equal(summary.net.cash, '-24000.00');
  const bill = data.bills.find((b) => b.id === billId)!;
  assert.equal(bill.total, '24090.00');
  const receipt = renderToStaticMarkup(createElement(DocumentPrint, { bill, data }));
  for (const text of [
    'Fine settled in cash',
    '24000.00',
    '6000.00',
    '90.00',
    'This bill settles in cash',
  ])
    assert.ok(receipt.includes(text), text);
});

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDemoApi } from './demo';
import { businessDate } from './calculations';
import { emptyBalances } from './billing';
import { DocumentPrint } from '../components/Receipts';

it('omits Badla from silver and gold-sale receipts but keeps existing nonzero historical adjustments visible', async () => {
  const api = createDemoApi();
  const token = 'browser-preview';
  for (const [metal, kind] of [
    ['silver', 'purchase'],
    ['silver', 'sale'],
    ['gold', 'sale'],
    ['gold', 'purchase'],
  ] as const) {
    const itemTypeId = `${metal}-batiya`;
    await api.addOpeningStock(token, { itemTypeId, weight: '10', purity: '50' }, 'Receipt test');
    const id = await api.postBill(token, {
      requestId: crypto.randomUUID(),
      kind,
      documentType: 'temp',
      date: businessDate(),
      partyId: 'mehta',
      lines: [{ itemTypeId, weight: '10', purity: '50' }],
      payment: '0',
      paymentMode: 'cash',
      note: '',
      tax: null,
      rough: {
        cashPricing: true,
        badlaPercent: kind === 'purchase' && metal === 'gold' ? '0.3' : '0',
        lineAmounts: [],
        jama: [],
      },
    });
    const data = await api.snapshot(token);
    const bill = data.bills.find((bill) => bill.id === id)!;
    const html = renderToStaticMarkup(createElement(DocumentPrint, { bill, data }));
    if (metal === 'gold' && kind === 'purchase') {
      assert.match(html, /Badla/);
      assert.match(html, /0\.015/);
      const historical = { ...bill, kind: 'sale' as const };
      const reprint = renderToStaticMarkup(
        createElement(DocumentPrint, { bill: historical, data }),
      );
      assert.match(reprint, /Badla/);
      assert.match(reprint, /0\.015/);
    } else assert.doesNotMatch(html, /badla/i);
  }
});

it('renders the reference receipt columns, customer contacts, signed BAKI, and Jama', async () => {
  const api = createDemoApi();
  const token = 'browser-preview';
  await api.saveParty(token, {
    id: null,
    name: 'Receipt example',
    phone: '9000012345',
    address: 'Example street, Varanasi',
    gstin: '',
    stateCode: '09',
    opening: { ...emptyBalances(), purchaseCash: '-4900', purchaseGold: '-60.615' },
  });
  let data = await api.snapshot(token);
  const party = data.parties.find((p) => p.name === 'Receipt example')!;
  await api.addOpeningStock(
    token,
    { itemTypeId: 'gold-bread', weight: '100', purity: '100' },
    'Test opening bread',
  );
  const id = await api.postBill(token, {
    requestId: crypto.randomUUID(),
    kind: 'purchase',
    documentType: 'temp',
    date: businessDate(),
    partyId: party.id,
    lines: [{ itemTypeId: 'gold-batiya', weight: '81.632', purity: '100' }],
    payment: '0',
    paymentMode: 'cash',
    note: 'Reference-style receipt',
    tax: null,
    rough: {
      badlaPercent: '0.300',
      lineAmounts: ['0'],
      jama: [{ itemTypeId: 'gold-bread', weight: '74.920', purity: '100' }],
    },
  });
  data = await api.snapshot(token);
  const bill = data.bills.find((b) => b.id === id)!;
  const html = renderToStaticMarkup(createElement(DocumentPrint, { bill, data }));
  for (const text of [
    'ROUGH ESTIMATE',
    'NOT A TAX INVOICE',
    '9000012345',
    'Example street, Varanasi',
    'Amount',
    'Item',
    'Weight',
    'Tunch',
    'Jama Detail',
    'Badla',
    '-53.658',
    '-4900.00',
  ])
    assert.ok(html.includes(text), `Missing receipt content: ${text}`);
  assert.equal(bill.details.rough?.finalFine, '-53.658104');
});

it('renders a GST invoice with issued contacts and tax totals after profile edits', async () => {
  const api = createDemoApi();
  const token = 'browser-preview';
  const id = await api.postBill(token, {
    requestId: crypto.randomUUID(),
    kind: 'sale',
    documentType: 'gst',
    date: businessDate(),
    partyId: 'aarav',
    lines: [{ itemTypeId: 'gold-batiya', weight: '4', purity: '99.9' }],
    payment: '0',
    paymentMode: 'cash',
    note: 'Tax invoice example',
    rough: null,
    tax: { placeOfSupply: '09', supplierInvoiceNumber: '', lines: [{ hsn: '7108', gstRate: '3' }] },
  });
  let data = await api.snapshot(token);
  await api.saveShop(token, {
    ...data.shop,
    name: 'Changed shop name',
    address: 'Changed address',
  });
  data = await api.snapshot(token);
  const bill = data.bills.find((b) => b.id === id)!;
  const html = renderToStaticMarkup(createElement(DocumentPrint, { bill, data }));
  for (const text of [
    'TAX INVOICE',
    'GSTIN',
    '7108',
    'CGST',
    'SGST',
    'Place of supply',
    'Authorised signatory',
    'Karivo Bullion',
    'Sample shop, Varanasi',
  ])
    assert.ok(html.includes(text), `Missing invoice content: ${text}`);
  assert.ok(!html.includes('Changed shop name'));
  assert.equal(bill.total, '33956.02');
  assert.equal(bill.details.tax?.cgst, '494.51');
});

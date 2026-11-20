import { after, afterEach, beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// A separate in-memory DOM exercises the real App and its preview API without
// opening the owner's desktop records or interrupting their browser session.
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
for (const key of [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLSelectElement',
  'HTMLTextAreaElement',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
] as const)
  Object.defineProperty(globalThis, key, {
    value: key === 'window' ? dom.window : dom.window[key],
    configurable: true,
    writable: true,
  });
Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true });

const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { default: App } = await import('../App');
const { api } = await import('./api');
const { createDemoApi } = await import('./demo');
let root: ReturnType<typeof createRoot>;

function button(name: string, scope: ParentNode = document): HTMLButtonElement {
  const element = [...scope.querySelectorAll('button')].find(
    (b) =>
      b.textContent?.replace(/\s+/g, ' ').trim() === name ||
      b.getAttribute('aria-label') === name ||
      b.querySelector(':scope > strong')?.textContent === name,
  );
  assert.ok(element, `Button not found: ${name}`);
  return element;
}
function field(
  name: string,
  scope: ParentNode = document,
): HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  const label = [...scope.querySelectorAll('label')].find(
    (l) => l.querySelector(':scope > span')?.textContent === name,
  );
  const input = label?.querySelector('input,select,textarea');
  assert.ok(input, `Field not found: ${name}`);
  return input as ReturnType<typeof field>;
}
async function click(name: string) {
  await act(async () => {
    button(name).click();
  });
}
async function fill(name: string, value: string, scope: ParentNode = document) {
  const input = field(name, scope);
  const prototype =
    input instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(
      new dom.window.Event(input instanceof HTMLSelectElement ? 'change' : 'input', {
        bubbles: true,
      }),
    );
  });
}
function dialog() {
  const element = document.querySelector('[role=dialog]');
  assert.ok(element);
  return element;
}
function editor() {
  const element = document.querySelector('.quick-party-editor');
  assert.ok(element);
  return element;
}
beforeEach(async () => {
  Object.assign(api, createDemoApi());
  document.body.innerHTML = '<div id="app"></div>';
  root = createRoot(document.getElementById('app')!);
  await act(async () => {
    root.render(createElement(App));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
});
after(() => dom.window.close());

it('adds and selects a party in a sale, keeps the bill draft, and shares the saved name/mobile with purchases and the party page', async () => {
  await click('New sale');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '1.250');
  await fill('Tunch (%)', '99.9');
  await fill('Notes / reference', 'Keep this unfinished sale');
  await click('Add new customer / supplier');
  assert.equal(button('Post temporary bill').disabled, true);
  await click('Save & select');
  assert.ok(editor());
  await fill('Customer / supplier name', '  Shared Trading Partner  ', editor());
  await fill('Mobile number', ' 9876543210 ', editor());
  await act(async () => {
    field('Mobile number', editor()).dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
  });
  assert.ok(dialog());
  assert.equal(document.querySelector('.quick-party-editor'), null);
  const data = await api.snapshot('browser-preview');
  const party = data.parties.find((p) => p.name === 'Shared Trading Partner');
  assert.equal(data.bills.length, 4, 'Saving a party must not post the bill');
  assert.ok(party);
  assert.equal(party.phone, '9876543210');
  assert.equal(field('Customer').value, party.id);
  assert.equal(field('Weight (g)').value, '1.250');
  assert.equal(field('Tunch (%)').value, '99.9');
  assert.equal(field('Notes / reference').value, 'Keep this unfinished sale');
  assert.equal(button('Post temporary bill').disabled, false);
  await click('Close dialog');
  await click('Customers & suppliers');
  const row = [...document.querySelectorAll('tbody tr')].find((r) =>
    r.textContent?.includes(party.name),
  );
  assert.ok(row?.textContent?.includes(party.phone));
  await click('Overview');
  await click('New purchase');
  const supplier = field('Supplier') as HTMLSelectElement;
  assert.ok(
    [...supplier.options].some(
      (option) => option.value === party.id && option.text.includes(party.phone),
    ),
  );
  await fill('Supplier', party.id);
  assert.ok(document.querySelector('.customer-contact')?.textContent?.includes(party.name));
});

it('keeps duplicate-name errors inside the draft and cancels quick creation without saving', async () => {
  await click('New purchase');
  await fill('Supplier', 'mehta');
  await fill('Weight (g)', '12.345');
  const before = (await api.snapshot('browser-preview')).parties.length;
  await click('Add new customer / supplier');
  await fill('Customer / supplier name', 'mehta bullion', editor());
  await fill('Mobile number', '9999999999', editor());
  await click('Save & select');
  assert.match(editor().textContent ?? '', /already exists/);
  assert.equal(field('Weight (g)').value, '12.345');
  assert.equal(field('Supplier').value, 'mehta');
  await click('Cancel adding party');
  assert.equal(document.querySelector('.quick-party-editor'), null);
  assert.equal((await api.snapshot('browser-preview')).parties.length, before);
  assert.equal(field('Supplier').value, 'mehta');
});

it('posts a purchase and a sale against the same new party without creating role-specific duplicates', async () => {
  await click('New purchase');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '10');
  await fill('Tunch (%)', '99.9');
  await click('Add new customer / supplier');
  await fill('Customer / supplier name', 'Both Roles', editor());
  await fill('Mobile number', '9000000001', editor());
  await click('Save & select');
  const partyId = field('Supplier').value;
  await click('Post temporary bill');
  assert.equal(document.querySelector('[role=dialog]'), null);
  await click('New sale');
  await fill('Customer', partyId);
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '1');
  await fill('Tunch (%)', '99.9');
  await click('Post temporary bill');
  const data = await api.snapshot('browser-preview');
  assert.equal(data.parties.filter((p) => p.name === 'Both Roles').length, 1);
  assert.deepEqual(
    data.bills
      .filter((b) => b.partyId === partyId)
      .map((b) => b.kind)
      .sort(),
    ['purchase', 'sale'],
  );
  assert.equal(data.parties.find((p) => p.id === partyId)?.balances.saleGold, '0');
  assert.equal(data.parties.find((p) => p.id === partyId)?.balances.purchaseGold, '0');
  assert.equal(data.parties.find((p) => p.id === partyId)?.balances.saleCash, '8241.75');
  assert.equal(data.parties.find((p) => p.id === partyId)?.balances.purchaseCash, '82417.50');
});

it('accepts address/GST details during quick creation and preserves the genuine invoice draft', async () => {
  await click('New sale');
  await click('Genuine GST bill');
  await click('Add new customer / supplier');
  assert.equal(editor().querySelector('details')?.open, true);
  await fill('Customer / supplier name', 'GST Quick Customer', editor());
  await fill('Mobile number', '9000000002', editor());
  await fill('Address', 'Example street, Varanasi', editor());
  await fill('GST state code', '09', editor());
  await click('Save & select');
  assert.equal(field('Place of supply · state code').value, '09');
  assert.equal(button('Genuine GST bill').className, 'selected');
  assert.ok(
    document.querySelector('.customer-contact')?.textContent?.includes('Example street, Varanasi'),
  );
  const data = await api.snapshot('browser-preview');
  assert.equal(data.parties.find((p) => p.name === 'GST Quick Customer')?.stateCode, '09');
});

it('retries a saved party after a failed workspace refresh without inserting it twice', async () => {
  await click('New sale');
  await click('Add new customer / supplier');
  await fill('Customer / supplier name', 'Retry Partner', editor());
  await fill('Mobile number', '9000000003', editor());
  const snapshot = api.snapshot;
  let fail = true;
  api.snapshot = async (token) => {
    if (fail) {
      fail = false;
      throw new Error('Temporary refresh failure');
    }
    return snapshot(token);
  };
  await click('Save & select');
  assert.match(editor().textContent ?? '', /Temporary refresh failure/);
  await click('Save & select');
  assert.equal(document.querySelector('.quick-party-editor'), null);
  assert.equal(
    (await api.snapshot('browser-preview')).parties.filter((p) => p.name === 'Retry Partner')
      .length,
    1,
  );
  assert.ok(field('Customer').value);
});

it('prices a temporary line automatically and shows fine weight even when the selected date has no rate', async () => {
  await click('New purchase');
  await fill('Supplier', 'mehta');
  await fill('Item type', 'gold-batiya');
  assert.equal(field('Rate per fine gram (₹)').value, '');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '10');
  await fill('Tunch (%)', '99');
  assert.equal(field('Cash amount (₹)').value, '81675.00');
  assert.equal((field('Cash amount (₹)') as HTMLInputElement).readOnly, true);
  assert.match(document.querySelector('.line-calculation')!.textContent!, /9\.9 g/);
  assert.match(document.querySelector('.bill-total')!.textContent!, /81,675\.00/);
  await fill('Bill date', '2099-01-01');
  assert.equal(field('Cash amount (₹)').value, '81675.00');
  await fill('Rate per fine gram (₹)', '');
  assert.equal(field('Cash amount (₹)').value, '');
  assert.match(document.querySelector('.line-calculation')!.textContent!, /9\.9 g/);
  assert.match(dialog().textContent!, /Enter the gold rate per fine gram on this bill/);
  await fill('Rate per fine gram (₹)', '6000');
  assert.equal(field('Cash amount (₹)').value, '59400.00');
  await click('Post temporary bill');
  const data = await api.snapshot('browser-preview');
  assert.equal(data.bills[0].lines[0].rate, '6000.00');
  assert.equal(
    data.rates.some((rate) => rate.date === '2099-01-01'),
    false,
  );
  await click('Rate history');
  await click('All dates');
  await fill('Rate source', 'purchase');
  assert.ok(document.querySelector('.rate-history-chart'));
  assert.match(document.querySelector('.rate-records-panel')!.textContent!, /6,000\.00/);
  await fill('History metal', 'silver');
  assert.match(document.querySelector('.rate-records-panel')!.textContent!, /98\.50/);
  assert.doesNotMatch(document.querySelector('.rate-records-panel')!.textContent!, /6,000\.00/);
});

it('adds Badla cash, deducts Jama cash, and posts the adjusted value with no second metal debt', async () => {
  await click('New purchase');
  await fill('Supplier', 'mehta');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '10');
  await fill('Tunch (%)', '50');
  await fill('Badla (%)', '10');
  await click('Add Jama metal');
  const jama = document.querySelector('.jama-input')!;
  await fill('Jama item', 'gold-batiya', jama);
  await fill('Weight (g)', '1', jama);
  await fill('Tunch (%)', '99.9', jama);
  assert.match(document.querySelector('.bill-total')!.textContent!, /37,133\.25/);
  await fill('Cash paid now (₹)', '133.25');
  await click('Post temporary bill');
  assert.equal(document.querySelector('[role=dialog]'), null);
  const data = await api.snapshot('browser-preview');
  const bill = data.bills[0];
  assert.equal(bill.total, '37133.25');
  assert.equal(bill.details.rough?.cashSettlement?.badlaCash, '4125.00');
  assert.equal(bill.details.rough?.cashSettlement?.jamaCash, '8241.75');
  assert.equal(bill.details.rough?.cashSettlement?.netFine, '4.501');
  assert.equal(data.parties.find((p) => p.id === 'mehta')!.balances.purchaseCash, '361175.00');
  assert.equal(data.parties.find((p) => p.id === 'mehta')!.balances.purchaseGold, '0');
});

it('shares an entered rate across temporary bill items and clears it when switching metals', async () => {
  await click('New purchase');
  await fill('Supplier', 'mehta');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '10');
  await fill('Tunch (%)', '50');
  await fill('Rate per fine gram (₹)', '6000');
  await click('Add another item');
  const lines = document.querySelectorAll('.bill-lines .bill-line');
  await fill('Item type', 'gold-bread', lines[1]);
  await fill('Weight (g)', '1', lines[1]);
  await fill('Tunch (%)', '100', lines[1]);
  assert.equal(field('Rate per fine gram (₹)', lines[1]).value, '6000');
  await fill('Rate per fine gram (₹)', '6500', lines[0]);
  assert.equal(field('Rate per fine gram (₹)', lines[1]).value, '6500');
  assert.match(document.querySelector('.bill-total')!.textContent!, /39,000\.00/);
  await fill('Item type', 'silver-batiya', lines[1]);
  assert.equal(field('Rate per fine gram (₹)', lines[1]).value, '');
});

it('still offers metal-account settlement for fine-metal trades', async () => {
  await click('New purchase');
  await fill('Settlement', 'metal');
  await fill('Supplier', 'mehta');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '10');
  await fill('Tunch (%)', '50');
  assert.equal(field('Cash amount / charge (₹)').value, '0');
  await click('Post temporary bill');
  const data = await api.snapshot('browser-preview');
  assert.equal(data.bills[0].details.rough?.cashSettlement, null);
  assert.equal(data.parties.find((p) => p.id === 'mehta')!.balances.purchaseGold, '5');
});

it('edits a shared party name and phone without adding a duplicate or changing balances and issued bills', async () => {
  const before = await api.snapshot('browser-preview');
  const original = before.parties.find((p) => p.id === 'mehta')!;
  const issued = before.bills.filter((b) => b.partyId === original.id);
  await click('Customers & suppliers');
  await click('Edit Mehta Bullion');
  assert.equal(field('Customer / supplier name').value, original.name);
  assert.equal(field('Phone number').value, original.phone);
  await fill('Customer / supplier name', 'Mehta Gold & Silver');
  await fill('Phone number', '9876501234');
  await click('Save changes');
  assert.equal(document.querySelector('[role=dialog]'), null);
  const after = await api.snapshot('browser-preview');
  const updated = after.parties.find((p) => p.id === original.id)!;
  assert.equal(updated.name, 'Mehta Gold & Silver');
  assert.equal(updated.phone, '9876501234');
  assert.equal(after.parties.length, before.parties.length);
  assert.deepEqual(updated.balances, original.balances);
  assert.deepEqual(
    after.bills.filter((b) => b.partyId === original.id),
    issued,
  );
  const row = [...document.querySelectorAll('tbody tr')].find((r) =>
    r.textContent?.includes(updated.name),
  );
  assert.ok(row?.textContent?.includes(updated.phone));
  await click('Overview');
  await click('New purchase');
  const supplier = field('Supplier') as HTMLSelectElement;
  assert.ok(
    [...supplier.options].some(
      (o) =>
        o.value === original.id && o.text.includes(updated.name) && o.text.includes(updated.phone),
    ),
  );
});

it('keeps duplicate-name edit errors in the dialog and displays the three-hour backup policy', async () => {
  const original = (await api.snapshot('browser-preview')).parties.find((p) => p.id === 'mehta')!;
  await click('Customers & suppliers');
  await click('Edit Mehta Bullion');
  await fill('Customer / supplier name', 'Aarav Jewellers');
  await fill('Phone number', '9000000000');
  await click('Save changes');
  assert.match(dialog().textContent!, /already exists/);
  assert.deepEqual(
    (await api.snapshot('browser-preview')).parties.find((p) => p.id === 'mehta'),
    original,
  );
  await click('Close dialog');
  await click('Backups & recovery');
  assert.match(document.getElementById('main-content')!.textContent!, /every 3 hours/);
  assert.match(document.getElementById('main-content')!.textContent!, /2 days \(48 hours\)/);
});

it('searches Transactions by name/mobile and combines the query with sale/purchase and date filters', async () => {
  await click('Transactions');
  const input = document.querySelector<HTMLInputElement>(
    '[aria-label="Search transactions by name or mobile"]',
  )!;
  assert.ok(input);
  const search = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
  };
  const rows = () => [...document.querySelectorAll('#main-content tbody tr')];
  await search('  MEHTA  ');
  assert.equal(rows().length, 1);
  assert.match(rows()[0].textContent!, /Mehta Bullion/);
  await search('9876543210');
  assert.equal(rows().length, 1);
  assert.equal(
    document.querySelector<HTMLInputElement>('[aria-label="Search transactions"]')!.value,
    '9876543210',
  );
  await search('+91 (98765) 43210');
  assert.equal(rows().length, 1);
  await click('Sales');
  assert.equal(rows().length, 0);
  await click('Purchases');
  assert.equal(rows().length, 1);
  const from = document.querySelector<HTMLInputElement>('.date-filters input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      from,
      '2099-01-01',
    );
    from.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  assert.equal(rows().length, 0);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(from, '');
    from.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await click('All transactions');
  await search('aarav');
  assert.equal(rows().length, 2);
  await search('no matching party');
  assert.equal(rows().length, 0);
  await search('');
  assert.equal(rows().length, 4);
});

it('sets opening cash once and carries daily physical cash through purchase payments and sale receipts', async () => {
  await click('Cash book');
  assert.match(document.getElementById('main-content')!.textContent!, /Set your opening cash/);
  await fill('Opening cash (₹)', '1000.00');
  await click('Set opening cash');
  assert.equal(document.querySelector('.cashbook-opening'), null);
  assert.match(document.querySelector('.cashbook-stats')!.textContent!, /1,000\.00/);
  await click('Overview');
  await click('New purchase');
  await fill('Supplier', 'mehta');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '1');
  await fill('Tunch (%)', '99.9');
  await fill('Cash paid now (₹)', '200');
  await click('Post temporary bill');
  await click('New sale');
  await fill('Customer', 'aarav');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '0.5');
  await fill('Tunch (%)', '99.9');
  await fill('Cash received now (₹)', '500');
  await click('Post temporary bill');
  await click('Cash book');
  const cards = [...document.querySelectorAll('.cashbook-stats .stat-card')];
  assert.match(cards[1].textContent!, /500\.00/);
  assert.match(cards[2].textContent!, /200\.00/);
  assert.match(cards[3].textContent!, /1,300\.00/);
  await click('Next cash-book day');
  assert.match(document.querySelector('.cashbook-table')!.textContent!, /No cash movements/);
  assert.match(document.querySelector('.cashbook-stats .stat-card')!.textContent!, /1,300\.00/);
  assert.equal((await api.snapshot('browser-preview')).cashOpening!.amount, '1000.00');
});

it('shows Badla only for gold purchases and clears it when switching to silver', async () => {
  await click('New purchase');
  await fill('Supplier', 'mehta');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  await fill('Weight (g)', '10');
  await fill('Tunch (%)', '50');
  await fill('Badla (%)', '0.3');
  assert.match(dialog().textContent!, /15 mg/);
  assert.match(dialog().textContent!, /customer’s payout/);
  await fill('Item type', 'silver-batiya');
  await fill('Rate per fine gram (₹)', '98.50');
  assert.doesNotMatch(dialog().textContent!, /badla/i);
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  assert.equal(field('Badla (%)').value, '0');
  await fill('Badla (%)', '0.3');
  await fill('Item type', 'silver-batiya');
  await fill('Rate per fine gram (₹)', '98.50');
  await click('Post temporary bill');
  const data = await api.snapshot('browser-preview');
  const bill = data.bills[0];
  assert.equal(bill.details.rough?.metal, 'silver');
  assert.equal(bill.details.rough?.badlaFine, '0');
  assert.equal(bill.details.rough?.cashSettlement?.badlaCash, '0.00');
  await click('New sale');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '8250');
  assert.doesNotMatch(dialog().textContent!, /badla/i);
  await fill('Item type', 'silver-batiya');
  await fill('Rate per fine gram (₹)', '98.50');
  assert.doesNotMatch(dialog().textContent!, /badla/i);
});

it('records custom shop expenses, deducts only cash from the cash book and cancels mistakes with a reason', async () => {
  await click('Cash book');
  await fill('Opening cash (₹)', '1000');
  await click('Set opening cash');
  await click('Expenses');
  await click('New expense');
  for (const category of ['AC', 'Fan', 'Rent', 'Salaries', 'Tea', 'Snacks'])
    assert.ok(document.querySelector(`datalist option[value="${category}"]`));
  await fill('Expense category', 'Tea');
  await fill('Expense amount (₹)', '50.25');
  await fill('Paid to (optional)', 'Tea seller');
  await click('Save expense');
  assert.match(document.querySelector('.expense-stats')!.textContent!, /50\.25/);
  assert.match(document.querySelector('.expense-table')!.textContent!, /Tea seller/);
  await click('New expense');
  await fill('Expense category', 'Security service');
  await fill('Expense amount (₹)', '500');
  await fill('Payment mode', 'upi');
  await click('Save expense');
  await click('Cash book');
  assert.match(document.querySelectorAll('.cashbook-stats .stat-card')[3].textContent!, /949\.75/);
  assert.match(document.querySelector('.cashbook-table')!.textContent!, /Expense paid/);
  await click('Expenses');
  await fill('Filter category', 'Security service');
  assert.match(document.querySelectorAll('.expense-stats .stat-card')[0].textContent!, /500\.00/);
  assert.match(document.querySelectorAll('.expense-stats .stat-card')[1].textContent!, /0\.00/);
  await fill('Filter category', '');
  await click('Cancel expense for Tea');
  await fill('Cancellation reason', 'Entered twice');
  await click('Confirm cancellation');
  assert.match(document.querySelector('.expense-table')!.textContent!, /Entered twice/);
  assert.match(document.querySelectorAll('.expense-stats .stat-card')[0].textContent!, /500\.00/);
  await click('Cash book');
  assert.match(
    document.querySelectorAll('.cashbook-stats .stat-card')[3].textContent!,
    /1,000\.00/,
  );
  assert.equal((await api.snapshot('browser-preview')).expenses.length, 2);
});

it('shows the remaining stock source invoices after FIFO consumption and opens the matching bill', async () => {
  for (let i = 0; i < 2; i++) {
    await click('New purchase');
    await fill('Supplier', 'mehta');
    await fill('Item type', 'gold-batiya');
    await fill('Rate per fine gram (₹)', '6000');
    await fill('Weight (g)', '10');
    await fill('Tunch (%)', '50');
    await click('Post temporary bill');
  }
  const received = await api.snapshot('browser-preview');
  const initial = received.stock.find(
    (stock) => stock.itemTypeId === 'gold-batiya' && stock.purity === '50',
  )!;
  assert.equal(initial.sources.length, 2);
  const secondInvoice = initial.sources[1].billNumber!;
  await click('New sale');
  await fill('Customer', 'aarav');
  await fill('Item type', 'gold-batiya');
  await fill('Rate per fine gram (₹)', '6100');
  await fill('Weight (g)', '12');
  await fill('Tunch (%)', '50');
  await click('Post temporary bill');
  const remaining = (await api.snapshot('browser-preview')).stock.find(
    (stock) => stock.itemTypeId === 'gold-batiya' && stock.purity === '50',
  )!;
  assert.equal(remaining.weight, '8');
  assert.equal(remaining.sources.length, 1);
  assert.equal(remaining.sources[0].billNumber, secondInvoice);
  await click('Stock & inventory');
  const row = [...document.querySelectorAll('tbody tr')].find(
    (row) => row.querySelector('td')?.textContent === 'Batiya' && row.textContent?.includes('50%'),
  )!;
  const details = row.querySelector('details')!;
  await act(async () => {
    details.open = true;
  });
  assert.match(details.textContent!, /Mehta Bullion/);
  assert.match(details.textContent!, /Remaining: 8 g/);
  await click(secondInvoice);
  assert.match(dialog().textContent!, new RegExp(secondInvoice));
  assert.match(dialog().textContent!, /Mehta Bullion/);
});

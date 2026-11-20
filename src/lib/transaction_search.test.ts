import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoApi } from './demo';
import { matchesTransactionSearch } from './transaction_search';

it('matches full and partial party names regardless of case or surrounding whitespace', async () => {
  const data = await createDemoApi().snapshot('browser-preview');
  const bill = data.bills.find((b) => b.partyId === 'mehta')!;
  const party = data.parties.find((p) => p.id === bill.partyId)!;
  for (const query of ['', '  ', '  MEHTA  ', 'Mehta Bullion', 'bull'])
    assert.ok(matchesTransactionSearch(bill, party, query), query);
  assert.ok(!matchesTransactionSearch(bill, party, 'Unknown customer'));
});

it('matches mobile numbers and partial digits while ignoring phone formatting', async () => {
  const data = await createDemoApi().snapshot('browser-preview');
  const bill = data.bills.find((b) => b.partyId === 'mehta')!;
  const party = data.parties.find((p) => p.id === bill.partyId)!;
  for (const query of ['9876543210', '98765', '+91 (98765) 43210', '98765-43210'])
    assert.ok(matchesTransactionSearch(bill, party, query), query);
  assert.ok(!matchesTransactionSearch(bill, party, '7000000000'));
  assert.ok(!matchesTransactionSearch(bill, party, 'unrelated 98765'));
});

it('finds historical bills by either current or issued contact details after a party edit', async () => {
  const data = await createDemoApi().snapshot('browser-preview');
  const bill = data.bills.find((b) => b.partyId === 'mehta')!;
  const party = data.parties.find((p) => p.id === bill.partyId)!;
  const changed = { ...party, name: 'Renamed Gold Trader', phone: '90000 11111' };
  for (const query of ['Renamed Gold', '9000011111', 'Mehta Bullion', '9876543210'])
    assert.ok(matchesTransactionSearch(bill, changed, query), query);
  assert.ok(matchesTransactionSearch(bill, undefined, '9876543210'));
  assert.ok(
    !matchesTransactionSearch(
      { ...bill, details: { ...bill.details, party: null } },
      undefined,
      '9876543210',
    ),
  );
});

it('keeps bill-number and item-name search available for older records without issued contacts', async () => {
  const data = await createDemoApi().snapshot('browser-preview');
  const bill = data.bills.find((b) => b.partyId === 'mehta')!;
  const legacy = { ...bill, details: { ...bill.details, party: null } };
  const party = data.parties.find((p) => p.id === bill.partyId)!;
  for (const query of [bill.number, 'Batiya', '9876543210'])
    assert.ok(matchesTransactionSearch(legacy, party, query), query);
  assert.ok(!matchesTransactionSearch(legacy, party, '---'));
});

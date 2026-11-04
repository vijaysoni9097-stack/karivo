import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { emptyBalances, fixedGrams, roughSummary, taxAmounts } from './billing';
import type { BillLine, Party } from '../types';
describe('GST and receipt calculations', () => {
  it('splits intrastate GST and keeps IGST separate', () => {
    assert.deepEqual(taxAmounts(3000000n, '3', false), {
      cgst: 45000n,
      sgst: 45000n,
      igst: 0n,
      total: 90000n,
    });
    assert.deepEqual(taxAmounts(3000000n, '3', true), {
      cgst: 0n,
      sgst: 0n,
      igst: 90000n,
      total: 90000n,
    });
    assert.throws(() => taxAmounts(10000n, '100.01', false));
  });
  it('rounds each component half up in paise', () => {
    assert.deepEqual(taxAmounts(1n, '100', false), { cgst: 1n, sgst: 1n, igst: 0n, total: 2n });
  });
  it('carries the photo-style cash and metal balances separately', () => {
    const party: Party = {
      id: 'party',
      name: 'Sample customer',
      phone: '1',
      address: 'Address',
      gstin: '',
      stateCode: '09',
      receivable: '0.00',
      payable: '0.00',
      opening: emptyBalances(),
      balances: { ...emptyBalances(), purchaseCash: '-4900.00', purchaseGold: '-60.615' },
    };
    const line: BillLine = {
      id: 'line',
      itemTypeId: 'raw',
      itemName: 'Kachha sona',
      metal: 'gold',
      weight: '81.632',
      purity: '100',
      fineWeight: '81.632',
      rate: '6000',
      value: '0.00',
    };
    const jama: BillLine = {
      ...line,
      id: 'jama',
      itemTypeId: 'bread',
      itemName: 'Bread',
      weight: '74.920',
      fineWeight: '74.920',
    };
    const receipt = roughSummary([line], '0.300', [jama], party, 'purchase', '0');
    assert.equal(receipt.badlaFine, '0.244896');
    assert.equal(receipt.finalCash, '-4900.00');
    assert.equal(receipt.finalFine, '-53.658104');
    assert.equal(fixedGrams(receipt.finalFine), '-53.658');
    assert.equal(fixedGrams('-0.00000001'), '-0.000');
    assert.throws(() =>
      roughSummary([line], '0', [{ ...jama, metal: 'silver' }], party, 'purchase', '0'),
    );
  });
});

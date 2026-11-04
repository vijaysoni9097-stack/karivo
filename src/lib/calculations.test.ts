import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { businessDate, calculate, outstanding, totalMoney } from './calculations';

describe('fine-metal pricing', () => {
  it('prices the agreed 10 g / 50% example using fine grams', () => {
    assert.deepEqual(calculate('10', '50', '6000'), {
      fineWeight: '5',
      value: '30000.00',
      paise: 3_000_000n,
    });
  });
  it('keeps precision before rounding each monetary line half up', () => {
    assert.equal(calculate('0.001', '0.001', '1000000').fineWeight, '0.00000001');
    assert.equal(calculate('0.001', '50', '10').value, '0.01');
    assert.equal(calculate('0.001', '49.999', '10').value, '0.00');
    assert.equal(totalMoney(['0.01', '0.01']), '0.02');
  });
  it('rejects invalid precision, non-finite numbers, negatives, and excess purity', () => {
    for (const input of ['-1', 'NaN', 'Infinity', '1e3', '1.0001', '']) {
      assert.throws(() => calculate(input, '50', '6000'));
    }
    assert.throws(() => calculate('10', '100.001', '6000'));
    assert.throws(() => calculate('10', '0', '6000'));
    assert.throws(() => calculate('10', '50', '0'));
  });
  it('calculates remaining balances without floating point error', () => {
    assert.equal(outstanding('0.30', '0.10'), '0.20');
  });
  it('uses the shop timezone rather than the host timezone', () => {
    assert.equal(businessDate(new Date('2026-11-03T20:00:00Z')), '2026-11-04');
  });
});

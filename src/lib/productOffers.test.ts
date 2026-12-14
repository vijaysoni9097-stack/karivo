import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cacheProductOffers, fetchProductOffers, offerHref, readCachedProductOffers, type ProductOffer } from './productOffers';

class MemoryStorage {
  private values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const today = new Date().toISOString().slice(0, 10);
const offer: ProductOffer = {
  id: 'offer-1', title: 'Seasonal offer', message: 'A display-only announcement.',
  startDate: today, endDate: today, targetApps: ['karivo'], ctaLabel: 'Learn more', ctaLink: '/pricing',
};

test('offers are validated for Karivo and relative links resolve to the public site', async () => {
  const items = await fetchProductOffers(async () => new Response(JSON.stringify({ items: [offer] }), { status: 200 }));
  assert.deepEqual(items, [offer]);
  assert.equal(offerHref('/pricing'), 'https://www.engineersquare.in/pricing');
  await assert.rejects(() => fetchProductOffers(async () => new Response(JSON.stringify({
    items: [{ ...offer, ctaLink: 'javascript:alert(1)' }],
  }), { status: 200 })), /invalid/i);
});

test('cache persists valid offers and excludes dates outside the current window', () => {
  const storage = new MemoryStorage();
  assert.equal(cacheProductOffers([offer], storage as unknown as Storage), true);
  assert.deepEqual(readCachedProductOffers(storage as unknown as Storage), [offer]);
  storage.setItem('karivo.product-offers.v1', JSON.stringify({ version: 1, items: [{ ...offer, endDate: '2000-01-01' }] }));
  assert.deepEqual(readCachedProductOffers(storage as unknown as Storage), []);
});

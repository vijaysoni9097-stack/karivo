export interface ProductOffer {
  id: string;
  title: string;
  message: string;
  startDate: string;
  endDate: string;
  targetApps: string[];
  ctaLabel: string | null;
  ctaLink: string | null;
}

const APP_ID = 'karivo';
const CACHE_KEY = 'karivo.product-offers.v1';
const API_URL = import.meta.env?.VITE_ENGINEERSQUARE_OFFERS_URL || 'https://www.engineersquare.in/api/offers';

function isOffer(value: unknown): value is ProductOffer {
  if (!value || typeof value !== 'object') return false;
  const offer = value as Record<string, unknown>;
  return typeof offer.id === 'string' && offer.id.length <= 64
    && typeof offer.title === 'string' && offer.title.length > 0 && offer.title.length <= 120
    && typeof offer.message === 'string' && offer.message.length > 0 && offer.message.length <= 2000
    && typeof offer.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(offer.startDate)
    && typeof offer.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(offer.endDate)
    && Array.isArray(offer.targetApps)
    && offer.targetApps.includes(APP_ID)
    && (offer.ctaLabel === null || typeof offer.ctaLabel === 'string')
    && (offer.ctaLink === null || (typeof offer.ctaLink === 'string'
      && ((offer.ctaLink.startsWith('/') && !offer.ctaLink.startsWith('//')) || /^https:\/\//i.test(offer.ctaLink))));
}

function currentOffers(items: ProductOffer[], now = new Date()): ProductOffer[] {
  const today = now.toISOString().slice(0, 10);
  return items.filter(item => item.startDate <= today && item.endDate >= today);
}

export function readCachedProductOffers(storage: Storage | undefined = globalThis.localStorage): ProductOffer[] {
  if (!storage) return [];
  try {
    const parsed: unknown = JSON.parse(storage.getItem(CACHE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || (parsed as { version?: unknown }).version !== 1
        || !Array.isArray((parsed as { items?: unknown }).items)) return [];
    return currentOffers((parsed as { items: unknown[] }).items.filter(isOffer));
  } catch {
    return [];
  }
}

export function cacheProductOffers(items: ProductOffer[], storage: Storage | undefined = globalThis.localStorage): boolean {
  if (!storage) return false;
  try {
    storage.setItem(CACHE_KEY, JSON.stringify({ version: 1, items }));
    return true;
  } catch {
    return false;
  }
}

export async function fetchProductOffers(fetcher: typeof fetch = fetch): Promise<ProductOffer[]> {
  const url = new URL(API_URL);
  url.searchParams.set('product', APP_ID);
  const response = await fetcher(url, { method: 'GET', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Offers request failed (${response.status}).`);
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object' || !Array.isArray((body as { items?: unknown }).items)
      || !(body as { items: unknown[] }).items.every(isOffer)) {
    throw new Error('The offers response is invalid.');
  }
  return currentOffers((body as { items: ProductOffer[] }).items);
}

export function offerHref(link: string): string {
  return link.startsWith('/') ? new URL(link, 'https://www.engineersquare.in').toString() : link;
}

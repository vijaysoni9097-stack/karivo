import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Gift, RefreshCw } from 'lucide-react';
import { cacheProductOffers, fetchProductOffers, offerHref, readCachedProductOffers, type ProductOffer } from '../lib/productOffers';

export function ProductOffers() {
  const [items, setItems] = useState<ProductOffer[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const offers = await fetchProductOffers();
      setItems(offers);
      setStatus(cacheProductOffers(offers) ? 'Offers updated. They are saved for offline viewing.' : 'Offers updated. Offline storage is unavailable on this device.');
    } catch (failure) {
      const cached = readCachedProductOffers();
      setItems(cached);
      if (cached.length) {
        setStatus('Offline: showing the latest saved offers that are still within their date range.');
      } else {
        setError(failure instanceof Error ? 'Offers could not be refreshed and no current saved offers are available.' : 'Offers could not be loaded.');
        setStatus('');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const intervalId = window.setInterval(() => void refresh(), 5 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [refresh]);

  return (
    <section>
      <header className="page-heading">
        <div>
          <div className="eyebrow">KARIVO · ENGINEER SQUARE</div>
          <h1>Offers & updates</h1>
          <p>Announcements from Engineer Square for Karivo users.</p>
        </div>
        <button className="button" type="button" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw size={17} /> {loading ? 'Checking…' : 'Refresh'}
        </button>
      </header>
      <p className="sr-only" role="status" aria-live="polite">{status || (loading ? 'Checking for offers.' : '')}</p>
      {status && <p className="panel" role="status">{status}</p>}
      {error && <p className="panel" role="alert">{error} Connect to the internet and retry.</p>}
      {!loading && !error && !items.length && <div className="panel"><Gift size={20} /><p>No current offers. Check again later.</p></div>}
      <div className="dashboard-grid">
        {items.map(item => (
          <article className="panel" key={item.id}>
            <div className="stat-top"><span className="eyebrow">OFFER</span><Gift size={19} aria-hidden="true" /></div>
            <h2>{item.title}</h2>
            <p className="offer-dates">{item.startDate} – {item.endDate}</p>
            <p className="offer-message">{item.message}</p>
            {item.ctaLabel && item.ctaLink && <a className="text-button" href={offerHref(item.ctaLink)} target="_blank" rel="noopener noreferrer">
              {item.ctaLabel} <ExternalLink size={15} />
            </a>}
          </article>
        ))}
      </div>
    </section>
  );
}

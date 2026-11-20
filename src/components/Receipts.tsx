import type { Bill, Snapshot } from '../types';
import { displayDate, money, outstanding, formatUnits, parseUnits } from '../lib/calculations';
import { signedUnits } from '../lib/billing';
import { fixedGrams } from '../lib/billing';

export function DocumentPrint({ bill, data }: { bill: Bill; data: Snapshot }) {
  const rough = bill.details.rough;
  const cash = rough?.cashSettlement;
  const tax = bill.details.tax;
  const party = bill.details.party;
  const showBadla =
    rough &&
    ((rough.metal === 'gold' && bill.kind === 'purchase') || parseUnits(rough.badlaFine, 8) > 0n);
  if (rough)
    return (
      <article className="rough-receipt">
        <div className="receipt-shop">{bill.details.shop?.name ?? data.shop.name}</div>
        <div className="receipt-top">
          <time>
            {new Intl.DateTimeFormat('en-IN', {
              timeZone: 'Asia/Kolkata',
              hour: '2-digit',
              minute: '2-digit',
              hour12: true,
            }).format(new Date(bill.createdAt))}
          </time>
          <strong>« ROUGH ESTIMATE »</strong>
          <span>{bill.number}</span>
        </div>
        <div className="receipt-customer">
          <strong>{bill.partyName}</strong>
          <time>{displayDate(bill.date)}</time>
        </div>
        {party && (
          <div className="receipt-contact">
            {party.phone && <div>Phone: {party.phone}</div>}
            {party.address && <div>{party.address}</div>}
          </div>
        )}
        <div className="receipt-stamp">
          {bill.kind === 'sale' ? 'SALE' : 'PURCHASE'} ·{' '}
          {bill.status === 'void' ? 'CANCELLED' : 'POSTED TO ACCOUNTS'} · NOT A TAX INVOICE
        </div>
        <table className="rough-table">
          <thead>
            <tr>
              <th>Amount</th>
              <th>Item</th>
              <th>Weight</th>
              <th>Tunch</th>
              <th>{rough.metal === 'gold' ? 'Gold' : 'Silver'}</th>
            </tr>
          </thead>
          <tbody>
            {bill.lines.map((line) => (
              <tr key={line.id}>
                <td>{Number(line.value) ? line.value : ''}</td>
                <td className="receipt-item">{line.itemName}</td>
                <td>{Number(line.weight).toFixed(3)}</td>
                <td>{Number(line.purity).toFixed(3)}</td>
                <td>{fixedGrams(line.fineWeight)}</td>
              </tr>
            ))}
            {showBadla && (
              <tr className="receipt-badla">
                <td>{cash?.badlaCash ?? ''}</td>
                <td>
                  <strong>Badla</strong>
                </td>
                <td colSpan={2}>
                  {fixedGrams(rough.itemFine)} × {Number(rough.badlaPercent).toFixed(3)}%
                </td>
                <td>{fixedGrams(rough.badlaFine)}</td>
              </tr>
            )}
            <tr className="receipt-total-row">
              <td>
                {cash
                  ? formatUnits(
                      parseUnits(cash.baseCash, 2) + parseUnits(cash.badlaCash, 2),
                      2,
                      false,
                    )
                  : Number(bill.total)
                    ? bill.total
                    : ''}
              </td>
              <td colSpan={3}>
                New Total <span>{Number(rough.enteredWeight).toFixed(3)} gm.</span>
              </td>
              <td>{fixedGrams(rough.newFine)}</td>
            </tr>
            <tr className="receipt-balance-row">
              <td>{rough.oldCash}</td>
              <td colSpan={3}>Old Balance</td>
              <td>{fixedGrams(rough.oldFine)}</td>
            </tr>
            <tr className="receipt-total-row">
              <td>
                {cash
                  ? formatUnits(
                      signedUnits(rough.combinedCash, 2) + parseUnits(cash.jamaCash, 2),
                      2,
                      false,
                    )
                  : rough.combinedCash}
              </td>
              <td colSpan={3}>Total</td>
              <td>{fixedGrams(rough.combinedFine)}</td>
            </tr>
            <tr className="receipt-jama-heading">
              <td />
              <td colSpan={4}>
                <strong>Jama Detail</strong>
              </td>
            </tr>
            {rough.jama.map((line) => (
              <tr key={line.id}>
                <td>{cash ? line.value : ''}</td>
                <td className="receipt-item">{line.itemName}</td>
                <td>{Number(line.weight).toFixed(3)}</td>
                <td>{Number(line.purity).toFixed(3)}</td>
                <td>{fixedGrams(line.fineWeight)}</td>
              </tr>
            ))}
            {!rough.jama.length && (
              <tr>
                <td />
                <td colSpan={4}>No Jama metal</td>
              </tr>
            )}
            {cash && (
              <tr>
                <td />
                <td colSpan={3}>Fine settled in cash @{cash.rate}/g</td>
                <td>-{fixedGrams(cash.netFine)}</td>
              </tr>
            )}
            <tr>
              <td>{Number(bill.paid) ? bill.paid : ''}</td>
              <td colSpan={4}>Cash {bill.kind === 'sale' ? 'received' : 'paid'} at posting</td>
            </tr>
            <tr className="receipt-final">
              <td>{rough.finalCash}</td>
              <td colSpan={3}>(BAKI) &nbsp; Final &nbsp; (BAKI)</td>
              <td>{fixedGrams(rough.finalFine)}</td>
            </tr>
          </tbody>
        </table>
        {bill.note && <p className="receipt-notes">{bill.note}</p>}
        <footer>
          Positive BAKI:{' '}
          {bill.kind === 'sale' ? 'customer owes the shop' : 'shop owes the supplier'}. Negative
          BAKI is the reverse.
          <br />
          {cash
            ? 'This bill settles in cash. Fine grams are pricing quantities; any old metal balance stays separate.'
            : 'Fine balances use full precision; printed weights are rounded to 0.001 g.'}
          {showBadla && (
            <>
              <br />
              Badla is an extra account benefit; it does not create physical stock.
            </>
          )}
        </footer>
      </article>
    );
  if (tax)
    return (
      <article className="gst-invoice">
        <header className="gst-invoice-header">
          <div>
            <h1>{tax.seller.name}</h1>
            <p className="preserve-lines">{tax.seller.address}</p>
            <p>Phone: {tax.seller.phone || '—'}</p>
            <strong>GSTIN: {tax.seller.gstin}</strong>
            <p>State code: {tax.seller.stateCode}</p>
          </div>
          <div>
            <h2>{bill.kind === 'sale' ? 'TAX INVOICE' : 'GST PURCHASE RECORD'}</h2>
            <strong>{bill.number}</strong>
            <p>Date: {displayDate(bill.date)}</p>
            {bill.kind === 'purchase' && (
              <p>
                Supplier invoice: <strong>{tax.supplierInvoiceNumber}</strong>
              </p>
            )}
            <p>Reverse charge: No</p>
            {bill.status === 'void' && <strong>CANCELLED</strong>}
          </div>
        </header>
        <div className="gst-buyer">
          <div>
            <h3>Bill to / Recipient</h3>
            <strong>{tax.buyer.name}</strong>
            <p className="preserve-lines">{tax.buyer.address}</p>
            <p>Phone: {tax.buyer.phone || '—'}</p>
            <p>GSTIN: {tax.buyer.gstin || 'Unregistered'}</p>
            <p>State code: {tax.buyer.stateCode || '—'}</p>
          </div>
          <div>
            <h3>Supply details</h3>
            <p>Place of supply: state {tax.placeOfSupply}</p>
            <p>Currency: INR · Unit: grams (GMS)</p>
            <p>
              {tax.seller.stateCode === tax.placeOfSupply
                ? 'Intrastate supply · CGST + SGST'
                : 'Interstate supply · IGST'}
            </p>
            <p>Rate basis: 100% fine-metal grams</p>
          </div>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Description / HSN</th>
                <th>Weight g</th>
                <th>Tunch %</th>
                <th>Fine g</th>
                <th>Rate / g</th>
                <th>Taxable ₹</th>
                <th>GST %</th>
                <th>CGST ₹</th>
                <th>SGST ₹</th>
                <th>IGST ₹</th>
              </tr>
            </thead>
            <tbody>
              {bill.lines.map((line, index) => {
                const t = tax.lines[index];
                return (
                  <tr key={line.id}>
                    <td>
                      <strong>{line.itemName}</strong>
                      <small>
                        {line.metal} · HSN {t.hsn}
                      </small>
                    </td>
                    <td>{line.weight}</td>
                    <td>{line.purity}</td>
                    <td>{line.fineWeight}</td>
                    <td>{line.rate}</td>
                    <td>{t.taxable}</td>
                    <td>{t.gstRate}</td>
                    <td>{t.cgst}</td>
                    <td>{t.sgst}</td>
                    <td>{t.igst}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="gst-totals">
          <p>
            <span>Taxable value</span>
            <strong>{money(tax.taxable)}</strong>
          </p>
          <p>
            <span>CGST</span>
            <strong>{money(tax.cgst)}</strong>
          </p>
          <p>
            <span>SGST / UTGST</span>
            <strong>{money(tax.sgst)}</strong>
          </p>
          <p>
            <span>IGST</span>
            <strong>{money(tax.igst)}</strong>
          </p>
          <p className="gst-grand-total">
            <span>Invoice total</span>
            <strong>{money(bill.total)}</strong>
          </p>
          <p>
            <span>{bill.kind === 'sale' ? 'Received' : 'Paid'}</span>
            <strong>{money(bill.paid)}</strong>
          </p>
          <p>
            <span>Outstanding</span>
            <strong>{money(outstanding(bill.total, bill.paid))}</strong>
          </p>
        </div>
        {bill.note && <p className="receipt-notes">{bill.note}</p>}
        <div className="gst-signature">
          For {tax.seller.name}
          <div />
          Authorised signatory
        </div>
        <footer>
          {bill.kind === 'purchase'
            ? 'Purchase accounting record. Retain the supplier-issued tax invoice.'
            : 'Supplier and recipient details, tax rates and values reflect the issued invoice.'}
        </footer>
      </article>
    );
  return (
    <article className="gst-invoice">
      <h2>{bill.number}</h2>
      <p>{bill.partyName}</p>
      <p>Existing bill · {money(bill.total)}</p>
    </article>
  );
}

import { useState } from 'react';
import { Info, Plus, Printer, Trash2 } from 'lucide-react';
import type {
  Bill,
  BillKind,
  BillLine,
  DocumentType,
  LineInput,
  OpeningBalances,
  Party,
  Shop,
  TaxLineInput,
} from '../types';
import type { FormProps } from './Forms';
import { api } from '../lib/api';
import {
  businessDate,
  calculate,
  formatUnits,
  grams,
  money,
  parseUnits,
} from '../lib/calculations';
import { emptyBalances, roughSummary, taxAmounts } from '../lib/billing';
import { Alert, Field, Submit, useFormAction } from './ui';
import { DocumentPrint } from './Receipts';

function Footer({ busy, label }: { busy: boolean; label: string }) {
  return (
    <footer className="form-footer">
      <small>Saved locally · audited changes</small>
      <Submit busy={busy}>{label}</Submit>
    </footer>
  );
}
function ContactFields({
  value,
  change,
}: {
  value: Pick<Shop, 'address' | 'phone' | 'gstin' | 'stateCode'>;
  change: (field: 'address' | 'phone' | 'gstin' | 'stateCode', value: string) => void;
}) {
  return (
    <>
      <Field label="Phone number">
        <input
          type="tel"
          value={value.phone}
          onChange={(e) => change('phone', e.target.value)}
          maxLength={40}
        />
      </Field>
      <Field label="Address">
        <textarea
          rows={3}
          value={value.address}
          onChange={(e) => change('address', e.target.value)}
          maxLength={500}
          placeholder="Street, area, city, district and PIN code"
        />
      </Field>
      <div className="form-grid">
        <Field label="GSTIN (if registered)">
          <input
            value={value.gstin}
            onChange={(e) => change('gstin', e.target.value.toUpperCase())}
            maxLength={15}
            placeholder="15-character GSTIN"
          />
        </Field>
        <Field label="GST state code" hint="Two digits, e.g. 09 for Uttar Pradesh.">
          <input
            value={value.stateCode}
            onChange={(e) => change('stateCode', e.target.value)}
            pattern="[0-9]{2}"
            maxLength={2}
            placeholder="09"
          />
        </Field>
      </div>
    </>
  );
}
export function PartyEditor({ data, token, complete, party }: { party?: Party } & FormProps) {
  const [value, setValue] = useState({
    name: party?.name ?? '',
    phone: party?.phone ?? '',
    address: party?.address ?? '',
    gstin: party?.gstin ?? '',
    stateCode: party?.stateCode ?? '',
  });
  const [opening, setOpening] = useState<OpeningBalances>(
    party ? { ...party.opening } : emptyBalances(),
  );
  const hasBills = !!party && data.bills.some((b) => b.partyId === party.id);
  const change = (field: keyof typeof value, next: string) =>
    setValue((v) => ({ ...v, [field]: next }));
  const form = useFormAction(() =>
    complete(
      () => api.saveParty(token, { id: party?.id ?? null, ...value, opening }),
      party ? 'Customer/supplier details updated.' : 'Customer/supplier created.',
    ),
  );
  return (
    <form className="form-body" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <Field label="Customer / supplier name">
        <input
          value={value.name}
          onChange={(e) => change('name', e.target.value)}
          required
          maxLength={100}
        />
      </Field>
      <ContactFields value={value} change={change} />
      <details className="opening-details">
        <summary>Opening cash and fine-metal balances</summary>
        <p className="footnote">
          Enter balances separately for sales and purchases. Positive means due in that account;
          negative means an advance / reverse balance. Opening balances do not change physical
          stock.
        </p>
        {hasBills && (
          <p className="field-warning">
            Opening balances are locked because this party already has bills.
          </p>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Cash (₹)</th>
                <th>Gold fine (g)</th>
                <th>Silver fine (g)</th>
              </tr>
            </thead>
            <tbody>
              {(['sale', 'purchase'] as const).map((kind) => (
                <tr key={kind}>
                  <td>{kind === 'sale' ? 'Customer owes' : 'Shop owes supplier'}</td>
                  {(['Cash', 'Gold', 'Silver'] as const).map((unit) => {
                    const field = `${kind}${unit}` as keyof OpeningBalances;
                    return (
                      <td key={unit}>
                        <input
                          aria-label={`${kind} opening ${unit}`}
                          inputMode="decimal"
                          value={opening[field]}
                          disabled={hasBills}
                          onChange={(e) => setOpening((v) => ({ ...v, [field]: e.target.value }))}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <Footer
        busy={form.busy}
        label={party ? 'Save customer details' : 'Add customer / supplier'}
      />
    </form>
  );
}
export function ShopSettings({ data, token, complete }: FormProps) {
  const [shop, setShop] = useState<Shop>({ ...data.shop });
  const form = useFormAction(() =>
    complete(() => api.saveShop(token, shop), 'Shop contact and GST details saved.'),
  );
  return (
    <section className="panel settings-panel">
      <header className="panel-heading">
        <div>
          <h2>Shop details & GST</h2>
          <p>
            These details are saved on each new GST bill. Existing bills retain their issued
            information.
          </p>
        </div>
      </header>
      <form className="form-body" onSubmit={form.submit}>
        {form.error && <Alert>{form.error}</Alert>}
        <Field label="Legal / shop name">
          <input
            value={shop.name}
            onChange={(e) => setShop((v) => ({ ...v, name: e.target.value }))}
            required
            maxLength={100}
          />
        </Field>
        <ContactFields
          value={shop}
          change={(field, value) => setShop((v) => ({ ...v, [field]: value }))}
        />
        <div className="info-note">
          <Info size={17} />
          <p>
            Configure your registered supplier details before issuing GST sales. GSTIN format checks
            do not verify registration status. E-invoicing/IRN and credit/debit notes are not
            included in this build.
          </p>
        </div>
        <Footer busy={form.busy} label="Save shop details" />
      </form>
    </section>
  );
}

type DraftLine = LineInput & TaxLineInput & { key: string; amount: string };
const freshLine = (): DraftLine => ({
  key: crypto.randomUUID(),
  itemTypeId: '',
  weight: '',
  purity: '',
  amount: '0',
  hsn: '7108',
  gstRate: '3.00',
});
export function DocumentForm({ data, token, complete, kind }: FormProps & { kind: BillKind }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [documentType, setDocumentType] = useState<DocumentType>('temp');
  const [partyId, setParty] = useState('');
  const [date, setDate] = useState(businessDate());
  const [lines, setLines] = useState<DraftLine[]>([freshLine()]);
  const [jama, setJama] = useState<(LineInput & { key: string })[]>([]);
  const [badla, setBadla] = useState('0');
  const [payment, setPayment] = useState('0');
  const [mode, setMode] = useState('cash');
  const [note, setNote] = useState('');
  const [place, setPlace] = useState(data.shop.stateCode);
  const [supplierInvoice, setSupplierInvoice] = useState('');
  const party = data.parties.find((p) => p.id === partyId);
  const sellerState = kind === 'sale' ? data.shop.stateCode : party?.stateCode;
  const interstate = sellerState !== place;
  const items = (id: string) => data.itemTypes.find((t) => t.id === id);
  const options = (
    <>
      <option value="">Choose item type</option>
      {(['gold', 'silver'] as const).map((m) => (
        <optgroup key={m} label={m === 'gold' ? 'Gold' : 'Silver'}>
          {data.itemTypes
            .filter((t) => t.active && t.metal === m)
            .map((t) => (
              <option value={t.id} key={t.id}>
                {t.name} · {m}
              </option>
            ))}
        </optgroup>
      ))}
    </>
  );
  const computed = lines.map((line) => {
    const item = items(line.itemTypeId);
    const rate = data.rates.find((r) => r.date === date && r.metal === item?.metal);
    try {
      if (!item) throw new Error('Choose an item type.');
      if (!rate) throw new Error(`Set the ${item.metal} daily rate for this bill date first.`);
      const result = calculate(line.weight, line.purity, rate.amount);
      const value =
        documentType === 'temp' ? formatUnits(parseUnits(line.amount, 2), 2, false) : result.value;
      const tax =
        documentType === 'gst'
          ? taxAmounts(result.paise, line.gstRate, interstate)
          : { cgst: 0n, sgst: 0n, igst: 0n, total: 0n };
      const billLine: BillLine = {
        id: line.key,
        itemTypeId: line.itemTypeId,
        itemName: item.name,
        metal: item.metal,
        weight: line.weight,
        purity: line.purity,
        fineWeight: result.fineWeight,
        rate: rate.amount,
        value,
      };
      return { line: billLine, tax, error: '' };
    } catch (cause) {
      return {
        line: null,
        tax: { cgst: 0n, sgst: 0n, igst: 0n, total: 0n },
        error: String(cause instanceof Error ? cause.message : cause),
      };
    }
  });
  const jamaComputed = jama.map((line) => {
    try {
      const item = items(line.itemTypeId);
      if (!item) throw new Error('Choose a Jama item.');
      const result = calculate(line.weight, line.purity, '1');
      return {
        line: {
          id: line.key,
          itemTypeId: line.itemTypeId,
          itemName: item.name,
          metal: item.metal,
          weight: line.weight,
          purity: line.purity,
          fineWeight: result.fineWeight,
          rate: '0.00',
          value: '0.00',
        } as BillLine,
        error: '',
      };
    } catch (cause) {
      return { line: null, error: String(cause instanceof Error ? cause.message : cause) };
    }
  });
  const subtotal = computed.reduce(
    (sum, c) => sum + (c.line ? parseUnits(c.line.value, 2) : 0n),
    0n,
  );
  const taxTotal = computed.reduce((sum, c) => sum + c.tax.total, 0n);
  const total = subtotal + taxTotal;
  let rough = null;
  let roughError = '';
  try {
    if (
      documentType === 'temp' &&
      party &&
      computed.every((c) => c.line) &&
      jamaComputed.every((c) => c.line)
    )
      rough = roughSummary(
        computed.map((c) => c.line!),
        badla,
        jamaComputed.map((c) => c.line!),
        party,
        kind,
        payment,
      );
  } catch (cause) {
    roughError = String(cause instanceof Error ? cause.message : cause);
  }
  const update = (index: number, field: keyof DraftLine, value: string) =>
    setLines((previous) =>
      previous.map((line, i) =>
        i === index
          ? {
              ...line,
              [field]: value,
              ...(field === 'itemTypeId'
                ? { hsn: items(value)?.metal === 'silver' ? '7106' : '7108' }
                : {}),
            }
          : line,
      ),
    );
  const form = useFormAction(async () => {
    const invalid = computed.find((c) => !c.line);
    if (invalid) throw new Error(invalid.error);
    if (documentType === 'temp' && (!rough || jamaComputed.some((c) => !c.line)))
      throw new Error(roughError || 'Complete the party, Badla, and Jama details.');
    await complete(
      () =>
        api.postBill(token, {
          requestId,
          documentType,
          kind,
          date,
          partyId,
          lines: lines.map(({ itemTypeId, weight, purity }) => ({ itemTypeId, weight, purity })),
          payment,
          paymentMode: mode,
          note,
          tax:
            documentType === 'gst'
              ? {
                  placeOfSupply: place,
                  supplierInvoiceNumber: supplierInvoice,
                  lines: lines.map(({ hsn, gstRate }) => ({ hsn, gstRate })),
                }
              : null,
          rough:
            documentType === 'temp'
              ? {
                  badlaPercent: badla,
                  lineAmounts: lines.map((l) => l.amount),
                  jama: jama.map(({ itemTypeId, weight, purity }) => ({
                    itemTypeId,
                    weight,
                    purity,
                  })),
                }
              : null,
        }),
      documentType === 'temp'
        ? 'Temporary bill posted to cash, metal accounts, and stock.'
        : 'GST bill posted with saved tax and customer details.',
    );
  });
  return (
    <form className="form-body bill-form" onSubmit={form.submit}>
      {form.error && <Alert>{form.error}</Alert>}
      <div className="document-choice">
        <button
          type="button"
          className={documentType === 'temp' ? 'selected' : ''}
          onClick={() => setDocumentType('temp')}
        >
          <strong>Temporary bill</strong>
          <span>Rough receipt · posts to accounts</span>
        </button>
        <button
          type="button"
          className={documentType === 'gst' ? 'selected' : ''}
          onClick={() => setDocumentType('gst')}
        >
          <strong>Genuine GST bill</strong>
          <span>Tax details · invoice series</span>
        </button>
      </div>
      <div className="form-grid">
        <Field label={kind === 'sale' ? 'Customer' : 'Supplier'}>
          <select
            value={partyId}
            required
            onChange={(e) => {
              setParty(e.target.value);
              if (kind === 'sale')
                setPlace(data.parties.find((p) => p.id === e.target.value)?.stateCode ?? '');
            }}
          >
            <option value="">Choose a customer / supplier</option>
            {data.parties.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bill date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      {party && (
        <div className="customer-contact">
          <strong>{party.name}</strong>
          <span>{party.phone || 'Phone not added'}</span>
          <p>
            {party.address || 'Address not added — update this party before posting a GST bill.'}
          </p>
          {party.gstin && <small>GSTIN {party.gstin}</small>}
        </div>
      )}
      {documentType === 'gst' ? (
        <>
          <div className="form-grid">
            <Field label="Place of supply · state code">
              <input
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                required
                pattern="[0-9]{2}"
                maxLength={2}
                placeholder="09"
              />
            </Field>
            {kind === 'purchase' ? (
              <Field label="Supplier's invoice number">
                <input
                  value={supplierInvoice}
                  onChange={(e) => setSupplierInvoice(e.target.value)}
                  maxLength={16}
                  required
                />
              </Field>
            ) : (
              <div className="gst-mode">
                {place && sellerState
                  ? interstate
                    ? 'Interstate · IGST'
                    : 'Intrastate · CGST + SGST'
                  : 'Set supplier and place-of-supply states'}
              </div>
            )}
          </div>
          <p className="footnote">
            HSN and GST rates below are editable. The 7108/7106 and 3% defaults are starting values
            for bullion; choose the correct classification for the traded goods.
          </p>
        </>
      ) : (
        <div className="info-note">
          <Info size={17} />
          <p>
            Matches the receipt's separate money and fine-metal columns. Cash amounts are entered
            separately; weight × tunch creates the metal account entry. Daily rates are retained for
            reference. Badla adjusts the metal balance; Jama moves physical metal in the opposite
            direction to this trade.
          </p>
        </div>
      )}
      <div className="bill-lines">
        {lines.map((line, index) => (
          <div className="bill-line" key={line.key}>
            <div className="line-number">{String(index + 1).padStart(2, '0')}</div>
            <div className="line-main">
              <div className="line-input-grid">
                <Field label="Item type">
                  <select
                    value={line.itemTypeId}
                    onChange={(e) => update(index, 'itemTypeId', e.target.value)}
                    required
                  >
                    {options}
                  </select>
                </Field>
                <Field label="Weight (g)">
                  <input
                    inputMode="decimal"
                    value={line.weight}
                    onChange={(e) => update(index, 'weight', e.target.value)}
                    required
                    placeholder="0.000"
                  />
                </Field>
                <Field label="Tunch (%)">
                  <input
                    inputMode="decimal"
                    value={line.purity}
                    onChange={(e) => update(index, 'purity', e.target.value)}
                    required
                    placeholder="0.000"
                  />
                </Field>
              </div>
              {documentType === 'gst' ? (
                <div className="form-grid tax-line-inputs">
                  <Field label="HSN code">
                    <input
                      value={line.hsn}
                      onChange={(e) => update(index, 'hsn', e.target.value)}
                      required
                      pattern="(?:[0-9]{4}|[0-9]{6}|[0-9]{8})"
                      maxLength={8}
                    />
                  </Field>
                  <Field label="Total GST rate (%)">
                    <input
                      inputMode="decimal"
                      value={line.gstRate}
                      onChange={(e) => update(index, 'gstRate', e.target.value)}
                      required
                    />
                  </Field>
                </div>
              ) : (
                <Field
                  label="Cash amount / charge (₹)"
                  hint="Enter 0 when the line is settled in fine metal only."
                >
                  <input
                    inputMode="decimal"
                    value={line.amount}
                    onChange={(e) => update(index, 'amount', e.target.value)}
                    required
                  />
                </Field>
              )}
              <div className="line-calculation">
                <span>
                  Fine:{' '}
                  <strong>
                    {computed[index].line ? `${grams(computed[index].line!.fineWeight)} g` : '—'}
                  </strong>
                </span>
                {documentType === 'gst' && (
                  <span>
                    Daily rate:{' '}
                    <strong>
                      {computed[index].line ? `${money(computed[index].line!.rate)}/g` : '—'}
                    </strong>
                  </span>
                )}
                <strong className="line-value">
                  {computed[index].line ? money(computed[index].line!.value) : '—'}
                </strong>
              </div>
              {line.weight && line.purity && computed[index].error && (
                <p className="field-warning">{computed[index].error}</p>
              )}
            </div>
            <button
              type="button"
              className="icon-button remove-line"
              aria-label={`Remove line ${index + 1}`}
              disabled={lines.length === 1}
              onClick={() => setLines((v) => v.filter((_, i) => i !== index))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="text-button add-line"
        disabled={lines.length >= 40}
        onClick={() => setLines((v) => [...v, freshLine()])}
      >
        <Plus size={16} />
        Add another item
      </button>
      {documentType === 'temp' && (
        <section className="rough-entry">
          <h3>Badla & Jama detail</h3>
          <div className="form-grid">
            <Field label="Badla (%)" hint="Added to the total fine weight before Jama.">
              <input
                inputMode="decimal"
                value={badla}
                onChange={(e) => setBadla(e.target.value)}
                required
              />
            </Field>
            <div className="gst-mode">
              Badla fine: {rough ? `${grams(rough.badlaFine)} g` : '—'}
            </div>
          </div>
          <p className="footnote">
            {kind === 'purchase'
              ? 'Jama is metal issued back to the supplier, so matching stock is required.'
              : 'Jama is metal received from the customer and is added to stock.'}
          </p>
          {jama.map((line, index) => (
            <div className="jama-input" key={line.key}>
              <Field label="Jama item">
                <select
                  value={line.itemTypeId}
                  required
                  onChange={(e) =>
                    setJama((v) =>
                      v.map((l, i) => (i === index ? { ...l, itemTypeId: e.target.value } : l)),
                    )
                  }
                >
                  {options}
                </select>
              </Field>
              <Field label="Weight (g)">
                <input
                  inputMode="decimal"
                  value={line.weight}
                  required
                  onChange={(e) =>
                    setJama((v) =>
                      v.map((l, i) => (i === index ? { ...l, weight: e.target.value } : l)),
                    )
                  }
                />
              </Field>
              <Field label="Tunch (%)">
                <input
                  inputMode="decimal"
                  value={line.purity}
                  required
                  onChange={(e) =>
                    setJama((v) =>
                      v.map((l, i) => (i === index ? { ...l, purity: e.target.value } : l)),
                    )
                  }
                />
              </Field>
              <button
                className="icon-button"
                type="button"
                aria-label={`Remove Jama ${index + 1}`}
                onClick={() => setJama((v) => v.filter((_, i) => i !== index))}
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <button
            className="text-button add-line"
            type="button"
            disabled={jama.length >= 40}
            onClick={() =>
              setJama((v) => [
                ...v,
                { key: crypto.randomUUID(), itemTypeId: '', weight: '', purity: '100' },
              ])
            }
          >
            <Plus size={16} />
            Add Jama metal
          </button>
          {roughError && <Alert>{roughError}</Alert>}
          {rough && (
            <div className="rough-summary-grid">
              <div>
                <span>Old cash balance</span>
                <strong>{money(rough.oldCash)}</strong>
              </div>
              <div>
                <span>Old {rough.metal} fine</span>
                <strong>{grams(rough.oldFine)} g</strong>
              </div>
              <div>
                <span>Final cash BAKI</span>
                <strong>{money(rough.finalCash)}</strong>
              </div>
              <div>
                <span>Final fine BAKI</span>
                <strong>{grams(rough.finalFine)} g</strong>
              </div>
            </div>
          )}
          <p className="footnote">
            Old balances are taken from the party's account when posted. Set opening balances on the
            customer profile before its first bill. Negative BAKI reverses the direction of the
            balance.
          </p>
        </section>
      )}
      <div className="bill-bottom">
        <div className="bill-notes">
          <Field label="Notes / reference">
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
            />
          </Field>
          <div className="form-grid">
            <Field label={kind === 'sale' ? 'Cash received now (₹)' : 'Cash paid now (₹)'}>
              <input
                inputMode="decimal"
                value={payment}
                onChange={(e) => setPayment(e.target.value)}
                required
              />
            </Field>
            <Field label="Payment mode">
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="cash">Cash</option>
                <option value="bank">Bank transfer</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
                <option value="other">Other</option>
              </select>
            </Field>
          </div>
        </div>
        <div className="bill-total">
          <span>
            {documentType === 'temp' ? 'New cash amount (metal separate)' : 'Taxable metal value'}
          </span>
          <strong>{money(formatUnits(subtotal, 2, false))}</strong>
          {documentType === 'gst' && (
            <>
              <div>
                <span>{interstate ? 'IGST' : 'CGST + SGST'}</span>
                <b>{money(formatUnits(taxTotal, 2, false))}</b>
              </div>
              <div>
                <span>Grand total</span>
                <b>{money(formatUnits(total, 2, false))}</b>
              </div>
            </>
          )}
          <small>
            {documentType === 'temp'
              ? 'Posts money and fine-metal account movements. This receipt is not a GST tax invoice.'
              : 'Supplier, recipient, HSN, rates and taxes are saved with the issued bill.'}
          </small>
        </div>
      </div>
      <Footer
        busy={form.busy}
        label={documentType === 'temp' ? 'Post temporary bill' : 'Post genuine GST bill'}
      />
    </form>
  );
}

export function BusinessBillView({ bill, data, token, complete }: FormProps & { bill: Bill }) {
  const [error, setError] = useState('');
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('');
  const form = useFormAction(() =>
    complete(
      () => api.voidBill(token, bill.id, reason),
      'Temporary bill reversed, including Jama and account movements.',
    ),
  );
  return (
    <div className="form-body">
      {error && <Alert>{error}</Alert>}
      <div className="document-preview">
        <DocumentPrint bill={bill} data={data} />
      </div>
      <footer className="form-footer">
        <div>
          {bill.documentType === 'temp' && bill.status === 'posted' && (
            <button className="text-button danger-text" onClick={() => setCancel(!cancel)}>
              Cancel temporary bill
            </button>
          )}
        </div>
        <button
          className="button primary"
          onClick={async () => {
            try {
              await api.printBill(token);
            } catch (cause) {
              setError(String(cause));
            }
          }}
        >
          <Printer size={16} />
          Print {bill.documentType === 'temp' ? '80 mm receipt' : 'GST bill'}
        </button>
      </footer>
      {bill.documentType === 'gst' && (
        <p className="footnote">
          Issued GST bills are preserved. Credit/debit-note correction and GST portal/e-invoice
          submission are not available in this build.
        </p>
      )}
      {bill.documentType === 'temp' && (
        <p className="footnote">
          Receipt BAKI is the saved balance at posting. Later payments appear in the party ledger;
          they do not rewrite the original receipt.
        </p>
      )}
      {cancel && (
        <form className="cancellation-form" onSubmit={form.submit}>
          {form.error && <Alert>{form.error}</Alert>}
          <Field label="Cancellation reason">
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              maxLength={500}
            />
          </Field>
          <Footer busy={form.busy} label="Confirm temporary bill cancellation" />
        </form>
      )}
    </div>
  );
}

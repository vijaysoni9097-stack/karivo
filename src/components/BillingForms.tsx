import { useRef, useState } from 'react';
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

function Footer({
  busy,
  disabled = false,
  label,
}: {
  busy: boolean;
  disabled?: boolean;
  label: string;
}) {
  return (
    <footer className="form-footer">
      <small>Saved locally · audited changes</small>
      <Submit busy={busy} disabled={disabled}>
        {label}
      </Submit>
    </footer>
  );
}
function ContactFields({
  value,
  change,
  showPhone = true,
}: {
  value: Pick<Shop, 'address' | 'phone' | 'gstin' | 'stateCode'>;
  change: (field: 'address' | 'phone' | 'gstin' | 'stateCode', value: string) => void;
  showPhone?: boolean;
}) {
  return (
    <>
      {showPhone && (
        <Field label="Phone number">
          <input
            type="tel"
            value={value.phone}
            onChange={(e) => change('phone', e.target.value)}
            maxLength={40}
          />
        </Field>
      )}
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
      <Footer busy={form.busy} label={party ? 'Save changes' : 'Add customer / supplier'} />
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

function QuickPartyEditor({
  token,
  complete,
  gst,
  onCreated,
  onCancel,
}: Pick<FormProps, 'token' | 'complete'> & {
  gst: boolean;
  onCreated: (id: string, stateCode: string) => void;
  onCancel: () => void;
}) {
  const [id] = useState(() => crypto.randomUUID());
  const [value, setValue] = useState({
    name: '',
    phone: '',
    address: '',
    gstin: '',
    stateCode: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const change = (field: keyof typeof value, next: string) =>
    setValue((v) => ({ ...v, [field]: next }));
  async function save() {
    if (
      inFlight.current ||
      !nameRef.current?.reportValidity() ||
      !phoneRef.current?.reportValidity()
    )
      return;
    if (!value.name.trim() || !value.phone.trim()) {
      setError('Enter a name and mobile number.');
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      await complete(
        () =>
          api.saveParty(token, {
            id,
            ...value,
            name: value.name.trim(),
            phone: value.phone.trim(),
            opening: emptyBalances(),
          }),
        'Customer / supplier saved and selected. Your bill draft is ready to continue.',
        { keepOpen: true },
      );
      onCreated(id, value.stateCode);
    } catch (cause) {
      setError(String(cause instanceof Error ? cause.message : cause));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="quick-party-editor"
      aria-label="Add customer or supplier"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <h3>New customer / supplier</h3>
      <p>Saved to Customers &amp; suppliers. This party can buy from you and supply to you.</p>
      {error && <Alert>{error}</Alert>}
      <fieldset disabled={busy}>
        <div className="form-grid">
          <Field label="Customer / supplier name">
            <input
              ref={nameRef}
              value={value.name}
              onChange={(e) => change('name', e.target.value)}
              maxLength={100}
              required
              autoFocus
            />
          </Field>
          <Field label="Mobile number">
            <input
              ref={phoneRef}
              type="tel"
              autoComplete="tel"
              value={value.phone}
              onChange={(e) => change('phone', e.target.value)}
              maxLength={40}
              required
            />
          </Field>
        </div>
        <details open={gst || undefined}>
          <summary>
            Address &amp; GST details{gst ? ' · complete for a genuine bill' : ' (optional)'}
          </summary>
          <ContactFields value={value} change={change} showPhone={false} />
        </details>
      </fieldset>
      <div className="quick-party-actions">
        <button type="button" className="button" disabled={busy} onClick={onCancel}>
          Cancel adding party
        </button>
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? 'Saving…' : 'Save & select'}
        </button>
      </div>
    </section>
  );
}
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
  const [cashPricing, setCashPricing] = useState(true);
  const [partyId, setParty] = useState('');
  const [addingParty, setAddingParty] = useState(false);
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
  const badlaApplicable =
    kind === 'purchase' && lines.every((line) => items(line.itemTypeId)?.metal === 'gold');
  const effectiveBadla = badlaApplicable ? badla || '0' : '0';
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
    const rate = line.rate ?? '';
    let fineWeight: string | null = null;
    try {
      if (!item) throw new Error('Choose an item type.');
      fineWeight = calculate(line.weight, line.purity, '1').fineWeight;
      if (!rate) throw new Error(`Enter the ${item.metal} rate per fine gram on this bill.`);
      const result = calculate(line.weight, line.purity, rate);
      const value =
        documentType === 'temp' && !cashPricing
          ? formatUnits(parseUnits(line.amount, 2), 2, false)
          : result.value;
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
        rate: formatUnits(parseUnits(rate, 2), 2, false),
        value,
      };
      return { line: billLine, tax, error: '', fineWeight };
    } catch (cause) {
      return {
        line: null,
        tax: { cgst: 0n, sgst: 0n, igst: 0n, total: 0n },
        error: String(cause instanceof Error ? cause.message : cause),
        fineWeight,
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
        effectiveBadla,
        jamaComputed.map((c) => c.line!),
        party,
        kind,
        payment,
        cashPricing,
      );
  } catch (cause) {
    roughError = String(cause instanceof Error ? cause.message : cause);
  }
  const update = (index: number, field: keyof DraftLine, value: string) => {
    if (field === 'itemTypeId' && items(value)?.metal !== 'gold') setBadla('0');
    if (field === 'rate' && documentType === 'temp') {
      const metal = items(lines[index].itemTypeId)?.metal;
      setLines((previous) =>
        previous.map((line, i) =>
          i === index || (metal && items(line.itemTypeId)?.metal === metal)
            ? { ...line, rate: value }
            : line,
        ),
      );
      return;
    }
    setLines((previous) =>
      previous.map((line, i) =>
        i === index
          ? {
              ...line,
              [field]: value,
              ...(field === 'itemTypeId'
                ? {
                    hsn: items(value)?.metal === 'silver' ? '7106' : '7108',
                    rate:
                      items(line.itemTypeId)?.metal === items(value)?.metal
                        ? line.rate
                        : previous.find(
                            (other, j) =>
                              j !== index && items(other.itemTypeId)?.metal === items(value)?.metal,
                          )?.rate,
                  }
                : {}),
            }
          : line,
      ),
    );
  };
  const form = useFormAction(async () => {
    if (addingParty)
      throw new Error('Save or cancel the new customer / supplier before posting this bill.');
    const invalid = computed.find((c) => !c.line);
    if (invalid) throw new Error(invalid.error);
    if (documentType === 'temp' && (!rough || jamaComputed.some((c) => !c.line)))
      throw new Error(roughError || 'Complete the party and settlement details.');
    await complete(
      () =>
        api.postBill(token, {
          requestId,
          documentType,
          kind,
          date,
          partyId,
          lines: lines.map(({ itemTypeId, weight, purity }, index) => ({
            itemTypeId,
            weight,
            purity,
            rate: computed[index].line!.rate,
          })),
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
                  cashPricing,
                  badlaPercent: effectiveBadla,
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
        ? cashPricing
          ? 'Temporary bill posted with the calculated cash value and stock movements.'
          : 'Temporary bill posted to cash, metal accounts, and stock.'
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
      {documentType === 'temp' && (
        <Field label="Settlement">
          <select
            value={cashPricing ? 'cash' : 'metal'}
            onChange={(e) => setCashPricing(e.target.value === 'cash')}
          >
            <option value="cash">Cash · fine weight × entered rate</option>
            <option value="metal">Metal account · separate cash charges</option>
          </select>
        </Field>
      )}
      <div className="form-grid">
        <Field
          label={kind === 'sale' ? 'Customer' : 'Supplier'}
          hint="All parties can be customers and suppliers."
        >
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
                {p.phone ? ` · ${p.phone}` : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Bill date">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
      </div>
      <div className="bill-party-actions">
        <button
          type="button"
          className="text-button"
          disabled={addingParty || form.busy}
          onClick={() => setAddingParty(true)}
        >
          <Plus size={16} />
          Add new customer / supplier
        </button>
      </div>
      {addingParty && (
        <QuickPartyEditor
          token={token}
          complete={complete}
          gst={documentType === 'gst'}
          onCancel={() => setAddingParty(false)}
          onCreated={(id, stateCode) => {
            setParty(id);
            if (kind === 'sale') setPlace(stateCode);
            setAddingParty(false);
          }}
        />
      )}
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
            {cashPricing ? (
              <>
                Enter the agreed rate on this bill. Cash is calculated automatically from fine
                weight.
                {badlaApplicable && ' Badla adds extra gold value to the customer’s payout.'} Jama
                deducts its fine-weight value. This bill is settled in cash.
              </>
            ) : (
              <>
                Matches the receipt's separate money and fine-metal columns. Cash amounts are
                entered separately; weight × tunch creates the metal account entry. The entered rate
                is saved for reference.
                {badlaApplicable && ' Badla adds extra fine gold owed to the customer.'} Jama moves
                physical metal in the opposite direction to this trade.
              </>
            )}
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
              <Field label="Rate per fine gram (₹)" hint="Enter the agreed rate for this invoice.">
                <input
                  inputMode="decimal"
                  value={line.rate ?? ''}
                  onChange={(e) => update(index, 'rate', e.target.value)}
                  required
                  placeholder="Enter rate per gram"
                />
              </Field>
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
              ) : cashPricing ? (
                <Field
                  label="Cash amount (₹)"
                  hint="Fine weight × entered rate · calculated automatically."
                >
                  <input
                    readOnly
                    value={computed[index].line?.value ?? ''}
                    placeholder="Enter the rate above"
                  />
                </Field>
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
                    {computed[index].fineWeight ? `${grams(computed[index].fineWeight)} g` : '—'}
                  </strong>
                </span>
                {(documentType === 'gst' || cashPricing) && (
                  <span>
                    Rate:{' '}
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
          <h3>{badlaApplicable ? 'Badla & Jama detail' : 'Jama detail'}</h3>
          {badlaApplicable && (
            <div className="form-grid">
              <Field
                label="Badla (%)"
                hint="Extra gold benefit for the customer selling gold to the shop, added before Jama."
              >
                <input
                  inputMode="decimal"
                  value={badla}
                  onChange={(e) => setBadla(e.target.value)}
                />
              </Field>
              <div className="gst-mode">
                Extra gold (Badla):{' '}
                {rough
                  ? `${grams(rough.badlaFine)} g (${formatUnits(parseUnits(rough.badlaFine, 8), 5)} mg)`
                  : '—'}
              </div>
            </div>
          )}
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
                <span>{cashPricing ? 'Existing metal balance (separate)' : 'Final fine BAKI'}</span>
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
            {documentType === 'temp'
              ? cashPricing
                ? 'Final cash for this bill'
                : 'New cash amount (metal separate)'
              : 'Taxable metal value'}
          </span>
          <strong>
            {documentType === 'temp' && cashPricing
              ? rough?.cashSettlement
                ? money(rough.cashSettlement.totalCash)
                : '—'
              : money(formatUnits(subtotal, 2, false))}
          </strong>
          {documentType === 'temp' && rough?.cashSettlement && (
            <>
              <div>
                <span>Fine-metal value</span>
                <b>{money(rough.cashSettlement.baseCash)}</b>
              </div>
              {badlaApplicable && (
                <div>
                  <span>+ Badla value</span>
                  <b>{money(rough.cashSettlement.badlaCash)}</b>
                </div>
              )}
              <div>
                <span>− Jama value</span>
                <b>{money(rough.cashSettlement.jamaCash)}</b>
              </div>
              <div>
                <span>Net fine for pricing</span>
                <b>{grams(rough.cashSettlement.netFine)} g</b>
              </div>
              <div>
                <span>Balance after old cash & payment</span>
                <b>{money(rough.finalCash)}</b>
              </div>
            </>
          )}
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
              ? cashPricing
                ? 'Posts the calculated cash amount. Fine grams are used for pricing, not an additional metal debt. This is not a GST tax invoice.'
                : 'Posts money and fine-metal account movements. This receipt is not a GST tax invoice.'
              : 'Supplier, recipient, HSN, rates and taxes are saved with the issued bill.'}
          </small>
        </div>
      </div>
      <Footer
        busy={form.busy}
        disabled={addingParty}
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

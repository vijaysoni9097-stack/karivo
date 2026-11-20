# Customer details and bill types

## Customer / supplier profiles

Use **Customers & suppliers → Add party** or the **Edit** button next to a party’s name to save a name, phone number, address, GSTIN (when registered), and GST state code. The same party can buy and sell.

In **New sale** or **New purchase**, choose **Add new customer / supplier**, enter the name and mobile number, then choose **Save & select**. This immediately saves one shared party profile to **Customers & suppliers**, selects it on the bill, and keeps the bill date, lines, weights, tunch, and notes intact. The saved party is available in both sale and purchase lists, even if you close the unfinished bill. Optional address and GST details can also be filled in this panel for genuine invoices. Cancel adding a party to return to the draft without saving that profile. Existing names are rejected so you can select the existing profile instead.

The optional opening balances are separate for the customer account and supplier account, with cash, gold fine grams, and silver fine grams in each. Positive balances are due in the named account; negative balances reverse that direction. Openings do not create physical stock. Set physical quantities through opening stock separately.

Opening balances are locked after the first bill for that party, including cancelled bills, to preserve the meaning of historical receipts. Contact details remain editable. New bills snapshot the contact details; changes to a profile do not alter issued documents.

## Temporary bills

Choose **Temporary bill** in a new sale or purchase. These are **posted business records**, not unposted drafts. They update accounts and physical stock, have a separate `TS`/`TP` financial-year series, and print an 80 mm rough receipt based on the supplied reference.

The receipt contains customer contact details, time/date/number, Amount, Item, Weight, Tunch, Gold/Silver fine weight, New Total, Old Balance, Total, Jama Detail, and final BAKI. Badla appears for gold purchases only.

### Badla: extra benefit for customers selling gold

Badla applies only when **the shop buys gold from a customer**. It adds extra fine gold to the amount owed to that customer: in cash settlement its value increases the payout; in metal-account settlement it increases fine gold owed. For example, 10 g at 50% tunch gives 5 g fine; 0.300% Badla adds 0.015 g (15 mg). At ₹6,000/g, the cash payout increases by ₹90.

Badla is hidden for **silver purchases, silver sales and gold sales**. Selecting silver clears any Badla entered for gold. New bills in those categories always submit zero Badla; native validation rejects nonzero values, including in metal-account mode. Badla does not add physical stock. Existing issued bills retain their stored adjustments, totals and balances, and historical nonzero Badla remains visible on reprints and ledgers. Zero-Badla silver and gold-sale receipts omit the Badla row and note.

### Cash settlement (default for new bills)

After choosing the item type, entered weight, and tunch, enter **Rate per fine gram (₹)** on the bill. The app fills **Cash amount** automatically. There is no daily-rate setup or automatic prefill; enter the agreed rate manually on the invoice. Fine weight appears even without a rate, while posting requires a valid entered rate. See [entered rates and history](RATE_HISTORY.md).

```text
item fine = entered grams × tunch / 100
base cash = sum(rounded line fine × entered rate)
Badla fine = sum(item fine) × Badla percentage / 100
Badla cash = rounded(Badla fine × entered rate)
Jama cash = sum(rounded Jama fine × the same entered rate)
final cash for this bill = base cash + Badla cash - Jama cash
final cash BAKI = old cash balance + final cash for this bill - cash paid/received now
```

With no Badla or Jama, the computed fine-metal price is the final bill amount. Cash values round half-up to paise per line and per adjustment; fine grams retain eight decimal places. For example, 10 g at 50% and ₹6,000/g gives ₹30,000; adding 0.300% Badla adds ₹90, and 1 g pure Jama deducts ₹6,000, giving ₹24,090 before any old cash balance or payment.

Cash-settled temporary bills post only the calculated money debt, plus physical stock movements. Their fine grams are pricing quantities, not an additional metal debt. Earlier fine-metal account balances stay separate and are not automatically converted at today's rate. The receipt and combined ledger show the corresponding cash values for Badla and Jama. Jama cannot exceed this bill's fine weight including Badla, and the adjusted bill amount cannot be negative; use a metal-account bill for a metal advance.

### Metal-account settlement (reference format)

Choose **Settlement → Metal account · separate cash charges** to use the previous receipt behavior. Existing posted receipts retain their original calculations. The reference uses two different units. They stay separate:

```text
item fine = entered grams × tunch / 100
Badla fine = sum(item fine) × Badla percentage / 100
new fine = sum(item fine) + Badla fine
final fine BAKI = previous fine balance + new fine - Jama fine
final cash BAKI = previous cash balance + entered cash amounts - cash paid/received now
```

In metal-account mode, cash amounts on temporary lines are independent cash charges/amounts, rather than the currency equivalent of the metal balance. Enter zero for a line settled entirely in fine metal, as in the reference. Entered rates are saved for reference; genuine GST bills use their entered line rates to price fine metal automatically.

For example, `81.632 g` fine plus `0.300%` Badla gives `81.876896 g`. Carrying forward `-60.615 g` and subtracting `74.920 g` Jama gives `-53.658104 g`, printed as `-53.658 g`. A separate previous cash balance of `-4900` stays `-4900` when no new cash amount/payment is entered.

Badla changes the cash price or fine-metal account obligation, according to the selected settlement, without manufacturing physical stock. Main purchase lines add their actual entered quantities; main sale lines consume matching stock. On a purchase, Jama is metal issued to the supplier and consumes matching stock. On a sale, Jama is metal received from the customer and adds stock. Each temporary bill uses one metal so that gold and silver balances are never added together.

Old balances are calculated from current posted records when the bill is saved, rather than accepting a manually overwritten balance on each receipt. Temporary bills cannot precede the account's latest posted bill. The saved receipt BAKI reflects posting time; later payments/reversals are reflected in live account balances without rewriting the original receipt.

Temporary cancellation reverses its cash/metal account effects, original stock movements, Jama movements, and linked payments. It is blocked if incoming stock from that bill or its Jama has already been used by a later trade. Reverse those dependent trades first.

The receipt is marked **Rough Estimate / Posted to accounts / Not a tax invoice**. Choosing a receipt format does not determine whether a transaction is legally subject to GST.

## Genuine GST bills

First complete **Shop & GST settings** with the shop/supplier name, address, phone, GSTIN, and two-digit state code. Complete customer/supplier profiles as well. Then choose **Genuine GST bill** in a sale or purchase.

Each line includes editable HSN and total GST rate. Defaults of 7108 for gold, 7106 for silver, and 3% are starting values for bullion; select the applicable classification and rate for the actual goods. The supplier's state and place of supply determine whether the app calculates CGST + SGST or IGST.

```text
taxable line value = fine grams × entered line rate
intrastate: CGST = taxable × GST% / 200; SGST = same
interstate: IGST = taxable × GST% / 100
invoice total = sum(taxable line values + individually rounded tax components)
```

All calculations use fixed-point arithmetic. Each tax component rounds half up to paise. Supplier/recipient details, HSN, tax rates, place of supply, taxable value, and tax amounts are saved on the bill.

GST sales use the separate `GS` financial-year series and print an A4 tax invoice. GST purchases use a `GP` internal series, require the supplier's invoice reference, and print a **purchase accounting record**; retain the supplier-issued tax invoice. Invoice numbers stay within 16 characters. The current implementation supports ordinary forward-charge metal trades; reverse charge, making/service charges, discounts, credit/debit notes, GST returns, and e-invoice/IRN submission are not implemented.

Issued GST records cannot use the ordinary temporary/legacy cancellation action. A credit/debit-note correction workflow remains a separate release item.

The required invoice fields were checked against [CBIC's Rule 46](https://taxinformation.cbic.gov.in/content-page/explore-rules/1000136/1000001). Rate defaults were checked against [CBIC's goods rate schedule](https://cbic-gst.gov.in/hindi/gst-goods-services-rates.html). GSTIN validation checks structure and state-prefix consistency; it does not query registration status. Applicable tax treatment and any portal-reporting requirements must be confirmed for the business before deployment.

## Existing records and backups

Schema version 3 supports cash-settled rough bills and prevents older executables from misreading their fine grams as metal debt. Startup saves an initialized version-2 database as `before-v3-*.sqlite3` before the upgrade; no existing bills are repriced. Older version-1/version-2 backups remain restorable and are upgraded in staging. Schema version 2 originally added the bill and contact fields without repricing existing bills. Existing records are labelled **Existing bill**, retain their original numbering/values, and keep the original non-GST print layout. Startup creates a `before-v2-*.sqlite3` safety copy before upgrading an initialized version-1 database.

Encrypted version-1 archives remain restorable: the staged database is validated and upgraded before replacement. New backups include customer details, openings, both bill types, tax snapshots, Jama stock relationships, and account calculation data.

For thermal printing, select the printer's 80 mm paper in the system print dialog. The receipt width is 80 mm; the printer's paper settings determine page length and cutting. A4 is used for genuine GST invoices.

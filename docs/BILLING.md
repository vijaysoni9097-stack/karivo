# Customer details and bill types

## Customer / supplier profiles

Use **Customers & suppliers → Add party** or **Edit details** to save a name, phone number, address, GSTIN (when registered), and GST state code. The same party can buy and sell.

The optional opening balances are separate for the customer account and supplier account, with cash, gold fine grams, and silver fine grams in each. Positive balances are due in the named account; negative balances reverse that direction. Openings do not create physical stock. Set physical quantities through opening stock separately.

Opening balances are locked after the first bill for that party, including cancelled bills, to preserve the meaning of historical receipts. Contact details remain editable. New bills snapshot the contact details; changes to a profile do not alter issued documents.

## Temporary bills

Choose **Temporary bill** in a new sale or purchase. These are **posted business records**, not unposted drafts. They update accounts and physical stock, have a separate `TS`/`TP` financial-year series, and print an 80 mm rough receipt based on the supplied reference.

The receipt contains customer contact details, time/date/number, Amount, Item, Weight, Tunch, Gold/Silver fine weight, Badla, New Total, Old Balance, Total, Jama Detail, and final BAKI.

The reference uses two different units. They stay separate:

```text
item fine = entered grams × tunch / 100
Badla fine = sum(item fine) × Badla percentage / 100
new fine = sum(item fine) + Badla fine
final fine BAKI = previous fine balance + new fine - Jama fine
final cash BAKI = previous cash balance + entered cash amounts - cash paid/received now
```

Cash amounts on temporary lines are independent cash charges/amounts, rather than the currency equivalent of the metal balance. Enter zero for a line settled entirely in fine metal, as in the reference. Daily rates are saved for reference; genuine GST bills use those rates to price fine metal automatically.

For example, `81.632 g` fine plus `0.300%` Badla gives `81.876896 g`. Carrying forward `-60.615 g` and subtracting `74.920 g` Jama gives `-53.658104 g`, printed as `-53.658 g`. A separate previous cash balance of `-4900` stays `-4900` when no new cash amount/payment is entered.

Badla changes the fine-metal account obligation without manufacturing physical stock. Main purchase lines add their actual entered quantities; main sale lines consume matching stock. On a purchase, Jama is metal issued to the supplier and consumes matching stock. On a sale, Jama is metal received from the customer and adds stock. Each temporary bill uses one metal so that gold and silver balances are never added together.

Old balances are calculated from current posted records when the bill is saved, rather than accepting a manually overwritten balance on each receipt. Temporary bills cannot precede the account's latest posted bill. The saved receipt BAKI reflects posting time; later payments/reversals are reflected in live account balances without rewriting the original receipt.

Temporary cancellation reverses its cash/metal account effects, original stock movements, Jama movements, and linked payments. It is blocked if incoming stock from that bill or its Jama has already been used by a later trade. Reverse those dependent trades first.

The receipt is marked **Rough Estimate / Posted to accounts / Not a tax invoice**. Choosing a receipt format does not determine whether a transaction is legally subject to GST.

## Genuine GST bills

First complete **Shop & GST settings** with the shop/supplier name, address, phone, GSTIN, and two-digit state code. Complete customer/supplier profiles as well. Then choose **Genuine GST bill** in a sale or purchase.

Each line includes editable HSN and total GST rate. Defaults of 7108 for gold, 7106 for silver, and 3% are starting values for bullion; select the applicable classification and rate for the actual goods. The supplier's state and place of supply determine whether the app calculates CGST + SGST or IGST.

```text
taxable line value = fine grams × saved daily rate
intrastate: CGST = taxable × GST% / 200; SGST = same
interstate: IGST = taxable × GST% / 100
invoice total = sum(taxable line values + individually rounded tax components)
```

All calculations use fixed-point arithmetic. Each tax component rounds half up to paise. Supplier/recipient details, HSN, tax rates, place of supply, taxable value, and tax amounts are saved on the bill.

GST sales use the separate `GS` financial-year series and print an A4 tax invoice. GST purchases use a `GP` internal series, require the supplier's invoice reference, and print a **purchase accounting record**; retain the supplier-issued tax invoice. Invoice numbers stay within 16 characters. The current implementation supports ordinary forward-charge metal trades; reverse charge, making/service charges, discounts, credit/debit notes, GST returns, and e-invoice/IRN submission are not implemented.

Issued GST records cannot use the ordinary temporary/legacy cancellation action. A credit/debit-note correction workflow remains a separate release item.

The required invoice fields were checked against [CBIC's Rule 46](https://taxinformation.cbic.gov.in/content-page/explore-rules/1000136/1000001). Rate defaults were checked against [CBIC's goods rate schedule](https://cbic-gst.gov.in/hindi/gst-goods-services-rates.html). GSTIN validation checks structure and state-prefix consistency; it does not query registration status. Applicable tax treatment and any portal-reporting requirements must be confirmed for the business before deployment.

## Existing records and backups

Schema version 2 adds these fields without repricing existing bills. Existing records are labelled **Existing bill**, retain their original numbering/values, and keep the original non-GST print layout. Startup creates a `before-v2-*.sqlite3` safety copy before upgrading an initialized version-1 database.

Encrypted version-1 archives remain restorable: the staged database is validated and upgraded before replacement. New backups include customer details, openings, both bill types, tax snapshots, Jama stock relationships, and account calculation data.

For thermal printing, select the printer's 80 mm paper in the system print dialog. The receipt width is 80 mm; the printer's paper settings determine page length and cutting. A4 is used for genuine GST invoices.

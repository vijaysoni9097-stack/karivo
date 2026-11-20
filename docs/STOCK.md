# Stock invoice sources

Open **Stock & inventory** and expand **View sources** in the **Source invoice / receipt** column. Stock totals remain grouped by item type and tunch; source details explain the individual receipts contributing to the quantity currently available.

For each remaining lot, the app shows:

- Its source: Purchase, Received metal (Jama), or Opening stock.
- The linked Karivo invoice/receipt number, receipt date and party name. Select the invoice number to open the original bill.
- The supplier's external invoice number when saved on a GST purchase.
- Originally received grams, remaining entered grams and remaining fine grams.

Purchases link to their purchase bill. Metal received as Jama on a sale links to that sale's receipt. Opening stock is explicitly labelled as having no invoice; the app does not invent a bill number for it.

Only lots with stock remaining are shown. After a partial sale, the source quantities reflect FIFO allocation; fully consumed lots disappear from this current-stock view while their bills remain in Transactions. Cancelling a sale restores quantities to their original sources. Cancelling a receipt removes that receipt's stock only when the existing dependency rules allow it. Badla changes account value/metal obligation and does not create a physical stock lot.

Source links are read from existing stock-lot, bill-line and Jama relationships. No additional invoice entry, database migration or change to pricing/account balances is required. Existing stock with recorded source relationships immediately gets these details, and backups/restores retain the links.

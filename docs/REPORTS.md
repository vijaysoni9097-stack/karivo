# Date selection and combined ledger

Open **Combined ledger** from the sidebar. The summary follows the reference video's party rows, period movements, closing balances, and print options. Gold fine grams, silver fine grams, and cash are separate columns.

Choose **From** and **To** dates; both endpoints are included. Shortcuts cover Today, Yesterday, Last 7 days, This month, and All dates. Clearing one endpoint leaves that boundary unrestricted. Reversed or invalid ranges display an error and suppress the report.

Use the party selector or search by name, phone, or address/area. **Hide zero balances** hides parties whose closing gold, silver, and cash net balances are all exactly zero. Totals and printed reports follow the visible parties and date range. Select a party name to open its detailed statement. **Customers & suppliers → View ledger** also opens that party here.

## Movement and balance rules

- **Naam · Debit in period** increases what the party owes the shop: sales and supplier payments, plus opposite-direction metal settlements.
- **Jama · Credit in period** increases what the shop owes the party or reduces the party's debt: purchases, customer receipts, and relevant metal settlements.
- **Closing balance** combines the party's opening balance and all non-cancelled postings through the To date, including entries before From. Positive means the party owes the shop; negative means the shop owes the party.
- The detail statement shows the balance before From, dated bill/Badla/Jama/payment entries, a running balance, and the closing balance. Customer and supplier accounts are also shown separately at closing. Combined net figures are reporting only: viewing or printing never settles or offsets these accounts.
- Temporary bills contribute their cash amount and item fine weight. Badla is a separate fine-weight debit/credit; Jama is a separate opposite-direction fine-weight movement. Old/final balances printed on a temporary receipt are snapshots and are never added again.
- GST and legacy invoices contribute their full monetary total, including any GST, but do not create a fine-metal account debt. Their physical stock movement is separate from metal owed by a party.
- Payments use their own business date. A payment made after To cannot reduce an earlier closing balance, even though the bill's current paid total includes it.
- The statement is ordered by business date. Within a date, bills with their Badla/Jama rows precede payments; insertion order is retained within those groups. It does not claim to show precise intraday posting times.
- Calculations use fixed-point integers: two decimal places for cash, eight for fine grams. Gold, silver, and cash are never converted or added together.

These reports recompute from the current valid records. Cancelled bills and reversed payments are excluded, including when looking at an earlier date; this is not a historical audit-state reconstruction before cancellation. Opening balances are undated starting balances and are included in each statement.

## Overview

The date range controls sale/purchase totals, transaction counts, recent transactions, and the trading chart. Outstanding customer/supplier cash balances use all postings through To, rather than just movements in the selected period. Daily rates show the exact To date (today when To is unrestricted); a missing rate is shown as missing, with no silent fallback. Physical inventory is explicitly labelled **Current stock · all posted dates** because the existing stock snapshot contains current quantities, not historical lot movements.

## Printing

**Print balance** prints the filtered party summary. **Print detail** prints that summary followed by each visible party's detailed statement, with a separate page per party. Both use the operating-system print dialog in the desktop app; select a PDF destination there when available. Printing remains available under an expired license's read-only access. Printing does not change local records.

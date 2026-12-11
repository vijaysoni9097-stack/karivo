# Expenses

Open **Expenses → New expense** to record a paid shop expense. Categories include **AC, Fan, Rent, Salaries, Tea, Snacks, Electricity bill, Water bill, Festival gifts, Repairs and Transport**. You can type a custom category; saved categories remain available in the suggestions and filters. Existing saved category names remain unchanged.

Enter the expense date, category, amount and payment mode. **Paid to** and notes/payment reference are optional. Dates must be on or before today; amounts must be greater than zero with at most two decimal places. An expense represents an amount already paid. It does not create an unpaid supplier bill, change metal stock, or change a customer/supplier balance.

## Reports and cash in hand

The page initially shows this month's expenses. Use the From/To dates or shortcuts to view a day or period. Filter by category or search category, payee and notes. The summary shows paid expense count, total expenses, cash expenses and non-cash expenses for the filtered selection. Cancelled entries stay visible in history and are excluded from totals.

Payment modes are Cash, Bank transfer, UPI, Card and Other. **Cash expenses automatically appear as cash out in Cash book**, reduce that day's closing cash, and carry into following days' opening balances. Non-cash expenses are included in expense totals and leave physical cash unchanged. As with bill payments, expenses dated before the cash book's opening date are outside its baseline.

For example, ₹1,000 opening cash minus ₹50 cash paid for tea gives ₹950 closing cash. A ₹500 UPI rent payment appears in expenses and leaves that cash balance at ₹950.

Avoid entering a supplier bill payment again as an expense: bill payments already affect the cash book. This screen records shop overheads independently; it does not calculate GST input credits or prepare tax returns.

## Corrections and recovery

To correct a mistake, choose **Cancel** on the expense and enter a reason, then add the corrected expense. Cancellation preserves the original record, timestamp and reason. It removes the entry from expense totals and cash-book calculations, including earlier dates. Repeated save/cancel requests do not create duplicate movements or reactivate cancelled entries.

Expenses are saved locally, audited, and included in automatic snapshots and unencrypted backup exports. Anyone with access to a backup file can read its records; store files securely. Backup restore recovers both paid and cancelled expenses. Creating or cancelling an expense requires signed-in, licensed write access; expired licenses retain viewing access.

Version 0.6 uses database schema 5. Existing shops receive a `before-v5-*.sqlite3` safety copy before upgrade, with existing shop records and opening cash preserved. Schema 1–4 backups remain restorable; they start with no expense entries. Earlier app versions cannot open a schema 5 database.

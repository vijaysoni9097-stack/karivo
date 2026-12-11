# Cash book

Open **Cash book** in the sidebar to see physical cash in hand for a selected day. Use the date picker, previous/next day buttons, or Today.

On a new installation, enter **Opening cash** and its date when setting up the shop. Enter the physical cash held at the **start of that date**, before the day's receipts and payments; zero is allowed. For an existing shop upgrading to this version, the Cash book screen asks for this opening amount once. Choose a baseline you can reconcile: payments before that date are outside the cash book.

The opening amount and date are saved together and cannot subsequently be changed. Retrying the same save is safe. This prevents later edits from silently changing the cash book's history. Shop opening cash is separate from customer/supplier opening account balances.

## Daily calculation

```text
Opening cash = initial cash + cash received before this day − cash paid before this day
Closing cash = opening cash + today's cash received − today's cash paid
```

- Customer receipts recorded with payment mode **Cash** increase cash.
- Supplier payments recorded with payment mode **Cash** decrease cash.
- Shop expenses recorded with payment mode **Cash** decrease cash. See [Expenses](EXPENSES.md).
- Immediate bill payments and later payments both appear, using the payment date.
- Unpaid bill values, customer/supplier opening balances, fine-metal balances, bank transfers, UPI, card and other payment modes do not change physical cash.
- Days without cash movements carry the balance forward. A negative balance remains visible with a warning so incorrect opening cash or missing receipts can be investigated.
- Cancelled bills, reversed payments and cancelled expenses are excluded. Like the existing ledgers, reports reflect the current valid records, including when viewing an earlier date.

For example, ₹10,000 opening cash, ₹5,000 cash received and ₹2,000 cash paid give ₹13,000 closing cash. The next day's opening is ₹13,000.

Each cash movement shows the party or expense category, bill/reference, amount in/out and running balance. Select a bill number to view its bill; expense rows show the payee and notes. General expenses can be entered from **Expenses**. Owner deposits/withdrawals and manual cash adjustments do not yet have an entry workflow. Within a day, bill payments appear before expense rows; both contribute to the same daily total.

## Storage and recovery

Opening cash is stored locally in SQLite, included in snapshots and unencrypted backup exports, and recovered with the shop's records. Anyone with access to a backup file can read its records; store files securely. Cash book totals are calculated from saved payments and expenses, rather than stored as a separate mutable balance. Licensed write access and a signed-in session are required to set opening cash; viewing remains available in read-only mode.

Opening cash was introduced in schema 4. An existing shop gets a `before-v4-*.sqlite3` recovery copy during that migration; its opening cash is left unset until the owner enters it. Restoring a schema 1–3 backup upgrades it and asks for opening cash if none was recorded. Version 0.6 adds expenses in schema 5 with a further `before-v5-*.sqlite3` safety copy; existing opening cash stays unchanged. Older app versions cannot open schemas newer than they support.

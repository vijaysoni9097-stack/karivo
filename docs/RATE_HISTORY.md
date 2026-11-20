# Entered rates and rate history

Enter **Rate per fine gram (₹)** directly on each sale or purchase. No daily-rate setup is required. Fine weight is entered grams × tunch / 100, and its value is fine grams × the entered rate. Rates must be positive, have at most two decimal places, and not exceed ₹10,000,000/g.

Standalone daily/reference-rate controls and the Overview metal-rate cards have been removed. Each new invoice starts with a blank rate field; enter the agreed rate before posting. Existing reference entries are retained in history only and do not prefill new invoices.

## Pricing and saved records

- Each posted main bill line saves its actual rate, fine weight and value. Different purchases or sales on the same day may use different rates.
- Temporary bills use one metal and one agreed rate across their main items. Editing the rate updates the other items of the same metal in that draft, and additional same-metal items reuse it. Switching an item to another metal clears the previous metal's agreed rate so the other metal’s rate must be entered manually.
- Gold-purchase Badla and cash-settlement Jama use the bill's entered rate. The existing gold-purchase-only Badla rule stays in effect. GST bill calculations also use their entered line rates; GST percentage remains a separate field.
- In metal-account mode, entered cash charges remain separate from fine-metal balances; the entered rate is retained for reference.
- A later bill never reprices an issued bill. Backups and restore preserve the original line rates and values. No database schema change is needed because issued rates were already stored on bill lines.

## Historical table and line chart

Open **Rate history** in the sidebar. Select **Gold** or **Silver**, a date range, and optionally Purchase, Sale or Past reference. The table lists every matching main bill-line rate, its bill/party/item, date, saved timestamp and status, alongside historical reference revisions. Bill numbers open the original bill. Rates are read from saved records, rather than inferred from today's reference or the current bill balance.

The chart plots **rate per fine gram versus business date**, with separate purchase, sale and reference lines. When several rates exist for the same source/date, the point is their arithmetic average rounded half-up to paise, with each main bill line counted once. It is not weighted by quantity. The table keeps all individual values. Hover or focus a point to see its average and entry count. Dates without entries have no new points; a single date is shown as a point.

Cancelled bill rates are excluded by default. **Include cancelled bills in records** makes their original rates visible in the table, with a Cancelled status; they remain excluded from chart averages. Overview has no daily-rate section.

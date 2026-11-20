use crate::{
    calculations::*,
    database::{audit, id, now, text, Database},
    models::*,
};
use anyhow::{ensure, Context, Result};
use chrono::{Datelike, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};

pub type ComputedLine = (String, String, String, String, Calculation);

fn contact(value: &str, label: &str, max: usize) -> Result<String> {
    ensure!(
        value.chars().count() <= max && !value.chars().any(|c| c.is_control() && c != '\n'),
        "{label} is too long or contains unsupported characters."
    );
    Ok(value.trim().to_string())
}
pub fn state_and_gstin(state: &str, gstin: &str, required: bool) -> Result<()> {
    ensure!(
        !required || (!state.is_empty() && !gstin.is_empty()),
        "Enter the supplier GSTIN and state in the shop/party profile first."
    );
    if !state.is_empty() {
        ensure!(
            state.len() == 2 && state.bytes().all(|b| b.is_ascii_digit()) && state != "00",
            "Enter a two-digit GST state code."
        );
    }
    if !gstin.is_empty() {
        let b = gstin.as_bytes();
        ensure!(
            b.len() == 15
                && b[..2].iter().all(u8::is_ascii_digit)
                && b[2..7].iter().all(u8::is_ascii_uppercase)
                && b[7..11].iter().all(u8::is_ascii_digit)
                && b[11].is_ascii_uppercase()
                && b[12].is_ascii_alphanumeric()
                && b[13] == b'Z'
                && b[14].is_ascii_alphanumeric(),
            "Enter a valid 15-character GSTIN format."
        );
        ensure!(
            &gstin[..2] == state,
            "GSTIN prefix must match the profile's state code."
        );
    }
    Ok(())
}
fn normalize_opening(input: &OpeningBalances) -> Result<OpeningBalances> {
    let normalize = |value: &str, scale| -> Result<String> {
        let n = signed_units(value, scale)?;
        ensure!(
            n.abs() <= 1_000_000_000_000_000,
            "Opening balance is too large."
        );
        Ok(format_units(n, scale))
    };
    Ok(OpeningBalances {
        sale_cash: normalize(&input.sale_cash, 2)?,
        purchase_cash: normalize(&input.purchase_cash, 2)?,
        sale_gold: normalize(&input.sale_gold, 8)?,
        purchase_gold: normalize(&input.purchase_gold, 8)?,
        sale_silver: normalize(&input.sale_silver, 8)?,
        purchase_silver: normalize(&input.purchase_silver, 8)?,
    })
}
impl Database {
    pub fn save_shop(&mut self, token: &str, input: Shop) -> Result<()> {
        self.authorize(token)?;
        let name = text(&input.name, "Shop name", 100)?;
        let gstin = input.gstin.trim().to_uppercase();
        let state = input.state_code.trim();
        state_and_gstin(state, &gstin, false)?;
        let tx = self.conn.transaction()?;
        tx.execute(
            "UPDATE shop SET name=?1,address=?2,phone=?3,gstin=?4,state_code=?5 WHERE id=1",
            params![
                name,
                contact(&input.address, "Shop address", 500)?,
                contact(&input.phone, "Shop phone", 40)?,
                gstin,
                state
            ],
        )?;
        audit(
            &tx,
            "shop.updated",
            "1",
            "Shop contact and GST profile updated",
        )?;
        tx.commit()?;
        Ok(())
    }
    pub fn save_party(&mut self, token: &str, input: PartyInput) -> Result<()> {
        self.authorize(token)?;
        let name = text(&input.name, "Customer/supplier name", 100)?;
        let gstin = input.gstin.trim().to_uppercase();
        let state = input.state_code.trim();
        state_and_gstin(state, &gstin, false)?;
        let opening = normalize_opening(&input.opening)?;
        let encoded = serde_json::to_string(&opening)?;
        let party_id = input.id.unwrap_or_else(id);
        let previous: Option<String> = self
            .conn
            .query_row(
                "SELECT opening FROM parties WHERE id=?1",
                [&party_id],
                |r| r.get(0),
            )
            .optional()?;
        ensure!(
            !self.conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM parties WHERE name=?1 COLLATE NOCASE AND id<>?2)",
                params![name, party_id],
                |r| r.get::<_, bool>(0)
            )?,
            "A party with that name already exists."
        );
        if let Some(value) = previous {
            let existing: OpeningBalances = serde_json::from_str(&value)?;
            if self.conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM bills WHERE party_id=?1)",
                [&party_id],
                |r| r.get::<_, bool>(0),
            )? {
                ensure!(serde_json::to_string(&normalize_opening(&existing)?)?==encoded,"Opening balances cannot be changed after a bill exists. Contact details can still be updated.");
            }
        }
        let tx = self.conn.transaction()?;
        tx.execute("INSERT INTO parties(id,name,phone,address,gstin,state_code,opening) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(id) DO UPDATE SET name=excluded.name,phone=excluded.phone,address=excluded.address,gstin=excluded.gstin,state_code=excluded.state_code,opening=excluded.opening",params![party_id,name,contact(&input.phone,"Phone",40)?,contact(&input.address,"Address",500)?,gstin,state,encoded])?;
        audit(&tx, "party.saved", &party_id, &name)?;
        tx.commit()?;
        Ok(())
    }
    pub(crate) fn party_profile(&self, party_id: &str) -> Result<Party> {
        let mut party = self
            .conn
            .query_row(
                "SELECT id,name,phone,address,gstin,state_code,opening FROM parties WHERE id=?1",
                [party_id],
                |r| {
                    Ok(Party {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        phone: r.get(2)?,
                        address: r.get(3)?,
                        gstin: r.get(4)?,
                        state_code: r.get(5)?,
                        ..Party::default()
                    })
                },
            )
            .optional()?
            .context("Choose a customer or supplier.")?;
        let opening: String =
            self.conn
                .query_row("SELECT opening FROM parties WHERE id=?1", [party_id], |r| {
                    r.get(0)
                })?;
        party.opening = serde_json::from_str(&opening)?;
        let o = &party.opening;
        let mut values = [
            signed_units(&o.sale_cash, 2)?,
            signed_units(&o.purchase_cash, 2)?,
            signed_units(&o.sale_gold, 8)?,
            signed_units(&o.purchase_gold, 8)?,
            signed_units(&o.sale_silver, 8)?,
            signed_units(&o.purchase_silver, 8)?,
        ];
        let mut stmt=self.conn.prepare("SELECT kind,total-COALESCE((SELECT SUM(amount) FROM payments WHERE bill_id=b.id AND reversed=0),0),details FROM bills b WHERE party_id=?1 AND status='posted' ORDER BY rowid")?;
        let rows = stmt
            .query_map([party_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (kind, cash, details) in rows {
            let offset = if kind == "sale" { 0 } else { 1 };
            values[offset] = values[offset]
                .checked_add(cash)
                .context("Cash balance is too large.")?;
            let details: BillDetails = serde_json::from_str(&details)?;
            if let Some(rough) = details.rough.filter(|r| r.cash_settlement.is_none()) {
                let index = if rough.metal == "gold" { 2 } else { 4 } + offset;
                let delta = signed_units(&rough.new_fine, 8)? - signed_units(&rough.jama_fine, 8)?;
                values[index] = values[index]
                    .checked_add(delta)
                    .context("Fine-metal balance is too large.")?;
            }
        }
        party.balances = OpeningBalances {
            sale_cash: format_units(values[0], 2),
            purchase_cash: format_units(values[1], 2),
            sale_gold: format_units(values[2], 8),
            purchase_gold: format_units(values[3], 8),
            sale_silver: format_units(values[4], 8),
            purchase_silver: format_units(values[5], 8),
        };
        party.receivable = format_units(values[0].max(0) + (-values[1]).max(0), 2);
        party.payable = format_units(values[1].max(0) + (-values[0]).max(0), 2);
        Ok(party)
    }
}

pub fn document_number(conn: &Connection, input: &BillInput) -> Result<String> {
    let date = NaiveDate::parse_from_str(&input.date, "%Y-%m-%d")?;
    let year = if date.month() >= 4 {
        date.year()
    } else {
        date.year() - 1
    };
    let start = format!("{year:04}-04-01");
    let end = format!("{:04}-04-01", year + 1);
    let n: i64 = conn.query_row(
        "SELECT COUNT(*)+1 FROM bills WHERE kind=?1 AND document_type=?2 AND date>=?3 AND date<?4",
        params![
            input.kind.as_str(),
            input.document_type.as_str(),
            start,
            end
        ],
        |r| r.get(0),
    )?;
    let prefix = match (input.document_type, input.kind) {
        (DocumentType::Gst, BillKind::Sale) => "GS",
        (DocumentType::Gst, BillKind::Purchase) => "GP",
        (DocumentType::Temp, BillKind::Sale) => "TS",
        (DocumentType::Temp, BillKind::Purchase) => "TP",
        (_, BillKind::Sale) => "LS",
        _ => "LP",
    };
    let result = format!("{prefix}{:02}{:02}-{n:05}", year % 100, (year + 1) % 100);
    ensure!(result.len() <= 16, "Invoice number series is exhausted.");
    Ok(result)
}

pub fn prepare_details(
    conn: &Connection,
    input: &BillInput,
    party: Party,
    shop: Shop,
    lines: &[ComputedLine],
) -> Result<(BillDetails, i64)> {
    let mut details = BillDetails {
        shop: Some(shop.clone()),
        party: Some(party.clone()),
        ..BillDetails::default()
    };
    if input.document_type == DocumentType::Gst {
        let tax = input
            .tax
            .as_ref()
            .context("GST invoice details are required.")?;
        ensure!(
            tax.lines.len() == lines.len(),
            "Add an HSN and GST rate for every invoice line."
        );
        let partner = Shop {
            name: party.name.clone(),
            address: party.address.clone(),
            phone: party.phone.clone(),
            gstin: party.gstin.clone(),
            state_code: party.state_code.clone(),
            currency: shop.currency.clone(),
            owner: String::new(),
        };
        let (seller, buyer) = if input.kind == BillKind::Sale {
            (shop, partner)
        } else {
            (partner, shop)
        };
        ensure!(
            !seller.address.is_empty() && !buyer.address.is_empty(),
            "Add the supplier and customer addresses before posting a GST bill."
        );
        state_and_gstin(&seller.state_code, &seller.gstin, true)?;
        state_and_gstin(&buyer.state_code, &buyer.gstin, false)?;
        ensure!(
            tax.place_of_supply.len() == 2
                && tax.place_of_supply.bytes().all(|b| b.is_ascii_digit())
                && tax.place_of_supply != "00",
            "Enter a two-digit place-of-supply state code."
        );
        if input.kind == BillKind::Purchase {
            text(&tax.supplier_invoice_number, "Supplier invoice number", 16)?;
        }
        let interstate = seller.state_code != tax.place_of_supply;
        let mut rows = Vec::new();
        let (mut taxable, mut cgst, mut sgst, mut igst) = (0_i64, 0_i64, 0_i64, 0_i64);
        for (line, rate) in lines.iter().zip(&tax.lines) {
            ensure!(
                [4, 6, 8].contains(&rate.hsn.len()) && rate.hsn.bytes().all(|b| b.is_ascii_digit()),
                "HSN must contain 4, 6, or 8 digits."
            );
            let (c, s, i) = tax_amounts(line.4.value, &rate.gst_rate, interstate)?;
            taxable = taxable
                .checked_add(line.4.value)
                .context("Taxable value too large.")?;
            cgst += c;
            sgst += s;
            igst += i;
            rows.push(TaxLine {
                hsn: rate.hsn.clone(),
                gst_rate: format_units(parse_units(&rate.gst_rate, 2)?, 2),
                taxable: format_units(line.4.value, 2),
                cgst: format_units(c, 2),
                sgst: format_units(s, 2),
                igst: format_units(i, 2),
            });
        }
        details.tax = Some(TaxInvoice {
            seller,
            buyer,
            place_of_supply: tax.place_of_supply.clone(),
            supplier_invoice_number: tax.supplier_invoice_number.trim().to_string(),
            taxable: format_units(taxable, 2),
            cgst: format_units(cgst, 2),
            sgst: format_units(sgst, 2),
            igst: format_units(igst, 2),
            lines: rows,
        });
        return Ok((details, cgst + sgst + igst));
    }
    if input.document_type == DocumentType::Temp {
        let latest: Option<String> = conn.query_row(
            "SELECT MAX(date) FROM bills WHERE party_id=?1 AND kind=?2 AND status='posted'",
            params![input.party_id, input.kind.as_str()],
            |r| r.get(0),
        )?;
        ensure!(latest.as_ref().is_none_or(|value|input.date>=*value),"A temporary bill cannot predate this account's latest posted bill, because it carries forward the current balance.");
        let rough = input
            .rough
            .as_ref()
            .context("Temporary receipt details are required.")?;
        ensure!(rough.jama.len() <= 40, "Use at most 40 Jama items.");
        let metal = lines[0].3.clone();
        ensure!(
            lines.iter().all(|l| l.3 == metal),
            "Use a separate temporary bill for each metal so balances remain meaningful."
        );
        let rate = parse_units(&rough.badla_percent, 3)?;
        ensure!(rate <= 100_000, "Badla must be between 0 and 100%.");
        ensure!(
            rate == 0 || (metal == "gold" && input.kind == BillKind::Purchase),
            "Badla applies only when the shop buys gold from a customer."
        );
        let item_fine = lines.iter().try_fold(0_i64, |sum, l| {
            sum.checked_add(l.4.fine).context("Fine weight too large.")
        })?;
        let weight = lines.iter().map(|l| l.4.weight).sum::<i64>();
        let badla = i64::try_from((i128::from(item_fine) * i128::from(rate) + 50_000) / 100_000)?;
        let total = lines.iter().map(|l| l.4.value).sum::<i64>();
        let old_cash = if input.kind == BillKind::Sale {
            &party.balances.sale_cash
        } else {
            &party.balances.purchase_cash
        };
        let old_fine = match (input.kind, metal.as_str()) {
            (BillKind::Sale, "gold") => &party.balances.sale_gold,
            (BillKind::Purchase, "gold") => &party.balances.purchase_gold,
            (BillKind::Sale, _) => &party.balances.sale_silver,
            _ => &party.balances.purchase_silver,
        };
        let mut jama = Vec::new();
        let mut jama_fine = 0_i64;
        for input_line in &rough.jama {
            let (name, item_metal): (String, String) = conn
                .query_row(
                    "SELECT name,metal FROM item_types WHERE id=?1 AND active=1",
                    [&input_line.item_type_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .context("Choose an active Jama item type.")?;
            ensure!(
                item_metal == metal,
                "Jama must use the same metal as the temporary bill."
            );
            let (w, p) = weight_and_purity(&input_line.weight, &input_line.purity)?;
            jama_fine += w * p;
            jama.push(BillLine {
                id: id(),
                item_type_id: input_line.item_type_id.clone(),
                item_name: name,
                metal: metal.clone(),
                weight: format_units(w, 3),
                purity: format_units(p, 3),
                fine_weight: format_units(w * p, 8),
                rate: "0.00".into(),
                value: "0.00".into(),
            });
        }
        let new_fine = item_fine + badla;
        let mut cash_settlement = None;
        let mut cash_total = total;
        if rough.cash_pricing {
            let per_gram = lines[0].4.rate;
            ensure!(
                lines.iter().all(|l| l.4.rate == per_gram),
                "Enter the same rate per fine gram on all main items in this temporary bill."
            );
            ensure!(jama_fine <= new_fine, "Jama exceeds this bill's fine weight{}. Reduce Jama or use a metal-account bill for a metal advance.", if metal == "gold" && input.kind == BillKind::Purchase { " including Badla" } else { "" });
            let price = |fine: i64| -> Result<i64> {
                Ok(i64::try_from(
                    (i128::from(fine) * i128::from(per_gram) + 50_000_000) / 100_000_000,
                )?)
            };
            let badla_cash = price(badla)?;
            let mut jama_cash = 0_i64;
            for line in &mut jama {
                let value = price(parse_units(&line.fine_weight, 8)?)?;
                line.rate = format_units(per_gram, 2);
                line.value = format_units(value, 2);
                jama_cash = jama_cash
                    .checked_add(value)
                    .context("Jama value is too large.")?;
            }
            cash_total = total
                .checked_add(badla_cash)
                .and_then(|v| v.checked_sub(jama_cash))
                .context("Cash value is too large.")?;
            ensure!(cash_total >= 0, "Jama cash value exceeds this bill's value. Reduce Jama or use a metal-account bill.");
            cash_settlement = Some(CashSettlement {
                rate: format_units(per_gram, 2),
                base_cash: format_units(total, 2),
                badla_cash: format_units(badla_cash, 2),
                jama_cash: format_units(jama_cash, 2),
                total_cash: format_units(cash_total, 2),
                net_fine: format_units(new_fine - jama_fine, 8),
            });
        }
        let combined_fine = signed_units(old_fine, 8)?
            .checked_add(new_fine)
            .context("Fine balance too large.")?;
        let combined_cash = signed_units(old_cash, 2)?
            .checked_add(cash_total)
            .context("Cash balance too large.")?;
        details.rough = Some(RoughSummary {
            metal,
            badla_percent: format_units(rate, 3),
            badla_fine: format_units(badla, 8),
            entered_weight: format_units(weight, 3),
            item_fine: format_units(item_fine, 8),
            new_fine: format_units(new_fine, 8),
            old_cash: old_cash.clone(),
            old_fine: old_fine.clone(),
            combined_cash: format_units(combined_cash, 2),
            combined_fine: format_units(combined_fine, 8),
            jama_fine: format_units(jama_fine, 8),
            final_cash: format_units(combined_cash - parse_units(&input.payment, 2)?, 2),
            final_fine: if rough.cash_pricing {
                old_fine.clone()
            } else {
                format_units(combined_fine - jama_fine, 8)
            },
            jama,
            cash_settlement,
        });
    }
    Ok((details, 0))
}

pub fn post_jama(conn: &Connection, input: &BillInput, details: &BillDetails) -> Result<()> {
    let Some(rough) = &details.rough else {
        return Ok(());
    };
    for line in &rough.jama {
        let w = parse_units(&line.weight, 3)?;
        let p = parse_units(&line.purity, 3)?;
        conn.execute(
            "INSERT INTO jama_lines VALUES (?1,?2,?3,?4,?5,?6)",
            params![line.id, input.request_id, line.item_type_id, w, p, w * p],
        )?;
        if input.kind == BillKind::Sale {
            conn.execute("INSERT INTO stock_lots(id,item_type_id,source_line,original_weight,remaining_weight,purity,created_at,source_jama) VALUES (?1,?2,NULL,?3,?3,?4,?5,?6)",params![id(),line.item_type_id,w,p,now(),line.id])?;
        } else {
            let mut stmt=conn.prepare("SELECT s.id,s.remaining_weight FROM stock_lots s LEFT JOIN bill_lines bl ON bl.id=s.source_line LEFT JOIN bills b ON b.id=bl.bill_id LEFT JOIN jama_lines j ON j.id=s.source_jama LEFT JOIN bills jb ON jb.id=j.bill_id WHERE s.item_type_id=?1 AND s.purity=?2 AND s.remaining_weight>0 AND COALESCE(b.date,jb.date,'0000-01-01')<=?3 ORDER BY s.rowid")?;
            let lots = stmt
                .query_map(params![line.item_type_id, p, input.date], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let mut needed = w;
            for (lot, available) in lots {
                let used = needed.min(available);
                if used == 0 {
                    break;
                }
                conn.execute(
                    "UPDATE stock_lots SET remaining_weight=remaining_weight-?1 WHERE id=?2",
                    params![used, lot],
                )?;
                conn.execute(
                    "INSERT INTO jama_allocations VALUES (?1,?2,?3)",
                    params![line.id, lot, used],
                )?;
                needed -= used;
            }
            ensure!(needed==0,"Not enough matching {} stock to issue the Jama metal. Record its purchase or opening stock first.",line.item_name);
        }
    }
    Ok(())
}

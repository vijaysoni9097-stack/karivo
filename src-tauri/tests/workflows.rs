use karivo_lib::{database::Database, models::*};
use tempfile::{tempdir, TempDir};
use uuid::Uuid;

struct ShopFixture {
    _directory: TempDir,
    db: Database,
    token: String,
    item: String,
    party: String,
}
impl ShopFixture {
    fn new() -> Self {
        let directory = tempdir().unwrap();
        let mut db = Database::open(directory.path()).unwrap();
        let session = db
            .setup("Test Bullion", "owner", "local-password-123")
            .unwrap();
        db.save_rate(&session.token, Metal::Gold, "2026-11-04", "6000")
            .unwrap();
        db.add_party(&session.token, "Trading Partner", "12345")
            .unwrap();
        let snapshot = db.snapshot(&session.token).unwrap();
        let item = snapshot
            .item_types
            .iter()
            .find(|t| t.metal == "gold")
            .unwrap()
            .id
            .clone();
        let party = snapshot.parties[0].id.clone();
        Self {
            _directory: directory,
            db,
            token: session.token,
            item,
            party,
        }
    }
    fn input(&self, kind: BillKind, weight: &str, payment: &str) -> BillInput {
        BillInput {
            request_id: Uuid::new_v4().to_string(),
            kind,
            date: "2026-11-04".into(),
            party_id: self.party.clone(),
            lines: vec![LineInput {
                item_type_id: self.item.clone(),
                weight: weight.into(),
                purity: "50".into(),
                rate: None,
            }],
            payment: payment.into(),
            payment_mode: "cash".into(),
            note: String::new(),
            document_type: DocumentType::Legacy,
            tax: None,
            rough: None,
        }
    }
    fn purchase(&mut self) -> String {
        let input = self.input(BillKind::Purchase, "10", "0");
        self.db.post_bill(&self.token, input).unwrap()
    }
}

#[test]
fn purchase_sale_and_partial_payments_reconcile_separate_money_balances_and_stock() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let input = shop.input(BillKind::Sale, "4", "1000");
    let sale = shop.db.post_bill(&shop.token, input).unwrap();
    shop.db
        .record_payment(
            &shop.token,
            PaymentInput {
                request_id: Uuid::new_v4().to_string(),
                bill_id: sale,
                amount: "500".into(),
                date: "2026-11-04".into(),
                mode: "bank".into(),
                reference: "receipt".into(),
            },
        )
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.stock[0].weight, "6");
    assert_eq!(snapshot.stock[0].fine_weight, "3");
    assert_eq!(snapshot.parties[0].receivable, "10500.00");
    assert_eq!(snapshot.parties[0].payable, "30000.00");
    assert_eq!(snapshot.bills[0].paid, "1500.00");
}

#[test]
fn insufficient_stock_rolls_back_all_lines_and_the_immediate_payment() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let mut input = shop.input(BillKind::Sale, "2", "100");
    input.lines.push(LineInput {
        item_type_id: shop.item.clone(),
        weight: "100".into(),
        purity: "50".into(),
        rate: None,
    });
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.bills.len(), 1);
    assert_eq!(snapshot.stock[0].weight, "10");
    assert!(snapshot.payments.is_empty());
}

#[test]
fn rate_correction_does_not_reprice_historical_bills() {
    let mut shop = ShopFixture::new();
    let purchase = shop.purchase();
    shop.db
        .save_rate(&shop.token, Metal::Gold, "2026-11-04", "7000")
        .unwrap();
    let input = shop.input(BillKind::Sale, "4", "0");
    shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(
        snapshot
            .bills
            .iter()
            .find(|b| b.id == purchase)
            .unwrap()
            .lines[0]
            .rate,
        "6000.00"
    );
    assert_eq!(snapshot.bills[0].total, "14000.00");
}

#[test]
fn duplicate_requests_cannot_post_a_bill_or_payment_twice() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let input = shop.input(BillKind::Sale, "4", "0");
    let request = input.request_id.clone();
    shop.db.post_bill(&shop.token, input).unwrap();
    let mut duplicate = shop.input(BillKind::Sale, "4", "0");
    duplicate.request_id = request.clone();
    shop.db.post_bill(&shop.token, duplicate).unwrap();
    let payment_id = Uuid::new_v4().to_string();
    for _ in 0..2 {
        shop.db
            .record_payment(
                &shop.token,
                PaymentInput {
                    request_id: payment_id.clone(),
                    bill_id: request.clone(),
                    amount: "100".into(),
                    date: "2026-11-04".into(),
                    mode: "cash".into(),
                    reference: String::new(),
                },
            )
            .unwrap();
    }
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.bills.len(), 2);
    assert_eq!(snapshot.payments.len(), 1);
    assert_eq!(snapshot.stock[0].weight, "6");
}

#[test]
fn reversing_a_sale_restores_stock_and_reverses_its_payments() {
    let mut shop = ShopFixture::new();
    let purchase = shop.purchase();
    let input = shop.input(BillKind::Sale, "4", "100");
    let sale = shop.db.post_bill(&shop.token, input).unwrap();
    assert!(shop
        .db
        .void_bill(&shop.token, &purchase, "Incorrect supplier")
        .is_err());
    shop.db
        .void_bill(&shop.token, &sale, "Incorrect sale")
        .unwrap();
    shop.db
        .void_bill(&shop.token, &sale, "Retry cancellation")
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.stock[0].weight, "10");
    assert!(snapshot.payments[0].reversed);
    assert_eq!(snapshot.parties[0].receivable, "0.00");
    shop.db
        .void_bill(&shop.token, &purchase, "Incorrect supplier")
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert!(snapshot.stock.is_empty());
    assert_eq!(snapshot.bills.len(), 2);
    assert_eq!(snapshot.parties[0].payable, "0.00");
}

#[test]
fn matching_purity_and_rate_date_are_required() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let mut input = shop.input(BillKind::Sale, "1", "0");
    input.lines[0].purity = "99.9".into();
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    let mut input = shop.input(BillKind::Sale, "1", "0");
    input.date = "2026-11-03".into();
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    shop.db
        .save_rate(&shop.token, Metal::Gold, "2026-11-03", "6000")
        .unwrap();
    let mut input = shop.input(BillKind::Sale, "1", "0");
    input.date = "2026-11-03".into();
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    assert_eq!(shop.db.snapshot(&shop.token).unwrap().stock[0].weight, "10");
}

#[test]
fn records_survive_reopening_but_sessions_do_not() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let mut reopened = Database::open(shop._directory.path()).unwrap();
    assert!(reopened.snapshot(&shop.token).is_err());
    assert!(reopened.login("owner", "incorrect-password").is_err());
    let session = reopened.login("owner", "local-password-123").unwrap();
    assert_eq!(reopened.snapshot(&session.token).unwrap().bills.len(), 1);
}

#[test]
fn encrypted_backups_restore_on_a_fresh_installation() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let path = shop._directory.path().join("portable.karivo");
    shop.db
        .export_backup(&shop.token, &path, "portable recovery password")
        .unwrap();
    let target_dir = tempdir().unwrap();
    let mut target = Database::open(target_dir.path()).unwrap();
    target
        .restore_backup(None, &path, "portable recovery password", "RESTORE")
        .unwrap();
    let session = target.login("owner", "local-password-123").unwrap();
    let snapshot = target.snapshot(&session.token).unwrap();
    assert_eq!(snapshot.shop.name, "Test Bullion");
    assert_eq!(snapshot.bills.len(), 1);
    assert_eq!(snapshot.stock[0].fine_weight, "5");
}

#[test]
fn restore_replaces_newer_records_and_invalidates_the_session() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let path = shop._directory.path().join("portable.karivo");
    shop.db
        .export_backup(&shop.token, &path, "portable recovery password")
        .unwrap();
    shop.db
        .add_party(&shop.token, "Created after backup", "")
        .unwrap();
    assert!(shop
        .db
        .restore_backup(Some(&shop.token), &path, "wrong password", "RESTORE")
        .is_err());
    assert_eq!(shop.db.snapshot(&shop.token).unwrap().parties.len(), 2);
    assert!(shop
        .db
        .restore_backup(Some(&shop.token), &path, "portable recovery password", "no")
        .is_err());
    shop.db
        .restore_backup(
            Some(&shop.token),
            &path,
            "portable recovery password",
            "RESTORE",
        )
        .unwrap();
    assert!(shop.db.snapshot(&shop.token).is_err());
    let session = shop.db.login("owner", "local-password-123").unwrap();
    assert_eq!(shop.db.snapshot(&session.token).unwrap().parties.len(), 1);
}

#[test]
fn local_snapshot_restore_preserves_a_recoverable_pre_restore_copy() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    shop.db.manual_local_backup(&shop.token).unwrap();
    let selected = shop.db.snapshot(&shop.token).unwrap().backups[0].id.clone();
    shop.db.add_party(&shop.token, "Newer party", "").unwrap();
    assert!(shop
        .db
        .restore_local_snapshot("invalid session", &selected, "RESTORE")
        .is_err());
    shop.db
        .restore_local_snapshot(&shop.token, &selected, "RESTORE")
        .unwrap();
    let session = shop.db.login("owner", "local-password-123").unwrap();
    let snapshot = shop.db.snapshot(&session.token).unwrap();
    assert_eq!(snapshot.parties.len(), 1);
    let safety = snapshot.backups[0].id.clone();
    shop.db
        .restore_local_snapshot(&session.token, &safety, "RESTORE")
        .unwrap();
    let session = shop.db.login("owner", "local-password-123").unwrap();
    assert_eq!(shop.db.snapshot(&session.token).unwrap().parties.len(), 2);
}

fn profile(shop: &mut ShopFixture, opening: OpeningBalances) {
    let mut settings = shop.db.shop().unwrap();
    settings.address = "Shop street, Varanasi 221001".into();
    settings.phone = "9000000000".into();
    settings.gstin = "09ABCDE1234F1Z5".into();
    settings.state_code = "09".into();
    shop.db.save_shop(&shop.token, settings).unwrap();
    shop.db
        .save_party(
            &shop.token,
            PartyInput {
                id: Some(shop.party.clone()),
                name: "Trading Partner".into(),
                phone: "9111111111".into(),
                address: "Customer street, Varanasi 221001".into(),
                gstin: "09ABCDE1234F1Z5".into(),
                state_code: "09".into(),
                opening,
            },
        )
        .unwrap();
}
fn gst_input(shop: &ShopFixture, kind: BillKind, weight: &str, place: &str) -> BillInput {
    let mut input = shop.input(kind, weight, "0");
    input.document_type = DocumentType::Gst;
    input.tax = Some(TaxInput {
        place_of_supply: place.into(),
        supplier_invoice_number: "SUP-1001".into(),
        lines: vec![TaxLineInput {
            hsn: "7108".into(),
            gst_rate: "3".into(),
        }],
    });
    input
}

#[test]
fn gst_invoices_split_tax_snapshot_contacts_and_use_separate_series() {
    let mut shop = ShopFixture::new();
    profile(&mut shop, OpeningBalances::default());
    let input = gst_input(&shop, BillKind::Purchase, "10", "09");
    let purchase = shop.db.post_bill(&shop.token, input).unwrap();
    let input = gst_input(&shop, BillKind::Sale, "4", "09");
    let sale = shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(
        snapshot.stock[0].sources[0].bill_id.as_deref(),
        Some(purchase.as_str())
    );
    assert_eq!(
        snapshot.stock[0].sources[0].supplier_invoice_number,
        "SUP-1001"
    );
    let bill = snapshot.bills.iter().find(|b| b.id == sale).unwrap();
    assert_eq!(bill.number, "GS2627-00001");
    assert_eq!(bill.total, "12360.00");
    let tax = bill.details.tax.as_ref().unwrap();
    assert_eq!(tax.cgst, "180.00");
    assert_eq!(tax.sgst, "180.00");
    assert_eq!(tax.igst, "0.00");
    assert_eq!(snapshot.stock[0].weight, "6");
    assert_eq!(snapshot.parties[0].receivable, "12360.00");
    assert_eq!(snapshot.parties[0].payable, "30900.00");
    assert_eq!(
        snapshot
            .bills
            .iter()
            .find(|b| b.id == purchase)
            .unwrap()
            .number,
        "GP2627-00001"
    );
    shop.db
        .save_party(
            &shop.token,
            PartyInput {
                id: Some(shop.party.clone()),
                name: "Renamed partner".into(),
                phone: "9222222222".into(),
                address: "New address".into(),
                gstin: "09ABCDE1234F1Z5".into(),
                state_code: "09".into(),
                opening: OpeningBalances::default(),
            },
        )
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let bill = snapshot.bills.iter().find(|b| b.id == sale).unwrap();
    assert_eq!(bill.party_name, "Trading Partner");
    assert_eq!(bill.details.tax.as_ref().unwrap().buyer.phone, "9111111111");
    assert!(bill
        .details
        .tax
        .as_ref()
        .unwrap()
        .buyer
        .address
        .starts_with("Customer street"));
    assert!(shop
        .db
        .void_bill(&shop.token, &sale, "Incorrect GST invoice")
        .is_err());
}

#[test]
fn interstate_gst_and_encrypted_restore_include_tax_totals() {
    let mut shop = ShopFixture::new();
    profile(&mut shop, OpeningBalances::default());
    let input = gst_input(&shop, BillKind::Purchase, "10", "07");
    shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let tax = snapshot.bills[0].details.tax.as_ref().unwrap();
    assert_eq!(tax.igst, "900.00");
    assert_eq!(tax.cgst, "0.00");
    assert_eq!(snapshot.bills[0].total, "30900.00");
    let export = shop._directory.path().join("gst.karivo");
    shop.db
        .export_backup(&shop.token, &export, "a portable GST archive password")
        .unwrap();
    let target_dir = tempdir().unwrap();
    let mut target = Database::open(target_dir.path()).unwrap();
    target
        .restore_backup(None, &export, "a portable GST archive password", "RESTORE")
        .unwrap();
    let session = target.login("owner", "local-password-123").unwrap();
    let recovered = target.snapshot(&session.token).unwrap();
    assert_eq!(
        recovered.bills[0].details.tax.as_ref().unwrap().igst,
        "900.00"
    );
}

#[test]
fn gst_missing_profiles_and_incomplete_hsn_do_not_post_partial_records() {
    let mut shop = ShopFixture::new();
    let input = gst_input(&shop, BillKind::Purchase, "10", "09");
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    profile(&mut shop, OpeningBalances::default());
    let mut input = gst_input(&shop, BillKind::Purchase, "10", "09");
    input.tax.as_mut().unwrap().lines[0].hsn = "bad".into();
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert!(snapshot.bills.is_empty());
    assert!(snapshot.stock.is_empty());
}

#[test]
fn temporary_receipt_carries_signed_balances_badla_and_jama_and_reverses_stock() {
    let mut shop = ShopFixture::new();
    let opening = OpeningBalances {
        purchase_cash: "-4900".into(),
        purchase_gold: "-60.615".into(),
        ..OpeningBalances::default()
    };
    profile(&mut shop, opening);
    let bread = shop
        .db
        .snapshot(&shop.token)
        .unwrap()
        .item_types
        .iter()
        .find(|t| t.metal == "gold" && t.name == "Bread")
        .unwrap()
        .id
        .clone();
    shop.db
        .add_opening_stock(
            &shop.token,
            LineInput {
                item_type_id: bread.clone(),
                weight: "100".into(),
                purity: "100".into(),
                rate: None,
            },
            "Opening pure bread stock",
        )
        .unwrap();
    let mut input = shop.input(BillKind::Purchase, "81.632", "0");
    input.lines[0].purity = "100".into();
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: false,
        badla_percent: "0.300".into(),
        line_amounts: vec!["0".into()],
        jama: vec![LineInput {
            item_type_id: bread,
            weight: "74.920".into(),
            purity: "100".into(),
            rate: None,
        }],
    });
    let bill_id = shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let bill = &snapshot.bills[0];
    let rough = bill.details.rough.as_ref().unwrap();
    assert_eq!(bill.number, "TP2627-00001");
    assert_eq!(rough.badla_fine, "0.244896");
    assert_eq!(rough.final_cash, "-4900.00");
    assert_eq!(rough.final_fine, "-53.658104");
    assert_eq!(snapshot.parties[0].balances.purchase_gold, "-53.658104");
    assert_eq!(snapshot.parties[0].balances.purchase_cash, "-4900.00");
    assert_eq!(
        snapshot
            .stock
            .iter()
            .find(|s| s.item_name == "Bread")
            .unwrap()
            .weight,
        "25.08"
    );
    shop.db
        .void_bill(&shop.token, &bill_id, "Temporary bill corrected")
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.parties[0].balances.purchase_gold, "-60.615");
    assert_eq!(snapshot.stock.len(), 1);
    assert_eq!(snapshot.stock[0].weight, "100");
}

#[test]
fn jama_shortage_rolls_back_temporary_purchase_and_account_changes() {
    let mut shop = ShopFixture::new();
    let bread = shop
        .db
        .snapshot(&shop.token)
        .unwrap()
        .item_types
        .iter()
        .find(|t| t.metal == "gold" && t.name == "Bread")
        .unwrap()
        .id
        .clone();
    let mut input = shop.input(BillKind::Purchase, "10", "0");
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: false,
        badla_percent: "0.3".into(),
        line_amounts: vec!["0".into()],
        jama: vec![LineInput {
            item_type_id: bread,
            weight: "1".into(),
            purity: "100".into(),
            rate: None,
        }],
    });
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert!(snapshot.bills.is_empty());
    assert!(snapshot.stock.is_empty());
    assert_eq!(snapshot.parties[0].balances.purchase_gold, "0");
}

#[test]
fn opening_balance_edits_are_locked_after_a_bill_but_contacts_remain_editable() {
    let mut shop = ShopFixture::new();
    profile(&mut shop, OpeningBalances::default());
    shop.purchase();
    let opening = OpeningBalances {
        sale_cash: "9999".into(),
        ..OpeningBalances::default()
    };
    assert!(shop
        .db
        .save_party(
            &shop.token,
            PartyInput {
                id: Some(shop.party.clone()),
                name: "Partner".into(),
                phone: "1".into(),
                address: "Address".into(),
                gstin: "".into(),
                state_code: "".into(),
                opening
            }
        )
        .is_err());
    profile(&mut shop, OpeningBalances::default());
    assert_eq!(
        shop.db.snapshot(&shop.token).unwrap().parties[0].address,
        "Customer street, Varanasi 221001"
    );
}

#[test]
fn jama_received_on_a_sale_is_stock_and_cannot_be_reversed_after_consumption() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    let bread = shop
        .db
        .snapshot(&shop.token)
        .unwrap()
        .item_types
        .iter()
        .find(|t| t.metal == "gold" && t.name == "Bread")
        .unwrap()
        .id
        .clone();
    let mut input = shop.input(BillKind::Sale, "4", "0");
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: false,
        badla_percent: "0".into(),
        line_amounts: vec!["0".into()],
        jama: vec![LineInput {
            item_type_id: bread.clone(),
            weight: "2".into(),
            purity: "100".into(),
            rate: None,
        }],
    });
    let receipt = shop.db.post_bill(&shop.token, input).unwrap();
    let mut input = shop.input(BillKind::Sale, "1", "0");
    input.lines[0].item_type_id = bread;
    input.lines[0].purity = "100".into();
    let later = shop.db.post_bill(&shop.token, input).unwrap();
    let received = shop.db.snapshot(&shop.token).unwrap();
    let jama_stock = received
        .stock
        .iter()
        .find(|stock| stock.item_name == "Bread")
        .unwrap();
    assert_eq!(jama_stock.sources[0].source, "jama");
    assert_eq!(
        jama_stock.sources[0].bill_id.as_deref(),
        Some(receipt.as_str())
    );
    assert_eq!(jama_stock.sources[0].original_weight, "2");
    assert_eq!(jama_stock.sources[0].remaining_weight, "1");
    assert!(shop
        .db
        .void_bill(&shop.token, &receipt, "Incorrect receipt")
        .is_err());
    shop.db
        .void_bill(&shop.token, &later, "Reverse dependent sale")
        .unwrap();
    shop.db
        .void_bill(&shop.token, &receipt, "Reverse receipt")
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.stock.len(), 1);
    assert_eq!(snapshot.stock[0].weight, "10");
    assert_eq!(snapshot.parties[0].balances.sale_gold, "0");
}

#[test]
fn version_one_database_is_migrated_with_a_safety_copy_and_legacy_values_preserved() {
    use argon2::{password_hash::SaltString, Argon2, PasswordHasher};
    let directory = tempdir().unwrap();
    let file = directory.path().join("karivo.sqlite3");
    let legacy = rusqlite::Connection::open(&file).unwrap();
    legacy
        .execute_batch(include_str!("../src/schema.sql"))
        .unwrap();
    let hash = Argon2::default()
        .hash_password(
            b"local-password-123",
            &SaltString::encode_b64(b"legacy-test-salt").unwrap(),
        )
        .unwrap()
        .to_string();
    legacy
        .execute(
            "INSERT INTO shop(id,name,owner) VALUES (1,'Legacy shop','owner')",
            [],
        )
        .unwrap();
    legacy
        .execute("INSERT INTO users VALUES (1,'owner',?1)", [hash])
        .unwrap();
    legacy
        .execute(
            "INSERT INTO parties VALUES ('party','Original customer','123')",
            [],
        )
        .unwrap();
    legacy
        .execute(
            "INSERT INTO item_types(id,metal,name) VALUES ('type','gold','Batiya')",
            [],
        )
        .unwrap();
    legacy.execute("INSERT INTO bills(id,number,kind,date,party_id,total,created_at) VALUES ('bill','PUR-00001','purchase','2026-11-04','party',3000000,'2026-11-04T10:00:00Z')",[]).unwrap();
    legacy.execute("INSERT INTO bill_lines VALUES ('line','bill','type','Batiya','gold',10000,50000,500000000,600000,3000000)",[]).unwrap();
    drop(legacy);
    let mut upgraded = Database::open(directory.path()).unwrap();
    let session = upgraded.login("owner", "local-password-123").unwrap();
    let snapshot = upgraded.snapshot(&session.token).unwrap();
    assert_eq!(snapshot.bills[0].total, "30000.00");
    assert_eq!(snapshot.bills[0].number, "PUR-00001");
    assert_eq!(snapshot.bills[0].document_type, "legacy");
    assert_eq!(snapshot.parties[0].phone, "123");
    assert_eq!(snapshot.parties[0].address, "");
    assert!(std::fs::read_dir(directory.path())
        .unwrap()
        .any(|entry| entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("before-v2-")));
}

#[test]
fn backdated_sale_cannot_consume_metal_received_as_jama_in_the_future() {
    let mut shop = ShopFixture::new();
    shop.purchase();
    shop.db
        .save_rate(&shop.token, Metal::Gold, "2026-11-05", "6000")
        .unwrap();
    let bread = shop
        .db
        .snapshot(&shop.token)
        .unwrap()
        .item_types
        .iter()
        .find(|t| t.metal == "gold" && t.name == "Bread")
        .unwrap()
        .id
        .clone();
    let mut input = shop.input(BillKind::Sale, "4", "0");
    input.date = "2026-11-05".into();
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: false,
        badla_percent: "0".into(),
        line_amounts: vec!["0".into()],
        jama: vec![LineInput {
            item_type_id: bread.clone(),
            weight: "2".into(),
            purity: "100".into(),
            rate: None,
        }],
    });
    shop.db.post_bill(&shop.token, input).unwrap();
    let mut input = shop.input(BillKind::Sale, "1", "0");
    input.lines[0].item_type_id = bread;
    input.lines[0].purity = "100".into();
    assert!(shop.db.post_bill(&shop.token, input).is_err());
    assert_eq!(shop.db.snapshot(&shop.token).unwrap().bills.len(), 2);
}

#[test]
fn cash_priced_temporary_bill_uses_fine_weight_and_ignores_submitted_manual_amounts() {
    let mut shop = ShopFixture::new();
    let mut input = shop.input(BillKind::Purchase, "10", "30000");
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: true,
        badla_percent: "0".into(),
        line_amounts: vec!["1".into()],
        jama: vec![],
    });
    let id = shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let bill = &snapshot.bills[0];
    assert_eq!(bill.total, "30000.00");
    assert_eq!(bill.lines[0].value, "30000.00");
    assert_eq!(bill.paid, "30000.00");
    assert_eq!(snapshot.parties[0].balances.purchase_cash, "0.00");
    assert_eq!(snapshot.parties[0].balances.purchase_gold, "0");
    assert_eq!(snapshot.stock[0].fine_weight, "5");
    assert_eq!(
        bill.details
            .rough
            .as_ref()
            .unwrap()
            .cash_settlement
            .as_ref()
            .unwrap()
            .net_fine,
        "5"
    );
    shop.db
        .save_rate(&shop.token, Metal::Gold, "2026-11-04", "7000")
        .unwrap();
    assert_eq!(
        shop.db.snapshot(&shop.token).unwrap().bills[0].total,
        "30000.00"
    );
    shop.db.void_bill(&shop.token, &id, "Correction").unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert!(snapshot.stock.is_empty());
    assert_eq!(snapshot.parties[0].balances.purchase_cash, "0.00");
}

#[test]
fn cash_priced_badla_jama_balances_reversals_and_encrypted_restore_reconcile() {
    let mut shop = ShopFixture::new();
    shop.db
        .add_opening_stock(
            &shop.token,
            LineInput {
                item_type_id: shop.item.clone(),
                weight: "2".into(),
                purity: "100".into(),
                rate: None,
            },
            "Jama stock",
        )
        .unwrap();
    let mut input = shop.input(BillKind::Purchase, "10", "1000");
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: true,
        badla_percent: "10".into(),
        line_amounts: vec![],
        jama: vec![LineInput {
            item_type_id: shop.item.clone(),
            weight: "1".into(),
            purity: "100".into(),
            rate: None,
        }],
    });
    let id = shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let bill = &snapshot.bills[0];
    let rough = bill.details.rough.as_ref().unwrap();
    let cash = rough.cash_settlement.as_ref().unwrap();
    assert_eq!(cash.base_cash, "30000.00");
    assert_eq!(cash.badla_cash, "3000.00");
    assert_eq!(cash.jama_cash, "6000.00");
    assert_eq!(cash.net_fine, "4.5");
    assert_eq!(bill.total, "27000.00");
    assert_eq!(rough.final_cash, "26000.00");
    assert_eq!(rough.final_fine, "0");
    assert_eq!(snapshot.parties[0].balances.purchase_cash, "26000.00");
    assert_eq!(snapshot.parties[0].balances.purchase_gold, "0");
    assert_eq!(rough.jama[0].value, "6000.00");
    let archive = shop._directory.path().join("cash-settlement.karivo");
    shop.db
        .export_backup(&shop.token, &archive, "portable archive recovery")
        .unwrap();
    let restored_root = shop._directory.path().join("restored-cash");
    let mut restored = Database::open(&restored_root).unwrap();
    restored
        .restore_backup(None, &archive, "portable archive recovery", "RESTORE")
        .unwrap();
    let session = restored.login("owner", "local-password-123").unwrap();
    let restored_snapshot = restored.snapshot(&session.token).unwrap();
    assert_eq!(restored_snapshot.bills[0].total, "27000.00");
    assert_eq!(
        restored_snapshot.parties[0].balances.purchase_cash,
        "26000.00"
    );
    assert_eq!(restored_snapshot.parties[0].balances.purchase_gold, "0");
    shop.db.void_bill(&shop.token, &id, "Correction").unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.parties[0].balances.purchase_cash, "0.00");
    assert_eq!(snapshot.stock.len(), 1);
    assert_eq!(snapshot.stock[0].weight, "2");
}

#[test]
fn cash_priced_temporary_sale_and_excess_jama_rejection_are_atomic() {
    let mut shop = ShopFixture::new();
    shop.db
        .save_party(
            &shop.token,
            PartyInput {
                id: Some(shop.party.clone()),
                name: "Trading Partner".into(),
                phone: "12345".into(),
                address: "".into(),
                gstin: "".into(),
                state_code: "".into(),
                opening: OpeningBalances {
                    sale_cash: "123".into(),
                    sale_gold: "2".into(),
                    ..OpeningBalances::default()
                },
            },
        )
        .unwrap();
    shop.db
        .add_opening_stock(
            &shop.token,
            LineInput {
                item_type_id: shop.item.clone(),
                weight: "10".into(),
                purity: "50".into(),
                rate: None,
            },
            "Opening stock",
        )
        .unwrap();
    let mut input = shop.input(BillKind::Sale, "10", "0");
    input.document_type = DocumentType::Temp;
    input.rough = Some(RoughInput {
        cash_pricing: true,
        badla_percent: "0".into(),
        line_amounts: vec![],
        jama: vec![],
    });
    shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.bills[0].total, "30000.00");
    assert_eq!(snapshot.parties[0].balances.sale_cash, "30123.00");
    assert_eq!(snapshot.parties[0].balances.sale_gold, "2");
    assert_eq!(
        snapshot.bills[0].details.rough.as_ref().unwrap().final_fine,
        "2"
    );
    let mut invalid = shop.input(BillKind::Purchase, "1", "0");
    invalid.document_type = DocumentType::Temp;
    invalid.rough = Some(RoughInput {
        cash_pricing: true,
        badla_percent: "0".into(),
        line_amounts: vec![],
        jama: vec![LineInput {
            item_type_id: shop.item.clone(),
            weight: "2".into(),
            purity: "100".into(),
            rate: None,
        }],
    });
    assert!(shop
        .db
        .post_bill(&shop.token, invalid)
        .unwrap_err()
        .to_string()
        .contains("Jama exceeds"));
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.bills.len(), 1);
    assert!(snapshot.stock.is_empty());
    assert_eq!(snapshot.parties[0].balances.purchase_cash, "0.00");
}

#[test]
fn badla_rejects_silver_and_gold_sales_without_posting_stock_accounts_or_payments() {
    for (metal, kind) in [
        ("gold", BillKind::Sale),
        ("silver", BillKind::Purchase),
        ("silver", BillKind::Sale),
    ] {
        for cash_pricing in [true, false] {
            let mut shop = ShopFixture::new();
            shop.db
                .save_rate(&shop.token, Metal::Silver, "2026-11-04", "100")
                .unwrap();
            let item = shop
                .db
                .snapshot(&shop.token)
                .unwrap()
                .item_types
                .into_iter()
                .find(|item| item.metal == metal)
                .unwrap()
                .id;
            shop.db
                .add_opening_stock(
                    &shop.token,
                    LineInput {
                        item_type_id: item.clone(),
                        weight: "10".into(),
                        purity: "50".into(),
                        rate: None,
                    },
                    "Opening stock",
                )
                .unwrap();
            let before = serde_json::to_value(shop.db.snapshot(&shop.token).unwrap()).unwrap();
            let make_input = |percent: &str| {
                let mut input = shop.input(kind, "10", "10");
                input.document_type = DocumentType::Temp;
                input.lines[0].item_type_id = item.clone();
                input.rough = Some(RoughInput {
                    cash_pricing,
                    badla_percent: percent.into(),
                    line_amounts: vec!["100".into()],
                    jama: vec![],
                });
                input
            };
            let invalid = make_input("0.3");
            let valid = make_input("0");
            assert!(shop
                .db
                .post_bill(&shop.token, invalid)
                .unwrap_err()
                .to_string()
                .contains("only when the shop buys gold"));
            assert_eq!(
                serde_json::to_value(shop.db.snapshot(&shop.token).unwrap()).unwrap(),
                before
            );
            shop.db.post_bill(&shop.token, valid).unwrap();
            let snapshot = shop.db.snapshot(&shop.token).unwrap();
            assert_eq!(snapshot.bills.len(), 1);
            assert_eq!(snapshot.payments.len(), 1);
            let rough = snapshot.bills[0].details.rough.as_ref().unwrap();
            assert_eq!(rough.badla_fine, "0");
            assert_eq!(rough.new_fine, "5");
        }
    }
}

#[test]
fn entered_rates_work_without_daily_defaults_and_survive_encrypted_restore() {
    let root = tempdir().unwrap();
    let mut db = Database::open(&root.path().join("shop")).unwrap();
    let session = db
        .setup("Inline rates", "owner", "local-password-123")
        .unwrap();
    db.add_party(&session.token, "Trader", "12345").unwrap();
    let snapshot = db.snapshot(&session.token).unwrap();
    let party = snapshot.parties[0].id.clone();
    assert!(snapshot.rates.is_empty());
    for (metal, buy_rate, sell_rate, total) in [
        ("gold", "6000", "6100", "30090.00"),
        ("silver", "100", "110", "500.00"),
    ] {
        let item = snapshot
            .item_types
            .iter()
            .find(|item| item.metal == metal)
            .unwrap()
            .id
            .clone();
        let make_input = |kind: &str, rate: &str, weight: &str| {
            serde_json::from_value::<BillInput>(serde_json::json!({
            "requestId":Uuid::new_v4().to_string(),"kind":kind,"documentType":"temp","date":"2026-11-04","partyId":party,
            "lines":[{"itemTypeId":item,"weight":weight,"purity":"50","rate":rate}],"payment":"0","paymentMode":"cash","note":"",
            "rough":{"cashPricing":true,"badlaPercent":if metal=="gold" && kind=="purchase" {"0.3"} else {"0"},"lineAmounts":[],"jama":[]}
        })).unwrap()
        };
        let purchase = db
            .post_bill(&session.token, make_input("purchase", buy_rate, "10"))
            .unwrap();
        db.post_bill(&session.token, make_input("sale", sell_rate, "1"))
            .unwrap();
        let snapshot = db.snapshot(&session.token).unwrap();
        let bill = snapshot
            .bills
            .iter()
            .find(|bill| bill.id == purchase)
            .unwrap();
        assert_eq!(bill.total, total);
        assert_eq!(bill.lines[0].rate, format!("{buy_rate}.00"));
        assert!(snapshot.rates.is_empty());
    }
    db.save_rate(&session.token, Metal::Gold, "2026-11-04", "9999")
        .unwrap();
    let before = db.snapshot(&session.token).unwrap();
    assert!(before
        .bills
        .iter()
        .all(|bill| bill.lines[0].rate != "9999.00"));
    let archive = root.path().join("inline-rates.karivo");
    db.export_backup(&session.token, &archive, "inline rate recovery passphrase")
        .unwrap();
    let mut restored = Database::open(&root.path().join("restored")).unwrap();
    restored
        .restore_backup(None, &archive, "inline rate recovery passphrase", "RESTORE")
        .unwrap();
    let session = restored.login("owner", "local-password-123").unwrap();
    let after = restored.snapshot(&session.token).unwrap();
    assert_eq!(
        serde_json::to_value(before.bills).unwrap(),
        serde_json::to_value(after.bills).unwrap()
    );
}

#[test]
fn invalid_entered_rates_never_fall_back_to_reference_rates_or_post_partial_records() {
    let mut shop = ShopFixture::new();
    let before = serde_json::to_value(shop.db.snapshot(&shop.token).unwrap()).unwrap();
    for rate in ["", "0", "-1", "1.001", "NaN", "10000000.01"] {
        let mut input = shop.input(BillKind::Purchase, "10", "1");
        input.lines[0].rate = Some(rate.into());
        assert!(
            shop.db.post_bill(&shop.token, input).is_err(),
            "Accepted {rate}"
        );
        assert_eq!(
            serde_json::to_value(shop.db.snapshot(&shop.token).unwrap()).unwrap(),
            before
        );
    }
    let mut input = shop.input(BillKind::Purchase, "10", "0");
    input.lines[0].rate = Some("6250.50".into());
    shop.db.post_bill(&shop.token, input).unwrap();
    assert_eq!(
        shop.db.snapshot(&shop.token).unwrap().bills[0].total,
        "31252.50"
    );
}

#[test]
fn gst_bills_use_the_entered_rate_instead_of_the_optional_reference_rate() {
    let mut shop = ShopFixture::new();
    profile(&mut shop, OpeningBalances::default());
    let mut input = gst_input(&shop, BillKind::Purchase, "10", "09");
    input.lines[0].rate = Some("7000".into());
    shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let bill = &snapshot.bills[0];
    assert_eq!(bill.lines[0].rate, "7000.00");
    assert_eq!(bill.lines[0].value, "35000.00");
    assert_eq!(bill.total, "36050.00");
}

#[test]
fn stock_source_invoices_follow_remaining_fifo_lots_and_survive_restore() {
    let mut shop = ShopFixture::new();
    let first = shop.purchase();
    let second = shop.purchase();
    shop.db
        .add_opening_stock(
            &shop.token,
            LineInput {
                item_type_id: shop.item.clone(),
                weight: "2".into(),
                purity: "50".into(),
                rate: None,
            },
            "Opening stock",
        )
        .unwrap();
    let before = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(before.stock[0].sources.len(), 3);
    let input = shop.input(BillKind::Sale, "12", "0");
    let sale = shop.db.post_bill(&shop.token, input).unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    let stock = &snapshot.stock[0];
    assert_eq!(stock.weight, "10");
    assert_eq!(stock.fine_weight, "5");
    assert_eq!(stock.sources.len(), 2);
    assert!(stock
        .sources
        .iter()
        .all(|source| source.bill_id.as_deref() != Some(first.as_str())));
    let source = &stock.sources[0];
    assert_eq!(source.source, "purchase");
    assert_eq!(source.bill_id.as_deref(), Some(second.as_str()));
    assert_eq!(
        source.bill_number.as_deref(),
        Some(
            snapshot
                .bills
                .iter()
                .find(|bill| bill.id == second)
                .unwrap()
                .number
                .as_str()
        )
    );
    assert_eq!(source.original_weight, "10");
    assert_eq!(source.remaining_weight, "8");
    assert_eq!(source.fine_weight, "4");
    assert_eq!(source.party_name, "Trading Partner");
    assert_eq!(source.date.as_deref(), Some("2026-11-04"));
    assert_eq!(stock.sources[1].source, "opening");
    assert!(stock.sources[1].bill_id.is_none());
    assert!(stock.sources[1].bill_number.is_none());
    let archive = shop._directory.path().join("stock-sources.karivo");
    shop.db
        .export_backup(&shop.token, &archive, "stock source recovery passphrase")
        .unwrap();
    let mut restored = Database::open(&shop._directory.path().join("restored-sources")).unwrap();
    restored
        .restore_backup(
            None,
            &archive,
            "stock source recovery passphrase",
            "RESTORE",
        )
        .unwrap();
    let session = restored.login("owner", "local-password-123").unwrap();
    assert_eq!(
        serde_json::to_value(snapshot.stock).unwrap(),
        serde_json::to_value(restored.snapshot(&session.token).unwrap().stock).unwrap()
    );
    shop.db
        .void_bill(&shop.token, &sale, "Return sale")
        .unwrap();
    let snapshot = shop.db.snapshot(&shop.token).unwrap();
    assert_eq!(snapshot.stock[0].weight, "22");
    assert_eq!(snapshot.stock[0].sources.len(), 3);
}

#[test]
fn version_two_database_upgrade_preserves_records_and_creates_a_version_two_safety_copy() {
    let directory = tempdir().unwrap();
    let mut db = Database::open(directory.path()).unwrap();
    db.setup("Existing shop", "owner", "local-password-123")
        .unwrap();
    drop(db);
    let connection = rusqlite::Connection::open(directory.path().join("karivo.sqlite3")).unwrap();
    connection.execute("DROP TABLE expenses", []).unwrap();
    connection.execute("DROP TABLE cash_opening", []).unwrap();
    connection.pragma_update(None, "user_version", 2).unwrap();
    drop(connection);
    let db = Database::open(directory.path()).unwrap();
    assert_eq!(
        db.boot().unwrap().shop_name.as_deref(),
        Some("Existing shop")
    );
    let path = std::fs::read_dir(directory.path())
        .unwrap()
        .filter_map(Result::ok)
        .find(|e| e.file_name().to_string_lossy().starts_with("before-v3-"))
        .unwrap()
        .path();
    let safety = rusqlite::Connection::open(path).unwrap();
    assert_eq!(
        safety
            .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    let current = rusqlite::Connection::open(directory.path().join("karivo.sqlite3")).unwrap();
    assert_eq!(
        current
            .pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        5
    );
}

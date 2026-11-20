use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Metal {
    Gold,
    Silver,
}
impl Metal {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Gold => "gold",
            Self::Silver => "silver",
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum BillKind {
    Sale,
    Purchase,
}
impl BillKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sale => "sale",
            Self::Purchase => "purchase",
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Boot {
    pub initialized: bool,
    pub shop_name: Option<String>,
    pub license: Option<crate::licensing::LicenseStatus>,
}
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Shop {
    pub name: String,
    pub owner: String,
    pub currency: String,
    pub address: String,
    pub phone: String,
    pub gstin: String,
    pub state_code: String,
}
#[derive(Serialize)]
pub struct Session {
    pub token: String,
    pub shop: Shop,
}
#[derive(Serialize)]
pub struct ItemType {
    pub id: String,
    pub metal: String,
    pub name: String,
    pub active: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rate {
    pub id: String,
    pub metal: String,
    pub date: String,
    pub amount: String,
    pub created_at: String,
}
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Party {
    pub id: String,
    pub name: String,
    pub phone: String,
    pub address: String,
    pub gstin: String,
    pub state_code: String,
    pub opening: OpeningBalances,
    pub balances: OpeningBalances,
    pub receivable: String,
    pub payable: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct OpeningBalances {
    pub sale_cash: String,
    pub purchase_cash: String,
    pub sale_gold: String,
    pub purchase_gold: String,
    pub sale_silver: String,
    pub purchase_silver: String,
}
impl Default for OpeningBalances {
    fn default() -> Self {
        Self {
            sale_cash: "0".into(),
            purchase_cash: "0".into(),
            sale_gold: "0".into(),
            purchase_gold: "0".into(),
            sale_silver: "0".into(),
            purchase_silver: "0".into(),
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PartyInput {
    pub id: Option<String>,
    pub name: String,
    pub phone: String,
    pub address: String,
    pub gstin: String,
    pub state_code: String,
    pub opening: OpeningBalances,
}
#[derive(Serialize, Deserialize, Clone, Copy, Default, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum DocumentType {
    #[default]
    Legacy,
    Temp,
    Gst,
}
impl DocumentType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Legacy => "legacy",
            Self::Temp => "temp",
            Self::Gst => "gst",
        }
    }
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaxLineInput {
    pub hsn: String,
    pub gst_rate: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaxInput {
    pub place_of_supply: String,
    pub supplier_invoice_number: String,
    pub lines: Vec<TaxLineInput>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaxLine {
    pub hsn: String,
    pub gst_rate: String,
    pub taxable: String,
    pub cgst: String,
    pub sgst: String,
    pub igst: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaxInvoice {
    pub seller: Shop,
    pub buyer: Shop,
    pub place_of_supply: String,
    pub supplier_invoice_number: String,
    pub taxable: String,
    pub cgst: String,
    pub sgst: String,
    pub igst: String,
    pub lines: Vec<TaxLine>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RoughInput {
    #[serde(default)]
    pub cash_pricing: bool,
    pub badla_percent: String,
    pub line_amounts: Vec<String>,
    pub jama: Vec<LineInput>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RoughSummary {
    #[serde(default)]
    pub cash_settlement: Option<CashSettlement>,
    pub metal: String,
    pub badla_percent: String,
    pub badla_fine: String,
    pub entered_weight: String,
    pub item_fine: String,
    pub new_fine: String,
    pub old_cash: String,
    pub old_fine: String,
    pub combined_cash: String,
    pub combined_fine: String,
    pub jama_fine: String,
    pub final_cash: String,
    pub final_fine: String,
    pub jama: Vec<BillLine>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CashSettlement {
    pub rate: String,
    pub base_cash: String,
    pub badla_cash: String,
    pub jama_cash: String,
    pub total_cash: String,
    pub net_fine: String,
}
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BillDetails {
    pub shop: Option<Shop>,
    pub party: Option<Party>,
    pub tax: Option<TaxInvoice>,
    pub rough: Option<RoughSummary>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BillLine {
    pub id: String,
    pub item_type_id: String,
    pub item_name: String,
    pub metal: String,
    pub weight: String,
    pub purity: String,
    pub fine_weight: String,
    pub rate: String,
    pub value: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bill {
    pub id: String,
    pub number: String,
    pub kind: String,
    pub date: String,
    pub party_id: String,
    pub party_name: String,
    pub total: String,
    pub paid: String,
    pub status: String,
    pub note: String,
    pub created_at: String,
    pub lines: Vec<BillLine>,
    pub document_type: String,
    pub details: BillDetails,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    pub id: String,
    pub bill_id: String,
    pub bill_number: String,
    pub party_name: String,
    pub kind: String,
    pub amount: String,
    pub date: String,
    pub mode: String,
    pub reference: String,
    pub reversed: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stock {
    pub item_type_id: String,
    pub item_name: String,
    pub metal: String,
    pub purity: String,
    pub weight: String,
    pub fine_weight: String,
    pub sources: Vec<StockSource>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StockSource {
    pub id: String,
    pub source: String,
    pub bill_id: Option<String>,
    pub bill_number: Option<String>,
    pub supplier_invoice_number: String,
    pub party_name: String,
    pub date: Option<String>,
    pub created_at: String,
    pub original_weight: String,
    pub remaining_weight: String,
    pub fine_weight: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    pub id: String,
    pub created_at: String,
    pub path: String,
    pub kind: String,
    pub encrypted: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub shop: Shop,
    pub cash_opening: Option<CashOpening>,
    pub expenses: Vec<Expense>,
    pub item_types: Vec<ItemType>,
    pub rates: Vec<Rate>,
    pub parties: Vec<Party>,
    pub bills: Vec<Bill>,
    pub payments: Vec<Payment>,
    pub stock: Vec<Stock>,
    pub backups: Vec<Backup>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CashOpening {
    pub amount: String,
    pub date: String,
    pub created_at: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashOpeningInput {
    pub amount: String,
    pub date: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Expense {
    pub id: String,
    pub date: String,
    pub category: String,
    pub amount: String,
    pub mode: String,
    pub payee: String,
    pub note: String,
    pub created_at: String,
    pub status: String,
    pub cancelled_at: Option<String>,
    pub cancellation_reason: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseInput {
    pub request_id: String,
    pub date: String,
    pub category: String,
    pub amount: String,
    pub mode: String,
    pub payee: String,
    pub note: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LineInput {
    pub item_type_id: String,
    pub weight: String,
    pub purity: String,
    #[serde(default)]
    pub rate: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BillInput {
    pub request_id: String,
    pub kind: BillKind,
    pub date: String,
    pub party_id: String,
    pub lines: Vec<LineInput>,
    pub payment: String,
    pub payment_mode: String,
    pub note: String,
    #[serde(default)]
    pub document_type: DocumentType,
    pub tax: Option<TaxInput>,
    pub rough: Option<RoughInput>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentInput {
    pub request_id: String,
    pub bill_id: String,
    pub amount: String,
    pub date: String,
    pub mode: String,
    pub reference: String,
}

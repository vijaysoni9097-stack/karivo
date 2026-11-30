export type Metal = 'gold' | 'silver';
export type BillKind = 'sale' | 'purchase';
export type DocumentType = 'legacy' | 'temp' | 'gst';
export interface Shop {
  name: string;
  owner: string;
  currency: string;
  address: string;
  phone: string;
  gstin: string;
  stateCode: string;
}
export interface Boot {
  initialized: boolean;
  shopName: string | null;
  license: LicenseStatus | null;
}
export interface LicenseStatus {
  state:
    | 'revoked'
    | 'unactivated'
    | 'active'
    | 'expired'
    | 'invalid'
    | 'different_computer'
    | 'not_yet_valid'
    | 'clock_error'
    | 'preview';
  installationId: string;
  customerName: string | null;
  licenseId: string | null;
  validFromUtc: string | null;
  expiresAtUtc: string | null;
  daysRemaining: number;
  canRead: boolean;
  canWrite: boolean;
  message: string;
}
export interface Session {
  token: string;
  shop: Shop;
}
export interface ItemType {
  id: string;
  metal: Metal;
  name: string;
  active: boolean;
}
export interface Rate {
  id: string;
  metal: Metal;
  date: string;
  amount: string;
  createdAt: string;
}
export interface Party {
  id: string;
  name: string;
  phone: string;
  address: string;
  gstin: string;
  stateCode: string;
  opening: OpeningBalances;
  balances: OpeningBalances;
  receivable: string;
  payable: string;
}
export interface OpeningBalances {
  saleCash: string;
  purchaseCash: string;
  saleGold: string;
  purchaseGold: string;
  saleSilver: string;
  purchaseSilver: string;
}
export interface PartyInput {
  id: string | null;
  name: string;
  phone: string;
  address: string;
  gstin: string;
  stateCode: string;
  opening: OpeningBalances;
}
export interface TaxLineInput {
  hsn: string;
  gstRate: string;
}
export interface TaxInput {
  placeOfSupply: string;
  supplierInvoiceNumber: string;
  lines: TaxLineInput[];
}
export interface TaxLine extends TaxLineInput {
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
}
export interface TaxInvoice {
  seller: Shop;
  buyer: Shop;
  placeOfSupply: string;
  supplierInvoiceNumber: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  lines: TaxLine[];
}
export interface RoughInput {
  cashPricing?: boolean;
  badlaPercent: string;
  lineAmounts: string[];
  jama: LineInput[];
}
export interface RoughSummary {
  cashSettlement?: CashSettlement | null;
  metal: Metal;
  badlaPercent: string;
  badlaFine: string;
  enteredWeight: string;
  itemFine: string;
  newFine: string;
  oldCash: string;
  oldFine: string;
  combinedCash: string;
  combinedFine: string;
  jamaFine: string;
  finalCash: string;
  finalFine: string;
  jama: BillLine[];
}
export interface CashSettlement {
  rate: string;
  baseCash: string;
  badlaCash: string;
  jamaCash: string;
  totalCash: string;
  netFine: string;
}
export interface BillDetails {
  shop: Shop | null;
  party: Party | null;
  tax: TaxInvoice | null;
  rough: RoughSummary | null;
}
export interface BillLine {
  id: string;
  itemTypeId: string;
  itemName: string;
  metal: Metal;
  weight: string;
  purity: string;
  fineWeight: string;
  rate: string;
  value: string;
}
export interface Bill {
  id: string;
  number: string;
  kind: BillKind;
  date: string;
  partyId: string;
  partyName: string;
  total: string;
  paid: string;
  status: 'posted' | 'void';
  note: string;
  createdAt: string;
  lines: BillLine[];
  documentType: DocumentType;
  details: BillDetails;
}
export interface Payment {
  id: string;
  billId: string;
  billNumber: string;
  partyName: string;
  kind: BillKind;
  amount: string;
  date: string;
  mode: string;
  reference: string;
  reversed: boolean;
}
export interface Stock {
  itemTypeId: string;
  itemName: string;
  metal: Metal;
  purity: string;
  weight: string;
  fineWeight: string;
  sources: StockSource[];
}
export interface StockSource {
  id: string;
  source: 'purchase' | 'jama' | 'opening';
  billId: string | null;
  billNumber: string | null;
  supplierInvoiceNumber: string;
  partyName: string;
  date: string | null;
  createdAt: string;
  originalWeight: string;
  remainingWeight: string;
  fineWeight: string;
}
export interface Backup {
  id: string;
  createdAt: string;
  path: string;
  kind: 'local' | 'export';
  encrypted: boolean;
}
export interface Snapshot {
  shop: Shop;
  cashOpening: CashOpening | null;
  expenses: Expense[];
  itemTypes: ItemType[];
  rates: Rate[];
  parties: Party[];
  bills: Bill[];
  payments: Payment[];
  stock: Stock[];
  backups: Backup[];
}
export interface CashOpening {
  amount: string;
  date: string;
  createdAt: string;
}
export interface CashOpeningInput {
  amount: string;
  date: string;
}
export interface ExpenseInput {
  requestId: string;
  date: string;
  category: string;
  amount: string;
  mode: string;
  payee: string;
  note: string;
}
export interface Expense extends Omit<ExpenseInput, 'requestId'> {
  id: string;
  createdAt: string;
  status: 'posted' | 'void';
  cancelledAt: string | null;
  cancellationReason: string;
}
export interface LineInput {
  itemTypeId: string;
  weight: string;
  purity: string;
  rate?: string;
}
export interface BillInput {
  requestId: string;
  kind: BillKind;
  date: string;
  partyId: string;
  lines: LineInput[];
  payment: string;
  paymentMode: string;
  note: string;
  documentType: DocumentType;
  tax: TaxInput | null;
  rough: RoughInput | null;
}
export interface PaymentInput {
  requestId: string;
  billId: string;
  amount: string;
  date: string;
  mode: string;
  reference: string;
}
export interface Api {
  boot(): Promise<Boot>;
  licenseStatus(): Promise<LicenseStatus>;
  importLicense(): Promise<LicenseStatus | null>;
  exportActivationRequest(): Promise<boolean>;
  setup(
    name: string,
    owner: string,
    password: string,
    openingCash?: string,
    openingDate?: string,
  ): Promise<Session>;
  login(owner: string, password: string): Promise<Session>;
  logout(token: string): Promise<void>;
  snapshot(token: string): Promise<Snapshot>;
  setOpeningCash(token: string, input: CashOpeningInput): Promise<void>;
  addExpense(token: string, input: ExpenseInput): Promise<string>;
  cancelExpense(token: string, id: string, reason: string): Promise<void>;
  saveRate(token: string, metal: Metal, date: string, amount: string): Promise<void>;
  addType(token: string, metal: Metal, name: string): Promise<void>;
  archiveType(token: string, id: string): Promise<void>;
  addParty(token: string, name: string, phone: string): Promise<void>;
  saveParty(token: string, input: PartyInput): Promise<void>;
  saveShop(token: string, input: Shop): Promise<void>;
  postBill(token: string, input: BillInput): Promise<string>;
  recordPayment(token: string, input: PaymentInput): Promise<void>;
  voidBill(token: string, id: string, reason: string): Promise<void>;
  addOpeningStock(token: string, input: LineInput, note: string): Promise<void>;
  localBackup(token: string): Promise<void>;
  exportBackup(token: string, password: string): Promise<boolean>;
  restoreBackup(password: string, confirmation: string, token: string | null): Promise<boolean>;
  restoreLocal(token: string, id: string, confirmation: string): Promise<void>;
  printBill(token: string): Promise<void>;
}

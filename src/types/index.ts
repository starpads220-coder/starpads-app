export type EmployeeRole =
  | "ADMIN"
  | "PRODUCTION_SUPERVISOR"
  | "WORKER"
  | "STORE_MANAGER"
  | "SALES_STAFF"
  | "FINANCE"
  | "FINANCIAL_MANAGER"
  | "SALES_MANAGER";

export type Department = "PRODUCTION" | "STORAGE" | "SALES";

export type MaterialCategory = "SEWING_INNER" | "SEWING_OUTER" | "OVERLOCK";

export type MaterialType =
  | "FLEECE"
  | "FLANNEL"
  | "PUL"
  | "MICROFIBER"
  | "COMBINED";

export { PRODUCTION_STAGES, STAGE_LABELS, STAGE_ORDER, STAGE_UNITS, FINISHED_PADS_STAGE_ID, type StageId } from "@/lib/production-stages";
import type { StageId } from "@/lib/production-stages";

export const MATERIAL_CATEGORY_OPTIONS: Record<MaterialCategory, MaterialType[]> = {
  SEWING_INNER: ["MICROFIBER", "FLANNEL"],
  SEWING_OUTER: ["MICROFIBER", "FLANNEL", "PUL"],
  OVERLOCK: ["COMBINED"],
};

export const MATERIAL_CATEGORY_LABELS: Record<MaterialCategory, string> = {
  SEWING_INNER: "Sewing-Inner",
  SEWING_OUTER: "Sewing-Outer",
  OVERLOCK: "Overlock",
};

export const CUTTING_MATERIALS: MaterialType[] = ["FLEECE", "FLANNEL", "PUL"];

export const CUTTING_LABELS: Record<MaterialType, string> = {
  FLEECE: "Fleece (Microfiber)",
  FLANNEL: "Flannel",
  PUL: "PUL",
  MICROFIBER: "Microfiber",
  COMBINED: "Combined",
};

export const CUTTING_RATIOS: Record<string, number> = {
  FLEECE: 56,
  FLANNEL: 15,
  PUL: 15,
};

export const ROLL_LENGTHS: Record<string, number> = {
  FLEECE: 84,
  FLANNEL: 88,
  PUL: 86,
};

export type PackSize = "HALF_DOZEN" | "DOZEN" | "CARTON" | "ONE_PACK";

export const PACK_SIZES: Record<PackSize, number> = {
  HALF_DOZEN: 6,
  DOZEN: 12,
  CARTON: 120,
  ONE_PACK: 3,
};

export type CustomerCategory = "B2B" | "B2C";

export type CustomerType = "RETAIL" | "BULK" | "AGENT";

export type CustomerSubType =
  | "INDIVIDUAL"
  | "PRIVATE_COMPANY"
  | "NON_PROFIT"
  | "RETAILER";

export type PackVariant = "" | "MAX" | "STANDARD";

export type PaymentMethod = "CASH" | "BANK" | "MOBILE_MONEY_MTN" | "MOBILE_MONEY_AIRTEL" | "MOBILE_MONEY" | "BANK_TRANSFER" | "CREDIT";

// ─── Firestore document types ────────────────────────────────────────────────

export interface ProductionEntry {
  id: string;
  employeeId: string;
  date: string;
  stageId: StageId;
  productionActivity?: "PINNING" | "FOLDING";
  actualPieces: number;
  targetPieces: number;
  earningsUgx: number;
  performancePct: number;
  /** Immutable copy of the target that was used when this entry was recorded. */
  targetSnapshot?: {
    name: string;
    quantity: number;
    amount: number;
    rate: number;
    unit: string;
    versionId: string;
    effectiveDate: string;
    calculationQuantity: number;
  };
  batchRef: string;
  materialType?: MaterialType;
  materialCategory?: MaterialCategory;
  materialTypes?: MaterialType[];
  metersInput?: number;
  wastePct?: number;
  inputMode?: "manual" | "measure";
  notes?: string;
  paymentStatus?: "due" | "paid";
  paymentId?: string;
  movedToStockAt?: import("firebase/firestore").Timestamp | null;
  inventoryValuedAt?: import("firebase/firestore").Timestamp | null;
  inventoryTransactionId?: string;
  stockInId?: string;
  packVariant?: PackVariant;
  unitInventoryValue?: number;
  /** Version 3 entries participate in the global stage-movement WIP ledger. */
  wipVersion?: 2 | 3;
  /** Preserves the two historical operations that were merged into canonical STG-05. */
  combinedStageComponent?: "CUTTING" | "MAKING";
  legacyStageId?: "STG-05" | "STG-06";
}

export interface StockIn {
  id: string;
  date: string;
  batchRef: string;
  packSize: PackSize;
  packVariant?: PackVariant;
  quantity: number;
  receivedBy: string;
  notes?: string;
  productionEntryId?: string;
  inventoryTransactionId?: string;
}

export interface StockOut {
  id: string;
  date: string;
  batchRef: string;
  packSize: PackSize;
  quantity: number;
  destination: string;
  customerRef?: string;
  dispatchedBy: string;
  /** Sale that created this movement. Absent on historical/manual stock-outs. */
  saleId?: string;
  saleQuantity?: number;
  salePackSize?: PackSize;
}

export interface Batch {
  id: string;
  batchNumber: string;
  startDate: string;
  completionDate?: string;
  status: "ACTIVE" | "INACTIVE" | "COMPLETE";
  maxPacks: number;
  packsProduced: number;
  notes?: string;
}

export interface SaleTransaction {
  accounting?: import("@/lib/accounts").AccountingSelection;
  bankAccountId?: string;
  id: string;
  date: string;
  invoiceNumber?: string;
  customerName: string;
  customerType: CustomerType;
  customerCategory?: CustomerCategory;
  customerSubType?: CustomerSubType;
  packSize: PackSize;
  packVariant?: PackVariant;
  quantitySold: number;
  unitPrice: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  salespersonId: string;
  batchRef: string;
  notes?: string;
  saleType?: "SALE_OF_PADS" | "SALE_OF_MATERIAL" | "PAD_TRAINING" | "GRANTS_DONATIONS";
  materialType?: "PUL" | "FLEECE" | "FLANNEL";
  materialQuantity?: number;
  trainingDays?: number;
  grantAmount?: number;
  stockOutIds?: string[];
  stockStatus?: "pending" | "recorded";
  inventoryCostEntryId?: string;
  paymentStatus?: "paid" | "partial" | "unpaid";
  dueDate?: string;
  amountReceived?: number;
  initialSettlementCode?: string;
}

export type ExpenseCategory =
  | "RAW_MATERIALS"
  | "LABOUR"
  | "UTILITIES"
  | "TRANSPORT"
  | "PACKAGING_SUPPLIES"
  | "EQUIPMENT_MAINTENANCE"
  | "MARKETING"
  | "CONTRIBUTIONS"
  | "CUSTOM"
  | "MISCELLANEOUS";

export interface Expense {
  accounting?: import("@/lib/accounts").AccountingSelection;
  id: string;
  date: string;
  category: ExpenseCategory;
  subcategory?: string;
  unitCost?: number;
  itemCount?: number;
  labourTotalPayments?: number;
  description: string;
  amountUgx: number;
  paidBy: string;
  receiptRef?: string;
  supplierName?: string;
  paymentStatus?: "paid" | "partial" | "unpaid";
  dueDate?: string;
  amountPaid?: number;
  initialSettlementCode?: string;
  notes?: string;
  payrollExpenseVersion?: 2;
  employeeId?: string;
  employeeName?: string;
  employeePosition?: string;
  grossAmount?: number;
  payeeTax?: number;
  nssfEmployeeDeduction?: number;
  nssfBusinessContribution?: number;
  netPayAmount?: number;
  totalBusinessCost?: number;
  nssfEmployeeRatePercent?: number;
  nssfEmployerRatePercent?: number;
  payeApplicable?: boolean;
  payeEligible?: boolean;
  payeBandsApplied?: import("@/lib/deductions").PayeBand[];
}

export interface Employee {
  id: string;
  name: string;
  role: EmployeeRole;
  department?: Department;
  phone?: string;
  email?: string;
  startDate?: string;
  active?: boolean;
  isActive?: boolean;
  payeApplicable?: boolean;
  statusChangedAt?: unknown;
  statusChangedBy?: string;
}

export interface ProductionStage {
  id: string;
  name: string;
  isActive: boolean;
  stageId: StageId;
  materialTargets?: Record<MaterialType, number>;
  materialMeterTargets?: Record<MaterialType, number>;
  activityTargets?: Partial<Record<"PINNING" | "FOLDING", number>>;
  defaultTarget: number;
  defaultWageRate: number;
  unit?: string;
}
export interface Payment {
  id: string;
  bankAccountId?: string;
  employeeId: string;
  paidDate: string;
  amountUgx: number;
  periodStart?: string;
  periodEnd?: string;
  method?: string;
  notes?: string;
  grossAmount?: number;
  nssfEmployeeDeduction?: number;
  nssfBusinessContribution?: number;
  payeeTax?: number;
  payeBandBreakdown?: import("@/lib/deductions").PayeBandResult[];
  payePreviouslyWithheld?: number;
  payeMonthlyGrossBasis?: number;
  payeBandsApplied?: import("@/lib/deductions").PayeBand[];
  paymentSourceCode?: "1000" | "1030";
  payrollVersion?: 2;
  payrollAccountingVersion?: 3;
  netPayAmount?: number;
  totalAmount?: number;
  receiptNumber?: string;
  status?: "due" | "paid";
  createdBy?: string;
  createdByRole?: string;
  createdAt?: import("firebase/firestore").Timestamp;
  accountingTreatment?: "standard" | "historical_already_settled";
  accountingTreatmentReason?: string;
  accountingTreatmentSetAt?: import("firebase/firestore").Timestamp;
  accountingTreatmentSetBy?: string;
}

export interface ProductionTargetVersion {
  id: string;
  targetKey: string;
  stageId: StageId;
  targetName: string;
  variant: "stage" | "combinedStage" | "materialPieces" | "materialMeters" | "activity";
  material?: MaterialType | null;
  activity?: "PINNING" | "FOLDING" | null;
  quantity: number;
  amount: number;
  rate: number;
  unit: string;
  effectiveDate: string;
  effectiveAt?: import("firebase/firestore").Timestamp;
  changedBy?: string;
  previousQuantity?: number;
  previousAmount?: number;
  isBaseline?: boolean;
}

export interface PayeRemittance {
  id: string;
  bankAccountId?: string;
  paymentDate: string;
  returnPeriod: string;
  amount: number;
  paymentSourceCode: "1000" | "1030";
  uraReference: string;
  notes?: string;
  createdBy: string;
  createdByRole?: string;
  createdAt?: unknown;
}

export interface NssfRemittance {
  id: string;
  bankAccountId?: string;
  paymentDate: string;
  returnPeriod: string;
  amount: number;
  paymentSourceCode: "1000" | "1030";
  reference?: string;
  notes?: string;
  createdBy: string;
  createdByRole?: string;
  createdAt?: unknown;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface TargetConfig {
  id?: string;
  employeeId: string;
  stageId: StageId;
  effectiveDate: string;
  dailyTarget: number;
  overrideTarget: number;
  createdAt?: import("firebase/firestore").Timestamp;
}

export interface SalesTarget {
  id: string;
  targetType: "MONTHLY" | "QUARTERLY" | "SIX_MONTHS" | "ANNUAL";
  periodReference: string;
  targetAmount: number;
  description: string;
}

export interface PayeeBracket {
  label: string;
  rate: number;
  tax: number;
}

export interface DeductionBreakdown {
  grossAmount: number;
  nssfEmployeeDeduction: number;
  nssfBusinessContribution: number;
  payeeTax: number;
  netPayAmount: number;
  payeeBracket?: PayeeBracket;
}

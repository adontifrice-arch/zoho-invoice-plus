import { BILLING_CLASSES, DEDUCTIBLE_CATEGORIES, GED_DOC_TYPES, PAYMENT_METHODS } from "./types.js";
import type { BillingClass, DeductibleCategory, GedDocType, InvoiceViewStatus, PaymentMethod, QuoteStatus } from "./types.js";

export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = {
  draft: "Brouillon",
  sent: "Envoyé",
  accepted: "Accepté",
  refused: "Refusé",
  invoiced: "Facturé",
};

export function invoiceStatusLabel(status: InvoiceViewStatus, dueCents = 0): string {
  if (status === "paid" && dueCents < 0) return "À rembourser";
  switch (status) {
    case "draft":
      return "Brouillon";
    case "issued":
      return "Émise";
    case "partial":
      return "Partielle";
    case "overdue":
      return "En retard";
    case "paid":
      return "Payée";
    case "void":
      return "Annulée";
  }
}

export function paymentMethodLabel(method: PaymentMethod): string {
  return PAYMENT_METHODS.find((entry) => entry.id === method)?.label ?? method;
}

export function gedDocTypeLabel(type: GedDocType | null): string {
  if (!type) return "Non qualifié";
  return GED_DOC_TYPES.find((entry) => entry.id === type)?.label ?? type;
}

export function gedTypeText(type: GedDocType | null, customType = ""): string {
  const standard = gedDocTypeLabel(type);
  const custom = customType.trim();
  if (!custom) return standard;
  if (!type) return custom;
  return `${custom} · ${standard}`;
}

export function billingClassLabel(value: BillingClass | null | undefined): string {
  if (!value) return "À classer";
  return BILLING_CLASSES.find((entry) => entry.id === value)?.label ?? value;
}

export function deductibleCategoryLabel(category: DeductibleCategory): string {
  return DEDUCTIBLE_CATEGORIES.find((entry) => entry.id === category)?.label ?? category;
}

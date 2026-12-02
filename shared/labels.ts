import type { DeductibleCategory, GedDocType, InvoiceViewStatus, QuoteStatus } from "./types.js";
import { DEDUCTIBLE_CATEGORIES, GED_DOC_TYPES, PAYMENT_METHODS } from "./types.js";
import type { PaymentMethod } from "./types.js";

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

export function deductibleCategoryLabel(category: DeductibleCategory): string {
  return DEDUCTIBLE_CATEGORIES.find((entry) => entry.id === category)?.label ?? category;
}

import type { BillingClass, GedDocType, GedDocument, Store } from "../shared/types.js";
import { readGedFile } from "./ged-files.js";
import { extractDocumentText } from "./document-text.js";

const INVOICE = /\b(facture|invoice|fact\.\s*n|n[°o]\s*(de\s*)?facture|total\s+ttc|montant\s+ttc|tva\s+collectee|net\s+a\s+payer)\b/i;
const BILLABLE = /\b(bon de commande|bon de livraison|a facturer|facturable|feuille de temps|timesheet|note de frais|recu|receipt|ticket|devis|ordre de mission)\b/i;
const EXPENSE = /\b(note de frais|expense)\b/i;
const RECEIPT = /\b(recu|receipt|ticket de caisse)\b/i;

export function fold(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function classifyGed(
  name: string,
  text: string,
  sourceKind: GedDocument["sourceKind"],
): { billingClass: BillingClass; docType: GedDocType | null } {
  if (sourceKind === "sales_pdf") return { billingClass: "invoice", docType: "sales_pdf" };
  const blob = fold(`${name}\n${text}`).replace(/[_\-./]+/g, " ");
  const invoice = INVOICE.test(blob);
  const billable = BILLABLE.test(blob);
  if (invoice && !billable) return { billingClass: "invoice", docType: "supplier_invoice" };
  if (billable && !invoice) {
    if (EXPENSE.test(blob)) return { billingClass: "billable", docType: "expense" };
    if (RECEIPT.test(blob)) return { billingClass: "billable", docType: "receipt" };
    return { billingClass: "billable", docType: "other" };
  }
  if (invoice) return { billingClass: "invoice", docType: "supplier_invoice" };
  return { billingClass: "other", docType: null };
}

export function indexBuffer(name: string, mimeType: string, buffer: Buffer, sourceKind: GedDocument["sourceKind"]): {
  searchText: string;
  billingClass: BillingClass;
  docType: GedDocType | null;
} {
  const searchText = extractDocumentText(name, mimeType, buffer);
  const detected = classifyGed(name, searchText, sourceKind);
  return { searchText, billingClass: detected.billingClass, docType: detected.docType };
}

export function backfillGedIndex(store: Store): { store: Store; changed: boolean } {
  let changed = false;
  const gedDocuments = store.gedDocuments.map((doc) => {
    if (doc.textIndexed) return doc;
    let searchText = doc.searchText || "";
    if (!searchText) {
      try {
        searchText = extractDocumentText(doc.originalName, doc.mimeType, readGedFile(doc.storedName));
      } catch {
        searchText = "";
      }
    }
    const detected = classifyGed(doc.originalName, searchText, doc.sourceKind);
    changed = true;
    return {
      ...doc,
      searchText,
      textIndexed: true,
      billingClass: doc.billingClass && doc.billingClass !== "other" ? doc.billingClass : detected.billingClass,
      docType: doc.docType ?? detected.docType,
    };
  });
  return { store: changed ? { ...store, gedDocuments } : store, changed };
}

export type GedHit = {
  id: string;
  snippet: string;
  billingClass: BillingClass;
};

export function searchGed(store: Store, query: string): GedHit[] {
  const tokens = fold(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 2)
    .slice(0, 12);
  if (tokens.length === 0) return [];
  const hits: { hit: GedHit; score: number }[] = [];
  for (const doc of store.gedDocuments) {
    const hay = fold(
      [doc.originalName, doc.supplierName, doc.reference, doc.notes, doc.customType, doc.docType ?? "", doc.billingClass, doc.searchText].join("\n"),
    );
    if (!tokens.every((token) => hay.includes(token))) continue;
    const score = tokens.reduce((sum, token) => sum + (fold(doc.originalName).includes(token) ? 5 : 1), 0);
    hits.push({
      hit: { id: doc.id, snippet: snippetAround(doc, tokens), billingClass: doc.billingClass },
      score,
    });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 80).map((entry) => entry.hit);
}

function snippetAround(doc: GedDocument, tokens: string[]): string {
  const source = doc.searchText || [doc.supplierName, doc.reference, doc.notes, doc.originalName].filter(Boolean).join(" · ");
  const folded = fold(source);
  const at = tokens.map((token) => folded.indexOf(token)).find((index) => index >= 0) ?? 0;
  const start = Math.max(0, at - 60);
  const excerpt = source.slice(start, start + 180).replace(/\s+/g, " ").trim();
  return (start > 0 ? "… " : "") + excerpt + (start + 180 < source.length ? " …" : "");
}

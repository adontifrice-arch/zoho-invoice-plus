import type {
  Currency,
  Customer,
  CustomerContact,
  DataCenterId,
  Deductible,
  GedDocument,
  ImportReport,
  ImportTally,
  Invoice,
  Item,
  MailContact,
  Payment,
  PushSubscriptionRecord,
  Quote,
  Task,
  Settings,
  Store,
  Tax,
  ZohoOrganization,
} from "../shared/types.js";
import { isRecurrence, isReminderMinutes } from "../shared/tasks.js";
import { emptyZoho, isDataCenter } from "../shared/zoho-public.js";

export function normalizeStore(value: unknown): Store {
  const raw = record(value);
  if (!raw || raw.version !== 1 || !record(raw.settings)) {
    throw new Error("invalid store");
  }
  return {
    version: 1,
    settings: normalizeSettings(raw.settings as Record<string, unknown>),
    customers: rows(raw.customers, normalizeCustomer),
    items: rows(raw.items, (row) => withOrigin(row) as Item),
    quotes: rows(raw.quotes, (row) => withMoney(row) as Quote),
    invoices: rows(raw.invoices, (row) => withMoney(row) as Invoice),
    creditNotes: Array.isArray(raw.creditNotes) ? (raw.creditNotes as Store["creditNotes"]) : [],
    payments: rows(raw.payments, (row) => withMoney(row) as Payment),
    taxes: rows(raw.taxes, normalizeTax),
    currencies: rows(raw.currencies, normalizeCurrency),
    gedDocuments: rows(raw.gedDocuments, normalizeGedDocument),
    deductibles: rows(raw.deductibles, normalizeDeductible),
    pushSubscriptions: rows(raw.pushSubscriptions, normalizePushSubscription),
    tasks: rows(raw.tasks, normalizeTask),
    zoho: normalizeZoho(raw.zoho),
  };
}

function normalizeSettings(raw: Record<string, unknown>): Settings {
  const settings = raw as unknown as Settings;
  return {
    ...settings,
    mailContacts: normalizeMailContacts(raw.mailContacts),
  };
}

function normalizeCustomer(row: Record<string, unknown>): Customer | null {
  if (typeof row.id !== "string") return null;
  const base = withOrigin(row) as Customer;
  const contacts = normalizeCustomerContacts(row.contacts, typeof row.email === "string" ? row.email : "", typeof row.name === "string" ? row.name : "");
  const primary = contacts.find((entry) => entry.isPrimary) ?? contacts[0];
  return {
    ...base,
    contacts,
    email: primary?.email || (typeof row.email === "string" ? row.email : ""),
  };
}

export function normalizeCustomerContacts(value: unknown, fallbackEmail = "", fallbackName = ""): CustomerContact[] {
  const rows = Array.isArray(value)
    ? value.flatMap((entry, index) => {
        const raw = record(entry);
        if (!raw) return [];
        const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [];
        return [
          {
            id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 40) : `ctc_${index}`,
            name: typeof raw.name === "string" ? raw.name.slice(0, 160) : "",
            email: email.slice(0, 160),
            role: typeof raw.role === "string" ? raw.role.slice(0, 80) : "",
            isPrimary: raw.isPrimary === true,
          },
        ];
      })
    : [];
  if (rows.length === 0 && fallbackEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fallbackEmail)) {
    return [
      {
        id: "ctc_primary",
        name: fallbackName.slice(0, 160),
        email: fallbackEmail.trim().toLowerCase().slice(0, 160),
        role: "",
        isPrimary: true,
      },
    ];
  }
  if (rows.length === 0) return [];
  if (!rows.some((entry) => entry.isPrimary)) rows[0].isPrimary = true;
  let primarySeen = false;
  return rows.map((entry) => {
    if (!entry.isPrimary) return entry;
    if (primarySeen) return { ...entry, isPrimary: false };
    primarySeen = true;
    return entry;
  });
}

export function normalizeMailContacts(value: unknown): MailContact[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry, index) => {
    const raw = record(entry);
    if (!raw) return [];
    const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [];
    return [
      {
        id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 40) : `mail_${index}`,
        name: typeof raw.name === "string" ? raw.name.slice(0, 160) : "",
        email: email.slice(0, 160),
      },
    ];
  }).slice(0, 40);
}

function normalizeZoho(value: unknown): Store["zoho"] {
  const empty = emptyZoho();
  const raw = record(value);
  if (!raw) return empty;
  const dataCenter: DataCenterId = isDataCenter(raw.dataCenter) ? raw.dataCenter : "eu";
  return {
    ...empty,
    dataCenter,
    clientId: clip(raw.clientId, 200),
    clientSecret: clip(raw.clientSecret, 400),
    refreshToken: clip(raw.refreshToken, 4000),
    accessToken: clip(raw.accessToken, 4000),
    accessTokenExpiresAt: clip(raw.accessTokenExpiresAt, 40),
    apiDomain: clip(raw.apiDomain, 120),
    accountsServer: clip(raw.accountsServer, 120),
    oauthState: clip(raw.oauthState, 80),
    organizationId: clip(raw.organizationId, 40),
    organizationName: clip(raw.organizationName, 160),
    organizations: Array.isArray(raw.organizations) ? raw.organizations.flatMap(normalizeOrg) : [],
    connectedAt: clip(raw.connectedAt, 40),
    lastImportAt: clip(raw.lastImportAt, 40),
    lastImport: normalizeReport(raw.lastImport),
    lastError: clip(raw.lastError, 500),
    ignoredIds: Array.isArray(raw.ignoredIds) ? raw.ignoredIds.filter((id): id is string => typeof id === "string").slice(0, 5000) : [],
  };
}

function normalizeOrg(value: unknown): ZohoOrganization[] {
  const raw = record(value);
  if (!raw || typeof raw.organizationId !== "string" || !raw.organizationId) return [];
  return [
    {
      organizationId: raw.organizationId.slice(0, 40),
      name: typeof raw.name === "string" && raw.name ? raw.name.slice(0, 160) : "Organisation",
      currencyCode: typeof raw.currencyCode === "string" ? raw.currencyCode.slice(0, 8) : "EUR",
    },
  ];
}

function normalizeReport(value: unknown): ImportReport | null {
  const raw = record(value);
  if (!raw) return null;
  const keys = ["customers", "items", "quotes", "invoices", "payments", "taxes", "currencies"] as const;
  const report = {} as ImportReport;
  for (const key of keys) {
    const tally = tallyOf(raw[key]);
    if (!tally) return null;
    report[key] = tally;
  }
  report.errors = Array.isArray(raw.errors) ? raw.errors.filter((entry): entry is string => typeof entry === "string").slice(0, 30) : [];
  return report;
}

function tallyOf(value: unknown): ImportTally | null {
  const raw = record(value);
  if (!raw) return null;
  const created = numberOf(raw.created);
  const updated = numberOf(raw.updated);
  const unchanged = numberOf(raw.unchanged);
  const skipped = numberOf(raw.skipped);
  if (created == null || updated == null || unchanged == null || skipped == null) return null;
  return { created, updated, unchanged, skipped };
}

function normalizeTax(row: Record<string, unknown>): Tax | null {
  if (typeof row.id !== "string") return null;
  const rate = numberOf(row.rateBps) ?? 0;
  return {
    ...(withOrigin(row) as Tax),
    id: row.id,
    name: typeof row.name === "string" && row.name ? row.name : "Taxe",
    rateBps: Math.min(10000, Math.max(0, rate)),
  };
}

function normalizeGedDocument(row: Record<string, unknown>): GedDocument | null {
  if (typeof row.id !== "string" || typeof row.storedName !== "string") return null;
  return {
    id: row.id,
    originalName: typeof row.originalName === "string" ? row.originalName : "document",
    storedName: row.storedName,
    mimeType: typeof row.mimeType === "string" ? row.mimeType : "application/octet-stream",
    sizeBytes: numberOf(row.sizeBytes) ?? 0,
    qualificationStatus: row.qualificationStatus === "qualified" ? "qualified" : "unqualified",
    docType:
      row.docType === "supplier_invoice" ||
      row.docType === "receipt" ||
      row.docType === "expense" ||
      row.docType === "sales_pdf" ||
      row.docType === "other"
        ? row.docType
        : null,
    customType: typeof row.customType === "string" ? row.customType.trim().slice(0, 80) : "",
    billingClass: row.billingClass === "invoice" || row.billingClass === "billable" ? row.billingClass : "other",
    searchText: typeof row.searchText === "string" ? row.searchText.slice(0, 80_000) : "",
    textIndexed: row.textIndexed === true,
    supplierName: typeof row.supplierName === "string" ? row.supplierName : "",
    issueDate: typeof row.issueDate === "string" ? row.issueDate : "",
    htCents: numberOf(row.htCents),
    vatCents: numberOf(row.vatCents),
    ttcCents: numberOf(row.ttcCents),
    currencyCode: typeof row.currencyCode === "string" && /^[A-Z]{3}$/i.test(row.currencyCode) ? row.currencyCode.toUpperCase() : "EUR",
    reference: typeof row.reference === "string" ? row.reference : "",
    notes: typeof row.notes === "string" ? row.notes : "",
    deductible: row.deductible === true,
    deductibleId: typeof row.deductibleId === "string" ? row.deductibleId : null,
    reviewStatus: row.reviewStatus === "reviewed" || row.reviewStatus === "archived" ? row.reviewStatus : "draft",
    sourceKind: row.sourceKind === "scan" || row.sourceKind === "sales_pdf" ? row.sourceKind : "upload",
    sourceRef: typeof row.sourceRef === "string" ? row.sourceRef : "",
    ocrStatus: row.ocrStatus === "pending" || row.ocrStatus === "done" || row.ocrStatus === "failed" ? row.ocrStatus : "none",
    ocrError: typeof row.ocrError === "string" ? row.ocrError : "",
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : "",
  };
}

function normalizeDeductible(row: Record<string, unknown>): Deductible | null {
  if (typeof row.id !== "string" || typeof row.gedDocumentId !== "string") return null;
  const category =
    row.category === "supplies" ||
    row.category === "travel" ||
    row.category === "subcontracting" ||
    row.category === "meals" ||
    row.category === "equipment" ||
    row.category === "software" ||
    row.category === "other"
      ? row.category
      : "other";
  return {
    id: row.id,
    gedDocumentId: row.gedDocumentId,
    category,
    supplierName: typeof row.supplierName === "string" ? row.supplierName : "",
    issueDate: typeof row.issueDate === "string" ? row.issueDate : "",
    htCents: numberOf(row.htCents) ?? 0,
    vatCents: numberOf(row.vatCents) ?? 0,
    ttcCents: numberOf(row.ttcCents) ?? 0,
    currencyCode: typeof row.currencyCode === "string" && /^[A-Z]{3}$/i.test(row.currencyCode) ? row.currencyCode.toUpperCase() : "EUR",
    reference: typeof row.reference === "string" ? row.reference : "",
    notes: typeof row.notes === "string" ? row.notes : "",
    fiscalYear: numberOf(row.fiscalYear) ?? (Number(String(row.issueDate || "").slice(0, 4)) || new Date().getFullYear()),
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : "",
  };
}

function normalizePushSubscription(row: Record<string, unknown>): PushSubscriptionRecord | null {
  if (typeof row.id !== "string" || typeof row.endpoint !== "string") return null;
  return {
    id: row.id,
    email: typeof row.email === "string" ? row.email : "",
    endpoint: row.endpoint,
    p256dh: typeof row.p256dh === "string" ? row.p256dh : "",
    auth: typeof row.auth === "string" ? row.auth : "",
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
  };
}

function normalizeCurrency(row: Record<string, unknown>): Currency | null {
  if (typeof row.id !== "string") return null;
  const code = typeof row.code === "string" ? row.code.toUpperCase() : "";
  if (!/^[A-Z]{3}$/.test(code)) return null;
  return {
    ...(withOrigin(row) as Currency),
    id: row.id,
    code,
    name: typeof row.name === "string" && row.name ? row.name : code,
    symbol: typeof row.symbol === "string" && row.symbol ? row.symbol : code,
    isBase: row.isBase === true,
  };
}

function normalizeTask(row: Record<string, unknown>): Task | null {
  if (typeof row.id !== "string" || typeof row.title !== "string" || !row.title.trim()) return null;
  const due = typeof row.dueAt === "string" ? Date.parse(row.dueAt) : NaN;
  if (!Number.isFinite(due)) return null;
  return {
    id: row.id,
    title: row.title.trim().slice(0, 160),
    notes: typeof row.notes === "string" ? row.notes.slice(0, 2000) : "",
    dueAt: new Date(due).toISOString(),
    reminderMinutes: isReminderMinutes(row.reminderMinutes) ? row.reminderMinutes : null,
    recurrence: isRecurrence(row.recurrence) ? row.recurrence : "none",
    doneAt: typeof row.doneAt === "string" && Number.isFinite(Date.parse(row.doneAt)) ? new Date(row.doneAt).toISOString() : null,
    remindedAt: typeof row.remindedAt === "string" && Number.isFinite(Date.parse(row.remindedAt)) ? new Date(row.remindedAt).toISOString() : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : new Date(due).toISOString(),
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date(due).toISOString(),
  };
}

function withMoney<T extends Record<string, unknown>>(row: T): T & { zohoId: string | null; locallyEdited: boolean; currencyCode: string } {
  const code = typeof row.currencyCode === "string" ? row.currencyCode.toUpperCase() : "EUR";
  return { ...withOrigin(row), currencyCode: /^[A-Z]{3}$/.test(code) ? code : "EUR" };
}

function withOrigin<T extends Record<string, unknown>>(row: T): T & { zohoId: string | null; locallyEdited: boolean } {
  return {
    ...row,
    zohoId: typeof row.zohoId === "string" && row.zohoId ? row.zohoId : null,
    locallyEdited: row.locallyEdited === true,
  };
}

function rows<T>(value: unknown, map: (row: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const row = record(entry);
    if (!row || typeof row.id !== "string") return [];
    const mapped = map(row);
    return mapped ? [mapped] : [];
  });
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function numberOf(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

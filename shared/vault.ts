export const VAULT_TYPES = [
  { id: "password", label: "Identifiant" },
  { id: "card", label: "Carte" },
  { id: "bank", label: "Compte bancaire" },
  { id: "note", label: "Note" },
  { id: "identity", label: "Identité" },
] as const;

export const VAULT_FIELD_KINDS = [
  { id: "text", label: "Texte" },
  { id: "hidden", label: "Texte masqué" },
  { id: "date", label: "Date" },
] as const;

export type VaultType = (typeof VAULT_TYPES)[number]["id"];
export type VaultFieldKind = (typeof VAULT_FIELD_KINDS)[number]["id"];

export type VaultField = {
  id: string;
  label: string;
  kind: VaultFieldKind;
  value: string;
};

/** Same fields as a NordPass item, plus a bank account sheet. Secret values stay out of the billing file. */
export type VaultItem = {
  id: string;
  type: VaultType;
  name: string;
  folder: string;
  username: string;
  password: string;
  url: string;
  note: string;
  cardholder: string;
  number: string;
  expiry: string;
  cvv: string;
  pin: string;
  zip: string;
  bankName: string;
  holder: string;
  iban: string;
  accountNumber: string;
  bic: string;
  fullName: string;
  email: string;
  phone: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  country: string;
  fields: VaultField[];
  createdAt: string;
  updatedAt: string;
  /** Set when the server cannot decrypt this sheet. It is not stored. */
  locked?: boolean;
};

export function vaultTypeLabel(type: VaultType): string {
  return VAULT_TYPES.find((entry) => entry.id === type)?.label ?? "Secret";
}

export function emptyVaultDraft(type: VaultType = "password"): Omit<VaultItem, "id" | "createdAt" | "updatedAt"> {
  return {
    type,
    name: "",
    folder: "",
    username: "",
    password: "",
    url: "",
    note: "",
    cardholder: "",
    number: "",
    expiry: "",
    cvv: "",
    pin: "",
    zip: "",
    bankName: "",
    holder: "",
    iban: "",
    accountNumber: "",
    bic: "",
    fullName: "",
    email: "",
    phone: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    country: "",
    fields: [],
  };
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\u0000/g, "").trim().slice(0, max) : "";
}

function isType(value: unknown): value is VaultType {
  return VAULT_TYPES.some((entry) => entry.id === value);
}

export function parseVaultDraft(body: unknown): Omit<VaultItem, "id" | "createdAt" | "updatedAt"> {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (!isType(raw.type)) throw new Error("Choisissez un type de fiche.");
  const name = text(raw.name, 160);
  if (!name) throw new Error("Indiquez un nom.");
  const fieldsRaw = Array.isArray(raw.fields) ? raw.fields.slice(0, 12) : [];
  const fields: VaultField[] = fieldsRaw.map((entry, index) => {
    const row = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const kind: VaultFieldKind = row.kind === "hidden" || row.kind === "date" ? row.kind : "text";
    return {
      id: text(row.id, 40) || `field_${index + 1}`,
      label: text(row.label, 80) || "Champ",
      kind,
      value: text(row.value, 2000),
    };
  });
  const draft = emptyVaultDraft(raw.type);
  draft.name = name;
  draft.folder = text(raw.folder, 80);
  draft.note = text(raw.note, 20_000);
  draft.fields = fields;
  if (raw.type === "password") {
    draft.username = text(raw.username, 200);
    draft.password = text(raw.password, 500);
    draft.url = text(raw.url, 400);
  }
  if (raw.type === "card") {
    draft.cardholder = text(raw.cardholder, 160);
    draft.number = text(raw.number, 24).replace(/[^\d ]/g, "").trim();
    draft.expiry = text(raw.expiry, 7);
    draft.cvv = text(raw.cvv, 4).replace(/\D/g, "");
    draft.pin = text(raw.pin, 12);
    draft.zip = text(raw.zip, 16);
    if (draft.expiry && !/^\d{2}\/\d{2}$/.test(draft.expiry)) throw new Error("L'expiration se note MM/AA.");
  }
  if (raw.type === "bank") {
    draft.bankName = text(raw.bankName, 160);
    draft.holder = text(raw.holder, 160);
    draft.iban = text(raw.iban, 42).replace(/\s+/g, "").toUpperCase();
    draft.accountNumber = text(raw.accountNumber, 40);
    draft.bic = text(raw.bic, 16).replace(/\s+/g, "").toUpperCase();
    draft.pin = text(raw.pin, 12);
  }
  if (raw.type === "identity") {
    draft.fullName = text(raw.fullName, 160);
    draft.email = text(raw.email, 200);
    draft.phone = text(raw.phone, 40);
    draft.address1 = text(raw.address1, 200);
    draft.address2 = text(raw.address2, 200);
    draft.city = text(raw.city, 80);
    draft.state = text(raw.state, 80);
    draft.country = text(raw.country, 80);
  }
  return draft;
}

export function vaultHint(item: Pick<VaultItem, "type" | "username" | "number" | "bankName" | "iban" | "email" | "note">): string {
  if (item.type === "password") return item.username;
  if (item.type === "card") {
    const digits = item.number.replace(/\D/g, "");
    return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : "";
  }
  if (item.type === "bank") {
    const tail = item.iban.replace(/\s/g, "");
    return [item.bankName, tail.length >= 4 ? `•••• ${tail.slice(-4)}` : ""].filter(Boolean).join(" · ");
  }
  if (item.type === "identity") return item.email;
  const line = item.note.split("\n").find((row) => row.trim()) ?? "";
  return line.slice(0, 80);
}

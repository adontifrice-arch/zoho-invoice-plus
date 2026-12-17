import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { VAULT_FIELD_KINDS, VAULT_TYPES, emptyVaultDraft, vaultHint, vaultTypeLabel } from "../../shared/vault";
import type { VaultField, VaultFieldKind, VaultItem, VaultType } from "../../shared/vault";
import { useApp } from "../store";
import { ConfirmDialog, Field, useTitle } from "../ui";

type Draft = Omit<VaultItem, "id" | "createdAt" | "updatedAt">;

export function VaultPage() {
  const { notify } = useApp();
  useTitle("Coffre");
  const [items, setItems] = useState<VaultItem[] | null>(null);
  const [sealed, setSealed] = useState(false);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<VaultType | "all">("all");
  const [selected, setSelected] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyVaultDraft());
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function load() {
    const response = await fetch("/api/vault");
    const data = (await response.json()) as { items?: VaultItem[]; sealed?: boolean; error?: string };
    if (!response.ok) throw new Error(data.error || "Coffre indisponible.");
    setItems(data.items ?? []);
    setSealed(Boolean(data.sealed));
  }

  useEffect(() => {
    load().catch((reason: unknown) => notify(reason instanceof Error ? reason.message : "Coffre indisponible."));
  }, []);

  const current = selected && selected !== "new" ? items?.find((item) => item.id === selected) : undefined;
  const rows = (items ?? []).filter((item) => {
    if (type !== "all" && item.type !== type) return false;
    const hay = `${item.name} ${item.folder} ${vaultHint(item)}`.toLowerCase();
    return hay.includes(query.trim().toLowerCase());
  });

  function openNew(next: VaultType) {
    setSelected("new");
    setDraft(emptyVaultDraft(next));
    setType(next);
  }

  function openItem(item: VaultItem) {
    setSelected(item.id);
    const { id: _id, createdAt: _created, updatedAt: _updated, locked: _locked, ...rest } = item;
    setDraft(rest);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (current?.locked) return;
    setBusy(true);
    try {
      const response = await fetch(selected === "new" ? "/api/vault" : `/api/vault/${selected}`, {
        method: selected === "new" ? "POST" : "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const data = (await response.json()) as { item?: VaultItem; error?: string };
      if (!response.ok || !data.item) throw new Error(data.error || "Enregistrement impossible.");
      await load();
      setSelected(data.item.id);
      notify("Fiche enregistrée dans le coffre.");
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Enregistrement impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!current) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/vault/${current.id}`, { method: "DELETE" });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Suppression impossible.");
      setConfirm(false);
      setSelected(null);
      await load();
      notify("Fiche supprimée.");
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "Suppression impossible.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">Secret</p>
          <h1>Coffre</h1>
          <p className="lede">
            Identifiants, cartes, notes et identités suivent les fiches NordPass. Les comptes bancaires ont leur propre fiche. Rien n'est importé depuis NordPass : vous saisissez les valeurs ici. Elles sont chiffrées à part des factures.
          </p>
        </div>
        <div className="actions">
          <button className="btn btn-primary" type="button" onClick={() => openNew(type === "all" ? "password" : type)}>
            Nouvelle fiche
          </button>
        </div>
      </header>
      {sealed ? <p className="form-error">Le coffre ne s'ouvre pas avec la clé du serveur. Les fiches restent en place, mais leur contenu n'est pas lisible.</p> : null}
      <div className="toolbar">
        <input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher une fiche…" aria-label="Recherche dans le coffre" />
      </div>
      <div className="actions" style={{ marginBottom: 12, flexWrap: "wrap" }}>
        <button className={type === "all" ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setType("all")}>
          Tout
        </button>
        {VAULT_TYPES.map((entry) => (
          <button key={entry.id} className={type === entry.id ? "btn btn-primary btn-small" : "btn btn-ghost btn-small"} type="button" onClick={() => setType(entry.id)}>
            {entry.label}
          </button>
        ))}
      </div>
      <div className="split">
        <section className="card table-wrap">
          {items === null ? <p className="empty">Chargement du coffre…</p> : rows.length === 0 ? <p className="empty">Aucune fiche.</p> : (
            <table>
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Type</th>
                  <th>Dossier</th>
                  <th>Repère</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <tr key={item.id} className="clickable" onClick={() => openItem(item)}>
                    <td><strong>{item.name}</strong></td>
                    <td>{vaultTypeLabel(item.type)}</td>
                    <td>{item.folder || "—"}</td>
                    <td>{item.locked ? "Illisible" : vaultHint(item) || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="card">
          {selected === null ? <p className="empty">Choisissez une fiche ou créez-en une.</p> : (
            <form className="form-grid" onSubmit={(event) => void save(event)}>
              <Field label="Type">
                <select
                  value={draft.type}
                  disabled={Boolean(current?.locked)}
                  onChange={(event) => setDraft({ ...emptyVaultDraft(event.target.value as VaultType), name: draft.name, folder: draft.folder, note: draft.note, fields: draft.fields })}
                >
                  {VAULT_TYPES.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                </select>
              </Field>
              <Field label="Dossier">
                <input value={draft.folder} onChange={(event) => setDraft({ ...draft, folder: event.target.value })} autoComplete="off" />
              </Field>
              <Field className="span-2" label="Nom">
                <input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required autoComplete="off" />
              </Field>
              {draft.type === "password" ? (
                <>
                  <Field label="Nom d'utilisateur">
                    <input value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="Site">
                    <input value={draft.url} onChange={(event) => setDraft({ ...draft, url: event.target.value })} placeholder="https://" autoComplete="off" />
                  </Field>
                  <SecretField className="span-2" label="Mot de passe" value={draft.password} onChange={(password) => setDraft({ ...draft, password })} onCopied={() => notify("Copié.")} />
                  <button className="btn btn-ghost btn-small" type="button" onClick={() => setDraft({ ...draft, password: generatedPassword() })}>Générer un mot de passe</button>
                </>
              ) : null}
              {draft.type === "card" ? (
                <>
                  <Field className="span-2" label="Titulaire">
                    <input value={draft.cardholder} onChange={(event) => setDraft({ ...draft, cardholder: event.target.value })} autoComplete="off" />
                  </Field>
                  <SecretField className="span-2" label="Numéro" value={draft.number} onChange={(number) => setDraft({ ...draft, number })} onCopied={() => notify("Copié.")} />
                  <Field label="Expiration">
                    <input value={draft.expiry} onChange={(event) => setDraft({ ...draft, expiry: event.target.value })} placeholder="MM/AA" autoComplete="off" />
                  </Field>
                  <Field label="Code postal">
                    <input value={draft.zip} onChange={(event) => setDraft({ ...draft, zip: event.target.value })} autoComplete="off" />
                  </Field>
                  <SecretField label="Cryptogramme" value={draft.cvv} onChange={(cvv) => setDraft({ ...draft, cvv })} onCopied={() => notify("Copié.")} />
                  <SecretField label="PIN" value={draft.pin} onChange={(pin) => setDraft({ ...draft, pin })} onCopied={() => notify("Copié.")} />
                </>
              ) : null}
              {draft.type === "bank" ? (
                <>
                  <Field label="Banque">
                    <input value={draft.bankName} onChange={(event) => setDraft({ ...draft, bankName: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="Titulaire">
                    <input value={draft.holder} onChange={(event) => setDraft({ ...draft, holder: event.target.value })} autoComplete="off" />
                  </Field>
                  <SecretField className="span-2" label="IBAN" value={draft.iban} onChange={(iban) => setDraft({ ...draft, iban })} onCopied={() => notify("Copié.")} />
                  <SecretField label="Numéro de compte" value={draft.accountNumber} onChange={(accountNumber) => setDraft({ ...draft, accountNumber })} onCopied={() => notify("Copié.")} />
                  <Field label="BIC / SWIFT">
                    <input value={draft.bic} onChange={(event) => setDraft({ ...draft, bic: event.target.value })} autoComplete="off" />
                  </Field>
                  <SecretField label="PIN" value={draft.pin} onChange={(pin) => setDraft({ ...draft, pin })} onCopied={() => notify("Copié.")} />
                </>
              ) : null}
              {draft.type === "identity" ? (
                <>
                  <Field className="span-2" label="Nom complet">
                    <input value={draft.fullName} onChange={(event) => setDraft({ ...draft, fullName: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="E-mail">
                    <input value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="Téléphone">
                    <input value={draft.phone} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field className="span-2" label="Adresse">
                    <input value={draft.address1} onChange={(event) => setDraft({ ...draft, address1: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field className="span-2" label="Complément">
                    <input value={draft.address2} onChange={(event) => setDraft({ ...draft, address2: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="Ville">
                    <input value={draft.city} onChange={(event) => setDraft({ ...draft, city: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="Région">
                    <input value={draft.state} onChange={(event) => setDraft({ ...draft, state: event.target.value })} autoComplete="off" />
                  </Field>
                  <Field label="Pays">
                    <input value={draft.country} onChange={(event) => setDraft({ ...draft, country: event.target.value })} autoComplete="off" />
                  </Field>
                </>
              ) : null}
              <Field className="span-2" label="Note">
                <textarea rows={4} value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} />
              </Field>
              <div className="span-2">
                <strong>Champs personnalisés</strong>
                {draft.fields.map((field, index) => (
                  <div key={field.id} className="form-grid" style={{ marginTop: 8 }}>
                    <Field label="Libellé">
                      <input value={field.label} onChange={(event) => setDraft({ ...draft, fields: replaceField(draft.fields, index, { ...field, label: event.target.value }) })} />
                    </Field>
                    <Field label="Type">
                      <select value={field.kind} onChange={(event) => setDraft({ ...draft, fields: replaceField(draft.fields, index, { ...field, kind: event.target.value as VaultFieldKind }) })}>
                        {VAULT_FIELD_KINDS.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                      </select>
                    </Field>
                    {field.kind === "hidden" ? (
                      <SecretField className="span-2" label="Valeur" value={field.value} onChange={(value) => setDraft({ ...draft, fields: replaceField(draft.fields, index, { ...field, value }) })} onCopied={() => notify("Copié.")} />
                    ) : (
                      <Field className="span-2" label="Valeur">
                        <input type={field.kind === "date" ? "date" : "text"} value={field.value} onChange={(event) => setDraft({ ...draft, fields: replaceField(draft.fields, index, { ...field, value: event.target.value }) })} />
                      </Field>
                    )}
                    <button className="btn btn-ghost btn-small" type="button" onClick={() => setDraft({ ...draft, fields: draft.fields.filter((_, at) => at !== index) })}>Retirer</button>
                  </div>
                ))}
                <button
                  className="btn btn-ghost btn-small"
                  type="button"
                  style={{ marginTop: 8 }}
                  onClick={() => setDraft({ ...draft, fields: [...draft.fields, { id: `field_${Date.now().toString(36)}`, label: "", kind: "text", value: "" }] })}
                >
                  Ajouter un champ
                </button>
              </div>
              <div className="actions span-2">
                {current?.locked ? <p>Cette fiche ne peut pas être réécrite. Vous pouvez la supprimer.</p> : (
                  <button className="btn btn-primary" type="submit" disabled={busy}>Enregistrer</button>
                )}
                {current ? <button className="btn btn-danger" type="button" onClick={() => setConfirm(true)}>Supprimer</button> : null}
              </div>
            </form>
          )}
        </section>
      </div>
      {confirm && current ? (
        <ConfirmDialog
          title="Supprimer cette fiche ?"
          body={`« ${current.name} » sera retiré du coffre.`}
          confirmLabel="Supprimer"
          danger
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setConfirm(false)}
        />
      ) : null}
    </>
  );
}

function SecretField({ label, value, onChange, onCopied, className }: { label: string; value: string; onChange: (value: string) => void; onCopied: () => void; className?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <Field className={className} label={label}>
      <span style={{ display: "flex", gap: 8 }}>
        <input type={shown ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} autoComplete="off" style={{ flex: 1 }} />
        <button className="btn btn-ghost btn-small" type="button" onClick={() => setShown((open) => !open)}>{shown ? "Masquer" : "Afficher"}</button>
        <button
          className="btn btn-ghost btn-small"
          type="button"
          onClick={() => {
            if (!value) return;
            void navigator.clipboard.writeText(value).then(onCopied).catch(() => undefined);
          }}
        >
          Copier
        </button>
      </span>
    </Field>
  );
}

function replaceField(fields: VaultField[], index: number, next: VaultField): VaultField[] {
  return fields.map((field, at) => (at === index ? next : field));
}

function generatedPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

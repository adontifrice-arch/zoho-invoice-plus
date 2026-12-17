import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { formatMoney } from "../shared/format";
import { invoiceStatusLabel, QUOTE_STATUS_LABEL } from "../shared/labels";
import { invoiceBalance, invoiceViewStatus, quoteExpired } from "../shared/money";
import type { Invoice, Quote } from "../shared/types";
import { useAccount } from "./auth";
import { Mark } from "./mark";
import { useApp } from "./store";
import type { AppState } from "./store";

const NAV = [
  { to: "/", label: "Tableau de bord", icon: "home", end: true, group: "" },
  { to: "/factures", label: "Factures", icon: "invoice", group: "Ventes" },
  { to: "/devis", label: "Devis", icon: "file", group: "Ventes" },
  { to: "/avoirs", label: "Avoirs", icon: "credit", group: "Ventes" },
  { to: "/paiements", label: "Paiements", icon: "coin", group: "Ventes" },
  { to: "/ged", label: "GED", icon: "folder", group: "Comptabilité" },
  { to: "/deductibles", label: "Déductibles", icon: "deduct", group: "Comptabilité" },
  { to: "/clients", label: "Clients", icon: "users", group: "Référentiel" },
  { to: "/articles", label: "Articles", icon: "tag", group: "Référentiel" },
  { to: "/taches", label: "Tâches", icon: "check", group: "Suivi" },
  { to: "/reglages", label: "Réglages", icon: "sliders", group: "Outils" },
  { to: "/coffre", label: "Coffre", icon: "lock", group: "Secret" },
] as const;

function invoiceDesk(pathname: string): boolean {
  if (pathname === "/factures") return true;
  const match = pathname.match(/^\/factures\/([^/]+)$/);
  return Boolean(match && match[1] !== "nouvelle");
}

export function Shell() {
  const { state, error, flash, reload } = useApp();
  const account = useAccount();
  const [open, setOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!state && error) {
    return (
      <div className="boot-error">
        <h1>Les données ne répondent pas</h1>
        <p>{error}</p>
        <button className="btn btn-primary" type="button" onClick={() => reload().catch(() => undefined)}>
          Réessayer
        </button>
      </div>
    );
  }
  if (!state) return <div className="loading">Chargement du registre…</div>;

  const bleed = invoiceDesk(location.pathname);
  let group = "";
  return (
    <div className="app">
      {open ? <button className="scrim" type="button" aria-label="Fermer le menu" onClick={() => setOpen(false)} /> : null}
      <aside id="app-menu" className={open ? "sidebar open" : "sidebar"}>
        <div className="sidebar-top">
          <Link className="brand" to="/">
            <Mark tone="paper" />
            <span>
              <strong>OFF<i>the</i>GRID</strong>
              <small>Facturation</small>
            </span>
          </Link>
          <button className="sidebar-close" type="button" onClick={() => setOpen(false)}>
            Fermer
          </button>
        </div>
        <div className="nav-new">
          <Link className="btn btn-primary" to="/factures/nouvelle">Nouvelle facture</Link>
        </div>
        <nav className="nav">
          {NAV.map((item) => {
            const label = item.group !== group ? item.group : "";
            group = item.group;
            return (
              <span key={item.to}>
                {label ? <div className="nav-label">{label}</div> : null}
                <NavLink to={item.to} end={"end" in item ? item.end : false} className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")}>
                  <Icon name={item.icon} />
                  {item.label}
                </NavLink>
              </span>
            );
          })}
        </nav>
        <div className="sidebar-foot">
          <p>{account}</p>
          <button
            className="btn btn-ghost btn-small"
            type="button"
            onClick={() => {
              fetch("/api/auth/logout", { method: "POST" }).finally(() => {
                window.location.assign("/");
              });
            }}
          >
            Se déconnecter
          </button>
        </div>
      </aside>
      <div className="main">
        <div className="mobile-bar">
          <button
            className="btn btn-ghost btn-small menu-btn"
            type="button"
            aria-expanded={open}
            aria-controls="app-menu"
            onClick={() => setOpen((value) => !value)}
          >
            Menu
          </button>
          <strong>Off The Grid</strong>
        </div>
        <div className={bleed ? "content bleed" : "content"}>
          <div className="page">
            <Outlet />
          </div>
        </div>
      </div>
      {flash ? <div className="toast" role="status">{flash}</div> : null}
    </div>
  );
}

export function useTitle(title: string) {
  const { state } = useApp();
  useEffect(() => {
    document.title = state ? `${title} — ${state.settings.companyName}` : title;
  }, [title, state]);
}

export function Field({ label, children, className, hint }: { label: string; children: ReactNode; className?: string; hint?: string }) {
  return (
    <label className={className ? `field ${className}` : "field"}>
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Money({ cents, currency = "EUR", strong = false }: { cents: number; currency?: string; strong?: boolean }) {
  return <span className={strong ? "money money-strong" : "money"}>{formatMoney(cents, currency)}</span>;
}

export function InvoiceBadge({ state, invoice }: { state: AppState; invoice: Invoice }) {
  const balance = invoiceBalance(invoice, state.creditNotes, state.payments);
  const status = invoiceViewStatus(invoice, balance, state.today);
  return <span className={`badge badge-${status}`}>{invoiceStatusLabel(status, balance.due)}</span>;
}

export function QuoteBadge({ state, quote }: { state: AppState; quote: Quote }) {
  return (
    <span className="badges">
      <span className={`badge badge-${quote.status}`}>{QUOTE_STATUS_LABEL[quote.status]}</span>
      {quoteExpired(quote, state.today) ? <span className="badge badge-overdue">Expiré</span> : null}
    </span>
  );
}

export function Missing({ title, to, label }: { title: string; to: string; label: string }) {
  return (
    <div className="empty">
      <h1>{title}</h1>
      <Link className="btn btn-primary" to={to}>{label}</Link>
    </div>
  );
}

export function NotFound() {
  useTitle("Page introuvable");
  return (
    <div className="empty">
      <h1>Cette page n'existe pas</h1>
      <Link className="btn btn-primary" to="/">Retour au tableau de bord</Link>
    </div>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(event) => event.stopPropagation()}>
        <h2 id="confirm-title">{title}</h2>
        <p>{body}</p>
        <div className="actions">
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>Annuler</button>
          <button className={danger ? "btn btn-danger" : "btn btn-primary"} type="button" onClick={onConfirm} disabled={busy}>
            {busy ? "Patientez…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function Icon({ name }: { name: (typeof NAV)[number]["icon"] }) {
  const props = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, "aria-hidden": true };
  switch (name) {
    case "home":
      return <svg {...props}><path d="M4 11.5 12 4l8 7.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z" /></svg>;
    case "users":
      return <svg {...props}><path d="M16 20v-1.2A3.8 3.8 0 0 0 12.2 15H7.8A3.8 3.8 0 0 0 4 18.8V20" /><circle cx="10" cy="8" r="3" /><path d="M20 20v-1.1A3.4 3.4 0 0 0 17.2 16" /><circle cx="17" cy="8.5" r="2.4" /></svg>;
    case "tag":
      return <svg {...props}><path d="M20 13.5 11.5 22 3 13.5V4h9.5z" /><circle cx="8" cy="8.5" r="1" /></svg>;
    case "file":
      return <svg {...props}><path d="M7 3h7l5 5v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" /><path d="M14 3v6h6M8 13h8M8 17h6" /></svg>;
    case "invoice":
      return <svg {...props}><path d="M7 3h10a1 1 0 0 1 1 1v17l-2.2-1.4L13.5 21 11 19.6 8.2 21 6 19.6V4a1 1 0 0 1 1-1z" /><path d="M9 8h6M9 12h6" /></svg>;
    case "credit":
      return <svg {...props}><path d="M4 7h16v10H4z" /><path d="M4 11h16M8 15h3" /></svg>;
    case "coin":
      return <svg {...props}><ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v10c0 1.7 3.1 3 7 3s7-1.3 7-3V7" /></svg>;
    case "sliders":
      return <svg {...props}><path d="M4 8h16M4 16h16" /><circle cx="9" cy="8" r="2" /><circle cx="15" cy="16" r="2" /></svg>;
    case "folder":
      return <svg {...props}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>;
    case "deduct":
      return <svg {...props}><path d="M4 6h16M4 12h10M4 18h7" /><path d="M16 14l3 3 3-5" /></svg>;
    case "lock":
      return <svg {...props}><rect x="5" y="11" width="14" height="9" rx="1.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
    case "check":
      return <svg {...props}><path d="M5 12.5 9.2 17 19 7" /></svg>;
  }
}

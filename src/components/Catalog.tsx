"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, fmtDate, fmtMoney } from "@/lib/client";
import { DOC_TYPES, STATUSES, docTypeLabel, statusColor, statusLabel, SYNC_LABELS } from "@/lib/doctypes";
import { PaymentBadge, PaymentSwitch, payTracked } from "./Finance";
import { useMe } from "./Shell";
import { Badge, Button, Chips, Empty, Input, Select, Spinner, Tabs, cx, useToast } from "./ui";

export type DocListRow = {
  id: string;
  doc_type: string;
  number: string;
  doc_date: string;
  status: string;
  payment_status: string;
  source: string;
  total: string;
  client_name: string;
  company_id: string;
  company_name: string;
  sync_status: string;
  drive_web_link: string | null;
  drive_file_id: string | null;
  drive_pdf_file_id: string | null;
  pdf_file_id: string | null;
  effective_status?: string;
  paid_amount?: string | null;
  manual_paid_reason?: string | null;
};

const CATALOG_TYPES = ["invoice", "avr", "waybill", "contract", "offer", "esf", "other"];

export function StatusBadge({ status }: { status: string }) {
  return <Badge color={statusColor(status)}>{statusLabel(status)}</Badge>;
}

export function SyncBadge({ s }: { s: string }) {
  const color = s === "synced" ? "green" : s === "imported" ? "slate" : s === "error" ? "red" : s === "conflict" ? "amber" : "gray";
  return <Badge color={color}>{SYNC_LABELS[s] || s}</Badge>;
}

function pdfHref(r: DocListRow) {
  if (r.pdf_file_id) return `/api/files/${r.pdf_file_id}?inline=1`;
  if (r.drive_pdf_file_id) return `/api/drive/file/${r.drive_pdf_file_id}?inline=1`;
  if (r.drive_file_id) return `/api/drive/file/${r.drive_file_id}?pdf=1&inline=1`;
  return null;
}

type Company = { id: string; short_name: string };

/**
 * The simple catalog: company → type → table. Filters work together and are kept in the URL.
 */
export function Catalog({ fixedCompanyId, fixedType, compact }: { fixedCompanyId?: string; fixedType?: string; compact?: boolean }) {
  const toast = useToast();
  const me = useMe();
  const canPay = Boolean(me?.caps?.["documents.payments"]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const initial = useMemo(() => (typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams()), []);
  const [company, setCompany] = useState(fixedCompanyId || initial.get("company") || "");
  const [type, setType] = useState(fixedType || initial.get("type") || "");
  const [qText, setQText] = useState(initial.get("q") || "");
  const [from, setFrom] = useState(initial.get("from") || "");
  const [to, setTo] = useState(initial.get("to") || "");
  const [number, setNumber] = useState(initial.get("number") || "");
  const [status, setStatus] = useState(initial.get("status") || "");
  const [source, setSource] = useState(initial.get("source") || "");
  const [payment, setPayment] = useState(initial.get("payment") || "");
  const [sort, setSort] = useState(initial.get("sort") || "date_desc");
  const [showFilters, setShowFilters] = useState(Boolean(from || to || number || status || source));
  const [data, setData] = useState<{ rows: DocListRow[]; total: number; sum: string; byType: { doc_type: string; n: number }[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [limit, setLimit] = useState(100);

  useEffect(() => {
    if (!fixedCompanyId) apiFetch<Company[]>("/api/companies").then(setCompanies).catch(() => {});
  }, [fixedCompanyId]);

  const load = useCallback(async () => {
    setLoading(true);
    const p = new URLSearchParams();
    if (company) p.set("company_id", company);
    if (type) p.set("doc_type", type);
    if (qText) p.set("q", qText);
    if (from) p.set("date_from", from);
    if (to) p.set("date_to", to);
    if (number) p.set("number", number);
    if (status) p.set("status", status);
    if (source) p.set("source", source);
    if (payment) p.set("payment", payment);
    p.set("sort", sort);
    p.set("limit", String(limit));
    try {
      setData(await apiFetch(`/api/documents?${p}`));
    } catch (e) {
      toast.err(e);
    } finally {
      setLoading(false);
    }
    if (!fixedCompanyId && typeof window !== "undefined") {
      const u = new URLSearchParams();
      if (company) u.set("company", company);
      if (type) u.set("type", type);
      if (qText) u.set("q", qText);
      if (from) u.set("from", from);
      if (to) u.set("to", to);
      if (number) u.set("number", number);
      if (status) u.set("status", status);
      if (source) u.set("source", source);
      if (payment) u.set("payment", payment);
      if (sort !== "date_desc") u.set("sort", sort);
      window.history.replaceState(null, "", `${window.location.pathname}${u.toString() ? "?" + u : ""}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [company, type, qText, from, to, number, status, source, payment, sort, limit, fixedCompanyId]);

  useEffect(() => {
    const t = setTimeout(load, qText || number ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, qText, number]);

  const counts = Object.fromEntries((data?.byType || []).map((b) => [b.doc_type, b.n]));
  const allCount = (data?.byType || []).reduce((a, b) => a + b.n, 0);
  const toggleSort = (field: "date" | "number") => setSort((s) => (s === `${field}_desc` ? `${field}_asc` : `${field}_desc`));
  const arrow = (field: string) => (sort.startsWith(field) ? (sort.endsWith("desc") ? " ↓" : " ↑") : "");

  async function refreshFromDrive() {
    setSyncing(true);
    try {
      const r = await apiFetch<{ imported: number; files: number; errors: string[] }>("/api/drive/sync", { method: "POST" });
      toast.ok(`Каталог обновлён: файлов ${r.files}, новых документов ${r.imported}${r.errors.length ? `, ошибок ${r.errors.length}` : ""}`);
      load();
    } catch (e) {
      toast.err(e);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="space-y-3">
      {!fixedCompanyId && (
        <Chips
          value={company}
          onChange={setCompany}
          items={[{ id: "", label: "Все компании" }, ...companies.map((c) => ({ id: c.id, label: c.short_name }))]}
        />
      )}
      {!fixedType && (
        <Tabs
          value={type}
          onChange={setType}
          tabs={[
            { id: "", label: "Все документы", count: allCount },
            ...CATALOG_TYPES.filter((t) => t !== "other" || counts.other).map((t) => ({ id: t, label: docTypeLabel(t, "plural"), count: counts[t] || 0 })),
          ]}
        />
      )}
      {(type === "invoice" || type === "" || fixedType === "invoice") && (
        <div className="flex flex-wrap items-center gap-1.5 text-sm" role="group" aria-label="Фильтр по оплате">
          <span className="mr-1 text-xs text-muted">Оплата счетов:</span>
          {[
            { id: "", label: "Все", cls: "border-line text-ink", on: "bg-ink text-white border-ink" },
            { id: "unpaid", label: "Не оплачено", cls: "border-red-200 text-red-700", on: "bg-red-600 text-white border-red-600" },
            { id: "partial", label: "Частично", cls: "border-amber-200 text-amber-700", on: "bg-amber-500 text-white border-amber-500" },
            { id: "paid", label: "Оплачено", cls: "border-green-200 text-green-700", on: "bg-green-600 text-white border-green-600" },
          ].map((c) => (
            <button key={c.id} type="button" onClick={() => setPayment(c.id)} className={cx("h-7 rounded-full border px-3 text-xs", payment === c.id ? c.on : `bg-white ${c.cls}`)}>
              {c.label}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Input placeholder="Поиск: заказчик, номер, БИН…" value={qText} onChange={(e) => setQText(e.target.value)} className="pl-8" />
          <svg className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </div>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} className="w-auto">
          <option value="date_desc">Сначала новые</option>
          <option value="date_asc">Сначала старые</option>
          <option value="number_desc">Номер ↓</option>
          <option value="number_asc">Номер ↑</option>
          <option value="total_desc">Сумма ↓</option>
        </Select>
        <Button onClick={() => setShowFilters((v) => !v)} variant={showFilters ? "primary" : "secondary"}>
          Фильтры
        </Button>
        {!compact && (
          <Button onClick={refreshFromDrive} loading={syncing} title="Проиндексировать новые файлы из Google Drive">
            Обновить из Drive
          </Button>
        )}
      </div>
      {showFilters && (
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface p-3 sm:grid-cols-3 lg:grid-cols-6">
          <label className="text-xs text-muted">
            Период с
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-xs text-muted">
            по
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="text-xs text-muted">
            Номер
            <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="105" />
          </label>
          <label className="text-xs text-muted">
            Статус
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Любой</option>
              {STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
              <option value="partial">Частично оплачен</option>
              <option value="overdue">Просрочен</option>
            </Select>
          </label>
          <label className="text-xs text-muted">
            Источник
            <Select value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Все</option>
              <option value="site">Созданы на сайте</option>
              <option value="drive_import">Из Google Drive</option>
            </Select>
          </label>
          <div className="flex items-end">
            <Button
              variant="ghost"
              onClick={() => {
                setFrom("");
                setTo("");
                setNumber("");
                setStatus("");
                setSource("");
                setPayment("");
                setQText("");
              }}
            >
              Сбросить
            </Button>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-line bg-white">
        {loading && !data ? (
          <div className="flex justify-center py-10 text-muted">
            <Spinner />
          </div>
        ) : !data?.rows.length ? (
          <Empty title="Документов не найдено">
            Измените фильтры, создайте документ или нажмите «Обновить из Drive», чтобы подтянуть существующие файлы.
          </Empty>
        ) : (
          <>
            {/* desktop table */}
            <table className="hidden w-full text-sm md:table">
              <thead className="border-b border-line bg-surface text-left text-xs text-muted">
                <tr>
                  <th className="cursor-pointer px-3 py-2 font-medium" onClick={() => toggleSort("number")}>
                    №{arrow("number")}
                  </th>
                  <th className="cursor-pointer px-3 py-2 font-medium" onClick={() => toggleSort("date")}>
                    Дата{arrow("date")}
                  </th>
                  <th className="px-3 py-2 font-medium">Тип</th>
                  {!fixedCompanyId && <th className="px-3 py-2 font-medium">Компания</th>}
                  <th className="px-3 py-2 font-medium">Заказчик</th>
                  <th className="px-3 py-2 text-right font-medium">Сумма</th>
                  <th className="px-3 py-2 font-medium">Статус</th>
                  <th className="px-3 py-2 font-medium">Оплата</th>
                  <th className="px-3 py-2 text-right font-medium">Действия</th>
                </tr>
              </thead>
              <tbody className={cx(loading && "opacity-60")}>
                {data.rows.map((r) => {
                  const pdf = pdfHref(r);
                  return (
                    <tr
                      key={r.id}
                      className={cx(
                        "border-b border-line last:border-0 hover:bg-surface/60",
                        payTracked(r) && (r.payment_status === "paid" || r.payment_status === "overpaid" ? "border-l-4 border-l-green-500" : r.payment_status === "partial" ? "border-l-4 border-l-amber-400" : "border-l-4 border-l-red-400"),
                      )}
                    >
                      <td className="px-3 py-2 font-medium tabular">
                        <Link href={`/documents/${r.id}`} className="hover:text-accent">
                          {r.number || "—"}
                        </Link>
                      </td>
                      <td className="px-3 py-2 tabular text-muted">{fmtDate(r.doc_date)}</td>
                      <td className="px-3 py-2">{docTypeLabel(r.doc_type, "short")}</td>
                      {!fixedCompanyId && <td className="px-3 py-2">{r.company_name}</td>}
                      <td className="max-w-[260px] truncate px-3 py-2" title={r.client_name}>
                        {r.client_name || "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular">{Number(r.total) ? fmtMoney(r.total) : <span className="text-muted">—</span>}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <StatusBadge status={r.effective_status || r.status} />
                          {r.source === "drive_import" && <Badge color="slate" title="Импортирован из Google Drive">Drive</Badge>}
                        </div>
                      </td>
                      <td className="px-3 py-2">{payTracked(r) ? <PaymentSwitch d={r} compact canEdit={canPay} onChange={load} /> : <span className="text-muted">—</span>}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex justify-end gap-1">
                          {pdf && (
                            <a href={pdf} target="_blank" rel="noopener noreferrer" className="rounded px-2 py-1 text-xs text-muted hover:bg-surface hover:text-ink">
                              PDF
                            </a>
                          )}
                          <Link href={`/documents/${r.id}`} className="rounded bg-surface px-2 py-1 text-xs font-medium hover:bg-line">
                            Открыть
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {/* mobile cards */}
            <ul className="divide-y divide-line md:hidden">
              {data.rows.map((r) => (
                <li key={r.id}>
                  <Link href={`/documents/${r.id}`} className="block px-3 py-2.5 active:bg-surface">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        {docTypeLabel(r.doc_type, "short")} №{r.number || "—"}
                      </span>
                      <span className="text-sm tabular">{Number(r.total) ? fmtMoney(r.total) : ""}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted">
                      <span className="truncate">
                        {fmtDate(r.doc_date)} · {r.client_name || "—"}
                        {!fixedCompanyId && ` · ${r.company_name}`}
                      </span>
                      <span className="flex shrink-0 gap-1">
                        <StatusBadge status={r.effective_status || r.status} />
                        <PaymentBadge d={r} />
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-3 py-2 text-xs text-muted">
              <span>
                Показано {data.rows.length} из {data.total} · сумма {fmtMoney(data.sum)}
              </span>
              {data.total > data.rows.length && (
                <Button size="sm" onClick={() => setLimit((l) => Math.min(500, l + 200))}>
                  Показать ещё
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export { DOC_TYPES };

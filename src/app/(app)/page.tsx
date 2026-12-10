"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtDateTime, fmtMoney } from "@/lib/client";
import { STATUSES, docTypeLabel } from "@/lib/doctypes";
import { Badge, Card, Empty, PageHeader, Spinner } from "@/components/ui";
import { StatusBadge } from "@/components/Catalog";

type Dash = {
  total: number;
  byType: { doc_type: string; n: number }[];
  byStatus: { status: string; n: number }[];
  companies: { id: string; short_name: string; n: number; invoiced: string; paid: string; drive_folder_id: string | null }[];
  recent: { id: string; doc_type: string; number: string; doc_date: string; status: string; total: string; client_name: string; company_name: string; source: string }[];
  unpaid: { n: number; sum: string };
  google: { configured: boolean; status: string; email: string | null; root: string | null; lastSync: string | null; registry: boolean; lastError: string | null; lastResult: { imported?: number; files?: number } | null };
};

const QUICK = [
  { type: "invoice", label: "Счёт на оплату" },
  { type: "avr", label: "АВР" },
  { type: "waybill", label: "Накладная" },
  { type: "contract", label: "Договор" },
  { type: "offer", label: "КП" },
];

export default function Home() {
  const [d, setD] = useState<Dash | null>(null);
  useEffect(() => {
    apiFetch<Dash>("/api/dashboard").then(setD).catch(() => {});
  }, []);
  if (!d) return <Spinner />;
  const g = d.google;
  const gColor = g.status === "connected" ? "green" : g.status === "revoked" || g.status === "error" ? "red" : "gray";
  const gLabel = !g.configured ? "Не настроен на сервере" : g.status === "connected" ? "Подключён" : g.status === "revoked" ? "Доступ отозван" : "Не подключён";
  return (
    <>
      <PageHeader title="Главная" subtitle="Быстрое создание и последние документы" />
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {QUICK.map((q) => (
          <Link key={q.type} href={`/create?type=${q.type}`} className="rounded-lg border border-line bg-white px-3 py-3 text-sm font-medium hover:border-accent hover:text-accent">
            + {q.label}
          </Link>
        ))}
      </div>

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Всего документов" value={String(d.total)} />
        <Stat label="Неоплаченные счета" value={`${d.unpaid.n}`} hint={fmtMoney(d.unpaid.sum)} />
        <Stat label="По статусам" value={<span className="flex flex-wrap gap-1">{STATUSES.map((s) => { const n = d.byStatus.find((x) => x.status === s.id)?.n; return n ? <Badge key={s.id} color={s.color}>{s.label}: {n}</Badge> : null; })}</span>} />
        <Link href="/drive" className="rounded-lg border border-line bg-white p-4 hover:border-accent">
          <div className="text-xs text-muted">Google Drive</div>
          <div className="mt-1 flex items-center gap-2 text-sm font-medium">
            <Badge color={gColor}>{gLabel}</Badge>
          </div>
          <div className="mt-1 truncate text-xs text-muted">
            {g.lastSync ? `Синхронизация: ${fmtDateTime(g.lastSync)}` : "Синхронизация не выполнялась"}
            {g.registry ? " · реестр подключён" : ""}
          </div>
        </Link>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card title="Последние документы" actions={<Link href="/documents" className="text-sm text-accent">Все →</Link>}>
          {d.recent.length === 0 ? (
            <Empty title="Пока нет документов">
              <Link href="/create" className="text-accent">
                Создайте первый документ
              </Link>{" "}
              или подключите Google Drive, чтобы подтянуть существующие.
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {d.recent.map((r) => (
                <li key={r.id}>
                  <Link href={`/documents/${r.id}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-surface">
                    <div className="min-w-0">
                      <div className="font-medium">
                        {docTypeLabel(r.doc_type, "short")} №{r.number || "—"} <span className="font-normal text-muted">· {r.company_name}</span>
                      </div>
                      <div className="truncate text-xs text-muted">
                        {fmtDate(r.doc_date)} · {r.client_name || "—"}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular">{Number(r.total) ? fmtMoney(r.total) : ""}</span>
                      <StatusBadge status={r.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Компании" actions={<Link href="/companies" className="text-sm text-accent">Управлять →</Link>}>
          {d.companies.length === 0 ? (
            <Empty title="Компаний нет">
              <Link className="text-accent" href="/companies/new">
                Добавить компанию
              </Link>
            </Empty>
          ) : (
            <ul className="divide-y divide-line">
              {d.companies.map((c) => (
                <li key={c.id} className="px-4 py-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <Link href={`/companies/${c.id}`} className="font-medium hover:text-accent">
                      {c.short_name}
                    </Link>
                    <span className="text-xs text-muted">{c.n} док.</span>
                  </div>
                  <div className="mt-1 flex gap-3 text-xs">
                    <Link className="text-accent" href={`/documents?company=${c.id}&type=invoice`}>
                      Счета
                    </Link>
                    <Link className="text-accent" href={`/documents?company=${c.id}&type=avr`}>
                      АВР
                    </Link>
                    <Link className="text-accent" href={`/documents?company=${c.id}&type=contract`}>
                      Договоры
                    </Link>
                    {!c.drive_folder_id && <span className="text-amber-700">нет папки Drive</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-white p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular">{value}</div>
      {hint && <div className="text-xs text-muted">{hint}</div>}
    </div>
  );
}

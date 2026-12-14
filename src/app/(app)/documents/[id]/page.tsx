"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtDateTime, fmtMoney } from "@/lib/client";
import { AVR_LABELS, STATUSES, docTypeLabel } from "@/lib/doctypes";
import { Badge, Button, Card, LinkButton, Modal, PageHeader, Spinner, confirmAction, useToast } from "@/components/ui";
import { StatusBadge, SyncBadge } from "@/components/Catalog";
import { PaymentCard, PaymentBadge, type Payment } from "@/components/Finance";
import { MetaCard, QuickEdit, type EditPayload } from "@/components/QuickEdit";
import { useMe } from "@/components/Shell";

const statusLabel = (v: unknown) => STATUSES.find((x) => x.id === v)?.label ?? String(v ?? "—");

type Doc = {
  id: string;
  doc_type: string;
  number: string;
  doc_date: string;
  title: string;
  status: string;
  payment_status: string;
  avr_status: string;
  source: string;
  total: string;
  vat_total: string;
  company_id: string;
  company_name: string;
  client_id: string | null;
  client_name: string;
  client_bin: string;
  template_name: string | null;
  template_version: number | null;
  source_file_id: string | null;
  source_file_name: string | null;
  pdf_file_id: string | null;
  drive_file_id: string | null;
  drive_pdf_file_id: string | null;
  drive_web_link: string | null;
  drive_pdf_web_link: string | null;
  sync_status: string;
  sync_error: string | null;
  last_synced_at: string | null;
  registry_row: number | null;
  basis_document_id: string | null;
  basis_title: string | null;
  created_at: string;
  template_id: string | null;
  note?: string;
  due_date?: string | null;
  paid_amount?: string | null;
  manual_paid_reason?: string | null;
  pending_changes?: EditPayload | null;
  pending_at?: string | null;
  payments?: Payment[];
  data: { client?: { name: string; bin: string; address: string }; items?: { name: string; unit: string; quantity: string; unit_price: string }[]; fields?: Record<string, string>; imported_from?: string };
  events: { id: number; action: string; details: Record<string, unknown>; at: string; user_name: string | null }[];
  versions: { id: string; version: number; reason: string; created_at: string; source_file_id: string; pdf_file_id: string | null; drive_file_id: string | null }[];
  related: { id: string; doc_type: string; number: string; doc_date: string; status: string; title: string }[];
};

const EVENT_LABELS: Record<string, string> = {
  "draft.create": "Создан черновик",
  "draft.update": "Черновик изменён",
  created: "Документ сформирован",
  revised: "Новая версия",
  status: "Изменён статус",
  "drive.uploaded": "Сохранён в Google Drive",
  "drive.conflict": "Конфликт версий в Drive — сохранено отдельно",
  "drive.error": "Ошибка Google Drive",
  imported: "Импортирован из Google Drive",
  duplicated: "Создан копированием",
  copied: "Скопирован",
  based_on: "Создан на основании",
  used_as_basis: "Использован как основание",
  meta: "Изменены название/комментарий",
  "edit.saved": "Сохранены изменения (ещё не в PDF)",
  "edit.discarded": "Несохранённые в PDF изменения отменены",
  "payment.add": "Отмечена оплата",
  "payment.refund": "Возврат оплаты",
  "payment.cancel": "Оплата отменена",
  "payment.manual_confirm": "Оплата подтверждена вручную",
  "payment.manual_withdraw": "Ручное подтверждение снято",
  payment_status: "Пересчитан статус оплаты",
  "payment.reset": "Отмечено «Не оплачено»",
};

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const me = useMe();
  const caps = me?.caps || {};
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [showPdf, setShowPdf] = useState(true);
  const [esf, setEsf] = useState<null | { notice: string; ready: boolean; problems: string[]; data: unknown }>(null);

  const load = useCallback(() => apiFetch<Doc>(`/api/documents/${id}`).then(setDoc).catch((e) => setErr(e.message)), [id]);
  useEffect(() => {
    load();
  }, [load]);

  if (err) return <p className="text-sm text-red-600">{err}</p>;
  if (!doc) return <Spinner />;

  const pdfUrl = doc.pdf_file_id
    ? `/api/files/${doc.pdf_file_id}`
    : doc.drive_pdf_file_id
      ? `/api/drive/file/${doc.drive_pdf_file_id}`
      : doc.drive_file_id
        ? `/api/drive/file/${doc.drive_file_id}?pdf=1`
        : null;
  const pdfInline = pdfUrl ? pdfUrl + (pdfUrl.includes("?") ? "&" : "?") + "inline=1" : null;
  const sourceUrl = doc.source_file_id ? `/api/files/${doc.source_file_id}` : doc.drive_file_id ? `/api/drive/file/${doc.drive_file_id}` : null;
  const sourceExt = (doc.source_file_name || doc.data.imported_from || "").split(".").pop()?.toUpperCase() || "файл";

  async function act(name: string, fn: () => Promise<void>) {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }
  const setStatus = (body: Record<string, string>) =>
    act("status", async () => {
      await apiFetch(`/api/documents/${id}/status`, { method: "POST", json: body });
      toast.ok("Статус обновлён");
      await load();
    });
  const copy = (target?: string) =>
    act("copy" + (target || ""), async () => {
      const r = await apiFetch<{ id: string }>(`/api/documents/${id}/copy`, { method: "POST", json: target ? { target_type: target } : {} });
      router.push(`/documents/${r.id}/edit`);
    });

  return (
    <>
      <div className="mb-2 text-sm text-muted">
        <Link href="/documents" className="hover:text-ink">
          Документы
        </Link>{" "}
        /{" "}
        <Link href={`/documents?company=${doc.company_id}&type=${doc.doc_type}`} className="hover:text-ink">
          {doc.company_name} · {docTypeLabel(doc.doc_type, "plural")}
        </Link>
      </div>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {docTypeLabel(doc.doc_type)} №{doc.number || "—"} <StatusBadge status={doc.status} />
            {doc.source === "drive_import" && <Badge color="slate">Импорт из Drive</Badge>}
            {doc.status === "draft" ? <Badge color="gray">Черновик</Badge> : doc.source === "site" && doc.status !== "cancelled" ? <Badge color="blue">Готовый документ</Badge> : null}
            {doc.pending_changes && <Badge color="amber">Есть несохранённые в PDF изменения</Badge>}
            <PaymentBadge d={doc} />
          </span>
        }
        subtitle={`${fmtDate(doc.doc_date)} · ${doc.company_name} → ${doc.client_name || "—"}`}
        actions={
          <>
            {doc.status === "draft" && (
              <LinkButton href={`/documents/${id}/edit`} variant="primary">
                Продолжить черновик
              </LinkButton>
            )}
            {pdfUrl && (
              <LinkButton href={pdfUrl} variant="primary">
                Скачать PDF
              </LinkButton>
            )}
            {sourceUrl && <LinkButton href={sourceUrl}>Скачать {sourceExt}</LinkButton>}
            {doc.drive_web_link && (
              <LinkButton href={doc.drive_web_link} target="_blank">
                Открыть в Drive ↗
              </LinkButton>
            )}
          </>
        }
      />

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <QuickEdit doc={doc} canEdit={Boolean(caps["documents.edit"])} onChange={load} />
          {!pdfUrl && doc.source === "site" && doc.status !== "draft" && doc.source_file_id && (
            <Card title="PDF">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
                <span className="text-muted">PDF ещё не создан. Он делается через ваш Google Drive — подключите Google, если ещё не подключён.</span>
                <Button
                  size="sm"
                  variant="primary"
                  loading={busy === "pdf"}
                  onClick={async () => {
                    setBusy("pdf");
                    try {
                      await apiFetch(`/api/documents/${id}/pdf`, { method: "POST" });
                      toast.ok("PDF создан");
                      await load();
                    } catch (e) {
                      toast.err(e);
                    } finally {
                      setBusy("");
                    }
                  }}
                >
                  Создать PDF
                </Button>
              </div>
            </Card>
          )}
          {pdfInline && (
            <Card title="Просмотр" actions={<Button size="sm" variant="ghost" onClick={() => setShowPdf((v) => !v)}>{showPdf ? "Скрыть" : "Показать"}</Button>}>
              {showPdf && <iframe src={pdfInline} className="h-[70vh] w-full rounded-b-lg" title="PDF" />}
            </Card>
          )}
          {!!doc.data.items?.length && (
            <Card title="Позиции">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-surface text-left text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2">№</th>
                      <th className="px-3 py-2">Наименование</th>
                      <th className="px-3 py-2 text-right">Кол-во</th>
                      <th className="px-3 py-2">Ед.</th>
                      <th className="px-3 py-2 text-right">Цена</th>
                      <th className="px-3 py-2 text-right">Сумма</th>
                    </tr>
                  </thead>
                  <tbody>
                    {doc.data.items.map((it, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className="px-3 py-2">{i + 1}</td>
                        <td className="px-3 py-2">{it.name}</td>
                        <td className="px-3 py-2 text-right tabular">{it.quantity}</td>
                        <td className="px-3 py-2">{it.unit}</td>
                        <td className="px-3 py-2 text-right tabular">{fmtMoney(it.unit_price, false)}</td>
                        <td className="px-3 py-2 text-right tabular">{fmtMoney(Math.round(Number(it.quantity) * Number(it.unit_price) * 100) / 100, false)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          <Card title="История изменений">
            <ul className="divide-y divide-line text-sm">
              {doc.events.map((e) => (
                <li key={e.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-2">
                  <div>
                    <div>{EVENT_LABELS[e.action] || e.action}</div>
                    <div className="text-xs text-muted">
                      {e.action === "status" && `${statusLabel(e.details.from)} → ${statusLabel(e.details.to)}`}
                      {e.action === "revised" && `Версия ${e.details.version}: ${e.details.reason}`}
                      {e.action === "created" && `№${e.details.number}`}
                      {(e.action === "drive.uploaded" || e.action === "drive.conflict") && String(e.details.path || e.details.file || "")}
                      {e.action === "drive.error" && String(e.details.error || "")}
                      {e.action === "meta" && Object.keys(e.details).filter((k) => k === "title" || k === "note").map((k) => `${k === "title" ? "название" : "комментарий"}: «${String((e.details[k] as { from?: string })?.from ?? "")}» → «${String((e.details[k] as { to?: string })?.to ?? "")}»`).join("; ")}
                      {e.details.amount ? `${fmtMoney(String(e.details.amount))}` : ""}
                      {e.details.reason && e.action !== "revised" && e.action !== "status" ? ` · ${String(e.details.reason)}` : ""}
                      {e.action !== "meta" && typeof e.details.note === "string" && e.details.note ? ` · ${e.details.note}` : ""}
                    </div>
                  </div>
                  <div className="text-xs text-muted">
                    {fmtDateTime(e.at)}
                    {e.user_name ? ` · ${e.user_name}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          </Card>
          {doc.versions.length > 0 && (
            <Card title="Версии файлов">
              <ul className="divide-y divide-line text-sm">
                {doc.versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <span>
                      Версия {v.version} · {v.reason} <span className="text-xs text-muted">{fmtDateTime(v.created_at)}</span>
                    </span>
                    <span className="flex gap-2 text-xs">
                      {v.pdf_file_id && (
                        <a className="text-accent" href={`/api/files/${v.pdf_file_id}`}>
                          PDF
                        </a>
                      )}
                      <a className="text-accent" href={`/api/files/${v.source_file_id}`}>
                        Исходник
                      </a>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <aside className="space-y-4">
          <Card title="Карточка">
            <dl className="space-y-1.5 p-4 text-sm">
              <Item k="Название" v={doc.title} />
              <Item k="Номер" v={doc.number || "—"} />
              <Item k="Дата" v={fmtDate(doc.doc_date)} />
              <Item k="Компания" v={<Link className="text-accent" href={`/companies/${doc.company_id}`}>{doc.company_name}</Link>} />
              <Item k="Заказчик" v={doc.client_name || "—"} />
              {doc.client_bin && <Item k="ИИН/БИН" v={doc.client_bin} />}
              <Item k="Сумма" v={<b>{Number(doc.total) ? fmtMoney(doc.total) : "—"}</b>} />
              {Number(doc.vat_total) > 0 && <Item k="в т.ч. НДС" v={fmtMoney(doc.vat_total)} />}
              {["invoice", "avr"].includes(doc.doc_type) && doc.avr_status !== "na" && <Item k="АВР" v={AVR_LABELS[doc.avr_status]} />}
              {doc.template_name && <Item k="Шаблон" v={`${doc.template_name} (v${doc.template_version})`} />}
              {doc.basis_document_id && <Item k="Основание" v={<Link className="text-accent" href={`/documents/${doc.basis_document_id}`}>{doc.basis_title}</Link>} />}
              <Item k="Создан" v={fmtDateTime(doc.created_at)} />
              <Item k="Google Drive" v={<SyncBadge s={doc.sync_status} />} />
              {doc.last_synced_at && <Item k="Синхронизация" v={fmtDateTime(doc.last_synced_at)} />}
              {doc.registry_row && <Item k="Реестр" v={`строка ${doc.registry_row}`} />}
            </dl>
            {doc.sync_error && <p className="mx-4 mb-3 rounded bg-amber-50 p-2 text-xs text-amber-800">{doc.sync_error}</p>}
          </Card>

          <PaymentCard d={doc} payments={doc.payments || []} onChange={load} canEdit={Boolean(caps["documents.payments"])} />
          <MetaCard doc={doc} canEdit={Boolean(caps["documents.edit"])} onChange={load} />
          {doc.source === "site" && doc.status !== "draft" && (
            <Card title="Статус">
              <div className="flex flex-wrap gap-1.5 p-4">
                {STATUSES.filter((s) => s.id !== "draft" && !(doc.doc_type === "invoice" && s.id === "paid")).map((s) => (
                  <Button key={s.id} size="sm" variant={doc.status === s.id ? "primary" : "secondary"} disabled={busy === "status"} onClick={() => setStatus({ status: s.id })}>
                    {s.label}
                  </Button>
                ))}
                {doc.doc_type === "avr" && (
                  <Button size="sm" disabled={busy === "status"} onClick={() => setStatus({ avr_status: doc.avr_status === "signed" ? "created" : "signed" })}>
                    {doc.avr_status === "signed" ? "АВР не подписан" : "АВР подписан"}
                  </Button>
                )}
              </div>
            </Card>
          )}

          <Card title="Действия">
            <div className="flex flex-col gap-2 p-4">
              {doc.source === "site" && doc.status !== "draft" && (
                <LinkButton href={`/documents/${id}/edit`}>Полный редактор (новая версия)</LinkButton>
              )}
              <Button onClick={() => copy()} loading={busy === "copy"}>
                Создать копию
              </Button>
              {doc.doc_type === "invoice" && (
                <>
                  <Button onClick={() => copy("avr")} loading={busy === "copyavr"}>
                    Создать АВР на основании
                  </Button>
                  <Button onClick={() => copy("waybill")} loading={busy === "copywaybill"}>
                    Создать накладную на основании
                  </Button>
                </>
              )}
              {doc.doc_type === "offer" && (
                <Button onClick={() => copy("invoice")} loading={busy === "copyinvoice"}>
                  Выставить счёт по КП
                </Button>
              )}
              {["invoice", "avr", "waybill", "esf"].includes(doc.doc_type) && doc.source === "site" && (
                <Button onClick={() => act("esf", async () => setEsf(await apiFetch(`/api/documents/${id}/esf`)))} loading={busy === "esf"}>
                  Данные для ЭСФ
                </Button>
              )}
              {doc.source === "site" && doc.status !== "draft" && doc.sync_status !== "synced" && (
                <Button
                  variant="primary"
                  loading={busy === "drive"}
                  onClick={() =>
                    act("drive", async () => {
                      const r = await apiFetch<{ status: string; error?: string }>(`/api/documents/${id}/drive`, { method: "POST" });
                      if (r.status === "synced" || r.status === "conflict") toast.ok("Сохранено в Google Drive");
                      else toast.err(r.error || "Google Drive не подключён");
                      await load();
                    })
                  }
                >
                  Сохранить в Google Drive
                </Button>
              )}
              {doc.status === "draft" && (
                <Button
                  variant="danger"
                  onClick={() =>
                    confirmAction("Удалить черновик?") &&
                    act("del", async () => {
                      await apiFetch(`/api/documents/${id}`, { method: "DELETE" });
                      router.push("/documents");
                    })
                  }
                >
                  Удалить черновик
                </Button>
              )}
            </div>
          </Card>
          {doc.related.length > 0 && (
            <Card title="Связанные документы">
              <ul className="divide-y divide-line text-sm">
                {doc.related.map((r) => (
                  <li key={r.id} className="px-4 py-2">
                    <Link href={`/documents/${r.id}`} className="text-accent">
                      {r.title || `${docTypeLabel(r.doc_type)} №${r.number}`}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </aside>
      </div>
      <Modal open={Boolean(esf)} onClose={() => setEsf(null)} title="Подготовка данных для ИС ЭСФ" wide>
        {esf && (
          <div className="space-y-3 text-sm">
            <p className="rounded bg-amber-50 p-2 text-amber-900">{esf.notice}</p>
            {esf.problems.length > 0 ? (
              <ul className="list-disc pl-5 text-red-700">
                {esf.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : (
              <p className="text-green-700">Обязательные реквизиты заполнены.</p>
            )}
            <pre className="max-h-[50vh] overflow-auto rounded bg-surface p-3 text-xs">{JSON.stringify(esf.data, null, 2)}</pre>
            <Button
              onClick={() => {
                const blob = new Blob([JSON.stringify(esf.data, null, 2)], { type: "application/json" });
                const a = document.createElement("a");
                a.href = URL.createObjectURL(blob);
                a.download = `esf-data-${doc.number}.json`;
                a.click();
              }}
            >
              Скачать данные (JSON)
            </Button>
          </div>
        )}
      </Modal>
    </>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="shrink-0 text-muted">{k}</dt>
      <dd className="min-w-0 text-right break-words">{v}</dd>
    </div>
  );
}

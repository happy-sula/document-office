"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDate, fmtDateTime, fmtMoney } from "@/lib/client";
import { AVR_LABELS, PAYMENT_LABELS, STATUSES, docTypeLabel, statusLabel as effLabel } from "@/lib/doctypes";
import { PaymentsCard, askReason, type Payment } from "@/components/Finance";
import { useMe } from "@/components/Shell";
import { Badge, Button, Card, LinkButton, Modal, PageHeader, Spinner, confirmAction, useToast } from "@/components/ui";
import { StatusBadge, SyncBadge } from "@/components/Catalog";

const statusLabel = (v: unknown) => effLabel(String(v ?? "—"));
const RANK: Record<string, number> = { owner: 4, admin: 3, manager: 2, employee: 1 };
const ESF_LABELS: Record<string, string> = { prepared: "Подготовлен", submitted: "Выписан в ИС ЭСФ", delivered: "Доставлен", declined: "Отклонён", revoked: "Отозван", error: "Ошибка" };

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
  effective_status: string;
  paid_amount: string;
  due_date: string | null;
  manual_paid_reason: string | null;
  order_id: string | null;
  order_number: string | null;
  order_title: string | null;
  payments: Payment[];
  esf: { id: string; status: string; registration_number: string | null; error: string | null; created_at: string }[];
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
  "payment.add": "Зарегистрирован платёж",
  "payment.refund": "Возврат клиенту",
  "payment.cancel": "Платёж отменён",
  "payment.manual_confirm": "Оплата подтверждена вручную",
  "payment.manual_withdraw": "Ручное подтверждение оплаты снято",
  payment_status: "Пересчитан статус оплаты",
  "order.link": "Привязан к заказу",
  "order.unlink": "Отвязан от заказа",
  "esf.prepared": "Данные для ЭСФ зафиксированы",
  "esf.status": "Статус ЭСФ",
};

export default function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const toast = useToast();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [showPdf, setShowPdf] = useState(true);
  const [esf, setEsf] = useState<null | { notice: string; ready: boolean; problems: string[]; warnings?: string[]; data: unknown }>(null);
  const me = useMe();
  const isManager = (RANK[me?.user?.role || ""] || 0) >= 2;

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
            {docTypeLabel(doc.doc_type)} №{doc.number || "—"} <StatusBadge status={doc.effective_status || doc.status} />
            {doc.source === "drive_import" && <Badge color="slate">Импорт из Drive</Badge>}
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
                      {e.action === "status" && `${statusLabel(e.details.from)} → ${statusLabel(e.details.to)}${e.details.reason ? ` (${e.details.reason})` : ""}`}
                      {e.action.startsWith("payment.") && e.details.amount ? `${fmtMoney(String(e.details.amount))}` : ""}
                      {e.action === "payment_status" && `${PAYMENT_LABELS[String(e.details.from)] ?? e.details.from} → ${PAYMENT_LABELS[String(e.details.to)] ?? e.details.to}`}
                      {(e.action === "payment.manual_confirm" || e.action === "payment.cancel") && e.details.reason ? ` ${e.details.reason}` : ""}
                      {e.action === "esf.status" && `${ESF_LABELS[String(e.details.to)] ?? e.details.to}${e.details.registration_number ? ` · ${e.details.registration_number}` : ""}`}
                      {e.action === "revised" && `Версия ${e.details.version}: ${e.details.reason}`}
                      {e.action === "created" && `№${e.details.number}`}
                      {(e.action === "drive.uploaded" || e.action === "drive.conflict") && String(e.details.path || e.details.file || "")}
                      {e.action === "drive.error" && String(e.details.error || "")}
                      {e.details.note ? ` · ${e.details.note}` : ""}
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
              {doc.doc_type === "invoice" && <Item k="Оплата" v={PAYMENT_LABELS[doc.payment_status]} />}
              {doc.doc_type === "invoice" && <Item k="Получено" v={fmtMoney(doc.paid_amount)} />}
              {doc.doc_type === "invoice" && <Item k="Остаток" v={fmtMoney(Math.max(0, Number(doc.total) - Number(doc.paid_amount)))} />}
              {doc.due_date && <Item k="Срок оплаты" v={fmtDate(doc.due_date)} />}
              {doc.order_id && <Item k="Заказ" v={<Link className="text-accent" href={`/orders/${doc.order_id}`}>{doc.order_number} · {doc.order_title}</Link>} />}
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

          {doc.status !== "draft" && isManager && (
            <Card title="Статус">
              <div className="flex flex-wrap gap-1.5 p-4">
                {STATUSES.filter((s) => !["draft", "paid", ...(doc.doc_type === "invoice" ? [] : ["awaiting_payment"])].includes(s.id)).map((s) => (
                  <Button
                    key={s.id}
                    size="sm"
                    variant={doc.status === s.id ? "primary" : "secondary"}
                    disabled={busy === "status" || doc.status === s.id}
                    onClick={() => {
                      if (s.id === "cancelled") {
                        const reason = askReason("Причина отмены документа (номер сохранится за документом):");
                        if (reason) setStatus({ status: s.id, reason });
                      } else setStatus({ status: s.id });
                    }}
                  >
                    {s.label}
                  </Button>
                ))}
                {doc.doc_type === "invoice" && <p className="w-full text-xs text-muted">«Оплачен» ставится автоматически по зарегистрированным платежам.</p>}
                {doc.doc_type === "avr" && (
                  <Button size="sm" disabled={busy === "status"} onClick={() => setStatus({ avr_status: doc.avr_status === "signed" ? "created" : "signed" })}>
                    {doc.avr_status === "signed" ? "АВР не подписан" : "АВР подписан"}
                  </Button>
                )}
              </div>
            </Card>
          )}

          {doc.doc_type === "invoice" && doc.status !== "draft" && (
            <>
              <PaymentsCard
                payments={doc.payments}
                postUrl={`/api/documents/${id}/payments`}
                suggested={String(Math.max(0, Number(doc.total) - Number(doc.paid_amount)))}
                onChange={load}
                canEdit={isManager && doc.status !== "cancelled"}
              />
              {isManager && (
                <Card title="Ручное подтверждение оплаты">
                  <div className="space-y-2 p-4 text-sm">
                    {doc.manual_paid_reason ? (
                      <>
                        <p>
                          Подтверждено вручную: <i>{doc.manual_paid_reason}</i>
                        </p>
                        <Button size="sm" onClick={() => act("manual", async () => { await apiFetch(`/api/documents/${id}/payments`, { method: "PUT", json: { confirm: false } }); await load(); })}>
                          Снять подтверждение
                        </Button>
                      </>
                    ) : (
                      <>
                        <p className="text-xs text-muted">Только если деньги получены, но платёж нельзя зарегистрировать (например, оплата до начала учёта). Причина сохраняется в истории.</p>
                        <Button
                          size="sm"
                          onClick={() => {
                            const reason = askReason("Почему счёт считается оплаченным без регистрации платежа?");
                            if (reason) act("manual", async () => { await apiFetch(`/api/documents/${id}/payments`, { method: "PUT", json: { confirm: true, reason } }); toast.ok("Подтверждено"); await load(); });
                          }}
                        >
                          Подтвердить оплату вручную
                        </Button>
                      </>
                    )}
                  </div>
                </Card>
              )}
            </>
          )}
          {doc.esf?.length > 0 && (
            <Card title="ЭСФ">
              <ul className="divide-y divide-line text-sm">
                {doc.esf.map((r) => (
                  <li key={r.id} className="space-y-1 px-4 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <Badge color={r.status === "delivered" ? "green" : r.status === "error" || r.status === "declined" ? "red" : "blue"}>{ESF_LABELS[r.status] || r.status}</Badge>
                      <span className="text-xs text-muted">{fmtDateTime(r.created_at)}</span>
                    </div>
                    {r.registration_number && <div className="text-xs">Рег. номер: {r.registration_number}</div>}
                    {r.error && <div className="text-xs text-red-700">{r.error}</div>}
                    {isManager && !["revoked"].includes(r.status) && (
                      <div className="flex flex-wrap gap-1">
                        {r.status === "prepared" && (
                          <Button size="sm" onClick={() => { const n = askReason("Регистрационный номер ЭСФ из esf.gov.kz:"); if (n) act("esf", async () => { await apiFetch(`/api/documents/${id}/esf`, { method: "PATCH", json: { record_id: r.id, status: "submitted", registration_number: n } }); await load(); }); }}>
                            Выписан в ИС ЭСФ
                          </Button>
                        )}
                        {r.status === "submitted" && (
                          <Button size="sm" onClick={() => act("esf", async () => { await apiFetch(`/api/documents/${id}/esf`, { method: "PATCH", json: { record_id: r.id, status: "delivered" } }); await load(); })}>
                            Доставлен
                          </Button>
                        )}
                        {["prepared", "submitted"].includes(r.status) && (
                          <Button size="sm" variant="ghost" onClick={() => { const er = askReason("Текст ошибки / причина отклонения:"); if (er) act("esf", async () => { await apiFetch(`/api/documents/${id}/esf`, { method: "PATCH", json: { record_id: r.id, status: "error", error: er } }); await load(); }); }}>
                            Ошибка
                          </Button>
                        )}
                        {["submitted", "delivered"].includes(r.status) && (
                          <Button size="sm" variant="ghost" onClick={() => confirmAction("Отметить ЭСФ как отозванный?") && act("esf", async () => { await apiFetch(`/api/documents/${id}/esf`, { method: "PATCH", json: { record_id: r.id, status: "revoked" } }); await load(); })}>
                            Отозван
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Действия">
            <div className="flex flex-col gap-2 p-4">
              {doc.source === "site" && doc.status !== "draft" && (
                <LinkButton href={`/documents/${id}/edit`}>Изменить (новая версия)</LinkButton>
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
              {["invoice", "avr", "waybill", "esf"].includes(doc.doc_type) && doc.status !== "draft" && (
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
            {!!esf.warnings?.length && (
              <ul className="list-disc pl-5 text-amber-800">
                {esf.warnings.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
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
            {isManager && esf.ready && !doc.esf?.some((r) => !["revoked", "error", "declined"].includes(r.status)) && (
              <Button
                variant="primary"
                className="ml-2"
                onClick={() =>
                  act("esf", async () => {
                    await apiFetch(`/api/documents/${id}/esf`, { method: "POST" });
                    toast.ok("Данные зафиксированы. Оформите ЭСФ на esf.gov.kz и внесите регистрационный номер.");
                    setEsf(null);
                    await load();
                  })
                }
              >
                Зафиксировать для ЭСФ
              </Button>
            )}
            <a className="ml-2 text-accent" href="https://esf.gov.kz" target="_blank" rel="noopener noreferrer">
              Открыть ИС ЭСФ ↗
            </a>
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

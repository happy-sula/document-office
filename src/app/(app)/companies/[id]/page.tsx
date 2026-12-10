"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { docTypeLabel } from "@/lib/doctypes";
import { Catalog } from "@/components/Catalog";
import { CompanyForm, type CompanyData } from "@/components/CompanyForm";
import { Badge, Button, Card, Empty, Input, LinkButton, PageHeader, Select, Spinner, Tabs, useToast } from "@/components/ui";

const TABS = [
  { id: "all", label: "Все документы" },
  { id: "invoice", label: "Счета" },
  { id: "avr", label: "АВР" },
  { id: "waybill", label: "Накладные" },
  { id: "contract", label: "Договоры" },
  { id: "templates", label: "Шаблоны" },
  { id: "details", label: "Реквизиты" },
  { id: "numbering", label: "Нумерация" },
  { id: "drive", label: "Google Drive" },
];

export default function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [c, setC] = useState<CompanyData | null>(null);
  const [tab, setTab] = useState("all");
  const load = useCallback(() => apiFetch<CompanyData>(`/api/companies/${id}`).then(setC), [id]);
  useEffect(() => {
    load();
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t) setTab(t);
  }, [load]);
  if (!c) return <Spinner />;
  return (
    <>
      <div className="mb-2 text-sm text-muted">
        <Link href="/companies" className="hover:text-ink">
          Компании
        </Link>
      </div>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {c.logo_file_id ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/files/${c.logo_file_id}?inline=1`} alt="" className="h-9 w-9 rounded object-contain" />
            ) : null}
            {String(c.short_name)}
          </span>
        }
        subtitle={`${c.full_name} · ИИН/БИН ${c.bin || "—"}`}
        actions={
          <>
            <LinkButton href={`/create?company=${id}&type=invoice`} variant="primary">
              + Счёт
            </LinkButton>
            <LinkButton href={`/create?company=${id}&type=avr`}>+ АВР</LinkButton>
          </>
        }
      />
      <div className="mb-4">
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
      </div>
      {tab === "all" && <Catalog key="all" fixedCompanyId={id} compact />}
      {["invoice", "avr", "waybill", "contract"].includes(tab) && <Catalog key={tab} fixedCompanyId={id} fixedType={tab} compact />}
      {tab === "templates" && <CompanyTemplates companyId={id} />}
      {tab === "details" && (
        <div className="space-y-4">
          <LogoCard company={c} onChange={load} />
          <CompanyForm initial={c} onSaved={(n) => setC(n)} />
        </div>
      )}
      {tab === "numbering" && <Numbering companyId={id} />}
      {tab === "drive" && <CompanyDrive company={c} onChange={load} />}
    </>
  );
}

function LogoCard({ company, onChange }: { company: CompanyData; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Логотип">
      <div className="flex flex-wrap items-center gap-4 p-4">
        {company.logo_file_id ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/files/${company.logo_file_id}?inline=1`} alt="Логотип" className="h-16 w-16 rounded border border-line object-contain" />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded border border-dashed border-line text-xs text-muted">нет</div>
        )}
        <label className="cursor-pointer">
          <span className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface">{busy ? "Загрузка…" : "Загрузить PNG/JPEG"}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setBusy(true);
              const fd = new FormData();
              fd.append("file", f);
              try {
                await apiFetch(`/api/companies/${company.id}/logo`, { method: "POST", body: fd });
                toast.ok("Логотип обновлён");
                onChange();
              } catch (er) {
                toast.err(er);
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
        <p className="text-xs text-muted">Логотип используется в интерфейсе. В документах сохраняется оформление вашего шаблона (включая логотип/печать внутри файла).</p>
      </div>
    </Card>
  );
}

function CompanyTemplates({ companyId }: { companyId: string }) {
  const [list, setList] = useState<{ id: string; name: string; doc_type: string; format: string; company_id: string | null; is_default: boolean; documents_count: number }[] | null>(null);
  useEffect(() => {
    apiFetch<typeof list>(`/api/templates?company_id=${companyId}`).then(setList);
  }, [companyId]);
  if (!list) return <Spinner />;
  return (
    <Card title="Шаблоны компании" actions={<LinkButton size="sm" href={`/templates?upload=1&company=${companyId}`}>+ Загрузить</LinkButton>}>
      {!list.length ? (
        <Empty title="Шаблонов нет">Загрузите DOCX или XLSX — оформление файла сохранится полностью.</Empty>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {list.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
              <Link href={`/templates/${t.id}`} className="font-medium hover:text-accent">
                {t.name}
              </Link>
              <span className="flex items-center gap-1.5">
                <Badge>{docTypeLabel(t.doc_type)}</Badge>
                <Badge color="slate">{t.format.toUpperCase()}</Badge>
                {!t.company_id && <Badge color="amber">общий</Badge>}
                {t.is_default && <Badge color="green">по умолчанию</Badge>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

type Seq = { doc_type: string; prefix: string; suffix: string; pad_length: number; start_number: number; next_number: number; yearly_reset: boolean; shared_with: string | null; preview: string };

function Numbering({ companyId }: { companyId: string }) {
  const toast = useToast();
  const [rows, setRows] = useState<Seq[] | null>(null);
  const load = useCallback(() => apiFetch<Seq[]>(`/api/companies/${companyId}/sequences`).then(setRows), [companyId]);
  useEffect(() => {
    load();
  }, [load]);
  if (!rows) return <Spinner />;
  const upd = (i: number, k: keyof Seq, v: unknown) => setRows((r) => r!.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  return (
    <Card title="Нумерация по типам документов">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-surface text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2">Тип</th>
              <th className="px-3 py-2">Префикс</th>
              <th className="px-3 py-2">Следующий №</th>
              <th className="px-3 py-2">Суффикс</th>
              <th className="px-3 py-2">Нули</th>
              <th className="px-3 py-2">Сброс в новом году</th>
              <th className="px-3 py-2">Общий счётчик с</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((s, i) => (
              <tr key={s.doc_type} className="border-t border-line">
                <td className="px-3 py-2 font-medium">{docTypeLabel(s.doc_type)}</td>
                <td className="px-3 py-2">
                  <Input className="w-20" value={s.prefix} onChange={(e) => upd(i, "prefix", e.target.value)} />
                </td>
                <td className="px-3 py-2">
                  <Input className="w-24" type="number" min={1} value={s.next_number} onChange={(e) => upd(i, "next_number", Number(e.target.value))} />
                </td>
                <td className="px-3 py-2">
                  <Input className="w-20" value={s.suffix} onChange={(e) => upd(i, "suffix", e.target.value)} />
                </td>
                <td className="px-3 py-2">
                  <Input className="w-16" type="number" min={0} max={10} value={s.pad_length} onChange={(e) => upd(i, "pad_length", Number(e.target.value))} />
                </td>
                <td className="px-3 py-2 text-center">
                  <input type="checkbox" checked={s.yearly_reset} onChange={(e) => upd(i, "yearly_reset", e.target.checked)} />
                </td>
                <td className="px-3 py-2">
                  <Select className="w-36" value={s.shared_with || ""} onChange={(e) => upd(i, "shared_with", e.target.value || null)}>
                    <option value="">— свой —</option>
                    {rows.filter((r) => r.doc_type !== s.doc_type).map((r) => (
                      <option key={r.doc_type} value={r.doc_type}>
                        {docTypeLabel(r.doc_type, "short")}
                      </option>
                    ))}
                  </Select>
                </td>
                <td className="px-3 py-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await apiFetch(`/api/companies/${companyId}/sequences`, { method: "PUT", json: { ...s, start_number: Math.min(s.start_number, s.next_number) } });
                        toast.ok(`Нумерация «${docTypeLabel(s.doc_type)}» сохранена`);
                        load();
                      } catch (e) {
                        toast.err(e);
                      }
                    }}
                  >
                    Сохранить
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-4 py-3 text-xs text-muted">
        Номер резервируется атомарно в момент формирования документа и никогда не выдаётся повторно (в том числе у отменённых документов). Номер можно указать вручную — дубли запрещены.
        АВР, созданный «на основании» счёта, по умолчанию получает номер счёта.
      </p>
    </Card>
  );
}

function CompanyDrive({ company, onChange }: { company: CompanyData; onChange: () => void }) {
  const toast = useToast();
  const [folders, setFolders] = useState<{ id: string; name: string }[] | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState(String(company.drive_folder_id || ""));
  useEffect(() => {
    apiFetch<{ folders: { id: string; name: string }[] }>("/api/drive/roots?companies=1")
      .then((r) => setFolders(r.folders))
      .catch((e) => setErr(e.message));
  }, []);
  return (
    <Card title="Папка компании в Google Drive">
      <div className="space-y-3 p-4 text-sm">
        <p>
          Текущая папка: <b>{String(company.drive_folder_name || "не выбрана")}</b>
        </p>
        {err ? (
          <p className="text-muted">
            {err}. <Link className="text-accent" href="/drive">Подключить Google Drive</Link>
          </p>
        ) : !folders ? (
          <Spinner />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Select className="max-w-md" value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">— не выбрана —</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
            <Button
              variant="primary"
              onClick={async () => {
                try {
                  await apiFetch("/api/drive/map", { method: "POST", json: { company_id: company.id, folder_id: sel || null } });
                  toast.ok("Папка сохранена");
                  onChange();
                } catch (e) {
                  toast.err(e);
                }
              }}
            >
              Сохранить
            </Button>
          </div>
        )}
        <p className="text-xs text-muted">Список — папки из корневой папки документооборота. Структура размещения файлов настраивается во вкладке «Реквизиты».</p>
      </div>
    </Card>
  );
}

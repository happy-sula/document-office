"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { DOC_TYPES, docTypeLabel } from "@/lib/doctypes";
import { MAIN_DOC_TYPES } from "@/lib/docSchemas";

const matchTab = (docType: string, tab: string) => !tab || (tab === "__other" ? !(MAIN_DOC_TYPES as readonly string[]).includes(docType) : docType === tab);
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, Spinner, useToast } from "@/components/ui";

type T = { id: string; name: string; doc_type: string; format: string; company_id: string | null; company_name: string | null; is_default: boolean; current_version: number; documents_count: number; updated_at: string; source_drive_file_id: string | null };
type Co = { id: string; short_name: string };
type DriveFile = { id: string; name: string; mime: string; link: string };

export default function TemplatesPage() {
  const router = useRouter();
  const toast = useToast();
  const [list, setList] = useState<T[] | null>(null);
  const [companies, setCompanies] = useState<Co[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", doc_type: "invoice", company_id: "", is_default: true });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveFile[] | null>(null);
  const [driveErr, setDriveErr] = useState("");
  const [imp, setImp] = useState<DriveFile | null>(null);
  const [typeTab, setTypeTab] = useState("");

  const load = useCallback(() => apiFetch<T[]>("/api/templates").then(setList), []);
  useEffect(() => {
    load();
    apiFetch<Co[]>("/api/companies").then(setCompanies);
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("type")) {
      setTypeTab(sp.get("type")!);
      setForm((f) => ({ ...f, doc_type: sp.get("type")! }));
    }
    if (sp.get("upload")) {
      setOpen(true);
      setForm((f) => ({ ...f, company_id: sp.get("company") || "" }));
    }
  }, [load]);

  async function upload() {
    if (!file) return toast.err("Выберите файл");
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("name", form.name || file.name.replace(/\.[^.]+$/, ""));
    fd.append("doc_type", form.doc_type);
    if (form.company_id) fd.append("company_id", form.company_id);
    fd.append("is_default", String(form.is_default));
    try {
      const t = await apiFetch<{ id: string }>("/api/templates", { method: "POST", body: fd });
      toast.ok("Шаблон загружен. Проверьте найденные поля.");
      router.push(`/templates/${t.id}`);
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy(false);
    }
  }

  async function openDrive() {
    setDriveOpen(true);
    setDriveErr("");
    try {
      const r = await apiFetch<{ files: DriveFile[] }>("/api/drive/search?live=1&q=" + encodeURIComponent("ШАБЛОН"));
      setDriveFiles(r.files.filter((f) => !f.mime.includes("folder")));
    } catch (e) {
      setDriveErr((e as Error).message);
    }
  }

  const guessType = (name: string) => (/авр|акт/i.test(name) ? "avr" : /сч[её]т/i.test(name) ? "invoice" : /накладн/i.test(name) ? "waybill" : /договор/i.test(name) ? "contract" : /кп|предложен/i.test(name) ? "offer" : "other");
  const guessCompany = (name: string) => companies.find((c) => name.toLowerCase().includes(c.short_name.toLowerCase().replace(/^ип\s*/, "").slice(0, 5)))?.id || "";

  return (
    <>
      <PageHeader
        title="Шаблоны"
        subtitle="Ваши DOCX/XLSX: оформление сохраняется полностью, сайт только подставляет значения"
        actions={
          <>
            <Button onClick={openDrive}>Импорт из Google Drive</Button>
            <Button variant="primary" onClick={() => setOpen(true)}>
              + Загрузить шаблон
            </Button>
          </>
        }
      />
      <div className="mb-3 flex flex-wrap gap-1">
        {[{ id: "", label: "Все" }, ...MAIN_DOC_TYPES.map((id) => ({ id, label: docTypeLabel(id, "plural") })), { id: "__other", label: "Другие" }].map((tab) => (
          <button
            key={tab.id}
            className={`rounded-md border px-3 py-1.5 text-sm ${typeTab === tab.id ? "border-accent bg-accent text-white" : "border-line hover:bg-surface"}`}
            onClick={() => {
              setTypeTab(tab.id);
              if (tab.id && tab.id !== "__other") setForm((f) => ({ ...f, doc_type: tab.id }));
              const u = new URL(window.location.href);
              if (tab.id) u.searchParams.set("type", tab.id);
              else u.searchParams.delete("type");
              window.history.replaceState(null, "", u.toString());
            }}
          >
            {tab.label}
            {list && <span className="ml-1 opacity-70">{list.filter((t) => matchTab(t.doc_type, tab.id)).length}</span>}
          </button>
        ))}
      </div>
      <Card>
        {!list ? (
          <div className="p-6">
            <Spinner />
          </div>
        ) : !list.filter((t) => matchTab(t.doc_type, typeTab)).length ? (
          <Empty title="Шаблонов пока нет">Загрузите файл или импортируйте «ШАБЛОН …» из Google Drive.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-surface text-left text-xs text-muted">
                <tr>
                  <th className="px-3 py-2">Название</th>
                  <th className="px-3 py-2">Тип</th>
                  <th className="px-3 py-2">Компания</th>
                  <th className="px-3 py-2">Формат</th>
                  <th className="px-3 py-2">Версия</th>
                  <th className="hidden px-3 py-2 sm:table-cell">Документов</th>
                  <th className="hidden px-3 py-2 md:table-cell">Изменён</th>
                </tr>
              </thead>
              <tbody>
                {list.filter((t) => matchTab(t.doc_type, typeTab)).map((t) => (
                  <tr key={t.id} className="border-t border-line hover:bg-surface/60">
                    <td className="px-3 py-2">
                      <Link href={`/templates/${t.id}`} className="font-medium hover:text-accent">
                        {t.name}
                      </Link>
                      {t.is_default && <Badge color="green">по умолчанию</Badge>}
                    </td>
                    <td className="px-3 py-2">{docTypeLabel(t.doc_type)}</td>
                    <td className="px-3 py-2">{t.company_name || <span className="text-muted">общий</span>}</td>
                    <td className="px-3 py-2">
                      <Badge color="slate">{t.format.toUpperCase()}</Badge>
                    </td>
                    <td className="px-3 py-2">v{t.current_version}</td>
                    <td className="hidden px-3 py-2 sm:table-cell">{t.documents_count}</td>
                    <td className="hidden px-3 py-2 text-muted md:table-cell">{fmtDateTime(t.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Загрузка шаблона">
        <div className="space-y-3">
          <Field label="Файл" hint="DOCX, XLSX, DOC/XLS (будут сконвертированы), PDF — только как образец">
            <Input type="file" accept=".docx,.xlsx,.xlsm,.doc,.xls,.pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} className="pt-1.5" />
          </Field>
          <Field label="Название">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={file?.name.replace(/\.[^.]+$/, "")} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Тип документа">
              <Select value={form.doc_type} onChange={(e) => setForm({ ...form, doc_type: e.target.value })}>
                {DOC_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Компания">
              <Select value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value })}>
                <option value="">Общий для всех</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.short_name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} /> Использовать по умолчанию
          </label>
          <div className="flex justify-end">
            <Button variant="primary" onClick={upload} loading={busy}>
              Загрузить и найти поля
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={driveOpen} onClose={() => setDriveOpen(false)} title="Импорт шаблонов из Google Drive" wide>
        {driveErr ? (
          <p className="text-sm text-muted">
            {driveErr}. <Link className="text-accent" href="/drive">Подключить Google Drive</Link>
          </p>
        ) : !driveFiles ? (
          <Spinner />
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-muted">Найдены файлы со словом «ШАБЛОН». Google Таблицы/Документы будут экспортированы в XLSX/DOCX; оригинал в Drive не изменится.</p>
            <ul className="divide-y divide-line rounded border border-line text-sm">
              {driveFiles.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="truncate">{f.name}</span>
                  <Button size="sm" onClick={() => setImp(f)}>
                    Импортировать
                  </Button>
                </li>
              ))}
              {!driveFiles.length && <li className="px-3 py-2 text-muted">Ничего не найдено</li>}
            </ul>
          </div>
        )}
      </Modal>
      {imp && (
        <ImportDialog
          file={imp}
          companies={companies}
          defaults={{ doc_type: guessType(imp.name), company_id: guessCompany(imp.name) }}
          onClose={() => setImp(null)}
          onDone={(id) => router.push(`/templates/${id}`)}
        />
      )}
    </>
  );
}

function ImportDialog({ file, companies, defaults, onClose, onDone }: { file: DriveFile; companies: Co[]; defaults: { doc_type: string; company_id: string }; onClose: () => void; onDone: (id: string) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: file.name.replace(/^ШАБЛОН\s*/i, "").replace(/\.[^.]+$/, ""), ...defaults });
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title="Импорт шаблона">
      <div className="space-y-3">
        <Field label="Название">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Тип">
          <Select value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>
            {DOC_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Компания">
          <Select value={f.company_id} onChange={(e) => setF({ ...f, company_id: e.target.value })}>
            <option value="">Общий</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.short_name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex justify-end">
          <Button
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await apiFetch<{ id: string }>("/api/drive/import-template", { method: "POST", json: { file_id: file.id, name: f.name, doc_type: f.doc_type, company_id: f.company_id || null } });
                toast.ok("Шаблон импортирован");
                onDone(r.id);
              } catch (e) {
                toast.err(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Импортировать
          </Button>
        </div>
      </div>
    </Modal>
  );
}

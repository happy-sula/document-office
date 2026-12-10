"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { Badge, Button, Card, Empty, Input, PageHeader, Select, Spinner, confirmAction, useToast } from "@/components/ui";

type Reg = { spreadsheetId: string; sheet: string; headers: string[]; rows: string[][] } | { connected: false };
type Status = { status: string; root: { id: string; name: string } | null; registry: { id: string; sheet: string } | null };

export default function RegistryPage() {
  const toast = useToast();
  const [st, setSt] = useState<Status | null>(null);
  const [reg, setReg] = useState<Reg | null>(null);
  const [err, setErr] = useState("");
  const [cands, setCands] = useState<{ id: string; name: string; link: string }[] | null>(null);
  const [pick, setPick] = useState<{ id: string; sheets: { title: string; headers: string[] }[] } | null>(null);
  const [sheet, setSheet] = useState("");
  const [q, setQ] = useState("Реестр");
  const [busy, setBusy] = useState("");
  const [filter, setFilter] = useState("");

  const load = useCallback(async () => {
    const s = await apiFetch<Status>("/api/drive/status");
    setSt(s);
    if (s.status !== "connected") return;
    try {
      setReg(await apiFetch<Reg>("/api/registry"));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  if (!st) return <Spinner />;
  if (st.status !== "connected")
    return (
      <>
        <PageHeader title="Реестр документов" />
        <Card>
          <Empty title="Google Drive не подключён">
            <Link className="text-accent" href="/drive">Подключите Google Drive</Link>, чтобы связать реестр Google Sheets.
          </Empty>
        </Card>
      </>
    );

  const connected = reg && "headers" in reg;
  const rows = connected ? (reg as Exclude<Reg, { connected: false }>).rows.filter((r) => !filter || r.join(" ").toLowerCase().includes(filter.toLowerCase())) : [];

  return (
    <>
      <PageHeader
        title="Реестр документов"
        subtitle="Google Таблица: каждая созданная на сайте запись добавляется автоматически, статусы обновляются, дубли исключены по ID документа"
        actions={
          connected && (
            <>
              <a className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface" href={`https://docs.google.com/spreadsheets/d/${st.registry!.id}`} target="_blank" rel="noopener noreferrer">
                Открыть таблицу ↗
              </a>
              <Button
                loading={busy === "sync"}
                onClick={async () => {
                  setBusy("sync");
                  try {
                    const r = await apiFetch<{ synced: number; errors: string[] }>("/api/registry/sync", { method: "POST" });
                    toast.ok(`Сверено записей: ${r.synced}${r.errors.length ? `, ошибок ${r.errors.length}` : ""}`);
                    load();
                  } catch (e) {
                    toast.err(e);
                  } finally {
                    setBusy("");
                  }
                }}
              >
                Сверить все документы
              </Button>
            </>
          )
        }
      />
      {err && <p className="mb-3 text-sm text-red-600">{err}</p>}

      {!connected && (
        <Card title="Подключение реестра">
          <div className="space-y-3 p-4 text-sm">
            <p className="text-muted">Файл «Реестр документов» в вашем Drive не найден автоматически. Выберите существующую таблицу или создайте новую — только по вашему подтверждению.</p>
            <div className="flex gap-2">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Название таблицы" />
              <Button onClick={async () => { try { setCands(await apiFetch(`/api/registry/inspect?q=${encodeURIComponent(q)}`)); } catch (e) { toast.err(e); } }}>Найти</Button>
            </div>
            {cands && (
              <ul className="space-y-1">
                {cands.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 rounded border border-line px-2 py-1.5">
                    <span className="truncate">📗 {c.name}</span>
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          const r = await apiFetch<{ sheets: { title: string; headers: string[] }[] }>(`/api/registry/inspect?id=${c.id}`);
                          setPick({ id: c.id, sheets: r.sheets });
                          setSheet(r.sheets[0]?.title || "");
                        } catch (e) {
                          toast.err(e);
                        }
                      }}
                    >
                      Выбрать
                    </Button>
                  </li>
                ))}
                {!cands.length && <li className="text-muted">Не найдено</li>}
              </ul>
            )}
            {pick && (
              <div className="space-y-2 rounded-md bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  Лист:
                  <Select className="w-60" value={sheet} onChange={(e) => setSheet(e.target.value)}>
                    {pick.sheets.map((s) => (
                      <option key={s.title}>{s.title}</option>
                    ))}
                  </Select>
                </div>
                <p className="text-xs text-muted">
                  Заголовки: {pick.sheets.find((s) => s.title === sheet)?.headers.join(" | ") || "лист пустой — будут записаны заголовки"}. Недостающие колонки (в т.ч. «ID документа») будут добавлены справа; существующие данные не изменяются.
                </p>
                <Button
                  variant="primary"
                  loading={busy === "connect"}
                  onClick={async () => {
                    setBusy("connect");
                    try {
                      const r = await apiFetch<{ added: string[] }>("/api/registry", { method: "POST", json: { spreadsheet_id: pick.id, sheet } });
                      toast.ok(`Реестр подключён${r.added.length ? `, добавлены колонки: ${r.added.join(", ")}` : ""}`);
                      load();
                    } catch (e) {
                      toast.err(e);
                    } finally {
                      setBusy("");
                    }
                  }}
                >
                  Подключить этот лист
                </Button>
              </div>
            )}
            {st.root && (
              <div className="border-t border-line pt-3">
                <Button
                  loading={busy === "create"}
                  onClick={async () => {
                    if (!confirmAction(`Создать новую Google Таблицу «Реестр документов» в папке «${st.root!.name}»?`)) return;
                    setBusy("create");
                    try {
                      await apiFetch("/api/registry/create", { method: "POST", json: { folder_id: st.root!.id, confirm: true } });
                      toast.ok("Реестр создан и подключён");
                      load();
                    } catch (e) {
                      toast.err(e);
                    } finally {
                      setBusy("");
                    }
                  }}
                >
                  Создать «Реестр документов» в «{st.root.name}»
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}

      {connected && (
        <Card title={<span>Лист «{st.registry!.sheet}» <Badge color="green">подключён</Badge></span>} actions={<Input className="w-56" placeholder="Фильтр" value={filter} onChange={(e) => setFilter(e.target.value)} />}>
          {!rows.length ? (
            <Empty title="Записей нет">Записи появятся после формирования документов.</Empty>
          ) : (
            <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
                  <tr>
                    {(reg as Exclude<Reg, { connected: false }>).headers.map((h, i) => (
                      <th key={i} className="whitespace-nowrap px-3 py-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t border-line">
                      {(reg as Exclude<Reg, { connected: false }>).headers.map((_, j) => (
                        <td key={j} className="max-w-[240px] truncate px-3 py-1.5">
                          {/^https?:\/\//.test(r[j] || "") ? (
                            <a className="text-accent" href={r[j]} target="_blank" rel="noopener noreferrer">
                              открыть
                            </a>
                          ) : (
                            r[j]
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}

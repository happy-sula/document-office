"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { Badge, Button, Card, Empty, Input, PageHeader, Select, Spinner, confirmAction, useToast } from "@/components/ui";

type Status = {
  status: string;
  configured: boolean;
  email: string | null;
  root: { id: string; name: string } | null;
  registry: { id: string; sheet: string } | null;
  lastSync: string | null;
  lastResult: { folders: number; files: number; imported: number; linked: number; updated: number; removed: number; amounts: number; autoMapped: string[]; errors: string[] } | null;
  lastError: string | null;
  redirectUri: string;
  live: { status: string; email?: string; error?: string } | null;
};
type F = { id: string; name: string; mime: string; size?: string; modified?: string; link?: string; document_id?: string | null; path?: string; company?: string };

const isFolder = (f: F) => f.mime === "application/vnd.google-apps.folder";
const icon = (f: F) => (isFolder(f) ? "📁" : f.mime.includes("pdf") ? "📕" : f.mime.includes("sheet") || /\.xls/.test(f.name) ? "📗" : f.mime.includes("document") || /\.doc/.test(f.name) ? "📘" : "📄");

export default function DrivePage() {
  const toast = useToast();
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState("");
  const [flash, setFlash] = useState<{ ok?: boolean; error?: string }>({});

  const load = useCallback((check = false) => apiFetch<Status>(`/api/drive/status${check ? "?check=1" : ""}`).then(setS), []);
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    if (sp.get("connected")) setFlash({ ok: true });
    if (sp.get("error")) setFlash({ error: sp.get("error")! });
    if (sp.size) window.history.replaceState(null, "", "/drive");
    load(true);
  }, [load]);

  if (!s) return <Spinner />;
  const connected = s.status === "connected";

  async function sync() {
    setBusy("sync");
    try {
      const r = await apiFetch<Status["lastResult"]>("/api/drive/sync", { method: "POST" });
      toast.ok(`Синхронизация: файлов ${r!.files}, новых документов ${r!.imported}, обновлено ${r!.updated}`);
      load();
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader title="Google Drive" subtitle="Постоянный архив оригиналов: сайт находит вашу структуру папок и сохраняет новые документы в неё" />
      {flash.ok && <p className="mb-3 rounded-md bg-green-50 p-3 text-sm text-green-800">Google Drive подключён.</p>}
      {flash.error && <p className="mb-3 rounded-md bg-red-50 p-3 text-sm text-red-800">Подключение не выполнено: {flash.error}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Подключение">
          <div className="space-y-3 p-4 text-sm">
            {!s.configured ? (
              <SetupHelp redirectUri={s.redirectUri} />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge color={connected ? "green" : s.status === "revoked" || s.status === "error" ? "red" : "gray"}>
                    {connected ? "Подключён" : s.status === "revoked" ? "Доступ отозван" : s.status === "error" ? "Ошибка" : "Не подключён"}
                  </Badge>
                  {s.email && <span className="text-muted">{s.email}</span>}
                </div>
                {s.live?.error && <p className="text-xs text-red-700">{s.live.error}</p>}
                <div className="flex flex-wrap gap-2">
                  <a href="/api/google/connect" className="inline-flex h-9 items-center rounded-md bg-accent px-3.5 text-sm font-medium text-white hover:bg-[#2649b0]">
                    {connected ? "Переподключить" : "Подключить Google Drive"}
                  </a>
                  {connected && (
                    <>
                      <Button onClick={() => load(true)}>Проверить</Button>
                      <Button
                        variant="danger"
                        onClick={async () => {
                          if (!confirmAction("Отключить Google Drive? Файлы в Drive не будут затронуты.")) return;
                          await apiFetch("/api/drive/disconnect", { method: "POST" });
                          load();
                        }}
                      >
                        Отключить
                      </Button>
                    </>
                  )}
                </div>
                <p className="text-xs text-muted">
                  Вход через официальный Google OAuth 2.0 — пароль Google сайт не видит. Запрашивается доступ к Google Drive (нужен, чтобы найти уже существующие папки и файлы и
                  сохранять документы в них; Google Таблица реестра работает через тот же доступ). Токены хранятся на сервере в зашифрованном виде.
                </p>
              </>
            )}
          </div>
        </Card>

        {connected && (
          <Card title="Корневая папка документооборота">
            <RootPicker current={s.root} onChange={() => load()} />
          </Card>
        )}
      </div>

      {connected && s.root && (
        <div className="mt-4 space-y-4">
          <Card title="Компании ↔ папки">
            <CompanyMapping onChange={() => load()} />
          </Card>
          <Card
            title="Синхронизация каталога"
            actions={
              <Button variant="primary" onClick={sync} loading={busy === "sync"}>
                Синхронизировать сейчас
              </Button>
            }
          >
            <div className="p-4 text-sm">
              {s.lastSync ? (
                <div className="space-y-1">
                  <div>Последняя: {fmtDateTime(s.lastSync)}</div>
                  {s.lastResult && (
                    <div className="text-muted">
                      Папок {s.lastResult.folders}, файлов {s.lastResult.files}; новых документов {s.lastResult.imported}, обновлено {s.lastResult.updated}, связано {s.lastResult.linked}, исчезло из Drive{" "}
                      {s.lastResult.removed}, распознано сумм {s.lastResult.amounts}.
                      {s.lastResult.autoMapped?.length ? ` Сопоставлены: ${s.lastResult.autoMapped.join(", ")}.` : ""}
                    </div>
                  )}
                  {!!s.lastResult?.errors?.length && (
                    <details className="text-xs text-red-700">
                      <summary>Ошибки: {s.lastResult.errors.length}</summary>
                      <ul className="list-disc pl-5">
                        {s.lastResult.errors.slice(0, 30).map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              ) : (
                <p className="text-muted">Ещё не выполнялась. Синхронизация только читает Drive: индексирует файлы и добавляет их в каталог без дублей. Ничего не перемещает и не удаляет.</p>
              )}
            </div>
          </Card>
          <Browser rootId={s.root.id} />
        </div>
      )}
    </>
  );
}

function SetupHelp({ redirectUri }: { redirectUri: string }) {
  return (
    <div className="space-y-2">
      <Badge color="amber">Google OAuth не настроен на сервере</Badge>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>
          Откройте{" "}
          <a className="text-accent" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">
            Google Cloud Console → Credentials
          </a>
          , создайте проект.
        </li>
        <li>Включите Google Drive API и Google Sheets API (APIs &amp; Services → Library).</li>
        <li>OAuth consent screen: тип External, добавьте свой Gmail в Test users (или опубликуйте приложение).</li>
        <li>
          Create credentials → OAuth client ID → Web application. Authorized redirect URI:
          <code className="mt-1 block break-all rounded bg-surface px-2 py-1 text-xs">{redirectUri}</code>
        </li>
        <li>Client ID и Client Secret укажите в переменных окружения сервера GOOGLE_CLIENT_ID и GOOGLE_CLIENT_SECRET (не в чате и не в коде) и перезапустите сайт.</li>
      </ol>
    </div>
  );
}

function RootPicker({ current, onChange }: { current: { id: string; name: string } | null; onChange: () => void }) {
  const toast = useToast();
  const [cands, setCands] = useState<{ id: string; name: string; link: string }[] | null>(null);
  const [manual, setManual] = useState("");
  useEffect(() => {
    apiFetch<typeof cands>("/api/drive/roots").then(setCands).catch(() => setCands([]));
  }, []);
  const choose = async (id: string) => {
    try {
      await apiFetch("/api/drive/roots", { method: "POST", json: { folderId: id } });
      toast.ok("Корневая папка выбрана");
      onChange();
    } catch (e) {
      toast.err(e);
    }
  };
  return (
    <div className="space-y-3 p-4 text-sm">
      <div>
        Текущая: <b>{current?.name || "не выбрана"}</b>
      </div>
      {!cands ? (
        <Spinner />
      ) : (
        <ul className="space-y-1">
          {cands.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 rounded border border-line px-2 py-1.5">
              <span>📁 {c.name}</span>
              {current?.id === c.id ? <Badge color="green">выбрана</Badge> : <Button size="sm" onClick={() => choose(c.id)}>Выбрать</Button>}
            </li>
          ))}
          {!cands.length && <li className="text-muted">Папки «Доки доки» / «Документооборот» не найдены — укажите ссылку на папку.</li>}
        </ul>
      )}
      <div className="flex gap-2">
        <Input placeholder="Ссылка на папку Drive или её ID" value={manual} onChange={(e) => setManual(e.target.value)} />
        <Button onClick={() => choose((/folders\/([\w-]+)/.exec(manual)?.[1] || manual).trim())} disabled={!manual}>
          Указать
        </Button>
      </div>
    </div>
  );
}

function CompanyMapping({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<{ folders: { id: string; name: string }[]; suggestions: { company_id: string; company: string; current: string | null; suggested: { id: string; name: string } | null }[] } | null>(null);
  const [sel, setSel] = useState<Record<string, string>>({});
  const load = useCallback(
    () =>
      apiFetch<typeof d>("/api/drive/roots?companies=1").then((r) => {
        setD(r);
        setSel(Object.fromEntries(r!.suggestions.map((s) => [s.company_id, s.current || s.suggested?.id || ""])));
      }),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  if (!d) return <div className="p-4"><Spinner /></div>;
  if (!d.suggestions.length)
    return (
      <Empty title="Нет компаний">
        <Link className="text-accent" href="/companies/new">Добавьте компании</Link>, затем сопоставьте их с папками.
      </Empty>
    );
  return (
    <div className="divide-y divide-line text-sm">
      {d.suggestions.map((s) => (
        <div key={s.company_id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <span className="w-40 font-medium">{s.company}</span>
          <Select className="max-w-xs flex-1" value={sel[s.company_id] || ""} onChange={(e) => setSel({ ...sel, [s.company_id]: e.target.value })}>
            <option value="">— не выбрана —</option>
            {d.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
          {!s.current && s.suggested && <Badge color="blue">предложено по названию</Badge>}
          {s.current && s.current === sel[s.company_id] ? (
            <Badge color="green">сохранено</Badge>
          ) : (
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                try {
                  await apiFetch("/api/drive/map", { method: "POST", json: { company_id: s.company_id, folder_id: sel[s.company_id] || null } });
                  toast.ok("Сохранено");
                  load();
                  onChange();
                } catch (e) {
                  toast.err(e);
                }
              }}
            >
              Сохранить
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

function Browser({ rootId }: { rootId: string }) {
  const toast = useToast();
  const [stack, setStack] = useState<{ id: string; name: string }[]>([]);
  const [files, setFiles] = useState<F[] | null>(null);
  const [q, setQ] = useState("");
  const [live, setLive] = useState(false);
  const [results, setResults] = useState<F[] | null>(null);
  const [uploading, setUploading] = useState(false);
  const cur = stack[stack.length - 1]?.id || rootId;

  const load = useCallback(async () => {
    setFiles(null);
    try {
      const r = await apiFetch<{ folder: { id: string; name: string }; files: F[] }>(`/api/drive/browse?folder=${cur}`);
      if (!stack.length) setStack([{ id: r.folder.id, name: r.folder.name }]);
      setFiles(r.files);
    } catch (e) {
      toast.err(e);
      setFiles([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur]);
  useEffect(() => {
    load();
  }, [load]);

  async function search() {
    if (!q.trim()) return setResults(null);
    try {
      const r = await apiFetch<{ files: F[] }>(`/api/drive/search?q=${encodeURIComponent(q)}${live ? "&live=1" : ""}`);
      setResults(r.files);
    } catch (e) {
      toast.err(e);
    }
  }

  const list = results ?? files;
  return (
    <Card
      title="Файлы"
      actions={
        <label className="cursor-pointer">
          <span className="inline-flex h-7 items-center rounded-md border border-line px-2.5 text-[13px] hover:bg-surface">{uploading ? "Загрузка…" : "Загрузить сюда"}</span>
          <input
            type="file"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setUploading(true);
              const fd = new FormData();
              fd.append("file", f);
              fd.append("folder_id", cur);
              try {
                const r = await apiFetch<{ name: string }>("/api/drive/upload", { method: "POST", body: fd });
                toast.ok(`Загружено: ${r.name}`);
                load();
              } catch (er) {
                toast.err(er);
              } finally {
                setUploading(false);
              }
            }}
          />
        </label>
      }
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <form
          className="flex flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <Input placeholder="Поиск по названию, номеру, компании…" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="flex items-center gap-1 whitespace-nowrap text-xs text-muted">
            <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> весь Drive
          </label>
          <Button type="submit">Найти</Button>
          {results && (
            <Button variant="ghost" onClick={() => { setResults(null); setQ(""); }}>
              ✕
            </Button>
          )}
        </form>
      </div>
      {!results && (
        <div className="flex flex-wrap items-center gap-1 px-4 py-2 text-xs">
          {stack.map((s, i) => (
            <span key={s.id}>
              {i > 0 && <span className="text-muted"> / </span>}
              <button className="hover:text-accent" onClick={() => setStack(stack.slice(0, i + 1))}>
                {s.name}
              </button>
            </span>
          ))}
        </div>
      )}
      {!list ? (
        <div className="p-4">
          <Spinner />
        </div>
      ) : !list.length ? (
        <Empty title="Пусто" />
      ) : (
        <ul className="divide-y divide-line text-sm">
          {list.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 px-4 py-2 hover:bg-surface/60">
              {isFolder(f) ? (
                <button className="flex min-w-0 items-center gap-2 text-left" onClick={() => { setResults(null); setStack([...stack, { id: f.id, name: f.name }]); }}>
                  <span>{icon(f)}</span>
                  <span className="truncate font-medium">{f.name}</span>
                </button>
              ) : (
                <span className="flex min-w-0 items-center gap-2">
                  <span>{icon(f)}</span>
                  <span className="min-w-0">
                    <span className="block truncate">{f.name}</span>
                    {f.path && <span className="block truncate text-xs text-muted">{f.path}</span>}
                  </span>
                </span>
              )}
              <span className="flex shrink-0 items-center gap-2 text-xs">
                {f.modified && <span className="hidden text-muted sm:inline">{fmtDateTime(f.modified)}</span>}
                {f.document_id && (
                  <Link className="text-accent" href={`/documents/${f.document_id}`}>
                    в каталоге
                  </Link>
                )}
                {!isFolder(f) && (
                  <>
                    <a className="text-muted hover:text-ink" href={`/api/drive/file/${f.id}?pdf=${f.mime.includes("pdf") ? 0 : 1}&inline=1`} target="_blank" rel="noopener noreferrer">
                      PDF
                    </a>
                    <a className="text-muted hover:text-ink" href={`/api/drive/file/${f.id}`}>
                      Скачать
                    </a>
                  </>
                )}
                {f.link && (
                  <a className="text-muted hover:text-ink" href={f.link} target="_blank" rel="noopener noreferrer">
                    Drive ↗
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

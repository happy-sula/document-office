"use client";

import { useEffect, useState } from "react";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { useMe } from "@/components/Shell";
import { Badge, Button, Card, Field, Input, PageHeader, Select, useToast } from "@/components/ui";

const ROLES: Record<string, string> = { owner: "Владелец", admin: "Администратор", manager: "Менеджер", employee: "Сотрудник" };
const RANK: Record<string, number> = { owner: 4, admin: 3, manager: 2, employee: 1 };
type User = { id: string; email: string; name: string; role: string; active: boolean };
type Biz = { id: string; name: string; code: string; company_id: string | null; archived: boolean; company_name: string | null };
type Check = { id: string; title: string; ok: boolean; count: number; sample: unknown[] };
type RestoreReport = Record<string, { in_backup: number; inserted: number; skipped: number }>;

export default function SettingsPage() {
  const me = useMe();
  const toast = useToast();
  const role = me?.user?.role || "";
  const isAdmin = (RANK[role] || 0) >= 3;
  const isOwner = role === "owner";
  const [pw, setPw] = useState({ current: "", next: "" });
  const [users, setUsers] = useState<User[]>([]);
  const [nu, setNu] = useState({ email: "", name: "", password: "", role: "employee" });
  const [audit, setAudit] = useState<{ id: number; action: string; entity: string; entity_id: string; at: string; email: string | null; details: Record<string, unknown> }[]>([]);
  const [auditQ, setAuditQ] = useState("");
  const [biz, setBiz] = useState<Biz[]>([]);
  const [companies, setCompanies] = useState<{ id: string; short_name: string }[]>([]);
  const [nb, setNb] = useState({ name: "", code: "", company_id: "" });
  const [integrity, setIntegrity] = useState<{ ok: boolean; checks: Check[]; checked_at: string } | null>(null);
  const [restore, setRestore] = useState<{ file: File | null; report: RestoreReport | null; dry: boolean }>({ file: null, report: null, dry: true });
  const [busy, setBusy] = useState("");

  const loadUsers = () => apiFetch<User[]>("/api/settings/users").then(setUsers);
  const loadBiz = () => apiFetch<Biz[]>("/api/businesses").then(setBiz);
  useEffect(() => {
    if (!isAdmin) return;
    loadUsers().catch(() => {});
    loadBiz().catch(() => {});
    apiFetch<typeof companies>("/api/companies").then(setCompanies);
  }, [isAdmin]);
  useEffect(() => {
    if (!isAdmin) return;
    const t = setTimeout(() => apiFetch<typeof audit>(`/api/settings/audit?action=${encodeURIComponent(auditQ)}`).then(setAudit).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [isAdmin, auditQ]);

  async function run(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name);
    try {
      await fn();
      if (ok) toast.ok(ok);
    } catch (e) {
      toast.err(e);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader title="Настройки" subtitle={`Ваша роль: ${ROLES[role] || role}`} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card title="Смена пароля">
          <form
            className="space-y-3 p-4"
            onSubmit={async (e) => {
              e.preventDefault();
              await run("pw", async () => {
                await apiFetch("/api/settings/password", { method: "POST", json: pw });
                setPw({ current: "", next: "" });
              }, "Пароль изменён, другие сессии завершены");
            }}
          >
            <Field label="Текущий пароль">
              <Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            </Field>
            <Field label="Новый пароль" hint="Не короче 8 символов">
              <Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            </Field>
            <Button type="submit" variant="primary" loading={busy === "pw"}>
              Сменить
            </Button>
          </form>
        </Card>

        {isAdmin && (
          <Card title="Пользователи и роли">
            <ul className="divide-y divide-line text-sm">
              {users.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span className={u.active ? "" : "opacity-50"}>
                    {u.name} <span className="text-muted">{u.email}</span> {!u.active && <Badge color="red">заблокирован</Badge>}
                  </span>
                  {u.id === me?.user?.id ? (
                    <span className="text-xs text-muted">{ROLES[u.role]} (вы)</span>
                  ) : (
                    <span className="flex items-center gap-1">
                      <Select
                        className="h-7 w-auto text-xs"
                        value={u.role}
                        disabled={!isOwner && (u.role === "owner" || u.role === "admin")}
                        onChange={(e) => run("role", async () => { await apiFetch(`/api/settings/users/${u.id}`, { method: "PATCH", json: { role: e.target.value } }); await loadUsers(); }, "Роль изменена")}
                      >
                        {Object.entries(ROLES)
                          .filter(([k]) => isOwner || !["owner", "admin"].includes(k) || k === u.role)
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </Select>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          (u.active ? window.confirm(`Заблокировать ${u.email}? Вход будет закрыт, история действий сохранится.`) : true) &&
                          run("act", async () => { await apiFetch(`/api/settings/users/${u.id}`, { method: "PATCH", json: { active: !u.active } }); await loadUsers(); })
                        }
                      >
                        {u.active ? "Заблокировать" : "Разблокировать"}
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <form
              className="grid gap-2 border-t border-line p-4 sm:grid-cols-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await run("nu", async () => {
                  await apiFetch("/api/settings/users", { method: "POST", json: nu });
                  setNu({ email: "", name: "", password: "", role: "employee" });
                  await loadUsers();
                }, "Пользователь добавлен");
              }}
            >
              <Input placeholder="Имя" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} />
              <Input placeholder="Email" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
              <Input placeholder="Пароль (от 8 символов)" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
              <Select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
                {Object.entries(ROLES)
                  .filter(([k]) => isOwner || !["owner", "admin"].includes(k))
                  .map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
              </Select>
              <Button type="submit" loading={busy === "nu"}>
                Добавить
              </Button>
            </form>
            <p className="border-t border-line px-4 py-2 text-xs text-muted">
              Менеджер — документы, клиенты, заказы, платежи, отчёты. Сотрудник — документы, заказы и расходы без платежей, отмен и отчётов. Администратор — всё, кроме восстановления из копии. Пользователи не удаляются — их можно заблокировать.
            </p>
          </Card>
        )}

        {isAdmin && (
          <Card title="Направления бизнеса">
            <ul className="divide-y divide-line text-sm">
              {biz.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span className={b.archived ? "opacity-50" : ""}>
                    {b.name} <Badge color="slate">{b.code}</Badge> <span className="text-xs text-muted">{b.company_name ? `юр. лицо по умолчанию: ${b.company_name}` : ""}</span>
                  </span>
                  <span className="flex items-center gap-1">
                    <Select
                      className="h-7 w-auto text-xs"
                      value={b.company_id || ""}
                      onChange={(e) => run("biz", async () => { await apiFetch(`/api/businesses/${b.id}`, { method: "PUT", json: { name: b.name, code: b.code, company_id: e.target.value || null, archived: b.archived } }); await loadBiz(); })}
                    >
                      <option value="">— компания —</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.short_name}
                        </option>
                      ))}
                    </Select>
                    <Button size="sm" variant="ghost" onClick={() => run("biz", async () => { await apiFetch(`/api/businesses/${b.id}`, { method: "PUT", json: { name: b.name, code: b.code, company_id: b.company_id, archived: !b.archived } }); await loadBiz(); })}>
                      {b.archived ? "Вернуть" : "В архив"}
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
            <form
              className="grid gap-2 border-t border-line p-4 sm:grid-cols-3"
              onSubmit={async (e) => {
                e.preventDefault();
                await run("nb", async () => {
                  await apiFetch("/api/businesses", { method: "POST", json: { ...nb, company_id: nb.company_id || null } });
                  setNb({ name: "", code: "", company_id: "" });
                  await loadBiz();
                }, "Направление добавлено");
              }}
            >
              <Input placeholder="Название" value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} />
              <Input placeholder="Код (PS, PF…)" value={nb.code} onChange={(e) => setNb({ ...nb, code: e.target.value.toUpperCase() })} />
              <Button type="submit" loading={busy === "nb"}>
                Добавить
              </Button>
            </form>
          </Card>
        )}

        {isAdmin && (
          <Card title="Резервная копия">
            <div className="space-y-2 p-4 text-sm">
              <p className="text-muted">
                Вся система: компании, реквизиты, клиенты, шаблоны, документы, заказы, расходы, платежи, ЭСФ, история и журнал. «Полная» включает файлы (шаблоны, PDF, логотипы, чеки). Если полная копия не скачивается из‑за размера, используйте ежедневную копию на GitHub или скрипт <code>scripts/backup.mjs</code> (см. инструкцию).
              </p>
              <a className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface" href="/api/settings/backup">
                Скачать данные
              </a>{" "}
              <a className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface" href="/api/settings/backup?files=1">
                Полная копия с файлами
              </a>
            </div>
            {isOwner && (
              <div className="space-y-2 border-t border-line p-4 text-sm">
                <div className="font-medium">Восстановление (только владелец)</div>
                <p className="text-xs text-muted">Добавляет из копии только отсутствующие записи. Существующие данные никогда не перезаписываются и не удаляются. Сначала выполняется проверка без изменений.</p>
                <input type="file" accept=".json,.gz,application/json,application/gzip" onChange={(e) => setRestore({ file: e.target.files?.[0] || null, report: null, dry: true })} />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={!restore.file}
                    loading={busy === "dry"}
                    onClick={() =>
                      run("dry", async () => {
                        const fd = new FormData();
                        fd.append("file", restore.file!);
                        const r = await apiFetch<{ report: RestoreReport }>("/api/settings/restore?dry=1", { method: "POST", body: fd });
                        setRestore((x) => ({ ...x, report: r.report, dry: true }));
                      })
                    }
                  >
                    Проверить копию
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!restore.report || !restore.dry}
                    loading={busy === "restore"}
                    onClick={() =>
                      window.confirm("Добавить отсутствующие записи из копии? Существующие записи не изменятся.") &&
                      run("restore", async () => {
                        const fd = new FormData();
                        fd.append("file", restore.file!);
                        const r = await apiFetch<{ report: RestoreReport }>("/api/settings/restore", { method: "POST", body: fd });
                        setRestore((x) => ({ ...x, report: r.report, dry: false }));
                      }, "Восстановление выполнено")
                    }
                  >
                    Восстановить недостающее
                  </Button>
                </div>
                {restore.report && (
                  <table className="w-full text-xs">
                    <thead className="text-muted">
                      <tr>
                        <th className="text-left">Таблица</th>
                        <th className="text-right">В копии</th>
                        <th className="text-right">{restore.dry ? "Будет добавлено" : "Добавлено"}</th>
                        <th className="text-right">Уже есть</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(restore.report).map(([t, r]) => (
                        <tr key={t}>
                          <td>{t}</td>
                          <td className="text-right">{r.in_backup}</td>
                          <td className="text-right">{r.inserted}</td>
                          <td className="text-right">{r.skipped}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </Card>
        )}

        {isAdmin && (
          <Card
            title="Проверка целостности данных"
            actions={
              <Button size="sm" loading={busy === "int"} onClick={() => run("int", async () => setIntegrity(await apiFetch("/api/settings/integrity")))}>
                Проверить
              </Button>
            }
          >
            {!integrity ? (
              <p className="p-4 text-sm text-muted">Сверяет платежи с документами, нумерацию, связи заказов и контрольные суммы файлов. Ничего не изменяет.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {integrity.checks.map((c) => (
                  <li key={c.id} className="px-4 py-2">
                    <span className="flex justify-between gap-2">
                      <span>{c.title}</span>
                      {c.ok ? <Badge color="green">OK</Badge> : <Badge color="red">{c.count} расхождений</Badge>}
                    </span>
                    {!c.ok && <pre className="mt-1 max-h-32 overflow-auto rounded bg-surface p-2 text-[11px]">{JSON.stringify(c.sample, null, 1)}</pre>}
                  </li>
                ))}
                <li className="px-4 py-2 text-xs text-muted">Проверено {fmtDateTime(integrity.checked_at)}</li>
              </ul>
            )}
          </Card>
        )}

        {isAdmin && (
          <Card title="Журнал действий" className="lg:col-span-2">
            <div className="p-3">
              <Input placeholder="Фильтр по действию: payment, order, document.create…" value={auditQ} onChange={(e) => setAuditQ(e.target.value)} />
            </div>
            <ul className="max-h-[460px] divide-y divide-line overflow-auto text-xs">
              {audit.map((a) => (
                <li key={a.id} className="flex justify-between gap-2 px-4 py-1.5">
                  <span className="min-w-0 truncate">
                    {a.action} <span className="text-muted">{a.entity} {a.entity_id ? a.entity_id.slice(0, 8) : ""}</span>
                    {a.details && Object.keys(a.details).length > 0 && <span className="text-muted"> {JSON.stringify(a.details).slice(0, 140)}</span>}
                  </span>
                  <span className="whitespace-nowrap text-muted">
                    {fmtDateTime(a.at)} {a.email}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

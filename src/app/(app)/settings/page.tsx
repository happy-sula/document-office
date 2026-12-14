"use client";

import { useEffect, useState } from "react";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { useMe } from "@/components/Shell";
import { BackupCard } from "@/components/Backup";
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, confirmAction, useToast } from "@/components/ui";

const ROLES: Record<string, string> = { owner: "Владелец", admin: "Администратор", manager: "Менеджер", employee: "Сотрудник" };
const ROLE_HINT: Record<string, string> = {
  owner: "Полный контроль: всё, включая восстановление из копии, права ролей и администраторов",
  admin: "Основные функции: пользователи (менеджеры, сотрудники), документы, компании, шаблоны, резервные копии",
  manager: "Клиенты, создание и редактирование документов, отметка оплаты, реестр",
  employee: "Ограниченный доступ: создание и редактирование документов, просмотр",
};
type User = { id: string; email: string; name: string; role: string; active: boolean; created_at: string; last_seen_at: string | null; sessions: number };
type Check = { id: string; title: string; ok: boolean; count: number; sample: unknown[] };
type Perms = { capabilities: { id: string; label: string; default: string; fixed: boolean }[]; permissions: Record<string, string> };
const AUDIT_LABELS: Record<string, string> = {
  "user.create": "Добавлен пользователь",
  "user.update": "Изменён пользователь",
  "user.block": "Пользователь заблокирован",
  "user.unblock": "Пользователь разблокирован",
  "user.password": "Смена своего пароля",
  "user.password_reset": "Сброс пароля",
  "user.sessions_revoke": "Завершены сессии",
  "permissions.update": "Изменены права ролей",
  "backup.export": "Скачана копия данных",
  "backup.export_full": "Скачана полная копия",
  "backup.restore": "Восстановление из копии",
};

export default function SettingsPage() {
  const me = useMe();
  const toast = useToast();
  const role = me?.user?.role || "";
  const caps = me?.caps || {};
  const isOwner = role === "owner";
  const [pw, setPw] = useState({ current: "", next: "" });
  const [profile, setProfile] = useState({ name: "", email: "" });
  const [users, setUsers] = useState<User[]>([]);
  const [nu, setNu] = useState({ email: "", name: "", password: "", role: "employee" });
  const [edit, setEdit] = useState<User | null>(null);
  const [tempPw, setTempPw] = useState<{ email: string; password: string } | null>(null);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [audit, setAudit] = useState<{ id: number; action: string; entity: string; entity_id: string; at: string; email: string | null; details: Record<string, unknown> }[]>([]);
  const [auditQ, setAuditQ] = useState("");
  const [integrity, setIntegrity] = useState<{ ok: boolean; checks: Check[]; checked_at: string } | null>(null);
  const [busy, setBusy] = useState("");

  const loadUsers = () => apiFetch<User[]>("/api/settings/users").then(setUsers);
  useEffect(() => {
    if (me?.user) setProfile({ name: me.user.name, email: me.user.email });
  }, [me?.user]);
  useEffect(() => {
    if (caps.users) loadUsers().catch(() => {});
    if ((({ owner: 4, admin: 3 }) as Record<string, number>)[role]) apiFetch<Perms>("/api/settings/permissions").then(setPerms).catch(() => {});
  }, [caps.users, role]);
  useEffect(() => {
    if (!caps.backup) return;
    const t = setTimeout(() => apiFetch<typeof audit>(`/api/settings/audit?action=${encodeURIComponent(auditQ)}`).then(setAudit).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [caps.backup, auditQ]);

  async function run(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name);
    try {
      await fn();
      if (ok) toast.ok(ok);
      return true;
    } catch (e) {
      toast.err(e);
      return false;
    } finally {
      setBusy("");
    }
  }
  const patchUser = (id: string, json: object, ok: string) => run("u" + id, async () => { await apiFetch(`/api/settings/users/${id}`, { method: "PATCH", json }); await loadUsers(); }, ok);
  const canManage = (u: User) => isOwner || !["owner", "admin"].includes(u.role);
  const assignable = Object.entries(ROLES).filter(([k]) => isOwner || !["owner", "admin"].includes(k));

  return (
    <>
      <PageHeader title="Настройки" subtitle={`Вы вошли как ${me?.user?.email || ""} · ${ROLES[role] || role}`} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card title="Мой профиль">
          <form
            className="space-y-3 p-4"
            onSubmit={async (e) => {
              e.preventDefault();
              await run("profile", async () => apiFetch("/api/settings/profile", { method: "PATCH", json: profile }), "Профиль сохранён");
            }}
          >
            <Field label="Имя">
              <Input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
            </Field>
            <Field label="Email (логин)">
              <Input type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
            </Field>
            <Button type="submit" loading={busy === "profile"}>
              Сохранить
            </Button>
          </form>
        </Card>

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

        {caps.users && (
          <Card title="Пользователи" className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2">Пользователь</th>
                    <th className="px-3 py-2">Роль</th>
                    <th className="px-3 py-2">Статус</th>
                    <th className="px-3 py-2">Создан</th>
                    <th className="px-3 py-2">Активность</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {users.map((u) => (
                    <tr key={u.id} className={u.active ? "" : "opacity-60"}>
                      <td className="px-3 py-2">
                        <div className="font-medium">
                          {u.name} {u.id === me?.user?.id && <span className="text-xs text-muted">(вы)</span>}
                        </div>
                        <div className="text-xs text-muted">{u.email}</div>
                      </td>
                      <td className="px-3 py-2">{ROLES[u.role] || u.role}</td>
                      <td className="px-3 py-2">{u.active ? <Badge color="green">Активен</Badge> : <Badge color="red">Заблокирован</Badge>}</td>
                      <td className="px-3 py-2 text-xs text-muted">{fmtDateTime(u.created_at)}</td>
                      <td className="px-3 py-2 text-xs text-muted">
                        {u.last_seen_at ? fmtDateTime(u.last_seen_at) : "—"}
                        {u.sessions > 0 && <div>сессий: {u.sessions}</div>}
                      </td>
                      <td className="px-3 py-2">
                        {canManage(u) && (
                          <div className="flex flex-wrap justify-end gap-1">
                            <Button size="sm" variant="ghost" onClick={() => setEdit(u)}>
                              Изменить
                            </Button>
                            {u.id !== me?.user?.id && (
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={busy === "u" + u.id}
                                onClick={() =>
                                  u.active
                                    ? confirmAction(`Заблокировать ${u.email}? Вход будет закрыт, все сессии завершатся. История действий сохранится.`) && patchUser(u.id, { active: false }, "Пользователь заблокирован")
                                    : patchUser(u.id, { active: true }, "Пользователь разблокирован")
                                }
                              >
                                {u.active ? "Заблокировать" : "Разблокировать"}
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                confirmAction(`Сбросить пароль ${u.email}? Будет создан временный пароль, все сессии пользователя завершатся.`) &&
                                run("pwr", async () => {
                                  const r = await apiFetch<{ password: string }>(`/api/settings/users/${u.id}/password`, { method: "POST", json: {} });
                                  setTempPw({ email: u.email, password: r.password });
                                  await loadUsers();
                                })
                              }
                            >
                              Сбросить пароль
                            </Button>
                            {u.sessions > 0 && u.id !== me?.user?.id && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  confirmAction(`Завершить все сессии ${u.email}? Пользователю придётся войти заново.`) &&
                                  run("ses", async () => { await apiFetch(`/api/settings/users/${u.id}/sessions`, { method: "DELETE" }); await loadUsers(); }, "Сессии завершены")
                                }
                              >
                                Завершить сессии
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form
              className="grid gap-2 border-t border-line p-4 sm:grid-cols-5"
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
              <Input placeholder="Пароль (от 8 символов)" type="password" autoComplete="new-password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
              <Select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
                {assignable.map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
              <Button type="submit" loading={busy === "nu"}>
                Добавить
              </Button>
            </form>
            <ul className="border-t border-line px-4 py-2 text-xs text-muted">
              {Object.entries(ROLE_HINT).map(([k, v]) => (
                <li key={k}>
                  <b>{ROLES[k]}</b> — {v}
                </li>
              ))}
              <li className="mt-1">Пользователи не удаляются — их можно заблокировать. Последнего владельца нельзя заблокировать или понизить.</li>
            </ul>
          </Card>
        )}

        {perms && (
          <Card title="Права ролей" className="lg:col-span-2">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-surface text-left text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2">Действие</th>
                    <th className="px-3 py-2">Доступно роли и выше</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {perms.capabilities.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2">{c.label}</td>
                      <td className="px-3 py-2">
                        {isOwner && !c.fixed ? (
                          <Select
                            className="h-8 w-auto"
                            value={perms.permissions[c.id]}
                            onChange={(e) => {
                              const next = { ...perms.permissions, [c.id]: e.target.value };
                              run("perm", async () => setPerms({ ...perms, permissions: await apiFetch<Record<string, string>>("/api/settings/permissions", { method: "PUT", json: next }) }), "Права сохранены");
                            }}
                          >
                            {Object.entries(ROLES).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <span>{ROLES[perms.permissions[c.id]]}</span>
                        )}
                        {perms.permissions[c.id] !== c.default && <span className="ml-2 text-xs text-muted">(по умолчанию: {ROLES[c.default]})</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line px-4 py-2 text-xs text-muted">{isOwner ? "Владелец всегда имеет полный доступ. Изменения применяются сразу и записываются в журнал." : "Изменять права может только владелец."}</p>
          </Card>
        )}

        {caps.backup && <BackupCard isOwner={isOwner} />}

        {caps.backup && (
          <Card
            title="Проверка целостности данных"
            actions={
              <Button size="sm" loading={busy === "int"} onClick={() => run("int", async () => setIntegrity(await apiFetch("/api/settings/integrity")))}>
                Проверить
              </Button>
            }
          >
            {!integrity ? (
              <p className="p-4 text-sm text-muted">Сверяет оплаты с документами, нумерацию и контрольные суммы файлов. Ничего не изменяет.</p>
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

        {caps.backup && (
          <Card title="Журнал действий" className="lg:col-span-2">
            <div className="p-3">
              <Input placeholder="Фильтр по действию: user, document, payment, backup…" value={auditQ} onChange={(e) => setAuditQ(e.target.value)} />
            </div>
            <ul className="max-h-[460px] divide-y divide-line overflow-auto text-xs">
              {audit.map((a) => (
                <li key={a.id} className="flex justify-between gap-2 px-4 py-1.5">
                  <span className="min-w-0 truncate">
                    {AUDIT_LABELS[a.action] || a.action} <span className="text-muted">{a.entity} {a.entity_id ? a.entity_id.slice(0, 8) : ""}</span>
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

      <UserEditModal
        user={edit}
        isSelf={edit?.id === me?.user?.id}
        roles={assignable}
        onClose={() => setEdit(null)}
        onSave={async (json) => {
          if (await patchUser(edit!.id, json, "Изменения сохранены")) setEdit(null);
        }}
      />
      <Modal open={!!tempPw} onClose={() => setTempPw(null)} title="Временный пароль">
        {tempPw && (
          <div className="space-y-3 text-sm">
            <p>
              Новый пароль для <b>{tempPw.email}</b>. Он показывается один раз — передайте его пользователю, после входа пусть сменит его в настройках.
            </p>
            <div className="flex items-center gap-2">
              <code className="rounded bg-surface px-3 py-2 text-base">{tempPw.password}</code>
              <Button size="sm" onClick={() => navigator.clipboard?.writeText(tempPw.password).then(() => toast.ok("Скопировано"))}>
                Копировать
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function UserEditModal({ user, isSelf, roles, onClose, onSave }: { user: User | null; isSelf: boolean; roles: [string, string][]; onClose: () => void; onSave: (json: object) => Promise<void> }) {
  const [f, setF] = useState({ name: "", email: "", role: "" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (user) setF({ name: user.name, email: user.email, role: user.role });
  }, [user]);
  if (!user) return null;
  const changed = f.name !== user.name || f.email !== user.email || f.role !== user.role;
  return (
    <Modal open={!!user} onClose={onClose} title={`Пользователь: ${user.email}`}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const json: Record<string, string> = {};
          if (f.name !== user.name) json.name = f.name;
          if (f.email !== user.email) json.email = f.email;
          if (f.role !== user.role) json.role = f.role;
          setSaving(true);
          await onSave(json);
          setSaving(false);
        }}
      >
        <Field label="Имя">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label="Email (логин)" hint="Должен быть уникальным">
          <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Роль" hint={isSelf ? "Свою роль изменить нельзя" : ROLE_HINT[f.role]}>
          <Select value={f.role} disabled={isSelf} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {[...roles, ...(roles.some(([k]) => k === user.role) ? [] : [[user.role, ROLES[user.role]] as [string, string]])].map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Отменить
          </Button>
          <Button type="submit" variant="primary" disabled={!changed} loading={saving}>
            Сохранить
          </Button>
        </div>
      </form>
    </Modal>
  );
}

"use client";

import { useEffect, useState } from "react";
import { apiFetch, fmtDateTime } from "@/lib/client";
import { useMe } from "@/components/Shell";
import { Button, Card, Field, Input, PageHeader, Select, useToast } from "@/components/ui";

export default function SettingsPage() {
  const me = useMe();
  const toast = useToast();
  const [pw, setPw] = useState({ current: "", next: "" });
  const [users, setUsers] = useState<{ id: string; email: string; name: string; role: string }[]>([]);
  const [nu, setNu] = useState({ email: "", name: "", password: "", role: "user" });
  const [audit, setAudit] = useState<{ id: number; action: string; entity: string; at: string; email: string | null; details: Record<string, unknown> }[]>([]);
  useEffect(() => {
    apiFetch<typeof users>("/api/settings/users").then(setUsers);
    apiFetch<typeof audit>("/api/settings/audit").then(setAudit);
  }, []);
  return (
    <>
      <PageHeader title="Настройки" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card title="Смена пароля">
          <form
            className="space-y-3 p-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await apiFetch("/api/settings/password", { method: "POST", json: pw });
                toast.ok("Пароль изменён, другие сессии завершены");
                setPw({ current: "", next: "" });
              } catch (er) {
                toast.err(er);
              }
            }}
          >
            <Field label="Текущий пароль">
              <Input type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            </Field>
            <Field label="Новый пароль" hint="Не короче 8 символов">
              <Input type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} />
            </Field>
            <Button type="submit" variant="primary">
              Сменить
            </Button>
          </form>
        </Card>
        <Card title="Пользователи">
          <ul className="divide-y divide-line text-sm">
            {users.map((u) => (
              <li key={u.id} className="flex justify-between px-4 py-2">
                <span>
                  {u.name} <span className="text-muted">{u.email}</span>
                </span>
                <span className="text-xs text-muted">{u.role === "admin" ? "администратор" : "пользователь"}</span>
              </li>
            ))}
          </ul>
          {me?.user?.role === "admin" && (
            <form
              className="grid gap-2 border-t border-line p-4 sm:grid-cols-2"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await apiFetch("/api/settings/users", { method: "POST", json: nu });
                  toast.ok("Пользователь добавлен");
                  setNu({ email: "", name: "", password: "", role: "user" });
                  setUsers(await apiFetch("/api/settings/users"));
                } catch (er) {
                  toast.err(er);
                }
              }}
            >
              <Input placeholder="Имя" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} />
              <Input placeholder="Email" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
              <Input placeholder="Пароль" type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} />
              <Select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
                <option value="user">Пользователь</option>
                <option value="admin">Администратор</option>
              </Select>
              <Button type="submit">Добавить</Button>
            </form>
          )}
        </Card>
        <Card title="Резервная копия">
          <div className="space-y-2 p-4 text-sm">
            <p className="text-muted">
              JSON со всеми компаниями, клиентами, шаблонами, документами и историей. Полная копия включает и сами файлы (шаблоны, PDF); оригиналы также лежат в Google Drive.
            </p>
            <a className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface" href="/api/settings/backup">
              Скачать данные
            </a>{" "}
            <a className="inline-flex h-9 items-center rounded-md border border-line px-3 text-sm hover:bg-surface" href="/api/settings/backup?files=1">
              Полная копия с файлами
            </a>
          </div>
        </Card>
        <Card title="Журнал действий">
          <ul className="max-h-[420px] divide-y divide-line overflow-auto text-xs">
            {audit.map((a) => (
              <li key={a.id} className="flex justify-between gap-2 px-4 py-1.5">
                <span>
                  {a.action} <span className="text-muted">{a.entity}</span>
                </span>
                <span className="whitespace-nowrap text-muted">
                  {fmtDateTime(a.at)} {a.email}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}

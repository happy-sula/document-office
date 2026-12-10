"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { Button, Field, Input } from "@/components/ui";

export default function SetupPage() {
  const [f, setF] = useState({ name: "", email: "", password: "", password2: "" });
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface p-4">
      <form
        className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (f.password !== f.password2) return setErr("Пароли не совпадают");
          setLoading(true);
          setErr("");
          try {
            await apiFetch("/api/auth/setup", { method: "POST", json: { name: f.name, email: f.email, password: f.password } });
            window.location.href = "/";
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setLoading(false);
          }
        }}
      >
        <h1 className="text-base font-semibold">Первый запуск</h1>
        <p className="mb-4 mt-1 text-sm text-muted">Создайте учётную запись администратора.</p>
        <div className="space-y-3">
          <Field label="Имя">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          </Field>
          <Field label="Email">
            <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
          </Field>
          <Field label="Пароль" hint="Не короче 8 символов">
            <Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required />
          </Field>
          <Field label="Повторите пароль">
            <Input type="password" autoComplete="new-password" value={f.password2} onChange={(e) => setF({ ...f, password2: e.target.value })} required />
          </Field>
          {err && <p className="text-sm text-red-600">{err}</p>}
          <Button variant="primary" className="w-full" loading={loading} type="submit">
            Создать и войти
          </Button>
        </div>
      </form>
    </div>
  );
}

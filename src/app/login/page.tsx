"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/client";
import { Button, Field, Input } from "@/components/ui";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface p-4">
      <form
        className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          setLoading(true);
          setErr("");
          try {
            await apiFetch("/api/auth/login", { method: "POST", json: { email, password } });
            window.location.href = "/";
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setLoading(false);
          }
        }}
      >
        <div className="mb-5 flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-accent text-xs font-bold text-white">DO</div>
          <div>
            <div className="text-sm font-semibold">Document Office</div>
            <div className="text-xs text-muted">Вход в систему</div>
          </div>
        </div>
        <div className="space-y-3">
          <Field label="Email">
            <Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Пароль">
            <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          {err && <p className="text-sm text-red-600">{err}</p>}
          <Button variant="primary" className="w-full" loading={loading} type="submit">
            Войти
          </Button>
        </div>
      </form>
    </div>
  );
}

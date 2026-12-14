"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { createContext, useContext, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { Spinner, ToastProvider, cx } from "./ui";

type Me = { user: { id: string; email: string; name: string; role: string } | null; needsSetup: boolean; googleConfigured: boolean };
const MeCtx = createContext<Me | null>(null);
export const useMe = () => useContext(MeCtx);

const NAV = [
  { href: "/", label: "Главная", icon: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z" },
  { href: "/create", label: "Создать документ", icon: "M12 5v14M5 12h14" },
  { href: "/documents", label: "Документы", icon: "M7 3h7l5 5v13H7zM14 3v5h5" },
  { href: "/orders", label: "Заказы", icon: "M3 7h18l-2 13H5zM8 7V5a4 4 0 0 1 8 0v2" },
  { href: "/reports", label: "Финансы", icon: "M4 20V10M10 20V4M16 20v-8M22 20H2", min: 2 },
  { href: "/companies", label: "Компании", icon: "M4 21V5l8-2v18M12 9h8v12M7 8h2M7 12h2M7 16h2M15 13h2M15 17h2" },
  { href: "/clients", label: "Контрагенты", icon: "M16 19v-1a4 4 0 0 0-8 0v1M12 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M20 19v-1a3 3 0 0 0-2-2.8M17 5.2a3 3 0 0 1 0 5.6" },
  { href: "/templates", label: "Шаблоны", icon: "M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5z" },
  { href: "/drive", label: "Google Drive", min: 3, icon: "M8 3h8l6 11-4 7H6l-4-7zM8 3l8 14M16 3 8 17M2 14h20" },
  { href: "/registry", label: "Реестр", min: 3, icon: "M4 4h16v16H4zM4 9h16M4 14h16M9 4v16" },
  { href: "/settings", label: "Настройки", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
];

const RANK: Record<string, number> = { owner: 4, admin: 3, manager: 2, employee: 1 };
const ROLE_LABEL: Record<string, string> = { owner: "Владелец", admin: "Администратор", manager: "Менеджер", employee: "Сотрудник" };

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const router = useRouter();

  useEffect(() => {
    apiFetch<Me>("/api/auth/me")
      .then((m) => {
        if (m.needsSetup) router.replace("/setup");
        else if (!m.user) router.replace("/login");
        else setMe(m);
      })
      .catch(() => router.replace("/login"));
  }, [router]);
  useEffect(() => setOpen(false), [path]);

  if (!me?.user)
    return (
      <div className="flex min-h-screen items-center justify-center text-muted">
        <Spinner />
      </div>
    );

  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const nav = (
    <nav className="flex flex-col gap-0.5 p-2">
      {NAV.filter((n) => !("min" in n) || (RANK[me.user?.role || ""] || 0) >= (n as { min: number }).min).map((n) => (
        <Link
          key={n.href}
          href={n.href}
          className={cx(
            "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors",
            isActive(n.href) ? "bg-white font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:bg-white/70 hover:text-ink",
          )}
        >
          <Icon d={n.icon} />
          {n.label}
        </Link>
      ))}
    </nav>
  );

  return (
    <MeCtx.Provider value={me}>
      <ToastProvider>
        <div className="flex min-h-screen">
          <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col border-r border-line bg-surface lg:flex">
            <div className="flex h-14 items-center gap-2 px-4">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-xs font-bold text-white">DO</div>
              <span className="text-sm leading-tight font-semibold">
                Business Office
                <span className="block text-[11px] font-normal text-muted">Документы · Заказы · Финансы</span>
              </span>
            </div>
            <div className="flex-1 overflow-y-auto">{nav}</div>
            <UserBox me={me} />
          </aside>
          {open && (
            <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setOpen(false)}>
              <aside className="flex h-full w-64 flex-col bg-surface" onClick={(e) => e.stopPropagation()}>
                <div className="flex h-14 items-center px-4 text-sm font-semibold">Document Office</div>
                <div className="flex-1 overflow-y-auto">{nav}</div>
                <UserBox me={me} />
              </aside>
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-line bg-white/90 px-3 backdrop-blur lg:hidden">
              <button onClick={() => setOpen(true)} className="rounded p-1.5 hover:bg-surface" aria-label="Меню">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <span className="text-sm font-semibold">Document Office</span>
              <Link href="/create" className="ml-auto rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-white">
                + Документ
              </Link>
            </header>
            <main className="mx-auto w-full max-w-[1280px] flex-1 px-3 py-5 sm:px-6 lg:px-8 lg:py-7">{children}</main>
          </div>
        </div>
      </ToastProvider>
    </MeCtx.Provider>
  );
}

function UserBox({ me }: { me: Me }) {
  return (
    <div className="border-t border-line p-3 text-xs">
      <div className="truncate font-medium">{me.user?.name}</div>
      <div className="truncate text-muted">{me.user?.email}</div>
      <div className="truncate text-muted">{ROLE_LABEL[me.user?.role || ""] || me.user?.role}</div>
      <button
        className="mt-2 text-muted hover:text-ink"
        onClick={async () => {
          await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
          window.location.href = "/login";
        }}
      >
        Выйти
      </button>
    </div>
  );
}

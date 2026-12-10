"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { Badge, Card, Empty, LinkButton, PageHeader, Spinner } from "@/components/ui";

type C = { id: string; short_name: string; full_name: string; bin: string; legal_form: string; documents_count: number; drive_folder_name: string | null; logo_file_id: string | null; nickname: string };

export default function CompaniesPage() {
  const [list, setList] = useState<C[] | null>(null);
  useEffect(() => {
    apiFetch<C[]>("/api/companies").then(setList);
  }, []);
  return (
    <>
      <PageHeader title="Компании" subtitle="Независимые профили: реквизиты, шаблоны, нумерация и папки Drive у каждой свои" actions={<LinkButton href="/companies/new" variant="primary">+ Компания</LinkButton>} />
      {!list ? (
        <Spinner />
      ) : !list.length ? (
        <Card>
          <Empty title="Добавьте первую компанию">Например, ИП 13 Sep или ИП Маткерим.</Empty>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((c) => (
            <Link key={c.id} href={`/companies/${c.id}`} className="flex gap-3 rounded-lg border border-line bg-white p-4 hover:border-accent">
              {c.logo_file_id ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${c.logo_file_id}?inline=1`} alt="" className="h-10 w-10 rounded object-contain" />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded bg-surface text-sm font-semibold text-muted">{c.short_name.replace(/^(ИП|ТОО)\s*/, "").slice(0, 2)}</div>
              )}
              <div className="min-w-0">
                <div className="font-medium">{c.short_name}</div>
                <div className="truncate text-xs text-muted">{c.full_name}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <Badge>{c.bin || "нет БИН"}</Badge>
                  <Badge color="blue">{c.documents_count} док.</Badge>
                  {c.drive_folder_name ? <Badge color="green">📁 {c.drive_folder_name}</Badge> : <Badge color="amber">нет папки Drive</Badge>}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

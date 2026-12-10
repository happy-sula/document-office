"use client";

import Link from "next/link";
import { Catalog } from "@/components/Catalog";
import { PageHeader } from "@/components/ui";

export default function DocumentsPage() {
  return (
    <>
      <PageHeader
        title="Документы"
        subtitle="Выберите компанию и тип — увидите все её документы, включая файлы из Google Drive"
        actions={
          <Link href="/create" className="inline-flex h-9 items-center rounded-md bg-accent px-3.5 text-sm font-medium text-white hover:bg-[#2649b0]">
            + Создать
          </Link>
        }
      />
      <Catalog />
    </>
  );
}

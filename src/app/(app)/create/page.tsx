"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { DocumentEditor } from "@/components/DocumentEditor";
import { PageHeader } from "@/components/ui";

function Inner() {
  const sp = useSearchParams();
  return (
    <>
      <PageHeader title="Создать документ" subtitle="Заполните поля — номер, суммы, сумма прописью и сохранение в Drive выполняются автоматически" />
      <DocumentEditor mode="new" initial={{ ...(sp.get("type") ? { doc_type: sp.get("type")! } : {}), ...(sp.get("company") ? { company_id: sp.get("company")! } : {}) }} />
    </>
  );
}

export default function CreatePage() {
  return (
    <Suspense>
      <Inner />
    </Suspense>
  );
}

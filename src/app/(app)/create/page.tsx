"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DocumentEditor, type EditorDoc } from "@/components/DocumentEditor";
import { PageHeader, Spinner } from "@/components/ui";
import { apiFetch } from "@/lib/client";

function Inner() {
  const sp = useSearchParams();
  const clientId = sp.get("client");
  const [client, setClient] = useState<EditorDoc["client"] | null>(null);
  useEffect(() => {
    if (clientId) apiFetch<EditorDoc["client"]>(`/api/clients/${clientId}`).then(setClient).catch(() => setClient({ name: "", bin: "", address: "" }));
  }, [clientId]);
  if (clientId && !client) return <Spinner />;
  const initial: Partial<EditorDoc> = {
    ...(sp.get("type") ? { doc_type: sp.get("type")! } : {}),
    ...(sp.get("company") ? { company_id: sp.get("company")! } : {}),
    ...(sp.get("order") ? { order_id: sp.get("order")! } : {}),
    ...(clientId && client
      ? {
          client_id: clientId,
          client: { name: client.name, bin: client.bin, address: client.address, phone: client.phone, email: client.email, bank_name: client.bank_name, bik: client.bik, iik: client.iik, director_name: client.director_name },
          save_client: false,
        }
      : {}),
  };
  return (
    <>
      <PageHeader title="Создать документ" subtitle="Заполните поля — номер, суммы, сумма прописью и сохранение в Drive выполняются автоматически" />
      <DocumentEditor mode="new" initial={initial} />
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

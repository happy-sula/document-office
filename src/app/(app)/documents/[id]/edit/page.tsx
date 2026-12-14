"use client";

import { use, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client";
import { DocumentEditor, type EditorDoc } from "@/components/DocumentEditor";
import { PageHeader, Spinner } from "@/components/ui";
import { docTypeLabel } from "@/lib/doctypes";

type Doc = {
  id: string;
  status: string;
  source: string;
  company_id: string;
  doc_type: string;
  template_id: string | null;
  client_id: string | null;
  number: string;
  doc_date: string;
  order_id?: string | null;
  due_date?: string | null;
  basis_document_id: string | null;
  data: { client: EditorDoc["client"]; items: EditorDoc["items"]; fields: Record<string, string>; extra?: Record<string, string>; number_requested?: string };
};

export default function EditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    apiFetch<Doc>(`/api/documents/${id}`).then(setDoc).catch((e) => setErr(e.message));
  }, [id]);
  if (err) return <p className="text-sm text-red-600">{err}</p>;
  if (!doc) return <Spinner />;
  if (doc.source !== "site") return <p className="text-sm">Документ импортирован из Google Drive — его оригинал редактируется в Drive.</p>;
  const mode = doc.status === "draft" ? "draft" : "revise";
  const initial: Partial<EditorDoc> = {
    company_id: doc.company_id,
    doc_type: doc.doc_type,
    template_id: doc.template_id,
    client_id: doc.client_id,
    client: { ...{ name: "", bin: "", address: "" }, ...doc.data.client },
    save_client: false,
    number: doc.status === "draft" ? doc.data.number_requested || "" : doc.number,
    date: doc.doc_date,
    items: doc.data.items?.length ? doc.data.items : [{ name: "", unit: "шт", quantity: "1", unit_price: "" }],
    fields: doc.data.fields || {},
    extra: doc.data.extra || {},
    basis_document_id: doc.basis_document_id,
    order_id: doc.order_id ?? null,
    due_date: doc.due_date ?? null,
  };
  return (
    <>
      <PageHeader
        title={mode === "draft" ? `Черновик: ${docTypeLabel(doc.doc_type)}` : `Изменение: ${docTypeLabel(doc.doc_type)} №${doc.number}`}
        subtitle={mode === "revise" ? "Готовый документ не перезаписывается: изменения сохранятся новой версией с указанием причины" : undefined}
      />
      <DocumentEditor mode={mode} docId={doc.id} initial={initial} />
    </>
  );
}

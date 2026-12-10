"use client";

import { useRouter } from "next/navigation";
import { CompanyForm } from "@/components/CompanyForm";
import { PageHeader } from "@/components/ui";

export default function NewCompany() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="Новая компания" />
      <CompanyForm onSaved={(c) => router.push(`/companies/${c.id}`)} />
    </>
  );
}

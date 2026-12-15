"use client";

import Link from "next/link";
import { fallbackSource, type ClientSnap, type CompanySnap } from "@/server/context";
import { CLIENT_FIELD_LABELS, COMPANY_FIELD_LABELS, type BlockDef, type ClientField, type DocSchema, type FieldDef } from "@/lib/docSchemas";
import { Badge, Field, Input, Select, Textarea, cx } from "../ui";

export type Party = { id: string; name: string; bin: string; address?: string; legal_address?: string; full_name?: string };

/** Placeholder: the value the document gets when the field stays empty. */
export function fallbackText(f: FieldDef, company: Partial<CompanySnap> | undefined, client: Partial<ClientSnap>): string {
  if (f.fallbackFrom) return fallbackSource(f.fallbackFrom, company || {}, client);
  return f.fallback || "";
}

/** One block of document fields of a type (data.fields). */
export function FieldBlock({
  block,
  fields,
  setField,
  company,
  client,
  parties,
  disabled,
}: {
  block: BlockDef;
  fields: Record<string, string | undefined>;
  setField: (k: string, v: string) => void;
  company?: Partial<CompanySnap>;
  client: Partial<ClientSnap>;
  parties?: { companies: Party[]; clients: Party[] };
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-3 p-4 sm:grid-cols-2">
      {block.fields.map((f) => {
        const fb = fallbackText(f, company, client);
        const v = fields[f.key] ?? "";
        const hint = (
          <>
            {f.hint}
            {fb && !v && f.kind !== "select" ? <span className="block">Пусто — в документ попадёт: «{fb}»</span> : null}
          </>
        );
        const pickable = parties && ["consignor", "consignee", "recipient"].includes(f.key);
        return (
          <Field key={f.key} label={f.label + (f.required ? " *" : "")} className={cx((f.wide || f.kind === "textarea") && "sm:col-span-2")} hint={hint}>
            {f.kind === "textarea" ? (
              <Textarea value={v} maxLength={f.maxLength} placeholder={fb} disabled={disabled} onChange={(e) => setField(f.key, e.target.value)} />
            ) : f.kind === "date" ? (
              <Input type="date" value={v} disabled={disabled} onChange={(e) => setField(f.key, e.target.value)} />
            ) : f.kind === "select" ? (
              <Select value={v || f.initial || ""} disabled={disabled} onChange={(e) => setField(f.key, e.target.value)}>
                {f.options!.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            ) : (
              <div className="flex gap-1">
                <div className="min-w-0 flex-1">
                  <Input value={v} maxLength={f.maxLength} placeholder={fb} disabled={disabled} onChange={(e) => setField(f.key, e.target.value)} />
                </div>
                {pickable && (
                  <div className="w-36 shrink-0">
                    <Select
                    value=""
                    title="Подставить из справочника"
                    disabled={disabled}
                    onChange={(e) => {
                      const [kind, id] = e.target.value.split(":");
                      const p = (kind === "co" ? parties!.companies : parties!.clients).find((x) => x.id === id);
                      if (!p) return;
                      const name = p.full_name || p.name;
                      setField(f.key, f.key === "recipient" ? name : [p.bin, name, p.legal_address ?? p.address].filter(Boolean).join(", "));
                    }}
                  >
                    <option value="">Справочник…</option>
                    <optgroup label="Компании">
                      {parties!.companies.map((p) => (
                        <option key={p.id} value={`co:${p.id}`}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Клиенты">
                      {parties!.clients.slice(0, 200).map((p) => (
                        <option key={p.id} value={`cl:${p.id}`}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </Select>
                  </div>
                )}
              </div>
            )}
          </Field>
        );
      })}
      {block.note && <p className="text-xs text-muted sm:col-span-2">{block.note}</p>}
    </div>
  );
}

/** Our company in its role (Поставщик/Исполнитель/Отправитель): requisites from the company card, gaps marked. */
export function CompanyRoleCard({ schema, company }: { schema: DocSchema; company?: Partial<CompanySnap> & { id?: string; short_name?: string } }) {
  if (!company?.id) return <p className="p-4 text-sm text-muted">Выберите компанию</p>;
  const val = (k: string) => {
    if (k === "signer_name") return company.signer_name || company.director_name || "";
    return String((company as Record<string, unknown>)[k] ?? "");
  };
  const missing = schema.companyWarn.filter((k) => !val(k).trim());
  return (
    <div className="space-y-2 p-4 text-sm">
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[170px_minmax(0,1fr)]">
        {schema.companyFields.map((k) => (
          <div key={k} className="contents">
            <dt className="text-muted">{COMPANY_FIELD_LABELS[k]}</dt>
            <dd className={cx("break-words", !val(k) && schema.companyWarn.includes(k) && "text-red-600")}>{val(k) || (schema.companyWarn.includes(k) ? "не заполнено" : "—")}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {missing.length > 0 && <Badge color="amber">Не хватает: {missing.map((k) => COMPANY_FIELD_LABELS[k]).join(", ")}</Badge>}
        <Link className="text-accent" href={`/companies/${company.id}`} target="_blank">
          {missing.length ? "Дополнить карточку компании" : "Открыть карточку компании"}
        </Link>
      </div>
    </div>
  );
}

/** Counterparty requisites of a type (only the fields the document prints). */
export function ClientFields({
  schema,
  client,
  setClient,
  disabled,
}: {
  schema: DocSchema;
  client: Partial<Record<ClientField, string>>;
  setClient: (k: ClientField, v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {schema.clientFields.map((k) => {
        const required = schema.clientRequired.includes(k);
        const warn = schema.clientWarn.includes(k) && !(client[k] || "").trim();
        return (
          <Field
            key={k}
            label={CLIENT_FIELD_LABELS[k] + (required ? " *" : "")}
            className={cx((k === "name" || k === "address") && "sm:col-span-2")}
            hint={warn ? <span className="text-amber-700">Не заполнено — в документе будет пусто</span> : undefined}
          >
            <Input
              value={client[k] || ""}
              disabled={disabled}
              inputMode={k === "bin" ? "numeric" : undefined}
              maxLength={k === "bin" ? 12 : 500}
              onChange={(e) => setClient(k, k === "bin" ? e.target.value.replace(/\D/g, "") : e.target.value)}
            />
          </Field>
        );
      })}
    </div>
  );
}

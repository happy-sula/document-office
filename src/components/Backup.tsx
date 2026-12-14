"use client";

import { useState } from "react";
import { ApiError, apiFetch } from "@/lib/client";
import { Button, Card, confirmAction, useToast } from "./ui";

type FileMeta = { id: string; original_name: string; mime: string; sha256: string; size: string | number; created_at?: string };
type BackupJson = { format: string; created_at: string; counts: Record<string, number>; tables: Record<string, Record<string, unknown>[]> };
type RestoreReport = Record<string, { in_backup: number; inserted: number; skipped: number }>;

const TABLE_LABELS: Record<string, string> = {
  users: "Пользователи",
  files: "Файлы",
  companies: "Компании и реквизиты",
  clients: "Клиенты",
  number_sequences: "Нумерация",
  templates: "Шаблоны",
  template_versions: "Версии шаблонов",
  documents: "Документы",
  document_versions: "Версии документов",
  document_events: "История документов",
  payments: "Оплаты",
  drive_files: "Индекс Google Drive",
  audit_log: "Журнал действий",
  app_settings: "Настройки",
  google_connections: "Подключение Google (без токенов)",
};

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function gunzipText(blob: Blob) {
  const stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

async function gzip(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).blob();
}

async function sha256hex(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

const human = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Неизвестная ошибка");
const stamp = () => new Date().toISOString().slice(0, 10);

export function BackupCard({ isOwner }: { isOwner: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [progress, setProgress] = useState("");
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [report, setReport] = useState<{ dry: boolean; report: RestoreReport; files?: { total: number; restored: number } } | null>(null);

  async function downloadData() {
    setBusy("data");
    try {
      const blob = await apiFetch<Blob>("/api/settings/backup");
      // integrity: the copy must be readable before we hand it over
      const j = JSON.parse(await gunzipText(blob)) as BackupJson;
      if (!j.tables?.documents) throw new Error("Копия получилась неполной — попробуйте ещё раз");
      saveBlob(blob, `document-office-backup-${stamp()}.json.gz`);
      toast.ok(`Копия данных скачана: ${j.counts.documents ?? 0} документов, ${j.counts.clients ?? 0} клиентов`);
    } catch (e) {
      toast.err(`Не удалось скачать копию: ${human(e)}`);
    } finally {
      setBusy("");
    }
  }

  async function downloadFull() {
    setBusy("full");
    setProgress("Готовлю данные…");
    try {
      const JSZip = (await import("jszip")).default;
      const blob = await apiFetch<Blob>("/api/settings/backup");
      const text = await gunzipText(blob);
      const j = JSON.parse(text) as BackupJson;
      const files = (j.tables.files || []) as unknown as FileMeta[];
      const zip = new JSZip();
      zip.file("backup.json", text);
      const failed: string[] = [];
      let bytes = 0;
      let done = 0;
      const queue = [...files];
      const worker = async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          try {
            const b = await apiFetch<Blob>(`/api/files/${f.id}`);
            const buf = await b.arrayBuffer();
            if ((await sha256hex(buf)) !== f.sha256) throw new Error("контрольная сумма не совпадает");
            zip.file(`files/${f.id}`, buf);
            bytes += buf.byteLength;
          } catch (e) {
            failed.push(`${f.original_name}: ${human(e)}`);
          }
          done++;
          setProgress(`Файлы: ${done} из ${files.length}`);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      zip.file(
        "README.txt",
        `Резервная копия Document Office от ${j.created_at}\n` +
          `backup.json — все данные; files/<id> — содержимое файлов (шаблоны, PDF, XLSX, логотипы).\n` +
          `Файлов: ${files.length - failed.length} из ${files.length}.\n` +
          (failed.length ? `Не скачались:\n${failed.join("\n")}\n` : "") +
          `Восстановление: Настройки → Резервная копия → Восстановление (владелец). Существующие данные не перезаписываются.\n`,
      );
      setProgress("Упаковываю ZIP…");
      const out = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
      saveBlob(out, `document-office-full-${stamp()}.zip`);
      await apiFetch("/api/settings/backup", { method: "POST", json: { files: files.length - failed.length, bytes, failed: failed.length } }).catch(() => {});
      if (failed.length) toast.err(`Копия скачана, но ${failed.length} файл(ов) не удалось получить. Список — в README.txt внутри архива.`);
      else toast.ok(`Полная копия скачана: ${files.length} файлов, ${(bytes / 1048576).toFixed(1)} МБ`);
    } catch (e) {
      toast.err(`Не удалось собрать полную копию: ${human(e)}`);
    } finally {
      setBusy("");
      setProgress("");
    }
  }

  /** Reads .json / .json.gz / .zip; returns the backup JSON text and (for a zip) the files. */
  async function readBackup(file: File) {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (head[0] === 0x50 && head[1] === 0x4b) {
      const JSZip = (await import("jszip")).default;
      const zip = await JSZip.loadAsync(file);
      const entry = zip.file("backup.json");
      if (!entry) throw new Error("В архиве нет backup.json — это не копия Document Office");
      return { text: await entry.async("string"), zip };
    }
    if (head[0] === 0x1f && head[1] === 0x8b) return { text: await gunzipText(file), zip: null };
    return { text: await file.text(), zip: null };
  }

  async function restore(dry: boolean) {
    if (!restoreFile) return;
    if (!dry && !confirmAction("Добавить из копии отсутствующие записи и файлы? Существующие данные не изменятся и не удалятся.")) return;
    setBusy(dry ? "dry" : "restore");
    try {
      const { text, zip } = await readBackup(restoreFile);
      let parsed: BackupJson;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error("Файл не прочитан: это не резервная копия Document Office");
      }
      const fileRows = (parsed.tables?.files || []) as unknown as FileMeta[];
      let restoredFiles = 0;
      if (!dry && zip) {
        // file contents first, so documents and templates point to complete files
        let i = 0;
        for (const f of fileRows) {
          i++;
          setProgress(`Файлы: ${i} из ${fileRows.length}`);
          const entry = zip.file(`files/${f.id}`);
          if (!entry) continue;
          const fd = new FormData();
          fd.append("meta", JSON.stringify({ id: f.id, original_name: f.original_name, mime: f.mime, sha256: f.sha256, created_at: f.created_at }));
          fd.append("file", new Blob([await entry.async("arraybuffer")], { type: f.mime }), "file");
          const r = await apiFetch<{ restored: boolean }>("/api/settings/restore/file", { method: "POST", body: fd });
          if (r.restored) restoredFiles++;
        }
      }
      setProgress("Проверяю данные…");
      const fd = new FormData();
      fd.append("file", await gzip(text), "backup.json.gz");
      const r = await apiFetch<{ report: RestoreReport }>(`/api/settings/restore${dry ? "?dry=1" : ""}`, { method: "POST", body: fd });
      setReport({ dry, report: r.report, files: zip ? { total: fileRows.length, restored: restoredFiles } : undefined });
      if (!dry) toast.ok("Восстановление выполнено");
    } catch (e) {
      toast.err(`Восстановление не выполнено: ${human(e)}`);
    } finally {
      setBusy("");
      setProgress("");
    }
  }

  return (
    <Card title="Резервная копия">
      <div className="space-y-3 p-4 text-sm">
        <p className="text-muted">
          В копию входят компании и реквизиты, клиенты, шаблоны, документы с версиями и историей, оплаты, пользователи (пароли только в виде хешей), настройки и журнал. Токены Google, сессии и ключи шифрования не
          сохраняются. «Полная копия» дополнительно содержит все файлы: оригиналы шаблонов, PDF и XLSX документов, логотипы.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={downloadData} loading={busy === "data"} disabled={!!busy}>
            Скачать данные (.json.gz)
          </Button>
          <Button variant="primary" onClick={downloadFull} loading={busy === "full"} disabled={!!busy}>
            Полная копия с файлами (.zip)
          </Button>
        </div>
        {progress && <p className="text-xs text-muted">{progress}</p>}
      </div>
      {isOwner && (
        <div className="space-y-2 border-t border-line p-4 text-sm">
          <div className="font-medium">Восстановление (только владелец)</div>
          <p className="text-xs text-muted">Подходит файл .zip (полная копия) или .json.gz. Добавляются только отсутствующие записи и файлы, существующие никогда не перезаписываются. Сначала нажмите «Проверить копию».</p>
          <input
            type="file"
            accept=".zip,.json,.gz,application/zip,application/json,application/gzip"
            onChange={(e) => {
              setRestoreFile(e.target.files?.[0] || null);
              setReport(null);
            }}
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={!restoreFile || !!busy} loading={busy === "dry"} onClick={() => restore(true)}>
              Проверить копию
            </Button>
            <Button size="sm" variant="primary" disabled={!report?.dry || !!busy} loading={busy === "restore"} onClick={() => restore(false)}>
              Восстановить недостающее
            </Button>
          </div>
          {report && (
            <table className="w-full text-xs">
              <thead className="text-muted">
                <tr>
                  <th className="text-left">Раздел</th>
                  <th className="text-right">В копии</th>
                  <th className="text-right">{report.dry ? "Будет добавлено" : "Добавлено"}</th>
                  <th className="text-right">Уже есть</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(report.report).map(([t, r]) => (
                  <tr key={t}>
                    <td>{TABLE_LABELS[t] || t}</td>
                    <td className="text-right">{r.in_backup}</td>
                    <td className="text-right">{r.inserted}</td>
                    <td className="text-right">{r.skipped}</td>
                  </tr>
                ))}
                {report.files && (
                  <tr>
                    <td>Содержимое файлов</td>
                    <td className="text-right">{report.files.total}</td>
                    <td className="text-right">{report.dry ? "—" : report.files.restored}</td>
                    <td className="text-right">{report.dry ? "—" : report.files.total - report.files.restored}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Card>
  );
}

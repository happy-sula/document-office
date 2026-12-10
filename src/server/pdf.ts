import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { env } from "./env";
import { HttpError } from "./http";
import { convertWithGoogle, type PdfOptions } from "./google/convert";

let chain: Promise<unknown> = Promise.resolve();

/** Serialize LibreOffice calls (one soffice process at a time, isolated profile). */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${cmd} завершился с ошибкой: ${err.message}\n${stderr}`));
      else resolve({ stdout, stderr });
    });
  });
}

/** Convert an office document (xlsx/docx/doc/xls/odt…) to another format with LibreOffice headless. */
export async function convertWithLibreOffice(input: Buffer, inputExt: string, target: "pdf" | "docx" | "xlsx"): Promise<Buffer> {
  return enqueue(async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "docoffice-"));
    try {
      const inFile = path.join(dir, `input.${inputExt.replace(/[^a-z0-9]/gi, "")}`);
      await fs.writeFile(inFile, input);
      const profile = path.join(os.tmpdir(), "docoffice-lo-profile");
      await run(
        env.sofficePath,
        ["--headless", "--norestore", "--nolockcheck", `-env:UserInstallation=file://${profile}`, "--convert-to", target, "--outdir", dir, inFile],
        120_000,
      );
      const out = path.join(dir, `input.${target}`);
      return await fs.readFile(out);
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

let loCache: Promise<boolean> | null = null;

export function libreOfficeAvailable(): Promise<boolean> {
  if (process.env.PDF_ENGINE === "google" || process.env.AWS_LAMBDA_FUNCTION_NAME) return Promise.resolve(false);
  if (!loCache) {
    loCache = run(env.sofficePath, ["--version"], 20_000).then(
      () => true,
      () => false,
    );
  }
  return loCache;
}

/** Which converter is used: LibreOffice on a server/Docker, the connected Google account on serverless hosting. */
export async function pdfEngine(): Promise<"libreoffice" | "google" | "none"> {
  if (await libreOfficeAvailable()) return "libreoffice";
  const { getConnection } = await import("./google/oauth");
  const c = await getConnection().catch(() => null);
  return c?.refresh_token_enc && c.status !== "revoked" ? "google" : "none";
}

export async function convertOffice(input: Buffer, ext: string, target: "pdf" | "docx" | "xlsx", opts: PdfOptions = {}): Promise<Buffer> {
  const engine = await pdfEngine();
  if (engine === "libreoffice") return convertWithLibreOffice(input, ext, target);
  if (engine === "google") return convertWithGoogle(input, ext, target, opts);
  throw new HttpError(
    409,
    target === "pdf"
      ? "PDF создаётся через ваш Google Drive: подключите Google в разделе «Google Drive». Исходный файл (XLSX/DOCX) уже доступен."
      : "Конвертация DOC/XLS выполняется через Google Drive: подключите Google или загрузите шаблон в формате DOCX/XLSX.",
  );
}

export async function toPdf(input: Buffer, ext: string, opts: PdfOptions = {}) {
  return convertOffice(input, ext, "pdf", opts);
}

export function tmpName() {
  return crypto.randomUUID();
}

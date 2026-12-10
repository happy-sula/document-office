import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { env } from "./env";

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

export async function toPdf(input: Buffer, ext: string) {
  return convertWithLibreOffice(input, ext, "pdf");
}

export async function libreOfficeAvailable(): Promise<boolean> {
  try {
    await run(env.sofficePath, ["--version"], 20_000);
    return true;
  } catch {
    return false;
  }
}

export function tmpName() {
  return crypto.randomUUID();
}

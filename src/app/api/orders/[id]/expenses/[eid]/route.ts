import { api, body, bad } from "@/server/http";
import { attachExpenseFile, cancelExpense, updateExpense } from "@/server/orders";

export const PUT = api(async (req, { params, user }) => updateExpense(params.id, params.eid, await body(req), user.id));
/** PATCH {cancel_reason} — expenses are cancelled, never deleted. */
export const PATCH = api(async (req, { params, user }) => cancelExpense(params.id, params.eid, String((await body<{ cancel_reason?: string }>(req)).cancel_reason || ""), user.id));
/** POST multipart "file" — attach a receipt / document. */
export const POST = api(async (req, { params, user }) => {
  const form = await req.formData();
  const f = form.get("file");
  if (!(f instanceof File)) throw bad("Выберите файл");
  return attachExpenseFile(params.id, params.eid, f, user.id);
});

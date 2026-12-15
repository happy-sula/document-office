import { api, body } from "@/server/http";
import { draftSchema } from "@/server/documents";
import { checkDraft } from "@/server/docChecks";

/** Check an unsaved document before preview/generation: errors block generation, warnings are shown. */
export const POST = api(async (req) => checkDraft(draftSchema.parse(await body(req))));

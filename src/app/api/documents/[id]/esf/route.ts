import { api } from "@/server/http";
import { prepareEsf } from "@/server/esf";

export const GET = api(async (_req, { params }) => prepareEsf(params.id));

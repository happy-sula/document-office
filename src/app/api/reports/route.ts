import { api } from "@/server/http";
import { financeReport } from "@/server/reports";

export const GET = api(async (req) => financeReport(Object.fromEntries(req.nextUrl.searchParams.entries())));

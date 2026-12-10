import { api } from "@/server/http";
import { syncRegistryAll } from "@/server/google/sheets";

export const POST = api(async () => syncRegistryAll());

import { api } from "@/server/http";
import { syncDrive } from "@/server/google/sync";

export const maxDuration = 300;
export const POST = api(async (_req, { user }) => syncDrive(user.id));

import { api, body, bad } from "@/server/http";
import { discoverRoots, setRoot, suggestCompanyFolders } from "@/server/google/sync";

export const GET = api(async (req) => {
  if (req.nextUrl.searchParams.get("companies") === "1") return suggestCompanyFolders();
  const r = await discoverRoots();
  return r.map((f) => ({ id: f.id, name: f.name, link: f.webViewLink, modified: f.modifiedTime }));
});
export const POST = api(async (req, { user }) => {
  const b = await body<{ folderId?: string }>(req);
  if (!b.folderId) throw bad("Не выбрана папка");
  return setRoot(b.folderId, user.id);
});

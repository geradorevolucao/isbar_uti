// Anamnesia: entrar num aparelho novo com o QR code (Supabase Edge Function "entrar-qr").
// Pedido do autor (10/12/2026). O aparelho novo cria um pedido em login_links e mostra o QR.
// O aparelho desbloqueado chama esta funcao com a propria sessao e o id do pedido. A funcao:
//   1. confere a sessao de quem chama (GET /auth/v1/user);
//   2. marca o pedido com o dono (pedido recente, sem dono e sem resposta: um codigo por pedido);
//   3. gera um codigo de entrada de uso unico para a conta de quem chamou (admin generate_link,
//      tipo magiclink; nenhum e-mail e enviado) e devolve o codigo (hashed_token).
// O celular cifra o codigo com a chave dos dados para o aparelho novo, que o troca por uma
// sessao em /auth/v1/verify. Nada e gravado aqui e o codigo nao vai para o log.
// Corpo: { id }   Resposta: { ok, token } ou { ok: false, erro, codigo }

const ORIGENS = ["https://anamnesia.net.br", "https://www.anamnesia.net.br", "null", "http://localhost", "http://127.0.0.1"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  const ok = ORIGENS.some((x) => o === x || (x.startsWith("http://") && o.startsWith(x + ":")));
  return {
    "Access-Control-Allow-Origin": ok ? o : ORIGENS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8" } });
}
function falha(req: Request, status: number, codigo: string, erro: string): Response {
  return json(req, status, { ok: false, erro, codigo });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return falha(req, 405, "METODO", "Use POST.");
  try {
    const base = Deno.env.get("SUPABASE_URL"), srv = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!base || !srv) return falha(req, 500, "CONFIG", "Função sem configuração do servidor.");
    const auth = req.headers.get("authorization") ?? "";
    if (!auth.startsWith("Bearer ") || auth.length < 20) return falha(req, 401, "LOGIN", "Entre na sua conta do Anamnesia.");

    // 1. quem chama
    const ru = await fetch(base + "/auth/v1/user", { headers: { apikey: srv, Authorization: auth }, signal: AbortSignal.timeout(10000) });
    if (!ru.ok) return falha(req, 401, "LOGIN", "Sessão expirada: entre de novo na sua conta.");
    const u = await ru.json().catch(() => ({}));
    const uid = String(u?.id ?? ""), email = String(u?.email ?? "").trim();
    if (!UUID.test(uid) || !email) return falha(req, 400, "CONTA", "Conta sem e-mail.");

    const corpo = await req.json().catch(() => ({}));
    const id = String(corpo?.id ?? "").toLowerCase();
    if (!UUID.test(id)) return falha(req, 400, "PEDIDO", "Pedido inválido.");

    // 2. marca o pedido com o dono
    const desde = encodeURIComponent(new Date(Date.now() - 5 * 60000).toISOString());
    const adm = { apikey: srv, Authorization: "Bearer " + srv, "Content-Type": "application/json" };
    const filtro = "id=eq." + id + "&user_id=is.null&phone_pub=is.null&created_at=gt." + desde + "&select=id";
    const rp = await fetch(base + "/rest/v1/login_links?" + filtro, {
      method: "PATCH", headers: { ...adm, Prefer: "return=representation" },
      body: JSON.stringify({ user_id: uid }), signal: AbortSignal.timeout(10000),
    });
    if (!rp.ok) return falha(req, 502, "PEDIDO", "Não foi possível conferir o pedido.");
    const linhas = await rp.json().catch(() => []);
    if (!Array.isArray(linhas) || !linhas.length) return falha(req, 409, "VENCIDO", "Esse QR code venceu ou já foi usado. Gere outro no outro aparelho.");

    // 3. codigo de entrada de uso unico (nenhum e-mail e enviado)
    const rg = await fetch(base + "/auth/v1/admin/generate_link", {
      method: "POST", headers: adm, body: JSON.stringify({ type: "magiclink", email }), signal: AbortSignal.timeout(10000),
    });
    const g = await rg.json().catch(() => ({}));
    const token = String(g?.hashed_token ?? g?.properties?.hashed_token ?? "");
    if (!rg.ok || !token) return falha(req, 502, "CODIGO", "O servidor não gerou o código de entrada.");
    return json(req, 200, { ok: true, token });
  } catch (_e) {
    return falha(req, 500, "INTERNO", "Erro interno.");
  }
});

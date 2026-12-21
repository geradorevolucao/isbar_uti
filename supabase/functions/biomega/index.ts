// Anamnesia — extração de exames do portal Biomega/Lisnet (Supabase Edge Function).
//
// Porte de portal.py (app Flask do autor) sem Selenium: o login é um POST AJAX comum.
// Ações (campo "acao" do corpo JSON):
//   "login"      → só testa o login; devolve as unidades do portal.
//   "pedidos"    → lista os pedidos do prontuário no período (janelas de até 90 dias).
//   "pacientes"  → procura pacientes pelo nome (campo "Nome" da tela do portal, no período) ou pelo prontuário;
//                  devolve um item por prontuário (nome, idade, sexo, nascimento, último pedido).
//   "resultados" → busca os resultados de até 10 pedidos (o app chama em lotes).
// - Exige usuário logado no Anamnesia (token do Supabase); sem isso, recusa.
// - Usuário e senha do portal chegam só na requisição: não são gravados nem logados.
// - Cada chamada faz o próprio login e não guarda nada entre chamadas.
// - Nunca devolve cookies, o token ztmAcaoTks nem o HTML do portal.

const PORTAL = (Deno.env.get("BIOMEGA_BASE") ?? "https://biomega.lisnet.com.br").replace(/\/+$/, "");
const URL_LOGIN = PORTAL + "/laudos/";
const URL_CONSULTAS = PORTAL + "/laudos/consultas/";
const URL_DADOS = URL_CONSULTAS + "z_selects.php";
const JANELA_MAX_DIAS = 90;       // limite da tela do portal
const PEDIDOS_POR_PAGINA = 23;    // rowNum do grid de pedidos
const MAX_PEDIDOS_POR_LOTE = 10;
const MAX_DIAS = 3650;

const ORIGENS = ["https://anamnesia.net.br", "https://www.anamnesia.net.br", "null", "http://localhost", "http://127.0.0.1"];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

// Ordem das células em rows[].cell (colModel sem a coluna de checkbox "cb").
const COLUNAS_PEDIDO = ["VistoWeb", "Solicita", "Nome", "Idade", "Sexo", "Entrada", "Entrega", "Recebido",
  "Liberado", "Setormic", "Status", "Flags", "InfoPac", "InfoPdf", "Urgente", "InfoUrl",
  "Parcial", "Unidade", "Nascimento", "Prontuario", "SexoDesc"];
const COLUNAS_RESULTADO = ["Parametro", "Result", "Calcu", "Unidmed", "Flegui", "Omite", "CalcCod", "TroxeMat", "TemObs"];

const ERROS_LOGIN: Record<string, string> = {
  LoginSenhaErro: "Usuário ou senha incorretos.",
  SenhaErro: "Senha incorreta.",
  LoginInativo: "Usuário inativo no portal.",
  AcessoNegado: "Acesso negado pelo portal.",
  AcessoIpNegado: "O portal recusou o IP do servidor (bloqueio por IP).",
  AcessoBloqueado: "Acesso bloqueado pelo portal.",
  AcessoExpiradoLis: "Acesso expirado no portal.",
  AcessoExpirado: "Acesso expirado no portal.",
  PADRAO: "O portal pediu troca de senha ou outra ação (PADRAO).",
  VALIDACAO: "O portal pediu validação adicional (VALIDACAO).",
};

class ErroPortal extends Error {
  constructor(msg: string, public codigo = "PORTAL", public detalhe?: string) { super(msg); }
}

/* ---------------- utilitários ---------------- */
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
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8" } });

const ENTIDADES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", deg: "°", ordm: "º", ordf: "ª", micro: "µ", sup2: "²", sup3: "³",
  aacute: "á", Aacute: "Á", agrave: "à", Agrave: "À", acirc: "â", Acirc: "Â", atilde: "ã", Atilde: "Ã",
  eacute: "é", Eacute: "É", ecirc: "ê", Ecirc: "Ê", iacute: "í", Iacute: "Í", oacute: "ó", Oacute: "Ó",
  ocirc: "ô", Ocirc: "Ô", otilde: "õ", Otilde: "Õ", uacute: "ú", Uacute: "Ú", uuml: "ü", Uuml: "Ü", ccedil: "ç", Ccedil: "Ç",
  middot: "·", plusmn: "±", times: "×", divide: "÷", le: "≤", ge: "≥", beta: "β", alpha: "α", gamma: "γ", mu: "μ",
};
function unescapeHtml(s: string): string {
  // "&LT 1,20" (sem ";") também chega do portal: vira "<1,20" (revisão de 04/12/2026)
  s = s.replace(/&(lt|gt)\s*(?=[\d,.+-])/gi, (_m, e: string) => e.toLowerCase() === "lt" ? "<" : ">");
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    // "&LT;", "&GT;", "&AMP;" em maiúsculas (texto do portal em caixa alta): valem como as minúsculas (revisão de 21/12/2026)
    return ENTIDADES[e] ?? (/^(LT|GT|AMP|QUOT|NBSP|APOS)$/.test(e) ? ENTIDADES[e.toLowerCase()] : undefined) ?? m;
  });
}
/** Remove tags HTML e entidades (&gt; &lt;) e normaliza espaços (limpar() de portal.py). */
function limpar(valor: unknown): string {
  const texto = String(valor ?? "").replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  return unescapeHtml(texto).replace(/\s+/g, " ").trim();
}
/** Lista do jqGrid: o PHP às vezes manda objeto ({"0": …, "1": …}) em vez de array. */
function lista(x: unknown): any[] {
  if (Array.isArray(x)) return x;
  if (x && typeof x === "object") return Object.values(x as Record<string, unknown>);
  return [];
}
const nomes = (o: unknown) => (o && typeof o === "object" ? Object.keys(o as object).slice(0, 30).join(",") : "");
const tipo = (x: unknown) => Array.isArray(x) ? `array(${x.length})` : x && typeof x === "object" ? `objeto(${Object.keys(x as object).length})` : typeof x;
/** Estrutura da resposta, sem conteúdo: só tipos, tamanhos e nomes de campos (nunca dados de paciente). */
function forma(j: any): string {
  if (j === null || typeof j !== "object") return typeof j;
  const r0 = lista(j.rows)[0];
  const c = r0 && typeof r0 === "object" && !Array.isArray(r0) ? r0.cell : undefined;
  let txt = `chaves=${nomes(j).split(",").slice(0, 8).join(",")}; records=${String(j.records ?? "").slice(0, 10)}; total=${String(j.total ?? "").slice(0, 10)}; rows=${tipo(j.rows)}`;
  if (j.rows && typeof j.rows === "object" && !Array.isArray(j.rows)) txt += ` [${nomes(j.rows).slice(0, 60)}]`;
  txt += `; linha=${tipo(r0)}`;
  if (typeof r0 === "string") txt += ` "${limpar(r0).slice(0, 80)}"`;
  if (j.pagination !== undefined) txt += `; pagination=${tipo(j.pagination)}${j.pagination && typeof j.pagination === "object" ? " [" + nomes(j.pagination) + "]" : ""}`;
  if (r0 && typeof r0 === "object" && !Array.isArray(r0)) txt += ` [${nomes(r0)}]`;
  txt += `; cell=${tipo(c)}`;
  if (c && typeof c === "object" && !Array.isArray(c)) txt += ` [${nomes(c)}]`;
  // nº de células das primeiras linhas (título do laudo = 9, resultado = 8 no formato de 05/12/2026)
  const tams = lista(j.rows).slice(0, 12).map((r: any) => { const x = r && typeof r === "object" && !Array.isArray(r) ? r.cell : r; return Array.isArray(x) ? x.length : tipo(x); });
  if (tams.length) txt += `; células=${tams.join(",")}`;
  return txt;
}
/** Linha do jqGrid → {coluna: valor}. Aceita os formatos do jqGrid:
 *  cell como array (o do portal.py), cell como objeto {"0": …}, cell ou a própria linha com os
 *  nomes das colunas (repeatitems: false), ou a linha sendo o próprio array de células. */
function linhaParaDict(row: any, colunas: string[]): Record<string, unknown> {
  const porNome = (o: any) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) return null;
    const mapa = new Map(Object.keys(o).map((k) => [k.toLowerCase(), k]));
    if (!colunas.some((k) => mapa.has(k.toLowerCase()))) return null;
    const d: Record<string, unknown> = {};
    colunas.forEach((k) => { const real = mapa.get(k.toLowerCase()); if (real !== undefined) d[k] = o[real]; });
    return d;
  };
  const porPosicao = (cell: unknown[]) => {
    // multiselect inclui a coluna "cb" no começo: só é tirada quando a 1ª célula é mesmo uma caixinha (vazia, "<input…>", "on").
    // Antes saía pelo tamanho, e uma linha de título de laudo com uma célula a mais ("URE - UREIA" | "ABH" | … | 10 células)
    // perdia o nome: o app ficava sem o laudo e "RESULTADO" da ureia, creatinina e eletrólitos não virava exame (07/12/2026)
    const cb = (x: unknown) => x == null || /^\s*$|<input|checkbox|^\s*(cb|on|off|true|false)\s*$/i.test(String(x));
    const c = cell.length === colunas.length + 1 && cb(cell[0]) ? cell.slice(1) : cell;
    const d: Record<string, unknown> = {};
    colunas.forEach((k, i) => { d[k] = c[i]; });
    return d;
  };
  if (Array.isArray(row)) return porPosicao(row);
  const cell = row && typeof row === "object" ? row.cell : undefined;
  if (cell != null) return porNome(cell) ?? porPosicao(lista(cell));
  return porNome(row) ?? {};
}
/** InfoPac = Base64("idRequisicao||unidade||...") → lista de campos. */
function decodificarInfopac(valor: unknown): string[] {
  // como base64.b64decode do Python (validate=False): ignora caracteres fora do alfabeto base64
  const bruto = limpar(valor).replace(/[^A-Za-z0-9+/]/g, "");
  if (!bruto) return [];
  try {
    const bin = atob(bruto + "=".repeat((4 - (bruto.length % 4)) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))).split("||");
  } catch {
    return [];
  }
}
/** Identificador do pedido para tirar repetições: nº da solicitação + unidade (2º campo do InfoPac) + entrada (revisão de
 *  04/12/2026). Antes era só o nº da solicitação, e dois pedidos com o mesmo número em unidades ou horários diferentes viravam
 *  um só. O 1º campo do InfoPac não serve: é um código cifrado (Payload real, ztmRequisicaoId em base64 de 64 bytes) que pode
 *  mudar a cada listagem, e aí o mesmo pedido pareceria novo em toda página. */
function idPedido(p: Record<string, unknown>): string {
  const sol = limpar(p.Solicita);
  if (!sol) return limpar(p.InfoPac);
  return `${sol}|${decodificarInfopac(p.InfoPac)[1] ?? limpar(p.Unidade)}|${limpar(p.Entrada)}`;
}
/* datas como "aaaa-mm-dd" (sem fuso) */
const isoParaDia = (iso: string) => { const [a, m, d] = iso.split("-").map(Number); return Date.UTC(a, m - 1, d) / 864e5; };
const diaParaIso = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);
const diaParaBr = (n: number) => { const [a, m, d] = diaParaIso(n).split("-"); return `${d}/${m}/${a}`; };
function diaDoPedido(p: Record<string, unknown>): number | null {
  const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(limpar(p.Entrada));
  if (!m) return null;
  const t = Date.UTC(+m[3], +m[2] - 1, +m[1]);
  const dt = new Date(t);
  return dt.getUTCDate() === +m[1] && dt.getUTCMonth() === +m[2] - 1 ? t / 864e5 : null;
}
/** [fim - dias + 1, fim] em janelas de até 90 dias, da mais recente à mais antiga (janelas() de clinica.py). */
function janelas(dias: number, fim: number): [number, number][] {
  const limite = fim - (dias - 1), out: [number, number][] = [];
  while (fim >= limite) {
    const inicio = Math.max(fim - (JANELA_MAX_DIAS - 1), limite);
    out.push([inicio, fim]);
    fim = inicio - 1;
  }
  return out;
}

/* ---------------- sessão HTTP com o portal ---------------- */
type Info = { tks: string; unidade: string; optsA: string; optsB: string; unidades: { valor: string; nome: string }[] };

function decodificar(buf: ArrayBuffer, tipo: string | null): string {
  const cs = /charset=([\w-]+)/i.exec(tipo ?? "")?.[1]?.toLowerCase();
  if (cs && cs !== "utf-8" && cs !== "utf8") { try { return new TextDecoder(cs).decode(buf); } catch { /* segue */ } }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return new TextDecoder("latin1").decode(buf); }
}
function valorDoCampo(html: string, id: string): string {
  const inp = new RegExp(`<input\\b[^>]*\\bid=["']?${id}["']?[^>]*>`, "i").exec(html);
  if (inp) return unescapeHtml(/\bvalue=["']([^"']*)["']/i.exec(inp[0])?.[1] ?? "");
  const sel = new RegExp(`<select\\b[^>]*\\bid=["']?${id}["']?[^>]*>([\\s\\S]*?)</select>`, "i").exec(html);
  if (!sel) return "";
  const opts = opcoes(sel[1]);
  return (opts.find((o) => o.selecionada) ?? opts[0])?.valor ?? "";
}
function opcoes(miolo: string) {
  return [...miolo.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((m) => ({
    valor: unescapeHtml(/\bvalue=["']([^"']*)["']/i.exec(m[1])?.[1] ?? limpar(m[2])),
    nome: limpar(m[2]),
    selecionada: /\bselected\b/i.test(m[1]),
  }));
}

class Sessao {
  registros = 0;
  cookies = new Map<string, string>();
  info: Info | null = null;
  etapa = "login";
  ultimaForma = "";
  formaPedidos = "";
  msgPortal = "";
  formaResultados = "";
  brutos: Record<string, unknown>[] = [];   // pedidos da última listagem, antes do recorte de datas
  ignorouDatas = false;                     // a última listagem trouxe pedidos fora do período pedido
  constructor(private usuario: string, private senha: string) {}

  private guardar(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [par] = c.split(";");
      const i = par.indexOf("=");
      if (i > 0) this.cookies.set(par.slice(0, i).trim(), par.slice(i + 1).trim());
    }
  }
  async pedir(url: string, init: RequestInit = {}): Promise<{ status: number; texto: string }> {
    let alvo = url;
    for (let salto = 0; salto < 5; salto++) {
      const h = new Headers(init.headers);
      h.set("User-Agent", UA);
      if (this.cookies.size) h.set("Cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
      const res = await fetch(alvo, { ...init, headers: h, redirect: "manual", signal: AbortSignal.timeout(25000) });
      this.guardar(res);
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        await res.body?.cancel();
        alvo = new URL(loc, alvo).toString();
        init = { method: "GET" };
        continue;
      }
      return { status: res.status, texto: decodificar(await res.arrayBuffer(), res.headers.get("content-type")) };
    }
    throw new ErroPortal("Redirecionamentos demais no portal.", "REDE");
  }

  async conectar() {
    this.cookies.clear();
    const p1 = await this.pedir(URL_LOGIN);
    if (p1.status >= 400) throw new ErroPortal(`O portal respondeu HTTP ${p1.status} na página inicial.`, "HTTP");
    const form = new URLSearchParams({
      ztmAction: "S", ztmAcesso: "S", ztmCaptcha: "NADA", ztmToken: "",
      ztmLogin: this.usuario, ztmSenha: this.senha, ztmCliente: "", ztmOptLogin: "consultas",
      ztmClienteStatus: "", ztmSitesExternos: "",
    });
    const p2 = await this.pedir(PORTAL + "/laudos/z_login.php", {
      method: "POST", body: form.toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest", Referer: URL_LOGIN, Origin: PORTAL },
    });
    const [codigo, extra = ""] = p2.texto.trim().split("||");
    if (codigo !== "OK") {
      const msg = ERROS_LOGIN[codigo];
      throw new ErroPortal(msg ?? "Resposta inesperada do portal no login.", msg ? codigo : "DESCONHECIDO",
        codigo === "AcessoIpNegado" ? extra.slice(0, 64) : msg ? undefined : p2.texto.trim().slice(0, 80).replace(/\s+/g, " "));
    }
    const p3 = await this.pedir(URL_CONSULTAS, { headers: { Referer: URL_LOGIN } });
    const tks = valorDoCampo(p3.texto, "ztmAcaoTks");
    if (!tks) throw new ErroPortal("Login feito, mas a tela de consulta não trouxe o token de acesso.", "TOKEN");
    const sel = /<select\b[^>]*\bid=["']?ztmUnidade["']?[^>]*>([\s\S]*?)<\/select>/i.exec(p3.texto);
    this.info = {
      tks,
      unidade: valorDoCampo(p3.texto, "ztmUnidade"),
      optsA: valorDoCampo(p3.texto, "ztmOptsMultiplasA"),
      optsB: valorDoCampo(p3.texto, "ztmOptsMultiplasB"),
      unidades: sel ? opcoes(sel[1]).map(({ valor, nome }) => ({ valor, nome })) : [],
    };
  }

  async post(down: string, page: number, rows: number, dados: Record<string, string>, tentativa = 1): Promise<any> {
    if (!this.info) await this.conectar();
    const corpo = new URLSearchParams({
      _search: "false", nd: String(Date.now()), rows: String(rows), page: String(page),
      sidx: "", sord: "asc", ...dados, ztmAcaoTks: this.info!.tks,
    });
    const url = `${URL_DADOS}?${new URLSearchParams({ down, page: String(page), rows: String(rows) })}`;
    const r = await this.pedir(url, {
      method: "POST", body: corpo.toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json, text/javascript, */*; q=0.01", Referer: URL_CONSULTAS, Origin: PORTAL,
      },
    });
    let j: any;
    try {
      if (r.status >= 400) throw new Error("http");
      j = JSON.parse(r.texto);
    } catch {
      // Resposta não-JSON (tela de login / sessão encerrada): refaz o login uma vez.
      if (tentativa === 1) { await this.conectar(); return this.post(down, page, rows, dados, 2); }
      throw new ErroPortal("O portal não devolveu dados válidos mesmo após novo login.", "SESSAO");
    }
    this.ultimaForma = forma(j);
    return j;
  }

  async listarPedidos(prontuario: string, inicio: number, fim: number, unidade: string, nome = "", porPagina = PEDIDOS_POR_PAGINA, maxPaginas = 100) {
    if (!this.info) await this.conectar();
    const dados: Record<string, string> = {
      ztmUnidade: unidade, ztmDataInicio: diaParaBr(inicio), ztmDataFinal: diaParaBr(fim),
      ztmRequisicao: "", ztmSetor: "", ztmPosto: "", ztmProntuario: prontuario, ztmNascimento: "",
      // campo "Nome ▾" da tela: a lista escolhe a coluna (pac_st_nome = nome do paciente) e o texto vai, como a própria
      // tela faz, nos três campos ztmPacNomeA/B/C (Payload real enviado pelo autor, 04/12/2026)
      ztmOptsMultiplasA: this.info!.optsA || "pac_st_nome", ztmOptsMultiplasB: this.info!.optsB || "pac_in_codsus",
      ztmCodMultiplosB: "", ztmPacNomeA: nome, ztmPacNomeB: nome, ztmPacNomeC: nome,
      ztmProcedimento: "", ztmCkImpresso: "N", ztmCkLiberado: "N", ztmCkUrgente: "N",
    };
    // ATENÇÃO: com ztmProntuario preenchido o portal ignora o filtro de datas E a paginação
    // (devolve o histórico inteiro em toda página). Por isso paramos quando nada novo chega
    // e recortamos o período aqui.
    const pedidos: Record<string, unknown>[] = [], vistos = new Set<string>();
    this.registros = 0;
    for (let pagina = 1; pagina <= maxPaginas; pagina++) {
      const j = await this.post("R", pagina, porPagina, dados);
      if (!this.formaPedidos) this.formaPedidos = this.ultimaForma;
      let novos = 0;
      for (const row of lista(j?.rows)) {
        if (typeof row === "string" || typeof row === "number"){ const m = limpar(row); if (m && !this.msgPortal) this.msgPortal = m.slice(0, 200); continue; }
        const p = linhaParaDict(row, COLUNAS_PEDIDO);
        const chave = idPedido(p);
        if (vistos.has(chave)) continue;
        vistos.add(chave); pedidos.push(p); novos++;
      }
      const registros = parseInt(j?.records ?? "0", 10) || 0, paginas = parseInt(j?.total ?? "0", 10) || 0;
      this.registros = Math.max(this.registros, registros);
      // Revisão de 21/12/2026: sem "records" e "total" na resposta, a listagem parava sempre na 1ª página (o que faltava
      // contava como 0 registros e 1 página). Agora esses totais só encerram a leitura quando vêm; sem eles, para quando a
      // página vem incompleta ou sem nada novo (o que também cobre o portal que repete o histórico inteiro em toda página).
      if (novos === 0 || (registros > 0 && pedidos.length >= registros) || (paginas > 0 && pagina >= paginas)) break;
      if (!registros && !paginas && lista(j?.rows).length < porPagina) break;
    }
    this.brutos = pedidos;
    // margem de uma janela inteira (90 dias): um pedido que entrou pouco antes do período e foi liberado dentro dele não conta
    this.ignorouDatas = pedidos.some((p) => { const d = diaDoPedido(p); return d !== null && d < inicio - JANELA_MAX_DIAS; });
    return pedidos.filter((p) => { const d = diaDoPedido(p); return d === null || (inicio <= d && d <= fim); });
  }

  async resultadosDoPedido(infopac: string, unidadeFiltro: string) {
    const campos = decodificarInfopac(infopac);
    if (!campos.length || !campos[0]) throw new ErroPortal("Não foi possível decodificar o identificador do pedido (InfoPac).");
    const unidade = campos.length > 1 && /^\d+$/.test(campos[1]) ? campos[1] : unidadeFiltro;
    const j = await this.post("D", 1, 10000, {
      ztmRequisicaoId: campos[0], ztmUnidadeCod: unidade, ztmSetorCod: "", ztmGrava: "S",
      ztmCkImpresso: "N", ztmCkLiberado: "N", ztmCheckGridOcultaIngressos: "N", ztmOrder: "",
    });
    if (!this.formaResultados) this.formaResultados = this.ultimaForma;
    // Revisão de 21/12/2026: linha que é só um texto (mensagem do portal no lugar da grade) não vira resultado vazio; o texto
    // segue como "mensagem" do pedido. As colunas "Omite" e "TemObs" passam a ser devolvidas (o app as mostra no diagnóstico
    // da extração; até aqui só se viu "N" em "Omite").
    const linhas: Record<string, string>[] = []; let mensagem = "";
    for (const row of lista(j?.rows)) {
      if (typeof row === "string" || typeof row === "number") { const m = limpar(row); if (m && !mensagem) mensagem = m.slice(0, 200); continue; }
      const d = linhaParaDict(row, COLUNAS_RESULTADO);
      linhas.push({ Parametro: limpar(d.Parametro), Result: limpar(d.Result), Calcu: limpar(d.Calcu), Unidmed: limpar(d.Unidmed), Flegui: limpar(d.Flegui),
        Omite: limpar(d.Omite), TemObs: limpar(d.TemObs) });
    }
    return { linhas, mensagem };
  }
}

/* confere se quem chama é um usuário logado no Anamnesia */
async function usuarioLogado(req: Request): Promise<boolean> {
  const auth = req.headers.get("authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const base = Deno.env.get("SUPABASE_URL");
  if (!base || !/^Bearer\s+\S+/.test(auth)) return false;
  try {
    const r = await fetch(`${base}/auth/v1/user`, { headers: { apikey, Authorization: auth }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return false;
    const u = await r.json();
    return !!(u && u.id);
  } catch {
    return false;
  }
}

/* ---------------- ações ---------------- */
async function acaoLogin(s: Sessao) {
  await s.conectar();
  return { ok: true, unidade: s.info!.unidade, unidades: s.info!.unidades };
}

async function acaoPedidos(s: Sessao, b: any) {
  const prontuario = String(b.prontuario ?? "").replace(/\D/g, "");
  if (!prontuario) throw new ErroPortal("Prontuário deve conter apenas números.", "ENTRADA");
  const dias = Math.min(MAX_DIAS, Math.max(1, parseInt(b.dias, 10) || 30));
  const fimIso = /^\d{4}-\d{2}-\d{2}$/.test(b.fim ?? "") ? b.fim : new Date().toISOString().slice(0, 10);
  await s.conectar();
  s.etapa = "pedidos";
  const unidade = String(b.unidade ?? "") || s.info!.unidade;
  const jan = janelas(dias, isoParaDia(fimIso));
  const pedidos: Record<string, unknown>[] = [], lidos = new Set<string>();
  const poe = (p: Record<string, unknown>) => { const chave = idPedido(p); if (!lidos.has(chave)) { lidos.add(chave); pedidos.push(p); } };
  const limite = jan[jan.length - 1][0], ultimo = jan[0][1];
  for (const [inicio, fim] of jan) {
    for (const p of await s.listarPedidos(prontuario, inicio, fim, unidade)) poe(p);
    // com prontuário o portal costuma ignorar as datas e mandar o histórico inteiro: aí a 1ª janela já basta e as outras
    // só repetiriam a mesma lista (antes, 1 ano = 5 listagens iguais; 10 anos = 41)
    if (s.ignorouDatas) {
      for (const p of s.brutos) { const d = diaDoPedido(p); if (d === null || (limite <= d && d <= ultimo)) poe(p); }
      break;
    }
  }
  return {
    ok: true, unidade, unidades: s.info!.unidades, janelas: jan.length, forma: s.formaPedidos, mensagem: s.msgPortal || undefined,
    pedidos: pedidos.map((p) => ({
      solicitacao: limpar(p.Solicita), entrada: limpar(p.Entrada), prontuario: limpar(p.Prontuario), nome: limpar(p.Nome),
      sexo: limpar(p.Sexo), sexoDesc: limpar(p.SexoDesc), status: limpar(p.Status), infopac: limpar(p.InfoPac),
    })),
  };
}

/* procura pacientes pelo nome (ou confere um prontuário) e agrupa os pedidos por prontuário */
const semAcento = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
function agruparPacientes(pedidos: Record<string, unknown>[]) {
  const por = new Map<string, any>();
  for (const p of pedidos) {
    const pront = limpar(p.Prontuario).replace(/\D/g, "");
    if (!pront) continue;
    const d = diaDoPedido(p) ?? -1;
    const x = por.get(pront) ?? { prontuario: pront, pedidos: 0, _d: -2 };
    x.pedidos++;
    if (d >= x._d) Object.assign(x, { _d: d, nome: limpar(p.Nome), idade: limpar(p.Idade), sexo: limpar(p.SexoDesc) || limpar(p.Sexo), nascimento: limpar(p.Nascimento), ultimo: limpar(p.Entrada) });
    por.set(pront, x);
  }
  return [...por.values()].sort((a, b) => b._d - a._d).map(({ _d, ...x }) => x);
}
async function acaoPacientes(s: Sessao, b: any) {
  await s.conectar();
  s.etapa = "pacientes";
  const unidade = String(b.unidade ?? "") || s.info!.unidade;
  const fimIso = /^\d{4}-\d{2}-\d{2}$/.test(b.fim ?? "") ? b.fim : new Date().toISOString().slice(0, 10);
  const prontuario = String(b.prontuario ?? "").replace(/\D/g, "");
  if (prontuario) {
    // com prontuário o portal devolve o histórico inteiro (ignora as datas): basta uma janela
    const fim = isoParaDia(fimIso);
    const lista_ = await s.listarPedidos(prontuario, fim - (MAX_DIAS - 1), fim, unidade);
    return { ok: true, unidade, unidades: s.info!.unidades, pacientes: agruparPacientes(lista_).filter((x) => x.prontuario === prontuario), mensagem: s.msgPortal || undefined };
  }
  const nome = String(b.nome ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  const alvo = semAcento(nome).split(" ").filter(Boolean);
  if (alvo.join("").length < 3) throw new ErroPortal("Digite ao menos 3 letras do nome.", "ENTRADA");
  const dias = Math.min(180, Math.max(1, parseInt(b.dias, 10) || 30));
  const jan = janelas(dias, isoParaDia(fimIso));
  const confere = (p: Record<string, unknown>) => { const n = " " + semAcento(limpar(p.Nome)) + " "; return alvo.every((w) => n.includes(" " + w)); };
  // 1º o nome como foi digitado (em maiúsculas); sem resultado, só o 1º nome (o portal compara pelo começo do nome);
  // sem resultado e com acento, sem os acentos. O recorte final (todas as palavras) é feito aqui.
  const up = nome.toUpperCase(), tentativas = [...new Set([up, up.split(" ")[0], semAcento(up), semAcento(up).split(" ")[0]])];
  let achados: Record<string, unknown>[] = [], vieram = 0;
  for (const t of tentativas) {
    const todos: Record<string, unknown>[] = [];
    for (const [inicio, fim] of jan) todos.push(...await s.listarPedidos("", inicio, fim, unidade, t, 100, 8));
    vieram = todos.length;
    achados = todos.filter(confere);
    if (achados.length) break;
  }
  const pacientes = agruparPacientes(achados);
  return {
    ok: true, unidade, unidades: s.info!.unidades, dias, pacientes: pacientes.slice(0, 40), mais: pacientes.length > 40,
    // o portal devolveu pedidos, mas nenhum com esse nome: provavelmente não aplicou o filtro de nome
    naoFiltrou: !achados.length && vieram > 0, vieram, forma: s.formaPedidos, mensagem: s.msgPortal || undefined,
  };
}

async function acaoResultados(s: Sessao, b: any) {
  const lote = Array.isArray(b.pedidos) ? b.pedidos.slice(0, MAX_PEDIDOS_POR_LOTE) : [];
  if (!lote.length) throw new ErroPortal("Nenhum pedido informado.", "ENTRADA");
  await s.conectar();
  s.etapa = "resultados";
  const unidade = String(b.unidade ?? "") || s.info!.unidade;
  const out = [];
  for (const p of lote) {
    const infopac = String(p?.infopac ?? "");
    try {
      const r = await s.resultadosDoPedido(infopac, unidade);
      out.push({ infopac, linhas: r.linhas, mensagem: r.mensagem || undefined });
    } catch (e) {
      out.push({ infopac, erro: e instanceof ErroPortal ? e.message : "Falha ao ler o pedido." });
    }
  }
  return { ok: true, resultados: out, forma: s.formaResultados };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { ok: false, erro: "Use POST." });
  if (!(await usuarioLogado(req))) return json(req, 401, { ok: false, erro: "Entre na sua conta do Anamnesia para usar esta função." });

  let b: any = {};
  try { b = await req.json(); } catch { /* corpo inválido */ }
  const usuario = String(b?.usuario ?? "").trim(), senha = String(b?.senha ?? "");
  if (!usuario || !senha) return json(req, 400, { ok: false, erro: "Informe usuário e senha do portal." });

  const s = new Sessao(usuario, senha);
  const inicio = Date.now();
  try {
    const acao = String(b.acao ?? "login");
    const r = acao === "pedidos" ? await acaoPedidos(s, b)
      : acao === "resultados" ? await acaoResultados(s, b)
      : acao === "pacientes" ? await acaoPacientes(s, b)
      : acao === "login" ? await acaoLogin(s)
      : null;
    if (!r) return json(req, 400, { ok: false, erro: "Ação desconhecida." });
    return json(req, 200, { ...r, ms: Date.now() - inicio });
  } catch (e) {
    if (e instanceof ErroPortal) return json(req, 200, { ok: false, codigo: e.codigo, erro: e.message, detalhe: e.detalhe });
    const msg = e instanceof Error ? e.message : String(e);
    const tempo = /timed out|timeout|abort/i.test(msg);
    const rede = tempo || /fetch|network|connect|dns|error sending request|tls|certificate|reset/i.test(msg);
    if (rede) return json(req, 200, { ok: false, codigo: "REDE", erro: tempo ? "O portal não respondeu a tempo." : "Falha de rede ao falar com o portal.", detalhe: msg.slice(0, 120) });
    return json(req, 200, {
      ok: false, codigo: "INTERNO", erro: `Erro ao interpretar a resposta do portal (etapa: ${s.etapa}).`,
      detalhe: `${msg.slice(0, 100)} · ${s.ultimaForma || "sem resposta de dados"}`,
    });
  }
});

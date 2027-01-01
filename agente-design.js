/* =====================================================================================================
   AGENTE DE DESIGN — editor visual do site, sem IA, sem dependências e sem internet.

   Como abrir:  acrescente ?design ao endereço do site, ou Ctrl+Alt+D, ou AgenteDesign.abrir()
   Como instalar: no <head>, DEPOIS do </style>:
       <script src="design.js"></script>
       <script src="agente-design.js" data-repo="dono/repositorio" data-ramo="main"></script>

   Garantias (não remover):
   1. Tudo é emitido dentro de "@media screen": a impressão sai sempre como no site original.
   2. As folhas de impressão vistas na tela (SITE.papel) mantêm a fonte original, porque o site pagina medindo o texto.
   3. Conteúdo clínico, avisos e campos (SITE.areas, SITE.itens) podem mudar de cor, mas não podem ser escondidos.
   4. O design guarda só cores, medidas, seletores e o texto digitado em "Adicionar". Nunca lê texto da tela para o arquivo
      publicado: a tela pode ter nome de paciente e o repositório é público.
   5. Nada é enviado: o rascunho fica no localStorage e a publicação é feita por você, no GitHub.
   Compatível com Chromium 86.
   ===================================================================================================== */
(function () {
"use strict";
if (window.AgenteDesign) return;

const TAG = document.currentScript;
const REPO = (TAG && TAG.dataset.repo) || "", RAMO = (TAG && TAG.dataset.ramo) || "main", ARQUIVO = "design.js";
const CHAVE = "agente-design-rascunho-v1";
const raiz = document.documentElement;

/* ---------- o que o agente sabe sobre o site (ajuste aqui se o site mudar) ---------- */
const SITE = {
  // papel da cor → variáveis CSS do site
  vars: { fundo: ["--bg"], cartao: ["--card"], texto: ["--ink"], suave: ["--muted"], linha: ["--line"], principal: ["--accent"],
          destaque: ["--coral"], apoio: ["--teal", "--focus"], faixa: ["--band"], campo: ["--field"] },
  fonteOriginal: 'Verdana,Geneva,"DejaVu Sans",sans-serif',
  cartoes: ".hm-card,.h-card,.ex-card,.pcard,.hm-pop,.ls-mod",
  pilulas: ".h-go,.hm-pill,.sc-pill,.ex-go,.ex-add-pac,.ex-p2-go,.ex-p3-volta,nav.jump a,.filters button",
  botoesFortes: ".btn.primary,.ex-go,.ex-p2-go",
  titulos: ".h-title,.hm-ola,.ex-h1,.h-step-t,.hm-t,.hm-brand,.vtitle",
  titulosGrandes: ".h-title .brandname,.hm-ola,.ex-h1",
  brilho: ".h-title .brandname,.hm-ola span",
  // o tamanho do texto não mexe em exames (#ex) nem em folhas (#fd): as duas telas medem o texto para imprimir
  escala: ".home-in,header.top,#privacy,#list,#form,#rx,#ps,#alta,#interc,#ck,#sc,#med,footer.refs,.bottom",
  papel: "#rxPrint,#psPrint,#fdPrint,#faMed,#mgPrint,.fd-sheet,.mg-pac,.mg-papel,.fa-pag,.fa-papel,#exPrev",
  // prévias de folha que herdam a letra da página: ficam com a original. As outras folhas já definem a própria letra
  papelHerda: "#fd .fd-sheet,#fd .mg-pac,#fd .mg-papel,#exPrev",
  // dentro destas áreas nada pode ser escondido nem receber elementos novos
  areas: "#form,#rx,#ps,#alta,#interc,#ck,#fd,#cards,#exVer,#exSel,#exFolhaBox,#exPrev,#exFila,#exBio,#medCalc,#medDva,#medEsq,#medPacBox,#scPainel,#lock,#homeLogin,dialog",
  // estes itens (ou qualquer coisa que os contenha) não podem ser escondidos
  itens: "input,select,textarea,[aria-live],[role=status],.notice,.warn,.rx-warn,.med-erro,.ck-alert,.imv-aviso,.nova-versao,.med-nota,.sc-ref,#homeGo,#homeNoLogin,#homeMenuStep,#medErro,.bottom,footer.refs,#refList"
};

/* ---------- cores ---------- */
const HEX = /^#[0-9a-f]{6}$/i;
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const hex = a => "#" + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const mistura = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
const rgba = (h, a) => "rgba(" + rgb(h).join(",") + "," + a + ")";
const lum = h => { const c = rgb(h).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]; };
const contraste = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
const ehEscura = h => lum(h) < .18;
const sobre = h => contraste("#FFFFFF", h) >= contraste("#0B0F14", h) ? "#FFFFFF" : "#0B0F14";
// aproxima do preto ou do branco até a cor ser legível sobre todos os fundos dados
function legivel(cor, fundos, min) {
  const pior = c => Math.min.apply(null, fundos.map(f => contraste(c, f)));
  const alvo = pior("#FFFFFF") > pior("#000000") ? "#FFFFFF" : "#000000";
  for (let t = 0; t <= 1.0001; t += .04) { const c = mistura(cor, alvo, Math.min(1, t)); if (pior(c) >= min) return c; }
  return alvo;
}

/* ---------- opções de forma ---------- */
const FONTES = {
  verdana: ["Verdana (a do site)", SITE.fonteOriginal],
  moderna: ["Moderna", '"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif'],
  tecnica: ["Técnica", 'Bahnschrift,"DIN Alternate","Roboto Condensed","Segoe UI",Roboto,sans-serif'],
  maquina: ["Máquina de código", 'Consolas,"Cascadia Mono",Menlo,"Roboto Mono","Droid Sans Mono",monospace'],
  serifada: ["Serifada", 'Georgia,"Noto Serif","Times New Roman",serif'],
  livro: ["Livro antigo", '"Palatino Linotype",Palatino,"Book Antiqua",Georgia,"Noto Serif",serif'],
  humana: ["Arredondada", '"Trebuchet MS","Nunito Sans","Segoe UI",Roboto,sans-serif']
};
const FORMA = {
  fonte: { nome: "Letra dos textos", op: Object.keys(FONTES).map(k => [k, FONTES[k][0]]) },
  fonteTitulos: { nome: "Letra dos títulos", op: Object.keys(FONTES).map(k => [k, FONTES[k][0]]) },
  escala: { nome: "Tamanho de tudo", min: 90, max: 120, un: "%", padrao: 100 },
  cantos: { nome: "Cantos arredondados", min: 0, max: 24, un: " px", padrao: 10 },
  botoes: { nome: "Botões", op: [["pilula", "Ovais, como no site"], ["cantos", "Com os cantos dos cartões"]] },
  sombra: { nome: "Relevo dos cartões", op: [["nenhuma", "Só contorno"], ["suave", "Sombra suave"], ["forte", "Sombra forte"], ["neon", "Brilho neon"]] },
  fundo: { nome: "Textura do fundo", op: [["liso", "Liso"], ["degrade", "Degradê"], ["grade", "Grade"], ["pontos", "Pontos"], ["linhas", "Linhas de tela antiga"]] },
  titulos: { nome: "Títulos grandes", op: [["normal", "Normais"], ["maiusculas", "Em maiúsculas"]] }
};

/* ---------- estilos prontos ---------- */
const P = (fundo, cartao, texto, suave, linha, principal, destaque, apoio, faixa, campo) => {
  const o = { fundo, cartao, texto, suave, linha, principal, destaque, apoio, faixa, campo };
  Object.keys(o).forEach(k => o[k] = "#" + o[k]); return o;
};
const TEMAS = {
  original: { nome: "Original", desc: "O visual atual do site", modo: "auto", forma: {},
    claro: P("EEF2F6", "FFFFFF", "1B2A41", "5B6B7F", "D9E0E8", "1F3A5F", "E4705C", "2F6E73", "E3ECF5", "FFFFFF"),
    escuro: P("0F151B", "172029", "E4EAF0", "98A7B5", "2C3945", "9CC0E6", "F08C78", "7DBFC3", "1C2B3B", "111920") },
  tecnologico: { nome: "Tecnológico", desc: "Azul vivo, grade fina", modo: "auto",
    forma: { fonte: "moderna", fonteTitulos: "tecnica", cantos: 8, botoes: "cantos", sombra: "suave", fundo: "grade" },
    claro: P("F3F6FB", "FFFFFF", "0B1526", "51607A", "D5DEEC", "1456E0", "0A7891", "0F766E", "E4EDFC", "FFFFFF"),
    escuro: P("0A0F1A", "121A2B", "E6EDF8", "93A4BF", "24314A", "5EA2FF", "2DD4BF", "38BDF8", "18243B", "0D1524") },
  classico: { nome: "Clássico", desc: "Papel creme, vinho, serifa", modo: "auto",
    forma: { fonte: "serifada", fonteTitulos: "livro", cantos: 3, botoes: "cantos", sombra: "nenhuma", fundo: "liso" },
    claro: P("F6F1E7", "FFFDF8", "2B2118", "6B5B49", "E0D5C1", "6B2737", "8F5310", "3F5B46", "EFE5D3", "FFFEFB"),
    escuro: P("1A1613", "241E1A", "F1E8DB", "B8A996", "40362E", "E2A9A0", "D9A860", "A3C2A6", "322923", "1D1815") },
  cyberpunk: { nome: "Cyberpunk", desc: "Neon ciano e rosa no escuro", modo: "escuro",
    forma: { fonte: "tecnica", fonteTitulos: "maquina", cantos: 2, botoes: "cantos", sombra: "neon", fundo: "linhas", titulos: "maiusculas" },
    claro: P("F4F0FF", "FFFFFF", "1A0B2E", "62527F", "D9CCF5", "7A00D6", "C40065", "00707F", "ECE2FF", "FFFFFF"),
    escuro: P("0A0614", "140C26", "F2ECFF", "A99BC9", "3A2466", "00F0FF", "FF4DA6", "F9F002", "1E1238", "0E0820") },
  minimalista: { nome: "Minimalista", desc: "Preto, branco e espaço", modo: "auto",
    forma: { fonte: "moderna", fonteTitulos: "moderna", cantos: 6, botoes: "cantos", sombra: "nenhuma", fundo: "liso" },
    claro: P("FAFAFA", "FFFFFF", "111111", "636363", "E2E2E2", "111111", "444444", "444444", "F0F0F0", "FFFFFF"),
    escuro: P("0E0E0E", "171717", "F2F2F2", "A3A3A3", "2E2E2E", "F2F2F2", "CFCFCF", "CFCFCF", "232323", "121212") },
  acolhedor: { nome: "Acolhedor", desc: "Terracota e verde, suave", modo: "auto",
    forma: { fonte: "humana", fonteTitulos: "humana", cantos: 18, botoes: "pilula", sombra: "suave", fundo: "degrade" },
    claro: P("FBF5F0", "FFFFFF", "3A2A24", "775F55", "EBDDD3", "9C4A2F", "B04F24", "4A694D", "F6E7DC", "FFFFFF"),
    escuro: P("1B1512", "261E1A", "F5EAE3", "C0A99D", "43352E", "F0A988", "F2926B", "A5C7A3", "35291F", "1F1815") },
  contraste: { nome: "Alto contraste", desc: "Leitura mais fácil", modo: "auto",
    forma: { cantos: 6, botoes: "cantos", sombra: "nenhuma", fundo: "liso" },
    claro: P("FFFFFF", "FFFFFF", "000000", "333333", "767676", "00327D", "A30000", "004D40", "E8EEF8", "FFFFFF"),
    escuro: P("000000", "0A0A0A", "FFFFFF", "D6D6D6", "8A8A8A", "FFD60A", "FF9F7A", "7DE8E0", "1F1F1F", "000000") }
};
const PAPEIS = { fundo: "Fundo da página", cartao: "Cartões e caixas", texto: "Texto", suave: "Texto secundário", principal: "Cor principal (botões, títulos)",
  destaque: "Destaque", apoio: "Apoio (detalhes)", faixa: "Faixas e seleção", linha: "Linhas e bordas", campo: "Campos de digitar" };

/* ---------- aparência de um elemento ---------- */
const SOMBRAS = { nenhuma: "none", suave: "0 2px 10px rgba(0,0,0,.12)", forte: "0 10px 30px rgba(0,0,0,.28)", neon: "0 0 0 1px var(--accent,#00F0FF),0 0 18px var(--accent,#00F0FF)" };
const num = (a, b) => v => typeof v === "number" && isFinite(v) && v >= a && v <= b;
const cor = v => typeof v === "string" && HEX.test(v);
const um = o => v => typeof v === "string" && Object.prototype.hasOwnProperty.call(o, v);
const ALINHA = { left: "Esquerda", center: "Centro", right: "Direita" };
const PROPS = {
  esconder: { ok: v => v === true, css: () => "display:none!important" },
  cor: { ok: cor, css: v => "color:" + v + "!important" },
  fundo: { ok: cor, css: v => "background:" + v + "!important" },
  fonte: { ok: um(FONTES), css: v => "font-family:" + FONTES[v][1] + "!important" },
  tamanho: { ok: num(10, 64), css: v => "font-size:" + v + "px!important" },
  peso: { ok: num(300, 900), css: v => "font-weight:" + v + "!important" },
  alinhar: { ok: um(ALINHA), css: v => "text-align:" + v + "!important" },
  cantos: { ok: num(0, 60), css: v => "border-radius:" + v + "px!important" },
  espaco: { ok: num(0, 60), css: v => "padding:" + v + "px!important" },
  borda: { ok: cor, css: (v, p) => "border:" + (p.bordaLargura || 2) + "px solid " + v + "!important" },
  bordaLargura: { ok: num(1, 10), css: () => "" },
  sombra: { ok: um(SOMBRAS), css: v => "box-shadow:" + SOMBRAS[v] + "!important" }
};
const TIPOS = { titulo: "Título", texto: "Texto", aviso: "Faixa de aviso", botao: "Botão com link", imagem: "Imagem", linha: "Linha divisória", espaco: "Espaço vazio" };
const POSICOES = { antes: "Antes de", depois: "Depois de", dentro: "Dentro, no fim de" };

/* ---------- estado: conferido sempre que entra (arquivo publicado, rascunho ou edição) ---------- */
const vazio = () => ({ v: 1, tema: "original", modo: "auto", cores: { claro: {}, escuro: {} }, forma: {}, elementos: [], novos: [] });
const copia = o => JSON.parse(JSON.stringify(o));
const seletorOk = s => typeof s === "string" && s.length < 400 && /^[#.a-z][\w\-#.\s>:()="[\]]*$/i.test(s) && (() => { try { document.createDocumentFragment().querySelector(s); return true; } catch (e) { return false; } })();
const linkOk = u => typeof u === "string" && u.length < 600 && (/^(https:\/\/|mailto:|tel:)[^\s"'<>]+$/i.test(u) || /^(#|\.\/|\?)[^\s"'<>]*$/.test(u));
const imagemOk = u => typeof u === "string" && u.length < 420000 && /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(u);
function limpaProps(p) {
  const r = {}; if (p && typeof p === "object") Object.keys(PROPS).forEach(k => { if (k in p && PROPS[k].ok(p[k])) r[k] = p[k]; }); return r;
}
function limpa(e) {
  const r = vazio(); if (!e || typeof e !== "object") return r;
  if (um(TEMAS)(e.tema)) r.tema = e.tema;
  if (["auto", "claro", "escuro"].includes(e.modo)) r.modo = e.modo;
  ["claro", "escuro"].forEach(m => { const c = (e.cores || {})[m] || {}; Object.keys(PAPEIS).forEach(k => { if (cor(c[k])) r.cores[m][k] = c[k].toUpperCase(); }); });
  Object.keys(FORMA).forEach(k => { const v = (e.forma || {})[k], f = FORMA[k]; if (f.op ? f.op.some(o => o[0] === v) : num(f.min, f.max)(v)) r.forma[k] = v; });
  (Array.isArray(e.elementos) ? e.elementos : []).slice(0, 300).forEach(x => {
    if (!x || !seletorOk(x.s)) return; const p = limpaProps(x.p); if (Object.keys(p).length) r.elementos.push({ s: x.s, p });
  });
  (Array.isArray(e.novos) ? e.novos : []).slice(0, 60).forEach(x => {
    if (!x || !um(TIPOS)(x.tipo) || !um(POSICOES)(x.pos) || !seletorOk(x.alvo) || !/^n[a-z0-9]{1,12}$/.test(x.id)) return;
    const n = { id: x.id, tipo: x.tipo, alvo: x.alvo, pos: x.pos };
    if (typeof x.texto === "string") n.texto = x.texto.slice(0, 600);
    if (linkOk(x.link)) n.link = x.link;
    if (imagemOk(x.imagem)) n.imagem = x.imagem;
    if (x.tipo === "imagem" && !n.imagem) return;
    r.novos.push(n);
  });
  return r;
}
const publicado = limpa(window.AGENTE_DESIGN);
function leRascunho() { try { const t = localStorage.getItem(CHAVE); return t ? limpa(JSON.parse(t)) : null; } catch (e) { return null; } }
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
let rascunhoFalhou = false;
function guarda() {
  try { if (igual(st, publicado)) localStorage.removeItem(CHAVE); else localStorage.setItem(CHAVE, JSON.stringify(st)); rascunhoFalhou = false; }
  catch (e) { rascunhoFalhou = true; }
}
let st = leRascunho() || copia(publicado);

/* ---------- do estado para o CSS ---------- */
const midiaEscura = window.matchMedia("(prefers-color-scheme: dark)");
const modoDe = e => e.modo === "auto" ? (midiaEscura.matches ? "escuro" : "claro") : e.modo;
const coresDe = (e, m) => Object.assign({}, TEMAS[e.tema][m || modoDe(e)], e.cores[m || modoDe(e)]);
const formaDe = e => Object.assign({}, TEMAS[e.tema].forma, e.forma);
const mudaPaleta = e => e.tema !== "original" || e.modo !== "auto" || Object.keys(e.cores.claro).length + Object.keys(e.cores.escuro).length > 0;

// o site já tem ajustes para o modo escuro do aparelho; aqui eles são repetidos para valer também quando o escuro vem do agente
function espelhoEscuro() {
  let r = "";
  Array.from(document.styleSheets).forEach(f => {
    if (f.ownerNode === estilo) return;
    let regras; try { regras = f.cssRules; } catch (e) { return; }
    Array.from(regras || []).forEach(m => {
      if (!m.media || !/prefers-color-scheme:\s*dark/.test(m.media.mediaText)) return;
      Array.from(m.cssRules).forEach(x => { if (x.selectorText && x.selectorText.includes(':root:not([data-theme="light"])'))
        r += x.cssText.split(':root:not([data-theme="light"])').join(':root[data-ad="escuro"]') + "\n"; });
    });
  });
  return r;
}
const cada = (lista, pre, suf) => lista.split(",").map(s => (pre || "") + s + (suf || "")).join(",");
function geraCss(e) {
  let css = "";
  const c = coresDe(e), f = formaDe(e), R = ":root[data-ad-forma] ";
  if (mudaPaleta(e)) {
    css += espelhoEscuro() + ":root[data-ad]{" + Object.keys(SITE.vars).map(k => SITE.vars[k].map(v => v + ":" + c[k]).join(";")).join(";")
      + ";--accent-ink:" + sobre(c.principal) + ";--steel:" + mistura(c.principal, c.cartao, .6) + ";--calc-bg:" + mistura(c.campo, c.faixa, .6)
      + ";color-scheme:" + (ehEscura(c.cartao) ? "dark" : "light") + "}\n"
      // no CSS do site: branco fixo sobre o destaque e cinza fixo nos campos
      + cada(".sc-n,.ex-bio-it .mais,.rxm-gh .n", ":root[data-ad] ") + "{color:" + sobre(c.destaque) + "}\n:root[data-ad] #med .med-vazio .sc-n{background:var(--band);color:var(--ink)}\n"
      + ":root[data-ad] .rxm-vis .btn.on{color:var(--accent-ink)}\n"
      + cada(".ex-inp,.ex-fila li", ":root[data-ad] ") + "{background:var(--field);border-color:var(--line)}\n";
  }
  if (f.fonte) css += R + "body{font-family:" + FONTES[f.fonte][1] + "}\n" + cada(SITE.papelHerda, R) + "{font-family:" + SITE.fonteOriginal + "}\n";
  if (f.fonteTitulos) css += cada(SITE.titulos, R) + "{font-family:" + FONTES[f.fonteTitulos][1] + "}\n";
  if (f.escala && f.escala !== 100) css += cada(SITE.escala, R) + "{zoom:" + f.escala / 100 + "}\n";
  if (f.cantos != null) css += ":root[data-ad-forma]{--radius:" + f.cantos + "px}\n" + cada(SITE.cartoes + ",.ex-inp,.ex-fila-box", R) + "{border-radius:" + f.cantos + "px}\n";
  if (f.botoes === "cantos") css += cada(SITE.pilulas, R) + "{border-radius:var(--radius)}\n";
  if (f.sombra) {
    css += cada(SITE.cartoes, R) + "{" + ({
      nenhuma: "box-shadow:none;border:1px solid var(--line)",
      suave: "box-shadow:0 2px 12px rgba(0,0,0,.10)",
      forte: "box-shadow:0 12px 32px rgba(0,0,0,.26)",
      neon: "box-shadow:0 0 0 1px " + rgba(c.principal, .55) + ",0 0 20px " + rgba(c.principal, .22)
    })[f.sombra] + "}\n";
    if (f.sombra === "neon") css += cada(SITE.botoesFortes, R) + "{box-shadow:0 0 16px " + rgba(c.principal, .5) + "}\n"
      + cada(SITE.brilho, R) + "{text-shadow:0 0 18px " + rgba(c.destaque, .55) + "}\n" + cada(SITE.cartoes, R, ":hover") + "{box-shadow:0 0 0 1px " + c.destaque + ",0 0 26px " + rgba(c.destaque, .4) + "}\n";
  }
  if (f.titulos === "maiusculas") css += cada(SITE.titulosGrandes, R) + "{text-transform:uppercase;letter-spacing:.02em}\n";
  const tex = { degrade: "linear-gradient(160deg," + c.fundo + " 30%," + mistura(c.fundo, c.principal, .14) + ")",
    grade: "linear-gradient(" + rgba(c.principal, .07) + " 1px,transparent 1px),linear-gradient(90deg," + rgba(c.principal, .07) + " 1px,transparent 1px)",
    pontos: "radial-gradient(" + rgba(c.principal, .2) + " 1.2px,transparent 1.4px)",
    linhas: "repeating-linear-gradient(0deg," + rgba(c.principal, .05) + " 0 1px,transparent 1px 4px)" }[f.fundo];
  if (tex) css += cada("body,.home", R) + "{background-image:" + tex + ({ grade: ";background-size:34px 34px", pontos: ";background-size:22px 22px", degrade: ";background-attachment:fixed" }[f.fundo] || "") + "}\n";
  e.elementos.forEach(x => {
    if (x.p.esconder && recusados.has(x.s)) return;
    css += x.s + "{" + Object.keys(x.p).map(k => PROPS[k].css(x.p[k], x.p)).filter(Boolean).join(";") + "}\n";
  });
  if (e.novos.length) css += "ad-novo{display:block;max-width:100%;margin:12px 0;color:var(--ink,inherit);overflow-wrap:anywhere}ad-novo[hidden]{display:none}"
    + "ad-novo[data-tipo=titulo]{font-size:1.4rem;font-weight:700;line-height:1.25}"
    + "ad-novo[data-tipo=texto],ad-novo[data-tipo=aviso]{white-space:pre-line}"
    + "ad-novo[data-tipo=aviso]{background:var(--band,#eee);border-left:4px solid var(--accent,#333);border-radius:var(--radius,8px);padding:10px 14px}"
    + "ad-novo[data-tipo=botao]{width:fit-content;background:var(--accent,#333);color:var(--accent-ink,#fff);border-radius:var(--radius,8px);font-weight:600}"
    + "ad-novo[data-tipo=botao] a{display:block;padding:10px 18px;color:inherit;text-decoration:none}"
    + "ad-novo img{display:block;max-width:100%;height:auto;border-radius:inherit}"
    + "ad-novo[data-tipo=linha]{height:1px;background:var(--line,#ccc);margin:18px 0}ad-novo[data-tipo=espaco]{height:28px;margin:0}\n";
  return (css ? "@media screen{\n" + css + "}\n" : "") + "@media print{ad-novo{display:none!important}}";
}

const estilo = document.createElement("style"); estilo.id = "agente-design-css";
const temaAntes = raiz.getAttribute("data-theme");
const metaCor = document.querySelector('meta[name="theme-color"]'), metaAntes = metaCor && metaCor.content;
const recusados = new Set();
function aplica(e) {
  // a base clara do site fica fixa e as cores do agente entram por cima, só na tela: na impressão, sobra a base clara
  if (mudaPaleta(e)) { raiz.setAttribute("data-theme", "light"); raiz.setAttribute("data-ad", ehEscura(coresDe(e).cartao) ? "escuro" : "claro"); }
  else { raiz.removeAttribute("data-ad"); if (temaAntes == null) raiz.removeAttribute("data-theme"); else raiz.setAttribute("data-theme", temaAntes); }
  if (Object.keys(formaDe(e)).length) raiz.setAttribute("data-ad-forma", ""); else raiz.removeAttribute("data-ad-forma");
  const css = geraCss(e); if (estilo.textContent !== css) estilo.textContent = css;
  if (metaCor) metaCor.content = mudaPaleta(e) ? (modoDe(e) === "escuro" ? coresDe(e).cartao : coresDe(e).principal) : metaAntes;
  poeNovos(e);
}
(document.head || raiz).appendChild(estilo);

/* ---------- elementos adicionados ---------- */
let novosNaTela = "";
function poeNovos(e) {
  if (!document.body) return;
  const marca = JSON.stringify(e.novos);
  if (marca === novosNaTela && document.querySelectorAll("ad-novo").length === e.novos.length) return;
  document.querySelectorAll("ad-novo").forEach(x => x.remove());
  novosNaTela = marca;
  e.novos.forEach(n => {
    const alvo = document.querySelector(n.alvo); if (!alvo || alvo.closest(SITE.areas)) return;
    const x = document.createElement("ad-novo"); x.id = "ad-" + n.id; x.dataset.tipo = n.tipo;
    if (n.tipo === "imagem") { const i = new Image(); i.src = n.imagem; i.alt = n.texto || ""; x.append(i); }
    else if (n.tipo === "botao") { const a = document.createElement("a"); a.textContent = n.texto || "Abrir"; a.href = n.link || "#";
      if (/^https:/i.test(a.getAttribute("href"))) { a.target = "_blank"; a.rel = "noopener noreferrer"; } x.append(a); }
    else if (n.tipo === "linha" || n.tipo === "espaco") x.setAttribute("aria-hidden", "true");
    else { x.textContent = n.texto || ""; if (n.tipo === "titulo") { x.setAttribute("role", "heading"); x.setAttribute("aria-level", "2"); } }
    // o site mostra e esconde telas por data-views: o elemento novo acompanha o vizinho
    if (n.pos !== "dentro" && alvo.hasAttribute("data-views")) { x.setAttribute("data-views", alvo.getAttribute("data-views")); x.hidden = alvo.hidden; }
    if (n.pos === "dentro") alvo.append(x);
    else if (n.pos === "antes") alvo.before(x);
    else { let d = alvo; while (d.nextElementSibling && d.nextElementSibling.localName === "ad-novo") d = d.nextElementSibling; d.after(x); }
  });
}

/* ---------- retrato do HTML fixo: separa o que é do site do que é criado com dados ----------
   Tirado antes de o primeiro <script> do <body> rodar. Só estes elementos têm "rótulo" e podem ser escolhidos um a um. */
const fixos = new WeakMap();
let retratado = false;
function retrata() {
  if (retratado || !document.body) return; retratado = true; olho.disconnect();
  document.body.querySelectorAll("*").forEach(x => { if (x.localName !== "ad-novo" && !(x.ownerSVGElement)) fixos.set(x,
    (x.getAttribute("aria-label") || x.textContent || x.getAttribute("title") || "").replace(/[\s\u00AD]+/g, " ").trim().slice(0, 60)); });
  confere(); aplica(st);
}
const olho = new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes)
  if (n.localName === "script" && document.body && document.body.contains(n)) { retrata(); return; } });
olho.observe(raiz, { childList: true, subtree: true });

const noPapel = x => !!x.closest(SITE.papel);
function porQueNaoEsconde(x) {
  if (x.localName === "ad-novo") return "";
  if (!fixos.has(x)) return "Este item é criado pelo site com dados; só a aparência pode mudar.";
  if (noPapel(x) || x.closest(SITE.areas) || x.querySelector(SITE.areas)) return "Aqui fica conteúdo clínico; só a aparência pode mudar.";
  if (x.matches(SITE.itens) || x.querySelector(SITE.itens)) return "Contém um campo, aviso ou botão essencial; só a aparência pode mudar.";
  return "";
}
// se o site mudou e um item escondido agora aponta para algo protegido (ou sumiu), ele deixa de ser escondido
function confere() {
  recusados.clear();
  st.elementos.forEach(x => { if (!x.p.esconder || x.s.startsWith("#ad-")) return; const a = document.querySelectorAll(x.s);
    if (a.length !== 1 || porQueNaoEsconde(a[0])) recusados.add(x.s); });
}

/* ---------- seletores: só ids, classes e posição do HTML fixo ---------- */
const ESTADO = /^(on|off|open|hide|play|gira|atual|ok|erro|err|sel|ativo|active|livre|corta|locked)$/;
const classes = x => Array.from(x.classList).filter(c => /^[a-z][\w-]{0,30}$/i.test(c) && !/\d{3}/.test(c) && !ESTADO.test(c));
function seletorUnico(x) {
  if (x.localName === "ad-novo") return "#" + x.id;
  if (!fixos.has(x)) return "";
  const partes = [];
  for (let n = x; n && n !== document.body; n = n.parentElement) {
    if (!fixos.has(n)) return "";
    if (n.id && /^[a-z][\w-]*$/i.test(n.id)) { partes.unshift("#" + n.id); break; }
    let i = 1; for (let a = n.previousElementSibling; a; a = a.previousElementSibling) { if (a.localName === "ad-novo") continue; if (!fixos.has(a)) return ""; if (a.localName === n.localName) i++; }
    partes.unshift(n.localName + ":nth-of-type(" + i + ")");
    if (n.parentElement === document.body) partes.unshift("body");
  }
  const s = partes.join(" > ");
  try { const a = document.querySelectorAll(s); return a.length === 1 && a[0] === x ? s : ""; } catch (e) { return ""; }
}
function seletorGrupo(x) {
  if (x.localName === "ad-novo") return "";
  const c = classes(x); if (c.length) return "." + c.join(".");
  for (let p = x.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.id && fixos.has(p)) return "#" + p.id + " " + x.localName;
    const k = classes(p); if (k.length) return "." + k.join(".") + " " + x.localName;
  }
  return "";
}
const NOMES = { button: "Botão", a: "Link", h1: "Título", h2: "Título", h3: "Título", p: "Texto", span: "Texto", label: "Rótulo", img: "Imagem", input: "Campo", select: "Campo", textarea: "Campo",
  section: "Seção", header: "Cabeçalho", nav: "Navegação", footer: "Rodapé", ul: "Lista", li: "Item", svg: "Desenho", details: "Bloco", summary: "Título do bloco" };
function rotulo(x) {
  const t = NOMES[x.localName] || "Bloco";
  if (x.localName === "ad-novo") return "Adicionado: " + TIPOS[x.dataset.tipo];
  const r = fixos.get(x); return r ? t + " “" + (r.length > 34 ? r.slice(0, 33) + "…" : r) + "”" : t;
}

/* ---------- histórico ---------- */
let hist = [JSON.stringify(st)], pos = 0, aba = "pedir", comparando = false, painel = null;
function previa(fn) { fn(st); aplica(st); }
function muda(fn) { fn(st); confirma(); }
function confirma() {
  st = limpa(st); const s = JSON.stringify(st);
  if (s !== hist[pos]) { hist = hist.slice(0, pos + 1).concat(s).slice(-80); pos = hist.length - 1; }
  confere(); guarda(); aplica(st); desenha();
}
function anda(d) { if (pos + d < 0 || pos + d >= hist.length) return false; pos += d; st = JSON.parse(hist[pos]); confere(); guarda(); aplica(st); desenha(); return true; }
function achaEl(s, cria) { let x = st.elementos.find(e => e.s === s); if (!x && cria) { x = { s, p: {} }; st.elementos.push(x); } return x; }
function poeProp(s, k, v) { const x = achaEl(s, true); if (v == null) delete x.p[k]; else x.p[k] = v; }
function usaTema(t) { st.tema = t; st.modo = TEMAS[t].modo; st.cores = { claro: {}, escuro: {} }; st.forma = {}; }
function poeCor(papel, c) {
  // fundo escuro no modo claro (ou o contrário) deixaria o texto ilegível: troca o modo junto
  if (papel === "fundo" || papel === "cartao") { const m = ehEscura(c) ? "escuro" : "claro"; if (m !== modoDe(st)) st.modo = m; }
  st.cores[modoDe(st)][papel] = c;
}
function problemas(e, tudo) {
  const c = coresDe(e || st), mexidas = (e || st).cores[modoDe(e || st)], r = [];
  // os estilos prontos já foram conferidos: só avisa sobre cores mudadas por você
  const t = (nome, a, fundos, min) => { if (!tudo && !mexidas[a] && !fundos.some(f => mexidas[f])) return; const p = Math.min.apply(null, fundos.map(f => contraste(c[a], c[f]))); if (p < min) r.push({ nome, papel: a, fundos: fundos.map(f => c[f]), min, valor: p }); };
  t("Texto", "texto", ["fundo", "cartao", "faixa", "campo"], 4.5); t("Texto secundário", "suave", ["fundo", "cartao"], 4.5);
  t("Cor principal", "principal", ["cartao", "fundo", "faixa"], 4.5); t("Destaque", "destaque", ["cartao", "fundo"], 3);
  return mudaPaleta(e || st) ? r : [];
}
function corrige() { muda(s => problemas(s).forEach(p => { s.cores[modoDe(s)][p.papel] = legivel(coresDe(s)[p.papel], p.fundos, p.min); })); }

/* ---------- "Pedir": entende frases em português por regras fixas (não é IA) ---------- */
const semAcento = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const CORES = { "azul marinho": "1F3A5F", "azul bebe": "9CC9F0", "verde agua": "2FA7A0", "verde limao": "7ACC00", azul: "1D5FD1", verde: "1F7A45", vermelh: "C62828", vinho: "6B2737", bordo: "6B2737", rosa: "D6337F",
  pink: "FF2E97", magenta: "D0128F", rox: "6D28D9", lilas: "A78BDA", violeta: "7C3AED", laranja: "D9600A", coral: "E4705C", amarel: "F2C200", dourad: "A97B12", marrom: "6B4423", bege: "EFE5D3", creme: "F8F2E4",
  cinza: "6B7280", grafite: "2B2F36", pret: "0B0B0D", branc: "FFFFFF", ciano: "00B8D4", turquesa: "14A3A0" };
const RE_COR = new RegExp("#([0-9a-f]{6}|[0-9a-f]{3})\\b|\\b(" + Object.keys(CORES).join("|") + ")(?:as|os|a|o|s)?\\b(?:\\s+(?:bem\\s+|mais\\s+)?(clar|escur)[oa]s?)?");
function leCor(c) {
  const m = RE_COR.exec(c); if (!m) return null;
  let h; if (m[1]) h = "#" + (m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1]).toUpperCase(); else h = "#" + CORES[m[2]];
  if (m[3]) h = mistura(h, m[3] === "clar" ? "#FFFFFF" : "#000000", m[3] === "clar" ? .5 : .45);
  return { cor: h, exata: !!m[1], resto: c.replace(m[0], " ") };
}
const ALVOS = [[/\b(fundo|pagina|tela)\b/, "fundo"], [/\b(cartao|cartoes|caixas?|blocos?)\b/, "cartao"], [/\b(textos?|letras?|fontes?|escrita)\b/, "texto"], [/\b(bordas?|linhas?|contornos?)\b/, "linha"],
  [/\b(destaques?|detalhes?)\b/, "destaque"], [/\b(campos?)\b/, "campo"], [/\b(faixas?)\b/, "faixa"], [/\b(botao|botoes|principal|titulos?|tema|site|tudo)\b/, "principal"]];
const PAL_TEMA = [[/cyber|punk|neon|futurist/, "cyberpunk"], [/tecnolog|\btech\b|digital|modern/, "tecnologico"], [/classic|elegant|tradicion|antig|vintage|sobri/, "classico"], [/minimal|\blimp|simples|clean/, "minimalista"],
  [/acolhed|aconcheg|quente|natur|organic/, "acolhedor"], [/alto contraste|acessiv|acessibil/, "contraste"]];
const AR = /^(o|a|os|as|um|uma|do|da|de|dos|das|no|na|nos|nas|este|esta|esse|essa|botao|cartao|elemento|item|bloco|secao|texto|titulo|link)\s+/;
const PARTES = [[/\b(rodape|referencias)\b/, "footer.refs"], [/\b(cabecalho|barra de cima|topo)\b/, "header.top"], [/\b(barra de baixo)\b/, ".bottom"], [/\b(coracao|batimento|ecg|eletro)\b/, "svg.ecg"]];
function procura(q) {
  const parte = PARTES.find(p => p[0].test(q)), px = parte && document.querySelector(parte[1]); if (px) return [px];
  q = q.trim(); while (AR.test(q + " ") && q.replace(AR, "").length > 2) q = q.replace(AR, ""); if (q.length < 3) return [];
  const r = [];
  document.body.querySelectorAll("button,a,h1,h2,h3,p,span,footer,nav,svg.ecg,label,summary").forEach(x => {
    const t = fixos.has(x) && semAcento(fixos.get(x)); if (!t || !t.includes(q)) return;
    const a = x.closest("button,a") || x; if (r.some(y => y.x === a) || !fixos.has(a) || noPapel(a)) return;
    r.push({ x: a, n: (t === q ? 0 : 10) + (a.getClientRects().length ? 0 : 5) + Math.min(4, (t.length - q.length) / 15) });
  });
  return r.sort((a, b) => a.n - b.n).filter((y, i, l) => y.n < l[0].n + 5).slice(0, 6).map(y => y.x);
}
function esconde(x) {
  const porque = porQueNaoEsconde(x), s = seletorUnico(x);
  if (porque || !s) return "Não escondi " + rotulo(x) + ". " + (porque || "Não consegui apontar só para este item.");
  if (x.localName === "ad-novo") { st.novos = st.novos.filter(n => "ad-" + n.id !== x.id); st.elementos = st.elementos.filter(e => e.s !== s); return "Removi o elemento adicionado."; }
  poeProp(s, "esconder", true); return "Escondi " + rotulo(x) + ".";
}
function clausula(c, aspas) {
  const f = [], diz = m => f.push(m), cr = leCor(c); let m;
  if (/^(desfaz|desfa[cz]|volta(r)? atras)/.test(c)) return { acao: () => anda(-1) ? "Desfiz a última mudança." : "Não há o que desfazer." };
  if (/^refaz/.test(c)) return { acao: () => anda(1) ? "Refiz a mudança." : "Não há o que refazer." };
  if (/\b(ajuda|o que voce faz|comandos)\b/.test(c)) return { msgs: ["Toque em um dos exemplos abaixo ou use as abas."] };
  if (/\bpublic/.test(c)) return { aba: "publicar", msgs: ["Confira as mudanças e siga os passos para publicar."] };
  if (/\b(original|de fabrica|comecar de novo|recomecar)\b/.test(c)) { st = vazio(); return { msgs: ["Voltei ao visual original do site."] }; }
  if (/\b(mostr|reexib|reaparec)\w*/.test(c)) { const q = c.replace(/.*\b(mostr|reexib|reaparec)\w*/, "").trim();
    const a = st.elementos.filter(e => e.p.esconder && (!q || /tudo|todos|escondid/.test(q) || (document.querySelector(e.s) && semAcento(rotulo(document.querySelector(e.s))).includes(q.replace(AR, "")))));
    a.forEach(e => delete e.p.esconder); return { msgs: [a.length ? "Voltei a mostrar " + a.length + (a.length > 1 ? " itens." : " item.") : "Não achei item escondido com esse nome."] }; }
  const tipo = (/\b(titulo)\b/.test(c) && "titulo") || (/\b(aviso|faixa)\b/.test(c) && "aviso") || (/\b(botao|link)\b/.test(c) && "botao") || (/\b(imagem|foto|logo|figura)\b/.test(c) && "imagem")
    || (/\b(linha|divisoria)\b/.test(c) && "linha") || (/\b(espaco)\b/.test(c) && "espaco") || (/\b(texto|frase|paragrafo)\b/.test(c) && "texto");
  if (tipo && /^(adicion|acrescent|inclu|cri[ae]|inser|(coloc|ponh|poe|bot)(?!.*\b(maiuscul|serif|maior|menor)))/.test(c) && !(cr && /^(coloc|ponh|poe|bot)/.test(c)))
    return { aba: "elementos", novo: { tipo, texto: aspas[0] || "" }, msgs: ["Escolha onde colocar: " + TIPOS[tipo].toLowerCase() + "."] };
  const forma = /sombra|relevo|brilho|grade|textura|degrade|pontos|arredond|maiuscul|cantos/;
  if ((m = /\b(escond|ocult|remov|retir|tir[ae]|apag|exclu)\w*\s*(.*)/.exec(c)) && !forma.test(c)) {
    const q = aspas.length ? semAcento(aspas[0]) : m[2] || "";
    if (/^(isso|isto|este|esse|selecionad|o selecionad)/.test(q) || !q) { if (alvoSel && alvoSel.isConnected) return { msgs: [esconde(alvoSel)] }; return { aba: "elementos", escolher: true, msgs: ["Toque no item do site que quer esconder."] }; }
    const a = procura(q);
    if (a.length === 1) return { msgs: [esconde(a[0])] };
    if (a.length) return { msgs: ["Achei mais de um. Qual deles?"], opcoes: a };
    return { aba: "elementos", escolher: true, msgs: ["Não achei “" + q + "” pelo nome. Toque no item do site."] };
  }
  if (!cr || !/\b(marrom|creme)\b/.test(c)) { const t = PAL_TEMA.find(t => t[0].test(c)); if (t && !/sombra|brilho/.test(c)) { usaTema(t[1]); diz("Apliquei o estilo " + TEMAS[t[1]].nome + "."); } }
  const c2 = cr ? cr.resto : c;
  if (cr) {
    const cru = cr.cor;
    if (/\b(isso|isto|selecionad\w*|este|esse)\b/.test(c2) && alvoSel && alvoSel.isConnected && seletorAtual()) {
      const prop = /\b(texto|letra|fonte)\b/.test(c2) ? "cor" : /\bborda\b/.test(c2) ? "borda" : "fundo"; poeProp(seletorAtual(), prop, cru); diz("Mudei a cor do item escolhido.");
      if (prop === "fundo") { const x = achaEl(seletorAtual()); if (!x.p.cor) x.p.cor = sobre(cru); }
    } else { const a = ALVOS.filter(x => x[0].test(c2)).map(x => x[1]); (a.length ? a.slice(0, 2) : ["principal"]).forEach(p => {
      let v = cru; if (!cr.exata && ["principal", "destaque", "texto"].includes(p)) { const k = coresDe(st); v = legivel(cru, [k.cartao, k.fundo, k.faixa], p === "destaque" ? 3 : 4.5); }
      poeCor(p, v); diz(PAPEIS[p] + ": cor trocada" + (v !== cru ? ", com um ajuste no tom para dar leitura." : ".")); }); }
  }
  if (/\b(escur|noturn)\w*/.test(c2)) { st.modo = "escuro"; diz("Modo escuro ligado."); }
  else if (/\b(clar[oa]s?|diurn\w*)\b/.test(c2)) { st.modo = "claro"; diz("Modo claro ligado."); }
  else if (/automatic|do aparelho|do celular/.test(c2)) { st.modo = "auto"; diz("Claro ou escuro conforme o aparelho."); }
  const fo = formaDe(st), menos = /\b(menos|sem|tira\w*|remov\w*|retir\w*)\b/.test(c2);
  if (/arredond|cantos|\bretos?\b|quadrad/.test(c2)) { const reto = /\bretos?\b|quadrad/.test(c2) || /\bsem\b/.test(c2); const v = fo.cantos == null ? 10 : fo.cantos;
    st.forma.cantos = reto ? 0 : Math.max(0, Math.min(24, v + (menos ? -6 : 6))); if (reto) st.forma.botoes = "cantos"; diz("Cantos: " + st.forma.cantos + " px."); }
  if (/maiuscul/.test(c2)) { st.forma.titulos = menos ? "normal" : "maiusculas"; diz("Títulos grandes " + (menos ? "normais." : "em maiúsculas.")); }
  const ft = (/serif/.test(c2) && "serifada") || (/maquina|codigo|monoespac/.test(c2) && "maquina") || (/\btecnica\b/.test(c2) && "tecnica") || (/\blivro\b/.test(c2) && "livro") || (/verdana/.test(c2) && "verdana");
  if (ft) { const so = /titulo/.test(c2); if (!so) st.forma.fonte = ft; st.forma.fonteTitulos = ft; diz("Letra: " + FONTES[ft][0] + "."); }
  if (/\b(aument\w*|maior(es)?|cresc\w*|diminu\w*|menor(es)?|reduz\w*)\b/.test(c2)) { const d = /\b(diminu|menor|reduz)/.test(c2) ? -5 : 5; const v = Math.max(90, Math.min(120, (fo.escala || 100) + d)); st.forma.escala = v; diz("Tamanho: " + v + "%."); }
  if (/sombra|relevo/.test(c2)) { st.forma.sombra = menos ? "nenhuma" : /mais|forte/.test(c2) ? "forte" : "suave"; diz(menos ? "Tirei a sombra dos cartões." : "Sombra dos cartões ajustada."); }
  if (/brilho/.test(c2)) { st.forma.sombra = menos ? "nenhuma" : "neon"; diz(menos ? "Tirei o brilho." : "Brilho neon ligado."); }
  const tx = (/degrad/.test(c2) && "degrade") || (/\bgrade\b|quadricul/.test(c2) && "grade") || (/\bpontos\b|pontilh/.test(c2) && "pontos") || (/\bliso\b|textura/.test(c2) && "liso");
  if (tx) { st.forma.fundo = menos ? "liso" : tx; diz("Fundo: " + FORMA.fundo.op.find(o => o[0] === st.forma.fundo)[1].toLowerCase() + "."); }
  return f.length ? { msgs: f } : null;
}
function entende(frase) {
  const aspas = [], t = semAcento(frase).replace(/[.!?]+\s*$/, "");
  frase.replace(/["“”']([^"“”']{1,300})["“”']/g, (_, x) => { aspas.push(x); return ""; });
  const r = { msgs: [], nao: [] };
  // "esconder conta e sincronização": o "e" faz parte do nome do item
  const inteira = !aspas.length && /^(?:por favor\s+|quero\s+)?(?:escond|ocult|remov|retir|tir[ae]|apag|exclu)\w*\s+(.*\be\b.*)/.exec(t);
  if (inteira) { const a = procura(inteira[1]); if (a.length === 1) { r.msgs.push(esconde(a[0])); return r; } if (a.length) { r.msgs.push("Achei mais de um. Qual deles?"); r.opcoes = a; return r; } }
  t.replace(/["“”']([^"“”']{1,300})["“”']/g, " ").split(/\s*(?:[,;]|\be\b|\bmas\b|\bdepois\b)\s*/).map(x => x.trim()
    .replace(/^(por favor|eu quero|quero|gostaria de|gostaria|pode|voce pode|deixe?|deixar|muda[r]?|mude|troca[r]?|troque|faca|fazer)\s+(que\s+)?/, "")).filter(Boolean).forEach(c => {
    const x = clausula(c, aspas); if (!x) { r.nao.push(c); return; }
    if (x.acao) { r.msgs.push(x.acao()); return; }
    r.msgs.push(...x.msgs); ["aba", "novo", "escolher", "opcoes"].forEach(k => { if (x[k]) r[k] = x[k]; });
  });
  return r;
}

/* ---------- arquivo publicado ---------- */
function arquivo() {
  return "/* Design do site, gerado pelo Agente de Design em " + new Date().toLocaleDateString("pt-BR") + ".\n   Para mudar, abra o site com ?design no endereço. Não editar à mão. */\nwindow.AGENTE_DESIGN = "
    + JSON.stringify(st, null, 1).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029") + ";\n";
}
function resumo() {
  const r = []; if (st.tema !== publicado.tema) r.push("Estilo: " + TEMAS[st.tema].nome);
  if (st.modo !== publicado.modo) r.push("Modo: " + { auto: "conforme o aparelho", claro: "claro", escuro: "escuro" }[st.modo]);
  if (!igual(st.cores, publicado.cores)) r.push("Cores ajustadas"); if (!igual(st.forma, publicado.forma)) r.push("Letra, cantos ou textura ajustados");
  const esc = st.elementos.filter(e => e.p.esconder).length, ed = st.elementos.length;
  if (!igual(st.elementos, publicado.elementos)) r.push(ed + " ajuste(s) em elementos, " + esc + " escondido(s)");
  if (!igual(st.novos, publicado.novos)) r.push(st.novos.length + " elemento(s) adicionado(s)");
  return r;
}

/* ---------- painel (em shadow DOM: o estilo do site não entra e o do painel não sai) ---------- */
let host, sombra, corpo, aviso, realce, alvoSel = null, escopo = "um", escolhendo = null, novo = null, respostas = [], ladoE = false, arquivoAberto = false;
const seletorAtual = () => !alvoSel ? "" : (escopo === "um" ? seletorUnico(alvoSel) : "") || seletorGrupo(alvoSel) || seletorUnico(alvoSel);
function h(tag, at) {
  const x = document.createElement(tag);
  Object.keys(at || {}).forEach(k => { const v = at[k]; if (v == null || v === false) return;
    if (k.startsWith("on")) x.addEventListener(k.slice(2), v); else if (k === "value" || k === "checked") x[k] = v; else x.setAttribute(k, v === true ? "" : v); });
  for (let i = 2; i < arguments.length; i++) [arguments[i]].flat(Infinity).forEach(f => { if (f != null && f !== false) x.append(f); });
  return x;
}
const ESTILO = `
:host{all:initial;position:fixed;z-index:2147483000;top:0;left:0;width:0;height:0}
*{box-sizing:border-box}[hidden]{display:none!important}
.p{--a:#3B5BDB;--ai:#fff;--t:#1A1D24;--s:#5C6370;--l:#DADDE3;--f:#fff;--g:#F3F4F7;--r:#B3261E;position:fixed;top:12px;right:12px;bottom:12px;width:372px;display:flex;flex-direction:column;background:var(--f);color:var(--t);
 border:1px solid var(--l);border-radius:14px;box-shadow:0 16px 48px rgba(0,0,0,.34);font:14px/1.45 "Segoe UI",Roboto,system-ui,sans-serif;overflow:hidden}
.p.e{right:auto;left:12px}
@media (prefers-color-scheme:dark){.p{--a:#91A7FF;--ai:#10131A;--t:#ECEEF2;--s:#A4ABB8;--l:#343A46;--f:#1A1D24;--g:#242933;--r:#F2B8B5;color-scheme:dark}}
.c{display:flex;align-items:center;gap:4px;padding:10px 10px 8px 16px}.c b{font-size:15px;flex:1}
button,input,select,textarea{font:inherit;color:inherit}button{cursor:pointer}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--a);outline-offset:2px}
.i{width:36px;height:36px;border:0;border-radius:8px;background:none;font-size:17px;line-height:1}.i:hover{background:var(--g)}.i:disabled{opacity:.3;cursor:default}
nav{display:flex;border-bottom:1px solid var(--l);padding:0 8px}nav button{flex:1;border:0;background:none;padding:9px 2px;font-size:13px;color:var(--s);border-bottom:2px solid transparent;margin-bottom:-1px}
nav button[aria-selected=true]{color:var(--t);font-weight:600;border-color:var(--a)}
.m{flex:1;overflow:auto;padding:14px 16px 18px;overscroll-behavior:contain}
.r{border-top:1px solid var(--l);padding:8px 16px;font-size:12.5px;color:var(--s);display:flex;gap:8px;align-items:center}.r span{flex:1}
h3{font-size:13px;margin:18px 0 8px}h3:first-child{margin-top:0}p{margin:0 0 10px}.s{color:var(--s);font-size:13px}
.b{min-height:38px;border:1px solid var(--l);border-radius:9px;background:var(--f);padding:7px 12px;text-align:center}.b:hover{border-color:var(--a)}.b:disabled{opacity:.45;cursor:default}
.b.k{background:var(--a);color:var(--ai);border-color:var(--a);font-weight:600}.b.x{color:var(--r)}.b.w{width:100%}a.b{display:block;color:inherit;text-decoration:none}a.b.k{color:var(--ai)}
.l{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}.l>.b{flex:1}
.ch{border:1px solid var(--l);border-radius:99px;background:none;padding:6px 12px;font-size:13px;text-align:left}.ch:hover{border-color:var(--a)}
.t{display:grid;grid-template-columns:1fr 1fr;gap:10px}.t button{display:flex;flex-direction:column;align-items:stretch;justify-content:flex-start;border:1px solid var(--l);border-radius:11px;background:none;padding:0 0 9px;text-align:left;overflow:hidden}
.t button[aria-pressed=true]{outline:2px solid var(--a);outline-offset:1px}.t b,.t small{display:block;padding:0 10px}.t small{color:var(--s);font-size:12px;line-height:1.3}
.v{display:block;height:58px;margin-bottom:8px;padding:9px 10px;border-bottom:1px solid var(--l)}.v i{display:block;font-style:normal;height:40px;padding:5px 8px;font-size:15px;font-weight:700;line-height:1.1}.v u{display:block;height:6px;width:38px;margin-top:6px;text-decoration:none}
.sg{display:flex;background:var(--g);border-radius:9px;padding:3px;margin-bottom:12px}.sg button{flex:1;border:0;background:none;border-radius:7px;padding:7px 4px;font-size:13px}.sg button[aria-pressed=true]{background:var(--f);box-shadow:0 1px 3px rgba(0,0,0,.2);font-weight:600}
.q{display:flex;align-items:center;gap:10px;min-height:42px;padding:3px 0}.q label,.q .n{flex:1}.q input[type=color]{width:46px;height:32px;padding:2px;border:1px solid var(--l);border-radius:8px;background:var(--f)}
.q select{max-width:185px}.q input[type=range]{width:120px;accent-color:var(--a)}.q output{width:48px;text-align:right;color:var(--s);font-size:13px;font-variant-numeric:tabular-nums}
.q .z{border:0;background:none;color:var(--s);width:26px;height:32px;padding:0;border-radius:6px}.q .z:hover{background:var(--g)}.q .z.o{visibility:hidden}
select,textarea,input[type=text]{width:100%;min-height:38px;border:1px solid var(--l);border-radius:9px;background:var(--f);padding:7px 10px}textarea{resize:vertical}.ca{display:block;margin-bottom:10px}.ca>span{display:block;font-size:13px;margin-bottom:4px}
.av{background:var(--g);border-radius:10px;padding:10px 12px;margin:0 0 12px;font-size:13px}.av .b{margin-top:8px;background:var(--f)}
.fl{margin:0 0 14px;padding:0;list-style:none}.fl li{padding:8px 12px;border-radius:10px;margin-bottom:6px;width:fit-content;max-width:92%}.fl .eu{background:var(--a);color:var(--ai);margin-left:auto}.fl .el{background:var(--g)}
.it{display:flex;align-items:center;gap:6px;border-top:1px solid var(--l);padding:6px 0}.it span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.it .b{min-height:32px;padding:3px 10px;font-size:13px}
ol{margin:0 0 12px;padding-left:20px}ol li{margin-bottom:8px}.cod{font:12px/1.4 Consolas,Menlo,monospace;height:150px;white-space:pre}
.hl{position:fixed;pointer-events:none;border:2px solid #FF2E97;background:rgba(255,46,151,.10);border-radius:4px;box-shadow:0 0 0 1px #fff}
.hl span{position:absolute;left:-2px;bottom:100%;background:#B0005E;color:#fff;font:600 12px/1 "Segoe UI",Roboto,sans-serif;padding:5px 7px;border-radius:4px 4px 0 0;white-space:nowrap;max-width:300px;overflow:hidden;text-overflow:ellipsis}
@media (max-width:760px){.p,.p.e{left:0;right:0;top:auto;bottom:0;width:auto;height:54vh;border-radius:16px 16px 0 0}.p.e{top:0;bottom:auto;border-radius:0 0 16px 16px}.p.min,.p.e.min{height:auto}select,textarea,input[type=text]{font-size:16px}}
.p.min{bottom:auto}.p.min nav,.p.min .m,.p.min .r{display:none}@media (max-width:760px){.p.min:not(.e){bottom:0}}
`;
function monta() {
  host = document.createElement("div"); host.id = "agente-design"; sombra = host.attachShadow({ mode: "open" });
  // o site escuta Enter, Esc e toques no documento: o que acontece no painel não chega até ele
  ["keydown", "keyup", "keypress", "input", "change", "click", "mousedown", "pointerdown", "submit", "paste", "focusin"].forEach(t => host.addEventListener(t, e => e.stopPropagation()));
  corpo = h("div", { class: "m", role: "tabpanel", id: "pn" }); aviso = h("span", { role: "status", "aria-live": "polite" });
  const abas = h("nav", { role: "tablist", "aria-label": "Áreas do agente" }, [["pedir", "Pedir"], ["estilos", "Estilos"], ["cores", "Cores"], ["forma", "Forma"], ["elementos", "Elementos"], ["publicar", "Publicar"]]
    .map(a => h("button", { type: "button", role: "tab", "data-aba": a[0], "aria-controls": "pn", onclick: () => vai(a[0]) }, a[1])));
  painel = h("div", { class: "p", role: "region", "aria-label": "Agente de design" },
    h("div", { class: "c" }, h("b", {}, "Agente de design"),
      h("button", { class: "i", type: "button", "data-b": "desfaz", title: "Desfazer", "aria-label": "Desfazer", onclick: () => anda(-1) }, "↶"),
      h("button", { class: "i", type: "button", "data-b": "refaz", title: "Refazer", "aria-label": "Refazer", onclick: () => anda(1) }, "↷"),
      h("button", { class: "i", type: "button", title: "Mudar o painel de lado", "aria-label": "Mudar o painel de lado", onclick: () => { ladoE = !ladoE; painel.classList.toggle("e", ladoE); } }, "⇄"),
      h("button", { class: "i", type: "button", title: "Recolher ou abrir o painel", "aria-label": "Recolher ou abrir o painel", onclick: () => painel.classList.toggle("min") }, "–"),
      h("button", { class: "i", type: "button", title: "Fechar", "aria-label": "Fechar o agente", onclick: fecha }, "✕")),
    abas, corpo, h("div", { class: "r" }, aviso, h("button", { class: "ch", type: "button", "data-b": "compara", "aria-pressed": "false", onclick: () => { comparando = !comparando; aplica(comparando ? vazio() : st); desenha(); } }, "Ver original")));
  realce = h("div", { class: "hl", hidden: true }, h("span"));
  sombra.append(h("style", {}, ESTILO), realce, painel);
}
function abre() {
  if (!document.body) { document.addEventListener("DOMContentLoaded", abre, { once: true }); return; }
  retrata(); if (!host) monta(); if (!host.isConnected) raiz.appendChild(host); desenha();
}
function fecha() { para(); comparando = false; aplica(st); if (host) host.remove(); }
function vai(a) { aba = a; if (a !== "elementos") { para(); novo = null; marca(null); } desenha(); corpo.scrollTop = 0; }

function desenha() {
  if (!painel || !host.isConnected) return;
  const at = sombra.activeElement, foco = at && at.getAttribute("data-f"), rol = corpo.scrollTop;
  sombra.querySelectorAll("[data-aba]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.aba === aba)));
  sombra.querySelector('[data-b="desfaz"]').disabled = pos === 0; sombra.querySelector('[data-b="refaz"]').disabled = pos === hist.length - 1;
  const cp = sombra.querySelector('[data-b="compara"]'); cp.textContent = comparando ? "Ver o meu" : "Ver original"; cp.setAttribute("aria-pressed", String(comparando));
  aviso.textContent = rascunhoFalhou ? "Sem espaço para guardar o rascunho: publique antes de fechar." : comparando ? "Mostrando o site original." : igual(st, publicado) ? "Igual ao publicado." : "Rascunho, só neste aparelho.";
  corpo.replaceChildren(...[].concat(TELAS[aba]()).filter(Boolean));
  corpo.scrollTop = rol; if (foco) { const x = corpo.querySelector('[data-f="' + foco + '"]'); if (x) x.focus({ preventScroll: true }); }
  if (aba !== "elementos") marca(null); else if (alvoSel) marca(alvoSel.isConnected ? alvoSel : null);
}
const seg = (nome, op, v, fn) => h("div", { class: "sg", role: "group", "aria-label": nome }, op.map(o => h("button", { type: "button", "data-f": nome + o[0], "aria-pressed": String(o[0] === v), onclick: () => fn(o[0]) }, o[1])));
function faixaContraste() {
  const p = problemas(); if (!p.length) return null;
  return h("div", { class: "av" }, "Leitura difícil com estas cores: " + p.map(x => x.nome.toLowerCase()).join(", ") + ".", h("br"), h("button", { class: "b", type: "button", "data-f": "corrige", onclick: corrige }, "Corrigir o contraste"));
}
const linhaCor = (id, nome, v, prev, grava, limpaFn) => h("div", { class: "q" }, h("label", { for: id }, nome),
  limpaFn && h("button", { class: "z", type: "button", title: "Voltar ao padrão", "aria-label": nome + ": voltar ao padrão", onclick: limpaFn }, "↺"),
  h("input", { type: "color", id, "data-f": id, value: (v || "#888888").toLowerCase(), oninput: e => prev(e.target.value.toUpperCase()), onchange: e => grava(e.target.value.toUpperCase()) }));
function linhaFaixa(id, nome, v, min, max, un, prev, limpaFn) {
  const o = h("output", { for: id }, v == null ? "–" : v + un);
  return h("div", { class: "q" }, h("label", { for: id }, nome), limpaFn && h("button", { class: "z", type: "button", title: "Voltar ao padrão", "aria-label": nome + ": voltar ao padrão", onclick: limpaFn }, "↺"),
    h("input", { type: "range", id, "data-f": id, min, max, value: v == null ? min : v, oninput: e => { o.textContent = e.target.value + un; prev(Number(e.target.value)); }, onchange: confirma }), o);
}
const linhaOp = (id, nome, op, v, vaziaTxt, fn) => h("div", { class: "q" }, h("label", { for: id }, nome),
  h("select", { id, "data-f": id, onchange: e => fn(e.target.value || null) }, h("option", { value: "" }, vaziaTxt), op.map(o => h("option", { value: o[0], selected: o[0] === v }, o[1]))));

const EXEMPLOS = ["Deixe o site cyberpunk", "Estilo clássico com botões verde escuro", "Fundo azul marinho", "Cantos mais arredondados", "Aumentar a letra", "Esconder “Abrir texto por código”", "Adicionar um aviso", "Desfazer"];
function pede(t) {
  t = t.trim(); if (!t) return;
  const antes = pos, r = entende(t); confirma();
  const p = problemas(); let msg = r.msgs.join(" ");
  if (r.nao.length) msg += (msg ? " " : "") + "Não entendi: “" + r.nao.join("”, “") + "”. Tente como nos exemplos.";
  if (p.length && pos !== antes) msg += " Atenção: a leitura ficou difícil (" + p.map(x => x.nome.toLowerCase()).join(", ") + ").";
  respostas.push({ eu: t, el: msg, op: r.opcoes }); respostas = respostas.slice(-6);
  if (r.novo) novo = Object.assign({ pos: "depois", alvo: "" }, r.novo);
  if (r.aba && r.aba !== "pedir") { vai(r.aba); if (r.novo) escolhe("lugar"); else if (r.escolher) escolhe("item"); }
  else { desenha(); corpo.scrollTop = corpo.scrollHeight; }
}
const TELAS = {
  pedir() {
    const c = h("input", { type: "text", "data-f": "frase", "aria-label": "O que você quer mudar?", placeholder: "Ex.: fundo escuro e botões verdes", autocomplete: "off", onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); pede(c.value); } } });
    return [respostas.length ? h("ul", { class: "fl", "aria-live": "polite" }, respostas.map(r => [h("li", { class: "eu" }, r.eu), h("li", { class: "el" }, r.el,
        r.op && h("div", { class: "l", style: "margin:8px 0 0" }, r.op.filter(x => x.isConnected).map(x => h("button", { class: "ch", type: "button", onclick: () => { r.op = null; const m = esconde(x); confirma(); respostas.push({ eu: rotulo(x), el: m }); desenha(); } }, rotulo(x)))))]))
      : h("p", {}, "Escreva o que quer mudar. O agente segue regras prontas, sem IA e sem internet: frases curtas funcionam melhor."),
      faixaContraste(), c, h("div", { class: "l", style: "margin-top:8px" }, h("button", { class: "b k", type: "button", onclick: () => pede(c.value) }, "Mudar")),
      h("h3", {}, "Exemplos"), h("div", { class: "l" }, EXEMPLOS.map(x => h("button", { class: "ch", type: "button", onclick: () => pede(x) }, x)))];
  },
  estilos() {
    const m = modoDe(st);
    return [seg("Claro ou escuro", [["auto", "Conforme o aparelho"], ["claro", "Claro"], ["escuro", "Escuro"]], st.modo, v => muda(s => { s.modo = v; })),
      h("div", { class: "t" }, Object.keys(TEMAS).map(k => { const t = TEMAS[k], c = t[t.modo === "auto" ? m : t.modo], f = t.forma;
        return h("button", { type: "button", "data-f": "tema" + k, "aria-pressed": String(st.tema === k), onclick: () => muda(() => usaTema(k)) },
          h("span", { class: "v", "aria-hidden": "true", style: "background:" + c.fundo }, h("i", { style: "background:" + c.cartao + ";color:" + c.texto + ";border:1px solid " + c.linha + ";border-radius:" + Math.min(f.cantos == null ? 10 : f.cantos, 14) + "px;font-family:" + FONTES[f.fonteTitulos || "verdana"][1].replace(/"/g, "'") }, "Aa", h("u", { style: "background:" + c.principal }))),
          h("b", {}, t.nome), h("small", {}, t.desc)); })),
      h("p", { class: "s", style: "margin-top:12px" }, "Trocar de estilo limpa as cores e formas que você ajustou. Os elementos escondidos e adicionados ficam.")];
  },
  cores() {
    const m = modoDe(st), c = coresDe(st);
    return [h("p", { class: "s" }, "Cores do modo " + m + ". O outro modo tem as próprias cores: troque em Estilos."), faixaContraste(),
      Object.keys(PAPEIS).map(k => linhaCor("cor-" + k, PAPEIS[k], c[k], v => previa(s => { s.cores[m][k] = v; }), v => muda(s => { s.cores[m][k] = v; }), st.cores[m][k] && (() => muda(s => { delete s.cores[m][k]; }))))].reduce((a, b) => a.concat(b), []);
  },
  forma() {
    const f = formaDe(st);
    return Object.keys(FORMA).map(k => { const d = FORMA[k], z = st.forma[k] != null && (() => muda(s => { delete s.forma[k]; }));
      return d.op ? linhaOp("fo-" + k, d.nome, d.op, st.forma[k], "Como no estilo", v => muda(s => { if (v) s.forma[k] = v; else delete s.forma[k]; }))
        : linhaFaixa("fo-" + k, d.nome, f[k] == null ? d.padrao : f[k], d.min, d.max, d.un, v => previa(s => { s.forma[k] = v; }), z); })
      .concat(h("p", { class: "s", style: "margin-top:12px" }, "O tamanho não muda as telas de exames e de folhas, que medem o texto para imprimir. Para mudar a folha impressa, use Folha diária › Editar a folha à mão."));
  },
  elementos() {
    if (novo) return telaNovo();
    const r = [h("div", { class: "l" }, h("button", { class: "b" + (escolhendo ? "" : " k"), type: "button", "data-f": "escolher", onclick: () => escolhendo ? (para(), desenha()) : escolhe("item") }, escolhendo ? "Parar de escolher" : "Escolher no site"),
      h("button", { class: "b", type: "button", "data-f": "novo", onclick: () => { para(); novo = { tipo: "texto", texto: "", pos: "depois", alvo: "" }; desenha(); } }, "Adicionar"))];
    if (escolhendo) r.push(h("p", { class: "s" }, "Toque no item que quer mudar. Enquanto você escolhe, os botões do site não funcionam."));
    if (alvoSel && alvoSel.isConnected) r.push(...telaItem());
    else if (!escolhendo) r.push(h("p", { class: "s" }, "Abra a tela do site que quer mudar e depois toque em “Escolher no site”."));
    const esc = st.elementos.filter(e => e.p.esconder), nome = s => { const x = document.querySelector(s); return x ? rotulo(x) : s; };
    if (esc.length) r.push(h("h3", {}, "Escondidos"), ...esc.map(e => h("div", { class: "it" }, h("span", {}, nome(e.s) + (recusados.has(e.s) ? " (não aplicado: o site mudou)" : "")), h("button", { class: "b", type: "button", onclick: () => muda(s => { delete achaEl(e.s).p.esconder; }) }, "Mostrar"))));
    if (st.novos.length) r.push(h("h3", {}, "Adicionados"), ...st.novos.map(n => h("div", { class: "it" }, h("span", {}, TIPOS[n.tipo] + (n.texto ? ": " + n.texto : "")),
      h("button", { class: "b", type: "button", onclick: () => { para(); novo = Object.assign({}, n, { editando: true }); desenha(); } }, "Editar"),
      h("button", { class: "b x", type: "button", onclick: () => muda(s => { s.novos = s.novos.filter(x => x.id !== n.id); s.elementos = s.elementos.filter(x => x.s !== "#ad-" + n.id); }) }, "Remover"))));
    const ap = st.elementos.filter(e => Object.keys(e.p).some(k => k !== "esconder") && !e.s.startsWith("#ad-"));
    if (ap.length) r.push(h("h3", {}, "Com aparência própria"), ...ap.map(e => h("div", { class: "it" }, h("span", {}, nome(e.s)), h("button", { class: "b", type: "button", onclick: () => muda(s => { s.elementos = s.elementos.map(x => x.s === e.s ? { s: x.s, p: x.p.esconder ? { esconder: true } : {} } : x); }) }, "Voltar ao normal"))));
    return r;
  },
  publicar() {
    const r = resumo(), a = arquivo(), cod = h("textarea", { class: "cod", readonly: true, "aria-label": "Conteúdo do design.js", value: a });
    if (!r.length) return [h("p", {}, "Nada para publicar: o que você vê já é o design publicado."), h("p", { class: "s" }, "Depois de publicar, o GitHub leva de 1 a 2 minutos para atualizar o site.")];
    const copiar = async b => { let ok = false; try { await navigator.clipboard.writeText(a); ok = true; } catch (e) { arquivoAberto = true; desenha(); const t = corpo.querySelector(".cod"); t.focus(); t.select(); try { ok = document.execCommand("copy"); } catch (e2) { ok = false; } }
      const x = corpo.querySelector('[data-f="copiar"]'); if (x) x.textContent = ok ? "Copiado" : "Não copiou: copie pelo quadro abaixo"; };
    return [h("h3", {}, "O que vai mudar para todos"), h("ul", { style: "margin:0 0 12px;padding-left:20px" }, r.map(x => h("li", {}, x))), faixaContraste(),
      st.novos.some(n => n.texto || n.imagem) && h("p", { class: "av" }, "O site e o repositório são públicos. Confira se nenhum texto ou imagem adicionado tem dado de paciente."),
      h("h3", {}, "Publicar pelo GitHub"),
      h("ol", {}, h("li", {}, h("button", { class: "b k w", type: "button", "data-f": "copiar", onclick: copiar }, "Copiar o design")),
        h("li", {}, REPO ? h("a", { class: "b w", href: "https://github.com/" + REPO + "/edit/" + RAMO + "/" + ARQUIVO, target: "_blank", rel: "noopener noreferrer" }, "Abrir o design.js no GitHub") : "Abra o design.js no seu repositório, no modo de edição."),
        h("li", {}, "Lá, clique no texto, selecione tudo (Ctrl+A), cole (Ctrl+V) e confirme em “Commit changes”.")),
      h("p", { class: "s" }, "O site atualiza em 1 a 2 minutos. Quem já usa o site vê o design novo na segunda vez que abrir."),
      h("div", { class: "l" }, h("button", { class: "b", type: "button", onclick: () => { const u = URL.createObjectURL(new Blob([a], { type: "text/javascript" })), l = h("a", { href: u, download: ARQUIVO }); sombra.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000); } }, "Baixar o design.js"),
        h("button", { class: "b x", type: "button", onclick: () => muda(() => { st = copia(publicado); }) }, "Descartar rascunho")),
      h("details", { open: arquivoAberto, ontoggle: e => { arquivoAberto = e.target.open; } }, h("summary", { style: "cursor:pointer;margin-bottom:8px" }, "Ver o conteúdo do arquivo"), cod)];
  }
};
function telaItem() {
  const x = alvoSel, unico = seletorUnico(x), grupo = seletorGrupo(x);
  if (!unico) escopo = "grupo"; else if (!grupo) escopo = "um";
  const s = seletorAtual(); if (!s) return [h("p", { class: "av" }, "Este item não pode ser mudado sozinho. Escolha o bloco em volta dele."), sobe()];
  const n = document.querySelectorAll(s).length, e = achaEl(s), p = e ? e.p : {}, cs = getComputedStyle(x), porque = porQueNaoEsconde(x);
  const tx = v => { const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/.exec(v); return m && m[4] !== "0" ? hex([+m[1], +m[2], +m[3]]) : null; };
  const pv = k => v => previa(() => poeProp(s, k, v)), gv = k => v => muda(() => poeProp(s, k, v)), z = k => p[k] != null && (() => muda(() => poeProp(s, k, null)));
  return [h("h3", {}, rotulo(x)), sobe(),
    unico && grupo && seg("Onde aplicar", [["um", "Só neste"], ["grupo", "Em todos iguais"]], escopo, v => { escopo = v; desenha(); }),
    escopo === "grupo" && h("p", { class: "s" }, "Vale para " + n + (n === 1 ? " item" : " itens") + " nesta tela e para os iguais nas outras."),
    linhaCor("el-cor", "Cor do texto", p.cor || tx(cs.color), pv("cor"), gv("cor"), z("cor")), linhaCor("el-fundo", "Cor do fundo", p.fundo || tx(cs.backgroundColor) || "#FFFFFF", pv("fundo"), gv("fundo"), z("fundo")),
    linhaCor("el-borda", "Borda", p.borda || tx(cs.borderTopColor), pv("borda"), gv("borda"), z("borda")), p.borda && linhaFaixa("el-bl", "Espessura da borda", p.bordaLargura || 2, 1, 10, " px", pv("bordaLargura"), z("bordaLargura")),
    linhaFaixa("el-tam", "Tamanho da letra", p.tamanho || Math.round(parseFloat(cs.fontSize)), 10, 64, " px", pv("tamanho"), z("tamanho")),
    linhaOp("el-fonte", "Letra", Object.keys(FONTES).map(k => [k, FONTES[k][0]]), p.fonte, "Como no estilo", gv("fonte")),
    linhaOp("el-peso", "Espessura da letra", [["400", "Normal"], ["600", "Média"], ["800", "Forte"]], p.peso && String(p.peso), "Como no estilo", v => gv("peso")(v ? Number(v) : null)),
    linhaOp("el-al", "Alinhamento", Object.keys(ALINHA).map(k => [k, ALINHA[k]]), p.alinhar, "Como no estilo", gv("alinhar")),
    linhaFaixa("el-ca", "Cantos", p.cantos != null ? p.cantos : Math.min(60, Math.round(parseFloat(cs.borderTopLeftRadius) || 0)), 0, 60, " px", pv("cantos"), z("cantos")),
    linhaFaixa("el-es", "Espaço interno", p.espaco != null ? p.espaco : Math.min(60, Math.round(parseFloat(cs.paddingTop) || 0)), 0, 60, " px", pv("espaco"), z("espaco")),
    linhaOp("el-so", "Relevo", [["nenhuma", "Nenhum"], ["suave", "Sombra suave"], ["forte", "Sombra forte"], ["neon", "Brilho neon"]], p.sombra, "Como no estilo", gv("sombra")),
    h("div", { class: "l", style: "margin-top:12px" }, h("button", { class: "b x", type: "button", disabled: !!porque || !unico, onclick: () => { muda(() => esconde(x)); alvoSel = null; marca(null); desenha(); } }, x.localName === "ad-novo" ? "Remover este elemento" : "Esconder este item")),
    porque && h("p", { class: "s" }, porque)];
}
function sobe() {
  const p = alvoSel.parentElement, ok = p && p !== document.body && p !== raiz;
  return h("div", { class: "l" }, h("button", { class: "b", type: "button", "data-f": "sobe", disabled: !ok, onclick: () => { alvoSel = p; escopo = "um"; desenha(); } }, "Pegar o bloco em volta"));
}
function telaNovo() {
  const n = novo, comTexto = !["linha", "espaco"].includes(n.tipo), alvo = n.alvo && document.querySelector(n.alvo), erro = h("p", { class: "s", role: "alert" });
  const falta = () => !n.alvo ? "Escolha onde colocar." : n.tipo === "imagem" && !n.imagem ? "Escolha a imagem." : n.tipo === "botao" && !linkOk(n.link || "") ? "O link precisa começar com https://, mailto: ou tel:." : ["titulo", "texto", "aviso", "botao"].includes(n.tipo) && !(n.texto || "").trim() ? "Escreva o texto." : "";
  return [h("h3", {}, n.editando ? "Editar elemento" : "Adicionar elemento"),
    h("label", { class: "ca" }, h("span", {}, "Tipo"), h("select", { "data-f": "nv-tipo", onchange: e => { n.tipo = e.target.value; desenha(); } }, Object.keys(TIPOS).map(k => h("option", { value: k, selected: k === n.tipo }, TIPOS[k])))),
    comTexto && h("label", { class: "ca" }, h("span", {}, n.tipo === "imagem" ? "Descrição da imagem" : "Texto"), h("textarea", { "data-f": "nv-tx", rows: n.tipo === "texto" || n.tipo === "aviso" ? 3 : 1, maxlength: 600, value: n.texto || "", oninput: e => { n.texto = e.target.value; } })),
    n.tipo === "botao" && h("label", { class: "ca" }, h("span", {}, "Link (https://…)"), h("input", { type: "text", "data-f": "nv-li", inputmode: "url", value: n.link || "", oninput: e => { n.link = e.target.value.trim(); } })),
    n.tipo === "imagem" && h("label", { class: "ca" }, h("span", {}, n.imagem ? "Imagem escolhida. Trocar:" : "Imagem"), h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", onchange: async e => { try { n.imagem = await leImagem(e.target.files[0]); } catch (x) { erro.textContent = x.message; return; } desenha(); } })),
    h("label", { class: "ca" }, h("span", {}, "Posição"), h("select", { "data-f": "nv-pos", onchange: e => { n.pos = e.target.value; desenha(); } }, Object.keys(POSICOES).map(k => h("option", { value: k, selected: k === n.pos }, POSICOES[k])))),
    h("p", {}, alvo ? rotulo(alvo) : escolhendo ? "Toque no site, no item que fica ao lado do novo." : "Nenhum lugar escolhido."),
    h("div", { class: "l" }, h("button", { class: "b", type: "button", "data-f": "nv-onde", onclick: () => escolhendo ? (para(), desenha()) : escolhe("lugar") }, escolhendo ? "Parar de escolher" : alvo ? "Trocar o lugar" : "Escolher o lugar no site")),
    comTexto && h("p", { class: "s" }, "Aparece para todos que abrem o site. Não escreva dados de pacientes."), erro,
    h("div", { class: "l" }, h("button", { class: "b", type: "button", onclick: () => { para(); novo = null; marca(null); desenha(); } }, "Cancelar"),
      h("button", { class: "b k", type: "button", "data-f": "nv-ok", onclick: () => { const f = falta(); if (f) { erro.textContent = f; return; }
        para(); const x = { id: n.id || "n" + Date.now().toString(36), tipo: n.tipo, alvo: n.alvo, pos: n.pos, texto: n.texto, link: n.link, imagem: n.imagem }; novo = null; marca(null);
        muda(s => { const i = s.novos.findIndex(y => y.id === x.id); if (i < 0) s.novos.push(x); else s.novos[i] = x; });
        alvoSel = document.getElementById("ad-" + x.id); escopo = "um"; if (alvoSel) alvoSel.scrollIntoView({ block: "center" }); desenha(); } }, n.editando ? "Salvar" : "Adicionar"))];
}
// a imagem é redesenhada (o que apaga local e data da foto) e vai dentro do design.js, para funcionar sem internet
async function leImagem(f) {
  if (!f) throw new Error("Nenhuma imagem escolhida.");
  const u = URL.createObjectURL(f), i = new Image();
  try { await new Promise((ok, no) => { i.onload = ok; i.onerror = () => no(new Error("Não consegui abrir esta imagem.")); i.src = u; }); } finally { URL.revokeObjectURL(u); }
  for (let l = Math.min(1000, i.naturalWidth); l >= 120; l = Math.round(l * .75)) {
    const c = document.createElement("canvas"); c.width = l; c.height = Math.max(1, Math.round(i.naturalHeight * l / i.naturalWidth)); c.getContext("2d").drawImage(i, 0, 0, c.width, c.height);
    const d = c.toDataURL("image/webp", .85); if (d.length < 300000 && imagemOk(d)) return d;
  }
  throw new Error("A imagem é grande demais.");
}

/* ---------- escolher um item tocando no site ---------- */
function marca(x) {
  if (!realce) return; if (!x || !x.isConnected) { realce.hidden = true; return; }
  const r = x.getBoundingClientRect(); realce.hidden = !(r.width || r.height);
  realce.style.cssText = "left:" + (r.left - 2) + "px;top:" + (r.top - 2) + "px;width:" + (r.width + 4) + "px;height:" + (r.height + 4) + "px"; realce.firstChild.textContent = rotulo(x);
  realce.firstChild.style.bottom = r.top < 28 ? "auto" : ""; realce.firstChild.style.top = r.top < 28 ? "0" : "";
}
const doPainel = e => e.composedPath().includes(host);
function sob(e) {
  let x = e.composedPath()[0]; if (!x || x.nodeType !== 1) return null;
  const novoEl = x.closest("ad-novo"); if (novoEl) return novoEl;
  const svg = x.closest("svg"); if (svg) x = fixos.has(svg) && svg.classList.length ? svg : svg.parentElement;
  // texto sozinho dentro de um botão: quem foi tocado é o botão
  const b = x && x.closest("button,a"); if (b && b !== x && b.textContent.trim() === x.textContent.trim()) x = b;
  return x === document.body || x === raiz ? null : x;
}
function aoPassar(e) { if (doPainel(e)) return; marca(sob(e)); }
function aoTocar(e) {
  if (doPainel(e)) return; e.stopImmediatePropagation(); if (e.type !== "pointerdown") e.preventDefault(); if (e.type !== "click") return;
  const x = sob(e); if (!x) return;
  if (noPapel(x)) { aviso.textContent = "Folha de impressão: o agente não altera."; return; }
  if (escolhendo === "lugar") {
    const a = x.closest("button,a,label,summary") || x, s = a.localName === "ad-novo" ? "" : seletorUnico(a);
    if (!s || a.closest(SITE.areas)) { aviso.textContent = "Aqui o conteúdo é criado pelo site. Escolha um título ou botão fixo."; return; }
    novo.alvo = s; para(); desenha(); marca(a); return;
  }
  alvoSel = x; escopo = "um"; para(); desenha();
}
const TOQUES = ["pointerdown", "mousedown", "mouseup", "click", "dblclick"];
function escolhe(q) { escolhendo = q; alvoSel = null; aba = "elementos"; TOQUES.forEach(t => window.addEventListener(t, aoTocar, true)); window.addEventListener("mousemove", aoPassar, true); marca(null); desenha(); }
function para() { escolhendo = null; TOQUES.forEach(t => window.removeEventListener(t, aoTocar, true)); window.removeEventListener("mousemove", aoPassar, true); }
["scroll", "resize"].forEach(t => window.addEventListener(t, () => { if (realce && !realce.hidden && host.isConnected) marca(alvoSel); }, { capture: true, passive: true }));

/* ---------- início ---------- */
const aoTrocarModo = () => { aplica(comparando ? vazio() : st); desenha(); };
if (midiaEscura.addEventListener) midiaEscura.addEventListener("change", aoTrocarModo); else midiaEscura.addListener(aoTrocarModo);
window.addEventListener("keydown", e => { if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === "KeyD") { e.preventDefault(); e.stopImmediatePropagation(); host && host.isConnected ? fecha() : abre(); } }, true);
aplica(st);                     // antes de a página aparecer, para não piscar o visual antigo
if (igual(st, publicado)) guarda();   // rascunho já publicado: some
function pronto() { retrata(); aplica(st); if (/[?&]design\b/.test(location.search)) abre(); }
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", pronto); else pronto();
window.AgenteDesign = { abrir: abre, fechar: fecha };
if (TAG && TAG.hasAttribute("data-teste")) window.AgenteDesign.teste = { TEMAS, problemas, entende, pede, limpa, geraCss, arquivo, seletorUnico, seletorGrupo, porQueNaoEsconde, fixos, vazio,
  le: () => copia(st), poe: e => { st = limpa(e); confirma(); }, recusados };
})();

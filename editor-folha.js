/* =====================================================================
   EDITOR DA FOLHA IMPRESSA (pedido do autor, 01/01/2027)
   Edição à mão da folha de avaliação, paciente por paciente: tocar em qualquer parte da folha, arrastar o canto para mudar
   o tamanho, mudar o estilo, tirar, mover e acrescentar campos e linhas. O que se vê na tela é a própria folha que vai para
   a impressora: as mudanças entram nos blocos ANTES de o site dividir a folha em páginas.
   - Só a conta do autor: data-conta = SHA-256 do id da conta (sem ela, fica fechado para todos; aberto do disco ou em
     localhost fica liberado, para testar). Isso esconde a ferramenta; não é uma barreira de segurança.
   - O desenho fica em fa_j.v, dentro da ficha do paciente (cifrado e sincronizado com ela). Nada vai para o repositório.
       v = { f: {folha inteira}, e: { chave: {estilo} }, n: [itens acrescentados], o: { grupo: [ordem] } }
   - Chaves: o que é texto do paciente (parágrafo, item da prescrição) é reconhecido pelo próprio texto. Se o texto mudar, a
     mudança antiga deixa de valer e o texto novo aparece: nunca some uma informação nova por causa de uma edição velha.
   - Modelos (settings.faDes, no aparelho) guardam só o desenho, sem nenhum texto do paciente.
   Sem contenteditable, inset, :is(), .at() nem structuredClone (Chromium 86).
   ===================================================================== */
(function () {
  "use strict";
  var tag = document.currentScript;
  var CONTA = String((tag && tag.getAttribute("data-conta")) || "").trim().toLowerCase();
  var LOCAL = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  var MM = 96 / 25.4, RE_COR = /^#[0-9a-f]{6}$/i;
  var FONTES = { "": "Da folha (Verdana)", arial: "Arial", georgia: "Georgia (com serifa)", times: "Times", mono: "Consolas (máquina)", tahoma: "Tahoma (estreita)" };
  var FAM = { arial: "Arial,Helvetica,sans-serif", georgia: "Georgia,'Times New Roman',serif", times: "'Times New Roman',Times,serif", mono: "Consolas,'Courier New',monospace", tahoma: "Tahoma,Geneva,sans-serif" };
  var TEMAS = { "": ["Atual", "#1F3A5F"], limpo: ["Minimalista", "#333333"], classico: ["Clássico", "#4A2C1A"], tec: ["Tecnológico", "#006B75"], cyber: ["Cyberpunk", "#B0007A"], pb: ["Preto e branco", "#000000"] };
  var CORES = ["#000000", "#1F3A5F", "#B3261E", "#1B6E3C", "#8A5A00", "#6A3FA0"], FUNDOS = ["#FFF3B0", "#FDE2DF", "#DFF3E4", "#E3ECF5", "#EEEEEE"];

  var CSS = [
    /* ---- papel ---- */
    ".ef-sec{display:flex;flex-direction:column}",
    ".ef-campo{display:flex;align-items:flex-end;gap:1mm;margin:.7mm 0;min-height:4.4mm;line-height:1.3;white-space:normal;min-width:0}",
    ".ef-campo .v{flex:1 1 auto;min-width:10mm;min-height:1.3em;border-bottom:.3mm solid #555;font-weight:700;overflow-wrap:anywhere;padding:0 1mm}",
    ".ef-campo.lado{display:inline-flex;flex:1 1 30mm;margin:0}",
    ".ef-campo .o{white-space:nowrap;margin-right:2mm}",
    ".ef-linha{height:7mm;border-bottom:.2mm solid #7d8b9b;flex:none}",
    ".ef-texto{white-space:pre-wrap;overflow-wrap:anywhere;margin:.7mm 0;line-height:1.3;flex:none}",
    ".ef-esp{flex:none}",
    "tr.ef-espt td{border-color:transparent!important;background:none!important}",
    ".fa-lin{height:var(--ef-lin,7mm)}",
    ".ef-cor *{color:inherit!important}.ef-fw *{font-weight:inherit!important}.ef-it *{font-style:inherit!important}.ef-ff *{font-family:inherit!important}",
    ".ef-bg>td,.ef-bg>th{background:transparent!important}",
    ".fd-ar.ef-sol,.ef-sol .fd-ar{height:auto;min-height:4.4mm;line-height:1.4;flex-wrap:wrap}",
    ".fd-a2.ef-sol,.ef-sol .fd-a2{grid-auto-rows:minmax(4.4mm,auto);line-height:1.4}",
    ".ef-sol .fd-ln,.fd-c.ef-sol .fd-ln{height:auto;min-height:1.3em;line-height:1.3}",
    ".ef-sol .fd-ar.vp{font-size:.89em}",
    ".ef-alto{align-items:flex-end!important}",
    ".ef-lado{display:flex;gap:3mm;align-items:stretch}.ef-lado>.fa-bl{flex:1 1 0;min-width:0}",
    ".ef-tema .fa-cab{color:var(--ef-c);border-color:var(--ef-c)}",
    ".ef-tema .fa-h{color:var(--ef-c);border-left-color:var(--ef-c);background:var(--ef-f)}",
    ".ef-tema .fd-ph,.ef-tema .fd-at,.ef-tema .fa-t thead th,.ef-tema .fa-rx tr.g td{color:var(--ef-c)}",
    ".ef-tema .fd-ph .fd-l{background:var(--ef-c)}.ef-tema .fa-t thead th,.ef-tema .fa-rx tr.g td{background:var(--ef-f)}",
    ".ef-t-limpo .fa-h{background:none;border-left:0;border-bottom:.2mm solid var(--ef-c);padding-left:0}",
    ".ef-t-limpo .fa-id{border:0;padding-left:0}.ef-t-limpo .fa-cab{border-bottom-width:.2mm}.ef-t-limpo .fa-t thead th{background:none}",
    ".ef-t-classico .fa-h{background:none;border-left:0;border-top:.2mm solid var(--ef-c);border-bottom:.2mm solid var(--ef-c);letter-spacing:.04em}",
    ".ef-t-classico .fa-cab{border-bottom:.9mm double var(--ef-c)}.ef-t-classico .fa-id{border-radius:0;border-color:var(--ef-c)}",
    ".ef-t-tec .fa-h{text-transform:uppercase;letter-spacing:.08em;border-left-width:2.2mm}.ef-t-tec .fa-id{border-radius:0;border-left:2.2mm solid var(--ef-c)}",
    ".ef-t-cyber .fa-h{background:#14061F;color:#5CF2FF;border-left:2.2mm solid #FF2BD6;text-transform:uppercase;letter-spacing:.08em}.ef-t-cyber .fa-h small{color:#FFD9F6}",
    ".ef-t-cyber .fa-id{border:.4mm solid #FF2BD6;border-radius:0}.ef-t-cyber .fa-cab{border-bottom:.7mm solid #FF2BD6}",
    ".ef-t-pb .fa-h{background:none;border:.3mm solid #000}.ef-t-pb .fa-h small,.ef-t-pb .fa-id small{color:#000}.ef-t-pb .fa-t thead th,.ef-t-pb .fa-rx tr.g td,.ef-t-pb .fa-lab td.alt{background:none}",
    /* ---- tela ---- */
    "#efTela{position:fixed;left:0;top:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#6d7885;color:var(--ink,#1B2A41);overflow:hidden}",
    "#efTela[open]{display:grid;grid-template-columns:minmax(0,1fr) 340px;grid-template-rows:auto minmax(0,1fr)}",
    "#efTela *{box-sizing:border-box}",
    "#efTela .ef-barra{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:6px 8px;align-items:center;background:var(--card,#fff);border-bottom:1px solid var(--line,#ccc);padding:8px 12px}",
    "#efTela .ef-barra b{flex:1 1 160px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--accent,#1F3A5F)}",
    "#efTela button,#efTela select{font:inherit;font-size:.84rem;min-height:36px;padding:5px 10px;border:1px solid var(--line,#ccc);border-radius:8px;background:var(--card,#fff);color:var(--ink,#1B2A41);cursor:pointer}",
    "#efTela button:disabled{opacity:.4;cursor:default}#efTela button.on{background:var(--accent,#1F3A5F);color:var(--card,#fff);border-color:var(--accent,#1F3A5F)}",
    "#efTela button:focus-visible,#efTela input:focus-visible,#efTela textarea:focus-visible,#efTela select:focus-visible{outline:3px solid #2F7DD1;outline-offset:1px}",
    "#efTela .ef-mesa{position:relative;overflow-x:auto;overflow-y:scroll;padding:14px;touch-action:pan-x pan-y}",
    "#efTela .ef-folha{position:relative;margin:0 auto 14px;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.4);overflow:hidden}",
    "#efTela .ef-folha>.fa-pag{transform-origin:0 0;cursor:pointer;-webkit-user-select:none;user-select:none}",
    "#efTela .ef-passa{outline:1px dashed #2F7DD1;outline-offset:1px}",
    "#efTela .ef-cx{position:absolute;border:2px solid #2F7DD1;pointer-events:none;z-index:3}",
    "#efTela .ef-al{position:absolute;width:30px;height:30px;pointer-events:auto;touch-action:none;display:grid;place-items:center}",
    "#efTela .ef-al::after{content:'';width:12px;height:12px;background:#fff;border:2px solid #2F7DD1;border-radius:3px}",
    "#efTela .ef-al.e{right:-16px;top:50%;margin-top:-15px;cursor:ew-resize}#efTela .ef-al.s{bottom:-16px;left:50%;margin-left:-15px;cursor:ns-resize}#efTela .ef-al.se{right:-16px;bottom:-16px;cursor:nwse-resize}",
    "#efTela .ef-med{position:absolute;right:0;top:-26px;background:#1B2A41;color:#fff;font-size:12px;padding:2px 6px;border-radius:5px;white-space:nowrap}",
    "#efTela .ef-pn{background:var(--card,#fff);border-left:1px solid var(--line,#ccc);overflow:auto;padding:12px;font-size:.86rem;line-height:1.4}",
    "#efTela .ef-pn h3{margin:14px 0 6px;font-size:.84rem;color:var(--accent,#1F3A5F)}#efTela .ef-pn h3:first-child{margin-top:0}#efTela .ef-pn p{margin:4px 0;color:var(--muted,#5b6675);font-size:.8rem}",
    "#efTela .ef-l{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:4px 0}#efTela .ef-l>span{min-width:74px}",
    "#efTela .ef-pn input[type=text],#efTela .ef-pn input[type=number],#efTela .ef-pn textarea{font:inherit;font-size:16px;width:100%;padding:7px 9px;border:1px solid var(--line,#ccc);border-radius:8px;background:var(--field,#fff);color:var(--ink,#1B2A41)}",
    "#efTela .ef-pn input[type=number]{width:84px}#efTela .ef-pn input[type=color]{width:40px;height:36px;padding:2px;border:1px solid var(--line,#ccc);border-radius:8px;background:none;cursor:pointer}",
    "#efTela .ef-pn label{display:block;margin:6px 0}#efTela .ef-pn label>span{display:block;margin-bottom:3px}",
    "#efTela button.ef-c{width:30px;min-height:30px;padding:0;border-radius:50%}",
    "#efTela .ef-fora{display:flex;gap:6px;align-items:center;justify-content:space-between;border-top:1px solid var(--line,#ddd);padding:4px 0}#efTela .ef-fora span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    "#efTela .ef-av{color:var(--coral,#B3261E)}",
    "@media (max-width:820px){#efTela[open]{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) 44vh}#efTela .ef-pn{border-left:0;border-top:1px solid var(--line,#ccc)}#efTela .ef-mesa{padding:8px 18px 18px 8px}}",
    "@media print{#efTela{display:none!important}}"
  ].join("\n");

  /* ---------- utilidades ---------- */
  function hash(t) { // cyrb53
    var a = 0xdeadbeef, b = 0x41c6ce57, i, c; t = String(t).replace(/\s+/g, " ").trim();
    for (i = 0; i < t.length; i++) { c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  function slug(t) { return String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40); }
  function curto(t, n) { t = String(t || "").replace(/\s+/g, " ").trim(); n = n || 46; return t.length > n ? t.slice(0, n - 1) + "…" : t; }
  function num(v, a, b) { v = Number(v); return isFinite(v) ? Math.min(b, Math.max(a, Math.round(v * 10) / 10)) : null; }
  function clara(c, q) { return "#" + [1, 3, 5].map(function (i) { var x = parseInt(c.substr(i, 2), 16); return ("0" + Math.round(x + (255 - x) * q).toString(16)).slice(-2); }).join(""); }
  function vazio(o) { return !o || !Object.keys(o).length; }
  var RE_PAC = /\/[pr]:/;       // chave feita com o texto do paciente

  /* só passa o que o editor sabe escrever (a ficha pode ter vindo de outro aparelho ou de um backup) */
  function limpaE(o) {
    var r = {}, n; if (!o || typeof o !== "object") return r;
    if (o.x) r.x = 1; if (o.m) r.m = 1; if (o.l) r.l = 1;
    ["b", "i", "u"].forEach(function (k) { if (o[k] === 0 || o[k] === 1) r[k] = o[k]; });
    [["w", 5, 192], ["h", 1, 250], ["s", 5, 40]].forEach(function (q) { if (o[q[0]] != null && (n = num(o[q[0]], q[1], q[2])) != null) r[q[0]] = n; });
    ["c", "g"].forEach(function (k) { if (RE_COR.test(o[k] || "")) r[k] = o[k]; });
    if (/^(left|center|right)$/.test(o.al || "")) r.al = o.al;
    if (Object.prototype.hasOwnProperty.call(FAM, o.ff || "")) r.ff = o.ff;
    if (typeof o.t === "string") r.t = o.t.slice(0, 4000);
    return r;
  }
  function limpa(v) {
    var r = { f: {}, e: {}, n: [], o: {} }, f; if (!v || typeof v !== "object") return r;
    f = v.f || {}; if (f.tema && Object.prototype.hasOwnProperty.call(TEMAS, f.tema)) r.f.tema = f.tema; if (Object.prototype.hasOwnProperty.call(FAM, f.ff || "")) r.f.ff = f.ff; if (RE_COR.test(f.c || "")) r.f.c = f.c; if (f.sn) r.f.sn = 1; if (f.s != null && num(f.s, 6, 14) != null) r.f.s = num(f.s, 6, 14);
    if (v.e && typeof v.e === "object") Object.keys(v.e).slice(0, 800).forEach(function (k) { var q = limpaE(v.e[k]); if (k.length < 200 && !vazio(q)) r.e[k] = q; });
    if (Array.isArray(v.n)) v.n.slice(0, 200).forEach(function (q) { if (q && /^[a-z0-9]{3,24}$/.test(q.id || "") && /^(campo|linha|texto|marca)$/.test(q.tp || "") && q.p)
      r.n.push({ id: q.id, p: String(q.p).slice(0, 60), a: String(q.a || "").slice(0, 200), tp: q.tp, l: q.l ? 1 : 0, t: String(q.t || "").slice(0, 200), v: String(q.v || "").slice(0, 4000) }); });
    if (v.o && typeof v.o === "object") Object.keys(v.o).slice(0, 200).forEach(function (k) { if (Array.isArray(v.o[k])) r.o[k] = v.o[k].filter(function (q) { return typeof q === "string"; }).slice(0, 400); });
    return r;
  }
  function enxuga(v) { var r = {}; if (!vazio(v.f)) r.f = v.f; if (!vazio(v.e)) r.e = v.e; if (v.n.length) r.n = v.n; if (!vazio(v.o)) r.o = v.o; return vazio(r) ? null : r; }
  /* desenho sem nada do paciente: saem as chaves feitas com texto, os textos livres e o que foi escrito nos campos */
  function semPaciente(v) {
    var r = limpa(JSON.parse(JSON.stringify(v))), ids = {};
    r.n = r.n.filter(function (q) { return q.tp !== "texto"; }).map(function (q) { if (q.tp !== "marca") q.v = ""; if (RE_PAC.test(q.a)) q.a = ""; ids["n:" + q.id] = 1; return q; });
    Object.keys(r.e).forEach(function (k) { if (RE_PAC.test(k) || (k.slice(0, 2) === "n:" && !ids[k])) delete r.e[k]; });
    Object.keys(r.o).forEach(function (k) { r.o[k] = r.o[k].filter(function (q) { return !RE_PAC.test(q) && (q.slice(0, 2) !== "n:" || ids[q]); }); if (RE_PAC.test(k) || r.o[k].length < 2) delete r.o[k]; });
    return r;
  }

  window.EditorFolha = function (S) {
    function el(tg, at) {   // como o el() do site, mais os eventos (onclick, onchange…)
      var a = {}, ev = {}; Object.keys(at || {}).forEach(function (k) { (typeof at[k] === "function" ? ev : a)[k] = at[k]; });
      var e = S.el.apply(null, [tg, a].concat(Array.prototype.slice.call(arguments, 2))); Object.keys(ev).forEach(function (k) { e.addEventListener(k.slice(2), ev[k]); }); return e;
    }
    var st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    var info = {};    // por paciente, da última montagem: itens tirados, itens sem lugar, ordem dos grupos

    /* ---------- de quem é ---------- */
    var visto = { uid: null, h: "" };
    function marcaConta() {
      var u = S.conta() || ""; if (u === visto.uid) return; visto = { uid: u, h: "" };
      if (!u || !window.crypto || !crypto.subtle) return;
      crypto.subtle.digest("SHA-256", new TextEncoder().encode(u)).then(function (b) {
        if (visto.uid !== u) return; visto.h = Array.prototype.map.call(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join(""); S.tela(); });
    }
    function pode() { if (LOCAL) return true; marcaConta(); return !!CONTA && !!visto.h && visto.h === CONTA; }
    function des(id) { var p = S.pac(id); return limpa(p && S.j(p.data).v); }
    function temDes(id) { var p = S.pac(id); return !!(p && S.j(p.data).v); }

    /* ---------- chaves: cada parte da folha ganha data-ef (chave) e data-efn (nome para a tela) ---------- */
    function Marcador(k) { var usadas = {}; return function (e, ch, nome, tipo) { var c = k + "/" + ch, n = (usadas[c] = (usadas[c] || 0) + 1); if (n > 1) c += "~" + n;
      e.setAttribute("data-ef", c); e.setAttribute("data-efn", curto(nome)); if (tipo) e.setAttribute("data-eft", tipo); return c; }; }
    function rotulo(e) {
      var q = e.querySelector(".fd-cl"); if (q) return q.textContent.replace(/:\s*$/, "");
      if (e.classList.contains("fd-cbw")) return e.textContent.replace("✓", "").trim();
      if (e.classList.contains("fd-ev5") && e.firstElementChild) return rotulo(e.firstElementChild); if (e.classList.contains("fd-eq")) return "perguntas";
      q = e.querySelector("span,small,b"); return ((q && e.matches(".fd-ec") ? q.textContent : e.textContent) || "").replace(/^\((X| )\)\s*/, "").replace(/:\s*$/, "").trim();
    }
    function marcaTabela(M, t) {
      M(t, "t", "Tabela", "tabela");
      t.querySelectorAll("tbody tr").forEach(function (r) { var th = r.querySelector("th"), n = th && th.firstChild ? th.firstChild.textContent : ""; M(r, "l:" + slug(n), "Linha " + n, "tr"); });
    }
    function marcaQuadros(M, raiz) {
      raiz.querySelectorAll(".fd-pb").forEach(function (q) {     // cada parte (Dados vitais, Ventilação…) vira um grupo só
        var sec = null; Array.prototype.slice.call(q.children).forEach(function (c) {
          if (c.classList.contains("fd-at")) { sec = el("div", { class: "ef-sec" }); c.parentNode.insertBefore(sec, c); M(sec, "s:" + slug(c.textContent), "Parte " + c.textContent, "grupo"); }
          if (sec && c !== sec) sec.appendChild(c); }); });
      raiz.querySelectorAll(".fd-pb,.fd-ph,.fd-at,.fd-ar,.fd-a2,.fd-c,.fd-op1,.fd-ec,.fd-ev5,.fd-eq,.fd-eq>div,.fd-eqx,.fd-eqt,.fd-ativ,.fd-ativ>b,.fd-cbw,.fd-ass").forEach(function (e) {
        var c = e.classList, s = e.closest(".ef-sec"), sk = s ? slug((s.querySelector(".fd-at") || s).textContent) + "." : "", r = rotulo(e);
        if (c.contains("fd-pb")) M(e, "quadro", "Quadro inteiro", "grupo");
        else if (c.contains("fd-ph")) M(e, "titulo", "Título do quadro", "txt");
        else if (c.contains("fd-at")) M(e, "h:" + sk, "Título " + e.textContent, "txt");
        else if (c.contains("fd-ar") || c.contains("fd-a2") || c.contains("fd-ev5") || c.contains("fd-eq")) M(e, "ln:" + sk + slug(r).slice(0, 24), "Linha de " + curto(r, 24), "grupo");
        else if (c.contains("fd-op1") || c.contains("fd-cbw")) { var g = e.parentNode.closest("[data-ef]"); M(e, "op:" + sk + (g ? slug(g.getAttribute("data-efn")) + "." : "") + slug(r), "Opção " + r, "op"); }
        else if (c.contains("fd-ativ")) M(e, "ativ", "Atividades concluídas", "grupo");
        else if (c.contains("fd-ass")) M(e, "ass", "Assinatura", "txt1");
        else if (c.contains("fd-eqt")) M(e, "qt", "Título das queixas", "txt");
        else if (c.contains("fd-eqx")) M(e, "qx", "Queixas e demandas", "grupo");
        else if (e.tagName === "B") M(e, "ab", "Título das atividades", "txt");
        else if (e.parentNode.classList.contains("fd-eq")) { var p = e.firstChild ? e.firstChild.textContent : ""; M(e, "q:" + slug(p), "Pergunta " + p.replace(/^•\s*/, ""), "perg"); }
        else { var de = e.querySelectorAll(".fd-c"); M(e, "c:" + sk + slug(r), de.length ? "Campos " + Array.prototype.map.call(de, rotulo).join(" e ") : "Campo " + r, de.length ? "grupo" : "campo"); } });
    }
    function marcaAtomo(M, a) {
      if (a.matches("p.fa-p")) M(a, "p:" + hash(a.textContent), a.textContent, "par");
      else if (a.tagName === "TR") M(a, "r:" + hash(a.classList.contains("g") ? a.textContent : Array.prototype.slice.call(a.children, 1).map(function (c) { return c.textContent; }).join("|")), a.classList.contains("g") ? a.textContent : a.children[1].textContent, "tr");
      else if (a.matches(".fd-pag")) marcaQuadros(M, a);
      else { if (a.tagName === "TABLE") marcaTabela(M, a); a.querySelectorAll("table").forEach(function (t) { marcaTabela(M, t); }); a.querySelectorAll("p").forEach(function (q) { M(q, "p:" + hash(q.textContent), q.textContent, "par"); }); }
    }

    /* ---------- estilo de um item ---------- */
    function imp(e, k, v) { e.style.setProperty(k, v, "important"); }
    function estilo(e, o) {
      var bl = e.classList.contains("fa-bl"), id = e.parentNode && e.parentNode.classList && e.parentNode.classList.contains("fa-id"), tr = e.tagName === "TR";
      if (o.w && !tr) {
        if (id) e.style.gridColumn = "span " + Math.min(8, Math.max(1, Math.round(o.w / 23.5)));
        else { e.style.width = o.w + "mm"; e.style.maxWidth = "100%"; e.style.minWidth = "0"; e.style.flex = "0 0 auto"; } }
      if (o.h && !bl) { if (tr || e.classList.contains("ef-linha")) e.style.height = o.h + "mm"; else e.style.minHeight = o.h + "mm"; if (e.matches(".fd-c,.fd-ec,.ef-campo")) e.classList.add("ef-alto"); }
      if (o.s) { e.style.fontSize = o.s + "pt"; if (bl) e.querySelectorAll(".fd-pag").forEach(function (q) { q.style.fontSize = o.s + "pt"; }); if (id) e.querySelectorAll("b").forEach(function (q) { q.style.fontSize = "1em"; }); }
      if (o.s || o.h || o.w) { e.classList.add("ef-sol"); for (var q = e.parentElement; q && !q.classList.contains("fa-pag"); q = q.parentElement) if (q.matches(".fd-ar,.fd-a2")) q.classList.add("ef-sol"); }
      if (o.c) { imp(e, "color", o.c); e.classList.add("ef-cor"); }
      if (o.b != null) { imp(e, "font-weight", o.b ? "700" : "400"); e.classList.add("ef-fw"); }
      if (o.i != null) { imp(e, "font-style", o.i ? "italic" : "normal"); e.classList.add("ef-it"); }
      if (o.u != null) e.style.textDecoration = o.u ? "underline" : "none";
      if (o.ff) { imp(e, "font-family", FAM[o.ff]); e.classList.add("ef-ff"); }
      if (o.g) { imp(e, "background-color", o.g); if (tr) e.classList.add("ef-bg"); }
      if (o.al) { e.style.textAlign = o.al; e.style.justifyContent = o.al === "left" ? "flex-start" : o.al === "right" ? "flex-end" : "center"; if (tr) Array.prototype.forEach.call(e.children, function (c) { c.style.textAlign = o.al; }); }
      if (o.m && !tr) { e.style.border = ".3mm solid " + (o.c || "#333"); if (!bl) e.style.padding = ".5mm 1mm"; }
    }
    /* troca o texto: no parágrafo, o texto todo; no campo, só o rótulo */
    function alvoTexto(e) {
      var t = e.getAttribute("data-eft");
      if (t === "campo") return e.querySelector(".fd-cl") || e.querySelector("span,small");
      if (t === "txt1") return e.querySelector("span") || e;
      if (t === "txt") return e.classList.contains("fd-ph") ? e.lastElementChild : e.classList.contains("fa-h") ? e.firstElementChild : e;
      if (t === "cel") return e.querySelector("small");
      return t === "par" || t === "par0" ? e : null;
    }
    function textoDe(e) { var a = alvoTexto(e); if (!a) return null; var t = a.textContent; return e.getAttribute("data-eft") === "campo" ? t.replace(/:\s*$/, "") : t; }
    function poeTexto(e, t) {
      var a = alvoTexto(e), tp = e.getAttribute("data-eft"); if (!a) return;
      if (tp === "par") { var ps = S.ps(t); a.textContent = ""; ps.forEach(function (q, i) { if (i) a.appendChild(document.createTextNode("\n")); while (q.firstChild) a.appendChild(q.firstChild); }); }
      else a.textContent = tp === "campo" && t ? t + ":" : t;
    }

    /* ---------- itens acrescentados ---------- */
    function cria(n, onde, cols) {
      var e, k = "n:" + n.id, op = function (t) { return el("span", { class: "o", text: "( ) " + t }); };
      if (onde === "tr") { e = el("tr", {}); for (var i = 0; i < cols; i++) e.appendChild(el(i === 0 && cols > 3 ? "th" : "td", { class: i === 0 && cols > 3 ? "s" : null, text: cols === 3 ? ["", n.t, n.v][i] : i === 0 ? n.t : "" })); if (!n.t && !n.v) e.style.height = "7mm"; }
      else if (onde === "id") e = el("div", {}, el("small", { text: n.t || "Campo" }), el("b", { text: n.v || "\u00a0" }));
      else if (n.tp === "linha") e = el("div", { class: "ef-linha" });
      else if (n.tp === "texto") e = el("div", { class: "ef-texto", text: n.v || "Texto" });
      else if (n.tp === "marca") e = el("div", { class: "ef-campo" + (n.l ? " lado" : "") }, el("span", { text: (n.t || "Campo") + ":" }), el("span", {}, (n.v || "Sim, Não").split(",").map(function (q) { return q.trim(); }).filter(Boolean).slice(0, 12).map(op).reduce(function (f, q) { f.appendChild(q); return f; }, document.createDocumentFragment())));
      else e = el("div", { class: "ef-campo" + (n.l ? " lado" : "") }, n.t ? el("span", { text: n.t + ":" }) : null, el("span", { class: "v", text: n.v }));
      e.setAttribute("data-ef", k); e.setAttribute("data-efn", "Acrescentado: " + curto(n.t || n.v || (n.tp === "linha" ? "linha em branco" : "campo"), 30)); e.setAttribute("data-eft", onde === "tr" ? "tr" : "novo"); return e;
    }
    /* ordem de um grupo: os itens conhecidos trocam de lugar entre si; o que for novo fica onde o site o pôs */
    function ordena(lista, chave, ordem) {
      if (!ordem) return lista; var pos = {}; ordem.forEach(function (k, i) { pos[k] = i; });
      var sl = []; lista.forEach(function (e, i) { if (pos[chave(e)] != null) sl.push(i); });
      var q = sl.map(function (i) { return lista[i]; }).sort(function (a, b) { return pos[chave(a)] - pos[chave(b)]; }), r = lista.slice(); sl.forEach(function (i, j) { r[i] = q[j]; }); return r;
    }
    var ch = function (e) { return e.getAttribute ? e.getAttribute("data-ef") : null; };
    function grupoDe(e, bk) { var p = e.parentElement; return !p || p.classList.contains("fa-c") || p.classList.contains("fa-q") ? bk : ch(p) || (p.closest("[data-ef]") ? ch(p.closest("[data-ef]")) : bk) + ">" + p.tagName.toLowerCase(); }
    /* mexe dentro de um elemento já pronto (quadros, tabelas, identificação): acrescenta, ordena, tira e pinta */
    function dentro(raiz, bk, V, R, novos) {
      novos.forEach(function (n) { if (n.ok) return; var a = null;
        raiz.querySelectorAll("[data-ef]").forEach(function (q) { if (ch(q) === n.a) a = q; }); if (!a) return;
        var tr = a.tagName === "TR", cel = a.parentNode.classList.contains("fa-id"), e;
        if (!n.l && !tr && !cel) { var lin = a.closest(".fd-ar,.fd-a2,.fd-ev5,.fd-eq,.fd-ativ"); if (lin && raiz.contains(lin)) a = lin; }
        if (!n.l && !tr && a.classList.contains("ef-sec")) { a.appendChild(e = cria(n, "")); n.ok = 1; return; }   // no fim da parte escolhida
        if (a.classList.contains("fd-pb") || a.tagName === "TABLE") { e = a.tagName === "TABLE" ? cria(n, "tr", a.querySelector("tr").children.length) : cria(n, ""); (a.querySelector("tbody") || a).appendChild(e); n.ok = 1; return; }
        e = cria(n, tr ? "tr" : cel ? "id" : "", tr ? a.children.length : 0); a.parentNode.insertBefore(e, a.nextSibling); n.ok = 1; });
      var pais = []; raiz.querySelectorAll("[data-ef]").forEach(function (q) { if (q !== raiz && pais.indexOf(q.parentElement) < 0) pais.push(q.parentElement); });
      pais.forEach(function (p) { var fs = Array.prototype.filter.call(p.children, ch), g = fs.length && grupoDe(fs[0], bk), ord = V.o[g]; if (!ord || fs.length < 2) return;
        var nova = ordena(fs, ch, ord), marcas = fs.map(function (f) { var c = document.createComment(""); p.replaceChild(c, f); return c; }); marcas.forEach(function (c, i) { p.replaceChild(nova[i], c); }); });
      Array.prototype.slice.call(raiz.querySelectorAll("[data-ef]")).forEach(function (e) { aplica1(e, V, R); });
      raiz.querySelectorAll(".fd-ar,.fd-a2,.fd-ev5,.fd-eq").forEach(function (l) { if (!l.querySelector("[data-ef]") && l.parentNode) l.parentNode.removeChild(l); });   // linha que ficou sem nada
    }
    function aplica1(e, V, R) {
      var k = ch(e), o = V.e[k]; if (!o) return true;
      if (o.x) { R.fora.push([k, e.getAttribute("data-efn")]); if (e.parentNode) e.parentNode.removeChild(e); return false; }
      if (o.t != null) { e.setAttribute("data-efo", textoDe(e) || ""); poeTexto(e, o.t); }
      estilo(e, o); return true;
    }

    /* ---------- ganchos chamados pelo site ---------- */
    function blocos(id, bs) {
      if (!pode()) return bs; var V = des(id), R = info[id] = { fora: [], perdidos: [], ordem: {} }, usados = {};
      var novos = V.n.map(function (n) { return Object.assign({}, n); });
      bs.forEach(function (b) {
        var M = Marcador(b.k), o = V.e[b.k] || {}, mudou = 0, meus = novos.filter(function (n) { return n.p === b.k; }); b.ef = V;
        if (b.lin) { var w0 = b.wrap, L = V.e[b.k + "/linhas"]; b.wrap = function (els) { var w = w0(els); w.setAttribute("data-ef", b.k + "/linhas"); w.setAttribute("data-efn", "Linhas para escrever"); w.setAttribute("data-eft", "linhas");
          if (L) { var e2 = Object.assign({}, L); if (e2.h) { w.style.setProperty("--ef-lin", Math.max(4, e2.h) + "mm"); delete e2.h; } delete e2.x; estilo(w, e2); } return w; }; }
        else {
          b.atoms.forEach(function (a) { marcaAtomo(M, a); });
          b.atoms.forEach(function (a) { if (!ch(a) || a.tagName === "TABLE") { var h = el("div", {}, a); dentro(h, b.k, V, R, meus); } });
          b.atoms = b.atoms.filter(function (a) { return a.tagName !== "TABLE" || a.parentNode; });
          meus.forEach(function (n) { if (n.ok) return; var i = -1; b.atoms.forEach(function (a, j) { if (ch(a) === n.a) i = j; });
            var tr = b.atoms.length && b.atoms[0].tagName === "TR"; if (i < 0) { i = b.atoms.length - 1; if (n.a && n.a !== b.k && n.a !== b.k + "/tit") R.perdidos.push(n.t || n.v || "linha"); }
            b.atoms.splice(n.a === b.k + "/tit" ? 0 : i + 1, 0, cria(n, tr ? "tr" : "", 3)); n.ok = 1; mudou = 1; });
          b.atoms = ordena(b.atoms, ch, V.o[b.k]);
          var antes = b.atoms.length; b.atoms = b.atoms.filter(function (a) { var k = ch(a); return !k || a.tagName === "TABLE" || aplica1(a, V, R); }); if (b.atoms.length !== antes) mudou = 1;
          R.ordem[b.k] = b.atoms.map(ch).filter(Boolean);
          if (b.k === "rx") { var c = 0; b.atoms.forEach(function (a) { if (a.classList.contains("g")) c = 0; else a.firstChild.textContent = String(++c); });
            if (mudou && b.extra.indexOf("editada nesta folha") < 0) b.extra += " · editada nesta folha"; }
          if (!b.atoms.length) b.atoms.push(b.k === "rx" ? el("tr", {}, el("td", { colspan: "3", text: "—" })) : el("div", { class: "ef-esp", style: "height:1mm" }));
          if (o.h) b.atoms.push(b.k === "rx" ? el("tr", { class: "ef-espt", style: "height:" + o.h + "mm" }, el("td", { colspan: "3" })) : el("div", { class: "ef-esp", style: "height:" + o.h + "mm" }));
        }
        usados[b.k] = 1; });
      novos.forEach(function (n) { if (!n.ok && !usados[n.p] && n.p !== "id") R.perdidos.push(n.t || n.v || "linha"); });
      // dois blocos lado a lado viram um bloco só, que não se divide entre folhas
      var out = []; bs.forEach(function (b) { var a = out[out.length - 1];
        if (!a || !(V.e[b.k] || {}).l) { out.push(b); return; }
        var cx = function (q) { return caixa(el("div", { class: "fa-bl", "data-k": q.k }, S.tit(q, false), q.wrap(q.atoms)), q); };
        if (a.partes) { a.partes.push(b.k); a.atoms[0].appendChild(cx(b)); return; }
        out[out.length - 1] = { k: a.k + "+" + b.k, partes: [a.k, b.k], tit: "", extra: "", semTit: true, inteiro: true, junto: true, lin: false, atoms: [el("div", { class: "ef-lado" }, cx(a), cx(b))], wrap: function (els) { return el("div", {}, els[0]); } }; });
      return out;
    }
    /* a caixa do bloco (título + conteúdo), nas medidas e em cada folha */
    function caixa(box, b) {
      if (!b.ef || b.partes) return box; var V = b.ef, o = V.e[b.k], h = box.querySelector(":scope > .fa-h");
      box.setAttribute("data-ef", b.k); box.setAttribute("data-efn", "Bloco " + (b.tit || "")); box.setAttribute("data-eft", "bloco");
      if (h) { h.setAttribute("data-ef", b.k + "/tit"); h.setAttribute("data-efn", "Título " + b.tit); h.setAttribute("data-eft", "txt"); var q = V.e[b.k + "/tit"];
        if (q && q.x) { if (b.k === "rx") h.firstChild.textContent = ""; else box.removeChild(h); }
        else if (q) { if (q.t != null) { h.setAttribute("data-efo", b.tit); h.firstChild.textContent = q.t; } estilo(h, q); } }
      if (o) estilo(box, o); return box;
    }
    function pag(id, pg, corpo) {
      if (!pode()) return; var V = des(id), f = V.f, R = info[id] = info[id] || { fora: [], perdidos: [], ordem: {} };
      if (f.s) pg.style.setProperty("--fa-pt", f.s + "pt"); if (f.ff) pg.style.fontFamily = FAM[f.ff]; else if (f.tema === "classico") pg.style.fontFamily = FAM.georgia;
      if (f.tema || f.c) { var c = f.c || TEMAS[f.tema || ""][1]; pg.classList.add("ef-tema"); if (f.tema) pg.classList.add("ef-t-" + f.tema); pg.style.setProperty("--ef-c", c); pg.style.setProperty("--ef-f", clara(c, .88)); }
      var cab = pg.querySelector(".fa-cab:not(.c)"), q = pg.querySelector(".fa-id"); if (!cab && !q) return; var M = Marcador("id"), R1 = { fora: [], perdidos: [] };
      if (cab) { M(cab.querySelector("b"), "nome", "Título da folha", "par0"); M(cab.querySelector(".fa-marca"), "marca", "Marca Anamnesia", "op"); M(cab.lastElementChild, "data", "Data de emissão", "op"); cab.querySelectorAll("[data-ef]").forEach(function (e) { aplica1(e, V, R1); }); }
      if (q) { Array.prototype.forEach.call(q.children, function (c) { var r = c.querySelector("small").textContent; M(c, "c:" + slug(r), "Campo " + r, "cel"); }); M(q, "caixa", "Identificação", "grupo");
        var novos = V.n.filter(function (n) { return n.p === "id"; }).map(function (n) { return Object.assign({}, n); });
        novos.forEach(function (n) { var tem = Array.prototype.some.call(q.children, function (c) { return ch(c) === n.a; }); if (!tem) { q.appendChild(cria(n, "id")); n.ok = 1; } });
        dentro(q, "id", V, R1, novos); aplica1(q, V, R1); if (!q.children.length && q.parentNode) q.parentNode.removeChild(q); }
      R.foraId = R1.fora;
    }
    function fora(id) { var R = info[id], V = des(id), r = [], ja = {}; if (!R) return r;
      R.fora.concat(R.foraId || []).concat(Object.keys(V.e).filter(function (k) { return /\/tit$/.test(k) && V.e[k].x; }).map(function (k) { return [k, "Título " + S.nome(k.slice(0, -4), S.lay(S.pac(id)).x)]; }))
        .forEach(function (q) { if (!ja[q[0]]) { ja[q[0]] = 1; r.push(q); } }); return r; }

    /* ---------- botão na tela da folha ---------- */
    function botoes(id) {
      if (pode()) return [el("button", { class: "btn primary", type: "button", onclick: function () { abre(id); }, text: "Editar a folha à mão" })];
      if (!CONTA && visto.h) return [el("button", { class: "btn", type: "button", onclick: function () { window.prompt("O editor da folha ainda não foi ligado a nenhuma conta. Este é o código da conta em que você entrou (não é senha). Cole em data-conta=\"…\", na linha do editor-folha.js no index.html:", visto.h); }, text: "Ligar o editor nesta conta" })];
      return [];
    }
    function aviso(id) { if (!pode() || !temDes(id)) return ""; var n = fora(id).length, p = (info[id] || {}).perdidos || [];
      return "folha editada à mão" + (n ? " (" + n + (n === 1 ? " item tirado)" : " itens tirados)") : "") + (p.length ? "; " + p.length + " acrescentado(s) mudaram de lugar porque o texto ao lado mudou" : ""); }

    /* =================== A TELA DO EDITOR =================== */
    var T = null;   // { id, sel, dlg, mesa, pn, desf, ref, esc }
    function bt(t, f, c, dis, rot) { return el("button", { type: "button", class: c || null, onclick: f, disabled: dis ? true : null, title: rot || null, "aria-label": rot || null, text: t }); }
    function abre(id) {
      if (!pode() || !S.pac(id)) return; var d = document.getElementById("efTela"); if (d) d.remove();
      var mesa = el("div", { class: "ef-mesa" }), pn = el("div", { class: "ef-pn" }), barra = el("div", { class: "ef-barra" }); d = el("dialog", { id: "efTela", "aria-label": "Editar a folha à mão" }, barra, mesa, pn);
      document.body.appendChild(d); T = { id: id, sel: "", dlg: d, mesa: mesa, pn: pn, barra: barra, desf: [], ref: [], esc: 1 };
      d.addEventListener("close", function () { var i = T && T.id; T = null; d.remove(); if (i) S.refaz(i); });
      mesa.addEventListener("click", function (e) { if (e.target.closest(".ef-al")) return; var q = document.elementFromPoint(e.clientX, e.clientY); q = q && mesa.contains(q) ? q.closest("[data-ef]") : null; escolhe(q ? ch(q) : ""); });
      mesa.addEventListener("dblclick", function () { var c = pn.querySelector("[data-foco]"); if (c) { c.focus(); c.select(); } });
      mesa.addEventListener("pointerover", function (e) { mesa.querySelectorAll(".ef-passa").forEach(function (q) { q.classList.remove("ef-passa"); }); var q = e.pointerType === "mouse" && e.target.closest("[data-ef]"); if (q) q.classList.add("ef-passa"); });
      d.addEventListener("keydown", tecla); d.addEventListener("cancel", function (e) { if (T && T.sel) { e.preventDefault(); escolhe(""); } }); window.addEventListener("resize", tam); d.addEventListener("close", function () { window.removeEventListener("resize", tam); });
      if (d.showModal) d.showModal(); else d.setAttribute("open", ""); desenha();
    }
    function tam() { if (!T || T.larg === T.mesa.clientWidth) return; T.quieto = 1; desenha(); T.quieto = 0; }   // o teclado do celular muda só a altura: nada a refazer
    function tecla(e) {
      var campo = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName), c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (c && !campo && k === "z") { e.preventDefault(); if (e.shiftKey) refaz(); else desfaz(); }
      else if (c && !campo && k === "y") { e.preventDefault(); refaz(); }
      else if (!campo && (k === "delete" || k === "backspace") && T.sel) { e.preventDefault(); tira(T.sel); }
      else if (k === "escape" && T.sel) { e.preventDefault(); e.stopPropagation(); escolhe(""); }
    }
    /* ---- gravar, desfazer ---- */
    function foto() { return JSON.stringify(S.j(S.pac(T.id).data)); }
    function volta(f) { S.grava(T.id, function (o) { Object.keys(o).forEach(function (k) { delete o[k]; }); Object.assign(o, JSON.parse(f)); }); }
    function guarda() { if (T.tok && T.tok === T.ult) return; T.ult = T.tok; T.desf.push(foto()); if (T.desf.length > 80) T.desf.shift(); T.ref = []; }
    function desfaz() { if (!T.desf.length) return; T.ult = null; T.ref.push(foto()); volta(T.desf.pop()); desenha(); }
    function refaz() { if (!T.ref.length) return; T.ult = null; T.desf.push(foto()); volta(T.ref.pop()); desenha(); }
    function poeV(f) { S.grava(T.id, function (o) { var v = limpa(o.v); f(v); v = enxuga(limpa(v)); if (v) o.v = v; else delete o.v; }); }
    function muda(f) { guarda(); poeV(f); desenha(); }
    function mudaE(k, f) { muda(function (v) { var o = v.e[k] = v.e[k] || {}; f(o); }); }
    function arranjo(f) { guarda(); S.muda(T.id, f); desenha(); }

    /* ---- desenhar as folhas ---- */
    function desenha() {
      var m = T.mesa, sy = m.scrollTop, sx = m.scrollLeft, r = S.paginas(T.id), w = 192 * MM; T.r = r;
      T.larg = m.clientWidth; T.esc = Math.min(1.5, Math.max(.45, (m.clientWidth - 36) / w));
      m.replaceChildren.apply(m, r.pags.map(function (p) { var h = el("div", { class: "ef-folha" }, p); h.style.width = w * T.esc + "px"; p.style.transform = "scale(" + T.esc + ")"; return h; }));
      m.querySelectorAll(".ef-folha").forEach(function (h) { h.style.height = h.firstChild.offsetHeight * T.esc + "px"; });
      if (T.sel && !acha(T.sel).length) T.sel = "";
      m.scrollTop = sy; m.scrollLeft = sx; marca(); if (!T.quieto || !T.sel && T.tok) painel(); barra();
    }
    /* campo de digitar: a folha acompanha enquanto se escreve, sem refazer o painel; tudo o que foi digitado de uma vez é um "Desfazer" só */
    function vivo(c, f) { var t = 0, vai = function () { clearTimeout(t); t = 0; if (!T) return; T.quieto = 1; T.tok = c; try { f(c.value); } finally { if (T) { T.quieto = 0; T.tok = null; } } };
      c.addEventListener("input", function () { clearTimeout(t); t = setTimeout(vai, 350); }); c.addEventListener("change", function () { if (t) vai(); }); return c; }
    function acha(k) { return Array.prototype.filter.call(T.mesa.querySelectorAll("[data-ef]"), function (e) { return ch(e) === k; }); }
    function escolhe(k) { T.sel = k; marca(); painel(); T.pn.scrollTop = 0; }
    function barra() {
      var n = T.r.n, b = T.bts; if (!b) { b = T.bts = [el("b"), bt("↶ Desfazer", desfaz), bt("↷ Refazer", refaz), bt("Imprimir", function () { Promise.resolve(S.imprime(T.id)).then(function () { if (T) desenha(); }); }), bt("Pronto", function () { T.dlg.close(); }, "on")]; T.barra.replaceChildren.apply(T.barra, b); }
      b[0].textContent = S.rot(S.pac(T.id)) + " · " + n + (n === 1 ? " folha A4" : " folhas A4"); b[1].disabled = !T.desf.length; b[2].disabled = !T.ref.length;
    }
    /* ---- o contorno e os cantos de arrastar ---- */
    function marca() {
      T.mesa.querySelectorAll(".ef-cx").forEach(function (q) { q.remove(); }); if (!T.sel) return;
      acha(T.sel).forEach(function (e, i) {
        var t = e.getAttribute("data-eft"), cx = el("div", { class: "ef-cx" }), m = T.mesa.getBoundingClientRect(), q = e.getBoundingClientRect();
        cx.style.left = q.left - m.left + T.mesa.scrollLeft - 2 + "px"; cx.style.top = q.top - m.top + T.mesa.scrollTop - 2 + "px"; cx.style.width = q.width + 4 + "px"; cx.style.height = q.height + 4 + "px";
        if (i === 0) alcas(t).filter(function (a) { return a !== "s" || q.height > 26 || t === "tr" || t === "linhas"; }).forEach(function (a) { var h = el("div", { class: "ef-al " + a }); h.addEventListener("pointerdown", function (ev) { puxa(ev, a, e, cx); }); cx.appendChild(h); });
        T.mesa.appendChild(cx); });
    }
    function alcas(t) { return t === "tr" || t === "linhas" ? ["s"] : t === "tabela" || t === "cel" ? ["e"] : ["e", "s", "se"]; }
    function puxa(ev, a, e, cx) {
      ev.preventDefault(); ev.stopPropagation(); var h = ev.currentTarget, x0 = ev.clientX, y0 = ev.clientY, q = e.getBoundingClientRect(), esc = T.esc * MM, w0 = q.width / esc, h0 = q.height / esc, t = e.getAttribute("data-eft"), k = T.sel, o0 = des(T.id).e[k] || {};
      var med = el("span", { class: "ef-med" }), dw = a.indexOf("e") >= 0, dh = a.indexOf("s") >= 0, novo = null, lin = t === "linhas" ? e.querySelector(".fa-lin") : null, l0 = lin ? lin.getBoundingClientRect().height / esc : 0, nl = lin ? e.querySelectorAll(".fa-lin").length : 1;
      cx.appendChild(med); try { h.setPointerCapture(ev.pointerId); } catch (x) { /* sem captura, segue pelo próprio elemento */ }
      function anda(m) { var dx = (m.clientX - x0) / esc, dy = (m.clientY - y0) / esc; novo = {};
        if (dw) novo.w = num(w0 + dx, 5, 192);
        if (dh) novo.h = t === "bloco" ? num((o0.h || 0) + dy, 0, 200) : lin ? num(l0 + dy / nl, 4, 30) : num(h0 + dy, 2, 250);
        if (t !== "bloco" && !lin) estilo(e, Object.assign({}, o0, novo)); else if (t === "bloco" && dw) e.style.width = novo.w + "mm"; else if (lin) e.style.setProperty("--ef-lin", novo.h + "mm");
        var r = e.getBoundingClientRect(); cx.style.width = (t === "bloco" && dw ? novo.w * esc : r.width) + 4 + "px"; cx.style.height = (t === "bloco" && dh ? q.height + (novo.h - (o0.h || 0)) * esc : r.height) + 4 + "px";
        med.textContent = [dw ? "largura " + Math.round(novo.w) + " mm" : "", dh ? (t === "bloco" ? "espaço extra " : lin ? "linha de " : "altura ") + Math.round(novo.h) + " mm" : ""].filter(Boolean).join(" · "); }
      function fim(m) { h.removeEventListener("pointermove", anda); h.removeEventListener("pointerup", fim); h.removeEventListener("pointercancel", fim);
        if (!novo || m.type === "pointercancel") { desenha(); return; } mudaE(k, function (o) { if (dw) o.w = novo.w; if (dh) { if (novo.h >= 1) o.h = novo.h; else delete o.h; } }); }
      h.addEventListener("pointermove", anda); h.addEventListener("pointerup", fim); h.addEventListener("pointercancel", fim);
    }

    /* ---- ações ---- */
    function bloco(k) { var e = acha(k)[0], b = e && e.closest(".fa-bl"); return e && e.closest(".fa-id,.fa-cab") ? "id" : b ? ch(b) || b.getAttribute("data-k") : ""; }
    function ehBloco(k) { var e = acha(k)[0]; return !!e && e.getAttribute("data-eft") === "bloco"; }
    function tira(k) {
      var e = acha(k)[0]; if (!e) return; T.sel = "";
      if (ehBloco(k)) { arranjo(function (l) { var q = l.filter(function (z) { return z[0] === k; })[0]; if (!q) return false; q[1] = 0; }); return; }
      if (e.getAttribute("data-eft") === "linhas") { T.sel = bloco(k); tira(T.sel); return; }
      muda(function (v) { if (k.slice(0, 2) === "n:") { v.n = v.n.filter(function (n) { return "n:" + n.id !== k; }); delete v.e[k]; } else v.e[k] = { x: 1 }; });
    }
    function move(k, d) {
      if (ehBloco(k)) { arranjo(function (l) { var i = -1, j; l.forEach(function (q, z) { if (q[0] === k) i = z; }); j = i; do { j += d; } while (l[j] && !l[j][1]); if (i < 0 || !l[j]) return false; var t = l[i]; l[i] = l[j]; l[j] = t; }); return; }
      var e = acha(k)[0], bk = bloco(k), at = ((info[T.id] || {}).ordem || {})[bk], g, ks;
      if (at && at.indexOf(k) >= 0) { g = bk; ks = at.slice(); } else { g = grupoDe(e, bk); ks = Array.prototype.map.call(e.parentElement.children, ch).filter(Boolean); }
      var i = ks.indexOf(k), j = i + d; if (i < 0 || j < 0 || j >= ks.length) return; ks[i] = ks[j]; ks[j] = k; muda(function (v) { v.o[g] = ks; });
    }
    function poe(tp, lado) {
      var k = T.sel, b = bloco(k), id = "n" + S.uid().slice(-10).toLowerCase(), e = acha(k)[0]; if (!b) return;
      if (e.getAttribute("data-eft") === "linhas" || (e.getAttribute("data-eft") === "bloco" && e.querySelector(":scope > .fa-ls"))) return;
      T.sel = "n:" + id; muda(function (v) { v.n.push({ id: id, p: b, a: k, tp: tp, l: lado ? 1 : 0, t: tp === "campo" || tp === "marca" ? "Campo novo" : "", v: tp === "marca" ? "Sim, Não" : "" }); });
      var c = T.pn.querySelector("[data-foco]"); if (c) { c.focus(); c.select(); }
      var n = acha(T.sel)[0]; if (n && n.scrollIntoView) n.scrollIntoView({ block: "nearest" });
    }

    /* ---- o painel ---- */
    function linha(r) { return el.apply(null, ["div", { class: "ef-l" }, r ? el("span", { text: r }) : null].concat(Array.prototype.slice.call(arguments, 1))); }
    function cores(atual, lista, f, rot) { return lista.map(function (c) { var b = bt("", function () { f(c); }, "ef-c" + (atual === c ? " on" : ""), false, rot + " " + c); b.style.background = c; if (atual === c) b.style.boxShadow = "0 0 0 3px #2F7DD1"; return b; })
      .concat(el("input", { type: "color", value: atual || lista[0], "aria-label": rot + ": outra cor", onchange: function (e) { f(e.target.value); } }), atual ? bt("Tirar", function () { f(null); }) : null); }
    function fontes(atual, f) { return el("select", { "aria-label": "Letra", onchange: function (e) { f(e.target.value); } }, ...Object.keys(FONTES).map(function (k) { return el("option", { value: k, text: FONTES[k], selected: (atual || "") === k ? true : null }); })); }
    function troca(o, k, v) { if (v == null || v === "") delete o[k]; else o[k] = v; }
    function campoTx(rot, val, f, area, foco) { var a = vivo(area ? el("textarea", { rows: "3" }, val) : el("input", { type: "text", value: val }), f); if (foco) a.setAttribute("data-foco", "1"); return el("label", {}, el("span", { text: rot }), a); }
    function painel() { var c = T.sel ? pItem() : pFolha(); T.pn.replaceChildren.apply(T.pn, c.filter(Boolean)); }
    function pFolha() {
      var V = des(T.id), f = V.f, p = S.pac(T.id), L = S.lay(p), fs = L.l.filter(function (q) { return !q[1]; }), fi = fora(T.id), mods = modelos(), pt = f.s || S.pt(), perd = (info[T.id] || {}).perdidos || [];
      var poeF = function (k, v) { muda(function (q) { troca(q.f, k, v); }); };
      return [el("h3", { text: "Toque em qualquer parte da folha para mudar" }), el("p", { text: "Arraste os quadradinhos azuis para mudar o tamanho. O que você vê aqui é o que sai no PDF, só para este paciente." }),
        perd.length ? el("p", { class: "ef-av", text: "Foram para o fim do bloco, porque o texto ao lado mudou: " + perd.join("; ") + "." }) : null,
        el("h3", { text: "Estilo da folha" }), linha("", ...Object.keys(TEMAS).map(function (k) { return bt(TEMAS[k][0], function () { muda(function (v) { troca(v.f, "tema", k); delete v.f.c; }); }, (f.tema || "") === k ? "on" : ""); })),
        linha("Cor", ...cores(f.c, CORES, function (c) { poeF("c", c); }, "Cor da folha")), linha("Letra", fontes(f.ff, function (v) { poeF("ff", v); })),
        linha("Tamanho", bt("−", function () { poeF("s", num(pt - .5, 6, 14)); }, "", pt <= 6, "Diminuir a letra da folha"), el("b", { text: String(pt).replace(".", ",") + " pt" }), bt("+", function () { poeF("s", num(pt + .5, 6, 14)); }, "", pt >= 14, "Aumentar a letra da folha")),
        linha("", bt("Linhas de “Anotações” onde sobrar espaço", function () { poeF("sn", f.sn ? null : 1); }, f.sn ? "" : "on")),
        fi.length ? el("h3", { text: "Tirados desta folha" }) : null, ...fi.map(function (q) { return el("div", { class: "ef-fora" }, el("span", { text: q[1] }), bt("Pôr de volta", function () { muda(function (v) { if (v.e[q[0]]) { delete v.e[q[0]].x; } }); })); }),
        el("h3", { text: "Blocos que não estão na folha" }), fs.length ? linha("", ...fs.map(function (q) { return bt("+ " + S.nome(q[0], L.x), function () { arranjo(function (l) { l.forEach(function (z) { if (z[0] === q[0]) z[1] = 1; }); }); }); })) : el("p", { text: "Todos estão na folha. Bloco sem conteúdo na ficha não aparece." }),
        linha("", bt("+ Bloco de texto", function () { novoBloco("t"); }), bt("+ Bloco de linhas", function () { novoBloco("l"); })),
        el("h3", { text: "Modelos (" + S.modRot(p) + ")" }), el("p", { text: "Guarde este desenho para usar em outro paciente. Os textos do paciente não vão junto. Os modelos ficam neste aparelho." }),
        ...mods.map(function (m, i) { return el("div", { class: "ef-fora" }, el("span", { text: m.n }), el("span", {}, bt("Usar", function () { usaModelo(m); }), " ", bt("×", function () { if (confirm("Apagar o modelo “" + m.n + "”?")) { modelos().splice(i, 1); S.salva(); painel(); } }, "", false, "Apagar o modelo " + m.n))); }),
        linha("", bt("Guardar como modelo", function () { var n = (window.prompt("Nome do modelo (sem nome de paciente):", "Sem ventilação") || "").trim(); if (!n) return; modelos().push({ n: n.slice(0, 60), v: semPaciente(des(T.id)), l: L.l, x: L.x }); S.salva(); painel(); })),
        enxuga(V) ? el("h3", { text: "Recomeçar" }) : null, enxuga(V) ? linha("", bt("Voltar ao desenho original", function () { muda(function (v) { v.f = {}; v.e = {}; v.n = []; v.o = {}; }); })) : null];
    }
    function modelos() { var a = S.ajustes(), m = S.mod(S.pac(T.id)); a.faDes = a.faDes || {}; return (a.faDes[m] = Array.isArray(a.faDes[m]) ? a.faDes[m] : []); }
    function usaModelo(m) {
      guarda(); var x = Object.assign({}, m.x);
      S.muda(T.id, function (l, xx) { var meus = l.filter(function (q) { return q[0][0] === "x" && !x[q[0]]; }); l.splice.apply(l, [0, l.length].concat(m.l.map(function (q) { return q.slice(); }), meus)); Object.assign(xx, x); });
      poeV(function (v) { var n = limpa(m.v), meus = {}; v.n.forEach(function (q) { meus[q.id] = q; });
        n.n.forEach(function (q) { if (meus[q.id] && meus[q.id].v) q.v = meus[q.id].v; delete meus[q.id]; }); Object.keys(meus).forEach(function (i) { if (meus[i].v) { n.n.push(meus[i]); if (v.e["n:" + i]) n.e["n:" + i] = v.e["n:" + i]; } });
        Object.keys(v.e).forEach(function (k) { if (RE_PAC.test(k)) n.e[k] = v.e[k]; }); v.f = n.f; v.e = n.e; v.n = n.n; v.o = n.o; });
      desenha();
    }
    function novoBloco(tp) { var k = "x" + S.uid().slice(-9); guarda(); S.muda(T.id, function (l, x) { x[k] = [tp === "l" ? "Anotações" : "Bloco de texto", tp]; var i = -1; l.forEach(function (q, z) { if (q[0] === "av" && q[1]) i = z; }); l.splice(i < 0 ? l.length : i, 0, [k, 1, 5, 0]); });
      if (tp === "t") S.grava(T.id, function (o) { o.e = o.e || {}; o.e[k] = ["Escreva aqui", ""]; }); T.sel = k; desenha(); }
    function pItem() {
      var k = T.sel, e = acha(k)[0], V = des(T.id), o = V.e[k] || {}, t = e.getAttribute("data-eft"), nv = k.slice(0, 2) === "n:" ? V.n.filter(function (q) { return "n:" + q.id === k; })[0] : null, bk = bloco(k), p = S.pac(T.id), L = S.lay(p), eb = t === "bloco", lin = t === "linhas";
      var pai = e.parentElement && e.parentElement.closest("[data-ef]"), s = o.s || Math.round(parseFloat(getComputedStyle(e).fontSize) * .75 * 2) / 2, set = function (q, v) { mudaE(k, function (x) { troca(x, q, v); }); }, estB = function (q, css, v) { return o[q] != null ? !!o[q] : css ? parseInt(getComputedStyle(e)[css], 10) >= 600 : false; };
      var bold = estB("b", "fontWeight"), tx = nv ? null : textoDe(e), N = eb || lin ? S.ndef(bk, L.x, p) : null, q = N && L.l.filter(function (z) { return z[0] === bk; })[0], custom = eb && bk[0] === "x" && L.x[bk];
      var orig = e.hasAttribute("data-efo") ? e.getAttribute("data-efo") : tx, semAdd = lin || (eb && e.querySelector(":scope > .fa-ls")) || (bk === "id" && !e.closest(".fa-id"));
      return [linha("", bt("← Folha inteira", function () { escolhe(""); }), pai ? bt("↑ " + curto(pai.getAttribute("data-efn"), 26), function () { escolhe(ch(pai)); }, "", false, "Escolher o grupo em volta") : null),
        el("h3", { text: e.getAttribute("data-efn") }),
        linha("", bt("Tirar da folha", function () { tira(k); }, "ef-av"), V.e[k] ? bt("Voltar ao original", function () { muda(function (v) { delete v.e[k]; }); }) : null),
        nv && nv.tp !== "linha" && nv.tp !== "texto" ? campoTx(t === "tr" ? "Primeira coluna" : "Nome do campo", nv.t, function (v) { muda(function (d) { d.n.forEach(function (n) { if (n.id === nv.id) n.t = v; }); }); }, false, true) : null,
        nv && nv.tp !== "linha" && !(t === "tr" && e.children.length !== 3) ? campoTx(nv.tp === "marca" ? "Opções, separadas por vírgula" : nv.tp === "texto" ? "Texto" : "Já escrito (em branco para preencher à mão)", nv.v, function (v) { muda(function (d) { d.n.forEach(function (n) { if (n.id === nv.id) n.v = v; }); }); }, nv.tp === "texto", nv.tp === "texto") : null,
        tx != null && !nv ? campoTx(t === "campo" || t === "cel" ? "Nome do campo" : "Texto (só nesta folha)", tx, function (v) { mudaE(k, function (x) { troca(x, "t", v === orig ? null : v); if (v === "") x.t = ""; }); }, t === "par", true) : null,
        custom && custom[1] === "t" ? campoTx("Texto do bloco", ((S.j(p.data).e || {})[bk] || [""])[0], function (v) { guarda(); S.grava(T.id, function (z) { z.e = z.e || {}; z.e[bk] = [v, ""]; }); desenha(); }, true, true) : null,
        semAdd ? null : el("h3", { text: "Acrescentar " + (t === "grupo" || t === "tabela" || eb ? "aqui dentro" : "embaixo") }),
        semAdd ? null : bk === "id" || t === "tr" || t === "tabela" || bk === "rx" ? linha("", bt(bk === "id" ? "+ Campo" : "+ Linha na tabela", function () { poe("campo"); })) : linha("", bt("+ Campo para preencher", function () { poe("campo"); }), t === "campo" || (nv && nv.l) ? bt("+ Campo ao lado", function () { poe("campo", 1); }) : null, bt("+ Linha em branco", function () { poe("linha"); }), bt("+ Caixas de marcar", function () { poe("marca"); }), bt("+ Texto", function () { poe("texto"); })),
        el("h3", { text: "Estilo" }),
        linha("Tamanho", bt("−", function () { set("s", num(s - .5, 5, 40)); }, "", false, "Diminuir a letra"), el("b", { text: String(s).replace(".", ",") + " pt" }), bt("+", function () { set("s", num(s + .5, 5, 40)); }, "", false, "Aumentar a letra")),
        linha("", bt("Negrito", function () { set("b", bold ? 0 : 1); }, bold ? "on" : ""), bt("Itálico", function () { set("i", o.i ? null : 1); }, o.i ? "on" : ""), bt("Sublinhado", function () { set("u", o.u ? null : 1); }, o.u ? "on" : ""), t !== "tr" ? bt("Moldura", function () { set("m", o.m ? null : 1); }, o.m ? "on" : "") : null),
        linha("Cor", ...cores(o.c, CORES, function (c) { set("c", c); }, "Cor do texto")), linha("Fundo", ...cores(o.g, FUNDOS, function (c) { set("g", c); }, "Cor do fundo")),
        linha("Letra", fontes(o.ff, function (v) { set("ff", v); })), linha("Alinhar", ...[["left", "Esquerda"], ["center", "Centro"], ["right", "Direita"]].map(function (a) { return bt(a[1], function () { set("al", o.al === a[0] ? null : a[0]); }, o.al === a[0] ? "on" : ""); })),
        el("h3", { text: "Medidas (mm)" }),
        linha("", ...alcas(t).filter(function (a) { return a !== "se"; }).map(function (a) { var w = a === "e", r = e.getBoundingClientRect(), at = w ? r.width / T.esc / MM : lin ? e.querySelector(".fa-lin").getBoundingClientRect().height / T.esc / MM : eb ? o.h || 0 : r.height / T.esc / MM;
          return el("label", {}, el("span", { text: w ? "Largura" : eb ? "Espaço extra embaixo" : lin ? "Altura de cada linha" : "Altura" }), vivo(el("input", { type: "number", min: eb && !w ? "0" : "2", max: "250", step: "1", value: String(Math.round(at)) }), function (v) { v = Number(v); set(w ? "w" : "h", v > 0 ? v : null); })); }), o.w || o.h ? bt("Tamanho automático", function () { mudaE(k, function (x) { delete x.w; delete x.h; }); }) : null),
        N && q ? linha(N[3][0].toUpperCase() + N[3].slice(1), bt("−", function () { conta(bk, N, -1); }, "", q[2] <= N[1], "Menos " + N[3]), el("b", { text: String(q[2]) }), bt("+", function () { conta(bk, N, 1); }, "", q[2] >= N[2], "Mais " + N[3])) : null,
        el("h3", { text: "Posição" }), linha("", bt("↑ Antes", function () { move(k, -1); }, "", lin), bt("↓ Depois", function () { move(k, 1); }, "", lin), eb ? bt("Ao lado do bloco de cima", function () { mudaE(k, function (x) { if (x.l) { delete x.l; } else x.l = 1; }); }, o.l ? "on" : "") : null),
        null];
    }
    function conta(bk, N, d) { arranjo(function (l) { l.forEach(function (z) { if (z[0] === bk) z[2] = Math.min(N[2], Math.max(N[1], z[2] + d)); }); }); }

    return { pode: pode, semNotas: function (id) { return pode() && !!des(id).f.sn; }, blocos: blocos, caixa: caixa, pag: pag, botoes: botoes, aviso: aviso, abre: abre, teste: { limpa: limpa, semPaciente: semPaciente, des: des, fora: fora } };
  };
})();

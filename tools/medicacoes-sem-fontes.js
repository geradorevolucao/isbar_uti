#!/usr/bin/env node
/*
 * Prepara o medicacoes-cti.js para publicação no site, sem as referências das fontes (decisão do autor, 21/12/2026).
 * Uso: node tools/medicacoes-sem-fontes.js <arquivo gerado> medicacoes-cti.js
 *
 * Só mexe nos dados de referência; doses, fatores, limites e textos clínicos ficam como vieram:
 *  - sai da lista "fontes" de cada medicamento toda fonte publicada (monografia, bula, página); ficam as do tipo
 *    "texto_usuario", que não citam publicação e trazem ressalvas ("gerado por IA…");
 *  - sai o campo "fonte" (id, página, seção) de cada item que apontava para uma fonte retirada; na diluição que veio da
 *    fonte ele passa a apontar para a entrada neutra { id: "ref", curto: "referência" } (a tela usa esse rótulo na lista);
 *  - nos textos, o nome de uma fonte retirada sai: "O <nome> orienta…" vira "A fonte orienta…" e " (<nome>)" some.
 * Para com erro se sobrar o nome de uma fonte de acesso restrito (as monografias do UpToDate), em qualquer ponto do arquivo,
 * ou se o arquivo não tiver o formato esperado.
 * Desde o banco 20261221-2245 os textos clínicos comparam condutas de fontes públicas pelo nome ("a bula não recomenda abaixo
 * de 15; esta é a dose da UCSF", "IDSA 2009: …", "bula EMA") e algumas fontes têm nome curto igual a um termo clínico
 * ("Endocardite", "SNC"). Essas menções fazem parte do texto clínico, que este script não reescreve: ficam, e são só listadas
 * no fim (decisão do Claude, 21/12/2026, que o autor pode mudar). A lista de fontes, os links e as referências de cada item
 * saem do mesmo jeito.
 */
"use strict";
const fs = require("fs");
const [, , entrada, saida] = process.argv;
if (!entrada || !saida){ console.error("uso: node tools/medicacoes-sem-fontes.js <arquivo gerado> <saída>"); process.exit(2); }
const txt = fs.readFileSync(entrada, "utf8");
const INI = "const motor = criarMotor(", FIM = "\n]);\nglobal.MedicacoesCTI";
const a = txt.indexOf(INI), b = txt.indexOf(FIM);
if (a < 0 || b < 0 || txt.indexOf(INI, a + 1) >= 0) throw new Error("formato inesperado: não achei o banco de medicamentos");
const cru = txt.slice(a + INI.length, b + 2), banco = JSON.parse(cru);
const ident = /^\[\n( +)\{/.exec(cru)[1].length;
if (JSON.stringify(banco, null, ident) !== cru) throw new Error("formato inesperado: o banco não volta igual depois de lido (confira a indentação)");

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rel = { medicamentos: banco.length, fontesRetiradas: 0, fontesMantidas: 0, referenciasRetiradas: 0, diluicoes: 0, textos: 0 }, sobras = [], genericas = new Map();
const RESTRITA = /uptodate/i;   // fonte de acesso restrito: o nome não pode ficar em nenhum texto
const restrita = f => RESTRITA.test([f.curto, f.base, f.titulo, f.url].join(" "));
for (const m of banco){
  const fora = new Map((m.fontes || []).filter(f => f.tipo !== "texto_usuario").map(f => [f.id, f]));
  const nomesDe = fs2 => [...new Set(fs2.flatMap(f => [f.curto, f.base && f.base.split(",")[0], f.titulo]).filter(x => x && x.trim().length > 2).map(x => x.trim()))];
  const nomes = nomesDe([...fora.values()]), fechados = new Set(nomesDe([...fora.values()].filter(restrita)));
  m.fontes = (m.fontes || []).filter(f => f.tipo === "texto_usuario");
  rel.fontesRetiradas += fora.size; rel.fontesMantidas += m.fontes.length;
  let stub = false;
  const anda = (o, emDiluicao) => {
    if (Array.isArray(o)){ for (let i = 0; i < o.length; i++){ if (typeof o[i] === "string") o[i] = limpa(o[i]); else anda(o[i], emDiluicao); } return; }
    if (!o || typeof o !== "object") return;
    if (o.fonte && typeof o.fonte === "object" && fora.has(o.fonte.id)){
      rel.referenciasRetiradas++;
      if (emDiluicao && o.origem !== "servico"){ o.fonte = { id: "ref" }; stub = true; rel.diluicoes++; } else delete o.fonte;
    }
    for (const k of Object.keys(o)){ if (k === "fonte") continue; if (typeof o[k] === "string") o[k] = limpa(o[k]); else anda(o[k], emDiluicao); }
  };
  const limpa = s => {
    let t = s;
    for (const n of nomes){
      t = t.replace(new RegExp("\\bO " + esc(n) + "(?![\\wÀ-ÿ])", "g"), "A fonte").replace(new RegExp("\\bo " + esc(n) + "(?![\\wÀ-ÿ])", "g"), "a fonte")
        .replace(new RegExp("\\s*\\(" + esc(n) + "\\)", "g"), "");
    }
    if (t !== s) rel.textos++;
    for (const n of nomes) if (new RegExp("(^|[^\\wÀ-ÿ])" + esc(n) + "(?![\\wÀ-ÿ])", "i").test(t)){
      if (fechados.has(n)) sobras.push(`${m.id}: "${n}" em "${t.slice(0, 120)}"`);
      else { if (!genericas.has(n)) genericas.set(n, new Set()); genericas.get(n).add(t); }
    }
    return t;
  };
  for (const k of Object.keys(m)){
    if (k === "fontes" || k === "id" || k === "nome" || k === "classe") continue;
    if (typeof m[k] === "string") m[k] = limpa(m[k]); else if (k === "diluicoes") (m[k] || []).forEach(d => anda(d, true)); else anda(m[k], false);
  }
  if (stub) m.fontes.push({ id: "ref", curto: "referência" });
}
if (sobras.length){ console.error("Sobrou o nome de uma fonte de acesso restrito; confira à mão:\n  " + sobras.join("\n  ")); process.exit(1); }
const nota = " * Cópia publicada no site sem as referências das fontes (decisão do autor); doses e textos clínicos são os do arquivo gerado.\n";
const cab = txt.slice(0, a), fimCab = cab.indexOf(" */");
if (fimCab < 0) throw new Error("formato inesperado: cabeçalho");
const final = cab.slice(0, fimCab) + nota + cab.slice(fimCab) + INI + JSON.stringify(banco, null, ident) + txt.slice(b + 2);
if (RESTRITA.test(final)) throw new Error("sobrou o nome de uma fonte de acesso restrito fora do banco (cabeçalho ou código); confira à mão");
if (/https?:\/\//i.test(JSON.stringify(banco))) throw new Error("sobrou um endereço (link de fonte) no banco; confira à mão");
fs.writeFileSync(saida, final);
console.log(JSON.stringify(rel));
if (genericas.size){
  console.log("Menções a fontes públicas dentro de textos clínicos (mantidas; nº de textos diferentes por nome):");
  for (const [n, ts] of genericas) console.log("  " + n + ": " + ts.size + (process.env.MED_LISTA ? "\n    " + [...ts].map(x => x.slice(0, 160)).join("\n    ") : ""));
}

/*
 * medicacoes-cti.js · versão 20261221-2135 · ARQUIVO GERADO, não edite à mão
 * Banco de medicações de terapia intensiva para adultos + calculadora de doses por peso.
 * Uso: MedicacoesCTI.montarTela('#alvo') desenha a tela; MedicacoesCTI.calcular({...}) só calcula.
 * Tudo roda no aparelho, sem rede. Guarda só as diluições salvas pelo usuário (localStorage), nunca dados de paciente. Detalhes em GUIA-INTEGRACAO.md.
 * Cópia publicada no site sem as referências das fontes (decisão do autor); doses e textos clínicos são os do arquivo gerado.
 */
(function (global) {
/* Motor de cálculo. Não contém nenhuma dose: tudo vem do banco (dados/*.json). */
function criarMotor(medicamentos) {
  'use strict';
  const MASSA = { mcg: 0.001, mg: 1, g: 1000 };
  const OUTRAS = ['mEq', 'mmol', 'UI', 'mL'];
  const HORAS = { min: 1 / 60, h: 1, dia: 24 };
  const NOMES_PESO = { real: 'peso real', ideal: 'peso ideal', ajustado: 'peso ajustado', nao_especificado: 'peso real' };

  // ---------- utilidades ----------
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    const s = String(v).trim().replace(',', '.');
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  function fmt(n) {
    if (n === null || n === undefined || !Number.isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a > 0 && a < 0.1) return String(Number(n.toPrecision(2))).replace('.', ',');
    // doses comerciais como 3,375 g aparecem exatas
    if (a < 10 && Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6) return String(Math.round(n * 1000) / 1000).replace('.', ',');
    const casas = a >= 100 ? 0 : a >= 10 ? 1 : 2;
    return n.toLocaleString('pt-BR', { maximumFractionDigits: casas, useGrouping: false });
  }
  // 180 a 240 min -> 3 a 4 h
  const faixaTempo = (t) => (t.min % 60 === 0 && t.max % 60 === 0 ? faixa(t.min / 60, t.max / 60, 'h') : faixa(t.min, t.max, 'min'));
  // milhões de UI com ponto de milhar (2.375.000); só em texto, nunca em campo de digitação
  const faixa = (a, b, u) => { const f = (x) => (/^UI/.test(u) && x >= 10000 ? Math.round(x).toLocaleString('pt-BR', { useGrouping: true }) : fmt(x)); return (f(a) === f(b) ? f(a) : f(a) + ' a ' + f(b)) + ' ' + u; };

  // "mcg/kg/min" -> { qtd:'mcg', kg:true, tempo:'min' }
  function lerUnidade(u) {
    const p = String(u || '').split('/');
    const r = { qtd: p.shift(), kg: false, tempo: null };
    if (!(r.qtd in MASSA) && !OUTRAS.includes(r.qtd)) return null;
    if (p[0] === 'kg') { r.kg = true; p.shift(); }
    if (p.length) { r.tempo = p.shift(); if (!(r.tempo in HORAS)) return null; }
    return p.length ? null : r;
  }
  // Converte só o que é conversível (massa com massa). mEq, mmol e UI nunca viram outra coisa.
  function converter(v, de, para) {
    if (de === para) return v;
    if (de in MASSA && para in MASSA) return v * MASSA[de] / MASSA[para];
    return null;
  }
  const converterTempo = (v, de, para) => v * HORAS[para] / HORAS[de];

  // ---------- paciente ----------
  function avaliarPaciente(p) {
    p = p || {};
    const erros = [], avisos = [];
    const c = {
      peso: num(p.peso), altura: num(p.altura), idade: num(p.idade), creatinina: num(p.creatinina),
      sexo: p.sexo === 'M' || p.sexo === 'F' ? p.sexo : null,
      dialise: ['HDI', 'CRRT', 'DP'].includes(p.dialise) ? p.dialise : null, exames: {},
    };
    const limites = { peso: [30, 350, 'kg'], altura: [120, 230, 'cm'], idade: [18, 120, 'anos'], creatinina: [0.1, 25, 'mg/dL'] };
    for (const k in limites) {
      const [a, b, u] = limites[k];
      if (c[k] !== null && !(c[k] >= a && c[k] <= b)) {
        erros.push(k === 'idade' && c[k] < 18 ? 'Módulo só para adultos (18 anos ou mais).'
          : 'Confira ' + k + ': esperado entre ' + fmt(a) + ' e ' + fmt(b) + ' ' + u + '.');
        c[k] = null;
      }
    }
    for (const k in (p.exames || {})) {
      const v = num(p.exames[k]);
      if (Number.isNaN(v)) erros.push('Confira o valor de ' + k + '.');
      else if (v !== null) c.exames[k] = v;
    }
    c.imc = c.peso !== null && c.altura !== null ? c.peso / Math.pow(c.altura / 100, 2) : null;
    c.pesos = { real: c.peso, ideal: null, ajustado: null };
    if (c.altura !== null && c.sexo) {
      c.pesos.ideal = (c.sexo === 'M' ? 50 : 45.5) + 2.3 * (c.altura / 2.54 - 60);          // Devine
      if (c.altura < 152.4) avisos.push('Altura abaixo de 152,4 cm: a fórmula de Devine não foi derivada para essa faixa.');
      if (c.peso !== null) c.pesos.ajustado = c.pesos.ideal + 0.4 * (c.peso - c.pesos.ideal);
    }
    // TFGe CKD-EPI 2021 (creatinina, sem raça), em mL/min/1,73 m²; tfgeAbs = valor em mL/min para a superfície corporal real
    c.tfge = null; c.tfgeAbs = null; c.sc = null;
    if (c.idade !== null && c.creatinina !== null && c.sexo) {
      const fem = c.sexo === 'F', x = c.creatinina / (fem ? 0.7 : 0.9);
      c.tfge = 142 * Math.pow(Math.min(x, 1), fem ? -0.241 : -0.302) * Math.pow(Math.max(x, 1), -1.2) * Math.pow(0.9938, c.idade) * (fem ? 1.012 : 1);
      if (c.peso !== null && c.altura !== null) {
        c.sc = Math.sqrt(c.altura * c.peso / 3600);                                          // Mosteller
        c.tfgeAbs = c.tfge * c.sc / 1.73;
      }
    }
    c.erros = erros; c.avisos = avisos;
    return c;
  }

  // ---------- critérios (ex.: faixa de um exame) ----------
  function avaliarCriterios(e, pac) {
    return (e.criterios || []).map((k) => {
      const v = ['idade', 'peso', 'tfge'].includes(k.campo) ? pac[k.campo] : pac.exames[k.campo];
      const temV = v !== null && v !== undefined;
      const ok = temV ? (k.min == null || v >= k.min) && (k.max == null || v < k.max) : null;
      const txt = (k.rotulo || k.campo) + ' ' + (k.min != null && k.max != null ? 'de ' + fmt(k.min) + ' a menos de ' + fmt(k.max)
        : k.min != null ? '≥ ' + fmt(k.min) : '< ' + fmt(k.max)) + (k.unidade ? ' ' + k.unidade : '');
      return { campo: k.campo, texto: txt, atendido: ok, valor: temV ? v : null };
    });
  }

  // ---------- ajuste renal ----------
  function regraRenal(m, e, pac, avisos) {
    const r = e.renal || m.renal;
    if (!r || r.situacao === 'nao_consta') { avisos.push('Ajuste renal: não consta na fonte.'); return null; }
    if (r.situacao === 'sem_ajuste') return { acao: 'sem_ajuste', texto: r.texto || 'Sem ajuste renal, segundo a fonte.', fonte: r.fonte };
    if (r.situacao === 'texto') return { acao: 'texto', texto: r.texto, fonte: r.fonte };
    const maior = (r.faixas || []).reduce((x, f) => (f.max == null ? Infinity : Math.max(x, f.max)), 0);
    if (pac.dialise) {
      const d = { HDI: r.hdi, CRRT: r.crrt, DP: r.dp }[pac.dialise];
      if (!d) { avisos.push('Paciente em ' + pac.dialise + ': a fonte não traz dose para essa modalidade. Dose mostrada SEM ajuste.'); return null; }
      return Object.assign({ faixaTexto: pac.dialise, fonte: r.fonte }, d);
    }
    if (pac.tfge === null) { avisos.push('Este medicamento tem ajuste renal. Preencha idade, sexo e creatinina; dose mostrada SEM ajuste.'); return null; }
    avisos.push('A TFGe pressupõe creatinina estável: não confiável em LRA em evolução.');
    const achar = (v) => (r.faixas || []).find((x) => (x.min == null || v >= x.min) && (x.max == null || v < x.max));
    const f = achar(pac.tfge);
    if (!f && pac.tfge >= maior) return { acao: 'sem_ajuste', faixaTexto: 'TFGe ≥ ' + fmt(maior), texto: 'a fonte só traz orientação abaixo desse valor', fonte: r.fonte };
    if (!f) { avisos.push('TFGe de ' + fmt(pac.tfge) + ' fora das faixas da fonte. Dose mostrada SEM ajuste.'); return null; }
    if (pac.tfgeAbs !== null && achar(pac.tfgeAbs) !== f) {
      avisos.push('Faixa renal limítrofe: TFGe ' + fmt(pac.tfge) + ' mL/min/1,73 m², mas ' + fmt(pac.tfgeAbs) + ' mL/min para a superfície corporal deste paciente, o que cai em outra faixa. Decida qual usar.');
    }
    const t = f.min != null && f.max != null ? fmt(f.min) + ' a < ' + fmt(f.max) : f.min != null ? '≥ ' + fmt(f.min) : '< ' + fmt(f.max);
    const nota = r.medida === 'ClCr' ? ', faixa definida por ClCr na fonte' : '';
    return Object.assign({ faixaTexto: 'TFGe ' + t + nota, fonte: r.fonte }, f);
  }

  // ---------- peso ----------
  // Regra de obesidade da fonte: { faixas: [{ imc_min, peso }] }. Sem ela, usa o que o esquema diz.
  function escolherPeso(m, e, pac, avisos) {
    const tipo = e.peso || 'nao_especificado', ob = e.obesidade || m.obesidade;
    if (tipo === 'ideal' || tipo === 'ajustado') return { tipo, valor: pac.pesos[tipo], nota: '', falta: 'A fonte usa ' + NOMES_PESO[tipo] + ': preencha peso, altura e sexo.' };
    // regra por razão peso real / ideal (ex.: aminoglicosídeos, ajustado acima de 1,2 x o ideal)
    const rz = ob && (ob.faixas || []).find((x) => x.razao_ideal_min);
    if (rz) {
      if (pac.pesos.ideal === null) { avisos.push('Preencha altura e sexo: acima de ' + fmt(rz.razao_ideal_min) + ' vez o peso ideal, a fonte usa ' + NOMES_PESO[rz.peso] + '. Calculado com o peso real.'); return { tipo: 'real', valor: pac.peso, nota: '', falta: 'Preencha o peso.' }; }
      if (pac.peso !== null && pac.peso > rz.razao_ideal_min * pac.pesos.ideal) return { tipo: rz.peso, valor: pac.pesos[rz.peso], nota: ', real acima de ' + fmt(rz.razao_ideal_min) + ' vez o ideal', falta: '' };
      return { tipo: 'real', valor: pac.peso, nota: '', falta: 'Preencha o peso.' };
    }
    if (ob && ob.faixas && ob.faixas.length) {
      const corte = Math.min(...ob.faixas.map((f) => f.imc_min));
      if (pac.peso !== null && pac.imc === null) avisos.push('Preencha a altura: com IMC ≥ ' + fmt(corte) + ' a fonte muda o peso de cálculo. Calculado com o peso real.');
      const f = pac.imc === null ? null : ob.faixas.filter((x) => pac.imc >= x.imc_min).sort((a, b) => b.imc_min - a.imc_min)[0];
      if (f) return { tipo: f.peso, valor: pac.pesos[f.peso], nota: ', IMC ' + fmt(pac.imc), falta: 'IMC ≥ ' + fmt(f.imc_min) + ': a fonte usa ' + NOMES_PESO[f.peso] + '. Preencha o sexo.' };
      return { tipo: 'real', valor: pac.peso, nota: '', falta: 'Preencha o peso.' };
    }
    if (tipo === 'nao_especificado' && pac.peso !== null) avisos.push('A fonte não especifica qual peso usar; calculado com o peso real.');
    return { tipo: 'real', valor: pac.peso, nota: '', falta: 'Preencha o peso.' };
  }

  // ---------- cálculo ----------
  function textoIntervalo(h, min, sn, vezes) {
    const f = (i, u) => 'a cada ' + (i.min === i.max ? fmt(i.min) : fmt(i.min) + ' a ' + fmt(i.max)) + ' ' + u;
    const t = h ? f(h, 'h') : min ? f(min, 'min') : vezes ? fmt(vezes) + ' vezes ao dia' : null;
    return t ? t + (sn ? ', se necessário' : '') : null;
  }
  // Conta de uma dose: peso, tetos, fracionamento, diluição.
  function conta(ctx, dose) {
    const { e, limites, peso, avisos, memoria, cc, intervalo } = ctx;
    const u = lerUnidade(dose.unidade), un = u.qtd + (u.tempo ? '/' + u.tempo : ''), r = { base: faixa(dose.min, dose.max, dose.unidade) };
    if (u.kg && peso.valor === null) return null;
    const mult = u.kg ? peso.valor : 1;
    if (u.kg) r.pesoUsado = { tipo: peso.tipo, valor: mult };
    let min = dose.min * mult, max = dose.max * mult, velocidade = null;
    memoria.push(r.base + (u.kg ? ' × ' + fmt(mult) + ' kg (' + NOMES_PESO[peso.tipo] + peso.nota + ') = ' + faixa(min, max, un) : ' (dose fixa, não depende do peso)'));
    for (const l of limites) {
      if (l.tipo === 'concentracao') continue;
      const lu = lerUnidade(l.unidade);
      if (lu.kg && peso.valor === null) continue;
      const conv = converter(l.valor * (lu.kg ? peso.valor : 1), lu.qtd, u.qtd);
      if (conv === null) continue;
      if (l.tipo === 'por_dose' || l.tipo === 'taxa') {
        if (!!lu.tempo !== !!u.tempo) continue;
        const teto = u.tempo ? converterTempo(conv, lu.tempo, u.tempo) : conv;
        if (max > teto * (1 + 1e-9)) {
          avisos.push('Dose limitada ao máximo da fonte: ' + fmt(teto) + ' ' + un + '.');
          memoria.push('Teto aplicado: ' + fmt(teto) + ' ' + un);
          max = teto; min = Math.min(min, teto);
        }
      } else if (l.tipo === 'por_dia') {
        const porDia = converterTempo(conv, lu.tempo || 'dia', 'dia');
        const total = u.tempo ? converterTempo(max, u.tempo, 'dia') : intervalo ? max * 24 / intervalo.min : e.vezes_dia ? max * e.vezes_dia : null;
        if (total !== null && total > porDia * (1 + 1e-9)) avisos.push('No limite superior, o total em 24 h (' + fmt(total) + ' ' + u.qtd + ') passa do máximo diário da fonte (' + fmt(porDia) + ' ' + u.qtd + ').');
      } else if (l.tipo === 'velocidade' && lu.tempo) velocidade = converterTempo(conv, lu.tempo, 'h');
    }
    r.dose = { min, max, unidade: un, texto: faixa(min, max, un) };
    if (e.tipo === 'intermitente' && u.tempo === 'dia' && intervalo && intervalo.min === intervalo.max) {
      const f = intervalo.min / 24;
      r.porTomada = { min: min * f, max: max * f, unidade: u.qtd, texto: faixa(min * f, max * f, u.qtd) };
      memoria.push('Dividido a cada ' + fmt(intervalo.min) + ' h = ' + r.porTomada.texto + ' por tomada');
    }
    const tomada = r.porTomada || (!u.tempo ? { min, max } : null);
    let conc = null;
    if (cc && (cc.quantidade || cc.volume_mL)) {
      const q = num(cc.quantidade), v = num(cc.volume_mL);
      if (!(q > 0) || !(v > 0)) avisos.push('Diluição incompleta ou inválida: volume não calculado.');
      else {
        const qc = converter(q, cc.unidade, u.qtd);
        if (qc === null) avisos.push('Diluição em ' + cc.unidade + ' não é conversível para ' + u.qtd + ': volume não calculado.');
        else {
          conc = qc / v;
          memoria.push('Concentração: ' + fmt(q) + ' ' + cc.unidade + ' em ' + fmt(v) + ' mL = ' + fmt(conc) + ' ' + u.qtd + '/mL');
          for (const l of limites.filter((x) => x.tipo === 'concentracao')) {
            const [lq, lv] = l.unidade.split('/');
            const lim = converter(l.valor, lq, u.qtd);
            if (lim !== null && conc > lim / (lv === 'L' ? 1000 : 1) * (1 + 1e-9)) avisos.push('Concentração acima do máximo da fonte (' + fmt(l.valor) + ' ' + l.unidade + ').');
          }
        }
      }
    }
    if (u.tempo && e.tipo === 'infusao') {
      if (conc) {
        const a = converterTempo(min, u.tempo, 'h') / conc, b = converterTempo(max, u.tempo, 'h') / conc;
        r.vazao = { min: a, max: b, unidade: 'mL/h', texto: faixa(a, b, 'mL/h') };
        memoria.push('Vazão = ' + r.vazao.texto);
      }
    } else if (tomada) {
      if (conc) {
        r.volume = { min: tomada.min / conc, max: tomada.max / conc, unidade: 'mL', texto: faixa(tomada.min / conc, tomada.max / conc, 'mL') };
        memoria.push('Volume = ' + r.volume.texto);
      }
      if (velocidade) {
        r.tempoMinimo = { min: tomada.min / velocidade * 60, max: tomada.max / velocidade * 60, unidade: 'min' };
        r.tempoMinimo.texto = faixa(r.tempoMinimo.min, r.tempoMinimo.max, 'min');
        memoria.push('Tempo mínimo pela velocidade máxima = ' + r.tempoMinimo.texto);
      }
    }
    return r;
  }
  function calcular(entrada) {
    const m = medicamentos.find((x) => x.id === entrada.medicamento), e = m && m.esquemas.find((x) => x.id === entrada.esquema);
    if (!e) return { ok: false, erros: ['Medicamento ou esquema não encontrado.'], avisos: [] };
    const pac = avaliarPaciente(entrada.paciente);
    const erros = pac.erros.slice(), avisos = pac.avisos.slice(), memoria = [];
    const out = {
      ok: false, erros, avisos, memoria, medicamento: m.nome, cenario: e.cenario, etapa: e.etapa || null, via: e.via, tipo: e.tipo,
      revisado: e.revisado === true, administracao: (e.administracao || []).concat(e.via && /^(IV|IM)/.test(e.via) ? m.preparo || [] : []), titulacao: e.titulacao || null,
      observacoes: e.observacoes || [], alertas: m.alertas || [], hepatico: e.hepatico || m.hepatico || null,
      idoso: m.idoso ? m.idoso.texto : null, obesidade: (e.obesidade || m.obesidade || {}).texto || null,
      duracao: e.duracao || null, fonte: referencia(m, e.fonte), tfge: pac.tfge, tfgeAbs: pac.tfgeAbs, imc: pac.imc, pesos: pac.pesos,
      criterios: avaliarCriterios(e, pac), limites: [], renal: null,
    };
    if (m.aviso) avisos.push(m.aviso.texto);
    if (!out.revisado) avisos.push('Esquema ainda NÃO conferido pelo médico responsável pelo banco.');
    out.criterios.forEach((k) => {
      if (k.atendido === false) avisos.push('Paciente fora do critério deste esquema: ' + k.texto + '.');
      if (k.atendido === null) avisos.push('Critério a confirmar: ' + k.texto + '.');
    });
    if (pac.idade !== null && pac.idade >= 65 && m.idoso) avisos.push('Idoso: ' + m.idoso.texto);

    const renal = regraRenal(m, e, pac, avisos);
    let doses = [e.dose, e.dose_alternativa].filter(Boolean), intervalo = e.intervalo_h || null, limites = e.limites || [];
    if (renal) {
      out.renal = { acao: renal.acao, faixa: renal.faixaTexto || null, texto: renal.texto || null, fonte: referencia(m, renal.fonte) };
      if (renal.acao === 'evitar') {
        erros.push('EVITAR com ' + renal.faixaTexto + '. ' + (renal.texto || ''));
        return out;
      }
      if (renal.acao === 'texto') avisos.push('Função renal' + (renal.faixaTexto ? ' (' + renal.faixaTexto + ')' : '') + ': ' + renal.texto + ' Dose mostrada SEM ajuste.');
      if (renal.acao === 'dose') {
        const hab = e.dose ? faixa(e.dose.min, e.dose.max, e.dose.unidade) : e.dose_texto, ih = textoIntervalo(e.intervalo_h, e.intervalo_min, false, e.vezes_dia);
        avisos.push('Posologia JÁ ajustada (' + renal.faixaTexto + '). Habitual: ' + hab + (ih ? ' ' + ih : '') + '.' + (renal.texto ? ' ' + renal.texto : ''));
        // dose por dia fracionada: a fonte mantém cada tomada e só espaça o intervalo
        if (renal.manter_tomada && !renal.dose && e.intervalo_h) {
          const f = e.intervalo_h.min / 24;
          doses = doses.map((d) => (/\/dia$/.test(d.unidade) ? { min: d.min * f, max: d.max * f, unidade: d.unidade.replace('/dia', '') } : d));
          memoria.push('Mantida a dose de cada tomada (' + faixa(doses[0].min, doses[0].max, doses[0].unidade) + '), com intervalo maior');
        }
        if (renal.dose) doses = [renal.dose]; intervalo = renal.intervalo_h || intervalo; limites = renal.limites || limites; }
      if (renal.acao === 'fator') {
        const fa = typeof renal.fator === 'number' ? { min: renal.fator, max: renal.fator } : renal.fator;
        doses = doses.map((d) => ({ min: d.min * fa.min, max: d.max * fa.max, unidade: d.unidade }));
        const pct = faixa(fa.min * 100, fa.max * 100, '%').replace(' %', '%') + ' da dose habitual';
        memoria.push('Ajuste renal (' + renal.faixaTexto + '): ' + pct);
        avisos.push('Dose JÁ reduzida para ' + pct + ' (' + renal.faixaTexto + ').' + (renal.texto ? ' ' + renal.texto : ''));
      }
    }
    out.intervalo_h = intervalo;
    out.intervaloTexto = textoIntervalo(intervalo, e.intervalo_min, e.se_necessario, e.vezes_dia);
    if (e.tempo_infusao_min) out.tempoInfusao = faixaTempo(e.tempo_infusao_min);
    if (!doses.length) { out.ok = erros.length === 0; out.doseTexto = e.dose_texto; return out; }

    const usaKg = doses.concat(limites.filter((l) => l.tipo !== 'concentracao')).some((d) => lerUnidade(d.unidade).kg);
    const peso = usaKg ? escolherPeso(m, e, pac, avisos) : { tipo: 'real', valor: pac.peso, nota: '', falta: '' };
    for (const l of limites) {
      const rot = l.texto || { por_dose: 'Máximo por dose', taxa: 'Taxa máxima', por_dia: 'Máximo por dia', velocidade: 'Velocidade máxima de infusão', cumulativo: 'Dose total máxima', concentracao: 'Concentração máxima' }[l.tipo];
      const lu = l.tipo === 'concentracao' ? {} : lerUnidade(l.unidade);
      out.limites.push(rot + ': ' + fmt(l.valor) + ' ' + l.unidade + (lu.kg && peso.valor !== null ? ' = ' + fmt(l.valor * peso.valor) + ' ' + lu.qtd + (lu.tempo ? '/' + lu.tempo : '') : ''));
    }
    if (erros.length) return out;
    const feitas = doses.map((d) => conta({ e, limites, peso, avisos, memoria, cc: entrada.concentracao, intervalo }, d));
    const validas = feitas.filter(Boolean);
    if (!validas.length) { erros.push(peso.falta); return out; }
    if (!feitas[0]) avisos.push(peso.falta + ' Mostrada só a dose fixa da fonte.');
    Object.assign(out, validas[0]);
    if (validas[1]) out.alternativa = validas[1];
    out.avisos = [...new Set(avisos)];
    out.ok = true;
    return out;
  }
  // ---------- diluição personalizada ----------
  // { ampolas, quantidade, unidade, volume_ampola_mL, diluente: 'SF'|'SG'|'', diluente_mL } -> concentração
  function diluir(d, medId, infusao) {
    const erros = [], avisos = [], n = num(d.ampolas), q = num(d.quantidade), va = num(d.volume_ampola_mL);
    const dl = d.diluente ? num(d.diluente_mL) : 0;
    if (!(n > 0)) erros.push('Informe quantas ampolas.');
    if (!(q > 0) || !(va > 0)) erros.push('Informe o conteúdo e o volume da ampola.');
    if (d.diluente && !(dl > 0)) erros.push('Informe o volume do diluente.');
    if (erros.length) return { ok: false, erros, avisos };
    const total = n * q, vol = n * va + dl, conc = total / vol;
    const m = medicamentos.find((x) => x.id === medId), r = m && m.diluente;
    if (r && d.diluente && r.aceitos && !r.aceitos.includes(d.diluente)) avisos.push('Diluente não citado pela fonte. ' + r.texto);
    if (r && infusao && r.conc_unidade) {
      const c = converter(conc, d.unidade, r.conc_unidade.split('/')[0]), faixaC = (r.conc_min ? 'mínimo ' + fmt(r.conc_min) : '') + (r.conc_min && r.conc_max ? ', ' : '') + (r.conc_max ? 'máximo ' + fmt(r.conc_max) : '');
      if (c !== null && ((r.conc_min && c < r.conc_min * (1 - 1e-9)) || (r.conc_max && c > r.conc_max * (1 + 1e-9)))) avisos.push('Concentração fora do que a fonte cita (' + faixaC + ' ' + r.conc_unidade + ').');
    }
    const nome = { SF: 'SF 0,9%', SG: 'SG 5%' }[d.diluente];
    return { ok: true, erros, avisos, quantidade: total, unidade: d.unidade, volume_mL: vol, concentracao: conc,
      nome: fmt(n) + (n === 1 ? ' ampola' : ' ampolas') + ' de ' + fmt(q) + ' ' + d.unidade + '/' + fmt(va) + ' mL' + (nome ? ' + ' + fmt(dl) + ' mL de ' + nome : ', sem diluente'),
      texto: fmt(total) + ' ' + d.unidade + ' em ' + fmt(vol) + ' mL = ' + fmt(conc) + ' ' + d.unidade + '/mL' };
  }

  // ---------- vazão <-> dose ----------
  // entrada: { medicamento, esquema, paciente, concentracao, vazao } OU { ..., dose: { valor, unidade } }
  function unidadesInfusao(e) {
    const u = lerUnidade(e.dose.unidade), us = [e.dose.unidade].concat(e.dose_alternativa ? [e.dose_alternativa.unidade] : []);
    return [...new Set((u.qtd in MASSA && u.tempo !== 'dia' ? ['mcg/kg/min'] : []).concat(us))];
  }
  function infusao(entrada) {
    const m = medicamentos.find((x) => x.id === entrada.medicamento), e = m && m.esquemas.find((x) => x.id === entrada.esquema);
    if (!e || e.tipo !== 'infusao' || !e.dose) return { ok: false, erros: ['Esquema sem infusão contínua.'] };
    const pac = avaliarPaciente(entrada.paciente), cc = entrada.concentracao || {}, q = num(cc.quantidade), v = num(cc.volume_mL);
    const un = lerUnidade(e.dose.unidade), qc = q > 0 && v > 0 ? converter(q, cc.unidade, un.qtd) : null;
    if (qc === null) return { ok: false, erros: ['Informe a diluição.'] };
    const conc = qc / v, peso = escolherPeso(m, e, pac, []), erros = [];
    // quantidade por hora de cada unidade, para 1 unidade de dose
    const fator = (us) => { const u = lerUnidade(us); return u.kg && peso.valor === null ? null : converter(1, u.qtd, un.qtd) * (u.kg ? peso.valor : 1) / HORAS[u.tempo]; };
    let vazao;
    if (entrada.dose) {
      const d = num(entrada.dose.valor), f = fator(entrada.dose.unidade);
      if (!(d > 0)) return { ok: false, erros: ['Dose inválida.'] };
      if (f === null) return { ok: false, erros: [peso.falta] };
      vazao = d * f / conc;
    } else {
      vazao = num(entrada.vazao);
      if (!(vazao > 0)) return { ok: false, erros: ['Vazão inválida.'] };
    }
    const doses = unidadesInfusao(e).map((us) => { const f = fator(us); return { unidade: us, valor: f === null ? null : vazao * conc / f }; });
    if (doses.some((d) => d.valor === null)) erros.push(peso.falta);
    // comparação com a fonte (1% de folga para arredondamento da bomba)
    const r = calcular(entrada), fx = [r.vazao, (r.alternativa || {}).vazao].filter(Boolean), t = (x) => x.min === x.max || fmt(x.min) === fmt(x.max) ? fmt(x.min) + ' mL/h' : x.texto;
    const tetos = (e.limites || []).filter((l) => l.tipo === 'taxa').map((l) => fator(l.unidade) === null ? null : l.valor * fator(l.unidade) / conc).filter((x) => x !== null);
    let situacao = null;
    if (/^EVITAR/.test((r.erros || [])[0] || '')) situacao = { nivel: 'maximo', texto: r.erros[0] };
    else if (tetos.some((x) => vazao > x * 1.01)) situacao = { nivel: 'maximo', texto: 'ACIMA DO MÁXIMO da fonte (' + fmt(Math.min(...tetos)) + ' mL/h).' };
    else if (fx.length) {
      const faixas = fx.map(t).join(' ou ');
      if (fx.some((x) => vazao >= x.min * 0.99 && vazao <= x.max * 1.01)) situacao = { nivel: 'dentro', texto: 'Dentro da dose da fonte para esta etapa (' + faixas + ').' };
      else if (fx.every((x) => vazao > x.max)) situacao = { nivel: 'acima', texto: 'ACIMA da dose da fonte para esta etapa (' + faixas + ').' };
      else situacao = { nivel: 'abaixo', texto: 'Abaixo da dose da fonte para esta etapa (' + faixas + ').' };
    }
    return { ok: true, erros, vazao, vazaoTexto: fmt(vazao) + ' mL/h', doses, peso: doses.some((d) => /\/kg/.test(d.unidade)) && peso.valor !== null ? { tipo: peso.tipo, valor: peso.valor, texto: fmt(peso.valor) + ' kg (' + NOMES_PESO[peso.tipo] + peso.nota + ')' } : null, situacao };
  }
  function referencia(m, f) {
    if (!f) return null;
    const s = (m.fontes || []).find((x) => x.id === f.id);
    if (!s) return null;
    return s.titulo + '. ' + s.base + (s.versao ? ' (' + s.versao + ')' : '') + (f.pagina ? ', p. ' + f.pagina : f.secao ? ', ' + f.secao : '');
  }

  // ---------- validação do banco ----------
  function validar(m) {
    const E = [];
    const onde = (e) => (m.id || '?') + (e ? ' > ' + e.id : '') + ': ';
    if (!/^[a-z0-9-]+$/.test(m.id || '')) E.push(onde() + 'id ausente ou fora do padrão minúsculas-com-hífen');
    ['nome', 'classe'].forEach((k) => { if (!m[k]) E.push(onde() + 'falta ' + k); });
    if (!Array.isArray(m.fontes) || !m.fontes.length) E.push(onde() + 'sem fontes');
    const checarFonte = (f, w) => {
      const s = f && (m.fontes || []).find((x) => x.id === f.id);
      if (!s || (!s.tipo && !(Number.isInteger(f.pagina) && f.pagina > 0))) E.push(w + 'fonte precisa de id existente e página');
      else if (s.tipo === 'web' && !(/^https:\/\//.test(s.url || '') && f.secao)) E.push(w + 'fonte web precisa de url e secao');
    };
    const checarLiteral = (d, lit, w, tol) => {
      if (!lit) { E.push(w + 'falta "literal" (a dose como está escrita no PDF)'); return; }
      if (lit.split(/\s+/).length > 14) E.push(w + '"literal" deve ser só a dose, não uma frase da fonte');
      const t = lit.toLowerCase().replace(/\b0,(\d+)/g, '0.$1').replace(/(\d),(\d{1,2})(?!\d)/g, '$1.$2').replace(/(\d),(?=\d{3}(\D|$))/g, '$1');
      const ns = (t.match(/\d+(\.\d+)?/g) || []).map(Number);
      if (/^mg/.test(d.unidade || '')) for (const x of t.matchAll(/(\d+(?:\.\d+)?)\s*g\b/g)) ns.push(Number(x[1]) * 1000); // "500 mg to 1 g"
      [d.min, d.max, d.valor].filter((x) => x != null).forEach((x) => { if (!ns.some((k) => Math.abs(k - x) <= (tol || 0))) E.push(w + 'valor ' + x + ' não aparece no literal "' + lit + '"'); });
      const uu = d.unidade && lerUnidade(d.unidade); if (!uu) return;
      const sin = { mcg: /mcg|µg|μg|microgram/, mg: /mg|milligram/, g: /(^|[\d\s])g(ram)?s?\b/, mEq: /meq/, mmol: /mmol/, UI: /unit|\biu\b|\bui\b/, mL: /ml/ };
      if (!sin[uu.qtd].test(t)) E.push(w + 'unidade ' + uu.qtd + ' não aparece no literal "' + lit + '"');
      if (uu.kg !== /\/\s?kg/.test(t)) E.push(w + '"/kg" não bate com o literal "' + lit + '"');
      if (uu.tempo && !{ min: /min/, h: /hour|hr|\/h\b|hora/, dia: /day|dia|daily|24 h/ }[uu.tempo].test(t)) E.push(w + 'tempo "/' + uu.tempo + '" não bate com o literal "' + lit + '"');
    };
    const checarDose = (d, w) => {
      if (!(d.min >= 0) || !(d.max >= d.min) || !(d.max > 0)) E.push(w + 'dose min/max inválida');
      if (!lerUnidade(d.unidade)) E.push(w + 'unidade desconhecida "' + d.unidade + '"');
      checarLiteral(d, d.literal, w);
    };
    const checarLimites = (ls, w) => (ls || []).forEach((l) => {
      if (!['por_dose', 'taxa', 'por_dia', 'velocidade', 'cumulativo', 'concentracao'].includes(l.tipo)) E.push(w + 'tipo de limite desconhecido "' + l.tipo + '"');
      if (!(l.valor > 0)) E.push(w + 'limite sem valor');
      if (l.tipo === 'concentracao') { if (!/^(mcg|mg|g|mEq|mmol|UI)\/(mL|L)$/.test(l.unidade)) E.push(w + 'unidade de concentração inválida'); }
      else if (!lerUnidade(l.unidade)) E.push(w + 'unidade de limite desconhecida "' + l.unidade + '"');
      else checarLiteral(l, l.literal, w + 'limite: ');
      if ((l.tipo === 'taxa' || l.tipo === 'velocidade') && lerUnidade(l.unidade) && !lerUnidade(l.unidade).tempo) E.push(w + 'limite de ' + l.tipo + ' precisa de unidade por tempo');
    });
    const checarRenal = (r, w) => {
      if (!r) return;
      if (!['faixas', 'sem_ajuste', 'nao_consta', 'texto'].includes(r.situacao)) { E.push(w + 'renal.situacao inválida'); return; }
      if (r.situacao === 'nao_consta') return;
      checarFonte(r.fonte, w + 'renal: ');
      if (r.situacao === 'texto' && !r.texto) E.push(w + 'renal sem texto');
      if (r.situacao !== 'faixas') return;
      const fs = (r.faixas || []).slice().sort((a, b) => (a.min == null ? -1 : a.min) - (b.min == null ? -1 : b.min));
      if (!fs.length) E.push(w + 'renal sem faixas');
      if (!['ClCr', 'TFGe'].includes(r.medida)) E.push(w + 'renal.medida deve dizer o que a fonte usa: ClCr ou TFGe');
      fs.forEach((f) => checarLiteral({ min: f.min, max: f.max }, f.literal, w + 'faixa renal: ', 1));
      fs.forEach((f, i) => { if (i && fs[i - 1].max !== f.min) E.push(w + 'faixas renais com buraco ou sobreposição em ' + f.min); });
      fs.concat([r.hdi, r.crrt, r.dp]).filter(Boolean).forEach((f) => {
        if (!['sem_ajuste', 'fator', 'dose', 'evitar', 'texto'].includes(f.acao)) E.push(w + 'ação renal inválida "' + f.acao + '"');
        if (f.acao === 'fator') {
          const fa = typeof f.fator === 'number' ? { min: f.fator, max: f.fator } : f.fator;
          if (!fa || !(fa.min > 0) || !(fa.max >= fa.min) || fa.max > 2) E.push(w + 'fator renal inválido');
          else checarLiteral({ min: Math.round(fa.min * 100), max: Math.round(fa.max * 100) }, f.fator_literal, w + 'fator renal: ');
        }
        if (f.acao === 'dose' && !f.dose && !f.intervalo_h) E.push(w + 'ação "dose" sem dose nem intervalo');
        if (f.dose) checarDose(f.dose, w + 'renal: ');
        checarLimites(f.limites, w + 'renal: ');
        if (f.acao === 'texto' && !f.texto) E.push(w + 'ação renal "texto" sem texto');
      });
    };
    if (!m.renal) E.push(onde() + 'falta renal (use situacao "nao_consta" se a fonte não informa)');
    checarRenal(m.renal, onde());
    if (!m.hepatico || !m.hepatico.situacao) E.push(onde() + 'falta hepatico (use situacao "nao_consta" se a fonte não informa)');
    else if (m.hepatico.situacao !== 'nao_consta') checarFonte(m.hepatico.fonte, onde() + 'hepático: ');
    if (m.fora_do_site !== undefined && typeof m.fora_do_site !== 'string') E.push(onde() + 'fora_do_site deve ser o motivo, em texto');
    if (m.aviso) { if (!m.aviso.texto) E.push(onde() + 'aviso sem texto'); checarFonte(m.aviso.fonte, onde() + 'aviso: '); }
    (m.apresentacoes || []).forEach((a) => {
      if (!a.descricao || !(a.quantidade > 0) || !(a.volume_mL > 0) || !lerUnidade(a.unidade)) E.push(onde() + 'apresentação incompleta');
      if (a.origem !== 'servico') checarFonte(a.fonte, onde() + 'apresentação: ');
    });
    if (m.diluente) {
      if (!m.diluente.texto) E.push(onde() + 'diluente sem texto'); checarFonte(m.diluente.fonte, onde() + 'diluente: ');
      if ((m.diluente.aceitos || []).some((x) => !['SF', 'SG'].includes(x))) E.push(onde() + 'diluente aceito deve ser SF ou SG');
      if ((m.diluente.conc_min || m.diluente.conc_max) && !/^(mcg|mg|g|mEq|mmol|UI)\/mL$/.test(m.diluente.conc_unidade || '')) E.push(onde() + 'diluente: conc_unidade inválida');
    }
    if (m.idoso) { if (!m.idoso.texto) E.push(onde() + 'idoso sem texto'); checarFonte(m.idoso.fonte, onde() + 'idoso: '); }
    const checarObes = (o, w) => {
      if (!o) return;
      if (!o.texto) E.push(w + 'obesidade sem texto'); checarFonte(o.fonte, w + 'obesidade: ');
      (o.faixas || []).forEach((f) => { if (!['real', 'ideal', 'ajustado'].includes(f.peso)) E.push(w + 'obesidade: peso inválido'); if (!(f.imc_min > 0) === !(f.razao_ideal_min > 0)) E.push(w + 'obesidade: use imc_min ou razao_ideal_min'); checarLiteral({ min: f.imc_min || f.razao_ideal_min }, f.literal, w + 'obesidade: '); });
    };
    checarObes(m.obesidade, onde());
    (m.alertas || []).forEach((a) => checarFonte(a.fonte, onde() + 'alerta: '));
    (m.diluicoes || []).forEach((d) => {
      if (!(d.quantidade > 0) || !(d.volume_mL > 0) || !d.unidade) E.push(onde() + 'diluição incompleta');
      if (d.uso && !['infusao', 'bolus', 'pca'].includes(d.uso)) E.push(onde() + 'uso da diluição deve ser infusao, bolus ou pca');
      if (d.origem === 'fonte') { checarFonte(d.fonte, onde() + 'diluição: '); if (!d.literal) E.push(onde() + 'diluição da fonte precisa de literal'); }
      if (!['fonte', 'servico'].includes(d.origem)) E.push(onde() + 'diluição precisa de origem "fonte" ou "servico"');
    });
    const ids = new Set();
    (m.esquemas || []).forEach((e) => {
      const w = onde(e);
      if (!e.id || ids.has(e.id)) E.push(w + 'id de esquema ausente ou repetido'); ids.add(e.id);
      ['cenario', 'via'].forEach((k) => { if (!e[k]) E.push(w + 'falta ' + k); });
      if (!Array.isArray(e.contexto) || !e.contexto.length || e.contexto.some((c) => !['cti', 'emergencia', 'procedimento', 'enfermaria'].includes(c))) E.push(w + 'contexto deve usar cti, emergencia, procedimento ou enfermaria');
      if (!['bolus', 'intermitente', 'infusao'].includes(e.tipo)) E.push(w + 'tipo inválido');
      checarFonte(e.fonte, w);
      if (typeof e.revisado !== 'boolean') E.push(w + 'falta revisado (true/false)');
      if (!e.dose && !e.dose_texto) E.push(w + 'sem dose nem dose_texto');
      if (e.dose) {
        checarDose(e.dose, w);
        if (e.dose_alternativa) {
          checarDose(e.dose_alternativa, w + 'alternativa: ');
          const a = lerUnidade(e.dose_alternativa.unidade), b = lerUnidade(e.dose.unidade);
          if (a && b && (!!a.tempo !== !!b.tempo || converter(1, a.qtd, b.qtd) === null)) E.push(w + 'dose_alternativa precisa ser do mesmo tipo da dose');
        }
        const u = lerUnidade(e.dose.unidade);
        if (u && u.kg && !['real', 'ideal', 'ajustado', 'nao_especificado'].includes(e.peso)) E.push(w + 'dose por kg precisa de peso: real, ideal, ajustado ou nao_especificado');
        if (u && e.tipo === 'infusao' && !u.tempo) E.push(w + 'infusão precisa de unidade por tempo');
        if (u && e.tipo === 'bolus' && u.tempo) E.push(w + 'bolus não pode ter unidade por tempo');
        if (u && e.tipo === 'intermitente' && u.tempo && u.tempo !== 'dia') E.push(w + 'intermitente aceita dose por tomada ou por dia');
      }
      const temFaixas = (e.renal || m.renal || {}).situacao === 'faixas';
      if (temFaixas && !e.dose && JSON.stringify(e.renal || m.renal).includes('"fator"')) E.push(w + 'fator renal sem dose numérica');
      if (e.vezes_dia && (e.intervalo_h || e.intervalo_min || !(e.vezes_dia > 1))) E.push(w + 'vezes_dia não combina com intervalo e deve ser maior que 1');
      const rr = e.renal || m.renal || {};
      if (e.dose && /\/dia$/.test(e.dose.unidade)) (rr.faixas || []).concat([rr.hdi, rr.crrt, rr.dp]).filter(Boolean).forEach((f) => { if (f.acao === 'dose' && !f.dose && !f.manter_tomada) E.push(w + 'dose por dia com intervalo renal novo: use manter_tomada ou dê a dose'); });
      if (e.intervalo_h && e.intervalo_min) E.push(w + 'use intervalo_h ou intervalo_min, não os dois');
      [e.intervalo_h, e.intervalo_min, e.tempo_infusao_min].filter(Boolean).forEach((i) => { if (!(i.min > 0 && i.max >= i.min)) E.push(w + 'intervalo inválido'); });
      checarLimites(e.limites, w); checarRenal(e.renal, w); checarObes(e.obesidade, w);
      (e.criterios || []).forEach((k) => { if (!k.campo || (k.min == null && k.max == null)) E.push(w + 'critério incompleto'); });
    });
    if (!(m.esquemas || []).length) E.push(onde() + 'sem esquemas');
    return E;
  }
  return { medicamentos, calcular, avaliarPaciente, diluir, infusao, unidadesInfusao, validar, formatar: fmt };
}

/* Tela pronta (opcional). Herda fonte e cores do site; ajuste pelas variáveis --mcti-*. */
function criarTela(motor) {
  'use strict';
  const CSS = `
.mcti{--l:var(--mcti-linha,color-mix(in srgb,currentColor 22%,transparent));--f:var(--mcti-fundo,color-mix(in srgb,currentColor 5%,transparent));--p:var(--mcti-perigo,#c62828);--a:var(--mcti-aviso,#b26a00);max-width:640px;font-size:16px;line-height:1.45}
.mcti *{box-sizing:border-box}.mcti fieldset{border:0;padding:0;margin:0 0 20px;min-width:0}.mcti legend{font-weight:600;padding:0;margin-bottom:8px}
.mcti label{display:block;font-size:14px;min-width:0}.mcti input,.mcti select{display:block;width:100%;min-height:44px;margin-top:4px;padding:8px 10px;font:inherit;font-size:16px;color:inherit;background:var(--f);border:1px solid var(--l);border-radius:8px}
.mcti select option{color:#111;background:#fff}.mcti input:focus-visible,.mcti select:focus-visible{outline:2px solid currentColor;outline-offset:1px}
.mcti-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;align-items:end}.mcti-c{display:grid;gap:12px}
.mcti-r{border:1px solid var(--l);border-radius:12px;padding:16px}.mcti-d{font-size:28px;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums}
.mcti-s{font-size:14px;margin:2px 0 12px}.mcti-r h4{font-size:14px;margin:16px 0 4px}.mcti-r ul{margin:0;padding-left:18px;font-size:15px}
.mcti-av,.mcti-er{list-style:none;padding:0!important;margin:0 0 12px!important}.mcti-av li,.mcti-er li{padding:8px 10px;border-radius:8px;margin-bottom:6px;font-size:15px;border:1px solid var(--a)}
.mcti-av li{background:color-mix(in srgb,var(--a) 10%,transparent)}.mcti-er li{border-color:var(--p);background:color-mix(in srgb,var(--p) 10%,transparent);font-weight:600}.mcti [hidden]{display:none!important}.mcti-sit{padding:10px 12px;border-radius:8px;border:1px solid var(--l);font-size:15px}.mcti-sit[data-n=dentro]{border-color:var(--mcti-ok,#2e7d32)}.mcti-sit[data-n=acima],.mcti-sit[data-n=abaixo]{border-color:var(--a);background:color-mix(in srgb,var(--a) 10%,transparent)}.mcti-sit[data-n=maximo]{border-color:var(--p);background:color-mix(in srgb,var(--p) 10%,transparent);font-weight:600}.mcti-n{font-size:14px;margin:0}.mcti button{min-height:44px;padding:8px 14px;font:inherit;font-size:15px;color:inherit;background:var(--f);border:1px solid var(--l);border-radius:8px;cursor:pointer}.mcti button:focus-visible{outline:2px solid currentColor;outline-offset:1px}.mcti-b{display:flex;gap:8px;flex-wrap:wrap}.mcti-ref{font-size:13px;margin-top:16px;padding-top:12px;border-top:1px solid var(--l)}`;

  function el(tag, attrs, ...filhos) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    filhos.flat().forEach((f) => { if (f !== null && f !== undefined) n.append(f); });
    return n;
  }
  const ETAPA = { ataque: 'Ataque', inicial: 'Dose inicial', manutencao: 'Manutenção', repeticao: 'Repetição', resgate: 'Resgate', titulacao: 'Titulação', unica: 'Dose' };
  const lista = (cls, itens) => (itens.length ? el('ul', { class: cls }, itens.map((t) => el('li', null, t))) : null);
  const bloco = (titulo, itens) => (itens && itens.length ? [el('h4', null, titulo), lista('', itens)] : null);

  return function montarTela(alvo, opcoes) {
    const raiz = typeof alvo === 'string' ? document.querySelector(alvo) : alvo;
    if (!raiz) throw new Error('MedicacoesCTI: elemento não encontrado');
    if (!document.getElementById('mcti-css')) document.head.append(el('style', { id: 'mcti-css' }, CSS));
    const campos = {};
    const pac = Object.assign({}, (opcoes || {}).paciente);
    const campo = (nome, rotulo, valor) => {
      campos[nome] = el('input', { inputmode: 'decimal', autocomplete: 'off', value: valor === undefined || valor === null ? '' : valor });
      return el('label', null, rotulo, campos[nome]);
    };
    const escolha = (nome, rotulo, ops, valor) => {
      campos[nome] = el('select', null, ops.map(([v, t]) => el('option', { value: v }, t)));
      if (valor) campos[nome].value = valor;
      return el('label', null, rotulo, campos[nome]);
    };
    const exames = el('div', { class: 'mcti-g' }), resultado = el('div', { class: 'mcti-r', 'aria-live': 'polite' });
    const UN = ['mg', 'mcg', 'g', 'mEq', 'mmol', 'UI', 'mL'].map((x) => [x, x]);
    const btSalvar = el('button', { type: 'button' }, 'Salvar esta diluição'), btExcluir = el('button', { type: 'button' }, 'Excluir');
    const painel = el('div', { class: 'mcti-c' }, escolha('apr', 'Ampola ou frasco', []),
      el('div', { class: 'mcti-g' }, campo('namp', 'Quantas ampolas'), campo('aq', 'Conteúdo de cada uma'), escolha('au', 'Unidade', UN), campo('av', 'Volume de cada uma (mL)'),
        escolha('dl', 'Diluente', [['SF', 'SF 0,9%'], ['SG', 'SG 5%'], ['', 'Sem diluente']]), campo('dv', 'Volume do diluente (mL)')),
      el('div', { class: 'mcti-b' }, btSalvar, btExcluir));
    const resumo = el('div', { class: 'mcti-c', 'aria-live': 'polite' });
    const caixaDil = el('fieldset', null, el('legend', null, 'Diluição'), el('div', { class: 'mcti-c' }, escolha('dil', 'Solução', []), painel, resumo));
    const linhaInf = el('div', { class: 'mcti-g' }), infoInf = el('div', { class: 'mcti-c', 'aria-live': 'polite' });
    const caixaInf = el('fieldset', null, el('legend', null, 'Iniciar a infusão'), el('div', { class: 'mcti-c' },
      el('p', { class: 'mcti-n' }, 'Preencha a vazão ou a dose; o resto é calculado.'), linhaInf, infoInf));
    const classes = [...new Set(motor.medicamentos.map((m) => m.classe))];
    const form = el('div', { class: 'mcti' },
      el('fieldset', null, el('legend', null, 'Medicamento'), el('div', { class: 'mcti-c' },
        escolha('med', 'Fármaco', []), escolha('cen', 'Cenário', []), escolha('esq', 'Etapa e via', []))),
      el('fieldset', null, el('legend', null, 'Paciente'), el('div', { class: 'mcti-g' },
        campo('peso', 'Peso (kg)', pac.peso), campo('altura', 'Altura (cm)', pac.altura), campo('idade', 'Idade (anos)', pac.idade),
        escolha('sexo', 'Sexo', [['', '—'], ['F', 'Feminino'], ['M', 'Masculino']], pac.sexo),
        campo('creatinina', 'Creatinina (mg/dL)', pac.creatinina),
        escolha('dialise', 'Diálise', [['', 'Não'], ['HDI', 'HD intermitente'], ['CRRT', 'Contínua (CRRT)'], ['DP', 'Peritoneal']], pac.dialise)), exames),
      caixaDil,
      caixaInf, resultado);
    exames.style.marginTop = '12px';
    classes.forEach((c) => campos.med.append(el('optgroup', { label: c }, motor.medicamentos.filter((m) => m.classe === c).map((m) => el('option', { value: m.id }, m.nome)))));

    const med = () => motor.medicamentos.find((m) => m.id === campos.med.value);
    const esq = () => med().esquemas.find((e) => e.id === campos.esq.value);
    const rotulo = (e) => (e.etapa ? ETAPA[e.etapa] || e.etapa : 'Dose') + ' · ' + (e.tipo === 'infusao' ? 'infusão ' : '') + e.via;
    function trocarMed() {
      mestre = null; campos.dil.replaceChildren(); listarApr();
      campos.cen.replaceChildren(...[...new Set(med().esquemas.map((e) => e.cenario))].map((c) => el('option', { value: c }, c)));
      trocarCen();
    }
    function trocarCen() {
      campos.esq.replaceChildren(...med().esquemas.filter((e) => e.cenario === campos.cen.value).map((e) => el('option', { value: e.id }, rotulo(e))));
      trocarEsq();
    }
    // Diluições salvas pelo usuário, só neste aparelho. Nenhum dado de paciente é gravado.
    const CHAVE = 'mcti-diluicoes';
    let memoria = {};
    const lerSalvas = () => { try { memoria = JSON.parse(localStorage.getItem(CHAVE)) || memoria; } catch (e) { /* sem armazenamento: vale só nesta sessão */ } return memoria[campos.med.value] || []; };
    const gravar = (l) => { memoria[campos.med.value] = l; try { localStorage.setItem(CHAVE, JSON.stringify(memoria)); } catch (e) { /* idem */ } };
    const lerPainel = () => ({ ampolas: campos.namp.value, quantidade: campos.aq.value, unidade: campos.au.value, volume_ampola_mL: campos.av.value, diluente: campos.dl.value, diluente_mL: campos.dv.value });
    const ehInf = () => esq().tipo === 'infusao';
    const num1 = (x) => String(x).replace('.', ',');
    // Só oferece diluições do mesmo uso; com mais de uma, obriga a escolher.
    function listarDil(manter) {
      const uso = esq().uso_diluicao || (ehInf() ? 'infusao' : 'bolus'), antes = campos.dil.value;
      const ds = (med().diluicoes || []).map((d, i) => [d, i]).filter(([d]) => !d.uso || d.uso === uso);
      const ss = lerSalvas();
      campos.dil.replaceChildren(el('option', { value: '' }, 'Escolha a diluição'),
        ...ds.map(([d, i]) => el('option', { value: 'b' + i }, d.descricao + (d.origem === 'servico' ? ' (sua diluição)' : ' (' + ((x) => x.curto || x.base)(med().fontes.find((f) => f.id === d.fonte.id)) + ')'))),
        ...ss.map((d, i) => el('option', { value: 's' + i }, 'Salva: ' + motor.diluir(d).nome)),
        el('option', { value: 'p' }, 'Personalizada: montar por ampolas'));
      const existe = [...campos.dil.options].some((o) => o.value === antes);
      campos.dil.value = manter && antes && existe ? antes : ds.length === 1 && !ss.length ? 'b' + ds[0][1] : '';
      if (campos.dil.value !== antes || !manter) trocarDil();
    }
    function trocarDil() {
      const v = campos.dil.value;
      if (v[0] === 's') {
        const d = lerSalvas()[+v.slice(1)];
        campos.apr.value = ''; campos.namp.value = d.ampolas; campos.aq.value = d.quantidade; campos.au.value = d.unidade; campos.av.value = d.volume_ampola_mL; campos.dl.value = d.diluente; campos.dv.value = d.diluente_mL;
      }
    }
    function listarApr() {
      const as = med().apresentacoes || [];
      campos.apr.replaceChildren(el('option', { value: '' }, as.length ? 'Escolha ou digite abaixo' : 'Digite abaixo'), ...as.map((a, i) => el('option', { value: i }, a.descricao)));
      ['namp', 'aq', 'av', 'dv'].forEach((k) => { campos[k].value = ''; });
      campos.dl.value = 'SF';
      const a = as.length === 1 ? as[0] : null;
      campos.apr.value = a ? '0' : ''; campos.au.value = (as[0] || {}).unidade || (med().esquemas[0].dose || { unidade: 'mg' }).unidade.split('/')[0];
      if (a) trocarApr();
    }
    function trocarApr() {
      const a = (med().apresentacoes || [])[campos.apr.value];
      if (campos.apr.value === '' || !a) return;
      campos.aq.value = num1(a.quantidade); campos.au.value = a.unidade; campos.av.value = num1(a.volume_mL);
    }
    // Diluição em uso: { conc, avisos, texto }
    function dilAtual() {
      const v = campos.dil.value;
      if (v[0] === 'b') { const d = med().diluicoes[+v.slice(1)]; return { conc: d, avisos: [], texto: motor.formatar(d.quantidade) + ' ' + d.unidade + ' em ' + motor.formatar(d.volume_mL) + ' mL = ' + motor.formatar(d.quantidade / d.volume_mL) + ' ' + d.unidade + '/mL' }; }
      if (!v) return { conc: null, avisos: [], texto: '' };
      const d = motor.diluir(lerPainel(), med().id, ehInf());
      return d.ok ? { conc: d, avisos: d.avisos, texto: d.texto } : { conc: null, avisos: [], texto: d.erros[0] };
    }
    // Infusão: guarda só o campo que o usuário digitou; os outros são derivados dele.
    let mestre = null; const infs = {};
    function montarInf() {
      caixaInf.hidden = !ehInf(); linhaInf.replaceChildren();
      Object.keys(infs).forEach((k) => delete infs[k]);
      if (!ehInf()) return;
      [['vazao', 'Vazão (mL/h)']].concat(motor.unidadesInfusao(esq()).map((u) => [u, 'Dose (' + u + ')' + (u === esq().dose.unidade && u !== 'mcg/kg/min' ? ' · unidade da fonte' : '')])).forEach(([k, t]) => {
        infs[k] = el('input', { inputmode: 'decimal', autocomplete: 'off' });
        infs[k].addEventListener('input', () => { mestre = infs[k].value.trim() ? { campo: k, valor: infs[k].value } : null; });
        linhaInf.append(el('label', null, t, infs[k]));
      });
    }
    function entradaBase(conc) {
      const v = (k) => campos[k].value;
      return { medicamento: v('med'), esquema: v('esq'), concentracao: conc,
        paciente: { peso: v('peso'), altura: v('altura'), idade: v('idade'), sexo: v('sexo'), creatinina: v('creatinina'), dialise: v('dialise'), exames: lerExames() } };
    }
    const calcInf = (base) => motor.infusao(Object.assign({}, base, mestre.campo === 'vazao' ? { vazao: mestre.valor } : { dose: { valor: mestre.valor, unidade: mestre.campo } }));
    function atualizarInf(base) {
      if (!ehInf()) return;
      const r = mestre ? calcInf(base) : null;
      const p3 = (x) => (x === null || x === undefined ? '' : String(Number(x.toPrecision(3))).replace('.', ','));
      for (const k in infs) {
        if (mestre && mestre.campo === k) { if (infs[k] !== document.activeElement) infs[k].value = mestre.valor; continue; }
        infs[k].value = r && r.ok ? p3(k === 'vazao' ? r.vazao : (r.doses.find((d) => d.unidade === k) || {}).valor) : '';
      }
      infoInf.replaceChildren(...(!r ? [] : !r.ok ? [el('div', { class: 'mcti-sit', 'data-n': 'acima' }, r.erros[0])] : [
        r.situacao ? el('div', { class: 'mcti-sit', 'data-n': r.situacao.nivel }, r.situacao.texto) : null,
        r.peso ? el('p', { class: 'mcti-n' }, 'Peso usado: ' + r.peso.texto + '. ' + (mestre.campo === 'vazao' ? 'Vazão fixa' : 'Dose fixa') + ': se mudar o peso ou a diluição, ' + (mestre.campo === 'vazao' ? 'a dose é recalculada.' : 'a vazão é recalculada.')) : null,
        r.erros.length ? el('p', { class: 'mcti-n' }, r.erros[0]) : null].filter(Boolean)));
    }
    function trocarEsq() {
      const extras = (esq().criterios || []).filter((k) => !['idade', 'peso', 'tfge'].includes(k.campo));
      const antigos = lerExames();
      exames.replaceChildren(...extras.map((k) => el('label', null, (k.rotulo || k.campo) + (k.unidade ? ' (' + k.unidade + ')' : ''),
        el('input', { inputmode: 'decimal', autocomplete: 'off', 'data-exame': k.campo, value: antigos[k.campo] || (pac.exames || {})[k.campo] || '' }))));
      // Ao mudar de etapa no mesmo fármaco, mantém a vazão que está correndo
      if (mestre && mestre.campo !== 'vazao' && ehInf() && !motor.unidadesInfusao(esq()).includes(mestre.campo)) mestre = null;
      montarInf(); listarDil(true); atualizar();
    }
    const lerExames = () => Object.fromEntries([...exames.querySelectorAll('[data-exame]')].map((i) => [i.dataset.exame, i.value]));
    function atualizar() {
      const oral = /^(VO|SL|VR)/.test(esq().via), d = oral ? { conc: null, avisos: [], texto: '' } : dilAtual(), base = entradaBase(d.conc), dv = campos.dil.value;
      caixaDil.hidden = oral;
      painel.hidden = !(dv === 'p' || dv[0] === 's'); btExcluir.hidden = dv[0] !== 's'; btSalvar.hidden = !d.conc; campos.dv.parentNode.hidden = !campos.dl.value;
      resumo.replaceChildren(...[d.texto ? el('p', { class: 'mcti-n' }, d.texto) : null, med().diluente && !painel.hidden ? el('p', { class: 'mcti-n' }, med().diluente.texto) : null, ...d.avisos.map((a) => el('div', { class: 'mcti-sit', 'data-n': 'acima' }, a))].filter(Boolean));
      atualizarInf(base);
      const r = motor.calcular(base);
      const principal = !r.ok ? null : (r.porTomada || r.dose || {}).texto || r.doseTexto;
      const f = motor.formatar, alt = r.alternativa;
      resultado.replaceChildren(...[
        lista('mcti-er', r.erros),
        principal ? el('div', { class: 'mcti-d' }, principal) : null,
        principal ? el('div', { class: 'mcti-s' }, [/\/kg/.test(r.base || '') ? r.base : null, r.via, r.porTomada ? 'por tomada (' + r.dose.texto + ')' : null, r.intervaloTexto, r.tempoInfusao ? 'em ' + r.tempoInfusao : null].filter(Boolean).join(' · ')) : null,
        r.vazao ? el('div', { class: 'mcti-d' }, r.vazao.texto) : null,
        r.vazao ? el('div', { class: 'mcti-s' }, 'na bomba, com a diluição informada') : null,
        r.volume ? el('div', { class: 'mcti-d' }, r.volume.texto) : null,
        r.volume ? el('div', { class: 'mcti-s' }, 'de volume, com a diluição informada') : null,
        alt ? el('div', { class: 'mcti-s' }, 'Ou, em dose ' + (alt.pesoUsado ? 'por peso: ' : 'fixa: ') + [alt.dose.texto, (alt.vazao || alt.volume || {}).texto].filter(Boolean).join(' = ')) : null,
        r.tempoMinimo ? el('div', { class: 'mcti-s' }, 'Infundir em no mínimo ' + r.tempoMinimo.texto) : null,
        lista('mcti-av', r.avisos),
        bloco('Limites', r.limites),
        r.renal && r.renal.acao !== 'evitar' ? bloco('Função renal', [[r.renal.faixa, r.renal.texto || (r.renal.acao === 'sem_ajuste' ? 'sem ajuste' : 'dose ajustada')].filter(Boolean).join(': ')]) : null,
        r.hepatico ? bloco('Função hepática', [r.hepatico.situacao === 'nao_consta' ? 'Não consta na fonte.' : r.hepatico.texto]) : null,
        r.duracao ? bloco('Duração', [r.duracao]) : null, bloco('Administração', r.administracao), r.titulacao ? bloco('Titulação', [r.titulacao]) : null,
        bloco('Observações', r.observacoes), r.obesidade ? bloco('Obesidade', [r.obesidade]) : null, r.idoso ? bloco('Idosos', [r.idoso]) : null, bloco('Alertas', (r.alertas || []).map((a) => a.texto)),
        bloco('Como foi calculado', (r.memoria || []).concat(r.tfge ? ['TFGe ' + f(r.tfge) + ' mL/min/1,73 m² (CKD-EPI 2021)' + (r.tfgeAbs ? '; ' + f(r.tfgeAbs) + ' mL/min pela superfície corporal' : '')] : [])),
        r.fonte ? el('div', { class: 'mcti-ref' }, 'Fonte: ' + r.fonte) : null,
      ].flat().filter(Boolean));
    }
    campos.med.addEventListener('change', trocarMed);
    campos.cen.addEventListener('change', trocarCen);
    campos.esq.addEventListener('change', trocarEsq);
    campos.dil.addEventListener('change', () => { trocarDil(); atualizar(); });
    campos.apr.addEventListener('change', () => { trocarApr(); atualizar(); });
    [campos.aq, campos.av].forEach((c) => c.addEventListener('input', () => { campos.apr.value = ''; }));
    btSalvar.addEventListener('click', () => { const l = lerSalvas().concat([lerPainel()]); gravar(l); listarDil(true); campos.dil.value = 's' + (l.length - 1); atualizar(); });
    btExcluir.addEventListener('click', () => { const i = +campos.dil.value.slice(1); gravar(lerSalvas().filter((_, k) => k !== i)); campos.dil.value = ''; listarDil(); atualizar(); });
    // <select> dispara 'input' antes de 'change': só o 'change' vale, senão a tela calcula com o fármaco anterior
    form.addEventListener('input', (ev) => { if (ev.target.tagName !== 'SELECT') atualizar(); }); form.addEventListener('change', atualizar);
    if (!motor.medicamentos.length) { raiz.replaceChildren('Nenhum medicamento conferido no banco.'); return; }
    trocarMed(); raiz.replaceChildren(form);
  };
}

const motor = criarMotor([
 {
  "id": "fentanil",
  "nome": "Fentanil",
  "classe": "Analgésicos opioides",
  "fontes": [
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "diluicoes": [
   {
    "descricao": "10 mcg/mL",
    "quantidade": 10,
    "unidade": "mcg",
    "volume_mL": 1,
    "uso": "infusao",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "50 mcg/mL, sem diluir",
    "quantidade": 50,
    "unidade": "mcg",
    "volume_mL": 1,
    "uso": "bolus",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "10 mcg/mL (PCA)",
    "quantidade": 10,
    "unidade": "mcg",
    "volume_mL": 1,
    "uso": "pca",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "apresentacoes": [
   {
    "descricao": "100 mcg/2 mL (50 mcg/mL)",
    "quantidade": 100,
    "unidade": "mcg",
    "volume_mL": 2
   },
   {
    "descricao": "250 mcg/5 mL (50 mcg/mL)",
    "quantidade": 250,
    "unidade": "mcg",
    "volume_mL": 5
   },
   {
    "descricao": "500 mcg/10 mL (50 mcg/mL)",
    "quantidade": 500,
    "unidade": "mcg",
    "volume_mL": 10
   }
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%. Concentração usual de infusão: 10 mcg/mL.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "obesidade": {
   "texto": "Com IMC ≥ 30, a fonte prefere dose fixa (não por peso) na maioria dos casos. Se usar dose por peso, calcular com o peso ajustado e não trocar o tipo de peso depois.",
   "faixas": [
    {
     "imc_min": 30,
     "peso": "ajustado"
    }
   ]
  },
  "idoso": {
   "texto": "Cerca de duas vezes mais sensíveis ao fentanil; risco de quedas e delirium. Individualizar a dose."
  },
  "renal": {
   "situacao": "faixas",
   "medida": "ClCr",
   "faixas": [
    {
     "min": null,
     "max": 50,
     "acao": "texto",
     "texto": "Bolus único ou infrequente: sem ajuste. Doses frequentes: pequenas e tituladas. Pode ser preciso reduzir para evitar acúmulo, sobretudo em infusão contínua."
    }
   ],
   "hdi": {
    "acao": "texto",
    "texto": "Não dialisável. Usar a menor dose eficaz, com titulação gradual e vigilância."
   },
   "crrt": {
    "acao": "texto",
    "texto": "Usar a menor dose eficaz, com titulação gradual e vigilância."
   }
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A e B: sem ajuste. Child-Pugh C: 50% da dose usual no ataque e na manutenção, podendo espaçar o intervalo em 1,5 a 2 vezes; em geral evitar infusão contínua, IM e SC."
  },
  "alertas": [
   {
    "texto": "Depressão respiratória, com risco maior em associação a benzodiazepínicos e outros depressores do SNC."
   },
   {
    "texto": "Injetar em 1 a 2 minutos: infusão rápida pode causar rigidez torácica e dificultar a ventilação."
   },
   {
    "texto": "Acumula em tecido adiposo no uso prolongado: sedação prolongada e atraso do desmame ventilatório."
   }
  ],
  "esquemas": [
   {
    "id": "cti-ataque",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "ataque",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "mcg/kg"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 25,
     "max": 100,
     "unidade": "mcg"
    },
    "administracao": [
     "Em 1 a 2 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Pode repetir se a dor intensa persistir no pico de efeito (cerca de 5 minutos), com efeitos adversos mínimos."
    ],
    "revisado": true
   },
   {
    "id": "cti-intermitente",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "Manutenção intermitente",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.35,
     "max": 0.5,
     "unidade": "mcg/kg"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 25,
     "max": 50,
     "unidade": "mcg"
    },
    "intervalo_min": {
     "min": 30,
     "max": 60
    },
    "se_necessario": true,
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "cti-infusao-inicial",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 25,
     "max": 50,
     "unidade": "mcg/h"
    },
    "titulacao": "Titular a cada 30 a 60 minutos. Pode fazer bolus pequeno (por exemplo, 25 mcg) antes de aumentar a taxa.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Iniciar após a dose de ataque."
    ],
    "revisado": true
   },
   {
    "id": "cti-infusao",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.7,
     "max": 10,
     "unidade": "mcg/kg/h"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 50,
     "max": 300,
     "unidade": "mcg/h"
    },
    "titulacao": "Titular a cada 30 a 60 minutos.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "isr",
    "cenario": "Intubação em sequência rápida, pré-tratamento",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "unica",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 3,
     "unidade": "mcg/kg"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 50,
     "max": 200,
     "unidade": "mcg"
    },
    "administracao": [
     "Em 30 a 60 segundos, cerca de 3 minutos antes da indução."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Hemodinâmica limítrofe: evitar ou usar dose baixa (1 mcg/kg ou 50 mcg). Hipertensão intracraniana: dose alta (3 mcg/kg ou 200 mcg).",
     "Evitar em choque ou instabilidade hemodinâmica importante."
    ],
    "revisado": true
   },
   {
    "id": "proc-iv",
    "cenario": "Sedação e analgesia para procedimento",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "unica",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 1,
     "unidade": "mcg/kg"
    },
    "peso": "nao_especificado",
    "intervalo_min": {
     "min": 2,
     "max": 2
    },
    "limites": [
     {
      "tipo": "cumulativo",
      "valor": 250,
      "unidade": "mcg"
     }
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com outros sedativos (propofol, midazolam, etomidato), não passar de 0,5 mcg/kg por dose."
    ],
    "revisado": true
   },
   {
    "id": "proc-in",
    "cenario": "Sedação e analgesia para procedimento",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "unica",
    "via": "IN",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "mcg/kg"
    },
    "peso": "nao_especificado",
    "limites": [
     {
      "tipo": "por_dose",
      "valor": 100,
      "unidade": "mcg"
     }
    ],
    "administracao": [
     "Metade em cada narina, com a solução de 50 mcg/mL e atomizador nasal."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "dor-iv",
    "cenario": "Dor aguda intensa, não operatória",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Intermitente",
    "via": "IV ou IM",
    "tipo": "bolus",
    "dose": {
     "min": 0.35,
     "max": 0.5,
     "unidade": "mcg/kg"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 25,
     "max": 50,
     "unidade": "mcg"
    },
    "intervalo_min": {
     "min": 30,
     "max": 60
    },
    "se_necessario": true,
    "observacoes": [
     "Por via IV pode ser preciso repetir antes, pela curta duração. IM só sem acesso IV."
    ],
    "revisado": true
   },
   {
    "id": "dor-sc",
    "cenario": "Dor aguda intensa, não operatória",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Intermitente",
    "via": "SC",
    "tipo": "bolus",
    "dose": {
     "min": 25,
     "max": 50,
     "unidade": "mcg"
    },
    "intervalo_h": {
     "min": 1,
     "max": 2
    },
    "se_necessario": true,
    "observacoes": [
     "Via off-label e alternativa."
    ],
    "revisado": true
   },
   {
    "id": "pos-moderada",
    "cenario": "Pós-operatório imediato",
    "contexto": [
     "cti"
    ],
    "etapa": "Dor moderada",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 25,
     "max": 50,
     "unidade": "mcg"
    },
    "intervalo_min": {
     "min": 5,
     "max": 5
    },
    "observacoes": [
     "Até alívio ou efeito adverso."
    ],
    "revisado": true
   },
   {
    "id": "pos-intensa",
    "cenario": "Pós-operatório imediato",
    "contexto": [
     "cti"
    ],
    "etapa": "Dor intensa",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 50,
     "max": 100,
     "unidade": "mcg"
    },
    "intervalo_min": {
     "min": 2,
     "max": 5
    },
    "observacoes": [
     "Até alívio ou efeito adverso."
    ],
    "revisado": true
   },
   {
    "id": "pca",
    "cenario": "PCA",
    "contexto": [
     "cti"
    ],
    "etapa": "Dose de demanda",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 5,
     "max": 20,
     "unidade": "mcg"
    },
    "uso_diluicao": "pca",
    "administracao": [
     "Intervalo de bloqueio: 4 a 8 minutos."
    ],
    "observacoes": [
     "Infusão basal não recomendada em paciente virgem de opioide."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "morfina",
  "nome": "Morfina",
  "classe": "Analgésicos opioides",
  "fontes": [
   {
    "id": "f5",
    "tipo": "texto_usuario",
    "curto": "Texto enviado (IA)",
    "titulo": "Texto sobre morfina enviado pelo usuário em 21/12/2026",
    "base": "Gerado por IA; faixa não localizada nas referências que ele cita"
   },
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "apresentacoes": [
   {
    "descricao": "10 mg/1 mL",
    "quantidade": 10,
    "unidade": "mg",
    "volume_mL": 1,
    "origem": "servico"
   }
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%. Concentração usual de 0,1 a 5 mg/mL.",
   "aceitos": [
    "SF",
    "SG"
   ],
   "conc_min": 0.1,
   "conc_max": 5,
   "conc_unidade": "mg/mL"
  },
  "diluicoes": [
   {
    "descricao": "100 mg em 100 mL: 10 ampolas de 10 mg/1 mL + 90 mL de SF 0,9% (1 mg/mL)",
    "quantidade": 100,
    "unidade": "mg",
    "volume_mL": 100,
    "uso": "infusao",
    "origem": "servico"
   },
   {
    "descricao": "1 mg/mL (PCA)",
    "quantidade": 1,
    "unidade": "mg",
    "volume_mL": 1,
    "uso": "pca",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "idoso": {
   "texto": "Usar com cautela; pode ser preciso reduzir a dose. Risco de quedas e delirium."
  },
  "renal": {
   "situacao": "faixas",
   "medida": "ClCr",
   "faixas": [
    {
     "min": null,
     "max": 15,
     "acao": "evitar",
     "texto": "Acúmulo de metabólitos ativos."
    },
    {
     "min": 15,
     "max": 30,
     "acao": "fator",
     "fator": {
      "min": 0.25,
      "max": 0.5
     },
     "texto": "A fonte orienta EVITAR; só se indispensável. Considerar também espaçar o intervalo e titular com cautela."
    },
    {
     "min": 30,
     "max": 60,
     "acao": "fator",
     "fator": {
      "min": 0.5,
      "max": 0.75
     },
     "texto": "Considerar outro opioide. Se usar, considerar também espaçar o intervalo e titular com cautela."
    },
    {
     "min": 60,
     "max": null,
     "acao": "sem_ajuste"
    }
   ],
   "hdi": {
    "acao": "fator",
    "fator": {
     "min": 0.25,
     "max": 0.5
    },
    "texto": "A fonte orienta EVITAR e preferir outro opioide; só se indispensável."
   },
   "crrt": {
    "acao": "texto",
    "texto": "Preferir outro opioide (fentanil, hidromorfona), de farmacocinética mais previsível."
   }
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A: mesma dose, espaçar o intervalo. Child-Pugh B: 50% da dose e espaçar o intervalo. Child-Pugh C: não recomendada, preferir opioide sem metabólito ativo. Piora hepática aguda: evitar."
  },
  "alertas": [
   {
    "texto": "Contraindicada em depressão respiratória importante, asma aguda ou grave sem monitorização, obstrução gastrointestinal ou íleo, e uso de IMAO nos últimos 14 dias."
   },
   {
    "texto": "Benzodiazepínicos e outros depressores do SNC aumentam o risco de sedação profunda e depressão respiratória."
   },
   {
    "texto": "Hipotensão grave possível; cautela em hipovolemia, choque e doença cardiovascular."
   },
   {
    "texto": "IV lento, em 4 a 5 minutos: administração rápida pode causar rigidez torácica."
   }
  ],
  "esquemas": [
   {
    "id": "cti-ataque",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "ataque",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 10,
     "unidade": "mg"
    },
    "administracao": [
     "Em 4 a 5 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Pode ser preciso mais de uma dose; início de ação em 5 a 10 minutos.",
     "Reduzir ou omitir em idosos, hipovolêmicos ou com risco hemodinâmico."
    ],
    "revisado": true
   },
   {
    "id": "cti-manutencao-curta",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "Manutenção a cada 1 a 2 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 4,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 1,
     "max": 2
    },
    "administracao": [
     "Em 4 a 5 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "cti-manutencao-longa",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "Manutenção a cada 3 a 4 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4,
     "max": 8,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 3,
     "max": 4
    },
    "administracao": [
     "Em 4 a 5 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "cti-infusao-inicial",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.02,
     "max": 0.1,
     "unidade": "mg/kg/h"
    },
    "peso": "nao_especificado",
    "limites": [
     {
      "tipo": "taxa",
      "valor": 10,
      "unidade": "mg/h",
      "texto": "Máximo sem tolerância a opioides"
     }
    ],
    "titulacao": "Usar a menor dose que controle a dor e titular pela resposta.",
    "observacoes": [
     "Em tolerantes a opioides podem ser necessários 30 mg/h ou mais: a conta corta em 10 mg/h, individualizar."
    ],
    "revisado": true
   },
   {
    "id": "cti-infusao-faixa",
    "cenario": "Analgesia e sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "Faixa de titulação",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.02,
     "max": 0.5,
     "unidade": "mg/kg/h"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 1,
     "max": 20,
     "unidade": "mg/h"
    },
    "titulacao": "Titular pelo efeito.",
    "observacoes": [
     "Faixa geral para terapia intensiva, não é meta. Sem tolerância a opioides, a bula dos EUA limita a 10 mg/h."
    ],
    "revisado": true,
    "obesidade": {
     "texto": "Nesta faixa, com IMC ≥ 30 a fonte usa peso ideal.",
     "faixas": [
      {
       "imc_min": 30,
       "peso": "ideal"
      }
     ]
    },
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 15,
       "acao": "evitar",
       "texto": "Acúmulo de metabólitos ativos."
      },
      {
       "min": 15,
       "max": 30,
       "acao": "texto",
       "texto": "A fonte orienta EVITAR. Se indispensável, partir da dose inicial reduzida e titular com cautela."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "texto",
       "texto": "Considerar outro opioide. Se usar, partir da dose inicial reduzida e titular com cautela."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A fonte orienta EVITAR e preferir outro opioide."
     },
     "crrt": {
      "acao": "texto",
      "texto": "Preferir outro opioide (fentanil, hidromorfona)."
     }
    }
   },
   {
    "id": "sca-inicial",
    "cenario": "Dor isquêmica refratária na SCA",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 4,
     "unidade": "mg"
    },
    "observacoes": [
     "Só se a dor persistir com terapia anti-isquêmica máxima tolerada. O uso rotineiro se associou a pior desfecho e pode reduzir o efeito dos inibidores orais de P2Y12."
    ],
    "revisado": true
   },
   {
    "id": "sca-repeticao",
    "cenario": "Dor isquêmica refratária na SCA",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "repeticao",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 8,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 5,
     "max": 15
    },
    "se_necessario": true,
    "revisado": true
   },
   {
    "id": "dor-iv",
    "cenario": "Dor aguda, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Intermitente",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 4,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 1,
     "max": 4
    },
    "se_necessario": true,
    "administracao": [
     "Em 4 a 5 minutos."
    ],
    "observacoes": [
     "Dor intensa em internado com baixo risco de depressão respiratória: até 10 mg a cada 4 horas.",
     "Dor intensa (por exemplo, trauma): pode iniciar a cada 5 a 15 minutos, titulando; depois espaçar."
    ],
    "revisado": true
   },
   {
    "id": "dor-im",
    "cenario": "Dor aguda, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Intermitente (não rotineira)",
    "via": "IM",
    "tipo": "intermitente",
    "dose": {
     "min": 5,
     "max": 10,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 3,
     "max": 4
    },
    "se_necessario": true,
    "observacoes": [
     "IM em geral não recomendada: dor local, absorção variável e pico tardio."
    ],
    "revisado": true
   },
   {
    "id": "pca",
    "cenario": "PCA",
    "contexto": [
     "cti"
    ],
    "etapa": "Dose de demanda",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 2,
     "unidade": "mg"
    },
    "uso_diluicao": "pca",
    "administracao": [
     "Intervalo de bloqueio: 6 a 10 minutos."
    ],
    "observacoes": [
     "Infusão basal não recomendada em paciente virgem de opioide."
    ],
    "revisado": true
   },
   {
    "id": "pos",
    "cenario": "Pós-operatório imediato",
    "contexto": [
     "cti"
    ],
    "etapa": "unica",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 3,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 5,
     "max": 5
    },
    "observacoes": [
     "Até alívio ou efeito adverso; depois espaçar."
    ],
    "revisado": true
   },
   {
    "id": "falciforme",
    "cenario": "Crise vaso-oclusiva falciforme",
    "contexto": [
     "emergencia",
     "cti"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 3,
     "max": 7,
     "unidade": "mg"
    },
    "limites": [
     {
      "tipo": "por_dose",
      "valor": 10,
      "unidade": "mg",
      "texto": "Máximo na dose inicial"
     }
    ],
    "observacoes": [
     "O quanto antes, em 30 a 60 minutos da chegada. Se a dor intensa persistir, repetir a dose ou 50% dela a cada 20 minutos, podendo aumentar até 25%.",
     "Preferir o plano de dor individual, se houver."
    ],
    "revisado": true
   },
   {
    "id": "dispneia-sc",
    "cenario": "Dispneia em cuidados paliativos, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Moderada a grave",
    "via": "SC",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 2,
     "max": 2
    },
    "se_necessario": true,
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "dispneia-grave",
    "cenario": "Dispneia em cuidados paliativos, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Grave (em repouso)",
    "via": "IV ou SC",
    "tipo": "bolus",
    "dose": {
     "min": 2.5,
     "max": 2.5,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Se persistir e for bem tolerada, repetir a cada 15 a 30 minutos (IV) ou 30 a 60 minutos (SC). Após 2 doses bem toleradas e sem resposta, a dose pode ser dobrada."
    ],
    "revisado": true
   },
   {
    "id": "dispneia-infusao-fragil",
    "cenario": "Dispneia em cuidados paliativos, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Infusão inicial, paciente frágil",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.25,
     "max": 0.5,
     "unidade": "mg/h"
    },
    "titulacao": "Escape: dose de resgate em bolus. Mudar a taxa basal no máximo a cada 8 horas (tempo até o equilíbrio), sem aumentar mais de 100% por vez.",
    "observacoes": [],
    "fonte": {
     "id": "f5"
    },
    "revisado": true
   },
   {
    "id": "dispneia-infusao-estavel",
    "cenario": "Dispneia em cuidados paliativos, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Infusão inicial, adulto estável",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.5,
     "max": 1,
     "unidade": "mg/h"
    },
    "titulacao": "Escape: dose de resgate em bolus. Mudar a taxa basal no máximo a cada 8 horas (tempo até o equilíbrio), sem aumentar mais de 100% por vez.",
    "observacoes": [],
    "fonte": {
     "id": "f5"
    },
    "revisado": true
   },
   {
    "id": "dispneia-infusao-persistente",
    "cenario": "Dispneia em cuidados paliativos, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Infusão, dispneia persistente após titulação",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "mg/h"
    },
    "titulacao": "Escape: dose de resgate em bolus. Mudar a taxa basal no máximo a cada 8 horas (tempo até o equilíbrio), sem aumentar mais de 100% por vez.",
    "observacoes": [
     "Doses acima de 2 a 3 mg/h exigem reavaliação frequente da resposta e da toxicidade."
    ],
    "fonte": {
     "id": "f5"
    },
    "revisado": true
   },
   {
    "id": "dispneia-resgate",
    "cenario": "Dispneia em cuidados paliativos, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Resgate durante a infusão",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 15,
     "max": 15
    },
    "se_necessario": true,
    "observacoes": [
     "A fonte descreve este resgate para dor. Permite chegar a 4 mg em 30 minutos; sem controle, reavaliar.",
     "Em frágeis, considerar dose menor."
    ],
    "revisado": true
   },
   {
    "id": "paliativo-dor-sc",
    "cenario": "Dor oncológica ou paliativa, sem uso prévio de opioide",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Intermitente",
    "via": "SC",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 5,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 3,
     "max": 4
    },
    "se_necessario": true,
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "remifentanil",
  "nome": "Remifentanil",
  "classe": "Analgésicos opioides",
  "fontes": [
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "diluicoes": [
   {
    "descricao": "20 mcg/mL",
    "quantidade": 20,
    "unidade": "mcg",
    "volume_mL": 1,
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "25 mcg/mL",
    "quantidade": 25,
    "unidade": "mcg",
    "volume_mL": 1,
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "50 mcg/mL",
    "quantidade": 50,
    "unidade": "mcg",
    "volume_mL": 1,
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "250 mcg/mL",
    "quantidade": 250,
    "unidade": "mcg",
    "volume_mL": 1,
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "apresentacoes": [
   {
    "descricao": "1 mg, reconstituído em 1 mL",
    "quantidade": 1,
    "unidade": "mg",
    "volume_mL": 1
   },
   {
    "descricao": "2 mg, reconstituído em 2 mL",
    "quantidade": 2,
    "unidade": "mg",
    "volume_mL": 2
   },
   {
    "descricao": "5 mg, reconstituído em 5 mL",
    "quantidade": 5,
    "unidade": "mg",
    "volume_mL": 5
   }
  ],
  "diluente": {
   "texto": "Reconstituir com 1 mL por mg e depois diluir em SF 0,9% ou SG 5% até 20, 25, 50 ou 250 mcg/mL.",
   "aceitos": [
    "SF",
    "SG"
   ],
   "conc_min": 20,
   "conc_max": 250,
   "conc_unidade": "mcg/mL"
  },
  "obesidade": {
   "texto": "Com IMC ≥ 30, usar peso ajustado na dose inicial e depois titular pelo efeito. Não trocar o tipo de peso durante o tratamento.",
   "faixas": [
    {
     "imc_min": 30,
     "peso": "ajustado"
    }
   ]
  },
  "idoso": {
   "texto": "Reduzir a dose inicial em 50% e titular com cautela (o cálculo NÃO faz essa redução)."
  },
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Disfunção leve a grave: sem ajuste. Diálise: não consta na fonte."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Sem ajuste definido pelo fabricante; farmacocinética inalterada na disfunção hepática grave."
  },
  "alertas": [
   {
    "texto": "Rigidez torácica: ao alertar para ela, a fonte restringe infusão acima de 0,1 mcg/kg/min à manutenção de anestesia geral, embora a faixa off-label para CTI chegue a 0,25."
   },
   {
    "texto": "Efeito termina 5 a 10 minutos após parar a infusão: garantir outra analgesia antes de suspender."
   },
   {
    "texto": "Só para profissionais treinados em anestésicos, com material de ressuscitação e intubação à mão."
   },
   {
    "texto": "Limpar o equipo após o uso: resíduo na linha pode causar rigidez, depressão respiratória e apneia."
   },
   {
    "texto": "Contraindicado por via epidural ou intratecal."
   }
  ],
  "esquemas": [
   {
    "id": "cti-infusao",
    "cenario": "Dor e sedação em ventilação mecânica (CTI)",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.008,
     "max": 0.25,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "pos",
    "cenario": "Pós-operatório imediato",
    "contexto": [
     "cti"
    ],
    "etapa": "Faixa de titulação",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.025,
     "max": 0.2,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "titulacao": "Iniciar com 0,1 mcg/kg/min e ajustar 0,025 mcg/kg/min a cada 5 minutos.",
    "observacoes": [
     "Acima de 0,2 mcg/kg/min há associação com depressão respiratória.",
     "Bolus não recomendado nesse contexto."
    ],
    "revisado": true
   },
   {
    "id": "pos-crm",
    "cenario": "Pós-operatório de revascularização miocárdica no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.05,
     "max": 1,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Dose de referência da fonte: 1 mcg/kg/min."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "amicacina",
  "nome": "Amicacina",
  "classe": "Antimicrobianos: aminoglicosídeos",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "faixas",
   "medida": "ClCr",
   "faixas": [
    {
     "min": null,
     "max": 20,
     "acao": "texto",
     "texto": "dar uma dose e definir a próxima pelo nível sérico; alguns protocolos preferem o esquema tradicional."
    },
    {
     "min": 20,
     "max": 40,
     "acao": "dose",
     "intervalo_h": {
      "min": 48,
      "max": 48
     },
     "texto": "Ajustar dose e intervalo pelo nível sérico. Se ClCr < 40, usar dose alta com cautela."
    },
    {
     "min": 40,
     "max": 60,
     "acao": "dose",
     "intervalo_h": {
      "min": 36,
      "max": 36
     },
     "texto": "Ajustar dose e intervalo pelo nível sérico."
    },
    {
     "min": 60,
     "max": null,
     "acao": "sem_ajuste"
    }
   ],
   "hdi": {
    "acao": "dose",
    "dose": {
     "min": 5,
     "max": 12.5,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 48,
     "max": 72
    },
    "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
   },
   "dp": {
    "acao": "dose",
    "dose": {
     "min": 5,
     "max": 12.5,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 48,
     "max": 72
    },
    "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
   },
   "crrt": {
    "acao": "dose",
    "dose": {
     "min": 15,
     "max": 25,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 48,
     "max": 48
    },
    "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
   }
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste. Com ascite, vigiar o nível mais de perto."
  },
  "obesidade": {
   "texto": "Abaixo do ideal: peso real. Até 1,2 vez o ideal: real ou ideal; o real pode ser melhor no crítico. Acima de 1,2 vez: peso ajustado.",
   "faixas": [
    {
     "razao_ideal_min": 1.2,
     "peso": "ajustado"
    }
   ]
  },
  "preparo": [
   "Diluir em SF 0,9% ou SG 5% até 0,25 a 5 mg/mL."
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%, de 0,25 a 5 mg/mL.",
   "aceitos": [
    "SF",
    "SG"
   ],
   "conc_min": 0.25,
   "conc_max": 5,
   "conc_unidade": "mg/mL"
  },
  "alertas": [
   {
    "texto": "Os cortes renais da fonte usam Cockcroft-Gault. Aqui a TFGe é CKD-EPI: confirme com o nível sérico."
   },
   {
    "texto": "Nível sérico recomendado, sobretudo no crítico, queimado e fibrose cística."
   },
   {
    "texto": "Penicilinas podem inativar aminoglicosídeos na disfunção renal: separar os horários, se possível."
   }
  ],
  "esquemas": [
   {
    "id": "alta",
    "cenario": "Dose habitual",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Dose alta em intervalo estendido, 15 a 20 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 15,
     "max": 20,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "observacoes": [
     "No crítico, há dados com até 30 mg/kg/dia.",
     "Alvo: pico de cerca de 40 mg/L (60 no crítico) e vale < 1 a 2 mg/L.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): iniciar com 20 a 30 mg/kg/dia na sepse."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "texto",
       "texto": "dar uma dose e definir a próxima pelo nível sérico; alguns protocolos preferem o esquema tradicional."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "intervalo_h": {
        "min": 48,
        "max": 48
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico. Se ClCr < 40, usar dose alta com cautela."
      },
      {
       "min": 40,
       "max": 60,
       "acao": "dose",
       "intervalo_h": {
        "min": 36,
        "max": 36
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "trad-ataque",
    "cenario": "Dose habitual",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Tradicional, ataque opcional",
    "via": "IV ou IM",
    "tipo": "bolus",
    "dose": {
     "min": 7.5,
     "max": 10,
     "unidade": "mg/kg"
    },
    "observacoes": [
     "Recomendado por alguns especialistas."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "A fonte não traz ajuste para a dose de ataque."
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "trad-8h",
    "cenario": "Dose habitual",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Tradicional, 5 mg/kg a cada 8 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 5,
     "max": 5,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "observacoes": [
     "Alvo: pico de 20 a 40 mg/L e vale < 8 mg/L, idealmente 1 a 4."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "texto",
       "texto": "5 a 7,5 mg/kg uma vez; doses seguintes pelo nível sérico."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 5,
        "max": 7.5,
        "unidade": "mg/kg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 40,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 5,
        "max": 7.5,
        "unidade": "mg/kg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "trad-12h",
    "cenario": "Dose habitual",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Tradicional, 7,5 mg/kg a cada 12 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 7.5,
     "max": 7.5,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "observacoes": [
     "Alvo: pico de 20 a 40 mg/L e vale < 8 mg/L, idealmente 1 a 4."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "texto",
       "texto": "5 a 7,5 mg/kg uma vez; doses seguintes pelo nível sérico."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 5,
        "max": 7.5,
        "unidade": "mg/kg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 40,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 5,
        "max": 7.5,
        "unidade": "mg/kg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "sepse",
    "cenario": "Sepse e choque séptico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "15 a 30 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 15,
     "max": 30,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "observacoes": [
     "Adjuvante no empírico, com alto risco de gram-negativo multirresistente. Alguns preferem outro aminoglicosídeo. Suspender ao sair a cultura; não usar em monoterapia.",
     "Não recomendada para Pseudomonas fora do trato urinário."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "texto",
       "texto": "dar uma dose e definir a próxima pelo nível sérico; alguns protocolos preferem o esquema tradicional."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "intervalo_h": {
        "min": 48,
        "max": 48
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico. Se ClCr < 40, usar dose alta com cautela."
      },
      {
       "min": 40,
       "max": 60,
       "acao": "dose",
       "intervalo_h": {
        "min": 36,
        "max": 36
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "pav",
    "cenario": "Pneumonia hospitalar ou associada à ventilação",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "15 a 20 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 15,
     "max": 20,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "observacoes": [
     "Adjuvante no empírico, com alto risco de gram-negativo multirresistente. Alguns preferem outro aminoglicosídeo. Suspender ao sair a cultura; não usar em monoterapia.",
     "Não recomendada para Pseudomonas fora do trato urinário."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "texto",
       "texto": "dar uma dose e definir a próxima pelo nível sérico; alguns protocolos preferem o esquema tradicional."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "intervalo_h": {
        "min": 48,
        "max": 48
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico. Se ClCr < 40, usar dose alta com cautela."
      },
      {
       "min": 40,
       "max": 60,
       "acao": "dose",
       "intervalo_h": {
        "min": 36,
        "max": 36
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "pav-inalatoria",
    "cenario": "Pneumonia hospitalar ou associada à ventilação",
    "contexto": [
     "cti"
    ],
    "etapa": "Nebulização, 400 a 500 mg a cada 12 h",
    "via": "Inalatória",
    "tipo": "intermitente",
    "dose": {
     "min": 400,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "observacoes": [
     "Com antibiótico IV. Eficácia incerta; pode causar broncoespasmo.",
     "Diluir em SF até 4 mL no total."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   },
   {
    "id": "cistite",
    "cenario": "Infecção urinária",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Cistite simples, 15 mg/kg dose única",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 15,
     "max": 15,
     "unidade": "mg/kg"
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "observacoes": [
     "Alternativa, com gram-negativo resistente ou risco."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose única; a fonte só ajusta doses seguintes."
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "itu",
    "cenario": "Infecção urinária",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Complicada, 15 mg/kg, primeira dose",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 15,
     "max": 15,
     "unidade": "mg/kg"
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "5 a 7 dias no total se melhora em 48 h.",
    "observacoes": [
     "Alternativa, com gram-negativo resistente ou risco. Intervalo definido por avaliação farmacocinética."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Doses seguintes pelo nível sérico."
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "snc-iv",
    "cenario": "Meningite ou ventriculite associada à assistência",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "IV, 5 mg/kg a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 5,
     "max": 5,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "observacoes": [
     "Alternativa, em combinação.",
     "Não recomendada para Pseudomonas fora do trato urinário."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "texto",
       "texto": "5 a 7,5 mg/kg uma vez; doses seguintes pelo nível sérico."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 5,
        "max": 7.5,
        "unidade": "mg/kg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 40,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 5,
        "max": 7.5,
        "unidade": "mg/kg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ajustar dose e intervalo pelo nível sérico."
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "snc-iv-local",
    "cenario": "Meningite ou ventriculite associada à assistência",
    "contexto": [
     "cti"
    ],
    "etapa": "Intraventricular ou intratecal, habitual",
    "via": "Intratecal ou intraventricular",
    "tipo": "intermitente",
    "dose": {
     "min": 30,
     "max": 30,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "Conforme resposta clínica e microbiológica.",
    "observacoes": [
     "Faixa de 5 a 50 mg/dia; ajustar por nível no liquor, tamanho ventricular e débito.",
     "Só sem conservante, diluída em SF até 3 mL, com tratamento sistêmico. Clampear a derivação por 15 a 60 minutos.",
     "Para germe extensamente resistente, refratário ou dispositivo que não pode ser retirado."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   },
   {
    "id": "fibrose-cistica",
    "cenario": "Exacerbação de fibrose cística",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "30 a 35 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 30,
     "max": 35,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação. Alvo de pico: 80 a 120 mg/L.",
     "Não recomendada para Pseudomonas fora do trato urinário."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A fonte só define ajuste para os esquemas habituais; guiar pelo nível sérico."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "nocardiose",
    "cenario": "Nocardiose grave",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "10 a 15 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 15,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "Fase parenteral de 3 a 6 semanas ou mais, depois via oral prolongada.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação, com teste de sensibilidade. No SNC, alguns usam 20 a 30 mg/kg."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A fonte só define ajuste para os esquemas habituais; guiar pelo nível sérico."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "mac-hiv",
    "cenario": "Micobactéria não tuberculosa",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "MAC disseminado no HIV, 10 a 15 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 15,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "Variável, conforme resposta e recuperação imune.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Adjuvante alternativo na doença grave; outros agentes são preferidos."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A fonte só define ajuste para os esquemas habituais; guiar pelo nível sérico."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "mac-pulmonar",
    "cenario": "Micobactéria não tuberculosa",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "MAC pulmonar grave, 10 a 15 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 15,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "2 a 3 primeiros meses.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação. Ou 15 a 25 mg/kg 3 vezes por semana."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A fonte só define ajuste para os esquemas habituais; guiar pelo nível sérico."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "abscessus",
    "cenario": "Micobactéria não tuberculosa",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Crescimento rápido, 10 a 15 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 15,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "Em geral até 8 a 12 semanas de fase parenteral.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação, com especialista. Ou 15 a 25 mg/kg 3 vezes por semana."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A fonte só define ajuste para os esquemas habituais; guiar pelo nível sérico."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "tb-resistente",
    "cenario": "Tuberculose resistente",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "15 mg/kg a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 15,
     "max": 15,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa, em combinação. Ou 25 mg/kg 3 vezes por semana."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A fonte só define ajuste para os esquemas habituais; guiar pelo nível sérico."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "3 vezes por semana, após a HD. Repetir se o nível pré-HD for < 10 mg/L ou o pós-HD < 6 a 8 mg/L."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 5,
       "max": 12.5,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 72
      },
      "texto": "Dose inicial. Ajustar dose e intervalo pelo nível sérico."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 15,
       "max": 25,
       "unidade": "mg/kg"
      },
      "intervalo_h": {
       "min": 48,
       "max": 48
      },
      "texto": "Dose inicial, supõe efluente de 20 a 25 mL/kg/h. Ajustar dose e intervalo pelo nível sérico."
     }
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "dp-intermitente",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Intermitente, 2 mg/kg a cada 24 h",
    "via": "IP (dialisato)",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "Cultura negativa e melhora: parar após 3 dias. Positiva: trocar de classe se possível; senão, 3 semanas ou mais.",
    "observacoes": [
     "Alternativa; no empírico, em combinação. Permanência de 6 h ou mais. Não usar de forma contínua.",
     "Fazer profilaxia antifúngica. Sem melhora após 5 dias: retirar o cateter."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "endoftalmite",
    "cenario": "Endoftalmite bacteriana",
    "contexto": [
     "procedimento"
    ],
    "etapa": "Intravítrea, dose única",
    "via": "Intravítrea",
    "tipo": "bolus",
    "dose": {
     "min": 0.4,
     "max": 0.4,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Reservada, por risco de toxicidade retiniana. No empírico, com vancomicina intravítrea. Volume de 0,1 mL."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "micafungina",
  "nome": "Micafungina",
  "classe": "Antimicrobianos: antifúngicos",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste em qualquer grau, HD, peritoneal ou CRRT."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste."
  },
  "obesidade": {
   "texto": "IMC ≥ 30, candidíase: C. albicans, 150 mg/dia se < 120 kg ou 200 mg/dia se ≥ 120 kg. Não albicans: 200 mg/dia. MIC > 0,032: considerar outro esquema. Outras indicações: sem dose específica."
  },
  "preparo": [
   "Reconstituir 50 ou 100 mg com 5 mL de SF ou SG 5%, sem agitar, e diluir em 100 mL.",
   "Lavar o acesso com SF antes. Proteger a bolsa da luz. Correr mais devagar se houver reação."
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%, 100 mL.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "alertas": [
   {
    "texto": "Contraindicada em hipersensibilidade a equinocandinas."
   }
  ],
  "esquemas": [
   {
    "id": "candidemia",
    "cenario": "Candidemia",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "14 dias ou mais da primeira hemocultura negativa, com resolução de sintomas e da neutropenia; mais se metástase.",
    "observacoes": [
     "Inclui candidíase disseminada, com ou sem neutropenia."
    ],
    "revisado": true
   },
   {
    "id": "empirico-cti",
    "cenario": "Suspeita de candidíase invasiva no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "2 semanas se melhorar. Considerar parar após 4 a 5 dias sem evidência nem resposta.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Não neutropênico. Não é rotina na sepse.",
     "Considerar em febre ou hipotensão sem explicação apesar de antibiótico amplo, com fatores de risco (cateter, HD, trauma, queimadura, cirurgia recente, nutrição parenteral)."
    ],
    "revisado": true
   },
   {
    "id": "abdominal",
    "cenario": "Candidíase intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "14 dias ou mais, até controle do foco e resolução.",
    "revisado": true
   },
   {
    "id": "endocardite",
    "cenario": "Endocardite por Candida",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "150 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 150,
     "max": 150,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "6 semanas ou mais após a troca valvar; mais se abscesso, complicação ou sem cirurgia.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Valva nativa ou prótese. Passar para azol se estável, isolado sensível e hemocultura negativa."
    ],
    "revisado": true
   },
   {
    "id": "dispositivo-cardiaco",
    "cenario": "Dispositivo cardíaco infectado por Candida",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "150 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 150,
     "max": 150,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Após retirada: 4 semanas ou mais (loja) ou 6 semanas ou mais (eletrodo).",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Passar para azol se estável, isolado sensível e hemocultura negativa."
    ],
    "revisado": true
   },
   {
    "id": "tromboflebite",
    "cenario": "Tromboflebite supurativa por Candida",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "150 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 150,
     "max": 150,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Até retirar o cateter e resolver o trombo, e 2 semanas ou mais após negativar.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "esofagica",
    "cenario": "Candidíase esofágica ou orofaríngea",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Esofágica refratária, 150 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 150,
     "max": 150,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "14 a 28 dias no total.",
    "observacoes": [
     "Refratária a fluconazol, com necessidade de via IV."
    ],
    "revisado": true
   },
   {
    "id": "orofaringea",
    "cenario": "Candidíase esofágica ou orofaríngea",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Orofaríngea refratária, 100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "14 a 28 dias no total.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Refratária a fluconazol, com necessidade de via IV."
    ],
    "revisado": true
   },
   {
    "id": "hepatoesplenica",
    "cenario": "Candidíase hepatoesplênica",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Várias semanas; depois azol oral até resolver as lesões e durante a imunossupressão.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "osteoarticular",
    "cenario": "Candidíase osteoarticular",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "2 semanas ou mais; no total, 6 a 12 meses na osteomielite e 6 semanas ou mais na artrite.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "aspergilose",
    "cenario": "Aspergilose invasiva",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "100 a 150 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 150,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Mínimo de 6 a 12 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa, em geral em combinação. Monoterapia só se intolerante ou refratário a azol e polieno."
    ],
    "revisado": true
   },
   {
    "id": "neutropenia",
    "cenario": "Neutropenia febril, antifúngico empírico",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Febre após 4 dias ou mais de antibiótico e neutropenia prevista por mais de 7 dias. Alguns reservam para quem não tem suspeita de fungo filamentoso."
    ],
    "revisado": true
   },
   {
    "id": "profilaxia-hemato",
    "cenario": "Profilaxia antifúngica",
    "contexto": [
     "enfermaria",
     "cti"
    ],
    "etapa": "Hematológico ou TCTH, 50 a 100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 50,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Pelo menos até resolver a neutropenia.",
    "observacoes": [
     "Alternativa, baixo risco de fungo filamentoso."
    ],
    "revisado": true
   },
   {
    "id": "profilaxia-orgao",
    "cenario": "Profilaxia antifúngica",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Transplante de órgão sólido, 100 mg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 100,
     "max": 100,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Conforme risco e protocolo do centro.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "meropenem",
  "nome": "Meropenem",
  "classe": "Antimicrobianos: carbapenêmicos e monobactâmicos",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "texto",
   "texto": "1 g 8/8 h: ClCr 25 a 50, 1 g 12/12 h; 10 a 25, 500 mg 12/12 h; < 10, HD ou peritoneal, 500 mg 24/24 h. 2 g 8/8 h: ClCr 25 a 50, 2 g 12/12 h; 10 a 25, 1 g 12/12 h; < 10, HD ou peritoneal, 1 g 24/24 h ou 500 mg 12/12 h. CRRT: ataque de 1 g e 500 mg a 1 g 8/8 h."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste. Com ascite e infecção grave, considerar a dose máxima."
  },
  "obesidade": {
   "texto": "IMC ≥ 30: 2 g a cada 8 h, estendida em 3 h se infecção grave ou MIC perto de 2. Se menos grave e MIC ≤ 1, 1 g a cada 8 h pode bastar."
  },
  "preparo": [
   "Reconstituir 500 mg em 10 mL e 1 g em 20 mL (cerca de 50 mg/mL). Diluir em SF 0,9% ou SG 5% até 1 a 20 mg/mL.",
   "Bolus IV em 3 a 5 minutos é possível."
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%, de 1 a 20 mg/mL.",
   "aceitos": [
    "SF",
    "SG"
   ],
   "conc_min": 1,
   "conc_max": 20,
   "conc_unidade": "mg/mL"
  },
  "alertas": [
   {
    "texto": "Contraindicado em hipersensibilidade a carbapenêmicos ou anafilaxia prévia a betalactâmico."
   },
   {
    "texto": "Ácido valproico: carbapenêmicos reduzem o nível sérico e podem descontrolar crises. Evitar a associação."
   }
  ],
  "esquemas": [
   {
    "id": "estendida-ataque",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Ataque opcional",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Quando for preciso atingir nível rápido, como na sepse."
    ],
    "revisado": true
   },
   {
    "id": "estendida-1g",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Estendida, 1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 180,
     "max": 180
    },
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "estendida-2g",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Estendida, 2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 180,
     "max": 180
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferida por alguns para Acinetobacter ou Enterobacterales resistentes a carbapenêmicos.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): ataque de 2 g em 30 min e 2 g em 3 h a cada 8 h. Pode ser preciso mais de 6 g/dia, com nível sérico se disponível."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "continua-2g",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Contínua, 2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 480,
     "max": 480
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Ataque de 1 a 2 g em 30 min se precisar de nível rápido.",
     "Estabilidade limitada em temperatura ambiente: conferir o tempo de cada bolsa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 50,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ataque de 1 g em 30 min; cada dose corre em 12 h."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "continua-3g",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Contínua, 3 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3,
     "max": 3,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 720,
     "max": 720
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Ataque de 1 a 2 g em 30 min se precisar de nível rápido.",
     "Estabilidade limitada em temperatura ambiente: conferir o tempo de cada bolsa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 50,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ataque de 1 g em 30 min; cada dose corre em 12 h."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "sepse-1g",
    "cenario": "Sepse e choque séptico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Conforme o foco e a resposta; preferir cursos curtos.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação com outros agentes. Iniciar o quanto antes.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "sepse-2g",
    "cenario": "Sepse e choque séptico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, grave ou MIC elevada",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Conforme o foco e a resposta; preferir cursos curtos.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação com outros agentes. Iniciar o quanto antes.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pac",
    "cenario": "Pneumonia adquirida na comunidade",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 dias se não grave; mínimo de 5 dias se grave; mais em imunossupressão, complicação ou P. aeruginosa.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Internado com risco de gram-negativo multirresistente ou P. aeruginosa, em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pav",
    "cenario": "Pneumonia hospitalar ou associada à ventilação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 7 dias, conforme gravidade e resposta.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Gram-negativo multirresistente (P. aeruginosa, Acinetobacter, ESBL).",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "ics-1g",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta. Neutropênico: até afebril por 2 dias e neutrófilos ≥ 500.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Inclui a relacionada a cateter. Em neutropenia, grande queimado ou choque séptico, combinar.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "ics-2g",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, grave ou MIC elevada",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta. Neutropênico: até afebril por 2 dias e neutrófilos ≥ 500.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Inclui a relacionada a cateter. Em neutropenia, grande queimado ou choque séptico, combinar.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "meningite",
    "cenario": "Meningite bacteriana",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 21 dias; mínimo de 10 a 14 (alguns preferem 21) em bacilos gram-negativos.",
    "observacoes": [
     "Associada à assistência, imunossupressão ou gram-negativo resistente. Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "abscesso",
    "cenario": "Abscesso intracraniano ou epidural",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Abscesso epidural espinhal: 4 a 8 semanas. Cerebral ou epidural intracraniano: 6 a 8 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação, com risco de P. aeruginosa ou outro gram-negativo resistente."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "abdominal",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "observacoes": [
     "Associada à assistência ou comunitária de alto risco. Na comunitária, reservar para risco de ESBL ou intolerância a betalactâmico.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "colecistite",
    "cenario": "Colecistite aguda não complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 1 dia após a colecistectomia, ou até resolução clínica se não operar.",
    "observacoes": [
     "Reservar para risco de ESBL ou intolerância a betalactâmico."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pbe",
    "cenario": "Peritonite bacteriana espontânea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias, com resolução de febre e dor.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Reservar para doença crítica ou risco de multirresistência."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-1g",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Reservar para doença crítica ou risco de multirresistência, incluindo ESBL. Dose de 2 g só se suspeita de multirresistente."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-2g",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, grave ou MIC elevada",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Reservar para doença crítica ou risco de multirresistência, incluindo ESBL. Dose de 2 g só se suspeita de multirresistente."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pele",
    "cenario": "Pele e partes moles, moderada a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "observacoes": [
     "Necrosante, sítio cirúrgico intestinal ou geniturinário, ou risco de germe resistente. Em geral em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pe-diabetico",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Risco de P. aeruginosa ou gram-negativo resistente."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "osteomielite",
    "cenario": "Osteomielite ou discite",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 6 semanas; menos se o osso afetado foi todo ressecado.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "No empírico, em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "protese",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 a 12 semanas no total (IV e oral).",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Bacilos gram-negativos, incluindo P. aeruginosa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "neutropenia-1g",
    "cenario": "Neutropenia febril de alto risco",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até afebril por 48 h e neutrófilos ≥ 500, ou a duração da infecção identificada, se maior.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "neutropenia-2g",
    "cenario": "Neutropenia febril de alto risco",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, grave ou MIC elevada",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até afebril por 48 h e neutrófilos ≥ 500, ou a duração da infecção identificada, se maior.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "fibrose-cistica",
    "cenario": "Fibrose cística, exacerbação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias, conforme resposta.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em geral em combinação.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "nocardiose-1g",
    "cenario": "Nocardiose grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 meses a 1 ano ou mais, com várias semanas parenterais.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa, em combinação e guiada por sensibilidade."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "nocardiose-2g",
    "cenario": "Nocardiose grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, grave ou MIC elevada",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 meses a 1 ano ou mais, com várias semanas parenterais.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa, em combinação e guiada por sensibilidade."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "melioidose",
    "cenario": "Melioidose ou mormo",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias ou mais, seguidos de erradicação oral por 12 semanas ou mais.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Acometimento neurológico: alguns usam 2 g a cada 8 h. Doença focal: associar sulfametoxazol-trimetoprima."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "antraz",
    "cenario": "Antraz sistêmico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "2 semanas ou mais; 3 ou mais na meningite.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação, com antitoxina. Acionar a vigilância."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       },
       "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
      },
      {
       "min": 10,
       "max": 25,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 25,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada. No dia da diálise, dar após a sessão."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Ou 500 mg a cada 12 h, preferível no crítico ou com MIC elevada."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 1000,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ataque de 1 g antes. Supõe efluente de cerca de 1500 a 3000 mL/h."
     }
    },
    "revisado": true
   },
   {
    "id": "dp-automatizada",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "DPA, permanência longa",
    "via": "IP (dialisato)",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a via intraperitoneal à IV, salvo sepse.",
     "Permanência de 6 h ou mais; cerca de 15 h pode ser melhor."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   },
   {
    "id": "dp-capd",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "CAPD, intermitente",
    "via": "IP (dialisato)",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a via intraperitoneal à IV, salvo sepse.",
     "Permanência de 6 h ou mais."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   },
   {
    "id": "dp-continua",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "CAPD, em todas as trocas",
    "via": "IP (dialisato)",
    "tipo": "bolus",
    "dose_texto": "125 mg por litro de dialisato",
    "duracao": "3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a via intraperitoneal à IV, salvo sepse."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "cefepima",
  "nome": "Cefepima",
  "classe": "Antimicrobianos: cefalosporinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "texto",
   "texto": "2 g 8/8 h: ClCr 30 a 60, 2 g 12/12 h; 11 a 29, 1 g 12/12 h ou 2 g 24/24 h; < 11, 1 g 24/24 h. 2 g 12/12 h: 1 g 12/12 h; 1 g 24/24 h; 500 mg 24/24 h. 1 g 12/12 h: 1 g 24/24 h; 500 mg 24/24 h; 250 mg 24/24 h. HD: 1 g no 1º dia e 500 mg a 1 g 24/24 h, ou 1,5 a 2 g após cada sessão. Peritoneal: 1 g 24/24 h. CRRT: 2 g a cada 8 a 12 h."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste."
  },
  "obesidade": {
   "texto": "IMC ≥ 30: 2 g a cada 8 h. Estendida em 3 a 4 h se IMC > 40, germe resistente ou sítio de difícil penetração."
  },
  "preparo": [
   "Reconstituir 1 g ou 2 g em 10 mL e diluir em solução compatível."
  ],
  "alertas": [
   {
    "texto": "Neurotoxicidade (confusão, afasia, mioclonia, crise, estado de mal não convulsivo), sobretudo em idoso com disfunção renal e dose não ajustada."
   },
   {
    "texto": "Contraindicada em hipersensibilidade a cefalosporinas, penicilinas ou outros betalactâmicos."
   }
  ],
  "esquemas": [
   {
    "id": "estendida",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Estendida, 2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 180,
     "max": 240
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferida em Enterobacterales produtoras de AmpC. A primeira dose pode ser em 30 min.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): inicial de 2 g a cada 6 h em 3 h, vigiando neurotoxicidade."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "continua",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Contínua",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 4,
     "max": 6,
     "unidade": "g/dia"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Primeira dose de 2 g em 30 min se precisar de nível rápido."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 60,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "crrt": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "fracionada",
    "cenario": "Infecção menos grave, MIC < 4 mg/L",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "observacoes": [
     "Exposição comparável a 2 g a cada 8 h. Reservar para infecção menos grave."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": 50,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 50,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "sepse",
    "cenario": "Sepse e choque séptico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Conforme o foco e a resposta; preferir cursos curtos.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação quando indicado. Iniciar de preferência em 1 hora.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pac",
    "cenario": "Pneumonia adquirida na comunidade",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 dias se não grave; mínimo de 5 dias se grave; mais em imunossupressão, complicação ou P. aeruginosa.",
    "observacoes": [
     "Internado com risco de gram-negativo resistente, em combinação.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pav",
    "cenario": "Pneumonia hospitalar ou associada à ventilação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 7 dias, conforme gravidade e resposta.",
    "observacoes": [
     "Gram-negativo resistente, incluindo P. aeruginosa.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "ics-comunitaria",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Comunitária, 2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta. Neutropênico: até afebril por 2 dias e neutrófilos ≥ 500.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Sem sepse, imunocompetente e sem P. aeruginosa nos últimos 3 a 6 meses."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "ics-assistencia",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Assistência, sepse ou P. aeruginosa, 2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta. Neutropênico: até afebril por 2 dias e neutrófilos ≥ 500.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Inclui cateter, imunossupressão, sepse ou P. aeruginosa.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "meningite",
    "cenario": "Meningite bacteriana",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Bacilos gram-negativos: mínimo de 10 a 14 dias; alguns recomendam 21.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Associada à assistência, imunossupressão ou gram-negativo. No empírico, em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "abscesso",
    "cenario": "Abscesso intracraniano ou epidural",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Abscesso epidural espinhal: 4 a 8 semanas. Cerebral ou epidural intracraniano: 6 a 8 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "abdominal-12h",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "observacoes": [
     "Associar metronidazol. Na comunitária, reservar para grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "abdominal-8h",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "observacoes": [
     "Associar metronidazol. Na comunitária, reservar para grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "colecistite-12h",
    "cenario": "Colecistite aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 1 dia após a colecistectomia, ou até resolução clínica se não operar.",
    "observacoes": [
     "Na comunitária, reservar para grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "colecistite-8h",
    "cenario": "Colecistite aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 1 dia após a colecistectomia, ou até resolução clínica se não operar.",
    "observacoes": [
     "Na comunitária, reservar para grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "neutropenia",
    "cenario": "Neutropenia febril de alto risco",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até afebril por 48 h e neutrófilos ≥ 500, ou a duração da infecção identificada, se maior.",
    "observacoes": [
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-1g",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 250,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-2g",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-ampc",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "AmpC, 2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "observacoes": [
     "Enterobacterales produtora de AmpC com MIC ≤ 8."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-gestante",
    "cenario": "Pielonefrite na gestação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias; alguns recomendam 7 a 10 se melhora em 48 h.",
    "observacoes": [
     "Passar para via oral após melhora."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 250,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pele-12h",
    "cenario": "Pele e partes moles, moderada a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias, conforme gravidade e resposta.",
    "observacoes": [
     "Risco de gram-negativo resistente. Em geral em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pele-8h",
    "cenario": "Pele e partes moles, moderada a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias, conforme gravidade e resposta.",
    "observacoes": [
     "Risco de gram-negativo resistente. Em geral em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pe-diabetico-12h",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "observacoes": [
     "Em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pe-diabetico-8h",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "observacoes": [
     "Em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "osteomielite-12h",
    "cenario": "Osteomielite ou discite",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 6 semanas; menos se o osso afetado foi todo ressecado.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "No empírico, em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "osteomielite-8h",
    "cenario": "Osteomielite ou discite",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 6 semanas; menos se o osso afetado foi todo ressecado.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "No empírico, em combinação."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "artrite-12h",
    "cenario": "Artrite séptica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 semanas, sem osteomielite.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com risco de P. aeruginosa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "artrite-8h",
    "cenario": "Artrite séptica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 semanas, sem osteomielite.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com risco de P. aeruginosa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "protese-12h",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 6 semanas após artroplastia de ressecção.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Bacilos gram-negativos."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "protese-8h",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h, inclusive P. aeruginosa",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 6 semanas após artroplastia de ressecção.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Bacilos gram-negativos."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "fibrose-cistica",
    "cenario": "Fibrose cística, exacerbação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias, conforme resposta.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em geral em combinação.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 11,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 24,
        "max": 24
       }
      },
      {
       "min": 11,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2 g a cada 24 h; 1 g a cada 12 h é preferível em infecção grave. Ataque de 2 g se precisar de nível rápido."
      },
      {
       "min": 30,
       "max": 60,
       "acao": "dose",
       "dose": {
        "min": 2,
        "max": 2,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 60,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      },
      "texto": "Primeiro dia: 1 g em dose única. Dar após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 1,
       "max": 1,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 24,
       "max": 24
      }
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 2,
       "max": 2,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 12
      },
      "texto": "Grave ou efluente ≥ 35 mL/kg/h: a cada 8 h. Efluente < 20: a cada 12 h."
     }
    },
    "revisado": true
   },
   {
    "id": "dp-intermitente",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Intermitente",
    "via": "IP (dialisato)",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a via intraperitoneal à IV, salvo sepse.",
     "Permanência de 6 h ou mais.",
     "Diurese acima de 100 mL/dia: considerar 25% a mais."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   },
   {
    "id": "dp-continua",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Contínua, em todas as trocas",
    "via": "IP (dialisato)",
    "tipo": "bolus",
    "dose_texto": "Ataque de 500 mg/L na primeira troca; depois 125 mg/L em cada troca",
    "duracao": "3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a via intraperitoneal à IV, salvo sepse.",
     "Diurese acima de 100 mL/dia: considerar 25% a mais."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "ceftriaxona",
  "nome": "Ceftriaxona",
  "classe": "Antimicrobianos: cefalosporinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste, inclusive em HD, peritoneal e CRRT. Com ClCr < 15 ou diálise, mais de 2 g/dia não foi estudado: vigiar, sobretudo com disfunção hepática. Depuração renal aumentada (ClCr urinário medido ≥ 130): com ≥ 150, 2 g a cada 12 h no empírico ou MIC de 2."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste. Cautela se houver também doença renal grave."
  },
  "preparo": [
   "IV: reconstituir 1 g em 9,6 mL ou 2 g em 19,2 mL (cerca de 100 mg/mL) e diluir em 50 a 100 mL de SF 0,9% ou SG 5%.",
   "IM: 250 a 350 mg/mL; lidocaína 1% só por via IM."
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%, 50 a 100 mL. Não usar soluções com cálcio.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "alertas": [
   {
    "texto": "Não administrar junto com soluções que contenham cálcio."
   },
   {
    "texto": "Contraindicada em hipersensibilidade a cefalosporinas e por via IV se diluída com lidocaína."
   },
   {
    "texto": "Pode elevar o INR, sobretudo em desnutridos, uso prolongado ou doença hepática ou renal."
   }
  ],
  "esquemas": [
   {
    "id": "meningite",
    "cenario": "Meningite bacteriana",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 21 dias, conforme germe e resposta.",
    "observacoes": [
     "Empírico comunitário em imunocompetente (em combinação) ou dirigido."
    ],
    "revisado": true
   },
   {
    "id": "pac-1g",
    "cenario": "Pneumonia adquirida na comunidade",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 dias se não grave; mínimo de 5 dias se grave.",
    "observacoes": [
     "Internado sem risco de P. aeruginosa, em combinação. Suficiente para a maioria dos hemodinamicamente estáveis."
    ],
    "revisado": true
   },
   {
    "id": "pac-2g",
    "cenario": "Pneumonia adquirida na comunidade",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Grave em ventilação, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 dias se não grave; mínimo de 5 dias se grave.",
    "observacoes": [
     "Considerar na pneumonia grave em ventilação mecânica."
    ],
    "revisado": true
   },
   {
    "id": "ics",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta.",
    "observacoes": [
     "Alguns especialistas preferem 2 g."
    ],
    "revisado": true
   },
   {
    "id": "itu",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "observacoes": [
     "Sem risco de germe resistente. No crítico, considerar o antibiograma local."
    ],
    "revisado": true
   },
   {
    "id": "itu-gestante",
    "cenario": "Pielonefrite na gestação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias; alguns recomendam 7 a 10 se melhora em 48 h.",
    "observacoes": [
     "Passar para via oral após melhora."
    ],
    "revisado": true
   },
   {
    "id": "pbe",
    "cenario": "Peritonite bacteriana espontânea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias, com resolução de febre e dor.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Sem sepse nem risco de multirresistência."
    ],
    "revisado": true
   },
   {
    "id": "pbe-profilaxia",
    "cenario": "Profilaxia de PBE na hemorragia digestiva",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 7 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Cirrose avançada com sangramento gastrointestinal ativo."
    ],
    "revisado": true
   },
   {
    "id": "colecistite",
    "cenario": "Colecistite aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 1 dia após a colecistectomia, ou até resolução clínica se não operar.",
    "observacoes": [
     "Leve a moderada, comunitária. Associar anaerobicida se houver anastomose bilioentérica."
    ],
    "revisado": true
   },
   {
    "id": "abdominal",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "observacoes": [
     "Leve a moderada, comunitária, sem risco de resistência. Associar metronidazol."
    ],
    "revisado": true
   },
   {
    "id": "abscesso",
    "cenario": "Abscesso intracraniano ou epidural",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Abscesso epidural espinhal: 4 a 8 semanas. Cerebral ou epidural intracraniano: 6 a 8 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "No empírico, em combinação. No pós-neurocirúrgico ou com risco de P. aeruginosa, preferir outro esquema."
    ],
    "revisado": true
   },
   {
    "id": "endocardite-faecalis",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Enterococcus faecalis, 2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com ampicilina. Indicado na disfunção renal ou resistência a aminoglicosídeo."
    ],
    "revisado": true
   },
   {
    "id": "endocardite-hacek",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "HACEK, 2 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "4 semanas em valva nativa; 6 em prótese.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "endocardite-viridans",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Viridans ou S. gallolyticus, 2 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "Valva nativa: 4 semanas (2 com gentamicina, se sensível e não complicada). Prótese: 6 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "MIC de penicilina acima de 0,12: associar gentamicina, por 2 semanas ou mais conforme a MIC e a prótese."
    ],
    "revisado": true
   },
   {
    "id": "endocardite-profilaxia",
    "cenario": "Profilaxia de endocardite",
    "contexto": [
     "procedimento",
     "enfermaria"
    ],
    "etapa": "1 g, dose única",
    "via": "IV ou IM",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "30 a 60 minutos antes; se esquecida, até 2 horas depois. Alergia não grave à penicilina e sem via oral."
    ],
    "revisado": true
   },
   {
    "id": "pele",
    "cenario": "Pele e partes moles",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Conforme extensão e resposta; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "observacoes": [
     "Sítio cirúrgico ou necrosante, em geral em combinação."
    ],
    "revisado": true
   },
   {
    "id": "choque-toxico",
    "cenario": "Choque tóxico estreptocócico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias ou mais se bacteremia.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com clindamicina. Alternativa em alergia não grave à penicilina."
    ],
    "revisado": true
   },
   {
    "id": "pe-diabetico",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "observacoes": [
     "Sem risco de P. aeruginosa, em combinação."
    ],
    "revisado": true
   },
   {
    "id": "osteomielite",
    "cenario": "Osteomielite ou discite",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 6 semanas; menos se o osso afetado foi todo ressecado.",
    "observacoes": [
     "No empírico, em combinação."
    ],
    "revisado": true
   },
   {
    "id": "fratura-exposta",
    "cenario": "Fratura exposta tipo III, prevenção",
    "contexto": [
     "emergencia",
     "enfermaria",
     "cti"
    ],
    "etapa": "2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "72 horas após o trauma ou até 24 horas após fechar a ferida.",
    "observacoes": [
     "Em combinação, de preferência nas primeiras 6 horas."
    ],
    "revisado": true
   },
   {
    "id": "artrite",
    "cenario": "Artrite séptica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 semanas, sem osteomielite.",
    "observacoes": [
     "Gram-negativo, ou empírico no trauma sem risco de P. aeruginosa."
    ],
    "revisado": true
   },
   {
    "id": "protese-faecalis",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Enterococcus faecalis, 2 g a cada 12 a 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 a 12 semanas no total.",
    "observacoes": [
     "Com ampicilina, prótese mantida."
    ],
    "revisado": true
   },
   {
    "id": "protese-mssa",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "MSSA, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 6 meses no total.",
    "observacoes": [
     "Sem bacteremia. Com prótese residual, associar rifampicina após alguns dias."
    ],
    "revisado": true
   },
   {
    "id": "protese-outros",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Estreptococo, C. acnes ou gram-negativo, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 a 12 semanas no total.",
    "revisado": true
   },
   {
    "id": "dpoc",
    "cenario": "DPOC exacerbada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Internado, sem risco de P. aeruginosa."
    ],
    "revisado": true
   },
   {
    "id": "prostatite",
    "cenario": "Prostatite bacteriana aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "2 a 4 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "febre-tifoide",
    "cenario": "Febre tifoide grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 a 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Não usar se houver suspeita de cepa extensamente resistente."
    ],
    "revisado": true
   },
   {
    "id": "salmonela",
    "cenario": "Salmonela não tifoide, grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Sem bacteremia: 3 a 14 dias. Com bacteremia: 10 a 14 dias. HIV com CD4 < 200 ou foco extraintestinal: mais longo.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Reservar para doença grave ou alto risco de invasão."
    ],
    "revisado": true
   },
   {
    "id": "shigelose",
    "cenario": "Shigelose",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 dias; 5 a 10 se HIV; 14 ou mais se bacteremia.",
    "observacoes": [
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "gonorreia",
    "cenario": "Gonorreia não complicada",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "500 mg, dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "observacoes": [
     "Com 150 kg ou mais, a dose é 1 g.",
     "Tratar clamídia se não excluída."
    ],
    "revisado": true
   },
   {
    "id": "gonorreia-conjuntivite",
    "cenario": "Conjuntivite gonocócica",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "1 g, dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Tratar clamídia se não excluída."
    ],
    "revisado": true
   },
   {
    "id": "gonococo-disseminado",
    "cenario": "Infecção gonocócica disseminada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "7 dias ou mais no total; artrite purulenta, 7 a 14 ou mais.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "IV é a via preferida.",
     "Tratar clamídia se não excluída."
    ],
    "revisado": true
   },
   {
    "id": "dip-leve",
    "cenario": "Doença inflamatória pélvica",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "Leve a moderada, 500 mg dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "observacoes": [
     "Com 150 kg ou mais, a dose é 1 g.",
     "Com doxiciclina e metronidazol."
    ],
    "revisado": true
   },
   {
    "id": "dip-grave",
    "cenario": "Doença inflamatória pélvica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Grave, 1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Completar 14 dias com via oral após 24 a 48 h de melhora.",
    "observacoes": [
     "Inclui abscesso tubo-ovariano. Com doxiciclina e metronidazol.",
     "Alguns especialistas usam 2 g."
    ],
    "revisado": true
   },
   {
    "id": "epididimite-amb",
    "cenario": "Epididimite",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "Ambulatorial, 500 mg dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com 150 kg ou mais, a dose é 1 g.",
     "Com doxiciclina, ou levofloxacino se houver sexo anal insertivo."
    ],
    "revisado": true
   },
   {
    "id": "epididimite-int",
    "cenario": "Epididimite",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Internado, 1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias no total.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "violencia-sexual",
    "cenario": "Profilaxia após violência sexual",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "500 mg, dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com 150 kg ou mais, a dose é 1 g.",
     "Em esquema combinado."
    ],
    "revisado": true
   },
   {
    "id": "cancroide",
    "cenario": "Cancroide",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "250 mg, dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 250,
     "max": 250,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "sifilis-recente",
    "cenario": "Sífilis, alternativa à penicilina",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Recente, 1 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alergia não grave à penicilina, não gestante, com especialista."
    ],
    "revisado": true
   },
   {
    "id": "sifilis-tardia",
    "cenario": "Sífilis, alternativa à penicilina",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Tardia ou neurossífilis, 1 a 2 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Neurossífilis: só se dessensibilizar não for possível; alguns preferem 2 g."
    ],
    "revisado": true
   },
   {
    "id": "meningococo-profilaxia",
    "cenario": "Quimioprofilaxia de meningococo",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "250 mg, dose única",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 250,
     "max": 250,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "O quanto antes, de preferência em 24 h do caso índice."
    ],
    "revisado": true
   },
   {
    "id": "lyme-cardite",
    "cenario": "Doença de Lyme",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Cardite grave, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até resolver o BAV de alto grau e PR < 300 ms; 14 a 21 dias no total.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "lyme-neuro",
    "cenario": "Doença de Lyme",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Neurológica, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Aguda: 14 a 21 dias. Tardia: 14 a 28 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "lyme-artrite",
    "cenario": "Doença de Lyme",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Artrite recorrente após via oral, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias; até 28 se a inflamação persistir.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "mordedura-2g",
    "cenario": "Mordedura humana ou animal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com cobertura para anaeróbios. Alternativa: 1 g a cada 12 h."
    ],
    "revisado": true
   },
   {
    "id": "odontogenica",
    "cenario": "Infecção odontogênica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias no total.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com metronidazol e tratamento cirúrgico. Alternativa à penicilina."
    ],
    "revisado": true
   },
   {
    "id": "otite",
    "cenario": "Otite média aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV ou IM",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "3 dias.",
    "observacoes": [
     "Alergia não grave à penicilina."
    ],
    "revisado": true
   },
   {
    "id": "vibrio",
    "cenario": "Vibrio vulnificus, grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Cerca de 7 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação. Iniciar rápido reduz mortalidade."
    ],
    "revisado": true
   },
   {
    "id": "neurobrucelose",
    "cenario": "Neurobrucelose",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 6 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação."
    ],
    "revisado": true
   },
   {
    "id": "nocardiose",
    "cenario": "Nocardiose grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "2 g a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 meses a 1 ano ou mais.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa, em combinação. Sem acometimento do SNC, alguns usam a cada 24 h."
    ],
    "revisado": true
   },
   {
    "id": "actinomicose",
    "cenario": "Actinomicose grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 a 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "2 a 6 semanas, seguidas de via oral prolongada.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "rato-leve",
    "cenario": "Febre da mordedura do rato",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Não complicada, 1 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias; via oral após 5 a 7 se melhorar.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "rato-grave",
    "cenario": "Febre da mordedura do rato",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Invasiva, 2 g a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Conforme o foco; 4 semanas na endocardite.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Meningite: 2 g duas vezes ao dia."
    ],
    "revisado": true
   },
   {
    "id": "profilaxia-colorretal",
    "cenario": "Profilaxia cirúrgica colorretal",
    "contexto": [
     "procedimento"
    ],
    "etapa": "2 g, dose única",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "observacoes": [
     "Com metronidazol, até 60 minutos antes da incisão. Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "dp-intermitente",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Intermitente",
    "via": "IP (dialisato)",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "2 a 3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a via intraperitoneal à IV, salvo sepse.",
     "Permanência de 6 h ou mais."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "daptomicina",
  "nome": "Daptomicina",
  "classe": "Antimicrobianos: glicopeptídeos, lipopeptídeos e polimixinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "faixas",
   "medida": "ClCr",
   "faixas": [
    {
     "min": null,
     "max": 30,
     "acao": "dose",
     "intervalo_h": {
      "min": 48,
      "max": 48
     },
     "texto": "Mesma dose, a cada 48 h. Acima de 8 mg/kg há poucos dados: vigiar de perto."
    },
    {
     "min": 30,
     "max": null,
     "acao": "sem_ajuste"
    }
   ],
   "hdi": {
    "acao": "dose",
    "intervalo_h": {
     "min": 48,
     "max": 48
    },
    "texto": "Após a sessão nos dias de HD. Alternativa: dar após cada HD, com 50% a mais antes do intervalo de 72 h. Acima de 6 mg/kg, esse esquema não foi avaliado."
   },
   "dp": {
    "acao": "dose",
    "intervalo_h": {
     "min": 48,
     "max": 48
    },
    "texto": "Mesma dose, a cada 48 h. Acima de 8 mg/kg há poucos dados: vigiar de perto."
   },
   "crrt": {
    "acao": "dose",
    "dose": {
     "min": 6,
     "max": 6,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "texto": "Supõe efluente de 20 a 25 mL/kg/h. Considerar foco e vigiar CPK."
   }
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste."
  },
  "obesidade": {
   "texto": "IMC ≥ 30: peso ajustado.",
   "faixas": [
    {
     "imc_min": 30,
     "peso": "ajustado"
    }
   ]
  },
  "preparo": [
   "Reconstituir 350 mg com 7 mL ou 500 mg com 10 mL (50 mg/mL), sem agitar. O diluente do frasco depende da formulação (SF ou água para injeção): conferir a bula.",
   "Diluir em 50 mL de SF e correr em 30 minutos, ou injetar em 2 minutos."
  ],
  "diluente": {
   "texto": "SF 0,9%, 50 mL.",
   "aceitos": [
    "SF"
   ]
  },
  "alertas": [
   {
    "texto": "NÃO usar em pneumonia: o surfactante pulmonar inativa o fármaco."
   },
   {
    "texto": "Vigiar CPK e mialgia, mais em doses altas e obesidade."
   }
  ],
  "esquemas": [
   {
    "id": "ics-mrsa",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "MRSA, 8 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 8,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "14 dias ou mais da primeira hemocultura negativa se não complicada; mais em endocardite ou metástase.",
    "observacoes": [
     "Inclui a relacionada a cateter. Persistente, refratária ou sensibilidade reduzida: em combinação.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "ics-epidermidis",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "S. epidermidis resistente, 6 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 6,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias da primeira hemocultura negativa se não complicada; mais em endocardite ou metástase.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Alguns recomendam 8 a 10 mg/kg/dia.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "ics-vre",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "VRE, 10 a 12 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 12,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias da primeira hemocultura negativa se baixo risco; mais em endocardite ou metástase. Alguns usam 5 a 7 dias se a hemocultura negativar em 24 h.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Combinar sobretudo no crítico ou com MIC alta (3 a 4).",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "endocardite-nativa",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Estafilococo, valva nativa, 8 a 12 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 8,
     "max": 12,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 semanas.",
    "observacoes": [
     "MRSA, ou MSSA sem poder usar betalactâmico. Alguns usam em combinação.",
     "Não usar se houver pneumonia concomitante.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "endocardite-protese",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Estafilococo, prótese, 8 a 12 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 8,
     "max": 12,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 semanas.",
    "observacoes": [
     "Com betalactâmico ou fosfomicina IV, e rifampicina após negativar a hemocultura e 5 a 7 dias de tratamento.",
     "Não usar se houver pneumonia concomitante.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "endocardite-faecalis",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "E. faecalis, 10 a 12 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 12,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Se não tolerar betalactâmico ou isolado resistente à penicilina. Alguns usam em combinação.",
     "Não usar se houver pneumonia concomitante.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "endocardite-faecium",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "E. faecium resistente à vancomicina, 10 a 12 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 10,
     "max": 12,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com betalactâmico ou fosfomicina IV.",
     "Não usar se houver pneumonia concomitante.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "meningite",
    "cenario": "Meningite bacteriana",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo, inclui MRSA. Alternativa, em geral com rifampicina.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "shunt",
    "cenario": "Infecção de derivação liquórica",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo (em geral com rifampicina), C. acnes ou enterococo resistente. Em enterococo, alguns preferem 12 mg/kg.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "abscesso-cerebral",
    "cenario": "Abscesso cerebral ou epidural",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Intracraniano, 6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "6 a 8 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo, inclui MRSA. Alternativa, em geral com rifampicina.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "abscesso-espinhal",
    "cenario": "Abscesso cerebral ou epidural",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Epidural espinhal, 6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 8 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo, inclui MRSA. Alternativa, em geral com rifampicina.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "intraventricular",
    "cenario": "Infecção de derivação liquórica",
    "contexto": [
     "cti"
    ],
    "etapa": "Intraventricular, 2 a 5 mg por dia",
    "via": "Intraventricular",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 5,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Só sem conservante, com tratamento sistêmico. Para falha após retirar a derivação, ou se ela não pode ser retirada.",
     "Pela derivação, clampear por 15 a 60 minutos."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   },
   {
    "id": "pele",
    "cenario": "Pele e partes moles",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "4 a 6 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4,
     "max": 6,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "observacoes": [
     "Alternativa. Inclui erisipela, celulite e necrosante.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "pe-diabetico",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "4 a 6 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4,
     "max": 6,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "observacoes": [
     "MRSA. Alguns consideram 8 a 10 mg/kg/dia, sobretudo com osteomielite. No empírico, em combinação.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "osteomielite",
    "cenario": "Osteomielite ou discite",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 6 semanas; menos se o osso afetado foi todo ressecado.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo (alguns associam rifampicina se houver material) ou enterococo. Alternativa.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "protese-estafilo",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Estafilococo, 6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "2 a 6 semanas, conforme o manejo da prótese.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Com prótese mantida ou troca em um tempo: rifampicina e supressão oral depois.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "protese-enterococo",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Enterococo, 6 a 10 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 10,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 6 semanas.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Com prótese mantida ou troca em um tempo: supressão oral depois.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "artrite",
    "cenario": "Artrite séptica",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "6 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 6,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 semanas, sem osteomielite nem bacteremia.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "MRSA. Alternativa. Com bacteremia, pode ser preciso dose maior.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "pbe",
    "cenario": "Peritonite bacteriana espontânea",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "6 mg/kg a cada 24 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 6,
     "max": 6,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias, com resolução de febre e dor.",
    "observacoes": [
     "Crítico ou risco de multirresistência (ex.: VRE). No empírico, em combinação.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 10 mg/kg/dia; até 12 em infecção grave (ex.: VRE)."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "dp-intermitente",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Intermitente, 300 mg a cada 24 h",
    "via": "IP (dialisato)",
    "tipo": "intermitente",
    "dose": {
     "min": 300,
     "max": 300,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "2 a 3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Preferir a via intraperitoneal à IV, salvo sepse.",
     "Permanência de 6 h ou mais."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   },
   {
    "id": "dp-continua",
    "cenario": "Peritonite na diálise peritoneal",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Contínua, em todas as trocas",
    "via": "IP (dialisato)",
    "tipo": "bolus",
    "dose_texto": "Ataque de 100 mg por litro de dialisato na primeira troca; depois 20 mg por litro em cada troca",
    "duracao": "2 a 3 semanas ou mais. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Preferir a via intraperitoneal à IV, salvo sepse."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "Dose já definida para paciente em diálise peritoneal."
    },
    "revisado": true
   },
   {
    "id": "selo-cateter",
    "cenario": "Selo de cateter (lock)",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Solução final",
    "via": "Selo no cateter",
    "tipo": "bolus",
    "dose_texto": "1 a 5 mg/mL na solução do selo",
    "duracao": "A mesma do antibiótico sistêmico.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Só com antibiótico sistêmico e germe sensível, se o cateter não puder ser retirado. Não salvar cateter em S. aureus.",
     "2 a 5 mL por lúmen, por até 72 h; aspirar antes do uso. Pode associar heparina."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "polimixina-b",
  "nome": "Polimixina B",
  "classe": "Antimicrobianos: glicopeptídeos, lipopeptídeos e polimixinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste em qualquer grau, HD, peritoneal ou CRRT. A bula orienta reduzir, mas a fonte alerta para subdose e falha. Em HD, dar uma das doses do dia após a sessão."
  },
  "hepatico": {
   "situacao": "nao_consta"
  },
  "obesidade": {
   "texto": "IMC normal: peso real. Obesidade mórbida: considerar peso ajustado (poucos dados). O cálculo usa o peso real."
  },
  "preparo": [
   "Dissolver cada 500.000 UI em 300 a 500 mL de SG 5%; correr em 1 hora."
  ],
  "diluente": {
   "texto": "SG 5%, 300 a 500 mL para cada 500.000 UI.",
   "aceitos": [
    "SG"
   ]
  },
  "aviso": {
   "texto": "Dose em UI: 10.000 UI = 1 mg."
  },
  "alertas": [
   {
    "texto": "Nefrotoxicidade: vigiar função renal e diurese. Evitar outros nefrotóxicos ou neurotóxicos."
   },
   {
    "texto": "Pode causar bloqueio neuromuscular com paralisia respiratória e parestesias."
   }
  ],
  "esquemas": [
   {
    "id": "ataque",
    "cenario": "Gram-negativo extensamente resistente",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Ataque",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 20000,
     "max": 25000,
     "unidade": "UI/kg"
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "observacoes": [
     "Ex.: Acinetobacter ou P. aeruginosa de difícil tratamento, sem outra opção. Em geral em combinação.",
     "Em ITU, a fonte prefere colistimetato.",
     "A fonte não recomenda teto, mas há poucos dados de segurança acima de 2.000.000 UI por infusão."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "manutencao",
    "cenario": "Gram-negativo extensamente resistente",
    "contexto": [
     "cti",
     "enfermaria"
    ],
    "etapa": "Manutenção, a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 12500,
     "max": 15000,
     "unidade": "UI/kg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 60,
     "max": 60
    },
    "duracao": "Conforme foco, extensão e resposta.",
    "observacoes": [
     "Ex.: Acinetobacter ou P. aeruginosa de difícil tratamento, sem outra opção. Em geral em combinação.",
     "Em ITU, a fonte prefere colistimetato.",
     "A fonte não recomenda teto, mas há poucos dados de segurança acima de 2.000.000 UI por infusão."
    ],
    "revisado": true,
    "peso": "real"
   },
   {
    "id": "inalatoria",
    "cenario": "Pneumonia hospitalar ou associada à ventilação, adjuvante",
    "contexto": [
     "cti"
    ],
    "etapa": "Nebulização, 500.000 UI a cada 12 h",
    "via": "Inalatória",
    "tipo": "intermitente",
    "dose": {
     "min": 500000,
     "max": 500000,
     "unidade": "UI"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com antibiótico sistêmico. Alguns preferem colistimetato inalatório.",
     "Beta-2 agonista inalatório cerca de 20 minutos antes."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   },
   {
    "id": "intratecal",
    "cenario": "Meningite ou ventriculite, adjuvante",
    "contexto": [
     "cti"
    ],
    "etapa": "50.000 UI a cada 24 h",
    "via": "Intratecal ou intraventricular",
    "tipo": "intermitente",
    "dose": {
     "min": 50000,
     "max": 50000,
     "unidade": "UI"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "observacoes": [
     "Só formulação sem conservante, com tratamento sistêmico. A fonte prefere colistimetato.",
     "Para casos refratários ou com dispositivo que não pode ser retirado.",
     "Dissolver 500.000 UI em 10 mL de SF sem conservante (50.000 UI/mL). Pela derivação, clampear por 15 a 60 minutos."
    ],
    "renal": {
     "situacao": "texto",
     "texto": "Via local: a fonte não traz ajuste renal."
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "linezolida",
  "nome": "Linezolida",
  "classe": "Antimicrobianos: macrolídeos, lincosamidas, oxazolidinonas e tetraciclinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste, inclusive em HD, peritoneal e CRRT. Em HD, dar uma das doses do dia após a sessão. ClCr < 30, estável e curso previsto > 10 dias: alguns reduzem para 300 mg a cada 12 h após 72 h, com nível sérico, pelo risco de plaquetopenia. Depuração renal aumentada (ClCr urinário medido ≥ 130): 450 mg IV a cada 8 h."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A e B: sem ajuste. C: dados limitados sugerem 600 mg/dia, em 1 ou 2 tomadas, com nível sérico se disponível."
  },
  "obesidade": {
   "texto": "IMC ≥ 30: sem ajuste só pelo peso. Com TFGe CKD-EPI de 60 a 129 e MIC ≤ 1, considerar 600 mg uma vez e depois 450 mg a cada 8 h. Sem nível sérico, evitar 600 mg a cada 8 h ou mais."
  },
  "preparo": [
   "Lavar o acesso com SF, SG 5% ou Ringer lactato antes e depois."
  ],
  "alertas": [
   {
    "texto": "Contraindicada com IMAO ou até 2 semanas após."
   },
   {
    "texto": "ISRS, tricíclico ou buspirona: contraindicação de bula, mas a fonte cita risco baixo de síndrome serotoninérgica e admite o uso quando necessário, com vigilância."
   },
   {
    "texto": "Bula canadense: com adrenérgicos ou dopaminérgicos (ex.: noradrenalina, dobutamina), só com vigilância da pressão."
   }
  ],
  "esquemas": [
   {
    "id": "ics-vre",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Enterococo resistente a ampicilina ou vancomicina, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "7 a 14 dias da primeira hemocultura negativa se baixo risco; mais em endocardite ou metástase. Alguns usam 5 a 7 dias se a hemocultura negativar em 24 h.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Empírico ou dirigido."
    ],
    "revisado": true
   },
   {
    "id": "ics-mrsa",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "MRSA, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "14 dias ou mais da primeira hemocultura negativa se não complicada; mais em endocardite ou metástase.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Não usar como empírico."
    ],
    "revisado": true
   },
   {
    "id": "pneumonia",
    "cenario": "Pneumonia por MRSA",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "Mínimo de 7 dias em MRSA, com estabilidade clínica antes de parar.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Empírico (em combinação) ou dirigido."
    ],
    "revisado": true
   },
   {
    "id": "pele",
    "cenario": "Pele e partes moles",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 a 14 dias; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Alternativa para gram-positivo resistente. No empírico, em combinação."
    ],
    "revisado": true
   },
   {
    "id": "choque-toxico-estrepto",
    "cenario": "Choque tóxico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Estreptocócico, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "Até estabilidade por 48 a 72 h; depois, monoterapia antiestreptocócica.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Para suprimir toxina quando o isolado é resistente à clindamicina. Em combinação."
    ],
    "revisado": true
   },
   {
    "id": "choque-toxico-aureus",
    "cenario": "Choque tóxico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "S. aureus, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "Até estabilidade por 48 a 72 h, depois monoterapia. Se seguir só com linezolida: 10 a 14 dias sem bacteremia.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Inclui MRSA e supressão de toxina. Em combinação."
    ],
    "revisado": true
   },
   {
    "id": "meningite",
    "cenario": "Meningite bacteriana",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 120
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Dirigido: enterococo resistente, estafilococo (inclui MRSA) ou C. acnes. Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "shunt",
    "cenario": "Infecção de derivação liquórica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "10 a 14 dias.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo ou C. acnes. Alternativa. Em estafilococo, em geral com rifampicina."
    ],
    "revisado": true
   },
   {
    "id": "abscesso-cerebral",
    "cenario": "Abscesso cerebral ou epidural",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Intracraniano, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "6 a 8 semanas.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "MRSA. Alternativa. No empírico, em combinação.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "abscesso-espinhal",
    "cenario": "Abscesso cerebral ou epidural",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Epidural espinhal, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "4 a 8 semanas.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "MRSA. Alternativa. No empírico, em combinação.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "endocardite-enterococo",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Enterococo multirresistente, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "Mais de 6 semanas.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Poucos dados; alguns preferem outro agente.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "endocardite-aureus-vo",
    "cenario": "Endocardite, tratamento",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "S. aureus, sequência oral, 600 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "6 semanas no total, contando a fase IV.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Só MRSA, ou MSSA com alergia à penicilina. Não é primeira linha; com rifampicina.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "osteomielite",
    "cenario": "Osteomielite ou discite",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "Em geral 6 semanas; menos se o osso afetado foi todo ressecado.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estafilococo (inclui MRSA) ou enterococo. Alternativa.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "protese-enterococo",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Enterococo, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "6 a 12 semanas no total.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "protese-estafilo",
    "cenario": "Infecção de prótese articular",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Estafilococo, 600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "3 a 6 meses no total.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Com prótese residual, associar rifampicina após alguns dias.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "artrite",
    "cenario": "Artrite séptica",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "3 a 4 semanas, sem osteomielite nem bacteremia.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "MRSA. Alternativa.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "pe-diabetico",
    "cenario": "Pé diabético",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "MRSA. No empírico, em combinação."
    ],
    "revisado": true
   },
   {
    "id": "itu",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Alternativa, reservada a gram-positivo resistente (ex.: VRE)."
    ],
    "revisado": true
   },
   {
    "id": "fibrose-cistica",
    "cenario": "Exacerbação de fibrose cística",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "10 a 14 dias.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Moderada a grave, MRSA."
    ],
    "revisado": true
   },
   {
    "id": "nocardiose",
    "cenario": "Nocardiose",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "600 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "6 meses a 1 ano ou mais.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa, em combinação, com teste de sensibilidade.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "micobacteria",
    "cenario": "Micobactéria não tuberculosa de crescimento rápido",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "600 mg uma ou duas vezes ao dia",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 24
    },
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação, com especialista. Alguns preferem uma vez ao dia para reduzir toxicidade.",
     "Acima de 2 semanas, risco hematológico; acima de 4 semanas, neurológico."
    ],
    "revisado": true
   },
   {
    "id": "tb-resistente",
    "cenario": "Tuberculose resistente",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "600 mg a cada 24 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 600,
     "max": 600,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "26 semanas, individualizar.",
    "administracao": [
     "IV: correr em 30 a 120 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação, com tratamento observado. Em alguns esquemas ou se toxicidade: 300 mg/dia, ou 600 mg 3 a 4 vezes por semana.",
     "Abaixo de 50 kg, já se sugeriu iniciar com 450 mg/dia."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "metronidazol",
  "nome": "Metronidazol",
  "classe": "Antimicrobianos: outros antibacterianos",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste, inclusive em peritoneal e CRRT; vigiar acúmulo de metabólitos se ClCr < 30, sobretudo em curso longo. ClCr < 10 e infecção não grave, exceto C. difficile: 500 mg a cada 12 h pode bastar. HD: habitual de 500 mg a cada 8 a 12 h, após a sessão; doses maiores conforme a indicação."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A e B: sem ajuste. C, com injetável ou comprimido: se o habitual é a cada 6 a 8 h, manter a dose e passar para cada 12 h; se já é a cada 12 h, manter. Suspensão oral: reduzir 50%. Dose única: sem ajuste."
  },
  "alertas": [
   {
    "texto": "Uso prolongado ou dose acumulada alta: risco de neuropatia e encefalopatia, maior na cirrose."
   },
   {
    "texto": "Contraindicado com dissulfiram nas últimas 2 semanas e na síndrome de Cockayne. A bula também contraindica álcool e propilenoglicol até 3 dias após."
   }
  ],
  "esquemas": [
   {
    "id": "abdominal",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 8 a 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Em combinação com outros agentes.",
     "Pode ser dispensável na infecção biliar não complicada leve a moderada."
    ],
    "revisado": true
   },
   {
    "id": "cdiff-fulminante",
    "cenario": "Infecção por C. difficile",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Fulminante, 500 mg a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "10 dias; até 14 se melhora sem resolução.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Íleo, megacólon, hipotensão ou choque. Com vancomicina oral, retal ou ambas."
    ],
    "revisado": true
   },
   {
    "id": "cdiff-leve",
    "cenario": "Infecção por C. difficile",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Não grave, primeiro episódio, 500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "10 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Só se não puder receber vancomicina oral ou fidaxomicina. Evitar em frágil, ≥ 65 anos ou doença inflamatória intestinal."
    ],
    "revisado": true
   },
   {
    "id": "abscesso-cerebral",
    "cenario": "Abscesso cerebral ou epidural",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "7,5 mg/kg a cada 6 a 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 7.5,
     "max": 7.5,
     "unidade": "mg/kg"
    },
    "intervalo_h": {
     "min": 6,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "6 a 8 semanas.",
    "observacoes": [
     "Em combinação com outros agentes.",
     "Pode passar para VO na mesma dose."
    ],
    "revisado": true,
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "limites": [
     {
      "tipo": "por_dia",
      "valor": 4,
      "unidade": "g/dia"
     }
    ]
   },
   {
    "id": "necrosante",
    "cenario": "Pele e partes moles",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Necrosante, 500 mg a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "Até não precisar de desbridar, com melhora e afebril por 48 a 72 h.",
    "observacoes": [
     "Alternativa. Em combinação com outros agentes."
    ],
    "revisado": true
   },
   {
    "id": "sitio-cirurgico",
    "cenario": "Pele e partes moles",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Sítio cirúrgico com risco de anaeróbio, 500 mg a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "duracao": "Conforme gravidade, desbridamento e resposta.",
    "observacoes": [
     "Ex.: trato intestinal ou geniturinário, axila, períneo. Em combinação com outros agentes."
    ],
    "revisado": true
   },
   {
    "id": "aspiracao",
    "cenario": "Pneumonia aspirativa",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "7 dias.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Comunitária, internado, não grave. Alternativa, com betalactâmico."
    ],
    "revisado": true
   },
   {
    "id": "tetano",
    "cenario": "Tétano",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 6 a 8 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 6,
     "max": 8
    },
    "duracao": "7 a 10 dias.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com o tratamento de suporte."
    ],
    "revisado": true
   },
   {
    "id": "pe-diabetico",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 8 a 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Em combinação com outros agentes."
    ],
    "revisado": true
   },
   {
    "id": "mordedura",
    "cenario": "Mordedura humana ou animal",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "Profilaxia: 3 a 5 dias. Tratamento: 5 a 14 dias.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Em combinação com outros agentes."
    ],
    "revisado": true
   },
   {
    "id": "dip",
    "cenario": "Doença inflamatória pélvica",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "14 dias.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Em combinação com outros agentes."
    ],
    "revisado": true
   },
   {
    "id": "profilaxia-iv",
    "cenario": "Profilaxia cirúrgica",
    "contexto": [
     "procedimento"
    ],
    "etapa": "IV, 500 mg dose única",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 60
    },
    "observacoes": [
     "Até 60 minutos antes da incisão, com outro antibiótico. Procedimentos digestivos, urológicos ou de cabeça e pescoço selecionados."
    ],
    "revisado": true
   },
   {
    "id": "profilaxia-colorretal-vo",
    "cenario": "Profilaxia cirúrgica",
    "contexto": [
     "procedimento"
    ],
    "etapa": "Colorretal, preparo oral",
    "via": "VO",
    "tipo": "bolus",
    "dose_texto": "500 mg ou 1 g por dose, 3 doses ao longo de 7 a 10 h",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com outros antibióticos orais, após o preparo mecânico, na véspera. Seguir com a profilaxia IV. Conferir o protocolo local."
    ],
    "revisado": true
   },
   {
    "id": "esvaziamento-uterino",
    "cenario": "Profilaxia cirúrgica",
    "contexto": [
     "procedimento"
    ],
    "etapa": "Aspiração uterina, 500 mg dose única",
    "via": "VO",
    "tipo": "bolus",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "1 hora antes. Alternativa; o melhor esquema não está definido."
    ],
    "revisado": true
   },
   {
    "id": "odonto-piogenica",
    "cenario": "Infecção odontogênica",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Piogênica de partes moles, 500 mg a cada 8 a 12 h",
    "via": "IV ou VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "7 a 14 dias.",
    "administracao": [
     "IV: correr em 30 a 60 minutos."
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa. Em combinação e com tratamento cirúrgico."
    ],
    "revisado": true
   },
   {
    "id": "odonto-periodontite",
    "cenario": "Infecção odontogênica",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Periodontite grave, 500 mg a cada 8 a 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "7 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com amoxicilina ou penicilina V e desbridamento."
    ],
    "revisado": true
   },
   {
    "id": "odonto-gengivite",
    "cenario": "Infecção odontogênica",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Gengivite aguda, 500 mg a cada 8 a 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "5 a 7 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Só se progressão rápida, dor intensa ou imunossupressão. Com amoxicilina ou penicilina V."
    ],
    "revisado": true
   },
   {
    "id": "amebiase",
    "cenario": "Amebíase",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 a 750 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 750,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "7 a 10 dias, seguidos de agente intraluminal.",
    "observacoes": [
     "Disenteria aguda ou abscesso hepático."
    ],
    "revisado": true
   },
   {
    "id": "giardiase-250",
    "cenario": "Giardíase",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "250 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 250,
     "max": 250,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 a 7 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "giardiase-500",
    "cenario": "Giardíase",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 a 7 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "balantidiase",
    "cenario": "Balantidíase",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 a 750 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 750,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "dientamoeba",
    "cenario": "Dientamoeba fragilis",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 a 750 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 750,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "10 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "hp-bismuto",
    "cenario": "Erradicação de H. pylori",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Quádrupla com bismuto, 500 mg a cada 6 a 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 6,
     "max": 8
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferido. Com bismuto, tetraciclina e IBP."
    ],
    "revisado": true
   },
   {
    "id": "hp-claritro",
    "cenario": "Erradicação de H. pylori",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Tripla com claritromicina, 500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Resgate, só com sensibilidade comprovada à claritromicina."
    ],
    "revisado": true
   },
   {
    "id": "hp-levo",
    "cenario": "Erradicação de H. pylori",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Tripla com levofloxacino, 500 mg a cada 8 a 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Último recurso, só com sensibilidade comprovada ao levofloxacino. Com IBP."
    ],
    "revisado": true
   },
   {
    "id": "vaginose",
    "cenario": "Vaginose bacteriana",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "7 dias.",
    "observacoes": [
     "Recorrente: mesma dose, com ácido bórico e depois supressão tópica."
    ],
    "revisado": true
   },
   {
    "id": "vaginose-gestante",
    "cenario": "Vaginose bacteriana",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Gestante, alternativa, 250 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 250,
     "max": 250,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "7 dias.",
    "revisado": true
   },
   {
    "id": "vaginose-parceiro",
    "cenario": "Vaginose bacteriana",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Parceiro, 400 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 400,
     "max": 400,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "7 dias.",
    "observacoes": [
     "Com clindamicina tópica, para prevenir recorrência."
    ],
    "revisado": true
   },
   {
    "id": "trico-mulher",
    "cenario": "Tricomoníase",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Mulher, 500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "7 dias.",
    "observacoes": [
     "Dose única de 2 g é menos eficaz; opção se não for aderir."
    ],
    "revisado": true
   },
   {
    "id": "trico-homem",
    "cenario": "Tricomoníase",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Homem, 2 g dose única",
    "via": "VO",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "observacoes": [
     "Alguns sugerem o mesmo esquema da mulher."
    ],
    "revisado": true
   },
   {
    "id": "trico-refrataria",
    "cenario": "Tricomoníase",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Refratária, 2 g a cada 24 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "7 dias.",
    "observacoes": [
     "Após falha de dose única, 500 mg a cada 12 h por 7 dias pode bastar."
    ],
    "revisado": true
   },
   {
    "id": "violencia-sexual",
    "cenario": "Profilaxia após violência sexual",
    "contexto": [
     "emergencia",
     "enfermaria"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "7 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação com outros agentes."
    ],
    "revisado": true
   },
   {
    "id": "bolsite-inicial",
    "cenario": "Bolsite aguda",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Inicial, 500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa."
    ],
    "revisado": true
   },
   {
    "id": "bolsite-refrataria",
    "cenario": "Bolsite aguda",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Refratária, 500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "28 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com ciprofloxacino."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "amoxicilina",
  "nome": "Amoxicilina",
  "classe": "Antimicrobianos: penicilinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "texto",
   "texto": "Depende da posologia habitual. 250 a 500 mg 8/8 h: TFG 10 a 30, 250 a 500 mg 12/12 h; < 10 ou HD, a cada 12 a 24 h; peritoneal, 12/12 h. 875 mg a 1 g 12/12 h: TFG 10 a 30 ou peritoneal, 500 mg 12/12 h; < 10 ou HD, 500 mg a cada 12 a 24 h. 1 g 8/8 h: TFG 10 a 30, 1 g 12/12 h; < 10, HD ou peritoneal, 500 mg 12/12 h. TFG ≥ 30: sem ajuste. CRRT: não consta."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste."
  },
  "alertas": [
   {
    "texto": "Contraindicada em hipersensibilidade grave a amoxicilina ou a outro betalactâmico (anafilaxia, Stevens-Johnson)."
   },
   {
    "texto": "Evitar na mononucleose infecciosa: alta frequência de exantema."
   },
   {
    "texto": "Por sonda enteral, preferir a suspensão, diluída em volume igual ou maior de água purificada. Pausar a dieta e lavar a sonda antes e depois."
   }
  ],
  "esquemas": [
   {
    "id": "pac",
    "cenario": "Pneumonia adquirida na comunidade",
    "contexto": [
     "enfermaria",
     "emergencia",
     "cti"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "3 a 4 dias se não grave; mínimo de 5 dias se grave. Suspender só com estabilidade clínica.",
    "observacoes": [
     "Empírico em paciente ambulatorial sem comorbidades nem risco de resistência, ou descalonamento oral após via parenteral.",
     "No empírico inicial, alguns especialistas associam cobertura para atípicos."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "bronquiectasia-500",
    "cenario": "Bronquiectasia, exacerbação",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "Até 14 dias.",
    "observacoes": [
     "Sem H. influenzae produtor de betalactamase nem Pseudomonas aeruginosa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "bronquiectasia-1g",
    "cenario": "Bronquiectasia, exacerbação",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "Até 14 dias.",
    "observacoes": [
     "Sem H. influenzae produtor de betalactamase nem Pseudomonas aeruginosa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "bronquiectasia-profilaxia",
    "cenario": "Bronquiectasia, prevenção de exacerbação",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "observacoes": [
     "Reservar para 3 ou mais exacerbações por ano, sem colonização por Pseudomonas e sem indicação de macrolídeo prolongado. Dose por opinião de especialistas."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "sinusite-500",
    "cenario": "Rinossinusite bacteriana aguda",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 a 7 dias.",
    "observacoes": [
     "Infecção não grave, sem fatores de risco para pneumococo resistente. Em caso não complicado, observar sem antibiótico é adequado para a maioria."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "sinusite-875",
    "cenario": "Rinossinusite bacteriana aguda",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "875 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 875,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 a 7 dias.",
    "observacoes": [
     "Infecção não grave, sem fatores de risco para pneumococo resistente. Em caso não complicado, observar sem antibiótico é adequado para a maioria."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "otite-500",
    "cenario": "Otite média aguda",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 a 7 dias se leve a moderada; 10 dias se grave.",
    "observacoes": [
     "Alternativa: alguns especialistas preferem amoxicilina-clavulanato, pela frequência de germes produtores de betalactamase."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "otite-875",
    "cenario": "Otite média aguda",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "875 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 875,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 a 7 dias se leve a moderada; 10 dias se grave.",
    "observacoes": [
     "Alternativa: alguns especialistas preferem amoxicilina-clavulanato, pela frequência de germes produtores de betalactamase."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "otite-1g",
    "cenario": "Otite média aguda",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 8 h, alto risco",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 a 7 dias se leve a moderada; 10 dias se grave.",
    "observacoes": [
     "Opção de alguns especialistas em alto risco de infecção grave ou pneumococo resistente."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "faringite-500",
    "cenario": "Faringite estreptocócica (grupo A)",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "10 dias.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "faringite-1g",
    "cenario": "Faringite estreptocócica (grupo A)",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "1 g a cada 24 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 24,
     "max": 24
    },
    "duracao": "10 dias.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "erisipela-500",
    "cenario": "Erisipela leve ou descalonamento oral",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 dias no total, até 14 se resposta lenta, infecção grave ou imunossupressão.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "erisipela-875",
    "cenario": "Erisipela leve ou descalonamento oral",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "875 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 875,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 dias no total, até 14 se resposta lenta, infecção grave ou imunossupressão.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "celulite-supressao",
    "cenario": "Celulite recorrente, supressão prolongada",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "observacoes": [
     "Após terminar o tratamento, em celulite recorrente por provável estreptococo beta-hemolítico no mesmo local."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "erisipeloide",
    "cenario": "Erisipeloide (Erysipelothrix)",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 a 10 dias.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "cistite-500",
    "cenario": "Cistite por Enterococcus",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 dias; 5 a 7 dias na gestação.",
    "observacoes": [
     "Não recomendada como empírico em ITU: menor eficácia e muita resistência."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "cistite-875",
    "cenario": "Cistite por Enterococcus",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "875 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 875,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 dias; 5 a 7 dias na gestação.",
    "observacoes": [
     "Não recomendada como empírico em ITU: menor eficácia e muita resistência."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "bacteriuria-500",
    "cenario": "Bacteriúria assintomática na gestação",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 a 7 dias.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "bacteriuria-875",
    "cenario": "Bacteriúria assintomática na gestação",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "875 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 875,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 a 7 dias.",
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "osteomielite",
    "cenario": "Osteomielite ou discite, após via IV",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "875 mg a 1 g a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 1000,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "Em geral 6 semanas; menos se todo o osso afetado foi ressecado.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Ajuste renal: usada a coluna de 1 g a cada 8 h."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "protese",
    "cenario": "Infecção de prótese articular, supressão crônica",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "Individualizar.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Estreptococo beta-hemolítico, Enterococcus sensível à penicilina ou Cutibacterium, após tratamento IV."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "peritonite-dp",
    "cenario": "Peritonite na diálise peritoneal (Enterococcus)",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "3 semanas. Sem melhora após 5 dias: retirar o cateter e tratar por 14 dias após a retirada.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Enterococcus sensível à ampicilina; alguns especialistas preferem outros antibióticos por via intraperitoneal."
    ],
    "renal": {
     "situacao": "sem_ajuste",
     "texto": "A dose já é para paciente em diálise peritoneal: não reduzir mais."
    },
    "revisado": true
   },
   {
    "id": "endocardite-profilaxia",
    "cenario": "Profilaxia de endocardite (procedimento dentário)",
    "contexto": [
     "procedimento",
     "enfermaria"
    ],
    "etapa": "Dose única",
    "via": "VO",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 2,
     "unidade": "g"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "30 a 60 minutos antes; se esquecida, até 2 horas depois. Só em cardiopatia de maior risco com procedimento de risco para bacteremia."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "hpylori-triplo",
    "cenario": "Helicobacter pylori",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Esquemas triplos",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 12
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Sempre em esquema combinado, com supressão ácida. Os esquemas com claritromicina ou levofloxacino exigem sensibilidade documentada.",
     "Com claritromicina, levofloxacino ou rifabutina, conforme o esquema.",
     "Ajuste renal: consultar a tabela conforme o intervalo escolhido."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "hpylori-duplo",
    "cenario": "Helicobacter pylori",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Dupla em alta dose, resgate",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Só quando a quádrupla com bismuto otimizada não é opção e não há teste de sensibilidade."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "lyme-eritema",
    "cenario": "Doença de Lyme",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Eritema migratório",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "lyme-cardite",
    "cenario": "Doença de Lyme",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Cardite leve ou descalonamento",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "14 a 21 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "BAV de 1º grau com PR abaixo de 300 ms, ou após parenteral quando o PR ficar abaixo de 300 ms."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "lyme-artrite",
    "cenario": "Doença de Lyme",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "Artrite sem acometimento neurológico",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "28 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "actinomicose-500",
    "cenario": "Actinomicose",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 6 a 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 6,
     "max": 8
    },
    "duracao": "2 a 6 meses se leve; 6 a 12 meses se grave ou extensa.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Infecção leve ou descalonamento após via parenteral. Relatos de caso usaram 4 a 6 g/dia.",
     "Ajuste renal: usada a coluna de 250 a 500 mg a cada 8 h."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "actinomicose-1g",
    "cenario": "Actinomicose",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "1 g a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "2 a 6 meses se leve; 6 a 12 meses se grave ou extensa.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Infecção leve ou descalonamento após via parenteral. Relatos de caso usaram 4 a 6 g/dia."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "antraz-ppe",
    "cenario": "Antraz (cepa sensível à penicilina)",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Profilaxia pós-exposição inalatória",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "42 a 60 dias sem vacina prévia; varia com vacina e imunidade.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Acionar a vigilância em saúde. Vacinar os expostos."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "antraz-cutaneo",
    "cenario": "Antraz (cepa sensível à penicilina)",
    "contexto": [
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Cutâneo, sem meningite",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 1,
     "max": 1,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "7 a 10 dias se adquirido naturalmente; 42 a 60 dias no total após aerossol.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 1,
        "max": 1,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "clamidia",
    "cenario": "Clamídia cervical na gestação",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "7 dias, com teste de cura após 4 semanas ou mais.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa quando não se pode usar os preferidos."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "rpmo-250",
    "cenario": "Ruptura prematura de membranas pré-termo",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "250 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 250,
     "max": 250,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 dias, após ampicilina IV inicial.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Menos de 34 semanas, em esquema com azitromicina ou eritromicina."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "rpmo-500",
    "cenario": "Ruptura prematura de membranas pré-termo",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "5 dias, após ampicilina IV inicial.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Menos de 34 semanas, em esquema com azitromicina ou eritromicina."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "rpmo-875",
    "cenario": "Ruptura prematura de membranas pré-termo",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "875 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 875,
     "max": 875,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "5 dias, após ampicilina IV inicial.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Menos de 34 semanas, em esquema com azitromicina ou eritromicina."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 500,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 500,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "periodontite",
    "cenario": "Periodontite grave associada a placa",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 8 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "duracao": "14 dias ou até resolução, o que for maior.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Com metronidazol e desbridamento periodontal."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 10,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 24
       }
      },
      {
       "min": 10,
       "max": 30,
       "acao": "dose",
       "dose": {
        "min": 250,
        "max": 500,
        "unidade": "mg"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 30,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 24
      },
      "texto": "Se usar a cada 24 h, dar após a diálise ou dose extra depois dela."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 250,
       "max": 500,
       "unidade": "mg"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     }
    },
    "revisado": true
   },
   {
    "id": "pneumococo-profilaxia",
    "cenario": "Profilaxia de pneumococo em alto risco",
    "contexto": [
     "enfermaria"
    ],
    "etapa": "500 mg a cada 12 h",
    "via": "VO",
    "tipo": "intermitente",
    "dose": {
     "min": 500,
     "max": 500,
     "unidade": "mg"
    },
    "intervalo_h": {
     "min": 12,
     "max": 12
    },
    "duracao": "Individualizar.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Asplenia, doença falciforme ou transplante alogênico com DECH crônica ou hipogamaglobulinemia. Dose mal definida: há quem use 250 mg a cada 12 ou 24 h."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "TFGe",
     "faixas": [
      {
       "min": null,
       "max": 30,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "piperacilina-tazobactam",
  "nome": "Piperacilina-tazobactam",
  "classe": "Antimicrobianos: penicilinas",
  "fontes": [],
  "diluicoes": [],
  "renal": {
   "situacao": "texto",
   "texto": "Em 30 min. 3,375 g 6/6 h: ClCr 20 a 40, 2,25 g 6/6 h; < 20, 2,25 g 8/8 h. 4,5 g 6/6 h: ClCr 20 a 40, 4,5 g 8/8 h ou 3,375 g 6/6 h; < 20, 4,5 g 12/12 h ou 2,25 g 6/6 h. HD e peritoneal: 4,5 g 12/12 h ou 2,25 g 8/8 h. CRRT: 4,5 g 8/8 h, ou ataque de 4,5 g e 2,25 g 6/6 h. Estendida: tabela própria em cada esquema."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A a C: sem ajuste."
  },
  "obesidade": {
   "texto": "IMC ≥ 30: 4,5 g a cada 6 h. Estendida em 3 h se infecção com risco de vida e MIC de 16, sítio de difícil penetração ou IMC ≥ 50."
  },
  "aviso": {
   "texto": "Dose em gramas de piperacilina + tazobactam somados. Frascos de 3,375 g são dos EUA: confira se o seu serviço tem."
  },
  "preparo": [
   "Reconstituir 2,25 g em 10 mL, 3,375 g em 15 mL ou 4,5 g em 20 mL e diluir em SF 0,9% ou SG 5% até 50 a 150 mL."
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%, volume final de 50 a 150 mL.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "alertas": [
   {
    "texto": "Contraindicada em hipersensibilidade a penicilinas, cefalosporinas ou inibidores de betalactamase."
   },
   {
    "texto": "Pode inativar aminoglicosídeos in vitro, mais gentamicina e tobramicina que amicacina. Na disfunção renal, separar os horários e dosar o nível."
   }
  ],
  "esquemas": [
   {
    "id": "estendida-ataque",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Ataque opcional",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 3.375,
     "max": 4.5,
     "unidade": "g"
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Quando for preciso atingir nível rápido, como na sepse."
    ],
    "revisado": true
   },
   {
    "id": "estendida-456",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Estendida, 4,5 g a cada 6 h em 3 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 180,
     "max": 180
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferida em doença grave, MIC de 16 mg/L ou TFG acima de 100.",
     "Depuração renal aumentada (ClCr urinário medido ≥ 130): 130 a 170, este esquema; ≥ 170, contínua com ataque de 4,5 g e 22,5 g em 24 h."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "crrt": {
      "acao": "texto",
      "texto": "A fonte não traz infusão estendida em CRRT; usar o esquema em 30 minutos."
     }
    },
    "revisado": true
   },
   {
    "id": "estendida-458",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Estendida, 4,5 g a cada 8 h em 4 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 240,
     "max": 240
    },
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "sem_ajuste"
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "crrt": {
      "acao": "texto",
      "texto": "A fonte não traz infusão estendida em CRRT; usar o esquema em 30 minutos."
     }
    },
    "revisado": true
   },
   {
    "id": "estendida-3375",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Estendida, 3,375 g a cada 8 h em 4 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 240,
     "max": 240
    },
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 3.375,
        "max": 3.375,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "sem_ajuste"
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 3.375,
       "max": 3.375,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 3.375,
       "max": 3.375,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      }
     },
     "crrt": {
      "acao": "texto",
      "texto": "A fonte não traz infusão estendida em CRRT; usar o esquema em 30 minutos."
     }
    },
    "revisado": true
   },
   {
    "id": "continua",
    "cenario": "Infusão estendida ou contínua",
    "contexto": [
     "cti"
    ],
    "etapa": "Contínua",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 18,
     "max": 18,
     "unidade": "g/dia"
    },
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Ataque de 4,5 g em 30 min se precisar de nível rápido."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 40,
       "acao": "texto",
       "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
      }
     ],
     "hdi": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 9,
       "max": 9,
       "unidade": "g/dia"
      },
      "texto": "Após ataque de 4,5 g."
     },
     "dp": {
      "acao": "texto",
      "texto": "A tabela renal da fonte não cobre esta posologia; individualizar."
     }
    },
    "revisado": true
   },
   {
    "id": "sepse",
    "cenario": "Sepse e choque séptico",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Conforme o foco e a resposta; preferir cursos curtos.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em combinação com outros agentes. Iniciar em até 1 hora.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pac",
    "cenario": "Pneumonia adquirida na comunidade",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "3 a 4 dias se não grave; mínimo de 5 dias se grave; mais em imunossupressão, complicação ou P. aeruginosa.",
    "observacoes": [
     "Internado com risco de gram-negativo resistente, incluindo P. aeruginosa, em combinação.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pav",
    "cenario": "Pneumonia hospitalar ou associada à ventilação",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Em geral 7 dias, conforme gravidade e resposta.",
    "observacoes": [
     "Gram-negativo resistente, incluindo P. aeruginosa.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "ics-comunitaria",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Comunitária, 3,375 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta. Neutropênico: até afebril por 2 dias e neutrófilos ≥ 500.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Imunocompetente."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "ics-assistencia",
    "cenario": "Infecção de corrente sanguínea",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "Assistência ou P. aeruginosa, 4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "7 a 14 dias; 7 dias se Enterobacterales não complicada com boa resposta. Neutropênico: até afebril por 2 dias e neutrófilos ≥ 500.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Inclui cateter, imunossupressão ou cobertura de P. aeruginosa.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "abdominal-3375",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "3,375 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "observacoes": [
     "Reservar 4,5 g para infecção associada à assistência, comunitária grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "abdominal-45",
    "cenario": "Infecção intra-abdominal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h, grave ou assistência",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "4 a 5 dias após controle do foco. Diverticulite ou apendicite sem intervenção: 4 a 14 dias. Apendicite perfurada operada por vídeo: 2 a 4 dias podem bastar.",
    "observacoes": [
     "Reservar 4,5 g para infecção associada à assistência, comunitária grave ou alto risco.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "colecistite-3375",
    "cenario": "Colecistite aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "3,375 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 1 dia após a colecistectomia, ou até resolução clínica se não operar.",
    "observacoes": [
     "Reservar 4,5 g para infecção associada à assistência, comunitária grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "colecistite-45",
    "cenario": "Colecistite aguda",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h, grave ou assistência",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até 1 dia após a colecistectomia, ou até resolução clínica se não operar.",
    "observacoes": [
     "Reservar 4,5 g para infecção associada à assistência, comunitária grave ou alto risco."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-3375",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "3,375 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "itu-458",
    "cenario": "ITU complicada",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 7 dias se melhora em 48 h; 7 dias se completar com este fármaco.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 40,
       "acao": "texto",
       "texto": "A tabela renal da infusão em 30 minutos não traz a coluna de 4,5 g a cada 8 h; individualizar."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pele-3375",
    "cenario": "Pele e partes moles, moderada a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "3,375 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "observacoes": [
     "Necrosante, sítio cirúrgico intestinal ou geniturinário, ou risco de gram-negativo."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pele-458",
    "cenario": "Pele e partes moles, moderada a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "observacoes": [
     "Necrosante, sítio cirúrgico intestinal ou geniturinário, ou risco de gram-negativo."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 40,
       "acao": "texto",
       "texto": "A tabela renal da infusão em 30 minutos não traz a coluna de 4,5 g a cada 8 h; individualizar."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pele-pseudomonas",
    "cenario": "Pele e partes moles, moderada a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "P. aeruginosa, 4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias; na necrosante, até não precisar de desbridar, com melhora e afebril por 48 h.",
    "observacoes": [
     "Necrosante, sítio cirúrgico intestinal ou geniturinário, ou risco de gram-negativo."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pe-diabetico-3375",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "3,375 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "pe-diabetico-458",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 40,
       "acao": "texto",
       "texto": "A tabela renal da infusão em 30 minutos não traz a coluna de 4,5 g a cada 8 h; individualizar."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     }
    },
    "revisado": true
   },
   {
    "id": "pe-diabetico-pseudomonas",
    "cenario": "Pé diabético, moderado a grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "P. aeruginosa, 4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "1 a 2 semanas sem osteomielite; até 4 se resposta lenta ou extensa.",
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "neutropenia-6h",
    "cenario": "Neutropenia febril de alto risco",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até afebril por 48 h e neutrófilos ≥ 500, ou a duração da infecção identificada, se maior.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Preferir a cada 6 h se houver preocupação com Pseudomonas.",
     "Em doença crítica ou MIC elevada, considerar infusão estendida ou contínua."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "neutropenia-8h",
    "cenario": "Neutropenia febril de alto risco",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 8,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "Até afebril por 48 h e neutrófilos ≥ 500, ou a duração da infecção identificada, se maior.",
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 40,
       "acao": "texto",
       "texto": "A tabela renal da infusão em 30 minutos não traz a coluna de 4,5 g a cada 8 h; individualizar."
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     }
    },
    "revisado": true
   },
   {
    "id": "fibrose-cistica",
    "cenario": "Fibrose cística, exacerbação grave",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "4,5 g a cada 6 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 4.5,
     "max": 4.5,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 6
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "10 a 14 dias, conforme resposta.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Em geral em combinação, para P. aeruginosa."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 12,
        "max": 12
       },
       "texto": "Ou 2,25 g a cada 6 h."
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 4.5,
        "max": 4.5,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       },
       "texto": "Ou 3,375 g a cada 6 h."
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   },
   {
    "id": "mordedura",
    "cenario": "Mordedura humana ou animal",
    "contexto": [
     "cti",
     "enfermaria",
     "emergencia"
    ],
    "etapa": "3,375 g a cada 6 a 8 h",
    "via": "IV",
    "tipo": "intermitente",
    "dose": {
     "min": 3.375,
     "max": 3.375,
     "unidade": "g"
    },
    "intervalo_h": {
     "min": 6,
     "max": 8
    },
    "tempo_infusao_min": {
     "min": 30,
     "max": 30
    },
    "duracao": "5 a 14 dias.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "No empírico, pode ser preciso cobrir MRSA."
    ],
    "renal": {
     "situacao": "faixas",
     "medida": "ClCr",
     "faixas": [
      {
       "min": null,
       "max": 20,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 8,
        "max": 8
       }
      },
      {
       "min": 20,
       "max": 40,
       "acao": "dose",
       "dose": {
        "min": 2.25,
        "max": 2.25,
        "unidade": "g"
       },
       "intervalo_h": {
        "min": 6,
        "max": 6
       }
      },
      {
       "min": 40,
       "max": null,
       "acao": "sem_ajuste"
      }
     ],
     "hdi": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h. De preferência após a diálise."
     },
     "dp": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 12,
       "max": 12
      },
      "texto": "Ou 2,25 g a cada 8 h."
     },
     "crrt": {
      "acao": "dose",
      "dose": {
       "min": 4.5,
       "max": 4.5,
       "unidade": "g"
      },
      "intervalo_h": {
       "min": 8,
       "max": 8
      },
      "texto": "Ou ataque de 4,5 g e 2,25 g a cada 6 h. Supõe efluente de 20 a 25 mL/kg/h."
     }
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "dexmedetomidina",
  "nome": "Dexmedetomidina",
  "classe": "Sedativos",
  "fontes": [
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "diluicoes": [
   {
    "descricao": "200 mcg em 50 mL (4 mcg/mL)",
    "quantidade": 200,
    "unidade": "mcg",
    "volume_mL": 50,
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "apresentacoes": [
   {
    "descricao": "200 mcg/2 mL (100 mcg/mL)",
    "quantidade": 200,
    "unidade": "mcg",
    "volume_mL": 2
   }
  ],
  "diluente": {
   "texto": "A fonte orienta SF 0,9% até 4 mcg/mL; também há bolsa pronta em SG 5%.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "obesidade": {
   "texto": "Com IMC ≥ 30, usar peso ajustado na dose inicial e depois titular pelo efeito. Não trocar o tipo de peso durante o tratamento.",
   "faixas": [
    {
     "imc_min": 30,
     "peso": "ajustado"
    }
   ]
  },
  "idoso": {
   "texto": "Considerar dose menor, no limite inferior da faixa, com titulação mais lenta."
  },
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste em qualquer grau de disfunção, inclusive em HD intermitente e CRRT."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Child-Pugh A e B: sem ajuste. Child-Pugh C: na sedação em CTI, usar o limite inferior da faixa; em procedimento, reduzir a infusão para 0,1 a 0,5 mcg/kg/h."
  },
  "alertas": [
   {
    "texto": "ATENÇÃO À UNIDADE: a manutenção é em mcg/kg/HORA, não por minuto. A fonte relata erros por essa confusão."
   },
   {
    "texto": "Bradicardia e hipotensão, mais prováveis ao aumentar a dose em intervalos menores que 30 minutos."
   },
   {
    "texto": "Cautela em bloqueio cardíaco, bradicardia, disfunção ventricular grave, hipovolemia ou hipertensão crônica."
   },
   {
    "texto": "Não produz amnésia confiável nem permite sedação profunda isoladamente."
   },
   {
    "texto": "Abstinência (hipertensão, taquicardia, delirium, agitação) mais provável com uso prolongado, mais de 12 mcg/kg/dia ou picos acima de 0,8 mcg/kg/h: reduzir gradualmente."
   }
  ],
  "esquemas": [
   {
    "id": "cti-infusao",
    "cenario": "Sedação no paciente crítico",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.2,
     "max": 1.5,
     "unidade": "mcg/kg/h"
    },
    "peso": "nao_especificado",
    "titulacao": "Ajustar 0,2 mcg/kg/h a cada 30 minutos até a meta (RASS 0 a −2). Titular mais rápido que isso aumenta a hipotensão.",
    "observacoes": [
     "Já se usou até 2,5 mcg/kg/h, mas acima de 1,5 não há ganho clínico adicional.",
     "O fabricante limita a 24 horas; ensaios clínicos mostraram eficácia e segurança até cerca de 14 dias."
    ],
    "revisado": true
   },
   {
    "id": "proc-infusao",
    "cenario": "Sedação para procedimento ou intubação acordado",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.2,
     "max": 1,
     "unidade": "mcg/kg/h"
    },
    "peso": "nao_especificado",
    "titulacao": "Titular até o nível desejado de sedação.",
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "escetamina",
  "nome": "Escetamina",
  "classe": "Sedativos",
  "fontes": [
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "apresentacoes": [
   {
    "descricao": "100 mg/2 mL (50 mg/mL)",
    "quantidade": 100,
    "unidade": "mg",
    "volume_mL": 2
   },
   {
    "descricao": "500 mg/10 mL (50 mg/mL)",
    "quantidade": 500,
    "unidade": "mg",
    "volume_mL": 10
   }
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%, a 1 ou 2 mg/mL. Estável por 24 horas segundo a bula brasileira.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "diluicoes": [
   {
    "descricao": "1 mg/mL: 1 ampola de 100 mg/2 mL + 98 mL",
    "quantidade": 100,
    "unidade": "mg",
    "volume_mL": 100,
    "uso": "infusao",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "2 mg/mL: 1 ampola de 100 mg/2 mL + 48 mL",
    "quantidade": 100,
    "unidade": "mg",
    "volume_mL": 50,
    "uso": "infusao",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   },
   {
    "descricao": "50 mg/mL, sem diluir",
    "quantidade": 50,
    "unidade": "mg",
    "volume_mL": 1,
    "uso": "bolus",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "renal": {
   "situacao": "nao_consta"
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Pode ser preciso reduzir a dose; a bula não traz número."
  },
  "alertas": [
   {
    "texto": "A bula brasileira (Ketamin) traz indução IV de 1 a 4,5 mg/kg e IM de 6,5 a 13 mg/kg, bem acima da europeia (0,5 a 1 e 2 a 4 mg/kg), embora descreva a escetamina como 2 vezes mais potente que a racêmica. O banco usa a europeia."
   },
   {
    "texto": "Injetar lentamente: dose alta ou injeção rápida pode causar depressão respiratória."
   },
   {
    "texto": "Contraindicada quando a elevação da pressão arterial ou intracraniana for risco sério, em hipertensão mal controlada (acima de 180/100 mmHg), eclâmpsia, pré-eclâmpsia e hipertireoidismo não tratado, e junto com aminofilina, teofilina ou ergometrina."
   }
  ],
  "esquemas": [
   {
    "id": "inducao-iv",
    "cenario": "Indução para intubação",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "unica",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 1,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Dose de indução anestésica na bula europeia; ela não descreve sequência rápida separadamente.",
     "Choque ou politrauma: reduzir; outra bula europeia (Kalceks) orienta cerca de metade da dose no choque.",
     "Manutenção: metade da dose inicial, em geral a cada 10 a 15 minutos, se necessário."
    ],
    "revisado": true
   },
   {
    "id": "inducao-im",
    "cenario": "Indução para intubação",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "unica",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 2,
     "max": 4,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Dose de indução anestésica na bula europeia; ela não descreve sequência rápida separadamente.",
     "Choque ou politrauma: reduzir; outra bula europeia (Kalceks) orienta cerca de metade da dose no choque.",
     "Manutenção: metade da dose inicial, em geral a cada 10 a 15 minutos, se necessário."
    ],
    "revisado": true
   },
   {
    "id": "emergencia-iv",
    "cenario": "Analgesia na emergência",
    "contexto": [
     "emergencia",
     "cti"
    ],
    "etapa": "unica",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.125,
     "max": 0.25,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "administracao": [
     "Injeção lenta."
    ],
    "revisado": true
   },
   {
    "id": "emergencia-im",
    "cenario": "Analgesia na emergência",
    "contexto": [
     "emergencia",
     "cti"
    ],
    "etapa": "unica",
    "via": "IM",
    "tipo": "bolus",
    "dose": {
     "min": 0.25,
     "max": 0.5,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "revisado": true
   },
   {
    "id": "cti-bolus",
    "cenario": "Analgesia em ventilação mecânica (CTI)",
    "contexto": [
     "cti"
    ],
    "etapa": "ataque",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.25,
     "max": 0.25,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Seguido da infusão contínua, junto com benzodiazepínico."
    ],
    "revisado": true
   },
   {
    "id": "cti-infusao",
    "cenario": "Analgesia em ventilação mecânica (CTI)",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.2,
     "max": 0.5,
     "unidade": "mg/kg/h"
    },
    "peso": "nao_especificado",
    "limites": [
     {
      "tipo": "taxa",
      "valor": 1.5,
      "unidade": "mg/kg/h",
      "texto": "Máximo citado pela fonte"
     }
    ],
    "observacoes": [
     "Junto com benzodiazepínico."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "midazolam",
  "nome": "Midazolam",
  "classe": "Sedativos",
  "fontes": [
   {
    "id": "f1",
    "tipo": "texto_usuario",
    "titulo": "Midazolam",
    "base": "Trecho enviado pelo usuário em 21/12/2026, sem página nem versão",
    "curto": "Texto enviado"
   },
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "apresentacoes": [
   {
    "descricao": "5 mg/5 mL (1 mg/mL)",
    "quantidade": 5,
    "unidade": "mg",
    "volume_mL": 5
   },
   {
    "descricao": "15 mg/3 mL (5 mg/mL)",
    "quantidade": 15,
    "unidade": "mg",
    "volume_mL": 3
   },
   {
    "descricao": "50 mg/10 mL (5 mg/mL)",
    "quantidade": 50,
    "unidade": "mg",
    "volume_mL": 10
   }
  ],
  "diluente": {
   "texto": "SF 0,9% ou SG 5%. A bula brasileira descreve 15 mg em 100 a 1000 mL; a dos EUA traz bolsa pronta de 1 mg/mL em SF. Não misturar com bicarbonato ou outras soluções alcalinas.",
   "aceitos": [
    "SF",
    "SG"
   ]
  },
  "diluicoes": [
   {
    "descricao": "100 mg em 100 mL de SF 0,9% (1 mg/mL)",
    "quantidade": 100,
    "unidade": "mg",
    "volume_mL": 100,
    "uso": "infusao",
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste numérico de dose (definido pelo responsável do banco; a bula dos EUA também não traz número). A bula alerta para eliminação mais lenta na insuficiência renal: titular pela sedação."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Sem ajuste numérico de dose (definido pelo responsável do banco; a bula dos EUA também não traz número). A bula descreve depuração cerca de 50% menor na cirrose alcoólica: titular pela sedação."
  },
  "alertas": [],
  "esquemas": [
   {
    "id": "cti-intermitente",
    "cenario": "Sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "Bolus intermitente",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.01,
     "max": 0.05,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 0.5,
     "max": 5,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 10,
     "max": 15
    },
    "se_necessario": true,
    "administracao": [
     "Em 2 minutos ou mais."
    ],
    "titulacao": "Repetir até a meta de sedação.",
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   },
   {
    "id": "cti-ataque",
    "cenario": "Sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "Ataque antes da infusão",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 5,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 1,
     "max": 5
    },
    "se_necessario": true,
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   },
   {
    "id": "cti-infusao",
    "cenario": "Sedação no CTI",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 0.01,
     "max": 0.1,
     "unidade": "mg/kg/h"
    },
    "peso": "nao_especificado",
    "dose_alternativa": {
     "min": 1,
     "max": 8,
     "unidade": "mg/h"
    },
    "titulacao": "Titular pelo efeito clínico. Preferir bolus adicionais a aumentar muito a infusão basal.",
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   },
   {
    "id": "paliativo-iv",
    "cenario": "Cuidados paliativos",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Bolus intermitente",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 5,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 5,
     "max": 5
    },
    "se_necessario": true,
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   },
   {
    "id": "paliativo-sc",
    "cenario": "Cuidados paliativos",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Bolus intermitente",
    "via": "SC",
    "tipo": "bolus",
    "dose": {
     "min": 2.5,
     "max": 10,
     "unidade": "mg"
    },
    "intervalo_min": {
     "min": 20,
     "max": 20
    },
    "se_necessario": true,
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   },
   {
    "id": "paliativo-infusao-inicial",
    "cenario": "Cuidados paliativos",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "inicial",
    "via": "IV ou SC",
    "tipo": "infusao",
    "dose": {
     "min": 0.25,
     "max": 1,
     "unidade": "mg/h"
    },
    "titulacao": "Titular pelo controle dos sintomas.",
    "observacoes": [
     "Em geral após falha da dose intermitente."
    ],
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   },
   {
    "id": "paliativo-infusao",
    "cenario": "Cuidados paliativos",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "manutencao",
    "via": "IV ou SC",
    "tipo": "infusao",
    "dose": {
     "min": 0.5,
     "max": 5,
     "unidade": "mg/h"
    },
    "observacoes": [
     "Alguns pacientes precisam de até 20 mg/h. Antes de passar de 10 mg/h, considerar associar ou trocar o agente (por exemplo, um antipsicótico)."
    ],
    "fonte": {
     "id": "f1"
    },
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 },
 {
  "id": "propofol",
  "nome": "Propofol",
  "classe": "Sedativos",
  "fontes": [
   {
    "id": "ref",
    "curto": "referência"
   }
  ],
  "diluicoes": [
   {
    "descricao": "10 mg/mL, sem diluir",
    "quantidade": 1000,
    "unidade": "mg",
    "volume_mL": 100,
    "origem": "fonte",
    "fonte": {
     "id": "ref"
    }
   }
  ],
  "apresentacoes": [
   {
    "descricao": "200 mg/20 mL",
    "quantidade": 200,
    "unidade": "mg",
    "volume_mL": 20
   },
   {
    "descricao": "500 mg/50 mL",
    "quantidade": 500,
    "unidade": "mg",
    "volume_mL": 50
   },
   {
    "descricao": "1000 mg/100 mL",
    "quantidade": 1000,
    "unidade": "mg",
    "volume_mL": 100
   }
  ],
  "diluente": {
   "texto": "A fonte só cita diluição em SG 5%, com no mínimo 2 mg/mL. Não precisa diluir.",
   "aceitos": [
    "SG"
   ],
   "conc_min": 2,
   "conc_unidade": "mg/mL"
  },
  "obesidade": {
   "texto": "Com IMC ≥ 30, usar peso ajustado na dose inicial e depois titular pelo efeito. Não trocar o tipo de peso durante o tratamento.",
   "faixas": [
    {
     "imc_min": 30,
     "peso": "ajustado"
    }
   ]
  },
  "idoso": {
   "texto": "Costumam precisar de doses menores, sobretudo com opioides. Aguardar 3 a 5 minutos entre ajustes."
  },
  "renal": {
   "situacao": "sem_ajuste",
   "texto": "Sem ajuste em qualquer grau de disfunção, inclusive em HD intermitente e CRRT. Em CRRT, vigiar triglicerídeos e coagulação do filtro."
  },
  "hepatico": {
   "situacao": "informado",
   "texto": "Cirrose Child-Pugh A a C: sem ajuste."
  },
  "alertas": [
   {
    "texto": "Síndrome da infusão do propofol (PRIS): risco em geral com ≥ 4 mg/kg/h (cerca de 67 mcg/kg/min) por 2 dias ou mais, mas já descrita com doses menores. Suspeitar com arritmia, alargamento de QRS, acidose metabólica, rabdomiólise ou hipertrigliceridemia."
   },
   {
    "texto": "Hipotensão, sobretudo em bolus ou com hipovolemia, sepse ou choque."
   },
   {
    "texto": "Hipertrigliceridemia e pancreatite: maior risco com mais de 50 mcg/kg/min por mais de 2 dias."
   },
   {
    "texto": "Não tem efeito analgésico: tratar a dor separadamente."
   },
   {
    "texto": "Contraindicado em hipersensibilidade ao propofol ou a componentes da fórmula. A bula inclui ovo e soja, embora a fonte cite estudos sugerindo uso seguro nesses alérgicos."
   },
   {
    "texto": "Técnica asséptica rigorosa; descartar equipo e sobra do frasco após 12 horas."
   }
  ],
  "esquemas": [
   {
    "id": "cti-inicial",
    "cenario": "Sedação em ventilação mecânica (CTI)",
    "contexto": [
     "cti"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 5,
     "max": 5,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "titulacao": "Aumentar 5 a 10 mcg/kg/min a cada 5 a 10 minutos até a meta de sedação (leve: RASS 0 a −2).",
    "observacoes": [
     "Parte de estratégia multimodal; a fonte prefere ao benzodiazepínico na sedação em CTI."
    ],
    "revisado": true
   },
   {
    "id": "cti-manutencao",
    "cenario": "Sedação em ventilação mecânica (CTI)",
    "contexto": [
     "cti"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 5,
     "max": 50,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "limites": [
     {
      "tipo": "taxa",
      "valor": 80,
      "unidade": "mcg/kg/min",
      "texto": "Máximo (mal definido; a fonte cita 60 a 80 e varia por instituição)"
     }
    ],
    "titulacao": "Reduzir devagar para evitar despertar abrupto.",
    "observacoes": [
     "Despertar diário ou protocolo de sedação guiado pela enfermagem recomendados.",
     "Se agitar após suspender, reiniciar com cerca de 50% da dose de manutenção anterior."
    ],
    "revisado": true
   },
   {
    "id": "isr",
    "cenario": "Intubação em sequência rápida",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "unica",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1.5,
     "max": 2,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Faixa usual descrita: 1 a 3 mg/kg.",
     "Instabilidade hemodinâmica: considerar outro agente. Alguns especialistas reduzem cerca de 50% ou fazem 10 mg por vez até a inconsciência."
    ],
    "revisado": true
   },
   {
    "id": "proc-inicial",
    "cenario": "Sedação para procedimento",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 1,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Monitorização respiratória e cardiovascular."
    ],
    "revisado": true
   },
   {
    "id": "proc-repeticao",
    "cenario": "Sedação para procedimento",
    "contexto": [
     "cti",
     "emergencia",
     "procedimento"
    ],
    "etapa": "repeticao",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.25,
     "max": 0.5,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "intervalo_min": {
     "min": 1,
     "max": 3
    },
    "se_necessario": true,
    "observacoes": [
     "Uso off-label segundo a fonte."
    ],
    "revisado": true
   },
   {
    "id": "eme-ataque",
    "cenario": "Estado de mal epiléptico refratário",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "ataque",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 1,
     "max": 2,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "limites": [
     {
      "tipo": "cumulativo",
      "valor": 10,
      "unidade": "mg/kg"
     }
    ],
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa ou adjuvante após falha das terapias intermitentes. Exige ventilação mecânica e suporte hemodinâmico; EEG contínuo recomendado.",
     "Regime e dose ideais incertos; seguir protocolo institucional."
    ],
    "revisado": true
   },
   {
    "id": "eme-repeticao",
    "cenario": "Estado de mal epiléptico refratário",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "repeticao",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 2,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "intervalo_min": {
     "min": 3,
     "max": 5
    },
    "limites": [
     {
      "tipo": "cumulativo",
      "valor": 10,
      "unidade": "mg/kg"
     }
    ],
    "observacoes": [
     "Repetir até cessarem as crises.",
     "Uso off-label segundo a fonte.",
     "Alternativa ou adjuvante após falha das terapias intermitentes. Exige ventilação mecânica e suporte hemodinâmico; EEG contínuo recomendado.",
     "Regime e dose ideais incertos; seguir protocolo institucional."
    ],
    "revisado": true
   },
   {
    "id": "eme-infusao-inicial",
    "cenario": "Estado de mal epiléptico refratário",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "inicial",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 20,
     "max": 20,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "titulacao": "Titular até cessar crises eletrográficas ou obter surto-supressão.",
    "observacoes": [
     "Uso off-label segundo a fonte.",
     "Alternativa ou adjuvante após falha das terapias intermitentes. Exige ventilação mecânica e suporte hemodinâmico; EEG contínuo recomendado.",
     "Regime e dose ideais incertos; seguir protocolo institucional."
    ],
    "revisado": true
   },
   {
    "id": "eme-infusao",
    "cenario": "Estado de mal epiléptico refratário",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "manutencao",
    "via": "IV",
    "tipo": "infusao",
    "dose": {
     "min": 30,
     "max": 60,
     "unidade": "mcg/kg/min"
    },
    "peso": "nao_especificado",
    "limites": [
     {
      "tipo": "taxa",
      "valor": 200,
      "unidade": "mcg/kg/min",
      "texto": "Máximo (mal definido; varia por instituição)"
     }
    ],
    "titulacao": "Desmame em geral após pelo menos 24 h de supressão: reduzir 15% a 20% a cada 3 horas, mantendo os anticrises.",
    "observacoes": [
     "Cautela acima de 80 mcg/kg/min por mais de 48 horas.",
     "Uso off-label segundo a fonte.",
     "Alternativa ou adjuvante após falha das terapias intermitentes. Exige ventilação mecânica e suporte hemodinâmico; EEG contínuo recomendado.",
     "Regime e dose ideais incertos; seguir protocolo institucional."
    ],
    "revisado": true
   },
   {
    "id": "eme-escape",
    "cenario": "Estado de mal epiléptico refratário",
    "contexto": [
     "cti",
     "emergencia"
    ],
    "etapa": "Crise de escape",
    "via": "IV",
    "tipo": "bolus",
    "dose": {
     "min": 0.5,
     "max": 2,
     "unidade": "mg/kg"
    },
    "peso": "nao_especificado",
    "intervalo_min": {
     "min": 3,
     "max": 5
    },
    "observacoes": [
     "Junto do bolus, aumentar a infusão em 5 a 10 mcg/kg/min a cada 5 minutos.",
     "Uso off-label segundo a fonte.",
     "Alternativa ou adjuvante após falha das terapias intermitentes. Exige ventilação mecânica e suporte hemodinâmico; EEG contínuo recomendado.",
     "Regime e dose ideais incertos; seguir protocolo institucional."
    ],
    "revisado": true
   }
  ],
  "conferencia": {
   "por": "médico responsável pelo banco",
   "data": "2026-12-21"
  }
 }
]);
global.MedicacoesCTI = Object.freeze({ versao: "20261221-2135", medicamentos: motor.medicamentos, calcular: motor.calcular, avaliarPaciente: motor.avaliarPaciente, diluir: motor.diluir, infusao: motor.infusao, unidadesInfusao: motor.unidadesInfusao, montarTela: criarTela(motor) });
})(typeof window !== 'undefined' ? window : globalThis);

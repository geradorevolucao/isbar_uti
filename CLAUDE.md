# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Anamnesia — contexto do projeto

Prontuário eletrônico pessoal de um médico residente (CTI e enfermaria de clínica médica), em https://anamnesia.net.br. Este arquivo é lido em toda sessão: **manter curto (até cerca de 20 KB)**. O detalhe de cada tela, regra, decisão e teste está em **`docs/HISTORICO.md`** (300 KB): não ler inteiro; procurar com `grep -n` pelo nome da função, da chave ou da tela antes de mexer nela.

## Preferências do autor (seguir sempre)
- Responder em português do Brasil. Seguir exatamente o que for pedido, sem extrapolar conteúdo clínico.
- Em conteúdo médico (campos, fórmulas, condutas), citar a bibliografia. Exceção decidida pelo autor: o banco `medicacoes-cti.js` é publicado sem as fontes.
- Não pré-preencher doses nem condutas: o app é um formulário. Exceção: o catálogo `RX_CAT`, sempre editável e com referências.
- Grafia "Anamnesia", sem acento.
- **Economizar contexto:** respostas e saídas de comandos curtas, ler só trechos dos arquivos, testar só o que a mudança pode afetar, não abrir agentes revisores nem workflows sem o autor pedir.

## A cada mudança publicada
1. Trocar `APP_VERSAO` no `index.html` ("aaaa-mm-dd" + letra).
2. Se mudar um arquivo de `ASSETS` além da página, trocar o `CACHE` do `sw.js`.
3. Acrescentar no fim de `docs/HISTORICO.md` um item curto (o que mudou, funções e chaves novas, decisões do Claude que o autor pode mudar, limites, o que não foi conferido). Só mexer neste arquivo se mudar uma regra ou o mapa abaixo.
4. Uma mudança por pull request; só abrir PR quando o autor pedir; quem faz o merge é o autor.

## Segurança e privacidade (nunca quebrar)
- O repositório e o site são **públicos**. Nome, prontuário, atendimento ou texto de paciente real nunca entram em testes, arquivos, commits ou PR: só dados fictícios. Ao pedir exemplos ao autor, pedir sem identificação.
- **Extrator do MV:** nunca colar o extrator, endereços ou caminhos do MV no repositório, neste arquivo, em commits ou PR. O autor o guarda cifrado na conta (`user_files`, "Trocar o extrator", em Conta e sincronização). Antes de mexer nele, pedir o arquivo em uso.
- **Biomega:** credenciais e resultados só na memória ou no store cifrado; a função nunca devolve cookies, `ztmAcaoTks` nem HTML. Ao pedir respostas do portal, mandar tirar o `ztmAcaoTks` e trocar nome, nascimento, prontuário e InfoPac/InfoPdf/InfoUrl (levam o nome).
- Não ler nem copiar do PC do autor: `credenciais.dat`, `segredos.py`, `config_local.json`.
- Chaves de API só nos segredos do Supabase; a chave de assinatura do Android nunca no repositório.
- Supabase do projeto: `lykqudxhjnvsiprrkinh`. **Não usar** `cspsiakuwuqegugfxepb` (o `supabase init` do repositório é de outro projeto). Publicar a função `biomega` exige nova autorização do autor a cada vez.
- Impressão de prescrição nunca pode parecer prescrição válida: manter "CÓPIA – NÃO VÁLIDA" e "não vale como prescrição", sem logotipo do hospital ou do MV.
- Widget do Android mostra só leito, iniciais e contagens.

## Comandos
Site estático: não há build, lint, `package.json` nem suíte de testes no repositório.
- **Sintaxe do script** (rodar depois de toda edição do `index.html`):
  ```bash
  node -e 'const h=require("fs").readFileSync("index.html","utf8");let n=0;for(const m of h.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)){new Function(m[1]);n++}console.log("scripts ok",n)'
  ```
- **Listar os blocos do script** com a linha atual: `grep -n -A1 "^/\* =====" index.html`
- **Servir local:** `python3 -m http.server 8000` (o service worker só registra em `localhost` ou `https`); também abre direto do disco.
- **Funções do Supabase:** `deno check supabase/functions/<nome>/index.ts` (o Deno pode não estar instalado).
- **App Android:** `gradle -p android assembleRelease`; na prática quem compila é o GitHub Actions, a cada push que muda `android/`, e no `main` publica o `.apk` em Releases.
- **Banco de medicações:** ver `med` no mapa das telas.

## Arquitetura
- **`index.html`** único (HTML + CSS + JS inline, sem dependências nem CDN) e `medicacoes-cti.js` (com `defer`). Precisa funcionar offline e aberto do disco (`file://`). Publicado no GitHub Pages (`main`, raiz).
- **Design e folha:** `design.js` (visual publicado, gerado pelo agente: não editar à mão), `agente-design.js` (editor visual, `?design`) e `editor-folha.js` (edição à mão da folha impressa, só na conta do autor por `data-conta`; encaixes `EF` no `index.html`). O autor quer a impressão editável: não pôr proteções que ele não pediu.
- **Ordem do `index.html`** (cerca de 15 mil linhas; ler só o bloco necessário): CSS, HTML, `medicacoes-cti.js`, script principal. Blocos do script: configuração, modelo dos campos, armazenamento, utilitários, cálculos, formulário, texto gerado, ações, sincronização e QR code, telas (lista, prontuário, checklist), escores, medicações, prescrição, Colar do MV, Importar do MV, folha geral, Biomega, IA, extração, passômetro, folha diária, folha de avaliação, admissão, alta, interconsultas e, por último, INICIALIZAÇÃO.
- **Fluxo principal:** o esquema em `TPL` gera o formulário (`renderForm`, `fillForm`) → cada edição vai para `patients[id].data` e chama `changed(id)` → `saveNow` grava no aparelho e `syncNow` envia para a conta. O ISBAR do CTI sai do mesmo esquema (`buildText`); o texto da enfermaria (`enfText`) e o de admissão do CTI (`admCtiText`) são montados à mão, então um campo novo no esquema precisa ser acrescentado também neles.
- **Navegadores antigos (Chromium 86):** não usar `inset`, `:is()`/`:where()`, `color-mix()` sem reserva em `@supports not`, `contenteditable`, lookbehind em regex, `Array.prototype.at`, `structuredClone`.
- **PWA:** `manifest.webmanifest`, `icons/`, `sw.js` (página e banco de medicações em rede primeiro). `versaoConfere` avisa quando há versão nova.
- **App Android** (`android/`, Kotlin): WebView do site + widget do checklist; expõe `window.AnamnesiaApp` (`updateWidget`, `copy`, `saveFile`, `print`, `scanQr`); botão voltar chama `anamnesiaBack()`. Compilado pelo GitHub Actions.
- **Supabase:** `supabase-setup.sql` (tabelas `records`, `user_keys`, `shares`, `key_links`, `login_links`, `user_files`, todas com RLS) e funções `biomega`, `entrar-qr` e `ia` em `supabase/functions/`.
- **Dados:** `localStorage["isbar-cti-v1"]` = `{ mode, currentBy, patients: { id: { tpl, updated, data, presc } }, settings, sync }`; com conta, cifrado em `isbar-enc-v1`. `normalizeStore()` faz as migrações. Sincronização REST cifrada de ponta a ponta (AES-GCM 256, PBKDF2 600 mil iterações); vale a última versão de cada paciente. Conta exige HTTPS (`crypto.subtle`). Entrada e liberação de aparelho por QR code (`vinc*`, `entrarRecebe`).
- **Chaves da ficha:** campo com significado novo ganha chave nova; dados antigos nunca são apagados. As chaves `mv_*` e `fa_j` ficam fora dos textos gerados.

## Visual
Azul-marinho `--accent:#1F3A5F`, coral `--coral`, verde-azulado `--teal`, faixa `--band`; Verdana 16 px, cantos `--radius` (10 px), largura `--wmax`; modo escuro com variáveis próprias; papel sempre em cores claras. Conferir 390 e 1280 px sem rolagem lateral.

## Mapa das telas (`body[data-view]`)
- **Início** (`#home`, `homeStep`): cartões Pacientes, Extração de exames, Escores e Medicações; Notas e Folha diária pelo menu ≡.
- **`list`** Meus pacientes (`renderList`, `LS_MODS`).
- **`chart`** Prontuário: formulário gerado pelos esquemas `CTI`, `ENF`, `NOTA` (objeto `TPL`), tipos de campo `text num area date select repeat radio check calc pair gcs list problems cond diary outline infusao`; `std` = texto padrão. Textos: ISBAR, `admCtiText`, `enfText`.
- **`rx`** Prescrição: só a cópia importada do MV (`renderRx`, `rxMvDados`, `rxFh` = lista na ordem do FAST HUG). A proposta antiga ficou no código, sem uso.
- **`ps`** Passômetro (CTI), **`interc`** Interconsultas (enfermaria, até 30, `itc_i_*`), **`alta`** Sumário de alta (`sa_*`).
- **`ck`** Checklist (aberto pelo widget; plantões 7h/19h, `ckShift`).
- **`sc`** Escores e calculadoras (catálogo `SC`, 43; `scLabs` lê exames da ficha e do Biomega; cada escore com a referência na tela).
- **`med`** Medicações do CTI: usa `MedicacoesCTI` (não editar doses no arquivo gerado nem recalcular em outro ponto; sempre mostrar erros e avisos). Banco novo: `node tools/medicacoes-sem-fontes.js <gerado> medicacoes-cti.js`, trocar `MED_VERSAO`, o `?v=` da tag, `APP_VERSAO` e o `CACHE`. Drogas vasoativas saem do catálogo `INF` da ficha. "Esquemas" está vazio de propósito: perguntar ao autor como vão chegar.
- **`ex`** Extração de exames (4 etapas, `exIr`): tabela, culturas, urina/líquidos por amostra, laudos sem evolução. Resultados só na memória.
- **`fd`** Folha diária: padrão é a **Folha de avaliação** (`fa*`, `FA_BL`, paginação `faPaginas`, edições em `fa_j`); folha diária (`fdPag*`) e folha geral do MV (`mgSecao`, edições em `mv_fg_j`) em "Modelos antigos". O que se digita nos quadros de avaliação não é guardado (`fdEd`).

## Importar do MV (`imv*`)
- Entradas: JSON do extrator (vários pacientes), prescrição `amf.mv`, laudo colado ou PDF, evolução em PDF/texto. "Colar do MV" (`mvParse`, `mvLimpa`) usa o mesmo leitor de evoluções.
- Regras do autor: **nada é gravado sem a confirmação na prévia; nunca apagar o que o médico escreveu; importar duas vezes não duplica** (`mv_chaves`); não interpretar nem corrigir textos, doses ou nomes; tudo no aparelho, sem log.
- Campo já preenchido vem desmarcado; o que veio do MV e não foi mudado (`mv_ev_m`) ou é texto padrão vem marcado.
- Balanço hídrico: um dia por coluna, **nunca somar nem juntar dias**.
- Os blocos `mv-importar.js`, `mv-documentos.js`, `mv-amf-prescricao.js` e `mv-laudo-imagem.js`, colados no `index.html`, são do autor: trocar inteiros, sem editar.
- Laudos de imagem resumidos por regras fixas, sem IA (`imgResumo`, listas `IMG_*`; na dúvida, a frase fica). Radiografia sem laudo fica fora. `imvImgAplica` atualiza as linhas do campo Imagem.

## Biomega (`BIO`, função `biomega`)
Porte dos `.py` do autor com diferenças intencionais (tabelas `REGRAS`, `ORDEM`, `ABREVIACOES_DEMAIS`). O formato real do portal está no histórico (procurar "Resposta real" e "Vocabulário real"). Exame faltando ou errado: pedir o **"Copiar diagnóstico da extração"** (não traz dados do paciente). Decidido: observações de hemograma, gasometria e TTPA ficam fora; não perguntar de novo. Valores alterados só pela marca do laboratório (`Flegui`).

## IA
Desligada (`IA_ATIVA = false`). Não apagar o código nem a função `ia`. Para religar: chave nova em `ANTHROPIC_API_KEY`, `IA_ATIVA = true` e `APP_VERSAO`.

## Testes
- Os roteiros são scripts avulsos de Playwright, escritos no scratchpad para cada mudança e rodados um a um (`node roteiro.mjs`). Não ficam no repositório e somem com o contêiner. O Playwright e o Chromium atual já vêm instalados; o Chromium 86 precisa ser baixado.
- Playwright, no navegador atual e no Chromium 86 quando houver mudança de CSS ou de sintaxe. Passar por `#homeGo`, `#homeNoLogin` e um cartão (`[data-hm="all"]`) antes de interagir.
- As funções de topo não estão em `window`: inserir um gancho antes de "INICIALIZAÇÃO" numa cópia da página.
- Para a importação: importar duas vezes (nada muda, botão desabilitado) e conferir que o texto do médico ficou.

/**
 * Módulo de Armários e Geladeiras (Locais de Armazenamento)
 * Modularizado no padrão do Painel Principal, conectado à nuvem AWS com suporte a múltiplas prateleiras.
 */

if (typeof window.escaparHtml !== 'function') {
  window.escaparHtml = function (texto) {
    const div = document.createElement('div');
    div.textContent = texto ?? '';
    return div.innerHTML;
  };
}

function escaparAttr(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function removerAcentosLocal(texto) {
  if (typeof window.removerAcentosTexto === 'function') {
    return window.removerAcentosTexto(texto);
  }
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function expandirAbreviacaoLocal(texto) {
  if (typeof window.expandirAbreviacaoPrateleiraWeb === 'function') {
    return window.expandirAbreviacaoPrateleiraWeb(texto);
  }
  return String(texto || '')
    .trim()
    .replace(/\bPrat(?:\.|\b)\s*/gi, 'Prateleira ')
    .replace(/\s+/g, ' ')
    .trim();
}

function montarDescricaoLocal(nomeLocal, sublocal) {
  if (typeof window.montarDescricaoPrateleiraWeb === 'function') {
    return window.montarDescricaoPrateleiraWeb(nomeLocal, sublocal);
  }
  const nomeLimpo = String(nomeLocal || '').replace(/\s+/g, ' ').trim();
  const subLimpo = expandirAbreviacaoLocal(sublocal);
  if (!nomeLimpo && !subLimpo) return 'Armário A - Prateleira 1';
  if (!subLimpo) return nomeLimpo;
  if (!nomeLimpo) return subLimpo;
  return `${nomeLimpo} - ${subLimpo}`;
}

function gerarIdCanonicoLocal(nomeLocal, sublocal) {
  if (typeof window.gerarIdLocalCanonicoWeb === 'function') {
    return window.gerarIdLocalCanonicoWeb(nomeLocal, sublocal);
  }
  const base = removerAcentosLocal(`${nomeLocal || ''}_${sublocal || ''}`.toLowerCase())
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base ? `loc_${base}` : 'loc_armario_a_prateleira_1';
}

function normalizarChaveComparacao(texto) {
  return removerAcentosLocal(expandirAbreviacaoLocal(texto).toLowerCase());
}

let lotesAtuaisAws = [];
let locaisAtuais = [];
let edicaoLocalBloqueada = false;

function localPossuiProdutos(loc) {
  if (!loc) return false;
  if (
    Number(loc.lotesAtivos || 0) > 0 ||
    Number(loc.unidadesTotais || 0) > 0 ||
    loc.possui_lotes_ativos === true
  ) {
    return true;
  }
  const idsLocSet = new Set(
    (loc.ids_aws_vinculados || [loc.id_local_armazenamento])
      .filter(Boolean)
      .map((id) => String(id).toLowerCase())
  );
  const chaveNome = normalizarChaveComparacao(loc.nome);
  return lotesAtuaisAws.some((l) => {
    if (Number(l?.quantidadeAtual || 0) <= 0) return false;
    const idLoteLoc = String(l.id_local_armazenamento || '').toLowerCase();
    if (idLoteLoc && idsLocSet.has(idLoteLoc)) return true;
    return Boolean(chaveNome) && normalizarChaveComparacao(l.localArmazenamento) === chaveNome;
  });
}

function movelPossuiProdutos(nomeLocal) {
  const chaveMovel = removerAcentosLocal(String(nomeLocal || '').trim().toLowerCase());
  if (!chaveMovel) return false;
  return locaisAtuais.some(
    (l) =>
      removerAcentosLocal(String(l.nome_local || '').trim().toLowerCase()) === chaveMovel &&
      localPossuiProdutos(l)
  );
}

function alternarEstiloCampoBloqueado(el, bloqueado) {
  if (!el) return;
  el.disabled = Boolean(bloqueado);
  el.classList.toggle('bg-slate-100', Boolean(bloqueado));
  el.classList.toggle('text-slate-500', Boolean(bloqueado));
  el.classList.toggle('cursor-not-allowed', Boolean(bloqueado));
  el.classList.toggle('opacity-75', Boolean(bloqueado));
  el.classList.toggle('bg-slate-50', !bloqueado);
}

function aplicarBloqueioCamposModalLocal({
  bloquearCabecalho = false,
  bloquearIdentificacao = false,
  bloquearSalvar = false,
  mensagemAviso = ''
} = {}) {
  edicaoLocalBloqueada = Boolean(bloquearSalvar);
  window.__edicaoLocalBloqueada = edicaoLocalBloqueada;

  alternarEstiloCampoBloqueado(document.getElementById('local-tipo'), bloquearCabecalho);
  alternarEstiloCampoBloqueado(document.getElementById('local-ambiente'), bloquearCabecalho);
  alternarEstiloCampoBloqueado(document.getElementById('local-nome-movel'), bloquearCabecalho);

  document
    .querySelectorAll('#lista-sublocais-modal .input-sublocal-modal')
    .forEach((el) => alternarEstiloCampoBloqueado(el, bloquearIdentificacao));

  const boxAviso = document.getElementById('aviso-local-bloqueado-edicao');
  const txtAviso = document.getElementById('texto-aviso-local-bloqueado');
  if (boxAviso && txtAviso) {
    if (mensagemAviso) {
      txtAviso.textContent = mensagemAviso;
      boxAviso.classList.remove('hidden');
    } else {
      txtAviso.textContent = '';
      boxAviso.classList.add('hidden');
    }
  }

  const btnSalvar = document.getElementById('btn-salvar-local');
  if (btnSalvar) {
    if (edicaoLocalBloqueada) {
      btnSalvar.disabled = true;
      btnSalvar.textContent = 'Edição Bloqueada';
      btnSalvar.classList.add('opacity-50', 'cursor-not-allowed');
    } else {
      btnSalvar.disabled = false;
      btnSalvar.classList.remove('opacity-50', 'cursor-not-allowed');
    }
  }
}

function obterUsuarioWebLocais() {
  try {
    const raw = localStorage.getItem(CHAVE_SESSAO_ADMIN);
    if (raw) {
      const sessao = JSON.parse(raw);
      const nome = sessao.nome || sessao.nome_usuario || 'Administrador';
      const email = sessao.email || sessao.email_usuario || 'casadacrianca@adm';
      return `${nome} (${email}) • Módulo Web`;
    }
  } catch {
    // Fallback padrão
  }
  return 'Admin Casa da Criança (casadacrianca@adm) • Módulo Web';
}

function exibirAlertaLocais(msg, tipo = true) {
  const box = document.getElementById('alerta-locais');
  if (!box) return;

  const nivel = tipo === true ? 'sucesso' : tipo === false ? 'erro' : String(tipo || 'sucesso');
  let classesCor = 'bg-pastelGreen/70 border-emerald-300 text-emerald-900';
  if (nivel === 'erro') {
    classesCor = 'bg-red-50 border-red-200 text-red-800';
  } else if (nivel === 'aviso') {
    classesCor = 'bg-pastelYellow border-amber-300 text-amber-900';
  }

  box.className = `p-3 rounded-xl border font-semibold text-xs flex items-center justify-between gap-3 ${classesCor}`;
  box.innerHTML = `
    <span class="min-w-0 flex-1 break-words">${escaparHtml(msg)}</span>
    <button type="button" onclick="this.parentElement.classList.add('hidden')" class="font-bold underline text-xs shrink-0">Fechar</button>
  `;
  box.classList.remove('hidden');
}

function exibirErroModalLocal(msg) {
  const box = document.getElementById('erro-modal-local');
  if (!box) return;
  box.textContent = msg;
  box.classList.remove('hidden');
}

function limparErroModalLocal() {
  const box = document.getElementById('erro-modal-local');
  if (!box) return;
  box.textContent = '';
  box.classList.add('hidden');
}

function exibirErroModalExcluir(msg) {
  const box = document.getElementById('erro-modal-excluir');
  if (!box) return;
  box.textContent = msg;
  box.classList.remove('hidden');
}

function limparErroModalExcluir() {
  const box = document.getElementById('erro-modal-excluir');
  if (!box) return;
  box.textContent = '';
  box.classList.add('hidden');
}

function obterAmbientePadraoPorTipo(tipo) {
  return tipo === 'geladeira' ? 'Cozinha Institucional' : 'Despensa Principal';
}

function atualizarAmbientePadraoPorTipo() {
  limparErroModalLocal();
  const tipoEl = document.getElementById('local-tipo');
  const ambEl = document.getElementById('local-ambiente');
  if (!tipoEl || !ambEl) return;

  const valorAtual = String(ambEl.value || '').trim();
  const ambientesPadrao = new Set(['', 'Despensa Principal', 'Cozinha Institucional']);
  if (ambientesPadrao.has(valorAtual)) {
    ambEl.value = obterAmbientePadraoPorTipo(tipoEl.value);
  }
}

function sanitizarLoteParaAwsWeb(lote) {
  const copia = { ...lote };
  delete copia.id;
  delete copia.codigoLote;
  delete copia.codigoBarras;
  delete copia.nomeProduto;
  delete copia.marca;
  delete copia.quantidadeAtual;
  delete copia.unidadeMedida;
  delete copia.dataValidade;
  delete copia.dataValidadeFormatada;
  delete copia.diasRestantes;
  delete copia.statusFefo;
  delete copia.localArmazenamento;
  delete copia.estoqueMinimo;
  return copia;
}

function obterValoresSublocaisInputs() {
  return Array.from(document.querySelectorAll('#lista-sublocais-modal .input-sublocal-modal')).map((el) =>
    String(el.value || '')
  );
}

function obterValoresSublocaisModal() {
  return obterValoresSublocaisInputs().map((v) => v.trim());
}

function atualizarResumoPrateleirasModal(modoEdicao = false) {
  const inputs = Array.from(document.querySelectorAll('#lista-sublocais-modal .input-sublocal-modal'));
  const qtdCampos = inputs.length;
  const qtdPreenchidos = inputs.filter((el) => String(el.value || '').trim().length > 0).length;

  const badge = document.getElementById('contador-prateleiras-modal');
  if (badge) {
    badge.textContent = qtdCampos === 1 ? '1 prateleira' : `${qtdCampos} prateleiras`;
  }

  const btnSalvar = document.getElementById('btn-salvar-local');
  if (btnSalvar) {
    if (edicaoLocalBloqueada) {
      btnSalvar.disabled = true;
      btnSalvar.textContent = 'Edição Bloqueada';
      return;
    }
    if (!btnSalvar.disabled) {
      if (modoEdicao) {
        btnSalvar.textContent = 'Salvar Alterações';
      } else {
        const total = Math.max(1, qtdPreenchidos || qtdCampos);
        btnSalvar.textContent = total === 1 ? 'Salvar Prateleira' : `Salvar ${total} Prateleiras`;
      }
    }
  }
}

function renderizarCamposSublocaisModal(valores = [''], modoEdicao = false, bloquearIdentificacao = false) {
  const container = document.getElementById('lista-sublocais-modal');
  if (!container) return;

  const lista = Array.isArray(valores) && valores.length > 0 ? valores : [''];
  const podeRemover = !modoEdicao && lista.length > 1;
  const classesInput = bloquearIdentificacao
    ? 'bg-slate-100 text-slate-500 cursor-not-allowed opacity-75'
    : 'bg-slate-50';

  container.innerHTML = lista
    .map((valor, idx) => {
      const placeholder = idx === 0 ? 'Ex: Prateleira 1 ou Gaveta Superior' : `Ex: Prateleira ${idx + 1}`;
      const rotulo = modoEdicao ? 'Prateleira ou Gaveta *' : `Prateleira / Gaveta ${idx + 1} *`;
      return `
        <div class="linha-sublocal-modal flex items-end gap-2">
          <div class="min-w-0 flex-1">
            <label class="block text-[10px] font-bold text-slate-500 uppercase mb-0.5">${rotulo}</label>
            <input
              type="text"
              required
              ${bloquearIdentificacao ? 'disabled' : ''}
              value="${escaparAttr(valor)}"
              placeholder="${placeholder}"
              oninput="limparErroModalLocal(); atualizarResumoPrateleirasModal(${modoEdicao})"
              class="input-sublocal-modal w-full px-3.5 py-2 ${classesInput} border border-slate-200 rounded-xl text-xs focus:outline-none focus:border-brandBlue"
            >
          </div>
          ${
            podeRemover
              ? `<button type="button" onclick="removerCampoPrateleiraModal(this)" title="Remover campo" aria-label="Remover prateleira ${idx + 1}" class="w-9 h-[34px] shrink-0 inline-flex items-center justify-center rounded-xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 transition">
                   <i class="ph-bold ph-trash text-sm"></i>
                 </button>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  const btnAdicionar = document.getElementById('btn-adicionar-prateleira');
  const badgeContador = document.getElementById('contador-prateleiras-modal');
  const dica = document.getElementById('dica-multiplas-prateleiras');
  const labelSecao = document.getElementById('label-prateleiras-modal');

  if (btnAdicionar) btnAdicionar.classList.toggle('hidden', modoEdicao);
  if (badgeContador) badgeContador.classList.toggle('hidden', modoEdicao);
  if (dica) dica.classList.toggle('hidden', modoEdicao);
  if (labelSecao) {
    labelSecao.textContent = modoEdicao ? 'Identificação da Prateleira *' : 'Prateleiras ou Gavetas *';
  }

  atualizarResumoPrateleirasModal(modoEdicao);
}

function adicionarCampoPrateleiraModal(valorInicial = '') {
  limparErroModalLocal();
  const idEdit = String(document.getElementById('local-id-edit')?.value || '').trim();
  if (idEdit) return;

  const atuais = obterValoresSublocaisInputs();
  atuais.push(typeof valorInicial === 'string' ? valorInicial : '');
  renderizarCamposSublocaisModal(atuais, false);

  const inputs = document.querySelectorAll('#lista-sublocais-modal .input-sublocal-modal');
  const ultimo = inputs[inputs.length - 1];
  if (ultimo) ultimo.focus();
}

function removerCampoPrateleiraModal(botao) {
  limparErroModalLocal();
  const linha = botao?.closest?.('.linha-sublocal-modal');
  const linhas = Array.from(document.querySelectorAll('#lista-sublocais-modal .linha-sublocal-modal'));
  if (linhas.length <= 1) return;

  const idxRemover = linhas.indexOf(linha);
  const atuais = obterValoresSublocaisInputs();
  const filtrados = atuais.filter((_, idx) => idx !== idxRemover);
  renderizarCamposSublocaisModal(filtrados.length > 0 ? filtrados : [''], false);
}

function validarDadosPrateleiraWeb(nomeLocal, tipoLocal, sublocal, ambiente) {
  const tipoSemAcento = removerAcentosLocal(String(tipoLocal || '').trim().toLowerCase());
  if (tipoSemAcento !== 'armario' && tipoSemAcento !== 'geladeira') {
    return {
      valido: false,
      mensagem: "Tipo de local inválido. Selecione exclusivamente 'Armário' ou 'Geladeira'."
    };
  }
  const tipoNorm = tipoSemAcento === 'geladeira' ? 'geladeira' : 'armário';
  const nome = String(nomeLocal || '').replace(/\s+/g, ' ').trim();
  const sub = expandirAbreviacaoLocal(sublocal);
  const amb = String(ambiente || obterAmbientePadraoPorTipo(tipoNorm)).replace(/\s+/g, ' ').trim();

  if (!nome || !sub || !amb) {
    return {
      valido: false,
      mensagem: 'Preencha o nome do armário/geladeira, o ambiente e todas as prateleiras informadas.'
    };
  }

  if (/corredor|\brua\b|alameda|galp[aã]o/i.test(`${nome} ${sub} ${amb}`)) {
    return {
      valido: false,
      mensagem: 'Informe um nome válido correspondente a um armário ou geladeira.'
    };
  }

  return {
    valido: true,
    nome_local: nome,
    tipo_local: tipoNorm,
    sublocal_compartimento: sub,
    localizacao_ambiente: amb,
    local_descricao: montarDescricaoLocal(nome, sub)
  };
}

function gerarIdLocalSemColisao(nomeLocal, sublocal, descCanonica, idsReservados = new Set()) {
  const idBase = gerarIdCanonicoLocal(nomeLocal, sublocal);
  const chaveDesc = normalizarChaveComparacao(descCanonica);

  const existeColisao = (candidato) => {
    const candLower = candidato.toLowerCase();
    if (idsReservados.has(candLower)) return true;
    return locaisAtuais.some(
      (l) =>
        (String(l.id_local_armazenamento || '').toLowerCase() === candLower ||
          (l.ids_aws_vinculados || []).some((id) => String(id).toLowerCase() === candLower)) &&
        normalizarChaveComparacao(l.nome) !== chaveDesc
    );
  };

  let idFinal = idBase;
  let tentativa = 1;
  while (existeColisao(idFinal)) {
    idFinal = `${idBase}_${Date.now().toString(36).slice(-4)}_${tentativa}`;
    tentativa += 1;
  }
  idsReservados.add(idFinal.toLowerCase());
  return idFinal;
}

function buscarLocalPorId(idLocal) {
  const alvo = String(idLocal || '').trim();
  if (!alvo) return null;
  return (
    locaisAtuais.find(
      (l) =>
        String(l.id_local_armazenamento) === alvo ||
        (l.ids_aws_vinculados || []).includes(alvo)
    ) || null
  );
}

async function sincronizarLocaisComAws() {
  const icone = document.getElementById('icone-sync-locais');
  if (icone) icone.classList.add('animate-spin');

  try {
    const dados = await carregarDadosEstoqueAws();
    lotesAtuaisAws = dados.lotes;
    locaisAtuais = dados.locaisReconciliados;
    renderizarGridLocais();
  } catch (erro) {
    exibirAlertaLocais(`Não foi possível carregar os locais: ${erro.message}`, 'erro');
  } finally {
    if (icone) icone.classList.remove('animate-spin');
  }
}

function limparFiltrosLocais() {
  const buscaEl = document.getElementById('busca-local');
  const tipoEl = document.getElementById('filtro-tipo-local');
  const ocupEl = document.getElementById('filtro-ocupacao-local');
  if (buscaEl) buscaEl.value = '';
  if (tipoEl) tipoEl.value = 'TODOS';
  if (ocupEl) ocupEl.value = 'TODOS';
  renderizarGridLocais();
}

function renderizarGridLocais() {
  const termo = removerAcentosLocal(String(document.getElementById('busca-local')?.value || '').trim().toLowerCase());
  const tipoFiltro = document.getElementById('filtro-tipo-local')?.value || 'TODOS';
  const ocupacaoFiltro = document.getElementById('filtro-ocupacao-local')?.value || 'TODOS';

  const moveisUnicos = new Set(
    locaisAtuais.map((l) => removerAcentosLocal(String(l.nome_local || l.nome || '').trim().toLowerCase()))
  );
  const emUso = locaisAtuais.filter((l) => l.lotesAtivos > 0).length;
  const livres = locaisAtuais.length - emUso;

  const elMoveis = document.getElementById('stat-total-moveis');
  const elTotal = document.getElementById('stat-total-locais');
  const elEmUso = document.getElementById('stat-em-uso');
  const elLivres = document.getElementById('stat-livres');
  if (elMoveis) elMoveis.textContent = moveisUnicos.size;
  if (elTotal) elTotal.textContent = locaisAtuais.length;
  if (elEmUso) elEmUso.textContent = emUso;
  if (elLivres) elLivres.textContent = livres;

  const filtrados = locaisAtuais.filter((loc) => {
    const textoBusca = removerAcentosLocal(
      `${loc.nome || ''} ${loc.nome_local || ''} ${loc.sublocal_compartimento || ''} ${loc.ambiente || ''}`.toLowerCase()
    );
    const matchTermo = !termo || textoBusca.includes(termo);
    const matchTipo = tipoFiltro === 'TODOS' || loc.tipo_local === tipoFiltro;
    const matchOcupacao =
      ocupacaoFiltro === 'TODOS' ||
      (ocupacaoFiltro === 'EM_USO' && loc.lotesAtivos > 0) ||
      (ocupacaoFiltro === 'LIVRES' && loc.lotesAtivos === 0);
    return matchTermo && matchTipo && matchOcupacao;
  });

  const grid = document.getElementById('grid-locais-armazenamento');
  if (!grid) return;

  if (filtrados.length === 0) {
    grid.innerHTML = `
      <div class="lg:col-span-2 bg-white p-8 rounded-2xl border border-slate-200 text-center text-slate-500 text-xs font-medium">
        Nenhum local encontrado. Clique em <strong>Novo Local</strong> para cadastrar um armário ou geladeira com suas prateleiras.
      </div>
    `;
    return;
  }

  const gruposMap = new Map();
  filtrados.forEach((loc) => {
    const chaveMovel = removerAcentosLocal(String(loc.nome_local || 'Outros Compartimentos').trim().toLowerCase());
    if (!gruposMap.has(chaveMovel)) {
      gruposMap.set(chaveMovel, {
        nomeMovel: loc.nome_local || 'Outros Compartimentos',
        compartimentos: []
      });
    }
    gruposMap.get(chaveMovel).compartimentos.push(loc);
  });

  grid.innerHTML = Array.from(gruposMap.values())
    .map((grupo) => {
      const { nomeMovel, compartimentos } = grupo;
      const primeiro = compartimentos[0];
      const ehGeladeira = primeiro.tipo_local === 'geladeira';
      const totalLotesMovel = compartimentos.reduce((acc, c) => acc + (c.lotesAtivos || 0), 0);
      const totalUnidadesMovel = compartimentos.reduce((acc, c) => acc + (c.unidadesTotais || 0), 0);

      const compartimentosHtml = compartimentos
        .map((loc) => {
          const idsLocSet = new Set(
            (loc.ids_aws_vinculados || [loc.id_local_armazenamento]).map((id) => String(id).toLowerCase())
          );
          const lotesNaPrateleira = lotesAtuaisAws.filter((l) => {
            const idLoteLoc = String(l.id_local_armazenamento || '').toLowerCase();
            if (idLoteLoc && idsLocSet.has(idLoteLoc)) return true;
            return normalizarChaveComparacao(l.localArmazenamento) === normalizarChaveComparacao(loc.nome);
          });

          const temLotes = localPossuiProdutos(loc);
          const listaItensHtml =
            lotesNaPrateleira.length > 0
              ? lotesNaPrateleira
                  .map(
                    (l) => `
                    <div class="flex items-center justify-between gap-2 py-1 px-2 rounded-lg bg-white border border-slate-200/80 text-[11px]">
                      <span class="font-semibold text-brandBlue truncate min-w-0 flex-1" title="${escaparAttr(l.nomeProduto)}">${escaparHtml(l.nomeProduto)}</span>
                      <span class="text-slate-600 font-bold shrink-0">${l.quantidadeAtual} un.</span>
                    </div>
                  `
                  )
                  .join('')
              : `<p class="text-[11px] text-slate-500 py-1">Espaço vazio no momento.</p>`;

          const idAttr = escaparAttr(loc.id_local_armazenamento);
          const botaoEdicao = temLotes
            ? `<button type="button" data-local-id="${idAttr}" onclick="abrirModalEditarLocalById(this.dataset.localId)" class="inline-flex items-center justify-center gap-1 py-1 px-2.5 rounded-lg bg-pastelBlue/70 hover:bg-pastelBlue text-brandBlue border border-blue-200 font-bold text-[11px] cursor-not-allowed transition" title="Edição bloqueada enquanto houver itens guardados neste local">
                 <i class="ph-bold ph-lock-key"></i> Editar
               </button>`
            : `<button type="button" data-local-id="${idAttr}" onclick="abrirModalEditarLocalById(this.dataset.localId)" class="inline-flex items-center justify-center gap-1 py-1 px-2.5 rounded-lg bg-pastelBlue/70 hover:bg-pastelBlue text-brandBlue border border-blue-200 font-bold text-[11px] transition" title="Editar local">
                 <i class="ph-bold ph-pencil-simple"></i> Editar
               </button>`;

          const botaoExclusao = temLotes
            ? `<button type="button" data-local-id="${idAttr}" onclick="tentarExcluirLocalComLotesById(this.dataset.localId)" class="inline-flex items-center justify-center gap-1 py-1 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] cursor-not-allowed transition" title="Exclusão bloqueada enquanto houver itens guardados neste local">
                 <i class="ph-bold ph-lock-key"></i> Excluir
               </button>`
            : `<button type="button" data-local-id="${idAttr}" onclick="abrirModalExcluirLocalById(this.dataset.localId)" class="inline-flex items-center justify-center gap-1 py-1 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-[11px] transition" title="Excluir local">
                 <i class="ph-bold ph-trash"></i> Excluir
               </button>`;

          return `
            <div class="rounded-xl bg-slate-50 border border-slate-200/90 p-3 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    <h4 class="text-xs font-extrabold text-brandBlue truncate" title="${escaparAttr(loc.sublocal_compartimento)}">${escaparHtml(loc.sublocal_compartimento)}</h4>
                    <span class="px-2 py-0.5 rounded-md text-[10px] font-bold ${temLotes ? 'bg-pastelGreen text-emerald-900' : 'bg-white border border-slate-200 text-slate-500'}">
                      ${temLotes ? `${loc.lotesAtivos} lote(s) • ${loc.unidadesTotais} un.` : 'Livre (0 un.)'}
                    </span>
                  </div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  ${botaoEdicao}
                  ${botaoExclusao}
                </div>
              </div>

              <details class="group rounded-lg bg-white border border-slate-200/80 overflow-hidden">
                <summary class="flex items-center justify-between gap-2 px-2.5 py-1.5 cursor-pointer list-none text-[11px] font-semibold text-slate-600 hover:bg-slate-50 transition">
                  <span>${temLotes ? (lotesNaPrateleira.length === 1 ? 'Ver 1 item guardado' : `Ver ${lotesNaPrateleira.length} itens guardados`) : 'Espaço livre (0 itens)'}</span>
                  <i class="ph-bold ph-caret-down text-slate-400 transition-transform group-open:rotate-180"></i>
                </summary>
                <div class="px-2.5 pb-2 pt-1.5 border-t border-slate-200/70 space-y-1 max-h-36 overflow-y-auto">
                  ${listaItensHtml}
                </div>
              </details>
            </div>
          `;
        })
        .join('');

      return `
        <article class="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
            <div class="flex items-center gap-2.5 min-w-0 flex-1">
              <div class="w-10 h-10 rounded-xl ${ehGeladeira ? 'bg-pastelBlue text-brandBlue' : 'bg-pastelYellow text-yellow-800'} flex items-center justify-center shrink-0">
                <i class="ph-fill ${ehGeladeira ? 'ph-thermometer-cold' : 'ph-archive-box'} text-xl"></i>
              </div>
              <div class="min-w-0 flex-1">
                <span class="text-[10px] font-bold uppercase text-slate-400 block truncate">${escaparHtml(primeiro.ambiente)}</span>
                <h3 class="text-sm font-extrabold text-brandBlue truncate" title="${escaparAttr(nomeMovel)}">${escaparHtml(nomeMovel)}</h3>
                <span class="text-[11px] text-slate-500 font-medium">${compartimentos.length} ${compartimentos.length === 1 ? 'prateleira / gaveta' : 'prateleiras / gavetas'}</span>
              </div>
            </div>

            <div class="flex items-center gap-2 shrink-0">
              <span class="px-2 py-1 rounded-lg text-[10px] font-bold ${totalLotesMovel > 0 ? 'bg-pastelGreen text-emerald-900' : 'bg-slate-100 text-slate-600'}">
                ${totalLotesMovel} lotes • ${totalUnidadesMovel} un.
              </span>
              <button type="button" data-local-id="${escaparAttr(primeiro.id_local_armazenamento)}" onclick="abrirModalAdicionarNoMovel(this.dataset.localId)" class="inline-flex items-center gap-1 py-1 px-2.5 rounded-lg bg-pastelGreen hover:bg-[#b5ead5] text-emerald-900 border border-emerald-200 font-bold text-[11px] transition" title="Adicionar novas prateleiras neste equipamento">
                <i class="ph-bold ph-plus"></i> Prateleira
              </button>
            </div>
          </div>

          <div class="space-y-2.5">
            ${compartimentosHtml}
          </div>
        </article>
      `;
    })
    .join('');
}

function abrirModalNovoLocal(preenchimento = null) {
  limparErroModalLocal();
  const temPreenchimento = preenchimento && typeof preenchimento === 'object' && preenchimento.nome_local;
  const movelComProdutos = Boolean(temPreenchimento && movelPossuiProdutos(preenchimento.nome_local));

  document.getElementById('titulo-modal-local').textContent = temPreenchimento
    ? `Adicionar Prateleiras em ${preenchimento.nome_local}`
    : 'Novo Local';
  document.getElementById('subtitulo-modal-local').textContent = temPreenchimento
    ? 'Informe uma ou mais novas prateleiras ou gavetas para este equipamento.'
    : 'Cadastre um armário ou geladeira com uma ou mais prateleiras e gavetas.';

  document.getElementById('local-id-edit').value = '';
  document.getElementById('local-nome-movel').value = temPreenchimento ? preenchimento.nome_local : '';
  document.getElementById('local-tipo').value =
    temPreenchimento && preenchimento.tipo_local === 'geladeira' ? 'geladeira' : 'armário';
  document.getElementById('local-ambiente').value = temPreenchimento
    ? preenchimento.ambiente || obterAmbientePadraoPorTipo(preenchimento.tipo_local)
    : 'Despensa Principal';

  renderizarCamposSublocaisModal([''], false, false);
  if (movelComProdutos) {
    aplicarBloqueioCamposModalLocal({
      bloquearCabecalho: true,
      bloquearIdentificacao: false,
      bloquearSalvar: false,
      mensagemAviso:
        'Este equipamento possui produtos armazenados. Tipo, ambiente e nome estão bloqueados; informe apenas a nova prateleira.'
    });
  } else {
    aplicarBloqueioCamposModalLocal({
      bloquearCabecalho: false,
      bloquearIdentificacao: false,
      bloquearSalvar: false,
      mensagemAviso: ''
    });
  }
  atualizarResumoPrateleirasModal(false);
  abrirModal('modal-local-armazenamento');

  setTimeout(() => {
    const alvoFoco = temPreenchimento
      ? document.querySelector('#lista-sublocais-modal .input-sublocal-modal')
      : document.getElementById('local-nome-movel');
    if (alvoFoco && !alvoFoco.disabled) alvoFoco.focus();
  }, 50);
}

function abrirModalAdicionarNoMovel(idReferencia) {
  const loc = buscarLocalPorId(idReferencia);
  if (!loc) {
    abrirModalNovoLocal();
    return;
  }
  abrirModalNovoLocal({
    nome_local: loc.nome_local,
    tipo_local: loc.tipo_local,
    ambiente: loc.ambiente
  });
}

function abrirModalEditarLocalById(idLocal) {
  const loc = buscarLocalPorId(idLocal);
  if (!loc) {
    exibirAlertaLocais('Não foi possível localizar os dados da prateleira para edição.', 'erro');
    return;
  }
  limparErroModalLocal();
  const temProdutos = localPossuiProdutos(loc);

  document.getElementById('titulo-modal-local').textContent = `Editar ${loc.nome}`;
  document.getElementById('subtitulo-modal-local').textContent = temProdutos
    ? 'Este local possui produtos armazenados. Os dados estão bloqueados para edição.'
    : 'Atualize o nome, tipo, prateleira ou ambiente deste local.';
  document.getElementById('local-id-edit').value = loc.id_local_armazenamento;
  document.getElementById('local-nome-movel').value = loc.nome_local;
  document.getElementById('local-tipo').value = loc.tipo_local === 'geladeira' ? 'geladeira' : 'armário';
  document.getElementById('local-ambiente').value = loc.ambiente;

  renderizarCamposSublocaisModal([loc.sublocal_compartimento], true, temProdutos);
  if (temProdutos) {
    aplicarBloqueioCamposModalLocal({
      bloquearCabecalho: true,
      bloquearIdentificacao: true,
      bloquearSalvar: true,
      mensagemAviso: `Este local possui ${loc.lotesAtivos} lote(s) (${loc.unidadesTotais} unidade(s)). Tipo, ambiente, nome e identificação ficam bloqueados para edição enquanto houver produtos armazenados.`
    });
  } else {
    aplicarBloqueioCamposModalLocal({
      bloquearCabecalho: false,
      bloquearIdentificacao: false,
      bloquearSalvar: false,
      mensagemAviso: ''
    });
  }
  atualizarResumoPrateleirasModal(true);
  abrirModal('modal-local-armazenamento');
}

function abrirModalEditarLocal(locEncoded) {
  try {
    const loc = JSON.parse(decodeURIComponent(locEncoded));
    abrirModalEditarLocalById(loc.id_local_armazenamento);
  } catch {
    exibirAlertaLocais('Não foi possível abrir o local para edição.', 'erro');
  }
}

async function salvarLocalAws(event) {
  event.preventDefault();
  limparErroModalLocal();

  const idEdit = String(document.getElementById('local-id-edit').value || '').trim();
  if (idEdit) {
    const locCheck = buscarLocalPorId(idEdit);
    if (localPossuiProdutos(locCheck)) {
      exibirErroModalLocal(
        'Não é possível editar tipo, ambiente, nome ou identificação enquanto houver produtos armazenados neste local.'
      );
      return;
    }
  }
  const nomeLocal = String(document.getElementById('local-nome-movel').value || '').trim();
  const tipoLocal = document.getElementById('local-tipo').value;
  const ambiente = String(document.getElementById('local-ambiente').value || '').trim();
  const sublocaisBrutos = obterValoresSublocaisModal().filter(Boolean);

  if (!nomeLocal || sublocaisBrutos.length === 0) {
    exibirErroModalLocal('Informe o nome do armário/geladeira e pelo menos uma prateleira ou gaveta.');
    return;
  }

  const validados = [];
  const chavesFormulario = new Set();

  for (const subItem of sublocaisBrutos) {
    const val = validarDadosPrateleiraWeb(nomeLocal, tipoLocal, subItem, ambiente);
    if (!val.valido) {
      exibirErroModalLocal(val.mensagem);
      return;
    }

    const chaveNorm = normalizarChaveComparacao(val.local_descricao);
    if (chavesFormulario.has(chaveNorm)) {
      exibirErroModalLocal(
        `A prateleira "${val.sublocal_compartimento}" foi informada mais de uma vez neste formulário.`
      );
      return;
    }
    chavesFormulario.add(chaveNorm);

    const locEditando = idEdit ? buscarLocalPorId(idEdit) : null;
    const idsIgnorar = new Set(
      locEditando
        ? [locEditando.id_local_armazenamento, ...(locEditando.ids_aws_vinculados || [])].map((id) =>
            String(id).toLowerCase()
          )
        : []
    );

    const jaExisteNoCatalogo = locaisAtuais.some(
      (l) =>
        !idsIgnorar.has(String(l.id_local_armazenamento).toLowerCase()) &&
        normalizarChaveComparacao(l.nome) === chaveNorm
    );
    if (jaExisteNoCatalogo) {
      exibirErroModalLocal(`Já existe uma prateleira cadastrada como "${val.local_descricao}".`);
      return;
    }

    validados.push(val);
  }

  const btn = document.getElementById('btn-salvar-local');
  btn.disabled = true;
  const usuarioWeb = obterUsuarioWebLocais();

  try {
    if (idEdit) {
      const item = validados[0];
      const locAnterior = buscarLocalPorId(idEdit);
      btn.textContent = 'Salvando...';

      const resp = await executarAcaoEstoqueAws({
        acao: 'cadastrar_local',
        id_local_armazenamento: idEdit,
        nome_local: item.nome_local,
        sublocal_compartimento: item.sublocal_compartimento,
        tipo_local: item.tipo_local,
        localizacao_ambiente: item.localizacao_ambiente,
        local_descricao: item.local_descricao,
        id_usuario: usuarioWeb
      });
      if (!resp?.sucesso) {
        throw new Error(resp?.mensagem || resp?.erro || 'Não foi possível atualizar a prateleira.');
      }

      let lotesAtualizados = 0;
      if (locAnterior && normalizarChaveComparacao(locAnterior.nome) !== normalizarChaveComparacao(item.local_descricao)) {
        const idsVinculados = new Set(
          (locAnterior.ids_aws_vinculados || [idEdit]).map((id) => String(id).toLowerCase())
        );
        const lotesParaAtualizar = lotesAtuaisAws.filter((l) => {
          const idLoteLoc = String(l.id_local_armazenamento || '').toLowerCase();
          if (idLoteLoc && idsVinculados.has(idLoteLoc)) return true;
          return normalizarChaveComparacao(l.localArmazenamento) === normalizarChaveComparacao(locAnterior.nome);
        });

        for (const lote of lotesParaAtualizar) {
          const loteLimpo = sanitizarLoteParaAwsWeb(lote);
          await executarAcaoEstoqueAws({
            acao: 'cadastrar_lote',
            lote: {
              ...loteLimpo,
              id_local_armazenamento: idEdit,
              local_descricao: item.local_descricao,
              quantidade_inicial_pacote: Number(lote.quantidade_inicial_pacote ?? lote.quantidadeAtual ?? 0),
              eh_transferencia_interna: true
            },
            id_usuario: usuarioWeb
          });
          lotesAtualizados += 1;
        }
      }

      fecharModal('modal-local-armazenamento');
      exibirAlertaLocais(
        lotesAtualizados > 0
          ? `Local "${item.local_descricao}" atualizado e ${lotesAtualizados} lote(s) sincronizado(s)!`
          : `Local "${resp.local?.local_descricao || item.local_descricao}" atualizado com sucesso!`,
        'sucesso'
      );
      await sincronizarLocaisComAws();
      return;
    }

    const idsReservados = new Set();
    let salvas = 0;
    const erros = [];

    for (let i = 0; i < validados.length; i += 1) {
      const item = validados[i];
      btn.textContent = validados.length > 1 ? `Salvando ${i + 1}/${validados.length}...` : 'Salvando...';
      const idLocalGerado = gerarIdLocalSemColisao(
        item.nome_local,
        item.sublocal_compartimento,
        item.local_descricao,
        idsReservados
      );

      try {
        const resp = await executarAcaoEstoqueAws({
          acao: 'cadastrar_local',
          id_local_armazenamento: idLocalGerado,
          nome_local: item.nome_local,
          sublocal_compartimento: item.sublocal_compartimento,
          tipo_local: item.tipo_local,
          localizacao_ambiente: item.localizacao_ambiente,
          local_descricao: item.local_descricao,
          id_usuario: usuarioWeb
        });
        if (resp?.sucesso) {
          salvas += 1;
        } else {
          erros.push(`${item.sublocal_compartimento}: ${resp?.mensagem || resp?.erro || 'erro ao salvar'}`);
        }
      } catch (err) {
        erros.push(`${item.sublocal_compartimento}: ${err.message}`);
      }
    }

    if (salvas === validados.length) {
      fecharModal('modal-local-armazenamento');
      exibirAlertaLocais(
        salvas === 1
          ? `Prateleira "${validados[0].local_descricao}" cadastrada com sucesso!`
          : `${salvas} prateleiras cadastradas em "${validados[0].nome_local}" com sucesso!`,
        'sucesso'
      );
      await sincronizarLocaisComAws();
    } else if (salvas > 0) {
      fecharModal('modal-local-armazenamento');
      exibirAlertaLocais(
        `${salvas} de ${validados.length} prateleira(s) salva(s). Falha em: ${erros.join('; ')}`,
        'aviso'
      );
      await sincronizarLocaisComAws();
    } else {
      exibirErroModalLocal(`Não foi possível salvar: ${erros.join('; ')}`);
    }
  } catch (erro) {
    exibirErroModalLocal(`Não foi possível salvar o local: ${erro.message}`);
  } finally {
    if (!edicaoLocalBloqueada) {
      btn.disabled = false;
    }
    atualizarResumoPrateleirasModal(Boolean(idEdit));
  }
}

function tentarExcluirLocalComLotesById(idLocal) {
  const loc = buscarLocalPorId(idLocal);
  const nome = loc ? loc.nome : 'este local';
  const qtd = Math.max(1, Number(loc?.lotesAtivos || 0));
  exibirAlertaLocais(
    `Não é possível excluir "${nome}" porque ainda existem ${qtd} lote(s) guardado(s) nele. Mova os produtos antes de excluir.`,
    'erro'
  );
}

function tentarExcluirLocalComLotes(nomeLocal, qtdLotes) {
  exibirAlertaLocais(
    `Não é possível excluir "${nomeLocal}" porque ainda existem ${qtdLotes} lote(s) guardado(s) nele. Mova os produtos antes de excluir.`,
    'erro'
  );
}

function abrirModalExcluirLocalById(idLocal) {
  const loc = buscarLocalPorId(idLocal);
  if (!loc) {
    exibirAlertaLocais('Prateleira não encontrada na lista atual.', 'erro');
    return;
  }
  if (localPossuiProdutos(loc)) {
    tentarExcluirLocalComLotesById(idLocal);
    return;
  }

  limparErroModalExcluir();
  document.getElementById('excluir-local-id').value = loc.id_local_armazenamento;
  document.getElementById('excluir-local-nome').textContent = loc.nome;
  document.getElementById('excluir-local-detalhe').textContent = `Ambiente: ${loc.ambiente} • Espaço livre (0 lotes ativos)`;
  abrirModal('modal-excluir-local');
}

async function confirmarExclusaoLocalAws() {
  limparErroModalExcluir();
  const idLocal = String(document.getElementById('excluir-local-id')?.value || '').trim();
  const loc = buscarLocalPorId(idLocal);
  if (!loc) {
    fecharModal('modal-excluir-local');
    exibirAlertaLocais('Prateleira não encontrada para exclusão.', 'erro');
    return;
  }

  const btn = document.getElementById('btn-confirmar-excluir-local');
  btn.disabled = true;
  btn.textContent = 'Excluindo...';

  const idsParaExcluir = Array.from(
    new Set([...(loc.ids_aws_vinculados || []), loc.id_local_armazenamento].filter(Boolean))
  );
  const descParaExcluir = loc.local_descricao_aws || loc.nome;
  const usuarioWeb = obterUsuarioWebLocais();

  try {
    for (const idAlvo of idsParaExcluir) {
      const resp = await executarAcaoEstoqueAws({
        acao: 'excluir_local',
        id_local_armazenamento: idAlvo,
        id_local: idAlvo,
        local_descricao: descParaExcluir,
        id_usuario: usuarioWeb
      });
      if (!resp?.sucesso) {
        throw new Error(resp?.mensagem || resp?.erro || 'Não foi possível excluir a prateleira na AWS.');
      }
    }

    fecharModal('modal-excluir-local');
    await sincronizarLocaisComAws();

    const idsSet = new Set(idsParaExcluir.map((id) => String(id).toLowerCase()));
    const aindaExiste = locaisAtuais.some(
      (item) =>
        idsSet.has(String(item.id_local_armazenamento).toLowerCase()) ||
        normalizarChaveComparacao(item.nome) === normalizarChaveComparacao(loc.nome)
    );

    if (aindaExiste) {
      exibirAlertaLocais(
        `A prateleira "${loc.nome}" continuou listada na AWS após a exclusão. Tente atualizar a lista.`,
        'erro'
      );
    } else {
      exibirAlertaLocais(`Prateleira "${loc.nome}" removida com sucesso.`, 'sucesso');
    }
  } catch (erro) {
    exibirErroModalExcluir(`Não foi possível excluir: ${erro.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sim, Excluir';
  }
}

window.sincronizarLocaisComAws = sincronizarLocaisComAws;
window.limparFiltrosLocais = limparFiltrosLocais;
window.renderizarGridLocais = renderizarGridLocais;
window.atualizarAmbientePadraoPorTipo = atualizarAmbientePadraoPorTipo;
window.limparErroModalLocal = limparErroModalLocal;
window.atualizarResumoPrateleirasModal = atualizarResumoPrateleirasModal;
window.adicionarCampoPrateleiraModal = adicionarCampoPrateleiraModal;
window.removerCampoPrateleiraModal = removerCampoPrateleiraModal;
window.abrirModalNovoLocal = abrirModalNovoLocal;
window.abrirModalAdicionarNoMovel = abrirModalAdicionarNoMovel;
window.abrirModalEditarLocalById = abrirModalEditarLocalById;
window.abrirModalEditarLocal = abrirModalEditarLocal;
window.salvarLocalAws = salvarLocalAws;
window.tentarExcluirLocalComLotesById = tentarExcluirLocalComLotesById;
window.tentarExcluirLocalComLotes = tentarExcluirLocalComLotes;
window.abrirModalExcluirLocalById = abrirModalExcluirLocalById;
window.confirmarExclusaoLocalAws = confirmarExclusaoLocalAws;

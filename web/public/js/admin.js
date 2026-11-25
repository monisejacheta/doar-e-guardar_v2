/**
 * Módulo Unificado de Administração e Integração AWS (Portal Web - Doar & Guardar)
 * Conecta todas as telas administrativas às tabelas reais do AWS DynamoDB via AWS Lambda.
 */

const URL_API_BASE_AWS = 'https://zqc7b27zwivnfyczo5kedb3vta0evazc.lambda-url.us-east-2.on.aws';
const URL_API_ESTOQUE_AWS = `${URL_API_BASE_AWS}/api/estoque`;
const CHAVE_SESSAO_ADMIN = 'dg_sessao_admin';
const CHAVE_HISTORICO_MENSAGERIA = 'dg_historico_mensageria_admin';

const MAPA_SINONIMOS_PRATELEIRAS = {
  'armário a - prat. 1': 'Armário A - Prateleira 1',
  'armario a - prat. 1': 'Armário A - Prateleira 1',
  'armario a - prateleira 1': 'Armário A - Prateleira 1',
  'armário a - prat. 2': 'Armário A - Prateleira 2',
  'armario a - prat. 2': 'Armário A - Prateleira 2',
  'armario a - prateleira 2': 'Armário A - Prateleira 2',
  'armário b - prat. 1': 'Armário B - Prateleira 1',
  'armario b - prat. 1': 'Armário B - Prateleira 1',
  'armario b - prateleira 1': 'Armário B - Prateleira 1',
  'armário b - prat. 2': 'Armário B - Prateleira 2',
  'armario b - prat. 2': 'Armário B - Prateleira 2',
  'armario b - prateleira 2': 'Armário B - Prateleira 2',
  'armário b - prat. 3': 'Armário B - Prateleira 3',
  'armario b - prat. 3': 'Armário B - Prateleira 3',
  'armario b - prateleira 3': 'Armário B - Prateleira 3',
  'geladeira 1 - prat. central': 'Geladeira 1 - Prateleira Central',
  'geladeira 1 - prateleira central': 'Geladeira 1 - Prateleira Central',
  'geladeira 1 - prat. superior': 'Geladeira 1 - Prateleira Superior',
  'geladeira 1 - prateleira superior': 'Geladeira 1 - Prateleira Superior',
  'despensa central - prat. 3': 'Armário Despensa - Prateleira 3',
  'despensa prateleira 1': 'Armário Despensa - Prateleira 1'
};

function escaparHtml(texto) {
  const div = document.createElement('div');
  div.textContent = texto ?? '';
  return div.innerHTML;
}

function removerAcentosTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function expandirAbreviacaoPrateleiraWeb(texto) {
  return String(texto || '')
    .trim()
    .replace(/\bPrat(?:\.|\b)\s*/gi, 'Prateleira ')
    .replace(/\s+/g, ' ')
    .trim();
}

function montarDescricaoPrateleiraWeb(nomeLocal, sublocal) {
  const nomeLimpo = String(nomeLocal || '').replace(/\s+/g, ' ').trim();
  const sublocalLimpo = expandirAbreviacaoPrateleiraWeb(sublocal);
  if (!nomeLimpo && !sublocalLimpo) return 'Armário A - Prateleira 1';
  if (!sublocalLimpo) return nomeLimpo;
  if (!nomeLimpo) return sublocalLimpo;
  return `${nomeLimpo} - ${sublocalLimpo}`;
}

function gerarIdLocalCanonicoWeb(nomeLocal, sublocal) {
  const base = removerAcentosTexto(`${nomeLocal || ''}_${sublocal || ''}`.toLowerCase())
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base ? `loc_${base}` : 'loc_armario_a_prateleira_1';
}

function normalizarNomePrateleira(nomeBruto) {
  if (!nomeBruto || typeof nomeBruto !== 'string') {
    return 'Armário A - Prateleira 1';
  }
  let limpo = expandirAbreviacaoPrateleiraWeb(nomeBruto);
  const chave = limpo.toLowerCase();
  if (MAPA_SINONIMOS_PRATELEIRAS[chave]) {
    return MAPA_SINONIMOS_PRATELEIRAS[chave];
  }
  if (limpo.toLowerCase().startsWith('despensa') && !limpo.toLowerCase().startsWith('armário')) {
    limpo = `Armário ${limpo}`;
  }
  return limpo;
}

/**
 * Valida a sessão ativa do Administrador (casadacrianca@adm)
 */
function verificarAutenticacaoAdmin() {
  try {
    const raw = localStorage.getItem(CHAVE_SESSAO_ADMIN);
    if (!raw) {
      window.location.replace('../../index.html#modal-login');
      return null;
    }
    const sessao = JSON.parse(raw);
    const roleSessao = String(sessao?.role || sessao?.nivel_acesso_permissao || '').toLowerCase();
    const emailSessao = String(sessao?.email || sessao?.email_usuario || '').toLowerCase();
    if (!sessao || roleSessao !== 'administrador' || emailSessao !== 'casadacrianca@adm') {
      localStorage.removeItem(CHAVE_SESSAO_ADMIN);
      window.location.replace('../../index.html#modal-login');
      return null;
    }
    return sessao;
  } catch (erro) {
    console.error('Erro ao validar sessão administrativa:', erro);
    window.location.replace('../../index.html#modal-login');
    return null;
  }
}

function realizarLogoutAdmin() {
  localStorage.removeItem(CHAVE_SESSAO_ADMIN);
  window.location.href = '../../index.html';
}

/**
 * Garante que os modais globais (como Acessibilidade igual ao index.html) existam na página
 */
function garantirModalAcessibilidadePadraoIndex() {
  if (!window.abrirModal) {
    window.abrirModal = function (id) {
      const modal = document.getElementById(id);
      if (!modal) return;
      const modalBox = modal.querySelector('div');
      modal.classList.remove('hidden');
      setTimeout(() => {
        modal.classList.remove('opacity-0');
        if (modalBox) modalBox.classList.remove('scale-95');
      }, 10);
    };
  }

  if (!window.fecharModal) {
    window.fecharModal = function (id) {
      const modal = document.getElementById(id);
      if (!modal) return;
      const modalBox = modal.querySelector('div');
      modal.classList.add('opacity-0');
      if (modalBox) modalBox.classList.add('scale-95');
      setTimeout(() => {
        modal.classList.add('hidden');
      }, 300);
    };
  }

  if (!document.getElementById('modal-configuracoes')) {
    const divModal = document.createElement('div');
    divModal.id = 'modal-configuracoes';
    divModal.className = 'hidden fixed inset-0 bg-brandBlue/40 backdrop-blur-sm z-50 flex items-center justify-center p-4 opacity-0 transition-opacity duration-300';
    divModal.innerHTML = `
      <div class="bg-white rounded-3xl shadow-xl max-w-sm w-full p-8 relative transform scale-95 transition-transform duration-300">
        <button type="button" onclick="fecharModal('modal-configuracoes')" class="absolute top-4 right-4 w-10 h-10 flex items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200 transition">
          <i class="ph ph-x text-xl"></i>
        </button>
        <div class="text-center mb-6">
          <i class="ph ph-sliders text-4xl text-brandBlue mb-2"></i>
          <h3 class="text-2xl font-bold text-brandBlue">Acessibilidade</h3>
          <p class="text-slate-500 text-sm mt-1">Ajuste a visualização do portal para a sua necessidade.</p>
        </div>
        <div class="space-y-4">
          <div class="p-4 bg-pastelBlue/30 rounded-2xl border border-pastelBlue">
            <p class="text-sm font-bold text-brandBlue mb-3">Recursos Visuais</p>
            <button type="button" onclick="alternarAltoContraste()" class="w-full flex items-center gap-3 px-4 py-3 bg-white rounded-xl text-blue-900 hover:bg-blue-50 transition mb-2 shadow-sm border border-slate-100 font-semibold text-sm">
              <i class="ph ph-moon text-xl"></i> Alternar Alto Contraste
            </button>
            <button type="button" onclick="alternarTamanhoFonte()" class="w-full flex items-center gap-3 px-4 py-3 bg-white rounded-xl text-blue-900 hover:bg-blue-50 transition shadow-sm border border-slate-100 font-semibold text-sm">
              <i class="ph ph-text-aa text-xl"></i> Aumentar / Ajustar Fonte
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(divModal);
  }
}

/**
 * Renderiza a Navbar Lateral Fixa idêntica ao padrão visual do index.html para o Administrador
 */
function renderizarSidebarAdmin(paginaAtiva) {
  const containerSidebar = document.getElementById('sidebar-admin-container');
  if (!containerSidebar) return;

  const sessao = verificarAutenticacaoAdmin();
  if (!sessao) return;

  garantirModalAcessibilidadePadraoIndex();

  const nomeExibicao = escaparHtml(sessao.nome || sessao.nome_usuario || 'Admin Casa da Criança');
  const emailExibicao = escaparHtml(sessao.email || sessao.email_usuario || 'casadacrianca@adm');

  const itensMenuAdmin = [
    { id: 'dashboard', href: './dashboard.html', icone: 'ph-chart-pie-slice', rotulo: 'Dashboard Admin' },
    { id: 'consulta-avancada', href: './consulta-avancada.html', icone: 'ph-barcode', rotulo: 'Estoque e Lotes' },
    { id: 'moderacao-campanhas', href: './moderacao-campanhas.html', icone: 'ph-seal-check', rotulo: 'Moderar Campanhas' },
    { id: 'locais-armazenamento', href: './locais-armazenamento.html', icone: 'ph-archive-box', rotulo: 'Armários e Geladeiras' },
    { id: 'relatorios', href: './relatorios.html', icone: 'ph-file-pdf', rotulo: 'Central de Relatórios' },
    { id: 'mensageria', href: './mensageria.html', icone: 'ph-whatsapp-logo', rotulo: 'Mensageria WhatsApp' }
  ];

  const linksAdminHtml = itensMenuAdmin.map((item) => {
    const ativo = item.id === paginaAtiva;
    const classesLink = ativo
      ? 'flex items-center gap-3 px-4 py-2.5 bg-white rounded-xl text-brandBlue shadow-sm font-bold transition hover:bg-blue-50 text-sm'
      : 'flex items-center gap-3 px-4 py-2.5 rounded-xl text-blue-900 hover:bg-white/60 transition font-medium text-sm';
    return `
      <a href="${item.href}" class="${classesLink}">
        <i class="ph ${item.icone} text-lg"></i> ${item.rotulo}
      </a>
    `;
  }).join('');

  containerSidebar.outerHTML = `
    <aside id="sidebar-admin-container" class="w-64 lg:w-72 bg-pastelBlue flex flex-col shadow-lg h-full flex-shrink-0 relative z-20">
      <div class="p-5 text-center border-b border-white/60 bg-white/30 relative">
        <button type="button" onclick="realizarLogoutAdmin()" class="absolute top-3.5 right-3.5 text-slate-500 hover:text-red-500 transition" aria-label="Sair da conta" title="Sair da conta">
          <i class="ph ph-sign-out text-xl"></i>
        </button>

        <div class="w-14 h-14 bg-white rounded-full flex items-center justify-center mx-auto mb-2.5 shadow-sm overflow-hidden border-2 border-white">
          <img src="../../public/assets/avatarPublico01.png" alt="Avatar do Administrador" class="w-full h-full object-cover">
        </div>
        <h2 class="text-base font-bold text-brandBlue leading-tight">${nomeExibicao}</h2>
        <div class="inline-flex items-center gap-1 mt-1 px-2.5 py-0.5 bg-indigo-100 text-indigo-900 rounded-full text-[11px] font-bold border border-indigo-200">
          <i class="ph-fill ph-shield-star"></i>
          <span>Administrador</span>
        </div>
        <p class="text-[11px] font-medium text-blue-900/75 mt-1 truncate" title="${emailExibicao}">${emailExibicao}</p>
      </div>

      <nav class="flex-1 px-4 py-4 space-y-1.5 overflow-y-auto" aria-label="Navegação Administrativa">
        <p class="px-3 text-[11px] font-bold uppercase tracking-wider text-blue-800/70">Páginas Públicas</p>
        <a href="../../index.html#inicio" class="flex items-center gap-3 px-4 py-2 rounded-xl text-blue-900 hover:bg-white/60 transition font-medium text-sm">
          <i class="ph ph-house text-lg"></i> Início
        </a>
        <a href="../../index.html#nossa-historia" class="flex items-center gap-3 px-4 py-2 rounded-xl text-blue-900 hover:bg-white/60 transition font-medium text-sm">
          <i class="ph ph-book-open text-lg"></i> Nossa História
        </a>
        <a href="../../index.html#como-doar" class="flex items-center gap-3 px-4 py-2 rounded-xl text-blue-900 hover:bg-white/60 transition font-medium text-sm">
          <i class="ph ph-map-pin text-lg"></i> Como e Onde Doar
        </a>

        <p class="px-3 pt-2.5 text-[11px] font-bold uppercase tracking-wider text-indigo-900/80">Painel Administrativo</p>
        ${linksAdminHtml}
      </nav>

      <div class="p-3.5 border-t border-white/60 space-y-2 bg-white/30">
        <button type="button" onclick="abrirModal('modal-configuracoes')" class="flex items-center justify-center gap-2 w-full py-2.5 bg-white rounded-xl text-blue-900 font-medium hover:bg-blue-50 transition shadow-sm text-sm">
          <i class="ph ph-gear text-lg"></i> Acessibilidade
        </button>

        <button type="button" onclick="realizarLogoutAdmin()" class="flex items-center justify-center gap-2 w-full py-2.5 bg-red-100 rounded-xl text-red-700 font-semibold hover:bg-red-200 transition shadow-sm text-sm">
          <i class="ph ph-sign-out text-lg"></i> Sair da Conta
        </button>
      </div>
    </aside>
  `;
}

/**
 * Calcula quantos dias restam para o vencimento do lote (FEFO)
 */
function calcularDiasRestantesValidade(dataValidadeStr) {
  if (!dataValidadeStr) return 999;
  const limpo = String(dataValidadeStr).trim().split('T')[0];
  let dataAlvo;
  if (limpo.includes('/')) {
    const p = limpo.split('/');
    dataAlvo = new Date(Number(p[2]), Number(p[1]) - 1, Number(p[0]), 23, 59, 59);
  } else {
    const p = limpo.split('-');
    if (p.length === 3) {
      dataAlvo = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 23, 59, 59);
    } else {
      dataAlvo = new Date(dataValidadeStr);
    }
  }
  if (isNaN(dataAlvo.getTime())) return 999;
  const hoje = new Date();
  return Math.ceil((dataAlvo.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
}

function classificarStatusFefo(diasRestantes) {
  if (diasRestantes < 0) {
    return { codigo: 'vencido', rotulo: 'Vencido (Bloqueado)', classeBadge: 'bg-red-100 text-red-800 border-red-200', prioridade: 0 };
  }
  if (diasRestantes <= 15) {
    return { codigo: 'critico', rotulo: `Vence em ${diasRestantes}d (Urgente)`, classeBadge: 'bg-red-50 text-red-700 border-red-200', prioridade: 1 };
  }
  if (diasRestantes <= 30) {
    return { codigo: 'atencao', rotulo: `Vence em ${diasRestantes}d (Atenção)`, classeBadge: 'bg-amber-100 text-amber-800 border-amber-200', prioridade: 2 };
  }
  return { codigo: 'seguro', rotulo: `${diasRestantes} dias (Regular)`, classeBadge: 'bg-emerald-100 text-emerald-800 border-emerald-200', prioridade: 3 };
}

function formatarDataBr(dataStr) {
  if (!dataStr) return '--/--/----';
  const limpo = String(dataStr).trim().split('T')[0];
  if (limpo.includes('/')) return limpo;
  const partes = limpo.split('-');
  if (partes.length === 3) {
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
  }
  const dt = new Date(dataStr);
  return !isNaN(dt.getTime()) ? dt.toLocaleDateString('pt-BR') : dataStr;
}

/**
 * Executa requisição POST para o backend serverless na AWS Lambda
 */
async function executarAcaoEstoqueAws(payload, rota = '/api/estoque') {
  const url = `${URL_API_BASE_AWS}${rota}`;
  const resposta = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok || dados.sucesso === false) {
    throw new Error(dados.mensagem || dados.erro || `Erro HTTP ${resposta.status} na AWS Lambda.`);
  }
  return dados;
}

/**
 * Reconcilia os locais de armazenamento reais de tb_locaisArmazenamento com os lotes de tb_lotesProdutos
 */
function obterLocaisArmazenamentoReconciliados(lotesNormalizados = [], locaisAwsBrutos = []) {
  const IDS_PLACEHOLDER_INVALIDOS = new Set(['', '0', 'loc_arm', 'loc_gel', 'loc_des']);
  const mapaPorChave = new Map();
  const mapaIdParaChave = new Map();

  const registrarNoMapa = (loc, idx) => {
    const descBruta = String(loc?.local_descricao || loc?.nome || '').trim();
    const nomeBruto = String(loc?.nome_local || '').trim();
    const subBruto = String(loc?.sublocal_compartimento || '').trim();

    let nomeCanonico = '';
    let nomeLocal = '';
    let sublocal = '';

    if (nomeBruto && subBruto) {
      nomeLocal = nomeBruto.replace(/\s+/g, ' ').trim();
      sublocal = expandirAbreviacaoPrateleiraWeb(subBruto);
      nomeCanonico = montarDescricaoPrateleiraWeb(nomeLocal, sublocal);
    } else {
      const baseDesc = descBruta || (nomeBruto ? `${nomeBruto} - Prateleira 1` : 'Armário A - Prateleira 1');
      nomeCanonico = normalizarNomePrateleira(baseDesc);
      const partes = nomeCanonico.split(' - ');
      nomeLocal = nomeBruto ? nomeBruto.replace(/\s+/g, ' ').trim() : (partes[0] || 'Armário');
      sublocal = subBruto ? expandirAbreviacaoPrateleiraWeb(subBruto) : (partes.slice(1).join(' - ') || 'Prateleira 1');
    }

    const chave = removerAcentosTexto(nomeCanonico.toLowerCase());
    const tipoRaw = removerAcentosTexto(String(loc?.tipo_local || loc?.tipo || '').trim().toLowerCase());
    const tipoCanon = tipoRaw.includes('geladeira')
      ? 'geladeira'
      : tipoRaw.includes('armario')
        ? 'armário'
        : (/geladeira|freezer|refrigerador/i.test(nomeLocal) ? 'geladeira' : 'armário');

    const idBruto = String(loc?.id_local_armazenamento || loc?.id || '').trim();
    const idFinal = idBruto || gerarIdLocalCanonicoWeb(nomeLocal, sublocal) || `loc_${idx + 1}`;
    const descAwsRaw = descBruta || nomeCanonico;

    if (!mapaPorChave.has(chave)) {
      mapaPorChave.set(chave, {
        id: idFinal,
        id_local_armazenamento: idFinal,
        ids_aws_vinculados: [idFinal],
        nome: nomeCanonico,
        local_descricao: nomeCanonico,
        local_descricao_aws: descAwsRaw,
        nome_local: nomeLocal,
        sublocal_compartimento: sublocal,
        tipo: tipoCanon === 'geladeira' ? 'geladeira' : 'armario',
        tipo_local: tipoCanon,
        ambiente: String(loc?.localizacao_ambiente || loc?.ambiente || (tipoCanon === 'geladeira' ? 'Cozinha Institucional' : 'Despensa Principal')).trim(),
        possui_lotes_ativos: Boolean(loc?.possui_lotes_ativos),
        origemAws: Boolean(idBruto),
        lotesAtivos: 0,
        unidadesTotais: 0,
        itensCriticosFefo: 0
      });
    } else {
      const existente = mapaPorChave.get(chave);
      if (!existente.ids_aws_vinculados.includes(idFinal)) {
        existente.ids_aws_vinculados.push(idFinal);
      }
      if (!existente.local_descricao_aws && descAwsRaw) {
        existente.local_descricao_aws = descAwsRaw;
      }
      if (loc?.possui_lotes_ativos) {
        existente.possui_lotes_ativos = true;
      }
    }

    mapaIdParaChave.set(idFinal.toLowerCase(), chave);
  };

  if (Array.isArray(locaisAwsBrutos)) {
    locaisAwsBrutos.forEach(registrarNoMapa);
  }

  lotesNormalizados.forEach((lote) => {
    if (lote.quantidadeAtual <= 0) return;

    const idLoteLoc = String(lote.id_local_armazenamento || '').trim();
    const idLoteLocLower = idLoteLoc.toLowerCase();
    let chave = null;

    if (!IDS_PLACEHOLDER_INVALIDOS.has(idLoteLocLower) && mapaIdParaChave.has(idLoteLocLower)) {
      chave = mapaIdParaChave.get(idLoteLocLower);
    }

    if (!chave) {
      const descExpandida = expandirAbreviacaoPrateleiraWeb(lote.localArmazenamento || lote.local_descricao || '');
      const chaveDireta = removerAcentosTexto(descExpandida.toLowerCase());
      if (descExpandida && mapaPorChave.has(chaveDireta)) {
        chave = chaveDireta;
      } else {
        const nomePrateleira = normalizarNomePrateleira(lote.localArmazenamento || lote.local_descricao);
        const chaveNorm = removerAcentosTexto(nomePrateleira.toLowerCase());
        if (!mapaPorChave.has(chaveNorm)) {
          registrarNoMapa({ local_descricao: nomePrateleira }, mapaPorChave.size);
        }
        chave = chaveNorm;
      }
    }

    const reg = mapaPorChave.get(chave);
    if (!reg) return;

    lote.localArmazenamento = reg.nome;
    lote.local_descricao = reg.local_descricao;
    if (!lote.id_local_armazenamento || IDS_PLACEHOLDER_INVALIDOS.has(idLoteLocLower)) {
      lote.id_local_armazenamento = reg.id_local_armazenamento;
    }

    reg.lotesAtivos += 1;
    reg.unidadesTotais += Number(lote.quantidadeAtual || 0);
    if (lote.diasRestantes <= 30) {
      reg.itensCriticosFefo += 1;
    }
  });

  return Array.from(mapaPorChave.values()).sort((a, b) =>
    a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true, sensitivity: 'base' })
  );
}

/**
 * Consulta todos os lotes (tb_lotesProdutos), locais (tb_locaisArmazenamento) e movimentações (tb_movimentacoes) na AWS
 */
async function carregarDadosEstoqueAws() {
  const [dadosEstoque, respMov, respLocais] = await Promise.all([
    executarAcaoEstoqueAws({ acao: 'consultar_estoque' }),
    executarAcaoEstoqueAws({ acao: 'consultar_movimentacoes' }).catch(() => ({ movimentacoes: [] })),
    executarAcaoEstoqueAws({ acao: 'listar_locais' }).catch(() => ({ locais: [] }))
  ]);

  const lotesBrutos = Array.isArray(dadosEstoque.lotes) ? dadosEstoque.lotes : [];
  const movsBrutas = Array.isArray(respMov.movimentacoes) ? respMov.movimentacoes : [];
  const locaisAwsBrutos = Array.isArray(respLocais.locais) ? respLocais.locais : [];

  const lotes = lotesBrutos
    .map((item) => {
      const idLote = String(item.id_lote_produto || item.id || item.idLote || '');
      const codigoLote = String(item.numero_codigo_lote || item.numeroLote || idLote || 'S/L');
      const ean = String(item.codigo_barra_produto || item.codigoBarras || 'SEM-EAN');
      const nomeProd = String(item.nome_produto || item.nomeProduto || item.nome || 'Alimento Cadastrado').trim();
      const marcaProd = String(item.marca_produto || item.marca || 'Institucional').trim();
      const categoriaProd = String(item.categoria || 'Grãos e Cereais').trim();
      const qtdAtual = Number(item.quantidade_atual_pacote ?? item.quantidadeAtual ?? item.quantidade ?? 0);
      const qtdInicial = Number(item.quantidade_inicial_pacote ?? item.quantidadeInicial ?? qtdAtual);
      const estoqueMin = Number(item.estoque_minimo_pacote ?? item.estoqueMinimo ?? 10);
      const unidade = String(item.unidade_medida_pacote || item.unidadeMedida || item.unidade || 'pacotes').trim();
      const dataValidade = String(item.data_validade_lote || item.dataValidade || '');
      const diasRestantes = calcularDiasRestantesValidade(dataValidade);
      const statusFefo = classificarStatusFefo(diasRestantes);
      const localCanonico = normalizarNomePrateleira(
        item.local_descricao || item.localArmazenamento || item.id_local_armazenamento || 'Armário A - Prateleira 1'
      );

      return {
        ...item,
        id_lote_produto: idLote,
        numero_codigo_lote: codigoLote,
        codigo_barra_produto: ean,
        nome_produto: nomeProd,
        marca_produto: marcaProd,
        quantidade_atual_pacote: qtdAtual,
        quantidade_inicial_pacote: qtdInicial,
        estoque_minimo_pacote: estoqueMin,
        unidade_medida_pacote: unidade,
        data_validade_lote: dataValidade,
        local_descricao: localCanonico,
        id: idLote,
        codigoLote,
        codigoBarras: ean,
        nomeProduto: nomeProd,
        marca: marcaProd,
        categoria: categoriaProd,
        quantidadeAtual: qtdAtual,
        unidadeMedida: unidade,
        dataValidade,
        dataValidadeFormatada: formatarDataBr(dataValidade),
        diasRestantes,
        statusFefo,
        localArmazenamento: localCanonico,
        estoqueMinimo: estoqueMin
      };
    })
    .filter((lote) => lote.quantidadeAtual > 0)
    .sort((a, b) => a.diasRestantes - b.diasRestantes);

  const mapaProdutos = new Map();
  lotes.forEach((lote) => {
    const chave = lote.nomeProduto.toLowerCase();
    if (!mapaProdutos.has(chave)) {
      mapaProdutos.set(chave, {
        nomeProduto: lote.nomeProduto,
        marca: lote.marca,
        codigoBarras: lote.codigoBarras,
        categoria: lote.categoria,
        unidadeMedida: lote.unidadeMedida,
        quantidadeTotal: 0,
        estoqueMinimo: lote.estoqueMinimo,
        lotesCount: 0,
        menorValidadeDias: lote.diasRestantes
      });
    }
    const prod = mapaProdutos.get(chave);
    prod.quantidadeTotal += lote.quantidadeAtual;
    prod.lotesCount += 1;
    if (lote.diasRestantes < prod.menorValidadeDias) {
      prod.menorValidadeDias = lote.diasRestantes;
    }
  });

  const produtosAgrupados = Array.from(mapaProdutos.values());
  const produtosAbaixoMinimo = produtosAgrupados.filter((p) => p.quantidadeTotal < p.estoqueMinimo);
  const lotesVencendo30d = lotes.filter((l) => l.diasRestantes >= 0 && l.diasRestantes <= 30);
  const lotesVencidos = lotes.filter((l) => l.diasRestantes < 0);
  const totalUnidades = lotes.reduce((acc, l) => acc + l.quantidadeAtual, 0);

  const locaisReconciliados = obterLocaisArmazenamentoReconciliados(lotes, locaisAwsBrutos);

  const movimentacoes = movsBrutas.map((m) => {
    const idMov = String(m.id_movimentacao_estoque || m.id_movimentacao || m.id || `mov_${Math.random().toString(36).substring(2, 7)}`);
    const operacaoRaw = String(m.operacao || m.tipo_operacao || m.tipo || 'ENTRADA').toUpperCase();
    const qtdMov = Number(m.quantidade_movimentada_pacote ?? m.qtd ?? m.quantidade ?? 0);
    const localMov = normalizarNomePrateleira(m.local_descricao || m.local || m.localArmazenamento || 'Armário A - Prateleira 1');
    const motivoMov = String(m.justificativa_detalhe || m.motivo_saida || m.justificativa || m.motivo || 'Operação auditada na AWS');
    const respMov = String(m.id_usuario_responsavel || m.responsavel || 'casadacrianca@adm');
    const dataMov = String(m.data_hora_movimentacao || m.data || m.dataHora || '');

    return {
      ...m,
      id: idMov,
      tipo: operacaoRaw,
      nomeProduto: String(m.nome_produto || m.nome || m.nomeProduto || 'Alimento'),
      codigoLote: String(m.numero_codigo_lote || m.lote || 'S/L'),
      quantidade: qtdMov,
      unidadeMedida: String(m.unidade_medida_pacote || m.unidadeMedida || 'pacotes'),
      localArmazenamento: localMov,
      motivo: motivoMov,
      responsavel: respMov,
      dataHora: dataMov,
      dataHoraFormatada: dataMov ? new Date(dataMov).toLocaleString('pt-BR') : '--'
    };
  });

  return {
    lotes,
    movimentacoes,
    locaisReconciliados,
    produtosAgrupados,
    produtosAbaixoMinimo,
    metricas: {
      totalLotesAtivos: lotes.length,
      totalUnidades: Math.round(totalUnidades * 100) / 100,
      totalProdutosDistintos: produtosAgrupados.length,
      qtdAbaixoMinimo: produtosAbaixoMinimo.length,
      qtdVencendo30d: lotesVencendo30d.length,
      qtdVencidos: lotesVencidos.length,
      totalLocaisAtivos: locaisReconciliados.length
    }
  };
}

/**
 * Serializa e desserializa metadados de campanha nos campos oficiais do _crud_campanhas da AWS:
 * (titulo, meta, descricao, itens_necessarios, responsavel, status_aprovacao, data_fim)
 */
function extrairMetaRecebidoParecer(textoBruto) {
  const texto = String(textoBruto || '');
  const matchRecebido = texto.match(/\[RECEBIDO:(\d+)\]/);
  const matchParecer = texto.match(/\[PARECER:(.*?)\]/);
  const matchInicio = texto.match(/\[INICIO:(.*?)\]/);
  const matchColetas = texto.match(/\[COLETAS:(.*?)\]/);
  const matchItens = texto.match(/\[ITENS:([^\]]*)\]/);

  let itensJson = null;
  if (matchItens && matchItens[1]) {
    try {
      const parsed = JSON.parse(decodeURIComponent(matchItens[1]));
      if (Array.isArray(parsed) && parsed.length > 0) {
        itensJson = parsed;
      }
    } catch (_) {
      itensJson = null;
    }
  }

  const textoLimpo = texto
    .replace(/\[RECEBIDO:\d+\]/g, '')
    .replace(/\[PARECER:.*?\]/g, '')
    .replace(/\[INICIO:.*?\]/g, '')
    .replace(/\[COLETAS:.*?\]/g, '')
    .replace(/\[ITENS:[^\]]*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    textoLimpo,
    recebido: matchRecebido ? Number(matchRecebido[1]) : null,
    parecer: matchParecer ? matchParecer[1].trim() : '',
    inicio: matchInicio ? matchInicio[1].trim() : '',
    coletas: matchColetas ? matchColetas[1].trim() : '',
    itensJson
  };
}

function sanitizarListaItensCampanha(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .map((it) => {
      const nome = String(it?.nome || it?.item || '').trim();
      if (!nome) return null;
      const meta = Math.max(1, parseInt(it?.meta ?? it?.qtd ?? 1, 10) || 1);
      const temRecebido = it?.recebido !== null && it?.recebido !== undefined && it?.recebido !== '';
      const valRecebido = temRecebido ? Number(it.recebido) : null;
      return {
        nome,
        meta,
        recebido: (valRecebido !== null && Number.isFinite(valRecebido))
          ? Math.max(0, Math.round(valRecebido))
          : null
      };
    })
    .filter(Boolean);
}

function extrairItensDetalhadosCampanha(textoBruto, metaTotalFallback = 50, recebidoFallback = null) {
  const parsed = extrairMetaRecebidoParecer(textoBruto);
  if (Array.isArray(parsed.itensJson) && parsed.itensJson.length > 0) {
    const sanitizados = sanitizarListaItensCampanha(parsed.itensJson);
    if (sanitizados.length > 0) return sanitizados;
  }

  const limpo = parsed.textoLimpo;
  if (!limpo) {
    return [{
      nome: 'Alimentos Não Perecíveis',
      meta: Math.max(1, Number(metaTotalFallback) || 50),
      recebido: (recebidoFallback !== null && Number.isFinite(Number(recebidoFallback)))
        ? Math.max(0, Math.round(Number(recebidoFallback)))
        : null
    }];
  }

  const regexItem = /(.+?)\(\s*(\d+)\s*un\.?\s*\)(?:\s*,\s*|$)/gi;
  const encontrados = [];
  let match;
  let ultimoIndice = 0;

  while ((match = regexItem.exec(limpo)) !== null) {
    const nome = String(match[1] || '').replace(/^,\s*/, '').trim();
    const meta = Math.max(1, parseInt(match[2], 10) || 1);
    if (nome) {
      encontrados.push({ nome, meta, recebido: null });
    }
    ultimoIndice = regexItem.lastIndex;
  }

  const restante = limpo.slice(ultimoIndice).replace(/^,\s*/, '').trim();
  if (restante && encontrados.length > 0) {
    encontrados.push({ nome: restante, meta: 1, recebido: null });
  }

  if (encontrados.length === 1) {
    encontrados[0].recebido = (recebidoFallback !== null && Number.isFinite(Number(recebidoFallback)))
      ? Math.max(0, Math.round(Number(recebidoFallback)))
      : null;
    return encontrados;
  }

  if (encontrados.length > 1) {
    return encontrados;
  }

  return [{
    nome: limpo,
    meta: Math.max(1, Number(metaTotalFallback) || 50),
    recebido: (recebidoFallback !== null && Number.isFinite(Number(recebidoFallback)))
      ? Math.max(0, Math.round(Number(recebidoFallback)))
      : null
  }];
}

function montarItensComMetadados(itemFoco, arrecadadoUnidades, parecerTecnico = '', dataInicio = '', coletas = '', itensDetalhados = []) {
  const itensSanitizados = sanitizarListaItensCampanha(itensDetalhados);
  let base = String(itemFoco || '')
    .replace(/\[RECEBIDO:\d+\]/g, '')
    .replace(/\[PARECER:.*?\]/g, '')
    .replace(/\[INICIO:.*?\]/g, '')
    .replace(/\[COLETAS:.*?\]/g, '')
    .replace(/\[ITENS:[^\]]*\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (itensSanitizados.length > 1 || (!base && itensSanitizados.length > 0)) {
    base = itensSanitizados.map((it) => `${it.nome} (${it.meta} un.)`).join(', ');
  } else if (!base) {
    base = 'Alimentos Não Perecíveis';
  }

  const totalNum = Number(arrecadadoUnidades);
  const recebidoSeguro = Number.isFinite(totalNum) ? Math.max(0, Math.round(totalNum)) : 0;

  const partes = [base];
  if (coletas) partes.push(`[COLETAS:${String(coletas).replace(/[\[\]]/g, '').trim()}]`);
  if (itensSanitizados.length > 0) partes.push(`[ITENS:${encodeURIComponent(JSON.stringify(itensSanitizados))}]`);
  partes.push(`[RECEBIDO:${recebidoSeguro}]`);
  if (dataInicio) partes.push(`[INICIO:${String(dataInicio).split('T')[0]}]`);
  if (parecerTecnico) partes.push(`[PARECER:${String(parecerTecnico).replace(/[\[\]]/g, '')}]`);
  return partes.join(' ');
}

function normalizarObjetoCampanha(c) {
  const jaNormalizada = Boolean(c.__normalizada);
  const id = String(c.id_campanha || c.id_campanha_doacao || c.idCampanha || c.id || `camp_${Date.now()}`);
  const statusBruto = String(c.status_aprovacao || c.status_campanha || c.status || 'Pendente de Análise').toLowerCase();
  let statusCodigo = 'pendente';
  let statusRotuloDb = 'Pendente de Análise';

  if (statusBruto.includes('aprov') || statusBruto.includes('ativ')) {
    statusCodigo = 'aprovada';
    statusRotuloDb = 'Aprovada';
  } else if (statusBruto.includes('reprov') || statusBruto.includes('recus')) {
    statusCodigo = 'reprovada';
    statusRotuloDb = 'Reprovada';
  } else if (statusBruto.includes('encerr') || statusBruto.includes('finaliz') || statusBruto.includes('conclu')) {
    statusCodigo = 'encerrada';
    statusRotuloDb = 'Encerrada';
  }

  const parsedItens = extrairMetaRecebidoParecer(c.itens_necessarios || c.itemFoco || '');
  const metaBruta = (jaNormalizada && c.metaUnidades !== undefined)
    ? c.metaUnidades
    : (c.meta ?? c.metaUnidades ?? 50);
  const matchMeta = String(metaBruta).match(/\d+/);
  let metaNumero = matchMeta ? (parseInt(matchMeta[0], 10) || 50) : 50;

  const recebidoBrutoInicial = (jaNormalizada && c.arrecadadoUnidades !== undefined && c.arrecadadoUnidades !== null)
    ? Math.max(0, Math.round(Number(c.arrecadadoUnidades) || 0))
    : (parsedItens.recebido !== null
      ? Math.max(0, Math.round(Number(parsedItens.recebido) || 0))
      : null);

  const itensDetalhados = ((jaNormalizada || Array.isArray(c.itensDetalhados)) && Array.isArray(c.itensDetalhados) && c.itensDetalhados.length > 0)
    ? sanitizarListaItensCampanha(c.itensDetalhados)
    : extrairItensDetalhadosCampanha(c.itens_necessarios || c.itemFoco || '', metaNumero, recebidoBrutoInicial);

  if (itensDetalhados.length > 1) {
    const somaMetasItens = itensDetalhados.reduce((acc, it) => acc + it.meta, 0);
    if (somaMetasItens > 0) metaNumero = somaMetasItens;
  }

  const itemFoco = (jaNormalizada && c.itemFoco)
    ? String(c.itemFoco).replace(/\[COLETAS:.*?\]/g, '').replace(/\[ITENS:[^\]]*\]/g, '').trim()
    : (parsedItens.textoLimpo || (itensDetalhados.length > 1
      ? itensDetalhados.map((it) => `${it.nome} (${it.meta} un.)`).join(', ')
      : (itensDetalhados[0]?.nome || c.itemFoco || 'Alimentos Não Perecíveis')));

  let arrecadadoUnidades = 0;
  const possuiRecebidoPorItem = itensDetalhados.some((it) => it.recebido !== null);
  if (jaNormalizada && c.arrecadadoUnidades !== undefined && c.arrecadadoUnidades !== null) {
    arrecadadoUnidades = Math.max(0, Math.round(Number(c.arrecadadoUnidades) || 0));
  } else if (Array.isArray(parsedItens.itensJson) && possuiRecebidoPorItem) {
    arrecadadoUnidades = itensDetalhados.reduce((acc, it) => acc + (Number(it.recebido) || 0), 0);
  } else if (parsedItens.recebido !== null) {
    arrecadadoUnidades = Math.max(0, Math.round(Number(parsedItens.recebido) || 0));
  } else {
    arrecadadoUnidades = Math.max(0, Math.round(Number(c.arrecadadoUnidades ?? c.quantidade_arrecadada ?? 0) || 0));
  }

  const titulo = c.titulo || c.nome_campanha || 'Campanha Solidária';
  const descricao = c.descricao || c.objetivo_descricao_campanha || '';
  const dataInicioRaw = (jaNormalizada && c.dataInicio)
    ? c.dataInicio
    : (parsedItens.inicio || c.data_inicio_campanha || c.criadoEm || new Date().toISOString().split('T')[0]);
  const dataInicio = String(dataInicioRaw).split('T')[0];
  const dataLimite = c.data_fim || c.data_termino_campanha || c.dataLimite || '2026-12-31';
  const criadorNome = c.responsavel || c.nome_proponente || c.criadorNome || 'Doador Comunitário';
  const coletas = (jaNormalizada && c.coletas !== undefined)
    ? String(c.coletas || '')
    : parsedItens.coletas;
  const parecer = (jaNormalizada && c.parecerTecnico !== undefined)
    ? String(c.parecerTecnico || '')
    : (parsedItens.parecer || c.justificativa_parecer_tecnico || c.parecerTecnico || '');

  const diferencaMeta = arrecadadoUnidades - metaNumero;
  const percentualAtingido = metaNumero > 0 ? Math.round((arrecadadoUnidades / metaNumero) * 100) : 0;

  return {
    ...c,
    __normalizada: true,
    id_campanha: id,
    id_campanha_doacao: id,
    idCampanha: id,
    titulo,
    nome_campanha: titulo,
    descricao,
    objetivo_descricao_campanha: descricao,
    itemFoco,
    itensDetalhados,
    coletas,
    metaUnidades: metaNumero,
    arrecadadoUnidades,
    diferencaMeta,
    percentualAtingido,
    dataInicio,
    dataLimite,
    data_fim: dataLimite,
    criadorNome,
    responsavel: criadorNome,
    status: statusCodigo,
    status_aprovacao: statusRotuloDb,
    status_campanha: statusRotuloDb,
    parecerTecnico: parecer,
    criadoEm: c.atualizado_em || c.criada_em || dataInicio
  };
}

/**
 * Carrega todas as campanhas reais de tb_campanhasDoacoes na AWS
 */
async function carregarCampanhasReconciliadas() {
  const respCamp = await executarAcaoEstoqueAws({ acao: 'listar_campanhas' });
  const campanhasAws = Array.isArray(respCamp.campanhas) ? respCamp.campanhas : [];

  return campanhasAws
    .map((c) => normalizarObjetoCampanha(c))
    .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
}

/**
 * Cria ou atualiza uma campanha diretamente no AWS DynamoDB (tb_campanhasDoacoes)
 */
async function salvarOuModerarCampanhaAdmin(campanha, ehNova = false) {
  const normalizada = normalizarObjetoCampanha(campanha);
  const itensCodificados = montarItensComMetadados(
    normalizada.itemFoco,
    normalizada.arrecadadoUnidades,
    normalizada.parecerTecnico,
    normalizada.dataInicio,
    normalizada.coletas,
    normalizada.itensDetalhados
  );

  const payload = {
    acao: ehNova ? 'cadastrar_campanha' : 'atualizar_campanha',
    id_campanha: normalizada.id_campanha,
    id_campanha_doacao: normalizada.id_campanha_doacao,
    titulo: normalizada.titulo,
    meta: String(normalizada.metaUnidades),
    descricao: normalizada.descricao,
    itens_necessarios: itensCodificados,
    responsavel: normalizada.responsavel,
    status_aprovacao: normalizada.status_aprovacao,
    data_fim: normalizada.data_fim
  };

  const resp = await executarAcaoEstoqueAws(payload);
  const lista = await carregarCampanhasReconciliadas();
  if (resp && resp.campanha) {
    const campResp = normalizarObjetoCampanha(resp.campanha);
    const idx = lista.findIndex((c) => c.idCampanha === campResp.idCampanha);
    if (idx >= 0) lista[idx] = campResp;
    else lista.unshift(campResp);
  }
  return lista;
}

async function excluirCampanhaAdmin(idCampanha) {
  await executarAcaoEstoqueAws({
    acao: 'excluir_campanha',
    id_campanha: idCampanha,
    id_campanha_doacao: idCampanha
  });
  return await carregarCampanhasReconciliadas();
}

// Exporta funções globalmente
window.URL_API_BASE_AWS = URL_API_BASE_AWS;
window.URL_API_ESTOQUE_AWS = URL_API_ESTOQUE_AWS;
window.CHAVE_SESSAO_ADMIN = CHAVE_SESSAO_ADMIN;
window.CHAVE_HISTORICO_MENSAGERIA = CHAVE_HISTORICO_MENSAGERIA;
window.escaparHtml = escaparHtml;
window.removerAcentosTexto = removerAcentosTexto;
window.expandirAbreviacaoPrateleiraWeb = expandirAbreviacaoPrateleiraWeb;
window.montarDescricaoPrateleiraWeb = montarDescricaoPrateleiraWeb;
window.gerarIdLocalCanonicoWeb = gerarIdLocalCanonicoWeb;
window.normalizarNomePrateleira = normalizarNomePrateleira;
window.verificarAutenticacaoAdmin = verificarAutenticacaoAdmin;
window.realizarLogoutAdmin = realizarLogoutAdmin;
window.renderizarSidebarAdmin = renderizarSidebarAdmin;
window.calcularDiasRestantesValidade = calcularDiasRestantesValidade;
window.classificarStatusFefo = classificarStatusFefo;
window.formatarDataBr = formatarDataBr;
window.executarAcaoEstoqueAws = executarAcaoEstoqueAws;
window.obterLocaisArmazenamentoReconciliados = obterLocaisArmazenamentoReconciliados;
window.carregarDadosEstoqueAws = carregarDadosEstoqueAws;
window.carregarCampanhasReconciliadas = carregarCampanhasReconciliadas;
window.salvarOuModerarCampanhaAdmin = salvarOuModerarCampanhaAdmin;
window.excluirCampanhaAdmin = excluirCampanhaAdmin;

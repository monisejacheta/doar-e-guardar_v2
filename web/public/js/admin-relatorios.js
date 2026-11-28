/**
 * Central de Relatórios, Gráficos e Métricas (Portal Web - Doar & Guardar)
 * Conectado em tempo real aos dados da AWS, com suporte a relatório completo consolidado,
 * gráficos alinhados e exportação vetorial própria em PDF (admin-relatorios-pdf.js) e CSV.
 */

if (typeof window !== 'undefined' && typeof window.escaparHtml !== 'function') {
  window.escaparHtml = function (texto) {
    const div = document.createElement('div');
    div.textContent = texto ?? '';
    return div.innerHTML;
  };
}

let dadosAwsRelatorio = null;
let categoriasAwsRelatorio = [];
let campanhasAwsRelatorio = [];
let logsAuditoriaAws = [];
let doadoresAwsRelatorio = [];
let instituicoesAwsRelatorio = [];

let ultimoPacoteRelatorio = null;
let linhasExportacaoCsv = [];
let ultimoResumoTextoWhatsApp = '';

let graficoPrincipalInstancia = null;
let graficoSecundarioInstancia = null;
let observadorContrasteInicializado = false;

const PALETA_CORES = [
  '#1E3A8A', '#10B981', '#F59E0B', '#DC2626',
  '#3B82F6', '#059669', '#D97706', '#6366F1',
  '#0EA5E9', '#8B5CF6', '#EC4899', '#64748B'
];

const CATEGORIAS_PADRAO_SISTEMA = [
  'Grãos e Cereais',
  'Laticínios',
  'Massas e Padaria',
  'Óleos e Temperos',
  'Enlatados e Conservas',
  'Bebidas e Sucos',
  'Higiene e Limpeza',
  'Outros Alimentos'
];

function formatarNumero(val) {
  return Number(val || 0).toLocaleString('pt-BR');
}

function escaparTextoSeguro(texto) {
  if (typeof escaparHtml === 'function') return escaparHtml(texto);
  if (typeof window !== 'undefined' && typeof window.escaparHtml === 'function') return window.escaparHtml(texto);
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escaparJsArg(texto) {
  return escaparTextoSeguro(
    String(texto ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r|\n/g, ' ')
  );
}

function hexParaRgbaWeb(hex, alpha) {
  const limpo = String(hex || '#1E3A8A').replace('#', '');
  if (limpo.length !== 6) return `rgba(30, 58, 138, ${alpha})`;
  const r = parseInt(limpo.slice(0, 2), 16);
  const g = parseInt(limpo.slice(2, 4), 16);
  const b = parseInt(limpo.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return `rgba(30, 58, 138, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Converte strings ISO ou DD/MM/AAAA (com ou sem hora) para YYYY-MM-DD para comparação de intervalo.
 */
function normalizarDataIsoComparacao(dataStr) {
  if (!dataStr) return '';
  const bruto = String(dataStr).trim();
  if (!bruto || bruto === '--' || bruto === '--/--/----') return '';

  const isoMatch = bruto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const brMatch = bruto.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brMatch) {
    return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }

  const dt = new Date(bruto);
  if (!Number.isNaN(dt.getTime())) {
    const ano = dt.getFullYear();
    const mes = String(dt.getMonth() + 1).padStart(2, '0');
    const dia = String(dt.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  }
  return '';
}

function dentroDoPeriodo(dataStr, inicio, fim) {
  if (!inicio && !fim) return true;
  const iso = normalizarDataIsoComparacao(dataStr);
  if (!iso) return false;
  if (inicio && iso < inicio) return false;
  if (fim && iso > fim) return false;
  return true;
}

function formatarDataHoraCompacta(dataStr) {
  if (!dataStr || dataStr === '--') return '--';
  const bruto = String(dataStr).trim();

  // Já está no formato DD/MM/AAAA HH:MM(:SS)
  const matchBr = bruto.match(/^(\d{2}\/\d{2}\/\d{4})(?:[,\s]+(\d{2}:\d{2}))?/);
  if (matchBr) {
    return matchBr[2] ? `${matchBr[1]} ${matchBr[2]}` : matchBr[1];
  }

  const matchIso = bruto.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}))?/);
  if (matchIso) {
    const dataPt = `${matchIso[3]}/${matchIso[2]}/${matchIso[1]}`;
    return matchIso[4] ? `${dataPt} ${matchIso[4]}` : dataPt;
  }

  const dt = new Date(bruto);
  if (!Number.isNaN(dt.getTime())) {
    const dia = String(dt.getDate()).padStart(2, '0');
    const mes = String(dt.getMonth() + 1).padStart(2, '0');
    const ano = dt.getFullYear();
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return `${dia}/${mes}/${ano} ${hh}:${mm}`;
  }
  return bruto;
}

function chaveOrdenacaoData(dataStr) {
  if (!dataStr || dataStr === '--') return 0;
  const isoMatch = String(dataStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (isoMatch) {
    return new Date(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3]),
      Number(isoMatch[4] || 0),
      Number(isoMatch[5] || 0),
      Number(isoMatch[6] || 0)
    ).getTime();
  }
  const brMatch = String(dataStr).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[,\s]+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (brMatch) {
    return new Date(
      Number(brMatch[3]),
      Number(brMatch[2]) - 1,
      Number(brMatch[1]),
      Number(brMatch[4] || 0),
      Number(brMatch[5] || 0),
      Number(brMatch[6] || 0)
    ).getTime();
  }
  const dt = new Date(dataStr);
  return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
}

function formatarTelefoneBr(tel) {
  const digitos = String(tel || '').replace(/\D/g, '');
  if (!digitos) return '--';
  if (digitos.length === 13 && digitos.startsWith('55')) {
    return `+55 (${digitos.slice(2, 4)}) ${digitos.slice(4, 9)}-${digitos.slice(9)}`;
  }
  if (digitos.length === 12 && digitos.startsWith('55')) {
    return `+55 (${digitos.slice(2, 4)}) ${digitos.slice(4, 8)}-${digitos.slice(8)}`;
  }
  if (digitos.length === 11) {
    return `(${digitos.slice(0, 2)}) ${digitos.slice(2, 7)}-${digitos.slice(7)}`;
  }
  if (digitos.length === 10) {
    return `(${digitos.slice(0, 2)}) ${digitos.slice(2, 6)}-${digitos.slice(6)}`;
  }
  return digitos;
}

function formatarDocumentoBr(doc) {
  const bruto = String(doc || '').trim();
  if (!bruto) return '--';
  const dig = bruto.replace(/\D/g, '');
  if (dig.length === 11) {
    return `${dig.slice(0, 3)}.${dig.slice(3, 6)}.${dig.slice(6, 9)}-${dig.slice(9)}`;
  }
  if (dig.length === 14) {
    return `${dig.slice(0, 2)}.${dig.slice(2, 5)}.${dig.slice(5, 8)}/${dig.slice(8, 12)}-${dig.slice(12)}`;
  }
  return bruto;
}

function formatarDataBrSegura(dataStr) {
  if (typeof formatarDataBr === 'function') return formatarDataBr(dataStr);
  if (typeof window !== 'undefined' && typeof window.formatarDataBr === 'function') return window.formatarDataBr(dataStr);
  const iso = normalizarDataIsoComparacao(dataStr);
  if (!iso) return '--/--/----';
  const p = iso.split('-');
  return `${p[2]}/${p[1]}/${p[0]}`;
}

function mesclarTodasCategoriasAlimentos(lotes = [], categoriasAws = []) {
  const mapa = new Map();
  const registrar = (nomeBruto) => {
    const nome = String(nomeBruto || '').trim();
    if (!nome) return;
    const chave = nome.toLowerCase();
    if (!mapa.has(chave)) {
      mapa.set(chave, nome);
    }
  };

  if (Array.isArray(categoriasAws)) {
    categoriasAws.forEach((c) => {
      if (typeof c === 'string') registrar(c);
      else registrar(c?.nome_categoria || c?.nome || c?.categoria);
    });
  }

  if (Array.isArray(lotes)) {
    lotes.forEach((l) => registrar(l?.categoria));
  }

  if (mapa.size === 0) {
    CATEGORIAS_PADRAO_SISTEMA.forEach(registrar);
  }

  return Array.from(mapa.values()).sort((a, b) =>
    a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })
  );
}

function construirMapaCategoriasProdutos(lotes = []) {
  const porLote = new Map();
  const porEan = new Map();
  const porNome = new Map();

  (Array.isArray(lotes) ? lotes : []).forEach((l) => {
    const cat = String(l?.categoria || '').trim();
    if (!cat) return;
    const codLote = String(l.codigoLote || l.numero_codigo_lote || '').trim().toLowerCase();
    const ean = String(l.codigoBarras || l.codigo_barra_produto || '').trim().toLowerCase();
    const nome = String(l.nomeProduto || l.nome_produto || '').trim().toLowerCase();
    if (codLote && codLote !== 's/l') porLote.set(codLote, cat);
    if (ean && ean !== 'sem-ean') porEan.set(ean, cat);
    if (nome) porNome.set(nome, cat);
  });

  return { porLote, porEan, porNome };
}

function resolverCategoriaMovimentacao(mov, mapaCat) {
  const direta = String(mov?.categoria || '').trim();
  if (direta) return direta;
  if (!mapaCat) return '';

  const codLote = String(mov?.codigoLote || mov?.numero_codigo_lote || '').trim().toLowerCase();
  if (codLote && mapaCat.porLote.has(codLote)) return mapaCat.porLote.get(codLote);

  const ean = String(mov?.codigo_barra_produto || mov?.codigoBarras || '').trim().toLowerCase();
  if (ean && mapaCat.porEan.has(ean)) return mapaCat.porEan.get(ean);

  const nome = String(mov?.nomeProduto || mov?.nome_produto || '').trim().toLowerCase();
  if (nome && mapaCat.porNome.has(nome)) return mapaCat.porNome.get(nome);

  return '';
}

function resumirDetalheAuditoria(detalheBruto) {
  const texto = String(detalheBruto ?? '').trim();
  if (!texto) return 'Operação registrada no sistema';
  if (texto.startsWith('{') && texto.endsWith('}')) {
    try {
      const obj = JSON.parse(texto);
      const partes = [];
      if (obj.nome_produto || obj.nomeProduto) partes.push(obj.nome_produto || obj.nomeProduto);
      if (obj.titulo) partes.push(`Campanha: ${obj.titulo}`);
      if (obj.nome_local || obj.local_descricao) partes.push(`Local: ${obj.local_descricao || obj.nome_local}`);
      if (obj.nome_categoria) partes.push(`Categoria: ${obj.nome_categoria}`);
      if (obj.quantidade_movimentada_pacote !== undefined) partes.push(`${obj.quantidade_movimentada_pacote} un.`);
      if (obj.justificativa_detalhe || obj.motivo_saida) partes.push(obj.justificativa_detalhe || obj.motivo_saida);
      if (partes.length > 0) return partes.join(' — ');
    } catch (_) {
      // mantém texto bruto caso não seja JSON válido
    }
  }
  return texto;
}

function obterEstadoFiltrosRelatorio() {
  const tipo = document.getElementById('tipo-relatorio')?.value || 'COMPLETO';
  const local = document.getElementById('relatorio-prateleira')?.value || 'TODAS';
  const categoria = document.getElementById('relatorio-categoria')?.value || 'TODAS';
  const dataInicio = document.getElementById('relatorio-data-inicio')?.value || '';
  const dataFim = document.getElementById('relatorio-data-fim')?.value || '';
  const tipoGrafico = document.getElementById('tipo-grafico-preferido')?.value || 'bar';

  const temFiltroAtivo = (
    tipo !== 'COMPLETO' ||
    local !== 'TODAS' ||
    categoria !== 'TODAS' ||
    Boolean(dataInicio) ||
    Boolean(dataFim)
  );

  let periodoRotulo = 'Todo o histórico';
  if (dataInicio && dataFim) periodoRotulo = `${formatarDataBrSegura(dataInicio)} até ${formatarDataBrSegura(dataFim)}`;
  else if (dataInicio) periodoRotulo = `A partir de ${formatarDataBrSegura(dataInicio)}`;
  else if (dataFim) periodoRotulo = `Até ${formatarDataBrSegura(dataFim)}`;

  return {
    tipo,
    local,
    categoria,
    dataInicio,
    dataFim,
    tipoGrafico,
    temFiltroAtivo,
    localRotulo: local === 'TODAS' ? 'Todos os locais' : local,
    categoriaRotulo: categoria === 'TODAS' ? 'Todas as categorias' : categoria,
    periodoRotulo
  };
}

function limparFiltrosRelatorio() {
  const elTipo = document.getElementById('tipo-relatorio');
  const elLocal = document.getElementById('relatorio-prateleira');
  const elCat = document.getElementById('relatorio-categoria');
  const elInicio = document.getElementById('relatorio-data-inicio');
  const elFim = document.getElementById('relatorio-data-fim');

  if (elTipo) elTipo.value = 'COMPLETO';
  if (elLocal) elLocal.value = 'TODAS';
  if (elCat) elCat.value = 'TODAS';
  if (elInicio) elInicio.value = '';
  if (elFim) elFim.value = '';

  renderizarRelatorioSelecionado();
}

function selecionarTipoRelatorioRapido(codigoTipo) {
  const elTipo = document.getElementById('tipo-relatorio');
  if (!elTipo) return;
  elTipo.value = codigoTipo;
  renderizarRelatorioSelecionado();
}

function criarContextoBase(filtros) {
  const lotes = Array.isArray(dadosAwsRelatorio?.lotes) ? dadosAwsRelatorio.lotes : [];
  const movimentacoes = Array.isArray(dadosAwsRelatorio?.movimentacoes) ? dadosAwsRelatorio.movimentacoes : [];
  const locaisReconciliados = Array.isArray(dadosAwsRelatorio?.locaisReconciliados) ? dadosAwsRelatorio.locaisReconciliados : [];

  const todasCategorias = categoriasAwsRelatorio.length > 0
    ? categoriasAwsRelatorio
    : mesclarTodasCategoriasAlimentos(lotes, []);

  const lotesFiltrados = lotes.filter((l) =>
    (filtros.local === 'TODAS' || l.localArmazenamento === filtros.local) &&
    (filtros.categoria === 'TODAS' || l.categoria === filtros.categoria)
  );

  const mapaCatProdutos = construirMapaCategoriasProdutos(lotes);

  return {
    filtros,
    lotes,
    lotesFiltrados,
    movimentacoes,
    locaisReconciliados,
    todasCategorias,
    mapaCatProdutos
  };
}

function contarProdutosAbaixoMinimo(lotesLista) {
  const mapa = new Map();
  (Array.isArray(lotesLista) ? lotesLista : []).forEach((l) => {
    const chave = String(l.nomeProduto || '').toLowerCase();
    if (!mapa.has(chave)) {
      mapa.set(chave, {
        nomeProduto: l.nomeProduto,
        categoria: l.categoria,
        quantidadeTotal: 0,
        estoqueMinimo: Number(l.estoqueMinimo || 10),
        lotesCount: 0
      });
    }
    const item = mapa.get(chave);
    item.quantidadeTotal += Number(l.quantidadeAtual || 0);
    item.lotesCount += 1;
  });
  const prods = Array.from(mapa.values()).sort((a, b) => {
    const defA = Math.max(0, a.estoqueMinimo - a.quantidadeTotal);
    const defB = Math.max(0, b.estoqueMinimo - b.quantidadeTotal);
    if (defB !== defA) return defB - defA;
    return a.nomeProduto.localeCompare(b.nomeProduto, 'pt-BR', { sensitivity: 'base' });
  });
  return {
    prods,
    criticos: prods.filter((p) => p.quantidadeTotal < p.estoqueMinimo)
  };
}

// ==========================================
// CONSTRUTORES PUROS DAS 11 SEÇÕES
// ==========================================

function construirSecaoVisaoGeral(ctx) {
  const { filtros, lotesFiltrados, todasCategorias } = ctx;
  const totalUnidades = lotesFiltrados.reduce((acc, l) => acc + l.quantidadeAtual, 0);
  const { criticos } = contarProdutosAbaixoMinimo(lotesFiltrados);
  const vencendo = lotesFiltrados.filter((l) => l.diasRestantes <= 30).length;

  const categoriasEscopo = filtros.categoria === 'TODAS'
    ? mesclarTodasCategoriasAlimentos(lotesFiltrados, todasCategorias)
    : [filtros.categoria];

  const resumoCats = categoriasEscopo.map((cat) => {
    const lotesCat = lotesFiltrados.filter((l) => l.categoria === cat);
    const prodsUnicos = new Set(lotesCat.map((l) => l.nomeProduto.toLowerCase())).size;
    const qtd = lotesCat.reduce((acc, l) => acc + l.quantidadeAtual, 0);
    const perc = totalUnidades > 0 ? Math.round((qtd / totalUnidades) * 100) : 0;
    const situacao = qtd > 0 ? 'Em estoque' : 'Sem estoque';
    return { cat, prodsUnicos, lotesCount: lotesCat.length, qtd, perc, situacao };
  }).sort((a, b) => {
    if (b.qtd !== a.qtd) return b.qtd - a.qtd;
    return a.cat.localeCompare(b.cat, 'pt-BR', { sensitivity: 'base' });
  });

  const totalProdutosUnicos = new Set(lotesFiltrados.map((l) => l.nomeProduto.toLowerCase())).size;
  const categoriasComEstoque = resumoCats.filter((r) => r.qtd > 0).length;

  const vencOk = lotesFiltrados.filter((l) => l.diasRestantes > 30).length;
  const vencAtencao = lotesFiltrados.filter((l) => l.diasRestantes >= 0 && l.diasRestantes <= 30).length;
  const vencVencido = lotesFiltrados.filter((l) => l.diasRestantes < 0).length;

  const colunas = [
    { titulo: 'Categoria', larguraPdf: 76, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Produtos Distintos', larguraPdf: 36, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Lotes Ativos', larguraPdf: 34, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Quantidade Total', larguraPdf: 42, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Participação', larguraPdf: 35, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Situação', larguraPdf: 50, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true }
  ];

  const linhas = resumoCats.map((r) => [
    r.cat,
    String(r.prodsUnicos),
    String(r.lotesCount),
    `${formatarNumero(r.qtd)} un.`,
    `${r.perc}%`,
    r.situacao
  ]);

  const linhaTotal = [
    'TOTAL GERAL',
    String(totalProdutosUnicos),
    String(lotesFiltrados.length),
    `${formatarNumero(totalUnidades)} un.`,
    totalUnidades > 0 ? '100%' : '0%',
    `${categoriasComEstoque}/${resumoCats.length} com estoque`
  ];

  const linhasHtml = resumoCats.length === 0
    ? `<tr><td colspan="6" class="p-8 text-center text-slate-500">Nenhuma categoria disponível.</td></tr>`
    : resumoCats.map((r) => `
      <tr class="hover:bg-slate-50">
        <td class="px-3 py-2.5 font-bold text-brandBlue whitespace-nowrap">${escaparTextoSeguro(r.cat)}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">${r.prodsUnicos}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">${r.lotesCount}</td>
        <td class="px-3 py-2.5 text-center font-bold text-brandBlue whitespace-nowrap">${formatarNumero(r.qtd)} un.</td>
        <td class="px-3 py-2.5 text-center font-semibold whitespace-nowrap">${r.perc}%</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">
          <span class="inline-flex items-center justify-center px-2.5 py-0.5 rounded-md text-[10px] font-bold border ${r.qtd > 0 ? 'bg-pastelGreen text-emerald-900 border-emerald-200' : 'bg-slate-100 text-slate-500 border-slate-200'}">${r.situacao}</span>
        </td>
      </tr>
    `).join('');

  const rodapeHtml = resumoCats.length === 0 ? '' : `
    <tr>
      <td class="px-3 py-2.5 font-extrabold whitespace-nowrap">TOTAL GERAL</td>
      <td class="px-3 py-2.5 text-center whitespace-nowrap">${totalProdutosUnicos}</td>
      <td class="px-3 py-2.5 text-center whitespace-nowrap">${lotesFiltrados.length}</td>
      <td class="px-3 py-2.5 text-center whitespace-nowrap">${formatarNumero(totalUnidades)} un.</td>
      <td class="px-3 py-2.5 text-center whitespace-nowrap">${totalUnidades > 0 ? '100%' : '0%'}</td>
      <td class="px-3 py-2.5 text-center whitespace-nowrap">${categoriasComEstoque}/${resumoCats.length} ativas</td>
    </tr>
  `;

  return {
    codigo: 'VISAO_GERAL',
    numero: 1,
    titulo: 'Resumo Executivo por Categoria',
    subtitulo: 'Distribuição consolidada de todas as categorias de alimentos e validades em estoque.',
    resumoInline: `${resumoCats.length} categorias • ${formatarNumero(totalUnidades)} un. • ${lotesFiltrados.length} lotes`,
    totalRegistros: resumoCats.length,
    kpis: [
      {
        label: 'Total em Estoque',
        valor: `${formatarNumero(totalUnidades)} ${totalUnidades === 1 ? 'unidade' : 'unidades'}`,
        subtitulo: `${lotesFiltrados.length} ${lotesFiltrados.length === 1 ? 'lote ativo' : 'lotes ativos'}`
      },
      {
        label: 'Categorias Cobertas',
        valor: `${categoriasComEstoque} / ${resumoCats.length}`,
        subtitulo: `${totalProdutosUnicos} ${totalProdutosUnicos === 1 ? 'produto distinto' : 'produtos distintos'}`
      },
      {
        label: 'Estoque Baixo',
        valor: `${criticos.length} ${criticos.length === 1 ? 'item' : 'itens'}`,
        subtitulo: 'Abaixo do mínimo definido'
      },
      {
        label: 'Atenção à Validade',
        valor: `${vencendo} ${vencendo === 1 ? 'lote' : 'lotes'}`,
        subtitulo: `${vencVencido} vencido(s) • ${vencAtencao} em até 30 dias`
      }
    ],
    graficoPrincipal: {
      titulo: 'Volume em Estoque por Categoria',
      subtitulo: 'Todas as categorias homologadas no escopo selecionado',
      badge: 'Categorias',
      labels: resumoCats.map((r) => r.cat),
      datasets: [{ label: 'Unidades', data: resumoCats.map((r) => r.qtd), backgroundColor: '#1E3A8A' }],
      vazio: resumoCats.length === 0
    },
    graficoSecundario: {
      titulo: 'Situação de Validade dos Lotes',
      subtitulo: 'Proporção de lotes regulares, atenção e vencidos',
      badge: 'Validades',
      unidadeCentro: 'lotes',
      labels: ['Validade maior que 30 dias', 'Validade em até 30 dias', 'Lotes vencidos'],
      valores: [vencOk, vencAtencao, vencVencido],
      cores: ['#10B981', '#F59E0B', '#DC2626'],
      vazio: lotesFiltrados.length === 0
    },
    colunas,
    linhas,
    linhaTotal,
    linhasHtml,
    rodapeHtml,
    linhasCsv: [
      colunas.map((c) => c.titulo),
      ...linhas,
      linhaTotal
    ]
  };
}

function construirSecaoInventarioFefo(ctx, somenteRisco) {
  const { lotesFiltrados } = ctx;
  const lista = somenteRisco
    ? lotesFiltrados.filter((l) => l.diasRestantes <= 30)
    : lotesFiltrados;

  const somaUnidades = lista.reduce((acc, l) => acc + l.quantidadeAtual, 0);
  const vencidosCount = lista.filter((l) => l.diasRestantes < 0).length;
  const urgentesCount = lista.filter((l) => l.diasRestantes >= 0 && l.diasRestantes <= 15).length;

  const topGrafico = lista.slice(0, 8);
  const porCat = {};
  lista.forEach((l) => {
    porCat[l.categoria] = (porCat[l.categoria] || 0) + l.quantidadeAtual;
  });

  const colunas = [
    { titulo: 'Lote', larguraPdf: 34, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Produto', larguraPdf: 62, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Categoria', larguraPdf: 38, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Local', larguraPdf: 53, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Qtd', larguraPdf: 22, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Validade', larguraPdf: 24, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Situação', larguraPdf: 40, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true }
  ];

  const linhas = lista.map((l) => [
    l.codigoLote,
    l.nomeProduto,
    l.categoria,
    l.localArmazenamento,
    String(l.quantidadeAtual),
    l.dataValidadeFormatada,
    l.statusFefo.rotulo
  ]);

  const linhasHtml = lista.length === 0
    ? `<tr><td colspan="7" class="p-8 text-center text-slate-500">Nenhum lote encontrado para este recorte.</td></tr>`
    : lista.map((l) => `
      <tr class="hover:bg-slate-50">
        <td class="px-3 py-2.5 font-bold text-brandBlue whitespace-nowrap">${escaparTextoSeguro(l.codigoLote)}</td>
        <td class="px-3 py-2.5 font-bold text-brandBlue">${escaparTextoSeguro(l.nomeProduto)}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(l.categoria)}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(l.localArmazenamento)}</td>
        <td class="px-3 py-2.5 text-center font-bold text-brandBlue whitespace-nowrap">${l.quantidadeAtual}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">${escaparTextoSeguro(l.dataValidadeFormatada)}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">
          <span class="inline-flex items-center justify-center px-2.5 py-0.5 rounded-md text-[10px] font-bold border ${l.statusFefo.classeBadge}">${escaparTextoSeguro(l.statusFefo.rotulo)}</span>
        </td>
      </tr>
    `).join('');

  return {
    codigo: somenteRisco ? 'RISCO_PERDAS' : 'INVENTARIO_FEFO',
    numero: somenteRisco ? 3 : 2,
    titulo: somenteRisco
      ? 'Lotes com Risco de Vencimento (Até 30 dias ou vencidos)'
      : 'Posição Completa de Estoque e Validades (FEFO)',
    subtitulo: somenteRisco
      ? 'Lotes prioritários ordenados pela proximidade do vencimento para saída imediata.'
      : 'Inventário detalhado por lote, localização e prazo de validade.',
    resumoInline: `${lista.length} lotes • ${formatarNumero(somaUnidades)} un. • ${vencidosCount} vencidos`,
    totalRegistros: lista.length,
    kpis: [
      { label: 'Lotes Listados', valor: `${lista.length} ${lista.length === 1 ? 'lote' : 'lotes'}`, subtitulo: somenteRisco ? 'Em até 30 dias ou vencidos' : 'Ordenados por FEFO' },
      { label: 'Volume Total', valor: `${formatarNumero(somaUnidades)} ${somaUnidades === 1 ? 'unidade' : 'unidades'}`, subtitulo: 'Soma dos lotes filtrados' },
      { label: 'Urgentes (até 15 dias)', valor: `${urgentesCount} ${urgentesCount === 1 ? 'lote' : 'lotes'}`, subtitulo: 'Prioridade máxima de saída' },
      { label: 'Já Vencidos', valor: `${vencidosCount} ${vencidosCount === 1 ? 'lote' : 'lotes'}`, subtitulo: 'Bloqueados para consumo' }
    ],
    graficoPrincipal: {
      titulo: 'Quantidade por Lote (Top 8 mais próximos do vencimento)',
      subtitulo: 'Prioridade FEFO em unidades disponíveis',
      badge: 'FEFO Top 8',
      labels: topGrafico.map((l) => l.nomeProduto),
      datasets: [{ label: 'Quantidade', data: topGrafico.map((l) => l.quantidadeAtual), backgroundColor: '#1E3A8A' }],
      vazio: topGrafico.length === 0
    },
    graficoSecundario: {
      titulo: 'Distribuição por Categoria',
      subtitulo: 'Participação em unidades nos lotes listados',
      badge: 'Categorias',
      unidadeCentro: 'unidades',
      labels: Object.keys(porCat),
      valores: Object.values(porCat),
      vazio: somaUnidades <= 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      ['Lote', 'Codigo Barras', 'Produto', 'Categoria', 'Local', 'Quantidade', 'Validade', 'Dias Restantes', 'Situacao'],
      ...lista.map((l) => [l.codigoLote, l.codigoBarras, l.nomeProduto, l.categoria, l.localArmazenamento, l.quantidadeAtual, l.dataValidadeFormatada, l.diasRestantes, l.statusFefo.rotulo])
    ]
  };
}

function construirSecaoBalancoMinimo(ctx) {
  const { prods, criticos } = contarProdutosAbaixoMinimo(ctx.lotesFiltrados);
  const okCount = prods.length - criticos.length;
  const totalFaltante = prods.reduce((acc, p) => acc + Math.max(0, p.estoqueMinimo - p.quantidadeTotal), 0);

  const colunas = [
    { titulo: 'Produto', larguraPdf: 78, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Categoria', larguraPdf: 50, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Lotes', larguraPdf: 25, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Saldo Atual', larguraPdf: 35, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Mínimo', larguraPdf: 35, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Situação', larguraPdf: 50, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true }
  ];

  const linhas = prods.map((p) => {
    const critico = p.quantidadeTotal < p.estoqueMinimo;
    return [
      p.nomeProduto,
      p.categoria,
      String(p.lotesCount),
      String(p.quantidadeTotal),
      String(p.estoqueMinimo),
      critico ? `Faltam ${p.estoqueMinimo - p.quantidadeTotal} un.` : 'Abastecido'
    ];
  });

  const linhasHtml = prods.length === 0
    ? `<tr><td colspan="6" class="p-8 text-center text-slate-500">Nenhum produto encontrado para este filtro.</td></tr>`
    : prods.map((p) => {
      const critico = p.quantidadeTotal < p.estoqueMinimo;
      return `
        <tr class="hover:bg-slate-50">
          <td class="px-3 py-2.5 font-bold text-brandBlue">${escaparTextoSeguro(p.nomeProduto)}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(p.categoria)}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">${p.lotesCount}</td>
          <td class="px-3 py-2.5 text-center font-bold text-brandBlue whitespace-nowrap">${p.quantidadeTotal}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">${p.estoqueMinimo}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <span class="inline-flex items-center justify-center px-2.5 py-0.5 rounded-md text-[10px] font-bold border ${critico ? 'bg-red-100 text-red-700 border-red-200' : 'bg-pastelGreen text-emerald-900 border-emerald-200'}">
              ${critico ? `Faltam ${p.estoqueMinimo - p.quantidadeTotal} un.` : 'Abastecido'}
            </span>
          </td>
        </tr>
      `;
    }).join('');

  const topProds = prods.slice(0, 8);

  return {
    codigo: 'BALANCO_MINIMO',
    numero: 4,
    titulo: 'Balanço de Segurança: Saldo Atual vs. Estoque Mínimo',
    subtitulo: 'Comparativo entre quantidade disponível e meta mínima de segurança por produto.',
    resumoInline: `${prods.length} itens • ${criticos.length} críticos • déficit de ${formatarNumero(totalFaltante)} un.`,
    totalRegistros: prods.length,
    kpis: [
      { label: 'Produtos Analisados', valor: `${prods.length} ${prods.length === 1 ? 'item' : 'itens'}`, subtitulo: 'Agrupados do estoque ativo' },
      { label: 'Abaixo do Mínimo', valor: `${criticos.length} ${criticos.length === 1 ? 'crítico' : 'críticos'}`, subtitulo: 'Necessitam reposição' },
      { label: 'Abastecidos', valor: `${okCount} ${okCount === 1 ? 'regular' : 'regulares'}`, subtitulo: 'Dentro da meta mínima' },
      { label: 'Déficit Total', valor: `${formatarNumero(totalFaltante)} ${totalFaltante === 1 ? 'unidade' : 'unidades'}`, subtitulo: 'Unidades para recompor meta' }
    ],
    graficoPrincipal: {
      titulo: 'Saldo Atual vs. Meta Mínima por Produto',
      subtitulo: 'Top 8 produtos priorizados por necessidade de reposição',
      badge: 'Segurança',
      labels: topProds.map((p) => p.nomeProduto),
      datasets: [
        { label: 'Saldo Atual', data: topProds.map((p) => p.quantidadeTotal), backgroundColor: '#1E3A8A' },
        { label: 'Meta Mínima', data: topProds.map((p) => p.estoqueMinimo), backgroundColor: '#F59E0B' }
      ],
      vazio: topProds.length === 0
    },
    graficoSecundario: {
      titulo: 'Proporção de Abastecimento',
      subtitulo: 'Itens regulares vs. abaixo do mínimo',
      badge: 'Status',
      unidadeCentro: 'itens',
      labels: ['Abastecidos', 'Abaixo do Mínimo'],
      valores: [okCount, criticos.length],
      cores: ['#10B981', '#DC2626'],
      vazio: prods.length === 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      ['Produto', 'Categoria', 'Lotes', 'Saldo Atual', 'Minimo', 'Situacao'],
      ...prods.map((p) => [p.nomeProduto, p.categoria, p.lotesCount, p.quantidadeTotal, p.estoqueMinimo, p.quantidadeTotal < p.estoqueMinimo ? 'ABAIXO DO MINIMO' : 'ABASTECIDO'])
    ]
  };
}

function construirSecaoOcupacaoLocais(ctx) {
  const { filtros, locaisReconciliados, lotesFiltrados } = ctx;
  const locaisBase = locaisReconciliados.filter((l) => filtros.local === 'TODAS' || l.nome === filtros.local);

  const locais = locaisBase.map((loc) => {
    const lotesDoLocal = lotesFiltrados.filter((l) => l.localArmazenamento === loc.nome);
    const lotesAtivos = lotesDoLocal.length;
    const unidadesTotais = lotesDoLocal.reduce((acc, l) => acc + l.quantidadeAtual, 0);
    const itensCriticos = lotesDoLocal.filter((l) => l.diasRestantes <= 30).length;
    const situacao = itensCriticos > 0
      ? `${itensCriticos} alerta(s) FEFO`
      : (lotesAtivos > 0 ? 'Em uso' : 'Disponível');
    return {
      ...loc,
      lotesAtivos,
      unidadesTotais,
      itensCriticos,
      situacao
    };
  });

  const totalUn = locais.reduce((acc, l) => acc + l.unidadesTotais, 0);
  const emUso = locais.filter((l) => l.lotesAtivos > 0).length;
  const armarios = locais.filter((l) => l.tipo !== 'geladeira').length;
  const geladeiras = locais.filter((l) => l.tipo === 'geladeira').length;

  const colunas = [
    { titulo: 'Local', larguraPdf: 72, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Tipo', larguraPdf: 32, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Ambiente', larguraPdf: 55, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Lotes Ativos', larguraPdf: 32, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Unidades', larguraPdf: 37, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Situação', larguraPdf: 45, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true }
  ];

  const linhas = locais.map((l) => [
    l.nome,
    l.tipo_local,
    l.ambiente,
    String(l.lotesAtivos),
    `${formatarNumero(l.unidadesTotais)} un.`,
    l.situacao
  ]);

  const linhasHtml = locais.length === 0
    ? `<tr><td colspan="6" class="p-8 text-center text-slate-500">Nenhum local encontrado.</td></tr>`
    : locais.map((l) => `
      <tr class="hover:bg-slate-50">
        <td class="px-3 py-2.5 font-bold text-brandBlue whitespace-nowrap">${escaparTextoSeguro(l.nome)}</td>
        <td class="px-3 py-2.5 capitalize whitespace-nowrap">${escaparTextoSeguro(l.tipo_local)}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(l.ambiente)}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">${l.lotesAtivos}</td>
        <td class="px-3 py-2.5 text-center font-bold text-brandBlue whitespace-nowrap">${formatarNumero(l.unidadesTotais)} un.</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">
          <span class="inline-flex items-center justify-center px-2.5 py-0.5 rounded-md text-[10px] font-bold border ${l.itensCriticos > 0 ? 'bg-amber-100 text-amber-800 border-amber-200' : (l.lotesAtivos > 0 ? 'bg-pastelGreen text-emerald-900 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200')}">
            ${escaparTextoSeguro(l.situacao)}
          </span>
        </td>
      </tr>
    `).join('');

  return {
    codigo: 'OCUPACAO_LOCAIS',
    numero: 5,
    titulo: 'Ocupação por Armário e Geladeira',
    subtitulo: 'Capacidade utilizada e distribuição física dos lotes por compartimento.',
    resumoInline: `${locais.length} locais • ${emUso} em uso • ${formatarNumero(totalUn)} un.`,
    totalRegistros: locais.length,
    kpis: [
      { label: 'Locais Cadastrados', valor: `${locais.length} ${locais.length === 1 ? 'espaço' : 'espaços'}`, subtitulo: 'Armários e geladeiras ativos' },
      { label: 'Em Uso / Livres', valor: `${emUso} / ${locais.length - emUso}`, subtitulo: 'Ocupação física atual' },
      { label: 'Armários / Geladeiras', valor: `${armarios} / ${geladeiras}`, subtitulo: 'Distribuição por ambiente' },
      { label: 'Unidades Guardadas', valor: `${formatarNumero(totalUn)} ${totalUn === 1 ? 'unidade' : 'unidades'}`, subtitulo: 'Total armazenado no filtro' }
    ],
    graficoPrincipal: {
      titulo: 'Unidades Armazenadas por Local',
      subtitulo: 'Volume físico alocado por compartimento',
      badge: 'Ocupação',
      labels: locais.map((l) => l.nome),
      datasets: [{ label: 'Unidades', data: locais.map((l) => l.unidadesTotais), backgroundColor: '#1E3A8A' }],
      vazio: locais.length === 0
    },
    graficoSecundario: {
      titulo: 'Distribuição por Tipo de Local',
      subtitulo: 'Proporção entre armários e geladeiras',
      badge: 'Estrutura',
      unidadeCentro: 'locais',
      labels: ['Armários', 'Geladeiras'],
      valores: [armarios, geladeiras],
      cores: ['#F59E0B', '#3B82F6'],
      vazio: locais.length === 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      ['Local', 'Tipo', 'Ambiente', 'Lotes Ativos', 'Unidades', 'Situacao'],
      ...locais.map((l) => [l.nome, l.tipo_local, l.ambiente, l.lotesAtivos, l.unidadesTotais, l.situacao])
    ]
  };
}

function construirSecaoMovimentacoes(ctx, somentePerdas) {
  const { filtros, movimentacoes, mapaCatProdutos } = ctx;

  let movs = movimentacoes.filter((m) => {
    const passaLocal = filtros.local === 'TODAS' || m.localArmazenamento === filtros.local || m.localArmazenamento.includes(filtros.local);
    const passaPeriodo = dentroDoPeriodo(m.dataHora, filtros.dataInicio, filtros.dataFim);
    const catMov = resolverCategoriaMovimentacao(m, mapaCatProdutos);
    const passaCat = filtros.categoria === 'TODAS' || catMov === filtros.categoria;
    return passaLocal && passaPeriodo && passaCat;
  });

  if (somentePerdas) {
    movs = movs.filter((m) => m.tipo.includes('SAÍDA') || m.tipo.includes('SAIDA'))
      .filter((m) => {
        const mot = String(m.motivo || '').toLowerCase();
        return mot.includes('perda') || mot.includes('descarte') || mot.includes('vencid') || mot.includes('avaria');
      });
  }

  const totalMov = movs.reduce((acc, m) => acc + m.quantidade, 0);
  const entradas = movs.filter((m) => m.tipo.includes('ENTRADA')).reduce((acc, m) => acc + m.quantidade, 0);
  const saidas = movs.filter((m) => m.tipo.includes('SAÍDA') || m.tipo.includes('SAIDA')).reduce((acc, m) => acc + m.quantidade, 0);
  const ajustes = movs.filter((m) => m.tipo.includes('AJUSTE')).length;

  const contagemPorTipo = {};
  movs.forEach((m) => {
    contagemPorTipo[m.tipo] = (contagemPorTipo[m.tipo] || 0) + m.quantidade;
  });

  const colunas = [
    { titulo: 'Data / Hora', larguraPdf: 30, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Operação', larguraPdf: 25, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Produto', larguraPdf: 48, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Lote', larguraPdf: 28, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Local', larguraPdf: 44, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Qtd', larguraPdf: 16, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Motivo / Detalhe', larguraPdf: 48, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Responsável', larguraPdf: 34, alinhamento: 'left', quebraLinha: false }
  ];

  const linhas = movs.map((m) => [
    formatarDataHoraCompacta(m.dataHora || m.dataHoraFormatada),
    m.tipo,
    m.nomeProduto,
    m.codigoLote,
    m.localArmazenamento,
    String(m.quantidade),
    m.motivo,
    m.responsavel
  ]);

  const linhasHtml = movs.length === 0
    ? `<tr><td colspan="8" class="p-8 text-center text-slate-500">Nenhuma movimentação encontrada para este filtro.</td></tr>`
    : movs.map((m) => `
      <tr class="hover:bg-slate-50">
        <td class="px-3 py-2.5 text-center text-slate-600 whitespace-nowrap">${escaparTextoSeguro(formatarDataHoraCompacta(m.dataHora || m.dataHoraFormatada))}</td>
        <td class="px-3 py-2.5 text-center whitespace-nowrap">
          <span class="px-2.5 py-0.5 rounded-md bg-pastelBlue text-brandBlue font-bold text-[10px]">${escaparTextoSeguro(m.tipo)}</span>
        </td>
        <td class="px-3 py-2.5 font-bold text-brandBlue">${escaparTextoSeguro(m.nomeProduto)}</td>
        <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">${escaparTextoSeguro(m.codigoLote)}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(m.localArmazenamento)}</td>
        <td class="px-3 py-2.5 text-center font-bold text-brandBlue whitespace-nowrap">${m.quantidade}</td>
        <td class="px-3 py-2.5 text-slate-600">${escaparTextoSeguro(m.motivo)}</td>
        <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">${escaparTextoSeguro(m.responsavel)}</td>
      </tr>
    `).join('');

  const topMovs = movs.slice(0, 8);

  return {
    codigo: somentePerdas ? 'PERDAS_DESCARTES' : 'MOVIMENTACOES',
    numero: somentePerdas ? 7 : 6,
    titulo: somentePerdas ? 'Perdas e Descartes' : 'Entradas, Saídas e Ajustes',
    subtitulo: somentePerdas
      ? 'Saídas registradas por vencimento, avaria ou descarte sanitário.'
      : 'Histórico completo de movimentações auditadas com data, lote e responsável.',
    resumoInline: `${movs.length} operações • ${formatarNumero(totalMov)} un. movimentadas`,
    totalRegistros: movs.length,
    kpis: [
      { label: 'Operações no Período', valor: `${movs.length} ${movs.length === 1 ? 'registro' : 'registros'}`, subtitulo: somentePerdas ? 'Ocorrências de perda/avaria' : 'Total de registros filtrados' },
      { label: 'Volume Movimentado', valor: `${formatarNumero(totalMov)} ${totalMov === 1 ? 'unidade' : 'unidades'}`, subtitulo: 'Soma de unidades movimentadas' },
      { label: 'Entradas / Saídas', valor: `+${formatarNumero(entradas)} / -${formatarNumero(saidas)}`, subtitulo: 'Fluxo de entrada e baixa' },
      { label: 'Ajustes de Contagem', valor: `${ajustes} ${ajustes === 1 ? 'ajuste' : 'ajustes'}`, subtitulo: 'Correções físicas de inventário' }
    ],
    graficoPrincipal: {
      titulo: 'Volume por Operação Recente',
      subtitulo: 'Últimas 8 movimentações registradas no período',
      badge: 'Histórico',
      labels: topMovs.map((m) => `${m.nomeProduto} (${m.tipo})`),
      datasets: [{ label: 'Quantidade', data: topMovs.map((m) => m.quantidade), backgroundColor: '#1E3A8A' }],
      vazio: topMovs.length === 0
    },
    graficoSecundario: {
      titulo: 'Distribuição por Tipo de Movimentação',
      subtitulo: 'Participação em unidades por operação',
      badge: 'Operações',
      unidadeCentro: 'unidades',
      labels: Object.keys(contagemPorTipo),
      valores: Object.values(contagemPorTipo),
      vazio: totalMov <= 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      colunas.map((c) => c.titulo),
      ...linhas
    ]
  };
}

function construirSecaoCampanhasFinalizadas(ctx) {
  const { filtros } = ctx;
  const finalizadas = campanhasAwsRelatorio
    .filter((c) => c.status === 'encerrada')
    .filter((c) => dentroDoPeriodo(c.dataLimite, filtros.dataInicio, filtros.dataFim));

  const sucessos = finalizadas.filter((c) => c.arrecadadoUnidades >= c.metaUnidades).length;
  const falhas = finalizadas.length - sucessos;
  const taxaSucesso = finalizadas.length > 0 ? Math.round((sucessos / finalizadas.length) * 100) : 0;
  const totalMeta = finalizadas.reduce((acc, c) => acc + c.metaUnidades, 0);
  const totalRecebido = finalizadas.reduce((acc, c) => acc + c.arrecadadoUnidades, 0);
  const saldoGeral = totalRecebido - totalMeta;

  const colunas = [
    { titulo: 'Campanha', larguraPdf: 52, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Item Foco', larguraPdf: 50, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Responsável', larguraPdf: 36, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Término', larguraPdf: 23, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Meta', larguraPdf: 18, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Recebido', larguraPdf: 21, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Diferença', larguraPdf: 21, alinhamento: 'center', quebraLinha: false },
    { titulo: '% Ating.', larguraPdf: 19, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Resultado', larguraPdf: 33, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true }
  ];

  const linhas = finalizadas.map((c) => {
    const diff = c.arrecadadoUnidades - c.metaUnidades;
    return [
      c.titulo,
      c.itemFoco,
      c.criadorNome,
      formatarDataBrSegura(c.dataLimite),
      String(c.metaUnidades),
      String(c.arrecadadoUnidades),
      diff >= 0 ? `+${diff}` : String(diff),
      `${c.percentualAtingido}%`,
      diff >= 0 ? 'SUCESSO' : 'ABAIXO DA META'
    ];
  });

  const linhasHtml = finalizadas.length === 0
    ? `<tr><td colspan="9" class="p-8 text-center text-slate-500">Nenhuma campanha finalizada encontrada no período.</td></tr>`
    : finalizadas.map((c) => {
      const diff = c.arrecadadoUnidades - c.metaUnidades;
      const sucesso = diff >= 0;
      return `
        <tr class="hover:bg-slate-50">
          <td class="px-3 py-2.5 font-bold text-brandBlue">${escaparTextoSeguro(c.titulo)}</td>
          <td class="px-3 py-2.5">${escaparTextoSeguro(c.itemFoco)}</td>
          <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">${escaparTextoSeguro(c.criadorNome)}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">${escaparTextoSeguro(formatarDataBrSegura(c.dataLimite))}</td>
          <td class="px-3 py-2.5 text-center font-semibold whitespace-nowrap">${c.metaUnidades}</td>
          <td class="px-3 py-2.5 text-center font-extrabold text-brandBlue whitespace-nowrap">${c.arrecadadoUnidades}</td>
          <td class="px-3 py-2.5 text-center font-bold whitespace-nowrap ${sucesso ? 'text-emerald-700' : 'text-red-700'}">${diff >= 0 ? `+${diff}` : diff}</td>
          <td class="px-3 py-2.5 text-center font-bold whitespace-nowrap">${c.percentualAtingido}%</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <span class="inline-flex items-center justify-center px-2.5 py-0.5 rounded-lg text-[10px] font-bold border ${sucesso ? 'bg-pastelGreen text-emerald-900 border-emerald-300' : 'bg-red-100 text-red-800 border-red-200'}">
              ${sucesso ? 'SUCESSO' : 'ABAIXO DA META'}
            </span>
          </td>
        </tr>
      `;
    }).join('');

  return {
    codigo: 'CAMPANHAS_FINALIZADAS',
    numero: 8,
    titulo: 'Campanhas Finalizadas — Métricas de Sucesso e Falha',
    subtitulo: 'Desempenho das campanhas encerradas frente às metas planejadas.',
    resumoInline: `${finalizadas.length} encerradas • ${taxaSucesso}% sucesso`,
    totalRegistros: finalizadas.length,
    kpis: [
      { label: 'Campanhas Finalizadas', valor: `${finalizadas.length} ${finalizadas.length === 1 ? 'campanha' : 'campanhas'}`, subtitulo: `${sucessos} sucesso / ${falhas} abaixo` },
      { label: 'Taxa de Sucesso', valor: `${taxaSucesso}%`, subtitulo: 'Metas integralmente atingidas' },
      { label: 'Meta vs. Recebido', valor: `${formatarNumero(totalRecebido)} / ${formatarNumero(totalMeta)}`, subtitulo: 'Unidades arrecadadas vs. meta' },
      { label: 'Saldo Líquido', valor: `${saldoGeral >= 0 ? `+${saldoGeral}` : saldoGeral} ${Math.abs(saldoGeral) === 1 ? 'unidade' : 'unidades'}`, subtitulo: 'Diferença frente às metas' }
    ],
    graficoPrincipal: {
      titulo: 'Meta vs. Recebido Real por Campanha',
      subtitulo: 'Comparativo direto entre meta estipulada e volume arrecadado',
      badge: 'Campanhas',
      labels: finalizadas.map((c) => c.titulo),
      datasets: [
        { label: 'Meta', data: finalizadas.map((c) => c.metaUnidades), backgroundColor: '#93C5FD' },
        { label: 'Recebido Real', data: finalizadas.map((c) => c.arrecadadoUnidades), backgroundColor: '#1E3A8A' }
      ],
      vazio: finalizadas.length === 0
    },
    graficoSecundario: {
      titulo: 'Taxa de Sucesso vs. Abaixo da Meta',
      subtitulo: 'Resultado consolidado das campanhas encerradas',
      badge: 'Desempenho',
      unidadeCentro: 'campanhas',
      labels: ['Sucesso (Meta atingida)', 'Abaixo da Meta'],
      valores: [sucessos, falhas],
      cores: ['#10B981', '#DC2626'],
      vazio: finalizadas.length === 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      colunas.map((c) => c.titulo),
      ...linhas
    ]
  };
}

function construirSecaoLogsAuditoria(ctx) {
  const { filtros, movimentacoes } = ctx;

  const combinadosBrutos = [
    ...logsAuditoriaAws.map((l) => {
      const dataBruta = l.data_hora_log || l.data_hora_acao || l.data_hora || l.data || '';
      return {
        acao: String(l.acao_realizada || l.tipo_acao_executada || l.acao || 'Registro de Auditoria'),
        detalhe: resumirDetalheAuditoria(l.detalhes_operacao || l.detalhe_operacao || l.detalhe),
        usuario: String(l.id_usuario_responsavel || l.responsavel || 'casadacrianca@adm'),
        dataBruta
      };
    }),
    ...movimentacoes.map((m) => ({
      acao: m.tipo,
      detalhe: `${m.nomeProduto} (${m.quantidade} un.) — ${m.motivo}`,
      usuario: m.responsavel,
      dataBruta: m.dataHora || m.dataHoraFormatada
    }))
  ];

  const combinados = combinadosBrutos
    .filter((i) => dentroDoPeriodo(i.dataBruta, filtros.dataInicio, filtros.dataFim))
    .sort((a, b) => chaveOrdenacaoData(b.dataBruta) - chaveOrdenacaoData(a.dataBruta))
    .map((i) => ({
      ...i,
      dataFmt: formatarDataHoraCompacta(i.dataBruta)
    }));

  const logsDedCount = logsAuditoriaAws.filter((l) =>
    dentroDoPeriodo(l.data_hora_log || l.data_hora_acao || l.data_hora || '', filtros.dataInicio, filtros.dataFim)
  ).length;
  const movsCount = movimentacoes.filter((m) =>
    dentroDoPeriodo(m.dataHora || m.dataHoraFormatada, filtros.dataInicio, filtros.dataFim)
  ).length;
  const webCount = combinados.filter((i) =>
    String(i.usuario).toLowerCase().includes('web') ||
    String(i.usuario).toLowerCase().includes('@adm') ||
    String(i.detalhe).toLowerCase().includes('web')
  ).length;

  const colunas = [
    { titulo: 'Data / Hora', larguraPdf: 36, alinhamento: 'center', quebraLinha: false },
    { titulo: 'Ação', larguraPdf: 45, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Detalhe', larguraPdf: 144, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Responsável', larguraPdf: 48, alinhamento: 'left', quebraLinha: false }
  ];

  const linhas = combinados.map((i) => [
    i.dataFmt,
    i.acao,
    i.detalhe,
    i.usuario
  ]);

  const linhasHtml = combinados.length === 0
    ? `<tr><td colspan="4" class="p-8 text-center text-slate-500">Nenhum registro de auditoria encontrado para este período.</td></tr>`
    : combinados.map((i) => `
      <tr class="hover:bg-slate-50">
        <td class="px-3 py-2.5 text-center text-slate-500 whitespace-nowrap">${escaparTextoSeguro(i.dataFmt)}</td>
        <td class="px-3 py-2.5 font-bold text-brandBlue whitespace-nowrap">${escaparTextoSeguro(i.acao)}</td>
        <td class="px-3 py-2.5 text-slate-700">${escaparTextoSeguro(i.detalhe)}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(i.usuario)}</td>
      </tr>
    `).join('');

  return {
    codigo: 'LOGS_AUDITORIA',
    numero: 9,
    titulo: 'Histórico de Auditoria do Sistema',
    subtitulo: 'Trilha cronológica de ações administrativas e movimentações registradas na AWS.',
    resumoInline: `${combinados.length} registros • ${webCount} ações administrativas`,
    totalRegistros: combinados.length,
    kpis: [
      { label: 'Total de Registros', valor: `${combinados.length}`, subtitulo: 'Eventos ordenados do mais recente' },
      { label: 'Ações Administrativas', valor: `${webCount}`, subtitulo: 'Operações administrativas / web' },
      { label: 'Logs Dedicados', valor: `${logsDedCount}`, subtitulo: 'Eventos da tabela de auditoria' },
      { label: 'Movimentações', valor: `${movsCount}`, subtitulo: 'Entradas, saídas e ajustes' }
    ],
    graficoPrincipal: {
      titulo: 'Registros por Origem',
      subtitulo: 'Volume de eventos auditados por fonte de registro',
      badge: 'Auditoria',
      labels: ['Movimentações de Estoque', 'Logs de Auditoria', 'Ações Administrativas'],
      datasets: [{ label: 'Registros', data: [movsCount, logsDedCount, webCount], backgroundColor: '#1E3A8A' }],
      vazio: combinados.length === 0
    },
    graficoSecundario: {
      titulo: 'Origem das Ações Auditadas',
      subtitulo: 'Proporção entre ações administrativas e outros canais',
      badge: 'Canais',
      unidadeCentro: 'logs',
      labels: ['Admin / Web', 'App / Outros'],
      valores: [webCount, Math.max(0, combinados.length - webCount)],
      cores: ['#1E3A8A', '#10B981'],
      vazio: combinados.length === 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      colunas.map((c) => c.titulo),
      ...linhas
    ]
  };
}

function construirSecaoDoadores() {
  const total = doadoresAwsRelatorio.length;
  const ativos = doadoresAwsRelatorio.filter((d) => d.status_ativo).length;
  const pf = doadoresAwsRelatorio.filter((d) => d.tipo === 'PF').length;
  const pj = total - pf;

  const colunas = [
    { titulo: 'Nome Completo', larguraPdf: 64, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Tipo', larguraPdf: 18, alinhamento: 'center', quebraLinha: false },
    { titulo: 'CPF / CNPJ', larguraPdf: 38, alinhamento: 'left', quebraLinha: false },
    { titulo: 'WhatsApp', larguraPdf: 36, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Observações', larguraPdf: 93, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Status', larguraPdf: 24, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true },
    { titulo: 'Ações', apenasUi: true, alinhamento: 'right' }
  ];

  const linhas = doadoresAwsRelatorio.map((d) => [
    d.nome_completo,
    d.tipo,
    formatarDocumentoBr(d.documento),
    formatarTelefoneBr(d.telefone),
    d.observacoes || '--',
    d.status_ativo ? 'Ativo' : 'Inativo'
  ]);

  const linhasHtml = total === 0
    ? `<tr><td colspan="7" class="p-8 text-center text-slate-500">Nenhum doador cadastrado. Clique em <strong>+ Doador</strong> para cadastrar.</td></tr>`
    : doadoresAwsRelatorio.map((d) => {
      const dJson = encodeURIComponent(JSON.stringify(d)).replace(/'/g, '%27');
      const telFmt = formatarTelefoneBr(d.telefone);
      const docFmt = formatarDocumentoBr(d.documento);
      return `
        <tr class="hover:bg-slate-50">
          <td class="px-3 py-2.5 font-bold text-brandBlue whitespace-nowrap">${escaparTextoSeguro(d.nome_completo)}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap"><span class="px-2 py-0.5 rounded bg-pastelBlue text-brandBlue font-bold text-[10px]">${escaparTextoSeguro(d.tipo)}</span></td>
          <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">${escaparTextoSeguro(docFmt)}</td>
          <td class="px-3 py-2.5 text-slate-700 whitespace-nowrap">${escaparTextoSeguro(telFmt)}</td>
          <td class="px-3 py-2.5 text-slate-500 max-w-[220px] truncate" title="${escaparTextoSeguro(d.observacoes || '')}">${escaparTextoSeguro(d.observacoes || '--')}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${d.status_ativo ? 'bg-pastelGreen text-emerald-900' : 'bg-slate-100 text-slate-500'}">${d.status_ativo ? 'Ativo' : 'Inativo'}</span>
          </td>
          <td class="px-3 py-2.5 text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-1">
              ${d.telefone ? `<button type="button" onclick="abrirModalWhatsAppRelatorio('${escaparJsArg(d.telefone)}', '${escaparJsArg(d.nome_completo)}')" class="p-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 transition" title="Enviar WhatsApp"><i class="ph-fill ph-whatsapp-logo text-sm"></i></button>` : ''}
              <button type="button" onclick="abrirModalDoadorRelatorio('${dJson}')" class="p-1.5 rounded-lg bg-pastelBlue hover:bg-blue-200 text-brandBlue transition" title="Editar"><i class="ph-bold ph-pencil-simple text-sm"></i></button>
              <button type="button" onclick="excluirDoadorRelatorio('${escaparJsArg(d.id)}', '${escaparJsArg(d.nome_completo)}')" class="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 transition" title="Excluir"><i class="ph-bold ph-trash text-sm"></i></button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

  return {
    codigo: 'DOADORES',
    numero: 10,
    titulo: 'Doadores (Consulta e Cadastro)',
    subtitulo: 'Base de doadores pessoas físicas e jurídicas sincronizada com o aplicativo mobile.',
    resumoInline: `${total} cadastrados • ${ativos} ativos (${pf} PF / ${pj} PJ)`,
    totalRegistros: total,
    kpis: [
      { label: 'Total de Doadores', valor: `${total} ${total === 1 ? 'cadastrado' : 'cadastrados'}`, subtitulo: 'Pessoas físicas e jurídicas' },
      { label: 'Ativos / Inativos', valor: `${ativos} / ${total - ativos}`, subtitulo: 'Disponíveis para contato' },
      { label: 'Pessoa Física (PF)', valor: `${pf}`, subtitulo: 'Doadores individuais' },
      { label: 'Pessoa Jurídica (PJ)', valor: `${pj}`, subtitulo: 'Empresas e parceiros' }
    ],
    graficoPrincipal: {
      titulo: 'Doadores por Tipo (PF vs. PJ)',
      subtitulo: 'Distribuição entre pessoas físicas e jurídicas',
      badge: 'Perfil',
      labels: ['Pessoa Física (PF)', 'Pessoa Jurídica (PJ)'],
      datasets: [{ label: 'Doadores', data: [pf, pj], backgroundColor: ['#1E3A8A', '#10B981'] }],
      vazio: total === 0
    },
    graficoSecundario: {
      titulo: 'Status dos Doadores',
      subtitulo: 'Cadastros ativos vs. inativos',
      badge: 'Status',
      unidadeCentro: 'doadores',
      labels: ['Ativos', 'Inativos'],
      valores: [ativos, total - ativos],
      cores: ['#10B981', '#94A3B8'],
      vazio: total === 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      ['Nome Completo', 'Tipo', 'CPF / CNPJ', 'WhatsApp', 'Observacoes', 'Status'],
      ...linhas
    ]
  };
}

function construirSecaoInstituicoes() {
  const total = instituicoesAwsRelatorio.length;
  const ativas = instituicoesAwsRelatorio.filter((i) => i.status_ativo).length;
  const comWhatsapp = instituicoesAwsRelatorio.filter((i) => i.telefone).length;
  const porTipo = {};
  instituicoesAwsRelatorio.forEach((i) => {
    porTipo[i.tipo_unidade] = (porTipo[i.tipo_unidade] || 0) + 1;
  });

  const colunas = [
    { titulo: 'Nome Fantasia', larguraPdf: 52, alinhamento: 'left', quebraLinha: false },
    { titulo: 'CNPJ', larguraPdf: 38, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Tipo', larguraPdf: 36, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Responsável', larguraPdf: 36, alinhamento: 'left', quebraLinha: false },
    { titulo: 'WhatsApp', larguraPdf: 34, alinhamento: 'left', quebraLinha: false },
    { titulo: 'Endereço', larguraPdf: 55, alinhamento: 'left', quebraLinha: true },
    { titulo: 'Status', larguraPdf: 22, alinhamento: 'center', quebraLinha: false, destaqueSemantica: true },
    { titulo: 'Ações', apenasUi: true, alinhamento: 'right' }
  ];

  const linhas = instituicoesAwsRelatorio.map((i) => [
    i.nome_fantasia,
    formatarDocumentoBr(i.cnpj),
    i.tipo_unidade,
    i.responsavel || '--',
    formatarTelefoneBr(i.telefone),
    i.endereco || '--',
    i.status_ativo ? 'Ativa' : 'Inativa'
  ]);

  const linhasHtml = total === 0
    ? `<tr><td colspan="8" class="p-8 text-center text-slate-500">Nenhuma instituição cadastrada. Clique em <strong>+ Instituição</strong> para cadastrar.</td></tr>`
    : instituicoesAwsRelatorio.map((i) => {
      const iJson = encodeURIComponent(JSON.stringify(i)).replace(/'/g, '%27');
      const telFmt = formatarTelefoneBr(i.telefone);
      const cnpjFmt = formatarDocumentoBr(i.cnpj);
      return `
        <tr class="hover:bg-slate-50">
          <td class="px-3 py-2.5 font-bold text-brandBlue whitespace-nowrap">${escaparTextoSeguro(i.nome_fantasia)}</td>
          <td class="px-3 py-2.5 text-slate-600 whitespace-nowrap">${escaparTextoSeguro(cnpjFmt)}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(i.tipo_unidade)}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">${escaparTextoSeguro(i.responsavel || '--')}</td>
          <td class="px-3 py-2.5 text-slate-700 whitespace-nowrap">${escaparTextoSeguro(telFmt)}</td>
          <td class="px-3 py-2.5 text-slate-500 max-w-[200px] truncate" title="${escaparTextoSeguro(i.endereco || '')}">${escaparTextoSeguro(i.endereco || '--')}</td>
          <td class="px-3 py-2.5 text-center whitespace-nowrap">
            <span class="px-2 py-0.5 rounded text-[10px] font-bold ${i.status_ativo ? 'bg-pastelGreen text-emerald-900' : 'bg-slate-100 text-slate-500'}">${i.status_ativo ? 'Ativa' : 'Inativa'}</span>
          </td>
          <td class="px-3 py-2.5 text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-1">
              ${i.telefone ? `<button type="button" onclick="abrirModalWhatsAppRelatorio('${escaparJsArg(i.telefone)}', '${escaparJsArg(i.nome_fantasia)}')" class="p-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 transition" title="Enviar WhatsApp"><i class="ph-fill ph-whatsapp-logo text-sm"></i></button>` : ''}
              <button type="button" onclick="abrirModalInstituicaoRelatorio('${iJson}')" class="p-1.5 rounded-lg bg-pastelBlue hover:bg-blue-200 text-brandBlue transition" title="Editar"><i class="ph-bold ph-pencil-simple text-sm"></i></button>
              <button type="button" onclick="excluirInstituicaoRelatorio('${escaparJsArg(i.id)}', '${escaparJsArg(i.nome_fantasia)}')" class="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 transition" title="Excluir"><i class="ph-bold ph-trash text-sm"></i></button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

  return {
    codigo: 'INSTITUICOES',
    numero: 11,
    titulo: 'Instituições Parceiras (Consulta e Cadastro)',
    subtitulo: 'Rede de unidades parceiras cadastradas para recebimento e integração logística.',
    resumoInline: `${total} cadastradas • ${ativas} ativas • ${comWhatsapp} com WhatsApp`,
    totalRegistros: total,
    kpis: [
      { label: 'Total de Instituições', valor: `${total} ${total === 1 ? 'cadastrada' : 'cadastradas'}`, subtitulo: 'Unidades cadastradas na rede' },
      { label: 'Ativas / Inativas', valor: `${ativas} / ${total - ativas}`, subtitulo: 'Parcerias em operação' },
      { label: 'Tipos de Unidade', valor: `${Object.keys(porTipo).length}`, subtitulo: 'Classificações cadastradas' },
      { label: 'Com WhatsApp', valor: `${comWhatsapp}`, subtitulo: 'Contatos diretos habilitados' }
    ],
    graficoPrincipal: {
      titulo: 'Instituições por Tipo de Unidade',
      subtitulo: 'Quantidade de parceiros por classificação',
      badge: 'Unidades',
      labels: Object.keys(porTipo),
      datasets: [{ label: 'Instituições', data: Object.values(porTipo), backgroundColor: '#1E3A8A' }],
      vazio: total === 0
    },
    graficoSecundario: {
      titulo: 'Status das Instituições',
      subtitulo: 'Unidades ativas vs. inativas',
      badge: 'Status',
      unidadeCentro: 'unidades',
      labels: ['Ativas', 'Inativas'],
      valores: [ativas, total - ativas],
      cores: ['#10B981', '#94A3B8'],
      vazio: total === 0
    },
    colunas,
    linhas,
    linhasHtml,
    rodapeHtml: '',
    linhasCsv: [
      ['Nome Fantasia', 'CNPJ', 'Tipo Unidade', 'Responsavel', 'WhatsApp', 'Endereco', 'Status'],
      ...linhas
    ]
  };
}

function construirSecaoPorCodigo(codigo, ctx) {
  switch (codigo) {
    case 'VISAO_GERAL': return construirSecaoVisaoGeral(ctx);
    case 'INVENTARIO_FEFO': return construirSecaoInventarioFefo(ctx, false);
    case 'RISCO_PERDAS': return construirSecaoInventarioFefo(ctx, true);
    case 'BALANCO_MINIMO': return construirSecaoBalancoMinimo(ctx);
    case 'OCUPACAO_LOCAIS': return construirSecaoOcupacaoLocais(ctx);
    case 'MOVIMENTACOES': return construirSecaoMovimentacoes(ctx, false);
    case 'PERDAS_DESCARTES': return construirSecaoMovimentacoes(ctx, true);
    case 'CAMPANHAS_FINALIZADAS': return construirSecaoCampanhasFinalizadas(ctx);
    case 'LOGS_AUDITORIA': return construirSecaoLogsAuditoria(ctx);
    case 'DOADORES': return construirSecaoDoadores();
    case 'INSTITUICOES': return construirSecaoInstituicoes();
    default: return construirSecaoVisaoGeral(ctx);
  }
}

/**
 * Monta o pacote completo ou filtrado de seções, KPIs e gráficos com base nos filtros ativos.
 */
function montarPacoteRelatorio(filtros) {
  const ctx = criarContextoBase(filtros);

  if (filtros.tipo === 'COMPLETO') {
    const filtroEstoqueAtivo = filtros.local !== 'TODAS' || filtros.categoria !== 'TODAS';
    const filtroApenasPeriodo = !filtroEstoqueAtivo && (Boolean(filtros.dataInicio) || Boolean(filtros.dataFim));

    let codigos;
    if (!filtros.temFiltroAtivo) {
      codigos = [
        'VISAO_GERAL',
        'INVENTARIO_FEFO',
        'RISCO_PERDAS',
        'BALANCO_MINIMO',
        'OCUPACAO_LOCAIS',
        'MOVIMENTACOES',
        'PERDAS_DESCARTES',
        'CAMPANHAS_FINALIZADAS',
        'LOGS_AUDITORIA',
        'DOADORES',
        'INSTITUICOES'
      ];
    } else if (filtroApenasPeriodo) {
      codigos = [
        'MOVIMENTACOES',
        'PERDAS_DESCARTES',
        'CAMPANHAS_FINALIZADAS',
        'LOGS_AUDITORIA'
      ];
    } else {
      codigos = [
        'VISAO_GERAL',
        'INVENTARIO_FEFO',
        'RISCO_PERDAS',
        'BALANCO_MINIMO',
        'OCUPACAO_LOCAIS',
        'MOVIMENTACOES',
        'PERDAS_DESCARTES'
      ];
    }

    const secoes = codigos.map((cod, idx) => {
      const sec = construirSecaoPorCodigo(cod, ctx);
      sec.numero = idx + 1;
      return sec;
    });

    const secPrincipal = secoes[0];
    const totalUnidades = ctx.lotesFiltrados.reduce((acc, l) => acc + l.quantidadeAtual, 0);
    const { criticos } = contarProdutosAbaixoMinimo(ctx.lotesFiltrados);
    const vencendo = ctx.lotesFiltrados.filter((l) => l.diasRestantes <= 30).length;
    const totalCategorias = ctx.todasCategorias.length;

    const qtdMovs = ctx.movimentacoes.length;
    const qtdCamps = campanhasAwsRelatorio.filter((c) => c.status === 'encerrada').length;
    const qtdDoadores = doadoresAwsRelatorio.length;
    const qtdInst = instituicoesAwsRelatorio.length;

    const kpisConsolidados = !filtros.temFiltroAtivo
      ? [
        {
          label: 'Total em Estoque',
          valor: `${formatarNumero(totalUnidades)} ${totalUnidades === 1 ? 'unidade' : 'unidades'}`,
          subtitulo: `${ctx.lotesFiltrados.length} ${ctx.lotesFiltrados.length === 1 ? 'lote' : 'lotes'} • ${totalCategorias} ${totalCategorias === 1 ? 'categoria' : 'categorias'}`
        },
        {
          label: 'Alertas Operacionais',
          valor: `${criticos.length} abaixo do mínimo / ${vencendo} vencendo`,
          subtitulo: 'Itens em falta e vencimentos em até 30 dias'
        },
        {
          label: 'Movimentações e Campanhas',
          valor: `${qtdMovs} ${qtdMovs === 1 ? 'movimentação' : 'movimentações'} / ${qtdCamps} ${qtdCamps === 1 ? 'campanha' : 'campanhas'}`,
          subtitulo: `${logsAuditoriaAws.length} ${logsAuditoriaAws.length === 1 ? 'registro de auditoria' : 'registros de auditoria'}`
        },
        {
          label: 'Rede de Apoio',
          valor: `${qtdDoadores} ${qtdDoadores === 1 ? 'doador' : 'doadores'} / ${qtdInst} ${qtdInst === 1 ? 'instituição' : 'instituições'}`,
          subtitulo: `${ctx.locaisReconciliados.length} ${ctx.locaisReconciliados.length === 1 ? 'local' : 'locais'} de armazenamento`
        }
      ]
      : secPrincipal.kpis;

    return {
      modoCompleto: true,
      tituloDocumento: !filtros.temFiltroAtivo
        ? 'Relatório Institucional Completo — Todas as Categorias'
        : 'Relatório Consolidado com Filtros Ativos',
      subtituloDocumento: !filtros.temFiltroAtivo
        ? 'Consolidado integral com todas as categorias de alimentos, estoque, validades, movimentações, campanhas, auditoria e rede.'
        : 'Recorte consolidado conforme os filtros aplicados na central de relatórios.',
      escopoRotulo: !filtros.temFiltroAtivo
        ? 'Relatório Completo (Todas as Categorias)'
        : 'Consolidado Filtrado',
      nomeArquivoBase: !filtros.temFiltroAtivo
        ? 'relatorio_completo_casadacrianca'
        : 'relatorio_filtrado_casadacrianca',
      kpis: kpisConsolidados,
      graficoPrincipal: secPrincipal.graficoPrincipal,
      graficoSecundario: secPrincipal.graficoSecundario,
      secaoPrincipalTela: secPrincipal,
      secoes
    };
  }

  const secaoUnica = construirSecaoPorCodigo(filtros.tipo, ctx);
  secaoUnica.numero = 1;

  return {
    modoCompleto: false,
    tituloDocumento: secaoUnica.titulo,
    subtituloDocumento: secaoUnica.subtitulo,
    escopoRotulo: secaoUnica.titulo,
    nomeArquivoBase: `relatorio_${filtros.tipo.toLowerCase()}_casadacrianca`,
    kpis: secaoUnica.kpis,
    graficoPrincipal: secaoUnica.graficoPrincipal,
    graficoSecundario: secaoUnica.graficoSecundario,
    secaoPrincipalTela: secaoUnica,
    secoes: [secaoUnica]
  };
}

// ==========================================
// RENDERIZAÇÃO DA INTERFACE WEB E GRÁFICOS
// ==========================================

function atualizarBarraStatusFiltros(filtros, pacote) {
  const badge = document.getElementById('badge-escopo-pdf');
  const btnLimpar = document.getElementById('btn-limpar-filtros');

  if (badge) {
    if (!filtros.temFiltroAtivo) {
      badge.className = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-pastelGreen text-emerald-900 border border-emerald-200 font-bold text-[10px]';
      badge.textContent = `Sem filtros ativos • PDF gera relatório completo (${pacote.secoes.length} módulos / todas as categorias)`;
    } else {
      const ativos = [];
      if (filtros.tipo !== 'COMPLETO') ativos.push(`Tipo: ${pacote.secaoPrincipalTela.titulo}`);
      if (filtros.local !== 'TODAS') ativos.push(`Local: ${filtros.local}`);
      if (filtros.categoria !== 'TODAS') ativos.push(`Categoria: ${filtros.categoria}`);
      if (filtros.dataInicio || filtros.dataFim) ativos.push(`Período: ${filtros.periodoRotulo}`);
      badge.className = 'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-pastelBlue text-brandBlue border border-blue-200 font-bold text-[10px]';
      badge.textContent = `Filtro ativo (${ativos.join(' • ')}) • PDF gera este recorte`;
    }
  }

  if (btnLimpar) {
    btnLimpar.classList.toggle('hidden', !filtros.temFiltroAtivo);
  }
}

function atualizarKpisRelatorio(kpis, tituloRelatorio) {
  const lista = Array.isArray(kpis) ? kpis : [];
  for (let idx = 0; idx < 4; idx += 1) {
    const item = lista[idx] || { label: `Indicador ${idx + 1}`, valor: '--', subtitulo: '' };
    const elLabel = document.getElementById(`rel-kpi-${idx + 1}-label`);
    const elValor = document.getElementById(`rel-kpi-${idx + 1}`);
    const elSub = document.getElementById(`rel-kpi-${idx + 1}-sub`);
    if (elLabel) elLabel.textContent = item.label;
    if (elValor) elValor.textContent = item.valor;
    if (elSub) elSub.textContent = item.subtitulo || '';
  }

  ultimoResumoTextoWhatsApp =
    `*${tituloRelatorio || 'Relatório'}* — Casa da Criança\n` +
    lista.map((k) => `• ${k.label}: ${k.valor}`).join('\n') +
    `\nEmitido em ${new Date().toLocaleString('pt-BR')}`;
}

function renderizarGraficosRelatorio(configPrincipal, configSecundario) {
  const altoContraste = typeof document !== 'undefined' && document.documentElement?.classList?.contains('high-contrast');
  const corTextoTitulo = altoContraste ? '#F8FAFC' : '#1E293B';
  const corTextoMuted = altoContraste ? '#CBD5E1' : '#475569';
  const corGrade = altoContraste ? 'rgba(148, 163, 184, 0.22)' : '#E2E8F0';
  const corBordaDonut = altoContraste ? '#1E293B' : '#FFFFFF';

  const elT1 = document.getElementById('titulo-grafico-1');
  const elS1 = document.getElementById('subtitulo-grafico-1');
  const elB1 = document.getElementById('badge-grafico-1');
  const elT2 = document.getElementById('titulo-grafico-2');
  const elS2 = document.getElementById('subtitulo-grafico-2');
  const elB2 = document.getElementById('badge-grafico-2');

  if (elT1) elT1.textContent = configPrincipal?.titulo || 'Gráfico Comparativo';
  if (elS1) elS1.textContent = configPrincipal?.subtitulo || '';
  if (elB1) elB1.textContent = configPrincipal?.badge || 'Comparativo';
  if (elT2) elT2.textContent = configSecundario?.titulo || 'Distribuição';
  if (elS2) elS2.textContent = configSecundario?.subtitulo || '';
  if (elB2) elB2.textContent = configSecundario?.badge || 'Proporção';

  if (graficoPrincipalInstancia && typeof graficoPrincipalInstancia.destroy === 'function') {
    graficoPrincipalInstancia.destroy();
    graficoPrincipalInstancia = null;
  }
  if (graficoSecundarioInstancia && typeof graficoSecundarioInstancia.destroy === 'function') {
    graficoSecundarioInstancia.destroy();
    graficoSecundarioInstancia = null;
  }

  const canvas1 = document.getElementById('grafico-principal');
  const empty1 = document.getElementById('empty-grafico-1');
  const labels1 = Array.isArray(configPrincipal?.labels) ? configPrincipal.labels : [];
  const datasetsBrutos1 = Array.isArray(configPrincipal?.datasets) ? configPrincipal.datasets : [];
  const principalVazio = Boolean(configPrincipal?.vazio) || labels1.length === 0 || datasetsBrutos1.length === 0;

  if (empty1) empty1.classList.toggle('hidden', !principalVazio);
  if (canvas1) canvas1.classList.toggle('hidden', principalVazio);

  if (!principalVazio && typeof Chart !== 'undefined' && canvas1) {
    const ctx1 = typeof canvas1.getContext === 'function' ? canvas1.getContext('2d') : null;
    if (ctx1) {
      const tipoPreferido = document.getElementById('tipo-grafico-preferido')?.value || 'bar';
      const ehHorizontal = tipoPreferido === 'horizontalBar';
      const ehLinha = tipoPreferido === 'line';
      const tipoChart = ehLinha ? 'line' : 'bar';
      const indexAxis = ehHorizontal ? 'y' : 'x';

      const datasets1 = datasetsBrutos1.map((ds, idx) => {
        const corBase = typeof ds.backgroundColor === 'string'
          ? ds.backgroundColor
          : PALETA_CORES[idx % PALETA_CORES.length];

        if (ehLinha) {
          return {
            label: ds.label || `Série ${idx + 1}`,
            data: Array.isArray(ds.data) ? ds.data : [],
            borderColor: corBase,
            backgroundColor: hexParaRgbaWeb(corBase, 0.16),
            fill: true,
            tension: 0.3,
            borderWidth: 2.5,
            pointRadius: 4,
            pointHoverRadius: 6,
            pointBackgroundColor: '#FFFFFF',
            pointBorderColor: corBase,
            pointBorderWidth: 2
          };
        }

        return {
          label: ds.label || `Série ${idx + 1}`,
          data: Array.isArray(ds.data) ? ds.data : [],
          backgroundColor: ds.backgroundColor || corBase,
          borderRadius: 6,
          borderSkipped: false,
          maxBarThickness: 44
        };
      });

      const truncarLabel = (val, index) => {
        const txt = String(labels1[index] ?? val ?? '');
        const max = ehHorizontal ? 22 : 16;
        return txt.length > max ? `${txt.slice(0, max - 2)}...` : txt;
      };

      const eixoValor = {
        beginAtZero: true,
        grid: { color: corGrade },
        ticks: {
          precision: 0,
          color: corTextoMuted,
          font: { size: 11 }
        }
      };

      const eixoCategoria = {
        grid: { display: false },
        ticks: {
          autoSkip: false,
          maxRotation: ehHorizontal ? 0 : 28,
          color: corTextoTitulo,
          font: { size: 10, weight: '600' },
          callback: truncarLabel
        }
      };

      graficoPrincipalInstancia = new Chart(ctx1, {
        type: tipoChart,
        data: { labels: labels1, datasets: datasets1 },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis,
          layout: { padding: { top: 6, right: 8, bottom: 2, left: 4 } },
          plugins: {
            legend: {
              display: datasets1.length > 1,
              position: 'bottom',
              labels: { boxWidth: 12, color: corTextoTitulo, font: { size: 11 } }
            },
            tooltip: {
              callbacks: {
                title(items) {
                  if (!items || !items.length) return '';
                  const idx = items[0].dataIndex;
                  return String(labels1[idx] ?? items[0].label ?? '');
                }
              }
            }
          },
          scales: ehHorizontal
            ? { x: eixoValor, y: eixoCategoria }
            : { x: eixoCategoria, y: eixoValor }
        }
      });
    }
  }

  // Gráfico Secundário (Doughnut com legenda estruturada ao lado)
  const canvas2 = document.getElementById('grafico-secundario');
  const empty2 = document.getElementById('empty-grafico-2');
  const overlayCentro = document.getElementById('donut-centro-overlay');
  const centroValor = document.getElementById('donut-centro-valor');
  const centroLabel = document.getElementById('donut-centro-label');
  const legendaBox = document.getElementById('legenda-grafico-secundario');

  const labels2 = Array.isArray(configSecundario?.labels) ? configSecundario.labels : [];
  const valores2 = Array.isArray(configSecundario?.valores) ? configSecundario.valores.map((v) => Math.max(0, Number(v) || 0)) : [];
  const total2 = valores2.reduce((acc, v) => acc + v, 0);
  const secundarioVazio = Boolean(configSecundario?.vazio) || labels2.length === 0 || total2 <= 0;

  if (empty2) empty2.classList.toggle('hidden', !secundarioVazio);
  if (overlayCentro) overlayCentro.classList.toggle('hidden', secundarioVazio);

  if (secundarioVazio) {
    if (legendaBox) legendaBox.innerHTML = '';
    if (centroValor) centroValor.textContent = '0';
    return;
  }

  const cores2 = Array.isArray(configSecundario?.cores) && configSecundario.cores.length > 0
    ? configSecundario.cores
    : PALETA_CORES;

  if (centroValor) centroValor.textContent = formatarNumero(total2);
  if (centroLabel) centroLabel.textContent = configSecundario?.unidadeCentro || 'total';

  if (legendaBox) {
    legendaBox.innerHTML = labels2.map((lbl, idx) => {
      const val = valores2[idx] || 0;
      const perc = total2 > 0 ? Math.round((val / total2) * 100) : 0;
      const cor = cores2[idx % cores2.length];
      return `
        <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-100 text-[11px]">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${escaparTextoSeguro(cor)}"></span>
            <span class="font-semibold text-slate-700 leading-snug break-words" title="${escaparTextoSeguro(lbl)}">${escaparTextoSeguro(lbl)}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <span class="text-slate-500 font-medium">${formatarNumero(val)}</span>
            <span class="font-bold text-brandBlue min-w-[34px] text-right">${perc}%</span>
          </div>
        </div>
      `;
    }).join('');
  }

  if (typeof Chart !== 'undefined' && canvas2) {
    const ctx2 = typeof canvas2.getContext === 'function' ? canvas2.getContext('2d') : null;
    if (ctx2) {
      graficoSecundarioInstancia = new Chart(ctx2, {
        type: 'doughnut',
        data: {
          labels: labels2,
          datasets: [{
            data: valores2,
            backgroundColor: labels2.map((_, idx) => cores2[idx % cores2.length]),
            borderWidth: 2.5,
            borderColor: corBordaDonut
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const val = Number(ctx.raw || 0);
                  const perc = total2 > 0 ? Math.round((val / total2) * 100) : 0;
                  return ` ${ctx.label}: ${formatarNumero(val)} (${perc}%)`;
                }
              }
            }
          }
        }
      });
    }
  }
}

function renderizarResumoModulosCompleto(secoes, visivel) {
  const container = document.getElementById('resumo-modulos-completo');
  const grid = document.getElementById('grid-modulos-completo');
  const badgeQtd = document.getElementById('badge-qtd-modulos');
  if (!container || !grid) return;

  container.classList.toggle('hidden', !visivel);
  if (!visivel) return;

  if (badgeQtd) {
    badgeQtd.textContent = `${secoes.length} módulo(s) incluído(s) no PDF`;
  }

  grid.innerHTML = secoes.map((sec) => `
    <button type="button" onclick="selecionarTipoRelatorioRapido('${escaparJsArg(sec.codigo)}')" class="text-left p-3 rounded-xl bg-slate-50 hover:bg-pastelBlue/50 border border-slate-200 hover:border-blue-300 transition flex flex-col justify-between gap-1.5 group">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[10px] font-bold uppercase tracking-wide text-brandBlue bg-pastelBlue px-2 py-0.5 rounded-md">${String(sec.numero).padStart(2, '0')}</span>
        <span class="text-[10px] font-bold text-slate-600 bg-white px-2 py-0.5 rounded-md border border-slate-200">${sec.totalRegistros} ${sec.totalRegistros === 1 ? 'registro' : 'registros'}</span>
      </div>
      <h3 class="text-xs font-bold text-brandBlue group-hover:underline leading-snug">${escaparTextoSeguro(sec.titulo)}</h3>
      <p class="text-[11px] text-slate-500 truncate" title="${escaparTextoSeguro(sec.resumoInline)}">${escaparTextoSeguro(sec.resumoInline)}</p>
    </button>
  `).join('');
}

function renderizarTabelaRelatorio(secao) {
  const tituloEl = document.getElementById('titulo-tabela-relatorio');
  const subEl = document.getElementById('subtitulo-tabela-relatorio');
  const contadorEl = document.getElementById('contador-linhas-tabela');
  const thead = document.getElementById('thead-relatorio');
  const tbody = document.getElementById('tbody-relatorio');
  const tfoot = document.getElementById('tfoot-relatorio');

  if (tituloEl) tituloEl.textContent = secao.titulo;
  if (subEl) subEl.textContent = secao.subtitulo || 'Dados consolidados em tempo real para prestação de contas.';
  if (contadorEl) contadorEl.textContent = `${secao.totalRegistros} registro(s)`;

  if (thead) {
    thead.innerHTML = `
      <tr>
        ${secao.colunas.map((col) => {
          const alinhamento = col.alinhamento === 'center'
            ? 'text-center'
            : col.alinhamento === 'right'
              ? 'text-right'
              : 'text-left';
          return `<th class="px-3 py-2.5 whitespace-nowrap ${alinhamento}">${escaparTextoSeguro(col.titulo)}</th>`;
        }).join('')}
      </tr>
    `;
  }

  if (tbody) tbody.innerHTML = secao.linhasHtml;

  if (tfoot) {
    if (secao.rodapeHtml) {
      tfoot.innerHTML = secao.rodapeHtml;
      tfoot.classList.remove('hidden');
    } else {
      tfoot.innerHTML = '';
      tfoot.classList.add('hidden');
    }
  }
}

function renderizarRelatorioSelecionado() {
  if (!dadosAwsRelatorio) return;

  const agoraStr = new Date().toLocaleString('pt-BR');
  const elEmissao = document.getElementById('data-emissao-relatorio');
  if (elEmissao) elEmissao.textContent = `Emitido em ${agoraStr}`;

  const filtros = obterEstadoFiltrosRelatorio();
  const pacote = montarPacoteRelatorio(filtros);
  ultimoPacoteRelatorio = pacote;

  atualizarBarraStatusFiltros(filtros, pacote);
  atualizarKpisRelatorio(pacote.kpis, pacote.tituloDocumento);
  renderizarGraficosRelatorio(pacote.graficoPrincipal, pacote.graficoSecundario);
  renderizarResumoModulosCompleto(pacote.secoes, pacote.modoCompleto);
  renderizarTabelaRelatorio(pacote.secaoPrincipalTela);

  // Mantém linhasExportacaoCsv sincronizadas para exportação CSV
  if (pacote.modoCompleto && pacote.secoes.length > 1) {
    const linhasConsolidadas = [];
    pacote.secoes.forEach((sec, idx) => {
      if (idx > 0) linhasConsolidadas.push([]);
      linhasConsolidadas.push([`=== ${String(sec.numero).padStart(2, '0')}. ${sec.titulo} ===`]);
      if (Array.isArray(sec.linhasCsv)) {
        sec.linhasCsv.forEach((l) => linhasConsolidadas.push(l));
      }
    });
    linhasExportacaoCsv = linhasConsolidadas;
  } else {
    linhasExportacaoCsv = pacote.secaoPrincipalTela.linhasCsv || [];
  }
}

async function carregarDadosRelatorioAws() {
  const icone = document.getElementById('icone-sync-relatorio');
  const alerta = document.getElementById('alerta-erro-relatorios');
  if (icone) icone.classList.add('animate-spin');
  if (alerta) alerta.classList.add('hidden');

  try {
    const [dadosEstoque, respCategorias, campanhas, respLogs, respDoadores, respInsts] = await Promise.all([
      carregarDadosEstoqueAws(),
      executarAcaoEstoqueAws({ acao: 'listar_categorias' }).catch(() => ({ categorias: [] })),
      carregarCampanhasReconciliadas().catch(() => []),
      executarAcaoEstoqueAws({ acao: 'consultar_logs_auditoria' }).catch(() => ({ logs: [] })),
      executarAcaoEstoqueAws({ acao: 'consultar_doadores' }).catch(() => ({ doadores: [] })),
      executarAcaoEstoqueAws({ acao: 'consultar_instituicoes' }).catch(() => ({ instituicoes: [] }))
    ]);

    dadosAwsRelatorio = dadosEstoque;
    categoriasAwsRelatorio = mesclarTodasCategoriasAlimentos(
      dadosEstoque.lotes,
      Array.isArray(respCategorias?.categorias) ? respCategorias.categorias : []
    );
    campanhasAwsRelatorio = Array.isArray(campanhas) ? campanhas : [];
    logsAuditoriaAws = Array.isArray(respLogs?.logs) ? respLogs.logs : [];

    doadoresAwsRelatorio = (Array.isArray(respDoadores?.doadores) ? respDoadores.doadores : []).map((d) => ({
      id: String(d.id_doador || d.id || ''),
      nome_completo: String(d.nome_completo || d.nome_completo_doador || d.nome || 'Doador').trim(),
      tipo: String(d.tipo || 'PF').toUpperCase() === 'PJ' ? 'PJ' : 'PF',
      documento: String(d.documento || d.cpf_doador || ''),
      telefone: String(d.telefone || d.telefone_doador || '').replace(/\D/g, ''),
      data_cadastro: String(d.data_cadastro || ''),
      observacoes: String(d.observacoes || d.endereco || ''),
      status_ativo: d.status_ativo !== false
    }));

    instituicoesAwsRelatorio = (Array.isArray(respInsts?.instituicoes) ? respInsts.instituicoes : []).map((i) => ({
      id: String(i.id_instituicao || i.id || ''),
      nome_fantasia: String(i.nome_fantasia || i.nome_instituicao || i.nome || 'Instituição').trim(),
      razao_social: String(i.razao_social || i.nome_fantasia || ''),
      cnpj: String(i.cnpj || i.cnpj_instituicao || ''),
      tipo_unidade: String(i.tipo_unidade || 'Unidade Parceira'),
      endereco: String(i.endereco || ''),
      telefone: String(i.telefone || '').replace(/\D/g, ''),
      responsavel: String(i.responsavel || ''),
      data_fundacao: String(i.data_fundacao || ''),
      status_ativo: i.status_ativo !== false
    }));

    // Popula filtro de locais
    const selLocal = document.getElementById('relatorio-prateleira');
    if (selLocal) {
      const localAtual = selLocal.value || 'TODAS';
      selLocal.innerHTML = `<option value="TODAS">Todos os locais (${dadosAwsRelatorio.locaisReconciliados.length})</option>` +
        dadosAwsRelatorio.locaisReconciliados.map((l) => `<option value="${escaparTextoSeguro(l.nome)}">${escaparTextoSeguro(l.nome)}</option>`).join('');
      const existeLocal = localAtual === 'TODAS' || dadosAwsRelatorio.locaisReconciliados.some((l) => l.nome === localAtual);
      selLocal.value = existeLocal ? localAtual : 'TODAS';
    }

    // Popula filtro de categorias com TODAS as categorias homologadas + em estoque
    const selCat = document.getElementById('relatorio-categoria');
    if (selCat) {
      const catAtual = selCat.value || 'TODAS';
      selCat.innerHTML = `<option value="TODAS">Todas as categorias (${categoriasAwsRelatorio.length})</option>` +
        categoriasAwsRelatorio.map((c) => `<option value="${escaparTextoSeguro(c)}">${escaparTextoSeguro(c)}</option>`).join('');
      const existeCat = catAtual === 'TODAS' || categoriasAwsRelatorio.includes(catAtual);
      selCat.value = existeCat ? catAtual : 'TODAS';
    }

    iniciarObservadorContraste();
    renderizarRelatorioSelecionado();
  } catch (erro) {
    console.error('Erro ao carregar relatórios:', erro);
    if (alerta) {
      alerta.textContent = `Não foi possível carregar os dados para os relatórios: ${erro.message}`;
      alerta.classList.remove('hidden');
    }
  } finally {
    if (icone) icone.classList.remove('animate-spin');
  }
}

function iniciarObservadorContraste() {
  if (observadorContrasteInicializado) return;
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.documentElement) return;
  observadorContrasteInicializado = true;

  const observer = new MutationObserver(() => {
    if (ultimoPacoteRelatorio) {
      renderizarGraficosRelatorio(
        ultimoPacoteRelatorio.graficoPrincipal,
        ultimoPacoteRelatorio.graficoSecundario
      );
    }
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
}

function obterNomeEmissorSessao() {
  try {
    if (typeof localStorage === 'undefined') return 'Administrador';
    const chave = typeof CHAVE_SESSAO_ADMIN === 'string' ? CHAVE_SESSAO_ADMIN : 'dg_sessao_admin';
    const raw = localStorage.getItem(chave);
    if (!raw) return 'Administrador';
    const sessao = JSON.parse(raw);
    return String(sessao?.nome || sessao?.nome_usuario || sessao?.email || 'Administrador').trim();
  } catch (_) {
    return 'Administrador';
  }
}

function exportarRelatorioPdfLocal() {
  const alerta = document.getElementById('alerta-erro-relatorios');
  if (alerta) alerta.classList.add('hidden');

  if (!dadosAwsRelatorio) {
    if (alerta) {
      alerta.textContent = 'Aguarde o carregamento completo dos dados antes de gerar o PDF.';
      alerta.classList.remove('hidden');
    }
    return;
  }

  const motorPdf = typeof window !== 'undefined' ? window.RelatoriosPdfEngine : globalThis.RelatoriosPdfEngine;
  if (!motorPdf || typeof motorPdf.gerarPdfRelatorioInstitucional !== 'function') {
    if (alerta) {
      alerta.textContent = 'Motor dedicado de geração de PDF não encontrado. Recarregue a página.';
      alerta.classList.remove('hidden');
    }
    return;
  }

  const btnPdf = document.getElementById('btn-baixar-pdf');
  const htmlOriginalBtn = btnPdf ? btnPdf.innerHTML : '';
  if (btnPdf) {
    btnPdf.disabled = true;
    btnPdf.innerHTML = '<i class="ph ph-spinner-gap animate-spin text-sm shrink-0"></i><span>Gerando PDF...</span>';
  }

  try {
    const filtros = obterEstadoFiltrosRelatorio();
    const pacote = montarPacoteRelatorio(filtros);
    const dataIso = new Date().toISOString().split('T')[0];

    motorPdf.gerarPdfRelatorioInstitucional({
      nomeArquivo: `${pacote.nomeArquivoBase}_${dataIso}.pdf`,
      tituloDocumento: pacote.tituloDocumento,
      subtituloDocumento: pacote.subtituloDocumento,
      emitidoEm: new Date().toLocaleString('pt-BR'),
      emissor: obterNomeEmissorSessao(),
      escopoRotulo: pacote.escopoRotulo,
      localFiltro: filtros.localRotulo,
      categoriaFiltro: filtros.categoriaRotulo,
      periodoRotulo: filtros.periodoRotulo,
      tipoGraficoPreferido: filtros.tipoGrafico,
      kpis: pacote.kpis,
      graficoPrincipal: pacote.graficoPrincipal,
      graficoSecundario: pacote.graficoSecundario,
      secoes: pacote.secoes
    });
  } catch (erro) {
    console.error('Erro ao gerar PDF:', erro);
    if (alerta) {
      alerta.textContent = `Erro ao gerar o PDF: ${erro.message}`;
      alerta.classList.remove('hidden');
    }
  } finally {
    if (btnPdf) {
      btnPdf.disabled = false;
      btnPdf.innerHTML = htmlOriginalBtn || '<i class="ph-bold ph-file-pdf text-sm shrink-0"></i><span>Baixar PDF</span>';
    }
  }
}

function exportarRelatorioCsv() {
  if (!linhasExportacaoCsv || linhasExportacaoCsv.length === 0) {
    alert('Aguarde o carregamento dos dados antes de exportar.');
    return;
  }
  const filtros = obterEstadoFiltrosRelatorio();
  const baseNome = ultimoPacoteRelatorio?.nomeArquivoBase || `relatorio_${filtros.tipo.toLowerCase()}_casadacrianca`;
  const conteudoCsv = '\uFEFF' + linhasExportacaoCsv.map((linha) =>
    linha.map((celula) => `"${String(celula ?? '').replace(/"/g, '""')}"`).join(';')
  ).join('\r\n');

  const blob = new Blob([conteudoCsv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${baseNome}_${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// ==========================================
// CRUD DOADORES E INSTITUIÇÕES (IGUAL MOBILE)
// ==========================================
function abrirModalDoadorRelatorio(dEncoded = null) {
  const d = dEncoded ? JSON.parse(decodeURIComponent(dEncoded)) : null;
  document.getElementById('titulo-modal-doador-rel').textContent = d ? `Editar ${d.nome_completo}` : 'Cadastrar Doador';
  document.getElementById('rel-doador-id').value = d ? d.id : '';
  document.getElementById('rel-doador-nome').value = d ? d.nome_completo : '';
  document.getElementById('rel-doador-tipo').value = d ? d.tipo : 'PF';
  document.getElementById('rel-doador-doc').value = d ? d.documento : '';
  document.getElementById('rel-doador-tel').value = d ? d.telefone : '';
  document.getElementById('rel-doador-obs').value = d ? d.observacoes : '';
  document.getElementById('rel-doador-ativo').checked = d ? d.status_ativo : true;
  abrirModal('modal-doador-relatorio');
}

async function salvarDoadorRelatorio(event) {
  event.preventDefault();
  const id = document.getElementById('rel-doador-id').value;
  const nome = document.getElementById('rel-doador-nome').value.trim();
  const tipo = document.getElementById('rel-doador-tipo').value;
  const documento = document.getElementById('rel-doador-doc').value.trim();
  const telefone = document.getElementById('rel-doador-tel').value.replace(/\D/g, '');
  const observacoes = document.getElementById('rel-doador-obs').value.trim();
  const statusAtivo = document.getElementById('rel-doador-ativo').checked;

  const btn = document.getElementById('btn-salvar-doador-rel');
  btn.disabled = true;
  try {
    await executarAcaoEstoqueAws({
      acao: id ? 'atualizar_doador' : 'cadastrar_doador',
      id_doador: id || undefined,
      nome,
      nome_completo: nome,
      tipo,
      cpf: documento,
      documento,
      telefone,
      endereco: observacoes,
      observacoes,
      status_ativo: statusAtivo
    });
    fecharModal('modal-doador-relatorio');
    document.getElementById('tipo-relatorio').value = 'DOADORES';
    await carregarDadosRelatorioAws();
  } catch (erro) {
    alert(`Erro ao salvar doador: ${erro.message}`);
  } finally {
    btn.disabled = false;
  }
}

async function excluirDoadorRelatorio(id, nome) {
  if (!confirm(`Deseja excluir o doador "${nome}"?`)) return;
  try {
    await executarAcaoEstoqueAws({ acao: 'excluir_doador', id_doador: id });
    await carregarDadosRelatorioAws();
  } catch (erro) {
    alert(`Erro ao excluir doador: ${erro.message}`);
  }
}

function abrirModalInstituicaoRelatorio(iEncoded = null) {
  const inst = iEncoded ? JSON.parse(decodeURIComponent(iEncoded)) : null;
  document.getElementById('titulo-modal-inst-rel').textContent = inst ? `Editar ${inst.nome_fantasia}` : 'Cadastrar Instituição';
  document.getElementById('rel-inst-id').value = inst ? inst.id : '';
  document.getElementById('rel-inst-fantasia').value = inst ? inst.nome_fantasia : '';
  document.getElementById('rel-inst-razao').value = inst ? inst.razao_social : '';
  document.getElementById('rel-inst-cnpj').value = inst ? inst.cnpj : '';
  document.getElementById('rel-inst-tipo').value = inst ? inst.tipo_unidade : 'Unidade Parceira';
  document.getElementById('rel-inst-resp').value = inst ? inst.responsavel : '';
  document.getElementById('rel-inst-tel').value = inst ? inst.telefone : '';
  document.getElementById('rel-inst-end').value = inst ? inst.endereco : '';
  document.getElementById('rel-inst-ativo').checked = inst ? inst.status_ativo : true;
  abrirModal('modal-instituicao-relatorio');
}

async function salvarInstituicaoRelatorio(event) {
  event.preventDefault();
  const id = document.getElementById('rel-inst-id').value;
  const nomeFantasia = document.getElementById('rel-inst-fantasia').value.trim();
  const razaoSocial = document.getElementById('rel-inst-razao').value.trim() || nomeFantasia;
  const cnpj = document.getElementById('rel-inst-cnpj').value.trim();
  const tipoUnidade = document.getElementById('rel-inst-tipo').value.trim() || 'Unidade Parceira';
  const responsavel = document.getElementById('rel-inst-resp').value.trim();
  const telefone = document.getElementById('rel-inst-tel').value.replace(/\D/g, '');
  const endereco = document.getElementById('rel-inst-end').value.trim();
  const statusAtivo = document.getElementById('rel-inst-ativo').checked;

  const btn = document.getElementById('btn-salvar-inst-rel');
  btn.disabled = true;
  try {
    await executarAcaoEstoqueAws({
      acao: id ? 'atualizar_instituicao' : 'cadastrar_instituicao',
      id_instituicao: id || undefined,
      nome: nomeFantasia,
      nome_fantasia: nomeFantasia,
      razao_social: razaoSocial,
      cnpj,
      tipo_unidade: tipoUnidade,
      responsavel,
      telefone,
      endereco,
      status_ativo: statusAtivo
    });
    fecharModal('modal-instituicao-relatorio');
    document.getElementById('tipo-relatorio').value = 'INSTITUICOES';
    await carregarDadosRelatorioAws();
  } catch (erro) {
    alert(`Erro ao salvar instituição: ${erro.message}`);
  } finally {
    btn.disabled = false;
  }
}

async function excluirInstituicaoRelatorio(id, nome) {
  if (!confirm(`Deseja excluir a instituição "${nome}"?`)) return;
  try {
    await executarAcaoEstoqueAws({ acao: 'excluir_instituicao', id_instituicao: id });
    await carregarDadosRelatorioAws();
  } catch (erro) {
    alert(`Erro ao excluir instituição: ${erro.message}`);
  }
}

// ==========================================
// ENVIO DE MENSAGENS VIA WHATSAPP (SEM E-MAIL)
// ==========================================
let wppRelItensSelecionados = [];
let wppRelCampanhasSelecionadas = new Set();
let wppRelNomePre = '';

function abrirModalWhatsAppRelatorio(telefonePre = '', nomePre = '') {
  wppRelItensSelecionados = [];
  wppRelCampanhasSelecionadas = new Set();
  wppRelNomePre = nomePre || '';

  const selectDest = document.getElementById('wpp-destinatario-select');
  const contatos = [
    ...doadoresAwsRelatorio.filter((d) => d.telefone).map((d) => ({
      nome: `Doador: ${d.nome_completo}`,
      tel: d.telefone
    })),
    ...instituicoesAwsRelatorio.filter((i) => i.telefone).map((i) => ({
      nome: `Instituição: ${i.nome_fantasia}`,
      tel: i.telefone
    }))
  ];

  selectDest.innerHTML = `<option value="">-- Selecionar contato cadastrado ou digitar abaixo --</option>` +
    contatos.map((c) => `<option value="${escaparTextoSeguro(c.tel)}">${escaparTextoSeguro(c.nome)} (${escaparTextoSeguro(c.tel)})</option>`).join('');

  const selectItem = document.getElementById('wpp-rel-item-select');
  const prods = dadosAwsRelatorio?.produtosAgrupados || [];
  if (selectItem) {
    selectItem.innerHTML = prods.length > 0
      ? prods.map((p) => {
          const faltam = Math.max(0, p.estoqueMinimo - p.quantidadeTotal);
          const texto = faltam > 0 ? `${p.nomeProduto} (Faltam ${faltam} un.)` : `${p.nomeProduto} (${p.quantidadeTotal} un.)`;
          return `<option value="${escaparTextoSeguro(texto)}">${escaparTextoSeguro(texto)}</option>`;
        }).join('')
      : `<option value="Alimentos Não Perecíveis">Alimentos Não Perecíveis</option>`;
  }

  const containerCamps = document.getElementById('wpp-rel-campanhas-ativas');
  const ativas = campanhasAwsRelatorio.filter((c) => c.status === 'aprovada');
  if (containerCamps) {
    containerCamps.innerHTML = ativas.length > 0
      ? ativas.map((c) => `
          <label class="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer text-[11px]">
            <span class="flex items-center gap-1.5 min-w-0 flex-1">
              <input type="checkbox" onchange="alternarCampanhaWhatsAppRel('${escaparJsArg(c.idCampanha)}', this.checked)" class="w-3.5 h-3.5 accent-brandBlue shrink-0">
              <span class="font-bold text-brandBlue truncate">${escaparTextoSeguro(c.titulo)}</span>
            </span>
            <span class="text-[10px] text-slate-500 shrink-0">${c.arrecadadoUnidades}/${c.metaUnidades} un.</span>
          </label>
        `).join('')
      : `<p class="text-[11px] text-slate-400">Nenhuma campanha ativa no momento.</p>`;
  }

  document.getElementById('wpp-numero-destino').value = telefonePre ? telefonePre.replace(/\D/g, '') : '';
  renderizarChipsWhatsAppRelatorio();
  atualizarTextoMensagemWhatsAppRel();
  abrirModal('modal-whatsapp-relatorio');
}

function adicionarItemWhatsAppRelatorio() {
  const select = document.getElementById('wpp-rel-item-select');
  const val = (select?.value || '').trim();
  if (!val || wppRelItensSelecionados.includes(val)) return;
  wppRelItensSelecionados.push(val);
  renderizarChipsWhatsAppRelatorio();
  atualizarTextoMensagemWhatsAppRel();
}

function removerItemWhatsAppRelatorio(idx) {
  wppRelItensSelecionados.splice(idx, 1);
  renderizarChipsWhatsAppRelatorio();
  atualizarTextoMensagemWhatsAppRel();
}

function renderizarChipsWhatsAppRelatorio() {
  const box = document.getElementById('wpp-rel-itens-chips');
  if (!box) return;
  box.innerHTML = wppRelItensSelecionados.map((item, idx) => `
    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-pastelBlue text-brandBlue font-bold text-[10px]">
      <span>${escaparTextoSeguro(item)}</span>
      <button type="button" onclick="removerItemWhatsAppRelatorio(${idx})" class="hover:text-red-600"><i class="ph-bold ph-x"></i></button>
    </span>
  `).join('');
}

function alternarCampanhaWhatsAppRel(idCampanha, marcada) {
  if (marcada) wppRelCampanhasSelecionadas.add(idCampanha);
  else wppRelCampanhasSelecionadas.delete(idCampanha);
  atualizarTextoMensagemWhatsAppRel();
}

function atualizarTextoMensagemWhatsAppRel() {
  const partes = [];
  if (wppRelNomePre) partes.push(`Olá, ${wppRelNomePre}!\n`);
  partes.push(ultimoResumoTextoWhatsApp);

  if (wppRelItensSelecionados.length > 0) {
    partes.push('\n*Itens solicitados:*\n' + wppRelItensSelecionados.map((i) => `• ${i}`).join('\n'));
  }

  const camps = campanhasAwsRelatorio.filter((c) => wppRelCampanhasSelecionadas.has(c.idCampanha));
  if (camps.length > 0) {
    partes.push('\n*Campanhas ativas:*\n' + camps.map((c) => `• *${c.titulo}* — ${c.itemFoco} (Meta: ${c.metaUnidades} unidades)`).join('\n'));
  }

  document.getElementById('wpp-mensagem-texto').value = partes.join('\n');
}

function selecionarContatoWhatsApp() {
  const val = document.getElementById('wpp-destinatario-select').value;
  if (val) document.getElementById('wpp-numero-destino').value = val;
}

function enviarMensagemWhatsAppRelatorio(event) {
  event.preventDefault();
  const num = document.getElementById('wpp-numero-destino').value.replace(/\D/g, '');
  const msg = document.getElementById('wpp-mensagem-texto').value.trim();
  if (!num || num.length < 10) {
    alert('Informe um número de WhatsApp válido com DDD.');
    return;
  }
  const fone = num.startsWith('55') ? num : `55${num}`;
  window.open(`https://api.whatsapp.com/send?phone=${fone}&text=${encodeURIComponent(msg.normalize('NFC'))}`, '_blank', 'noopener,noreferrer');
  fecharModal('modal-whatsapp-relatorio');
}

if (typeof window !== 'undefined') {
  window.carregarDadosRelatorioAws = carregarDadosRelatorioAws;
  window.renderizarRelatorioSelecionado = renderizarRelatorioSelecionado;
  window.limparFiltrosRelatorio = limparFiltrosRelatorio;
  window.selecionarTipoRelatorioRapido = selecionarTipoRelatorioRapido;
  window.exportarRelatorioPdfLocal = exportarRelatorioPdfLocal;
  window.exportarRelatorioCsv = exportarRelatorioCsv;
  window.abrirModalDoadorRelatorio = abrirModalDoadorRelatorio;
  window.salvarDoadorRelatorio = salvarDoadorRelatorio;
  window.excluirDoadorRelatorio = excluirDoadorRelatorio;
  window.abrirModalInstituicaoRelatorio = abrirModalInstituicaoRelatorio;
  window.salvarInstituicaoRelatorio = salvarInstituicaoRelatorio;
  window.excluirInstituicaoRelatorio = excluirInstituicaoRelatorio;
  window.abrirModalWhatsAppRelatorio = abrirModalWhatsAppRelatorio;
  window.adicionarItemWhatsAppRelatorio = adicionarItemWhatsAppRelatorio;
  window.removerItemWhatsAppRelatorio = removerItemWhatsAppRelatorio;
  window.alternarCampanhaWhatsAppRel = alternarCampanhaWhatsAppRel;
  window.selecionarContatoWhatsApp = selecionarContatoWhatsApp;
  window.enviarMensagemWhatsAppRelatorio = enviarMensagemWhatsAppRelatorio;
  window.__RelatoriosInternals = {
    obterEstadoFiltrosRelatorio,
    montarPacoteRelatorio,
    normalizarDataIsoComparacao,
    dentroDoPeriodo,
    formatarDataHoraCompacta,
    mesclarTodasCategoriasAlimentos
  };
}

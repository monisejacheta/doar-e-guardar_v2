// app-mobile/src/services/doraService.ts
import { requisicaoApi } from './api';
import { normalizarDescricaoPrateleira } from './storageLocations';

export interface LoteEstoqueDora {
  id_lote_produto: string;
  id_produto?: string;
  nome_produto: string;
  marca_produto?: string;
  categoria: string;
  codigo_barra_produto?: string;
  numero_codigo_lote: string;
  quantidade_inicial_pacote?: number;
  quantidade_atual_pacote: number;
  estoque_minimo_pacote?: number;
  unidade_medida_sigla?: string;
  data_validade_lote: string;
  data_entrada_lote?: string;
  status_validade_lote?: string;
  local_descricao: string;
  diasRestantes: number;
}

export interface MovimentacaoEstoqueDora {
  id_movimentacao?: string;
  id_lote_produto?: string;
  nome_produto?: string;
  tipo_movimentacao?: string;
  tipo_operacao?: string;
  operacao?: string;
  quantidade?: number;
  quantidade_movimentada_pacote?: number;
  qtd?: number;
  local_descricao?: string;
  data_movimentacao?: string;
  data_hora_movimentacao?: string;
}

export interface ReceitaSugerida {
  id: string;
  titulo: string;
  rendimento: string;
  tempoPreparo: string;
  ingredientesEstoque: string;
  ingredientesComplementares?: string;
  modoPreparo: string;
  dicaDora: string;
  fonteNome: string;
  fonteUrl: string;
  origemBusca?:
    | 'web_tempo_real'
    | 'ia_com_estoque'
    | 'ia_prato_solicitado'
    | 'prato_solicitado_offline'
    | 'catalogo_verificado';
  scoreMl?: number;
}

export interface PredicaoProdutoML {
  nomeProduto: string;
  categoria: string;
  saldoTotal: number;
  consumoDiarioEstimado: number;
  diasAutonomia: number;
  menorValidadeDias: number;
  riscoVencerAntesDeAcabar: boolean;
  precisaReposicaoBreve: boolean;
  probabilidadeDesperdicio?: number;
  tendencia?: 'crescente' | 'estavel' | 'decrescente';
  anomaliaConsumo?: boolean;
  nivelConfianca?: string;
  prateleiras: string[];
}

export interface AtalhoNavegacaoDora {
  rotulo: string;
  rota: string;
  icone: string;
}

export interface RespostaDoraIA {
  texto: string;
  receita?: ReceitaSugerida;
  predicoes?: PredicaoProdutoML[];
  atalho?: AtalhoNavegacaoDora;
  sugestoesContinuacao?: string[];
  provedorIa?: string;
  modeloIa?: string;
  confiancaMl?: number;
  intencao?: string;
  algoritmosMl?: string[];
}

export interface TurnoHistoricoDora {
  autor: 'dora' | 'usuario';
  texto: string;
}

export interface ParametrosConversaDora {
  mensagem: string;
  lotesReais: LoteEstoqueDora[];
  movimentacoesReais?: MovimentacaoEstoqueDora[];
  historico?: TurnoHistoricoDora[];
  ultimasReceitasIds?: string[];
}

interface MoldeReceita {
  id: string;
  titulo: string;
  tipo: 'salgada' | 'doce' | 'lanche';
  rendimento: string;
  tempoPreparo: string;
  gruposObrigatorios: string[][];
  gruposOpcionais: string[][];
  proibidosNaCombinacao: string[];
  ingredientesLista?: string[];
  complementosCozinha: string[];
  passosPreparo: (itensUsados: string[]) => string[];
  dicaCarinhosa: string;
  fonteNome: string;
  fonteUrl: string;
}

const removerAcentos = (texto: string): string =>
  (texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const TERMOS_NAO_ALIMENTICIOS = [
  'sabonete',
  'sabao',
  'detergente',
  'desinfetante',
  'agua sanitaria',
  'alvejante',
  'amaciante',
  'papel higienico',
  'pasta de dente',
  'creme dental',
  'shampoo',
  'condicionador',
  'esponja',
  'higiene',
  'limpeza',
];

const ehItemAlimenticio = (lote: LoteEstoqueDora): boolean => {
  const txt = removerAcentos(`${lote.nome_produto} ${lote.categoria}`);
  return !TERMOS_NAO_ALIMENTICIOS.some((termo) => txt.includes(termo));
};

export function loteValidoParaReceita(lote: LoteEstoqueDora): boolean {
  if ((Number(lote.quantidade_atual_pacote) || 0) <= 0) return false;
  if (!ehItemAlimenticio(lote)) return false;
  const dias =
    typeof lote.diasRestantes === 'number'
      ? lote.diasRestantes
      : calcularDiasAteVencimento(lote.data_validade_lote);
  if (dias < 0) return false;
  const statusNorm = removerAcentos(String(lote.status_validade_lote || ''));
  if (statusNorm.includes('vencid')) return false;
  return true;
}

const RADICAIS_PRATOS_LOCAIS = [
  'pao de queijo',
  'pao caseiro',
  'pao frances',
  'pao doce',
  'pao integral',
  'pao',
  'paes',
  'bolo',
  'bolos',
  'torta',
  'panqueca',
  'lasanha',
  'pizza',
  'pudim',
  'brigadeiro',
  'mousse',
  'pave',
  'tapioca',
  'cuscuz',
  'mingau',
  'canjica',
  'polenta',
  'risoto',
  'strogonoff',
  'macarronada',
  'nhoque',
  'feijoada',
  'farofa',
  'omelete',
  'empada',
  'empadao',
  'pastel',
  'coxinha',
  'esfiha',
  'cookie',
  'brownie',
  'crepe',
  'vitamina',
  'sopa',
  'caldinho',
  'escondidinho',
  'rocambole',
  'arroz doce',
  'arroz carreteiro',
  'broa',
  'rosca',
  'bolinho',
];

const TERMOS_BLOQUEIO_APP_ESTOQUE_LOCAL = [
  'estoque',
  'entrada',
  'saida',
  'baixa',
  'perda',
  'descart',
  'auditoria',
  'contagem',
  'relatorio',
  'campanha',
  'transfer',
  'mover',
  'prateleira',
  'armario',
  'geladeira',
  'lote',
  'validade',
  'venc',
  'codigo de barras',
  'acessibilidade',
  'contraste',
  'aplicativo',
  'app',
  'tela',
  'menu',
];

const TERMOS_GENERICOS_NAO_PRATO_LOCAL = new Set([
  'receita',
  'receitas',
  'prato',
  'pratos',
  'comida',
  'refeicao',
  'cardapio',
  'alimento',
  'alimentos',
  'produto',
  'produtos',
  'item',
  'itens',
  'ingrediente',
  'ingredientes',
  'coisa',
  'algo',
  'opcao',
  'ideia',
  'sugestao',
  'preparo',
  'doce',
  'salgada',
  'salgado',
  'sobremesa',
  'almoco',
  'jantar',
  'lanche',
  'cafe',
  'manha',
  'tarde',
  'simples',
  'rapida',
  'rapido',
  'facil',
  'economica',
  'caseiro',
  'caseira',
  'hoje',
  'casa',
  'criancas',
  'aproveitar',
  'usar',
  'fazer',
  'preparar',
]);

function capitalizarTituloPratoLocal(pratoNorm: string): string {
  const preposicoes = new Set(['a', 'ao', 'com', 'da', 'das', 'de', 'do', 'dos', 'e', 'em', 'na', 'no', 'para']);
  return pratoNorm
    .split(' ')
    .filter(Boolean)
    .map((p, idx) => (idx > 0 && preposicoes.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(' ');
}

function limparCandidatoPratoLocal(bruto: string): { normalizado: string; exibicao: string } | null {
  let texto = removerAcentos(bruto);
  if (!texto) return null;
  texto = texto
    .replace(
      /\b(?:usando|aproveitando|utilizando|com o que|com os itens|com os produtos|com itens|com produtos|do estoque|no estoque|da despensa|na despensa|da casa|para o almoco|para o jantar|para o lanche|pro almoco|pro jantar|pra hoje|para hoje|por favor|pfv|obrigad\w*|dora|na internet|no chat|com o estoque)\b.*$/,
      '',
    )
    .replace(/^(?:uma?|uns|umas|o|a|os|as|de|do|da|dos|das|a fazer)\s+/, '')
    .trim();

  const palavras = texto.split(' ').filter(Boolean).slice(0, 6);
  while (palavras.length > 0 && ['de', 'do', 'da', 'com', 'e', 'para', 'pra'].includes(palavras[palavras.length - 1])) {
    palavras.pop();
  }
  const cand = palavras.join(' ');
  if (cand.length < 3) return null;
  if (TERMOS_BLOQUEIO_APP_ESTOQUE_LOCAL.some((t) => cand.includes(t))) return null;
  if (['aproveitar', 'usar', 'utilizar', 'gastar', 'consumir', 'evitar'].includes(palavras[0])) return null;
  const sig = palavras.filter((w) => w.length >= 2 && !['de', 'do', 'da', 'com', 'para', 'pra', 'e', 'em', 'no', 'na'].includes(w));
  if (sig.length === 0 || sig.every((w) => TERMOS_GENERICOS_NAO_PRATO_LOCAL.has(w))) return null;

  return { normalizado: cand, exibicao: capitalizarTituloPratoLocal(cand) };
}

export function extrairPratoSolicitadoLocal(
  pergunta: string,
): { normalizado: string; exibicao: string } | null {
  const norm = removerAcentos(pergunta);
  if (!norm) return null;

  const m1 = norm.match(/\breceitas?\s+(?:de|do|da|dos|das|para|pra)\s+([a-z0-9\s]{3,70})/);
  if (m1) {
    const res1 = limparCandidatoPratoLocal(m1[1]);
    if (res1) return res1;
  }

  const m2 = norm.match(
    /\b(?:como\s+(?:fazer|faco|faz|preparar|preparo|cozinhar|assar)|quero\s+(?:fazer|preparar|cozinhar|assar)|vamos\s+(?:fazer|preparar|cozinhar)|vou\s+(?:fazer|preparar|cozinhar)|me\s+ensina(?:\s+a)?\s+(?:fazer|preparar)?|preparo\s+(?:de|do|da)|sugestao\s+(?:de|para)\s+(?:fazer\s+)?)\s*(?:uma?|o|a)?\s*([a-z0-9\s]{3,70})/,
  );
  if (m2) {
    const res2 = limparCandidatoPratoLocal(m2[1]);
    if (res2) return res2;
  }

  const bloqueiosConsulta = ['quanto', 'quantos', 'quantas', 'saldo', 'onde ', 'temos ', 'guardado', ...TERMOS_BLOQUEIO_APP_ESTOQUE_LOCAL];
  if (!bloqueiosConsulta.some((b) => norm.includes(b))) {
    for (const radical of RADICAIS_PRATOS_LOCAIS) {
      const rx = new RegExp(`\\b(${radical.replace(/\s+/g, '\\s+')}(?:\\s+[a-z0-9]+){0,4})`);
      const m3 = norm.match(rx);
      if (m3) {
        const res3 = limparCandidatoPratoLocal(m3[1]);
        if (res3) return res3;
      }
    }
  }
  return null;
}

const CATALOGO_RECEITAS_REAIS: MoldeReceita[] = [
  {
    id: 'arroz-doce-cremoso',
    titulo: 'Arroz Doce Cremoso com Leite',
    tipo: 'doce',
    rendimento: '25 porções',
    tempoPreparo: '35 min',
    gruposObrigatorios: [['leite', 'laticinio', 'composto lacteo']],
    gruposOpcionais: [['arroz'], ['acucar', 'canela']],
    proibidosNaCombinacao: ['feijao', 'macarrao', 'oleo', 'molho', 'sardinha', 'atum'],
    complementosCozinha: ['Arroz branco e água filtrada', 'Canela em pó a gosto'],
    passosPreparo: (itens) => [
      `Separe ${itens.join(' e ')} da despensa/geladeira.`,
      'Cozinhe o arroz em água até os grãos ficarem bem macios.',
      'Adicione o leite aos poucos em fogo baixo até o caldo ficar cremoso.',
      'Finalize com açúcar moderado e canela antes de servir.',
    ],
    dicaCarinhosa: 'Ideal para aproveitar o leite que está mais próximo do vencimento.',
    fonteNome: 'TudoGostoso - Arroz Doce Cremoso',
    fonteUrl: 'https://www.tudogostoso.com.br/receita/10234-arroz-doce-cremoso.html',
  },
  {
    id: 'arroz-feijao-caseiro',
    titulo: 'Arroz Soltinho com Feijão Caseiro Nutritivo',
    tipo: 'salgada',
    rendimento: '30 porções',
    tempoPreparo: '45 min',
    gruposObrigatorios: [['arroz'], ['feijao', 'lentilha', 'grao']],
    gruposOpcionais: [['oleo', 'azeite'], ['farinha', 'fuba']],
    proibidosNaCombinacao: ['leite', 'biscoito', 'bolacha', 'achocolatado'],
    complementosCozinha: ['Alho, cebola e cheiro-verde fresquinhos', 'Sal moderado'],
    passosPreparo: (itens) => [
      `Separe nas prateleiras: ${itens.join(', ')}.`,
      'Deixe o feijão de molho antes de cozinhar na pressão para amaciar os grãos.',
      'Tempere o caldo com alho e cebola dourados e sirva com o arroz soltinho.',
    ],
    dicaCarinhosa: 'Combinação completa e energética para o almoço diário.',
    fonteNome: 'TudoGostoso - Feijão Caseiro',
    fonteUrl: 'https://www.tudogostoso.com.br/receita/159949-feijao-caseiro.html',
  },
  {
    id: 'macarronada-comunitaria',
    titulo: 'Macarronada Caseira com Molho de Tomate',
    tipo: 'salgada',
    rendimento: '25 porções',
    tempoPreparo: '25 min',
    gruposObrigatorios: [['macarrao', 'massa', 'espaguete', 'parafuso', 'penne']],
    gruposOpcionais: [['molho', 'tomate', 'extrato'], ['oleo', 'azeite'], ['sardinha', 'atum']],
    proibidosNaCombinacao: ['leite', 'feijao', 'biscoito', 'achocolatado'],
    complementosCozinha: ['Água fervente com sal', 'Alho, cebola e ervas naturais'],
    passosPreparo: (itens) => [
      `Separe nas prateleiras: ${itens.join(', ')}.`,
      'Cozinhe o macarrão em água fervente até ficar al dente e escorra.',
      'Envolva a massa em molho de tomate refogado com alho e cebola.',
    ],
    dicaCarinhosa: 'Preparo rápido e de ótimo rendimento para refeições coletivas.',
    fonteNome: 'TudoGostoso - Macarronada Simples',
    fonteUrl: 'https://www.tudogostoso.com.br/receita/82369-macarronada-simples.html',
  },
  {
    id: 'mingau-aveia-ou-milho',
    titulo: 'Mingau Quentinho e Nutritivo com Leite',
    tipo: 'lanche',
    rendimento: '20 porções',
    tempoPreparo: '15 min',
    gruposObrigatorios: [['leite', 'laticinio'], ['aveia', 'fuba', 'amido', 'maizena', 'farinha']],
    gruposOpcionais: [['acucar', 'biscoito', 'achocolatado']],
    proibidosNaCombinacao: ['feijao', 'macarrao', 'oleo', 'molho'],
    complementosCozinha: ['Pitada de canela em pó'],
    passosPreparo: (itens) => [
      `Separe ${itens.join(' e ')} priorizando os lotes de menor validade.`,
      'Dissolva a aveia ou fubá no leite antes de levar ao fogo brando.',
      'Mexa sem parar até engrossar e sirva morno.',
    ],
    dicaCarinhosa: 'Excelente opção para o lanche da tarde aproveitando laticínios.',
    fonteNome: 'TudoGostoso - Mingau Cremoso',
    fonteUrl: 'https://www.tudogostoso.com.br/receita/305023-mingau-cremoso.html',
  },
  {
    id: 'sopa-nutritiva-conforto',
    titulo: 'Sopinha Caseira Nutritiva de Massa ou Grãos',
    tipo: 'salgada',
    rendimento: '30 porções',
    tempoPreparo: '35 min',
    gruposObrigatorios: [['macarrao', 'massa', 'arroz', 'feijao', 'lentilha']],
    gruposOpcionais: [['oleo', 'azeite'], ['milho', 'ervilha']],
    proibidosNaCombinacao: ['leite', 'biscoito', 'bolacha', 'achocolatado', 'acucar'],
    complementosCozinha: ['Legumes frescos da cozinha (batata, cenoura, chuchu)', 'Cheiro-verde'],
    passosPreparo: (itens) => [
      `Retire das prateleiras: ${itens.join(', ')}.`,
      'Refogue temperos e cozinhe legumes picados em água quente.',
      'Acrescente a massa ou grão e deixe apurar até encorpar.',
    ],
    dicaCarinhosa: 'Ótima maneira de aproveitar pacotes menores de massas e grãos.',
    fonteNome: 'TudoGostoso - Sopa de Legumes com Macarrão',
    fonteUrl: 'https://www.tudogostoso.com.br/receita/134101-sopa-de-legumes-com-macarrao.html',
  },
  {
    id: 'caldinho-feijao-nutritivo',
    titulo: 'Caldinho de Feijão Cremoso Temperado',
    tipo: 'salgada',
    rendimento: '25 porções',
    tempoPreparo: '40 min',
    gruposObrigatorios: [['feijao']],
    gruposOpcionais: [['oleo', 'azeite'], ['farinha', 'macarrao']],
    proibidosNaCombinacao: ['leite', 'biscoito', 'achocolatado', 'acucar'],
    complementosCozinha: ['Alho, cebola e salsinha fresca'],
    passosPreparo: (itens) => [
      `Separe na prateleira: ${itens.join(', ')}.`,
      'Cozinhe o feijão até amaciar e bata metade no liquidificador.',
      'Refogue alho e cebola, apure o caldo e sirva com salsinha.',
    ],
    dicaCarinhosa: 'Rico em ferro e super reconfortante.',
    fonteNome: 'TudoGostoso - Caldinho de Feijão',
    fonteUrl: 'https://www.tudogostoso.com.br/receita/22460-caldinho-de-feijao.html',
  },
  {
    id: 'pao-caseiro-fofinho',
    titulo: 'Pão Caseiro Fofinho Tradicional',
    tipo: 'lanche',
    rendimento: '2 pães grandes (24 fatias)',
    tempoPreparo: '1h 45 min',
    gruposObrigatorios: [['farinha de trigo', 'trigo']],
    gruposOpcionais: [['leite'], ['oleo', 'manteiga', 'margarina'], ['acucar']],
    proibidosNaCombinacao: ['feijao', 'macarrao', 'sardinha', 'atum', 'molho'],
    ingredientesLista: [
      '1 kg de farinha de trigo',
      '10g de fermento biológico seco',
      '2 xícaras de leite ou água morna',
      '1/2 xícara de óleo',
      '2 colheres de sopa de açúcar',
      '1 colher de sopa rasa de sal',
      '2 ovos inteiros',
    ],
    complementosCozinha: ['Farinha de trigo, fermento biológico, ovos e sal'],
    passosPreparo: () => [
      'Dissolva o fermento e o açúcar no leite ou água morna e misture os ovos e o óleo.',
      'Adicione o sal e incorpore a farinha de trigo aos poucos até desgrudar das mãos.',
      'Sove por 10 minutos, deixe crescer até dobrar de volume, modele os pães e asse a 180°C por 35 minutos.',
    ],
    dicaCarinhosa: 'Use líquidos apenas mornos (nunca ferventes) para o fermento agir perfeitamente.',
    fonteNome: 'Receiteria - Pão Caseiro Fofinho',
    fonteUrl: 'https://www.receiteria.com.br/receita/pao-caseiro-fofinho/',
  },
];

export function calcularDiasAteVencimento(dataStr?: string): number {
  if (!dataStr) return 999;
  const limpo = String(dataStr).split('T')[0].trim();
  let ano = 0;
  let mes = 0;
  let dia = 0;

  if (limpo.includes('/')) {
    const partes = limpo.split('/').map(Number);
    if (partes.length === 3) [dia, mes, ano] = partes;
  } else if (limpo.includes('-')) {
    const partes = limpo.split('-').map(Number);
    if (partes.length === 3) [ano, mes, dia] = partes;
  }

  if (!ano || !mes || !dia) return 999;
  const dataVal = new Date(ano, mes - 1, dia);
  if (isNaN(dataVal.getTime())) return 999;

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  return Math.ceil((dataVal.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
}

export function formatarPrazoAmigavel(dias: number): string {
  if (dias < 0) return `venceu há ${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'dia' : 'dias'}`;
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  if (dias <= 7) return `vence em ${dias} dias (urgente)`;
  if (dias <= 30) return `vence em ${dias} dias`;
  if (dias >= 900) return 'validade não informada';
  return `validade em ${dias} dias`;
}

/**
 * Motor local de ML para predição de consumo (Holt + Shrinkage Bayesiano + OLS + Risco Logístico).
 */
export function executarPredicaoConsumoML(
  lotesAtivos: LoteEstoqueDora[],
  movimentacoes: MovimentacaoEstoqueDora[] = [],
): PredicaoProdutoML[] {
  const mapaProdutos = new Map<
    string,
    {
      nomeProduto: string;
      categoria: string;
      saldoTotal: number;
      menorValidadeDias: number;
      prateleiras: Set<string>;
      estoqueMinimo: number;
    }
  >();

  lotesAtivos.forEach((l) => {
    const chave = removerAcentos(l.nome_produto);
    const existente = mapaProdutos.get(chave);
    const qtd = Number(l.quantidade_atual_pacote) || 0;
    const dias =
      typeof l.diasRestantes === 'number'
        ? l.diasRestantes
        : calcularDiasAteVencimento(l.data_validade_lote);

    if (!existente) {
      mapaProdutos.set(chave, {
        nomeProduto: l.nome_produto,
        categoria: l.categoria || 'Alimentos',
        saldoTotal: qtd,
        menorValidadeDias: dias,
        prateleiras: new Set([normalizarDescricaoPrateleira(l.local_descricao)]),
        estoqueMinimo: Number(l.estoque_minimo_pacote) || 10,
      });
    } else {
      existente.saldoTotal += qtd;
      if (dias < existente.menorValidadeDias) existente.menorValidadeDias = dias;
      existente.prateleiras.add(normalizarDescricaoPrateleira(l.local_descricao));
    }
  });

  const obterPriorConsumoCategoria = (nome: string, categoria: string): number => {
    const texto = removerAcentos(`${nome} ${categoria}`);
    if (texto.includes('leite') || texto.includes('laticin')) return 2.2;
    if (texto.includes('arroz')) return 1.8;
    if (texto.includes('macarrao') || texto.includes('massa')) return 1.5;
    if (texto.includes('feijao') || texto.includes('grao')) return 1.4;
    if (texto.includes('oleo') || texto.includes('gordura')) return 0.6;
    return 1.2;
  };

  const saidasPorProduto = new Map<string, number[]>();
  movimentacoes.forEach((mov) => {
    const tipo = removerAcentos(
      `${mov.tipo_operacao || ''} ${mov.tipo_movimentacao || ''} ${mov.operacao || ''}`,
    );
    if (tipo.includes('transfer') || tipo.includes('movimentacao interna')) return;
    if (
      tipo.includes('saida') ||
      tipo.includes('consumo') ||
      tipo.includes('doacao') ||
      tipo.includes('baixa') ||
      tipo.includes('perda')
    ) {
      const chave = removerAcentos(String(mov.nome_produto || ''));
      const qtd = Number(mov.quantidade_movimentada_pacote ?? mov.quantidade ?? mov.qtd ?? 0);
      if (chave && qtd > 0) {
        const lista = saidasPorProduto.get(chave) || [];
        lista.push(qtd);
        saidasPorProduto.set(chave, lista);
      }
    }
  });

  const predicoes: PredicaoProdutoML[] = [];
  const alpha = 0.45;
  const beta = 0.25;

  mapaProdutos.forEach((dados, chave) => {
    const prior = obterPriorConsumoCategoria(dados.nomeProduto, dados.categoria);
    const historicoSaidas = saidasPorProduto.get(chave) || [];

    let taxaEstimada = prior;
    let tendencia: 'crescente' | 'estavel' | 'decrescente' = 'estavel';
    let anomaliaConsumo = false;

    if (historicoSaidas.length > 0) {
      if (historicoSaidas.length >= 2) {
        let nivel = historicoSaidas[0];
        let trend = historicoSaidas[1] - historicoSaidas[0];
        for (let i = 1; i < historicoSaidas.length; i++) {
          const nivelAnt = nivel;
          nivel = alpha * historicoSaidas[i] + (1 - alpha) * (nivel + trend);
          trend = beta * (nivel - nivelAnt) + (1 - beta) * trend;
        }
        if (trend > 0.2) tendencia = 'crescente';
        else if (trend < -0.2) tendencia = 'decrescente';
        const pesoObs = Math.min(0.8, historicoSaidas.length * 0.2);
        taxaEstimada = pesoObs * Math.max(0.3, nivel + trend) + (1 - pesoObs) * prior;
      } else {
        taxaEstimada = 0.2 * historicoSaidas[0] + 0.8 * prior;
      }

      if (historicoSaidas.length >= 3) {
        const media = historicoSaidas.reduce((a, b) => a + b, 0) / historicoSaidas.length;
        const variancia =
          historicoSaidas.reduce((s, x) => s + (x - media) ** 2, 0) / historicoSaidas.length;
        const desvio = Math.sqrt(variancia);
        if (desvio > 0.1) {
          const z = (historicoSaidas[historicoSaidas.length - 1] - media) / desvio;
          anomaliaConsumo = Math.abs(z) >= 1.8;
        }
      }
    }

    taxaEstimada = Number(Math.max(0.4, taxaEstimada).toFixed(1));
    const diasAutonomia = Math.max(1, Math.round(dados.saldoTotal / taxaEstimada));
    const riscoVencerAntesDeAcabar =
      (dados.menorValidadeDias < 0 && dados.saldoTotal > 0) ||
      (dados.menorValidadeDias >= 0 &&
        dados.menorValidadeDias <= 30 &&
        diasAutonomia > dados.menorValidadeDias);
    const precisaReposicaoBreve = diasAutonomia <= 7 || dados.saldoTotal < dados.estoqueMinimo;

    let probabilidadeDesperdicio = 2;
    if (dados.menorValidadeDias < 0) {
      probabilidadeDesperdicio = 99;
    } else if (dados.menorValidadeDias <= 90) {
      const razao = diasAutonomia / Math.max(1, dados.menorValidadeDias);
      const logit = Math.max(-10, Math.min(10, 2.5 * (razao - 1)));
      probabilidadeDesperdicio = Math.round((1 / (1 + Math.exp(-logit))) * 100);
    }

    predicoes.push({
      nomeProduto: dados.nomeProduto,
      categoria: dados.categoria,
      saldoTotal: dados.saldoTotal,
      consumoDiarioEstimado: taxaEstimada,
      diasAutonomia,
      menorValidadeDias: dados.menorValidadeDias,
      riscoVencerAntesDeAcabar,
      precisaReposicaoBreve,
      probabilidadeDesperdicio,
      tendencia,
      anomaliaConsumo,
      nivelConfianca:
        historicoSaidas.length >= 5 ? 'alta' : historicoSaidas.length >= 2 ? 'media' : 'inicial',
      prateleiras: Array.from(dados.prateleiras),
    });
  });

  return predicoes.sort((a, b) => {
    if (a.riscoVencerAntesDeAcabar !== b.riscoVencerAntesDeAcabar) {
      return a.riscoVencerAntesDeAcabar ? -1 : 1;
    }
    return a.diasAutonomia - b.diasAutonomia;
  });
}

function moldeCasaPratoSolicitado(pratoNorm: string, molde: MoldeReceita): boolean {
  const tituloNorm = removerAcentos(molde.titulo);
  if (tituloNorm.includes(pratoNorm)) return true;
  const stop = new Set(['de', 'do', 'da', 'com', 'para', 'e', 'em', 'na', 'no']);
  const mod = new Set(['caseiro', 'caseira', 'simples', 'facil', 'fofinho', 'cremoso', 'tradicional']);
  const tokensPrato = pratoNorm.split(' ').filter((w) => w.length >= 2 && !stop.has(w));
  const tokensTitulo = tituloNorm.split(' ').filter((w) => w.length >= 2 && !stop.has(w));
  if (tokensPrato.length === 0 || tokensTitulo.length === 0) return false;
  const substantivos = tokensPrato.filter((t) => !mod.has(t));
  const alvos = substantivos.length > 0 ? substantivos : [tokensPrato[0]];
  return alvos.every((t) => tokensTitulo.some((tt) => tt === t || (t.length >= 4 && tt.includes(t))));
}

function loteCasaTextoIngredienteLocal(lote: LoteEstoqueDora, ing: string): boolean {
  const nomeLote = removerAcentos(lote.nome_produto);
  const ingNorm = removerAcentos(ing);
  if (
    nomeLote.includes('condensado') ||
    nomeLote.includes('creme de leite') ||
    nomeLote.includes('leite de coco')
  ) {
    if (ingNorm.includes('leite') && !ingNorm.includes('condensado') && !ingNorm.includes('creme') && !ingNorm.includes('coco')) {
      return false;
    }
  }
  if (nomeLote.includes('farinha') && ingNorm.includes('farinha')) {
    const tipos = ['trigo', 'mandioca', 'rosca', 'lactea', 'milho', 'aveia', 'arroz'];
    const tL = tipos.filter((t) => nomeLote.includes(t));
    const tI = tipos.filter((t) => ingNorm.includes(t));
    if (tL.length > 0 && tI.length > 0 && !tL.some((t) => tI.includes(t))) return false;
  }
  const tokensLote = nomeLote.split(' ').filter((w) => w.length >= 3);
  const tokensIng = ingNorm.split(' ').filter((w) => w.length >= 3);
  return tokensLote.some((tl) => tokensIng.some((ti) => tl === ti || tl.includes(ti) || ti.includes(tl)));
}

export function selecionarReceitaVerdadeiraDoEstoque(
  lotesAtivos: LoteEstoqueDora[],
  perguntaUsuario: string = '',
  idUltimaReceita?: string,
): { receita: ReceitaSugerida; lotesDestaque: LoteEstoqueDora[] } | null {
  const lotesValidos = lotesAtivos.filter(loteValidoParaReceita);
  const pratoPedido = extrairPratoSolicitadoLocal(perguntaUsuario);

  if (pratoPedido) {
    const moldeCorrespondente = CATALOGO_RECEITAS_REAIS.find((m) =>
      moldeCasaPratoSolicitado(pratoPedido.normalizado, m),
    );
    if (moldeCorrespondente) {
      const listaIng = moldeCorrespondente.ingredientesLista || moldeCorrespondente.complementosCozinha;
      const lotesCasados: LoteEstoqueDora[] = [];
      const linhasEst: string[] = [];
      const linhasComp: string[] = [];

      for (const ing of listaIng) {
        const loteMatch = lotesValidos.find((l) => loteCasaTextoIngredienteLocal(l, ing));
        if (loteMatch) {
          if (!lotesCasados.some((x) => x.id_lote_produto === loteMatch.id_lote_produto)) {
            lotesCasados.push(loteMatch);
          }
          linhasEst.push(
            `• ${ing} — temos ${loteMatch.nome_produto} em "${loteMatch.local_descricao}" (${formatarPrazoAmigavel(loteMatch.diasRestantes)})`,
          );
        } else {
          linhasComp.push(`• ${ing}`);
        }
      }

      return {
        lotesDestaque: lotesCasados,
        receita: {
          id: moldeCorrespondente.id,
          titulo: moldeCorrespondente.titulo,
          rendimento: moldeCorrespondente.rendimento,
          tempoPreparo: moldeCorrespondente.tempoPreparo,
          ingredientesEstoque: linhasEst.join('\n'),
          ingredientesComplementares: linhasComp.join('\n'),
          modoPreparo: moldeCorrespondente
            .passosPreparo(lotesCasados.map((l) => l.nome_produto))
            .map((p, idx) => `${idx + 1}. ${p}`)
            .join('\n'),
          dicaDora: moldeCorrespondente.dicaCarinhosa,
          fonteNome: moldeCorrespondente.fonteNome,
          fonteUrl: moldeCorrespondente.fonteUrl,
          origemBusca: 'catalogo_verificado',
        },
      };
    }

    const lotesCasados = lotesValidos.filter((l) =>
      loteCasaTextoIngredienteLocal(l, pratoPedido.normalizado),
    );
    const linhasEst = lotesCasados.map(
      (l) =>
        `• ${l.nome_produto}: ${l.quantidade_atual_pacote} pacote(s) em "${l.local_descricao}" (${formatarPrazoAmigavel(l.diasRestantes)})`,
    );
    const qUrl = encodeURIComponent(pratoPedido.normalizado);
    return {
      lotesDestaque: lotesCasados,
      receita: {
        id: `prato-${pratoPedido.normalizado.replace(/\s+/g, '-')}`,
        titulo: pratoPedido.exibicao,
        rendimento: 'A definir conforme porções',
        tempoPreparo: '40 min',
        ingredientesEstoque: linhasEst.join('\n'),
        ingredientesComplementares:
          `• Ingredientes tradicionais para preparar ${pratoPedido.exibicao}\n` +
          '• Temperos naturais, água e complementos básicos da cozinha',
        modoPreparo:
          `1. Separe os ingredientes tradicionais da receita de ${pratoPedido.exibicao}, aproveitando primeiro eventuais itens válidos do estoque.\n` +
          `2. Siga a ordem de preparo da receita completa de ${pratoPedido.exibicao}.\n` +
          '3. Caso utilize itens da despensa, registre a saída no menu Estoque após finalizar.',
        dicaDora:
          linhasEst.length > 0
            ? `Cruzei ${pratoPedido.exibicao} com o estoque válido (excluindo itens zerados e vencidos).`
            : `Nenhum ingrediente específico de ${pratoPedido.exibicao} constava no estoque válido atual.`,
        fonteNome: `Receiteria - Receita de ${pratoPedido.exibicao}`,
        fonteUrl: `https://www.receiteria.com.br/?s=${qUrl}`,
        origemBusca: 'prato_solicitado_offline',
      },
    };
  }

  if (lotesValidos.length === 0) return null;

  const textoPergunta = removerAcentos(perguntaUsuario);
  const candidatas: {
    molde: MoldeReceita;
    lotesCasados: LoteEstoqueDora[];
    pontuacao: number;
  }[] = [];

  for (const molde of CATALOGO_RECEITAS_REAIS) {
    const lotesCasados: LoteEstoqueDora[] = [];
    let atendeObrigatorios = true;

    for (const grupo of molde.gruposObrigatorios) {
      const loteEncontrado = lotesValidos.find((l) => {
        const nomeNorm = removerAcentos(`${l.nome_produto} ${l.categoria}`);
        if (molde.proibidosNaCombinacao.some((p) => nomeNorm.includes(p))) return false;
        return grupo.some((termo) => nomeNorm.includes(termo));
      });

      if (!loteEncontrado) {
        atendeObrigatorios = false;
        break;
      }
      if (!lotesCasados.some((x) => x.id_lote_produto === loteEncontrado.id_lote_produto)) {
        lotesCasados.push(loteEncontrado);
      }
    }

    if (!atendeObrigatorios) continue;

    for (const grupoOpc of molde.gruposOpcionais) {
      const loteOpc = lotesValidos.find((l) => {
        const nomeNorm = removerAcentos(`${l.nome_produto} ${l.categoria}`);
        if (molde.proibidosNaCombinacao.some((p) => nomeNorm.includes(p))) return false;
        return grupoOpc.some((termo) => nomeNorm.includes(termo));
      });
      if (loteOpc && !lotesCasados.some((x) => x.id_lote_produto === loteOpc.id_lote_produto)) {
        lotesCasados.push(loteOpc);
      }
    }

    let pontuacao = 100;
    const menorPrazo = Math.min(...lotesCasados.map((l) => Math.max(0, l.diasRestantes)));
    pontuacao += Math.max(0, 45 - menorPrazo);
    pontuacao += lotesCasados.length * 12;

    if (textoPergunta.includes('doce') && molde.tipo === 'doce') pontuacao += 50;
    if (
      (textoPergunta.includes('almoco') ||
        textoPergunta.includes('jantar') ||
        textoPergunta.includes('salgad')) &&
      molde.tipo === 'salgada'
    ) {
      pontuacao += 40;
    }
    if (textoPergunta.includes('lanche') && (molde.tipo === 'lanche' || molde.tipo === 'doce')) {
      pontuacao += 45;
    }

    lotesCasados.forEach((l) => {
      const palavrasProduto = removerAcentos(l.nome_produto).split(/\s+/);
      if (palavrasProduto.some((pal) => pal.length > 3 && textoPergunta.includes(pal))) {
        pontuacao += 60;
      }
    });

    if (idUltimaReceita && molde.id === idUltimaReceita) {
      pontuacao -= 80;
    }

    candidatas.push({ molde, lotesCasados, pontuacao });
  }

  if (candidatas.length > 0) {
    candidatas.sort((a, b) => b.pontuacao - a.pontuacao);
    const escolhida = candidatas[0];
    const nomesResumo = escolhida.lotesCasados.map((l) => l.nome_produto);
    const linhasIngredientesEstoque = escolhida.lotesCasados
      .map(
        (l) =>
          `• ${l.nome_produto}: ${l.quantidade_atual_pacote} pacote(s) em "${l.local_descricao}" (${formatarPrazoAmigavel(l.diasRestantes)})`,
      )
      .join('\n');

    return {
      lotesDestaque: escolhida.lotesCasados,
      receita: {
        id: escolhida.molde.id,
        titulo: `${escolhida.molde.titulo} (${escolhida.molde.rendimento})`,
        rendimento: escolhida.molde.rendimento,
        tempoPreparo: escolhida.molde.tempoPreparo,
        ingredientesEstoque: linhasIngredientesEstoque,
        ingredientesComplementares: escolhida.molde.complementosCozinha
          .map((c) => `• ${c}`)
          .join('\n'),
        modoPreparo: escolhida.molde
          .passosPreparo(nomesResumo)
          .map((p, idx) => `${idx + 1}. ${p}`)
          .join('\n'),
        dicaDora: escolhida.molde.dicaCarinhosa,
        fonteNome: escolhida.molde.fonteNome,
        fonteUrl: escolhida.molde.fonteUrl,
        origemBusca: 'catalogo_verificado',
      },
    };
  }

  const principal = lotesValidos[0];
  return {
    lotesDestaque: [principal],
    receita: {
      id: `preparo-${principal.id_lote_produto}`,
      titulo: `Preparo Caseiro com ${principal.nome_produto}`,
      rendimento: '20 a 25 porções',
      tempoPreparo: '30 min',
      ingredientesEstoque: `• ${principal.nome_produto}: ${principal.quantidade_atual_pacote} pacote(s) em "${principal.local_descricao}" (${formatarPrazoAmigavel(principal.diasRestantes)})`,
      ingredientesComplementares: '• Temperos naturais da cozinha (água filtrada, sal ou ervas)',
      modoPreparo: `1. Separe o ${principal.nome_produto} que está em "${principal.local_descricao}".\n2. Prepare conforme o costume da cozinha usando o lote mais próximo da validade.\n3. Registre a saída no menu Estoque após o preparo.`,
      dicaDora: `Receita focada no ${principal.nome_produto} disponível para evitar desperdício.`,
      fonteNome: 'TudoGostoso - Receitas do Dia a Dia',
      fonteUrl: 'https://www.tudogostoso.com.br',
      origemBusca: 'catalogo_verificado',
    },
  };
}

/**
 * Motor local offline (fallback inteligente caso o backend ainda esteja indisponível).
 */
export function responderConversaDora(
  pergunta: string,
  lotesReais: LoteEstoqueDora[],
  movimentacoesReais: MovimentacaoEstoqueDora[] = [],
  idUltimaReceita?: string,
): RespostaDoraIA {
  const p = removerAcentos(pergunta);

  if (
    /^(oi|ola|bom dia|boa tarde|boa noite|e ai|tudo bem|quem e voce|oi dora|ola dora)\b/.test(p) ||
    p.includes('quem e voce') ||
    p.includes('o que voce faz')
  ) {
    const totalPacotes = lotesReais.reduce(
      (s, l) => s + (Number(l.quantidade_atual_pacote) || 0),
      0,
    );
    return {
      texto:
        `# Olá! Eu sou a Dora\n` +
        `## Assistente de Estoque • ${totalPacotes} pacotes em ${lotesReais.length} lotes\n` +
        `• **Receitas reais:** Sugiro preparos com ingredientes alimentícios disponíveis.\n` +
        `• **Previsão de consumo:** Calculo autonomia e risco de desperdício com Machine Learning.\n` +
        `• **Avisos de validade:** Mostro o que vence primeiro e em qual prateleira está.\n` +
        `• **Guia do app:** Explico entradas, saídas, trava \`PERDA\`, movimentações e relatórios.`,
      sugestoesContinuacao: [
        'Previsão de consumo do estoque',
        'Sugerir uma receita real com o estoque',
        'O que vence nos próximos dias?',
        'Como uso todas as funções do aplicativo?',
      ],
      provedorIa: 'ml_local',
    };
  }

  if (
    p.includes('obrigad') ||
    p.includes('valeu') ||
    p.includes('ajudou muito') ||
    p.includes('perfeito')
  ) {
    return {
      texto:
        `# Disponha sempre!\n` +
        `## Conte comigo na cozinha e na despensa\n` +
        `• **Receitas:** Peça novas sugestões com os ingredientes atuais.\n` +
        `• **Saldo e prazos:** Consulte qualquer alimento, prateleira ou função do aplicativo.`,
      sugestoesContinuacao: [
        'Quero outra ideia de receita',
        'Como está nosso estoque hoje?',
      ],
      provedorIa: 'ml_local',
    };
  }

  if (
    p.includes('predic') ||
    p.includes('previs') ||
    p.includes('consumo') ||
    p.includes('acabar') ||
    p.includes('durar') ||
    p.includes('dura ') ||
    p.includes('autonomia') ||
    p.includes('comprar') ||
    p.includes('repor') ||
    p.includes('reposicao') ||
    p.includes('ritmo') ||
    p.includes('machine learning') ||
    p.includes('tendencia')
  ) {
    if (lotesReais.length === 0) {
      return {
        texto:
          `# Previsão de Consumo (ML)\n` +
          `## Estoque vazio no momento\n` +
          `• **Status atual:** Nenhum pacote ativo encontrado nas prateleiras.\n` +
          `• **Próximo passo:** Cadastre uma entrada para gerar previsões automáticas.`,
        atalho: { rotulo: 'Ir para Entrada de Alimentos', rota: '/stock-add', icone: 'plus-circle' },
        provedorIa: 'ml_local',
      };
    }

    const predicoes = executarPredicaoConsumoML(lotesReais, movimentacoesReais);
    const destaques = predicoes.slice(0, 5);
    const linhas = destaques.map((item) => {
      const alertaRisco = item.riscoVencerAntesDeAcabar
        ? ` — Risco ${item.probabilidadeDesperdicio || 80}% (vence em ${item.menorValidadeDias}d)`
        : item.precisaReposicaoBreve
          ? ' — Reposição recomendada em breve'
          : '';
      return `• **${item.nomeProduto}** (${item.saldoTotal} pcts): ~${item.consumoDiarioEstimado}/dia • dura **${item.diasAutonomia} dias**${alertaRisco}`;
    });

    const comRisco = predicoes.filter((x) => x.riscoVencerAntesDeAcabar);
    const dicaFinal =
      comRisco.length > 0
        ? `## Recomendação Prioritária\n• Priorize **${comRisco[0].nomeProduto}** no cardápio desta semana para evitar desperdício.`
        : `## Diagnóstico Geral\n• O ritmo de uso atual está equilibrado com os prazos de validade.`;

    return {
      texto:
        `# Previsão de Consumo e Autonomia\n` +
        `## Estimativa ML baseada em saldo e histórico\n` +
        linhas.join('\n') +
        `\n` +
        dicaFinal,
      predicoes: destaques,
      atalho: { rotulo: 'Abrir Central de Relatórios', rota: '/reports', icone: 'bar-chart-2' },
      sugestoesContinuacao: [
        'Sugerir receita para aproveitar esses itens',
        'O que vence mais rápido?',
        'Ver resumo por prateleira',
      ],
      provedorIa: 'ml_local',
    };
  }

  const pratoPedido = extrairPratoSolicitadoLocal(pergunta);

  if (
    pratoPedido !== null ||
    p.includes('receita') ||
    p.includes('cozinhar') ||
    p.includes('cardapio') ||
    p.includes('prato') ||
    p.includes('preparo') ||
    p.includes('almoco') ||
    p.includes('jantar') ||
    p.includes('lanche') ||
    p.includes('sobremesa') ||
    p.includes('outra opcao') ||
    p.includes('outra ideia')
  ) {
    if (lotesReais.length === 0 && !pratoPedido) {
      return {
        texto:
          `# Sugestão de Receita\n` +
          `## Sem ingredientes disponíveis\n` +
          `• **Despensa vazia:** Cadastre alimentos em **Entrada de Alimentos** ou peça um prato específico (ex.: "receita de pão caseiro").\n` +
          `• **Automático:** Assim que houver pacotes válidos, busco receitas usando o que vence antes.`,
        atalho: { rotulo: 'Registrar Entrada de Alimentos', rota: '/stock-add', icone: 'plus-circle' },
        provedorIa: 'ml_local',
      };
    }

    const resultadoReceita = selecionarReceitaVerdadeiraDoEstoque(
      lotesReais,
      pergunta,
      idUltimaReceita,
    );
    if (!resultadoReceita) {
      return {
        texto:
          `# Atenção às Validades\n` +
          `## Sem lotes alimentícios aptos para preparo\n` +
          `• **Status:** Os lotes encontrados estão zerados, vencidos ou são itens de higiene e limpeza.\n` +
          `• **Ação recomendada:** Realize a conferência em **Saída / Baixa** ou peça um prato específico (ex.: "pão caseiro").`,
        atalho: { rotulo: 'Ver Saída e Descartes', rota: '/stock-remove', icone: 'minus-circle' },
        provedorIa: 'ml_local',
      };
    }

    const { receita, lotesDestaque } = resultadoReceita;
    const itemFoco = lotesDestaque[0];

    if (!itemFoco) {
      return {
        texto:
          `# ${receita.titulo}\n` +
          `## Receita para o prato solicitado\n` +
          `• **Estoque válido:** Nenhum ingrediente desta receita foi localizado no estoque válido atual (itens zerados e vencidos são excluídos).\n` +
          `• **Lista e preparo:** Veja os ingredientes necessários e o passo a passo no cartão abaixo.`,
        receita,
        sugestoesContinuacao: [
          'O que temos no estoque hoje?',
          'Sugerir receita com os produtos do estoque',
          'O que vence logo?',
        ],
        provedorIa: 'ml_local',
      };
    }

    return {
      texto:
        `# ${receita.titulo}\n` +
        `## Prioridade no estoque válido (FEFO)\n` +
        `• **Ingrediente foco:** ${itemFoco.nome_produto}\n` +
        `• **Localização:** ${itemFoco.local_descricao}\n` +
        `• **Prazo:** ${formatarPrazoAmigavel(itemFoco.diasRestantes)}`,
      receita,
      atalho: { rotulo: 'Registrar Saída após Cozinhar', rota: '/stock-remove', icone: 'check-circle' },
      sugestoesContinuacao: [
        'Me sugere outra receita diferente?',
        'Qual a previsão de consumo?',
        'O que mais vence logo?',
      ],
      provedorIa: 'ml_local',
    };
  }

  if (
    p.includes('venc') ||
    p.includes('validade') ||
    p.includes('alerta') ||
    p.includes('semana') ||
    p.includes('estraga') ||
    p.includes('urgente') ||
    p.includes('prioridade') ||
    p.includes('primeiro')
  ) {
    if (lotesReais.length === 0) {
      return {
        texto:
          `# Controle de Validades\n` +
          `## Nenhum lote cadastrado\n` +
          `• **Status:** Não há alimentos perto de vencer no momento.`,
        provedorIa: 'ml_local',
      };
    }

    const vencidos = lotesReais.filter((l) => l.diasRestantes < 0);
    const proximos = lotesReais.filter((l) => l.diasRestantes >= 0 && l.diasRestantes <= 15);
    const listaExibir = [...vencidos, ...proximos].slice(0, 5);
    const alvos = listaExibir.length > 0 ? listaExibir : lotesReais.slice(0, 4);

    const linhas = alvos
      .map(
        (l) =>
          `• **${l.nome_produto}** (${l.quantidade_atual_pacote} pcts) • **${l.local_descricao}** → ${formatarPrazoAmigavel(l.diasRestantes)}`,
      )
      .join('\n');

    const subtitulo =
      vencidos.length > 0 || proximos.length > 0
        ? `## Itens para usar primeiro`
        : `## Sem vencimentos urgentes — próximos lotes da despensa`;

    return {
      texto:
        `# Monitoramento de Validades\n` +
        `${subtitulo}\n` +
        linhas +
        `\n## Dica Prática\n• Retire sempre primeiro os pacotes do topo da lista ao preparar refeições.`,
      atalho:
        vencidos.length > 0
          ? { rotulo: 'Dar Baixa em Item Vencido', rota: '/stock-remove', icone: 'trash-2' }
          : { rotulo: 'Ver Estoque na Home', rota: '/home', icone: 'box' },
      sugestoesContinuacao: [
        'Sugerir receita com o que vence antes',
        'Ver previsão de consumo',
        'Como dou baixa em um item?',
      ],
      provedorIa: 'ml_local',
    };
  }

  if (
    p.includes('como ') ||
    p.includes('ajuda') ||
    p.includes('funciona') ||
    p.includes('tutorial') ||
    p.includes('guia') ||
    p.includes('funcao') ||
    p.includes('funcoes') ||
    p.includes('funcionalidad') ||
    p.includes('cadastrar') ||
    p.includes('entrada') ||
    p.includes('baixa') ||
    p.includes('perda') ||
    p.includes('descarte') ||
    p.includes('transfer') ||
    p.includes('mover') ||
    p.includes('mudar de prateleira') ||
    p.includes('auditoria') ||
    p.includes('contagem') ||
    p.includes('relatorio') ||
    p.includes('campanha') ||
    p.includes('acessibilidade')
  ) {
    if (
      p.includes('entrada') ||
      p.includes('cadastrar') ||
      p.includes('adicionar') ||
      p.includes('codigo de barras')
    ) {
      return {
        texto:
          `# Passo a Passo: Entrada no Estoque\n` +
          `## Como cadastrar novos alimentos\n` +
          `• **1. Acesse:** Toque em **Entrada de Alimentos** no menu Estoque.\n` +
          `• **2. Escaneie:** Aponte a câmera para o código de barras ou digite os números.\n` +
          `• **3. Preencha:** Use **-1 / +1** para quantidade, informe o lote e a validade.\n` +
          `• **4. Segurança:** O app bloqueia o cadastro de produtos já vencidos.`,
        atalho: { rotulo: 'Abrir Entrada de Alimentos', rota: '/stock-add', icone: 'plus-circle' },
        sugestoesContinuacao: [
          'Como faço para dar saída?',
          'Como mudo um item de prateleira?',
        ],
        provedorIa: 'ml_local',
      };
    }

    if (p.includes('transfer') || p.includes('mover') || p.includes('mudar')) {
      return {
        texto:
          `# Passo a Passo: Movimentação Interna\n` +
          `## Como transferir pacotes entre prateleiras\n` +
          `• **1. Acesse:** Abra **Movimentação Interna**.\n` +
          `• **2. Selecione o lote:** Escolha o produto ou leia o código de barras.\n` +
          `• **3. Defina o destino:** Apenas compartimentos do tipo **armário** ou **geladeira** são permitidos.`,
        atalho: { rotulo: 'Abrir Movimentação Interna', rota: '/stock-move', icone: 'repeat' },
        sugestoesContinuacao: [
          'O que temos em cada prateleira?',
          'Como faço uma contagem do estoque?',
        ],
        provedorIa: 'ml_local',
      };
    }

    if (p.includes('auditoria') || p.includes('contagem') || p.includes('conferencia')) {
      return {
        texto:
          `# Passo a Passo: Conferência das Prateleiras\n` +
          `## Como conferir e ajustar quantidades\n` +
          `• **1. Acesse:** Abra **Mais → Histórico**.\n` +
          `• **2. Escolha o item:** Toque no alimento contado na prateleira.\n` +
          `• **3. Ajuste:** Informe a quantidade física real e salve a justificativa.`,
        atalho: { rotulo: 'Abrir Histórico e Conferência', rota: '/audit', icone: 'clipboard' },
        provedorIa: 'ml_local',
      };
    }

    if (p.includes('relatorio') || p.includes('grafico') || p.includes('historico')) {
      return {
        texto:
          `# Central de Relatórios\n` +
          `## Resumo do estoque sempre atualizado\n` +
          `• **Gráfico por categoria:** Veja a distribuição dos alimentos na despensa.\n` +
          `• **Detalhamento:** Consulte estoque atual, movimentações, perdas e validades.`,
        atalho: { rotulo: 'Abrir Central de Relatórios', rota: '/reports', icone: 'bar-chart-2' },
        provedorIa: 'ml_local',
      };
    }

    if (
      p.includes('baixa') ||
      p.includes('saida') ||
      p.includes('perda') ||
      p.includes('descarte')
    ) {
      return {
        texto:
          `# Passo a Passo: Saída do Estoque\n` +
          `## Uso na cozinha, doação ou descarte\n` +
          `• **1. Acesse:** Abra **Saída / Baixa** no menu Estoque.\n` +
          `• **2. Escolha o pacote:** Priorize o lote FEFO que vence mais cedo.\n` +
          `• **3. Trava de descarte:** Para perdas/vencidos, digite exatamente \`PERDA\` em maiúsculas.`,
        atalho: { rotulo: 'Abrir Saída do Estoque', rota: '/stock-remove', icone: 'minus-circle' },
        provedorIa: 'ml_local',
      };
    }

    if (p.includes('acessibilidade') || p.includes('fonte') || p.includes('contraste') || p.includes('escuro')) {
      return {
        texto:
          `# Acessibilidade e Leitura\n` +
          `## Personalize a visualização do app\n` +
          `• **Temas:** Alterne entre Claro, Escuro e Alto Contraste.\n` +
          `• **Fonte:** Redimensione textos de **1.0x até 2.0x** em todo o aplicativo.`,
        atalho: { rotulo: 'Abrir Acessibilidade', rota: '/accessibility', icone: 'eye' },
        provedorIa: 'ml_local',
      };
    }

    return {
      texto:
        `# Guia Completo do Aplicativo\n` +
        `## Funcionalidades principais\n` +
        `• **Início:** Visão geral do estoque, busca avançada, filtros e alertas FEFO.\n` +
        `• **Entrada / Saída / Movimentação:** Código de barras, baixa com trava \`PERDA\` e troca entre prateleiras.\n` +
        `• **Relatórios e Histórico:** Gráficos por categoria, linha do tempo e ajuste físico.\n` +
        `• **Avisos e Ajustes:** Alertas automáticos, prateleiras, campanhas e acessibilidade.`,
      sugestoesContinuacao: [
        'Como cadastro uma entrada?',
        'Como dou saída ou baixa?',
        'Como mudo um item de prateleira?',
      ],
      provedorIa: 'ml_local',
    };
  }

  const produtoProcurado = lotesReais.filter((l) => {
    const nomeNorm = removerAcentos(l.nome_produto);
    return nomeNorm
      .split(/\s+/)
      .some((palavra) => palavra.length >= 4 && p.includes(palavra));
  });

  if (produtoProcurado.length > 0) {
    const totalProd = produtoProcurado.reduce(
      (s, l) => s + (Number(l.quantidade_atual_pacote) || 0),
      0,
    );
    const nomeExib = produtoProcurado[0].nome_produto;
    const detalhes = produtoProcurado
      .map(
        (l) =>
          `• **${l.quantidade_atual_pacote} pct(s)** em **${l.local_descricao}** (${formatarPrazoAmigavel(l.diasRestantes)})`,
      )
      .join('\n');

    return {
      texto:
        `# Consulta de Produto: ${nomeExib}\n` +
        `## Total disponível: ${totalProd} pacote(s)\n` +
        detalhes,
      sugestoesContinuacao: [
        `Sugerir receita com ${nomeExib}`,
        'Qual a previsão de consumo?',
        'Ver todas as prateleiras',
      ],
      provedorIa: 'ml_local',
    };
  }

  if (
    p.includes('prateleira') ||
    p.includes('local') ||
    p.includes('armario') ||
    p.includes('geladeira') ||
    p.includes('estoque') ||
    p.includes('saldo') ||
    p.includes('temos') ||
    p.includes('guardado') ||
    p.includes('onde')
  ) {
    if (lotesReais.length === 0) {
      return {
        texto:
          `# Estoque por Prateleira\n` +
          `## Nenhum lote ativo no momento\n` +
          `• **Status:** Prateleiras livres para novos recebimentos.`,
        atalho: { rotulo: 'Cadastrar Entrada', rota: '/stock-add', icone: 'plus-circle' },
        provedorIa: 'ml_local',
      };
    }

    const mapaPrateleiras: Record<string, { pacotes: number; itens: Set<string> }> = {};
    lotesReais.forEach((l) => {
      const local = l.local_descricao || 'Despensa Principal';
      if (!mapaPrateleiras[local]) {
        mapaPrateleiras[local] = { pacotes: 0, itens: new Set() };
      }
      mapaPrateleiras[local].pacotes += Number(l.quantidade_atual_pacote) || 0;
      mapaPrateleiras[local].itens.add(l.nome_produto);
    });

    const resumo = Object.entries(mapaPrateleiras)
      .map(
        ([local, info]) =>
          `• **${local}:** ${info.pacotes} pcts (${Array.from(info.itens).slice(0, 3).join(', ')})`,
      )
      .join('\n');

    const totalGeral = lotesReais.reduce(
      (acc, l) => acc + (Number(l.quantidade_atual_pacote) || 0),
      0,
    );

    return {
      texto:
        `# Mapa das Prateleiras\n` +
        `## ${totalGeral} pacotes distribuídos atualmente\n` +
        resumo,
      atalho: { rotulo: 'Mudar Itens de Prateleira', rota: '/stock-move', icone: 'repeat' },
      sugestoesContinuacao: [
        'Previsão de consumo do estoque',
        'Sugerir receita com esses itens',
        'O que vence primeiro?',
      ],
      provedorIa: 'ml_local',
    };
  }

  const totalPacotes = lotesReais.reduce(
    (s, l) => s + (Number(l.quantidade_atual_pacote) || 0),
    0,
  );
  const maisProximo = lotesReais[0];
  const destaqueValidade = maisProximo
    ? `• **Atenção prioritária:** **${maisProximo.nome_produto}** em **${maisProximo.local_descricao}** (${formatarPrazoAmigavel(maisProximo.diasRestantes)}).`
    : `• **Estoque:** Nenhum lote próximo ao vencimento no momento.`;

  return {
    texto:
      `# Como posso ajudar agora?\n` +
      `## Estoque monitorado: ${totalPacotes} pacotes ativos\n` +
      `${destaqueValidade}\n` +
      `• **Receitas da web:** Peça pratos reais com os alimentos disponíveis.\n` +
      `• **Previsões ML:** Descubra duração e risco de desperdício de cada item.\n` +
      `• **Funções do app:** Tire dúvidas sobre qualquer tela ou operação.`,
    sugestoesContinuacao: [
      'Sugerir uma receita real da internet',
      'Qual a previsão de consumo?',
      'O que vence nos próximos dias?',
      'Como uso as funções do app?',
    ],
    provedorIa: 'ml_local',
  };
}

/**
 * Ponto principal de conversa da Dora no app mobile:
 * envia pergunta, histórico e contexto para o backend IA/ML/Web (/api/dora) e realiza fallback local seguro se offline.
 */
export async function conversarComDora({
  mensagem,
  lotesReais,
  movimentacoesReais = [],
  historico = [],
  ultimasReceitasIds = [],
}: ParametrosConversaDora): Promise<RespostaDoraIA> {
  const ultimaReceitaId =
    ultimasReceitasIds.length > 0 ? ultimasReceitasIds[ultimasReceitasIds.length - 1] : undefined;

  try {
    const resp: any = await requisicaoApi('/api/dora', {
      metodo: 'POST',
      dados: {
        modulo: 'dora',
        acao: 'conversar',
        mensagem,
        pergunta: mensagem,
        historico: historico.slice(-10).map((t) => ({
          autor: t.autor,
          texto: t.texto,
        })),
        lotes_estoque: lotesReais,
        movimentacoes: movimentacoesReais.slice(0, 60),
        ultimas_receitas_ids: ultimasReceitasIds,
      },
      timeoutMs: 22000,
    });

    if (resp?.sucesso && resp?.versao_dora === '2.0' && typeof resp?.mensagem === 'string') {
      const recRaw = resp.receita;
      let receitaMapeada: ReceitaSugerida | undefined;
      if (recRaw && typeof recRaw === 'object') {
        const ingEstoqueStr = Array.isArray(recRaw.ingredientes_estoque)
          ? recRaw.ingredientes_estoque
              .map((item: string) => (String(item).startsWith('•') ? item : `• ${item}`))
              .join('\n')
          : String(recRaw.ingredientes_estoque_texto || recRaw.ingredientes_estoque || '');

        receitaMapeada = {
          id: String(recRaw.id || 'receita-web'),
          titulo: String(recRaw.titulo || 'Receita Sugerida'),
          rendimento: String(recRaw.rendimento || '25 porções'),
          tempoPreparo: String(recRaw.tempo_preparo || recRaw.tempoPreparo || '30 min'),
          ingredientesEstoque: ingEstoqueStr,
          ingredientesComplementares: String(
            recRaw.ingredientes_complementares || recRaw.ingredientesComplementares || '',
          ),
          modoPreparo: String(recRaw.modo_preparo || recRaw.modoPreparo || ''),
          dicaDora: String(recRaw.dica_dora || recRaw.dicaDora || ''),
          fonteNome: String(recRaw.fonte_nome || recRaw.fonteNome || 'Site de Receitas'),
          fonteUrl: String(recRaw.fonte_url || recRaw.fonteUrl || 'https://www.receiteria.com.br'),
          origemBusca:
            recRaw.origem_busca === 'web_tempo_real'
              ? 'web_tempo_real'
              : recRaw.origem_busca === 'ia_com_estoque'
                ? 'ia_com_estoque'
                : recRaw.origem_busca === 'ia_prato_solicitado'
                  ? 'ia_prato_solicitado'
                  : recRaw.origem_busca === 'prato_solicitado_offline'
                    ? 'prato_solicitado_offline'
                    : 'catalogo_verificado',
          scoreMl: typeof recRaw.score_ml === 'number' ? recRaw.score_ml : undefined,
        };
      }

      const predsRaw = Array.isArray(resp.predicoes) ? resp.predicoes : undefined;
      const predicoesMapeadas: PredicaoProdutoML[] | undefined = predsRaw
        ? predsRaw.map((p: any) => ({
            nomeProduto: String(p.nome_produto || p.nomeProduto || 'Alimento'),
            categoria: String(p.categoria || 'Alimentos'),
            saldoTotal: Number(p.saldo_total ?? p.saldoTotal ?? 0),
            consumoDiarioEstimado: Number(
              p.consumo_diario_estimado ?? p.consumoDiarioEstimado ?? 1.0,
            ),
            diasAutonomia: Number(p.dias_autonomia ?? p.diasAutonomia ?? 1),
            menorValidadeDias: Number(p.menor_validade_dias ?? p.menorValidadeDias ?? 999),
            riscoVencerAntesDeAcabar: Boolean(
              p.risco_vencer_antes_de_acabar ?? p.riscoVencerAntesDeAcabar,
            ),
            precisaReposicaoBreve: Boolean(
              p.precisa_reposicao_breve ?? p.precisaReposicaoBreve,
            ),
            probabilidadeDesperdicio:
              typeof p.probabilidade_desperdicio === 'number'
                ? p.probabilidade_desperdicio
                : undefined,
            tendencia: p.tendencia,
            anomaliaConsumo: Boolean(p.anomalia_consumo),
            nivelConfianca: p.nivel_confianca,
            prateleiras: Array.isArray(p.prateleiras) ? p.prateleiras : [],
          }))
        : undefined;

      return {
        texto: resp.mensagem,
        receita: receitaMapeada,
        predicoes: predicoesMapeadas,
        atalho: resp.atalho || undefined,
        sugestoesContinuacao: Array.isArray(resp.sugestoes_continuacao)
          ? resp.sugestoes_continuacao
          : undefined,
        provedorIa: resp.provedor_ia,
        modeloIa: resp.modelo_ia,
        confiancaMl: typeof resp.confianca_ml === 'number' ? resp.confianca_ml : undefined,
        intencao: resp.intencao_detalhada || resp.intencao,
        algoritmosMl: Array.isArray(resp.algoritmos_ml) ? resp.algoritmos_ml : undefined,
      };
    }
  } catch {
    // Segue para fallback inteligente local caso sem rede ou backend antigo
  }

  return responderConversaDora(mensagem, lotesReais, movimentacoesReais, ultimaReceitaId);
}

// app-mobile/src/services/storageLocations.ts
import { ApiRequestError, requisicaoApi } from './api';

export interface LocalArmazenamento {
  id_local_armazenamento: string;
  nome_local: string;
  tipo_local: 'armário' | 'geladeira';
  sublocal_compartimento: string;
  localizacao_ambiente: string;
  local_descricao: string;
  status_ativo: boolean;
  quantidade_lotes_ativos?: number;
  quantidade_pacotes_alocados?: number;
  origem_sincronizacao?: 'aws_configuracoes' | 'aws_estoque' | 'homologado';
  local_descricao_aws?: string;
  ids_aws_vinculados?: string[];
}

export const LOCAIS_HOMOLOGADOS_PADRAO: LocalArmazenamento[] = [
  {
    id_local_armazenamento: 'loc_armario_a_prateleira_1',
    nome_local: 'Armário A',
    tipo_local: 'armário',
    sublocal_compartimento: 'Prateleira 1',
    localizacao_ambiente: 'Despensa Principal',
    local_descricao: 'Armário A - Prateleira 1',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
  {
    id_local_armazenamento: 'loc_armario_a_prateleira_2',
    nome_local: 'Armário A',
    tipo_local: 'armário',
    sublocal_compartimento: 'Prateleira 2',
    localizacao_ambiente: 'Despensa Principal',
    local_descricao: 'Armário A - Prateleira 2',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
  {
    id_local_armazenamento: 'loc_armario_b_prateleira_1',
    nome_local: 'Armário B',
    tipo_local: 'armário',
    sublocal_compartimento: 'Prateleira 1',
    localizacao_ambiente: 'Despensa Seca',
    local_descricao: 'Armário B - Prateleira 1',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
  {
    id_local_armazenamento: 'loc_armario_b_prateleira_3',
    nome_local: 'Armário B',
    tipo_local: 'armário',
    sublocal_compartimento: 'Prateleira 3',
    localizacao_ambiente: 'Despensa Seca',
    local_descricao: 'Armário B - Prateleira 3',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
  {
    id_local_armazenamento: 'loc_geladeira_1_prateleira_central',
    nome_local: 'Geladeira 1',
    tipo_local: 'geladeira',
    sublocal_compartimento: 'Prateleira Central',
    localizacao_ambiente: 'Cozinha Institucional',
    local_descricao: 'Geladeira 1 - Prateleira Central',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
  {
    id_local_armazenamento: 'loc_geladeira_1_gaveta_superior',
    nome_local: 'Geladeira 1',
    tipo_local: 'geladeira',
    sublocal_compartimento: 'Gaveta Superior',
    localizacao_ambiente: 'Cozinha Institucional',
    local_descricao: 'Geladeira 1 - Gaveta Superior',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
  {
    id_local_armazenamento: 'loc_geladeira_2_gaveta_inferior',
    nome_local: 'Geladeira 2',
    tipo_local: 'geladeira',
    sublocal_compartimento: 'Gaveta Inferior',
    localizacao_ambiente: 'Cozinha Institucional',
    local_descricao: 'Geladeira 2 - Gaveta Inferior',
    status_ativo: true,
    origem_sincronizacao: 'homologado',
  },
];

const IDS_PLACEHOLDER_INVALIDOS = new Set(['', '0', 'loc_arm', 'loc_gel', 'loc_des']);

// Cache em memória da sessão (populado apenas com dados reais da AWS)
let cacheLocaisSessao: LocalArmazenamento[] = [];

const removerAcentos = (texto: string): string =>
  (texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const expandirAbreviacaoPrateleira = (texto: string): string =>
  (texto || '')
    .replace(/\bPrat(?:\.|\b)\s*/gi, 'Prateleira ')
    .replace(/\s+/g, ' ')
    .trim();

const normalizarTipoLocal = (
  tipoBruto?: string | null,
  nomeFallback = ''
): 'armário' | 'geladeira' => {
  const tipoLimpo = removerAcentos(String(tipoBruto || '').trim().toLowerCase());
  if (tipoLimpo === 'geladeira') return 'geladeira';
  if (tipoLimpo === 'armario') return 'armário';
  return /geladeira|freezer|refrigerador/i.test(nomeFallback) ? 'geladeira' : 'armário';
};

async function requisitarConfiguracoesComFallback<T>(
  acao: string,
  dados: Record<string, any> = {}
): Promise<T> {
  const rotas: readonly [string, string][] = [
    ['/api/configuracoes', 'configuracoes'],
    ['/api/estoque', 'estoque'],
  ];

  let ultimoErro: unknown = null;

  for (let i = 0; i < rotas.length; i += 1) {
    const [rota, modulo] = rotas[i];
    try {
      return await requisicaoApi<T>(rota, {
        metodo: 'POST',
        dados: { modulo, acao, ...dados },
      });
    } catch (err: any) {
      ultimoErro = err;
      const status =
        err instanceof ApiRequestError
          ? err.status
          : typeof err?.status === 'number'
            ? err.status
            : undefined;

      // Erros 4xx de regra de negócio (exceto 404) não devem ser mascarados por retry
      const erroNegocioDefinitivo =
        typeof status === 'number' && status >= 400 && status < 500 && status !== 404;

      if (erroNegocioDefinitivo || i === rotas.length - 1) {
        throw err;
      }
    }
  }

  throw ultimoErro instanceof Error
    ? ultimoErro
    : new Error('Não foi possível conectar ao servidor AWS.');
}

/**
 * Remove campos exclusivos da interface mobile antes de enviar um lote para o DynamoDB na AWS.
 */
export function sanitizarLoteParaAws(loteBruto: Record<string, any>): Record<string, any> {
  const copia: Record<string, any> = { ...loteBruto };
  delete copia.data_ms;
  delete copia.local_descricao_original;
  delete copia.id_local_armazenamento_original;
  delete copia.tipo_local;
  delete copia.eh_transferencia_interna;
  delete copia.local_origem;
  return copia;
}

/**
 * Monta a descrição padronizada de um compartimento preservando exatamente o nome do móvel informado.
 */
export function montarDescricaoPrateleira(nomeLocal: string, sublocal: string): string {
  const nomeLimpo = (nomeLocal || '').replace(/\s+/g, ' ').trim();
  const sublocalLimpo = expandirAbreviacaoPrateleira(sublocal);
  if (!nomeLimpo && !sublocalLimpo) return 'Armário A - Prateleira 1';
  if (!sublocalLimpo) return nomeLimpo;
  if (!nomeLimpo) return sublocalLimpo;
  return `${nomeLimpo} - ${sublocalLimpo}`;
}

/**
 * Valida regras US06 para cadastro ou edição de prateleiras (apenas armário ou geladeira).
 */
export function validarDadosPrateleira(dados: {
  nome_local: string;
  tipo_local: string;
  sublocal_compartimento: string;
  localizacao_ambiente?: string;
}):
  | {
      valido: true;
      nome_local: string;
      tipo_local: 'armário' | 'geladeira';
      sublocal_compartimento: string;
      localizacao_ambiente: string;
      local_descricao: string;
    }
  | { valido: false; mensagem: string } {
  const tipoSemAcento = removerAcentos(String(dados.tipo_local || '').trim().toLowerCase());
  if (tipoSemAcento !== 'armario' && tipoSemAcento !== 'geladeira') {
    return {
      valido: false,
      mensagem: "Escolha se o espaço fica em um 'armário' ou em uma 'geladeira'.",
    };
  }
  const tipo: 'armário' | 'geladeira' = tipoSemAcento === 'geladeira' ? 'geladeira' : 'armário';

  const nome = (dados.nome_local || '').replace(/\s+/g, ' ').trim();
  const sublocal = expandirAbreviacaoPrateleira(dados.sublocal_compartimento || '');
  const ambiente = (
    dados.localizacao_ambiente ||
    (tipo === 'geladeira' ? 'Cozinha Institucional' : 'Despensa Principal')
  )
    .replace(/\s+/g, ' ')
    .trim();

  if (!nome || !sublocal) {
    return {
      valido: false,
      mensagem: 'Preencha o nome do armário ou geladeira e qual é a prateleira ou gaveta.',
    };
  }

  if (/corredor|\brua\b|alameda|galp[aã]o/i.test(`${nome} ${sublocal} ${ambiente}`)) {
    return {
      valido: false,
      mensagem:
        'Cadastre apenas armários ou geladeiras (não use nomes de ruas, corredores ou galpões).',
    };
  }

  return {
    valido: true,
    nome_local: nome,
    tipo_local: tipo,
    sublocal_compartimento: sublocal,
    localizacao_ambiente: ambiente,
    local_descricao: montarDescricaoPrateleira(nome, sublocal),
  };
}

/**
 * Normaliza descrições de prateleiras para eliminar discrepâncias históricas:
 * - 'Armário A - Prat. 1' -> 'Armário A - Prateleira 1'
 * - 'Geladeira 1 - Prat. Central' -> 'Geladeira 1 - Prateleira Central'
 * - 'Despensa Prateleira 1' -> 'Armário Despensa - Prateleira 1'
 */
export function normalizarDescricaoPrateleira(descricao?: string | null): string {
  let texto = (descricao || '').trim();
  if (!texto) return 'Armário A - Prateleira 1';

  texto = expandirAbreviacaoPrateleira(texto);

  if (!texto.includes(' - ') && /\b(Prateleira|Gaveta)\b/i.test(texto)) {
    const match = texto.match(/^(.*?)\s*\b(Prateleira|Gaveta)\b\s*(.*)$/i);
    if (match) {
      const prefixo = match[1].replace(/[-–]+$/, '').trim() || 'Armário';
      const compartimento = `${match[2]} ${match[3]}`.trim();
      texto = `${prefixo} - ${compartimento}`;
    }
  }

  if (/^despensa/i.test(texto)) {
    texto = `Armário ${texto}`;
  }

  return texto;
}

export function gerarIdLocalCanonico(nomeLocal: string, sublocal: string): string {
  const base = removerAcentos(`${nomeLocal}_${sublocal}`.toLowerCase())
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base ? `loc_${base}` : 'loc_armario_a_prateleira_1';
}

export function decomporDescricaoPrateleira(descricaoBruta: string): LocalArmazenamento {
  const descCanonica = normalizarDescricaoPrateleira(descricaoBruta);
  const partes = descCanonica.split(' - ');
  const nomeLocal = (partes[0] || 'Armário A').trim();
  const sublocal = (partes.slice(1).join(' - ') || 'Prateleira 1').trim();
  const ehGeladeira = /geladeira|freezer|refrigerador/i.test(nomeLocal);
  const tipoLocal: 'armário' | 'geladeira' = ehGeladeira ? 'geladeira' : 'armário';
  const ambiente = ehGeladeira
    ? 'Cozinha Institucional'
    : /despensa|b\b/i.test(nomeLocal)
      ? 'Despensa Seca'
      : 'Despensa Principal';

  return {
    id_local_armazenamento: gerarIdLocalCanonico(nomeLocal, sublocal),
    nome_local: nomeLocal,
    tipo_local: tipoLocal,
    sublocal_compartimento: sublocal,
    localizacao_ambiente: ambiente,
    local_descricao: `${nomeLocal} - ${sublocal}`,
    status_ativo: true,
    origem_sincronizacao: 'aws_estoque',
  };
}

export function mesmaPrateleira(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const expandA = removerAcentos(expandirAbreviacaoPrateleira(a).toLowerCase());
  const expandB = removerAcentos(expandirAbreviacaoPrateleira(b).toLowerCase());
  if (expandA === expandB) return true;

  const normA = removerAcentos(normalizarDescricaoPrateleira(a).toLowerCase());
  const normB = removerAcentos(normalizarDescricaoPrateleira(b).toLowerCase());
  return normA === normB;
}

export function resolverPrateleiraPorDescricaoOuId(
  valor?: string | null,
  listaLocais: LocalArmazenamento[] = cacheLocaisSessao
): LocalArmazenamento {
  const v = (valor || '').trim();
  if (!v) return listaLocais[0] || LOCAIS_HOMOLOGADOS_PADRAO[0];

  const vLower = v.toLowerCase();
  if (!IDS_PLACEHOLDER_INVALIDOS.has(vLower)) {
    const porId = listaLocais.find(
      (loc) =>
        String(loc.id_local_armazenamento).toLowerCase() === vLower ||
        (loc.ids_aws_vinculados || []).some((id) => id.toLowerCase() === vLower)
    );
    if (porId) return porId;
  }

  const porDesc = listaLocais.find((loc) => mesmaPrateleira(loc.local_descricao, v));
  if (porDesc) return porDesc;

  return decomporDescricaoPrateleira(v);
}

/**
 * Busca as prateleiras cadastradas na AWS (/api/configuracoes e /api/estoque)
 * e reconcilia com os lotes ativos no banco de dados mantendo IDs primários reais do DynamoDB.
 */
export async function carregarPrateleirasAws(lotesPreCarregados?: any[]): Promise<{
  locais: LocalArmazenamento[];
  lotesNormalizados: any[];
  discrepanciasCorrigidas: number;
}> {
  const mapaLocais = new Map<string, LocalArmazenamento>();
  const mapaIdParaChave = new Map<string, string>();
  let discrepanciasCorrigidas = 0;

  const registrarNoMapa = (itemBruto: any, origem: LocalArmazenamento['origem_sincronizacao']) => {
    const descBruta = String(itemBruto?.local_descricao || '').trim();
    const nomeBruto = String(itemBruto?.nome_local || '').trim();
    const subBruto = String(itemBruto?.sublocal_compartimento || '').trim();

    if (!descBruta && !(nomeBruto && subBruto)) return;

    const decomp = decomporDescricaoPrateleira(
      descBruta || montarDescricaoPrateleira(nomeBruto, subBruto)
    );

    const nomeLocal = nomeBruto
      ? nomeBruto.replace(/\s+/g, ' ').trim()
      : decomp.nome_local;
    const sublocal = subBruto
      ? expandirAbreviacaoPrateleira(subBruto)
      : decomp.sublocal_compartimento;
    const localDescricao =
      nomeBruto && subBruto
        ? montarDescricaoPrateleira(nomeLocal, sublocal)
        : decomp.local_descricao;

    const chave = removerAcentos(localDescricao.toLowerCase());
    const idBruto = String(itemBruto?.id_local_armazenamento || '').trim();
    const idValido =
      origem === 'aws_configuracoes'
        ? idBruto || gerarIdLocalCanonico(nomeLocal, sublocal)
        : idBruto && !IDS_PLACEHOLDER_INVALIDOS.has(idBruto.toLowerCase()) && !/^\d+$/.test(idBruto)
          ? idBruto
          : gerarIdLocalCanonico(nomeLocal, sublocal);

    const existente = mapaLocais.get(chave);
    const idsExistentes = existente?.ids_aws_vinculados
      ? [...existente.ids_aws_vinculados]
      : existente?.id_local_armazenamento
        ? [existente.id_local_armazenamento]
        : [];
    const idsVinculados = Array.from(new Set([...idsExistentes, idValido].filter(Boolean)));
    const tipoLocal = normalizarTipoLocal(itemBruto?.tipo_local, nomeLocal);

    mapaLocais.set(chave, {
      ...decomp,
      ...existente,
      id_local_armazenamento: existente?.id_local_armazenamento || idValido,
      ids_aws_vinculados: idsVinculados,
      nome_local: nomeLocal,
      tipo_local: tipoLocal,
      sublocal_compartimento: sublocal,
      localizacao_ambiente:
        itemBruto?.localizacao_ambiente ||
        existente?.localizacao_ambiente ||
        (tipoLocal === 'geladeira' ? 'Cozinha Institucional' : decomp.localizacao_ambiente),
      local_descricao: localDescricao,
      local_descricao_aws: existente?.local_descricao_aws || descBruta || localDescricao,
      status_ativo: itemBruto?.status_ativo !== false,
      origem_sincronizacao: origem,
    });

    if (idValido) {
      mapaIdParaChave.set(idValido.toLowerCase(), chave);
    }
    idsVinculados.forEach((id) => {
      mapaIdParaChave.set(id.toLowerCase(), chave);
    });
  };

  // 1. Consulta endpoint oficial da tabela tb_locaisArmazenamento
  let carregouDaTabelaLocais = false;
  try {
    const respConf: any = await requisitarConfiguracoesComFallback('listar_locais');
    if (respConf?.sucesso && Array.isArray(respConf.locais)) {
      carregouDaTabelaLocais = true;
      respConf.locais.forEach((l: any) => registrarNoMapa(l, 'aws_configuracoes'));
    }
  } catch {
    // Fallback offline abaixo
  }

  if (!carregouDaTabelaLocais) {
    cacheLocaisSessao.forEach((loc) =>
      registrarNoMapa(loc, loc.origem_sincronizacao || 'aws_configuracoes')
    );
  }

  // 2. Consulta lotes ativos na AWS para contabilizar ocupação das prateleiras
  let lotesBrutos = Array.isArray(lotesPreCarregados) ? lotesPreCarregados : [];
  if (!lotesPreCarregados) {
    try {
      const respEst: any = await requisicaoApi('/api/estoque', {
        metodo: 'POST',
        dados: { modulo: 'estoque', acao: 'consultar_estoque' },
      });
      if (respEst?.sucesso && Array.isArray(respEst.lotes)) {
        lotesBrutos = respEst.lotes;
      }
    } catch {
      // Silencioso
    }
  }

  // 3. Reconcilia lotes por ID real primeiro e depois por descrição normalizada
  const contagemLotes = new Map<string, number>();
  const contagemPacotes = new Map<string, number>();

  const lotesNormalizados = lotesBrutos.map((lote: any) => {
    const descOriginal = String(lote?.local_descricao || '').trim();
    const idOriginal = String(lote?.id_local_armazenamento || '').trim();
    const idOriginalLower = idOriginal.toLowerCase();
    const idEhPlaceholder = IDS_PLACEHOLDER_INVALIDOS.has(idOriginalLower);

    let chaveLocal: string | undefined;
    if (!idEhPlaceholder && mapaIdParaChave.has(idOriginalLower)) {
      chaveLocal = mapaIdParaChave.get(idOriginalLower);
    }

    if (!chaveLocal && descOriginal) {
      const chaveDireta = removerAcentos(expandirAbreviacaoPrateleira(descOriginal).toLowerCase());
      if (mapaLocais.has(chaveDireta)) {
        chaveLocal = chaveDireta;
      } else {
        const chaveNormalizada = removerAcentos(
          normalizarDescricaoPrateleira(descOriginal).toLowerCase()
        );
        if (mapaLocais.has(chaveNormalizada)) {
          chaveLocal = chaveNormalizada;
        }
      }
    }

    const localHomologado =
      (chaveLocal ? mapaLocais.get(chaveLocal) : undefined) ||
      decomporDescricaoPrateleira(descOriginal || idOriginal || 'Armário A - Prateleira 1');
    const qtd = Number(lote?.quantidade_atual_pacote) || 0;

    if (qtd > 0 && chaveLocal) {
      contagemLotes.set(chaveLocal, (contagemLotes.get(chaveLocal) || 0) + 1);
      contagemPacotes.set(chaveLocal, (contagemPacotes.get(chaveLocal) || 0) + qtd);

      const idsAceitos = new Set(
        [
          localHomologado.id_local_armazenamento,
          ...(localHomologado.ids_aws_vinculados || []),
        ].map((id) => id.toLowerCase())
      );

      if (
        descOriginal !== localHomologado.local_descricao ||
        idEhPlaceholder ||
        !idsAceitos.has(idOriginalLower)
      ) {
        discrepanciasCorrigidas += 1;
      }
    }

    return {
      ...lote,
      id_local_armazenamento: localHomologado.id_local_armazenamento,
      id_local_armazenamento_original: idOriginal,
      local_descricao: localHomologado.local_descricao,
      local_descricao_original: descOriginal || localHomologado.local_descricao,
      tipo_local: localHomologado.tipo_local,
    };
  });

  const listaFinal = Array.from(mapaLocais.entries())
    .map(([chave, loc]) => ({
      ...loc,
      quantidade_lotes_ativos: contagemLotes.get(chave) || 0,
      quantidade_pacotes_alocados: contagemPacotes.get(chave) || 0,
    }))
    .sort((a, b) =>
      a.local_descricao.localeCompare(b.local_descricao, 'pt-BR', {
        numeric: true,
        sensitivity: 'base',
      })
    );

  cacheLocaisSessao = listaFinal;

  return {
    locais: listaFinal,
    lotesNormalizados,
    discrepanciasCorrigidas,
  };
}

export async function cadastrarPrateleiraAws(dados: {
  nome_local: string;
  tipo_local: 'armário' | 'geladeira';
  sublocal_compartimento: string;
  localizacao_ambiente?: string;
  id_local_armazenamento?: string;
}): Promise<{ sucesso: boolean; mensagem: string; local?: LocalArmazenamento }> {
  const validacao = validarDadosPrateleira(dados);
  if (!validacao.valido) {
    return { sucesso: false, mensagem: validacao.mensagem };
  }

  const descCanonica = validacao.local_descricao;

  if (
    !dados.id_local_armazenamento &&
    cacheLocaisSessao.some((l) => mesmaPrateleira(l.local_descricao, descCanonica))
  ) {
    return {
      sucesso: false,
      mensagem: `A prateleira "${descCanonica}" já está cadastrada.`,
    };
  }

  let idGerado = dados.id_local_armazenamento?.trim() || '';
  if (!idGerado) {
    const idBase = gerarIdLocalCanonico(validacao.nome_local, validacao.sublocal_compartimento);
    const colisao = cacheLocaisSessao.some(
      (l) =>
        l.id_local_armazenamento.toLowerCase() === idBase.toLowerCase() &&
        !mesmaPrateleira(l.local_descricao, descCanonica)
    );
    idGerado = colisao ? `${idBase}_${Date.now().toString(36).slice(-4)}` : idBase;
  }

  const novoLocal: LocalArmazenamento = {
    id_local_armazenamento: idGerado,
    nome_local: validacao.nome_local,
    tipo_local: validacao.tipo_local,
    sublocal_compartimento: validacao.sublocal_compartimento,
    localizacao_ambiente: validacao.localizacao_ambiente,
    local_descricao: descCanonica,
    local_descricao_aws: descCanonica,
    status_ativo: true,
    quantidade_lotes_ativos: 0,
    quantidade_pacotes_alocados: 0,
    origem_sincronizacao: 'aws_configuracoes',
  };

  try {
    const resp: any = await requisitarConfiguracoesComFallback('cadastrar_local', {
      ...novoLocal,
    });
    if (!resp?.sucesso) {
      return {
        sucesso: false,
        mensagem:
          resp?.mensagem ||
          resp?.erro ||
          'Não foi possível salvar a prateleira na AWS.',
      };
    }
    if (resp?.local?.id_local_armazenamento) {
      novoLocal.id_local_armazenamento = String(resp.local.id_local_armazenamento);
    }
  } catch (err: any) {
    return {
      sucesso: false,
      mensagem:
        err?.message ||
        'Não foi possível salvar a prateleira na AWS. Verifique sua conexão e tente novamente.',
    };
  }

  const jaExisteIdx = cacheLocaisSessao.findIndex(
    (l) =>
      l.id_local_armazenamento === novoLocal.id_local_armazenamento ||
      mesmaPrateleira(l.local_descricao, novoLocal.local_descricao)
  );
  if (jaExisteIdx >= 0) {
    cacheLocaisSessao[jaExisteIdx] = { ...cacheLocaisSessao[jaExisteIdx], ...novoLocal };
  } else {
    cacheLocaisSessao = [...cacheLocaisSessao, novoLocal].sort((a, b) =>
      a.local_descricao.localeCompare(b.local_descricao, 'pt-BR', {
        numeric: true,
        sensitivity: 'base',
      })
    );
  }

  return {
    sucesso: true,
    mensagem: `A prateleira "${novoLocal.local_descricao}" foi salva com sucesso!`,
    local: novoLocal,
  };
}

export async function atualizarPrateleiraAws(
  localAtual: LocalArmazenamento,
  novosDados: {
    nome_local: string;
    tipo_local: 'armário' | 'geladeira';
    sublocal_compartimento: string;
    localizacao_ambiente?: string;
  },
  idUsuario = 'Administrador'
): Promise<{
  sucesso: boolean;
  mensagem: string;
  local?: LocalArmazenamento;
  lotesAtualizados?: number;
}> {
  const validacao = validarDadosPrateleira(novosDados);
  if (!validacao.valido) {
    return { sucesso: false, mensagem: validacao.mensagem };
  }

  const idsProprios = new Set(
    [localAtual.id_local_armazenamento, ...(localAtual.ids_aws_vinculados || [])].map((id) =>
      id.toLowerCase()
    )
  );

  const duplicada = cacheLocaisSessao.some(
    (l) =>
      !idsProprios.has(l.id_local_armazenamento.toLowerCase()) &&
      mesmaPrateleira(l.local_descricao, validacao.local_descricao)
  );
  if (duplicada) {
    return {
      sucesso: false,
      mensagem: `Já existe outra prateleira cadastrada como "${validacao.local_descricao}".`,
    };
  }

  const localAtualizado: LocalArmazenamento = {
    ...localAtual,
    id_local_armazenamento: localAtual.id_local_armazenamento,
    nome_local: validacao.nome_local,
    tipo_local: validacao.tipo_local,
    sublocal_compartimento: validacao.sublocal_compartimento,
    localizacao_ambiente: validacao.localizacao_ambiente,
    local_descricao: validacao.local_descricao,
    local_descricao_aws: validacao.local_descricao,
    status_ativo: true,
    origem_sincronizacao: 'aws_configuracoes',
  };

  try {
    const resp: any = await requisitarConfiguracoesComFallback('cadastrar_local', {
      ...localAtualizado,
      id_usuario: idUsuario,
    });
    if (!resp?.sucesso) {
      return {
        sucesso: false,
        mensagem:
          resp?.mensagem ||
          resp?.erro ||
          'Não foi possível atualizar a prateleira na AWS.',
      };
    }
  } catch (err: any) {
    return {
      sucesso: false,
      mensagem: err?.message || 'Falha ao atualizar prateleira na AWS. Verifique sua conexão.',
    };
  }

  let lotesAtualizados = 0;
  const descricaoAlterada =
    localAtual.local_descricao !== localAtualizado.local_descricao ||
    !mesmaPrateleira(localAtual.local_descricao, localAtualizado.local_descricao);

  if (descricaoAlterada && (localAtual.quantidade_pacotes_alocados || 0) > 0) {
    try {
      const respEst: any = await requisicaoApi('/api/estoque', {
        metodo: 'POST',
        dados: { modulo: 'estoque', acao: 'consultar_estoque' },
      });
      const lotes = Array.isArray(respEst?.lotes) ? respEst.lotes : [];
      const lotesVinculados = lotes.filter((lote: any) => {
        if ((Number(lote?.quantidade_atual_pacote) || 0) <= 0) return false;
        const idLoteLoc = String(lote?.id_local_armazenamento || '').trim().toLowerCase();
        if (idLoteLoc && !IDS_PLACEHOLDER_INVALIDOS.has(idLoteLoc) && idsProprios.has(idLoteLoc)) {
          return true;
        }
        return mesmaPrateleira(lote?.local_descricao, localAtual.local_descricao);
      });

      for (const lote of lotesVinculados) {
        const loteLimpo = sanitizarLoteParaAws(lote);
        await requisicaoApi('/api/estoque', {
          metodo: 'POST',
          dados: {
            modulo: 'estoque',
            acao: 'cadastrar_lote',
            lote: {
              ...loteLimpo,
              id_local_armazenamento: localAtualizado.id_local_armazenamento,
              local_descricao: localAtualizado.local_descricao,
              quantidade_inicial_pacote: Number(
                lote.quantidade_inicial_pacote ?? lote.quantidade_atual_pacote
              ),
              eh_transferencia_interna: true,
            },
            id_usuario: idUsuario,
          },
        });
        lotesAtualizados += 1;
      }
    } catch {
      // A prateleira já foi atualizada; eventual divergência em lotes poderá ser sincronizada na tela
    }
  }

  cacheLocaisSessao = cacheLocaisSessao
    .map((l) =>
      idsProprios.has(l.id_local_armazenamento.toLowerCase()) ? localAtualizado : l
    )
    .sort((a, b) =>
      a.local_descricao.localeCompare(b.local_descricao, 'pt-BR', {
        numeric: true,
        sensitivity: 'base',
      })
    );

  return {
    sucesso: true,
    mensagem:
      lotesAtualizados > 0
        ? `Prateleira atualizada para "${localAtualizado.local_descricao}" e ${lotesAtualizados} lote(s) sincronizado(s)!`
        : `Prateleira atualizada para "${localAtualizado.local_descricao}" com sucesso!`,
    local: localAtualizado,
    lotesAtualizados,
  };
}

export async function excluirPrateleiraAws(
  localAlvo: LocalArmazenamento
): Promise<{ sucesso: boolean; mensagem: string }> {
  if (
    (localAlvo.quantidade_pacotes_alocados || 0) > 0 ||
    (localAlvo.quantidade_lotes_ativos || 0) > 0
  ) {
    return {
      sucesso: false,
      mensagem: `A prateleira "${localAlvo.local_descricao}" ainda tem ${localAlvo.quantidade_lotes_ativos || 0} lote(s) guardado(s) (${localAlvo.quantidade_pacotes_alocados || 0} pacotes). Mude os itens de lugar em "Movimentação Interna" antes de remover.`,
    };
  }

  const idsParaExcluir = Array.from(
    new Set(
      [...(localAlvo.ids_aws_vinculados || []), localAlvo.id_local_armazenamento]
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  );
  const descParaExcluir = localAlvo.local_descricao_aws || localAlvo.local_descricao;

  try {
    if (idsParaExcluir.length === 0) {
      const resp: any = await requisitarConfiguracoesComFallback('excluir_local', {
        local_descricao: descParaExcluir,
      });
      if (!resp?.sucesso) {
        return {
          sucesso: false,
          mensagem:
            resp?.mensagem ||
            resp?.erro ||
            'Não foi possível remover a prateleira na AWS.',
        };
      }
    } else {
      for (const idAlvo of idsParaExcluir) {
        const resp: any = await requisitarConfiguracoesComFallback('excluir_local', {
          id_local_armazenamento: idAlvo,
          id_local: idAlvo,
          local_descricao: descParaExcluir,
        });
        if (!resp?.sucesso) {
          return {
            sucesso: false,
            mensagem:
              resp?.mensagem ||
              resp?.erro ||
              'Não foi possível remover a prateleira na AWS.',
          };
        }
      }
    }
  } catch (err: any) {
    return {
      sucesso: false,
      mensagem: err?.message || 'Falha ao excluir prateleira na AWS. Verifique sua conexão.',
    };
  }

  const idsRemovidos = new Set(idsParaExcluir.map((id) => id.toLowerCase()));
  cacheLocaisSessao = cacheLocaisSessao.filter(
    (l) =>
      !idsRemovidos.has(String(l.id_local_armazenamento || '').toLowerCase()) &&
      !mesmaPrateleira(l.local_descricao, localAlvo.local_descricao)
  );

  return {
    sucesso: true,
    mensagem: `Prateleira "${localAlvo.local_descricao}" removida com sucesso.`,
  };
}

export async function sincronizarLotesDivergentesAws(
  lotesDivergentes: any[],
  idUsuario = 'Administrador'
): Promise<{ sucesso: boolean; atualizados: number; falhas: number; mensagem: string }> {
  const lotesAtivos = (lotesDivergentes || []).filter(
    (lote) => Number(lote?.quantidade_atual_pacote) > 0
  );

  if (lotesAtivos.length === 0) {
    return {
      sucesso: true,
      atualizados: 0,
      falhas: 0,
      mensagem: 'Todas as prateleiras e pacotes ativos já estão organizados direitinho.',
    };
  }

  let atualizados = 0;
  let falhas = 0;

  for (const lote of lotesAtivos) {
    try {
      const loteLimpo = sanitizarLoteParaAws(lote);
      const resp: any = await requisicaoApi('/api/estoque', {
        metodo: 'POST',
        dados: {
          modulo: 'estoque',
          acao: 'cadastrar_lote',
          lote: {
            ...loteLimpo,
            quantidade_inicial_pacote: Number(
              lote.quantidade_inicial_pacote ?? lote.quantidade_atual_pacote
            ),
            eh_transferencia_interna: true,
            local_origem: lote.local_descricao_original || lote.local_descricao,
          },
          id_usuario: idUsuario,
        },
      });
      if (resp?.sucesso) {
        atualizados += 1;
      } else {
        falhas += 1;
      }
    } catch {
      falhas += 1;
    }
  }

  if (falhas === 0) {
    return {
      sucesso: true,
      atualizados,
      falhas: 0,
      mensagem: `${atualizados} lote(s) tiveram as prateleiras atualizadas com sucesso.`,
    };
  }

  return {
    sucesso: false,
    atualizados,
    falhas,
    mensagem:
      atualizados > 0
        ? `${atualizados} lote(s) atualizados, mas ${falhas} falharam por oscilação na conexão.`
        : 'Não foi possível atualizar os lotes na AWS. Verifique sua conexão e tente novamente.',
  };
}

import {
  AtalhoNavegacaoDora,
  PredicaoProdutoML,
  ReceitaSugerida,
} from '../../services/doraService';
import { ThemeColors } from '../../theme/themes';

export type ModoTemaChat = 'light' | 'dark' | 'high-contrast';

export const AVATAR_DORA_ASSET = require('../../../assets/images/dora-avatar.png');
export const VIDEO_DORA_GREETING_ASSET = require('../../../assets/DoraGreeting.mp4');

export interface MensagemChat {
  id: string;
  autor: 'dora' | 'usuario';
  horario: string;
  texto: string;
  receita?: ReceitaSugerida;
  predicoes?: PredicaoProdutoML[];
  atalho?: AtalhoNavegacaoDora;
  sugestoesContinuacao?: string[];
  provedorIa?: string;
}

export interface PerguntaRapidaItem {
  id: string;
  rotulo: string;
  pergunta: string;
  icone: string;
}

export interface CoresChatDora {
  cabecalhoBg: string;
  cabecalhoBorda: string;
  cabecalhoTitulo: string;
  cabecalhoSubtitulo: string;
  cabecalhoIcone: string;
  divisorBg: string;
  divisorBorda: string;
  divisorTexto: string;
  balaoDoraBg: string;
  balaoDoraBorda: string;
  balaoUsuarioBg: string;
  balaoUsuarioBorda: string;
  balaoUsuarioTexto: string;
  horarioUsuario: string;
  tituloBloco: string;
  subtituloBloco: string;
  cardInternoBg: string;
  cardInternoBorda: string;
  itemPredicaoBg: string;
  composerDockBg: string;
  composerInputBg: string;
  fabBg: string;
  fabBorda: string;
  fabTexto: string;
  modalFalaBg: string;
  modalFalaBorda: string;
}

export const criarCoresChatDora = (theme: ThemeColors, mode: ModoTemaChat): CoresChatDora => {
  const modoEscuro = mode === 'dark';
  const ehContraste = mode === 'high-contrast';

  return {
    cabecalhoBg: theme.surface,
    cabecalhoBorda: theme.border,
    cabecalhoTitulo: ehContraste ? theme.accent : theme.primary,
    cabecalhoSubtitulo: theme.subtext,
    cabecalhoIcone: ehContraste ? theme.accent : theme.primary,
    divisorBg: theme.surface,
    divisorBorda: theme.border,
    divisorTexto: theme.subtext,
    balaoDoraBg: theme.surface,
    balaoDoraBorda: theme.border,
    balaoUsuarioBg: theme.primary,
    balaoUsuarioBorda: ehContraste ? theme.border : theme.primary,
    balaoUsuarioTexto: '#FFFFFF',
    horarioUsuario: 'rgba(255, 255, 255, 0.82)',
    tituloBloco: ehContraste ? theme.accent : theme.primary,
    subtituloBloco: ehContraste || modoEscuro ? '#34D399' : '#059669',
    cardInternoBg: theme.background,
    cardInternoBorda: theme.border,
    itemPredicaoBg: theme.surface,
    composerDockBg: theme.surface,
    composerInputBg: theme.background,
    fabBg: theme.surface,
    fabBorda: theme.border,
    fabTexto: ehContraste ? theme.accent : theme.primary,
    modalFalaBg: ehContraste || modoEscuro ? theme.background : '#F0FDF4',
    modalFalaBorda: ehContraste || modoEscuro ? theme.border : '#BBF7D0',
  };
};

export const obterHorarioAtual = (): string => {
  const agora = new Date();
  return `${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`;
};

export const PERGUNTAS_RAPIDAS_PADRAO: PerguntaRapidaItem[] = [
  {
    id: 'receita-web',
    rotulo: 'Sugerir receita real da internet',
    pergunta: 'Me sugere uma receita real da internet com os alimentos que temos no estoque?',
    icone: 'book-open',
  },
  {
    id: 'previsao-ml',
    rotulo: 'Previsão de consumo e desperdício',
    pergunta: 'Qual a previsão de consumo e risco de desperdício do estoque?',
    icone: 'trending-up',
  },
  {
    id: 'validades',
    rotulo: 'Alimentos perto do vencimento',
    pergunta: 'Quais produtos vencem nos próximos dias?',
    icone: 'clock',
  },
  {
    id: 'estoque-prateleiras',
    rotulo: 'Resumo do estoque e prateleiras',
    pergunta: 'Como está o nosso estoque hoje e o que temos em cada prateleira?',
    icone: 'layers',
  },
  {
    id: 'ajuda-app',
    rotulo: 'Como usar as funções do app',
    pergunta: 'Me explica como funcionam as telas e recursos do aplicativo.',
    icone: 'compass',
  },
];

export const criarMensagemBoasVindas = (sufixo = 'inicial'): MensagemChat => ({
  id: `msg-boas-vindas-${sufixo}`,
  autor: 'dora',
  horario: obterHorarioAtual(),
  texto:
    `# Olá! Eu sou a Dora\n` +
    `## Assistente Inteligente • Casa da Criança\n` +
    `• **Conversa livre:** Pergunte sobre qualquer produto, lote, prateleira ou função do aplicativo.\n` +
    `• **Machine Learning:** Analiso ritmo de consumo, autonomia e risco de desperdício.\n` +
    `• **Receitas reais da internet:** Busco receitas na web usando o que já temos no estoque.`,
  sugestoesContinuacao: [
    'Me sugere uma receita real da internet com o estoque?',
    'Qual a previsão de consumo do estoque?',
    'O que vence nos próximos dias?',
  ],
});

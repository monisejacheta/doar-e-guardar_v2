import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useAppTheme } from '../context/ThemeContext';
import { estilosDora } from '../styles/dora.styles';
import { requisicaoApi } from '../services/api';
import { normalizarDescricaoPrateleira } from '../services/storageLocations';
import {
  LoteEstoqueDora,
  MovimentacaoEstoqueDora,
  calcularDiasAteVencimento,
  conversarComDora,
} from '../services/doraService';
import { DoraHeader } from '../components/dora/DoraHeader';
import { DoraMessageBubble } from '../components/dora/DoraMessageBubble';
import { DoraComposer } from '../components/dora/DoraComposer';
import { DoraAboutModal } from '../components/dora/DoraAboutModal';
import { DoraQuickPromptsBubble } from '../components/dora/DoraQuickPromptsBubble';
import {
  AVATAR_DORA_ASSET,
  MensagemChat,
  criarCoresChatDora,
  criarMensagemBoasVindas,
  obterHorarioAtual,
} from '../components/dora/types';

const CHAVE_HISTORICO_DORA = '@dg_dora_historico_v1';
const LIMITE_MENSAGENS_SALVAS = 100;

interface HistoricoDoraPersistido {
  historico: MensagemChat[];
  ultimasReceitasIds?: string[];
}

const ehMensagemChatValida = (item: unknown): item is MensagemChat => {
  if (!item || typeof item !== 'object') return false;
  const candidato = item as Partial<MensagemChat>;
  return (
    typeof candidato.id === 'string' &&
    (candidato.autor === 'dora' || candidato.autor === 'usuario') &&
    typeof candidato.horario === 'string' &&
    typeof candidato.texto === 'string'
  );
};

export default function DoraScreen() {
  const roteador = useRouter();
  const { theme, mode, fontScale } = useAppTheme();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const geracaoConversaRef = useRef(0);
  const contadorIdRef = useRef(1);
  const interacaoLocalRef = useRef(false);

  const [lotesReais, setLotesReais] = useState<LoteEstoqueDora[]>([]);
  const [movimentacoesReais, setMovimentacoesReais] = useState<MovimentacaoEstoqueDora[]>([]);
  const [carregandoEstoque, setCarregandoEstoque] = useState(true);
  const [processandoIa, setProcessandoIa] = useState(false);
  const [ultimasReceitasIds, setUltimasReceitasIds] = useState<string[]>([]);
  const [entradaTexto, setEntradaTexto] = useState('');
  const [perguntasRapidasAbertas, setPerguntasRapidasAbertas] = useState(false);
  const [modalSobreDoraVisivel, setModalSobreDoraVisivel] = useState(false);
  const [historicoCarregado, setHistoricoCarregado] = useState(false);
  const [historico, setHistorico] = useState<MensagemChat[]>(() => [criarMensagemBoasVindas()]);

  const coresChat = useMemo(() => criarCoresChatDora(theme, mode), [theme, mode]);

  const totalPacotesAtivos = useMemo(
    () => lotesReais.reduce((acc, item) => acc + (Number(item.quantidade_atual_pacote) || 0), 0),
    [lotesReais],
  );

  const sugestoesContextuais = useMemo(() => {
    for (let i = historico.length - 1; i >= 0; i--) {
      const msg = historico[i];
      if (msg.autor === 'dora' && Array.isArray(msg.sugestoesContinuacao) && msg.sugestoesContinuacao.length > 0) {
        return msg.sugestoesContinuacao;
      }
    }
    return [];
  }, [historico]);

  const sincronizarEstoqueEMMovimentacoes = useCallback(async () => {
    setCarregandoEstoque(true);
    try {
      const [respEstoque, respMovs]: any[] = await Promise.all([
        requisicaoApi('/api/estoque', {
          metodo: 'POST',
          dados: { modulo: 'estoque', acao: 'consultar_estoque' },
        }).catch(() => null),
        requisicaoApi('/api/estoque', {
          metodo: 'POST',
          dados: { modulo: 'estoque', acao: 'consultar_movimentacoes' },
        }).catch(() => null),
      ]);

      const listaBruta = Array.isArray(respEstoque?.lotes)
        ? respEstoque.lotes
        : Array.isArray(respEstoque?.dados)
          ? respEstoque.dados
          : [];

      if (respEstoque?.sucesso && Array.isArray(listaBruta)) {
        const ativos: LoteEstoqueDora[] = listaBruta
          .filter((l: any) => (Number(l.quantidade_atual_pacote) || 0) > 0)
          .map((l: any) => {
            const dataVal = l.data_validade_lote || l.data_validade_rotulo || '';
            return {
              ...l,
              quantidade_atual_pacote: Number(l.quantidade_atual_pacote) || 0,
              data_validade_lote: dataVal,
              local_descricao: normalizarDescricaoPrateleira(
                l.local_descricao || l.id_local_armazenamento || 'Armário A - Prateleira 1',
              ),
              diasRestantes: calcularDiasAteVencimento(dataVal),
            };
          })
          .sort((a: LoteEstoqueDora, b: LoteEstoqueDora) => a.diasRestantes - b.diasRestantes);

        setLotesReais(ativos);
      }

      if (Array.isArray(respMovs?.movimentacoes)) {
        setMovimentacoesReais(respMovs.movimentacoes);
      } else if (Array.isArray(respEstoque?.movimentacoes)) {
        setMovimentacoesReais(respEstoque.movimentacoes);
      }
    } catch {
      // Mantém estado local caso offline
    } finally {
      setCarregandoEstoque(false);
    }
  }, []);

  useEffect(() => {
    let ativo = true;

    const carregarHistoricoSalvo = async () => {
      try {
        const bruto = await AsyncStorage.getItem(CHAVE_HISTORICO_DORA);
        if (!ativo || interacaoLocalRef.current || !bruto) return;

        const parsed: unknown = JSON.parse(bruto);
        const listaBruta = Array.isArray(parsed)
          ? parsed
          : parsed && typeof parsed === 'object' && Array.isArray((parsed as HistoricoDoraPersistido).historico)
            ? (parsed as HistoricoDoraPersistido).historico
            : [];

        const mensagensValidas = listaBruta.filter(ehMensagemChatValida).slice(-LIMITE_MENSAGENS_SALVAS);
        if (mensagensValidas.length === 0) return;

        let maiorSufixo = contadorIdRef.current;
        mensagensValidas.forEach((msg) => {
          const match = msg.id.match(/(\d+)$/);
          if (match) {
            const num = Number(match[1]);
            if (!isNaN(num) && num > maiorSufixo) {
              maiorSufixo = num;
            }
          }
        });
        contadorIdRef.current = maiorSufixo;

        const receitasBrutas =
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          Array.isArray((parsed as HistoricoDoraPersistido).ultimasReceitasIds)
            ? (parsed as HistoricoDoraPersistido).ultimasReceitasIds!.filter(
                (id): id is string => typeof id === 'string' && id.length > 0,
              )
            : [];

        setHistorico(mensagensValidas);
        if (receitasBrutas.length > 0) {
          setUltimasReceitasIds(receitasBrutas.slice(-5));
        }

        if (mensagensValidas.length > 1) {
          setTimeout(() => {
            if (ativo) {
              scrollRef.current?.scrollToEnd({ animated: false });
            }
          }, 120);
        }
      } catch {
        // Mantém conversa inicial se armazenamento local estiver inválido
      } finally {
        if (ativo) {
          setHistoricoCarregado(true);
        }
      }
    };

    void carregarHistoricoSalvo();

    return () => {
      ativo = false;
    };
  }, []);

  useEffect(() => {
    if (!historicoCarregado) return;

    const somenteBoasVindas =
      historico.length === 1 &&
      historico[0].autor === 'dora' &&
      historico[0].id.startsWith('msg-boas-vindas-') &&
      ultimasReceitasIds.length === 0;

    if (somenteBoasVindas) {
      void AsyncStorage.removeItem(CHAVE_HISTORICO_DORA).catch(() => {});
      return;
    }

    const payload: HistoricoDoraPersistido = {
      historico: historico.slice(-LIMITE_MENSAGENS_SALVAS),
      ultimasReceitasIds: ultimasReceitasIds.slice(-5),
    };

    void AsyncStorage.setItem(CHAVE_HISTORICO_DORA, JSON.stringify(payload)).catch(() => {});
  }, [historico, ultimasReceitasIds, historicoCarregado]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void sincronizarEstoqueEMMovimentacoes();
    }, 0);
    return () => clearTimeout(timer);
  }, [sincronizarEstoqueEMMovimentacoes]);

  const rolarParaFinal = useCallback(() => {
    setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 120);
  }, []);

  const limparConversa = useCallback(() => {
    interacaoLocalRef.current = true;
    geracaoConversaRef.current += 1;
    contadorIdRef.current += 1;
    setHistorico([criarMensagemBoasVindas(String(contadorIdRef.current))]);
    setEntradaTexto('');
    setUltimasReceitasIds([]);
    setPerguntasRapidasAbertas(false);
    setProcessandoIa(false);
    void AsyncStorage.removeItem(CHAVE_HISTORICO_DORA).catch(() => {});
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    }, 80);
  }, []);

  const enviarMensagem = useCallback(
    async (textoManual?: string) => {
      const perguntaFinal = (textoManual ?? entradaTexto).trim();
      if (!perguntaFinal || processandoIa) return;

      interacaoLocalRef.current = true;
      const geracaoAtual = geracaoConversaRef.current;
      if (!textoManual) setEntradaTexto('');
      setPerguntasRapidasAbertas(false);

      contadorIdRef.current += 1;
      const msgUsuario: MensagemChat = {
        id: `usr-${Date.now()}-${contadorIdRef.current}`,
        autor: 'usuario',
        horario: obterHorarioAtual(),
        texto: perguntaFinal,
      };

      const historicoPrevio = historico.slice(-10).map((m) => ({
        autor: m.autor,
        texto: m.texto,
      }));

      setHistorico((anterior) => [...anterior, msgUsuario]);
      setProcessandoIa(true);
      rolarParaFinal();

      try {
        const resposta = await conversarComDora({
          mensagem: perguntaFinal,
          lotesReais,
          movimentacoesReais,
          historico: historicoPrevio,
          ultimasReceitasIds,
        });

        if (geracaoAtual !== geracaoConversaRef.current) return;

        if (resposta.receita?.id) {
          const receitaId = resposta.receita.id;
          setUltimasReceitasIds((prev) =>
            [...prev.filter((x) => x !== receitaId), receitaId].slice(-5),
          );
        }

        contadorIdRef.current += 1;
        setHistorico((anterior) => [
          ...anterior,
          {
            id: `dora-${Date.now()}-${contadorIdRef.current}`,
            autor: 'dora',
            horario: obterHorarioAtual(),
            texto: resposta.texto,
            receita: resposta.receita,
            predicoes: resposta.predicoes,
            atalho: resposta.atalho,
            sugestoesContinuacao: resposta.sugestoesContinuacao,
            provedorIa: resposta.provedorIa,
          },
        ]);
        rolarParaFinal();
      } catch {
        if (geracaoAtual === geracaoConversaRef.current) {
          contadorIdRef.current += 1;
          setHistorico((anterior) => [
            ...anterior,
            {
              id: `erro-${Date.now()}-${contadorIdRef.current}`,
              autor: 'dora',
              horario: obterHorarioAtual(),
              texto:
                `# Ops! Algo falhou\n` +
                `## Não consegui processar agora\n` +
                `• **Ação recomendada:** Tente enviar sua pergunta novamente.`,
            },
          ]);
        }
      } finally {
        if (geracaoAtual === geracaoConversaRef.current) {
          setProcessandoIa(false);
        }
      }
    },
    [
      entradaTexto,
      processandoIa,
      historico,
      lotesReais,
      movimentacoesReais,
      ultimasReceitasIds,
      rolarParaFinal,
    ],
  );

  const aoAlterarTexto = useCallback((texto: string) => {
    setEntradaTexto(texto);
    setPerguntasRapidasAbertas(false);
  }, []);

  return (
    <SafeAreaView style={[estilosDora.tela, { backgroundColor: theme.background }]} edges={['top']}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <DoraHeader
          coresChat={coresChat}
          processandoIa={processandoIa}
          carregandoEstoque={carregandoEstoque}
          totalPacotesAtivos={totalPacotesAtivos}
          totalLotes={lotesReais.length}
          onVoltar={() => roteador.back()}
          onAbrirSobre={() => setModalSobreDoraVisivel(true)}
          onSincronizar={sincronizarEstoqueEMMovimentacoes}
          onLimparConversa={limparConversa}
        />

        <View style={estilosDora.areaChatContainer}>
          <ScrollView
            ref={scrollRef}
            style={estilosDora.listaChat}
            contentContainerStyle={estilosDora.listaChatConteudo}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={estilosDora.divisorDataWrapper}>
              <View
                style={[
                  estilosDora.divisorDataPill,
                  {
                    backgroundColor: coresChat.divisorBg,
                    borderColor: coresChat.divisorBorda,
                  },
                ]}
              >
                <Text
                  style={[
                    estilosDora.divisorDataTexto,
                    { color: coresChat.divisorTexto, fontSize: 10.5 * fontScale },
                  ]}
                >
                  HOJE • DOAR & GUARDAR
                </Text>
              </View>
            </View>

            {historico.map((msg) => (
              <DoraMessageBubble
                key={msg.id}
                mensagem={msg}
                coresChat={coresChat}
                onAbrirSobre={() => setModalSobreDoraVisivel(true)}
                onNavegarAtalho={(rota) => roteador.push(rota as any)}
              />
            ))}

            {processandoIa && (
              <View style={estilosDora.linhaMensagemDora}>
                <Image
                  source={AVATAR_DORA_ASSET}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    borderWidth: 1.5,
                    borderColor: theme.secondary,
                    backgroundColor: theme.surface,
                  }}
                  resizeMode="cover"
                  accessibilityLabel="Avatar da assistente Dora"
                />
                <View
                  style={[
                    estilosDora.balaoDora,
                    {
                      backgroundColor: coresChat.balaoDoraBg,
                      borderColor: coresChat.balaoDoraBorda,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                    },
                  ]}
                >
                  <ActivityIndicator size="small" color={theme.primary} />
                  <Text
                    style={{
                      color: theme.subtext,
                      fontSize: 12 * fontScale,
                      fontWeight: '600',
                    }}
                  >
                    Dora está analisando e preparando a resposta...
                  </Text>
                </View>
              </View>
            )}
          </ScrollView>

          <DoraQuickPromptsBubble
            aberto={perguntasRapidasAbertas}
            desabilitado={processandoIa}
            sugestoesContextuais={sugestoesContextuais}
            coresChat={coresChat}
            onAlternar={setPerguntasRapidasAbertas}
            onSelecionarPergunta={(texto) => enviarMensagem(texto)}
          />
        </View>

        <DoraComposer
          entradaTexto={entradaTexto}
          processandoIa={processandoIa}
          coresChat={coresChat}
          onChangeTexto={aoAlterarTexto}
          onEnviar={enviarMensagem}
        />
      </KeyboardAvoidingView>

      <DoraAboutModal
        visible={modalSobreDoraVisivel}
        coresChat={coresChat}
        onClose={() => setModalSobreDoraVisivel(false)}
      />
    </SafeAreaView>
  );
}

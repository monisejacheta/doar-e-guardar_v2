// src/app/audit.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  RefreshControl,
  SafeAreaView,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../context/ThemeContext';
import { estilosAudit } from '../styles/audit.styles';
import { requisicaoApi } from '../services/api';
import { normalizarDescricaoPrateleira } from '../services/storageLocations';
import { auth } from '../services/firebaseConfig';
import { AppInput } from '../components/common/AppInput';
import { AppNumericInput } from '../components/common/AppNumericInput';
import { AppButton } from '../components/common/AppButton';
import { ValidationAlertModal } from '../components/common/ValidationAlertModal';
import {
  ESTADO_MODAL_VALIDACAO_INICIAL,
  ErroValidacaoCampo,
  EstadoModalValidacao,
  criarEstadoAvisoModal,
  criarEstadoErroValidacao,
} from '../utils/formValidation';

interface EventoLinhaTempo {
  id: string;
  categoriaAcao: string;
  icone: React.ComponentProps<typeof Feather>['name'];
  cor: string;
  titulo: string;
  detalhes: string;
  justificativa?: string;
  usuario: string;
  dataBruta: string;
  timestampMs: number;
  ehAjuste: boolean;
}

const formatarDataHoraBr = (dataIso?: string): string => {
  if (!dataIso) return 'Agora';
  const limpa = String(dataIso).trim();
  const dt = new Date(limpa);
  if (!isNaN(dt.getTime())) {
    const d = String(dt.getDate()).padStart(2, '0');
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const a = dt.getFullYear();
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return `${d}/${m}/${a} • ${hh}:${mm}`;
  }
  return limpa;
};

export default function AuditScreen() {
  const roteador = useRouter();
  const { theme, tokens, fontScale } = useAppTheme();

  const [movimentacoes, setMovimentacoes] = useState<any[]>([]);
  const [logsAuditoria, setLogsAuditoria] = useState<any[]>([]);
  const [lotesSistema, setLotesSistema] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [recarregando, setRecarregando] = useState(false);

  const [modalBuscaLoteVisivel, setModalBuscaLoteVisivel] = useState(false);
  const [modalAjusteVisivel, setModalAjusteVisivel] = useState(false);

  const [termoBuscaLote, setTermoBuscaLote] = useState('');
  const [loteSelecionado, setLoteSelecionado] = useState<any | null>(null);
  const [quantidadeFisica, setQuantidadeFisica] = useState('');
  const [justificativaAjuste, setJustificativaAjuste] = useState('');
  const [processandoAjuste, setProcessandoAjuste] = useState(false);
  const [modalValidacao, setModalValidacao] = useState<EstadoModalValidacao>(
    ESTADO_MODAL_VALIDACAO_INICIAL
  );
  const acaoPosModalRef = useRef<(() => void) | null>(null);

  const fecharModalValidacao = () => {
    setModalValidacao(ESTADO_MODAL_VALIDACAO_INICIAL);
    const cb = acaoPosModalRef.current;
    acaoPosModalRef.current = null;
    if (cb) cb();
  };

  const corPrimaria = '#1E3A8A';
  const corSecundaria = '#10B981';

  const carregarDados = useCallback(async () => {
    try {
      setCarregando(true);

      const [respMov, respEst, respLogs] = (await Promise.all([
        requisicaoApi('/api/estoque', {
          metodo: 'POST',
          dados: { modulo: 'estoque', acao: 'consultar_movimentacoes' },
        }).catch(() => ({})),
        requisicaoApi('/api/estoque', {
          metodo: 'POST',
          dados: { modulo: 'estoque', acao: 'consultar_estoque' },
        }).catch(() => ({})),
        requisicaoApi('/api/estoque', {
          metodo: 'POST',
          dados: { modulo: 'estoque', acao: 'consultar_logs_auditoria' },
        }).catch(() => ({})),
      ])) as any[];

      if (respMov?.sucesso && Array.isArray(respMov.movimentacoes)) {
        setMovimentacoes(respMov.movimentacoes);
      } else if (Array.isArray(respEst?.movimentacoes)) {
        setMovimentacoes(respEst.movimentacoes);
      }

      if (respLogs?.sucesso && Array.isArray(respLogs.logs)) {
        setLogsAuditoria(respLogs.logs);
      }

      if (respEst?.sucesso && Array.isArray(respEst.lotes)) {
        setLotesSistema(
          respEst.lotes.map((l: any) => ({
            ...l,
            local_descricao: normalizarDescricaoPrateleira(l.local_descricao),
          })),
        );
      }
    } catch {
      setModalValidacao(
        criarEstadoAvisoModal('Ops!', 'Não foi possível carregar o histórico agora.', 'erro')
      );
    } finally {
      setCarregando(false);
      setRecarregando(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void carregarDados();
    }, 0);
    return () => clearTimeout(timer);
  }, [carregarDados]);

  const { saudeEstoque, eventosLinhaTempo } = useMemo(() => {
    const lista: EventoLinhaTempo[] = [];

    const normalizarSemAcento = (valor: unknown): string =>
      String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

    movimentacoes.forEach((m, idx) => {
      const tipoOp = normalizarSemAcento(m.tipo_operacao || m.operacao || 'movimentacao');
      const motivoBruto = String(m.motivo_saida || m.motivo || m.id_motivo_saida || '').trim();
      const motivoNorm = normalizarSemAcento(motivoBruto);
      const nomeProd = String(m.nome_produto || m.nome || 'Produto');
      const lote = String(m.numero_codigo_lote || m.lote || 'S/L');
      const localBruto = String(m.local_descricao || m.local || 'Despensa');
      const local = localBruto.includes('→')
        ? localBruto
            .split('→')
            .map((p) => normalizarDescricaoPrateleira(p))
            .join(' → ')
        : normalizarDescricaoPrateleira(localBruto);
      const qtd = Number(m.quantidade_movimentada_pacote ?? m.qtd ?? 0);
      const dataStr = String(m.data_hora_movimentacao || m.data || '');
      const usuario = String(m.id_usuario_responsavel || m.responsavel || 'Operador');
      const justificativa = String(m.justificativa_detalhe || m.justificativa || '').trim();
      const justificativaNorm = normalizarSemAcento(justificativa);

      const ehTransferencia =
        tipoOp.includes('movimenta') ||
        tipoOp.includes('transfer') ||
        motivoNorm.includes('movimenta') ||
        motivoNorm.includes('transfer') ||
        justificativaNorm.includes('transferido para') ||
        localBruto.includes('→');

      const ehPerda =
        !ehTransferencia &&
        (tipoOp.includes('perda') ||
          tipoOp.includes('descarte') ||
          motivoNorm.includes('perda') ||
          motivoNorm.includes('descarte') ||
          justificativaNorm.includes('vencid') ||
          justificativaNorm.includes('avari'));

      const ehSaida =
        !ehTransferencia &&
        (ehPerda ||
          tipoOp.includes('saida') ||
          tipoOp.includes('baixa') ||
          motivoNorm.includes('saida') ||
          motivoNorm.includes('baixa'));

      let categoriaAcao = 'Movimentação';
      let icone: React.ComponentProps<typeof Feather>['name'] = 'repeat';
      let cor = corPrimaria;
      let titulo = `${nomeProd} (${qtd} pcts)`;
      let ehAjuste = false;

      if (tipoOp.includes('entrada') || tipoOp.includes('cadastr')) {
        categoriaAcao = 'Entrada';
        icone = 'arrow-down-left';
        cor = corSecundaria;
        titulo = `Entrada: ${nomeProd} (+${qtd} pcts)`;
      } else if (ehSaida) {
        categoriaAcao = ehPerda ? 'Perda / Descarte' : 'Saída';
        icone = ehPerda ? 'trash-2' : 'arrow-up-right';
        cor = '#DC2626';
        titulo = `${categoriaAcao}: ${nomeProd} (-${qtd} pcts)`;
      } else if (tipoOp.includes('ajuste')) {
        categoriaAcao = 'Ajuste de Contagem';
        icone = 'sliders';
        cor = '#F59E0B';
        ehAjuste = true;
        titulo = `Conferência: ${nomeProd} (Δ ${qtd} pcts)`;
      } else {
        titulo = `Transferência: ${nomeProd} (${qtd} pcts)`;
      }

      const ts = dataStr ? Date.parse(dataStr) : NaN;
      lista.push({
        id: String(m.id_movimentacao_estoque || m.id_movimentacao || `mov-${idx}`),
        categoriaAcao,
        icone,
        cor,
        titulo,
        detalhes: `Lote ${lote} • ${local}`,
        justificativa: justificativa || undefined,
        usuario,
        dataBruta: dataStr,
        timestampMs: isNaN(ts) ? 0 : ts,
        ehAjuste,
      });
    });

    logsAuditoria.forEach((log, idx) => {
      const dataStr = String(log.data_hora || log.criado_em || log.timestamp || '');
      const acaoNome = String(log.acao || log.evento || 'Ação de Sistema');
      const usuario = String(log.id_usuario || log.responsavel || 'Administrador');
      const ts = dataStr ? Date.parse(dataStr) : NaN;
      lista.push({
        id: String(log.id_log_auditoria || log.id || `log-${idx}`),
        categoriaAcao: 'Registro de Sistema',
        icone: 'shield',
        cor: corPrimaria,
        titulo: acaoNome,
        detalhes:
          typeof log.detalhes === 'string'
            ? log.detalhes
            : log.detalhes?.nome_categoria
              ? `Categoria: ${log.detalhes.nome_categoria}`
              : 'Evento registrado em log administrativo',
        usuario,
        dataBruta: dataStr,
        timestampMs: isNaN(ts) ? 0 : ts,
        ehAjuste: false,
      });
    });

    lista.sort((a, b) => b.timestampMs - a.timestampMs);

    const totalOperacoes = movimentacoes.length;
    const qtdAjustes = lista.filter((item) => item.ehAjuste).length;
    const acuracia =
      totalOperacoes > 0
        ? Math.max(0, Math.round(((totalOperacoes - qtdAjustes) / totalOperacoes) * 100))
        : 100;

    return {
      saudeEstoque: acuracia,
      eventosLinhaTempo: lista,
    };
  }, [movimentacoes, logsAuditoria]);

  const lotesFiltrados = useMemo(() => {
    const termo = termoBuscaLote.toLowerCase().trim();
    if (!termo) return lotesSistema.slice(0, 12);
    return lotesSistema
      .filter(
        (l) =>
          (l.nome_produto || '').toLowerCase().includes(termo) ||
          (l.numero_codigo_lote || '').toLowerCase().includes(termo) ||
          (l.local_descricao || '').toLowerCase().includes(termo) ||
          (l.codigo_barra_produto || '').includes(termo),
      )
      .slice(0, 15);
  }, [lotesSistema, termoBuscaLote]);

  const abrirModalAjuste = (lote: any) => {
    setLoteSelecionado(lote);
    setQuantidadeFisica(String(lote.quantidade_atual_pacote ?? 0));
    setJustificativaAjuste('');
    setModalBuscaLoteVisivel(false);
    setModalAjusteVisivel(true);
  };

  const confirmarAjusteFisico = async () => {
    const erros: ErroValidacaoCampo[] = [];
    const qtdFisicaNum = Number(quantidadeFisica);
    const qtdInvalida = quantidadeFisica.trim() === '' || isNaN(qtdFisicaNum) || qtdFisicaNum < 0;

    if (qtdInvalida) {
      erros.push({
        campo: 'Quantidade encontrada na prateleira',
        detalhe: 'Informe a quantidade exata encontrada na prateleira (0 ou mais).',
      });
    } else if (loteSelecionado && qtdFisicaNum === Number(loteSelecionado.quantidade_atual_pacote)) {
      erros.push({
        campo: 'Quantidade encontrada na prateleira',
        detalhe: 'O saldo físico informado é igual ao do sistema. Informe um valor divergente para ajustar.',
      });
    }

    if (!justificativaAjuste.trim()) {
      erros.push({
        campo: 'Justificativa da diferença',
        detalhe: 'Informe o motivo ou observação sobre esta discrepância.',
      });
    }

    if (erros.length > 0) {
      setModalValidacao(criarEstadoErroValidacao(erros));
      return;
    }

    setProcessandoAjuste(true);
    try {
      const resposta: any = await requisicaoApi('/api/estoque', {
        metodo: 'POST',
        dados: {
          modulo: 'estoque',
          acao: 'ajustar_estoque',
          id_lote_produto: loteSelecionado.id_lote_produto,
          nova_quantidade: qtdFisicaNum,
          justificativa: justificativaAjuste,
          id_usuario: auth.currentUser?.email || 'Auditor',
        },
      });

      if (resposta?.sucesso) {
        setModalAjusteVisivel(false);
        acaoPosModalRef.current = () => {
          void carregarDados();
        };
        setModalValidacao(
          criarEstadoAvisoModal(
            'Contagem Atualizada!',
            `A quantidade foi corrigida com sucesso. A diferença de ${resposta.diferenca > 0 ? '+' : ''}${resposta.diferenca} pacote(s) ficou salva no histórico.`,
            'sucesso'
          )
        );
      } else {
        setModalValidacao(
          criarEstadoAvisoModal(
            'Não foi possível salvar',
            resposta?.mensagem || 'Tente novamente em instantes.',
            'erro'
          )
        );
      }
    } catch (erro: any) {
      setModalValidacao(
        criarEstadoAvisoModal('Erro', erro.message || 'Falha de comunicação.', 'erro')
      );
    } finally {
      setProcessandoAjuste(false);
    }
  };

  return (
    <SafeAreaView style={[estilosAudit.container, { backgroundColor: theme.background }]}>
      <ScrollView
        contentContainerStyle={estilosAudit.rolagem}
        refreshControl={
          <RefreshControl
            refreshing={recarregando}
            onRefresh={() => {
              setRecarregando(true);
              carregarDados();
            }}
            colors={[corPrimaria, corSecundaria]}
          />
        }
        showsVerticalScrollIndicator={false}
      >
        <TouchableOpacity
          onPress={() => roteador.back()}
          style={estilosAudit.botaoVoltar}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
        >
          <Feather name="arrow-left" size={22} color={corPrimaria} />
          <Text style={[estilosAudit.textoBotaoVoltar, { color: corPrimaria, fontSize: 15 * fontScale }]}>
            Voltar
          </Text>
        </TouchableOpacity>

        <View style={estilosAudit.cabecalho}>
          <Text
            style={[
              estilosAudit.titulo,
              { color: corPrimaria, fontSize: tokens.typography.fontSize.xl * fontScale },
            ]}
          >
            Histórico e Conferência
          </Text>
          <Text
            style={[
              estilosAudit.subtitulo,
              { color: theme.subtext, fontSize: tokens.typography.fontSize.sm * fontScale },
            ]}
          >
            Veja tudo o que foi feito no estoque e ajuste as quantidades das prateleiras quando precisar.
          </Text>
        </View>

        {!carregando && (
          <View
            style={[
              estilosAudit.cardSaude,
              {
                backgroundColor: '#EFF6FF',
                borderColor: '#1E3A8A40',
              },
            ]}
          >
            <View
              style={[
                estilosAudit.indicadorBox,
                {
                  borderColor:
                    saudeEstoque >= 95 ? corSecundaria : saudeEstoque >= 80 ? '#F59E0B' : theme.danger,
                },
              ]}
            >
              <Text
                style={[
                  estilosAudit.indicadorTexto,
                  {
                    color:
                      saudeEstoque >= 95 ? '#059669' : saudeEstoque >= 80 ? '#D97706' : theme.danger,
                  },
                ]}
              >
                {saudeEstoque}%
              </Text>
            </View>
            <View style={estilosAudit.textoSaudeContainer}>
              <Text style={[estilosAudit.tituloSaude, { color: corPrimaria, fontSize: 14.5 * fontScale }]}>
                Saúde da Despensa
              </Text>
              <Text style={[estilosAudit.subtituloSaude, { color: '#1E40AF', fontSize: 12 * fontScale }]}>
                {saudeEstoque >= 95
                  ? 'Tudo certinho! As prateleiras estão batendo com o aplicativo.'
                  : saudeEstoque >= 80
                    ? 'Tudo bem, com pequenos ajustes de contagem feitos.'
                    : 'Vale conferir as prateleiras para manter tudo em dia.'}
              </Text>
            </View>
          </View>
        )}

        <View style={estilosAudit.gradeAtalhos}>
          {[
            [
              {
                chave: 'conferir',
                titulo: 'Conferir',
                icone: 'check-square' as const,
                destaque: true,
                accessibilityLabel: 'Conferir quantidade na prateleira',
                onPress: () => {
                  setTermoBuscaLote('');
                  setModalBuscaLoteVisivel(true);
                },
              },
              {
                chave: '/audit-period',
                titulo: 'Por Período',
                icone: 'calendar' as const,
                destaque: false,
                accessibilityLabel: 'Filtrar por período',
                onPress: () => roteador.push('/audit-period' as any),
              },
            ],
            [
              {
                chave: '/audit-product',
                titulo: 'Por Produto',
                icone: 'package' as const,
                destaque: false,
                accessibilityLabel: 'Filtrar por produto',
                onPress: () => roteador.push('/audit-product' as any),
              },
              {
                chave: '/audit-user',
                titulo: 'Por Pessoa',
                icone: 'user-check' as const,
                destaque: false,
                accessibilityLabel: 'Filtrar por pessoa',
                onPress: () => roteador.push('/audit-user' as any),
              },
            ],
          ].map((linha, idxLinha) => (
            <View key={idxLinha} style={estilosAudit.linhaAtalhos}>
              {linha.map((atalho) => (
                <TouchableOpacity
                  key={atalho.chave}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={atalho.accessibilityLabel}
                  onPress={atalho.onPress}
                  style={[
                    estilosAudit.cardAtalho,
                    atalho.destaque && estilosAudit.cardAtalhoDestaque,
                    {
                      backgroundColor: atalho.destaque ? theme.primary : `${theme.primary}14`,
                      borderColor: atalho.destaque ? theme.primary : `${theme.primary}55`,
                    },
                  ]}
                >
                  <Feather
                    name={atalho.icone}
                    size={17}
                    color={atalho.destaque ? '#FFFFFF' : theme.primary}
                  />
                  <Text
                    style={[
                      estilosAudit.textoAtalho,
                      {
                        color: atalho.destaque ? '#FFFFFF' : theme.primary,
                        fontWeight: atalho.destaque ? '800' : '700',
                        fontSize: 12.5 * fontScale,
                      },
                    ]}
                  >
                    {atalho.titulo}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ))}
        </View>

        <View style={estilosAudit.tituloSecaoRow}>
          <Feather name="activity" size={18} color={corPrimaria} />
          <Text style={[estilosAudit.tituloSecao, { color: theme.text, fontSize: 15 * fontScale }]}>
            Linha do Tempo de Ações ({eventosLinhaTempo.length})
          </Text>
        </View>

        {carregando ? (
          <ActivityIndicator size="large" color={corPrimaria} style={{ marginTop: 20 }} />
        ) : eventosLinhaTempo.length === 0 ? (
          <View
            style={[
              estilosAudit.emptyBox,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Feather name="clock" size={32} color={corSecundaria} />
            <Text style={[estilosAudit.emptyTitle, { color: theme.text, fontSize: 14 * fontScale }]}>
              Nenhuma ação registrada ainda
            </Text>
            <Text style={[estilosAudit.emptySubtitle, { color: theme.subtext, fontSize: 12 * fontScale }]}>
              Entradas, saídas, movimentações e ajustes físicos aparecerão em ordem cronológica aqui.
            </Text>
          </View>
        ) : (
          <View>
            {eventosLinhaTempo.map((evento, idx) => {
              const ultimo = idx === eventosLinhaTempo.length - 1;
              return (
                <View key={evento.id} style={estilosAudit.timelineItemRow}>
                  {/* Trilho vertical da linha do tempo */}
                  <View style={estilosAudit.timelineRailCol}>
                    <View
                      style={[
                        estilosAudit.timelineNodeCircle,
                        {
                          backgroundColor: `${evento.cor}18`,
                          borderColor: evento.cor,
                        },
                      ]}
                    >
                      <Feather name={evento.icone} size={15} color={evento.cor} />
                    </View>
                    {!ultimo && (
                      <View
                        style={[
                          estilosAudit.timelineLine,
                          { backgroundColor: theme.border },
                        ]}
                      />
                    )}
                  </View>

                  {/* Card do evento */}
                  <View style={estilosAudit.timelineCardCol}>
                    <View
                      style={[
                        estilosAudit.cardTimeline,
                        {
                          backgroundColor: theme.surface,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      <View style={estilosAudit.linhaTopoLog}>
                        <View
                          style={[
                            estilosAudit.badgeTipoAcao,
                            { backgroundColor: `${evento.cor}16` },
                          ]}
                        >
                          <Text
                            style={[
                              estilosAudit.badgeTipoTexto,
                              { color: evento.cor, fontSize: 10.5 * fontScale },
                            ]}
                          >
                            {evento.categoriaAcao}
                          </Text>
                        </View>
                        <Text
                          style={[
                            estilosAudit.textoDataLog,
                            { color: theme.subtext, fontSize: 10.5 * fontScale },
                          ]}
                        >
                          {formatarDataHoraBr(evento.dataBruta)}
                        </Text>
                      </View>

                      <Text
                        style={[
                          estilosAudit.textoTituloEvento,
                          { color: theme.text, fontSize: 13.5 * fontScale },
                        ]}
                      >
                        {evento.titulo}
                      </Text>

                      <Text
                        style={[
                          estilosAudit.textoMetadadosLog,
                          { color: theme.subtext, fontSize: 11.5 * fontScale },
                        ]}
                      >
                        {evento.detalhes}
                      </Text>

                      {evento.justificativa ? (
                        <Text
                          style={{
                            color: theme.text,
                            fontSize: 11.5 * fontScale,
                            marginTop: 5,
                            fontStyle: 'italic',
                          }}
                        >
                          Obs.: {evento.justificativa}
                        </Text>
                      ) : null}

                      <View
                        style={[
                          estilosAudit.rodapeLog,
                          { borderTopColor: theme.border },
                        ]}
                      >
                        <Feather name="user" size={12} color={corPrimaria} />
                        <Text
                          style={[
                            estilosAudit.textoResponsavelLog,
                            { color: theme.subtext, fontSize: 11 * fontScale },
                          ]}
                          numberOfLines={1}
                        >
                          {evento.usuario}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Modal Selecionar Lote para Conferência Física */}
      <Modal
        visible={modalBuscaLoteVisivel}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setModalBuscaLoteVisivel(false)}
      >
        <View style={estilosAudit.modalOverlay}>
          <View
            style={[
              estilosAudit.modalCard,
              { borderColor: corPrimaria, borderWidth: 1.5, backgroundColor: theme.surface },
            ]}
          >
            <View style={estilosAudit.modalHeaderRow}>
              <Text style={[estilosAudit.modalTitulo, { color: corPrimaria, fontSize: 16 * fontScale }]}>
                Localizar Lote para Conferência
              </Text>
              <TouchableOpacity
                onPress={() => setModalBuscaLoteVisivel(false)}
                style={estilosAudit.botaoFecharModal}
                accessibilityRole="button"
                accessibilityLabel="Fechar busca de lote"
              >
                <Feather name="x" size={20} color={theme.subtext} />
              </TouchableOpacity>
            </View>

            <Text style={{ color: theme.subtext, fontSize: 12 * fontScale }}>
              Selecione o lote conferido na prateleira.
            </Text>

            <View
              style={[
                estilosAudit.inputBuscaModal,
                { backgroundColor: theme.background, borderColor: theme.border },
              ]}
            >
              <Feather name="search" size={16} color={theme.subtext} style={{ marginRight: 8 }} />
              <TextInput
                placeholder="Ex: Arroz, Armário A, 78910..."
                placeholderTextColor={theme.subtext}
                value={termoBuscaLote}
                onChangeText={setTermoBuscaLote}
                style={{ flex: 1, color: theme.text }}
              />
            </View>

            <ScrollView style={{ flexShrink: 1, maxHeight: 260 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {lotesFiltrados.map((lote) => (
                <TouchableOpacity
                  key={lote.id_lote_produto}
                  onPress={() => abrirModalAjuste(lote)}
                  style={[
                    estilosAudit.itemListaLote,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  <Text
                    style={[estilosAudit.textoLoteModal, { color: theme.text, fontSize: 13 * fontScale }]}
                    numberOfLines={1}
                  >
                    {lote.nome_produto}
                  </Text>
                  <View style={estilosAudit.linhaLoteModal}>
                    <Text style={{ color: theme.subtext, fontSize: 11.5 * fontScale }}>
                      Lote: {lote.numero_codigo_lote}
                    </Text>
                    <Text style={[estilosAudit.textoQtdModal, { color: corPrimaria, fontSize: 12 * fontScale }]}>
                      {lote.quantidade_atual_pacote} pct(s)
                    </Text>
                  </View>
                  <Text style={{ color: theme.subtext, fontSize: 11 * fontScale, marginTop: 2 }}>
                    {lote.local_descricao}
                  </Text>
                </TouchableOpacity>
              ))}
              {lotesFiltrados.length === 0 && (
                <Text style={{ textAlign: 'center', marginTop: 20, color: theme.subtext }}>
                  Nenhum lote ativo encontrado.
                </Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Modal Conferência e Ajuste Físico */}
      <Modal
        visible={modalAjusteVisivel}
        transparent={true}
        animationType="slide"
        onRequestClose={() => {
          if (modalValidacao.visivel) {
            fecharModalValidacao();
            return;
          }
          setModalAjusteVisivel(false);
        }}
      >
        <View style={estilosAudit.modalOverlay}>
          <View
            style={[
              estilosAudit.modalCard,
              { borderColor: corPrimaria, borderWidth: 1.5, backgroundColor: theme.surface },
            ]}
          >
            <View style={estilosAudit.modalHeaderRow}>
              <Text style={[estilosAudit.modalTitulo, { color: corPrimaria, fontSize: 16 * fontScale }]}>
                Ajustar Quantidade
              </Text>
              <TouchableOpacity
                onPress={() => {
                  fecharModalValidacao();
                  setModalAjusteVisivel(false);
                }}
                style={estilosAudit.botaoFecharModal}
                accessibilityRole="button"
                accessibilityLabel="Fechar ajuste físico"
              >
                <Feather name="x" size={20} color={theme.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View
                style={[
                  estilosAudit.boxInfoAtual,
                  { backgroundColor: '#EFF6FF', borderColor: '#1E3A8A30' },
                ]}
              >
                <Text style={{ fontWeight: '800', color: '#1E293B', fontSize: 14 * fontScale, textAlign: 'center' }}>
                  {loteSelecionado?.nome_produto}
                </Text>
                <Text style={{ color: '#475569', fontSize: 11.5 * fontScale, marginTop: 4, textAlign: 'center' }}>
                  Lote: {loteSelecionado?.numero_codigo_lote} | {loteSelecionado?.local_descricao}
                </Text>
                <Text style={{ fontWeight: '900', color: corPrimaria, fontSize: 17 * fontScale, marginTop: 8, textAlign: 'center' }}>
                  Sistema informa: {loteSelecionado?.quantidade_atual_pacote} pcts
                </Text>
              </View>

              <AppNumericInput
                rotulo="Quantidade encontrada na prateleira *"
                placeholder="0"
                min={0}
                value={quantidadeFisica}
                onChangeText={setQuantidadeFisica}
              />

              <AppInput
                rotulo="Justificativa da diferença *"
                placeholder="Ex: Embalagem danificada não registrada."
                value={justificativaAjuste}
                onChangeText={setJustificativaAjuste}
              />

              <View style={{ marginTop: 10 }}>
                {processandoAjuste ? (
                  <ActivityIndicator size="large" color={corPrimaria} />
                ) : (
                  <AppButton
                    title="Salvar Nova Quantidade"
                    variant="secondary"
                    onPress={confirmarAjusteFisico}
                  />
                )}
              </View>
            </ScrollView>
          </View>
          <ValidationAlertModal
            inlineOverlay={true}
            visible={modalValidacao.visivel}
            titulo={modalValidacao.titulo}
            subtitulo={modalValidacao.subtitulo}
            mensagem={modalValidacao.mensagem}
            erros={modalValidacao.erros}
            tipo={modalValidacao.tipo}
            onClose={fecharModalValidacao}
          />
        </View>
      </Modal>

      <ValidationAlertModal
        visible={modalValidacao.visivel && !modalAjusteVisivel}
        titulo={modalValidacao.titulo}
        subtitulo={modalValidacao.subtitulo}
        mensagem={modalValidacao.mensagem}
        erros={modalValidacao.erros}
        tipo={modalValidacao.tipo}
        onClose={fecharModalValidacao}
      />
    </SafeAreaView>
  );
}

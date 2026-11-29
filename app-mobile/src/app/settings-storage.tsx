// app-mobile/src/app/settings-storage.tsx
import React, { useState, useCallback, useMemo, useRef } from 'react';
import {
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../context/ThemeContext';
import { AppInput } from '../components/common/AppInput';
import { AppButton } from '../components/common/AppButton';
import { ValidationAlertModal } from '../components/common/ValidationAlertModal';
import { estilosSettingsStorage } from '../styles/settings-storage.styles';
import {
  ESTADO_MODAL_VALIDACAO_INICIAL,
  ErroValidacaoCampo,
  EstadoModalValidacao,
  criarEstadoErroValidacao,
} from '../utils/formValidation';
import {
  LocalArmazenamento,
  atualizarPrateleiraAws,
  cadastrarPrateleiraAws,
  carregarPrateleirasAws,
  excluirPrateleiraAws,
  mesmaPrateleira,
  sincronizarLotesDivergentesAws,
  validarDadosPrateleira,
} from '../services/storageLocations';
import { auth } from '../services/firebaseConfig';

interface FeedbackBannerState {
  tipo: 'sucesso' | 'erro' | 'aviso';
  titulo: string;
  mensagem: string;
}

export default function SettingsStorageScreen() {
  const roteador = useRouter();
  const { theme, tokens, fontScale, mode } = useAppTheme();
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const jaCarregouRef = useRef(false);

  const [locais, setLocais] = useState<LocalArmazenamento[]>([]);
  const [lotesParaSincronizar, setLotesParaSincronizar] = useState<any[]>([]);
  const [discrepanciasDetectadas, setDiscrepanciasDetectadas] = useState(0);
  const [carregando, setCarregando] = useState(true);
  const [recarregando, setRecarregando] = useState(false);
  const [sincronizandoAws, setSincronizandoAws] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<FeedbackBannerState | null>(null);

  // Filtros e Organização de Prateleiras
  const [filtroTipo, setFiltroTipo] = useState<'TODOS' | 'armário' | 'geladeira'>('TODOS');
  const [buscaTermo, setBuscaTermo] = useState('');

  // Formulário de nova prateleira (US06) — permite múltiplas prateleiras por armário/geladeira
  const [nomeLocal, setNomeLocal] = useState('');
  const [tipoLocal, setTipoLocal] = useState<'armário' | 'geladeira'>('armário');
  const [sublocais, setSublocais] = useState<string[]>(['']);
  const [ambiente, setAmbiente] = useState('Despensa Principal');
  const [erroFormulario, setErroFormulario] = useState<string | null>(null);
  const [salvandoNovo, setSalvandoNovo] = useState(false);

  // Modal de Edição de Prateleira
  const [localEditando, setLocalEditando] = useState<LocalArmazenamento | null>(null);
  const [editNomeLocal, setEditNomeLocal] = useState('');
  const [editTipoLocal, setEditTipoLocal] = useState<'armário' | 'geladeira'>('armário');
  const [editSublocal, setEditSublocal] = useState('');
  const [editAmbiente, setEditAmbiente] = useState('');
  const [erroEdicao, setErroEdicao] = useState<string | null>(null);
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);

  // Modal de Confirmação de Exclusão / Bloqueio por Ocupação
  const [alvoExclusao, setAlvoExclusao] = useState<LocalArmazenamento | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [modalValidacao, setModalValidacao] = useState<EstadoModalValidacao>(
    ESTADO_MODAL_VALIDACAO_INICIAL
  );

  const fecharModalValidacao = () => setModalValidacao(ESTADO_MODAL_VALIDACAO_INICIAL);

  const temaEscuro = mode === 'dark' || mode === 'high-contrast';

  const resumoOcupacao = useMemo(() => {
    const total = locais.length;
    const emUso = locais.filter(
      (l) => (l.quantidade_pacotes_alocados || 0) > 0 || (l.quantidade_lotes_ativos || 0) > 0
    ).length;
    return {
      total,
      emUso,
      livres: total - emUso,
    };
  }, [locais]);

  const locaisFiltrados = useMemo(() => {
    return locais.filter((l) => {
      if (filtroTipo !== 'TODOS' && l.tipo_local !== filtroTipo) {
        return false;
      }
      if (buscaTermo.trim()) {
        const termo = buscaTermo.trim().toLowerCase();
        return (
          l.local_descricao.toLowerCase().includes(termo) ||
          l.nome_local.toLowerCase().includes(termo) ||
          l.sublocal_compartimento.toLowerCase().includes(termo) ||
          (l.localizacao_ambiente || '').toLowerCase().includes(termo)
        );
      }
      return true;
    });
  }, [locais, filtroTipo, buscaTermo]);

  const locaisAgrupadosPorMovel = useMemo(() => {
    const grupos: Record<string, LocalArmazenamento[]> = {};
    locaisFiltrados.forEach((l) => {
      const chave = l.nome_local || 'Outros Compartimentos';
      if (!grupos[chave]) grupos[chave] = [];
      grupos[chave].push(l);
    });
    return grupos;
  }, [locaisFiltrados]);

  const carregarDados = useCallback(async (silencioso = false): Promise<LocalArmazenamento[] | null> => {
    try {
      if (!silencioso) setCarregando(true);
      const resultado = await carregarPrateleirasAws();
      setLocais(resultado.locais);
      setDiscrepanciasDetectadas(resultado.discrepanciasCorrigidas);

      const mapaIdsLocais = new Map<string, string>();
      resultado.locais.forEach((loc) => {
        mapaIdsLocais.set(loc.id_local_armazenamento.toLowerCase(), loc.local_descricao);
      });

      setLotesParaSincronizar(
        resultado.lotesNormalizados.filter((l: any) => {
          if ((Number(l?.quantidade_atual_pacote) || 0) <= 0) return false;
          const descEsperada = mapaIdsLocais.get(
            String(l?.id_local_armazenamento || '').toLowerCase()
          );
          if (!descEsperada || descEsperada !== l.local_descricao) return false;
          return (
            l.local_descricao_original !== l.local_descricao ||
            l.id_local_armazenamento_original !== l.id_local_armazenamento
          );
        })
      );
      return resultado.locais;
    } catch {
      setFeedbackBanner({
        tipo: 'erro',
        titulo: 'Falha ao carregar prateleiras',
        mensagem: 'Não foi possível carregar as prateleiras cadastradas na AWS. Puxe para atualizar.',
      });
      return null;
    } finally {
      setCarregando(false);
      setRecarregando(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      const timer = setTimeout(() => {
        const silencioso = jaCarregouRef.current;
        jaCarregouRef.current = true;
        void carregarDados(silencioso);
      }, 0);
      return () => clearTimeout(timer);
    }, [carregarDados])
  );

  const normalizarLotesDivergentesNaAws = async () => {
    if (lotesParaSincronizar.length === 0) {
      setFeedbackBanner({
        tipo: 'sucesso',
        titulo: 'Tudo Organizado',
        mensagem: 'Todas as prateleiras e pacotes ativos já estão organizados direitinho.',
      });
      return;
    }

    setSincronizandoAws(true);
    try {
      const usuario = auth.currentUser?.email || 'Administrador';
      const res = await sincronizarLotesDivergentesAws(lotesParaSincronizar, usuario);
      await carregarDados(true);
      setFeedbackBanner({
        tipo: res.sucesso ? 'sucesso' : 'aviso',
        titulo: res.sucesso ? 'Prateleiras Organizadas!' : 'Atualização Parcial',
        mensagem: res.mensagem,
      });
    } catch (err: any) {
      setFeedbackBanner({
        tipo: 'erro',
        titulo: 'Erro ao organizar lotes',
        mensagem: err?.message || 'Não foi possível atualizar os nomes nos lotes.',
      });
    } finally {
      setSincronizandoAws(false);
    }
  };

  const adicionarCampoPrateleira = () => {
    setErroFormulario(null);
    setSublocais((atual) => [...atual, '']);
  };

  const atualizarCampoPrateleira = (indice: number, valor: string) => {
    if (erroFormulario) setErroFormulario(null);
    setSublocais((atual) => atual.map((item, idx) => (idx === indice ? valor : item)));
  };

  const removerCampoPrateleira = (indice: number) => {
    setErroFormulario(null);
    setSublocais((atual) => (atual.length > 1 ? atual.filter((_, idx) => idx !== indice) : atual));
  };

  const preencherMovelParaNovaPrateleira = (movel: LocalArmazenamento) => {
    setErroFormulario(null);
    setTipoLocal(movel.tipo_local);
    setNomeLocal(movel.nome_local);
    setAmbiente(
      movel.localizacao_ambiente ||
        (movel.tipo_local === 'geladeira' ? 'Cozinha Institucional' : 'Despensa Principal')
    );
    setSublocais(['']);
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  };

  const salvarNovaPrateleira = async () => {
    setErroFormulario(null);
    const erros: ErroValidacaoCampo[] = [];
    const prateleirasValidas = sublocais.map((s) => s.trim()).filter(Boolean);

    if (!nomeLocal.trim()) {
      erros.push({
        campo: 'Nome do Armário ou Geladeira',
        detalhe: 'Informe o nome do armário ou geladeira.',
      });
    }

    if (prateleirasValidas.length === 0) {
      erros.push({
        campo: 'Prateleira ou Gaveta',
        detalhe: 'Informe pelo menos uma prateleira ou gaveta.',
      });
    }

    const descricoesNoFormulario: string[] = [];
    if (nomeLocal.trim() && prateleirasValidas.length > 0) {
      for (const itemSublocal of prateleirasValidas) {
        const validacao = validarDadosPrateleira({
          nome_local: nomeLocal,
          tipo_local: tipoLocal,
          sublocal_compartimento: itemSublocal,
          localizacao_ambiente: ambiente,
        });
        if (!validacao.valido) {
          erros.push({
            campo: `Prateleira "${itemSublocal}"`,
            detalhe: validacao.mensagem,
          });
          continue;
        }
        if (descricoesNoFormulario.some((d) => mesmaPrateleira(d, validacao.local_descricao))) {
          erros.push({
            campo: `Prateleira "${validacao.sublocal_compartimento}"`,
            detalhe: 'Foi informada mais de uma vez neste formulário.',
          });
          continue;
        }
        if (locais.some((l) => mesmaPrateleira(l.local_descricao, validacao.local_descricao))) {
          erros.push({
            campo: `Prateleira "${validacao.local_descricao}"`,
            detalhe: 'Já existe na lista de locais cadastrados.',
          });
          continue;
        }
        descricoesNoFormulario.push(validacao.local_descricao);
      }
    }

    if (erros.length > 0) {
      setModalValidacao(criarEstadoErroValidacao(erros));
      return;
    }

    setSalvandoNovo(true);
    try {
      let salvas = 0;
      let ultimoErro = '';

      for (const itemSublocal of prateleirasValidas) {
        const res = await cadastrarPrateleiraAws({
          nome_local: nomeLocal,
          tipo_local: tipoLocal,
          sublocal_compartimento: itemSublocal,
          localizacao_ambiente: ambiente,
        });
        if (res.sucesso) {
          salvas += 1;
        } else {
          ultimoErro = res.mensagem;
        }
      }

      if (salvas > 0) {
        await carregarDados(true);
      }

      if (salvas === prateleirasValidas.length) {
        const nomeSalvo = nomeLocal.trim();
        setNomeLocal('');
        setSublocais(['']);
        setFeedbackBanner({
          tipo: 'sucesso',
          titulo: 'Prateleiras Salvas!',
          mensagem:
            salvas === 1
              ? `Prateleira cadastrada em "${nomeSalvo}" na AWS com sucesso!`
              : `${salvas} prateleiras cadastradas em "${nomeSalvo}" com sucesso!`,
        });
      } else if (salvas > 0) {
        setFeedbackBanner({
          tipo: 'aviso',
          titulo: 'Cadastro Parcial',
          mensagem: `${salvas} prateleira(s) salva(s), mas houve erro em uma delas: ${ultimoErro}`,
        });
      } else {
        setErroFormulario(ultimoErro || 'Não foi possível salvar as prateleiras na AWS.');
      }
    } finally {
      setSalvandoNovo(false);
    }
  };

  const abrirModalEdicao = (loc: LocalArmazenamento) => {
    setErroEdicao(null);
    setLocalEditando(loc);
    setEditNomeLocal(loc.nome_local);
    setEditTipoLocal(loc.tipo_local);
    setEditSublocal(loc.sublocal_compartimento);
    setEditAmbiente(loc.localizacao_ambiente || '');
  };

  const salvarEdicaoPrateleira = async () => {
    if (!localEditando || salvandoEdicao) return;
    setErroEdicao(null);

    const erros: ErroValidacaoCampo[] = [];
    if (!editNomeLocal.trim()) {
      erros.push({
        campo: 'Nome do Armário ou Geladeira',
        detalhe: 'Informe o nome do armário ou geladeira.',
      });
    }
    if (!editSublocal.trim()) {
      erros.push({
        campo: 'Prateleira ou Gaveta',
        detalhe: 'Informe a prateleira ou gaveta.',
      });
    }

    let validacaoRes: ReturnType<typeof validarDadosPrateleira> | null = null;
    if (editNomeLocal.trim() && editSublocal.trim()) {
      validacaoRes = validarDadosPrateleira({
        nome_local: editNomeLocal,
        tipo_local: editTipoLocal,
        sublocal_compartimento: editSublocal,
        localizacao_ambiente: editAmbiente,
      });
      if (!validacaoRes.valido) {
        erros.push({
          campo: 'Dados da Prateleira',
          detalhe: validacaoRes.mensagem,
        });
      } else {
        const idsProprios = new Set(
          [localEditando.id_local_armazenamento, ...(localEditando.ids_aws_vinculados || [])].map(
            (id) => id.toLowerCase()
          )
        );
        const duplicada = locais.some(
          (l) =>
            !idsProprios.has(l.id_local_armazenamento.toLowerCase()) &&
            mesmaPrateleira(l.local_descricao, validacaoRes!.valido ? validacaoRes!.local_descricao : '')
        );
        if (duplicada) {
          erros.push({
            campo: 'Prateleira ou Gaveta',
            detalhe: `Já existe outra prateleira cadastrada como "${validacaoRes.local_descricao}".`,
          });
        }
      }
    }

    if (erros.length > 0 || !validacaoRes || !validacaoRes.valido) {
      if (erros.length > 0) {
        setModalValidacao(criarEstadoErroValidacao(erros));
      }
      return;
    }

    const validacao = validacaoRes;

    setSalvandoEdicao(true);
    try {
      const usuario = auth.currentUser?.email || 'Administrador';
      const res = await atualizarPrateleiraAws(
        localEditando,
        {
          nome_local: validacao.nome_local,
          tipo_local: validacao.tipo_local,
          sublocal_compartimento: validacao.sublocal_compartimento,
          localizacao_ambiente: validacao.localizacao_ambiente,
        },
        usuario
      );

      if (!res.sucesso) {
        setErroEdicao(res.mensagem);
        return;
      }

      setLocalEditando(null);
      await carregarDados(true);
      setFeedbackBanner({
        tipo: 'sucesso',
        titulo: 'Prateleira Atualizada!',
        mensagem: res.mensagem,
      });
    } catch (err: any) {
      setErroEdicao(err?.message || 'Não foi possível atualizar a prateleira.');
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const confirmarExclusaoDefinitiva = async () => {
    if (!alvoExclusao || excluindo) return;
    const localAlvo = alvoExclusao;
    setExcluindo(true);

    try {
      const res = await excluirPrateleiraAws(localAlvo);
      if (!res.sucesso) {
        setAlvoExclusao(null);
        setFeedbackBanner({
          tipo: 'erro',
          titulo: 'Não foi possível remover',
          mensagem: res.mensagem,
        });
        await carregarDados(true);
        return;
      }

      const idsAlvo = new Set(
        [localAlvo.id_local_armazenamento, ...(localAlvo.ids_aws_vinculados || [])].map((id) =>
          id.toLowerCase()
        )
      );

      setLocais((atuais) =>
        atuais.filter(
          (l) =>
            !idsAlvo.has(l.id_local_armazenamento.toLowerCase()) &&
            !mesmaPrateleira(l.local_descricao, localAlvo.local_descricao)
        )
      );
      setAlvoExclusao(null);

      const listaAtualizadaAws = await carregarDados(true);
      const aindaExisteNaAws =
        Array.isArray(listaAtualizadaAws) &&
        listaAtualizadaAws.some(
          (l) =>
            idsAlvo.has(l.id_local_armazenamento.toLowerCase()) ||
            mesmaPrateleira(l.local_descricao, localAlvo.local_descricao)
        );

      if (aindaExisteNaAws) {
        setFeedbackBanner({
          tipo: 'erro',
          titulo: 'Exclusão não confirmada',
          mensagem: `A prateleira "${localAlvo.local_descricao}" continuou listada na AWS após a exclusão. Tente novamente.`,
        });
      } else {
        setFeedbackBanner({
          tipo: 'sucesso',
          titulo: 'Prateleira Removida',
          mensagem: res.mensagem,
        });
      }
    } catch (err: any) {
      setAlvoExclusao(null);
      setFeedbackBanner({
        tipo: 'erro',
        titulo: 'Erro ao remover prateleira',
        mensagem: err?.message || 'Não foi possível concluir a exclusão na AWS.',
      });
    } finally {
      setExcluindo(false);
    }
  };

  const alvoEstaOcupado = Boolean(
    alvoExclusao &&
      ((alvoExclusao.quantidade_pacotes_alocados || 0) > 0 ||
        (alvoExclusao.quantidade_lotes_ativos || 0) > 0)
  );

  const coresBanner = (tipo: FeedbackBannerState['tipo']) => {
    if (temaEscuro) {
      return {
        fundo: theme.surface,
        borda: tipo === 'erro' ? theme.danger : tipo === 'aviso' ? theme.accent : theme.secondary,
        textoTitulo: tipo === 'erro' ? theme.danger : tipo === 'aviso' ? theme.accent : theme.secondary,
        textoCorpo: theme.text,
        icone: tipo === 'erro' ? 'alert-circle' : tipo === 'aviso' ? 'alert-triangle' : 'check-circle',
      };
    }
    if (tipo === 'erro') {
      return {
        fundo: '#FEF2F2',
        borda: '#EF4444',
        textoTitulo: '#B91C1C',
        textoCorpo: '#7F1D1D',
        icone: 'alert-circle',
      };
    }
    if (tipo === 'aviso') {
      return {
        fundo: '#FFFBEB',
        borda: '#F59E0B',
        textoTitulo: '#92400E',
        textoCorpo: '#78350F',
        icone: 'alert-triangle',
      };
    }
    return {
      fundo: '#ECFDF5',
      borda: '#10B981',
      textoTitulo: '#065F46',
      textoCorpo: '#047857',
      icone: 'check-circle',
    };
  };

  return (
    <SafeAreaView style={[estilosSettingsStorage.container, { backgroundColor: theme.background }]}>
      <ScrollView
        ref={scrollViewRef}
        contentContainerStyle={estilosSettingsStorage.rolagem}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={recarregando}
            onRefresh={() => {
              setRecarregando(true);
              void carregarDados(true);
            }}
            tintColor={theme.primary}
          />
        }
      >
        <TouchableOpacity
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Voltar para a tela anterior"
          onPress={() => roteador.back()}
          style={estilosSettingsStorage.botaoVoltar}
        >
          <Feather name="arrow-left" size={22} color={theme.primary} />
          <Text
            style={[
              estilosSettingsStorage.textoVoltar,
              { color: theme.primary, fontSize: 15 * fontScale },
            ]}
          >
            Voltar
          </Text>
        </TouchableOpacity>

        <View style={estilosSettingsStorage.cabecalho}>
          <Text
            style={[
              estilosSettingsStorage.titulo,
              { color: theme.primary, fontSize: tokens.typography.fontSize.xl * fontScale },
            ]}
          >
            Locais e Prateleiras
          </Text>
          <Text
            style={[
              estilosSettingsStorage.subtitulo,
              { color: theme.subtext, fontSize: tokens.typography.fontSize.sm * fontScale },
            ]}
          >
            Organize os armários, geladeiras, prateleiras e gavetas onde os alimentos ficam guardados.
          </Text>
        </View>

        {/* Banner de Feedback Inline (funciona em Web, Android e iOS) */}
        {feedbackBanner && (
          <View
            accessible={true}
            accessibilityRole="alert"
            style={[
              estilosSettingsStorage.bannerFeedback,
              {
                backgroundColor: coresBanner(feedbackBanner.tipo).fundo,
                borderColor: coresBanner(feedbackBanner.tipo).borda,
              },
            ]}
          >
            <Feather
              name={coresBanner(feedbackBanner.tipo).icone as any}
              size={20}
              color={coresBanner(feedbackBanner.tipo).textoTitulo}
              style={{ marginTop: 2 }}
            />
            <View style={estilosSettingsStorage.bannerFeedbackTextoBox}>
              <Text
                style={{
                  fontWeight: '800',
                  color: coresBanner(feedbackBanner.tipo).textoTitulo,
                  fontSize: 13 * fontScale,
                }}
              >
                {feedbackBanner.titulo}
              </Text>
              <Text
                style={{
                  color: coresBanner(feedbackBanner.tipo).textoCorpo,
                  fontSize: 12 * fontScale,
                  lineHeight: 18,
                  marginTop: 2,
                }}
              >
                {feedbackBanner.mensagem}
              </Text>
            </View>
            <TouchableOpacity
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Fechar aviso"
              onPress={() => setFeedbackBanner(null)}
              style={estilosSettingsStorage.bannerFeedbackFechar}
            >
              <Feather
                name="x"
                size={18}
                color={coresBanner(feedbackBanner.tipo).textoTitulo}
              />
            </TouchableOpacity>
          </View>
        )}

        {/* Resumo Rápido de Ocupação */}
        <View style={estilosSettingsStorage.gradeResumo}>
          {[
            { rotulo: 'Total', valor: resumoOcupacao.total, cor: theme.primary },
            { rotulo: 'Em uso', valor: resumoOcupacao.emUso, cor: theme.secondary },
            { rotulo: 'Livres', valor: resumoOcupacao.livres, cor: theme.subtext },
          ].map((stat) => (
            <View
              key={stat.rotulo}
              style={[
                estilosSettingsStorage.cardResumo,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <Text
                style={[
                  estilosSettingsStorage.valorResumo,
                  { color: stat.cor, fontSize: 18 * fontScale },
                ]}
              >
                {stat.valor}
              </Text>
              <Text
                style={[
                  estilosSettingsStorage.rotuloResumo,
                  { color: theme.subtext, fontSize: 11.5 * fontScale },
                ]}
              >
                {stat.rotulo}
              </Text>
            </View>
          ))}
        </View>

        {/* Card de Organização das Prateleiras */}
        <View
          style={[
            estilosSettingsStorage.cardOrganizacao,
            {
              backgroundColor: temaEscuro
                ? theme.surface
                : discrepanciasDetectadas > 0
                  ? '#FFFBEB'
                  : '#ECFDF5',
              borderColor: discrepanciasDetectadas > 0 ? '#F59E0B' : '#10B981',
            },
          ]}
        >
          <View style={estilosSettingsStorage.cabecalhoOrganizacao}>
            <Feather
              name={discrepanciasDetectadas > 0 ? 'alert-circle' : 'check-circle'}
              size={18}
              color={discrepanciasDetectadas > 0 ? '#D97706' : '#059669'}
              style={{ marginRight: 8 }}
            />
            <Text
              style={{
                fontWeight: '800',
                color: temaEscuro
                  ? theme.text
                  : discrepanciasDetectadas > 0
                    ? '#92400E'
                    : '#065F46',
                fontSize: 13 * fontScale,
                flex: 1,
              }}
            >
              {discrepanciasDetectadas > 0
                ? `Organização das Prateleiras: ${discrepanciasDetectadas} nome(s) ajustado(s)`
                : 'Prateleiras Organizadas: Tudo em Ordem'}
            </Text>
          </View>
          <Text
            style={{
              color: temaEscuro
                ? theme.subtext
                : discrepanciasDetectadas > 0
                  ? '#B45309'
                  : '#047857',
              fontSize: 11.5 * fontScale,
              lineHeight: 17,
            }}
          >
            {discrepanciasDetectadas > 0
              ? 'Alguns lotes ativos estavam com o nome ou identificador da prateleira desatualizado. Já deixamos tudo arrumado na lista!'
              : 'Todos os armários e geladeiras estão com os nomes certinhos e prontos para uso.'}
          </Text>

          {lotesParaSincronizar.length > 0 && (
            <TouchableOpacity
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Atualizar nomes em ${lotesParaSincronizar.length} lotes`}
              onPress={normalizarLotesDivergentesNaAws}
              disabled={sincronizandoAws}
              style={[estilosSettingsStorage.botaoSincronizar, { backgroundColor: '#D97706' }]}
            >
              {sincronizandoAws ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 12 * fontScale }}>
                  Atualizar Nomes nos Lotes ({lotesParaSincronizar.length})
                </Text>
              )}
            </TouchableOpacity>
          )}
        </View>

        {/* Formulário de Cadastro de Nova Prateleira */}
        <View
          style={[
            estilosSettingsStorage.cardFormulario,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text
            style={{
              fontWeight: '800',
              color: theme.text,
              fontSize: 15 * fontScale,
              marginBottom: 12,
            }}
          >
            Adicionar Nova Prateleira ou Gaveta
          </Text>

          <Text
            style={{
              fontWeight: '600',
              color: theme.text,
              fontSize: 12 * fontScale,
              marginBottom: 8,
            }}
          >
            Onde fica guardado? *
          </Text>
          <View style={estilosSettingsStorage.linhaTipos}>
            {(['armário', 'geladeira'] as const).map((tipo) => {
              const ativo = tipoLocal === tipo;
              return (
                <TouchableOpacity
                  key={tipo}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityState={{ selected: ativo }}
                  onPress={() => {
                    if (erroFormulario) setErroFormulario(null);
                    setTipoLocal(tipo);
                    setAmbiente(
                      tipo === 'geladeira' ? 'Cozinha Institucional' : 'Despensa Principal'
                    );
                  }}
                  style={[
                    estilosSettingsStorage.botaoTipo,
                    {
                      backgroundColor: ativo ? theme.primary : theme.background,
                      borderColor: ativo ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Feather
                    name={tipo === 'geladeira' ? 'thermometer' : 'archive'}
                    size={16}
                    color={ativo ? '#FFFFFF' : theme.text}
                  />
                  <Text
                    style={{
                      fontWeight: '700',
                      color: ativo ? '#FFFFFF' : theme.text,
                      fontSize: 13 * fontScale,
                      textTransform: 'capitalize',
                    }}
                  >
                    {tipo}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <AppInput
            rotulo="Nome do Armário ou Geladeira *"
            placeholder={tipoLocal === 'geladeira' ? 'Ex: Geladeira 2' : 'Ex: Armário C'}
            value={nomeLocal}
            onChangeText={(texto) => {
              if (erroFormulario) setErroFormulario(null);
              setNomeLocal(texto);
            }}
          />

          <View style={estilosSettingsStorage.cabecalhoSublocais}>
            <Text
              style={{
                flex: 1,
                fontWeight: '700',
                color: theme.text,
                fontSize: 13 * fontScale,
              }}
            >
              Identificação da Prateleira ou Gaveta *
            </Text>
            <TouchableOpacity
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Adicionar novo campo de prateleira"
              onPress={adicionarCampoPrateleira}
              style={[
                estilosSettingsStorage.botaoAdicionarCampo,
                { backgroundColor: theme.primary },
              ]}
            >
              <Feather name="plus" size={14} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 * fontScale }}>
                Nova prateleira
              </Text>
            </TouchableOpacity>
          </View>

          {sublocais.map((valorSublocal, idx) => (
            <View key={`sublocal-${idx}`} style={estilosSettingsStorage.linhaSublocal}>
              <View style={{ flex: 1 }}>
                <AppInput
                  rotulo={`Prateleira / Gaveta ${idx + 1}`}
                  placeholder={
                    idx === 0 ? 'Ex: Prateleira 1 ou Gaveta Superior' : `Ex: Prateleira ${idx + 1}`
                  }
                  value={valorSublocal}
                  onChangeText={(texto) => atualizarCampoPrateleira(idx, texto)}
                />
              </View>
              {sublocais.length > 1 && (
                <TouchableOpacity
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`Remover campo prateleira ${idx + 1}`}
                  onPress={() => removerCampoPrateleira(idx)}
                  style={[
                    estilosSettingsStorage.botaoRemoverCampo,
                    {
                      borderColor: theme.danger,
                      backgroundColor: theme.background,
                    },
                  ]}
                >
                  <Feather name="trash-2" size={16} color={theme.danger} />
                </TouchableOpacity>
              )}
            </View>
          ))}

          <AppInput
            rotulo="Ambiente Físico"
            placeholder="Ex: Despensa Principal / Cozinha"
            value={ambiente}
            onChangeText={(texto) => {
              if (erroFormulario) setErroFormulario(null);
              setAmbiente(texto);
            }}
          />

          {erroFormulario && (
            <View
              style={[
                estilosSettingsStorage.alertaFormulario,
                {
                  backgroundColor: temaEscuro ? theme.background : '#FEF2F2',
                  borderColor: theme.danger,
                },
              ]}
            >
              <Feather name="alert-circle" size={16} color={theme.danger} />
              <Text
                style={{
                  flex: 1,
                  color: theme.danger,
                  fontSize: 12 * fontScale,
                  fontWeight: '600',
                }}
              >
                {erroFormulario}
              </Text>
            </View>
          )}

          <AppButton
            title={salvandoNovo ? 'Salvando...' : 'Salvar Prateleira'}
            variant="secondary"
            loading={salvandoNovo}
            onPress={salvarNovaPrateleira}
          />
        </View>

        {/* Seção Organizada de Prateleiras Cadastradas */}
        <View style={estilosSettingsStorage.cabecalhoLista}>
          <Text style={{ fontWeight: '800', color: theme.text, fontSize: 16 * fontScale }}>
            Locais Cadastrados ({locaisFiltrados.length} de {locais.length})
          </Text>
          <Text style={{ color: theme.subtext, fontSize: 12 * fontScale, marginTop: 2 }}>
            Separados por armário e geladeira para facilitar o gerenciamento.
          </Text>
        </View>

        {/* Abas de Filtro por Equipamento */}
        <View style={estilosSettingsStorage.linhaFiltros}>
          {[
            { chave: 'TODOS', rotulo: `Todos (${locais.length})`, icon: 'layers' },
            {
              chave: 'armário',
              rotulo: `Armários (${locais.filter((l) => l.tipo_local === 'armário').length})`,
              icon: 'archive',
            },
            {
              chave: 'geladeira',
              rotulo: `Geladeiras (${locais.filter((l) => l.tipo_local === 'geladeira').length})`,
              icon: 'thermometer',
            },
          ].map((aba) => {
            const ativo = filtroTipo === aba.chave;
            return (
              <TouchableOpacity
                key={aba.chave}
                accessible={true}
                accessibilityRole="button"
                accessibilityState={{ selected: ativo }}
                onPress={() => setFiltroTipo(aba.chave as 'TODOS' | 'armário' | 'geladeira')}
                style={[
                  estilosSettingsStorage.abaFiltro,
                  {
                    backgroundColor: ativo ? theme.primary : theme.surface,
                    borderColor: ativo ? theme.primary : theme.border,
                  },
                ]}
              >
                <Feather
                  name={aba.icon as any}
                  size={13}
                  color={ativo ? '#FFFFFF' : theme.subtext}
                  style={{ marginRight: 4 }}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    fontSize: 11 * fontScale,
                    fontWeight: ativo ? '700' : '500',
                    color: ativo ? '#FFFFFF' : theme.text,
                  }}
                >
                  {aba.rotulo}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Campo de Busca Rápida de Locais */}
        <View
          style={[
            estilosSettingsStorage.caixaBusca,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Feather name="search" size={16} color={theme.subtext} style={{ marginRight: 8 }} />
          <TextInput
            style={[
              estilosSettingsStorage.campoBusca,
              { fontSize: 13 * fontScale, color: theme.text },
            ]}
            placeholder="Buscar por armário, geladeira ou prateleira..."
            placeholderTextColor={theme.subtext}
            value={buscaTermo}
            onChangeText={setBuscaTermo}
          />
          {buscaTermo.length > 0 && (
            <TouchableOpacity
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Limpar busca"
              onPress={() => setBuscaTermo('')}
              style={estilosSettingsStorage.botaoLimparBusca}
            >
              <Feather name="x" size={16} color={theme.subtext} />
            </TouchableOpacity>
          )}
        </View>

        {carregando ? (
          <ActivityIndicator size="large" color={theme.primary} style={{ marginTop: 20 }} />
        ) : Object.keys(locaisAgrupadosPorMovel).length === 0 ? (
          <View
            style={[
              estilosSettingsStorage.estadoVazio,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Feather name="inbox" size={32} color={theme.subtext} style={{ marginBottom: 8 }} />
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 14 * fontScale }}>
              Nenhum compartimento encontrado
            </Text>
            <Text
              style={{
                color: theme.subtext,
                fontSize: 12 * fontScale,
                marginTop: 4,
                textAlign: 'center',
              }}
            >
              {locais.length === 0
                ? 'Cadastre um armário ou geladeira no formulário acima para começar.'
                : 'Tente ajustar os termos de busca ou o filtro por tipo de equipamento.'}
            </Text>
          </View>
        ) : (
          <View style={estilosSettingsStorage.listaGrupos}>
            {Object.entries(locaisAgrupadosPorMovel).map(([nomeMovel, listaCompartimentos]) => {
              const primeiroComp = listaCompartimentos[0];
              const ehGeladeira = primeiroComp?.tipo_local === 'geladeira';
              const ambienteMovel = primeiroComp?.localizacao_ambiente || 'Despensa';
              const totalPacotesNoMovel = listaCompartimentos.reduce(
                (acc, cur) => acc + (cur.quantidade_pacotes_alocados || 0),
                0
              );

              return (
                <View
                  key={nomeMovel}
                  style={[
                    estilosSettingsStorage.cardMovel,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  {/* Cabeçalho do Equipamento */}
                  <View
                    style={[
                      estilosSettingsStorage.cabecalhoMovel,
                      { borderBottomColor: theme.border },
                    ]}
                  >
                    <View style={estilosSettingsStorage.infoMovel}>
                      <View
                        style={[
                          estilosSettingsStorage.iconeMovel,
                          {
                            backgroundColor: temaEscuro
                              ? theme.background
                              : ehGeladeira
                                ? '#E0F2FE'
                                : '#ECFDF5',
                          },
                        ]}
                      >
                        <Feather
                          name={ehGeladeira ? 'thermometer' : 'archive'}
                          size={18}
                          color={ehGeladeira ? '#0284C7' : '#059669'}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          style={{
                            fontWeight: '800',
                            color: theme.text,
                            fontSize: 14 * fontScale,
                          }}
                        >
                          {nomeMovel}
                        </Text>
                        <Text style={{ color: theme.subtext, fontSize: 11 * fontScale }}>
                          {ambienteMovel} • {listaCompartimentos.length} compartimento(s)
                        </Text>
                      </View>
                    </View>

                    <View style={estilosSettingsStorage.acoesCabecalhoMovel}>
                      <View
                        style={[
                          estilosSettingsStorage.badgePacotesMovel,
                          {
                            backgroundColor:
                              totalPacotesNoMovel > 0 ? `${theme.primary}18` : theme.background,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 10.5 * fontScale,
                            fontWeight: '700',
                            color: totalPacotesNoMovel > 0 ? theme.primary : theme.subtext,
                          }}
                        >
                          {totalPacotesNoMovel} pcts
                        </Text>
                      </View>

                      {primeiroComp && (
                        <TouchableOpacity
                          accessible={true}
                          accessibilityRole="button"
                          accessibilityLabel={`Adicionar nova prateleira em ${nomeMovel}`}
                          onPress={() => preencherMovelParaNovaPrateleira(primeiroComp)}
                          style={[
                            estilosSettingsStorage.botaoAtalhoPrateleira,
                            {
                              borderColor: theme.primary,
                              backgroundColor: theme.background,
                            },
                          ]}
                        >
                          <Feather name="plus" size={12} color={theme.primary} />
                          <Text
                            style={{
                              fontSize: 10.5 * fontScale,
                              fontWeight: '700',
                              color: theme.primary,
                            }}
                          >
                            Prateleira
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>

                  {/* Lista de Compartimentos deste Equipamento */}
                  <View style={estilosSettingsStorage.listaCompartimentos}>
                    {listaCompartimentos.map((loc) => {
                      const ocupado =
                        (loc.quantidade_pacotes_alocados || 0) > 0 ||
                        (loc.quantidade_lotes_ativos || 0) > 0;
                      return (
                        <View
                          key={loc.id_local_armazenamento}
                          style={[
                            estilosSettingsStorage.linhaCompartimento,
                            {
                              backgroundColor: theme.background,
                              borderColor: ocupado ? theme.primary : theme.border,
                            },
                          ]}
                        >
                          <View style={estilosSettingsStorage.infoCompartimento}>
                            <Text
                              style={{
                                fontWeight: '700',
                                color: theme.text,
                                fontSize: 13 * fontScale,
                              }}
                            >
                              {loc.sublocal_compartimento || loc.local_descricao}
                            </Text>
                            <Text
                              style={{
                                color: ocupado ? theme.primary : theme.subtext,
                                fontWeight: ocupado ? '700' : '500',
                                fontSize: 11 * fontScale,
                                marginTop: 2,
                              }}
                            >
                              {ocupado
                                ? `${loc.quantidade_lotes_ativos} lote(s) • ${loc.quantidade_pacotes_alocados} pacotes`
                                : 'Livre (0 pacotes)'}
                            </Text>
                          </View>

                          <View style={estilosSettingsStorage.acoesCompartimento}>
                            <TouchableOpacity
                              accessible={true}
                              accessibilityRole="button"
                              accessibilityLabel={`Editar prateleira ${loc.local_descricao}`}
                              onPress={() => abrirModalEdicao(loc)}
                              style={[
                                estilosSettingsStorage.botaoAcaoItem,
                                {
                                  borderColor: theme.border,
                                  backgroundColor: theme.surface,
                                },
                              ]}
                            >
                              <Feather name="edit-2" size={16} color={theme.primary} />
                            </TouchableOpacity>

                            <TouchableOpacity
                              accessible={true}
                              accessibilityRole="button"
                              accessibilityLabel={
                                ocupado
                                  ? `Prateleira ${loc.local_descricao} em uso`
                                  : `Excluir prateleira ${loc.local_descricao}`
                              }
                              onPress={() => setAlvoExclusao(loc)}
                              style={[
                                estilosSettingsStorage.botaoAcaoItem,
                                {
                                  borderColor: ocupado ? theme.border : theme.danger,
                                  backgroundColor: ocupado
                                    ? theme.surface
                                    : temaEscuro
                                      ? theme.surface
                                      : '#FEF2F2',
                                },
                              ]}
                            >
                              <Feather
                                name={ocupado ? 'lock' : 'trash-2'}
                                size={16}
                                color={ocupado ? theme.subtext : theme.danger}
                              />
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* MODAL 1: EDITAR PRATELEIRA */}
      <Modal
        visible={Boolean(localEditando)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (modalValidacao.visivel) {
            fecharModalValidacao();
            return;
          }
          if (!salvandoEdicao) setLocalEditando(null);
        }}
      >
        <View style={estilosSettingsStorage.modalOverlay}>
          <View
            style={[
              estilosSettingsStorage.modalCard,
              { backgroundColor: theme.surface, borderColor: theme.primary },
            ]}
          >
            <View style={estilosSettingsStorage.modalCabecalho}>
              <Text
                style={{
                  flex: 1,
                  fontSize: 16 * fontScale,
                  fontWeight: '800',
                  color: theme.primary,
                }}
              >
                Editar Prateleira
              </Text>
              <TouchableOpacity
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Fechar edição"
                disabled={salvandoEdicao}
                onPress={() => {
                  fecharModalValidacao();
                  setLocalEditando(null);
                }}
                style={estilosSettingsStorage.modalBotaoFechar}
              >
                <Feather name="x" size={20} color={theme.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {localEditando && (localEditando.quantidade_pacotes_alocados || 0) > 0 && (
                <View
                  style={[
                    estilosSettingsStorage.alertaFormulario,
                    {
                      backgroundColor: theme.background,
                      borderColor: theme.primary,
                    },
                  ]}
                >
                  <Feather name="info" size={16} color={theme.primary} />
                  <Text
                    style={{
                      flex: 1,
                      color: theme.text,
                      fontSize: 11.5 * fontScale,
                      lineHeight: 16,
                    }}
                  >
                    Esta prateleira possui {localEditando.quantidade_lotes_ativos} lote(s) ativo(s).
                    Ao renomear, os lotes vinculados serão atualizados automaticamente.
                  </Text>
                </View>
              )}

              <Text
                style={{
                  fontWeight: '600',
                  color: theme.text,
                  fontSize: 12 * fontScale,
                  marginBottom: 8,
                }}
              >
                Tipo de Equipamento *
              </Text>
              <View style={estilosSettingsStorage.linhaTipos}>
                {(['armário', 'geladeira'] as const).map((tipo) => {
                  const ativo = editTipoLocal === tipo;
                  return (
                    <TouchableOpacity
                      key={tipo}
                      accessible={true}
                      accessibilityRole="button"
                      accessibilityState={{ selected: ativo }}
                      onPress={() => {
                        setErroEdicao(null);
                        setEditTipoLocal(tipo);
                      }}
                      style={[
                        estilosSettingsStorage.botaoTipo,
                        {
                          backgroundColor: ativo ? theme.primary : theme.background,
                          borderColor: ativo ? theme.primary : theme.border,
                        },
                      ]}
                    >
                      <Feather
                        name={tipo === 'geladeira' ? 'thermometer' : 'archive'}
                        size={16}
                        color={ativo ? '#FFFFFF' : theme.text}
                      />
                      <Text
                        style={{
                          fontWeight: '700',
                          color: ativo ? '#FFFFFF' : theme.text,
                          fontSize: 13 * fontScale,
                          textTransform: 'capitalize',
                        }}
                      >
                        {tipo}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <AppInput
                rotulo="Nome do Armário ou Geladeira *"
                placeholder="Ex: Armário A"
                value={editNomeLocal}
                onChangeText={(texto) => {
                  if (erroEdicao) setErroEdicao(null);
                  setEditNomeLocal(texto);
                }}
              />

              <AppInput
                rotulo="Prateleira ou Gaveta *"
                placeholder="Ex: Prateleira 1"
                value={editSublocal}
                onChangeText={(texto) => {
                  if (erroEdicao) setErroEdicao(null);
                  setEditSublocal(texto);
                }}
              />

              <AppInput
                rotulo="Ambiente Físico"
                placeholder="Ex: Despensa Principal"
                value={editAmbiente}
                onChangeText={(texto) => {
                  if (erroEdicao) setErroEdicao(null);
                  setEditAmbiente(texto);
                }}
              />

              {erroEdicao && (
                <View
                  style={[
                    estilosSettingsStorage.alertaFormulario,
                    {
                      backgroundColor: temaEscuro ? theme.background : '#FEF2F2',
                      borderColor: theme.danger,
                    },
                  ]}
                >
                  <Feather name="alert-circle" size={16} color={theme.danger} />
                  <Text
                    style={{
                      flex: 1,
                      color: theme.danger,
                      fontSize: 12 * fontScale,
                      fontWeight: '600',
                    }}
                  >
                    {erroEdicao}
                  </Text>
                </View>
              )}

              <AppButton
                title={salvandoEdicao ? 'Salvando...' : 'Salvar Alterações'}
                variant="primary"
                loading={salvandoEdicao}
                onPress={salvarEdicaoPrateleira}
              />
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

      {/* MODAL 2: CONFIRMAÇÃO DE EXCLUSÃO OU AVISO DE OCUPAÇÃO */}
      <Modal
        visible={Boolean(alvoExclusao)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!excluindo) setAlvoExclusao(null);
        }}
      >
        <View style={estilosSettingsStorage.modalOverlay}>
          <View
            style={[
              estilosSettingsStorage.modalCard,
              {
                backgroundColor: theme.surface,
                borderColor: alvoEstaOcupado ? theme.accent : theme.danger,
              },
            ]}
          >
            <View
              style={[
                estilosSettingsStorage.modalIconeCentro,
                {
                  backgroundColor: temaEscuro
                    ? theme.background
                    : alvoEstaOcupado
                      ? '#FEF3C7'
                      : '#FEF2F2',
                },
              ]}
            >
              <Feather
                name={alvoEstaOcupado ? 'lock' : 'trash-2'}
                size={24}
                color={alvoEstaOcupado ? '#D97706' : theme.danger}
              />
            </View>

            <Text
              style={{
                fontWeight: '800',
                color: alvoEstaOcupado ? (temaEscuro ? theme.accent : '#92400E') : theme.danger,
                fontSize: 16 * fontScale,
                textAlign: 'center',
                marginBottom: 8,
              }}
            >
              {alvoEstaOcupado ? 'Prateleira em Uso' : 'Remover Prateleira'}
            </Text>

            <Text
              style={{
                color: theme.text,
                fontSize: 13 * fontScale,
                textAlign: 'center',
                lineHeight: 19,
                marginBottom: 14,
              }}
            >
              {alvoEstaOcupado
                ? `A prateleira "${alvoExclusao?.local_descricao}" ainda tem ${alvoExclusao?.quantidade_lotes_ativos || 0} lote(s) guardado(s) (${alvoExclusao?.quantidade_pacotes_alocados || 0} pacotes).\n\nMude os pacotes de lugar em "Movimentação Interna" antes de remover esta prateleira.`
                : `Quer mesmo remover "${alvoExclusao?.local_descricao}" da lista de locais?`}
            </Text>

            {alvoEstaOcupado ? (
              <View style={estilosSettingsStorage.modalBotoesLinha}>
                <TouchableOpacity
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel="Fechar aviso"
                  onPress={() => setAlvoExclusao(null)}
                  style={[
                    estilosSettingsStorage.modalBotaoSecundario,
                    { borderColor: theme.border, backgroundColor: theme.background },
                  ]}
                >
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 * fontScale }}>
                    Fechar
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel="Ir para Movimentação Interna"
                  onPress={() => {
                    setAlvoExclusao(null);
                    roteador.push('/stock-move' as any);
                  }}
                  style={[
                    estilosSettingsStorage.modalBotaoPrimario,
                    { backgroundColor: theme.primary },
                  ]}
                >
                  <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13 * fontScale }}>
                    Movimentar Itens
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={estilosSettingsStorage.modalBotoesLinha}>
                <TouchableOpacity
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel="Cancelar exclusão"
                  disabled={excluindo}
                  onPress={() => setAlvoExclusao(null)}
                  style={[
                    estilosSettingsStorage.modalBotaoSecundario,
                    {
                      borderColor: theme.border,
                      backgroundColor: theme.background,
                      opacity: excluindo ? 0.5 : 1,
                    },
                  ]}
                >
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 * fontScale }}>
                    Cancelar
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`Confirmar remoção de ${alvoExclusao?.local_descricao || 'prateleira'}`}
                  disabled={excluindo}
                  onPress={confirmarExclusaoDefinitiva}
                  style={[
                    estilosSettingsStorage.modalBotaoPrimario,
                    { backgroundColor: theme.danger, opacity: excluindo ? 0.8 : 1 },
                  ]}
                >
                  {excluindo ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 13 * fontScale }}>
                      Remover
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <ValidationAlertModal
        visible={modalValidacao.visivel && !localEditando}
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

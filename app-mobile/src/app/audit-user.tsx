// src/app/audit-user.tsx
import React, { useState, useEffect, useMemo } from 'react';
import { Text, View, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../context/ThemeContext';
import { requisicaoApi } from '../services/api';
import { estilosAuditUser } from '../styles/audit-user.styles';

const formatarDataHoraBr = (dataIso?: string): string => {
  if (!dataIso) return 'Sem registro';
  const limpa = String(dataIso).trim();
  if (!limpa) return 'Sem registro';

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

export default function AuditUserScreen() {
  const roteador = useRouter();
  const { theme, tokens, fontScale } = useAppTheme();
  const [movimentacoes, setMovimentacoes] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    requisicaoApi('/api/estoque', {
      metodo: 'POST',
      dados: { modulo: 'estoque', acao: 'consultar_movimentacoes' },
    })
      .then((resp: any) => {
        if (resp?.sucesso && Array.isArray(resp.movimentacoes)) {
          setMovimentacoes(resp.movimentacoes);
        }
      })
      .catch(() => {})
      .finally(() => setCarregando(false));
  }, []);

  const porOperador = useMemo(() => {
    const mapa = new Map<string, { usuario: string; totalOperacoes: number; ultimaData: string; itens: any[] }>();
    movimentacoes.forEach((m) => {
      const usr = String(m.id_usuario_responsavel || m.responsavel || 'Operador');
      const dataStr = String(m.data_hora_movimentacao || m.data || '');
      if (!mapa.has(usr)) {
        mapa.set(usr, { usuario: usr, totalOperacoes: 0, ultimaData: dataStr, itens: [] });
      }
      const item = mapa.get(usr)!;
      item.totalOperacoes += 1;
      if (dataStr > item.ultimaData) item.ultimaData = dataStr;
      item.itens.push(m);
    });
    return Array.from(mapa.values()).sort((a, b) => b.totalOperacoes - a.totalOperacoes);
  }, [movimentacoes]);

  return (
    <SafeAreaView style={[estilosAuditUser.container, { backgroundColor: theme.background }]}>
      <ScrollView contentContainerStyle={estilosAuditUser.rolagem} showsVerticalScrollIndicator={false}>
        <TouchableOpacity
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
          onPress={() => roteador.back()}
          style={estilosAuditUser.botaoVoltar}
        >
          <Feather name="arrow-left" size={22} color={theme.primary} />
          <Text
            style={[
              estilosAuditUser.textoBotaoVoltar,
              {
                color: theme.primary,
                fontSize: 15 * fontScale,
                lineHeight: Math.round(15 * fontScale * 1.3),
              },
            ]}
          >
            Voltar
          </Text>
        </TouchableOpacity>

        <View style={estilosAuditUser.cabecalho}>
          <Text
            style={[
              estilosAuditUser.titulo,
              {
                color: theme.primary,
                fontSize: tokens.typography.fontSize.xl * fontScale,
                lineHeight: Math.round(tokens.typography.fontSize.xl * fontScale * 1.25),
              },
            ]}
          >
            Histórico por Pessoa
          </Text>
          <Text
            style={[
              estilosAuditUser.subtitulo,
              {
                color: theme.subtext,
                fontSize: tokens.typography.fontSize.sm * fontScale,
                lineHeight: Math.round(tokens.typography.fontSize.sm * fontScale * 1.4),
              },
            ]}
          >
            Veja quem registrou as entradas, saídas e mudanças de prateleira na despensa.
          </Text>
        </View>

        {carregando ? (
          <ActivityIndicator size="large" color={theme.primary} style={estilosAuditUser.loading} />
        ) : porOperador.length === 0 ? (
          <View
            style={[
              estilosAuditUser.emptyBox,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Feather name="users" size={28} color={theme.subtext} />
            <Text
              style={[
                estilosAuditUser.emptyTexto,
                {
                  color: theme.subtext,
                  fontSize: 13.5 * fontScale,
                  lineHeight: Math.round(13.5 * fontScale * 1.4),
                },
              ]}
            >
              Nenhuma atividade registrada no histórico ainda.
            </Text>
          </View>
        ) : (
          <View style={estilosAuditUser.listaUsuarios}>
            {porOperador.map((op) => (
              <View
                key={op.usuario}
                style={[
                  estilosAuditUser.cardUsuario,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                ]}
              >
                <View style={estilosAuditUser.linhaUsuario}>
                  <View style={[estilosAuditUser.iconeUsuarioBox, { backgroundColor: `${theme.primary}14` }]}>
                    <Feather name="user-check" size={18} color={theme.primary} />
                  </View>
                  <View style={estilosAuditUser.nomeUsuarioWrapper}>
                    <Text
                      style={[
                        estilosAuditUser.nomeUsuario,
                        {
                          color: theme.text,
                          fontSize: 14 * fontScale,
                          lineHeight: Math.round(14 * fontScale * 1.35),
                        },
                      ]}
                    >
                      {op.usuario}
                    </Text>
                  </View>
                </View>

                <View style={estilosAuditUser.linhaMovimentacoes}>
                  <View style={[estilosAuditUser.badgeMovimentacoes, { backgroundColor: `${theme.secondary}18` }]}>
                    <Feather name="activity" size={14} color={theme.secondary} />
                    <Text
                      style={[
                        estilosAuditUser.textoMovimentacoes,
                        {
                          color: theme.secondary,
                          fontSize: 12.5 * fontScale,
                          lineHeight: Math.round(12.5 * fontScale * 1.3),
                        },
                      ]}
                    >
                      {op.totalOperacoes} {op.totalOperacoes === 1 ? 'movimentação' : 'movimentações'}
                    </Text>
                  </View>
                </View>

                <View style={[estilosAuditUser.linhaAtividade, { borderTopColor: theme.border }]}>
                  <Feather name="clock" size={13} color={theme.subtext} />
                  <Text
                    style={[
                      estilosAuditUser.textoUltimaAtividade,
                      {
                        color: theme.subtext,
                        fontSize: 11.5 * fontScale,
                        lineHeight: Math.round(11.5 * fontScale * 1.35),
                      },
                    ]}
                  >
                    Última atividade: {formatarDataHoraBr(op.ultimaData)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

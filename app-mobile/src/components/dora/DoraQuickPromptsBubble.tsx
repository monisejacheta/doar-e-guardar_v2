import React from 'react';
import { Pressable, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../../context/ThemeContext';
import { estilosDora } from '../../styles/dora.styles';
import { CoresChatDora, PERGUNTAS_RAPIDAS_PADRAO } from './types';

interface DoraQuickPromptsBubbleProps {
  aberto: boolean;
  desabilitado: boolean;
  sugestoesContextuais: string[];
  coresChat: CoresChatDora;
  onAlternar: (proximoEstado: boolean) => void;
  onSelecionarPergunta: (texto: string) => void;
}

export function DoraQuickPromptsBubble({
  aberto,
  desabilitado,
  sugestoesContextuais,
  coresChat,
  onAlternar,
  onSelecionarPergunta,
}: DoraQuickPromptsBubbleProps) {
  const { theme, fontScale } = useAppTheme();
  const contextuais = sugestoesContextuais.slice(0, 3);

  return (
    <>
      {aberto && (
        <Pressable
          style={estilosDora.backdropPopover}
          onPress={() => onAlternar(false)}
          accessibilityLabel="Fechar perguntas rápidas"
        />
      )}

      <View style={estilosDora.balaoFlutuanteWrapper} pointerEvents="box-none">
        {aberto && (
          <View
            style={[
              estilosDora.popoverPerguntas,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <View
              style={[
                estilosDora.popoverCabecalho,
                { borderBottomColor: theme.border },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Feather name="zap" size={14} color={coresChat.fabTexto} />
                <Text
                  style={{
                    color: coresChat.tituloBloco,
                    fontWeight: '800',
                    fontSize: 12.5 * fontScale,
                  }}
                >
                  Perguntas rápidas
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => onAlternar(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel="Fechar balão de perguntas rápidas"
              >
                <Feather name="x" size={16} color={theme.subtext} />
              </TouchableOpacity>
            </View>

            <ScrollView
              style={estilosDora.popoverLista}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {contextuais.length > 0 && (
                <View style={{ marginBottom: 8 }}>
                  <Text
                    style={{
                      color: theme.subtext,
                      fontWeight: '700',
                      fontSize: 10.5 * fontScale,
                      textTransform: 'uppercase',
                      letterSpacing: 0.4,
                      marginBottom: 4,
                    }}
                  >
                    Sugeridas agora
                  </Text>
                  {contextuais.map((sug) => (
                    <TouchableOpacity
                      key={sug}
                      disabled={desabilitado}
                      onPress={() => {
                        onAlternar(false);
                        onSelecionarPergunta(sug);
                      }}
                      style={[
                        estilosDora.popoverItem,
                        {
                          backgroundColor: theme.background,
                          borderColor: theme.border,
                        },
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={`Perguntar: ${sug}`}
                    >
                      <Feather
                        name="corner-down-right"
                        size={14}
                        color={coresChat.subtituloBloco}
                      />
                      <Text
                        style={{
                          flex: 1,
                          color: theme.text,
                          fontWeight: '600',
                          fontSize: 12 * fontScale,
                        }}
                      >
                        {sug}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              <Text
                style={{
                  color: theme.subtext,
                  fontWeight: '700',
                  fontSize: 10.5 * fontScale,
                  textTransform: 'uppercase',
                  letterSpacing: 0.4,
                  marginBottom: 4,
                }}
              >
                Atalhos frequentes
              </Text>
              {PERGUNTAS_RAPIDAS_PADRAO.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  disabled={desabilitado}
                  onPress={() => {
                    onAlternar(false);
                    onSelecionarPergunta(item.pergunta);
                  }}
                  style={[
                    estilosDora.popoverItem,
                    {
                      backgroundColor: theme.background,
                      borderColor: theme.border,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={item.rotulo}
                >
                  <Feather name={item.icone as any} size={14} color={coresChat.fabTexto} />
                  <Text
                    style={{
                      flex: 1,
                      color: theme.text,
                      fontWeight: '600',
                      fontSize: 12 * fontScale,
                    }}
                  >
                    {item.rotulo}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        <TouchableOpacity
          onPress={() => onAlternar(!aberto)}
          disabled={desabilitado}
          activeOpacity={0.85}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={[
            estilosDora.balaoDiscretoBotao,
            {
              backgroundColor: coresChat.fabBg,
              borderColor: aberto ? coresChat.fabTexto : coresChat.fabBorda,
              opacity: desabilitado ? 0.55 : 0.96,
            },
          ]}
          accessibilityRole="button"
          accessibilityState={{ expanded: aberto }}
          accessibilityLabel="Abrir perguntas rápidas da Dora"
        >
          <Feather
            name={aberto ? 'chevron-down' : 'zap'}
            size={14}
            color={coresChat.fabTexto}
          />
          <Text
            style={{
              color: coresChat.fabTexto,
              fontWeight: '700',
              fontSize: 11.5 * fontScale,
            }}
          >
            Sugestões
          </Text>
          {!aberto && contextuais.length > 0 && (
            <View
              style={[
                estilosDora.pontoIndicadorDiscreto,
                { backgroundColor: theme.secondary },
              ]}
            />
          )}
        </TouchableOpacity>
      </View>
    </>
  );
}

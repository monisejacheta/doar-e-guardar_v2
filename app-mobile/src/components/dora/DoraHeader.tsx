import React from 'react';
import { ActivityIndicator, Image, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../../context/ThemeContext';
import { estilosDora } from '../../styles/dora.styles';
import { AVATAR_DORA_ASSET, CoresChatDora } from './types';

interface DoraHeaderProps {
  coresChat: CoresChatDora;
  processandoIa: boolean;
  carregandoEstoque: boolean;
  totalPacotesAtivos: number;
  totalLotes: number;
  onVoltar: () => void;
  onAbrirSobre: () => void;
  onSincronizar: () => void;
  onLimparConversa: () => void;
}

export function DoraHeader({
  coresChat,
  processandoIa,
  carregandoEstoque,
  totalPacotesAtivos,
  totalLotes,
  onVoltar,
  onAbrirSobre,
  onSincronizar,
  onLimparConversa,
}: DoraHeaderProps) {
  const { theme, fontScale } = useAppTheme();

  const subtitulo = processandoIa
    ? 'Analisando com IA e Machine Learning...'
    : carregandoEstoque
      ? 'Atualizando leitura da despensa...'
      : `${totalPacotesAtivos} pacote(s) em ${totalLotes} lote(s)`;

  return (
    <View
      style={[
        estilosDora.cabecalho,
        {
          backgroundColor: coresChat.cabecalhoBg,
          borderBottomColor: coresChat.cabecalhoBorda,
        },
      ]}
    >
      <View style={estilosDora.cabecalhoEsquerda}>
        <TouchableOpacity
          onPress={onVoltar}
          style={estilosDora.botaoIconeCabecalho}
          accessibilityRole="button"
          accessibilityLabel="Voltar para a tela anterior"
        >
          <Feather name="arrow-left" size={22} color={coresChat.cabecalhoIcone} />
        </TouchableOpacity>

        <View style={estilosDora.avatarWrapper}>
          <TouchableOpacity
            onPress={onAbrirSobre}
            activeOpacity={0.8}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel="Conhecer a assistente Dora"
          >
            <Image
              source={AVATAR_DORA_ASSET}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                borderWidth: 1.5,
                borderColor: theme.secondary,
                backgroundColor: theme.background,
              }}
              resizeMode="cover"
              accessibilityLabel="Avatar da assistente Dora"
            />
          </TouchableOpacity>
          <View
            style={[
              estilosDora.pontoOnline,
              {
                backgroundColor: theme.secondary,
                borderColor: coresChat.cabecalhoBg,
              },
            ]}
            pointerEvents="none"
          />
        </View>

        <TouchableOpacity
          onPress={onAbrirSobre}
          activeOpacity={0.85}
          style={estilosDora.cabecalhoInfo}
          accessibilityRole="button"
          accessibilityLabel="Ver informações sobre a assistente Dora"
        >
          <Text
            style={[
              estilosDora.cabecalhoTitulo,
              { color: coresChat.cabecalhoTitulo, fontSize: 18 * fontScale },
            ]}
            numberOfLines={1}
          >
            Assistente Dora
          </Text>
          <Text
            style={[
              estilosDora.cabecalhoSubtitulo,
              { color: coresChat.cabecalhoSubtitulo, fontSize: 11.5 * fontScale },
            ]}
            numberOfLines={1}
          >
            {subtitulo}
          </Text>
        </TouchableOpacity>
      </View>

      <View style={estilosDora.cabecalhoAcoes}>
        <TouchableOpacity
          onPress={onSincronizar}
          disabled={carregandoEstoque}
          style={estilosDora.botaoIconeCabecalho}
          accessibilityRole="button"
          accessibilityLabel="Atualizar leitura do estoque"
        >
          {carregandoEstoque ? (
            <ActivityIndicator size="small" color={coresChat.cabecalhoIcone} />
          ) : (
            <Feather name="refresh-cw" size={19} color={coresChat.cabecalhoIcone} />
          )}
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onLimparConversa}
          style={estilosDora.botaoIconeCabecalho}
          accessibilityRole="button"
          accessibilityLabel="Limpar conversa"
        >
          <Feather name="trash-2" size={19} color={coresChat.cabecalhoIcone} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

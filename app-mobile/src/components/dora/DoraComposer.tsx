import React from 'react';
import { TextInput, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../../context/ThemeContext';
import { estilosDora } from '../../styles/dora.styles';
import { CoresChatDora } from './types';

interface DoraComposerProps {
  entradaTexto: string;
  processandoIa: boolean;
  coresChat: CoresChatDora;
  onChangeTexto: (texto: string) => void;
  onEnviar: (textoManual?: string) => void;
}

export function DoraComposer({
  entradaTexto,
  processandoIa,
  coresChat,
  onChangeTexto,
  onEnviar,
}: DoraComposerProps) {
  const { theme, tokens, fontScale } = useAppTheme();
  const insets = useSafeAreaInsets();

  const alturaBottomNavBar = 60 + (insets.bottom > 0 ? insets.bottom : 8);
  const podeEnviar = Boolean(entradaTexto.trim()) && !processandoIa;

  return (
    <View
      style={[
        estilosDora.composerDock,
        {
          backgroundColor: coresChat.composerDockBg,
          borderTopColor: theme.border,
          paddingBottom: alturaBottomNavBar,
        },
      ]}
    >
      <View style={estilosDora.composerRow}>
        <View
          style={[
            estilosDora.composerInputBox,
            {
              backgroundColor: coresChat.composerInputBg,
              borderColor: theme.border,
            },
          ]}
        >
          <TextInput
            placeholder="Pergunte sobre o estoque, receitas ou o app..."
            placeholderTextColor={theme.subtext}
            value={entradaTexto}
            onChangeText={onChangeTexto}
            onSubmitEditing={() => onEnviar()}
            returnKeyType="send"
            maxLength={600}
            accessibilityLabel="Campo de mensagem para a assistente Dora"
            style={[
              estilosDora.campoDigitacao,
              {
                color: theme.text,
                fontSize: tokens.typography.fontSize.sm * fontScale,
              },
            ]}
          />
        </View>

        <TouchableOpacity
          onPress={() => onEnviar()}
          disabled={!podeEnviar}
          style={[
            estilosDora.botaoEnviar,
            {
              backgroundColor: theme.primary,
              opacity: podeEnviar ? 1 : 0.45,
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Enviar mensagem para a Dora"
        >
          <Feather name="send" size={19} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    </View>
  );
}

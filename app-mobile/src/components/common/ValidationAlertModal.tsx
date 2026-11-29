// src/components/common/ValidationAlertModal.tsx
import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../../context/ThemeContext';
import { ErroValidacaoCampo, TipoModalValidacao } from '../../utils/formValidation';
import { AppButton } from './AppButton';

export interface ValidationAlertModalProps {
  visible: boolean;
  titulo: string;
  subtitulo?: string;
  mensagem?: string;
  erros?: ErroValidacaoCampo[];
  tipo?: TipoModalValidacao;
  botaoTexto?: string;
  inlineOverlay?: boolean;
  onClose: () => void;
  acaoSecundaria?: {
    texto: string;
    onPress: () => void;
    variant?: 'primary' | 'secondary' | 'danger' | 'outline';
  };
}

export const ValidationAlertModal: React.FC<ValidationAlertModalProps> = ({
  visible,
  titulo,
  subtitulo,
  mensagem,
  erros = [],
  tipo = 'erro',
  botaoTexto = 'Entendi',
  inlineOverlay = false,
  onClose,
  acaoSecundaria,
}) => {
  const { theme, mode, fontScale } = useAppTheme();
  const isDarkOrHC = mode === 'dark' || mode === 'high-contrast';

  const paleta = (() => {
    if (tipo === 'sucesso') {
      return {
        icone: 'check-circle' as const,
        corIcone: '#10B981',
        bgIcone: isDarkOrHC ? '#064E3B' : '#ECFDF5',
        corBorda: '#10B981',
        corTitulo: isDarkOrHC ? '#6EE7B7' : '#047857',
        bgLista: isDarkOrHC ? theme.background : '#ECFDF5',
        bordaLista: isDarkOrHC ? '#065F46' : '#A7F3D0',
        variantBotao: 'secondary' as const,
        estiloBotao: undefined,
      };
    }
    if (tipo === 'aviso') {
      return {
        icone: 'alert-triangle' as const,
        corIcone: '#D97706',
        bgIcone: isDarkOrHC ? '#451A03' : '#FFFBEB',
        corBorda: '#F59E0B',
        corTitulo: isDarkOrHC ? '#FCD34D' : '#B45309',
        bgLista: isDarkOrHC ? theme.background : '#FFFBEB',
        bordaLista: isDarkOrHC ? '#78350F' : '#FDE68A',
        variantBotao: 'primary' as const,
        estiloBotao: { backgroundColor: '#D97706' },
      };
    }
    return {
      icone: 'alert-circle' as const,
      corIcone: '#EF4444',
      bgIcone: isDarkOrHC ? '#450A0A' : '#FEF2F2',
      corBorda: '#EF4444',
      corTitulo: isDarkOrHC ? '#FCA5A5' : '#B91C1C',
      bgLista: isDarkOrHC ? theme.background : '#FEF2F2',
      bordaLista: isDarkOrHC ? '#7F1D1D' : '#FECACA',
      variantBotao: 'danger' as const,
      estiloBotao: undefined,
    };
  })();

  const tituloFontSize = 16 * fontScale;
  const subtituloFontSize = 13 * fontScale;
  const erroFontSize = 12.5 * fontScale;

  const conteudoCard = (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          borderColor: paleta.corBorda,
        },
      ]}
    >
      <View style={styles.header}>
        <View style={[styles.iconeCircle, { backgroundColor: paleta.bgIcone }]}>
          <Feather name={paleta.icone} size={28} color={paleta.corIcone} />
        </View>
        <Text
          style={[
            styles.titulo,
            {
              color: paleta.corTitulo,
              fontSize: tituloFontSize,
              lineHeight: Math.round(tituloFontSize * 1.3),
            },
          ]}
        >
          {titulo}
        </Text>
      </View>

      {subtitulo ? (
        <Text
          style={[
            styles.subtitulo,
            {
              color: theme.subtext,
              fontSize: subtituloFontSize,
              lineHeight: Math.round(subtituloFontSize * 1.4),
            },
          ]}
        >
          {subtitulo}
        </Text>
      ) : null}

      {mensagem ? (
        <Text
          style={[
            styles.mensagem,
            {
              color: theme.text,
              fontSize: subtituloFontSize,
              lineHeight: Math.round(subtituloFontSize * 1.45),
            },
          ]}
        >
          {mensagem}
        </Text>
      ) : null}

      {erros.length > 0 ? (
        <View
          style={[
            styles.listaBox,
            {
              backgroundColor: paleta.bgLista,
              borderColor: paleta.bordaLista,
            },
          ]}
        >
          <ScrollView style={styles.listaScroll} showsVerticalScrollIndicator={true}>
            {erros.map((item, idx) => (
              <View
                key={`${item.campo}-${idx}`}
                style={[styles.erroLinha, idx < erros.length - 1 && styles.erroLinhaEspaco]}
              >
                <Feather
                  name="x-circle"
                  size={15}
                  color={paleta.corIcone}
                  style={styles.erroIcone}
                />
                <Text
                  style={[
                    styles.erroTexto,
                    {
                      color: theme.text,
                      fontSize: erroFontSize,
                      lineHeight: Math.round(erroFontSize * 1.4),
                    },
                  ]}
                >
                  <Text style={styles.erroCampo}>{item.campo}: </Text>
                  {item.detalhe}
                </Text>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.botoesContainer}>
        {acaoSecundaria ? (
          <>
            <AppButton
              title={acaoSecundaria.texto}
              variant={acaoSecundaria.variant || 'danger'}
              onPress={acaoSecundaria.onPress}
            />
            <AppButton title={botaoTexto} variant="outline" onPress={onClose} />
          </>
        ) : (
          <AppButton
            title={botaoTexto}
            variant={paleta.variantBotao}
            onPress={onClose}
            style={paleta.estiloBotao}
          />
        )}
      </View>
    </View>
  );

  if (inlineOverlay) {
    if (!visible) return null;
    return <View style={styles.inlineOverlay}>{conteudoCard}</View>;
  }

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>{conteudoCard}</View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  inlineOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
    zIndex: 999,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    maxHeight: '88%',
    borderRadius: 16,
    padding: 20,
    borderWidth: 2,
    elevation: 8,
  },
  header: {
    alignItems: 'center',
    marginBottom: 10,
  },
  iconeCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  titulo: {
    fontWeight: '800',
    textAlign: 'center',
  },
  subtitulo: {
    textAlign: 'center',
    fontWeight: '600',
    marginBottom: 12,
  },
  mensagem: {
    textAlign: 'center',
    marginBottom: 16,
  },
  listaBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  listaScroll: {
    maxHeight: 240,
  },
  erroLinha: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  erroLinhaEspaco: {
    marginBottom: 8,
  },
  erroIcone: {
    marginTop: 2,
    flexShrink: 0,
  },
  erroTexto: {
    flex: 1,
    minWidth: 0,
  },
  erroCampo: {
    fontWeight: '800',
  },
  botoesContainer: {
    gap: 10,
  },
});

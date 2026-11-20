import React, { useEffect, useState } from 'react';
import { Image, Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useAppTheme } from '../../context/ThemeContext';
import { estilosDora } from '../../styles/dora.styles';
import { AVATAR_DORA_ASSET, CoresChatDora, VIDEO_DORA_GREETING_ASSET } from './types';

interface DoraAboutModalProps {
  visible: boolean;
  coresChat: CoresChatDora;
  onClose: () => void;
}

function DoraGreetingVideo() {
  const { theme } = useAppTheme();
  const [erroVideo, setErroVideo] = useState(false);

  const player = useVideoPlayer(VIDEO_DORA_GREETING_ASSET, (instancia) => {
    instancia.loop = false;
    instancia.muted = false;
    instancia.play();
  });

  useEffect(() => {
    const subFim = player.addListener('playToEnd', () => {
      player.pause();
    });

    const subStatus = player.addListener('statusChange', ({ status }) => {
      if (status === 'error') {
        setErroVideo(true);
      }
    });

    return () => {
      subFim.remove();
      subStatus.remove();
    };
  }, [player]);

  if (erroVideo) {
    return (
      <Image
        source={AVATAR_DORA_ASSET}
        style={[
          estilosDora.modalSobreImagem,
          { borderColor: theme.secondary, backgroundColor: theme.background },
        ]}
        resizeMode="cover"
        accessibilityLabel="Foto da assistente Dora"
      />
    );
  }

  return (
    <View
      style={[
        estilosDora.modalSobreImagem,
        {
          overflow: 'hidden',
          borderColor: theme.secondary,
          backgroundColor: theme.background,
        },
      ]}
    >
      <VideoView
        player={player}
        style={{ width: '100%', height: '100%' }}
        contentFit="cover"
        nativeControls={false}
        allowsPictureInPicture={false}
      />
    </View>
  );
}

export function DoraAboutModal({ visible, coresChat, onClose }: DoraAboutModalProps) {
  const { theme, fontScale } = useAppTheme();

  return (
    <Modal visible={visible} transparent={true} animationType="fade" onRequestClose={onClose}>
      <View style={estilosDora.modalSobreOverlay}>
        <View
          style={[
            estilosDora.modalSobreCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={estilosDora.modalSobreTopo}>
            <TouchableOpacity
              onPress={onClose}
              style={estilosDora.modalSobreBotaoFechar}
              accessibilityRole="button"
              accessibilityLabel="Fechar apresentação da Dora"
            >
              <Feather name="x" size={22} color={theme.subtext} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={estilosDora.modalSobreCabecalhoAvatar}>
              {visible && <DoraGreetingVideo />}
              <Text
                style={[
                  estilosDora.modalSobreNome,
                  { color: coresChat.tituloBloco, fontSize: 20 * fontScale },
                ]}
              >
                Oi! Eu sou a Dora
              </Text>
              <Text
                style={[
                  estilosDora.modalSobreCargo,
                  { color: coresChat.subtituloBloco, fontSize: 12.5 * fontScale },
                ]}
              >
                IA & Machine Learning • Doar & Guardar
              </Text>
            </View>

            <View
              style={[
                estilosDora.modalSobreBalaoFala,
                {
                  backgroundColor: coresChat.modalFalaBg,
                  borderColor: coresChat.modalFalaBorda,
                  borderLeftColor: theme.secondary,
                },
              ]}
            >
              <Text
                style={[
                  estilosDora.modalSobreTextoFala,
                  { color: theme.text, fontSize: 13.5 * fontScale },
                ]}
              >
                Eu sou a assistente inteligente do{' '}
                <Text style={{ fontWeight: '800', color: coresChat.tituloBloco }}>
                  Doar & Guardar
                </Text>
                , criada para apoiar a equipe da{' '}
                <Text style={{ fontWeight: '800' }}>Casa da Criança</Text> na gestão do estoque e
                aproveitamento dos alimentos!
              </Text>

              <Text
                style={[
                  estilosDora.modalSobreTextoFala,
                  {
                    color: coresChat.subtituloBloco,
                    fontWeight: '800',
                    fontSize: 13 * fontScale,
                    marginTop: 2,
                  },
                ]}
              >
                O que faço com IA e Machine Learning:
              </Text>

              <Text
                style={[
                  estilosDora.modalSobreTextoFala,
                  { color: theme.text, fontSize: 13 * fontScale },
                ]}
              >
                • <Text style={{ fontWeight: '800' }}>Conversa em linguagem natural:</Text>{' '}
                respondo dúvidas sobre todo o estoque, lotes, campanhas e funções do app.
              </Text>
              <Text
                style={[
                  estilosDora.modalSobreTextoFala,
                  { color: theme.text, fontSize: 13 * fontScale },
                ]}
              >
                • <Text style={{ fontWeight: '800' }}>Receitas reais na internet:</Text> pesquiso
                preparos em sites culinários usando os alimentos disponíveis no estoque.
              </Text>
              <Text
                style={[
                  estilosDora.modalSobreTextoFala,
                  { color: theme.text, fontSize: 13 * fontScale },
                ]}
              >
                • <Text style={{ fontWeight: '800' }}>Previsão inteligente (ML):</Text> analiso o
                ritmo de saída, autonomia em dias e probabilidade de risco de desperdício.
              </Text>
              <Text
                style={[
                  estilosDora.modalSobreTextoFala,
                  { color: theme.text, fontSize: 13 * fontScale },
                ]}
              >
                • <Text style={{ fontWeight: '800' }}>Guias e atalhos:</Text> explico entradas,
                baixas com trava PERDA, transferências entre prateleiras e conferência física.
              </Text>
            </View>

            <TouchableOpacity
              onPress={onClose}
              style={[estilosDora.modalSobreBotaoAcao, { backgroundColor: theme.secondary }]}
              accessibilityRole="button"
              accessibilityLabel="Entendi, voltar para a conversa com a Dora"
            >
              <Feather name="message-circle" size={18} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 14 * fontScale }}>
                Entendi, vamos conversar!
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

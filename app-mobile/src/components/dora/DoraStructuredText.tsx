import React from 'react';
import { Text, View } from 'react-native';
import { useAppTheme } from '../../context/ThemeContext';
import { estilosDora } from '../../styles/dora.styles';
import { CoresChatDora } from './types';

interface DoraStructuredTextProps {
  texto: string;
  corBase: string;
  coresChat: CoresChatDora;
}

const renderizarTrechosFormatados = (texto: string, corTexto: string) => {
  const partes = texto.split(/(\*\*.*?\*\*|`.*?`)/g);
  return partes.map((trecho, idx) => {
    if (trecho.startsWith('**') && trecho.endsWith('**') && trecho.length > 4) {
      return (
        <Text key={idx} style={{ fontWeight: '800', color: corTexto }}>
          {trecho.slice(2, -2)}
        </Text>
      );
    }
    if (trecho.startsWith('`') && trecho.endsWith('`') && trecho.length > 2) {
      return (
        <Text key={idx} style={{ fontWeight: '800', color: corTexto }}>
          {trecho.slice(1, -1)}
        </Text>
      );
    }
    return (
      <Text key={idx} style={{ color: corTexto }}>
        {trecho}
      </Text>
    );
  });
};

/**
 * Renderiza títulos (#, ##, ###), listas numeradas (1. ) e tópicos (• / - / *)
 * mantendo leitura natural, limpa e acessível.
 */
export function DoraStructuredText({ texto, corBase, coresChat }: DoraStructuredTextProps) {
  const { theme, tokens, fontScale } = useAppTheme();
  const linhas = texto
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return (
    <View style={{ gap: 3 }}>
      {linhas.map((linha, idx) => {
        if (linha.startsWith('# ')) {
          return (
            <Text
              key={idx}
              style={[
                estilosDora.tituloBloco,
                {
                  color: coresChat.tituloBloco,
                  fontSize: 15 * fontScale,
                },
              ]}
            >
              {linha.slice(2)}
            </Text>
          );
        }

        if (linha.startsWith('## ') || linha.startsWith('### ')) {
          const conteudoSub = linha.startsWith('### ') ? linha.slice(4) : linha.slice(3);
          return (
            <Text
              key={idx}
              style={[
                estilosDora.subtituloBloco,
                {
                  color: coresChat.subtituloBloco,
                  fontSize: 12.5 * fontScale,
                },
              ]}
            >
              {conteudoSub}
            </Text>
          );
        }

        const ehBullet =
          linha.startsWith('• ') || linha.startsWith('- ') || linha.startsWith('* ');
        if (ehBullet) {
          return (
            <View key={idx} style={estilosDora.linhaTopico}>
              <View style={[estilosDora.marcadorTopico, { backgroundColor: theme.secondary }]} />
              <Text
                style={[
                  estilosDora.textoMensagem,
                  {
                    flex: 1,
                    color: corBase,
                    fontSize: tokens.typography.fontSize.sm * fontScale,
                  },
                ]}
              >
                {renderizarTrechosFormatados(linha.slice(2), corBase)}
              </Text>
            </View>
          );
        }

        const matchNumerado = linha.match(/^(\d+[.)])\s+(.*)$/);
        if (matchNumerado) {
          return (
            <View key={idx} style={estilosDora.linhaTopico}>
              <Text
                style={{
                  color: coresChat.tituloBloco,
                  fontWeight: '800',
                  fontSize: tokens.typography.fontSize.sm * fontScale,
                  minWidth: 18,
                }}
              >
                {matchNumerado[1]}
              </Text>
              <Text
                style={[
                  estilosDora.textoMensagem,
                  {
                    flex: 1,
                    color: corBase,
                    fontSize: tokens.typography.fontSize.sm * fontScale,
                  },
                ]}
              >
                {renderizarTrechosFormatados(matchNumerado[2], corBase)}
              </Text>
            </View>
          );
        }

        return (
          <Text
            key={idx}
            style={[
              estilosDora.textoMensagem,
              {
                color: corBase,
                fontSize: tokens.typography.fontSize.sm * fontScale,
              },
            ]}
          >
            {renderizarTrechosFormatados(linha, corBase)}
          </Text>
        );
      })}
    </View>
  );
}

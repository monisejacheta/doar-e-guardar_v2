// src/components/common/BottomNavBar.tsx
import React, { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, Text, Modal, StyleSheet, Pressable } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useAppTheme } from '../../context/ThemeContext';

export function BottomNavBar() {
  const roteador = useRouter();
  const rotaAtual = usePathname();
  const insets = useSafeAreaInsets();
  const { theme, fontScale } = useAppTheme();

  // Estado para controlar o modal do Menu Hambúrguer
  const [menuAberto, setMenuAberto] = useState(false);
  const timerNavegacaoRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerNavegacaoRef.current) {
        clearTimeout(timerNavegacaoRef.current);
        timerNavegacaoRef.current = null;
      }
    };
  }, []);

  // Esconde o menu na tela de Login, redirecionamento OAuth e na tela de Perfil
  if (
    rotaAtual === '/' ||
    rotaAtual === '/oauthredirect' ||
    rotaAtual === '/expo-auth-session' ||
    rotaAtual === '/profile'
  ) {
    return null;
  }

  const limparTimerNavegacao = () => {
    if (timerNavegacaoRef.current) {
      clearTimeout(timerNavegacaoRef.current);
      timerNavegacaoRef.current = null;
    }
  };

  const navegarAbaPrincipal = (rota: string) => {
    limparTimerNavegacao();
    setMenuAberto(false);
    if (rotaAtual === rota) {
      return;
    }
    if (rota === '/home') {
      roteador.dismissTo('/home' as any);
      return;
    }
    if (rotaAtual === '/home') {
      roteador.push(rota as any);
      return;
    }
    roteador.dismissTo(rota as any);
  };

  const navegarMenuExtra = (rota: string) => {
    limparTimerNavegacao();
    setMenuAberto(false);
    if (rotaAtual === rota) {
      return;
    }
    timerNavegacaoRef.current = setTimeout(() => {
      timerNavegacaoRef.current = null;
      roteador.push(rota as any);
    }, 80);
  };

  // Itens da barra inferior principal
  const widgetsPrincipais = [
    { nome: 'Início', icone: 'home', rota: '/home', corTexto: '#3B82F6', corFundo: '#EFF6FF' },
    { nome: 'Estoque', icone: 'box', rota: '/stock', corTexto: '#10B981', corFundo: '#ECFDF5' },
    { nome: 'Dora', icone: 'smile', rota: '/dora', corTexto: '#F59E0B', corFundo: '#FFFBEB' },
    { nome: 'Histórico', icone: 'clipboard', rota: '/audit', corTexto: '#14B8A6', corFundo: '#F0FDFA' },
  ];

  // Itens do Menu Hambúrguer (Mais opções)
  const widgetsExtras = [
    { nome: 'Meu Perfil', icone: 'user', rota: '/profile', corTexto: '#8B5CF6', corFundo: '#F5F3FF' },
    { nome: 'Avisos', icone: 'bell', rota: '/notifications', corTexto: '#8B5CF6', corFundo: '#F5F3FF' },
    { nome: 'Ajustes', icone: 'settings', rota: '/settings', corTexto: '#64748B', corFundo: '#F8FAFC' },
    { nome: 'Status do App', icone: 'activity', rota: '/diagnostic', corTexto: '#F59E0B', corFundo: '#FFFBEB' },
  ];

  const alturaBarra = 60 + (insets.bottom > 0 ? insets.bottom : 8);
  const paddingInferior = insets.bottom > 0 ? insets.bottom : 6;

  return (
    <>
      <View
        style={[
          estilos.barraInferior,
          {
            backgroundColor: theme.background,
            borderTopColor: theme.border,
            height: alturaBarra,
            paddingBottom: paddingInferior,
          },
        ]}
      >
        {/* Renderiza os 4 botões principais */}
        {widgetsPrincipais.map((widget, idx) => {
          const ativo = rotaAtual === widget.rota;
          const corIcone = ativo ? widget.corTexto : theme.subtext;
          const bgIcone = ativo ? widget.corFundo : 'transparent';

          return (
            <TouchableOpacity
              key={idx}
              onPress={() => navegarAbaPrincipal(widget.rota)}
              style={[estilos.botaoNav, { backgroundColor: bgIcone }]}
              accessible={true}
              accessibilityRole="tab"
              accessibilityState={{ selected: ativo }}
              accessibilityLabel={widget.nome}
            >
              <Feather name={widget.icone as any} size={20} color={corIcone} style={{ marginBottom: 2 }} />
              <Text
                style={[
                  estilos.textoNav,
                  {
                    color: corIcone,
                    fontSize: 10.5 * fontScale,
                    fontWeight: ativo ? 'bold' : '600',
                  },
                ]}
              >
                {widget.nome}
              </Text>
            </TouchableOpacity>
          );
        })}

        {/* Botão do Menu Hambúrguer (Mais) */}
        <TouchableOpacity
          onPress={() => setMenuAberto(true)}
          style={estilos.botaoNav}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Abrir mais opções do menu"
        >
          <Feather name="menu" size={22} color={theme.subtext} style={{ marginBottom: 2 }} />
          <Text style={[estilos.textoNav, { color: theme.subtext, fontSize: 10.5 * fontScale }]}>
            Mais
          </Text>
        </TouchableOpacity>
      </View>

      {/* MODAL DO MENU HAMBÚRGUER */}
      <Modal
        visible={menuAberto}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setMenuAberto(false)}
      >
        <Pressable style={estilos.modalOverlay} onPress={() => setMenuAberto(false)}>
          <View
            style={[
              estilos.modalConteudo,
              {
                backgroundColor: theme.background,
                borderColor: theme.border,
                paddingBottom: 28 + (insets.bottom > 0 ? insets.bottom : 12),
              },
            ]}
          >
            <View style={estilos.modalCabecalho}>
              <Text style={[estilos.modalTitulo, { color: theme.text, fontSize: 16 * fontScale }]}>
                Mais Opções
              </Text>
              <TouchableOpacity
                onPress={() => setMenuAberto(false)}
                style={estilos.botaoFechar}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Fechar menu"
              >
                <Feather name="x" size={22} color={theme.subtext} />
              </TouchableOpacity>
            </View>

            <View style={estilos.gradeExtras}>
              {widgetsExtras.map((widget, idx) => (
                <TouchableOpacity
                  key={idx}
                  onPress={() => navegarMenuExtra(widget.rota)}
                  style={[estilos.botaoExtra, { backgroundColor: theme.surface, borderColor: theme.border }]}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={widget.nome}
                >
                  <View style={[estilos.iconeExtraWrapper, { backgroundColor: widget.corFundo }]}>
                    <Feather name={widget.icone as any} size={22} color={widget.corTexto} />
                  </View>
                  <Text style={[estilos.textoExtra, { color: theme.text, fontSize: 12.5 * fontScale }]}>
                    {widget.nome}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

const estilos = StyleSheet.create({
  barraInferior: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingTop: 4,
    paddingHorizontal: 8,
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.12,
    shadowRadius: 6,
    zIndex: 999,
  },
  botaoNav: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 54,
    height: 48,
    borderRadius: 12,
  },
  textoNav: {
    fontWeight: '600',
    marginTop: 2,
  },

  // Estilos do Modal (Hambúrguer)
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalConteudo: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    padding: 20,
    elevation: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
  },
  modalCabecalho: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  modalTitulo: {
    fontWeight: 'bold',
  },
  botaoFechar: {
    padding: 6,
  },
  gradeExtras: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
  },
  botaoExtra: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderWidth: 1,
    borderRadius: 14,
  },
  iconeExtraWrapper: {
    width: 38,
    height: 38,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  textoExtra: {
    fontWeight: '600',
    flex: 1,
  },
});

// src/styles/audit-user.styles.ts
import { StyleSheet } from 'react-native';

export const estilosAuditUser = StyleSheet.create({
  container: {
    flex: 1,
  },
  rolagem: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 110,
    flexGrow: 1,
  },
  botaoVoltar: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: 44,
    marginBottom: 12,
    gap: 8,
  },
  textoBotaoVoltar: {
    fontWeight: '700',
  },
  cabecalho: {
    marginBottom: 18,
    gap: 6,
  },
  titulo: {
    fontWeight: '800',
  },
  subtitulo: {},
  loading: {
    marginTop: 24,
  },
  emptyBox: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  emptyTexto: {
    textAlign: 'center',
    fontWeight: '600',
  },
  listaUsuarios: {
    gap: 12,
    width: '100%',
  },
  cardUsuario: {
    width: '100%',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  linhaUsuario: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  iconeUsuarioBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  nomeUsuarioWrapper: {
    flex: 1,
    minWidth: 0,
  },
  nomeUsuario: {
    fontWeight: '800',
  },
  linhaMovimentacoes: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
  },
  badgeMovimentacoes: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  textoMovimentacoes: {
    fontWeight: '800',
    flexShrink: 1,
  },
  linhaAtividade: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderTopWidth: 1,
    paddingTop: 10,
    width: '100%',
  },
  textoUltimaAtividade: {
    flex: 1,
    minWidth: 0,
  },
});

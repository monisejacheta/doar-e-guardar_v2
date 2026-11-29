// src/app/profile-edit.tsx
import React, { useRef, useState } from 'react';
import { Text, View, ScrollView, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { updateProfile } from 'firebase/auth';
import { auth } from '../services/firebaseConfig';
import { useAppTheme } from '../context/ThemeContext';
import { AppInput } from '../components/common/AppInput';
import { AppButton } from '../components/common/AppButton';
import { ValidationAlertModal } from '../components/common/ValidationAlertModal';
import {
  ESTADO_MODAL_VALIDACAO_INICIAL,
  EstadoModalValidacao,
  criarEstadoAvisoModal,
  criarEstadoErroValidacao,
} from '../utils/formValidation';

export default function ProfileEditScreen() {
  const roteador = useRouter();
  const { theme, tokens, fontScale } = useAppTheme();

  const u = auth?.currentUser;
  const [nome, setNome] = useState(u?.displayName || 'Colaborador Casa da Criança');
  const [setor, setSetor] = useState('Almoxarifado e Nutrição');
  const [salvando, setSalvando] = useState(false);
  const [modalValidacao, setModalValidacao] = useState<EstadoModalValidacao>(
    ESTADO_MODAL_VALIDACAO_INICIAL
  );
  const acaoPosModalRef = useRef<(() => void) | null>(null);

  const fecharModalValidacao = () => {
    setModalValidacao(ESTADO_MODAL_VALIDACAO_INICIAL);
    const cb = acaoPosModalRef.current;
    acaoPosModalRef.current = null;
    if (cb) cb();
  };

  const salvarAlteracoes = async () => {
    const nomeLimpo = nome.trim();
    if (!nomeLimpo || nomeLimpo.length < 2) {
      setModalValidacao(
        criarEstadoErroValidacao([
          {
            campo: 'Seu Nome Completo',
            detalhe: !nomeLimpo
              ? 'Digite o seu nome para continuar.'
              : 'O nome deve ter pelo menos 2 caracteres.',
          },
        ])
      );
      return;
    }

    setSalvando(true);
    try {
      if (auth?.currentUser) {
        await updateProfile(auth.currentUser, { displayName: nomeLimpo });
      }
      acaoPosModalRef.current = () => roteador.back();
      setModalValidacao(
        criarEstadoAvisoModal('Perfil Atualizado!', 'Seu nome foi salvo com sucesso.', 'sucesso')
      );
    } catch (e: any) {
      setModalValidacao(
        criarEstadoAvisoModal(
          'Aviso',
          e?.message || 'Não foi possível atualizar o perfil.',
          'erro'
        )
      );
    } finally {
      setSalvando(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 110 }} keyboardShouldPersistTaps="handled">
        <TouchableOpacity
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Voltar para Perfil"
          onPress={() => roteador.back()}
          style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 16, minHeight: 44 }}
        >
          <Feather name="arrow-left" size={20} color={theme.primary} />
          <Text style={{ color: theme.primary, fontWeight: 'bold', marginLeft: 8, fontSize: 15 * fontScale }}>
            Voltar ao Perfil
          </Text>
        </TouchableOpacity>

        <Text style={{ fontWeight: '800', color: theme.primary, fontSize: tokens.typography.fontSize.xl * fontScale, marginBottom: 6 }}>
          Editar Perfil
        </Text>
        <Text style={{ color: theme.subtext, fontSize: 13 * fontScale, marginBottom: 16 }}>
          Atualize como seu nome aparece quando você registra entradas ou saídas na despensa.
        </Text>

        <View style={{ backgroundColor: theme.surface, padding: 16, borderRadius: 14, borderWidth: 1.5, borderColor: theme.border, marginBottom: 16 }}>
          <AppInput
            rotulo="Seu Nome Completo *"
            value={nome}
            onChangeText={setNome}
            placeholder="Ex: Maria Silva"
          />
          <AppInput
            rotulo="Setor / Equipe"
            value={setor}
            onChangeText={setSetor}
            placeholder="Ex: Cozinha / Despensa"
          />
        </View>

        <AppButton title="Salvar Dados do Perfil" variant="primary" loading={salvando} onPress={salvarAlteracoes} />
      </ScrollView>

      <ValidationAlertModal
        visible={modalValidacao.visivel}
        titulo={modalValidacao.titulo}
        subtitulo={modalValidacao.subtitulo}
        mensagem={modalValidacao.mensagem}
        erros={modalValidacao.erros}
        tipo={modalValidacao.tipo}
        botaoTexto={modalValidacao.tipo === 'sucesso' ? 'Concluir' : 'Entendi'}
        onClose={fecharModalValidacao}
      />
    </SafeAreaView>
  );
}

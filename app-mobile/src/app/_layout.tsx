// src/app/_layout.tsx
import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useAppTheme } from '../context/ThemeContext';
import { BottomNavBar } from '../components/common/BottomNavBar';

function RootNavigationLayout() {
  const { theme, mode } = useAppTheme();

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(theme.background).catch(() => {});
  }, [theme.background]);

  const screenOptions = useMemo(
    () => ({
      headerShown: false,
      headerStyle: { backgroundColor: theme.primary },
      headerTintColor: '#FFFFFF',
      headerTitleStyle: { fontWeight: 'bold' as const },
      contentStyle: { backgroundColor: theme.background },
      animation: 'ios_from_right' as const,
      animationTypeForReplace: 'push' as const,
      gestureEnabled: true,
    }),
    [theme.background, theme.primary],
  );

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <StatusBar
        style={mode === 'dark' || mode === 'high-contrast' ? 'light' : 'dark'}
      />
      <Stack screenOptions={screenOptions}>
        <Stack.Screen
          name="index"
          options={{ title: 'Doar & Guardar - Entrada', gestureEnabled: false }}
        />
        <Stack.Screen
          name="oauthredirect"
          options={{ title: 'Autenticando...', animation: 'none' }}
        />
        <Stack.Screen
          name="expo-auth-session"
          options={{ title: 'Autenticando...', animation: 'none' }}
        />
        <Stack.Screen
          name="home"
          options={{ title: 'Início', headerBackVisible: false, gestureEnabled: false }}
        />
        <Stack.Screen name="stock" options={{ title: 'Gerenciamento de Estoque' }} />
        <Stack.Screen name="stock-add" options={{ title: 'Entrada de Alimentos' }} />
        <Stack.Screen name="stock-remove" options={{ title: 'Saída e Baixa de Estoque' }} />
        <Stack.Screen name="stock-move" options={{ title: 'Movimentação Interna' }} />
        <Stack.Screen name="reports" options={{ title: 'Central de Relatórios' }} />
        <Stack.Screen name="reports-stock" options={{ title: 'Relatório de Estoque Atual' }} />
        <Stack.Screen name="reports-movements" options={{ title: 'Relatório de Movimentações' }} />
        <Stack.Screen name="reports-losses" options={{ title: 'Relatório de Perdas e Descartes' }} />
        <Stack.Screen name="reports-expiry" options={{ title: 'Relatório de Validades' }} />
        <Stack.Screen name="audit" options={{ title: 'Histórico e Conferência' }} />
        <Stack.Screen name="dora" options={{ title: 'Assistente Dora' }} />
        <Stack.Screen name="notifications" options={{ title: 'Avisos e Alertas' }} />
        <Stack.Screen name="settings" options={{ title: 'Ajustes do App' }} />
        <Stack.Screen name="settings-storage" options={{ title: 'Prateleiras e Armários' }} />
        <Stack.Screen name="diagnostic" options={{ title: 'Conexão e Status do App' }} />
        <Stack.Screen name="profile" options={{ title: 'Meu Perfil' }} />
        <Stack.Screen name="accessibility" options={{ title: 'Acessibilidade e Leitura' }} />
      </Stack>

      <BottomNavBar />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootNavigationLayout />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

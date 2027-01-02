import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getTranslations, type Language } from '../lib/translations';

export function ProviderWorkspaceShell({
  title,
  subtitle,
  language,
  onLanguageChange,
  loading,
  error,
  onRetry,
  children,
}: {
  title: string;
  subtitle: string;
  language: Language;
  onLanguageChange: (language: Language) => void;
  loading: boolean;
  error: string;
  onRetry: () => void;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
        <Pressable onPress={() => router.back()} accessibilityRole="button">
          <Text style={styles.back}>‹ {getTranslations(language).back}</Text>
        </Pressable>
        <View style={styles.languageOptions}>
          {(['en', 'fr'] as const).map((option) => (
            <Pressable
              key={option}
              onPress={() => onLanguageChange(option)}
              style={[styles.languageOption, language === option && styles.languageActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: language === option }}
            >
              <Text style={styles.languageText}>{option.toUpperCase()}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
        {loading ? <ActivityIndicator color="#119B89" style={styles.loader} /> : null}
        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={onRetry} accessibilityRole="button">
              <Text style={styles.retry}>{getTranslations(language).accountExperiences.retry}</Text>
            </Pressable>
          </View>
        ) : null}
        {children}
      </ScrollView>
    </View>
  );
}

export function WorkspaceAction({
  title,
  detail,
  onPress,
}: {
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.action} onPress={onPress} accessibilityRole="button">
      <Text style={styles.actionTitle}>{title}</Text>
      <Text style={styles.actionDetail}>{detail} ›</Text>
    </Pressable>
  );
}

export const workspaceStyles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E3EAEC',
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 12,
    padding: 16,
  },
  cardTitle: { color: '#17354A', fontSize: 16, fontWeight: '900' },
  body: { color: '#526873', lineHeight: 21, marginTop: 7 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  metric: {
    flexGrow: 1,
    minWidth: '45%',
    backgroundColor: '#E9F6F3',
    borderRadius: 12,
    padding: 13,
  },
  metricValue: { color: '#119B89', fontSize: 22, fontWeight: '900' },
  metricLabel: { color: '#526873', fontSize: 12, fontWeight: '700', marginTop: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  primaryButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#119B89',
    borderRadius: 9,
    marginTop: 13,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  primaryButtonText: { color: '#FFFFFF', fontWeight: '900' },
  warningCard: {
    backgroundColor: '#FFF7E5',
    borderColor: '#F3D695',
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 12,
    padding: 14,
  },
  warningText: { color: '#704E00', lineHeight: 20 },
  statusText: { color: '#17354A', fontWeight: '800', marginTop: 8 },
});

const styles = StyleSheet.create({
  container: { backgroundColor: '#F5F7F8', flex: 1 },
  header: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderBottomColor: '#E4EBED',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 12,
    paddingHorizontal: 18,
  },
  back: { color: '#119B89', fontWeight: '800' },
  languageOptions: { flexDirection: 'row', gap: 6 },
  languageOption: { borderColor: '#DDE6E8', borderRadius: 16, borderWidth: 1, padding: 6 },
  languageActive: { backgroundColor: '#E6F5F2', borderColor: '#119B89' },
  languageText: { color: '#17354A', fontSize: 11, fontWeight: '800' },
  content: { padding: 18, paddingBottom: 45 },
  brand: { color: '#119B89', fontSize: 13, fontWeight: '900', letterSpacing: 1.4 },
  title: { color: '#17354A', fontSize: 27, fontWeight: '900', marginTop: 14 },
  subtitle: { color: '#526873', lineHeight: 21, marginBottom: 10, marginTop: 5 },
  loader: { margin: 20 },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 10, marginTop: 12, padding: 13 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retry: { color: '#119B89', fontWeight: '800', marginTop: 8 },
  action: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E3EAEC',
    borderRadius: 13,
    borderWidth: 1,
    flexGrow: 1,
    justifyContent: 'space-between',
    minHeight: 86,
    minWidth: '45%',
    padding: 13,
  },
  actionTitle: { color: '#17354A', fontSize: 13, fontWeight: '900', lineHeight: 18 },
  actionDetail: { color: '#119B89', fontSize: 11, fontWeight: '800', marginTop: 8 },
});

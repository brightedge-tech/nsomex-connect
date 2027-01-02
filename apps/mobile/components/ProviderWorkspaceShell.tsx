import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getTranslations, type Language } from '../lib/translations';

const badgeViewTones = {
  success: { backgroundColor: '#E8F4EC' },
  warning: { backgroundColor: '#FFF4DE' },
  danger: { backgroundColor: '#FDECEA' },
  neutral: { backgroundColor: '#EEF2F1' },
};
const badgeDotTones = {
  success: { backgroundColor: '#16804A' },
  warning: { backgroundColor: '#C48213' },
  danger: { backgroundColor: '#B94338' },
  neutral: { backgroundColor: '#71817D' },
};
const badgeTextTones = {
  success: { color: '#17603C' },
  warning: { color: '#895C0D' },
  danger: { color: '#9A332B' },
  neutral: { color: '#536662' },
};
const metricTones = {
  default: {},
  primary: { backgroundColor: '#16804A', borderColor: '#16804A' },
  warning: { backgroundColor: '#FFF6E5', borderColor: '#F1D9A5' },
};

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
        <Pressable
          onPress={() => router.back()}
          style={styles.headerButton}
          accessibilityRole="button"
          accessibilityLabel={getTranslations(language).back}
        >
          <Text style={styles.back}>‹ {getTranslations(language).back}</Text>
        </Pressable>
        <View style={styles.brandLockup}>
          <View style={styles.brandMark}>
            <Text style={styles.brandMarkText}>N</Text>
          </View>
          <Text style={styles.brand}>NSOMEX CONNECT</Text>
        </View>
        <View style={styles.languageOptions}>
          {(['en', 'fr'] as const).map((option) => (
            <Pressable
              key={option}
              onPress={() => onLanguageChange(option)}
              style={[styles.languageOption, language === option && styles.languageActive]}
              accessibilityRole="button"
              accessibilityLabel={option === 'en' ? 'English' : 'Français'}
              accessibilityState={{ selected: language === option }}
            >
              <Text style={styles.languageText}>{option.toUpperCase()}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.contentFrame}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
          {loading ? (
            <View style={workspaceStyles.loadingCard} accessibilityRole="progressbar">
              <ActivityIndicator color="#16804A" />
              <Text style={workspaceStyles.body}>
                {getTranslations(language).accountExperiences.loading}
              </Text>
            </View>
          ) : null}
          {error ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorText}>{error}</Text>
              <Pressable
                onPress={onRetry}
                style={styles.retryButton}
                accessibilityRole="button"
                accessibilityLabel={getTranslations(language).accountExperiences.retry}
              >
                <Text style={styles.retry}>
                  {getTranslations(language).accountExperiences.retry}
                </Text>
              </Pressable>
            </View>
          ) : null}
          {children}
        </View>
      </ScrollView>
    </View>
  );
}

export function WorkspaceAction({
  title,
  detail,
  onPress,
  icon = '↗',
  badge,
  highlighted = false,
}: {
  title: string;
  detail: string;
  onPress: () => void;
  icon?: string;
  badge?: string;
  highlighted?: boolean;
}) {
  return (
    <Pressable
      style={[styles.action, highlighted && styles.actionHighlighted]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={detail}
    >
      <View style={styles.actionIcon}>
        <Text style={styles.actionIconText}>{icon}</Text>
      </View>
      <View style={styles.actionCopy}>
        <Text style={styles.actionTitle}>{title}</Text>
        <Text style={styles.actionDetail} numberOfLines={2}>
          {detail}
        </Text>
      </View>
      {badge ? (
        <View style={styles.actionBadge}>
          <Text style={styles.actionBadgeText}>{badge}</Text>
        </View>
      ) : (
        <Text style={styles.actionArrow}>›</Text>
      )}
    </Pressable>
  );
}

export function WorkspaceStatusBadge({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
}) {
  return (
    <View style={[styles.statusBadge, badgeViewTones[tone]]}>
      <View style={[styles.statusDot, badgeDotTones[tone]]} />
      <Text style={[styles.statusBadgeText, badgeTextTones[tone]]}>{label}</Text>
    </View>
  );
}

export function WorkspaceMetric({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'primary' | 'warning';
}) {
  return (
    <View style={[workspaceStyles.metric, metricTones[tone]]}>
      <Text style={[workspaceStyles.metricValue, tone === 'primary' && styles.metricValuePrimary]}>
        {value}
      </Text>
      <Text style={[workspaceStyles.metricLabel, tone === 'primary' && styles.metricLabelPrimary]}>
        {label}
      </Text>
      {hint ? <Text style={workspaceStyles.metricHint}>{hint}</Text> : null}
    </View>
  );
}

export function WorkspaceSectionHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {subtitle ? <Text style={styles.sectionSubtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export function WorkspaceEmptyState({ message }: { message: string }) {
  return (
    <View style={styles.emptyState}>
      <View style={styles.emptyMark}>
        <Text style={styles.emptyMarkText}>—</Text>
      </View>
      <Text style={styles.emptyText}>{message}</Text>
    </View>
  );
}

export const workspaceStyles = StyleSheet.create({
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#DCE9DF',
    borderRadius: 20,
    borderWidth: 1,
    marginTop: 14,
    overflow: 'hidden',
    padding: 18,
  },
  cover: { height: 150, marginBottom: 16, width: '100%' },
  identityRow: { alignItems: 'center', flexDirection: 'row', gap: 13 },
  identityCopy: { flex: 1, minWidth: 0 },
  eyebrow: { color: '#16804A', fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  heroTitle: { color: '#143A32', fontSize: 20, fontWeight: '900', lineHeight: 26, marginTop: 3 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 8 },
  card: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9E8',
    borderRadius: 18,
    borderWidth: 1,
    marginTop: 14,
    padding: 18,
    shadowColor: '#143A32',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.035,
    shadowRadius: 14,
    elevation: 1,
  },
  cardTitle: { color: '#143A32', fontSize: 16, fontWeight: '900', lineHeight: 23 },
  actionTitle: { color: '#143A32', fontSize: 12, fontWeight: '900', lineHeight: 17 },
  body: { color: '#536B69', lineHeight: 21, marginTop: 7 },
  metaRow: {
    alignItems: 'center',
    borderTopColor: '#E8EFEC',
    borderTopWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
  },
  completionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  metaLabel: { color: '#627672', fontSize: 12, fontWeight: '700' },
  metaValue: {
    color: '#143A32',
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '900',
    textAlign: 'right',
  },
  progressTrack: {
    backgroundColor: '#E8EFEC',
    borderRadius: 5,
    height: 8,
    marginTop: 8,
    overflow: 'hidden',
  },
  progressFill: { backgroundColor: '#16804A', borderRadius: 5, height: 8 },
  ratingRow: { alignItems: 'center', flexDirection: 'row', gap: 8, marginTop: 12 },
  ratingStars: { color: '#C48213', fontSize: 16, fontWeight: '900', letterSpacing: 1 },
  ratingText: { color: '#536B69', flex: 1, fontSize: 11, fontWeight: '700', lineHeight: 16 },
  section: { marginTop: 23 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  metric: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 125,
    backgroundColor: '#F3F7F6',
    borderColor: '#E5ECEA',
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
  },
  metricValue: { color: '#16804A', fontSize: 23, fontWeight: '900' },
  metricLabel: { color: '#536B69', fontSize: 12, fontWeight: '800', lineHeight: 17, marginTop: 5 },
  metricHint: { color: '#728582', fontSize: 11, lineHeight: 16, marginTop: 3 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  primaryButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: '#16804A',
    borderRadius: 12,
    minHeight: 46,
    justifyContent: 'center',
    marginTop: 13,
    paddingHorizontal: 17,
    paddingVertical: 10,
  },
  primaryButtonText: { color: '#FFFFFF', fontWeight: '900' },
  warningCard: {
    backgroundColor: '#FFF7E5',
    borderColor: '#F0D99E',
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 14,
    padding: 16,
  },
  warningText: { color: '#704E00', lineHeight: 20 },
  statusText: { color: '#143A32', fontWeight: '800', marginTop: 8 },
  loadingCard: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9E8',
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 14,
    padding: 22,
  },
  verificationAction: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFF4DE',
    borderColor: '#F0D99E',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    marginTop: 12,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  verificationActionText: { color: '#805708', fontSize: 12, fontWeight: '900' },
  noticeCard: {
    backgroundColor: '#EAF6EE',
    borderColor: '#C8E2D0',
    borderRadius: 15,
    borderWidth: 1,
    marginTop: 14,
    padding: 16,
  },
  providerChoice: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9E8',
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 8,
    minHeight: 60,
    padding: 13,
  },
  providerChoiceActive: { backgroundColor: '#F0F8F2', borderColor: '#8CC29A' },
  listRow: {
    borderBottomColor: '#E8EFEC',
    borderBottomWidth: 1,
    flexDirection: 'row',
    paddingVertical: 12,
  },
  listRowCopy: { flex: 1 },
  portfolioGallery: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  portfolioImage: { aspectRatio: 1, borderRadius: 12, width: '31%' },
  caption: { color: '#728582', fontSize: 11, lineHeight: 16, marginTop: 6 },
  scheduleRow: {
    alignItems: 'center',
    borderBottomColor: '#E8EFEC',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 42,
  },
  scheduleDay: { color: '#334E48', fontSize: 12, fontWeight: '800', textTransform: 'capitalize' },
  scheduleTime: { color: '#627672', fontSize: 12, fontWeight: '700' },
  notificationCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9E8',
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 9,
    padding: 14,
  },
  requestCard: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9E8',
    borderRadius: 16,
    borderWidth: 1,
    marginTop: 10,
    padding: 15,
  },
  requestCardPending: { backgroundColor: '#FFFCF5', borderColor: '#E9CA82' },
  requestHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 9,
    justifyContent: 'space-between',
  },
  requestTitleBlock: { flex: 1, minWidth: 0 },
  requestDetail: { marginTop: 12 },
  requestLabel: { color: '#728582', fontSize: 10, fontWeight: '900', textTransform: 'uppercase' },
  requestValue: { color: '#143A32', fontSize: 13, fontWeight: '800', lineHeight: 19, marginTop: 3 },
  requestActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  secondaryButton: {
    alignItems: 'center',
    borderColor: '#16804A',
    borderRadius: 11,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  secondaryButtonText: { color: '#16804A', fontSize: 12, fontWeight: '900' },
  disabledButton: { opacity: 0.45 },
});

const styles = StyleSheet.create({
  container: { backgroundColor: '#F4F7F6', flex: 1 },
  header: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderBottomColor: '#E5ECEA',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingBottom: 10,
    paddingHorizontal: 14,
  },
  headerButton: { justifyContent: 'center', minHeight: 44, minWidth: 74 },
  back: { color: '#16804A', fontSize: 13, fontWeight: '900' },
  brandLockup: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  brandMark: {
    alignItems: 'center',
    backgroundColor: '#16804A',
    borderRadius: 9,
    height: 29,
    justifyContent: 'center',
    width: 29,
  },
  brandMarkText: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  brand: { color: '#143A32', fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  languageOptions: { flexDirection: 'row', gap: 5 },
  languageOption: {
    alignItems: 'center',
    borderColor: '#DDE7E4',
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 42,
    minWidth: 42,
    paddingHorizontal: 7,
  },
  languageActive: { backgroundColor: '#E8F4ED', borderColor: '#16804A' },
  languageText: { color: '#143A32', fontSize: 11, fontWeight: '900' },
  content: { paddingHorizontal: 16, paddingBottom: 38, paddingTop: 20 },
  contentFrame: { alignSelf: 'center', maxWidth: 760, width: '100%' },
  title: { color: '#143A32', fontSize: 28, fontWeight: '900', letterSpacing: -0.5 },
  subtitle: { color: '#5A706D', lineHeight: 21, marginBottom: 8, marginTop: 5 },
  errorCard: {
    backgroundColor: '#FFF0EF',
    borderColor: '#F1D0CC',
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 14,
    padding: 16,
  },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retryButton: { alignSelf: 'flex-start', justifyContent: 'center', marginTop: 8, minHeight: 44 },
  retry: { color: '#16804A', fontWeight: '900' },
  action: {
    backgroundColor: '#FFFFFF',
    borderColor: '#E1E9E8',
    borderRadius: 15,
    borderWidth: 1,
    flexGrow: 1,
    flexBasis: '46%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 82,
    minWidth: 132,
    padding: 12,
  },
  actionHighlighted: { backgroundColor: '#F0F8F2', borderColor: '#9CCBA9' },
  actionIcon: {
    alignItems: 'center',
    backgroundColor: '#E9F4EC',
    borderRadius: 12,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  actionIconText: { color: '#16804A', fontSize: 18, fontWeight: '900' },
  actionCopy: { flex: 1 },
  actionTitle: { color: '#143A32', fontSize: 12, fontWeight: '900', lineHeight: 17 },
  actionDetail: { color: '#6A7E7A', fontSize: 10, fontWeight: '700', lineHeight: 14, marginTop: 4 },
  actionBadge: {
    alignItems: 'center',
    backgroundColor: '#16804A',
    borderRadius: 12,
    minWidth: 24,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  actionBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' },
  actionArrow: { color: '#16804A', fontSize: 22, fontWeight: '700' },
  statusBadge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: 20,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusDot: { borderRadius: 5, height: 7, width: 7 },
  statusBadgeText: { fontSize: 11, fontWeight: '900' },
  metricValuePrimary: { color: '#FFFFFF' },
  metricLabelPrimary: { color: '#E6F3E9' },
  sectionHeading: { marginBottom: 10 },
  sectionTitle: { color: '#143A32', fontSize: 17, fontWeight: '900', lineHeight: 23 },
  sectionSubtitle: { color: '#6A7E7A', fontSize: 12, lineHeight: 17, marginTop: 3 },
  emptyState: {
    alignItems: 'center',
    backgroundColor: '#F7F9F8',
    borderRadius: 14,
    marginTop: 10,
    paddingHorizontal: 18,
    paddingVertical: 20,
  },
  emptyMark: {
    alignItems: 'center',
    backgroundColor: '#E8F1EC',
    borderRadius: 20,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  emptyMarkText: { color: '#16804A', fontSize: 19, fontWeight: '900' },
  emptyText: { color: '#617571', fontSize: 12, lineHeight: 18, marginTop: 10, textAlign: 'center' },
});

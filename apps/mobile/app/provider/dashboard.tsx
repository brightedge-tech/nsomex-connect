import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { supabase } from '../../lib/supabase';
import {
  listManagedProviderProfiles,
  providerDashboardPath,
  setActiveProviderProfileId,
  type ManagedProviderProfile,
} from '../../lib/providerProfiles';
import { getTranslations } from '../../lib/translations';
import ProfileAvatar from '../../components/ProfileAvatar';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type Summary = {
  total_incoming: number;
  pending_requests: number;
  accepted_jobs: number;
  in_progress_jobs: number;
  awaiting_confirmation_jobs: number;
  completed_jobs: number;
};
type Notification = { id: string; title: string; message: string; created_at: string };
type ProviderInfo = {
  provider_id: string;
  provider_type: string;
  name: string;
  description: string | null;
  avatar_url: string | null;
  cover_url: string | null;
  verification_status: string;
  publication_status: string;
  active_services: number;
  profile_completion: number;
  average_rating: number | null;
  review_count: number;
};
type MarketplaceAccess = {
  free_launch_active: boolean;
  payment_required: boolean;
  launch_ends_at: string | null;
  annual_fee_xaf: number;
  subscription_status: string;
  paid_until: string | null;
};

export default function ProviderDashboardScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    providerId?: string | string[];
  }>();
  const requestedProviderId = Array.isArray(params.providerId)
    ? params.providerId[0]
    : params.providerId;
  const [language, setLanguage] = usePersistentLanguage(params.language);
  const copy = getTranslations(language).providerOperations;
  const [summary, setSummary] = useState<Summary | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [providerProfiles, setProviderProfiles] = useState<ManagedProviderProfile[]>([]);
  const [marketplaceAccess, setMarketplaceAccess] = useState<MarketplaceAccess | null>(null);
  const [marketplaceAccessError, setMarketplaceAccessError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(
    async (targetProviderId?: string) => {
      setLoading(true);
      setError('');
      try {
        const { data: userResult, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        if (!userResult.user) throw new Error(copy.signInRequired);

        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('id, display_name, first_name, avatar_url')
          .eq('user_id', userResult.user.id)
          .single();
        if (profileError) throw profileError;

        const managedProviders = await listManagedProviderProfiles();
        if (!managedProviders.length) throw new Error(copy.signInRequired);
        const selectedProvider = targetProviderId
          ? managedProviders.find((item) => item.provider_id === targetProviderId)
          : managedProviders[0];
        if (!selectedProvider) throw new Error(copy.signInRequired);
        const providerProfile = selectedProvider;
        await setActiveProviderProfileId(providerProfile.provider_id);
        setProviderProfiles(managedProviders);

        const { data: providerDetails, error: providerDetailsError } = await supabase
          .from('provider_profiles')
          .select('id, professional_name, description, verification_status')
          .eq('id', providerProfile.provider_id)
          .single();
        if (providerDetailsError) throw providerDetailsError;

        const [
          notificationResult,
          serviceCountResult,
          areaCountResult,
          hoursCountResult,
          accessResult,
          reviewsResult,
          storefrontResult,
        ] = await Promise.all([
          supabase
            .from('notifications')
            .select('id, title, message, created_at')
            .eq('user_id', userResult.user.id)
            .order('created_at', { ascending: false })
            .limit(8),
          supabase
            .from('provider_services')
            .select('id', { count: 'exact', head: true })
            .eq('provider_id', providerProfile.provider_id)
            .eq('is_active', true),
          supabase
            .from('provider_service_areas')
            .select('id', { count: 'exact', head: true })
            .eq('provider_id', providerProfile.provider_id),
          supabase
            .from('provider_availability')
            .select('id', { count: 'exact', head: true })
            .eq('provider_id', providerProfile.provider_id)
            .eq('is_available', true),
          supabase.rpc('get_my_provider_marketplace_access', {
            p_provider_id: providerProfile.provider_id,
          }),
          supabase
            .from('provider_public_reviews')
            .select('rating')
            .eq('provider_id', providerProfile.provider_id)
            .limit(500),
          supabase
            .from('provider_storefronts')
            .select('cover_image_path')
            .eq('provider_id', providerProfile.provider_id)
            .maybeSingle(),
        ]);
        if (notificationResult.error) throw notificationResult.error;
        if (serviceCountResult.error) throw serviceCountResult.error;
        if (areaCountResult.error) throw areaCountResult.error;
        if (hoursCountResult.error) throw hoursCountResult.error;
        if (reviewsResult.error) throw reviewsResult.error;
        if (storefrontResult.error) throw storefrontResult.error;
        const coverResult = storefrontResult.data?.cover_image_path
          ? await supabase.storage
              .from('marketplace-images')
              .createSignedUrl(storefrontResult.data.cover_image_path, 15 * 60)
          : { data: null, error: null };
        if (coverResult.error) throw coverResult.error;
        if (accessResult.error) {
          setMarketplaceAccess(null);
          setMarketplaceAccessError(copy.accessUnavailable);
        } else {
          const access = (accessResult.data ?? [])[0] as MarketplaceAccess | undefined;
          setMarketplaceAccess(access ?? null);
          setMarketplaceAccessError(access ? '' : copy.accessUnavailable);
        }

        if (providerProfile.verification_status === 'verified') {
          const [summaryResult, confirmationResult] = await Promise.all([
            supabase.rpc('provider_dashboard_summary'),
            supabase.rpc('provider_awaiting_customer_confirmation_count'),
          ]);
          if (summaryResult.error) throw summaryResult.error;
          if (confirmationResult.error) throw confirmationResult.error;
          const summaryRow = (summaryResult.data ?? [])[0] as Summary | undefined;
          if (!summaryRow) throw new Error(copy.dashboardError);
          setSummary({
            ...summaryRow,
            awaiting_confirmation_jobs: Number(confirmationResult.data ?? 0),
          });
        } else {
          setSummary(null);
        }

        setNotifications((notificationResult.data ?? []) as Notification[]);
        const activeServices = serviceCountResult.count ?? 0;
        const completionParts = [
          Boolean(providerDetails.professional_name.trim()),
          Boolean(providerDetails.description?.trim()),
          Boolean(profile.avatar_url),
          activeServices > 0,
          (areaCountResult.count ?? 0) > 0,
          (hoursCountResult.count ?? 0) > 0,
        ];
        setProvider({
          provider_id: providerProfile.provider_id,
          provider_type: providerProfile.provider_type,
          name:
            providerDetails.professional_name ||
            profile.display_name ||
            profile.first_name ||
            userResult.user.phone ||
            '',
          description: providerDetails.description,
          avatar_url: profile.avatar_url,
          cover_url: coverResult.data?.signedUrl ?? null,
          verification_status: providerProfile.verification_status,
          publication_status: providerProfile.publication_status,
          active_services: activeServices,
          profile_completion: Math.round(
            (completionParts.filter(Boolean).length / completionParts.length) * 100,
          ),
          average_rating: (reviewsResult.data ?? []).length
            ? (reviewsResult.data ?? []).reduce((sum, review) => sum + Number(review.rating), 0) /
              (reviewsResult.data ?? []).length
            : null,
          review_count: (reviewsResult.data ?? []).length,
        });
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : copy.dashboardError);
      } finally {
        setLoading(false);
      }
    },
    [copy.accessUnavailable, copy.dashboardError, copy.signInRequired],
  );

  useFocusEffect(
    useCallback(() => {
      void loadDashboard(requestedProviderId);
    }, [loadDashboard, requestedProviderId]),
  );

  function open(
    path:
      | '/provider/requests'
      | '/provider/jobs'
      | '/provider/profile'
      | '/provider/portfolio'
      | '/provider/storefront'
      | '/provider/products'
      | '/provider/menu'
      | '/provider/services'
      | '/provider/coverage'
      | '/messages',
  ) {
    router.push({
      pathname: path,
      params: { language, providerId: provider?.provider_id },
    } as Href);
  }

  async function selectProviderProfile(providerId: string) {
    try {
      const selectedProvider = providerProfiles.find((item) => item.provider_id === providerId);
      if (!selectedProvider) throw new Error(copy.dashboardError);
      await setActiveProviderProfileId(providerId);
      const destination = providerDashboardPath(selectedProvider.provider_type);
      if (destination !== '/provider/dashboard') {
        router.replace({
          pathname: destination,
          params: { language, providerId },
        } as unknown as Href);
        return;
      }
      await loadDashboard(providerId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.dashboardError);
    }
  }

  function openNotificationPreferences() {
    router.push({ pathname: '/notifications/preferences', params: { language } } as Href);
  }

  const metrics = summary
    ? [
        { label: copy.totalIncoming, value: summary.total_incoming },
        { label: copy.pendingRequests, value: summary.pending_requests },
        { label: copy.activeServices, value: provider?.active_services ?? 0 },
        { label: copy.acceptedJobs, value: summary.accepted_jobs },
        { label: copy.inProgressJobs, value: summary.in_progress_jobs },
        {
          label: copy.awaitingConfirmationJobs,
          value: summary.awaiting_confirmation_jobs,
        },
        { label: copy.completedJobs, value: summary.completed_jobs },
      ]
    : [];

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: copy.dashboardTitle }} />
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <Pressable onPress={() => router.back()} accessibilityRole="button">
            <Text style={styles.back}>‹ {getTranslations(language).back}</Text>
          </Pressable>
          <View style={styles.languageOptions}>
            {(['en', 'fr'] as const).map((option) => (
              <Pressable
                key={option}
                style={[styles.languageOption, language === option && styles.languageActive]}
                onPress={() => setLanguage(option)}
                accessibilityRole="button"
                accessibilityState={{ selected: language === option }}
              >
                <Text style={styles.languageText}>{option.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{copy.dashboardTitle}</Text>
        <Text style={styles.subtitle}>{copy.dashboardSubtitle}</Text>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#16804A" />
            <Text style={styles.muted}>{copy.loading}</Text>
          </View>
        ) : error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              style={styles.retryButton}
              onPress={() => void loadDashboard(requestedProviderId)}
            >
              <Text style={styles.retryText}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {provider ? (
              <>
                <View style={styles.welcomeCard}>
                  {provider.cover_url ? (
                    <Image
                      source={{ uri: provider.cover_url }}
                      style={styles.profileCover}
                      accessibilityLabel={copy.dashboardTitle}
                    />
                  ) : null}
                  <View style={styles.providerIdentity}>
                    <ProfileAvatar uri={provider.avatar_url} name={provider.name} size={64} />
                    <View style={styles.providerIdentityText}>
                      <Text style={styles.welcomeTitle}>
                        {copy.welcome.replace('{name}', provider.name)}
                      </Text>
                      {provider.description ? (
                        <Text style={styles.providerDescription} numberOfLines={3}>
                          {provider.description}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <Text style={styles.welcomeStatus}>
                    {copy.verificationStatus}:{' '}
                    {copy.providerStatuses[
                      provider.verification_status as keyof typeof copy.providerStatuses
                    ] ?? provider.verification_status}
                  </Text>
                  <Text style={styles.welcomeStatus}>
                    {copy.publicationStatus}: {provider.publication_status}
                  </Text>
                  <Text style={styles.completion}>
                    {copy.profileCompletion.replace(
                      '{percent}',
                      String(provider.profile_completion),
                    )}
                  </Text>
                  <View style={styles.ratingRow}>
                    <Text style={styles.ratingStars}>
                      {provider.average_rating === null
                        ? '☆☆☆☆☆'
                        : '★'.repeat(Math.round(provider.average_rating)) +
                          '☆'.repeat(5 - Math.round(provider.average_rating))}
                    </Text>
                    <Text style={styles.ratingText}>
                      {provider.average_rating === null
                        ? 'No customer ratings yet'
                        : provider.average_rating.toFixed(1) +
                          ' / 5 · ' +
                          provider.review_count +
                          ' ' +
                          (provider.review_count === 1 ? 'review' : 'reviews')}
                    </Text>
                  </View>
                </View>
                {provider.verification_status !== 'verified' &&
                providerProfiles.find((item) => item.provider_id === provider.provider_id)
                  ?.application_id ? (
                  <Pressable
                    style={styles.verificationButton}
                    onPress={() => {
                      const applicationId = providerProfiles.find(
                        (item) => item.provider_id === provider.provider_id,
                      )?.application_id;
                      if (applicationId) {
                        router.push({
                          pathname: '/provider/verification/[id]',
                          params: { id: applicationId, language },
                        } as Href);
                      }
                    }}
                  >
                    <Text style={styles.verificationButtonText}>Continue verification</Text>
                  </Pressable>
                ) : null}
              </>
            ) : null}
            {marketplaceAccess?.free_launch_active ? (
              <View style={styles.freeLaunchCard}>
                <Text style={styles.freeLaunchTitle}>{copy.freeLaunchAccess}</Text>
                <Text style={styles.freeLaunchNote}>{copy.noPaymentDuringLaunch}</Text>
              </View>
            ) : marketplaceAccessError ? (
              <View style={styles.accessErrorCard}>
                <Text style={styles.accessErrorText}>{marketplaceAccessError}</Text>
              </View>
            ) : null}
            {providerProfiles.length > 1 ? (
              <View style={styles.providerSwitcher}>
                <Text style={styles.sectionTitle}>{copy.chooseProvider}</Text>
                {providerProfiles.map((item) => (
                  <Pressable
                    key={item.provider_id}
                    style={[
                      styles.providerChoice,
                      item.provider_id === provider?.provider_id && styles.providerChoiceActive,
                    ]}
                    onPress={() => void selectProviderProfile(item.provider_id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: item.provider_id === provider?.provider_id }}
                  >
                    <Text style={styles.providerChoiceName}>{item.professional_name}</Text>
                    <Text style={styles.providerChoiceMeta}>
                      {item.provider_type} · {item.publication_status}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View style={styles.metrics}>
              {metrics.map((metric, index) => (
                <View
                  key={metric.label}
                  style={[styles.metricCard, index === 0 && styles.metricPrimary]}
                >
                  <Text style={[styles.metricValue, index === 0 && styles.metricValuePrimary]}>
                    {metric.value}
                  </Text>
                  <Text style={[styles.metricLabel, index === 0 && styles.metricLabelPrimary]}>
                    {metric.label}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.quickActions}>
              <Pressable style={styles.quickActionCard} onPress={() => open('/provider/services')}>
                <Text style={styles.quickActionIcon}>＋</Text>
                <Text style={styles.quickActionTitle}>{copy.manageServices}</Text>
                <Text style={styles.quickActionHint}>Create and publish your services</Text>
              </Pressable>
              <Pressable style={styles.quickActionCard} onPress={() => open('/provider/portfolio')}>
                <Text style={styles.quickActionIcon}>▧</Text>
                <Text style={styles.quickActionTitle}>
                  {getTranslations(language).providerPortfolio.title}
                </Text>
                <Text style={styles.quickActionHint}>Upload photos of your work</Text>
              </Pressable>
            </View>

            {provider?.verification_status === 'verified' ? (
              <>
                <Pressable style={styles.primaryButton} onPress={() => open('/provider/requests')}>
                  <Text style={styles.primaryButtonText}>{copy.inbox}</Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => open('/provider/jobs')}>
                  <Text style={styles.secondaryButtonText}>{copy.jobs}</Text>
                </Pressable>
              </>
            ) : null}
            <Pressable style={styles.secondaryButton} onPress={() => open('/messages')}>
              <Text style={styles.secondaryButtonText}>
                {getTranslations(language).messaging.openInbox}
              </Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={openNotificationPreferences}>
              <Text style={styles.secondaryButtonText}>
                {getTranslations(language).notificationPreferences.title}
              </Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => open('/provider/profile')}>
              <Text style={styles.secondaryButtonText}>
                {getTranslations(language).providerProfile.title}
              </Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => open('/provider/coverage')}>
              <Text style={styles.secondaryButtonText}>{copy.manageCoverage}</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => open('/provider/profile')}>
              <Text style={styles.secondaryButtonText}>{copy.manageAvailability}</Text>
            </Pressable>
            <Pressable style={styles.secondaryButton} onPress={() => open('/provider/storefront')}>
              <Text style={styles.secondaryButtonText}>
                {getTranslations(language).providerMarketplace.dashboardStorefront}
              </Text>
            </Pressable>
            {provider?.provider_type === 'business' ? (
              <Pressable style={styles.secondaryButton} onPress={() => open('/provider/products')}>
                <Text style={styles.secondaryButtonText}>
                  {getTranslations(language).providerMarketplace.dashboardProducts}
                </Text>
              </Pressable>
            ) : null}
            {provider?.provider_type === 'restaurant' ? (
              <Pressable style={styles.secondaryButton} onPress={() => open('/provider/menu')}>
                <Text style={styles.secondaryButtonText}>
                  {getTranslations(language).providerMarketplace.dashboardMenu}
                </Text>
              </Pressable>
            ) : null}

            <Text style={styles.sectionTitle}>{copy.notifications}</Text>
            {notifications.length ? (
              notifications.map((notification) => (
                <View key={notification.id} style={styles.notificationCard}>
                  <Text style={styles.notificationTitle}>{notification.title}</Text>
                  <Text style={styles.notificationMessage}>{notification.message}</Text>
                  <Text style={styles.notificationDate}>
                    {new Date(notification.created_at).toLocaleString(
                      language === 'fr' ? 'fr-FR' : 'en',
                      {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      },
                    )}
                  </Text>
                </View>
              ))
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.muted}>{copy.noNotifications}</Text>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F8F5' },
  header: {
    paddingTop: 54,
    paddingHorizontal: 20,
    paddingBottom: 17,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5ECE6',
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  back: { color: '#16804A', fontSize: 15, fontWeight: '700' },
  languageOptions: { flexDirection: 'row', gap: 6 },
  languageOption: {
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 9,
    backgroundColor: '#FFFFFF',
  },
  languageActive: { backgroundColor: '#EAF6EE', borderColor: '#16804A' },
  languageText: { color: '#16804A', fontSize: 11, fontWeight: '800' },
  brand: { color: '#16804A', fontSize: 13, fontWeight: '800', letterSpacing: 1.5 },
  content: { padding: 20, paddingBottom: 45 },
  title: { color: '#15251A', fontSize: 28, fontWeight: '900' },
  subtitle: { color: '#66736A', fontSize: 15, lineHeight: 22, marginTop: 7, marginBottom: 20 },
  welcomeCard: {
    backgroundColor: '#EAF6EE',
    borderRadius: 14,
    padding: 16,
    marginBottom: 14,
  },
  profileCover: { width: '100%', height: 140, borderRadius: 10, marginBottom: 12 },
  providerIdentity: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  providerIdentityText: { flex: 1 },
  providerDescription: { color: '#536358', fontSize: 12, lineHeight: 18, marginTop: 4 },
  freeLaunchCard: {
    backgroundColor: '#E6F5F2',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#B9E4DC',
    padding: 15,
    marginBottom: 14,
  },
  freeLaunchTitle: { color: '#117E70', fontSize: 15, fontWeight: '900' },
  freeLaunchNote: { color: '#385D5B', lineHeight: 19, marginTop: 5 },
  accessErrorCard: {
    backgroundColor: '#FFF8DD',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#F1DE9B',
    padding: 13,
    marginBottom: 14,
  },
  accessErrorText: { color: '#735315', lineHeight: 19 },
  welcomeTitle: { color: '#15251A', fontSize: 18, fontWeight: '900' },
  welcomeStatus: { color: '#16804A', fontSize: 13, fontWeight: '700', marginTop: 8 },
  completion: { color: '#536358', fontSize: 13, marginTop: 7 },
  ratingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9 },
  ratingStars: { color: '#D18B16', fontSize: 17, fontWeight: '900', letterSpacing: 1 },
  ratingText: { color: '#526358', fontSize: 11, fontWeight: '700', flexShrink: 1 },
  verificationButton: {
    marginTop: 12,
    paddingVertical: 11,
    paddingHorizontal: 13,
    borderRadius: 10,
    backgroundColor: '#FFF4E5',
    alignSelf: 'flex-start',
  },
  verificationButtonText: { color: '#8A5200', fontSize: 12, fontWeight: '900' },
  quickActions: { flexDirection: 'row', gap: 10, marginBottom: 15 },
  quickActionCard: {
    flex: 1,
    minHeight: 112,
    padding: 13,
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE9E0',
  },
  quickActionIcon: { color: '#16804A', fontSize: 24, fontWeight: '900' },
  quickActionTitle: { color: '#15251A', fontSize: 13, fontWeight: '900', marginTop: 7 },
  quickActionHint: { color: '#68776D', fontSize: 10, lineHeight: 15, marginTop: 4 },
  providerSwitcher: { marginBottom: 15 },
  providerChoice: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 12,
    padding: 13,
    marginBottom: 8,
  },
  providerChoiceActive: { borderColor: '#16804A', backgroundColor: '#EAF6EE' },
  providerChoiceName: { color: '#15251A', fontSize: 14, fontWeight: '800' },
  providerChoiceMeta: { color: '#66736A', fontSize: 12, marginTop: 5 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 17 },
  metricCard: {
    width: '48%',
    minHeight: 106,
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 14,
    padding: 15,
    justifyContent: 'center',
  },
  metricPrimary: { backgroundColor: '#16804A', borderColor: '#16804A' },
  metricValue: { color: '#15251A', fontSize: 27, fontWeight: '900' },
  metricValuePrimary: { color: '#FFFFFF' },
  metricLabel: { color: '#66736A', fontSize: 13, lineHeight: 18, marginTop: 4, fontWeight: '600' },
  metricLabelPrimary: { color: '#EAF6EE' },
  primaryButton: {
    minHeight: 49,
    borderRadius: 12,
    backgroundColor: '#16804A',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  secondaryButton: {
    minHeight: 49,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#16804A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryButtonText: { color: '#16804A', fontSize: 14, fontWeight: '800' },
  sectionTitle: {
    color: '#15251A',
    fontSize: 19,
    fontWeight: '900',
    marginTop: 25,
    marginBottom: 12,
  },
  notificationCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 13,
    padding: 14,
    marginBottom: 10,
  },
  notificationTitle: { color: '#15251A', fontSize: 14, fontWeight: '800' },
  notificationMessage: { color: '#536358', fontSize: 13, lineHeight: 19, marginTop: 6 },
  notificationDate: { color: '#7B887E', fontSize: 11, marginTop: 8 },
  emptyCard: { backgroundColor: '#FFFFFF', padding: 16, borderRadius: 12 },
  center: { paddingVertical: 55, alignItems: 'center' },
  muted: { color: '#66736A', marginTop: 9 },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 12, padding: 15 },
  errorText: { color: '#8E2525', lineHeight: 21 },
  retryButton: { marginTop: 10, alignSelf: 'flex-start' },
  retryText: { color: '#16804A', fontWeight: '800' },
});

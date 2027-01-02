import { useCallback, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { supabase } from '../../lib/supabase';
import {
  listManagedProviderProfiles,
  providerDashboardPath,
  setActiveProviderProfileId,
  type ManagedProviderProfile,
} from '../../lib/providerProfiles';
import { getTranslations } from '../../lib/translations';
import ProfileAvatar from '../../components/ProfileAvatar';
import {
  ProviderWorkspaceShell,
  WorkspaceAction,
  WorkspaceEmptyState,
  WorkspaceMetric,
  WorkspaceSectionHeading,
  WorkspaceStatusBadge,
  workspaceStyles,
} from '../../components/ProviderWorkspaceShell';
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
  availability_status: 'available' | 'unavailable' | 'busy';
  publication_status: string;
  active_services: number;
  profile_completion: number;
  service_area_count: number;
  services: ProfessionalServiceSummary[];
  portfolio_urls: string[];
  weekly_availability: {
    id: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
  }[];
  average_rating: number | null;
  review_count: number;
};
type ProfessionalServiceSummary = {
  id: string;
  name: string;
  price: number | null;
  currencyCode: string | null;
  priceType: string;
};
type WorkingHour = {
  id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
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
          .select('id, professional_name, description, verification_status, availability_status')
          .eq('id', providerProfile.provider_id)
          .single();
        if (providerDetailsError) throw providerDetailsError;

        const [
          notificationResult,
          servicesResult,
          areaCountResult,
          hoursResult,
          accessResult,
          reviewsResult,
          storefrontResult,
          portfolioResult,
        ] = await Promise.all([
          supabase
            .from('notifications')
            .select('id, title, message, created_at')
            .eq('user_id', userResult.user.id)
            .order('created_at', { ascending: false })
            .limit(8),
          supabase
            .from('provider_services')
            .select('id, service_id, title, price, currency_id, price_type', { count: 'exact' })
            .eq('provider_id', providerProfile.provider_id)
            .eq('is_active', true)
            .order('created_at', { ascending: false })
            .limit(4),
          supabase
            .from('provider_service_areas')
            .select('id', { count: 'exact', head: true })
            .eq('provider_id', providerProfile.provider_id),
          supabase
            .from('provider_availability')
            .select('id, day_of_week, start_time, end_time')
            .eq('provider_id', providerProfile.provider_id)
            .order('day_of_week')
            .order('start_time')
            .limit(100),
          supabase.rpc('get_my_provider_marketplace_access', {
            p_provider_id: providerProfile.provider_id,
          }),
          supabase.rpc('provider_public_review_summary', {
            p_provider_id: providerProfile.provider_id,
          }),
          supabase
            .from('provider_storefronts')
            .select('cover_image_path')
            .eq('provider_id', providerProfile.provider_id)
            .maybeSingle(),
          supabase
            .from('provider_portfolio_items')
            .select('storage_path')
            .eq('provider_id', providerProfile.provider_id)
            .order('created_at', { ascending: false })
            .limit(4),
        ]);
        if (notificationResult.error) throw notificationResult.error;
        if (servicesResult.error) throw servicesResult.error;
        if (areaCountResult.error) throw areaCountResult.error;
        if (hoursResult.error) throw hoursResult.error;
        if (reviewsResult.error) throw reviewsResult.error;
        if (storefrontResult.error) throw storefrontResult.error;
        if (portfolioResult.error) throw portfolioResult.error;
        const serviceRows = servicesResult.data ?? [];
        const serviceIds = [...new Set(serviceRows.map((service) => service.service_id))];
        const currencyIds = [
          ...new Set(serviceRows.map((service) => service.currency_id).filter(Boolean)),
        ];
        const [serviceNamesResult, currencyCodesResult] = await Promise.all([
          serviceIds.length
            ? supabase.from('services').select('id, name').in('id', serviceIds)
            : Promise.resolve({ data: [], error: null }),
          currencyIds.length
            ? supabase.from('currencies').select('id, code').in('id', currencyIds)
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (serviceNamesResult.error) throw serviceNamesResult.error;
        if (currencyCodesResult.error) throw currencyCodesResult.error;
        const serviceNames = new Map(
          (serviceNamesResult.data ?? []).map((service) => [service.id, service.name]),
        );
        const currencyCodes = new Map(
          (currencyCodesResult.data ?? []).map((currency) => [currency.id, currency.code]),
        );
        const serviceSummaries: ProfessionalServiceSummary[] = serviceRows.map((service) => ({
          id: service.id,
          name: service.title || serviceNames.get(service.service_id) || '',
          price: service.price == null ? null : Number(service.price),
          currencyCode: service.currency_id
            ? (currencyCodes.get(service.currency_id) ?? null)
            : null,
          priceType: service.price_type,
        }));
        const workingHours = (hoursResult.data ?? []) as WorkingHour[];
        const [coverResult, portfolioResults] = await Promise.all([
          storefrontResult.data?.cover_image_path
            ? supabase.storage
                .from('marketplace-images')
                .createSignedUrl(storefrontResult.data.cover_image_path, 15 * 60)
            : Promise.resolve({ data: null, error: null }),
          Promise.all(
            (portfolioResult.data ?? []).map((item) =>
              supabase.storage
                .from('provider-portfolio')
                .createSignedUrl(item.storage_path, 15 * 60),
            ),
          ),
        ]);
        if (coverResult.error) throw coverResult.error;
        const portfolioFailure = portfolioResults.find((result) => result.error);
        if (portfolioFailure?.error) throw portfolioFailure.error;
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
        const activeServices = servicesResult.count ?? 0;
        const completionParts = [
          Boolean(providerDetails.professional_name.trim()),
          Boolean(providerDetails.description?.trim()),
          Boolean(profile.avatar_url),
          activeServices > 0,
          (areaCountResult.count ?? 0) > 0,
          workingHours.length > 0,
        ];
        const reviewSummary = reviewsResult.data?.[0] as
          { average_rating: number | null; review_count: number } | undefined;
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
          verification_status: providerDetails.verification_status,
          availability_status: providerDetails.availability_status,
          publication_status: providerProfile.publication_status,
          active_services: activeServices,
          profile_completion: Math.round(
            (completionParts.filter(Boolean).length / completionParts.length) * 100,
          ),
          service_area_count: areaCountResult.count ?? 0,
          services: serviceSummaries,
          portfolio_urls: portfolioResults.flatMap((result) =>
            result.data?.signedUrl ? [result.data.signedUrl] : [],
          ),
          weekly_availability: workingHours,
          average_rating:
            reviewSummary?.average_rating == null ? null : Number(reviewSummary.average_rating),
          review_count: Number(reviewSummary?.review_count ?? 0),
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

  const verificationLabel =
    provider &&
    copy.providerStatuses[provider.verification_status as keyof typeof copy.providerStatuses];
  const availabilityLabel =
    provider &&
    copy.availabilityStates[provider.availability_status as keyof typeof copy.availabilityStates];
  const publicationLabel =
    provider &&
    copy.publicationStates[provider.publication_status as keyof typeof copy.publicationStates];
  const activeJobCount = summary
    ? summary.accepted_jobs + summary.in_progress_jobs + summary.awaiting_confirmation_jobs
    : 0;
  const statusTone =
    provider?.verification_status === 'verified'
      ? 'success'
      : provider?.verification_status === 'rejected' ||
          provider?.verification_status === 'suspended'
        ? 'danger'
        : 'warning';

  function formatServicePrice(service: ProfessionalServiceSummary) {
    const pricingLabel =
      copy.servicePricing[service.priceType as keyof typeof copy.servicePricing] ??
      service.priceType;
    if (service.price === null || !Number.isFinite(service.price)) return pricingLabel;
    const amount = new Intl.NumberFormat(language === 'fr' ? 'fr-FR' : 'en', {
      maximumFractionDigits: 2,
    }).format(service.price);
    return `${pricingLabel} · ${amount}${service.currencyCode ? ` ${service.currencyCode}` : ''}`;
  }

  function formatWeekday(day: number) {
    return new Date(2023, 0, 1 + day).toLocaleDateString(language === 'fr' ? 'fr-FR' : 'en', {
      weekday: 'long',
    });
  }

  return (
    <ProviderWorkspaceShell
      title={copy.dashboardTitle}
      subtitle={copy.dashboardSubtitle}
      language={language}
      onLanguageChange={setLanguage}
      loading={loading}
      error={error}
      onRetry={() => void loadDashboard(requestedProviderId)}
    >
      {!loading && !error && provider ? (
        <>
          <View style={workspaceStyles.heroCard}>
            {provider.cover_url ? (
              <Image source={{ uri: provider.cover_url }} style={workspaceStyles.cover} />
            ) : null}
            <View style={workspaceStyles.identityRow}>
              <ProfileAvatar uri={provider.avatar_url} name={provider.name} size={72} />
              <View style={workspaceStyles.identityCopy}>
                <Text style={workspaceStyles.eyebrow}>{copy.workspaceEyebrow}</Text>
                <Text style={workspaceStyles.heroTitle}>{provider.name}</Text>
                <View style={workspaceStyles.badges}>
                  <WorkspaceStatusBadge
                    label={verificationLabel ?? provider.verification_status}
                    tone={statusTone}
                  />
                  <WorkspaceStatusBadge
                    label={availabilityLabel ?? provider.availability_status}
                    tone={provider.availability_status === 'available' ? 'success' : 'neutral'}
                  />
                </View>
              </View>
            </View>
            {provider.description ? (
              <Text style={workspaceStyles.body}>{provider.description}</Text>
            ) : null}
            <View style={workspaceStyles.metaRow}>
              <Text style={workspaceStyles.metaLabel}>{copy.publicationStatus}</Text>
              <Text style={workspaceStyles.metaValue}>
                {publicationLabel ?? provider.publication_status}
              </Text>
            </View>
            <View style={workspaceStyles.completionHeader}>
              <Text style={workspaceStyles.metaLabel}>
                {copy.profileCompletion.replace('{percent}', String(provider.profile_completion))}
              </Text>
            </View>
            <View
              style={workspaceStyles.progressTrack}
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: 100, now: provider.profile_completion }}
            >
              <View
                style={[workspaceStyles.progressFill, { width: `${provider.profile_completion}%` }]}
              />
            </View>
            <View style={workspaceStyles.ratingRow}>
              <Text style={workspaceStyles.ratingStars}>
                {provider.average_rating === null
                  ? '☆☆☆☆☆'
                  : '★'.repeat(Math.round(provider.average_rating)) +
                    '☆'.repeat(5 - Math.round(provider.average_rating))}
              </Text>
              <Text style={workspaceStyles.ratingText}>
                {provider.average_rating === null
                  ? copy.noRatings
                  : `${provider.average_rating.toFixed(1)} ${copy.ratingOutOf} · ${
                      provider.review_count === 1
                        ? copy.reviewCountOne.replace('{count}', '1')
                        : copy.reviewCount.replace('{count}', String(provider.review_count))
                    }`}
              </Text>
            </View>
          </View>

          {provider.verification_status !== 'verified' &&
          providerProfiles.find((item) => item.provider_id === provider.provider_id)
            ?.application_id ? (
            <Pressable
              style={workspaceStyles.verificationAction}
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
              accessibilityRole="button"
            >
              <Text style={workspaceStyles.verificationActionText}>
                {copy.continueVerification}
              </Text>
            </Pressable>
          ) : null}

          {marketplaceAccess?.free_launch_active ? (
            <View style={workspaceStyles.noticeCard}>
              <Text style={workspaceStyles.cardTitle}>{copy.freeLaunchAccess}</Text>
              <Text style={workspaceStyles.body}>{copy.noPaymentDuringLaunch}</Text>
            </View>
          ) : marketplaceAccessError ? (
            <View style={workspaceStyles.noticeCard}>
              <Text style={workspaceStyles.body}>{marketplaceAccessError}</Text>
            </View>
          ) : null}

          {providerProfiles.length > 1 ? (
            <View style={workspaceStyles.section}>
              <WorkspaceSectionHeading title={copy.chooseProvider} />
              {providerProfiles.map((item) => (
                <Pressable
                  key={item.provider_id}
                  style={[
                    workspaceStyles.providerChoice,
                    item.provider_id === provider.provider_id &&
                      workspaceStyles.providerChoiceActive,
                  ]}
                  onPress={() => void selectProviderProfile(item.provider_id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: item.provider_id === provider.provider_id }}
                >
                  <Text style={workspaceStyles.actionTitle}>{item.professional_name}</Text>
                  <Text style={workspaceStyles.body}>
                    {copy.providerTypes[item.provider_type as keyof typeof copy.providerTypes] ??
                      item.provider_type}{' '}
                    ·{' '}
                    {copy.publicationStates[
                      item.publication_status as keyof typeof copy.publicationStates
                    ] ?? item.publication_status}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.activitySection} />
            {summary ? (
              <View style={workspaceStyles.metrics}>
                <WorkspaceMetric
                  label={copy.pendingRequests}
                  value={summary.pending_requests}
                  tone={summary.pending_requests ? 'warning' : 'default'}
                />
                <WorkspaceMetric label={copy.activeJobs} value={activeJobCount} tone="primary" />
                <WorkspaceMetric label={copy.completedJobs} value={summary.completed_jobs} />
                <WorkspaceMetric label={copy.activeServices} value={provider.active_services} />
              </View>
            ) : (
              <WorkspaceEmptyState message={copy.activityRequiresVerification} />
            )}
          </View>

          {provider.verification_status === 'verified' ? (
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                title={copy.requestsAction}
                detail={copy.requestsActionDetail}
                onPress={() => open('/provider/requests')}
                icon="!"
                badge={summary?.pending_requests ? String(summary.pending_requests) : undefined}
                highlighted={Boolean(summary?.pending_requests)}
              />
              <WorkspaceAction
                title={copy.jobsAction}
                detail={copy.jobsActionDetail}
                onPress={() => open('/provider/jobs')}
                icon="✓"
              />
            </View>
          ) : null}

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.serviceSection} />
            {provider.services.length ? (
              provider.services.map((service) => (
                <View key={service.id} style={workspaceStyles.listRow}>
                  <View style={workspaceStyles.listRowCopy}>
                    <Text style={workspaceStyles.actionTitle}>{service.name || copy.service}</Text>
                    <Text style={workspaceStyles.body}>{formatServicePrice(service)}</Text>
                  </View>
                </View>
              ))
            ) : (
              <WorkspaceEmptyState message={copy.noServices} />
            )}
            {provider.active_services > provider.services.length ? (
              <Text style={workspaceStyles.caption}>
                {provider.active_services - provider.services.length} {copy.moreServices}
              </Text>
            ) : null}
            <WorkspaceAction
              title={copy.manageServices}
              detail={copy.servicesActionDetail}
              onPress={() => open('/provider/services')}
              icon="+"
            />
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.portfolioSection} />
            {provider.portfolio_urls.length ? (
              <View style={workspaceStyles.portfolioGallery}>
                {provider.portfolio_urls.map((uri) => (
                  <Image
                    key={uri}
                    source={{ uri }}
                    style={workspaceStyles.portfolioImage}
                    accessibilityLabel={copy.portfolioAction}
                  />
                ))}
              </View>
            ) : (
              <WorkspaceEmptyState message={copy.noPortfolio} />
            )}
            <WorkspaceAction
              title={copy.portfolioAction}
              detail={copy.portfolioActionDetail}
              onPress={() => open('/provider/portfolio')}
              icon="▧"
            />
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.availabilitySection} />
            <View style={workspaceStyles.metrics}>
              <WorkspaceMetric label={copy.serviceCoverage} value={provider.service_area_count} />
              <WorkspaceMetric
                label={copy.weeklyAvailability}
                value={provider.weekly_availability.length}
              />
            </View>
            {provider.weekly_availability.length ? (
              provider.weekly_availability.map((hour) => (
                <View key={hour.id} style={workspaceStyles.scheduleRow}>
                  <Text style={workspaceStyles.scheduleDay}>{formatWeekday(hour.day_of_week)}</Text>
                  <Text style={workspaceStyles.scheduleTime}>
                    {hour.start_time.slice(0, 5)}–{hour.end_time.slice(0, 5)}
                  </Text>
                </View>
              ))
            ) : (
              <WorkspaceEmptyState message={copy.noAvailability} />
            )}
            {provider.service_area_count === 0 ? (
              <WorkspaceEmptyState message={copy.noCoverage} />
            ) : null}
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                title={copy.manageAvailability}
                detail={copy.profileActionDetail}
                onPress={() => open('/provider/profile')}
                icon="◷"
              />
              <WorkspaceAction
                title={copy.manageCoverage}
                detail={copy.coverageActionDetail}
                onPress={() => open('/provider/coverage')}
                icon="⌖"
              />
            </View>
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.profileSection} />
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                title={copy.profileAction}
                detail={copy.profileActionDetail}
                onPress={() => open('/provider/profile')}
                icon="✎"
              />
              <WorkspaceAction
                title={copy.messagesAction}
                detail={copy.messagesActionDetail}
                onPress={() => open('/messages')}
                icon="✉"
              />
              <WorkspaceAction
                title={getTranslations(language).notificationPreferences.title}
                detail={copy.notifications}
                onPress={openNotificationPreferences}
                icon="•"
              />
            </View>
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.notifications} />
            {notifications.length ? (
              notifications.map((notification) => (
                <View key={notification.id} style={workspaceStyles.notificationCard}>
                  <Text style={workspaceStyles.actionTitle}>{notification.title}</Text>
                  <Text style={workspaceStyles.body}>{notification.message}</Text>
                  <Text style={workspaceStyles.caption}>
                    {new Date(notification.created_at).toLocaleString(
                      language === 'fr' ? 'fr-FR' : 'en',
                      { dateStyle: 'medium', timeStyle: 'short' },
                    )}
                  </Text>
                </View>
              ))
            ) : (
              <WorkspaceEmptyState message={copy.noNotifications} />
            )}
          </View>
        </>
      ) : null}
    </ProviderWorkspaceShell>
  );
}

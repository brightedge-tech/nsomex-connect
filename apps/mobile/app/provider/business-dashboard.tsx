import { useCallback, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { resolveActiveProviderProfileId } from '../../lib/providerProfiles';
import {
  ProviderWorkspaceShell,
  WorkspaceEmptyState,
  WorkspaceAction,
  WorkspaceMetric,
  WorkspaceSectionHeading,
  WorkspaceStatusBadge,
  workspaceStyles,
} from '../../components/ProviderWorkspaceShell';
import { getTranslations } from '../../lib/translations';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type BusinessSummary = {
  providerId: string;
  name: string;
  verificationStatus: string;
  publicationStatus: string;
  productCount: number;
  availableProductCount: number;
  enquiryCount: number;
  serviceCount: number;
  activeBookingCount: number;
  address: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  galleryUrls: string[];
  category: string | null;
  operatingHours: {
    id: string;
    day_of_week: number;
    start_time: string;
    end_time: string;
    is_available: boolean;
  }[];
};

export default function BusinessDashboardScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    providerId?: string | string[];
  }>();
  const requestedProviderId = Array.isArray(params.providerId)
    ? params.providerId[0]
    : params.providerId;
  const [language, setLanguage] = usePersistentLanguage(
    Array.isArray(params.language) ? params.language[0] : params.language,
  );
  const copy = getTranslations(language).accountExperiences;
  const [summary, setSummary] = useState<BusinessSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const [
        profileResult,
        storefrontResult,
        productsResult,
        availableResult,
        inquiryResult,
        servicesResult,
        bookingsResult,
        portfolioResult,
        availabilityResult,
      ] = await Promise.all([
        supabase
          .from('provider_profiles')
          .select('professional_name, verification_status')
          .eq('id', providerId)
          .single(),
        supabase
          .from('provider_storefronts')
          .select(
            'provider_type, publication_status, category_id, business_address, logo_path, cover_image_path',
          )
          .eq('provider_id', providerId)
          .single(),
        supabase
          .from('provider_products')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId),
        supabase
          .from('provider_products')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .eq('publication_status', 'published')
          .neq('stock_status', 'out_of_stock'),
        supabase
          .from('marketplace_inquiries')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .eq('inquiry_type', 'product'),
        supabase
          .from('provider_services')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .eq('is_active', true),
        supabase
          .from('bookings')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .in('status', [
            'pending',
            'accepted',
            'provider_on_way',
            'arrived',
            'in_progress',
            'provider_completed',
          ]),
        supabase
          .from('provider_portfolio_items')
          .select('storage_path')
          .eq('provider_id', providerId)
          .order('created_at', { ascending: false })
          .limit(4),
        supabase
          .from('provider_availability')
          .select('id, day_of_week, start_time, end_time, is_available')
          .eq('provider_id', providerId)
          .order('day_of_week')
          .order('start_time'),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (storefrontResult.error) throw storefrontResult.error;
      if (productsResult.error) throw productsResult.error;
      if (availableResult.error) throw availableResult.error;
      if (inquiryResult.error) throw inquiryResult.error;
      if (servicesResult.error) throw servicesResult.error;
      if (bookingsResult.error) throw bookingsResult.error;
      if (portfolioResult.error) throw portfolioResult.error;
      if (availabilityResult.error) throw availabilityResult.error;
      if (storefrontResult.data.provider_type !== 'business') {
        throw new Error(copy.loadError);
      }
      const categoryResult = storefrontResult.data.category_id
        ? await supabase
            .from('service_categories')
            .select('name')
            .eq('id', storefrontResult.data.category_id)
            .maybeSingle()
        : { data: null, error: null };
      if (categoryResult.error) throw categoryResult.error;
      const [logoResult, coverResult, galleryResults] = await Promise.all([
        storefrontResult.data.logo_path
          ? supabase.storage
              .from('marketplace-images')
              .createSignedUrl(storefrontResult.data.logo_path, 15 * 60)
          : Promise.resolve({ data: null, error: null }),
        storefrontResult.data.cover_image_path
          ? supabase.storage
              .from('marketplace-images')
              .createSignedUrl(storefrontResult.data.cover_image_path, 15 * 60)
          : Promise.resolve({ data: null, error: null }),
        Promise.all(
          (portfolioResult.data ?? []).map((item) =>
            supabase.storage.from('provider-portfolio').createSignedUrl(item.storage_path, 15 * 60),
          ),
        ),
      ]);
      if (logoResult.error) throw logoResult.error;
      if (coverResult.error) throw coverResult.error;
      const galleryFailure = galleryResults.find((result) => result.error);
      if (galleryFailure?.error) throw galleryFailure.error;
      setSummary({
        providerId,
        name: profileResult.data.professional_name,
        verificationStatus: profileResult.data.verification_status,
        publicationStatus: storefrontResult.data.publication_status,
        productCount: productsResult.count ?? 0,
        availableProductCount: availableResult.count ?? 0,
        enquiryCount: inquiryResult.count ?? 0,
        serviceCount: servicesResult.count ?? 0,
        activeBookingCount: bookingsResult.count ?? 0,
        address: storefrontResult.data.business_address,
        logoUrl: logoResult.data?.signedUrl ?? null,
        coverUrl: coverResult.data?.signedUrl ?? null,
        galleryUrls: galleryResults.flatMap((result) =>
          result.data?.signedUrl ? [result.data.signedUrl] : [],
        ),
        category: categoryResult.data?.name ?? null,
        operatingHours: availabilityResult.data ?? [],
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError, requestedProviderId]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
    }, [loadDashboard]),
  );

  function open(pathname: string) {
    router.push({
      pathname,
      params: { language, providerId: summary?.providerId ?? requestedProviderId },
    } as unknown as Href);
  }

  const days = getTranslations(language).providerProfile.days;
  const verificationLabels = {
    verified: copy.verified,
    pending: copy.pending,
    under_review: copy.underReview,
    rejected: copy.rejectedStatus,
    suspended: copy.suspendedStatus,
  };
  const publicationLabels = {
    draft: copy.draft,
    published: copy.published,
  };

  return (
    <ProviderWorkspaceShell
      title={copy.businessTitle}
      subtitle={copy.businessSubtitle}
      language={language}
      onLanguageChange={setLanguage}
      loading={loading}
      error={error}
      onRetry={() => void loadDashboard()}
    >
      {summary && !loading && !error ? (
        <>
          <View style={[workspaceStyles.card, styles.hero]}>
            {summary.coverUrl ? (
              <Image
                source={{ uri: summary.coverUrl }}
                style={styles.cover}
                accessibilityLabel={copy.businessTitle}
              />
            ) : (
              <View style={styles.coverPlaceholder}>
                <Text style={styles.coverInitial}>{summary.name.slice(0, 1).toUpperCase()}</Text>
              </View>
            )}
            <View style={styles.identity}>
              {summary.logoUrl ? (
                <Image
                  source={{ uri: summary.logoUrl }}
                  style={styles.logo}
                  accessibilityLabel={copy.businessTitle}
                />
              ) : (
                <View style={styles.logoPlaceholder}>
                  <Text style={styles.logoInitial}>{summary.name.slice(0, 1).toUpperCase()}</Text>
                </View>
              )}
              <View style={styles.identityCopy}>
                <Text style={workspaceStyles.cardTitle}>{summary.name}</Text>
                {summary.category ? (
                  <Text style={workspaceStyles.body}>{summary.category}</Text>
                ) : null}
              </View>
            </View>
            <View style={styles.badges}>
              <WorkspaceStatusBadge
                label={
                  `${copy.businessVerification}: ` +
                  (verificationLabels[
                    summary.verificationStatus as keyof typeof verificationLabels
                  ] ?? summary.verificationStatus)
                }
                tone={summary.verificationStatus === 'verified' ? 'success' : 'warning'}
              />
              <WorkspaceStatusBadge
                label={
                  publicationLabels[summary.publicationStatus as keyof typeof publicationLabels] ??
                  summary.publicationStatus
                }
                tone={summary.publicationStatus === 'published' ? 'success' : 'neutral'}
              />
            </View>
            {summary.address ? (
              <Text style={workspaceStyles.body}>
                {copy.businessAddress}: {summary.address}
              </Text>
            ) : null}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.businessTitle} />
            <View style={workspaceStyles.metrics}>
              <WorkspaceMetric label={copy.businessProducts} value={summary.productCount} />
              <WorkspaceMetric label={copy.available} value={summary.availableProductCount} />
              <WorkspaceMetric label={copy.businessEnquiries} value={summary.enquiryCount} />
              <WorkspaceMetric
                label={copy.businessBookingsMetric}
                value={summary.activeBookingCount}
              />
              <WorkspaceMetric label={copy.businessServices} value={summary.serviceCount} />
            </View>
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.businessHours} />
            {summary.operatingHours.length ? (
              summary.operatingHours.map((hour) => (
                <View key={hour.id} style={styles.hourRow}>
                  <Text style={styles.hourDay}>{days[hour.day_of_week]}</Text>
                  <Text style={styles.hourTime}>
                    {hour.start_time.slice(0, 5)}–{hour.end_time.slice(0, 5)}
                  </Text>
                  {!hour.is_available ? (
                    <Text style={styles.hourUnavailable}>{copy.unavailable}</Text>
                  ) : null}
                </View>
              ))
            ) : (
              <WorkspaceEmptyState message={copy.businessNoHours} />
            )}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.businessGallery} />
            {summary.galleryUrls.length ? (
              <View style={styles.gallery}>
                {summary.galleryUrls.map((uri) => (
                  <Image key={uri} source={{ uri }} style={styles.galleryImage} />
                ))}
              </View>
            ) : (
              <WorkspaceEmptyState message={copy.businessNoGallery} />
            )}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.businessInteractions} />
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                icon="⌂"
                title={copy.businessStorefront}
                detail={copy.open}
                onPress={() => open('/provider/storefront')}
              />
              <WorkspaceAction
                icon="▦"
                title={copy.businessProducts}
                detail={copy.open}
                onPress={() => open('/provider/products')}
              />
              <WorkspaceAction
                icon="◇"
                title={copy.businessServices}
                detail={copy.open}
                onPress={() => open('/provider/services')}
              />
              <WorkspaceAction
                icon="✉"
                title={copy.businessEnquiries}
                detail={copy.open}
                badge={summary.enquiryCount ? String(summary.enquiryCount) : undefined}
                highlighted={summary.enquiryCount > 0}
                onPress={() => open('/messages')}
              />
              <WorkspaceAction
                icon="▤"
                title={copy.businessBookings}
                detail={copy.open}
                badge={summary.activeBookingCount ? String(summary.activeBookingCount) : undefined}
                onPress={() => open('/provider/jobs')}
              />
              <WorkspaceAction
                icon="▧"
                title={copy.businessGallery}
                detail={copy.open}
                onPress={() => open('/provider/portfolio')}
              />
              <WorkspaceAction
                icon="◉"
                title={copy.businessProfile}
                detail={copy.open}
                onPress={() => open('/provider/profile')}
              />
            </View>
          </View>
        </>
      ) : null}
    </ProviderWorkspaceShell>
  );
}

const styles = {
  hero: { overflow: 'hidden' as const, padding: 14 },
  cover: { borderRadius: 13, height: 150, width: '100%' as const },
  coverPlaceholder: {
    alignItems: 'center' as const,
    backgroundColor: '#E8F3EC',
    borderRadius: 13,
    height: 120,
    justifyContent: 'center' as const,
  },
  coverInitial: { color: '#16804A', fontSize: 50, fontWeight: '900' as const, opacity: 0.55 },
  identity: {
    alignItems: 'center' as const,
    flexDirection: 'row' as const,
    gap: 13,
    marginTop: 14,
  },
  identityCopy: { flex: 1 },
  logo: { borderColor: '#FFFFFF', borderRadius: 15, borderWidth: 3, height: 70, width: 70 },
  logoPlaceholder: {
    alignItems: 'center' as const,
    backgroundColor: '#E8F3EC',
    borderRadius: 15,
    height: 70,
    justifyContent: 'center' as const,
    width: 70,
  },
  logoInitial: { color: '#16804A', fontSize: 28, fontWeight: '900' as const },
  badges: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 12 },
  hourRow: {
    alignItems: 'center' as const,
    borderBottomColor: '#EEF2F1',
    borderBottomWidth: 1,
    flexDirection: 'row' as const,
    gap: 8,
    minHeight: 42,
  },
  hourDay: { color: '#143A32', flex: 1, fontSize: 12, fontWeight: '800' as const },
  hourTime: { color: '#536B69', fontSize: 12, fontWeight: '700' as const },
  hourUnavailable: { color: '#9A332B', fontSize: 10, fontWeight: '800' as const },
  gallery: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  galleryImage: { aspectRatio: 1, borderRadius: 12, width: '30%' as const },
};

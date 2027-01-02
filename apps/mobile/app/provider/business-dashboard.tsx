import { useCallback, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { supabase } from '../../lib/supabase';
import { resolveActiveProviderProfileId } from '../../lib/providerProfiles';
import {
  ProviderWorkspaceShell,
  WorkspaceAction,
  workspaceStyles,
} from '../../components/ProviderWorkspaceShell';
import { getTranslations } from '../../lib/translations';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type BusinessSummary = {
  name: string;
  publicationStatus: string;
  productCount: number;
  availableProductCount: number;
  enquiryCount: number;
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
        portfolioResult,
        availabilityResult,
      ] = await Promise.all([
        supabase
          .from('provider_profiles')
          .select('professional_name')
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
          .eq('provider_id', providerId),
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
        name: profileResult.data.professional_name,
        publicationStatus: storefrontResult.data.publication_status,
        productCount: productsResult.count ?? 0,
        availableProductCount: availableResult.count ?? 0,
        enquiryCount: inquiryResult.count ?? 0,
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
      params: { language, providerId: requestedProviderId },
    } as unknown as Href);
  }

  const days = getTranslations(language).providerProfile.days;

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
      {summary ? (
        <>
          <View style={workspaceStyles.card}>
            {summary.coverUrl ? (
              <Image
                source={{ uri: summary.coverUrl }}
                style={styles.cover}
                accessibilityLabel={copy.businessTitle}
              />
            ) : null}
            {summary.logoUrl ? (
              <Image
                source={{ uri: summary.logoUrl }}
                style={styles.logo}
                accessibilityLabel={copy.businessTitle}
              />
            ) : null}
            <Text style={workspaceStyles.cardTitle}>{summary.name}</Text>
            {summary.address ? (
              <Text style={workspaceStyles.body}>
                {copy.businessAddress}: {summary.address}
              </Text>
            ) : null}
            {summary.category ? (
              <Text style={workspaceStyles.body}>
                {copy.businessCategory}: {summary.category}
              </Text>
            ) : null}
            <Text style={workspaceStyles.statusText}>{copy.businessHours}</Text>
            {summary.operatingHours.length ? (
              summary.operatingHours.map((hour) => (
                <Text key={hour.id} style={workspaceStyles.body}>
                  {days[hour.day_of_week]} · {hour.start_time.slice(0, 5)}–
                  {hour.end_time.slice(0, 5)}
                  {!hour.is_available ? ` · ${copy.unavailable}` : ''}
                </Text>
              ))
            ) : (
              <Text style={workspaceStyles.body}>{copy.businessNoHours}</Text>
            )}
            <Text style={workspaceStyles.statusText}>
              {language === 'fr' ? 'Vitrine : ' : 'Storefront: '}
              {summary.publicationStatus === 'published'
                ? copy.published
                : summary.publicationStatus === 'draft'
                  ? copy.draft
                  : summary.publicationStatus}
            </Text>
            <View style={workspaceStyles.metrics}>
              <Metric label={copy.businessProducts} value={summary.productCount} />
              <Metric label={copy.available} value={summary.availableProductCount} />
              <Metric label={copy.businessEnquiries} value={summary.enquiryCount} />
            </View>
            {summary.galleryUrls.length ? (
              <View style={styles.gallery}>
                {summary.galleryUrls.map((uri) => (
                  <Image key={uri} source={{ uri }} style={styles.galleryImage} />
                ))}
              </View>
            ) : null}
          </View>
          <View style={workspaceStyles.card}>
            <Text style={workspaceStyles.cardTitle}>
              {language === 'fr' ? 'Gérer votre activité' : 'Manage your business'}
            </Text>
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                title={copy.businessStorefront}
                detail={copy.open}
                onPress={() => open('/provider/storefront')}
              />
              <WorkspaceAction
                title={copy.businessProducts}
                detail={copy.open}
                onPress={() => open('/provider/products')}
              />
              <WorkspaceAction
                title={copy.businessServices}
                detail={copy.open}
                onPress={() => open('/provider/services')}
              />
              <WorkspaceAction
                title={copy.businessEnquiries}
                detail={copy.open}
                onPress={() => open('/messages')}
              />
              <WorkspaceAction
                title={copy.businessBookings}
                detail={copy.open}
                onPress={() => open('/provider/jobs')}
              />
              <WorkspaceAction
                title={copy.businessGallery}
                detail={copy.open}
                onPress={() => open('/provider/portfolio')}
              />
              <WorkspaceAction
                title={language === 'fr' ? 'Profil et services' : 'Profile and services'}
                detail={copy.open}
                onPress={() => open('/provider/profile')}
              />
            </View>
            <Text style={workspaceStyles.body}>{copy.businessInteractions}</Text>
          </View>
        </>
      ) : null}
    </ProviderWorkspaceShell>
  );
}

const styles = {
  cover: { width: '100%' as const, height: 150, borderRadius: 10, marginBottom: 12 },
  logo: { width: 64, height: 64, borderRadius: 12, marginBottom: 10 },
  gallery: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 12 },
  galleryImage: { width: 78, height: 78, borderRadius: 9 },
};

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <View style={workspaceStyles.metric}>
      <Text style={workspaceStyles.metricValue}>{value}</Text>
      <Text style={workspaceStyles.metricLabel}>{label}</Text>
    </View>
  );
}

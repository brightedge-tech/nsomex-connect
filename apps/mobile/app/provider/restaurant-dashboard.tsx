import { useCallback, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import {
  ProviderWorkspaceShell,
  WorkspaceEmptyState,
  WorkspaceAction,
  WorkspaceMetric,
  WorkspaceSectionHeading,
  WorkspaceStatusBadge,
  workspaceStyles,
} from '../../components/ProviderWorkspaceShell';
import { supabase } from '../../lib/supabase';
import { resolveActiveProviderProfileId } from '../../lib/providerProfiles';
import { isRestaurantOrderSchemaMissing } from '../../lib/restaurantOrders';
import { getTranslations } from '../../lib/translations';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type RestaurantSummary = {
  id: string;
  name: string;
  verificationStatus: string;
  publicationStatus: string;
  availabilityStatus: 'available' | 'unavailable' | 'busy';
  menuCount: number;
  availableItemCount: number;
  activeOrderCount: number;
  incomingOrderCount: number;
  completedOrderCount: number;
  salesByCurrency: string[];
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
  ordersEnabled: boolean;
  salesSummaryEnabled: boolean;
};

export default function RestaurantDashboardScreen() {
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
  const [restaurant, setRestaurant] = useState<RestaurantSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const [
        profileResult,
        storefrontResult,
        menuResult,
        availableMenuResult,
        orderResult,
        incomingOrderResult,
        salesResult,
        portfolioResult,
        availabilityResult,
      ] = await Promise.all([
        supabase
          .from('provider_profiles')
          .select('professional_name, availability_status, verification_status')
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
          .from('restaurant_menu_items')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId),
        supabase
          .from('restaurant_menu_items')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .eq('publication_status', 'published')
          .eq('availability_status', 'available')
          .eq('pricing_type', 'fixed'),
        supabase
          .from('restaurant_orders')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .in('status', ['received', 'accepted', 'preparing', 'ready']),
        supabase
          .from('restaurant_orders')
          .select('id', { count: 'exact', head: true })
          .eq('provider_id', providerId)
          .eq('status', 'received'),
        supabase.rpc('get_my_restaurant_sales_summary', { p_provider_id: providerId }),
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
      if (menuResult.error) throw menuResult.error;
      if (availableMenuResult.error) throw availableMenuResult.error;
      const ordersEnabled = !orderResult.error && !incomingOrderResult.error;
      const salesSummaryEnabled = !salesResult.error;
      for (const orderError of [orderResult.error, incomingOrderResult.error, salesResult.error]) {
        if (orderError && !isRestaurantOrderSchemaMissing(orderError)) throw orderError;
      }
      if (portfolioResult.error) throw portfolioResult.error;
      if (availabilityResult.error) throw availabilityResult.error;
      if (storefrontResult.data.provider_type !== 'restaurant') {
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
      const salesSummary = (salesResult.data ?? []) as {
        currency_code: string;
        completed_orders: number;
        gross_sales: number;
      }[];
      setRestaurant({
        id: providerId,
        name: profileResult.data.professional_name,
        verificationStatus: profileResult.data.verification_status,
        publicationStatus: storefrontResult.data.publication_status,
        availabilityStatus: profileResult.data.availability_status,
        menuCount: menuResult.count ?? 0,
        availableItemCount: availableMenuResult.count ?? 0,
        activeOrderCount: orderResult.count ?? 0,
        incomingOrderCount: incomingOrderResult.count ?? 0,
        completedOrderCount: salesSummaryEnabled
          ? salesSummary.reduce((count, row) => count + Number(row.completed_orders), 0)
          : 0,
        salesByCurrency: salesSummaryEnabled
          ? salesSummary.map(
              (row) =>
                `${row.currency_code} ${Number(row.gross_sales).toLocaleString(
                  language === 'fr' ? 'fr-FR' : 'en-US',
                  { maximumFractionDigits: 2 },
                )}`,
            )
          : [],
        address: storefrontResult.data.business_address,
        logoUrl: logoResult.data?.signedUrl ?? null,
        coverUrl: coverResult.data?.signedUrl ?? null,
        galleryUrls: galleryResults.flatMap((result) =>
          result.data?.signedUrl ? [result.data.signedUrl] : [],
        ),
        category: categoryResult.data?.name ?? null,
        operatingHours: availabilityResult.data ?? [],
        ordersEnabled,
        salesSummaryEnabled,
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError, language, requestedProviderId]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
    }, [loadDashboard]),
  );

  function open(pathname: string) {
    router.push({
      pathname,
      params: { language, providerId: restaurant?.id ?? requestedProviderId },
    } as unknown as Href);
  }

  async function toggleAvailability() {
    if (!restaurant || savingAvailability) return;
    setSavingAvailability(true);
    setError('');
    setNotice('');
    const nextAvailability =
      restaurant.availabilityStatus === 'available' ? 'unavailable' : 'available';
    try {
      const { error: updateError } = await supabase
        .from('provider_profiles')
        .update({ availability_status: nextAvailability })
        .eq('id', restaurant.id);
      if (updateError) throw updateError;
      setRestaurant({ ...restaurant, availabilityStatus: nextAvailability });
      setNotice(
        nextAvailability === 'available'
          ? copy.restaurantAcceptingOrders
          : copy.restaurantNotAcceptingOrders,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.saveError);
    } finally {
      setSavingAvailability(false);
    }
  }

  const acceptingOrders = restaurant?.availabilityStatus === 'available';
  const days = getTranslations(language).providerProfile.days;
  const verificationLabels = {
    verified: copy.verified,
    pending: copy.pending,
    under_review: copy.underReview,
    rejected: copy.rejectedStatus,
    suspended: copy.suspendedStatus,
  };
  const publicationLabels = { draft: copy.draft, published: copy.published };
  const availabilityLabel = restaurant
    ? restaurant.availabilityStatus === 'available'
      ? copy.restaurantAcceptingOrders
      : restaurant.availabilityStatus === 'busy'
        ? copy.restaurantBusy
        : copy.restaurantNotAcceptingOrders
    : '';

  return (
    <ProviderWorkspaceShell
      title={copy.restaurantTitle}
      subtitle={copy.restaurantSubtitle}
      language={language}
      onLanguageChange={setLanguage}
      loading={loading}
      error={error}
      onRetry={() => void loadDashboard()}
    >
      {restaurant && !loading && !error ? (
        <>
          <View style={[workspaceStyles.card, styles.hero]}>
            {restaurant.coverUrl ? (
              <Image
                source={{ uri: restaurant.coverUrl }}
                style={styles.cover}
                accessibilityLabel={copy.restaurantTitle}
              />
            ) : (
              <View style={styles.coverPlaceholder}>
                <Text style={styles.coverInitial}>{restaurant.name.slice(0, 1).toUpperCase()}</Text>
              </View>
            )}
            <View style={styles.identity}>
              {restaurant.logoUrl ? (
                <Image
                  source={{ uri: restaurant.logoUrl }}
                  style={styles.logo}
                  accessibilityLabel={copy.restaurantTitle}
                />
              ) : (
                <View style={styles.logoPlaceholder}>
                  <Text style={styles.logoInitial}>
                    {restaurant.name.slice(0, 1).toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={styles.identityCopy}>
                <Text style={workspaceStyles.cardTitle}>{restaurant.name}</Text>
                {restaurant.category ? (
                  <Text style={workspaceStyles.body}>{restaurant.category}</Text>
                ) : null}
              </View>
            </View>
            <View style={styles.badges}>
              <WorkspaceStatusBadge
                label={
                  `${copy.restaurantVerification}: ` +
                  (verificationLabels[
                    restaurant.verificationStatus as keyof typeof verificationLabels
                  ] ?? restaurant.verificationStatus)
                }
                tone={restaurant.verificationStatus === 'verified' ? 'success' : 'warning'}
              />
              <WorkspaceStatusBadge
                label={availabilityLabel}
                tone={
                  restaurant.availabilityStatus === 'available'
                    ? 'success'
                    : restaurant.availabilityStatus === 'busy'
                      ? 'warning'
                      : 'neutral'
                }
              />
              <WorkspaceStatusBadge
                label={
                  publicationLabels[
                    restaurant.publicationStatus as keyof typeof publicationLabels
                  ] ?? restaurant.publicationStatus
                }
                tone={restaurant.publicationStatus === 'published' ? 'success' : 'neutral'}
              />
            </View>
            {restaurant.address ? (
              <Text style={workspaceStyles.body}>
                {copy.restaurantAddress}: {restaurant.address}
              </Text>
            ) : null}
            <Pressable
              style={[
                workspaceStyles.primaryButton,
                styles.availabilityButton,
                !acceptingOrders && styles.availabilityButtonPaused,
              ]}
              onPress={() => void toggleAvailability()}
              disabled={savingAvailability}
              accessibilityRole="button"
              accessibilityLabel={
                acceptingOrders ? copy.restaurantGoOffline : copy.restaurantGoOnline
              }
            >
              <Text style={workspaceStyles.primaryButtonText}>
                {savingAvailability
                  ? copy.loading
                  : acceptingOrders
                    ? copy.restaurantGoOffline
                    : copy.restaurantGoOnline}
              </Text>
            </Pressable>
            {notice ? <Text style={workspaceStyles.body}>{notice}</Text> : null}
          </View>

          <View style={[workspaceStyles.card, styles.incomingCard]}>
            <WorkspaceSectionHeading
              title={copy.restaurantIncomingOrders}
              subtitle={copy.restaurantQueueHint}
            />
            {restaurant.ordersEnabled ? (
              <WorkspaceMetric
                label={copy.restaurantOrders}
                value={restaurant.incomingOrderCount}
                tone={restaurant.incomingOrderCount ? 'warning' : 'default'}
              />
            ) : (
              <View style={workspaceStyles.warningCard}>
                <Text style={workspaceStyles.warningText}>{copy.restaurantMigrationRequired}</Text>
              </View>
            )}
            <WorkspaceAction
              icon="↗"
              title={copy.restaurantOrders}
              detail={copy.restaurantQueueHint}
              badge={
                restaurant.ordersEnabled && restaurant.incomingOrderCount
                  ? String(restaurant.incomingOrderCount)
                  : undefined
              }
              highlighted={restaurant.ordersEnabled && restaurant.incomingOrderCount > 0}
              onPress={() => open('/provider/restaurant-orders')}
            />
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.restaurantOperations} />
            <View style={workspaceStyles.metrics}>
              <WorkspaceMetric label={copy.restaurantMenu} value={restaurant.menuCount} />
              <WorkspaceMetric label={copy.available} value={restaurant.availableItemCount} />
              {restaurant.ordersEnabled ? (
                <>
                  <WorkspaceMetric
                    label={copy.restaurantActiveOrders}
                    value={restaurant.activeOrderCount}
                  />
                  {restaurant.salesSummaryEnabled ? (
                    <WorkspaceMetric
                      label={copy.restaurantCompletedOrders}
                      value={restaurant.completedOrderCount}
                    />
                  ) : null}
                </>
              ) : null}
            </View>
            {restaurant.salesSummaryEnabled ? (
              <View style={styles.salesCard}>
                <Text style={styles.salesTitle}>{copy.restaurantSales}</Text>
                <Text style={styles.salesValue}>
                  {restaurant.salesByCurrency.length
                    ? restaurant.salesByCurrency.join('\n')
                    : copy.restaurantNoSales}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.restaurantHours} />
            {restaurant.operatingHours.length ? (
              restaurant.operatingHours.map((hour) => (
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
              <WorkspaceEmptyState message={copy.restaurantNoHours} />
            )}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.restaurantGallery} />
            {restaurant.galleryUrls.length ? (
              <View style={styles.gallery}>
                {restaurant.galleryUrls.map((uri) => (
                  <Image key={uri} source={{ uri }} style={styles.galleryImage} />
                ))}
              </View>
            ) : (
              <WorkspaceEmptyState message={copy.restaurantNoGallery} />
            )}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.restaurantOperations} />
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                icon="◉"
                title={copy.restaurantProfile}
                detail={copy.open}
                onPress={() => open('/provider/storefront')}
              />
              <WorkspaceAction
                icon="▤"
                title={copy.restaurantMenu}
                detail={copy.open}
                onPress={() => open('/provider/menu')}
              />
              <WorkspaceAction
                icon="↗"
                title={copy.restaurantOrders}
                detail={copy.restaurantQueueHint}
                badge={
                  restaurant.ordersEnabled && restaurant.incomingOrderCount
                    ? String(restaurant.incomingOrderCount)
                    : undefined
                }
                highlighted={restaurant.ordersEnabled && restaurant.incomingOrderCount > 0}
                onPress={() => open('/provider/restaurant-orders')}
              />
              <WorkspaceAction
                icon="◷"
                title={copy.restaurantAvailability}
                detail={copy.open}
                onPress={() => open('/provider/profile')}
              />
              <WorkspaceAction
                icon="▧"
                title={copy.restaurantGallery}
                detail={copy.open}
                onPress={() => open('/provider/portfolio')}
              />
              <WorkspaceAction
                icon="✉"
                title={copy.businessEnquiries}
                detail={copy.open}
                onPress={() => open('/messages')}
              />
            </View>
            {!restaurant.ordersEnabled ? (
              <View style={workspaceStyles.warningCard}>
                <Text style={workspaceStyles.warningText}>{copy.restaurantMigrationRequired}</Text>
              </View>
            ) : !restaurant.salesSummaryEnabled ? (
              <View style={workspaceStyles.warningCard}>
                <Text style={workspaceStyles.warningText}>
                  {copy.restaurantSalesMigrationRequired}
                </Text>
              </View>
            ) : null}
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
    backgroundColor: '#FFF4E1',
    borderRadius: 13,
    height: 120,
    justifyContent: 'center' as const,
  },
  coverInitial: { color: '#B66D22', fontSize: 50, fontWeight: '900' as const, opacity: 0.6 },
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
    backgroundColor: '#FFF4E1',
    borderRadius: 15,
    height: 70,
    justifyContent: 'center' as const,
    width: 70,
  },
  logoInitial: { color: '#B66D22', fontSize: 28, fontWeight: '900' as const },
  badges: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 12 },
  availabilityButton: { alignSelf: 'stretch' as const },
  availabilityButtonPaused: { backgroundColor: '#536B69' },
  incomingCard: { backgroundColor: '#FFFCF5', borderColor: '#F0DCA9' },
  salesCard: {
    backgroundColor: '#F3F8F4',
    borderRadius: 13,
    marginTop: 12,
    padding: 14,
  },
  salesTitle: { color: '#536B69', fontSize: 11, fontWeight: '900' as const },
  salesValue: {
    color: '#17603C',
    fontSize: 17,
    fontWeight: '900' as const,
    lineHeight: 25,
    marginTop: 5,
  },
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

import { useCallback, useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import {
  ProviderWorkspaceShell,
  WorkspaceAction,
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
  publicationStatus: string;
  availabilityStatus: 'available' | 'unavailable' | 'busy';
  menuCount: number;
  availableItemCount: number;
  activeOrderCount: number;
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
        salesResult,
        portfolioResult,
        availabilityResult,
      ] = await Promise.all([
        supabase
          .from('provider_profiles')
          .select('professional_name, availability_status')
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
      if (portfolioResult.error) throw portfolioResult.error;
      if (availabilityResult.error) throw availabilityResult.error;
      const ordersEnabled = !orderResult.error;
      const salesSummaryEnabled = !salesResult.error;
      for (const orderError of [orderResult.error, salesResult.error]) {
        if (orderError && !isRestaurantOrderSchemaMissing(orderError)) throw orderError;
      }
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
        publicationStatus: storefrontResult.data.publication_status,
        availabilityStatus: profileResult.data.availability_status,
        menuCount: menuResult.count ?? 0,
        availableItemCount: availableMenuResult.count ?? 0,
        activeOrderCount: orderResult.count ?? 0,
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
      {restaurant ? (
        <>
          <View style={workspaceStyles.card}>
            {restaurant.coverUrl ? (
              <Image
                source={{ uri: restaurant.coverUrl }}
                style={styles.cover}
                accessibilityLabel={copy.restaurantTitle}
              />
            ) : null}
            {restaurant.logoUrl ? (
              <Image
                source={{ uri: restaurant.logoUrl }}
                style={styles.logo}
                accessibilityLabel={copy.restaurantTitle}
              />
            ) : null}
            <Text style={workspaceStyles.cardTitle}>{restaurant.name}</Text>
            {restaurant.address ? (
              <Text style={workspaceStyles.body}>
                {copy.restaurantAddress}: {restaurant.address}
              </Text>
            ) : null}
            {restaurant.category ? (
              <Text style={workspaceStyles.body}>
                {copy.restaurantCategory}: {restaurant.category}
              </Text>
            ) : null}
            <Text style={workspaceStyles.statusText}>{copy.restaurantHours}</Text>
            {restaurant.operatingHours.length ? (
              restaurant.operatingHours.map((hour) => (
                <Text key={hour.id} style={workspaceStyles.body}>
                  {days[hour.day_of_week]} · {hour.start_time.slice(0, 5)}–
                  {hour.end_time.slice(0, 5)}
                  {!hour.is_available ? ` · ${copy.unavailable}` : ''}
                </Text>
              ))
            ) : (
              <Text style={workspaceStyles.body}>{copy.restaurantNoHours}</Text>
            )}
            <Text style={workspaceStyles.statusText}>
              {language === 'fr' ? 'Vitrine : ' : 'Storefront: '}
              {restaurant.publicationStatus === 'published'
                ? copy.published
                : restaurant.publicationStatus === 'draft'
                  ? copy.draft
                  : restaurant.publicationStatus}
            </Text>
            <Text style={workspaceStyles.statusText}>
              {acceptingOrders
                ? copy.restaurantAcceptingOrders
                : restaurant.availabilityStatus === 'busy'
                  ? copy.restaurantBusy
                  : copy.restaurantNotAcceptingOrders}
            </Text>
            <Pressable
              style={workspaceStyles.primaryButton}
              onPress={() => void toggleAvailability()}
              disabled={savingAvailability}
              accessibilityRole="button"
            >
              <Text style={workspaceStyles.primaryButtonText}>
                {savingAvailability
                  ? language === 'fr'
                    ? 'Mise à jour…'
                    : 'Updating…'
                  : acceptingOrders
                    ? copy.restaurantGoOffline
                    : copy.restaurantGoOnline}
              </Text>
            </Pressable>
            {notice ? <Text style={workspaceStyles.body}>{notice}</Text> : null}
            <View style={workspaceStyles.metrics}>
              <Metric label={copy.restaurantMenu} value={restaurant.menuCount} />
              <Metric label={copy.available} value={restaurant.availableItemCount} />
              {restaurant.ordersEnabled ? (
                <>
                  <Metric label={copy.restaurantOrders} value={restaurant.activeOrderCount} />
                  {restaurant.salesSummaryEnabled ? (
                    <>
                      <Metric
                        label={copy.restaurantCompletedOrders}
                        value={restaurant.completedOrderCount}
                      />
                      <Metric
                        label={copy.restaurantSales}
                        value={
                          restaurant.salesByCurrency.length
                            ? restaurant.salesByCurrency.join('\n')
                            : copy.restaurantNoSales
                        }
                      />
                    </>
                  ) : null}
                </>
              ) : null}
            </View>
            {restaurant.galleryUrls.length ? (
              <View style={styles.gallery}>
                {restaurant.galleryUrls.map((uri) => (
                  <Image key={uri} source={{ uri }} style={styles.galleryImage} />
                ))}
              </View>
            ) : null}
          </View>
          <View style={workspaceStyles.card}>
            <Text style={workspaceStyles.cardTitle}>
              {language === 'fr' ? 'Gérer votre restaurant' : 'Manage your restaurant'}
            </Text>
            <View style={workspaceStyles.actions}>
              <WorkspaceAction
                title={copy.restaurantProfile}
                detail={copy.open}
                onPress={() => open('/provider/storefront')}
              />
              <WorkspaceAction
                title={copy.restaurantMenu}
                detail={copy.open}
                onPress={() => open('/provider/menu')}
              />
              <WorkspaceAction
                title={copy.restaurantOrders}
                detail={copy.open}
                onPress={() => open('/provider/restaurant-orders')}
              />
              <WorkspaceAction
                title={copy.restaurantAvailability}
                detail={copy.open}
                onPress={() => open('/provider/profile')}
              />
              <WorkspaceAction
                title={copy.restaurantGallery}
                detail={copy.open}
                onPress={() => open('/provider/portfolio')}
              />
              <WorkspaceAction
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
  cover: { width: '100%' as const, height: 150, borderRadius: 10, marginBottom: 12 },
  logo: { width: 64, height: 64, borderRadius: 12, marginBottom: 10 },
  gallery: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 12 },
  galleryImage: { width: 78, height: 78, borderRadius: 9 },
};

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <View style={workspaceStyles.metric}>
      <Text style={workspaceStyles.metricValue}>{value}</Text>
      <Text style={workspaceStyles.metricLabel}>{label}</Text>
    </View>
  );
}

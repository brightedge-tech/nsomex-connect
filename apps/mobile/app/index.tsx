import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ImageBackground,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import ProfileAvatar from '../components/ProfileAvatar';
import { getTranslations, type Language } from '../lib/translations';
import { usePersistentLanguage } from '../lib/usePersistentLanguage';
import { HOMEPAGE_PROFESSIONALS_IMAGE } from '../lib/homepageImages';
import { listManagedProviderProfiles, providerDashboardPath } from '../lib/providerProfiles';
import {
  getSponsoredMarketplaceProviders,
  mergeSponsoredProviders,
  recordPromotionEvent,
} from '../lib/marketplace';

type Provider = {
  provider_id: string;
  professional_name: string;
  description: string | null;
  years_experience: number;
  avatar_url: string | null;
  verification_status: 'pending' | 'under_review' | 'verified' | 'rejected' | 'suspended';
  availability_status: 'available' | 'unavailable' | 'busy';
  profession_names: string[];
  service_area_labels: string[];
  provider_type: 'business' | 'restaurant' | 'service_provider' | 'transportation';
  category_name: string | null;
  sponsored?: boolean;
  campaign_id?: string;
  placement_key?: string;
};

type Country = { id: string; name: string };

type Profession = {
  id: string;
  name: string;
  slug: string;
  category_id: string;
  category_slug?: string | null;
  icon?: string | null;
};
type FeaturedProduct = {
  id: string;
  provider_id: string;
  name: string;
  price: number | null;
  currency_code: string | null;
  image_url: string | null;
  provider_name: string;
};

type SectionKey = 'services' | 'businesses' | 'restaurants' | 'transport';
type HomepageContent = {
  domain_cards: {
    card_key: SectionKey;
    title: string;
    description: string;
    image_path: string | null;
    sort_order: number;
  }[];
  sections: { section_key: string; title: string; sort_order: number }[];
  banners: {
    id: string;
    title: string;
    description: string;
    image_path: string | null;
    target_path: string | null;
    sort_order: number;
  }[];
};

const SECTION_PATHS: Record<SectionKey, string> = {
  services: '/services',
  businesses: '/businesses',
  restaurants: '/restaurants',
  transport: '/transport',
};

const SECTION_IMAGES: Record<SectionKey, number | { uri: string }> = {
  services: require('../assets/images/welcome-services.png'),
  businesses: require('../assets/images/welcome-businesses.png'),
  restaurants: require('../assets/images/welcome-restaurants.png'),
  transport: require('../assets/images/welcome-transport.png'),
};

const HOMEPAGE_HERO_IMAGE = {
  uri: 'https://images.unsplash.com/photo-1601111080496-d9731ba6444f?auto=format&fit=crop&fm=jpg&q=85&w=2200',
};

const SERVICE_IMAGE_BY_SLUG: Record<string, string> = {
  'nail-technician':
    'https://images.fresha.com/locations/location-profile-images/946641/4631414/651014d8-a040-4719-8899-12ac1742006a.jpg?class=venue-gallery-mobile&f_width=3840',
  'massage-therapist':
    'https://i0.wp.com/www.mangwanani.co.za/wp-content/uploads/2024/07/Mangwanani-2-1-2019_MG_3856-EDIT-1.jpg?fit=1600%2C1067&ssl=1',
  barber:
    'https://a.scpr.org/198910_43357366f48775118e292d6d5d6fd81a_original.jpg',
  hairdresser:
    'https://images.fresha.com/lead-images/placeholders/barbershop-101.jpg?class=venue-gallery-large',
  plumber:
    'https://rayandsons.co.za/image/black.jpg',
  electrician:
    'https://ghanabid.com/images/landing/contractor.jpg',
  tailor:
    'https://www.nssfug.org/site/assets/files/1402/uganda_hiinnovator_04.1237x0-is-pid56882.jpg',
};

const POPULAR_PROFESSION_SLUGS = [
  'nail-technician',
  'massage-therapist',
  'barber',
  'hairdresser',
  'plumber',
  'electrician',
  'tailor',
];

const SERVICE_CATEGORY_FALLBACK: Profession[] = [
  { id: 'mock-nails', name: 'Nails', slug: 'nail-technician', category_id: 'mock' },
  { id: 'mock-massage', name: 'Massage', slug: 'massage-therapist', category_id: 'mock' },
  { id: 'mock-barber', name: 'Barber', slug: 'barber', category_id: 'mock' },
  { id: 'mock-hair', name: 'Hair Styling', slug: 'hairdresser', category_id: 'mock' },
  { id: 'mock-plumbing', name: 'Plumbing', slug: 'plumber', category_id: 'mock' },
  { id: 'mock-repairs', name: 'Home Repairs', slug: 'electrician', category_id: 'mock' },
  { id: 'mock-tailor', name: 'Tailoring', slug: 'tailor', category_id: 'mock' },
];
type RPCParams = {
  p_search: string | null;
  p_profession_id: string | null;
  p_country_id: string | null;
  p_region_id: string | null;
  p_city_id: string | null;
  p_service_id: string | null;
  p_available_only: boolean;
  p_before_created_at: string | null;
  p_before_id: string | null;
  p_page_size: number;
  p_provider_type: string | null;
  p_category_id: string | null;
};

function emptyParams(overrides: Partial<RPCParams> = {}): RPCParams {
  return {
    p_search: null,
    p_profession_id: null,
    p_country_id: null,
    p_region_id: null,
    p_city_id: null,
    p_service_id: null,
    p_available_only: false,
    p_before_created_at: null,
    p_before_id: null,
    p_page_size: 20,
    p_provider_type: null,
    p_category_id: null,
    ...overrides,
  };
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function trackSponsoredProvider(provider: Provider, eventType: 'impression' | 'profile_click' | 'business_click') {
  if (!provider.sponsored || !provider.campaign_id || !provider.placement_key) return;
  void recordPromotionEvent(
    { campaign_id: provider.campaign_id, placement_key: provider.placement_key },
    eventType,
  ).catch((error: unknown) => {
    console.warn('Promotion analytics event failed:', errorMessage(error, 'Unknown error'));
  });
}

function ProviderCard({
  provider,
  language,
  onPress,
}: {
  provider: Provider;
  language: Language;
  onPress: () => void;
}) {
  const copy = getTranslations(language).dashboard;
  const professions = provider.profession_names.slice(0, 2).join(', ');
  const providerCategory = provider.category_name ?? '';
  const areas = provider.service_area_labels.slice(0, 2).join(' • ');
  return (
    <Pressable
      style={styles.providerCard}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={provider.professional_name}
    >
      <View style={styles.providerHeader}>
        <ProfileAvatar uri={provider.avatar_url} name={provider.professional_name} size={60} />
        <View style={styles.providerInfo}>
          <Text style={styles.providerName} numberOfLines={1}>
            {provider.professional_name}
          </Text>
          <View style={styles.badgeRow}>
            {provider.verification_status === 'verified' ? (
              <View style={styles.verifiedBadge}>
                <Text style={styles.verifiedBadgeText}>{copy.verified}</Text>
              </View>
            ) : provider.verification_status === 'pending' ||
              provider.verification_status === 'under_review' ? (
              <View style={styles.pendingBadge}>
                <Text style={styles.pendingBadgeText}>{copy.pending}</Text>
              </View>
            ) : null}
            {provider.sponsored ? (
              <View style={styles.sponsoredBadge}>
                <Text style={styles.sponsoredBadgeText}>Premium</Text>
              </View>
            ) : null}
            <Text style={styles.availabilityText}>
              {provider.availability_status === 'available'
                ? copy.available
                : provider.availability_status === 'busy'
                  ? copy.busy
                  : copy.unavailable}
            </Text>
          </View>
          {professions || providerCategory ? (
            <Text style={styles.providerMeta} numberOfLines={2}>
              {professions || providerCategory}
            </Text>
          ) : null}
          {areas ? (
            <Text style={styles.providerAreas} numberOfLines={2}>
              {areas}
            </Text>
          ) : null}
          {provider.years_experience > 0 ? (
            <Text style={styles.providerExperience}>
              {copy.experience.replace('{years}', String(provider.years_experience))}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
    </View>
  );
}

function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {actionLabel && onAction ? (
        <Pressable onPress={onAction} accessibilityRole="button">
          <Text style={styles.sectionAction}>{actionLabel} ›</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function HorizontalProviders({
  providers,
  language,
  onOpen,
}: {
  providers: Provider[];
  language: Language;
  onOpen: (provider: Provider) => void;
}) {
  if (!providers.length) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.horizontalContent}
    >
      {providers.map((provider) => (
        <View key={provider.provider_id} style={styles.horizontalCard}>
          <ProviderCard provider={provider} language={language} onPress={() => onOpen(provider)} />
        </View>
      ))}
    </ScrollView>
  );
}

function LatestServicesMarquee({
  providers,
  language,
  onOpen,
}: {
  providers: Provider[];
  language: Language;
  onOpen: (provider: Provider) => void;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const offset = useRef(0);
  const contentWidth = useRef(0);

  useEffect(() => {
    if (providers.length < 2) return;
    const timer = setInterval(() => {
      const loopWidth = contentWidth.current / 2;
      if (loopWidth <= 0) return;
      const nextOffset = offset.current + 1.25;
      if (nextOffset >= loopWidth) {
        offset.current = 0;
        scrollRef.current?.scrollTo({ x: 0, animated: false });
      } else {
        offset.current = nextOffset;
        scrollRef.current?.scrollTo({ x: nextOffset, animated: false });
      }
    }, 32);
    return () => clearInterval(timer);
  }, [providers.length]);

  if (!providers.length) return null;
  const loopedProviders = [...providers, ...providers];
  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.horizontalContent}
      onContentSizeChange={(width) => {
        contentWidth.current = width;
      }}
      onScroll={(event) => {
        offset.current = event.nativeEvent.contentOffset.x;
      }}
      scrollEventThrottle={16}
    >
      {loopedProviders.map((provider, index) => (
        <View key={`${provider.provider_id}-latest-${index}`} style={styles.horizontalCard}>
          <ProviderCard provider={provider} language={language} onPress={() => onOpen(provider)} />
        </View>
      ))}
    </ScrollView>
  );
}

export default function MarketplaceDashboardScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ language?: string | string[] }>();
  const [language, setLanguage] = usePersistentLanguage(params.language);
  const copy = getTranslations(language).dashboard;
  const [signedIn, setSignedIn] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [dashboardPath, setDashboardPath] = useState<string>('/customer');
  const [dashboardProviderId, setDashboardProviderId] = useState<string | null>(null);
  const [professions, setProfessions] = useState<Profession[]>([]);
  const [popularProfessions, setPopularProfessions] = useState<Profession[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [availableProviders, setAvailableProviders] = useState<Provider[]>([]);
  const [restaurantProviders, setRestaurantProviders] = useState<Provider[]>([]);
  const [transportProviders, setTransportProviders] = useState<Provider[]>([]);
  const [featuredProducts, setFeaturedProducts] = useState<FeaturedProduct[]>([]);
  const [productFeedError, setProductFeedError] = useState('');
  const [homepageContent, setHomepageContent] = useState<HomepageContent | null>(null);
  const [homepageContentError, setHomepageContentError] = useState('');
  const [sponsoredLoadError, setSponsoredLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Provider[]>([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [countries, setCountries] = useState<Country[]>([]);
  const [selectedCountry, setSelectedCountry] = useState<Country | null>(null);
  const [countryPickerVisible, setCountryPickerVisible] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const authRequestId = useRef(0);

  const loadDashboard = useCallback(async () => {
    const requestId = ++authRequestId.current;
    setLoading(true);
    setError('');
    setSponsoredLoadError('');
    try {
      // The marketplace homepage is public. A guest has no auth session,
      // so read the locally persisted session without treating its absence as an error.
      const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const user = sessionResult.session?.user ?? null;
      const userId = user?.id ?? null;
      if (!user) {
        setSignedIn(false);
        setIsAdmin(false);
        setDashboardPath('/customer');
        setDashboardProviderId(null);
      }
      const [profileResult, categoryResult, professionResult, providerResult, availableResult] =
        await Promise.all([
          userId
            ? supabase
                .from('profiles')
                .select('role')
                .eq('user_id', userId)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          supabase
            .from('service_categories')
            .select('id, slug')
            .eq('marketplace_type', 'service_provider')
            .eq('is_active', true)
            .limit(500),
          supabase
            .from('professions')
            .select('id, name, slug, category_id, icon')
            .eq('is_active', true)
            .order('name')
            .limit(1000),
          supabase.rpc(
            'search_marketplace_providers',
            emptyParams({ p_provider_type: 'business', p_page_size: 20 }),
          ),
          supabase.rpc(
            'search_marketplace_providers',
            emptyParams({
              p_provider_type: 'service_provider',
              p_available_only: true,
              p_page_size: 20,
            }),
          ),
        ]);
      if (profileResult.error) throw profileResult.error;
      if (categoryResult.error) throw categoryResult.error;
      if (professionResult.error) throw professionResult.error;
      if (providerResult.error) throw providerResult.error;
      if (availableResult.error) throw availableResult.error;
      if (requestId !== authRequestId.current) return;
      const profile = profileResult.data as {
        role?: string | null;
      } | null;
      setSignedIn(Boolean(user));
      setIsAdmin(profile?.role === 'admin');
      if (profile?.role === 'admin') {
        setDashboardPath('/admin');
        setDashboardProviderId(null);
      } else if (profile?.role === 'provider') {
        const managedProviders = await listManagedProviderProfiles();
        if (requestId !== authRequestId.current) return;
        const activeProvider = managedProviders[0];
        setDashboardPath(
          activeProvider
            ? providerDashboardPath(activeProvider.provider_type)
            : '/provider/register',
        );
        setDashboardProviderId(activeProvider?.provider_id ?? null);
      } else {
        setDashboardPath('/customer');
        setDashboardProviderId(null);
      }
      const categoryIds = new Set(
        ((categoryResult.data ?? []) as { id: string }[]).map((category) => category.id),
      );
      const activeProfessions = ((professionResult.data ?? []) as Profession[])
        .filter((profession) => categoryIds.has(profession.category_id))
        .map((profession) => ({
          id: profession.id,
          name: profession.name,
          slug: profession.slug,
          category_id: profession.category_id,
          icon: profession.icon ?? null,
        }));
      setProfessions(activeProfessions);
      setPopularProfessions(
        activeProfessions
          .filter((profession) => POPULAR_PROFESSION_SLUGS.includes(profession.slug))
          .slice(0, 7),
      );
      const visibleProviders = (providerResult.data ?? []) as Provider[];
      const visibleAvailable = ((availableResult.data ?? []) as Provider[]).filter(
        (provider) => provider.profession_names.length > 0,
      );
      const sponsoredResults = await Promise.allSettled([
        getSponsoredMarketplaceProviders({
          providerType: 'business',
          placementKey: 'homepage_featured_businesses',
          language,
        }),
        getSponsoredMarketplaceProviders({
          providerType: 'service_provider',
          placementKey: 'homepage_featured_professionals',
          pageSize: 5,
          language,
          availableOnly: true,
        }),
      ]);
      const sponsoredBusinesses =
        sponsoredResults[0].status === 'fulfilled' ? sponsoredResults[0].value : [];
      const sponsoredProfessionals =
        sponsoredResults[1].status === 'fulfilled' ? sponsoredResults[1].value : [];
      const sponsorFailure = sponsoredResults.find((result) => result.status === 'rejected');
      if (sponsorFailure?.status === 'rejected') {
        setSponsoredLoadError(errorMessage(sponsorFailure.reason, copy.sponsoredLoadError));
      }
      sponsoredBusinesses.forEach((provider) => trackSponsoredProvider(provider, 'impression'));
      sponsoredProfessionals.forEach((provider) => trackSponsoredProvider(provider, 'impression'));
      setProviders(mergeSponsoredProviders(sponsoredBusinesses, visibleProviders, 20));
      setAvailableProviders(mergeSponsoredProviders(sponsoredProfessionals, visibleAvailable, 20));
    } catch (reason) {
      if (requestId === authRequestId.current) {
        setError(errorMessage(reason, copy.loadError));
      }
    } finally {
      if (requestId === authRequestId.current) setLoading(false);
    }
  }, [copy.loadError, copy.sponsoredLoadError, language]);

  const loadProductFeed = useCallback(async () => {
    setProductFeedError('');
    try {
      const { data: rows, error: productError } = await supabase
        .from('provider_products')
        .select('id, provider_id, name, price, currencies(code)')
        .eq('publication_status', 'published')
        .neq('stock_status', 'out_of_stock')
        .order('created_at', { ascending: false })
        .limit(12);
      if (productError) throw productError;

      const products = rows ?? [];
      const providerIds = [...new Set(products.map((product) => product.provider_id))];
      if (!providerIds.length) {
        setFeaturedProducts([]);
        return;
      }

      const [providerResult, imageResult] = await Promise.all([
        supabase
          .from('provider_directory')
          .select('provider_id, professional_name')
          .in('provider_id', providerIds),
        supabase
          .from('provider_product_images')
          .select('product_id, storage_path, sort_order')
          .in(
            'product_id',
            products.map((product) => product.id),
          )
          .order('sort_order')
          .limit(120),
      ]);
      if (providerResult.error) throw providerResult.error;
      if (imageResult.error) throw imageResult.error;

      const providerNames = new Map(
        (providerResult.data ?? []).map((provider) => [
          provider.provider_id,
          provider.professional_name,
        ]),
      );
      const firstImageByProduct = new Map<string, string>();
      for (const image of imageResult.data ?? []) {
        if (firstImageByProduct.has(image.product_id)) continue;
        const { data, error: signedError } = await supabase.storage
          .from('marketplace-images')
          .createSignedUrl(image.storage_path, 15 * 60);
        if (signedError) throw signedError;
        firstImageByProduct.set(image.product_id, data.signedUrl);
      }

      setFeaturedProducts(
        products.flatMap((product) => {
          const providerName = providerNames.get(product.provider_id);
          if (!providerName) return [];
          const currencyRows = product.currencies as { code: string }[] | null;
          const currency = currencyRows?.[0] ?? null;
          return [
            {
              id: product.id,
              provider_id: product.provider_id,
              name: product.name,
              price: product.price,
              currency_code: currency?.code ?? null,
              image_url: firstImageByProduct.get(product.id) ?? null,
              provider_name: providerName,
            },
          ];
        }),
      );
    } catch (reason) {
      setProductFeedError(errorMessage(reason, copy.loadError));
      setFeaturedProducts([]);
    }
  }, [copy.loadError]);

  const loadHomepageContent = useCallback(async () => {
    setHomepageContentError('');
    try {
      const { data, error: contentError } = await supabase.rpc('get_public_homepage_content', {
        p_language: language,
      });
      if (contentError) throw contentError;
      setHomepageContent((data ?? null) as HomepageContent | null);
    } catch (reason) {
      setHomepageContent(null);
      setHomepageContentError(errorMessage(reason, copy.loadError));
    }
  }, [copy.loadError, language]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [restaurantResult, transportResult] = await Promise.all([
          supabase.rpc(
            'search_marketplace_providers',
            emptyParams({ p_provider_type: 'restaurant', p_page_size: 20 }),
          ),
          supabase.rpc(
            'search_marketplace_providers',
            emptyParams({ p_provider_type: 'transportation', p_page_size: 20 }),
          ),
        ]);
        if (!active) return;
        if (restaurantResult.error) throw restaurantResult.error;
        if (transportResult.error) throw transportResult.error;
        const [sponsoredRestaurants, sponsoredTransport] = await Promise.allSettled([
          getSponsoredMarketplaceProviders({
            providerType: 'restaurant',
            placementKey: 'homepage_featured_restaurants',
            language,
          }),
          getSponsoredMarketplaceProviders({
            providerType: 'transportation',
            placementKey: 'homepage_featured_transport',
            language,
          }),
        ]);
        if (!active) return;
        const restaurantAds =
          sponsoredRestaurants.status === 'fulfilled' ? sponsoredRestaurants.value : [];
        const transportAds =
          sponsoredTransport.status === 'fulfilled' ? sponsoredTransport.value : [];
        const failedAd = [sponsoredRestaurants, sponsoredTransport].find(
          (result) => result.status === 'rejected',
        );
        if (failedAd?.status === 'rejected') {
          setSponsoredLoadError(errorMessage(failedAd.reason, copy.sponsoredLoadError));
        }
        restaurantAds.forEach((provider) => trackSponsoredProvider(provider, 'impression'));
        transportAds.forEach((provider) => trackSponsoredProvider(provider, 'impression'));
        setRestaurantProviders(
          mergeSponsoredProviders(restaurantAds, (restaurantResult.data ?? []) as Provider[], 20),
        );
        setTransportProviders(
          mergeSponsoredProviders(transportAds, (transportResult.data ?? []) as Provider[], 20),
        );
      } catch (reason) {
        if (active) setError(errorMessage(reason, copy.loadError));
      }
    })();
    return () => {
      active = false;
    };
  }, [copy.loadError, copy.sponsoredLoadError, language]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
      void loadProductFeed();
      void loadHomepageContent();
    }, [loadDashboard, loadHomepageContent, loadProductFeed]),
  );

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session || !session.user.email_confirmed_at) {
        authRequestId.current += 1;
        setSignedIn(false);
        setIsAdmin(false);
        setDashboardPath('/customer');
        setDashboardProviderId(null);
        return;
      }
      setTimeout(() => void loadDashboard(), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [loadDashboard]);

  function handleSearchChange(value: string) {
    setSearchQuery(value);
    if (value.trim().length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const query = value.trim();
    searchTimer.current = setTimeout(() => {
      void (async () => {
        try {
          const { data, error: searchError } = await supabase.rpc(
            'search_marketplace_providers',
            emptyParams({ p_search: query, p_page_size: 10 }),
          );
          if (searchError) throw searchError;
          setSearchResults(
            ((data ?? []) as Provider[]).filter(
              (provider) =>
                provider.provider_type !== 'service_provider' ||
                provider.profession_names.length > 0,
            ),
          );
        } catch (reason) {
          setError(errorMessage(reason, copy.loadError));
          setSearchResults([]);
        } finally {
          setSearching(false);
        }
      })();
    }, 450);
  }

  useEffect(() => {
    let active = true;
    void supabase
      .from('countries')
      .select('id, name')
      .eq('is_active', true)
      .order('name')
      .limit(500)
      .then(({ data, error: countryError }) => {
        if (!active) return;
        if (countryError) {
          console.warn('Unable to load country options:', countryError.message);
          return;
        }
        const options = (data ?? []) as Country[];
        setCountries(options);
        setSelectedCountry(
          options.find((country) => country.name.toLowerCase() === 'cameroon') ?? options[0] ?? null,
        );
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  function openProvider(providerId: string) {
    router.push({ pathname: '/providers/[id]', params: { id: providerId, language } } as Href);
  }

  function openProviderCard(provider: Provider) {
    trackSponsoredProvider(
      provider,
      provider.provider_type === 'business' ? 'business_click' : 'profile_click',
    );
    openProvider(provider.provider_id);
  }

  function openProviders(search?: string, professionId?: string, providerType?: string) {
    router.push({
      pathname: '/providers',
      params: {
        language,
        ...(search ? { search } : {}),
        ...(professionId ? { professionId } : {}),
        ...(providerType ? { providerType } : {}),
      },
    } as Href);
  }

  function openProfession(profession: Profession) {
    router.push({
      pathname: '/services/[slug]',
      params: { slug: profession.slug, language },
    } as Href);
  }

  function openRoute(pathname: string) {
    router.push({ pathname, params: { language } } as unknown as Href);
  }

  function openAccountDashboard() {
    router.push({
      pathname: dashboardPath,
      params: { language, ...(dashboardProviderId ? { providerId: dashboardProviderId } : {}) },
    } as unknown as Href);
  }

  function openSignIn() {
    router.push({ pathname: '/account', params: { mode: 'login', language } } as Href);
  }

  function openSection(section: SectionKey) {
    openRoute(SECTION_PATHS[section]);
  }

  const searchActive = searchQuery.trim().length >= 2;
  const domainCards = (homepageContent?.domain_cards ?? [])
    .filter((card) => Object.prototype.hasOwnProperty.call(SECTION_PATHS, card.card_key))
    .sort((a, b) => a.sort_order - b.sort_order);
  const homepageSectionTitle = (sectionKey: string, fallback: string) =>
    homepageContent?.sections.find((section) => section.section_key === sectionKey)?.title ??
    fallback;
  const homepageSectionVisible = (sectionKey: string) =>
    homepageContent === null ||
    homepageContent.sections.some((section) => section.section_key === sectionKey);
  const serviceCategoryCards = popularProfessions.length
    ? popularProfessions
    : SERVICE_CATEGORY_FALLBACK;
  const heroBanner = homepageContent?.banners[0] ?? null;
  const heroImageUrl = heroBanner?.image_path
    ? supabase.storage.from('admin-public-media').getPublicUrl(heroBanner.image_path).data.publicUrl
    : null;

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
        <View style={styles.headerActions}>
          <View style={styles.languageOptions}>
            {(['en', 'fr'] as const).map((option) => (
              <Pressable
                key={option}
                onPress={() => setLanguage(option)}
                style={[styles.languageOption, language === option && styles.languageActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: language === option }}
                accessibilityLabel={option.toUpperCase()}
              >
                <Text style={styles.languageText}>{option.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
          {signedIn ? (
            <Pressable
              style={styles.headerCreateAccount}
              onPress={openAccountDashboard}
              accessibilityRole="button"
              accessibilityLabel={
                isAdmin
                  ? language === 'fr'
                    ? 'Tableau de bord administrateur'
                    : 'Admin Dashboard'
                  : language === 'fr'
                    ? 'Mon espace'
                    : 'My dashboard'
              }
            >
              <Text style={styles.headerCreateAccountText}>
                {isAdmin
                  ? language === 'fr'
                    ? 'Administration'
                    : 'Admin'
                  : language === 'fr'
                    ? 'Mon espace'
                    : 'My dashboard'}
              </Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                style={styles.headerCreateAccount}
                onPress={openSignIn}
                accessibilityRole="button"
                accessibilityLabel={language === 'fr' ? 'Se connecter' : 'Sign in'}
              >
                <Text style={styles.headerCreateAccountText}>
                  {language === 'fr' ? 'Se connecter' : 'Sign In'}
                </Text>
              </Pressable>
              <Pressable
                style={styles.headerCreateAccount}
                onPress={() => openRoute('/join')}
                accessibilityRole="button"
                accessibilityLabel={language === 'fr' ? 'Créer un compte' : 'Create account'}
              >
                <Text style={styles.headerCreateAccountText}>
                  {language === 'fr' ? 'Créer un compte' : 'Create Account'}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ImageBackground
          source={HOMEPAGE_HERO_IMAGE}
          style={styles.welcomeHero}
          imageStyle={styles.welcomeHeroImage}
        >
          <View style={styles.welcomeHeroOverlay}>
            <View style={styles.welcomeHeroCopy}>
              <Text style={styles.welcomeHeroEyebrow}>DISCOVER · CONNECT · GROW</Text>
              <Text style={styles.welcomeTitle}>
                Discover. Connect.{'\n'}<Text style={styles.welcomeTitleGold}>Get Things Done.</Text>
              </Text>
              <Text style={styles.welcomeTagline}>
                {language === 'fr'
                  ? 'NSOMEX Connect réunit clients et professionnels, partout dans le monde.'
                  : 'NSOMEX Connect brings together customers and professionals, anywhere in the world.'}
              </Text>
              <View style={styles.heroSearchCard}>
                <TextInput
                  style={styles.heroSearchInput}
                  placeholder={copy.searchPlaceholder}
                  placeholderTextColor="#66758A"
                  value={searchQuery}
                  onChangeText={handleSearchChange}
                  returnKeyType="search"
                  maxLength={200}
                  accessibilityLabel={copy.searchTitle}
                />
                <Pressable
                  style={styles.heroSearchButton}
                  onPress={() => {
                    if (searchQuery.trim().length >= 2) handleSearchChange(searchQuery.trim());
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.heroSearchButtonText}>
                    {language === 'fr' ? 'Rechercher' : 'Search'}
                  </Text>
                </Pressable>
              </View>
              <Pressable
                style={styles.heroExploreButton}
                onPress={() => openRoute('/businesses')}
                accessibilityRole="button"
              >
                <Text style={styles.heroExploreButtonText}>
                  {language === 'fr' ? 'Explorer les entreprises  →' : 'Explore Businesses  →'}
                </Text>
              </Pressable>
              {searchActive ? (
                <View style={styles.heroSearchResults}>
                  {searching ? (
                    <ActivityIndicator color="#1268C4" />
                  ) : searchResults.length ? (
                    searchResults.slice(0, 3).map((provider) => (
                      <ProviderCard
                        key={provider.provider_id}
                        provider={provider}
                        language={language}
                        onPress={() => openProvider(provider.provider_id)}
                      />
                    ))
                  ) : (
                    <Text style={styles.heroSearchEmpty}>{copy.searchNoResults}</Text>
                  )}
                </View>
              ) : null}
            </View>
          </View>
        </ImageBackground>

        <Pressable
          style={styles.countryPickerButton}
          onPress={() => setCountryPickerVisible(true)}
          accessibilityRole="button"
          accessibilityLabel="Choose country"
        >
          <Text style={styles.countryPickerLabel}>⌖  Choose country</Text>
          <Text style={styles.countryPickerValue}>{selectedCountry?.name ?? 'Select a country'}  ⌄</Text>
        </Pressable>

        {homepageContentError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{homepageContentError}</Text>
            <Pressable onPress={() => void loadHomepageContent()}>
              <Text style={styles.retry}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : null}
        {sponsoredLoadError ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{sponsoredLoadError}</Text>
          </View>
        ) : null}

        {domainCards.length ? (
          <View style={styles.sectionGrid}>
          {domainCards.map((card) => {
            const imageUrl = card.image_path
              ? supabase.storage
                  .from('admin-public-media')
                  .getPublicUrl(card.image_path).data.publicUrl
              : null;
            return (
              <Pressable
                key={card.card_key}
                style={styles.sectionCard}
                onPress={() => openSection(card.card_key)}
                accessibilityRole="button"
                accessibilityLabel={card.title}
              >
                <ImageBackground
                  source={imageUrl ? { uri: imageUrl } : SECTION_IMAGES[card.card_key]}
                  style={styles.sectionImage}
                >
                  <View style={styles.sectionOverlay}>
                    <Text style={styles.sectionTitleText}>{card.title}</Text>
                    <Text style={styles.sectionSubtitle} numberOfLines={2}>
                      {card.description}
                    </Text>
                  </View>
                </ImageBackground>
              </Pressable>
            );
          })}
          </View>
        ) : (
          <View style={styles.domainEmptyState}>
            <Text style={styles.domainEmptyTitle}>
              {language === 'fr' ? 'Domaines bientôt disponibles' : 'Explore our four domains'}
            </Text>
            <Text style={styles.domainEmptyDescription}>
              {language === 'fr'
                ? 'Les domaines de la page d’accueil seront affichés dès leur publication par notre équipe.'
                : 'Our domain cards will appear here as soon as they are published in the homepage manager.'}
            </Text>
          </View>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickCategoryStrip}
        >
          {[
            { icon: '✂', label: 'Health & Beauty', route: '/services' },
            { icon: '✿', label: 'Massage & Wellness', route: '/services' },
            { icon: '⚒', label: 'Repairs & Handyman', route: '/services' },
            { icon: '♨', label: 'Restaurants', route: '/restaurants' },
            { icon: '🚕', label: 'Transport & Taxi', route: '/transport' },
            { icon: '▣', label: 'Logistics & Delivery', route: '/transport' },
            { icon: '🛍', label: 'Shopping', route: '/businesses' },
            { icon: '＋', label: 'More Services', route: '/services' },
          ].map((item) => (
            <Pressable
              key={item.label}
              style={styles.quickCategoryItem}
              onPress={() => openRoute(item.route)}
              accessibilityRole="button"
              accessibilityLabel={item.label}
            >
              <Text style={styles.quickCategoryIcon}>{item.icon}</Text>
              <Text style={styles.quickCategoryLabel}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.trustSection}>
          <Text style={styles.trustHeading}>
            {language === 'fr' ? 'Pourquoi choisir NSOMEX Connect ?' : 'Why Choose NSOMEX Connect?'}
          </Text>
          <View style={styles.trustGrid}>
            {[
              { icon: '✓', title: language === 'fr' ? 'Professionnels vérifiés' : 'Trusted & Verified Professionals' },
              { icon: '↯', title: language === 'fr' ? 'Rapide et facile' : 'Fast & Easy Connections' },
              { icon: '◎', title: language === 'fr' ? 'Local et international' : 'Local & International Services' },
              { icon: '↗', title: language === 'fr' ? 'Développez votre activité' : 'Grow Your Business Globally' },
            ].map((item) => (
              <View key={item.title} style={styles.trustItem}>
                <Text style={styles.trustIcon}>{item.icon}</Text>
                <Text style={styles.trustItemText}>{item.title}</Text>
              </View>
            ))}
          </View>
        </View>

        <SectionHeader
          title={language === 'fr' ? 'Explorer les services' : 'Explore Services'}
          actionLabel={language === 'fr' ? 'Tout voir' : 'View all'}
          onAction={() => openRoute('/services')}
        />
        <Text style={styles.categoryIntro}>
          {language === 'fr'
            ? 'Choisissez un service et découvrez les professionnels près de vous.'
            : 'Tap a category to discover professionals and services near you.'}
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.horizontalContent}
        >
          {serviceCategoryCards.map((profession) => (
            <Pressable
              key={profession.id}
              style={styles.serviceImageCard}
              onPress={() => openProfession(profession)}
              accessibilityRole="button"
              accessibilityLabel={copy.openProfession.replace('{name}', profession.name)}
            >
              <ImageBackground
                source={{
                  uri: profession.icon?.startsWith('image:')
                    ? supabase.storage.from('admin-public-media').getPublicUrl(profession.icon.slice(6)).data.publicUrl
                    : SERVICE_IMAGE_BY_SLUG[profession.slug],
                }}
                style={styles.serviceImage}
                imageStyle={styles.serviceImageBorder}
              >
                <View style={styles.serviceImageOverlay}>
                  <Text style={styles.serviceImageTitle} numberOfLines={2}>
                    {profession.name}
                  </Text>
                  <Text style={styles.serviceImageAction}>
                    {language === 'fr' ? 'Découvrir ›' : 'Explore ›'}
                  </Text>
                </View>
              </ImageBackground>
            </Pressable>
          ))}
        </ScrollView>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#16804A" />
            <Text style={styles.muted}>{copy.loading}</Text>
          </View>
        ) : error && !providers.length && !professions.length ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadDashboard()}>
              <Text style={styles.retry}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {homepageContent?.banners.filter((banner) => banner.id !== heroBanner?.id).map((banner) => {
              const imageUrl = banner.image_path
                ? supabase.storage
                    .from('admin-public-media')
                    .getPublicUrl(banner.image_path).data.publicUrl
                : null;
              return (
                <Pressable
                  key={banner.id}
                  style={styles.homeBanner}
                  onPress={() => {
                    if (banner.target_path) openRoute(banner.target_path);
                  }}
                  accessibilityRole={banner.target_path ? 'button' : undefined}
                  accessibilityLabel={banner.title}
                  disabled={!banner.target_path}
                >
                  <ImageBackground
                    source={imageUrl ? { uri: imageUrl } : SECTION_IMAGES.services}
                    style={styles.homeBannerImage}
                    imageStyle={styles.homeBannerImageBorder}
                  >
                    <View style={styles.homeBannerOverlay}>
                      <Text style={styles.homeBannerTitle}>{banner.title}</Text>
                      <Text style={styles.homeBannerDescription} numberOfLines={2}>
                        {banner.description}
                      </Text>
                    </View>
                  </ImageBackground>
                </Pressable>
              );
            })}
            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={() => void loadDashboard()}>
                  <Text style={styles.retry}>{copy.retry}</Text>
                </Pressable>
              </View>
            ) : null}

            {availableProviders.length > 0 ? (
              <>
                <SectionHeader
                  title={language === 'fr' ? 'Derniers services' : 'Latest Services'}
                  actionLabel={copy.viewAll}
                  onAction={() => openRoute('/services')}
                />
                <Text style={styles.premiumIntro}>
                  {language === 'fr'
                    ? 'Les professionnels Premium vérifiés apparaissent en priorité.'
                    : 'Verified Premium professionals are featured first.'}
                </Text>
                <LatestServicesMarquee
                  providers={availableProviders.slice(0, 10)}
                  language={language}
                  onOpen={openProviderCard}
                />
              </>
            ) : null}

            {homepageSectionVisible('featured_businesses') && providers.length > 0 ? (
              <>
                <SectionHeader
                  title={homepageSectionTitle('featured_businesses', copy.featuredBusinesses)}
                  actionLabel={copy.viewAll}
                  onAction={() => openRoute('/businesses')}
                />
                <HorizontalProviders
                  providers={providers.slice(0, 10)}
                  language={language}
                  onOpen={openProviderCard}
                />
              </>
            ) : null}
            {homepageSectionVisible('featured_restaurants') && restaurantProviders.length > 0 ? (
              <>
                <SectionHeader
                  title={homepageSectionTitle('featured_restaurants', copy.restaurantsSection)}
                  actionLabel={copy.viewProviders}
                  onAction={() => openRoute('/restaurants')}
                />
                <HorizontalProviders
                  providers={restaurantProviders}
                  language={language}
                  onOpen={openProviderCard}
                />
              </>
            ) : null}
            {homepageSectionVisible('featured_transport') && transportProviders.length > 0 ? (
              <>
                <SectionHeader
                  title={homepageSectionTitle('featured_transport', copy.transportProviders)}
                  actionLabel={copy.viewProviders}
                  onAction={() => openRoute('/transport')}
                />
                <HorizontalProviders
                  providers={transportProviders}
                  language={language}
                  onOpen={openProviderCard}
                />
              </>
            ) : null}

            {productFeedError ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{productFeedError}</Text>
                <Pressable onPress={() => void loadProductFeed()}>
                  <Text style={styles.retry}>{copy.retry}</Text>
                </Pressable>
              </View>
            ) : featuredProducts.length ? (
              <>
                <SectionHeader
                  title={copy.featuredProducts}
                  actionLabel={copy.viewAllProducts}
                  onAction={() => openRoute('/products')}
                />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.horizontalContent}
                >
                  {featuredProducts.map((product) => (
                    <Pressable
                      key={product.id}
                      style={styles.productCard}
                      onPress={() =>
                        router.push({
                          pathname: '/products/[id]',
                          params: { id: product.id, language },
                        } as unknown as Href)
                      }
                      accessibilityRole="button"
                      accessibilityLabel={copy.openProduct.replace('{name}', product.name)}
                    >
                      {product.image_url ? (
                        <Image source={{ uri: product.image_url }} style={styles.productImage} />
                      ) : (
                        <View style={styles.productImageFallback}>
                          <Text style={styles.productImageFallbackText}>NSOMEX</Text>
                        </View>
                      )}
                      <Text style={styles.productName} numberOfLines={2}>
                        {product.name}
                      </Text>
                      <Text style={styles.productProvider} numberOfLines={1}>
                        {product.provider_name}
                      </Text>
                      {product.price !== null ? (
                        <Text style={styles.productPrice}>
                          {product.currency_code ?? 'XAF'}{' '}
                          {new Intl.NumberFormat(language === 'fr' ? 'fr-CM' : 'en-CM').format(
                            Number(product.price),
                          )}
                        </Text>
                      ) : null}
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            ) : null}

            {providers.length > 0 ? (
              <>
                <SectionHeader title={copy.recentlyAdded} />
                <HorizontalProviders
                  providers={providers.slice(0, 8)}
                  language={language}
                  onOpen={(provider) => openProvider(provider.provider_id)}
                />
              </>
            ) : null}

            <View style={styles.joinSection}>
              <Image
                source={HOMEPAGE_PROFESSIONALS_IMAGE}
                style={styles.joinPeopleImage}
                resizeMode="cover"
                accessibilityLabel={
                  language === 'fr'
                    ? 'Quatre professionnels d’origines diverses dans un bureau moderne'
                    : 'Four diverse professionals in a modern office'
                }
              />
              <View style={styles.joinSectionCopy}>
                <Text style={styles.joinSectionTitle}>
                  {language === 'fr' ? 'Rejoignez NSOMEX Connect aujourd’hui !' : 'Join NSOMEX Connect Today!'}
                </Text>
                <Text style={styles.joinSectionSubtitle}>
                  {language === 'fr'
                    ? 'Faites partie d’une communauté mondiale qui connecte clients, entreprises et professionnels.'
                    : 'Be part of a global community connecting customers, businesses and professionals.'}
                </Text>
                <Pressable
                  style={styles.joinSectionButton}
                  onPress={() => openRoute('/join')}
                  accessibilityRole="button"
                  accessibilityLabel={language === 'fr' ? 'Créer votre compte' : 'Create your account'}
                >
                  <Text style={styles.joinSectionButtonText}>
                    {language === 'fr' ? 'Créer votre compte  →' : 'Create Your Account  →'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <Modal
        visible={countryPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCountryPickerVisible(false)}
      >
        <View style={styles.countryModalBackdrop}>
          <View style={styles.countryModalCard}>
            <View style={styles.countryModalHeader}>
              <Text style={styles.countryModalTitle}>Choose your country</Text>
              <Pressable onPress={() => setCountryPickerVisible(false)} accessibilityRole="button">
                <Text style={styles.countryModalClose}>Close</Text>
              </Pressable>
            </View>
            <ScrollView style={styles.countryList} keyboardShouldPersistTaps="handled">
              {countries.map((country) => (
                <Pressable
                  key={country.id}
                  style={styles.countryOption}
                  onPress={() => {
                    setSelectedCountry(country);
                    setCountryPickerVisible(false);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedCountry?.id === country.id }}
                >
                  <Text style={styles.countryOptionText}>{country.name}</Text>
                  <Text style={styles.countryOptionCheck}>
                    {selectedCountry?.id === country.id ? '✓' : ''}
                  </Text>
                </Pressable>
              ))}
              {!countries.length ? (
                <Text style={styles.countryEmpty}>Country list is unavailable. Please try again.</Text>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <View style={styles.bottomNav}>
        {(
          [
            { key: 'home', label: copy.home, pathname: '/', active: true },
            { key: 'messages', label: copy.messages, pathname: '/messages', active: false },
            { key: 'explore', label: copy.explore, pathname: '/providers', active: false },
            { key: 'bookings', label: copy.bookings, pathname: '/bookings', active: false },
            { key: 'account', label: copy.account, pathname: '/customer', active: false },
          ] as const
        ).map((item) => (
          <Pressable
            key={item.key}
            style={styles.navItem}
            onPress={() => {
              if (item.key === 'home') {
                router.replace({ pathname: '/', params: { language } } as unknown as Href);
              } else {
                openRoute(item.pathname);
              }
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: item.active }}
            accessibilityLabel={item.label}
          >
            <Text style={[styles.navIcon, item.active && styles.navIconActive]}>
              {item.key === 'home'
                ? '⌂'
                : item.key === 'explore'
                  ? '⌕'
                  : item.key === 'messages'
                    ? '✉'
                    : item.key === 'bookings'
                      ? '▣'
                      : '♙'}
            </Text>
            <Text style={[styles.navLabel, item.active && styles.navLabelActive]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F1F7FF' },
  countryModalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(12, 30, 20, 0.42)',
  },
  countryModalCard: {
    maxHeight: '76%',
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
  },
  countryModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
  },
  countryModalTitle: { color: '#15251A', fontSize: 18, fontWeight: '900' },
  countryModalClose: { color: '#16804A', fontSize: 14, fontWeight: '800' },
  countryList: { flexGrow: 0 },
  countryOption: {
    minHeight: 48,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2EE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  countryOptionText: { color: '#263B2D', fontSize: 15, fontWeight: '600' },
  countryOptionCheck: { color: '#16804A', fontSize: 18, fontWeight: '900' },
  countryEmpty: { color: '#66736A', paddingVertical: 20 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5ECE6',
  },
  brand: { color: '#0755A4', fontSize: 16, fontWeight: '900', letterSpacing: 1.2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerCreateAccount: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 20,
    backgroundColor: '#0756A7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCreateAccountText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  languageOptions: { flexDirection: 'row', gap: 5 },
  languageOption: {
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 8,
    backgroundColor: '#FFFFFF',
  },
  languageActive: { backgroundColor: '#EAF3FF', borderColor: '#1268C4' },
  languageText: { color: '#66736A', fontSize: 11, fontWeight: '800' },
  profileButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#16804A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileInitial: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  content: { padding: 16, paddingBottom: 28 },
  welcomeHero: {
    height: 340,
    marginBottom: 16,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#1268C4',
  },
  welcomeHeroImage: { borderRadius: 20 },
  welcomeHeroOverlay: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    backgroundColor: 'rgba(4, 36, 82, 0.48)',
  },
  welcomeHeroCopy: {
    flex: 1,
    padding: 4,
    backgroundColor: 'transparent',
  },
  welcomeHeroEyebrow: {
    color: '#FFE5A8',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.4,
    marginBottom: 7,
  },
  welcomeTitle: { color: '#FFFFFF', fontSize: 30, fontWeight: '900', lineHeight: 35, textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 5 },
  welcomeTitleGold: { color: '#FFC52E' },
  welcomeTagline: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', lineHeight: 20, marginTop: 8, marginBottom: 14, textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  heroSearchCard: { minHeight: 50, flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 28, padding: 5, marginTop: 4, shadowColor: '#001D42', shadowOpacity: 0.18, shadowRadius: 10, elevation: 4 },
  heroSearchInput: { flex: 1, minWidth: 0, height: 42, paddingHorizontal: 14, color: '#132B49', fontSize: 13 },
  heroSearchButton: { minHeight: 40, paddingHorizontal: 18, borderRadius: 22, backgroundColor: '#FFC52E', alignItems: 'center', justifyContent: 'center' },
  heroSearchButtonText: { color: '#09264B', fontSize: 13, fontWeight: '900' },
  heroExploreButton: {
    alignSelf: 'flex-start',
    marginTop: 10,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.8)',
    backgroundColor: 'rgba(5,48,103,0.35)',
  },
  heroExploreButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  heroSearchResults: { marginTop: 8, maxHeight: 150, backgroundColor: '#FFFFFF', borderRadius: 12, padding: 8 },
  heroSearchEmpty: { color: '#41546D', fontSize: 12, padding: 8 },

  countryPickerButton: {
    minHeight: 52,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: '#D7E6DC',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    marginBottom: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  countryPickerLabel: { color: '#66736A', fontSize: 13, fontWeight: '700' },
  countryPickerValue: { color: '#16804A', fontSize: 14, fontWeight: '900' },
  searchCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D7E6F8',
    borderRadius: 16,
    padding: 10,
    marginTop: 16,
  },
  searchInput: {
    backgroundColor: '#F8FAF8',
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 50,
    color: '#15251A',
    fontSize: 14,
  },
  searchResults: { marginTop: 10, gap: 8 },
  searchProductsButton: {
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#119B89',
    backgroundColor: '#FFFFFF',
  },
  searchProductsText: { color: '#119B89', fontSize: 12, fontWeight: '800' },
  homeBanner: {
    height: 150,
    marginTop: 18,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#16804A',
  },
  homeBannerImage: { width: '100%', height: '100%' },
  homeBannerImageBorder: { borderRadius: 16 },
  homeBannerOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
    backgroundColor: 'rgba(7, 42, 22, 0.48)',
  },
  homeBannerTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '900' },
  homeBannerDescription: { color: '#E8F4EB', fontSize: 12, lineHeight: 17, marginTop: 5 },
  sectionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18, justifyContent: 'space-between' },
  sectionCard: {
    width: '48%',
    flexBasis: '48%',
    minWidth: 0,
    flexShrink: 1,
    height: 150,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#1268C4',
    borderWidth: 1,
    borderColor: '#D5E6FA',
  },
  sectionImage: { width: '100%', height: '100%' },
  sectionOverlay: {
    flex: 1,
    backgroundColor: 'rgba(4, 35, 82, 0.34)',
    padding: 12,
    justifyContent: 'flex-end',
  },
  sectionTitleText: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  sectionSubtitle: { color: '#FFFFFF', fontSize: 11, lineHeight: 15, marginTop: 4, fontWeight: '700' },
  domainEmptyState: { marginTop: 18, padding: 20, borderRadius: 16, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#D7E6F8' },
  domainEmptyTitle: { color: '#0A2E5C', fontSize: 16, fontWeight: '900' },
  domainEmptyDescription: { color: '#52677F', fontSize: 12, lineHeight: 18, marginTop: 6 },
  quickCategoryStrip: { gap: 10, paddingTop: 16, paddingBottom: 2 },
  quickCategoryItem: {
    width: 92,
    minHeight: 82,
    borderRadius: 14,
    padding: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE9F7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickCategoryIcon: { color: '#0B69C7', fontSize: 24, fontWeight: '900' },
  quickCategoryLabel: { color: '#123A68', fontSize: 10, fontWeight: '800', textAlign: 'center', marginTop: 5 },
  trustSection: { marginTop: 22, padding: 16, borderRadius: 18, backgroundColor: '#E7F1FF' },
  trustHeading: { color: '#082B59', fontSize: 19, fontWeight: '900', textAlign: 'center', marginBottom: 14 },
  trustGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 },
  trustItem: { width: '47%', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4 },
  trustIcon: { color: '#0B69C7', fontSize: 26, fontWeight: '900', marginBottom: 5 },
  trustItemText: { color: '#123A68', fontSize: 12, fontWeight: '800', textAlign: 'center', lineHeight: 16 },
  professionalJoinCard: {
    marginTop: 16,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DCE9DF',
    backgroundColor: '#FFFFFF',
  },
  professionalJoinTitle: { color: '#15251A', fontSize: 17, fontWeight: '900' },
  professionalJoinDescription: { color: '#66736A', fontSize: 12, lineHeight: 18, marginTop: 5 },
  professionalJoinActions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  professionalJoinPrimary: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: '#16804A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  professionalJoinPrimaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  professionalJoinSecondary: {
    flex: 1,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#16804A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  professionalJoinSecondaryText: { color: '#16804A', fontSize: 12, fontWeight: '900' },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 26,
    marginBottom: 12,
  },
  sectionTitle: { color: '#15251A', fontSize: 19, fontWeight: '900', flexShrink: 1 },
  sectionAction: { color: '#16804A', fontSize: 13, fontWeight: '800', marginLeft: 12 },
  horizontalContent: { gap: 10, paddingRight: 4 },
  horizontalCard: { width: 292 },
  serviceImageCard: {
    width: 188,
    height: 132,
    borderRadius: 15,
    overflow: 'hidden',
    backgroundColor: '#DCE9DF',
  },
  serviceImage: { width: '100%', height: '100%' },
  serviceImageBorder: { borderRadius: 15 },
  serviceImageOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    padding: 12,
    backgroundColor: 'rgba(8, 35, 25, 0.28)',
  },
  serviceImageTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  serviceImageAction: { color: '#FFFFFF', fontSize: 10, fontWeight: '800', marginTop: 4 },
  categoryIntro: { color: '#66736A', fontSize: 12, lineHeight: 18, marginTop: -5, marginBottom: 10 },
  createAccountCta: { minHeight: 54, marginTop: 20, borderRadius: 28, backgroundColor: '#FFC52E', alignItems: 'center', justifyContent: 'center', shadowColor: '#0A3970', shadowOpacity: 0.15, shadowRadius: 8, elevation: 3 },
  createAccountCtaText: { color: '#082B59', fontSize: 16, fontWeight: '900' },
  joinSection: {
    marginTop: 24,
    marginBottom: 12,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: '#0756A7',
    borderWidth: 1,
    borderColor: '#0D6BC6',
  },
  joinPeopleImage: { width: '100%', height: 116, backgroundColor: '#0B63B8' },
  joinSectionCopy: { padding: 16 },
  joinSectionButton: {
    minHeight: 44,
    alignSelf: 'flex-start',
    marginTop: 12,
    paddingHorizontal: 18,
    borderRadius: 24,
    backgroundColor: '#FFC52E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinSectionButtonText: { color: '#082B59', fontSize: 13, fontWeight: '900' },
  joinSectionTitle: { color: '#FFFFFF', fontSize: 21, fontWeight: '900' },
  joinSectionSubtitle: { color: '#EAF3FF', fontSize: 12, lineHeight: 18, marginTop: 4 },
  roleAccessRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  roleAccessCard: {
    flex: 1,
    minWidth: 0,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DCE9DF',
    backgroundColor: '#FFFFFF',
  },
  roleAccessIcon: { color: '#16804A', fontSize: 24, fontWeight: '900' },
  roleAccessTitle: { color: '#15251A', fontSize: 15, fontWeight: '900', marginTop: 5 },
  roleAccessDescription: { color: '#66736A', fontSize: 11, lineHeight: 16, marginTop: 5, minHeight: 48 },
  roleAccessPrimary: {
    minHeight: 48,
    marginTop: 10,
    borderRadius: 24,
    backgroundColor: '#FFC52E',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  roleAccessPrimaryText: { color: '#09264B', fontSize: 13, fontWeight: '900' },
  roleAccessSecondary: {
    minHeight: 36,
    marginTop: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#16804A',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  roleAccessSecondaryText: { color: '#16804A', fontSize: 12, fontWeight: '900' },
  premiumIntro: { color: '#66736A', fontSize: 11, lineHeight: 16, marginTop: -5, marginBottom: 10 },
  productCard: {
    width: 210,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2EAE3',
    backgroundColor: '#FFFFFF',
    padding: 10,
  },
  productImage: { width: '100%', height: 125, borderRadius: 10, backgroundColor: '#E8EFF0' },
  productImageFallback: {
    width: '100%',
    height: 125,
    borderRadius: 10,
    backgroundColor: '#E6F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  productImageFallbackText: { color: '#119B89', fontWeight: '900' },
  productName: { color: '#17354A', fontSize: 14, fontWeight: '900', marginTop: 9, minHeight: 34 },
  productProvider: { color: '#66736A', fontSize: 11, marginTop: 4 },
  productPrice: { color: '#119B89', fontWeight: '900', marginTop: 6 },
  providerCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 14,
    padding: 12,
  },
  providerHeader: { flexDirection: 'row', alignItems: 'flex-start' },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: '#EAF6EE' },
  avatarFallback: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#EAF6EE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitial: { color: '#16804A', fontSize: 21, fontWeight: '900' },
  providerInfo: { flex: 1, marginLeft: 10 },
  providerName: { color: '#15251A', fontSize: 15, fontWeight: '900' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  verifiedBadge: {
    backgroundColor: '#EAF6EE',
    borderRadius: 8,
    paddingVertical: 3,
    paddingHorizontal: 6,
  },
  verifiedBadgeText: { color: '#16804A', fontSize: 9, fontWeight: '900' },
  sponsoredBadge: {
    backgroundColor: '#EEF2FF',
    borderRadius: 8,
    paddingVertical: 3,
    paddingHorizontal: 6,
  },
  sponsoredBadgeText: { color: '#4658A5', fontSize: 9, fontWeight: '900' },
  pendingBadge: {
    backgroundColor: '#FFF4E5',
    borderRadius: 8,
    paddingVertical: 3,
    paddingHorizontal: 6,
  },
  pendingBadgeText: { color: '#9A5A00', fontSize: 9, fontWeight: '900' },
  availabilityText: { color: '#66736A', fontSize: 10, fontWeight: '700' },
  providerMeta: { color: '#536358', fontSize: 11, lineHeight: 16, marginTop: 4 },
  providerAreas: { color: '#16804A', fontSize: 11, lineHeight: 16, marginTop: 3 },
  providerExperience: { color: '#66736A', fontSize: 10, lineHeight: 14, marginTop: 3 },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 14,
    padding: 18,
    alignItems: 'center',
  },
  emptyTitle: { color: '#15251A', fontSize: 14, fontWeight: '800', textAlign: 'center' },
  emptyHint: { color: '#66736A', fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 5 },
  center: { paddingVertical: 36, alignItems: 'center' },
  muted: { color: '#66736A', fontSize: 13, lineHeight: 20, marginTop: 8 },
  errorCard: {
    backgroundColor: '#FCECEC',
    padding: 13,
    borderRadius: 10,
    marginTop: 16,
  },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retry: { color: '#16804A', fontWeight: '800', marginTop: 8 },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E5ECE6',
    paddingHorizontal: 6,
    paddingTop: 8,
    paddingBottom: 18,
  },
  navItem: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 5 },
  navIcon: { color: '#52677F', fontSize: 23, lineHeight: 26, fontWeight: '900' },
  navIconActive: { color: '#0756A7' },
  navLabel: { color: '#52677F', fontSize: 11, fontWeight: '900', marginTop: 2 },
  navLabelActive: { color: '#0756A7' },
});

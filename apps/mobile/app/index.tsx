import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ImageBackground,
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
import { getTranslations, type Language } from '../lib/translations';
import { usePersistentLanguage } from '../lib/usePersistentLanguage';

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
};

type Profession = {
  id: string;
  name: string;
  slug: string;
  category_id: string;
  category_slug?: string | null;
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

const SECTION_ORDER: SectionKey[] = ['services', 'businesses', 'restaurants', 'transport'];

const SECTION_IMAGES: Record<SectionKey, number> = {
  services: require('../assets/images/welcome-services.png'),
  businesses: require('../assets/images/welcome-businesses.png'),
  restaurants: require('../assets/images/welcome-restaurants.png'),
  transport: require('../assets/images/welcome-transport.png'),
};

const POPULAR_PROFESSION_SLUGS = [
  'plumber',
  'electrician',
  'barber',
  'mechanic',
  'carpenter',
  'cleaner',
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

function firstName(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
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
        {provider.avatar_url ? (
          <Image source={{ uri: provider.avatar_url }} style={styles.avatar} />
        ) : (
          <View style={styles.avatarFallback}>
            <Text style={styles.avatarInitial}>
              {(provider.professional_name.trim()[0] ?? 'N').toUpperCase()}
            </Text>
          </View>
        )}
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

export default function MarketplaceDashboardScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ language?: string | string[] }>();
  const [language, setLanguage] = usePersistentLanguage(params.language);
  const copy = getTranslations(language).dashboard;
  const [welcomeName, setWelcomeName] = useState<string | null>(null);
  const [professions, setProfessions] = useState<Profession[]>([]);
  const [popularProfessions, setPopularProfessions] = useState<Profession[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [availableProviders, setAvailableProviders] = useState<Provider[]>([]);
  const [restaurantProviders, setRestaurantProviders] = useState<Provider[]>([]);
  const [transportProviders, setTransportProviders] = useState<Provider[]>([]);
  const [featuredProducts, setFeaturedProducts] = useState<FeaturedProduct[]>([]);
  const [productFeedError, setProductFeedError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Provider[]>([]);
  const [searching, setSearching] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: userResult, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      const userId = userResult.user?.id ?? null;
      const [profileResult, categoryResult, professionResult, providerResult, availableResult] =
        await Promise.all([
          userId
            ? supabase
                .from('profiles')
                .select('display_name, first_name')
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
            .select('id, name, slug, category_id')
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
      const profile = profileResult.data as {
        display_name?: string | null;
        first_name?: string | null;
      } | null;
      setWelcomeName(
        firstName(profile?.display_name) ??
          firstName(profile?.first_name) ??
          firstName(userResult.user?.user_metadata?.first_name) ??
          firstName(userResult.user?.user_metadata?.full_name),
      );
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
        }));
      setProfessions(activeProfessions);
      setPopularProfessions(
        activeProfessions
          .filter((profession) => POPULAR_PROFESSION_SLUGS.includes(profession.slug))
          .slice(0, 6),
      );
      const visibleProviders = (providerResult.data ?? []) as Provider[];
      const visibleAvailable = ((availableResult.data ?? []) as Provider[]).filter(
        (provider) => provider.profession_names.length > 0,
      );
      setProviders(visibleProviders);
      setAvailableProviders(visibleAvailable);
    } catch (reason) {
      setError(errorMessage(reason, copy.loadError));
    } finally {
      setLoading(false);
    }
  }, [copy.loadError]);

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
        setRestaurantProviders((restaurantResult.data ?? []) as Provider[]);
        setTransportProviders((transportResult.data ?? []) as Provider[]);
      } catch (reason) {
        if (active) setError(errorMessage(reason, copy.loadError));
      }
    })();
    return () => {
      active = false;
    };
  }, [copy.loadError]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
      void loadProductFeed();
    }, [loadDashboard, loadProductFeed]),
  );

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
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, []);

  function openProvider(providerId: string) {
    router.push({ pathname: '/providers/[id]', params: { id: providerId, language } } as Href);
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

  function openSection(section: SectionKey) {
    const providerTypeBySection: Record<SectionKey, string> = {
      services: 'service_provider',
      businesses: 'business',
      restaurants: 'restaurant',
      transport: 'transportation',
    };
    openProviders(undefined, undefined, providerTypeBySection[section]);
  }

  const searchActive = searchQuery.trim().length >= 2;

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
          <Pressable
            style={styles.profileButton}
            onPress={() => openRoute('/customer')}
            accessibilityRole="button"
            accessibilityLabel={copy.profile}
          >
            <Text style={styles.profileInitial}>{(welcomeName?.[0] ?? 'N').toUpperCase()}</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.welcomeTitle}>
          {welcomeName ? copy.welcome.replace('{name}', welcomeName) : copy.guestWelcome}
        </Text>
        <Pressable
          style={styles.locationButton}
          onPress={() => openProviders()}
          accessibilityRole="button"
          accessibilityLabel={copy.changeLocation}
        >
          <Text style={styles.location}>
            ⌖ {copy.location} · {copy.changeLocation}
          </Text>
        </Pressable>

        <View style={styles.searchCard}>
          <TextInput
            style={styles.searchInput}
            placeholder={copy.searchPlaceholder}
            placeholderTextColor="#7A877C"
            value={searchQuery}
            onChangeText={handleSearchChange}
            returnKeyType="search"
            maxLength={200}
            accessibilityLabel={copy.searchTitle}
          />
          {searchActive ? (
            <View style={styles.searchResults}>
              {searching ? (
                <ActivityIndicator color="#16804A" />
              ) : searchResults.length ? (
                searchResults.map((provider) => (
                  <ProviderCard
                    key={provider.provider_id}
                    provider={provider}
                    language={language}
                    onPress={() => openProvider(provider.provider_id)}
                  />
                ))
              ) : (
                <EmptyState title={copy.searchNoResults} hint={copy.searchNoResultsHint} />
              )}
              <Pressable
                style={styles.searchProductsButton}
                onPress={() =>
                  router.push({
                    pathname: '/products',
                    params: { search: searchQuery.trim(), language },
                  } as unknown as Href)
                }
                accessibilityRole="button"
              >
                <Text style={styles.searchProductsText}>{copy.searchProducts} ›</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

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
            <View style={styles.sectionGrid}>
              {SECTION_ORDER.map((section) => {
                const title =
                  section === 'services'
                    ? copy.services
                    : section === 'businesses'
                      ? copy.businesses
                      : section === 'restaurants'
                        ? copy.restaurants
                        : copy.transport;
                const subtitle =
                  section === 'services'
                    ? copy.servicesSubtitle
                    : section === 'businesses'
                      ? copy.businessesSubtitle
                      : section === 'restaurants'
                        ? copy.restaurantsSubtitle
                        : copy.transportSubtitle;
                return (
                  <Pressable
                    key={section}
                    style={styles.sectionCard}
                    onPress={() => openSection(section)}
                    accessibilityRole="button"
                    accessibilityLabel={title}
                  >
                    <ImageBackground source={SECTION_IMAGES[section]} style={styles.sectionImage}>
                      <View style={styles.sectionOverlay}>
                        <Text style={styles.sectionTitleText}>{title}</Text>
                        <Text style={styles.sectionSubtitle} numberOfLines={2}>
                          {subtitle}
                        </Text>
                      </View>
                    </ImageBackground>
                  </Pressable>
                );
              })}
            </View>

            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={() => void loadDashboard()}>
                  <Text style={styles.retry}>{copy.retry}</Text>
                </Pressable>
              </View>
            ) : null}

            <SectionHeader
              title={copy.popularServices}
              actionLabel={copy.viewAll}
              onAction={() => openProviders()}
            />
            {popularProfessions.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalContent}
              >
                {popularProfessions.map((profession) => (
                  <Pressable
                    key={profession.id}
                    style={styles.popularCard}
                    onPress={() => openProfession(profession)}
                    accessibilityRole="button"
                    accessibilityLabel={copy.openProfession.replace('{name}', profession.name)}
                  >
                    <Text style={styles.popularName} numberOfLines={2}>
                      {profession.name}
                    </Text>
                    <Text style={styles.popularArrow}>›</Text>
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <EmptyState title={copy.noPopularServices} />
            )}

            <SectionHeader
              title={copy.nearbyProfessionals}
              actionLabel={copy.viewAll}
              onAction={() => openProviders()}
            />
            <HorizontalProviders
              providers={availableProviders.slice(0, 10)}
              language={language}
              onOpen={(provider) => openProvider(provider.provider_id)}
            />
            {!availableProviders.length ? <EmptyState title={copy.noNearbyProfessionals} /> : null}

            <SectionHeader
              title={copy.featuredBusinesses}
              actionLabel={copy.viewAll}
              onAction={() => openProviders()}
            />
            <HorizontalProviders
              providers={providers.slice(0, 10)}
              language={language}
              onOpen={(provider) => openProvider(provider.provider_id)}
            />
            {!providers.length ? <EmptyState title={copy.noFeaturedBusinesses} /> : null}

            <SectionHeader
              title={copy.featuredProducts}
              actionLabel={copy.viewAllProducts}
              onAction={() => openRoute('/products')}
            />
            {productFeedError ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{productFeedError}</Text>
                <Pressable onPress={() => void loadProductFeed()}>
                  <Text style={styles.retry}>{copy.retry}</Text>
                </Pressable>
              </View>
            ) : featuredProducts.length ? (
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
            ) : (
              <EmptyState title={copy.noFeaturedProducts} />
            )}

            <SectionHeader title={copy.recentlyAdded} />
            {providers.length ? (
              <HorizontalProviders
                providers={providers.slice(0, 8)}
                language={language}
                onOpen={(provider) => openProvider(provider.provider_id)}
              />
            ) : (
              <EmptyState title={copy.noFeaturedBusinesses} />
            )}

            <SectionHeader
              title={copy.restaurantsSection}
              actionLabel={copy.viewProviders}
              onAction={() => openProviders()}
            />
            <HorizontalProviders
              providers={restaurantProviders}
              language={language}
              onOpen={(provider) => openProvider(provider.provider_id)}
            />
            {!restaurantProviders.length ? <EmptyState title={copy.noRestaurants} /> : null}

            <SectionHeader
              title={copy.transportProviders}
              actionLabel={copy.viewProviders}
              onAction={() => openProviders()}
            />
            <HorizontalProviders
              providers={transportProviders}
              language={language}
              onOpen={(provider) => openProvider(provider.provider_id)}
            />
            {!transportProviders.length ? <EmptyState title={copy.noTransportProviders} /> : null}
          </>
        )}
      </ScrollView>

      <View style={styles.bottomNav}>
        {(
          [
            { key: 'home', label: copy.home, pathname: '/', active: true },
            { key: 'explore', label: copy.explore, pathname: '/providers', active: false },
            { key: 'messages', label: copy.messages, pathname: '/messages', active: false },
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
  container: { flex: 1, backgroundColor: '#F5F8F5' },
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
  brand: { color: '#16804A', fontSize: 16, fontWeight: '900', letterSpacing: 1.2 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  languageOptions: { flexDirection: 'row', gap: 5 },
  languageOption: {
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 8,
    backgroundColor: '#FFFFFF',
  },
  languageActive: { backgroundColor: '#EAF6EE', borderColor: '#16804A' },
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
  welcomeTitle: { color: '#15251A', fontSize: 24, fontWeight: '900', lineHeight: 30 },
  location: { color: '#66736A', fontSize: 13, fontWeight: '700', marginTop: 5 },
  locationButton: { alignSelf: 'flex-start' },
  searchCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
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
  sectionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 22 },
  sectionCard: {
    width: '48.5%',
    minWidth: 150,
    height: 118,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#16804A',
  },
  sectionImage: { width: '100%', height: '100%' },
  sectionOverlay: {
    flex: 1,
    backgroundColor: 'rgba(7, 42, 22, 0.52)',
    padding: 12,
    justifyContent: 'flex-end',
  },
  sectionTitleText: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  sectionSubtitle: { color: '#DDF2E4', fontSize: 11, lineHeight: 15, marginTop: 4 },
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
  popularCard: {
    width: 150,
    minHeight: 74,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 14,
    padding: 13,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  popularName: { color: '#15251A', fontSize: 14, fontWeight: '800', flex: 1, lineHeight: 19 },
  popularArrow: { color: '#16804A', fontSize: 24, fontWeight: '700', marginLeft: 8 },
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
  navIcon: { color: '#66736A', fontSize: 21, lineHeight: 24 },
  navIconActive: { color: '#16804A' },
  navLabel: { color: '#66736A', fontSize: 10, fontWeight: '700', marginTop: 1 },
  navLabelActive: { color: '#16804A' },
});

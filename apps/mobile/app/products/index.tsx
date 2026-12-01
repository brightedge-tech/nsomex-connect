import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import InlineSelect, { type InlineSelectOption } from '../../components/InlineSelect';
import { supabase } from '../../lib/supabase';
import { getTranslations, resolveLanguage, type Language } from '../../lib/translations';

type Category = { id: string; name: string };
type ProductRow = {
  id: string;
  provider_id: string;
  category_id: string | null;
  name: string;
  description: string | null;
  price: number | null;
  pricing_type: string;
  stock_status: 'available' | 'limited' | 'out_of_stock' | 'preorder';
  currency_code: string | null;
  image_url: string | null;
  created_at: string;
  provider_name: string;
  verification_status: string;
};
type ProductSearchRow = Omit<ProductRow, 'image_url'> & { image_path: string | null };
type Filters = {
  search: string;
  location: string;
  categoryId: string;
  availability: string;
  minimum: string;
  maximum: string;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

const PAGE_SIZE = 20;

export default function ProductDiscoveryScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    language?: string | string[];
    search?: string | string[];
  }>();
  const [language, setLanguage] = useState<Language>(resolveLanguage(firstParam(params.language)));
  const initialSearch = firstParam(params.search) ?? '';
  const copy = getTranslations(language).productDiscovery;
  const [categories, setCategories] = useState<Category[]>([]);
  const [search, setSearch] = useState(initialSearch);
  const [location, setLocation] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [availability, setAvailability] = useState('');
  const [minimum, setMinimum] = useState('');
  const [maximum, setMaximum] = useState('');
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const cursorRef = useRef<{ createdAt: string; id: string } | null>(null);
  const requestIdRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const filtersRef = useRef<Filters>({
    search: initialSearch,
    location: '',
    categoryId: '',
    availability: '',
    minimum: '',
    maximum: '',
  });

  const categoryOptions: InlineSelectOption[] = [
    { value: '', label: copy.anyCategory },
    ...categories.map((category) => ({ value: category.id, label: category.name })),
  ];
  const availabilityOptions: InlineSelectOption[] = [
    { value: '', label: copy.anyAvailability },
    { value: 'available', label: copy.available },
    { value: 'limited', label: copy.limited },
    { value: 'out_of_stock', label: copy.outOfStock },
    { value: 'preorder', label: copy.preorder },
  ];

  const loadProducts = useCallback(
    async (filters: Filters, append = false) => {
      const requestId = ++requestIdRef.current;
      if (!append) {
        loadingMoreRef.current = false;
        filtersRef.current = filters;
        cursorRef.current = null;
        setProducts([]);
        setHasMore(false);
        setLoading(true);
      } else {
        if (!cursorRef.current || loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }
      setError('');
      try {
        const minimumValue = filters.minimum.trim() ? Number(filters.minimum) : null;
        const maximumValue = filters.maximum.trim() ? Number(filters.maximum) : null;
        if (
          (minimumValue !== null && (!Number.isFinite(minimumValue) || minimumValue < 0)) ||
          (maximumValue !== null && (!Number.isFinite(maximumValue) || maximumValue < 0)) ||
          (minimumValue !== null && maximumValue !== null && minimumValue > maximumValue)
        ) {
          throw new Error(copy.invalidPrice);
        }

        const [productResult, categoryResult] = await Promise.all([
          supabase.rpc('search_marketplace_products', {
            p_search: filters.search.trim() || null,
            p_location: filters.location.trim() || null,
            p_category_id: filters.categoryId || null,
            p_availability: filters.availability || null,
            p_minimum_price: minimumValue,
            p_maximum_price: maximumValue,
            p_before_created_at: append ? cursorRef.current?.createdAt : null,
            p_before_id: append ? cursorRef.current?.id : null,
            p_page_size: PAGE_SIZE,
          }),
          supabase
            .from('service_categories')
            .select('id, name')
            .eq('marketplace_type', 'business')
            .eq('is_active', true)
            .order('name')
            .limit(500),
        ]);
        if (productResult.error) throw productResult.error;
        if (categoryResult.error) throw categoryResult.error;
        if (requestId !== requestIdRef.current) return;
        if (!append) setCategories((categoryResult.data ?? []) as Category[]);

        const page = (productResult.data ?? []) as ProductSearchRow[];
        const lastProduct = page.at(-1);
        cursorRef.current =
          lastProduct && page.length === PAGE_SIZE
            ? { createdAt: lastProduct.created_at, id: lastProduct.id }
            : null;
        setHasMore(cursorRef.current !== null);

        const productsWithImages = await Promise.all(
          page.map(async (row): Promise<ProductRow> => {
            const imageUrl = row.image_path
              ? await supabase.storage
                  .from('marketplace-images')
                  .createSignedUrl(row.image_path, 15 * 60)
              : null;
            if (imageUrl && imageUrl.error) throw imageUrl.error;
            return {
              ...row,
              image_url: imageUrl?.data.signedUrl ?? null,
            };
          }),
        );
        if (requestId !== requestIdRef.current) return;
        setProducts((current) => {
          const byId = new Map(current.map((product) => [product.id, product]));
          for (const product of productsWithImages) byId.set(product.id, product);
          return [...byId.values()].sort(
            (left, right) =>
              right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id),
          );
        });
      } catch (reason) {
        if (requestId !== requestIdRef.current) return;
        setError(reason instanceof Error ? reason.message : copy.loadError);
        if (!append) setProducts([]);
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
          loadingMoreRef.current = false;
        }
      }
    },
    [copy.invalidPrice, copy.loadError],
  );

  useFocusEffect(
    useCallback(() => {
      void loadProducts({
        search: initialSearch,
        location: '',
        categoryId: '',
        availability: '',
        minimum: '',
        maximum: '',
      });
    }, [initialSearch, loadProducts]),
  );

  function applyFilters() {
    void loadProducts({ search, location, categoryId, availability, minimum, maximum });
  }

  function loadMore() {
    void loadProducts(filtersRef.current, true);
  }

  function formatPrice(product: ProductRow) {
    if (product.price === null) {
      return product.pricing_type === 'request_quote'
        ? getTranslations(language).productDetail.requestQuote
        : getTranslations(language).productDetail.noPublicPrice;
    }
    const price = `${product.currency_code ?? 'XAF'} ${new Intl.NumberFormat(
      language === 'fr' ? 'fr-CM' : 'en-CM',
    ).format(Number(product.price))}`;
    return product.pricing_type === 'starting_from'
      ? `${getTranslations(language).productDetail.priceStartingFrom} ${price}`
      : price;
  }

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
              onPress={() => setLanguage(option)}
              style={[styles.languageOption, language === option && styles.languageActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: language === option }}
            >
              <Text style={styles.languageText}>{option.toUpperCase()}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>
        <View style={styles.filterCard}>
          <Text style={styles.label}>{copy.search}</Text>
          <TextInput
            style={styles.input}
            value={search}
            onChangeText={setSearch}
            placeholder={copy.searchPlaceholder}
            maxLength={200}
            returnKeyType="search"
            onSubmitEditing={applyFilters}
          />
          <Text style={styles.label}>{copy.location}</Text>
          <TextInput
            style={styles.input}
            value={location}
            onChangeText={setLocation}
            placeholder={copy.locationPlaceholder}
            maxLength={120}
            returnKeyType="search"
            onSubmitEditing={applyFilters}
          />
          <InlineSelect
            label={copy.category}
            value={categoryId}
            options={categoryOptions}
            onChange={setCategoryId}
            placeholder={copy.anyCategory}
          />
          <InlineSelect
            label={copy.availability}
            value={availability}
            options={availabilityOptions}
            onChange={setAvailability}
            placeholder={copy.anyAvailability}
          />
          <View style={styles.priceRow}>
            <View style={styles.priceInput}>
              <Text style={styles.label}>{copy.minimumPrice}</Text>
              <TextInput
                style={styles.input}
                value={minimum}
                onChangeText={setMinimum}
                keyboardType="decimal-pad"
                maxLength={12}
              />
            </View>
            <View style={styles.priceInput}>
              <Text style={styles.label}>{copy.maximumPrice}</Text>
              <TextInput
                style={styles.input}
                value={maximum}
                onChangeText={setMaximum}
                keyboardType="decimal-pad"
                maxLength={12}
              />
            </View>
          </View>
          <Pressable style={styles.applyButton} onPress={applyFilters} accessibilityRole="button">
            <Text style={styles.applyText}>{copy.apply}</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionTitle}>
          {copy.results} · {products.length}
        </Text>
        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={applyFilters}>
              <Text style={styles.retry}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : null}
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#119B89" />
            <Text style={styles.muted}>{copy.loading}</Text>
          </View>
        ) : products.length ? (
          <View>
            {products.map((product) => (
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
              >
                {product.image_url ? (
                  <Image source={{ uri: product.image_url }} style={styles.productImage} />
                ) : (
                  <View style={styles.imageFallback}>
                    <Text style={styles.fallbackText}>NSOMEX</Text>
                  </View>
                )}
                <View style={styles.productCopy}>
                  <Text style={styles.productName}>{product.name}</Text>
                  {product.description ? (
                    <Text style={styles.description} numberOfLines={3}>
                      {product.description}
                    </Text>
                  ) : null}
                  <Text style={styles.providerName}>{product.provider_name}</Text>
                  {product.verification_status === 'verified' ? (
                    <Text style={styles.verified}>
                      {getTranslations(language).dashboard.verified}
                    </Text>
                  ) : null}
                  <Text style={styles.price}>{formatPrice(product)}</Text>
                  <Text style={styles.stock}>
                    {product.stock_status === 'available'
                      ? copy.available
                      : product.stock_status === 'limited'
                        ? copy.limited
                        : product.stock_status === 'preorder'
                          ? copy.preorder
                          : copy.outOfStock}
                  </Text>
                </View>
              </Pressable>
            ))}
            {hasMore ? (
              <Pressable
                style={styles.applyButton}
                onPress={loadMore}
                disabled={loadingMore}
                accessibilityRole="button"
              >
                {loadingMore ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.applyText}>{copy.loadMore}</Text>
                )}
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>{copy.noProducts}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7F8' },
  header: {
    paddingHorizontal: 18,
    paddingBottom: 13,
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderColor: '#E4EBED',
  },
  back: { color: '#119B89', fontWeight: '800' },
  languageOptions: { flexDirection: 'row', gap: 6 },
  languageOption: { borderWidth: 1, borderColor: '#DDE6E8', borderRadius: 16, padding: 6 },
  languageActive: { backgroundColor: '#E6F5F2', borderColor: '#119B89' },
  languageText: { color: '#17354A', fontSize: 11, fontWeight: '800' },
  content: { padding: 18, paddingBottom: 45 },
  brand: { color: '#119B89', fontSize: 13, fontWeight: '900', letterSpacing: 1.4 },
  title: { color: '#17354A', fontSize: 26, fontWeight: '900', marginTop: 14 },
  subtitle: { color: '#526873', lineHeight: 21, marginTop: 6, marginBottom: 15 },
  filterCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    padding: 15,
    borderWidth: 1,
    borderColor: '#E3EAEC',
  },
  label: { color: '#17354A', fontSize: 12, fontWeight: '800', marginTop: 11, marginBottom: 5 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: '#DDE6E8',
    borderRadius: 9,
    paddingHorizontal: 11,
    color: '#17354A',
    backgroundColor: '#FFFFFF',
  },
  priceRow: { flexDirection: 'row', gap: 10 },
  priceInput: { flex: 1 },
  applyButton: {
    minHeight: 46,
    backgroundColor: '#119B89',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 15,
  },
  applyText: { color: '#FFFFFF', fontWeight: '900' },
  sectionTitle: {
    color: '#17354A',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 22,
    marginBottom: 10,
  },
  productCard: {
    flexDirection: 'row',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E3EAEC',
    padding: 11,
    marginBottom: 10,
  },
  productImage: { width: 92, height: 100, borderRadius: 10, backgroundColor: '#E8EFF0' },
  imageFallback: {
    width: 92,
    height: 100,
    borderRadius: 10,
    backgroundColor: '#E6F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackText: { color: '#119B89', fontSize: 10, fontWeight: '900' },
  productCopy: { flex: 1 },
  productName: { color: '#17354A', fontSize: 15, fontWeight: '900' },
  description: { color: '#526873', fontSize: 12, lineHeight: 17, marginTop: 4 },
  providerName: { color: '#526873', fontSize: 11, marginTop: 5 },
  verified: { color: '#119B89', fontSize: 10, fontWeight: '800', marginTop: 2 },
  price: { color: '#119B89', fontSize: 14, fontWeight: '900', marginTop: 6 },
  stock: { color: '#526873', fontSize: 11, marginTop: 3 },
  center: { padding: 35, alignItems: 'center' },
  muted: { color: '#526873', marginTop: 8 },
  emptyCard: { borderRadius: 14, backgroundColor: '#FFFFFF', padding: 19, alignItems: 'center' },
  emptyText: { color: '#526873', textAlign: 'center' },
  errorCard: { borderRadius: 10, backgroundColor: '#FCECEC', padding: 13 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retry: { color: '#119B89', fontWeight: '800', marginTop: 8 },
});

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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../../lib/supabase';
import { createMarketplaceInquiryId, startMarketplaceInquiry } from '../../lib/marketplace';
import { getTranslations, resolveLanguage, type Language } from '../../lib/translations';

type Product = {
  id: string;
  provider_id: string;
  name: string;
  description: string | null;
  price: number | null;
  pricing_type: string;
  stock_status: 'available' | 'limited' | 'out_of_stock' | 'preorder';
  currency_code: string | null;
};

type Provider = {
  provider_id: string;
  professional_name: string;
  verification_status: string;
  category_name: string | null;
  logo_path: string | null;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function ProductDetailScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string | string[]; language?: string | string[] }>();
  const productId = firstParam(params.id);
  const [language, setLanguage] = useState<Language>(resolveLanguage(firstParam(params.language)));
  const copy = getTranslations(language).productDetail;
  const [product, setProduct] = useState<Product | null>(null);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [providerImage, setProviderImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [contacting, setContacting] = useState(false);
  const [error, setError] = useState('');
  const inquiryId = useState(createMarketplaceInquiryId)[0];

  const loadProduct = useCallback(async () => {
    if (!productId) {
      setError(copy.loadError);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data: row, error: productError } = await supabase
        .from('provider_products')
        .select(
          'id, provider_id, name, description, price, pricing_type, stock_status, currencies(code)',
        )
        .eq('id', productId)
        .eq('publication_status', 'published')
        .maybeSingle();
      if (productError) throw productError;
      if (!row) throw new Error(copy.loadError);

      const currencyRows = row.currencies as { code: string }[] | null;
      const currency = currencyRows?.[0] ?? null;
      const productData: Product = {
        id: row.id,
        provider_id: row.provider_id,
        name: row.name,
        description: row.description,
        price: row.price,
        pricing_type: row.pricing_type,
        stock_status: row.stock_status,
        currency_code: currency?.code ?? null,
      };
      const [providerResult, imageResult] = await Promise.all([
        supabase
          .from('provider_directory')
          .select('provider_id, professional_name, verification_status, category_name, logo_path')
          .eq('provider_id', productData.provider_id)
          .maybeSingle(),
        supabase
          .from('provider_product_images')
          .select('id, storage_path')
          .eq('provider_id', productData.provider_id)
          .eq('product_id', productData.id)
          .order('sort_order')
          .limit(10),
      ]);
      if (providerResult.error) throw providerResult.error;
      if (imageResult.error) throw imageResult.error;
      if (!providerResult.data) throw new Error(copy.loadError);

      const signedImages = await Promise.all(
        (imageResult.data ?? []).map(async (image) => {
          const { data, error: signedError } = await supabase.storage
            .from('marketplace-images')
            .createSignedUrl(image.storage_path, 15 * 60);
          if (signedError) throw signedError;
          return data.signedUrl;
        }),
      );
      const logo = providerResult.data.logo_path
        ? await supabase.storage
            .from('marketplace-images')
            .createSignedUrl(providerResult.data.logo_path, 15 * 60)
        : null;
      if (logo?.error) throw logo.error;

      setProduct(productData);
      setProvider(providerResult.data as Provider);
      setImages(signedImages);
      setProviderImage(logo?.data.signedUrl ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError, productId]);

  useFocusEffect(
    useCallback(() => {
      void loadProduct();
    }, [loadProduct]),
  );

  async function contactSeller() {
    if (!product || !provider || contacting) return;
    setContacting(true);
    setError('');
    try {
      const { data, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!data.user) {
        router.push({
          pathname: '/account',
          params: {
            role: 'customer',
            mode: 'login',
            language,
            returnTo: `/products/${product.id}`,
          },
        } as unknown as Href);
        return;
      }

      const conversationId = await startMarketplaceInquiry({
        id: inquiryId,
        providerId: provider.provider_id,
        type: 'product',
        productId: product.id,
        message: copy.enquiryMessage.replace('{product}', product.name),
      });
      router.push({
        pathname: '/messages/[conversationId]',
        params: { conversationId, language },
      } as Href);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setContacting(false);
    }
  }

  function formatPrice() {
    if (!product) return '';
    if (product.price !== null) {
      const amount = new Intl.NumberFormat(language === 'fr' ? 'fr-CM' : 'en-CM', {
        maximumFractionDigits: 2,
      }).format(Number(product.price));
      const price = `${product.currency_code ?? 'XAF'} ${amount}`;
      return product.pricing_type === 'starting_from'
        ? `${copy.priceStartingFrom} ${price}`
        : price;
    }
    if (product.pricing_type === 'request_quote') return copy.requestQuote;
    if (product.pricing_type === 'negotiable') return copy.priceNegotiable;
    return copy.noPublicPrice;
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
      <ScrollView contentContainerStyle={styles.content}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#119B89" />
            <Text style={styles.muted}>{copy.loading}</Text>
          </View>
        ) : error && !product ? (
          <View style={styles.card}>
            <Text style={styles.error}>{error}</Text>
            <Pressable onPress={() => void loadProduct()} style={styles.secondaryButton}>
              <Text style={styles.secondaryText}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : product && provider ? (
          <>
            <Text style={styles.brand}>NSOMEX CONNECT</Text>
            {images.length ? (
              <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
                {images.map((image, index) => (
                  <Image
                    key={`${image}-${index}`}
                    source={{ uri: image }}
                    style={styles.heroImage}
                  />
                ))}
              </ScrollView>
            ) : (
              <View style={styles.imagePlaceholder}>
                <Text style={styles.placeholderText}>NSOMEX</Text>
              </View>
            )}
            <View style={styles.card}>
              <Text style={styles.title}>{product.name}</Text>
              <Text style={styles.price}>{formatPrice()}</Text>
              <Text style={styles.availability}>
                {product.stock_status === 'available'
                  ? copy.available
                  : product.stock_status === 'limited'
                    ? copy.limited
                    : product.stock_status === 'preorder'
                      ? copy.preorder
                      : copy.outOfStock}
              </Text>
              <Text style={styles.sectionTitle}>{copy.description}</Text>
              <Text style={styles.body}>{product.description || copy.noPublicPrice}</Text>
              <Pressable
                style={styles.providerCard}
                onPress={() =>
                  router.push({
                    pathname: '/providers/[id]',
                    params: { id: provider.provider_id, language },
                  } as Href)
                }
                accessibilityRole="button"
              >
                {providerImage ? (
                  <Image source={{ uri: providerImage }} style={styles.providerLogo} />
                ) : (
                  <View style={styles.providerLogoFallback}>
                    <Text style={styles.providerInitial}>
                      {provider.professional_name.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={styles.providerCopy}>
                  <Text style={styles.providerLabel}>{copy.provider}</Text>
                  <Text style={styles.providerName}>{provider.professional_name}</Text>
                  {provider.verification_status === 'verified' ? (
                    <Text style={styles.verified}>
                      {getTranslations(language).dashboard.verified}
                    </Text>
                  ) : null}
                </View>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Pressable
                style={[styles.primaryButton, contacting && styles.disabled]}
                onPress={() => void contactSeller()}
                disabled={contacting || product.stock_status === 'out_of_stock'}
                accessibilityRole="button"
              >
                {contacting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryText}>{copy.contact}</Text>
                )}
              </Pressable>
            </View>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7F8' },
  header: {
    paddingHorizontal: 18,
    paddingBottom: 13,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#E6ECEE',
  },
  back: { color: '#119B89', fontWeight: '800', fontSize: 15 },
  languageOptions: { flexDirection: 'row', gap: 6 },
  languageOption: {
    borderWidth: 1,
    borderColor: '#DDE6E8',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 9,
  },
  languageActive: { backgroundColor: '#E6F5F2', borderColor: '#119B89' },
  languageText: { color: '#17354A', fontSize: 11, fontWeight: '800' },
  content: { padding: 18, paddingBottom: 45 },
  brand: {
    color: '#17354A',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1.4,
    marginBottom: 12,
  },
  heroImage: {
    width: 340,
    height: 260,
    borderRadius: 16,
    marginRight: 10,
    backgroundColor: '#E8EFF0',
  },
  imagePlaceholder: {
    height: 220,
    borderRadius: 16,
    backgroundColor: '#E6F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderText: { color: '#119B89', fontSize: 22, fontWeight: '900' },
  card: {
    marginTop: 14,
    padding: 17,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E3EAEC',
  },
  title: { color: '#17354A', fontSize: 25, fontWeight: '900' },
  price: { color: '#119B89', fontSize: 20, fontWeight: '900', marginTop: 9 },
  availability: { color: '#4C6875', fontSize: 13, fontWeight: '700', marginTop: 5 },
  sectionTitle: {
    color: '#17354A',
    fontSize: 16,
    fontWeight: '900',
    marginTop: 22,
    marginBottom: 7,
  },
  body: { color: '#526873', fontSize: 14, lineHeight: 21 },
  providerCard: {
    marginTop: 20,
    paddingTop: 14,
    borderTopWidth: 1,
    borderColor: '#E9EFF0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  providerLogo: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#E6F5F2' },
  providerLogoFallback: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#E6F5F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerInitial: { color: '#119B89', fontWeight: '900', fontSize: 19 },
  providerCopy: { flex: 1 },
  providerLabel: { color: '#627781', fontSize: 11, fontWeight: '700' },
  providerName: { color: '#17354A', fontSize: 14, fontWeight: '900', marginTop: 2 },
  verified: { color: '#119B89', fontSize: 11, fontWeight: '800', marginTop: 3 },
  chevron: { color: '#119B89', fontSize: 24, fontWeight: '900' },
  primaryButton: {
    minHeight: 48,
    marginTop: 17,
    borderRadius: 11,
    backgroundColor: '#119B89',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  secondaryButton: {
    alignSelf: 'flex-start',
    marginTop: 14,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  secondaryText: { color: '#119B89', fontWeight: '800' },
  disabled: { opacity: 0.6 },
  error: { color: '#9E3030', lineHeight: 20, marginTop: 10 },
  muted: { color: '#526873', marginTop: 10 },
  center: { paddingVertical: 55, alignItems: 'center' },
});

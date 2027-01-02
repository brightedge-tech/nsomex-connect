import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import InlineSelect, { type InlineSelectOption } from '../../components/InlineSelect';
import { supabase } from '../../lib/supabase';
import { resolveActiveProviderProfileId } from '../../lib/providerProfiles';
import { getTranslations } from '../../lib/translations';
import {
  maxMarketplaceImageBytes,
  uploadImageWithProgress,
  validateMarketplaceImage,
} from '../../lib/storageUpload';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type StorefrontInfo = {
  provider_id: string;
  provider_type: string;
  publication_status: string;
};
type Product = {
  id: string;
  name: string;
  description: string | null;
  category_id: string | null;
  price: number | null;
  currency_id: string | null;
  pricing_type: string;
  stock_status: string;
  publication_status: string;
};
type ProductCategory = { id: string; name: string };
type Currency = { id: string; code: string; name: string };
type ProductImage = { id: string; product_id: string; storage_path: string; image_url: string };
type PickedImage = DocumentPicker.DocumentPickerAsset;

const pricingTypes = ['fixed', 'negotiable', 'starting_from', 'request_quote', 'no_public_price'];
const stockStatuses = ['available', 'limited', 'out_of_stock', 'preorder'];

function uniqueImagePath(providerId: string, productId: string, image: PickedImage) {
  const extension =
    image.mimeType === 'image/png' ? 'png' : image.mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `${providerId}/products/${productId}/${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2)}.${extension}`;
}

export default function ProviderProductsScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    providerId?: string | string[];
  }>();
  const requestedProviderId = Array.isArray(params.providerId)
    ? params.providerId[0]
    : params.providerId;
  const languageParam = Array.isArray(params.language) ? params.language[0] : params.language;
  const [language, setLanguage] = usePersistentLanguage(languageParam);
  const copy = getTranslations(language).providerMarketplace;
  const shared = copy.common;
  const productCopy = copy.product;
  const insets = useSafeAreaInsets();

  const [storefront, setStorefront] = useState<StorefrontInfo | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [imagesByProduct, setImagesByProduct] = useState<Record<string, ProductImage[]>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceText, setPriceText] = useState('');
  const [currencyId, setCurrencyId] = useState('');
  const [pricingType, setPricingType] = useState('no_public_price');
  const [stockStatus, setStockStatus] = useState('available');
  const [pickedImages, setPickedImages] = useState<PickedImage[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const [storefrontResult, productResult, categoryResult, currencyResult] = await Promise.all([
        supabase
          .from('provider_storefronts')
          .select('provider_id, provider_type, publication_status')
          .eq('provider_id', providerId)
          .single(),
        supabase
          .from('provider_products')
          .select(
            'id, name, description, category_id, price, currency_id, pricing_type, stock_status, publication_status',
          )
          .eq('provider_id', providerId)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('service_categories')
          .select('id, name')
          .eq('marketplace_type', 'business')
          .eq('is_active', true)
          .order('name')
          .limit(200),
        supabase
          .from('currencies')
          .select('id, code, name')
          .eq('is_active', true)
          .order('code')
          .limit(100),
      ]);
      if (storefrontResult.error) throw storefrontResult.error;
      if (productResult.error) throw productResult.error;
      if (categoryResult.error) throw categoryResult.error;
      if (currencyResult.error) throw currencyResult.error;

      const rows = (productResult.data ?? []) as Product[];
      let signedImages: ProductImage[] = [];
      if (rows.length) {
        const { data: imageRows, error: imagesError } = await supabase
          .from('provider_product_images')
          .select('id, product_id, storage_path')
          .eq('provider_id', providerId)
          .in(
            'product_id',
            rows.map((row) => row.id),
          )
          .order('sort_order')
          .limit(500);
        if (imagesError) throw imagesError;
        signedImages = await Promise.all(
          (imageRows ?? []).map(async (image) => {
            const { data, error: signedError } = await supabase.storage
              .from('marketplace-images')
              .createSignedUrl(image.storage_path, 15 * 60);
            if (signedError) throw signedError;
            return {
              id: image.id,
              product_id: image.product_id,
              storage_path: image.storage_path,
              image_url: data.signedUrl,
            } satisfies ProductImage;
          }),
        );
      }

      setStorefront(storefrontResult.data as StorefrontInfo);
      setProducts(rows);
      setCategories((categoryResult.data ?? []) as ProductCategory[]);
      const currencyRows = (currencyResult.data ?? []) as Currency[];
      setCurrencies(currencyRows);
      setImagesByProduct(
        signedImages.reduce<Record<string, ProductImage[]>>((grouped, image) => {
          grouped[image.product_id] = [...(grouped[image.product_id] ?? []), image];
          return grouped;
        }, {}),
      );
      if (!currencyId)
        setCurrencyId(currencyRows.find((currency) => currency.code === 'XAF')?.id ?? '');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setLoading(false);
    }
  }, [currencyId, requestedProviderId, shared.error]);

  useFocusEffect(
    useCallback(() => {
      void loadProducts();
    }, [loadProducts]),
  );

  async function chooseImages() {
    setError('');
    setNotice('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/jpeg', 'image/png', 'image/webp'],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const selected = result.assets.slice(0, 5);
      for (const asset of selected) {
        if (!asset || validateMarketplaceImage(asset)) throw new Error(shared.imageError);
      }
      setPickedImages((current) => [...current, ...selected].slice(0, 5));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.imageError);
    }
  }

  function resetForm() {
    setEditingId(null);
    setName('');
    setDescription('');
    setCategoryId('');
    setPriceText('');
    setPricingType('no_public_price');
    setStockStatus('available');
    setPickedImages([]);
    setUploadProgress(null);
    setError('');
  }

  function editProduct(product: Product) {
    setEditingId(product.id);
    setName(product.name);
    setDescription(product.description ?? '');
    setCategoryId(product.category_id ?? '');
    setPriceText(product.price === null ? '' : String(product.price));
    setCurrencyId(
      product.currency_id ?? currencies.find((currency) => currency.code === 'XAF')?.id ?? '',
    );
    setPricingType(product.pricing_type);
    setStockStatus(product.stock_status);
    setPickedImages([]);
    setError('');
    setNotice('');
  }

  async function uploadPickedImages(productId: string, providerId: string) {
    for (const [index, image] of pickedImages.entries()) {
      const path = uniqueImagePath(providerId, productId, image);
      setUploadProgress(0);
      const mimeType = await uploadImageWithProgress(
        'marketplace-images',
        path,
        image,
        setUploadProgress,
        maxMarketplaceImageBytes,
      );
      const { error: metadataError } = await supabase.from('provider_product_images').insert({
        provider_id: providerId,
        product_id: productId,
        storage_path: path,
        mime_type: mimeType,
        sort_order: Math.min(100, (imagesByProduct[productId]?.length ?? 0) + index),
      });
      if (metadataError) {
        const { error: cleanupError } = await supabase.storage
          .from('marketplace-images')
          .remove([path]);
        if (cleanupError) {
          throw new Error(`${metadataError.message} ${cleanupError.message}`);
        }
        throw metadataError;
      }
    }
  }

  async function saveProduct() {
    if (!storefront || saving) return;
    setError('');
    setNotice('');
    if (!name.trim()) {
      setError(productCopy.nameRequired);
      return;
    }
    const parsedPrice = priceText.trim() ? Number(priceText.replace(',', '.')) : null;
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      setError(productCopy.priceRequired);
      return;
    }
    if (pricingType === 'fixed' && parsedPrice === null) {
      setError(productCopy.priceRequired);
      return;
    }
    const nextPrice = pricingType === 'no_public_price' ? null : parsedPrice;
    if (nextPrice !== null && !currencyId) {
      setError(shared.error);
      return;
    }

    setSaving(true);
    try {
      let productId = editingId;
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        category_id: categoryId || null,
        price: nextPrice,
        currency_id: nextPrice === null ? null : currencyId,
        pricing_type: pricingType,
        stock_status: stockStatus,
      };
      if (productId) {
        const { error: updateError } = await supabase
          .from('provider_products')
          .update(payload)
          .eq('id', productId)
          .eq('provider_id', storefront.provider_id);
        if (updateError) throw updateError;
      } else {
        const { data, error: insertError } = await supabase
          .from('provider_products')
          .insert({ ...payload, provider_id: storefront.provider_id })
          .select('id')
          .single();
        if (insertError) throw insertError;
        productId = data.id;
      }
      setEditingId(productId);
      if (pickedImages.length && productId) {
        await uploadPickedImages(productId, storefront.provider_id);
      }
      setNotice(shared.success);
      resetForm();
      await loadProducts();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.uploadError);
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  }

  function confirmDelete(product: Product) {
    Alert.alert(shared.deletingConfirmTitle, shared.deletingConfirmBody, [
      { text: shared.no, style: 'cancel' },
      {
        text: shared.confirmDelete,
        style: 'destructive',
        onPress: () => void deleteProduct(product),
      },
    ]);
  }

  async function deleteProduct(product: Product) {
    if (!storefront) return;
    setBusyId(product.id);
    setError('');
    setNotice('');
    try {
      const productImages = imagesByProduct[product.id] ?? [];
      if (productImages.length) {
        const { error: storageError } = await supabase.storage
          .from('marketplace-images')
          .remove(productImages.map((image) => image.storage_path));
        if (storageError) throw storageError;
      }
      const { error: deleteError } = await supabase
        .from('provider_products')
        .delete()
        .eq('id', product.id)
        .eq('provider_id', storefront.provider_id);
      if (deleteError) throw deleteError;
      setProducts((current) => current.filter((entry) => entry.id !== product.id));
      setImagesByProduct((current) => {
        const next = { ...current };
        delete next[product.id];
        return next;
      });
      if (editingId === product.id) resetForm();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setBusyId(null);
    }
  }

  async function changePublication(product: Product) {
    if (!storefront) return;
    const nextStatus = product.publication_status === 'published' ? 'draft' : 'published';
    setBusyId(product.id);
    setError('');
    setNotice('');
    try {
      const { error: updateError } = await supabase
        .from('provider_products')
        .update({ publication_status: nextStatus })
        .eq('id', product.id)
        .eq('provider_id', storefront.provider_id);
      if (updateError) throw updateError;
      setProducts((current) =>
        current.map((entry) =>
          entry.id === product.id ? { ...entry, publication_status: nextStatus } : entry,
        ),
      );
      setNotice(nextStatus === 'published' ? productCopy.published : productCopy.unpublished);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setBusyId(null);
    }
  }

  async function removeImage(image: ProductImage) {
    try {
      const { error: storageError } = await supabase.storage
        .from('marketplace-images')
        .remove([image.storage_path]);
      if (storageError) throw storageError;
      const { error: metadataError } = await supabase
        .from('provider_product_images')
        .delete()
        .eq('id', image.id)
        .eq('product_id', image.product_id);
      if (metadataError) throw metadataError;
      setImagesByProduct((current) => ({
        ...current,
        [image.product_id]: (current[image.product_id] ?? []).filter(
          (entry) => entry.id !== image.id,
        ),
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    }
  }

  const pricingOptions: InlineSelectOption[] = pricingTypes.map((value) => ({
    value,
    label:
      value === 'fixed'
        ? shared.fixed
        : value === 'negotiable'
          ? shared.negotiable
          : value === 'starting_from'
            ? shared.startingFrom
            : value === 'request_quote'
              ? shared.requestQuote
              : shared.noPrice,
  }));
  const stockOptions: InlineSelectOption[] = stockStatuses.map((value) => ({
    value,
    label:
      value === 'available'
        ? shared.available
        : value === 'limited'
          ? shared.limited
          : value === 'out_of_stock'
            ? shared.outOfStock
            : shared.preorder,
  }));

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: productCopy.title }} />
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 12) }]}>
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
              >
                <Text style={styles.languageText}>{option.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>{productCopy.title}</Text>
        <Text style={styles.subtitle}>{productCopy.subtitle}</Text>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#16804A" />
            <Text style={styles.muted}>{shared.loading}</Text>
          </View>
        ) : !storefront ? (
          <View style={styles.card}>
            <Text style={styles.errorText}>{error || shared.error}</Text>
            <Pressable style={styles.secondaryButton} onPress={() => void loadProducts()}>
              <Text style={styles.secondaryButtonText}>{shared.retry}</Text>
            </Pressable>
          </View>
        ) : storefront.provider_type !== 'business' ? (
          <View style={styles.card}>
            <Text style={styles.muted}>{productCopy.notBusiness}</Text>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                {editingId ? productCopy.saveEdit : productCopy.saveNew}
              </Text>
              <Text style={styles.label}>{productCopy.name}</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                maxLength={200}
                placeholder={productCopy.name}
                placeholderTextColor="#89958A"
              />
              <Text style={styles.label}>{productCopy.description}</Text>
              <TextInput
                style={[styles.input, styles.multiline]}
                value={description}
                onChangeText={setDescription}
                maxLength={5000}
                multiline
                textAlignVertical="top"
                placeholder={productCopy.description}
                placeholderTextColor="#89958A"
              />
              <InlineSelect
                label={productCopy.category}
                value={categoryId}
                options={[
                  { value: '', label: shared.none },
                  ...categories.map((category) => ({
                    value: category.id,
                    label: category.name,
                  })),
                ]}
                placeholder={shared.choose}
                onChange={setCategoryId}
              />
              <Text style={styles.label}>{productCopy.price}</Text>
              <TextInput
                style={styles.input}
                value={priceText}
                onChangeText={setPriceText}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor="#89958A"
              />
              <InlineSelect
                label={productCopy.pricing}
                value={pricingType}
                options={pricingOptions}
                placeholder={shared.choose}
                onChange={(value) => {
                  setPricingType(value);
                  if (value === 'no_public_price') {
                    setPriceText('');
                    setCurrencyId('');
                  } else if (!currencyId) {
                    setCurrencyId(currencies.find((currency) => currency.code === 'XAF')?.id ?? '');
                  }
                }}
              />
              {priceText.trim() && pricingType !== 'no_public_price' ? (
                <InlineSelect
                  label={shared.currency}
                  value={currencyId}
                  options={currencies.map((currency) => ({
                    value: currency.id,
                    label: `${currency.code} · ${currency.name}`,
                  }))}
                  placeholder={shared.choose}
                  onChange={setCurrencyId}
                />
              ) : null}
              <InlineSelect
                label={productCopy.stock}
                value={stockStatus}
                options={stockOptions}
                placeholder={shared.choose}
                onChange={setStockStatus}
              />
              <Text style={styles.label}>{productCopy.image}</Text>
              <View style={styles.imageRow}>
                {pickedImages.map((image, index) => (
                  <View key={`${image.uri}-${index}`} style={styles.imagePreviewWrap}>
                    <Image source={{ uri: image.uri }} style={styles.imagePreview} />
                    <Pressable
                      style={styles.imageRemove}
                      onPress={() =>
                        setPickedImages((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                    >
                      <Text style={styles.imageRemoveText}>×</Text>
                    </Pressable>
                  </View>
                ))}
                <Pressable style={styles.imagePicker} onPress={() => void chooseImages()}>
                  <Text style={styles.imagePickerText}>＋</Text>
                  <Text style={styles.imagePickerLabel}>{productCopy.chooseImage}</Text>
                </Pressable>
              </View>
              {uploadProgress !== null ? (
                <View style={styles.progressWrap}>
                  <Text style={styles.muted}>
                    {shared.uploading.replace('{progress}', String(uploadProgress))}
                  </Text>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${uploadProgress}%` }]} />
                  </View>
                </View>
              ) : null}
              <View style={styles.inlineActions}>
                <Pressable
                  style={[styles.primaryButton, saving && styles.disabled]}
                  onPress={() => void saveProduct()}
                  disabled={saving}
                >
                  {saving ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      {editingId ? productCopy.saveEdit : productCopy.saveNew}
                    </Text>
                  )}
                </Pressable>
                {editingId ? (
                  <Pressable style={styles.textButton} onPress={resetForm}>
                    <Text style={styles.textButtonText}>{shared.cancel}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {notice ? <Text style={styles.successText}>{notice}</Text> : null}
            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={() => void loadProducts()}>
                  <Text style={styles.retryText}>{shared.retry}</Text>
                </Pressable>
              </View>
            ) : null}

            <Text style={styles.sectionHeading}>{productCopy.title}</Text>
            {products.length ? (
              products.map((product) => {
                const productImages = imagesByProduct[product.id] ?? [];
                const moderated =
                  product.publication_status === 'suspended' ||
                  product.publication_status === 'removed';
                return (
                  <View key={product.id} style={styles.productCard}>
                    {productImages.length ? (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={styles.imageRow}>
                          {productImages.map((image) => (
                            <View key={image.id} style={styles.imagePreviewWrap}>
                              <Image
                                source={{ uri: image.image_url }}
                                style={styles.imagePreview}
                              />
                              {!moderated ? (
                                <Pressable
                                  style={styles.imageRemove}
                                  onPress={() => void removeImage(image)}
                                >
                                  <Text style={styles.imageRemoveText}>×</Text>
                                </Pressable>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      </ScrollView>
                    ) : null}
                    <Text style={styles.productName}>{product.name}</Text>
                    {product.description ? (
                      <Text style={styles.muted}>{product.description}</Text>
                    ) : null}
                    <Text style={styles.productMeta}>
                      {
                        shared[
                          product.publication_status as
                            'published' | 'draft' | 'suspended' | 'removed'
                        ]
                      }
                      {' · '}
                      {
                        shared[
                          product.stock_status === 'out_of_stock'
                            ? 'outOfStock'
                            : product.stock_status === 'available' ||
                                product.stock_status === 'limited' ||
                                product.stock_status === 'preorder'
                              ? product.stock_status
                              : 'unavailable'
                        ]
                      }
                    </Text>
                    <Text style={styles.productPrice}>
                      {product.price === null
                        ? shared.noPrice
                        : `${currencies.find((currency) => currency.id === product.currency_id)?.code ?? ''} ${product.price}`}
                    </Text>
                    <View style={styles.inlineActions}>
                      {!moderated ? (
                        <>
                          <Pressable
                            style={styles.smallButton}
                            onPress={() => editProduct(product)}
                            disabled={busyId === product.id}
                          >
                            <Text style={styles.smallButtonText}>{shared.update}</Text>
                          </Pressable>
                          <Pressable
                            style={styles.smallButton}
                            onPress={() => void changePublication(product)}
                            disabled={busyId === product.id}
                          >
                            {busyId === product.id ? (
                              <ActivityIndicator color="#16804A" />
                            ) : (
                              <Text style={styles.smallButtonText}>
                                {product.publication_status === 'published'
                                  ? shared.unpublish
                                  : shared.publish}
                              </Text>
                            )}
                          </Pressable>
                          <Pressable
                            style={styles.textButton}
                            onPress={() => confirmDelete(product)}
                            disabled={busyId === product.id}
                          >
                            <Text style={styles.removeText}>{shared.delete}</Text>
                          </Pressable>
                        </>
                      ) : (
                        <Text style={styles.muted}>
                          {shared[product.publication_status as 'suspended' | 'removed']}
                        </Text>
                      )}
                    </View>
                  </View>
                );
              })
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.muted}>{productCopy.noProducts}</Text>
                {categories.length === 0 ? (
                  <Text style={styles.muted}>{productCopy.noCategories}</Text>
                ) : null}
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
    paddingHorizontal: 20,
    paddingBottom: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5ECE6',
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  back: { color: '#16804A', fontSize: 15, fontWeight: '700' },
  languageOptions: { flexDirection: 'row', gap: 6 },
  languageOption: {
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 9,
  },
  languageActive: { backgroundColor: '#EAF6EE', borderColor: '#16804A' },
  languageText: { color: '#16804A', fontSize: 11, fontWeight: '800' },
  brand: { color: '#16804A', fontSize: 13, fontWeight: '800', letterSpacing: 1.5 },
  content: { padding: 18, paddingBottom: 45 },
  title: { color: '#15251A', fontSize: 26, fontWeight: '900' },
  subtitle: { color: '#66736A', fontSize: 13, lineHeight: 20, marginTop: 6, marginBottom: 14 },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 14,
    padding: 14,
    marginBottom: 13,
  },
  sectionTitle: { color: '#15251A', fontSize: 17, fontWeight: '900', marginBottom: 8 },
  sectionHeading: {
    color: '#15251A',
    fontSize: 19,
    fontWeight: '900',
    marginTop: 16,
    marginBottom: 10,
  },
  label: { color: '#16804A', fontSize: 12, fontWeight: '800', marginTop: 13, marginBottom: 6 },
  input: {
    minHeight: 45,
    borderWidth: 1,
    borderColor: '#DDE7DF',
    borderRadius: 9,
    paddingHorizontal: 11,
    color: '#15251A',
    backgroundColor: '#FFFFFF',
  },
  multiline: { minHeight: 90, paddingTop: 11 },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 9,
    marginTop: 10,
  },
  textButton: { paddingVertical: 9, paddingHorizontal: 5 },
  textButtonText: { color: '#16804A', fontSize: 12, fontWeight: '800' },
  primaryButton: {
    minHeight: 45,
    borderRadius: 10,
    backgroundColor: '#16804A',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  secondaryButton: {
    minHeight: 43,
    borderWidth: 1,
    borderColor: '#16804A',
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
  },
  secondaryButtonText: { color: '#16804A', fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  imageRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 7 },
  imagePreviewWrap: { position: 'relative' },
  imagePreview: { width: 76, height: 76, borderRadius: 9, backgroundColor: '#EAF6EE' },
  imageRemove: {
    position: 'absolute',
    top: -5,
    right: -5,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#A12A2A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageRemoveText: { color: '#FFFFFF', fontSize: 18, lineHeight: 20, fontWeight: '800' },
  imagePicker: {
    minWidth: 90,
    minHeight: 76,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#16804A',
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  imagePickerText: { color: '#16804A', fontSize: 24, fontWeight: '700' },
  imagePickerLabel: { color: '#16804A', fontSize: 10, textAlign: 'center' },
  progressWrap: { marginTop: 8 },
  progressTrack: { height: 6, backgroundColor: '#E2EAE3', borderRadius: 3, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#16804A' },
  productCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 13,
    padding: 14,
    marginBottom: 10,
  },
  productName: { color: '#15251A', fontSize: 16, fontWeight: '900', marginTop: 8 },
  productMeta: { color: '#66736A', fontSize: 12, marginTop: 7 },
  productPrice: { color: '#16804A', fontSize: 14, fontWeight: '800', marginTop: 6 },
  smallButton: {
    minHeight: 36,
    borderWidth: 1,
    borderColor: '#16804A',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  smallButtonText: { color: '#16804A', fontSize: 11, fontWeight: '800' },
  muted: { color: '#66736A', fontSize: 13, lineHeight: 20, marginTop: 6 },
  emptyCard: { backgroundColor: '#FFFFFF', padding: 16, borderRadius: 12 },
  successText: { color: '#16804A', fontWeight: '700', marginTop: 10 },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 12, padding: 13, marginBottom: 12 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retryText: { color: '#16804A', fontWeight: '800', marginTop: 8 },
  removeText: { color: '#A12A2A', fontSize: 12, fontWeight: '800' },
  center: { paddingVertical: 48, alignItems: 'center' },
});

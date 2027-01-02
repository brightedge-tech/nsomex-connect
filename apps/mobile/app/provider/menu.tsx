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
type MenuCategory = { id: string; name: string; is_active: boolean };
type MenuItem = {
  id: string;
  name: string;
  description: string | null;
  category_id: string | null;
  price: number | null;
  currency_id: string | null;
  pricing_type: string;
  availability_status: string;
  publication_status: string;
};
type Currency = { id: string; code: string; name: string };
type MenuImage = { id: string; menu_item_id: string; storage_path: string; image_url: string };
type PickedImage = DocumentPicker.DocumentPickerAsset;

const pricingTypes = ['fixed', 'negotiable', 'starting_from', 'request_quote', 'no_public_price'];
const availabilityOptions = ['available', 'unavailable'];

function uniqueImagePath(providerId: string, itemId: string, image: PickedImage) {
  const extension =
    image.mimeType === 'image/png' ? 'png' : image.mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `${providerId}/menu/${itemId}/${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2)}.${extension}`;
}

export default function ProviderMenuScreen() {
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
  const menuCopy = copy.menu;
  const insets = useSafeAreaInsets();

  const [storefront, setStorefront] = useState<StorefrontInfo | null>(null);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [imagesByItem, setImagesByItem] = useState<Record<string, MenuImage[]>>({});
  const [categoryName, setCategoryName] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priceText, setPriceText] = useState('');
  const [currencyId, setCurrencyId] = useState('');
  const [pricingType, setPricingType] = useState('no_public_price');
  const [availability, setAvailability] = useState('available');
  const [pickedImages, setPickedImages] = useState<PickedImage[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadMenu = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const [storefrontResult, categoryResult, itemResult, currencyResult] = await Promise.all([
        supabase
          .from('provider_storefronts')
          .select('provider_id, provider_type, publication_status')
          .eq('provider_id', providerId)
          .single(),
        supabase
          .from('restaurant_menu_categories')
          .select('id, name, is_active')
          .eq('provider_id', providerId)
          .order('sort_order')
          .order('name')
          .limit(100),
        supabase
          .from('restaurant_menu_items')
          .select(
            'id, name, description, category_id, price, currency_id, pricing_type, availability_status, publication_status',
          )
          .eq('provider_id', providerId)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('currencies')
          .select('id, code, name')
          .eq('is_active', true)
          .order('code')
          .limit(100),
      ]);
      if (storefrontResult.error) throw storefrontResult.error;
      if (categoryResult.error) throw categoryResult.error;
      if (itemResult.error) throw itemResult.error;
      if (currencyResult.error) throw currencyResult.error;

      const rows = (itemResult.data ?? []) as MenuItem[];
      let signedImages: MenuImage[] = [];
      if (rows.length) {
        const { data: imageRows, error: imagesError } = await supabase
          .from('restaurant_menu_item_images')
          .select('id, menu_item_id, storage_path')
          .eq('provider_id', providerId)
          .in(
            'menu_item_id',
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
              menu_item_id: image.menu_item_id,
              storage_path: image.storage_path,
              image_url: data.signedUrl,
            } satisfies MenuImage;
          }),
        );
      }

      setStorefront(storefrontResult.data as StorefrontInfo);
      setCategories((categoryResult.data ?? []) as MenuCategory[]);
      setItems(rows);
      setCurrencies((currencyResult.data ?? []) as Currency[]);
      setImagesByItem(
        signedImages.reduce<Record<string, MenuImage[]>>((grouped, image) => {
          grouped[image.menu_item_id] = [...(grouped[image.menu_item_id] ?? []), image];
          return grouped;
        }, {}),
      );
      const defaultCurrency = (currencyResult.data ?? []).find(
        (currency) => currency.code === 'XAF',
      );
      if (!currencyId && defaultCurrency) setCurrencyId(defaultCurrency.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setLoading(false);
    }
  }, [currencyId, requestedProviderId, shared.error]);

  useFocusEffect(
    useCallback(() => {
      void loadMenu();
    }, [loadMenu]),
  );

  async function saveCategory() {
    if (!storefront || !categoryName.trim()) {
      setError(menuCopy.categoryName);
      return;
    }
    setError('');
    setNotice('');
    try {
      if (editingCategoryId) {
        const { error: updateError } = await supabase
          .from('restaurant_menu_categories')
          .update({ name: categoryName.trim() })
          .eq('id', editingCategoryId)
          .eq('provider_id', storefront.provider_id);
        if (updateError) throw updateError;
      } else {
        const { error: insertError } = await supabase
          .from('restaurant_menu_categories')
          .insert({ provider_id: storefront.provider_id, name: categoryName.trim() });
        if (insertError) throw insertError;
      }
      setCategoryName('');
      setEditingCategoryId(null);
      setNotice(shared.success);
      await loadMenu();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    }
  }

  function confirmDeleteCategory(category: MenuCategory) {
    Alert.alert(shared.deletingConfirmTitle, shared.deletingConfirmBody, [
      { text: shared.no, style: 'cancel' },
      {
        text: shared.confirmDelete,
        style: 'destructive',
        onPress: () => void deleteCategory(category),
      },
    ]);
  }

  async function deleteCategory(category: MenuCategory) {
    if (!storefront) return;
    setError('');
    try {
      const { error: deleteError } = await supabase
        .from('restaurant_menu_categories')
        .delete()
        .eq('id', category.id)
        .eq('provider_id', storefront.provider_id);
      if (deleteError) throw deleteError;
      setCategories((current) => current.filter((entry) => entry.id !== category.id));
      setItems((current) =>
        current.map((item) =>
          item.category_id === category.id ? { ...item, category_id: null } : item,
        ),
      );
      if (categoryId === category.id) setCategoryId('');
      if (editingCategoryId === category.id) {
        setEditingCategoryId(null);
        setCategoryName('');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    }
  }

  async function toggleCategory(category: MenuCategory) {
    if (!storefront) return;
    setBusyId(category.id);
    setError('');
    try {
      const { error: updateError } = await supabase
        .from('restaurant_menu_categories')
        .update({ is_active: !category.is_active })
        .eq('id', category.id)
        .eq('provider_id', storefront.provider_id);
      if (updateError) throw updateError;
      setCategories((current) =>
        current.map((entry) =>
          entry.id === category.id ? { ...entry, is_active: !entry.is_active } : entry,
        ),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setBusyId(null);
    }
  }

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

  function resetItemForm() {
    setEditingItemId(null);
    setName('');
    setDescription('');
    setCategoryId('');
    setPriceText('');
    setPricingType('no_public_price');
    setAvailability('available');
    setPickedImages([]);
    setUploadProgress(null);
  }

  function editItem(item: MenuItem) {
    setEditingItemId(item.id);
    setName(item.name);
    setDescription(item.description ?? '');
    setCategoryId(item.category_id ?? '');
    setPriceText(item.price === null ? '' : String(item.price));
    setCurrencyId(
      item.currency_id ?? currencies.find((currency) => currency.code === 'XAF')?.id ?? '',
    );
    setPricingType(item.pricing_type);
    setAvailability(item.availability_status);
    setPickedImages([]);
    setError('');
    setNotice('');
  }

  async function uploadPickedImages(itemId: string, providerId: string) {
    for (const [index, image] of pickedImages.entries()) {
      const path = uniqueImagePath(providerId, itemId, image);
      setUploadProgress(0);
      const mimeType = await uploadImageWithProgress(
        'marketplace-images',
        path,
        image,
        setUploadProgress,
        maxMarketplaceImageBytes,
      );
      const { error: metadataError } = await supabase.from('restaurant_menu_item_images').insert({
        provider_id: providerId,
        menu_item_id: itemId,
        storage_path: path,
        mime_type: mimeType,
        sort_order: Math.min(100, (imagesByItem[itemId]?.length ?? 0) + index),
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

  async function saveItem() {
    if (!storefront || saving) return;
    setError('');
    setNotice('');
    if (!name.trim()) {
      setError(menuCopy.nameRequired);
      return;
    }
    if (
      categories.length &&
      categoryId &&
      !categories.some((category) => category.id === categoryId)
    ) {
      setError(menuCopy.categoryRequired);
      return;
    }
    const parsedPrice = priceText.trim() ? Number(priceText.replace(',', '.')) : null;
    if (parsedPrice !== null && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      setError(menuCopy.priceRequired);
      return;
    }
    if (pricingType === 'fixed' && parsedPrice === null) {
      setError(menuCopy.priceRequired);
      return;
    }
    const nextPrice = pricingType === 'no_public_price' ? null : parsedPrice;
    if (nextPrice !== null && !currencyId) {
      setError(shared.error);
      return;
    }

    setSaving(true);
    try {
      let itemId = editingItemId;
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        category_id: categoryId || null,
        price: nextPrice,
        currency_id: nextPrice === null ? null : currencyId,
        pricing_type: pricingType,
        availability_status: availability,
      };
      if (itemId) {
        const { error: updateError } = await supabase
          .from('restaurant_menu_items')
          .update(payload)
          .eq('id', itemId)
          .eq('provider_id', storefront.provider_id);
        if (updateError) throw updateError;
      } else {
        const { data, error: insertError } = await supabase
          .from('restaurant_menu_items')
          .insert({ ...payload, provider_id: storefront.provider_id })
          .select('id')
          .single();
        if (insertError) throw insertError;
        itemId = data.id;
      }
      setEditingItemId(itemId);
      if (pickedImages.length && itemId) await uploadPickedImages(itemId, storefront.provider_id);
      setNotice(shared.success);
      resetItemForm();
      await loadMenu();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.uploadError);
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  }

  function confirmDeleteItem(item: MenuItem) {
    Alert.alert(shared.deletingConfirmTitle, shared.deletingConfirmBody, [
      { text: shared.no, style: 'cancel' },
      {
        text: shared.confirmDelete,
        style: 'destructive',
        onPress: () => void deleteItem(item),
      },
    ]);
  }

  async function deleteItem(item: MenuItem) {
    if (!storefront) return;
    setBusyId(item.id);
    setError('');
    try {
      const itemImages = imagesByItem[item.id] ?? [];
      if (itemImages.length) {
        const { error: storageError } = await supabase.storage
          .from('marketplace-images')
          .remove(itemImages.map((image) => image.storage_path));
        if (storageError) throw storageError;
      }
      const { error: deleteError } = await supabase
        .from('restaurant_menu_items')
        .delete()
        .eq('id', item.id)
        .eq('provider_id', storefront.provider_id);
      if (deleteError) throw deleteError;
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setImagesByItem((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      if (editingItemId === item.id) resetItemForm();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setBusyId(null);
    }
  }

  async function togglePublication(item: MenuItem) {
    if (!storefront) return;
    const nextStatus = item.publication_status === 'published' ? 'draft' : 'published';
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      const { error: updateError } = await supabase
        .from('restaurant_menu_items')
        .update({ publication_status: nextStatus })
        .eq('id', item.id)
        .eq('provider_id', storefront.provider_id);
      if (updateError) throw updateError;
      setItems((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, publication_status: nextStatus } : entry,
        ),
      );
      setNotice(shared.success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setBusyId(null);
    }
  }

  async function removeImage(image: MenuImage) {
    try {
      const { error: storageError } = await supabase.storage
        .from('marketplace-images')
        .remove([image.storage_path]);
      if (storageError) throw storageError;
      const { error: metadataError } = await supabase
        .from('restaurant_menu_item_images')
        .delete()
        .eq('id', image.id)
        .eq('menu_item_id', image.menu_item_id);
      if (metadataError) throw metadataError;
      setImagesByItem((current) => ({
        ...current,
        [image.menu_item_id]: (current[image.menu_item_id] ?? []).filter(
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
  const menuAvailability: InlineSelectOption[] = availabilityOptions.map((value) => ({
    value,
    label: value === 'available' ? shared.available : shared.unavailable,
  }));

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: menuCopy.title }} />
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
        <Text style={styles.title}>{menuCopy.title}</Text>
        <Text style={styles.subtitle}>{menuCopy.subtitle}</Text>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#16804A" />
            <Text style={styles.muted}>{shared.loading}</Text>
          </View>
        ) : !storefront ? (
          <View style={styles.card}>
            <Text style={styles.errorText}>{error || shared.error}</Text>
            <Pressable style={styles.secondaryButton} onPress={() => void loadMenu()}>
              <Text style={styles.secondaryButtonText}>{shared.retry}</Text>
            </Pressable>
          </View>
        ) : storefront.provider_type !== 'restaurant' ? (
          <View style={styles.card}>
            <Text style={styles.muted}>{menuCopy.notRestaurant}</Text>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{menuCopy.categories}</Text>
              <TextInput
                style={styles.input}
                value={categoryName}
                onChangeText={setCategoryName}
                maxLength={100}
                placeholder={menuCopy.categoryName}
                placeholderTextColor="#89958A"
              />
              <View style={styles.inlineActions}>
                <Pressable style={styles.primaryButton} onPress={() => void saveCategory()}>
                  <Text style={styles.primaryButtonText}>
                    {editingCategoryId ? menuCopy.editCategory : menuCopy.addCategory}
                  </Text>
                </Pressable>
                {editingCategoryId ? (
                  <Pressable
                    style={styles.textButton}
                    onPress={() => {
                      setEditingCategoryId(null);
                      setCategoryName('');
                    }}
                  >
                    <Text style={styles.textButtonText}>{shared.cancel}</Text>
                  </Pressable>
                ) : null}
              </View>
              {categories.length ? (
                categories.map((category) => (
                  <View key={category.id} style={styles.categoryRow}>
                    <View style={styles.categoryText}>
                      <Text style={styles.itemTitle}>{category.name}</Text>
                      {!category.is_active ? (
                        <Text style={styles.muted}>{shared.unavailable}</Text>
                      ) : null}
                    </View>
                    <Pressable
                      onPress={() => {
                        setEditingCategoryId(category.id);
                        setCategoryName(category.name);
                      }}
                    >
                      <Text style={styles.textButtonText}>{shared.update}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void toggleCategory(category)}
                      disabled={busyId === category.id}
                    >
                      <Text style={styles.textButtonText}>
                        {category.is_active ? shared.unavailable : shared.available}
                      </Text>
                    </Pressable>
                    <Pressable onPress={() => confirmDeleteCategory(category)}>
                      <Text style={styles.removeText}>{shared.delete}</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>{menuCopy.noCategories}</Text>
              )}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>
                {editingItemId ? menuCopy.saveItem : menuCopy.addItem}
              </Text>
              <Text style={styles.label}>{menuCopy.name}</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                maxLength={200}
                placeholder={menuCopy.name}
                placeholderTextColor="#89958A"
              />
              <Text style={styles.label}>{menuCopy.description}</Text>
              <TextInput
                style={[styles.input, styles.multiline]}
                value={description}
                onChangeText={setDescription}
                maxLength={5000}
                multiline
                textAlignVertical="top"
                placeholder={menuCopy.description}
                placeholderTextColor="#89958A"
              />
              <InlineSelect
                label={menuCopy.category}
                value={categoryId}
                options={[
                  { value: '', label: shared.none },
                  ...categories
                    .filter((category) => category.is_active)
                    .map((category) => ({ value: category.id, label: category.name })),
                ]}
                placeholder={shared.choose}
                onChange={setCategoryId}
              />
              <Text style={styles.label}>{menuCopy.price}</Text>
              <TextInput
                style={styles.input}
                value={priceText}
                onChangeText={setPriceText}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor="#89958A"
              />
              <InlineSelect
                label={menuCopy.pricing}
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
                label={menuCopy.availability}
                value={availability}
                options={menuAvailability}
                placeholder={shared.choose}
                onChange={setAvailability}
              />
              <Text style={styles.label}>{menuCopy.image}</Text>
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
                  <Text style={styles.imagePickerLabel}>{menuCopy.chooseImage}</Text>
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
                  onPress={() => void saveItem()}
                  disabled={saving}
                >
                  {saving ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.primaryButtonText}>
                      {editingItemId ? menuCopy.saveItem : menuCopy.addItem}
                    </Text>
                  )}
                </Pressable>
                {editingItemId ? (
                  <Pressable style={styles.textButton} onPress={resetItemForm}>
                    <Text style={styles.textButtonText}>{shared.cancel}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {notice ? <Text style={styles.successText}>{notice}</Text> : null}
            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={() => void loadMenu()}>
                  <Text style={styles.retryText}>{shared.retry}</Text>
                </Pressable>
              </View>
            ) : null}

            <Text style={styles.sectionHeading}>{menuCopy.items}</Text>
            {items.length ? (
              items.map((item) => {
                const itemImages = imagesByItem[item.id] ?? [];
                const moderated =
                  item.publication_status === 'suspended' || item.publication_status === 'removed';
                return (
                  <View key={item.id} style={styles.itemCard}>
                    {itemImages.length ? (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={styles.imageRow}>
                          {itemImages.map((image) => (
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
                    <Text style={styles.itemTitle}>{item.name}</Text>
                    {item.description ? <Text style={styles.muted}>{item.description}</Text> : null}
                    <Text style={styles.itemMeta}>
                      {categories.find((category) => category.id === item.category_id)?.name ??
                        shared.none}
                      {' · '}
                      {
                        shared[
                          item.publication_status as 'published' | 'draft' | 'suspended' | 'removed'
                        ]
                      }
                      {' · '}
                      {shared[item.availability_status as 'available' | 'unavailable']}
                    </Text>
                    <Text style={styles.itemPrice}>
                      {item.price === null
                        ? shared.noPrice
                        : `${currencies.find((currency) => currency.id === item.currency_id)?.code ?? ''} ${item.price}`}
                    </Text>
                    <View style={styles.inlineActions}>
                      {!moderated ? (
                        <>
                          <Pressable style={styles.smallButton} onPress={() => editItem(item)}>
                            <Text style={styles.smallButtonText}>{shared.update}</Text>
                          </Pressable>
                          <Pressable
                            style={styles.smallButton}
                            onPress={() => void togglePublication(item)}
                            disabled={busyId === item.id}
                          >
                            {busyId === item.id ? (
                              <ActivityIndicator color="#16804A" />
                            ) : (
                              <Text style={styles.smallButtonText}>
                                {item.publication_status === 'published'
                                  ? shared.unpublish
                                  : shared.publish}
                              </Text>
                            )}
                          </Pressable>
                          <Pressable
                            style={styles.textButton}
                            onPress={() => confirmDeleteItem(item)}
                            disabled={busyId === item.id}
                          >
                            <Text style={styles.removeText}>{shared.delete}</Text>
                          </Pressable>
                        </>
                      ) : (
                        <Text style={styles.muted}>
                          {shared[item.publication_status as 'suspended' | 'removed']}
                        </Text>
                      )}
                    </View>
                  </View>
                );
              })
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.muted}>{menuCopy.noItems}</Text>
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
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#16804A',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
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
  disabled: { opacity: 0.6 },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF1ED',
  },
  categoryText: { flex: 1 },
  itemCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 13,
    padding: 14,
    marginBottom: 10,
  },
  itemTitle: { color: '#15251A', fontSize: 15, fontWeight: '900', marginTop: 8 },
  itemMeta: { color: '#66736A', fontSize: 12, marginTop: 7 },
  itemPrice: { color: '#16804A', fontSize: 14, fontWeight: '800', marginTop: 6 },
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
  muted: { color: '#66736A', fontSize: 13, lineHeight: 20, marginTop: 6 },
  emptyCard: { backgroundColor: '#FFFFFF', padding: 16, borderRadius: 12 },
  successText: { color: '#16804A', fontWeight: '700', marginTop: 10 },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 12, padding: 13, marginBottom: 12 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retryText: { color: '#16804A', fontWeight: '800', marginTop: 8 },
  removeText: { color: '#A12A2A', fontSize: 12, fontWeight: '800' },
  center: { paddingVertical: 48, alignItems: 'center' },
});

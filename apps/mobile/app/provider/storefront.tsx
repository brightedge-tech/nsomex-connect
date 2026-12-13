import { useCallback, useState } from 'react';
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
import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import InlineSelect, { type InlineSelectOption } from '../../components/InlineSelect';
import LocationMapPicker, { type ConfirmedLocation } from '../../components/LocationMapPicker';
import { supabase } from '../../lib/supabase';
import { resolveActiveProviderProfileId } from '../../lib/providerProfiles';
import { getTranslations } from '../../lib/translations';
import { uploadImageWithProgress, validateMarketplaceImage } from '../../lib/storageUpload';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type Storefront = {
  provider_id: string;
  provider_type: 'business' | 'restaurant' | 'service_provider' | 'transportation';
  category_id: string | null;
  subcategory_id: string | null;
  logo_path: string | null;
  cover_image_path: string | null;
  business_address: string | null;
  latitude: number | null;
  longitude: number | null;
  publication_status: 'draft' | 'published' | 'suspended' | 'removed';
};
type ContactSettings = {
  public_phone: string | null;
  show_phone: boolean;
  public_whatsapp: string | null;
  show_whatsapp: boolean;
};
type StorefrontCategory = { id: string; name: string; parent_category_id: string | null };
type WorkingHour = {
  id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  is_available: boolean;
};
type PickedImage = DocumentPicker.DocumentPickerAsset;
type ImageKind = 'logo' | 'cover';
type ImageProgress = { logo: number | null; cover: number | null };

function imagePath(providerId: string, file: PickedImage) {
  const extension =
    file.mimeType === 'image/png' ? 'png' : file.mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `${providerId}/storefront/${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2)}.${extension}`;
}

export default function ProviderStorefrontScreen() {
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
  const storefrontCopy = copy.storefront;
  const days = getTranslations(language).providerProfile.days;
  const insets = useSafeAreaInsets();

  const [storefront, setStorefront] = useState<Storefront | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [publicationStatus, setPublicationStatus] =
    useState<Storefront['publication_status']>('draft');
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [coverPath, setCoverPath] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  const [logoImage, setLogoImage] = useState<PickedImage | null>(null);
  const [coverImage, setCoverImage] = useState<PickedImage | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [removeCover, setRemoveCover] = useState(false);
  const [contacts, setContacts] = useState<ContactSettings>({
    public_phone: '',
    show_phone: false,
    public_whatsapp: '',
    show_whatsapp: false,
  });
  const [categories, setCategories] = useState<StorefrontCategory[]>([]);
  const [hours, setHours] = useState<WorkingHour[]>([]);
  const [day, setDay] = useState('1');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [editingHourId, setEditingHourId] = useState<string | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [mapNotice, setMapNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingHour, setSavingHour] = useState(false);
  const [imageProgress, setImageProgress] = useState<ImageProgress>({ logo: null, cover: null });
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadStorefront = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const [providerResult, storefrontResult, contactResult, hoursResult] = await Promise.all([
        supabase
          .from('provider_profiles')
          .select('id, professional_name, description')
          .eq('id', providerId)
          .single(),
        supabase
          .from('provider_storefronts')
          .select(
            'provider_id, provider_type, category_id, subcategory_id, logo_path, cover_image_path, business_address, latitude, longitude, publication_status',
          )
          .eq('provider_id', providerId)
          .single(),
        supabase
          .from('provider_storefront_contacts')
          .select('public_phone, show_phone, public_whatsapp, show_whatsapp')
          .eq('provider_id', providerId)
          .maybeSingle(),
        supabase
          .from('provider_availability')
          .select('id, day_of_week, start_time, end_time, is_available')
          .eq('provider_id', providerId)
          .order('day_of_week')
          .order('start_time')
          .limit(100),
      ]);
      if (providerResult.error) throw providerResult.error;
      if (storefrontResult.error) throw storefrontResult.error;
      if (contactResult.error) throw contactResult.error;
      if (hoursResult.error) throw hoursResult.error;

      const loadedStorefront = storefrontResult.data as Storefront;
      const categoriesResult = await supabase
        .from('service_categories')
        .select('id, name, parent_category_id')
        .eq('marketplace_type', loadedStorefront.provider_type)
        .eq('is_active', true)
        .order('name')
        .limit(200);
      if (categoriesResult.error) throw categoriesResult.error;

      const [logoResult, coverResult] = await Promise.all([
        loadedStorefront.logo_path
          ? supabase.storage
              .from('marketplace-images')
              .createSignedUrl(loadedStorefront.logo_path, 15 * 60)
          : Promise.resolve({ data: null, error: null }),
        loadedStorefront.cover_image_path
          ? supabase.storage
              .from('marketplace-images')
              .createSignedUrl(loadedStorefront.cover_image_path, 15 * 60)
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (logoResult.error) throw logoResult.error;
      if (coverResult.error) throw coverResult.error;

      setStorefront(loadedStorefront);
      setName(providerResult.data.professional_name ?? '');
      setDescription(providerResult.data.description ?? '');
      setAddress(loadedStorefront.business_address ?? '');
      setLatitude(loadedStorefront.latitude);
      setLongitude(loadedStorefront.longitude);
      setCategoryId(loadedStorefront.category_id ?? '');
      setSubcategoryId(loadedStorefront.subcategory_id ?? '');
      setPublicationStatus(loadedStorefront.publication_status);
      setLogoPath(loadedStorefront.logo_path);
      setCoverPath(loadedStorefront.cover_image_path);
      setLogoUrl(logoResult.data?.signedUrl ?? null);
      setCoverUrl(coverResult.data?.signedUrl ?? null);
      setLogoImage(null);
      setCoverImage(null);
      setRemoveLogo(false);
      setRemoveCover(false);
      setContacts({
        public_phone: contactResult.data?.public_phone ?? '',
        show_phone: contactResult.data?.show_phone ?? false,
        public_whatsapp: contactResult.data?.public_whatsapp ?? '',
        show_whatsapp: contactResult.data?.show_whatsapp ?? false,
      });
      setCategories((categoriesResult.data ?? []) as StorefrontCategory[]);
      setHours((hoursResult.data ?? []) as WorkingHour[]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : storefrontCopy.signInRequired);
    } finally {
      setLoading(false);
    }
  }, [requestedProviderId, storefrontCopy.signInRequired]);

  useFocusEffect(
    useCallback(() => {
      void loadStorefront();
    }, [loadStorefront]),
  );

  async function chooseImage(kind: ImageKind) {
    setError('');
    setNotice('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/jpeg', 'image/png', 'image/webp'],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) throw new Error(shared.imageError);
      const validationError = validateMarketplaceImage(asset);
      if (validationError) throw new Error(shared.imageError);
      if (kind === 'logo') {
        setLogoImage(asset);
        setRemoveLogo(false);
      } else {
        setCoverImage(asset);
        setRemoveCover(false);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.imageError);
    }
  }

  async function saveStorefront() {
    if (!storefront || saving) return;
    setError('');
    setNotice('');
    if (!name.trim()) {
      setError(storefrontCopy.nameRequired);
      return;
    }
    if (!logoImage && !logoPath) {
      setError('Upload a storefront profile picture before continuing.');
      return;
    }
    if (latitude === null || longitude === null) {
      setError('Confirm your exact storefront or service location on the map before saving.');
      return;
    }
    if (publicationStatus === 'published' && !categoryId) {
      setError(storefrontCopy.categoryRequired);
      return;
    }

    setSaving(true);
    setImageProgress({ logo: null, cover: null });
    const uploadedPaths: string[] = [];
    let storefrontUpdated = false;
    try {
      let nextLogoPath = removeLogo ? null : logoPath;
      let nextCoverPath = removeCover ? null : coverPath;

      if (logoImage) {
        nextLogoPath = imagePath(storefront.provider_id, logoImage);
        await uploadImageWithProgress('marketplace-images', nextLogoPath, logoImage, (progress) =>
          setImageProgress((current) => ({ ...current, logo: progress })),
        );
        uploadedPaths.push(nextLogoPath);
      }
      if (coverImage) {
        nextCoverPath = imagePath(storefront.provider_id, coverImage);
        await uploadImageWithProgress('marketplace-images', nextCoverPath, coverImage, (progress) =>
          setImageProgress((current) => ({ ...current, cover: progress })),
        );
        uploadedPaths.push(nextCoverPath);
      }

      const { error: providerUpdateError } = await supabase
        .from('provider_profiles')
        .update({
          professional_name: name.trim(),
          description: description.trim() || null,
        })
        .eq('id', storefront.provider_id);
      if (providerUpdateError) throw providerUpdateError;

      const { error: storefrontUpdateError } = await supabase
        .from('provider_storefronts')
        .update({
          category_id: categoryId || null,
          subcategory_id: subcategoryId || null,
          business_address: address.trim() || null,
          latitude,
          longitude,
          logo_path: nextLogoPath,
          cover_image_path: nextCoverPath,
          publication_status: publicationStatus,
        })
        .eq('provider_id', storefront.provider_id);
      if (storefrontUpdateError) throw storefrontUpdateError;
      storefrontUpdated = true;

      const { error: contactUpdateError } = await supabase
        .from('provider_storefront_contacts')
        .upsert(
          {
            provider_id: storefront.provider_id,
            public_phone: contacts.public_phone?.trim() || null,
            show_phone: contacts.show_phone,
            public_whatsapp: contacts.public_whatsapp?.trim() || null,
            show_whatsapp: contacts.show_whatsapp,
          },
          { onConflict: 'provider_id' },
        );
      if (contactUpdateError) throw contactUpdateError;

      const oldPaths = [
        logoImage || removeLogo ? logoPath : null,
        coverImage || removeCover ? coverPath : null,
      ].filter((path): path is string => path !== null);
      if (oldPaths.length) {
        const { error: cleanupError } = await supabase.storage
          .from('marketplace-images')
          .remove(oldPaths);
        if (cleanupError) {
          setNotice(`${shared.success} ${cleanupError.message}`);
        } else {
          setNotice(shared.success);
        }
      } else {
        setNotice(shared.success);
      }

      setLogoPath(nextLogoPath);
      setCoverPath(nextCoverPath);
      setLogoImage(null);
      setCoverImage(null);
      setRemoveLogo(false);
      setRemoveCover(false);
      await loadStorefront();
    } catch (reason) {
      if (uploadedPaths.length && !storefrontUpdated) {
        const { error: cleanupError } = await supabase.storage
          .from('marketplace-images')
          .remove(uploadedPaths);
        if (cleanupError) {
          setError(
            `${reason instanceof Error ? reason.message : shared.error} ${cleanupError.message}`,
          );
        } else {
          setError(reason instanceof Error ? reason.message : shared.error);
        }
      } else {
        setError(reason instanceof Error ? reason.message : shared.error);
      }
    } finally {
      setSaving(false);
      setImageProgress({ logo: null, cover: null });
    }
  }

  function handleLocationConfirmed(location: ConfirmedLocation) {
    setLatitude(location.latitude);
    setLongitude(location.longitude);
    if (location.address?.city) {
      setAddress((current) =>
        current.trim()
          ? current
          : [
              location.address?.neighborhood,
              location.address?.city,
              location.address?.region,
              location.address?.country,
            ]
              .filter(Boolean)
              .join(', '),
      );
    }
    setMapNotice(storefrontCopy.locationSaved);
    setShowMap(false);
  }

  function startEditingHour(hour: WorkingHour) {
    setEditingHourId(hour.id);
    setDay(String(hour.day_of_week));
    setStartTime(hour.start_time.slice(0, 5));
    setEndTime(hour.end_time.slice(0, 5));
  }

  async function saveHour() {
    if (!storefront || savingHour) return;
    setError('');
    setNotice('');
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!timePattern.test(startTime) || !timePattern.test(endTime) || endTime <= startTime) {
      setError(storefrontCopy.invalidTime);
      return;
    }
    if (
      !editingHourId &&
      hours.some(
        (hour) => hour.day_of_week === Number(day) && hour.start_time.slice(0, 5) === startTime,
      )
    ) {
      setError(storefrontCopy.invalidTime);
      return;
    }

    setSavingHour(true);
    try {
      if (editingHourId) {
        const { error: updateError } = await supabase
          .from('provider_availability')
          .update({
            day_of_week: Number(day),
            start_time: `${startTime}:00`,
            end_time: `${endTime}:00`,
            is_available: true,
          })
          .eq('id', editingHourId)
          .eq('provider_id', storefront.provider_id);
        if (updateError) throw updateError;
      } else {
        const { error: insertError } = await supabase.from('provider_availability').insert({
          provider_id: storefront.provider_id,
          day_of_week: Number(day),
          start_time: `${startTime}:00`,
          end_time: `${endTime}:00`,
          is_available: true,
        });
        if (insertError) throw insertError;
      }
      setEditingHourId(null);
      setNotice(shared.success);
      await loadStorefront();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    } finally {
      setSavingHour(false);
    }
  }

  async function removeHour(hour: WorkingHour) {
    if (!storefront) return;
    setError('');
    setNotice('');
    try {
      const { error: deleteError } = await supabase
        .from('provider_availability')
        .delete()
        .eq('id', hour.id)
        .eq('provider_id', storefront.provider_id);
      if (deleteError) throw deleteError;
      setHours((current) => current.filter((entry) => entry.id !== hour.id));
      if (editingHourId === hour.id) setEditingHourId(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : shared.error);
    }
  }

  const parentCategories = categories.filter((category) => !category.parent_category_id);
  const subcategories = categories.filter((category) => category.parent_category_id === categoryId);
  const categoryOptions: InlineSelectOption[] = parentCategories.map((category) => ({
    value: category.id,
    label: category.name,
  }));
  const subcategoryOptions: InlineSelectOption[] = [
    { value: '', label: shared.none },
    ...subcategories.map((category) => ({ value: category.id, label: category.name })),
  ];
  const statusOptions: InlineSelectOption[] = [
    { value: 'draft', label: shared.draft },
    { value: 'published', label: shared.published },
  ];

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ title: storefrontCopy.title }} />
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
                accessibilityRole="button"
                accessibilityState={{ selected: language === option }}
              >
                <Text style={styles.languageText}>{option.toUpperCase()}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        <Text style={styles.title}>{storefrontCopy.title}</Text>
        <Text style={styles.subtitle}>{storefrontCopy.subtitle}</Text>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#16804A" />
            <Text style={styles.muted}>{shared.loading}</Text>
          </View>
        ) : !storefront ? (
          <View style={styles.card}>
            <Text style={styles.errorText}>{error || storefrontCopy.signInRequired}</Text>
            <Pressable style={styles.secondaryButton} onPress={() => void loadStorefront()}>
              <Text style={styles.secondaryButtonText}>{shared.retry}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{storefrontCopy.title}</Text>
              <Text style={styles.label}>{storefrontCopy.name}</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                maxLength={200}
                placeholder={storefrontCopy.name}
                placeholderTextColor="#89958A"
              />
              <Text style={styles.label}>{storefrontCopy.description}</Text>
              <TextInput
                style={[styles.input, styles.multiline]}
                value={description}
                onChangeText={setDescription}
                maxLength={5000}
                multiline
                textAlignVertical="top"
                placeholder={storefrontCopy.description}
                placeholderTextColor="#89958A"
              />
              <InlineSelect
                label={storefrontCopy.category}
                value={categoryId}
                options={categoryOptions}
                placeholder={shared.choose}
                onChange={(value) => {
                  setCategoryId(value);
                  setSubcategoryId('');
                }}
              />
              {subcategories.length ? (
                <InlineSelect
                  label={storefrontCopy.subcategory}
                  value={subcategoryId}
                  options={subcategoryOptions}
                  placeholder={shared.choose}
                  onChange={setSubcategoryId}
                />
              ) : null}
              <Text style={styles.label}>{storefrontCopy.address}</Text>
              <TextInput
                style={styles.input}
                value={address}
                onChangeText={setAddress}
                maxLength={1000}
                placeholder={storefrontCopy.address}
                placeholderTextColor="#89958A"
              />
              <View style={styles.inlineActions}>
                <Pressable
                  style={styles.secondaryButton}
                  onPress={() => {
                    setShowMap((current) => !current);
                    setMapNotice('');
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showMap }}
                >
                  <Text style={styles.secondaryButtonText}>{storefrontCopy.chooseLocation}</Text>
                </Pressable>
                {latitude !== null && longitude !== null ? (
                  <Pressable
                    style={styles.textButton}
                    onPress={() => {
                      setLatitude(null);
                      setLongitude(null);
                    }}
                  >
                    <Text style={styles.textButtonText}>{storefrontCopy.clearLocation}</Text>
                  </Pressable>
                ) : null}
              </View>
              {latitude !== null && longitude !== null ? (
                <Text style={styles.muted}>
                  {storefrontCopy.coordinates}: {latitude.toFixed(5)}, {longitude.toFixed(5)}
                </Text>
              ) : null}
              {mapNotice ? <Text style={styles.successText}>{mapNotice}</Text> : null}
              {showMap ? (
                <View style={styles.mapContainer}>
                  <LocationMapPicker
                    language={language}
                    onLocationConfirmed={handleLocationConfirmed}
                  />
                </View>
              ) : null}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{storefrontCopy.logo}</Text>
              {logoImage ? (
                <Image source={{ uri: logoImage.uri }} style={styles.logoPreview} />
              ) : logoUrl && !removeLogo ? (
                <Image source={{ uri: logoUrl }} style={styles.logoPreview} />
              ) : (
                <View style={styles.imageEmpty}>
                  <Text style={styles.muted}>{storefrontCopy.logo}</Text>
                </View>
              )}
              <View style={styles.inlineActions}>
                <Pressable style={styles.secondaryButton} onPress={() => void chooseImage('logo')}>
                  <Text style={styles.secondaryButtonText}>{storefrontCopy.chooseImage}</Text>
                </Pressable>
                {logoPath && !removeLogo ? (
                  <Pressable style={styles.textButton} onPress={() => setRemoveLogo(true)}>
                    <Text style={styles.removeText}>{storefrontCopy.removeImage}</Text>
                  </Pressable>
                ) : null}
              </View>
              {imageProgress.logo !== null ? (
                <Text style={styles.muted}>
                  {shared.uploading.replace('{progress}', String(imageProgress.logo))}
                </Text>
              ) : null}
              <Text style={styles.sectionTitle}>{storefrontCopy.cover}</Text>
              {coverImage ? (
                <Image source={{ uri: coverImage.uri }} style={styles.coverPreview} />
              ) : coverUrl && !removeCover ? (
                <Image source={{ uri: coverUrl }} style={styles.coverPreview} />
              ) : (
                <View style={styles.imageEmpty}>
                  <Text style={styles.muted}>{storefrontCopy.cover}</Text>
                </View>
              )}
              <View style={styles.inlineActions}>
                <Pressable style={styles.secondaryButton} onPress={() => void chooseImage('cover')}>
                  <Text style={styles.secondaryButtonText}>{storefrontCopy.chooseImage}</Text>
                </Pressable>
                {coverPath && !removeCover ? (
                  <Pressable style={styles.textButton} onPress={() => setRemoveCover(true)}>
                    <Text style={styles.removeText}>{storefrontCopy.removeImage}</Text>
                  </Pressable>
                ) : null}
              </View>
              {imageProgress.cover !== null ? (
                <Text style={styles.muted}>
                  {shared.uploading.replace('{progress}', String(imageProgress.cover))}
                </Text>
              ) : null}
              <Pressable
                style={styles.secondaryButton}
                onPress={() =>
                  router.push({
                    pathname: '/provider/portfolio',
                    params: { language, providerId: storefront.provider_id },
                  } as Href)
                }
              >
                <Text style={styles.secondaryButtonText}>{storefrontCopy.gallery}</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{storefrontCopy.phone}</Text>
              <TextInput
                style={styles.input}
                value={contacts.public_phone ?? ''}
                onChangeText={(value) =>
                  setContacts((current) => ({ ...current, public_phone: value }))
                }
                maxLength={40}
                keyboardType="phone-pad"
                placeholder={storefrontCopy.phone}
                placeholderTextColor="#89958A"
              />
              <Pressable
                style={styles.visibilityRow}
                onPress={() =>
                  setContacts((current) => ({ ...current, show_phone: !current.show_phone }))
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: contacts.show_phone }}
              >
                <Text style={styles.checkbox}>{contacts.show_phone ? '✓' : ''}</Text>
                <Text style={styles.visibilityLabel}>{storefrontCopy.showPhone}</Text>
              </Pressable>
              <Text style={styles.label}>{storefrontCopy.whatsapp}</Text>
              <TextInput
                style={styles.input}
                value={contacts.public_whatsapp ?? ''}
                onChangeText={(value) =>
                  setContacts((current) => ({ ...current, public_whatsapp: value }))
                }
                maxLength={40}
                keyboardType="phone-pad"
                placeholder={storefrontCopy.whatsapp}
                placeholderTextColor="#89958A"
              />
              <Pressable
                style={styles.visibilityRow}
                onPress={() =>
                  setContacts((current) => ({
                    ...current,
                    show_whatsapp: !current.show_whatsapp,
                  }))
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: contacts.show_whatsapp }}
              >
                <Text style={styles.checkbox}>{contacts.show_whatsapp ? '✓' : ''}</Text>
                <Text style={styles.visibilityLabel}>{storefrontCopy.showWhatsapp}</Text>
              </Pressable>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{storefrontCopy.hours}</Text>
              {hours.length ? (
                hours.map((hour) => (
                  <View key={hour.id} style={styles.hourRow}>
                    <View style={styles.hourText}>
                      <Text style={styles.itemTitle}>
                        {days[hour.day_of_week]} · {hour.start_time.slice(0, 5)}–
                        {hour.end_time.slice(0, 5)}
                        {!hour.is_available ? ` · ${shared.unavailable}` : ''}
                      </Text>
                    </View>
                    <Pressable onPress={() => startEditingHour(hour)}>
                      <Text style={styles.textButtonText}>{shared.update}</Text>
                    </Pressable>
                    <Pressable onPress={() => void removeHour(hour)}>
                      <Text style={styles.removeText}>{shared.remove}</Text>
                    </Pressable>
                  </View>
                ))
              ) : (
                <Text style={styles.muted}>{storefrontCopy.noHours}</Text>
              )}
              <InlineSelect
                label={storefrontCopy.day}
                value={day}
                options={days.map((label, index) => ({ value: String(index), label }))}
                placeholder={shared.choose}
                onChange={setDay}
              />
              <View style={styles.timeRow}>
                <View style={styles.timeColumn}>
                  <Text style={styles.label}>{storefrontCopy.startTime}</Text>
                  <TextInput
                    style={styles.input}
                    value={startTime}
                    onChangeText={setStartTime}
                    maxLength={5}
                    placeholder="09:00"
                    placeholderTextColor="#89958A"
                    keyboardType="numbers-and-punctuation"
                  />
                </View>
                <View style={styles.timeColumn}>
                  <Text style={styles.label}>{storefrontCopy.endTime}</Text>
                  <TextInput
                    style={styles.input}
                    value={endTime}
                    onChangeText={setEndTime}
                    maxLength={5}
                    placeholder="17:00"
                    placeholderTextColor="#89958A"
                    keyboardType="numbers-and-punctuation"
                  />
                </View>
              </View>
              <View style={styles.inlineActions}>
                <Pressable
                  style={[styles.secondaryButton, savingHour && styles.disabled]}
                  onPress={() => void saveHour()}
                  disabled={savingHour}
                >
                  {savingHour ? (
                    <ActivityIndicator color="#16804A" />
                  ) : (
                    <Text style={styles.secondaryButtonText}>
                      {editingHourId ? shared.update : storefrontCopy.addHours}
                    </Text>
                  )}
                </Pressable>
                {editingHourId ? (
                  <Pressable style={styles.textButton} onPress={() => setEditingHourId(null)}>
                    <Text style={styles.textButtonText}>{shared.cancel}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{storefrontCopy.publication}</Text>
              {storefront.publication_status === 'suspended' ||
              storefront.publication_status === 'removed' ? (
                <Text style={styles.muted}>{shared[storefront.publication_status]}</Text>
              ) : (
                <InlineSelect
                  label={storefrontCopy.publication}
                  value={publicationStatus}
                  options={statusOptions}
                  placeholder={shared.choose}
                  onChange={(value) => {
                    if (value === 'draft' || value === 'published') {
                      setPublicationStatus(value);
                    }
                  }}
                />
              )}
              <Pressable
                style={[styles.primaryButton, saving && styles.disabled]}
                onPress={() => void saveStorefront()}
                disabled={saving}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>{shared.save}</Text>
                )}
              </Pressable>
            </View>
            {notice ? <Text style={styles.successText}>{notice}</Text> : null}
            {error ? (
              <View style={styles.errorCard}>
                <Text style={styles.errorText}>{error}</Text>
                <Pressable onPress={() => void loadStorefront()}>
                  <Text style={styles.retryText}>{shared.retry}</Text>
                </Pressable>
              </View>
            ) : null}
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
  multiline: { minHeight: 100, paddingTop: 11 },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 9,
    marginTop: 10,
  },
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
  textButton: { paddingVertical: 9, paddingHorizontal: 5 },
  textButtonText: { color: '#16804A', fontSize: 12, fontWeight: '800' },
  removeText: { color: '#A12A2A', fontSize: 12, fontWeight: '800' },
  muted: { color: '#66736A', fontSize: 13, lineHeight: 20, marginTop: 6 },
  mapContainer: { height: 330, marginTop: 12, overflow: 'hidden', borderRadius: 10 },
  logoPreview: { width: 112, height: 112, borderRadius: 14, backgroundColor: '#EAF6EE' },
  coverPreview: { width: '100%', height: 170, borderRadius: 12, backgroundColor: '#EAF6EE' },
  imageEmpty: {
    minHeight: 72,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 10,
    backgroundColor: '#F8FAF8',
  },
  visibilityRow: { flexDirection: 'row', alignItems: 'center', marginTop: 12, gap: 9 },
  checkbox: {
    width: 22,
    height: 22,
    textAlign: 'center',
    textAlignVertical: 'center',
    borderWidth: 1,
    borderColor: '#16804A',
    borderRadius: 5,
    color: '#16804A',
    fontWeight: '900',
  },
  visibilityLabel: { flex: 1, color: '#536358', fontSize: 13, lineHeight: 19 },
  hourRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#EDF1ED',
  },
  hourText: { flex: 1 },
  itemTitle: { color: '#26362B', fontSize: 13, fontWeight: '700' },
  timeRow: { flexDirection: 'row', gap: 10 },
  timeColumn: { flex: 1 },
  primaryButton: {
    minHeight: 47,
    borderRadius: 10,
    backgroundColor: '#16804A',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 15,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  successText: { color: '#16804A', fontWeight: '700', marginTop: 10, lineHeight: 19 },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 12, padding: 13, marginBottom: 12 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retryText: { color: '#16804A', fontWeight: '800', marginTop: 8 },
  center: { paddingVertical: 48, alignItems: 'center' },
});

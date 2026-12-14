import { useCallback, useRef, useState } from 'react';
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
import * as ImagePicker from 'expo-image-picker';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import ProfileAvatar from '../components/ProfileAvatar';
import { supabase } from '../lib/supabase';
import { uploadImageWithProgress } from '../lib/storageUpload';
import { getTranslations, resolveLanguage, type Language } from '../lib/translations';
import { unregisterCurrentAndroidPushDevice } from '../lib/pushNotifications';
import InlineSelect from '../components/InlineSelect';

type Profile = {
  id: string;
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  phone: string | null;
  avatar_url: string | null;
  role: 'customer' | 'provider' | 'admin';
  bio: string | null;
  country_id: string | null;
  region_id: string | null;
  city_id: string | null;
};
type ProviderProfile = {
  id: string;
  professional_name: string;
  description: string | null;
  years_experience: number;
  verification_status: string;
  application_id: string | null;
};
type ProviderApplication = {
  provider_type: string;
  business_name: string | null;
  profession: string;
  services: string[];
  phone: string;
  service_location: string;
};
type Storefront = {
  provider_type: string;
  category_id: string | null;
  logo_path: string | null;
  business_address: string | null;
};
type StorefrontContact = { public_phone: string | null; public_whatsapp: string | null };
type ReferenceName = { name: string };
type LocationOption = { id: string; name: string };
type PickedPhoto = ImagePicker.ImagePickerAsset;

const maxProfilePhotoBytes = 10 * 1024 * 1024;
const allowedPhotoTypes: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
const avatarBucket = 'provider-avatars';

function fullName(profile: Pick<Profile, 'first_name' | 'last_name' | 'display_name'>) {
  return (
    [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
    profile.display_name?.trim() ||
    ''
  );
}

function firstAsset(result: ImagePicker.ImagePickerResult): PickedPhoto | null {
  return result.canceled ? null : (result.assets[0] ?? null);
}

function ownAvatarPath(value: string | null, userId: string) {
  if (!value) return null;
  const match = value.match(/\/storage\/v1\/object\/public\/provider-avatars\/(.+)$/);
  if (!match) return null;
  let path: string;
  try {
    path = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return path.startsWith(`${userId}/`) ? path : null;
}

export default function ProfileScreen() {
  const params = useLocalSearchParams<{ language?: string | string[] }>();
  const paramLanguage = Array.isArray(params.language) ? params.language[0] : params.language;
  const [language, setLanguage] = useState<Language>(resolveLanguage(paramLanguage));
  const copy = getTranslations(language).profile;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [email, setEmail] = useState('');
  const [countryName, setCountryName] = useState('');
  const [regionName, setRegionName] = useState('');
  const [cityName, setCityName] = useState('');
  const [countryId, setCountryId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [cityId, setCityId] = useState('');
  const [countries, setCountries] = useState<LocationOption[]>([]);
  const [regions, setRegions] = useState<LocationOption[]>([]);
  const [cities, setCities] = useState<LocationOption[]>([]);
  const [locationLoading, setLocationLoading] = useState(false);
  const locationRequestId = useRef(0);
  const [provider, setProvider] = useState<ProviderProfile | null>(null);
  const [application, setApplication] = useState<ProviderApplication | null>(null);
  const [storefront, setStorefront] = useState<Storefront | null>(null);
  const [businessLogoUrl, setBusinessLogoUrl] = useState<string | null>(null);
  const [storefrontContact, setStorefrontContact] = useState<StorefrontContact | null>(null);
  const [categoryName, setCategoryName] = useState('');
  const [services, setServices] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [bio, setBio] = useState('');
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadProfile = useCallback(async () => {
    locationRequestId.current += 1;
    setLocationLoading(false);
    setCountries([]);
    setRegions([]);
    setCities([]);
    setLoading(true);
    setError('');
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) throw new Error(copy.signInRequired);

      const { data, error: profileError } = await supabase
        .from('profiles')
        .select(
          'id, user_id, first_name, last_name, display_name, phone, avatar_url, role, bio, country_id, region_id, city_id',
        )
        .eq('user_id', auth.user.id)
        .single();
      if (profileError) throw profileError;
      const currentProfile = data as Profile;
      setProfile(currentProfile);
      setEmail(auth.user.email ?? '');
      setFirstName(currentProfile.first_name ?? '');
      setLastName(currentProfile.last_name ?? '');
      setPhone(currentProfile.phone ?? '');
      setBio(currentProfile.bio ?? '');
      setCountryId(currentProfile.country_id ?? '');
      setRegionId(currentProfile.region_id ?? '');
      setCityId(currentProfile.city_id ?? '');

      const [countryResult, regionResult, cityResult] = await Promise.all([
        currentProfile.country_id
          ? supabase
              .from('countries')
              .select('name')
              .eq('id', currentProfile.country_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        currentProfile.region_id
          ? supabase.from('regions').select('name').eq('id', currentProfile.region_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        currentProfile.city_id
          ? supabase.from('cities').select('name').eq('id', currentProfile.city_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);
      if (countryResult.error) throw countryResult.error;
      if (regionResult.error) throw regionResult.error;
      if (cityResult.error) throw cityResult.error;
      setCountryName((countryResult.data as ReferenceName | null)?.name ?? '');
      setRegionName((regionResult.data as ReferenceName | null)?.name ?? '');
      setCityName((cityResult.data as ReferenceName | null)?.name ?? '');

      setProvider(null);
      setApplication(null);
      setStorefront(null);
      setStorefrontContact(null);
      setCategoryName('');
      setBusinessLogoUrl(null);
      setServices([]);
      const { data: providerData, error: providerError } = await supabase
        .from('provider_profiles')
        .select(
          'id, professional_name, description, years_experience, verification_status, application_id',
        )
        .eq('profile_id', currentProfile.id)
        .maybeSingle();
      if (providerError) throw providerError;
      const currentProvider = providerData as ProviderProfile | null;
      setProvider(currentProvider);

      const applicationQuery = supabase
        .from('provider_applications')
        .select('provider_type, business_name, profession, services, phone, service_location')
        .order('created_at', { ascending: false })
        .limit(1);
      const applicationResult = currentProvider?.application_id
        ? await applicationQuery.eq('id', currentProvider.application_id).maybeSingle()
        : await applicationQuery.eq('user_id', auth.user.id).maybeSingle();
      if (applicationResult.error) throw applicationResult.error;
      setApplication(applicationResult.data as ProviderApplication | null);

      if (currentProvider) {
        const [storefrontResult, contactResult, servicesResult] = await Promise.all([
          supabase
            .from('provider_storefronts')
            .select('provider_type, category_id, logo_path, business_address')
            .eq('provider_id', currentProvider.id)
            .maybeSingle(),
          supabase
            .from('provider_storefront_contacts')
            .select('public_phone, public_whatsapp')
            .eq('provider_id', currentProvider.id)
            .maybeSingle(),
          supabase
            .from('provider_services')
            .select('services(name)')
            .eq('provider_id', currentProvider.id)
            .eq('is_active', true)
            .limit(50),
        ]);
        if (storefrontResult.error) throw storefrontResult.error;
        if (contactResult.error) throw contactResult.error;
        if (servicesResult.error) throw servicesResult.error;
        const currentStorefront = storefrontResult.data as Storefront | null;
        setStorefront(currentStorefront);
        setStorefrontContact(contactResult.data as StorefrontContact | null);
        if (currentStorefront?.logo_path) {
          const { data: logo, error: logoError } = await supabase.storage
            .from('marketplace-images')
            .createSignedUrl(currentStorefront.logo_path, 15 * 60);
          if (logoError) throw logoError;
          setBusinessLogoUrl(logo.signedUrl);
        }
        if (currentStorefront?.category_id) {
          const { data: category, error: categoryError } = await supabase
            .from('service_categories')
            .select('name')
            .eq('id', currentStorefront.category_id)
            .maybeSingle();
          if (categoryError) throw categoryError;
          setCategoryName((category as ReferenceName | null)?.name ?? '');
        }
        setServices(
          (
            (servicesResult.data ?? []) as {
              services: { name: string } | { name: string }[] | null;
            }[]
          ).flatMap((row) => {
            if (!row.services) return [];
            return Array.isArray(row.services)
              ? row.services.map((service) => service.name)
              : [row.services.name];
          }),
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError, copy.signInRequired]);

  async function loadLocationOptions(nextCountryId: string, nextRegionId: string) {
    const requestId = ++locationRequestId.current;
    setLocationLoading(true);
    setError('');
    try {
      const countryResult = await supabase
        .from('countries')
        .select('id, name')
        .eq('is_active', true)
        .order('name')
        .limit(500);
      if (countryResult.error) throw countryResult.error;

      let nextRegions: LocationOption[] = [];
      let nextCities: LocationOption[] = [];
      if (nextCountryId) {
        const regionResult = await supabase
          .from('regions')
          .select('id, name')
          .eq('country_id', nextCountryId)
          .eq('is_active', true)
          .order('name')
          .limit(500);
        if (regionResult.error) throw regionResult.error;
        nextRegions = (regionResult.data ?? []) as LocationOption[];
      }
      if (nextCountryId && nextRegionId) {
        const cityResult = await supabase
          .from('cities')
          .select('id, name')
          .eq('country_id', nextCountryId)
          .eq('region_id', nextRegionId)
          .eq('is_active', true)
          .order('name')
          .limit(1000);
        if (cityResult.error) throw cityResult.error;
        nextCities = (cityResult.data ?? []) as LocationOption[];
      }

      if (requestId === locationRequestId.current) {
        setCountries((countryResult.data ?? []) as LocationOption[]);
        setRegions(nextRegions);
        setCities(nextCities);
      }
    } catch (reason) {
      if (requestId === locationRequestId.current) {
        setError(reason instanceof Error ? reason.message : copy.loadError);
      }
    } finally {
      if (requestId === locationRequestId.current) setLocationLoading(false);
    }
  }

  useFocusEffect(
    useCallback(() => {
      void loadProfile();
    }, [loadProfile]),
  );

  async function pickPhoto(source: 'gallery' | 'camera') {
    setError('');
    setNotice('');
    try {
      const permission =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        setError(copy.permissionDenied);
        return;
      }
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              allowsEditing: true,
              aspect: [1, 1],
              quality: 0.9,
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              allowsEditing: true,
              aspect: [1, 1],
              quality: 0.9,
            });
      const asset = firstAsset(result);
      if (!asset) return;
      if (
        !asset.mimeType ||
        !allowedPhotoTypes.includes(asset.mimeType) ||
        (asset.fileSize !== null &&
          asset.fileSize !== undefined &&
          asset.fileSize > maxProfilePhotoBytes)
      ) {
        setError(copy.invalidPhoto);
        return;
      }
      setPhoto(asset);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.photoError);
    }
  }

  async function savePhoto() {
    if (!profile || !photo || photoBusy) return;
    setPhotoBusy(true);
    setError('');
    setNotice('');
    let uploadedPath: string | null = null;
    try {
      const mimeType = photo.mimeType;
      if (!mimeType || !allowedPhotoTypes.includes(mimeType)) throw new Error(copy.invalidPhoto);
      const extension =
        mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      uploadedPath = `${profile.user_id}/${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2)}.${extension}`;
      await uploadImageWithProgress(
        avatarBucket,
        uploadedPath,
        { uri: photo.uri, name: photo.fileName, mimeType, size: photo.fileSize },
        () => {},
        maxProfilePhotoBytes,
      );
      const nextUrl = supabase.storage.from(avatarBucket).getPublicUrl(uploadedPath).data.publicUrl;
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: nextUrl })
        .eq('id', profile.id)
        .select('id')
        .single();
      if (updateError) throw updateError;

      const previousPath = ownAvatarPath(profile.avatar_url, profile.user_id);
      setProfile({ ...profile, avatar_url: nextUrl });
      setPhoto(null);
      setNotice(copy.photoSaved);
      if (previousPath && previousPath !== uploadedPath) {
        const { error: removeError } = await supabase.storage
          .from(avatarBucket)
          .remove([previousPath]);
        if (removeError) {
          console.error('Unable to remove the replaced profile photo', removeError);
          setError(copy.oldPhotoCleanupError);
        }
      }
    } catch (reason) {
      if (uploadedPath) {
        const { error: cleanupError } = await supabase.storage
          .from(avatarBucket)
          .remove([uploadedPath]);
        if (cleanupError) {
          console.error('Unable to clean up an unused profile photo', cleanupError);
          setError(
            `${reason instanceof Error ? reason.message : copy.photoError} ${copy.uploadCleanupError}`,
          );
        } else {
          setError(reason instanceof Error ? reason.message : copy.photoError);
        }
      } else {
        setError(reason instanceof Error ? reason.message : copy.photoError);
      }
    } finally {
      setPhotoBusy(false);
    }
  }

  function cancelPhoto() {
    if (photoBusy) return;
    setPhoto(null);
  }

  function confirmRemovePhoto() {
    if (!profile || photoBusy || !profile.avatar_url) return;
    Alert.alert(copy.removePhotoTitle, copy.removePhotoMessage, [
      { text: copy.cancel, style: 'cancel' },
      { text: copy.removePhoto, style: 'destructive', onPress: () => void removePhoto() },
    ]);
  }

  async function removePhoto() {
    if (!profile || photoBusy) return;
    setPhotoBusy(true);
    setError('');
    setNotice('');
    const previousPath = ownAvatarPath(profile.avatar_url, profile.user_id);
    try {
      const { error: updateError } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', profile.id)
        .select('id')
        .single();
      if (updateError) throw updateError;
      setProfile({ ...profile, avatar_url: null });
      setNotice(copy.photoRemoved);
      if (previousPath) {
        const { error: removeError } = await supabase.storage
          .from(avatarBucket)
          .remove([previousPath]);
        if (removeError) {
          console.error('Unable to remove the deleted profile photo from storage', removeError);
          setError(copy.oldPhotoCleanupError);
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.photoError);
    } finally {
      setPhotoBusy(false);
    }
  }

  async function saveProfile() {
    if (!profile || saving) return;
    setError('');
    setNotice('');
    const cleanFirstName = firstName.trim().replace(/\s+/g, ' ');
    const cleanLastName = lastName.trim().replace(/\s+/g, ' ');
    if (!cleanFirstName || !cleanLastName) {
      setError(copy.nameRequired);
      return;
    }
    if (phone.trim() && !parsePhoneNumberFromString(phone.trim())?.isValid()) {
      setError(copy.invalidPhone);
      return;
    }
    if (bio.length > 5000) {
      setError(copy.bioTooLong);
      return;
    }

    setSaving(true);
    try {
      const updates: {
        first_name: string;
        last_name: string;
        display_name: string;
        phone: string | null;
        bio: string | null;
        country_id?: string | null;
        region_id?: string | null;
        city_id?: string | null;
      } = {
        first_name: cleanFirstName,
        last_name: cleanLastName,
        display_name: `${cleanFirstName} ${cleanLastName}`,
        phone: null,
        bio: null,
      };
      if (
        countryId !== (profile.country_id ?? '') ||
        regionId !== (profile.region_id ?? '') ||
        cityId !== (profile.city_id ?? '')
      ) {
        updates.country_id = countryId || null;
        updates.region_id = regionId || null;
        updates.city_id = cityId || null;
      }
      const parsedPhone = phone.trim() ? parsePhoneNumberFromString(phone.trim()) : undefined;
      updates.phone = parsedPhone?.number ?? null;
      updates.bio = bio.trim() || null;
      const { data, error: updateError } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', profile.id)
        .select(
          'id, user_id, first_name, last_name, display_name, phone, avatar_url, role, bio, country_id, region_id, city_id',
        )
        .single();
      if (updateError) throw updateError;
      const savedProfile = data as Profile;
      setProfile(savedProfile);
      setPhone(savedProfile.phone ?? '');
      setBio(savedProfile.bio ?? '');
      setCountryId(savedProfile.country_id ?? '');
      setRegionId(savedProfile.region_id ?? '');
      setCityId(savedProfile.city_id ?? '');
      if (savedProfile.country_id !== profile.country_id) {
        setCountryName(
          countries.find((country) => country.id === savedProfile.country_id)?.name ?? '',
        );
      }
      if (savedProfile.region_id !== profile.region_id) {
        setRegionName(regions.find((region) => region.id === savedProfile.region_id)?.name ?? '');
      }
      if (savedProfile.city_id !== profile.city_id) {
        setCityName(cities.find((city) => city.id === savedProfile.city_id)?.name ?? '');
      }
      setEditing(false);
      setNotice(copy.profileSaved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.saveError);
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setError('');
    let pushUnregisterFailed = false;
    try {
      try {
        await unregisterCurrentAndroidPushDevice();
      } catch (reason) {
        pushUnregisterFailed = true;
        console.error('Unable to unregister Android push device during sign-out', reason);
      }
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      router.replace({
        pathname: '/',
        params: { language },
      } as Href);
      Alert.alert(
        getTranslations(language).account.signOut,
        pushUnregisterFailed
          ? getTranslations(language).account.signOutDeviceError
          : getTranslations(language).account.signedOut,
      );
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : getTranslations(language).account.signOutError,
      );
    } finally {
      setSigningOut(false);
    }
  }

  const name = profile ? fullName(profile) : '';
  const isProfessionalAccount = profile?.role === 'provider' || Boolean(provider || application);
  const professionalTitle = provider?.professional_name || application?.profession || '';
  const isBusiness = ['business', 'restaurant'].includes(
    storefront?.provider_type ?? application?.provider_type ?? '',
  );
  const imagePreview = photo?.uri ?? profile?.avatar_url ?? null;

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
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
        <Text style={styles.pageTitle}>{copy.title}</Text>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#16804A" />
            <Text style={styles.muted}>{copy.loading}</Text>
          </View>
        ) : !profile ? (
          <View style={styles.card}>
            <Text style={styles.body}>{error || copy.loadError}</Text>
            <Pressable style={styles.secondaryButton} onPress={() => void loadProfile()}>
              <Text style={styles.secondaryText}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.hero}>
              <View style={styles.heroAvatar}>
                <ProfileAvatar uri={imagePreview} name={name} size={88} />
                {photoBusy ? (
                  <View style={styles.photoBusyOverlay}>
                    <ActivityIndicator color="#FFFFFF" />
                  </View>
                ) : null}
              </View>
              <View style={styles.heroCopy}>
                <Text style={styles.name}>{name || copy.member}</Text>
                <Text style={styles.meta}>
                  {professionalTitle ||
                    (profile.role === 'admin'
                      ? copy.administrator
                      : isProfessionalAccount
                        ? copy.provider
                        : copy.customer)}
                </Text>
                {cityName || regionName || countryName ? (
                  <Text style={styles.location}>
                    {[cityName, regionName, countryName].filter(Boolean).join(', ')}
                  </Text>
                ) : null}
                {provider?.verification_status === 'verified' ? (
                  <Text style={styles.verified}>{copy.verified}</Text>
                ) : null}
              </View>
            </View>

            <View style={styles.photoActions}>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => void pickPhoto('gallery')}
                disabled={photoBusy}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>
                  {profile.avatar_url ? copy.replacePhoto : copy.choosePhoto}
                </Text>
              </Pressable>
              <Pressable
                style={styles.secondaryButton}
                onPress={() => void pickPhoto('camera')}
                disabled={photoBusy}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>{copy.takePhoto}</Text>
              </Pressable>
            </View>
            {photo ? (
              <View style={styles.previewCard}>
                <Image
                  source={{ uri: photo.uri }}
                  style={styles.preview}
                  accessibilityLabel={copy.photoPreview}
                />
                <Text style={styles.helper}>{copy.photoPreview}</Text>
                <View style={styles.row}>
                  <Pressable
                    style={[styles.primaryButton, photoBusy && styles.disabled]}
                    onPress={() => void savePhoto()}
                    disabled={photoBusy}
                  >
                    {photoBusy ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryText}>{copy.savePhoto}</Text>
                    )}
                  </Pressable>
                  <Pressable
                    style={styles.secondaryButton}
                    onPress={cancelPhoto}
                    disabled={photoBusy}
                  >
                    <Text style={styles.secondaryText}>{copy.cancel}</Text>
                  </Pressable>
                </View>
              </View>
            ) : profile.avatar_url ? (
              <Pressable
                style={styles.removePhotoButton}
                onPress={confirmRemovePhoto}
                disabled={photoBusy}
                accessibilityRole="button"
              >
                <Text style={styles.removePhotoText}>{copy.removePhoto}</Text>
              </Pressable>
            ) : null}

            {error ? <Text style={styles.error}>{error}</Text> : null}
            {notice ? <Text style={styles.success}>{notice}</Text> : null}

            <View style={styles.card}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>{copy.personal}</Text>
                <Pressable
                  onPress={() => {
                    if (!editing) {
                      setFirstName(profile.first_name ?? '');
                      setLastName(profile.last_name ?? '');
                      setPhone(profile.phone ?? '');
                      setBio(profile.bio ?? '');
                      setCountryId(profile.country_id ?? '');
                      setRegionId(profile.region_id ?? '');
                      setCityId(profile.city_id ?? '');
                      void loadLocationOptions(profile.country_id ?? '', profile.region_id ?? '');
                    } else {
                      locationRequestId.current += 1;
                      setLocationLoading(false);
                      setCountryId(profile.country_id ?? '');
                      setRegionId(profile.region_id ?? '');
                      setCityId(profile.city_id ?? '');
                      setCountries([]);
                      setRegions([]);
                      setCities([]);
                    }
                    setEditing((current) => !current);
                    setError('');
                  }}
                  accessibilityRole="button"
                  disabled={saving}
                >
                  <Text style={styles.editAction}>{editing ? copy.cancel : copy.edit}</Text>
                </Pressable>
              </View>
              {editing ? (
                <>
                  <Field label={copy.firstName} value={firstName} onChangeText={setFirstName} />
                  <Field label={copy.lastName} value={lastName} onChangeText={setLastName} />
                  <ReadOnlyField label={copy.email} value={email || copy.notProvided} />
                  <Field
                    label={copy.phone}
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                  />
                  <InlineSelect
                    label={copy.country}
                    value={countryId}
                    options={countries.map(({ id, name }) => ({ value: id, label: name }))}
                    onChange={(nextCountryId) => {
                      setCountryId(nextCountryId);
                      setRegionId('');
                      setCityId('');
                      setRegions([]);
                      setCities([]);
                      void loadLocationOptions(nextCountryId, '');
                    }}
                    placeholder={copy.selectCountry}
                  />
                  <InlineSelect
                    label={copy.region}
                    value={regionId}
                    options={regions.map(({ id, name }) => ({ value: id, label: name }))}
                    onChange={(nextRegionId) => {
                      setRegionId(nextRegionId);
                      setCityId('');
                      setCities([]);
                      void loadLocationOptions(countryId, nextRegionId);
                    }}
                    placeholder={copy.selectRegion}
                  />
                  {regionId ? (
                    <InlineSelect
                      label={copy.city}
                      value={cityId}
                      options={cities.map(({ id, name }) => ({ value: id, label: name }))}
                      onChange={setCityId}
                      placeholder={copy.selectCity}
                    />
                  ) : null}
                  {locationLoading ? (
                    <View style={styles.locationLoading}>
                      <ActivityIndicator size="small" color="#16804A" />
                      <Text style={styles.helper}>{copy.loadingLocations}</Text>
                    </View>
                  ) : null}
                  <Field label={copy.bio} value={bio} onChangeText={setBio} multiline />
                  <Pressable
                    style={[styles.primaryButton, saving && styles.disabled]}
                    onPress={() => void saveProfile()}
                    disabled={saving}
                  >
                    {saving ? (
                      <View style={styles.row}>
                        <ActivityIndicator color="#FFFFFF" />
                        <Text style={styles.primaryText}>{copy.saving}</Text>
                      </View>
                    ) : (
                      <Text style={styles.primaryText}>{copy.save}</Text>
                    )}
                  </Pressable>
                </>
              ) : (
                <>
                  <ReadOnlyField label={copy.fullName} value={name || copy.notProvided} />
                  <ReadOnlyField label={copy.email} value={email || copy.notProvided} />
                  <ReadOnlyField label={copy.phone} value={profile.phone || copy.notProvided} />
                  <ReadOnlyField label={copy.country} value={countryName || copy.notProvided} />
                  <ReadOnlyField label={copy.city} value={cityName || copy.notProvided} />
                  <ReadOnlyField label={copy.bio} value={profile.bio || copy.notProvided} />
                </>
              )}
            </View>

            {isProfessionalAccount ? (
              <>
                {!isBusiness ? (
                  <View style={styles.card}>
                    <Text style={styles.sectionTitle}>{copy.professional}</Text>
                    <ReadOnlyField
                      label={copy.titleField}
                      value={professionalTitle || copy.notProvided}
                    />
                    <ReadOnlyField
                      label={copy.skills}
                      value={
                        services.length
                          ? services.join(', ')
                          : application?.services.length
                            ? application.services.join(', ')
                            : application?.profession || copy.notProvided
                      }
                    />
                    <ReadOnlyField
                      label={copy.experience}
                      value={
                        provider
                          ? copy.years.replace('{count}', String(provider.years_experience))
                          : copy.notProvided
                      }
                    />
                    <ReadOnlyField
                      label={copy.description}
                      value={provider?.description || copy.notProvided}
                    />
                    <Pressable
                      style={styles.secondaryButton}
                      onPress={() =>
                        router.push({
                          pathname: '/provider/profile',
                          params: { language },
                        } as Href)
                      }
                      accessibilityRole="button"
                    >
                      <Text style={styles.secondaryText}>{copy.editProfessional}</Text>
                    </Pressable>
                  </View>
                ) : null}
                {isBusiness ? (
                  <View style={styles.card}>
                    <Text style={styles.sectionTitle}>{copy.business}</Text>
                    <ReadOnlyField
                      label={copy.businessName}
                      value={
                        application?.business_name ||
                        provider?.professional_name ||
                        copy.notProvided
                      }
                    />
                    <ReadOnlyField
                      label={copy.category}
                      value={categoryName || application?.profession || copy.notProvided}
                    />
                    <ReadOnlyField
                      label={copy.description}
                      value={provider?.description || copy.notProvided}
                    />
                    <ReadOnlyField
                      label={copy.location}
                      value={
                        storefront?.business_address ||
                        application?.service_location ||
                        copy.notProvided
                      }
                    />
                    <ReadOnlyField
                      label={copy.contact}
                      value={
                        storefrontContact?.public_phone || application?.phone || copy.notProvided
                      }
                    />
                    {storefrontContact?.public_whatsapp ? (
                      <ReadOnlyField
                        label={copy.whatsapp}
                        value={storefrontContact.public_whatsapp}
                      />
                    ) : null}
                    {businessLogoUrl ? (
                      <Image
                        source={{ uri: businessLogoUrl }}
                        style={styles.businessLogo}
                        accessibilityLabel={copy.businessLogo}
                      />
                    ) : null}
                  </View>
                ) : null}
              </>
            ) : null}

            <Pressable
              style={styles.settingsButton}
              onPress={() =>
                router.push({
                  pathname: isProfessionalAccount ? '/provider/dashboard' : '/customer',
                  params: { language },
                } as Href)
              }
              accessibilityRole="button"
            >
              <Text style={styles.settingsText}>{copy.accountSettings}</Text>
            </Pressable>
            <Pressable
              style={styles.settingsButton}
              onPress={() =>
                router.push({
                  pathname: '/notifications/preferences',
                  params: { language },
                } as Href)
              }
              accessibilityRole="button"
            >
              <Text style={styles.settingsText}>
                {getTranslations(language).notificationPreferences.title}
              </Text>
            </Pressable>
            <Pressable
              style={styles.settingsButton}
              onPress={() => void signOut()}
              disabled={signingOut}
              accessibilityRole="button"
            >
              {signingOut ? (
                <ActivityIndicator color="#16804A" />
              ) : (
                <Text style={styles.signOutText}>{getTranslations(language).account.signOut}</Text>
              )}
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  keyboardType,
  multiline = false,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  keyboardType?: 'default' | 'phone-pad';
  multiline?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={[styles.input, multiline && styles.multiline]}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        autoCapitalize={keyboardType === 'phone-pad' ? 'none' : 'words'}
        maxLength={multiline ? 5000 : 80}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'center'}
        accessibilityLabel={label}
      />
    </View>
  );
}

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.readOnlyField}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F8F5' },
  header: {
    paddingTop: 54,
    paddingHorizontal: 20,
    paddingBottom: 15,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5ECE6',
  },
  back: { color: '#16804A', fontSize: 15, fontWeight: '800' },
  languageOptions: { flexDirection: 'row', gap: 6 },
  languageOption: { borderWidth: 1, borderColor: '#DDE6DE', borderRadius: 16, padding: 6 },
  languageActive: { backgroundColor: '#EAF6EE', borderColor: '#16804A' },
  languageText: { color: '#16804A', fontSize: 11, fontWeight: '800' },
  content: { padding: 20, paddingBottom: 50 },
  brand: { color: '#16804A', fontSize: 12, fontWeight: '900', letterSpacing: 1.4 },
  pageTitle: { color: '#15251A', fontSize: 27, fontWeight: '900', marginTop: 8, marginBottom: 18 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 14 },
  heroAvatar: { position: 'relative' },
  photoBusyOverlay: {
    ...StyleSheet.absoluteFill,
    width: 88,
    height: 88,
    borderRadius: 44,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#15251A99',
  },
  heroCopy: { flex: 1 },
  name: { color: '#15251A', fontSize: 22, fontWeight: '900' },
  meta: { color: '#536358', marginTop: 4, fontWeight: '700' },
  location: { color: '#68766B', marginTop: 4, fontSize: 13 },
  verified: { color: '#16804A', fontSize: 12, fontWeight: '900', marginTop: 6 },
  photoActions: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#E2EAE3',
    padding: 16,
    marginTop: 12,
  },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sectionTitle: { color: '#15251A', fontSize: 17, fontWeight: '900', marginBottom: 10 },
  editAction: { color: '#16804A', fontWeight: '800', padding: 6 },
  field: { marginTop: 10 },
  fieldLabel: { color: '#66736A', fontSize: 11, fontWeight: '800', marginBottom: 4 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 9,
    paddingHorizontal: 11,
    color: '#15251A',
    backgroundColor: '#FFFFFF',
  },
  multiline: { minHeight: 94, paddingTop: 10 },
  readOnlyField: { marginTop: 8 },
  value: { color: '#26372B', fontSize: 14, lineHeight: 21 },
  primaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 16,
    marginTop: 12,
    borderRadius: 10,
    backgroundColor: '#16804A',
  },
  primaryText: { color: '#FFFFFF', fontWeight: '900' },
  secondaryButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#16804A',
    borderRadius: 10,
  },
  secondaryText: { color: '#16804A', fontWeight: '800' },
  removePhotoButton: { alignSelf: 'flex-start', paddingVertical: 8, marginBottom: 10 },
  removePhotoText: { color: '#A23333', fontWeight: '800' },
  previewCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2EAE3',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  preview: {
    width: 128,
    height: 128,
    alignSelf: 'center',
    borderRadius: 64,
    backgroundColor: '#E8F0EB',
  },
  helper: { color: '#68766B', fontSize: 12, textAlign: 'center', marginTop: 8 },
  locationLoading: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  disabled: { opacity: 0.6 },
  error: {
    color: '#8E2525',
    backgroundColor: '#FCECEC',
    borderRadius: 9,
    padding: 11,
    marginBottom: 8,
  },
  success: {
    color: '#16623C',
    backgroundColor: '#E8F6EC',
    borderRadius: 9,
    padding: 11,
    marginBottom: 8,
  },
  businessLogo: {
    width: 76,
    height: 76,
    borderRadius: 14,
    marginTop: 10,
    backgroundColor: '#E8F0EB',
  },
  settingsButton: { padding: 14, marginTop: 15, alignItems: 'center' },
  settingsText: { color: '#16804A', fontWeight: '800' },
  signOutText: { color: '#A23333', fontWeight: '800' },
  center: { paddingVertical: 60, alignItems: 'center', gap: 10 },
  muted: { color: '#68766B' },
  body: { color: '#536358', lineHeight: 21 },
  retry: { color: '#16804A', fontWeight: '800' },
});

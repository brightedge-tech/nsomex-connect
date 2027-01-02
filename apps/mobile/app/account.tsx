import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import type { Session } from '@supabase/supabase-js';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { supabase } from '../lib/supabase';
import LocationMapPicker, { type ConfirmedLocation } from '../components/LocationMapPicker';
import { unregisterCurrentAndroidPushDevice } from '../lib/pushNotifications';
import {
  listManagedProviderProfiles,
  providerDashboardPath,
  setActiveProviderProfileId,
} from '../lib/providerProfiles';
import { sanitizeReturnTo, validatePasswordStrength } from '../lib/auth';
import {
  getTranslations,
  resolveLanguage,
  type AuthMode,
  type Language,
  type OnboardingRole,
} from '../lib/translations';

type ReferenceOption = { id: string; name: string; iso_alpha_2?: string };

function normalizeLocationName(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLocaleLowerCase();
}
type PickerProps = {
  label: string;
  placeholder: string;
  value: string;
  options: ReferenceOption[];
  disabled?: boolean;
  loading?: boolean;
  onSelect: (option: ReferenceOption) => void;
};

function ReferencePicker({
  label,
  placeholder,
  value,
  options,
  disabled = false,
  loading = false,
  onSelect,
}: PickerProps) {
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState('');
  const filtered = options.filter((option) =>
    option.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );

  return (
    <>
      <Text style={styles.fieldLabel}>{label}</Text>
      <Pressable
        style={[styles.input, styles.picker, disabled && styles.disabled]}
        onPress={() => {
          setQuery('');
          setVisible(true);
        }}
        disabled={disabled || loading}
        accessibilityRole="button"
        accessibilityLabel={label}
      >
        <Text style={value ? styles.pickerValue : styles.pickerPlaceholder}>
          {loading ? 'Loading…' : value || placeholder}
        </Text>
        <Text style={styles.chevron}>⌄</Text>
      </Pressable>
      <Modal
        visible={visible}
        animationType="slide"
        transparent
        onRequestClose={() => setVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{label}</Text>
              <Pressable onPress={() => setVisible(false)} accessibilityRole="button">
                <Text style={styles.modalClose}>Close</Text>
              </Pressable>
            </View>
            <TextInput
              style={styles.input}
              placeholder={`Search ${label.toLocaleLowerCase()}`}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
            {loading ? (
              <ActivityIndicator color="#16804A" style={styles.modalLoader} />
            ) : (
              <FlatList
                data={filtered}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={
                  <Text style={styles.emptyOptions}>No matching locations found.</Text>
                }
                renderItem={({ item }) => (
                  <Pressable
                    style={styles.optionRow}
                    onPress={() => {
                      onSelect(item);
                      setVisible(false);
                    }}
                  >
                    <Text style={styles.optionText}>{item.name}</Text>
                    {item.name === value ? <Text style={styles.selectedMark}>✓</Text> : null}
                  </Pressable>
                )}
              />
            )}
          </View>
        </View>
      </Modal>
    </>
  );
}

async function clearUnverifiedSession() {
  try {
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) console.error('Unable to clear an unverified session', error);
  } catch (error) {
    console.error('Unable to clear an unverified session', error);
  }
}

export default function AccountScreen() {
  const params = useLocalSearchParams<{
    role?: string;
    mode?: string;
    continue?: string;
    language?: string;
    returnTo?: string | string[];
  }>();
  const role: OnboardingRole = params.role === 'provider' ? 'provider' : 'customer';
  const [language, setLanguage] = useState<Language>(resolveLanguage(params.language));
  const copy = getTranslations(language);
  const [mode, setMode] = useState<AuthMode>(params.mode === 'login' ? 'login' : 'signup');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const [providerType, setProviderType] = useState<
    'individual' | 'restaurant' | 'business' | 'transportation'
  >('individual');
  const [countries, setCountries] = useState<ReferenceOption[]>([]);
  const [regions, setRegions] = useState<ReferenceOption[]>([]);
  const [cities, setCities] = useState<ReferenceOption[]>([]);
  const [country, setCountry] = useState<ReferenceOption | null>(null);
  const [region, setRegion] = useState<ReferenceOption | null>(null);
  const [city, setCity] = useState<ReferenceOption | null>(null);
  const [neighborhood, setNeighborhood] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [referenceLoading, setReferenceLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const autoContinueStarted = useRef(false);

  const continueToCustomerDestination = useCallback(() => {
    const returnTo = sanitizeReturnTo(params.returnTo);
    if (returnTo) router.replace(returnTo as Href);
    else router.replace('/customer' as Href);
  }, [params.returnTo]);

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          Alert.alert(copy.account.errorTitle, copy.account.accountError);
          return;
        }
        if (data.session && !data.session.user.email_confirmed_at) {
          setSession(null);
          void clearUnverifiedSession();
          return;
        }
        setSession(data.session);
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error('Unable to restore the authentication session', error);
        Alert.alert(copy.account.errorTitle, copy.account.accountError);
      });
    const { data } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (newSession && !newSession.user.email_confirmed_at) {
        setSession(null);
        setTimeout(() => void clearUnverifiedSession(), 0);
        return;
      }
      setSession(newSession);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [copy.account.accountError, copy.account.errorTitle]);

  useEffect(() => {
    if (mode !== 'signup') return;
    let active = true;
    const loadCountries = async () => {
      setReferenceLoading(true);
      try {
        const { data, error } = await supabase
          .from('countries')
          .select('id, name, iso_alpha_2')
          .eq('is_active', true)
          .order('name');
        if (error) throw error;
        if (active) setCountries((data ?? []) as ReferenceOption[]);
      } catch (error) {
        if (active) {
          console.error('Unable to load country reference data', error);
          Alert.alert(
            copy.account.errorTitle,
            'Location options could not be loaded. Please try again.',
          );
        }
      } finally {
        if (active) setReferenceLoading(false);
      }
    };
    void loadCountries();
    return () => {
      active = false;
    };
  }, [copy.account.errorTitle, mode]);

  useEffect(() => {
    if (!country) return;
    let active = true;
    const loadRegions = async () => {
      setReferenceLoading(true);
      try {
        const { data, error } = await supabase
          .from('regions')
          .select('id, name')
          .eq('country_id', country.id)
          .eq('is_active', true)
          .order('name');
        if (error) throw error;
        if (active) setRegions((data ?? []) as ReferenceOption[]);
      } catch (error) {
        if (active) console.error('Unable to load regions', error);
      } finally {
        if (active) setReferenceLoading(false);
      }
    };
    void loadRegions();
    return () => {
      active = false;
    };
  }, [country]);

  useEffect(() => {
    if (!country || !region) return;
    let active = true;
    const loadCities = async () => {
      setReferenceLoading(true);
      try {
        const { data, error } = await supabase
          .from('cities')
          .select('id, name')
          .eq('country_id', country.id)
          .eq('region_id', region.id)
          .eq('is_active', true)
          .order('name');
        if (error) throw error;
        if (active) setCities((data ?? []) as ReferenceOption[]);
      } catch (error) {
        if (active) console.error('Unable to load cities', error);
      } finally {
        if (active) setReferenceLoading(false);
      }
    };
    void loadCities();
    return () => {
      active = false;
    };
  }, [country, region]);

  const continueToRoleHome = useCallback(
    async (userId: string) => {
      setLoading(true);
      try {
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('id, role')
          .eq('user_id', userId)
          .maybeSingle();
        if (profileError) throw profileError;
        if (profile?.role === 'admin') {
          router.replace('/admin' as Href);
          return;
        }
        const returnTo = sanitizeReturnTo(params.returnTo);
        if (returnTo) {
          router.replace(returnTo as Href);
          return;
        }
        if (profile?.role !== 'provider' && role === 'customer') {
          continueToCustomerDestination();
          return;
        }
        const { data: application, error } = await supabase
          .from('provider_applications')
          .select('id, verification_status')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        const providers = await listManagedProviderProfiles();
        const configuredApplication = providers.find(
          (provider) => provider.application_id === application?.id,
        );
        if (configuredApplication) {
          await setActiveProviderProfileId(configuredApplication.provider_id);
          router.replace({
            pathname: providerDashboardPath(configuredApplication.provider_type),
            params: { providerId: configuredApplication.provider_id },
          } as Href);
          return;
        }
        if (application) {
          router.replace({
            pathname: '/provider/verification/[id]',
            params: { id: application.id },
          } as unknown as Href);
        } else if (providers.length) {
          await setActiveProviderProfileId(providers[0].provider_id);
          router.replace({
            pathname: providerDashboardPath(providers[0].provider_type),
            params: { providerId: providers[0].provider_id },
          } as Href);
        } else {
          router.replace('/provider/register');
        }
      } catch {
        Alert.alert(copy.account.errorTitle, copy.account.applicationLookupError);
      } finally {
        setLoading(false);
      }
    },
    [
      copy.account.applicationLookupError,
      copy.account.errorTitle,
      continueToCustomerDestination,
      params.returnTo,
      role,
    ],
  );

  useEffect(() => {
    if (params.continue !== 'true' || !session || loading || autoContinueStarted.current) return;
    autoContinueStarted.current = true;
    void continueToRoleHome(session.user.id);
  }, [continueToRoleHome, loading, params.continue, session]);

  async function handleLocationConfirmed(location: ConfirmedLocation) {
    setLatitude(location.latitude);
    setLongitude(location.longitude);
    const address = location.address;
    if (!address) return;
    if (address.neighborhood) setNeighborhood(address.neighborhood);

    const countryMatch = countries.find(
      (item) =>
        (address.countryCode &&
          item.iso_alpha_2?.toUpperCase() === address.countryCode.toUpperCase()) ||
        (address.country &&
          normalizeLocationName(item.name) === normalizeLocationName(address.country)),
    );
    if (!countryMatch) {
      Alert.alert(
        copy.account.errorTitle,
        'Your coordinates were captured, but the country could not be matched. Please select your country manually.',
      );
      return;
    }

    setCountry(countryMatch);
    setRegions([]);
    setRegion(null);
    setCities([]);
    setCity(null);
    const { data: regionOptions, error: regionError } = await supabase
      .from('regions')
      .select('id, name')
      .eq('country_id', countryMatch.id)
      .eq('is_active', true)
      .order('name');
    if (regionError) throw regionError;
    const availableRegions = (regionOptions ?? []) as ReferenceOption[];
    setRegions(availableRegions);
    const regionMatch = availableRegions.find(
      (item) => normalizeLocationName(item.name) === normalizeLocationName(address.region),
    );
    if (!regionMatch) {
      Alert.alert(
        copy.account.errorTitle,
        'Your country was identified. Please choose the region and city from the lists.',
      );
      return;
    }

    setRegion(regionMatch);
    const { data: cityOptions, error: cityError } = await supabase
      .from('cities')
      .select('id, name')
      .eq('country_id', countryMatch.id)
      .eq('region_id', regionMatch.id)
      .eq('is_active', true)
      .order('name');
    if (cityError) throw cityError;
    const availableCities = (cityOptions ?? []) as ReferenceOption[];
    setCities(availableCities);
    const cityMatch = availableCities.find(
      (item) => normalizeLocationName(item.name) === normalizeLocationName(address.city),
    );
    if (cityMatch) setCity(cityMatch);
    else
      Alert.alert(
        copy.account.errorTitle,
        'Your country and region were identified. Please choose your city from the list.',
      );
  }

  function validBirthDate() {
    const d = Number(day),
      m = Number(month),
      y = Number(year);
    if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^\d{4}$/.test(year)) return null;
    const date = new Date(Date.UTC(y, m - 1, d));
    const today = new Date();
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
      return null;
    if (date >= new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())))
      return null;
    const age =
      today.getFullYear() -
      y -
      (today.getMonth() < m - 1 || (today.getMonth() === m - 1 && today.getDate() < d) ? 1 : 0);
    return age >= 18
      ? `${y.toString().padStart(4, '0')}-${m.toString().padStart(2, '0')}-${d.toString().padStart(2, '0')}`
      : null;
  }

  async function handleSubmit() {
    const cleanEmail = email.trim().toLowerCase();
    if (mode === 'signup') {
      if (firstName.trim().length < 1 || lastName.trim().length < 1) {
        Alert.alert(copy.account.errorTitle, 'Enter both your first name and last name.');
        return;
      }
      if (!country || !region || !city) {
        Alert.alert(
          copy.account.errorTitle,
          'Select your country, region and city to help customers find nearby services.',
        );
        return;
      }
      if (!validBirthDate()) {
        Alert.alert(
          copy.account.errorTitle,
          'Enter a valid date of birth. You must be at least 18 years old.',
        );
        return;
      }
      const parsedPhone = parsePhoneNumberFromString(phone.trim(), country.iso_alpha_2 as never);
      if (!parsedPhone?.isValid()) {
        Alert.alert(
          copy.account.errorTitle,
          'Enter a valid phone number for the selected country.',
        );
        return;
      }
      if (password !== confirmPassword) {
        Alert.alert(copy.account.errorTitle, 'Your passwords do not match.');
        return;
      }
    }
    if (cleanEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      Alert.alert(copy.account.errorTitle, copy.account.invalidEmail);
      return;
    }
    if (!password) {
      Alert.alert(copy.account.errorTitle, copy.account.missingInfo);
      return;
    }
    if (mode === 'signup') {
      const passwordCheck = validatePasswordStrength(password);
      if (!passwordCheck.valid) {
        Alert.alert(copy.account.errorTitle, passwordCheck.error ?? copy.account.passwordShort);
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === 'signup') {
        const cleanFirst = firstName.trim().replace(/\s+/g, ' ');
        const cleanLast = lastName.trim().replace(/\s+/g, ' ');
        const normalizedPhone = parsePhoneNumberFromString(
          phone.trim(),
          country!.iso_alpha_2 as never,
        )!.number;
        const birthDate = validBirthDate()!;
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              first_name: cleanFirst,
              last_name: cleanLast,
              full_name: `${cleanFirst} ${cleanLast}`,
              phone: normalizedPhone,
              date_of_birth: birthDate,
              country_id: country!.id,
              region_id: region!.id,
              city_id: city!.id,
              neighborhood_name: neighborhood.trim() || null,
              latitude,
              longitude,
              provider_type: role === 'provider' ? providerType : null,
            },
          },
        });
        if (error) throw error;
        if (data.session) {
          setSession(data.session);
          Alert.alert(copy.account.createTitle, copy.account.accountCreated);
        } else {
          Alert.alert(copy.account.checkEmail, copy.account.confirmEmail);
          setMode('login');
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (error) throw error;
        if (!data.session?.user.email_confirmed_at) {
          await clearUnverifiedSession();
          throw new Error('Email address is not confirmed');
        }
        setSession(data.session);
      }
    } catch (error) {
      console.error('Unable to authenticate with email and password', error);
      const message = error instanceof Error ? error.message : '';
      Alert.alert(
        copy.account.errorTitle,
        /already registered|already exists|user already/i.test(message)
          ? 'An account already exists with this email. Sign in or use password recovery.'
          : /password/i.test(message)
            ? message
            : copy.account.accountError,
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword() {
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      Alert.alert(copy.account.errorTitle, copy.account.invalidEmail);
      return;
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: 'nsomex-connect://reset-password',
      });
      if (error) throw error;
      Alert.alert(
        language === 'fr' ? 'Vérifiez votre e-mail' : 'Check your email',
        language === 'fr'
          ? 'Si un compte correspond à cette adresse, un lien de réinitialisation a été envoyé. Ouvrez-le sur votre téléphone avec NSOMEX Connect installé.'
          : 'If an account exists for this address, a password-reset link has been sent. Open it on this phone with NSOMEX Connect installed.',
      );
    } catch (error) {
      console.error('Unable to request password recovery', error);
      Alert.alert(
        copy.account.errorTitle,
        error instanceof Error ? error.message : copy.account.accountError,
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    setLoading(true);
    let pushUnregisterFailed = false;
    try {
      try {
        await unregisterCurrentAndroidPushDevice();
      } catch (error) {
        pushUnregisterFailed = true;
        console.error('Unable to unregister Android push device during sign-out', error);
      }
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setSession(null);
      router.replace({ pathname: '/account', params: { role, mode: 'login', language } } as Href);
      Alert.alert(
        copy.account.signOut,
        pushUnregisterFailed ? copy.account.signOutDeviceError : copy.account.signedOut,
      );
    } catch {
      Alert.alert(copy.account.signOutErrorTitle, copy.account.signOutError);
    } finally {
      setLoading(false);
    }
  }

  const isSignup = mode === 'signup';
  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Stack.Screen options={{ title: copy.account[role] }} />
        <View style={styles.topRow}>
          <Pressable onPress={() => router.back()} accessibilityRole="button">
            <Text style={styles.back}>‹ {copy.back}</Text>
          </Pressable>
          <View style={styles.languageOptions}>
            {(['en', 'fr'] as const).map((option) => (
              <Pressable
                key={option}
                style={[styles.languageOption, language === option && styles.languageOptionActive]}
                onPress={() => setLanguage(option)}
                accessibilityRole="button"
                accessibilityState={{ selected: language === option }}
              >
                <Text
                  style={[
                    styles.languageOptionText,
                    language === option && styles.languageOptionTextActive,
                  ]}
                >
                  {option === 'en' ? copy.english : copy.french}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        <Text style={styles.brand}>{copy.brand}</Text>
        {session ? (
          <View style={styles.card}>
            <Text style={styles.title}>{copy.account.signedInTitle}</Text>
            <Text style={styles.subtitle}>{copy.account[role]}</Text>
            <Text style={styles.email}>
              {session.user.phone || session.user.email || copy.account.phone}
            </Text>
            <Pressable
              style={styles.primaryButton}
              onPress={() => void continueToRoleHome(session.user.id)}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryButtonText}>{copy.account.continue}</Text>
              )}
            </Pressable>
            <Pressable
              style={styles.secondaryButton}
              onPress={() => void handleLogout()}
              disabled={loading}
            >
              <Text style={styles.secondaryButtonText}>{copy.account.signOut}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.card}>
            <View style={styles.rolePill}>
              <Text style={styles.rolePillText}>{copy.account[role]}</Text>
            </View>
            <Text style={styles.title}>
              {isSignup ? copy.account.createTitle : copy.account.loginTitle}
            </Text>
            <Text style={styles.subtitle}>
              {(isSignup ? copy.account.createSubtitle : copy.account.loginSubtitle).replace(
                '{role}',
                copy.account[role],
              )}
            </Text>

            {isSignup ? (
              <>
                {role === 'provider' && (
                  <>
                    <Text style={styles.sectionTitle}>What type of provider are you?</Text>
                    <View style={styles.typeRow}>
                      {(['individual', 'business', 'restaurant', 'transportation'] as const).map(
                        (type) => (
                          <Pressable
                            key={type}
                            style={[styles.typeCard, providerType === type && styles.typeCardActive]}
                            onPress={() => setProviderType(type)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: providerType === type }}
                          >
                            <Text
                              style={[
                                styles.typeTitle,
                                providerType === type && styles.typeTitleActive,
                              ]}
                            >
                              {type === 'individual'
                                ? 'Individual professional'
                                : type === 'restaurant'
                                  ? 'Restaurant'
                                  : type === 'transportation'
                                    ? 'Transport provider'
                                    : 'Business'}
                            </Text>
                            <Text style={styles.typeDescription}>
                              {type === 'individual'
                                ? 'Independent tradespeople and skilled professionals'
                                : type === 'restaurant'
                                  ? 'Restaurant, café or food service'
                                  : type === 'transportation'
                                    ? 'Taxi, delivery, cargo and logistics services'
                                    : 'Company, shop or professional business'}
                            </Text>
                          </Pressable>
                        ),
                      )}
                    </View>
                  </>
                )}
                <Text style={styles.sectionTitle}>Personal information</Text>
                <View style={styles.nameRow}>
                  <View style={styles.nameColumn}>
                    <Text style={styles.fieldLabel}>First name</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="First name"
                      value={firstName}
                      onChangeText={setFirstName}
                      autoCapitalize="words"
                      autoComplete="given-name"
                      maxLength={80}
                    />
                  </View>
                  <View style={styles.nameColumn}>
                    <Text style={styles.fieldLabel}>Last name</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Last name"
                      value={lastName}
                      onChangeText={setLastName}
                      autoCapitalize="words"
                      autoComplete="family-name"
                      maxLength={80}
                    />
                  </View>
                </View>
                <Text style={styles.fieldLabel}>Email address</Text>
                <TextInput
                  style={styles.input}
                  placeholder={copy.account.email}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  maxLength={320}
                />
                <Text style={styles.fieldLabel}>Mobile number</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Phone number with country code"
                  value={phone}
                  onChangeText={setPhone}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  maxLength={25}
                />
                <Text style={styles.fieldLabel}>Date of birth</Text>
                <View style={styles.dateRow}>
                  <TextInput
                    style={[styles.input, styles.dateInput]}
                    placeholder="DD"
                    value={day}
                    onChangeText={setDay}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                  <TextInput
                    style={[styles.input, styles.dateInput]}
                    placeholder="MM"
                    value={month}
                    onChangeText={setMonth}
                    keyboardType="number-pad"
                    maxLength={2}
                  />
                  <TextInput
                    style={[styles.input, styles.yearInput]}
                    placeholder="YYYY"
                    value={year}
                    onChangeText={setYear}
                    keyboardType="number-pad"
                    maxLength={4}
                  />
                </View>
                <Text style={styles.sectionTitle}>
                  {language === 'fr' ? 'Votre localisation' : 'Your location'}
                </Text>
                <Text style={styles.helper}>
                  {language === 'fr'
                    ? 'Utilisez le GPS ou déplacez le repère pour définir votre position. Vous pouvez aussi choisir les zones manuellement.'
                    : 'Use GPS or move the map pin to set your location. You can also choose the areas manually below.'}
                </Text>
                <LocationMapPicker
                  language={language}
                  onLocationConfirmed={handleLocationConfirmed}
                />
                <ReferencePicker
                  label={language === 'fr' ? 'Pays' : 'Country'}
                  placeholder={language === 'fr' ? 'Choisir le pays' : 'Choose country'}
                  value={country?.name ?? ''}
                  options={countries}
                  loading={referenceLoading && !countries.length}
                  onSelect={(item) => {
                    setCountry(item);
                    setRegions([]);
                    setRegion(null);
                    setCities([]);
                    setCity(null);
                  }}
                />
                <ReferencePicker
                  label={language === 'fr' ? 'Région / État' : 'Region / State'}
                  placeholder={language === 'fr' ? 'Choisir la région' : 'Choose region'}
                  value={region?.name ?? ''}
                  options={regions}
                  disabled={!country}
                  loading={referenceLoading && !!country && !regions.length}
                  onSelect={(item) => {
                    setRegion(item);
                    setCities([]);
                    setCity(null);
                  }}
                />
                <ReferencePicker
                  label={language === 'fr' ? 'Ville' : 'City / Town'}
                  placeholder={language === 'fr' ? 'Choisir la ville' : 'Choose city'}
                  value={city?.name ?? ''}
                  options={cities}
                  disabled={!region}
                  loading={referenceLoading && !!region && !cities.length}
                  onSelect={setCity}
                />
                <Text style={styles.fieldLabel}>
                  {language === 'fr' ? 'Quartier' : 'Quarter / Neighbourhood'}
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder={
                    language === 'fr'
                      ? 'Saisissez votre quartier'
                      : 'Enter your quarter or neighbourhood'
                  }
                  value={neighborhood}
                  onChangeText={setNeighborhood}
                  autoCapitalize="words"
                  maxLength={120}
                />
                <Text style={styles.sectionTitle}>Secure your account</Text>
                <Text style={styles.fieldLabel}>Password</Text>
                <TextInput
                  style={styles.input}
                  placeholder={copy.account.password}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!passwordVisible}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                />
                <Pressable onPress={() => setPasswordVisible(value => !value)} accessibilityRole="button">
                  <Text style={styles.helper}>{passwordVisible ? 'Hide password' : 'Show password'}</Text>
                </Pressable>
                <Text style={styles.fieldLabel}>Confirm password</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Enter your password again"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry={!confirmPasswordVisible}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="new-password"
                  textContentType="newPassword"
                />
                <Pressable onPress={() => setConfirmPasswordVisible(value => !value)} accessibilityRole="button">
                  <Text style={styles.helper}>{confirmPasswordVisible ? 'Hide password' : 'Show password'}</Text>
                </Pressable>
                <Text style={styles.helper}>
                  By creating an account, you confirm that you are at least 18 years old.
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.fieldLabel}>Email address</Text>
                <TextInput
                  style={styles.input}
                  placeholder={copy.account.email}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  maxLength={320}
                />
                <Text style={styles.fieldLabel}>Password</Text>
                <TextInput
                  style={styles.input}
                  placeholder={copy.account.password}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="current-password"
                  textContentType="password"
                />
                <Pressable
                  style={styles.switchButton}
                  onPress={() => void handleForgotPassword()}
                  disabled={loading}
                  accessibilityRole="button"
                >
                  <Text style={styles.switchText}>
                    {language === 'fr' ? 'Mot de passe oublié ?' : 'Forgot password?'}
                  </Text>
                </Pressable>
              </>
            )}
            <Pressable
              style={[styles.primaryButton, loading && styles.disabled]}
              onPress={() => void handleSubmit()}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  {isSignup ? copy.account.createAccount : copy.account.signIn}
                </Text>
              )}
            </Pressable>
            <Pressable
              style={styles.switchButton}
              onPress={() => setMode(isSignup ? 'login' : 'signup')}
              disabled={loading}
            >
              <Text style={styles.switchText}>
                {isSignup ? copy.account.alreadyHaveAccount : copy.account.needAccount}
              </Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F8F5' },
  content: { flexGrow: 1, padding: 22, paddingTop: 28, paddingBottom: 40 },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 34,
  },
  back: { color: '#16804A', fontSize: 15, fontWeight: '700' },
  languageOptions: { flexDirection: 'row', gap: 5 },
  languageOption: {
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 16,
    paddingVertical: 5,
    paddingHorizontal: 10,
    backgroundColor: '#FFFFFF',
  },
  languageOptionActive: { backgroundColor: '#EAF6EE', borderColor: '#16804A' },
  languageOptionText: { color: '#66736A', fontSize: 12, fontWeight: '700' },
  languageOptionTextActive: { color: '#16804A' },
  brand: {
    color: '#16804A',
    fontSize: 19,
    fontWeight: '900',
    letterSpacing: 1.3,
    marginBottom: 26,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 22,
    borderWidth: 1,
    borderColor: '#E2EAE3',
  },
  rolePill: {
    alignSelf: 'flex-start',
    backgroundColor: '#EAF6EE',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 20,
    marginBottom: 13,
  },
  rolePillText: { color: '#16804A', fontSize: 12, fontWeight: '800' },
  title: { color: '#15251A', fontSize: 24, fontWeight: '900' },
  subtitle: { color: '#66736A', fontSize: 14, lineHeight: 21, marginTop: 8 },
  sectionTitle: {
    color: '#15251A',
    fontSize: 16,
    fontWeight: '900',
    marginTop: 24,
    marginBottom: 10,
  },
  fieldLabel: { color: '#263B2D', fontSize: 13, fontWeight: '700', marginTop: 15, marginBottom: 7 },
  input: {
    backgroundColor: '#F8FAF8',
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 11,
    paddingHorizontal: 14,
    minHeight: 51,
    marginTop: 5,
    color: '#15251A',
    justifyContent: 'center',
  },
  nameRow: { flexDirection: 'row', gap: 10 },
  nameColumn: { flex: 1, minWidth: 0 },
  dateRow: { flexDirection: 'row', gap: 10 },
  dateInput: { flex: 1, textAlign: 'center' },
  yearInput: { flex: 1.5, textAlign: 'center' },
  helper: { color: '#718078', fontSize: 12, lineHeight: 18, marginTop: 9 },
  picker: { flexDirection: 'row', alignItems: 'center', marginTop: 0 },
  pickerValue: { flex: 1, color: '#15251A', fontSize: 14 },
  pickerPlaceholder: { flex: 1, color: '#89958B', fontSize: 14 },
  chevron: { color: '#16804A', fontSize: 20, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  typeCard: {
    width: '48%',
    flexBasis: '48%',
    flexGrow: 0,
    flexShrink: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 12,
    padding: 12,
    backgroundColor: '#F8FAF8',
  },
  typeCardActive: { borderColor: '#16804A', backgroundColor: '#EAF6EE' },
  typeTitle: { color: '#263B2D', fontSize: 14, fontWeight: '900' },
  typeTitleActive: { color: '#16804A' },
  typeDescription: { color: '#66736A', fontSize: 11, lineHeight: 16, marginTop: 5 },
  primaryButton: {
    backgroundColor: '#16804A',
    borderRadius: 11,
    minHeight: 51,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  secondaryButton: {
    borderColor: '#16804A',
    borderWidth: 1,
    borderRadius: 11,
    minHeight: 49,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  secondaryButtonText: { color: '#16804A', fontSize: 14, fontWeight: '800' },
  switchButton: { alignItems: 'center', marginTop: 20 },
  switchText: { color: '#16804A', fontSize: 13, fontWeight: '700' },
  email: { color: '#526258', fontSize: 14, marginTop: 18 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(10,20,12,0.45)' },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    maxHeight: '82%',
    minHeight: '55%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { color: '#15251A', fontSize: 18, fontWeight: '900' },
  modalClose: { color: '#16804A', fontSize: 14, fontWeight: '800' },
  modalLoader: { marginTop: 30 },
  optionRow: {
    minHeight: 50,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF2EE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  optionText: { color: '#263B2D', fontSize: 15 },
  selectedMark: { color: '#16804A', fontWeight: '900' },
  emptyOptions: { color: '#718078', paddingVertical: 24, textAlign: 'center' },
});

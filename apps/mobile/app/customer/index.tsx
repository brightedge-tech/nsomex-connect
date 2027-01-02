import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { supabase } from '../../lib/supabase';
import { getTranslations, resolveLanguage, type Language } from '../../lib/translations';

type Inquiry = {
  id: string;
  provider_id: string;
  conversation_id: string;
  inquiry_type: 'product' | 'restaurant' | 'transport';
  transport_kind: 'ride' | 'delivery' | 'cargo' | 'logistics' | null;
  product_id: string | null;
  menu_item_id: string | null;
  pickup_location: string | null;
  destination_location: string | null;
  created_at: string;
  provider_name: string;
  listing_name: string | null;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function CustomerDashboardScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ language?: string | string[] }>();
  const [language, setLanguage] = useState<Language>(resolveLanguage(firstParam(params.language)));
  const copy = getTranslations(language).customerDashboard;
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [transportCount, setTransportCount] = useState(0);
  const [serviceRequestCount, setServiceRequestCount] = useState(0);
  const [email, setEmail] = useState('');
  const [profileId, setProfileId] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) {
        setSignedIn(false);
        setInquiries([]);
        return;
      }
      setSignedIn(true);
      setEmail(auth.user.email ?? auth.user.phone ?? '');
      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, first_name, last_name, phone')
        .eq('user_id', auth.user.id)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile) throw new Error(copy.loadError);
      setProfileId(profile.id);
      setFirstName(profile.first_name ?? '');
      setLastName(profile.last_name ?? '');
      setPhone(profile.phone ?? '');

      const [inquiryResult, requestResult, transportResult] = await Promise.all([
        supabase
          .from('marketplace_inquiries')
          .select(
            'id, provider_id, conversation_id, inquiry_type, transport_kind, product_id, menu_item_id, pickup_location, destination_location, created_at',
          )
          .eq('customer_id', profile.id)
          .order('created_at', { ascending: false })
          .limit(12),
        supabase
          .from('service_requests')
          .select('id', { count: 'exact', head: true })
          .eq('customer_id', profile.id),
        supabase
          .from('marketplace_inquiries')
          .select('id', { count: 'exact', head: true })
          .eq('customer_id', profile.id)
          .eq('inquiry_type', 'transport'),
      ]);
      if (inquiryResult.error) throw inquiryResult.error;
      if (requestResult.error) throw requestResult.error;
      if (transportResult.error) throw transportResult.error;
      const rows = inquiryResult.data ?? [];
      setServiceRequestCount(requestResult.count ?? 0);
      setTransportCount(transportResult.count ?? 0);
      const providerIds = [...new Set(rows.map((item) => item.provider_id))];
      const productIds = rows.flatMap((item) => (item.product_id ? [item.product_id] : []));
      const menuIds = rows.flatMap((item) => (item.menu_item_id ? [item.menu_item_id] : []));
      const [providers, products, menuItems] = await Promise.all([
        providerIds.length
          ? supabase
              .from('provider_directory')
              .select('provider_id, professional_name')
              .in('provider_id', providerIds)
          : Promise.resolve({ data: [], error: null }),
        productIds.length
          ? supabase.from('provider_products').select('id, name').in('id', productIds)
          : Promise.resolve({ data: [], error: null }),
        menuIds.length
          ? supabase.from('restaurant_menu_items').select('id, name').in('id', menuIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (providers.error) throw providers.error;
      if (products.error) throw products.error;
      if (menuItems.error) throw menuItems.error;
      const providerNames = new Map(
        (providers.data ?? []).map((provider) => [
          provider.provider_id,
          provider.professional_name,
        ]),
      );
      const listingNames = new Map<string, string>([
        ...(products.data ?? []).map((item) => [item.id, item.name] as [string, string]),
        ...(menuItems.data ?? []).map((item) => [item.id, item.name] as [string, string]),
      ]);
      setInquiries(
        rows.map((item) => ({
          ...item,
          provider_name: providerNames.get(item.provider_id) ?? '',
          listing_name: item.product_id
            ? (listingNames.get(item.product_id) ?? null)
            : item.menu_item_id
              ? (listingNames.get(item.menu_item_id) ?? null)
              : null,
        })),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
    }, [loadDashboard]),
  );

  function open(pathname: string) {
    router.push({ pathname, params: { language } } as unknown as Href);
  }

  async function saveProfile() {
    setError('');
    setProfileSaved(false);
    const parsedPhone = parsePhoneNumberFromString(phone.trim());
    if (
      !firstName.trim() ||
      !lastName.trim() ||
      !parsedPhone?.isValid() ||
      !profileId ||
      savingProfile
    ) {
      setError(copy.invalidProfile);
      return;
    }

    setSavingProfile(true);
    try {
      const { error: saveError } = await supabase
        .from('profiles')
        .update({
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          display_name: `${firstName.trim()} ${lastName.trim()}`,
          phone: parsedPhone.number,
        })
        .eq('id', profileId);
      if (saveError) throw saveError;
      setPhone(parsedPhone.number);
      setEditingProfile(false);
      setProfileSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setSavingProfile(false);
    }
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
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.subtitle}>{copy.subtitle}</Text>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#119B89" />
          </View>
        ) : !signedIn ? (
          <View style={styles.card}>
            <Text style={styles.body}>{copy.signIn}</Text>
            <Pressable
              style={styles.primaryButton}
              onPress={() =>
                router.push({
                  pathname: '/account',
                  params: { role: 'customer', mode: 'login', language, returnTo: '/customer' },
                } as unknown as Href)
              }
            >
              <Text style={styles.primaryText}>{getTranslations(language).account.signIn}</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.accountLabel}>{copy.profile}</Text>
              <Text style={styles.accountValue}>{email}</Text>
              {editingProfile ? (
                <>
                  <Text style={styles.fieldLabel}>{copy.firstName}</Text>
                  <TextInput
                    style={styles.input}
                    value={firstName}
                    onChangeText={setFirstName}
                    maxLength={80}
                    autoCapitalize="words"
                  />
                  <Text style={styles.fieldLabel}>{copy.lastName}</Text>
                  <TextInput
                    style={styles.input}
                    value={lastName}
                    onChangeText={setLastName}
                    maxLength={80}
                    autoCapitalize="words"
                  />
                  <Text style={styles.fieldLabel}>{copy.phone}</Text>
                  <TextInput
                    style={styles.input}
                    value={phone}
                    onChangeText={setPhone}
                    maxLength={25}
                    keyboardType="phone-pad"
                  />
                  <View style={styles.profileActions}>
                    <Pressable
                      style={styles.primaryButton}
                      onPress={() => void saveProfile()}
                      disabled={savingProfile}
                    >
                      {savingProfile ? (
                        <ActivityIndicator color="#FFFFFF" />
                      ) : (
                        <Text style={styles.primaryText}>{copy.saveProfile}</Text>
                      )}
                    </Pressable>
                    <Pressable
                      style={styles.secondaryButton}
                      onPress={() => setEditingProfile(false)}
                      disabled={savingProfile}
                    >
                      <Text style={styles.secondaryText}>{copy.cancel}</Text>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.accountValue}>
                    {[firstName, lastName].filter(Boolean).join(' ')}
                  </Text>
                  <Text style={styles.accountValue}>{phone}</Text>
                  <Pressable style={styles.secondaryButton} onPress={() => open('/profile')}>
                    <Text style={styles.secondaryText}>
                      {getTranslations(language).profile.viewProfile}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={styles.secondaryButton}
                    onPress={() => {
                      setProfileSaved(false);
                      setEditingProfile(true);
                    }}
                  >
                    <Text style={styles.secondaryText}>{copy.editProfile}</Text>
                  </Pressable>
                  {profileSaved ? <Text style={styles.success}>{copy.profileSaved}</Text> : null}
                </>
              )}
              <Pressable style={styles.secondaryButton} onPress={() => open('/account')}>
                <Text style={styles.secondaryText}>
                  {getTranslations(language).account.signOut}
                </Text>
              </Pressable>
            </View>

            <View style={styles.shortcutGrid}>
              <Shortcut
                title={copy.messages}
                detail={copy.open}
                onPress={() => open('/messages')}
              />
              <Shortcut
                title={copy.serviceRequests}
                detail={`${serviceRequestCount} · ${copy.open}`}
                onPress={() => open('/bookings')}
              />
              <Shortcut
                title={copy.transportRequests}
                detail={`${transportCount} · ${copy.open}`}
                onPress={() => open('/messages')}
              />
              <Shortcut
                title={copy.savedItems}
                detail={copy.open}
                onPress={() => open('/favorites')}
              />
              <Shortcut
                title={getTranslations(language).accountExperiences.customerOrders}
                detail={copy.open}
                onPress={() => open('/restaurant-orders')}
              />
            </View>

            <Text style={styles.sectionTitle}>{copy.recentInquiries}</Text>
            {inquiries.length ? (
              inquiries.map((inquiry) => (
                <Pressable
                  key={inquiry.id}
                  style={styles.inquiryCard}
                  onPress={() =>
                    router.push({
                      pathname: '/messages/[conversationId]',
                      params: { conversationId: inquiry.conversation_id, language },
                    } as Href)
                  }
                  accessibilityRole="button"
                >
                  <Text style={styles.inquiryType}>
                    {inquiry.inquiry_type === 'transport'
                      ? inquiry.transport_kind
                        ? copy.transportKinds[inquiry.transport_kind]
                        : copy.transportRequests
                      : inquiry.inquiry_type === 'restaurant'
                        ? getTranslations(language).providerDetail.menu
                        : getTranslations(language).providerDetail.products}
                  </Text>
                  <Text style={styles.inquiryProvider}>
                    {inquiry.provider_name || inquiry.listing_name || inquiry.pickup_location}
                  </Text>
                  {inquiry.destination_location ? (
                    <Text style={styles.inquiryDetails}>
                      {inquiry.pickup_location} → {inquiry.destination_location}
                    </Text>
                  ) : null}
                </Pressable>
              ))
            ) : (
              <View style={styles.card}>
                <Text style={styles.body}>{copy.noInquiries}</Text>
              </View>
            )}
          </>
        )}
        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadDashboard()}>
              <Text style={styles.retry}>{copy.retry}</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Shortcut({
  title,
  detail,
  onPress,
}: {
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.shortcut} onPress={onPress} accessibilityRole="button">
      <Text style={styles.shortcutTitle}>{title}</Text>
      <Text style={styles.shortcutDetail}>{detail} ›</Text>
    </Pressable>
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
  title: { color: '#17354A', fontSize: 27, fontWeight: '900', marginTop: 14 },
  subtitle: { color: '#526873', lineHeight: 21, marginTop: 5, marginBottom: 17 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E3EAEC',
    padding: 16,
  },
  accountLabel: { color: '#17354A', fontWeight: '900', fontSize: 16 },
  accountValue: { color: '#526873', marginTop: 6 },
  fieldLabel: { color: '#17354A', fontSize: 12, fontWeight: '800', marginTop: 12, marginBottom: 5 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: '#DDE6E8',
    borderRadius: 9,
    paddingHorizontal: 11,
    color: '#17354A',
    backgroundColor: '#FFFFFF',
  },
  profileActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  success: { color: '#119B89', fontWeight: '800', marginTop: 10 },
  secondaryButton: {
    alignSelf: 'flex-start',
    marginTop: 13,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#119B89',
    borderRadius: 9,
  },
  secondaryText: { color: '#119B89', fontWeight: '800' },
  primaryButton: {
    alignSelf: 'flex-start',
    marginTop: 13,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 9,
    backgroundColor: '#119B89',
  },
  primaryText: { color: '#FFFFFF', fontWeight: '900' },
  shortcutGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  shortcut: {
    width: '47%',
    minHeight: 90,
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E3EAEC',
    borderRadius: 14,
    padding: 13,
  },
  shortcutTitle: { color: '#17354A', fontSize: 13, lineHeight: 18, fontWeight: '900' },
  shortcutDetail: { color: '#119B89', fontSize: 11, fontWeight: '800', marginTop: 8 },
  sectionTitle: {
    color: '#17354A',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 24,
    marginBottom: 10,
  },
  inquiryCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E3EAEC',
    borderRadius: 13,
    padding: 14,
    marginBottom: 9,
  },
  inquiryType: { color: '#119B89', fontSize: 11, fontWeight: '900' },
  inquiryProvider: { color: '#17354A', fontSize: 15, fontWeight: '900', marginTop: 5 },
  inquiryDetails: { color: '#526873', fontSize: 12, marginTop: 4 },
  body: { color: '#526873', lineHeight: 21 },
  center: { padding: 45, alignItems: 'center' },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 10, padding: 13, marginTop: 14 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retry: { color: '#119B89', fontWeight: '800', marginTop: 8 },
});

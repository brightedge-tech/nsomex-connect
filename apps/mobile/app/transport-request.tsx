import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import InlineSelect, { type InlineSelectOption } from '../components/InlineSelect';
import LocationMapPicker, { type ConfirmedLocation } from '../components/LocationMapPicker';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { supabase } from '../lib/supabase';
import { createMarketplaceInquiryId, startMarketplaceInquiry } from '../lib/marketplace';
import { getTranslations, resolveLanguage, type Language } from '../lib/translations';

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function TransportRequestScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    providerId?: string | string[];
    providerName?: string | string[];
    language?: string | string[];
  }>();
  const providerId = firstParam(params.providerId) ?? '';
  const providerName = firstParam(params.providerName) ?? '';
  const [language, setLanguage] = useState<Language>(resolveLanguage(firstParam(params.language)));
  const copy = getTranslations(language).transportRequest;
  const [providerAvailability, setProviderAvailability] = useState('');
  const [vehicleDescription, setVehicleDescription] = useState('');
  const [transportKind, setTransportKind] = useState<'ride' | 'delivery' | 'cargo' | 'logistics'>(
    'ride',
  );
  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [pickupPoint, setPickupPoint] = useState<{ latitude: number; longitude: number } | null>(
    null,
  );
  const [destinationPoint, setDestinationPoint] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [mapTarget, setMapTarget] = useState<'pickup' | 'destination' | null>(null);
  const [passengerCount, setPassengerCount] = useState('1');
  const [cargoDescription, setCargoDescription] = useState('');
  const [contactPreference, setContactPreference] = useState<'in_app' | 'phone' | 'whatsapp'>(
    'in_app',
  );
  const [contactPhone, setContactPhone] = useState('');
  const [instructions, setInstructions] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const inquiryId = useState(createMarketplaceInquiryId)[0];
  const transportOptions: InlineSelectOption[] = [
    { value: 'ride', label: copy.ride },
    { value: 'delivery', label: copy.delivery },
    { value: 'cargo', label: copy.cargo },
    { value: 'logistics', label: copy.logistics },
  ];
  const contactOptions = [
    { value: 'in_app', label: copy.contactInApp },
    { value: 'phone', label: copy.contactPhone },
    { value: 'whatsapp', label: copy.contactWhatsApp },
  ] as const;

  function applyPoint(location: ConfirmedLocation) {
    const point = { latitude: location.latitude, longitude: location.longitude };
    const address = [location.address?.city, location.address?.region, location.address?.country]
      .filter(Boolean)
      .join(', ');
    if (mapTarget === 'pickup') {
      setPickupPoint(point);
      if (!pickup.trim() && address) setPickup(address);
    } else if (mapTarget === 'destination') {
      setDestinationPoint(point);
      if (!destination.trim() && address) setDestination(address);
    }
    setMapTarget(null);
  }

  const loadProvider = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (!providerId) throw new Error(copy.error);
      const { data, error: queryError } = await supabase
        .from('provider_directory')
        .select('provider_id, availability_status')
        .eq('provider_id', providerId)
        .eq('provider_type', 'transportation')
        .maybeSingle();
      if (queryError) throw queryError;
      if (!data) throw new Error(copy.error);
      setProviderAvailability(data.availability_status);

      const { data: transport, error: transportError } = await supabase
        .from('provider_transport_profiles')
        .select('vehicle_type, vehicle_description')
        .eq('provider_id', providerId)
        .maybeSingle();
      if (transportError) throw transportError;
      setVehicleDescription(
        [transport?.vehicle_type?.replace(/_/g, ' '), transport?.vehicle_description]
          .filter(Boolean)
          .join(' · '),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.error);
    } finally {
      setLoading(false);
    }
  }, [copy.error, providerId]);

  useFocusEffect(
    useCallback(() => {
      void loadProvider();
    }, [loadProvider]),
  );

  async function submitRequest() {
    if (submitting) return;
    setError('');
    if (
      !pickup.trim() ||
      !destination.trim() ||
      pickup.length > 1000 ||
      destination.length > 1000
    ) {
      setError(copy.missingFields);
      return;
    }
    if (instructions.length > 5000) {
      setError(copy.error);
      return;
    }
    const parsedPassengerCount = Number(passengerCount);
    if (
      (transportKind === 'ride' &&
        (!Number.isInteger(parsedPassengerCount) ||
          parsedPassengerCount < 1 ||
          parsedPassengerCount > 100)) ||
      (transportKind !== 'ride' &&
        (!cargoDescription.trim() || cargoDescription.trim().length > 2000))
    ) {
      setError(copy.missingTransportDetails);
      return;
    }
    let normalizedPhone: string | null = null;
    if (contactPreference !== 'in_app') {
      const parsedPhone = parsePhoneNumberFromString(contactPhone.trim(), 'CM');
      if (!parsedPhone?.isValid()) {
        setError(copy.invalidContactPhone);
        return;
      }
      normalizedPhone = parsedPhone.number;
    }
    setSubmitting(true);
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) {
        router.push({
          pathname: '/account',
          params: {
            role: 'customer',
            mode: 'login',
            language,
            returnTo: `/transport-request?providerId=${encodeURIComponent(providerId)}&providerName=${encodeURIComponent(providerName)}&language=${language}`,
          },
        } as unknown as Href);
        return;
      }

      const message = copy.initialMessage
        .replace('{kind}', copy[transportKind])
        .replace('{pickup}', pickup.trim())
        .replace('{destination}', destination.trim())
        .replace(
          '{details}',
          [
            transportKind === 'ride'
              ? copy.passengerSummary.replace('{count}', String(parsedPassengerCount))
              : copy.cargoSummary.replace('{description}', cargoDescription.trim()),
            pickupPoint
              ? copy.coordinateSummary
                  .replace('{label}', copy.pickup)
                  .replace('{latitude}', pickupPoint.latitude.toFixed(6))
                  .replace('{longitude}', pickupPoint.longitude.toFixed(6))
              : '',
            destinationPoint
              ? copy.coordinateSummary
                  .replace('{label}', copy.destination)
                  .replace('{latitude}', destinationPoint.latitude.toFixed(6))
                  .replace('{longitude}', destinationPoint.longitude.toFixed(6))
              : '',
            copy.contactPreferenceSummary.replace(
              '{preference}',
              contactOptions.find((option) => option.value === contactPreference)?.label ?? '',
            ),
            normalizedPhone ? copy.contactPhoneSummary.replace('{phone}', normalizedPhone) : '',
            instructions.trim(),
          ]
            .filter(Boolean)
            .join('\n'),
        );
      if (message.length > 5000) {
        setError(copy.messageTooLong);
        return;
      }
      const conversationId = await startMarketplaceInquiry({
        id: inquiryId,
        providerId,
        type: 'transport',
        transportKind,
        pickupLocation: pickup.trim(),
        pickupLatitude: pickupPoint?.latitude ?? null,
        pickupLongitude: pickupPoint?.longitude ?? null,
        destinationLocation: destination.trim(),
        destinationLatitude: destinationPoint?.latitude ?? null,
        destinationLongitude: destinationPoint?.longitude ?? null,
        passengerCount: transportKind === 'ride' ? parsedPassengerCount : null,
        cargoDescription: transportKind === 'ride' ? null : cargoDescription.trim(),
        contactPreference,
        contactPhone: normalizedPhone,
        instructions: instructions.trim(),
        message,
      });
      router.replace({
        pathname: '/messages/[conversationId]',
        params: { conversationId, language },
      } as Href);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.error);
    } finally {
      setSubmitting(false);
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
      <KeyboardAvoidingView
        style={styles.keyboardAvoiding}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <Text style={styles.brand}>NSOMEX CONNECT</Text>
          <Text style={styles.title}>{copy.title}</Text>
          <Text style={styles.subtitle}>{copy.subtitle}</Text>
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color="#119B89" />
            </View>
          ) : (
            <View style={styles.card}>
              {providerName ? <Text style={styles.provider}>{providerName}</Text> : null}
              {vehicleDescription ? <Text style={styles.vehicle}>{vehicleDescription}</Text> : null}
              {providerAvailability ? (
                <Text style={styles.availability}>
                  {providerAvailability === 'available'
                    ? getTranslations(language).providerDetail.available
                    : providerAvailability === 'busy'
                      ? getTranslations(language).providerDetail.busy
                      : getTranslations(language).providerDetail.unavailable}
                </Text>
              ) : null}
              <InlineSelect
                label={copy.kind}
                value={transportKind}
                options={transportOptions}
                onChange={(value) => {
                  if (
                    value === 'ride' ||
                    value === 'delivery' ||
                    value === 'cargo' ||
                    value === 'logistics'
                  ) {
                    setTransportKind(value);
                  }
                }}
                placeholder={copy.ride}
              />
              <Text style={styles.label}>{copy.pickup}</Text>
              <TextInput
                style={styles.input}
                value={pickup}
                onChangeText={(value) => {
                  setPickup(value);
                  setPickupPoint(null);
                }}
                placeholder={copy.pickup}
                maxLength={1000}
                autoCapitalize="sentences"
              />
              <Pressable
                style={styles.mapButton}
                onPress={() => setMapTarget(mapTarget === 'pickup' ? null : 'pickup')}
                accessibilityRole="button"
                accessibilityState={{ expanded: mapTarget === 'pickup' }}
              >
                <Text style={styles.mapButtonText}>
                  {mapTarget === 'pickup' ? copy.hideMap : copy.setPickupCoordinates}
                </Text>
              </Pressable>
              {mapTarget === 'pickup' ? (
                <LocationMapPicker language={language} onLocationConfirmed={applyPoint} />
              ) : null}
              {pickupPoint ? (
                <Text style={styles.coordinateText}>
                  {copy.coordinatesSaved}: {pickupPoint.latitude.toFixed(6)},{' '}
                  {pickupPoint.longitude.toFixed(6)}
                </Text>
              ) : null}
              <Text style={styles.label}>{copy.destination}</Text>
              <TextInput
                style={styles.input}
                value={destination}
                onChangeText={(value) => {
                  setDestination(value);
                  setDestinationPoint(null);
                }}
                placeholder={copy.destination}
                maxLength={1000}
                autoCapitalize="sentences"
              />
              <Pressable
                style={styles.mapButton}
                onPress={() => setMapTarget(mapTarget === 'destination' ? null : 'destination')}
                accessibilityRole="button"
                accessibilityState={{ expanded: mapTarget === 'destination' }}
              >
                <Text style={styles.mapButtonText}>
                  {mapTarget === 'destination' ? copy.hideMap : copy.setDestinationCoordinates}
                </Text>
              </Pressable>
              {mapTarget === 'destination' ? (
                <LocationMapPicker language={language} onLocationConfirmed={applyPoint} />
              ) : null}
              {destinationPoint ? (
                <Text style={styles.coordinateText}>
                  {copy.coordinatesSaved}: {destinationPoint.latitude.toFixed(6)},{' '}
                  {destinationPoint.longitude.toFixed(6)}
                </Text>
              ) : null}
              {transportKind === 'ride' ? (
                <>
                  <Text style={styles.label}>{copy.passengerCount}</Text>
                  <TextInput
                    style={styles.input}
                    value={passengerCount}
                    onChangeText={setPassengerCount}
                    placeholder={copy.passengerCount}
                    keyboardType="number-pad"
                    maxLength={3}
                  />
                </>
              ) : (
                <>
                  <Text style={styles.label}>{copy.cargoDescription}</Text>
                  <TextInput
                    style={[styles.input, styles.multiline]}
                    value={cargoDescription}
                    onChangeText={setCargoDescription}
                    placeholder={copy.cargoDescriptionHint}
                    maxLength={2000}
                    multiline
                    textAlignVertical="top"
                  />
                </>
              )}
              <Text style={styles.label}>{copy.contactPreference}</Text>
              <View style={styles.contactOptions}>
                {contactOptions.map((option) => (
                  <Pressable
                    key={option.value}
                    style={[
                      styles.contactOption,
                      contactPreference === option.value && styles.contactOptionSelected,
                    ]}
                    onPress={() => setContactPreference(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: contactPreference === option.value }}
                  >
                    <Text
                      style={[
                        styles.contactOptionText,
                        contactPreference === option.value && styles.contactOptionTextSelected,
                      ]}
                    >
                      {option.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {contactPreference !== 'in_app' ? (
                <>
                  <Text style={styles.label}>{copy.contactNumber}</Text>
                  <TextInput
                    style={styles.input}
                    value={contactPhone}
                    onChangeText={setContactPhone}
                    placeholder={copy.contactNumber}
                    keyboardType="phone-pad"
                    maxLength={40}
                  />
                </>
              ) : null}
              <Text style={styles.label}>{copy.instructions}</Text>
              <TextInput
                style={[styles.input, styles.multiline]}
                value={instructions}
                onChangeText={setInstructions}
                placeholder={copy.instructions}
                maxLength={5000}
                multiline
                textAlignVertical="top"
              />
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <Pressable
                style={[styles.submitButton, submitting && styles.disabled]}
                onPress={() => void submitRequest()}
                disabled={submitting}
                accessibilityRole="button"
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitText}>{copy.submit}</Text>
                )}
              </Pressable>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F7F8' },
  keyboardAvoiding: { flex: 1 },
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
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#E3EAEC',
    padding: 16,
  },
  provider: { color: '#17354A', fontSize: 17, fontWeight: '900' },
  vehicle: { color: '#526873', marginTop: 5, lineHeight: 19 },
  availability: { color: '#119B89', fontSize: 12, fontWeight: '800', marginTop: 5 },
  label: { color: '#17354A', fontSize: 12, fontWeight: '800', marginTop: 15, marginBottom: 6 },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#DDE6E8',
    borderRadius: 10,
    paddingHorizontal: 12,
    color: '#17354A',
    backgroundColor: '#FFFFFF',
  },
  multiline: { minHeight: 100, paddingTop: 12 },
  mapButton: { alignSelf: 'flex-start', paddingVertical: 9, paddingHorizontal: 2 },
  mapButtonText: { color: '#119B89', fontSize: 12, fontWeight: '800' },
  coordinateText: { color: '#526873', fontSize: 11, marginTop: 2 },
  contactOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  contactOption: {
    minHeight: 38,
    borderWidth: 1,
    borderColor: '#DDE6E8',
    borderRadius: 18,
    paddingHorizontal: 11,
    justifyContent: 'center',
  },
  contactOptionSelected: { backgroundColor: '#E6F5F2', borderColor: '#119B89' },
  contactOptionText: { color: '#526873', fontSize: 11, fontWeight: '700' },
  contactOptionTextSelected: { color: '#119B89' },
  submitButton: {
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#119B89',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  submitText: { color: '#FFFFFF', fontWeight: '900' },
  disabled: { opacity: 0.6 },
  error: { color: '#9E3030', lineHeight: 20, marginTop: 12 },
  center: { padding: 45, alignItems: 'center' },
});

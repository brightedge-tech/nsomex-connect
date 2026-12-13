import { useEffect, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import {
  Text,
  Pressable,
  TextInput,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { supabase } from '../../lib/supabase';

export default function ProviderRegistration() {
  const [providerType, setProviderType] = useState<
    'individual' | 'business' | 'restaurant' | 'transportation' | null
  >(null);

  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [profession, setProfession] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [identityDocument, setIdentityDocument] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [identityDocumentType, setIdentityDocumentType] = useState<'national_id' | 'passport'>('national_id');

  useEffect(() => {
    let active = true;
    void (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!active || !user) return;
      const metadata = user.user_metadata ?? {};
      const selectedType = metadata.provider_type;
      if (
        selectedType === 'restaurant' ||
        selectedType === 'business' ||
        selectedType === 'individual' ||
        selectedType === 'transportation'
      ) {
        setProviderType(selectedType);
      }
      const first = typeof metadata.first_name === 'string' ? metadata.first_name : '';
      const last = typeof metadata.last_name === 'string' ? metadata.last_name : '';
      if (first || last) setFullName([first, last].filter(Boolean).join(' '));
      if (typeof metadata.phone === 'string') setPhone(metadata.phone);
      const countryId = typeof metadata.country_id === 'string' ? metadata.country_id : '';
      const regionId = typeof metadata.region_id === 'string' ? metadata.region_id : '';
      const cityId = typeof metadata.city_id === 'string' ? metadata.city_id : '';
      if (countryId && regionId && cityId) {
        const [co, re, ci] = await Promise.all([
          supabase.from('countries').select('name').eq('id', countryId).maybeSingle(),
          supabase.from('regions').select('name').eq('id', regionId).maybeSingle(),
          supabase.from('cities').select('name').eq('id', cityId).maybeSingle(),
        ]);
        if (!active) return;
        const quarter =
          typeof metadata.neighborhood_name === 'string' ? metadata.neighborhood_name : '';
        setLocation(
          [quarter, ci.data?.name, re.data?.name, co.data?.name].filter(Boolean).join(', '),
        );
      }
    })();
    return () => {
      active = false;
    };
  }, []);


  async function chooseIdentityDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png'],
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const file = result.assets[0];
      if (!file) return;
      if (file.size !== undefined && file.size > 20 * 1024 * 1024) {
        Alert.alert('File too large', 'Your identity document must be 20 MB or smaller.');
        return;
      }
      setIdentityDocument(file);
    } catch (error) {
      Alert.alert('Document selection failed', error instanceof Error ? error.message : 'Please try again.');
    }
  }

  async function submitRegistration() {
    if (submitting) return;

    if (!providerType) {
      Alert.alert(
        'Choose account type',
        'Select service provider, business, restaurant or transport.',
      );
      return;
    }

    if (!fullName.trim() || !phone.trim() || !location.trim() || !profession.trim()) {
      Alert.alert('Missing information', 'Complete your name, phone, location and profession.');
      return;
    }

    if (!identityDocument) {
      Alert.alert('Identity document required', 'Upload a national ID card or passport before submitting your application.');
      return;
    }

    if (providerType !== 'individual' && !businessName.trim()) {
      Alert.alert('Missing information', 'Enter your business name.');
      return;
    }

    setSubmitting(true);

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) throw authError;

      if (!user) {
        Alert.alert(
          'Sign in required',
          'Please sign in to your NSOMEX Connect account before applying.',
        );
        return;
      }

      const { data: existingApplication, error: existingApplicationError } = await supabase
        .from('provider_applications')
        .select('id')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingApplicationError) throw existingApplicationError;

      if (existingApplication) {
        const { data: configuredProvider, error: configuredProviderError } = await supabase
          .from('provider_profiles')
          .select('id')
          .eq('application_id', existingApplication.id)
          .maybeSingle();
        if (configuredProviderError) throw configuredProviderError;
        if (!configuredProvider) {
          router.replace({
            pathname: '/provider/verification/[id]',
            params: { id: existingApplication.id },
          } as unknown as Href);
          return;
        }
      }

      const { data: application, error: applicationError } = await supabase
        .from('provider_applications')
        .insert({
          user_id: user.id,
          provider_type: providerType,
          contact_name: fullName.trim(),
          business_name: providerType !== 'individual' ? businessName.trim() : null,
          phone: phone.trim(),
          service_location: location.trim(),
          profession: profession.trim(),
          verification_status: 'pending',
        })
        .select('id')
        .single();

      if (applicationError) throw applicationError;

      // Save the identity document against this exact application before it enters admin review.
      const fileResponse = await fetch(identityDocument.uri);
      if (!fileResponse.ok) throw new Error('Could not read the selected identity document.');
      const fileBytes = await fileResponse.arrayBuffer();
      if (fileBytes.byteLength > 20 * 1024 * 1024) throw new Error('Identity document exceeds the 20 MB limit.');
      const safeName = identityDocument.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storagePath = `${user.id}/${application.id}/${Date.now().toString(36)}-${safeName}`;
      const { error: storageError } = await supabase.storage.from('provider-documents').upload(storagePath, fileBytes, {
        contentType: identityDocument.mimeType ?? 'application/octet-stream', upsert: false,
      });
      if (storageError) throw storageError;
      const documentType = identityDocumentType;
      const { error: documentError } = await supabase.from('provider_application_documents').insert({
        application_id: application.id,
        user_id: user.id,
        storage_path: storagePath,
        document_name: identityDocument.name,
        mime_type: identityDocument.mimeType ?? 'application/octet-stream',
        document_type: documentType,
      });
      if (documentError) {
        await supabase.storage.from('provider-documents').remove([storagePath]);
        throw documentError;
      }

      router.push({
        pathname: '/provider/verification/[id]',
        params: { id: application.id },
      } as unknown as Href);
    } catch (error: any) {
      Alert.alert(
        'Registration failed',
        error?.message || 'Something went wrong. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen options={{ title: 'Become a Provider' }} />

      <Text style={styles.brand}>NSOMEX CONNECT</Text>
      <Text style={styles.title}>Become a Provider</Text>
      <Text style={styles.subtitle}>
        Offer your professional services to customers on NSOMEX Connect.
      </Text>

      <Text style={styles.heading}>Choose your provider type</Text>

      <Pressable
        style={[styles.option, providerType === 'restaurant' && styles.selected]}
        onPress={() => setProviderType('restaurant')}
      >
        <Text style={styles.optionTitle}>Restaurant</Text>
        <Text style={styles.description}>
          Restaurants, cafés, caterers and food-service providers.
        </Text>
      </Pressable>

      <Pressable
        style={[styles.option, providerType === 'business' && styles.selected]}
        onPress={() => setProviderType('business')}
      >
        <Text style={styles.optionTitle}>Business</Text>
        <Text style={styles.description}>
          Shops, companies and service businesses offering products or professional services.
        </Text>
      </Pressable>

      <Pressable
        style={[styles.option, providerType === 'individual' && styles.selected]}
        onPress={() => setProviderType('individual')}
      >
        <Text style={styles.optionTitle}>Service provider</Text>
        <Text style={styles.description}>Offer professional or local services to customers.</Text>
      </Pressable>

      <Pressable
        style={[styles.option, providerType === 'transportation' && styles.selected]}
        onPress={() => setProviderType('transportation')}
      >
        <Text style={styles.optionTitle}>Transportation and logistics</Text>
        <Text style={styles.description}>
          Provide taxi, motorcycle taxi, delivery, cargo or logistics services.
        </Text>
      </Pressable>

      <Text style={styles.heading}>Your information</Text>

      <Text style={styles.label}>Contact person&apos;s full name *</Text>
      <TextInput
        style={styles.input}
        placeholder="Enter full name"
        value={fullName}
        onChangeText={setFullName}
      />

      {providerType !== 'individual' && (
        <>
          <Text style={styles.label}>
            {providerType === 'restaurant'
              ? 'Restaurant name *'
              : providerType === 'transportation'
                ? 'Business or transport name *'
                : 'Business name *'}
          </Text>
          <TextInput
            style={styles.input}
            placeholder={
              providerType === 'restaurant'
                ? 'Restaurant or café name'
                : providerType === 'transportation'
                  ? 'Transport or logistics business name'
                  : 'Registered business name'
            }
            value={businessName}
            onChangeText={setBusinessName}
          />
        </>
      )}

      <Text style={styles.label}>Phone number *</Text>
      <TextInput
        style={styles.input}
        placeholder="Include country code"
        keyboardType="phone-pad"
        value={phone}
        onChangeText={setPhone}
      />

      <Text style={styles.label}>City or service location *</Text>
      <TextInput
        style={styles.input}
        placeholder="Example: Douala, Cameroon"
        value={location}
        onChangeText={setLocation}
      />

      <Text style={styles.label}>Identity document type *</Text>
      <Pressable style={styles.option} onPress={() => setIdentityDocumentType('national_id')} disabled={submitting}>
        <Text style={styles.optionTitle}>{identityDocumentType === 'national_id' ? '✓ National ID card' : 'National ID card'}</Text>
      </Pressable>
      <Pressable style={styles.option} onPress={() => setIdentityDocumentType('passport')} disabled={submitting}>
        <Text style={styles.optionTitle}>{identityDocumentType === 'passport' ? '✓ Passport' : 'Passport'}</Text>
      </Pressable>
      <Text style={styles.label}>Upload selected document * (PDF, JPEG or PNG; max 20 MB)</Text>
      <Pressable style={styles.option} onPress={() => void chooseIdentityDocument()} disabled={submitting}>
        <Text style={styles.optionTitle}>{identityDocument ? identityDocument.name : 'Upload identity document'}</Text>
        <Text style={styles.description}>{identityDocument ? 'Document selected. It will be securely attached to your application.' : 'Required before your application can be submitted.'}</Text>
      </Pressable>

      <Text style={styles.label}>
        {providerType === 'restaurant'
          ? 'Cuisine / service type *'
          : 'Business category / profession *'}
      </Text>
      <TextInput
        style={styles.input}
        placeholder={
          providerType === 'restaurant'
            ? 'Example: Local cuisine, café, catering'
            : 'Example: Retail, IT services, construction'
        }
        value={profession}
        onChangeText={setProfession}
      />

      <Pressable
        style={[styles.button, submitting && styles.buttonDisabled]}
        onPress={submitRegistration}
        disabled={submitting}
      >
        {submitting ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text style={styles.buttonText}>Submit Application</Text>
        )}
      </Pressable>

      <Text style={styles.footer}>
        Applications remain pending until reviewed and approved by NSOMEX.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F8F5' },
  content: { padding: 22, paddingBottom: 50 },
  brand: { color: '#16804A', fontWeight: '800', letterSpacing: 1.5 },
  title: {
    fontSize: 30,
    fontWeight: '800',
    color: '#15251A',
    marginTop: 18,
  },
  subtitle: {
    color: '#66736A',
    fontSize: 15,
    lineHeight: 23,
    marginTop: 9,
  },
  heading: {
    fontSize: 18,
    fontWeight: '800',
    marginTop: 28,
    marginBottom: 12,
    color: '#15251A',
  },
  option: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5ECE6',
    borderRadius: 14,
    padding: 17,
    marginBottom: 11,
  },
  selected: {
    borderColor: '#16804A',
    borderWidth: 2,
    backgroundColor: '#EAF6EE',
  },
  optionTitle: { fontSize: 16, fontWeight: '800', color: '#15251A' },
  description: { marginTop: 7, color: '#66736A', lineHeight: 21 },
  label: {
    fontWeight: '700',
    color: '#263B2D',
    marginTop: 15,
    marginBottom: 7,
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE6DE',
    borderRadius: 11,
    padding: 14,
    fontSize: 15,
  },
  button: {
    backgroundColor: '#16804A',
    padding: 17,
    borderRadius: 13,
    alignItems: 'center',
    marginTop: 30,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  footer: {
    textAlign: 'center',
    color: '#78847B',
    marginTop: 20,
    lineHeight: 20,
  },
});

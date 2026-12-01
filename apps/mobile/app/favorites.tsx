import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, Stack, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../lib/supabase';
import { getTranslations, resolveLanguage, type Language } from '../lib/translations';

type Favorite = {
  id: string;
  provider_id: string | null;
  service_id: string | null;
  name: string;
  description: string | null;
  slug?: string;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default function FavoritesScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ language?: string | string[] }>();
  const [language, setLanguage] = useState<Language>(resolveLanguage(firstParam(params.language)));
  const copy = getTranslations(language).favorites;
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState('');
  const [removingId, setRemovingId] = useState('');

  const loadFavorites = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) {
        setSignedIn(false);
        setFavorites([]);
        return;
      }
      setSignedIn(true);
      const { data, error: favoriteError } = await supabase
        .from('favorites')
        .select('id, provider_id, service_id, created_at')
        .eq('user_id', auth.user.id)
        .order('created_at', { ascending: false })
        .limit(200);
      if (favoriteError) throw favoriteError;
      const rows = data ?? [];
      const providerIds = rows.flatMap((item) => (item.provider_id ? [item.provider_id] : []));
      const serviceIds = rows.flatMap((item) => (item.service_id ? [item.service_id] : []));
      const [providerResult, serviceResult] = await Promise.all([
        providerIds.length
          ? supabase
              .from('provider_directory')
              .select('provider_id, professional_name, description')
              .in('provider_id', providerIds)
          : Promise.resolve({ data: [], error: null }),
        serviceIds.length
          ? supabase.from('services').select('id, name, slug, description').in('id', serviceIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (providerResult.error) throw providerResult.error;
      if (serviceResult.error) throw serviceResult.error;
      const providers = new Map(
        (providerResult.data ?? []).map((item) => [
          item.provider_id,
          { name: item.professional_name, description: item.description },
        ]),
      );
      const services = new Map((serviceResult.data ?? []).map((item) => [item.id, item]));
      setFavorites(
        rows.flatMap((row) => {
          if (row.provider_id) {
            const provider = providers.get(row.provider_id);
            return provider
              ? [
                  {
                    id: row.id,
                    provider_id: row.provider_id,
                    service_id: null,
                    name: provider.name,
                    description: provider.description,
                  },
                ]
              : [];
          }
          if (row.service_id) {
            const service = services.get(row.service_id);
            return service
              ? [
                  {
                    id: row.id,
                    provider_id: null,
                    service_id: row.service_id,
                    name: service.name,
                    description: service.description,
                    slug: service.slug,
                  },
                ]
              : [];
          }
          return [];
        }),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError]);

  useFocusEffect(
    useCallback(() => {
      void loadFavorites();
    }, [loadFavorites]),
  );

  async function removeFavorite(favorite: Favorite) {
    if (removingId) return;
    setRemovingId(favorite.id);
    setError('');
    try {
      const { error: deleteError } = await supabase
        .from('favorites')
        .delete()
        .eq('id', favorite.id);
      if (deleteError) throw deleteError;
      setFavorites((current) => current.filter((item) => item.id !== favorite.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setRemovingId('');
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
                  params: { role: 'customer', mode: 'login', language, returnTo: '/favorites' },
                } as unknown as Href)
              }
            >
              <Text style={styles.primaryText}>{getTranslations(language).account.signIn}</Text>
            </Pressable>
          </View>
        ) : favorites.length ? (
          favorites.map((favorite) => (
            <View key={favorite.id} style={styles.card}>
              <Pressable
                style={styles.favoriteMain}
                onPress={() => {
                  if (favorite.provider_id) {
                    router.push({
                      pathname: '/providers/[id]',
                      params: { id: favorite.provider_id, language },
                    } as Href);
                  } else {
                    router.push({
                      pathname: '/providers',
                      params: { serviceId: favorite.service_id ?? '', language },
                    } as Href);
                  }
                }}
                accessibilityRole="button"
              >
                <Text style={styles.kind}>
                  {favorite.provider_id ? copy.providers : copy.services}
                </Text>
                <Text style={styles.name}>{favorite.name}</Text>
                {favorite.description ? (
                  <Text style={styles.description} numberOfLines={3}>
                    {favorite.description}
                  </Text>
                ) : null}
              </Pressable>
              <Pressable
                onPress={() => void removeFavorite(favorite)}
                disabled={removingId === favorite.id}
                accessibilityRole="button"
              >
                {removingId === favorite.id ? (
                  <ActivityIndicator color="#119B89" />
                ) : (
                  <Text style={styles.remove}>{copy.remove}</Text>
                )}
              </Pressable>
            </View>
          ))
        ) : (
          <View style={styles.card}>
            <Text style={styles.body}>{copy.noItems}</Text>
          </View>
        )}
        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void loadFavorites()}>
              <Text style={styles.retry}>{copy.retry}</Text>
            </Pressable>
          </View>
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
    padding: 15,
    marginBottom: 10,
  },
  favoriteMain: { flex: 1 },
  kind: { color: '#119B89', fontSize: 11, fontWeight: '900' },
  name: { color: '#17354A', fontSize: 16, fontWeight: '900', marginTop: 5 },
  description: { color: '#526873', fontSize: 13, lineHeight: 19, marginTop: 5 },
  remove: { color: '#9E3030', fontWeight: '800', marginTop: 12, alignSelf: 'flex-start' },
  body: { color: '#526873', lineHeight: 21 },
  center: { padding: 45, alignItems: 'center' },
  primaryButton: {
    alignSelf: 'flex-start',
    marginTop: 13,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 9,
    backgroundColor: '#119B89',
  },
  primaryText: { color: '#FFFFFF', fontWeight: '900' },
  errorCard: { backgroundColor: '#FCECEC', borderRadius: 10, padding: 13, marginTop: 14 },
  errorText: { color: '#8E2525', lineHeight: 20 },
  retry: { color: '#119B89', fontWeight: '800', marginTop: 8 },
});

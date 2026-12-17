import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { supabase } from '../lib/supabase';
import { validatePasswordStrength } from '../lib/auth';

type RecoveryParams = {
  code?: string;
  access_token?: string;
  refresh_token?: string;
  error_description?: string;
  token_hash?: string;
  token?: string;
  type?: string;
};

function readRecoveryParams(url: string): RecoveryParams {
  const parsed = new URL(url);
  const hash = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  return {
    code: parsed.searchParams.get('code') ?? undefined,
    access_token: parsed.searchParams.get('access_token') ?? hash.get('access_token') ?? undefined,
    refresh_token: parsed.searchParams.get('refresh_token') ?? hash.get('refresh_token') ?? undefined,
    error_description:
      parsed.searchParams.get('error_description') ??
      hash.get('error_description') ??
      undefined,
    token_hash: parsed.searchParams.get('token_hash') ?? hash.get('token_hash') ?? undefined,
    token: parsed.searchParams.get('token') ?? hash.get('token') ?? undefined,
    type: parsed.searchParams.get('type') ?? hash.get('type') ?? undefined,
  };
}

export default function ResetPasswordScreen() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingLink, setCheckingLink] = useState(true);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const handledLink = useRef(false);
  const routeParams = useLocalSearchParams<{
    code?: string | string[];
    access_token?: string | string[];
    refresh_token?: string | string[];
    error_description?: string | string[];
    token_hash?: string | string[];
    token?: string | string[];
    type?: string | string[];
  }>();
  const routeCode = Array.isArray(routeParams.code) ? routeParams.code[0] : routeParams.code;
  const routeAccessToken = Array.isArray(routeParams.access_token) ? routeParams.access_token[0] : routeParams.access_token;
  const routeRefreshToken = Array.isArray(routeParams.refresh_token) ? routeParams.refresh_token[0] : routeParams.refresh_token;
  const routeError = Array.isArray(routeParams.error_description) ? routeParams.error_description[0] : routeParams.error_description;
  const routeTokenHash = Array.isArray(routeParams.token_hash) ? routeParams.token_hash[0] : routeParams.token_hash;
  const routeToken = Array.isArray(routeParams.token) ? routeParams.token[0] : routeParams.token;
  const routeType = Array.isArray(routeParams.type) ? routeParams.type[0] : routeParams.type;

  useEffect(() => {
    let active = true;

    async function handleRecoveryUrl(url: string | null) {
      if (!active || handledLink.current) return;
      if (!url && !routeCode && !routeAccessToken && !routeRefreshToken && !routeError && !routeTokenHash && !routeToken) {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (!error && data.session) setRecoveryReady(true);
        setCheckingLink(false);
        return;
      }

      let params: RecoveryParams = {};
      if (url) {
        try {
          params = readRecoveryParams(url);
        } catch {
          // Expo Router can consume the initial URL before Linking.getInitialURL resolves.
          // Fall back to the route parameters supplied by Expo Router below.
        }
      }
      params.code ??= routeCode;
      params.access_token ??= routeAccessToken;
      params.refresh_token ??= routeRefreshToken;
      params.error_description ??= routeError;
      params.token_hash ??= routeTokenHash;
      params.token ??= routeToken;
      params.type ??= routeType;

      if (params.error_description) {
        handledLink.current = true;
        if (active) {
          setCheckingLink(false);
          Alert.alert('Recovery link error', params.error_description);
        }
        return;
      }

      try {
        const recoveryToken = params.token_hash ?? params.token;
        if (recoveryToken) {
          handledLink.current = true;
          const { error } = await supabase.auth.verifyOtp({
            token_hash: recoveryToken,
            type: 'recovery',
          });
          if (error) throw error;
        } else if (params.code) {
          handledLink.current = true;
          const { error } = await supabase.auth.exchangeCodeForSession(params.code);
          if (error) throw error;
        } else if (params.access_token && params.refresh_token) {
          handledLink.current = true;
          const { error } = await supabase.auth.setSession({
            access_token: params.access_token,
            refresh_token: params.refresh_token,
          });
          if (error) throw error;
        } else {
          const { data, error } = await supabase.auth.getSession();
          if (error) throw error;
          if (!data.session) throw new Error('This recovery link is incomplete. Request a new password-reset email.');
        }
        if (active) setRecoveryReady(true);
      } catch (error) {
        console.error('Unable to establish password recovery session', error);
        if (active) {
          Alert.alert(
            'Invalid or expired link',
            error instanceof Error ? error.message : 'Please request a new password-reset email.',
          );
        }
      } finally {
        if (active) setCheckingLink(false);
      }
    }

    const authListener = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) setRecoveryReady(true);
    });

    void Linking.getInitialURL().then((url) => handleRecoveryUrl(url));
    const subscription = Linking.addEventListener('url', ({ url }) => {
      void handleRecoveryUrl(url);
    });
    // Expo Router parses deep-link query parameters into the screen route. Process
    // those directly as well, because the native Linking URL may already be consumed.
    if (routeCode || routeAccessToken || routeError || routeTokenHash || routeToken) {
      void handleRecoveryUrl(null);
    }
    return () => {
      active = false;
      subscription.remove();
      authListener.data.subscription.unsubscribe();
    };
  }, [routeCode, routeAccessToken, routeRefreshToken, routeError, routeTokenHash, routeToken, routeType]);

  async function savePassword() {
    // A password update must be backed by a valid Supabase recovery session.
    if (!recoveryReady) {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) {
        Alert.alert(
          'Recovery link required',
          'The password fields are ready, but this app has not received a valid recovery session. Open the newest password-reset email link on this phone, then try again.',
        );
        return;
      }
      setRecoveryReady(true);
    }

    const validation = validatePasswordStrength(password);
    if (!validation.valid) {
      Alert.alert('Choose a stronger password', validation.error ?? 'Please choose a stronger password.');
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert('Passwords do not match', 'Enter the same password in both fields.');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await supabase.auth.signOut();
      Alert.alert('Password updated', 'Your password has been changed. Sign in with your new password.', [
        { text: 'OK', onPress: () => router.replace({ pathname: '/account', params: { mode: 'login' } }) },
      ]);
    } catch (error) {
      console.error('Unable to update password', error);
      Alert.alert('Unable to update password', error instanceof Error ? error.message : 'Please request a new recovery link.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Stack.Screen options={{ title: 'Reset password', headerShown: false }} />
      <View style={styles.card}>
        <Text style={styles.brand}>NSOMEX CONNECT</Text>
        <Text style={styles.title}>Create a new password</Text>
        <Text style={styles.subtitle}>Enter and confirm your new password to secure your account.</Text>
        {checkingLink ? (
          <ActivityIndicator size="large" color="#16804A" style={styles.loader} />
        ) : (
          <>
            {!recoveryReady ? (
              <Text style={styles.subtitle}>
                Your password-reset link has not been verified yet. You can enter a new password below, but the app must receive a valid recovery link before it can save the change.
              </Text>
            ) : null}
            <Text style={styles.label}>New password</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="At least 9 characters"
              secureTextEntry={!passwordVisible}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
            />
            <Pressable onPress={() => setPasswordVisible((visible) => !visible)} accessibilityRole="button">
              <Text style={styles.visibilityText}>{passwordVisible ? 'Hide password' : 'Show password'}</Text>
            </Pressable>
            <Text style={styles.label}>Confirm new password</Text>
            <TextInput
              style={styles.input}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              placeholder="Enter the password again"
              secureTextEntry={!confirmPasswordVisible}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="new-password"
              textContentType="newPassword"
            />
            <Pressable onPress={() => setConfirmPasswordVisible((visible) => !visible)} accessibilityRole="button">
              <Text style={styles.visibilityText}>{confirmPasswordVisible ? 'Hide password' : 'Show password'}</Text>
            </Pressable>
            <Pressable style={[styles.button, loading && styles.disabled]} onPress={() => void savePassword()} disabled={loading}>
              {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Update password</Text>}
            </Pressable>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F8F5', justifyContent: 'center', padding: 22 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 18, padding: 22, borderWidth: 1, borderColor: '#E2EAE3' },
  brand: { color: '#16804A', fontSize: 14, fontWeight: '900', letterSpacing: 1.2, marginBottom: 20 },
  title: { color: '#15251A', fontSize: 24, fontWeight: '900' },
  subtitle: { color: '#66736A', fontSize: 14, lineHeight: 21, marginTop: 8 },
  label: { color: '#263B2D', fontSize: 13, fontWeight: '700', marginTop: 18, marginBottom: 7 },
  visibilityText: { color: '#16804A', fontSize: 12, fontWeight: '700', marginTop: 7, alignSelf: 'flex-end' },
  input: { backgroundColor: '#F8FAF8', borderWidth: 1, borderColor: '#DDE6DE', borderRadius: 11, paddingHorizontal: 14, minHeight: 51, color: '#15251A' },
  button: { backgroundColor: '#16804A', borderRadius: 11, minHeight: 51, alignItems: 'center', justifyContent: 'center', marginTop: 22 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  loader: { marginTop: 28 },
  disabled: { opacity: 0.55 },
});

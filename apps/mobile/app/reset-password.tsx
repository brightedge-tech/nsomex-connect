import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { supabase } from '../lib/supabase';
import { validatePasswordStrength } from '../lib/auth';
import { consumePendingRecoveryUrl, subscribeToRecoveryUrls } from '../lib/recoveryLink';

type RecoveryParams = {
  code?: string;
  access_token?: string;
  refresh_token?: string;
  error_description?: string;
  error?: string;
  error_code?: string;
  token_hash?: string;
  type?: string;
};

/**
 * Android custom-scheme URLs can be delivered with auth values in the URL
 * fragment. Parse the query and fragment separately instead of relying on
 * URL() to interpret a non-HTTP scheme.
 */
function readRecoveryParams(url: string): RecoveryParams {
  const hashIndex = url.indexOf('#');
  const beforeHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const fragment = hashIndex >= 0 ? url.slice(hashIndex + 1) : '';
  const queryIndex = beforeHash.indexOf('?');
  const query = queryIndex >= 0 ? beforeHash.slice(queryIndex + 1) : '';
  const queryParams = new URLSearchParams(query);
  const fragmentParams = new URLSearchParams(fragment);
  const get = (key: string) => queryParams.get(key) ?? fragmentParams.get(key) ?? undefined;

  return {
    code: get('code'),
    access_token: get('access_token'),
    refresh_token: get('refresh_token'),
    error_description: get('error_description'),
    error: get('error'),
    error_code: get('error_code'),
    token_hash: get('token_hash'),
    type: get('type'),
  };
}

function first(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

export default function ResetPasswordScreen() {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingLink, setCheckingLink] = useState(true);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false);
  const handledLink = useRef(false);
  const processingLink = useRef(false);
  const params = useLocalSearchParams<{
    code?: string | string[];
    access_token?: string | string[];
    refresh_token?: string | string[];
    error_description?: string | string[];
    error?: string | string[];
    error_code?: string | string[];
    token_hash?: string | string[];
    type?: string | string[];
  }>();
  const code = first(params.code);
  const accessToken = first(params.access_token);
  const refreshToken = first(params.refresh_token);
  const errorDescription = first(params.error_description);
  const callbackError = first(params.error);
  const errorCode = first(params.error_code);
  const tokenHash = first(params.token_hash);
  const recoveryType = first(params.type);

  useEffect(() => {
    let active = true;
    const routeParams: RecoveryParams = {
      code,
      access_token: accessToken,
      refresh_token: refreshToken,
      error_description: errorDescription,
      error: callbackError,
      error_code: errorCode,
      token_hash: tokenHash,
      type: recoveryType,
    };

    async function handleRecoveryUrl(url: string | null) {
      if (!active || handledLink.current || processingLink.current) return;

      let incoming: RecoveryParams = {};
      if (url) {
        try {
          incoming = readRecoveryParams(url);
        } catch (error) {
          console.warn('Could not parse password recovery callback URL', error);
        }
      }

      const routerValues = Object.fromEntries(
        Object.entries(routeParams).filter(([, value]) => value !== undefined && value !== '')
      ) as RecoveryParams;
      // When Android delivers a fresh URL, use that URL as one atomic callback.
      // This prevents stale route parameters from a previous expired link leaking in.
      const recovery: RecoveryParams = url ? incoming : routerValues;

      if (recovery.error || recovery.error_code || recovery.error_description) {
        // Keep the screen able to accept a later, newly requested recovery link.
        handledLink.current = false;
        if (active) {
          setRecoveryReady(false);
          setRecoveryError(recovery.error_description ?? recovery.error_code ?? recovery.error ?? 'The recovery link could not be verified. Request a new one.');
          setCheckingLink(false);
        }
        return;
      }

      // Supabase may return either an implicit-flow token pair or a PKCE
      // authorization code. A PKCE callback commonly contains only ?code=...
      // and does NOT include type=recovery, so do not reject it based on type.
      const hasTokenPair = Boolean(recovery.access_token && recovery.refresh_token);
      const hasAuthCode = Boolean(recovery.code);
      const hasRecoveryTokenHash = Boolean(recovery.token_hash && recovery.type === 'recovery');

      if (!hasTokenPair && !hasAuthCode && !hasRecoveryTokenHash) {
        // A regular signed-in session is not proof of a password-recovery link.
        // Never enable password changes without verifying a recovery callback.
        if (active) {
          setRecoveryReady(false);
          setRecoveryError('Recovery link not verified. Open the newest Reset Password email link on this phone. If it has expired, request a new one.');
          setCheckingLink(false);
        }
        return;
      }

      // Implicit-flow token pairs must explicitly identify a recovery callback.
      if (hasTokenPair && recovery.type !== 'recovery') {
        if (active) {
          setRecoveryReady(false);
          setRecoveryError('This is not a password-recovery link. Request a new Reset Password email.');
          setCheckingLink(false);
        }
        return;
      }

      processingLink.current = true;
      try {
        let session = null;

        if (hasTokenPair && recovery.access_token && recovery.refresh_token) {
          const { data, error } = await supabase.auth.setSession({
            access_token: recovery.access_token,
            refresh_token: recovery.refresh_token,
          });
          if (error) throw error;
          session = data.session;
        } else if (recovery.code) {
          const { data, error } = await supabase.auth.exchangeCodeForSession(recovery.code);
          if (error) throw error;
          session = data.session;
        } else if (recovery.token_hash) {
          const { data, error } = await supabase.auth.verifyOtp({
            token_hash: recovery.token_hash,
            type: 'recovery',
          });
          if (error) throw error;
          session = data.session;
        } else {
          throw new Error('The verified recovery callback did not contain a session. Request a fresh password-reset email and open it on this phone.');
        }

        if (!session) throw new Error('Supabase verified the link but did not return a recovery session.');
        handledLink.current = true;
        if (active) {
          setRecoveryError('');
          setRecoveryReady(true);
        }
      } catch (error) {
        console.error('Unable to establish password recovery session', error);
        if (active) {
          setRecoveryReady(false);
          setRecoveryError(error instanceof Error ? error.message : 'Request a fresh password-reset email and try again.');
        }
      } finally {
        processingLink.current = false;
        if (active) setCheckingLink(false);
      }
    }

    const authListener = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' && session) {
        handledLink.current = true;
        setRecoveryError('');
        setRecoveryReady(true);
        setCheckingLink(false);
      }
    });

    // The root layout captures warm-start URLs before Expo Router mounts this
    // screen. Subscribe first, then consume any URL queued during navigation.
    const recoverySubscription = subscribeToRecoveryUrls((url) => {
      void handleRecoveryUrl(url);
    });
    const pendingRecoveryUrl = consumePendingRecoveryUrl();
    if (pendingRecoveryUrl) void handleRecoveryUrl(pendingRecoveryUrl);

    // Keep a screen-level cold-start fallback in case this route is opened
    // before the root bridge has finished reading the initial URL.
    void Linking.getInitialURL().then((url) => {
      if (!active) return;
      void handleRecoveryUrl(url);
    }).catch((error) => {
      console.warn('Unable to read initial recovery URL', error);
      if (active) setCheckingLink(false);
    });

    // Expo Router may expose callback query parameters separately from Linking.
    if (Object.values(routeParams).some((value) => Boolean(value))) {
      void handleRecoveryUrl(null);
    }

    return () => {
      active = false;
      recoverySubscription();
      authListener.data.subscription.unsubscribe();
    };
  }, [
    code,
    accessToken,
    refreshToken,
    errorDescription,
    callbackError,
    errorCode,
    tokenHash,
    recoveryType,
  ]);

  async function savePassword() {
    if (loading || !recoveryReady) return;

    setLoading(true);
    try {
      // recoveryReady is set only after a recovery callback has been verified.
      // Re-check the persisted session immediately before changing credentials.
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!sessionData.session) {
        setRecoveryReady(false);
        throw new Error('Your recovery session has expired or is unavailable. Request a fresh Reset Password email link.');
      }

      const validation = validatePasswordStrength(password);
      if (!validation.valid) {
        throw new Error(validation.error ?? 'Please choose a stronger password.');
      }
      if (password !== confirmPassword) {
        throw new Error('Your passwords do not match. Enter the same password in both fields.');
      }

      const { data, error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      if (!data.user) throw new Error('Supabase did not confirm the password update.');

      setRecoveryReady(false);
      handledLink.current = true;
      await supabase.auth.signOut({ scope: 'local' });
      Alert.alert('Password updated', 'Your password has been changed. Sign in with your new password.', [
        { text: 'Continue', onPress: () => router.replace({ pathname: '/account', params: { mode: 'login' } }) },
      ]);
    } catch (error) {
      console.error('Unable to update password', error);
      Alert.alert(
        'Unable to update password',
        error instanceof Error ? error.message : 'Please request a new recovery link and try again.',
      );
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
                {recoveryError || 'Your recovery link has not been verified. Open the Reset Password link from your newest email on this phone.'}
              </Text>
            ) : (
              <Text style={styles.subtitle}>Your recovery link is verified. You can now choose a new password.</Text>
            )}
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
            <Pressable style={[styles.button, (!recoveryReady || checkingLink || loading) && styles.disabled]} onPress={() => void savePassword()} disabled={!recoveryReady || checkingLink || loading}>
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

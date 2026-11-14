import { useEffect } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { sanitizeReturnTo } from '../../lib/auth';
import { resolveLanguage, type AuthMode, type OnboardingRole } from '../../lib/translations';

export default function VerifyPhoneScreen() {
  const params = useLocalSearchParams<{
    role?: string;
    mode?: string;
    language?: string;
    returnTo?: string | string[];
  }>();
  const role: OnboardingRole = params.role === 'provider' ? 'provider' : 'customer';
  const mode: AuthMode = params.mode === 'signup' ? 'signup' : 'login';
  const language = resolveLanguage(params.language);
  const returnTo = sanitizeReturnTo(params.returnTo);

  useEffect(() => {
    router.replace({
      pathname: '/account',
      params: { role, mode, language, returnTo: returnTo ?? undefined },
    } as Href);
  }, [language, mode, returnTo, role]);

  return null;
}

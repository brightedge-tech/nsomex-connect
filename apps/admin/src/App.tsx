import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { translate, type Language, type MessageKey } from './lib/i18n';
import { requireSupabase, rpc, supabase, supabaseConfigMissing } from './lib/supabase';
import {
  AuditScreen,
  BookingsScreen,
  CatalogScreen,
  EnquiriesScreen,
  HomepageScreen,
  ListingsScreen,
  MediaScreen,
  OverviewScreen,\n  ProfessionalVerificationScreen,
  PromotionsScreen,
  ReportsScreen,
  RolesScreen,
  SubscriptionsScreen,
} from './screens';

type AdminContext = {
  role: string;
  permissions: string[];
};

type PageKey =
  | 'overview'
  | 'verification'\n  | 'listings'
  | 'catalog'
  | 'homepage'
  | 'media'
  | 'subscriptions'
  | 'promotions'
  | 'bookings'
  | 'enquiries'
  | 'reports'
  | 'roles'
  | 'audit';

type NavItem = {
  key: PageKey;
  label: MessageKey;
  permissions: string[];
};

const navigation: NavItem[] = [
  { key: 'overview', label: 'overview', permissions: ['dashboard:view'] },
  { key: 'verification', label: 'verification', permissions: ['professionals:manage', 'businesses:manage', 'restaurants:manage', 'transport:manage'] },
  {
    key: 'listings',
    label: 'listings',
    permissions: [
      'professionals:manage',
      'businesses:manage',
      'restaurants:manage',
      'transport:manage',
    ],
  },
  { key: 'catalog', label: 'catalog', permissions: ['categories:manage'] },
  { key: 'homepage', label: 'homepage', permissions: ['homepage:manage'] },
  { key: 'media', label: 'media', permissions: ['media:manage'] },
  { key: 'subscriptions', label: 'subscriptions', permissions: ['subscriptions:manage'] },
  { key: 'promotions', label: 'promotions', permissions: ['promotions:manage'] },
  { key: 'bookings', label: 'bookings', permissions: ['bookings:manage'] },
  { key: 'enquiries', label: 'enquiries', permissions: ['enquiries:manage'] },
  { key: 'reports', label: 'reports', permissions: ['reports:manage'] },
  { key: 'roles', label: 'roles', permissions: ['roles:manage'] },
  { key: 'audit', label: 'audit', permissions: ['audit:read'] },
];

export default function App() {
  const [language, setLanguage] = useState<Language>(() =>
    localStorage.getItem('nsomex-admin-language') === 'fr' ? 'fr' : 'en',
  );
  const [session, setSession] = useState<Session | null>(null);
  const [context, setContext] = useState<AdminContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState('');
  const [activePage, setActivePage] = useState<PageKey>('overview');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const t = (key: MessageKey) => translate(language, key);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) setContextError(error.message);
      setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setContext(null);
      setContextError('');
    });
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setContext(null);
      return;
    }
    let active = true;
    setContextLoading(true);
    setContextError('');
    void rpc<AdminContext>('admin_get_console_context')
      .then((value) => {
        if (active) setContext(value);
      })
      .catch((error: unknown) => {
        if (active) {
          setContext(null);
          setContextError(error instanceof Error ? error.message : t('forbidden'));
        }
      })
      .finally(() => {
        if (active) setContextLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  const permittedNavigation = useMemo(
    () =>
      navigation.filter((item) =>
        item.permissions.some((permission) => context?.permissions.includes(permission)),
      ),
    [context],
  );

  useEffect(() => {
    if (
      permittedNavigation.length > 0 &&
      !permittedNavigation.some((item) => item.key === activePage)
    ) {
      setActivePage(permittedNavigation[0].key);
    }
  }, [activePage, permittedNavigation]);

  function setLocale(nextLanguage: Language) {
    localStorage.setItem('nsomex-admin-language', nextLanguage);
    setLanguage(nextLanguage);
  }

  function showNotice(kind: 'success' | 'error', text: string) {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice(null), 5000);
  }

  async function signOut() {
    const { error } = await requireSupabase().auth.signOut();
    if (error) showNotice('error', error.message);
  }

  if (supabaseConfigMissing) {
    return (
      <main className="centered-page">
        <section className="auth-card">
          <Brand />
          <h1>{t('administration')}</h1>
          <p className="muted">
            Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to
            the admin app environment to continue.
          </p>
        </section>
      </main>
    );
  }

  if (!session) {
    return <LoginScreen language={language} setLanguage={setLocale} t={t} />;
  }

  if (contextLoading) {
    return (
      <main className="centered-page">
        <div className="loading-mark" aria-label={t('loading')} />
      </main>
    );
  }

  if (!context) {
    return (
      <main className="centered-page">
        <section className="auth-card">
          <Brand />
          <h1>{t('administration')}</h1>
          <p className="notice error">{contextError || t('forbidden')}</p>
          <div className="button-row">
            <button className="button secondary" onClick={() => window.location.reload()}>
              {t('refresh')}
            </button>
            <button className="button primary" onClick={() => void signOut()}>
              {t('signOut')}
            </button>
          </div>
        </section>
      </main>
    );
  }

  const allowedProviderTypes = [
    ['professionals:manage', 'service_provider'],
    ['businesses:manage', 'business'],
    ['restaurants:manage', 'restaurant'],
    ['transport:manage', 'transportation'],
  ]
    .filter(([permission]) => context.permissions.includes(permission))
    .map(([, providerType]) => providerType);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <p className="sidebar-caption">{t('administration')}</p>
        <nav aria-label={t('administration')}>
          {permittedNavigation.map((item) => (
            <button
              className={`nav-item ${activePage === item.key ? 'selected' : ''}`}
              key={item.key}
              onClick={() => setActivePage(item.key)}
            >
              <span className="nav-indicator" />
              {t(item.label)}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="role-pill">{context.role.replaceAll('_', ' ')}</span>
          <button className="text-button" onClick={() => void signOut()}>
            {t('signOut')}
          </button>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <div>
            <p className="eyebrow">{t('brand')}</p>
            <h1>{t(navigation.find((item) => item.key === activePage)?.label ?? 'overview')}</h1>
          </div>
          <div className="topbar-actions">
            <label className="sr-only" htmlFor="language-select">
              {t('language')}
            </label>
            <select
              id="language-select"
              value={language}
              onChange={(event) => setLocale(event.target.value as Language)}
              className="language-select"
            >
              <option value="en">English</option>
              <option value="fr">Français</option>
            </select>
            <span className="user-chip">{session.user.email}</span>
          </div>
        </header>
        {notice && <p className={`toast ${notice.kind}`}>{notice.text}</p>}
        <main className="page-content">
          {activePage === 'overview' && <OverviewScreen t={t} notify={showNotice} />}
          {activePage === 'verification' && <ProfessionalVerificationScreen t={t} notify={showNotice} />}\n          {activePage === 'listings' && (
            <ListingsScreen
              language={language}
              t={t}
              notify={showNotice}
              allowedProviderTypes={allowedProviderTypes}
            />
          )}
          {activePage === 'catalog' && <CatalogScreen t={t} notify={showNotice} />}
          {activePage === 'homepage' && (
            <HomepageScreen language={language} t={t} notify={showNotice} />
          )}
          {activePage === 'media' && (
            <MediaScreen language={language} t={t} notify={showNotice} />
          )}
          {activePage === 'subscriptions' && (
            <SubscriptionsScreen t={t} notify={showNotice} />
          )}
          {activePage === 'promotions' && (
            <PromotionsScreen language={language} t={t} notify={showNotice} />
          )}
          {activePage === 'bookings' && <BookingsScreen t={t} notify={showNotice} />}
          {activePage === 'enquiries' && <EnquiriesScreen t={t} notify={showNotice} />}
          {activePage === 'reports' && <ReportsScreen t={t} notify={showNotice} />}
          {activePage === 'roles' && <RolesScreen t={t} notify={showNotice} />}
          {activePage === 'audit' && <AuditScreen t={t} />}
        </main>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <div className="brand-lockup">
      <span className="brand-mark">N</span>
      <span>NSOMEX</span>
    </div>
  );
}

function LoginScreen({
  language,
  setLanguage,
  t,
}: {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: MessageKey) => string;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage('');
    try {
      const { error } = await requireSupabase().auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('error'));
    } finally {
      setPending(false);
    }
  }

  async function resetPassword() {
    if (!email.trim()) {
      setMessage(language === 'fr' ? 'Saisissez votre adresse e-mail.' : 'Enter your email address.');
      return;
    }
    setPending(true);
    setMessage('');
    try {
      const { error } = await requireSupabase().auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin,
      });
      if (error) throw error;
      setMessage(
        language === 'fr'
          ? 'Si cette adresse est associée à un compte, un lien de réinitialisation sera envoyé.'
          : 'If the address belongs to an account, a password reset link will be sent.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('error'));
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="centered-page">
      <section className="auth-card">
        <Brand />
        <p className="eyebrow">{t('administration')}</p>
        <h1>{t('signIn')}</h1>
        <p className="muted">
          {language === 'fr'
            ? 'Connectez-vous avec un compte administrateur autorisé.'
            : 'Sign in with an authorized administrator account.'}
        </p>
        <form className="form-stack" onSubmit={(event) => void submit(event)}>
          <label>
            {t('email')}
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            {t('password')}
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {message && <p className="notice error">{message}</p>}
          <button className="button primary wide" disabled={pending}>
            {pending ? t('loading') : t('signIn')}
          </button>
        </form>
        <button className="text-button reset-link" onClick={() => void resetPassword()} disabled={pending}>
          {t('forgotPassword')}
        </button>
        <label className="language-login">
          {t('language')}
          <select
            value={language}
            onChange={(event) => setLanguage(event.target.value as Language)}
          >
            <option value="en">English</option>
            <option value="fr">Français</option>
          </select>
        </label>
      </section>
    </main>
  );
}

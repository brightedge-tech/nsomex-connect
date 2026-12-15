import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { requireSupabase, supabase, supabaseConfigMissing } from './lib/supabase';

type Provider = {
  provider_id: string;
  professional_name: string;
  description: string | null;
  years_experience: number | null;
  avatar_url: string | null;
  availability_status: string | null;
  service_mode: string | null;
  profession_names: string[] | null;
  service_area_labels: string[] | null;
};

type RefOption = { id: string; name: string; iso_alpha_2?: string };

const categories = [
  { key: 'all', icon: '✦', en: 'Explore all', fr: 'Tout explorer' },
  { key: 'home', icon: '⌂', en: 'Home services', fr: 'Services à domicile' },
  { key: 'beauty', icon: '✿', en: 'Beauty & wellness', fr: 'Beauté et bien-être' },
  { key: 'business', icon: '▦', en: 'Business', fr: 'Entreprises' },
  { key: 'food', icon: '♨', en: 'Restaurants', fr: 'Restaurants' },
  { key: 'transport', icon: '↗', en: 'Transport', fr: 'Transport' },
];

export default function App() {
  const [language, setLanguage] = useState<'en' | 'fr'>('en');
  const [query, setQuery] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [role, setRole] = useState<'customer' | 'provider'>('customer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [providerType, setProviderType] = useState('individual');
  const [countries, setCountries] = useState<RefOption[]>([]);
  const [regions, setRegions] = useState<RefOption[]>([]);
  const [cities, setCities] = useState<RefOption[]>([]);
  const [countryId, setCountryId] = useState('');
  const [regionId, setRegionId] = useState('');
  const [cityId, setCityId] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [userEmail, setUserEmail] = useState('');

  const copy = language === 'fr' ? {
    eyebrow: 'DES CONNEXIONS QUI VOUS FONT AVANCER',
    headline: 'Trouvez les bonnes personnes.\nFaites avancer vos projets.',
    sub: 'Découvrez des professionnels, des entreprises, des restaurants et des services de transport de confiance.',
    search: 'Que recherchez-vous aujourd’hui ?', location: 'Ville ou région', explore: 'Explorer',
    categories: 'Explorez par catégorie', featured: 'Des professionnels à découvrir',
    featuredSub: 'Des profils vérifiés, prêts à vous accompagner.', all: 'Voir tous les profils',
    join: 'Rejoignez Connect', joinSub: 'Que vous cherchiez un service ou développiez votre activité, votre prochaine connexion commence ici.',
    customer: 'Je cherche un service', provider: 'Je propose mes services', create: 'Créer un compte',
    signIn: 'Connexion', register: 'Créer un compte', noResults: 'Aucun profil public vérifié pour le moment.',
    loading: 'Chargement des profils…', find: 'Trouver un professionnel', how: 'Une plateforme. De nouvelles opportunités.',
    howSub: 'Connect met en relation les clients et les professionnels dans plusieurs secteurs.',
    trusted: 'Des profils vérifiés', direct: 'Contact direct', local: 'Des services près de vous',
    footer: 'Connecter les personnes, les services et les opportunités.',
  } : {
    eyebrow: 'CONNECTIONS THAT MOVE YOU FORWARD',
    headline: 'Find the right people.\nMove your plans forward.',
    sub: 'Discover trusted professionals, businesses, restaurants and transport services in one place.',
    search: 'What are you looking for today?', location: 'City or region', explore: 'Explore',
    categories: 'Explore by category', featured: 'Professionals to discover',
    featuredSub: 'Verified profiles, ready to help you get things done.', all: 'View all profiles',
    join: 'Join Connect', joinSub: 'Whether you need a service or want to grow your business, your next connection starts here.',
    customer: 'I need a service', provider: 'I offer services', create: 'Create account',
    signIn: 'Sign in', register: 'Create account', noResults: 'No verified public profiles are available yet.',
    loading: 'Loading professionals…', find: 'Find a professional', how: 'One platform. More possibilities.',
    howSub: 'Connect brings customers and professionals together across multiple industries.',
    trusted: 'Verified profiles', direct: 'Direct enquiries', local: 'Services near you',
    footer: 'Connecting people, services and opportunities.',
  };

  async function loadProviders(search = '') {
    if (!supabase) return;
    setLoading(true);
    setLoadError('');
    try {
      const { data, error } = await requireSupabase().rpc('search_public_providers', {
        p_search: search.trim() || null,
        p_page_size: 12,
      });
      if (error) throw error;
      setProviders((data ?? []) as Provider[]);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load public profiles.');
      setProviders([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadProviders(); }, []);
  useEffect(() => {
    if (!supabase || !authOpen || authMode !== 'signup') return;
    void requireSupabase().from('countries').select('id,name,iso_alpha_2').eq('is_active', true).order('name')
      .then(({ data }) => setCountries((data ?? []) as RefOption[]));
  }, [authOpen, authMode]);
  useEffect(() => {
    if (!supabase || !countryId) { setRegions([]); setRegionId(''); setCities([]); setCityId(''); return; }
    void requireSupabase().from('regions').select('id,name').eq('country_id', countryId).eq('is_active', true).order('name')
      .then(({ data }) => setRegions((data ?? []) as RefOption[]));
  }, [countryId]);
  useEffect(() => {
    if (!supabase || !countryId || !regionId) { setCities([]); setCityId(''); return; }
    void requireSupabase().from('cities').select('id,name').eq('country_id', countryId).eq('region_id', regionId).eq('is_active', true).order('name')
      .then(({ data }) => setCities((data ?? []) as RefOption[]));
  }, [countryId, regionId]);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setUserEmail(data.session?.user.email ?? ''));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUserEmail(session?.user.email ?? ''));
    return () => data.subscription.unsubscribe();
  }, []);

  const featured = useMemo(() => providers.slice(0, 6), [providers]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true); setMessage('');
    try {
      if (authMode === 'login') {
        const { error } = await requireSupabase().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
        if (error) throw error;
        setMessage(language === 'fr' ? 'Connexion réussie.' : 'You are signed in.');
        setAuthOpen(false);
      } else {
        if (!firstName.trim() || !lastName.trim() || !phone.trim() || !birthDate || !countryId || !regionId || !cityId) {
          throw new Error(language === 'fr' ? 'Veuillez compléter tous les champs obligatoires.' : 'Please complete all required fields.');
        }
        const { data, error } = await requireSupabase().auth.signUp({
          email: email.trim().toLowerCase(), password,
          options: { data: {
            first_name: firstName.trim(), last_name: lastName.trim(),
            full_name: firstName.trim() + ' ' + lastName.trim(), phone: phone.trim(),
            date_of_birth: birthDate, country_id: countryId, region_id: regionId,
            city_id: cityId, neighborhood_name: null, latitude: null, longitude: null,
            provider_type: role === 'provider' ? providerType : null,
          } },
        });
        if (error) throw error;
        setMessage(data.session
          ? (language === 'fr' ? 'Compte créé. Vous êtes connecté.' : 'Account created. You are signed in.')
          : (language === 'fr' ? 'Vérifiez votre e-mail pour confirmer votre compte.' : 'Check your email to confirm your account.'));
        if (data.session) setAuthOpen(false);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Authentication failed.');
    } finally { setAuthBusy(false); }
  }

  async function signOut() {
    await requireSupabase().auth.signOut();
    setUserEmail('');
  }

  function openAuth(mode: 'login' | 'signup', selectedRole: 'customer' | 'provider' = 'customer') {
    setAuthMode(mode); setRole(selectedRole); setMessage(''); setAuthOpen(true);
  }

  return (
    <div className="site-shell">
      <div className="top-strip"><span>NSOMEX CONNECT</span><span>{language === 'fr' ? 'Une communauté. Des possibilités sans frontières.' : 'One community. Possibilities without borders.'}</span></div>
      <header className="site-header">
        <a className="brand" href="#"><span className="brand-symbol">N</span><span>NSOMEX <b>CONNECT</b></span></a>
        <nav className="desktop-nav"><a href="#categories">{copy.categories}</a><a href="#professionals">{copy.featured}</a><a href="#about">{copy.how}</a></nav>
        <div className="header-actions">
          <button className="language-switch" onClick={() => setLanguage(language === 'en' ? 'fr' : 'en')}>{language === 'en' ? 'EN / FR' : 'FR / EN'}</button>
          {userEmail ? <><span className="signed-user">{userEmail}</span><button className="button button-outline small" onClick={() => void signOut()}>Sign out</button></> :
            <><button className="text-action" onClick={() => openAuth('login')}>{copy.signIn}</button><button className="button button-dark small" onClick={() => openAuth('signup')}>{copy.create}</button></>}
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-glow glow-one" /><div className="hero-glow glow-two" />
          <div className="hero-content">
            <div className="eyebrow"><span />{copy.eyebrow}</div>
            <h1>{copy.headline.split('\n').map((line, i) => <span key={i}>{line}</span>)}</h1>
            <p>{copy.sub}</p>
            <form className="search-panel" onSubmit={(e) => { e.preventDefault(); void loadProviders(query); document.getElementById('professionals')?.scrollIntoView({ behavior: 'smooth' }); }}>
              <label className="search-input"><span>⌕</span><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={copy.search} /></label>
              <button className="button button-gold" type="submit">{copy.explore}<span>↗</span></button>
            </form>
            <div className="hero-footnote"><span>✓</span> {language === 'fr' ? 'Une découverte plus simple. Des connexions plus directes.' : 'Simpler discovery. More meaningful connections.'}</div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="orbit orbit-a" /><div className="orbit orbit-b" />
            <div className="art-card card-main"><div className="art-image"><div className="image-sun" /><div className="image-hill hill-one" /><div className="image-hill hill-two" /><div className="image-person">✦</div></div><div className="art-caption"><span className="verified">✓ Verified community</span><strong>Good work starts with a connection.</strong><small>People · Services · Opportunity</small></div></div>
            <div className="floating-note note-top"><span className="note-icon">✧</span><div><b>Trusted connections</b><small>Built around people</small></div></div>
            <div className="floating-note note-bottom"><span className="note-icon green">↗</span><div><b>More ways to grow</b><small>Across borders and industries</small></div></div>
            <div className="art-stamp">N<span>•</span>C</div>
          </div>
          <div className="hero-bottom"><span>01 / DISCOVER</span><span>CONNECTING GLOBAL OPPORTUNITY</span><span>SCROLL TO EXPLORE ↓</span></div>
        </section>

        <section className="category-section section-wrap" id="categories">
          <div className="section-heading"><div><span className="section-kicker">DISCOVER MORE</span><h2>{copy.categories}</h2></div><p>{language === 'fr' ? 'Tout ce dont vous avez besoin, réuni dans un seul espace.' : 'Everything you need, brought together in one place.'}</p></div>
          <div className="category-grid">
            {categories.map((item, index) => <button key={item.key} className={`category-tile ${activeCategory === item.key ? 'active' : ''}`} onClick={() => { setActiveCategory(item.key); if (item.key === 'all') void loadProviders(); else { setQuery(item.en); void loadProviders(item.en); } }}>
              <span className="category-number">0{index + 1}</span><span className="category-icon">{item.icon}</span><strong>{language === 'fr' ? item.fr : item.en}</strong><span className="category-arrow">↗</span>
            </button>)}
          </div>
        </section>

        <section className="professional-section" id="professionals">
          <div className="section-wrap">
            <div className="section-heading light-heading"><div><span className="section-kicker">THE CONNECT DIRECTORY</span><h2>{copy.featured}</h2><p>{copy.featuredSub}</p></div><button className="button button-light" onClick={() => { setQuery(''); void loadProviders(); }}>{copy.all} <span>↗</span></button></div>
            {supabaseConfigMissing ? <div className="empty-state">{language === 'fr' ? 'La connexion à la base de données doit être configurée.' : 'Connect the Supabase environment variables to load live profiles.'}</div> :
              loading ? <div className="empty-state">{copy.loading}</div> :
              loadError ? <div className="empty-state error-state">{loadError}</div> :
              featured.length ? <div className="provider-grid">{featured.map((provider) => <article className="provider-card" key={provider.provider_id}>
                <div className="provider-avatar">{provider.avatar_url ? <img src={provider.avatar_url} alt="" /> : <span>{provider.professional_name?.slice(0,1)?.toUpperCase() || 'P'}</span>}<i>✓</i></div>
                <div className="provider-info"><div className="provider-status">{provider.availability_status === 'available' ? '● Available' : 'Verified professional'}</div><h3>{provider.professional_name}</h3><p>{provider.profession_names?.join(' · ') || 'Professional services'}</p><small>{provider.service_area_labels?.[0] || 'Location available after connection'}</small></div>
                <div className="provider-card-bottom"><span>{provider.years_experience ? `${provider.years_experience}+ years experience` : 'Trusted provider'}</span><button onClick={() => openAuth('login')}>Contact ↗</button></div>
              </article>)}</div> : <div className="empty-state">{copy.noResults}</div>}
          </div>
        </section>

        <section className="about-section section-wrap" id="about">
          <div className="about-visual"><div className="about-orbit" /><div className="about-monogram">N<span>•</span>C</div><div className="about-visual-label">CONNECTING GLOBAL OPPORTUNITY</div></div>
          <div className="about-copy"><span className="section-kicker">WHY NSOMEX CONNECT</span><h2>{copy.how}</h2><p>{copy.howSub}</p><div className="benefit-list"><div><span>01</span><b>{copy.trusted}</b><small>Discover professionals whose profiles have passed platform verification.</small></div><div><span>02</span><b>{copy.direct}</b><small>Start conversations and enquiries with service providers.</small></div><div><span>03</span><b>{copy.local}</b><small>Find people and services across the places that matter to you.</small></div></div><button className="button button-dark" onClick={() => openAuth('signup')}>{copy.join} <span>↗</span></button></div>
        </section>

        <section className="join-section"><div><span className="section-kicker">YOUR NEXT CONNECTION STARTS HERE</span><h2>{copy.join}</h2><p>{copy.joinSub}</p></div><div className="join-actions"><button className="button button-gold" onClick={() => openAuth('signup', 'customer')}>{copy.customer} ↗</button><button className="button button-light-outline" onClick={() => openAuth('signup', 'provider')}>{copy.provider} ↗</button></div></section>
      </main>

      <footer className="site-footer"><a className="brand brand-footer" href="#"><span className="brand-symbol">N</span><span>NSOMEX <b>CONNECT</b></span></a><p>{copy.footer}</p><span>© {new Date().getFullYear()} NSOMEX CONNECT</span></footer>

      {authOpen && <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setAuthOpen(false); }}><section className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title"><button className="modal-close" onClick={() => setAuthOpen(false)} aria-label="Close">×</button><span className="section-kicker">NSOMEX CONNECT</span><h2 id="auth-title">{authMode === 'login' ? copy.signIn : copy.register}</h2>
        {authMode === 'signup' && <div className="role-choice"><button className={role === 'customer' ? 'selected' : ''} onClick={() => setRole('customer')}>{copy.customer}</button><button className={role === 'provider' ? 'selected' : ''} onClick={() => setRole('provider')}>{copy.provider}</button></div>}
        <form className="auth-form" onSubmit={(e) => void submitAuth(e)}>
          {authMode === 'signup' && <><div className="form-two"><label>First name<input required value={firstName} onChange={(e) => setFirstName(e.target.value)} /></label><label>Last name<input required value={lastName} onChange={(e) => setLastName(e.target.value)} /></label></div><label>Phone number (international format)<input required placeholder="+12025550123" value={phone} onChange={(e) => setPhone(e.target.value)} /></label><label>Date of birth<input required type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} /></label><div className="form-two"><label>Country<select required value={countryId} onChange={(e) => setCountryId(e.target.value)}><option value="">Select country</option>{countries.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>Region / State<select required value={regionId} onChange={(e) => setRegionId(e.target.value)} disabled={!countryId}><option value="">Select region</option>{regions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label></div><label>City<select required value={cityId} onChange={(e) => setCityId(e.target.value)} disabled={!regionId}><option value="">Select city</option>{cities.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>{role === 'provider' && <label>Provider type<select value={providerType} onChange={(e) => setProviderType(e.target.value)}><option value="individual">Individual professional</option><option value="business">Business</option><option value="restaurant">Restaurant</option><option value="transportation">Transport</option></select></label>}</>}
          <label>Email address<input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label><label>Password<input required type="password" minLength={10} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <button className="button button-dark submit-button" disabled={authBusy}>{authBusy ? 'Please wait…' : authMode === 'login' ? copy.signIn : copy.create}</button>
        </form>
        {message && <p className="auth-message">{message}</p>}
        <p className="auth-toggle">{authMode === 'login' ? 'New to NSOMEX Connect?' : 'Already have an account?'} <button onClick={() => { setAuthMode(authMode === 'login' ? 'signup' : 'login'); setMessage(''); }}>{authMode === 'login' ? copy.register : copy.signIn}</button></p>
      </section></div>}
    </div>
  );
}

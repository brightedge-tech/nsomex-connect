import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { rpc, requireSupabase } from './lib/supabase';
import type { Language, MessageKey } from './lib/i18n';
import {
  DataTable,
  LoadingLine,
  Panel,
  StatusPill,
  numberValue,
  value,
  type AdminRow,
  type Notify,
} from './components';

type ScreenProps = {
  t: (key: MessageKey) => string;
  notify: Notify;
};

type LocalizedProps = ScreenProps & { language: Language };

const providerTypes = [
  { value: 'service_provider', en: 'Professionals', fr: 'Professionnels' },
  { value: 'business', en: 'Businesses', fr: 'Entreprises' },
  { value: 'restaurant', en: 'Restaurants', fr: 'Restaurants' },
  { value: 'transportation', en: 'Transport', fr: 'Transport' },
];

const marketplacePlacements = [
  'homepage_featured_professionals',
  'homepage_featured_businesses',
  'homepage_featured_restaurants',
  'homepage_featured_transport',
  'services_discovery',
  'businesses_discovery',
  'restaurants_discovery',
  'transport_discovery',
  'category_pages',
  'search_results',
  'related_recommendations',
];

async function tableRows(
  table: string,
  columns: string,
  orderColumn = 'created_at',
): Promise<AdminRow[]> {
  const { data, error } = await requireSupabase()
    .from(table)
    .select(columns)
    .order(orderColumn, { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as AdminRow[];
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function dateTimeLocal(valueIn: string) {
  if (!valueIn) return '';
  const date = new Date(valueIn);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function OverviewScreen({ t }: ScreenProps) {
  const [metrics, setMetrics] = useState<AdminRow>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    void rpc<AdminRow>('admin_dashboard_metrics')
      .then((data) => {
        if (active) setMetrics(data ?? {});
      })
      .catch((cause: unknown) => {
        if (active) setError(errorText(cause, t('error')));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const labels: Record<string, string> = {
    total_users: 'Total accounts',
    total_professionals: 'Professionals',
    total_businesses: 'Businesses',
    total_restaurants: 'Restaurants',
    total_transport_providers: 'Transport providers',
    total_bookings: 'Bookings',
    pending_bookings: 'Pending bookings',
    new_enquiries: 'New enquiries',
    pending_business_approvals: 'Business approvals',
    pending_professional_approvals: 'Professional approvals',
    active_premium_subscriptions: 'Premium subscriptions',
    active_campaigns: 'Active promotions',
  };
  return (
    <div className="screen-stack">
      {loading && <LoadingLine label={t('loading')} />}
      {error && <p className="notice error">{error}</p>}
      {!loading && !error && (
        <div className="metric-grid">
          {Object.entries(metrics).map(([key, amount]) => (
            <article className="metric-card" key={key}>
              <span>{labels[key] ?? key.replaceAll('_', ' ')}</span>
              <strong>{typeof amount === 'number' ? amount.toLocaleString() : String(amount)}</strong>
            </article>
          ))}
        </div>
      )}
      <Panel title={t('overview')} description="Live operational metrics from the NSOMEX database.">
        <p className="muted">
          {t('language')}: dashboard data refreshes when this page is opened.
        </p>
      </Panel>
    </div>
  );
}

export function BookingsScreen({ t, notify }: ScreenProps) {
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  async function loadBookings() {
    setLoading(true);
    try {
      const bookings = await rpc<AdminRow[]>('admin_list_bookings', {
        p_status: status || null,
        p_search: search.trim() || null,
        p_page_size: 200,
      });
      setRows(bookings ?? []);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBookings();
  }, [status]);

  return (
    <Panel title={t('bookings')} description={t('bookingsDescription')}>
      <div className="filter-row">
        <label>
          {t('status')}
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">{t('all')}</option>
            {[
              'pending',
              'accepted',
              'provider_on_way',
              'arrived',
              'in_progress',
              'provider_completed',
              'completed',
              'cancelled',
              'disputed',
            ].map((item) => (
              <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>
            ))}
          </select>
        </label>
        <label className="grow">
          {t('search')}
          <input value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <button className="button primary align-end" onClick={() => void loadBookings()}>
          {t('search')}
        </button>
      </div>
      {loading ? (
        <LoadingLine label={t('loading')} />
      ) : (
        <DataTable
          rows={rows}
          empty={t('noResults')}
          columns={[
            { key: 'booking_id', label: t('bookingId') },
            { key: 'customer_name', label: t('customer') },
            { key: 'provider_name', label: t('provider') },
            { key: 'service_name', label: t('service') },
            { key: 'status', label: t('status'), render: (row) => <StatusPill status={value(row, 'status')} /> },
            {
              key: 'scheduled_date',
              label: t('startsAt'),
              render: (row) =>
                [value(row, 'scheduled_date'), value(row, 'scheduled_time')]
                  .filter(Boolean)
                  .join(' ') || '—',
            },
            {
              key: 'agreed_price',
              label: t('price'),
              render: (row) =>
                `${value(row, 'agreed_price')} ${value(row, 'currency_code')}`.trim(),
            },
          ]}
        />
      )}
    </Panel>
  );
}

export function ListingsScreen({
  language,
  t,
  notify,
  allowedProviderTypes,
}: LocalizedProps & { allowedProviderTypes: string[] }) {
  const [providerType, setProviderType] = useState(
    () => allowedProviderTypes[0] ?? providerTypes[0].value,
  );
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [categories, setCategories] = useState<AdminRow[]>([]);
  const [selected, setSelected] = useState<AdminRow | null>(null);
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [publicationStatus, setPublicationStatus] = useState('draft');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const relevantCategories = useMemo(
    () => categories.filter((category) => value(category, 'marketplace_type') === providerType),
    [categories, providerType],
  );
  const subcategories = useMemo(
    () => relevantCategories.filter((category) => value(category, 'parent_category_id') === categoryId),
    [categoryId, relevantCategories],
  );

  async function loadListings() {
    setLoading(true);
    try {
      const [listings, categoryRows] = await Promise.all([
        rpc<AdminRow[]>('admin_list_marketplace_providers', {
          p_provider_type: providerType,
          p_search: search || null,
          p_status: status || null,
          p_before_created_at: null,
          p_before_id: null,
          p_page_size: 50,
        }),
        tableRows(
          'service_categories',
          'id,name,name_fr,marketplace_type,parent_category_id,is_active,sort_order',
          'sort_order',
        ),
      ]);
      setRows(listings ?? []);
      setCategories(categoryRows.filter((category) => category.is_active === true));
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadListings();
  }, [providerType, status]);

  function chooseListing(row: AdminRow) {
    setSelected(row);
    setDescription(value(row, 'description'));
    setCategoryId(value(row, 'category_id'));
    setSubcategoryId(value(row, 'subcategory_id'));
    setPublicationStatus(value(row, 'publication_status', 'draft'));
  }

  async function saveListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await rpc<void>('admin_update_marketplace_listing', {
        p_provider_id: value(selected, 'provider_id'),
        p_description: description,
        p_category_id: categoryId || null,
        p_subcategory_id: subcategoryId || null,
        p_publication_status: publicationStatus,
      });
      notify('success', t('saved'));
      setSelected(null);
      await loadListings();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  const typeLabel = (type: string) => {
    const item = providerTypes.find((option) => option.value === type);
    return item ? (language === 'fr' ? item.fr : item.en) : type;
  };

  return (
    <div className="screen-stack">
      <Panel
        title={t('listings')}
        description={language === 'fr'
          ? 'Consultez et modérez les annonces du marketplace.'
          : 'Review and moderate marketplace provider listings.'}
        actions={<button className="button secondary" onClick={() => void loadListings()}>{t('refresh')}</button>}
      >
        <div className="filter-row">
          <label>
            {t('providerType')}
            <select value={providerType} onChange={(event) => setProviderType(event.target.value)}>
              {providerTypes.filter((option) => allowedProviderTypes.includes(option.value)).map((option) => (
                <option key={option.value} value={option.value}>{typeLabel(option.value)}</option>
              ))}
            </select>
          </label>
          <label>
            {t('status')}
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">{language === 'fr' ? 'Tous' : 'All'}</option>
              {['pending', 'under_review', 'verified', 'rejected', 'suspended', 'draft', 'published', 'removed'].map((item) => (
                <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </label>
          <label className="grow">
            {t('search')}
            <input value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <button className="button primary align-end" onClick={() => void loadListings()}>{t('search')}</button>
        </div>
        {loading ? <LoadingLine label={t('loading')} /> : (
          <DataTable
            rows={rows}
            empty={t('noResults')}
            onSelect={chooseListing}
            columns={[
              { key: 'professional_name', label: t('provider') },
              { key: 'provider_type', label: t('providerType'), render: (row) => typeLabel(value(row, 'provider_type')) },
              { key: 'verification_status', label: t('verified'), render: (row) => <StatusPill status={value(row, 'verification_status')} /> },
              { key: 'publication_status', label: t('status'), render: (row) => <StatusPill status={value(row, 'publication_status')} /> },
              { key: 'category_name', label: t('category') },
            ]}
          />
        )}
      </Panel>
      {selected && (
        <Panel title={value(selected, 'professional_name')} description={`${typeLabel(value(selected, 'provider_type'))} · ${value(selected, 'email')}`}>
          <form className="form-grid" onSubmit={(event) => void saveListing(event)}>
            <label className="span-two">
              {t('description')}
              <textarea value={description} maxLength={10000} onChange={(event) => setDescription(event.target.value)} />
            </label>
            <label>
              {t('category')}
              <select value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setSubcategoryId(''); }} required>
                <option value="">{language === 'fr' ? 'Choisir une catégorie' : 'Select a category'}</option>
                {relevantCategories.filter((item) => !value(item, 'parent_category_id')).map((category) => (
                  <option value={value(category, 'id')} key={value(category, 'id')}>
                    {language === 'fr' ? value(category, 'name_fr', value(category, 'name')) : value(category, 'name')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('subcategory')}
              <select value={subcategoryId} onChange={(event) => setSubcategoryId(event.target.value)} disabled={!categoryId}>
                <option value="">{language === 'fr' ? 'Aucune' : 'None'}</option>
                {subcategories.map((category) => (
                  <option value={value(category, 'id')} key={value(category, 'id')}>
                    {language === 'fr' ? value(category, 'name_fr', value(category, 'name')) : value(category, 'name')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('status')}
              <select value={publicationStatus} onChange={(event) => setPublicationStatus(event.target.value)}>
                <option value="draft">{t('draft')}</option>
                <option value="published">{t('published')}</option>
              </select>
            </label>
            <div className="button-row span-two">
              <button type="button" className="button secondary" onClick={() => setSelected(null)}>{t('cancel')}</button>
              <button className="button primary" disabled={saving}>{saving ? t('loading') : t('save')}</button>
            </div>
          </form>
        </Panel>
      )}
    </div>
  );
}

type CatalogEntity = 'category' | 'profession' | 'service';

export function CatalogScreen({ t, notify }: ScreenProps) {
  const [entity, setEntity] = useState<CatalogEntity>('category');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [parents, setParents] = useState<AdminRow[]>([]);
  const [selected, setSelected] = useState<AdminRow | null>(null);
  const [nameEn, setNameEn] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [slug, setSlug] = useState('');
  const [descriptionEn, setDescriptionEn] = useState('');
  const [descriptionFr, setDescriptionFr] = useState('');
  const [parentId, setParentId] = useState('');
  const [marketplaceType, setMarketplaceType] = useState('service_provider');
  const [isActive, setIsActive] = useState(true);
  const [sortOrder, setSortOrder] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function loadCatalog() {
    setLoading(true);
    try {
      const queryTable = entity === 'category' ? 'service_categories' : `${entity === 'profession' ? 'professions' : 'services'}`;
      const queryColumns = entity === 'category'
        ? 'id,name,name_fr,slug,description,description_fr,is_active,sort_order,marketplace_type,parent_category_id'
        : entity === 'profession'
          ? 'id,name,name_fr,slug,description,description_fr,is_active,sort_order,category_id'
          : 'id,name,name_fr,slug,description,description_fr,is_active,sort_order,profession_id';
      const [items, parentItems] = await Promise.all([
        tableRows(queryTable, queryColumns, 'sort_order'),
        entity === 'category'
          ? tableRows('service_categories', 'id,name,name_fr,marketplace_type,parent_category_id,is_active', 'sort_order')
          : entity === 'profession'
            ? tableRows('service_categories', 'id,name,name_fr,marketplace_type,parent_category_id,is_active', 'sort_order')
            : tableRows('professions', 'id,name,name_fr,category_id,is_active', 'sort_order'),
      ]);
      setRows(items);
      setParents(parentItems);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCatalog();
  }, [entity]);

  function resetForm(row: AdminRow | null = null) {
    setSelected(row);
    setNameEn(value(row ?? {}, 'name'));
    setNameFr(value(row ?? {}, 'name_fr'));
    setSlug(value(row ?? {}, 'slug'));
    setDescriptionEn(value(row ?? {}, 'description'));
    setDescriptionFr(value(row ?? {}, 'description_fr'));
    setParentId(value(row ?? {}, entity === 'category' ? 'parent_category_id' : entity === 'profession' ? 'category_id' : 'profession_id'));
    setMarketplaceType(value(row ?? {}, 'marketplace_type', 'service_provider'));
    setIsActive(row ? row.is_active === true : true);
    setSortOrder(numberValue(row ?? {}, 'sort_order'));
  }

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await rpc<string>('admin_save_marketplace_catalog_item', {
        p_entity: entity,
        p_id: selected ? value(selected, 'id') : null,
        p_parent_id: parentId || null,
        p_marketplace_type: entity === 'category' ? marketplaceType : 'service_provider',
        p_name_en: nameEn,
        p_name_fr: nameFr,
        p_slug: slug,
        p_description_en: descriptionEn,
        p_description_fr: descriptionFr,
        p_is_active: isActive,
        p_sort_order: sortOrder,
      });
      notify('success', t('saved'));
      resetForm();
      await loadCatalog();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  const parentOptions = parents.filter((parent) => {
    if (entity === 'category') return value(parent, 'marketplace_type') === marketplaceType && !value(parent, 'parent_category_id');
    if (!parent.is_active) return false;
    if (entity === 'profession') return value(parent, 'marketplace_type') === 'service_provider' && !value(parent, 'parent_category_id');
    return true;
  });

  return (
    <div className="screen-stack">
      <Panel title={t('catalog')} actions={<button className="button secondary" onClick={() => resetForm()}>{t('create')}</button>}>
        <div className="filter-row">
          <label>
            {t('catalog')}
            <select value={entity} onChange={(event) => { setEntity(event.target.value as CatalogEntity); resetForm(); }}>
              <option value="category">Category</option>
              <option value="profession">Profession</option>
              <option value="service">Service</option>
            </select>
          </label>
        </div>
        {loading ? <LoadingLine label={t('loading')} /> : (
          <DataTable
            rows={rows}
            empty={t('noResults')}
            onSelect={resetForm}
            columns={[
              { key: 'name', label: t('titleEnglish') },
              { key: 'name_fr', label: t('titleFrench') },
              { key: 'slug', label: 'Slug' },
              { key: 'is_active', label: t('active'), render: (row) => <StatusPill status={row.is_active === true ? t('active') : t('inactive')} /> },
              { key: 'sort_order', label: t('priority') },
            ]}
          />
        )}
      </Panel>
      <Panel title={selected ? `${t('save')}: ${nameEn}` : t('create')}>
        <form className="form-grid" onSubmit={(event) => void saveItem(event)}>
          <label>
            {t('titleEnglish')}
            <input value={nameEn} onChange={(event) => setNameEn(event.target.value)} required maxLength={200} />
          </label>
          <label>
            {t('titleFrench')}
            <input value={nameFr} onChange={(event) => setNameFr(event.target.value)} required maxLength={200} />
          </label>
          <label>
            Slug
            <input value={slug} onChange={(event) => setSlug(event.target.value)} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
          </label>
          {entity === 'category' && (
            <label>
              {t('providerType')}
              <select value={marketplaceType} onChange={(event) => setMarketplaceType(event.target.value)}>
                {providerTypes.map((type) => <option value={type.value} key={type.value}>{type.en}</option>)}
              </select>
            </label>
          )}
          {entity !== 'category' && (
            <label>
              {entity === 'profession' ? t('category') : 'Profession'}
              <select value={parentId} onChange={(event) => setParentId(event.target.value)} required>
                <option value="">{languagePlaceholder(entity)}</option>
                {parentOptions.map((parent) => (
                  <option value={value(parent, 'id')} key={value(parent, 'id')}>{value(parent, 'name')}</option>
                ))}
              </select>
            </label>
          )}
          {entity === 'category' && (
            <label>
              Parent category
              <select value={parentId} onChange={(event) => setParentId(event.target.value)}>
                <option value="">None</option>
                {parentOptions.map((parent) => <option value={value(parent, 'id')} key={value(parent, 'id')}>{value(parent, 'name')}</option>)}
              </select>
            </label>
          )}
          <label className="span-two">
            {t('descriptionEnglish')}
            <textarea value={descriptionEn} onChange={(event) => setDescriptionEn(event.target.value)} maxLength={5000} />
          </label>
          <label className="span-two">
            {t('descriptionFrench')}
            <textarea value={descriptionFr} onChange={(event) => setDescriptionFr(event.target.value)} maxLength={5000} />
          </label>
          <label>
            {t('priority')}
            <input type="number" min="0" max="100000" value={sortOrder} onChange={(event) => setSortOrder(Number(event.target.value))} />
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />
            {t('active')}
          </label>
          <div className="button-row span-two">
            <button type="button" className="button secondary" onClick={() => resetForm()}>{t('cancel')}</button>
            <button className="button primary" disabled={saving}>{saving ? t('loading') : t('save')}</button>
          </div>
        </form>
      </Panel>
    </div>
  );
}

function languagePlaceholder(entity: CatalogEntity) {
  if (entity === 'profession') return 'Select category';
  return 'Select profession';
}

export function HomepageScreen({ language, t, notify }: LocalizedProps) {
  const [cards, setCards] = useState<AdminRow[]>([]);
  const [sections, setSections] = useState<AdminRow[]>([]);
  const [banners, setBanners] = useState<AdminRow[]>([]);
  const [media, setMedia] = useState<AdminRow[]>([]);
  const [selectedCard, setSelectedCard] = useState<AdminRow | null>(null);
  const [selectedSection, setSelectedSection] = useState<AdminRow | null>(null);
  const [selectedBanner, setSelectedBanner] = useState<AdminRow | null>(null);
  const [titleEn, setTitleEn] = useState('');
  const [titleFr, setTitleFr] = useState('');
  const [descriptionEn, setDescriptionEn] = useState('');
  const [descriptionFr, setDescriptionFr] = useState('');
  const [cardImageId, setCardImageId] = useState('');
  const [cardFile, setCardFile] = useState<File | null>(null);
  const [cardPreviewUrl, setCardPreviewUrl] = useState('');
  const [visible, setVisible] = useState(true);
  const [sortOrder, setSortOrder] = useState(0);
  const [sectionTitleEn, setSectionTitleEn] = useState('');
  const [sectionTitleFr, setSectionTitleFr] = useState('');
  const [sectionVisible, setSectionVisible] = useState(true);
  const [sectionSortOrder, setSectionSortOrder] = useState(0);
  const [bannerTitleEn, setBannerTitleEn] = useState('');
  const [bannerTitleFr, setBannerTitleFr] = useState('');
  const [bannerDescriptionEn, setBannerDescriptionEn] = useState('');
  const [bannerDescriptionFr, setBannerDescriptionFr] = useState('');
  const [bannerImageId, setBannerImageId] = useState('');
  const [bannerTargetPath, setBannerTargetPath] = useState('');
  const [bannerVisible, setBannerVisible] = useState(true);
  const [bannerPublished, setBannerPublished] = useState(false);
  const [bannerSortOrder, setBannerSortOrder] = useState(0);
  const [featuredSection, setFeaturedSection] = useState('nearby_professionals');
  const [featuredProviderId, setFeaturedProviderId] = useState('');
  const [featuredActive, setFeaturedActive] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function loadHomepage() {
    setLoading(true);
    try {
      const [cardRows, sectionRows, bannerRows, mediaRows] = await Promise.all([
        tableRows('homepage_domain_cards', '*', 'sort_order'),
        tableRows('homepage_sections', '*', 'sort_order'),
        tableRows('homepage_banners', '*', 'sort_order'),
        tableRows('admin_media_assets', 'id,storage_path,title,alt_text_en,alt_text_fr', 'created_at'),
      ]);
      setCards(cardRows);
      setSections(sectionRows);
      setBanners(bannerRows);
      setMedia(mediaRows);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadHomepage();
  }, []);

  function editCard(card: AdminRow) {
    setSelectedCard(card);
    setTitleEn(value(card, 'title_en'));
    setTitleFr(value(card, 'title_fr'));
    setDescriptionEn(value(card, 'description_en'));
    setDescriptionFr(value(card, 'description_fr'));
    setCardImageId(value(card, 'image_asset_id'));
    if (cardPreviewUrl) URL.revokeObjectURL(cardPreviewUrl);
    setCardPreviewUrl('');
    setCardFile(null);
    setVisible(card.is_visible === true);
    setSortOrder(numberValue(card, 'sort_order'));
  }

  function editSection(section: AdminRow) {
    setSelectedSection(section);
    setSectionTitleEn(value(section, 'title_en'));
    setSectionTitleFr(value(section, 'title_fr'));
    setSectionVisible(section.is_visible === true);
    setSectionSortOrder(numberValue(section, 'sort_order'));
  }

  function editBanner(banner: AdminRow | null) {
    setSelectedBanner(banner ?? {});
    setBannerTitleEn(value(banner ?? {}, 'title_en'));
    setBannerTitleFr(value(banner ?? {}, 'title_fr'));
    setBannerDescriptionEn(value(banner ?? {}, 'description_en'));
    setBannerDescriptionFr(value(banner ?? {}, 'description_fr'));
    setBannerImageId(value(banner ?? {}, 'image_asset_id'));
    setBannerTargetPath(value(banner ?? {}, 'target_path'));
    setBannerVisible(banner ? banner.is_visible === true : true);
    setBannerPublished(banner?.is_published === true);
    setBannerSortOrder(numberValue(banner ?? {}, 'sort_order'));
  }

  function chooseCardImage(file: File | null) {
    if (cardPreviewUrl) URL.revokeObjectURL(cardPreviewUrl);
    setCardFile(file);
    setCardPreviewUrl(file ? URL.createObjectURL(file) : '');
  }

  async function saveCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedCard) return;
    setSaving(true);
    try {
      let nextImageId = cardImageId || null;
      if (cardFile) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(cardFile.type) || cardFile.size > 10 * 1024 * 1024) {
          throw new Error(language === 'fr'
            ? 'Choisissez une image JPEG, PNG ou WebP de 10 Mo maximum.'
            : 'Choose a JPEG, PNG or WebP image up to 10 MB.');
        }
        const extension = cardFile.type === 'image/jpeg' ? 'jpg' : cardFile.type === 'image/png' ? 'png' : 'webp';
        const path = `assets/${crypto.randomUUID()}.${extension}`;
        const storage = requireSupabase().storage.from('admin-public-media');
        const { error: uploadError } = await storage.upload(path, cardFile, {
          cacheControl: '3600', contentType: cardFile.type, upsert: false,
        });
        if (uploadError) throw new Error(uploadError.message);
        try {
          nextImageId = await rpc<string>('admin_register_media_asset', {
            p_storage_path: path,
            p_title: titleEn.trim(),
            p_alt_text_en: titleEn.trim(),
            p_alt_text_fr: titleFr.trim(),
            p_mime_type: cardFile.type,
            p_byte_size: cardFile.size,
          });
        } catch (registrationError) {
          const { error: cleanupError } = await storage.remove([path]);
          const cleanupNote = cleanupError ? ` Uploaded file cleanup failed: ${cleanupError.message}` : '';
          throw new Error(`${errorText(registrationError, t('error'))}${cleanupNote}`);
        }
      }
      await rpc<void>('admin_save_homepage_card', {
        p_card_key: value(selectedCard, 'card_key'),
        p_title_en: titleEn,
        p_title_fr: titleFr,
        p_description_en: descriptionEn,
        p_description_fr: descriptionFr,
        p_image_asset_id: nextImageId,
        p_is_visible: visible,
        p_sort_order: sortOrder,
      });
      notify('success', t('saved'));
      if (cardPreviewUrl) URL.revokeObjectURL(cardPreviewUrl);
      setCardPreviewUrl('');
      setCardFile(null);
      setCardImageId(nextImageId ?? '');
      await loadHomepage();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  async function saveSection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSection) return;
    setSaving(true);
    try {
      await rpc<void>('admin_save_homepage_section', {
        p_section_key: value(selectedSection, 'section_key'),
        p_title_en: sectionTitleEn,
        p_title_fr: sectionTitleFr,
        p_is_visible: sectionVisible,
        p_sort_order: sectionSortOrder,
      });
      notify('success', t('saved'));
      setSelectedSection(null);
      await loadHomepage();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  async function saveBanner(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await rpc<string>('admin_save_homepage_banner', {
        p_id: value(selectedBanner ?? {}, 'id') || null,
        p_title_en: bannerTitleEn,
        p_title_fr: bannerTitleFr,
        p_description_en: bannerDescriptionEn,
        p_description_fr: bannerDescriptionFr,
        p_image_asset_id: bannerImageId || null,
        p_target_path: bannerTargetPath.trim() || null,
        p_is_visible: bannerVisible,
        p_is_published: bannerPublished,
        p_sort_order: bannerSortOrder,
      });
      notify('success', t('saved'));
      setSelectedBanner(null);
      await loadHomepage();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  async function setFeatured(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await rpc<void>('admin_set_homepage_featured_profile', {
        p_section_key: featuredSection,
        p_provider_id: featuredProviderId,
        p_is_active: featuredActive,
        p_sort_order: sortOrder,
      });
      notify('success', t('saved'));
      setFeaturedProviderId('');
      await loadHomepage();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  const selectedCardMedia = media.find((item) => value(item, 'id') === cardImageId);
  const selectedCardImageUrl = cardPreviewUrl || (selectedCardMedia
    ? requireSupabase().storage.from('admin-public-media').getPublicUrl(value(selectedCardMedia, 'storage_path')).data.publicUrl
    : '');

  return (
    <div className="screen-stack">
      <Panel title={t('homepage')} description={language === 'fr' ? 'Gérez les cartes bilingues, les images, les sections et les profils mis en avant.' : 'Manage bilingual home cards, upload and preview images, sections and featured profiles.'}>
        {loading ? <LoadingLine label={t('loading')} /> : (
          <DataTable
            rows={cards}
            empty={t('noResults')}
            onSelect={editCard}
            columns={[
              { key: 'card_key', label: 'Card' },
              { key: 'title_en', label: t('titleEnglish') },
              { key: 'title_fr', label: t('titleFrench') },
              { key: 'is_visible', label: t('status'), render: (row) => <StatusPill status={row.is_visible === true ? t('active') : t('inactive')} /> },
            ]}
          />
        )}
      </Panel>
      {selectedCard && (
        <Panel title={`${t('homepage')}: ${value(selectedCard, 'card_key')}`}>
          <form className="form-grid" onSubmit={(event) => void saveCard(event)}>
            <label>{t('titleEnglish')}<input value={titleEn} onChange={(event) => setTitleEn(event.target.value)} required /></label>
            <label>{t('titleFrench')}<input value={titleFr} onChange={(event) => setTitleFr(event.target.value)} required /></label>
            <label className="span-two">{t('descriptionEnglish')}<textarea value={descriptionEn} onChange={(event) => setDescriptionEn(event.target.value)} required /></label>
            <label className="span-two">{t('descriptionFrench')}<textarea value={descriptionFr} onChange={(event) => setDescriptionFr(event.target.value)} required /></label>
            <label>
              {language === 'fr' ? 'Choisir une image existante' : 'Choose an existing image'}
              <select value={cardImageId} onChange={(event) => { chooseCardImage(null); setCardImageId(event.target.value); }}>
                <option value="">{language === 'fr' ? 'Image par défaut de l’application' : 'Use the mobile app’s default image'}</option>
                {media.map((item) => <option value={value(item, 'id')} key={value(item, 'id')}>{value(item, 'title')}</option>)}
              </select>
            </label>
            <label>
              {language === 'fr' ? 'Téléverser une nouvelle image' : 'Upload a new image'}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseCardImage(event.target.files?.[0] ?? null)} />
              <small>{language === 'fr' ? 'JPEG, PNG ou WebP · 10 Mo maximum. L’image sera enregistrée et publiée avec cette carte.' : 'JPEG, PNG or WebP · up to 10 MB. The image will be saved and published with this card.'}</small>
            </label>
            {selectedCardImageUrl ? (
              <div className="span-two">
                <p className="eyebrow">{language === 'fr' ? 'Aperçu de l’image' : 'Image preview'}</p>
                <img src={selectedCardImageUrl} alt={language === 'fr' ? titleFr : titleEn} style={{ display: 'block', width: '100%', maxWidth: 520, maxHeight: 220, objectFit: 'cover', borderRadius: 12 }} />
              </div>
            ) : null}
            <label>{t('priority')}<input type="number" min="0" max="100000" value={sortOrder} onChange={(event) => setSortOrder(Number(event.target.value))} /></label>
            <label className="checkbox-label"><input type="checkbox" checked={visible} onChange={(event) => setVisible(event.target.checked)} />{t('active')}</label>
            <div className="button-row span-two">
              <button type="button" className="button secondary" onClick={() => setSelectedCard(null)}>{t('cancel')}</button>
              <button className="button primary" disabled={saving}>{saving ? t('loading') : t('save')}</button>
            </div>
          </form>
        </Panel>
      )}
      <Panel title={language === 'fr' ? 'Sections de la page d’accueil' : 'Homepage sections'}>
        <DataTable
          rows={sections}
          empty={t('noResults')}
          onSelect={editSection}
          columns={[
            { key: 'section_key', label: t('placement') },
            { key: 'title_en', label: t('titleEnglish') },
            { key: 'title_fr', label: t('titleFrench') },
            {
              key: 'is_visible',
              label: t('status'),
              render: (row) => <StatusPill status={row.is_visible === true ? t('active') : t('inactive')} />,
            },
          ]}
        />
      </Panel>
      {selectedSection && (
        <Panel title={`${language === 'fr' ? 'Modifier la section' : 'Edit section'}: ${value(selectedSection, 'section_key')}`}>
          <form className="form-grid" onSubmit={(event) => void saveSection(event)}>
            <label>{t('titleEnglish')}<input value={sectionTitleEn} onChange={(event) => setSectionTitleEn(event.target.value)} required /></label>
            <label>{t('titleFrench')}<input value={sectionTitleFr} onChange={(event) => setSectionTitleFr(event.target.value)} required /></label>
            <label>{t('priority')}<input type="number" min="0" max="100000" value={sectionSortOrder} onChange={(event) => setSectionSortOrder(Number(event.target.value))} /></label>
            <label className="checkbox-label"><input type="checkbox" checked={sectionVisible} onChange={(event) => setSectionVisible(event.target.checked)} />{t('active')}</label>
            <div className="button-row span-two">
              <button type="button" className="button secondary" onClick={() => setSelectedSection(null)}>{t('cancel')}</button>
              <button className="button primary" disabled={saving}>{saving ? t('loading') : t('save')}</button>
            </div>
          </form>
        </Panel>
      )}
      <Panel title={language === 'fr' ? 'Mettre un prestataire à la une' : 'Feature a provider'}>
        <form className="form-grid" onSubmit={(event) => void setFeatured(event)}>
          <label>
            {t('placement')}
            <select value={featuredSection} onChange={(event) => setFeaturedSection(event.target.value)}>
              <option value="nearby_professionals">Nearby professionals</option>
              <option value="featured_businesses">Featured businesses</option>
              <option value="featured_restaurants">Featured restaurants</option>
              <option value="featured_transport">Featured transport</option>
            </select>
          </label>
          <label>{t('providerId')}<input value={featuredProviderId} onChange={(event) => setFeaturedProviderId(event.target.value)} required /></label>
          <label>{t('priority')}<input type="number" min="0" max="100000" value={sortOrder} onChange={(event) => setSortOrder(Number(event.target.value))} /></label>
          <label className="checkbox-label"><input type="checkbox" checked={featuredActive} onChange={(event) => setFeaturedActive(event.target.checked)} />{t('active')}</label>
          <button className="button primary span-two" disabled={saving}>{saving ? t('loading') : t('save')}</button>
        </form>
      </Panel>
      <Panel
        title={language === 'fr' ? 'Bannières de la page d’accueil' : 'Homepage banners'}
        actions={<button className="button secondary" onClick={() => editBanner(null)}>{t('create')}</button>}
      >
        <DataTable
          rows={banners}
          empty={t('noResults')}
          onSelect={editBanner}
          columns={[
            { key: 'title_en', label: t('titleEnglish') },
            { key: 'target_path', label: language === 'fr' ? 'Destination' : 'Destination' },
            {
              key: 'is_published',
              label: t('status'),
              render: (row) => <StatusPill status={row.is_published === true && row.is_visible === true ? t('published') : t('draft')} />,
            },
          ]}
        />
      </Panel>
      {selectedBanner && (
        <Panel title={language === 'fr' ? 'Modifier la bannière' : 'Edit homepage banner'}>
          <form className="form-grid" onSubmit={(event) => void saveBanner(event)}>
            <label>{t('titleEnglish')}<input value={bannerTitleEn} onChange={(event) => setBannerTitleEn(event.target.value)} required /></label>
            <label>{t('titleFrench')}<input value={bannerTitleFr} onChange={(event) => setBannerTitleFr(event.target.value)} required /></label>
            <label className="span-two">{t('descriptionEnglish')}<textarea value={bannerDescriptionEn} onChange={(event) => setBannerDescriptionEn(event.target.value)} required /></label>
            <label className="span-two">{t('descriptionFrench')}<textarea value={bannerDescriptionFr} onChange={(event) => setBannerDescriptionFr(event.target.value)} required /></label>
            <label>
              {t('image')}
              <select value={bannerImageId} onChange={(event) => setBannerImageId(event.target.value)}>
                <option value="">{language === 'fr' ? 'Aucune image' : 'No image'}</option>
                {media.map((item) => <option value={value(item, 'id')} key={value(item, 'id')}>{value(item, 'title')}</option>)}
              </select>
            </label>
            <label>{language === 'fr' ? 'Chemin de destination' : 'Target path'}<input value={bannerTargetPath} onChange={(event) => setBannerTargetPath(event.target.value)} placeholder="/providers" /></label>
            <label>{t('priority')}<input type="number" min="0" max="100000" value={bannerSortOrder} onChange={(event) => setBannerSortOrder(Number(event.target.value))} /></label>
            <label className="checkbox-label"><input type="checkbox" checked={bannerVisible} onChange={(event) => setBannerVisible(event.target.checked)} />{t('active')}</label>
            <label className="checkbox-label"><input type="checkbox" checked={bannerPublished} onChange={(event) => setBannerPublished(event.target.checked)} />{t('publish')}</label>
            <div className="button-row span-two">
              <button type="button" className="button secondary" onClick={() => setSelectedBanner(null)}>{t('cancel')}</button>
              <button className="button primary" disabled={saving}>{saving ? t('loading') : t('save')}</button>
            </div>
          </form>
        </Panel>
      )}
    </div>
  );
}

export function MediaScreen({ language, t, notify }: LocalizedProps) {
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [altEn, setAltEn] = useState('');
  const [altFr, setAltFr] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const bucketName = 'admin-public-media';

  async function loadMedia() {
    setLoading(true);
    try {
      setRows(await tableRows('admin_media_assets', '*', 'created_at'));
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void loadMedia(); }, []);

  async function uploadMedia(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
      notify(
        'error',
        language === 'fr'
          ? 'Choisissez une image JPEG, PNG ou WebP de 10 Mo maximum.'
          : 'Choose a JPEG, PNG or WebP image up to 10 MB.',
      );
      return;
    }
    setSaving(true);
    const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp';
    const path = `assets/${crypto.randomUUID()}.${extension}`;
    const storage = requireSupabase().storage.from(bucketName);
    try {
      const { error } = await storage.upload(path, file, {
        cacheControl: '3600',
        contentType: file.type,
        upsert: false,
      });
      if (error) throw new Error(error.message);
      try {
        await rpc<string>('admin_register_media_asset', {
          p_storage_path: path,
          p_title: title,
          p_alt_text_en: altEn,
          p_alt_text_fr: altFr,
          p_mime_type: file.type,
          p_byte_size: file.size,
        });
      } catch (registrationError) {
        const { error: cleanupError } = await storage.remove([path]);
        const cleanupNote = cleanupError ? ` Uploaded file cleanup failed: ${cleanupError.message}` : '';
        throw new Error(`${errorText(registrationError, t('error'))}${cleanupNote}`);
      }
      notify('success', t('saved'));
      setFile(null);
      setTitle('');
      setAltEn('');
      setAltFr('');
      await loadMedia();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  async function deleteMedia(id: string) {
    const confirmation =
      language === 'fr'
        ? 'Supprimer ce média ? Les éléments utilisés sur la page d’accueil ne peuvent pas être supprimés.'
        : 'Delete this media asset? Assets referenced by homepage content cannot be removed.';
    if (!window.confirm(confirmation)) return;
    setSaving(true);
    try {
      const path = await rpc<string>('admin_delete_media_asset', { p_asset_id: id });
      const { error } = await requireSupabase().storage.from(bucketName).remove([path]);
      if (error) throw new Error(`Metadata was deleted, but the stored image could not be removed: ${error.message}`);
      notify('success', t('saved'));
      await loadMedia();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="screen-stack">
      <Panel
        title={t('media')}
        description={
          language === 'fr'
            ? 'Médias publics de la page d’accueil. Images JPEG, PNG ou WebP jusqu’à 10 Mo.'
            : 'Public homepage assets. JPEG, PNG or WebP images up to 10 MB.'
        }
      >
        <form className="form-grid" onSubmit={(event) => void uploadMedia(event)}>
          <label className="span-two">{t('image')}<input type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          <label>{t('fileTitle')}<input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} /></label>
          <label>{t('altEnglish')}<input value={altEn} onChange={(event) => setAltEn(event.target.value)} required maxLength={500} /></label>
          <label>{t('altFrench')}<input value={altFr} onChange={(event) => setAltFr(event.target.value)} required maxLength={500} /></label>
          <div className="button-row span-two">
            <button className="button primary" disabled={saving || !file}>{saving ? t('loading') : t('uploadImage')}</button>
          </div>
        </form>
      </Panel>
      <Panel title={languageTitle(t('media'))} actions={<button className="button secondary" onClick={() => void loadMedia()}>{t('refresh')}</button>}>
        {loading ? <LoadingLine label={t('loading')} /> : rows.length === 0 ? (
          <p className="empty-state">{t('noResults')}</p>
        ) : (
          <div className="media-grid">
            {rows.map((row) => {
              const { data } = requireSupabase().storage.from(bucketName).getPublicUrl(value(row, 'storage_path'));
              return (
                <article className="media-card" key={value(row, 'id')}>
                  <img src={data.publicUrl} alt={value(row, 'alt_text_en')} loading="lazy" />
                  <div className="media-meta"><strong>{value(row, 'title')}</strong><small>{value(row, 'mime_type')} · {Math.ceil(numberValue(row, 'byte_size') / 1024)} KB</small></div>
                  <button className="button danger small" onClick={() => void deleteMedia(value(row, 'id'))} disabled={saving}>{t('delete')}</button>
                </article>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

function languageTitle(valueIn: string) {
  return valueIn;
}

export function SubscriptionsScreen({ t, notify }: ScreenProps) {
  const [plans, setPlans] = useState<AdminRow[]>([]);
  const [assignments, setAssignments] = useState<AdminRow[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<AdminRow | null>(null);
  const [code, setCode] = useState('');
  const [type, setType] = useState('service_provider');
  const [tier, setTier] = useState('free');
  const [nameEn, setNameEn] = useState('');
  const [nameFr, setNameFr] = useState('');
  const [price, setPrice] = useState('0');
  const [currency, setCurrency] = useState('XAF');
  const [interval, setInterval] = useState('year');
  const [isActive, setIsActive] = useState(false);
  const [providerId, setProviderId] = useState('');
  const [planId, setPlanId] = useState('');
  const [startsAt, setStartsAt] = useState(dateTimeLocal(new Date().toISOString()));
  const [expiresAt, setExpiresAt] = useState(dateTimeLocal(new Date(Date.now() + 365 * 86400000).toISOString()));
  const [paymentStatus, setPaymentStatus] = useState('not_applicable');
  const [verifiedSubscriptionId, setVerifiedSubscriptionId] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  async function loadSubscriptions() {
    setLoading(true);
    try {
      const [planRows, assignmentRows] = await Promise.all([
        rpc<AdminRow[]>('admin_list_subscription_plans'),
        rpc<AdminRow[]>('admin_list_provider_subscriptions', { p_search: null }),
      ]);
      setPlans(planRows ?? []);
      setAssignments(assignmentRows ?? []);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void loadSubscriptions(); }, []);

  function editPlan(plan: AdminRow) {
    setSelectedPlan(plan);
    setCode(value(plan, 'code'));
    setType(value(plan, 'provider_type'));
    setTier(value(plan, 'plan_tier'));
    setNameEn(value(plan, 'name_en'));
    setNameFr(value(plan, 'name_fr'));
    setPrice(value(plan, 'price_amount', '0'));
    setCurrency(value(plan, 'currency_code', 'XAF'));
    setInterval(value(plan, 'billing_interval', 'year'));
    setIsActive(plan.is_active === true);
  }

  async function savePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await rpc<string>('admin_save_subscription_plan', {
        p_id: selectedPlan ? value(selectedPlan, 'id') : null,
        p_code: code,
        p_provider_type: type,
        p_plan_tier: tier,
        p_name_en: nameEn,
        p_name_fr: nameFr,
        p_description_en: null,
        p_description_fr: null,
        p_price_amount: price === '' ? null : Number(price),
        p_currency_code: currency,
        p_billing_interval: interval,
        p_is_active: isActive,
      });
      notify('success', t('saved'));
      setSelectedPlan(null);
      await loadSubscriptions();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  async function assignPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await rpc<string>('admin_assign_provider_subscription', {
        p_provider_id: providerId,
        p_plan_id: planId,
        p_starts_at: new Date(startsAt).toISOString(),
        p_expires_at: new Date(expiresAt).toISOString(),
        p_status: 'active',
        p_payment_status: paymentStatus,
        p_verified_annual_subscription_id: verifiedSubscriptionId || null,
      });
      notify('success', t('saved'));
      setProviderId('');
      setVerifiedSubscriptionId('');
      await loadSubscriptions();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="screen-stack">
      <Panel title={languageTitle(t('subscriptions'))} actions={<button className="button secondary" onClick={() => void loadSubscriptions()}>{t('refresh')}</button>}>
        {loading ? <LoadingLine label={t('loading')} /> : (
          <DataTable
            rows={plans}
            empty={t('noResults')}
            onSelect={editPlan}
            columns={[
              { key: 'name_en', label: t('plan') },
              { key: 'code', label: t('planCode') },
              { key: 'provider_type', label: t('providerType') },
              { key: 'plan_tier', label: t('planTier'), render: (row) => <StatusPill status={value(row, 'plan_tier')} /> },
              { key: 'price_amount', label: t('price'), render: (row) => `${value(row, 'price_amount', '—')} ${value(row, 'currency_code')}` },
              { key: 'is_active', label: t('status'), render: (row) => <StatusPill status={row.is_active === true ? t('active') : t('inactive')} /> },
            ]}
          />
        )}
      </Panel>
      <Panel title={selectedPlan ? `${t('save')}: ${nameEn}` : `${t('create')} ${t('plan').toLowerCase()}`}>
        <form className="form-grid" onSubmit={(event) => void savePlan(event)}>
          <label>{t('planCode')}<input value={code} onChange={(event) => setCode(event.target.value)} required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></label>
          <label>{t('providerType')}<select value={type} onChange={(event) => setType(event.target.value)}>{providerTypes.map((option) => <option value={option.value} key={option.value}>{option.en}</option>)}</select></label>
          <label>{t('planTier')}<select value={tier} onChange={(event) => setTier(event.target.value)}>{['free', 'premium', 'custom'].map((item) => <option value={item} key={item}>{item}</option>)}</select></label>
          <label>{t('titleEnglish')}<input value={nameEn} onChange={(event) => setNameEn(event.target.value)} required /></label>
          <label>{t('titleFrench')}<input value={nameFr} onChange={(event) => setNameFr(event.target.value)} required /></label>
          <label>{t('price')}<input type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
          <label>{t('currency')}<input value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} maxLength={3} required /></label>
          <label>{t('interval')}<select value={interval} onChange={(event) => setInterval(event.target.value)}>{['month', 'year', 'custom'].map((item) => <option value={item} key={item}>{item}</option>)}</select></label>
          <label className="checkbox-label"><input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />{t('active')}</label>
          <div className="button-row span-two">
            <button type="button" className="button secondary" onClick={() => setSelectedPlan(null)}>{t('cancel')}</button>
            <button className="button primary" disabled={saving}>{saving ? t('loading') : t('save')}</button>
          </div>
        </form>
      </Panel>
      <Panel title={languageTitle(t('subscriptions'))}>
        <form className="form-grid" onSubmit={(event) => void assignPlan(event)}>
          <label>{t('provider')} ID<input value={providerId} onChange={(event) => setProviderId(event.target.value)} required /></label>
          <label>{t('plan')}<select value={planId} onChange={(event) => setPlanId(event.target.value)} required><option value="">Select a plan</option>{plans.filter((plan) => plan.is_active === true).map((plan) => <option value={value(plan, 'id')} key={value(plan, 'id')}>{value(plan, 'name_en')} · {value(plan, 'provider_type')}</option>)}</select></label>
          <label>{t('startsAt')}<input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} required /></label>
          <label>{t('endsAt')}<input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} required /></label>
          <label>{t('status')}<select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>{['not_applicable', 'pending', 'verified', 'unpaid'].map((item) => <option value={item} key={item}>{item.replaceAll('_', ' ')}</option>)}</select></label>
          {paymentStatus === 'verified' && <label>Verified annual subscription ID<input value={verifiedSubscriptionId} onChange={(event) => setVerifiedSubscriptionId(event.target.value)} required /></label>}
          <button className="button primary span-two" disabled={saving}>{saving ? t('loading') : t('create')}</button>
        </form>
      </Panel>
      <Panel title="Provider assignments">
        {assignments.length === 0 ? <p className="empty-state">{t('noResults')}</p> : (
          <DataTable rows={assignments} empty={t('noResults')} columns={[
            { key: 'provider_name', label: t('provider') },
            { key: 'plan_name', label: t('plan') },
            { key: 'plan_tier', label: t('planTier') },
            { key: 'status', label: t('status'), render: (row) => <StatusPill status={value(row, 'status')} /> },
            { key: 'payment_status', label: 'Payment' },
            { key: 'expires_at', label: t('endsAt'), render: (row) => new Date(value(row, 'expires_at')).toLocaleDateString() },
          ]} />
        )}
      </Panel>
    </div>
  );
}

export function PromotionsScreen({ language, t, notify }: LocalizedProps) {
  const [campaigns, setCampaigns] = useState<AdminRow[]>([]);
  const [providers, setProviders] = useState<AdminRow[]>([]);
  const [categories, setCategories] = useState<AdminRow[]>([]);
  const [providerType, setProviderType] = useState('service_provider');
  const [providerId, setProviderId] = useState('');
  const [placement, setPlacement] = useState('services_discovery');
  const [categoryId, setCategoryId] = useState('');
  const [startsAt, setStartsAt] = useState(dateTimeLocal(new Date().toISOString()));
  const [endsAt, setEndsAt] = useState(dateTimeLocal(new Date(Date.now() + 30 * 86400000).toISOString()));
  const [priority, setPriority] = useState(100);
  const [exceptionReason, setExceptionReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  async function loadPromotions() {
    setLoading(true);
    try {
      const [campaignRows, categoryRows, ...providerGroups] = await Promise.all([
        rpc<AdminRow[]>('admin_list_promotion_campaigns', { p_status: null }),
        tableRows('service_categories', 'id,name,name_fr,marketplace_type,parent_category_id,is_active', 'sort_order'),
        ...providerTypes.map((type) =>
          rpc<AdminRow[]>('admin_list_marketplace_providers', {
            p_provider_type: type.value,
            p_search: null,
            p_status: 'published',
            p_before_created_at: null,
            p_before_id: null,
            p_page_size: 50,
          }),
        ),
      ]);
      setCampaigns(campaignRows ?? []);
      setCategories(categoryRows.filter((category) => category.is_active === true));
      setProviders(providerGroups.flat());
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void loadPromotions(); }, []);

  const matchingProviders = providers.filter((provider) => value(provider, 'provider_type') === providerType);
  const matchingCategories = categories.filter((category) => value(category, 'marketplace_type') === providerType);
  const placementOptions = marketplacePlacements.filter((item) => {
    if (item === 'category_pages' || item === 'search_results' || item === 'related_recommendations') return true;
    if (item.includes('professionals') || item.startsWith('services_')) return providerType === 'service_provider';
    if (item.includes('businesses') || item.startsWith('businesses_')) return providerType === 'business';
    if (item.includes('restaurants') || item.startsWith('restaurants_')) return providerType === 'restaurant';
    if (item.includes('transport') || item.startsWith('transport_')) return providerType === 'transportation';
    return false;
  });

  async function createCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      await rpc<string>('admin_save_promotion_campaign', {
        p_campaign_id: null,
        p_provider_id: providerId,
        p_starts_at: new Date(startsAt).toISOString(),
        p_ends_at: new Date(endsAt).toISOString(),
        p_priority: priority,
        p_status: 'active',
        p_premium_exception_reason: exceptionReason || null,
        p_placements: [{ placement_key: placement, category_id: categoryId || null }],
      });
      notify('success', t('saved'));
      setProviderId('');
      setExceptionReason('');
      await loadPromotions();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(campaignId: string, nextStatus: string) {
    try {
      await rpc<void>('admin_update_promotion_status', {
        p_campaign_id: campaignId,
        p_status: nextStatus,
      });
      notify('success', t('saved'));
      await loadPromotions();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    }
  }

  return (
    <div className="screen-stack">
      <Panel title={t('promotions')} description={language === 'fr' ? 'Les placements sont filtrés selon le type et la catégorie du profil.' : 'Placements are filtered by provider type and relevant category.'}>
        <form className="form-grid" onSubmit={(event) => void createCampaign(event)}>
          <label>{t('providerType')}<select value={providerType} onChange={(event) => { setProviderType(event.target.value); setProviderId(''); }} required>{providerTypes.map((type) => <option key={type.value} value={type.value}>{language === 'fr' ? type.fr : type.en}</option>)}</select></label>
          <label>{t('provider')}<select value={providerId} onChange={(event) => setProviderId(event.target.value)} required><option value="">Select a published provider</option>{matchingProviders.map((provider) => <option key={value(provider, 'provider_id')} value={value(provider, 'provider_id')}>{value(provider, 'professional_name')} · {value(provider, 'provider_id').slice(0, 8)}</option>)}</select></label>
          <label>{t('placement')}<select value={placement} onChange={(event) => setPlacement(event.target.value)} required>{placementOptions.map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}</select></label>
          <label>{t('category')}<select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} disabled={placement.startsWith('homepage_featured_')}><option value="">All relevant categories</option>{matchingCategories.map((category) => <option value={value(category, 'id')} key={value(category, 'id')}>{language === 'fr' ? value(category, 'name_fr', value(category, 'name')) : value(category, 'name')}</option>)}</select></label>
          <label>{t('startsAt')}<input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} required /></label>
          <label>{t('endsAt')}<input type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} required /></label>
          <label>{t('priority')}<input type="number" min="0" max="1000" value={priority} onChange={(event) => setPriority(Number(event.target.value))} /></label>
          <label className="span-two">{t('premiumException')}<textarea value={exceptionReason} onChange={(event) => setExceptionReason(event.target.value)} maxLength={2000} /></label>
          <button className="button primary span-two" disabled={saving}>{saving ? t('loading') : t('create')}</button>
        </form>
      </Panel>
      <Panel title={language === 'fr' ? 'Campagnes et statistiques' : 'Campaigns and analytics'} actions={<button className="button secondary" onClick={() => void loadPromotions()}>{t('refresh')}</button>}>
        {loading ? <LoadingLine label={t('loading')} /> : campaigns.length === 0 ? <p className="empty-state">{t('noResults')}</p> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>{t('provider')}</th><th>{t('status')}</th><th>{t('placement')}</th><th>{t('startsAt')}</th><th>{t('endsAt')}</th><th>Impressions</th><th>Clicks</th><th>{t('actions')}</th></tr></thead>
              <tbody>
                {campaigns.map((campaign) => (
                  <tr key={value(campaign, 'id')}>
                    <td>{value(campaign, 'provider_name')}<small className="cell-subtitle">{value(campaign, 'provider_type')}</small></td>
                    <td><StatusPill status={value(campaign, 'status')} /></td>
                    <td>{Array.isArray(campaign.placements) ? campaign.placements.map((item) => {
                      if (typeof item !== 'object' || item === null) return '';
                      return String((item as AdminRow).placement_key ?? '');
                    }).join(', ') : ''}</td>
                    <td>{new Date(value(campaign, 'starts_at')).toLocaleDateString()}</td>
                    <td>{new Date(value(campaign, 'ends_at')).toLocaleDateString()}</td>
                    <td>{value(campaign, 'impressions', '0')}</td>
                    <td>{value(campaign, 'clicks', '0')}</td>
                    <td><select value={value(campaign, 'status')} onChange={(event) => void updateStatus(value(campaign, 'id'), event.target.value)} aria-label={`${t('status')} ${value(campaign, 'provider_name')}`}>{['draft', 'active', 'paused', 'ended'].map((item) => <option key={item} value={item}>{item}</option>)}</select></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export function EnquiriesScreen({ t, notify }: ScreenProps) {
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [selected, setSelected] = useState<AdminRow | null>(null);
  const [status, setStatus] = useState('new');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      setRows(await rpc<AdminRow[]>('admin_list_marketplace_inquiries', {
        p_status: null,
        p_before_created_at: null,
        p_before_id: null,
        p_page_size: 50,
      }) ?? []);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  function choose(row: AdminRow) {
    setSelected(row);
    setStatus(value(row, 'status'));
    setNote(value(row, 'admin_note'));
  }
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    try {
      await rpc<void>('admin_update_marketplace_inquiry', {
        p_inquiry_id: value(selected, 'id'),
        p_status: status,
        p_admin_note: note,
      });
      notify('success', t('saved'));
      setSelected(null);
      await load();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    }
  }

  return (
    <div className="screen-stack">
      <Panel title={t('enquiries')} actions={<button className="button secondary" onClick={() => void load()}>{t('refresh')}</button>}>
        {loading ? <LoadingLine label={t('loading')} /> : (
          <DataTable rows={rows} empty={t('noResults')} onSelect={choose} columns={[
            { key: 'customer_name', label: t('customer') },
            { key: 'inquiry_type', label: 'Type' },
            { key: 'provider_name', label: t('provider') },
            { key: 'customer_phone', label: 'Phone' },
            { key: 'status', label: t('status'), render: (row) => <StatusPill status={value(row, 'status')} /> },
            { key: 'created_at', label: 'Created', render: (row) => new Date(value(row, 'created_at')).toLocaleDateString() },
          ]} />
        )}
      </Panel>
      {selected && (
        <Panel title={`${t('customer')}: ${value(selected, 'customer_name')}`}>
          <div className="detail-grid">
            <p><strong>{t('provider')}:</strong> {value(selected, 'provider_name')}</p>
            <p><strong>Phone:</strong> {value(selected, 'customer_phone')}</p>
            <p><strong>Pickup:</strong> {value(selected, 'pickup_location', '—')}</p>
            <p><strong>Destination:</strong> {value(selected, 'destination_location', '—')}</p>
            <p className="span-two"><strong>Instructions:</strong> {value(selected, 'instructions', '—')}</p>
          </div>
          <form className="form-grid" onSubmit={(event) => void update(event)}>
            <label>{t('status')}<select value={status} onChange={(event) => setStatus(event.target.value)}>{['new', 'in_progress', 'resolved', 'dismissed'].map((item) => <option value={item} key={item}>{item.replaceAll('_', ' ')}</option>)}</select></label>
            <label className="span-two">{t('note')}<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={5000} /></label>
            <div className="button-row span-two"><button type="button" className="button secondary" onClick={() => setSelected(null)}>{t('cancel')}</button><button className="button primary">{t('save')}</button></div>
          </form>
        </Panel>
      )}
    </div>
  );
}

export function ReportsScreen({ t, notify }: ScreenProps) {
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true);
    try {
      setRows(await rpc<AdminRow[]>('admin_list_reports', {
        p_status: null,
        p_page_size: 100,
      }) ?? []);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);
  async function updateStatus(row: AdminRow, status: string) {
    try {
      await rpc<void>('admin_update_report_status', {
        p_report_id: value(row, 'id'),
        p_status: status,
      });
      notify('success', t('saved'));
      await load();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    }
  }
  return (
    <Panel title={t('reports')} actions={<button className="button secondary" onClick={() => void load()}>{t('refresh')}</button>}>
      {loading ? <LoadingLine label={t('loading')} /> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>{t('report')}</th><th>{t('customer')}</th><th>Reported account</th><th>Description</th><th>{t('status')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={value(row, 'id')}>
                <td>{value(row, 'reason')}</td>
                <td>{value(row, 'reporter_name')}</td>
                <td>{value(row, 'reported_name', '—')}</td>
                <td className="truncate-cell">{value(row, 'description', '—')}</td>
                <td><StatusPill status={value(row, 'status')} /></td>
                <td><select value={value(row, 'status')} onChange={(event) => void updateStatus(row, event.target.value)} aria-label={`${t('status')} ${value(row, 'id')}`}>{['open', 'investigating', 'resolved', 'dismissed'].map((item) => <option key={item} value={item}>{item}</option>)}</select></td>
              </tr>
            ))}</tbody>
          </table>
          {rows.length === 0 && <p className="empty-state">{t('noResults')}</p>}
        </div>
      )}
    </Panel>
  );
}

export function RolesScreen({ t, notify }: ScreenProps) {
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState('');
  async function load() {
    setLoading(true);
    try {
      setRows(await rpc<AdminRow[]>('admin_search_role_candidates', { p_search: search || null }) ?? []);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  async function updateRole(row: AdminRow, role: string, active: boolean) {
    setSavingId(value(row, 'user_id'));
    try {
      await rpc<void>('admin_set_user_role', {
        p_user_id: value(row, 'user_id'),
        p_role: role,
        p_is_active: active,
      });
      notify('success', t('saved'));
      await load();
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally {
      setSavingId('');
    }
  }

  return (
    <Panel title={t('roles')} description="Only active Super Admins can grant or remove administrator roles.">
      <div className="filter-row">
        <label className="grow">{t('search')}<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Email or account name" /></label>
        <button className="button primary align-end" onClick={() => void load()}>{t('search')}</button>
      </div>
      {loading ? <LoadingLine label={t('loading')} /> : rows.length === 0 ? <p className="empty-state">{t('noResults')}</p> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>{t('account')}</th><th>{t('role')}</th><th>{t('status')}</th><th>{t('actions')}</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={value(row, 'user_id')}>
                <td>{value(row, 'display_name', value(row, 'email', '—'))}<small className="cell-subtitle">{value(row, 'email')}</small></td>
                <td>
                  <select
                    value={value(row, 'role')}
                    onChange={(event) => void updateRole(row, event.target.value, row.is_active === true)}
                    disabled={savingId === value(row, 'user_id')}
                    aria-label={`${t('role')} ${value(row, 'email')}`}
                  >
                    <option value="">No admin role</option>
                    {['super_admin', 'content_manager', 'business_manager', 'support_manager'].map((role) => <option value={role} key={role}>{role.replaceAll('_', ' ')}</option>)}
                  </select>
                </td>
                <td><StatusPill status={row.is_active === true ? t('active') : t('inactive')} /></td>
                <td>
                  <button
                    className="button secondary small"
                    disabled={savingId === value(row, 'user_id') || !value(row, 'role')}
                    onClick={() => void updateRole(row, value(row, 'role'), row.is_active !== true)}
                  >
                    {row.is_active === true ? t('inactive') : t('active')}
                  </button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export function AuditScreen({ t }: Pick<ScreenProps, 't'>) {
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true);
    setError('');
    try {
      setRows(await rpc<AdminRow[]>('admin_list_audit_events', { p_limit: 100 }) ?? []);
    } catch (cause) {
      setError(errorText(cause, t('error')));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);
  return (
    <Panel title={t('audit')} actions={<button className="button secondary" onClick={() => void load()}>{t('refresh')}</button>}>
      {error && <p className="notice error">{error}</p>}
      {loading ? <LoadingLine label={t('loading')} /> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
            <tbody>{rows.map((row) => (
              <tr key={value(row, 'id')}>
                <td>{new Date(value(row, 'created_at')).toLocaleString()}</td>
                <td>{value(row, 'admin_name')}</td>
                <td>{value(row, 'action')}</td>
                <td>{value(row, 'target_type')}<small className="cell-subtitle">{value(row, 'target_id')}</small></td>
                <td><details><summary>View</summary><pre>{JSON.stringify(row.metadata ?? {}, null, 2)}</pre></details></td>
              </tr>
            ))}</tbody>
          </table>
          {rows.length === 0 && <p className="empty-state">{t('noResults')}</p>}
        </div>
      )}
    </Panel>
  );
}


type VerificationApplication = AdminRow & {
  id: string; user_id: string; provider_type: string; contact_name: string;
  business_name: string | null; phone: string; service_location: string;
  profession: string; verification_status: string; review_reason: string | null;
  created_at: string;
};
type VerificationDocument = {
  id: string; storage_path: string; document_name: string; mime_type: string;
  document_type: string; created_at: string;
};

export function ProfessionalVerificationScreen({ t, notify }: ScreenProps) {
  const [status, setStatus] = useState('pending');
  const [rows, setRows] = useState<VerificationApplication[]>([]);
  const [documents, setDocuments] = useState<Record<string, VerificationDocument[]>>({});
  const [reason, setReason] = useState('');
  const [selected, setSelected] = useState<VerificationApplication | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [opening, setOpening] = useState('');
  async function load() {
    setLoading(true);
    try {
      const data = await rpc<VerificationApplication[]>('admin_list_provider_applications', {
        p_status: status === 'all' ? null : status,
        p_before_created_at: null,
        p_before_id: null,
        p_page_size: 50,
      });
      setRows(data ?? []);
    } catch (error) {
      notify('error', errorText(error, t('error')));
    } finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [status]);
  async function viewDocuments(row: AdminRow) {
    const application = row as VerificationApplication;
    setSelected(application);
    setReason(application.review_reason ?? '');
    if (documents[application.id]) return;
    try {
      const { data, error } = await requireSupabase().from('provider_application_documents')
        .select('id,storage_path,document_name,mime_type,document_type,created_at')
        .eq('application_id', application.id).order('created_at');
      if (error) throw error;
      setDocuments(current => ({ ...current, [application.id]: (data ?? []) as VerificationDocument[] }));
    } catch (error) { notify('error', errorText(error, t('error'))); }
  }
  async function openDocument(doc: VerificationDocument) {
    setOpening(doc.id);
    try {
      const { data, error } = await requireSupabase().storage.from('provider-documents')
        .createSignedUrl(doc.storage_path, 60);
      if (error) throw error;
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    } catch (error) { notify('error', errorText(error, t('error'))); }
    finally { setOpening(''); }
  }
  async function review(action: 'approve' | 'reject' | 'request_documents') {
    if (!selected || saving) return;
    if (action !== 'approve' && !reason.trim()) {
      notify('error', 'Enter a reason before requesting documents or rejecting this application.');
      return;
    }
    setSaving(true);
    try {
      await rpc('admin_review_provider_application', {
        p_application_id: selected.id, p_action: action, p_reason: reason.trim() || null,
      });
      notify('success', action === 'approve' ? 'Professional identity approved. The provider can continue to phone verification.' : 'Application review saved and the applicant was notified.');
      setSelected(null);
      await load();
    } catch (error) { notify('error', errorText(error, t('error'))); }
    finally { setSaving(false); }
  }
  return <div className="screen-stack">
    <Panel title="Professional identity verification" description="Review identity and business documents submitted during registration. Approval unlocks onboarding; it does not publish a storefront.">
      <div className="filter-row">
        <label>Status<select value={status} onChange={e => setStatus(e.target.value)}>
          {['pending','requires_documents','approved','rejected','all'].map(s => <option key={s} value={s}>{s.replaceAll('_',' ')}</option>)}
        </select></label>
        <button className="button secondary align-end" onClick={() => void load()}>{t('refresh')}</button>
      </div>
      {loading ? <LoadingLine label={t('loading')} /> : <DataTable rows={rows} empty={t('noResults')} onSelect={viewDocuments} columns={[
        {key:'contact_name',label:'Applicant'},
        {key:'business_name',label:'Business',render:r=>value(r,'business_name','—')},
        {key:'provider_type',label:'Account type'},
        {key:'phone',label:'Phone'},
        {key:'service_location',label:'Location'},
        {key:'verification_status',label:'Status',render:r=><StatusPill status={value(r,'verification_status')}/>},
        {key:'created_at',label:'Submitted',render:r=>new Date(value(r,'created_at')).toLocaleString()},
      ]}/>}
    </Panel>
    {selected && <Panel title={`Application: ${selected.contact_name}`} description={`${selected.profession || 'Professional'} · ${selected.phone} · ${selected.service_location}`}>
      <p className="muted">Application ID: {selected.id}</p>
      <p>Submitted identity documents</p>
      {(documents[selected.id] ?? []).map(doc => <div className="button-row" key={doc.id}>
        <span>{doc.document_type.replaceAll('_',' ')} — {doc.document_name}</span>
        <button className="button secondary small" disabled={opening===doc.id} onClick={() => void openDocument(doc)}>{opening===doc.id?'Opening…':'View secure document'}</button>
      </div>)}
      {documents[selected.id]?.length===0 && <p className="empty-state">No documents were uploaded with this application.</p>}
      <label>Review reason / applicant instructions<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={2000}/></label>
      <div className="button-row">
        <button className="button secondary" disabled={saving} onClick={()=>void review('request_documents')}>Request documents</button>
        <button className="button secondary" disabled={saving} onClick={()=>void review('reject')}>Reject</button>
        <button className="button primary" disabled={saving} onClick={()=>void review('approve')}>{saving?'Saving…':'Approve identity'}</button>
        <button className="button secondary" disabled={saving} onClick={()=>setSelected(null)}>{t('close')}</button>
      </div>
    </Panel>}
  </div>;
}

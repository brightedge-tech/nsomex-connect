import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { ProviderWorkspaceShell, workspaceStyles } from '../components/ProviderWorkspaceShell';
import { isRestaurantOrderSchemaMissing } from '../lib/restaurantOrders';
import { supabase } from '../lib/supabase';
import { getTranslations } from '../lib/translations';
import { usePersistentLanguage } from '../lib/usePersistentLanguage';

type CartEntry = { menuItemId: string; quantity: number };
type CheckoutMenuItem = {
  id: string;
  name: string;
  description: string | null;
  price: number | null;
  currency_code: string | null;
  available: boolean;
};

function firstParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

function parseCart(value: string | undefined): CartEntry[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed) || parsed.length > 50) return [];
    const entries = parsed.filter((item): item is { menuItemId: string; quantity: number } =>
      Boolean(
        item &&
        typeof item === 'object' &&
        'menuItemId' in item &&
        typeof item.menuItemId === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.menuItemId) &&
        'quantity' in item &&
        typeof item.quantity === 'number' &&
        Number.isInteger(item.quantity) &&
        item.quantity >= 1 &&
        item.quantity <= 99,
      ),
    );
    return entries.length === parsed.length
      ? entries.filter(
          (item, index, all) =>
            all.findIndex((entry) => entry.menuItemId === item.menuItemId) === index,
        )
      : [];
  } catch {
    return [];
  }
}

export default function RestaurantCheckoutScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    providerId?: string | string[];
    cart?: string | string[];
  }>();
  const providerId = firstParam(params.providerId);
  const cartParam = firstParam(params.cart);
  const [language, setLanguage] = usePersistentLanguage(firstParam(params.language));
  const copy = getTranslations(language).restaurantCheckout;
  const experiencesCopy = getTranslations(language).accountExperiences;
  const [cart, setCart] = useState<CartEntry[]>(() => parseCart(cartParam));
  const [menu, setMenu] = useState<CheckoutMenuItem[]>([]);
  const [restaurantName, setRestaurantName] = useState('');
  const [restaurantAvailable, setRestaurantAvailable] = useState(true);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [orderId, setOrderId] = useState('');
  const initialLoadStarted = useRef(false);

  const loadCart = useCallback(async () => {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const parsedCart = parseCart(cartParam);
      if (!providerId || !parsedCart.length) {
        setCart([]);
        throw new Error(copy.emptyCart);
      }
      const itemIds = parsedCart.map((item) => item.menuItemId);
      const [menuResult, restaurantResult] = await Promise.all([
        supabase
          .from('restaurant_menu_items')
          .select(
            'id, name, description, price, currency_id, pricing_type, availability_status, publication_status, currencies(code)',
          )
          .eq('provider_id', providerId)
          .in('id', itemIds),
        supabase
          .from('provider_profiles')
          .select('professional_name, availability_status')
          .eq('id', providerId)
          .single(),
      ]);
      if (menuResult.error) throw menuResult.error;
      if (restaurantResult.error) throw restaurantResult.error;
      const loadedMenu = (menuResult.data ?? []).map((item) => {
        const currency = item.currencies?.[0] ?? null;
        return {
          id: item.id,
          name: item.name,
          description: item.description,
          price: item.price === null ? null : Number(item.price),
          currency_code: currency?.code ?? '',
          currency_id: item.currency_id,
          pricing_type: item.pricing_type,
          availability_status: item.availability_status,
          publication_status: item.publication_status,
        };
      });
      const validRows = loadedMenu.filter(
        (item) =>
          item.publication_status === 'published' &&
          item.availability_status === 'available' &&
          item.pricing_type === 'fixed' &&
          item.currency_id &&
          item.currency_code &&
          item.price !== null &&
          Number.isFinite(item.price),
      );
      if (validRows.length !== parsedCart.length) setNotice(copy.itemUnavailable);
      if (new Set(validRows.map((item) => item.currency_code)).size > 1) {
        setError(copy.loadError);
      }
      const itemsById = new Map(
        loadedMenu.map((item) => [
          item.id,
          {
            id: item.id,
            name: item.name,
            description: item.description,
            price: item.price,
            currency_code: item.currency_code || null,
            available: validRows.some((validItem) => validItem.id === item.id),
          },
        ]),
      );
      setMenu(
        parsedCart.map(
          (entry) =>
            itemsById.get(entry.menuItemId) ?? {
              id: entry.menuItemId,
              name: copy.itemUnavailable,
              description: null,
              price: null,
              currency_code: null,
              available: false,
            },
        ),
      );
      setRestaurantName(restaurantResult.data.professional_name);
      const isAvailable = restaurantResult.data.availability_status === 'available';
      setRestaurantAvailable(isAvailable);
      if (!isAvailable) setNotice(experiencesCopy.restaurantNotAcceptingOrders);
    } catch (reason) {
      if (reason instanceof Error && reason.message === copy.emptyCart) {
        setError(copy.emptyCart);
      } else {
        setError(copy.loadError);
      }
    } finally {
      setLoading(false);
    }
  }, [
    cartParam,
    copy.emptyCart,
    copy.itemUnavailable,
    copy.loadError,
    experiencesCopy.restaurantNotAcceptingOrders,
    providerId,
  ]);

  useFocusEffect(
    useCallback(() => {
      if (initialLoadStarted.current) return;
      initialLoadStarted.current = true;
      void loadCart();
    }, [loadCart]),
  );

  function changeQuantity(menuItemId: string, amount: number) {
    setCart((current) =>
      current.flatMap((entry) => {
        if (entry.menuItemId !== menuItemId) return [entry];
        const quantity = entry.quantity + amount;
        return quantity > 0 && quantity <= 99 ? [{ ...entry, quantity }] : [];
      }),
    );
  }

  const total = cart.reduce((sum, entry) => {
    const item = menu.find((candidate) => candidate.id === entry.menuItemId);
    return sum + (item?.available && item.price !== null ? item.price * entry.quantity : 0);
  }, 0);
  const currencyCode = menu.find((item) => item.available)?.currency_code;
  const orderValid =
    Boolean(providerId && currencyCode) &&
    restaurantAvailable &&
    cart.length > 0 &&
    cart.every((entry) =>
      menu.some(
        (item) =>
          item.id === entry.menuItemId && item.available && item.currency_code === currencyCode,
      ),
    ) &&
    !error;

  async function placeOrder() {
    if (!orderValid || submitting || !providerId || note.length > 2000) return;
    setSubmitting(true);
    setError('');
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) {
        router.replace({
          pathname: '/account',
          params: {
            role: 'customer',
            mode: 'login',
            language,
            returnTo: `/restaurant-checkout?providerId=${encodeURIComponent(providerId)}&cart=${encodeURIComponent(JSON.stringify(cart))}&language=${language}`,
          },
        } as unknown as Href);
        return;
      }
      const { data, error: orderError } = await supabase.rpc('create_restaurant_order', {
        p_provider_id: providerId,
        p_items: cart.map((item) => ({
          menu_item_id: item.menuItemId,
          quantity: item.quantity,
        })),
        p_customer_note: note.trim() || null,
      });
      if (orderError) {
        if (isRestaurantOrderSchemaMissing(orderError)) {
          setError(experiencesCopy.restaurantMigrationRequired);
          return;
        }
        throw orderError;
      }
      if (typeof data !== 'string') throw new Error(copy.submitError);
      setOrderId(data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.submitError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ProviderWorkspaceShell
      title={copy.title}
      subtitle={restaurantName || copy.subtitle}
      language={language}
      onLanguageChange={setLanguage}
      loading={loading}
      error={error}
      onRetry={() => void loadCart()}
    >
      {orderId ? (
        <View style={workspaceStyles.card}>
          <Text style={workspaceStyles.cardTitle}>{copy.success}</Text>
          <Pressable
            style={workspaceStyles.primaryButton}
            onPress={() =>
              router.replace({
                pathname: '/restaurant-orders',
                params: { language, orderId },
              } as unknown as Href)
            }
            accessibilityRole="button"
          >
            <Text style={workspaceStyles.primaryButtonText}>{experiencesCopy.customerOrders}</Text>
          </Pressable>
        </View>
      ) : (
        <>
          {notice ? <Text style={workspaceStyles.statusText}>{notice}</Text> : null}
          {cart.map((entry) => {
            const item = menu.find((candidate) => candidate.id === entry.menuItemId);
            if (!item) return null;
            return (
              <View key={entry.menuItemId} style={workspaceStyles.card}>
                <Text style={workspaceStyles.cardTitle}>{item.name}</Text>
                {item.description ? (
                  <Text style={workspaceStyles.body}>{item.description}</Text>
                ) : null}
                {item.available && item.price !== null && item.currency_code ? (
                  <>
                    <Text style={workspaceStyles.statusText}>
                      {new Intl.NumberFormat(language === 'fr' ? 'fr-CM' : 'en-CM', {
                        style: 'currency',
                        currency: item.currency_code,
                      }).format(item.price)}
                    </Text>
                    <Text style={workspaceStyles.body}>{copy.quantity}</Text>
                  </>
                ) : (
                  <Text style={workspaceStyles.statusText}>{copy.itemUnavailable}</Text>
                )}
                <View style={styles.row}>
                  {item.available ? (
                    <>
                      <Pressable
                        style={styles.quantityButton}
                        onPress={() => changeQuantity(item.id, -1)}
                        accessibilityRole="button"
                        accessibilityLabel={
                          language === 'fr' ? 'Diminuer la quantité' : 'Decrease quantity'
                        }
                      >
                        <Text style={styles.quantityText}>−</Text>
                      </Pressable>
                      <Text style={styles.quantityValue}>{entry.quantity}</Text>
                      <Pressable
                        style={styles.quantityButton}
                        onPress={() => changeQuantity(item.id, 1)}
                        accessibilityRole="button"
                        accessibilityLabel={
                          language === 'fr' ? 'Augmenter la quantité' : 'Increase quantity'
                        }
                      >
                        <Text style={styles.quantityText}>+</Text>
                      </Pressable>
                    </>
                  ) : null}
                  <Pressable
                    onPress={() =>
                      setCart((current) => current.filter((row) => row.menuItemId !== item.id))
                    }
                    accessibilityRole="button"
                  >
                    <Text style={styles.removeText}>{copy.remove}</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
          {!loading && cart.length === 0 ? (
            <View style={workspaceStyles.card}>
              <Text style={workspaceStyles.body}>{copy.emptyCart}</Text>
            </View>
          ) : null}
          {cart.length ? (
            <View style={workspaceStyles.card}>
              <Text style={workspaceStyles.cardTitle}>{copy.note}</Text>
              <TextInput
                style={styles.noteInput}
                value={note}
                onChangeText={setNote}
                placeholder={copy.notePlaceholder}
                multiline
                maxLength={2000}
                textAlignVertical="top"
              />
              <Text style={workspaceStyles.statusText}>
                {copy.subtotal}:{' '}
                {currencyCode
                  ? new Intl.NumberFormat(language === 'fr' ? 'fr-CM' : 'en-CM', {
                      style: 'currency',
                      currency: currencyCode,
                    }).format(total)
                  : total.toFixed(2)}
              </Text>
              <Pressable
                style={[
                  workspaceStyles.primaryButton,
                  (!orderValid || submitting) && styles.disabled,
                ]}
                onPress={() => void placeOrder()}
                disabled={!orderValid || submitting}
                accessibilityRole="button"
              >
                {submitting ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={workspaceStyles.primaryButtonText}>{copy.placeOrder}</Text>
                )}
              </Pressable>
            </View>
          ) : null}
        </>
      )}
    </ProviderWorkspaceShell>
  );
}

const styles = {
  row: { alignItems: 'center' as const, flexDirection: 'row' as const, gap: 12, marginTop: 10 },
  quantityButton: {
    alignItems: 'center' as const,
    backgroundColor: '#E9F6F3',
    borderRadius: 8,
    height: 38,
    justifyContent: 'center' as const,
    width: 38,
  },
  quantityText: { color: '#119B89', fontSize: 20, fontWeight: '900' as const },
  quantityValue: {
    color: '#17354A',
    fontWeight: '900' as const,
    minWidth: 20,
    textAlign: 'center' as const,
  },
  removeText: { color: '#9F3131', fontWeight: '800' as const, marginLeft: 4 },
  noteInput: {
    borderColor: '#DDE6E8',
    borderRadius: 9,
    borderWidth: 1,
    color: '#17354A',
    marginTop: 10,
    minHeight: 90,
    padding: 11,
  },
  disabled: { opacity: 0.55 },
};

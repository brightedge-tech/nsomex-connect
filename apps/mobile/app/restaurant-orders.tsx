import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ProviderWorkspaceShell, workspaceStyles } from '../components/ProviderWorkspaceShell';
import { isRestaurantOrderSchemaMissing, type RestaurantOrder } from '../lib/restaurantOrders';
import { supabase } from '../lib/supabase';
import { getTranslations } from '../lib/translations';
import { usePersistentLanguage } from '../lib/usePersistentLanguage';

export default function CustomerRestaurantOrdersScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    orderId?: string | string[];
  }>();
  const selectedOrderId = Array.isArray(params.orderId) ? params.orderId[0] : params.orderId;
  const [language, setLanguage] = usePersistentLanguage(
    Array.isArray(params.language) ? params.language[0] : params.language,
  );
  const copy = getTranslations(language).restaurantOrderHistory;
  const [orders, setOrders] = useState<RestaurantOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data, error: queryError } = await supabase
        .from('restaurant_orders')
        .select(
          'id, provider_id, restaurant_name, status, currency_code, total_amount, created_at, restaurant_order_items(id, item_name, quantity, line_total)',
        )
        .order('created_at', { ascending: false })
        .limit(50);
      if (queryError) {
        if (isRestaurantOrderSchemaMissing(queryError)) {
          setError(copy.migrationRequired);
          setOrders([]);
          return;
        }
        throw queryError;
      }
      setOrders((data ?? []) as unknown as RestaurantOrder[]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.loadError, copy.migrationRequired]);

  useFocusEffect(
    useCallback(() => {
      void loadOrders();
    }, [loadOrders]),
  );

  return (
    <ProviderWorkspaceShell
      title={copy.title}
      subtitle={copy.subtitle}
      language={language}
      onLanguageChange={setLanguage}
      loading={loading}
      error={error}
      onRetry={() => void loadOrders()}
    >
      {orders.length ? (
        orders.map((order) => (
          <View
            key={order.id}
            style={[
              workspaceStyles.card,
              selectedOrderId === order.id ? { borderColor: '#119B89', borderWidth: 2 } : null,
            ]}
          >
            <Text style={workspaceStyles.cardTitle}>{order.restaurant_name}</Text>
            <Text style={workspaceStyles.statusText}>{copy.statuses[order.status]}</Text>
            <Text style={workspaceStyles.body}>
              {new Date(order.created_at).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-GB')}
            </Text>
            <Text style={[workspaceStyles.cardTitle, { marginTop: 12 }]}>{copy.items}</Text>
            {order.restaurant_order_items.map((item) => (
              <Text key={item.id} style={workspaceStyles.body}>
                {item.quantity} × {item.item_name}
              </Text>
            ))}
            <Text style={workspaceStyles.statusText}>
              {copy.total}:{' '}
              {new Intl.NumberFormat(language === 'fr' ? 'fr-CM' : 'en-CM', {
                style: 'currency',
                currency: order.currency_code,
              }).format(Number(order.total_amount))}
            </Text>
          </View>
        ))
      ) : !loading && !error ? (
        <View style={workspaceStyles.card}>
          <Text style={workspaceStyles.body}>{copy.empty}</Text>
        </View>
      ) : null}
    </ProviderWorkspaceShell>
  );
}

import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ProviderWorkspaceShell, workspaceStyles } from '../../components/ProviderWorkspaceShell';
import { resolveActiveProviderProfileId } from '../../lib/providerProfiles';
import {
  isRestaurantOrderSchemaMissing,
  type RestaurantOrder,
  type RestaurantOrderStatus,
} from '../../lib/restaurantOrders';
import { supabase } from '../../lib/supabase';
import { getTranslations } from '../../lib/translations';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

function nextStatuses(status: RestaurantOrderStatus): RestaurantOrderStatus[] {
  switch (status) {
    case 'received':
      return ['accepted', 'rejected'];
    case 'accepted':
      return ['preparing'];
    case 'preparing':
      return ['ready'];
    case 'ready':
      return ['completed'];
    default:
      return [];
  }
}

export default function RestaurantOrdersScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    providerId?: string | string[];
    orderId?: string | string[];
  }>();
  const requestedProviderId = Array.isArray(params.providerId)
    ? params.providerId[0]
    : params.providerId;
  const selectedOrderId = Array.isArray(params.orderId) ? params.orderId[0] : params.orderId;
  const [language, setLanguage] = usePersistentLanguage(
    Array.isArray(params.language) ? params.language[0] : params.language,
  );
  const copy = getTranslations(language).restaurantOrderHistory;
  const accountCopy = getTranslations(language).accountExperiences;
  const [orders, setOrders] = useState<RestaurantOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingOrderId, setUpdatingOrderId] = useState('');
  const [error, setError] = useState('');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const { data, error: queryError } = await supabase
        .from('restaurant_orders')
        .select(
          'id, provider_id, customer_id, status, customer_name, customer_phone, customer_note, currency_code, total_amount, created_at, restaurant_order_items(id, item_name, quantity, line_total)',
        )
        .eq('provider_id', providerId)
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
  }, [copy.loadError, copy.migrationRequired, requestedProviderId]);

  useFocusEffect(
    useCallback(() => {
      void loadOrders();
    }, [loadOrders]),
  );

  async function updateStatus(orderId: string, status: RestaurantOrderStatus) {
    if (updatingOrderId) return;
    setUpdatingOrderId(orderId);
    setError('');
    try {
      const { error: updateError } = await supabase.rpc('update_restaurant_order_status', {
        p_order_id: orderId,
        p_next_status: status,
      });
      if (updateError) {
        if (isRestaurantOrderSchemaMissing(updateError)) {
          setError(copy.migrationRequired);
          return;
        }
        throw updateError;
      }
      await loadOrders();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.updateError);
    } finally {
      setUpdatingOrderId('');
    }
  }

  const statusText = (status: RestaurantOrderStatus) => copy.statuses[status];
  const actionLabel = (status: RestaurantOrderStatus) => {
    switch (status) {
      case 'accepted':
        return copy.accept;
      case 'rejected':
        return copy.reject;
      case 'preparing':
        return copy.startPreparing;
      case 'ready':
        return copy.markReady;
      case 'completed':
        return copy.complete;
      default:
        return statusText(status);
    }
  };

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
            <Text style={workspaceStyles.cardTitle}>
              {copy.customer}: {order.customer_name}
            </Text>
            <Text style={workspaceStyles.statusText}>{statusText(order.status)}</Text>
            <Text style={workspaceStyles.body}>
              {copy.phone}: {order.customer_phone || copy.noPhone}
            </Text>
            {order.customer_note ? (
              <Text style={workspaceStyles.body}>
                {copy.customerNote}: {order.customer_note}
              </Text>
            ) : null}
            <Text style={workspaceStyles.body}>
              {new Date(order.created_at).toLocaleString(language === 'fr' ? 'fr-FR' : 'en-GB')}
            </Text>
            <View style={workspaceStyles.card}>
              <Text style={workspaceStyles.cardTitle}>{copy.items}</Text>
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
            {nextStatuses(order.status).length ? (
              <View style={styles.actions}>
                {nextStatuses(order.status).map((status) => (
                  <Pressable
                    key={status}
                    style={[
                      workspaceStyles.primaryButton,
                      status === 'rejected' && styles.rejectButton,
                    ]}
                    onPress={() => void updateStatus(order.id, status)}
                    disabled={Boolean(updatingOrderId)}
                    accessibilityRole="button"
                  >
                    {updatingOrderId === order.id ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={workspaceStyles.primaryButtonText}>{actionLabel(status)}</Text>
                    )}
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        ))
      ) : !loading && !error ? (
        <View style={workspaceStyles.card}>
          <Text style={workspaceStyles.body}>{accountCopy.noRestaurantOrders}</Text>
        </View>
      ) : null}
    </ProviderWorkspaceShell>
  );
}

const styles = {
  actions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 },
  rejectButton: { backgroundColor: '#9F3131' },
};

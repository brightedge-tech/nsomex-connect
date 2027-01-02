export type RestaurantOrderStatus =
  'received' | 'accepted' | 'rejected' | 'preparing' | 'ready' | 'completed';

export type RestaurantOrderItem = {
  id: string;
  item_name: string;
  quantity: number;
  line_total: number;
};

export type RestaurantOrder = {
  id: string;
  provider_id: string;
  restaurant_name: string;
  customer_id?: string;
  status: RestaurantOrderStatus;
  customer_name?: string;
  customer_phone?: string | null;
  customer_note?: string | null;
  currency_code: string;
  total_amount: number;
  created_at: string;
  restaurant_order_items: RestaurantOrderItem[];
};

export function isRestaurantOrderSchemaMissing(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = error.code;
  return code === 'PGRST202' || code === 'PGRST205' || code === '42P01' || code === '42883';
}

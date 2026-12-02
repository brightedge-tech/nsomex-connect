import { supabase } from './supabase';

export type MarketplaceProviderType =
  | 'business'
  | 'restaurant'
  | 'service_provider'
  | 'transportation';

export type PromotionEventType = 'impression' | 'profile_click' | 'business_click';

export type SponsoredProvider = {
  provider_id: string;
  professional_name: string;
  description: string | null;
  years_experience: number;
  avatar_url: string | null;
  availability_status: 'available' | 'unavailable' | 'busy';
  service_mode: string;
  created_at: string;
  profession_names: string[];
  service_area_labels: string[];
  verification_status: 'pending' | 'under_review' | 'verified' | 'rejected' | 'suspended';
  provider_type: MarketplaceProviderType;
  category_id: string | null;
  category_name: string | null;
  logo_path: string | null;
  cover_image_path: string | null;
  campaign_id: string;
  placement_key: string;
  sponsored: true;
  priority: number;
};

export async function getSponsoredMarketplaceProviders({
  providerType,
  placementKey,
  search = null,
  categoryId = null,
  pageSize = 5,
  language = 'en',
  countryId = null,
  regionId = null,
  cityId = null,
  availableOnly = false,
}: {
  providerType: MarketplaceProviderType;
  placementKey: string;
  search?: string | null;
  categoryId?: string | null;
  pageSize?: number;
  language?: 'en' | 'fr';
  countryId?: string | null;
  regionId?: string | null;
  cityId?: string | null;
  availableOnly?: boolean;
}): Promise<SponsoredProvider[]> {
  const { data, error } = await supabase.rpc('get_sponsored_marketplace_providers', {
    p_provider_type: providerType,
    p_placement_key: placementKey,
    p_search: search,
    p_category_id: categoryId,
    p_page_size: pageSize,
    p_language: language,
    p_country_id: countryId,
    p_region_id: regionId,
    p_city_id: cityId,
    p_available_only: availableOnly,
  });
  if (error) throw error;
  return (data ?? []) as SponsoredProvider[];
}

export async function recordPromotionEvent(
  provider: Pick<SponsoredProvider, 'campaign_id' | 'placement_key'>,
  eventType: PromotionEventType,
) {
  const { error } = await supabase.rpc('record_promotion_event', {
    p_campaign_id: provider.campaign_id,
    p_placement_key: provider.placement_key,
    p_event_type: eventType,
  });
  if (error) throw error;
}

export function mergeSponsoredProviders<T extends { provider_id: string }>(
  sponsored: T[],
  organic: T[],
  limit: number,
): T[] {
  const result: T[] = [];
  const seen = new Set<string>();
  for (const provider of [...sponsored, ...organic]) {
    if (seen.has(provider.provider_id)) continue;
    seen.add(provider.provider_id);
    result.push(provider);
    if (result.length >= limit) break;
  }
  return result;
}

export type MarketplaceInquiry =
  | {
      id: string;
      providerId: string;
      type: 'product';
      productId: string;
      message: string;
    }
  | {
      id: string;
      providerId: string;
      type: 'restaurant';
      menuItemId: string;
      message: string;
    }
  | {
      id: string;
      providerId: string;
      type: 'transport';
      transportKind: 'ride' | 'delivery' | 'cargo' | 'logistics';
      pickupLocation: string;
      pickupLatitude: number | null;
      pickupLongitude: number | null;
      destinationLocation: string;
      destinationLatitude: number | null;
      destinationLongitude: number | null;
      passengerCount: number | null;
      cargoDescription: string | null;
      contactPreference: 'in_app' | 'phone' | 'whatsapp';
      contactPhone: string | null;
      instructions: string;
      message: string;
    };

export function createMarketplaceInquiryId() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    bytes.forEach((_, index) => {
      bytes[index] = Math.floor(Math.random() * 256);
    });
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function startMarketplaceInquiry(inquiry: MarketplaceInquiry) {
  const { data, error } = await supabase.rpc('start_marketplace_inquiry', {
    p_inquiry_id: inquiry.id,
    p_provider_id: inquiry.providerId,
    p_inquiry_type: inquiry.type,
    p_transport_kind: inquiry.type === 'transport' ? inquiry.transportKind : null,
    p_product_id: inquiry.type === 'product' ? inquiry.productId : null,
    p_menu_item_id: inquiry.type === 'restaurant' ? inquiry.menuItemId : null,
    p_pickup_location: inquiry.type === 'transport' ? inquiry.pickupLocation : null,
    p_pickup_latitude: inquiry.type === 'transport' ? inquiry.pickupLatitude : null,
    p_pickup_longitude: inquiry.type === 'transport' ? inquiry.pickupLongitude : null,
    p_destination_location: inquiry.type === 'transport' ? inquiry.destinationLocation : null,
    p_destination_latitude:
      inquiry.type === 'transport' ? inquiry.destinationLatitude : null,
    p_destination_longitude:
      inquiry.type === 'transport' ? inquiry.destinationLongitude : null,
    p_passenger_count: inquiry.type === 'transport' ? inquiry.passengerCount : null,
    p_cargo_description: inquiry.type === 'transport' ? inquiry.cargoDescription : null,
    p_contact_preference: inquiry.type === 'transport' ? inquiry.contactPreference : null,
    p_contact_phone: inquiry.type === 'transport' ? inquiry.contactPhone : null,
    p_instructions: inquiry.type === 'transport' ? inquiry.instructions || null : null,
    p_initial_message: inquiry.message,
  });
  if (error) throw error;
  if (typeof data !== 'string' || !data) {
    throw new Error('The provider conversation could not be opened.');
  }
  return data;
}

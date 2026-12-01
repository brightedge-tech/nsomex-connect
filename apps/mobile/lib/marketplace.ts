import { supabase } from './supabase';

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

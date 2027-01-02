import { supabase } from './supabase';

export type ManagedProviderProfile = {
  provider_id: string;
  professional_name: string;
  verification_status: string;
  publication_status: string;
  provider_type: string;
  application_id: string | null;
};

export type ProviderDashboardPath =
  | '/provider/dashboard'
  | '/provider/business-dashboard'
  | '/provider/driver-dashboard'
  | '/provider/restaurant-dashboard';

export function providerDashboardPath(providerType: string): ProviderDashboardPath {
  switch (providerType) {
    case 'restaurant':
      return '/provider/restaurant-dashboard';
    case 'business':
      return '/provider/business-dashboard';
    case 'transportation':
      return '/provider/driver-dashboard';
    default:
      return '/provider/dashboard';
  }
}

export async function listManagedProviderProfiles(): Promise<ManagedProviderProfile[]> {
  const { data, error } = await supabase.rpc('list_my_provider_profiles');
  if (error) throw error;
  return (data ?? []) as ManagedProviderProfile[];
}

export async function resolveActiveProviderProfileId(requestedId?: string): Promise<string> {
  if (requestedId) {
    const { error } = await supabase.rpc('set_active_provider_profile', {
      p_provider_id: requestedId,
    });
    if (error) throw error;
    return requestedId;
  }

  const { data, error } = await supabase.rpc('get_active_provider_profile_id');
  if (error) throw error;
  if (typeof data !== 'string') {
    throw new Error('No provider profile is available for this account.');
  }
  return data;
}

export async function setActiveProviderProfileId(providerId: string): Promise<void> {
  const { error } = await supabase.rpc('set_active_provider_profile', {
    p_provider_id: providerId,
  });
  if (error) throw error;
}

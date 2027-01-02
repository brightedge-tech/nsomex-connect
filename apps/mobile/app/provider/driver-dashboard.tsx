import { useCallback, useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { supabase } from '../../lib/supabase';
import ProfileAvatar from '../../components/ProfileAvatar';
import {
  listManagedProviderProfiles,
  resolveActiveProviderProfileId,
} from '../../lib/providerProfiles';
import {
  ProviderWorkspaceShell,
  WorkspaceEmptyState,
  WorkspaceAction,
  WorkspaceMetric,
  WorkspaceSectionHeading,
  WorkspaceStatusBadge,
  workspaceStyles,
} from '../../components/ProviderWorkspaceShell';
import { getTranslations } from '../../lib/translations';
import { usePersistentLanguage } from '../../lib/usePersistentLanguage';

type DriverProfile = {
  id: string;
  professional_name: string;
  availability_status: 'available' | 'unavailable' | 'busy';
  verification_status: string;
  profile_photo_url: string | null;
  application_id: string | null;
  document_count: number;
  vehicle_type: string | null;
  vehicle_description: string | null;
  passenger_capacity: number | null;
  cargo_capacity_kg: number | null;
  vehicle_model: string | null;
  vehicle_color: string | null;
  vehicle_registration: string | null;
  activity_summary: DriverActivitySummary;
  inquiry_count: number;
  requests: TransportRequest[];
  request_workflow_enabled: boolean;
  vehicle_details_enabled: boolean;
  portfolio_urls: string[];
};
type TransportRequestStatus =
  'pending' | 'accepted' | 'in_progress' | 'completed' | 'rejected' | 'cancelled' | 'unavailable';
type DriverActivitySummary = {
  total_requests: number;
  pending_requests: number;
  accepted_requests: number;
  in_progress_requests: number;
  completed_requests: number;
  rejected_requests: number;
  cancelled_requests: number;
};
type TransportRequest = {
  id: string;
  conversation_id: string;
  customer_name: string;
  transport_kind: string;
  pickup_location: string;
  destination_location: string;
  passenger_count: number | null;
  cargo_description: string | null;
  contact_preference: 'in_app' | 'phone' | 'whatsapp';
  contact_phone: string | null;
  instructions: string | null;
  status: TransportRequestStatus;
  created_at: string;
};
type TransportRequestRow = Omit<TransportRequest, 'customer_name' | 'status'> & {
  customer_name?: string;
  status?: TransportRequestStatus;
};

function isTransportWorkflowSchemaMissing(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  return ['PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(
    String(error.code),
  );
}

function normalizeTransportRequests(
  rows: TransportRequestRow[],
  fallbackCustomerName: string,
): TransportRequest[] {
  return rows.map((request) => ({
    ...request,
    customer_name: request.customer_name || fallbackCustomerName,
    status: request.status ?? 'unavailable',
  }));
}

async function loadTransportActivitySummary(
  providerId: string,
  requestWorkflowEnabled: boolean,
  totalRequests: number,
  loadError: string,
): Promise<DriverActivitySummary> {
  const { data, error } = await supabase.rpc('get_my_transport_activity_summary', {
    p_provider_id: providerId,
  });
  if (!error) {
    const summary = data?.[0];
    if (!summary) throw new Error(loadError);
    return {
      total_requests: Number(summary.total_requests),
      pending_requests: Number(summary.pending_requests),
      accepted_requests: Number(summary.accepted_requests),
      in_progress_requests: Number(summary.in_progress_requests),
      completed_requests: Number(summary.completed_requests),
      rejected_requests: Number(summary.rejected_requests),
      cancelled_requests: Number(summary.cancelled_requests),
    };
  }
  if (!isTransportWorkflowSchemaMissing(error)) throw error;
  if (!requestWorkflowEnabled) {
    return {
      total_requests: totalRequests,
      pending_requests: 0,
      accepted_requests: 0,
      in_progress_requests: 0,
      completed_requests: 0,
      rejected_requests: 0,
      cancelled_requests: 0,
    };
  }

  const statuses: TransportRequestStatus[] = [
    'pending',
    'accepted',
    'in_progress',
    'completed',
    'rejected',
    'cancelled',
  ];
  const counts = await Promise.all(
    statuses.map(async (status) => ({
      status,
      result: await supabase
        .from('marketplace_inquiries')
        .select('id', { count: 'exact', head: true })
        .eq('provider_id', providerId)
        .eq('inquiry_type', 'transport')
        .eq('status', status),
    })),
  );
  const failedCount = counts.find((item) => item.result.error);
  if (failedCount?.result.error) throw failedCount.result.error;
  const countFor = (status: TransportRequestStatus) =>
    counts.find((item) => item.status === status)?.result.count ?? 0;
  return {
    total_requests: totalRequests,
    pending_requests: countFor('pending'),
    accepted_requests: countFor('accepted'),
    in_progress_requests: countFor('in_progress'),
    completed_requests: countFor('completed'),
    rejected_requests: countFor('rejected'),
    cancelled_requests: countFor('cancelled'),
  };
}

const vehicleTypes = [
  'motorcycle_taxi',
  'taxi',
  'private_driver',
  'delivery',
  'cargo_carrier',
  'logistics_company',
] as const;

export default function DriverDashboardScreen() {
  const params = useLocalSearchParams<{
    language?: string | string[];
    providerId?: string | string[];
  }>();
  const requestedProviderId = Array.isArray(params.providerId)
    ? params.providerId[0]
    : params.providerId;
  const [language, setLanguage] = usePersistentLanguage(
    Array.isArray(params.language) ? params.language[0] : params.language,
  );
  const copy = getTranslations(language).accountExperiences;
  const [driver, setDriver] = useState<DriverProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState(false);
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [loadingMoreRequests, setLoadingMoreRequests] = useState(false);
  const [updatingRequestId, setUpdatingRequestId] = useState<string | null>(null);
  const [hasTransportProfile, setHasTransportProfile] = useState(false);
  const [vehicleType, setVehicleType] = useState<(typeof vehicleTypes)[number]>('private_driver');
  const [vehicleDescription, setVehicleDescription] = useState('');
  const [passengerCapacity, setPassengerCapacity] = useState('');
  const [cargoCapacityKg, setCargoCapacityKg] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [vehicleColor, setVehicleColor] = useState('');
  const [vehicleRegistration, setVehicleRegistration] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const providerId = await resolveActiveProviderProfileId(requestedProviderId);
      const managedProfiles = await listManagedProviderProfiles();
      const managedProfile = managedProfiles.find((item) => item.provider_id === providerId);
      if (!managedProfile) throw new Error(copy.signInRequired);
      const [profileResult, storefrontResult, vehicleResult, portfolioResult] = await Promise.all([
        supabase
          .from('provider_profiles')
          .select('id, professional_name, availability_status, verification_status, profile_id')
          .eq('id', providerId)
          .single(),
        supabase
          .from('provider_storefronts')
          .select('provider_type')
          .eq('provider_id', providerId)
          .single(),
        supabase
          .from('provider_transport_profiles')
          .select('vehicle_type, vehicle_description, passenger_capacity, cargo_capacity_kg')
          .eq('provider_id', providerId)
          .maybeSingle(),
        supabase
          .from('provider_portfolio_items')
          .select('storage_path')
          .eq('provider_id', providerId)
          .order('created_at', { ascending: false })
          .limit(4),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (storefrontResult.error) throw storefrontResult.error;
      if (vehicleResult.error) throw vehicleResult.error;
      if (portfolioResult.error) throw portfolioResult.error;
      if (storefrontResult.data.provider_type !== 'transportation') {
        throw new Error(copy.loadError);
      }

      const requestFields =
        'id, conversation_id, transport_kind, pickup_location, destination_location, passenger_count, cargo_description, contact_preference, contact_phone, instructions, created_at';
      const requestResult = await supabase.rpc('list_my_transport_requests', {
        p_provider_id: providerId,
        p_limit: 30,
        p_offset: 0,
      });
      let requestWorkflowEnabled = true;
      let requestRows: TransportRequest[] = [];
      let requestCount = 0;
      if (requestResult.error && isTransportWorkflowSchemaMissing(requestResult.error)) {
        const statusRequestResult = await supabase
          .from('marketplace_inquiries')
          .select(`${requestFields}, status`, { count: 'exact' })
          .eq('provider_id', providerId)
          .eq('inquiry_type', 'transport')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(30);
        if (
          statusRequestResult.error &&
          !isTransportWorkflowSchemaMissing(statusRequestResult.error)
        ) {
          throw statusRequestResult.error;
        }
        if (statusRequestResult.error) {
          requestWorkflowEnabled = false;
        } else {
          requestRows = normalizeTransportRequests(
            (statusRequestResult.data ?? []) as TransportRequestRow[],
            copy.driverPassengerUnknown,
          );
          requestCount = statusRequestResult.count ?? requestRows.length;
        }
        if (!requestWorkflowEnabled) {
          const legacyRequestResult = await supabase
            .from('marketplace_inquiries')
            .select(requestFields, { count: 'exact' })
            .eq('provider_id', providerId)
            .eq('inquiry_type', 'transport')
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(30);
          if (legacyRequestResult.error) throw legacyRequestResult.error;
          requestRows = normalizeTransportRequests(
            (legacyRequestResult.data ?? []) as TransportRequestRow[],
            copy.driverPassengerUnknown,
          );
          requestCount = legacyRequestResult.count ?? requestRows.length;
        }
      } else if (requestResult.error) {
        throw requestResult.error;
      } else {
        const rows = (requestResult.data ?? []) as (TransportRequestRow & {
          total_count: number;
        })[];
        requestRows = normalizeTransportRequests(rows, copy.driverPassengerUnknown);
        requestCount = rows.length ? Number(rows[0].total_count) : 0;
      }
      const activitySummary = await loadTransportActivitySummary(
        providerId,
        requestWorkflowEnabled,
        requestCount,
        copy.loadError,
      );

      const [vehicleDetailsResult, privateVehicleResult] = await Promise.all([
        supabase
          .from('provider_transport_profiles')
          .select('vehicle_model, vehicle_color')
          .eq('provider_id', providerId)
          .maybeSingle(),
        supabase
          .from('provider_transport_private_details')
          .select('vehicle_registration')
          .eq('provider_id', providerId)
          .maybeSingle(),
      ]);
      const vehicleDetailErrors = [vehicleDetailsResult.error, privateVehicleResult.error].filter(
        (detailError) => detailError !== null,
      );
      const unexpectedVehicleDetailError = vehicleDetailErrors.find(
        (detailError) => !isTransportWorkflowSchemaMissing(detailError),
      );
      if (unexpectedVehicleDetailError) throw unexpectedVehicleDetailError;
      const vehicleDetailsEnabled = vehicleDetailErrors.length === 0;

      const accountProfileResult = await supabase
        .from('profiles')
        .select('avatar_url')
        .eq('id', profileResult.data.profile_id)
        .single();
      if (accountProfileResult.error) throw accountProfileResult.error;

      const documentResult = managedProfile.application_id
        ? await supabase
            .from('provider_application_documents')
            .select('id', { count: 'exact', head: true })
            .eq('application_id', managedProfile.application_id)
        : { count: 0, error: null };
      if (documentResult.error) throw documentResult.error;
      const portfolioResults = await Promise.all(
        (portfolioResult.data ?? []).map((item) =>
          supabase.storage.from('provider-portfolio').createSignedUrl(item.storage_path, 15 * 60),
        ),
      );
      const portfolioFailure = portfolioResults.find((result) => result.error);
      if (portfolioFailure?.error) throw portfolioFailure.error;
      setDriver({
        id: providerId,
        professional_name: profileResult.data.professional_name,
        availability_status: profileResult.data.availability_status,
        verification_status: profileResult.data.verification_status,
        profile_photo_url: accountProfileResult.data.avatar_url,
        application_id: managedProfile.application_id,
        document_count: documentResult.count ?? 0,
        vehicle_type: vehicleResult.data?.vehicle_type ?? null,
        vehicle_description: vehicleResult.data?.vehicle_description ?? null,
        passenger_capacity: vehicleResult.data?.passenger_capacity ?? null,
        cargo_capacity_kg: vehicleResult.data?.cargo_capacity_kg ?? null,
        vehicle_model: vehicleDetailsResult.data?.vehicle_model ?? null,
        vehicle_color: vehicleDetailsResult.data?.vehicle_color ?? null,
        vehicle_registration: privateVehicleResult.data?.vehicle_registration ?? null,
        activity_summary: activitySummary,
        inquiry_count: requestCount,
        requests: requestRows,
        request_workflow_enabled: requestWorkflowEnabled,
        vehicle_details_enabled: vehicleDetailsEnabled,
        portfolio_urls: portfolioResults.flatMap((result) =>
          result.data?.signedUrl ? [result.data.signedUrl] : [],
        ),
      });
      setHasTransportProfile(Boolean(vehicleResult.data));
      setVehicleType(
        (vehicleResult.data?.vehicle_type as (typeof vehicleTypes)[number] | undefined) ??
          'private_driver',
      );
      setVehicleDescription(vehicleResult.data?.vehicle_description ?? '');
      setPassengerCapacity(
        vehicleResult.data?.passenger_capacity == null
          ? ''
          : String(vehicleResult.data.passenger_capacity),
      );
      setCargoCapacityKg(
        vehicleResult.data?.cargo_capacity_kg == null
          ? ''
          : String(vehicleResult.data.cargo_capacity_kg),
      );
      setVehicleModel(vehicleDetailsResult.data?.vehicle_model ?? '');
      setVehicleColor(vehicleDetailsResult.data?.vehicle_color ?? '');
      setVehicleRegistration(privateVehicleResult.data?.vehicle_registration ?? '');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoading(false);
    }
  }, [copy.driverPassengerUnknown, copy.loadError, copy.signInRequired, requestedProviderId]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
    }, [loadDashboard]),
  );

  async function toggleAvailability() {
    if (!driver || savingAvailability) return;
    setSavingAvailability(true);
    setError('');
    setNotice('');
    const nextAvailability =
      driver.availability_status === 'available' ? 'unavailable' : 'available';
    try {
      const { error: updateError } = await supabase
        .from('provider_profiles')
        .update({ availability_status: nextAvailability })
        .eq('id', driver.id);
      if (updateError) throw updateError;
      setDriver({ ...driver, availability_status: nextAvailability });
      setNotice(copy.availabilityUpdated);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.saveError);
    } finally {
      setSavingAvailability(false);
    }
  }

  async function saveVehicle() {
    if (!driver || savingVehicle) return;
    const passengerValue = passengerCapacity.trim() ? Number(passengerCapacity) : null;
    const cargoValue = cargoCapacityKg.trim() ? Number(cargoCapacityKg) : null;
    if (
      (passengerValue !== null &&
        (!Number.isInteger(passengerValue) || passengerValue < 1 || passengerValue > 100)) ||
      (cargoValue !== null &&
        (!Number.isFinite(cargoValue) || cargoValue < 0 || cargoValue > 1_000_000))
    ) {
      setError(copy.driverInvalidCapacity);
      return;
    }
    if (vehicleModel.length > 120 || vehicleColor.length > 80 || vehicleRegistration.length > 80) {
      setError(copy.driverInvalidVehicleFields);
      return;
    }
    setSavingVehicle(true);
    setError('');
    try {
      if (driver.vehicle_details_enabled) {
        const { error: updateError } = await supabase.rpc('save_provider_transport_profile', {
          p_provider_id: driver.id,
          p_vehicle_type: vehicleType,
          p_vehicle_description: vehicleDescription.trim() || null,
          p_passenger_capacity: passengerValue,
          p_cargo_capacity_kg: cargoValue,
          p_vehicle_model: vehicleModel.trim() || null,
          p_vehicle_color: vehicleColor.trim() || null,
          p_vehicle_registration: vehicleRegistration.trim() || null,
        });
        if (updateError) throw updateError;
      } else {
        const vehicleData = {
          vehicle_type: vehicleType,
          vehicle_description: vehicleDescription.trim() || null,
          passenger_capacity: passengerValue,
          cargo_capacity_kg: cargoValue,
        };
        const result = hasTransportProfile
          ? await supabase
              .from('provider_transport_profiles')
              .update(vehicleData)
              .eq('provider_id', driver.id)
          : await supabase
              .from('provider_transport_profiles')
              .insert({ provider_id: driver.id, ...vehicleData });
        if (result.error) throw result.error;
      }
      setHasTransportProfile(true);
      setEditingVehicle(false);
      await loadDashboard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.saveError);
    } finally {
      setSavingVehicle(false);
    }
  }

  function open(pathname: string) {
    router.push({
      pathname,
      params: { language, providerId: driver?.id ?? requestedProviderId },
    } as unknown as Href);
  }

  async function updateRequestStatus(
    requestId: string,
    status: Exclude<TransportRequestStatus, 'pending'>,
  ) {
    if (!driver?.request_workflow_enabled || updatingRequestId) return;
    setUpdatingRequestId(requestId);
    setError('');
    setNotice('');
    try {
      const { error: updateError } = await supabase.rpc('update_transport_inquiry_status', {
        p_inquiry_id: requestId,
        p_next_status: status,
      });
      if (updateError) throw updateError;
      setNotice(copy.driverRequestUpdated);
      await loadDashboard();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.driverRequestStatusError);
    } finally {
      setUpdatingRequestId(null);
    }
  }

  async function loadMoreRequests() {
    if (!driver || loadingMoreRequests) return;
    setLoadingMoreRequests(true);
    setError('');
    try {
      const requestFields =
        'id, conversation_id, transport_kind, pickup_location, destination_location, passenger_count, cargo_description, contact_preference, contact_phone, instructions, created_at';
      const start = driver.requests.length;
      const requestResult = await supabase.rpc('list_my_transport_requests', {
        p_provider_id: driver.id,
        p_limit: 30,
        p_offset: start,
      });
      if (requestResult.error && !isTransportWorkflowSchemaMissing(requestResult.error)) {
        throw requestResult.error;
      }
      const withStatus =
        requestResult.error && driver.request_workflow_enabled
          ? await supabase
              .from('marketplace_inquiries')
              .select(`${requestFields}, status`)
              .eq('provider_id', driver.id)
              .eq('inquiry_type', 'transport')
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .range(start, start + 29)
          : null;
      const legacy =
        requestResult.error &&
        (!withStatus || (withStatus.error && isTransportWorkflowSchemaMissing(withStatus.error)))
          ? await supabase
              .from('marketplace_inquiries')
              .select(requestFields)
              .eq('provider_id', driver.id)
              .eq('inquiry_type', 'transport')
              .order('created_at', { ascending: false })
              .order('id', { ascending: false })
              .range(start, start + 29)
          : null;
      if (withStatus?.error && !isTransportWorkflowSchemaMissing(withStatus.error)) {
        throw withStatus.error;
      }
      if (legacy?.error) throw legacy.error;
      const rows = requestResult.data
        ? (requestResult.data as (TransportRequestRow & { total_count: number })[])
        : ((legacy?.data ?? withStatus?.data ?? []) as TransportRequestRow[]);
      const nextRequests = normalizeTransportRequests(rows, copy.driverPassengerUnknown);
      setDriver((current) =>
        current
          ? {
              ...current,
              requests: [
                ...current.requests,
                ...nextRequests.filter(
                  (request) => !current.requests.some((item) => item.id === request.id),
                ),
              ],
              request_workflow_enabled:
                current.request_workflow_enabled &&
                (!legacy || Boolean(withStatus && !withStatus.error)),
            }
          : current,
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : copy.loadError);
    } finally {
      setLoadingMoreRequests(false);
    }
  }

  function openConversation(conversationId: string) {
    router.push({
      pathname: '/messages/[conversationId]',
      params: { conversationId, language },
    } as Href);
  }

  const online = driver?.availability_status === 'available';
  const canAcceptRequests =
    driver?.verification_status === 'verified' && driver.availability_status === 'available';
  const pendingRequests = driver?.request_workflow_enabled
    ? driver.requests.filter((request) => request.status === 'pending')
    : (driver?.requests ?? []);
  const historicalRequests =
    driver?.requests.filter(
      (request) => request.status !== 'pending' && request.status !== 'unavailable',
    ) ?? [];
  const requestStatusLabels: Record<TransportRequestStatus, string> = {
    pending: copy.driverTripPending,
    accepted: copy.driverTripAccepted,
    in_progress: copy.driverTripInProgress,
    completed: copy.driverTripCompleted,
    rejected: copy.driverTripRejected,
    cancelled: copy.driverTripCancelled,
    unavailable: copy.driverStatusUnavailable,
  };
  const verificationStatusLabels: Record<string, string> = {
    verified: copy.verified,
    pending: copy.pending,
    under_review: copy.underReview,
    rejected: copy.rejectedStatus,
    suspended: copy.suspendedStatus,
  };
  const contactPreferenceLabels: Record<TransportRequest['contact_preference'], string> = {
    in_app: copy.driverContactInApp,
    phone: copy.driverContactPhone,
    whatsapp: copy.driverContactWhatsApp,
  };
  const activityMetrics = driver
    ? driver.request_workflow_enabled
      ? [
          { label: copy.driverTotalRequests, value: driver.activity_summary.total_requests },
          { label: copy.driverPendingRequests, value: driver.activity_summary.pending_requests },
          {
            label: copy.driverAcceptedRequests,
            value:
              driver.activity_summary.accepted_requests +
              driver.activity_summary.in_progress_requests,
          },
          {
            label: copy.driverCompletedRequests,
            value: driver.activity_summary.completed_requests,
          },
        ]
      : [{ label: copy.driverTotalRequests, value: driver.activity_summary.total_requests }]
    : [];
  const driverStatusTone =
    driver?.verification_status === 'verified'
      ? 'success'
      : driver?.verification_status === 'rejected' || driver?.verification_status === 'suspended'
        ? 'danger'
        : 'warning';
  const vehicleDetails: { label: string; value: string }[] = [];
  if (driver) {
    const details = [
      {
        label: copy.vehicleType,
        value: driver.vehicle_type
          ? (copy.vehicleTypes[driver.vehicle_type as keyof typeof copy.vehicleTypes] ??
            driver.vehicle_type.replace(/_/g, ' '))
          : null,
      },
      { label: copy.vehicleDescription, value: driver.vehicle_description },
      {
        label: copy.passengerCapacity,
        value: driver.passenger_capacity == null ? null : String(driver.passenger_capacity),
      },
      {
        label: copy.cargoCapacity,
        value: driver.cargo_capacity_kg == null ? null : `${driver.cargo_capacity_kg} kg`,
      },
      { label: copy.vehicleModel, value: driver.vehicle_model },
      { label: copy.vehicleColor, value: driver.vehicle_color },
      {
        label: copy.vehicleRegistration,
        value: driver.vehicle_registration,
      },
    ];
    for (const detail of details) {
      if (detail.value) vehicleDetails.push({ label: detail.label, value: detail.value });
    }
  }

  function renderRequest(request: TransportRequest) {
    const actions: {
      status: Exclude<TransportRequestStatus, 'pending'>;
      label: string;
    }[] =
      request.status === 'pending'
        ? [
            { status: 'accepted', label: copy.driverAccept },
            { status: 'rejected', label: copy.driverReject },
          ]
        : request.status === 'accepted'
          ? [
              { status: 'in_progress', label: copy.driverStart },
              { status: 'cancelled', label: copy.driverCancel },
            ]
          : request.status === 'in_progress'
            ? [
                { status: 'completed', label: copy.driverComplete },
                { status: 'cancelled', label: copy.driverCancel },
              ]
            : [];
    const transportLabel =
      copy.vehicleTypes[request.transport_kind as keyof typeof copy.vehicleTypes] ??
      request.transport_kind.replace(/_/g, ' ');

    return (
      <View
        key={request.id}
        style={[
          workspaceStyles.requestCard,
          request.status === 'pending' && workspaceStyles.requestCardPending,
        ]}
      >
        <View style={workspaceStyles.requestHeader}>
          <View style={workspaceStyles.requestTitleBlock}>
            <Text style={workspaceStyles.actionTitle}>{request.customer_name}</Text>
            <Text style={workspaceStyles.caption}>
              {transportLabel}
              {request.passenger_count
                ? ` · ${request.passenger_count} ${copy.driverPassengerCount}`
                : ''}
            </Text>
          </View>
          <WorkspaceStatusBadge
            label={requestStatusLabels[request.status]}
            tone={
              request.status === 'completed' || request.status === 'accepted'
                ? 'success'
                : request.status === 'pending' || request.status === 'in_progress'
                  ? 'warning'
                  : request.status === 'rejected' || request.status === 'cancelled'
                    ? 'danger'
                    : 'neutral'
            }
          />
        </View>
        <View style={workspaceStyles.requestDetail}>
          <Text style={workspaceStyles.requestLabel}>{copy.driverRequestPickup}</Text>
          <Text style={workspaceStyles.requestValue}>{request.pickup_location}</Text>
        </View>
        <View style={workspaceStyles.requestDetail}>
          <Text style={workspaceStyles.requestLabel}>{copy.driverRequestDestination}</Text>
          <Text style={workspaceStyles.requestValue}>{request.destination_location}</Text>
        </View>
        <Text style={workspaceStyles.caption}>
          {copy.driverRequestDate}:{' '}
          {new Date(request.created_at).toLocaleString(language === 'fr' ? 'fr-FR' : 'en')}
        </Text>
        <Text style={workspaceStyles.caption}>
          {copy.driverContactPreference}: {contactPreferenceLabels[request.contact_preference]}
        </Text>
        {request.contact_phone ? (
          <Text style={workspaceStyles.caption}>
            {copy.driverCustomerPhone}: {request.contact_phone}
          </Text>
        ) : null}
        {request.cargo_description ? (
          <Text style={workspaceStyles.caption}>
            {copy.driverCargoDetails}: {request.cargo_description}
          </Text>
        ) : null}
        {request.instructions ? (
          <Text style={workspaceStyles.body}>{request.instructions}</Text>
        ) : null}
        {request.status === 'pending' && driver?.request_workflow_enabled && !canAcceptRequests ? (
          <View style={workspaceStyles.warningCard}>
            <Text style={workspaceStyles.warningText}>{copy.driverVerifiedOnlineRequired}</Text>
          </View>
        ) : null}
        <View style={workspaceStyles.requestActions}>
          <Pressable
            style={workspaceStyles.secondaryButton}
            onPress={() => openConversation(request.conversation_id)}
            accessibilityRole="button"
          >
            <Text style={workspaceStyles.secondaryButtonText}>{copy.driverContactCustomer}</Text>
          </Pressable>
          {driver?.request_workflow_enabled
            ? actions.map((action) => (
                <Pressable
                  key={action.status}
                  style={[
                    workspaceStyles.secondaryButton,
                    action.status === 'accepted' &&
                      !canAcceptRequests &&
                      workspaceStyles.disabledButton,
                  ]}
                  onPress={() => void updateRequestStatus(request.id, action.status)}
                  disabled={
                    updatingRequestId !== null ||
                    (action.status === 'accepted' && !canAcceptRequests)
                  }
                  accessibilityRole="button"
                >
                  <Text style={workspaceStyles.secondaryButtonText}>
                    {updatingRequestId === request.id ? copy.loading : action.label}
                  </Text>
                </Pressable>
              ))
            : null}
        </View>
      </View>
    );
  }

  return (
    <ProviderWorkspaceShell
      title={copy.driverTitle}
      subtitle={copy.driverSubtitle}
      language={language}
      onLanguageChange={setLanguage}
      loading={loading}
      error={error}
      onRetry={() => void loadDashboard()}
    >
      {driver && !loading && !error ? (
        <>
          <View style={workspaceStyles.heroCard}>
            <View style={workspaceStyles.identityRow}>
              <ProfileAvatar
                uri={driver.profile_photo_url}
                name={driver.professional_name}
                size={72}
              />
              <View style={workspaceStyles.identityCopy}>
                <Text style={workspaceStyles.eyebrow}>{copy.driverTitle}</Text>
                <Text style={workspaceStyles.heroTitle}>{driver.professional_name}</Text>
                <View style={workspaceStyles.badges}>
                  <WorkspaceStatusBadge
                    label={
                      verificationStatusLabels[driver.verification_status] ??
                      driver.verification_status
                    }
                    tone={driverStatusTone}
                  />
                  <WorkspaceStatusBadge
                    label={
                      driver.availability_status === 'available'
                        ? copy.driverAvailable
                        : driver.availability_status === 'busy'
                          ? copy.driverBusy
                          : copy.driverUnavailable
                    }
                    tone={online ? 'success' : 'neutral'}
                  />
                </View>
              </View>
            </View>
            <View style={workspaceStyles.metrics}>
              {driver.request_workflow_enabled ? (
                <>
                  <WorkspaceMetric
                    label={copy.driverPendingRequests}
                    value={driver.activity_summary.pending_requests}
                    tone={driver.activity_summary.pending_requests ? 'warning' : 'default'}
                  />
                  <WorkspaceMetric
                    label={copy.driverAcceptedRequests}
                    value={
                      driver.activity_summary.accepted_requests +
                      driver.activity_summary.in_progress_requests
                    }
                    tone="primary"
                  />
                  <WorkspaceMetric
                    label={copy.driverCompletedRequests}
                    value={driver.activity_summary.completed_requests}
                  />
                </>
              ) : (
                <WorkspaceMetric
                  label={copy.driverTotalRequests}
                  value={driver.activity_summary.total_requests}
                />
              )}
              <WorkspaceMetric label={copy.driverDocumentsCount} value={driver.document_count} />
            </View>
            <Pressable
              style={workspaceStyles.primaryButton}
              onPress={() => void toggleAvailability()}
              disabled={savingAvailability}
              accessibilityRole="button"
            >
              <Text style={workspaceStyles.primaryButtonText}>
                {savingAvailability
                  ? copy.driverUpdating
                  : online
                    ? copy.driverGoOffline
                    : copy.driverGoOnline}
              </Text>
            </Pressable>
            {notice ? <Text style={workspaceStyles.body}>{notice}</Text> : null}
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading
              title={copy.driverIncomingRequests}
              subtitle={copy.driverActivitySummary}
            />
            {pendingRequests.length ? (
              pendingRequests.map(renderRequest)
            ) : (
              <WorkspaceEmptyState
                message={
                  driver.request_workflow_enabled
                    ? copy.driverNoPendingRequests
                    : copy.driverNoRequests
                }
              />
            )}
          </View>

          <View style={workspaceStyles.card}>
            <WorkspaceSectionHeading title={copy.driverVehicle} />
            {editingVehicle ? (
              <>
                <Text style={styles.fieldLabel}>{copy.vehicleType}</Text>
                <View style={styles.vehicleTypes}>
                  {vehicleTypes.map((type) => (
                    <Pressable
                      key={type}
                      style={[styles.vehicleType, type === vehicleType && styles.vehicleTypeActive]}
                      onPress={() => setVehicleType(type)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: type === vehicleType }}
                    >
                      <Text
                        style={[
                          styles.vehicleTypeText,
                          type === vehicleType && styles.vehicleTypeTextActive,
                        ]}
                      >
                        {copy.vehicleTypes[type]}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.fieldLabel}>{copy.vehicleDescription}</Text>
                <TextInput
                  style={styles.input}
                  value={vehicleDescription}
                  onChangeText={setVehicleDescription}
                  maxLength={2000}
                  multiline
                />
                {driver.vehicle_details_enabled ? (
                  <>
                    <Text style={styles.fieldLabel}>{copy.vehicleModel}</Text>
                    <TextInput
                      style={styles.input}
                      value={vehicleModel}
                      onChangeText={setVehicleModel}
                      maxLength={120}
                    />
                    <Text style={styles.fieldLabel}>{copy.vehicleColor}</Text>
                    <TextInput
                      style={styles.input}
                      value={vehicleColor}
                      onChangeText={setVehicleColor}
                      maxLength={80}
                    />
                    <Text style={styles.fieldLabel}>{copy.vehicleRegistration}</Text>
                    <TextInput
                      style={styles.input}
                      value={vehicleRegistration}
                      onChangeText={setVehicleRegistration}
                      maxLength={80}
                      autoCapitalize="characters"
                    />
                  </>
                ) : null}
                <Text style={styles.fieldLabel}>{copy.passengerCapacity}</Text>
                <TextInput
                  style={styles.input}
                  value={passengerCapacity}
                  onChangeText={setPassengerCapacity}
                  keyboardType="number-pad"
                  maxLength={3}
                />
                <Text style={styles.fieldLabel}>{copy.cargoCapacity}</Text>
                <TextInput
                  style={styles.input}
                  value={cargoCapacityKg}
                  onChangeText={setCargoCapacityKg}
                  keyboardType="decimal-pad"
                  maxLength={12}
                />
                <Pressable
                  style={workspaceStyles.primaryButton}
                  onPress={() => void saveVehicle()}
                  disabled={savingVehicle}
                  accessibilityRole="button"
                >
                  <Text style={workspaceStyles.primaryButtonText}>
                    {savingVehicle ? copy.driverSaving : copy.saveVehicle}
                  </Text>
                </Pressable>
              </>
            ) : vehicleDetails.length ? (
              vehicleDetails.map((detail) => (
                <View key={detail.label} style={workspaceStyles.metaRow}>
                  <Text style={workspaceStyles.metaLabel}>{detail.label}</Text>
                  <Text style={workspaceStyles.metaValue}>{detail.value}</Text>
                </View>
              ))
            ) : (
              <WorkspaceEmptyState message={copy.vehicleNotConfigured} />
            )}
            {!editingVehicle ? (
              <Pressable
                style={workspaceStyles.primaryButton}
                onPress={() => setEditingVehicle(true)}
                accessibilityRole="button"
              >
                <Text style={workspaceStyles.primaryButtonText}>{copy.editVehicle}</Text>
              </Pressable>
            ) : null}
            {driver.portfolio_urls.length ? (
              <View style={styles.gallery}>
                {driver.portfolio_urls.map((uri) => (
                  <Image key={uri} source={{ uri }} style={styles.galleryImage} />
                ))}
              </View>
            ) : (
              <WorkspaceEmptyState message={copy.driverNoVehiclePhotos} />
            )}
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.driverRequestDetails} />
            <View style={workspaceStyles.metrics}>
              {activityMetrics.map((metric) => (
                <WorkspaceMetric key={metric.label} label={metric.label} value={metric.value} />
              ))}
            </View>
            {historicalRequests.length ? (
              historicalRequests.map(renderRequest)
            ) : (
              <WorkspaceEmptyState message={copy.driverNoRequests} />
            )}
            {driver.requests.length < driver.inquiry_count ? (
              <Pressable
                style={workspaceStyles.secondaryButton}
                onPress={() => void loadMoreRequests()}
                disabled={loadingMoreRequests}
                accessibilityRole="button"
              >
                <Text style={workspaceStyles.secondaryButtonText}>
                  {loadingMoreRequests ? copy.loading : copy.driverLoadMoreRequests}
                </Text>
              </Pressable>
            ) : null}
            {!driver.request_workflow_enabled || !driver.vehicle_details_enabled ? (
              <View style={workspaceStyles.warningCard}>
                <Text style={workspaceStyles.warningText}>
                  {copy.driverLifecycleMigrationRequired}
                </Text>
              </View>
            ) : null}
            <Text style={workspaceStyles.body}>{copy.driverTripLocationNote}</Text>
          </View>

          <View style={workspaceStyles.section}>
            <WorkspaceSectionHeading title={copy.driverManagement} />
            <View style={workspaceStyles.actions}>
              {driver.application_id ? (
                <WorkspaceAction
                  title={copy.driverDocuments}
                  detail={copy.open}
                  onPress={() =>
                    router.push({
                      pathname: '/provider/verification/[id]',
                      params: { id: driver.application_id ?? '', language },
                    } as Href)
                  }
                />
              ) : null}
              <WorkspaceAction
                title={copy.driverPhotos}
                detail={copy.open}
                onPress={() => open('/provider/portfolio')}
              />
              <WorkspaceAction
                title={copy.driverProfilePhoto}
                detail={copy.driverProfilePhotoDetail}
                onPress={() => open('/provider/profile')}
              />
              <WorkspaceAction
                title={getTranslations(language).messaging.openInbox}
                detail={getTranslations(language).messaging.openInbox}
                onPress={() => open('/messages')}
              />
              <WorkspaceAction
                title={getTranslations(language).providerMarketplace.dashboardStorefront}
                detail={copy.open}
                onPress={() => open('/provider/storefront')}
              />
            </View>
          </View>
        </>
      ) : null}
    </ProviderWorkspaceShell>
  );
}

const styles = {
  gallery: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8, marginTop: 12 },
  galleryImage: { width: 78, height: 78, borderRadius: 9 },
  fieldLabel: {
    color: '#17354A',
    fontSize: 12,
    fontWeight: '800' as const,
    marginTop: 12,
    marginBottom: 5,
  },
  vehicleTypes: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 7 },
  vehicleType: {
    alignItems: 'center' as const,
    borderColor: '#DDE6E8',
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: 'center' as const,
    minHeight: 42,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  vehicleTypeActive: { backgroundColor: '#E8F4EC', borderColor: '#16804A' },
  vehicleTypeText: { color: '#526873', fontSize: 11, fontWeight: '700' as const },
  vehicleTypeTextActive: { color: '#16804A' },
  input: {
    borderColor: '#DDE6E8',
    borderRadius: 12,
    borderWidth: 1,
    color: '#143A32',
    minHeight: 46,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
};

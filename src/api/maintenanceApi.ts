import { getToken } from '../auth/session';
import type { AssetStatus } from './assetApi';

export type MaintenanceStatus = 'Scheduled' | 'In Progress' | 'Completed' | 'Cancelled';
export type MaintenanceType = 'Preventive' | 'Corrective';

export interface GlobalMaintenanceItem {
  maintenance_id: string;
  asset_id: string;
  asset_name: string;
  asset_category: string;
  asset_location: string;
  asset_status: AssetStatus;
  asset_custodian: string;
  service_date: string;
  next_service_date: string | null;
  maintenance_type: MaintenanceType;
  service_vendor: string;
  technician: string | null;
  maintenance_cost: number;
  status: MaintenanceStatus;
  effective_status: string;
  is_overdue: boolean;
  is_upcoming: boolean;
  service_notes: string | null;
  created_at: string;
  created_by: string;
}

export interface GlobalMaintenanceSummary {
  total_records: number;
  upcoming_maintenance: number;
  overdue_maintenance: number;
  completed_maintenance: number;
  in_progress_maintenance: number;
  scheduled_maintenance: number;
  cancelled_maintenance: number;
  total_expenditure: number;
}

export interface GlobalMaintenanceListResponse {
  summary: GlobalMaintenanceSummary;
  items: GlobalMaintenanceItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface GlobalMaintenanceAssetInfo {
  asset_id: string;
  name: string;
  category: string;
  status: string;
  location: string;
  custodian: string;
  serial_number: string | null;
  vendor_name: string;
  warranty_period: string;
}

export interface GlobalMaintenanceDetailResponse {
  record: GlobalMaintenanceItem;
  asset: GlobalMaintenanceAssetInfo;
  asset_history: GlobalMaintenanceItem[];
}

export interface GlobalMaintenanceCreatePayload {
  asset_id: string;
  service_date: string;
  next_service_date?: string | null;
  maintenance_type: MaintenanceType;
  service_vendor: string;
  technician?: string | null;
  maintenance_cost: number;
  status: MaintenanceStatus;
  service_notes?: string | null;
  asset_status?: AssetStatus;
}

export interface GlobalMaintenanceUpdatePayload {
  service_date?: string;
  next_service_date?: string | null;
  clear_next_service_date?: boolean;
  maintenance_type?: MaintenanceType;
  service_vendor?: string;
  technician?: string | null;
  maintenance_cost?: number;
  status?: MaintenanceStatus;
  service_notes?: string | null;
  asset_status?: AssetStatus;
}

export class MaintenanceApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'MaintenanceApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const response = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const body = (await response.json().catch(() => ({}))) as { detail?: string | { msg: string }[] };
  if (!response.ok) {
    const detail = Array.isArray(body.detail) ? body.detail[0]?.msg : body.detail;
    throw new MaintenanceApiError(response.status, detail || `Maintenance request failed (${response.status})`);
  }
  return body as T;
}

export function listGlobalMaintenance(params: {
  search?: string;
  status?: string;
  maintenanceType?: string;
  assetId?: string;
  sortBy?: 'service_date' | 'next_service_date' | 'maintenance_cost' | 'created_at';
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
} = {}): Promise<GlobalMaintenanceListResponse> {
  const query = new URLSearchParams();
  if (params.search && params.search.trim()) query.set('search', params.search.trim());
  if (params.status && params.status !== 'ALL') query.set('status', params.status);
  if (params.maintenanceType && params.maintenanceType !== 'ALL') {
    query.set('maintenance_type', params.maintenanceType);
  }
  if (params.assetId) query.set('asset_id', params.assetId);
  if (params.sortBy) query.set('sort_by', params.sortBy);
  if (params.sortDir) query.set('sort_dir', params.sortDir);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('page_size', String(params.pageSize));
  const qs = query.toString();
  return request<GlobalMaintenanceListResponse>(`/api/maintenance${qs ? `?${qs}` : ''}`);
}

export function createGlobalMaintenance(
  payload: GlobalMaintenanceCreatePayload,
): Promise<GlobalMaintenanceItem> {
  return request<GlobalMaintenanceItem>('/api/maintenance', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function getGlobalMaintenanceDetail(
  maintenanceId: string,
): Promise<GlobalMaintenanceDetailResponse> {
  return request<GlobalMaintenanceDetailResponse>(
    `/api/maintenance/${encodeURIComponent(maintenanceId)}`,
  );
}

export function updateGlobalMaintenance(
  maintenanceId: string,
  payload: GlobalMaintenanceUpdatePayload,
): Promise<GlobalMaintenanceItem> {
  return request<GlobalMaintenanceItem>(
    `/api/maintenance/${encodeURIComponent(maintenanceId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export function deleteGlobalMaintenance(
  maintenanceId: string,
): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/api/maintenance/${encodeURIComponent(maintenanceId)}`,
    {
      method: 'DELETE',
    },
  );
}

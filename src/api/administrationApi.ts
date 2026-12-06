import { getToken } from '../auth/session';

export interface AdminOverview {
  total_departments: number;
  active_departments: number;
  total_categories: number;
  active_categories: number;
  total_locations: number;
  active_locations: number;
  total_settings: number;
  total_assets: number;
  total_consumables: number;
}

export interface AdminDepartmentRecord {
  id: number;
  code: string;
  name: string;
  cost_center: string | null;
  budget_annual: number | null;
  is_active: boolean;
  user_count: number;
  created_at: string;
}

export interface AssetCategoryRecord {
  id: number;
  code: string;
  name: string;
  asset_class: 'Non-Consumable' | 'Consumable';
  sub_category: string | null;
  default_depreciation: string | null;
  description: string | null;
  is_active: boolean;
  asset_count: number;
  created_at: string;
  updated_at: string;
}

export type SiteType = 'Office' | 'Lab' | 'Warehouse' | 'Server Room' | 'Workshop' | 'Other';

export interface FacilityLocationRecord {
  id: number;
  code: string;
  name: string;
  site_type: SiteType;
  building: string | null;
  floor_or_zone: string | null;
  address: string | null;
  is_active: boolean;
  asset_count: number;
  created_at: string;
  updated_at: string;
}

export interface OrganizationSettingRecord {
  id: number;
  setting_key: string;
  setting_value: string;
  value_type: string;
  category: string;
  label: string;
  description: string | null;
  updated_at: string;
}

export class AdministrationApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'AdministrationApiError';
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
    throw new AdministrationApiError(
      response.status,
      detail || `Administration request failed (${response.status})`,
    );
  }
  return body as T;
}

export function getAdminOverview(): Promise<AdminOverview> {
  return request<AdminOverview>('/api/administration/overview');
}

// ── Departments ────────────────────────────────────────────────────────────────

export function listAdminDepartments(params: { search?: string; is_active?: boolean } = {}): Promise<{
  items: AdminDepartmentRecord[];
  total: number;
}> {
  const query = new URLSearchParams();
  if (params.search && params.search.trim()) query.set('search', params.search.trim());
  if (params.is_active !== undefined) query.set('is_active', String(params.is_active));
  const qs = query.toString();
  return request(`/api/administration/departments${qs ? `?${qs}` : ''}`);
}

export function createAdminDepartment(payload: {
  code: string;
  name: string;
  cost_center?: string | null;
  budget_annual?: number | null;
}): Promise<AdminDepartmentRecord> {
  return request('/api/administration/departments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateAdminDepartment(
  departmentId: number,
  payload: {
    name?: string;
    cost_center?: string | null;
    budget_annual?: number | null;
    is_active?: boolean;
  },
): Promise<AdminDepartmentRecord> {
  return request(`/api/administration/departments/${departmentId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function toggleAdminDepartmentStatus(
  departmentId: number,
  is_active: boolean,
): Promise<AdminDepartmentRecord> {
  return request(`/api/administration/departments/${departmentId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active }),
  });
}

export function deleteAdminDepartment(departmentId: number): Promise<{ message: string }> {
  return request(`/api/administration/departments/${departmentId}`, {
    method: 'DELETE',
  });
}

// ── Categories ─────────────────────────────────────────────────────────────────

export function listCategories(params: {
  search?: string;
  asset_class?: string;
  is_active?: boolean;
} = {}): Promise<{ items: AssetCategoryRecord[]; total: number }> {
  const query = new URLSearchParams();
  if (params.search && params.search.trim()) query.set('search', params.search.trim());
  if (params.asset_class && params.asset_class !== 'ALL') query.set('asset_class', params.asset_class);
  if (params.is_active !== undefined) query.set('is_active', String(params.is_active));
  const qs = query.toString();
  return request(`/api/administration/categories${qs ? `?${qs}` : ''}`);
}

export function createCategory(payload: {
  code: string;
  name: string;
  asset_class: 'Non-Consumable' | 'Consumable';
  sub_category?: string | null;
  default_depreciation?: string | null;
  description?: string | null;
}): Promise<AssetCategoryRecord> {
  return request('/api/administration/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateCategory(
  categoryId: number,
  payload: {
    name?: string;
    asset_class?: 'Non-Consumable' | 'Consumable';
    sub_category?: string | null;
    default_depreciation?: string | null;
    description?: string | null;
    is_active?: boolean;
  },
): Promise<AssetCategoryRecord> {
  return request(`/api/administration/categories/${categoryId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function toggleCategoryStatus(
  categoryId: number,
  is_active: boolean,
): Promise<AssetCategoryRecord> {
  return request(`/api/administration/categories/${categoryId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active }),
  });
}

export function deleteCategory(categoryId: number): Promise<{ message: string }> {
  return request(`/api/administration/categories/${categoryId}`, {
    method: 'DELETE',
  });
}

// ── Facility Locations ─────────────────────────────────────────────────────────

export function listLocations(params: {
  search?: string;
  site_type?: string;
  is_active?: boolean;
} = {}): Promise<{ items: FacilityLocationRecord[]; total: number }> {
  const query = new URLSearchParams();
  if (params.search && params.search.trim()) query.set('search', params.search.trim());
  if (params.site_type && params.site_type !== 'ALL') query.set('site_type', params.site_type);
  if (params.is_active !== undefined) query.set('is_active', String(params.is_active));
  const qs = query.toString();
  return request(`/api/administration/locations${qs ? `?${qs}` : ''}`);
}

export function createLocation(payload: {
  code: string;
  name: string;
  site_type: SiteType;
  building?: string | null;
  floor_or_zone?: string | null;
  address?: string | null;
}): Promise<FacilityLocationRecord> {
  return request('/api/administration/locations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateLocation(
  locationId: number,
  payload: {
    name?: string;
    site_type?: SiteType;
    building?: string | null;
    floor_or_zone?: string | null;
    address?: string | null;
    is_active?: boolean;
  },
): Promise<FacilityLocationRecord> {
  return request(`/api/administration/locations/${locationId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function toggleLocationStatus(
  locationId: number,
  is_active: boolean,
): Promise<FacilityLocationRecord> {
  return request(`/api/administration/locations/${locationId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ is_active }),
  });
}

export function deleteLocation(locationId: number): Promise<{ message: string }> {
  return request(`/api/administration/locations/${locationId}`, {
    method: 'DELETE',
  });
}

// ── Organization Settings ──────────────────────────────────────────────────────

export function getAdminSettings(): Promise<{ items: OrganizationSettingRecord[]; total: number }> {
  return request('/api/administration/settings');
}

export function updateAdminSettings(
  settings: Array<{ setting_key: string; setting_value: string | number | boolean }>,
): Promise<{ items: OrganizationSettingRecord[]; total: number }> {
  return request('/api/administration/settings', {
    method: 'PUT',
    body: JSON.stringify({ settings }),
  });
}

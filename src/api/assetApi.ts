import { getToken } from '../auth/session';

export interface NewAssetPayload {
  name: string;
  category: string;
  specification?: string;
  location: string;
  custodian: string;
  custodianId?: string;
  custodianDesignation?: string;
  custodianDepartment?: string;
  purchaseDate: string;
  vendorName: string;
  totalCost: string;
  warrantyPeriod: string;
  invoiceReference?: string;
  documents?: {
    invoiceFileName?: string;
    warrantyFileName?: string;
    photoFileName?: string;
    otherFiles?: string[];
  };
}

export type AssetStatus = 'Active' | 'In Maintenance' | 'Disposed' | 'In Transit';

export interface MaintenanceHistoryApiRecord {
  id: string;
  date: string;
  serviceEvent: string;
  vendor: string;
  cost: string;
  status: 'Completed' | 'Scheduled' | 'In Progress';
}

export interface AuditLogApiRecord {
  id: number;
  action: string;
  asset_identifier: string;
  actor_user_id: number;
  occurred_at: string;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  movement_id: string | null;
  metadata: Record<string, unknown> | null;
}

export interface AssetRecord {
  asset_id: string;
  name: string;
  status: AssetStatus;
  category: string;
  specification: string | null;
  serial_number: string | null;
  location: string;
  custodian: string;
  custodian_id?: string | null;
  custodian_designation?: string | null;
  custodian_department?: string | null;
  purchase_date: string;
  vendor_name: string;
  total_cost: string;
  warranty_period: string;
  invoice_reference: string | null;
  depreciation: string | null;
  allocation_date: string | null;
  documents: Record<string, unknown> | null;
  qr_code_value: string;
  qr_code_data_url: string;
  qr_payload_text?: string | null;
  movement_history: AssetMovementRecord[];
  maintenance_history: MaintenanceHistoryApiRecord[];
  audit_history: AuditLogApiRecord[];
}

export interface AssetListResponse {
  items: AssetRecord[];
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
}

export interface AssetMovementRecord {
  movement_id: string;
  from_location: string;
  to_location: string;
  from_custodian: string;
  to_custodian: string;
  reason: string | null;
  status: 'Initiated' | 'In Transit' | 'Completed' | 'Cancelled';
  initiated_by_user_id: number;
  initiated_at: string;
  completed_at: string | null;
}

export interface AssetTransferResponse {
  movement: AssetMovementRecord;
  asset: AssetRecord;
}

export interface MaintenanceApiRecord {
  maintenance_id: string;
  asset_id: string;
  service_date: string;
  next_service_date?: string | null;
  maintenance_type: 'Preventive' | 'Corrective';
  service_vendor: string;
  technician: string | null;
  maintenance_cost: number;
  status: 'Completed' | 'Scheduled' | 'In Progress' | 'Cancelled';
  service_notes: string | null;
  created_at: string;
  created_by: string;
  asset_status?: AssetStatus;
}

export type ConsumableStockStatus = 'In Stock' | 'Low Stock' | 'Out of Stock';
export type ConsumableOperationType =
  | 'Initial Inward / Batch Receipt'
  | 'Stock Adjustment / Correction'
  | 'Disbursement / Issue';

export interface ConsumableMovementApiRecord {
  movement_id: string;
  timestamp: string;
  operation_type: ConsumableOperationType;
  delta_quantity: number;
  post_balance: number;
  reference: string;
  created_by: string;
}

export interface ConsumableIssueApiRecord {
  issue_id: string;
  issue_date: string;
  quantity: number;
  request_reference: string | null;
  issued_by: string;
  remaining_stock: number;
}

export interface ConsumableApiRecord {
  consumable_id: string;
  name: string;
  category: string;
  batch_id: string;
  location: string;
  available_stock: number;
  threshold: number;
  batch_quantity: number;
  expiry_date: string | null;
  stock_status: ConsumableStockStatus;
  issue_history: ConsumableIssueApiRecord[];
  movement_ledger: ConsumableMovementApiRecord[];
}

export interface ConsumableListResponse {
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  items: ConsumableApiRecord[];
}

export interface EmployeeConsumptionCategoryMetricApiRecord {
  name: string;
  category_key: string;
  categoryKey: string;
  units: number;
  percentage: number;
  color_class: string;
  colorClass: string;
  color: string;
}

export interface EmployeeConsumptionSummaryApiRecord {
  period: string;
  cycle_reference: string;
  cycleReference: string;
  total_issued: number;
  totalIssued: number;
  active_categories_count: number;
  activeCategoriesCount: number;
  distinct_categories_count: number;
  distinctCategoriesCount: number;
  categories: EmployeeConsumptionCategoryMetricApiRecord[];
}

export interface EmployeeConsumableIssueApiRecord {
  id: string;
  issue_id: string;
  item_name: string;
  itemName: string;
  specification: string;
  category: string;
  category_key: string;
  categoryKey: string;
  quantity_issued: number;
  quantityIssued: number;
  fulfillment_date: string;
  fulfillmentDate: string;
  raw_date: string;
  rawDate: string;
  related_request_id: string;
  relatedRequestId: string;
  status: string;
  reference: string;
  icon: string;
  is_current_month: boolean;
  isCurrentMonth: boolean;
}

export interface EmployeeConsumptionListResponse {
  items: EmployeeConsumableIssueApiRecord[];
  summary: EmployeeConsumptionSummaryApiRecord;
  all_time_total_units: number;
  allTimeTotalUnits: number;
  this_month_total_units: number;
  thisMonthTotalUnits: number;
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}


export class AssetApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'AssetApiError';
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
    throw new AssetApiError(response.status, detail || `Asset request failed (${response.status})`);
  }
  return body as T;
}

export function listAssets(params: {
  location?: string;
  custodian?: string;
  category?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<AssetListResponse> {
  const query = new URLSearchParams();
  if (params.location) query.set('location', params.location);
  if (params.custodian) query.set('custodian', params.custodian);
  if (params.category) query.set('category', params.category);
  if (params.status) query.set('status', params.status);
  if (params.search) query.set('search', params.search);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('page_size', String(params.pageSize));
  return request<AssetListResponse>(`/api/assets?${query.toString()}`);
}

export function getAsset(assetId: string): Promise<AssetRecord> {
  return request<AssetRecord>(`/api/assets/${encodeURIComponent(assetId)}`);
}

export function listMyAssets(params: {
  category?: string;
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<AssetListResponse> {
  const query = new URLSearchParams();
  Object.entries({
    category: params.category,
    status: params.status,
    search: params.search,
    page: params.page,
    page_size: params.pageSize,
  }).forEach(([key, value]) => {
    if (value !== undefined && value !== '') query.set(key, String(value));
  });
  return request<AssetListResponse>(`/api/assets/my?${query.toString()}`);
}

export function listMyConsumables(params: {
  timeFilter?: 'all' | 'month';
  category?: string;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<EmployeeConsumptionListResponse> {
  const query = new URLSearchParams();
  Object.entries({
    time_filter: params.timeFilter,
    category: params.category,
    search: params.search,
    page: params.page,
    page_size: params.pageSize,
  }).forEach(([key, value]) => {
    if (value !== undefined && value !== '') query.set(key, String(value));
  });
  return request<EmployeeConsumptionListResponse>(`/api/consumables/my?${query.toString()}`);
}


export function listConsumables(params: {
  search?: string;
  category?: string;
  status?: string;
  expiry?: string;
  location?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<ConsumableListResponse> {
  const query = new URLSearchParams();
  Object.entries({ ...params, page_size: params.pageSize }).forEach(([key, value]) => {
    if (value !== undefined && value !== '') query.set(key, String(value));
  });
  return request<ConsumableListResponse>(`/api/consumables?${query.toString()}`);
}

export function getConsumable(consumableId: string): Promise<ConsumableApiRecord> {
  return request<ConsumableApiRecord>(`/api/consumables/${encodeURIComponent(consumableId)}`);
}

export function createConsumable(payload: {
  name: string;
  category: string;
  batch_id: string;
  location: string;
  initial_stock: number;
  threshold: number;
  expiry_date?: string;
}): Promise<ConsumableApiRecord> {
  return request<ConsumableApiRecord>('/api/consumables', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateConsumable(consumableId: string, payload: {
  name?: string;
  category?: string;
  location?: string;
  threshold?: number;
  batch_id?: string;
  expiry_date?: string | null;
}): Promise<ConsumableApiRecord> {
  return request<ConsumableApiRecord>(`/api/consumables/${encodeURIComponent(consumableId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function updateConsumableStock(consumableId: string, payload: {
  operation_type: Exclude<ConsumableOperationType, 'Disbursement / Issue'>;
  delta_quantity: number;
  reference?: string;
}): Promise<ConsumableApiRecord> {
  return request<ConsumableApiRecord>(`/api/consumables/${encodeURIComponent(consumableId)}/stock`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function issueConsumable(consumableId: string, payload: {
  quantity: number;
  request_reference?: string;
}): Promise<ConsumableApiRecord> {
  return request<ConsumableApiRecord>(`/api/consumables/${encodeURIComponent(consumableId)}/issue`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface AssetTransferPayload {
  destination_location: string;
  new_custodian: string;
  to_custodian_id?: string | null;
  to_custodian_designation?: string | null;
  transfer_reason?: string | null;
  qr_code: string;
}

export interface AssetQrScanResponse {
  valid: boolean;
  stale_label: boolean;
  message: string;
  asset_id: string;
  assigned_person_id: string;
  asset_name: string;
  assigned_person_name: string;
  assigned_designation: string;
  assigned_person_display: string;
  assigned_location: string;
  department: string | null;
  assigned_department?: string | null;
  category: string | null;
  status: string;
  qr_code_value: string;
}

export function initiateTransfer(
  assetId: string,
  payload: AssetTransferPayload,
): Promise<AssetTransferResponse> {
  return request<AssetTransferResponse>(`/api/assets/${encodeURIComponent(assetId)}/transfer`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function listMaintenance(assetId: string): Promise<MaintenanceApiRecord[]> {
  return request<MaintenanceApiRecord[]>(`/api/assets/${encodeURIComponent(assetId)}/maintenance`);
}

export function createMaintenance(
  assetId: string,
  payload: {
    service_date: string;
    maintenance_type: 'Preventive' | 'Corrective';
    service_vendor: string;
    technician?: string;
    maintenance_cost: number;
    service_notes?: string;
    asset_status?: AssetStatus;
  },
): Promise<MaintenanceApiRecord> {
  return request<MaintenanceApiRecord>(`/api/assets/${encodeURIComponent(assetId)}/maintenance`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function registerNewAsset(payload: NewAssetPayload): Promise<AssetRecord> {
  return request<AssetRecord>('/api/assets', {
    method: 'POST',
    body: JSON.stringify({
      name: payload.name,
      category: payload.category,
      specification: payload.specification,
      location: payload.location,
      custodian: payload.custodian,
      ...(payload.custodianId !== undefined ? { custodian_id: payload.custodianId } : {}),
      ...(payload.custodianDesignation !== undefined
        ? { custodian_designation: payload.custodianDesignation }
        : {}),
      ...(payload.custodianDepartment !== undefined
        ? { custodian_department: payload.custodianDepartment }
        : {}),
      purchase_date: payload.purchaseDate,
      vendor_name: payload.vendorName,
      total_cost: payload.totalCost,
      warranty_period: payload.warrantyPeriod,
      invoice_reference: payload.invoiceReference,
      documents: payload.documents,
    }),
  });
}

export interface CustodianDirectoryEntry {
  id: number;
  full_name: string;
  employee_id: string;
  designation: string | null;
  department: string | null;
  role: string;
}

export interface ReassignCustodianPayload {
  custodian: string;
  custodian_id?: string | null;
  custodian_designation?: string | null;
  custodian_department?: string | null;
  location?: string | null;
  reason?: string | null;
}

export function listCustodianDirectory(): Promise<CustodianDirectoryEntry[]> {
  return request<CustodianDirectoryEntry[]>('/api/assets/custodian-directory');
}

export function reassignCustodian(
  assetId: string,
  payload: ReassignCustodianPayload,
): Promise<AssetRecord> {
  return request<AssetRecord>(`/api/assets/${encodeURIComponent(assetId)}/reassign-custodian`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function scanAssetQr(qrCode: string): Promise<AssetQrScanResponse> {
  return request<AssetQrScanResponse>('/api/assets/scan-qr', {
    method: 'POST',
    body: JSON.stringify({ qr_code: qrCode }),
  });
}

export function refreshAssetQr(assetId: string): Promise<AssetRecord> {
  return request<AssetRecord>(`/api/assets/${encodeURIComponent(assetId)}/refresh-qr`, {
    method: 'POST',
  });
}

export function updateAsset(
  assetId: string,
  payload: Partial<NewAssetPayload> & {
    status?: AssetStatus;
    serialNumber?: string;
    serial_number?: string;
    depreciation?: string;
    allocationDate?: string;
    allocation_date?: string;
  }
): Promise<AssetRecord> {
  const normalizedPayload: Record<string, unknown> = {};

  if (payload.name !== undefined) normalizedPayload.name = payload.name;
  if (payload.status !== undefined) normalizedPayload.status = payload.status;
  if (payload.category !== undefined) normalizedPayload.category = payload.category;
  if (payload.specification !== undefined) normalizedPayload.specification = payload.specification;
  if (payload.serialNumber !== undefined) normalizedPayload.serial_number = payload.serialNumber;
  if (payload.serial_number !== undefined) normalizedPayload.serial_number = payload.serial_number;
  if (payload.location !== undefined) normalizedPayload.location = payload.location;
  if (payload.custodian !== undefined) normalizedPayload.custodian = payload.custodian;
  if (payload.custodianId !== undefined) normalizedPayload.custodian_id = payload.custodianId;
  if (payload.custodianDesignation !== undefined) {
    normalizedPayload.custodian_designation = payload.custodianDesignation;
  }
  if (payload.custodianDepartment !== undefined) {
    normalizedPayload.custodian_department = payload.custodianDepartment;
  }
  if (payload.purchaseDate !== undefined) normalizedPayload.purchase_date = payload.purchaseDate;
  if (payload.vendorName !== undefined) normalizedPayload.vendor_name = payload.vendorName;
  if (payload.totalCost !== undefined) normalizedPayload.total_cost = payload.totalCost;
  if (payload.warrantyPeriod !== undefined) normalizedPayload.warranty_period = payload.warrantyPeriod;
  if (payload.invoiceReference !== undefined) normalizedPayload.invoice_reference = payload.invoiceReference;
  if (payload.depreciation !== undefined) normalizedPayload.depreciation = payload.depreciation;
  if (payload.allocationDate !== undefined) normalizedPayload.allocation_date = payload.allocationDate;
  if (payload.allocation_date !== undefined) normalizedPayload.allocation_date = payload.allocation_date;
  if (payload.documents !== undefined) normalizedPayload.documents = payload.documents;

  return request<AssetRecord>(`/api/assets/${encodeURIComponent(assetId)}`, {
    method: 'PUT',
    body: JSON.stringify(normalizedPayload),
  });
}

export interface AssetValuationApiRecord {
  valuation_id: string;
  id: string;
  asset_id: string;
  assetId: string;
  effective_date: string;
  effectiveDate: string;
  previous_value: number | null;
  previousValue: number | null;
  new_recorded_value: number;
  newRecordedValue: number;
  formula_used: string | null;
  formulaUsed: string | null;
  notes: string;
  reference: string | null;
  updated_by: string;
  updatedBy: string;
  recorded_at: string;
  recordedAt: string;
}

export interface AssetValuationSummaryApiRecord {
  asset_id: string;
  assetId: string;
  original_acquisition_cost: string;
  originalAcquisitionCost: string;
  current_recorded_value: string;
  currentRecordedValue: string;
  last_valuation_update: string | null;
  lastValuationUpdate: string | null;
  configured_depreciation_formula: string | null;
  configuredDepreciationFormula: string | null;
}

export interface AssetValuationResponseApiRecord {
  summary: AssetValuationSummaryApiRecord;
  items: AssetValuationApiRecord[];
  valuations: AssetValuationApiRecord[];
  history: AssetValuationApiRecord[];
  total: number;
}

export interface AssetValuationCreatePayload {
  effectiveDate: string;
  newRecordedValue: number | string;
  formulaUsed?: string;
  notes: string;
  reference?: string;
}

export function getAssetValuations(assetId: string): Promise<AssetValuationResponseApiRecord> {
  return request<AssetValuationResponseApiRecord>(`/api/assets/${encodeURIComponent(assetId)}/valuations`);
}

export function recordAssetValuation(
  assetId: string,
  payload: AssetValuationCreatePayload,
): Promise<AssetValuationApiRecord> {
  return request<AssetValuationApiRecord>(`/api/assets/${encodeURIComponent(assetId)}/valuations`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface AssetBulkUploadRowError {
  row: number;
  error: string;
}

export interface AssetBulkUploadResponse {
  total_rows: number;
  successful_count: number;
  failed_count: number;
  created_assets: any[];
  errors: AssetBulkUploadRowError[];
}

export async function uploadAssetBulkExcel(file: File): Promise<AssetBulkUploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  const token = getToken();
  const response = await fetch('/api/assets/bulk', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!response.ok) {
    const errorBody = await response.json().catch(() => null);
    throw new Error(errorBody?.detail || `Upload failed with status ${response.status}`);
  }
  return response.json();
}

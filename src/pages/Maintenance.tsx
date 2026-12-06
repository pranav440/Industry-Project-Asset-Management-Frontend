import React, { useCallback, useEffect, useState } from 'react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { AssetStatusBadge } from '../components/AssetStatusBadge';
import { listAssets, type AssetRecord, type AssetStatus } from '../api/assetApi';
import {
  createGlobalMaintenance,
  deleteGlobalMaintenance,
  getGlobalMaintenanceDetail,
  listGlobalMaintenance,
  updateGlobalMaintenance,
  MaintenanceApiError,
  type GlobalMaintenanceDetailResponse,
  type GlobalMaintenanceItem,
  type GlobalMaintenanceSummary,
  type MaintenanceStatus,
  type MaintenanceType,
} from '../api/maintenanceApi';
import { getUser } from '../auth/session';
import './AssetMaintenance.css';
import './Maintenance.css';

interface MaintenancePageProps {
  onNavigate?: (route: string) => void;
  onSignOut?: () => void;
}

interface GlobalMaintenanceFormState {
  assetId: string;
  serviceDate: string;
  nextServiceDate: string;
  maintenanceType: '' | MaintenanceType;
  serviceVendor: string;
  technician: string;
  maintenanceCost: string;
  status: MaintenanceStatus;
  serviceNotes: string;
}

interface GlobalMaintenanceFormErrors {
  assetId?: string;
  serviceDate?: string;
  nextServiceDate?: string;
  maintenanceType?: string;
  serviceVendor?: string;
  maintenanceCost?: string;
  serviceNotes?: string;
}

const DEFAULT_SUMMARY: GlobalMaintenanceSummary = {
  total_records: 0,
  upcoming_maintenance: 0,
  overdue_maintenance: 0,
  completed_maintenance: 0,
  in_progress_maintenance: 0,
  scheduled_maintenance: 0,
  cancelled_maintenance: 0,
  total_expenditure: 0,
};

function formatDateDisplay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export const MaintenancePage: React.FC<MaintenancePageProps> = ({
  onNavigate,
  onSignOut,
}) => {
  const user = getUser();
  const userName = user?.full_name || 'Administrator';
  const userRoleSubtitle = user?.role
    ? user.role.charAt(0).toUpperCase() + user.role.slice(1)
    : 'Administrator';
  const userRole = user?.role || 'admin';

  // List & Summary state
  const [summary, setSummary] = useState<GlobalMaintenanceSummary>(DEFAULT_SUMMARY);
  const [records, setRecords] = useState<GlobalMaintenanceItem[]>([]);
  const [assetsCatalog, setAssetsCatalog] = useState<AssetRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const pageSize = 10;

  // Filters & Sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [sortOption, setSortOption] = useState('service_date:desc');

  // Loading / Feedback
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);

  // Add / Edit Modal state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<GlobalMaintenanceItem | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [updateAssetStatusFlag, setUpdateAssetStatusFlag] = useState(false);

  const [formData, setFormData] = useState<GlobalMaintenanceFormState>({
    assetId: '',
    serviceDate: new Date().toISOString().slice(0, 10),
    nextServiceDate: '',
    maintenanceType: '',
    serviceVendor: '',
    technician: '',
    maintenanceCost: '',
    status: 'Completed',
    serviceNotes: '',
  });
  const [formErrors, setFormErrors] = useState<GlobalMaintenanceFormErrors>({});

  // Detail Drawer / Modal state
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<GlobalMaintenanceDetailResponse | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Delete Confirmation state
  const [recordToDelete, setRecordToDelete] = useState<GlobalMaintenanceItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const getErrorMessage = (err: unknown, fallback: string): string => {
    const status = (err as MaintenanceApiError)?.status;
    const msg = (err as { message?: string })?.message || (err instanceof Error ? err.message : '');
    if (status === 401) return 'Your session has expired. Please sign in again.';
    if (status === 403) return 'Admin access is required to manage maintenance records.';
    if (status && status >= 500) return 'The maintenance service is temporarily unavailable. Please retry.';
    return msg || fallback;
  };

  const loadMaintenanceData = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const [sortBy, sortDir] = sortOption.split(':') as [
      'service_date' | 'next_service_date' | 'maintenance_cost' | 'created_at',
      'asc' | 'desc',
    ];
    try {
      const response = await listGlobalMaintenance({
        search: searchTerm.trim() || undefined,
        status: statusFilter,
        maintenanceType: typeFilter,
        sortBy,
        sortDir,
        page,
        pageSize,
      });
      setSummary(response.summary);
      setRecords(response.items);
      setTotal(response.total);
      setTotalPages(Math.max(1, response.total_pages));
    } catch (err) {
      setApiError(getErrorMessage(err, 'Unable to load maintenance records.'));
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [searchTerm, statusFilter, typeFilter, sortOption, page]);

  const loadAssetsCatalog = useCallback(async () => {
    try {
      const res = await listAssets({ page: 1, pageSize: 100 });
      setAssetsCatalog(res.items || []);
    } catch {
      // Handled gracefully inside modal if empty
    }
  }, []);

  useEffect(() => {
    loadMaintenanceData();
  }, [loadMaintenanceData]);

  useEffect(() => {
    loadAssetsCatalog();
  }, [loadAssetsCatalog]);

  const selectedAssetObj = assetsCatalog.find((a) => a.asset_id === formData.assetId);

  const handleOpenCreateModal = () => {
    setEditingRecord(null);
    setFormData({
      assetId: '',
      serviceDate: new Date().toISOString().slice(0, 10),
      nextServiceDate: '',
      maintenanceType: '',
      serviceVendor: '',
      technician: '',
      maintenanceCost: '',
      status: 'Completed',
      serviceNotes: '',
    });
    setFormErrors({});
    setSaveError(null);
    setUpdateAssetStatusFlag(false);
    setIsFormOpen(true);
  };

  const handleOpenEditModal = (item: GlobalMaintenanceItem) => {
    setEditingRecord(item);
    setFormData({
      assetId: item.asset_id,
      serviceDate: item.service_date,
      nextServiceDate: item.next_service_date || '',
      maintenanceType: item.maintenance_type,
      serviceVendor: item.service_vendor,
      technician: item.technician || '',
      maintenanceCost: String(item.maintenance_cost),
      status: item.status,
      serviceNotes: item.service_notes || '',
    });
    setFormErrors({});
    setSaveError(null);
    setUpdateAssetStatusFlag(false);
    setIsFormOpen(true);
  };

  const handleCloseFormModal = () => {
    if (isSaving) return;
    setIsFormOpen(false);
  };

  const handleInputChange = <K extends keyof GlobalMaintenanceFormState>(
    field: K,
    value: GlobalMaintenanceFormState[K],
  ) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (field in formErrors) {
      setFormErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const validateForm = (): boolean => {
    const errors: GlobalMaintenanceFormErrors = {};
    if (!editingRecord && !formData.assetId.trim()) {
      errors.assetId = 'Please select an existing asset.';
    }
    if (!formData.serviceDate.trim()) {
      errors.serviceDate = 'Service Date is required.';
    }
    if (
      formData.nextServiceDate.trim() &&
      formData.serviceDate.trim() &&
      formData.nextServiceDate < formData.serviceDate
    ) {
      errors.nextServiceDate = 'Next service date cannot be earlier than service date.';
    }
    if (!formData.maintenanceType) {
      errors.maintenanceType = 'Maintenance Type is required.';
    }
    if (!formData.serviceVendor.trim()) {
      errors.serviceVendor = 'Service Vendor is required.';
    } else if (formData.serviceVendor.length > 255) {
      errors.serviceVendor = 'Service Vendor cannot exceed 255 characters.';
    }
    const costNum = Number(formData.maintenanceCost);
    if (formData.maintenanceCost.trim() === '' || Number.isNaN(costNum) || costNum < 0) {
      errors.maintenanceCost = 'Valid Maintenance Cost (>= 0) is required.';
    }
    if (formData.serviceNotes.length > 2000) {
      errors.serviceNotes = 'Service notes cannot exceed 2000 characters.';
    }
    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !validateForm()) return;

    setIsSaving(true);
    setSaveError(null);

    try {
      let desiredAssetStatus: AssetStatus | undefined;
      if (updateAssetStatusFlag) {
        const currentAssetStatus = editingRecord
          ? editingRecord.asset_status
          : selectedAssetObj?.status;
        if (currentAssetStatus === 'In Maintenance' && formData.status === 'Completed') {
          desiredAssetStatus = 'Active';
        } else if (currentAssetStatus === 'Active' && formData.status === 'In Progress') {
          desiredAssetStatus = 'In Maintenance';
        }
      }

      if (editingRecord) {
        const updated = await updateGlobalMaintenance(editingRecord.maintenance_id, {
          service_date: formData.serviceDate,
          next_service_date: formData.nextServiceDate.trim() ? formData.nextServiceDate : null,
          clear_next_service_date: !formData.nextServiceDate.trim(),
          maintenance_type: formData.maintenanceType as MaintenanceType,
          service_vendor: formData.serviceVendor.trim(),
          technician: formData.technician.trim() || '',
          maintenance_cost: Number(formData.maintenanceCost),
          status: formData.status,
          service_notes: formData.serviceNotes.trim() || '',
          ...(desiredAssetStatus ? { asset_status: desiredAssetStatus } : {}),
        });
        setBannerMessage(`Maintenance record ${updated.maintenance_id} updated successfully.`);
      } else {
        const created = await createGlobalMaintenance({
          asset_id: formData.assetId,
          service_date: formData.serviceDate,
          next_service_date: formData.nextServiceDate.trim() || null,
          maintenance_type: formData.maintenanceType as MaintenanceType,
          service_vendor: formData.serviceVendor.trim(),
          technician: formData.technician.trim() || null,
          maintenance_cost: Number(formData.maintenanceCost),
          status: formData.status,
          service_notes: formData.serviceNotes.trim() || null,
          ...(desiredAssetStatus ? { asset_status: desiredAssetStatus } : {}),
        });
        setBannerMessage(`Maintenance record ${created.maintenance_id} created for ${created.asset_name}.`);
      }

      setIsFormOpen(false);
      await Promise.all([loadMaintenanceData(), loadAssetsCatalog()]);
    } catch (err) {
      setSaveError(getErrorMessage(err, 'Unable to save maintenance record.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleViewDetails = async (item: GlobalMaintenanceItem) => {
    setDetailLoading(true);
    setDetailError(null);
    setDetailData(null);
    try {
      const detail = await getGlobalMaintenanceDetail(item.maintenance_id);
      setDetailData(detail);
    } catch (err) {
      setDetailError(getErrorMessage(err, 'Unable to load maintenance record details.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!recordToDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteGlobalMaintenance(recordToDelete.maintenance_id);
      setBannerMessage(`Maintenance record ${recordToDelete.maintenance_id} deleted.`);
      setRecordToDelete(null);
      await loadMaintenanceData();
    } catch (err) {
      setApiError(getErrorMessage(err, 'Unable to delete maintenance record.'));
      setRecordToDelete(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleResetFilters = () => {
    setSearchTerm('');
    setStatusFilter('ALL');
    setTypeFilter('ALL');
    setSortOption('service_date:desc');
    setPage(1);
  };

  const renderStatusPill = (item: GlobalMaintenanceItem) => {
    if (item.is_overdue) {
      return (
        <span className="amx-maint-status-pill overdue">
          <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>warning</span>
          <span>Overdue</span>
        </span>
      );
    }
    if (item.status === 'Completed') {
      return (
        <span className="amx-maint-status-pill completed">
          <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>check_circle</span>
          <span>Completed</span>
        </span>
      );
    }
    if (item.status === 'In Progress') {
      return (
        <span className="amx-maint-status-pill in-progress">
          <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>engineering</span>
          <span>In Progress</span>
        </span>
      );
    }
    if (item.status === 'Cancelled') {
      return <span className="amx-maint-status-pill cancelled">Cancelled</span>;
    }
    return (
      <span className="amx-maint-status-pill scheduled">
        <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>event</span>
        <span>Scheduled</span>
      </span>
    );
  };

  const activeAssetStatus = editingRecord
    ? editingRecord.asset_status
    : selectedAssetObj?.status;

  const canOfferReturnToActive =
    activeAssetStatus === 'In Maintenance' && formData.status === 'Completed';
  const canOfferMarkInMaintenance =
    activeAssetStatus === 'Active' && formData.status === 'In Progress';

  const handleNav = (subRoute: string) => {
    if (subRoute === 'signout' || subRoute === 'login') {
      onSignOut?.();
      return;
    }
    onNavigate?.(subRoute);
  };

  return (
    <DashboardLayout
      currentNav="Maintenance"
      userName={userName}
      userRoleSubtitle={userRoleSubtitle}
      role={userRole}
      onNavigate={handleNav}
      onSignOut={onSignOut}
      onAddAsset={() => onNavigate?.('assets/new')}
      onSearch={(q) => {
        setSearchTerm(q);
        setPage(1);
      }}
      searchPlaceholder="Search maintenance ID, asset, vendor..."
    >
      <div className="amx-maint-global-container">
        {/* Page Header */}
        <div className="amx-maint-header-row">
          <div className="amx-maint-title-wrap">
            <h1 className="amx-maint-title">Maintenance Management</h1>
            <p className="amx-maint-subtitle">
              Track preventive schedules, corrective service logs, overdue alerts, and maintenance expenditure across all assets.
            </p>
          </div>
          <div className="amx-maint-header-actions">
            <button
              type="button"
              className="amx-maint-btn-secondary"
              onClick={() => onNavigate?.('reports/maintenance')}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '18px' }} aria-hidden="true">
                assessment
              </span>
              <span>Cost vs Value Report</span>
            </button>
            <button
              type="button"
              className="amx-maint-btn-primary"
              onClick={handleOpenCreateModal}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '18px' }} aria-hidden="true">
                add
              </span>
              <span>Add Maintenance Record</span>
            </button>
          </div>
        </div>

        {/* Success Feedback Banner */}
        {bannerMessage && (
          <div className="amx-maint-banner-success" role="status">
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="material-symbols-outlined" style={{ fontSize: '20px' }}>check_circle</span>
              <span>{bannerMessage}</span>
            </div>
            <button
              type="button"
              className="amx-btn-close-banner"
              onClick={() => setBannerMessage(null)}
              aria-label="Dismiss notification"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>close</span>
            </button>
          </div>
        )}

        {/* API Error Banner */}
        {apiError && (
          <div className="amx-maint-banner-error" role="alert">
            <span>{apiError}</span>
            <button type="button" className="amx-maint-btn-secondary" onClick={loadMaintenanceData}>
              Retry
            </button>
          </div>
        )}

        {/* 5 Overview KPI Cards (Derived from Database) */}
        <section className="amx-maint-kpi-grid" aria-label="Maintenance Overview">
          <button
            type="button"
            className="amx-maint-kpi-card"
            onClick={() => {
              setStatusFilter('ALL');
              setPage(1);
            }}
          >
            <div className="amx-maint-kpi-top">
              <span className="amx-maint-kpi-label">Total Records</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon" aria-hidden="true">build</span>
            </div>
            <div className="amx-maint-kpi-val mono">{summary.total_records}</div>
            <div className="amx-maint-kpi-sub">{summary.in_progress_maintenance} currently in progress</div>
          </button>

          <button
            type="button"
            className="amx-maint-kpi-card"
            onClick={() => {
              setStatusFilter('Upcoming');
              setPage(1);
            }}
          >
            <div className="amx-maint-kpi-top">
              <span className="amx-maint-kpi-label">Upcoming Maintenance</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon upcoming" aria-hidden="true">
                event_upcoming
              </span>
            </div>
            <div className="amx-maint-kpi-val mono">{summary.upcoming_maintenance}</div>
            <div className="amx-maint-kpi-sub">Scheduled &amp; upcoming next due</div>
          </button>

          <button
            type="button"
            className={`amx-maint-kpi-card ${summary.overdue_maintenance > 0 ? 'is-alert' : ''}`}
            onClick={() => {
              setStatusFilter('Overdue');
              setPage(1);
            }}
          >
            <div className="amx-maint-kpi-top">
              <span className="amx-maint-kpi-label">Overdue Maintenance</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon overdue" aria-hidden="true">
                notification_important
              </span>
            </div>
            <div
              className="amx-maint-kpi-val mono"
              style={summary.overdue_maintenance > 0 ? { color: '#b91c1c' } : undefined}
            >
              {summary.overdue_maintenance}
            </div>
            <div className="amx-maint-kpi-sub">Past scheduled / due date</div>
          </button>

          <button
            type="button"
            className="amx-maint-kpi-card"
            onClick={() => {
              setStatusFilter('Completed');
              setPage(1);
            }}
          >
            <div className="amx-maint-kpi-top">
              <span className="amx-maint-kpi-label">Completed</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon completed" aria-hidden="true">
                task_alt
              </span>
            </div>
            <div className="amx-maint-kpi-val mono">{summary.completed_maintenance}</div>
            <div className="amx-maint-kpi-sub">Verified service closures</div>
          </button>

          <div className="amx-maint-kpi-card">
            <div className="amx-maint-kpi-top">
              <span className="amx-maint-kpi-label">Total Expenditure</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon" aria-hidden="true">payments</span>
            </div>
            <div className="amx-maint-kpi-val mono">
              ₹{summary.total_expenditure.toLocaleString('en-IN')}
            </div>
            <div className="amx-maint-kpi-sub">Excludes cancelled records</div>
          </div>
        </section>

        {/* Records Table Card */}
        <section className="amx-maint-panel" aria-label="Maintenance Records Table">
          <div className="amx-maint-toolbar">
            <div className="amx-maint-toolbar-filters">
              <div className="amx-maint-search-box">
                <span className="material-symbols-outlined amx-maint-search-icon" aria-hidden="true">search</span>
                <input
                  type="text"
                  className="amx-maint-search-input"
                  placeholder="Search ID, asset, vendor, technician..."
                  aria-label="Search maintenance records"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setPage(1);
                  }}
                />
              </div>

              <select
                className="amx-maint-select"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">All Statuses</option>
                <option value="Upcoming">Upcoming</option>
                <option value="Overdue">Overdue</option>
                <option value="Scheduled">Scheduled</option>
                <option value="In Progress">In Progress</option>
                <option value="Completed">Completed</option>
                <option value="Cancelled">Cancelled</option>
              </select>

              <select
                className="amx-maint-select"
                aria-label="Filter by maintenance type"
                value={typeFilter}
                onChange={(e) => {
                  setTypeFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="ALL">All Types</option>
                <option value="Preventive">Preventive</option>
                <option value="Corrective">Corrective</option>
              </select>

              <select
                className="amx-maint-select"
                aria-label="Sort maintenance records"
                value={sortOption}
                onChange={(e) => {
                  setSortOption(e.target.value);
                  setPage(1);
                }}
              >
                <option value="service_date:desc">Service Date (Newest)</option>
                <option value="service_date:asc">Service Date (Oldest)</option>
                <option value="next_service_date:asc">Next Due (Soonest)</option>
                <option value="maintenance_cost:desc">Cost (Highest)</option>
                <option value="maintenance_cost:asc">Cost (Lowest)</option>
              </select>
            </div>

            <button type="button" className="amx-maint-btn-secondary" onClick={handleResetFilters}>
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }} aria-hidden="true">
                restart_alt
              </span>
              <span>Reset</span>
            </button>
          </div>

          {loading ? (
            <div role="status" className="amx-maintenance-loading-box" style={{ minHeight: '220px' }}>
              <div className="amx-maintenance-spinner" aria-hidden="true" />
              <p>Loading maintenance records...</p>
            </div>
          ) : records.length === 0 ? (
            <div className="amx-maint-empty">
              <span className="material-symbols-outlined" style={{ fontSize: '42px', color: '#94a3b8' }} aria-hidden="true">
                build_circle
              </span>
              <h3>No maintenance records found</h3>
              <p>
                {searchTerm || statusFilter !== 'ALL' || typeFilter !== 'ALL'
                  ? 'No records match your current search or filter settings.'
                  : 'Create your first asset maintenance record to begin tracking service history.'}
              </p>
              <button
                type="button"
                className="amx-maint-btn-primary"
                style={{ marginTop: '10px' }}
                onClick={handleOpenCreateModal}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>add</span>
                <span>Add Maintenance Record</span>
              </button>
            </div>
          ) : (
            <>
              <div className="amx-maint-table-wrap">
                <table className="amx-maint-table">
                  <thead>
                    <tr>
                      <th scope="col">Maintenance ID</th>
                      <th scope="col">Asset</th>
                      <th scope="col">Type</th>
                      <th scope="col">Service Date</th>
                      <th scope="col">Next Service</th>
                      <th scope="col">Vendor</th>
                      <th scope="col">Technician</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Cost</th>
                      <th scope="col">Status</th>
                      <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((item) => (
                      <tr key={item.maintenance_id}>
                        <td>
                          <span className="amx-maint-id-pill">{item.maintenance_id}</span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="amx-maint-asset-link"
                            onClick={() => onNavigate?.(`assets/${item.asset_id}/maintenance`)}
                            title={`Open maintenance history for ${item.asset_name}`}
                          >
                            <span className="amx-maint-asset-name">{item.asset_name}</span>
                            <span className="amx-maint-asset-id">{item.asset_id}</span>
                          </button>
                        </td>
                        <td>
                          <span
                            className={`amx-maint-type-badge ${
                              item.maintenance_type === 'Corrective' ? 'corrective' : ''
                            }`}
                          >
                            {item.maintenance_type}
                          </span>
                        </td>
                        <td>{formatDateDisplay(item.service_date)}</td>
                        <td>{formatDateDisplay(item.next_service_date)}</td>
                        <td>{item.service_vendor}</td>
                        <td>{item.technician || '—'}</td>
                        <td className="amx-maint-cost">
                          ₹{item.maintenance_cost.toLocaleString('en-IN')}
                        </td>
                        <td>{renderStatusPill(item)}</td>
                        <td>
                          <div className="amx-maint-actions-cell">
                            <button
                              type="button"
                              className="amx-maint-row-btn"
                              onClick={() => handleViewDetails(item)}
                            >
                              Details
                            </button>
                            <button
                              type="button"
                              className="amx-maint-row-btn"
                              onClick={() => handleOpenEditModal(item)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="amx-maint-row-btn danger"
                              onClick={() => setRecordToDelete(item)}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="amx-maint-footer">
                <span>
                  Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, total)} of {total} records
                </span>
                <div className="amx-maint-pagination">
                  <button
                    type="button"
                    className="amx-maint-page-btn"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </button>
                  <span className="amx-maint-page-btn active">
                    {page} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="amx-maint-page-btn"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Add / Edit Maintenance Modal */}
      {isFormOpen && (
        <div className="amx-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="maintFormTitle">
          <div className="amx-modal-dialog" style={{ maxWidth: '620px' }}>
            <div className="amx-modal-header">
              <div className="amx-modal-header-text">
                <h2 id="maintFormTitle" className="amx-modal-title">
                  {editingRecord ? `Edit Maintenance (${editingRecord.maintenance_id})` : 'Add Maintenance Record'}
                </h2>
                <p className="amx-modal-subtitle">
                  {editingRecord
                    ? `Update service details for ${editingRecord.asset_name} (${editingRecord.asset_id})`
                    : 'Log or schedule preventive or corrective maintenance for an organizational asset.'}
                </p>
              </div>
              <button
                type="button"
                className="amx-modal-close-btn"
                onClick={handleCloseFormModal}
                disabled={isSaving}
                aria-label="Close modal"
              >
                <span className="material-symbols-outlined" style={{ fontSize: '20px' }}>close</span>
              </button>
            </div>

            <form onSubmit={handleSaveRecord} noValidate>
              <div className="amx-modal-form-body">
                {saveError && (
                  <div role="alert" className="amx-maint-banner-error" style={{ padding: '10px 14px', marginBottom: '12px' }}>
                    {saveError}
                  </div>
                )}

                {!editingRecord ? (
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintAssetSelect">
                      Select Asset <span className="amx-form-label-star">*</span>
                    </label>
                    <select
                      id="maintAssetSelect"
                      className={`amx-form-select ${formErrors.assetId ? 'has-error' : ''}`}
                      value={formData.assetId}
                      onChange={(e) => handleInputChange('assetId', e.target.value)}
                      disabled={isSaving}
                    >
                      <option value="">-- Choose an existing asset --</option>
                      {assetsCatalog
                        .filter((a) => a.status !== 'Disposed')
                        .map((a) => (
                          <option key={a.asset_id} value={a.asset_id}>
                            {a.asset_id} — {a.name} ({a.status})
                          </option>
                        ))}
                    </select>
                    {formErrors.assetId && (
                      <span className="amx-field-error-msg">{formErrors.assetId}</span>
                    )}
                  </div>
                ) : (
                  <div className="amx-modal-asset-chip">
                    <div className="amx-modal-asset-info">
                      <span className="material-symbols-outlined">inventory_2</span>
                      <span>{editingRecord.asset_name}</span>
                      <span style={{ fontFamily: 'JetBrains Mono', color: '#64748b', fontSize: '12px' }}>
                        ({editingRecord.asset_id})
                      </span>
                    </div>
                    <AssetStatusBadge status={editingRecord.asset_status} />
                  </div>
                )}

                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintTypeSelect">
                      Maintenance Type <span className="amx-form-label-star">*</span>
                    </label>
                    <select
                      id="maintTypeSelect"
                      className={`amx-form-select ${formErrors.maintenanceType ? 'has-error' : ''}`}
                      value={formData.maintenanceType}
                      onChange={(e) =>
                        handleInputChange('maintenanceType', e.target.value as '' | MaintenanceType)
                      }
                      disabled={isSaving}
                    >
                      <option value="">Select type</option>
                      <option value="Preventive">Preventive</option>
                      <option value="Corrective">Corrective</option>
                    </select>
                    {formErrors.maintenanceType && (
                      <span className="amx-field-error-msg">{formErrors.maintenanceType}</span>
                    )}
                  </div>

                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintStatusSelect">
                      Record Status <span className="amx-form-label-star">*</span>
                    </label>
                    <select
                      id="maintStatusSelect"
                      className="amx-form-select"
                      value={formData.status}
                      onChange={(e) =>
                        handleInputChange('status', e.target.value as MaintenanceStatus)
                      }
                      disabled={isSaving}
                    >
                      <option value="Completed">Completed</option>
                      <option value="Scheduled">Scheduled</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                </div>

                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintServiceDate">
                      Service Date <span className="amx-form-label-star">*</span>
                    </label>
                    <input
                      id="maintServiceDate"
                      type="date"
                      className={`amx-form-input ${formErrors.serviceDate ? 'has-error' : ''}`}
                      value={formData.serviceDate}
                      onChange={(e) => handleInputChange('serviceDate', e.target.value)}
                      disabled={isSaving}
                    />
                    {formErrors.serviceDate && (
                      <span className="amx-field-error-msg">{formErrors.serviceDate}</span>
                    )}
                  </div>

                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintNextServiceDate">
                      Next Service Date
                    </label>
                    <input
                      id="maintNextServiceDate"
                      type="date"
                      className={`amx-form-input ${formErrors.nextServiceDate ? 'has-error' : ''}`}
                      value={formData.nextServiceDate}
                      onChange={(e) => handleInputChange('nextServiceDate', e.target.value)}
                      disabled={isSaving}
                    />
                    {formErrors.nextServiceDate && (
                      <span className="amx-field-error-msg">{formErrors.nextServiceDate}</span>
                    )}
                  </div>
                </div>

                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintVendorInput">
                      Vendor <span className="amx-form-label-star">*</span>
                    </label>
                    <input
                      id="maintVendorInput"
                      type="text"
                      list="globalVendorSuggestions"
                      className={`amx-form-input ${formErrors.serviceVendor ? 'has-error' : ''}`}
                      placeholder="Enter service vendor"
                      value={formData.serviceVendor}
                      onChange={(e) => handleInputChange('serviceVendor', e.target.value)}
                      disabled={isSaving}
                    />
                    <datalist id="globalVendorSuggestions">
                      <option value="Dell Care Services" />
                      <option value="Canon Service Desk" />
                      <option value="Bosch Field Support" />
                      <option value="APC PowerCare" />
                      <option value="In-house IT Ops" />
                      {selectedAssetObj?.vendor_name && <option value={selectedAssetObj.vendor_name} />}
                    </datalist>
                    {formErrors.serviceVendor && (
                      <span className="amx-field-error-msg">{formErrors.serviceVendor}</span>
                    )}
                  </div>

                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="maintTechnicianInput">
                      Technician
                    </label>
                    <input
                      id="maintTechnicianInput"
                      type="text"
                      className="amx-form-input"
                      placeholder="Enter technician name"
                      value={formData.technician}
                      onChange={(e) => handleInputChange('technician', e.target.value)}
                      disabled={isSaving}
                    />
                  </div>
                </div>

                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="maintCostInput">
                    Maintenance Cost (₹) <span className="amx-form-label-star">*</span>
                  </label>
                  <div className="amx-cost-input-wrap">
                    <span className="amx-cost-currency-symbol">₹</span>
                    <input
                      id="maintCostInput"
                      type="number"
                      min="0"
                      step="1"
                      className={`amx-form-input amx-cost-input ${formErrors.maintenanceCost ? 'has-error' : ''}`}
                      placeholder="e.g. 2500"
                      value={formData.maintenanceCost}
                      onChange={(e) => handleInputChange('maintenanceCost', e.target.value)}
                      disabled={isSaving}
                    />
                  </div>
                  {formErrors.maintenanceCost && (
                    <span className="amx-field-error-msg">{formErrors.maintenanceCost}</span>
                  )}
                </div>

                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="maintNotesInput">
                    Description / Notes
                  </label>
                  <textarea
                    id="maintNotesInput"
                    rows={3}
                    className="amx-form-textarea"
                    placeholder="Service scope, replaced components, inspection summary..."
                    value={formData.serviceNotes}
                    onChange={(e) => handleInputChange('serviceNotes', e.target.value)}
                    disabled={isSaving}
                  />
                  {formErrors.serviceNotes && (
                    <span className="amx-field-error-msg">{formErrors.serviceNotes}</span>
                  )}
                </div>

                {(canOfferReturnToActive || canOfferMarkInMaintenance) && (
                  <div className="amx-form-field-group">
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={updateAssetStatusFlag}
                        onChange={(e) => setUpdateAssetStatusFlag(e.target.checked)}
                        disabled={isSaving}
                      />
                      <span>
                        {canOfferReturnToActive
                          ? 'Return asset status from In Maintenance to Active'
                          : 'Set asset status from Active to In Maintenance'}
                      </span>
                    </label>
                  </div>
                )}
              </div>

              <div className="amx-modal-footer">
                <button
                  type="button"
                  className="amx-btn-modal-cancel"
                  onClick={handleCloseFormModal}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button type="submit" className="amx-btn-modal-submit" disabled={isSaving}>
                  {isSaving ? 'Saving...' : editingRecord ? 'Update Record' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Details & Asset History Modal */}
      {(detailLoading || detailData || detailError) && (
        <div className="amx-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="maintDetailTitle">
          <div className="amx-modal-dialog" style={{ maxWidth: '680px' }}>
            <div className="amx-modal-header">
              <div className="amx-modal-header-text">
                <h2 id="maintDetailTitle" className="amx-modal-title">Maintenance Record &amp; Asset History</h2>
                <p className="amx-modal-subtitle" style={{ fontFamily: 'JetBrains Mono' }}>
                  {detailData ? detailData.record.maintenance_id : 'Loading...'}
                </p>
              </div>
              <button
                type="button"
                className="amx-modal-close-btn"
                onClick={() => {
                  setDetailData(null);
                  setDetailError(null);
                }}
                aria-label="Close details dialog"
              >
                <span className="material-symbols-outlined" style={{ fontSize: '20px' }}>close</span>
              </button>
            </div>

            <div className="amx-modal-form-body">
              {detailLoading ? (
                <p>Loading maintenance details...</p>
              ) : detailError ? (
                <div role="alert" className="amx-maint-banner-error">{detailError}</div>
              ) : detailData ? (
                <>
                  <div className="amx-modal-asset-chip" style={{ marginBottom: '14px' }}>
                    <div className="amx-modal-asset-info">
                      <span className="material-symbols-outlined">inventory_2</span>
                      <div>
                        <div style={{ fontWeight: 700 }}>{detailData.asset.name}</div>
                        <div style={{ fontSize: '12px', color: '#64748b', fontFamily: 'JetBrains Mono' }}>
                          {detailData.asset.asset_id} • {detailData.asset.category} • {detailData.asset.location}
                        </div>
                      </div>
                    </div>
                    <AssetStatusBadge status={detailData.asset.status as AssetStatus} />
                  </div>

                  <div className="amx-details-grid">
                    <div className="amx-detail-field">
                      <span className="amx-detail-label">Service Date</span>
                      <span className="amx-detail-value mono">
                        {formatDateDisplay(detailData.record.service_date)}
                      </span>
                    </div>
                    <div className="amx-detail-field">
                      <span className="amx-detail-label">Next Service Date</span>
                      <span className="amx-detail-value mono">
                        {formatDateDisplay(detailData.record.next_service_date)}
                      </span>
                    </div>
                    <div className="amx-detail-field">
                      <span className="amx-detail-label">Vendor</span>
                      <span className="amx-detail-value">{detailData.record.service_vendor}</span>
                    </div>
                    <div className="amx-detail-field">
                      <span className="amx-detail-label">Technician</span>
                      <span className="amx-detail-value">{detailData.record.technician || '—'}</span>
                    </div>
                    <div className="amx-detail-field">
                      <span className="amx-detail-label">Cost</span>
                      <span className="amx-detail-value mono" style={{ color: '#00687a' }}>
                        ₹{detailData.record.maintenance_cost.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="amx-detail-field">
                      <span className="amx-detail-label">Status</span>
                      <div>{renderStatusPill(detailData.record)}</div>
                    </div>
                  </div>

                  <div className="amx-form-field-group" style={{ marginTop: '12px' }}>
                    <span className="amx-detail-label">Service Notes</span>
                    <div className="amx-detail-notes-box">
                      {detailData.record.service_notes || 'No notes recorded.'}
                    </div>
                  </div>

                  <div className="amx-form-field-group" style={{ marginTop: '14px' }}>
                    <span className="amx-detail-label">
                      Asset Maintenance History ({detailData.asset_history.length} records)
                    </span>
                    <div className="amx-maint-history-list">
                      {detailData.asset_history.map((hist) => (
                        <div key={hist.maintenance_id} className="amx-maint-history-row">
                          <div>
                            <strong style={{ fontFamily: 'JetBrains Mono' }}>{hist.maintenance_id}</strong>
                            <span style={{ color: '#64748b', marginLeft: '8px' }}>
                              {formatDateDisplay(hist.service_date)} • {hist.maintenance_type} • {hist.service_vendor}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontFamily: 'JetBrains Mono', fontWeight: 600 }}>
                              ₹{hist.maintenance_cost.toLocaleString('en-IN')}
                            </span>
                            {renderStatusPill(hist)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              ) : null}
            </div>

            <div className="amx-modal-footer">
              {detailData && (
                <button
                  type="button"
                  className="amx-maint-btn-secondary"
                  onClick={() => {
                    const aid = detailData.asset.asset_id;
                    setDetailData(null);
                    onNavigate?.(`assets/${aid}/maintenance`);
                  }}
                >
                  Open Asset Maintenance Page
                </button>
              )}
              <button
                type="button"
                className="amx-btn-modal-cancel"
                onClick={() => {
                  setDetailData(null);
                  setDetailError(null);
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {recordToDelete && (
        <div className="amx-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="deleteMaintTitle">
          <div className="amx-modal-dialog" style={{ maxWidth: '440px' }}>
            <div className="amx-modal-header">
              <div className="amx-modal-header-text">
                <h2 id="deleteMaintTitle" className="amx-modal-title">Delete Maintenance Record</h2>
                <p className="amx-modal-subtitle">
                  Confirm deletion of <strong style={{ fontFamily: 'JetBrains Mono' }}>{recordToDelete.maintenance_id}</strong>
                </p>
              </div>
            </div>
            <div className="amx-modal-form-body">
              <p style={{ margin: 0, fontSize: '13.5px', color: '#475569' }}>
                Are you sure you want to delete this maintenance record for{' '}
                <strong>{recordToDelete.asset_name}</strong>? This action is recorded in the audit log.
              </p>
            </div>
            <div className="amx-modal-footer">
              <button
                type="button"
                className="amx-btn-modal-cancel"
                onClick={() => setRecordToDelete(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="amx-btn-modal-submit"
                style={{ backgroundColor: '#b91c1c' }}
                onClick={handleConfirmDelete}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting...' : 'Delete Record'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
};

export default MaintenancePage;

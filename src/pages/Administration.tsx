import React, { useCallback, useEffect, useState } from 'react';
import { DashboardLayout } from '../layouts/DashboardLayout';
import {
  AdministrationApiError,
  createAdminDepartment,
  createCategory,
  createLocation,
  deleteAdminDepartment,
  deleteCategory,
  deleteLocation,
  getAdminOverview,
  getAdminSettings,
  listAdminDepartments,
  listCategories,
  listLocations,
  toggleAdminDepartmentStatus,
  toggleCategoryStatus,
  toggleLocationStatus,
  updateAdminDepartment,
  updateAdminSettings,
  updateCategory,
  updateLocation,
  type AdminDepartmentRecord,
  type AdminOverview,
  type AssetCategoryRecord,
  type FacilityLocationRecord,
  type OrganizationSettingRecord,
  type SiteType,
} from '../api/administrationApi';
import { getUser } from '../auth/session';
import './AssetMaintenance.css';
import './Maintenance.css';
import './Administration.css';

interface AdministrationPageProps {
  onNavigate?: (route: string) => void;
  onSignOut?: () => void;
}

type AdminTab = 'departments' | 'categories' | 'locations' | 'settings';

export const AdministrationPage: React.FC<AdministrationPageProps> = ({
  onNavigate,
  onSignOut,
}) => {
  const user = getUser();
  const userName = user?.full_name || 'Administrator';
  const userRoleSubtitle = user?.role
    ? user.role.charAt(0).toUpperCase() + user.role.slice(1)
    : 'Administrator';
  const userRole = user?.role || 'admin';

  const [activeTab, setActiveTab] = useState<AdminTab>('departments');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [departments, setDepartments] = useState<AdminDepartmentRecord[]>([]);
  const [categories, setCategories] = useState<AssetCategoryRecord[]>([]);
  const [locations, setLocations] = useState<FacilityLocationRecord[]>([]);
  const [settings, setSettings] = useState<OrganizationSettingRecord[]>([]);
  const [editedSettings, setEditedSettings] = useState<Record<string, string>>({});

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [classFilter, setClassFilter] = useState('ALL');
  const [siteTypeFilter, setSiteTypeFilter] = useState('ALL');

  // Loading & Feedback
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Department Modal state
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<AdminDepartmentRecord | null>(null);
  const [deptForm, setDeptForm] = useState({ code: '', name: '', cost_center: '', budget_annual: '' });
  const [deptErrors, setDeptErrors] = useState<{ code?: string; name?: string; budget_annual?: string }>({});

  // Category Modal state
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<AssetCategoryRecord | null>(null);
  const [catForm, setCatForm] = useState({
    code: '',
    name: '',
    asset_class: 'Non-Consumable' as 'Non-Consumable' | 'Consumable',
    sub_category: '',
    default_depreciation: '',
    description: '',
  });
  const [catErrors, setCatErrors] = useState<{ code?: string; name?: string }>({});

  // Location Modal state
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [editingLoc, setEditingLoc] = useState<FacilityLocationRecord | null>(null);
  const [locForm, setLocForm] = useState({
    code: '',
    name: '',
    site_type: 'Office' as SiteType,
    building: '',
    floor_or_zone: '',
    address: '',
  });
  const [locErrors, setLocErrors] = useState<{ code?: string; name?: string }>({});

  const getErrMsg = (err: unknown, fallback: string) => {
    const status = (err as AdministrationApiError)?.status;
    const msg = (err as { message?: string })?.message || (err instanceof Error ? err.message : '');
    if (status === 401) return 'Your session has expired. Please sign in again.';
    if (status === 403) return 'Admin access is required for organization administration.';
    return msg || fallback;
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    const activeBool = statusFilter === 'ACTIVE' ? true : statusFilter === 'INACTIVE' ? false : undefined;
    try {
      const [ov, deptsRes, catsRes, locsRes, setRes] = await Promise.all([
        getAdminOverview(),
        listAdminDepartments({ search: searchQuery || undefined, is_active: activeBool }),
        listCategories({
          search: searchQuery || undefined,
          asset_class: classFilter !== 'ALL' ? classFilter : undefined,
          is_active: activeBool,
        }),
        listLocations({
          search: searchQuery || undefined,
          site_type: siteTypeFilter !== 'ALL' ? siteTypeFilter : undefined,
          is_active: activeBool,
        }),
        getAdminSettings(),
      ]);
      setOverview(ov);
      setDepartments(deptsRes.items);
      setCategories(catsRes.items);
      setLocations(locsRes.items);
      setSettings(setRes.items);
      const valMap: Record<string, string> = {};
      setRes.items.forEach((s) => {
        valMap[s.setting_key] = s.setting_value;
      });
      setEditedSettings(valMap);
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to load administration master data.'));
    } finally {
      setLoading(false);
    }
  }, [searchQuery, statusFilter, classFilter, siteTypeFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // ── Department Handlers ──────────────────────────────────────────────────────

  const openCreateDept = () => {
    setEditingDept(null);
    setDeptForm({ code: '', name: '', cost_center: '', budget_annual: '' });
    setDeptErrors({});
    setModalError(null);
    setDeptModalOpen(true);
  };

  const openEditDept = (dept: AdminDepartmentRecord) => {
    setEditingDept(dept);
    setDeptForm({
      code: dept.code,
      name: dept.name,
      cost_center: dept.cost_center || '',
      budget_annual: dept.budget_annual != null ? String(dept.budget_annual) : '',
    });
    setDeptErrors({});
    setModalError(null);
    setDeptModalOpen(true);
  };

  const handleSaveDept = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: { code?: string; name?: string; budget_annual?: string } = {};
    if (!editingDept && deptForm.code.trim().length < 2) {
      errs.code = 'Department code must be at least 2 characters.';
    }
    if (deptForm.name.trim().length < 2) {
      errs.name = 'Department name must be at least 2 characters.';
    }
    if (deptForm.budget_annual.trim() !== '') {
      const num = Number(deptForm.budget_annual);
      if (Number.isNaN(num) || num < 0) {
        errs.budget_annual = 'Annual budget must be a non-negative number.';
      }
    }
    setDeptErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setIsSaving(true);
    setModalError(null);
    try {
      const budgetVal = deptForm.budget_annual.trim() !== '' ? Number(deptForm.budget_annual) : null;
      if (editingDept) {
        const updated = await updateAdminDepartment(editingDept.id, {
          name: deptForm.name.trim(),
          cost_center: deptForm.cost_center.trim() || null,
          budget_annual: budgetVal,
        });
        setBannerMessage(`Department "${updated.name}" updated.`);
      } else {
        const created = await createAdminDepartment({
          code: deptForm.code.trim().toUpperCase(),
          name: deptForm.name.trim(),
          cost_center: deptForm.cost_center.trim() || null,
          budget_annual: budgetVal,
        });
        setBannerMessage(`Department "${created.name}" (${created.code}) created.`);
      }
      setDeptModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(getErrMsg(err, 'Failed to save department.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleDeptStatus = async (dept: AdminDepartmentRecord) => {
    try {
      const updated = await toggleAdminDepartmentStatus(dept.id, !dept.is_active);
      setBannerMessage(`Department "${updated.name}" ${updated.is_active ? 'activated' : 'deactivated'}.`);
      await loadAll();
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to update department status.'));
    }
  };

  const handleDeleteDept = async (dept: AdminDepartmentRecord) => {
    try {
      const res = await deleteAdminDepartment(dept.id);
      setBannerMessage(res.message);
      await loadAll();
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to delete department.'));
    }
  };

  // ── Category Handlers ────────────────────────────────────────────────────────

  const openCreateCat = () => {
    setEditingCat(null);
    setCatForm({
      code: '',
      name: '',
      asset_class: 'Non-Consumable',
      sub_category: '',
      default_depreciation: '',
      description: '',
    });
    setCatErrors({});
    setModalError(null);
    setCatModalOpen(true);
  };

  const openEditCat = (cat: AssetCategoryRecord) => {
    setEditingCat(cat);
    setCatForm({
      code: cat.code,
      name: cat.name,
      asset_class: cat.asset_class,
      sub_category: cat.sub_category || '',
      default_depreciation: cat.default_depreciation || '',
      description: cat.description || '',
    });
    setCatErrors({});
    setModalError(null);
    setCatModalOpen(true);
  };

  const handleSaveCat = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: { code?: string; name?: string } = {};
    if (!editingCat && catForm.code.trim().length < 2) {
      errs.code = 'Category code must be at least 2 characters.';
    }
    if (catForm.name.trim().length < 2) {
      errs.name = 'Category name must be at least 2 characters.';
    }
    setCatErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setIsSaving(true);
    setModalError(null);
    try {
      if (editingCat) {
        const updated = await updateCategory(editingCat.id, {
          name: catForm.name.trim(),
          asset_class: catForm.asset_class,
          sub_category: catForm.sub_category.trim() || null,
          default_depreciation: catForm.default_depreciation.trim() || null,
          description: catForm.description.trim() || null,
        });
        setBannerMessage(`Category "${updated.name}" updated.`);
      } else {
        const created = await createCategory({
          code: catForm.code.trim().toUpperCase(),
          name: catForm.name.trim(),
          asset_class: catForm.asset_class,
          sub_category: catForm.sub_category.trim() || null,
          default_depreciation: catForm.default_depreciation.trim() || null,
          description: catForm.description.trim() || null,
        });
        setBannerMessage(`Category "${created.name}" (${created.code}) created.`);
      }
      setCatModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(getErrMsg(err, 'Failed to save category.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleCatStatus = async (cat: AssetCategoryRecord) => {
    try {
      const updated = await toggleCategoryStatus(cat.id, !cat.is_active);
      setBannerMessage(`Category "${updated.name}" ${updated.is_active ? 'activated' : 'deactivated'}.`);
      await loadAll();
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to update category status.'));
    }
  };

  const handleDeleteCat = async (cat: AssetCategoryRecord) => {
    try {
      const res = await deleteCategory(cat.id);
      setBannerMessage(res.message);
      await loadAll();
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to delete category.'));
    }
  };

  // ── Location Handlers ────────────────────────────────────────────────────────

  const openCreateLoc = () => {
    setEditingLoc(null);
    setLocForm({
      code: '',
      name: '',
      site_type: 'Office',
      building: '',
      floor_or_zone: '',
      address: '',
    });
    setLocErrors({});
    setModalError(null);
    setLocModalOpen(true);
  };

  const openEditLoc = (loc: FacilityLocationRecord) => {
    setEditingLoc(loc);
    setLocForm({
      code: loc.code,
      name: loc.name,
      site_type: loc.site_type,
      building: loc.building || '',
      floor_or_zone: loc.floor_or_zone || '',
      address: loc.address || '',
    });
    setLocErrors({});
    setModalError(null);
    setLocModalOpen(true);
  };

  const handleSaveLoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs: { code?: string; name?: string } = {};
    if (!editingLoc && locForm.code.trim().length < 2) {
      errs.code = 'Location code must be at least 2 characters.';
    }
    if (locForm.name.trim().length < 2) {
      errs.name = 'Location name must be at least 2 characters.';
    }
    setLocErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setIsSaving(true);
    setModalError(null);
    try {
      if (editingLoc) {
        const updated = await updateLocation(editingLoc.id, {
          name: locForm.name.trim(),
          site_type: locForm.site_type,
          building: locForm.building.trim() || null,
          floor_or_zone: locForm.floor_or_zone.trim() || null,
          address: locForm.address.trim() || null,
        });
        setBannerMessage(`Location "${updated.name}" updated.`);
      } else {
        const created = await createLocation({
          code: locForm.code.trim().toUpperCase(),
          name: locForm.name.trim(),
          site_type: locForm.site_type,
          building: locForm.building.trim() || null,
          floor_or_zone: locForm.floor_or_zone.trim() || null,
          address: locForm.address.trim() || null,
        });
        setBannerMessage(`Location "${created.name}" (${created.code}) created.`);
      }
      setLocModalOpen(false);
      await loadAll();
    } catch (err) {
      setModalError(getErrMsg(err, 'Failed to save location.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleLocStatus = async (loc: FacilityLocationRecord) => {
    try {
      const updated = await toggleLocationStatus(loc.id, !loc.is_active);
      setBannerMessage(`Location "${updated.name}" ${updated.is_active ? 'activated' : 'deactivated'}.`);
      await loadAll();
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to update location status.'));
    }
  };

  const handleDeleteLoc = async (loc: FacilityLocationRecord) => {
    try {
      const res = await deleteLocation(loc.id);
      setBannerMessage(res.message);
      await loadAll();
    } catch (err) {
      setApiError(getErrMsg(err, 'Unable to delete location.'));
    }
  };

  // ── Settings Handler ─────────────────────────────────────────────────────────

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setApiError(null);
    try {
      const payload = settings.map((s) => ({
        setting_key: s.setting_key,
        setting_value: editedSettings[s.setting_key] ?? s.setting_value,
      }));
      const res = await updateAdminSettings(payload);
      setSettings(res.items);
      setBannerMessage('Operational thresholds and organization configuration saved.');
    } catch (err) {
      setApiError(getErrMsg(err, 'Failed to save organization configuration.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleNav = (subRoute: string) => {
    if (subRoute === 'signout' || subRoute === 'login') {
      onSignOut?.();
      return;
    }
    onNavigate?.(subRoute);
  };

  return (
    <DashboardLayout
      currentNav="Administration"
      userName={userName}
      userRoleSubtitle={userRoleSubtitle}
      role={userRole}
      onNavigate={handleNav}
      onSignOut={onSignOut}
      onAddAsset={() => onNavigate?.('assets/new')}
      onSearch={(q) => setSearchQuery(q)}
      searchPlaceholder="Search departments, categories, locations..."
    >
      <div className="amx-admin-container">
        {/* Header */}
        <div className="amx-admin-header-row">
          <div>
            <h1 className="amx-admin-title">Organization Administration</h1>
            <p className="amx-admin-subtitle">
              Manage organizational departments, cost centers, asset classifications, facility locations, and inventory/lifecycle thresholds.
            </p>
          </div>
          <div className="amx-maint-header-actions">
            {activeTab === 'departments' && (
              <button type="button" className="amx-maint-btn-primary" onClick={openCreateDept}>
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>add</span>
                <span>Add Department</span>
              </button>
            )}
            {activeTab === 'categories' && (
              <button type="button" className="amx-maint-btn-primary" onClick={openCreateCat}>
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>add</span>
                <span>Add Category</span>
              </button>
            )}
            {activeTab === 'locations' && (
              <button type="button" className="amx-maint-btn-primary" onClick={openCreateLoc}>
                <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>add</span>
                <span>Add Location</span>
              </button>
            )}
          </div>
        </div>

        {/* Feedback Banners */}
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
              aria-label="Dismiss message"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>close</span>
            </button>
          </div>
        )}

        {apiError && (
          <div className="amx-maint-banner-error" role="alert">
            <span>{apiError}</span>
            <button type="button" className="amx-maint-btn-secondary" onClick={loadAll}>
              Retry
            </button>
          </div>
        )}

        {/* Overview KPIs */}
        <section className="amx-admin-overview-grid" aria-label="Administration Summary">
          <div className="amx-admin-stat-card">
            <div className="amx-admin-stat-top">
              <span className="amx-admin-stat-label">Departments</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon">corporate_fare</span>
            </div>
            <div className="amx-admin-stat-value">{overview ? overview.active_departments : '—'}</div>
            <div className="amx-admin-stat-sub">
              {overview ? `${overview.total_departments} total configured` : 'Loading...'}
            </div>
          </div>

          <div className="amx-admin-stat-card">
            <div className="amx-admin-stat-top">
              <span className="amx-admin-stat-label">Asset Categories</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon">category</span>
            </div>
            <div className="amx-admin-stat-value">{overview ? overview.active_categories : '—'}</div>
            <div className="amx-admin-stat-sub">
              {overview ? `${overview.total_categories} total classifications` : 'Loading...'}
            </div>
          </div>

          <div className="amx-admin-stat-card">
            <div className="amx-admin-stat-top">
              <span className="amx-admin-stat-label">Facility Locations</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon">location_on</span>
            </div>
            <div className="amx-admin-stat-value">{overview ? overview.active_locations : '—'}</div>
            <div className="amx-admin-stat-sub">
              {overview ? `${overview.total_locations} total sites registered` : 'Loading...'}
            </div>
          </div>

          <div className="amx-admin-stat-card">
            <div className="amx-admin-stat-top">
              <span className="amx-admin-stat-label">Operational Thresholds</span>
              <span className="material-symbols-outlined amx-maint-kpi-icon">tune</span>
            </div>
            <div className="amx-admin-stat-value">{overview ? overview.total_settings : '—'}</div>
            <div className="amx-admin-stat-sub">
              {overview
                ? `${overview.total_assets} assets • ${overview.total_consumables} consumables`
                : 'Loading...'}
            </div>
          </div>
        </section>

        {/* Section Tabs */}
        <nav className="amx-admin-tabs" aria-label="Administration Sections">
          <button
            type="button"
            className={`amx-admin-tab-btn ${activeTab === 'departments' ? 'active' : ''}`}
            onClick={() => setActiveTab('departments')}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>corporate_fare</span>
            <span>Departments &amp; Cost Centers</span>
          </button>
          <button
            type="button"
            className={`amx-admin-tab-btn ${activeTab === 'categories' ? 'active' : ''}`}
            onClick={() => setActiveTab('categories')}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>category</span>
            <span>Asset Categories</span>
          </button>
          <button
            type="button"
            className={`amx-admin-tab-btn ${activeTab === 'locations' ? 'active' : ''}`}
            onClick={() => setActiveTab('locations')}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>location_on</span>
            <span>Facility Locations</span>
          </button>
          <button
            type="button"
            className={`amx-admin-tab-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>tune</span>
            <span>Operational Thresholds</span>
          </button>
        </nav>

        {/* Section Content */}
        {loading ? (
          <div className="amx-admin-panel">
            <div role="status" className="amx-maintenance-loading-box" style={{ minHeight: '220px' }}>
              <div className="amx-maintenance-spinner" aria-hidden="true" />
              <p>Loading administration configuration...</p>
            </div>
          </div>
        ) : (
          <>
            {/* TAB 1: DEPARTMENTS */}
            {activeTab === 'departments' && (
              <section className="amx-admin-panel" aria-label="Departments Management">
                <div className="amx-admin-toolbar">
                  <div className="amx-admin-toolbar-left">
                    <input
                      type="text"
                      className="amx-admin-search-input"
                      placeholder="Search department code, name, cost center..."
                      aria-label="Search departments"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <select
                      className="amx-admin-select"
                      aria-label="Filter department status"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="ACTIVE">Active Only</option>
                      <option value="INACTIVE">Inactive Only</option>
                    </select>
                  </div>
                  <button type="button" className="amx-maint-btn-secondary" onClick={openCreateDept}>
                    + New Department
                  </button>
                </div>

                <div className="amx-admin-table-wrap">
                  {departments.length === 0 ? (
                    <div className="amx-maint-empty">
                      <h3>No departments found</h3>
                      <p>Adjust your search filters or create a new department.</p>
                    </div>
                  ) : (
                    <table className="amx-admin-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Department Name</th>
                          <th>Cost Center</th>
                          <th style={{ textAlign: 'right' }}>Annual Budget</th>
                          <th style={{ textAlign: 'center' }}>Users</th>
                          <th>Status</th>
                          <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {departments.map((dept) => (
                          <tr key={dept.id}>
                            <td>
                              <span className="amx-admin-code-pill">{dept.code}</span>
                            </td>
                            <td style={{ fontWeight: 600 }}>{dept.name}</td>
                            <td>{dept.cost_center || '—'}</td>
                            <td style={{ textAlign: 'right', fontFamily: 'JetBrains Mono' }}>
                              {dept.budget_annual != null
                                ? `₹${dept.budget_annual.toLocaleString('en-IN')}`
                                : '—'}
                            </td>
                            <td style={{ textAlign: 'center', fontFamily: 'JetBrains Mono' }}>
                              {dept.user_count}
                            </td>
                            <td>
                              <span
                                className={`amx-admin-status-badge ${dept.is_active ? 'active' : 'inactive'}`}
                              >
                                {dept.is_active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td>
                              <div className="amx-maint-actions-cell">
                                <button
                                  type="button"
                                  className="amx-maint-row-btn"
                                  onClick={() => openEditDept(dept)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="amx-maint-row-btn"
                                  onClick={() => handleToggleDeptStatus(dept)}
                                >
                                  {dept.is_active ? 'Deactivate' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  className="amx-maint-row-btn danger"
                                  onClick={() => handleDeleteDept(dept)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            )}

            {/* TAB 2: ASSET CATEGORIES */}
            {activeTab === 'categories' && (
              <section className="amx-admin-panel" aria-label="Asset Categories Management">
                <div className="amx-admin-toolbar">
                  <div className="amx-admin-toolbar-left">
                    <input
                      type="text"
                      className="amx-admin-search-input"
                      placeholder="Search category code, name, sub-category..."
                      aria-label="Search categories"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <select
                      className="amx-admin-select"
                      aria-label="Filter by asset class"
                      value={classFilter}
                      onChange={(e) => setClassFilter(e.target.value)}
                    >
                      <option value="ALL">All Asset Classes</option>
                      <option value="Non-Consumable">Non-Consumable</option>
                      <option value="Consumable">Consumable</option>
                    </select>
                    <select
                      className="amx-admin-select"
                      aria-label="Filter category status"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="ACTIVE">Active Only</option>
                      <option value="INACTIVE">Inactive Only</option>
                    </select>
                  </div>
                  <button type="button" className="amx-maint-btn-secondary" onClick={openCreateCat}>
                    + New Category
                  </button>
                </div>

                <div className="amx-admin-table-wrap">
                  {categories.length === 0 ? (
                    <div className="amx-maint-empty">
                      <h3>No categories found</h3>
                      <p>Adjust your search filters or add a new asset category.</p>
                    </div>
                  ) : (
                    <table className="amx-admin-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Category Name</th>
                          <th>Classification</th>
                          <th>Sub-Category</th>
                          <th>Default Valuation Formula</th>
                          <th style={{ textAlign: 'center' }}>Catalog Items</th>
                          <th>Status</th>
                          <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {categories.map((cat) => (
                          <tr key={cat.id}>
                            <td>
                              <span className="amx-admin-code-pill">{cat.code}</span>
                            </td>
                            <td style={{ fontWeight: 600 }}>{cat.name}</td>
                            <td>
                              <span
                                className={`amx-admin-class-badge ${
                                  cat.asset_class === 'Consumable' ? 'consumable' : ''
                                }`}
                              >
                                {cat.asset_class}
                              </span>
                            </td>
                            <td>{cat.sub_category || '—'}</td>
                            <td>{cat.default_depreciation || '—'}</td>
                            <td style={{ textAlign: 'center', fontFamily: 'JetBrains Mono' }}>
                              {cat.asset_count}
                            </td>
                            <td>
                              <span
                                className={`amx-admin-status-badge ${cat.is_active ? 'active' : 'inactive'}`}
                              >
                                {cat.is_active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td>
                              <div className="amx-maint-actions-cell">
                                <button
                                  type="button"
                                  className="amx-maint-row-btn"
                                  onClick={() => openEditCat(cat)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="amx-maint-row-btn"
                                  onClick={() => handleToggleCatStatus(cat)}
                                >
                                  {cat.is_active ? 'Deactivate' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  className="amx-maint-row-btn danger"
                                  onClick={() => handleDeleteCat(cat)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            )}

            {/* TAB 3: FACILITY LOCATIONS */}
            {activeTab === 'locations' && (
              <section className="amx-admin-panel" aria-label="Facility Locations Management">
                <div className="amx-admin-toolbar">
                  <div className="amx-admin-toolbar-left">
                    <input
                      type="text"
                      className="amx-admin-search-input"
                      placeholder="Search location code, name, building..."
                      aria-label="Search locations"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    <select
                      className="amx-admin-select"
                      aria-label="Filter by site type"
                      value={siteTypeFilter}
                      onChange={(e) => setSiteTypeFilter(e.target.value)}
                    >
                      <option value="ALL">All Site Types</option>
                      <option value="Office">Office</option>
                      <option value="Lab">Lab</option>
                      <option value="Warehouse">Warehouse</option>
                      <option value="Server Room">Server Room</option>
                      <option value="Workshop">Workshop</option>
                      <option value="Other">Other</option>
                    </select>
                    <select
                      className="amx-admin-select"
                      aria-label="Filter location status"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="ACTIVE">Active Only</option>
                      <option value="INACTIVE">Inactive Only</option>
                    </select>
                  </div>
                  <button type="button" className="amx-maint-btn-secondary" onClick={openCreateLoc}>
                    + New Location
                  </button>
                </div>

                <div className="amx-admin-table-wrap">
                  {locations.length === 0 ? (
                    <div className="amx-maint-empty">
                      <h3>No locations found</h3>
                      <p>Adjust your search filters or add a new facility location.</p>
                    </div>
                  ) : (
                    <table className="amx-admin-table">
                      <thead>
                        <tr>
                          <th>Code</th>
                          <th>Location Name</th>
                          <th>Site Type</th>
                          <th>Building</th>
                          <th>Floor / Zone</th>
                          <th style={{ textAlign: 'center' }}>Assets</th>
                          <th>Status</th>
                          <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {locations.map((loc) => (
                          <tr key={loc.id}>
                            <td>
                              <span className="amx-admin-code-pill">{loc.code}</span>
                            </td>
                            <td style={{ fontWeight: 600 }}>{loc.name}</td>
                            <td>{loc.site_type}</td>
                            <td>{loc.building || '—'}</td>
                            <td>{loc.floor_or_zone || '—'}</td>
                            <td style={{ textAlign: 'center', fontFamily: 'JetBrains Mono' }}>
                              {loc.asset_count}
                            </td>
                            <td>
                              <span
                                className={`amx-admin-status-badge ${loc.is_active ? 'active' : 'inactive'}`}
                              >
                                {loc.is_active ? 'Active' : 'Inactive'}
                              </span>
                            </td>
                            <td>
                              <div className="amx-maint-actions-cell">
                                <button
                                  type="button"
                                  className="amx-maint-row-btn"
                                  onClick={() => openEditLoc(loc)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="amx-maint-row-btn"
                                  onClick={() => handleToggleLocStatus(loc)}
                                >
                                  {loc.is_active ? 'Deactivate' : 'Activate'}
                                </button>
                                <button
                                  type="button"
                                  className="amx-maint-row-btn danger"
                                  onClick={() => handleDeleteLoc(loc)}
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            )}

            {/* TAB 4: OPERATIONAL THRESHOLDS */}
            {activeTab === 'settings' && (
              <section className="amx-admin-panel" aria-label="Operational Thresholds Configuration">
                <form onSubmit={handleSaveSettings}>
                  <div className="amx-admin-settings-grid">
                    {settings.map((s) => (
                      <div key={s.setting_key} className="amx-admin-setting-card">
                        <div>
                          <div className="amx-admin-setting-cat">{s.category}</div>
                          <h3 className="amx-admin-setting-label">{s.label}</h3>
                          <p className="amx-admin-setting-desc">{s.description}</p>
                        </div>
                        <div>
                          <label className="amx-form-label" htmlFor={`setting-${s.setting_key}`}>
                            Value ({s.setting_key})
                          </label>
                          <input
                            id={`setting-${s.setting_key}`}
                            type={s.value_type === 'int' ? 'number' : 'text'}
                            min={s.value_type === 'int' ? 0 : undefined}
                            max={s.value_type === 'int' ? 3650 : undefined}
                            className="amx-form-input"
                            value={editedSettings[s.setting_key] ?? s.setting_value}
                            onChange={(e) =>
                              setEditedSettings((prev) => ({
                                ...prev,
                                [s.setting_key]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="amx-admin-settings-footer">
                    <button
                      type="button"
                      className="amx-maint-btn-secondary"
                      onClick={() => {
                        const orig: Record<string, string> = {};
                        settings.forEach((s) => {
                          orig[s.setting_key] = s.setting_value;
                        });
                        setEditedSettings(orig);
                      }}
                    >
                      Reset Changes
                    </button>
                    <button type="submit" className="amx-maint-btn-primary" disabled={isSaving}>
                      {isSaving ? 'Saving...' : 'Save Configuration'}
                    </button>
                  </div>
                </form>
              </section>
            )}
          </>
        )}
      </div>

      {/* Department Modal */}
      {deptModalOpen && (
        <div className="amx-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="deptModalTitle">
          <div className="amx-modal-dialog" style={{ maxWidth: '500px' }}>
            <div className="amx-modal-header">
              <div className="amx-modal-header-text">
                <h2 id="deptModalTitle" className="amx-modal-title">
                  {editingDept ? `Edit Department (${editingDept.code})` : 'Add Department'}
                </h2>
                <p className="amx-modal-subtitle">Configure organizational department &amp; cost center.</p>
              </div>
              <button type="button" className="amx-modal-close-btn" onClick={() => setDeptModalOpen(false)} aria-label="Close">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <form onSubmit={handleSaveDept} noValidate>
              <div className="amx-modal-form-body">
                {modalError && <div role="alert" className="amx-maint-banner-error" style={{ marginBottom: '12px' }}>{modalError}</div>}
                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="deptCode">Code *</label>
                    <input
                      id="deptCode"
                      type="text"
                      className={`amx-form-input ${deptErrors.code ? 'has-error' : ''}`}
                      value={deptForm.code}
                      disabled={Boolean(editingDept)}
                      placeholder="e.g. RND"
                      onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
                    />
                    {deptErrors.code && <span className="amx-field-error-msg">{deptErrors.code}</span>}
                  </div>
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="deptCostCenter">Cost Center</label>
                    <input
                      id="deptCostCenter"
                      type="text"
                      className="amx-form-input"
                      value={deptForm.cost_center}
                      placeholder="e.g. CC-109"
                      onChange={(e) => setDeptForm({ ...deptForm, cost_center: e.target.value })}
                    />
                  </div>
                </div>
                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="deptName">Department Name *</label>
                  <input
                    id="deptName"
                    type="text"
                    className={`amx-form-input ${deptErrors.name ? 'has-error' : ''}`}
                    value={deptForm.name}
                    placeholder="e.g. Research & Development"
                    onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                  />
                  {deptErrors.name && <span className="amx-field-error-msg">{deptErrors.name}</span>}
                </div>
                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="deptBudget">Annual Budget (₹)</label>
                  <input
                    id="deptBudget"
                    type="number"
                    min="0"
                    className={`amx-form-input ${deptErrors.budget_annual ? 'has-error' : ''}`}
                    value={deptForm.budget_annual}
                    placeholder="e.g. 400000"
                    onChange={(e) => setDeptForm({ ...deptForm, budget_annual: e.target.value })}
                  />
                  {deptErrors.budget_annual && (
                    <span className="amx-field-error-msg">{deptErrors.budget_annual}</span>
                  )}
                </div>
              </div>
              <div className="amx-modal-footer">
                <button type="button" className="amx-btn-modal-cancel" onClick={() => setDeptModalOpen(false)}>Cancel</button>
                <button type="submit" className="amx-btn-modal-submit" disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Category Modal */}
      {catModalOpen && (
        <div className="amx-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="catModalTitle">
          <div className="amx-modal-dialog" style={{ maxWidth: '520px' }}>
            <div className="amx-modal-header">
              <div className="amx-modal-header-text">
                <h2 id="catModalTitle" className="amx-modal-title">
                  {editingCat ? `Edit Category (${editingCat.code})` : 'Add Asset Category'}
                </h2>
                <p className="amx-modal-subtitle">Define asset/consumable classification standards.</p>
              </div>
              <button type="button" className="amx-modal-close-btn" onClick={() => setCatModalOpen(false)} aria-label="Close">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <form onSubmit={handleSaveCat} noValidate>
              <div className="amx-modal-form-body">
                {modalError && <div role="alert" className="amx-maint-banner-error" style={{ marginBottom: '12px' }}>{modalError}</div>}
                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="catCode">Code *</label>
                    <input
                      id="catCode"
                      type="text"
                      className={`amx-form-input ${catErrors.code ? 'has-error' : ''}`}
                      value={catForm.code}
                      disabled={Boolean(editingCat)}
                      placeholder="e.g. CAT-NET"
                      onChange={(e) => setCatForm({ ...catForm, code: e.target.value })}
                    />
                    {catErrors.code && <span className="amx-field-error-msg">{catErrors.code}</span>}
                  </div>
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="catClass">Asset Class *</label>
                    <select
                      id="catClass"
                      className="amx-form-select"
                      value={catForm.asset_class}
                      onChange={(e) =>
                        setCatForm({ ...catForm, asset_class: e.target.value as 'Non-Consumable' | 'Consumable' })
                      }
                    >
                      <option value="Non-Consumable">Non-Consumable</option>
                      <option value="Consumable">Consumable</option>
                    </select>
                  </div>
                </div>
                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="catName">Category Name *</label>
                  <input
                    id="catName"
                    type="text"
                    className={`amx-form-input ${catErrors.name ? 'has-error' : ''}`}
                    value={catForm.name}
                    placeholder="e.g. Networking Hardware"
                    onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                  />
                  {catErrors.name && <span className="amx-field-error-msg">{catErrors.name}</span>}
                </div>
                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="catSub">Sub-Category</label>
                    <input
                      id="catSub"
                      type="text"
                      className="amx-form-input"
                      value={catForm.sub_category}
                      placeholder="e.g. Switches & Routers"
                      onChange={(e) => setCatForm({ ...catForm, sub_category: e.target.value })}
                    />
                  </div>
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="catDep">Default Depreciation Reference</label>
                    <input
                      id="catDep"
                      type="text"
                      className="amx-form-input"
                      value={catForm.default_depreciation}
                      placeholder="e.g. SLM (5 Years)"
                      onChange={(e) => setCatForm({ ...catForm, default_depreciation: e.target.value })}
                    />
                  </div>
                </div>
                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="catDesc">Description</label>
                  <textarea
                    id="catDesc"
                    rows={2}
                    className="amx-form-textarea"
                    value={catForm.description}
                    onChange={(e) => setCatForm({ ...catForm, description: e.target.value })}
                  />
                </div>
              </div>
              <div className="amx-modal-footer">
                <button type="button" className="amx-btn-modal-cancel" onClick={() => setCatModalOpen(false)}>Cancel</button>
                <button type="submit" className="amx-btn-modal-submit" disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save Category'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Location Modal */}
      {locModalOpen && (
        <div className="amx-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="locModalTitle">
          <div className="amx-modal-dialog" style={{ maxWidth: '520px' }}>
            <div className="amx-modal-header">
              <div className="amx-modal-header-text">
                <h2 id="locModalTitle" className="amx-modal-title">
                  {editingLoc ? `Edit Location (${editingLoc.code})` : 'Add Facility Location'}
                </h2>
                <p className="amx-modal-subtitle">Register building, lab, or warehouse location.</p>
              </div>
              <button type="button" className="amx-modal-close-btn" onClick={() => setLocModalOpen(false)} aria-label="Close">
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <form onSubmit={handleSaveLoc} noValidate>
              <div className="amx-modal-form-body">
                {modalError && <div role="alert" className="amx-maint-banner-error" style={{ marginBottom: '12px' }}>{modalError}</div>}
                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="locCode">Code *</label>
                    <input
                      id="locCode"
                      type="text"
                      className={`amx-form-input ${locErrors.code ? 'has-error' : ''}`}
                      value={locForm.code}
                      disabled={Boolean(editingLoc)}
                      placeholder="e.g. LOC-WH2"
                      onChange={(e) => setLocForm({ ...locForm, code: e.target.value })}
                    />
                    {locErrors.code && <span className="amx-field-error-msg">{locErrors.code}</span>}
                  </div>
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="locSiteType">Site Type *</label>
                    <select
                      id="locSiteType"
                      className="amx-form-select"
                      value={locForm.site_type}
                      onChange={(e) => setLocForm({ ...locForm, site_type: e.target.value as SiteType })}
                    >
                      <option value="Office">Office</option>
                      <option value="Lab">Lab</option>
                      <option value="Warehouse">Warehouse</option>
                      <option value="Server Room">Server Room</option>
                      <option value="Workshop">Workshop</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="locName">Location Name *</label>
                  <input
                    id="locName"
                    type="text"
                    className={`amx-form-input ${locErrors.name ? 'has-error' : ''}`}
                    value={locForm.name}
                    placeholder="e.g. Warehouse Block B"
                    onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
                  />
                  {locErrors.name && <span className="amx-field-error-msg">{locErrors.name}</span>}
                </div>
                <div className="amx-form-grid-2">
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="locBuilding">Building</label>
                    <input
                      id="locBuilding"
                      type="text"
                      className="amx-form-input"
                      value={locForm.building}
                      onChange={(e) => setLocForm({ ...locForm, building: e.target.value })}
                    />
                  </div>
                  <div className="amx-form-field-group">
                    <label className="amx-form-label" htmlFor="locZone">Floor / Zone</label>
                    <input
                      id="locZone"
                      type="text"
                      className="amx-form-input"
                      value={locForm.floor_or_zone}
                      onChange={(e) => setLocForm({ ...locForm, floor_or_zone: e.target.value })}
                    />
                  </div>
                </div>
                <div className="amx-form-field-group">
                  <label className="amx-form-label" htmlFor="locAddress">Address / Campus Wing</label>
                  <input
                    id="locAddress"
                    type="text"
                    className="amx-form-input"
                    value={locForm.address}
                    onChange={(e) => setLocForm({ ...locForm, address: e.target.value })}
                  />
                </div>
              </div>
              <div className="amx-modal-footer">
                <button type="button" className="amx-btn-modal-cancel" onClick={() => setLocModalOpen(false)}>Cancel</button>
                <button type="submit" className="amx-btn-modal-submit" disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save Location'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
};

export default AdministrationPage;

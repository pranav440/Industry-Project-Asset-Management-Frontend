import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AdministrationPage } from '../Administration';
import * as administrationApi from '../../api/administrationApi';

vi.mock('../../auth/session', () => ({
  getUser: vi.fn().mockReturnValue({
    id: 3,
    full_name: 'Admin',
    email: 'admin@assetmx.local',
    employee_id: 'ADM001',
    role: 'admin',
  }),
  getToken: vi.fn().mockReturnValue('mock-jwt-token'),
}));

vi.mock('../../api/administrationApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/administrationApi')>(
    '../../api/administrationApi',
  );
  return {
    ...actual,
    getAdminOverview: vi.fn(),
    listAdminDepartments: vi.fn(),
    createAdminDepartment: vi.fn(),
    updateAdminDepartment: vi.fn(),
    toggleAdminDepartmentStatus: vi.fn(),
    deleteAdminDepartment: vi.fn(),
    listCategories: vi.fn(),
    createCategory: vi.fn(),
    listLocations: vi.fn(),
    createLocation: vi.fn(),
    getAdminSettings: vi.fn(),
    updateAdminSettings: vi.fn(),
  };
});

const mockOverview: administrationApi.AdminOverview = {
  total_departments: 2,
  active_departments: 2,
  total_categories: 1,
  active_categories: 1,
  total_locations: 1,
  active_locations: 1,
  total_settings: 1,
  total_assets: 10,
  total_consumables: 4,
};

const mockDepts: administrationApi.AdminDepartmentRecord[] = [
  {
    id: 1,
    code: 'ENG',
    name: 'Engineering',
    cost_center: 'CC-102',
    budget_annual: 750000,
    is_active: true,
    user_count: 2,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const mockCats: administrationApi.AssetCategoryRecord[] = [
  {
    id: 1,
    code: 'CAT-HW',
    name: 'Hardware',
    asset_class: 'Non-Consumable',
    sub_category: 'End-User Devices',
    default_depreciation: 'SLM (3 Years)',
    description: 'Laptops & Workstations',
    is_active: true,
    asset_count: 4,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const mockLocs: administrationApi.FacilityLocationRecord[] = [
  {
    id: 1,
    code: 'LOC-HQ4',
    name: 'HQ - Floor 4',
    site_type: 'Office',
    building: 'HQ Main Block',
    floor_or_zone: 'Floor 4',
    address: 'Campus Wing A',
    is_active: true,
    asset_count: 3,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

const mockSettings: administrationApi.OrganizationSettingRecord[] = [
  {
    id: 1,
    setting_key: 'inventory.default_low_stock_threshold',
    setting_value: '15',
    value_type: 'int',
    category: 'Inventory Thresholds',
    label: 'Default Consumable Reorder Threshold',
    description: 'Baseline minimum stock threshold',
    updated_at: '2026-01-01T00:00:00Z',
  },
];

describe('Admin Administration Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(administrationApi.getAdminOverview).mockResolvedValue(mockOverview);
    vi.mocked(administrationApi.listAdminDepartments).mockResolvedValue({ items: mockDepts, total: 1 });
    vi.mocked(administrationApi.listCategories).mockResolvedValue({ items: mockCats, total: 1 });
    vi.mocked(administrationApi.listLocations).mockResolvedValue({ items: mockLocs, total: 1 });
    vi.mocked(administrationApi.getAdminSettings).mockResolvedValue({ items: mockSettings, total: 1 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads overview cards and departments tab by default', async () => {
    render(<AdministrationPage />);

    await waitFor(() => {
      expect(screen.getByText('Engineering')).toBeDefined();
    });

    expect(screen.getByText('ENG')).toBeDefined();
    expect(screen.getByText('CC-102')).toBeDefined();
    expect(screen.getByText('Organization Administration')).toBeDefined();
  });

  it('validates and creates a new department', async () => {
    vi.mocked(administrationApi.createAdminDepartment).mockResolvedValueOnce({
      id: 2,
      code: 'RND',
      name: 'Research & Development',
      cost_center: 'CC-200',
      budget_annual: 300000,
      is_active: true,
      user_count: 0,
      created_at: '2026-12-06T00:00:00Z',
    });

    render(<AdministrationPage />);

    await waitFor(() => {
      expect(screen.getByText('Engineering')).toBeDefined();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /add department/i })[0]);
    expect(screen.getByRole('dialog')).toBeDefined();

    // Validation check
    fireEvent.click(screen.getByRole('button', { name: /save department/i }));
    expect(screen.getByText(/department code must be at least 2 characters/i)).toBeDefined();
    expect(administrationApi.createAdminDepartment).not.toHaveBeenCalled();

    // Fill & submit
    fireEvent.change(screen.getByLabelText(/^code/i), { target: { value: 'RND' } });
    fireEvent.change(screen.getByLabelText(/department name/i), { target: { value: 'Research & Development' } });
    fireEvent.change(screen.getByLabelText(/cost center/i), { target: { value: 'CC-200' } });
    fireEvent.change(screen.getByLabelText(/annual budget/i), { target: { value: '300000' } });
    fireEvent.click(screen.getByRole('button', { name: /save department/i }));

    await waitFor(() => {
      expect(administrationApi.createAdminDepartment).toHaveBeenCalledWith({
        code: 'RND',
        name: 'Research & Development',
        cost_center: 'CC-200',
        budget_annual: 300000,
      });
    });
  });

  it('switches across Categories, Locations, and Operational Thresholds tabs and saves settings', async () => {
    vi.mocked(administrationApi.updateAdminSettings).mockResolvedValueOnce({
      items: [{ ...mockSettings[0], setting_value: '25' }],
      total: 1,
    });

    render(<AdministrationPage />);

    await waitFor(() => {
      expect(screen.getByText('Engineering')).toBeDefined();
    });

    // Categories Tab
    fireEvent.click(screen.getByRole('button', { name: /asset categories/i }));
    expect(screen.getByText('CAT-HW')).toBeDefined();
    expect(screen.getByText('Hardware')).toBeDefined();

    // Locations Tab
    fireEvent.click(screen.getByRole('button', { name: /facility locations/i }));
    expect(screen.getByText('LOC-HQ4')).toBeDefined();
    expect(screen.getByText('HQ - Floor 4')).toBeDefined();

    // Operational Thresholds Tab
    fireEvent.click(screen.getByRole('button', { name: /operational thresholds/i }));
    expect(screen.getByText('Default Consumable Reorder Threshold')).toBeDefined();

    const input = screen.getByLabelText(/Value \(inventory\.default_low_stock_threshold\)/i);
    fireEvent.change(input, { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /save configuration/i }));

    await waitFor(() => {
      expect(administrationApi.updateAdminSettings).toHaveBeenCalledWith([
        { setting_key: 'inventory.default_low_stock_threshold', setting_value: '25' },
      ]);
    });
  });

  it('shows error banner on failure and recovers on retry', async () => {
    vi.mocked(administrationApi.getAdminOverview).mockRejectedValueOnce(
      new administrationApi.AdministrationApiError(403, 'Admin access required'),
    );

    render(<AdministrationPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    vi.mocked(administrationApi.getAdminOverview).mockResolvedValueOnce(mockOverview);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getByText('Engineering')).toBeDefined();
    });
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MaintenancePage } from '../Maintenance';
import * as maintenanceApi from '../../api/maintenanceApi';
import * as assetApi from '../../api/assetApi';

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

vi.mock('../../api/maintenanceApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/maintenanceApi')>('../../api/maintenanceApi');
  return {
    ...actual,
    listGlobalMaintenance: vi.fn(),
    createGlobalMaintenance: vi.fn(),
    getGlobalMaintenanceDetail: vi.fn(),
    updateGlobalMaintenance: vi.fn(),
    deleteGlobalMaintenance: vi.fn(),
  };
});

vi.mock('../../api/assetApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/assetApi')>('../../api/assetApi');
  return {
    ...actual,
    listAssets: vi.fn(),
  };
});

const mockAssets: assetApi.AssetRecord[] = [
  {
    asset_id: 'AST-001',
    name: 'Dell Latitude 5440',
    status: 'Active',
    category: 'Hardware',
    specification: null,
    serial_number: 'SN-1',
    location: 'HQ',
    custodian: 'Operations',
    purchase_date: '2026-01-01',
    vendor_name: 'Dell',
    total_cost: '75000',
    warranty_period: '36 Months',
    invoice_reference: null,
    depreciation: null,
    allocation_date: null,
    documents: null,
    qr_code_value: 'assetmx:AST-001:abc',
    qr_code_data_url: '',
    movement_history: [],
    maintenance_history: [],
    audit_history: [],
  },
];

const mockListResponse: maintenanceApi.GlobalMaintenanceListResponse = {
  summary: {
    total_records: 2,
    upcoming_maintenance: 1,
    overdue_maintenance: 1,
    completed_maintenance: 1,
    in_progress_maintenance: 0,
    scheduled_maintenance: 1,
    cancelled_maintenance: 0,
    total_expenditure: 6500,
  },
  items: [
    {
      maintenance_id: 'MNT-101',
      asset_id: 'AST-001',
      asset_name: 'Dell Latitude 5440',
      asset_category: 'Hardware',
      asset_location: 'HQ',
      asset_status: 'Active',
      asset_custodian: 'Operations',
      service_date: '2026-09-10',
      next_service_date: '2027-01-10',
      maintenance_type: 'Preventive',
      service_vendor: 'Dell Care Services',
      technician: 'Ramesh Nair',
      maintenance_cost: 2500,
      status: 'Completed',
      effective_status: 'Completed',
      is_overdue: false,
      is_upcoming: true,
      service_notes: 'Annual checkup complete',
      created_at: '2026-09-10T10:00:00Z',
      created_by: 'Admin',
    },
    {
      maintenance_id: 'MNT-102',
      asset_id: 'AST-001',
      asset_name: 'Dell Latitude 5440',
      asset_category: 'Hardware',
      asset_location: 'HQ',
      asset_status: 'Active',
      asset_custodian: 'Operations',
      service_date: '2026-10-01',
      next_service_date: null,
      maintenance_type: 'Corrective',
      service_vendor: 'APC PowerCare',
      technician: 'Suresh Verma',
      maintenance_cost: 4000,
      status: 'Scheduled',
      effective_status: 'Overdue',
      is_overdue: true,
      is_upcoming: false,
      service_notes: 'Battery fault inspection',
      created_at: '2026-10-01T10:00:00Z',
      created_by: 'Admin',
    },
  ],
  total: 2,
  page: 1,
  page_size: 10,
  total_pages: 1,
};

describe('Global Admin Maintenance Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceApi.listGlobalMaintenance).mockResolvedValue(mockListResponse);
    vi.mocked(assetApi.listAssets).mockResolvedValue({
      items: mockAssets,
      page: 1,
      page_size: 100,
      total: 1,
      total_pages: 1,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads global maintenance dashboard without assetId and displays overview KPIs and table', async () => {
    render(<MaintenancePage />);

    expect(screen.getByRole('status')).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText('MNT-101')).toBeDefined();
    });

    expect(screen.getByText('MNT-102')).toBeDefined();
    expect(screen.getByText('Dell Care Services')).toBeDefined();
    expect(screen.getByText('APC PowerCare')).toBeDefined();
    expect(screen.getByText('₹6,500')).toBeDefined();
    expect(screen.getAllByText('Overdue').length).toBeGreaterThanOrEqual(1);
  });

  it('supports search and filters calling API with filter parameters', async () => {
    render(<MaintenancePage />);

    await waitFor(() => {
      expect(screen.getByText('MNT-101')).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText(/filter by status/i), { target: { value: 'Overdue' } });
    fireEvent.change(screen.getByLabelText(/filter by maintenance type/i), { target: { value: 'Corrective' } });
    fireEvent.change(screen.getByLabelText(/search maintenance records/i), { target: { value: 'APC' } });

    await waitFor(() => {
      expect(maintenanceApi.listGlobalMaintenance).toHaveBeenLastCalledWith(
        expect.objectContaining({
          status: 'Overdue',
          maintenanceType: 'Corrective',
          search: 'APC',
        }),
      );
    });
  });

  it('validates and submits Add Maintenance Record form', async () => {
    vi.mocked(maintenanceApi.createGlobalMaintenance).mockResolvedValueOnce({
      ...mockListResponse.items[0],
      maintenance_id: 'MNT-NEW-99',
    });

    render(<MaintenancePage />);

    await waitFor(() => {
      expect(screen.getByText('MNT-101')).toBeDefined();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /add maintenance record/i })[0]);
    expect(screen.getByRole('dialog')).toBeDefined();

    // Submit empty to trigger validation
    fireEvent.click(screen.getByRole('button', { name: /save record/i }));
    expect(screen.getByText(/please select an existing asset/i)).toBeDefined();
    expect(screen.getByText(/maintenance type is required/i)).toBeDefined();
    expect(maintenanceApi.createGlobalMaintenance).not.toHaveBeenCalled();

    // Fill valid values
    fireEvent.change(screen.getByLabelText(/select asset/i), { target: { value: 'AST-001' } });
    fireEvent.change(screen.getByLabelText(/^maintenance type/i), { target: { value: 'Preventive' } });
    fireEvent.change(screen.getByLabelText(/^service date/i), { target: { value: '2026-12-06' } });
    fireEvent.change(screen.getByLabelText(/next service date/i), { target: { value: '2027-03-06' } });
    fireEvent.change(screen.getByLabelText(/^vendor/i), { target: { value: 'Dell Care Services' } });
    fireEvent.change(screen.getByLabelText(/maintenance cost/i), { target: { value: '3100' } });

    fireEvent.click(screen.getByRole('button', { name: /save record/i }));

    await waitFor(() => {
      expect(maintenanceApi.createGlobalMaintenance).toHaveBeenCalledWith(
        expect.objectContaining({
          asset_id: 'AST-001',
          maintenance_type: 'Preventive',
          service_vendor: 'Dell Care Services',
          maintenance_cost: 3100,
          next_service_date: '2027-03-06',
        }),
      );
    });
  });

  it('opens details & asset history modal and navigates to asset-specific maintenance', async () => {
    const onNavigate = vi.fn();
    vi.mocked(maintenanceApi.getGlobalMaintenanceDetail).mockResolvedValueOnce({
      record: mockListResponse.items[0],
      asset: {
        asset_id: 'AST-001',
        name: 'Dell Latitude 5440',
        category: 'Hardware',
        status: 'Active',
        location: 'HQ',
        custodian: 'Operations',
        serial_number: 'SN-1',
        vendor_name: 'Dell',
        warranty_period: '36 Months',
      },
      asset_history: mockListResponse.items,
    });

    render(<MaintenancePage onNavigate={onNavigate} />);

    await waitFor(() => {
      expect(screen.getByText('MNT-101')).toBeDefined();
    });

    fireEvent.click(screen.getAllByRole('button', { name: /^details$/i })[0]);

    await waitFor(() => {
      expect(screen.getByText(/Asset Maintenance History \(2 records\)/i)).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /open asset maintenance page/i }));
    expect(onNavigate).toHaveBeenCalledWith('assets/AST-001/maintenance');
  });

  it('displays empty and error states gracefully with retry', async () => {
    vi.mocked(maintenanceApi.listGlobalMaintenance).mockRejectedValueOnce({
      status: 500,
      message: 'Server failure',
    });

    render(<MaintenancePage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
    });

    vi.mocked(maintenanceApi.listGlobalMaintenance).mockResolvedValueOnce({
      ...mockListResponse,
      items: [],
      total: 0,
    });

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getByText('No maintenance records found')).toBeDefined();
    });
  });
});

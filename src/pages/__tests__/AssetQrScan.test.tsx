import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AssetQrScanCard } from '../../components/AssetQrScanCard';
import { AssetQrScanModal } from '../../components/AssetQrScanModal';
import { Header } from '../../components/Header';
import { AddNewAssetPage } from '../AddNewAsset';
import { AssetDetailsPage } from '../AssetDetails';
import { AssetsPage } from '../Assets';
import * as assetApi from '../../api/assetApi';
import * as session from '../../auth/session';

const { mockScanFile, mockStart, mockStop, mockClear } = vi.hoisted(() => ({
  mockScanFile: vi.fn(),
  mockStart: vi.fn().mockResolvedValue(undefined),
  mockStop: vi.fn().mockResolvedValue(undefined),
  mockClear: vi.fn(),
}));

vi.mock('../../auth/session', () => ({
  getUser: vi.fn().mockReturnValue({
    id: 1,
    full_name: 'System Administrator',
    email: 'admin@assetmx.local',
    employee_id: 'ADM001',
    role: 'admin',
  }),
  getToken: vi.fn().mockReturnValue('mock-jwt-token'),
  clearSession: vi.fn(),
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class MockHtml5Qrcode {
    start = mockStart;
    stop = mockStop;
    clear = mockClear;
    scanFile = mockScanFile;
  },
}));

vi.mock('../../api/assetApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/assetApi')>('../../api/assetApi');
  return {
    ...actual,
    scanAssetQr: vi.fn(),
    registerNewAsset: vi.fn(),
    listAssets: vi.fn(),
    getAsset: vi.fn(),
    getAssetValuations: vi.fn(),
    listCustodianDirectory: vi.fn(),
    reassignCustodian: vi.fn(),
    refreshAssetQr: vi.fn(),
  };
});

const sampleScanResponse: assetApi.AssetQrScanResponse = {
  valid: true,
  stale_label: false,
  message: 'Verified asset QR tag.',
  asset_id: 'AST-001',
  assigned_person_id: 'EMP001',
  asset_name: 'Dell Latitude 5540',
  assigned_person_name: 'Priya Nair',
  assigned_designation: 'HR Manager',
  assigned_person_display: 'Priya Nair (HR Manager)',
  assigned_location: 'HR Room',
  department: 'HR',
  category: 'IT & Laptops',
  status: 'Active',
  qr_code_value: 'assetmx:AST-001:deadbeef',
};

describe('Asset QR Identity Display & Scan Flow (SRS QR-03)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(session.getUser).mockReturnValue({
      id: 1,
      full_name: 'System Administrator',
      email: 'admin@assetmx.local',
      employee_id: 'ADM001',
      role: 'admin',
    });
    vi.mocked(session.getToken).mockReturnValue('mock-jwt-token');
    vi.mocked(assetApi.listAssets).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders all 5 mandatory identity fields in AssetQrScanCard and displays stale warning when flagged', () => {
    render(
      <AssetQrScanCard
        data={{
          ...sampleScanResponse,
          stale_label: true,
        }}
      />
    );

    expect(screen.getByText('AST-001')).toBeDefined();
    expect(screen.getByText('EMP001')).toBeDefined();
    expect(screen.getByText('Dell Latitude 5540')).toBeDefined();
    expect(screen.getByText('Priya Nair (HR Manager)')).toBeDefined();
    expect(screen.getByText('HR')).toBeDefined();
    expect(screen.getByText('HR Room')).toBeDefined();
    expect(screen.getByRole('alert')).toBeDefined();
    expect(screen.getByText(/stale printed qr label detected/i)).toBeDefined();
  });

  it('verifies manual QR input in AssetQrScanModal and opens asset profile on click', async () => {
    vi.mocked(assetApi.scanAssetQr).mockResolvedValueOnce(sampleScanResponse);
    const onClose = vi.fn();
    const onOpenAsset = vi.fn();

    render(
      <AssetQrScanModal
        isOpen={true}
        onClose={onClose}
        onOpenAsset={onOpenAsset}
      />
    );

    const textarea = screen.getByLabelText(/manual qr payload or verification token/i);
    fireEvent.change(textarea, {
      target: { value: 'assetmx:AST-001:deadbeef' },
    });
    fireEvent.click(screen.getByRole('button', { name: /verify & inspect qr/i }));

    await waitFor(() => {
      expect(vi.mocked(assetApi.scanAssetQr)).toHaveBeenCalledWith('assetmx:AST-001:deadbeef');
      expect(screen.getByTestId('asset-qr-identity-card')).toBeDefined();
    });

    expect(screen.getByText('Priya Nair (HR Manager)')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /open asset profile/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenAsset).toHaveBeenCalledWith('AST-001');
  });

  it('displays error banner when scanAssetQr rejects in AssetQrScanModal', async () => {
    vi.mocked(assetApi.scanAssetQr).mockRejectedValueOnce(
      new assetApi.AssetApiError(400, 'QR verification token does not match asset AST-001.')
    );

    render(<AssetQrScanModal isOpen={true} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/manual qr payload or verification token/i), {
      target: { value: 'assetmx:AST-001:tampered' },
    });
    fireEvent.click(screen.getByRole('button', { name: /verify & inspect qr/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeDefined();
      expect(screen.getByText(/qr verification token does not match asset ast-001/i)).toBeDefined();
    });
  });

  it('opens Scan Asset QR modal from AssetsPage header action', async () => {
    render(<AssetsPage onNavigate={vi.fn()} onSignOut={vi.fn()} />);

    const scanBtn = await screen.findByRole('button', { name: /scan asset qr/i });
    fireEvent.click(scanBtn);

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(screen.getByRole('heading', { name: /scan asset qr code/i })).toBeDefined();
  });

  it('submits custodianId and custodianDesignation on AddNewAssetPage and previews 5 QR fields', async () => {
    vi.mocked(assetApi.registerNewAsset).mockResolvedValueOnce({
      asset_id: 'AST-NEW-2026',
      name: 'Dell Latitude 5540',
      status: 'Active',
      category: 'Hardware / Compute',
      specification: '16GB RAM',
      serial_number: null,
      location: 'HQ - Floor 4, Dev Pod 4B',
      custodian: 'IT Operations (EMP-1088)',
      custodian_id: 'EMP001',
      custodian_designation: 'HR Manager',
      purchase_date: '2026-04-01',
      vendor_name: 'Dell India',
      total_cost: '95000',
      warranty_period: '3 Years',
      invoice_reference: null,
      depreciation: null,
      allocation_date: null,
      documents: null,
      qr_code_value: 'assetmx:AST-NEW-2026:1234',
      qr_code_data_url: 'data:image/png;base64,iVBORw0KGgo=',
      qr_payload_text: 'Asset ID: AST-NEW-2026',
      movement_history: [],
      maintenance_history: [],
      audit_history: [],
    });

    render(<AddNewAssetPage onNavigate={vi.fn()} onSignOut={vi.fn()} />);

    fireEvent.change(screen.getByLabelText(/asset name/i), {
      target: { value: 'Dell Latitude 5540' },
    });
    fireEvent.change(screen.getByLabelText(/asset category/i), {
      target: { value: 'Hardware / Compute' },
    });
    fireEvent.change(screen.getByLabelText(/assigned location/i), {
      target: { value: 'HQ - Floor 4, Dev Pod 4B' },
    });
    fireEvent.change(screen.getByLabelText(/custodian \(assigned custodian\)/i), {
      target: { value: 'Marcus Vance (EMP-0941) — IT Systems' },
    });
    fireEvent.change(screen.getByLabelText(/assigned person id/i), {
      target: { value: 'EMP001' },
    });
    fireEvent.change(screen.getByLabelText(/assigned person designation/i), {
      target: { value: 'HR Manager' },
    });
    fireEvent.change(screen.getByLabelText(/assigned person department/i), {
      target: { value: 'Human Resources' },
    });
    fireEvent.change(screen.getByLabelText(/purchase date/i), {
      target: { value: '2026-04-01' },
    });
    fireEvent.change(screen.getByLabelText(/vendor \/ supplier name/i), {
      target: { value: 'Dell India' },
    });
    fireEvent.change(screen.getByLabelText(/total cost/i), {
      target: { value: '95000' },
    });
    fireEvent.change(screen.getByLabelText(/warranty period/i), {
      target: { value: '3 Years' },
    });

    const registerButtons = screen.getAllByRole('button', { name: /^register asset$/i });
    fireEvent.click(registerButtons[0]);

    await waitFor(() => {
      expect(vi.mocked(assetApi.registerNewAsset)).toHaveBeenCalledWith(
        expect.objectContaining({
          custodianId: 'EMP001',
          custodianDesignation: 'HR Manager',
          custodianDepartment: 'Human Resources',
        })
      );
    });

    expect(screen.getByText(/download qr label/i)).toBeDefined();
    expect(screen.getAllByText(/AST-NEW-2026/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/EMP001/).length).toBeGreaterThanOrEqual(1);
  });

  it('displays Assigned Department in Asset QR Tag and reassigns custodian on AssetDetailsPage', async () => {
    const baseAsset: assetApi.AssetRecord = {
      asset_id: 'AST-REASSIGN-01',
      name: 'Workstation Z4',
      status: 'Active',
      category: 'Hardware',
      specification: '64GB ECC',
      serial_number: 'SN-Z4-100',
      location: 'Lab A',
      custodian: 'Dev Old',
      custodian_id: 'EMP100',
      custodian_designation: 'Systems Engineer',
      custodian_department: 'IT Infrastructure',
      purchase_date: '2026-01-10',
      vendor_name: 'HP India',
      total_cost: '150000',
      warranty_period: '36 Months',
      invoice_reference: null,
      depreciation: null,
      allocation_date: '2026-01-10',
      documents: null,
      qr_code_value: 'assetmx:AST-REASSIGN-01:abc',
      qr_code_data_url: 'data:image/png;base64,OLD',
      qr_payload_text: 'Asset ID: AST-REASSIGN-01',
      movement_history: [],
      maintenance_history: [],
      audit_history: [],
    };
    const updatedAsset: assetApi.AssetRecord = {
      ...baseAsset,
      custodian: 'Priya Nair',
      custodian_id: 'EMP501',
      custodian_designation: 'HR Director',
      custodian_department: 'Human Resources',
      location: 'HR Executive Suite',
      qr_code_data_url: 'data:image/png;base64,NEW',
      audit_history: [
        {
          id: 9,
          action: 'Custodian reassigned',
          asset_identifier: 'AST-REASSIGN-01',
          actor_user_id: 1,
          occurred_at: '2026-12-06T12:00:00Z',
          before_state: null,
          after_state: null,
          movement_id: null,
          metadata: { reason: 'Team handoff' },
        },
      ],
    };

    vi.mocked(assetApi.getAsset).mockResolvedValueOnce(baseAsset);
    vi.mocked(assetApi.getAssetValuations).mockResolvedValueOnce({
      summary: {
        asset_id: 'AST-REASSIGN-01',
        assetId: 'AST-REASSIGN-01',
        original_acquisition_cost: '₹1,50,000',
        originalAcquisitionCost: '₹1,50,000',
        current_recorded_value: '₹1,50,000',
        currentRecordedValue: '₹1,50,000',
        last_valuation_update: null,
        lastValuationUpdate: null,
        configured_depreciation_formula: null,
        configuredDepreciationFormula: null,
      },
      items: [],
      valuations: [],
      history: [],
      total: 0,
    });
    vi.mocked(assetApi.listCustodianDirectory).mockResolvedValueOnce([
      {
        id: 2,
        full_name: 'Priya Nair',
        employee_id: 'EMP501',
        designation: 'HR Director',
        department: 'Human Resources',
        role: 'employee',
      },
    ]);
    vi.mocked(assetApi.reassignCustodian).mockResolvedValueOnce(updatedAsset);

    render(<AssetDetailsPage assetId="AST-REASSIGN-01" onNavigate={vi.fn()} onSignOut={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getAllByText(/IT Infrastructure/).length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /reassign custodian/i }));

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeDefined();
    });

    fireEvent.change(screen.getByLabelText(/select employee/i), {
      target: { value: '2' },
    });
    fireEvent.change(screen.getByLabelText(/assigned location/i), {
      target: { value: 'HR Executive Suite' },
    });
    fireEvent.change(screen.getByLabelText(/reassignment reason/i), {
      target: { value: 'Team handoff' },
    });

    fireEvent.click(screen.getByRole('button', { name: /confirm reassignment/i }));

    await waitFor(() => {
      expect(vi.mocked(assetApi.reassignCustodian)).toHaveBeenCalledWith('AST-REASSIGN-01', {
        custodian: 'Priya Nair',
        custodian_id: 'EMP501',
        custodian_designation: 'HR Director',
        custodian_department: 'Human Resources',
        location: 'HR Executive Suite',
        reason: 'Team handoff',
      });
    });

    await waitFor(() => {
      expect(screen.getAllByText('Human Resources').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Custodian reassigned')).toBeDefined();
    });
  });

  it('decodes uploaded QR image via Html5Qrcode.scanFile and renders all 6 identity fields', async () => {
    const multiLineQr = [
      'Asset ID: AST-001',
      'Assigned Person ID: EMP001',
      'Asset Name: Dell Latitude 5540',
      'Assigned Person: Priya Nair — HR Manager',
      'Assigned Department: HR',
      'Assigned Location: HR Room',
      'Verification Token: assetmx:AST-001:deadbeef',
    ].join('\n');

    mockScanFile.mockResolvedValueOnce(multiLineQr);
    vi.mocked(assetApi.scanAssetQr).mockResolvedValueOnce(sampleScanResponse);

    render(<AssetQrScanModal isOpen={true} onClose={vi.fn()} />);

    const fileInput = screen.getByLabelText(/upload qr code image file/i) as HTMLInputElement;
    const fakePng = new File(['png-bytes'], 'AST-001-qr-label.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [fakePng] } });

    await waitFor(() => {
      expect(mockScanFile).toHaveBeenCalledWith(fakePng, false);
      expect(vi.mocked(assetApi.scanAssetQr)).toHaveBeenCalledWith(multiLineQr);
      expect(screen.getByTestId('asset-qr-identity-card')).toBeDefined();
    });

    expect(screen.getByText('AST-001')).toBeDefined();
    expect(screen.getByText('Priya Nair (HR Manager)')).toBeDefined();
    expect(screen.getByText('HR Room')).toBeDefined();
    expect(screen.getByText('HR')).toBeDefined();
  });

  it('shows instant embedded preview card on paste even when backend verification is offline', async () => {
    const offlineMultiLine = [
      'Asset ID: AST-777',
      'Assigned Person ID: EMP777',
      'Asset Name: ThinkPad T14',
      'Assigned Person: Arjun Verma — Staff Engineer',
      'Assigned Department: Engineering',
      'Assigned Location: Wing B Floor 3',
      'Verification Token: assetmx:AST-777:cafe1234',
    ].join('\n');

    vi.mocked(assetApi.scanAssetQr).mockRejectedValueOnce(new Error('Network unavailable'));

    render(<AssetQrScanModal isOpen={true} onClose={vi.fn()} />);

    const textarea = screen.getByLabelText(/manual qr payload or verification token/i);
    fireEvent.paste(textarea, {
      clipboardData: { getData: () => offlineMultiLine },
    });

    await waitFor(() => {
      expect(screen.getByTestId('asset-qr-identity-card')).toBeDefined();
    });

    expect(screen.getByText('AST-777')).toBeDefined();
    expect(screen.getByText('EMP777')).toBeDefined();
    expect(screen.getByText('ThinkPad T14')).toBeDefined();
    expect(screen.getByText('Arjun Verma (Staff Engineer)')).toBeDefined();
    expect(screen.getByText('Engineering')).toBeDefined();
    expect(screen.getByText('Wing B Floor 3')).toBeDefined();
    expect(screen.getByText(/embedded qr preview/i)).toBeDefined();
  });

  it('opens Scan Asset QR modal from the global Header button across roles', () => {
    render(<Header role="employee" userName="Priya Nair" />);

    const headerScanBtn = screen.getByRole('button', { name: /^scan qr$/i });
    fireEvent.click(headerScanBtn);

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(screen.getByRole('heading', { name: /scan asset qr code/i })).toBeDefined();
  });

  it('calls refreshAssetQr when clicking Refresh QR Label on AssetDetailsPage', async () => {
    const legacyAsset: assetApi.AssetRecord = {
      asset_id: 'AST-0EA2322B259F',
      name: 'Precision Workstation',
      status: 'Active',
      category: 'Hardware',
      specification: '32GB RAM',
      serial_number: 'SN-0EA2',
      location: 'Engineering Bay 2',
      custodian: 'Priya Nair',
      custodian_id: 'EMP001',
      custodian_designation: 'HR Manager',
      custodian_department: 'Human Resources',
      purchase_date: '2026-01-10',
      vendor_name: 'Dell',
      total_cost: '98000',
      warranty_period: '3 Years',
      invoice_reference: null,
      depreciation: null,
      allocation_date: null,
      documents: null,
      qr_code_value: 'assetmx:AST-0EA2322B259F:abc',
      qr_code_data_url: 'data:image/png;base64,OLDIMG',
      qr_payload_text: 'Asset ID: AST-0EA2322B259F',
      movement_history: [],
      maintenance_history: [],
      audit_history: [],
    };
    const refreshedAsset: assetApi.AssetRecord = {
      ...legacyAsset,
      qr_code_data_url: 'data:image/png;base64,REFRESHED6FIELDS',
    };

    vi.mocked(assetApi.getAsset).mockResolvedValueOnce(legacyAsset);
    vi.mocked(assetApi.getAssetValuations).mockResolvedValueOnce({
      summary: {
        asset_id: 'AST-0EA2322B259F',
        assetId: 'AST-0EA2322B259F',
        original_acquisition_cost: '₹98,000',
        originalAcquisitionCost: '₹98,000',
        current_recorded_value: '₹98,000',
        currentRecordedValue: '₹98,000',
        last_valuation_update: null,
        lastValuationUpdate: null,
        configured_depreciation_formula: null,
        configuredDepreciationFormula: null,
      },
      items: [],
      valuations: [],
      history: [],
      total: 0,
    });
    vi.mocked(assetApi.refreshAssetQr).mockResolvedValueOnce(refreshedAsset);

    render(<AssetDetailsPage assetId="AST-0EA2322B259F" onNavigate={vi.fn()} onSignOut={vi.fn()} />);

    const refreshBtn = await screen.findByRole('button', { name: /refresh qr label/i });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(vi.mocked(assetApi.refreshAssetQr)).toHaveBeenCalledWith('AST-0EA2322B259F');
      const img = screen.getByAltText(/qr code for ast-0ea2322b259f/i) as HTMLImageElement;
      expect(img.getAttribute('src')).toBe('data:image/png;base64,REFRESHED6FIELDS');
    });
  });
});


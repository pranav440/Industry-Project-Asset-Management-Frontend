import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AssetQrScanCard } from '../../components/AssetQrScanCard';
import { AssetQrScanModal } from '../../components/AssetQrScanModal';
import { AddNewAssetPage } from '../AddNewAsset';
import { AssetsPage } from '../Assets';
import * as assetApi from '../../api/assetApi';

vi.mock('../../auth/session', () => ({
  getUser: vi.fn().mockReturnValue({
    id: 1,
    full_name: 'System Administrator',
    email: 'admin@assetmx.local',
    employee_id: 'ADM001',
    role: 'admin',
  }),
  getToken: vi.fn().mockReturnValue('mock-jwt-token'),
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: vi.fn().mockImplementation(() => ({
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn(),
  })),
}));

vi.mock('../../api/assetApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/assetApi')>('../../api/assetApi');
  return {
    ...actual,
    scanAssetQr: vi.fn(),
    registerNewAsset: vi.fn(),
    listAssets: vi.fn(),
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
        })
      );
    });

    expect(screen.getByText(/download qr label/i)).toBeDefined();
    expect(screen.getAllByText(/AST-NEW-2026/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/EMP001/).length).toBeGreaterThanOrEqual(1);
  });
});


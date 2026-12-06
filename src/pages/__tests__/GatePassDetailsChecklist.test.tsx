import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { GatePassDetailsPage } from '../GatePassDetails';
import * as gatePassApi from '../../api/gatePassApi';
import * as session from '../../auth/session';

vi.mock('../../auth/session', () => ({
  getUser: vi.fn(),
  getToken: vi.fn().mockReturnValue('mock-token-xyz'),
}));

vi.mock('../../api/gatePassApi', async () => {
  const actual = await vi.importActual<typeof import('../../api/gatePassApi')>('../../api/gatePassApi');
  return {
    ...actual,
    getGatePass: vi.fn(),
  };
});

describe('GatePassDetailsPage Persisted 6-Point Checklist Display', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (session.getUser as any).mockReturnValue({
      id: 1,
      full_name: 'Admin Lead',
      email: 'admin@assetmx.local',
      role: 'admin',
    });
  });

  it('renders persisted 6-point inspection checklist inside verification history timeline', async () => {
    (gatePassApi.getGatePass as any).mockResolvedValue({
      pass_id: 'GP-2026-CHK1',
      pass_type: 'Returnable',
      request_date: '2026-11-10',
      status: 'Active',
      requester_name: 'Host User',
      department: 'Operations',
      asset_or_item: 'Precision Analyzer',
      quantity: 1,
      current_location: 'HQ Lab',
      destination: 'Field Site 1',
      movement_date: '2026-11-12',
      purpose: 'Field audit',
      authorization_state: 'Active in Transit',
      decision_status: 'Approved',
      decision_date: '2026-11-10T10:00:00Z',
      decision_by: 'Admin Lead',
      exit_status: 'Verified',
      exit_timestamp: '2026-11-10T11:30:00Z',
      exit_gate: 'Gate-01A',
      exit_officer: 'Marcus Vance',
      exit_notes: 'Cleared cleanly',
      entry_status: 'Pending',
      entry_timestamp: null,
      entry_gate: null,
      entry_officer: null,
      entry_notes: null,
      escalation_is_escalated: false,
      escalation_reason: null,
      escalation_timestamp: null,
      escalation_action_required: null,
      escalation_escalated_by: null,
      created_at: '2026-11-10T09:00:00Z',
      updated_at: '2026-11-10T11:30:00Z',
      history: [
        {
          history_id: 'GPH-EXIT-01',
          timestamp: '2026-11-10T11:30:00Z',
          action: 'Exit Verification',
          performed_by: 'Marcus Vance',
          note: 'Cleared cleanly [QR Validated]',
          status_snapshot: 'Active',
          checklist: [
            { key: 'qr_authenticated', label: 'Server-Side Gate Pass QR Authenticated', checked: true },
            { key: 'transporter_id_verified', label: 'Transporter ID & Driver Clearance Verified', checked: true },
            { key: 'serial_tags_inspected', label: 'Physical Serial Numbers & Tags Inspected', checked: true },
            { key: 'tamper_seals_intact', label: 'Cargo Tamper Seals Intact', checked: true },
            { key: 'vehicle_plate_logged', label: 'Vehicle Registration & Plate Logged', checked: true },
            { key: 'safety_hazmat_cleared', label: 'Safety & Hazardous Materials Check', checked: true },
          ],
        },
      ],
    });

    render(<GatePassDetailsPage passId="GP-2026-CHK1" />);

    await waitFor(() => {
      expect(screen.getByTestId('gp-history-checklist-GPH-EXIT-01')).toBeDefined();
    });

    expect(screen.getByText('6-Point Checkpoint Inspection')).toBeDefined();
    expect(screen.getByText(/6 \/ 6 Verified/i)).toBeDefined();
    expect(screen.getByText('Server-Side Gate Pass QR Authenticated')).toBeDefined();
    expect(screen.getByText('Safety & Hazardous Materials Check')).toBeDefined();
  });
});


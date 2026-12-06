import React from 'react';
import type { AssetQrScanResponse } from '../api/assetApi';
import './AssetQrScanCard.css';

export interface AssetQrScanCardProps {
  data: AssetQrScanResponse;
  onOpenAsset?: (assetId: string) => void;
  compact?: boolean;
}

export const AssetQrScanCard: React.FC<AssetQrScanCardProps> = ({
  data,
  onOpenAsset,
  compact = false,
}) => {
  const personDisplay =
    data.assigned_person_display ||
    (data.assigned_designation
      ? `${data.assigned_person_name} — ${data.assigned_designation}`
      : data.assigned_person_name);

  return (
    <section
      className={`amx-qr-identity-card${compact ? ' amx-qr-identity-card--compact' : ''}`}
      aria-label={`Scanned asset identity for ${data.asset_id}`}
      data-testid="asset-qr-identity-card"
    >
      <div className="amx-qr-identity-header">
        <div className="amx-qr-identity-title-row">
          <span className="amx-qr-identity-badge">
            <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>
              verified
            </span>
            Verified Asset QR
          </span>
          <span className="amx-qr-identity-status">{data.status}</span>
        </div>
        {onOpenAsset && (
          <button
            type="button"
            className="amx-qr-identity-open-btn"
            onClick={() => onOpenAsset(data.asset_id)}
          >
            Open Asset Profile
          </button>
        )}
      </div>

      {data.stale_label && (
        <div className="amx-qr-stale-banner" role="alert">
          <span className="material-symbols-outlined" style={{ fontSize: '18px' }}>
            warning
          </span>
          <span>
            <strong>Stale Printed QR Label Detected:</strong> One or more fields printed inside the scanned QR tag
            differ from current live registry records. Authoritative live details are shown below; reprint or
            re-download the updated QR tag.
          </span>
        </div>
      )}

      <div className="amx-qr-identity-grid">
        <div className="amx-qr-identity-field">
          <span className="amx-qr-identity-label">Asset ID</span>
          <span className="amx-qr-identity-value">{data.asset_id}</span>
        </div>
        <div className="amx-qr-identity-field">
          <span className="amx-qr-identity-label">Assigned Person ID</span>
          <span className="amx-qr-identity-value">{data.assigned_person_id || 'Unassigned'}</span>
        </div>
        <div className="amx-qr-identity-field">
          <span className="amx-qr-identity-label">Asset Name</span>
          <span className="amx-qr-identity-value">{data.asset_name}</span>
        </div>
        <div className="amx-qr-identity-field">
          <span className="amx-qr-identity-label">Assigned Person &amp; Designation</span>
          <span className="amx-qr-identity-value">{personDisplay}</span>
        </div>
        <div className="amx-qr-identity-field">
          <span className="amx-qr-identity-label">Assigned Department</span>
          <span className="amx-qr-identity-value">{data.department || 'Unassigned'}</span>
        </div>
        <div className="amx-qr-identity-field">
          <span className="amx-qr-identity-label">Assigned Location</span>
          <span className="amx-qr-identity-value">{data.assigned_location}</span>
        </div>
      </div>

      <div className="amx-qr-identity-meta">
        <span>
          {data.category ? `Category: ${data.category}` : 'AssetMX Verified'}
          {data.department ? ` • Department: ${data.department}` : ''}
        </span>
        <span style={{ fontFamily: 'monospace' }}>Token: {data.qr_code_value}</span>
      </div>
    </section>
  );
};


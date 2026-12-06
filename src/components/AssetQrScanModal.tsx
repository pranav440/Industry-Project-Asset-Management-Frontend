import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { scanAssetQr, type AssetQrScanResponse } from '../api/assetApi';
import { AssetQrScanCard } from './AssetQrScanCard';
import './AssetQrScanCard.css';

export interface AssetQrScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAsset?: (assetId: string) => void;
}

export const AssetQrScanModal: React.FC<AssetQrScanModalProps> = ({
  isOpen,
  onClose,
  onOpenAsset,
}) => {
  const readerDomId = `amx-asset-qr-reader-${useId().replace(/:/g, '')}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [manualQr, setManualQr] = useState('');
  const [isScanningCamera, setIsScanningCamera] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<AssetQrScanResponse | null>(null);

  const stopCameraSafely = async () => {
    const activeScanner = scannerRef.current;
    scannerRef.current = null;
    if (activeScanner) {
      try {
        await activeScanner.stop();
      } catch {
        // Ignore stop errors if scanner was already stopped
      }
      try {
        activeScanner.clear();
      } catch {
        // Ignore clear errors on unmount
      }
    }
    setIsScanningCamera(false);
  };

  useEffect(() => {
    if (!isOpen) {
      void stopCameraSafely();
      return;
    }
    return () => {
      void stopCameraSafely();
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const verifyQrText = async (qrText: string) => {
    const trimmed = qrText.trim();
    if (!trimmed) {
      setScanError('Please scan an asset QR code or paste the QR payload/token.');
      return;
    }

    setIsSubmitting(true);
    setScanError(null);

    try {
      const response = await scanAssetQr(trimmed);
      setScanResult(response);
      setManualQr(trimmed);
    } catch (err: unknown) {
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Unable to verify scanned Asset QR code.';
      setScanResult(null);
      setScanError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartCamera = async () => {
    setScanError(null);
    await stopCameraSafely();

    try {
      const scanner = new Html5Qrcode(readerDomId);
      scannerRef.current = scanner;
      setIsScanningCamera(true);

      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void stopCameraSafely();
          void verifyQrText(decodedText);
        },
        () => {
          // Ignore per-frame decode misses
        }
      );
    } catch (err: unknown) {
      await stopCameraSafely();
      const message =
        err instanceof Error
          ? err.message
          : 'Camera unavailable or permission denied. Use manual QR paste below.';
      setScanError(`Camera scan error: ${message}`);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void verifyQrText(manualQr);
  };

  return (
    <div className="amx-qr-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="amx-qr-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="asset-qr-scan-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="amx-qr-modal-header">
          <h2 id="asset-qr-scan-modal-title" className="amx-qr-modal-title">
            <span className="material-symbols-outlined">qr_code_scanner</span>
            Scan Asset QR Code
          </h2>
          <button
            type="button"
            className="amx-qr-modal-close"
            onClick={onClose}
            aria-label="Close QR scanner modal"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="amx-qr-modal-body">
          <div className="amx-qr-camera-box">
            <div className="amx-qr-camera-controls">
              <div>
                <strong style={{ fontSize: '13.5px' }}>Live Camera Scanner</strong>
                <div style={{ fontSize: '12px', color: 'var(--amx-dash-text-muted, #64748b)' }}>
                  Point device camera at any printed AssetMX QR label to view identity &amp; assignment.
                </div>
              </div>
              {isScanningCamera ? (
                <button
                  type="button"
                  className="amx-qr-btn-secondary"
                  onClick={() => void stopCameraSafely()}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                    videocam_off
                  </span>
                  Stop Camera
                </button>
              ) : (
                <button
                  type="button"
                  className="amx-qr-btn-secondary"
                  onClick={() => void handleStartCamera()}
                >
                  <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                    photo_camera
                  </span>
                  Start Camera Scanner
                </button>
              )}
            </div>
            {isScanningCamera && <div id={readerDomId} className="amx-qr-camera-reader" />}
          </div>

          <form className="amx-qr-manual-form" onSubmit={handleManualSubmit}>
            <label htmlFor="manual-asset-qr-input" style={{ fontSize: '13px', fontWeight: 600 }}>
              Manual QR Payload or Verification Token
            </label>
            <textarea
              id="manual-asset-qr-input"
              className="amx-qr-manual-textarea"
              placeholder={
                'Paste full scanned QR text or token (e.g., assetmx:AST-001:...)'
              }
              value={manualQr}
              onChange={(e) => setManualQr(e.target.value)}
            />
            <div className="amx-qr-modal-actions">
              <button type="button" className="amx-qr-btn-secondary" onClick={onClose}>
                Close
              </button>
              <button
                type="submit"
                className="amx-qr-btn-primary"
                disabled={isSubmitting}
              >
                <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
                  search
                </span>
                {isSubmitting ? 'Verifying QR...' : 'Verify & Inspect QR'}
              </button>
            </div>
          </form>

          {scanError && (
            <div className="amx-qr-error-banner" role="alert">
              {scanError}
            </div>
          )}

          {scanResult && (
            <AssetQrScanCard
              data={scanResult}
              onOpenAsset={
                onOpenAsset
                  ? (assetId) => {
                    onClose();
                    onOpenAsset(assetId);
                  }
                  : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  );
};


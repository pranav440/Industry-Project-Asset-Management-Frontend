import React, { useEffect, useId, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { scanAssetQr, type AssetQrScanResponse } from '../api/assetApi';
import {
  buildLocalPreviewFromQr,
  looksLikeAutoScanPayload,
} from '../utils/qrPayloadParser';
import { AssetQrScanCard, type QrVerificationState } from './AssetQrScanCard';
import './AssetQrScanCard.css';

export interface AssetQrScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenAsset?: (assetId: string) => void;
  standalone?: boolean;
}

export const AssetQrScanModal: React.FC<AssetQrScanModalProps> = ({
  isOpen,
  onClose,
  onOpenAsset,
  standalone = false,
}) => {
  const uniqueSuffix = useId().replace(/:/g, '');
  const readerDomId = `amx-asset-qr-reader-${uniqueSuffix}`;
  const fileReaderDomId = `amx-asset-qr-file-reader-${uniqueSuffix}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastSubmittedRef = useRef<{ text: string; at: number }>({ text: '', at: 0 });

  const [manualQr, setManualQr] = useState('');
  const [isScanningCamera, setIsScanningCamera] = useState(false);
  const [isScanningFile, setIsScanningFile] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<AssetQrScanResponse | null>(null);
  const [verificationState, setVerificationState] = useState<QrVerificationState>('verified');
  const [verificationNote, setVerificationNote] = useState<string | null>(null);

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
      setScanError('Please scan an asset QR code, upload a QR image, or paste the QR payload/token.');
      return;
    }

    const now = Date.now();
    if (lastSubmittedRef.current.text === trimmed && now - lastSubmittedRef.current.at < 350) {
      return;
    }
    lastSubmittedRef.current = { text: trimmed, at: now };

    const localPreview = buildLocalPreviewFromQr(trimmed);
    setManualQr(trimmed);
    setScanError(null);
    setVerificationNote(null);

    if (localPreview) {
      setScanResult(localPreview);
      setVerificationState('verifying');
    }

    setIsSubmitting(true);

    try {
      const response = await scanAssetQr(trimmed);
      setScanResult(response);
      setVerificationState('verified');
      setVerificationNote(null);
    } catch (err: unknown) {
      const errStatus =
        err && typeof err === 'object' && 'status' in err
          ? Number((err as { status: unknown }).status)
          : null;
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Unable to verify scanned Asset QR code.';

      if (localPreview && errStatus !== 400) {
        setScanResult(localPreview);
        setVerificationState('local-preview');
        setVerificationNote(
          `Displaying embedded fields from the scanned QR label (${message}).`
        );
      } else {
        setScanResult(null);
        setScanError(message);
      }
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
          : 'Camera unavailable or permission denied. Use image upload or manual QR paste below.';
      setScanError(`Camera scan error: ${message}`);
    }
  };

  const handleScanImageFile = async (file: File | undefined | null) => {
    if (!file) return;
    setScanError(null);
    setIsScanningFile(true);
    await stopCameraSafely();

    let fileScanner: Html5Qrcode | null = null;
    try {
      fileScanner = new Html5Qrcode(fileReaderDomId);
      const decodedText = await fileScanner.scanFile(file, false);
      await verifyQrText(decodedText);
    } catch {
      setScanResult(null);
      setScanError(
        'No readable QR code was found in the uploaded image. Try a clearer PNG, JPG, or WebP QR label image, or paste the QR payload below.'
      );
    } finally {
      if (fileScanner) {
        try {
          fileScanner.clear();
        } catch {
          // Ignore cleanup errors
        }
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      setIsScanningFile(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void verifyQrText(manualQr);
  };

  const handleManualPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = e.clipboardData?.getData('text') || '';
    if (looksLikeAutoScanPayload(pasted)) {
      e.preventDefault();
      setManualQr(pasted);
      void verifyQrText(pasted);
    }
  };

  const content = (
    <>
      <div className="amx-qr-modal-header">
        <h2 id="asset-qr-scan-modal-title" className="amx-qr-modal-title">
          <span className="material-symbols-outlined">qr_code_scanner</span>
          Scan Asset QR Code
        </h2>
        {!standalone && (
          <button
            type="button"
            className="amx-qr-modal-close"
            onClick={onClose}
            aria-label="Close QR scanner modal"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        )}
      </div>

      <div className="amx-qr-modal-body">
        <div id={fileReaderDomId} style={{ display: 'none' }} aria-hidden="true" />

        {/* Mode 1: Live Camera Scanner */}
        <div className="amx-qr-camera-box">
          <div className="amx-qr-camera-controls">
            <div>
              <strong style={{ fontSize: '13.5px' }}>1. Live Camera Scanner</strong>
              <div style={{ fontSize: '12px', color: 'var(--amx-dash-text-muted, #64748b)' }}>
                Point device camera at any AssetMX QR label for instant identity &amp; custody check.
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

        {/* Mode 2: Upload QR Image */}
        <div
          className={`amx-qr-upload-zone${isDragOver ? ' is-drag-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            void handleScanImageFile(e.dataTransfer.files?.[0]);
          }}
        >
          <div>
            <strong style={{ fontSize: '13.5px' }}>2. Upload QR Image</strong>
            <div style={{ fontSize: '12px', color: 'var(--amx-dash-text-muted, #64748b)' }}>
              Drop or select a downloaded QR label PNG, JPG, or WebP screenshot to inspect immediately.
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            aria-label="Upload QR code image file"
            style={{ display: 'none' }}
            onChange={(e) => void handleScanImageFile(e.target.files?.[0])}
          />
          <button
            type="button"
            className="amx-qr-btn-secondary"
            disabled={isScanningFile || isSubmitting}
            onClick={() => fileInputRef.current?.click()}
          >
            <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>
              upload_file
            </span>
            {isScanningFile ? 'Decoding Image...' : 'Upload QR Image'}
          </button>
        </div>

        {/* Mode 3: Paste / Manual Code */}
        <form className="amx-qr-manual-form" onSubmit={handleManualSubmit}>
          <label htmlFor="manual-asset-qr-input" style={{ fontSize: '13px', fontWeight: 600 }}>
            3. Manual QR Payload or Verification Token (auto-scans on paste)
          </label>
          <textarea
            id="manual-asset-qr-input"
            className="amx-qr-manual-textarea"
            placeholder="Paste scanned QR text or verification token (e.g., assetmx:AST-001:...)"
            value={manualQr}
            onChange={(e) => setManualQr(e.target.value)}
            onPaste={handleManualPaste}
          />
          <div className="amx-qr-modal-actions">
            {!standalone && (
              <button type="button" className="amx-qr-btn-secondary" onClick={onClose}>
                Close
              </button>
            )}
            <button
              type="submit"
              className="amx-qr-btn-primary"
              disabled={isSubmitting || isScanningFile}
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
            verificationState={verificationState}
            verificationNote={verificationNote}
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
    </>
  );

  if (standalone) {
    return (
      <div className="amx-qr-modal-standalone" role="region" aria-labelledby="asset-qr-scan-modal-title">
        {content}
      </div>
    );
  }

  return (
    <div className="amx-qr-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="amx-qr-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="asset-qr-scan-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        {content}
      </div>
    </div>
  );
};

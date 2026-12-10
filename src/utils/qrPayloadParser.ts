import type { AssetQrScanResponse } from '../api/assetApi';

export interface ParsedAssetQrPayload {
  hasEmbeddedFields: boolean;
  assetId: string;
  assignedPersonId: string;
  assetName: string;
  assignedPersonName: string;
  assignedDesignation: string;
  assignedPersonDisplay: string;
  assignedDepartment: string;
  assignedLocation: string;
  verificationToken: string;
}

function splitPersonAndDesignation(rawPerson: string): {
  name: string;
  designation: string;
  display: string;
} {
  const cleaned = rawPerson.trim();
  if (!cleaned) {
    return { name: 'Unassigned', designation: '', display: 'Unassigned' };
  }

  // Handle "Name — Designation" or "Name - Designation"
  const dashSplit = cleaned.split(/\s+[—-]\s+/);
  if (dashSplit.length >= 2) {
    const name = dashSplit[0].trim() || 'Unassigned';
    const designation = dashSplit.slice(1).join(' — ').trim();
    return {
      name,
      designation,
      display: designation ? `${name} (${designation})` : name,
    };
  }

  // Handle "Name (Designation)"
  const parenMatch = cleaned.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    const name = parenMatch[1].trim() || 'Unassigned';
    const designation = parenMatch[2].trim();
    return {
      name,
      designation,
      display: designation ? `${name} (${designation})` : name,
    };
  }

  return { name: cleaned, designation: '', display: cleaned };
}

export function parseAssetQrPayload(rawText: string): ParsedAssetQrPayload {
  const trimmed = (rawText || '').trim();
  const base: ParsedAssetQrPayload = {
    hasEmbeddedFields: false,
    assetId: '',
    assignedPersonId: 'Unassigned',
    assetName: '',
    assignedPersonName: 'Unassigned',
    assignedDesignation: '',
    assignedPersonDisplay: 'Unassigned',
    assignedDepartment: 'Unassigned',
    assignedLocation: '',
    verificationToken: '',
  };

  if (!trimmed) {
    return base;
  }

  // 1. JSON payload support
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        const assetId = String(parsed.asset_id ?? parsed.assetId ?? '').trim();
        const assetName = String(parsed.asset_name ?? parsed.name ?? '').trim();
        const personId = String(
          parsed.assigned_person_id ?? parsed.custodian_id ?? parsed.custodianId ?? 'Unassigned'
        ).trim();
        const personRaw = String(
          parsed.assigned_person_name ?? parsed.custodian ?? parsed.assigned_person ?? 'Unassigned'
        ).trim();
        const designationRaw = String(
          parsed.assigned_designation ?? parsed.custodian_designation ?? ''
        ).trim();
        const deptRaw = String(
          parsed.assigned_department ?? parsed.department ?? parsed.custodian_department ?? 'Unassigned'
        ).trim();
        const location = String(parsed.assigned_location ?? parsed.location ?? '').trim();
        const token = String(
          parsed.qr_code_value ?? parsed.verification_token ?? parsed.token ?? parsed.qr_code ?? ''
        ).trim();

        const person = designationRaw
          ? {
              name: personRaw || 'Unassigned',
              designation: designationRaw,
              display: `${personRaw || 'Unassigned'} (${designationRaw})`,
            }
          : splitPersonAndDesignation(personRaw);

        return {
          hasEmbeddedFields: Boolean(assetId || assetName || location),
          assetId,
          assignedPersonId: personId || 'Unassigned',
          assetName,
          assignedPersonName: person.name,
          assignedDesignation: person.designation,
          assignedPersonDisplay: person.display,
          assignedDepartment: deptRaw || 'Unassigned',
          assignedLocation: location,
          verificationToken: token,
        };
      }
    } catch {
      // Fall through to line-by-line / token parser
    }
  }

  // 2. Structured multi-line label format
  const fieldMap: Record<string, string> = {};
  for (const line of trimmed.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key) {
      fieldMap[key] = val;
    }
  }

  if (Object.keys(fieldMap).length > 0 && (fieldMap['asset id'] || fieldMap['asset name'])) {
    const person = splitPersonAndDesignation(fieldMap['assigned person'] || 'Unassigned');
    return {
      hasEmbeddedFields: true,
      assetId: fieldMap['asset id'] || '',
      assignedPersonId: fieldMap['assigned person id'] || 'Unassigned',
      assetName: fieldMap['asset name'] || '',
      assignedPersonName: person.name,
      assignedDesignation: person.designation,
      assignedPersonDisplay: person.display,
      assignedDepartment: fieldMap['assigned department'] || 'Unassigned',
      assignedLocation: fieldMap['assigned location'] || '',
      verificationToken: fieldMap['verification token'] || '',
    };
  }

  // 3. Raw verification token or bare asset ID
  const tokenMatch = trimmed.match(/^assetmx:([^:\s]+)(?::([^:\s]+))?$/i);
  if (tokenMatch) {
    return {
      ...base,
      assetId: tokenMatch[1],
      verificationToken: trimmed,
    };
  }

  return {
    ...base,
    verificationToken: trimmed,
  };
}

export function buildLocalPreviewFromQr(rawText: string): AssetQrScanResponse | null {
  const parsed = parseAssetQrPayload(rawText);
  if (!parsed.hasEmbeddedFields || !parsed.assetId) {
    return null;
  }

  return {
    valid: true,
    stale_label: false,
    message: 'Parsed from embedded QR payload. Verifying with live registry...',
    asset_id: parsed.assetId,
    assigned_person_id: parsed.assignedPersonId || 'Unassigned',
    asset_name: parsed.assetName || parsed.assetId,
    assigned_person_name: parsed.assignedPersonName || 'Unassigned',
    assigned_designation: parsed.assignedDesignation,
    assigned_person_display: parsed.assignedPersonDisplay || 'Unassigned',
    assigned_location: parsed.assignedLocation || 'Unassigned',
    department: parsed.assignedDepartment || 'Unassigned',
    assigned_department: parsed.assignedDepartment || 'Unassigned',
    category: null,
    status: 'Embedded Label',
    qr_code_value: parsed.verificationToken || rawText.trim(),
  };
}

export function looksLikeAutoScanPayload(rawText: string): boolean {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return false;
  if (/asset id\s*:/i.test(trimmed) && (/assigned location\s*:/i.test(trimmed) || /verification token\s*:/i.test(trimmed))) {
    return true;
  }
  return /^assetmx:(?!pass:)[A-Za-z0-9-]+(?::[A-Za-z0-9-]+)?$/i.test(trimmed);
}

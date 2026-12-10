import base64
import csv
import decimal
import io
import json
import re
import uuid
from datetime import date as dt_date, datetime, time, timezone
from typing import Any

import openpyxl
import qrcode
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin, require_admin_or_superadmin, require_authenticated_user
from app.models import (
    Asset,
    AssetMovement,
    AssetMovementStatus,
    AssetStatus,
    AssetValuation,
    AuditLog,
    Maintenance,
    MaintenanceStatus,
    MaintenanceType,
    User,
    UserRole,
)
from app.schemas import (
    AssetBulkUploadResponse,
    AssetBulkUploadRowError,
    AssetCreate,
    AssetListResponse,
    AssetMovementOut,
    AssetOut,
    AssetQrScanRequest,
    AssetQrScanResponse,
    AssetReassignCustodianRequest,
    AssetTransferOut,
    AssetTransferRequest,
    AssetUpdate,
    AssetValuationCreate,
    AssetValuationOut,
    AssetValuationResponse,
    AssetValuationSummary,
    AuditLogOut,
    CustodianDirectoryEntry,
    MaintenanceHistoryOut,
    MaintenanceOut,
    MaintenanceCreate,
)

router = APIRouter(prefix="/api/assets", tags=["assets"])


def _asset_id(db: Session) -> str:
    while True:
        candidate = f"AST-{uuid.uuid4().hex[:12].upper()}"
        if db.scalar(select(Asset.id).where(Asset.asset_id == candidate)) is None:
            return candidate


def _qr_data_url(value: str) -> str:
    image = qrcode.make(value)
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _build_asset_qr_text(asset: Asset) -> str:
    person_id = (asset.custodian_id or "").strip() or "Unassigned"
    person_name = (asset.custodian or "").strip() or "Unassigned"
    designation = (asset.custodian_designation or "").strip()
    department = (asset.custodian_department or "").strip() or "Unassigned"
    person_line = f"{person_name} — {designation}" if designation else person_name
    return (
        f"Asset ID: {asset.asset_id}\n"
        f"Assigned Person ID: {person_id}\n"
        f"Asset Name: {asset.name}\n"
        f"Assigned Person: {person_line}\n"
        f"Assigned Department: {department}\n"
        f"Assigned Location: {asset.location}\n"
        f"Verification Token: {asset.qr_code_value}"
    )


def ensure_full_asset_qr(asset: Asset, *, force_regenerate: bool = False) -> bool:
    """Ensure an asset has a 3-part verification token and full 6-field PNG QR image."""
    changed = False
    raw_token = (asset.qr_code_value or "").strip()
    if not raw_token or len(raw_token.split(":")) < 3:
        asset.qr_code_value = f"assetmx:{asset.asset_id}:{uuid.uuid4().hex}"
        changed = True

    expected_png = _qr_data_url(_build_asset_qr_text(asset))
    if force_regenerate or not (asset.qr_code_data_url or "").strip() or asset.qr_code_data_url != expected_png:
        asset.qr_code_data_url = expected_png
        changed = True

    return changed


def extract_verification_token(raw_qr: str | None) -> str:
    """Extract raw verification token from raw URN, JSON payload, or multi-line QR sticker text."""
    text = (raw_qr or "").strip()
    if not text:
        return ""
    if text.startswith("{"):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                for key in ("qr_code_value", "verification_token", "token", "qr_code"):
                    val = parsed.get(key)
                    if isinstance(val, str) and val.strip():
                        return val.strip()
        except Exception:
            pass
    for line in text.splitlines():
        stripped = line.strip()
        lower = stripped.lower()
        if lower.startswith("verification token:"):
            token = stripped.split(":", 1)[1].strip()
            if token:
                return token
    return text


def _parse_embedded_qr_fields(raw_qr: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for line in (raw_qr or "").splitlines():
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        key = k.strip().lower()
        val = v.strip()
        if key in {
            "asset id",
            "assigned person id",
            "asset name",
            "assigned person",
            "assigned department",
            "assigned location",
        }:
            fields[key] = val
    return fields


def _resolve_custodian_details(
    db: Session,
    *,
    custodian: str | None,
    custodian_id: str | None,
    custodian_designation: str | None,
    custodian_department: str | None = None,
) -> tuple[str, str | None, str | None, str | None]:
    c_name = custodian.strip() if custodian and custodian.strip() else ""
    c_id = custodian_id.strip() if custodian_id and custodian_id.strip() else None
    c_desig = custodian_designation.strip() if custodian_designation and custodian_designation.strip() else None
    c_dept = custodian_department.strip() if custodian_department and custodian_department.strip() else None

    matched_user: User | None = None
    if c_id:
        matched_user = db.scalar(select(User).where(func.lower(User.employee_id) == c_id.lower()))
    if matched_user is None and c_name:
        matched_user = db.scalar(
            select(User).where(
                or_(
                    func.lower(User.full_name) == c_name.lower(),
                    func.lower(User.employee_id) == c_name.lower(),
                )
            )
        )
        if matched_user is None:
            m = re.search(r"\(([A-Za-z0-9_-]+)\)", c_name)
            if m:
                matched_user = db.scalar(
                    select(User).where(func.lower(User.employee_id) == m.group(1).lower())
                )

    if matched_user is not None:
        if not c_name or c_name.lower() == "unassigned":
            c_name = matched_user.full_name
        if not c_id:
            c_id = matched_user.employee_id
        if not c_desig and getattr(matched_user, "designation", None):
            c_desig = matched_user.designation
        if not c_dept and getattr(matched_user, "department", None):
            c_dept = matched_user.department

    return c_name or "Unassigned", c_id, c_desig, c_dept


def _to_datetime(value):
    return datetime.combine(value, time.min) if value is not None else None


def _to_response(asset: Asset) -> AssetOut:
    return _to_response_with_history(asset, [], [], [])


def _movement_response(movement: AssetMovement) -> AssetMovementOut:
    return AssetMovementOut(
        movement_id=movement.movement_id,
        from_location=movement.from_location,
        to_location=movement.to_location,
        from_custodian=movement.from_custodian,
        to_custodian=movement.to_custodian,
        reason=movement.reason,
        status=movement.status.value,
        initiated_by_user_id=movement.initiated_by_user_id,
        initiated_at=movement.initiated_at,
        completed_at=movement.completed_at,
    )


def _maintenance_response(record: Maintenance, asset: Asset, user: User | None) -> MaintenanceOut:
    return MaintenanceOut(
        maintenance_id=record.maintenance_id,
        asset_id=asset.asset_id,
        service_date=record.service_date.date(),
        next_service_date=record.next_service_date.date() if record.next_service_date else None,
        maintenance_type=record.maintenance_type.value,
        service_vendor=record.service_vendor,
        technician=record.technician,
        maintenance_cost=record.maintenance_cost,
        status=record.status.value,
        service_notes=record.service_notes,
        created_at=record.created_at,
        created_by=user.full_name if user is not None else str(record.created_by_user_id),
        asset_status=asset.status.value,
    )


def _maintenance_history_response(record: Maintenance) -> MaintenanceHistoryOut:
    amount = f"{record.maintenance_cost:,.2f}".rstrip("0").rstrip(".")
    return MaintenanceHistoryOut(
        id=record.maintenance_id,
        date=record.service_date.strftime("%d %b %Y"),
        serviceEvent=record.maintenance_type.value,
        vendor=record.service_vendor,
        cost=f"₹{amount}",
        status=record.status.value,
    )


def _normalize_asset_category_key(cat: str | None) -> str:
    if not cat:
        return "compute"
    c = cat.lower()
    if any(k in c for k in ["compute", "laptop", "workstation", "macbook", "pc"]):
        return "compute"
    if any(k in c for k in ["display", "monitor", "screen"]):
        return "displays"
    if any(k in c for k in ["peripheral", "audio", "headset", "keyboard", "mouse"]):
        return "peripherals"
    if any(k in c for k in ["mobile", "tablet", "ipad", "security", "phone", "key"]):
        return "mobile"
    return "compute"


def _asset_icon(category: str | None, name: str | None = None) -> str:
    text = f"{category or ''} {name or ''}".lower()
    if any(k in text for k in ["laptop", "compute", "macbook", "workstation"]):
        return "laptop_mac"
    if any(k in text for k in ["display", "monitor", "screen"]):
        return "monitor"
    if any(k in text for k in ["keyboard"]):
        return "keyboard"
    if any(k in text for k in ["mouse"]):
        return "mouse"
    if any(k in text for k in ["headset", "audio"]):
        return "headphones"
    if any(k in text for k in ["tablet", "mobile", "ipad", "phone"]):
        return "tablet_mac"
    return "devices"


def _to_response_with_history(
    asset: Asset,
    movements: list[AssetMovement],
    audits: list[AuditLog],
    maintenance: list[Maintenance],
) -> AssetOut:
    assigned_date_str = None
    if asset.allocation_date:
        assigned_date_str = asset.allocation_date.strftime("%d %b %Y")
    elif asset.purchase_date:
        assigned_date_str = asset.purchase_date.strftime("%d %b %Y")

    cat_key = _normalize_asset_category_key(asset.category)
    icon_name = _asset_icon(asset.category, asset.name)

    return AssetOut(
        asset_id=asset.asset_id,
        id=asset.asset_id,
        name=asset.name,
        status=asset.status.value,
        category=asset.category,
        specification=asset.specification,
        serial_number=asset.serial_number,
        serialNumber=asset.serial_number,
        location=asset.location,
        custodian=asset.custodian,
        custodianName=asset.custodian,
        custodian_id=asset.custodian_id,
        custodianId=asset.custodian_id,
        custodian_designation=asset.custodian_designation,
        custodianDesignation=asset.custodian_designation,
        custodian_department=asset.custodian_department,
        custodianDepartment=asset.custodian_department,
        purchase_date=asset.purchase_date.date(),
        vendor_name=asset.vendor_name,
        total_cost=asset.total_cost,
        totalCost=asset.total_cost,
        warranty_period=asset.warranty_period,
        warrantyPeriod=asset.warranty_period,
        invoice_reference=asset.invoice_reference,
        depreciation=asset.depreciation,
        allocation_date=asset.allocation_date.date() if asset.allocation_date else None,
        assignedDate=assigned_date_str,
        documents=asset.documents,
        qr_code_value=asset.qr_code_value,
        qr_code_data_url=asset.qr_code_data_url or _qr_data_url(_build_asset_qr_text(asset)),
        qr_payload_text=_build_asset_qr_text(asset),
        icon=icon_name,
        category_key=cat_key,
        categoryKey=cat_key,
        movement_history=[_movement_response(movement) for movement in movements],
        maintenance_history=[_maintenance_history_response(record) for record in maintenance],
        audit_history=[AuditLogOut(
            id=audit.id,
            action=audit.action,
            asset_identifier=audit.asset_identifier,
            actor_user_id=audit.actor_user_id,
            occurred_at=audit.occurred_at,
            before_state=audit.before_state,
            after_state=audit.after_state,
            movement_id=audit.movement_id,
            metadata=audit.metadata_json,
        ) for audit in audits],
    )


def _asset_history(db: Session, asset: Asset) -> tuple[list[AssetMovement], list[AuditLog], list[Maintenance]]:
    movements = db.scalars(
        select(AssetMovement)
        .where(AssetMovement.asset_id == asset.id)
        .order_by(AssetMovement.initiated_at.asc(), AssetMovement.id.asc())
    ).all()
    audits = db.scalars(
        select(AuditLog)
        .where(AuditLog.asset_id == asset.id)
        .order_by(AuditLog.occurred_at.asc(), AuditLog.id.asc())
    ).all()
    maintenance = db.scalars(
        select(Maintenance)
        .where(Maintenance.asset_id == asset.id)
        .order_by(Maintenance.service_date.desc(), Maintenance.id.desc())
    ).all()
    return movements, audits, maintenance


def _is_custodian_match(custodian: str | None, user: User, custodian_id: str | None = None) -> bool:
    emp_id = (user.employee_id or "").strip().lower()
    if custodian_id and emp_id and custodian_id.strip().lower() == emp_id:
        return True
    if not custodian:
        return False
    c_raw = custodian.strip()
    c_lower = c_raw.lower()
    if not c_lower or c_lower in {"unassigned", "none", "n/a", "-", "null"}:
        return False

    name = (user.full_name or "").strip().lower()

    if name:
        if name == c_lower:
            return True
        pattern = rf"(^|[^\w]){re.escape(name)}([^\w]|$)"
        if re.search(pattern, c_lower):
            return True

    if emp_id:
        if emp_id == c_lower:
            return True
        pattern = rf"(^|[^\w]){re.escape(emp_id)}([^\w]|$)"
        if re.search(pattern, c_lower):
            return True

    return False


def _check_asset_access(asset: Asset, user: User) -> None:
    if user.role in (UserRole.admin, UserRole.superadmin):
        return
    if _is_custodian_match(asset.custodian, user, asset.custodian_id):
        return
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Access denied: asset is not assigned to current user",
    )


@router.get("", response_model=AssetListResponse)
def list_assets(
    location: str | None = Query(default=None),
    custodian: str | None = Query(default=None),
    category: str | None = Query(default=None),
    search: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetListResponse:
    query = select(Asset)
    if location and location.strip():
        query = query.where(Asset.location == location.strip())
    if custodian and custodian.strip():
        query = query.where(Asset.custodian == custodian.strip())
    if category and category.strip():
        query = query.where(Asset.category == category.strip())
    if status_filter and status_filter.strip() and status_filter.strip().lower() != "all":
        st = status_filter.strip().lower()
        matched_status = None
        for s in AssetStatus:
            if s.value.lower() == st:
                matched_status = s
                break
        if matched_status:
            query = query.where(Asset.status == matched_status)
        else:
            query = query.where(Asset.status == status_filter.strip())
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.where(or_(
            Asset.asset_id.ilike(pattern),
            Asset.name.ilike(pattern),
            Asset.category.ilike(pattern),
            Asset.location.ilike(pattern),
            Asset.custodian.ilike(pattern),
            Asset.status.ilike(pattern),
        ))

    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    items = db.scalars(
        query.order_by(Asset.created_at.desc()).offset((page - 1) * page_size).limit(page_size)
    ).all()
    total_pages = (total + page_size - 1) // page_size
    return AssetListResponse(
        items=[_to_response(asset) for asset in items],
        page=page,
        page_size=page_size,
        total=total,
        total_pages=total_pages,
    )


@router.get("/my", response_model=AssetListResponse)
def list_my_assets(
    category: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> AssetListResponse:
    name = (current_user.full_name or "").strip()
    emp_id = (current_user.employee_id or "").strip()

    or_conds = []
    if name:
        or_conds.append(func.trim(func.lower(Asset.custodian)) == name.lower())
        or_conds.append(Asset.custodian.ilike(f"%{name}%"))
    if emp_id:
        or_conds.append(func.trim(func.lower(Asset.custodian)) == emp_id.lower())
        or_conds.append(Asset.custodian.ilike(f"%{emp_id}%"))
        or_conds.append(func.trim(func.lower(Asset.custodian_id)) == emp_id.lower())

    if not or_conds:
        return AssetListResponse(items=[], page=page, page_size=page_size, total=0, total_pages=0)

    query = select(Asset).where(
        or_(Asset.custodian.isnot(None), Asset.custodian_id.isnot(None)),
        or_(*or_conds),
    )

    if category and category.lower() != "all":
        cat_lower = category.strip().lower()
        if cat_lower == "compute":
            query = query.where(or_(
                Asset.category.ilike("%compute%"),
                Asset.category.ilike("%laptop%"),
                Asset.category.ilike("%workstation%"),
            ))
        elif cat_lower == "displays":
            query = query.where(or_(
                Asset.category.ilike("%display%"),
                Asset.category.ilike("%monitor%"),
            ))
        elif cat_lower == "peripherals":
            query = query.where(or_(
                Asset.category.ilike("%peripheral%"),
                Asset.category.ilike("%audio%"),
                Asset.category.ilike("%headset%"),
                Asset.category.ilike("%keyboard%"),
            ))
        elif cat_lower == "mobile":
            query = query.where(or_(
                Asset.category.ilike("%mobile%"),
                Asset.category.ilike("%security%"),
                Asset.category.ilike("%tablet%"),
                Asset.category.ilike("%key%"),
            ))
        else:
            query = query.where(Asset.category.ilike(f"%{category.strip()}%"))

    if status_filter and status_filter.lower() != "all":
        st = status_filter.strip().lower()
        if "active" in st:
            query = query.where(Asset.status == AssetStatus.active)
        elif "maint" in st:
            query = query.where(Asset.status == AssetStatus.in_maintenance)
        elif "transit" in st:
            query = query.where(Asset.status == AssetStatus.in_transit)
        elif "dispos" in st:
            query = query.where(Asset.status == AssetStatus.disposed)
        else:
            query = query.where(Asset.status.ilike(f"%{status_filter.strip()}%"))

    if search:
        pattern = f"%{search.strip()}%"
        query = query.where(or_(
            Asset.asset_id.ilike(pattern),
            Asset.name.ilike(pattern),
            Asset.specification.ilike(pattern),
            Asset.category.ilike(pattern),
            Asset.location.ilike(pattern),
            Asset.serial_number.ilike(pattern),
        ))

    all_candidates = db.scalars(query.order_by(Asset.created_at.desc(), Asset.id.desc())).all()
    seen_ids = set()
    filtered_items = []
    for asset in all_candidates:
        if asset.id not in seen_ids and _is_custodian_match(asset.custodian, current_user, asset.custodian_id):
            seen_ids.add(asset.id)
            filtered_items.append(asset)

    total = len(filtered_items)
    total_pages = (total + page_size - 1) // page_size if total > 0 else 0
    paged_items = filtered_items[(page - 1) * page_size : page * page_size]

    results = []
    for asset in paged_items:
        movements = db.scalars(
            select(AssetMovement)
            .where(AssetMovement.asset_id == asset.id)
            .order_by(AssetMovement.initiated_at.asc(), AssetMovement.id.asc())
        ).all()
        results.append(_to_response_with_history(asset, movements, [], []))

    return AssetListResponse(
        items=results,
        page=page,
        page_size=page_size,
        total=total,
        total_pages=total_pages,
    )


@router.post("/scan-qr", response_model=AssetQrScanResponse)
def scan_asset_qr(
    body: AssetQrScanRequest,
    _current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> AssetQrScanResponse:
    raw_qr = body.qr_code.strip()
    token = extract_verification_token(raw_qr)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="QR verification failed: empty QR payload",
        )

    asset = db.scalar(select(Asset).where(Asset.qr_code_value == token))
    if asset is None:
        if token.startswith("assetmx:"):
            parts = token.split(":")
            candidate_id = parts[1].strip() if len(parts) >= 2 else ""
            if len(parts) >= 3:
                existing_by_id = db.scalar(select(Asset).where(Asset.asset_id == candidate_id)) if candidate_id else None
                if existing_by_id is not None:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="QR verification failed: invalid or forged verification token",
                    )
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Asset not found for scanned QR code",
                )
            if len(parts) == 2 and candidate_id:
                asset = db.scalar(select(Asset).where(Asset.asset_id == candidate_id))
        else:
            asset = db.scalar(select(Asset).where(Asset.asset_id == token))

    if asset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Asset not found for scanned QR code",
        )

    person_id = (asset.custodian_id or "").strip() or "Unassigned"
    person_name = (asset.custodian or "").strip() or "Unassigned"
    designation = (asset.custodian_designation or "").strip()
    person_display = f"{person_name} ({designation})" if designation else person_name

    # Resolve department from stored asset record first, then custodian's User record if linked
    department: str | None = (asset.custodian_department or "").strip() or None
    if department is None and asset.custodian_id:
        u = db.scalar(select(User).where(func.lower(User.employee_id) == asset.custodian_id.lower()))
        if u is not None:
            department = u.department
    if department is None and asset.custodian:
        u = db.scalar(select(User).where(func.lower(User.full_name) == asset.custodian.lower()))
        if u is not None:
            department = u.department

    embedded = _parse_embedded_qr_fields(raw_qr)
    stale_label = False
    if embedded:
        if "asset id" in embedded and embedded["asset id"] != asset.asset_id:
            stale_label = True
        if "assigned person id" in embedded and embedded["assigned person id"] != person_id:
            stale_label = True
        if "asset name" in embedded and embedded["asset name"] != asset.name:
            stale_label = True
        if "assigned location" in embedded and embedded["assigned location"] != asset.location:
            stale_label = True
        if "assigned department" in embedded and embedded["assigned department"] != (department or "Unassigned"):
            stale_label = True
        if "assigned person" in embedded:
            expected_person_line = f"{person_name} — {designation}" if designation else person_name
            if embedded["assigned person"] not in {expected_person_line, person_name, person_display}:
                stale_label = True

    return AssetQrScanResponse(
        valid=True,
        stale_label=stale_label,
        message=(
            "QR verified; printed label differs from current live assignment."
            if stale_label
            else "Asset QR verified against live registry."
        ),
        asset_id=asset.asset_id,
        assigned_person_id=person_id,
        asset_name=asset.name,
        assigned_person_name=person_name,
        assigned_designation=designation,
        assigned_person_display=person_display,
        assigned_location=asset.location,
        department=department,
        assigned_department=department or "Unassigned",
        category=asset.category,
        status=asset.status.value,
        qr_code_value=asset.qr_code_value,
    )


@router.get("/custodian-directory", response_model=list[CustodianDirectoryEntry])
def list_custodian_directory(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[CustodianDirectoryEntry]:
    users = db.scalars(
        select(User).where(User.is_active.is_(True)).order_by(User.full_name.asc())
    ).all()
    return [
        CustodianDirectoryEntry(
            id=u.id,
            full_name=u.full_name,
            employee_id=u.employee_id,
            designation=u.designation,
            department=u.department,
            role=u.role.value,
        )
        for u in users
    ]


@router.get("/{asset_id}", response_model=AssetOut)
def get_asset(
    asset_id: str,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> AssetOut:
    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id))
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    _check_asset_access(asset, current_user)
    if ensure_full_asset_qr(asset):
        db.commit()
        db.refresh(asset)
    movements, audits, maintenance = _asset_history(db, asset)
    return _to_response_with_history(asset, movements, audits, maintenance)


@router.post("/{asset_id}/refresh-qr", response_model=AssetOut)
def refresh_asset_qr(
    asset_id: str,
    actor: User = Depends(require_admin_or_superadmin),
    db: Session = Depends(get_db),
) -> AssetOut:
    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    resolved_custodian, resolved_id, resolved_desig, resolved_dept = _resolve_custodian_details(
        db,
        custodian=asset.custodian,
        custodian_id=asset.custodian_id,
        custodian_designation=asset.custodian_designation,
        custodian_department=asset.custodian_department,
    )
    asset.custodian = resolved_custodian
    asset.custodian_id = resolved_id
    asset.custodian_designation = resolved_desig
    asset.custodian_department = resolved_dept

    ensure_full_asset_qr(asset, force_regenerate=True)
    db.add(
        AuditLog(
            action="QR label refreshed",
            asset_identifier=asset.asset_id,
            actor_user_id=actor.id,
            before_state=None,
            after_state={
                "qr_code_value": asset.qr_code_value,
                "qr_payload_text": _build_asset_qr_text(asset),
            },
            metadata_json={"triggered_by_role": actor.role.value},
        )
    )
    db.commit()
    db.refresh(asset)
    movements, audits, maintenance = _asset_history(db, asset)
    return _to_response_with_history(asset, movements, audits, maintenance)


@router.post("", response_model=AssetOut, status_code=status.HTTP_201_CREATED)
def create_asset(body: AssetCreate, _admin: User = Depends(require_admin), db: Session = Depends(get_db)) -> AssetOut:
    asset_id = _asset_id(db)
    qr_value = f"assetmx:{asset_id}:{uuid.uuid4().hex}"
    resolved_custodian, resolved_custodian_id, resolved_designation, resolved_department = _resolve_custodian_details(
        db,
        custodian=body.custodian,
        custodian_id=body.custodian_id,
        custodian_designation=body.custodian_designation,
        custodian_department=body.custodian_department,
    )
    asset = Asset(
        asset_id=asset_id,
        name=body.name.strip(),
        category=body.category.strip(),
        specification=body.specification.strip() if body.specification else None,
        serial_number=body.serial_number.strip() if body.serial_number else None,
        location=body.location.strip(),
        custodian=resolved_custodian,
        custodian_id=resolved_custodian_id,
        custodian_designation=resolved_designation,
        custodian_department=resolved_department,
        purchase_date=_to_datetime(body.purchase_date),
        vendor_name=body.vendor_name.strip(),
        total_cost=body.total_cost.strip(),
        warranty_period=body.warranty_period.strip(),
        invoice_reference=body.invoice_reference.strip() if body.invoice_reference else None,
        depreciation=body.depreciation.strip() if body.depreciation else None,
        allocation_date=_to_datetime(body.allocation_date),
        documents=body.documents,
        qr_code_value=qr_value,
        qr_code_data_url="",
    )
    asset.qr_code_data_url = _qr_data_url(_build_asset_qr_text(asset))
    db.add(asset)
    db.commit()
    db.refresh(asset)
    return _to_response(asset)


@router.post("/bulk", response_model=AssetBulkUploadResponse, status_code=status.HTTP_201_CREATED)
async def bulk_upload_assets(
    file: UploadFile = File(...),
    _admin: User = Depends(require_admin_or_superadmin),
    db: Session = Depends(get_db),
) -> AssetBulkUploadResponse:
    if not file.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No file provided")

    contents = await file.read()
    if not contents:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file uploaded")

    filename = file.filename.lower()
    raw_rows: list[dict[str, Any]] = []

    if filename.endswith(".xlsx") or filename.endswith(".xls"):
        try:
            wb = openpyxl.load_workbook(io.BytesIO(contents), data_only=True)
            sheet = wb.active
            rows_iter = sheet.iter_rows(values_only=True)
            header_row = next(rows_iter, None)
            if not header_row:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Excel sheet has no header row")
            headers = [str(c).strip().lower().replace(" ", "_") if c is not None else f"col_{idx}" for idx, c in enumerate(header_row)]
            for r_idx, r_values in enumerate(rows_iter, start=2):
                if not any(v is not None and str(v).strip() for v in r_values):
                    continue
                row_dict = {headers[c_idx]: r_values[c_idx] for c_idx in range(min(len(headers), len(r_values)))}
                row_dict["_row_number"] = r_idx
                raw_rows.append(row_dict)
        except Exception as exc:
            if isinstance(exc, HTTPException):
                raise exc
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Failed to parse Excel file: {str(exc)}") from exc
    elif filename.endswith(".csv"):
        try:
            text_stream = io.StringIO(contents.decode("utf-8", errors="replace"))
            reader = csv.DictReader(text_stream)
            for r_idx, r_dict in enumerate(reader, start=2):
                normalized = {k.strip().lower().replace(" ", "_"): v for k, v in r_dict.items() if k}
                normalized["_row_number"] = r_idx
                raw_rows.append(normalized)
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Failed to parse CSV file: {str(exc)}") from exc
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported file format. Please upload .xlsx or .csv")

    if not raw_rows:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No data rows found in uploaded file")

    created_assets: list[Asset] = []
    errors: list[AssetBulkUploadRowError] = []

    def _get_val(row: dict[str, Any], *keys: str) -> str | None:
        for k in keys:
            normalized_k = k.lower().replace(" ", "_")
            if normalized_k in row and row[normalized_k] is not None:
                val = str(row[normalized_k]).strip()
                if val:
                    return val
        return None

    for row in raw_rows:
        r_num = row.get("_row_number", 0)
        name = _get_val(row, "name", "asset_name", "item_name", "title")
        category = _get_val(row, "category", "asset_category", "type")
        location = _get_val(row, "location", "site", "office", "facility")
        custodian = _get_val(row, "custodian", "assigned_to", "owner", "user")

        if not name:
            errors.append(AssetBulkUploadRowError(row=r_num, error="Missing required field: Asset Name"))
            continue
        if not category:
            errors.append(AssetBulkUploadRowError(row=r_num, error="Missing required field: Category"))
            continue
        if not location:
            errors.append(AssetBulkUploadRowError(row=r_num, error="Missing required field: Location"))
            continue
        if not custodian:
            errors.append(AssetBulkUploadRowError(row=r_num, error="Missing required field: Custodian"))
            continue

        specification = _get_val(row, "specification", "spec", "specs", "subcategory", "description")
        serial_number = _get_val(row, "serial_number", "serial_no", "serial", "sn")
        raw_custodian_id = _get_val(row, "custodian_id", "assigned_person_id", "person_id", "employee_id")
        raw_designation = _get_val(row, "custodian_designation", "designation", "assigned_designation", "role")
        raw_department = _get_val(row, "custodian_department", "department", "assigned_department")
        resolved_custodian, resolved_custodian_id, resolved_designation, resolved_department = _resolve_custodian_details(
            db,
            custodian=custodian,
            custodian_id=raw_custodian_id,
            custodian_designation=raw_designation,
            custodian_department=raw_department,
        )
        vendor_name = _get_val(row, "vendor_name", "vendor", "supplier") or "Direct Vendor"
        total_cost = _get_val(row, "total_cost", "cost", "price", "amount") or "0.00"
        warranty_period = _get_val(row, "warranty_period", "warranty", "warranty_end") or "12 Months"
        invoice_reference = _get_val(row, "invoice_reference", "invoice_no", "invoice", "po_number", "po")
        depreciation = _get_val(row, "depreciation", "depreciation_method", "rate")

        raw_pdate = row.get("purchase_date") or row.get("purchased_on") or row.get("date")
        parsed_pdate = None
        if isinstance(raw_pdate, datetime):
            parsed_pdate = raw_pdate
        elif isinstance(raw_pdate, dt_date):
            parsed_pdate = datetime.combine(raw_pdate, time.min)
        elif raw_pdate:
            try:
                parsed_pdate = datetime.strptime(str(raw_pdate).strip()[:10], "%Y-%m-%d")
            except ValueError:
                try:
                    parsed_pdate = datetime.strptime(str(raw_pdate).strip()[:10], "%d-%m-%Y")
                except ValueError:
                    parsed_pdate = datetime.now()
        else:
            parsed_pdate = datetime.now()

        asset_id = _asset_id(db)
        qr_value = f"assetmx:{asset_id}:{uuid.uuid4().hex}"

        new_asset = Asset(
            asset_id=asset_id,
            name=name,
            category=category,
            specification=specification,
            serial_number=serial_number,
            location=location,
            custodian=resolved_custodian,
            custodian_id=resolved_custodian_id,
            custodian_designation=resolved_designation,
            custodian_department=resolved_department,
            purchase_date=parsed_pdate,
            vendor_name=vendor_name,
            total_cost=total_cost,
            warranty_period=warranty_period,
            invoice_reference=invoice_reference,
            depreciation=depreciation,
            allocation_date=parsed_pdate,
            status=AssetStatus.active,
            qr_code_value=qr_value,
            qr_code_data_url="",
        )
        new_asset.qr_code_data_url = _qr_data_url(_build_asset_qr_text(new_asset))
        db.add(new_asset)
        created_assets.append(new_asset)

    if created_assets:
        db.commit()
        for a in created_assets:
            db.refresh(a)
        audit = AuditLog(
            action="asset.bulk_upload",
            asset_identifier=created_assets[0].asset_id if created_assets else "BULK-UPLOAD",
            actor_user_id=_admin.id,
            metadata_json=f'{{"total": {len(raw_rows)}, "created": {len(created_assets)}, "errors": {len(errors)}}}',
        )
        db.add(audit)
        db.commit()

    return AssetBulkUploadResponse(
        total_rows=len(raw_rows),
        successful_count=len(created_assets),
        failed_count=len(errors),
        created_assets=[_to_response(a) for a in created_assets],
        errors=errors,
    )


@router.put("/{asset_id}", response_model=AssetOut)
def update_asset(
    asset_id: str,
    body: AssetUpdate,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetOut:
    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id))
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    updates = body.model_dump(exclude_unset=True)
    qr_fields = {
        "name",
        "location",
        "custodian",
        "custodian_id",
        "custodian_designation",
        "custodian_department",
    }
    refresh_qr = any(field in updates for field in qr_fields)

    for field, value in updates.items():
        if field in {"purchase_date", "allocation_date"}:
            value = _to_datetime(value)
        elif field == "status":
            value = AssetStatus(value)
        elif isinstance(value, str):
            value = value.strip()
            if field in {"custodian_id", "custodian_designation", "custodian_department"} and not value:
                value = None
        setattr(asset, field, value)

    if any(
        field in updates
        for field in {"custodian", "custodian_id", "custodian_designation", "custodian_department"}
    ):
        resolved_custodian, resolved_id, resolved_desig, resolved_dept = _resolve_custodian_details(
            db,
            custodian=asset.custodian,
            custodian_id=asset.custodian_id,
            custodian_designation=asset.custodian_designation,
            custodian_department=asset.custodian_department,
        )
        asset.custodian = resolved_custodian
        asset.custodian_id = resolved_id
        asset.custodian_designation = resolved_desig
        asset.custodian_department = resolved_dept

    if refresh_qr:
        asset.qr_code_data_url = _qr_data_url(_build_asset_qr_text(asset))

    db.commit()
    db.refresh(asset)
    movements, audits, maintenance = _asset_history(db, asset)
    return _to_response_with_history(asset, movements, audits, maintenance)


@router.post("/{asset_id}/reassign-custodian", response_model=AssetOut)
def reassign_custodian(
    asset_id: str,
    body: AssetReassignCustodianRequest,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetOut:
    custodian_input = body.custodian.strip()
    if not custodian_input:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="New custodian name is required",
        )

    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    if asset.status == AssetStatus.disposed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Disposed assets cannot have their custodian reassigned",
        )
    if asset.status == AssetStatus.in_transit:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Assets currently in transit cannot be reassigned directly; complete the transfer first",
        )

    before_state = {
        "custodian": asset.custodian,
        "custodian_id": asset.custodian_id,
        "custodian_designation": asset.custodian_designation,
        "custodian_department": asset.custodian_department,
        "location": asset.location,
    }

    resolved_custodian, resolved_id, resolved_desig, resolved_dept = _resolve_custodian_details(
        db,
        custodian=custodian_input,
        custodian_id=body.custodian_id,
        custodian_designation=body.custodian_designation,
        custodian_department=body.custodian_department,
    )
    new_location = body.location.strip() if body.location and body.location.strip() else asset.location

    asset.custodian = resolved_custodian
    asset.custodian_id = resolved_id
    asset.custodian_designation = resolved_desig
    asset.custodian_department = resolved_dept
    asset.location = new_location
    asset.allocation_date = datetime.now(timezone.utc)
    asset.qr_code_data_url = _qr_data_url(_build_asset_qr_text(asset))

    after_state = {
        "custodian": asset.custodian,
        "custodian_id": asset.custodian_id,
        "custodian_designation": asset.custodian_designation,
        "custodian_department": asset.custodian_department,
        "location": asset.location,
    }
    reason_text = body.reason.strip() if body.reason and body.reason.strip() else None

    audit = AuditLog(
        action="Custodian reassigned",
        asset_id=asset.id,
        asset_identifier=asset.asset_id,
        actor_user_id=admin.id,
        before_state=before_state,
        after_state=after_state,
        metadata_json={
            "reason": reason_text,
            "reassigned_by": admin.full_name,
        },
    )
    db.add(audit)
    db.commit()
    db.refresh(asset)
    movements, audits, maintenance = _asset_history(db, asset)
    return _to_response_with_history(asset, movements, audits, maintenance)


@router.post("/{asset_id}/transfer", response_model=AssetTransferOut, status_code=status.HTTP_201_CREATED)
def initiate_transfer(
    asset_id: str,
    body: AssetTransferRequest,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetTransferOut:
    destination = body.destination_location.strip()
    new_custodian = body.new_custodian.strip()
    if not destination:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Destination location is required")
    if not new_custodian:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="New custodian is required")

    qr_str = extract_verification_token(body.qr_code)
    if not qr_str:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="qr_code is mandatory for asset transfer under SRS QR-03",
        )

    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    if asset.status == AssetStatus.disposed:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Disposed assets cannot be transferred")

    # Real-time QR validation per SRS QR-03
    is_valid_qr = False
    if qr_str == asset.qr_code_value:
        is_valid_qr = True
    elif qr_str == f"assetmx:{asset.asset_id}":
        is_valid_qr = True
    elif qr_str == asset.asset_id:
        is_valid_qr = True

    if not is_valid_qr:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"QR validation failed: Scanned QR code does not match asset '{asset.asset_id}'",
        )

    active_transfer = db.scalar(
        select(AssetMovement.id).where(
            AssetMovement.asset_id == asset.id,
            AssetMovement.status.in_((AssetMovementStatus.initiated, AssetMovementStatus.in_transit)),
        ).limit(1)
    )
    if active_transfer is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Asset already has an active transfer")

    before_state = {
        "status": asset.status.value,
        "location": asset.location,
        "custodian": asset.custodian,
    }
    resolved_to_custodian, resolved_to_id, resolved_to_desig, resolved_to_dept = _resolve_custodian_details(
        db,
        custodian=new_custodian,
        custodian_id=body.to_custodian_id,
        custodian_designation=body.to_custodian_designation,
    )
    movement_id = f"TRF-{uuid.uuid4().hex[:12].upper()}"
    movement = AssetMovement(
        asset_id=asset.id,
        movement_id=movement_id,
        from_location=asset.location,
        to_location=destination,
        from_custodian=asset.custodian,
        to_custodian=resolved_to_custodian,
        reason=body.transfer_reason.strip() if body.transfer_reason else None,
        status=AssetMovementStatus.in_transit,
        initiated_by_user_id=admin.id,
    )
    asset.status = AssetStatus.in_transit
    asset.qr_code_data_url = _qr_data_url(_build_asset_qr_text(asset))
    audit = AuditLog(
        action="Asset transfer initiated",
        asset_id=asset.id,
        asset_identifier=asset.asset_id,
        actor_user_id=admin.id,
        before_state=before_state,
        after_state={"status": asset.status.value},
        movement_id=movement_id,
        metadata_json={
            "destination_location": destination,
            "new_custodian": resolved_to_custodian,
            "to_custodian_id": resolved_to_id,
            "to_custodian_designation": resolved_to_desig,
            "to_custodian_department": resolved_to_dept,
            "qr_validated": True,
            "qr_code": qr_str,
        },
    )
    db.add_all((movement, audit))
    db.commit()
    db.refresh(asset)
    db.refresh(movement)
    movements, audits, maintenance = _asset_history(db, asset)
    return AssetTransferOut(
        movement=_movement_response(movement),
        asset=_to_response_with_history(asset, movements, audits, maintenance),
    )


@router.get("/{asset_id}/maintenance", response_model=list[MaintenanceOut])
def list_maintenance(
    asset_id: str,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> list[MaintenanceOut]:
    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id))
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")
    records = db.scalars(
        select(Maintenance)
        .where(Maintenance.asset_id == asset.id)
        .order_by(Maintenance.service_date.desc(), Maintenance.id.desc())
    ).all()
    return [
        _maintenance_response(record, asset, db.get(User, record.created_by_user_id))
        for record in records
    ]


@router.post("/{asset_id}/maintenance", response_model=MaintenanceOut, status_code=status.HTTP_201_CREATED)
def create_maintenance(
    asset_id: str,
    body: MaintenanceCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> MaintenanceOut:
    service_vendor = body.service_vendor.strip()
    if not service_vendor:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Service vendor is required")

    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    before_status = asset.status.value
    if body.asset_status is not None:
        if body.asset_status != "Active":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot transition asset status to '{body.asset_status}'. Only Active status transition is supported upon maintenance completion.",
            )
        if asset.status != AssetStatus.in_maintenance:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Asset must be In Maintenance to transition status to Active (current status: '{asset.status.value}').",
            )
        asset.status = AssetStatus.active
    after_status = asset.status.value

    target_status = MaintenanceStatus(body.status)
    maintenance_id = f"MNT-{uuid.uuid4().hex[:12].upper()}"
    record = Maintenance(
        maintenance_id=maintenance_id,
        asset_id=asset.id,
        service_date=_to_datetime(body.service_date),
        next_service_date=_to_datetime(body.next_service_date),
        maintenance_type=MaintenanceType(body.maintenance_type),
        service_vendor=service_vendor,
        technician=body.technician.strip() if body.technician and body.technician.strip() else None,
        maintenance_cost=body.maintenance_cost,
        status=target_status,
        service_notes=body.service_notes.strip() if body.service_notes and body.service_notes.strip() else None,
        created_by_user_id=admin.id,
    )
    audit = AuditLog(
        action="Maintenance record created",
        asset_id=asset.id,
        asset_identifier=asset.asset_id,
        actor_user_id=admin.id,
        before_state={"asset_status": before_status},
        after_state={"asset_status": after_status, "maintenance_id": maintenance_id},
        metadata_json={"maintenance_type": body.maintenance_type, "maintenance_status": target_status.value},
    )
    db.add_all((record, audit))
    db.commit()
    db.refresh(record)
    return _maintenance_response(record, asset, admin)


def _parse_monetary_baseline(total_cost: str | None) -> decimal.Decimal | None:
    if not total_cost:
        return None
    cleaned = re.sub(r"[^\d.]", "", total_cost.strip())
    if not cleaned:
        return None
    try:
        val = decimal.Decimal(cleaned)
        if val.is_nan() or val.is_infinite() or val < 0:
            return None
        return val.quantize(decimal.Decimal("0.01"))
    except Exception:
        return None


def _format_currency(value: decimal.Decimal | float | int | str | None) -> str:
    if value is None:
        return "Not recorded"
    if isinstance(value, str):
        cleaned = re.sub(r"[^\d.]", "", value.strip())
        if not cleaned:
            return value.strip() if value.strip() else "Not recorded"
        try:
            val_float = float(cleaned)
        except ValueError:
            return value.strip()
    else:
        val_float = float(value)
    formatted = f"{val_float:,.2f}".rstrip("0").rstrip(".")
    return f"₹{formatted}"


def _generate_valuation_id(db: Session) -> str:
    year = datetime.now().year
    while True:
        candidate = f"VAL-{year}-{uuid.uuid4().hex[:8].upper()}"
        if db.scalar(select(AssetValuation.id).where(AssetValuation.valuation_id == candidate)) is None:
            return candidate


def _valuation_out(val: AssetValuation) -> AssetValuationOut:
    prev_float = float(val.previous_value) if val.previous_value is not None else None
    new_float = float(val.new_recorded_value)
    return AssetValuationOut(
        valuation_id=val.valuation_id,
        id=val.valuation_id,
        asset_id=val.asset_id,
        assetId=val.asset_id,
        effective_date=val.effective_date,
        effectiveDate=val.effective_date.isoformat(),
        previous_value=prev_float,
        previousValue=prev_float,
        new_recorded_value=new_float,
        newRecordedValue=new_float,
        formula_used=val.formula_used,
        formulaUsed=val.formula_used,
        notes=val.notes,
        reference=val.reference,
        updated_by=val.updated_by,
        updatedBy=val.updated_by,
        recorded_at=val.recorded_at,
        recordedAt=val.recorded_at.strftime("%Y-%m-%d %H:%M:%S") if val.recorded_at else "",
    )


@router.post("/{asset_id}/valuations", response_model=AssetValuationOut, status_code=status.HTTP_201_CREATED)
def record_valuation(
    asset_id: str,
    body: AssetValuationCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetValuationOut:
    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    latest_valuation = db.scalar(
        select(AssetValuation)
        .where(AssetValuation.asset_id == asset.asset_id)
        .order_by(AssetValuation.recorded_at.desc(), AssetValuation.id.desc())
        .limit(1)
    )

    if latest_valuation is not None:
        previous_value = latest_valuation.new_recorded_value
    else:
        previous_value = _parse_monetary_baseline(asset.total_cost)

    valuation_id = _generate_valuation_id(db)
    user_display = f"{admin.full_name} ({admin.role.value})" if admin.role else admin.full_name

    valuation = AssetValuation(
        valuation_id=valuation_id,
        asset_id=asset.asset_id,
        effective_date=body.effective_date,
        previous_value=previous_value,
        new_recorded_value=body.new_recorded_value,
        formula_used=body.formula_used.strip() if body.formula_used and body.formula_used.strip() else None,
        notes=body.notes.strip(),
        reference=body.reference.strip() if body.reference and body.reference.strip() else None,
        updated_by=user_display,
        updated_by_user_id=admin.id,
    )

    audit = AuditLog(
        action="asset_valuation_recorded",
        asset_id=asset.id,
        asset_identifier=asset.asset_id,
        actor_user_id=admin.id,
        before_state={
            "valuation": float(previous_value) if previous_value is not None else None,
            "recorded_value": str(previous_value) if previous_value is not None else "Not recorded",
        },
        after_state={
            "valuation": float(body.new_recorded_value),
            "recorded_value": str(body.new_recorded_value),
            "valuation_id": valuation_id,
        },
        metadata_json={
            "valuation_id": valuation_id,
            "effective_date": body.effective_date.isoformat(),
            "formula_used": body.formula_used.strip() if body.formula_used and body.formula_used.strip() else None,
            "reference": body.reference.strip() if body.reference and body.reference.strip() else None,
            "notes": body.notes.strip(),
        },
    )

    try:
        db.add_all((valuation, audit))
        db.commit()
        db.refresh(valuation)
    except Exception:
        db.rollback()
        raise

    return _valuation_out(valuation)


@router.get("/{asset_id}/valuations", response_model=AssetValuationResponse)
def get_asset_valuations(
    asset_id: str,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetValuationResponse:
    asset = db.scalar(select(Asset).where(Asset.asset_id == asset_id))
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Asset not found")

    records = db.scalars(
        select(AssetValuation)
        .where(AssetValuation.asset_id == asset.asset_id)
        .order_by(AssetValuation.effective_date.desc(), AssetValuation.recorded_at.desc(), AssetValuation.id.desc())
    ).all()

    if records:
        latest = records[0]
        current_value = _format_currency(latest.new_recorded_value)
        last_update = latest.effective_date.isoformat()
    else:
        current_value = _format_currency(asset.total_cost)
        last_update = None

    summary = AssetValuationSummary(
        asset_id=asset.asset_id,
        assetId=asset.asset_id,
        original_acquisition_cost=_format_currency(asset.total_cost),
        originalAcquisitionCost=_format_currency(asset.total_cost),
        current_recorded_value=current_value,
        currentRecordedValue=current_value,
        last_valuation_update=last_update,
        lastValuationUpdate=last_update,
        configured_depreciation_formula=asset.depreciation,
        configuredDepreciationFormula=asset.depreciation,
    )
    items = [_valuation_out(r) for r in records]
    return AssetValuationResponse(
        summary=summary,
        items=items,
        valuations=items,
        history=items,
        total=len(items),
    )

import uuid
from datetime import date, datetime, time

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.models import (
    Asset,
    AssetStatus,
    AuditLog,
    Maintenance,
    MaintenanceStatus,
    MaintenanceType,
    User,
)
from app.schemas import (
    GlobalMaintenanceAssetInfoOut,
    GlobalMaintenanceCreate,
    GlobalMaintenanceDetailOut,
    GlobalMaintenanceItemOut,
    GlobalMaintenanceListResponse,
    GlobalMaintenanceSummaryOut,
    GlobalMaintenanceUpdate,
)

router = APIRouter(prefix="/api/maintenance", tags=["maintenance"])


def _to_datetime(value: date | None) -> datetime | None:
    return datetime.combine(value, time.min) if value is not None else None


def _is_record_overdue(
    record: Maintenance,
    today: date,
    latest_service_by_asset: dict[int, datetime],
) -> bool:
    if record.status in (MaintenanceStatus.scheduled, MaintenanceStatus.in_progress):
        return record.service_date.date() < today
    if record.status == MaintenanceStatus.completed and record.next_service_date is not None:
        if record.next_service_date.date() < today:
            latest_service = latest_service_by_asset.get(record.asset_id)
            if latest_service is None or latest_service <= record.service_date:
                return True
    return False


def _is_record_upcoming(record: Maintenance, today: date) -> bool:
    if record.status in (MaintenanceStatus.scheduled, MaintenanceStatus.in_progress):
        return record.service_date.date() >= today
    if record.status == MaintenanceStatus.completed and record.next_service_date is not None:
        return record.next_service_date.date() >= today
    return False


def _to_global_item(
    record: Maintenance,
    asset: Asset,
    user: User | None,
    today: date,
    latest_service_by_asset: dict[int, datetime],
) -> GlobalMaintenanceItemOut:
    overdue = _is_record_overdue(record, today, latest_service_by_asset)
    upcoming = _is_record_upcoming(record, today)
    effective_status = "Overdue" if overdue else record.status.value
    return GlobalMaintenanceItemOut(
        maintenance_id=record.maintenance_id,
        asset_id=asset.asset_id,
        asset_name=asset.name,
        asset_category=asset.category,
        asset_location=asset.location,
        asset_status=asset.status.value,
        asset_custodian=asset.custodian,
        service_date=record.service_date.date(),
        next_service_date=record.next_service_date.date() if record.next_service_date else None,
        maintenance_type=record.maintenance_type.value,
        service_vendor=record.service_vendor,
        technician=record.technician,
        maintenance_cost=float(record.maintenance_cost),
        status=record.status.value,
        effective_status=effective_status,
        is_overdue=overdue,
        is_upcoming=upcoming,
        service_notes=record.service_notes,
        created_at=record.created_at,
        created_by=user.full_name if user is not None else str(record.created_by_user_id),
    )


def _build_latest_service_map(records: list[Maintenance]) -> dict[int, datetime]:
    latest_map: dict[int, datetime] = {}
    for rec in records:
        if rec.status == MaintenanceStatus.cancelled:
            continue
        prev = latest_map.get(rec.asset_id)
        if prev is None or rec.service_date > prev:
            latest_map[rec.asset_id] = rec.service_date
    return latest_map


@router.get("", response_model=GlobalMaintenanceListResponse)
def list_all_maintenance(
    search: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    maintenance_type: str | None = Query(default=None),
    asset_id: str | None = Query(default=None),
    sort_by: str = Query(default="service_date"),
    sort_dir: str = Query(default="desc"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> GlobalMaintenanceListResponse:
    today = date.today()
    all_records = list(db.scalars(select(Maintenance).order_by(Maintenance.service_date.desc(), Maintenance.id.desc())).all())
    latest_service_map = _build_latest_service_map(all_records)

    # Preload referenced assets and users to avoid N+1 lookups
    asset_ids = {r.asset_id for r in all_records}
    user_ids = {r.created_by_user_id for r in all_records}
    assets_by_pk: dict[int, Asset] = {}
    if asset_ids:
        for a in db.scalars(select(Asset).where(Asset.id.in_(asset_ids))).all():
            assets_by_pk[a.id] = a
    users_by_pk: dict[int, User] = {}
    if user_ids:
        for u in db.scalars(select(User).where(User.id.in_(user_ids))).all():
            users_by_pk[u.id] = u

    # Derive summary metrics directly from persisted DB records
    total_records = len(all_records)
    upcoming_count = sum(1 for r in all_records if _is_record_upcoming(r, today))
    overdue_count = sum(1 for r in all_records if _is_record_overdue(r, today, latest_service_map))
    completed_count = sum(1 for r in all_records if r.status == MaintenanceStatus.completed)
    in_progress_count = sum(1 for r in all_records if r.status == MaintenanceStatus.in_progress)
    scheduled_count = sum(1 for r in all_records if r.status == MaintenanceStatus.scheduled)
    cancelled_count = sum(1 for r in all_records if r.status == MaintenanceStatus.cancelled)
    total_expenditure = round(
        sum(float(r.maintenance_cost) for r in all_records if r.status != MaintenanceStatus.cancelled),
        2,
    )

    summary = GlobalMaintenanceSummaryOut(
        total_records=total_records,
        upcoming_maintenance=upcoming_count,
        overdue_maintenance=overdue_count,
        completed_maintenance=completed_count,
        in_progress_maintenance=in_progress_count,
        scheduled_maintenance=scheduled_count,
        cancelled_maintenance=cancelled_count,
        total_expenditure=total_expenditure,
    )

    # Enrich and apply filters
    enriched: list[GlobalMaintenanceItemOut] = []
    search_term = (search or "").strip().lower()
    st_filter = (status_filter or "").strip()
    type_filter = (maintenance_type or "").strip()
    asset_filter = (asset_id or "").strip().lower()

    for rec in all_records:
        asset = assets_by_pk.get(rec.asset_id)
        if asset is None:
            continue
        user = users_by_pk.get(rec.created_by_user_id)
        item = _to_global_item(rec, asset, user, today, latest_service_map)

        if asset_filter and asset.asset_id.lower() != asset_filter:
            continue
        if type_filter and type_filter.upper() != "ALL" and item.maintenance_type.lower() != type_filter.lower():
            continue
        if st_filter and st_filter.upper() != "ALL":
            st_lower = st_filter.lower()
            if st_lower == "overdue":
                if not item.is_overdue:
                    continue
            elif st_lower == "upcoming":
                if not item.is_upcoming:
                    continue
            elif item.status.lower() != st_lower:
                continue
        if search_term:
            haystack = " ".join([
                item.maintenance_id,
                item.asset_id,
                item.asset_name,
                item.asset_category,
                item.service_vendor,
                item.technician or "",
                item.service_notes or "",
            ]).lower()
            if search_term not in haystack:
                continue

        enriched.append(item)

    # Sort
    reverse = sort_dir.lower() != "asc"
    if sort_by == "maintenance_cost":
        enriched.sort(key=lambda x: x.maintenance_cost, reverse=reverse)
    elif sort_by == "next_service_date":
        enriched.sort(key=lambda x: (x.next_service_date or date.max), reverse=reverse)
    elif sort_by == "created_at":
        enriched.sort(key=lambda x: x.created_at, reverse=reverse)
    else:
        enriched.sort(key=lambda x: (x.service_date, x.created_at), reverse=reverse)

    total = len(enriched)
    total_pages = max(1, (total + page_size - 1) // page_size)
    offset = (page - 1) * page_size
    paged_items = enriched[offset : offset + page_size]

    return GlobalMaintenanceListResponse(
        summary=summary,
        items=paged_items,
        total=total,
        page=page,
        page_size=page_size,
        total_pages=total_pages,
    )


@router.post("", response_model=GlobalMaintenanceItemOut, status_code=status.HTTP_201_CREATED)
def create_global_maintenance(
    body: GlobalMaintenanceCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> GlobalMaintenanceItemOut:
    asset = db.scalar(select(Asset).where(Asset.asset_id == body.asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Asset '{body.asset_id}' not found")

    if asset.status == AssetStatus.disposed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot log maintenance for a Disposed asset",
        )

    before_asset_status = asset.status.value
    if body.asset_status is not None:
        if body.asset_status == "Active":
            if asset.status != AssetStatus.in_maintenance:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Asset must be In Maintenance to transition status to Active (current status: '{asset.status.value}').",
                )
            asset.status = AssetStatus.active
        elif body.asset_status == "In Maintenance":
            if asset.status != AssetStatus.active:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Asset must be Active to transition status to In Maintenance (current status: '{asset.status.value}').",
                )
            asset.status = AssetStatus.in_maintenance
        else:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Unsupported asset status transition '{body.asset_status}' via maintenance workflow.",
            )
    after_asset_status = asset.status.value

    maintenance_id = f"MNT-{uuid.uuid4().hex[:12].upper()}"
    target_status = MaintenanceStatus(body.status)
    record = Maintenance(
        maintenance_id=maintenance_id,
        asset_id=asset.id,
        service_date=_to_datetime(body.service_date),
        next_service_date=_to_datetime(body.next_service_date),
        maintenance_type=MaintenanceType(body.maintenance_type),
        service_vendor=body.service_vendor.strip(),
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
        before_state={"asset_status": before_asset_status},
        after_state={
            "asset_status": after_asset_status,
            "maintenance_id": maintenance_id,
            "maintenance_status": target_status.value,
        },
        metadata_json={
            "maintenance_type": body.maintenance_type,
            "maintenance_status": target_status.value,
            "service_date": body.service_date.isoformat(),
            "next_service_date": body.next_service_date.isoformat() if body.next_service_date else None,
        },
    )

    try:
        db.add_all((record, audit))
        db.commit()
        db.refresh(record)
        db.refresh(asset)
    except Exception:
        db.rollback()
        raise

    asset_records = list(db.scalars(select(Maintenance).where(Maintenance.asset_id == asset.id)).all())
    latest_map = _build_latest_service_map(asset_records)
    return _to_global_item(record, asset, admin, date.today(), latest_map)


@router.get("/{maintenance_id}", response_model=GlobalMaintenanceDetailOut)
def get_global_maintenance_detail(
    maintenance_id: str,
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> GlobalMaintenanceDetailOut:
    record = db.scalar(select(Maintenance).where(Maintenance.maintenance_id == maintenance_id))
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found")

    asset = db.get(Asset, record.asset_id)
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Associated asset not found")

    asset_records = list(
        db.scalars(
            select(Maintenance)
            .where(Maintenance.asset_id == asset.id)
            .order_by(Maintenance.service_date.desc(), Maintenance.id.desc())
        ).all()
    )
    user_ids = {r.created_by_user_id for r in asset_records}
    users_by_pk = {
        u.id: u for u in db.scalars(select(User).where(User.id.in_(user_ids))).all()
    } if user_ids else {}

    today = date.today()
    latest_map = _build_latest_service_map(asset_records)
    item_out = _to_global_item(record, asset, users_by_pk.get(record.created_by_user_id), today, latest_map)
    history_out = [
        _to_global_item(r, asset, users_by_pk.get(r.created_by_user_id), today, latest_map)
        for r in asset_records
    ]

    return GlobalMaintenanceDetailOut(
        record=item_out,
        asset=GlobalMaintenanceAssetInfoOut(
            asset_id=asset.asset_id,
            name=asset.name,
            category=asset.category,
            status=asset.status.value,
            location=asset.location,
            custodian=asset.custodian,
            serial_number=asset.serial_number,
            vendor_name=asset.vendor_name,
            warranty_period=asset.warranty_period,
        ),
        asset_history=history_out,
    )


@router.put("/{maintenance_id}", response_model=GlobalMaintenanceItemOut)
def update_global_maintenance(
    maintenance_id: str,
    body: GlobalMaintenanceUpdate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> GlobalMaintenanceItemOut:
    record = db.scalar(
        select(Maintenance).where(Maintenance.maintenance_id == maintenance_id).with_for_update()
    )
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found")

    asset = db.scalar(select(Asset).where(Asset.id == record.asset_id).with_for_update())
    if asset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Associated asset not found")

    before_state = {
        "status": record.status.value,
        "service_date": record.service_date.date().isoformat(),
        "next_service_date": record.next_service_date.date().isoformat() if record.next_service_date else None,
        "maintenance_cost": float(record.maintenance_cost),
        "asset_status": asset.status.value,
    }

    new_service_date = body.service_date or record.service_date.date()
    if body.clear_next_service_date:
        new_next_service_date = None
    elif body.next_service_date is not None:
        new_next_service_date = body.next_service_date
    else:
        new_next_service_date = record.next_service_date.date() if record.next_service_date else None

    if new_next_service_date is not None and new_next_service_date < new_service_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Next service date cannot be earlier than service date",
        )

    if body.service_date is not None:
        record.service_date = _to_datetime(body.service_date)
    if body.clear_next_service_date:
        record.next_service_date = None
    elif body.next_service_date is not None:
        record.next_service_date = _to_datetime(body.next_service_date)
    if body.maintenance_type is not None:
        record.maintenance_type = MaintenanceType(body.maintenance_type)
    if body.service_vendor is not None:
        record.service_vendor = body.service_vendor.strip()
    if body.technician is not None:
        record.technician = body.technician.strip() if body.technician.strip() else None
    if body.maintenance_cost is not None:
        record.maintenance_cost = body.maintenance_cost
    if body.status is not None:
        record.status = MaintenanceStatus(body.status)
    if body.service_notes is not None:
        record.service_notes = body.service_notes.strip() if body.service_notes.strip() else None

    if body.asset_status is not None:
        if body.asset_status == "Active":
            if asset.status != AssetStatus.in_maintenance:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Asset must be In Maintenance to transition status to Active (current status: '{asset.status.value}').",
                )
            asset.status = AssetStatus.active
        elif body.asset_status == "In Maintenance":
            if asset.status != AssetStatus.active:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Asset must be Active to transition status to In Maintenance (current status: '{asset.status.value}').",
                )
            asset.status = AssetStatus.in_maintenance
        else:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Unsupported asset status transition '{body.asset_status}'.",
            )

    after_state = {
        "status": record.status.value,
        "service_date": record.service_date.date().isoformat(),
        "next_service_date": record.next_service_date.date().isoformat() if record.next_service_date else None,
        "maintenance_cost": float(record.maintenance_cost),
        "asset_status": asset.status.value,
    }

    audit = AuditLog(
        action="Maintenance record updated",
        asset_id=asset.id,
        asset_identifier=asset.asset_id,
        actor_user_id=admin.id,
        before_state=before_state,
        after_state=after_state,
        metadata_json={"maintenance_id": record.maintenance_id},
    )

    try:
        db.add(audit)
        db.commit()
        db.refresh(record)
        db.refresh(asset)
    except Exception:
        db.rollback()
        raise

    asset_records = list(db.scalars(select(Maintenance).where(Maintenance.asset_id == asset.id)).all())
    latest_map = _build_latest_service_map(asset_records)
    creator = db.get(User, record.created_by_user_id)
    return _to_global_item(record, asset, creator, date.today(), latest_map)


@router.delete("/{maintenance_id}")
def delete_global_maintenance(
    maintenance_id: str,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    record = db.scalar(
        select(Maintenance).where(Maintenance.maintenance_id == maintenance_id).with_for_update()
    )
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Maintenance record not found")

    asset = db.get(Asset, record.asset_id)
    before_state = {
        "maintenance_id": record.maintenance_id,
        "status": record.status.value,
        "service_date": record.service_date.date().isoformat(),
        "service_vendor": record.service_vendor,
        "maintenance_cost": float(record.maintenance_cost),
    }

    audit = AuditLog(
        action="Maintenance record deleted",
        asset_id=asset.id if asset else None,
        asset_identifier=asset.asset_id if asset else None,
        actor_user_id=admin.id,
        before_state=before_state,
        metadata_json={"maintenance_id": maintenance_id},
    )
    try:
        db.delete(record)
        db.add(audit)
        db.commit()
    except Exception:
        db.rollback()
        raise

    return {"message": f"Maintenance record {maintenance_id} deleted successfully"}

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.models import (
    Asset,
    AssetCategory,
    AuditLog,
    Consumable,
    Department,
    FacilityLocation,
    OrganizationSetting,
    User,
)
from app.schemas import (
    AdminDepartmentCreate,
    AdminDepartmentListResponse,
    AdminDepartmentOut,
    AdminDepartmentUpdate,
    AdminOverviewResponse,
    AdminStatusToggle,
    AssetCategoryCreate,
    AssetCategoryListResponse,
    AssetCategoryOut,
    AssetCategoryUpdate,
    FacilityLocationCreate,
    FacilityLocationListResponse,
    FacilityLocationOut,
    FacilityLocationUpdate,
    OrganizationSettingOut,
    OrganizationSettingsResponse,
    OrganizationSettingsUpdate,
)

router = APIRouter(prefix="/api/administration", tags=["administration"])


def _dept_out(dept: Department, user_count: int) -> AdminDepartmentOut:
    return AdminDepartmentOut(
        id=dept.id,
        code=dept.code,
        name=dept.name,
        cost_center=dept.cost_center,
        budget_annual=float(dept.budget_annual) if dept.budget_annual is not None else None,
        is_active=dept.is_active,
        user_count=user_count,
        created_at=dept.created_at,
    )


def _category_out(cat: AssetCategory, asset_count: int) -> AssetCategoryOut:
    return AssetCategoryOut(
        id=cat.id,
        code=cat.code,
        name=cat.name,
        asset_class=cat.asset_class,
        sub_category=cat.sub_category,
        default_depreciation=cat.default_depreciation,
        description=cat.description,
        is_active=cat.is_active,
        asset_count=asset_count,
        created_at=cat.created_at,
        updated_at=cat.updated_at,
    )


def _location_out(loc: FacilityLocation, asset_count: int) -> FacilityLocationOut:
    return FacilityLocationOut(
        id=loc.id,
        code=loc.code,
        name=loc.name,
        site_type=loc.site_type,
        building=loc.building,
        floor_or_zone=loc.floor_or_zone,
        address=loc.address,
        is_active=loc.is_active,
        asset_count=asset_count,
        created_at=loc.created_at,
        updated_at=loc.updated_at,
    )


# ── Overview ───────────────────────────────────────────────────────────────────

@router.get("/overview", response_model=AdminOverviewResponse)
def get_admin_overview(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminOverviewResponse:
    total_departments = db.scalar(select(func.count(Department.id))) or 0
    active_departments = db.scalar(select(func.count(Department.id)).where(Department.is_active.is_(True))) or 0
    total_categories = db.scalar(select(func.count(AssetCategory.id))) or 0
    active_categories = db.scalar(select(func.count(AssetCategory.id)).where(AssetCategory.is_active.is_(True))) or 0
    total_locations = db.scalar(select(func.count(FacilityLocation.id))) or 0
    active_locations = db.scalar(select(func.count(FacilityLocation.id)).where(FacilityLocation.is_active.is_(True))) or 0
    total_settings = db.scalar(select(func.count(OrganizationSetting.id))) or 0
    total_assets = db.scalar(select(func.count(Asset.id))) or 0
    total_consumables = db.scalar(select(func.count(Consumable.id))) or 0

    return AdminOverviewResponse(
        total_departments=total_departments,
        active_departments=active_departments,
        total_categories=total_categories,
        active_categories=active_categories,
        total_locations=total_locations,
        active_locations=active_locations,
        total_settings=total_settings,
        total_assets=total_assets,
        total_consumables=total_consumables,
    )


# ── Departments & Cost Centers (USR-02) ────────────────────────────────────────

@router.get("/departments", response_model=AdminDepartmentListResponse)
def list_admin_departments(
    search: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminDepartmentListResponse:
    query = select(Department)
    if is_active is not None:
        query = query.where(Department.is_active == is_active)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.where(
            or_(
                Department.code.ilike(pattern),
                Department.name.ilike(pattern),
                Department.cost_center.ilike(pattern),
            )
        )
    departments = list(db.scalars(query.order_by(Department.name.asc())).all())
    users = list(db.scalars(select(User)).all())
    items = []
    for d in departments:
        u_count = sum(1 for u in users if u.department_id == d.id or (u.department and u.department.lower() == d.name.lower()))
        items.append(_dept_out(d, u_count))
    return AdminDepartmentListResponse(items=items, total=len(items))


@router.post("/departments", response_model=AdminDepartmentOut, status_code=status.HTTP_201_CREATED)
def create_admin_department(
    body: AdminDepartmentCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminDepartmentOut:
    code = body.code.strip().upper()
    name = body.name.strip()
    if db.scalar(select(Department).where(func.upper(Department.code) == code)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Department with code '{code}' already exists")
    if db.scalar(select(Department).where(func.lower(Department.name) == name.lower())):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Department with name '{name}' already exists")

    dept = Department(
        code=code,
        name=name,
        cost_center=body.cost_center.strip() if body.cost_center and body.cost_center.strip() else None,
        budget_annual=body.budget_annual,
        is_active=True,
    )
    db.add(dept)
    db.flush()
    db.add(
        AuditLog(
            action="department.created",
            actor_user_id=admin.id,
            after_state={"code": dept.code, "name": dept.name, "cost_center": dept.cost_center, "is_active": True},
            metadata_json={"department_id": dept.id, "code": dept.code},
        )
    )
    db.commit()
    db.refresh(dept)
    return _dept_out(dept, 0)


@router.put("/departments/{department_id}", response_model=AdminDepartmentOut)
def update_admin_department(
    department_id: int,
    body: AdminDepartmentUpdate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminDepartmentOut:
    dept = db.get(Department, department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Department with ID {department_id} not found")

    before_state = {
        "name": dept.name,
        "cost_center": dept.cost_center,
        "budget_annual": float(dept.budget_annual) if dept.budget_annual is not None else None,
        "is_active": dept.is_active,
    }
    if body.name is not None:
        name = body.name.strip()
        existing = db.scalar(select(Department).where(func.lower(Department.name) == name.lower(), Department.id != department_id))
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Department with name '{name}' already exists")
        dept.name = name
    if body.cost_center is not None:
        dept.cost_center = body.cost_center.strip() if body.cost_center.strip() else None
    if body.budget_annual is not None:
        dept.budget_annual = body.budget_annual
    if body.is_active is not None:
        dept.is_active = body.is_active

    db.add(
        AuditLog(
            action="department.updated",
            actor_user_id=admin.id,
            before_state=before_state,
            after_state={
                "name": dept.name,
                "cost_center": dept.cost_center,
                "budget_annual": float(dept.budget_annual) if dept.budget_annual is not None else None,
                "is_active": dept.is_active,
            },
            metadata_json={"department_id": dept.id, "code": dept.code},
        )
    )
    db.commit()
    db.refresh(dept)
    u_count = db.scalar(
        select(func.count(User.id)).where(
            or_(User.department_id == dept.id, func.lower(User.department) == dept.name.lower())
        )
    ) or 0
    return _dept_out(dept, u_count)


@router.patch("/departments/{department_id}/status", response_model=AdminDepartmentOut)
def toggle_admin_department_status(
    department_id: int,
    body: AdminStatusToggle,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AdminDepartmentOut:
    dept = db.get(Department, department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Department with ID {department_id} not found")

    prev = dept.is_active
    dept.is_active = body.is_active
    db.add(
        AuditLog(
            action="department.status_changed",
            actor_user_id=admin.id,
            before_state={"is_active": prev},
            after_state={"is_active": dept.is_active},
            metadata_json={"department_id": dept.id, "code": dept.code, "name": dept.name},
        )
    )
    db.commit()
    db.refresh(dept)
    u_count = db.scalar(
        select(func.count(User.id)).where(
            or_(User.department_id == dept.id, func.lower(User.department) == dept.name.lower())
        )
    ) or 0
    return _dept_out(dept, u_count)


@router.delete("/departments/{department_id}")
def delete_admin_department(
    department_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    dept = db.get(Department, department_id)
    if dept is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Department with ID {department_id} not found")

    linked_users = db.scalar(
        select(func.count(User.id)).where(
            or_(User.department_id == dept.id, func.lower(User.department) == dept.name.lower())
        )
    ) or 0
    if linked_users > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete department '{dept.name}' because {linked_users} user(s) are assigned to it. Deactivate it instead.",
        )

    dept_name = dept.name
    dept_code = dept.code
    db.delete(dept)
    db.add(
        AuditLog(
            action="department.deleted",
            actor_user_id=admin.id,
            before_state={"code": dept_code, "name": dept_name},
            metadata_json={"department_id": department_id, "code": dept_code},
        )
    )
    db.commit()
    return {"message": f"Department '{dept_name}' deleted successfully"}


# ── Asset Categories & Classifications ─────────────────────────────────────────

@router.get("/categories", response_model=AssetCategoryListResponse)
def list_categories(
    search: str | None = Query(default=None),
    asset_class: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetCategoryListResponse:
    query = select(AssetCategory)
    if is_active is not None:
        query = query.where(AssetCategory.is_active == is_active)
    if asset_class and asset_class.strip() and asset_class.upper() != "ALL":
        query = query.where(AssetCategory.asset_class == asset_class.strip())
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.where(
            or_(
                AssetCategory.code.ilike(pattern),
                AssetCategory.name.ilike(pattern),
                AssetCategory.sub_category.ilike(pattern),
            )
        )
    cats = list(db.scalars(query.order_by(AssetCategory.name.asc())).all())
    assets = list(db.scalars(select(Asset)).all())
    consumables = list(db.scalars(select(Consumable)).all())

    items = []
    for c in cats:
        count = sum(1 for a in assets if a.category.lower() == c.name.lower()) + sum(
            1 for con in consumables if con.category.lower() == c.name.lower()
        )
        items.append(_category_out(c, count))
    return AssetCategoryListResponse(items=items, total=len(items))


@router.post("/categories", response_model=AssetCategoryOut, status_code=status.HTTP_201_CREATED)
def create_category(
    body: AssetCategoryCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetCategoryOut:
    code = body.code.strip().upper()
    name = body.name.strip()
    if db.scalar(select(AssetCategory).where(func.upper(AssetCategory.code) == code)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Category with code '{code}' already exists")
    if db.scalar(select(AssetCategory).where(func.lower(AssetCategory.name) == name.lower())):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Category with name '{name}' already exists")

    cat = AssetCategory(
        code=code,
        name=name,
        asset_class=body.asset_class,
        sub_category=body.sub_category.strip() if body.sub_category and body.sub_category.strip() else None,
        default_depreciation=body.default_depreciation.strip() if body.default_depreciation and body.default_depreciation.strip() else None,
        description=body.description.strip() if body.description and body.description.strip() else None,
        is_active=True,
    )
    db.add(cat)
    db.flush()
    db.add(
        AuditLog(
            action="category.created",
            actor_user_id=admin.id,
            after_state={"code": cat.code, "name": cat.name, "asset_class": cat.asset_class},
            metadata_json={"category_id": cat.id, "code": cat.code},
        )
    )
    db.commit()
    db.refresh(cat)
    return _category_out(cat, 0)


@router.put("/categories/{category_id}", response_model=AssetCategoryOut)
def update_category(
    category_id: int,
    body: AssetCategoryUpdate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetCategoryOut:
    cat = db.get(AssetCategory, category_id)
    if cat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Category with ID {category_id} not found")

    before_state = {
        "name": cat.name,
        "asset_class": cat.asset_class,
        "sub_category": cat.sub_category,
        "default_depreciation": cat.default_depreciation,
        "is_active": cat.is_active,
    }
    if body.name is not None:
        name = body.name.strip()
        existing = db.scalar(select(AssetCategory).where(func.lower(AssetCategory.name) == name.lower(), AssetCategory.id != category_id))
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Category with name '{name}' already exists")
        cat.name = name
    if body.asset_class is not None:
        cat.asset_class = body.asset_class
    if body.sub_category is not None:
        cat.sub_category = body.sub_category.strip() if body.sub_category.strip() else None
    if body.default_depreciation is not None:
        cat.default_depreciation = body.default_depreciation.strip() if body.default_depreciation.strip() else None
    if body.description is not None:
        cat.description = body.description.strip() if body.description.strip() else None
    if body.is_active is not None:
        cat.is_active = body.is_active

    db.add(
        AuditLog(
            action="category.updated",
            actor_user_id=admin.id,
            before_state=before_state,
            after_state={
                "name": cat.name,
                "asset_class": cat.asset_class,
                "sub_category": cat.sub_category,
                "default_depreciation": cat.default_depreciation,
                "is_active": cat.is_active,
            },
            metadata_json={"category_id": cat.id, "code": cat.code},
        )
    )
    db.commit()
    db.refresh(cat)
    count = (db.scalar(select(func.count(Asset.id)).where(func.lower(Asset.category) == cat.name.lower())) or 0) + (
        db.scalar(select(func.count(Consumable.id)).where(func.lower(Consumable.category) == cat.name.lower())) or 0
    )
    return _category_out(cat, count)


@router.patch("/categories/{category_id}/status", response_model=AssetCategoryOut)
def toggle_category_status(
    category_id: int,
    body: AdminStatusToggle,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> AssetCategoryOut:
    cat = db.get(AssetCategory, category_id)
    if cat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Category with ID {category_id} not found")
    prev = cat.is_active
    cat.is_active = body.is_active
    db.add(
        AuditLog(
            action="category.status_changed",
            actor_user_id=admin.id,
            before_state={"is_active": prev},
            after_state={"is_active": cat.is_active},
            metadata_json={"category_id": cat.id, "code": cat.code, "name": cat.name},
        )
    )
    db.commit()
    db.refresh(cat)
    count = (db.scalar(select(func.count(Asset.id)).where(func.lower(Asset.category) == cat.name.lower())) or 0) + (
        db.scalar(select(func.count(Consumable.id)).where(func.lower(Consumable.category) == cat.name.lower())) or 0
    )
    return _category_out(cat, count)


@router.delete("/categories/{category_id}")
def delete_category(
    category_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    cat = db.get(AssetCategory, category_id)
    if cat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Category with ID {category_id} not found")
    in_use = (db.scalar(select(func.count(Asset.id)).where(func.lower(Asset.category) == cat.name.lower())) or 0) + (
        db.scalar(select(func.count(Consumable.id)).where(func.lower(Consumable.category) == cat.name.lower())) or 0
    )
    if in_use > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete category '{cat.name}' because {in_use} catalog item(s) reference it. Deactivate it instead.",
        )
    name = cat.name
    code = cat.code
    db.delete(cat)
    db.add(
        AuditLog(
            action="category.deleted",
            actor_user_id=admin.id,
            before_state={"code": code, "name": name},
            metadata_json={"category_id": category_id, "code": code},
        )
    )
    db.commit()
    return {"message": f"Category '{name}' deleted successfully"}


# ── Facility Locations / Sites ─────────────────────────────────────────────────

@router.get("/locations", response_model=FacilityLocationListResponse)
def list_locations(
    search: str | None = Query(default=None),
    site_type: str | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FacilityLocationListResponse:
    query = select(FacilityLocation)
    if is_active is not None:
        query = query.where(FacilityLocation.is_active == is_active)
    if site_type and site_type.strip() and site_type.upper() != "ALL":
        query = query.where(FacilityLocation.site_type == site_type.strip())
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.where(
            or_(
                FacilityLocation.code.ilike(pattern),
                FacilityLocation.name.ilike(pattern),
                FacilityLocation.building.ilike(pattern),
            )
        )
    locs = list(db.scalars(query.order_by(FacilityLocation.name.asc())).all())
    assets = list(db.scalars(select(Asset)).all())
    consumables = list(db.scalars(select(Consumable)).all())

    items = []
    for loc in locs:
        count = sum(1 for a in assets if a.location.lower() == loc.name.lower()) + sum(
            1 for con in consumables if con.location.lower() == loc.name.lower()
        )
        items.append(_location_out(loc, count))
    return FacilityLocationListResponse(items=items, total=len(items))


@router.post("/locations", response_model=FacilityLocationOut, status_code=status.HTTP_201_CREATED)
def create_location(
    body: FacilityLocationCreate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FacilityLocationOut:
    code = body.code.strip().upper()
    name = body.name.strip()
    if db.scalar(select(FacilityLocation).where(func.upper(FacilityLocation.code) == code)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Location with code '{code}' already exists")
    if db.scalar(select(FacilityLocation).where(func.lower(FacilityLocation.name) == name.lower())):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Location with name '{name}' already exists")

    loc = FacilityLocation(
        code=code,
        name=name,
        site_type=body.site_type,
        building=body.building.strip() if body.building and body.building.strip() else None,
        floor_or_zone=body.floor_or_zone.strip() if body.floor_or_zone and body.floor_or_zone.strip() else None,
        address=body.address.strip() if body.address and body.address.strip() else None,
        is_active=True,
    )
    db.add(loc)
    db.flush()
    db.add(
        AuditLog(
            action="location.created",
            actor_user_id=admin.id,
            after_state={"code": loc.code, "name": loc.name, "site_type": loc.site_type},
            metadata_json={"location_id": loc.id, "code": loc.code},
        )
    )
    db.commit()
    db.refresh(loc)
    return _location_out(loc, 0)


@router.put("/locations/{location_id}", response_model=FacilityLocationOut)
def update_location(
    location_id: int,
    body: FacilityLocationUpdate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FacilityLocationOut:
    loc = db.get(FacilityLocation, location_id)
    if loc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Location with ID {location_id} not found")

    before_state = {
        "name": loc.name,
        "site_type": loc.site_type,
        "building": loc.building,
        "floor_or_zone": loc.floor_or_zone,
        "is_active": loc.is_active,
    }
    if body.name is not None:
        name = body.name.strip()
        existing = db.scalar(select(FacilityLocation).where(func.lower(FacilityLocation.name) == name.lower(), FacilityLocation.id != location_id))
        if existing:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Location with name '{name}' already exists")
        loc.name = name
    if body.site_type is not None:
        loc.site_type = body.site_type
    if body.building is not None:
        loc.building = body.building.strip() if body.building.strip() else None
    if body.floor_or_zone is not None:
        loc.floor_or_zone = body.floor_or_zone.strip() if body.floor_or_zone.strip() else None
    if body.address is not None:
        loc.address = body.address.strip() if body.address.strip() else None
    if body.is_active is not None:
        loc.is_active = body.is_active

    db.add(
        AuditLog(
            action="location.updated",
            actor_user_id=admin.id,
            before_state=before_state,
            after_state={
                "name": loc.name,
                "site_type": loc.site_type,
                "building": loc.building,
                "floor_or_zone": loc.floor_or_zone,
                "is_active": loc.is_active,
            },
            metadata_json={"location_id": loc.id, "code": loc.code},
        )
    )
    db.commit()
    db.refresh(loc)
    count = (db.scalar(select(func.count(Asset.id)).where(func.lower(Asset.location) == loc.name.lower())) or 0) + (
        db.scalar(select(func.count(Consumable.id)).where(func.lower(Consumable.location) == loc.name.lower())) or 0
    )
    return _location_out(loc, count)


@router.patch("/locations/{location_id}/status", response_model=FacilityLocationOut)
def toggle_location_status(
    location_id: int,
    body: AdminStatusToggle,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> FacilityLocationOut:
    loc = db.get(FacilityLocation, location_id)
    if loc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Location with ID {location_id} not found")
    prev = loc.is_active
    loc.is_active = body.is_active
    db.add(
        AuditLog(
            action="location.status_changed",
            actor_user_id=admin.id,
            before_state={"is_active": prev},
            after_state={"is_active": loc.is_active},
            metadata_json={"location_id": loc.id, "code": loc.code, "name": loc.name},
        )
    )
    db.commit()
    db.refresh(loc)
    count = (db.scalar(select(func.count(Asset.id)).where(func.lower(Asset.location) == loc.name.lower())) or 0) + (
        db.scalar(select(func.count(Consumable.id)).where(func.lower(Consumable.location) == loc.name.lower())) or 0
    )
    return _location_out(loc, count)


@router.delete("/locations/{location_id}")
def delete_location(
    location_id: int,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    loc = db.get(FacilityLocation, location_id)
    if loc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Location with ID {location_id} not found")
    in_use = (db.scalar(select(func.count(Asset.id)).where(func.lower(Asset.location) == loc.name.lower())) or 0) + (
        db.scalar(select(func.count(Consumable.id)).where(func.lower(Consumable.location) == loc.name.lower())) or 0
    )
    if in_use > 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete location '{loc.name}' because {in_use} catalog item(s) reside there. Deactivate it instead.",
        )
    name = loc.name
    code = loc.code
    db.delete(loc)
    db.add(
        AuditLog(
            action="location.deleted",
            actor_user_id=admin.id,
            before_state={"code": code, "name": name},
            metadata_json={"location_id": location_id, "code": code},
        )
    )
    db.commit()
    return {"message": f"Location '{name}' deleted successfully"}


# ── Operational Thresholds & Organization Settings (CA-05) ─────────────────────

@router.get("/settings", response_model=OrganizationSettingsResponse)
def get_admin_settings(
    _admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> OrganizationSettingsResponse:
    items = list(
        db.scalars(
            select(OrganizationSetting).order_by(OrganizationSetting.category.asc(), OrganizationSetting.id.asc())
        ).all()
    )
    return OrganizationSettingsResponse(
        items=[OrganizationSettingOut.model_validate(i) for i in items],
        total=len(items),
    )


@router.put("/settings", response_model=OrganizationSettingsResponse)
def update_admin_settings(
    body: OrganizationSettingsUpdate,
    admin: User = Depends(require_admin),
    db: Session = Depends(get_db),
) -> OrganizationSettingsResponse:
    before_state: dict[str, str] = {}
    after_state: dict[str, str] = {}

    for entry in body.settings:
        setting = db.scalar(
            select(OrganizationSetting).where(OrganizationSetting.setting_key == entry.setting_key)
        )
        if setting is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Setting '{entry.setting_key}' not found",
            )

        raw_val = entry.setting_value
        if setting.value_type == "int":
            if isinstance(raw_val, bool):
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Setting '{setting.label}' must be an integer")
            try:
                int_val = int(str(raw_val).strip())
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Setting '{setting.label}' must be a valid integer") from exc
            if int_val < 0 or int_val > 3650:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Setting '{setting.label}' must be between 0 and 3650")
            normalized_val = str(int_val)
        elif setting.value_type == "bool":
            val_str = str(raw_val).strip().lower()
            if val_str not in {"true", "false"}:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Setting '{setting.label}' must be true or false")
            normalized_val = val_str
        else:
            normalized_val = str(raw_val).strip()
            if not normalized_val:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Setting '{setting.label}' cannot be empty")
            if len(normalized_val) > 255:
                raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=f"Setting '{setting.label}' exceeds 255 characters")

        if setting.setting_value != normalized_val:
            before_state[setting.setting_key] = setting.setting_value
            after_state[setting.setting_key] = normalized_val
            setting.setting_value = normalized_val
            setting.updated_by_user_id = admin.id

    if after_state:
        db.add(
            AuditLog(
                action="admin.settings_updated",
                actor_user_id=admin.id,
                before_state=before_state,
                after_state=after_state,
                metadata_json={"updated_keys": list(after_state.keys())},
            )
        )
    db.commit()

    items = list(
        db.scalars(
            select(OrganizationSetting).order_by(OrganizationSetting.category.asc(), OrganizationSetting.id.asc())
        ).all()
    )
    return OrganizationSettingsResponse(
        items=[OrganizationSettingOut.model_validate(i) for i in items],
        total=len(items),
    )

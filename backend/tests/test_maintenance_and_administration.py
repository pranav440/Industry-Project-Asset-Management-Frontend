from datetime import date, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import AuditLog, Asset, AssetStatus, User, UserRole
from app.routers.administration import router as administration_router
from app.routers.assets import router as assets_router
from app.routers.auth import router as auth_router
from app.routers.maintenance import router as maintenance_router
from app.seed import seed_administration_master_data, seed_demo_assets, seed_users


def make_test_app():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = sessionmaker(bind=engine)
    Base.metadata.create_all(engine)

    with session_factory() as db:
        seed_users(db)
        seed_administration_master_data(db)
        seed_demo_assets(db)

    app = FastAPI()
    app.include_router(auth_router)
    app.include_router(assets_router)
    app.include_router(maintenance_router)
    app.include_router(administration_router)

    def db_override():
        with session_factory() as db:
            yield db

    app.dependency_overrides[get_db] = db_override
    client = TestClient(app)
    return client, session_factory


def login_headers(client: TestClient, role: str, email: str) -> dict[str, str]:
    resp = client.post(
        "/api/auth/login",
        json={"role": role, "identifier": email, "password": "AssetMX@123"},
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


def test_maintenance_global_crud_filters_calculations_and_audit():
    client, session_factory = make_test_app()
    headers = login_headers(client, "admin", "admin@assetmx.local")

    # Get an existing active asset
    assets_res = client.get("/api/assets", headers=headers)
    assert assets_res.status_code == 200
    target_asset = assets_res.json()["items"][0]
    asset_id = target_asset["asset_id"]

    today = date.today()
    future_date = (today + timedelta(days=20)).isoformat()
    next_cycle_date = (today + timedelta(days=110)).isoformat()
    past_due_date = (today - timedelta(days=6)).isoformat()

    # 1. Create Completed maintenance with next_service_date (Upcoming cycle)
    c1 = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": asset_id,
            "service_date": today.isoformat(),
            "next_service_date": future_date,
            "maintenance_type": "Preventive",
            "service_vendor": "Dell Care Services",
            "technician": "Ramesh Sharma",
            "maintenance_cost": 2500.0,
            "status": "Completed",
            "service_notes": "Thermal repaste and diagnostics",
        },
    )
    assert c1.status_code == 201, c1.text
    m1 = c1.json()
    assert m1["maintenance_id"].startswith("MNT-")
    assert m1["asset_id"] == asset_id
    assert m1["is_upcoming"] is True
    assert m1["is_overdue"] is False

    # 2. Create Scheduled upcoming maintenance
    c2 = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": asset_id,
            "service_date": future_date,
            "next_service_date": next_cycle_date,
            "maintenance_type": "Preventive",
            "service_vendor": "SysCom Solutions",
            "technician": "Anita Patel",
            "maintenance_cost": 1500.0,
            "status": "Scheduled",
            "service_notes": "Upcoming BIOS and battery calibration",
        },
    )
    assert c2.status_code == 201, c2.text
    m2 = c2.json()
    assert m2["is_upcoming"] is True

    # 3. Create Overdue Scheduled maintenance (past service_date)
    c3 = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": asset_id,
            "service_date": past_due_date,
            "maintenance_type": "Corrective",
            "service_vendor": "Hardware Repair Hub",
            "technician": "Kiran Rao",
            "maintenance_cost": 4000.0,
            "status": "Scheduled",
            "service_notes": "Fan replacement missed SLA window",
        },
    )
    assert c3.status_code == 201, c3.text
    m3 = c3.json()
    assert m3["is_overdue"] is True
    assert m3["effective_status"] == "Overdue"

    # Verify overview summary derived from DB
    list_res = client.get("/api/maintenance", headers=headers)
    assert list_res.status_code == 200
    body = list_res.json()
    assert body["summary"]["total_records"] == 3
    assert body["summary"]["upcoming_maintenance"] == 2
    assert body["summary"]["overdue_maintenance"] == 1
    assert body["summary"]["completed_maintenance"] == 1
    assert body["summary"]["total_expenditure"] == 8000.0

    # Filter by status=Overdue
    overdue_res = client.get("/api/maintenance?status=Overdue", headers=headers)
    assert overdue_res.status_code == 200
    assert overdue_res.json()["total"] == 1
    assert overdue_res.json()["items"][0]["maintenance_id"] == m3["maintenance_id"]

    # Filter by maintenance_type=Corrective
    corr_res = client.get("/api/maintenance?maintenance_type=Corrective", headers=headers)
    assert corr_res.status_code == 200
    assert corr_res.json()["total"] == 1

    # Search by vendor
    search_res = client.get("/api/maintenance?search=SysCom", headers=headers)
    assert search_res.status_code == 200
    assert search_res.json()["total"] == 1

    # Get details + asset history
    detail_res = client.get(f"/api/maintenance/{m1['maintenance_id']}", headers=headers)
    assert detail_res.status_code == 200
    detail = detail_res.json()
    assert detail["asset"]["asset_id"] == asset_id
    assert len(detail["asset_history"]) == 3

    # Update overdue record to Completed -> overdue count drops to 0
    upd_res = client.put(
        f"/api/maintenance/{m3['maintenance_id']}",
        headers=headers,
        json={"status": "Completed", "maintenance_cost": 4250.0, "service_notes": "Fan replaced and tested"},
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["status"] == "Completed"
    assert upd_res.json()["is_overdue"] is False

    after_upd = client.get("/api/maintenance", headers=headers).json()
    assert after_upd["summary"]["overdue_maintenance"] == 0
    assert after_upd["summary"]["completed_maintenance"] == 2
    assert after_upd["summary"]["total_expenditure"] == 8250.0

    # Delete record m2 and verify count & audit log
    del_res = client.delete(f"/api/maintenance/{m2['maintenance_id']}", headers=headers)
    assert del_res.status_code == 200
    after_del = client.get("/api/maintenance", headers=headers).json()
    assert after_del["summary"]["total_records"] == 2

    with session_factory() as db:
        actions = [a.action for a in db.query(AuditLog).all()]
        assert "Maintenance record created" in actions
        assert "Maintenance record updated" in actions
        assert "Maintenance record deleted" in actions


def test_maintenance_validation_and_asset_state_guards():
    client, session_factory = make_test_app()
    headers = login_headers(client, "admin", "admin@assetmx.local")

    assets_res = client.get("/api/assets", headers=headers).json()["items"]
    active_asset_id = assets_res[0]["asset_id"]

    # Non-existent asset -> 404
    missing_res = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": "AST-DOES-NOT-EXIST",
            "service_date": "2026-10-10",
            "maintenance_type": "Preventive",
            "service_vendor": "Dell Care",
            "maintenance_cost": 500,
            "status": "Completed",
        },
    )
    assert missing_res.status_code == 404

    # next_service_date < service_date -> 422
    bad_dates = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": active_asset_id,
            "service_date": "2026-10-10",
            "next_service_date": "2026-10-01",
            "maintenance_type": "Preventive",
            "service_vendor": "Dell Care",
            "maintenance_cost": 500,
            "status": "Completed",
        },
    )
    assert bad_dates.status_code == 422

    # Negative cost -> 422
    neg_cost = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": active_asset_id,
            "service_date": "2026-10-10",
            "maintenance_type": "Preventive",
            "service_vendor": "Dell Care",
            "maintenance_cost": -10,
            "status": "Completed",
        },
    )
    assert neg_cost.status_code == 422

    # Disposed asset -> 409 Conflict
    client.put(f"/api/assets/{active_asset_id}", headers=headers, json={"status": "Disposed"})
    disposed_res = client.post(
        "/api/maintenance",
        headers=headers,
        json={
            "asset_id": active_asset_id,
            "service_date": "2026-10-10",
            "maintenance_type": "Corrective",
            "service_vendor": "Dell Care",
            "maintenance_cost": 100,
            "status": "Completed",
        },
    )
    assert disposed_res.status_code == 409


def test_administration_master_data_crud_validation_and_audit():
    client, session_factory = make_test_app()
    headers = login_headers(client, "admin", "admin@assetmx.local")

    # 1. Overview
    ov = client.get("/api/administration/overview", headers=headers)
    assert ov.status_code == 200
    assert ov.json()["total_departments"] >= 7
    assert ov.json()["total_categories"] >= 8
    assert ov.json()["total_locations"] >= 10

    # 2. Departments CRUD + duplicate rejection + in-use protection
    dept_create = client.post(
        "/api/administration/departments",
        headers=headers,
        json={"code": "RND", "name": "Research Lab", "cost_center": "CC-199", "budget_annual": 550000},
    )
    assert dept_create.status_code == 201
    dept_id = dept_create.json()["id"]

    # Duplicate code -> 409
    assert (
        client.post(
            "/api/administration/departments",
            headers=headers,
            json={"code": "RND", "name": "Another Dept"},
        ).status_code
        == 409
    )

    dept_upd = client.put(
        f"/api/administration/departments/{dept_id}",
        headers=headers,
        json={"name": "Research & Innovation", "budget_annual": 625000},
    )
    assert dept_upd.status_code == 200
    assert dept_upd.json()["name"] == "Research & Innovation"

    dept_toggle = client.patch(
        f"/api/administration/departments/{dept_id}/status",
        headers=headers,
        json={"is_active": False},
    )
    assert dept_toggle.status_code == 200
    assert dept_toggle.json()["is_active"] is False

    # Cannot delete in-use department (Engineering has users)
    depts = client.get("/api/administration/departments", headers=headers).json()["items"]
    eng_dept = next(d for d in depts if d["code"] == "ENG")
    assert client.delete(f"/api/administration/departments/{eng_dept['id']}", headers=headers).status_code == 409

    # Can delete unused RND dept
    assert client.delete(f"/api/administration/departments/{dept_id}", headers=headers).status_code == 200

    # 3. Categories CRUD + duplicate rejection
    cat_create = client.post(
        "/api/administration/categories",
        headers=headers,
        json={
            "code": "CAT-SEC",
            "name": "Security Appliances",
            "asset_class": "Non-Consumable",
            "sub_category": "Firewalls",
            "default_depreciation": "SLM (5 Years)",
        },
    )
    assert cat_create.status_code == 201
    cat_id = cat_create.json()["id"]
    assert (
        client.post(
            "/api/administration/categories",
            headers=headers,
            json={"code": "CAT-SEC", "name": "Dup Cat", "asset_class": "Non-Consumable"},
        ).status_code
        == 409
    )
    assert client.put(
        f"/api/administration/categories/{cat_id}",
        headers=headers,
        json={"sub_category": "Zero-Trust Hardware"},
    ).status_code == 200
    assert client.delete(f"/api/administration/categories/{cat_id}", headers=headers).status_code == 200

    # 4. Locations CRUD
    loc_create = client.post(
        "/api/administration/locations",
        headers=headers,
        json={
            "code": "LOC-WH9",
            "name": "South Campus Warehouse",
            "site_type": "Warehouse",
            "building": "Annex Z",
            "floor_or_zone": "Bay 9",
        },
    )
    assert loc_create.status_code == 201
    loc_id = loc_create.json()["id"]
    assert client.put(
        f"/api/administration/locations/{loc_id}",
        headers=headers,
        json={"building": "Annex Z-Prime"},
    ).status_code == 200
    assert client.delete(f"/api/administration/locations/{loc_id}", headers=headers).status_code == 200

    # 5. Settings Update + invalid validation
    settings_res = client.get("/api/administration/settings", headers=headers)
    assert settings_res.status_code == 200
    assert settings_res.json()["total"] >= 6

    bad_setting = client.put(
        "/api/administration/settings",
        headers=headers,
        json={"settings": [{"setting_key": "inventory.default_low_stock_threshold", "setting_value": -5}]},
    )
    assert bad_setting.status_code == 422

    good_setting = client.put(
        "/api/administration/settings",
        headers=headers,
        json={"settings": [{"setting_key": "inventory.default_low_stock_threshold", "setting_value": 25}]},
    )
    assert good_setting.status_code == 200
    updated_val = next(
        s["setting_value"]
        for s in good_setting.json()["items"]
        if s["setting_key"] == "inventory.default_low_stock_threshold"
    )
    assert updated_val == "25"

    with session_factory() as db:
        actions = {a.action for a in db.query(AuditLog).all()}
        assert "department.created" in actions
        assert "category.created" in actions
        assert "location.created" in actions
        assert "admin.settings_updated" in actions


def test_maintenance_and_administration_rbac_enforcement():
    client, _ = make_test_app()

    # Unauthenticated -> 401
    for path in [
        "/api/maintenance",
        "/api/administration/overview",
        "/api/administration/departments",
        "/api/administration/categories",
        "/api/administration/locations",
        "/api/administration/settings",
    ]:
        assert client.get(path).status_code == 401

    # Unauthorized roles -> 403
    for role, email in [
        ("employee", "employee@assetmx.local"),
        ("host", "host@assetmx.local"),
        ("guard", "guard@assetmx.local"),
        ("superadmin", "superadmin@assetmx.local"),
    ]:
        headers = login_headers(client, role, email)
        assert client.get("/api/maintenance", headers=headers).status_code == 403
        assert client.post(
            "/api/maintenance",
            headers=headers,
            json={
                "asset_id": "AST-1",
                "service_date": "2026-10-10",
                "maintenance_type": "Preventive",
                "service_vendor": "Vendor",
                "maintenance_cost": 100,
                "status": "Completed",
            },
        ).status_code == 403
        assert client.get("/api/administration/overview", headers=headers).status_code == 403
        assert client.get("/api/administration/departments", headers=headers).status_code == 403
        assert client.get("/api/administration/categories", headers=headers).status_code == 403
        assert client.get("/api/administration/locations", headers=headers).status_code == 403
        assert client.get("/api/administration/settings", headers=headers).status_code == 403
        assert client.put(
            "/api/administration/settings",
            headers=headers,
            json={"settings": [{"setting_key": "org.name", "setting_value": "Hack"}]},
        ).status_code == 403

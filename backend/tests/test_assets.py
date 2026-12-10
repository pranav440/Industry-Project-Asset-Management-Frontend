from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.deps import get_current_user
from app.models import (
    Asset,
    AssetMovement,
    AssetStatus,
    AssetValuation,
    AuditLog,
    Consumable,
    ConsumableIssue,
    ConsumableStockMovement,
    Maintenance,
    User,
    UserRole,
)
from app.routers.assets import router
from app.routers.consumables import router as consumables_router
from app.seed import DEMO_ASSETS, seed_demo_assets


def make_client(*, raise_server_exceptions: bool = True) -> tuple[TestClient, sessionmaker, object, object]:
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = sessionmaker(bind=engine)
    Base.metadata.create_all(engine)
    app = FastAPI()
    app.include_router(router)
    app.include_router(consumables_router)

    def db_override():
        with session_factory() as db:
            yield db

    admin = User(id=1, full_name="Admin", email="admin@example.com", employee_id="ADM001", role=UserRole.admin, password_hash="x")
    employee = User(id=2, full_name="Employee", email="employee@example.com", employee_id="EMP001", role=UserRole.employee, password_hash="x")
    app.dependency_overrides[get_db] = db_override
    app.dependency_overrides[get_current_user] = lambda: admin
    client = TestClient(app, raise_server_exceptions=raise_server_exceptions)
    return client, session_factory, admin, employee


def asset_payload(name: str = "Test Laptop", location: str = "HQ") -> dict[str, str]:
    return {
        "name": name,
        "category": "Hardware",
        "specification": "Laptop",
        "location": location,
        "custodian": "IT",
        "purchase_date": "2026-09-11",
        "vendor_name": "Vendor",
        "total_cost": "1000",
        "warranty_period": "3 Years",
    }


def test_admin_can_create_read_update_and_qr_is_persisted():
    client, _, _, _ = make_client()
    response = client.post("/api/assets", json=asset_payload())
    assert response.status_code == 201
    created = response.json()
    assert created["asset_id"].startswith("AST-")
    assert created["qr_code_value"].startswith("assetmx:")
    assert created["qr_code_data_url"].startswith("data:image/png;base64,")

    asset_id = created["asset_id"]
    assert client.get(f"/api/assets/{asset_id}").json()["qr_code_value"] == created["qr_code_value"]
    updated = client.put(f"/api/assets/{asset_id}", json={"status": "In Maintenance"})
    assert updated.status_code == 200
    assert updated.json()["status"] == "In Maintenance"


def test_auth_errors_and_invalid_asset_requests():
    client, _, _, employee = make_client()
    client.app.dependency_overrides.pop(get_current_user)
    assert client.get("/api/assets").status_code == 401
    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.get("/api/assets").status_code == 403
    client.app.dependency_overrides[get_current_user] = lambda: User(
        id=1, full_name="Admin", email="admin@example.com", employee_id="ADM001", role=UserRole.admin, password_hash="x"
    )
    assert client.get("/api/assets/not-found").status_code == 404
    assert client.post("/api/assets", json={"name": "incomplete"}).status_code == 422


def test_filters_search_pagination_and_unique_ids():
    client, _, _, _ = make_client()
    first = client.post("/api/assets", json=asset_payload()).json()
    second = client.post("/api/assets", json=asset_payload("Second Laptop", "Remote")).json()
    assert first["asset_id"] != second["asset_id"]

    filtered = client.get("/api/assets", params={"location": "HQ", "custodian": "IT", "category": "Hardware", "search": "Laptop", "page_size": 1})
    assert filtered.status_code == 200
    body = filtered.json()
    assert body["total"] == 1
    assert body["total_pages"] == 1
    assert body["items"][0]["asset_id"] == first["asset_id"]


def test_demo_asset_seed_is_idempotent():
    client, session_factory, _, _ = make_client()
    with session_factory() as db:
        seed_demo_assets(db)
        seed_demo_assets(db)
        assets = db.query(Asset).all()
        assert len(assets) == len(DEMO_ASSETS)
        assert len({asset.asset_id for asset in assets}) == len(DEMO_ASSETS)
        assert all(asset.qr_code_data_url.startswith("data:image/png;base64,") for asset in assets)


def test_admin_transfer_persists_history_and_preserves_current_assignment():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    response = client.post(
        f"/api/assets/{created['asset_id']}/transfer",
        json={"destination_location": "Regional Annex", "new_custodian": "Operations", "qr_code": created["qr_code_value"]},
    )

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["movement"]["movement_id"].startswith("TRF-")
    assert body["movement"]["from_location"] == "HQ"
    assert body["movement"]["to_location"] == "Regional Annex"
    assert body["movement"]["reason"] is None
    assert body["movement"]["status"] == "In Transit"
    assert body["asset"]["status"] == "In Transit"
    assert body["asset"]["location"] == "HQ"
    assert body["asset"]["custodian"] == "IT"

    detail = client.get(f"/api/assets/{created['asset_id']}")
    assert detail.status_code == 200
    detail_body = detail.json()
    assert len(detail_body["movement_history"]) == 1
    assert len(detail_body["audit_history"]) == 1
    assert detail_body["audit_history"][0]["movement_id"] == body["movement"]["movement_id"]

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=created["asset_id"]).one()
        assert db.query(AssetMovement).filter_by(asset_id=asset.id).count() == 1
        assert db.query(AuditLog).filter_by(asset_id=asset.id).count() == 1


def test_transfer_validation_authorization_and_active_conflict():
    client, session_factory, _, employee = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    asset_id = created["asset_id"]

    assert client.post(f"/api/assets/{asset_id}/transfer", json={"new_custodian": "Ops"}).status_code == 422
    assert client.post(f"/api/assets/{asset_id}/transfer", json={"destination_location": "HQ"}).status_code == 422
    assert client.post(f"/api/assets/{asset_id}/transfer", json={"destination_location": "HQ", "new_custodian": "Ops"}).status_code == 422

    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.post(
        f"/api/assets/{asset_id}/transfer",
        json={"destination_location": "Remote", "new_custodian": "Ops", "qr_code": created["qr_code_value"]},
    ).status_code == 403
    client.app.dependency_overrides[get_current_user] = lambda: User(
        id=1, full_name="Admin", email="admin@example.com", employee_id="ADM001", role=UserRole.admin, password_hash="x"
    )

    first = client.post(
        f"/api/assets/{asset_id}/transfer",
        json={"destination_location": "Remote", "new_custodian": "Ops", "transfer_reason": "Project move", "qr_code": created["qr_code_value"]},
    )
    assert first.status_code == 201
    assert first.json()["movement"]["reason"] == "Project move"
    second = client.post(
        f"/api/assets/{asset_id}/transfer",
        json={"destination_location": "Warehouse", "new_custodian": "Facilities", "qr_code": created["qr_code_value"]},
    )
    assert second.status_code == 409

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=asset_id).one()
        assert asset.status.value == "In Transit"
        assert asset.location == "HQ"
        assert asset.custodian == "IT"
        assert db.query(AssetMovement).filter_by(asset_id=asset.id).count() == 1
        assert db.query(AuditLog).filter_by(asset_id=asset.id).count() == 1


def test_unauthenticated_disposed_and_missing_transfer_assets():
    client, session_factory, _, _ = make_client()
    client.app.dependency_overrides.pop(get_current_user)
    assert client.post(
        "/api/assets/AST-MISSING/transfer",
        json={"destination_location": "Remote", "new_custodian": "Ops", "qr_code": "assetmx:AST-MISSING"},
    ).status_code == 401

    client.app.dependency_overrides[get_current_user] = lambda: User(
        id=1, full_name="Admin", email="admin@example.com", employee_id="ADM001", role=UserRole.admin, password_hash="x"
    )
    assert client.post(
        "/api/assets/AST-MISSING/transfer",
        json={"destination_location": "Remote", "new_custodian": "Ops", "qr_code": "assetmx:AST-MISSING"},
    ).status_code == 404

    disposed = client.post("/api/assets", json=asset_payload("Disposed Laptop")).json()
    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=disposed["asset_id"]).one()
        asset.status = AssetStatus.disposed
        db.commit()
    assert client.post(
        f"/api/assets/{disposed['asset_id']}/transfer",
        json={"destination_location": "Remote", "new_custodian": "Ops", "qr_code": disposed["qr_code_value"]},
    ).status_code == 409


def test_transfer_transaction_rolls_back_on_movement_persistence_failure(monkeypatch):
    client, session_factory, _, _ = make_client(raise_server_exceptions=False)
    created = client.post("/api/assets", json=asset_payload()).json()
    other = client.post("/api/assets", json=asset_payload("Other Laptop", "Remote")).json()
    with session_factory() as db:
        other_asset = db.query(Asset).filter_by(asset_id=other["asset_id"]).one()
        db.add(AssetMovement(
            asset_id=other_asset.id,
            movement_id="TRF-COLLISION",
            from_location="Remote",
            to_location="Warehouse",
            from_custodian="IT",
            to_custodian="Ops",
            status="In Transit",
            initiated_by_user_id=1,
        ))
        db.commit()

    class FixedUuid:
        hex = "COLLISION"

    import app.routers.assets as assets_router
    monkeypatch.setattr(assets_router.uuid, "uuid4", lambda: FixedUuid())
    response = client.post(
        f"/api/assets/{created['asset_id']}/transfer",
        json={"destination_location": "Remote", "new_custodian": "Ops", "qr_code": created["qr_code_value"]},
    )
    assert response.status_code == 500

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=created["asset_id"]).one()
        assert asset.status == AssetStatus.active
        assert db.query(AssetMovement).filter_by(asset_id=asset.id).count() == 0
        assert db.query(AuditLog).filter_by(asset_id=asset.id).count() == 0


def maintenance_payload(**overrides) -> dict:
    payload = {
        "service_date": "2026-09-19",
        "maintenance_type": "Preventive",
        "service_vendor": "Dell Care Services",
        "technician": "Ramesh Sharma",
        "maintenance_cost": 2400,
        "service_notes": "Hardware diagnostics completed.",
    }
    payload.update(overrides)
    return payload


def test_maintenance_get_empty_and_invalid_asset():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    response = client.get(f"/api/assets/{created['asset_id']}/maintenance")
    assert response.status_code == 200
    assert response.json() == []
    assert client.get("/api/assets/AST-MISSING/maintenance").status_code == 404


def test_maintenance_create_types_optional_fields_and_persistence():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    asset_id = created["asset_id"]

    preventive = client.post(f"/api/assets/{asset_id}/maintenance", json=maintenance_payload(maintenance_cost=0))
    assert preventive.status_code == 201, preventive.text
    preventive_body = preventive.json()
    assert preventive_body["maintenance_id"].startswith("MNT-")
    assert preventive_body["status"] == "Completed"
    assert preventive_body["maintenance_cost"] == 0

    corrective = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(
            maintenance_type="Corrective",
            technician=None,
            service_notes=None,
            maintenance_cost=125.5,
        ),
    )
    assert corrective.status_code == 201, corrective.text
    corrective_body = corrective.json()
    assert corrective_body["maintenance_type"] == "Corrective"
    assert corrective_body["technician"] is None
    assert corrective_body["service_notes"] is None
    assert corrective_body["maintenance_id"] != preventive_body["maintenance_id"]

    records = client.get(f"/api/assets/{asset_id}/maintenance").json()
    assert len(records) == 2
    assert {record["maintenance_id"] for record in records} == {
        preventive_body["maintenance_id"], corrective_body["maintenance_id"]
    }
    detail = client.get(f"/api/assets/{asset_id}").json()
    assert len(detail["maintenance_history"]) == 2
    assert detail["maintenance_history"][0]["id"] in {
        preventive_body["maintenance_id"], corrective_body["maintenance_id"]
    }

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=asset_id).one()
        assert db.query(Maintenance).filter_by(asset_id=asset.id).count() == 2


def test_maintenance_validation_authentication_and_required_fields():
    client, _, _, employee = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    path = f"/api/assets/{created['asset_id']}/maintenance"

    assert client.post(path, json=maintenance_payload(maintenance_type="Emergency")).status_code == 422
    assert client.post(path, json=maintenance_payload(maintenance_cost=-1)).status_code == 422
    assert client.post(path, json={"service_date": "2026-09-19"}).status_code == 422
    assert client.post(path, json=maintenance_payload(service_vendor="   ")).status_code == 422

    client.app.dependency_overrides.pop(get_current_user)
    assert client.get(path).status_code == 401
    assert client.post(path, json=maintenance_payload()).status_code == 401

    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.get(path).status_code == 403
    assert client.post(path, json=maintenance_payload()).status_code == 403


def test_maintenance_audit_contains_actor_asset_and_reference():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    response = client.post(
        f"/api/assets/{created['asset_id']}/maintenance",
        json=maintenance_payload(),
    )
    assert response.status_code == 201
    maintenance_id = response.json()["maintenance_id"]

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=created["asset_id"]).one()
        audit = db.query(AuditLog).filter_by(asset_id=asset.id).one()
        assert audit.action == "Maintenance record created"
        assert audit.asset_identifier == created["asset_id"]
        assert audit.actor_user_id == 1
        assert audit.movement_id is None
        assert audit.after_state["maintenance_id"] == maintenance_id


def test_maintenance_and_audit_are_atomic_when_audit_creation_fails(monkeypatch):
    client, session_factory, _, _ = make_client(raise_server_exceptions=False)
    created = client.post("/api/assets", json=asset_payload()).json()

    import app.routers.assets as assets_router

    def fail_audit(*_args, **_kwargs):
        raise RuntimeError("audit insert failed")

    monkeypatch.setattr(assets_router, "AuditLog", fail_audit)
    response = client.post(
        f"/api/assets/{created['asset_id']}/maintenance",
        json=maintenance_payload(),
    )
    assert response.status_code == 500

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=created["asset_id"]).one()
        assert db.query(Maintenance).filter_by(asset_id=asset.id).count() == 0
        assert db.query(AuditLog).filter_by(asset_id=asset.id).count() == 0


def test_maintenance_with_atomic_asset_status_transition():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    asset_id = created["asset_id"]

    # Transition asset to "In Maintenance" first
    client.put(f"/api/assets/{asset_id}", json={"status": "In Maintenance"})
    assert client.get(f"/api/assets/{asset_id}").json()["status"] == "In Maintenance"

    # Create maintenance record and transition asset_status back to "Active" atomically
    response = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(asset_status="Active"),
    )
    assert response.status_code == 201
    body = response.json()
    assert body["asset_status"] == "Active"

    # Verify asset is now Active
    asset_detail = client.get(f"/api/assets/{asset_id}").json()
    assert asset_detail["status"] == "Active"

    # Verify audit log recorded atomic transition
    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=asset_id).one()
        audit = (
            db.query(AuditLog)
            .filter_by(asset_id=asset.id, action="Maintenance record created")
            .one()
        )
        assert audit.before_state["asset_status"] == "In Maintenance"
        assert audit.after_state["asset_status"] == "Active"
        assert audit.after_state["maintenance_id"] == body["maintenance_id"]


def test_maintenance_rejection_when_asset_not_in_maintenance():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    asset_id = created["asset_id"]

    # Current status is "Active", not "In Maintenance" -> 409 Conflict
    res_active = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(asset_status="Active"),
    )
    assert res_active.status_code == 409
    assert "Asset must be In Maintenance to transition status to Active" in res_active.json()["detail"]

    # Transition to "Disposed" -> 409 Conflict
    client.put(f"/api/assets/{asset_id}", json={"status": "Disposed"})
    res_disposed = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(asset_status="Active"),
    )
    assert res_disposed.status_code == 409
    assert "Asset must be In Maintenance to transition status to Active" in res_disposed.json()["detail"]

    # Transition to "In Maintenance", but pass unsupported target status (e.g. "Disposed") -> 409 Conflict
    client.put(f"/api/assets/{asset_id}", json={"status": "In Maintenance"})
    res_unsupported = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(asset_status="Disposed"),
    )
    assert res_unsupported.status_code == 409
    assert "Only Active status transition is supported" in res_unsupported.json()["detail"]


def test_maintenance_creation_without_asset_status_change():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    asset_id = created["asset_id"]

    # 1. Asset is Active, no asset_status provided -> status remains Active
    res1 = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(),
    )
    assert res1.status_code == 201
    assert client.get(f"/api/assets/{asset_id}").json()["status"] == "Active"

    # 2. Asset is In Maintenance, no asset_status provided -> status remains In Maintenance
    client.put(f"/api/assets/{asset_id}", json={"status": "In Maintenance"})
    res2 = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(),
    )
    assert res2.status_code == 201
    assert client.get(f"/api/assets/{asset_id}").json()["status"] == "In Maintenance"


def test_maintenance_no_partial_db_changes_after_rejection():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload()).json()
    asset_id = created["asset_id"]

    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=asset_id).one()
        initial_maint_count = db.query(Maintenance).filter_by(asset_id=asset.id).count()
        initial_audit_count = db.query(AuditLog).filter_by(asset_id=asset.id, action="Maintenance record created").count()

    # Attempt rejected operation
    rejected_res = client.post(
        f"/api/assets/{asset_id}/maintenance",
        json=maintenance_payload(asset_status="Active"),
    )
    assert rejected_res.status_code == 409

    # Verify no partial records created and status preserved
    with session_factory() as db:
        asset = db.query(Asset).filter_by(asset_id=asset_id).one()
        assert db.query(Maintenance).filter_by(asset_id=asset.id).count() == initial_maint_count
        assert db.query(AuditLog).filter_by(asset_id=asset.id, action="Maintenance record created").count() == initial_audit_count
        assert asset.status == AssetStatus.active


def consumable_payload(**overrides) -> dict:
    payload = {
        "name": "Cyan Dye Ink Cartridge",
        "category": "Printing & Inks",
        "batch_id": "BAT-2026-09A",
        "location": "Admin Store",
        "initial_stock": 50,
        "threshold": 10,
        "expiry_date": "2027-01-31",
    }
    payload.update(overrides)
    return payload


def test_consumable_crud_and_initial_inward():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/consumables", json=consumable_payload())
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["consumable_id"].startswith("CON-")
    assert body["available_stock"] == 50
    assert body["batch_quantity"] == 50
    assert body["stock_status"] == "In Stock"
    assert len(body["movement_ledger"]) == 1
    assert body["movement_ledger"][0]["operation_type"] == "Initial Inward / Batch Receipt"
    consumable_id = body["consumable_id"]

    listed = client.get("/api/consumables", params={"search": "Cyan", "category": "Printing & Inks", "location": "Admin Store"})
    assert listed.status_code == 200
    assert listed.json()["total"] == 1
    assert listed.json()["items"][0]["consumable_id"] == consumable_id

    updated = client.put(
        f"/api/consumables/{consumable_id}",
        json={"name": "Updated Cyan Cartridge", "threshold": 20},
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Updated Cyan Cartridge"
    assert updated.json()["threshold"] == 20
    assert updated.json()["available_stock"] == 50

    detail = client.get(f"/api/consumables/{consumable_id}")
    assert detail.status_code == 200
    assert len(detail.json()["movement_ledger"]) == 1

    with session_factory() as db:
        record = db.query(Consumable).filter_by(consumable_id=consumable_id).one()
        assert db.query(ConsumableStockMovement).filter_by(consumable_id=record.id).count() == 1
        assert db.query(AuditLog).filter_by(consumable_id=record.id).count() == 2


def test_consumable_stock_adjustments_and_filters():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/consumables", json=consumable_payload(initial_stock=10, threshold=10)).json()
    consumable_id = created["consumable_id"]

    positive = client.post(
        f"/api/consumables/{consumable_id}/stock",
        json={"operation_type": "Initial Inward / Batch Receipt", "delta_quantity": 5, "reference": "Restock"},
    )
    assert positive.status_code == 200
    assert positive.json()["available_stock"] == 15
    assert positive.json()["movement_ledger"][0]["post_balance"] == 15

    negative = client.post(
        f"/api/consumables/{consumable_id}/stock",
        json={"operation_type": "Stock Adjustment / Correction", "delta_quantity": -3},
    )
    assert negative.status_code == 200
    assert negative.json()["available_stock"] == 12
    assert negative.json()["stock_status"] == "In Stock"

    assert client.post(
        f"/api/consumables/{consumable_id}/stock",
        json={"operation_type": "Stock Adjustment / Correction", "delta_quantity": 0},
    ).status_code == 422
    assert client.post(
        f"/api/consumables/{consumable_id}/stock",
        json={"operation_type": "Stock Adjustment / Correction", "delta_quantity": -100},
    ).status_code == 409

    low = client.post("/api/consumables", json=consumable_payload(name="Low Item", initial_stock=2, threshold=5, batch_id="BAT-LOW")).json()
    assert client.get("/api/consumables", params={"status": "Low Stock"}).json()["total"] == 1
    assert client.get("/api/consumables", params={"expiry": "upcoming"}).status_code == 200
    assert client.get("/api/consumables", params={"page": 1, "page_size": 1}).json()["page_size"] == 1

    with session_factory() as db:
        record = db.query(Consumable).filter_by(consumable_id=consumable_id).one()
        assert record.available_stock == 12
        assert db.query(ConsumableStockMovement).filter_by(consumable_id=record.id).count() == 3
        assert db.query(AuditLog).filter_by(consumable_id=record.id).count() == 3
        assert low["stock_status"] == "Low Stock"


def test_consumable_issue_persists_issue_movement_and_audit():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/consumables", json=consumable_payload(initial_stock=10)).json()
    consumable_id = created["consumable_id"]

    issued = client.post(
        f"/api/consumables/{consumable_id}/issue",
        json={"quantity": 4, "request_reference": "REQ-PRN-8821"},
    )
    assert issued.status_code == 200, issued.text
    body = issued.json()
    assert body["available_stock"] == 6
    assert body["issue_history"][0]["quantity"] == 4
    assert body["issue_history"][0]["remaining_stock"] == 6
    assert body["movement_ledger"][0]["operation_type"] == "Disbursement / Issue"
    assert body["movement_ledger"][0]["delta_quantity"] == -4
    assert body["movement_ledger"][0]["post_balance"] == 6

    assert client.post(f"/api/consumables/{consumable_id}/issue", json={"quantity": 7}).status_code == 409
    assert client.post(f"/api/consumables/{consumable_id}/issue", json={"quantity": 0}).status_code == 422
    assert client.post(f"/api/consumables/{consumable_id}/issue", json={"quantity": -1}).status_code == 422

    with session_factory() as db:
        record = db.query(Consumable).filter_by(consumable_id=consumable_id).one()
        assert record.available_stock == 6
        assert db.query(ConsumableIssue).filter_by(consumable_id=record.id).count() == 1
        assert db.query(ConsumableStockMovement).filter_by(consumable_id=record.id).count() == 2
        audits = db.query(AuditLog).filter_by(consumable_id=record.id).all()
        assert any(audit.action == "Consumable issued" for audit in audits)


def test_consumable_authorization_missing_and_invalid_records():
    client, _, _, employee = make_client()
    client.app.dependency_overrides.pop(get_current_user)
    assert client.get("/api/consumables").status_code == 401
    assert client.post("/api/consumables", json=consumable_payload()).status_code == 401

    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.get("/api/consumables").status_code == 403
    assert client.post("/api/consumables", json=consumable_payload()).status_code == 403

    client.app.dependency_overrides[get_current_user] = lambda: User(
        id=1, full_name="Admin", email="admin@example.com", employee_id="ADM001", role=UserRole.admin, password_hash="x"
    )
    assert client.get("/api/consumables/CON-MISSING").status_code == 404
    assert client.put("/api/consumables/CON-MISSING", json={"name": "x"}).status_code == 404
    assert client.post("/api/consumables/CON-MISSING/stock", json={"operation_type": "Stock Adjustment / Correction", "delta_quantity": 1}).status_code == 404
    assert client.post("/api/consumables/CON-MISSING/issue", json={"quantity": 1}).status_code == 404


def test_consumable_audit_failure_rolls_back(monkeypatch):
    client, session_factory, _, _ = make_client(raise_server_exceptions=False)
    import app.routers.consumables as consumables_router

    monkeypatch.setattr(consumables_router, "_audit", lambda **_kwargs: (_ for _ in ()).throw(RuntimeError("audit failed")))
    response = client.post("/api/consumables", json=consumable_payload())
    assert response.status_code == 500
    with session_factory() as db:
        assert db.query(Consumable).count() == 0
        assert db.query(ConsumableStockMovement).count() == 0
        assert db.query(AuditLog).count() == 0


def test_admin_records_valid_valuation_generates_id_and_returns_201():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Valued Laptop")).json()
    asset_id = created["asset_id"]

    # Record valuation update with client attempting to supply valuation_id
    payload = {
        "valuation_id": "SPOOFED-VAL-999",
        "effective_date": "2026-10-26",
        "new_recorded_value": 850.50,
        "formula_used": "Straight Line (10% p.a.)",
        "notes": "Annual depreciation review",
        "reference": "DOC-FIN-2026-01",
    }
    response = client.post(f"/api/assets/{asset_id}/valuations", json=payload)
    assert response.status_code == 201
    val = response.json()

    # Backend generated valuation ID and ignored spoofed ID
    assert val["valuation_id"].startswith("VAL-")
    assert val["valuation_id"] != "SPOOFED-VAL-999"
    assert val["id"] == val["valuation_id"]
    assert val["asset_id"] == asset_id
    assert val["assetId"] == asset_id
    assert val["effective_date"] == "2026-10-26"
    assert val["effectiveDate"] == "2026-10-26"
    assert val["previous_value"] == 1000.0  # Initial baseline from total_cost="1000"
    assert val["previousValue"] == 1000.0
    assert val["new_recorded_value"] == 850.50
    assert val["newRecordedValue"] == 850.50
    assert val["formula_used"] == "Straight Line (10% p.a.)"
    assert val["notes"] == "Annual depreciation review"
    assert val["reference"] == "DOC-FIN-2026-01"
    assert "Admin" in val["updated_by"]
    assert val["updatedBy"] == val["updated_by"]
    assert val["recorded_at"] is not None
    assert val["recordedAt"] is not None

    with session_factory() as db:
        row = db.query(AssetValuation).filter_by(valuation_id=val["valuation_id"]).one()
        assert row.asset_id == asset_id
        assert float(row.new_recorded_value) == 850.50
        assert float(row.previous_value) == 1000.0


def test_previous_value_derived_by_backend_and_cannot_be_spoofed():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Spoof Test Server")).json()
    asset_id = created["asset_id"]

    # First valuation: client attempts to spoof previous_value to 999999
    res1 = client.post(
        f"/api/assets/{asset_id}/valuations",
        json={
            "effective_date": "2026-10-01",
            "new_recorded_value": 800.00,
            "previous_value": 999999.00,
            "previousValue": 999999.00,
            "formula_used": "Straight Line",
            "notes": "First adjustment",
        },
    )
    assert res1.status_code == 201
    val1 = res1.json()
    # Spoofed previous value is ignored, derived from total_cost="1000"
    assert val1["previous_value"] == 1000.0
    assert val1["new_recorded_value"] == 800.0

    # Second valuation: client attempts to spoof previous_value again
    res2 = client.post(
        f"/api/assets/{asset_id}/valuations",
        json={
            "effective_date": "2026-10-15",
            "new_recorded_value": 650.00,
            "previous_value": 444444.00,
            "notes": "Second adjustment",
        },
    )
    assert res2.status_code == 201
    val2 = res2.json()
    # Spoofed previous value is ignored, derived from previous valuation new_recorded_value (800.0)
    assert val2["previous_value"] == 800.0
    assert val2["new_recorded_value"] == 650.0


def test_valuation_history_retrieval_and_preserves_multiple_entries():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Ledger Laptop")).json()
    asset_id = created["asset_id"]

    # 1. Empty ledger returns empty list and default summary
    empty_res = client.get(f"/api/assets/{asset_id}/valuations")
    assert empty_res.status_code == 200
    empty_body = empty_res.json()
    assert empty_body["total"] == 0
    assert empty_body["items"] == []
    assert empty_body["summary"]["original_acquisition_cost"] == "₹1,000"
    assert empty_body["summary"]["current_recorded_value"] == "₹1,000"
    assert empty_body["summary"]["last_valuation_update"] is None

    # 2. Record 2 entries
    client.post(
        f"/api/assets/{asset_id}/valuations",
        json={
            "effective_date": "2026-08-01",
            "new_recorded_value": 850,
            "formula_used": "Straight Line",
            "notes": "Entry 1",
            "reference": "REF-1",
        },
    )
    client.post(
        f"/api/assets/{asset_id}/valuations",
        json={
            "effective_date": "2026-09-01",
            "new_recorded_value": 720,
            "formula_used": "Straight Line",
            "notes": "Entry 2",
            "reference": "REF-2",
        },
    )

    # 3. Retrieve history - should contain both entries, newest first
    hist_res = client.get(f"/api/assets/{asset_id}/valuations")
    assert hist_res.status_code == 200
    hist_body = hist_res.json()
    assert hist_body["total"] == 2
    assert len(hist_body["items"]) == 2
    # Newest entry first
    assert hist_body["items"][0]["effective_date"] == "2026-09-01"
    assert hist_body["items"][0]["new_recorded_value"] == 720.0
    assert hist_body["items"][1]["effective_date"] == "2026-08-01"
    assert hist_body["items"][1]["new_recorded_value"] == 850.0
    # Summary reflects latest state
    assert hist_body["summary"]["current_recorded_value"] == "₹720"
    assert hist_body["summary"]["last_valuation_update"] == "2026-09-01"
    assert hist_body["summary"]["original_acquisition_cost"] == "₹1,000"


def test_original_acquisition_cost_remains_unchanged():
    client, session_factory, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Cost Invariance Asset")).json()
    asset_id = created["asset_id"]
    original_cost = created["total_cost"]

    # Record valuation
    client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 350.00, "notes": "Write-down"},
    )

    # Check asset details
    detail = client.get(f"/api/assets/{asset_id}").json()
    assert detail["total_cost"] == original_cost

    with session_factory() as db:
        row = db.query(Asset).filter_by(asset_id=asset_id).one()
        assert row.total_cost == original_cost


def test_valuation_missing_asset_returns_404():
    client, _, _, _ = make_client()
    assert client.get("/api/assets/AST-DOESNOTEXIST/valuations").status_code == 404
    assert client.post(
        "/api/assets/AST-DOESNOTEXIST/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 500, "notes": "n"},
    ).status_code == 404


def test_valuation_auth_and_permissions():
    client, _, _, employee = make_client()
    created = client.post("/api/assets", json=asset_payload("Auth Asset")).json()
    asset_id = created["asset_id"]

    # Unauthenticated
    client.app.dependency_overrides.pop(get_current_user)
    assert client.get(f"/api/assets/{asset_id}/valuations").status_code == 401
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 500, "notes": "n"},
    ).status_code == 401

    # Non-admin (Employee)
    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.get(f"/api/assets/{asset_id}/valuations").status_code == 403
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 500, "notes": "n"},
    ).status_code == 403


def test_valuation_numeric_and_date_validation():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Validation Asset")).json()
    asset_id = created["asset_id"]

    # Negative value
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": -100, "notes": "Negative"},
    ).status_code == 422

    # NaN / Infinity
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": "NaN", "notes": "NaN"},
    ).status_code == 422
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": "Infinity", "notes": "Inf"},
    ).status_code == 422
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": "-Infinity", "notes": "-Inf"},
    ).status_code == 422

    # Malformed numeric input
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": "abc_not_a_number", "notes": "Bad"},
    ).status_code == 422

    # Invalid date
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "invalid-date", "new_recorded_value": 500, "notes": "Bad Date"},
    ).status_code == 422

    # Missing notes
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 500},
    ).status_code == 422
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 500, "notes": ""},
    ).status_code == 422


def test_valuation_optional_fields_and_currency_normalization():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Optional Asset")).json()
    asset_id = created["asset_id"]

    # String with currency symbol and commas should normalize cleanly
    res = client.post(
        f"/api/assets/{asset_id}/valuations",
        json={
            "effectiveDate": "2026-10-26",
            "newRecordedValue": "₹1,250.75",
            "notes": "Normalized currency string",
            # formulaUsed and reference omitted
        },
    )
    assert res.status_code == 201
    val = res.json()
    assert val["new_recorded_value"] == 1250.75
    assert val["formula_used"] is None
    assert val["reference"] is None

    # Length limits
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 100, "notes": "x" * 2001},
    ).status_code == 422
    assert client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 100, "notes": "n", "formula_used": "f" * 256},
    ).status_code == 422


def test_valuation_audit_logging():
    client, session_factory, admin, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Audit Valuation Asset")).json()
    asset_id = created["asset_id"]

    res = client.post(
        f"/api/assets/{asset_id}/valuations",
        json={
            "effective_date": "2026-10-26",
            "new_recorded_value": 900.00,
            "formula_used": "Reducing Balance",
            "notes": "Audit verification note",
            "reference": "AUD-REF-101",
        },
    )
    assert res.status_code == 201
    val_id = res.json()["valuation_id"]

    with session_factory() as db:
        audit = db.query(AuditLog).filter_by(action="asset_valuation_recorded", asset_identifier=asset_id).first()
        assert audit is not None
        assert audit.actor_user_id == admin.id
        assert audit.before_state["valuation"] == 1000.0
        assert audit.after_state["valuation"] == 900.0
        assert audit.after_state["valuation_id"] == val_id
        assert audit.metadata_json["formula_used"] == "Reducing Balance"
        assert audit.metadata_json["reference"] == "AUD-REF-101"
        assert audit.metadata_json["notes"] == "Audit verification note"

    # Also appears in Asset detail audit_history
    detail = client.get(f"/api/assets/{asset_id}").json()
    assert any(a["action"] == "asset_valuation_recorded" for a in detail["audit_history"])


def test_valuation_transaction_rollback_on_failure(monkeypatch):
    client, session_factory, _, _ = make_client(raise_server_exceptions=False)
    created = client.post("/api/assets", json=asset_payload("Rollback Asset")).json()
    asset_id = created["asset_id"]

    # Simulate commit failure
    from sqlalchemy.orm import Session
    original_commit = Session.commit

    def failing_commit(self):
        # Fail if committing an AssetValuation
        if any(isinstance(obj, AssetValuation) for obj in self.new):
            raise RuntimeError("Simulated DB transaction failure")
        return original_commit(self)

    monkeypatch.setattr(Session, "commit", failing_commit)

    response = client.post(
        f"/api/assets/{asset_id}/valuations",
        json={"effective_date": "2026-10-26", "new_recorded_value": 750, "notes": "Will fail"},
    )
    assert response.status_code == 500

    # Ensure no partial rows exist in asset_valuations or audit_logs
    with session_factory() as db:
        assert db.query(AssetValuation).filter_by(asset_id=asset_id).count() == 0
        assert db.query(AuditLog).filter_by(action="asset_valuation_recorded", asset_identifier=asset_id).count() == 0


def test_valuation_sequential_locking_and_consistency():
    client, _, _, _ = make_client()
    created = client.post("/api/assets", json=asset_payload("Locking Asset")).json()
    asset_id = created["asset_id"]

    # Run three sequential valuations
    values = [900.00, 800.00, 700.00]
    expected_previous = [1000.00, 900.00, 800.00]

    for val, exp_prev in zip(values, expected_previous, strict=False):
        res = client.post(
            f"/api/assets/{asset_id}/valuations",
            json={"effective_date": "2026-10-26", "new_recorded_value": val, "notes": f"Step {val}"},
        )
        assert res.status_code == 201
        assert res.json()["previous_value"] == exp_prev
        assert res.json()["new_recorded_value"] == val

    # Verify final ledger has 3 items with exact sequence
    hist = client.get(f"/api/assets/{asset_id}/valuations").json()
    assert hist["total"] == 3
    assert [item["new_recorded_value"] for item in hist["items"]] == [700.00, 800.00, 900.00]


def test_admin_list_assets_status_and_filters_tolerance():
    client, _, _, _ = make_client()
    first = client.post("/api/assets", json=asset_payload("Asset Alpha", "HQ")).json()
    second = client.post("/api/assets", json=asset_payload("Asset Beta", "Remote")).json()
    client.put(f"/api/assets/{second['asset_id']}", json={"status": "In Maintenance"})

    # Empty status and "All" status should not cause 422
    res_empty = client.get("/api/assets", params={"status": ""})
    assert res_empty.status_code == 200
    assert res_empty.json()["total"] >= 2

    res_all = client.get("/api/assets", params={"status": "All"})
    assert res_all.status_code == 200
    assert res_all.json()["total"] >= 2

    # Status filter active
    res_active = client.get("/api/assets", params={"status": "Active"})
    assert res_active.status_code == 200
    assert any(a["asset_id"] == first["asset_id"] for a in res_active.json()["items"])
    assert not any(a["asset_id"] == second["asset_id"] for a in res_active.json()["items"])

    # Status filter in maintenance
    res_maint = client.get("/api/assets", params={"status": "In Maintenance"})
    assert res_maint.status_code == 200
    assert any(a["asset_id"] == second["asset_id"] for a in res_maint.json()["items"])
    assert not any(a["asset_id"] == first["asset_id"] for a in res_maint.json()["items"])


def test_enriched_asset_qr_payload_and_scan_lookup():
    from datetime import date
    from app.models import GatePass, GatePassStatus, GatePassType
    from app.routers.gate_passes import router as gate_passes_router

    client, session_factory, _, _ = make_client()
    client.app.include_router(gate_passes_router)

    create_res = client.post(
        "/api/assets",
        json={
            **asset_payload("Dell Latitude 5540", "HR Room"),
            "custodian": "Priya Nair",
            "custodian_id": "EMP001",
            "custodian_designation": "HR Manager",
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    asset_id = created["asset_id"]
    qr_token = created["qr_code_value"]
    qr_payload = created["qr_payload_text"]

    assert created["qr_code_data_url"].startswith("data:image/png;base64,")
    assert f"Asset ID: {asset_id}" in qr_payload
    assert "Assigned Person ID: EMP001" in qr_payload
    assert "Asset Name: Dell Latitude 5540" in qr_payload
    assert "Assigned Person: Priya Nair — HR Manager" in qr_payload
    assert "Assigned Location: HR Room" in qr_payload
    assert f"Verification Token: {qr_token}" in qr_payload

    # 1. Scanning the full multi-line payload resolves all 5 fields cleanly
    scan_multi = client.post("/api/assets/scan-qr", json={"qr_code": qr_payload})
    assert scan_multi.status_code == 200
    scan_data = scan_multi.json()
    assert scan_data["valid"] is True
    assert scan_data["stale_label"] is False
    assert scan_data["asset_id"] == asset_id
    assert scan_data["assigned_person_id"] == "EMP001"
    assert scan_data["asset_name"] == "Dell Latitude 5540"
    assert scan_data["assigned_person_name"] == "Priya Nair"
    assert scan_data["assigned_designation"] == "HR Manager"
    assert scan_data["assigned_person_display"] == "Priya Nair (HR Manager)"
    assert scan_data["assigned_location"] == "HR Room"

    # 2. Scanning raw token also resolves identically
    scan_raw = client.post("/api/assets/scan-qr", json={"qr_code": qr_token})
    assert scan_raw.status_code == 200
    assert scan_raw.json()["asset_id"] == asset_id
    assert scan_raw.json()["stale_label"] is False

    # 3. Updating asset auto-refreshes QR payload; scanning old label reports stale_label=True
    update_res = client.put(
        f"/api/assets/{asset_id}",
        json={
            "location": "Finance Annex",
            "custodian": "Rohan Mehta",
            "custodian_id": "EMP042",
            "custodian_designation": "Finance Lead",
        },
    )
    assert update_res.status_code == 200
    updated = update_res.json()
    assert "Assigned Location: Finance Annex" in updated["qr_payload_text"]
    assert "Assigned Person: Rohan Mehta — Finance Lead" in updated["qr_payload_text"]
    assert updated["qr_code_value"] == qr_token

    stale_scan = client.post("/api/assets/scan-qr", json={"qr_code": qr_payload})
    assert stale_scan.status_code == 200
    stale_data = stale_scan.json()
    assert stale_data["valid"] is True
    assert stale_data["stale_label"] is True
    assert stale_data["assigned_person_id"] == "EMP042"
    assert stale_data["assigned_person_name"] == "Rohan Mehta"
    assert stale_data["assigned_designation"] == "Finance Lead"
    assert stale_data["assigned_location"] == "Finance Annex"

    # 4. Forged token & unknown asset errors
    bad_token_res = client.post(
        "/api/assets/scan-qr",
        json={"qr_code": f"assetmx:{asset_id}:forgedtoken"},
    )
    assert bad_token_res.status_code == 400

    missing_res = client.post(
        "/api/assets/scan-qr",
        json={"qr_code": "assetmx:AST-9999-MISSING:0000"},
    )
    assert missing_res.status_code == 404

    # 5. Gate pass validate-qr accepts enriched multi-line asset QR
    with session_factory() as db:
        gp = GatePass(
            pass_id="GP-2026-QR99",
            requester_name="Test Admin",
            asset_or_item=f"{asset_id} - {updated['name']}",
            pass_type=GatePassType.returnable,
            request_date=date.today(),
            status=GatePassStatus.approved,
            destination="Offsite Repair",
            purpose="Calibration",
        )
        db.add(gp)
        db.commit()

    gp_val = client.post(
        "/api/gate-passes/validate-qr",
        json={
            "qr_code": updated["qr_payload_text"],
            "expected_pass_id": "GP-2026-QR99",
            "target_action": "exit",
        },
    )
    assert gp_val.status_code == 200
    gp_val_json = gp_val.json()
    assert gp_val_json["valid"] is True
    assert gp_val_json["resolved_format"] == "asset_tag"
    assert gp_val_json["pass_id"] == "GP-2026-QR99"

    # 6. Asset transfer accepts enriched multi-line QR payload and records new custodian metadata
    trf_res = client.post(
        f"/api/assets/{asset_id}/transfer",
        json={
            "destination_location": "Security Vault",
            "new_custodian": "Asha Iyer",
            "to_custodian_id": "EMP088",
            "to_custodian_designation": "Security Lead",
            "qr_code": updated["qr_payload_text"],
            "transfer_reason": "Audit custody move",
        },
    )
    assert trf_res.status_code == 201
    assert trf_res.json()["asset"]["status"] == "In Transit"


def test_asset_custodian_department_qr_and_reassign_custodian_workflow():
    from sqlalchemy import select
    from app.deps import get_current_user
    from app.models import AuditLog

    client, session_factory, admin, employee = make_client()

    # Seed an employee user with designation and department
    with session_factory() as db:
        db.add(
            User(
                email="priya.hr@assetmx.local",
                full_name="Priya Nair",
                employee_id="EMP501",
                password_hash="x",
                role=UserRole.employee,
                designation="Senior HR Manager",
                department="Human Resources",
            )
        )
        db.commit()

    # 1. Create asset with explicit custodian_department
    create_res = client.post(
        "/api/assets",
        json={
            **asset_payload("ThinkPad X1 Carbon", "HQ Floor 2"),
            "custodian": "Aarav Shah",
            "custodian_id": "EMP301",
            "custodian_designation": "Lead Architect",
            "custodian_department": "Platform Engineering",
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()
    asset_id = created["asset_id"]
    initial_qr_img = created["qr_code_data_url"]
    initial_payload = created["qr_payload_text"]
    assert created["custodian_department"] == "Platform Engineering"
    assert "Assigned Department: Platform Engineering" in initial_payload

    scan_initial = client.post("/api/assets/scan-qr", json={"qr_code": initial_payload})
    assert scan_initial.status_code == 200
    assert scan_initial.json()["department"] == "Platform Engineering"
    assert scan_initial.json()["assigned_department"] == "Platform Engineering"
    assert scan_initial.json()["stale_label"] is False

    # 2. Custodian directory lists active users for Admin, blocks Employee
    dir_admin = client.get("/api/assets/custodian-directory")
    assert dir_admin.status_code == 200
    assert any(u["employee_id"] == "EMP501" and u["department"] == "Human Resources" for u in dir_admin.json())

    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.get("/api/assets/custodian-directory").status_code == 403

    # 3. Non-admin cannot reassign custodian
    forbidden_reassign = client.post(
        f"/api/assets/{asset_id}/reassign-custodian",
        json={"custodian": "Priya Nair"},
    )
    assert forbidden_reassign.status_code == 403
    client.app.dependency_overrides[get_current_user] = lambda: admin

    # 4. Admin reassigns custodian via EMP501 -> auto-resolves User designation & department, updates QR & audit log
    reassign_res = client.post(
        f"/api/assets/{asset_id}/reassign-custodian",
        json={
            "custodian": "Priya Nair",
            "custodian_id": "EMP501",
            "location": "HR Wing Room 12",
            "reason": "Annual hardware reallocation",
        },
    )
    assert reassign_res.status_code == 200
    reassigned = reassign_res.json()
    assert reassigned["custodian"] == "Priya Nair"
    assert reassigned["custodian_id"] == "EMP501"
    assert reassigned["custodian_designation"] == "Senior HR Manager"
    assert reassigned["custodian_department"] == "Human Resources"
    assert reassigned["location"] == "HR Wing Room 12"
    assert reassigned["qr_code_data_url"] != initial_qr_img
    assert "Assigned Person: Priya Nair — Senior HR Manager" in reassigned["qr_payload_text"]
    assert "Assigned Department: Human Resources" in reassigned["qr_payload_text"]
    assert "Assigned Location: HR Wing Room 12" in reassigned["qr_payload_text"]

    # Audit log written
    assert any(a["action"] == "Custodian reassigned" for a in reassigned["audit_history"])
    with session_factory() as db:
        audit = db.scalar(
            select(AuditLog)
            .where(AuditLog.asset_identifier == asset_id, AuditLog.action == "Custodian reassigned")
            .order_by(AuditLog.id.desc())
        )
        assert audit is not None
        assert audit.before_state["custodian_department"] == "Platform Engineering"
        assert audit.after_state["custodian_department"] == "Human Resources"
        assert audit.metadata_json["reason"] == "Annual hardware reallocation"

    # Scanning old printed QR payload detects stale label and returns live updated department
    stale_scan = client.post("/api/assets/scan-qr", json={"qr_code": initial_payload})
    assert stale_scan.status_code == 200
    assert stale_scan.json()["stale_label"] is True
    assert stale_scan.json()["department"] == "Human Resources"

    # Scanning updated QR payload clears stale flag
    fresh_scan = client.post("/api/assets/scan-qr", json={"qr_code": reassigned["qr_payload_text"]})
    assert fresh_scan.status_code == 200
    assert fresh_scan.json()["stale_label"] is False
    assert fresh_scan.json()["department"] == "Human Resources"

    # 5. Disposed asset cannot be reassigned
    disposed_res = client.put(f"/api/assets/{asset_id}", json={"status": "Disposed"})
    assert disposed_res.status_code == 200
    conflict_res = client.post(
        f"/api/assets/{asset_id}/reassign-custodian",
        json={"custodian": "Another User"},
    )
    assert conflict_res.status_code == 409


def test_legacy_asset_qr_backfill_and_refresh_endpoint():
    import base64
    import io
    from datetime import datetime
    from PIL import Image
    from sqlalchemy import select
    from app.deps import get_current_user
    from app.models import AuditLog
    from app.routers.assets import _build_asset_qr_text, _qr_data_url
    from app.seed import backfill_all_asset_qrs

    client, session_factory, admin, employee = make_client()

    with session_factory() as db:
        db.add(
            User(
                email="priya.legacy@assetmx.local",
                full_name="Priya Nair",
                employee_id="EMP001",
                password_hash="x",
                role=UserRole.employee,
                designation="HR Manager",
                department="Human Resources",
            )
        )
        legacy_1_png = _qr_data_url("assetmx:AST-LEGACY01")
        legacy_1 = Asset(
            asset_id="AST-LEGACY01",
            name="Legacy Scanner Laptop",
            category="Hardware",
            location="HR Room",
            custodian="Priya Nair",
            custodian_id=None,
            custodian_designation=None,
            custodian_department=None,
            purchase_date=datetime(2025, 5, 1),
            vendor_name="Dell",
            total_cost="85000",
            warranty_period="3 Years",
            status=AssetStatus.active,
            qr_code_value="assetmx:AST-LEGACY01",
            qr_code_data_url=legacy_1_png,
        )
        legacy_2_png = _qr_data_url("assetmx:AST-LEGACY02:tok999")
        legacy_2 = Asset(
            asset_id="AST-LEGACY02",
            name="Legacy Desk Dock",
            category="Peripherals",
            location="Finance Desk",
            custodian="Priya Nair",
            custodian_id="EMP001",
            custodian_designation="HR Manager",
            custodian_department="Human Resources",
            purchase_date=datetime(2025, 6, 1),
            vendor_name="Lenovo",
            total_cost="18000",
            warranty_period="2 Years",
            status=AssetStatus.active,
            qr_code_value="assetmx:AST-LEGACY02:tok999",
            qr_code_data_url=legacy_2_png,
        )
        db.add_all([legacy_1, legacy_2])
        db.commit()

        updated_rows = backfill_all_asset_qrs(db)
        assert updated_rows >= 2

        db.refresh(legacy_1)
        assert legacy_1.qr_code_value.startswith("assetmx:AST-LEGACY01:")
        assert len(legacy_1.qr_code_value.split(":")) == 3
        assert legacy_1.custodian_id == "EMP001"
        assert legacy_1.custodian_designation == "HR Manager"
        assert legacy_1.custodian_department == "Human Resources"
        assert legacy_1.qr_code_data_url != legacy_1_png

        expected_text_1 = _build_asset_qr_text(legacy_1)
        for required_line in (
            "Asset ID: AST-LEGACY01",
            "Assigned Person ID: EMP001",
            "Asset Name: Legacy Scanner Laptop",
            "Assigned Person: Priya Nair — HR Manager",
            "Assigned Department: Human Resources",
            "Assigned Location: HR Room",
            f"Verification Token: {legacy_1.qr_code_value}",
        ):
            assert required_line in expected_text_1
        assert legacy_1.qr_code_data_url == _qr_data_url(expected_text_1)

        # Verify PNG payload decodes cleanly as an image
        png_bytes = base64.b64decode(legacy_1.qr_code_data_url.split(",", 1)[1])
        img = Image.open(io.BytesIO(png_bytes))
        assert img.format == "PNG"
        assert img.size[0] > 0 and img.size[1] > 0

        # Restore legacy_2 PNG to simulate untouched row fetched via GET /api/assets/{asset_id}
        legacy_2.qr_code_data_url = legacy_2_png
        db.commit()

    get_res = client.get("/api/assets/AST-LEGACY02")
    assert get_res.status_code == 200
    get_json = get_res.json()
    assert get_json["qr_code_data_url"] != legacy_2_png
    assert "Assigned Department: Human Resources" in get_json["qr_payload_text"]

    # Non-admin cannot invoke refresh-qr
    client.app.dependency_overrides[get_current_user] = lambda: employee
    assert client.post("/api/assets/AST-LEGACY02/refresh-qr").status_code == 403
    client.app.dependency_overrides[get_current_user] = lambda: admin

    refresh_res = client.post("/api/assets/AST-LEGACY02/refresh-qr")
    assert refresh_res.status_code == 200
    refreshed = refresh_res.json()
    assert refreshed["qr_code_value"] == "assetmx:AST-LEGACY02:tok999"
    assert refreshed["qr_code_data_url"] == get_json["qr_code_data_url"]
    assert f"Verification Token: {refreshed['qr_code_value']}" in refreshed["qr_payload_text"]

    with session_factory() as db:
        audit = db.scalar(
            select(AuditLog).where(
                AuditLog.asset_identifier == "AST-LEGACY02",
                AuditLog.action == "QR label refreshed",
            )
        )
        assert audit is not None





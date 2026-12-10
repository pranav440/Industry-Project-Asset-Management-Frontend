from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.exc import OperationalError

from app.config import settings
from app.database import (
    Base,
    SessionLocal,
    engine,
    ensure_consumable_audit_schema,
    ensure_asset_custodian_qr_schema,
    ensure_asset_valuation_schema,
    ensure_department_and_user_schema,
    ensure_gate_pass_checklist_schema,
    ensure_maintenance_and_admin_schema,
    ensure_notification_schema,
    ensure_request_attachment_schema,
    ensure_request_metadata_schema,
)
from app.routers import administration
from app.routers import assets
from app.routers import auth
from app.routers import consumables
from app.routers import dashboard
from app.routers import departments
from app.routers import gate_passes
from app.routers import maintenance
from app.routers import notifications
from app.routers import reports
from app.routers import requests
from app.routers import superadmin
from app.seed import (
    backfill_all_asset_qrs,
    seed_administration_master_data,
    seed_demo_assets,
    seed_development_demo_data,
    seed_users,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_consumable_audit_schema()
    ensure_request_metadata_schema()
    ensure_request_attachment_schema()
    ensure_asset_valuation_schema()
    ensure_department_and_user_schema()
    ensure_notification_schema()
    ensure_maintenance_and_admin_schema()
    ensure_gate_pass_checklist_schema()
    ensure_asset_custodian_qr_schema()
    db = SessionLocal()
    try:
        seed_users(db)
        seed_administration_master_data(db)
        seed_demo_assets(db)
        seed_development_demo_data(db)
        backfill_all_asset_qrs(db)
    finally:
        db.close()
    yield


app = FastAPI(title="AssetMX Auth", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(assets.router)
app.include_router(consumables.router)
app.include_router(requests.router)
app.include_router(gate_passes.router)
app.include_router(dashboard.router)
app.include_router(departments.router)
app.include_router(administration.router)
app.include_router(maintenance.router)
app.include_router(notifications.router)
app.include_router(reports.router)
app.include_router(superadmin.router)


@app.get("/api/health")
def health():
    try:
        with engine.connect() as conn:
            conn.exec_driver_sql("SELECT 1")
    except OperationalError as exc:
        return {"status": "degraded", "database": str(exc.orig) if exc.orig else str(exc)}
    return {"status": "ok"}

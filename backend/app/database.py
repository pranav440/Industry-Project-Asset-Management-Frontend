from collections.abc import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import settings

engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,
    pool_recycle=3600,
)


def ensure_consumable_audit_schema() -> None:
    """Add additive nullable audit linkage columns to pre-existing audit tables."""
    if engine.dialect.name != "mysql":
        return
    columns = {column["name"] for column in inspect(engine).get_columns("audit_logs")}
    statements: list[str] = []
    if "asset_id" in columns:
        statements.append("ALTER TABLE audit_logs MODIFY COLUMN asset_id INT NULL")
    if "consumable_id" not in columns:
        statements.append("ALTER TABLE audit_logs ADD COLUMN consumable_id INT NULL")
    if "consumable_identifier" not in columns:
        statements.append("ALTER TABLE audit_logs ADD COLUMN consumable_identifier VARCHAR(64) NULL")
    if "request_id" not in columns:
        statements.append("ALTER TABLE audit_logs ADD COLUMN request_id INT NULL")
    if "request_identifier" not in columns:
        statements.append("ALTER TABLE audit_logs ADD COLUMN request_identifier VARCHAR(64) NULL")
    if "gate_pass_id" not in columns:
        statements.append("ALTER TABLE audit_logs ADD COLUMN gate_pass_id INT NULL")
    if "gate_pass_identifier" not in columns:
        statements.append("ALTER TABLE audit_logs ADD COLUMN gate_pass_identifier VARCHAR(64) NULL")
    if not statements:
        return
    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def ensure_request_metadata_schema() -> None:
    """Add additive nullable external request metadata columns to pre-existing requests table."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    if "requests" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("requests")}
    statements: list[str] = []
    if "request_source" not in columns:
        statements.append("ALTER TABLE requests ADD COLUMN request_source VARCHAR(64) NULL DEFAULT 'Internal'")
    if "date_received" not in columns:
        statements.append("ALTER TABLE requests ADD COLUMN date_received DATE NULL")
    if "external_reference" not in columns:
        statements.append("ALTER TABLE requests ADD COLUMN external_reference VARCHAR(255) NULL")
    if "contact_info" not in columns:
        statements.append("ALTER TABLE requests ADD COLUMN contact_info VARCHAR(255) NULL")
    if "estimated_cost" not in columns:
        statements.append("ALTER TABLE requests ADD COLUMN estimated_cost VARCHAR(64) NULL")
    if "procurement_reference" not in columns:
        statements.append("ALTER TABLE requests ADD COLUMN procurement_reference VARCHAR(255) NULL")
    if not statements:
        return
    with engine.begin() as connection:
        for statement in statements:
            connection.execute(text(statement))


def ensure_request_attachment_schema() -> None:
    """Ensure request_attachments table and columns are consistent on MySQL."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    if "request_attachments" not in inspector.get_table_names():
        return


def ensure_asset_valuation_schema() -> None:
    """Ensure asset_valuations table and columns are consistent on MySQL."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    if "asset_valuations" not in inspector.get_table_names():
        return


def ensure_department_and_user_schema() -> None:
    """Ensure department columns on users exist."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    if "users" in inspector.get_table_names():
        columns = {column["name"] for column in inspector.get_columns("users")}
        statements: list[str] = []
        if "department" not in columns:
            statements.append("ALTER TABLE users ADD COLUMN department VARCHAR(120) NULL")
        if "department_id" not in columns:
            statements.append("ALTER TABLE users ADD COLUMN department_id INT NULL")
        if statements:
            with engine.begin() as connection:
                for statement in statements:
                    connection.execute(text(statement))


def ensure_notification_schema() -> None:
    """Ensure notifications table is created on MySQL if missing."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    if "notifications" not in inspector.get_table_names():
        from app.models import Notification
        Notification.__table__.create(bind=engine, checkfirst=True)


def ensure_maintenance_and_admin_schema() -> None:
    """Ensure maintenance next_service_date column and admin master-data tables exist on MySQL."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    if "maintenance_records" in table_names:
        columns = {column["name"] for column in inspector.get_columns("maintenance_records")}
        if "next_service_date" not in columns:
            with engine.begin() as connection:
                connection.execute(text("ALTER TABLE maintenance_records ADD COLUMN next_service_date DATETIME NULL"))

    from app.models import AssetCategory, FacilityLocation, OrganizationSetting
    for model_cls in (AssetCategory, FacilityLocation, OrganizationSetting):
        if model_cls.__tablename__ not in table_names:
            model_cls.__table__.create(bind=engine, checkfirst=True)


def ensure_gate_pass_checklist_schema() -> None:
    """Add additive nullable inspection_checklist column to gate_pass_history on MySQL."""
    if engine.dialect.name != "mysql":
        return
    inspector = inspect(engine)
    if "gate_pass_history" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("gate_pass_history")}
    if "inspection_checklist" not in columns:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE gate_pass_history ADD COLUMN inspection_checklist JSON NULL"))


def ensure_asset_custodian_qr_schema() -> None:
    """Idempotently add users.designation and asset custodian QR columns on MySQL."""
    if engine.dialect.name != "mysql":
        return
    schema_name = engine.url.database
    with engine.begin() as connection:
        def _col_exists(table_name: str, column_name: str) -> bool:
            res = connection.execute(
                text(
                    "SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS "
                    "WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = :table AND COLUMN_NAME = :column"
                ),
                {"schema": schema_name, "table": table_name, "column": column_name},
            ).scalar()
            return bool(res)

        if not _col_exists("users", "designation"):
            connection.execute(text("ALTER TABLE users ADD COLUMN designation VARCHAR(120) NULL"))
        if not _col_exists("assets", "custodian_id"):
            connection.execute(text("ALTER TABLE assets ADD COLUMN custodian_id VARCHAR(64) NULL"))
        if not _col_exists("assets", "custodian_designation"):
            connection.execute(text("ALTER TABLE assets ADD COLUMN custodian_designation VARCHAR(120) NULL"))
        if not _col_exists("assets", "custodian_department"):
            connection.execute(text("ALTER TABLE assets ADD COLUMN custodian_department VARCHAR(120) NULL"))



SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

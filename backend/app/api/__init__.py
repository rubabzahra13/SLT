from fastapi import APIRouter
from app.api.health import router as health_router
from app.api.auth import router as auth_router
from app.api.producers import router as producers_router
from app.api.orders_board import router as orders_board_router
from app.api.orders_import import router as orders_import_router
from app.api.orders import router as orders_router
from app.api.mtd_board import router as mtd_board_router
from app.api.mtd import router as mtd_router
from app.api.discount_codes import router as discount_codes_router
from app.api.pricing import router as pricing_router
from app.api.gmail import router as gmail_router
from app.api.statement_files import router as statement_files_router
from app.api.send_data import router as send_data_router
from app.api.statement_prebuild import router as statement_prebuild_router
from app.api.payroll_addons import router as payroll_addons_router
from app.api.studio_settings import router as studio_settings_router
from app.api.bootstrap import router as bootstrap_router
from app.api.catalog_pricing import router as catalog_pricing_router
from app.api.pricing_rules import router as pricing_rules_router
from app.api.music_affiliates import router as music_affiliates_router
from app.api.studio_stream import router as studio_stream_router
from app.api.dashboard import router as dashboard_router
from app.api.magento_ingest import router as magento_ingest_router
from app.api.dev_seed import router as dev_seed_router

api_router = APIRouter()
api_router.include_router(health_router, tags=["health"])
api_router.include_router(health_router, prefix="/api", tags=["health"])
api_router.include_router(dev_seed_router, prefix="/api", tags=["dev"])
api_router.include_router(auth_router, prefix="/api", tags=["auth"])
api_router.include_router(bootstrap_router, prefix="/api", tags=["bootstrap"])
api_router.include_router(studio_stream_router, prefix="/api", tags=["studio"])
api_router.include_router(producers_router, prefix="/api", tags=["producers"])
# Board/import routes before /orders/{id} and /mtd/{id} so path segments match.
api_router.include_router(orders_board_router, prefix="/api", tags=["orders"])
api_router.include_router(orders_import_router, prefix="/api", tags=["orders"])
api_router.include_router(orders_router, prefix="/api", tags=["orders"])
api_router.include_router(mtd_board_router, prefix="/api", tags=["mtd"])
api_router.include_router(mtd_router, prefix="/api", tags=["mtd"])
api_router.include_router(dashboard_router, prefix="/api", tags=["dashboard"])
api_router.include_router(discount_codes_router, prefix="/api", tags=["discount_codes"])
api_router.include_router(pricing_router, prefix="/api", tags=["pricing"])
api_router.include_router(catalog_pricing_router, prefix="/api", tags=["catalog_pricing"])
api_router.include_router(pricing_rules_router, prefix="/api", tags=["pricing_rules"])
api_router.include_router(music_affiliates_router, prefix="/api", tags=["music_affiliates"])
api_router.include_router(gmail_router, prefix="/api", tags=["gmail"])
api_router.include_router(statement_files_router, prefix="/api", tags=["statement_files"])
api_router.include_router(send_data_router, prefix="/api", tags=["send"])
api_router.include_router(statement_prebuild_router, prefix="/api", tags=["statement_prebuild"])
api_router.include_router(payroll_addons_router, prefix="/api", tags=["payroll_addons"])
api_router.include_router(studio_settings_router, prefix="/api", tags=["studio_settings"])
api_router.include_router(magento_ingest_router, prefix="/api", tags=["magento_ingest"])

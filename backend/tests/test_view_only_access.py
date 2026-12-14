"""Every route that can change data must reject View Only accounts."""
import importlib
import pkgutil

from fastapi.routing import APIRoute

import app.api
from app.api.auth import require_full_access

READ_METHODS = {"GET", "HEAD", "OPTIONS"}

# Writes that are deliberately not tied to a signed-in Full Access user.
EXEMPT = {
    "/auth/login",
    "/auth/logout",
    "/pricing/calculate",  # stateless quote, writes nothing
    "/magento/ingest",  # shared ingest secret
    "/statement-prebuild/month-start",  # cron secret
    "/statement-prebuild/nightly",
    "/statement-prebuild/retention",
}


def _calls(dependant):
    for dep in dependant.dependencies:
        yield dep.call
        yield from _calls(dep)


def _routes():
    for module in pkgutil.iter_modules(app.api.__path__):
        router = getattr(
            importlib.import_module(f"app.api.{module.name}"), "router", None
        )
        yield from (r for r in getattr(router, "routes", []) if isinstance(r, APIRoute))


def test_all_write_routes_need_full_access():
    writes = [
        r
        for r in _routes()
        if r.methods - READ_METHODS
    ]
    assert len(writes) > 30
    unguarded = [
        f"{sorted(r.methods)} {r.path}"
        for r in writes
        if r.path not in EXEMPT
        and require_full_access not in set(_calls(r.dependant))
    ]
    assert unguarded == []

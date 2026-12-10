"""Add-on and voiceover endpoints must require a login."""
from app.api.auth import get_current_user, require_full_access
from app.api.payroll_addons import router


def _calls(dependant):
    for dep in dependant.dependencies:
        yield dep.call
        yield from _calls(dep)


def test_every_addon_route_requires_login_and_writes_need_full_access():
    assert router.routes
    for route in router.routes:
        calls = set(_calls(route.dependant))
        assert get_current_user in calls, route.path
        if route.methods - {"GET"}:
            assert require_full_access in calls, route.path

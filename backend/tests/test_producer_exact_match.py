"""Legacy codes must not mix up producers whose real initials collide."""
from types import SimpleNamespace

from app.lib import producer_assignment as pa


class _DB:
    def __init__(self, rows):
        self.rows = {r.id: r for r in rows}

    def get(self, _model, pid):
        return self.rows[pid]


def test_g_and_gp_resolve_to_different_producers(monkeypatch):
    g = SimpleNamespace(id="1", name="Griffin", initials="G")
    gp = SimpleNamespace(id="2", name="Griffin Poole", initials="GP")
    roster = [
        pa._ProducerRosterRow(id=p.id, initials=p.initials, name=p.name.upper(),
                              first_name=p.name.split()[0].upper())
        for p in (g, gp)
    ]
    monkeypatch.setattr(pa, "_roster_rows", lambda db: roster)
    db = _DB([g, gp])
    assert pa.resolve_producer_by_assignment_key(db, "G") is g
    assert pa.resolve_producer_by_assignment_key(db, "GP") is gp
    assert pa.resolve_producer_by_assignment_key(db, "Griffin Poole") is gp
    assert pa.resolve_producer_by_assignment_key(db, "GRIF") is gp

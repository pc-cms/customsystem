import json
from datetime import timedelta
from pathlib import Path
from runpy import run_path

delivery = run_path(str(Path(__file__).with_name("direct_delivery.py")))
parse_time = delivery["parse_time"]
start = parse_time("2026-12-17T21:00:00+03:00")

class Device:
    config = {"test_id": "PILOT01"}

    def search(self, first, last, *, test_only):
        assert not test_only and first == start and last >= start + timedelta(seconds=30)
        for index, label in enumerate(("checkIn", "breakOut", "breakIn", "checkOut"), 1):
            yield {"serialNo": index, "employeeNoString": "0007ARU", "attendanceStatus": label,
                   "time": (start + timedelta(seconds=index)).isoformat(), "pictureURL": "ignored"}
        yield {"serialNo": 99, "employeeNoString": "PILOT01", "attendanceStatus": "checkIn",
               "time": start.isoformat()}

class Cms:
    def __init__(self):
        self.seen = {}

    def rpc(self, event):
        key = event["source_event_id"]
        if key in self.seen:
            assert self.seen[key] == event
            return {"status": "duplicate"}
        self.seen[key] = event
        if key == "1":
            raise delivery["DeliveryError"]("lost_response")
        return {"status": "accepted"}

queue = delivery["open_state"](":memory:", start)
assert delivery["scan"](queue, Device(), start + timedelta(seconds=45)) == 4
server = Cms()
try:
    delivery["deliver"](queue, server)
except delivery["DeliveryError"] as error:
    assert str(error) == "lost_response"
else:
    raise AssertionError("Expected a retry after the unconfirmed request")
assert queue.execute("SELECT count(*) FROM delivery WHERE status='pending'").fetchone()[0] == 4
assert delivery["deliver"](queue, server) == {"duplicate": 1, "accepted": 3}
assert [event["action"] for event in server.seen.values()] == ["start", "temporary_exit", "return", "end"]
for event in server.seen.values():
    assert set(event) == {"source_event_id", "employee_id", "occurred_at", "action"}
    assert event["employee_id"] == "0007ARU"
assert not queue.execute("SELECT count(*) FROM delivery").fetchone()[0]
bad = {"serialNo": 101, "employeeNoString": "0007-ARU", "attendanceStatus": "checkIn", "time": start.isoformat()}
assert delivery["event_payload"](bad, "PILOT01") is None

queue.execute("INSERT INTO delivery(event_id, occurred_at, body) VALUES (?, ?, ?)",
              ("5", start.isoformat(), json.dumps(dict(server.seen["1"], source_event_id="5"))))
class UnknownEmployee:
    def rpc(self, event):
        return {"status": "review_mapping"}
assert delivery["deliver"](queue, UnknownEmployee()) == {"review_mapping": 1}
assert queue.execute("SELECT status FROM delivery WHERE event_id='5'").fetchone()[0] == "review_mapping"
assert delivery["deliver"](queue, UnknownEmployee()) == {}
print("PASS reduced payload, pilot exclusion, four statuses, lost response replay and persistent review status")


class PausedSource:
    def rpc(self):
        return {"status": "disabled", "terminal_serial": "SYNTHETIC", "first_live_at": start.isoformat()}


class VerifiedDevice:
    def verify(self):
        return "SYNTHETIC"


assert delivery["approved_cutover"](PausedSource(), VerifiedDevice(), check_only=True) == (start, "disabled")
try:
    delivery["approved_cutover"](PausedSource(), VerifiedDevice())
except delivery["DeliveryError"] as error:
    assert str(error) == "cms_source_disabled"
else:
    raise AssertionError("A paused source must not start delivery")
print("PASS checks a paused CMS binding without enabling delivery")

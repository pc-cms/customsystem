import json
from io import BytesIO
from datetime import timedelta
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory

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

    def rpc(self, event, *, cutover):
        assert cutover == start.isoformat()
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

queue.close()
print("PASS reduced payload, pilot exclusion, four statuses and lost-response replay")


class Timeline:
    config = {"test_id": "PILOT01"}

    def __init__(self, events):
        self.events = events

    def search(self, first, last, *, test_only):
        assert not test_only
        for serial, offset, status in self.events:
            stamp = start + timedelta(seconds=offset)
            if first <= stamp <= last:
                yield {"serialNo": serial, "employeeNoString": "0007ARU",
                       "attendanceStatus": status, "time": stamp.isoformat()}


class PausableReceiver:
    def __init__(self):
        self.cutover = start
        self.enabled = True
        self.mapping_fixed = False
        self.requests = []
        self.accepted = []

    def rpc(self, event, *, cutover):
        key = event["source_event_id"]
        self.requests.append(key)
        if cutover != self.cutover.isoformat():
            return {"status": "cutover_changed"}
        if not self.enabled:
            return {"status": "disabled"}
        if key == "5" and not self.mapping_fixed:
            return {"status": "review_mapping"}
        assert key not in self.accepted
        self.accepted.append(key)
        return {"status": "accepted"}


receiver = PausableReceiver()
device = Timeline([(5, 5, "checkIn"), (6, 22, "checkIn"), (7, 41, "breakOut"), (8, 61, "breakIn")])
with TemporaryDirectory(prefix="arusha-delivery-test-") as directory:
    path = Path(directory) / "delivery.sqlite3"
    held_query = "SELECT status, body FROM delivery WHERE event_id='5'"
    queue = delivery["open_state"](path, start)
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=10)) == {
        "queued": 1, "delivery": {"review_mapping": 1}, "pending": 0, "review_held": {"review_mapping": 1},
    }
    original = queue.execute(held_query).fetchone()
    assert json.loads(original[1])["occurred_at"] == (start + timedelta(seconds=5)).isoformat()
    receiver.mapping_fixed = True
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=30)) == {
        "queued": 1, "delivery": {"accepted": 1}, "pending": 0, "review_held": {"review_mapping": 1},
    }
    assert receiver.requests == ["5", "6"] and queue.execute(held_query).fetchone() == original

    # One pending event exists before the pause. The running collector continues scanning.
    assert delivery["scan"](queue, device, start + timedelta(seconds=45)) == 1
    assert queue.execute("SELECT event_id FROM delivery WHERE status='pending'").fetchall() == [("7",)]
    receiver.enabled = False
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=65)) == {
        "queued": 1, "delivery": {"disabled": 1}, "pending": 2, "review_held": {"review_mapping": 1},
    }
    assert receiver.accepted == ["6"]

    # The live receiver changes cutoff while the sender still owns the original queue.
    receiver.cutover = start + timedelta(minutes=1)
    snapshot = queue.serialize()
    try:
        delivery["deliver"](queue, receiver)
    except delivery["DeliveryError"] as error:
        assert str(error) == "cms_cutover_changed"
    else:
        raise AssertionError("A cutoff change must block delivery")
    assert queue.serialize() == snapshot
    queue.close()
    try:
        delivery["open_state"](path, receiver.cutover)
    except delivery["DeliveryError"] as error:
        assert str(error) == "cms_cutover_changed"
    else:
        raise AssertionError("An existing queue must not reopen under a different cutoff")

    # One more mark was recorded by the terminal while the collector was stopped.
    device.events.append((9, 81, "checkOut"))
    receiver.cutover = start
    receiver.enabled = True
    queue = delivery["open_state"](path, start)
    assert queue.serialize() == snapshot
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=100)) == {
        "queued": 1, "delivery": {"accepted": 3}, "pending": 0, "review_held": {"review_mapping": 1},
    }
    assert receiver.accepted == ["6", "7", "8", "9"]
    assert receiver.requests.count("5") == 1 and queue.execute(held_query).fetchone() == original
    queue.close()
print("PASS held item visible across successful cycles and restart, with no automatic resend")
print("PASS pause and same-cutoff resume, including arrivals during pause and stopped collector")
print("PASS changed cutoff rejects delivery and reopening without modifying SQLite state")


class PausedSource:
    terminal_serial = "SYNTHETIC"
    cutover = start
    def rpc(self):
        return {"status": "disabled"}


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


# The production HTTP client sends the device capability only in the dedicated header.

key = "a" * 64
cms = delivery["Cms"]({
    "origin": delivery["HARDCODED_ORIGIN"],
    "publishable_key": "synthetic-publishable",
    "device_key": key,
    "terminal_serial": "SYNTHETIC",
    "first_live_at": start.isoformat(),
})


class FakeOpener:
    def open(self, request, *, timeout):
        assert request.full_url == delivery["HARDCODED_ORIGIN"] + "/rest/v1/rpc/cms_aru_hikvision_device"
        assert request.method == "POST" and timeout == 8
        assert request.get_header("X-hikvision-key") == key
        assert request.get_header("Authorization") is None
        assert key.encode() not in request.data
        assert json.loads(request.data) == {
            "p_terminal_serial": "SYNTHETIC",
            "p_cutover": start.isoformat(),
            "p_event": None,
        }
        return BytesIO(b'{"status":"disabled"}')


cms.http = FakeOpener()
assert delivery["approved_cutover"](cms, VerifiedDevice(), check_only=True) == (start, "disabled")
print("PASS HTTP device key stays in its header, health check sends no event")


# A mark can become visible after its nominal scan time. Retain acknowledgements through
# the overlap so a late terminal entry does not cause other marks to be sent again.
receiver = PausableReceiver()
device = Timeline([(201, 3, "checkIn"), (202, -1, "checkIn")])
with TemporaryDirectory(prefix="arusha-fast-delivery-test-") as directory:
    path = Path(directory) / "delivery.sqlite3"
    queue = delivery["open_state"](path, start)
    assert delivery["SAMPLE_INTERVAL"] == 4 and delivery["TERMINAL_SETTLE_SECONDS"] == 2
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=4))["queued"] == 0
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=8))["delivery"] == {"accepted": 1}
    queue.close()
    queue = delivery["open_state"](path, start)
    device.events.append((203, 5, "checkIn"))
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=12))["delivery"] == {"accepted": 1}
    assert receiver.requests == ["201", "203"]
    assert not queue.execute("SELECT count(*) FROM delivery").fetchone()[0]
    assert delivery["cycle"](queue, device, receiver, start + timedelta(seconds=90))["queued"] == 0
    assert not queue.execute("SELECT count(*) FROM delivery_receipts").fetchone()[0]
    queue.close()
print("PASS fast scan, late device mark recovered, cutoff enforced, duplicate suppressed across restart")

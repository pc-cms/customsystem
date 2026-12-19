#!/usr/bin/env python3
"""Direct delivery from the pinned Arusha Hikvision terminal to the CMS API."""
import argparse
from collections import Counter
from datetime import datetime, timedelta
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import runpy
import sqlite3
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener

HARDCODED_ORIGIN = "https://rpehngjvwcnipvkouluu.supabase.co"
RPC = "/rest/v1/rpc/cms_aru_hikvision_device"
SAMPLE_INTERVAL = 4
TERMINAL_SETTLE_SECONDS = 2
TERMINAL_OVERLAP = timedelta(seconds=30)
REVIEW = {"conflict", "review_mapping", "review_order", "review_plan", "review_time", "invalid"}
COMPLETE = {"accepted", "duplicate", "pilot", "before_cutover"}
EMPLOYEE_ID = re.compile(r"[A-Z0-9]{1,24}")
SOURCE_EVENT = re.compile(r"[0-9]{1,20}")
BASE = runpy.run_path(str(Path(__file__).with_name("collector.py")))
EAT = BASE["EAT"]
MARKS = {"checkIn": "start", "breakOut": "temporary_exit", "breakIn": "return", "checkOut": "end"}
CollectorError = BASE["CollectorError"]


class DeliveryError(Exception):
    pass


class Cms:
    def __init__(self, config):
        if (not isinstance(config, dict) or config.get("origin") != HARDCODED_ORIGIN
                or not all(isinstance(config.get(key), str) and config[key]
                           for key in ("publishable_key", "device_key", "terminal_serial", "first_live_at"))
                or not re.fullmatch(r"[0-9a-f]{64}", config["device_key"])
                or not 1 <= len(config["terminal_serial"].encode("utf-8")) <= 128):
            raise DeliveryError("cms_credentials_or_origin_invalid")
        self.terminal_serial = config["terminal_serial"]
        self.cutover = parse_time(config["first_live_at"])
        self.headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "apikey": config["publishable_key"],
            "x-hikvision-key": config["device_key"],
        }
        self.http = build_opener(ProxyHandler({}), BASE["NoRedirect"]())

    def rpc(self, event=None, *, cutover=None):
        body = {
            "p_terminal_serial": self.terminal_serial,
            "p_cutover": cutover if cutover is not None else self.cutover.isoformat(timespec="seconds"),
            "p_event": event,
        }
        request = Request(HARDCODED_ORIGIN + RPC, json.dumps(body).encode("utf-8"),
                          self.headers, method="POST")
        try:
            with self.http.open(request, timeout=8) as response:
                packet = response.read(65537)
                if len(packet) > 65536:
                    raise DeliveryError("cms_response_too_large")
                return BASE["decode"](packet)
        except HTTPError as error:
            raise DeliveryError(f"cms_http_{error.code}") from None
        except (URLError, OSError, CollectorError, ValueError):
            raise DeliveryError("cms_connection_or_response_failed") from None


def parse_time(value):
    try:
        stamp = datetime.fromisoformat(value)
    except (TypeError, ValueError) as error:
        raise DeliveryError("invalid_eat_timestamp") from error
    if stamp.utcoffset() != EAT.utcoffset(None) or stamp.microsecond:
        raise DeliveryError("invalid_eat_timestamp")
    return stamp


def approved_cutover(cms, device, *, check_only=False):
    if cms.terminal_serial != device.verify():
        raise DeliveryError("cms_bound_to_different_device")
    status = cms.rpc().get("status")
    if status == "cutover_changed":
        raise DeliveryError("cms_cutover_changed")
    if status != "ready" and not (check_only and status == "disabled"):
        raise DeliveryError("cms_source_disabled")
    return cms.cutover, status


def event_payload(row, excluded):
    status = row.get("attendanceStatus")
    action = MARKS.get(status) if isinstance(status, str) else None
    employee_id = row.get("employeeNoString")
    serial = row.get("serialNo")
    if (not action or not isinstance(employee_id, str) or employee_id == excluded
            or not EMPLOYEE_ID.fullmatch(employee_id) or type(serial) is not int
            or not SOURCE_EVENT.fullmatch(str(serial))):
        return None
    return {
        "source_event_id": str(serial),
        "employee_id": employee_id,
        "occurred_at": parse_time(row.get("time")).isoformat(timespec="seconds"),
        "action": action,
    }


def open_state(path, cutover):
    connection = sqlite3.connect(path)
    with connection:
        connection.execute("CREATE TABLE IF NOT EXISTS checkpoint (id INTEGER PRIMARY KEY CHECK(id=1), cutover TEXT NOT NULL, scanned TEXT NOT NULL)")
        connection.execute("""CREATE TABLE IF NOT EXISTS delivery (
            event_id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, body TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending'
        )""")
        connection.execute("""CREATE TABLE IF NOT EXISTS delivery_receipts (
            event_id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, fingerprint TEXT NOT NULL
        )""")
        connection.execute("INSERT OR IGNORE INTO checkpoint VALUES(1, ?, ?)",
                           (cutover.isoformat(), (cutover - timedelta(seconds=1)).isoformat()))
        found = connection.execute("SELECT cutover FROM checkpoint WHERE id=1").fetchone()[0]
    if found != cutover.isoformat():
        connection.close()
        raise DeliveryError("cms_cutover_changed")
    return connection


def scan(connection, device, now):
    cutover, previous = connection.execute("SELECT cutover, scanned FROM checkpoint WHERE id=1").fetchone()
    cursor = parse_time(previous)
    start = max(parse_time(cutover), cursor + timedelta(seconds=1) - TERMINAL_OVERLAP)
    end = min(now - timedelta(seconds=TERMINAL_SETTLE_SECONDS),
              start + timedelta(minutes=30) - timedelta(seconds=1))
    if end <= cursor or start > end:
        return 0
    count = 0
    with connection:
        for row in device.search(start, end, test_only=False):
            event = event_payload(row, device.config["test_id"])
            if event is None:
                continue
            occurred = parse_time(event["occurred_at"])
            if not start <= occurred <= end:
                raise DeliveryError("device_returned_event_outside_window")
            event_id = event["source_event_id"]
            body = json.dumps(event, sort_keys=True, separators=(",", ":"))
            receipt = connection.execute(
                "SELECT fingerprint FROM delivery_receipts WHERE event_id=?", (event_id,)
            ).fetchone()
            if receipt:
                if receipt[0] != sha256(body.encode("utf-8")).hexdigest():
                    raise DeliveryError("device_event_conflict")
                continue
            stored = connection.execute("SELECT body FROM delivery WHERE event_id=?", (event_id,)).fetchone()
            if stored and stored[0] != body:
                raise DeliveryError("device_event_conflict")
            cursor = connection.execute("INSERT OR IGNORE INTO delivery(event_id, occurred_at, body) VALUES(?, ?, ?)",
                                        (event_id, event["occurred_at"], body))
            count += cursor.rowcount
        connection.execute("UPDATE checkpoint SET scanned=? WHERE id=1", (end.isoformat(),))
        connection.execute("DELETE FROM delivery_receipts WHERE occurred_at <= ?",
                           ((end - TERMINAL_OVERLAP).isoformat(),))
    return count


def deliver(connection, cms):
    rows = connection.execute("""SELECT event_id, body FROM delivery WHERE status='pending'
        ORDER BY occurred_at, length(event_id), event_id LIMIT 100""").fetchall()
    cutover = connection.execute("SELECT cutover FROM checkpoint WHERE id=1").fetchone()[0]
    results = Counter()
    for event_id, payload in rows:
        status = cms.rpc(json.loads(payload), cutover=cutover).get("status")
        if status == "disabled":
            results[status] += 1
            break
        if status == "cutover_changed":
            raise DeliveryError("cms_cutover_changed")
        if not isinstance(status, str) or status not in COMPLETE | REVIEW:
            raise DeliveryError("cms_delivery_unconfirmed")
        with connection:
            if status in COMPLETE:
                # Store an acknowledgement before deleting the pending row. The terminal overlap
                # may return this event again, even after a worker restart.
                connection.execute("""INSERT OR IGNORE INTO delivery_receipts(event_id, occurred_at, fingerprint)
                    SELECT event_id, occurred_at, ? FROM delivery WHERE event_id=?""",
                    (sha256(payload.encode("utf-8")).hexdigest(), event_id))
                connection.execute("DELETE FROM delivery WHERE event_id=?", (event_id,))
            else:
                connection.execute("UPDATE delivery SET status=? WHERE event_id=?", (status, event_id))
        results[status] += 1
    return results


def cycle(connection, device, cms, now):
    scanned = scan(connection, device, now)
    results = deliver(connection, cms)
    totals = dict(connection.execute("SELECT status, count(*) FROM delivery GROUP BY status"))
    pending = totals.pop("pending", 0)
    return {"queued": scanned, "delivery": dict(results), "pending": pending, "review_held": totals}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        directory = Path(os.environ["CREDENTIALS_DIRECTORY"])
        device = BASE["Device"](BASE["decode"]((directory / "device").read_bytes()))
        if not device.config["test_id"]:
            raise DeliveryError("pilot_exclusion_required")
        cms = Cms(BASE["decode"]((directory / "cms").read_bytes()))
        cutover, status = approved_cutover(cms, device, check_only=args.check)
        if args.check:
            print(json.dumps({"cms_source": status, "terminal": "verified"}))
            return 0
        path = Path(os.environ["STATE_DIRECTORY"]) / "delivery.sqlite3"
        connection = open_state(path, cutover)
    except (OSError, KeyError, DeliveryError, CollectorError, sqlite3.Error) as error:
        print(str(error) if isinstance(error, (DeliveryError, CollectorError)) else "direct_configuration_failed", file=sys.stderr)
        return 78
    while True:
        deadline = time.monotonic() + SAMPLE_INTERVAL
        try:
            now = datetime.now(EAT).replace(microsecond=0)
            print(json.dumps(cycle(connection, device, cms, now)), flush=True)
        except (DeliveryError, CollectorError, sqlite3.Error) as error:
            print(str(error) if isinstance(error, (DeliveryError, CollectorError)) else "direct_queue_unavailable",
                  file=sys.stderr, flush=True)
            if isinstance(error, DeliveryError) and str(error) == "cms_cutover_changed":
                connection.close()
                return 78
        time.sleep(max(0.0, deadline - time.monotonic()))


if __name__ == "__main__":
    raise SystemExit(main())

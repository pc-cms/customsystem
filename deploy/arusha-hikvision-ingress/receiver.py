#!/usr/bin/env python3
"""Arusha LAN notification receiver. Terminate TLS at the approved LAN proxy."""

import argparse
import base64
import binascii
from contextlib import contextmanager
from datetime import datetime
from hashlib import sha256
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import threading
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from xml.etree import ElementTree

PATH = "/api/hikvision/events"
ORIGIN = "https://rpehngjvwcnipvkouluu.supabase.co"
RPC = "/rest/v1/rpc/cms_aru_hikvision_device"
MAX_BODY = 16 * 1024
MAX_PENDING = 10_000
ACTIONS = {"checkIn": "start", "breakOut": "temporary_exit", "breakIn": "return", "checkOut": "end"}
COMPLETE = {"accepted", "duplicate", "pilot", "before_cutover"}
REVIEW = {"conflict", "review_mapping", "review_order", "review_plan", "review_time", "invalid"}


class InvalidEvent(ValueError):
    pass


class DeliveryUnavailable(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def strict_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InvalidEvent()
        result[key] = value
    return result


def xml_alert(body):
    if "<!" in body:
        raise InvalidEvent()
    root = ElementTree.fromstring(body)
    if root.tag.rsplit("}", 1)[-1] != "EventNotificationAlert":
        raise InvalidEvent()

    def fields(node):
        return strict_object((child.tag.rsplit("}", 1)[-1], child) for child in node)

    children = fields(root)
    event = children.get("AccessControllerEvent")
    payload = {key: value.text for key, value in children.items() if not len(value)}
    if event is not None:
        payload["AccessControllerEvent"] = {
            key: value.text for key, value in fields(event).items() if not len(value)
        }
    return payload


def eat_time(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[+]03:00", value
    ):
        raise InvalidEvent()
    datetime.fromisoformat(value)
    return value


def normalize(body, media_type):
    """Return only the four fields the existing CMS RPC is allowed to receive."""
    try:
        text = body.decode("utf-8")
        if media_type == "application/json":
            alert = json.loads(text, object_pairs_hook=strict_object)
        else:
            alert = xml_alert(text)
        if not isinstance(alert, dict) or not isinstance(alert.get("eventType"), str):
            raise InvalidEvent()
        if alert["eventType"] != "AccessControllerEvent" or alert.get("eventState") == "inactive":
            return None
        details = alert.get("AccessControllerEvent")
        if not isinstance(details, dict):
            raise InvalidEvent()
        flag = details.get("attendanceStatus")
        if not isinstance(flag, str):
            return None
        action = ACTIONS.get(flag)
        if not action:
            return None
        employee = details.get("employeeNoString")
        serial = details.get("serialNo")
        if type(serial) is int:
            serial = str(serial)
        if not isinstance(serial, str) or not re.fullmatch(r"[0-9]{1,20}", serial):
            raise InvalidEvent()
        if not isinstance(employee, str) or not re.fullmatch(r"[A-Z0-9]{1,24}", employee):
            raise InvalidEvent()
        device_time = eat_time(alert.get("dateTime"))
        if details.get("time") is not None and eat_time(details["time"]) != device_time:
            raise InvalidEvent()
        return {"source_event_id": str(int(serial)), "employee_id": employee,
                "occurred_at": device_time, "action": action}
    except (UnicodeError, ValueError, ElementTree.ParseError, RecursionError):
        raise InvalidEvent() from None


class Inbox:
    def __init__(self, path):
        self.path = path
        with self.connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS deliveries (
                serial TEXT PRIMARY KEY, fingerprint BLOB NOT NULL,
                payload TEXT, status TEXT NOT NULL DEFAULT 'pending'
            )""")
            db.execute("""CREATE INDEX IF NOT EXISTS pending ON deliveries(length(serial), serial)
                WHERE status='pending'""")
            db.execute("""CREATE INDEX IF NOT EXISTS awaiting_review_or_delivery ON deliveries(serial)
                WHERE payload IS NOT NULL""")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=3, isolation_level=None)
        try:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA secure_delete=ON")
            yield db
        finally:
            db.close()

    def accept(self, event):
        serial = event["source_event_id"]
        payload = json.dumps(event, sort_keys=True, separators=(",", ":"))
        fingerprint = sha256(payload.encode()).digest()
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            saved = db.execute("SELECT fingerprint FROM deliveries WHERE serial=?", (serial,)).fetchone()
            if saved:
                return "duplicate" if compare_digest(saved[0], fingerprint) else "conflict"
            unprocessed = db.execute("SELECT count(*) FROM deliveries WHERE payload IS NOT NULL").fetchone()[0]
            if unprocessed >= MAX_PENDING:
                return "full"
            db.execute("INSERT INTO deliveries(serial, fingerprint, payload) VALUES(?, ?, ?)",
                       (serial, fingerprint, payload))
            db.commit()
        return "queued"

    def pending(self):
        with self.connect() as db:
            return db.execute("""SELECT serial, payload FROM deliveries WHERE status='pending'
                ORDER BY length(serial), serial LIMIT 1""").fetchone()

    def finish(self, serial, status):
        with self.connect() as db:
            db.execute("UPDATE deliveries SET status=?, payload=CASE WHEN ? THEN NULL ELSE payload END WHERE serial=?",
                       (status, status in COMPLETE, serial))

    def status_counts(self):
        with self.connect() as db:
            return dict(db.execute("SELECT status, count(*) FROM deliveries GROUP BY status"))


class Cms:
    def __init__(self, config):
        self.config = config
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def send(self, event=None):
        config = self.config
        payload = {"p_terminal_serial": config["terminal_serial"],
                   "p_cutover": config["cutover"], "p_event": event}
        request = Request(ORIGIN + RPC, json.dumps(payload).encode(), method="POST", headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "apikey": config["publishable_key"],
            "x-hikvision-key": config["device_key"],
        })
        try:
            with self.opener.open(request, timeout=8) as response:
                reply = response.read(4097)
                if len(reply) > 4096:
                    raise DeliveryUnavailable()
                result = json.loads(reply)
            if not isinstance(result, dict) or not isinstance(result.get("status"), str):
                raise DeliveryUnavailable()
            return result["status"]
        except (HTTPError, URLError, OSError, ValueError, RecursionError):
            raise DeliveryUnavailable() from None


def deliver_one(inbox, cms):
    row = inbox.pending()
    if row is None:
        return False
    serial, payload = row
    status = cms.send(json.loads(payload))
    if status not in COMPLETE | REVIEW:
        raise DeliveryUnavailable()
    inbox.finish(serial, status)
    return True


def drain(inbox, cms, stop):
    """Reuse the device RPC on retry, including after a lost upstream response."""
    unavailable = False
    while not stop.is_set():
        try:
            delivered = deliver_one(inbox, cms)
            if unavailable:
                print("hikvision_delivery_recovered", file=sys.stderr, flush=True)
                unavailable = False
            if not delivered:
                stop.wait(1)
        except (DeliveryUnavailable, sqlite3.Error):
            if not unavailable:
                print("hikvision_delivery_unavailable", file=sys.stderr, flush=True)
                unavailable = True
            stop.wait(10)


def basic_match(header, expected):
    if not header or len(header) > 512:
        return False
    scheme, separator, token = header.partition(" ")
    if not separator or scheme.lower() != "basic":
        return False
    try:
        supplied = base64.b64decode(token, validate=True)
    except (ValueError, binascii.Error):
        return False
    return compare_digest(supplied, expected)


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def respond(self, code, challenge=False):
        self.send_response(code)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        if challenge:
            self.send_header("WWW-Authenticate", 'Basic realm="Arusha attendance"')
        self.end_headers()

    def do_POST(self):
        if self.path != PATH:
            return self.respond(404)
        if not basic_match(self.headers.get("Authorization"), self.server.expected):
            return self.respond(401, challenge=True)
        if self.headers.get("Transfer-Encoding"):
            return self.respond(400)
        lengths = self.headers.get_all("Content-Length", [])
        if len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,9}", lengths[0]):
            return self.respond(411)
        length = int(lengths[0])
        if not 0 < length <= MAX_BODY:
            return self.respond(413)
        media = self.headers.get_content_type()
        if media not in {"application/json", "application/xml", "text/xml"}:
            return self.respond(415)
        try:
            body = self.rfile.read(length)
            if len(body) != length:
                return self.respond(400)
            event = normalize(body, media)
        except (InvalidEvent, OSError):
            return self.respond(400)
        if event is None:
            return self.respond(200)
        try:
            status = self.server.inbox.accept(event)
        except sqlite3.Error:
            return self.respond(503)
        return self.respond({"queued": 200, "duplicate": 200, "conflict": 409, "full": 503}[status])


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port, inbox, expected):
        super().__init__(("127.0.0.1", port), Receiver)
        self.inbox = inbox
        self.expected = expected

    def handle_error(self, _request, _client_address):
        # HTTP disconnects and malformed input must never expose headers or payloads.
        pass


def load_config(path):
    config = json.loads(path.read_text())
    if set(config) != {"http_password", "terminal_serial", "cutover", "device_key", "publishable_key"}:
        raise ValueError()
    if not re.fullmatch(r"[A-Za-z0-9_-]{20,96}", config["http_password"]):
        raise ValueError()
    if not re.fullmatch(r"[0-9a-f]{64}", config["device_key"]) or config["device_key"] == config["http_password"]:
        raise ValueError()
    if not re.fullmatch(r"[!-~]{1,128}", config["terminal_serial"]):
        raise ValueError()
    if not re.fullmatch(r"[A-Za-z0-9_.-]{20,2048}", config["publishable_key"]):
        raise ValueError()
    eat_time(config["cutover"])
    return config


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Check the CMS device binding without an event")
    parser.add_argument("--counts", action="store_true", help="Print inbox counts without event data")
    args = parser.parse_args()
    os.umask(0o077)
    try:
        if args.counts:
            inbox = Inbox(Path(os.environ["STATE_DIRECTORY"]) / "events.sqlite3")
            print(json.dumps(inbox.status_counts(), sort_keys=True))
            return 0
        config = load_config(Path(os.environ["CREDENTIALS_DIRECTORY"]) / "ingress.json")
        cms = Cms(config)
        if args.check:
            if cms.send() != "ready":
                raise DeliveryUnavailable()
            print("CMS Hikvision source ready")
            return 0
        inbox = Inbox(Path(os.environ["STATE_DIRECTORY"]) / "events.sqlite3")
        expected = ("aru-hikvision:" + config["http_password"]).encode("ascii")
        with Server(8789, inbox, expected) as server:
            stop = threading.Event()
            worker = threading.Thread(target=drain, args=(inbox, cms, stop), daemon=True)
            worker.start()
            try:
                server.serve_forever()
            finally:
                stop.set()
                worker.join(timeout=9)
    except (DeliveryUnavailable, OSError, ValueError, AttributeError, KeyError, TypeError, sqlite3.Error):
        print("hikvision_ingress_configuration_or_binding_failed", file=sys.stderr)
        return 78
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

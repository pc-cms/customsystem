#!/usr/bin/env python3
"""Arusha Hikvision pilot. Reads and reports aggregates from one synthetic profile."""
import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import getpass
import hashlib
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import (
    build_opener, HTTPDigestAuthHandler, HTTPPasswordMgrWithDefaultRealm,
    HTTPRedirectHandler, HTTPSHandler, ProxyHandler, Request,
)
from uuid import uuid4
from xml.etree import ElementTree

ORIGIN = "https://192.168.1.17"
MODEL = "DS-K1T342MFWX-E1"
VERSION = "V4.48.40"
BUILD = "260629"
LOCAL_CONFIG = Path("/etc/arusha-hikvision-collector/device.json")
EAT = timezone(timedelta(hours=3))
MAX_BODY = 512 * 1024
MARKS = {
    "checkIn": "check_in",
    "breakOut": "break_out",
    "breakIn": "break_in",
    "checkOut": "check_out",
}


class CollectorError(Exception):
    pass


class PinnedConnection(HTTPSConnection):
    def __init__(self, host, *, pin, **kwargs):
        super().__init__(host, **kwargs)
        self.pin = pin

    def connect(self):
        super().connect()
        certificate = self.sock.getpeercert(binary_form=True)
        if not certificate or not secrets.compare_digest(hashlib.sha256(certificate).hexdigest(), self.pin):
            self.close()
            raise CollectorError("terminal_certificate_mismatch")


class PinnedHTTPS(HTTPSHandler):
    def __init__(self, pin):
        # This one LAN origin uses an independently verified certificate pin.
        # PinnedConnection checks it before sending any HTTP request or credential.
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        super().__init__(context=context)
        self.pin = pin

    def https_open(self, req):
        if req.host != "192.168.1.17":
            raise CollectorError("unexpected_origin")
        return self.do_open(
            lambda host, **kwargs: PinnedConnection(host, pin=self.pin, **kwargs),
            req, context=self._context,
        )


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class SingleChallengeDigest(HTTPDigestAuthHandler):
    def retry_http_digest_auth(self, req, auth):
        if req.has_header("Authorization"):
            return None
        return super().retry_http_digest_auth(req, auth)


class Device:
    def __init__(self, config):
        self.config = config
        pin, login, password = (config.get(k) for k in ("certificate_sha256", "login", "password"))
        if not isinstance(pin, str) or not re.fullmatch(r"[0-9a-f]{64}", pin):
            raise CollectorError("verified_certificate_fingerprint_required")
        if not all(isinstance(x, str) and x for x in (login, password)):
            raise CollectorError("terminal_credentials_required")
        if (not isinstance(config.get("test_id"), str) or len(config["test_id"]) > 64
                or any(ord(c) < 32 or ord(c) == 127 for c in config["test_id"])):
            raise CollectorError("invalid_test_profile")
        passwords = HTTPPasswordMgrWithDefaultRealm()
        passwords.add_password(None, ORIGIN, login, password)
        self.http = build_opener(
            ProxyHandler({}), PinnedHTTPS(pin), NoRedirect(), SingleChallengeDigest(passwords)
        )

    def _read(self, path, body=None):
        req = Request(ORIGIN + path, headers={"Accept": "application/json, application/xml"})
        if body is not None:
            req.data = json.dumps(body, separators=(",", ":")).encode()
            req.add_header("Content-Type", "application/json")
        try:
            with self.http.open(req, timeout=8) as response:
                data = response.read(MAX_BODY + 1)
        except HTTPError as exc:
            raise CollectorError(f"terminal_http_{exc.code}") from None
        except (URLError, OSError):
            raise CollectorError("terminal_connection_failed") from None
        if len(data) > MAX_BODY:
            raise CollectorError("terminal_reply_too_large")
        return data

    def verify(self):
        try:
            document = ElementTree.fromstring(self._read("/ISAPI/System/deviceInfo"))
        except ElementTree.ParseError:
            raise CollectorError("invalid_device_info") from None
        info = {e.tag.rsplit("}", 1)[-1]: (e.text or "").strip() for e in document}
        firmware = info.get("firmwareVersion", "")
        build = info.get("firmwareReleasedDate", "")
        if (info.get("model") != MODEL
                or firmware not in (VERSION, VERSION + " build " + BUILD)
                or (firmware == VERSION and build not in (BUILD, "build " + BUILD))):
            raise CollectorError("terminal_model_or_firmware_mismatch")
        serial = info.get("serialNumber")
        if not serial or (self.config.get("serial") and self.config["serial"] != serial):
            raise CollectorError("terminal_identity_mismatch")
        return serial

    def count(self):
        value = decode(self._read("/ISAPI/AccessControl/UserInfo/Count?format=json"))
        count = value.get("UserInfoCount", {}).get("userNumber")
        if type(count) is not int or count < 0:
            raise CollectorError("invalid_user_count")
        return count

    def search(self, start, end, *, test_only=True):
        test_id = self.config["test_id"]
        if test_only and not test_id:
            raise CollectorError("synthetic_profile_required")
        query = {
            "searchID": uuid4().hex, "searchResultPosition": 0, "maxResults": 30,
            "startTime": start.isoformat(timespec="seconds"),
            "endTime": end.isoformat(timespec="seconds"),
            "major": 0, "minor": 0, "picEnable": False,
        }
        if test_only:
            query["employeeNoString"] = test_id
        for _ in range(20):
            payload = decode(self._read("/ISAPI/AccessControl/AcsEvent?format=json", {"AcsEventCond": query}))
            page = payload.get("AcsEvent")
            if not isinstance(page, dict):
                raise CollectorError("invalid_event_page")
            status = page.get("responseStatusStrg")
            rows = page.get("InfoList", [])
            if (status not in ("OK", "MORE", "NO MATCH") or not isinstance(rows, list)
                    or type(page.get("numOfMatches")) is not int
                    or page["numOfMatches"] != len(rows)
                    or not all(isinstance(row, dict) for row in rows)
                    or (status == "NO MATCH" and rows)):
                raise CollectorError("invalid_event_page")
            yield from rows
            if status != "MORE":
                return
            if not rows:
                raise CollectorError("incomplete_event_page")
            query["searchResultPosition"] += len(rows)
        raise CollectorError("event_page_limit")


def decode(data):
    try:
        value = json.loads(data)
    except (ValueError, UnicodeError):
        raise CollectorError("invalid_terminal_json") from None
    if not isinstance(value, dict):
        raise CollectorError("invalid_terminal_reply")
    return value


def summarize(rows, test_id):
    seen = {}
    result = Counter()
    for row in rows:
        if row.get("employeeNoString") != test_id:
            result["non_test_rows_discarded"] += 1
            continue
        status = row.get("attendanceStatus")
        action = MARKS.get(status) if isinstance(status, str) else None
        if not action:
            result["other_test_events"] += 1
            continue
        serial = row.get("serialNo")
        stamp = row.get("time")
        try:
            event_time = datetime.fromisoformat(stamp)
        except (TypeError, ValueError):
            event_time = None
        if type(serial) is not int or serial < 0 or not event_time or event_time.utcoffset() != EAT.utcoffset(None):
            result["invalid_test_events"] += 1
            continue
        signature = (event_time, action)
        if serial in seen:
            key = "duplicate_test_events" if seen[serial] == signature else "conflicting_test_events"
        else:
            seen[serial] = signature
            key = action
        result[key] += 1
    return dict(result)


def require_local_root():
    if os.geteuid() != 0 or not sys.stdin.isatty() or not sys.stderr.isatty():
        raise CollectorError("configuration_requires_local_root_terminal")


def save_configuration(config, replace=False):
    LOCAL_CONFIG.parent.mkdir(mode=0o700, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=LOCAL_CONFIG.parent)
    try:
        with os.fdopen(fd, "w") as file:
            json.dump(config, file)
            file.flush()
            os.fsync(file.fileno())
        if replace:
            os.replace(name, LOCAL_CONFIG)
        else:
            os.link(name, LOCAL_CONFIG)
    finally:
        Path(name).unlink(missing_ok=True)


def configure():
    require_local_root()
    if LOCAL_CONFIG.exists():
        raise CollectorError("configuration_already_exists")
    config = {
        "certificate_sha256": input("Verified terminal certificate SHA-256: ").strip().lower().replace(":", ""),
        "login": input("Hikvision login: ").strip(),
        "password": getpass.getpass("Hikvision password: "),
        "test_id": input("Synthetic terminal Employee ID (Enter to check connection only): "),
    }
    device = Device(config)
    config["serial"] = device.verify()
    print(f"Verified terminal. Existing person records: {device.count()}.")
    save_configuration(config)
    print("Credentials saved for the separate systemd service.")


def set_test_profile():
    require_local_root()
    config = decode(LOCAL_CONFIG.read_bytes())
    test_id = input("Synthetic terminal Employee ID: ")
    if not test_id or len(test_id) > 64 or any(ord(c) < 32 or ord(c) == 127 for c in test_id):
        raise CollectorError("invalid_test_profile")
    config["test_id"] = test_id
    save_configuration(config, replace=True)
    print("Test profile saved. Restart the collector to read the test marks.")


def run(device, once):
    device.verify()
    print(json.dumps({"mode": "read_only_pilot", "terminal_records": device.count()}), flush=True)
    while device.config["test_id"]:
        end = datetime.now(EAT).replace(microsecond=0)
        try:
            stats = summarize(device.search(end - timedelta(minutes=30), end), device.config["test_id"])
        except CollectorError as exc:
            print(str(exc), file=sys.stderr, flush=True)
            if once or str(exc) in (
                "terminal_certificate_mismatch", "terminal_http_401", "terminal_http_403",
            ):
                raise
        else:
            print(json.dumps({"mode": "read_only_pilot", "last_30_min": stats}), flush=True)
            if once:
                return
        time.sleep(60)
    if not once:
        print("Connection verified. Configure the synthetic profile to begin event checks.", flush=True)
        while True:
            time.sleep(300)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=("configure", "set-test-profile", "check", "run"))
    mode = parser.parse_args().mode
    try:
        if mode == "configure":
            configure()
        elif mode == "set-test-profile":
            set_test_profile()
        else:
            directory = os.environ.get("CREDENTIALS_DIRECTORY")
            path = Path(directory) / "device" if directory else LOCAL_CONFIG
            config = decode(path.read_bytes())
            run(Device(config), once=mode == "check")
    except CollectorError as exc:
        print(str(exc), file=sys.stderr)
        return 78
    except (OSError, ValueError, TypeError, AttributeError):
        print("collector_io_or_configuration_error", file=sys.stderr)
        return 78
    return 0


if __name__ == "__main__":
    sys.exit(main())

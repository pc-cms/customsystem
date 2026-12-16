"""Read one existing jackpot feed and forward a normalized snapshot to CMS.

Optional job. Run from the existing collector on the casino network. It uses
a Jackpot Studio ingest key from its environment. No listener.
"""
from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import re
import socket
import ssl
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from time import monotonic, sleep
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


class RefuseRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def amount(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        number = Decimal(str(value))
        if not number.is_finite() or number < 0 or number >= Decimal(10) ** 20:
            return None
        minor = number * 100
        return str(int(minor)) if minor == minor.to_integral_value() else None
    except InvalidOperation:
        return None


def milliseconds(value, assume_utc=False):
    if isinstance(value, (int, Decimal)) and not isinstance(value, bool):
        return int(value if value >= 10**12 else value * 1000)
    if not isinstance(value, str):
        return 0
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if stamp.tzinfo is None and assume_utc:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return int(stamp.timestamp() * 1000) if stamp.tzinfo else 0
    except (ValueError, OverflowError):
        return 0


def normalize(data, adapter):
    if adapter == "ace":
        rows = data["message1"]["info"]
        records = [
            {"jackpotId": str(r["ident"]), "name": str(r["name"]), "amount": amount(r.get("value")),
             "updatedAt": milliseconds(r.get("utcnow"), assume_utc=True)}
            for r in rows
        ]
        return records, normalize_wins(data.get("message3", {}).get("info", []))
    collected = [
        {"jackpotId": str(r["id"]), "name": str(r["name"]), "amount": amount(r.get("value")),
         "updatedAt": milliseconds(r.get("updated_at") or r.get("utcnow") or r.get("last_update")
                                   or r.get("updatedAt") or r.get("timestamp") or data.get("fetched_at"), assume_utc=True)}
        for r in data["jackpots"]
    ]
    return collected, normalize_wins([data["last_win"]] if isinstance(data.get("last_win"), dict) else [])


def normalize_wins(rows):
    wins = []
    for r in rows:
        time = milliseconds(r.get("utcnow"), assume_utc=True)
        paid = amount(r.get("value"))
        if time <= 0 or paid is None or paid == "0":
            continue
        identity = [str(r["ident"]), str(r.get("term") or ""), time, paid]
        wins.append({"id": hashlib.sha256(json.dumps(identity).encode()).hexdigest(),
                     "jackpotId": identity[0], "terminal": identity[1], "at": time, "amount": paid,
                     "name": str(r["name"])})
    return wins


def read_snapshot(args):
    feed = urlsplit(args.feed)
    if feed.username or feed.password or feed.query or feed.fragment or not feed.hostname:
        raise ValueError("Expected a fixed feed URL without credentials or query")
    if args.adapter == "ace" and (feed.scheme != "https" or feed.path != "/jpdata/one"):
        raise ValueError("Raw ACE feed requires HTTPS and /jpdata/one")
    if args.adapter == "collector" and feed.path != "/api/jackpots":
        raise ValueError("Collector feed requires /api/jackpots")
    if feed.scheme == "http" and (args.adapter != "collector" or feed.hostname not in ("localhost", "127.0.0.1", "::1")):
        raise ValueError("Plain HTTP is allowed only for a collector on loopback")
    if feed.scheme not in ("http", "https"):
        raise ValueError("Invalid feed transport")
    if args.tls_name or args.tls_pin:
        if not args.ca or not args.tls_name or not re.fullmatch("[a-f0-9]{64}", args.tls_pin or "") or feed.scheme != "https":
            raise ValueError("Pinned HTTPS requires a CA, certificate name and certificate digest")
        context = ssl.create_default_context(cafile=args.ca)
        context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN

        class PinnedConnection(http.client.HTTPSConnection):
            def connect(self):
                raw = socket.create_connection((self.host, self.port), timeout=self.timeout)
                try:
                    self.sock = context.wrap_socket(raw, server_hostname=args.tls_name)
                    if hashlib.sha256(self.sock.getpeercert(binary_form=True)).hexdigest() != args.tls_pin:
                        raise ssl.SSLError("ACE certificate digest mismatch")
                except Exception:
                    raw.close()
                    if self.sock is not None:
                        self.sock.close()
                    raise

        connection = PinnedConnection(feed.hostname, port=feed.port, timeout=5)
        try:
            connection.request("GET", feed.path, headers={"Accept": "application/json", "Cache-Control": "no-cache"})
            response = connection.getresponse()
            if response.status != 200:
                raise RuntimeError(f"Feed HTTP {response.status}")
            data = response.read(1_000_001)
        finally:
            connection.close()
    else:
        context = ssl.create_default_context(cafile=args.ca) if args.ca else ssl.create_default_context()
        reader = build_opener(RefuseRedirect(), HTTPSHandler(context=context))
        with reader.open(Request(args.feed, headers={"Accept": "application/json", "Cache-Control": "no-cache"}), timeout=5) as response:
            data = response.read(1_000_001)
    if len(data) > 1_000_000:
        raise ValueError("Feed exceeds maximum response size")
    return json.loads(data, parse_float=Decimal)


def publish(args):
    data = read_snapshot(args)
    records, wins = normalize(data, args.adapter)
    if args.check_only:
        fresh = sum(r["updatedAt"] >= int(datetime.now().timestamp()*1000)-15000 for r in records)
        print(f"{args.source}: {len(records)} records, {fresh} fresh")
        return
    api = urlsplit(args.destination)
    if (api.scheme != "https" or not api.hostname or api.username or api.password
            or not api.path.endswith("/functions/v1/jp-studio-feed")):
        raise ValueError("CMS destination requires a trusted HTTPS ingest URL")
    raw = args.adapter == "ace"
    snapshot = {
        "namespace": "ace.raw.v1" if raw else "collector.normalized.v1",
        "location_code": args.location, "source_id": args.source,
        "name": args.name, "currency": args.currency, "records": records, "wins": wins[-100:],
        "healthy": raw or (data.get("status") == "live" and not data.get("error")),
        "sequence": int(datetime.now().timestamp() * 1000),
    }
    writer = build_opener(RefuseRedirect())
    headers = {"Content-Type": "application/json", "x-jp-ingest-key": Path(args.key_file).read_text(encoding="ascii").strip() if args.key_file else os.environ["JP_STUDIO_INGEST_KEY"]}
    with writer.open(Request(args.destination, json.dumps(snapshot).encode(), headers=headers, method="POST"), timeout=5) as response:
        result = json.load(response)
    if result.get("ok") is not True:
        raise RuntimeError("CMS did not accept jackpot snapshot")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adapter", required=True, choices=("ace", "collector"))
    parser.add_argument("--feed", required=True)
    parser.add_argument("--destination")
    parser.add_argument("--ca")
    parser.add_argument("--tls-name")
    parser.add_argument("--tls-pin")
    parser.add_argument("--key-file")
    parser.add_argument("--check-only", action="store_true")
    parser.add_argument("--seconds", type=int, default=0)
    parser.add_argument("--location", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--currency", default="TZS")
    args = parser.parse_args()
    if not args.check_only and not args.destination:
        parser.error("--destination is required when sending")
    if args.seconds < 0 or args.seconds > 65:
        parser.error("--seconds must be between 0 and 65")
    until = monotonic() + args.seconds
    while True:
        try:
            publish(args)
        except Exception as error:
            if not args.seconds:
                raise
            print(f"{args.source}: {type(error).__name__}: {error}", flush=True)
        if monotonic() >= until:
            break
        sleep(5)

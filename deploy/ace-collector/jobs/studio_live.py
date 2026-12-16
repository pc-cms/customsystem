"""Read one existing jackpot feed and forward a normalized snapshot to CMS.

Optional job. Run from the existing collector on the casino network. It uses
the collector's location and ingest key from its environment. No listener.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import ssl
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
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


def publish(args):
    feed = urlsplit(args.feed)
    api = urlsplit(args.destination)
    if (api.scheme != "https" or not api.hostname or api.username or api.password
            or not api.path.endswith("/functions/v1/jp-studio-feed")):
        raise ValueError("CMS destination requires a trusted HTTPS ingest URL")
    if feed.username or feed.password or feed.scheme not in ("http", "https"):
        raise ValueError("Expected a read-only HTTPS ACE or local HTTP collector feed")
    if feed.scheme == "http" and (args.adapter != "collector" or feed.hostname not in ("localhost", "127.0.0.1", "::1")):
        raise ValueError("Plain HTTP is allowed only for a collector on loopback")
    context = ssl.create_default_context(cafile=args.ca) if args.ca else ssl.create_default_context()
    reader = build_opener(RefuseRedirect(), HTTPSHandler(context=context))
    with reader.open(Request(args.feed, headers={"Accept": "application/json", "Cache-Control": "no-cache"}), timeout=5) as response:
        data = json.loads(response.read(1_000_000), parse_float=Decimal)
    records, wins = normalize(data, args.adapter)
    raw = args.adapter == "ace"
    snapshot = {
        "namespace": "ace.raw.v1" if raw else "collector.normalized.v1",
        "location_code": args.location, "source_id": args.source,
        "name": args.name, "currency": args.currency, "records": records, "wins": wins[-100:],
        "healthy": raw or (data.get("status") == "live" and not data.get("error")),
        "sequence": int(datetime.now().timestamp() * 1000),
    }
    writer = build_opener(RefuseRedirect())
    headers = {"Content-Type": "application/json", "x-ace-key": os.environ["ACE_INGEST_KEY"]}
    with writer.open(Request(args.destination, json.dumps(snapshot).encode(), headers=headers, method="POST"), timeout=5) as response:
        result = json.load(response)
    if result.get("ok") is not True:
        raise RuntimeError("CMS did not accept jackpot snapshot")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adapter", required=True, choices=("ace", "collector"))
    parser.add_argument("--feed", required=True)
    parser.add_argument("--destination", required=True)
    parser.add_argument("--ca")
    parser.add_argument("--location", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--currency", default="TZS")
    publish(parser.parse_args())

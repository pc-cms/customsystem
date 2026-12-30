#!/usr/bin/env python3
"""Provision one Mwanza systemd credential at a time from the authorized HAPA console."""
import argparse
from datetime import datetime, timedelta, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import secrets
import subprocess
import sys
import warnings

warnings.filterwarnings("error", category=getpass.GetPassWarning)
STORE = Path("/etc/credstore.encrypted")
EAT = timezone(timedelta(hours=3))


def encrypt(name, value):
    target = STORE / f"mwz-hikvision-{name}.cred"
    encoded = subprocess.run(
        ["/usr/bin/systemd-creds", "encrypt", "--with-key=host", "--name=" + name, "-", "-"],
        input=json.dumps(value).encode(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
    ).stdout
    with target.open("xb") as output:
        output.write(encoded)


def provision_device(args):
    if not re.fullmatch(r"[A-Z0-9]{1,24}", args.pilot_id):
        raise SystemExit("An explicitly excluded Mwanza pilot ID is required.")
    config = {
        "serial": "LD7005461",
        "login": args.login,
        "password": getpass.getpass("Mwanza Hikvision password: "),
        "test_id": args.pilot_id,
    }
    if not config["login"] or not config["password"]:
        raise SystemExit("Mwanza Hikvision login and password are required.")
    collector = runpy.run_path(str(Path(__file__).with_name("collector.py")))
    device = collector["Device"](config.copy())
    del device.config["serial"]
    try:
        serial = device.verify()
    except collector["CollectorError"]:
        raise SystemExit("Pinned Hikvision identity check failed. Credential was not stored.") from None
    if not re.fullmatch(r"[A-Za-z0-9_-]*LD7005461", serial):
        raise SystemExit("Unexpected terminal serial. Credential was not stored.")
    config["serial"] = serial
    encrypt("device", config)
    print(f"MWZ device credential encrypted. Verified canonical serial: {serial}")


def provision_cms(args):
    if not re.fullmatch(r"[A-Za-z0-9_-]*LD7005461", args.serial):
        raise SystemExit("Verified canonical Mwanza serial required.")
    if not re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+03:00", args.cutoff):
        raise SystemExit("Use a prospective cutoff in ISO 8601 with +03:00.")
    if datetime.fromisoformat(args.cutoff) <= datetime.now(EAT):
        raise SystemExit("Use a prospective cutoff.")
    publishable = input("CMS publishable (anon) key: ").strip()
    if not publishable:
        raise SystemExit("CMS publishable key required.")
    gateway_key, device_key = secrets.token_hex(32), secrets.token_hex(32)
    username = "mwz-ld7005461"
    encrypt("cms", {
        "site": "hik.mwanza.casinosystem.app", "terminal_serial": args.serial,
        "first_live_at": args.cutoff, "username": username, "anon_key": publishable,
        "gateway_key": gateway_key, "device_key": device_key,
    })
    print(json.dumps({
        "username": username, "first_live_at": args.cutoff,
        "gateway_verifier_hex": hashlib.sha256(gateway_key.encode()).hexdigest(),
        "device_verifier_hex": hashlib.sha256(device_key.encode()).hexdigest(),
    }))


def main():
    parser = argparse.ArgumentParser()
    modes = parser.add_subparsers(dest="mode", required=True)
    device = modes.add_parser("device")
    device.add_argument("--login", required=True)
    device.add_argument("--pilot-id", required=True)
    cms = modes.add_parser("cms")
    cms.add_argument("--serial", required=True)
    cms.add_argument("--cutoff", required=True)
    args = parser.parse_args()
    if os.geteuid() != 0 or not sys.stdin.isatty() or not sys.stderr.isatty():
        raise SystemExit("Use an authorized HAPA root terminal.")
    os.umask(0o077)
    if not STORE.is_dir() or (STORE / f"mwz-hikvision-{args.mode}.cred").exists():
        raise SystemExit("Protected directory unavailable or this credential already exists.")
    try:
        (provision_device if args.mode == "device" else provision_cms)(args)
    except (OSError, ValueError, subprocess.CalledProcessError):
        raise SystemExit("MWZ credential provisioning failed.") from None


if __name__ == "__main__":
    main()

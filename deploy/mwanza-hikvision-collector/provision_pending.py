#!/usr/bin/env python3
"""Prepare and bind protected Mwanza credentials in separate operations."""
import argparse
from datetime import datetime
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

HERE = Path(__file__).resolve().parent
PROVISION = runpy.run_path(str(HERE / "provision_separate.py"))
STORE = PROVISION["STORE"]
encrypt = PROVISION["encrypt"]


def load_pending(name):
    path = STORE / f"mwz-hikvision-{name}.cred"
    data = subprocess.run(
        ["/usr/bin/systemd-creds", "decrypt", "--name=" + name, str(path), "-"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
    ).stdout
    return json.loads(data)


def prepare_cms():
    name = "cms-pending"
    if not (STORE / f"mwz-hikvision-{name}.cred").exists():
        encrypt(name, {"gateway_key": secrets.token_hex(32), "device_key": secrets.token_hex(32)})
    keys = load_pending(name)
    print(json.dumps({
        "username": "mwz-ld7005461",
        "gateway_verifier_hex": hashlib.sha256(keys["gateway_key"].encode()).hexdigest(),
        "device_verifier_hex": hashlib.sha256(keys["device_key"].encode()).hexdigest(),
    }))


def prepare_device(args):
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise SystemExit("Use the authorized HAPA interactive terminal.")
    if (STORE / "mwz-hikvision-device-pending.cred").exists():
        raise SystemExit("Pending device credential already exists.")
    config = {"serial": "LD7005461", "login": args.login,
              "password": getpass.getpass("Mwanza Hikvision password: "), "test_id": "UNBOUND"}
    if not config["login"] or not config["password"]:
        raise SystemExit("Mwanza Hikvision login and password are required.")
    collector = runpy.run_path(str(HERE / "collector.py"))
    device = collector["Device"](config.copy())
    del device.config["serial"]
    try:
        serial = device.verify()
    except collector["CollectorError"]:
        raise SystemExit("Pinned Hikvision identity check failed. Credential was not stored.") from None
    if not re.fullmatch(r"[A-Za-z0-9_-]*LD7005461", serial):
        raise SystemExit("Unexpected terminal serial. Credential was not stored.")
    config["serial"] = serial
    del config["test_id"]
    encrypt("device-pending", config)
    print(f"Verified canonical serial: {serial}")


def bind_device(args):
    if not re.fullmatch(r"[A-Z0-9]{1,24}", args.pilot_id):
        raise SystemExit("Supply the confirmed excluded Mwanza pilot ID.")
    config = load_pending("device-pending")
    config["test_id"] = args.pilot_id
    encrypt("device", config)


def bind_cms(args):
    if not sys.stdin.isatty() or not sys.stderr.isatty():
        raise SystemExit("Use the authorized HAPA interactive terminal.")
    if not re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\+03:00", args.cutoff):
        raise SystemExit("Set the cutoff in EAT with +03:00.")
    if datetime.fromisoformat(args.cutoff) <= datetime.now(PROVISION["EAT"]):
        raise SystemExit("Set a future cutoff.")
    publishable = input("CMS publishable (anon) key: ").strip()
    if not publishable:
        raise SystemExit("CMS publishable key required.")
    config = load_pending("cms-pending")
    config.update({
        "site": "hik.mwanza.casinosystem.app", "terminal_serial": load_pending("device-pending")["serial"],
        "first_live_at": args.cutoff, "username": "mwz-ld7005461", "anon_key": publishable,
    })
    encrypt("cms", config)


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="mode", required=True)
    commands.add_parser("prepare-cms")
    commands.add_parser("prepare-device").add_argument("--login", required=True)
    commands.add_parser("bind-device").add_argument("--pilot-id", required=True)
    commands.add_parser("bind-cms").add_argument("--cutoff", required=True)
    args = parser.parse_args()
    if os.geteuid() != 0 or not STORE.is_dir():
        raise SystemExit("Use the authorized HAPA root session.")
    os.umask(0o077)
    try:
        if args.mode == "prepare-cms":
            prepare_cms()
        elif args.mode == "prepare-device":
            prepare_device(args)
        elif args.mode == "bind-device":
            bind_device(args)
        else:
            bind_cms(args)
    except (OSError, ValueError, subprocess.CalledProcessError):
        raise SystemExit("Protected Mwanza provisioning failed.") from None


if __name__ == "__main__":
    main()

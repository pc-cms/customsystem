#!/usr/bin/env python3
"""Arusha-only create-only personnel enrollment. Default mode reports counts."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import runpy
import sys
import unicodedata
from uuid import uuid4

HERE = Path(__file__).resolve().parent
USER_INFO = "/ISAPI/AccessControl/UserInfo/"
QUERY = "?format=json"
MAX_INPUT = 512 * 1024
ASSIGNED_ID = re.compile(r"[A-Z0-9]+\Z")


class EnrollmentError(Exception):
    pass


def message(reason):
    print(json.dumps(reason), flush=True)


def safe_name(name, max_name):
    return (isinstance(name, str) and 0 < len(name.encode("utf-8")) <= max_name
            and name == name.strip()
            and not any(unicodedata.category(c).startswith("C") for c in name)
            and bool(name.strip()))


def valid_id(number, max_id):
    return isinstance(number, str) and len(number) <= max_id and ASSIGNED_ID.fullmatch(number) is not None


def read_staff(stream):
    raw = stream.read(MAX_INPUT + 1)
    if len(raw) > MAX_INPUT:
        raise EnrollmentError("staff_input_too_large")
    try:
        packet = json.loads(raw)
    except (ValueError, UnicodeError):
        raise EnrollmentError("invalid_staff_snapshot") from None
    if (not isinstance(packet, dict)
            or set(packet) != {"casino", "source", "active_total", "staff"}
            or packet["casino"] != "ARU" or packet["source"] != "Staff Master"
            or type(packet["active_total"]) is not int
            or not isinstance(packet["staff"], list)
            or not 1 <= packet["active_total"] == len(packet["staff"]) <= 1500
            or any(not isinstance(row, dict) or set(row) != {"employee_id", "name"} for row in packet["staff"])):
        raise EnrollmentError("complete_arusha_staff_master_snapshot_required")
    return packet["staff"]


def search(device, decode, number=None):
    search_id = uuid4().hex
    condition = {"searchID": search_id, "searchResultPosition": 0, "maxResults": 30}
    if number is not None:
        condition["EmployeeNoList"] = [{"employeeNo": number}]
    rows = []
    for _ in range(51):
        packet = decode(device._read(USER_INFO+"Search"+QUERY, {"UserInfoSearchCond":condition}))
        page = packet.get("UserInfoSearch")
        if not isinstance(page, dict):
            raise EnrollmentError("invalid_terminal_person_response")
        items = page.get("UserInfo", [])
        status = page.get("responseStatusStrg")
        if (page.get("searchID") != search_id or status not in ("OK", "MORE", "NO MATCH")
                or not isinstance(items, list) or len(items) != page.get("numOfMatches")
                or any(not isinstance(item, dict) or not isinstance(item.get("employeeNo"), str)
                       or not item["employeeNo"] for item in items)):
            raise EnrollmentError("invalid_terminal_person_response")
        rows.extend(items)
        if status == "MORE":
            if not items:
                raise EnrollmentError("incomplete_person_pagination")
            condition["searchResultPosition"] += len(items)
            continue
        if len(rows) != page.get("totalMatches"):
            raise EnrollmentError("unstable_terminal_inventory")
        if number is not None and any(r["employeeNo"] != number for r in rows):
            raise EnrollmentError("terminal_returned_wrong_employee_id")
        return rows
    raise EnrollmentError("terminal_person_page_limit")


def name_key(name):
    return unicodedata.normalize("NFC", name).casefold()


def plan(staff, existing, max_id, max_name):
    ids = Counter(r["employee_id"] for r in staff if isinstance(r["employee_id"], str))
    names = Counter(name_key(r["name"]) for r in staff if safe_name(r["name"], max_name))
    current = {r["employeeNo"]:r for r in existing}
    if len(current) != len(existing):
        raise EnrollmentError("duplicate_terminal_ids")
    by_name = {name_key(row["name"]) for row in existing if isinstance(row.get("name"), str)}
    summary = Counter()
    create = []
    for row in staff:
        number,name = row["employee_id"],row["name"]
        if number is None or number == "":
            reason = "missing_employee_id"
        elif not valid_id(number,max_id):
            reason = "unsupported_employee_id"
        elif ids[number]!=1:
            reason = "duplicate_cms_employee_id"
        elif not safe_name(name,max_name):
            reason = "invalid_or_oversize_name"
        elif number in current:
            reason = "already_present" if current[number].get("name") == name else "existing_id_name_conflict"
        elif names[name_key(name)] > 1 or name_key(name) in by_name:
            reason = "name_collision_requires_review"
        else:
            reason = "create_pending"
            create.append((number,name))
        summary[reason] += 1
    return summary,create


def limit(profile, key):
    signed = profile.get(key)
    maximum = signed.get("@max") if isinstance(signed, dict) else None
    if type(maximum) is not int or not 1 <= maximum <= 128:
        raise EnrollmentError("missing_device_capability_"+key)
    return maximum


def limits(device, decode):
    caps = decode(device._read(USER_INFO+"capabilities"+QUERY))
    def find(node):
        if isinstance(node, dict):
            if "employeeNo" in node and "name" in node:
                return node
            for value in node.values():
                result=find(value)
                if result is not None:
                    return result
        return None
    profile=find(caps)
    if profile is None:
        raise EnrollmentError("missing_device_person_capabilities")
    return limit(profile,"employeeNo"),limit(profile,"name")


def create_person(device, decode, number, name):
    if search(device,decode,number):
        raise EnrollmentError("id_appeared_since_preflight")
    try:
        # Firmware 4.48.40 requires Valid on Record even with expiry disabled.
        # The two timestamps are required syntax and have no effect when disabled.
        result = decode(device._read(USER_INFO + "Record" + QUERY, {
            "UserInfo": {
                "employeeNo": number,
                "name": name,
                "userType": "normal",
                "checkUser": True,
                "Valid": {
                    "enable": False,
                    "beginTime": "2026-01-01T00:00:00",
                    "endTime": "2037-12-31T23:59:59",
                    "timeType": "local",
                },
                "localUIRight": False,
                "doorRight": "",
                "RightPlan": [],
            }
        }))
    except Exception:
        raise EnrollmentError("create_response_uncertain_read_back_before_retry") from None
    if result.get("statusCode")!=1:
        raise EnrollmentError("terminal_rejected_create")
    current=search(device,decode,number)
    if len(current)!=1 or current[0].get("name")!=name:
        raise EnrollmentError("new_person_readback_mismatch")
    person = current[0]
    plans = person.get("RightPlan") or []
    # The terminal lists its physical door even when no schedule is assigned.
    if (person.get("doorRight") or person.get("localUIRight")
            or not isinstance(plans, list)
            or any(not isinstance(plan, dict) or plan.get("planTemplateNo") for plan in plans)):
        raise EnrollmentError("unexpected_access_rights_on_new_record")
    if any(person.get(key, 0) != 0 for key in ("numOfFace", "numOfFP", "numOfCard")):
        raise EnrollmentError("unexpected_credentials_on_new_record")


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--limit", type=int, help="Maximum creates in this run")
    args=parser.parse_args()
    if args.limit is not None and (not args.apply or args.limit < 1):
        parser.error("--limit requires --apply and a positive count")
    collector=runpy.run_path(str(HERE/"collector.py"))
    decode=collector["decode"]
    done=0
    try:
        staff=read_staff(sys.stdin.buffer)
        config=decode(collector["LOCAL_CONFIG"].read_bytes())
        device=collector["Device"](config)
        device.verify()
        max_id,max_name=limits(device,decode)
        current=search(device,decode)
        if len(current)!=device.count():
            raise EnrollmentError("incomplete_terminal_inventory")
        summary,create=plan(staff,current,max_id,max_name)
        message({"mode":"apply" if args.apply else "preflight","staff":len(staff),
                 "existing_device_records":len(current),"results":dict(summary)})
        if not args.apply:
            return 0
        if summary["create_pending"]+summary["already_present"]!=len(staff):
            raise EnrollmentError("resolve_import_exceptions_before_enrollment")
        for number,name in create[:args.limit]:
            create_person(device,decode,number,name)
            done+=1
        if device.count()!=len(current)+done:
            raise EnrollmentError("post_import_count_mismatch")
        message({"created_and_verified":done,"existing_unchanged":len(current),
                 "remaining_candidates":len(create)-done})
    except (EnrollmentError,collector["CollectorError"]) as e:
        message({"problem":str(e),"created_and_verified":done})
        return 1
    except OSError:
        message({"problem":"io_failure","created_and_verified":done})
        return 1
    return 0


if __name__=="__main__":
    sys.exit(main())

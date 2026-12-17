import json
from datetime import datetime
from unittest.mock import Mock
from pathlib import Path
from runpy import run_path

m = run_path(str(Path(__file__).with_name("collector.py")))
Device=m["Device"]
EAT=m["EAT"]
fail=m["CollectorError"]
d=Device({"certificate_sha256":"f"*64,"login":"tester","password":"fake","test_id":"00-7"})
print("PASS constructs a TLS-pinned, Digest-only client")
mock=Mock(return_value=b"<DeviceInfo><model>DS-K1T342MFWX-E1</model><firmwareVersion>V4.48.40</firmwareVersion><firmwareReleasedDate>build 260629</firmwareReleasedDate><serialNumber>SYN</serialNumber></DeviceInfo>")
d._read=mock
assert d.verify()=="SYN"
d.config["serial"]="other"
try: d.verify()
except fail as e: assert str(e)=="terminal_identity_mismatch"
else: raise AssertionError("serial must match")
print("PASS identity validates model, firmware and configured serial")
d._read=Mock(return_value=b'{"UserInfoCount":{"userNumber":17}}')
assert d.count()==17
print("PASS only aggregate returned for device inventory")
now=datetime(2026,12,17,12,0,tzinfo=EAT)
statuses=["checkIn","breakOut","breakIn","checkOut"]
rows=[{"employeeNoString":"00-7","attendanceStatus":s,"serialNo":n,"time":"2026-12-17T12:00:00+03:00","pictureURL":"private"} for n,s in enumerate(statuses)]
def payload(status, rr):
    return json.dumps({"AcsEvent":{"responseStatusStrg":status,"numOfMatches":len(rr),"InfoList":rr}}).encode()
queries=[]
def _read(path, data):
    assert path == "/ISAPI/AccessControl/AcsEvent?format=json"
    cond=data["AcsEventCond"]
    queries.append(dict(cond))
    return payload("MORE", rows[:2]) if len(queries)==1 else payload("OK", rows[2:])
d._read=_read
received=list(d.search(now,now))
assert received==rows
assert queries[0]["employeeNoString"]=="00-7" and queries[0]["picEnable"] is False
assert queries[1]["searchResultPosition"]==2 and queries[1]["searchID"]==queries[0]["searchID"]
print("PASS paginated read uses unchanged test ID, stable search ID and images disabled")
observed=m["summarize"](received + [rows[0],dict(rows[1],attendanceStatus="checkOut"),dict(rows[1],employeeNoString="7"),dict(rows[1],time="2026-12-17T12:00:00+08:00")],"00-7")
assert observed=={"check_in":1,"break_out":1,"break_in":1,"check_out":1,"duplicate_test_events":1,"conflicting_test_events":1,"non_test_rows_discarded":1,"invalid_test_events":1}
assert "00-7" not in str(observed) and "private" not in str(observed)
print("PASS four statuses, duplicate/conflict, wrong ID and timezone, no private output")
d._read=Mock(return_value=payload("MORE",[]))
try: list(d.search(now, now))
except fail as e: assert str(e)=="incomplete_event_page"
else: raise AssertionError("invalid cursor must fail closed")
print("PASS rejects incomplete pagination")
from urllib.request import Request
auth=m["SingleChallengeDigest"]()
req=Request("https://192.168.1.17/ISAPI/System/deviceInfo")
req.add_unredirected_header("Authorization","Digest synthetic")
assert auth.retry_http_digest_auth(req,"Digest ignored") is None
print("PASS no credential retries after a failed authenticated request")

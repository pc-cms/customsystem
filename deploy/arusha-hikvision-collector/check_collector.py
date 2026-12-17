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

enrollment = run_path(str(Path(__file__).with_name("people_import.py")))
assert enrollment["valid_id"]("0007ARU", 32)
assert not enrollment["valid_id"]("0007-ARU", 32)
assert not enrollment["valid_id"]("0007_ARU", 32)


def exercise_enrollment(returned_person):
    def read(path, data):
        if path == "/ISAPI/AccessControl/UserInfo/Record?format=json":
            profile = data["UserInfo"]
            assert profile["employeeNo"] == "0007ARU"
            assert profile["name"] == "Synthetic Example"
            assert not profile["Valid"]["enable"]
            assert not profile["localUIRight"] and not profile["doorRight"] and not profile["RightPlan"]
            assert profile["checkUser"] and "password" not in profile
            return b'{"statusCode":1}'
        assert path == "/ISAPI/AccessControl/UserInfo/Search?format=json"
        query = data["UserInfoSearchCond"]
        assert query["EmployeeNoList"] == [{"employeeNo": "0007ARU"}]
        people = [] if device._read.call_count == 1 else [returned_person]
        return json.dumps({"UserInfoSearch": {
            "searchID": query["searchID"],
            "responseStatusStrg": "OK" if people else "NO MATCH",
            "numOfMatches": len(people),
            "totalMatches": len(people),
            "UserInfo": people,
        }}).encode()

    device = Mock()
    device._read.side_effect = read
    enrollment["create_person"](device, json.loads, "0007ARU", "Synthetic Example")


new_person = {"employeeNo": "0007ARU", "name": "Synthetic Example", "doorRight": "",
              "RightPlan": [{"doorNo": 1}], "localUIRight": False,
              "numOfFP": 0, "numOfCard": 0, "numOfFace": 0}
exercise_enrollment(new_person)
for altered_person, reason in [
    (dict(new_person, RightPlan=[{"doorNo": 1, "planTemplateNo": "1"}]),
     "unexpected_access_rights_on_new_record"),
    (dict(new_person, localUIRight=True), "unexpected_access_rights_on_new_record"),
    (dict(new_person, numOfCard=1), "unexpected_credentials_on_new_record"),
]:
    try:
        exercise_enrollment(altered_person)
    except enrollment["EnrollmentError"] as error:
        assert str(error) == reason
    else:
        raise AssertionError("Unrequested access or credentials must stop import")
print("PASS preserves an exact ID and checks person creation for unexpected access and credentials")

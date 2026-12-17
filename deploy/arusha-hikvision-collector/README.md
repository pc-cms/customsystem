# Arusha Hikvision Attendance Collector

This is a read-only pilot for the existing IBM server at `10.208.53.55` and the
Hikvision terminal at `192.168.1.17`. It uses Python 3 and systemd. The installer
checks the host IP before installing the dedicated service
`arusha-hikvision-collector.service`.

The pilot verifies the terminal certificate, model, firmware and serial number.
It checks the number of existing users and can count the four attendance marks
for one designated pilot profile. It sends no records to CMS or payroll. It cannot
enroll staff or alter the terminal. Events outside the designated profile are
discarded and the journal contains counts and error codes only.

## Install from the authorized IBM console

Transfer this directory from a reviewed commit through the existing server
administration path. Run the following from this directory on IBM.

```sh
sudo sh install.sh
sudo /usr/bin/python3 -I -B /opt/arusha-hikvision-collector/collector.py configure
sudo /usr/bin/python3 -I -B /opt/arusha-hikvision-collector/collector.py check
sudo systemctl enable --now arusha-hikvision-collector.service
systemctl is-active arusha-hikvision-collector.service
sudo journalctl -u arusha-hikvision-collector.service -n 20 --no-pager
```

During configuration enter the SHA-256 certificate fingerprint independently
verified on the terminal or through the existing trusted IBM route, then the
Hikvision login and password. The password prompt is hidden. The credential
is written only after the authenticated identity and roster count are verified.
It stays in a root-readable file with mode 0600 and is passed to the process
using systemd LoadCredential. The process uses a dynamic user and only needs
network access to the terminal.

Enter the ID of a dedicated synthetic profile if one has been safely set up.
A blank test ID allows the connection and count check only. Later select the
synthetic ID and restart the service.

```sh
sudo /usr/bin/python3 -I -B /opt/arusha-hikvision-collector/collector.py set-test-profile
sudo systemctl restart arusha-hikvision-collector.service
```

Use a test card or PIN only after verifying it cannot actuate a door. Confirm
all four counts after making the marks. Each report covers the preceding
30 minutes and may overlap the previous report. No real marks, raw event
payloads, images, stored timesheets or credentials are written to the journal.

The ISAPI requests are a read-only device identity query, a user count and
a paginated event search with the synthetic Employee ID and images disabled.
The candidate filter uses the Hikvision event status fields and EAT timestamps.
Verify the installed firmware's response schema and four labels before
integrating live delivery. A missing field or unsupported status must not be
inferred from the time or an open-door event.

## Source and verification

- [Hikvision Time and Attendance integration](https://tpp.hikvision.com/solutions/TimeAttendance-Integration)
- [Hikvision access API reference](https://open.hikvision.com/hardware/v2/08%E5%8D%8F%E8%AE%AE%E9%80%8F%E4%BC%A0/%E6%98%8E%E7%9C%B8%E9%97%A8%E7%A6%81.html)
- [systemd credential handling](https://www.freedesktop.org/software/systemd/man/255/systemd.exec.html)

Run `python3 -B check_collector.py` and `sh -n install.sh` locally. The test
covers exact identity and ID handling, paginated image-free queries, the four
synthetic statuses, duplicate and conflicting events, invalid replies and
credential retry behavior. After installation, the live `check` and
`systemctl is-active` commands supply the missing host and device evidence.

## Staff Master enrollment

`people_import.py` is a separate operator command. It accepts a fresh JSON snapshot
of active Arusha employees on standard input containing only exact Employee IDs
and names.

```json
{"casino":"ARU","source":"Staff Master","active_total":1,"staff":[{"employee_id":"EXAMPLE001","name":"Synthetic Example"}]}
```

Run it without arguments to perform an inventory and validation pass. It prints
counts and exception categories. Resolve missing IDs in the authoritative Staff
Master before proceeding. The importer preserves the spelling and identifier verbatim and reads the terminal's
length limits before enrollment. Use uppercase letters and digits for Arusha. The
physical terminal accepted an alphanumeric ID with leading zeros and rejected a
hyphenated ID. The preflight counts incompatible values and leaves their original values unchanged.

After the pilot and roster checks are complete, execute with `--apply --limit 1`
to verify the first new record. Then complete the remaining rows with `--apply`
using the same complete roster and a fresh preflight. Each new Employee ID is
queried again before creation. Existing people remain untouched, and the importer
stops if the device returns an uncertain result or assigns access rights or credentials.
An unassigned door entry in readback can contain its door number with no schedule.
The synthetic round trip on the terminal verified exact ID retention, repeat
preflight and removal of the temporary profile.
Transfer the snapshot through the authorized private IBM administration path.
Keep it out of source control, chat, and the service journal.

SELECT set_config('test.uid','00000000-0000-0000-0000-0000000000f1',false),set_config('test.casino','00000000-0000-0000-0000-00000000000a',false);
CREATE TEMP TABLE department_result AS SELECT hr_department_save('00000000-0000-0000-0000-00000000000a',NULL,'Synthetic Support','Office') AS id;
SELECT hr_employee_department_set('00000000-0000-0000-0000-0000000000e1',(SELECT id FROM department_result));
SELECT hr_department_save('00000000-0000-0000-0000-00000000000a',(SELECT id FROM department_result),'Synthetic Support Renamed','Office');
SELECT t.ok(e.department='Office' AND d.name='Synthetic Support Renamed','department renames preserve Rota classification and employee link') FROM employees e JOIN hr_departments d ON d.id=e.hr_department_id;
DO $$ BEGIN
 BEGIN PERFORM hr_department_save('00000000-0000-0000-0000-00000000000a',(SELECT id FROM department_result),'Synthetic Support Renamed','Floor');RAISE EXCEPTION 'expected denial';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='expected denial' THEN RAISE;END IF;END;
END $$;
SELECT set_config('test.casino','00000000-0000-0000-0000-00000000000b',false);
DO $$ BEGIN
 BEGIN PERFORM hr_department_save('00000000-0000-0000-0000-00000000000a',NULL,'Foreign','Office');RAISE EXCEPTION 'expected denial';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='expected denial' THEN RAISE;END IF;END;
END $$;
SET ROLE authenticated;
SELECT t.ok((SELECT count(*) FROM hr_departments WHERE casino_id='00000000-0000-0000-0000-00000000000a')=0,'department catalogue is local');
RESET ROLE;
SELECT set_config('test.casino','00000000-0000-0000-0000-00000000000a',false);
INSERT INTO staff_rota VALUES('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-00000000000a','2026-12-10','D');
INSERT INTO shift_codes VALUES('00000000-0000-0000-0000-00000000000a','office','it','D',8,true);
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=0,'Rota without facts does not fill Attendance');
UPDATE synthetic_actual SET value='[{"employee_id":"00000000-0000-0000-0000-0000000000e1","day":"2026-12-10","status":"closed","shift":"D","start_at":"2026-12-10T05:00:00Z","end_at":"2026-12-10T13:00:00Z","seconds":28800,"events":[{"kind":"start"},{"kind":"end"}]}]';
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=1,'verified full daytime fact fills blank Attendance');
SELECT t.ok(value='8','recorded fact hours') FROM staff_attendance;
UPDATE staff_attendance SET value='A';
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=0,'HR correction is retained on replay');
SELECT t.ok(value='A','no replacement of HR absence correction') FROM staff_attendance;
UPDATE staff_attendance SET value='';
UPDATE synthetic_actual SET value=jsonb_set(value,'{0,seconds}','14400');
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=0,'partial shift waits for HR rule');
UPDATE synthetic_actual SET value=jsonb_set(jsonb_set(value,'{0,seconds}','28800'),'{0,status}','"open"');
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=0,'open shift cannot become worked hours');
UPDATE synthetic_actual SET value=jsonb_set(jsonb_set(value,'{0,status}','"closed"'),'{0,end_at}','"2026-12-11T03:00:00Z"');
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=0,'overnight shift waits for HR rule');
SELECT t.ok(value='','no automatic A or estimated hours for ambiguous fact') FROM staff_attendance;

SELECT set_config('test.uid','00000000-0000-0000-0000-0000000000f2',false);
DO $$ BEGIN
 BEGIN PERFORM hr_department_save('00000000-0000-0000-0000-00000000000a',NULL,'Finance cannot manage departments','Office');RAISE EXCEPTION 'expected denial';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM='expected denial' THEN RAISE;END IF;END;
END $$;

SELECT set_config('test.uid','00000000-0000-0000-0000-0000000000f1',false);
DELETE FROM staff_attendance;
UPDATE synthetic_actual SET value='[{"employee_id":"00000000-0000-0000-0000-0000000000e1","day":"2026-12-10","status":"closed","shift":"D","start_at":"2026-12-10T05:00:00Z","end_at":"2026-12-10T13:00:00Z","seconds":28800,"events":[{"kind":"start"},{"kind":"end"}]}]';
INSERT INTO people_private.hr_leave VALUES('00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000000e1','2026-12-10','2026-12-10');
INSERT INTO people_private.hr_leave_log VALUES('00000000-0000-0000-0000-0000000000b2',1,'Approved');
SELECT t.ok(attendance_autofill_day('00000000-0000-0000-0000-00000000000a','2026-12-10')=0,'work during approved leave requires HR review'),t.ok((SELECT count(*) FROM staff_attendance)=0,'approved leave never becomes automatic work or absence');

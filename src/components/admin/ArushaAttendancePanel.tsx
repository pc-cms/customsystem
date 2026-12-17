import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import ShiftCodesDialog from "@/components/shifts/ShiftCodesDialog";

const terminalActions = [
  ["Check In", "Start the shift"],
  ["Break Out", "Start the break"],
  ["Break In", "Return from break"],
  ["Check Out", "End the shift"],
];

export function ArushaAttendancePanel() {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Shifts and attendance</CardTitle>
          <CardDescription>Arusha · East Africa Time (EAT)</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p>
            Set start and end times by department in Shift Codes. Assign a code to each employee in
            the department's Rota. Dealers and Pit Bosses have their own codes under Live Game.
          </p>
          <ShiftCodesDialog defaultDept="pit" defaultUnit="dealers" activeCasinoOnly />
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button asChild variant="outline" size="sm">
              <Link to="/people/staff?view=rota">Today's rota</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/people/staff">Staff check-in</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/attendance/monthly">Monthly attendance</Link>
            </Button>
          </div>
          <p className="text-muted-foreground">
            Use Today's rota for scheduled hours and Staff check-in for actual marks. Review missing
            or incorrect marks in Corrections. Reception can record a mark when the terminal is unavailable.
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Hikvision terminal</CardTitle>
          <CardDescription>Use the Employee ID from Staff Master.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p>Set attendance mode to Manual and require a status for each mark.</p>
          <dl className="divide-y border-y">
            {terminalActions.map(([label, description]) => (
              <div key={label} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <dt className="font-medium">{label}</dt>
                <dd className="text-muted-foreground">{description}</dd>
              </div>
            ))}
          </dl>
          <Button asChild variant="outline" size="sm">
            <Link to="/staff/master">Staff Master</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

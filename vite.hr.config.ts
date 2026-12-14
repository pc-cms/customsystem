import {defineConfig} from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "node:path";
const fixture=path.resolve(__dirname,"tests/hr/fixtures.tsx");
const mocks=["@/hooks/use-management-rota","@/hooks/use-shift-codes","@/hooks/use-staff-advances","@/hooks/use-payroll","@/integrations/supabase/client","@/lib/casino-context","@/lib/auth-context","@/hooks/use-module-permissions","@/hooks/use-attendance-monthly","@/lib/excel-export","@/components/attendance/AttendanceImportDialog","@/components/layout/PageShell","@/components/layout/PageHeader","../people/people-api","./people-api","@/components/people/people-api"];
export default defineConfig({envDir:"tests/hr/empty",plugins:[react()],resolve:{alias:{...Object.fromEntries(mocks.map(m=>[m,fixture])),"@":path.resolve(__dirname,"src")}},build:{outDir:".hr-browser",rollupOptions:{input:path.resolve(__dirname,"tests/hr/index.html")}}});

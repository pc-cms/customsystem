import {defineConfig} from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "node:path";
const file=(p:string)=>path.resolve(__dirname,p);
export default defineConfig({
 envDir:file("offline"),publicDir:false,plugins:[react()],
 define:{"import.meta.env.VITE_CCTV_REPORT_INBOX":'"true"'},
 resolve:{alias:[
 {find:/^(?:\.\/|\.\.\/people\/|@\/components\/people\/)people-api$/,replacement:file("lab.ts")},
 {find:/^@\/(?:lib\/(?:casino-context|auth-context)|hooks\/(?:use-module-permissions|use-license|use-incidents|use-dealers|use-tables|use-staff)|integrations\/supabase\/client)$/,replacement:file("lab.ts")},
 {find:"@",replacement:file("../../src")}
 ]},build:{outDir:"dist-report-lab",minify:false,rollupOptions:{input:file("index.html")}}
});

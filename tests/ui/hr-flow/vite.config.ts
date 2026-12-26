import {defineConfig} from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "node:path";
const base=process.cwd(),runtime=path.join(base,"tests/ui/hr-flow/runtime.tsx");
export default defineConfig({root:base,plugins:[react(),{name:"isolated-hr-data",enforce:"pre",resolveId(id,importer){
 if(id==="./people-api"||id==="../people/people-api"||id==="@/components/people/people-api")return runtime;
 if(["@/lib/auth-context","@/lib/casino-context","@/hooks/use-license","@/hooks/use-module-permissions","@/integrations/supabase/client","@/components/shifts/ShiftCodesDialog"].includes(id))return runtime;
 }}],resolve:{alias:{"@":path.join(base,"src")}},define:{__APP_VERSION__:JSON.stringify("1.3.835 HR TEST")},build:{rollupOptions:{input:path.join(base,"tests/ui/hr-flow/index.html")}},server:{host:"127.0.0.1",port:4176,strictPort:true}});

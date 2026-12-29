import{defineConfig}from'vite';import react from'@vitejs/plugin-react-swc';import path from'node:path';
const base=process.cwd(),runtime=path.join(base,'tests/ui/staff-journal/runtime.tsx');
export default defineConfig({root:base,plugins:[react(),{name:'synthetic-staff-journal',enforce:'pre',resolveId(id){if(id==='./people-api')return runtime;}}],resolve:{alias:{'@/components/SignedImage':runtime,'@':path.join(base,'src')}},build:{rollupOptions:{input:path.join(base,'tests/ui/staff-journal/index.html')}},server:{host:'127.0.0.1',port:4179,strictPort:true}});

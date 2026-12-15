import {spawnSync,execFile} from "node:child_process";
import fs from "node:fs";
const name="cms-people-release-"+Date.now(),db="people_release";
const docker=(args,input)=>{const r=spawnSync("docker",args,{input,encoding:"utf8",maxBuffer:16*1024*1024});if(r.error||r.status!==0)throw Error(r.stderr||r.error?.message);return r.stdout+r.stderr;};
docker(["run","-d","--name",name,"--network","none","--tmpfs","/var/lib/postgresql/data","-e","POSTGRES_PASSWORD=synthetic-test-only","postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f"]);
for(let i=0;i<40;i++){try{docker(["exec",name,"pg_isready","-U","postgres"]);break;}catch(e){if(i===39)throw e;await new Promise(r=>setTimeout(r,250));}}
try {
const target=JSON.parse(docker(["inspect",name]))[0];
if(target.HostConfig.NetworkMode!=="none"||Object.keys(target.HostConfig.PortBindings||{}).length||!Object.hasOwn(target.HostConfig.Tmpfs||{},"/var/lib/postgresql/data"))throw Error("Non-disposable SQL target refused");
docker(["exec",name,"createdb","-U","postgres",db]);
const psql=s=>docker(["exec","-i",name,"psql","-X","-v","ON_ERROR_STOP=1","-U","postgres","-d",db],s);
const read=file=>fs.readFileSync(file,'utf8');
const fixture=name=>read('tests/sql/payroll_guide/'+name+'.sql');
const migration=name=>"BEGIN;\n"+read((name.startsWith('0075_')?'staging/payroll/':'drizzle/migrations/')+name+'.sql')+"\nCOMMIT;\n";
const patch=migration('0075_payroll_reconciliation');
psql([fixture('stubs'),migration('0058_payroll_formula_guide'),fixture('test'),fixture('hr-paid'),patch,patch,fixture('hr-check')].join('\n'));
console.log("Payroll guide, double install, paid-only, reversals, loan cap, paid lock passed");
} finally {const t=JSON.parse(docker(["inspect",name]))[0];if(t.HostConfig.NetworkMode!=="none"||Object.keys(t.HostConfig.PortBindings||{}).length||!Object.hasOwn(t.HostConfig.Tmpfs||{},"/var/lib/postgresql/data"))throw Error("Refuse unexpected cleanup target");docker(["rm","-f",name]);}

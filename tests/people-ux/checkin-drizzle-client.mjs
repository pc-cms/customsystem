import fs from'node:fs';import postgres from'postgres';import{drizzle}from'drizzle-orm/postgres-js';import{migrate}from'drizzle-orm/postgres-js/migrator';
const mode=process.argv[2],positive=mode==='positive'||mode==='replay',folder=process.argv[3],dbName=positive?'people_positive':'people_fault';
const client=postgres('postgres://postgres:synthetic-lab-only@127.0.0.1:5432/'+dbName,{max:1}),db=drizzle(client);
let result={mode,passed:false};try{let error;try{await migrate(db,{migrationsFolder:folder});}catch(e){error=e;}
 if(positive){if(error)throw error;result.passed=true;}else{const code=error?.cause?.code||error?.code;if(code!=='22012')throw Error('Expected injected division-by-zero, received '+code);result={mode,passed:true,injectedFailureCode:code};}
}finally{await client.end();fs.writeFileSync('/work/docs/people/checkin/marker-'+mode+'.json',JSON.stringify(result,null,2)+'\n');}

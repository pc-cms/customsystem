import fs from "node:fs";
import {pathToFileURL} from "node:url";
const modulePath=process.env.PGLITE_MODULE||"@electric-sql/pglite";
const {PGlite}=await import(modulePath.startsWith("/")?pathToFileURL(modulePath).href:modulePath);
const db=new PGlite();
try{
 for(const f of ["tests/sql/payroll_guide/stubs.sql","tests/sql/payroll_review/setup.sql","drizzle/migrations/0058_payroll_formula_guide.sql","drizzle/migrations/0101_payroll_review.sql","tests/sql/payroll_review/test.sql","tests/sql/payroll_review/departments-attendance.sql","tests/sql/payroll_review/overnight-acceptance.sql"]){
  await db.exec(fs.readFileSync(f,"utf8").replaceAll("--> statement-breakpoint",""));
  console.log("PASS",f);
 }
}catch(e){console.error("SQL check failed:",e.message,e.where||"");process.exitCode=1}finally{await db.close()}

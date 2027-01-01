import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createPayload,isapi,route } from "./contract.mjs";
import { Rejected } from "./queue.mjs";

const ui = new URL("./dashboard.html",import.meta.url);
const loopback = "127.0.0.1";
export async function serve(handler) {
  const server=createServer(async (req,res)=>{
    const send=(status,body,type="application/json")=>{
      res.writeHead(status,{"content-type":type,"cache-control":"no-store","x-content-type-options":"nosniff"});
      res.end(type==="application/json"?JSON.stringify(body):body);
    };
    try {
      const [path]=req.url.split("?");
      let body={};
      if (req.method==="POST") {
        let size=0;
        const chunks=[];
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>8192) throw new Rejected(413,"request too large");
          chunks.push(chunk);
        }
        try { body=JSON.parse(Buffer.concat(chunks)); }
        catch { throw new Rejected(400,"bad JSON"); }
        if (!body || typeof body!=="object" || Array.isArray(body)) throw new Rejected(400,"object required");
      }
      const answer=await handler(req.method,path,body,req.headers.authorization);
      send(answer.status??200,answer.body,answer.type);
    } catch (error) {
      if (!res.headersSent) send(error.status??500,{error:error.status?error.message:"internal error"});
    }
  });
  server.listen(0,loopback);
  await once(server,"listening");
  return {origin:"http://"+loopback+":"+server.address().port,
    close:()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))};
}

export function cms(queue) {
  return serve(async (method,path,body,authorization)=>{
    if (method==="GET" && path==="/") return {body:await readFile(ui),type:"text/html; charset=utf-8"};
    if (method==="GET" && path===route+"/status") return {body:queue.status()};
    if (method!=="POST") throw new Rejected(404,"unknown route");
    const secret=authorization?.startsWith("Bearer ")?authorization.slice(7):"";
    if (path===route+"/jobs/claim") return {body:queue.claim(secret)};
    const match=path.match(/^\/staff-sync\/v1\/jobs\/([a-f0-9-]+)\/(check|ack)$/);
    if (!match) throw new Rejected(404,"unknown route");
    const [,id,action]=match;
    if (typeof body.token!=="string") throw new Rejected(400,"lease token required");
    if (action==="ack") return {body:queue.ack(secret,id,body)};
    queue.check(secret,id,body.token);
    return {body:{allowed:true}};
  });
}

export async function request(origin,path,{body,secret,timeout=1500}={}) {
  const url=new URL(origin);
  if (url.protocol!=="http:" || url.hostname!==loopback || url.username || url.password ||
      !path.startsWith("/") || path.startsWith("//")) throw Error("synthetic loopback only");
  const headers={"content-type":"application/json"};
  if (secret) headers.authorization="Bearer "+secret;
  const answer=await fetch(new URL(path,url),{method:body===undefined?"GET":"POST",headers,
    body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(timeout)});
  if (!answer.ok) throw new Rejected(answer.status,"request rejected");
  return answer.json();
}

export function adapter(origin,{timeout}={}) {
  const send=(path,body)=>request(origin,isapi+path+"?format=json",{body,timeout});
  return {
    async capabilities() {
      const data=await send("/capabilities");
      return {terminal:data.syntheticTerminal,maxId:data.UserInfo?.employeeNo?.["@max"],maxName:data.UserInfo?.name?.["@max"]};
    },
    async find(number) {
      const searchID=randomUUID().replaceAll("-","");
      const {UserInfoSearch:result}=await send("/Search",{UserInfoSearchCond:{
        searchID,searchResultPosition:0,maxResults:2,EmployeeNoList:[{employeeNo:number}],
      }});
      const rows=result?.UserInfo??[];
      if (!result || result.searchID!==searchID || !["OK","NO MATCH"].includes(result.responseStatusStrg) ||
        !Array.isArray(rows) || rows.length>1 || result.numOfMatches!==rows.length ||
        result.totalMatches!==rows.length || (result.responseStatusStrg==="NO MATCH")!==(rows.length===0) ||
        rows.some(row=>row?.employeeNo!==number)) throw Error("unexpected ID readback");
      return rows[0]??null;
    },
    async create(job) {
      const result=await send("/Record",createPayload(job));
      if (result.statusCode!==1) throw Error("create result uncertain");
    },
  };
}

export async function fakeTerminal(terminal,{maxId=32,maxName=128}={}) {
  const users=new Map();
  let records=0;
  const server=await serve((method,path,body)=>{
    if (method==="GET" && path===isapi+"/capabilities")
      return {body:{syntheticTerminal:terminal,UserInfo:{employeeNo:{"@max":maxId},name:{"@max":maxName}}}};
    if (method==="POST" && path===isapi+"/Search") {
      const condition=body.UserInfoSearchCond;
      const ids=condition?.EmployeeNoList;
      if (typeof condition?.searchID!=="string" || condition.searchResultPosition!==0 ||
          condition.maxResults!==2 || !Array.isArray(ids) || ids.length!==1 || typeof ids[0]?.employeeNo!=="string") throw new Rejected(400,"one exact ID only");
      const row=users.get(ids[0].employeeNo);
      return {body:{UserInfoSearch:{searchID:condition.searchID,responseStatusStrg:row?"OK":"NO MATCH",
        numOfMatches:row?1:0,totalMatches:row?1:0,UserInfo:row?[row]:[]}}};
    }
    if (method==="POST" && path===isapi+"/Record") {
      const row=body.UserInfo;
      if (!row || typeof row.employeeNo!=="string" || row.doorRight!=="" || row.localUIRight!==false ||
          row.Valid?.enable!==false || !Array.isArray(row.RightPlan) || row.RightPlan.length!==0)
        throw new Rejected(400,"synthetic create-only payload required");
      if (users.has(row.employeeNo)) return {body:{statusCode:4}};
      records++;
      users.set(row.employeeNo,{...row,numOfFace:0,numOfFP:0,numOfCard:0});
      return {body:{statusCode:1}};
    }
    throw new Rejected(404,"unsupported ISAPI operation");
  });
  return {...server,users,records:()=>records};
}

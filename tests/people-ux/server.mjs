import fs from "node:fs";import path from "node:path";import http from "node:http";
const root=path.resolve(".people-ux-browser"),port=59996;
http.createServer((req,res)=>{res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'");
 if(req.headers.host!=="127.0.0.1:"+port||req.method!=="GET"){res.writeHead(403);res.end();return;}
 const url=new URL(req.url,"http://127.0.0.1:"+port),rel=url.pathname==="/"?"tests/people-ux/browser.html":decodeURIComponent(url.pathname).slice(1),file=path.resolve(root,rel),ext=path.extname(file),types={".html":"text/html",".js":"application/javascript",".css":"text/css",".svg":"image/svg+xml",".png":"image/png",".otf":"font/otf"};
 if(!file.startsWith(root+path.sep)||!types[ext]||!fs.existsSync(file)){res.writeHead(404);res.end();return;}res.writeHead(200,{"Content-Type":types[ext]});fs.createReadStream(file).pipe(res);
}).listen(port,"127.0.0.1",()=>console.log("Synthetic people UX lab http://127.0.0.1:"+port));

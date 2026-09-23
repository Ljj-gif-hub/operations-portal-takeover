import assert from "node:assert/strict";
import test from "node:test";
import {spawn} from "node:child_process";
import {mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as pause} from "node:timers/promises";

test("Ubuntu runtime: live snapshots, no fabricated data, no publishing", {timeout:25000}, async()=>{
  const directory=await mkdtemp(join(tmpdir(),"ubuntu-http-fixture-"));
  const root=fileURLToPath(new URL("../",import.meta.url));
  const port=43180;
  const child=spawn(process.execPath,["node_modules/vinext/dist/cli.js","start","--hostname","127.0.0.1","--port",String(port)],{cwd:root,env:{...process.env,CONTENT_DATA_DIR:directory},stdio:"pipe"});
  let output="";
  child.stdout.on("data",chunk=>output+=chunk); child.stderr.on("data",chunk=>output+=chunk);
  const get=(path,init)=>fetch(`http://127.0.0.1:${port}${path}`,{...init,signal:AbortSignal.timeout(2000)});
  try {
    let ready=false;
    for(let i=0;i<100;i++) {try{ready=(await get("/api/health")).ok}catch{} if(ready)break;if(child.exitCode!==null)break;await pause(50)}
    assert.ok(ready,output);
    assert.match(await (await get("/")).text(),/Agent &amp; Skill/);
    for(const path of ["/api/content-data","/api/data-status"])assert.equal((await get(path)).status,503);
    assert.equal((await get("/api/listing/publish",{method:"POST"})).status,403);
    const snapshot={schema:1,trends:{fixture:[{date:"2026-09-07",views:1,orders:0}]},ranges:{fixture:{"1":{start_date:"2026-09-07",end_date:"2026-09-07",synced_at:"2026-09-08T00:00:00Z",total_videos:0,channels:[],products:[]}}},sync:{status:"ok",synced_at:"2026-09-08T00:00:00Z"}};
    await writeFile(join(directory,"snapshot.json"),JSON.stringify(snapshot));
    assert.equal((await (await get("/api/content-data")).json()).trends.fixture[0].views,1);
    snapshot.trends.fixture[0].views=2;
    await writeFile(join(directory,"snapshot.json"),JSON.stringify(snapshot));
    assert.equal((await (await get("/api/content-data")).json()).trends.fixture[0].views,2);
    await writeFile(join(directory,"last-attempt.json"),JSON.stringify({status:"failed",finished_at:"2026-09-09T00:00:00Z"}));
    const failed=await (await get("/api/data-status")).json();
    assert.equal(failed.sync.status,"error");assert.equal(failed.sync.synced_at,"2026-09-08T00:00:00Z");
    await writeFile(join(directory,"snapshot.json"),"invalid JSON");
    assert.equal((await get("/api/content-data")).status,503);
  } finally {
    child.kill("SIGTERM");
    for(let i=0;i<50 && child.exitCode===null;i++)await pause(20);
    if(child.exitCode===null)child.kill("SIGKILL");
    await rm(directory,{recursive:true,force:true});
  }
});

import { spawn } from 'node:child_process';
// Only the authenticated gateway is exposed. Vinext is container-loopback only.
const children=[
  spawn(process.execPath,['node_modules/vinext/dist/cli.js','start','--hostname','127.0.0.1','--port','3001'],{stdio:'inherit'}),
  spawn(process.execPath,['auth/server.mjs'],{stdio:'inherit'}),
];
let stopping=false;
function stop(code){if(stopping)return;stopping=true;for(const child of children)child.kill('SIGTERM');setTimeout(()=>{for(const child of children)child.kill('SIGKILL');process.exit(code);},5000).unref();}
for(const child of children){child.on('error',()=>stop(1));child.on('exit',()=>stop(1));}
process.on('SIGTERM',()=>stop(0));process.on('SIGINT',()=>stop(0));

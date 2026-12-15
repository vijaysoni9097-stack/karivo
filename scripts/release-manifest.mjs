import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const mode=process.argv[2];
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const sourceCommit=process.env.GITHUB_SHA;
if(!/^[a-f0-9]{40}$/.test(sourceCommit||'')) throw Error('Missing source commit.');
function digest(file){return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');}
fs.mkdirSync('release',{recursive:true});
async function pruneArtifacts(){
 const repository=process.env.GITHUB_REPOSITORY,token=process.env.GITHUB_TOKEN,runId=process.env.GITHUB_RUN_ID,ref=process.env.GITHUB_REF;
 if(!repository||!token||!/^\d+$/.test(runId||'')||ref!=='refs/heads/main')throw Error('Artifact cleanup requires a token and a main-branch workflow run.');
 const api='https://api.github.com/repos/'+repository;
 async function request(url,options={}){const response=await fetch(url,{...options,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token,'X-GitHub-Api-Version':'2022-11-28',...(options.headers||{})}});if(!response.ok)throw Error('GitHub API '+response.status+' for '+url+': '+await response.text());return response.status===204?null:response.json();}
 const current=await request(api+'/actions/runs/'+runId);
 const artifacts=[];for(let page=1;;page++){const result=await request(api+'/actions/artifacts?per_page=100&page='+page);artifacts.push(...result.artifacts);if(artifacts.length>=result.total_count||result.artifacts.length===0)break;}
 const appNames=new Set(['Karivo-desktop-release','karivo-windows-x64','karivo-macos-arm64']);
 const matching=artifacts.filter(a=>appNames.has(a.name)&&!a.expired);
 if(!matching.some(a=>a.name==='Karivo-desktop-release'&&String(a.workflow_run?.id)===String(runId)))throw Error('Current verified release artifact is missing; preserving existing artifacts.');
 const runs=new Map([[String(runId),current]]);
 for(const artifact of matching){const id=String(artifact.workflow_run?.id||'');if(id&&!runs.has(id))runs.set(id,await request(api+'/actions/runs/'+id));}
 for(const artifact of matching){
  if(artifact.name==='Karivo-desktop-release'&&String(artifact.workflow_run?.id)===String(runId))continue;
  const owner=runs.get(String(artifact.workflow_run?.id||''));
  if(!owner||owner.workflow_id!==current.workflow_id||Date.parse(owner.created_at)>Date.parse(current.created_at))continue;
  if(String(owner.id)!==String(runId)&&owner.status!=='completed')continue;
  await request(api+'/actions/artifacts/'+artifact.id,{method:'DELETE'});
  console.log('Deleted older '+artifact.name+' artifact '+artifact.id+' from run '+owner.id);
 }
}
if(mode==='prune'){await pruneArtifacts();}else if(mode==='combine'){
 const manifests=['windows-x64','macos-arm64'].map(platform=>JSON.parse(fs.readFileSync('incoming/karivo-'+platform+'/platform-manifest.json','utf8')));
 const files=[];
 for(const [i,m] of manifests.entries()){
  if(m.version!==version||m.sourceCommit!==sourceCommit||m.productId!=='karivo')throw Error('Mixed source/version.');
  const f=m.files[0]; const platform=i===0?'windows-x64':'macos-arm64';
  if(m.files.length!==1||f.platform!==(i===0?'windows':'macos')||f.architecture!==(i===0?'x64':'arm64')||path.basename(f.fileName)!==f.fileName)throw Error('Invalid platform package.');
  const src=path.join('incoming','karivo-'+platform,f.fileName);
  if(fs.statSync(src).size!==f.bytes||digest(src)!==f.sha256)throw Error('Checksum mismatch.');
  fs.copyFileSync(src,path.join('release',f.fileName));files.push(f);
 }
 const manifest={schemaVersion:1,productId:'karivo',version,sourceCommit,generatedAt:new Date().toISOString(),files};
 fs.writeFileSync('release/release-manifest.json',JSON.stringify(manifest,null,2)+'\n');
 fs.writeFileSync('release/SHA256SUMS',files.map(f=>f.sha256+'  '+f.fileName).join('\n')+'\n');
 console.log('Verified Windows and Mac packages from '+sourceCommit);
}else{
 if(!['windows-x64','macos-arm64'].includes(mode))throw Error('Invalid platform.');
 const isWindows=mode==='windows-x64';
 let file;
 if(isWindows){
  const dir='src-tauri/target/release/bundle/nsis';
  const matches=fs.readdirSync(dir).filter(name=>name.endsWith('.exe'));
  if(matches.length!==1)throw Error('Expected one Windows installer.');
  const name='Karivo-'+version+'-windows-x64-setup.exe';
  file=path.join('release',name);fs.copyFileSync(path.join(dir,matches[0]),file);
 }else{file='release/Karivo-'+version+'-mac-arm64.zip';}
 const item={productId:'karivo',platform:isWindows?'windows':'macos',architecture:isWindows?'x64':'arm64',version,fileName:path.basename(file),sha256:digest(file),bytes:fs.statSync(file).size};
 fs.writeFileSync('release/platform-manifest.json',JSON.stringify({productId:'karivo',version,sourceCommit,files:[item]},null,2)+'\n');
 console.log('Prepared '+item.fileName);
}

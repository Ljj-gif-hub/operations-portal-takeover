const $=id=>document.getElementById(id);let data;
const date=s=>s?new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
const flag=v=>v===true?'包邮':v===false?'不包邮':'未知';
const cell=(row,value)=>{const td=document.createElement('td');td.textContent=value;row.append(td);return td;};
function render(){
 const rows=data.items.filter(i=>(!$('shop').value||i.shopName===$('shop').value)&&(!$('flag').value||i.classification===$('flag').value)&&(`${i.itemId} ${i.title}`.toLowerCase().includes($('search').value.toLowerCase())));
 $('matched').textContent=`当前筛选 ${rows.length} 个商品`;$('items').replaceChildren();
 for(const i of rows){const tr=document.createElement('tr');cell(tr,i.shopName);const id=cell(tr,i.itemId);if(i.permalink&&/^https:\/\/[^/]*mercadolibre\.com\.mx\//.test(i.permalink)){const a=document.createElement('a');a.href=i.permalink;a.textContent=i.itemId;a.target='_blank';a.rel='noopener noreferrer';id.replaceChildren(a);}cell(tr,i.title);cell(tr,flag(i.freeShipping));cell(tr,date(i.readAt));$('items').append(tr);}
}
async function load(){try{
 const res=await fetch('/api/shipping/status',{cache:'no-store'});if(res.status===401){location.assign('/login');return;}if(!res.ok)throw Error('数据暂不可用，请联系管理员');data=await res.json();
 const stale=Date.now()-Date.parse(data.updatedAt)>6.5*3600000;
 $('status').textContent=`采集完成：${date(data.updatedAt)} · ${data.run.state==='succeeded'?'本轮完整':'本轮存在异常'}${stale?' · 数据已过期，请检查任务':''}`;
 $('counts').replaceChildren();for(const [key,label]of Object.entries({active:'在售商品',free:'包邮',paid:'不包邮',unknown:'未知 / 读取异常'})){const a=document.createElement('article');a.textContent=label;const b=document.createElement('strong');b.textContent=data.counts[key];a.append(b);$('counts').append(a);}
 $('notice').textContent=`计划：中国时间 ${data.schedule.times.join(' / ')}。定时任务${data.schedule.enabled?'已启用':'待安装启用'}；群通知${data.notification.configured?'已配置':'待测试群机器人配置'}。待发送 ${data.notification.pending} 条，结果不确定 ${data.notification.uncertain} 条。每次变化提醒一次；不确定的发送不会自动重发。`;
 const selected=$('shop').value;$('shop').replaceChildren(new Option('全部店铺',''));for(const scope of data.run.scopes)$('shop').add(new Option(scope.name,scope.name));$('shop').value=selected;
 $('mixed').textContent=`已确认的商品族混合 ${data.counts.mixedFamilies} 组，变体混合候选 ${data.counts.variantMixedCandidates} 个；${data.counts.familyIdMissing} 个商品缺少商品族标识，尚不能完整对应后台“Con y sin envío gratis”。`;
 $('families').replaceChildren();for(const g of data.mixedFamilies){const p=document.createElement('p');p.textContent=`${g.shopName}：${g.items.map(i=>i.itemId+' '+flag(i.freeShipping)).join('；')}`;$('families').append(p);}
 $('events').replaceChildren();const names={pending:'待发送',requested:'发送结果待核对',uncertain:'结果不确定，需核对',accepted:'机器人接口已接收',failed:'发送失败'};for(const e of data.events){const tr=document.createElement('tr');cell(tr,e.type==='baseline'?'首次汇总':`${e.shopName} / ${e.itemId}`);const change=cell(tr,e.type==='baseline'?'建立初始基准':`${flag(e.from)} → ${flag(e.to)}`);if(e.severity==='risk')change.className='risk';cell(tr,date(e.detectedAt));cell(tr,names[e.delivery]||e.delivery);$('events').append(tr);}
 $('semantics').textContent=data.semantics;render();
 }catch(e){$('status').textContent=e.message;}}
for(const id of ['shop','flag','search'])$(id).addEventListener('input',()=>data&&render());$('refresh').addEventListener('click',load);load();

const $ = id => document.getElementById(id);
let data = null;
const fmt = value => Number.isFinite(value) ? `${value.toFixed(2)}%` : '—';
const time = value => value ? new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}) : '—';
const cell = (tr,text) => {const td=document.createElement('td');td.textContent=String(text);tr.append(td);};
function render(){
 if(!data)return;
 const children=data.scopes.flatMap(account => account.children.length ? account.children.map(child => ({...child,name:account.name||account.accountId,accountId:account.accountId,accountState:account.state})) : [{name:account.name||account.accountId,accountId:account.accountId,state:account.state,error_code:account.error_code}]);
 const selected=$('shop').value,visible=children.filter(row=>!selected||row.accountId===selected);
 $('rows').replaceChildren();
 for(const row of visible){const tr=document.createElement('tr');
  cell(tr,`${row.name}${row.sellerId&&row.sellerId!==row.accountId?' · '+row.sellerId:''}`);
  cell(tr,fmt(row.current?.rates?.isr));cell(tr,fmt(row.previous?.rates?.isr));
  cell(tr,fmt(row.current?.rates?.iva));cell(tr,fmt(row.previous?.rates?.iva));
  cell(tr,row.current?`${Math.round(row.current.coverage*100)}% (${row.current.coveredOrders??Math.round(row.current.coverage*row.current.orders)}/${row.current.orders}单)`:'—');
  cell(tr,row.current?.coveredPayments??'—');
  const state=row.state==='succeeded'?'正常':row.state==='partial'?'数据不完整':row.state==='blocked'?'授权受阻':'采集失败';
  cell(tr,row.error_code?`${state} · ${row.error_code}`:state);tr.dataset.state=row.state;$('rows').append(tr);
 }
 const relevant=data.alerts.filter(alert=>!selected||alert.accountId===selected).sort((a,b)=>b.detectedAt.localeCompare(a.detectedAt));
 $('alerts').replaceChildren();
 if(!relevant.length){const p=document.createElement('p');p.textContent='近 7 天没有待展示的异常。';$('alerts').append(p);}
 for(const alert of relevant){const article=document.createElement('article');article.className='alert';
  const strong=document.createElement('strong');strong.textContent=`${alert.shopName} · ${alert.businessDate}`;
  const p=document.createElement('p');p.textContent=alert.kind==='tax'&&alert.code==='rate-change'?`${alert.tax.toUpperCase()} ${fmt(alert.previousRate)} → ${fmt(alert.currentRate)}（${alert.deltaPp>0?'+':''}${alert.deltaPp.toFixed(2)} 个百分点）`:alert.message;
  const small=document.createElement('small');small.textContent=`提醒状态：${alert.delivery==='accepted'?'机器人已接收':alert.delivery==='pending'?'待发送':alert.delivery==='uncertain'?'发送结果待核对':alert.delivery==='failed'?'发送失败':'请求中'}`;
  article.append(strong,p,small);$('alerts').append(article);
 }
}
async function load(){
 try{const res=await fetch('/api/tax/status',{cache:'no-store'});if(res.status===401){location.assign('/login');return;}if(!res.ok)throw Error('税率数据暂不可用，请联系管理员');
  data=await res.json();if(!Array.isArray(data.scopes)||!Array.isArray(data.alerts))throw Error('税率数据格式有误');
  $('status').textContent=`业务日期：${data.businessDate}（墨西哥城） · 最近采集：${time(data.updatedAt)}（中国） · ${data.state==='succeeded'?'全部完成':data.state==='partial'?'部分完成':data.state==='blocked'?'授权受阻':'采集失败'}`;
  const total=data.scopes.length,success=data.scopes.filter(row=>row.state==='succeeded').length;
  const childCount=data.scopes.reduce((n,row)=>n+row.children.length,0);
  $('counts').replaceChildren();for(const [label,value] of [['已授权账号',total],['墨西哥子店',childCount],['完整账号',success],['异常记录',data.alerts.length]]){const div=document.createElement('div'),small=document.createElement('small'),strong=document.createElement('strong');small.textContent=label;strong.textContent=String(value);div.append(small,strong);$('counts').append(div);}
  const shop=$('shop');shop.replaceChildren(new Option('全部店铺',''));for(const account of data.scopes)shop.add(new Option(account.name||account.accountId,account.accountId));
  $('semantics').textContent=`提醒阈值：日税率变化 ≥ ${data.thresholds.rateChangePp} 个百分点；单笔偏离 ≥ ${data.thresholds.paymentOutlierPp} 个百分点；可比付款 ≥ ${data.thresholds.minPayments} 笔；账单覆盖率 ≥ ${Math.round(data.thresholds.minCoverage*100)}%。首次没有可比数据、样本不足或账单未齐时不判定税率变化。`;
  render();
 }catch(error){$('status').textContent=error.message;}
}
$('shop').addEventListener('change',render);$('refresh').addEventListener('click',load);load();

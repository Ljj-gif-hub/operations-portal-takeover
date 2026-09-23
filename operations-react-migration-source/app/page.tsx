"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { freshness } from "./freshness.mjs";
import { AgentSkillPanel } from "./agent-skill-panel";
import "./interactions.css";
import "./portal.css";

type ShopKey = "yumifly" | "homyspace" | "tcxxctfly" | "lotus_bloom";
type RangeKey = "1" | "7" | "30" | "60";
type OwnerMap = Record<string, string>;
type WorkspaceView = "agents" | "content" | "listing" | "monitor";
type ExternalNavItem = { index: string; name: string; note: string; href: string };
const ListingWorkspace = lazy(() => import("./listing/page").then((module) => ({ default: module.ListingWorkspace })));
const MonitorWorkspace = lazy(() => import("./monitor/page").then((module) => ({ default: module.MonitorWorkspace })));
type AuthActor = { username: string; role: "admin" | "employee" };
const shops = { yumifly:{id:"7494292581908252468",name:"YUMIFLY",region:"美国店"}, homyspace:{id:"7494199220033979767",name:"HomySpace",region:"美国店"}, tcxxctfly:{id:"7496189225174141432",name:"tcxxctfly",region:"美国店"}, lotus_bloom:{id:"7494550958964049423",name:"Lotus Bloom",region:"美国店"} } as const;

function ContentCompass(){
 const [snapshot,setSnapshot]=useState<{trends:Record<string,unknown>;ranges:Record<string,unknown>;sync:Record<string,unknown>}|null>(null);
 const [loadError,setLoadError]=useState("");
 useEffect(()=>{const controller=new AbortController();fetch("/api/content-data",{cache:"no-store",signal:controller.signal}).then(async r=>{if(!r.ok)throw new Error("数据尚未迁移或读取失败；未展示空值为零。");return r.json()}).then(setSnapshot).catch(e=>{if(e.name!=="AbortError")setLoadError(e.message)});return()=>controller.abort()},[]);
 const [shopKey,setShopKey]=useState<ShopKey>("yumifly"),[range,setRange]=useState<RangeKey>("60"),[shopOpen,setShopOpen]=useState(false),[ownerOpen,setOwnerOpen]=useState(false),[owners,setOwners]=useState<OwnerMap>({}),[refreshing,setRefreshing]=useState(false);
 useEffect(()=>{const timer=window.setTimeout(()=>{try{setOwners(JSON.parse(localStorage.getItem("tk-owner-map")||"{}"))}catch{setOwners({})}},0);return()=>window.clearTimeout(timer)},[]);
 if(!snapshot)return <section className="portalLoading" role="status"><b>{loadError||"正在读取内容数据…"}</b><span>Ubuntu 验证环境 · 正式日报尚未启用</span><button onClick={()=>window.location.reload()}>重新读取</button></section>;
 const {trends:shopHistory,ranges:rangedContent,sync:syncStatus}=snapshot;
 const saveOwner=(account:string,owner:string)=>{const next={...owners,[account]:owner};setOwners(next);localStorage.setItem("tk-owner-map",JSON.stringify(next))};
 const shop=shops[shopKey],history=(shopHistory as Record<string,{date:string;views:number;orders:number}[]>)[shop.id]||[];
 const dailyViews=history.slice(-7).map(day=>({...day,label:`${Number(day.date.slice(5,7))}/${Number(day.date.slice(8,10))}`}));
 const detail=(rangedContent as Record<string,Record<RangeKey,{start_date?:string;end_date?:string;latest_available_date?:string;synced_at?:string;sync_status?:string;total_videos:number;channels:{account:string;type:string;videos:number;views:number;orders:number;gmv:string}[];videos:{shop:string;account:string;product:string;time:string;id:string;views:number;orders:number}[];products:{name:string;videos:number;views:number;orders:number}[]}>>)[shop.id]?.[range];
 const fresh=freshness(history,detail,syncStatus);
 const rawChannels=detail?.channels||[],managedChannels=rawChannels.filter(c=>c.type!=="达人账号"),affiliateChannels=rawChannels.filter(c=>c.type==="达人账号"),affiliateSummary=affiliateChannels.length?{account:"达人联盟汇总",type:`达人账号 · ${affiliateChannels.length}个`,videos:affiliateChannels.reduce((s,c)=>s+c.videos,0),views:affiliateChannels.reduce((s,c)=>s+c.views,0),orders:affiliateChannels.reduce((s,c)=>s+c.orders,0),gmv:`$${affiliateChannels.reduce((s,c)=>s+Number(c.gmv.replace(/[$,]/g,"")),0).toFixed(2)}`}:null;
 const channels=affiliateSummary?[...managedChannels,affiliateSummary]:managedChannels;
 const yesterdayViews=fresh.yesterdayRow?.views,totalViews=rawChannels.reduce((s,r)=>s+r.views,0),totalOrders=rawChannels.reduce((s,r)=>s+r.orders,0),maxViews=Math.max(...dailyViews.map(r=>r.views),1),unassigned=managedChannels.filter(c=>!owners[c.account]).length,visibleVideos=(detail?.videos||[]).slice(0,100),productRows=(detail?.products||[]).slice(0,10),lastDate=dailyViews.at(-1)?.date||"暂无数据",rangeName=range==="1"?"最新可用日":`近${range}天`;
 const kpis=[{label:"内容视频数",value:detail?detail.total_videos.toLocaleString():"—",delta:rangeName,tone:"blue"},{label:"昨日播放量",value:yesterdayViews===undefined?"待回传":yesterdayViews.toLocaleString(),delta:fresh.yesterday+" · 洛杉矶",tone:"cyan"},{label:`${rangeName}归因订单`,value:detail?totalOrders.toLocaleString():"—",delta:"视频归因",tone:"violet"},{label:`${rangeName}播放量`,value:detail?totalViews.toLocaleString():"—",delta:"所选日期范围",tone:"orange"}];
 const refreshData=()=>{setRefreshing(true);window.setTimeout(()=>window.location.reload(),350)};
 return <main className="moduleShell">
  <section className="content"><header><div><p className="eyebrow">CONTENT INTELLIGENCE</p><h1>内容经营总览</h1><p className="sub">每天看清每个店铺、账号与视频的增长贡献</p></div><div className="controls"><select aria-label="日期范围" value={range} onChange={e=>setRange(e.target.value as RangeKey)}><option value="1">最新可用日</option><option value="7">近7天</option><option value="30">近30天</option><option value="60">近60天</option></select><button onClick={refreshData}>{refreshing?"刷新中…":"↻ 刷新页面"}</button><div className="shopPicker"><button className="shop" onClick={()=>setShopOpen(!shopOpen)}>{shop.name} · {shop.region}⌄</button>{shopOpen&&<div className="shopMenu">{(Object.keys(shops) as ShopKey[]).map(key=><button key={key} onClick={()=>{setShopKey(key);setShopOpen(false)}} className={key===shopKey?"selected":""}>{shops[key].name}<small>{shops[key].region}</small></button>)}</div>}</div></div></header><p className="freshNote">趋势截至：{lastDate} · 明细范围：{detail?.start_date||"未知"} → {detail?.end_date||detail?.latest_available_date||"暂无数据"}（洛杉矶自然日）<br/>最近同步：{detail?.synced_at?new Date(detail.synced_at).toISOString().replace("T"," ").slice(0,19)+" UTC":"尚无成功记录"} · {fresh.label} · 刷新页面读取最新已发布结果</p>
   <section className="kpis">{kpis.map(k=><article key={k.label} className={`kpi ${k.tone}`}><p>{k.label}</p><strong>{k.value}</strong><span>{k.delta}</span></article>)}</section>
   <section className="grid"><article className="panel performance"><div className="panelHead"><div><h2>每日流量趋势</h2><p>最近7个已回传自然日</p></div><span className="legend">● 播放量</span></div><div className="chart">{dailyViews.map(day=><div className="barWrap" key={day.date}><em>{day.views.toLocaleString()}</em><b style={{height:`${Math.max(4,day.views/maxViews*100)}%`}}/><span>{day.label}</span></div>)}</div></article><article className="panel mix"><div className="panelHead"><div><h2>流量概览</h2><p>{shop.name} · {rangeName}</p></div></div><div className="donut"><div><strong>{totalViews.toLocaleString()}</strong><span>总播放</span></div></div><ul><li><i className="m"/>归因订单 <b>{totalOrders}</b></li><li><i className="a"/>渠道数量 <b>{channels.length}</b></li><li><i className="o"/>待分配 <b>{unassigned}</b></li></ul></article></section>
   <section className="panel accounts" id="channels"><div className="panelHead"><div><h2>账号表现</h2><p>官方与渠道账号单独展示，达人统一汇总</p></div><button onClick={()=>setOwnerOpen(true)}>配置负责人</button></div><div className="table"><div className="tr th"><span>账号</span><span>负责人</span><span>发布数</span><span>播放量</span><span>订单</span><span>GMV</span></div>{channels.map(c=><div className="tr" key={c.account}><span><b className="avatar">{c.account[0].toUpperCase()}</b><em>{c.account}<small>{c.type}</small></em></span><span>{c.account==="达人联盟汇总"?<span className="notManaged">无需配置</span>:<mark>{owners[c.account]||"待分配"}</mark>}</span><span>{c.videos}</span><span>{c.views.toLocaleString()}</span><span>{c.orders}</span><span><strong>{c.gmv}</strong></span></div>)}</div></section>
   <section className="panel detail" id="videos"><div className="panelHead"><div><h2>视频明细</h2><p>真实接口数据，展示播放量最高的100条视频</p></div></div><div className="videoTable"><div className="vr vh"><span>店铺 / 账号</span><span>产品</span><span>负责人</span><span>发布时间</span><span>视频 ID</span><span>视频链接</span><span>播放</span><span>订单</span></div>{visibleVideos.map(v=><div className="vr" key={v.id}><span><strong>{v.shop}</strong><small>@{v.account}</small></span><span>{v.product}</span><span><mark>{owners[v.account]||"待分配"}</mark></span><span>{v.time}</span><span className="mono">{v.id}</span><span>{v.account!=="未知账号"&&v.id?<a className="videoLink" href={`https://www.tiktok.com/@${encodeURIComponent(v.account)}/video/${v.id}`} target="_blank" rel="noreferrer">打开视频 ↗</a>:"无链接"}</span><span><b>{v.views.toLocaleString()}</b></span><span>{v.orders}</span></div>)}</div></section>
   <section className="bottomGrid" id="products"><article className="panel products"><div className="panelHead"><div><h2>产品内容表现</h2><p>真实商品关联视频汇总</p></div></div>{productRows.map((p,i)=><div className="productRow" key={p.name}><span className="rank">{String(i+1).padStart(2,"0")}</span><strong>{p.name}</strong><span>{p.videos}<small>视频</small></span><span>{p.views.toLocaleString()}<small>播放</small></span><span>{p.orders}<small>订单</small></span><span>{p.views?`${(p.orders/p.views*100).toFixed(2)}%`:"0%"}<small>订单率</small></span></div>)}</article><article className="panel owners" id="owners"><div className="panelHead"><div><h2>负责人配置</h2><p>账号与团队成员映射</p></div></div><div className="ownerEmpty"><b>{unassigned?`待完成 ${unassigned} 个账号分配`:"负责人已配置完成"}</b><p>配置结果保存在当前浏览器</p><button onClick={()=>setOwnerOpen(true)}>配置负责人</button></div></article></section>
  </section>
  {ownerOpen&&<div className="modalBackdrop"><section className="ownerModal" role="dialog" aria-modal="true" aria-labelledby="owner-dialog-title"><div className="modalHead"><div><h2 id="owner-dialog-title">配置负责人</h2><p>{shop.name} 官方与渠道账号</p></div><button aria-label="关闭负责人配置" onClick={()=>setOwnerOpen(false)}>×</button></div>{managedChannels.length?managedChannels.map(c=><div className="ownerField" key={c.account}><span><b>{c.account}</b><small>{c.type}</small></span><input aria-label={`${c.account}负责人`} value={owners[c.account]||""} onChange={e=>saveOwner(c.account,e.target.value)} placeholder="输入负责人姓名"/></div>):<div className="emptyState">当前没有需要配置负责人的官方或渠道账号</div>}<div className="modalActions"><button onClick={()=>setOwnerOpen(false)}>完成</button></div></section></div>}
 </main>;
}

const workspaceLabels: Record<WorkspaceView, { index: string; name: string; note: string }> = {
  agents: { index: "01", name: "Agent & Skill", note: "角色与能力" },
  content: { index: "02", name: "内容罗盘", note: "内容经营" },
  listing: { index: "03", name: "自动上架连接", note: "聚合上架" },
  monitor: { index: "04", name: "运营监控", note: "服务、任务、版本与健康状态" },
};

const externalNavItems: ExternalNavItem[] = [
  { index: "05", name: "广告 TACOS 监控", note: "广告投放", href: "/advertising" },
  { index: "06", name: "包邮监控", note: "运费与包邮", href: "/shipping" },
  { index: "07", name: "税率监控", note: "税务状态", href: "/tax" },
];

export default function Home(){
 const [view,setView]=useState<WorkspaceView>("agents");
 const [actor,setActor]=useState<AuthActor>({username:"",role:"employee"});
 useEffect(()=>{let alive=true;fetch("/auth/me",{cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject(new Error("AUTH"))).then((payload)=>{if(!alive)return;setActor(payload.user||{username:"",role:"employee"});} ).catch(()=>{if(alive){} }).finally(()=>{});return()=>{alive=false;}},[]);
 useEffect(()=>{const readView=()=>{const candidate=new URLSearchParams(window.location.search).get("view");setView(candidate&&Object.hasOwn(workspaceLabels,candidate)?candidate as WorkspaceView:"agents")};readView();window.addEventListener("popstate",readView);return()=>window.removeEventListener("popstate",readView)},[]);
 const openView=(key:WorkspaceView)=>{setView(key);const href=key==="agents"?"/":`/?view=${key}`;if(window.location.pathname+window.location.search!==href)window.history.pushState({view:key},"",href)};
 const nav=(mobile=false)=><nav className={mobile?"portalMobileNav":"portalNav"} aria-label="统一工作台导航">
  {(Object.keys(workspaceLabels) as WorkspaceView[]).map(key=>{const item=workspaceLabels[key],href=key==="agents"?"/":`/?view=${key}`;return <a key={key} href={href} aria-current={view===key?"page":undefined} className={view===key?"active":""} onClick={event=>{if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();openView(key)}}><i>{item.index}</i><span><strong>{item.name}</strong><small>{item.note}</small></span></a>})}
  {externalNavItems.map(item=><a key={item.href} href={item.href}><i>{item.index}</i><span><strong>{item.name}</strong><small>{item.note}</small></span></a>)}
 </nav>;
 return <main className="portalShell">
  <aside className="portalSidebar"><div className="portalBrand"><span>OP</span><div><strong>运营控制台</strong><small>PROJECT OPERATIONS</small></div></div>{nav()}<div className="portalStatus"><i/><div><strong>Ubuntu 验证工作台</strong><small>日报发送与商品发布均关闭</small></div></div></aside>
  <section className="portalMain">
   <header className="portalTopbar"><div><span>{workspaceLabels[view].index}</span><strong>{workspaceLabels[view].name}</strong></div><a className="portalAccountLink" href="/account"><span aria-hidden="true">⚙</span><b>个人账号 / 用户管理</b></a></header>
   {nav(true)}
   <div className="portalView" data-view={view}>{view==="agents"?<AgentSkillPanel/>:view==="content"?<ContentCompass/>:view==="listing"?<Suspense fallback={<div className="portalLoading"><b>正在载入自动上架连接</b><span>读取渠道连接和预检工作台…</span></div>}><ListingWorkspace embedded/></Suspense>:<Suspense fallback={<div className="portalLoading"><b>正在载入运行监控</b><span>读取服务状态与同步数据…</span></div>}><MonitorWorkspace actorRole={actor.role}/></Suspense>}</div>
  </section>
 </main>;
}

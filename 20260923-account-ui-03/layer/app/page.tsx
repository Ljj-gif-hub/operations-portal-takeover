"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { freshness } from "./freshness.mjs";
import { AgentSkillPanel } from "./agent-skill-panel";
import { PortalShell } from "./portal-shell";

type ShopKey = "yumifly" | "homyspace" | "tcxxctfly" | "lotus_bloom";
type RangeKey = "1" | "7" | "30" | "60";
type OwnerMap = Record<string, string>;
type WorkspaceView = "agents" | "content" | "listing" | "monitor";
const ListingWorkspace = lazy(() => import("./listing/page").then((module) => ({ default: module.ListingWorkspace })));
const MonitorWorkspace = lazy(() => import("./monitor/page").then((module) => ({ default: module.MonitorWorkspace })));
type AuthActor = { username: string; role: "admin" | "employee" };
const shops = { yumifly:{id:"7494292581908252468",name:"YUMIFLY",region:"美国店"}, homyspace:{id:"7494199220033979767",name:"HomySpace",region:"美国店"}, tcxxctfly:{id:"7496189225174141432",name:"tcxxctfly",region:"美国店"}, lotus_bloom:{id:"7494550958964049423",name:"Lotus Bloom",region:"美国店"} } as const;

type DonutRow = { label: string; views: number };

const easeOutCubic = (k: number) => 1 - Math.pow(1 - k, 3);
const easeOutBack = (k: number, s: number) => 1 + (s + 1) * Math.pow(k - 1, 3) + s * Math.pow(k - 1, 2);
const donutPop = (k: number) => Math.sin(Math.PI * 1.6 * k) * Math.pow(Math.max(0, 1 - k), 1.2) / 0.6512;
const DONUT_DURATION = 760;
const DONUT_SETTLE = 0.75;
const DONUT_RETREAT = 0.016;
const DONUT_SCALE = 0.05;

function CountUp({ value, duration = DONUT_DURATION }: { value: number; duration?: number }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      setShown(Math.round(value * easeOutBack(k, 1.6)));
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return <>{shown.toLocaleString()}</>;
}

const DONUT_TRACK = "#e7ecf7";

function prefersReduceMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function DonutSweep({ rows, total, colors }: { rows: DonutRow[]; total: number; colors: string[] }) {
  const target = useRef<HTMLDivElement>(null);
  const build = (progress: number) => {
    const sweep = Math.max(0, Math.min(1, progress)) * 360;
    let cursor = 0;
    const stops: string[] = [];
    rows.forEach((row, index) => {
      const from = cursor;
      const to = Math.min(cursor + row.views / total * 360, sweep);
      cursor += row.views / total * 360;
      if (to > from) stops.push(`${colors[index % colors.length]} ${from.toFixed(2)}deg ${to.toFixed(2)}deg`);
    });
    stops.push(`${DONUT_TRACK} ${sweep.toFixed(2)}deg 360deg`);
    return `conic-gradient(from 0deg, ${stops.join(", ")})`;
  };
  const signature = rows.map(row => `${row.label}:${row.views}`).join("|");
  const initial = useRef(prefersReduceMotion() ? 1 : 0);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    if (prefersReduceMotion()) {
      element.style.background = build(1);
      element.style.transform = "none";
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / DONUT_DURATION);
      element.style.background = build(k <= DONUT_SETTLE
        ? easeOutCubic(k / DONUT_SETTLE)
        : 1 - DONUT_RETREAT * Math.sin(Math.PI * ((k - DONUT_SETTLE) / (1 - DONUT_SETTLE))));
      element.style.transform = `scale(${(1 + DONUT_SCALE * donutPop(k)).toFixed(4)})`;
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [signature]);
  return <div className="donut" ref={target} style={{ background: build(initial.current), transform: "none" }}><div><strong><CountUp value={total} /></strong><span>总播放</span></div></div>;
}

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
 const peakViews=dailyViews.length?Math.max(...dailyViews.map(row=>row.views)):0;
 const donutColors=["#315fdc","#24bcc7","#7f9bf0","#5fd0c4","#a8bdf0","#c6d3ea"];
 const donutRanked=channels.map(channel=>({label:channel.account,views:channel.views})).filter(row=>row.views>0).sort((a,b)=>b.views-a.views);
 const donutRest=donutRanked.slice(5).reduce((sum,row)=>sum+row.views,0);
 const donutRows:DonutRow[]=donutRest>0?[...donutRanked.slice(0,5),{label:`其他 ${donutRanked.length-5} 个账号`,views:donutRest}]:donutRanked.slice(0,5);
 const donutTotal=donutRows.reduce((sum,row)=>sum+row.views,0)||1;
 const kpis=[{label:"内容视频数",value:detail?detail.total_videos.toLocaleString():"—",delta:rangeName,tone:"blue"},{label:"昨日播放量",value:yesterdayViews===undefined?"待回传":yesterdayViews.toLocaleString(),delta:fresh.yesterday+" · 洛杉矶",tone:"cyan"},{label:`${rangeName}归因订单`,value:detail?totalOrders.toLocaleString():"—",delta:"视频归因",tone:"violet"},{label:`${rangeName}播放量`,value:detail?totalViews.toLocaleString():"—",delta:"所选日期范围",tone:"orange"}];
 const refreshData=()=>{setRefreshing(true);window.setTimeout(()=>window.location.reload(),350)};
 return <main className="moduleShell">
  <section className="content"><header><div><p className="eyebrow">CONTENT INTELLIGENCE</p><h1>内容经营总览</h1><p className="sub">每天看清每个店铺、账号与视频的增长贡献</p></div><div className="controls"><select aria-label="日期范围" value={range} onChange={e=>setRange(e.target.value as RangeKey)}><option value="1">最新可用日</option><option value="7">近7天</option><option value="30">近30天</option><option value="60">近60天</option></select><button onClick={refreshData}>{refreshing?"刷新中…":"↻ 刷新页面"}</button><div className="shopPicker"><button className="shop" onClick={()=>setShopOpen(!shopOpen)}>{shop.name} · {shop.region}⌄</button>{shopOpen&&<div className="shopMenu">{(Object.keys(shops) as ShopKey[]).map(key=><button key={key} onClick={()=>{setShopKey(key);setShopOpen(false)}} className={key===shopKey?"selected":""}>{shops[key].name}<small>{shops[key].region}</small></button>)}</div>}</div></div></header><p className="freshNote">趋势截至：{lastDate} · 明细范围：{detail?.start_date||"未知"} → {detail?.end_date||detail?.latest_available_date||"暂无数据"}（洛杉矶自然日）<br/>最近同步：{detail?.synced_at?new Date(detail.synced_at).toISOString().replace("T"," ").slice(0,19)+" UTC":"尚无成功记录"} · {fresh.label} · 刷新页面读取最新已发布结果</p>
   <section className="kpis">{kpis.map(k=><article key={k.label} className={`kpi ${k.tone}`}><p>{k.label}</p><strong>{k.value}</strong><span>{k.delta}</span></article>)}</section>
   <section className="grid"><article className="panel performance"><div className="panelHead"><div><h2>每日流量趋势</h2><p>最近7个已回传自然日</p></div><span className="legend">● 播放量 · 峰值高亮</span></div><div className="chart">{dailyViews.map((day,index)=><div className="barWrap" key={day.date}><em style={{animationDelay:`${index*70+220}ms`}}>{day.views.toLocaleString()}</em><b className={peakViews>0&&day.views===peakViews?"peak":""} style={{height:`${Math.max(4,day.views/maxViews*100)}%`,animationDelay:`${index*70}ms`}}/><span>{day.label}</span></div>)}</div></article><article className="panel mix"><div className="panelHead"><div><h2>流量概览</h2><p>{shop.name} · {rangeName} · 共 {channels.length} 个渠道</p></div></div><DonutSweep rows={donutRows} total={donutTotal} colors={donutColors}/><ul>{donutRows.map((row,index)=><li key={row.label}><i style={{background:donutColors[index%donutColors.length]}}/><span>{row.label}</span><b>{(row.views/donutTotal*100).toFixed(1)}%</b></li>)}</ul></article></section>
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

export default function Home(){
 const [view,setView]=useState<WorkspaceView>("agents");
 const [leaving,setLeaving]=useState<WorkspaceView|null>(null);
 const [actor,setActor]=useState<AuthActor>({username:"",role:"employee"});
 const viewRef=useRef(view);viewRef.current=view;
 const booted=useRef(false);
 const navigate=(next:WorkspaceView)=>{if(booted.current&&next!==viewRef.current)setLeaving(viewRef.current);booted.current=true;setView(next)};
 useEffect(()=>{let alive=true;fetch("/auth/me",{cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject(new Error("AUTH"))).then((payload)=>{if(!alive)return;setActor(payload.user||{username:"",role:"employee"});} ).catch(()=>{if(alive){} }).finally(()=>{});return()=>{alive=false;}},[]);
 useEffect(()=>{const readView=()=>{const candidate=new URLSearchParams(window.location.search).get("view");navigate(candidate&&Object.hasOwn(workspaceLabels,candidate)?candidate as WorkspaceView:"agents")};readView();window.addEventListener("popstate",readView);return()=>window.removeEventListener("popstate",readView)},[]);
 useEffect(()=>{if(!leaving)return;const timer=window.setTimeout(()=>setLeaving(null),260);return()=>window.clearTimeout(timer)},[leaving,view]);
 const openView=(key:WorkspaceView)=>{navigate(key);const href=key==="agents"?"/":`/?view=${key}`;if(window.location.pathname+window.location.search!==href)window.history.pushState({view:key},"",href)};
 const workspaceView=(key:WorkspaceView)=>key==="agents"?<AgentSkillPanel/>:key==="content"?<ContentCompass/>:key==="listing"?<Suspense fallback={<div className="portalLoading"><b>正在载入自动上架连接</b><span>读取渠道连接和预检工作台…</span></div>}><ListingWorkspace embedded/></Suspense>:<Suspense fallback={<div className="portalLoading"><b>正在载入运行监控</b><span>读取服务状态与同步数据…</span></div>}><MonitorWorkspace actorRole={actor.role}/></Suspense>;
 return <PortalShell active={view} onWorkspaceNavigate={openView}>
  <div className="portalViewStack">
   <div className="portalView" key={view} data-view={view}>{workspaceView(view)}</div>
   {leaving&&leaving!==view&&<div className="portalView portalViewLeaving" key={leaving} data-view={leaving} aria-hidden="true">{workspaceView(leaving)}</div>}
  </div>
 </PortalShell>;
}

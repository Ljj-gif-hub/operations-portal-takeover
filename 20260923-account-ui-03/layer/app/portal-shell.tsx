"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

export type PortalNavKey = "agents" | "content" | "listing" | "monitor" | "advertising" | "shipping" | "tax";
type WorkspaceNavKey = Extract<PortalNavKey, "agents" | "content" | "listing" | "monitor">;

type NavItem = {
  key: PortalNavKey;
  index: string;
  name: string;
  mobileName: string;
  note: string;
  href: string;
  workspace: boolean;
};

export const portalNavItems: NavItem[] = [
  { key: "agents", index: "01", name: "Agent & Skill", mobileName: "Agent & Skill", note: "角色与能力", href: "/?view=agents", workspace: true },
  { key: "content", index: "02", name: "内容罗盘", mobileName: "内容罗盘", note: "内容经营", href: "/?view=content", workspace: true },
  { key: "listing", index: "03", name: "自动上架连接", mobileName: "自动上架连接", note: "聚合上架", href: "/?view=listing", workspace: true },
  { key: "monitor", index: "04", name: "运营监控", mobileName: "运营监控", note: "服务、任务、版本与健康状态", href: "/?view=monitor", workspace: true },
  { key: "advertising", index: "05", name: "广告 TACOS 监控", mobileName: "广告 TACOS", note: "广告投放", href: "/advertising", workspace: false },
  { key: "shipping", index: "06", name: "包邮监控", mobileName: "包邮监控", note: "运费与包邮", href: "/shipping", workspace: false },
  { key: "tax", index: "07", name: "税率监控", mobileName: "税率监控", note: "税务状态", href: "/tax", workspace: false },
];

type PortalShellProps = {
  active: PortalNavKey;
  children: ReactNode;
  onWorkspaceNavigate?: (key: WorkspaceNavKey) => void;
};

export function PortalShell({ active, children, onWorkspaceNavigate }: PortalShellProps) {
  const current = portalNavItems.find(item => item.key === active) ?? portalNavItems[0];
  const [accountName, setAccountName] = useState("个人账号");
  const [accountInitial, setAccountInitial] = useState("我");
  const [canManageUsers, setCanManageUsers] = useState(false);
  useEffect(() => {
    const reveal = () => document.documentElement.classList.remove("portalLeaving");
    reveal();
    window.addEventListener("pageshow", reveal);
    return () => window.removeEventListener("pageshow", reveal);
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/auth/me", { cache: "no-store" })
      .then(response => response.ok ? response.json() : null)
      .then(payload => {
        if (!alive || !payload?.user) return;
        const name = String(payload.user.name || "").trim() || String(payload.user.username || "").trim() || "个人账号";
        setAccountName(name);
        setAccountInitial(Array.from(name)[0] || "我");
        setCanManageUsers(payload.user.role === "admin" && !payload.user.mustChange);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const nav = (mobile = false) => (
    <nav className={mobile ? "portalMobileNav" : "portalNav"} aria-label={mobile ? "移动端统一工作台导航" : "统一工作台导航"}>
      {portalNavItems.map(item => {
        const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          if (item.workspace && onWorkspaceNavigate) {
            onWorkspaceNavigate(item.key as WorkspaceNavKey);
            return;
          }
          document.documentElement.classList.add("portalLeaving");
          window.setTimeout(() => window.location.assign(item.href), 100);
        };
        return (
          <a key={item.key} href={item.href} className={active === item.key ? "active" : ""} aria-current={active === item.key ? "page" : undefined} onClick={handleClick}>
            {mobile ? <strong>{item.mobileName}</strong> : <><i>{item.index}</i><span><strong>{item.name}</strong><small>{item.note}</small></span></>}
          </a>
        );
      })}
    </nav>
  );

  return (
    <main className="portalShell">
      <aside className="portalSidebar">
        <div className="portalBrand"><span>OP</span><div><strong>运营控制台</strong><small>PROJECT OPERATIONS</small></div></div>
        {nav()}
        <div className="portalStatus"><i /><div><strong>Ubuntu 验证工作台</strong><small>日报发送与商品发布均关闭</small></div></div>
      </aside>
      <section className="portalMain">
        <header className="portalTopbar"><div className="portalTopbarTitle" key={current.key}><span>{current.index}</span><strong>{current.name}</strong></div><div className="portalAccountActions"><a className="portalAccountLink" href="/account"><span className="portalAccountAvatar" aria-hidden="true">{accountInitial}</span><span className="portalAccountCopy"><b>{accountName}</b><small>个人账号</small></span></a>{canManageUsers && <a className="portalUsersLink" href="/users" title="用户管理"><span aria-hidden="true">⚙</span><b>用户管理</b></a>}</div></header>
        {nav(true)}
        {children}
      </section>
    </main>
  );
}

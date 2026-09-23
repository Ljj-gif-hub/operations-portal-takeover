import hashlib
from pathlib import Path

ROOT = Path(r"C:\Users\1\Documents\ChatGPT\服务器接管")
TK = ROOT / "takeover-20260923"
CUR = TK / "current-source"

log = []


def h(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


# 本机 7 个发布包的 layer 文件 vs 当前镜像源码
releases = sorted([d for d in ROOT.iterdir() if d.is_dir() and d.name.startswith("2026")])
total = matched = mismatched = missing = skipped = 0
detail = []

for rel in releases:
    layer = rel / "layer"
    if not layer.is_dir():
        detail.append("[%s] NO layer dir" % rel.name)
        continue
    sub = []
    for p in sorted(layer.rglob("*")):
        if not p.is_file():
            continue
        relpath = p.relative_to(layer).as_posix()
        if relpath == "Dockerfile":
            skipped += 1
            continue
        target = CUR / relpath
        total += 1
        if not target.exists():
            missing += 1
            sub.append("MISSING_IN_IMAGE  %s" % relpath)
        elif h(p) == h(target):
            matched += 1
            sub.append("same              %s" % relpath)
        else:
            mismatched += 1
            sub.append("DIFF              %s" % relpath)
    detail.append("[%s] %d files" % (rel.name, len(sub)))
    detail.extend(sub)

log.append("=== 本机发布包 layer 与当前镜像源码逐文件比对 ===")
log.append("checked=%d same=%d diff=%d missing=%d skipped_dockerfile=%d" % (total, matched, mismatched, missing, skipped))
log.append("")
log.extend(detail)

# current-source 是否真的覆盖了 09-22 那几轮的产物
log.append("")
log.append("=== 关键标志文件是否在镜像源码中 ===")
for f in [
    "app/portal-shell.tsx",
    "app/monitoring.css",
    "app/shipping/page.tsx",
    "app/advertising/page.tsx",
    "app/tax/page.tsx",
    "app/api/ops-monitor/route.ts",
    "lib/listing/direct-publication.ts",
    "auth/server.mjs",
    "advertising/app.js",
    "shipping/app.js",
    "tax/app.js",
    "auth/store.mjs",
]:
    p = CUR / f
    log.append("%-40s %s" % (f, ("OK  %d bytes" % p.stat().st_size) if p.exists() else "MISSING"))

(TK / "verify-consistency.txt").write_text("\n".join(log), encoding="utf-8")
print("OK")

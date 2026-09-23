import os
import tarfile
import hashlib
from pathlib import Path

ROOT = Path(r"C:\Users\1\Documents\ChatGPT\服务器接管\takeover-20260923")
RAW = ROOT / "_raw"

JOBS = [
    ("_wb_sources.tar.gz", "sources"),
    ("_wb_incoming.tar.gz", "incoming-packages"),
    ("_wb_layers.tar.gz", "release-layers"),
    ("_wb_imagesrc.tar.gz", "current-source"),
]

log = []


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def safe(tar, dest):
    dest = dest.resolve()
    for m in tar.getmembers():
        name = m.name.replace("\\", "/")
        if name.startswith("/") or name.startswith("../") or "/../" in name:
            raise ValueError("unsafe member: " + name)
        target = (dest / name).resolve()
        if not str(target).startswith(str(dest)):
            raise ValueError("escape: " + name)


for tar_name, out_name in JOBS:
    tp = RAW / tar_name
    out = ROOT / out_name
    if not tp.exists():
        log.append("MISSING %s" % tar_name)
        continue
    out.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tp, "r:gz") as t:
        safe(t, out)
        members = t.getmembers()
        t.extractall(out)
    files = [p for p in out.rglob("*") if p.is_file()]
    dirs = [p for p in out.rglob("*") if p.is_dir()]
    total = sum(p.stat().st_size for p in files)
    log.append("%-24s -> %-18s files=%d dirs=%d bytes=%d" % (tar_name, out_name, len(files), len(dirs), total))

log.append("")
log.append("=== current-source top level ===")
cs = ROOT / "current-source"
for p in sorted(cs.iterdir()):
    log.append(("D " if p.is_dir() else "F ") + p.name)
log.append("")
log.append("=== current-source/app ===")
app = cs / "app"
if app.exists():
    for p in sorted(app.iterdir()):
        log.append(("D " if p.is_dir() else "F ") + p.name)
log.append("")
log.append("=== current-source/app/api ===")
api = app / "api"
if api.exists():
    for p in sorted(api.iterdir()):
        log.append(("D " if p.is_dir() else "F ") + p.name)
log.append("")
log.append("=== sources top level ===")
for p in sorted((ROOT / "sources").iterdir()):
    log.append(("D " if p.is_dir() else "F ") + p.name)

(ROOT / "extract-report.txt").write_text("\n".join(log), encoding="utf-8")
print("OK")

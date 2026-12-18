#!/usr/bin/env python3
"""Build .deb for Agent2API-iOS from a staged pkg dir (DEBIAN/ + rootfs tree).

Usage: mkdeb.py <pkgdir> <out.deb> [arch]
arch: iphoneos-arm64 | iphoneos-arm64e
"""
import io
import lzma
import os
import sys
import tarfile


def _xz_tar(src_root, items, mtime=1700000000):
    buf = io.BytesIO()
    tf = tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT)
    for rel, arc in items:
        p = os.path.join(src_root, rel)
        ti = tf.gettarinfo(p, arcname=arc)
        ti.uid = 0
        ti.gid = 0
        ti.uname = "root"
        ti.gname = "wheel"
        ti.mtime = mtime
        if ti.isdir():
            tf.addfile(ti)
        elif ti.isfile():
            with open(p, "rb") as f:
                tf.addfile(ti, f)
    tf.close()
    return lzma.compress(buf.getvalue(), preset=6)


def _ar_member(name, data):
    hdr = b"%-16s%-12d%-6d%-6d%-8o%-10d`\n" % (name.encode(), 0, 0, 0, 0o100644, len(data))
    pad = b"\n" if len(data) % 2 else b""
    return hdr + data + pad


def build_deb(pkgdir, out, arch=None):
    data_items = []
    for root, dirs, files in os.walk(pkgdir):
        dirs.sort()
        files.sort()
        for d in dirs:
            rel = os.path.relpath(os.path.join(root, d), pkgdir)
            if rel == "DEBIAN":
                continue
            data_items.append((rel, "./" + rel))
        for f in files:
            rel = os.path.relpath(os.path.join(root, f), pkgdir)
            if rel.startswith("DEBIAN"):
                continue
            data_items.append((rel, "./" + rel))
    data_items.sort(key=lambda x: x[1])
    data_xz = _xz_tar(pkgdir, data_items)

    ctl_text = open(os.path.join(pkgdir, "DEBIAN", "control")).read()
    if arch:
        lines = []
        for line in ctl_text.split("\n"):
            if line.startswith("Architecture:"):
                line = "Architecture: " + arch
            if line:
                lines.append(line)
        ctl_text = "\n".join(lines) + "\n"

    import shutil
    import tempfile
    td = tempfile.mkdtemp()
    open(os.path.join(td, "control"), "w").write(ctl_text)
    for f in ("postinst", "prerm"):
        src = os.path.join(pkgdir, "DEBIAN", f)
        if os.path.exists(src):
            shutil.copy(src, os.path.join(td, f))
            os.chmod(os.path.join(td, f), 0o755)
    ctl_items = [(f, f) for f in ("control", "postinst", "prerm") if os.path.exists(os.path.join(td, f))]
    ctl_xz = _xz_tar(td, ctl_items)
    shutil.rmtree(td)

    blob = (b"!<arch>\n" + _ar_member("debian-binary", b"2.0\n")
            + _ar_member("control.tar.xz", ctl_xz) + _ar_member("data.tar.xz", data_xz))
    with open(out, "wb") as f:
        f.write(blob)
    return len(blob)


def _parse_ar(path):
    d = open(path, "rb").read()
    assert d[:8] == b"!<arch>\n", "bad ar magic"
    off = 8
    names = []
    while off + 60 <= len(d):
        hdr = d[off:off + 60]
        name = hdr[:16].decode().strip()
        size = int(hdr[48:58].decode().strip())
        names.append((name, size))
        off += 60 + size + (size % 2)
    return names


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(1)
    pkgdir, out = sys.argv[1], sys.argv[2]
    arch = sys.argv[3] if len(sys.argv) > 3 else None
    n = build_deb(pkgdir, out, arch)
    print("built %s (%d bytes) -> %s" % (out, n, _parse_ar(out)))

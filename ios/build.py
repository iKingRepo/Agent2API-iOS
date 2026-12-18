#!/usr/bin/env python3
"""Build Agent2API-iOS .deb files from a GitHub Actions artifact.

Usage:
  python3 ios/build.py <agent2api-ios-server.tar.gz> [--out debs] [--version 3.7.2]

The artifact is the `agent2api-ios-server` tarball produced by
.github/workflows/ios-build.yml (contains agent2api-server + ui/).
"""
import argparse
import hashlib
import os
import shutil
import sys
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "ios", "packaging"))
import mkdeb  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("artifact")
    ap.add_argument("--out", default=os.path.join(ROOT, "debs"))
    ap.add_argument("--version", default="3.7.2")
    args = ap.parse_args()

    pkg = os.path.join(ROOT, "pkg")
    if os.path.isdir(pkg):
        shutil.rmtree(pkg)
    for d in ("DEBIAN", "var/jb/usr/bin/ui", "var/jb/Library/LaunchDaemons", "var/jb/usr/share/agent2api-ios"):
        os.makedirs(os.path.join(pkg, d), exist_ok=True)
    pk = os.path.join(ROOT, "ios", "packaging")
    control = open(os.path.join(pk, "control")).read().replace("__VERSION__", args.version)
    open(os.path.join(pkg, "DEBIAN/control"), "w").write(control)
    for f in ("postinst", "prerm"):
        shutil.copy(os.path.join(pk, f), os.path.join(pkg, "DEBIAN", f))
        os.chmod(os.path.join(pkg, "DEBIAN", f), 0o755)
    shutil.copy(os.path.join(pk, "com.ikingrepo.agent2api.ios.plist"),
                os.path.join(pkg, "var/jb/Library/LaunchDaemons/com.ikingrepo.agent2api.ios.plist"))
    shutil.copy(os.path.join(pk, "agent2api.ent"), os.path.join(pkg, "var/jb/usr/share/agent2api-ios/agent2api.ent"))

    tmp = os.path.join(ROOT, "_artifact_tmp")
    if os.path.isdir(tmp):
        shutil.rmtree(tmp)
    os.makedirs(tmp)
    with tarfile.open(args.artifact, "r:gz") as tf:
        for m in tf.getmembers():
            m.uid = m.gid = 0
        tf.extractall(tmp)
    shutil.copy(os.path.join(tmp, "agent2api-server"), os.path.join(pkg, "var/jb/usr/bin/agent2api-server"))
    shutil.copytree(os.path.join(tmp, "ui"), os.path.join(pkg, "var/jb/usr/bin/ui"), dirs_exist_ok=True)
    shutil.rmtree(tmp)

    os.makedirs(args.out, exist_ok=True)
    for arch in ("iphoneos-arm64", "iphoneos-arm64e"):
        out = os.path.join(args.out, "com.ikingrepo.agent2api.ios_%s_%s.deb" % (args.version, arch))
        n = mkdeb.build_deb(pkg, out, arch)
        print("%s  %d bytes  sha256=%s" % (out, n, hashlib.sha256(open(out, "rb").read()).hexdigest()))


if __name__ == "__main__":
    main()

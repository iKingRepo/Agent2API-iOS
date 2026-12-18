#!/usr/bin/env python3
"""Apply Agent2API-iOS source patches to an upstream checkout (idempotent).

Run from the repository root in CI before `cargo build` / staging:
    python3 ios/patches/apply.py

Patches:
  1) desktop-tauri/ui/islands/ui.css
     Append iOS 16.1 color-mix() fallback values (ui-colorfix.css) so badges
     and chips don't render as solid color blobs on iOS 16.1 WebKit.
  2) desktop-tauri/src-tauri/server/src/server/core/plugin_host/wasm/qoder_umid/discovery.rs
     Annotate `Vec<PathBuf>` for the iOS cfg branch (E0282 type inference).
"""
import os
import sys

PATCH_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(PATCH_DIR))
CSS_MARKER = "iOS16.1 color-mix() fallback"


def patch_ui_css():
    css_path = os.path.join(ROOT, "desktop-tauri/ui/islands/ui.css")
    fix_path = os.path.join(PATCH_DIR, "ui-colorfix.css")
    if not os.path.isfile(css_path):
        raise SystemExit("missing " + css_path)
    css = open(css_path, encoding="utf-8").read()
    if CSS_MARKER in css:
        print("ui.css: already patched")
        return
    fix = open(fix_path, encoding="utf-8").read()
    if not css.endswith("\n"):
        css += "\n"
    open(css_path, "w", encoding="utf-8").write(css + fix)
    print("ui.css: appended iOS 16.1 color-mix fallback (%d chars)" % len(fix))


def patch_discovery_rs():
    path = os.path.join(
        ROOT,
        "desktop-tauri/src-tauri/server/src/server/core/plugin_host/wasm/qoder_umid/discovery.rs",
    )
    if not os.path.isfile(path):
        raise SystemExit("missing " + path)
    text = open(path, encoding="utf-8").read()
    new = "    let mut roots: Vec<PathBuf> = Vec::new();\n"
    old = "    let mut roots = Vec::new();\n"
    if new in text:
        print("discovery.rs: already patched")
        return
    if old not in text:
        raise SystemExit("discovery.rs: expected line not found (upstream changed?)")
    open(path, "w", encoding="utf-8").write(text.replace(old, new, 1))
    print("discovery.rs: annotated Vec<PathBuf> for iOS")


def main():
    patch_ui_css()
    patch_discovery_rs()


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:  # noqa: BLE001
        sys.stderr.write("apply.py failed: %s\n" % exc)
        raise SystemExit(1)

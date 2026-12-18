# Agent2API-iOS

Agent2API 的**越狱 iOS 原生移植**（非官方，基于 [aimod-cc/Agent2API](https://github.com/aimod-cc/Agent2API)，AGPL-3.0）。

## 特性

- `agent2api-server` 交叉编译为 `aarch64-apple-ios`（GitHub Actions macOS runner）
- 打包为越狱 deb：`iphoneos-arm64`（无根 Dopamine/Procursus）+ `iphoneos-arm64e`（隐根 RootHide）
- LaunchDaemon 常驻（开机自启、自动拉起），面板 `http://127.0.0.1:3065`
- 兼容 RootHide：包内只写 `/var/jb/...` 路径，不硬编码 `.jbroot-xxxx`
- 数据目录：`/var/mobile/Library/Agent2API`

## 安装

1. 下载与设备架构匹配的 `.deb`（`dpkg --print-architecture` → `iphoneos-arm64` 或 `iphoneos-arm64e`）
2. `dpkg -i com.ikingrepo.agent2api.ios_<ver>_<arch>.deb`（或 Filza/Sileo）
3. Safari 打开 `http://127.0.0.1:3065`

## 构建

- 云端编译：Actions → `ios-build` → 产物 `agent2api-ios-server`（tarball：`agent2api-server` + `ui/`）
- 本地打包：`python3 ios/build.py agent2api-ios-server.tar.gz` → `debs/`

## 目录

- `ios/packaging/` — control / postinst / prerm / launchd plist / entitlements / mkdeb.py
- `ios/build.py` — 从 artifact 生成双架构 deb
- `.github/workflows/ios-build.yml` — macOS 交叉编译 workflow

## 仓库来源

本仓库 fork 自 `aimod-cc/Agent2API`，新增内容仅位于 `ios/` 与 `.github/workflows/ios-build.yml`。

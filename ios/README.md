# Agent2API-iOS

Unofficial jailbreak iOS port of [Agent2API](https://github.com/aimod-cc/Agent2API).

- `agent2api-server` 交叉编译为 `aarch64-apple-ios`（GitHub Actions macOS runner）
- 打包为越狱 deb（rootless: `iphoneos-arm64`，RootHide: `iphoneos-arm64e`），LaunchDaemon 常驻，本机面板 `http://127.0.0.1:3065`
- 本仓库是 `aimod-cc/Agent2API` 的 fork，新增内容仅位于 `ios/` 与 `.github/workflows/ios-*`

License: AGPL-3.0（与上游一致）。

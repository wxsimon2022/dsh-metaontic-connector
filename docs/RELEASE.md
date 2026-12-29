# 开发、验收与发布规范

- Node.js 22.14+，npm 锁文件作为依赖真源；`npm ci` / `npm run check`。
- 实际 DSH 目标最低版本暂声明 0.4.0-rc.1；必须在该确切版本做干净安装、Key 保存/清除、stdio 工具发现、禁用撤销与付费拒绝验证。没有真实宿主前不宣称兼容性已验收。
- 已采用固定模型接口，依据同账号现有 dsh-metaontic-media 源码；真实路径、模型权限和付费效果需凭用户批准验证。无 Key 或拒绝/没有宿主原生回答不发出生成请求。
- npm 新包首次发布是独立的、需用户授权的 bootstrap。当前 GitHub 仓库私有，而 unscoped npm 包会公开，确认仅公开 npm files 白名单内容。先审查并测试 tarball，用户通过自己的 npm 维护者账号安全认证完成首次发布；不要把 Key/PAT/OTP 写进仓库或 CI。
- 只有 npm 包存在后才在 npm 包设置里建立 GitHub Trusted Publisher：owner wxsimon2022、repo dsh-metaontic-connector、workflow npm-publish.yml、environment npm-publish。GitHub Settings → Environments 建立 npm-publish，仅允许 v* 和纯数字正式版本标签，保护环境。首次 bootstrap 不要求提前烧掉正式标签。
- 唯一 GitHub Actions 自动入口是版本 Tag push。普通分支提交、PR 创建/更新、合并、手动 dispatch 不触发流水线；开发者在提交 PR 前本地运行 `npm run check`。发布流程保留 Ubuntu、Windows、macOS 源码测试和同一 tarball 的三平台安装/SDK/MCP 校验，全部通过才允许发布。
- 此后从默认分支推送新版本标签 vX.Y.Z（也兼容 X.Y.Z）触发自动构建与测试、tarball 完整性检查、使用 OIDC 发布、独立 finalize 核对 public integrity 和 latest。不要在项目配置中保存 NPM_TOKEN。标签版本同步到临时 checkout 的 package.json/lock，不回写源码。
- 已存在版本不得再次上传。若 npm 接收上传后 public/latest 滞后，仅重试 finalize，保留原始标签与包。latest 仍旧时，独立核验后仅在 npm Trusted Publisher 开启允许 dist-tag 操作的权限时推广，禁止回退已发布更新的版本。私有 GitHub 仓库不保证自动公开 provenance。
- 跨平台 CI 不代表真实 DSH UI，正式发版前完成三端检查与至少一个真实宿主的免付费测试。禁止跳过审批、手动更改已发布标签或为验证重新付费生成。

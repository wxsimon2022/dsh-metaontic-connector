# MetaOntic AI 通用连接器

一个无需自建服务端的本地媒体连接器。统一封装 MetaOntic AI 图片、视频模型及异步任务，通过 DSH 插件、标准 MCP（stdio）和 TypeScript SDK 对外提供能力。模型调用仍需联网及 MetaOntic API Key，费用按模型渠道计费。其他创作插件可以复用连接器，不必自行复制接口、任务轮询与作品存储逻辑。

## 能力

- 图片：Seedream 5.5 文生图、参考图生成，1K / 2K。
- 视频：Seedance 2.0 Mini 文生视频、图生视频，4–15 秒，480p / 720p。
- 统一模型参数校验、连接检查、异步任务 ID、断点恢复、历史作品、文件交付。
- 每次新付费请求均需真实宿主用户确认；同一 `requestId` 防止重复提交，未知提交结果不自动重试。
- API Key 由宿主凭据或环境变量提供，按账户隔离本地历史；不读取任意文件路径、不上传未授权参考图。

## 安装

### DSH 用户

在 DeepSeek Harness 插件管理中输入 `dsh-metaontic-connector` 安装（已在 npm 发布）。要求 Node.js 22.14+、DSH 0.4.0-rc.1+。在连接器的插件设置中保存 MetaOntic API Key，然后在对话中调用连接检查。DSH 使用原生对话确认完成付费生成。

### 开发者 / 其他 MCP 客户端

连接器提供独立 npm SDK 和 stdio MCP 入口，不需要运行 HTTP 服务，不依赖 MetaOnticVideo 等创作插件。详细的版本固定、配置示例、可信宿主确认、接口与返回值：[通用连接器接入指南](docs/INTEGRATION.md)。新 SDK 和可选 MCP 人工确认能力以包含本指南的已发布版本为准。

- NPM：<https://www.npmjs.com/package/dsh-metaontic-connector>
- SDK：`dsh-metaontic-connector/sdk`
- StdIO 命令：`npx -y dsh-metaontic-connector@VERSION`（VERSION 替换为实际已发布、经测试的版本）。宿主通过 `METAONTIC_CONNECTOR_API_KEY` 注入密钥；不要写进聊天或提交到 Git。

最小 SDK 接入示例（只读、不会扣费）：

```ts
import { createConnector } from 'dsh-metaontic-connector/sdk';
const connector = createConnector({getApiKey: async () => process.env.METAONTIC_CONNECTOR_API_KEY});
console.log(connector.capabilities());
console.log(await connector.health());
```

需要生成时，由可信宿主接入每次真实用户确认回调，再调用 `submit(request, requestId)`；DSH 插件可以直接复用 `createDshConnector(ctx, execution)`。完整 `docs/INTEGRATION.md` 随 npm 包一并交付。

## 注意

MCP 默认只开放发现、校验、查询、历史和取件；完整生成能力须使用 DSH 原生确认、可信 SDK 宿主确认，或经用户明确配置且支持人工表单 elicitation 的 MCP 客户端。连接器不会自动信任模型提供的 `confirmed` 参数。

取件返回实际本地路径与媒体元数据，宿主负责预览/媒体卡片；不承诺所有客户端原生展示。兼容性与模型实际权限以相应版本实测为准。项目为私有源码；开放的是集成能力，非额外源码许可证。

[开发与发布规范](docs/RELEASE.md)

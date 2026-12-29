# 通用连接器接入指南 · API 1.0

面向其他 DSH 插件、Node.js 应用、支持 stdio 的 MCP 客户端。独立部署只需 npm 包和 MetaOntic API Key，调用仍直接发往 `https://ai.bileego.com`，无需中转、数据库或常驻 HTTP 服务。不要向模型暴露密钥或调用方的审批实现。

## 1. 选择接入方式

| 方式 | 能力 | 确认方式 |
| --- | --- | --- |
| DSH 原生插件 | 全部生成、当前会话附件、任务和历史 | 宿主真实用户问答 |
| Node/TypeScript SDK | 全部生成、已登记参考图、任务、等待、取件 | 接入方真实用户确认回调 |
| MCP stdio 默认 | 发现、请求校验、健康、任务、历史、取件 | 不开放付费提交 |
| MCP stdio 可选人工表单 | 默认工具 + 生成 | 明确启用，且客户端实际实现人工 elicitation |

外部插件不得伪造确认结果。SDK 是可信本地宿主代码的接口，不是给模型直接提交的无审批工具；MCP 客户端也必须真实显示表单，不能用模型自动回答。无法确认时默认拒绝。当前 DSH 自带 MCP 进程强制为只读付费边界，即使外部环境启用了表单，仍使用 DSH 自身确认。

## 2. 版本与安装

Node.js 22.14+。将下列 `VERSION` 替换为经测试、包含本指南及 `./sdk` 导出的实际已发布版本号；不要使用 `@latest` 或运行未固定的版本。当前指南是 API 1.0 起点，`media_capabilities` 返回真实 npm 版本和接口版本；能力应按运行时发现判断。

```bash
npm install --save-exact dsh-metaontic-connector@VERSION
```

### SDK 方式（推荐同一 DSH 生态下的其他插件）

独立宿主只提供 Key 的解析函数和真实用户确认回调。示例中的 `credentialManager`、`hostUi` 是集成方现有接口；并非连接器自带服务。没有确认 UI 时省略 `authorize`，只使用无付费操作。

```ts
import { randomUUID } from 'node:crypto';
import { createConnector, IMAGE_MODEL, ConnectorError } from 'dsh-metaontic-connector/sdk';

const connector = createConnector({
  getApiKey: () => credentialManager.get('METAONTIC_CONNECTOR_API_KEY'),
  authorize: (request, context) => hostUi.confirmPaidMedia({request, ...context})
});

console.log(connector.capabilities());
const request = {
  type: 'image', model: IMAGE_MODEL,
  prompt: '沙漠绿洲的自然光纪实摄影', ratio: '16:9', resolution: '1K'
};
connector.validate(request); // 本地参数校验，不产生费用
const requestId = randomUUID(); // 持久化到宿主任务；同一次操作重试复用
const task = await connector.submit(request, requestId); // 弹出宿主确认
if ('taskId' in task && task.status === 'queued') {
  const result = await connector.waitForTask(task.taskId, {timeoutMs: 180000});
  if (result.status === 'delivered' && result.assetId) {
    const asset = await connector.getAsset(result.assetId);
    // 接入方通过自身附件/文件机制展示，不将路径误认为已展示。
    console.log(asset.mimeType, asset.path, asset.bytes);
  }
}
// ConnectorError.code 可用于展示错误码。WAIT_TIMEOUT 后继续查询原任务，不重新提交。
```

DSH 插件如果已声明该 npm 依赖，可以通过连接器的 DSH 桥复用同一个 Key 及原生问答，不需要另写密钥 UI、SDK 回调或 MCP 子进程：

```ts
import { createDshConnector } from 'dsh-metaontic-connector';
// 在本插件真实 DSH tool execute(args, execution) 内：
const connector = createDshConnector(ctx, execution);
const spec = connector.validate(args.request);
const job = await connector.submit(spec.request, args.requestId, execution.signal);
```

另一个插件需要正常声明/注入宿主 `credentials` 服务，并使用本次实际执行上下文；若宿主没有用户确认服务，提交将失败关闭。当前会话附件的读取依旧由原生 `metaontic_media_references` / `metaontic_media_submit` 管理；公共 SDK/MCP 仅支持已有、同账户的 `referenceAssetIds`，不会接受外部路径或伪造附件 ID。

### MCP stdio 方式（跨语言客户端）

典型客户端配置（具体文件名和凭据语法以宿主为准）；`SECRET_FROM_HOST` 表示宿主安全注入，不是应写入仓库或聊天记录的明文值。

```json
{
  "mcpServers": {
    "metaontic-ai": {
      "command": "npx",
      "args": ["-y", "dsh-metaontic-connector@VERSION"],
      "env": {"METAONTIC_CONNECTOR_API_KEY": "SECRET_FROM_HOST"}
    }
  }
}
```

Windows 客户端若不支持直接执行 npx，需要使用其平台对应的 launcher，例如 `npx.cmd`（按宿主文档配置）。默认无付费提交。只有用户确认客户端会展示真实人工批准表单时，才由宿主管理员额外设置 `METAONTIC_CONNECTOR_MCP_APPROVAL=interactive`；服务器还会检查客户端协商的 form elicitation 能力。无能力、不启用、拒绝、取消、超时或非法回答均不提交。客户端只声明能力并不能证明它实际显示了 UI；不要在不可信客户端启用。建议工具调用超时 300 秒，生成异步返回 taskId，后续持续查询。

## 3. 统一操作与结果

| MCP 工具 | SDK 方法 | 输入 / 行为 |
| --- | --- | --- |
| `media_capabilities` | `capabilities()` | API 版本、实际包版本、模型、授权方式、操作 |
| `media_health_check` | `health(probe?)` | 默认离线；`probe=true` 探测 `/v1/models`，不生成 |
| `media_models_list` | `models()` | 适配规格，不代表账户实际可用 |
| `media_request_validate` | `validate(request)` | 本地校验数据和图片实际像素 |
| `media_task_submit`（可选） | `submit(request, requestId, signal?)` | UUID；仅确认后向渠道发起一次；返回本地 taskId |
| `media_task_get` | `getTask(taskId)` | 查询/恢复已有任务，无重新付费调用 |
| `media_history_list` | `listHistory({offset,limit})` | 同 Key、同存储根账户历史，默认 20，最多 50 |
| `media_asset_get` | `getAsset(assetId)` | 已交付作品真实路径、MIME、字节数 |
| — | `readAsset(assetId)` | SDK 返回作品 Buffer；仅允许已有资产，图片 ≤24MiB、视频 ≤48MiB |
| — | `waitForTask(taskId, options)` | SDK 有界轮询，默认 180 秒/5 秒，可传 AbortSignal；查询请求在途时受底层超时约束 |

DSH 原生工具另有 `metaontic_media_references`、`metaontic_connector_health`、`metaontic_media_submit`，注册名称保持兼容。

MCP 结果同时提供 `structuredContent` 对象与 JSON text 兼容字段。出错时 `isError=true` 且对象含 `errorCode`；SDK 异常为 `ConnectorError`，`code` 是机器可读错误码。常见错误：`CONFIG_MISSING`、`INVALID_ARGUMENT`、`APPROVAL_UNAVAILABLE`、`AUTH_FAILED`、`NOT_FOUND`、`REQUEST_ID_CONFLICT`、`WAIT_TIMEOUT`、`REQUEST_CANCELLED`、`DELIVERY_FAILED`、`SUBMIT_OUTCOME_UNKNOWN`。未授权正常返回 `{ "status": "not_authorized" }`，无任务、无模型扣费。

图片请求必填 `type/model/prompt/ratio/resolution`；视频额外必填 `duration`（4–15 秒），`generateAudio` 默认 true。可选 `referenceAssetIds`（最多一张已交付图片）；从 `media_models_list` 获取确切模型和规格。禁止通过输入模型参数来指定 Base URL、API Key 或任意本地文件。

任务状态：`queued` / `running`：按 `retryAfterMs` 查询；`delivery_failed`：只重试取件；`delivered`：取得 `assetId`；`failed`：停止；`outcome_unknown`：渠道是否受理未知，禁止自动用新 UUID 重提交。超时后保留 taskId 继续查询。`requestId` 本身就是同一个本地 taskId；同一 ID 不允许变更参数。若创建任务后程序崩溃，优先保留未知状态，不猜测是否扣费。

## 4. 本地数据与隔离

默认根目录 `$DSH_HOME/plugin-data/metaontic-connector`（无 DSH_HOME 时使用 `~/.dsh`）；SDK 可由可信宿主传 `storageRoot`，MCP 可由宿主设置 `METAONTIC_CONNECTOR_HOME`。相同机器、相同根目录、相同 API Key 可共用历史与作品。不同 Key 的数据隔离；Key 轮换后旧历史不自动迁移。不将多用户服务部署在共享操作系统账户下。密钥不写入任务文件、返回值或日志，存储目录含本地任务元数据和媒体，须按用户隐私管理。MCP 与 SDK 不是 OS 沙箱；本机同权限进程属于可信边界。

## 5. 兼容性与验收

接口以本地单测、实际 MCP 握手及固定 npm tarball 的安装验证为准。不同宿主是否支持 elicitation/媒体卡片须单独验收，不默认宣称 WorkBuddy、Claude Desktop 等特定产品已通过。验证使用本地合成 fixture 和无付费健康检查；真实生成属于独立人工授权测试。

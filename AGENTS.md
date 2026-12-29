# MetaOntic Connector 开发约定
纯本地，TypeScript，单一 npm 包。不要增设自建服务。密钥由 DSH 凭据管理，不读写明文 Key 文件或日志。模型输入/参考图外发与付费提交必须经真实宿主确认。未知提交结果保存任务，不自动重复提交。优先低成本测试和现有素材。提交代码前运行 npm run check，PR 审核，正式标签和 npm 发布必须经用户明确授权。首个版本的 npm bootstrap 与日常 OIDC 流程独立。

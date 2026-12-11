# StoryWeave Next

跨端开源 AI 角色扮演与确定性叙事引擎（Android / iOS / Desktop / Web）。

## 核心理念

- **开箱即用的现代轻酒馆交互**：Mobile-First 悬浮导航、多分支对话树、参数快捷面板、上下文透视调试，兼容开放社区标准（CharaCard V2/V3、Lorebook 世界书、正则脚本、OpenAI Compatible API）。
- **按需启用的确定性 RPG 规则与私有记忆引擎**：将数值公式、衰减、周期、种族覆写与冲突裁决交给确定性代码引擎计算，并通过物理级输入投影实现多角色群聊私有记忆隔离。
- **Clean-Room 独立实现**：全仓从零独立编写，采用 **Apache-2.0** 开源协议，无私有第三方后端绑定。

## 目录结构

- `packages/core` — 纯 TypeScript 领域模型、格式编解码、LLM 网关、确定性规则引擎与双轨编排器（零 DOM/平台依赖）
- `packages/platform` — 平台能力抽象与 Web / Capacitor / Tauri 适配器
- `apps/app` — React 19 + Vite + Tailwind CSS v4 跨端前端应用

## 开发命令

```bash
npm install
npm run dev          # 启动前端开发服务器
npm run verify       # 一键运行 typecheck + lint + test + build
```

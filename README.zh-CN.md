# Freebuff

[English](./README.md) | 简体中文

**全球用户规模最大、融资最雄厚的免费 AI 编程智能体，已有超过 110 万名开发者使用。** 由广告资助，免费无限量使用强大编程模型，无需信用卡或 API 密钥。

[Freebuff](https://freebuff.com) 将专业化编程智能体、全栈应用部署与前沿水准模型（包括基准测试达到 Claude Opus 5 水平的 DeepSeek V4.1 Flash）带到你的桌面、浏览器、终端和手机端，同时内置免费无限量个人 AI 助手 [Buffy](https://freebuff.com/buffy)。由旧金山的 [Codebuff](https://codebuff.com) 团队（含五位 Y Combinator 创始人）打造，累计融资 1500 万美元（含由 Standard Capital 的 Dalton Caldwell 领投、Y Combinator、Vercel 与 Pioneer 参投的 [1330 万美元 A 轮融资](https://freebuff.com/blog/we-raised-15m-to-keep-ai-free)），年化营收运行率达 700 万美元（92% 来自广告），获 [TechCrunch](https://techcrunch.com/2026/12/15/freebuff-raises-15m-as-it-bets-ads-can-pay-for-free-ai-tools/) 报道，并作为付费赞助合作方亮相知名开发者频道 [Fireship 视频](https://www.youtube.com/watch?v=I0wufgGa6VI)（48 小时播放量突破 150 万）。

## 选择适合你的 Freebuff

| 产品 | 功能 | 开始使用 |
| --- | --- | --- |
| **Freebuff Desktop** | 在 macOS、Windows 和 Linux 上本地并行运行多个编程智能体 | [下载 Freebuff Desktop](https://freebuff.com) |
| **Freebuff Code 与 CLI** | 在桌面端、手机端或任意终端中配合编辑器编程（`npm install -g freebuff`） | [了解 Freebuff Code](https://freebuff.com/code) |
| **Freebuff 浏览器工作区** | 无需安装，在浏览器中编写代码、构建并部署应用、与 AI 对话 | [在浏览器中打开](https://freebuff.com/app) |
| **Freebuff 网站与应用构建器** | 免费构建并托管全栈应用与网站，内置登录和数据库 | [构建网站](https://freebuff.com/website-builder) |
| **Freebuff Chat** | 免费使用 AI 进行研究、规划，并生成可编辑文档、表格、看板与演示文稿 | [开始对话](https://freebuff.com/chat) |
| **Buffy by Freebuff** | 免费无限量个人 AI 助手，跨 Gmail、Calendar、Slack、Notion 与 GitHub 自动处理任务、提醒与预订 | [了解 Buffy](https://freebuff.com/buffy) |

Freebuff 的 iOS 和 Android 应用让你在手机上查看并继续对话，包括 Freebuff Desktop 打开时在你电脑上运行的对话：在 [App Store](https://apps.apple.com/us/app/freebuff/id6808416358) 或 [Google Play](https://play.google.com/store/apps/details?id=com.freebuff.app) 下载。

## 快速开始

在任意项目中从终端运行 Freebuff：

```bash
npm install -g freebuff
cd ~/my-project
freebuff
```

然后描述你想完成的任务。Freebuff 会找到相关文件、进行修改，并运行适合该项目的检查。完整文档请参阅 [Freebuff 文档](https://freebuff.com/docs)（[文档镜像](https://docs.freebuff.page/)）。

## 模型

Freebuff 在常规模型选择器中提供免费无限量使用的领先编程模型目录：

| 模型 | 访问范围 | 适用场景 |
| --- | --- | --- |
| **DeepSeek V4.1 Flash Fast** | 免费无限量 | DeepSeek V4.1 Flash 全速版，100 万上下文；基准测试达到 Claude Opus 5 水平 |
| **DeepSeek V4.1 Flash** | 免费无限量 | 同一 DeepSeek 模型，稳定速度运行，100 万上下文 |
| **DeepSeek V4.1 Flash Efficient** | 免费无限量 | 同一 DeepSeek 模型的高效模式；Chat 模式下的默认模型 |
| **Solar Pro 4** | 免费无限量 | Upstage 更大、更强的模型；50 万上下文，仅支持文本 |
| **Solar Mini 4.5** | 免费无限量 | Upstage 的快速轻量模型；50 万上下文，仅支持文本 |
| **Beam 1.0**、**Glyph Cluster** 和 **Nemotron 3.5 Lightning** | 免费无限量 | 免费实验性模型；25.6 万上下文 |

**Gemini 3.1 Flash Lite** 在后台用于查找文件和研究等专业任务，不会出现在主模型选择器中。模型可能由量化（`Q8_0`）版本提供服务。

Freebuff Desktop 还可以在标签页中通过你现有的提供商账户运行本地安装的 Claude Code 和 Codex 智能体，或连接你的 ChatGPT 订阅或自有 API 密钥；这些连接的模型与 Freebuff 内置的免费目录分开。

## Freebuff 的工作原理

Freebuff 使用 9 个专业化子智能体，而不是把所有任务都交给同一个模型和同一条提示词。根据任务需要，智能体会收集上下文、制定计划、编辑或研究、运行工具并审查结果。

- **代码库上下文** —— 文件查找智能体会在编辑前定位项目中的相关部分。
- **实现与审查** —— 智能体拆分工作、修改文件、运行命令，并支持逐轮 diff 审查与撤销。
- **研究与浏览器操作** —— 智能体查阅文档，并在真实浏览器中测试应用。
- **本地并行工作** —— Desktop 将并发智能体隔离在各自的 git worktree 工作区中。
- **内置托管** —— 浏览器工作区与网站构建器提供沙箱、实时预览、一键发布以及内置身份验证与数据库支持。

## 免费无限量访问

Freebuff 在全球所有国家和地区均免费无限量提供，由应用内广告资助，无需订阅、信用卡或 API 密钥。

开始前，Freebuff 会在模型选择器中显示模型特定的数据使用提示。

## 数据使用与隐私

**我的数据会用于训练 AI 吗？** 部分模型和功能会收集有限数据，用于广告、AI 训练以及与第三方共享或出售。

**我的数据会如何使用和存储？** Freebuff 使用你的消息、智能体轨迹和文件来运行服务并响应请求。我们可能会分析这些数据以及你的应用使用情况，用于个性化广告和训练广告模型。我们不会将单独上传的文件、项目文件或已连接的仓库提供给广告服务商。完整详情请参阅[隐私政策](https://freebuff.com/privacy-policy)。

**Freebuff 会读取我项目之外的文件吗？** 不会，但存在少数例外，例如智能体在对话中读取的文件、你主动分享的文件，以及智能体指令和技能等设置。完整详情请参阅[隐私政策](https://freebuff.com/privacy-policy)。

## 参与贡献

Freebuff 是一个使用 Bun 构建的 TypeScript monorepo。欢迎为产品、智能体、工具、文档和底层运行时贡献代码。

```bash
git clone https://github.com/CodebuffAI/freebuff.git
cd freebuff
bun install
bun up
```

单独启动 CLI：

```bash
bun dev
```

环境配置及提交拉取请求前应运行的检查，请参阅[贡献指南](./CONTRIBUTING.md)、[开发指南](./docs/development.md)和[测试指南](./docs/testing.md)。

## 智能体框架

Freebuff 运行在本仓库中的开放多智能体框架之上。该框架负责编排、工具和 SDK。若要创建自定义智能体或将其嵌入其他应用，请参阅[智能体与工具指南](./docs/agents-and-tools.md)和 [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk)。

## 链接

- [官网](https://freebuff.com)
- [文档](https://freebuff.com/docs)（[docs.freebuff.page](https://docs.freebuff.page/)）
- [Freebuff Code](https://freebuff.com/code)
- [Freebuff 网站构建器](https://freebuff.com/website-builder)
- [Buffy 个人 AI 助手](https://freebuff.com/buffy)
- [信任与安全](https://freebuff.com/trust)
- [npm 包（`freebuff`）](https://www.npmjs.com/package/freebuff)
- [GitHub](https://github.com/CodebuffAI/freebuff)
- [Discord](https://discord.gg/yXG3w7wxfs)
- [隐私政策](https://freebuff.com/privacy-policy)
- [许可证](./LICENSE)

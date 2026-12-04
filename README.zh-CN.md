# Freebuff

[English](./README.md) | 简体中文

**面向编程、构建和研究的五款免费 AI 产品。** 无需订阅、积分或 API 密钥。

[Freebuff](https://freebuff.com) 将专业化智能体和多种领先模型带到你的终端、桌面、浏览器和 GitHub 仓库中。内置模型由文字广告支持。

## 选择适合你的 Freebuff

| 产品                 | 功能                         | 开始使用                                                        |
| -------------------- | ---------------------------- | --------------------------------------------------------------- |
| **Freebuff Desktop** | 在本地并行运行多个智能体     | [下载 macOS、Windows 或 Linux 版](https://freebuff.com)         |
| **Freebuff CLI**     | 从终端编程                   | [安装 CLI](https://freebuff.com/cli)                            |
| **Freebuff Web**     | 构建和发布全栈应用           | [构建应用](https://freebuff.com/app-builder)                          |
| **Freebuff Cloud**   | 在任意 GitHub 仓库运行智能体 | [连接仓库](https://freebuff.com/?github=connect)                        |
| **Freebuff Chat**    | 使用 AI 进行研究和思考       | [开始对话](https://freebuff.com/chat)                           |

Freebuff 的 iOS 和 Android 应用让你在手机上查看并继续对话，包括 Freebuff Desktop 打开时在你电脑上运行的对话：[获取移动应用](https://freebuff.com/mobile)。

## 快速开始

在任意项目中从终端运行 Freebuff：

```bash
npm install -g freebuff
cd ~/my-project
freebuff
```

然后描述你想完成的任务。Freebuff 会找到相关文件、进行修改，并运行适合该项目的检查。

## 模型

Freebuff 提供经过筛选的模型目录。常规模型选择器目前包括：

| 模型                        | 访问范围       | 适用场景                                         |
| --------------------------- | -------------- | ------------------------------------------------ |
| **DeepSeek V4.1 Flash**     | 完整和受限访问 | 以稳定速度进行快速编程和工具调用，100 万上下文；持有付费套餐时受限访问下的默认模型 |
| **DeepSeek V4.1 Flash Slow** | 完整和受限访问 | 同一模型，输出速度较慢，消耗的小时更少；无付费套餐时受限访问下的默认模型，也是 Chat 模式下的默认模型 |
| **Solar Mini 4.5**            | 完整和受限访问 | Upstage 的快速轻量模型；50 万上下文，仅支持文本 |
| **Solar Pro 4**             | 完整和受限访问 | Upstage 更大、更强的模型；50 万上下文，仅支持文本 |
| **Beam 1.0**、**Glyph Cluster** 和 **Nemotron 3.5 Lightning** | 完整和受限访问 | 免费的实验性模型，不消耗你的小时额度；25.6 万上下文 |
| **DeepSeek V4.1 Flash Fast** | 完整和受限访问 | 同一 DeepSeek 模型，全速运行；完整访问下的默认模型 |
| **GPT-6 Luna**              | 完整访问；较新账户需付费套餐 | 综合能力强，原生支持图像；100 万上下文 |
| **Muse Spark 1.3**          | 付费套餐       | Meta 的智能体编码模型；100 万上下文。繁忙或不可用时改由 DeepSeek V4.1 Flash 作答，不会让你一直等 |
| **Muse Ember**              | 付费套餐       | Meta 的快速编码模型；37.5 万上下文 |
| **Claude Haiku 5.5 · 100k context** | 付费套餐 | Anthropic 的快速模型，上下文窗口为 10 万 |
| **GPT-6.1 Terra**           | 付费套餐       | OpenAI 的模型，每天两次会话；100 万上下文，支持图片 |

价格经常变化，因此本 README 不再列出：模型选择器会显示在每个模型上使用一小时消耗多少小时额度。在一小时模型上使用一小时消耗 1 小时额度，在三小时模型上使用一小时消耗 3 小时，免费的实验性模型不消耗额度。模型仍可能由量化（Q8_0）版本提供服务。

GLM 5.3 Flash、MiMo 2.6 Pro、GPT-6.1 Sol、Gemini 4 Argon 和 Gemini 3.8 Flash 已从模型目录中下线，MiMo v2.6 Flash Fast 不再列出。

常规模型选择器之外：

- **推荐好友与悬赏任务**可在每日免费额度之外赚取额外小时。
- **Gemini 3.1 Flash Lite** 用于查找文件和研究等专业任务，不会出现在主模型选择器中。

可用模型和限制取决于你的访问级别、所用产品和当前容量。Freebuff Desktop 还可以通过你现有的提供商账户运行本地安装的 Claude Code 和 Codex 智能体；这些连接的模型不属于 Freebuff 的内置模型目录。

## Freebuff 的工作原理

Freebuff 使用专业化智能体，而不是把所有任务都交给同一个模型和同一条提示词。根据任务需要，智能体会收集上下文、制定计划、编辑或研究、运行工具并审查结果。

- **代码库上下文** —— 文件查找智能体会在编辑前定位项目中的相关部分。
- **实现与审查** —— 智能体可以拆分工作、修改文件、运行命令并检查结果。
- **研究与浏览器操作** —— 智能体可以查阅文档，并在真实浏览器中测试应用。
- **本地并行工作** —— Desktop 会将并发智能体隔离在各自的工作区中。
- **托管环境** —— Web 和 Cloud 提供沙箱、预览、终端和部署工作流。

## 免费访问

Freebuff 在所有国家和地区均可使用。受支持的地区提供完整访问；其他地区以及使用 VPN 的用户获得受限访问，包括 DeepSeek V4.1 Flash、DeepSeek V4.1 Flash Slow、DeepSeek V4.1 Flash Fast、Solar Mini 4.5、Solar Pro 4 以及免费的实验性模型（Beam 1.0、Glyph Cluster 和 Nemotron 3.5 Lightning），付费套餐可解锁更多模型。所有模型均按选择器中显示的费率以小时计费：DeepSeek V4.1 Flash Slow 每小时用掉 1 小时额度，三小时模型用掉 3 小时。受限访问的免费额度为每天 5 小时（使用 VPN 或代理时为 4 小时），所有模型都会先使用当天额度；赚取的小时存入钱包，在当天额度用完后使用。（自 2026-10-15 起余额以小时显示；1 小时 = 5 Freebucks。）

内置模型由文字广告支持。开始前，Freebuff 会显示适用的会话限制以及模型特定的数据使用提示。

## 数据使用与隐私

**我的数据会用于训练 AI 吗？** 只有当模型或功能明确说明数据可能用于 AI 训练时才会。届时，Freebuff 或模型提供商可能保留提交内容，用于开发、训练、测试、评估、微调和改进 AI 模型或产品。

**我的数据会如何使用和存储？** 我们会使用提示词、消息、代码、文件和仓库数据来提供服务。我们可能会分析提示词和消息（包括粘贴的内容），通过 Freebuff 系统及代表我们行事的服务提供商来个性化广告。单独上传的文件和已连接的仓库不会提供给广告服务商。在法律要求的地区，我们提供广告选择并遵循公认的退出信号；在其他地区，此类处理可能是使用免费服务的必要条件。留存期限与完整详情请参阅隐私政策。

完整详情请参阅[隐私政策](https://freebuff.com/privacy-policy)。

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
bun start-cli
```

环境配置及提交拉取请求前应运行的检查，请参阅[贡献指南](./CONTRIBUTING.md)、[开发指南](./docs/development.md)和[测试指南](./docs/testing.md)。

## 基于 Codebuff 构建

Freebuff 基于开放的多智能体框架 [Codebuff](https://codebuff.com) 构建，其编排、工具和 SDK 均由 Codebuff 提供。若要创建自定义智能体或将其嵌入其他应用，请参阅 [Codebuff 文档](https://codebuff.com/docs)和 [`@codebuff/sdk`](https://www.npmjs.com/package/@codebuff/sdk)。

## 链接

- [官网](https://freebuff.com)
- [GitHub](https://github.com/CodebuffAI/freebuff)
- [Discord](https://discord.gg/yXG3w7wxfs)
- [隐私政策](https://freebuff.com/privacy-policy)
- [许可证](./LICENSE)

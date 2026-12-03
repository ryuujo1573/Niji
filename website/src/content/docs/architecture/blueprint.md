---
title: 企业级 Web 平台方案草稿
description: FCMS、多渲染器、级联权限与 Agent Harness 的归属域划分、技术选型基线与分阶段路线图。
---

**状态**：Draft v0.1，未评审，阻塞于 D1（Front Cell 定义）。
**范围**：FCMS、多渲染器（Astro / Next.js / Nunjucks）、i18n 与 l10n、a11y、o11y、级联权限、Agent Harness、RPC、Gateway、SSO 与 OIDC、CDN、CI/CD。
**依据**：Gemini Argon 技术选型讨论；本仓库 `AGENTS.md` scope 词表；两轴归属模型。

---

## 0. 摘要

1. 概念划分用两根正交轴：**归属域**（产品域 / 平台域 / 工程效能域）与**结构类型**（平面 / 横切关注点 / 阶段）。平面是域内相对的。
2. 平台能力由**第二消费者测试**定义，不由"FCMS 的后端功能"定义。级联权限、i18n、Agent Harness 三项必须跨域拆分。
3. Argon 的四个边界上下文保留，但补两个被遗漏的上下文：**租户与空间**、**审计**。
4. 最大风险不是选型，而是**过早平台化**。路线图以"第二个消费者出现"为触发条件，而非日历。
5. 定稿阻塞于 **D1（Front Cell 定义）**。Argon 已隐含假设其为布局组合节点，但该假设未经确认。

---

## 1. 坐标模型

### 1.1 两根正交轴

概念划分混乱的根因，是不同坐标轴的东西被塞进了同一个列表。本方案用两根正交轴给一切概念定位。

| | 轴 A：归属域 | 轴 B：结构类型 |
| --- | --- | --- |
| 回答的问题 | 谁负责、为谁服务、跟谁的节奏变更 | 长什么样、怎么切片 |
| 取值 | 产品域 / 平台域 / 工程效能域 | 平面 / 横切关注点 / 阶段 |

**平面是域内相对的，不是全局的桶。** 产品域内部有平面（领域模型层、应用服务层），平台域内部有平面（网关、RPC 运行时、身份服务），工程效能域内部也有（构建任务图、代码生成、测试基线）。因此说"Gateway 是一个平面"时必须补上域限定，否则无意义。

### 1.2 第二消费者测试

平台能力由**复用性**定义，不由"FCMS 的后端功能"定义。判定问句：

1. 能说出第二个消费者，且它**不需要知道 Front Cell 是什么**吗？说不出则属于产品域。
2. 明天砍掉 FCMS，这个模块还有意义吗？没有则属于产品域。
3. 它在生产环境运行吗？不运行则属于工程效能域。

按"FCMS 的后端"来定义平台，会得到两个后果：把 FCMS 拆成若干服务然后称之为平台的**分布式单体**；以及平台能力继承 FC 领域假设（权限只认 FC 树、i18n 只认 FC 层级）而**永久不可复用**。

### 1.3 归属域定义

| 域 | 定义 | 变更节奏 | 消费者 |
| --- | --- | --- | --- |
| 产品域 | 客户能观察到、能付费的行为 | 业务发布节奏 | 终端用户 |
| 平台域 | 被多个消费者复用、自身无客户可见行为 | 兼容性承诺节奏 | 产品域、Agent、开放 API |
| 工程效能域 | 只存在于构建期与发布期 | 内部工具节奏 | 工程师 |

---

## 2. 概念归属表

下表是全部讨论概念的落位。标"拆分"的项必须在两个域各留一半，不能整体归入任一域。

| 概念 | 归属域 | 拆分说明 |
| --- | --- | --- |
| Front Cell Management System（FC 树） | 产品域 | 无第二消费者 |
| CMS 内容 | 产品域 | 同上 |
| 多渲染器（Astro / Next.js / Nunjucks） | 平台域 | 渲染基建属平台；各产品自己的页面属产品域 |
| App Shell、UI、Theme | 平台域 | 设计令牌是平台资产 |
| State（客户端状态运行时） | 平台域 | |
| SDK | 拆分 | 开放 API SDK 属平台域；FCMS 前端 SDK 属产品域 |
| RPC | 平台域 | |
| Gateway | 平台域 | |
| CDN | 平台域 | 基础设施 |
| SSO 与 OIDC | 平台域 | 零领域假设，最纯粹的平台能力 |
| 级联权限 | 拆分 | 层级策略引擎与一致性游标属平台域；FC 树作为资源层级、角色到节点类型的绑定属产品域 |
| Tenant | 平台域 | |
| Audit | 平台域 | |
| o11y | 拆分 | 运行时观测属平台域；开发者体验与 CI 指标属工程效能域 |
| Agent Harness | 拆分 | 会话、工具注册表、模型网关、沙箱属平台域；具体工具集与提示词属各产品域 |
| Workflow（flow） | 拆分 | 通用工作流引擎属平台域；FC 审批流属产品域 |
| CI/CD | 工程效能域 | |
| DB | 平台域 | 基础设施属平台；表结构归各域 |

### 2.1 与 `AGENTS.md` scope 的对齐

现有 16 个 scope 与本模型的对应关系：

| 归属域 | 已有 scope | 空缺 |
| --- | --- | --- |
| 产品域 | `cms` `flow` `db` | 无 |
| 平台域 | `edge` `ssr` `shell` `state` `ui` `theme` `sdk` `i18n` `iam` `tenant` `audit` `db` | `rpc`、`agent` |
| 横切 / 观测 | 无 | `o11y` |
| 工程效能域 | `build` `ci` | 无 |

`rpc`、`agent`、`o11y` 三项已在概念清单里，却没有提交 scope。这不是命名疏漏，而是说明这三个平面尚未被当作一等公民。

---

## 3. 平台域平面图

| 平面 | 职责 | 对外契约 | Argon 对应组件 |
| --- | --- | --- | --- |
| 接入平面 | TLS 终止、路由、限流、认证终止、缓存 | 路由表、缓存键规范 | Envoy Gateway、CDN |
| 渲染平面 | 三引擎运行时、App Shell、设计令牌 | 组件契约、数据加载契约 | Astro、Next.js、Nunjucks、Lit、CSS Tokens |
| 身份平面 | 认证、会话、联邦 | Subject 与 claims 契约 | Keycloak、BFF |
| 策略平面 | 授权、层级继承、一致性 | 关系图 schema、一致性游标 | SpiceDB |
| 集成平面 | 服务间通信、IDL、版本 | IDL、错误模型、版本策略 | Connect RPC、Buf |
| 数据平面 | 持久化、事务、事件 | 迁移策略、Outbox 契约 | PostgreSQL ltree、Transactional Outbox |
| 智能平面 | Agent 运行时、工具执行、审批 | 工具注册表、OBO 身份 | Temporal、LangGraph、MCP |
| 观测平面 | 指标、日志、追踪 | 四元上下文透传契约 | OpenTelemetry Collector |

观测平面的成败在**上下文传播纪律**，不在选 Tempo 还是 Loki。必须先定义 `trace / tenant / locale / actor` 四元上下文如何从 CDN 一路透传到 DB 与 Agent 执行步。

---

## 4. 边界上下文

Argon 给出四个边界上下文。本方案保留其内容，补上**归属域标注**，并增加**两个被遗漏的上下文**。

| 上下文 | 归属域 | 聚合根 | 关键值对象 | 来源 |
| --- | --- | --- | --- | --- |
| Front Cell 组合 | 产品域 | PageLayoutTree | CellId、TreePath、FractionalRank、RendererTarget | Argon |
| 访问控制 | 平台域引擎 + 产品域 schema | PolicyGraph | ZanzibarTuple、ZedToken、CascadeMode、ConditionCaveat | Argon |
| 本地化 | 平台域 | TranslationCatalog | LocaleTag、ICUMessageAST、FallbackChain、TextDirection | Argon |
| Agent 编排 | 平台域运行时 + 产品域工具集 | AgentSession | TokenBudget、PromptSnapshot、GuardrailVerdict、TraceContext | Argon |
| 租户与空间 | 平台域 | TenantHierarchy | TenantId、WorkspaceId、QuotaPolicy、DataResidency | 新增 |
| 审计 | 平台域 | AuditTrail（仅追加） | AuditEventId、ActorRef、ResourceRef、PolicyDecisionRef | 新增 |

### 4.1 为什么必须补"租户与空间"

Argon 把 `Tenant → Workspace → Page → Front Cell` 当作 SpiceDB 里的一串层级字符串，但从未把它建模成上下文：没有聚合根，没有配额策略，没有数据驻留约束。多租户是整个系统里**事后最难补的东西**——它渗透到每一个表、每一个缓存键、每一份日志。它必须在 Phase 0 就有归属，即使实现只有一个 `tenantId` 字段。

### 4.2 为什么必须补"审计"

Argon 只在 Agent Harness 下提到"replayable audit logs"。但审计必须覆盖人类动作：策略变更、权限授予、发布、导出。审计是级联权限系统的**证据层**。如果它只活在 Agent 上下文里，你的审计轨迹上会留下一个洞，而洞的形状恰好就是你风险所在的位置。

---

## 5. 技术选型基线

结论列取值：**采纳**、**采纳但需拆分归属**、**修正**、**待决**。

| 组件 | Argon 选型 | 归属域 | 结论 | 主要风险 |
| --- | --- | --- | --- | --- |
| FC 树视图 | React + TanStack Virtual + React Aria Tree + 分数索引 | 产品域 | 采纳 | 万级节点叠加 treegrid 可访问性是硬点；整个选型依赖 D1 |
| 多渲染器 | Astro / Next.js / Nunjucks + Lit Web Components + CSS 令牌 | 平台域 | 待决（D7） | 成本落在 Next.js 一侧，与"越现代越省事"的直觉相反 |
| i18n 与 l10n | FormatJS ICU MessageFormat + Intl | 平台域 | 采纳 | Nunjucks 侧需自建 ICU 过滤器桥接；词条抽取管线未定义 |
| a11y | React Aria + WAI-ARIA Treegrid + axe-core | 平台域设计系统 + 工程效能域门禁 | 采纳 | 自动化工具只能覆盖部分 WCAG 问题，必须配人工验收清单 |
| o11y | OpenTelemetry Collector + Browser / Node / Go SDK | 平台域 + 工程效能域 | 采纳 | 关键在四元上下文透传契约，非选型 |
| 级联权限 | SpiceDB（Zanzibar ReBAC + ABAC caveat） | 平台域引擎 + 产品域 schema | 采纳但需拆分归属 | 与 Postgres ltree 构成同一棵树的双真相源（见 R1） |
| Agent Harness | Temporal + LangGraph + MCP | 平台域运行时 + 产品域工具集 | 分阶段采纳 | 过早引入 Temporal 的运维成本；工具可见性须按主体过滤 |
| RPC | Connect RPC + Buf Schema Registry（Protobuf v2） | 平台域 | 采纳 | 需先定错误模型与版本策略；浏览器可缓存 GET 须与 CDN 缓存键对齐 |
| API 与边缘网关 | Envoy / Envoy Gateway | 平台域 | 采纳 | 路由数据源必须是发布产物，不得回查产品域（见 R3） |
| SSO 与 OIDC | Keycloak（联邦 broker）+ BFF | 平台域 | 采纳 | Keycloak 的升级与运维成本；若企业已有 Okta / Entra，Keycloak 只做 broker |
| CDN 与 CI/CD | Turborepo + Argo CD + Surrogate-Key | 工程效能域 | 修正 | Turborepo 与现有 bun workspaces 职责重叠（D6） |

---

## 6. 关键风险

### R1 双真相源：Postgres ltree 与 SpiceDB 承载同一棵树

Argon 同时用 ltree 存结构与用 SpiceDB 存层级关系，但只把 Transactional Outbox 用于 CDN 失效，没有解决两者的一致性。节点移动后，结构已更新而权限图未更新，或反之，会直接产出越权或误拒。

处置：FCMS 在自己的事务里写结构 + 写 Outbox；独立 tuple writer 消费 Outbox 更新 SpiceDB；读路径明确分工——结构读 Postgres，权限读 SpiceDB；用 ZedToken 与 outbox lag 作为可观测 SLO。**不要**让两个存储互为写入方。

### R2 Web Components 的成本落在 Next.js 一侧

Lit 是跨三引擎互操作最强的选择，尤其对 Nunjucks。但在 Next.js 中它意味着 RSC 边界被迫外移为客户端组件，SSR 需要额外方案。成本集中在最现代的运行时上。

处置：见 D7。备选是"设计令牌 + 每框架 headless 行为适配"，Web Components 只用于遗留 Nunjucks 表面。

### R3 网关路由需要知道 FC manifest

Strangler Fig 按路径或 Cell 元数据路由，意味着边缘必须知道 Front Cell 结构。若边缘回查 FCMS，平台域就依赖了产品域。

处置：FCMS 把路由清单作为**发布产物**输出到配置中心或 CDN，边缘只读发布产物，不持有查询路径。

### R4 Argon 隐含回答了 D1

Argon 的 `PageLayoutTree`、`CellSlot`、`RendererTarget` 意味着它把 Front Cell 判定为**页面布局组合树的节点**，即渲染器选择是领域数据。这与我方"Front Cell 定义未决"直接冲突——它是 Argon 的隐含假设，不是已确认结论。

若该假设成立，影响是深远的：渲染器成为领域概念，Strangler Fig 路由由领域数据驱动，FC 树同时是权限层级与渲染分发层级。**D1 未确认前，第五章的 FC 树选型与第四章的聚合根均不可定稿。**

### R5 组合爆炸：3 渲染器 × N locale × M 主题

若不做控制，集成测试矩阵会指数膨胀。

处置：构建一次、多环境晋级；把 a11y、i18n 完整性、RPC 破坏性变更作为硬门禁；渲染器与 locale 的组合按**真实流量分布**抽样，不做全笛卡尔积。

### R6 过早平台化

Argon 的栈要 SpiceDB、Temporal、Envoy、Keycloak 与三套渲染器全部就位才有价值，这是一份两年期的平台工程，而非产品。当前唯一真实消费者是 FCMS。

处置：第七章的分阶段路线图。先让 FCMS 在模块化单体内端到端跑通，等第二个消费者出现，再沿已验证的接缝抽取平台服务。接口边界在只有一个消费者时几乎必然划错。

### R7 审计空洞

见 4.2。

---

## 7. 分阶段路线图

| 阶段 | 目标 | 关键交付 | 退出标准 |
| --- | --- | --- | --- |
| Phase 0 地基 | 把不确定变成确定 | 确认 D1 至 D4；bun workspaces 与任务图定型；Buf 契约骨架；OTel 四元上下文契约；CI 骨架 | 一条端到端最小链路可跑通（浏览器到渲染器到 RPC 到 Postgres），且 trace 可查 |
| Phase 1 产品可用 | FCMS 真实可用 | FC 树编辑（虚拟化、a11y、撤销重做）；i18n 抽取与编译管线；OIDC 登录与 BFF 会话；权限先做应用层 RBAC | 万级节点可交互；a11y 与 i18n 门禁上线；两语言真实可用 |
| Phase 2 平台抽取 | 第二消费者出现时 | SpiceDB 引入与 Outbox 同步、ZedToken 传播；网关路由与缓存键；CDN 与失效；权限执行点铺至 RPC 与 DB 行级 | 权限变更端到端生效时延有 SLO；缓存命中率达标 |
| Phase 3 多渲染器与 Agent | 收编遗留与智能 | Nunjucks 适配层；Agent Harness（OBO、HITL、审计）；Temporal 引入 | 遗留页面不发版即可获得新组件；Agent 每个动作可在审计中回溯到主体与策略决策 |

Phase 2 的触发条件是**第二个消费者**，不是日历日期。若届时仍无第二消费者，权限引擎应继续停留在应用层实现。

---

## 8. 工程效能域

| 门禁 | 工具 | 阻塞级别 |
| --- | --- | --- |
| 类型检查 | tsc / astro check | 阻塞 |
| RPC 破坏性变更 | buf breaking | 阻塞 |
| a11y | axe-core | 阻塞 |
| i18n 完整性 | 词条抽取与缺失检查 | 阻塞 |
| 视觉回归 | 快照比对 | 警告 |
| 供应链 | SBOM 与 provenance | 阻塞 |

发布采用制品不可变加环境晋级，GitOps 驱动渐进式 canary，回滚必须是一等操作。`AGENTS.md` 的 scope 需补 `rpc`、`agent`、`o11y`。

---

## 9. 待决问题

| ID | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| D1 | Front Cell 究竟是什么实体：布局组合节点、组织单元，还是基础设施单元格 | 阻塞第四章与第五章定稿 | 立即确认。Argon 假设为布局组合节点 |
| D2 | `i10n` 是否为 `l10n` 笔误 | i18n 上下文边界 | 确认术语 |
| D3 | Gateway 是 BFF 还是开放 API 网关 | 团队归属与策略分层 | 二者职责不同，需明确 |
| D4 | Agent Harness 的消费者是终端用户还是内部研发 | 归属 Phase 3 与否 | 确认 |
| D5 | `o11y` 与 `audit` 是否独立 scope | 提交规范 | `audit` 已有，建议补 `o11y` |
| D6 | Turborepo 还是 bun workspaces | 构建体系 | 可共存：bun 管包，Turborepo 管任务图与缓存 |
| D7 | Web Components 策略 | 跨渲染器成本分布 | 见 R2，建议 Web Components 仅覆盖遗留表面 |
| D8 | 首个渲染器选谁 | Phase 1 工作量 | 仓库已起 Astro，事实已回答大半 |

---

## 10. 现状与偏差

草稿评审时发现的仓库级事实，需要一并处理：

1. `website/package.json` 的 name 为 `website`，未按 `AGENTS.md` 的 `@zako.tv` 约定作用域。
2. 仓库已使用 bun workspaces 与 `bun.lock`，而 Argon 建议 Turborepo，需要按 D6 收敛。
3. `website` 已装配 Astro、Starlight、Tailwind 4 与 daisyUI，说明渲染平面事实上已由 Astro 先行。
4. `docs/agents/astro.md` 要求改动 Astro 应用前先读，本次已遵守。

---

## 附录 A：领域不变量

以下不变量与 D1 无关，可作为领域层测试的基线：

- 树无环：节点不可移动到自身子树。
- 路径与父指针一致：物化路径必须与父指针互为推导。
- 同级排序唯一：分数索引在同级内唯一且稳定。
- 权限级联的显式拒绝优先于继承允许（该优先级需显式确认，不能靠约定）。
- 有效权限绑定到树的结构版本，结构变更必须使对应缓存失效。

## 附录 B：与 Argon 建议的差异清单

| # | 差异 | 理由 |
| --- | --- | --- |
| 1 | 全部选型补上归属域标注 | Argon 按技术栈平铺，未区分产品域与平台域 |
| 2 | 增加"租户与空间"上下文 | 多租户事后最难补 |
| 3 | 增加"审计"上下文 | 审计是权限系统的证据层，不能只覆盖 Agent |
| 4 | 增加分阶段路线图 | Argon 为一次性全栈平台，是最大的战略风险 |
| 5 | 指出双真相源一致性问题 | Argon 未处理 ltree 与 SpiceDB 的同步 |
| 6 | 质疑 Web Components 的成本分布 | 成本落在 Next.js 一侧 |
| 7 | 指出网关对 FC manifest 的耦合 | 平台域不得回查产品域 |
| 8 | 指出 Front Cell 定义被隐含假定 | D1 仍是未决问题 |
| 9 | 指出 Turborepo 与 bun workspaces 冲突 | 现状与建议不一致 |
| 10 | 指出 `rpc`、`agent`、`o11y` 三个 scope 空缺 | 概念在清单里，提交规范里没有 |

## 附录 C：暂缓项

领域模型的类定义与 `.proto` schema、SpiceDB `.zed` schema、多渲染器路由规则，均在 D1 确认后再定稿。在 Front Cell 语义未确定前编写这些资产，返工成本高于等待成本。

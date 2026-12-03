---
title: FCMS 策略信息点（PIP）定义
description: FCMS 向 IAM 提供的策略信息点契约：双层级归属模型、属性字段清单、动作注册表、审批等级与 ABAC 策略基线。
---

**状态**：Draft v0.1，未评审。
**依赖**：以 **D1 已确认为「FC 是组织单元」**（`tenant` / `uid` / `name` / `type` / `parent`）为前提。该结论与 `blueprint.md` 的 D1、§4.1、R4 冲突，见文末第 10 节。

---

## 1. 定位：PIP 只提供事实，不做判定

| 角色 | 承担方 | 职责 |
| --- | --- | --- |
| PDP 策略决策点 | IAM | 唯一权威判定 |
| PEP 策略执行点 | FCMS | 拦截、取决策、执行 |
| PIP 策略信息点 | FCMS（本文范围） | 提供属性事实 |
| PAP 策略管理点 | IAM | 策略编写与发布 |

**FCMS 内不得出现决策逻辑。** 一旦 FCMS 自己判断"这个角色算不算管理员"，系统就有了两个决策源，撤权不再可靠。

PIP 的四条硬性性质：

1. 返回事实，不返回决策。
2. 关键属性缺失时 **fail closed**，不得使用宽松默认值。
3. 每个响应携带 epoch，供决策缓存失效。
4. 决策可解释：能回答"哪些属性导致了这次判定"。

---

## 2. 双层级归属模型（分层管理的核心）

`blueprint.md` 与需求描述都把 LOB、BU、Product 当作一条梯子，但 QA 被明确描述为**水平**职能。这暴露了一个关键事实：**系统里存在两种形状完全不同的授权**，只做树形级联覆盖不了。

### 2.1 纵向层级

LOB、BU、Product 是 **FC 树上的 `type` 取值**，不是独立实体。这正好用上 `type` 字段（产品域定义取值，平台作为注册项消费）：

```
tenant
  └─ lob          业务线
      └─ bu       业务单元
          └─ product
              └─ team | service   （可选，按需扩展）
```

纵向授权绑定**子树根**，沿 `parent` 向下级联。

### 2.2 横向职能

质量保证（QA）、数据分析、产品经理跨产品工作，**不拥有**它们。其授权绑定**谓词**，不绑定树位置，因此不级联。

```
qa 的 scope：resource.type == "product" && resource.assuranceLevel >= 2
```

### 2.3 两种授权的对比

| 维度 | 纵向授权 | 横向授权 |
| --- | --- | --- |
| 绑定对象 | 子树根 uid（`scopeRef`） | 资源谓词（`scopePredicate`） |
| 生效范围 | 子树全量，含未来新增节点 | 当前及未来匹配谓词的全部资源 |
| 是否级联 | 是 | 否（本就跨子树） |
| 典型角色 | LOB Owner、BU Owner、Product Owner | QA、Analyst、Reporter |
| 失效触发 | 树结构变更（移动子树） | 资源属性变更（如 assuranceLevel 调整） |

**这张表是"分层管理"的完整答案**：纵向靠树级联，横向靠谓词匹配，有效权限是两者的并集减去显式拒绝。

---

## 3. 角色目录与能力矩阵

### 3.1 角色

| 类别 | 角色 | 形状 | 说明 |
| --- | --- | --- | --- |
| 纵向 | `lob_owner` | 子树 | 业务线负责人 |
| 纵向 | `bu_owner` | 子树 | 业务单元负责人 |
| 纵向 | `product_owner` | 子树 | 产品负责人 |
| 横向 | `qa` | 谓词 | 质量保证，跨产品把关 |
| 横向 | `analyst` | 谓词 | 数据分析、产品经理 |
| 横向 | `reporter` | 谓词 | 产品使用者、客服侧，可提 issue、查状态 |
| 平台 | `platform_admin` | 租户级 | 平台运维，不参与业务审批 |
| 平台 | `auditor` | 租户级只读 | 仅可读证据投影 |

### 3.2 能力矩阵

行是动作类，列是角色。`A` 允许，`C` 条件允许（见第 7 节策略），`-` 不允许。

| 动作类 | lob_owner | bu_owner | product_owner | qa | analyst | reporter |
| --- | --- | --- | --- | --- | --- | --- |
| `fc.node.read` | A | A | A | C | C | C |
| `fc.node.create` | A | A | C | - | - | - |
| `fc.node.update` | A | A | C | - | - | - |
| `fc.node.move` | C | C | C | - | - | - |
| `fc.node.archive` | A | A | C | - | - | - |
| `fc.node.delete` | C | C | - | - | - | - |
| `fc.ownership.grant` | C | C | - | - | - | - |
| `release.read` | A | A | A | C | C | C |
| `release.build` | - | A | A | - | - | - |
| `release.publish` | - | C | C | **-** | - | - |
| `release.transition` | - | C | C | **-** | - | - |
| `release.rollback` | - | C | C | - | - | - |
| `release.freeze.declare` | C | C | - | - | - | - |
| `approval.approve` | C | C | C | C | - | - |
| `issue.create` | A | A | A | A | A | A |
| `issue.update` | A | A | A | A | C | C |
| `report.read` | A | A | A | C | C | C |

两处刻意的拒绝值得单独说明：

- **QA 不得执行发布**。QA 是审批闸门，不能同时是执行者，否则分离职责失效。
- **Product Owner 不得删除节点**。删除是不可逆动作，超出产品级权限。

---

## 4. 属性字段清单

命名空间：`subject.*`、`grant.*`、`resource.*`、`action.*`、`env.*`。

### 4.1 `subject.*` — 主体

来源为 OIDC 声明与 IAM 授权存储。

| 字段 | 类型 | 来源 | 说明 |
| --- | --- | --- | --- |
| `subject.id` | string | OIDC `sub` | 稳定标识，禁止用邮箱 |
| `subject.kind` | enum | OIDC 声明 | `human` / `service` / `agent` |
| `subject.tenant` | tenant id | OIDC 声明 | 硬分区，不可跨 |
| `subject.status` | enum | 目录同步 | `active` / `suspended` / `offboarded` |
| `subject.authnLevel` | int | OIDC `acr` / `amr` | 1 口令，2 MFA，3 抗钓鱼 |
| `subject.sessionId` | string | BFF 会话 | 用于会话级吊销 |
| `subject.actingAs` | subject ref | 委托令牌 | Agent 与代操作场景 |
| `subject.verticalGrants` | grant[] | IAM | 子树型授权 |
| `subject.horizontalGrants` | grant[] | IAM | 谓词型授权 |

`subject.status == offboarded` 必须 fail closed：任何角色、任何动作一律拒绝，不依赖授权清理是否及时。

### 4.2 `grant.*` — 授权记录

这是 PIP 最核心的一张表，横向/纵向两种形状由 `scopeKind` 区分。

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `grant.id` | string | |
| `grant.subjectId` | subject ref | |
| `grant.tenant` | tenant id | 硬作用域 |
| `grant.role` | enum | 见第 3.1 节 |
| `grant.scopeKind` | enum | `subtree` / `resourceSet` / `predicate` |
| `grant.scopeRef` | uid | `subtree` 时使用 |
| `grant.scopeSet` | uid[] | `resourceSet` 时使用 |
| `grant.scopePredicate` | expression | `predicate` 时使用 |
| `grant.capabilities` | action pattern[] | 该角色对应的动作模式 |
| `grant.validFrom` / `grant.validUntil` | timestamp | 临时授权、代理审批 |
| `grant.delegatedBy` | subject ref | 责任链，审计必需 |
| `grant.status` | enum | `active` / `revoked` |

### 4.3 `resource.*` — 资源（`fc.node`）

| 字段 | 类型 | 层级 | 说明 |
| --- | --- | --- | --- |
| `resource.id` | uid | 全层 | 稳定标识 |
| `resource.tenant` | tenant id | 全层 | 硬分区 |
| `resource.type` | enum | 全层 | `lob` / `bu` / `product` / `team` |
| `resource.parent` | uid | 全层 | 父节点 |
| `resource.ancestorChain` | uid[] | 计算 | 祖先链，由 PIP 计算 |
| `resource.ancestorTypes` | string[] | 计算 | 逐层类型，支持"是否在某 LOB 下" |
| `resource.depth` | int | 计算 | |
| `resource.assuranceLevel` | int 0..3 | LOB 起可继承 | **即 audit-level**，见第 6 节 |
| `resource.lifecycle` | enum | 全层 | `draft` / `active` / `deprecated` / `archived` |
| `resource.visibility` | enum | 全层 | `private` / `internal` / `public` |
| `resource.ownerSubjectIds` | map<level, subject ref> | 全层 | 各层负责人 |
| `resource.lobId` / `buId` / `productId` | uid | 计算 | 便于策略书写 |
| `resource.region` | string | LOB 起 | 数据驻留 |
| `resource.criticality` | enum | Product | 业务关键度 |
| `resource.tags` | string[] | 全层 | |

**术语说明**：需求中的 "Audit-level" 在此命名为 `assuranceLevel`（变更管控等级）。原因是 `audit` 在本仓库 scope 词表中特指**证据投影**，而 audit-level 描述的是**变更需要多严的管控**。两者同词不同义，混用会在后续实现中制造歧义。

### 4.4 `resource.*` — 发布与变更

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `resource.id` | uid | |
| `resource.productId` | uid | 指向 `fc.node` |
| `resource.targetEnv` | enum | `dev` / `staging` / `preprod` / `prod` |
| `resource.version` | string | |
| `resource.artifactDigest` | string | 制品不可变与溯源 |
| `resource.state` | enum | `building` / `built` / `pending_approval` / `deploying` / `deployed` / `rolled_back` / `failed` |
| `resource.riskClass` | enum | |
| `resource.requiresApprovalCount` | int | 由 `assuranceLevel` 推导 |
| `resource.approvals` | approval[] | 每项含 `approverSubjectId` / `role` / `at` / `decision` |
| `resource.requestedBy` | subject ref | 用于自审禁止 |
| `resource.rollbackTarget` | ref | |

### 4.5 `action.*` — 动作

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `action.id` | string | 命名空间化，见第 5 节 |
| `action.resourceType` | string | |
| `action.riskClass` | enum | `low` / `medium` / `high` / `critical` |
| `action.reversible` | bool | |
| `action.multiOperand` | bool | `move` 这类需两个资源上均有权限 |
| `action.requiresApproval` | bool | |
| `action.separationOfDuties` | bool | 触发请求者与审批者分离检查 |
| `action.evidenceClass` | enum | 是否必须产生证据投影事件 |

### 4.6 `env.*` — 环境

| 字段 | 说明 |
| --- | --- |
| `env.now` | 判定时刻，用于 `validFrom` / `validUntil` 与变更窗口 |
| `env.changeWindowActive` | 是否处于允许变更的时间窗 |
| `env.freezeActive` | 是否处于冻结期 |
| `env.breakGlass` | 紧急通道是否开启 |
| `env.requestId` / `env.traceId` | 贯穿四元上下文 |
| `env.sourceNetworkClass` | 网络来源分级 |
| `env.locale` | 用于本地化的拒绝原因 |
| `env.treeEpoch` | 树结构版本，缓存失效键 |

---

## 5. 动作注册表

### 5.1 组织单元 `fc.node`

| 动作 | 风险 | 可逆 | 审批 | 备注 |
| --- | --- | --- | --- | --- |
| `fc.node.read` | low | - | 否 | |
| `fc.node.list` | low | - | 否 | 走 Filter，非循环判定 |
| `fc.node.create` | medium | 是 | 否 | |
| `fc.node.update` | medium | 是 | 否 | |
| `fc.node.move` | **high** | 是 | `assuranceLevel >= 2` 时必需 | **多操作数**：源与目标 |
| `fc.node.archive` | medium | 是 | 否 | 软删除 |
| `fc.node.delete` | **critical** | 否 | 必需，双人 | 低频 |
| `fc.ownership.grant` | high | 是 | `role >= bu_owner` 时必需 | 授权本身受管控 |
| `fc.ownership.revoke` | high | 是 | 必需 | |
| `fc.ownership.read` | low | - | 否 | |

### 5.2 发布与变更

| 动作 | 风险 | 可逆 | 审批 | 备注 |
| --- | --- | --- | --- | --- |
| `release.read` | low | - | 否 | |
| `release.build` | low | - | 否 | |
| `release.publish` | 按环境 | - | prod 必需 | 部署到环境 |
| `release.transition` | **high** | 是 | prod 必需 | 环境晋级 |
| `release.rollback` | medium | - | **否** | 见第 7.9 节，刻意豁免 |
| `release.freeze.declare` | high | 是 | 必需 | |
| `release.window.override` | **critical** | 否 | 双人 + 紧急通道 | |

### 5.3 审批

| 动作 | 说明 |
| --- | --- |
| `approval.request` | 发起 |
| `approval.approve` | 人工 checkpoint，**不得自审** |
| `approval.reject` | |
| `approval.delegate` | 转授权，必须带 `validUntil` |
| `approval.bypass` | 紧急绕过，双人 + 事后追认义务 |

### 5.4 问题与报表

| 动作 | 说明 |
| --- | --- |
| `issue.create` / `issue.read` / `issue.update` / `issue.close` | 工单 |
| `report.read` | 状态与报表查询 |

---

## 6. 审批等级（`assuranceLevel`）

审批要求由资源的 `assuranceLevel` 推导，而不是由动作硬编码。这样新增产品无需改策略。

| 等级 | 名称 | 必需审批数 | 必需角色 | 变更窗口 | 双人控制 |
| --- | --- | --- | --- | --- | --- |
| 0 | 实验 | 0 | - | 任意 | 否 |
| 1 | 内部 | 1 | product_owner | 工作日 | 否 |
| 2 | 受控 | 2 | product_owner + qa | 变更窗口内 | 是 |
| 3 | 关键 | 2 | bu_owner + qa | 变更窗口内且非冻结期 | 是 |

`assuranceLevel` 在 LOB 层设定，可被下层收紧但**不可放宽**——这是继承方向上的不变量，必须显式实现。

---

## 7. ABAC 策略基线

### 7.1 策略形式

```
rule <id>
  effect:     allow | deny
  subject:    <subject.* 谓词>
  action:     <action id 模式>
  resource:   <resource.* 谓词>
  condition:  <env.* 与跨命名空间谓词>
  obligation: [证据事件 | 分级审批 | 二次认证 | 事后追认 | 告警]
```

显式拒绝优先于继承允许。该优先级必须显式配置，不能靠约定。

### 7.2 纵向级联（LOB / BU / Product Owner）

```
rule P-01 vertical-cascade
  effect:    allow
  subject:   subject.verticalGrants contains g where
               g.role in [lob_owner, bu_owner, product_owner]
               and g.status == active
               and env.now in [g.validFrom, g.validUntil]
  action:    fc.node.read | fc.node.update | fc.node.create
  resource:  resource.tenant == subject.tenant
               and resource.ancestorChain contains g.scopeRef
```

`ancestorChain contains g.scopeRef` 就是级联本身。`scopeRef` 为某个 product 时，仅该 product 及其后代。

### 7.3 层级深度限制

级联会天然让 bu_owner 匹配到 LOB 节点（因为 LOB 在其祖先链上），必须显式收紧：

```
rule P-02 level-ceiling
  effect:    deny
  action:    fc.node.update | fc.node.archive
  resource:  resource.type == "lob"
  condition: subject.verticalGrants has no active grant with role == lob_owner
```

### 7.4 节点移动（多操作数）

```
rule P-03 move
  effect:    allow
  action:    fc.node.move
  resource:  source.ancestorChain contains g.scopeRef
               and target.ancestorChain contains g.scopeRef
  condition: target not in subtree(source)
  obligation: [证据事件, resource.assuranceLevel >= 2 ? 分级审批 : 无]
```

移动子树会同时改变整棵子树的生效权限，是权限系统里最危险的操作，因此要求源与目标上**同时**有权。

### 7.5 生产发布（按等级缩放）

```
rule P-04 prod-transition
  effect:    allow
  action:    release.transition | release.publish
  resource:  resource.targetEnv == "prod"
               and resource.productId in subject.verticalGrantScopes
  condition: resource.requiresApprovalCount >= requiredBy(resource.assuranceLevel)
               and all(resource.approvals.decision == approved)
               and resource.approvals has no entry by subject.id
               and (resource.assuranceLevel >= 2 implies
                      resource.approvals has entry with role == "qa")
               and env.changeWindowActive
               and not env.freezeActive
  obligation: 证据事件
```

### 7.6 横向 QA 闸门

```
rule P-05 qa-gate
  effect:    allow
  action:    approval.approve
  subject:   subject.horizontalGrants contains g where g.role == qa
  resource:  g.scopePredicate(resource) == true
  condition: resource.assuranceLevel >= 2
               and resource.approvals has no entry by subject.id
  obligation: 证据事件
```

配套的分离职责拒绝：

```
rule P-06 qa-cannot-execute
  effect:    deny
  action:    release.publish | release.transition | release.build
  condition: subject has no active vertical grant
```

QA 是闸门，不能同时是执行者。

### 7.7 Reporter 与 Analyst

```
rule P-07 reporter-read-and-file
  effect:    allow
  action:    issue.create | issue.read | fc.node.read | report.read
  subject:   subject.horizontalGrants contains g where
               g.role in [reporter, analyst]
  resource:  g.scopePredicate(resource) == true
  condition: resource.lifecycle != "draft"
               and resource.visibility != "private"
```

```
rule P-08 reporter-no-mutation
  effect:    deny
  action:    fc.node.create | fc.node.update | fc.node.move | fc.node.archive
             | fc.node.delete | release.* | approval.* | fc.ownership.*
  condition: subject has no active vertical grant and no qa grant
```

Reporter 是"广读 + 单一写入（提 issue）"的低权角色，`visibility == private` 与 `lifecycle == draft` 的产品对其不可见。

### 7.8 全局禁止自审

```
rule P-09 no-self-approval
  effect:    deny
  action:    approval.approve
  condition: resource.requestedBy == subject.id
               or resource.approvals has entry with approverSubjectId == subject.id
```

这是 ABAC 相对 RBAC 的第一个不可替代之处：RBAC 无法表达"审批人不得是请求人"。

### 7.9 回滚豁免审批

```
rule P-10 rollback-fast-path
  effect:    allow
  action:    release.rollback
  resource:  resource.productId in subject.verticalGrantScopes
  condition: true
  obligation: [证据事件, 通知]
```

刻意豁免：把回滚挂在审批上会拉长 MTTR，与可用性目标直接冲突。回滚不是风险动作，**不回滚**才是。

### 7.10 冻结期与紧急通道

```
rule P-11 freeze
  effect:    deny
  action:    release.publish | release.transition
  condition: env.freezeActive and not env.breakGlass
```

```
rule P-12 break-glass
  effect:    allow
  action:    release.window.override | approval.bypass
  condition: env.breakGlass
  obligation: [双人审批, 24 小时内事后追认, 证据事件, 告警]
```

紧急通道必须"可用但昂贵"：允许开通，但留下强制追认义务与告警。

---

## 8. PIP 接口

### 8.1 属性查询

```
getAttributes({
  subject:   { id, tenant },
  resource:  { type, id },
  action:    { id },
  env:       { requestId, traceId, now, ... },
  namespaces: [subject, grant, resource, action, env]
}) -> {
  subject: {...}, resource: {...}, action: {...}, env: {...},
  meta: {
    treeEpoch, grantEpoch,
    resolvedAt, cacheTtl,
    missing: []          // 缺失字段清单，供 fail-closed 判定
  }
}
```

### 8.2 作用域解析（谓词下推）

树形视图不能逐节点判定，PIP 必须支持集合形态：

```
resolveScope({
  subject, action, resourceType, scope
}) -> ScopeDescriptor
```

返回形如 `subtree_root IN (a, b) AND NOT (subtree_root IN (c))` 的谓词，由数据层编译进查询。这样一次查询解决整棵树，并与游标分页、懒加载兼容。

### 8.3 属性来源分级

| 级别 | 属性 | 延迟 | 失败语义 |
| --- | --- | --- | --- |
| 权威 | 授权记录、租户 | 低 | fail closed |
| 缓存 | 树结构、祖先链 | 低 | 用 epoch 校验，过期即拒 |
| 计算 | `ancestorChain`、`depth`、`ancestorTypes`、审批计数 | 低 | fail closed |
| 外部 | 目录属性、保障等级登记 | 中 | 缓存 + 降级策略 |
| 环境 | 时间、冻结期、变更窗口 | 低 | 冻结期状态不可用时按冻结处理 |

---

## 9. 与关系图引擎的分工

`blueprint.md` 第 5 节选定 SpiceDB（ReBAC + caveat）。ABAC 与关系图不是二选一，边界如下：

| 事实类型 | 存放位置 | 理由 |
| --- | --- | --- |
| 谁在哪个子树里 | 关系图 | 关系形状，天然支持子树与祖先查询 |
| 谁拥有哪个具体资源 | 关系图 | 同上 |
| 在什么条件下允许 | ABAC 策略层 | 含审批计数、变更窗口、冻结期等计算属性 |
| 横向谓词授权（QA 范围） | ABAC 策略层 | **不是关系形状**，塞进关系图会退化 |
| 请求者与审批者分离 | ABAC 策略层 | 需跨两个对象比较，关系图表达力不足 |

**不要把审批计数、时间窗口这类计算属性塞进 SpiceDB caveat。** caveat 适合表达资源自身的静态属性条件，不适合表达跨对象聚合与时间语义。强行塞入会让策略既难测又难解释。

---

## 10. 需要同步的既有冲突

本文档依赖 **D1 = FC 是组织单元**，而 `blueprint.md` 的以下位置仍基于相反假设，必须一并修订：

| 位置 | 现有内容 | 需要的修订 |
| --- | --- | --- |
| §9 D1 | 列为待决，选项含"布局组合节点" | 已由 FC 元信息确认为组织单元 |
| §4 边界上下文 | 聚合根 `PageLayoutTree`，值对象 `CellId` / `TreePath` / `RendererTarget` | 组织单元树应为独立上下文；布局组合若仍存在，须与之分离 |
| §4.1 | 以布局节点为前提展开 | 同上 |
| R4 | 断言 Argon 隐含判定 FC 为布局节点，且"D1 未确认前不可定稿" | D1 已确认，R4 的前提失效，需重评其影响 |
| 附录 C | 暂停领域模型直至 D1 确认 | D1 已确认，可解除暂停 |

**未解决的分歧**：FC 同时是权限层级与（可能的）渲染分发层级这一点，在 FC = 组织单元的前提下不再自动成立。若 Argon 的布局组合需求真实存在，它需要成为**独立的领域概念**，而不是复用 FC 树。这一点尚未确认，建议列为新的待决项。

---

## 11. 审阅要点

以下三项无法从架构推导，需要业务侧拍板：

1. **`assuranceLevel` 的继承方向**：当前定义为"可收紧不可放宽"。是否需要允许 LOB 显式放宽到下层？
2. **`fc.node.move` 的审批门槛**：当前规定 `assuranceLevel >= 2` 时必需。是否应一律必需？
3. **Reporter 对 `lifecycle == draft` 的可见性**：当前完全不可见。产品经理在立项期是否需要可见？

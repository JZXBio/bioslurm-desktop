# BioSlurm 单连接 Run Orchestrator 架构设计

## 1. 目标

把当前“每个运行 / 每个 Slurm 样本启动一个 controller.cjs”的模式，改为：

```text
一个 SSH 连接
  = 一个 agent.js（保持原样，不改）
  + 一个独立 Run Orchestrator 进程
  = 该连接上的所有运行统一调度
```

Slurm 仍然是“每个 sample 一个 sbatch”，但 **sbatch 内不再启动 Controller**，只启动一个轻量 Sample Worker：

```text
Orchestrator 统一维护所有 run 的 DAG
可运行的任务
  → direct executor 直接 spawn
  → slurm executor 通过常驻 Sample Worker 执行
```

Sample Worker 不是调度器：

- 不决定任务依赖；
- 不扫描 pending；
- 不做分支判断；
- 只接收 Orchestrator 下发的具体任务并执行。

> 约束：不修改 `resources/node/agent.js`，不影响 SSH、SFTP、终端、文件管理等基础功能。
> Orchestrator 是独立 Node 进程，通过文件控制协议与 Electron 通信。


## 2. 非目标

- 不改变现有前端运行页面的交互结构。
- 不改变“运行计划”在创建运行时的语义。
- 不引入新的外部数据库服务。
- 不一次性重写流程编辑器。

## 3. 现有问题

1. 直接运行：每个 run 一个 `controller.cjs`。
2. Slurm：每个 sample 一个 `controller.cjs`。
3. 多个运行/样本之间没有全局状态，参考节点无法跨 sample。
4. Slurm 样本状态分散在多个 `state.json` 中。
5. 重试、取消、失败恢复逻辑在多处重复。
6. 网络/进程异常时 Controller 与 DB 状态容易出现分裂。
7. 每个 Controller 都要部署、启动、心跳、清理 lock，开销大。

## 4. 总体架构

```text
┌──────────────────────────────────────────────┐
│ Electron main                                │
│  RunManager                                  │
│  - run IPC                                   │
│  - SQLite 镜像                               │
│  - 写命令文件 / 轮询状态                     │
└───────────────┬──────────────────────────────┘
                │ 现有 agent.js 文件/命令能力
┌───────────────▼──────────────────────────────┐
│ 远程 agent.js（保持不变，一个连接一个）      │
└───────────────┬──────────────────────────────┘
                │ 文件系统控制目录
┌───────────────▼──────────────────────────────┐
│ 独立 Run Orchestrator 进程                   │
│  - RunRegistry                               │
│  - RunScheduler                              │
│  - TaskGraph                                 │
│  - DirectExecutor                            │
│  - SlurmExecutor                             │
│  - StateStore / EventJournal                 │
└───────────────┬──────────────────────────────┘
                │
     ┌──────────┴──────────┐
     │                     │
 Direct processes      sbatch jobs
```

Orchestrator 是独立 Node 进程，不修改 agent.js，不依赖 agent 协议扩展。

## 5. 职责边界

### Electron

- 运行创建前的校验、计划和快照生成。
- 创建 SQLite session/sample/task 镜像。
- 启动/连接 Orchestrator。
- 通过控制目录发送命令。
- 轮询状态文件并更新 SQLite。
- UI 展示。
- 不直接写远程 `state.json` / `control.json`。

### Agent

- 只负责 SSH 连接级执行与文件服务。
- **代码和职责完全不变**。
- Orchestrator 通过普通命令/文件操作启动和访问，不经过 agent 协议扩展。

### Orchestrator

- 所有 run 的注册、恢复、调度。
- 全局任务依赖和参考节点。
- 直接进程执行 / Slurm 作业提交。
- 取消、重试、清理。
- 状态持久化。
- 文件控制命令处理。

### Executor

- Direct：spawn 任务命令、进程组、PID、日志。
- Slurm：生成任务 sbatch、提交、轮询、取消。

## 6. 进程与生命周期

### 6.1 Agent 不变

- 继续每个 SSH 连接一个 agent.js。
- 不增加、不修改任何 agent 方法。
- Orchestrator 启动只通过普通 SSH 命令完成。

### 6.2 Orchestrator 独立进程

- 独立入口：`resources/run-controller/orchestrator.cjs`。
- 通过 `setsid nohup node orchestrator.cjs --instance <key>` 启动。
- 使用 `~/.bioslurm/orchestrator/<instance>/orchestrator.lock`：
  - 记录 PID、版本、启动时间、心跳。
  - 同一服务器/用户只允许一个实例。
  - 旧锁 PID 不存在时接管。
- Electron 连接后：
  1. 读取 orchestrator 状态；
  2. 存在且版本一致 → attach；
  3. 不存在或版本过旧 → 启动新实例并等待就绪。
- 应用关闭后 Orchestrator 默认继续运行，保证 Slurm 作业和后续调度不中断。
- 用户主动断开 SSH 时，可选择停止或保留；默认保留，状态落盘。

### 6.3 控制目录

```text
~/.bioslurm/orchestrator/<instance>/
├── orchestrator.lock
├── registry.json
├── commands/
│   ├── <requestId>.json          # Electron 写入
│   └── ...
├── responses/
│   └── <requestId>.json          # Orchestrator 写入
└── runs/
    └── <runId>/
        ├── run.json
        ├── state.json
        └── events.ndjson
```

协议要求：

- Electron 只写 `commands/`，Orchestrator 只写 `responses/` 和 `runs/`。
- 所有写文件使用临时文件 + rename。
- `requestId` 全局唯一，Orchestrator 幂等处理。
- Orchestrator 用 `fs.watch` 监听命令目录，低频定时扫描兜底。
- 处理完成写 response，失败写明确 error。
- Electron 轮询 response/state；不要求长连接。


## 7. 数据模型

### 7.1 运行目录

```text
<runRoot>/
├── run.json                 # 不可变输入：runId/mode/plan/config/engineVersion
├── state.json               # 可恢复调度状态
├── events.ndjson            # 追加事件
├── orchestrator.lock        # run 级锁（可选）
├── samples/
│   └── 0001/
│       ├── sample.json
│       └── tasks/
│           └── 0001__node_xxx/
│               ├── cmd.sh
│               ├── status.json
│               ├── stdout.log
│               ├── stderr.log
│               ├── placeholders.json
│               └── links...
└── slurm/
    └── <taskKey>/
        ├── job.sh
        ├── slurm-%j.out
        └── submit.json
```

### 7.2 state.json

```json
{
  "schemaVersion": 2,
  "runId": "run_xxx",
  "engine": "v2",
  "revision": 42,
  "status": "running",
  "samples": {
    "sample_1": {
      "status": "running",
      "tasks": {
        "taskKey": {
          "status": "running",
          "attempt": 1,
          "executor": "slurm",
          "pid": null,
          "slurmJobId": "12345",
          "startedAt": 0,
          "finishedAt": null,
          "exitCode": null,
          "error": null
        }
      }
    }
  }
}
```

### 7.3 状态机

Run:

```text
preparing -> running -> completed
                    ├-> failed
                    └-> canceling -> canceled
```

Task:

```text
pending -> ready -> preparing -> submitting -> queued -> running -> completed
                                                            ├-> failed
                                                            └-> canceled
```

约束：

- 一个 task 同一时刻最多一个 active attempt。
- 终态不能回退，除非显式 retry。
- 状态写入使用临时文件 + rename。
- 每次写入递增 revision，CAS 更新。

## 8. 调度器设计

### 8.1 全局调度循环

```text
while true:
  1. 处理控制请求（取消/重试）
  2. 从所有 run 收集 ready tasks
  3. 按资源预算选择 task
  4. 交给 direct/slurm executor
  5. 收集完成的 task
  6. 推进 DAG
  7. 等待事件或任务完成
```

不使用每秒轮询；使用：

- 任务完成 Promise；
- 控制请求 wake；
- 定时心跳/对账兜底（低频）。

### 8.2 依赖图

- sample 内任务依赖来自 plan。
- 参考节点跨 sample 依赖显式建边：
  - sample_1 reference task 是真实任务。
  - 其他 sample 的 reference task 是虚拟任务，只等 source task 完成，不执行命令。
- 分支 gate / merge / extractor 保持现有语义。
- 下游任务只有在依赖 completed/skipped 后才 ready。

### 8.3 并发与资源

Direct：

- 默认不启用全局 CPU 预算，只按 run 的 `maxParallelSamples` 和样本内任务并发限制。
- 可选开启全局 CPU 预算：默认上限 `os.cpus().length`，可配置。
- 开启后 task.cpu 申请预算，超出排队。
- 多个 run 公平轮转，避免一个大 run 饿死其他 run。

Slurm：

- 每个 sample 一个 sbatch。
- 每个 sample 内由一个 Sample Worker 接收 Orchestrator 分配的 task。
- `maxParallelSamples` 控制同时在途 sample 作业数。
- 同一 sample 内的任务并发由 Orchestrator 按分配到的 CPU 和 run 配置控制。
- 资源从 sample 配置/running config 解析：
  - cpus
  - memory
  - time
  - partition
  - extra

## 9. Direct Executor

流程：

```text
准备任务目录
-> 清空旧目录
-> 写入 scripts
-> 解析动态值
-> 建立 links
-> 写入 cmd.sh
-> spawn bash
-> 记录 PID / status
-> 收集 stdout/stderr
-> 退出码
```

清理旧目录只限：

```text
<runRoot>/samples/<sample>/tasks/<taskDir>
```

安全校验：

- 解析后的绝对路径必须位于 runRoot 下。
- 不跟随符号链接删除。
- 拒绝空目录/根目录。

进程管理：

- 新进程组。
- 取消时 kill 进程组。
- 超时/父进程死时 watchdog 清理。
- Orchestrator 重启时按 PID + cwd 尝试接管。

## 10. Slurm Executor（每个 sample 一个 sbatch）

### 10.1 总体模型

```text
Orchestrator（登录节点/常驻）
  │ 维护全部 run 的 DAG
  │
  ├─ 提交 sample sbatch
  │     └─ job.sh 启动 Sample Worker
  │
  └─ 通过文件通道给 Sample Worker 下发任务
```

一个 sample 只申请一次 Slurm 资源，整个 sample 生命周期内复用同一个 allocation。

Sample Worker 的职责严格限制为：

```text
启动时向 Orchestrator 报到
循环等待任务命令
执行一个被分配的任务
报告结果
收到结束命令后退出
```

它不负责：

- 扫描 pending；
- 判断依赖；
- 分支/汇合决策；
- 参考节点判断；
- 调度其他 sample。

这些全部由唯一的 Orchestrator 负责。

### 10.2 job.sh

```bash
#!/usr/bin/env bash
#SBATCH --job-name=bioslurm-<runShort>-<sampleKey>
#SBATCH --output=...
#SBATCH --error=...
#SBATCH --cpus-per-task=...
#SBATCH --mem=...
#SBATCH --time=...
#SBATCH --partition=...
#SBATCH --chdir=<sampleJobDir>

set -euo pipefail
node sample-worker.cjs \
  --run-root <runRoot> \
  --sample <sampleKey> \
  --job-dir <sampleJobDir>
```

### 10.3 Sample Worker 协议

目录：

```text
<runRoot>/slurm/<sampleKey>/
├── job.sh
├── worker.lock
├── worker.heartbeat.json
├── commands/
│   ├── <taskKey>.start.json
│   └── <taskKey>.cancel.json
└── results/
    └── <taskKey>.json
```

任务命令：

```json
{
  "action": "run-task",
  "taskKey": "...",
  "attempt": 1,
  "command": "...",
  "cwd": "...",
  "env": {},
  "timeoutMs": 0
}
```

Worker 执行完成后写：

```json
{
  "taskKey": "...",
  "attempt": 1,
  "status": "completed",
  "exitCode": 0,
  "pid": 12345,
  "startedAt": 0,
  "finishedAt": 0,
  "stdoutPath": "...",
  "stderrPath": "..."
}
```

同一 worker 可以接收多个并行任务命令，但并发上限由 Orchestrator 分配并通过命令参数指定。

### 10.4 提交

```text
写 submit intent
-> sbatch --parsable
-> 记录 jobId
-> 等待 worker.heartbeat 出现
-> 状态 running
```

提交前写 intent，恢复时通过唯一 job-name + sacct 对账，避免重复提交。

### 10.5 任务分配流程

```text
Orchestrator 选中 ready task
-> 写 commands/<taskKey>.start.json
-> Worker 读取并执行
-> Worker 写 results/<taskKey>.json
-> Orchestrator 更新 task 状态
-> 推进下游
```

只有 Orchestrator 知道依赖和分支；Worker 不读 plan 的业务规则，只执行被分配的命令。

### 10.6 轮询与状态

Slurm allocation 状态：

```text
PENDING / CONFIGURING   -> queued
RUNNING / COMPLETING    -> running
COMPLETED exit 0        -> completed
其他 terminal           -> failed/canceled/timeout
```

Worker 心跳：

```text
超过 30 秒无心跳
-> job 标记 unknown
-> 不自动重复提交，先对账
```

### 10.7 取消

```text
写 task cancel 命令
-> Worker kill 对应进程组
-> scancel sample job
-> 确认 Slurm terminal
-> 标记 canceled
```

### 10.8 重试

- 保留 completed 任务。
- 只重置目标样本/任务及其下游。
- 清理未完成任务目录。
- 重新提交 sample sbatch，复用已完成结果。
- 旧 jobId 保留在 attempt 历史中。

### 10.9 参考节点

由于所有依赖都在 Orchestrator 中：

- sample_1 的 reference task 正常分配给 sample_1 Worker；
- 其他 sample 的 reference task 不分配命令，只等待 source task completed；
- 下游任务在 source 完成后才 ready。

Slurm 模式因此与直接模式共享同一套参考节点语义。

## 11. 文件控制协议

不修改 agent.js，因此不使用 agent RPC。Electron 通过控制目录发命令。

命令文件：

```json
{
  "requestId": "req_xxx",
  "action": "run.start",
  "runId": "run_xxx",
  "payload": {},
  "createdAt": 0
}
```

支持动作：

```text
run.create
run.start
run.get
run.refresh
run.list
run.cancel
run.cancelSample
run.retrySample
run.logs
```

响应文件：

```json
{
  "requestId": "req_xxx",
  "ok": true,
  "data": {},
  "error": null,
  "finishedAt": 0
}
```

要求：

- 所有写入原子化。
- `requestId` 幂等，重复命令返回同一结果。
- Orchestrator 处理完删除/归档命令文件。
- response 保留一段时间后清理。
- Electron 超时后重试同一 `requestId`，不得生成第二次运行。
- 大对象（plan/spec）通过 `runs/<runId>/` 文件传输，命令里只放引用。


## 12. Electron 与 SQLite 镜像

Orchestrator 是运行状态权威源；SQLite 只做镜像。

同步规则：

1. Electron 创建 session/sample/task 镜像。
2. 写 `run.start` 命令并等待 response。
3. 成功后轮询 `runs/<runId>/state.json`。
4. 状态变化写回镜像。
5. 终态事件写 `run_event`。
6. 断线后重连，先 `run.list` 对账，不依赖本地状态。

禁止：

```text
UI 直接写远程 state.json / control.json
```

## 13. 恢复策略

Orchestrator 启动时扫描 `runs/`：

- `completed/failed/canceled`：只加载，不调度。
- `preparing`：继续准备。
- `running`：
  - direct：尝试按 PID + 工作目录接管；无法确认则任务转 pending。
  - slurm：用 job ID 调 `squeue/sacct` 对账。
- `canceling`：继续执行取消收尾。

如果发现 registry 中的 run 目录丢失：

- 标记为 unknown；
- 保留 DB 镜像；
- 不自动删除运行记录。


## 14. 异常与恢复矩阵

| 场景 | 处理 |
|---|---|
| sbatch 提交失败 | task failed，可重试 |
| 提交后 Orchestrator 崩溃 | 用 intent + sacct 对账 |
| 任务 PID 丢失 | 标记 unknown，人工确认或 retry |
| Agent 断线 | Slurm 作业继续；重连后对账 |
| 应用关闭 | Slurm 继续；后续任务不提交 |
| run 级 cancel | scancel/杀进程组，等待确认 |
| 取消时任务已完成 | 保持 completed，不覆盖 |
| 磁盘满 | 任务失败，保留下一步为 pending |
| 状态文件损坏 | 从 events/DB 镜像重建，标记 unknown |
| 重复 start RPC | requestId 幂等返回已有 run |
| 重复 retry | revision CAS 防止重复提交 |

## 15. 安全

- runId/taskKey 只允许白名单字符。
- 所有路径 canonicalize 后校验前缀。
- script 名只取 basename。
- sbatch 参数白名单/转义。
- 不把用户命令拼进未转义 shell。
- 日志中不输出密码/token。
- 文件权限：任务脚本 755，状态 644。

## 16. 向后兼容与迁移

### 阶段 1

- 新 run 使用 `engine: v2`。
- 旧 `controller.cjs` 保留在资源目录，仅用于旧运行。
- 不在同一 run 上混用两套引擎。

### 阶段 2

- 旧活动运行不迁移、不接管。
- 用户删除旧数据库并重新启动后，所有新运行走 v2。
- 旧运行目录可以手工清理，程序不做自动导入。

### 阶段 3

- 删除旧 controller 启动路径。
- 只保留 v2 Orchestrator。

## 17. 测试计划

### 当前实现状态

当前 Controller / Orchestrator / Sample Worker 版本：`1.12.17`。

已完成：

- `agent.js` 保持不变。
- 独立 `orchestrator.cjs` 进程、单例锁、控制目录、命令/响应文件协议。
- Direct 执行由 Orchestrator 统一调度。
- Slurm 每 sample 一个 sbatch，sbatch 内为 Sample Worker。
- Orchestrator 统一维护 run DAG，Worker 只执行分配任务。
- 参考节点、重试、取消通过同一 Orchestrator 状态协调。
- Slurm 作业信息由 App 从 `slurm/jobs.json` 镜像到 `run_slurm_job`。
- Slurm 节点资源保存在 `server_user_slurm_resource`（外键 `server_user_uuid → server_user.uuid`），CPU/GPU 各自有序，只使用第一条；添加时远端校验分区、节点归属和 GPU 资源。
- 仅当步骤 `resources.gpu > 0` 时提交独立 GPU sbatch（`--partition/--nodelist/--gres`），CPU 步骤继续由 sample 作业执行。
- 运行详情/右键菜单提供“清空任务文件夹”：停止旧运行、清空远端目录，并把当前运行重置为待执行；随后点击“开始执行”重跑。
- Direct 可选全局 CPU 预算，默认关闭。
- `npm run test:orchestrator`：调度器、Slurm job、全局预算测试。
- 原有 planner / slurm-state 测试保持通过。

### 单元测试

- DAG 依赖与参考节点。
- 状态机 CAS。
- 路径安全校验。
- Slurm 状态映射。
- 重试/取消竞态。

### 集成测试

- Fake direct executor：sleep/success/fail。
- Fake Slurm：PATH shim 模拟 sbatch/squeue/sacct/scancel。
- 崩溃注入：提交前后、状态写入前后、取消中断。
- 多 run 并发公平性。
- 断线重连对账。

### 回归测试

覆盖当前已修复问题：

- invalid plan.json
- pending/running 状态回退
- 失败样本重试
- 参考节点跨 sample
- 步骤目录清理
- 脚本落盘
- 分支占位符
- PID/信号错误

## 18. 实施阶段

1. 抽出状态机、TaskGraph、StateStore。
2. 实现 v2 Orchestrator（仅 direct）。
3. 接入 agent RPC，替换直接运行 controller。
4. 实现 SlurmExecutor（单任务 sbatch）。
5. 迁移重试/取消/监控/UI。
6. 压力测试与故障注入。
7. 移除旧 controller 路径。

## 19. 已确认决策

- `agent.js` 完全不动，Orchestrator 是独立进程。
- Orchestrator 通过控制目录通信，不扩展 agent 协议。
- 应用关闭后 Orchestrator 默认继续调度。
- Slurm 每个 sample 一个 sbatch，sbatch 内运行 Sample Worker，不运行 Controller。
- 旧活动运行不迁移、不接管；新架构从干净数据库/新运行开始。
- Direct 默认不启用全局 CPU 预算；保留可选开关和配置上限。
- Orchestrator 单例按“服务器 + 用户”共享一个实例。

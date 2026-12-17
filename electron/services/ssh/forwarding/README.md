# SSH 端口转发（不依赖 OpenSSH）

`electron/services/ssh/forwarding/` 用 ssh2 的通道能力实现 local / remote / dynamic 三种端口转发，
不调用系统 `ssh` 命令，也不依赖 OpenSSH 的 `-L/-R/-D`。

## 文件

| 文件 | 说明 |
| --- | --- |
| `PortForwardManager.js` | 纯 Node 核心：规则校验、生命周期串行队列、三种转发器、连接计数、自动启动/断线清理。无 Electron / SSHConnectionPool import。 |
| `socks5.js` | 纯 Node SOCKS5 握手辅助：方法协商、可选用户名密码认证、CONNECT（IPv4 / 域名 / IPv6）、分片读取、失败回复码映射。 |
| `index.js` | 默认单例：接线 `SSHConnectionPool` 的 `getSshClient / getConnectedStatus / getCurrentConnectionConfig / onConnectionStateChange`，导出 `startForward / stopForward / stopAllForwards / listForwards / disposePortForwardManager`。仅在 Electron 主进程加载。 |

IPC（`electron/ipc/ssh/forwarding.js`）只调用 `index.js` 导出的四个函数；`disposePortForwardManager()` 可在应用退出时调用。

## 规则

来自 `connectionOptions.portForwards`：

```js
{ id, type: 'local' | 'remote' | 'dynamic', localHost, localPort, remoteHost, remotePort, autoStart }
```

| 类型 | 本机 | 远端 | 实现 |
| --- | --- | --- | --- |
| `local` | 监听 `localHost:localPort` | 目标 `remoteHost:remotePort` | `net.createServer` + `ssh.forwardOut` |
| `remote` | 目标 `localHost:localPort` | 监听 `remoteHost:remotePort` | `ssh.forwardIn` + `'tcp connection'` 路由到本机目标 |
| `dynamic` | `localHost:localPort` 作为 SOCKS5 代理 | 任意目标（每个 CONNECT） | SOCKS5 握手 + `ssh.forwardOut` |

- 缺省主机：`127.0.0.1`。缺省类型：`local`。
- 监听端口（local/dynamic 的 `localPort`、remote 的 `remotePort`）可为 `0`，由系统/服务器分配，
  `startForward()` 返回的 `localPort` / `remotePort` 为实际值；`listForwards()` 同样返回实际值。
- 目标端口（local 的 `remotePort`、remote 的 `localPort`）必须为 1-65535。
- 返回的 forward 是**快照**：`{ id, type, localHost, localPort, remoteHost, remotePort, autoStart, active, connections, startedAt }`；
  不含 socket/认证信息。实时状态请再调用 `listForwards()`。
- `dynamic` 额外支持可选的 `username` / `password`（RFC 1929），只保存在核心内部，不进入公开 forward、不打印日志。
  注意：`connectionOptions.normalizePortForwards()` 目前不保留这两个字段，因此从站点配置/autoStart 启动的
  dynamic 规则通常是无认证的；需要认证时请通过 `startForward(rule)` 显式传入。

## API

```js
const manager = createPortForwardManager({
  getSshClient,               // () => ssh2 Client | null
  getConnectedStatus,         // () => boolean
  getCurrentConnectionConfig, // () => { options: { portForwards: [...] } } | null
  onConnectionStateChange,    // (fn) => unsubscribe；事件 { state: 'connected' | 'disconnected' | ... }
  log,                        // 可选，默认 console.warn
  timeouts,                   // 可选，覆盖默认超时（测试用）
});
```

- `startForward(rule) -> Promise<forward>`：启动一条规则；未连接/校验失败/监听失败/端口冲突时 reject 中文 Error。
  同一 id 已在运行会 reject（不会重复监听）。
- `stopForward(id) -> Promise<boolean>`：停止并清理；仅真正停止到活动转发时返回 `true`。重复 stop 返回 `false`。
- `stopAllForwards() -> Promise<void>`：串行停止全部活动转发。
- `listForwards() -> forward[]`：当前 active 转发的快照（同步）。
- `dispose() -> Promise<void>`：取消状态订阅、停止所有转发；之后 `startForward` 一律 reject。幂等。

所有启动/停止/断线清理/自动启动都在同一条串行队列里执行，因此并发调用不会出现“启动到一半被停掉”
或重复 `unforwardIn`。启动是异步的：`startForward` 返回后监听已就绪。

连接桥接保留 TCP 半关闭语义：本机监听 socket 与远端目标 socket 都启用 `allowHalfOpen`，
一端先发 FIN 后仍会把另一端的剩余响应刷完再关闭；任意一端异常/关闭时两端都会被销毁并回收 `connections` 计数。

### 自动启动与断线清理

传入 `onConnectionStateChange` 时：

- `disconnected`：入队执行 `stopAllForwards()` —— 关闭本地监听、销毁所有连接/通道，并对已绑定的 remote 规则调用
  `unforwardIn`（错误忽略）。
- `connected`：入队读取 `getCurrentConnectionConfig().options.portForwards` 中 `autoStart === true` 的规则并依次启动；
  单条失败只 `log`，不影响其余规则；同 id 已在运行则跳过。重连后新 ssh client 会重新挂 `'tcp connection'` 监听。
- 此外，每个用过的 ssh client 通过 WeakSet 只挂一次 `'close'` 钩子，只清理**绑定在该 client 上**的转发；
  这样旧连接迟到的 close 不会误杀重连后新 client 上的转发（也作为未接状态事件时的兜底清理）。

## SOCKS5 支持范围

- 方法协商：`0x00` 无认证；规则提供 `username` 时要求 `0x02` 用户名/密码（RFC 1929）；无可用方法回复 `0x05 0xFF`。
- 命令：仅 `CONNECT (0x01)`；其他命令回复 `0x07`。
- 地址类型：IPv4 (`0x01`)、域名 (`0x03`，原样交给远端 SSH 服务器解析，即远端 DNS)、IPv6 (`0x04`)；
  其他类型回复 `0x08`。
- 回复码：成功 `0x00`；目标失败按错误映射（连接被拒 `0x05`、主机不可达/超时 `0x04`、网络不可达 `0x03`、
  不允许 `0x02`、其他 `0x01`）。
- 握手数据任意分片；CONNECT 请求后紧跟的应用数据会放回 socket 再转发。握手超时（默认 30s）、客户端中途断开都会清理。
- 不支持：`BIND`、`UDP ASSOCIATE`、GSSAPI 等认证方式。SOCKS5 代理本身无鉴权时仅监听在指定 `localHost`（默认回环）。

## 已知限制

1. **remote 绑定地址与 ssh2 的匹配限制**：ssh2 客户端收到 `forwarded-tcpip` 时，只有服务器回传的
   `destIP:destPort` 与 `forwardIn()` 时登记的 `bindAddr:port` **完全一致**才会触发 `'tcp connection'` 事件，
   否则该连接会被 ssh2 直接拒绝（不会进入本模块）。
   - `remoteHost` 缺省 `127.0.0.1`，这是与 OpenSSH 配合最可靠的方式；
   - 指定 `localhost` 会被收敛为 `127.0.0.1`（IPv4 回环），避免 OpenSSH 回报 `127.0.0.1` / `::1` 时匹配失败；
     需要 IPv6 回环请显式写 `::1`；
   - `0.0.0.0` / `::` / `*`（`*` 会传给 ssh2 空串以监听所有协议族）等通配监听取决于服务器回传的地址是否等于请求地址；
     若服务器回传的是连接实际到达的地址，ssh2 不会触发事件，连接会被丢弃。建议优先使用远端具体地址；
   - 远端端口是否真正对外可达还受服务器 `GatewayPorts` / `AllowTcpForwarding` 等配置限制。
   - 多规则同端口：仅当绑定地址具体且不重叠（如 `127.0.0.1` 与 `192.168.1.5`）时允许并存，按 `info.destIP` 精确路由；
     任一方为通配或 loopback 别名则视为冲突，启动时 reject。服务器只回报通配地址时，多条具体地址规则同端口会被判定为
     无法确定路由并 reject 入站连接。
2. **`info.destIP` 路由**：本模块按 `info.destPort` + 远端监听地址匹配。若实际服务器回报的 `destIP` 与配置不同
   （例如 NAT、服务器把监听地址改写成具体 IP），可能匹配不到；此时入站连接被 `reject()` 并记录日志。
3. **remote 本机目标连接失败**：`'tcp connection'` 的 `accept()` 必须先行调用才能拿到通道，因此本机目标连接失败时
   只能销毁已接受的通道（无法再 `reject()`），客户端会看到连接被关闭。
4. **`forwardOut` 源地址**：以本机连入 socket 的 `remoteAddress:remotePort` 作为 `srcIP/srcPort` 传给 `forwardOut`；
   部分服务器会据此做日志/策略判断。
5. **超时兜底**：`forwardOut` 10s、`forwardIn` 10s、`unforwardIn` 2s、本地目标连接 10s、`net.Server` 关闭 2s、
   桥接宽限期 1s、SOCKS5 握手 30s；超时后迟到的通道会被销毁、迟到的远端绑定会被撤销。偏慢的链路可按需通过
   `timeouts` 调整。
6. **远端监听撤销**：断线时 `unforwardIn` 通常已无法送达（错误忽略）；服务器会在 SSH 会话关闭时自动释放远程监听。
7. **未做流量统计/限速/访问控制**；`connections` 只是当前活动连接数。
8. **`index.js` 不能直接用于纯 Node 测试**（静态 import Electron 依赖链）；测试请用 `PortForwardManager.js` + 假依赖。
9. **串行队列的代价**：start / stop / 断线清理 / 自动启动严格按调用顺序执行；若某次 `forwardIn` 正在等待服务器确认
   （最多 `timeouts.forwardIn`，默认 10s），排在其后的 `stopAllForwards()` / `dispose()` 会等它结束后再执行。
   正常连接下该确认是毫秒级；SSH 连接关闭时 ssh2 会立刻以错误回调挂起的请求。事件回调和 IPC 处理器本身不被阻塞。

## 测试

测试位于仓库外临时目录（不提交），使用真实本地 TCP echo 服务 + 假 ssh client：

```powershell
node --test --test-concurrency=1 "$env:TEMP\bioslurm-portforward-test\*.test.mjs"
```

当前共 41 项（全部通过，约 3.7s）：local 数据往返 / EADDRINUSE / 停止清理 / forwardOut 失败 / 半关闭 / 128KB 大包；
remote 入站路由、多规则、同端口冲突、无匹配/歧义拒绝、unforwardIn、目标失败、随机端口、半关闭、旧 client 隔离；
`remotePort=0` 时 forwardIn 确认与 forwarded-tcpip 同批次到达的兜底路由；
dynamic IPv4/域名/IPv6、失败回复码、不支持命令/地址、分片握手、请求后粘包数据、可选认证、超时、大包；
autoStart、disconnected 清理、重连重新挂监听、旧 client close 不影响新转发、重复启动/停止、并发调用、dispose；
SOCKS5 地址编码单测；`node --check`。

另有 `ssh2-integration.mjs`（同目录，手动运行，不在默认 41 项内）：起一个本地 ssh2 `Server`（密码认证），
用真实 ssh2 `Client` 跑通 local / dynamic / remote 三种转发与 stop/unforwardIn，验证真实 ssh2 通道语义。
运行：`node "$env:TEMP\bioslurm-portforward-test\ssh2-integration.mjs"`（依赖仓库 `node_modules/ssh2`）。

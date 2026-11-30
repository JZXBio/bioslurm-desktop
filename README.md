# BioSlurm

生物信息学远程工作平台，Electron + React + Vite。通过 SSH 连接 Linux 集群，在桌面式界面里使用文件管理、终端、代码编辑、Slurm 任务和文件传输。

## 开发

```bash
npm install
npm run dev      # 只启动 Vite（页面开发服务器）
npm start        # Vite + Electron（正常开发入口）
```

只跑 `npm run dev` 不会出现 BioSlurm 窗口，它只提供渲染页面；Electron 窗口由 `npm run electron` 或 `npm start` 启动。

## 打包

```bash
npm run dist                    # 生成 NSIS 安装包（dist_electron）
npm run build                   # 只构建前端 dist
npx electron-builder --dir      # 生成免安装目录 dist_electron/win-unpacked
```

## 多实例

- 默认实例：直接启动，使用 `%APPDATA%\BioSlurm`，窗口标题 `#1`。
- 其他实例：`BioSlurm.exe --profile=work`，使用 `%APPDATA%\BioSlurm\profiles\work`，窗口编号由窗口池分配。
- 所有实例默认共用 `%APPDATA%\BioSlurm\bioslurm.db`；桌面配置/壁纸共用 `%APPDATA%\BioSlurm\shared`。
- 同一个 Linux 账号可以被多个窗口同时连接，每个窗口有独立的 `clientId` 和远端 agent 目录。

## 目录

```
electron/       主进程：SSH、agent、数据库、IPC、窗口
src/            渲染进程：React 组件、store、services
resources/node/ 远端 agent 和 node/node-pty 运行时包
public/         图标与壁纸资源
```

## 说明

- `bioslurm.db` 使用 WAL，运行中不要直接复制 `.db` 做备份；先退出所有实例。
- 不要把共享数据库放到 SMB/NFS/OneDrive 同步目录。
- 远端 agent 按客户端实例隔离在 `~/.bioslurm/instances/<clientId>/`。

## 许可证

Copyright 2026 JZXBio

本项目使用 [Apache License 2.0](LICENSE) 授权。

- 允许使用、修改、分发和商业使用；
- 需要保留版权、许可证和 NOTICE 声明；
- 需要保留第三方组件的许可证声明，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)；
- BioSlurm 名称、Logo 和相关品牌素材归 JZXBio 所有，Apache-2.0 不授予商标使用权。

安全问题请参阅 [SECURITY.md](SECURITY.md)，不要公开提交漏洞细节。

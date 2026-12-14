// electron/modules/run/RunLauncher.js
import { runMetaFile } from './runLayout.js';
import fs from 'fs';
import crypto from 'crypto';
import path from 'path';
import { app } from 'electron';
import { ensureRemoteDir, readRemoteJson, runRemote, shQuote, uploadRemoteFile, writeRemoteJson } from './RunSsh.js';
import { getServerConnectId, getSshClient } from '../../services/ssh/SSHConnectionPool.js';

export const CONTROLLER_VERSION = '1.84.0';

let remoteHomeCache = { key: '', home: '' };
let remoteNodeCache = { key: '', nodeBin: '' };
let deployState = { key: '', promise: null };

function sshCacheKey() {
    return String(getServerConnectId() || '');
}

function controllerSourceRoot() {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'run-controller')
        : path.join(process.cwd(), 'resources', 'run-controller');
}

function listFiles(dir, base = dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) listFiles(full, base, out);
        else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
    }
    return out;
}

async function remoteHome() {
    const key = sshCacheKey();
    if (key && remoteHomeCache.key === key && remoteHomeCache.home) {
        return remoteHomeCache.home;
    }
    const result = await runRemote('printf %s "$HOME"');
    const home = String(result?.stdout || '').trim();
    if (home) remoteHomeCache = { key, home };
    return home;
}

export async function resolveRemoteNode() {
    const key = sshCacheKey();
    if (key && remoteNodeCache.key === key && remoteNodeCache.nodeBin) {
        return remoteNodeCache.nodeBin;
    }
    const result = await runRemote(
        `bash -lc 'found=$(ls -1 "$HOME/.bioslurm/runtime"/node-*/node 2>/dev/null | head -n 1); if [ -n "$found" ]; then printf %s "$found"; else command -v node 2>/dev/null || command -v nodejs 2>/dev/null || true; fi'`
    );
    let nodeBin = String(result?.stdout || '').trim().split(/\r?\n/).pop();
    if (!nodeBin) {
        const legacy = await runRemote(
            `bash -lc 'test -x "$HOME/.bioslurm/node" && printf %s "$HOME/.bioslurm/node" || true'`
        );
        nodeBin = String(legacy?.stdout || '').trim().split(/\r?\n/).pop();
    }
    if (!nodeBin) {
        throw new Error('远端未找到 node；Agent 运行时目录中也没有可用的 node');
    }
    remoteNodeCache = { key, nodeBin };
    return nodeBin;
}

function controllerSourceHash(source) {
    const files = listFiles(source).sort();
    const hash = crypto.createHash('sha256');
    for (const relative of files) {
        hash.update(relative);
        hash.update('\\0');
        hash.update(fs.readFileSync(path.join(source, relative)));
        hash.update('\\0');
    }
    return hash.digest('hex');
}

export function getLocalControllerCodeHash() {
    return controllerSourceHash(controllerSourceRoot());
}

async function deployControllerOnce() {
    const source = controllerSourceRoot();
    if (!fs.existsSync(source)) throw new Error(`Controller source directory missing: ${source}`);
    const home = await remoteHome();
    if (!home) throw new Error('Cannot resolve remote HOME');
    const target = `${home}/.bioslurm/run-controller/${CONTROLLER_VERSION}`;
    const marker = `${target}/.deployed`;
    const codeHash = controllerSourceHash(source);
    const deployed = await runRemote(
        `test -f ${shQuote(marker)} && test -f ${shQuote(`${target}/controller.cjs`)} && test -f ${shQuote(`${target}/orchestrator.cjs`)} && test -f ${shQuote(`${target}/sample-worker.cjs`)} && cat ${shQuote(marker)} 2>/dev/null || true`
    ).catch(() => null);
    const previousMarker = String(deployed?.stdout || '').trim();
    const previousCodeHash = /^[0-9a-f]{64}$/.test(previousMarker) ? previousMarker : '';
    if (previousMarker === codeHash) {
        return { controllerDir: target, codeHash, previousCodeHash: '', backupDir: '' };
    }
    const backupDir = `${target}.previous`;
    await runRemote(
        `rm -rf ${shQuote(backupDir)}; if [ -d ${shQuote(target)} ]; then cp -a ${shQuote(target)} ${shQuote(backupDir)}; fi`
    ).catch(() => {});
    await ensureRemoteDir(target);
    for (const relative of listFiles(source)) {
        const content = fs.readFileSync(path.join(source, relative), 'utf8');
        await uploadRemoteFile(`${target}/${relative}`, content);
    }
    await runRemote(`printf %s ${shQuote(codeHash)} > ${shQuote(marker)}`).catch(() => {});
    return { controllerDir: target, codeHash, previousCodeHash, backupDir };
}

export async function rollbackControllerDeployment(deployed) {
    if (!deployed?.controllerDir || !deployed?.backupDir) return false;
    const hasBackup = await runRemote(
        `test -d ${shQuote(deployed.backupDir)} && echo yes || true`
    ).catch(() => null);
    if (!String(hasBackup?.stdout || '').includes('yes')) return false;
    await runRemote(
        `rm -rf ${shQuote(deployed.controllerDir)}; mv ${shQuote(deployed.backupDir)} ${shQuote(deployed.controllerDir)}`
    ).catch(() => {});
    deployState = { key: '', promise: null };
    return true;
}

export async function deployController() {
    const key = sshCacheKey();
    if (key && deployState.key === key && deployState.promise) {
        return deployState.promise;
    }
    const promise = deployControllerOnce().catch((error) => {
        if (deployState.key === key) deployState = { key: '', promise: null };
        throw error;
    });
    if (key) deployState = { key, promise };
    return promise;
}

async function clearStaleController(root, controllerDir) {
    const lockPath = runMetaFile(root, 'controller.lock');
    const lock = await readRemoteJson(lockPath, null).catch(() => null);
    const pid = Number(lock?.pid);
    if (!pid) {
        await runRemote(`rm -f ${shQuote(lockPath)}`).catch(() => {});
        return;
    }
    const controllerPath = `${controllerDir}/controller.cjs`;
    const script = [
        `pid=${pid}`,
        'if kill -0 "$pid" 2>/dev/null; then',
        '  cmd=$(tr \'\\0\' \' \' < /proc/$pid/cmdline 2>/dev/null || true)',
        `  if printf %s "$cmd" | grep -Fq ${shQuote(controllerPath)} && printf %s "$cmd" | grep -Fq ${shQuote(root)}; then`,
        '    kill -TERM "$pid" 2>/dev/null || true',
        '    sleep 1',
        '    kill -KILL "$pid" 2>/dev/null || true',
        '  fi',
        'fi',
        `rm -f ${shQuote(lockPath)}`,
    ].join('\n');
    await runRemote(script).catch(() => {});
}

export async function launchDetached(command) {
    const client = getSshClient();
    if (!client) throw new Error('SSH 未连接，无法启动 Controller');
    const escaped = String(command).replace(/'/g, "'\\''");
    const detached = `nohup bash --norc -c '${escaped}' > /dev/null 2>&1 & echo $!`;
    return new Promise((resolve, reject) => {
        client.exec(detached, (error, stream) => {
            if (error) {
                reject(error);
                return;
            }
            let output = '';
            let settled = false;
            const finish = () => {
                if (settled) return;
                settled = true;
                resolve(output.trim());
            };
            stream.on('data', (chunk) => { output += chunk.toString(); });
            stream.on('close', finish);
            stream.on('error', finish);
            const timer = setTimeout(() => {
                try { stream.close?.(); } catch { /* ignore */ }
                try { stream.destroy?.(); } catch { /* ignore */ }
                finish();
            }, 1500);
            timer.unref?.();
        });
    });
}

export async function launchRunController({ runRoot, plan, runMeta, controllerDir, sampleCpus = 0, onStage = null }) {
    const stage = (name, detail = '') => {
        try { onStage?.(name, detail); } catch { /* ignore */ }
    };
    const home = await remoteHome();
    const expanded = String(runRoot || '');
    const resolvedRoot = expanded === '~'
        ? home
        : expanded.startsWith('~/')
            ? `${home}/${expanded.slice(2)}`
            : expanded;
    const root = await ensureRemoteDir(resolvedRoot || `${home}/.bioslurm/run`);
    stage('准备运行目录', root);
    await clearStaleController(root, controllerDir);
    stage('写入运行计划', `${(plan.samples || []).length} 个样本`);
    await writeRemoteJson(runMetaFile(root, 'plan.json'), plan);
    await writeRemoteJson(runMetaFile(root, 'run.json'), {
        ...runMeta,
        controllerVersion: CONTROLLER_VERSION,
        planVersion: plan.version || 1,
        sampleCpus: Number(sampleCpus) || 0,
    });
    await writeRemoteJson(runMetaFile(root, 'control.json'), { action: '', revision: 0 });
    stage('查找远程 Node');
    const nodeBin = await resolveRemoteNode();
    stage('启动远程 Controller', root);
    const cpuArg = Number(sampleCpus) > 0 ? ` --sample-cpus ${Number(sampleCpus)}` : '';
    const command = `cd ${shQuote(root)} && setsid nohup ${shQuote(nodeBin)} ${shQuote(`${controllerDir}/controller.cjs`)} --root ${shQuote(root)}${cpuArg} > ${shQuote(runMetaFile(root, 'controller.boot.log'))} 2>&1 < /dev/null & echo $!`;
    try {
        const output = await launchDetached(command);
        const pid = Number(String(output || '').trim().split(/\s+/).pop()) || null;
        stage('远程 Controller 已启动', pid ? `PID ${pid}` : root);
        return { root, pid };
    } catch (error) {
        // Agent 可能会等到后台进程的 stdio 关闭才返回。只要目标 run 的状态文件
        // 已经由新 Controller 写出，就说明启动成功，不能把这次超时当成失败。
        const state = await readRemoteJson(runMetaFile(root, 'state.json'), null).catch(() => null);
        if (state?.runId === runMeta.runId) return { root, pid: null };
        throw error;
    }
}

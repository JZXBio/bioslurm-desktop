// src/components/ConnectionModal.jsx
import { useState, useEffect, useRef } from 'react';

const STEPS = [
    { id: 'dns', label: '解析主机地址' },
    { id: 'tcp', label: '建立 TCP 连接' },
    { id: 'ssh', label: 'SSH 协议握手' },
    { id: 'auth', label: '验证用户凭据' },
    { id: 'ready', label: '建立通信通道' },
];

const STEP_INDEX_MAP = {
    dns: 0,
    tcp: 1,
    ssh: 2,
    auth: 3,
    sftp: 4,
    ready: 4,
};

const MIN_LAST_STEP_DURATION = 1000;

function getFriendlyError(error) {
    if (!error) return '未知错误';
    if (error.includes('ENOTFOUND') || error.includes('getaddrinfo')) return '❌ 主机地址不存在，请检查 IP 或域名';
    if (error.includes('ECONNREFUSED')) return '❌ 连接被拒绝，请检查端口是否正确或服务是否运行';
    if (error.includes('ETIMEDOUT')) return '❌ 连接超时，请检查网络或防火墙设置';
    if (error.includes('Authentication failed')) return '❌ 认证失败，请检查用户名或密码';
    if (error.includes('All configured authentication methods failed')) return '❌ 认证失败，请检查用户名或密码';
    if (error.includes('连接超时')) return '❌ 连接超时，请检查网络或防火墙设置';
    if (error.includes('握手超时')) return '❌ SSH 握手超时，请检查服务器 SSH 服务';
    if (error.includes('no matching key exchange method')) return '❌ SSH 加密算法不匹配，请更新服务器或客户端';
    return '❌ ' + error;
}

function ConnectionModal({ status, error, onCancel, onDone, layerClassName = 'z-[10000]', contained = false, visible = true }) {
    const [currentStep, setCurrentStep] = useState(0);
    const [elapsed, setElapsed] = useState(0);
    const [showError, setShowError] = useState(false);

    // 🔥 node 准备进度
    const [nodePrep, setNodePrep] = useState(null);

    const readyAtRef = useRef(null);
    const doneCalledRef = useRef(false);

    // ============================================================
    // 🔥 用 ref 保存最新 onDone，避免 effect 因 onDone 引用变化而重跑
    // ============================================================
    const onDoneRef = useRef(onDone);
    useEffect(() => {
        onDoneRef.current = onDone;
    }, [onDone]);

    // ============================================================
    // 🔥 记录上一次的 status，用来判断"是否刚从非 connecting 进入 connecting"
    // ============================================================
    const prevStatusRef = useRef(status);

    // ============================================================
    // 🔥 计时器：只在 connecting 期间跑，且每次进入 connecting 时从 0 开始
    // ============================================================
    useEffect(() => {
        if (status !== 'connecting') return;

        // 每次进入 connecting 都从 0 开始
        setElapsed(0);

        const timer = setInterval(() => {
            setElapsed(prev => prev + 1);
        }, 1000);

        return () => clearInterval(timer);
    }, [status]);

    // 🔥 订阅 node 准备进度
    useEffect(() => {
        const handler = (data) => {
            if (!data || !data.stage) return;
            setNodePrep(data);
        };
        window.electronAPI?.onNodePrepProgress?.(handler);
        return () => {
            window.electronAPI?.offNodePrepProgress?.();
        };
    }, []);

    // ============================================================
    // 🔥 主 effect：只有"从非 connecting 进入 connecting"时才重置进度
    //    依赖数组只留 [status]，onDone 通过 ref 访问
    // ============================================================
    useEffect(() => {
        const wasNotConnecting = prevStatusRef.current !== 'connecting';
        prevStatusRef.current = status;

        if (status === 'connecting') {
            // 🔥 只有从"非 connecting"进入"connecting"时才重置
            //    避免 App 重渲染导致 onDone 引用变化 → effect 重跑 → 进度归零
            if (wasNotConnecting) {
                setCurrentStep(0);
                setShowError(false);
                setNodePrep(null);
                setElapsed(0);
                readyAtRef.current = null;
                doneCalledRef.current = false;
            }
            return;
        }

        if (status === 'success') {
            const now = Date.now();
            const readyAt = readyAtRef.current;
            const wait = readyAt
                ? Math.max(0, MIN_LAST_STEP_DURATION - (now - readyAt))
                : MIN_LAST_STEP_DURATION;

            const timer1 = setTimeout(() => {
                setCurrentStep(STEPS.length - 1);
                if (!doneCalledRef.current) {
                    doneCalledRef.current = true;
                    onDoneRef.current?.();
                }
            }, wait);

            return () => {
                if (timer1) clearTimeout(timer1);
            };
        }

        if (status === 'error') {
            setShowError(true);
        }
    }, [status]);

    useEffect(() => {
        const handleStepUpdate = (data) => {
            if (!data || data.step === undefined) return;
            const idx = STEP_INDEX_MAP[data.step];
            if (idx === undefined) return;

            if (data.step === 'ready') {
                readyAtRef.current = Date.now();
            }

            setCurrentStep(prev => {
                if (idx > prev) return idx;
                return prev;
            });
        };

        window.electronAPI?.onSshConnectStep?.(handleStepUpdate);
        return () => {
            window.electronAPI?.offSshConnectStep?.();
        };
    }, []);

    if (status === 'idle' || !visible) return null;

    const isConnecting = status === 'connecting';
    const isSuccess = status === 'success';
    const isError = status === 'error';

    const formatTime = (seconds) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        if (mins > 0) return `${mins}分${secs}秒`;
        return `${secs}秒`;
    };

    const displayError = isError ? getFriendlyError(error) : '';

    // ============================================================
    // 🔥 「建立通信通道」右侧的进度 + hover 绝对路径
    // ============================================================
    const renderNodePrepInline = () => {
        if (!nodePrep) return null;

        if (nodePrep.stage === 'done') {
            return null;
        }

        let cls = 'text-gray-500';

        switch (nodePrep.stage) {
            case 'downloading':
            case 'uploading':
                cls = 'text-blue-400';
                break;
            case 'unpacking':
                cls = 'text-yellow-400';
                break;
            case 'failed':
                cls = 'text-red-400';
                break;
        }

        const dir = nodePrep.remoteDir || '~/.bioslurm';
        const titleText = `所有远程 agent 部署于家目录 .bioslurm/ 下\n绝对路径：${dir}`;

        return (
            <span
                className={`text-xs ml-auto flex-shrink-0 ${cls} cursor-help`}
                title={titleText}
            >
                {nodePrep.message || ''}
            </span>
        );
    };

    const renderStepList = () => (
        <div className="space-y-2">
            {STEPS.map((step, index) => {
                const isDone = index < currentStep || (isSuccess && index === STEPS.length - 1);
                const isActive = !isSuccess && index === currentStep;
                const isPending = !isDone && !isActive;

                const isLastStep = index === STEPS.length - 1;

                return (
                    <div
                        key={step.id}
                        className={`flex items-center gap-3 px-3 py-2 rounded transition-colors ${
                            isDone
                                ? 'text-green-400'
                                : isActive
                                ? 'text-blue-400 bg-blue-500/10'
                                : 'text-gray-600'
                        }`}
                    >
                        {isDone ? (
                            <span className="text-green-400">✓</span>
                        ) : isActive ? (
                            <div className="w-4 h-4 border-2 border-blue-400 border-t-transparent rounded-full animate-spin flex-shrink-0" />
                        ) : (
                            <span className="w-4 h-4 border border-gray-600 rounded-full flex-shrink-0" />
                        )}
                        <span className="text-sm">{step.label}</span>

                        {isLastStep && renderNodePrepInline()}
                    </div>
                );
            })}
        </div>
    );

    return (
        <div
            className={contained
                ? `absolute inset-0 bg-black/70 flex items-center justify-center pointer-events-auto ${layerClassName}`
                : `fixed right-0 bottom-0 bg-black/70 flex items-center justify-center ${layerClassName}`}
            style={contained ? undefined : {
                left: 'var(--bioslurm-rail-width, 0px)',
                top: 'calc(2.5rem + var(--app-banner-offset, 0px))',
            }}
        >
            <div className="bg-[#2d2d30] rounded-lg shadow-2xl w-[420px] p-6">
                {(isConnecting || isSuccess) && (
                    <>
                        <div className="flex items-center gap-3 mb-4">
                            {isConnecting ? (
                                <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                            ) : (
                                <span className="text-2xl">✅</span>
                            )}
                            <span className="text-lg font-semibold text-gray-300">
                                {isConnecting ? '正在连接...' : '连接成功'}
                            </span>
                            {isConnecting && (
                                <span className="text-sm text-gray-500 ml-auto">
                                    {formatTime(elapsed)}
                                </span>
                            )}
                        </div>

                        {renderStepList()}

                        {isConnecting && (
                            <button
                                onClick={onCancel}
                                className="mt-4 w-full py-2 bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded text-sm transition-colors"
                            >
                                取消连接
                            </button>
                        )}
                    </>
                )}

                {isError && (
                    <>
                        <div className="flex items-center gap-3 mb-4">
                            <span className="text-2xl">❌</span>
                            <span className="text-lg font-semibold text-red-400">连接失败</span>
                        </div>
                        <p className="text-gray-400 text-sm mb-4 whitespace-pre-wrap">
                            {displayError}
                        </p>
                        <button
                            onClick={onCancel}
                            className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm transition-colors"
                        >
                            确定
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

export default ConnectionModal;
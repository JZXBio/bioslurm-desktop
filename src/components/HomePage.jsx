import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import useServerStore from '../store/serverStore';
import BioSlurmOrbitLogo, { ORBIT_FEATURES } from './BioSlurmOrbitLogo';
import { PointerIcon } from './icons/System';
import './HomePage.css';

const BOKEH = [
    { left: '14%', top: '28%', size: 5, delay: '-2s', duration: '13s' },
    { left: '24%', top: '72%', size: 3, delay: '-7s', duration: '17s' },
    { left: '39%', top: '18%', size: 4, delay: '-4s', duration: '15s' },
    { left: '58%', top: '76%', size: 6, delay: '-9s', duration: '19s' },
    { left: '72%', top: '22%', size: 4, delay: '-1s', duration: '14s' },
    { left: '83%', top: '61%', size: 3, delay: '-6s', duration: '16s' },
    { left: '91%', top: '33%', size: 5, delay: '-11s', duration: '21s' },
    { left: '48%', top: '48%', size: 3, delay: '-3s', duration: '12s' },
];

function HomePage({ onOpenServerManager, onQuickStart }) {
    const { servers, lastConnectedId } = useServerStore();
    const [activeFeature, setActiveFeature] = useState(0);
    const [orbitPaused, setOrbitPaused] = useState(false);
    const [quickStarting, setQuickStarting] = useState(false);
    const [missionWidth, setMissionWidth] = useState(null);
    const titleLineRef = useRef(null);
    const lastServer = (servers || []).find(
        (server) => String(server.id) === String(lastConnectedId)
    ) || null;

    useLayoutEffect(() => {
        const line = titleLineRef.current;
        if (!line) return undefined;

        const updateWidth = () => {
            const width = Math.ceil(line.getBoundingClientRect().width);
            setMissionWidth((previous) => (previous === width ? previous : width));
        };

        updateWidth();

        const observer = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(updateWidth)
            : null;
        observer?.observe(line);

        window.addEventListener('resize', updateWidth);
        document.fonts?.ready?.then(updateWidth).catch(() => {});

        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', updateWidth);
        };
    }, []);

    useEffect(() => {
        if (orbitPaused) return undefined;
        const timer = window.setInterval(() => {
            setActiveFeature((index) => (index + 1) % ORBIT_FEATURES.length);
        }, 3200);
        return () => window.clearInterval(timer);
    }, [orbitPaused]);

    const handleQuickStart = async () => {
        if (!lastServer || quickStarting) return;
        setQuickStarting(true);
        try {
            await onQuickStart?.(lastServer);
        } finally {
            setQuickStarting(false);
        }
    };

    return (
        <div className="home-page">
            <div className="home-bg" aria-hidden="true">
                <div className="home-poly home-poly-a" />
                <div className="home-poly home-poly-b" />
                <div className="home-poly home-poly-c" />
                <div className="home-poly home-poly-d" />

                <svg className="home-grid" xmlns="http://www.w3.org/2000/svg">
                    <defs>
                        <pattern id="home-hex" width="84" height="72" patternUnits="userSpaceOnUse">
                            <path
                                d="M42 1L83 24V60L42 83L1 60V24L42 1Z"
                                fill="none"
                                stroke="rgba(174, 255, 244, .2)"
                                strokeWidth="1"
                            />
                        </pattern>
                    </defs>
                    <rect width="100%" height="100%" fill="url(#home-hex)" />
                </svg>

                <div className="home-streak home-streak-a" />
                <div className="home-streak home-streak-b" />
                <div className="home-aurora" />
                <div className="home-vignette" />

                {BOKEH.map((dot, i) => (
                    <span
                        key={i}
                        className="home-bokeh"
                        style={{
                            left: dot.left,
                            top: dot.top,
                            width: dot.size,
                            height: dot.size,
                            animationDelay: dot.delay,
                            animationDuration: dot.duration,
                        }}
                    />
                ))}
            </div>

            <div className="home-shell">
                <main className="home-hero">
                    <div className="home-copy">
                        <h1 className="home-title">
                            <span ref={titleLineRef} className="home-title-line">面向生物信息的</span>
                            <span className="home-title-line home-title-accent">Linux 图形桌面</span>
                        </h1>
                        <p className="home-lead">
                            从一台服务器开始，管理远程终端、文件、代码与任务。
                        </p>

                        <div className="home-actions">
                            <button
                                type="button"
                                className="home-cta"
                                onClick={onOpenServerManager}
                            >
                                <span>选择服务器</span>
                                <PointerIcon className="w-4 h-4" />
                            </button>

                            {lastServer && (
                                <button
                                    type="button"
                                    className="home-quickstart"
                                    onClick={handleQuickStart}
                                    disabled={quickStarting}
                                    title={`快速连接 ${lastServer.name || lastServer.host} (${lastServer.host})`}
                                >
                                    <span className="home-quickstart-icon">
                                        <svg viewBox="0 0 24 24" fill="currentColor">
                                            <path d="M8 5v14l11-7z" />
                                        </svg>
                                    </span>
                                    <span className="home-quickstart-copy">
                                        <strong>{quickStarting ? '连接中...' : '快速启动'}</strong>
                                        <span>
                                            {lastServer.name ? `${lastServer.name} · ${lastServer.host}` : lastServer.host}
                                        </span>
                                    </span>
                                </button>
                            )}

                            <span className="home-hint">SSH · SFTP</span>
                        </div>

                        <div
                            className="home-mission"
                            style={missionWidth ? { width: `${missionWidth}px` } : undefined}
                        >
                            <div className="home-mission-label">Introduction</div>
                            <p>
                                BioSlurm 是面向生物信息学的 Linux 可视化工作台，把远程计算环境
                                以桌面方式呈现，让终端、文件、代码、流程与任务在同一个界面中完成；
                                服务器配置、任务记录和流程信息保存在本地数据库中，
                                让分析过程更清晰、更便于回溯。
                            </p>

                            <div className="home-mission-project">
                                <p className="home-project-line">
                                    <b>项目资助：</b>
                                    2024 年“崖州湾”菁英人才项目，SKJC-JYRC-2024-80，中国三亚
                                </p>
                                <p className="home-project-line">
                                    <b>完成单位：</b>
                                    中国热带农业科学院三亚研究院，热带作物生物育种全国重点实验室
                                </p>
                                <p className="home-project-line">
                                    <b>问题咨询：</b>
                                    429362103@qq.com
                                </p>
                                <p className="home-project-line">
                                    <b>GitHub：</b>
                                    <a
                                        className="home-project-link"
                                        href="https://github.com/JZXBio?tab=repositories"
                                        target="_blank"
                                        rel="noreferrer"
                                    >
                                        https://github.com/JZXBio?tab=repositories
                                    </a>
                                </p>
                                <p className="home-project-line">
                                    <b>引用：</b>
                                    暂无
                                </p>
                            </div>
                        </div>
                    </div>

                    <div
                        className="home-visual"
                        onMouseEnter={() => setOrbitPaused(true)}
                        onMouseLeave={() => setOrbitPaused(false)}
                    >
                        <div className="home-emblem">
                            <div className="home-emblem-halo" />
                            <BioSlurmOrbitLogo
                                active={activeFeature}
                                onSelect={setActiveFeature}
                            />
                        </div>

                        <div className="home-feature-panel">
                            <div className="home-feature-panel-head">
                                <span>核心功能</span>
                                <span>{orbitPaused ? '已暂停' : `${String(activeFeature + 1).padStart(2, '0')} / 06`}</span>
                            </div>

                            <div className="home-feature-list">
                                {ORBIT_FEATURES.map((feature, index) => (
                                    <button
                                        key={feature.title}
                                        type="button"
                                        className={`home-feature-chip ${index === activeFeature ? 'is-active' : ''}`}
                                        onClick={() => setActiveFeature(index)}
                                    >
                                        <span className="home-feature-index">
                                            {String(index + 1).padStart(2, '0')}
                                        </span>
                                        <span className="home-feature-name">{feature.title}</span>
                                    </button>
                                ))}
                            </div>

                            <div
                                key={activeFeature}
                                className="home-feature-detail"
                                aria-live="polite"
                            >
                                {ORBIT_FEATURES[activeFeature].desc}
                            </div>
                        </div>
                    </div>
                </main>
            </div>
        </div>
    );
}

export default HomePage;

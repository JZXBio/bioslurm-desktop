
export const ORBIT_FEATURES = [
    { title: '终端', desc: 'SSH 终端，Agent / Exec 双模式。' },
    { title: '文件与传输', desc: '浏览、上传、下载与传输队列。' },
    { title: '代码编辑', desc: 'Monaco / ACE 远程代码编辑。' },
    { title: '软件环境', desc: 'Conda、Python、R、Docker 与 SIF。' },
    { title: '命令流程', desc: '把命令组织成可复用的工作流。' },
    { title: '运行任务', desc: '提交、调度并查看运行结果。' },
];

const HEX = {
    cx: 128,
    cy: 116,
    top: [128, 24],
    upperRight: [207.7, 70],
    lowerRight: [207.7, 162],
    bottom: [128, 208],
    lowerLeft: [48.3, 162],
    upperLeft: [48.3, 70],
};

const SEGMENTS = [
    { points: [HEX.top, HEX.upperLeft], fill: '#89e0cf', centroid: [101, 70] },
    { points: [HEX.lowerLeft, HEX.upperLeft], fill: '#89e0cf', centroid: [75, 116] },
    { points: [HEX.bottom, HEX.lowerLeft], fill: '#ffffff', centroid: [101, 162] },
    { points: [HEX.top, HEX.upperRight], fill: '#ffffff', centroid: [155, 70] },
    { points: [HEX.upperRight, HEX.lowerRight], fill: '#ffffff', centroid: [181, 116] },
    { points: [HEX.lowerRight, HEX.bottom], fill: '#1b9cc7', centroid: [155, 162] },
];

function trianglePath(points) {
    return `M ${HEX.cx} ${HEX.cy} L ${points[0][0]} ${points[0][1]} L ${points[1][0]} ${points[1][1]} Z`;
}

function BioSlurmOrbitLogo({ active = 0, onSelect }) {

    return (
        <svg
            className="orbit-logo"
            viewBox="0 0 256 258"
            role="group"
            aria-label="BioSlurm 六项功能"
        >
            <defs>
                <linearGradient id="orbit-sweep" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#ffffff" stopOpacity="0.02" />
                    <stop offset="44%" stopColor="#eafffb" stopOpacity="0.72" />
                    <stop offset="66%" stopColor="#9bfff1" stopOpacity="0.3" />
                    <stop offset="100%" stopColor="#ffffff" stopOpacity="0.02" />
                </linearGradient>
            </defs>

            <circle
                className="orbit-scan-ring"
                cx={HEX.cx}
                cy={HEX.cy}
                r="103"
                fill="none"
                stroke="rgba(183, 255, 243, .3)"
                strokeWidth="1"
                strokeDasharray="7 18"
            />
            <circle
                cx={HEX.cx}
                cy={HEX.cy}
                r="112"
                fill="none"
                stroke="rgba(183, 255, 243, .08)"
                strokeWidth="1"
            />

            <g className="orbit-hex">
                {SEGMENTS.map((segment, index) => (
                    <g
                        key={index}
                        className={`orbit-segment ${active === index ? 'is-active' : ''}`}
                        onClick={() => onSelect?.(index)}
                        role="button"
                        tabIndex="0"
                        aria-label={ORBIT_FEATURES[index].title}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                onSelect?.(index);
                            }
                        }}
                    >
                        <path
                            d={trianglePath(segment.points)}
                            fill={segment.fill}
                            stroke="#006580"
                            strokeWidth="4"
                            strokeLinejoin="round"
                        />
                        <path
                            className="orbit-segment-light"
                            d={trianglePath(segment.points)}
                            fill="url(#orbit-sweep)"
                        />
                        <title>{ORBIT_FEATURES[index].title}</title>
                    </g>
                ))}
            </g>

            <circle className="orbit-center-dot" cx={HEX.cx} cy={HEX.cy} r="6.5" fill="#ff9f1c" />

            <g className="orbit-leaves">
                <path
                    transform="matrix(1,0,0,-1,148.633,218.1938)"
                    d="M0 0C14.148 10.375 29.475 10.375 33.955 10.139 33.955 7.781 33.012 3.301 31.126-1.179 27.589-9.668 23.58-17.921 15.327-21.694 8.725-24.287 3.773-24.523 2.358-24.995-4.009-26.174-7.074-24.995-10.611-25.702-15.563-26.881-20.515-32.069-20.515-35.134-20.043-31.361-16.978-12.733 0 0"
                    fill="#cef6c4"
                />
                <path
                    transform="matrix(1,0,0,-1,127.8826,250.4984)"
                    d="M0 0C-1.415 2.83-6.131 6.367-10.139 7.31-14.148 8.017-19.571 6.838-26.174 8.017-27.353 8.489-30.182 8.017-36.549 10.611-45.509 14.384-52.583 21.929-54.47 30.89-55.413 35.606-55.177 40.086-55.177 42.444-31.597 45.038-4.009 26.174 0 0"
                    fill="#cef6c4"
                />
                <path
                    transform="matrix(1,0,0,-1,182.5882,208.0544)"
                    d="M0 0C0-2.358-.943-6.838-2.83-11.318-6.367-19.807-10.375-28.06-18.628-31.833-25.231-34.427-30.182-34.663-31.597-35.134-37.964-36.313-41.029-35.134-44.566-35.842-49.518-37.021-54.47-42.208-54.47-45.274-53.998-41.501-50.933-22.873-33.955-10.139-19.807 .236-4.48 .236 0 0Z"
                    fill="none"
                    stroke="#006580"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
                <path
                    transform="matrix(1,0,0,-1,127.8826,250.4984)"
                    d="M0 0C-1.415 2.83-6.131 6.367-10.139 7.31-14.148 8.017-19.571 6.838-26.174 8.017-27.353 8.489-30.182 8.017-36.549 10.611-45.509 14.384-52.583 21.929-54.47 30.89-55.413 35.606-55.177 40.086-55.177 42.444-31.597 45.038-4.009 26.174 0 0Z"
                    fill="none"
                    stroke="#006580"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
                <path
                    transform="matrix(1,0,0,-1,127.8826,250.4984)"
                    d="M0 0C0-.472 .236-.707 .236-1.179"
                    fill="none"
                    stroke="#006580"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
                <path
                    transform="matrix(1,0,0,-1,128.1185,253.328)"
                    d="M0 0V1.651 51.64"
                    fill="none"
                    stroke="#006580"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </g>
        </svg>
    );
}

export default BioSlurmOrbitLogo;

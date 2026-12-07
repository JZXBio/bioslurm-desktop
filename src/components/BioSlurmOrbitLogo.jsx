
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';

export const ORBIT_FEATURES = [
    { get title() { return i18n.t('homePage.features.terminal.title'); }, get desc() { return i18n.t('homePage.features.terminal.desc'); }, titleKey: 'homePage.features.terminal.title', descKey: 'homePage.features.terminal.desc' },
    { get title() { return i18n.t('homePage.features.files.title'); }, get desc() { return i18n.t('homePage.features.files.desc'); }, titleKey: 'homePage.features.files.title', descKey: 'homePage.features.files.desc' },
    { get title() { return i18n.t('homePage.features.code.title'); }, get desc() { return i18n.t('homePage.features.code.desc'); }, titleKey: 'homePage.features.code.title', descKey: 'homePage.features.code.desc' },
    { get title() { return i18n.t('homePage.features.software.title'); }, get desc() { return i18n.t('homePage.features.software.desc'); }, titleKey: 'homePage.features.software.title', descKey: 'homePage.features.software.desc' },
    { get title() { return i18n.t('homePage.features.flow.title'); }, get desc() { return i18n.t('homePage.features.flow.desc'); }, titleKey: 'homePage.features.flow.title', descKey: 'homePage.features.flow.desc' },
    { get title() { return i18n.t('homePage.features.run.title'); }, get desc() { return i18n.t('homePage.features.run.desc'); }, titleKey: 'homePage.features.run.title', descKey: 'homePage.features.run.desc' },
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
    const { t } = useTranslation();

    return (
        <svg
            className="orbit-logo"
            viewBox="0 0 256 258"
            role="group"
            aria-label={t('appShell.logoAria')}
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
                        aria-label={t(ORBIT_FEATURES[index].titleKey)}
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
                        <title>{t(ORBIT_FEATURES[index].titleKey)}</title>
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
                    d="M128.1185 210V253.328"
                    fill="none"
                    stroke="#006580"
                    strokeWidth="4"
                    strokeLinecap="butt"
                    strokeLinejoin="round"
                />
            </g>
        </svg>
    );
}

export default BioSlurmOrbitLogo;

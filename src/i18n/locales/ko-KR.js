export default {
    common: { close: '닫기', refresh: '새로고침', cancel: '취소', confirm: '확인' },
    titleBar: {
        navigate: '탐색',
        selectServer: '서버 선택',
        selectServerHint: '클릭하여 서버를 선택하거나 전환',
        connectedTo: '{{host}} ({{name}})에 연결됨\n마우스 오른쪽 버튼으로 연결 해제',
        currentServer: '현재 서버 {{host}} ({{name}})',
        connectingTo: '{{host}}에 연결 중, 클릭하여 서버 선택 접기',
        fileTransfer: '파일 전송',
        transferProgress: '파일 전송\n진행 중: {{count}}개 작업',
        transferIssues: '\n실패했거나 재개 가능한 작업이 있습니다',
        execMode: 'Exec 모드 사용 중',
    },
    settings: {
        title: '설정',
        menu: { database: '데이터베이스', timezone: '시간대', terminal: '터미널', layout: '레이아웃', update: '업데이트', language: '언어', about: '정보' },
        language: { title: '언어', description: '변경 사항은 즉시 적용되며 이 기기에만 저장됩니다.', label: '표시 언어' },
    },
    serverConfig: {
        title: '서버 매개변수',
        refresh: '새로고침',
        tabs: {
            system: '시스템', network: '네트워크', storage: '스토리지', diskio: '디스크 I/O', processes: '프로세스',
            firewall: '방화벽', slurm: 'Slurm', queue: '현재 큐', slurmConfig: '이 앱용 Slurm 설정',
        },
        sections: { partitionNodes: '파티션 및 노드', gpuAllocation: 'GPU 할당', currentQueue: '현재 큐' },
        queue: { allUsers: '모든 사용자', onlyMe: '나만', running: 'Running', pending: 'Pending', noJobs: '작업 없음', noMine: '내 작업이 없습니다' },
    },
};

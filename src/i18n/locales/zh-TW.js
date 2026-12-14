export default {
    common: { close: '關閉', refresh: '重新整理', cancel: '取消', confirm: '確定' },
    titleBar: {
        navigate: '導覽',
        selectServer: '選擇伺服器',
        selectServerHint: '點擊選擇或切換伺服器',
        connectedTo: '已連線到 {{host}}（{{name}}）\n右鍵可中斷連線',
        currentServer: '目前伺服器 {{host}}（{{name}}）',
        connectingTo: '正在連線 {{host}}，點擊收合伺服器選擇頁',
        fileTransfer: '檔案傳輸',
        transferProgress: '檔案傳輸\n進行中：{{count}} 個工作',
        transferIssues: '\n有失敗或可續傳的工作',
        execMode: '目前為 Exec 模式',
    },
    settings: {
        title: '設定',
        menu: { database: '資料庫', timezone: '時區', terminal: '終端機', layout: '版面', update: '更新', language: '語言', about: '關於' },
        language: { title: '語言', description: '修改後立即生效，僅儲存在本機。', label: '顯示語言' },
    },
    serverConfig: {
        title: '伺服器參數',
        refresh: '重新整理',
        tabs: {
            system: '系統', network: '網路', storage: '儲存', diskio: '磁碟 I/O', processes: '處理程序',
            firewall: '防火牆', slurm: 'Slurm', queue: '目前佇列', slurmConfig: '為本軟體設定 Slurm',
        },
        sections: { partitionNodes: '分割區與節點', gpuAllocation: 'GPU 配置', currentQueue: '目前佇列' },
        queue: { allUsers: '所有使用者', onlyMe: '僅自己', running: 'Running', pending: 'Pending', noJobs: '尚無工作', noMine: '目前沒有自己的工作' },
    },
};

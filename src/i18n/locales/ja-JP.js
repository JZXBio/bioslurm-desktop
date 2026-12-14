export default {
    common: { close: '閉じる', refresh: '更新', cancel: 'キャンセル', confirm: '確認' },
    titleBar: {
        navigate: 'ナビゲート',
        selectServer: 'サーバーを選択',
        selectServerHint: 'クリックしてサーバーを選択または切り替え',
        connectedTo: '{{host}}（{{name}}）に接続中\n右クリックで切断',
        currentServer: '現在のサーバー {{host}}（{{name}}）',
        connectingTo: '{{host}} に接続中。クリックでサーバー選択を閉じる',
        fileTransfer: 'ファイル転送',
        transferProgress: 'ファイル転送\n進行中：{{count}} 件',
        transferIssues: '\n失敗または再開可能なタスクがあります',
        execMode: 'Exec モードです',
    },
    settings: {
        title: '設定',
        menu: { database: 'データベース', timezone: 'タイムゾーン', terminal: 'ターミナル', layout: 'レイアウト', update: 'アップデート', language: '言語', about: 'このアプリについて' },
        language: { title: '言語', description: '変更はすぐに反映され、この端末にのみ保存されます。', label: '表示言語' },
    },
    serverConfig: {
        title: 'サーバーパラメータ',
        refresh: '更新',
        tabs: {
            system: 'システム', network: 'ネットワーク', storage: 'ストレージ', diskio: 'ディスク I/O', processes: 'プロセス',
            firewall: 'ファイアウォール', slurm: 'Slurm', queue: '現在のキュー', slurmConfig: 'このアプリ用 Slurm 設定',
        },
        sections: { partitionNodes: 'パーティションとノード', gpuAllocation: 'GPU 割り当て', currentQueue: '現在のキュー' },
        queue: { allUsers: 'すべてのユーザー', onlyMe: '自分のみ', running: 'Running', pending: 'Pending', noJobs: 'ジョブはありません', noMine: '自分のジョブはありません' },
    },
};

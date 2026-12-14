export default {
    common: { close: 'Закрыть', refresh: 'Обновить', cancel: 'Отмена', confirm: 'Подтвердить' },
    titleBar: {
        navigate: 'Навигация',
        selectServer: 'Выбрать сервер',
        selectServerHint: 'Нажмите, чтобы выбрать или сменить сервер',
        connectedTo: 'Подключено к {{host}} ({{name}})\nПравый клик — отключиться',
        currentServer: 'Текущий сервер {{host}} ({{name}})',
        connectingTo: 'Подключение к {{host}}; нажмите, чтобы свернуть выбор сервера',
        fileTransfer: 'Передача файлов',
        transferProgress: 'Передача файлов\nВ процессе: {{count}} задач',
        transferIssues: '\nЕсть задачи с ошибкой или возможностью возобновления',
        execMode: 'Активен режим Exec',
    },
    settings: {
        title: 'Настройки',
        menu: { database: 'База данных', timezone: 'Часовой пояс', terminal: 'Терминал', layout: 'Макет', update: 'Обновление', language: 'Язык', about: 'О программе' },
        language: { title: 'Язык', description: 'Изменения применяются сразу и сохраняются только на этом устройстве.', label: 'Язык интерфейса' },
    },
    serverConfig: {
        title: 'Параметры сервера',
        refresh: 'Обновить',
        tabs: {
            system: 'Система', network: 'Сеть', storage: 'Хранилище', diskio: 'Дисковый ввод-вывод', processes: 'Процессы',
            firewall: 'Брандмауэр', slurm: 'Slurm', queue: 'Текущая очередь', slurmConfig: 'Slurm для приложения',
        },
        sections: { partitionNodes: 'Разделы и узлы', gpuAllocation: 'Распределение GPU', currentQueue: 'Текущая очередь' },
        queue: { allUsers: 'Все пользователи', onlyMe: 'Только я', running: 'Running', pending: 'Pending', noJobs: 'Нет заданий', noMine: 'Нет ваших заданий' },
    },
};

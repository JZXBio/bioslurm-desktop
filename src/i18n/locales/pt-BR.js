export default {
    common: { close: 'Fechar', refresh: 'Atualizar', cancel: 'Cancelar', confirm: 'Confirmar' },
    titleBar: {
        navigate: 'Navegação',
        selectServer: 'Selecionar servidor',
        selectServerHint: 'Clique para selecionar ou trocar de servidor',
        connectedTo: 'Conectado a {{host}} ({{name}})\nClique com o botão direito para desconectar',
        currentServer: 'Servidor atual {{host}} ({{name}})',
        connectingTo: 'Conectando a {{host}}; clique para recolher a seleção de servidor',
        fileTransfer: 'Transferência de arquivos',
        transferProgress: 'Transferência de arquivos\nEm andamento: {{count}} tarefa(s)',
        transferIssues: '\nHá tarefas com falha ou que podem ser retomadas',
        execMode: 'Modo Exec ativo',
    },
    settings: {
        title: 'Configurações',
        menu: { database: 'Banco de dados', timezone: 'Fuso horário', terminal: 'Terminal', layout: 'Layout', update: 'Atualização', language: 'Idioma', about: 'Sobre' },
        language: { title: 'Idioma', description: 'As alterações entram em vigor imediatamente e são salvas apenas neste dispositivo.', label: 'Idioma da interface' },
    },
    serverConfig: {
        title: 'Parâmetros do servidor',
        refresh: 'Atualizar',
        tabs: {
            system: 'Sistema', network: 'Rede', storage: 'Armazenamento', diskio: 'E/S de disco', processes: 'Processos',
            firewall: 'Firewall', slurm: 'Slurm', queue: 'Fila atual', slurmConfig: 'Slurm para este aplicativo',
        },
        sections: { partitionNodes: 'Partições e nós', gpuAllocation: 'Alocação de GPU', currentQueue: 'Fila atual' },
        queue: { allUsers: 'Todos os usuários', onlyMe: 'Somente eu', running: 'Running', pending: 'Pending', noJobs: 'Nenhum trabalho', noMine: 'Nenhum trabalho seu' },
    },
};

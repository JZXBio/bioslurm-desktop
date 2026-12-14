export default {
    common: { close: 'Cerrar', refresh: 'Actualizar', cancel: 'Cancelar', confirm: 'Confirmar' },
    titleBar: {
        navigate: 'Navegación',
        selectServer: 'Seleccionar servidor',
        selectServerHint: 'Haz clic para seleccionar o cambiar de servidor',
        connectedTo: 'Conectado a {{host}} ({{name}})\nClic derecho para desconectar',
        currentServer: 'Servidor actual {{host}} ({{name}})',
        connectingTo: 'Conectando con {{host}}; haz clic para contraer la selección de servidor',
        fileTransfer: 'Transferencia de archivos',
        transferProgress: 'Transferencia de archivos\nEn curso: {{count}} tarea(s)',
        transferIssues: '\nHay tareas fallidas o reanudables',
        execMode: 'Modo Exec activo',
    },
    settings: {
        title: 'Configuración',
        menu: { database: 'Base de datos', timezone: 'Zona horaria', terminal: 'Terminal', layout: 'Diseño', update: 'Actualización', language: 'Idioma', about: 'Acerca de' },
        language: { title: 'Idioma', description: 'Los cambios se aplican al instante y solo se guardan en este dispositivo.', label: 'Idioma de la interfaz' },
    },
    serverConfig: {
        title: 'Parámetros del servidor',
        refresh: 'Actualizar',
        tabs: {
            system: 'Sistema', network: 'Red', storage: 'Almacenamiento', diskio: 'E/S de disco', processes: 'Procesos',
            firewall: 'Cortafuegos', slurm: 'Slurm', queue: 'Cola actual', slurmConfig: 'Slurm para esta aplicación',
        },
        sections: { partitionNodes: 'Particiones y nodos', gpuAllocation: 'Asignación de GPU', currentQueue: 'Cola actual' },
        queue: { allUsers: 'Todos los usuarios', onlyMe: 'Solo yo', running: 'Running', pending: 'Pending', noJobs: 'Sin trabajos', noMine: 'No tienes trabajos' },
    },
};

export default {
    common: { close: 'Fermer', refresh: 'Actualiser', cancel: 'Annuler', confirm: 'Confirmer' },
    titleBar: {
        navigate: 'Navigation',
        selectServer: 'Sélectionner un serveur',
        selectServerHint: 'Cliquer pour sélectionner ou changer de serveur',
        connectedTo: 'Connecté à {{host}} ({{name}})\nClic droit pour se déconnecter',
        currentServer: 'Serveur actuel {{host}} ({{name}})',
        connectingTo: 'Connexion à {{host}} ; cliquer pour réduire la sélection du serveur',
        fileTransfer: 'Transfert de fichiers',
        transferProgress: 'Transfert de fichiers\nEn cours : {{count}} tâche(s)',
        transferIssues: '\nDes tâches ont échoué ou peuvent être reprises',
        execMode: 'Mode Exec actif',
    },
    settings: {
        title: 'Paramètres',
        menu: { database: 'Base de données', timezone: 'Fuseau horaire', terminal: 'Terminal', layout: 'Disposition', update: 'Mise à jour', language: 'Langue', about: 'À propos' },
        language: { title: 'Langue', description: "Les changements s'appliquent immédiatement et sont enregistrés sur cet appareil.", label: "Langue d'affichage" },
    },
    serverConfig: {
        title: 'Paramètres du serveur',
        refresh: 'Actualiser',
        tabs: {
            system: 'Système', network: 'Réseau', storage: 'Stockage', diskio: 'E/S disque', processes: 'Processus',
            firewall: 'Pare-feu', slurm: 'Slurm', queue: 'File actuelle', slurmConfig: 'Slurm pour cette application',
        },
        sections: { partitionNodes: 'Partitions et nœuds', gpuAllocation: 'Affectation GPU', currentQueue: 'File actuelle' },
        queue: { allUsers: 'Tous les utilisateurs', onlyMe: 'Moi uniquement', running: 'Running', pending: 'Pending', noJobs: 'Aucun job', noMine: 'Aucun job vous appartenant' },
    },
};

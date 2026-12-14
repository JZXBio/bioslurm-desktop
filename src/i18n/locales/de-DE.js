export default {
    common: { close: 'Schließen', refresh: 'Aktualisieren', cancel: 'Abbrechen', confirm: 'Bestätigen' },
    titleBar: {
        navigate: 'Navigation',
        selectServer: 'Server auswählen',
        selectServerHint: 'Klicken, um einen Server auszuwählen oder zu wechseln',
        connectedTo: 'Verbunden mit {{host}} ({{name}})\nRechtsklick zum Trennen',
        currentServer: 'Aktueller Server {{host}} ({{name}})',
        connectingTo: 'Verbindung zu {{host}}; klicken, um die Serverauswahl zu schließen',
        fileTransfer: 'Dateiübertragung',
        transferProgress: 'Dateiübertragung\nIn Bearbeitung: {{count}} Aufgabe(n)',
        transferIssues: '\nFehlgeschlagene oder fortsetzbare Aufgaben vorhanden',
        execMode: 'Exec-Modus aktiv',
    },
    settings: {
        title: 'Einstellungen',
        menu: { database: 'Datenbank', timezone: 'Zeitzone', terminal: 'Terminal', layout: 'Layout', update: 'Update', language: 'Sprache', about: 'Info' },
        language: { title: 'Sprache', description: 'Änderungen wirken sofort und werden nur auf diesem Gerät gespeichert.', label: 'Anzeigesprache' },
    },
    serverConfig: {
        title: 'Serverparameter',
        refresh: 'Aktualisieren',
        tabs: {
            system: 'System', network: 'Netzwerk', storage: 'Speicher', diskio: 'Datenträger-I/O', processes: 'Prozesse',
            firewall: 'Firewall', slurm: 'Slurm', queue: 'Aktuelle Warteschlange', slurmConfig: 'Slurm für diese App',
        },
        sections: { partitionNodes: 'Partitionen & Knoten', gpuAllocation: 'GPU-Zuweisung', currentQueue: 'Aktuelle Warteschlange' },
        queue: { allUsers: 'Alle Benutzer', onlyMe: 'Nur ich', running: 'Running', pending: 'Pending', noJobs: 'Keine Jobs', noMine: 'Keine eigenen Jobs' },
    },
};

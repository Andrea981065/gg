// Testi mostrati nell'app. Le versioni scaricabili sono in public/legal/*.html:
// aggiornare entrambe insieme.

export type LegalDocId = 'privacy' | 'cookie' | 'terms' | 'legal';

export interface LegalSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

export interface LegalDocument {
  id: LegalDocId;
  shortLabel: string;
  title: string;
  subtitle: string;
  updatedAt: string;
  fileUrl: string;
  sections: LegalSection[];
}

export const LEGAL_OWNER = {
  brand: 'CT Enterprise',
  product: 'LeadAtlas Zero',
  email: 'andreone9875@gmail.com',
} as const;

export const LEGAL_DOCUMENTS: LegalDocument[] = [
  {
    id: 'privacy',
    shortLabel: 'Privacy Policy',
    title: 'Informativa sulla Privacy',
    subtitle: 'LeadAtlas Zero · Titolare: CT Enterprise · Email: andreone9875@gmail.com',
    updatedAt: '23 Dicembre 2026',
    fileUrl: '/legal/privacy-policy.html',
    sections: [
      {
        heading: '1. Titolare del trattamento',
        paragraphs: [
          'Il Titolare del trattamento dei dati personali raccolti tramite l’applicazione LeadAtlas Zero è CT Enterprise, contattabile all’indirizzo email andreone9875@gmail.com.',
        ],
      },
      {
        heading: '2. Tipologie di dati trattati',
        paragraphs: [],
        bullets: [
          'Dati tecnici di navigazione e sicurezza (indirizzo IP, tipo di browser, log anti-bot e protezione accessi).',
          'Credenziali di accesso configurate sul server in formato protetto con hash crittografico.',
          'Preferenze di interfaccia (tema cromatico, lingua e scelta sul banner cookie per la sessione corrente).',
          'Dati aziendali e contatti commerciali caricati dall’utente o presenti nel database dimostrativo interno.',
        ],
      },
      {
        heading: '3. Finalità e base giuridica',
        paragraphs: [
          'I dati sono trattati ai sensi del Regolamento (UE) 2016/679 (GDPR) per erogare il servizio (art. 6.1.b), proteggere l’infrastruttura (art. 6.1.f), rispettare eventuali obblighi di legge (art. 6.1.c) e gestire preferenze opzionali su consenso dell’utente (art. 6.1.a).',
        ],
      },
      {
        heading: '4. Conservazione dei dati',
        paragraphs: [
          'I dati di sessione e il consenso cookie vengono conservati per il tempo necessario alla sessione di utilizzo. I 300 lead dimostrativi precaricati sono interamente sintetici e non contengono dati personali reali.',
        ],
      },
      {
        heading: '5. Diritti dell’interessato',
        paragraphs: [
          'Ai sensi degli artt. 15–22 GDPR puoi richiedere accesso, rettifica, cancellazione, limitazione, portabilità o opposizione al trattamento scrivendo a andreone9875@gmail.com. Resta salvo il diritto di reclamo al Garante per la protezione dei dati personali (www.garanteprivacy.it).',
        ],
      },
    ],
  },
  {
    id: 'cookie',
    shortLabel: 'Cookie Policy',
    title: 'Cookie Policy',
    subtitle: 'LeadAtlas Zero · Titolare: CT Enterprise · Email: andreone9875@gmail.com',
    updatedAt: '23 Dicembre 2026',
    fileUrl: '/legal/cookie-policy.html',
    sections: [
      {
        heading: '1. Cosa sono i cookie e lo storage locale',
        paragraphs: [
          'Cookie, sessionStorage e localStorage sono strumenti salvati nel browser per garantire funzionamento tecnico, sicurezza della sessione e memorizzazione delle preferenze espresse.',
        ],
      },
      {
        heading: '2. Richiesta di consenso ad ogni nuova visita',
        paragraphs: [
          'LeadAtlas Zero non attiva cookie di profilazione pubblicitaria né tracker di terze parti prima della scelta dell’utente. Ad ogni nuova visita viene mostrato il banner obbligatorio prima dell’accesso.',
        ],
      },
      {
        heading: '3. Categorie utilizzate',
        paragraphs: [],
        bullets: [
          'Tecnici ed essenziali (sempre attivi): gestione sessione autenticata, sicurezza anti-bot e memorizzazione temporanea del consenso espresso nella visita corrente.',
          'Preferenze interfaccia (opzionali): tema cromatico/orario e impostazioni visive locali.',
          'Profilazione e marketing: non utilizzati.',
        ],
      },
      {
        heading: '4. Revoca e gestione',
        paragraphs: [
          'Puoi modificare le preferenze in qualsiasi momento dal link “Preferenze cookie” nell’applicazione oppure cancellando i dati del sito dalle impostazioni del browser. Per richieste: andreone9875@gmail.com.',
        ],
      },
    ],
  },
  {
    id: 'terms',
    shortLabel: 'Termini e Condizioni',
    title: 'Termini e Condizioni d’Uso',
    subtitle: 'LeadAtlas Zero · Gestore: CT Enterprise · Email: andreone9875@gmail.com',
    updatedAt: '23 Dicembre 2026',
    fileUrl: '/legal/termini-e-condizioni.html',
    sections: [
      {
        heading: '1. Oggetto del servizio',
        paragraphs: [
          'LeadAtlas Zero, gestito da CT Enterprise, è una piattaforma software per la ricerca, l’organizzazione e l’analisi di lead B2B, gestione bozze email e attività commerciali.',
        ],
      },
      {
        heading: '2. Pacchetto dimostrativo di 300 lead',
        paragraphs: [
          'Quando il database è vuoto, l’applicazione carica automaticamente 300 schede B2B dimostrative con recapiti interamente fittizi (domini .example e numeri sintetici), pensate solo per testare il software.',
        ],
      },
      {
        heading: '3. Responsabilità e uso lecito',
        paragraphs: [],
        bullets: [
          'È vietato usare il software per spam, attività illecite o violazione di diritti di terzi.',
          'L’utente che carica o contatta aziende reali deve verificare la propria base giuridica ai sensi del GDPR e della normativa locale applicabile.',
          'Le credenziali vanno custodite in modo riservato e non condivise con soggetti non autorizzati.',
        ],
      },
      {
        heading: '4. Limitazione di responsabilità',
        paragraphs: [
          'Il servizio è fornito “così com’è”. CT Enterprise adotta buone pratiche di sicurezza ma non risponde di interruzioni di rete esterne o usi impropri da parte dell’utente.',
        ],
      },
      {
        heading: '5. Contatti',
        paragraphs: [
          'Per assistenza o segnalazioni: andreone9875@gmail.com.',
        ],
      },
    ],
  },
  {
    id: 'legal',
    shortLabel: 'Note Legali',
    title: 'Note Legali e Conformità GDPR',
    subtitle: 'LeadAtlas Zero · Gestore: CT Enterprise · Email: andreone9875@gmail.com',
    updatedAt: '23 Dicembre 2026',
    fileUrl: '/legal/note-legali-gdpr.html',
    sections: [
      {
        heading: '1. Dati del titolare',
        paragraphs: [
          'Titolare / Gestore: CT Enterprise',
          'Applicazione: LeadAtlas Zero',
          'Email ufficiale: andreone9875@gmail.com',
          'Sede legale e P.IVA: disponibili su richiesta o integrabili prima del rilascio commerciale pubblico.',
        ],
      },
      {
        heading: '2. Proprietà intellettuale',
        paragraphs: [
          'Interfaccia, testi e struttura applicativa di LeadAtlas Zero appartengono a CT Enterprise o ai rispettivi legittimi titolari. È vietata qualsiasi copia non autorizzata.',
        ],
      },
      {
        heading: '3. Misure tecniche di sicurezza',
        paragraphs: [
          'Il sistema adotta hash crittografici per le password, sessioni protette lato server, blocco progressivo dei tentativi falliti e filtro anti-bot.',
        ],
      },
      {
        heading: '4. Avvertenza',
        paragraphs: [
          'Questa documentazione costituisce una base operativa completa per il progetto. Prima della distribuzione commerciale su larga scala si raccomanda di integrare ragione sociale, sede e P.IVA/REA e sottoporre i testi a revisione legale finale.',
        ],
      },
    ],
  },
];

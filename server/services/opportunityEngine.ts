import type {
  LeadScoreBreakdown,
  OpportunityRecommendation,
  PresenceCategory,
  WebsiteScoreBreakdown,
} from '../../src/types.ts';

function getCountryMarketMultiplier(country: string, city = ''): number {
  const geo = `${country} ${city}`.toLowerCase();
  if (/svizzera|switzerland|zurigo|zurich|ginevra|geneva|lugano|zug|basilea|basel|losanna|lausanne|monaco|montecarlo|lussemburgo|luxembourg/.test(geo)) {
    return 1.45;
  }
  if (/usa|united states|stati uniti|new york|san francisco|boston|seattle|austin|los angeles|miami|norway|norvegia|oslo|singapore|emirati|uae|dubai|abu dhabi|uk|united kingdom|regno unito|londra|london|edinburgh|edimburgo/.test(geo)) {
    return 1.35;
  }
  if (/germany|germania|monaco di baviera|munich|francoforte|frankfurt|amburgo|hamburg|stoccarda|stuttgart|dusseldorf|düsseldorf|france|francia|parigi|paris|nizza|nice|lione|lyon|netherlands|olanda|paesi bassi|amsterdam|rotterdam|austria|vienna|wien|salisburgo|belgium|belgio|bruxelles|brussels|anversa|sweden|svezia|stoccolma|stockholm|denmark|danimarca|copenaghen|copenhagen|finland|finlandia|helsinki|ireland|irlanda|dublino|dublin|canada|toronto|vancouver|australia|sydney|melbourne|nuova zelanda|new zealand|auckland|giappone|japan|tokyo|osaka|corea|korea|seul|seoul|milano|milan|bolzano|bergamo|brescia|verona|bologna|firenze|torino|roma|venezia|monza/.test(geo)) {
    return 1.25;
  }
  if (/italia|italy|spain|spagna|madrid|barcellona|bilbao|portugal|portogallo|lisbona/.test(geo)) {
    return 1.05;
  }
  if (/greece|grecia|poland|polonia|repubblica ceca|czech|praga|romania/.test(geo)) {
    return 0.85;
  }
  if (/kenya|nairobi|peru|perù|lima|colombia|bogot|vietnam|ho chi minh|india|bengaluru|brazil|brasile|mexico|messico|argentina|cile|chile|marocco|morocco|thailand|thailandia|turkey|turchia|sudafrica|south africa/.test(geo)) {
    return 0.6;
  }
  return 1.0;
}

function getMarketWealthBonus(country?: string, city?: string): number {
  const mult = getCountryMarketMultiplier(country || '', city || '');
  if (mult >= 1.35) return 3;
  if (mult >= 1.2) return 2;
  if (mult >= 1.0) return 0;
  if (mult >= 0.8) return -2;
  return -4;
}

function roundPrice(val: number): number {
  return Math.round(val / 50) * 50;
}

export function evaluateOpportunityAndPricing(input: {
  name: string;
  category: string;
  sector: string;
  country: string;
  city?: string;
  presenceCategory: PresenceCategory;
  websiteScore: number | null;
  breakdown: WebsiteScoreBreakdown | null;
  issues: string[];
  estimatedSize?: string;
}): OpportunityRecommendation {
  const sectorLower = `${input.category} ${input.sector}`.toLowerCase();
  const mult = getCountryMarketMultiplier(input.country, input.city || '');

  const isHospitality = /hotel|b&b|bed_and_breakfast|guest_house|resort|hostel|alloggio|affittacamere/.test(sectorLower);
  const isFood = /ristorante|restaurant|pizzeria|bar|cafe|trattoria|osteria|pub|bakery|pasticceria/.test(sectorLower);
  const isBeautyFitness = /parrucchiere|hairdresser|estetico|beauty|barber|palestra|gym|fitness|spa/.test(sectorLower);
  const isMedical = /dentist|dentistico|medico|clinic|doctor|fisioterapia|veterinar/.test(sectorLower);
  const isRealEstate = /immobiliare|estate_agent|real_estate/.test(sectorLower);
  const isRetail = /negozio|shop|boutique|retail|abbigliamento|elettronica|gioielleria|store/.test(sectorLower);
  const isTrades = /officina|car_repair|idraulico|plumber|elettricista|electrician|edile|construction|artigian/.test(sectorLower);
  const isProfessional = /legale|lawyer|commercialista|accountant|scuola|school|autoscuola|driving_school|consulenza/.test(sectorLower);

  const features: string[] = [];
  let recommendedCategory: OpportunityRecommendation['recommendedCategory'] = 'new_website';
  let recommendedService = 'Sito web professionale';
  let baseMin = 800;
  let baseMax = 1500;
  let timeline = '2–3 settimane';
  let rationale = '';
  let appOpportunity: OpportunityRecommendation['appOpportunity'] = undefined;

  // Case 1: No website or Social-only (Category A or B)
  if (input.presenceCategory === 'A' || input.presenceCategory === 'B') {
    recommendedCategory = 'new_website';

    if (isHospitality) {
      recommendedService = 'Sito web multilingua con motore prenotazioni';
      baseMin = 1500;
      baseMax = 3000;
      timeline = '3–5 settimane';
      features.push('Presentazione camere e tariffe', 'Modulo prenotazione diretta', 'Galleria fotografica', 'Supporto multilingua', 'Mappa e contatti rapidi');
      appOpportunity = {
        needed: true,
        type: 'Sistema di prenotazione diretta & gestione disponibilità',
        reason: 'Le strutture ricettive senza sito dipendono dalle commissioni OTA; un booking diretto riduce i costi di intermediazione.',
      };
      rationale = 'Attività ricettiva priva di sito ufficiale proprietario: alta opportunità di disintermediazione tramite booking diretto e multilingua.';
    } else if (isRealEstate) {
      recommendedService = 'Portale immobiliare con catalogo e filtri';
      baseMin = 2000;
      baseMax = 4500;
      timeline = '4–6 settimane';
      features.push('Catalogo immobili ricercabile', 'Filtri zona/prezzo/tipologia', 'Schede immobile con planimetrie', 'Richiesta appuntamento');
      appOpportunity = {
        needed: true,
        type: 'Portale clienti e gestione richieste immobili',
        reason: 'Un\'agenzia immobiliare beneficia di ricerca filtrata e gestione centralizzata degli appuntamenti.',
      };
      rationale = 'Agenzia immobiliare priva di sito web: necessario catalogo dinamico per acquisire mandati e contatti diretti.';
    } else if (isFood) {
      recommendedService = 'Sito web professionale con menu digitale e prenotazioni';
      baseMin = 800;
      baseMax = 1500;
      timeline = '2–3 settimane';
      features.push('Menu digitale consultabile da smartphone', 'Modulo prenotazione tavolo', 'Galleria piatti e locale', 'Orari, mappa e click-to-call');
      rationale = 'Attività di ristorazione senza sito web proprio (o solo social): un sito con menu mobile e prenotazione tavolo converte le ricerche locali.';
    } else if (isBeautyFitness || isMedical) {
      recommendedService = 'Sito web con sistema appuntamenti online';
      baseMin = 1000;
      baseMax = 2000;
      timeline = '2–4 settimane';
      features.push('Presentazione servizi e listino/prestazioni', 'Richiesta o prenotazione appuntamento', 'Schede staff/specialisti', 'Contatti WhatsApp e mappa');
      appOpportunity = {
        needed: true,
        type: 'Web app prenotazione appuntamenti & promemoria',
        reason: 'Settore ad alta frequenza di appuntamenti ricorrenti dove la prenotazione autonoma riduce le chiamate al desk.',
      };
      rationale = 'Studio o centro servizi senza sito web: la prenotazione online e la chiarezza dei servizi generano acquisizione continua.';
    } else if (isRetail) {
      recommendedService = 'Sito catalogo prodotti / E-commerce iniziale';
      baseMin = 1500;
      baseMax = 3500;
      timeline = '3–5 settimane';
      features.push('Vetrina catalogo prodotti', 'Schede articolo con disponibilità', 'Modulo ordine o e-commerce leggero', 'Integrazione ritiro in negozio');
      rationale = 'Attività commerciale senza vetrina web: un catalogo online o e-commerce amplia il raggio oltre il solo passaggio fisico.';
    } else if (isTrades) {
      recommendedService = 'Sito vetrina locale con richiesta preventivo';
      baseMin = 500;
      baseMax = 900;
      timeline = '1–2 settimane';
      features.push('Elenco interventi e zone coperte', 'Pulsante chiamata immediata', 'Modulo richiesta preventivo con foto', 'Recensioni e certificazioni');
      rationale = 'Attività artigiana/tecnica senza sito: sufficiente un sito semplice, veloce e focalizzato su urgenze e preventivi locali.';
    } else if (isProfessional) {
      recommendedService = 'Sito istituzionale professionale';
      baseMin = 800;
      baseMax = 1500;
      timeline = '2–3 settimane';
      features.push('Aree di competenza dettagliate', 'Profilo professionisti', 'Modulo richiesta consulenza', 'Informativa GDPR e sede');
      rationale = 'Studio professionale o scuola priva di sito web: la credibilità online richiede presenza istituzionale chiara.';
    } else {
      recommendedService = 'Sito web aziendale semplice';
      baseMin = 500;
      baseMax = 1000;
      timeline = '2 settimane';
      features.push('Presentazione attività e servizi', 'Modulo di contatto', 'Mappa interattiva e orari', 'Ottimizzazione mobile e SEO locale');
      rationale = 'Attività non presente con un proprio dominio: un sito chiaro migliora visibilità su motori di ricerca e fiducia dei clienti.';
    }
  } else if (input.presenceCategory === 'H') {
    // Uncertain / manual check
    recommendedCategory = 'new_website';
    recommendedService = 'Verifica presenza digitale e proposta sito/aggiornamento';
    baseMin = 500;
    baseMax = 1200;
    timeline = '2–3 settimane';
    features.push('Verifica manuale dominio', 'Audit tecnico iniziale', 'Proposta mirata post-verifica');
    rationale = 'Situazione digitale incerta o sito non raggiungibile automaticamente: necessaria breve verifica manuale prima dell\'offerta.';
  } else {
    // Website exists (C, D, E, F, G)
    const score = input.websiteScore ?? 60;
    const bd = input.breakdown;

    if (input.presenceCategory === 'C' && score >= 81) {
      // Good website - check if operational app opportunity exists, otherwise light improvements
      if (isHospitality && bd && !bd.hasBookingSystem) {
        recommendedCategory = 'custom_app';
        recommendedService = 'Sistema prenotazione diretta integrato';
        baseMin = 1500;
        baseMax = 3500;
        timeline = '3–4 settimane';
        features.push('Motore prenotazione camere senza commissioni', 'Calendario disponibilità', 'Conferma automatica email');
        appOpportunity = {
          needed: true,
          type: 'Booking engine proprietario',
          reason: 'Sito visivamente valido ma privo di modulo di prenotazione diretta rilevabile.',
        };
        rationale = 'Sito esistente di buona qualità ma senza sistema di prenotazione diretta rilevato.';
      } else if ((isBeautyFitness || isMedical) && bd && !bd.hasBookingSystem) {
        recommendedCategory = 'custom_app';
        recommendedService = 'Web app prenotazione appuntamenti';
        baseMin = 1200;
        baseMax = 2800;
        timeline = '3–4 settimane';
        features.push('Agenda online per clienti', 'Gestione servizi e durate', 'Notifiche appuntamento');
        appOpportunity = {
          needed: true,
          type: 'Portale appuntamenti',
          reason: 'Il sito non espone un flusso di prenotazione digitale autonomo.',
        };
        rationale = 'Presenza web discreta/buona ma migliorabile con gestione automatizzata degli appuntamenti.';
      } else if (bd?.costReductionOpportunity) {
        recommendedCategory = 'cost_reduction';
        recommendedService = 'Ottimizzazione sito & taglio costi di mantenimento';
        baseMin = 600;
        baseMax = 1400;
        timeline = '1–2 settimane';
        features.push(
          `Migrazione da ${bd.detectedPlatform || 'stack attuale oneroso'} a soluzione veloce a basso costo`,
          'Eliminazione canoni mensili superflui, plugin pesanti o commissioni',
          'Riduzione spese annuali di hosting e manutenzione'
        );
        rationale = bd.costReductionNote || 'Sito attivo ma appesantito da costi di piattaforma o manutenzione riducibili.';
      } else {
        recommendedCategory = 'restyling';
        recommendedService = 'Piccole ottimizzazioni SEO e conversione';
        baseMin = 150;
        baseMax = 350;
        timeline = '3–5 giorni';
        features.push('Ottimizzazione meta tag SEO', 'Miglioramento call-to-action', 'Ottimizzazione velocità risorse');
        rationale = 'Sito già moderno e funzionale: eventuali interventi limitati a rifiniture SEO o conversione.';
      }
    } else if (score <= 35 || input.presenceCategory === 'E') {
      recommendedCategory = 'restyling';
      recommendedService = 'Ricostruzione avanzata e messa in sicurezza';
      baseMin = 1800;
      baseMax = 3800;
      timeline = '3–5 settimane';
      features.push('Nuova architettura moderna e sicura HTTPS', 'Design responsive mobile-first', 'Ottimizzazione velocità', 'Moduli contatto e SEO tecnico');
      rationale = `Sito con criticità tecniche o punteggio molto basso (${score}/100): consigliata ricostruzione completa anziché patch parziali.`;
    } else if (score <= 55 || input.presenceCategory === 'D' || input.presenceCategory === 'F') {
      recommendedCategory = 'restyling';
      recommendedService = 'Restyling professionale e ottimizzazione mobile';
      baseMin = 1000;
      baseMax = 2200;
      timeline = '2–4 settimane';
      features.push('Restyling grafico moderno', 'Adattamento completo smartphone e tablet', 'Call-to-action e contatti chiari', 'Ottimizzazione prestazioni');
      if (isHospitality || isBeautyFitness || isMedical) {
        appOpportunity = {
          needed: true,
          type: 'Modulo prenotazioni integrato nel restyling',
          reason: 'Durante il restyling è conveniente integrare un flusso di prenotazione digitale.',
        };
      }
      rationale = `Sito esistente datato o non ottimizzato per smartphone (${score}/100): il restyling migliora immagine e conversioni mobile.`;
    } else {
      // Score 56–80 (Category G or improvable)
      if (bd?.costReductionOpportunity) {
        recommendedCategory = 'cost_reduction';
        recommendedService = 'Modernizzazione & riduzione costi di mantenimento';
        baseMin = 700;
        baseMax = 1500;
        timeline = '1–3 settimane';
        features.push(
          'Miglioramento layout mobile e velocità',
          `Sostituzione stack costoso (${bd.detectedPlatform || 'CMS/builder'}) per tagliare i costi fissi`,
          'Aggiunta moduli contatto/prenotazione diretta senza commissioni'
        );
        rationale = `Sito migliorabile (${score}/100) con margine concreto per abbattere costi ricorrenti di piattaforma e manutenzione.`;
      } else {
        recommendedCategory = 'restyling';
        recommendedService = 'Modernizzazione funzionale e UX';
        baseMin = 600;
        baseMax = 1200;
        timeline = '1–3 settimane';
        features.push('Aggiornamento layout e leggibilità', 'Aggiunta moduli contatto/preventivo', 'Miglioramento SEO on-page');
        if (isRetail && bd && !bd.hasEcommerce) {
          features.push('Integrazione catalogo/vendita online');
          baseMin = 1200;
          baseMax = 2500;
        }
        rationale = `Sito discreto (${score}/100) ma con carenze funzionali o di esperienza utente verificabili.`;
      }
    }
  }

  return {
    recommendedCategory,
    recommendedService,
    priceMinEur: roundPrice(baseMin * mult),
    priceMaxEur: roundPrice(baseMax * mult),
    timeline,
    rationale,
    suggestedFeatures: features,
    appOpportunity,
  };
}

export function computeLeadScore(input: {
  presenceCategory: PresenceCategory;
  websiteScore: number | null;
  websiteUrl?: string;
  isHttps?: boolean;
  hasViewportMeta?: boolean;
  issues?: string[];
  sector: string;
  email: string;
  phone: string;
  ownerName?: string;
  facebookUrl: string;
  instagramUrl: string;
  contactFormUrl: string;
  priceMaxEur: number;
  address: string;
  city: string;
  country?: string;
  appNeeded?: boolean;
  costReductionOpportunity?: boolean;
}): LeadScoreBreakdown {
  const trimmedWebsite = String(input.websiteUrl || '').trim();
  const hasWebsite =
    input.presenceCategory !== 'B' &&
    (Boolean(trimmedWebsite) || ['C', 'D', 'E', 'F', 'G'].includes(input.presenceCategory));

  // 1. Presenza Sito Web & Criticità Evidenti / Facilità Vendita (0-40)
  // Regola chiave: siti esistenti vecchi, rotti, non HTTPS, non mobile o onerosi
  // hanno priorità superiore alle aziende prive di sito (Cat. A / B).
  // Il controllo GDPR resta visibile ma NON influisce sul punteggio né sulla posizione.
  let siteEase = 12;
  let urgentFlawsCount = 0;

  if (hasWebsite) {
    let base = 12;
    if (input.presenceCategory === 'E') base = 32;
    else if (input.presenceCategory === 'F') base = 30;
    else if (input.presenceCategory === 'D') base = 28;
    else if (input.presenceCategory === 'G') base = 25;
    else if (input.presenceCategory === 'H') base = 22;
    else if (input.presenceCategory === 'C') {
      base = input.costReductionOpportunity ? 24 : input.appNeeded ? 22 : 12;
    }

    const joinedIssues = (input.issues || []).join(' ').toLowerCase();
    const isHttpInsecure =
      input.isHttps === false ||
      /^http:\/\//i.test(trimmedWebsite) ||
      /protocollo\s+https\s+non\s+attivo/i.test(joinedIssues);
    const isMobileWeak =
      input.hasViewportMeta === false ||
      input.presenceCategory === 'F' ||
      /non\s+ottimizzata?\s+per\s+smartphone|viewport/i.test(joinedIssues);
    const hasLowWebScore = input.websiteScore !== null && input.websiteScore <= 55;
    const hasVeryLowWebScore = input.websiteScore !== null && input.websiteScore <= 35;

    let bonus = 0;
    if (isHttpInsecure) {
      bonus += 5;
      urgentFlawsCount += 1;
    }
    if (isMobileWeak) {
      bonus += 5;
      urgentFlawsCount += 1;
    }
    if (input.costReductionOpportunity) {
      bonus += 5;
      urgentFlawsCount += 1;
    }
    if (hasLowWebScore) {
      bonus += 4;
      if (hasVeryLowWebScore) bonus += 3;
      urgentFlawsCount += 1;
    }

    siteEase = Math.min(40, base + bonus);
  } else {
    // Aziende senza sito (A) o solo su social (B): subordinate ai siti con criticità evidenti
    if (input.presenceCategory === 'B') siteEase = 24;
    else if (input.presenceCategory === 'A') siteEase = 21;
    else siteEase = 18;
  }

  // 2. Contatto Diretto per Chiudere Subito (0-25)
  let contactability = 0;
  if (input.phone) contactability += 11;
  if (input.email) contactability += 8;
  if (String(input.ownerName || '').trim()) contactability += 2;
  if (input.contactFormUrl) contactability += 2;
  else if (!input.email && (input.facebookUrl || input.instagramUrl)) contactability += 2;
  if (input.city && input.address) contactability += 2;
  else if (input.city) contactability += 1;
  contactability = Math.min(25, contactability);

  // 3. Settore Locale ad Alta Domanda & Margine Rapido (0-20)
  const s = input.sector.toLowerCase();
  let sectorFit = 10;
  if (
    /hotel|b&b|ristorante|restaurant|pizzeri|bar|cafe|trattoria|dentist|medico|clinic|immobiliare|estate|parrucchiere|estet|palestra|fitness|spa|officina|idraulico|elettricista|edile|artigian/.test(
      s
    )
  ) {
    sectorFit = 20;
  } else if (/negozio|shop|boutique|retail|legale|lawyer|commercialista|scuola|autoscuola/.test(s)) {
    sectorFit = 15;
  }

  // 4. Budget, Prezzo & Risparmio Costi Ricorrenti (0-15)
  let projectValue = 8;
  if (input.costReductionOpportunity) {
    projectValue = 15;
  } else if (input.appNeeded || input.priceMaxEur >= 1200) {
    projectValue = 15;
  } else if (input.priceMaxEur >= 800) {
    projectValue = 12;
  } else if (input.priceMaxEur >= 400) {
    projectValue = 10;
  }

  const wealthAdjustment = getMarketWealthBonus(input.country, input.city);
  const total = Math.min(
    100,
    Math.max(0, siteEase + contactability + sectorFit + projectValue + wealthAdjustment)
  );

  let tier = 'Bassa priorità';
  if (total > 95) tier = 'Super Speciale A+ (>95)';
  else if (total >= 90) tier = 'Opportunità prioritaria';
  else if (total >= 75) tier = 'Opportunità molto interessante';
  else if (total >= 60) tier = 'Opportunità interessante';
  else if (total >= 40) tier = 'Opportunità secondaria';

  return {
    webGap: siteEase,
    siteEase,
    contactability,
    sectorFit,
    projectValue,
    dataCompleteness: 0,
    hasWebsite,
    urgentFlawsCount,
    total,
    tier,
  };
}

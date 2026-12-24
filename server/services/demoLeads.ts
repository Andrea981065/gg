import fs from 'node:fs';
import path from 'node:path';
import { db, getSetting, logOperation, setSetting } from '../db.ts';
import type { PresenceCategory, SiteGdprStatus } from '../../src/types.ts';

export const DEMO_SEED_FLAG_KEY = 'demo_leads_300_seeded_v1';
export const DEMO_SEED_SOURCE = 'Demo Seed (LeadAtlas)';
export const DEMO_LEADS_JSON_PATH = path.resolve(process.cwd(), 'data', 'demo_leads_300.json');

interface CountrySeedConfig {
  country: string;
  count: number;
  phonePrefix: string;
  tld: string;
  cities: Array<{ city: string; region: string; postal: string; lat: number; lon: number; street: string }>;
  prefixes: string[];
  suffixes: string[];
}

interface CategorySeedConfig {
  category: string;
  sector: string;
  serviceNew: string;
  serviceRestyle: string;
  priceMin: number;
  priceMax: number;
  timeline: string;
  terms: string[];
}

export interface DemoLeadSeedRow {
  id: string;
  dedup_key: string;
  name: string;
  category: string;
  sector: string;
  country: string;
  region: string;
  city: string;
  postal_code: string;
  address: string;
  lat: number;
  lon: number;
  estimated_size: string;
  source: string;
  source_ref: string;
  website_url: string;
  domain: string;
  presence_category: PresenceCategory;
  website_score: number | null;
  score_breakdown_json: string;
  issues_json: string;
  opportunities_json: string;
  recommended_service: string;
  recommended_category: string;
  price_min_eur: number;
  price_max_eur: number;
  estimated_timeline: string;
  lead_score: number;
  lead_score_breakdown_json: string;
  email: string;
  phone: string;
  contact_form_url: string;
  facebook_url: string;
  instagram_url: string;
  linkedin_url: string;
  contact_source: string;
  contact_verified_at: string;
  crm_status: string;
  do_not_contact: number;
  notes: string;
  ai_summary: string;
  last_analyzed_at: string;
  website_checked_at: string;
  site_gdpr_status: SiteGdprStatus;
  site_gdpr_checked_at: string;
  created_at: string;
  updated_at: string;
}

const COUNTRY_CONFIGS: CountrySeedConfig[] = [
  {
    country: 'Italia',
    count: 90,
    phonePrefix: '+39',
    tld: 'it',
    cities: [
      { city: 'Milano', region: 'Lombardia', postal: '20121', lat: 45.4642, lon: 9.19, street: 'Via Brera' },
      { city: 'Roma', region: 'Lazio', postal: '00186', lat: 41.9028, lon: 12.4964, street: 'Via del Corso' },
      { city: 'Torino', region: 'Piemonte', postal: '10121', lat: 45.0703, lon: 7.6869, street: 'Via Roma' },
      { city: 'Bologna', region: 'Emilia-Romagna', postal: '40121', lat: 44.4949, lon: 11.3426, street: 'Via Indipendenza' },
      { city: 'Firenze', region: 'Toscana', postal: '50123', lat: 43.7696, lon: 11.2558, street: 'Via Tornabuoni' },
      { city: 'Napoli', region: 'Campania', postal: '80132', lat: 40.8518, lon: 14.2681, street: 'Via Chiaia' },
      { city: 'Verona', region: 'Veneto', postal: '37121', lat: 45.4384, lon: 10.9916, street: 'Via Mazzini' },
      { city: 'Padova', region: 'Veneto', postal: '35122', lat: 45.4064, lon: 11.8768, street: 'Via Roma' },
      { city: 'Genova', region: 'Liguria', postal: '16121', lat: 44.4056, lon: 8.9463, street: 'Via XX Settembre' },
      { city: 'Bari', region: 'Puglia', postal: '70121', lat: 41.1171, lon: 16.8719, street: 'Via Sparano' },
    ],
    prefixes: ['Aurea', 'Brera', 'Cortina', 'Navigli', 'Solaria', 'Verdi', 'San Marco', 'Bellavista', 'Monti', 'Futura'],
    suffixes: ['Studio', 'Group', 'Centro', 'Atelier', 'Partner', 'Italia', 'Lab', 'Servizi', 'Point'],
  },
  {
    country: 'USA',
    count: 55,
    phonePrefix: '+1',
    tld: 'com',
    cities: [
      { city: 'New York', region: 'NY', postal: '10001', lat: 40.7128, lon: -74.006, street: 'W 28th St' },
      { city: 'Miami', region: 'FL', postal: '33131', lat: 25.7617, lon: -80.1918, street: 'Brickell Ave' },
      { city: 'Austin', region: 'TX', postal: '78701', lat: 30.2672, lon: -97.7431, street: 'Congress Ave' },
      { city: 'Chicago', region: 'IL', postal: '60601', lat: 41.8781, lon: -87.6298, street: 'N Michigan Ave' },
      { city: 'Los Angeles', region: 'CA', postal: '90012', lat: 34.0522, lon: -118.2437, street: 'Sunset Blvd' },
      { city: 'Boston', region: 'MA', postal: '02108', lat: 42.3601, lon: -71.0589, street: 'Beacon St' },
    ],
    prefixes: ['Harbor', 'Beacon', 'Summit', 'Atlas', 'Oakline', 'Westside', 'Northgate', 'Redwood', 'Midtown', 'Bridge'],
    suffixes: ['Partners', 'Works', 'House', 'Collective', 'Hub', 'Co', 'Group', 'Solutions'],
  },
  {
    country: 'Spagna',
    count: 35,
    phonePrefix: '+34',
    tld: 'es',
    cities: [
      { city: 'Madrid', region: 'Comunidad de Madrid', postal: '28001', lat: 40.4168, lon: -3.7038, street: 'Calle de Serrano' },
      { city: 'Barcelona', region: 'Cataluña', postal: '08008', lat: 41.3874, lon: 2.1686, street: 'Passeig de Gràcia' },
      { city: 'Valencia', region: 'Comunitat Valenciana', postal: '46002', lat: 39.4699, lon: -0.3763, street: 'Calle de Colón' },
      { city: 'Sevilla', region: 'Andalucía', postal: '41001', lat: 37.3891, lon: -5.9845, street: 'Avenida de la Constitución' },
    ],
    prefixes: ['Iberia', 'Solis', 'Alameda', 'Mirador', 'Retiro', 'Norte', 'Costa', 'Puerta'],
    suffixes: ['Estudio', 'Grupo', 'Centro', 'Servicios', 'Espacio', 'Taller'],
  },
  {
    country: 'Francia',
    count: 35,
    phonePrefix: '+33',
    tld: 'fr',
    cities: [
      { city: 'Paris', region: 'Île-de-France', postal: '75008', lat: 48.8566, lon: 2.3522, street: 'Rue du Faubourg' },
      { city: 'Lyon', region: 'Auvergne-Rhône-Alpes', postal: '69002', lat: 45.764, lon: 4.8357, street: 'Rue de la République' },
      { city: 'Bordeaux', region: 'Nouvelle-Aquitaine', postal: '33000', lat: 44.8378, lon: -0.5792, street: 'Cours de l’Intendance' },
      { city: 'Nice', region: 'Provence-Alpes-Côte d’Azur', postal: '06000', lat: 43.7102, lon: 7.262, street: 'Avenue Jean Médecin' },
    ],
    prefixes: ['Lumière', 'Rive', 'Bastille', 'Montclair', 'Azur', 'Sèvre', 'Bellevue', 'Étoile'],
    suffixes: ['Atelier', 'Maison', 'Conseil', 'Cabinet', 'Studio', 'Groupe'],
  },
  {
    country: 'Germania',
    count: 35,
    phonePrefix: '+49',
    tld: 'de',
    cities: [
      { city: 'Berlin', region: 'Berlin', postal: '10117', lat: 52.52, lon: 13.405, street: 'Friedrichstraße' },
      { city: 'München', region: 'Bayern', postal: '80331', lat: 48.1351, lon: 11.582, street: 'Kaufingerstraße' },
      { city: 'Hamburg', region: 'Hamburg', postal: '20095', lat: 53.5511, lon: 9.9937, street: 'Mönckebergstraße' },
      { city: 'Frankfurt', region: 'Hessen', postal: '60311', lat: 50.1109, lon: 8.6821, street: 'Zeil' },
    ],
    prefixes: ['Alster', 'Rhein', 'Isar', 'Hanse', 'Kronos', 'Berger', 'Linde', 'Werk'],
    suffixes: ['Studio', 'GmbH', 'Praxis', 'Zentrum', 'Partner', 'Team'],
  },
  {
    country: 'Regno Unito',
    count: 25,
    phonePrefix: '+44',
    tld: 'co.uk',
    cities: [
      { city: 'London', region: 'Greater London', postal: 'EC1A', lat: 51.5072, lon: -0.1276, street: 'Fleet Street' },
      { city: 'Manchester', region: 'Greater Manchester', postal: 'M1', lat: 53.4808, lon: -2.2426, street: 'Deansgate' },
      { city: 'Edinburgh', region: 'Scotland', postal: 'EH2', lat: 55.9533, lon: -3.1883, street: 'Princes Street' },
    ],
    prefixes: ['Thames', 'Crown', 'Mayfair', 'Regent', 'Kensington', 'Albion', 'Camden'],
    suffixes: ['Clinic', 'Partners', 'Co', 'Group', 'House', 'Studio'],
  },
  {
    country: 'Svizzera',
    count: 25,
    phonePrefix: '+41',
    tld: 'ch',
    cities: [
      { city: 'Lugano', region: 'Ticino', postal: '6900', lat: 46.0037, lon: 8.9511, street: 'Via Nassa' },
      { city: 'Zürich', region: 'Zürich', postal: '8001', lat: 47.3769, lon: 8.5417, street: 'Bahnhofstrasse' },
      { city: 'Genève', region: 'Genève', postal: '1204', lat: 46.2044, lon: 6.1432, street: 'Rue du Rhône' },
    ],
    prefixes: ['Helvetia', 'Ceresio', 'Alpen', 'Leman', 'Belvoir', 'Nordic', 'San Gottardo'],
    suffixes: ['AG', 'Studio', 'Partner', 'Centre', 'Cabinet', 'Consulting'],
  },
];

const CATEGORIES: CategorySeedConfig[] = [
  {
    category: 'Ristorazione',
    sector: 'Hospitality & Food',
    serviceNew: 'Sito vetrina con menu digitale e prenotazione tavoli',
    serviceRestyle: 'Restyling mobile-first con booking diretto senza commissioni',
    priceMin: 1200,
    priceMax: 2400,
    timeline: '2–3 settimane',
    terms: ['Bistrot', 'Osteria', 'Trattoria', 'Kitchen', 'Table'],
  },
  {
    category: 'Clinica & Salute',
    sector: 'Healthcare',
    serviceNew: 'Portale studio medico con agenda appuntamenti online',
    serviceRestyle: 'Aggiornamento sito clinica con moduli GDPR e prenotazioni',
    priceMin: 2200,
    priceMax: 4200,
    timeline: '3–4 settimane',
    terms: ['Dental', 'Medical', 'Salute', 'Clinic', 'Fisio'],
  },
  {
    category: 'Studio Professionale',
    sector: 'B2B Services',
    serviceNew: 'Sito istituzionale orientato alla raccolta contatti qualificati',
    serviceRestyle: 'Riprogettazione immagine digitale e funnel richiesta consulenza',
    priceMin: 1500,
    priceMax: 2900,
    timeline: '2–4 settimane',
    terms: ['Legal', 'Tax', 'Architettura', 'Consulting', 'Advisory'],
  },
  {
    category: 'Hotel & B&B',
    sector: 'Tourism',
    serviceNew: 'Sito multilingua con motore prenotazione diretta',
    serviceRestyle: 'Ottimizzazione velocità mobile e riduzione dipendenza OTA',
    priceMin: 2500,
    priceMax: 4800,
    timeline: '4–5 settimane',
    terms: ['Suites', 'Boutique Hotel', 'Residenza', 'Villa', 'Stay'],
  },
  {
    category: 'Fitness & Wellness',
    sector: 'Wellness',
    serviceNew: 'Sito palestra con calendario lezioni e abbonamenti',
    serviceRestyle: 'Restyling responsivo con iscrizione prova gratuita',
    priceMin: 1300,
    priceMax: 2600,
    timeline: '2–3 settimane',
    terms: ['Pilates', 'FitLab', 'Spa', 'Wellness', 'Gym'],
  },
  {
    category: 'Artigianato & Edilizia',
    sector: 'Construction & Trades',
    serviceNew: 'Vetrina lavori svolti con modulo preventivo rapido',
    serviceRestyle: 'Sito moderno con gallery cantieri e SEO locale',
    priceMin: 1100,
    priceMax: 2200,
    timeline: '2 settimane',
    terms: ['Impianti', 'Infissi', 'Design', 'Ristrutturazioni', 'Craft'],
  },
  {
    category: 'E-commerce & Retail',
    sector: 'Retail',
    serviceNew: 'Store online leggero con pagamenti rapidi e catalogo SEO',
    serviceRestyle: 'Miglioramento checkout mobile e performance catalogo',
    priceMin: 2400,
    priceMax: 4900,
    timeline: '4–6 settimane',
    terms: ['Bottega', 'Store', 'Boutique', 'Market', 'Living'],
  },
  {
    category: 'Officina & Auto',
    sector: 'Automotive',
    serviceNew: 'Sito officina con prenotazione tagliando e soccorso',
    serviceRestyle: 'Aggiornamento schede servizi e richiesta preventivi',
    priceMin: 1000,
    priceMax: 2000,
    timeline: '2 settimane',
    terms: ['Motors', 'Garage', 'Auto', 'Service', 'Car Care'],
  },
];

const PRESENCE_ROTATION: PresenceCategory[] = [
  'A', 'A', 'B', 'D', 'D', 'E', 'F', 'F', 'G', 'A', 'B', 'D', 'E', 'C', 'F',
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function deterministicRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function buildIssues(presence: PresenceCategory): string[] {
  switch (presence) {
    case 'A':
      return [
        'Nessun sito web rilevato nella scheda dimostrativa',
        'Assenza di canale diretto per raccolta preventivi online',
      ];
    case 'B':
      return [
        'Presenza limitata ai profili social senza dominio proprietario',
        'Difficoltà di indicizzazione SEO locale per ricerche dirette',
      ];
    case 'D':
      return [
        'Layout grafico datato e gerarchia visiva superata',
        'Chiamate all’azione poco evidenti nella sezione superiore',
      ];
    case 'E':
      return [
        'Tempi di risposta lenti e risorse non ottimizzate',
        'Possibili errori di configurazione SSL o moduli contatto',
      ];
    case 'F':
      return [
        'Visualizzazione smartphone non ottimizzata (testi e pulsanti piccoli)',
        'Navigazione mobile macchinosa su schermi stretti',
      ];
    case 'G':
      return [
        'Mancano prenotazione online e modulo richiesta preventivo rapido',
        'Sezione privacy/cookie incompleta o assente',
      ];
    case 'C':
      return ['Opportunità di miglioramento SEO locale e conversione contatti'];
    default:
      return ['Verifica manuale consigliata prima dell’outreach'];
  }
}

function buildOpportunities(presence: PresenceCategory, cat: CategorySeedConfig): string[] {
  if (presence === 'A' || presence === 'B') {
    return [cat.serviceNew, 'Ottimizzazione scheda locale e modulo lead diretto'];
  }
  if (presence === 'C') {
    return ['Ottimizzazione velocità e campagna acquisizione contatti', 'Integrazione CRM o funnel preventivo'];
  }
  return [cat.serviceRestyle, 'Adeguamento cookie banner, privacy e performance mobile'];
}

export function generateDemoLeads300(): DemoLeadSeedRow[] {
  const rows: DemoLeadSeedRow[] = [];
  const baseDate = new Date('2026-12-10T09:00:00.000Z').getTime();
  let globalIndex = 0;

  for (const cfg of COUNTRY_CONFIGS) {
    for (let i = 0; i < cfg.count; i += 1) {
      globalIndex += 1;
      const numStr = String(globalIndex).padStart(3, '0');
      const city = cfg.cities[i % cfg.cities.length];
      const cat = CATEGORIES[(i + globalIndex) % CATEGORIES.length];
      const prefix = cfg.prefixes[(i * 3 + Math.floor(i / cfg.cities.length)) % cfg.prefixes.length];
      const term = cat.terms[(i + 1) % cat.terms.length];
      const suffix = cfg.suffixes[(i * 2 + globalIndex) % cfg.suffixes.length];
      const name = `${prefix} ${term} ${suffix} ${city.city}`.replace(/\s+/g, ' ').trim();

      const presence = PRESENCE_ROTATION[(globalIndex - 1) % PRESENCE_ROTATION.length];
      const hasWebsite = presence !== 'A' && presence !== 'B';
      const slug = slugify(`${prefix}-${term}-${city.city}-${numStr}`);
      const domain = hasWebsite ? `${slug}.demo.example` : '';
      const websiteUrl = hasWebsite ? `https://${domain}` : '';

      const websiteScore = hasWebsite
        ? presence === 'C'
          ? 78 + (globalIndex % 15)
          : presence === 'G'
            ? 58 + (globalIndex % 12)
            : presence === 'D'
              ? 42 + (globalIndex % 16)
              : presence === 'F'
                ? 36 + (globalIndex % 18)
                : 28 + (globalIndex % 18)
        : null;

      const design = websiteScore !== null ? Math.min(20, Math.round(websiteScore * 0.2)) : 0;
      const ux = websiteScore !== null ? Math.min(20, Math.round(websiteScore * 0.19)) : 0;
      const mobile = presence === 'F' ? 6 : websiteScore !== null ? Math.min(20, Math.round(websiteScore * 0.21)) : 0;
      const perf = websiteScore !== null ? Math.min(15, Math.round(websiteScore * 0.15)) : 0;
      const features = presence === 'G' ? 5 : websiteScore !== null ? Math.min(15, Math.round(websiteScore * 0.14)) : 0;
      const seo = websiteScore !== null ? Math.max(2, websiteScore - (design + ux + mobile + perf + features)) : 0;

      const siteEase =
        presence === 'A'
          ? 38
          : presence === 'B'
            ? 35
            : presence === 'F' || presence === 'E'
              ? 32
              : presence === 'D'
                ? 29
                : presence === 'G'
                  ? 25
                  : 14;

      const contactability = 22 + (globalIndex % 4);
      const sectorFit = 16 + (globalIndex % 5);
      const projectValue = 11 + (globalIndex % 5);
      const leadScore = Math.min(99, siteEase + contactability + sectorFit + projectValue);

      const jitterLat = (deterministicRand(globalIndex * 7) - 0.5) * 0.08;
      const jitterLon = (deterministicRand(globalIndex * 11) - 0.5) * 0.08;
      const createdAt = new Date(baseDate + globalIndex * 60_000 * 15).toISOString();

      // Synthetic safe phone numbers clearly labeled as demo format
      const phonePart = String(5550000 + globalIndex).slice(0, 7);
      const phone = `${cfg.phonePrefix} 00 ${phonePart.slice(0, 3)} ${phonePart.slice(3)}`;
      const email = `contatti+${slugify(city.city)}${numStr}@demo-leadatlas.example`;

      const gdprStatus: SiteGdprStatus = !hasWebsite
        ? 'unchecked'
        : presence === 'C'
          ? 'compliant'
          : presence === 'G' || presence === 'D'
            ? 'partial'
            : 'non_compliant';

      const issues = buildIssues(presence);
      const opportunities = buildOpportunities(presence, cat);

      const recommendedCategory = presence === 'A' || presence === 'B' ? 'new_website' : 'restyling';
      const recommendedService =
        recommendedCategory === 'new_website' ? cat.serviceNew : cat.serviceRestyle;

      const tier =
        leadScore >= 85
          ? 'A+ Priorità alta'
          : leadScore >= 72
            ? 'A Alta priorità'
            : leadScore >= 58
              ? 'B Media priorità'
              : 'C Standard';

      const crmStatus =
        globalIndex % 17 === 0
          ? 'Interessato'
          : globalIndex % 11 === 0
            ? 'Analizzato'
            : 'Nuovo lead';

      rows.push({
        id: `demo-lead-${numStr}`,
        dedup_key: `demo_seed_v1:${slugify(cfg.country)}:${numStr}`,
        name,
        category: cat.category,
        sector: cat.sector,
        country: cfg.country,
        region: city.region,
        city: city.city,
        postal_code: city.postal,
        address: `${city.street} ${(globalIndex % 140) + 1}`,
        lat: Number((city.lat + jitterLat).toFixed(5)),
        lon: Number((city.lon + jitterLon).toFixed(5)),
        estimated_size: globalIndex % 3 === 0 ? 'PMI (10–49 addetti · demo)' : 'Micro / Locale (demo)',
        source: DEMO_SEED_SOURCE,
        source_ref: `demo-pack-${cfg.tld}-${numStr}`,
        website_url: websiteUrl,
        domain,
        presence_category: presence,
        website_score: websiteScore,
        score_breakdown_json: websiteScore !== null
          ? JSON.stringify({
              design,
              ux,
              mobile,
              performance: perf,
              features,
              seoSecurity: seo,
              total: websiteScore,
              classification: websiteScore >= 75 ? 'Buono' : websiteScore >= 50 ? 'Migliorabile' : 'Critico',
              isHttps: presence !== 'E',
              hasViewportMeta: presence !== 'F',
              hasContactForm: presence === 'C' || presence === 'G',
              hasBookingSystem: presence === 'C',
              hasEcommerce: cat.category === 'E-commerce & Retail' && hasWebsite,
              checkedAt: createdAt,
            })
          : '',
        issues_json: JSON.stringify(issues),
        opportunities_json: JSON.stringify(opportunities),
        recommended_service: recommendedService,
        recommended_category: recommendedCategory,
        price_min_eur: cat.priceMin,
        price_max_eur: cat.priceMax,
        estimated_timeline: cat.timeline,
        lead_score: leadScore,
        lead_score_breakdown_json: JSON.stringify({
          webGap: siteEase,
          siteEase,
          contactability,
          sectorFit,
          projectValue,
          hasWebsite,
          urgentFlawsCount: issues.length,
          total: leadScore,
          tier,
        }),
        email,
        phone,
        contact_form_url: hasWebsite ? `${websiteUrl}/contatti` : '',
        facebook_url: presence === 'B' || globalIndex % 2 === 0 ? `https://facebook.example/${slug}` : '',
        instagram_url: presence === 'B' || globalIndex % 3 === 0 ? `https://instagram.example/${slug}` : '',
        linkedin_url: cat.category === 'Studio Professionale' ? `https://linkedin.example/company/${slug}` : '',
        contact_source: 'Dati dimostrativi sintetici (non reali)',
        contact_verified_at: createdAt,
        crm_status: crmStatus,
        do_not_contact: 0,
        notes: 'Scheda dimostrativa inclusa per testare ricerca, email per nazione, chiamate sales e archivio.',
        ai_summary: `${name} (${city.city}, ${cfg.country}) · Lead dimostrativo per ${cat.category}. Opportunità principale: ${recommendedService}.`,
        last_analyzed_at: createdAt,
        website_checked_at: hasWebsite ? createdAt : '',
        site_gdpr_status: gdprStatus,
        site_gdpr_checked_at: hasWebsite ? createdAt : '',
        created_at: createdAt,
        updated_at: createdAt,
      });
    }
  }

  return rows;
}

export function ensureDemoLeadsJsonFile(rows?: DemoLeadSeedRow[]): DemoLeadSeedRow[] {
  const dataset = rows ?? generateDemoLeads300();
  try {
    const dir = path.dirname(DEMO_LEADS_JSON_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(DEMO_LEADS_JSON_PATH)) {
      fs.writeFileSync(
        DEMO_LEADS_JSON_PATH,
        JSON.stringify(
          {
            dataset: 'LeadAtlas Zero — 300 Lead Dimostrativi B2B',
            owner: 'CT Enterprise',
            contact: 'andreone9875@gmail.com',
            notice: 'Dati interamente sintetici e dimostrativi (nessuna persona o azienda reale).',
            total: dataset.length,
            generatedAt: '2026-12-10T09:00:00.000Z',
            leads: dataset,
          },
          null,
          2
        ),
        'utf8'
      );
    }
  } catch (err) {
    console.error('[DemoSeed] Unable to persist demo_leads_300.json:', err instanceof Error ? err.message : err);
  }
  return dataset;
}

export function seedDemoLeadsIfEmpty(): { seeded: boolean; inserted: number; totalBusinesses: number } {
  const dataset = ensureDemoLeadsJsonFile();

  const existingRow = db.prepare('SELECT COUNT(*) as c FROM businesses').get() as { c: number };
  const currentCount = Number(existingRow?.c || 0);
  if (currentCount > 0 || getSetting(DEMO_SEED_FLAG_KEY) === 'true') {
    return { seeded: false, inserted: 0, totalBusinesses: currentCount };
  }

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO businesses (
      id, dedup_key, name, category, sector, country, region, city, postal_code, address,
      lat, lon, estimated_size, source, source_ref, website_url, domain, presence_category,
      website_score, score_breakdown_json, issues_json, opportunities_json, recommended_service,
      recommended_category, price_min_eur, price_max_eur, estimated_timeline, lead_score,
      lead_score_breakdown_json, email, phone, contact_form_url, facebook_url, instagram_url,
      linkedin_url, contact_source, contact_verified_at, crm_status, do_not_contact, notes,
      ai_summary, last_analyzed_at, website_checked_at, site_gdpr_status, site_gdpr_checked_at,
      created_at, updated_at
    ) VALUES (
      @id, @dedup_key, @name, @category, @sector, @country, @region, @city, @postal_code, @address,
      @lat, @lon, @estimated_size, @source, @source_ref, @website_url, @domain, @presence_category,
      @website_score, @score_breakdown_json, @issues_json, @opportunities_json, @recommended_service,
      @recommended_category, @price_min_eur, @price_max_eur, @estimated_timeline, @lead_score,
      @lead_score_breakdown_json, @email, @phone, @contact_form_url, @facebook_url, @instagram_url,
      @linkedin_url, @contact_source, @contact_verified_at, @crm_status, @do_not_contact, @notes,
      @ai_summary, @last_analyzed_at, @website_checked_at, @site_gdpr_status, @site_gdpr_checked_at,
      @created_at, @updated_at
    )
  `);

  let inserted = 0;
  const tx = db.transaction((batch: DemoLeadSeedRow[]) => {
    for (const row of batch) {
      const info = insertStmt.run(row);
      inserted += info.changes;
    }
    setSetting(DEMO_SEED_FLAG_KEY, 'true');
  });

  tx(dataset);
  logOperation('DEMO_SEED_300', `Caricati automaticamente ${inserted} lead dimostrativi B2B nel database`);
  const afterRow = db.prepare('SELECT COUNT(*) as c FROM businesses').get() as { c: number };
  return { seeded: true, inserted, totalBusinesses: Number(afterRow?.c || 0) };
}

import { getSetting } from '../db.ts';
import { validateLocalOllamaUrl } from './security.ts';
import { assertQuotaAvailable, recordQuotaUsage } from './zeroCostGuard.ts';
import { resolveLocalOwnerName, shortenBusinessName } from './ownerExtractor.ts';
import type { BusinessRecord, OutreachLanguageOption, OutreachPriceMode } from '../../src/types.ts';

export type ResolvedEmailLanguage = 'it' | 'en' | 'fr' | 'de' | 'es' | 'pt';

export function detectLanguageForCountry(country?: string, city?: string): ResolvedEmailLanguage {
  const c = `${country || ''} ${city || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // Switzerland & Luxembourg multilingual nuance
  if (/ticino|lugano|locarno|bellinzona|mendrisio|chiasso/.test(c)) return 'it';
  if (/italia|italy|san marino|vatican/.test(c)) return 'it';

  if (
    /france|francia|paris|parigi|lyon|lione|nice|nizza|marseille|bordeaux|toulouse|monaco|montecarlo|geneva|geneve|ginevra|genf|lausanne|losanna|montreux|vevey|nyon|neuchatel|fribourg|vaud|sion|wallon|bruxelles|brussels|liege|luxembourg|lussemburgo/.test(
      c
    )
  ) {
    return 'fr';
  }

  if (
    /germany|germania|deutschland|austria|osterreich|vienna|wien|salzburg|salisburgo|munich|monaco di baviera|berlin|berlino|hamburg|amburgo|frankfurt|francoforte|stuttgart|zurich|zurigo|basel|basilea|bern|berna|zug|lucerna|luzern|svizzera|switzerland/.test(
      c
    )
  ) {
    return 'de';
  }

  if (/spain|spagna|espana|madrid|barcelona|barcellona|valencia|bilbao|malaga|sevilla|mexico|messico|colombia|argentina|chile|cile|peru/.test(c)) {
    return 'es';
  }

  if (/portugal|portogallo|lisboa|lisbona|porto|brazil|brasile|sao paulo/.test(c)) {
    return 'pt';
  }

  return 'en';
}

export function resolveOutreachLanguage(
  requested: OutreachLanguageOption | string | undefined,
  country?: string,
  city?: string
): ResolvedEmailLanguage {
  if (requested === 'it' || requested === 'en' || requested === 'fr' || requested === 'de' || requested === 'es' || requested === 'pt') {
    return requested;
  }
  return detectLanguageForCountry(country, city);
}

export function decidePriceBreakdownInclusion(
  business: BusinessRecord,
  mode: OutreachPriceMode = 'auto'
): { include: boolean; reason: string } {
  if (mode === 'include') {
    return { include: true, reason: 'Lista prezzi inclusa su tua scelta manuale' };
  }
  if (mode === 'omit') {
    return { include: false, reason: 'Lista prezzi omessa su tua scelta manuale' };
  }
  if (business.price_max_eur <= 0) {
    return { include: false, reason: 'AI: stima prezzi non definita per questo profilo' };
  }
  if (business.recommended_category === 'custom_app') {
    return {
      include: false,
      reason: 'AI: applicazione su misura, meglio definire il conto dopo breve colloquio',
    };
  }
  if (business.presence_category === 'C' && (business.website_score ?? 0) >= 82) {
    return {
      include: false,
      reason: 'AI: sito già valido, preferibile valutazione su misura senza listino rigido',
    };
  }
  return {
    include: true,
    reason: 'AI: ambito chiaro (sito/restyling/taglio costi), incluso dettaglio costi e conto totale',
  };
}

export interface LocalCurrencyInfo {
  code: string;
  symbol: string;
  rateFromEur: number;
  step: number;
  position: 'prefix' | 'suffix';
  locale: string;
}

export function resolveLocalCurrency(country?: string, city?: string): LocalCurrencyInfo {
  const geo = `${country || ''} ${city || ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  // United States -> USD ($)
  if (/\b(usa|united states|stati uniti|new york|san francisco|boston|seattle|austin|los angeles|miami|chicago|houston|dallas|atlanta|denver|philadelphia|phoenix)\b/.test(geo)) {
    return { code: 'USD', symbol: '$', rateFromEur: 1.08, step: 10, position: 'prefix', locale: 'en-US' };
  }
  // Canada -> CAD (CA$)
  if (/\b(canada|toronto|vancouver|montreal|calgary|ottawa)\b/.test(geo)) {
    return { code: 'CAD', symbol: 'CA$', rateFromEur: 1.5, step: 10, position: 'prefix', locale: 'en-CA' };
  }
  // Australia -> AUD (A$)
  if (/\b(australia|sydney|melbourne|brisbane|perth|adelaide)\b/.test(geo)) {
    return { code: 'AUD', symbol: 'A$', rateFromEur: 1.65, step: 10, position: 'prefix', locale: 'en-AU' };
  }
  // New Zealand -> NZD (NZ$)
  if (/\b(new zealand|nuova zelanda|aotearoa|auckland|wellington|christchurch)\b/.test(geo)) {
    return { code: 'NZD', symbol: 'NZ$', rateFromEur: 1.8, step: 10, position: 'prefix', locale: 'en-NZ' };
  }
  // Singapore -> SGD (S$)
  if (/\b(singapore)\b/.test(geo)) {
    return { code: 'SGD', symbol: 'S$', rateFromEur: 1.45, step: 10, position: 'prefix', locale: 'en-SG' };
  }
  // United Kingdom -> GBP (£)
  if (/\b(uk|united kingdom|regno unito|england|scotland|wales|london|londra|manchester|birmingham|edinburgh|edimburgo|glasgow|leeds|liverpool)\b/.test(geo)) {
    return { code: 'GBP', symbol: '£', rateFromEur: 0.85, step: 10, position: 'prefix', locale: 'en-GB' };
  }
  // Switzerland -> CHF
  if (/\b(svizzera|switzerland|schweiz|suisse|svizra|zurigo|zurich|ginevra|geneva|geneve|lugano|locarno|bellinzona|basilea|basel|bern|berna|lausanne|losanna|zug|luzern|lucerna)\b/.test(geo)) {
    return { code: 'CHF', symbol: 'CHF', rateFromEur: 0.95, step: 10, position: 'suffix', locale: 'de-CH' };
  }
  // United Arab Emirates -> AED
  if (/emirati arabi|united arab emirates|\buae\b|dubai|abu dhabi|الإمارات/.test(geo)) {
    return { code: 'AED', symbol: 'AED', rateFromEur: 4.0, step: 50, position: 'suffix', locale: 'en-US' };
  }
  // Sweden -> SEK
  if (/\b(svezia|sweden|sverige|stockholm|stoccolma|gothenburg|malmo)\b/.test(geo)) {
    return { code: 'SEK', symbol: 'SEK', rateFromEur: 11.4, step: 100, position: 'suffix', locale: 'en-US' };
  }
  // Denmark -> DKK
  if (/\b(danimarca|denmark|danmark|copenhagen|copenaghen|aarhus)\b/.test(geo)) {
    return { code: 'DKK', symbol: 'DKK', rateFromEur: 7.45, step: 50, position: 'suffix', locale: 'en-US' };
  }
  // Norway -> NOK
  if (/\b(norvegia|norway|norge|oslo|bergen|trondheim)\b/.test(geo)) {
    return { code: 'NOK', symbol: 'NOK', rateFromEur: 11.7, step: 100, position: 'suffix', locale: 'en-US' };
  }
  // Japan -> JPY
  if (/giappone|japan|日本|tokyo|osaka|kyoto|yokohama/.test(geo)) {
    return { code: 'JPY', symbol: '¥', rateFromEur: 162, step: 5000, position: 'prefix', locale: 'en-US' };
  }
  // South Korea -> KRW
  if (/corea del sud|south korea|대한민국|seoul|seul|busan/.test(geo)) {
    return { code: 'KRW', symbol: '₩', rateFromEur: 1480, step: 50000, position: 'prefix', locale: 'en-US' };
  }
  // Turkey -> TRY
  if (/\b(turchia|turkiye|turkey|istanbul|ankara|izmir)\b/.test(geo)) {
    return { code: 'TRY', symbol: '₺', rateFromEur: 37, step: 100, position: 'prefix', locale: 'en-US' };
  }
  // Thailand -> THB
  if (/\b(thailandia|thailand|bangkok|phuket|chiang mai)\b/.test(geo)) {
    return { code: 'THB', symbol: 'THB', rateFromEur: 37, step: 100, position: 'suffix', locale: 'en-US' };
  }
  // Kenya -> KES
  if (/\b(kenya|nairobi|mombasa)\b/.test(geo)) {
    return { code: 'KES', symbol: 'KES', rateFromEur: 140, step: 500, position: 'suffix', locale: 'en-US' };
  }
  // Mexico -> MXN
  if (/\b(mexico|messico|ciudad de mexico|guadalajara|monterrey)\b/.test(geo)) {
    return { code: 'MXN', symbol: 'MX$', rateFromEur: 21.5, step: 100, position: 'prefix', locale: 'es-MX' };
  }
  // Brazil -> BRL
  if (/\b(brazil|brasile|brasil|sao paulo|rio de janeiro)\b/.test(geo)) {
    return { code: 'BRL', symbol: 'R$', rateFromEur: 6.1, step: 50, position: 'prefix', locale: 'pt-BR' };
  }
  // Poland -> PLN
  if (/\b(poland|polonia|polska|warsaw|varsavia|krakow)\b/.test(geo)) {
    return { code: 'PLN', symbol: 'PLN', rateFromEur: 4.3, step: 50, position: 'suffix', locale: 'en-US' };
  }
  // Czech Republic -> CZK
  if (/\b(repubblica ceca|czech|cesko|praga|prague)\b/.test(geo)) {
    return { code: 'CZK', symbol: 'CZK', rateFromEur: 25, step: 100, position: 'suffix', locale: 'en-US' };
  }
  // India -> INR
  if (/\b(india|bengaluru|bangalore|mumbai|delhi)\b/.test(geo)) {
    return { code: 'INR', symbol: '₹', rateFromEur: 91, step: 500, position: 'prefix', locale: 'en-US' };
  }

  // Default: Eurozone & Europe (Italia, Germania, Francia, Austria, Spagna, Portogallo, Paesi Bassi, Belgio, Irlanda, Finlandia, Lussemburgo...)
  return { code: 'EUR', symbol: '€', rateFromEur: 1, step: 10, position: 'suffix', locale: 'it-IT' };
}

function roundToStep(value: number, step: number): number {
  return Math.max(step, Math.round(value / step) * step);
}

function splitPriceRangeThreeWays(minVal: number, maxVal: number, step = 10): Array<[number, number]> {
  const min = Math.max(0, Math.round(minVal));
  const max = Math.max(min, Math.round(maxVal));
  const roundStep = (v: number) => Math.round(v / step) * step;

  const min1 = roundStep(min * 0.45);
  const min2 = roundStep(min * 0.35);
  const min3 = Math.max(0, min - min1 - min2);

  const max1 = roundStep(max * 0.45);
  const max2 = roundStep(max * 0.35);
  const max3 = Math.max(min3, max - max1 - max2);

  return [
    [min1, max1],
    [min2, max2],
    [min3, max3],
  ];
}

function formatMoney(n: number, cur: LocalCurrencyInfo): string {
  const formatted = n.toLocaleString(cur.locale);
  return cur.position === 'prefix' ? `${cur.symbol}${formatted}` : `${formatted} ${cur.symbol}`;
}

function formatTotalMoneyRange(min: number, max: number, cur: LocalCurrencyInfo): string {
  const base = `${formatMoney(min, cur)} – ${formatMoney(max, cur)}`;
  if (cur.symbol !== cur.code && cur.code !== 'EUR' && cur.code !== 'GBP') {
    return `${base} (${cur.code})`;
  }
  return base;
}

function formatEur(n: number): string {
  return `${n.toLocaleString('it-IT')} €`;
}

function localizeTimeline(timeline: string, lang: ResolvedEmailLanguage): string {
  const raw = (timeline || '').trim();
  if (!raw) {
    if (lang === 'it') return '2–3 settimane';
    if (lang === 'fr') return '2–3 semaines';
    if (lang === 'de') return '2–3 Wochen';
    if (lang === 'es') return '2–3 semanas';
    if (lang === 'pt') return '2–3 semanas';
    return '2–3 weeks';
  }
  if (lang === 'it') return raw;
  const unitMap: Record<Exclude<ResolvedEmailLanguage, 'it'>, { week: string; weeks: string; day: string; days: string }> = {
    en: { week: 'week', weeks: 'weeks', day: 'day', days: 'days' },
    fr: { week: 'semaine', weeks: 'semaines', day: 'jour', days: 'jours' },
    de: { week: 'Woche', weeks: 'Wochen', day: 'Tag', days: 'Tage' },
    es: { week: 'semana', weeks: 'semanas', day: 'día', days: 'días' },
    pt: { week: 'semana', weeks: 'semanas', day: 'dia', days: 'dias' },
  };
  const u = unitMap[lang];
  return raw
    .replace(/\bsettimane\b/gi, u.weeks)
    .replace(/\bsettimana\b/gi, u.week)
    .replace(/\bgiorni\b/gi, u.days)
    .replace(/\bgiorno\b/gi, u.day);
}

function localizeAuditText(text: string, lang: ResolvedEmailLanguage): string {
  if (!text) return '';

  let out = text
    .replace(/^APP\/Software:\s*/i, '')
    .replace(/\s*\((?:Wikidata SPARQL|OpenStreetMap|OpenStreetMap Overpass|width=device-width|Overpass|Photon)\)/gi, '')
    .replace(/\s*<h1>\s*/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (lang === 'it') {
    return out
      .replace(/assente meta tag viewport:\s*/i, '')
      .replace(/sulle fonti interrogate/gi, 'sui principali elenchi online')
      .trim();
  }

  // Dynamic parameterized strings first
  out = out
    .replace(
      /Tempo di risposta server lento\s*\(([^)]+)\)/gi,
      (_m, ms) =>
        ({
          en: `slow server response time (${ms})`,
          fr: `temps de réponse serveur lent (${ms})`,
          de: `langsame Server-Antwortzeit (${ms})`,
          es: `tiempo de respuesta del servidor lento (${ms})`,
          pt: `tempo de resposta do servidor lento (${ms})`,
        })[lang]
    )
    .replace(
      /Tempo di risposta migliorabile\s*\(([^)]+)\)/gi,
      (_m, ms) =>
        ({
          en: `page loading speed that can be faster (${ms})`,
          fr: `temps de chargement perfectible (${ms})`,
          de: `verbesserungsfähige Ladezeit (${ms})`,
          es: `tiempo de respuesta mejorable (${ms})`,
          pt: `tempo de resposta que pode ser mais rápido (${ms})`,
        })[lang]
    )
    .replace(
      /Documento HTML molto pesante\s*\(([^)]+)\)/gi,
      (_m, kb) =>
        ({
          en: `heavy page weight slowing down mobile loading (${kb})`,
          fr: `poids de page élevé ralentissant le chargement mobile (${kb})`,
          de: `sehr schwere Seite mit verzögertem Mobil-Aufbau (${kb})`,
          es: `página muy pesada que ralentiza la carga móvil (${kb})`,
          pt: `página demasiado pesada no carregamento móvel (${kb})`,
        })[lang]
    )
    .replace(
      /Numero elevato di script esterni\s*\(([^)]+)\)(?:\s*che possono rallentare il caricamento)?/gi,
      (_m, count) =>
        ({
          en: `too many external scripts (${count}) slowing down loading`,
          fr: `trop de scripts externes (${count}) ralentissant l’affichage`,
          de: `zu viele externe Skripte (${count}), die das Laden bremsen`,
          es: `exceso de scripts externos (${count}) que ralentizan la web`,
          pt: `demasiados scripts externos (${count}) a abrandar a página`,
        })[lang]
    )
    .replace(
      /Rilevati\s+\d+\s+tag HTML obsoleti[^:]*:\s*struttura grafica molto datata/gi,
      ({
        en: 'an outdated code and layout structure',
        fr: 'une structure technique et graphique ancienne',
        de: 'eine technisch veraltete Seitenstruktur',
        es: 'una estructura técnica y visual anticuada',
        pt: 'uma estrutura técnica e visual desatualizada',
      })[lang]
    )
    .replace(
      /Migrazione da\s+(.+?)\s+a soluzione veloce a basso costo/gi,
      (_m, stack) =>
        ({
          en: `migrating from ${stack} to a fast, low-maintenance setup`,
          fr: `migration depuis ${stack} vers une solution rapide à coûts réduits`,
          de: `Umzug von ${stack} auf eine schnelle Lösung ohne hohe Fixkosten`,
          es: `migración desde ${stack} a una web rápida con menores costes fijos`,
          pt: `migração de ${stack} para uma solução rápida com menos custos fixos`,
        })[lang]
    )
    .replace(
      /Sostituzione stack costoso\s*\((.+?)\)\s*per tagliare i costi fissi/gi,
      (_m, stack) =>
        ({
          en: `replacing the heavy ${stack} setup to cut recurring costs`,
          fr: `remplacement de la structure coûteuse (${stack}) pour réduire les frais fixes`,
          de: `Ablösung der teuren ${stack}-Technik zur Senkung laufender Kosten`,
          es: `sustitución de la plataforma costosa (${stack}) para reducir gastos fijos`,
          pt: `substituição da plataforma dispendiosa (${stack}) para cortar custos fixos`,
        })[lang]
    )
    .replace(
      /Sito non caricabile correttamente\s*\(([^)]+)\)/gi,
      (_m, err) =>
        ({
          en: `pages failing to load properly (${err})`,
          fr: `des pages qui ne se chargent pas correctement (${err})`,
          de: `Seiten, die nicht korrekt laden (${err})`,
          es: `páginas que no cargan correctamente (${err})`,
          pt: `páginas que não carregam corretamente (${err})`,
        })[lang]
    )
    .replace(
      /URL non valido o dominio non raggiungibile\s*\(([^)]+)\)/gi,
      (_m, err) =>
        ({
          en: `domain or website link currently unreachable (${err})`,
          fr: `nom de domaine ou lien actuellement inaccessible (${err})`,
          de: `Domain oder Link aktuell nicht erreichbar (${err})`,
          es: `dominio o enlace actualmente inaccesible (${err})`,
          pt: `domínio ou ligação atualmente inacessível (${err})`,
        })[lang]
    );

  const dict: Array<[RegExp, Record<Exclude<ResolvedEmailLanguage, 'it'>, string>]> = [
    [
      /assente meta tag viewport(?:\s*\([^)]*\))?:\s*visualizzazione non ottimizzata per smartphone/gi,
      {
        en: 'a layout not yet optimized for smartphones',
        fr: 'un affichage non optimisé pour les smartphones',
        de: 'eine für Smartphones noch nicht optimierte Darstellung',
        es: 'una visualización aún no optimizada para móviles',
        pt: 'uma visualização ainda não otimizada para telemóveis',
      },
    ],
    [
      /viewport mobile assente/gi,
      {
        en: 'missing mobile responsive viewport',
        fr: 'affichage non adapté aux mobiles',
        de: 'fehlende Mobil-Optimierung',
        es: 'falta de diseño adaptable a móviles',
        pt: 'falta de otimização para telemóveis',
      },
    ],
    [
      /menu di navigazione ridotto o assente nell['’]intestazione/gi,
      {
        en: 'a minimal or missing top navigation menu',
        fr: 'un menu de navigation peu clair ou absent en haut de page',
        de: 'ein reduziertes oder fehlendes Hauptmenü',
        es: 'un menú de navegación reducido o ausente',
        pt: 'um menu de navegação reduzido ou ausente',
      },
    ],
    [
      /mancano link cliccabili diretti\s*\([^)]*\)\s*per contatto rapido/gi,
      {
        en: 'no direct tap-to-call or email links',
        fr: 'aucun lien direct cliquable par téléphone ou e-mail',
        de: 'keine direkt klickbaren Telefon- oder E-Mail-Links',
        es: 'sin enlaces directos para llamar o escribir en un toque',
        pt: 'sem ligações diretas clicáveis para telefone ou e-mail',
      },
    ],
    [
      /nessuna call-to-action chiara rilevata per contatto o prenotazione/gi,
      {
        en: 'no clear call-to-action button for inquiries or bookings',
        fr: 'aucun bouton d’action clair pour contacter ou réserver',
        de: 'kein klarer Button für Anfragen oder Buchungen',
        es: 'sin un botón claro para contactar o reservar',
        pt: 'sem botão claro para contacto ou marcação',
      },
    ],
    [
      /modulo di contatto diretto non rilevato in home page/gi,
      {
        en: 'no direct contact form visible on the homepage',
        fr: 'aucun formulaire de contact direct visible sur la page d’accueil',
        de: 'kein direktes Kontaktformular auf der Startseite',
        es: 'sin formulario de contacto directo visible en la portada',
        pt: 'sem formulário de contacto direto visível na página inicial',
      },
    ],
    [
      /modulo (?:richiesta )?(?:preventivo|contatto|contatti) assente/gi,
      {
        en: 'no quick contact or quote request form visible',
        fr: 'absence de formulaire de contact ou de devis rapide',
        de: 'kein direktes Kontakt- oder Angebotsformular vorhanden',
        es: 'sin formulario directo de contacto o presupuesto',
        pt: 'sem formulário direto de contacto ou orçamento',
      },
    ],
    [
      /intestazione principale\s*mancante nella home page/gi,
      {
        en: 'an unclear main headline structure for search engines',
        fr: 'une structure de titre principal peu claire pour Google',
        de: 'eine fehlende Hauptüberschrift für Google',
        es: 'una falta de título principal claro para Google',
        pt: 'falta de título principal claro para o Google',
      },
    ],
    [
      /tag <title> assente o troppo breve per l['’]indicizzazione/gi,
      {
        en: 'a missing or too short page title for Google indexing',
        fr: 'un titre de page absent ou trop court pour le référencement Google',
        de: 'ein fehlender oder zu kurzer Seitentitel für Google',
        es: 'un título de página ausente o demasiado corto para Google',
        pt: 'um título de página em falta ou curto demais para o Google',
      },
    ],
    [
      /meta description seo assente o insufficiente/gi,
      {
        en: 'a missing or weak search preview description (SEO)',
        fr: 'une description SEO absente ou insuffisante sur Google',
        de: 'eine fehlende Google-Vorschau-Beschreibung (SEO)',
        es: 'una descripción SEO ausente o insuficiente en Google',
        pt: 'uma descrição SEO em falta ou insuficiente no Google',
      },
    ],
    [
      /protocollo https non attivo.*$/gi,
      {
        en: 'HTTPS security disabled (browsers may show a not-secure warning)',
        fr: 'protocole sécurisé HTTPS inactif (avertissement navigateur possible)',
        de: 'kein aktives HTTPS-Sicherheitszertifikat',
        es: 'protocolo seguro HTTPS desactivado',
        pt: 'protocolo seguro HTTPS inativo',
      },
    ],
    [
      /struttura basata su tabelle senza elementi semantici html5 moderni/gi,
      {
        en: 'a legacy table-based layout structure',
        fr: 'une mise en page ancienne basée sur des tableaux',
        de: 'ein veraltetes Tabellen-Layout',
        es: 'una maquetación antigua basada en tablas',
        pt: 'uma estrutura antiga baseada em tabelas',
      },
    ],
    [
      /assenza di fogli di stile css strutturati/gi,
      {
        en: 'missing structured styling for modern screens',
        fr: 'absence de feuille de style structurée',
        de: 'fehlende moderne Gestaltungsvorlagen',
        es: 'ausencia de hojas de estilo modernas',
        pt: 'ausência de estilos visuais estruturados',
      },
    ],
    [
      /sito su piattaforma wix.*$/gi,
      {
        en: 'recurring Wix subscription fees that can be replaced with a leaner site',
        fr: 'abonnements récurrents Wix remplaçables par un site plus léger',
        de: 'laufende Wix-Gebühren, die sich durch eine schlanke Website einsparen lassen',
        es: 'cuotas mensuales de Wix reducibles con una web propia más ligera',
        pt: 'mensalidades recorrentes do Wix que podem ser reduzidas',
      },
    ],
    [
      /abbonamento ricorrente squarespace.*$/gi,
      {
        en: 'recurring Squarespace fees that can be reduced',
        fr: 'abonnement récurrent Squarespace réductible',
        de: 'laufende Squarespace-Kosten, die sich einsparen lassen',
        es: 'suscripción recurrente de Squarespace reducible',
        pt: 'subscrição recorrente do Squarespace que pode ser reduzida',
      },
    ],
    [
      /piattaforma shopify.*$/gi,
      {
        en: 'recurring Shopify monthly and transaction fees',
        fr: 'frais mensuels et commissions Shopify réductibles',
        de: 'laufende Shopify-Gebühren und Transaktionskosten',
        es: 'cuotas mensuales y comisiones de Shopify optimizables',
        pt: 'mensalidades e comissões do Shopify otimizáveis',
      },
    ],
    [
      /hosting\/cms webflow.*$/gi,
      {
        en: 'recurring Webflow monthly plan costs',
        fr: 'forfait mensuel Webflow optimisable',
        de: 'laufende Webflow-Monatskosten',
        es: 'coste mensual recurrente de Webflow',
        pt: 'custo mensal recorrente do Webflow',
      },
    ],
    [
      /site builder commerciale.*$/gi,
      {
        en: 'recurring website-builder fees that can be lowered',
        fr: 'frais récurrents de créateur de site réductibles',
        de: 'laufende Baukasten-Gebühren mit Sparpotenzial',
        es: 'cuotas de creador web reducibles',
        pt: 'mensalidades de construtor web que podem ser reduzidas',
      },
    ],
    [
      /installazione wordpress appesantita.*$/gi,
      {
        en: 'a heavy WordPress setup with many plugins raising speed and maintenance costs',
        fr: 'une installation WordPress alourdie par de nombreux plugins coûteux à maintenir',
        de: 'eine schwere WordPress-Installation mit vielen Plugins und Wartungskosten',
        es: 'una instalación WordPress cargada de plugins y costes de mantenimiento',
        pt: 'uma instalação WordPress pesada com custos de manutenção',
      },
    ],
    [
      /cms .* con manutenzione tecnica onerosa.*$/gi,
      {
        en: 'a legacy CMS with high technical maintenance overhead',
        fr: 'un CMS ancien nécessitant une maintenance technique coûteuse',
        de: 'ein veraltetes CMS mit hohem Wartungsaufwand',
        es: 'un CMS con mantenimiento técnico costoso',
        pt: 'um CMS com manutenção técnica dispendiosa',
      },
    ],
    [
      /rilevati widget o rimandi a portali terzi con commissioni.*$/gi,
      {
        en: 'reliance on third-party booking portals that charge commissions',
        fr: 'dépendance à des portails tiers prenant des commissions',
        de: 'Abhängigkeit von provisionspflichtigen Buchungsportalen',
        es: 'dependencia de portales externos con comisiones',
        pt: 'dependência de portais terceiros com comissões',
      },
    ],
    [
      /server lento o carico eccessivo di script esterni.*$/gi,
      {
        en: 'heavy server load and external scripts that raise hosting overhead',
        fr: 'charge serveur élevée et nombreux scripts externes',
        de: 'langsame Ladezeiten durch viele externe Skripte',
        es: 'carga excesiva del servidor y scripts externos',
        pt: 'carga elevada do servidor e excesso de scripts externos',
      },
    ],
    [
      /nessun sito web rilevato.*$/gi,
      {
        en: 'no official website linked on public listings',
        fr: 'aucun site web officiel relié sur les fiches publiques',
        de: 'keine offizielle Website in öffentlichen Einträgen hinterlegt',
        es: 'sin sitio web oficial vinculado en los directorios',
        pt: 'sem website oficial ligado nos diretórios públicos',
      },
    ],
    [
      /connessione non https|mancanza https|assenza https/gi,
      {
        en: 'missing or misconfigured HTTPS security certificate',
        fr: 'certificat de sécurité HTTPS absent ou mal configuré',
        de: 'fehlendes oder unsicheres HTTPS-Zertifikat',
        es: 'certificado HTTPS ausente o mal configurado',
        pt: 'certificado de segurança HTTPS em falta',
      },
    ],
    [
      /design datato|grafica datata|sito datato/gi,
      {
        en: 'an outdated layout that feels dated on newer screens',
        fr: 'un design ancien peu adapté aux écrans récents',
        de: 'ein veraltetes Design auf modernen Bildschirmen',
        es: 'un diseño anticuado en pantallas actuales',
        pt: 'um design desatualizado em ecrãs atuais',
      },
    ],
    [
      /nuova architettura moderna e sicura https/gi,
      {
        en: 'a modern, fast and secure HTTPS structure',
        fr: 'une structure moderne, rapide et sécurisée en HTTPS',
        de: 'eine moderne, schnelle und sichere HTTPS-Struktur',
        es: 'una estructura moderna, rápida y segura con HTTPS',
        pt: 'uma estrutura moderna, rápida e segura com HTTPS',
      },
    ],
    [
      /design responsive mobile-first/gi,
      {
        en: 'clean mobile-first design',
        fr: 'un design responsive mobile-first',
        de: 'ein modernes Mobile-First-Design',
        es: 'un diseño responsive adaptado al móvil',
        pt: 'um design responsivo adaptado ao telemóvel',
      },
    ],
    [
      /ottimizzazione velocit[àa] risorse|ottimizzazione velocit[àa]|ottimizzazione prestazioni/gi,
      {
        en: 'page speed and performance optimization',
        fr: 'l’optimisation de la vitesse et des performances',
        de: 'Optimierung der Ladezeiten und Performance',
        es: 'optimización de velocidad y rendimiento',
        pt: 'otimização da velocidade e desempenho',
      },
    ],
    [
      /ottimizzazione mobile e seo locale|ottimizzazione mobile/gi,
      {
        en: 'mobile-first optimization and local SEO',
        fr: 'optimisation mobile-first et SEO local',
        de: 'Mobile-First-Optimierung und lokales SEO',
        es: 'optimización móvil y SEO local',
        pt: 'otimização móvel e SEO local',
      },
    ],
    [
      /ottimizzazione meta tag seo|miglioramento seo on-page/gi,
      {
        en: 'on-page SEO optimization',
        fr: 'l’optimisation SEO sur vos pages',
        de: 'On-Page-SEO-Optimierung',
        es: 'optimización SEO on-page',
        pt: 'otimização SEO on-page',
      },
    ],
    [
      /moduli contatto e seo tecnico|modulo contatti e seo locale|modulo contatti rapido|aggiunta moduli contatto\/preventivo|aggiunta moduli contatto\/prenotazione diretta senza commissioni/gi,
      {
        en: 'direct contact and commission-free booking forms',
        fr: 'un formulaire de contact et de réservation directe sans commission',
        de: 'direkte Kontakt- und provisionsfreie Buchungsformulare',
        es: 'formularios directos de contacto o reserva sin comisiones',
        pt: 'formulários diretos de contacto ou reserva sem comissões',
      },
    ],
    [
      /miglioramento layout mobile e velocit[àa]/gi,
      {
        en: 'mobile layout and loading speed improvements',
        fr: 'l’amélioration du design mobile et de la vitesse',
        de: 'Verbesserung von Mobil-Layout und Ladezeit',
        es: 'mejora del diseño móvil y la velocidad',
        pt: 'melhoria do layout móvel e velocidade',
      },
    ],
    [
      /aggiornamento layout e leggibilit[àa]/gi,
      {
        en: 'a cleaner layout with better readability',
        fr: 'une mise en page modernisée et plus lisible',
        de: 'ein übersichtlicheres, modernes Layout',
        es: 'un diseño actualizado y más legible',
        pt: 'um layout atualizado e mais legível',
      },
    ],
    [
      /restyling grafico moderno e adattamento completo smartphone e tablet/gi,
      {
        en: 'a modern redesign fully tailored for smartphones and tablets',
        fr: 'une refonte moderne entièrement adaptée aux smartphones et tablettes',
        de: 'ein modernes Design, komplett optimiert für Smartphone und Tablet',
        es: 'un rediseño moderno totalmente adaptado a móviles y tabletas',
        pt: 'uma renovação moderna totalmente adaptada a telemóveis e tablets',
      },
    ],
    [
      /restyling grafico moderno|restyling professionale e ottimizzazione mobile|restyling web & mobile/gi,
      {
        en: 'modern web and mobile redesign',
        fr: 'une refonte graphique moderne adaptée au mobile',
        de: 'ein modernes Web- und Mobil-Redesign',
        es: 'un rediseño moderno web y móvil',
        pt: 'uma renovação moderna web e mobile',
      },
    ],
    [
      /adattamento completo smartphone e tablet/gi,
      {
        en: 'full smartphone and tablet responsiveness',
        fr: 'une adaptation complète sur smartphone et tablette',
        de: 'vollständige Optimierung für Smartphone und Tablet',
        es: 'adaptación completa para móviles y tabletas',
        pt: 'adaptação completa para telemóveis e tablets',
      },
    ],
    [
      /call-to-action e contatti chiari|miglioramento call-to-action/gi,
      {
        en: 'clearer call-to-action and contact buttons',
        fr: 'des boutons d’action et de contact plus visibles',
        de: 'klarere Handlungsaufforderungen und Kontaktwege',
        es: 'llamadas a la acción y contactos más claros',
        pt: 'botões de ação e contactos mais claros',
      },
    ],
    [
      /eliminazione canoni mensili superflui, plugin pesanti o commissioni/gi,
      {
        en: 'removing unnecessary monthly fees, heavy plugins, or portal commissions',
        fr: 'la suppression des abonnements superflus, plugins lourds et commissions',
        de: 'den Wegfall unnötiger Monatsgebühren, schwerer Plugins und Provisionen',
        es: 'la eliminación de cuotas mensuales, plugins pesados o comisiones',
        pt: 'a eliminação de mensalidades desnecessárias, plugins pesados ou comissões',
      },
    ],
    [
      /riduzione spese annuali di hosting e manutenzione/gi,
      {
        en: 'lower annual hosting and maintenance costs',
        fr: 'la réduction des frais annuels d’hébergement et de maintenance',
        de: 'niedrigere jährliche Hosting- und Wartungskosten',
        es: 'la reducción de gastos anuales de alojamiento y mantenimiento',
        pt: 'a redução de despesas anuais de alojamento e manutenção',
      },
    ],
    [
      /presentazione attivit[àa] e servizi|presentazione servizi e listino\/prestazioni/gi,
      {
        en: 'a clear presentation of your business and services',
        fr: 'une présentation claire de votre activité et de vos services',
        de: 'eine klare Präsentation Ihres Betriebs und Ihrer Leistungen',
        es: 'una presentación clara de su negocio y servicios',
        pt: 'uma apresentação clara do seu negócio e serviços',
      },
    ],
    [
      /presentazione camere e tariffe/gi,
      {
        en: 'room showcase and transparent rates',
        fr: 'une présentation des chambres et tarifs',
        de: 'Zimmerpräsentation und Preisübersicht',
        es: 'presentación de habitaciones y tarifas',
        pt: 'apresentação de quartos e tarifas',
      },
    ],
    [
      /modulo prenotazione diretta|sistema prenotazione diretta integrato|sistema di prenotazione diretta & gestione disponibilit[àa]|booking engine proprietario|modulo prenotazioni integrato nel restyling/gi,
      {
        en: 'a direct commission-free online booking system',
        fr: 'un module de réservation directe sans commission',
        de: 'ein direktes, provisionsfreies Buchungssystem',
        es: 'un sistema de reservas directas sin comisiones',
        pt: 'um sistema de reservas diretas sem comissões',
      },
    ],
    [
      /motore prenotazione camere senza commissioni/gi,
      {
        en: 'a commission-free room booking engine',
        fr: 'un moteur de réservation de chambres sans commission',
        de: 'eine provisionsfreie Zimmerbuchung',
        es: 'un motor de reservas de habitaciones sin comisiones',
        pt: 'um motor de reservas de quartos sem comissões',
      },
    ],
    [
      /mappa interattiva e orari|mappa e contatti rapidi|orari, mappa e click-to-call/gi,
      {
        en: 'an interactive map with opening hours and one-tap contact',
        fr: 'une carte interactive avec vos horaires et contact rapide',
        de: 'eine interaktive Karte mit Öffnungszeiten und Direktkontakt',
        es: 'un mapa interactivo con horarios y contacto en un toque',
        pt: 'um mapa interativo com horários e contacto rápido',
      },
    ],
    [
      /modulo di contatto|modulo richiesta consulenza|modulo richiesta preventivo con foto/gi,
      {
        en: 'a fast direct contact or quote form',
        fr: 'un formulaire simple de contact ou de demande de devis',
        de: 'ein einfaches Kontakt- oder Angebotsformular',
        es: 'un formulario sencillo de contacto o presupuesto',
        pt: 'um formulário simples de contacto ou orçamento',
      },
    ],
    [
      /galleria fotografica|galleria piatti e locale/gi,
      {
        en: 'a clean photo gallery',
        fr: 'une galerie photos soignée',
        de: 'eine ansprechende Bildergalerie',
        es: 'una galería de fotos cuidada',
        pt: 'uma galeria de fotografias cuidada',
      },
    ],
    [
      /supporto multilingua/gi,
      {
        en: 'multi-language support',
        fr: 'une version multilingue',
        de: 'Mehrsprachigkeit',
        es: 'soporte multilingüe',
        pt: 'suporte multilingue',
      },
    ],
    [
      /menu digitale consultabile da smartphone/gi,
      {
        en: 'a mobile-friendly digital menu',
        fr: 'un menu numérique fluide sur smartphone',
        de: 'eine digitale Speisekarte für Smartphones',
        es: 'una carta digital adaptada al móvil',
        pt: 'um menu digital prático no telemóvel',
      },
    ],
    [
      /modulo prenotazione tavolo/gi,
      {
        en: 'table reservation form',
        fr: 'un formulaire de réservation de table',
        de: 'ein Tischreservierungs-Formular',
        es: 'un formulario de reserva de mesa',
        pt: 'um formulário de reserva de mesa',
      },
    ],
    [
      /web app prenotazione appuntamenti.*|portale appuntamenti|agenda online per clienti|richiesta o prenotazione appuntamento/gi,
      {
        en: 'an online appointment booking flow',
        fr: 'un système de prise de rendez-vous en ligne',
        de: 'eine Online-Terminbuchung für Kunden',
        es: 'un sistema de reserva de citas online',
        pt: 'um sistema de marcação de consultas online',
      },
    ],
    [
      /sito web professionale.*|sito web aziendale.*|sito web multilingua.*|sito web con sistema.*|sito istituzionale professionale|sito vetrina locale.*|sito catalogo.*|modernizzazione funzionale e ux|modernizzazione & riduzione costi.*|ricostruzione avanzata e messa in sicurezza|ottimizzazione sito & taglio costi.*|piccole ottimizzazioni seo e conversione|verifica presenza digitale.*|portale immobiliare.*/gi,
      {
        en: 'a fast, modern website or custom web app',
        fr: 'un site web moderne ou une application sur mesure',
        de: 'eine moderne Website oder maßgeschneiderte Web-App',
        es: 'un sitio web moderno o aplicación a medida',
        pt: 'um website moderno ou aplicação à medida',
      },
    ],
  ];

  for (const [pattern, translations] of dict) {
    out = out.replace(pattern, translations[lang]);
  }

  // Strict guard: never allow untranslated Italian phrases to leak into non-Italian emails
  const untranslatedItalianGuard =
    /\b(sito|moduli|modulo|prenotazion[ei]|ottimizzazion[ei]|veloce|veloci|chiar[io]|contatti|caricamento|costi|spese|pagine|ricorrenti|mensili|assente|mancante|rilevat[oi]|visibilit[àa]|attivit[àa]|servizi|tariff[ea]|sched[ae]|gestione|disponibilit[àa]|proprietario|appesantit[ao]|mantenimento|leggerezza|riduzion[ei]|sviluppo|pulizia|struttura|grafica|ristorazione|camere|tavolo|preventiv[oi]|consulenza|verifica|iniziale|mirata|lavori|clienti|senza|miglioramento|aggiornamento|aggiunta|presentazione|mappa|orari|nessun[ao]?)\b/i;

  if (untranslatedItalianGuard.test(out)) {
    return '';
  }

  return out.trim();
}

function uncapitalizePhrase(phrase: string): string {
  const trimmed = phrase.trim();
  if (!trimmed) return '';
  if (/^(HTTPS|SEO|GDPR|RGPD|DSGVO|APP|CRM|AI)\b/.test(trimmed)) return trimmed;
  return trimmed.charAt(0).toLowerCase() + trimmed.slice(1);
}

function joinNaturalList(items: string[], conjunction: string): string {
  const cleaned = items
    .map((s) => uncapitalizePhrase(s.replace(/[.;]+$/, '').trim()))
    .filter(Boolean);
  if (cleaned.length === 0) return '';
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length === 2) return `${cleaned[0]} ${conjunction} ${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join(', ')} ${conjunction} ${cleaned[cleaned.length - 1]}`;
}

function buildTransparentPriceSection(business: BusinessRecord, lang: ResolvedEmailLanguage): string {
  const cur = resolveLocalCurrency(business.country, business.city);
  const rawMinEur = business.price_min_eur || 500;
  const rawMaxEur = Math.max(rawMinEur, business.price_max_eur || 1000);
  const min = roundToStep(rawMinEur * cur.rateFromEur, cur.step);
  const max = Math.max(min, roundToStep(rawMaxEur * cur.rateFromEur, cur.step));
  const [[aMin, aMax], [bMin, bMax], [cMin, cMax]] = splitPriceRangeThreeWays(min, max, cur.step);
  const timeline = localizeTimeline(business.estimated_timeline, lang);
  const isCostCut = business.recommended_category === 'cost_reduction';

  switch (lang) {
    case 'it':
      return [
        `Per darvi fin da subito un riferimento chiaro sui costi (senza abbonamenti vincolati, in circa ${timeline}):`,
        `• Analisi, struttura e grafica mobile-first: ${formatMoney(aMin, cur)} – ${formatMoney(aMax, cur)}`,
        `• ${isCostCut ? 'Passaggio a struttura leggera e riduzione costi fissi' : 'Sviluppo sito/app, moduli contatto o prenotazioni, HTTPS e SEO locale'}: ${formatMoney(bMin, cur)} – ${formatMoney(bMax, cur)}`,
        `• Ottimizzazione velocità, test su smartphone e messa online: ${formatMoney(cMin, cur)} – ${formatMoney(cMax, cur)}`,
        `Il totale indicativo una tantum è di ${formatTotalMoneyRange(min, max, cur)}.`,
      ].join('\n');
    case 'fr':
      return [
        `Pour vous donner une estimation transparente dès maintenant (forfait unique, délai estimé ${timeline}, sans abonnement caché) :`,
        `• Analyse UX et design responsive mobile-first : ${formatMoney(aMin, cur)} – ${formatMoney(aMax, cur)}`,
        `• ${isCostCut ? 'Migration légère et réduction des coûts fixes' : 'Développement, formulaires/réservations, HTTPS et SEO local'} : ${formatMoney(bMin, cur)} – ${formatMoney(bMax, cur)}`,
        `• Optimisation vitesse, tests multi-appareils et mise en ligne : ${formatMoney(cMin, cur)} – ${formatMoney(cMax, cur)}`,
        `Total indicatif : ${formatTotalMoneyRange(min, max, cur)}.`,
      ].join('\n');
    case 'de':
      return [
        `Als unverbindliche und transparente Kosteneinschätzung vorab (Einmalpreis ohne verstecktes Abo, Zeitraum ca. ${timeline}):`,
        `• Analyse, Struktur und Mobile-First-Design: ${formatMoney(aMin, cur)} – ${formatMoney(aMax, cur)}`,
        `• ${isCostCut ? 'Schlanke Technik & Reduzierung laufender Kosten' : 'Umsetzung, Kontakt-/Buchungsmodul, HTTPS & lokales SEO'}: ${formatMoney(bMin, cur)} – ${formatMoney(bMax, cur)}`,
        `• Geschwindigkeits-Optimierung, Gerätetests & Livegang: ${formatMoney(cMin, cur)} – ${formatMoney(cMax, cur)}`,
        `Geschätzter Gesamtpreis: ${formatTotalMoneyRange(min, max, cur)}.`,
      ].join('\n');
    case 'es':
      return [
        `Como referencia transparente de presupuesto (pago único sin suscripciones, plazo estimado ${timeline}):`,
        `• Análisis, estructura y diseño responsive móvil: ${formatMoney(aMin, cur)} – ${formatMoney(aMax, cur)}`,
        `• ${isCostCut ? 'Migración ligera y reducción de costes fijos' : 'Desarrollo, formularios/reservas, HTTPS y SEO local'}: ${formatMoney(bMin, cur)} – ${formatMoney(bMax, cur)}`,
        `• Optimización de velocidad, pruebas y publicación: ${formatMoney(cMin, cur)} – ${formatMoney(cMax, cur)}`,
        `Total orientativo: ${formatTotalMoneyRange(min, max, cur)}.`,
      ].join('\n');
    case 'pt':
      return [
        `Como referência transparente de orçamento (pagamento único sem mensalidades, prazo estimado ${timeline}):`,
        `• Análise, estrutura e design responsivo móvel: ${formatMoney(aMin, cur)} – ${formatMoney(aMax, cur)}`,
        `• ${isCostCut ? 'Migração leve e redução de custos fixos' : 'Desenvolvimento, formulários/reservas, HTTPS e SEO local'}: ${formatMoney(bMin, cur)} – ${formatMoney(bMax, cur)}`,
        `• Otimização de velocidade, testes e lançamento: ${formatMoney(cMin, cur)} – ${formatMoney(cMax, cur)}`,
        `Total indicativo: ${formatTotalMoneyRange(min, max, cur)}.`,
      ].join('\n');
    case 'en':
    default:
      return [
        `Just to give you a transparent ballpark up front (one-off project, approx. ${timeline}, no hidden subscription):`,
        `• Audit, UX layout & mobile-first design: ${formatMoney(aMin, cur)} – ${formatMoney(aMax, cur)}`,
        `• ${isCostCut ? 'Lean migration & lowering recurring fees' : 'Build, quick contact/booking flow, HTTPS & local SEO'}: ${formatMoney(bMin, cur)} – ${formatMoney(bMax, cur)}`,
        `• Speed tuning, cross-device checks & launch: ${formatMoney(cMin, cur)} – ${formatMoney(cMax, cur)}`,
        `Estimated total: ${formatTotalMoneyRange(min, max, cur)}.`,
      ].join('\n');
  }
}

export async function checkOllamaStatus(): Promise<{
  available: boolean;
  url: string;
  models: string[];
  error?: string;
}> {
  const rawUrl = getSetting('ollama_url', 'http://127.0.0.1:11434');
  const check = validateLocalOllamaUrl(rawUrl);
  if (!check.ok || !check.url) {
    return { available: false, url: rawUrl, models: [], error: check.reason };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${check.url.origin}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { available: false, url: check.url.origin, models: [], error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { models?: Array<{ name: string }> };
    return {
      available: true,
      url: check.url.origin,
      models: (json.models || []).map((m) => m.name),
    };
  } catch {
    return {
      available: false,
      url: check.url.origin,
      models: [],
      error: 'Ollama locale non in esecuzione — attivo motore deterministico a 0 €',
    };
  }
}

async function tryOllamaGenerate(prompt: string): Promise<string | null> {
  const quota = assertQuotaAvailable('ollama_local');
  if (!quota.allowed) return null;

  const rawUrl = getSetting('ollama_url', 'http://127.0.0.1:11434');
  const model = getSetting('ollama_model', 'llama3.2');
  const check = validateLocalOllamaUrl(rawUrl);
  if (!check.ok || !check.url) return null;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    const res = await fetch(`${check.url.origin}/api/generate`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false }),
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    recordQuotaUsage('ollama_local');
    const json = (await res.json()) as { response?: string };
    return json.response?.trim() || null;
  } catch {
    return null;
  }
}

export async function generatePersonalizedOutreach(
  business: BusinessRecord,
  requestedLanguage: OutreachLanguageOption = 'auto',
  options?: { priceMode?: OutreachPriceMode; skipOllama?: boolean }
): Promise<{
  subject: string;
  body: string;
  languageUsed: ResolvedEmailLanguage;
  priceIncluded: boolean;
  priceDecisionReason: string;
  generationMode: 'ollama' | 'rule_engine';
}> {
  const lang = resolveOutreachLanguage(requestedLanguage, business.country, business.city);
  const priceMode = options?.priceMode || 'auto';
  const priceDecision = decidePriceBreakdownInclusion(business, priceMode);

  const rawSenderName = getSetting('sender_name', 'Cato Enterprise').trim();
  const senderName = rawSenderName || 'Cato Enterprise';
  const rawSenderCompany = getSetting('sender_company', '').trim();
  const senderCompany =
    rawSenderCompany && rawSenderCompany.toLowerCase() !== senderName.toLowerCase() ? rawSenderCompany : '';
  const signature = senderCompany ? `${senderName} — ${senderCompany}` : senderName;
  const botEmail = (getSetting('sender_email', 'catoenterprise1o@gmail.com') || 'catoenterprise1o@gmail.com').trim();
  const rawPhone = (getSetting('sender_phone', '324 543 6327') || '324 543 6327').trim();
  const phoneIt = rawPhone || '324 543 6327';
  const phoneIntl = phoneIt.startsWith('+') ? phoneIt : `+39 ${phoneIt}`;

  const ownerName = resolveLocalOwnerName(business);
  const shortName = shortenBusinessName(business.name) || business.domain || '';
  const siteRef = business.domain || business.website_url || shortName;

  const isNoSite = business.presence_category === 'A' || business.presence_category === 'B';
  const localizedService = localizeAuditText(business.recommended_service || '', lang);
  const localizedIssues = business.issues
    .filter((i) => !/nessuna criticit|accodato automaticamente/i.test(i))
    .filter((i) => !(!isNoSite && /nessun sito web rilevato/i.test(i)))
    .slice(0, 3)
    .map((i) => localizeAuditText(i, lang))
    .filter(Boolean);
  const localizedOpps = Array.from(
    new Set(
      business.opportunities
        .slice(0, 3)
        .map((o) => localizeAuditText(o, lang))
        .filter(Boolean)
    )
  );
  const verifiedIssuesText = localizedIssues.join('; ') || 'margins for mobile & conversion improvements';
  const opportunitiesText = localizedOpps.join('; ') || localizedService;
  const priceSection = priceDecision.include ? buildTransparentPriceSection(business, lang) : '';

  const langNames: Record<ResolvedEmailLanguage, string> = {
    it: 'Italiano',
    en: 'English',
    fr: 'Français',
    de: 'Deutsch',
    es: 'Español',
    pt: 'Português',
  };

  // Try local Ollama first if enabled & running
  const prompt = `Write a natural, warm, conversational B2B email strictly and 100% in ${langNames[lang]} (zero words from any other language).
Greeting: ${ownerName ? `Address the owner by name "${ownerName}"` : 'Use a polite natural greeting without repeating the full legal company name'}. Do NOT put full legal suffixes like S.r.l., GmbH, Ltd, LLC.
Intro: Clearly introduce us as the company "${senderName}" (${botEmail}) that creates custom websites and web/mobile apps.
Observation & Flow: Mention smoothly that we looked at their website (${business.website_url || 'no official website found'}) and naturally connect the real findings (${verifiedIssuesText}) to the concrete solutions we can build for them (${localizedService || opportunitiesText}).
${priceDecision.include ? `Include this transparent estimate naturally:\n${priceSection}` : 'Briefly mention we can prepare a custom estimate if they are interested.'}
Close naturally inviting them to reply directly to this email (${botEmail}) or call/message us at ${lang === 'it' ? phoneIt : phoneIntl}. Sign as "${signature}". Return ONLY JSON with keys "subject" and "body".`;

  const ollamaRaw = options?.skipOllama ? null : await tryOllamaGenerate(prompt);
  if (ollamaRaw) {
    try {
      const jsonMatch = ollamaRaw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { subject?: string; body?: string };
        if (parsed.subject && parsed.body) {
          return {
            subject: parsed.subject.trim(),
            body: parsed.body.trim(),
            languageUsed: lang,
            priceIncluded: priceDecision.include,
            priceDecisionReason: priceDecision.reason,
            generationMode: 'ollama',
          };
        }
      }
    } catch {
      // fall through to deterministic engine
    }
  }

  const isStrongSite = business.presence_category === 'C' && (business.website_score ?? 0) >= 82;
  const isCostCut = business.recommended_category === 'cost_reduction';
  const platform = business.score_breakdown?.detectedPlatform || '';
  const priceBlock = priceDecision.include ? `\n\n${priceSection}` : '';

  if (lang === 'it') {
    const greeting = ownerName ? `Buongiorno ${ownerName},` : 'Buongiorno,';
    const issuesJoined = joinNaturalList(localizedIssues, 'e');
    const oppsJoined = joinNaturalList(
      localizedOpps.length > 0 ? localizedOpps : [localizedService || 'un aggiornamento grafico e funzionale su misura'],
      'e'
    );

    const middleFlow = isNoSite
      ? `Dando un'occhiata alle attività della vostra zona a ${business.city}, ${
          business.presence_category === 'B'
            ? `abbiamo notato che al momento siete presenti soprattutto tramite i social (${business.facebook_url || business.instagram_url || 'pagina social'}) senza un sito web proprietario collegato. Oggi però molti clienti cercano direttamente su Google da smartphone e tendono a scegliere chi offre subito orari, servizi e prenotazioni online.`
            : `abbiamo notato che al momento non risulta ancora un sito web ufficiale collegato alle mappe pubbliche. Oggi però la maggior parte dei clienti cerca su Google dal telefono prima di contattare un'attività e spesso sceglie chi è più facile da trovare e contattare.`
        }\n\nProprio per questo possiamo aiutarvi realizzando ${uncapitalizePhrase(localizedService || 'un sito web moderno e veloce')}, curato nei dettagli con ${oppsJoined}, così da trasformare le ricerche locali in nuovi contatti reali. Se poi in futuro vi facesse comodo anche un'app dedicata per gestire appuntamenti, ordini o clienti interni, possiamo svilupparla su misura partendo dalle vostre esigenze.`
      : isStrongSite
        ? `Abbiamo visitato il vostro sito${siteRef ? ` (${siteRef})` : ''} e, ad essere sinceri, la base attuale è già valida, quindi non avrebbe senso rifarlo da zero. Si può però ottimizzare in modo mirato ${
            isCostCut
              ? `passando a una struttura più leggera per ridurre i costi fissi ricorrenti${platform ? ` legati a ${platform}` : ''} e velocizzando l'esperienza da smartphone.`
              : `intervenendo su ${oppsJoined}, così da migliorare ulteriormente i contatti e l'automazione delle richieste.`
          }`
        : `Abbiamo visto che il vostro sito${siteRef ? ` (${siteRef})` : ''} ha qualche margine di miglioramento importante che oggi rischia di farvi perdere clienti: in particolare abbiamo notato ${
            issuesJoined || 'alcuni rallentamenti da smartphone e la mancanza di un percorso rapido per contattarvi'
          }.\n\nPer risolvere questi problemi possiamo occuparci di ${oppsJoined}, rendendo il sito veloce su ogni dispositivo, chiaro per chi vi cerca online e pronto a raccogliere richieste o prenotazioni in un clic. Oltre al sito, se vi fosse utile, realizziamo anche applicazioni personalizzate su misura.`;

    return {
      generationMode: 'rule_engine',
      languageUsed: 'it',
      priceIncluded: priceDecision.include,
      priceDecisionReason: priceDecision.reason,
      subject: isNoSite
        ? `Un’idea per far trovare meglio la vostra attività a ${business.city}`
        : isCostCut
          ? `Nota veloce sul sito ${siteRef} e riduzione costi`
          : `Una nota veloce sul vostro sito (${siteRef})`,
      body: `${greeting}\n\nsiamo l'azienda ${senderName} e ci occupiamo della creazione di siti web e app su misura per imprese e attività locali.\n\n${middleFlow}${priceBlock}\n\nSe vi fa piacere approfondire o farci qualsiasi domanda senza impegno, potete contattarci rispondendo direttamente a questa email (${botEmail}) oppure chiamandoci al numero ${phoneIt}.\n\nUn cordiale saluto,\n${signature}`,
    };
  }

  if (lang === 'fr') {
    const greeting = ownerName ? `Bonjour ${ownerName},` : 'Bonjour,';
    const issuesJoined = joinNaturalList(localizedIssues, 'et');
    const oppsJoined = joinNaturalList(
      localizedOpps.length > 0 ? localizedOpps : [localizedService || 'une amélioration ciblée de votre présence web'],
      'et'
    );

    const middleFlow = isNoSite
      ? `En consultant les fiches locales à ${business.city}, nous avons remarqué que votre activité ${
          business.presence_category === 'B'
            ? 'est surtout visible sur les réseaux sociaux sans site web propre rattaché'
            : 'ne dispose pas encore d’un site web officiel relié'
        }. Or, la majorité des clients cherchent d’abord sur Google depuis leur téléphone avant de prendre contact.\n\nNous pouvons justement résoudre cela avec ${oppsJoined}, et également concevoir une application sur mesure si vous souhaitez simplifier vos réservations ou votre gestion interne.`
      : isStrongSite
        ? `Nous avons visité votre site${siteRef ? ` (${siteRef})` : ''}, qui est déjà bien construit : aucune refonte complète n'est nécessaire. En revanche, nous pouvons intervenir de façon ciblée avec ${oppsJoined} pour fluidifier l'expérience mobile et réduire d'éventuels frais fixes.`
        : `En visitant votre site${siteRef ? ` (${siteRef})` : ''}, nous avons relevé quelques points qui peuvent vous faire perdre des demandes clients, notamment ${
            issuesJoined || 'quelques lenteurs sur mobile et un accès contact peu visible'
          }.\n\nPour corriger cela efficacement, nous pouvons mettre en place ${oppsJoined}, tout en vous accompagnant si besoin sur le développement d'une application adaptée à votre activité.`;

    return {
      generationMode: 'rule_engine',
      languageUsed: 'fr',
      priceIncluded: priceDecision.include,
      priceDecisionReason: priceDecision.reason,
      subject: isNoSite
        ? `Une idée pour votre visibilité en ligne à ${business.city}`
        : `Une remarque rapide sur votre site (${siteRef})`,
      body: `${greeting}\n\nNous sommes l'entreprise ${senderName} et nous sommes spécialisés dans la création de sites web et d'applications sur mesure.\n\n${middleFlow}${priceBlock}\n\nSi vous souhaitez en discuter simplement ou poser une question sans engagement, vous pouvez nous contacter en répondant directement à cet e-mail (${botEmail}) ou par téléphone au ${phoneIntl}.\n\nBien cordialement,\n${signature}`,
    };
  }

  if (lang === 'de') {
    const greeting = ownerName ? `Guten Tag ${ownerName},` : 'Guten Tag,';
    const issuesJoined = joinNaturalList(localizedIssues, 'und');
    const oppsJoined = joinNaturalList(
      localizedOpps.length > 0 ? localizedOpps : [localizedService || 'eine moderne, schnelle Web-Lösung'],
      'und'
    );

    const middleFlow = isNoSite
      ? `Bei unserem Blick auf lokale Betriebe in ${business.city} ist uns aufgefallen, dass Ihr Unternehmen ${
          business.presence_category === 'B'
            ? 'derzeit vor allem über Social Media statt über eine eigene Website erreichbar ist'
            : 'aktuell noch ohne eigene verknüpfte Website gelistet ist'
        }. Gerade am Smartphone suchen Kunden jedoch zuerst auf Google.\n\nGerne lösen wir das für Sie mit ${oppsJoined} – und falls gewünscht entwickeln wir auch individuelle Apps für Buchungen oder interne Abläufe.`
      : isStrongSite
        ? `Wir haben Ihre Website${siteRef ? ` (${siteRef})` : ''} angesehen – sie hat bereits eine gute Basis und muss nicht komplett neu gebaut werden. Gezielte Verbesserungen wie ${oppsJoined} würden jedoch Ladezeit, Anfragen oder laufende Kosten noch spürbar optimieren.`
        : `Wir haben Ihre Website${siteRef ? ` (${siteRef})` : ''} kurz angesehen und ein paar Punkte bemerkt, die aktuell potenzielle Anfragen kosten können, vor allem ${
            issuesJoined || 'Darstellung und Ladezeit auf dem Smartphone'
          }.\n\nUm diese Punkte sauber zu lösen, können wir direkt ${oppsJoined} umsetzen und bei Bedarf auch maßgeschneiderte Web- oder Business-Apps entwickeln.`;

    return {
      generationMode: 'rule_engine',
      languageUsed: 'de',
      priceIncluded: priceDecision.include,
      priceDecisionReason: priceDecision.reason,
      subject: isNoSite
        ? `Kurze Idee für Ihren Online-Auftritt in ${business.city}`
        : `Kurzer Hinweis zu Ihrer Website (${siteRef})`,
      body: `${greeting}\n\nwir sind ${senderName} und entwickeln professionelle Websites sowie maßgeschneiderte Apps für Unternehmen.\n\n${middleFlow}${priceBlock}\n\nWenn Sie Interesse haben oder uns unverbindlich kontaktieren möchten, antworten Sie einfach direkt auf diese E-Mail (${botEmail}) oder erreichen Sie uns telefonisch unter ${phoneIntl}.\n\nFreundliche Grüße,\n${signature}`,
    };
  }

  if (lang === 'es') {
    const greeting = ownerName ? `Hola ${ownerName},` : 'Hola,';
    const issuesJoined = joinNaturalList(localizedIssues, 'y');
    const oppsJoined = joinNaturalList(
      localizedOpps.length > 0 ? localizedOpps : [localizedService || 'una mejora web moderna y rápida'],
      'y'
    );

    const middleFlow = isNoSite
      ? `Al revisar negocios en ${business.city}, vimos que su empresa ${
          business.presence_category === 'B'
            ? 'aparece principalmente en redes sociales sin un sitio web propio enlazado'
            : 'aún no tiene un sitio web oficial visible en los directorios locales'
        }. Hoy en día la mayoría de clientes busca primero en Google desde el móvil.\n\nPodemos resolverlo preparando ${oppsJoined}, además de crear aplicaciones a medida si necesitan gestionar reservas o pedidos.`
      : isStrongSite
        ? `Visitamos su sitio web${siteRef ? ` (${siteRef})` : ''} y ya cuenta con una buena base, así que no hace falta rehacerlo desde cero; simplemente podríamos mejorar puntos concretos con ${oppsJoined} o reducir gastos fijos.`
        : `Visitamos su sitio web${siteRef ? ` (${siteRef})` : ''} y notamos algunos detalles que pueden hacer que pierdan contactos desde el móvil, especialmente ${
            issuesJoined || 'tiempos de carga y acceso rápido al contacto'
          }.\n\nPara solucionarlo podemos encargarnos de ${oppsJoined}, dejando la web rápida, segura y orientada a recibir clientes, además de desarrollar apps a medida si en algún momento lo necesitan.`;

    return {
      generationMode: 'rule_engine',
      languageUsed: 'es',
      priceIncluded: priceDecision.include,
      priceDecisionReason: priceDecision.reason,
      subject: isNoSite
        ? `Una idea para dar más visibilidad a su negocio en ${business.city}`
        : `Un apunte rápido sobre su web (${siteRef})`,
      body: `${greeting}\n\nsomos ${senderName} y nos dedicamos a la creación de sitios web y aplicaciones a medida para empresas.\n\n${middleFlow}${priceBlock}\n\nSi le gustaría comentar algún detalle o contactarnos sin compromiso, puede responder directamente a este correo (${botEmail}) o llamarnos al ${phoneIntl}.\n\nUn saludo cordial,\n${signature}`,
    };
  }

  if (lang === 'pt') {
    const greeting = ownerName ? `Olá ${ownerName},` : 'Olá,';
    const issuesJoined = joinNaturalList(localizedIssues, 'e');
    const oppsJoined = joinNaturalList(
      localizedOpps.length > 0 ? localizedOpps : [localizedService || 'uma solução web moderna e rápida'],
      'e'
    );

    const middleFlow = isNoSite
      ? `Ao analisar empresas em ${business.city}, reparámos que o seu negócio ${
          business.presence_category === 'B'
            ? 'está presente sobretudo nas redes sociais sem um website próprio ligado'
            : 'ainda não tem um website oficial visível nos registos públicos'
        }. Hoje a maioria dos clientes pesquisa primeiro no Google pelo telemóvel.\n\nPodemos resolver isso criando ${oppsJoined}, e também desenvolver aplicações à medida caso precisem de gerir marcações ou encomendas.`
      : isStrongSite
        ? `Visitámos o seu website${siteRef ? ` (${siteRef})` : ''} e já tem uma boa base, pelo que não precisa de ser refeito de raiz; apenas podemos otimizar pontos específicos com ${oppsJoined} e reduzir eventuais custos fixos.`
        : `Visitámos o seu website${siteRef ? ` (${siteRef})` : ''} e notámos alguns aspetos que podem estar a reduzir contactos no telemóvel, nomeadamente ${
            issuesJoined || 'velocidade de carregamento e facilidade de contacto'
          }.\n\nPara resolver estes pontos, podemos tratar de ${oppsJoined}, deixando o site rápido, seguro e prático para novos clientes, além de criarmos aplicações personalizadas se precisarem.`;

    return {
      generationMode: 'rule_engine',
      languageUsed: 'pt',
      priceIncluded: priceDecision.include,
      priceDecisionReason: priceDecision.reason,
      subject: isNoSite
        ? `Uma ideia para a presença online do seu negócio em ${business.city}`
        : `Uma nota rápida sobre o seu site (${siteRef})`,
      body: `${greeting}\n\nsomos a empresa ${senderName} e dedicamo-nos à criação de websites e aplicações à medida.\n\n${middleFlow}${priceBlock}\n\nSe quiser falar connosco ou esclarecer alguma dúvida sem compromisso, basta responder diretamente a este e-mail (${botEmail}) ou contactar-nos pelo telefone ${phoneIntl}.\n\nCom os melhores cumprimentos,\n${signature}`,
    };
  }

  // English natural & connected
  const greeting = ownerName ? `Hello ${ownerName},` : 'Hello,';
  const issuesJoined = joinNaturalList(localizedIssues, 'and');
  const oppsJoined = joinNaturalList(
    localizedOpps.length > 0 ? localizedOpps : [localizedService || 'a fast, modern website upgrade'],
    'and'
  );

  const middleFlow = isNoSite
    ? `While looking at local businesses in ${business.city}, we noticed you ${
        business.presence_category === 'B'
          ? 'currently rely mainly on social pages without a dedicated website linked'
          : 'do not have an official website linked in public directories yet'
      }. Since most customers now search on Google from their phones before reaching out, having a direct site makes a real difference.\n\nWe can solve that for you with ${oppsJoined}, and we also build custom apps if you ever need online booking or smoother internal workflows.`
    : isStrongSite
      ? `We took a look at your website${siteRef ? ` (${siteRef})` : ''} and the foundation is already solid, so a full rebuild is unnecessary. That said, we can still add targeted improvements through ${oppsJoined} to streamline mobile inquiries and trim any unnecessary recurring platform costs.`
      : `We took a quick look at your website${siteRef ? ` (${siteRef})` : ''} and noticed a few things that may be costing you mobile inquiries, especially ${
          issuesJoined || 'mobile layout and quick contact visibility'
        }.\n\nTo fix these issues, we can help with ${oppsJoined} so visitors on phones can easily learn what you offer and reach out in one tap—and we can also build custom web or mobile apps whenever needed.`;

  return {
    generationMode: 'rule_engine',
    languageUsed: 'en',
    priceIncluded: priceDecision.include,
    priceDecisionReason: priceDecision.reason,
    subject: isNoSite
      ? `A quick idea for your online presence in ${business.city}`
      : `Quick note regarding your website (${siteRef})`,
    body: `${greeting}\n\nwe are ${senderName}, a company specializing in custom website and app development for businesses.\n\n${middleFlow}${priceBlock}\n\nIf you would like to chat or ask any questions with zero obligation, feel free to reply directly to this email (${botEmail}) or reach us by phone at ${phoneIntl}.\n\nBest regards,\n${signature}`,
  };
}

export async function generateStructuredProposal(business: BusinessRecord): Promise<{
  title: string;
  executive_summary: string;
  current_situation: string;
  verified_issues: string[];
  opportunities: string[];
  proposed_solution: string;
  features: string[];
  price_min_eur: number;
  price_max_eur: number;
  timeline: string;
  benefits: string[];
  next_steps: string[];
}> {
  const isNoSite = business.presence_category === 'A' || business.presence_category === 'B';
  const currentSituation = isNoSite
    ? `${business.name} opera nel settore ${business.category} a ${business.city} (${business.country}). Dalla verifica effettuata su OpenStreetMap e fonti pubbliche, l'attività ${
        business.presence_category === 'B'
          ? 'risulta presente solo tramite canali social e non dispone di un sito web proprietario'
          : 'non risulta ancora collegata a un sito web ufficiale nelle fonti Open Data'
      }.`
    : `${business.name} dispone attualmente del sito ${business.website_url}, analizzato tecnicamente con un punteggio complessivo di ${
        business.website_score ?? 'N/D'
      }/100 (${business.score_breakdown?.classification || 'da verificare'}).`;

  const benefits = isNoSite
    ? [
        'Visibilità diretta nelle ricerche locali su Google e mappe senza dipendere esclusivamente dai social',
        'Canale proprietario chiaro con contatti immediati, orari e presentazione professionale',
        'Riduzione della dispersione di clienti verso concorrenti già dotati di presenza web',
      ]
    : [
        'Esperienza fluida da smartphone e tablet con riduzione dell\'abbandono degli utenti',
        'Maggiore affidabilità tecnica (HTTPS, velocità di risposta e struttura SEO aggiornata)',
        'Percorsi di contatto o prenotazione più evidenti per trasformare i visitatori in clienti',
      ];

  return {
    title: `Proposta Commerciale — ${business.recommended_service || 'Soluzione Digitale'} per ${business.name}`,
    executive_summary: `Progetto personalizzato per ${business.name} (${business.city}) finalizzato a rafforzare l'acquisizione clienti e l'efficacia digitale nel settore ${business.category}, con budget indicativo ${business.price_min_eur}–${business.price_max_eur} € e consegna stimata in ${business.estimated_timeline || '2–4 settimane'}.`,
    current_situation: currentSituation,
    verified_issues: business.issues.length > 0 ? business.issues : ['Opportunità di potenziamento della presenza digitale verificata'],
    opportunities: business.opportunities,
    proposed_solution: `${business.recommended_service}: ${business.ai_summary || 'Realizzazione o ammodernamento su misura orientato a prestazioni, usabilità mobile e generazione contatti.'}`,
    features: business.opportunities.length > 0 ? business.opportunities : ['Design responsive mobile-first', 'Modulo contatto conforme GDPR', 'Ottimizzazione SEO locale e HTTPS'],
    price_min_eur: business.price_min_eur || 500,
    price_max_eur: business.price_max_eur || 1200,
    timeline: business.estimated_timeline || '2–3 settimane',
    benefits,
    next_steps: [
      'Conferma degli obiettivi e raccolta materiali dell\'attività (logo, foto, listino/servizi)',
      'Presentazione prototipo grafico entro 5 giorni lavorativi dall\'avvio',
      'Sviluppo, test su smartphone e pubblicazione sul dominio ufficiale',
    ],
  };
}

export function generateItalianSalesCallScript(business: BusinessRecord): {
  subject: string;
  body: string;
} {
  const senderName = getSetting('sender_name', 'Cato Enterprise').trim() || 'Cato Enterprise';
  const rawSenderCompany = getSetting('sender_company', '').trim();
  const senderCompany =
    rawSenderCompany && rawSenderCompany.toLowerCase() !== senderName.toLowerCase() ? rawSenderCompany : '';
  const introSender = senderCompany ? `${senderName} di ${senderCompany}` : senderName;

  const isAPlus = business.lead_score > 95;
  const hasSite = Boolean(business.website_url && business.website_url.trim());
  const isNoSite = !hasSite && (business.presence_category === 'A' || business.presence_category === 'B');
  const gdprCompliance = business.site_gdpr_compliance || business.score_breakdown?.gdprCompliance || null;
  const gdprStatus = business.site_gdpr_status || gdprCompliance?.status || 'unchecked';
  const hasGdprGap = hasSite && (gdprStatus === 'non_compliant' || gdprStatus === 'partial');
  const gdprMissingText = gdprCompliance?.missingItems?.slice(0, 3).join('; ') || 'informativa privacy, cookie banner o consenso moduli';

  const tierLabel = isAPlus
    ? hasGdprGap
      ? 'Super Speciale A+ · GDPR Sito'
      : 'Super Speciale A+'
    : hasGdprGap
      ? 'Categoria A · Adeguamento GDPR Sito'
      : 'Categoria A (senza sito web)';
  const priceRange =
    business.price_max_eur > 0
      ? `${formatEur(business.price_min_eur || 500)} – ${formatEur(business.price_max_eur)}`
      : 'preventivo trasparente su misura';
  const timeline = business.estimated_timeline || '2–3 settimane';

  const observation = isNoSite
    ? `Guardando le attività di ${business.category} su ${business.city}, abbiamo visto la vostra scheda ma non risulta collegato un sito web ufficiale (o risulta solo un riferimento parziale). Molti clienti oggi cercano prima su Google da smartphone e vanno dai concorrenti che mostrano subito servizi, orari e prenotazioni.`
    : hasGdprGap
      ? `Abbiamo effettuato un controllo tecnico sul vostro sito (${business.website_url}): dal punto di vista GDPR risultano criticità (${gdprMissingText}), con rischio di sanzioni del Garante Privacy, oltre a ${
          business.issues.slice(0, 2).join(' e ') || 'margini di miglioramento su velocità e conversione da mobile'
        }.`
      : `Abbiamo dato un'occhiata tecnica veloce al vostro sito (${business.website_url}, punteggio ${business.website_score ?? 'N/D'}/100): in particolare ${
          business.issues.slice(0, 2).join(' e ') || 'si possono migliorare caricamento da telefono e contatti rapidi'
        }.`;

  const valuePitch = hasGdprGap
    ? `Possiamo mettere a norma GDPR il sito (Privacy Policy Art. 13, Cookie Banner a consenso preventivo, P.IVA/Titolare e moduli conformi) insieme a "${business.recommended_service}" in ${timeline} (${priceRange} chiavi in mano una tantum), senza stravolgere l'operatività.`
    : business.recommended_category === 'cost_reduction'
      ? `Senza rifare tutto da zero, possiamo snellire il sito e abbattere i costi fissi di piattaforma/manutenzione in ${timeline} (${priceRange} una tantum, zero vincoli).`
      : `Possiamo preparare in ${timeline} "${business.recommended_service}" (${priceRange} chiavi in mano una tantum, con bozza visiva mostrata prima di decidere), così chi vi cerca a ${business.city} trova subito contatti, servizi e preventivi senza passare da portali a commissione.`;

  const subject = `[Chiamata Sales · ${tierLabel}] ${business.name} (${business.city})`;
  const body = [
    `1) APERTURA (10 secondi)`,
    `«Buongiorno, parlo con il titolare o responsabile di ${business.name}? Sono ${introSender}. Chiamo velocemente per una segnalazione concreta sulla visibilità online${hasGdprGap ? ' e sulla conformità GDPR del sito' : ''} della vostra attività a ${business.city} — le rubo 60 secondi?»`,
    ``,
    `2) COSA ABBIAMO OSSERVATO`,
    `«${observation}»`,
    ``,
    `3) PROPOSTA CONCRETA E COSTI CHIARI`,
    `«${valuePitch} Realizziamo anche app o moduli prenotazione su misura, ma partiamo sempre da una chiamata di 10 minuti per vedere se vi serve davvero.»`,
    ``,
    `4) OBIEZIONI RAPIDE & CHIUSURA APPUNTAMENTO`,
    hasGdprGap
      ? `• Se dice "Abbiamo già chi ci segue / Penso sia a posto": «Capisco benissimo! Proprio per questo segnalo solo le parti oggettive rilevate sul sito (${gdprMissingText}): in 10 minuti le mostro cosa manca per evitare sanzioni del Garante.»`
      : `• Se dice "Abbiamo già Facebook/Instagram": «I social vanno benissimo, ma chi cerca su Google "${business.category} ${business.city}" senza un sito diretto spesso sceglie altro; il sito lavora h24 senza commissioni.»`,
    `• Se dice "Adesso non ho tempo / Mandami una mail": «Certo! Le mando un riepilogo trasparente di 5 righe e ci sentiamo giovedì o venerdì 10 minuti solo per mostrare l'anteprima gratuita — qual è l'email migliore?»`,
    `• Chiusura: «Le va se fissiamo 10 minuti in video o al telefono questa settimana senza alcun impegno?»`,
  ].join('\n');

  return { subject, body };
}

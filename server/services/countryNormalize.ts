interface CountryGroupDef {
  canonical: string;
  code: string;
  aliases: string[];
}

const COUNTRY_GROUPS: CountryGroupDef[] = [
  { canonical: 'Italia', code: 'ITA', aliases: ['italia', 'italy', 'ita', 'it'] },
  {
    canonical: 'Stati Uniti',
    code: 'USA',
    aliases: [
      "stati uniti d'america",
      'stati uniti',
      'united states',
      'united states of america',
      'usa',
      'us',
    ],
  },
  { canonical: 'Germania', code: 'DEU', aliases: ['germania', 'germany', 'deutschland', 'deu', 'de'] },
  {
    canonical: 'Svizzera',
    code: 'CHE',
    aliases: ['svizzera', 'switzerland', 'schweiz', 'suisse', 'schweiz/suisse/svizzera/svizra', 'che', 'ch'],
  },
  { canonical: 'Canada', code: 'CAN', aliases: ['canada', 'can', 'ca'] },
  { canonical: 'Francia', code: 'FRA', aliases: ['francia', 'france', 'fra', 'fr'] },
  {
    canonical: 'Regno Unito',
    code: 'GBR',
    aliases: ['regno unito', 'united kingdom', 'great britain', 'uk', 'gb', 'gbr', 'inghilterra'],
  },
  {
    canonical: 'Paesi Bassi',
    code: 'NLD',
    aliases: ['paesi bassi', 'netherlands', 'nederland', 'olanda', 'nld', 'nl'],
  },
  {
    canonical: 'Irlanda',
    code: 'IRL',
    aliases: ['irlanda', 'ireland', 'éire / ireland', 'eire', 'irl', 'ie'],
  },
  {
    canonical: 'Belgio',
    code: 'BEL',
    aliases: ['belgio', 'belgium', 'belgië / belgique / belgien', 'belgie', 'belgique', 'bel', 'be'],
  },
  { canonical: 'Austria', code: 'AUT', aliases: ['austria', 'österreich', 'osterreich', 'aut', 'at'] },
  { canonical: 'Australia', code: 'AUS', aliases: ['australia', 'aus', 'au'] },
  { canonical: 'Svezia', code: 'SWE', aliases: ['svezia', 'sweden', 'sverige', 'swe', 'se'] },
  { canonical: 'Norvegia', code: 'NOR', aliases: ['norvegia', 'norway', 'norge', 'nor', 'no'] },
  { canonical: 'Finlandia', code: 'FIN', aliases: ['finlandia', 'finland', 'suomi', 'fin', 'fi'] },
  { canonical: 'Danimarca', code: 'DNK', aliases: ['danimarca', 'denmark', 'danmark', 'dnk', 'dk'] },
  {
    canonical: 'Nuova Zelanda',
    code: 'NZL',
    aliases: ['nuova zelanda', 'new zealand', 'new zealand / aotearoa', 'nzl', 'nz'],
  },
  {
    canonical: 'Lussemburgo',
    code: 'LUX',
    aliases: ['lussemburgo', 'luxembourg', 'lëtzebuerg', 'lux', 'lu'],
  },
  {
    canonical: 'Emirati Arabi Uniti',
    code: 'ARE',
    aliases: ['emirati arabi uniti', 'united arab emirates', 'uae', 'dubai', 'الإمارات العربية المتحدة', 'are', 'ae'],
  },
  { canonical: 'Singapore', code: 'SGP', aliases: ['singapore', 'sgp', 'sg'] },
  { canonical: 'Giappone', code: 'JPN', aliases: ['giappone', 'japan', '日本', 'jpn', 'jp'] },
  {
    canonical: 'Corea del Sud',
    code: 'KOR',
    aliases: ['corea del sud', 'south korea', '대한민국', 'korea', 'kor', 'kr'],
  },
  { canonical: 'Spagna', code: 'ESP', aliases: ['spagna', 'spain', 'españa', 'espana', 'esp', 'es'] },
  { canonical: 'Portogallo', code: 'PRT', aliases: ['portogallo', 'portugal', 'prt', 'pt'] },
  { canonical: 'Grecia', code: 'GRC', aliases: ['grecia', 'greece', 'ελλάδα', 'grc', 'gr'] },
  { canonical: 'Polonia', code: 'POL', aliases: ['polonia', 'poland', 'polska', 'pol', 'pl'] },
  { canonical: 'Kenya', code: 'KEN', aliases: ['kenya', 'ken', 'ke'] },
  { canonical: 'Thailandia', code: 'THA', aliases: ['thailandia', 'thailand', 'tha', 'th'] },
  { canonical: 'Turchia', code: 'TUR', aliases: ['turchia', 'turkey', 'türkiye', 'tur', 'tr'] },
  { canonical: 'San Marino', code: 'SMR', aliases: ['san marino', 'smr', 'sm'] },
];

const aliasToGroup = new Map<string, CountryGroupDef>();
for (const group of COUNTRY_GROUPS) {
  aliasToGroup.set(group.canonical.toLowerCase(), group);
  aliasToGroup.set(group.code.toLowerCase(), group);
  for (const alias of group.aliases) {
    aliasToGroup.set(alias.toLowerCase(), group);
  }
}

export function canonicalizeCountry(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  const match = aliasToGroup.get(clean.toLowerCase());
  return match ? match.canonical : clean;
}

export function getCountryShortCode(rawOrCanonical: string): string {
  const clean = String(rawOrCanonical || '').trim();
  if (!clean) return '';
  const match = aliasToGroup.get(clean.toLowerCase());
  if (match) return match.code;
  return clean.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'INT';
}

export function expandCountryAliases(selectedCountries: string[]): string[] {
  const expanded = new Set<string>();
  for (const rawItem of selectedCountries) {
    const clean = String(rawItem || '').trim().toLowerCase();
    if (!clean) continue;
    const match = aliasToGroup.get(clean);
    if (match) {
      expanded.add(match.canonical.toLowerCase());
      for (const alias of match.aliases) {
        expanded.add(alias.toLowerCase());
      }
    } else {
      expanded.add(clean);
    }
  }
  return Array.from(expanded);
}

export function buildCountrySqlCondition(
  columnExpr: string,
  selectedCountries: string[]
): { sql: string; params: string[] } {
  const expanded = expandCountryAliases(selectedCountries);
  if (expanded.length === 0) {
    return { sql: '', params: [] };
  }
  const placeholders = expanded.map(() => '?').join(', ');
  return {
    sql: `LOWER(TRIM(${columnExpr})) IN (${placeholders})`,
    params: expanded,
  };
}

export interface AvailableCountryOption {
  value: string;
  code: string;
  count: number;
}

export function groupAvailableCountries(
  rows: Array<{ value: string; count: number }>
): AvailableCountryOption[] {
  const merged = new Map<string, AvailableCountryOption>();
  for (const row of rows) {
    const rawVal = String(row.value || '').trim();
    if (!rawVal) continue;
    const canonical = canonicalizeCountry(rawVal);
    const code = getCountryShortCode(canonical);
    const prev = merged.get(canonical);
    if (prev) {
      prev.count += Number(row.count || 0);
    } else {
      merged.set(canonical, {
        value: canonical,
        code,
        count: Number(row.count || 0),
      });
    }
  }
  return Array.from(merged.values()).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

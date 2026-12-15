// Country and place names used to read structured location fields and to
// recognise a location label inside a job title.

const ISO_CODES = (
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ ' +
  'CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB ' +
  'GD GE GH GI GL GM GN GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI ' +
  'KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV ' +
  'MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC ' +
  'SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ ' +
  'VA VC VE VN VU WS YE ZA ZM ZW'
).split(' ');

/** Names sources use that differ from the standard English country name. */
const ALIASES: Record<string, string> = {
  usa: 'US',
  us: 'US',
  'united states of america': 'US',
  uk: 'GB',
  'great britain': 'GB',
  england: 'GB',
  uae: 'AE',
  czechia: 'CZ',
  'czech republic': 'CZ',
  turkey: 'TR',
  'hong kong': 'HK',
  macau: 'MO',
  macao: 'MO',
  'south korea': 'KR',
  'north korea': 'KP',
  russia: 'RU',
  vietnam: 'VN',
  'viet nam': 'VN',
  'ivory coast': 'CI',
  "cote d'ivoire": 'CI',
  'cape verde': 'CV',
  'cabo verde': 'CV',
  myanmar: 'MM',
  burma: 'MM',
  palestine: 'PS',
  'democratic republic of the congo': 'CD',
  'republic of the congo': 'CG',
  'bosnia and herzegovina': 'BA',
  'trinidad and tobago': 'TT',
  'antigua and barbuda': 'AG',
  'north macedonia': 'MK',
  eswatini: 'SZ',
  swaziland: 'SZ',
  holland: 'NL',
};

export function simplifyName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'")
    .replace(/&/g, ' and ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });

export function countryName(code: string): string {
  try {
    return displayNames.of(code) ?? code;
  } catch {
    return code;
  }
}

const NAME_TO_CODE = new Map<string, string>(
  ISO_CODES.map((code): [string, string] => [simplifyName(countryName(code)), code]).concat(
    Object.entries(ALIASES)
  )
);

/** ISO-2 code for a country name, or null when the name is not recognised. */
export function countryCode(name: string): string | null {
  return NAME_TO_CODE.get(simplifyName(name)) ?? null;
}

export const COUNTRIES: { code: string; name: string }[] = ISO_CODES.map(code => ({
  code,
  name: countryName(code),
})).sort((a, b) => a.name.localeCompare(b.name));

const COUNTRY_CODES = new Set(ISO_CODES);
export const isCountryCode = (value: string): boolean => COUNTRY_CODES.has(value);

const SRI_LANKAN_PLACES = [
  'ampara', 'anuradhapura', 'badulla', 'batticaloa', 'colombo', 'galle', 'gampaha', 'hambantota',
  'jaffna', 'kalutara', 'kandy', 'kegalle', 'kilinochchi', 'kurunegala', 'mannar', 'matale', 'matara',
  'moneragala', 'mullaitivu', 'nuwara eliya', 'polonnaruwa', 'puttalam', 'ratnapura', 'trincomalee',
  'vavuniya', 'battaramulla', 'dehiwala', 'homagama', 'kaduwela', 'kelaniya', 'kiribathgoda', 'kottawa',
  'maharagama', 'malabe', 'moratuwa', 'mount lavinia', 'negombo', 'nugegoda', 'panadura',
  'rajagiriya', 'wattala', 'island wide', 'islandwide',
];

const PLACES = new Set(
  Array.from(NAME_TO_CODE.keys()).concat(SRI_LANKAN_PLACES, [
    'europe', 'eu', 'emea', 'apac', 'latam', 'asia', 'africa', 'north america', 'south america',
  ])
);

/** Whether the whole text is a known place, such as "Colombo" or "UK". */
export function isPlace(text: string): boolean {
  return PLACES.has(simplifyName(text).replace(/-/g, ' '));
}

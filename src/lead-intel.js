export const SITE_TYPES = [
  'sem-site',
  'so-instagram',
  'cardapio-digital',
  'site-gratuito',
  'site-proprio',
];

const SOCIAL_HOSTS = ['instagram.com', 'linktr.ee', 'bio.link', 'beacons.ai', 'facebook.com', 'fb.com'];
const MENU_HOSTS = ['ifood.com', 'anota.ai', 'goomer.app', 'menudino', 'cardapioweb', 'pedir.to', 'ola.click', 'saipos.com'];
const FREE_SITE_HOSTS = ['sites.google.com', 'wixsite.com', 'blogspot.com', 'wordpress.com', 'canva.site', 'webnode.'];

function cleanUrl(value) {
  const str = String(value ?? '').trim();
  if (!str) return null;
  const lower = str.toLowerCase();
  if (lower === 'sem site' || lower === 'nao possui site' || lower === 'não possui site') return null;
  return str;
}

export function sanitizeCsvCell(value) {
  const str = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(str)) {
    return "'" + str;
  }
  return str;
}

export function normalizeLeadLinks(lead = {}) {
  const websiteUrl = cleanUrl(lead.websiteUrl);
  let instagramUrl = cleanUrl(lead.instagramUrl);
  let menuUrl = cleanUrl(lead.menuUrl);

  if (websiteUrl) {
    const lower = websiteUrl.toLowerCase();
    if (!instagramUrl && lower.includes('instagram.com')) instagramUrl = websiteUrl;
    if (!menuUrl && MENU_HOSTS.some((h) => lower.includes(h))) menuUrl = websiteUrl;
  }

  return { websiteUrl, instagramUrl, menuUrl };
}

export function detectSiteType(links = {}) {
  const { websiteUrl, instagramUrl, menuUrl } = normalizeLeadLinks(links);
  if (!websiteUrl) {
    if (instagramUrl) return 'so-instagram';
    if (menuUrl) return 'cardapio-digital';
    return 'sem-site';
  }
  const lower = websiteUrl.toLowerCase();
  if (SOCIAL_HOSTS.some((h) => lower.includes(h))) return 'so-instagram';
  if (MENU_HOSTS.some((h) => lower.includes(h))) return 'cardapio-digital';
  if (FREE_SITE_HOSTS.some((h) => lower.includes(h))) return 'site-gratuito';
  return 'site-proprio';
}

export function digitalGapLabel(siteType) {
  switch (siteType) {
    case 'sem-site': return 'Sem site';
    case 'so-instagram': return 'Só Instagram / Link na bio';
    case 'cardapio-digital': return 'Só cardápio digital';
    case 'site-gratuito': return 'Site gratuito / básico';
    case 'site-proprio': return 'Possui site próprio';
    default: return 'Sem site';
  }
}

export function calculateLeadScore({ siteType, rating, reviewCount, phoneE164, address }) {
  let score = 0;
  if (siteType === 'sem-site') score += 40;
  else if (siteType === 'site-gratuito') score += 30;
  else if (siteType === 'so-instagram' || siteType === 'cardapio-digital') score += 25;
  else if (siteType === 'site-proprio') score += 10;

  const numRating = rating === null || rating === undefined ? 0 : Number(rating);
  if (numRating >= 4.5) score += 20;
  else if (numRating >= 4.0) score += 12;
  else if (numRating > 0) score += 5;

  const numReviews = reviewCount === null || reviewCount === undefined ? 0 : Number(reviewCount);
  if (numReviews >= 50) score += 20;
  else if (numReviews >= 15) score += 12;
  else if (numReviews >= 5) score += 6;

  if (phoneE164) score += 15;
  if (address && String(address).trim().length >= 5) score += 5;

  return Math.min(100, score);
}

// The mark of the site: a pin on the map for the trip, wearing the bow tie of a butler. Drawn on a field of 64.
export const SIGN = '#173f8a';
const PIN = 'M32 4.5C18.6 4.5 8.5 14.2 8.5 27 8.5 42.5 32 60.5 32 60.5S55.5 42.5 55.5 27C55.5 14.2 45.4 4.5 32 4.5Z';
const TIE = 'M15.3 18.5C15.3 15.7 17.7 14.6 20 16.1L28.3 21.9C29.2 21 30.6 20.8 32 20.8S34.8 21 35.7 21.9L44 16.1C46.3 14.6 48.7 15.7 48.7 18.5V35.5C48.7 38.3 46.3 39.4 44 37.9L35.7 32.1C34.8 33 33.4 33.2 32 33.2S29.2 33 28.3 32.1L20 37.9C17.7 39.4 15.3 38.3 15.3 35.5Z';
export const mark = `<path d="${PIN}" fill="white"/><path d="${TIE}" fill="${SIGN}"/>`;
// On a blue ground, with its corners round or cut to `scale` for phones that shape icons themselves.
export const icon = (size, { round = 0, scale = 1 } = {}) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><rect width="64" height="64" rx="${round}" fill="${SIGN}"/><g transform="translate(32 32) scale(${scale}) translate(-32 -32)">${mark}</g></svg>`;
// The mark alone, for a style sheet.
export const LOGO_CSS = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="6 2 52 61">${mark}</svg>`).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/%22/g, "'")}")`;

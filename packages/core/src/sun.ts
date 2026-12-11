// Sunrise and sunset from the standard "sunrise equation". Accurate to a
// couple of minutes, which is plenty for switching lights.

const rad = (deg: number): number => (deg * Math.PI) / 180;
const DAY_MS = 86_400_000;
const J2000 = 2451545;
const UNIX_EPOCH_JD = 2440587.5;

export interface SunTimes {
  sunrise: number;
  sunset: number;
}

/**
 * Sun times (epoch ms) for the local calendar day containing `date`.
 * Returns null during polar day or night, when the sun does not cross the horizon.
 */
export function sunTimes(date: Date, latitude: number, longitude: number): SunTimes | null {
  // Days since J2000 for noon UTC of the local calendar date.
  const n = Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12) / DAY_MS + UNIX_EPOCH_JD - J2000);
  const meanSolar = n - longitude / 360;
  const anomaly = (357.5291 + 0.98560028 * meanSolar) % 360;
  const centre = 1.9148 * Math.sin(rad(anomaly)) + 0.02 * Math.sin(rad(2 * anomaly)) + 0.0003 * Math.sin(rad(3 * anomaly));
  const eclipticLon = (anomaly + centre + 180 + 102.9372) % 360;
  const transit = J2000 + meanSolar + 0.0053 * Math.sin(rad(anomaly)) - 0.0069 * Math.sin(rad(2 * eclipticLon));
  const sinDecl = Math.sin(rad(eclipticLon)) * Math.sin(rad(23.4397));
  const cosDecl = Math.cos(Math.asin(sinDecl));
  const cosHour = (Math.sin(rad(-0.833)) - Math.sin(rad(latitude)) * sinDecl) / (Math.cos(rad(latitude)) * cosDecl);
  if (cosHour < -1 || cosHour > 1) return null;
  const hourAngle = (Math.acos(cosHour) * 180) / Math.PI / 360;
  const toMs = (julian: number): number => Math.round((julian - UNIX_EPOCH_JD) * DAY_MS);
  return { sunrise: toMs(transit - hourAngle), sunset: toMs(transit + hourAngle) };
}

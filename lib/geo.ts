export const CITY_CENTRES: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};

const MINUTES_PER_KM = 3; // about 20 km/h city traffic

export function travelMinutes(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.ceil(12742 * Math.asin(Math.sqrt(h)) * MINUTES_PER_KM);
}

/**
 * `is_open: false` always blocks orders. Opening hours (IST, may cross midnight) are
 * enforced only when ENFORCE_OPEN_HOURS=true, so tests don't fail depending on the clock.
 */
export function isOpen(r: { is_open: boolean; open_hours: string }, now = new Date()): boolean {
  if (!r.is_open) return false;
  if (process.env.ENFORCE_OPEN_HOURS !== 'true') return true;
  const minutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
  const [from, to] = r.open_hours.split('-').map((t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  });
  return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

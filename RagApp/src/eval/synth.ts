// Deterministic synthetic distractor text for scale tests. Pure TypeScript.
// Entities are invented so the real eval documents stay the only correct source for every question.

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORGS = ['Northwind Freight', 'Calder Systems', 'Zentrix Labs', 'Harbor & Pine', 'Veltro Energy', 'Mirabel Foods', 'Olsen Marine', 'Quillon Textiles', 'Fernhill Clinics', 'Tarsus Mining', 'Kestrel Avionics', 'Lumora Studios'];
const PROJECTS = ['Orion', 'Basalt', 'Meridian', 'Tundra', 'Cobalt', 'Sparrow', 'Atlas', 'Juniper', 'Nimbus', 'Granite', 'Vesper', 'Pioneer'];
const PEOPLE = ['Elena Marsh', 'Jonas Weber', 'Aiko Tanaka', 'Omar Haddad', 'Sofia Lindqvist', 'Rafael Costa', 'Ingrid Berg', 'Dev Malhotra', 'Chloe Martin', 'Tobias Krause'];
const CITIES = ['Lisbon', 'Gdansk', 'Osaka', 'Leeds', 'Porto', 'Bergen', 'Turin', 'Austin', 'Perth', 'Lyon', 'Cork', 'Malmo'];
const UNITS = ['pallets', 'units', 'tickets', 'orders', 'samples', 'licences', 'shipments', 'inspections'];

type Gen = (r: () => number, pick: <T>(xs: T[]) => T, n: (lo: number, hi: number) => number) => string;

const TEMPLATES: Gen[] = [
  (r, p, n) => `${p(ORGS)} reported ${n(120, 9800)} ${p(UNITS)} in week ${n(1, 52)}, which is ${n(2, 31)} percent ${r() < 0.5 ? 'above' : 'below'} plan for the ${p(CITIES)} site.`,
  (r, p, n) => `Project ${p(PROJECTS)} is led by ${p(PEOPLE)} and is scheduled to finish on ${n(1, 28)} ${p(['May', 'June', 'September', 'October', 'November'])} ${n(2025, 2028)}.`,
  (r, p, n) => `The ${p(CITIES)} office signed a ${n(2, 7)} year contract with ${p(ORGS)} worth ${n(40, 900)},000 euros per year.`,
  (r, p, n) => `According to the audit of ${p(ORGS)}, ${n(3, 19)} of ${n(20, 60)} checked processes needed changes before the end of ${p(['Q1', 'Q2', 'Q3', 'Q4'])}.`,
  (r, p, n) => `${p(PEOPLE)} asked the ${p(CITIES)} team to review ${n(5, 80)} open ${p(['requests', 'incidents', 'invoices', 'drawings'])} and report by ${p(['Monday', 'Wednesday', 'Friday'])}.`,
  (r, p, n) => `The maintenance window for the ${p(PROJECTS)} platform lasts ${n(1, 6)} hours and starts at ${n(0, 23)}:${p(['00', '15', '30', '45'])} local time.`,
  (r, p, n) => `Inventory at ${p(CITIES)} holds ${n(300, 52000)} ${p(UNITS)}; the reorder level for ${p(PROJECTS)} parts is ${n(40, 600)}.`,
  (r, p, n) => `Training for the ${p(PROJECTS)} rollout takes ${n(1, 5)} days and is run by ${p(PEOPLE)} in ${p(CITIES)}, with ${n(8, 40)} seats per session.`,
  (r, p, n) => `${p(ORGS)} expects a temperature range of ${n(-10, 5)} to ${n(15, 38)} degrees Celsius in the ${p(CITIES)} warehouse during ${p(['winter', 'spring', 'summer', 'autumn'])}.`,
  (r, p, n) => `The steering note for ${p(PROJECTS)} lists ${n(2, 9)} risks; the largest concerns delivery from ${p(ORGS)} and costs ${n(5, 40)} percent above estimate.`,
];

/** Build one synthetic passage of roughly `targetChars` characters. */
export function synthChunk(seed: number, targetChars = 360): string {
  const r = mulberry32(seed);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(r() * xs.length)];
  const num = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  let out = '';
  while (out.length < targetChars - 60) {
    out += (out ? ' ' : '') + TEMPLATES[Math.floor(r() * TEMPLATES.length)](r, pick, num);
  }
  return out;
}

/** Chunks for synthetic document number `docNo`, `count` chunks long, in the app's Chunk shape. */
export function synthDocument(docNo: number, count: number, targetChars = 360) {
  return Array.from({length: count}, (_, i) => ({
    index: i,
    page: null as number | null,
    heading: null as string | null,
    text: synthChunk(docNo * 100003 + i * 7919 + 1, targetChars),
  }));
}

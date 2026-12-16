/**
 * The sample listings of the demo account: the hosts' own six apartments in the centre of Levanto. Names and photos come
 * from the hosts' current website, the facts (people, size, beds, the price "from", amenities, check-in times) from
 * their current booking pages, as of December 2026; the descriptions are short summaries of those facts, written for
 * this page. Placeholders until the hosts enter the real values: the CIN (…DEMO…), the address ("example address")
 * and the notes for arriving guests. Walking minutes to the beach and the station are left out: neither source gives
 * them per apartment. The page marks these listings "Preview", and requests to them never reach the hosts.
 * seed.js gives them to the demo host; databases that still hold the five invented samples of earlier versions get
 * these instead, once (seed.js, updateLevantoSamples).
 */
import { TOWN_TAX } from "./listing.js";

/**
 * Tourist tax as the demo apartments apply it: Levanto's 2026 rule for tourist apartments (Giunta Comunale resolution
 * no. 179 of 13 November 2025 and art. 6 of the municipal regulation): €1.50 per person and night all year, at most
 * three consecutive nights, children exempt up to their 14th birthday. The Comune sets the rates every year; hosts
 * keep their own values per apartment (Edit apartment → Tourist tax). The figures live in listing.js (TOWN_TAX).
 */
export const LEVANTO_TAX = TOWN_TAX;

export const LEVANTO_APARTMENTS = [
  {
    name: "Napoleone", address: "Centre of Levanto, garden flat (example address)", photo: "/img/levanto/apts/napoleone.webp",
    checkin: "14:00", checkout: "10:00", cin: "IT011017C2DEMO0001",
    access_notes: "Self check-in: the key box code and the Wi-Fi code come with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 6, bedrooms: 2, bathrooms: 1, sqm: 70, price_from: 120,
      features: ["terrace", "garden", "wifi", "washer"],
      desc: {
        en: "70 m² in the centre of Levanto with a private garden and terrace. Two bedrooms (two single beds, one queen-size bed), a sofa bed for two in the living room, a kitchen and one bathroom. Wi-Fi and a washing machine.",
        it: "70 m² nel centro di Levanto, con giardino privato e terrazzo. Due camere (due letti singoli, un letto matrimoniale), divano letto per due in soggiorno, cucina e un bagno. Wi-Fi e lavatrice.",
        de: "70 m² im Zentrum von Levanto, mit eigenem Garten und Terrasse. Zwei Schlafzimmer (zwei Einzelbetten, ein Queensize-Bett), ein Schlafsofa für zwei im Wohnzimmer, Küche und ein Bad. WLAN und Waschmaschine.",
        fr: "70 m² au centre de Levanto, avec jardin privé et terrasse. Deux chambres (deux lits simples, un grand lit double), un canapé-lit pour deux dans le séjour, une cuisine et une salle de bain. Wi-Fi et lave-linge.",
      },
    },
  },
  {
    name: "Luigi XVI", address: "Centre of Levanto, garden flat (example address)", photo: "/img/levanto/apts/luigi16.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2DEMO0002",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 4, bedrooms: 1, bathrooms: 1, sqm: 60, price_from: 100,
      features: ["garden", "wifi", "washer"],
      desc: {
        en: "60 m² in the centre of Levanto, opening onto a private garden. One bedroom with a queen-size bed, a sofa bed for two in the living room and one bathroom. Wi-Fi and a washing machine.",
        it: "60 m² nel centro di Levanto, affacciati su un giardino privato. Una camera con letto matrimoniale, divano letto per due in soggiorno e un bagno. Wi-Fi e lavatrice.",
        de: "60 m² im Zentrum von Levanto, mit Zugang zu einem eigenen Garten. Ein Schlafzimmer mit Queensize-Bett, ein Schlafsofa für zwei im Wohnzimmer und ein Bad. WLAN und Waschmaschine.",
        fr: "60 m² au centre de Levanto, ouverts sur un jardin privé. Une chambre avec un grand lit double, un canapé-lit pour deux dans le séjour et une salle de bain. Wi-Fi et lave-linge.",
      },
    },
  },
  {
    // the hosts' website lists a garden, their booking page a balcony: the booking page is followed until they say
    name: "Luigi XIV", address: "Centre of Levanto (example address)", photo: "/img/levanto/apts/luigi14.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2DEMO0003",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 4, bedrooms: 1, bathrooms: 1, sqm: 50, price_from: 99,
      features: ["balcony", "wifi", "washer"],
      desc: {
        en: "50 m² in the centre of Levanto. One bedroom with a queen-size bed, a sofa bed for two in the living room, a kitchen and one bathroom. Wi-Fi, TV and a washing machine.",
        it: "50 m² nel centro di Levanto. Una camera con letto matrimoniale, divano letto per due in soggiorno, cucina e un bagno. Wi-Fi, TV e lavatrice.",
        de: "50 m² im Zentrum von Levanto. Ein Schlafzimmer mit Queensize-Bett, ein Schlafsofa für zwei im Wohnzimmer, Küche und ein Bad. WLAN, Fernseher und Waschmaschine.",
        fr: "50 m² au centre de Levanto. Une chambre avec un grand lit double, un canapé-lit pour deux dans le séjour, une cuisine et une salle de bain. Wi-Fi, télévision et lave-linge.",
      },
    },
  },
  {
    name: "Cicerone", address: "Centre of Levanto (example address)", photo: "/img/levanto/apts/cicerone.webp",
    checkin: "14:00", checkout: "10:00", cin: "IT011017C2DEMO0004",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 8, bedrooms: 2, bathrooms: 1, sqm: 70, price_from: 140,
      features: ["garden", "wifi", "ac", "washer", "dishwasher"],
      desc: {
        en: "70 m² for up to eight in the centre of Levanto, with a private garden. Two bedrooms, one with two single beds, the other with a queen-size bed and a bunk bed, two single sofa beds in the living room, a kitchen with dishwasher and one bathroom. Air conditioning, Wi-Fi and a washing machine.",
        it: "70 m² fino a otto persone nel centro di Levanto, con giardino privato. Due camere, una con due letti singoli, l'altra con letto matrimoniale e letto a castello, due divani letto singoli in soggiorno, cucina con lavastoviglie e un bagno. Aria condizionata, Wi-Fi e lavatrice.",
        de: "70 m² für bis zu acht Personen im Zentrum von Levanto, mit eigenem Garten. Zwei Schlafzimmer, eines mit zwei Einzelbetten, das andere mit Queensize-Bett und Etagenbett, zwei Einzel-Schlafsofas im Wohnzimmer, Küche mit Geschirrspüler und ein Bad. Klimaanlage, WLAN und Waschmaschine.",
        fr: "70 m² pour huit personnes au plus, au centre de Levanto, avec jardin privé. Deux chambres, l'une avec deux lits simples, l'autre avec un grand lit double et des lits superposés, deux canapés-lits simples dans le séjour, une cuisine avec lave-vaisselle et une salle de bain. Climatisation, Wi-Fi et lave-linge.",
      },
    },
  },
  {
    name: "Charlot", address: "Centre of Levanto, flat with balcony (example address)", photo: "/img/levanto/apts/charlot.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2DEMO0005",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 4, bedrooms: 1, bathrooms: 1, sqm: 45, price_from: 81,
      features: ["balcony", "wifi", "washer"],
      desc: {
        en: "45 m² in the centre of Levanto with a balcony. One bedroom with a queen-size bed, a sofa bed for two in the living room and one bathroom. Wi-Fi, TV and a washing machine.",
        it: "45 m² nel centro di Levanto, con balcone. Una camera con letto matrimoniale, divano letto per due in soggiorno e un bagno. Wi-Fi, TV e lavatrice.",
        de: "45 m² im Zentrum von Levanto, mit Balkon. Ein Schlafzimmer mit Queensize-Bett, ein Schlafsofa für zwei im Wohnzimmer und ein Bad. WLAN, Fernseher und Waschmaschine.",
        fr: "45 m² au centre de Levanto, avec balcon. Une chambre avec un grand lit double, un canapé-lit pour deux dans le séjour et une salle de bain. Wi-Fi, télévision et lave-linge.",
      },
    },
  },
  {
    name: "Churchill", address: "Centre of Levanto, flat with balcony (example address)", photo: "/img/levanto/apts/churchill.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2DEMO0006",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 6, bedrooms: 2, bathrooms: 1, sqm: 70, price_from: 120,
      features: ["balcony", "wifi", "ac", "washer", "dishwasher"],
      desc: {
        en: "70 m² in the centre of Levanto with a balcony. Two bedrooms (two single beds, one queen-size bed), a sofa bed for two in the living room, a kitchen with dishwasher and one bathroom. Air conditioning, Wi-Fi and a washing machine.",
        it: "70 m² nel centro di Levanto, con balcone. Due camere (due letti singoli, un letto matrimoniale), divano letto per due in soggiorno, cucina con lavastoviglie e un bagno. Aria condizionata, Wi-Fi e lavatrice.",
        de: "70 m² im Zentrum von Levanto, mit Balkon. Zwei Schlafzimmer (zwei Einzelbetten, ein Queensize-Bett), ein Schlafsofa für zwei im Wohnzimmer, Küche mit Geschirrspüler und ein Bad. Klimaanlage, WLAN und Waschmaschine.",
        fr: "70 m² au centre de Levanto, avec balcon. Deux chambres (deux lits simples, un grand lit double), un canapé-lit pour deux dans le séjour, une cuisine avec lave-vaisselle et une salle de bain. Climatisation, Wi-Fi et lave-linge.",
      },
    },
  },
];

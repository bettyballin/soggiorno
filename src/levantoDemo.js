/**
 * The sample listings of the demo account: what the hosts offer on their website. Six apartments in the centre of
 * Levanto, two villas with a pool in the hills of Levanto, and one flat in Bonassola, the town next door, which
 * they let by the month. The names come from the hosts' website; the facts (people, size, beds, the price "from",
 * amenities, check-in times), the photos and the registration codes (CIN and CITRA, which every advert of a holiday
 * rental has to state) from their booking pages, as of December 2026; the descriptions are short summaries of
 * those facts, written for this page. `booking_id` is the number of the place's page on the hosts' booking site
 * (listing.js, BOOKING_SITE): the start page asks for the dates and the guests and opens that page, where the
 * price, the free dates and the booking itself are.
 * The flat in Bonassola has no booking page: the hosts' website gives two bedrooms, a sofa bed, two bathrooms, a
 * terrace, "30 days +", one photo and "contact for availability", and nothing else (no size, no number of people,
 * no price, no registration code). Its listing says so (`min_nights`, `contact`) and the page links to the hosts'
 * contact page (listing.js, HOSTS_CONTACT). It has no tourist-tax rule here: Levanto's is not Bonassola's.
 * Placeholders until the hosts enter the real values: the address ("example address") and the notes for arriving
 * guests; both stay private. Walking minutes to the beach and the station are left out: neither source gives them.
 * seed.js gives the listings to the demo host; databases with the samples of earlier versions are brought up to
 * date once (seed.js, updateLevantoSamples, addLevantoBooking and addLevantoPlaces).
 */
import { TOWN_TAX } from "./listing.js";

/**
 * Tourist tax as the demo apartments apply it: Levanto's 2026 rule for tourist apartments (Giunta Comunale resolution
 * no. 179 of 13 November 2025 and art. 6 of the municipal regulation): €1.50 per person and night all year, at most
 * three consecutive nights, children exempt up to their 14th birthday. The Comune sets the rates every year; hosts
 * keep their own values per apartment (Edit apartment → Tourist tax). The figures live in listing.js (TOWN_TAX).
 */
export const LEVANTO_TAX = TOWN_TAX;

/** The photos of a place, in the order of the gallery: <slug>-1.webp … with what each one shows. */
const photos = (slug, ...kinds) => kinds.map((kind, i) => ({ src: `/img/levanto/apts/${slug}-${i + 1}.webp`, kind }));
/** The codes the first versions gave the samples, in the order of the list below: how seed.js recognises an untouched one. */
export const OLD_SAMPLE_CIN = i => `IT011017C2DEMO000${i + 1}`;
/** The first set, the apartments in the centre: the list below starts with them, and what follows came later (seed.js, addLevantoPlaces). */
export const FIRST_SET = 6;

export const LEVANTO_APARTMENTS = [
  {
    name: "Napoleone", address: "Centre of Levanto, garden flat (example address)", photo: "/img/levanto/apts/napoleone-1.webp",
    checkin: "14:00", checkout: "10:00", cin: "IT011017C2SGL2VA4V", cir: "011017-LT-0335",
    access_notes: "Self check-in: the key box code and the Wi-Fi code come with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 6, bedrooms: 2, bathrooms: 1, sqm: 70, price_from: 120,
      features: ["terrace", "garden", "wifi", "washer"],
      booking_id: 52103290,
      photos: photos("napoleone", "terrace", "living", "living", "bedroom", "bedroom", "kitchen", "bathroom", "garden"),
      desc: {
        en: "70 m² in the centre of Levanto with a private garden and terrace. Two bedrooms (two single beds, one queen-size bed), a sofa bed for two in the living room, a kitchen and one bathroom. Wi-Fi and a washing machine.",
        it: "70 m² nel centro di Levanto, con giardino privato e terrazzo. Due camere (due letti singoli, un letto matrimoniale), divano letto per due in soggiorno, cucina e un bagno. Wi-Fi e lavatrice.",
        de: "70 m² im Zentrum von Levanto, mit eigenem Garten und Terrasse. Zwei Schlafzimmer (zwei Einzelbetten, ein Queensize-Bett), ein Schlafsofa für zwei im Wohnzimmer, Küche und ein Bad. WLAN und Waschmaschine.",
        fr: "70 m² au centre de Levanto, avec jardin privé et terrasse. Deux chambres (deux lits simples, un grand lit double), un canapé-lit pour deux dans le séjour, une cuisine et une salle de bain. Wi-Fi et lave-linge.",
      },
    },
  },
  {
    name: "Luigi XVI", address: "Centre of Levanto, garden flat (example address)", photo: "/img/levanto/apts/luigi16-1.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2BUCDKS2M", cir: "011017-LT-0143",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 4, bedrooms: 1, bathrooms: 1, sqm: 60, price_from: 100,
      features: ["garden", "wifi", "washer"],
      booking_id: 52103297,
      photos: photos("luigi16", "living", "living", "dining", "bedroom", "kitchen", "bathroom", "terrace", "garden"),
      desc: {
        en: "60 m² in the centre of Levanto, opening onto a private garden. One bedroom with a queen-size bed, a sofa bed for two in the living room and one bathroom. Wi-Fi and a washing machine.",
        it: "60 m² nel centro di Levanto, affacciati su un giardino privato. Una camera con letto matrimoniale, divano letto per due in soggiorno e un bagno. Wi-Fi e lavatrice.",
        de: "60 m² im Zentrum von Levanto, mit Zugang zu einem eigenen Garten. Ein Schlafzimmer mit Queensize-Bett, ein Schlafsofa für zwei im Wohnzimmer und ein Bad. WLAN und Waschmaschine.",
        fr: "60 m² au centre de Levanto, ouverts sur un jardin privé. Une chambre avec un grand lit double, un canapé-lit pour deux dans le séjour et une salle de bain. Wi-Fi et lave-linge.",
      },
    },
  },
  {
    // the hosts' website lists a garden, their booking page a balcony; its photos show a paved terrace on the ground
    // floor beside a hedge and a strip of lawn. The page says what the photos show (a terrace) until the hosts say
    name: "Luigi XIV", address: "Centre of Levanto (example address)", photo: "/img/levanto/apts/luigi14-1.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C22B5UYLEL", cir: "011017-LT-0365",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 4, bedrooms: 1, bathrooms: 1, sqm: 50, price_from: 99,
      features: ["terrace", "wifi", "washer"],
      booking_id: 52103284,
      photos: photos("luigi14", "living", "living", "dining", "bedroom", "kitchen", "bathroom", "terrace", "terrace"),
      desc: {
        en: "50 m² in the centre of Levanto. One bedroom with a queen-size bed, a sofa bed for two in the living room, a kitchen and one bathroom. Wi-Fi, TV and a washing machine.",
        it: "50 m² nel centro di Levanto. Una camera con letto matrimoniale, divano letto per due in soggiorno, cucina e un bagno. Wi-Fi, TV e lavatrice.",
        de: "50 m² im Zentrum von Levanto. Ein Schlafzimmer mit Queensize-Bett, ein Schlafsofa für zwei im Wohnzimmer, Küche und ein Bad. WLAN, Fernseher und Waschmaschine.",
        fr: "50 m² au centre de Levanto. Une chambre avec un grand lit double, un canapé-lit pour deux dans le séjour, une cuisine et une salle de bain. Wi-Fi, télévision et lave-linge.",
      },
    },
  },
  {
    name: "Cicerone", address: "Centre of Levanto (example address)", photo: "/img/levanto/apts/cicerone-1.webp",
    checkin: "14:00", checkout: "10:00", cin: "IT011017C22WVAKQQV", cir: "011017-LT-0416",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 8, bedrooms: 2, bathrooms: 1, sqm: 70, price_from: 140,
      features: ["garden", "wifi", "ac", "washer", "dishwasher"],
      booking_id: 52103293,
      photos: photos("cicerone", "dining", "living", "living", "bedroom", "bedroom", "bedroom", "kitchen", "bathroom"),
      desc: {
        en: "70 m² for up to eight in the centre of Levanto, with a private garden. Two bedrooms, one with two single beds, the other with a queen-size bed and a bunk bed, two single sofa beds in the living room, a kitchen with dishwasher and one bathroom. Air conditioning, Wi-Fi and a washing machine.",
        it: "70 m² fino a otto persone nel centro di Levanto, con giardino privato. Due camere, una con due letti singoli, l'altra con letto matrimoniale e letto a castello, due divani letto singoli in soggiorno, cucina con lavastoviglie e un bagno. Aria condizionata, Wi-Fi e lavatrice.",
        de: "70 m² für bis zu acht Personen im Zentrum von Levanto, mit eigenem Garten. Zwei Schlafzimmer, eines mit zwei Einzelbetten, das andere mit Queensize-Bett und Etagenbett, zwei Einzel-Schlafsofas im Wohnzimmer, Küche mit Geschirrspüler und ein Bad. Klimaanlage, WLAN und Waschmaschine.",
        fr: "70 m² pour huit personnes au plus, au centre de Levanto, avec jardin privé. Deux chambres, l'une avec deux lits simples, l'autre avec un grand lit double et des lits superposés, deux canapés-lits simples dans le séjour, une cuisine avec lave-vaisselle et une salle de bain. Climatisation, Wi-Fi et lave-linge.",
      },
    },
  },
  {
    name: "Charlot", address: "Centre of Levanto, flat with balcony (example address)", photo: "/img/levanto/apts/charlot-1.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2NIJ2E7AO", cir: "011017-LT-0147",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 4, bedrooms: 1, bathrooms: 1, sqm: 45, price_from: 81,
      features: ["balcony", "wifi", "washer"],
      booking_id: 52103265,
      photos: photos("charlot", "living", "living", "bedroom", "bedroom", "kitchen", "bathroom", "balcony", "view"),
      desc: {
        en: "45 m² in the centre of Levanto with a balcony. One bedroom with a queen-size bed, a sofa bed for two in the living room and one bathroom. Wi-Fi, TV and a washing machine.",
        it: "45 m² nel centro di Levanto, con balcone. Una camera con letto matrimoniale, divano letto per due in soggiorno e un bagno. Wi-Fi, TV e lavatrice.",
        de: "45 m² im Zentrum von Levanto, mit Balkon. Ein Schlafzimmer mit Queensize-Bett, ein Schlafsofa für zwei im Wohnzimmer und ein Bad. WLAN, Fernseher und Waschmaschine.",
        fr: "45 m² au centre de Levanto, avec balcon. Une chambre avec un grand lit double, un canapé-lit pour deux dans le séjour et une salle de bain. Wi-Fi, télévision et lave-linge.",
      },
    },
  },
  {
    name: "Churchill", address: "Centre of Levanto, flat with balcony (example address)", photo: "/img/levanto/apts/churchill-1.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2D8UZSGDF", cir: "011017-LT-0366",
    access_notes: "Self check-in: the key box code comes with the check-in link before arrival.",
    listing: {
      area: "centre", sleeps: 6, bedrooms: 2, bathrooms: 1, sqm: 70, price_from: 120,
      features: ["balcony", "wifi", "ac", "washer", "dishwasher"],
      booking_id: 52103288,
      photos: photos("churchill", "living", "living", "bedroom", "bedroom", "bedroom", "kitchen", "bathroom", "balcony"),
      desc: {
        en: "70 m² in the centre of Levanto with a balcony. Two bedrooms (two single beds, one queen-size bed), a sofa bed for two in the living room, a kitchen with dishwasher and one bathroom. Air conditioning, Wi-Fi and a washing machine.",
        it: "70 m² nel centro di Levanto, con balcone. Due camere (due letti singoli, un letto matrimoniale), divano letto per due in soggiorno, cucina con lavastoviglie e un bagno. Aria condizionata, Wi-Fi e lavatrice.",
        de: "70 m² im Zentrum von Levanto, mit Balkon. Zwei Schlafzimmer (zwei Einzelbetten, ein Queensize-Bett), ein Schlafsofa für zwei im Wohnzimmer, Küche mit Geschirrspüler und ein Bad. Klimaanlage, WLAN und Waschmaschine.",
        fr: "70 m² au centre de Levanto, avec balcon. Deux chambres (deux lits simples, un grand lit double), un canapé-lit pour deux dans le séjour, une cuisine avec lave-vaisselle et une salle de bain. Climatisation, Wi-Fi et lave-linge.",
      },
    },
  },
  {
    // the booking page calls the view "mountain view"; the hosts' website says the villa overlooks the bay, and the
    // photos show the sea beyond the pines: the page says sea view
    name: "Villa Mesco", address: "Hillside above Levanto (example address)", photo: "/img/levanto/apts/mesco-1.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2YPCJGNVH", cir: "011017-LT-0450",
    access_notes: "Arrival between 16:00 and 20:00. The way up to the villa comes with the check-in link before arrival.",
    listing: {
      area: "hillside", sleeps: 10, bedrooms: 5, bathrooms: 4, sqm: 200, price_from: 490,
      features: ["sea_view", "pool", "terrace", "garden", "wifi", "washer", "dishwasher", "parking"],
      booking_id: 52072433,
      photos: photos("mesco", "pool", "outside", "living", "dining", "kitchen", "bedroom", "bathroom", "view"),
      desc: {
        en: "A 200 m² villa on two floors on the hillside above Levanto, with a sea view, a garden and a private heated pool (5 × 2.5 m, open April to October). Five bedrooms (three with a queen-size bed, two with two single beds), four bathrooms, a living room and a kitchen with dishwasher. Terrace with barbecue, Wi-Fi, a washing machine and three parking spaces. No air conditioning.",
        it: "Villa di 200 m² su due piani sulla collina sopra Levanto, con vista mare, giardino e piscina privata riscaldata (5 × 2,5 m, aperta da aprile a ottobre). Cinque camere (tre con letto matrimoniale, due con due letti singoli), quattro bagni, soggiorno e cucina con lavastoviglie. Terrazzo con barbecue, Wi-Fi, lavatrice e tre posti auto. Senza aria condizionata.",
        de: "Villa mit 200 m² auf zwei Etagen am Hang über Levanto, mit Meerblick, Garten und eigenem beheiztem Pool (5 × 2,5 m, von April bis Oktober geöffnet). Fünf Schlafzimmer (drei mit Queensize-Bett, zwei mit zwei Einzelbetten), vier Bäder, Wohnzimmer und Küche mit Geschirrspüler. Terrasse mit Grill, WLAN, Waschmaschine und drei Parkplätze. Keine Klimaanlage.",
        fr: "Villa de 200 m² sur deux niveaux, sur la colline au-dessus de Levanto, avec vue sur la mer, jardin et piscine privée chauffée (5 × 2,5 m, ouverte d'avril à octobre). Cinq chambres (trois avec un grand lit double, deux avec deux lits simples), quatre salles de bain, un séjour et une cuisine avec lave-vaisselle. Terrasse avec barbecue, Wi-Fi, lave-linge et trois places de parking. Pas de climatisation.",
      },
    },
  },
  {
    name: "Villa Nespolo", address: "Hills of Levanto (example address)", photo: "/img/levanto/apts/nespolo-1.webp",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2ELRIII25", cir: "011017-LT-0474",
    access_notes: "Arrival between 16:00 and 20:00. The way to the villa comes with the check-in link before arrival.",
    listing: {
      area: "hillside", sleeps: 6, bedrooms: 2, bathrooms: 4, sqm: 120, price_from: 130,
      features: ["pool", "terrace", "garden", "wifi", "washer", "dishwasher", "parking"],
      booking_id: 52072387,
      photos: photos("nespolo", "pool", "living", "dining", "bedroom", "bedroom", "kitchen", "bathroom", "terrace"),
      desc: {
        en: "A 120 m² villa on two floors in the hills of Levanto, with a garden and a private pool (5 × 3 m). Two bedrooms (one queen-size bed, two single beds), a sofa bed for two in the living room, four bathrooms and a kitchen with dishwasher. Terrace with barbecue, Wi-Fi, a washing machine and three parking spaces. No air conditioning.",
        it: "Villa di 120 m² su due piani tra le colline di Levanto, con giardino e piscina privata (5 × 3 m). Due camere (un letto matrimoniale, due letti singoli), divano letto per due in soggiorno, quattro bagni e cucina con lavastoviglie. Terrazzo con barbecue, Wi-Fi, lavatrice e tre posti auto. Senza aria condizionata.",
        de: "Villa mit 120 m² auf zwei Etagen in den Hügeln von Levanto, mit Garten und eigenem Pool (5 × 3 m). Zwei Schlafzimmer (ein Queensize-Bett, zwei Einzelbetten), ein Schlafsofa für zwei im Wohnzimmer, vier Bäder und Küche mit Geschirrspüler. Terrasse mit Grill, WLAN, Waschmaschine und drei Parkplätze. Keine Klimaanlage.",
        fr: "Villa de 120 m² sur deux niveaux dans les collines de Levanto, avec jardin et piscine privée (5 × 3 m). Deux chambres (un grand lit double, deux lits simples), un canapé-lit pour deux dans le séjour, quatre salles de bain et une cuisine avec lave-vaisselle. Terrasse avec barbecue, Wi-Fi, lave-linge et trois places de parking. Pas de climatisation.",
      },
    },
  },
  {
    // "Flat to Rent in Bonassola" on the hosts' website, under "Apartments to Rent 30 days +": see the note at the top
    name: "Bonassola", city: "Bonassola", address: "Bonassola (example address)", photo: "/img/levanto/apts/bonassola-1.webp",
    checkin: "", checkout: "", cin: "", cir: "", tax: false,
    access_notes: "Let by the month: the hosts agree the handover of the keys with the tenant.",
    listing: {
      bedrooms: 2, bathrooms: 2, min_nights: 30, contact: true,
      features: ["terrace"],
      photos: photos("bonassola", "bedroom"),
      desc: {
        en: "A flat in Bonassola, the next town along the coast from Levanto, let by the month: 30 nights or more. Two bedrooms, a sofa bed, two bathrooms and a terrace. Price and free dates on request.",
        it: "Appartamento a Bonassola, il paese accanto a Levanto lungo la costa, in affitto a mese: da 30 notti. Due camere, un divano letto, due bagni e un terrazzo. Prezzo e disponibilità su richiesta.",
        de: "Wohnung in Bonassola, dem Nachbarort von Levanto an der Küste, monatsweise vermietet: ab 30 Nächten. Zwei Schlafzimmer, ein Schlafsofa, zwei Bäder und eine Terrasse. Preis und freie Termine auf Anfrage.",
        fr: "Appartement à Bonassola, le village voisin de Levanto sur la côte, loué au mois\u00a0: à partir de 30 nuits. Deux chambres, un canapé-lit, deux salles de bain et une terrasse. Prix et disponibilités sur demande.",
      },
    },
  },
];

/**
 * Sample listings for the Levanto start page. They are invented examples, not real apartments: the names, the
 * "example address" lines and the CIN placeholders (…DEMO…) are there to show what a listing looks like.
 * seed.js gives them to the demo host; a real host deletes them and lists their own apartments.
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
    name: "Il Poggiolo", address: "Seafront promenade, 3rd floor (example address)", photo: "/img/levanto/apt-seafront.svg",
    checkin: "15:00", checkout: "10:00", cin: "IT011017C2DEMO0001",
    access_notes: "Ring “Poggiolo” at the green door, we meet you there. Third floor, lift on the left. Wi-Fi code on the fridge.",
    listing: {
      area: "seafront", sleeps: 4, bedrooms: 2, bathrooms: 1, sqm: 70, beach_min: 1, station_min: 13, price_from: 140,
      features: ["sea_view", "balcony", "wifi", "ac", "washer", "lift"],
      desc: {
        en: "Bright third-floor flat on the seafront with a balcony over the bay: breakfast comes with a view of the waves. Two bedrooms, a living room with open kitchen, lift in the building. The beach is across the promenade; cafés and the old town are a short stroll away.",
        it: "Luminoso appartamento al terzo piano sul lungomare, con poggiolo affacciato sulla baia: la colazione si fa guardando le onde. Due camere, soggiorno con cucina a vista, ascensore. La spiaggia è al di là della passeggiata; bar e centro storico sono a pochi passi.",
        de: "Helle Wohnung im dritten Stock direkt an der Promenade, mit Balkon über der Bucht: Frühstück mit Blick auf die Wellen. Zwei Schlafzimmer, Wohnraum mit offener Küche, Aufzug im Haus. Der Strand liegt gleich gegenüber; Cafés und Altstadt sind wenige Schritte entfernt.",
        fr: "Appartement lumineux au troisième étage sur le front de mer, avec un balcon au-dessus de la baie\u00a0: le petit-déjeuner se prend face aux vagues. Deux chambres, séjour avec cuisine ouverte, ascenseur. La plage est de l'autre côté de la promenade\u00a0; cafés et vieille ville sont à deux pas.",
      },
    },
  },
  {
    name: "Persiane Verdi", address: "Old town lane, 1st floor (example address)", photo: "/img/levanto/apt-oldtown.svg",
    checkin: "15:00", checkout: "10:00", cin: "IT011017C2DEMO0002",
    access_notes: "The lane is for pedestrians only: unload at the square and walk two minutes. First floor, green door. Wi-Fi code in the welcome folder.",
    listing: {
      area: "old_town", sleeps: 3, bedrooms: 1, bathrooms: 1, sqm: 48, beach_min: 4, station_min: 15, price_from: 95,
      features: ["wifi", "washer", "bike_storage"],
      desc: {
        en: "A quiet first-floor flat behind green shutters in a lane of the medieval old town. One bedroom, a sofa bed in the living room and thick stone walls that stay cool in summer. Bakery and wine bar are around the corner; the beach is four minutes on foot.",
        it: "Un appartamento tranquillo al primo piano, dietro persiane verdi, in un carruggio del centro storico medievale. Una camera, divano letto in soggiorno e spessi muri in pietra che restano freschi d'estate. Forno ed enoteca sono dietro l'angolo; la spiaggia è a quattro minuti a piedi.",
        de: "Ruhige Wohnung im ersten Stock hinter grünen Fensterläden, in einer Gasse der mittelalterlichen Altstadt. Ein Schlafzimmer, Schlafsofa im Wohnzimmer und dicke Steinmauern, die im Sommer kühl bleiben. Bäcker und Weinbar liegen um die Ecke; zum Strand sind es vier Minuten zu Fuß.",
        fr: "Un appartement calme au premier étage, derrière des volets verts, dans une ruelle de la vieille ville médiévale. Une chambre, un canapé-lit dans le séjour et d'épais murs de pierre qui restent frais en été. Boulangerie et bar à vin sont au coin de la rue\u00a0; la plage est à quatre minutes à pied.",
      },
    },
  },
  {
    name: "Casa Gattafin", address: "Town centre, ground floor with garden (example address)", photo: "/img/levanto/apt-garden.svg",
    checkin: "16:00", checkout: "10:00", cin: "IT011017C2DEMO0003",
    access_notes: "Garden gate on the side street, the house door is under the awning. Bikes can be locked to the rail by the lemon trees.",
    listing: {
      area: "centre", sleeps: 5, bedrooms: 2, bathrooms: 2, sqm: 85, beach_min: 7, station_min: 8, price_from: 150,
      features: ["terrace", "garden", "wifi", "washer", "dishwasher", "bike_storage", "family", "pets"],
      desc: {
        en: "Ground-floor flat with its own garden under lemon trees: room for children to play and for long dinners outside. Two bedrooms, two bathrooms, a large kitchen with dishwasher. Cot and high chair on request, dogs welcome, bikes can be locked in the garden.",
        it: "Appartamento al piano terra con giardino privato tra i limoni: spazio per i giochi dei bambini e per lunghe cene all'aperto. Due camere, due bagni, grande cucina con lavastoviglie. Culla e seggiolone su richiesta, cani benvenuti, le bici si chiudono in giardino.",
        de: "Erdgeschosswohnung mit eigenem Garten unter Zitronenbäumen: Platz zum Spielen für Kinder und für lange Abendessen im Freien. Zwei Schlafzimmer, zwei Bäder, große Küche mit Geschirrspüler. Kinderbett und Hochstuhl auf Anfrage, Hunde willkommen, Fahrräder lassen sich im Garten abschließen.",
        fr: "Appartement en rez-de-chaussée avec jardin privé sous les citronniers\u00a0: de la place pour les jeux des enfants et pour de longs dîners dehors. Deux chambres, deux salles de bain, grande cuisine avec lave-vaisselle. Lit bébé et chaise haute sur demande, chiens bienvenus, les vélos s'attachent dans le jardin.",
      },
    },
  },
  {
    name: "Le Fasce", address: "Hillside above the town (example address)", photo: "/img/levanto/apt-hillside.svg",
    checkin: "15:00", checkout: "10:30", cin: "IT011017C2DEMO0004",
    access_notes: "Park in the marked space next to the house. The terrace door is the entrance; we will be there to welcome you.",
    listing: {
      area: "hillside", sleeps: 4, bedrooms: 2, bathrooms: 1, sqm: 75, beach_min: 20, station_min: 25, price_from: 120,
      features: ["sea_view", "terrace", "wifi", "ac", "washer", "parking"],
      desc: {
        en: "On the terraced hillside above the town, with a wide terrace looking over the roofs to the bay. Two bedrooms, air conditioning, a private parking space by the house. The centre is twenty minutes down an old footpath, or five by car, and the evenings are quiet.",
        it: "Sulle fasce della collina sopra il paese, con un'ampia terrazza che guarda oltre i tetti fino alla baia. Due camere, aria condizionata, posto auto privato accanto alla casa. Il centro è a venti minuti lungo un'antica mulattiera, o a cinque in auto, e le sere sono silenziose.",
        de: "Am terrassierten Hang über dem Ort, mit einer großen Terrasse und Blick über die Dächer bis zur Bucht. Zwei Schlafzimmer, Klimaanlage, eigener Parkplatz am Haus. Ins Zentrum sind es zwanzig Minuten über einen alten Fußweg oder fünf mit dem Auto, und die Abende sind still.",
        fr: "Sur les terrasses de la colline au-dessus du bourg, avec une grande terrasse qui regarde par-dessus les toits jusqu'à la baie. Deux chambres, climatisation, place de parking privée près de la maison. Le centre est à vingt minutes par un ancien sentier, ou à cinq en voiture, et les soirées sont calmes.",
      },
    },
  },
  {
    name: "Onda Lunga", address: "Near the beach, courtyard studio (example address)", photo: "/img/levanto/apt-surf.svg",
    checkin: "14:00", checkout: "10:00", cin: "IT011017C2DEMO0005",
    access_notes: "Courtyard entrance next to the board rack. Rinse boards and wetsuits at the outdoor shower, please.",
    listing: {
      area: "seafront", sleeps: 2, bedrooms: 0, bathrooms: 1, sqm: 32, beach_min: 2, station_min: 12, price_from: 80,
      features: ["wifi", "ac", "bike_storage", "board_storage"],
      desc: {
        en: "A compact studio two minutes from the beach, made for surfers and cyclists: board rack and outdoor shower in the courtyard, lockable bike storage, a small kitchen and a good bed.",
        it: "Un monolocale compatto a due minuti dalla spiaggia, pensato per surfisti e ciclisti: rastrelliera per le tavole e doccia esterna in cortile, deposito bici chiuso a chiave, angolo cottura e un buon letto.",
        de: "Ein kompaktes Studio zwei Minuten vom Strand, gemacht für Surfer und Radfahrer: Boardhalter und Außendusche im Hof, abschließbarer Fahrradraum, kleine Küche und ein gutes Bett.",
        fr: "Un studio compact à deux minutes de la plage, pensé pour les surfeurs et les cyclistes\u00a0: rack à planches et douche extérieure dans la cour, local à vélos fermé, kitchenette et un bon lit.",
      },
    },
  },
];

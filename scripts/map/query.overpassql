[out:json][timeout:120][bbox:44.02,9.49,44.28,9.94];
(
  way[natural=coastline];
  way[railway=rail];
  node[railway~"^(station|halt)$"];
  node[place~"^(city|town|village)$"];
  way[natural=beach];
  way[waterway=river];
  way[highway~"^(motorway|trunk|primary|secondary|tertiary)$"];
);
out geom;

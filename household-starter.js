const sections = {
  "Electrodomésticos": [
    ["Lechera", true], ["Tostadora"], ["Air fryer"], ["Microondas"], ["Heladera"],
    ["Horno"], ["Lava ropa"], ["Seca ropa"], ["Aire acondicionado"], ["Pava eléctrica"],
  ],
  "Cocina": [
    ["Platos playo", true], ["Plato de té", true], ["Plato hondo"], ["Cubiertos", true],
    ["Vasos"], ["Copas"], ["Individuales", true], ["Tabla para cortar de madera"], ["Bowls"],
    ["Tácitas de café", true], ["Cucharitas chiquitas para café"], ["Tazas más grandes"],
    ["Tenedor y cuchillo de asado", true], ["Seca platos"], ["Bacha"], ["Set de cubiertos para olla"],
    ["Repasadores"], ["Tarros para las especias"], ["Tuppers de vidrio"], ["Ollas"], ["Sartén", true],
    ["Florero"], ["Colador de fideos"], ["Fuente de vidrio para el horno", true],
    ["Bowl para cocina plástico", true], ["Bowl cerámica ensalada"], ["Esparula y cuchara para cocinar"],
    ["Perchas lindas"], ["Abre latas"], ["Pela papas", true], ["Cuchillo de cortar verdura y carne"],
    ["Pisa papas"], ["Rallador", true], ["Cubiertos de asado", true], ["Clips para las bolsas", true],
    ["Saca corcho", true],
  ],
  "Baño": [
    ["Toallas 4"], ["Toalla de mano 4"], ["Alfombra de baño"], ["Porta cepillos de dientes"],
    ["Estante para shampoo y crema"], ["Canasto para papel higiénico y cositas"],
  ],
  "Cuarto": [["Sábanas"], ["Acolchado"]],
  "Living": [["Sillón"], ["Sillas"], ["Mesa"]],
};

export const householdStarter = Object.entries(sections).flatMap(([section, items], sectionIndex) =>
  items.map(([name, owned], index) => ({
    id: "starter-" + sectionIndex + "-" + index,
    name,
    section,
    status: owned ? "owned" : "pending",
    price: null,
  })));

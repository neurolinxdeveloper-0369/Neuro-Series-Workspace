/** Labels describe the original artwork, not device capabilities.
 * All 187 PNGs were visually reviewed using indexed contact sheets. Ambiguous
 * symbols use broad names; duplicate drawings have stable numbered variants.
 * Asset pixels and filenames are deliberately unchanged.
 */
export interface HardwareIconMetadata { readonly label: string; readonly tags: readonly string[] }
export const HARDWARE_ICON_METADATA: Readonly<Record<string, HardwareIconMetadata>> =
{
  "Screenshot_2026-08-28_142119-removebg-preview.png": {
    "label": "Universal socket outlet",
    "tags": [
      "socket",
      "outlet",
      "plug",
      "power",
      "electrical"
    ]
  },
  "Screenshot_2026-09-01_114406-removebg-preview.png": {
    "label": "Cooling symbol",
    "tags": [
      "ac",
      "air",
      "conditioner",
      "conditioning",
      "cooling",
      "snowflake",
      "climate"
    ]
  },
  "Screenshot_2026-09-01_194644-removebg-preview.png": {
    "label": "Globe and water drop",
    "tags": [
      "globe",
      "earth",
      "water",
      "drop",
      "environment",
      "conservation"
    ]
  },
  "Screenshot_2026-09-01_193712-removebg-preview.png": {
    "label": "Rounded-blade fan (variant 2)",
    "tags": [
      "fan",
      "blades",
      "rounded",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_153934-removebg-preview.png": {
    "label": "Number six bold",
    "tags": [
      "number",
      "digit",
      "six",
      "6",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_152509-removebg-preview.png": {
    "label": "Number two serif",
    "tags": [
      "number",
      "digit",
      "two",
      "2",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_200931-removebg-preview.png": {
    "label": "Projector (variant 2)",
    "tags": [
      "projector",
      "cinema",
      "movie",
      "video",
      "media"
    ]
  },
  "Screenshot_2026-09-01_192719-removebg-preview.png": {
    "label": "Garden path light",
    "tags": [
      "light",
      "lamp",
      "garden",
      "outdoor",
      "path"
    ]
  },
  "Screenshot_2026-09-01_150614-removebg-preview.png": {
    "label": "Water heater",
    "tags": [
      "water",
      "heater",
      "geyser",
      "hot",
      "heating"
    ]
  },
  "Screenshot_2026-09-01_111325-removebg-preview.png": {
    "label": "Rotating fan (variant 1)",
    "tags": [
      "fan",
      "rotation",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_111431-removebg-preview.png": {
    "label": "Three-blade fan (variant 1)",
    "tags": [
      "fan",
      "blades",
      "ventilation",
      "air"
    ]
  },
  "Screenshot_2026-09-01_150731-removebg-preview.png": {
    "label": "Rice cooker",
    "tags": [
      "rice",
      "cooker",
      "kitchen",
      "cooking",
      "pot"
    ]
  },
  "Screenshot_2026-09-01_200506-removebg-preview.png": {
    "label": "Stand mixer (variant 2)",
    "tags": [
      "mixer",
      "kitchen",
      "baking",
      "stand"
    ]
  },
  "Screenshot_2026-09-01_113537-removebg-preview.png": {
    "label": "Seven-blade fan",
    "tags": [
      "fan",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_194441-removebg-preview.png": {
    "label": "Angled ceiling fan (variant 2)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_195433-removebg-preview.png": {
    "label": "Raised window blinds",
    "tags": [
      "blind",
      "blinds",
      "window",
      "shutter",
      "curtain",
      "raised",
      "open"
    ]
  },
  "Screenshot_2026-09-01_195737-removebg-preview.png": {
    "label": "Blender (variant 2)",
    "tags": [
      "blender",
      "mixer",
      "kitchen",
      "food",
      "processor"
    ]
  },
  "Screenshot_2026-09-01_195158-removebg-preview.png": {
    "label": "Rain and sun",
    "tags": [
      "rain",
      "sun",
      "cloud",
      "weather"
    ]
  },
  "Screenshot_2026-09-01_113014-removebg-preview.png": {
    "label": "Oval-blade fan (variant 1)",
    "tags": [
      "fan",
      "blades",
      "oval",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_145609-removebg-preview.png": {
    "label": "Lightning bolt",
    "tags": [
      "electricity",
      "power",
      "lightning",
      "energy"
    ]
  },
  "Screenshot_2026-08-28_153424-removebg-preview.png": {
    "label": "Recessed ceiling light",
    "tags": [
      "light",
      "lamp",
      "ceiling",
      "recessed",
      "spotlight",
      "downlight"
    ]
  },
  "Screenshot_2026-09-01_153120-removebg-preview.png": {
    "label": "Number eight serif",
    "tags": [
      "number",
      "digit",
      "eight",
      "8",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_194001-removebg-preview.png": {
    "label": "Oval-blade fan (variant 2)",
    "tags": [
      "fan",
      "blades",
      "oval",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_201233-removebg-preview (1).png": {
    "label": "Cylindrical smart speaker",
    "tags": [
      "speaker",
      "smart",
      "voice",
      "assistant",
      "audio",
      "cylindrical"
    ]
  },
  "Screenshot_2026-08-28_160031-removebg-preview.png": {
    "label": "Curved wall sconce",
    "tags": [
      "light",
      "lamp",
      "wall",
      "sconce",
      "shade"
    ]
  },
  "Screenshot_2026-08-28_154858-removebg-preview.png": {
    "label": "Three-shade chandelier",
    "tags": [
      "light",
      "lamp",
      "chandelier",
      "ceiling",
      "hanging"
    ]
  },
  "Screenshot_2026-09-01_145440-removebg-preview.png": {
    "label": "Filled left and right arrows",
    "tags": [
      "left",
      "right",
      "arrows",
      "direction",
      "control"
    ]
  },
  "Screenshot_2026-09-01_200758-removebg-preview.png": {
    "label": "Steam iron",
    "tags": [
      "iron",
      "steam",
      "clothes",
      "laundry",
      "pressing"
    ]
  },
  "Screenshot_2026-09-01_150703-removebg-preview.png": {
    "label": "Blender (variant 1)",
    "tags": [
      "blender",
      "mixer",
      "kitchen",
      "food",
      "processor"
    ]
  },
  "Screenshot_2026-09-01_145644-removebg-preview.png": {
    "label": "Stairs up",
    "tags": [
      "stairs",
      "staircase",
      "up",
      "arrow"
    ]
  },
  "Screenshot_2026-09-01_192850-removebg-preview.png": {
    "label": "Rotating fan (variant 2)",
    "tags": [
      "fan",
      "rotation",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-08-28_142616-removebg-preview.png": {
    "label": "Angled power plug",
    "tags": [
      "plug",
      "socket",
      "electrical",
      "power"
    ]
  },
  "Screenshot_2026-09-01_154239-removebg-preview.png": {
    "label": "Number nine bold",
    "tags": [
      "number",
      "digit",
      "nine",
      "9",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_194145-removebg-preview.png": {
    "label": "Four-blade ceiling fan (variant 2)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-08-28_151959-removebg-preview.png": {
    "label": "Round filament bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "filament"
    ]
  },
  "Screenshot_2026-08-28_154531-removebg-preview.png": {
    "label": "Curved outdoor lamp",
    "tags": [
      "light",
      "lamp",
      "outdoor",
      "garden",
      "path",
      "curved"
    ]
  },
  "Screenshot_2026-09-01_114148-removebg-preview.png": {
    "label": "Angled ceiling fan (variant 1)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_151056-removebg-preview.png": {
    "label": "Radiator heater",
    "tags": [
      "heater",
      "radiator",
      "heating",
      "room",
      "warm"
    ]
  },
  "Screenshot_2026-09-01_173037-removebg-preview.png": {
    "label": "Three-light pendant",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging",
      "triple"
    ]
  },
  "Screenshot_2026-09-01_193209-removebg-preview.png": {
    "label": "Rotating propeller fan (variant 2)",
    "tags": [
      "fan",
      "propeller",
      "rotation",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_150519-removebg-preview.png": {
    "label": "Filled air conditioner",
    "tags": [
      "ac",
      "air",
      "conditioner",
      "conditioning",
      "cooling",
      "climate"
    ]
  },
  "Screenshot_2026-09-01_145956-removebg-preview.png": {
    "label": "Outline monitor",
    "tags": [
      "monitor",
      "screen",
      "display",
      "computer",
      "tv",
      "television"
    ]
  },
  "Screenshot_2026-09-01_154018-removebg-preview.png": {
    "label": "Number seven bold",
    "tags": [
      "number",
      "digit",
      "seven",
      "7",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_192629-removebg-preview.png": {
    "label": "Adjustable spotlight",
    "tags": [
      "light",
      "lamp",
      "spotlight",
      "outdoor",
      "adjustable"
    ]
  },
  "Screenshot_2026-09-01_150432-removebg-preview.png": {
    "label": "Outline air conditioner",
    "tags": [
      "ac",
      "air",
      "conditioner",
      "conditioning",
      "cooling",
      "climate"
    ]
  },
  "Screenshot_2026-09-01_151420-removebg-preview.png": {
    "label": "Oval tabletop mirror",
    "tags": [
      "mirror",
      "vanity",
      "table",
      "dressing",
      "oval"
    ]
  },
  "Screenshot_2026-09-01_201411-removebg-preview.png": {
    "label": "Radiating bar symbol",
    "tags": [
      "bar",
      "rays",
      "light",
      "lighting",
      "symbol"
    ]
  },
  "Screenshot_2026-08-28_155936-removebg-preview.png": {
    "label": "Bracket spotlight",
    "tags": [
      "light",
      "lamp",
      "wall",
      "ceiling",
      "spotlight",
      "bracket"
    ]
  },
  "Screenshot_2026-09-01_201612-removebg-preview.png": {
    "label": "Square ventilation fan (variant 2)",
    "tags": [
      "fan",
      "exhaust",
      "ventilation",
      "vent",
      "square",
      "cooling"
    ]
  },
  "Screenshot_2026-09-01_200328-removebg-preview.png": {
    "label": "Washing machine (variant 2)",
    "tags": [
      "washing",
      "machine",
      "laundry",
      "washer"
    ]
  },
  "Screenshot_2026-09-01_145851-removebg-preview.png": {
    "label": "Open book",
    "tags": [
      "book",
      "reading",
      "study",
      "library"
    ]
  },
  "Screenshot_2026-09-01_195542-removebg-preview.png": {
    "label": "Refrigerator (variant 2)",
    "tags": [
      "refrigerator",
      "fridge",
      "kitchen",
      "cooling"
    ]
  },
  "Screenshot_2026-08-28_151917-removebg-preview.png": {
    "label": "Small glowing bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "small"
    ]
  },
  "Screenshot_2026-09-01_192204-removebg-preview.png": {
    "label": "Triple ceiling lights",
    "tags": [
      "light",
      "lamp",
      "ceiling",
      "triple",
      "pendant",
      "lighting"
    ]
  },
  "Screenshot_2026-08-28_152911-removebg-preview.png": {
    "label": "Wide-shade pendant light",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging",
      "shade"
    ]
  },
  "Screenshot_2026-09-01_114834-removebg-preview.png": {
    "label": "Hot drink",
    "tags": [
      "coffee",
      "tea",
      "cup",
      "mug",
      "hot",
      "drink",
      "beverage"
    ]
  },
  "Screenshot_2026-08-28_153320-removebg-preview.png": {
    "label": "Outline pendant light",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging"
    ]
  },
  "Screenshot_2026-09-01_191546-removebg-preview.png": {
    "label": "Looped LED strip",
    "tags": [
      "light",
      "lamp",
      "led",
      "strip",
      "ribbon",
      "lighting"
    ]
  },
  "Screenshot_2026-09-01_115330-removebg-preview.png": {
    "label": "Sun and moon",
    "tags": [
      "sun",
      "moon",
      "day",
      "night",
      "sunrise",
      "sunset"
    ]
  },
  "Screenshot_2026-09-01_151019-removebg-preview.png": {
    "label": "Hand mixer (variant 1)",
    "tags": [
      "mixer",
      "hand",
      "kitchen",
      "baking",
      "beaters"
    ]
  },
  "Screenshot_2026-09-01_192540-removebg-preview.png": {
    "label": "Rectangular floodlight",
    "tags": [
      "light",
      "lamp",
      "floodlight",
      "outdoor",
      "security"
    ]
  },
  "Screenshot_2026-09-01_150048-removebg-preview.png": {
    "label": "Filled monitor",
    "tags": [
      "monitor",
      "screen",
      "display",
      "computer",
      "tv",
      "television"
    ]
  },
  "Screenshot_2026-09-01_150137-removebg-preview.png": {
    "label": "Refrigerator (variant 1)",
    "tags": [
      "refrigerator",
      "fridge",
      "kitchen",
      "cooling"
    ]
  },
  "Screenshot_2026-09-01_201012-removebg-preview.png": {
    "label": "Television with antenna",
    "tags": [
      "tv",
      "television",
      "screen",
      "media",
      "antenna"
    ]
  },
  "Screenshot_2026-08-28_150631-removebg-preview.png": {
    "label": "Electric vehicle charging",
    "tags": [
      "electric",
      "vehicle",
      "ev",
      "car",
      "charger",
      "charging",
      "plug"
    ]
  },
  "Screenshot_2026-08-28_142510-removebg-preview.png": {
    "label": "Power plug and cable",
    "tags": [
      "plug",
      "socket",
      "cable",
      "cord",
      "electrical",
      "power"
    ]
  },
  "Screenshot_2026-09-01_112639-removebg-preview.png": {
    "label": "Wide-blade fan (variant 1)",
    "tags": [
      "fan",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_111052-removebg-preview.png": {
    "label": "Triple cylinder pendant",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging",
      "cylinder"
    ]
  },
  "Screenshot_2026-09-01_145529-removebg-preview.png": {
    "label": "Up and down arrows",
    "tags": [
      "up",
      "down",
      "arrows",
      "direction",
      "control"
    ]
  },
  "Screenshot_2026-08-28_150525-removebg-preview.png": {
    "label": "Two-pin power plug",
    "tags": [
      "plug",
      "socket",
      "electrical",
      "power"
    ]
  },
  "Screenshot_2026-09-01_192254-removebg-preview.png": {
    "label": "Floodlight with sensor",
    "tags": [
      "light",
      "lamp",
      "floodlight",
      "outdoor",
      "security",
      "sensor"
    ]
  },
  "Screenshot_2026-09-01_113116-removebg-preview.png": {
    "label": "Airflow fan (variant 1)",
    "tags": [
      "fan",
      "airflow",
      "air",
      "ventilation",
      "blades"
    ]
  },
  "Screenshot_2026-09-01_152716-removebg-preview.png": {
    "label": "Number three serif",
    "tags": [
      "number",
      "digit",
      "three",
      "3",
      "serif"
    ]
  },
  "Screenshot_2026-08-28_153700-removebg-preview.png": {
    "label": "Folded light strip",
    "tags": [
      "light",
      "strip",
      "led",
      "lighting",
      "ribbon",
      "decorative"
    ]
  },
  "Screenshot_2026-09-01_200415-removebg-preview.png": {
    "label": "Kitchen extractor hood (variant 2)",
    "tags": [
      "kitchen",
      "exhaust",
      "extractor",
      "hood",
      "chimney",
      "ventilation",
      "cooker"
    ]
  },
  "Screenshot_2026-08-28_154110-removebg-preview.png": {
    "label": "Wide-shade table lamp",
    "tags": [
      "light",
      "lamp",
      "table",
      "bedside",
      "shade"
    ]
  },
  "Screenshot_2026-08-28_154006-removebg-preview.png": {
    "label": "Adjustable desk lamp",
    "tags": [
      "light",
      "lamp",
      "desk",
      "study",
      "table",
      "adjustable"
    ]
  },
  "Screenshot_2026-08-28_152104-removebg-preview.png": {
    "label": "Y-filament bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "filament"
    ]
  },
  "Screenshot_2026-09-01_115558-removebg-preview.png": {
    "label": "Temperature control",
    "tags": [
      "temperature",
      "thermostat",
      "climate",
      "heating",
      "cooling"
    ]
  },
  "Screenshot_2026-08-28_154323-removebg-preview.png": {
    "label": "Pull-cord table lamp",
    "tags": [
      "light",
      "lamp",
      "table",
      "bedside",
      "pull",
      "cord"
    ]
  },
  "Screenshot_2026-09-01_152932-removebg-preview.png": {
    "label": "Number six serif",
    "tags": [
      "number",
      "digit",
      "six",
      "6",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_200247-removebg-preview.png": {
    "label": "Microwave oven",
    "tags": [
      "microwave",
      "oven",
      "kitchen",
      "cooking"
    ]
  },
  "Screenshot_2026-08-28_155019-removebg-preview.png": {
    "label": "Outline three-shade chandelier",
    "tags": [
      "light",
      "lamp",
      "chandelier",
      "ceiling",
      "hanging"
    ]
  },
  "Screenshot_2026-09-01_150933-removebg-preview.png": {
    "label": "Stand mixer (variant 1)",
    "tags": [
      "mixer",
      "kitchen",
      "baking",
      "stand"
    ]
  },
  "Screenshot_2026-09-01_113707-removebg-preview.png": {
    "label": "Curved-blade fan",
    "tags": [
      "fan",
      "blades",
      "curved",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_200002-removebg-preview.png": {
    "label": "Hand mixer (variant 2)",
    "tags": [
      "mixer",
      "hand",
      "kitchen",
      "baking",
      "beaters"
    ]
  },
  "Screenshot_2026-09-01_153037-removebg-preview.png": {
    "label": "Number seven serif",
    "tags": [
      "number",
      "digit",
      "seven",
      "7",
      "serif"
    ]
  },
  "Screenshot_2026-08-28_152528-removebg-preview.png": {
    "label": "Tube light bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "cfl",
      "tube",
      "lighting"
    ]
  },
  "Screenshot_2026-09-01_201118-removebg-preview.png": {
    "label": "Smart speaker puck",
    "tags": [
      "speaker",
      "smart",
      "voice",
      "assistant",
      "audio",
      "wifi",
      "wireless"
    ]
  },
  "Screenshot_2026-09-01_152845-removebg-preview.png": {
    "label": "Number five serif",
    "tags": [
      "number",
      "digit",
      "five",
      "5",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_200047-removebg-preview.png": {
    "label": "Clothes iron",
    "tags": [
      "iron",
      "clothes",
      "laundry",
      "pressing"
    ]
  },
  "Screenshot_2026-09-01_114718-removebg-preview.png": {
    "label": "Home entry",
    "tags": [
      "home",
      "entry",
      "arrive",
      "return",
      "arrow"
    ]
  },
  "Screenshot_2026-09-01_114613-removebg-preview.png": {
    "label": "Home exit",
    "tags": [
      "home",
      "away",
      "exit",
      "leave",
      "arrow"
    ]
  },
  "Screenshot_2026-09-01_113215-removebg-preview.png": {
    "label": "Desk fan",
    "tags": [
      "fan",
      "desk",
      "table",
      "pedestal",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-08-28_153025-removebg-preview.png": {
    "label": "Radiating light symbol",
    "tags": [
      "light",
      "lamp",
      "rays",
      "lighting",
      "sun"
    ]
  },
  "Screenshot_2026-09-01_194308-removebg-preview.png": {
    "label": "Three-arm fan symbol (variant 2)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation",
      "symbol"
    ]
  },
  "Screenshot_2026-09-01_151529-removebg-preview.png": {
    "label": "Round tabletop mirror",
    "tags": [
      "mirror",
      "vanity",
      "table",
      "dressing",
      "round"
    ]
  },
  "Screenshot_2026-09-01_191855-removebg-preview (1).png": {
    "label": "Gooseneck desk lamp",
    "tags": [
      "light",
      "lamp",
      "desk",
      "table",
      "study",
      "curved",
      "gooseneck"
    ]
  },
  "Screenshot_2026-09-01_111832-removebg-preview.png": {
    "label": "Enclosed fan (variant 1)",
    "tags": [
      "fan",
      "circle",
      "blades",
      "ventilation",
      "air"
    ]
  },
  "Screenshot_2026-09-01_114250-removebg-preview.png": {
    "label": "Square ventilation fan (variant 1)",
    "tags": [
      "fan",
      "exhaust",
      "ventilation",
      "vent",
      "square",
      "cooling"
    ]
  },
  "Screenshot_2026-09-01_110745-removebg-preview.png": {
    "label": "Twin bowl ceiling lights",
    "tags": [
      "light",
      "lamp",
      "ceiling",
      "hanging",
      "bowl",
      "pair"
    ]
  },
  "Screenshot_2026-09-01_154958-removebg-preview.png": {
    "label": "Bowl ceiling light",
    "tags": [
      "light",
      "lamp",
      "ceiling",
      "bowl",
      "flush",
      "lighting"
    ]
  },
  "Screenshot_2026-09-01_152352-removebg-preview.png": {
    "label": "Number one serif",
    "tags": [
      "number",
      "digit",
      "one",
      "1",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_194936-removebg-preview.png": {
    "label": "Water drop and waves",
    "tags": [
      "water",
      "drop",
      "waves",
      "liquid"
    ]
  },
  "Screenshot_2026-08-28_152350-removebg-preview.png": {
    "label": "Spiral light bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "cfl",
      "spiral",
      "lighting"
    ]
  },
  "Screenshot_2026-09-01_111700-removebg-preview.png": {
    "label": "Ring fan (variant 1)",
    "tags": [
      "fan",
      "blades",
      "ring",
      "ventilation",
      "air"
    ]
  },
  "Screenshot_2026-08-28_154221-removebg-preview.png": {
    "label": "Decorative table lamp",
    "tags": [
      "light",
      "lamp",
      "table",
      "bedside",
      "decorative"
    ]
  },
  "Screenshot_2026-09-01_151728-removebg-preview.png": {
    "label": "Bar counter",
    "tags": [
      "bar",
      "counter",
      "drink",
      "beverage",
      "glass",
      "bottle"
    ]
  },
  "Screenshot_2026-09-01_151304-removebg-preview.png": {
    "label": "Projector front panel",
    "tags": [
      "projector",
      "cinema",
      "movie",
      "video",
      "media"
    ]
  },
  "Screenshot_2026-09-01_152801-removebg-preview.png": {
    "label": "Number four serif",
    "tags": [
      "number",
      "digit",
      "four",
      "4",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_154347-removebg-preview.png": {
    "label": "Number zero bold",
    "tags": [
      "number",
      "digit",
      "zero",
      "0",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_195259-removebg-preview.png": {
    "label": "Closed window blinds",
    "tags": [
      "blind",
      "blinds",
      "window",
      "shutter",
      "curtain",
      "closed"
    ]
  },
  "Screenshot_2026-09-01_111554-removebg-preview.png": {
    "label": "Segmented circle symbol",
    "tags": [
      "circle",
      "ring",
      "segments",
      "symbol"
    ]
  },
  "Screenshot_2026-08-28_151547-removebg-preview.png": {
    "label": "Rounded glowing bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "glow"
    ]
  },
  "Screenshot_2026-08-28_153534-removebg-preview.png": {
    "label": "Footprint bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "decorative",
      "footprint"
    ]
  },
  "Screenshot_2026-09-01_113438-removebg-preview.png": {
    "label": "Four-blade ceiling fan (variant 1)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_195826-removebg-preview.png": {
    "label": "Vacuum cleaner (variant 2)",
    "tags": [
      "vacuum",
      "cleaner",
      "cleaning",
      "floor"
    ]
  },
  "Screenshot_2026-09-01_110918-removebg-preview.png": {
    "label": "Twin geometric pendants",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging",
      "geometric"
    ]
  },
  "Screenshot_2026-09-01_153736-removebg-preview.png": {
    "label": "Number four bold",
    "tags": [
      "number",
      "digit",
      "four",
      "4",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_151147-removebg-preview.png": {
    "label": "Kitchen extractor hood (variant 1)",
    "tags": [
      "kitchen",
      "exhaust",
      "extractor",
      "hood",
      "chimney",
      "ventilation",
      "cooker"
    ]
  },
  "Screenshot_2026-09-01_195910-removebg-preview.png": {
    "label": "Coffee maker",
    "tags": [
      "coffee",
      "maker",
      "machine",
      "brewer",
      "cup",
      "kitchen"
    ]
  },
  "Screenshot_2026-09-01_150819-removebg-preview.png": {
    "label": "Hair dryer",
    "tags": [
      "hair",
      "dryer",
      "drying",
      "bathroom"
    ]
  },
  "Screenshot_2026-09-01_111210-removebg-preview.png": {
    "label": "Garden lamp post (variant 1)",
    "tags": [
      "light",
      "lamp",
      "garden",
      "outdoor",
      "street",
      "lantern"
    ]
  },
  "Screenshot_2026-08-28_150937-removebg-preview.png": {
    "label": "Rectangular socket outlet",
    "tags": [
      "socket",
      "outlet",
      "plug",
      "electrical",
      "power"
    ]
  },
  "Screenshot_2026-09-01_113820-removebg-preview.png": {
    "label": "Three-arm fan symbol (variant 1)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation",
      "symbol"
    ]
  },
  "Screenshot_2026-08-28_152213-removebg-preview.png": {
    "label": "Tall filament bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "filament"
    ]
  },
  "Screenshot_2026-09-01_200156-removebg-preview.png": {
    "label": "Four-ring cooktop",
    "tags": [
      "cooktop",
      "stove",
      "hob",
      "kitchen",
      "cooker",
      "cooking"
    ]
  },
  "Screenshot_2026-08-28_151345-removebg-preview.png": {
    "label": "Outline glowing bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "glow"
    ]
  },
  "Screenshot_2026-09-01_120822-removebg-preview.png": {
    "label": "Up and down control",
    "tags": [
      "up",
      "down",
      "arrows",
      "control",
      "shutter",
      "blind",
      "window"
    ]
  },
  "Screenshot_2026-09-01_194744-removebg-preview.png": {
    "label": "Solar power plug",
    "tags": [
      "solar",
      "sun",
      "power",
      "plug",
      "energy",
      "renewable"
    ]
  },
  "Screenshot_2026-09-01_120717-removebg-preview.png": {
    "label": "Dining cutlery",
    "tags": [
      "dining",
      "kitchen",
      "spoon",
      "fork",
      "food",
      "meal"
    ]
  },
  "Screenshot_2026-08-28_151057-removebg-preview.png": {
    "label": "Phone charging",
    "tags": [
      "phone",
      "mobile",
      "charger",
      "charging",
      "battery",
      "plug"
    ]
  },
  "Screenshot_2026-09-01_201512-removebg-preview.png": {
    "label": "Garden lamp post (variant 2)",
    "tags": [
      "light",
      "lamp",
      "garden",
      "outdoor",
      "street",
      "lantern"
    ]
  },
  "Screenshot_2026-08-28_152304-removebg-preview.png": {
    "label": "Small pendant light",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging"
    ]
  },
  "Screenshot_2026-09-01_191704-removebg-preview.png": {
    "label": "Curved-stem table lamp",
    "tags": [
      "light",
      "lamp",
      "table",
      "bedside",
      "curved"
    ]
  },
  "Screenshot_2026-09-01_195344-removebg-preview.png": {
    "label": "Lowered window blinds",
    "tags": [
      "blind",
      "blinds",
      "window",
      "shutter",
      "curtain",
      "lowered"
    ]
  },
  "Screenshot_2026-08-28_155833-removebg-preview.png": {
    "label": "Wall cylinder spotlight",
    "tags": [
      "light",
      "lamp",
      "wall",
      "spotlight",
      "cylinder"
    ]
  },
  "Screenshot_2026-09-01_153420-removebg-preview.png": {
    "label": "Number one bold",
    "tags": [
      "number",
      "digit",
      "one",
      "1",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_154732-removebg-preview.png": {
    "label": "Round recessed light",
    "tags": [
      "light",
      "lamp",
      "recessed",
      "ceiling",
      "downlight",
      "spotlight"
    ]
  },
  "Screenshot_2026-09-01_114456-removebg-preview.png": {
    "label": "Power button",
    "tags": [
      "power",
      "button",
      "switch",
      "on",
      "off",
      "standby"
    ]
  },
  "Screenshot_2026-08-28_155418-removebg-preview.png": {
    "label": "Triple globe pendant",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "globe",
      "hanging"
    ]
  },
  "Screenshot_2026-09-01_194356-removebg-preview.png": {
    "label": "Outline ceiling fan (variant 2)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_112443-removebg-preview.png": {
    "label": "Rotating propeller fan (variant 1)",
    "tags": [
      "fan",
      "propeller",
      "rotation",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_200846-removebg-preview.png": {
    "label": "Projector (variant 1)",
    "tags": [
      "projector",
      "cinema",
      "movie",
      "video",
      "media"
    ]
  },
  "Screenshot_2026-09-01_151349-removebg-preview.png": {
    "label": "Stereo speakers",
    "tags": [
      "stereo",
      "speaker",
      "music",
      "audio",
      "sound"
    ]
  },
  "Screenshot_2026-08-28_155607-removebg-preview.png": {
    "label": "Wall lantern",
    "tags": [
      "light",
      "lamp",
      "lantern",
      "wall",
      "outdoor",
      "garden"
    ]
  },
  "Screenshot_2026-09-01_193259-removebg-preview.png": {
    "label": "Wide-blade fan (variant 2)",
    "tags": [
      "fan",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-08-28_150735-removebg-preview.png": {
    "label": "Eco power plug",
    "tags": [
      "eco",
      "energy",
      "leaf",
      "green",
      "plug",
      "electrical"
    ]
  },
  "Screenshot_2026-08-28_160134-removebg-preview.png": {
    "label": "Hanging wall sconce",
    "tags": [
      "light",
      "lamp",
      "wall",
      "sconce",
      "shade"
    ]
  },
  "Screenshot_2026-09-01_153302-removebg-preview.png": {
    "label": "Number zero serif",
    "tags": [
      "number",
      "digit",
      "zero",
      "0",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_194548-removebg-preview (1).png": {
    "label": "Atom symbol",
    "tags": [
      "atom",
      "science",
      "energy",
      "symbol"
    ]
  },
  "Screenshot_2026-09-01_192938-removebg-preview.png": {
    "label": "Three-blade fan (variant 2)",
    "tags": [
      "fan",
      "blades",
      "ventilation",
      "air"
    ]
  },
  "Screenshot_2026-09-01_151622-removebg-preview.png": {
    "label": "Drinks station",
    "tags": [
      "drink",
      "beverage",
      "bottle",
      "glass",
      "bar",
      "station"
    ]
  },
  "Screenshot_2026-09-01_145349-removebg-preview.png": {
    "label": "Outline left and right arrows",
    "tags": [
      "left",
      "right",
      "arrows",
      "direction",
      "control"
    ]
  },
  "Screenshot_2026-08-28_155705-removebg-preview.png": {
    "label": "Angled wall spotlight",
    "tags": [
      "light",
      "lamp",
      "wall",
      "spotlight",
      "adjustable"
    ]
  },
  "Screenshot_2026-08-28_153125-removebg-preview.png": {
    "label": "Small ceiling light",
    "tags": [
      "light",
      "lamp",
      "ceiling",
      "lighting",
      "rays"
    ]
  },
  "Screenshot_2026-08-28_150410-removebg-preview.png": {
    "label": "Universal socket contacts",
    "tags": [
      "socket",
      "outlet",
      "plug",
      "electrical",
      "power"
    ]
  },
  "Screenshot_2026-09-01_115428-removebg-preview.png": {
    "label": "Music note",
    "tags": [
      "music",
      "audio",
      "sound",
      "note"
    ]
  },
  "Screenshot_2026-09-01_112738-removebg-preview.png": {
    "label": "Rounded-blade fan (variant 1)",
    "tags": [
      "fan",
      "blades",
      "rounded",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_153214-removebg-preview.png": {
    "label": "Number nine serif",
    "tags": [
      "number",
      "digit",
      "nine",
      "9",
      "serif"
    ]
  },
  "Screenshot_2026-09-01_115225-removebg-preview.png": {
    "label": "Reading person",
    "tags": [
      "reading",
      "book",
      "person",
      "study"
    ]
  },
  "Screenshot_2026-08-28_142717-removebg-preview.png": {
    "label": "Three-pin socket contacts",
    "tags": [
      "socket",
      "outlet",
      "plug",
      "electrical",
      "power"
    ]
  },
  "Screenshot_2026-09-01_193019-removebg-preview.png": {
    "label": "Ring fan (variant 2)",
    "tags": [
      "fan",
      "blades",
      "ring",
      "ventilation",
      "air"
    ]
  },
  "Screenshot_2026-09-01_193115-removebg-preview.png": {
    "label": "Enclosed fan (variant 2)",
    "tags": [
      "fan",
      "circle",
      "blades",
      "ventilation",
      "air"
    ]
  },
  "Screenshot_2026-09-01_153514-removebg-preview.png": {
    "label": "Number two bold",
    "tags": [
      "number",
      "digit",
      "two",
      "2",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_195634-removebg-preview.png": {
    "label": "Vacuum cleaner (variant 1)",
    "tags": [
      "vacuum",
      "cleaner",
      "cleaning",
      "floor"
    ]
  },
  "Screenshot_2026-09-01_145206-removebg-preview.png": {
    "label": "Video play",
    "tags": [
      "video",
      "movie",
      "cinema",
      "play",
      "media"
    ]
  },
  "Screenshot_2026-09-01_145253-removebg-preview.png": {
    "label": "Moon and cloud",
    "tags": [
      "moon",
      "cloud",
      "stars",
      "night",
      "weather"
    ]
  },
  "Screenshot_2026-09-01_192055-removebg-preview.png": {
    "label": "Illuminated mirror",
    "tags": [
      "light",
      "mirror",
      "vanity",
      "dressing",
      "lighting"
    ]
  },
  "Screenshot_2026-08-28_151442-removebg-preview.png": {
    "label": "Filled filament bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "filament"
    ]
  },
  "Screenshot_2026-08-28_151245-removebg-preview.png": {
    "label": "Dotted circular pattern",
    "tags": [
      "circle",
      "ring",
      "dotted",
      "decorative",
      "pattern"
    ]
  },
  "Screenshot_2026-09-01_194828-removebg-preview.png": {
    "label": "Plant and flower",
    "tags": [
      "plant",
      "flower",
      "garden",
      "growth"
    ]
  },
  "Screenshot_2026-09-01_113923-removebg-preview.png": {
    "label": "Wall fan",
    "tags": [
      "fan",
      "wall",
      "mounted",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_153607-removebg-preview (1).png": {
    "label": "Number three bold",
    "tags": [
      "number",
      "digit",
      "three",
      "3",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_190902-removebg-preview.png": {
    "label": "Straight LED strip",
    "tags": [
      "light",
      "lamp",
      "led",
      "strip",
      "ribbon",
      "lighting"
    ]
  },
  "Screenshot_2026-09-01_153852-removebg-preview.png": {
    "label": "Number five bold",
    "tags": [
      "number",
      "digit",
      "five",
      "5",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_154112-removebg-preview (1).png": {
    "label": "Number eight bold",
    "tags": [
      "number",
      "digit",
      "eight",
      "8",
      "bold"
    ]
  },
  "Screenshot_2026-09-01_154844-removebg-preview.png": {
    "label": "Recessed light with clips",
    "tags": [
      "light",
      "lamp",
      "recessed",
      "ceiling",
      "downlight",
      "spotlight"
    ]
  },
  "Screenshot_2026-09-01_194050-removebg-preview.png": {
    "label": "Airflow fan (variant 2)",
    "tags": [
      "fan",
      "airflow",
      "air",
      "ventilation",
      "blades"
    ]
  },
  "Screenshot_2026-09-01_172259-removebg-preview.png": {
    "label": "Candle chandelier",
    "tags": [
      "light",
      "lamp",
      "chandelier",
      "ceiling",
      "candle",
      "hanging"
    ]
  },
  "Screenshot_2026-09-01_145722-removebg-preview.png": {
    "label": "Sleeping in bed",
    "tags": [
      "sleep",
      "bed",
      "bedroom",
      "night",
      "rest"
    ]
  },
  "Screenshot_2026-09-01_113310-removebg-preview.png": {
    "label": "Square multi-blade fan",
    "tags": [
      "fan",
      "square",
      "exhaust",
      "ventilation",
      "vent",
      "cooling"
    ]
  },
  "Screenshot_2026-09-01_150229-removebg-preview.png": {
    "label": "Washing machine (variant 1)",
    "tags": [
      "washing",
      "machine",
      "laundry",
      "washer"
    ]
  },
  "Screenshot_2026-09-01_114029-removebg-preview.png": {
    "label": "Outline ceiling fan (variant 1)",
    "tags": [
      "fan",
      "ceiling",
      "blades",
      "air",
      "ventilation"
    ]
  },
  "Screenshot_2026-09-01_200701-removebg-preview.png": {
    "label": "Oven and stove",
    "tags": [
      "oven",
      "stove",
      "cooker",
      "kitchen",
      "cooking",
      "range"
    ]
  },
  "Screenshot_2026-08-28_151826-removebg-preview.png": {
    "label": "Outline filament bulb",
    "tags": [
      "light",
      "bulb",
      "lamp",
      "lighting",
      "filament"
    ]
  },
  "Screenshot_2026-08-28_160236-removebg-preview.png": {
    "label": "Twin pendant lights",
    "tags": [
      "light",
      "lamp",
      "pendant",
      "ceiling",
      "hanging",
      "pair"
    ]
  }
}
;
for (const value of Object.values(HARDWARE_ICON_METADATA)) { Object.freeze(value.tags); Object.freeze(value); }
Object.freeze(HARDWARE_ICON_METADATA);

const normalize = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const metadataFor = (filename: string) => Object.hasOwn(HARDWARE_ICON_METADATA, filename) ? HARDWARE_ICON_METADATA[filename] : undefined;
const applianceTerms = new Set(['fan', 'light', 'socket', 'plug', 'heater', 'exhaust', 'tv', 'ac']);

/** A readable accessible name, never a filename or an arbitrary stored path. */
export function hardwareIconLabel(filename: string): string {
  if (filename === 'Power') return 'Default power icon';
  return metadataFor(filename)?.label || 'Device icon';
}

/** Search each query term against the visual name and reviewed tags. */
export function matchesHardwareIcon(filename: string, query: string): boolean {
  const terms = normalize(query).split(' ').filter(Boolean);
  if (!terms.length) return true;
  const icon = metadataFor(filename);
  const searchable = icon ? icon.label.replace(/\(variant \d+\)/g, '') + ' ' + icon.tags.join(' ') : filename === 'Power' ? 'Default power switch on off icon' : '';
  if (!searchable) return false;
  const words = normalize(searchable).split(' ');
  return terms.every(term => {
    const singular = term.length > 3 && term.endsWith('s') && !term.endsWith('ss') ? term.slice(0, -1) : term;
    return words.some(word => term.length < 3 || applianceTerms.has(singular) ? word === singular : word.includes(term) || word.includes(singular));
  });
}

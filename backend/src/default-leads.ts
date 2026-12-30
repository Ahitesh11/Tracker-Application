import type { LeadTime } from './operations.js';
/** Generic category lead times used for a new workspace. Editable in the app (Connections & Planning). */
export const defaultLeads: LeadTime[] = [
  {
    "category": "Furniture",
    "subcategory": "Sofa",
    "manufacturing": 45,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "Dining Table",
    "manufacturing": 30,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "Dining Chairs",
    "manufacturing": 35,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "Wardrobe",
    "manufacturing": 60,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "Bed",
    "manufacturing": 50,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "Coffee Table",
    "manufacturing": 25,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "TV Console",
    "manufacturing": 30,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Furniture",
    "subcategory": "Default",
    "manufacturing": 40,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Lighting",
    "subcategory": "Chandelier",
    "manufacturing": 30,
    "transit": 40,
    "chinaBuffer": 3,
    "consolidation": 3,
    "customs": 7,
    "delivery": 5,
    "safety": 7
  },
  {
    "category": "Lighting",
    "subcategory": "Wall Sconce",
    "manufacturing": 25,
    "transit": 40,
    "chinaBuffer": 3,
    "consolidation": 3,
    "customs": 7,
    "delivery": 5,
    "safety": 7
  },
  {
    "category": "Lighting",
    "subcategory": "Pendant Light",
    "manufacturing": 25,
    "transit": 40,
    "chinaBuffer": 3,
    "consolidation": 3,
    "customs": 7,
    "delivery": 5,
    "safety": 7
  },
  {
    "category": "Lighting",
    "subcategory": "Floor Lamp",
    "manufacturing": 28,
    "transit": 40,
    "chinaBuffer": 3,
    "consolidation": 3,
    "customs": 7,
    "delivery": 5,
    "safety": 7
  },
  {
    "category": "Lighting",
    "subcategory": "Default",
    "manufacturing": 30,
    "transit": 40,
    "chinaBuffer": 3,
    "consolidation": 3,
    "customs": 7,
    "delivery": 5,
    "safety": 7
  },
  {
    "category": "Windows",
    "subcategory": "Aluminium Windows",
    "manufacturing": 45,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Windows",
    "subcategory": "uPVC Windows",
    "manufacturing": 40,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Windows",
    "subcategory": "Default",
    "manufacturing": 45,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  },
  {
    "category": "Modular Kitchen",
    "subcategory": "Kitchen Cabinets",
    "manufacturing": 60,
    "transit": 40,
    "chinaBuffer": 7,
    "consolidation": 7,
    "customs": 7,
    "delivery": 5,
    "safety": 12
  },
  {
    "category": "Modular Kitchen",
    "subcategory": "Default",
    "manufacturing": 60,
    "transit": 40,
    "chinaBuffer": 7,
    "consolidation": 7,
    "customs": 7,
    "delivery": 5,
    "safety": 12
  },
  {
    "category": "Sanitaryware",
    "subcategory": "Default",
    "manufacturing": 35,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 8
  },
  {
    "category": "Other",
    "subcategory": "Default",
    "manufacturing": 40,
    "transit": 40,
    "chinaBuffer": 5,
    "consolidation": 5,
    "customs": 7,
    "delivery": 5,
    "safety": 10
  }
];

/** Categories added later. Planning days start from the closest existing category and can be changed in Settings. */
const later: [category: string, like: string, subcategories: string[]][] = [
  ['Furniture', 'Furniture', ['Cabinet', 'Wall Cabinet', 'Bedside Table', 'Small Bench', 'Single Chair / Study Chair', 'Massage Chair', 'Shelf', 'Swing', 'Ottoman', 'Lounge Sofa', 'Outdoor Furniture', 'Gazebo']],
  ['Lighting', 'Lighting', ['Table Lamp']],
  ['Doors', 'Windows', ['Glass Door', 'Wooden Door', 'Aluminium Door', 'Default']],
  ['Decor', 'Other', ['Artifacts', 'Sofa Cushion', 'Carpet', 'Rugs', 'Painting', 'Wall Art', 'Flower Pot', 'Vase', 'Artificial Flower', 'Curtains', 'Blind', 'Mirror', 'Default']],
];
for (const [category, like, subcategories] of later) {
  const base = defaultLeads.find(l => l.category === like && l.subcategory === 'Default')!;
  // kept next to its own group in the drop-down; a new group goes before "Other"
  let at = defaultLeads.map(l => l.category).lastIndexOf(category) + 1 || defaultLeads.findIndex(l => l.category === 'Other');
  for (const subcategory of subcategories) defaultLeads.splice(at++, 0, { ...base, category, subcategory });
}

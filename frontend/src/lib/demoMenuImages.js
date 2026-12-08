const DEMO_MENU_IMAGES = Object.freeze({
  'chole-bhature': '/images/menu/chole-bhature.jpg',
  'veg-sandwich': '/images/menu/veg-sandwich.jpg',
  'vegetable-sandwich': '/images/menu/veg-sandwich.jpg',
  'cheese-sandwich': '/images/menu/cheese-sandwich.jpg',
  samosa: '/images/menu/samosa.jpg',
  'veg-burger': '/images/menu/veg-burger.jpg',
  'french-fries': '/images/menu/french-fries.jpg',
  'masala-dosa': '/images/menu/masala-dosa.jpg',
  'idli-sambhar': '/images/menu/idli-sambhar.jpg',
  'idli-sambar': '/images/menu/idli-sambhar.jpg',
  'veg-momos': '/images/menu/veg-momos.jpg',
  maggi: '/images/menu/maggi.jpg',
  'paneer-roll': '/images/menu/paneer-roll.jpg',
  coffee: '/images/menu/coffee.jpg',
  'cold-coffee': '/images/menu/cold-coffee.jpg',
  'fresh-lime-soda': '/images/menu/fresh-lime-soda.jpg',
  'lime-soda': '/images/menu/fresh-lime-soda.jpg',
  tea: '/images/menu/tea.jpg',
  'veg-pulao': '/images/menu/veg-pulao.jpg',
  'dahi-puri': '/images/menu/dahi-puri.jpg',
  'veg-thali': '/images/menu/veg-thali.jpg',
  'bottled-water': '/images/menu/bottled-water.jpg',
  'packaged-water': '/images/menu/bottled-water.jpg'
});

export function getDemoMenuImage(name) {
  const normalizedName = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return DEMO_MENU_IMAGES[normalizedName] || null;
}

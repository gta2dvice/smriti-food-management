const UTILITY_ITEM = /\b(bottled|packaged) water\b/i;
const MEAL_ITEM = /\b(thali|chole bhature|bhature|dosa|idli|pulao|biryani|rice|meal)\b/i;
const FOOD_ITEM = /\b(sandwich|burger|momos|maggi|roll|fries|samosa|chaat|puri|cutlet|poha|paratha|wrap)\b/i;
const BEVERAGE_ITEM = /\b(tea|chai|coffee|soda|juice|lassi|drink|beverage)\b/i;

function categoryName(item, categories) {
  return categories.find((category) => category.id === item.category_id)?.name_en?.trim()?.toLowerCase() || '';
}

export function getStudentMenuPriority(item, categories = []) {
  const name = String(item?.name_en || '').trim();
  const category = categoryName(item || {}, categories);
  if (UTILITY_ITEM.test(name)) return 5;
  if (/\b(other|miscellaneous|utility)\b/.test(category)) return 4;
  if (MEAL_ITEM.test(name) || /\b(meals?|thali|lunch|dinner)\b/.test(category)) return 0;
  if (FOOD_ITEM.test(name) || /\b(sandwich|fast food|snacks?|chaat)\b/.test(category)) return 1;
  if (BEVERAGE_ITEM.test(name) || /\b(tea|beverages?|drinks?)\b/.test(category)) return 2;
  return 1;
}

export function sortStudentMenuItems(items = [], categories = []) {
  return [...items].sort((left, right) => {
    const available = Number(Boolean(right.is_available)) - Number(Boolean(left.is_available));
    if (available) return available;
    const priority = getStudentMenuPriority(left, categories) - getStudentMenuPriority(right, categories);
    if (priority) return priority;
    const name = String(left.name_en || '').localeCompare(String(right.name_en || ''), 'en', { sensitivity: 'base' });
    return name || String(left.id || '').localeCompare(String(right.id || ''));
  });
}

export function getStudentCategoryImage(category, items = []) {
  const name = String(category?.name_en || '').toLowerCase();
  const inCategory = items.filter((item) => item.category_id === category?.id);
  const choose = (pattern) => inCategory.find((item) => pattern.test(String(item.name_en || '')) && item.image_url)?.image_url;
  if (/beverage|drink|tea/.test(name)) return choose(/tea|chai|coffee/i) || '/images/menu/tea.jpg';
  if (/meal|thali|lunch|dinner/.test(name)) return choose(/thali|chole bhature|dosa|pulao/i) || '/images/menu/veg-thali.jpg';
  if (/snack|chaat/.test(name)) return choose(/samosa|chaat|puri/i) || '/images/menu/samosa.jpg';
  if (/fast|sandwich|burger/.test(name)) return choose(/sandwich|burger|roll/i) || '/images/menu/veg-sandwich.jpg';
  if (/other|miscellaneous|utility/.test(name)) return '/images/menu/canteen-assortment.jpg';
  return inCategory.find((item) => !UTILITY_ITEM.test(String(item.name_en || '')) && item.image_url)?.image_url
    || inCategory.find((item) => !UTILITY_ITEM.test(String(item.name_en || '')))?.image_url
    || '/images/menu/canteen-assortment.jpg';
}

export const ALL_ITEMS_CATEGORY_IMAGE = '/images/menu/canteen-assortment.jpg';

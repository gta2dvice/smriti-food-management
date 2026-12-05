-- Development-only initial seed for Module 1 verification.
-- Creates one pilot shop/counter and 3 bilingual food categories (no users, orders, or payments).
-- Safe to execute repeatedly without duplicates or foreign-key conflicts.

INSERT INTO public.shops (id, code, name_en, name_hi, is_active)
VALUES (
  '11111111-1111-4111-8111-111111111111',
  'MAIN_CANTEEN',
  'Main Campus Canteen',
  'मुख्य कैंपस कैंटीन',
  TRUE
)
ON CONFLICT DO NOTHING;

INSERT INTO public.counters (id, shop_id, name_en, name_hi, is_active)
SELECT
  '22222222-2222-4222-8222-222222222222',
  s.id,
  'Counter 1 — Main Pickup',
  'काउंटर 1 — मुख्य पिकअप',
  TRUE
FROM public.shops s
WHERE s.code = 'MAIN_CANTEEN'
ON CONFLICT DO NOTHING;

INSERT INTO public.food_categories (id, shop_id, name_en, name_hi, sort_order, is_active)
SELECT
  c.id,
  s.id,
  c.name_en,
  c.name_hi,
  c.sort_order,
  TRUE
FROM public.shops s
CROSS JOIN (
  VALUES
    ('33333333-3333-4333-8333-333333333301'::uuid, 'Snacks & Chaat', 'नाश्ता और चाट', 1),
    ('33333333-3333-4333-8333-333333333302'::uuid, 'Meals & Thali', 'भोजन और थाली', 2),
    ('33333333-3333-4333-8333-333333333303'::uuid, 'Tea & Beverages', 'चाय और पेय', 3)
) AS c(id, name_en, name_hi, sort_order)
WHERE s.code = 'MAIN_CANTEEN'
ON CONFLICT DO NOTHING;

-- Sample menu for the existing pilot canteen. Prices are stored in paise.
-- The partial unique index on (shop_id, lower(btrim(name_en))) keeps this
-- block safe to rerun; matching sample rows are refreshed in place.
WITH sample_items (
  category_name, name_en, name_hi, description_en, description_hi,
  price_rupees, stock_quantity
) AS (
  VALUES
    ('Snacks & Chaat', 'Samosa', 'समोसा', 'Crispy pastry filled with spiced potatoes and peas.', 'मसालेदार आलू और मटर से भरी कुरकुरी पेस्ट्री।', 20, 40),
    ('Snacks & Chaat', 'Veg Sandwich', 'वेज सैंडविच', 'Grilled sandwich with fresh vegetables and chutney.', 'ताज़ी सब्ज़ियों और चटनी वाला ग्रिल्ड सैंडविच।', 50, 30),
    ('Snacks & Chaat', 'Cheese Sandwich', 'चीज़ सैंडविच', 'Toasted bread with vegetables and melted cheese.', 'सब्ज़ियों और पिघले चीज़ वाला टोस्टेड सैंडविच।', 70, 25),
    ('Snacks & Chaat', 'Veg Burger', 'वेज बर्गर', 'Vegetable patty, lettuce and house sauce in a soft bun.', 'नरम बन में वेज पैटी, सलाद पत्ता और खास सॉस।', 70, 25),
    ('Snacks & Chaat', 'French Fries', 'फ्रेंच फ्राइज़', 'Golden salted potato fries.', 'कुरकुरे सुनहरे नमकीन आलू फ्राइज़।', 60, 30),
    ('Meals & Thali', 'Masala Dosa', 'मसाला डोसा', 'Crisp rice crepe with potato masala, sambar and chutney.', 'आलू मसाला, सांभर और चटनी के साथ कुरकुरा डोसा।', 90, 20),
    ('Meals & Thali', 'Idli Sambhar', 'इडली सांभर', 'Steamed idlis served with sambar and coconut chutney.', 'सांभर और नारियल चटनी के साथ भाप में पकी इडली।', 60, 25),
    ('Snacks & Chaat', 'Veg Momos', 'वेज मोमोज़', 'Steamed vegetable dumplings served with spicy chutney.', 'तीखी चटनी के साथ भाप में पके वेज मोमोज़।', 70, 25),
    ('Snacks & Chaat', 'Maggi', 'मैगी', 'Hot masala noodles cooked to order.', 'ताज़ा बनी गरम मसाला नूडल्स।', 40, 35),
    ('Meals & Thali', 'Chole Bhature', 'छोले भटूरे', 'Spiced chickpeas served with two fluffy bhature.', 'मसालेदार छोले दो फूले हुए भटूरों के साथ।', 100, 20),
    ('Snacks & Chaat', 'Paneer Roll', 'पनीर रोल', 'Soft wrap filled with spiced paneer and crunchy vegetables.', 'मसालेदार पनीर और कुरकुरी सब्ज़ियों से भरा रोल।', 80, 20),
    ('Tea & Beverages', 'Tea', 'चाय', 'Freshly brewed Indian milk tea.', 'ताज़ी बनी भारतीय दूध वाली चाय।', 15, 60),
    ('Tea & Beverages', 'Coffee', 'कॉफ़ी', 'Hot instant coffee with milk.', 'दूध के साथ गरम कॉफ़ी।', 25, 40),
    ('Tea & Beverages', 'Cold Coffee', 'कोल्ड कॉफ़ी', 'Chilled coffee blended with milk.', 'दूध के साथ ठंडी और झागदार कॉफ़ी।', 60, 25),
    ('Tea & Beverages', 'Fresh Lime Soda', 'ताज़ा नींबू सोडा', 'Refreshing lime soda, sweet or salted.', 'मीठा या नमकीन ताज़ा नींबू सोडा।', 40, 30),
    ('Tea & Beverages', 'Bottled Water', 'बोतलबंद पानी', 'Sealed 1 litre bottle of drinking water.', 'पीने के पानी की सीलबंद 1 लीटर बोतल।', 20, 50),
    ('Meals & Thali', 'Veg Pulao', 'वेज पुलाव', 'Fragrant rice cooked with vegetables and mild spices.', 'सब्ज़ियों और हल्के मसालों से बना खुशबूदार चावल।', 80, 20),
    ('Snacks & Chaat', 'Dahi Puri', 'दही पुरी', 'Crisp puris topped with yogurt, chutneys and sev.', 'दही, चटनी और सेव से सजी कुरकुरी पूरियाँ।', 50, 25)
), resolved AS (
  SELECT s.id AS shop_id, c.id AS category_id, i.*
  FROM sample_items i
  JOIN public.shops s ON s.code = 'MAIN_CANTEEN'
  JOIN public.food_categories c
    ON c.shop_id = s.id
   AND lower(btrim(c.name_en)) = lower(btrim(i.category_name))
   AND c.is_active = TRUE
   AND c.is_archived = FALSE
), upserted AS (
  INSERT INTO public.food_items (
    shop_id, category_id, name_en, name_hi, description_en, description_hi,
    price_paise, is_available, is_hidden, is_archived, track_inventory
  )
  SELECT shop_id, category_id, name_en, name_hi, description_en, description_hi,
         price_rupees * 100, TRUE, FALSE, FALSE, TRUE
  FROM resolved
  ON CONFLICT (shop_id, lower(btrim(name_en))) WHERE is_archived = FALSE
  DO UPDATE SET
    category_id = EXCLUDED.category_id,
    name_hi = EXCLUDED.name_hi,
    description_en = EXCLUDED.description_en,
    description_hi = EXCLUDED.description_hi,
    price_paise = EXCLUDED.price_paise,
    is_available = TRUE,
    is_hidden = FALSE,
    track_inventory = TRUE
  RETURNING id, name_en, shop_id
)
INSERT INTO public.inventory (food_item_id, stock_quantity, reserved_quantity, low_stock_threshold)
SELECT u.id, r.stock_quantity, 0, 5
FROM upserted u
JOIN resolved r ON r.shop_id = u.shop_id AND r.name_en = u.name_en
ON CONFLICT (food_item_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold;

-- Verification output: expected sample_count is 18 and duplicate_sample_names is 0.
SELECT
  (SELECT COUNT(*) FROM public.food_items) AS total_food_items,
  COUNT(*) FILTER (
    WHERE fi.shop_id = s.id
      AND fi.category_id = fc.id
      AND fi.is_available = TRUE
      AND fi.is_hidden = FALSE
      AND fi.is_archived = FALSE
      AND s.is_active = TRUE
      AND fc.is_active = TRUE
      AND fc.is_archived = FALSE
      AND fi.track_inventory = TRUE
      AND inv.food_item_id IS NOT NULL
      AND inv.stock_quantity > 0
      AND inv.reserved_quantity BETWEEN 0 AND inv.stock_quantity
  ) AS menu_visible_with_valid_inventory,
  COUNT(*) FILTER (WHERE fi.name_en IN (
    'Samosa', 'Veg Sandwich', 'Cheese Sandwich', 'Veg Burger', 'French Fries',
    'Masala Dosa', 'Idli Sambhar', 'Veg Momos', 'Maggi', 'Chole Bhature',
    'Paneer Roll', 'Tea', 'Coffee', 'Cold Coffee', 'Fresh Lime Soda',
    'Bottled Water', 'Veg Pulao', 'Dahi Puri'
  )) AS sample_count,
  (SELECT COUNT(*) FROM (
    SELECT lower(btrim(name_en))
    FROM public.food_items
    WHERE shop_id = (SELECT id FROM public.shops WHERE code = 'MAIN_CANTEEN')
      AND is_archived = FALSE
      AND name_en IN (
        'Samosa', 'Veg Sandwich', 'Cheese Sandwich', 'Veg Burger', 'French Fries',
        'Masala Dosa', 'Idli Sambhar', 'Veg Momos', 'Maggi', 'Chole Bhature',
        'Paneer Roll', 'Tea', 'Coffee', 'Cold Coffee', 'Fresh Lime Soda',
        'Bottled Water', 'Veg Pulao', 'Dahi Puri'
      )
    GROUP BY lower(btrim(name_en))
    HAVING COUNT(*) > 1
  ) duplicates) AS duplicate_sample_names
FROM public.food_items fi
JOIN public.shops s ON s.id = fi.shop_id
LEFT JOIN public.food_categories fc ON fc.id = fi.category_id AND fc.shop_id = fi.shop_id
LEFT JOIN public.inventory inv ON inv.food_item_id = fi.id
WHERE s.code = 'MAIN_CANTEEN';

-- Item-level shop/category/visibility/inventory check for the seeded menu.
SELECT
  fi.name_en,
  s.name_en AS shop,
  fc.name_en AS category,
  fi.price_paise,
  fi.is_available,
  fi.is_hidden,
  fi.is_archived,
  fi.track_inventory,
  inv.stock_quantity,
  inv.reserved_quantity,
  (fi.category_id IS NOT NULL AND fc.id IS NOT NULL
    AND fi.shop_id = fc.shop_id
    AND fi.is_available AND NOT fi.is_hidden AND NOT fi.is_archived
    AND inv.stock_quantity > 0
    AND inv.reserved_quantity BETWEEN 0 AND inv.stock_quantity) AS valid_for_menu
FROM public.food_items fi
JOIN public.shops s ON s.id = fi.shop_id
LEFT JOIN public.food_categories fc ON fc.id = fi.category_id AND fc.shop_id = fi.shop_id
LEFT JOIN public.inventory inv ON inv.food_item_id = fi.id
WHERE s.code = 'MAIN_CANTEEN'
  AND fi.name_en IN (
    'Samosa', 'Veg Sandwich', 'Cheese Sandwich', 'Veg Burger', 'French Fries',
    'Masala Dosa', 'Idli Sambhar', 'Veg Momos', 'Maggi', 'Chole Bhature',
    'Paneer Roll', 'Tea', 'Coffee', 'Cold Coffee', 'Fresh Lime Soda',
    'Bottled Water', 'Veg Pulao', 'Dahi Puri'
  )
ORDER BY fc.sort_order, fi.name_en;

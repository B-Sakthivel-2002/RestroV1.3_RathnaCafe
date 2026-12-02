-- =====================================================================
-- RathnaCafe-MasterData.sql  -  demo master data for Rathna Cafe (branch 1)
--
-- Run AFTER RestroDB.sql, on the same database (pgAdmin Query Tool / psql -f).
-- Safe to run again: every row is added only when a row with the same name
-- does not already exist in branch 1. Nothing existing is changed or deleted
-- (the branch address is filled in only when it is empty).
--
-- What it adds (all for outlet 1 "Rathna Cafe", branch 1 "Rathna Cafe Chennai"):
--   kitchens (KOT printers), categories, menu items,
--   taxes (GST 5% = CGST 2.5 + SGST 2.5, prices are tax-inclusive),
--   discounts (incl. "customize" for a typed amount), extra charges
--   (packing for Takeaway, delivery for Home Delivery), floors + tables,
--   sample customers.
--
-- Kitchen printers are left empty: KOTs then print on the default printer.
-- Set the real printer names on the Kitchen screen before going live.
-- =====================================================================

BEGIN;

-- Branch details printed on bills (only filled when empty) --------------
UPDATE branch SET
    addressline1 = COALESCE(addressline1, '255, Triplicane High Road'),
    addressline2 = COALESCE(addressline2, 'Triplicane, Chennai - 600005'),
    city         = COALESCE(city, 'Chennai'),
    country      = COALESCE(country, 'India')
WHERE branchid = 1;

-- Kitchens ---------------------------------------------------------------
INSERT INTO kitchen (kitchenname, printername, status, outletid, branchid)
SELECT v.name, NULL, true, 1, 1
FROM (VALUES ('Main Kitchen'), ('Tiffin Counter'), ('Beverage Counter'), ('Sweet Counter')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM kitchen k WHERE k.branchid = 1 AND lower(k.kitchenname) = lower(v.name));

-- Categories (flag = Status On, only these show on the order screens) -------
INSERT INTO categories (categoryname, branchid, flag, outletid, expressstall)
SELECT v.name, 1, true, 1, false
FROM (VALUES ('Tiffin'), ('Dosa Varieties'), ('South Indian Meals'), ('Rice Varieties'),
             ('Evening Snacks'), ('Sweets'), ('Hot Beverages'), ('Cool Drinks & Juices')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.branchid = 1 AND lower(c.categoryname) = lower(v.name));

-- Menu items (prices include GST) ------------------------------------------
INSERT INTO item (categoryid, itemname, description, defaultprice, qty, code, outletid, branchid, active, kitchenid)
SELECT c.categoryid, v.itemname, v.descr, v.price, 1, v.code, 1, 1, true, k.kitchenid
FROM (VALUES
    -- category,              item,                       description,                               price, code,  kitchen
    ('Tiffin',               'Sambar Idli (2 Nos)',      'Soft idlis soaked in our signature sambar',  60,  'T01', 'Tiffin Counter'),
    ('Tiffin',               'Mini Sambar Idli (14 Nos)','Button idlis in sambar with ghee',           75,  'T02', 'Tiffin Counter'),
    ('Tiffin',               'Plain Idli (2 Nos)',       'With chutney and sambar',                    45,  'T03', 'Tiffin Counter'),
    ('Tiffin',               'Ghee Pongal',              'Rice and moong dal with ghee and pepper',    80,  'T04', 'Tiffin Counter'),
    ('Tiffin',               'Medu Vada (1 No)',         'Crispy urad dal vada',                       35,  'T05', 'Tiffin Counter'),
    ('Tiffin',               'Sambar Vada',              'Vada soaked in sambar',                      50,  'T06', 'Tiffin Counter'),
    ('Tiffin',               'Curd Vada',                'Vada in seasoned curd',                      55,  'T07', 'Tiffin Counter'),
    ('Tiffin',               'Rava Upma',                'Semolina upma with vegetables',              60,  'T08', 'Tiffin Counter'),
    ('Tiffin',               'Poori Masala (2 Nos)',     'With potato masala',                         75,  'T09', 'Tiffin Counter'),
    ('Tiffin',               'Chapathi Kurma (2 Nos)',   'With vegetable kurma',                       80,  'T10', 'Tiffin Counter'),

    ('Dosa Varieties',       'Plain Dosa',               'Crispy rice dosa',                           65,  'D01', 'Tiffin Counter'),
    ('Dosa Varieties',       'Masala Dosa',              'Dosa with potato masala',                    90,  'D02', 'Tiffin Counter'),
    ('Dosa Varieties',       'Ghee Roast',               'Thin dosa roasted in ghee',                 110,  'D03', 'Tiffin Counter'),
    ('Dosa Varieties',       'Onion Rava Dosa',          'Rava dosa with onion and green chilli',     105,  'D04', 'Tiffin Counter'),
    ('Dosa Varieties',       'Podi Dosa',                'Dosa with gun powder and gingelly oil',      85,  'D05', 'Tiffin Counter'),
    ('Dosa Varieties',       'Onion Uthappam',           'Thick uthappam topped with onion',           90,  'D06', 'Tiffin Counter'),
    ('Dosa Varieties',       'Paper Roast',              'Extra long crispy roast',                   120,  'D07', 'Tiffin Counter'),

    ('South Indian Meals',   'South Indian Meals',       'Rice, sambar, rasam, kootu, poriyal, curd, appalam, payasam', 160, 'M01', 'Main Kitchen'),
    ('South Indian Meals',   'Mini Meals',               'Smaller portion of the full meals',         120,  'M02', 'Main Kitchen'),
    ('South Indian Meals',   'Parcel Meals',             'Full meals packed for takeaway',            170,  'M03', 'Main Kitchen'),

    ('Rice Varieties',       'Lemon Rice',               'Tangy lemon rice',                           80,  'R01', 'Main Kitchen'),
    ('Rice Varieties',       'Tomato Rice',              'Spiced tomato rice',                         80,  'R02', 'Main Kitchen'),
    ('Rice Varieties',       'Curd Rice',                'Curd rice with pomegranate',                 75,  'R03', 'Main Kitchen'),
    ('Rice Varieties',       'Bisibelebath',             'Spicy rice-lentil-vegetable mix',            95,  'R04', 'Main Kitchen'),
    ('Rice Varieties',       'Veg Biryani',              'Vegetable biryani with raitha',             140,  'R05', 'Main Kitchen'),

    ('Evening Snacks',       'Onion Bajji (4 Nos)',      'Batter fried onion slices',                  50,  'S01', 'Main Kitchen'),
    ('Evening Snacks',       'Vazhakkai Bajji (4 Nos)',  'Raw banana bajji',                           50,  'S02', 'Main Kitchen'),
    ('Evening Snacks',       'Bonda (2 Nos)',            'Potato bonda',                               45,  'S03', 'Main Kitchen'),
    ('Evening Snacks',       'Masala Vada (2 Nos)',      'Chana dal vada',                             45,  'S04', 'Main Kitchen'),
    ('Evening Snacks',       'Veg Cutlet (2 Nos)',       'With tomato sauce',                          70,  'S05', 'Main Kitchen'),

    ('Sweets',               'Kesari',                   'Rava kesari with ghee',                      55,  'W01', 'Sweet Counter'),
    ('Sweets',               'Sakkarai Pongal',          'Jaggery pongal with ghee and cashew',        70,  'W02', 'Sweet Counter'),
    ('Sweets',               'Gulab Jamun (2 Nos)',      'Soft jamun in sugar syrup',                  60,  'W03', 'Sweet Counter'),
    ('Sweets',               'Badam Halwa',              'Almond halwa (100 g)',                      120,  'W04', 'Sweet Counter'),

    ('Hot Beverages',        'Filter Coffee',            'Traditional degree coffee',                  40,  'B01', 'Beverage Counter'),
    ('Hot Beverages',        'Tea',                      'Masala tea',                                 30,  'B02', 'Beverage Counter'),
    ('Hot Beverages',        'Badam Milk (Hot)',         'Almond milk with saffron',                   60,  'B03', 'Beverage Counter'),
    ('Hot Beverages',        'Boost / Horlicks',         'Hot malted milk',                            50,  'B04', 'Beverage Counter'),

    ('Cool Drinks & Juices', 'Rose Milk',                'Chilled rose milk',                          60,  'J01', 'Beverage Counter'),
    ('Cool Drinks & Juices', 'Butter Milk',              'Spiced neer mor',                            30,  'J02', 'Beverage Counter'),
    ('Cool Drinks & Juices', 'Fresh Lime Juice',         'Sweet / salt',                               45,  'J03', 'Beverage Counter'),
    ('Cool Drinks & Juices', 'Cold Coffee',              'Chilled filter coffee with ice cream',       80,  'J04', 'Beverage Counter'),
    ('Cool Drinks & Juices', 'Mineral Water (1 L)',      'Packaged drinking water',                    20,  'J05', 'Beverage Counter')
) AS v(category, itemname, descr, price, code, kitchen)
JOIN categories c ON c.branchid = 1 AND lower(c.categoryname) = lower(v.category)
JOIN kitchen    k ON k.branchid = 1 AND lower(k.kitchenname)  = lower(v.kitchen)
WHERE NOT EXISTS (SELECT 1 FROM item i WHERE i.branchid = 1 AND lower(i.itemname) = lower(v.itemname));


-- Taxes: every tax row of the branch is applied to every bill.
-- BillingSettings:TaxInclusive = true, so GST is taken out of the menu price.
INSERT INTO tax (taxname, taxrate, taxfrom, taxto, taxtype, taxrangestatus, outletid, branchid)
SELECT v.name, v.rate, 0, 0, 'percentage', false, 1, 1
FROM (VALUES ('CGST 2.5%', 2.5), ('SGST 2.5%', 2.5)) AS v(name, rate)
WHERE NOT EXISTS (SELECT 1 FROM tax t WHERE t.branchid = 1 AND lower(t.taxname) = lower(v.name));

-- Discounts: "customize" (exact name) lets the cashier type any amount.
-- With range on, the discount applies only when the bill is between from and to.
INSERT INTO discount (discountname, discountrate, discounttype, discountfrom, discountto, discountrangestatus, outletid, branchid)
SELECT v.name, v.rate, v.dtype, v.dfrom, v.dto, v.ranged, 1, 1
FROM (VALUES
    ('customize',             0, 'flat',          0,      0, false),
    ('Regular Customer 5%',   5, 'percentage',    0,      0, false),
    ('Festival Offer 10%',   10, 'percentage',    0,      0, false),
    ('Rs.50 off above Rs.500',50, 'flat',        500, 100000, true)
) AS v(name, rate, dtype, dfrom, dto, ranged)
WHERE NOT EXISTS (SELECT 1 FROM discount d WHERE d.branchid = 1 AND d.discountname = v.name);

-- Extra charges, per order type (2 = Takeaway, 3 = Homedelivery).
INSERT INTO extracharge (extrachargename, extrachargerate, extrachargefrom, extrachargeto, extrachargetype, extrachargestatus, outletid, branchid, ordertypeid)
SELECT v.name, v.rate, v.cfrom, v.cto, 'flat', v.ranged, 1, 1, v.otype
FROM (VALUES
    ('Packing Charge',  10, 0,   0, false, 2),
    ('Delivery Charge', 30, 0, 499, true,  3)   -- free delivery from Rs.500
) AS v(name, rate, cfrom, cto, ranged, otype)
WHERE NOT EXISTS (SELECT 1 FROM extracharge e WHERE e.branchid = 1 AND lower(e.extrachargename) = lower(v.name));

-- Floors and tables ---------------------------------------------------------
INSERT INTO floor (branchid, floorname, capacity, description, status, outletid)
SELECT 1, v.name, v.cap, v.descr, true, 1
FROM (VALUES ('Ground Floor', 40, 'Non-AC dining hall'),
             ('First Floor',  28, 'AC family hall')) AS v(name, cap, descr)
WHERE NOT EXISTS (SELECT 1 FROM floor f WHERE f.branchid = 1 AND lower(f.floorname) = lower(v.name));

INSERT INTO "Table" (floorid, tablename, description, status, outletid, branchid, capacity, tablestate)
SELECT f.floorid, v.tname, v.descr, true, 1, 1, v.cap, 'Available'
FROM (VALUES
    ('Ground Floor', 'G1', 'Window side', 4), ('Ground Floor', 'G2', 'Window side', 4),
    ('Ground Floor', 'G3', NULL, 4),          ('Ground Floor', 'G4', NULL, 4),
    ('Ground Floor', 'G5', NULL, 2),          ('Ground Floor', 'G6', NULL, 2),
    ('Ground Floor', 'G7', NULL, 6),          ('Ground Floor', 'G8', NULL, 6),
    ('First Floor',  'F1', 'AC',  4),         ('First Floor',  'F2', 'AC',  4),
    ('First Floor',  'F3', 'AC',  4),         ('First Floor',  'F4', 'AC',  4),
    ('First Floor',  'F5', 'AC family', 6),   ('First Floor',  'F6', 'AC family', 6)
) AS v(floor, tname, descr, cap)
JOIN floor f ON f.branchid = 1 AND lower(f.floorname) = lower(v.floor)
WHERE NOT EXISTS (SELECT 1 FROM "Table" t WHERE t.branchid = 1 AND lower(t.tablename) = lower(v.tname));


-- Sample customers (demo phone numbers; customers are matched by phone) --------
INSERT INTO customers (name, contactnumber, email, address, outletid, branchid)
SELECT v.name, v.phone, v.email, v.addr, 1, 1
FROM (VALUES
    ('Arun Kumar',   '9000000001', NULL, '12, Pycrofts Road, Triplicane, Chennai'),
    ('Priya Raman',  '9000000002', NULL, '8, Bharathi Salai, Royapettah, Chennai'),
    ('Venkatesh S',  '9000000003', NULL, '45, Big Street, Triplicane, Chennai'),
    ('Lakshmi N',    '9000000004', NULL, '3, Dr Besant Road, Ice House, Chennai'),
    ('Suresh Babu',  '9000000005', NULL, '21, TTK Road, Alwarpet, Chennai')
) AS v(name, phone, email, addr)
WHERE NOT EXISTS (SELECT 1 FROM customers c WHERE c.branchid = 1 AND c.contactnumber = v.phone);



COMMIT;

-- Quick check after running:
--   SELECT c.categoryname, count(i.itemid) FROM categories c
--   LEFT JOIN item i ON i.categoryid = c.categoryid WHERE c.branchid = 1 GROUP BY 1 ORDER BY 1;

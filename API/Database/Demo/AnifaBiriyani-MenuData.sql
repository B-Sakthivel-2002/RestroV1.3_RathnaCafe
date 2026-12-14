-- =====================================================================
-- AnifaBiriyani-MenuData.sql  -  Mohammed Anifa Biriyani menu master data
--
-- Run AFTER RestroDB.sql (or 01..03-branch setup scripts) on the same
-- PostgreSQL database (pgAdmin Query Tool / psql -f).
--
-- Safe to run again: every row is added only when it does not already
-- exist in the target branch. Nothing existing is modified or deleted.
--
-- Configuration:
--   - Target branch : v_branchid := 1 (outletid is read from branch)
--   - Default kitchen: 'Main Kitchen' (created if missing)
--   - Tax            : 5% GST inclusive item-wise (taxpercent = 5.00,
--                      taxinclusive = true on each item row)
-- =====================================================================

BEGIN;

DO $$
DECLARE
    v_branchid  integer := 1;   -- Change to your target branchid if not 1
    v_outletid  integer;
    v_kitchenid integer;
BEGIN
    SELECT outletid INTO v_outletid
    FROM branch
    WHERE branchid = v_branchid;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Branch % not found - run RestroDB.sql / branch setup first', v_branchid;
    END IF;

    -- Default kitchen ------------------------------------------------------
    INSERT INTO kitchen (kitchenname, printername, status, outletid, branchid)
    SELECT 'Main Kitchen', NULL, true, v_outletid, v_branchid
    WHERE NOT EXISTS (
        SELECT 1 FROM kitchen k
        WHERE k.branchid = v_branchid AND lower(k.kitchenname) = lower('Main Kitchen')
    );

    SELECT kitchenid INTO v_kitchenid
    FROM kitchen
    WHERE branchid = v_branchid AND lower(kitchenname) = lower('Main Kitchen')
    LIMIT 1;

    -- Categories (flag = true so they appear on order screens) -------------
    INSERT INTO categories (categoryname, branchid, flag, outletid, expressstall)
    SELECT v.name, v_branchid, true, v_outletid, false
    FROM (VALUES
        ('Biriyani'),
        ('Bucket Biriyani'),
        ('Indian Veg Rice'),
        ('Rice & Noodles'),
        ('Grill & Shawarma'),
        ('Tandoori & BBQ Items'),
        ('Tandoori Bread'),
        ('Sea Food Gravy'),
        ('Chicken Gravy'),
        ('Veg Gravy'),
        ('Egg Dishes'),
        ('Mutton Gravy'),
        ('Chicken Starter'),
        ('Anifa Special Starters'),
        ('Mutton Starter'),
        ('Non-Veg Soup'),
        ('Sea Food Starter'),
        ('Veg Starter'),
        ('Veg Soup'),
        ('Veg Parotta'),
        ('Non-Veg Parotta'),
        ('Dosa / Idiyappam'),
        ('Milkshake'),
        ('Fresh Juices'),
        ('Ice Cream'),
        ('Beverages'),
        ('Desserts')
    ) AS v(name)
    WHERE NOT EXISTS (
        SELECT 1 FROM categories c
        WHERE c.branchid = v_branchid AND lower(c.categoryname) = lower(v.name)
    );

    -- Menu items (Main Kitchen, 5% GST inclusive) --------------------------
    INSERT INTO item (
        categoryid, itemname, description, defaultprice, qty, code,
        outletid, branchid, active, kitchenid, taxpercent, taxinclusive
    )
    SELECT
        c.categoryid, v.itemname, NULL, v.price, 1, v.code,
        v_outletid, v_branchid, true, v_kitchenid, 5.00, true
    FROM (VALUES
        -- Biriyani (Page 4)
        ('Biriyani', 'Chicken Biriyani',                     290,  'BIR01'),
        ('Biriyani', 'Chicken Mughal Biriyani',              340,  'BIR02'),
        ('Biriyani', 'Mutton Biriyani',                      390,  'BIR03'),
        ('Biriyani', 'Mutton Mughal Biriyani',               430,  'BIR04'),
        ('Biriyani', 'Mutton Nalli Biriyani',                420,  'BIR05'),
        ('Biriyani', 'Prawn Biriyani',                       390,  'BIR06'),
        ('Biriyani', 'Chicken 65 Biriyani',                  390,  'BIR07'),
        ('Biriyani', 'Naatukozhi Biriyani',                  400,  'BIR08'),
        ('Biriyani', 'Egg Biriyani',                         250,  'BIR09'),
        ('Biriyani', 'Kushka',                               230,  'BIR10'),

        -- Bucket Biriyani (Page 4)
        ('Bucket Biriyani', 'Chicken Biriyani (4 To 5 Person)',  1600, 'BKB01'),
        ('Bucket Biriyani', 'Chicken Biriyani (9 To 10 Person)', 2800, 'BKB02'),
        ('Bucket Biriyani', 'Mutton Biriyani (4 To 5 Person)',   2100, 'BKB03'),
        ('Bucket Biriyani', 'Mutton Biriyani (9 To 10 Person)',  3800, 'BKB04'),

        -- Indian Veg Rice (Page 5)
        ('Indian Veg Rice', 'Veg Biriyani',                  260,  'IVR01'),
        ('Indian Veg Rice', 'Jeera Rice',                    260,  'IVR02'),
        ('Indian Veg Rice', 'Steam Rice',                    200,  'IVR03'),

        -- Rice & Noodles (Page 5)
        ('Rice & Noodles', 'Veg Fried Rice / Noodles',         250, 'RCN01'),
        ('Rice & Noodles', 'Mix Veg Fried Rice / Noodles',     290, 'RCN02'),
        ('Rice & Noodles', 'Mushroom Fried Rice / Noodles',    270, 'RCN03'),
        ('Rice & Noodles', 'Egg Fried Rice / Noodles',         270, 'RCN04'),
        ('Rice & Noodles', 'Paneer Fried Rice / Noodles',      290, 'RCN05'),
        ('Rice & Noodles', 'Chicken Fried Rice / Noodles',     290, 'RCN06'),
        ('Rice & Noodles', 'Mutton Fried Rice / Noodles',      360, 'RCN07'),
        ('Rice & Noodles', 'Prawn Fried Rice / Noodles',       360, 'RCN08'),
        ('Rice & Noodles', 'Mix Non Veg Fried Rice / Noodles', 390, 'RCN09'),
        ('Rice & Noodles', 'Schezwan (Add On Extra)',           40, 'RCN10'),

        -- Grill & Shawarma (Page 5)
        ('Grill & Shawarma', 'Grill Chicken Full',             650, 'GRS01'),
        ('Grill & Shawarma', 'Grill Chicken Half',             350, 'GRS02'),
        ('Grill & Shawarma', 'Chicken Shawarma Roll',          170, 'GRS03'),
        ('Grill & Shawarma', 'Chicken Shawarma Plate',         220, 'GRS04'),
        ('Grill & Shawarma', 'Kaboos',                          40, 'GRS05'),

        -- Tandoori & BBQ Items (Page 6)
        ('Tandoori & BBQ Items', 'Tandoori Chicken Full',      650, 'TDB01'),
        ('Tandoori & BBQ Items', 'Tandoori Chicken Half',      350, 'TDB02'),
        ('Tandoori & BBQ Items', 'Anifa Spl Bbq Full',         650, 'TDB03'),
        ('Tandoori & BBQ Items', 'Anifa Spl Bbq Half',         350, 'TDB04'),
        ('Tandoori & BBQ Items', 'Pepper Bbq Full',            650, 'TDB05'),
        ('Tandoori & BBQ Items', 'Pepper Bbq Half',            350, 'TDB06'),
        ('Tandoori & BBQ Items', 'Alfaham Bbq Full',           650, 'TDB07'),
        ('Tandoori & BBQ Items', 'Alfaham Bbq Half',           350, 'TDB08'),
        ('Tandoori & BBQ Items', 'Chicken Tikka',              350, 'TDB09'),
        ('Tandoori & BBQ Items', 'Malai Kebab (sweet)',        360, 'TDB10'),
        ('Tandoori & BBQ Items', 'Rashmi Kebab',               360, 'TDB11'),
        ('Tandoori & BBQ Items', 'Hariyali Kebab',             360, 'TDB12'),
        ('Tandoori & BBQ Items', 'Chicken Seek Kebab',         350, 'TDB13'),
        ('Tandoori & BBQ Items', 'Mutton Seek Kebab',          400, 'TDB14'),

        -- Tandoori Bread (Page 6)
        ('Tandoori Bread', 'Pulka',                             80, 'BRD01'),
        ('Tandoori Bread', 'Garlic Naan',                      100, 'BRD02'),
        ('Tandoori Bread', 'Tandoori Paratha',                 100, 'BRD03'),
        ('Tandoori Bread', 'Plain Roti',                        80, 'BRD04'),
        ('Tandoori Bread', 'Butter Roti',                      100, 'BRD05'),
        ('Tandoori Bread', 'Plain Naan',                        80, 'BRD06'),
        ('Tandoori Bread', 'Butter Naan',                      100, 'BRD07'),

        -- Sea Food Gravy (Page 6)
        ('Sea Food Gravy', 'Crab Masala',                      370, 'SFG01'),
        ('Sea Food Gravy', 'Crab Pepper Masala',               370, 'SFG02'),
        ('Sea Food Gravy', 'Prawn Masala',                     370, 'SFG03'),
        ('Sea Food Gravy', 'Prawn Chettinad',                  370, 'SFG04'),
        ('Sea Food Gravy', 'Prawn Pepper Masala',              370, 'SFG05'),

        -- Chicken Gravy (Page 7)
        ('Chicken Gravy', 'Anifa Chicken Gravy',               350, 'CKG01'),
        ('Chicken Gravy', 'Chicken Masala',                    350, 'CKG02'),
        ('Chicken Gravy', 'Chicken Pepper Masala',             370, 'CKG03'),
        ('Chicken Gravy', 'Chicken Rogan Josh',                370, 'CKG04'),
        ('Chicken Gravy', 'Kadai Chicken Masala',              370, 'CKG05'),
        ('Chicken Gravy', 'Chicken Chettinad',                 370, 'CKG06'),
        ('Chicken Gravy', 'Punjabi Chicken',                   370, 'CKG07'),
        ('Chicken Gravy', 'Hyderabadi Chicken',                370, 'CKG08'),
        ('Chicken Gravy', 'Chicken Tikka Masala',              370, 'CKG09'),
        ('Chicken Gravy', 'Butter Chicken Masala',             370, 'CKG10'),
        ('Chicken Gravy', 'Nattukozhi Pepper Masala',          370, 'CKG11'),

        -- Veg Gravy (Page 7)
        ('Veg Gravy', 'Dhal Fry',                              240, 'VGG01'),
        ('Veg Gravy', 'Dhal Dadka',                            240, 'VGG02'),
        ('Veg Gravy', 'Mix Veg Curry',                         280, 'VGG03'),
        ('Veg Gravy', 'Mushroom Masala',                       280, 'VGG04'),
        ('Veg Gravy', 'Paneer Butter Masala',                  280, 'VGG05'),
        ('Veg Gravy', 'Paneer Kadai Masala',                   300, 'VGG06'),
        ('Veg Gravy', 'Paneer Tikka Masala',                   300, 'VGG07'),
        ('Veg Gravy', 'Gobi Masala',                           270, 'VGG08'),

        -- Egg Dishes (Page 7)
        ('Egg Dishes', 'Egg Masala',                           250, 'EGG01'),
        ('Egg Dishes', 'Egg Podimas',                          150, 'EGG02'),
        ('Egg Dishes', 'Masala Omelet',                        140, 'EGG03'),
        ('Egg Dishes', 'Plain Omelet',                          90, 'EGG04'),
        ('Egg Dishes', 'Boiled Egg',                            30, 'EGG05'),

        -- Mutton Gravy (Page 7)
        ('Mutton Gravy', 'Mutton Pepper Masala',               390, 'MTG01'),
        ('Mutton Gravy', 'Mutton Hyderabadi',                  390, 'MTG02'),
        ('Mutton Gravy', 'Mutton Chettinad',                   390, 'MTG03'),
        ('Mutton Gravy', 'Mutton Rogan Josh',                  390, 'MTG04'),
        ('Mutton Gravy', 'Kadai Mutton',                       390, 'MTG05'),
        ('Mutton Gravy', 'Punjabi Mutton',                     390, 'MTG06'),
        ('Mutton Gravy', 'Mutton Masala',                      390, 'MTG07'),

        -- Chicken Starter (Page 8)
        ('Chicken Starter', 'Anifa Chicken 65',                280, 'CKS01'),
        ('Chicken Starter', 'Anifa Chicken 65 Boneless',       300, 'CKS02'),
        ('Chicken Starter', 'Chicken Lollipop',                300, 'CKS03'),
        ('Chicken Starter', 'Lollipop Manchurian',             350, 'CKS04'),
        ('Chicken Starter', 'Chicken Pepper Fry',              350, 'CKS05'),
        ('Chicken Starter', 'Chicken Manchurian',              350, 'CKS06'),
        ('Chicken Starter', 'Chicken Manchurian Semi Gravy',   360, 'CKS07'),
        ('Chicken Starter', 'Naatukozhi Pepper Fry',           360, 'CKS08'),
        ('Chicken Starter', 'Chilli Chicken Dry',              350, 'CKS09'),
        ('Chicken Starter', 'Chilli Chicken Semi Gravy',       360, 'CKS10'),
        ('Chicken Starter', 'Ginger Chicken Dry',              360, 'CKS11'),
        ('Chicken Starter', 'Ginger Chicken Semi Gravy',       360, 'CKS12'),
        ('Chicken Starter', 'Garlic Chicken',                  360, 'CKS13'),

        -- Anifa Special Starters (Page 8)
        ('Anifa Special Starters', 'Orange Chicken',           350, 'ANS01'),
        ('Anifa Special Starters', 'Lemon Chicken',            350, 'ANS02'),
        ('Anifa Special Starters', 'Corinder Chicken',         350, 'ANS03'),
        ('Anifa Special Starters', 'Dragan Chicken',           350, 'ANS04'),
        ('Anifa Special Starters', 'Anifa Chicken Roaster',    350, 'ANS05'),
        ('Anifa Special Starters', 'Honey Garlic Chicken',     360, 'ANS06'),
        ('Anifa Special Starters', 'Crispy Chicken',           350, 'ANS07'),
        ('Anifa Special Starters', 'Anifa Golden Chicken',     350, 'ANS08'),
        ('Anifa Special Starters', 'Crispy Prawn',             410, 'ANS09'),
        ('Anifa Special Starters', 'Dynamic Prawn',            410, 'ANS10'),
        ('Anifa Special Starters', 'Mutton Kola',               60, 'ANS11'),
        ('Anifa Special Starters', 'Chicken Kola',              50, 'ANS12'),

        -- Mutton Starter (Page 8)
        ('Mutton Starter', 'Mutton Pepper Fry',                390, 'MTS01'),
        ('Mutton Starter', 'Mutton Chukka',                    390, 'MTS02'),
        ('Mutton Starter', 'Mutton Nalli',                     410, 'MTS03'),
        ('Mutton Starter', 'Madurai Mutton Varuval',           390, 'MTS04'),

        -- Non-Veg Soup (Page 8)
        ('Non-Veg Soup', 'Kozhi Rasam',                        190, 'NVS01'),
        ('Non-Veg Soup', 'Nandu Rasam',                        190, 'NVS02'),
        ('Non-Veg Soup', 'Aatukal Soup',                       250, 'NVS03'),
        ('Non-Veg Soup', 'Chicken Clear Soup',                 190, 'NVS04'),
        ('Non-Veg Soup', 'Chicken Coriender Soup',             190, 'NVS05'),
        ('Non-Veg Soup', 'Sweet Corn Chicken Soup',            190, 'NVS06'),
        ('Non-Veg Soup', 'Hot & Sour Chicken Soup',            190, 'NVS07'),
        ('Non-Veg Soup', 'Mutton Pepper Soup',                 220, 'NVS08'),

        -- Sea Food Starter (Page 9)
        ('Sea Food Starter', 'Fish Finger',                    380, 'SFS01'),
        ('Sea Food Starter', 'Nethili Fry',                    320, 'SFS02'),
        ('Sea Food Starter', 'Prawn 65',                       390, 'SFS03'),
        ('Sea Food Starter', 'Chilli Prawn',                   390, 'SFS04'),
        ('Sea Food Starter', 'Prawn Pepper Fry',               390, 'SFS05'),
        ('Sea Food Starter', 'Prawn Varuval',                  390, 'SFS06'),
        ('Sea Food Starter', 'Crab Pepper Fry',                320, 'SFS07'),
        ('Sea Food Starter', 'Crab Lollipop',                  380, 'SFS08'),

        -- Veg Starter (Page 9)
        ('Veg Starter', 'Mushroom 65',                         290, 'VGS01'),
        ('Veg Starter', 'Paneer 65',                           290, 'VGS02'),
        ('Veg Starter', 'Paneer Manchurian Dry',               290, 'VGS03'),
        ('Veg Starter', 'Paneer Manchurian Semi Gravy',        290, 'VGS04'),
        ('Veg Starter', 'Gobi 65',                             260, 'VGS05'),
        ('Veg Starter', 'Gobi Manchurian Dry',                 260, 'VGS06'),
        ('Veg Starter', 'Gobi Manchurian Semi Gravy',          260, 'VGS07'),
        ('Veg Starter', 'Chilli Mushroom Dry',                 290, 'VGS08'),
        ('Veg Starter', 'Chilli Mushroom Semi Gravy',          290, 'VGS09'),
        ('Veg Starter', 'Paneer Tikka',                        320, 'VGS10'),
        ('Veg Starter', 'Mushroom Manchurian Semi Gravy',      290, 'VGS11'),
        ('Veg Starter', 'Mushroom Manchurian Dry',             260, 'VGS12'),

        -- Veg Soup (Page 9)
        ('Veg Soup', 'Veg Clear Soup',                         170, 'VSP01'),
        ('Veg Soup', 'Sweet Corn Veg Soup',                    170, 'VSP02'),
        ('Veg Soup', 'Hot & Sour Veg Soup',                    170, 'VSP03'),
        ('Veg Soup', 'Mancho Veg Soup',                        170, 'VSP04'),

        -- Veg Parotta (Page 10)
        ('Veg Parotta', 'Kerala Parotta (1 Set)',               90, 'VPR01'),
        ('Veg Parotta', 'Wheat Parotta (1 Set)',               100, 'VPR02'),
        ('Veg Parotta', 'Veg Kothu Parotta',                   190, 'VPR03'),
        ('Veg Parotta', 'Chappathi (1 Set)',                    90, 'VPR04'),
        ('Veg Parotta', 'Chilli Parotta',                      200, 'VPR05'),

        -- Non-Veg Parotta (Page 10)
        ('Non-Veg Parotta', 'Egg Kothu Parotta',               210, 'NVP01'),
        ('Non-Veg Parotta', 'Chicken Kothu Parotta',           260, 'NVP02'),
        ('Non-Veg Parotta', 'Mutton Kothu Parotta',            350, 'NVP03'),
        ('Non-Veg Parotta', 'Ceylon Egg Parotta',              200, 'NVP04'),
        ('Non-Veg Parotta', 'Ceylon Chicken Parotta',          250, 'NVP05'),
        ('Non-Veg Parotta', 'Ceylon Mutton Parotta',           320, 'NVP06'),

        -- Dosa / Idiyappam (Page 10)
        ('Dosa / Idiyappam', 'Chicken Kari Dosa',              230, 'DOS01'),
        ('Dosa / Idiyappam', 'Mutton Kari Dosa',               285, 'DOS02'),
        ('Dosa / Idiyappam', 'Kal Dosa',                        50, 'DOS03'),
        ('Dosa / Idiyappam', 'Idiyappam (3 Pcs)',               80, 'DOS04'),

        -- Milkshake (Page 11)
        ('Milkshake', 'Pista',                                 190, 'MLK01'),
        ('Milkshake', 'Butterscotch',                          190, 'MLK02'),
        ('Milkshake', 'Mango',                                 180, 'MLK03'),
        ('Milkshake', 'Strawberry',                            180, 'MLK04'),
        ('Milkshake', 'Vanilla',                               180, 'MLK05'),
        ('Milkshake', 'Chocolate',                             190, 'MLK06'),
        ('Milkshake', 'Black Current',                         190, 'MLK07'),

        -- Fresh Juices (Page 11)
        ('Fresh Juices', 'Lassi',                              120, 'JUC01'),
        ('Fresh Juices', 'Lemon Juice',                        100, 'JUC02'),
        ('Fresh Juices', 'Lemon Soda',                         100, 'JUC03'),
        ('Fresh Juices', 'Mosamb (sweet Lime)',                150, 'JUC04'),
        ('Fresh Juices', 'Watermelon',                         140, 'JUC05'),
        ('Fresh Juices', 'Musk Melon',                         140, 'JUC06'),
        ('Fresh Juices', 'Apple',                              160, 'JUC07'),
        ('Fresh Juices', 'Pineapple',                          130, 'JUC08'),
        ('Fresh Juices', 'Pomegranate',                        180, 'JUC09'),
        ('Fresh Juices', 'Anifa Spl Mojito',                   160, 'JUC10'),
        ('Fresh Juices', 'Orange Mocktail',                    160, 'JUC11'),
        ('Fresh Juices', 'Mojito Mint',                        160, 'JUC12'),
        ('Fresh Juices', 'Mojito Green Apple',                 160, 'JUC13'),
        ('Fresh Juices', 'Mojito Strawberry',                  160, 'JUC14'),
        ('Fresh Juices', 'Mojito Blue Mint',                   160, 'JUC15'),

        -- Ice Cream (Page 11)
        ('Ice Cream', 'Strawberry',                            160, 'ICE01'),
        ('Ice Cream', 'Vanilla / Mango',                       160, 'ICE02'),
        ('Ice Cream', 'Butterscotch',                          180, 'ICE03'),
        ('Ice Cream', 'Chocolate / Pista',                     180, 'ICE04'),
        ('Ice Cream', 'Black Current',                         180, 'ICE05'),

        -- Beverages (Page 11)
        ('Beverages', 'Mineral Water Bottle',                   20, 'BEV01'),

        -- Desserts (Page 11)
        ('Desserts', 'Anifa Spl Falooda',                      230, 'DES01'),
        ('Desserts', 'Fruit Salad With Ice Cream',             200, 'DES02'),
        ('Desserts', 'Bread Halwa (100 Gm)',                    50, 'DES03'),
        ('Desserts', 'Bread Halwa With Ice Cream',             210, 'DES04')
    ) AS v(category, itemname, price, code)
    JOIN categories c
      ON c.branchid = v_branchid
     AND lower(c.categoryname) = lower(v.category)
    WHERE NOT EXISTS (
        SELECT 1 FROM item i
        WHERE i.branchid = v_branchid
          AND ((i.categoryid = c.categoryid AND lower(i.itemname) = lower(v.itemname))
               OR i.code = v.code)
    );
END $$;

COMMIT;

-- Quick check after running:
--   SELECT c.categoryname, count(i.itemid) AS item_count
--   FROM categories c
--   LEFT JOIN item i ON i.categoryid = c.categoryid
--   WHERE c.branchid = 1
--   GROUP BY c.categoryname
--   ORDER BY c.categoryname;

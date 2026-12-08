-- =====================================================================
-- RathnaCafe-DemoSetup.sql  -  small, complete demo data for a customer demo
--
-- Fewer than 10 rows on every master screen, and orders / bills for
-- YESTERDAY and TODAY (counted from the day the script is run).
--
-- HOW TO USE
--   1. Create a NEW, empty database and run RestroDB.sql on it.
--   2. Run this file on the same database (pgAdmin Query Tool / psql -f).
--      Run it on the morning of the demo, so "today" is the demo day.
--      (To prepare it the evening before, set v_today below to the demo date.)
--   3. Start the API and log in. Every demo user's password is  Demo@123
--      Manager PIN (complimentary bill, item cancel, payment change): 1234
--
--        superadmin   SuperAdmin  (existing password; PIN 1234 is set if it has none)
--        admin1       Admin       PIN 1234
--        manager1     Manager     PIN 1234
--        cashier1     Cashier
--        captain1     Captain     tables T1 - T4 (Ground Floor)
--        captain2     Captain     tables T5 - T7 (First Floor)
--        chef1        Chef
--
-- WHAT IT ADDS (branch 1 "Rathna Cafe Chennai")
--   Masters : 3 kitchens, 4 categories, 9 menu items (GST 5%, one item tax-exclusive),
--             4 meal types, 2 taxes, 4 discounts, 2 extra charges, 2 floors,
--             7 tables (+ seats), 8 customers, 6 users, 4 waiters, captain-table map.
--   Yesterday (day closed)   : 9 bills - 4 dine-in, 3 takeaway, 2 home delivery,
--                              incl. 1 complimentary bill, 1 cancelled bill,
--                              1 cancelled item, 1 automatic discount; 2 waitlist
--                              tokens; expenses and counted cash.
--   Today (day left OPEN)    : 8 settled bills + 1 running dine-in table (T2) to
--                              bill live in the demo; custom discount, automatic
--                              discount, payment-mode change; 4 waitlist tokens
--                              (2 still waiting); expenses.
--
-- Amounts are worked out exactly like the API's BillCalculator (item-wise tax,
-- automatic discounts, then extra charges). Order / bill / party / token numbers
-- go through doc_sequence, so live orders continue with the next number.
--
-- Safe to run again: masters are added only when the name is not there yet,
-- and a day that already has orders is skipped. Nothing is deleted.
--
-- Demo phone numbers are 90000001xx (not real numbers), so no WhatsApp message
-- reaches a real person if WhatsApp is switched on.
-- =====================================================================

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM branch WHERE branchid = 1) THEN
        RAISE EXCEPTION 'Branch 1 not found - run RestroDB.sql first';
    END IF;
END $$;

-- Branch details printed on bills (only filled when empty) ---------------
UPDATE branch SET
    addressline1 = COALESCE(addressline1, '255, Triplicane High Road'),
    addressline2 = COALESCE(addressline2, 'Triplicane, Chennai - 600005'),
    city         = COALESCE(city, 'Chennai'),
    country      = COALESCE(country, 'India')
WHERE branchid = 1;

-- Kitchens (3) - printers left empty: KOTs print on the default printer ----
INSERT INTO kitchen (kitchenname, printername, status, outletid, branchid)
SELECT v.name, NULL, true, 1, 1
FROM (VALUES ('Tiffin Counter'), ('Main Kitchen'), ('Beverage Counter')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM kitchen k WHERE k.branchid = 1 AND lower(k.kitchenname) = lower(v.name));

-- Categories (4) - flag = Status On ----------------------------------------
INSERT INTO categories (categoryname, branchid, flag, outletid, expressstall)
SELECT v.name, 1, true, 1, false
FROM (VALUES ('Tiffin'), ('Dosa Varieties'), ('Meals & Rice'), ('Beverages')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.branchid = 1 AND lower(c.categoryname) = lower(v.name));

-- Menu items (9) - item-wise GST 5%; Veg Biryani is tax-exclusive (GST added on top) --
INSERT INTO item (categoryid, itemname, description, defaultprice, qty, code, outletid, branchid, active, kitchenid, taxpercent, taxinclusive)
SELECT c.categoryid, v.itemname, v.descr, v.price, 1, v.code, 1, 1, true, k.kitchenid, 5, v.incl
FROM (VALUES
    -- category,        item,                  description,                                   price, code,  kitchen,           tax incl.
    ('Tiffin',         'Sambar Idli (2 Nos)', 'Soft idlis soaked in our signature sambar',     60, 'T01', 'Tiffin Counter',   true),
    ('Tiffin',         'Ghee Pongal',         'Rice and moong dal with ghee and pepper',       80, 'T02', 'Tiffin Counter',   true),
    ('Tiffin',         'Medu Vada (1 No)',    'Crispy urad dal vada with chutney',             35, 'T03', 'Tiffin Counter',   true),
    ('Dosa Varieties', 'Masala Dosa',         'Crispy dosa with potato masala',                90, 'D01', 'Tiffin Counter',   true),
    ('Dosa Varieties', 'Ghee Roast',          'Thin dosa roasted in pure ghee',               110, 'D02', 'Tiffin Counter',   true),
    ('Meals & Rice',   'South Indian Meals',  'Rice, sambar, rasam, kootu, poriyal, curd, payasam', 160, 'M01', 'Main Kitchen', true),
    ('Meals & Rice',   'Veg Biryani',         'Vegetable biryani with raitha (GST extra)',    150, 'M02', 'Main Kitchen',     false),
    ('Beverages',      'Filter Coffee',       'Traditional degree coffee',                     40, 'B01', 'Beverage Counter', true),
    ('Beverages',      'Rose Milk',           'Chilled rose milk',                             60, 'B02', 'Beverage Counter', true)
) AS v(category, itemname, descr, price, code, kitchen, incl)
JOIN categories c ON c.branchid = 1 AND lower(c.categoryname) = lower(v.category)
JOIN kitchen    k ON k.branchid = 1 AND lower(k.kitchenname)  = lower(v.kitchen)
WHERE NOT EXISTS (SELECT 1 FROM item i WHERE i.branchid = 1 AND (lower(i.itemname) = lower(v.itemname) OR i.code = v.code));

-- Meal types (4) -------------------------------------------------------------
INSERT INTO mealtype (mealtypename, outletid, branchid)
SELECT v.name, 1, 1
FROM (VALUES ('Breakfast'), ('Lunch'), ('Evening Snacks'), ('Dinner')) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM mealtype m WHERE m.branchid = 1 AND lower(m.mealtypename) = lower(v.name));

-- Taxes (2) - shown on the Tax screen; the bill tax comes from each item's tax % --
INSERT INTO tax (taxname, taxrate, taxfrom, taxto, taxtype, taxrangestatus, outletid, branchid)
SELECT v.name, v.rate, 0, 0, 'percentage', false, 1, 1
FROM (VALUES ('CGST 2.5%', 2.5), ('SGST 2.5%', 2.5)) AS v(name, rate)
WHERE NOT EXISTS (SELECT 1 FROM tax t WHERE t.branchid = 1 AND lower(t.taxname) = lower(v.name));

-- Discounts (4). Every ACTIVE discount in range is applied to a bill automatically,
-- so only the ranged one is active; "Festival Offer" is there to switch on in the demo.
-- "customize" (exact name) lets the cashier type an amount.
INSERT INTO discount (discountname, discountrate, discounttype, discountfrom, discountto, discountrangestatus, outletid, branchid, active)
SELECT v.name, v.rate, v.dtype, v.dfrom, v.dto, v.ranged, 1, 1, v.active
FROM (VALUES
    ('customize',               0, 'flat',          0,      0, false, true),
    ('Rs.50 off above Rs.1000', 50, 'flat',       1000, 100000, true,  true),
    ('Festival Offer 10%',      10, 'percentage',    0,      0, false, false),
    ('Party Order 5%',           5, 'percentage', 3000, 100000, true,  true)
) AS v(name, rate, dtype, dfrom, dto, ranged, active)
WHERE NOT EXISTS (SELECT 1 FROM discount d WHERE d.branchid = 1 AND d.discountname = v.name);

-- Extra charges (2), per order type (2 = Takeaway, 3 = Home delivery) -------
INSERT INTO extracharge (extrachargename, extrachargerate, extrachargefrom, extrachargeto, extrachargetype, extrachargestatus, outletid, branchid, ordertypeid)
SELECT v.name, v.rate, v.cfrom, v.cto, 'flat', v.ranged, 1, 1, v.otype
FROM (VALUES
    ('Packing Charge',  10, 0,   0, false, 2),
    ('Delivery Charge', 30, 0, 499, true,  3)   -- free delivery from Rs.500
) AS v(name, rate, cfrom, cto, ranged, otype)
WHERE NOT EXISTS (SELECT 1 FROM extracharge e WHERE e.branchid = 1 AND lower(e.extrachargename) = lower(v.name));

-- Floors (2) and tables (7) ----------------------------------------------------
INSERT INTO floor (branchid, floorname, capacity, description, status, outletid)
SELECT 1, v.name, v.cap, v.descr, true, 1
FROM (VALUES ('Ground Floor', 16, 'Non-AC dining hall'),
             ('First Floor',  16, 'AC family hall')) AS v(name, cap, descr)
WHERE NOT EXISTS (SELECT 1 FROM floor f WHERE f.branchid = 1 AND lower(f.floorname) = lower(v.name));

INSERT INTO "Table" (floorid, tablename, description, status, outletid, branchid, capacity, tablestate)
SELECT f.floorid, v.tname, v.descr, true, 1, 1, v.cap, 'Available'
FROM (VALUES
    ('Ground Floor', 'T1', 'Window side', 2),
    ('Ground Floor', 'T2', 'Window side', 4),
    ('Ground Floor', 'T3', NULL,          4),
    ('Ground Floor', 'T4', 'Family',      6),
    ('First Floor',  'T5', 'AC',          4),
    ('First Floor',  'T6', 'AC',          6),
    ('First Floor',  'T7', 'AC family',   6)
) AS v(floor, tname, descr, cap)
JOIN floor f ON f.branchid = 1 AND lower(f.floorname) = lower(v.floor)
WHERE NOT EXISTS (SELECT 1 FROM "Table" t WHERE t.branchid = 1 AND lower(t.tablename) = lower(v.tname));

-- Seats of the tables (T1 -> 1A, 1B ...), the same rule as RestroDB.sql.
INSERT INTO seat (tableid, seatname, seatno, active, outletid, branchid)
SELECT t.tableid,
       left(regexp_replace(coalesce(nullif(trim(t.tablename), ''), t.tableid::text), '^(table|t)[[:space:]_-]*(?=[0-9])', '', 'i'), 24)
         || CASE WHEN n <= 26 THEN chr(64 + n) ELSE chr(64 + (n - 1) / 26) || chr(65 + (n - 1) % 26) END,
       n, true, t.outletid, t.branchid
FROM "Table" t
CROSS JOIN LATERAL generate_series(1, greatest(t.capacity, 1)) AS n
WHERE t.branchid = 1
  AND NOT EXISTS (SELECT 1 FROM seat s WHERE s.tableid = t.tableid);

-- Customers (8) - demo numbers 90000001xx -------------------------------------
INSERT INTO customers (name, contactnumber, email, address, outletid, branchid)
SELECT v.name, v.phone, v.email, v.addr, 1, 1
FROM (VALUES
    ('Arun Kumar',     '9000000101', 'arun.kumar@example.com', '12, Pycrofts Road, Triplicane, Chennai - 600005'),
    ('Priya Raman',    '9000000102', 'priya.r@example.com',    '8, Bharathi Salai, Royapettah, Chennai - 600014'),
    ('Venkatesh S',    '9000000103', NULL,                     '45, Big Street, Triplicane, Chennai - 600005'),
    ('Lakshmi Narayan','9000000104', NULL,                     '3, Dr Besant Road, Ice House, Chennai - 600005'),
    ('Suresh Babu',    '9000000105', 'suresh.b@example.com',   '21, TTK Road, Alwarpet, Chennai - 600018'),
    ('Meena Krishnan', '9000000106', NULL,                     '7, Luz Church Road, Mylapore, Chennai - 600004'),
    ('Karthik Rajan',  '9000000107', NULL,                     '19, Peters Road, Gopalapuram, Chennai - 600086'),
    ('Divya Srinivas', '9000000108', 'divya.s@example.com',    '5, Kutchery Road, Mylapore, Chennai - 600004')
) AS v(name, phone, email, addr)
WHERE NOT EXISTS (SELECT 1 FROM customers c WHERE c.branchid = 1 AND c.contactnumber = v.phone);

-- Users (6) - password Demo@123, manager PIN 1234 (one-way hashes, as the API stores them) --
INSERT INTO "user" (username, password, status, branchid, outletid, managerpin)
SELECT v.uname,
       '$pbkdf2$AQAAAAIAAYagAAAAEDIFFdazxCyCKVECBOUXxISWp97cRjAZ92NDRkw75zLq3Aj0W0paqZqP/TqgNmZBKQ==',
       true, 1, 1,
       CASE WHEN v.pin THEN '$pbkdf2$AQAAAAIAAYagAAAAEFggy5wEIy2Wz45nAGcDqqcWB+szWtVMvNgY9VvoUO5CMuFhWZWbJxWNo0AEsFYRoQ==' END
FROM (VALUES ('admin1', true), ('manager1', true), ('cashier1', false),
             ('captain1', false), ('captain2', false), ('chef1', false)) AS v(uname, pin)
WHERE NOT EXISTS (SELECT 1 FROM "user" u WHERE lower(u.username) = lower(v.uname));

INSERT INTO userroles (userid, roleid, outletid, branchid)
SELECT u.userid, r.roleid, 1, 1
FROM (VALUES ('admin1', 'Admin'), ('manager1', 'Manager'), ('cashier1', 'Cashier'),
             ('captain1', 'Captain'), ('captain2', 'Captain'), ('chef1', 'Chef')) AS v(uname, rname)
JOIN "user" u ON lower(u.username) = lower(v.uname)
JOIN role   r ON r.rolename = v.rname
WHERE NOT EXISTS (SELECT 1 FROM userroles x WHERE x.userid = u.userid AND x.roleid = r.roleid);

-- The owner can approve with PIN 1234 too (only when no PIN is set yet).
UPDATE "user"
SET managerpin = '$pbkdf2$AQAAAAIAAYagAAAAEFggy5wEIy2Wz45nAGcDqqcWB+szWtVMvNgY9VvoUO5CMuFhWZWbJxWNo0AEsFYRoQ=='
WHERE lower(username) = 'superadmin' AND managerpin IS NULL;

-- Waiters (4), linked to their logins ---------------------------------------
INSERT INTO waiter (waitername, shift, contactnumber, datejoined, status, outletid, branchid, userid)
SELECT v.name, v.shift, v.phone, v.joined::date, true, 1, 1, u.userid
FROM (VALUES
    ('Ravi Shankar',   'Morning', '9000000201', '2024-06-10', 'captain1'),
    ('Murugan P',      'Evening', '9000000202', '2024-09-02', 'captain2'),
    ('Selvi M',        'Morning', '9000000203', '2025-01-20', NULL),
    ('Ganesh K',       'Evening', '9000000204', '2025-07-15', NULL)
) AS v(name, shift, phone, joined, uname)
LEFT JOIN "user" u ON lower(u.username) = lower(v.uname)
WHERE NOT EXISTS (SELECT 1 FROM waiter w WHERE w.branchid = 1 AND lower(w.waitername) = lower(v.name));

-- Captain of each table: captain1 = T1-T4, captain2 = T5-T7 --------------------
INSERT INTO captain_table (userid, tableid, shift, fromtime, assignedby, outletid, branchid)
SELECT u.userid, t.tableid, 'General', now()::timestamp - interval '30 days',
       (SELECT min(userid) FROM "user" WHERE lower(username) = 'superadmin'), 1, 1
FROM (VALUES ('T1', 'captain1'), ('T2', 'captain1'), ('T3', 'captain1'), ('T4', 'captain1'),
             ('T5', 'captain2'), ('T6', 'captain2'), ('T7', 'captain2')) AS v(tname, uname)
JOIN "Table" t ON t.branchid = 1 AND lower(t.tablename) = lower(v.tname)
JOIN "user"  u ON lower(u.username) = lower(v.uname)
WHERE NOT EXISTS (SELECT 1 FROM captain_table c WHERE c.tableid = t.tableid AND c.totime IS NULL);

COMMIT;


-- =====================================================================
-- ORDERS AND BILLS: yesterday (closed day) and today (open day)
-- =====================================================================
DO $$
DECLARE
    v_branch   integer := 1;
    -- The demo day. Leave as current_date and run the script on the demo morning,
    -- or put the demo date here, e.g.  date '2026-12-05'.
    v_today    date := current_date;

    v_now      timestamp;      -- "now" on the demo day; today's orders happen before it
    v_open     timestamp;      -- today's day opening time
    v_outlet   integer;
    v_code     text;
    v_admin    integer;
    v_manager  integer;
    v_cashier  integer;
    v_cap1     integer;
    v_cap2     integer;
    v_customid integer;
    v_reason   integer;
    v_day      date;
    v_d        integer;
    r          record;
    x          record;
    v_time     timestamp;
    v_billtime timestamp;
    v_kotat    timestamp;
    v_captain  integer;
    v_table    integer;
    v_seq      integer;
    v_orderid  integer;
    v_billid   integer;
    v_partyid  integer;
    v_tokenid  integer;
    v_line     text;
    v_itemid   integer;
    v_price    numeric;
    v_qty      integer;
    v_rate     numeric;
    v_incl     boolean;
    v_amount   numeric;
    v_total    numeric;
    v_lineid   integer;
    c_id       integer;
    c_name     text;
    c_phone    text;
    c_addr     text;
    b_net      numeric;
    b_tax      numeric;
    b_bill     numeric;
    b_local    numeric;
    b_disc     numeric;
    b_custom   numeric;
    b_extra    numeric;
    b_amt      numeric;
    v_discid   integer;
    v_mode     text;
    v_expected numeric;
    v_orders   integer := 0;
    colours    text[] := ARRAY['#2563eb', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d', '#ea580c'];
BEGIN
    SELECT outletid, upper(coalesce(nullif(trim(code), ''), 'B' || branchid))
      INTO v_outlet, v_code FROM branch WHERE branchid = v_branch;
    IF NOT EXISTS (SELECT 1 FROM item WHERE branchid = v_branch AND code = 'M01') THEN
        RAISE EXCEPTION 'Demo menu not found - the master data part of this script did not run';
    END IF;

    SELECT userid INTO v_admin   FROM "user" WHERE lower(username) = 'admin1';
    SELECT userid INTO v_manager FROM "user" WHERE lower(username) = 'manager1';
    SELECT userid INTO v_cashier FROM "user" WHERE lower(username) = 'cashier1';
    SELECT userid INTO v_cap1    FROM "user" WHERE lower(username) = 'captain1';
    SELECT userid INTO v_cap2    FROM "user" WHERE lower(username) = 'captain2';
    SELECT discountid INTO v_customid FROM discount WHERE branchid = v_branch AND discountname = 'customize';
    SELECT cancelreasonid INTO v_reason FROM cancel_reason WHERE branchid = v_branch ORDER BY sortorder, cancelreasonid LIMIT 1;

    -- Today's orders are spread between 07:00 and "now", so nothing is in the future.
    v_open := v_today + time '07:00';
    v_now  := CASE WHEN v_today = current_date THEN localtimestamp(0) ELSE v_today + time '13:30' END;
    v_now  := greatest(v_now, v_today + time '07:45');

    FOR v_d IN -1..0 LOOP
        v_day := v_today + v_d;

        IF EXISTS (SELECT 1 FROM "Order" WHERE branchid = v_branch AND businessdate::date = v_day) THEN
            RAISE NOTICE '% already has orders - skipped', v_day;
            CONTINUE;
        END IF;

        -- Work period: yesterday closed, today open (so live orders can be taken in the demo).
        IF v_d = -1 THEN
            IF NOT EXISTS (SELECT 1 FROM workperiods WHERE branchid = v_branch AND date = v_day) THEN
                INSERT INTO workperiods (date, openedat, closedat, status, openedby, closedby, branchid, outletid)
                VALUES (v_day, v_day + time '07:00', v_day + time '23:15', 'closed', v_cashier, v_cashier, v_branch, v_outlet);
            END IF;
        ELSIF NOT EXISTS (SELECT 1 FROM workperiods WHERE branchid = v_branch AND date = v_day) THEN
            IF EXISTS (SELECT 1 FROM workperiods WHERE branchid = v_branch AND status = 'open') THEN
                RAISE NOTICE 'Another day is still open - close it on Open / Close Day, then open today';
            ELSE
                INSERT INTO workperiods (date, openedat, status, openedby, branchid, outletid)
                VALUES (v_day, v_open, 'open', v_cashier, v_branch, v_outlet);
            END IF;
        END IF;

        -- Waitlist tokens, in time order (T-001 ...). f = time (yesterday) or share of the day so far (today).
        FOR r IN
            SELECT * FROM (VALUES
                (-1, '19:05', 'Venkatesh S',     '9000000103', 4, 'Seated',    'T5', NULL),
                (-1, '20:10', 'Rahul Menon',     '9000000109', 3, 'NoShow',    NULL, 'Did not come back'),
                ( 0, '0.40',  'Karthik Rajan',   '9000000107', 5, 'Seated',    'T7', NULL),
                ( 0, '0.62',  'Anitha Joseph',   '9000000110', 2, 'Cancelled', NULL, 'Could not wait'),
                ( 0, '0.90',  'Meena Krishnan',  '9000000106', 4, 'Waiting',   NULL, 'Prefers AC hall'),
                ( 0, '0.97',  'Ramesh Iyer',     '9000000111', 2, 'Waiting',   NULL, NULL)
            ) AS t(d, f, cname, mobile, guests, status, tname, notes)
            WHERE t.d = v_d
            ORDER BY t.f
        LOOP
            v_time := CASE WHEN v_d = -1 THEN v_day + r.f::time ELSE v_open + (v_now - v_open) * r.f::float8 END;
            INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue) VALUES (v_branch, 'TOKEN', v_day, 1)
            ON CONFLICT (branchid, doctype, bizdate) DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
            RETURNING lastvalue INTO v_seq;
            INSERT INTO waitlist_token (tokencode, bizdate, customername, mobile, guests, notes, status, tableid, assignmode,
                                        createdat, calledat, seatedat, closedat, createdby, updatedby, outletid, branchid)
            VALUES (format('T-%s', lpad(v_seq::text, 3, '0')), v_day, r.cname, r.mobile, r.guests, r.notes, r.status,
                    (SELECT tableid FROM "Table" WHERE branchid = v_branch AND tablename = r.tname),
                    CASE WHEN r.status = 'Seated' THEN 'Manual' END,
                    v_time,
                    CASE WHEN r.status IN ('Seated', 'NoShow') THEN v_time + interval '15 minutes' END,
                    CASE WHEN r.status = 'Seated' THEN v_time + interval '20 minutes' END,
                    CASE WHEN r.status IN ('Cancelled', 'NoShow') THEN v_time + interval '30 minutes' END,
                    v_cashier, v_cashier, v_outlet, v_branch);
        END LOOP;

        -- Orders, in time order.
        --   d: -1 yesterday / 0 today;  f: time (yesterday) or share of the day so far (today)
        --   typ: 1 dine-in, 2 takeaway, 3 home delivery;  basket: item code:qty
        --   flag: cancelline (one item cancelled), comp (complimentary), cancelbill (bill cancelled),
        --         custom20 (typed discount Rs.20), paychange (cash -> UPI after settling), running (not billed yet)
        FOR r IN
            SELECT * FROM (VALUES
                -- yesterday: 9 bills
                (-1, '08:20', 1, 'T2', 3, 'captain1', NULL,         'T01:2,T03:2,B01:3',        'cash',          'cancelline'),
                (-1, '09:15', 2, NULL, 0, 'captain1', '9000000104', 'T01:2,T02:1',              'upi',           ''),
                (-1, '12:40', 2, NULL, 0, 'captain2', NULL,         'M01:2,B02:1',              'cash',          'cancelbill'),
                (-1, '13:05', 1, 'T4', 6, 'captain1', '9000000102', 'M01:4,D02:2,B01:4,B02:2',  'card',          ''),
                (-1, '13:30', 3, NULL, 0, 'captain2', '9000000106', 'M01:3,M02:2,B02:2',        'upi',           ''),
                (-1, '18:10', 2, NULL, 0, 'captain1', '9000000105', 'D02:1,D01:1,B01:2',        'cash',          ''),
                (-1, '19:30', 1, 'T5', 4, 'captain2', '9000000103', 'D01:2,M02:2,B02:2',        'upi',           ''),
                (-1, '20:15', 3, NULL, 0, 'captain1', '9000000107', 'D01:2,B01:2',              'cash',          ''),
                (-1, '20:45', 1, 'T6', 2, 'captain2', '9000000101', 'T02:1,D01:1,B01:2',        'complementary', 'comp'),
                -- today: 8 bills + 1 running table
                ( 0, '0.05',  1, 'T1', 2, 'captain1', '9000000101', 'T01:1,T03:2,B01:2',        'upi',           ''),
                ( 0, '0.12',  2, NULL, 0, 'captain1', '9000000103', 'T02:2,T03:2',              'cash',          ''),
                ( 0, '0.30',  1, 'T3', 4, 'captain1', NULL,         'M01:3,M02:1,B02:2',        'card',          'custom20'),
                ( 0, '0.38',  3, NULL, 0, 'captain2', '9000000102', 'M01:4,B02:2',              'upi',           ''),
                ( 0, '0.48',  1, 'T7', 5, 'captain2', '9000000107', 'M01:5,D02:1,B01:4,B02:1',  'upi',           'paychange'),
                ( 0, '0.58',  2, NULL, 0, 'captain2', NULL,         'M01:2,B01:2',              'upi',           ''),
                ( 0, '0.70',  3, NULL, 0, 'captain1', '9000000104', 'M02:3,B01:2',              'cash',          ''),
                ( 0, '0.82',  2, NULL, 0, 'captain1', '9000000105', 'D02:2,B02:2',              'card',          ''),
                ( 0, '0.93',  1, 'T2', 3, 'captain1', NULL,         'D01:2,T02:1,B01:3',        NULL,            'running')
            ) AS o(d, f, typ, tname, people, cap, phone, basket, mode, flag)
            WHERE o.d = v_d
            ORDER BY o.f
        LOOP
            v_time := CASE WHEN v_d = -1 THEN v_day + r.f::time ELSE v_open + (v_now - v_open) * r.f::float8 END;
            -- Bill some minutes after the order (today: never after "now").
            v_billtime := v_time + make_interval(mins => CASE r.typ WHEN 1 THEN 40 WHEN 2 THEN 15 ELSE 45 END);
            IF v_d = 0 THEN
                v_billtime := least(v_billtime, v_time + (v_now - v_time) * 0.7);
            END IF;
            v_kotat   := v_time + (v_billtime - v_time) * 0.5;
            v_captain := CASE r.cap WHEN 'captain2' THEN coalesce(v_cap2, v_cashier) ELSE coalesce(v_cap1, v_cashier) END;
            v_mode    := r.mode;

            v_table := NULL;
            IF r.tname IS NOT NULL THEN
                SELECT tableid INTO v_table FROM "Table" WHERE branchid = v_branch AND tablename = r.tname;
            END IF;

            -- The running table needs its seats free.
            IF r.flag = 'running' AND EXISTS (SELECT 1 FROM party_seat ps JOIN seat s ON s.seatid = ps.seatid
                                               WHERE s.tableid = v_table AND ps.totime IS NULL) THEN
                RAISE NOTICE 'Table % is in use - running demo order skipped', r.tname;
                CONTINUE;
            END IF;

            c_id := NULL; c_name := NULL; c_phone := NULL; c_addr := NULL;
            IF r.phone IS NOT NULL THEN
                SELECT customerid, name, contactnumber, address INTO c_id, c_name, c_phone, c_addr
                FROM customers WHERE branchid = v_branch AND contactnumber = r.phone
                ORDER BY customerid LIMIT 1;
            END IF;

            -- Dine-in: a party on the table's seats (P1, P2 ... per day).
            v_partyid := NULL;
            IF r.typ = 1 THEN
                INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue) VALUES (v_branch, 'PARTY', v_day, 1)
                ON CONFLICT (branchid, doctype, bizdate) DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
                RETURNING lastvalue INTO v_seq;

                SELECT tokenid INTO v_tokenid FROM waitlist_token
                WHERE branchid = v_branch AND bizdate = v_day AND status = 'Seated' AND tableid = v_table LIMIT 1;

                INSERT INTO party (partycode, bizdate, captainid, people, colour, status, customerid, customername, phone,
                                   openedat, closedat, createdby, outletid, branchid, tokenid)
                VALUES ('P' || v_seq, v_day, v_captain, r.people, colours[1 + (v_seq - 1) % 8],
                        CASE WHEN r.flag = 'running' THEN 'open' ELSE 'closed' END,
                        c_id, c_name, c_phone,
                        v_time - interval '3 minutes', CASE WHEN r.flag = 'running' THEN NULL ELSE v_billtime END,
                        v_captain, v_outlet, v_branch, v_tokenid)
                RETURNING partyid INTO v_partyid;

                INSERT INTO party_seat (partyid, seatid, fromtime, totime, outletid, branchid)
                SELECT v_partyid, s.seatid, v_time - interval '3 minutes',
                       CASE WHEN r.flag = 'running' THEN NULL ELSE v_billtime END, v_outlet, v_branch
                FROM seat s WHERE s.tableid = v_table AND s.active ORDER BY s.seatno LIMIT r.people;

                INSERT INTO dinein_audit (event, partyid, tableid, userid, newvalue, createdat, outletid, branchid)
                VALUES ('PartyCreated', v_partyid, v_table, v_captain, 'P' || v_seq, v_time - interval '3 minutes', v_outlet, v_branch);
            END IF;

            -- Order (ORD-<branch>-yyyymmdd-001 ...).
            INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue) VALUES (v_branch, 'ORD', v_day, 1)
            ON CONFLICT (branchid, doctype, bizdate) DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
            RETURNING lastvalue INTO v_seq;

            INSERT INTO "Order" (waiterid, ordernumber, tableid, timedate, customerid, totalprice, billingid,
                                 ordertypeid, status, printed_f, complimentary_f, branchid, createdby, businessdate, outletid, partyid)
            VALUES (v_captain, format('ORD-%s-%s-%s', v_code, to_char(v_day, 'YYYYMMDD'), lpad(v_seq::text, 3, '0')),
                    v_table, v_time, c_id, 0, 0, r.typ, 'submitted', false, false,
                    v_branch, v_captain, v_day, v_outlet, v_partyid)
            RETURNING orderid INTO v_orderid;

            -- Lines at the menu price, KOT printed and picked up; tax worked out per item.
            v_total := 0; b_net := 0; b_tax := 0;
            FOREACH v_line IN ARRAY string_to_array(r.basket, ',') LOOP
                SELECT itemid, defaultprice, coalesce(taxpercent, 0), taxinclusive INTO v_itemid, v_price, v_rate, v_incl
                FROM item WHERE branchid = v_branch AND code = split_part(v_line, ':', 1);
                IF v_itemid IS NULL THEN
                    RAISE EXCEPTION 'Item code % not found', split_part(v_line, ':', 1);
                END IF;
                v_qty    := split_part(v_line, ':', 2)::integer;
                v_amount := v_qty * v_price;
                INSERT INTO orderdetail (orderid, itemid, qty, price, sumofprice, "KOTStatus", kotstatusat, kotsentat, branchid, outletid)
                VALUES (v_orderid, v_itemid, v_qty, v_price, v_amount, 'submitted', v_kotat, v_time + interval '1 minute', v_branch, v_outlet);
                v_total := v_total + v_amount;
                IF v_rate > 0 THEN
                    IF v_incl THEN
                        b_tax := b_tax + (v_amount - v_amount / (1 + v_rate / 100));
                        b_net := b_net + v_amount / (1 + v_rate / 100);
                    ELSE
                        b_tax := b_tax + v_amount * v_rate / 100;
                        b_net := b_net + v_amount;
                    END IF;
                ELSE
                    b_net := b_net + v_amount;
                END IF;
            END LOOP;

            -- One item cancelled before it was cooked (kept as a cancelled line, not billed).
            IF r.flag = 'cancelline' THEN
                SELECT itemid, defaultprice INTO v_itemid, v_price FROM item WHERE branchid = v_branch AND code = 'T03';
                INSERT INTO orderdetail (orderid, itemid, qty, price, sumofprice, "KOTStatus", branchid, outletid,
                                         cancelledat, cancelledby, cancelreasonid, cancelnote, kotstatusatcancel, wastage)
                VALUES (v_orderid, v_itemid, 1, v_price, v_price, NULL, v_branch, v_outlet,
                        v_time + interval '4 minutes', v_captain, v_reason, 'Guest changed the order', 'notsent', false)
                RETURNING orderdetailid INTO v_lineid;
                INSERT INTO dinein_audit (event, partyid, tableid, orderid, orderdetailid, userid, oldvalue, notes, createdat, outletid, branchid)
                VALUES ('ItemCancelled', v_partyid, v_table, v_orderid, v_lineid, v_captain, '1 x Medu Vada (1 No)',
                        'Guest changed the order', v_time + interval '4 minutes', v_outlet, v_branch);
            END IF;

            UPDATE "Order" SET totalprice = v_total WHERE orderid = v_orderid;

            -- Running table: KOT sent, not billed yet. Bill it live in the demo.
            IF r.flag = 'running' THEN
                UPDATE "Table" SET tablestate = 'Occupied', statesince = v_time - interval '3 minutes' WHERE tableid = v_table;
                v_orders := v_orders + 1;
                CONTINUE;
            END IF;

            -- Bill amounts, as BillCalculator.Compute: item tax -> automatic discounts (+ typed) -> extra charges.
            b_bill := b_net + b_tax;
            b_disc := 0; v_discid := NULL;
            FOR x IN SELECT * FROM discount WHERE branchid = v_branch AND active AND discountname <> 'customize' ORDER BY discountid LOOP
                IF coalesce(x.discountrangestatus, false)
                   AND NOT (coalesce(x.discountfrom, 0) <= b_bill AND coalesce(x.discountto, 0) >= b_bill) THEN
                    CONTINUE;
                END IF;
                b_amt := CASE x.discounttype WHEN 'percentage' THEN b_bill * coalesce(x.discountrate, 0) / 100
                                             WHEN 'flat'       THEN coalesce(x.discountrate, 0) ELSE 0 END;
                IF b_amt > 0 THEN
                    b_disc := b_disc + b_amt;
                    v_discid := coalesce(v_discid, x.discountid);
                END IF;
            END LOOP;
            b_custom := 0;
            IF r.flag = 'custom20' AND v_customid IS NOT NULL THEN
                b_custom := 20;
                b_disc   := b_disc + b_custom;
                v_discid := v_customid;
            END IF;
            b_disc  := least(b_disc, greatest(b_bill, 0));
            b_local := b_bill - b_disc;

            b_extra := 0;
            FOR x IN SELECT * FROM extracharge WHERE branchid = v_branch AND ordertypeid = r.typ ORDER BY extrachargeid LOOP
                IF coalesce(x.extrachargestatus, false)
                   AND NOT (coalesce(x.extrachargefrom, 0) <= b_local AND coalesce(x.extrachargeto, 0) >= b_local) THEN
                    CONTINUE;
                END IF;
                b_amt := CASE x.extrachargetype WHEN 'percentage' THEN b_local * coalesce(x.extrachargerate, 0) / 100
                                                WHEN 'flat'       THEN coalesce(x.extrachargerate, 0) ELSE 0 END;
                b_local := b_local + b_amt;
                b_extra := b_extra + b_amt;
            END LOOP;

            -- Bill (BILL-<branch>-yyyymmdd-001 ...).
            INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue) VALUES (v_branch, 'BILL', v_day, 1)
            ON CONFLICT (branchid, doctype, bizdate) DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
            RETURNING lastvalue INTO v_seq;

            INSERT INTO billheader (billnumber, datetime, customerid, phone, address, billname,
                                    totalamount, subtotal, tax, extraamount, discount, discountid, customdiscount,
                                    paidamount, paymentmode, status, created_by, iscomplementary, complementaryreason,
                                    branchid, lifecyclestatus, businessdate, outletid)
            VALUES (format('BILL-%s-%s-%s', v_code, to_char(v_day, 'YYYYMMDD'), lpad(v_seq::text, 3, '0')),
                    v_billtime, c_id, c_phone, CASE WHEN r.typ = 3 THEN c_addr END, c_name,
                    round(b_local, 0), round(b_net, 2), round(b_tax, 2), round(b_extra, 2), round(b_disc, 2),
                    CASE WHEN b_disc > 0 THEN v_discid END, CASE WHEN b_custom > 0 THEN b_custom END,
                    CASE WHEN r.flag = 'comp' THEN 0 ELSE round(b_local, 0) END,
                    CASE WHEN r.flag = 'paychange' THEN 'cash' ELSE v_mode END,
                    'paid', v_cashier, r.flag = 'comp',
                    CASE WHEN r.flag = 'comp' THEN 'Regular guest - courtesy of the owner' END,
                    v_branch, CASE WHEN r.flag = 'comp' THEN 'complementary' ELSE 'finalized' END, v_day, v_outlet)
            RETURNING billid INTO v_billid;

            INSERT INTO billdetail (billid, orderid, discountid, branchid, outletid)
            VALUES (v_billid, v_orderid, CASE WHEN b_custom > 0 THEN v_customid END, v_branch, v_outlet);

            UPDATE "Order" SET billingid = v_billid, status = 'approved' WHERE orderid = v_orderid;

            IF v_partyid IS NOT NULL THEN
                INSERT INTO dinein_audit (event, partyid, tableid, billid, userid, newvalue, notes, createdat, outletid, branchid)
                SELECT 'FinalBill', v_partyid, v_table, v_billid, v_cashier, billnumber,
                       CASE WHEN r.flag = 'comp' THEN 'complementary' ELSE 'finalized' END, v_billtime, v_outlet, v_branch
                FROM billheader WHERE billid = v_billid;
                INSERT INTO dinein_audit (event, partyid, tableid, userid, createdat, outletid, branchid)
                VALUES ('PartyClosed', v_partyid, v_table, v_cashier, v_billtime, v_outlet, v_branch);
            END IF;

            -- Complimentary bill, approved with the manager's PIN.
            IF r.flag = 'comp' THEN
                INSERT INTO dinein_audit (event, billid, userid, approvedby, newvalue, notes, createdat, outletid, branchid)
                SELECT 'ComplimentaryApproved', v_billid, v_cashier, v_manager, billnumber,
                       'Regular guest - courtesy of the owner', v_billtime, v_outlet, v_branch
                FROM billheader WHERE billid = v_billid;
            END IF;

            -- Payment mode changed after settling: cash -> UPI, approved by the manager.
            IF r.flag = 'paychange' THEN
                UPDATE billheader SET paymentmode = v_mode, updatedby = v_cashier WHERE billid = v_billid;
                INSERT INTO dinein_audit (event, partyid, billid, userid, approvedby, oldvalue, newvalue, notes, createdat, outletid, branchid)
                VALUES ('PaymentModeChanged', v_partyid, v_billid, v_cashier, v_manager, 'cash', v_mode,
                        'Guest paid by UPI instead of cash', least(v_billtime + interval '5 minutes', v_now), v_outlet, v_branch);
            END IF;

            -- Settled bill cancelled by the branch head (stays listed, left out of totals).
            IF r.flag = 'cancelbill' THEN
                UPDATE billheader SET lifecyclestatus = 'cancelled', status = 'unpaid',
                       cancelreason = 'Parcel not collected - customer cancelled by phone',
                       cancelledby = v_admin, cancelledat = v_billtime + interval '40 minutes', updatedby = v_admin
                WHERE billid = v_billid;
                UPDATE "Order" SET status = 'cancelled' WHERE orderid = v_orderid;
            END IF;

            v_orders := v_orders + 1;
        END LOOP;

        -- Expenses and cash drawer.
        INSERT INTO cash_day (bizdate, openingcash, notes, updatedby, updatedat, outletid, branchid)
        VALUES (v_day, 2000, 'Opening float', v_cashier, v_day + time '07:00', v_outlet, v_branch)
        ON CONFLICT (branchid, bizdate) DO NOTHING;

        INSERT INTO cash_entry (bizdate, entrytype, category, amount, paymentmode, notes, createdby, createdat, outletid, branchid)
        SELECT v_day, e.etype, e.cat, e.amt, e.pmode, e.notes, v_cashier,
               CASE WHEN v_d = -1 THEN v_day + e.f::time ELSE v_open + (v_now - v_open) * e.f::float8 END,
               v_outlet, v_branch
        FROM (VALUES
            (-1, 'expense', 'Vegetables', 850,  'cash', 'Koyambedu market',      '07:30'),
            (-1, 'expense', 'Milk',       420,  'cash', 'Aavin - 10 litres',     '07:40'),
            (-1, 'expense', 'Gas',        1150, 'upi',  'Commercial cylinder',   '11:00'),
            (-1, 'cashout', NULL,         500,  'cash', 'Paid to owner',         '22:30'),
            ( 0, 'expense', 'Vegetables', 640,  'cash', 'Koyambedu market',      '0.03'),
            ( 0, 'expense', 'Milk',       380,  'cash', 'Aavin - 9 litres',      '0.06'),
            ( 0, 'cashin',  NULL,         1000, 'cash', 'Change from bank',      '0.20')
        ) AS e(d, etype, cat, amt, pmode, notes, f)
        WHERE e.d = v_d
          AND NOT EXISTS (SELECT 1 FROM cash_entry c WHERE c.branchid = v_branch AND c.bizdate = v_day);

        -- Yesterday's drawer counted at closing: expected = opening + cash sales + cash in - cash out - cash expenses.
        IF v_d = -1 THEN
            SELECT d.openingcash
                 + coalesce((SELECT sum(b.totalamount) FROM billheader b
                             WHERE b.branchid = v_branch AND b.businessdate::date = v_day AND b.status = 'paid'
                               AND b.lifecyclestatus = 'finalized' AND b.iscomplementary IS NOT TRUE AND b.paymentmode = 'cash'), 0)
                 + coalesce((SELECT sum(CASE WHEN c.entrytype = 'cashin' THEN c.amount
                                             WHEN c.entrytype = 'cashout' THEN -c.amount
                                             WHEN c.entrytype = 'expense' AND c.paymentmode = 'cash' THEN -c.amount ELSE 0 END)
                             FROM cash_entry c WHERE c.branchid = v_branch AND c.bizdate = v_day), 0)
              INTO v_expected
            FROM cash_day d WHERE d.branchid = v_branch AND d.bizdate = v_day;
            UPDATE cash_day SET countedcash = v_expected, notes = 'Counted at closing', updatedat = v_day + time '23:10'
            WHERE branchid = v_branch AND bizdate = v_day AND countedcash IS NULL;
        END IF;

        RAISE NOTICE '% : demo orders added', v_day;
    END LOOP;

    RAISE NOTICE '% demo orders added in total. Logins: admin1 / manager1 / cashier1 / captain1 / captain2 / chef1, password Demo@123, PIN 1234', v_orders;
END $$;

-- Quick check after running:
--   SELECT b.businessdate::date AS day, t.ordertypename, b.billnumber, b.totalamount, b.discount,
--          b.extraamount, b.paymentmode, b.lifecyclestatus
--   FROM billheader b JOIN billdetail d ON d.billid = b.billid JOIN "Order" o ON o.orderid = d.orderid
--   JOIN ordertype t ON t.ordertypeid = o.ordertypeid
--   WHERE b.branchid = 1 ORDER BY b.billnumber;

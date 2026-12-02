-- =====================================================================
-- RathnaCafe-DemoOrders.sql  -  demo sales so the reports have data
--
-- Run AFTER RestroDB.sql and RathnaCafe-MasterData.sql (same database).
--
-- Adds settled (paid) orders and bills for branch 1 on three business dates,
-- counted from the day the script is run:
--     yesterday : Dine-in 4, Takeaway 3, Home Delivery 3
--     today     : Dine-in 4, Takeaway 4, Home Delivery 3
--     tomorrow  : Dine-in 3, Takeaway 3, Home Delivery 4
-- (Run it the day before the demo and "tomorrow" becomes the demo day.)
--
-- Everything is stored the way the app stores it:
--   order / bill numbers  ORD-RCCHN-yyyymmdd-001 / BILL-RCCHN-yyyymmdd-001 through
--                         doc_sequence, so live orders continue with the next number
--   orders                status approved, items picked up (KOT done), prices from the menu
--   bills                 finalized + paid (cash / UPI / card), amounts worked out like
--                         the API's BillCalculator: GST inclusive (CGST + SGST), discount,
--                         then packing (takeaway) / delivery (home delivery) charges
--   work periods          a closed day is added for a date that has none
-- Tables are left Available, nothing is pending, so the day can be opened and
-- closed as usual.
--
-- Safe to run again: a date that already has orders in branch 1 is skipped.
-- =====================================================================

DO $$
DECLARE
    v_branch   integer := 1;
    v_outlet   integer;
    v_code     text;
    v_offset   integer;
    v_date     date;
    v_type     integer;
    v_count    integer;
    n          integer;
    v_basket   text;
    v_line     text;
    v_itemid   integer;
    v_price    numeric;
    v_qty      integer;
    v_orderid  integer;
    v_billid   integer;
    v_total    numeric;
    v_time     timestamp;
    v_seq      integer;
    v_captain  integer;
    v_cashier  integer;
    v_table    integer;
    c_id       integer;
    c_name     text;
    c_phone    text;
    c_addr     text;
    v_discid   integer;
    v_mode     text;
    -- bill maths
    b_local    numeric;
    b_tax      numeric;
    b_one      numeric;
    b_sub      numeric;
    b_disc     numeric;
    b_extra    numeric;
    b_amt      numeric;
    r          record;
    v_orders   integer := 0;

    -- Item code:qty per order, by order type and order number (1..4).
    dine_baskets text[] := ARRAY['T01:2,D02:1,B01:2', 'M01:2,J01:1,W01:1', 'D03:1,D04:1,T05:2,B01:2', 'T04:1,T06:1,B02:2'];
    take_baskets text[] := ARRAY['M03:2,W03:1', 'T02:1,D02:1', 'S01:2,S03:1,B02:2', 'R04:1,R03:1,J02:2'];
    home_baskets text[] := ARRAY['M03:3,W02:1', 'R05:2,J01:2', 'D02:2,D06:1,T01:2', 'R01:1,R02:1,R03:1,W04:1'];
    dine_times   text[] := ARRAY['08:30', '13:15', '19:45', '20:30'];
    take_times   text[] := ARRAY['09:10', '12:40', '17:20', '21:00'];
    home_times   text[] := ARRAY['11:30', '13:50', '19:10', '20:50'];
    dine_tables  text[] := ARRAY['G1', 'G3', 'F1', 'F5'];
    pay_modes    text[] := ARRAY['cash', 'upi', 'card', 'cash'];
BEGIN
    SELECT outletid, upper(coalesce(nullif(trim(code), ''), 'B' || branchid))
      INTO v_outlet, v_code FROM branch WHERE branchid = v_branch;
    IF v_outlet IS NULL THEN
        RAISE EXCEPTION 'Branch % not found - run RestroDB.sql first', v_branch;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM item WHERE branchid = v_branch AND code = 'T01') THEN
        RAISE EXCEPTION 'Menu not found - run RathnaCafe-MasterData.sql first';
    END IF;

    -- Captains take the orders, the cashier settles; the owner login if they are missing.
    SELECT userid INTO v_cashier FROM "user" WHERE lower(username) = 'cashier1';
    v_cashier := coalesce(v_cashier, (SELECT min(userid) FROM "user" WHERE branchid = v_branch));

    FOR v_offset IN -1..1 LOOP
        v_date := current_date + v_offset;

        IF EXISTS (SELECT 1 FROM "Order" WHERE branchid = v_branch AND businessdate::date = v_date) THEN
            RAISE NOTICE '% already has orders - skipped', v_date;
            CONTINUE;
        END IF;

        -- A closed work period for the day, like the Open / Close Day screen leaves behind.
        IF NOT EXISTS (SELECT 1 FROM workperiods WHERE branchid = v_branch AND date = v_date) THEN
            INSERT INTO workperiods (date, openedat, closedat, status, openedby, closedby, branchid, outletid)
            VALUES (v_date, v_date + time '07:00', v_date + time '23:30', 'closed', v_cashier, v_cashier, v_branch, v_outlet);
        END IF;

        FOR v_type IN 1..3 LOOP
            v_count := CASE v_offset
                           WHEN -1 THEN (ARRAY[4, 3, 3])[v_type]
                           WHEN  0 THEN (ARRAY[4, 4, 3])[v_type]
                           ELSE         (ARRAY[3, 3, 4])[v_type] END;

            FOR n IN 1..v_count LOOP
                -- Baskets rotate by day, so each day has different items and totals.
                v_basket := CASE v_type WHEN 1 THEN dine_baskets[1 + (n + v_offset) % 4]
                                        WHEN 2 THEN take_baskets[1 + (n + v_offset) % 4]
                                        ELSE        home_baskets[1 + (n + v_offset) % 4] END;
                v_time   := v_date + (CASE v_type WHEN 1 THEN dine_times[n] WHEN 2 THEN take_times[n] ELSE home_times[n] END)::time;
                v_mode   := pay_modes[1 + ((n + v_type + v_offset + 1) % 4)];

                SELECT userid INTO v_captain FROM "user" WHERE lower(username) = CASE WHEN n % 2 = 1 THEN 'captain1' ELSE 'captain2' END;
                v_captain := coalesce(v_captain, v_cashier);

                v_table := NULL;
                IF v_type = 1 THEN
                    SELECT tableid INTO v_table FROM "Table" WHERE branchid = v_branch AND tablename = dine_tables[n];
                END IF;

                -- Customer: every home delivery, takeaway orders 1 and 3.
                c_id := NULL; c_name := NULL; c_phone := NULL; c_addr := NULL;
                IF v_type = 3 OR (v_type = 2 AND n IN (1, 3)) THEN
                    SELECT customerid, name, contactnumber, address INTO c_id, c_name, c_phone, c_addr
                    FROM customers WHERE branchid = v_branch
                    ORDER BY customerid OFFSET ((n + v_offset + 1 + v_type) % 5) LIMIT 1;
                END IF;

                -- Order number from doc_sequence (same upsert as DocumentNumberService).
                INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue) VALUES (v_branch, 'ORD', v_date, 1)
                ON CONFLICT (branchid, doctype, bizdate) DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
                RETURNING lastvalue INTO v_seq;

                INSERT INTO "Order" (waiterid, ordernumber, tableid, timedate, customerid, totalprice, billingid,
                                     ordertypeid, status, printed_f, complimentary_f, branchid, createdby, businessdate, outletid)
                VALUES (v_captain, format('ORD-%s-%s-%s', v_code, to_char(v_date, 'YYYYMMDD'), lpad(v_seq::text, 3, '0')),
                        v_table, v_time, c_id, 0, 0, v_type, 'approved', false, false,
                        v_branch, v_captain, v_date, v_outlet)
                RETURNING orderid INTO v_orderid;

                -- Lines at the menu price; KOT already picked up.
                v_total := 0;
                FOREACH v_line IN ARRAY string_to_array(v_basket, ',') LOOP
                    SELECT itemid, defaultprice INTO v_itemid, v_price
                    FROM item WHERE branchid = v_branch AND code = split_part(v_line, ':', 1);
                    IF v_itemid IS NULL THEN
                        RAISE EXCEPTION 'Item code % not found', split_part(v_line, ':', 1);
                    END IF;
                    v_qty := split_part(v_line, ':', 2)::integer;
                    INSERT INTO orderdetail (orderid, itemid, qty, price, sumofprice, "KOTStatus", kotstatusat, branchid, outletid)
                    VALUES (v_orderid, v_itemid, v_qty, v_price, v_qty * v_price, 'submitted',
                            v_time + interval '15 minutes', v_branch, v_outlet);
                    v_total := v_total + v_qty * v_price;
                END LOOP;
                UPDATE "Order" SET totalprice = v_total WHERE orderid = v_orderid;

                -- Discount: dine-in order 2 = Regular Customer 5%, home delivery order 1 = Rs.50 off above Rs.500.
                v_discid := NULL;
                IF v_type = 1 AND n = 2 THEN
                    SELECT discountid INTO v_discid FROM discount WHERE branchid = v_branch AND discountname = 'Regular Customer 5%';
                ELSIF v_type = 3 AND n = 1 THEN
                    SELECT discountid INTO v_discid FROM discount WHERE branchid = v_branch AND discountname = 'Rs.50 off above Rs.500';
                END IF;

                -- Bill amounts, as BillCalculator.Compute with TaxInclusive = true.
                b_local := v_total;
                b_tax   := 0;
                FOR r IN SELECT * FROM tax WHERE branchid = v_branch ORDER BY taxid LOOP
                    IF coalesce(r.taxrangestatus, false) AND NOT (coalesce(r.taxfrom, 0) <= b_local AND coalesce(r.taxto, 0) >= b_local) THEN
                        CONTINUE;
                    END IF;
                    b_one := CASE r.taxtype WHEN 'percentage' THEN b_local - b_local / (1 + coalesce(r.taxrate, 0) / 100)
                                            WHEN 'flat'       THEN coalesce(r.taxrate, 0) ELSE 0 END;
                    b_tax := b_tax + b_one;
                END LOOP;
                b_sub := round(b_local - b_tax, 2);
                b_tax := round(b_tax, 2);

                b_disc := 0;
                IF v_discid IS NOT NULL THEN
                    SELECT * INTO r FROM discount WHERE discountid = v_discid;
                    IF NOT coalesce(r.discountrangestatus, false) OR (coalesce(r.discountfrom, 0) <= b_local AND coalesce(r.discountto, 0) >= b_local) THEN
                        b_disc := CASE r.discounttype WHEN 'percentage' THEN b_local * coalesce(r.discountrate, 0) / 100
                                                      WHEN 'flat'       THEN coalesce(r.discountrate, 0) ELSE 0 END;
                        b_local := b_local - b_disc;
                    END IF;
                END IF;
                IF b_disc = 0 THEN v_discid := NULL; END IF;

                b_extra := 0;
                FOR r IN SELECT * FROM extracharge WHERE branchid = v_branch AND ordertypeid = v_type ORDER BY extrachargeid LOOP
                    IF coalesce(r.extrachargestatus, false) AND NOT (coalesce(r.extrachargefrom, 0) <= b_local AND coalesce(r.extrachargeto, 0) >= b_local) THEN
                        CONTINUE;
                    END IF;
                    b_amt := CASE r.extrachargetype WHEN 'percentage' THEN b_local * coalesce(r.extrachargerate, 0) / 100
                                                    WHEN 'flat'       THEN coalesce(r.extrachargerate, 0) ELSE 0 END;
                    b_local := b_local + b_amt;
                    b_extra := b_extra + b_amt;
                END LOOP;

                INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue) VALUES (v_branch, 'BILL', v_date, 1)
                ON CONFLICT (branchid, doctype, bizdate) DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
                RETURNING lastvalue INTO v_seq;

                INSERT INTO billheader (billnumber, datetime, customerid, phone, address, billname,
                                        totalamount, subtotal, tax, extraamount, discount, discountid,
                                        paidamount, paymentmode, status, created_by, iscomplementary,
                                        branchid, lifecyclestatus, businessdate, outletid)
                VALUES (format('BILL-%s-%s-%s', v_code, to_char(v_date, 'YYYYMMDD'), lpad(v_seq::text, 3, '0')),
                        v_time + interval '35 minutes', c_id,
                        c_phone, CASE WHEN v_type = 3 THEN c_addr END, c_name,
                        round(b_local, 0), b_sub, b_tax, round(b_extra, 2), round(b_disc, 2), v_discid,
                        round(b_local, 0), v_mode, 'paid', v_cashier, false,
                        v_branch, 'finalized', v_date, v_outlet)
                RETURNING billid INTO v_billid;

                INSERT INTO billdetail (billid, orderid, discountid, branchid, outletid)
                VALUES (v_billid, v_orderid, v_discid, v_branch, v_outlet);

                UPDATE "Order" SET billingid = v_billid WHERE orderid = v_orderid;
                v_orders := v_orders + 1;
            END LOOP;
        END LOOP;

        RAISE NOTICE '% : demo orders added', v_date;
    END LOOP;

    RAISE NOTICE '% demo orders and bills added in total', v_orders;
END $$;

-- Quick check after running:
--   SELECT b.businessdate::date AS day, t.ordertypename, count(*) AS bills, sum(b.totalamount) AS sales
--   FROM billheader b JOIN billdetail d ON d.billid = b.billid JOIN "Order" o ON o.orderid = d.orderid
--   JOIN ordertype t ON t.ordertypeid = o.ordertypeid
--   WHERE b.branchid = 1 GROUP BY 1, 2 ORDER BY 1, 2;

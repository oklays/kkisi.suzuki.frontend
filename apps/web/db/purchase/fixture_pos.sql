-- Apply only to synthetic command fixtures with the four POS fixture tables installed.
UPDATE db_company SET sales_init='SOFIX-' WHERE id=1;
INSERT INTO db_permissions (role_id,permissions) VALUES (1,'sales_add');
INSERT INTO db_kasir (id,company_id,no_kasir,status,cd,cd_usr,description)
VALUES (1,1,'FIX-REGISTER',1,0,'','Synthetic register');
INSERT INTO db_buka_kasir (id,noref,id_kasir,saldo_awal,tgl_buka,user_id,status,saldo_kredit,company_id)
VALUES (1,'FIX-OPEN',1,0,'2026-12-09 08:00:00',1,1,0,1);

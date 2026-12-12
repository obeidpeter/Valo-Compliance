# Applying the VAT migrations to the development database

Two migrations record the VAT a price includes ([live payments](../architecture/live-payments.md),
slice 2b). They come after the production identity migration
(`20261129130521_runtime_identity_production`, [its note](migration-runtime-identity-production.md)) in
the journal, and apply in the journal's order. They have not been applied to the Replit development
database yet.

- **`20261129183836_vat_included`** adds a column, `vat_basis_points`, to `valo_prices`, `valo_bundles`
  and `valo_orders`: the VAT the amount includes, in basis points, `0` by default, and its checks,
  `valo_prices_vat_basis_points_check`, `valo_bundles_vat_basis_points_check` and
  `valo_orders_vat_basis_points_check`, each from 0 to 10,000. Every row already there takes `0`: no
  price, bundle version or order recorded before includes VAT. The new column changes each price's and
  each bundle version's hash, so the migration starts the prices' and the bundles' history digests again
  from the rows they hold (`valo_history_digest_reseed`, from `20261126001058_history_digest_reseed`).
  It changes no row's terms, and grants nothing.
- **`20261129184016_vat_included_guards`** replaces three functions as they stood, each with the VAT
  among its terms: `valo_order_made_from_price_book()` now also refuses an order whose VAT is not its
  price's or its bundle version's; `valo_order_keeps_terms()` keeps an order's VAT as it keeps its amount
  and line; and `valo_carry_premium_prices()` carries a price's VAT to the template's next edition with
  its other terms. Their triggers stay as they are. It changes no row, and grants nothing.

**The application code depends on these migrations for prices, bundles and orders.** It reads and writes
the new column whenever it records a price or a bundle version, shows the owner's screens, makes an order
or shows a purchase. Until the first migration is applied, those requests fail with a database error.
Apply the migrations before the code, or together with it.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the production identity migration and has no VAT column yet:
   - `SELECT to_regprocedure('public.valo_runtime_identity_launch_only()')` is not null;
   - `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name =
     'vat_basis_points'` is 0;
   - `SELECT array_agg(name ORDER BY name) FROM valo_history_digest_mismatches() AS name` is null: every
     history matches its digest before the migration starts them again.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply each file inside a transaction of its own, in this order, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129183836_vat_included.sql
   ```

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129184016_vat_included_guards.sql
   ```

4. Check that these return what follows:
   - `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name =
     'vat_basis_points'` is 3;
   - `SELECT count(*) FROM valo_prices WHERE vat_basis_points <> 0`, and the same for `valo_bundles` and
     `valo_orders`, are 0;
   - `SELECT array_agg(name ORDER BY name) FROM valo_history_digest_mismatches() AS name` is null again;
   - `SELECT prosrc LIKE '%vat_basis_points%' FROM pg_proc WHERE proname IN
     ('valo_order_made_from_price_book', 'valo_order_keeps_terms', 'valo_carry_premium_prices')` is true
     three times.
5. Record the target, commit, file hashes, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back while every row's rate is still `0`, put back the three functions as their earlier
migrations wrote them (`20261127172934_order_price_book_guard`, `20261127152513_order_terms_guard` and
`20261126001834_price_carry_on_release`), drop the three checks and the three columns, and start the
prices' and the bundles' digests again from their rows, in one transaction. Once the owner has recorded a
price or a bundle version that includes VAT, or an order has been made from one, a rollback loses what
the receipt and the card say of it: restore the backup instead.

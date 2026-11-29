// Antes aplicaba solo 0001_init.sql. Ahora delega en scripts/migrate.mjs, que
// aplica todas las migraciones pendientes, en orden y una sola vez.
// Equivale a `pnpm db:migrate`.
import { main } from "./migrate.mjs";

await main(["--run"]);

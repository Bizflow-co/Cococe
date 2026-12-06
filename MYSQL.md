# Max Computer on MySQL

The app stores all its data in MySQL when `MYSQL_URL` is set in `.env`. Without it, the app uses the SQLite file `data/maxcomputer.db`.

## On this computer (Windows)

1. Install MySQL Server 8.4 or newer. With winget: `winget install Oracle.MySQL`.
2. Create a database and an account for the app. Run these in the MySQL client as root:

   ```sql
   CREATE DATABASE maxcomputer CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
   CREATE USER 'maxcomputer'@'localhost' IDENTIFIED BY 'a-long-password';
   GRANT ALL ON maxcomputer.* TO 'maxcomputer'@'localhost';
   ```

3. In `.env`, set:

   ```
   MYSQL_URL=mysql://maxcomputer:a-long-password@127.0.0.1:3306/maxcomputer
   ```

4. Move your existing data, once, with the app stopped: `npm run db:to-mysql`.
   - It creates the tables and copies every row from `data/maxcomputer.db`.
   - The SQLite file is left as it is.
   - If MySQL already holds data, the command stops. Add `-- --force` to replace that data.
5. Start the app with `npm start`.

## On a server (Oracle Cloud, Render, a VPS)

You can use any MySQL 8.0.19+ server, or a hosted one such as Aiven, PlanetScale or a cloud MySQL service.

1. Set `MYSQL_URL` to that server's address.
2. A MySQL on another machine is always reached over TLS. If its certificate is self-signed, set `MYSQL_SSL=insecure`.
3. Run `npm run db:to-mysql` once if you are bringing data over.

## Backups

**Settings › Download backup** still gives one `.db` file with every table.

**Settings › Restore backup** loads such a file into MySQL:
- The current data is first saved as `data/maxcomputer-before-restore-<time>.db`.
- The app then restarts.

You can also back up with MySQL's own tool:

```
mysqldump -u maxcomputer -p maxcomputer > backup.sql
```

## How it works (for developers)

The app's code calls `db.prepare(sql).get/all/run` with SQLite SQL. `mysql.js` keeps that interface for MySQL:

- **Query thread.** Queries run on a worker thread (`mysql-worker.js`), so callers stay synchronous.
- **Translation.** Each statement is translated once and then cached. Examples:
  - `datetime('now','localtime')` becomes `DATE_FORMAT(NOW(), …)`.
  - `INSERT OR IGNORE` becomes `INSERT IGNORE`.
  - `ON CONFLICT … DO UPDATE` becomes `ON DUPLICATE KEY UPDATE`.
  - `MAX(a, b)` becomes `GREATEST(a, b)`.
  - `INTEGER PRIMARY KEY AUTOINCREMENT` becomes `BIGINT AUTO_INCREMENT`.
  - `TEXT` becomes `LONGTEXT`, or `VARCHAR(255)` for keyed columns.
  - `PRAGMA table_info` becomes `information_schema`.
- **Session settings.** The MySQL session uses `PIPES_AS_CONCAT,NO_BACKSLASH_ESCAPES` and the server's UTC offset. That way `||`, quoting and local times behave as in SQLite.

When you write new queries, keep to SQL that both databases accept, or to the forms listed above.

import { openDatabase, purgeExpiredData } from './database.mjs';

const db = openDatabase();
try {
  const summary = purgeExpiredData(db);
  console.log(JSON.stringify(summary));
} finally {
  db.close();
}

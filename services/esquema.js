// Saber si una columna ya existe en la base (para que el sistema funcione antes y después de una migración).
// Si existe, se recuerda para siempre; si no, se vuelve a consultar cada minuto.
const connection = require('../connection');

const cache = new Map();

async function tieneColumna(tabla, columna) {
  const clave = `${tabla}.${columna}`;
  const c = cache.get(clave);
  if (c && (c.valor || Date.now() - c.en < 60 * 1000)) return c.valor;
  const f = await connection.consulta(
    'SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?',
    [tabla, columna]
  );
  const valor = Number(f[0] && f[0].n) > 0;
  cache.set(clave, { valor, en: Date.now() });
  return valor;
}

module.exports = { tieneColumna };

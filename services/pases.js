// Pases por gestiones: cálculo de la gestión en que empieza un pase y regreso automático
// del jugador a su club de origen cuando se cumplen las gestiones del pase.
const connection = require('../connection');
const { tieneColumna } = require('./esquema');

const db = connection.consulta;

/** ¿La base ya tiene las columnas de la migración 008? */
const hayGestiones = () => tieneColumna('pase_jugador', 'gestion_fin');
const hayEstadoCampeonato = () => tieneColumna('campeonato', 'estado');

/**
 * Gestión en que empieza un pase aprobado hoy:
 * - la gestión más reciente con un campeonato en inscripciones o en desarrollo;
 * - si no hay ninguno, el año actual (o el siguiente, si el campeonato de este año ya terminó).
 */
async function gestionActual(q = db) {
  const anio = new Date().getFullYear();
  if (!(await hayEstadoCampeonato())) return anio;
  const activa = await q("SELECT MAX(gestion) AS g FROM campeonato WHERE estado IN ('inscripciones','desarrollo')");
  if (activa[0] && activa[0].g) return Number(activa[0].g);
  const cerrado = await q("SELECT 1 FROM campeonato WHERE gestion=? AND estado='finalizado' LIMIT 1", [anio]);
  return cerrado.length ? anio + 1 : anio;
}

/** Datos de gestión que se guardan al aprobar un pase (vacío para pases definitivos). */
async function gestionesDelPase(duracion, q = db) {
  if (!(await hayGestiones())) return {};
  const n = Number(duracion);
  if (!Number.isInteger(n) || n < 1) return { gestion_inicio: null, gestion_fin: null };
  const inicio = await gestionActual(q);
  return { gestion_inicio: inicio, gestion_fin: inicio + n - 1 };
}

/**
 * Al finalizar un campeonato de la gestión indicada, los jugadores cuyo pase vence en esa gestión
 * (o antes) regresan a su club de origen. Si el jugador ya cambió de club por otro pase posterior,
 * solo se marca el pase como cumplido.
 * @returns {Promise<number>} cantidad de jugadores devueltos a su club
 */
async function devolverPasesCumplidos(gestion) {
  if (!(await hayGestiones())) return 0;
  let devueltos = 0;
  await connection.transaccion(async (tx) => {
    const pases = await tx.query(
      `SELECT id_pase, ci, id_club_solicitante, id_club_solicitado FROM pase_jugador
        WHERE estado='aprobado' AND gestion_fin IS NOT NULL AND gestion_fin <= ? AND fecha_regreso IS NULL
        FOR UPDATE`,
      [gestion]
    );
    for (const p of pases) {
      const jug = (await tx.query('SELECT clubId FROM jugador WHERE ci=? FOR UPDATE', [p.ci]))[0];
      const posterior = await tx.query(
        "SELECT 1 FROM pase_jugador WHERE ci=? AND id_pase>? AND estado IN ('aprobado','aprobado_tecnico') LIMIT 1",
        [p.ci, p.id_pase]
      );
      if (jug && !posterior.length && String(jug.clubId) === String(p.id_club_solicitante)) {
        await tx.query('UPDATE jugador SET clubId=? WHERE ci=?', [p.id_club_solicitado, p.ci]);
        devueltos++;
      }
      await tx.query("UPDATE pase_jugador SET estado='cumplido', fecha_regreso=NOW() WHERE id_pase=?", [p.id_pase]);
    }
  });
  return devueltos;
}

module.exports = { hayGestiones, gestionActual, gestionesDelPase, devolverPasesCumplidos };

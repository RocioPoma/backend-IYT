// El comité técnico solo modifica los campeonatos de la gestión que tiene asignada;
// los de otras gestiones solo los puede ver. El administrador no tiene esta restricción.
const connection = require('../connection');
const { ROLES } = require('./checkRole');

const db = (sql, p) => connection.consulta(sql, p);

const GESTION_DE = {
  campeonato: (id) => db('SELECT gestion FROM campeonato WHERE id=?', [id]),
  contempla: (id) => db('SELECT c.gestion FROM contempla t JOIN campeonato c ON c.id=t.id_campeonato WHERE t.id=?', [id]),
  partido: (id) => db(`SELECT c.gestion FROM partido p JOIN contempla t ON t.id=p.id_contempla
                       JOIN campeonato c ON c.id=t.id_campeonato WHERE p.id_partido=?`, [id]),
  hecho: (id) => db(`SELECT c.gestion FROM hechos_partido h JOIN contempla t ON t.id=h.id_contempla
                     JOIN campeonato c ON c.id=t.id_campeonato WHERE h.id_hechos_partido=?`, [id]),
};

async function gestionDe(tipo, id) {
  if (id === undefined || id === null || id === '') return null;
  const f = await GESTION_DE[tipo](id);
  return f[0] ? f[0].gestion : null;
}

/** Gestión asignada al usuario (se lee de la BD por si cambió después de iniciar sesión). */
async function gestionUsuario(usuario) {
  const f = await db('SELECT gestion FROM user WHERE id=?', [usuario.id]);
  return f[0] && f[0].gestion ? Number(f[0].gestion) : null;
}

/** Devuelve un mensaje de error si el comité técnico no puede modificar esa gestión; null si puede. */
async function validarGestionComite(usuario, gestion) {
  if (!usuario || usuario.role !== ROLES.COMITE) return null;
  const propia = await gestionUsuario(usuario);
  if (!propia) return 'Su usuario no tiene una gestión asignada. Pida al administrador que se la asigne.';
  if (gestion === null || gestion === undefined) return null; // el registro no existe: la ruta responde 404
  if (Number(gestion) !== propia) return `Solo puede modificar los campeonatos de la gestión ${propia}. Los de otras gestiones son solo de consulta.`;
  return null;
}

/**
 * Middleware por módulo. "reglas" asocia "MÉTODO /ruta" con la forma de obtener el campeonato:
 *   { 'PATCH /update': ['contempla', (req) => req.body.id] }
 * Solo actúa con escrituras del comité técnico.
 */
function limitarGestion(reglas) {
  const lista = Object.entries(reglas).map(([clave, v]) => {
    const [metodo, ruta] = clave.split(' ');
    return { metodo, partes: ruta.split('/').filter(Boolean), tipo: v[0], obtener: v[1] };
  });
  return async (req, res, next) => {
    try {
      if (req.method === 'GET' || req.method === 'OPTIONS' || !req.usuario || req.usuario.role !== ROLES.COMITE) return next();
      const partes = req.path.split('/').filter(Boolean);
      const regla = lista.find((r) => r.metodo === req.method && r.partes.length === partes.length
        && r.partes.every((p, i) => p.startsWith(':') || p.toLowerCase() === partes[i].toLowerCase()));
      if (!regla) return next();
      const params = {};
      regla.partes.forEach((p, i) => { if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(partes[i]); });
      const id = regla.obtener({ body: req.body || {}, params });
      const msg = await validarGestionComite(req.usuario, await gestionDe(regla.tipo, id));
      if (msg) return res.status(403).json({ message: msg });
      next();
    } catch (e) { next(e); }
  };
}

const porContemplaBody = ['contempla', (r) => r.body.id_contempla];

/** Reglas de cada módulo que pertenece a un campeonato */
const REGLAS = {
  campeonato: {
    // add y update llegan como formulario con archivo: se validan dentro de la ruta
    'DELETE /delete/:id': ['campeonato', (r) => r.params.id],
    'PATCH /updateStatus': ['campeonato', (r) => r.body.id],
    'PATCH /estado': ['campeonato', (r) => r.body.id],
  },
  dcategoriascampeonato: {
    'POST /add': ['campeonato', (r) => r.body.id_campeonato],
    'PATCH /update': ['contempla', (r) => r.body.id],
    'DELETE /delete/:id': ['contempla', (r) => r.params.id],
    'PATCH /updateStatus': ['contempla', (r) => r.body.id],
  },
  equipo: {
    'POST /add': porContemplaBody,
    'POST /solicitar': porContemplaBody,
    'PATCH /revisar': porContemplaBody,
    'PATCH /updateStatus': porContemplaBody,
    'PATCH /update': porContemplaBody,
    'DELETE /delete/:id_club/:id_contempla': ['contempla', (r) => r.params.id_contempla],
  },
  equipo_jugador: {
    'POST /add': porContemplaBody,
    'PATCH /updateEstado': porContemplaBody,
    'DELETE /delete/:id_club/:id_contempla/:ci': ['contempla', (r) => r.params.id_contempla],
  },
  partido: {
    'POST /add_fixture': porContemplaBody,
    'DELETE /delete/:id_contempla': ['contempla', (r) => r.params.id_contempla],
    'PATCH /programar': ['partido', (r) => r.body.id_partido],
    'PATCH /updateStatus': ['partido', (r) => r.body.id_partido],
    'PATCH /updateResultadoPartido': ['partido', (r) => r.body.id_partido],
  },
  hechos_partido: {
    'POST /add_hecho': ['partido', (r) => r.body.id_partido],
    'DELETE /delete/:id_hechos_partido': ['hecho', (r) => r.params.id_hechos_partido],
  },
  medallero: {
    'POST /registrar': porContemplaBody,
    'DELETE /delete/:id_contempla': ['contempla', (r) => r.params.id_contempla],
  },
};

module.exports = { limitarGestion, validarGestionComite, gestionDe, REGLAS };

// Bitácora: cada acción que modifica datos (y cada inicio de sesión y reporte generado) queda registrada
// con el usuario, su rol, la fecha y hora, el módulo, el resultado y la IP. No se guardan contraseñas.
const connection = require('../connection');
const config = require('../config');

const OCULTOS = /pass|clave|token|secret/i;
const MODULOS = {
  user: 'Usuarios', club: 'Clubs', jugador: 'Jugadores', campeonato: 'Campeonatos', dcampeonato: 'Campeonatos',
  dcategoriacampeonato: 'Categorías del campeonato', disciplina: 'Disciplinas', categoria: 'Categorías', serie: 'Series',
  arbitro: 'Árbitros', cancha: 'Campos de juego', noticia: 'Noticias', reglamento: 'Reglamento', auspiciador: 'Auspiciadores',
  pase: 'Pases', solicitudjugador: 'Solicitudes de jugadores', equipo: 'Equipos', equipojugador: 'Jugadores del equipo',
  partido: 'Fixture y partidos', hechospartido: 'Hechos del partido', medallero: 'Medallero', bitacora: 'Reportes',
};
const VERBOS = { POST: 'Registrar', PUT: 'Modificar', PATCH: 'Modificar', DELETE: 'Eliminar' };

/** Quita contraseñas y recorta textos largos */
function limpiar(valor, nivel = 0) {
  if (valor === null || valor === undefined) return valor;
  if (Array.isArray(valor)) return valor.slice(0, 20).map((v) => limpiar(v, nivel + 1));
  if (typeof valor === 'object') {
    if (nivel > 2) return '…';
    const r = {};
    for (const [k, v] of Object.entries(valor)) r[k] = OCULTOS.test(k) ? '***' : limpiar(v, nivel + 1);
    return r;
  }
  const s = String(valor);
  return s.length > 200 ? s.slice(0, 200) + '…' : valor;
}

function nombreAccion(metodo, partes) {
  const ultimo = partes.slice(1).filter((p) => !/^\d+$/.test(p) && p.length < 40).pop() || '';
  const especiales = {
    login: 'Iniciar sesión', signup: 'Registrar usuario', changepassword: 'Cambiar contraseña', forgotpassword: 'Recuperar contraseña',
    restablecer: 'Restablecer contraseña', refresh: null, updatestatus: 'Activar / desactivar', revisar: 'Revisar solicitud',
    solicitar: 'Enviar solicitud', responder: 'Responder pase', anular: 'Anular', add_fixture: 'Generar fixture',
    programar: 'Programar partido', updateresultadopartido: 'Registrar resultado', add_hecho: 'Registrar hecho del partido',
    reporte: 'Generar reporte', registrar: 'Registrar',
  };
  const k = ultimo.toLowerCase();
  if (k in especiales) return especiales[k];
  return `${VERBOS[metodo] || metodo}${ultimo && !['add', 'update', 'delete'].includes(k) ? ' (' + ultimo + ')' : ''}`;
}

async function registrar(e) {
  try {
    await connection.consulta(
      `INSERT INTO bitacora (id_usuario, usuario, rol, modulo, accion, metodo, ruta, estado_http, resultado, detalle, ip)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [e.id_usuario || null, e.usuario || null, e.rol || null, e.modulo, e.accion, e.metodo, e.ruta.slice(0, 255),
        e.estado || null, e.resultado, e.detalle ? JSON.stringify(e.detalle).slice(0, 4000) : null, e.ip || null]
    );
  } catch (err) {
    if (config.entorno !== 'test') console.warn('[bitácora] no se pudo registrar:', err.message);
  }
}

/** Middleware global: registra al terminar cada respuesta de una operación que modifica datos */
function middlewareBitacora(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  res.on('finish', () => {
    const partes = req.originalUrl.split('?')[0].split('/').filter(Boolean);
    const base = (partes[0] || '').toLowerCase();
    const accion = nombreAccion(req.method, partes);
    if (!accion || base === 'uploads') return; // renovar sesión no se registra
    const u = req.usuario || {};
    const cuerpo = limpiar(req.body || {});
    if (req.file) cuerpo.archivo = req.file.filename;
    if (req.files) cuerpo.archivos = Object.values(req.files).flat().map((f) => f.filename);
    const esLogin = base === 'user' && accion === 'Iniciar sesión';
    registrar({
      id_usuario: u.id,
      usuario: u.nombre || u.email || (esLogin || base === 'user' ? cuerpo.email : null),
      rol: u.role,
      modulo: MODULOS[base] || base,
      accion: base === 'bitacora' && cuerpo.reporte ? `Generar reporte: ${String(cuerpo.reporte).slice(0, 90)}` : accion,
      metodo: req.method,
      ruta: req.originalUrl.split('?')[0],
      estado: res.statusCode,
      resultado: res.statusCode < 400 ? 'ok' : 'error',
      detalle: cuerpo,
      ip: (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip,
    });
  });
  next();
}

module.exports = { middlewareBitacora, registrar };

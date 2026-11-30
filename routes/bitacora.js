// Bitácora del sistema: consulta (administrador) y registro de reportes generados (cualquier usuario con sesión)
const express = require('express');
const connection = require('../connection');
const { authenticateToken } = require('../services/authentication');
const { requireRole, GRUPOS } = require('../services/checkRole');

const router = express.Router();
const db = (sql, p) => connection.consulta(sql, p);
const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// Los reportes PDF se generan en el navegador: el sistema avisa aquí para que quede en la bitácora
router.post('/reporte', authenticateToken, h(async (req, res) => {
  const reporte = String((req.body || {}).reporte || '').trim();
  if (!reporte) return res.status(400).json({ message: 'Falta el nombre del reporte' });
  res.status(200).json({ message: 'Reporte registrado' });
}));

// Consulta con filtros y paginación: ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD&usuario=&modulo=&resultado=&pagina=1&tamano=50
router.get('/', authenticateToken, requireRole(GRUPOS.ADMIN), h(async (req, res) => {
  const q = req.query;
  const cond = [];
  const p = [];
  if (q.desde) { cond.push('b.fecha >= ?'); p.push(`${q.desde} 00:00:00`); }
  if (q.hasta) { cond.push('b.fecha <= ?'); p.push(`${q.hasta} 23:59:59`); }
  if (q.usuario) { cond.push('(b.usuario LIKE ? OR b.rol LIKE ?)'); p.push(`%${q.usuario}%`, `%${q.usuario}%`); }
  if (q.modulo) { cond.push('b.modulo = ?'); p.push(q.modulo); }
  if (q.resultado === 'ok' || q.resultado === 'error') { cond.push('b.resultado = ?'); p.push(q.resultado); }
  if (q.texto) { cond.push('(b.accion LIKE ? OR b.detalle LIKE ? OR b.ruta LIKE ?)'); p.push(`%${q.texto}%`, `%${q.texto}%`, `%${q.texto}%`); }
  const donde = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
  const tamano = Math.min(Math.max(parseInt(q.tamano, 10) || 50, 10), 500);
  const pagina = Math.max(parseInt(q.pagina, 10) || 1, 1);
  const [{ total }] = await db(`SELECT COUNT(*) AS total FROM bitacora b ${donde}`, p);
  const filas = await db(
    `SELECT b.id, DATE_FORMAT(b.fecha, '%d-%m-%Y %H:%i:%s') AS fecha, b.id_usuario, b.usuario, b.rol, b.modulo, b.accion,
            b.metodo, b.ruta, b.estado_http, b.resultado, b.detalle, b.ip
     FROM bitacora b ${donde} ORDER BY b.id DESC LIMIT ? OFFSET ?`,
    [...p, tamano, (pagina - 1) * tamano]
  );
  res.status(200).json({ total, pagina, tamano, filas });
}));

router.get('/modulos', authenticateToken, requireRole(GRUPOS.ADMIN), h(async (req, res) => {
  const f = await db('SELECT DISTINCT modulo FROM bitacora ORDER BY modulo');
  res.status(200).json(f.map((x) => x.modulo));
}));

module.exports = router;

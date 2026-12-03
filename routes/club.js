// Clubs (RF03). El logo se guarda en el servidor de archivos.
const express = require('express');
const connection = require('../connection');
const multer = require('../libs/multer');
const { eliminarConArchivos, reemplazarArchivo } = require('../libs/archivos');
const storage = require('../services/storage');
const { tieneColumna } = require('../services/esquema');
const { ROLES } = require('../services/checkRole');

const router = express.Router();
const db = connection.consulta;
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function validar(c) {
  if (!c.nombre || String(c.nombre).trim().length < 2) return 'El nombre del club es obligatorio';
  if (!c.comunidad || String(c.comunidad).trim().length < 2) return 'La comunidad es obligatoria';
  return null;
}

//------------ REGISTRAR CLUB (RF03.2) ------------
router.post('/add', multer.single('logo'), h(async (req, res) => {
  const c = req.body || {};
  const error = validar(c);
  if (error) return res.status(400).json({ message: error });
  const existe = await db('SELECT id FROM club WHERE nombre=? AND comunidad=?', [c.nombre.trim(), c.comunidad.trim()]);
  if (existe.length) return res.status(400).json({ message: 'Ya existe un club con ese nombre en esa comunidad' });
  await db('INSERT INTO club (nombre, comunidad, logo) VALUES (?, ?, ?)', [
    c.nombre.trim(), c.comunidad.trim(), req.file ? req.file.filename : null,
  ]);
  res.status(200).json({ message: 'Club agregado con exito' });
}));

//------------ LISTAR CLUBS (RF03.1) — público ------------
router.get('/get', h(async (req, res) => {
  res.status(200).json(await db('SELECT * FROM club ORDER BY nombre'));
}));

router.get('/get/:id_club', h(async (req, res) => {
  res.status(200).json(await db('SELECT * FROM club WHERE id=?', [req.params.id_club]));
}));

//------------ CLUBS Y DELEGADOS (con sesión) ------------
// Lista de clubs con su comunidad, logo y los delegados de la gestión del usuario (con su celular).
// Si el usuario no tiene gestión asignada (administrador), se muestran los delegados de todas las gestiones.
router.get('/directorio', h(async (req, res) => {
  const propia = await db('SELECT gestion FROM user WHERE id=?', [req.usuario.id]);
  const gestion = propia[0] && propia[0].gestion ? Number(propia[0].gestion) : null;
  const ap = (await tieneColumna('user', 'primer_apellido')) ? ', u.primer_apellido, u.segundo_apellido' : '';
  const filas = await db(
    `SELECT c.id, c.nombre, c.comunidad, c.logo, u.id AS id_delegado, u.name${ap}, u.contactNumber, u.gestion
       FROM club c
       LEFT JOIN user u ON u.id_club = c.id AND u.role IN ('delegado', 'user') AND u.status = 'true'
                        ${gestion ? 'AND u.gestion = ?' : ''}
      ORDER BY c.nombre, c.comunidad, u.name`,
    gestion ? [gestion] : []
  );
  const clubs = new Map();
  for (const f of filas) {
    if (!clubs.has(f.id)) {
      clubs.set(f.id, { id: f.id, nombre: f.nombre, comunidad: f.comunidad, logo: f.logo, delegados: [] });
    }
    if (f.id_delegado) {
      clubs.get(f.id).delegados.push({
        nombre: [f.name, f.primer_apellido, f.segundo_apellido].filter((x) => x && String(x).trim()).join(' '),
        celular: f.contactNumber || null,
      });
    }
  }
  res.status(200).json({ gestion, clubs: [...clubs.values()], mi_club: req.usuario.id_club || null });
}));

//------------ LOGO DE MI CLUB (delegado: solo el de su club) ------------
router.patch('/mi-logo', multer.single('logo'), h(async (req, res) => {
  if (req.usuario.role !== ROLES.DELEGADO || !req.usuario.id_club) {
    if (req.file) await storage.eliminarSeguro(req.file.filename);
    return res.status(403).json({ message: 'Solo el delegado puede cambiar el logo de su club' });
  }
  if (!req.file) return res.status(400).json({ message: 'Seleccione la imagen del logo' });
  if (!String(req.file.mimetype || '').startsWith('image/')) {
    await storage.eliminarSeguro(req.file.filename);
    return res.status(400).json({ message: 'El logo debe ser una imagen (JPG, PNG o WEBP)' });
  }
  const actual = await db('SELECT logo FROM club WHERE id=?', [req.usuario.id_club]);
  if (!actual.length) {
    await storage.eliminarSeguro(req.file.filename);
    return res.status(404).json({ message: 'Su club no existe' });
  }
  await db('UPDATE club SET logo=? WHERE id=?', [req.file.filename, req.usuario.id_club]);
  await reemplazarArchivo(actual[0].logo, req.file.filename);
  res.status(200).json({ message: 'Logo del club actualizado', logo: req.file.filename });
}));

//------------ MODIFICAR CLUB (RF03.3) ------------
router.patch('/update', multer.single('logo'), h(async (req, res) => {
  const c = req.body || {};
  const error = validar(c);
  if (error) return res.status(400).json({ message: error });
  const actual = await db('SELECT logo FROM club WHERE id=?', [c.id]);
  if (!actual.length) return res.status(404).json({ message: 'Club Id no encontrado' });
  const logo = req.file ? req.file.filename : actual[0].logo;
  await db('UPDATE club SET nombre=?, comunidad=?, logo=? WHERE id=?', [c.nombre.trim(), c.comunidad.trim(), logo, c.id]);
  if (req.file) await reemplazarArchivo(actual[0].logo, logo);
  res.status(200).json({ message: 'Club actualizado con exito' });
}));

//------------ ELIMINAR CLUB (RF03.4) ------------
router.delete('/delete/:id', h(async (req, res) => {
  const r = await eliminarConArchivos('club', 'id', req.params.id, ['logo']);
  if (r.affectedRows == 0) return res.status(404).json({ message: 'Id Club no encontrado' });
  res.status(200).json({ message: 'Club eliminado con éxito' });
}));

module.exports = router;

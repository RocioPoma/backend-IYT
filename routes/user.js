// Usuarios: listar, registrar, editar, eliminar, activar/desactivar, login, cambio y recuperación de contraseña.
// Las contraseñas se guardan cifradas con bcrypt (requisito 3.3.2).
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const connection = require('../connection');
const { authenticateToken, optionalAuth, firmar } = require('../services/authentication');
const { requireRole, ROLES, rolValido } = require('../services/checkRole');
const correo = require('../services/correo');
const config = require('../config');

const router = express.Router();
const db = connection.consulta;
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const RONDAS_BCRYPT = 10;
const esHashBcrypt = (v) => typeof v === 'string' && /^\$2[aby]\$\d{2}\$/.test(v);
const MIN_CLAVE = 6;

// Límite de intentos para evitar ataques de fuerza bruta en el login
const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true, // solo cuentan los intentos fallidos
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Demasiados intentos. Espere unos minutos e intente de nuevo.' },
});

function normalizarEmail(email) {
  return String(email || '').trim().toLowerCase();
}

// ---- Apellidos (migración 006) ----
// Mientras la migración no esté aplicada, el sistema sigue funcionando solo con el nombre.
let hayApellidosCache = null;
let revisadoEn = 0;
async function hayApellidos() {
  if (hayApellidosCache === true) return true;
  if (hayApellidosCache === false && Date.now() - revisadoEn < 60 * 1000) return false;
  const f = await db(
    "SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user' AND COLUMN_NAME='primer_apellido'"
  );
  hayApellidosCache = Number(f[0] && f[0].n) > 0;
  revisadoEn = Date.now();
  return hayApellidosCache;
}

const REGEX_APELLIDO = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ' -]{2,100}$/;
const limpiar = (v) => String(v || '').trim().replace(/\s+/g, ' ');
// Nombres y apellidos: siempre en MAYÚSCULAS
const limpiarNombre = (v) => limpiar(v).toLocaleUpperCase('es');

function validarApellidos(u) {
  const p = limpiarNombre(u.primer_apellido);
  const s = limpiarNombre(u.segundo_apellido);
  if (!p) return 'El primer apellido es obligatorio';
  if (!REGEX_APELLIDO.test(p)) return 'El primer apellido no es válido';
  if (s && !REGEX_APELLIDO.test(s)) return 'El segundo apellido no es válido';
  return null;
}

function nombreCompleto(u) {
  return [u.name, u.primer_apellido, u.segundo_apellido].map((x) => limpiar(x)).filter(Boolean).join(' ');
}

function datosToken(u, conApellidos) {
  const d = { id: u.id, nombre: nombreCompleto(u), email: u.email, role: u.role, id_club: u.id_club, gestion: u.gestion ?? null };
  // Usuario antiguo sin apellido: el frontend le pide completarlo al ingresar
  if (conApellidos && !limpiarNombre(u.primer_apellido)) d.perfil_incompleto = true;
  return d;
}

/** Compara la contraseña; si en la BD estaba en texto plano (usuarios antiguos) la cifra en ese momento. */
async function verificarClave(usuario, clave) {
  if (!usuario || !usuario.password || !clave) return false;
  if (esHashBcrypt(usuario.password)) return bcrypt.compare(String(clave), usuario.password);
  // Usuario antiguo con contraseña sin cifrar
  const a = Buffer.from(String(usuario.password));
  const b = Buffer.from(String(clave));
  const igual = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (igual) {
    const hash = await bcrypt.hash(String(clave), RONDAS_BCRYPT);
    await db('UPDATE user SET password=? WHERE id=?', [hash, usuario.id]);
  }
  return igual;
}

function validarUsuario(u, { claveObligatoria }) {
  if (!u.name || String(u.name).trim().length < 3) return 'El nombre es obligatorio (mínimo 3 caracteres)';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizarEmail(u.email))) return 'Correo electrónico inválido';
  if (claveObligatoria && (!u.password || String(u.password).length < MIN_CLAVE)) {
    return `La contraseña debe tener al menos ${MIN_CLAVE} caracteres`;
  }
  if (u.password && String(u.password).length < MIN_CLAVE) return `La contraseña debe tener al menos ${MIN_CLAVE} caracteres`;
  return null;
}

// El comité técnico gestiona solo usuarios con rol DELEGADO (crear, editar, activar/desactivar).
// El administrador gestiona todos los roles y es el único que elimina usuarios.
const GESTORES = [ROLES.ADMIN, ROLES.COMITE];
const esComite = (req) => req.usuario && req.usuario.role === ROLES.COMITE;

async function soloDelegadoParaComite(req, idUsuario) {
  if (!esComite(req)) return null;
  const f = await db('SELECT role FROM user WHERE id=?', [idUsuario]);
  if (!f.length) return null;
  const rol = f[0].role === 'user' ? ROLES.DELEGADO : f[0].role;
  return rol === ROLES.DELEGADO ? null : 'El comité técnico solo puede gestionar usuarios delegados';
}

//------------ LISTAR USUARIOS (RF02.1) — administrador (todos) y comité técnico (delegados) ------------
router.get('/get', authenticateToken, requireRole([...GESTORES, ROLES.PRESIDENTE, ROLES.DISCIPLINARIO]), h(async (req, res) => {
  const ap = (await hayApellidos()) ? 'u.primer_apellido, u.segundo_apellido,' : '';
  const filas = await db(`
    SELECT u.id, u.name, ${ap} u.email, u.contactNumber, u.status, u.role, u.fecha_registro, u.gestion,
           c.nombre AS NombreClub, c.id AS clubId
    FROM user u
    LEFT JOIN club c ON u.id_club = c.id
    ${esComite(req) || [ROLES.PRESIDENTE, ROLES.DISCIPLINARIO].includes(req.usuario.role) ? "WHERE u.role IN ('delegado', 'user')" : ''}
    ORDER BY u.name`);
  res.status(200).json(filas);
}));

//------------ REGISTRAR USUARIO (RF02.2) ------------
// - Si lo hace el administrador (con sesión): puede elegir rol y queda activo.
// - Si es un registro público: queda como "delegado" y pendiente de aprobación del administrador (req. 3.3.2).
router.post('/signup', optionalAuth, h(async (req, res) => {
  const u = req.body || {};
  const error = validarUsuario(u, { claveObligatoria: true }) || validarApellidos(u);
  if (error) return res.status(400).json({ message: error });

  const esAdmin = req.usuario && req.usuario.role === ROLES.ADMIN;
  const porComite = esComite(req);
  const email = normalizarEmail(u.email);
  const existe = await db('SELECT id FROM user WHERE email=?', [email]);
  if (existe.length > 0) return res.status(400).json({ message: 'Alguien se encuentra registrado con el mismo correo' });

  let rol = ROLES.DELEGADO;
  if (esAdmin) {
    rol = u.role === 'user' ? ROLES.DELEGADO : u.role;
    if (!rolValido(rol)) return res.status(400).json({ message: 'Rol inválido' });
  }
  if (porComite && u.role && u.role !== ROLES.DELEGADO && u.role !== 'user') {
    return res.status(403).json({ message: 'El comité técnico solo puede crear usuarios delegados' });
  }
  const conPermiso = esAdmin || porComite;
  if (porComite && !(u.clubId || u.id_club)) return res.status(400).json({ message: 'Seleccione el club del delegado' });
  const estado = conPermiso ? 'true' : 'false';
  const hash = await bcrypt.hash(String(u.password), RONDAS_BCRYPT);
  const clubId = u.clubId || u.id_club || null;

  // La gestión asignada al delegado la definen el administrador o el comité técnico
  // (el comité técnico asigna siempre su propia gestión)
  let gestion = conPermiso && u.gestion ? Number(u.gestion) : null;
  if (porComite) gestion = await gestionDeUsuario(req.usuario.id);
  if (await hayApellidos()) {
    await db(
      `INSERT INTO user (name, primer_apellido, segundo_apellido, contactNumber, email, password, status, role, id_club, gestion, fecha_registro)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURDATE())`,
      [limpiarNombre(u.name), limpiarNombre(u.primer_apellido), limpiarNombre(u.segundo_apellido) || null,
        u.contactNumber || null, email, hash, estado, rol, clubId, gestion]
    );
  } else {
    await db(
      `INSERT INTO user (name, contactNumber, email, password, status, role, id_club, gestion, fecha_registro)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURDATE())`,
      [limpiarNombre(u.name), u.contactNumber || null, email, hash, estado, rol, clubId, gestion]
    );
  }
  res.status(200).json({
    message: conPermiso ? 'Registro Exitoso' : 'Registro exitoso. Espere la aprobación del administrador para ingresar.',
  });
}));

async function gestionDeUsuario(id) {
  const f = await db('SELECT gestion FROM user WHERE id=?', [id]);
  return f[0] && f[0].gestion ? Number(f[0].gestion) : null;
}

//------------ MODIFICAR USUARIO (RF02.3) — administrador; comité técnico solo delegados ------------
// Si la contraseña viene vacía, se conserva la actual.
router.patch('/update', authenticateToken, requireRole(GESTORES), h(async (req, res) => {
  const u = req.body || {};
  const prohibido = await soloDelegadoParaComite(req, u.id);
  if (prohibido) return res.status(403).json({ message: prohibido });
  if (esComite(req) && u.role && u.role !== ROLES.DELEGADO && u.role !== 'user') {
    return res.status(403).json({ message: 'El comité técnico no puede cambiar el rol de un delegado' });
  }
  const error = validarUsuario(u, { claveObligatoria: false }) || validarApellidos(u);
  if (error) return res.status(400).json({ message: error });
  const rol = u.role === 'user' ? ROLES.DELEGADO : u.role;
  if (!rolValido(rol)) return res.status(400).json({ message: 'Rol inválido' });

  const email = normalizarEmail(u.email);
  const duplicado = await db('SELECT id FROM user WHERE email=? AND id<>?', [email, u.id]);
  if (duplicado.length) return res.status(400).json({ message: 'Ya existe otro usuario con ese correo' });

  const campos = ['name=?', 'contactNumber=?', 'email=?', 'role=?', 'id_club=?', 'gestion=?'];
  const gestion = esComite(req) ? await gestionDeUsuario(req.usuario.id) : (u.gestion ? Number(u.gestion) : null);
  const valores = [limpiarNombre(u.name), u.contactNumber || null, email, rol, u.clubId || u.id_club || null, gestion];
  if (await hayApellidos()) {
    campos.push('primer_apellido=?', 'segundo_apellido=?');
    valores.push(limpiarNombre(u.primer_apellido), limpiarNombre(u.segundo_apellido) || null);
  }
  if (u.password && !esHashBcrypt(u.password)) {
    campos.push('password=?');
    valores.push(await bcrypt.hash(String(u.password), RONDAS_BCRYPT));
  }
  valores.push(u.id);
  const r = await db(`UPDATE user SET ${campos.join(', ')} WHERE id=?`, valores);
  if (r.affectedRows === 0) return res.status(404).json({ message: 'Usuario Id no encontrado' });
  res.status(200).json({ message: 'Usuario actualizado con exito' });
}));

//------------ LOGIN (RF01) ------------
router.post('/login', limiteLogin, h(async (req, res) => {
  const { email, password } = req.body || {};
  const conApellidos = await hayApellidos();
  const ap = conApellidos ? ', primer_apellido, segundo_apellido' : '';
  const filas = await db(`SELECT id, name${ap}, email, password, role, id_club, gestion, status FROM user WHERE email=?`, [normalizarEmail(email)]);
  const usuario = filas[0];
  const valido = await verificarClave(usuario, password);
  if (!valido) return res.status(401).json({ message: 'Nombre de usuario o contraseña incorrecta' });
  if (usuario.status !== 'true') return res.status(401).json({ message: 'Esperar la aprobación del administrador' });

  const rol = usuario.role === 'user' ? ROLES.DELEGADO : usuario.role;
  const datos = datosToken({ ...usuario, role: rol }, conApellidos);
  const token = firmar(datos);
  res.status(200).json({
    token,
    data: { nombre: datos.nombre, role: rol, id_club: usuario.id_club, gestion: usuario.gestion, perfil_incompleto: !!datos.perfil_incompleto },
  });
}));

//------------ RENOVAR SESIÓN ------------
// El frontend la llama mientras el usuario está activo; tras 30 min sin actividad el token expira (req. 3.3.2).
router.post('/refresh', authenticateToken, h(async (req, res) => {
  const conApellidos = await hayApellidos();
  const ap = conApellidos ? ', primer_apellido, segundo_apellido' : '';
  const filas = await db(`SELECT id, name${ap}, email, role, id_club, gestion, status FROM user WHERE id=?`, [req.usuario.id]);
  const u = filas[0];
  if (!u || u.status !== 'true') return res.status(401).json({ message: 'Usuario deshabilitado' });
  const rol = u.role === 'user' ? ROLES.DELEGADO : u.role;
  res.status(200).json({ token: firmar(datosToken({ ...u, role: rol }, conApellidos)) });
}));

//------------ MI PERFIL: completar nombre y apellidos (cualquier usuario con sesión) ------------
router.get('/perfil', authenticateToken, h(async (req, res) => {
  const ap = (await hayApellidos()) ? ', primer_apellido, segundo_apellido' : '';
  const f = await db(`SELECT id, name${ap}, email FROM user WHERE id=?`, [req.usuario.id]);
  if (!f.length) return res.status(404).json({ message: 'Usuario no encontrado' });
  res.status(200).json(f[0]);
}));

router.patch('/completarPerfil', authenticateToken, h(async (req, res) => {
  if (!(await hayApellidos())) {
    return res.status(409).json({ message: 'La base de datos aún no tiene los campos de apellidos (falta la migración 006)' });
  }
  const u = req.body || {};
  if (!limpiarNombre(u.name) || limpiarNombre(u.name).length < 2) return res.status(400).json({ message: 'El nombre es obligatorio' });
  const error = validarApellidos(u);
  if (error) return res.status(400).json({ message: error });
  await db('UPDATE user SET name=?, primer_apellido=?, segundo_apellido=? WHERE id=?',
    [limpiarNombre(u.name), limpiarNombre(u.primer_apellido), limpiarNombre(u.segundo_apellido) || null, req.usuario.id]);
  const f = await db('SELECT id, name, primer_apellido, segundo_apellido, email, role, id_club, gestion FROM user WHERE id=?', [req.usuario.id]);
  const rol = f[0].role === 'user' ? ROLES.DELEGADO : f[0].role;
  res.status(200).json({ message: 'Datos actualizados', token: firmar(datosToken({ ...f[0], role: rol }, true)) });
}));

//------------ OLVIDÉ MI CONTRASEÑA ------------
// Ya no se envía la contraseña por correo: se envía un enlace de un solo uso válido por 1 hora.
router.post('/forgotPassword', limiteLogin, h(async (req, res) => {
  const email = normalizarEmail(req.body && req.body.email);
  const respuesta = { message: 'Si el correo está registrado, recibirá un enlace para restablecer su contraseña.' };
  const filas = await db('SELECT id, name, email FROM user WHERE email=?', [email]);
  if (!filas.length) return res.status(200).json(respuesta);

  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  await db('UPDATE user SET reset_token=?, reset_expira=DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id=?', [hash, filas[0].id]);

  const enlace = `${config.frontendUrl.replace(/\/$/, '')}/restablecer?token=${token}`;
  try {
    await correo.enviar({
      para: filas[0].email,
      asunto: 'Restablecer contraseña - Integración Yaretanense',
      html: `<p>Hola ${filas[0].name || ''},</p>
             <p>Recibimos una solicitud para restablecer su contraseña. Use este enlace (válido por 1 hora):</p>
             <p><a href="${enlace}">${enlace}</a></p>
             <p>Si usted no lo solicitó, ignore este correo.</p>`,
    });
  } catch (e) {
    console.error('[correo] No se pudo enviar el correo de recuperación:', e.message);
  }
  res.status(200).json(respuesta);
}));

router.post('/resetPassword', limiteLogin, h(async (req, res) => {
  const { token, password } = req.body || {};
  if (!token || !password || String(password).length < MIN_CLAVE) {
    return res.status(400).json({ message: `La contraseña debe tener al menos ${MIN_CLAVE} caracteres` });
  }
  const hash = crypto.createHash('sha256').update(String(token)).digest('hex');
  const filas = await db('SELECT id FROM user WHERE reset_token=? AND reset_expira > NOW()', [hash]);
  if (!filas.length) return res.status(400).json({ message: 'El enlace no es válido o ya expiró' });
  const nueva = await bcrypt.hash(String(password), RONDAS_BCRYPT);
  await db('UPDATE user SET password=?, reset_token=NULL, reset_expira=NULL WHERE id=?', [nueva, filas[0].id]);
  res.status(200).json({ message: 'Contraseña actualizada. Ya puede iniciar sesión.' });
}));

//------------ ACTIVAR / DESACTIVAR USUARIO (RF02.6) ------------
router.patch('/updateStatus', authenticateToken, requireRole(GESTORES), h(async (req, res) => {
  const { status, id } = req.body || {};
  const prohibido = await soloDelegadoParaComite(req, id);
  if (prohibido) return res.status(403).json({ message: prohibido });
  const estado = String(status) === 'true' ? 'true' : 'false';
  if (Number(id) === Number(req.usuario.id) && estado === 'false') {
    return res.status(400).json({ message: 'No puede desactivar su propio usuario' });
  }
  const r = await db('UPDATE user SET status=? WHERE id=?', [estado, id]);
  if (r.affectedRows === 0) return res.status(404).json({ message: 'El usuario  no existe' });
  res.status(200).json({ message: 'Actualización Estado de usuario con éxito' });
}));

//------------ ELIMINAR USUARIO (RF02.4) ------------
router.delete('/delete/:id', authenticateToken, requireRole(ROLES.ADMIN), h(async (req, res) => {
  if (Number(req.params.id) === Number(req.usuario.id)) {
    return res.status(400).json({ message: 'No puede eliminar su propio usuario' });
  }
  const r = await db('DELETE FROM user WHERE id=?', [req.params.id]);
  if (r.affectedRows === 0) return res.status(404).json({ message: 'Usuario Id no encontrado' });
  res.status(200).json({ message: 'Usuario eliminado con éxito' });
}));

//------------ VERIFICAR TOKEN ------------
router.get('/checktoken', authenticateToken, (req, res) => res.status(200).json({ message: 'true' }));

//------------ CAMBIAR CONTRASEÑA (RF02.9) ------------
router.post('/changePassword', authenticateToken, h(async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < MIN_CLAVE) {
    return res.status(400).json({ message: `La nueva contraseña debe tener al menos ${MIN_CLAVE} caracteres` });
  }
  const filas = await db('SELECT id, password FROM user WHERE email=?', [req.usuario.email]);
  if (!(await verificarClave(filas[0], oldPassword))) return res.status(400).json({ message: 'Incorrect Old Password' });
  const hash = await bcrypt.hash(String(newPassword), RONDAS_BCRYPT);
  await db('UPDATE user SET password=? WHERE id=?', [hash, filas[0].id]);
  res.status(200).json({ message: 'Password Update Successfully.' });
}));

module.exports = router;

// Pruebas de punta a punta contra una base de datos de PRUEBA (nunca usar la de producción).
// Requiere el .env apuntando a una BD de prueba con el esquema y las migraciones aplicadas.
// Ejecutar: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

process.env.NODE_ENV = 'test';
const app = require('../index');
const connection = require('../connection');
const { generarRoundRobin, ordenarPartidosCorridos } = require('../routes/partido');

const db = connection.consulta;
let tokenAdmin;
let tokenDelegado;
const tokenDelegadoActual = () => tokenDelegado;
const tokenDe = async (email) => (await request(app).post('/user/login').send({ email, password: 'clave123' })).body.token;
const ids = {};

async function limpiar() {
  for (const t of ['bitacora', 'medallero', 'hechos_partido', 'partido', 'equipo_jugador', 'equipo', 'pase_jugador', 'jugador_solicitud', 'contempla',
    'noticia', 'jugador', 'user', 'campeonato', 'categoria', 'disciplina', 'cancha', 'arbitro', 'club']) {
    await db(`DELETE FROM \`${t}\``);
  }
}

before(async () => {
  const [{ base }] = await db('SELECT DATABASE() AS base');
  assert.ok(/test|prueba|bdd_campeonatos_v02/.test(base));
  await limpiar();
  const c1 = await db("INSERT INTO club (nombre, comunidad) VALUES ('Aurora','Yareta')");
  const c2 = await db("INSERT INTO club (nombre, comunidad) VALUES ('Bolivar','Yareta')");
  const c3 = await db("INSERT INTO club (nombre, comunidad) VALUES ('Ingavi','Yareta')");
  ids.clubs = [c1.insertId, c2.insertId, c3.insertId];
  ids.disciplina = (await db("INSERT INTO disciplina (nombre, estado) VALUES ('Futbol','true')")).insertId;
  ids.categoria = (await db("INSERT INTO categoria (nombre, estado) VALUES ('Libre','true')")).insertId;
  ids.campeonato = (await db("INSERT INTO campeonato (nombre_campeonato, gestion, status) VALUES ('XX Campeonato', 2026, 'true')")).insertId;
  ids.contempla = (await db(
    "INSERT INTO contempla (edad_min, edad_max, genero, id_campeonato, id_disciplina, id_categoria, estado, num_max_jugadores) VALUES (15,40,'Masculino',?,?,?,'true',2)",
    [ids.campeonato, ids.disciplina, ids.categoria]
  )).insertId;
  // Usuario antiguo con contraseña sin cifrar: debe poder entrar y quedar cifrado
  await db("INSERT INTO user (name,email,password,status,role) VALUES ('Admin','admin@iyt.bo','clave123','true','admin')");
  await db("INSERT INTO user (name,email,password,status,role,id_club,gestion) VALUES ('Delegado','dele@iyt.bo','clave123','true','user',?,2026)", [ids.clubs[0]]);
  await db("INSERT INTO user (name,email,password,status,role,id_club,gestion) VALUES ('Delegado2','dele2@iyt.bo','clave123','true','delegado',?,2026)", [ids.clubs[1]]);
  await db("INSERT INTO user (name,email,password,status,role,gestion) VALUES ('Comite','comite@iyt.bo','clave123','true','comite_tecnico',2026)");
  await db("INSERT INTO user (name,email,password,status,role,gestion) VALUES ('Disciplina','disc@iyt.bo','clave123','true','comite_disciplinario',2026)");
  await db("INSERT INTO jugador (ci,nombre,ap_paterno,ap_materno,fecha_nacimiento,sexo,clubId,status) VALUES ('111','Juan','Perez','Lopez','2000-01-01','Masculino',?,'true')", [ids.clubs[0]]);
  await db("INSERT INTO jugador (ci,nombre,ap_paterno,ap_materno,fecha_nacimiento,sexo,clubId,status) VALUES ('222','Luis','Coro','Mamani','2001-01-01','Masculino',?,'true')", [ids.clubs[1]]);
});

after(async () => {
  await limpiar();
  await connection.cerrar();
});

test('round robin: cada equipo juega una vez contra cada rival', () => {
  for (const n of [2, 3, 4, 5, 8, 9]) {
    const equipos = Array.from({ length: n }, (_, i) => i + 1);
    const rondas = generarRoundRobin(equipos);
    const pares = rondas.flat().map(([a, b]) => [a, b].sort().join('-'));
    assert.equal(new Set(pares).size, (n * (n - 1)) / 2, `n=${n}`);
    assert.equal(pares.length, (n * (n - 1)) / 2);
    for (const ronda of rondas) {
      const enRonda = ronda.flat();
      assert.equal(new Set(enRonda).size, enRonda.length, 'nadie juega dos veces en la misma fecha');
    }
  }
});

test('partidos corridos: el último de una fecha y el primero de la siguiente no comparten equipo', () => {
  const comparte = (p, q) => p.some((x) => q.includes(x));
  for (let n = 5; n <= 16; n++) {
    const original = generarRoundRobin(Array.from({ length: n }, (_, i) => i + 1));
    const { rondas, sinChoque } = ordenarPartidosCorridos(original);
    assert.ok(sinChoque, `n=${n}`);
    // sigue siendo todos contra todos y nadie juega dos veces en la misma fecha
    assert.equal(new Set(rondas.flat().map(([a, b]) => [a, b].sort().join('-'))).size, (n * (n - 1)) / 2);
    for (const r of rondas) assert.equal(new Set(r.flat()).size, r.flat().length);
    for (let i = 1; i < rondas.length; i++) {
      const ultimo = rondas[i - 1][rondas[i - 1].length - 1];
      assert.ok(!comparte(ultimo, rondas[i][0]), `n=${n}, entre la fecha ${i} y la ${i + 1}`);
    }
  }
  // con 3 o 4 equipos es imposible y se avisa
  assert.equal(ordenarPartidosCorridos(generarRoundRobin([1, 2, 3])).sinChoque, false);
  assert.equal(ordenarPartidosCorridos(generarRoundRobin([1, 2, 3, 4])).sinChoque, false);
});

test('login con contraseña antigua sin cifrar funciona y la cifra', async () => {
  const r = await request(app).post('/user/login').send({ email: 'ADMIN@iyt.bo', password: 'clave123' });
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  tokenAdmin = r.body.token;
  const [u] = await db("SELECT password FROM user WHERE email='admin@iyt.bo'");
  assert.match(u.password, /^\$2[aby]\$/);
  const r2 = await request(app).post('/user/login').send({ email: 'admin@iyt.bo', password: 'clave123' });
  assert.equal(r2.status, 200);
  const mal = await request(app).post('/user/login').send({ email: 'admin@iyt.bo', password: 'otra' });
  assert.equal(mal.status, 401);
});

test('el rol antiguo "user" entra como delegado', async () => {
  const r = await request(app).post('/user/login').send({ email: 'dele@iyt.bo', password: 'clave123' });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.role, 'delegado');
  tokenDelegado = r.body.token;
});

test('registro público queda pendiente y como delegado (no puede elegir admin)', async () => {
  const r = await request(app).post('/user/signup').send({ name: 'Intruso', primer_apellido: 'Mamani', email: 'x@x.com', password: 'secreto1', role: 'admin' });
  assert.equal(r.status, 200);
  const [u] = await db("SELECT role, status, password FROM user WHERE email='x@x.com'");
  assert.equal(u.role, 'delegado');
  assert.equal(u.status, 'false');
  assert.match(u.password, /^\$2/);
  const login = await request(app).post('/user/login').send({ email: 'x@x.com', password: 'secreto1' });
  assert.equal(login.status, 401);
});

test('apellidos: el primero es obligatorio y el usuario antiguo debe completarlo', async () => {
  const sin = await request(app).post('/user/signup').send({ name: 'Juan', email: 'j@x.com', password: 'secreto1' });
  assert.equal(sin.status, 400);
  assert.match(sin.body.message, /primer apellido/i);
  const ok = await request(app).post('/user/signup').send({ name: 'Juan', primer_apellido: 'Condori', email: 'j@x.com', password: 'secreto1' });
  assert.equal(ok.status, 200);
  const [u] = await db("SELECT primer_apellido, segundo_apellido FROM user WHERE email='j@x.com'");
  assert.equal(u.primer_apellido, 'CONDORI'); // siempre en mayúsculas
  assert.equal(u.segundo_apellido, null);

  // El administrador de prueba no tiene apellido: al ingresar se le pide completarlo
  const login = await request(app).post('/user/login').send({ email: 'admin@iyt.bo', password: 'clave123' });
  assert.equal(login.body.data.perfil_incompleto, true);
  const r = await request(app).patch('/user/completarPerfil').set('Authorization', `Bearer ${login.body.token}`)
    .send({ name: 'Admin', primer_apellido: 'Poma', segundo_apellido: 'Silvestre' });
  assert.equal(r.status, 200);
  const datos = JSON.parse(Buffer.from(r.body.token.split('.')[1], 'base64url').toString());
  assert.equal(datos.nombre, 'ADMIN POMA SILVESTRE');
  assert.equal(datos.perfil_incompleto, undefined);
  await db("UPDATE user SET primer_apellido=NULL, segundo_apellido=NULL WHERE email='admin@iyt.bo'");
});

test('la lista de usuarios ya no es pública', async () => {
  assert.equal((await request(app).get('/user/get')).status, 401);
  assert.equal((await request(app).get('/user/get').set('Authorization', `Bearer ${tokenDelegado}`)).status, 403);
  const r = await request(app).get('/user/get').set('Authorization', `Bearer ${tokenAdmin}`);
  assert.equal(r.status, 200);
  assert.ok(r.body.every((u) => u.password === undefined));
});

test('vista pública: campeonatos, noticias, canchas y partidos sin login; jugadores no', async () => {
  for (const ruta of ['/campeonato/get', '/noticia/get', '/cancha/get', '/club/get', `/partido/tabla/${ids.contempla}`]) {
    assert.equal((await request(app).get(ruta)).status, 200, ruta);
  }
  assert.equal((await request(app).get('/jugador/get')).status, 401);
});

test('escrituras protegidas: sin sesión 401, con rol insuficiente 403', async () => {
  assert.equal((await request(app).post('/noticia/add').send({ titulo: 'x' })).status, 401);
  assert.equal((await request(app).delete(`/campeonato/delete/${ids.campeonato}`)).status, 401);
  assert.equal((await request(app).post('/dcategoriacampeonato/add').send({})).status, 401);
  assert.equal(
    (await request(app).post('/club/add').set('Authorization', `Bearer ${tokenDelegado}`).send({ nombre: 'Nuevo', comunidad: 'X' })).status,
    403
  );
});

test('delegado: inscribe su equipo en su gestión, lo arma y solicita; el comité aprueba', async () => {
  const otro = await request(app).post('/equipo/add').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[1], id_contempla: ids.contempla });
  assert.equal(otro.status, 403);
  // otra gestión: no puede
  await db("UPDATE user SET gestion=2025 WHERE email='dele@iyt.bo'");
  const gest = await request(app).post('/equipo/add').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla });
  assert.equal(gest.status, 403);
  assert.match(gest.body.message, /gestión 2025/);
  await db("UPDATE user SET gestion=2026 WHERE email='dele@iyt.bo'");

  const r = await request(app).post('/equipo/add').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, numero_sorteo: 1 });
  assert.equal(r.status, 200);
  const [e] = await db('SELECT estado FROM equipo WHERE id_club=?', [ids.clubs[0]]);
  assert.equal(e.estado, 'borrador');
  // sin jugadores no puede solicitar
  const vacio = await request(app).post('/equipo/solicitar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla });
  assert.equal(vacio.status, 400);
});

test('jugadores del equipo: solo de su club y sin duplicar en la categoría', async () => {
  const ok = await request(app).post('/equipojugador/add').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, ci: '111' });
  assert.equal(ok.status, 200);
  const ajeno = await request(app).post('/equipojugador/add').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, ci: '222' });
  assert.equal(ajeno.status, 400);

  await request(app).post('/equipo/solicitar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla }).expect(200);
  // solicitado: el delegado ya no puede cambiar jugadores
  const bloqueado = await request(app).delete(`/equipojugador/delete/${ids.clubs[0]}/${ids.contempla}/111`).set('Authorization', `Bearer ${tokenDelegado}`);
  assert.equal(bloqueado.status, 400);
  // cancela la solicitud (campeonato en inscripciones): vuelve a borrador y puede quitar/agregar jugadores
  await request(app).post('/equipo/cancelar').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla }).expect(403); // solo el delegado
  await request(app).post('/equipo/cancelar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla }).expect(200);
  assert.equal((await db('SELECT estado FROM equipo WHERE id_club=?', [ids.clubs[0]]))[0].estado, 'borrador');
  await request(app).delete(`/equipojugador/delete/${ids.clubs[0]}/${ids.contempla}/111`).set('Authorization', `Bearer ${tokenDelegado}`).expect(200);
  await request(app).post('/equipojugador/add').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, ci: '111' }).expect(200);
  // ya en borrador no hay nada que cancelar
  await request(app).post('/equipo/cancelar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla }).expect(400);
  await request(app).post('/equipo/solicitar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla }).expect(200);
  // con el campeonato en desarrollo ya no se puede cancelar
  await db("UPDATE campeonato SET estado='desarrollo' WHERE id=?", [ids.campeonato]);
  await request(app).post('/equipo/cancelar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla }).expect(400);
  await db("UPDATE campeonato SET estado='inscripciones' WHERE id=?", [ids.campeonato]);
  // el delegado no puede aprobarse a sí mismo
  await request(app).patch('/equipo/revisar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, estado: 'aprobado' }).expect(403);
  const comite = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  const pend = await request(app).get('/equipo/solicitudes').set('Authorization', `Bearer ${comite}`);
  assert.equal(pend.body.length, 1);
  // observar exige comentario
  await request(app).patch('/equipo/revisar').set('Authorization', `Bearer ${comite}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, estado: 'observado' }).expect(400);
  await request(app).patch('/equipo/revisar').set('Authorization', `Bearer ${comite}`)
    .send({ id_club: ids.clubs[0], id_contempla: ids.contempla, estado: 'aprobado' }).expect(200);
  const [e] = await db('SELECT estado FROM equipo WHERE id_club=?', [ids.clubs[0]]);
  assert.equal(e.estado, 'aprobado');
});

test('fixture, resultado, tabla de posiciones y medallero', async () => {
  for (const [i, club] of [ids.clubs[1], ids.clubs[2]].entries()) {
    const r = await request(app).post('/equipo/add').set('Authorization', `Bearer ${tokenAdmin}`)
      .send({ id_club: club, id_contempla: ids.contempla, numero_sorteo: i + 2 });
    assert.equal(r.status, 200);
  }
  const fx = await request(app).post('/partido/add_fixture').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_contempla: ids.contempla, id_serie: 0 });
  assert.equal(fx.status, 200, fx.text);
  const partidos = (await request(app).get(`/partido/get/${ids.contempla}/0`)).body;
  assert.equal(partidos.length, 3); // 3 equipos → 3 partidos, uno descansa en cada fecha
  const repetido = await request(app).post('/partido/add_fixture').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_contempla: ids.contempla, id_serie: 0 });
  assert.equal(repetido.status, 400);

  const p = partidos[0];
  await request(app).patch('/partido/updateResultadoPartido').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_partido: p.id_partido, total_equipo1: 2, total_equipo2: 1 }).expect(200);
  await request(app).patch('/partido/updateStatus').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_partido: p.id_partido, estado: 'Cerrado' }).expect(200);

  const tabla = (await request(app).get(`/partido/tabla/${ids.contempla}`)).body;
  assert.equal(tabla.length, 3);
  assert.equal(tabla[0].id_club, p.id_equipo1);
  assert.equal(tabla[0].pts, 3);
  assert.equal(tabla[0].gf, 2);
  assert.equal(tabla[0].dg, 1);

  await request(app).post('/medallero/registrar').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_contempla: ids.contempla, primero: ids.clubs[0], segundo: ids.clubs[1], tercero: ids.clubs[2] }).expect(200);
  const med = (await request(app).get(`/medallero/campeonato/${ids.campeonato}`)).body;
  assert.equal(med.resumen.length, 3);
  assert.equal(med.resumen[0].oro, 1);
  // delegado no puede registrar medallero
  await request(app).post('/medallero/registrar').set('Authorization', `Bearer ${tokenDelegado}`)
    .send({ id_contempla: ids.contempla, primero: ids.clubs[0] }).expect(403);
});

test('campo de juego: CRUD y programar partido con cancha y árbitro', async () => {
  await request(app).post('/cancha/add').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ nombre: 'Cancha Principal', direccion: 'Plaza', tipo: 'Fútbol' }).expect(200);
  const [c] = await db("SELECT id_cancha FROM cancha WHERE nombre='Cancha Principal'");
  await db("INSERT INTO arbitro (ci,nombre,ap_paterno,ap_materno,estado) VALUES ('999','Pedro','Rojas','Vega','true')");
  const [p] = await db('SELECT id_partido FROM partido LIMIT 1');
  await request(app).patch('/partido/programar').set('Authorization', `Bearer ${tokenAdmin}`)
    .send({ id_partido: p.id_partido, fecha: '2026-12-01', hora: '15:30', id_cancha: c.id_cancha, id_arbitro: '999' }).expect(200);
  const [det] = (await request(app).get(`/partido/getPartido/${p.id_partido}`)).body;
  assert.equal(det.nombre_cancha, 'Cancha Principal');
  assert.equal(det.nombre_arbitro, 'Pedro Rojas Vega');
  assert.equal(det.hora_f, '15:30');
});

test('noticias: se guardan con fecha y la imagen va al servidor de archivos', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const r = await request(app).post('/noticia/add').set('Authorization', `Bearer ${tokenAdmin}`)
    .field('titulo', 'Inauguración').field('descripcion', 'Gran inauguración').field('id_campeonato', String(ids.campeonato))
    .attach('imagen', png, { filename: 'Foto Ñandú.png', contentType: 'image/png' });
  assert.equal(r.status, 200, r.text);
  const [n] = (await request(app).get('/noticia/get')).body;
  assert.ok(n.fecha);
  assert.match(n.imagen, /^\d+-Foto_Nandu\.png$/);
  const img = await request(app).get(`/uploads/img/${n.imagen}`);
  assert.equal(img.status, 200);
  assert.equal(img.headers['content-type'], 'image/png');
  assert.equal(img.body.length, png.length);

  // tipo de archivo no permitido
  const malo = await request(app).post('/noticia/add').set('Authorization', `Bearer ${tokenAdmin}`)
    .field('titulo', 'x').attach('imagen', Buffer.from('MZ'), { filename: 'virus.exe', contentType: 'application/x-msdownload' });
  assert.equal(malo.status, 400);

  // al eliminar la noticia se elimina el archivo
  await request(app).delete(`/noticia/delete/${n.id}`).set('Authorization', `Bearer ${tokenAdmin}`).expect(200);
  assert.equal((await request(app).get(`/uploads/img/${n.imagen}`)).status, 404);
});

test('documentos personales del jugador solo con sesión', async () => {
  const pdf = Buffer.from('%PDF-1.4\n%prueba\n');
  await request(app).patch('/jugador/subir_documento').set('Authorization', `Bearer ${tokenAdmin}`)
    .field('ci', '111').attach('documento', pdf, { filename: 'carnet.pdf', contentType: 'application/pdf' }).expect(200);
  const [j] = await db("SELECT documento FROM jugador WHERE ci='111'");
  assert.equal((await request(app).get(`/uploads/img/${j.documento}`)).status, 401);
  assert.equal((await request(app).get(`/uploads/img/${j.documento}?token=${tokenAdmin}`)).status, 200);
});

test('pase de jugador exige la hoja firmada y cambia el club', async () => {
  const sin = await request(app).post('/pase/add').set('Authorization', `Bearer ${tokenAdmin}`)
    .field('ci', '222').field('id_club_solicitante', String(ids.clubs[2])).field('id_club_solicitado', String(ids.clubs[1]));
  assert.equal(sin.status, 400);
  const pdf = Buffer.from('%PDF-1.4\n%pase\n');
  const r = await request(app).post('/pase/add').set('Authorization', `Bearer ${tokenAdmin}`)
    .field('ci', '222').field('id_club_solicitante', String(ids.clubs[2])).field('id_club_solicitado', String(ids.clubs[1]))
    .field('fecha', '2026-11-13').field('duracion', '2')
    .attach('documento', pdf, { filename: 'pase.pdf', contentType: 'application/pdf' })
    .attach('documentacion', pdf, { filename: 'respaldo.pdf', contentType: 'application/pdf' });
  assert.equal(r.status, 200, r.text);
  // el jugador cambia de club recién con el visto bueno del comité disciplinario
  assert.equal((await db("SELECT clubId FROM jugador WHERE ci='222'"))[0].clubId, ids.clubs[1]);
  const [pd] = await db("SELECT id_pase, estado FROM pase_jugador WHERE ci='222'");
  assert.equal(pd.estado, 'aprobado_tecnico');
  await request(app).patch(`/pase/revisar-final/${pd.id_pase}`).set('Authorization', `Bearer ${await tokenDe('disc@iyt.bo')}`)
    .send({ decision: 'aceptar' }).expect(200);
  const [j] = await db("SELECT clubId FROM jugador WHERE ci='222'");
  assert.equal(j.clubId, ids.clubs[2]);
  const lista = (await request(app).get('/pase/get').set('Authorization', `Bearer ${tokenAdmin}`)).body;
  assert.equal(lista.length, 1);
  assert.equal(lista[0].duracion, '2');
  assert.equal(lista[0].duracion_texto, '2 gestiones');
  assert.equal(lista[0].gestion_inicio, 2026); // gestión del campeonato en inscripciones
  assert.equal(lista[0].hasta_gestion, 2027);
  assert.ok(lista[0].documentacion);
  // la documentación del pase es privada: sin sesión no se entrega
  await request(app).get(`/uploads/img/${lista[0].documentacion}`).expect(401);
});

test('renovar sesión y cambiar contraseña', async () => {
  const r = await request(app).post('/user/refresh').set('Authorization', `Bearer ${tokenDelegado}`);
  assert.equal(r.status, 200);
  assert.ok(r.body.token);
  tokenDelegado = r.body.token;
  await request(app).post('/user/changePassword').set('Authorization', `Bearer ${r.body.token}`)
    .send({ oldPassword: 'clave123', newPassword: 'nueva456' }).expect(200);
  await request(app).post('/user/login').send({ email: 'dele@iyt.bo', password: 'nueva456' }).expect(200);
});

test('recuperar contraseña con enlace de un solo uso', async () => {
  await request(app).post('/user/forgotPassword').send({ email: 'admin@iyt.bo' }).expect(200);
  const [u] = await db("SELECT reset_token FROM user WHERE email='admin@iyt.bo'");
  assert.ok(u.reset_token);
  // simular el token: lo fijamos a un valor conocido
  const crypto = require('crypto');
  const token = 'a'.repeat(64);
  await db("UPDATE user SET reset_token=? WHERE email='admin@iyt.bo'", [crypto.createHash('sha256').update(token).digest('hex')]);
  await request(app).post('/user/resetPassword').send({ token, password: 'recuperada1' }).expect(200);
  await request(app).post('/user/resetPassword').send({ token, password: 'otra1234' }).expect(400);
  await request(app).post('/user/login').send({ email: 'admin@iyt.bo', password: 'recuperada1' }).expect(200);
});

test('los errores de base de datos no exponen detalles internos', async () => {
  const r = await request(app).post('/categoria/add').set('Authorization', `Bearer ${tokenAdmin}`).send({ nombre: 'x'.repeat(400) });
  assert.ok([400, 500].includes(r.status));
  assert.ok(!JSON.stringify(r.body).includes('sqlMessage'));
});

test('delegado: solicitud de alta de jugador → comité observa → corrige → comité acepta', async () => {
  const foto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const r = await request(app).post('/solicitudjugador/alta').set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .field('ci', '7770001').field('nombre', 'Ana').field('ap_paterno', 'Quispe').field('ap_materno', '')
    .field('fecha_nacimiento', '2002-03-04').field('sexo', 'Femenino').field('id_club', String(ids.clubs[2]))
    .attach('foto', foto, { filename: 'ana.png', contentType: 'image/png' });
  assert.equal(r.status, 200, r.text);
  const [sol] = await db("SELECT * FROM jugador_solicitud WHERE ci='7770001'");
  assert.equal(sol.estado, 'borrador');
  assert.equal(sol.id_club, ids.clubs[0]); // el club lo pone el sistema, no el delegado
  assert.equal((await db("SELECT ci FROM jugador WHERE ci='7770001'")).length, 0); // aún no está en la lista oficial
  // otro delegado no la ve ni la toca
  const t2 = (await request(app).post('/user/login').send({ email: 'dele2@iyt.bo', password: 'clave123' })).body.token;
  assert.equal((await request(app).get('/solicitudjugador/get').set('Authorization', `Bearer ${t2}`)).body.length, 0);
  await request(app).patch(`/solicitudjugador/solicitar/${sol.id}`).set('Authorization', `Bearer ${t2}`).expect(403);
  // la foto pendiente no es pública
  assert.equal((await request(app).get(`/uploads/img/${sol.foto}`)).status, 401);

  await request(app).patch(`/solicitudjugador/solicitar/${sol.id}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`).expect(200);
  const comite = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  await request(app).patch(`/solicitudjugador/revisar/${sol.id}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .send({ decision: 'aceptar' }).expect(403);
  await request(app).patch(`/solicitudjugador/revisar/${sol.id}`).set('Authorization', `Bearer ${comite}`)
    .send({ decision: 'observar', observacion: 'Falta la foto del carnet' }).expect(200);
  const lista = (await request(app).get('/solicitudjugador/get').set('Authorization', `Bearer ${tokenDelegadoActual()}`)).body;
  assert.equal(lista[0].estado, 'observado');
  assert.equal(lista[0].observacion, 'Falta la foto del carnet');

  const pdf = Buffer.from('%PDF-1.4\n%carnet\n');
  await request(app).patch(`/solicitudjugador/update/${sol.id}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .field('ap_materno', 'Mamani').attach('documento', pdf, { filename: 'carnet.pdf', contentType: 'application/pdf' }).expect(200);
  await request(app).patch(`/solicitudjugador/solicitar/${sol.id}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`).expect(200);
  await request(app).patch(`/solicitudjugador/revisar/${sol.id}`).set('Authorization', `Bearer ${comite}`)
    .send({ decision: 'aceptar' }).expect(200);
  // falta el visto bueno del comité disciplinario: todavía no está en la lista oficial
  assert.equal((await db("SELECT estado FROM jugador_solicitud WHERE id=?", [sol.id]))[0].estado, 'aprobado_tecnico');
  assert.equal((await db("SELECT ci FROM jugador WHERE ci='7770001'")).length, 0);
  const disc = await tokenDe('disc@iyt.bo');
  // el comité técnico y el delegado no dan el visto bueno final; el disciplinario no revisa en lugar del técnico
  await request(app).patch(`/solicitudjugador/revisar-final/${sol.id}`).set('Authorization', `Bearer ${comite}`).send({ decision: 'aceptar' }).expect(403);
  await request(app).patch(`/solicitudjugador/revisar-final/${sol.id}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`).send({ decision: 'aceptar' }).expect(403);
  await request(app).patch(`/solicitudjugador/revisar/${sol.id}`).set('Authorization', `Bearer ${disc}`).send({ decision: 'aceptar' }).expect(403);
  // el disciplinario ve las solicitudes
  assert.equal((await request(app).get('/solicitudjugador/get').set('Authorization', `Bearer ${disc}`)).status, 200);
  await request(app).patch(`/solicitudjugador/revisar-final/${sol.id}`).set('Authorization', `Bearer ${disc}`)
    .send({ decision: 'aceptar' }).expect(200);
  const [j] = await db("SELECT * FROM jugador WHERE ci='7770001'");
  assert.equal(j.clubId, ids.clubs[0]);
  assert.equal(j.ap_materno, 'MAMANI');
  assert.equal(j.status, 'true');
  assert.ok(j.documento);
});

test('delegado: actualización de jugador (no cambia CI ni club) y solo se aplica al aceptar', async () => {
  const r = await request(app).post('/solicitudjugador/actualizacion').set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .field('ci', '7770001').field('nombre', 'Ana María').field('id_club', String(ids.clubs[2])).field('enviar', 'true');
  assert.equal(r.status, 200, r.text);
  assert.equal((await db("SELECT nombre FROM jugador WHERE ci='7770001'"))[0].nombre, 'ANA'); // todavía no cambia
  // jugador de otro club: no
  const ajeno = await request(app).post('/solicitudjugador/actualizacion').set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .field('ci', '222').field('nombre', 'X');
  assert.equal(ajeno.status, 403);
  // el delegado no puede eliminar jugadores
  await request(app).delete('/jugador/delete/7770001').set('Authorization', `Bearer ${tokenDelegadoActual()}`).expect(403);
  // y solo ve los de su club
  const lista = (await request(app).get('/jugador/get').set('Authorization', `Bearer ${tokenDelegadoActual()}`)).body;
  assert.ok(lista.length > 0 && lista.every((x) => x.clubId === ids.clubs[0]));

  const comite = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  await request(app).patch(`/solicitudjugador/revisar/${r.body.id}`).set('Authorization', `Bearer ${comite}`)
    .send({ decision: 'aceptar' }).expect(200);
  assert.equal((await db("SELECT nombre FROM jugador WHERE ci='7770001'"))[0].nombre, 'ANA'); // falta el visto bueno
  // el disciplinario observa: vuelve al delegado con el comentario
  const disc = await tokenDe('disc@iyt.bo');
  await request(app).patch(`/solicitudjugador/revisar-final/${r.body.id}`).set('Authorization', `Bearer ${disc}`)
    .send({ decision: 'observar', observacion: 'Revise el nombre' }).expect(200);
  const [obs] = await db('SELECT estado, observacion FROM jugador_solicitud WHERE id=?', [r.body.id]);
  assert.equal(obs.estado, 'observado');
  assert.match(obs.observacion, /comité disciplinario: Revise el nombre/);
  await request(app).patch(`/solicitudjugador/solicitar/${r.body.id}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`).expect(200);
  await request(app).patch(`/solicitudjugador/revisar/${r.body.id}`).set('Authorization', `Bearer ${comite}`)
    .send({ decision: 'aceptar' }).expect(200);
  await request(app).patch(`/solicitudjugador/revisar-final/${r.body.id}`).set('Authorization', `Bearer ${disc}`)
    .send({ decision: 'aceptar' }).expect(200);
  const [j] = await db("SELECT nombre, clubId FROM jugador WHERE ci='7770001'");
  assert.equal(j.nombre, 'ANA MARÍA');
  assert.equal(j.clubId, ids.clubs[0]);
});

test('pase en 3 pasos: destino solicita con hoja de pase, comité técnico aprueba, disciplinario da el visto bueno', async () => {
  const t2 = (await request(app).post('/user/login').send({ email: 'dele2@iyt.bo', password: 'clave123' })).body.token; // club 2 (destino)
  const comite = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  const busca = await request(app).get('/pase/buscarJugador/7770001').set('Authorization', `Bearer ${t2}`);
  assert.equal(busca.status, 200);
  assert.equal(busca.body.fecha_nacimiento, undefined);

  const hoja = Buffer.from('%PDF-1.4\n%hoja\n');
  const H = (r) => r.attach('documento', hoja, { filename: 'hoja.pdf', contentType: 'application/pdf' });
  // la hoja de pase es obligatoria
  const sinHoja = await request(app).post('/pase/solicitar').set('Authorization', `Bearer ${t2}`).field('ci', '7770001').field('duracion', '1');
  assert.equal(sinHoja.status, 400);
  assert.match(sinHoja.body.message, /hoja de pase/);
  // la duración es obligatoria y el pase definitivo exige motivo
  const sinDuracion = await request(app).post('/pase/solicitar').set('Authorization', `Bearer ${t2}`).field('ci', '7770001');
  assert.equal(sinDuracion.status, 400);
  assert.match(sinDuracion.body.message, /duración/);
  const sinMotivo = await request(app).post('/pase/solicitar').set('Authorization', `Bearer ${t2}`).field('ci', '7770001').field('duracion', 'definitivo');
  assert.equal(sinMotivo.status, 400);
  assert.match(sinMotivo.body.message, /motivo/);
  await H(request(app).post('/pase/solicitar').set('Authorization', `Bearer ${t2}`).field('ci', '7770001')
    .field('duracion', 'definitivo').field('motivo', 'Cambio de residencia a la comunidad')).expect(200);
  await H(request(app).post('/pase/solicitar').set('Authorization', `Bearer ${t2}`).field('ci', '7770001').field('duracion', '1')).expect(400); // ya en trámite
  const [p] = await db("SELECT * FROM pase_jugador WHERE ci='7770001'");
  assert.equal(p.estado, 'solicitado');
  assert.equal(p.duracion, 'definitivo');
  assert.equal(p.motivo, 'Cambio de residencia a la comunidad');
  assert.equal(p.id_club_solicitado, ids.clubs[0]);
  assert.ok(p.documento); // hoja de pase guardada
  // el club de origen ya no interviene
  await request(app).patch(`/pase/responder/${p.id_pase}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`).field('decision', 'aceptar').expect(400);
  // el delegado no puede dar la aprobación final
  await request(app).patch(`/pase/revisar/${p.id_pase}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`).send({ decision: 'aprobar' }).expect(403);
  await request(app).patch(`/pase/revisar/${p.id_pase}`).set('Authorization', `Bearer ${comite}`).send({ decision: 'aprobar' }).expect(200);
  assert.equal((await db("SELECT clubId FROM jugador WHERE ci='7770001'"))[0].clubId, ids.clubs[0]); // falta el visto bueno
  // ya aprobado por el comité técnico: el club no puede anularlo
  await request(app).patch(`/pase/anular/${p.id_pase}`).set('Authorization', `Bearer ${t2}`).expect(400);
  const disc = await tokenDe('disc@iyt.bo');
  // observado por el disciplinario: vuelve al comité técnico
  await request(app).patch(`/pase/revisar-final/${p.id_pase}`).set('Authorization', `Bearer ${disc}`)
    .send({ decision: 'observar', observacion: 'Falta la firma del club de origen' }).expect(200);
  assert.equal((await db('SELECT estado FROM pase_jugador WHERE id_pase=?', [p.id_pase]))[0].estado, 'solicitado');
  await request(app).patch(`/pase/revisar/${p.id_pase}`).set('Authorization', `Bearer ${comite}`).send({ decision: 'aprobar' }).expect(200);
  await request(app).patch(`/pase/revisar-final/${p.id_pase}`).set('Authorization', `Bearer ${disc}`).send({ decision: 'aceptar' }).expect(200);
  assert.equal((await db("SELECT clubId FROM jugador WHERE ci='7770001'"))[0].clubId, ids.clubs[1]);
  // los pases definitivos no tienen gestión de regreso
  assert.equal((await db('SELECT gestion_fin FROM pase_jugador WHERE id_pase=?', [p.id_pase]))[0].gestion_fin, null);
  // cada delegado ve solo los pases de su club
  const otros = (await request(app).get('/pase/get').set('Authorization', `Bearer ${t2}`)).body;
  assert.ok(otros.every((x) => [x.id_club_solicitante, x.id_club_solicitado].includes(ids.clubs[1])));
});

test('campos de juego: el delegado los ve pero no los modifica', async () => {
  assert.equal((await request(app).get('/cancha/get').set('Authorization', `Bearer ${tokenDelegadoActual()}`)).status, 200);
  await request(app).post('/cancha/add').set('Authorization', `Bearer ${tokenDelegadoActual()}`).send({ nombre: 'X' }).expect(403);
});

test('comité técnico: crea, edita y activa delegados, pero no otros roles ni elimina', async () => {
  const comite = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  const C = (r) => r.set('Authorization', `Bearer ${comite}`);
  // crear delegado: queda activo, con club y gestión
  await C(request(app).post('/user/signup')).send({ name: 'Nuevo Delegado', primer_apellido: 'Choque', email: 'nd@iyt.bo', password: 'secreto1', role: 'delegado', clubId: ids.clubs[2], gestion: 2026 }).expect(200);
  const [nd] = await db("SELECT id, role, status, id_club, gestion FROM user WHERE email='nd@iyt.bo'");
  assert.deepEqual([nd.role, nd.status, nd.id_club, nd.gestion], ['delegado', 'true', ids.clubs[2], 2026]);
  // no puede crear otros roles ni delegados sin club
  await C(request(app).post('/user/signup')).send({ name: 'Otro Admin', primer_apellido: 'Quispe', email: 'oa@iyt.bo', password: 'secreto1', role: 'admin' }).expect(403);
  await C(request(app).post('/user/signup')).send({ name: 'Sin Club', primer_apellido: 'Flores', email: 'sc@iyt.bo', password: 'secreto1', role: 'delegado' }).expect(400);
  // la lista solo muestra delegados
  const lista = (await C(request(app).get('/user/get'))).body;
  assert.ok(lista.length > 0 && lista.every((u) => ['delegado', 'user'].includes(u.role)));
  // editar delegado (gestión) sí; convertirlo en admin no; editar al administrador no
  // el comité asigna siempre su propia gestión (2026), aunque envíe otra
  await C(request(app).patch('/user/update')).send({ id: nd.id, name: 'Nuevo Delegado', primer_apellido: 'Choque', email: 'nd@iyt.bo', role: 'delegado', clubId: ids.clubs[2], gestion: 2027 }).expect(200);
  assert.equal((await db('SELECT gestion FROM user WHERE id=?', [nd.id]))[0].gestion, 2026);
  await C(request(app).patch('/user/update')).send({ id: nd.id, name: 'Nuevo Delegado', primer_apellido: 'Choque', email: 'nd@iyt.bo', role: 'admin', clubId: ids.clubs[2] }).expect(403);
  const [adm] = await db("SELECT id FROM user WHERE email='admin@iyt.bo'");
  await C(request(app).patch('/user/update')).send({ id: adm.id, name: 'Hack', email: 'admin@iyt.bo', role: 'admin' }).expect(403);
  // activar/desactivar delegados sí; al administrador no
  await C(request(app).patch('/user/updateStatus')).send({ id: nd.id, status: 'false' }).expect(200);
  await C(request(app).patch('/user/updateStatus')).send({ id: adm.id, status: 'false' }).expect(403);
  // eliminar: solo el administrador
  await C(request(app).delete(`/user/delete/${nd.id}`)).expect(403);
});

test('club con logo y foto de jugador desde la lista', async () => {
  const A = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a50000000049454e44ae426082', 'hex');
  // registrar club con logo (multipart)
  await A(request(app).post('/club/add')).field('nombre', 'Club Logo').field('comunidad', 'Chite')
    .attach('logo', png, { filename: 'escudo.png', contentType: 'image/png' }).expect(200);
  const [club] = await db("SELECT id, logo FROM club WHERE nombre='Club Logo'");
  assert.ok(club.logo && club.logo.endsWith('.png'));
  assert.equal((await request(app).get(`/uploads/img/${club.logo}`)).status, 200);
  // miniatura para listas: más liviana, en WEBP, y la segunda vez sale del servidor de archivos
  const mini = await request(app).get(`/uploads/img/${club.logo}?ancho=128`).expect(200);
  assert.equal(mini.headers['content-type'], 'image/webp');
  assert.equal((await request(app).get(`/uploads/img/${club.logo}?ancho=128`)).headers['content-type'], 'image/webp');
  // un ancho no permitido entrega el original
  assert.equal((await request(app).get(`/uploads/img/${club.logo}?ancho=999`)).headers['content-type'], 'image/png');
  // la lista de jugadores trae la comunidad del club
  const lista = (await A(request(app).get('/jugador/get'))).body;
  assert.ok(lista.length && lista.every((j) => 'ComunidadClub' in j));
  // cambiar solo la foto
  const r = await A(request(app).patch('/jugador/foto/111')).attach('foto', png, { filename: 'cara.png', contentType: 'image/png' }).expect(200);
  const [j] = await db("SELECT foto FROM jugador WHERE ci='111'");
  assert.equal(j.foto, r.body.foto);
  // no acepta PDF como foto ni jugador inexistente (la foto del delegado se prueba aparte)
  await A(request(app).patch('/jugador/foto/111')).attach('foto', Buffer.from('%PDF-1.4'), { filename: 'x.pdf', contentType: 'application/pdf' }).expect(400);
  await A(request(app).patch('/jugador/foto/no-existe')).attach('foto', png, { filename: 'a.png', contentType: 'image/png' }).expect(404);
});

test('generar fixture con fecha de inicio y hora opcionales', async () => {
  const A = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
  const [cat] = await db('SELECT id FROM contempla ORDER BY id LIMIT 1');
  await A(request(app).delete(`/partido/delete/${cat.id}`));
  await A(request(app).post('/partido/add_fixture')).send({ id_contempla: cat.id, id_serie: 0, hora: '25:00' }).expect(400);
  await A(request(app).post('/partido/add_fixture')).send({ id_contempla: cat.id, id_serie: 0, fecha_inicio: '2026-12-06', dias_entre_fechas: 7, hora: '15:30' }).expect(200);
  const p = (await request(app).get(`/partido/get/${cat.id}/0`)).body;
  assert.ok(p.length > 0);
  assert.ok(p.every((x) => x.hora_f === '15:30' && x.logo1 !== undefined));
  assert.equal((await request(app).get(`/partido/get/${cat.id}/todas`)).body.length, p.length);
  assert.equal(p.find((x) => x.ronda === 1).fecha_f, '06-12-2026');
  if (p.some((x) => x.ronda === 2)) assert.equal(p.find((x) => x.ronda === 2).fecha_f, '13-12-2026');
  // sin fecha ni hora también funciona
  await A(request(app).delete(`/partido/delete/${cat.id}`)).expect(200);
  await A(request(app).post('/partido/add_fixture')).send({ id_contempla: cat.id, id_serie: 0 }).expect(200);
  const q = (await request(app).get(`/partido/get/${cat.id}/0`)).body;
  assert.ok(q.every((x) => x.fecha_f === null && x.hora_f === null));
});

test('campeonato con comunidad y club anfitrión y número romano (para los carnets)', async () => {
  const A = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
  const base = { nombre_campeonato: 'Campeonato Romano', fecha_inicio: '2026-11-01', fecha_fin: '2026-12-20', gestion: 2026 };
  await A(request(app).post('/campeonato/add')).field({ ...base, numero_romano: 'XXA', comunidad_anfitriona: 'Chite' }).expect(400);
  await A(request(app).post('/campeonato/add')).field({ ...base, numero_romano: 'xxi', comunidad_anfitriona: 'Yareta', id_club_anfitrion: String(ids.clubs[0]) }).expect(200);
  const [c] = await db("SELECT id, numero_romano, comunidad_anfitriona, id_club_anfitrion FROM campeonato WHERE nombre_campeonato='Campeonato Romano'");
  assert.deepEqual([c.numero_romano, c.comunidad_anfitriona, c.id_club_anfitrion], ['XXI', 'Yareta', ids.clubs[0]]);
  const lista = (await request(app).get('/campeonato/get')).body;
  const l = lista.find((x) => x.id === c.id);
  assert.equal(l.club_anfitrion, 'Aurora');
  // actualizar: sin club anfitrión
  await A(request(app).patch('/campeonato/update')).field({ ...base, id: String(c.id), nombre_conv: '', numero_romano: 'XXII', comunidad_anfitriona: 'Chite', id_club_anfitrion: '' }).expect(200);
  const [c2] = await db('SELECT numero_romano, comunidad_anfitriona, id_club_anfitrion FROM campeonato WHERE id=?', [c.id]);
  assert.deepEqual([c2.numero_romano, c2.comunidad_anfitriona, c2.id_club_anfitrion], ['XXII', 'Chite', null]);
  // la categoría trae los datos del carnet
  const [cat] = await db('SELECT id FROM contempla ORDER BY id LIMIT 1');
  const d = (await request(app).get(`/dcategoriacampeonato/getById/${cat.id}`)).body;
  assert.ok('numero_romano' in d && 'logo_club_anfitrion' in d);
});

test('delegado y comité pueden corregir una solicitud enviada antes de que el comité la revise', async () => {
  const D = (r) => r.set('Authorization', `Bearer ${tokenDelegadoActual()}`);
  const A = (r) => r.set('Authorization', `Bearer ${tokenAdmin}`);
  const alta = await D(request(app).post('/solicitudjugador/alta')).field({
    ci: '8880001', nombre: 'Jaun', ap_paterno: 'Quispe', ap_materno: 'Mamani', fecha_nacimiento: '2001-02-03', sexo: 'Masculino',
  }).expect(200);
  const id = alta.body.id;
  await D(request(app).patch(`/solicitudjugador/solicitar/${id}`)).expect(200);
  // ya enviada (pendiente): el delegado todavía puede corregirla y se registra la fecha de actualización
  await D(request(app).patch(`/solicitudjugador/update/${id}`)).field({ nombre: 'Juann' })
    .attach('documento', Buffer.from('%PDF-1.4\n%doc\n'), { filename: 'docs.pdf', contentType: 'application/pdf' }).expect(200);
  const [act] = await db('SELECT estado, nombre, documento, fecha_actualizacion FROM jugador_solicitud WHERE id=?', [id]);
  assert.deepEqual([act.estado, act.nombre], ['pendiente', 'JUANN']);
  assert.ok(act.documento && act.fecha_actualizacion);
  const lista = (await D(request(app).get('/solicitudjugador/get'))).body.find((x) => x.id === id);
  assert.ok(lista.fecha_solicitud_f && lista.fecha_actualizacion_f);
  // el comité también puede corregirla
  await A(request(app).patch(`/solicitudjugador/update/${id}`)).field({ nombre: 'Juan' }).expect(200);
  await A(request(app).patch(`/solicitudjugador/revisar/${id}`)).send({ decision: 'aceptar' }).expect(200);
  // aprobada por el comité técnico: el delegado ya no puede modificarla
  await D(request(app).patch(`/solicitudjugador/update/${id}`)).field({ nombre: 'Otro' }).expect(400);
  // el administrador también puede dar el visto bueno final
  await A(request(app).patch(`/solicitudjugador/revisar-final/${id}`)).send({ decision: 'aceptar' }).expect(200);
  const [j] = await db("SELECT nombre FROM jugador WHERE ci='8880001'");
  assert.equal(j.nombre, 'JUAN');
});

test('comité técnico: modifica solo los campeonatos de su gestión; los demás son de consulta', async () => {
  const C = (r) => r.set('Authorization', `Bearer ${(comiteToken)}`);
  const comiteToken = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  const otro = (await db("INSERT INTO campeonato (nombre_campeonato, gestion, status) VALUES ('Campeonato 2025', 2025, 'true')")).insertId;
  const catOtro = (await db('INSERT INTO contempla (id_campeonato, id_disciplina, id_categoria, genero, sistema_de_juego, estado) VALUES (?,?,?,?,?,?)',
    [otro, ids.disciplina, ids.categoria, 'Masculino', 'todos contra todos', 'true'])).insertId;
  const [catPropia] = await db('SELECT id FROM contempla WHERE id_campeonato=? LIMIT 1', [ids.campeonato]);

  // otra gestión: todo bloqueado, pero se puede ver
  await C(request(app).patch('/campeonato/updateStatus')).send({ id: otro, status: 'false' }).expect(403);
  await C(request(app).patch('/campeonato/update')).field({ id: String(otro), nombre_campeonato: 'X', fecha_inicio: '2025-01-01', fecha_fin: '2025-02-01', gestion: '2025', nombre_conv: '' }).expect(403);
  await C(request(app).post('/campeonato/add')).field({ nombre_campeonato: 'Nuevo 2025', fecha_inicio: '2025-01-01', fecha_fin: '2025-02-01', gestion: '2025' }).expect(403);
  await C(request(app).post('/dcategoriacampeonato/add')).send({ id_campeonato: otro, id_disciplina: ids.disciplina, id_categoria: ids.categoria, genero: 'Femenino' }).expect(403);
  await C(request(app).post('/partido/add_fixture')).send({ id_contempla: catOtro, id_serie: 0 }).expect(403);
  await C(request(app).post('/medallero/registrar')).send({ id_contempla: catOtro, primero: ids.clubs[0] }).expect(403);
  assert.equal((await C(request(app).get('/campeonato/get'))).status, 200);
  // tampoco puede mover su campeonato a otra gestión
  await C(request(app).patch('/campeonato/update')).field({ id: String(ids.campeonato), nombre_campeonato: 'XX Campeonato', fecha_inicio: '2026-01-01', fecha_fin: '2026-02-01', gestion: '2025', nombre_conv: '' }).expect(403);

  // su gestión: permitido
  await C(request(app).patch('/campeonato/updateStatus')).send({ id: ids.campeonato, status: 'true' }).expect(200);
  await C(request(app).patch('/dcategoriacampeonato/updateStatus')).send({ id: catPropia.id, status: 'true' }).expect(200);
  // el administrador no tiene restricción
  await request(app).patch('/campeonato/updateStatus').set('Authorization', `Bearer ${tokenAdmin}`).send({ id: otro, status: 'false' }).expect(200);
  // sin gestión asignada no puede modificar
  await db("UPDATE user SET gestion=NULL WHERE email='comite@iyt.bo'");
  const r = await C(request(app).patch('/campeonato/updateStatus')).send({ id: ids.campeonato, status: 'true' }).expect(403);
  assert.match(r.body.message, /gestión asignada/);
  await db("UPDATE user SET gestion=2026 WHERE email='comite@iyt.bo'");
});

test('bitácora: registra acciones, inicios de sesión y reportes; solo el administrador la consulta', async () => {
  const espera = () => new Promise((r) => setTimeout(r, 150));
  await request(app).post('/user/login').send({ email: 'admin@iyt.bo', password: 'incorrecta' }).expect(401);
  await request(app).patch('/campeonato/updateStatus').set('Authorization', `Bearer ${tokenAdmin}`).send({ id: ids.campeonato, status: 'true' }).expect(200);
  await request(app).post('/bitacora/reporte').set('Authorization', `Bearer ${tokenDelegadoActual()}`).send({ reporte: 'Carnets FUTBOL LIBRE' }).expect(200);
  await espera();
  const r = await request(app).get('/bitacora?tamano=500').set('Authorization', `Bearer ${tokenAdmin}`).expect(200);
  const f = r.body.filas;
  const login = f.find((x) => x.accion === 'Iniciar sesión' && x.resultado === 'error');
  assert.ok(login && login.usuario === 'admin@iyt.bo' && !login.detalle.includes('incorrecta'), 'login fallido registrado sin la contraseña');
  assert.ok(f.some((x) => x.modulo === 'Campeonatos' && x.accion === 'Activar / desactivar' && x.rol === 'admin'));
  assert.ok(f.some((x) => x.accion === 'Generar reporte: Carnets FUTBOL LIBRE' && ['user', 'delegado'].includes(x.rol)));
  // filtros
  const solo = (await request(app).get('/bitacora?modulo=Campeonatos').set('Authorization', `Bearer ${tokenAdmin}`)).body;
  assert.ok(solo.total >= 1 && solo.filas.every((x) => x.modulo === 'Campeonatos'));
  await request(app).get('/bitacora').set('Authorization', `Bearer ${tokenDelegadoActual()}`).expect(403);
});

test('presidente: consulta los módulos del comité pero no modifica; disciplinas y categorías solo las edita el administrador', async () => {
  await db("INSERT INTO user (name,email,password,status,role,gestion) VALUES ('Presi','presi@iyt.bo','clave123','true','presidente',2026)");
  const P = (await request(app).post('/user/login').send({ email: 'presi@iyt.bo', password: 'clave123' })).body.token;
  const C = (await request(app).post('/user/login').send({ email: 'comite@iyt.bo', password: 'clave123' })).body.token;
  const conP = (r) => r.set('Authorization', `Bearer ${P}`);
  await conP(request(app).get('/equipo/solicitudes')).expect(200);
  await conP(request(app).get('/solicitudjugador/get')).expect(200);
  const usuarios = (await conP(request(app).get('/user/get')).expect(200)).body;
  assert.ok(usuarios.every((u) => ['delegado', 'user'].includes(u.role)));
  await conP(request(app).get('/jugador/get')).expect(200);
  await conP(request(app).patch('/campeonato/updateStatus')).send({ id: ids.campeonato, status: 'true' }).expect(403);
  await conP(request(app).post('/club/add')).send({ nombre: 'X', comunidad: 'Y' }).expect(403);
  await conP(request(app).post('/partido/add_fixture')).send({ id_contempla: 1 }).expect(403);
  // comité técnico: ve disciplinas y categorías pero no las modifica
  await request(app).get('/disciplina/get').set('Authorization', `Bearer ${C}`).expect(200);
  await request(app).post('/disciplina/add').set('Authorization', `Bearer ${C}`).send({ nombre: 'Voley' }).expect(403);
  await request(app).post('/categoria/add').set('Authorization', `Bearer ${C}`).send({ nombre: 'Sub 20' }).expect(403);
});

test('estados del campeonato y regreso del jugador al cumplir las gestiones del pase', async () => {
  const comite = await tokenDe('comite@iyt.bo');
  const disc = await tokenDe('disc@iyt.bo');
  const C = (r) => r.set('Authorization', `Bearer ${comite}`);
  await C(request(app).patch('/campeonato/estado')).send({ id: ids.campeonato, estado: 'otro' }).expect(400);
  await request(app).patch('/campeonato/estado').set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .send({ id: ids.campeonato, estado: 'desarrollo' }).expect(403);
  await C(request(app).patch('/campeonato/estado')).send({ id: ids.campeonato, estado: 'desarrollo' }).expect(200);
  const camp = (await request(app).get('/campeonato/get')).body.find((c) => c.id === ids.campeonato);
  assert.equal(camp.estado, 'desarrollo');

  // pase por 1 gestión: el jugador 111 pasa del club 0 al club 2
  const [j0] = await db("SELECT clubId FROM jugador WHERE ci='111'");
  const origen = j0.clubId;
  const destino = ids.clubs.find((c) => c !== origen);
  const pdf = Buffer.from('%PDF-1.4\n%pase\n');
  await C(request(app).post('/pase/add')).field('ci', '111').field('id_club_solicitante', String(destino))
    .field('id_club_solicitado', String(origen)).field('duracion', '1')
    .attach('documento', pdf, { filename: 'pase.pdf', contentType: 'application/pdf' }).expect(200);
  const [p] = await db("SELECT id_pase FROM pase_jugador WHERE ci='111' ORDER BY id_pase DESC LIMIT 1");
  await request(app).patch(`/pase/revisar-final/${p.id_pase}`).set('Authorization', `Bearer ${disc}`).send({ decision: 'aceptar' }).expect(200);
  const [ap] = await db('SELECT estado, gestion_inicio, gestion_fin FROM pase_jugador WHERE id_pase=?', [p.id_pase]);
  assert.deepEqual([ap.estado, ap.gestion_inicio, ap.gestion_fin], ['aprobado', 2026, 2026]);
  assert.equal((await db("SELECT clubId FROM jugador WHERE ci='111'"))[0].clubId, destino);

  // al finalizar el campeonato de la gestión 2026, regresa a su club de origen
  const fin = await C(request(app).patch('/campeonato/estado')).send({ id: ids.campeonato, estado: 'finalizado' }).expect(200);
  assert.match(fin.body.message, /1 jugador/);
  assert.equal((await db("SELECT clubId FROM jugador WHERE ci='111'"))[0].clubId, origen);
  const [cumplido] = await db('SELECT estado, fecha_regreso FROM pase_jugador WHERE id_pase=?', [p.id_pase]);
  assert.equal(cumplido.estado, 'cumplido');
  assert.ok(cumplido.fecha_regreso);
  // el pase de 2 gestiones (hasta 2027) sigue vigente
  assert.equal((await db("SELECT estado FROM pase_jugador WHERE ci='222'"))[0].estado, 'aprobado');
  await C(request(app).patch('/campeonato/estado')).send({ id: ids.campeonato, estado: 'inscripciones' }).expect(200);
});

test('clubs y delegados: directorio con celular y logo solo del propio club', async () => {
  await db("UPDATE user SET contactNumber='71234567' WHERE email='dele2@iyt.bo'");
  await request(app).get('/club/directorio').expect(401);
  const r = await request(app).get('/club/directorio').set('Authorization', `Bearer ${tokenDelegadoActual()}`).expect(200);
  assert.equal(r.body.gestion, 2026);
  const club1 = r.body.clubs.find((c) => c.id === ids.clubs[1]);
  assert.deepEqual(club1.delegados.map((d) => d.celular), ['71234567']);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201ad4e8d2a0000000049454e44ae426082', 'hex');
  const logo = await request(app).patch('/club/mi-logo').set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .attach('logo', png, { filename: 'logo.png', contentType: 'image/png' });
  assert.equal(logo.status, 200, logo.text);
  const [c0] = await db('SELECT logo FROM club WHERE id=?', [ids.clubs[0]]);
  assert.equal(c0.logo, logo.body.logo);
  // el comité no usa esta ruta (tiene la gestión de clubs)
  await request(app).patch('/club/mi-logo').set('Authorization', `Bearer ${await tokenDe('comite@iyt.bo')}`)
    .attach('logo', png, { filename: 'logo.png', contentType: 'image/png' }).expect(403);
});

test('comité disciplinario: no aprueba inscripciones de equipos ni registra auspiciadores', async () => {
  const disc = await tokenDe('disc@iyt.bo');
  const [cat] = await db('SELECT id FROM contempla ORDER BY id LIMIT 1');
  await request(app).patch('/equipo/revisar').set('Authorization', `Bearer ${disc}`)
    .send({ id_club: ids.clubs[0], id_contempla: cat.id, estado: 'aprobado' }).expect(403);
  await request(app).post('/auspiciador/add').set('Authorization', `Bearer ${disc}`).send({ nombre: 'X' }).expect(403);
  // pero sí puede verlos
  assert.equal((await request(app).get('/auspiciador/get').set('Authorization', `Bearer ${disc}`)).status, 200);
});

test('delegado: cambia la foto de un jugador de su club sin aprobación; no la de otro club', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201ad4e8d2a0000000049454e44ae426082', 'hex');
  const [propio] = await db('SELECT ci FROM jugador WHERE clubId=? LIMIT 1', [ids.clubs[0]]);
  const r = await request(app).patch(`/jugador/foto/${propio.ci}`).set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .attach('foto', png, { filename: 'f.png', contentType: 'image/png' });
  assert.equal(r.status, 200, r.text);
  assert.equal((await db('SELECT foto FROM jugador WHERE ci=?', [propio.ci]))[0].foto, r.body.foto);
  await db("INSERT INTO jugador (ci,nombre,ap_paterno,fecha_nacimiento,sexo,clubId,status) VALUES ('9990001','OTRO','CLUB','2000-01-01','Masculino',?,'true')", [ids.clubs[2]]);
  await request(app).patch('/jugador/foto/9990001').set('Authorization', `Bearer ${tokenDelegadoActual()}`)
    .attach('foto', png, { filename: 'f.png', contentType: 'image/png' }).expect(403);
});

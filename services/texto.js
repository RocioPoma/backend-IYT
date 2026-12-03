// Los nombres y apellidos de las personas se guardan siempre en MAYÚSCULAS.
const CAMPOS_PERSONA = ['name', 'primer_apellido', 'segundo_apellido', 'nombre', 'ap_paterno', 'ap_materno'];

/** Quita espacios sobrantes y pasa a mayúsculas (respeta tildes y Ñ). */
function mayus(v) {
  if (v === undefined || v === null) return v;
  return String(v).trim().replace(/\s+/g, ' ').toLocaleUpperCase('es');
}

/** Pasa a mayúsculas los campos de nombre y apellidos presentes en el objeto (lo modifica). */
function mayusPersona(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  for (const c of CAMPOS_PERSONA) if (typeof obj[c] === 'string') obj[c] = mayus(obj[c]);
  return obj;
}

module.exports = { mayus, mayusPersona };

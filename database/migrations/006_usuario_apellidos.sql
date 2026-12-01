-- Apellidos del usuario: el primero es obligatorio al registrarse, el segundo es opcional.
-- Los usuarios antiguos (solo con nombre) completan sus apellidos al iniciar sesión.
ALTER TABLE `user` ADD COLUMN `primer_apellido` varchar(100) DEFAULT NULL AFTER `name`;
ALTER TABLE `user` ADD COLUMN `segundo_apellido` varchar(100) DEFAULT NULL AFTER `primer_apellido`;

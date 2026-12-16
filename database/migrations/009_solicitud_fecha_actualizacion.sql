-- Fecha de la última modificación de una solicitud de jugador (el delegado puede corregirla después de enviarla).
ALTER TABLE `jugador_solicitud` ADD COLUMN `fecha_actualizacion` DATETIME NULL AFTER `fecha_solicitud`;

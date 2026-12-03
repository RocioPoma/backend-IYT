-- Pase de jugador: duración (1 a 5 años o definitivo), motivo y documentación de respaldo.
-- La hoja de pase sigue en la columna `documento`.
ALTER TABLE `pase_jugador` ADD COLUMN `duracion` VARCHAR(12) NULL AFTER `fecha`;
ALTER TABLE `pase_jugador` ADD COLUMN `motivo` VARCHAR(500) NULL AFTER `duracion`;
ALTER TABLE `pase_jugador` ADD COLUMN `documentacion` VARCHAR(255) NULL AFTER `documento`;
ALTER TABLE `pase_jugador` ADD INDEX `idx_pase_documentacion` (`documentacion`);

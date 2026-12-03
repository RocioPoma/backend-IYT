-- 008: estados del campeonato, pases por gestiones y visto bueno del comité disciplinario.

-- Estado del campeonato: inscripciones, desarrollo, finalizado o suspendido.
-- Los campeonatos de gestiones pasadas quedan como finalizados; los demás, en inscripciones.
ALTER TABLE `campeonato` ADD COLUMN `estado` VARCHAR(15) NOT NULL DEFAULT 'inscripciones' AFTER `status`;
UPDATE `campeonato` SET `estado` = 'finalizado' WHERE `gestion` < YEAR(CURDATE());

-- Pase por gestiones: primera y última gestión que cubre, y fecha en que el jugador volvió a su club.
ALTER TABLE `pase_jugador` ADD COLUMN `gestion_inicio` INT NULL AFTER `duracion`;
ALTER TABLE `pase_jugador` ADD COLUMN `gestion_fin` INT NULL AFTER `gestion_inicio`;
ALTER TABLE `pase_jugador` ADD COLUMN `fecha_regreso` DATETIME NULL AFTER `fecha_revision`;
UPDATE `pase_jugador`
   SET `gestion_inicio` = YEAR(COALESCE(`fecha_revision`, `fecha`)),
       `gestion_fin` = YEAR(COALESCE(`fecha_revision`, `fecha`)) + CAST(`duracion` AS UNSIGNED) - 1
 WHERE `estado` = 'aprobado' AND `duracion` REGEXP '^[0-9]+$';

-- Comité disciplinario: el comité técnico aprueba primero y el disciplinario da el visto bueno final.
ALTER TABLE `pase_jugador` ADD COLUMN `revisado_tecnico_por` INT NULL AFTER `revisado_por`;
ALTER TABLE `pase_jugador` ADD COLUMN `fecha_revision_tecnico` DATETIME NULL AFTER `revisado_tecnico_por`;

ALTER TABLE `jugador_solicitud` DROP CHECK `chk_js_estado`;
ALTER TABLE `jugador_solicitud` MODIFY `estado` VARCHAR(20) NOT NULL DEFAULT 'borrador';
ALTER TABLE `jugador_solicitud` ADD CONSTRAINT `chk_js_estado`
  CHECK (`estado` IN ('borrador', 'pendiente', 'aprobado_tecnico', 'aprobado', 'observado', 'anulado'));
ALTER TABLE `jugador_solicitud` ADD COLUMN `revisado_tecnico_por` INT NULL AFTER `revisado_por`;
ALTER TABLE `jugador_solicitud` ADD COLUMN `fecha_revision_tecnico` DATETIME NULL AFTER `revisado_tecnico_por`;

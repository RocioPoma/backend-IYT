-- Bitácora: registro de todas las acciones de los usuarios (quién, qué, cuándo y desde dónde)
CREATE TABLE IF NOT EXISTS `bitacora` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `fecha` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `id_usuario` int DEFAULT NULL,
  `usuario` varchar(150) DEFAULT NULL,
  `rol` varchar(40) DEFAULT NULL,
  `modulo` varchar(60) NOT NULL,
  `accion` varchar(120) NOT NULL,
  `metodo` varchar(10) NOT NULL,
  `ruta` varchar(255) NOT NULL,
  `estado_http` smallint DEFAULT NULL,
  `resultado` varchar(10) NOT NULL DEFAULT 'ok',
  `detalle` text,
  `ip` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_bitacora_fecha` (`fecha`),
  KEY `idx_bitacora_usuario` (`id_usuario`),
  KEY `idx_bitacora_modulo` (`modulo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

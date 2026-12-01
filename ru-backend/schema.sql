-- Схема базы данных для первичного сбора и хранения заявок на сервере в РФ (152-ФЗ)
-- Кодировка: utf8mb4

CREATE TABLE IF NOT EXISTS `leads` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(120) NOT NULL DEFAULT '' COMMENT 'Имя клиента',
  `phone` VARCHAR(32) NOT NULL COMMENT 'Контактный телефон',
  `comment` TEXT NULL COMMENT 'Комментарий или площадь объекта',
  `source` VARCHAR(120) NOT NULL DEFAULT '' COMMENT 'Форма / источник на сайте',
  `details` VARCHAR(500) NOT NULL DEFAULT '' COMMENT 'Выбранные услуги и площадь из калькулятора',
  `ip_address` VARCHAR(45) NOT NULL DEFAULT '' COMMENT 'IP адрес отправителя (для защиты от спама)',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'Дата и время поступления заявки',
  PRIMARY KEY (`id`),
  INDEX `idx_leads_created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
